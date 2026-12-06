import { GITLAB_PROXY_BASE_URL, apiPath } from './gitlab-api';

/**
 * Small GitLab helpers used by individual tabs that the shared API client does
 * not cover. They go through the same server-side proxy.
 */

const STARRED_PAGE_SIZE = 100;
const STARRED_MAX_PAGES = 10;

/**
 * Ids of the projects the current user has starred, or `null` when that could
 * not be determined (request failed, or the proxy dropped the `starred` filter
 * and answered with every visible project instead).
 */
export async function getStarredProjectIds(): Promise<Set<number> | null> {
  const ids = new Set<number>();
  for (let page = 1; page <= STARRED_MAX_PAGES; page++) {
    const params = new URLSearchParams({
      starred: 'true',
      simple: 'true',
      per_page: String(STARRED_PAGE_SIZE),
      page: String(page),
    });
    const res = await fetch(`${GITLAB_PROXY_BASE_URL}/${apiPath('projects')}?${params}`, {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) return null;

    // GitLab echoes the query in its pagination links and the proxy rewrites
    // them with the parameters it forwarded, so a missing `starred` means the
    // filter never reached GitLab.
    const link = res.headers.get('link');
    if (link && !link.includes('starred=true')) return null;

    const data: unknown = await res.json();
    if (!Array.isArray(data)) return null;
    for (const project of data) {
      const id = (project as { id?: unknown } | null)?.id;
      if (typeof id === 'number') ids.add(id);
    }

    if (!res.headers.get('x-next-page')) break;
  }
  return ids;
}

/**
 * GitLab answers star on a starred project (and unstar on an unstarred one)
 * with 304 Not Modified, which the proxy reports as a refused redirect.
 */
export function isNotModifiedError(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { code?: unknown } } } | null)
    ?.response;
  return response?.status === 304 || (response?.status === 502 && response.data?.code === 'GITLAB_REDIRECT');
}

/** Run async tasks with at most `limit` in flight. `clear()` drops queued tasks. */
export function createTaskQueue(limit: number) {
  let active = 0;
  const pending: Array<() => Promise<unknown>> = [];

  const next = () => {
    while (active < limit && pending.length > 0) {
      const task = pending.shift()!;
      active++;
      task()
        .catch(() => undefined)
        .finally(() => {
          active--;
          next();
        });
    }
  };

  return {
    push(task: () => Promise<unknown>) {
      pending.push(task);
      next();
    },
    clear() {
      pending.length = 0;
    },
  };
}
