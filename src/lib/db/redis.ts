import { Redis } from 'ioredis';
import { logger } from '../logger';
import { singleflight } from '../singleflight';

/**
 * The one Redis connection of the process. cache.ts, rate-limit.ts and every route share it.
 *
 * - Created lazily on first use, so importing this module never opens a connection.
 * - Reconnects forever with linear backoff capped at RECONNECT_MAX_DELAY_MS: a Redis restart
 *   or outage heals by itself instead of leaving the process without Redis until restart.
 * - Has an 'error' listener (an EventEmitter 'error' without one crashes the process).
 * - While the connection is known to be down, isRedisDown() is true so callers can skip Redis
 *   immediately (cache = pass-through, rate limit = in-memory fallback) instead of waiting for
 *   queued commands to time out.
 */

const globalForRedis = globalThis as unknown as {
  redis: Redis | undefined;
};

export const RECONNECT_MAX_DELAY_MS = 5000;

/** Reconnect delay for attempt `times` (1-based). Never gives up. */
export function reconnectDelay(times: number): number {
  return Math.min(times * 200, RECONNECT_MAX_DELAY_MS);
}

const ERROR_LOG_INTERVAL_MS = 60_000;

const getRedisURL = (): string => {
  if (process.env.REDIS_URL) {
    return process.env.REDIS_URL;
  }

  const password = process.env.REDIS_PASSWORD;
  const host = process.env.REDIS_HOST;
  const port = process.env.REDIS_PORT;

  // In production RUNTIME (not build time), require env vars.
  if (
    process.env.NODE_ENV === 'production' &&
    process.env.NEXT_PHASE !== 'phase-production-build'
  ) {
    if (!password || !host || !port) {
      logger.warn(
        'Redis configuration missing. Set REDIS_URL or REDIS_PASSWORD, REDIS_HOST, REDIS_PORT environment variables.'
      );
    }
  }

  // Development fallback values
  const finalPassword = password || 'redis_2024';
  const finalHost = host || 'localhost';
  const finalPort = port || '6379';

  return `redis://:${finalPassword}@${finalHost}:${finalPort}`;
};

function createRedisClient(): Redis {
  // During `next build` nothing may connect.
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    const client = new Redis(getRedisURL(), {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: () => null,
      reconnectOnError: () => false,
    });
    client.on('error', () => {});
    return client;
  }

  const client = new Redis(getRedisURL(), {
    // A command issued while connecting waits for at most one reconnect cycle, then fails and
    // the caller falls back. Commands issued during a known outage are skipped (isRedisDown).
    maxRetriesPerRequest: 1,
    enableOfflineQueue: true,
    retryStrategy: reconnectDelay,
  });

  let lastErrorLog = 0;
  let suppressed = 0;
  client.on('error', (error: Error) => {
    const now = Date.now();
    if (now - lastErrorLog < ERROR_LOG_INTERVAL_MS) {
      suppressed++;
      return;
    }
    logger.error('Redis connection error', {
      error: error.message,
      ...(suppressed > 0 && { suppressedSinceLastLog: suppressed }),
    });
    lastErrorLog = now;
    suppressed = 0;
  });
  client.on('ready', () => {
    if (lastErrorLog > 0) {
      logger.info('Redis connection restored');
      lastErrorLog = 0;
      suppressed = 0;
    }
  });

  return client;
}

/** The shared client, created on first call. */
export function getRedis(): Redis {
  if (!globalForRedis.redis) {
    globalForRedis.redis = createRedisClient();
  }
  return globalForRedis.redis;
}

const DOWN_STATES = new Set(['reconnecting', 'close', 'end']);

/**
 * True while the shared connection is known to be broken (lost and reconnecting). False before
 * the first use and while the first connection is being established.
 */
export function isRedisDown(): boolean {
  const client = globalForRedis.redis;
  return client !== undefined && DOWN_STATES.has(client.status);
}

/** Error thrown into callers' fallbacks when Redis is skipped because it is down. */
export class RedisUnavailableError extends Error {
  constructor() {
    super('Redis is unavailable');
    this.name = 'RedisUnavailableError';
  }
}

// Client methods that are not Redis commands and keep working during an outage.
const NON_COMMAND_METHODS = new Set<PropertyKey>([
  'on', 'once', 'off', 'addListener', 'prependListener', 'prependOnceListener', 'removeListener',
  'removeAllListeners', 'emit', 'listeners', 'listenerCount', 'eventNames',
  'connect', 'disconnect', 'quit', 'duplicate',
]);

/**
 * The shared client as a value. Property access creates the connection on first use, so
 * `import { redis }` stays side-effect free. During a known outage commands reject at once
 * with RedisUnavailableError instead of sitting in the offline queue until the next
 * reconnect attempt gives up, so callers' fallbacks run immediately.
 */
export const redis: Redis = new Proxy({} as Redis, {
  get(_target, prop) {
    const client = getRedis();
    const value = Reflect.get(client, prop, client);
    if (typeof value !== 'function') return value;
    if (isRedisDown() && !NON_COMMAND_METHODS.has(prop)) {
      return () => Promise.reject(new RedisUnavailableError());
    }
    return value.bind(client);
  },
});

/** Returns the shared client, or throws RedisUnavailableError during a known outage. */
export function availableRedis(): Redis {
  if (isRedisDown()) throw new RedisUnavailableError();
  return getRedis();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Redis glob characters that make an invalidate() argument a pattern rather than a key. */
function isPattern(keyOrPattern: string): boolean {
  return keyOrPattern.includes('*');
}

// Helper functions for caching. Redis failures never fail the caller: reads miss, writes and
// invalidations are logged and skipped.
export const cacheHelpers = {
  /**
   * Get cached value or fetch and cache it. Concurrent misses for the same key share one
   * fetch. Fetcher errors propagate (and are not retried); Redis errors fall back to the
   * fetcher.
   */
  async getOrSet<T>(
    key: string,
    fetcher: () => Promise<T>,
    ttl: number = 30
  ): Promise<T> {
    const hit = await cacheHelpers.read<T>(key);
    if (hit.hit) return hit.value;

    return singleflight(`cacheHelpers:${key}`, async () => {
      const data = await fetcher();
      await cacheHelpers.set(key, data, ttl);
      return data;
    });
  },

  /** Read a key; Redis errors and outages count as a miss. */
  async read<T>(key: string): Promise<{ hit: true; value: T } | { hit: false }> {
    try {
      const cached = await availableRedis().get(key);
      if (cached !== null) return { hit: true, value: JSON.parse(cached) as T };
    } catch (error) {
      logger.warn('Cache read failed', { key, error: errorMessage(error) });
    }
    return { hit: false };
  },

  /**
   * Scan keys by pattern (non-blocking alternative to KEYS)
   * Uses SCAN command which doesn't block Redis
   */
  async scanKeys(pattern: string): Promise<string[]> {
    const client = availableRedis();
    const keys: string[] = [];
    let cursor = '0';

    do {
      const [nextCursor, foundKeys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = nextCursor;
      keys.push(...foundKeys);
    } while (cursor !== '0');

    return keys;
  },

  /**
   * Invalidate one key, or every key matching a pattern containing `*`. An exact key is a
   * single DEL; only patterns walk the keyspace with SCAN. Returns the number of keys deleted
   * (0 when Redis is unavailable).
   */
  async invalidate(keyOrPattern: string): Promise<number> {
    try {
      const client = availableRedis();
      if (!isPattern(keyOrPattern)) {
        return await client.del(keyOrPattern);
      }

      const keys = await cacheHelpers.scanKeys(keyOrPattern);
      let deleted = 0;
      const batchSize = 100;
      for (let i = 0; i < keys.length; i += batchSize) {
        deleted += await client.del(...keys.slice(i, i + batchSize));
      }
      return deleted;
    } catch (error) {
      logger.warn('Cache invalidation failed', { key: keyOrPattern, error: errorMessage(error) });
      return 0;
    }
  },

  /**
   * Set cache with TTL
   */
  async set(key: string, value: unknown, ttl: number = 30): Promise<void> {
    try {
      await availableRedis().setex(key, ttl, JSON.stringify(value));
    } catch (error) {
      logger.warn('Cache write failed', { key, error: errorMessage(error) });
    }
  },

  /**
   * Get cache
   */
  async get<T>(key: string): Promise<T | null> {
    const hit = await cacheHelpers.read<T>(key);
    return hit.hit ? hit.value : null;
  },
};

export default redis;
