/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';
import { GET } from '../route';
import { getOrgPrisma } from '@/lib/db/scoped-prisma';
import { redis } from '@/lib/db/redis';

jest.mock('@/lib/db/scoped-prisma', () => ({
  getOrgPrisma: jest.fn(),
}));

jest.mock('@/lib/db/redis', () => ({
  redis: { get: jest.fn(), setex: jest.fn() },
}));

jest.mock('@/lib/logger', () => ({
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const mockGetOrgPrisma = getOrgPrisma as jest.Mock;
const mockRedis = redis as unknown as { get: jest.Mock; setex: jest.Mock };

function makeDb() {
  const groupBy = jest.fn(async ({ by }: { by: string[] }) => {
    const key = by.join(',');
    if (key === 'channel,sent') {
      return [
        { channel: 'slack', sent: true, _count: { _all: 3 } },
        { channel: 'slack', sent: false, _count: { _all: 1 } },
        { channel: 'telegram', sent: true, _count: { _all: 2 } },
      ];
    }
    if (key === 'status') {
      return [
        { status: 'failed', _count: { _all: 4 } },
        { status: 'success', _count: { _all: 2 } },
      ];
    }
    if (key === 'projectName,sent') {
      return [
        { projectName: 'api', sent: true, _count: { _all: 4 } },
        { projectName: 'web', sent: true, _count: { _all: 1 } },
        { projectName: 'web', sent: false, _count: { _all: 1 } },
      ];
    }
    throw new Error(`unexpected groupBy ${key}`);
  });
  const queryRaw = jest.fn().mockResolvedValue([
    { date: '2026-12-02', sent: true, count: BigInt(2) },
    { date: '2026-12-01', sent: false, count: BigInt(1) },
    { date: '2026-12-01', sent: true, count: BigInt(3) },
  ]);
  const findMany = jest.fn();
  return { alertHistory: { groupBy, findMany }, $queryRaw: queryRaw };
}

function request(query = '') {
  return new NextRequest(`http://localhost/api/history/analytics${query}`);
}

describe('GET /api/history/analytics', () => {
  let db: ReturnType<typeof makeDb>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRedis.get.mockResolvedValue(null);
    db = makeDb();
    mockGetOrgPrisma.mockResolvedValue({ db, auth: { user: { id: 'u1' }, organizationId: 'org-a' } });
  });

  it('returns 401 without auth', async () => {
    mockGetOrgPrisma.mockResolvedValue({ db: null, auth: null });
    expect((await GET(request())).status).toBe(401);
  });

  it.each(['abc', 'NaN', 'Infinity'])('rejects days=%s with 400', async (days) => {
    const res = await GET(request(`?days=${days}`));
    expect(res.status).toBe(400);
    expect(db.alertHistory.groupBy).not.toHaveBeenCalled();
  });

  it.each([
    ['', 30],
    ['?days=7', 7],
    ['?days=99999', 365],
    ['?days=0', 1],
    ['?days=-5', 1],
    ['?days=12.9', 12],
  ])('clamps %s to %i days', async (query, expected) => {
    await GET(request(query));
    expect(mockRedis.get).toHaveBeenCalledWith(`history:org-a:analytics:${expected}`);

    const { where } = db.alertHistory.groupBy.mock.calls[0][0] as unknown as {
      where: { createdAt: { gte: Date } };
    };
    const ageDays = (Date.now() - where.createdAt.gte.getTime()) / 86_400_000;
    expect(Math.round(ageDays)).toBe(expected);
  });

  it('aggregates in the database instead of loading rows', async () => {
    const res = await GET(request('?days=7'));
    const body = await res.json();

    expect(db.alertHistory.findMany).not.toHaveBeenCalled();
    expect(db.alertHistory.groupBy).toHaveBeenCalledTimes(3);
    expect(body.summary).toEqual({ totalAlerts: 6, successfulAlerts: 5, failedAlerts: 1, successRate: 83.33 });
    expect(body.channelStats).toEqual({
      slack: { total: 4, success: 3, failed: 1 },
      telegram: { total: 2, success: 2, failed: 0 },
    });
    expect(body.statusStats).toEqual({ failed: 4, success: 2 });
    expect(body.projectStats).toEqual([
      { name: 'api', total: 4, success: 4, failed: 0 },
      { name: 'web', total: 2, success: 1, failed: 1 },
    ]);
    expect(body.timeSeries).toEqual([
      { date: '2026-12-01', total: 4, success: 3, failed: 1 },
      { date: '2026-12-02', total: 2, success: 2, failed: 0 },
    ]);
    expect(mockRedis.setex).toHaveBeenCalledWith('history:org-a:analytics:7', 300, JSON.stringify(body));
  });

  it('filters the raw daily query by the caller organization', async () => {
    await GET(request());
    const [strings, ...values] = db.$queryRaw.mock.calls[0];
    const sql = (strings as string[]).join('?');
    expect(sql).toContain('alert_history');
    // The org filter is a Prisma.sql fragment interpolated as a value.
    const fragment = values.find((v: unknown) => typeof v === 'object' && v !== null && 'values' in v) as {
      sql: string;
      values: unknown[];
    };
    expect(fragment.sql).toContain('"organizationId"');
    expect(fragment.values).toEqual(['org-a']);
  });

  it('serves a cached response without querying', async () => {
    mockRedis.get.mockResolvedValue(JSON.stringify({ cached: true }));
    const res = await GET(request());
    expect(await res.json()).toEqual({ cached: true });
    expect(db.alertHistory.groupBy).not.toHaveBeenCalled();
  });
});
