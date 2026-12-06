/**
 * @jest-environment node
 */
import { EventEmitter } from 'events';

type RetryStrategy = (times: number) => number | null;

class MockRedis extends EventEmitter {
  status = 'ready';
  get = jest.fn();
  setex = jest.fn();
  del = jest.fn();
  scan = jest.fn();
  ttl = jest.fn();
  eval = jest.fn();
  multiExec = jest.fn().mockResolvedValue([]);
  multiCalls: unknown[][] = [];
  multi = jest.fn(() => {
    const chain = {
      setex: (...args: unknown[]) => {
        this.multiCalls.push(['setex', ...args]);
        return chain;
      },
      sadd: (...args: unknown[]) => {
        this.multiCalls.push(['sadd', ...args]);
        return chain;
      },
      expire: (...args: unknown[]) => {
        this.multiCalls.push(['expire', ...args]);
        return chain;
      },
      exec: this.multiExec,
    };
    return chain;
  });
}

let mockClient: MockRedis;
const mockRedisCtor = jest.fn();

jest.mock('ioredis', () => ({
  Redis: jest.fn().mockImplementation((...args: unknown[]) => {
    mockRedisCtor(...args);
    return mockClient;
  }),
}));

jest.mock('../logger', () => ({
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const REDIS_URL = 'redis://:secret@localhost:6379';

// The shared client lives on globalThis; drop it and reload the modules per test.
async function loadModules() {
  jest.resetModules();
  delete (globalThis as { redis?: unknown }).redis;
  const db = await import('../db/redis');
  const cache = await import('../cache');
  const rateLimit = await import('../rate-limit');
  const { logger } = await import('../logger');
  rateLimit.resetMemoryRateLimits();
  return { db, cache, rateLimit, logger: logger as unknown as Record<string, jest.Mock> };
}

describe('shared Redis client', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = new MockRedis();
    process.env.REDIS_URL = REDIS_URL;
  });

  it('is created lazily, once, and shared by cache, rate-limit and db/redis', async () => {
    const { db, cache, rateLimit } = await loadModules();
    expect(mockRedisCtor).not.toHaveBeenCalled();

    mockClient.get.mockResolvedValue(null);
    mockClient.eval.mockResolvedValue([1, 60]);
    await cache.getCache('k');
    await rateLimit.rateLimit('ip');
    await db.redis.get('x');
    await db.cacheHelpers.get('y');

    expect(mockRedisCtor).toHaveBeenCalledTimes(1);
    expect(mockRedisCtor.mock.calls[0][0]).toBe(REDIS_URL);
  });

  it('reconnects forever with backoff capped at 5s', async () => {
    const { db } = await loadModules();
    db.getRedis();
    const { retryStrategy } = mockRedisCtor.mock.calls[0][1] as { retryStrategy: RetryStrategy };
    expect([1, 2, 10, 25, 26, 1000, 100000].map(retryStrategy)).toEqual([
      200, 400, 2000, 5000, 5000, 5000, 5000,
    ]);
  });

  it('has an error listener, so connection errors do not crash the process', async () => {
    const { db, logger } = await loadModules();
    db.getRedis();
    expect(mockClient.listenerCount('error')).toBeGreaterThan(0);
    expect(() => mockClient.emit('error', new Error('ECONNREFUSED'))).not.toThrow();
    // Repeated errors while down are throttled to one log line.
    mockClient.emit('error', new Error('ECONNREFUSED'));
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('reports down only while the connection is lost', async () => {
    const { db } = await loadModules();
    expect(db.isRedisDown()).toBe(false);
    db.getRedis();
    expect(db.isRedisDown()).toBe(false);
    mockClient.status = 'reconnecting';
    expect(db.isRedisDown()).toBe(true);
    expect(() => db.availableRedis()).toThrow(db.RedisUnavailableError);
    mockClient.status = 'ready';
    expect(db.isRedisDown()).toBe(false);
  });

  it('the exported redis value rejects commands at once during an outage', async () => {
    const { db } = await loadModules();
    mockClient.get.mockResolvedValue('v');
    await expect(db.redis.get('k')).resolves.toBe('v');

    mockClient.status = 'reconnecting';
    await expect(db.redis.get('k')).rejects.toBeInstanceOf(db.RedisUnavailableError);
    expect(mockClient.get).toHaveBeenCalledTimes(1);
    // Event methods still reach the client.
    expect(() => db.redis.on('ready', () => {})).not.toThrow();
    expect(db.redis.status).toBe('reconnecting');
  });
});

describe('cacheHelpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = new MockRedis();
    process.env.REDIS_URL = REDIS_URL;
  });

  it('invalidate deletes an exact key with DEL and never SCANs', async () => {
    const { db } = await loadModules();
    mockClient.del.mockResolvedValue(1);

    await expect(db.cacheHelpers.invalidate('user:1:config')).resolves.toBe(1);
    expect(mockClient.del).toHaveBeenCalledWith('user:1:config');
    expect(mockClient.scan).not.toHaveBeenCalled();
  });

  it('invalidate SCANs only for patterns', async () => {
    const { db } = await loadModules();
    mockClient.scan
      .mockResolvedValueOnce(['7', ['history:o:a', 'history:o:b']])
      .mockResolvedValueOnce(['0', ['history:o:c']]);
    mockClient.del.mockResolvedValue(3);

    await expect(db.cacheHelpers.invalidate('history:o:*')).resolves.toBe(3);
    expect(mockClient.scan).toHaveBeenCalledWith('0', 'MATCH', 'history:o:*', 'COUNT', 100);
    expect(mockClient.del).toHaveBeenCalledWith('history:o:a', 'history:o:b', 'history:o:c');
  });

  it('invalidate does not throw when Redis fails', async () => {
    const { db } = await loadModules();
    mockClient.del.mockRejectedValue(new Error('Connection is closed.'));
    await expect(db.cacheHelpers.invalidate('k')).resolves.toBe(0);
  });

  it('getOrSet passes through to the fetcher when Redis is down', async () => {
    const { db } = await loadModules();
    db.getRedis();
    mockClient.status = 'reconnecting';
    const fetcher = jest.fn().mockResolvedValue({ a: 1 });

    await expect(db.cacheHelpers.getOrSet('k', fetcher)).resolves.toEqual({ a: 1 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.setex).not.toHaveBeenCalled();
  });

  it('getOrSet runs the fetcher once for concurrent misses', async () => {
    const { db } = await loadModules();
    mockClient.get.mockResolvedValue(null);
    let release: (v: string) => void = () => {};
    const fetcher = jest.fn(() => new Promise<string>((r) => (release = r)));

    const calls = [1, 2, 3].map(() => db.cacheHelpers.getOrSet('k', fetcher));
    await new Promise((r) => setImmediate(r));
    release('v');

    await expect(Promise.all(calls)).resolves.toEqual(['v', 'v', 'v']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(mockClient.setex).toHaveBeenCalledTimes(1);
  });

  it('getOrSet does not re-run a fetcher that threw', async () => {
    const { db } = await loadModules();
    mockClient.get.mockResolvedValue(null);
    const fetcher = jest.fn().mockRejectedValue(new Error('upstream'));

    await expect(db.cacheHelpers.getOrSet('k', fetcher)).rejects.toThrow('upstream');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('cacheWithTTL', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = new MockRedis();
    process.env.REDIS_URL = REDIS_URL;
  });

  it('falls back to the loader when Redis rejects', async () => {
    const { cache } = await loadModules();
    mockClient.get.mockRejectedValue(new Error('Connection is closed.'));
    const loader = jest.fn().mockResolvedValue('fresh');

    await expect(cache.cacheWithTTL('k', loader)).resolves.toBe('fresh');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('calls the loader exactly once when the loader itself throws', async () => {
    const { cache } = await loadModules();
    mockClient.get.mockResolvedValue(null);
    const loader = jest.fn().mockRejectedValue(new Error('db down'));

    await expect(cache.cacheWithTTL('k', loader)).rejects.toThrow('db down');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('returns the loader result when the cache write fails', async () => {
    const { cache } = await loadModules();
    mockClient.get.mockResolvedValue(null);
    mockClient.multiExec.mockRejectedValue(new Error('OOM'));
    const loader = jest.fn().mockResolvedValue('fresh');

    await expect(cache.cacheWithTTL('k', loader)).resolves.toBe('fresh');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('returns cached values, including a cached null', async () => {
    const { cache } = await loadModules();
    mockClient.get.mockResolvedValue('null');
    const loader = jest.fn();

    await expect(cache.cacheWithTTL('k', loader)).resolves.toBeNull();
    expect(loader).not.toHaveBeenCalled();
  });

  it('coalesces concurrent misses and stores value and tags in one transaction', async () => {
    const { cache } = await loadModules();
    mockClient.get.mockResolvedValue(null);
    const loader = jest.fn().mockResolvedValue({ n: 1 });

    const results = await Promise.all([
      cache.cacheWithTTL('k', loader, { ttl: 10, tags: ['t'] }),
      cache.cacheWithTTL('k', loader, { ttl: 10, tags: ['t'] }),
    ]);

    expect(results).toEqual([{ n: 1 }, { n: 1 }]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(mockClient.multiCalls).toEqual([
      ['setex', 'cache:k', 10, '{"n":1}'],
      ['sadd', 'cache:tag:t', 'cache:k'],
      ['expire', 'cache:tag:t', 10],
    ]);
  });
});

describe('rateLimit', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = new MockRedis();
    process.env.REDIS_URL = REDIS_URL;
  });

  it('counts and sets the TTL in one atomic script', async () => {
    const { rateLimit } = await loadModules();
    mockClient.eval.mockResolvedValue([3, 42]);

    const result = await rateLimit.rateLimit('ip', { limit: 5, window: 60 });

    expect(mockClient.eval).toHaveBeenCalledTimes(1);
    const [script, numKeys, key, window] = mockClient.eval.mock.calls[0];
    expect(script).toMatch(/INCR/);
    expect(script).toMatch(/EXPIRE/);
    // The TTL is (re)applied whenever the key has none, not only on the first hit.
    expect(script).toMatch(/ttl < 0/);
    expect([numKeys, key, window]).toEqual([1, 'rate_limit:ip', 60]);
    expect(result.success).toBe(true);
    expect(result.remaining).toBe(2);
  });

  it('denies once the limit is exceeded', async () => {
    const { rateLimit } = await loadModules();
    mockClient.eval.mockResolvedValue([6, 10]);

    const result = await rateLimit.rateLimit('ip', { limit: 5, window: 60 });
    expect(result).toMatchObject({ success: false, remaining: 0 });
  });

  it('falls back to per-process limits when Redis rejects, and logs it', async () => {
    const { rateLimit, logger } = await loadModules();
    mockClient.eval.mockRejectedValue(new Error('Reached the max retries per request limit'));

    const results = [];
    for (let i = 0; i < 4; i++) results.push(await rateLimit.rateLimit('ip', { limit: 3, window: 60 }));

    expect(results.map((r) => r.success)).toEqual([true, true, true, false]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][0]).toMatch(/in-memory/);
  });

  it('skips Redis entirely during a known outage', async () => {
    const { db, rateLimit } = await loadModules();
    db.getRedis();
    mockClient.status = 'reconnecting';

    const result = await rateLimit.rateLimit('ip', { limit: 5, window: 60 });

    expect(result.success).toBe(true);
    expect(mockClient.eval).not.toHaveBeenCalled();
  });

  it('getRateLimitStatus falls back to the in-memory counter', async () => {
    const { rateLimit } = await loadModules();
    mockClient.eval.mockRejectedValue(new Error('down'));
    mockClient.get.mockRejectedValue(new Error('down'));
    mockClient.ttl.mockRejectedValue(new Error('down'));
    await rateLimit.rateLimit('ip', { limit: 2, window: 60 });
    await rateLimit.rateLimit('ip', { limit: 2, window: 60 });

    await expect(rateLimit.getRateLimitStatus('ip', 2)).resolves.toMatchObject({
      success: false,
      remaining: 0,
    });
  });
});

describe('getClientIp', () => {
  let getClientIp: (h: Headers, trust?: string) => string;
  let trustedProxyCount: (v?: string) => number;

  beforeAll(async () => {
    mockClient = new MockRedis();
    ({ getClientIp, trustedProxyCount } = (await loadModules()).rateLimit);
  });

  const headers = (h: Record<string, string>) => new Headers(h);

  it('ignores X-Forwarded-For unless TRUST_PROXY is set', () => {
    const h = headers({ 'x-forwarded-for': '6.6.6.6', 'x-real-ip': '10.0.0.9' });
    expect(getClientIp(h, undefined)).toBe('10.0.0.9');
    expect(getClientIp(h, 'false')).toBe('10.0.0.9');
    expect(getClientIp(headers({ 'x-forwarded-for': '6.6.6.6' }), undefined)).toBe('unknown');
  });

  it('takes the right-most entry with one trusted proxy, not the spoofable left-most', () => {
    const h = headers({ 'x-forwarded-for': '6.6.6.6, 203.0.113.7' });
    expect(getClientIp(h, 'true')).toBe('203.0.113.7');
    expect(getClientIp(h, '1')).toBe('203.0.113.7');
  });

  it('skips the configured number of proxy hops', () => {
    const h = headers({ 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 10.0.0.2' });
    expect(getClientIp(h, '2')).toBe('203.0.113.7');
    // Fewer entries than proxies: use the left-most available.
    expect(getClientIp(headers({ 'x-forwarded-for': '203.0.113.7' }), '3')).toBe('203.0.113.7');
  });

  it('falls back to X-Real-IP when trusted but no X-Forwarded-For is present', () => {
    expect(getClientIp(headers({ 'x-real-ip': '10.0.0.9' }), 'true')).toBe('10.0.0.9');
  });

  it('parses TRUST_PROXY', () => {
    expect([undefined, '', 'false', '0', 'yes', '-1', '1.5', 'true', 'TRUE', '2'].map((v) => trustedProxyCount(v)))
      .toEqual([0, 0, 0, 0, 0, 0, 0, 1, 1, 2]);
  });
});
