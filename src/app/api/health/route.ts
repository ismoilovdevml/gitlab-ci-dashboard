import { NextResponse } from 'next/server';
import prisma from '@/lib/db/prisma';
import redis from '@/lib/db/redis';
import { logger } from '@/lib/logger';

// Liveness/readiness probe for Docker, Compose and load balancers. Public (no session), so it
// reports only up/down per dependency: no hostnames, versions or error messages.
export const dynamic = 'force-dynamic';

// Each check gets this long; route files may only export Next.js route fields.
const CHECK_TIMEOUT_MS = 2_000;

type CheckResult = 'ok' | 'error';

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function check(name: string, probe: () => Promise<unknown>): Promise<CheckResult> {
  try {
    await withTimeout(probe(), CHECK_TIMEOUT_MS);
    return 'ok';
  } catch (error) {
    logger.warn(`Health check: ${name} unavailable`, {
      error: error instanceof Error ? error.message : String(error),
    });
    return 'error';
  }
}

export async function GET() {
  const [database, cache] = await Promise.all([
    check('database', () => prisma.$queryRaw`SELECT 1`),
    check('redis', () => redis.ping()),
  ]);

  // The database is required. Redis only caches and rate-limits, so without it the app
  // still works and reports itself as degraded instead of failing the probe.
  const status = database !== 'ok' ? 'error' : cache !== 'ok' ? 'degraded' : 'ok';

  return NextResponse.json(
    { status, checks: { database, redis: cache } },
    {
      status: database === 'ok' ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}
