import { cacheHelpers } from '@/lib/db/redis';
import { createLogger } from '@/lib/logger';

const log = createLogger('AlertHistoryCache');

/**
 * Redis key prefix for an organization's cached alert history responses
 * (list pages and analytics). Every key carries the org id so one org's
 * history is never served to another.
 */
export function historyCachePrefix(organizationId: string | null): string {
  return `history:${organizationId ?? 'default'}:`;
}

/**
 * Drop the cached history of each organization after rows were written or
 * deleted. Cache errors are logged, never thrown: the rows are already saved.
 */
export async function invalidateHistoryCache(organizationIds: Iterable<string | null>): Promise<void> {
  const unique = [...new Set(organizationIds)];
  await Promise.all(
    unique.map(async (organizationId) => {
      try {
        await cacheHelpers.invalidate(`${historyCachePrefix(organizationId)}*`);
      } catch (error) {
        log.warn('Alert history cache clear failed', { error });
      }
    })
  );
}
