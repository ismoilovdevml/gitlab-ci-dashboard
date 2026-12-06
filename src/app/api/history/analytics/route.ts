import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { getOrgPrisma } from '@/lib/db/scoped-prisma';
import { redis } from '@/lib/db/redis';
import { logger } from '@/lib/logger';

// Keyed under the org's history prefix so history writes invalidate it (see history/route.ts).
function analyticsCacheKey(organizationId: string | null, days: number): string {
  return `history:${organizationId ?? 'default'}:analytics:${days}`;
}

const CACHE_TTL = 300; // 5 minutes

const DEFAULT_DAYS = 30;
const MAX_DAYS = 365;

/** `days` query parameter: default 30, clamped to 1..365; null when it is not a number. */
function parseDays(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return DEFAULT_DAYS;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.min(MAX_DAYS, Math.max(1, Math.floor(n)));
}

interface SentCounts {
  total: number;
  success: number;
  failed: number;
}

function addCount(target: SentCounts, sent: boolean, count: number) {
  target.total += count;
  if (sent) target.success += count;
  else target.failed += count;
}

export async function GET(request: NextRequest) {
  try {
    const { db, auth } = await getOrgPrisma();
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const days = parseDays(request.nextUrl.searchParams.get('days'));
    if (days === null) {
      return NextResponse.json(
        { error: '`days` must be a number between 1 and 365', code: 'VALIDATION_ERROR' },
        { status: 400 }
      );
    }
    const cacheKey = analyticsCacheKey(auth.organizationId, days);

    // Try to get from cache
    try {
      const cached = await redis.get(cacheKey);
      if (cached) {
        return NextResponse.json(JSON.parse(cached));
      }
    } catch (cacheError) {
      logger.warn('Cache read failed', { error: cacheError });
    }

    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);
    const where = { createdAt: { gte: startDate } };

    // Aggregate in the database; only grouped counts come back, never the rows.
    // $queryRaw is not covered by the org-scoping extension, so the organization filter is
    // explicit there (no organization = single-tenant install = all rows, as getScopedPrisma).
    const orgFilter = auth.organizationId
      ? Prisma.sql`AND "organizationId" = ${auth.organizationId}`
      : Prisma.empty;
    const [byChannel, byStatus, byProject, byDay] = await Promise.all([
      db.alertHistory.groupBy({ by: ['channel', 'sent'], where, _count: { _all: true } }),
      db.alertHistory.groupBy({ by: ['status'], where, _count: { _all: true } }),
      db.alertHistory.groupBy({ by: ['projectName', 'sent'], where, _count: { _all: true } }),
      db.$queryRaw<Array<{ date: string; sent: boolean; count: bigint | number }>>`
        SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS "date", "sent", COUNT(*) AS "count"
        FROM "alert_history"
        WHERE "createdAt" >= ${startDate} ${orgFilter}
        GROUP BY 1, 2
        ORDER BY 1`,
    ]);

    const summary: SentCounts = { total: 0, success: 0, failed: 0 };
    const channelStats: Record<string, SentCounts> = {};
    for (const row of byChannel) {
      const counts = (channelStats[row.channel] ??= { total: 0, success: 0, failed: 0 });
      addCount(counts, row.sent, row._count._all);
      addCount(summary, row.sent, row._count._all);
    }

    const statusStats: Record<string, number> = {};
    for (const row of byStatus) {
      statusStats[row.status] = row._count._all;
    }

    const projectStats: Record<string, SentCounts> = {};
    for (const row of byProject) {
      const counts = (projectStats[row.projectName] ??= { total: 0, success: 0, failed: 0 });
      addCount(counts, row.sent, row._count._all);
    }
    const topProjects = Object.entries(projectStats)
      .sort(([, a], [, b]) => b.total - a.total)
      .slice(0, 5)
      .map(([name, stats]) => ({ name, ...stats }));

    const timeSeriesData: Record<string, { date: string } & SentCounts> = {};
    for (const row of byDay) {
      const day = (timeSeriesData[row.date] ??= { date: row.date, total: 0, success: 0, failed: 0 });
      addCount(day, row.sent, Number(row.count));
    }
    const timeSeries = Object.values(timeSeriesData).sort((a, b) => a.date.localeCompare(b.date));

    const successRate = summary.total > 0 ? (summary.success / summary.total) * 100 : 0;
    const analytics = {
      summary: {
        totalAlerts: summary.total,
        successfulAlerts: summary.success,
        failedAlerts: summary.failed,
        successRate: Math.round(successRate * 100) / 100,
      },
      channelStats,
      statusStats,
      projectStats: topProjects,
      timeSeries,
    };

    // Cache the response
    try {
      await redis.setex(cacheKey, CACHE_TTL, JSON.stringify(analytics));
    } catch (cacheError) {
      logger.warn('Cache write failed', { error: cacheError });
    }

    return NextResponse.json(analytics);
  } catch (error) {
    logger.error('Failed to fetch analytics', { error });
    return NextResponse.json(
      { error: 'Failed to fetch analytics' },
      { status: 500 }
    );
  }
}
