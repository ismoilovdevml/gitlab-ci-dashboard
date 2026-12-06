import type { AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import GitLabAPI, { invalidateCache, isAbortError, type Project } from '@/lib/gitlab-api';
import { loadOverviewData, OVERVIEW_JOB_PROJECT_LIMIT, OVERVIEW_PROJECT_LIMIT } from '@/lib/overview-data';

const NOW = new Date().toISOString();

/** Real client with a fake transport: 50 projects, each with 2 running + 8 finished pipelines. */
function fakeGitLab(fail: (url: string) => boolean = () => false) {
  const api = new GitLabAPI();
  const urls: string[] = [];
  const http = (api as unknown as { api: AxiosInstance }).api;
  http.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
    const url = config.url ?? '';
    urls.push(url);
    if (fail(url)) throw Object.assign(new Error('HTTP 500'), { response: { status: 500 } });
    let data: unknown[] = [];
    if (url === 'projects') {
      data = Array.from({ length: Number(config.params.per_page) }, (_, i) => ({
        id: i + 1,
        name: `p${i + 1}`,
        name_with_namespace: `g / p${i + 1}`,
        last_activity_at: new Date(Date.now() - i * 60_000).toISOString(),
      }));
    } else if (url.endsWith('/pipelines')) {
      const projectId = Number(url.split('/')[1]);
      data = Array.from({ length: 10 }, (_, i) => ({
        id: projectId * 100 + i,
        project_id: projectId,
        status: i < 2 ? 'running' : 'success',
        updated_at: NOW,
        created_at: NOW,
      }));
    } else if (url.endsWith('/jobs')) {
      const projectId = Number(url.split('/')[1]);
      data = [{ id: projectId, name: 'build', status: 'running', created_at: NOW, pipeline: { project_id: projectId } }];
    }
    return { data, status: 200, statusText: 'OK', headers: {}, config };
  };
  return { api, urls };
}

describe('loadOverviewData', () => {
  beforeEach(() => invalidateCache());

  it('needs at most 19 GitLab requests per refresh (was 114 cold / 41 warm)', async () => {
    const { api, urls } = fakeGitLab();

    const projects = await api.getProjects(1, 50);
    const first = await loadOverviewData(api, projects);
    expect(urls).toHaveLength(1 + OVERVIEW_PROJECT_LIMIT + OVERVIEW_JOB_PROJECT_LIMIT);
    expect(urls.length).toBeLessThanOrEqual(19);

    urls.length = 0;
    await loadOverviewData(api, projects);
    expect(urls).toHaveLength(OVERVIEW_PROJECT_LIMIT + OVERVIEW_JOB_PROJECT_LIMIT);

    expect(first.stats).toMatchObject({ total: 120, running: 24, success: 96 });
    expect(first.activeJobs).toHaveLength(OVERVIEW_JOB_PROJECT_LIMIT);
    expect(first.activeJobs[0].project?.name).toMatch(/^p\d+$/);
    expect(first.failedRequests).toBe(0);
  });

  it('scans the most recently active projects', async () => {
    const { api, urls } = fakeGitLab();
    const projects = (await api.getProjects(1, 50)).slice().reverse();
    urls.length = 0;

    await loadOverviewData(api, projects);

    const scanned = urls.filter((u) => u.endsWith('/pipelines')).map((u) => Number(u.split('/')[1]));
    expect(scanned.sort((a, b) => a - b)).toEqual(Array.from({ length: OVERVIEW_PROJECT_LIMIT }, (_, i) => i + 1));
  });

  it('counts failed projects and keeps the rest', async () => {
    const { api } = fakeGitLab((url) => url === 'projects/2/pipelines');
    const projects = await api.getProjects(1, 50);

    const data = await loadOverviewData(api, projects);

    expect(data.failedRequests).toBe(1);
    expect(data.stats.total).toBe((OVERVIEW_PROJECT_LIMIT - 1) * 10);
  });

  it('throws when every project fails', async () => {
    const { api } = fakeGitLab((url) => url.endsWith('/pipelines'));
    const projects = await api.getProjects(1, 50);

    await expect(loadOverviewData(api, projects)).rejects.toThrow('HTTP 500');
  });

  it('rethrows an abort instead of counting it as a failure', async () => {
    const { api } = fakeGitLab();
    const projects = await api.getProjects(1, 50);
    const controller = new AbortController();
    controller.abort();

    const error = await loadOverviewData(api, projects, controller.signal).catch((e: unknown) => e);
    expect(isAbortError(error) || (error as Error).name === 'AbortError').toBe(true);
  });

  it('returns empty data for a user without projects', async () => {
    const { api, urls } = fakeGitLab();
    const data = await loadOverviewData(api, [] as Project[]);
    expect(urls).toHaveLength(0);
    expect(data.stats.total).toBe(0);
  });
});
