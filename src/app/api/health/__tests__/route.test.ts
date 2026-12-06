/**
 * @jest-environment node
 */
import { GET } from '../route';
import prisma from '@/lib/db/prisma';
import redis from '@/lib/db/redis';

jest.mock('@/lib/db/prisma', () => ({
  __esModule: true,
  default: { $queryRaw: jest.fn() },
}));

jest.mock('@/lib/db/redis', () => ({
  __esModule: true,
  default: { ping: jest.fn() },
}));

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));

const mockQuery = prisma.$queryRaw as unknown as jest.Mock;
const mockPing = redis.ping as unknown as jest.Mock;

describe('GET /api/health', () => {
  beforeEach(() => {
    mockQuery.mockReset().mockResolvedValue([{ '?column?': 1 }]);
    mockPing.mockReset().mockResolvedValue('PONG');
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns 200 ok when the database and Redis respond', async () => {
    const res = await GET();

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ status: 'ok', checks: { database: 'ok', redis: 'ok' } });
  });

  it('stays 200 but reports degraded when only Redis is down', async () => {
    mockPing.mockRejectedValue(new Error('Connection is closed.'));

    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'degraded', checks: { database: 'ok', redis: 'error' } });
  });

  it('returns 503 when the database is unreachable', async () => {
    mockQuery.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432'));

    const res = await GET();

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'error', checks: { database: 'error', redis: 'ok' } });
  });

  it('does not leak connection details or error messages', async () => {
    const secretUrl = 'postgresql://gitlab_dashboard:s3cr3t-pass@postgres:5432/db';
    mockQuery.mockRejectedValue(new Error(`Authentication failed for ${secretUrl}`));
    mockPing.mockRejectedValue(new Error('WRONGPASS invalid username-password pair'));

    const text = await (await GET()).text();

    expect(text).not.toMatch(/s3cr3t|postgres:5432|WRONGPASS|Authentication/);
  });

  it('fails a check that hangs instead of hanging the probe', async () => {
    jest.useFakeTimers();
    mockQuery.mockReturnValue(new Promise(() => {}));

    const pending = GET();
    // Past the route's 2s per-check timeout.
    await jest.advanceTimersByTimeAsync(5_000);
    const res = await pending;

    expect(res.status).toBe(503);
    expect((await res.json()).checks.database).toBe('error');
  });
});
