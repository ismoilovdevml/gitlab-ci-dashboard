import type { AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import GitLabAPI, {
  apiPath,
  getGitLabAPIAsync,
  GITLAB_NOT_CONFIGURED_MESSAGE,
  GITLAB_PROXY_BASE_URL,
  countFromResponse,
  invalidateCache,
  isAbortError,
  parsePagination,
  resetGitLabAPI,
} from '@/lib/gitlab-api';
import type { Pipeline } from '@/lib/gitlab-api';
import { areSegmentsSafe, matchProxyRoute, PROXY_ALLOWLIST } from '@/lib/gitlab/proxy-allowlist';
import { mapWithConcurrency } from '@/lib/concurrency';

jest.mock('@/lib/api/csrf-client', () => ({
  withCsrf: jest.fn(<T,>(request: (headers: Record<string, string>) => Promise<T>) =>
    request({ 'x-csrf-token': 'csrf-test' })
  ),
}));

interface RecordedRequest {
  method: string;
  url: string;
  baseURL: string | undefined;
  headers: Record<string, unknown>;
}

const NOW = new Date().toISOString();

// One record that satisfies every list consumer in the client (projects,
// pipelines, jobs, runners, repositories), so each code path makes its calls.
const ITEM = {
  id: 7,
  project_id: 7,
  name: 'unit-test',
  stage: 'deploy',
  status: 'failed',
  ref: 'main',
  created_at: NOW,
  updated_at: NOW,
  finished_at: NOW,
  duration: 5,
  artifacts_file: { filename: 'artifacts.zip', size: 1 },
};

function attachRecorder(api: GitLabAPI, options: { denyAdminRunners?: boolean } = {}): RecordedRequest[] {
  const requests: RecordedRequest[] = [];
  const http = (api as unknown as { api: AxiosInstance }).api;
  http.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
    requests.push({
      method: (config.method ?? 'get').toUpperCase(),
      url: config.url ?? '',
      baseURL: config.baseURL,
      headers: { ...config.headers },
    });
    if (options.denyAdminRunners && config.url === 'runners/all') {
      const error = Object.assign(new Error('Forbidden'), { response: { status: 403, data: {} } });
      throw error;
    }
    return { data: [ITEM], status: 200, statusText: 'OK', headers: { 'x-total': '1' }, config };
  };
  return requests;
}

// Every public GitLabAPI method with sample arguments. A new method must be
// added here, which forces its requests through the allowlist check below.
const METHOD_CALLS: Record<string, unknown[]> = {
  checkConnection: [],
  getProjects: [],
  starProject: [7],
  unstarProject: [7],
  getProject: [7],
  getProjectBranchesCount: [7],
  getProjectTagsCount: [7],
  getProjectRefCounts: [7],
  getPipelines: [7],
  getPipelinePage: [7, { page: 2, status: 'failed', updatedAfter: NOW }],
  getAllActivePipelines: [],
  getPipeline: [7, 11],
  getPipelineDurations: [7, [{ id: 11, status: 'success' }]],
  retryPipeline: [7, 11],
  cancelPipeline: [7, 11],
  getPipelineJobs: [7, 11],
  getProjectJobs: [7, ['running', 'pending']],
  getJob: [7, 13],
  getJobTrace: [7, 13],
  retryJob: [7, 13],
  cancelJob: [7, 13],
  playJob: [7, 13],
  getRunners: [],
  getRunner: [3],
  getRunnerJobs: [3],
  getPipelineStats: [],
  getJobArtifacts: [7],
  getAllArtifacts: [],
  deleteArtifacts: [7, 13],
  getContainerRepositories: [7],
  getAllContainerRepositories: [],
  getContainerTags: [7, 5],
  deleteContainerTag: [7, 5, 'v1.2.3-rc_1'],
  deleteContainerRepository: [7, 5],
  getInsightsSummary: [],
  getFailureAnalysis: [],
  getFlakyTests: [],
  getPerformanceBottlenecks: [],
  getDeploymentFrequency: [],
};

const PRIVATE_HELPERS = new Set([
  'constructor',
  'post',
  'delete',
  'countItems',
  'mutate',
  'getProjectRunners',
  'withRunnerDetails',
]);

function publicMethodNames(): string[] {
  return Object.getOwnPropertyNames(GitLabAPI.prototype).filter((name) => !PRIVATE_HELPERS.has(name));
}

async function callEveryMethod(api: GitLabAPI): Promise<void> {
  const target = api as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const [name, args] of Object.entries(METHOD_CALLS)) {
    invalidateCache();
    await target[name](...args);
  }
}

function routeKey(method: string, url: string): string {
  const match = matchProxyRoute(method, url.split('/'));
  if (!match.ok) throw new Error(`${method} ${url} is not in the proxy allowlist (${match.reason})`);
  return `${match.route.method} ${match.route.pattern}`;
}

describe('GitLabAPI (browser client via the server proxy)', () => {
  let logSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    invalidateCache();
    resetGitLabAPI();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('covers every public method in the call table', () => {
    expect(publicMethodNames().sort()).toEqual(Object.keys(METHOD_CALLS).sort());
  });

  it('only calls allowlisted proxy routes, and uses the whole allowlist', async () => {
    const api = new GitLabAPI();
    const requests = attachRecorder(api);
    await callEveryMethod(api);

    const fallbackApi = new GitLabAPI();
    const fallbackRequests = attachRecorder(fallbackApi, { denyAdminRunners: true });
    invalidateCache();
    await fallbackApi.getRunners();

    const all = [...requests, ...fallbackRequests];
    expect(all.length).toBeGreaterThan(0);

    const used = new Set<string>();
    for (const req of all) {
      expect(req.baseURL).toBe(GITLAB_PROXY_BASE_URL);
      expect(req.url).not.toMatch(/^\//);
      expect(req.url).not.toContain('%');
      expect(areSegmentsSafe(req.url.split('/'))).toBe(true);
      used.add(routeKey(req.method, req.url));
    }

    const allowlisted = PROXY_ALLOWLIST.map((r) => `${r.method} ${r.pattern}`).sort();
    expect(Array.from(used).sort()).toEqual(allowlisted);
  });

  it('never sends a GitLab token and adds the CSRF header to mutations only', async () => {
    const api = new GitLabAPI();
    const requests = attachRecorder(api);
    await callEveryMethod(api);

    for (const req of requests) {
      const headerNames = Object.keys(req.headers).map((h) => h.toLowerCase());
      expect(headerNames).not.toContain('private-token');
      expect(headerNames).not.toContain('authorization');
      if (req.method === 'GET') {
        expect(headerNames).not.toContain('x-csrf-token');
      } else {
        expect(req.headers['x-csrf-token']).toBe('csrf-test');
      }
    }
  });

  it('does not expose a config/token accessor or the removed artifact download', () => {
    const api = new GitLabAPI() as unknown as Record<string, unknown>;
    expect(api.getConfig).toBeUndefined();
    expect(api.downloadArtifact).toBeUndefined();
  });

  it.each(['bad/tag', '..', '.', '%2e%2e', 'a%2Fb', 'tag with space', 'x'.repeat(129), ''])(
    'refuses container tag %p before making a request',
    async (tag) => {
      const api = new GitLabAPI();
      const requests = attachRecorder(api);

      await expect(api.deleteContainerTag(7, 5, tag)).rejects.toThrow('Invalid GitLab path segment');
      expect(requests).toHaveLength(0);
    }
  );

  describe('apiPath', () => {
    it('joins ids and literals without a leading slash or encoding', () => {
      expect(apiPath('projects', 12, 'registry', 'repositories', 3, 'tags', 'v1.0_rc-2')).toBe(
        'projects/12/registry/repositories/3/tags/v1.0_rc-2'
      );
    });

    it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])('rejects id %p', (id) => {
      expect(() => apiPath('projects', id)).toThrow('Invalid GitLab id');
    });
  });

  describe('getPipelinePage', () => {
    function withResponse(headers: Record<string, string>) {
      const api = new GitLabAPI();
      const seen: InternalAxiosRequestConfig[] = [];
      const http = (api as unknown as { api: AxiosInstance }).api;
      http.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        seen.push(config);
        return { data: [ITEM], status: 200, statusText: 'OK', headers, config };
      };
      return { api, seen };
    }

    it('sends the filters to GitLab and returns the pagination headers', async () => {
      const { api, seen } = withResponse({
        'x-page': '2',
        'x-per-page': '20',
        'x-total': '55',
        'x-total-pages': '3',
        'x-next-page': '3',
      });

      const result = await api.getPipelinePage(7, { page: 2, status: 'failed', updatedAfter: NOW });

      expect(seen[0].url).toBe('projects/7/pipelines');
      expect(seen[0].params).toEqual({
        page: 2,
        per_page: 20,
        order_by: 'updated_at',
        status: 'failed',
        updated_after: NOW,
      });
      expect(result).toEqual({
        pipelines: [ITEM],
        page: 2,
        perPage: 20,
        total: 55,
        totalPages: 3,
        nextPage: 3,
      });
    });

    it('omits unset filters and is not served from the cache', async () => {
      const { api, seen } = withResponse({});

      await api.getPipelinePage(7);
      await api.getPipelinePage(7);

      expect(seen).toHaveLength(2);
      expect(seen[0].params).toEqual({ page: 1, per_page: 20, order_by: 'updated_at' });
    });
  });

  describe('project ref counts', () => {
    function withHeaders(headers: Record<string, string>, data: unknown[] = [ITEM]) {
      const api = new GitLabAPI();
      const seen: InternalAxiosRequestConfig[] = [];
      const http = (api as unknown as { api: AxiosInstance }).api;
      http.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        seen.push(config);
        const total = config.url?.endsWith('branches') ? headers.branches : headers.tags;
        return {
          data,
          status: 200,
          statusText: 'OK',
          headers: total === undefined ? {} : { 'x-total': total },
          config,
        };
      };
      return { api, seen };
    }

    it('reads branch and tag totals from X-Total with per_page=1', async () => {
      const { api, seen } = withHeaders({ branches: '14', tags: '3' });

      await expect(api.getProjectRefCounts(7)).resolves.toEqual({ branches: 14, tags: 3 });
      expect(seen.map((c) => [c.url, c.params])).toEqual([
        ['projects/7/repository/branches', { per_page: 1 }],
        ['projects/7/repository/tags', { per_page: 1 }],
      ]);
    });

    it('caches the counts per project', async () => {
      const { api, seen } = withHeaders({ branches: '2', tags: '0' });

      await api.getProjectRefCounts(7);
      await api.getProjectRefCounts(7);

      expect(seen).toHaveLength(2);
    });

    it('reports an unknown count when GitLab omits X-Total', async () => {
      const { api } = withHeaders({});

      await expect(api.getProjectRefCounts(7)).resolves.toEqual({ branches: null, tags: null });
    });

    it('reports an unknown count when the request fails', async () => {
      const api = new GitLabAPI();
      const http = (api as unknown as { api: AxiosInstance }).api;
      http.defaults.adapter = async () => {
        throw new Error('boom');
      };

      await expect(api.getProjectBranchesCount(7)).resolves.toBeNull();
    });

    it.each([
      [[], {}, 0],
      [[ITEM], { 'x-next-page': '' }, 1],
      [[ITEM], { 'x-next-page': '2' }, null],
      [[ITEM], { 'x-total': '10001' }, 10001],
    ])('countFromResponse(%p, %p) is %p', (data, headers, expected) => {
      expect(countFromResponse(data, headers)).toBe(expected);
    });
  });

  describe('job actions', () => {
    it.each([
      ['playJob', 'projects/7/jobs/13/play'],
      ['retryJob', 'projects/7/jobs/13/retry'],
      ['cancelJob', 'projects/7/jobs/13/cancel'],
    ] as const)('%s posts to %s', async (method, url) => {
      const api = new GitLabAPI();
      const requests = attachRecorder(api);

      await api[method](7, 13);

      expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([`POST ${url}`]);
    });
  });

  describe('getPipelineDurations', () => {
    it('reads finished pipelines only, at most `limit`, and caches each duration', async () => {
      const api = new GitLabAPI();
      const requests = attachRecorder(api);
      const http = (api as unknown as { api: AxiosInstance }).api;
      const record = http.defaults.adapter as (config: InternalAxiosRequestConfig) => Promise<AxiosResponse>;
      http.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        const response = await record(config);
        const id = Number((config.url ?? '').split('/').pop());
        return { ...response, data: { id, duration: id * 10 } };
      };
      const pipelines = [
        { id: 1, status: 'running' },
        { id: 2, status: 'success' },
        { id: 3, status: 'failed' },
        { id: 4, status: 'canceled' },
        { id: 5, status: 'success' },
      ] as Pipeline[];

      await expect(api.getPipelineDurations(7, pipelines, 3)).resolves.toEqual([20, 30, 40]);
      expect(requests.map((r) => r.url)).toEqual(['projects/7/pipelines/2', 'projects/7/pipelines/3', 'projects/7/pipelines/4']);

      await api.getPipelineDurations(7, pipelines, 3);
      expect(requests).toHaveLength(3);
    });

    it('skips pipelines whose details fail instead of failing the whole call', async () => {
      const api = new GitLabAPI();
      const http = (api as unknown as { api: AxiosInstance }).api;
      http.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        if (config.url?.endsWith('/2')) throw Object.assign(new Error('boom'), { response: { status: 500, data: {} } });
        return { data: { duration: 50 }, status: 200, statusText: 'OK', headers: {}, config };
      };
      const pipelines = [{ id: 2, status: 'success' }, { id: 3, status: 'success' }] as Pipeline[];
      await expect(api.getPipelineDurations(7, pipelines)).resolves.toEqual([50]);
    });
  });

  describe('getRunners', () => {
    type Reply = { status: number; data?: unknown };
    function withRoutes(route: (url: string) => Reply) {
      const api = new GitLabAPI();
      const urls: string[] = [];
      let inFlight = 0;
      let maxInFlight = 0;
      const http = (api as unknown as { api: AxiosInstance }).api;
      http.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        const url = config.url ?? '';
        urls.push(url);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 0));
        inFlight--;
        const reply = route(url);
        if (reply.status >= 400) {
          throw Object.assign(new Error(`HTTP ${reply.status}`), { response: { status: reply.status, data: {} } });
        }
        return { data: reply.data, status: reply.status, statusText: 'OK', headers: {}, config };
      };
      return { api, urls, maxInFlight: () => maxInFlight };
    }

    const summary = (id: number) => ({ id, description: `r${id}`, status: 'online' });
    const detail = (id: number) => ({ ...summary(id), version: '17.5.0', tag_list: ['docker'], contacted_at: NOW });

    it('serves repeat calls from the cache unless forced', async () => {
      const api = new GitLabAPI();
      const requests = attachRecorder(api);
      const listCalls = () => requests.filter((r) => r.url === 'runners/all').length;

      await api.getRunners(1, 100);
      await api.getRunners(1, 100);
      expect(listCalls()).toBe(1);

      await api.getRunners(1, 100, { force: true });
      expect(listCalls()).toBe(2);
    });

    it('fetches runner details at most 6 at a time', async () => {
      const runners = Array.from({ length: 20 }, (_, i) => summary(i + 1));
      const { api, urls, maxInFlight } = withRoutes((url) =>
        url === 'runners/all' ? { status: 200, data: runners } : { status: 200, data: detail(Number(url.split('/')[1])) }
      );

      const result = await api.getRunners(1, 100);

      expect(urls.filter((u) => /^runners\/\d+$/.test(u))).toHaveLength(20);
      expect(maxInFlight()).toBeLessThanOrEqual(6);
      expect(result.map((r) => r.version)).toEqual(Array(20).fill('17.5.0'));
    });

    it('skips the detail request when the list entry already has the fields', async () => {
      const { api, urls } = withRoutes(() => ({ status: 200, data: [detail(1), detail(2)] }));

      await api.getRunners(1, 100);

      expect(urls).toEqual(['runners/all']);
    });

    it('keeps the list entry when one detail request fails with a server error', async () => {
      const { api } = withRoutes((url) =>
        url === 'runners/all' ? { status: 200, data: [summary(1)] } : { status: 500 }
      );

      await expect(api.getRunners(1, 100)).resolves.toEqual([summary(1)]);
    });

    it.each([403, 404])('falls back to project runners when runners/all answers %i', async (status) => {
      const { api, urls } = withRoutes((url) => {
        if (url === 'runners/all') return { status };
        if (url === 'projects') return { status: 200, data: [{ id: 7 }, { id: 8 }] };
        if (url === 'projects/8/runners') return { status: 403 };
        if (url.endsWith('/runners')) return { status: 200, data: [summary(3)] };
        return { status: 200, data: detail(3) };
      });

      const result = await api.getRunners(1, 100);

      expect(result).toEqual([detail(3)]);
      expect(urls).toContain('projects/7/runners');
    });

    it.each([401, 429, 500, 502])('rethrows %i from runners/all instead of falling back', async (status) => {
      const { api, urls } = withRoutes(() => ({ status }));

      await expect(api.getRunners(1, 100)).rejects.toMatchObject({ response: { status } });
      expect(urls).toEqual(['runners/all']);
    });

    it.each([401, 429])('stops on %i from a detail request', async (status) => {
      const { api } = withRoutes((url) =>
        url === 'runners/all' ? { status: 200, data: [summary(1), summary(2)] } : { status }
      );

      await expect(api.getRunners(1, 100)).rejects.toMatchObject({ response: { status } });
    });

    it('rethrows a rate limit from a project runners request in the fallback', async () => {
      const { api } = withRoutes((url) => {
        if (url === 'runners/all') return { status: 403 };
        if (url === 'projects') return { status: 200, data: [{ id: 7 }] };
        return { status: 429 };
      });

      await expect(api.getRunners(1, 100)).rejects.toMatchObject({ response: { status: 429 } });
    });
  });

  describe('client cache', () => {
    function withCounter() {
      const api = new GitLabAPI();
      const urls: string[] = [];
      const signals: Array<AbortSignal | undefined> = [];
      let release: () => void = () => undefined;
      let gate: Promise<void> | null = null;
      const http = (api as unknown as { api: AxiosInstance }).api;
      http.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        urls.push(`${(config.method ?? 'get').toUpperCase()} ${config.url}`);
        signals.push(config.signal as AbortSignal | undefined);
        if (gate && config.method === 'get') await gate;
        if ((config.signal as AbortSignal | undefined)?.aborted) {
          throw Object.assign(new Error('canceled'), { name: 'CanceledError' });
        }
        return { data: [ITEM], status: 200, statusText: 'OK', headers: {}, config };
      };
      return {
        api,
        urls,
        signals,
        hold() {
          gate = new Promise<void>((resolve) => {
            release = () => {
              gate = null;
              resolve();
            };
          });
        },
        release: () => release(),
      };
    }

    it('shares one request between concurrent callers of the same key', async () => {
      const { api, urls } = withCounter();

      const [a, b] = await Promise.all([api.getProjects(1, 20), api.getProjects(1, 20)]);

      expect(urls).toEqual(['GET projects']);
      expect(a).toBe(b);
    });

    it('forgets a failed in-flight request so the next call retries', async () => {
      const api = new GitLabAPI();
      const http = (api as unknown as { api: AxiosInstance }).api;
      let calls = 0;
      http.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        calls++;
        if (calls === 1) throw new Error('boom');
        return { data: [ITEM], status: 200, statusText: 'OK', headers: {}, config };
      };

      await expect(api.getProjects(1, 20)).rejects.toThrow('boom');
      await expect(api.getProjects(1, 20)).resolves.toEqual([ITEM]);
      expect(calls).toBe(2);
    });

    it('passes the abort signal to axios and refetches for a caller whose own signal is live', async () => {
      const { api, urls, signals, hold, release } = withCounter();
      const controller = new AbortController();
      hold();

      const first = api.getPipelines(7, 1, 20, { signal: controller.signal });
      const second = api.getPipelines(7, 1, 20);
      controller.abort();
      release();

      expect(isAbortError(await first.catch((error: unknown) => error))).toBe(true);
      await expect(second).resolves.toEqual([ITEM]);
      expect(signals[0]).toBe(controller.signal);
      expect(urls).toHaveLength(2);
    });

    it('does not cache a response that was in flight while the cache was invalidated', async () => {
      const { api, urls, hold, release } = withCounter();
      hold();
      const pending = api.getPipelines(7);
      await api.retryJob(7, 13).catch(() => undefined);
      release();
      await pending;

      await api.getPipelines(7);
      expect(urls.filter((u) => u === 'GET projects/7/pipelines')).toHaveLength(2);
    });

    it.each([
      ['retryJob', [7, 13]],
      ['playJob', [7, 13]],
      ['cancelJob', [7, 13]],
      ['retryPipeline', [7, 11]],
      ['cancelPipeline', [7, 11]],
    ] as const)('%s drops the cached pipelines and jobs of the project', async (method, args) => {
      const { api, urls } = withCounter();
      await api.getPipelines(7);
      await api.getPipelineJobs(7, 11);
      await api.getPipelines(8);
      urls.length = 0;

      await (api[method] as (...a: number[]) => Promise<unknown>)(...args);
      await api.getPipelines(7);
      await api.getPipelineJobs(7, 11);
      await api.getPipelines(8);

      expect(urls.filter((u) => u.startsWith('GET'))).toEqual([
        'GET projects/7/pipelines',
        'GET projects/7/pipelines/11/jobs',
      ]);
    });

    it('deleteArtifacts drops the artifact list', async () => {
      const { api, urls } = withCounter();
      await api.getAllArtifacts();
      const before = urls.length;
      await api.getAllArtifacts();
      expect(urls).toHaveLength(before);

      await api.deleteArtifacts(7, 13);
      await api.getAllArtifacts();
      expect(urls.filter((u) => u === 'GET projects/7/jobs')).toHaveLength(2);
    });

    it.each([
      ['deleteContainerTag', [7, 5, 'v1']],
      ['deleteContainerRepository', [7, 5]],
    ] as const)('%s drops the tags of that repository and the repository list', async (method, args) => {
      const { api, urls } = withCounter();
      await api.getContainerTags(7, 5);
      await api.getContainerTags(7, 55);
      await api.getAllContainerRepositories();
      urls.length = 0;

      await (api[method] as (...a: unknown[]) => Promise<unknown>)(...args);
      await api.getContainerTags(7, 5);
      await api.getContainerTags(7, 55);
      await api.getAllContainerRepositories();

      expect(urls.filter((u) => u.startsWith('GET'))).toEqual([
        'GET projects/7/registry/repositories/5/tags',
        'GET projects/7/registry/repositories',
      ]);
    });

    it.each(['starProject', 'unstarProject'] as const)('%s drops the cached project lists', async (method) => {
      const { api, urls } = withCounter();
      await api.getProjects(1, 20);
      await api[method](7);
      await api.getProjects(1, 20);

      expect(urls.filter((u) => u === 'GET projects')).toHaveLength(2);
    });

    it('invalidates even when the mutation fails', async () => {
      const api = new GitLabAPI();
      const http = (api as unknown as { api: AxiosInstance }).api;
      const urls: string[] = [];
      http.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        urls.push(`${config.method?.toUpperCase()} ${config.url}`);
        if (config.method === 'post') throw new Error('timeout');
        return { data: [ITEM], status: 200, statusText: 'OK', headers: {}, config };
      };
      await api.getPipelines(7);
      await expect(api.cancelJob(7, 13)).rejects.toThrow('timeout');
      await api.getPipelines(7);

      expect(urls.filter((u) => u === 'GET projects/7/pipelines')).toHaveLength(2);
    });
  });

  describe('mapWithConcurrency', () => {
    it('keeps the input order and the limit', async () => {
      let active = 0;
      let peak = 0;
      const result = await mapWithConcurrency([5, 1, 4, 2, 3, 0, 6, 7], 3, async (n) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, n));
        active--;
        return n * 10;
      });
      expect(result).toEqual([50, 10, 40, 20, 30, 0, 60, 70]);
      expect(peak).toBe(3);
    });

    it('stops starting items after a failure', async () => {
      const started: number[] = [];
      await expect(
        mapWithConcurrency([1, 2, 3, 4, 5], 1, async (n) => {
          started.push(n);
          if (n === 2) throw new Error('bad');
          return n;
        })
      ).rejects.toThrow('bad');
      expect(started).toEqual([1, 2]);
    });

    it('rejects when the signal is aborted', async () => {
      const controller = new AbortController();
      controller.abort();
      await expect(mapWithConcurrency([1], 2, async (n) => n, controller.signal)).rejects.toBeDefined();
    });

    it('handles an empty list', async () => {
      await expect(mapWithConcurrency([], 6, async (n) => n)).resolves.toEqual([]);
    });
  });

  describe('parsePagination', () => {
    it('reports unknown totals when GitLab omits the count', () => {
      expect(parsePagination({ 'x-page': '4', 'x-per-page': '20', 'x-next-page': '5' }, 4, 20)).toEqual({
        page: 4,
        perPage: 20,
        total: null,
        totalPages: null,
        nextPage: 5,
      });
    });

    it('treats an empty next-page header as the last page', () => {
      expect(parsePagination({ 'x-total': '41', 'x-total-pages': '3', 'x-next-page': '' }, 3, 20)).toMatchObject({
        total: 41,
        totalPages: 3,
        nextPage: null,
      });
    });

    it('falls back to the requested page and ignores malformed values', () => {
      expect(parsePagination({ 'x-page': 'abc', 'x-total': '-1', 'x-total-pages': '1.5' }, 2, 10)).toEqual({
        page: 2,
        perPage: 10,
        total: null,
        totalPages: null,
        nextPage: null,
      });
      expect(parsePagination(undefined, 1, 20).total).toBeNull();
    });
  });

  describe('getGitLabAPIAsync', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
      global.fetch = originalFetch;
    });

    function mockConfig(response: { ok: boolean; body?: unknown }) {
      const fetchMock = jest.fn().mockResolvedValue({
        ok: response.ok,
        json: () => Promise.resolve(response.body),
      });
      global.fetch = fetchMock as unknown as typeof fetch;
      return fetchMock;
    }

    it('reads the masked config and returns the proxy client', async () => {
      const fetchMock = mockConfig({ ok: true, body: { tokenConfigured: true, token: '***MASKED***' } });

      const api = await getGitLabAPIAsync();

      expect(api).toBeInstanceOf(GitLabAPI);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('/api/config');
    });

    it('throws the not-configured error when no token is stored', async () => {
      mockConfig({ ok: true, body: { tokenConfigured: false, token: '' } });

      await expect(getGitLabAPIAsync()).rejects.toThrow(GITLAB_NOT_CONFIGURED_MESSAGE);
    });

    it('throws when the config cannot be loaded', async () => {
      mockConfig({ ok: false });

      await expect(getGitLabAPIAsync()).rejects.toThrow(GITLAB_NOT_CONFIGURED_MESSAGE);
    });

    it('checks the config once and shares the request between concurrent callers', async () => {
      const fetchMock = mockConfig({ ok: true, body: { tokenConfigured: true } });

      const [a, b] = await Promise.all([getGitLabAPIAsync(), getGitLabAPIAsync()]);
      await getGitLabAPIAsync();

      expect(a).toBe(b);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('re-checks a negative answer only after a few seconds', async () => {
      jest.useFakeTimers();
      try {
        const fetchMock = mockConfig({ ok: true, body: { tokenConfigured: false } });
        await expect(getGitLabAPIAsync()).rejects.toThrow(GITLAB_NOT_CONFIGURED_MESSAGE);
        await expect(getGitLabAPIAsync()).rejects.toThrow(GITLAB_NOT_CONFIGURED_MESSAGE);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(5000);
        mockConfig({ ok: true, body: { tokenConfigured: true } });
        await expect(getGitLabAPIAsync()).resolves.toBeInstanceOf(GitLabAPI);
      } finally {
        jest.useRealTimers();
      }
    });

    it('asks again after resetGitLabAPI()', async () => {
      const fetchMock = mockConfig({ ok: true, body: { tokenConfigured: true } });
      await getGitLabAPIAsync();

      resetGitLabAPI();
      mockConfig({ ok: true, body: { tokenConfigured: false } });
      await expect(getGitLabAPIAsync()).rejects.toThrow(GITLAB_NOT_CONFIGURED_MESSAGE);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('ignores a check that was in flight when resetGitLabAPI() ran', async () => {
      let answer: (value: unknown) => void = () => undefined;
      global.fetch = jest.fn().mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        })
      ) as unknown as typeof fetch;
      const stale = getGitLabAPIAsync();
      resetGitLabAPI();
      answer({ ok: true, json: () => Promise.resolve({ tokenConfigured: true }) });
      await stale;

      const fetchMock = mockConfig({ ok: true, body: { tokenConfigured: false } });
      await expect(getGitLabAPIAsync()).rejects.toThrow(GITLAB_NOT_CONFIGURED_MESSAGE);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('asks again after the proxy reports that GitLab is not configured', async () => {
      const fetchMock = mockConfig({ ok: true, body: { tokenConfigured: true } });
      const api = await getGitLabAPIAsync();
      const http = (api as unknown as { api: AxiosInstance }).api;
      http.defaults.adapter = async () => {
        throw Object.assign(new Error('Conflict'), {
          response: { status: 409, data: { code: 'GITLAB_NOT_CONFIGURED' } },
        });
      };

      await expect(api.getProject(7)).rejects.toThrow('Conflict');
      await getGitLabAPIAsync();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
