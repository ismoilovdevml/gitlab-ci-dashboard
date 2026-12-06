/**
 * @jest-environment node
 */
import {
  calculateChangePercent,
  calculateTrend,
  getMultipleTrends,
  getTrendAnalysis,
  type DbClient,
} from '@/lib/trend-analysis';

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));

describe('calculateTrend', () => {
  it.each([
    [[], 'stable'],
    [[5], 'stable'],
    [[10, 10, 10, 10], 'stable'],
    [[10, 10, 20, 20], 'increasing'],
    [[20, 20, 10, 10], 'decreasing'],
    [[0, 0, 0, 0], 'stable'],
    [[0, 0, 3, 4], 'increasing'],
  ] as const)('%j → %s', (values, expected) => {
    expect(calculateTrend([...values])).toBe(expected);
  });
});

describe('calculateChangePercent', () => {
  it('is first-to-last percent change, and 0 when undefined', () => {
    expect(calculateChangePercent([50, 75])).toBe(50);
    expect(calculateChangePercent([0, 10])).toBe(0);
    expect(calculateChangePercent([10])).toBe(0);
    expect(Number.isFinite(calculateChangePercent([0, 0]))).toBe(true);
  });
});

describe('getMultipleTrends', () => {
  it('keys trends by metric name and omits metrics that fail', async () => {
    const findMany = jest.fn(async ({ where }: { where: { metric: string } }) => {
      if (where.metric === 'broken') throw new Error('db down');
      // Newest first, as the query orders by timestamp desc.
      return [
        { timestamp: new Date('2026-09-02'), value: 2, metadata: null },
        { timestamp: new Date('2026-09-01'), value: 1, metadata: null },
      ];
    });
    const db = { trendData: { findMany } } as unknown as DbClient;

    const trends = await getMultipleTrends(db, ['pipeline_duration', 'broken']);

    expect(Object.keys(trends)).toEqual(['pipeline_duration']);
    expect(trends.pipeline_duration.data.map((p) => p.value)).toEqual([1, 2]);
    expect(trends.pipeline_duration.changePercent).toBe(100);
  });
});

describe('getTrendAnalysis', () => {
  // Minimal in-memory trendData honouring orderBy timestamp + take, like the database.
  function dbWith(values: number[]) {
    const rows = values.map((value, i) => ({
      timestamp: new Date(Date.UTC(2026, 8, 1 + i)),
      value,
      metadata: null,
    }));
    const findMany = jest.fn(
      async ({ orderBy, take }: { orderBy: { timestamp: 'asc' | 'desc' }; take?: number }) => {
        const sorted = [...rows].sort((a, b) =>
          orderBy.timestamp === 'asc'
            ? a.timestamp.getTime() - b.timestamp.getTime()
            : b.timestamp.getTime() - a.timestamp.getTime()
        );
        return take === undefined ? sorted : sorted.slice(0, take);
      }
    );
    return { db: { trendData: { findMany } } as unknown as DbClient, findMany };
  }

  it('returns the newest `limit` points in ascending order', async () => {
    const { db } = dbWith([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const trend = await getTrendAnalysis(db, 'pipeline_duration', undefined, undefined, undefined, 3);

    expect(trend.data.map((p) => p.value)).toEqual([8, 9, 10]);
    const times = trend.data.map((p) => p.timestamp.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(trend.changePercent).toBe(25);
  });

  it('returns every point oldest-first when there are fewer than `limit`', async () => {
    const { db } = dbWith([4, 5]);

    const trend = await getTrendAnalysis(db, 'm');

    expect(trend.data.map((p) => p.value)).toEqual([4, 5]);
    expect(trend.trend).toBe('increasing');
  });
});
