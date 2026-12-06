import type { Redis } from 'ioredis';
import { availableRedis } from './db/redis';
import { logger } from './logger';
import { singleflight } from './singleflight';

// All Redis access goes through the shared connection in db/redis.ts. availableRedis() throws
// during a known outage, which every helper below treats as a cache failure (pass-through).
function getRedis(): Redis {
  return availableRedis();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface CacheOptions {
  ttl?: number; // Time to live in seconds
  prefix?: string;
  tags?: string[];
}

type CacheRead<T> = { hit: true; value: T } | { hit: false };

async function readCache<T>(cacheKey: string): Promise<CacheRead<T>> {
  try {
    const cached = await getRedis().get(cacheKey);
    if (cached !== null) {
      logger.debug('Cache hit', { key: cacheKey });
      return { hit: true, value: JSON.parse(cached) as T };
    }
    logger.debug('Cache miss', { key: cacheKey });
  } catch (error) {
    logger.warn('Cache read failed', { key: cacheKey, error: errorMessage(error) });
  }
  return { hit: false };
}

async function writeCache(cacheKey: string, value: unknown, ttl: number, prefix: string, tags?: string[]) {
  try {
    const client = getRedis();
    const pipeline = client.multi().setex(cacheKey, ttl, JSON.stringify(value));
    for (const tag of tags ?? []) {
      const tagKey = `${prefix}:tag:${tag}`;
      pipeline.sadd(tagKey, cacheKey).expire(tagKey, ttl);
    }
    await pipeline.exec();
  } catch (error) {
    logger.warn('Cache write failed', { key: cacheKey, error: errorMessage(error) });
  }
}

/**
 * Cache with TTL. On a miss `fn` runs once and its result is cached; concurrent misses for the
 * same key share that one run. Redis failures make this a pass-through to `fn`. Errors thrown
 * by `fn` propagate unchanged and `fn` is never called a second time.
 * @param key - Cache key
 * @param fn - Function to execute if cache miss
 * @param options - Cache options
 * @returns Cached or fresh data
 */
export async function cacheWithTTL<T>(
  key: string,
  fn: () => Promise<T>,
  options: CacheOptions = {}
): Promise<T> {
  const { ttl = 300, prefix = 'cache' } = options; // Default 5 minutes
  const cacheKey = `${prefix}:${key}`;

  const cached = await readCache<T>(cacheKey);
  if (cached.hit) return cached.value;

  return singleflight(`cacheWithTTL:${cacheKey}`, async () => {
    const result = await fn();
    await writeCache(cacheKey, result, ttl, prefix, options.tags);
    return result;
  });
}

/**
 * Invalidate cache by key
 */
export async function invalidateCache(
  key: string,
  prefix: string = 'cache'
): Promise<void> {
  const cacheKey = `${prefix}:${key}`;

  try {
    const client = getRedis();
    await client.del(cacheKey);
    logger.debug('Cache invalidated', { key: cacheKey });
  } catch (error) {
    logger.error('Cache invalidation error', { key: cacheKey, error });
  }
}

/**
 * Invalidate cache by tag
 */
export async function invalidateCacheByTag(
  tag: string,
  prefix: string = 'cache'
): Promise<void> {
  const tagKey = `${prefix}:tag:${tag}`;

  try {
    const client = getRedis();

    // Get all keys with this tag
    const keys = await client.smembers(tagKey);

    if (keys.length > 0) {
      // Delete all keys
      await client.del(...keys);
      logger.debug('Cache invalidated by tag', { tag, count: keys.length });
    }

    // Delete tag set
    await client.del(tagKey);
  } catch (error) {
    logger.error('Cache tag invalidation error', { tag, error });
  }
}

/**
 * Invalidate cache by pattern
 */
export async function invalidateCacheByPattern(
  pattern: string,
  prefix: string = 'cache'
): Promise<void> {
  const searchPattern = `${prefix}:${pattern}`;

  try {
    const client = getRedis();

    // Scan for matching keys
    const keys: string[] = [];
    let cursor = '0';

    do {
      const [nextCursor, foundKeys] = await client.scan(
        cursor,
        'MATCH',
        searchPattern,
        'COUNT',
        100
      );
      cursor = nextCursor;
      keys.push(...foundKeys);
    } while (cursor !== '0');

    if (keys.length > 0) {
      await client.del(...keys);
      logger.debug('Cache invalidated by pattern', { pattern, count: keys.length });
    }
  } catch (error) {
    logger.error('Cache pattern invalidation error', { pattern, error });
  }
}

/**
 * Clear all cache (use with caution!)
 */
export async function clearAllCache(prefix: string = 'cache'): Promise<void> {
  await invalidateCacheByPattern('*', prefix);
}

/**
 * Get cached value without executing function
 */
export async function getCache<T>(
  key: string,
  prefix: string = 'cache'
): Promise<T | null> {
  const cacheKey = `${prefix}:${key}`;

  try {
    const client = getRedis();
    const cached = await client.get(cacheKey);

    if (cached) {
      return JSON.parse(cached) as T;
    }

    return null;
  } catch (error) {
    logger.error('Get cache error', { key: cacheKey, error });
    return null;
  }
}

/**
 * Set cache value directly
 */
export async function setCache<T>(
  key: string,
  value: T,
  ttl: number = 300,
  prefix: string = 'cache'
): Promise<void> {
  const cacheKey = `${prefix}:${key}`;

  try {
    const client = getRedis();
    await client.setex(cacheKey, ttl, JSON.stringify(value));
    logger.debug('Cache set', { key: cacheKey, ttl });
  } catch (error) {
    logger.error('Set cache error', { key: cacheKey, error });
  }
}

/**
 * Check if key exists in cache
 */
export async function hasCache(
  key: string,
  prefix: string = 'cache'
): Promise<boolean> {
  const cacheKey = `${prefix}:${key}`;

  try {
    const client = getRedis();
    const exists = await client.exists(cacheKey);
    return exists === 1;
  } catch (error) {
    logger.error('Check cache error', { key: cacheKey, error });
    return false;
  }
}

/**
 * Get cache TTL
 */
export async function getCacheTTL(
  key: string,
  prefix: string = 'cache'
): Promise<number> {
  const cacheKey = `${prefix}:${key}`;

  try {
    const client = getRedis();
    const ttl = await client.ttl(cacheKey);
    return ttl;
  } catch (error) {
    logger.error('Get cache TTL error', { key: cacheKey, error });
    return -1;
  }
}

/**
 * Memoize function with cache
 */
export function memoize<T extends (...args: unknown[]) => Promise<unknown>>(
  fn: T,
  options: CacheOptions & { keyGenerator?: (...args: Parameters<T>) => string } = {}
): T {
  const { keyGenerator, ...cacheOptions } = options;

  return (async (...args: Parameters<T>) => {
    const key = keyGenerator
      ? keyGenerator(...args)
      : `memoized:${fn.name}:${JSON.stringify(args)}`;

    return cacheWithTTL(key, () => fn(...args), cacheOptions);
  }) as T;
}
