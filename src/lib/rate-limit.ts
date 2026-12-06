import { availableRedis } from './db/redis';
import { logger } from './logger';

export interface RateLimitOptions {
  limit?: number;
  window?: number;
}

export interface RateLimitResult {
  success: boolean;
  remaining: number;
  reset: number;
}

const KEY_PREFIX = 'rate_limit:';

/**
 * Fixed-window counter in one atomic step: INCR, and set the window TTL whenever the key has
 * none. "Whenever it has none" (TTL < 0) rather than "on the first hit" also repairs counters
 * left without an expiry by older versions that ran INCR and EXPIRE as separate commands — such
 * a key would otherwise lock the identifier out forever.
 * Returns [count, ttlSeconds].
 */
const INCR_WITH_TTL = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

// ---------------------------------------------------------------------------
// In-memory fallback while Redis is unavailable
// ---------------------------------------------------------------------------
//
// Failing closed (deny everything) would lock every user out whenever Redis is down; failing
// fully open would disable brute-force protection on login for anyone able to slow Redis down.
// Instead requests are counted per process with the same limit and window. With several
// replicas the effective limit is multiplied by the replica count until Redis is back.

interface MemoryWindow {
  count: number;
  resetAt: number;
}

const MEMORY_MAX_KEYS = 10_000;
const memoryWindows = new Map<string, MemoryWindow>();
let lastFallbackLog = 0;
const FALLBACK_LOG_INTERVAL_MS = 60_000;

function logFallback(error: unknown) {
  const now = Date.now();
  if (now - lastFallbackLog < FALLBACK_LOG_INTERVAL_MS) return;
  lastFallbackLog = now;
  logger.warn('Rate limit store unavailable, using per-process in-memory limits', {
    error: error instanceof Error ? error.message : String(error),
  });
}

function pruneMemory(now: number) {
  for (const [key, entry] of memoryWindows) {
    if (entry.resetAt <= now) memoryWindows.delete(key);
  }
  // Still full (an address flood): drop the oldest entries.
  while (memoryWindows.size >= MEMORY_MAX_KEYS) {
    const oldest = memoryWindows.keys().next().value;
    if (oldest === undefined) break;
    memoryWindows.delete(oldest);
  }
}

function memoryHit(key: string, limit: number, window: number): RateLimitResult {
  const now = Date.now();
  let entry = memoryWindows.get(key);
  if (!entry || entry.resetAt <= now) {
    if (memoryWindows.size >= MEMORY_MAX_KEYS) pruneMemory(now);
    entry = { count: 0, resetAt: now + window * 1000 };
    memoryWindows.set(key, entry);
  }
  entry.count++;
  return {
    success: entry.count <= limit,
    remaining: Math.max(0, limit - entry.count),
    reset: entry.resetAt,
  };
}

function memoryStatus(key: string, limit: number): RateLimitResult {
  const now = Date.now();
  const entry = memoryWindows.get(key);
  const count = entry && entry.resetAt > now ? entry.count : 0;
  return {
    success: count < limit,
    remaining: Math.max(0, limit - count),
    reset: entry && entry.resetAt > now ? entry.resetAt : now,
  };
}

/** Test helper: forget in-memory fallback counters. */
export function resetMemoryRateLimits(): void {
  memoryWindows.clear();
  lastFallbackLog = 0;
}

/**
 * Redis-based rate limiting (fixed window). Falls back to per-process counting when Redis is
 * unavailable.
 * @param identifier - Unique identifier (IP address, user ID, etc.)
 * @param options - Rate limit options
 * @returns Rate limit result
 */
export async function rateLimit(
  identifier: string,
  options: RateLimitOptions = {}
): Promise<RateLimitResult> {
  const { limit = 5, window = 60 } = options;
  const key = `${KEY_PREFIX}${identifier}`;

  try {
    const client = availableRedis();
    const [count, ttl] = (await client.eval(INCR_WITH_TTL, 1, key, window)) as [number, number];
    return {
      success: count <= limit,
      remaining: Math.max(0, limit - count),
      reset: Date.now() + Math.max(0, ttl) * 1000,
    };
  } catch (error) {
    logFallback(error);
    return memoryHit(key, limit, window);
  }
}

/**
 * Check if identifier is rate limited
 */
export async function checkRateLimit(
  identifier: string,
  options: RateLimitOptions = {}
): Promise<boolean> {
  const result = await rateLimit(identifier, options);
  return result.success;
}

/**
 * Reset rate limit for identifier
 */
export async function resetRateLimit(identifier: string): Promise<void> {
  const key = `${KEY_PREFIX}${identifier}`;
  memoryWindows.delete(key);
  try {
    await availableRedis().del(key);
  } catch (error) {
    logger.error('Reset rate limit error', { error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * Get current rate limit status
 */
export async function getRateLimitStatus(
  identifier: string,
  limit: number = 5
): Promise<RateLimitResult> {
  const key = `${KEY_PREFIX}${identifier}`;
  try {
    const client = availableRedis();
    const [current, ttl] = await Promise.all([client.get(key), client.ttl(key)]);

    const count = current ? parseInt(current, 10) : 0;
    return {
      success: count < limit,
      remaining: Math.max(0, limit - count),
      reset: Date.now() + (ttl > 0 ? ttl * 1000 : 0),
    };
  } catch (error) {
    logFallback(error);
    return memoryStatus(key, limit);
  }
}

// ---------------------------------------------------------------------------
// Client address
// ---------------------------------------------------------------------------

/**
 * Number of reverse proxies in front of the app whose X-Forwarded-For entries are trusted:
 * TRUST_PROXY=true means one, a positive integer means that many, anything else none.
 */
export function trustedProxyCount(value: string | undefined = process.env.TRUST_PROXY): number {
  const v = value?.trim().toLowerCase();
  if (!v || v === 'false' || v === '0') return 0;
  if (v === 'true') return 1;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * Client address for rate limiting and audit logs.
 *
 * X-Forwarded-For is client-controlled except for the entries appended by our own proxies, so it
 * is only used when TRUST_PROXY says how many proxies there are; the address is then the entry
 * the outermost trusted proxy appended (counting from the right), never the left-most one an
 * attacker can choose. Without TRUST_PROXY, X-Real-IP (which nginx overwrites with the peer
 * address) is used, and 'unknown' when neither is available.
 */
export function getClientIp(headers: Headers, trustProxy: string | undefined = process.env.TRUST_PROXY): string {
  const hops = trustedProxyCount(trustProxy);
  if (hops > 0) {
    const chain = (headers.get('x-forwarded-for') ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (chain.length > 0) {
      return chain[Math.max(0, chain.length - hops)];
    }
  }

  const realIp = headers.get('x-real-ip')?.trim();
  return realIp || 'unknown';
}
