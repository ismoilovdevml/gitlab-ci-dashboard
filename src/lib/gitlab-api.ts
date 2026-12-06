import axios, { AxiosInstance } from 'axios';
import { withCsrf } from './api/csrf-client';
import { mapWithConcurrency } from './concurrency';

/**
 * Server-side proxy for the GitLab REST API (`src/app/api/gitlab/v4`). The
 * browser never sees the GitLab URL or token; the proxy adds them.
 */
export const GITLAB_PROXY_BASE_URL = '/api/gitlab/v4';

// Mirrors the proxy's `:tag` placeholder. Segments are never percent-encoded:
// the proxy rejects any `%`, so anything outside this set could not be sent anyway.
const PATH_SEGMENT = /^[A-Za-z0-9_.-]{1,128}$/;

/** Build a proxy path from ids and literal segments, e.g. `projects/12/jobs`. */
export function apiPath(...segments: Array<string | number>): string {
  return segments
    .map((segment) => {
      if (typeof segment === 'number') {
        if (!Number.isSafeInteger(segment) || segment < 1) {
          throw new Error(`Invalid GitLab id: ${segment}`);
        }
        return String(segment);
      }
      if (!PATH_SEGMENT.test(segment) || segment === '.' || segment === '..') {
        throw new Error('Invalid GitLab path segment');
      }
      return segment;
    })
    .join('/');
}

// Cache TTL constants (in seconds)
export const CacheTTL = {
  REALTIME: 5,      // 5 seconds - for active jobs/pipelines (near real-time)
  SHORT: 30,        // 30 seconds
  MEDIUM: 120,      // 2 minutes
  LONG: 300,        // 5 minutes
  VERY_LONG: 900    // 15 minutes
};

// LRU Cache with max size limit to prevent memory leaks
class LRUCache<T> {
  private cache = new Map<string, { data: T; expires: number }>();
  private maxSize: number;

  constructor(maxSize: number = 1000) {
    this.maxSize = maxSize;
  }

  get(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expires) {
      this.cache.delete(key);
      return null;
    }

    // Move to end (most recently used)
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.data;
  }

  set(key: string, data: T, ttlSeconds: number): void {
    // Delete if exists to update position
    if (this.cache.has(key)) {
      this.cache.delete(key);
    }

    // Evict oldest entries if at max size
    while (this.cache.size >= this.maxSize) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) {
        this.cache.delete(firstKey);
      }
    }

    this.cache.set(key, {
      data,
      expires: Date.now() + ttlSeconds * 1000,
    });
  }

  delete(key: string): boolean {
    return this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
  }

  keys(): IterableIterator<string> {
    return this.cache.keys();
  }

  get size(): number {
    return this.cache.size;
  }

  // Clean up expired entries
  cleanup(): number {
    const now = Date.now();
    let cleaned = 0;
    for (const [key, entry] of this.cache.entries()) {
      if (now > entry.expires) {
        this.cache.delete(key);
        cleaned++;
      }
    }
    return cleaned;
  }
}

// LRU cache with max 1000 entries to prevent memory leaks
const clientCache = new LRUCache<unknown>(1000);

// Requests still in flight, by cache key, so concurrent callers share one.
const inflight = new Map<string, Promise<unknown>>();

// Bumped on every invalidation. A request that started before an invalidation
// must not write its (possibly stale) result back into the cache.
let cacheGeneration = 0;

function getCached<T>(key: string): T | null {
  return clientCache.get(key) as T | null;
}

function setCache(key: string, data: unknown, ttlSeconds: number): void {
  clientCache.set(key, data, ttlSeconds);
}

/** True for an axios cancellation or a DOM AbortError. */
export function isAbortError(error: unknown): boolean {
  if (axios.isCancel(error)) return true;
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'CanceledError');
}

export interface RequestOptions {
  /** Aborts the HTTP request (e.g. when the component unmounts). */
  signal?: AbortSignal;
}

interface CachedFetchOptions extends RequestOptions {
  /** Skip the cached value and in-flight request; the result is still cached. */
  force?: boolean;
}

/**
 * Serves `key` from the cache, or joins a request for the same key that is
 * already in flight, or starts `fetcher`. The in-flight entry is removed when
 * the request settles.
 */
async function cachedFetch<T>(
  key: string,
  fetcher: (signal?: AbortSignal) => Promise<T>,
  ttlSeconds: number,
  options: CachedFetchOptions = {}
): Promise<T> {
  const { force = false, signal } = options;
  if (!force) {
    const cached = getCached<T>(key);
    if (cached !== null) return cached;

    const pending = inflight.get(key) as Promise<T> | undefined;
    if (pending) {
      try {
        return await pending;
      } catch (error) {
        // The shared request was aborted by the caller that started it; this
        // caller still wants the data, so fetch it again below.
        if (!isAbortError(error) || signal?.aborted) throw error;
      }
    }
  }

  const generation = cacheGeneration;
  const promise = fetcher(signal).then((data) => {
    if (generation === cacheGeneration) setCache(key, data, ttlSeconds);
    return data;
  });
  inflight.set(key, promise);
  const settle = () => {
    if (inflight.get(key) === promise) inflight.delete(key);
  };
  promise.then(settle, settle);
  return promise;
}

function dropKeys(matches: (key: string) => boolean): void {
  cacheGeneration++;
  for (const key of Array.from(clientCache.keys())) {
    if (matches(key)) clientCache.delete(key);
  }
  for (const key of Array.from(inflight.keys())) {
    if (matches(key)) inflight.delete(key);
  }
}

/**
 * Drops cached entries per `prefixes`: one ending in `:` matches every key
 * that starts with it, any other matches that key exactly or as a `key:` prefix.
 */
function invalidatePrefixes(...prefixes: string[]): void {
  dropKeys((key) =>
    prefixes.some((prefix) => key === prefix || key.startsWith(prefix.endsWith(':') ? prefix : `${prefix}:`))
  );
}

// Cache keys touched by a job or pipeline action in `projectId`.
function pipelineKeys(projectId: number): string[] {
  return [
    `gitlab:pipelines:${projectId}:`,
    `gitlab:jobs:${projectId}:`,
    'gitlab:active-pipelines',
    'gitlab:runner:',
    'gitlab:insights:',
  ];
}

// Cache keys touched by deleting a container tag or repository.
function registryKeys(projectId: number, repositoryId: number): string[] {
  return [`gitlab:container:tags:${projectId}:${repositoryId}`, 'gitlab:container:repositories:'];
}

/** Parallel GitLab requests per fan-out (browser allows ~6 per host on HTTP/1.1). */
export const REQUEST_CONCURRENCY = 6;

const FINISHED_PIPELINE_STATUSES: ReadonlySet<string> = new Set(['success', 'failed', 'canceled']);

// Export cache utilities for external use
export const invalidateCache = async (pattern?: string) => {
  if (!pattern) {
    cacheGeneration++;
    clientCache.clear();
    inflight.clear();
    return;
  }
  dropKeys((key) => key.includes(pattern));
};

export const getCache = () => {
  return {
    getStats: () => ({
      size: clientCache.size,
      maxSize: 1000,
      entries: Array.from(clientCache.keys())
    }),
    cleanup: () => clientCache.cleanup(),
  };
};

export interface Pipeline {
  id: number;
  project_id: number;
  status: 'created' | 'waiting_for_resource' | 'preparing' | 'pending' | 'running' | 'success' | 'failed' | 'canceled' | 'skipped' | 'manual';
  ref: string;
  sha: string;
  web_url: string;
  created_at: string;
  updated_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  duration?: number | null;
  user?: {
    name: string;
    username: string;
    avatar_url: string;
  } | null;
}

export interface Job {
  id: number;
  status: string;
  stage: string;
  name: string;
  ref: string;
  created_at: string;
  started_at: string;
  finished_at: string;
  duration: number;
  user: {
    name: string;
    username: string;
    avatar_url: string;
  };
  commit: {
    id: string;
    short_id: string;
    title: string;
    author_name: string;
  };
  pipeline: {
    id: number;
    project_id: number;
    ref: string;
    sha: string;
    status: string;
  };
  web_url: string;
  project: {
    id: number;
    name: string;
    name_with_namespace: string;
  };
  artifacts_file?: {
    filename: string;
    size: number;
  };
}

export interface Project {
  id: number;
  name: string;
  name_with_namespace: string;
  path: string;
  path_with_namespace: string;
  description: string;
  web_url: string;
  avatar_url: string;
  star_count: number;
  forks_count: number;
  last_activity_at: string;
  created_at: string;
  visibility: 'public' | 'private' | 'internal';
  namespace: {
    id: number;
    name: string;
    path: string;
    kind: string;
    full_path: string;
  };
  statistics?: {
    commit_count: number;
    storage_size: number;
    repository_size: number;
    wiki_size: number;
    lfs_objects_size: number;
    job_artifacts_size: number;
    packages_size: number;
    snippets_size: number;
  };
  // Additional fields for detailed view
  open_issues_count?: number;
  default_branch?: string;
}

export interface Runner {
  id: number;
  description: string;
  ip_address: string;
  active: boolean;
  paused: boolean;
  is_shared: boolean;
  runner_type: string;
  name: string;
  online: boolean;
  status: 'online' | 'offline' | 'not_connected' | 'paused';
  contacted_at: string | null;
  architecture: string | null;
  platform: string | null;
  revision: string;
  version: string;
  access_level: string;
  maximum_timeout: number | null;
  tag_list: string[];
  run_untagged: boolean;
  locked: boolean;
  created_at: string;
  projects: Array<{
    id: number;
    name: string;
  }>;
}

export interface PipelineStats {
  total: number;
  running: number;
  pending: number;
  success: number;
  failed: number;
  canceled: number;
}

export interface Artifact {
  id: number;
  file_type: string;
  size: number;
  filename: string;
  file_format: string;
  created_at: string;
  expired_at: string | null;
  expire_at: string | null;
}

export interface JobArtifact extends Job {
  artifacts?: Artifact[];
  artifacts_file?: {
    filename: string;
    size: number;
  };
}

export interface ContainerRepository {
  id: number;
  name: string;
  path: string;
  project_id: number;
  location: string;
  created_at: string;
  cleanup_policy_started_at: string | null;
  tags_count: number;
  tags?: ContainerTag[];
}

export interface ContainerTag {
  name: string;
  path: string;
  location: string;
  revision: string;
  short_revision: string;
  digest: string;
  created_at: string;
  total_size: number;
}

// CI/CD Insights Interfaces
export interface FailureAnalysis {
  job_id: number;
  job_name: string;
  project_name: string;
  failure_reason: string;
  error_message: string;
  failure_type: 'script_failure' | 'runner_system_failure' | 'timeout' | 'cancelled' | 'unknown';
  failed_at: string;
  duration: number;
  retry_count: number;
}

export interface FlakyTest {
  test_name: string;
  job_name: string;
  project_name: string;
  total_runs: number;
  failure_count: number;
  success_count: number;
  failure_rate: number;
  last_failed: string;
  trend: 'improving' | 'worsening' | 'stable';
}

export interface PerformanceBottleneck {
  stage: string;
  job_name: string;
  project_name: string;
  avg_duration: number;
  max_duration: number;
  min_duration: number;
  total_runs: number;
  trend: 'improving' | 'worsening' | 'stable';
}

export interface ResourceUsage {
  timestamp: string;
  cpu_usage: number;
  memory_usage: number;
  disk_usage: number;
  active_runners: number;
  queued_jobs: number;
}

export interface DeploymentFrequency {
  project_name: string;
  total_deployments: number;
  successful_deployments: number;
  failed_deployments: number;
  avg_deployment_time: number;
  deployments_per_day: number;
  last_deployment: string;
  trend: 'increasing' | 'decreasing' | 'stable';
}

export interface InsightsSummary {
  total_pipelines: number;
  successful_pipelines: number;
  failed_pipelines: number;
  success_rate: number;
  avg_pipeline_duration: number;
  total_deployments: number;
  mttr: number; // Mean Time To Recovery
  change_failure_rate: number;
}

export interface PipelinePageOptions {
  page?: number;
  perPage?: number;
  status?: Pipeline['status'];
  /** ISO 8601 timestamp. */
  updatedAfter?: string;
}

export interface Pagination {
  page: number;
  perPage: number;
  /** Null when GitLab omits the count (it does for large result sets). */
  total: number | null;
  totalPages: number | null;
  nextPage: number | null;
}

export interface PipelinePage extends Pagination {
  pipelines: Pipeline[];
}

function headerInt(headers: unknown, name: string): number | null {
  const bag = headers as Record<string, unknown> | undefined;
  const raw = bag?.[name];
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const value = Number(raw);
  return raw !== '' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Reads GitLab's offset-pagination headers (axios lower-cases header names). */
export function parsePagination(headers: unknown, page: number, perPage: number): Pagination {
  const nextPage = headerInt(headers, 'x-next-page');
  return {
    page: headerInt(headers, 'x-page') || page,
    perPage: headerInt(headers, 'x-per-page') || perPage,
    total: headerInt(headers, 'x-total'),
    totalPages: headerInt(headers, 'x-total-pages'),
    nextPage: nextPage && nextPage > 0 ? nextPage : null,
  };
}

export interface ProjectRefCounts {
  branches: number | null;
  tags: number | null;
}

/**
 * Total from a `per_page=1` list request. GitLab omits `X-Total` for very
 * large collections; then the count is only known when there is no next page.
 */
export function countFromResponse(data: unknown, headers: unknown): number | null {
  const total = headerInt(headers, 'x-total');
  if (total !== null) return total;
  const length = Array.isArray(data) ? data.length : 0;
  if (length === 0) return 0;
  const nextPage = (headers as Record<string, unknown> | undefined)?.['x-next-page'];
  return nextPage === '' ? length : null;
}

function httpStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

function isPermissionError(error: unknown): boolean {
  const status = httpStatus(error);
  return status === 403 || status === 404;
}

// `runners/all` and `projects/:id/runners` omit these; `runners/:id` has them.
function needsRunnerDetails(runner: Runner): boolean {
  return runner.tag_list === undefined || runner.version === undefined || runner.contacted_at === undefined;
}

class GitLabAPI {
  private api: AxiosInstance;

  constructor() {
    this.api = axios.create({
      baseURL: GITLAB_PROXY_BASE_URL,
      allowAbsoluteUrls: false,
    });
    // The token was removed (e.g. from another tab): forget the cached
    // "configured" answer so the next getGitLabAPIAsync() asks again.
    this.api.interceptors.response.use(undefined, (error: unknown) => {
      const response = (error as { response?: { status?: number; data?: { code?: unknown } } })?.response;
      if (response?.status === 409 && response.data?.code === 'GITLAB_NOT_CONFIGURED') {
        forgetTokenConfigured();
      }
      return Promise.reject(error);
    });
  }

  private async post<T>(path: string): Promise<T> {
    const response = await withCsrf((headers) => this.api.post<T>(path, undefined, { headers }));
    return response.data;
  }

  private async delete(path: string): Promise<void> {
    await withCsrf((headers) => this.api.delete(path, { headers }));
  }

  /**
   * Runs a mutation and then drops the cached reads it makes stale, so the
   * next load shows the change. Also on failure: the request may still have
   * reached GitLab (e.g. a timeout).
   */
  private async mutate<T>(request: Promise<T>, stalePrefixes: string[]): Promise<T> {
    try {
      return await request;
    } finally {
      invalidatePrefixes(...stalePrefixes);
    }
  }

  private async countItems(path: string): Promise<number | null> {
    try {
      const response = await this.api.get<unknown[]>(path, { params: { per_page: 1 } });
      return countFromResponse(response.data, response.headers);
    } catch {
      return null;
    }
  }

  // Health check - no cache
  async checkConnection(): Promise<boolean> {
    try {
      const response = await this.api.get(apiPath('projects'), {
        params: {
          per_page: 1,
          page: 1,
        },
      });
      return response.status === 200;
    } catch {
      return false;
    }
  }

  // Projects
  async getProjects(page = 1, perPage = 20, options: CachedFetchOptions = {}): Promise<Project[]> {
    return cachedFetch(
      `gitlab:projects:${page}:${perPage}`,
      async (signal) => {
        const response = await this.api.get(apiPath('projects'), {
          params: {
            membership: true,
            order_by: 'last_activity_at',
            per_page: perPage,
            page,
            statistics: true,
          },
          signal,
        });
        return response.data;
      },
      CacheTTL.LONG,
      options
    );
  }

  async starProject(projectId: number): Promise<Project> {
    return this.mutate(this.post(apiPath('projects', projectId, 'star')), ['gitlab:projects:']);
  }

  async unstarProject(projectId: number): Promise<Project> {
    return this.mutate(this.post(apiPath('projects', projectId, 'unstar')), ['gitlab:projects:']);
  }

  async getProject(projectId: number): Promise<Project> {
    const response = await this.api.get(apiPath('projects', projectId), {
      params: {
        statistics: true,
      },
    });
    return response.data;
  }

  async getProjectBranchesCount(projectId: number): Promise<number | null> {
    return this.countItems(apiPath('projects', projectId, 'repository', 'branches'));
  }

  async getProjectTagsCount(projectId: number): Promise<number | null> {
    return this.countItems(apiPath('projects', projectId, 'repository', 'tags'));
  }

  /** Branch and tag totals; `null` where GitLab did not report one. */
  async getProjectRefCounts(projectId: number): Promise<ProjectRefCounts> {
    return cachedFetch(
      `gitlab:project-ref-counts:${projectId}`,
      async () => {
        const [branches, tags] = await Promise.all([
          this.getProjectBranchesCount(projectId),
          this.getProjectTagsCount(projectId),
        ]);
        return { branches, tags };
      },
      CacheTTL.LONG
    );
  }

  // Pipelines
  /** `force` fetches fresh data (and refreshes the cache), e.g. for polling. */
  async getPipelines(
    projectId: number,
    page = 1,
    perPage = 20,
    options: CachedFetchOptions = {}
  ): Promise<Pipeline[]> {
    return cachedFetch(
      `gitlab:pipelines:${projectId}:${page}:${perPage}`,
      async (signal) => {
        const response = await this.api.get(apiPath('projects', projectId, 'pipelines'), {
          params: {
            per_page: perPage,
            page,
            order_by: 'updated_at',
          },
          signal,
        });
        return response.data;
      },
      CacheTTL.MEDIUM, // 2 minutes cache for pipelines
      options
    );
  }

  /**
   * One page of a project's pipelines, filtered by GitLab, with the pagination
   * headers. Not cached: it backs a browsable list with a refresh button.
   */
  async getPipelinePage(
    projectId: number,
    options: PipelinePageOptions = {}
  ): Promise<PipelinePage> {
    const { page = 1, perPage = 20, status, updatedAfter } = options;
    const response = await this.api.get<Pipeline[]>(apiPath('projects', projectId, 'pipelines'), {
      params: {
        per_page: perPage,
        page,
        order_by: 'updated_at',
        ...(status ? { status } : {}),
        ...(updatedAfter ? { updated_after: updatedAfter } : {}),
      },
    });
    return { pipelines: response.data, ...parsePagination(response.headers, page, perPage) };
  }

  async getAllActivePipelines(): Promise<Pipeline[]> {
    return cachedFetch(
      'gitlab:active-pipelines',
      async () => {
        // Limit to 20 most active projects to reduce memory usage
        const projects = await this.getProjects(1, 20);
        const allPipelines = await mapWithConcurrency(projects, REQUEST_CONCURRENCY, (project) =>
          // Direct API call without cache for fresh data
          this.api.get(apiPath('projects', project.id, 'pipelines'), {
            params: {
              per_page: 10,
              page: 1,
              order_by: 'updated_at',
            },
          }).then(res => res.data as Pipeline[]).catch((): Pipeline[] => [])
        );
        return allPipelines
          .flat()
          .filter(p => ['running', 'pending', 'created'].includes(p.status))
          .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
          .slice(0, 50); // Limit to 50 active pipelines max
      },
      CacheTTL.REALTIME // 10 seconds cache for active pipelines - real-time updates
    );
  }

  async getPipeline(projectId: number, pipelineId: number): Promise<Pipeline> {
    const response = await this.api.get(apiPath('projects', projectId, 'pipelines', pipelineId));
    return response.data;
  }

  /**
   * Durations (seconds) of up to `limit` finished pipelines from `pipelines`.
   * GitLab's pipeline list has no `duration`, so each one is read from the
   * pipeline itself; a finished pipeline's duration only changes on retry
   * (which clears the project's pipeline cache), so results are cached long.
   */
  async getPipelineDurations(projectId: number, pipelines: Pipeline[], limit = 10): Promise<number[]> {
    const finished = pipelines.filter((p) => FINISHED_PIPELINE_STATUSES.has(p.status)).slice(0, limit);
    const durations = await mapWithConcurrency(finished, 4, async (pipeline) => {
      if (typeof pipeline.duration === 'number') return pipeline.duration;
      try {
        return await cachedFetch(
          `gitlab:pipelines:${projectId}:duration:${pipeline.id}`,
          async (signal) => {
            const response = await this.api.get(apiPath('projects', projectId, 'pipelines', pipeline.id), { signal });
            return typeof response.data?.duration === 'number' ? (response.data.duration as number) : null;
          },
          CacheTTL.VERY_LONG
        );
      } catch {
        return null;
      }
    });
    return durations.filter((d): d is number => typeof d === 'number' && d > 0);
  }

  async retryPipeline(projectId: number, pipelineId: number): Promise<Pipeline> {
    return this.mutate(
      this.post(apiPath('projects', projectId, 'pipelines', pipelineId, 'retry')),
      pipelineKeys(projectId)
    );
  }

  async cancelPipeline(projectId: number, pipelineId: number): Promise<Pipeline> {
    return this.mutate(
      this.post(apiPath('projects', projectId, 'pipelines', pipelineId, 'cancel')),
      pipelineKeys(projectId)
    );
  }

  // Jobs
  async getPipelineJobs(projectId: number, pipelineId: number, options: CachedFetchOptions = {}): Promise<Job[]> {
    return cachedFetch(
      `gitlab:jobs:${projectId}:${pipelineId}`,
      async (signal) => {
        const response = await this.api.get(
          apiPath('projects', projectId, 'pipelines', pipelineId, 'jobs'),
          { signal }
        );
        return response.data;
      },
      CacheTTL.REALTIME, // 5 seconds cache for jobs to catch running jobs in real-time
      options
    );
  }

  /**
   * A project's jobs in the given states (newest first), one request for all
   * of its pipelines. Not cached: used for live views.
   */
  async getProjectJobs(
    projectId: number,
    scope: string[],
    perPage = 20,
    options: RequestOptions = {}
  ): Promise<Job[]> {
    const response = await this.api.get<Job[]>(apiPath('projects', projectId, 'jobs'), {
      params: { per_page: perPage, page: 1, scope },
      signal: options.signal,
    });
    return response.data;
  }

  async getJob(projectId: number, jobId: number): Promise<Job> {
    const response = await this.api.get(apiPath('projects', projectId, 'jobs', jobId));
    return response.data;
  }

  async getJobTrace(projectId: number, jobId: number): Promise<string> {
    const response = await this.api.get(apiPath('projects', projectId, 'jobs', jobId, 'trace'));
    return response.data;
  }

  async retryJob(projectId: number, jobId: number): Promise<Job> {
    return this.mutate(this.post(apiPath('projects', projectId, 'jobs', jobId, 'retry')), pipelineKeys(projectId));
  }

  async cancelJob(projectId: number, jobId: number): Promise<Job> {
    return this.mutate(this.post(apiPath('projects', projectId, 'jobs', jobId, 'cancel')), pipelineKeys(projectId));
  }

  async playJob(projectId: number, jobId: number): Promise<Job> {
    return this.mutate(this.post(apiPath('projects', projectId, 'jobs', jobId, 'play')), pipelineKeys(projectId));
  }

  // Runners
  /**
   * Admins get every runner (`runners/all`); for anyone else GitLab answers
   * 403 (or 404) and the runners of the user's projects are listed instead.
   * Other errors (401, 429, 5xx) are thrown: they are not a permission
   * question and a fallback would only hide them. Details are fetched only for
   * runners whose list entry lacks the fields the UI shows, at most
   * REQUEST_CONCURRENCY at a time. `force` skips the client cache.
   */
  async getRunners(page = 1, perPage = 20, options: { force?: boolean } = {}): Promise<Runner[]> {
    return cachedFetch(
      `gitlab:runners:${page}:${perPage}`,
      async () => {
        let runners: Runner[];
        try {
          const response = await this.api.get<Runner[]>(apiPath('runners', 'all'), {
            params: { per_page: perPage, page },
          });
          runners = response.data;
        } catch (error) {
          if (!isPermissionError(error)) throw error;
          runners = await this.getProjectRunners();
        }
        return this.withRunnerDetails(runners);
      },
      CacheTTL.MEDIUM, // 2 minutes cache for runners
      { force: options.force }
    );
  }

  /** Runners of the 20 most active projects, deduplicated, at most 30. */
  private async getProjectRunners(): Promise<Runner[]> {
    const projects = await this.getProjects(1, 20);
    const runnerSets = await mapWithConcurrency(projects, REQUEST_CONCURRENCY, async (project) => {
      try {
        const res = await this.api.get<Runner[]>(apiPath('projects', project.id, 'runners'), {
          params: { per_page: 10 },
        });
        return res.data;
      } catch (error) {
        // No maintainer access to this project's runners: skip it.
        if (isPermissionError(error)) return [];
        throw error;
      }
    });

    const unique = new Map<number, Runner>();
    for (const runner of runnerSets.flat()) {
      if (runner && !unique.has(runner.id)) unique.set(runner.id, runner);
    }
    return Array.from(unique.values()).slice(0, 30);
  }

  private async withRunnerDetails(runners: Runner[]): Promise<Runner[]> {
    return mapWithConcurrency(runners, REQUEST_CONCURRENCY, async (runner) => {
      if (!needsRunnerDetails(runner)) return runner;
      try {
        const response = await this.api.get<Runner>(apiPath('runners', runner.id));
        return response.data;
      } catch (error) {
        // Stop on auth/rate-limit errors; otherwise show the list entry.
        const status = httpStatus(error);
        if (status === 401 || status === 429) throw error;
        return runner;
      }
    });
  }

  async getRunner(runnerId: number): Promise<Runner> {
    const response = await this.api.get(apiPath('runners', runnerId));
    return response.data;
  }

  async getRunnerJobs(runnerId: number, page = 1, perPage = 50): Promise<Job[]> {
    return cachedFetch(
      `gitlab:runner:${runnerId}:jobs:${page}:${perPage}`,
      async () => {
        try {
          const response = await this.api.get(apiPath('runners', runnerId, 'jobs'), {
            params: {
              per_page: perPage,
              page,
              order_by: 'id',
              sort: 'desc',
            },
          });
          return response.data;
        } catch (error) {
          console.error(`Failed to fetch jobs for runner ${runnerId}:`, error);
          return [];
        }
      },
      CacheTTL.SHORT // 30 seconds cache for runner jobs
    );
  }

  // Statistics
  async getPipelineStats(): Promise<PipelineStats> {
    // Limit to 20 projects and 20 pipelines per project to reduce API calls
    const projects = await this.getProjects(1, 20);
    const allPipelines = await mapWithConcurrency(projects, REQUEST_CONCURRENCY, (project) =>
      this.getPipelines(project.id, 1, 20).catch((): Pipeline[] => [])
    );
    const pipelines = allPipelines.flat();

    return {
      total: pipelines.length,
      running: pipelines.filter(p => p.status === 'running').length,
      pending: pipelines.filter(p => p.status === 'pending').length,
      success: pipelines.filter(p => p.status === 'success').length,
      failed: pipelines.filter(p => p.status === 'failed').length,
      canceled: pipelines.filter(p => p.status === 'canceled').length,
    };
  }

  // Artifacts
  async getJobArtifacts(projectId: number, page = 1, perPage = 20): Promise<JobArtifact[]> {
    const response = await this.api.get(apiPath('projects', projectId, 'jobs'), {
      params: {
        per_page: perPage,
        page,
        scope: ['success', 'failed'],
      },
    });
    return response.data.filter((job: Job) => job.artifacts_file);
  }

  async getAllArtifacts(): Promise<JobArtifact[]> {
    return cachedFetch(
      'gitlab:artifacts:all',
      async () => {
        // Limit to 20 projects with batch processing
        const projects = await this.getProjects(1, 20);
        const allArtifacts = await mapWithConcurrency(projects, REQUEST_CONCURRENCY, (project) =>
          this.getJobArtifacts(project.id, 1, 10).catch((): JobArtifact[] => [])
        );
        return allArtifacts.flat().slice(0, 100); // Limit to 100 artifacts
      },
      CacheTTL.MEDIUM // 2 minutes cache
    );
  }

  async deleteArtifacts(projectId: number, jobId: number): Promise<void> {
    await this.mutate(this.delete(apiPath('projects', projectId, 'jobs', jobId, 'artifacts')), [
      'gitlab:artifacts:',
      `gitlab:jobs:${projectId}:`,
    ]);
  }

  // Container Registry
  async getContainerRepositories(projectId: number): Promise<ContainerRepository[]> {
    const response = await this.api.get(apiPath('projects', projectId, 'registry', 'repositories'));
    return response.data;
  }

  async getAllContainerRepositories(): Promise<ContainerRepository[]> {
    return cachedFetch(
      'gitlab:container:repositories:all',
      async () => {
        // Limit to 20 projects with batch processing
        const projects = await this.getProjects(1, 20);
        const allRepos = await mapWithConcurrency(projects, REQUEST_CONCURRENCY, (project) =>
          this.getContainerRepositories(project.id).catch((): ContainerRepository[] => [])
        );
        return allRepos.flat();
      },
      CacheTTL.MEDIUM // 2 minutes cache
    );
  }

  async getContainerTags(projectId: number, repositoryId: number): Promise<ContainerTag[]> {
    return cachedFetch(
      `gitlab:container:tags:${projectId}:${repositoryId}`,
      async () => {
        const response = await this.api.get(
          apiPath('projects', projectId, 'registry', 'repositories', repositoryId, 'tags')
        );
        return response.data;
      },
      CacheTTL.SHORT // 30 seconds cache for tags
    );
  }

  async deleteContainerTag(
    projectId: number,
    repositoryId: number,
    tagName: string
  ): Promise<void> {
    await this.mutate(
      this.delete(apiPath('projects', projectId, 'registry', 'repositories', repositoryId, 'tags', tagName)),
      registryKeys(projectId, repositoryId)
    );
  }

  async deleteContainerRepository(projectId: number, repositoryId: number): Promise<void> {
    await this.mutate(
      this.delete(apiPath('projects', projectId, 'registry', 'repositories', repositoryId)),
      registryKeys(projectId, repositoryId)
    );
  }

  // CI/CD Insights
  async getInsightsSummary(days = 30): Promise<InsightsSummary> {
    return cachedFetch(
      `gitlab:insights:summary:${days}`,
      async () => {
        // Limit to 10 projects and 30 pipelines per project
        const projects = await this.getProjects(1, 10);
        const since = new Date();
        since.setDate(since.getDate() - days);

        const pipelinePromises = projects.map(project =>
          this.getPipelines(project.id, 1, 30).catch(() => [])
        );
        const allPipelines = await Promise.all(pipelinePromises);
        const pipelines = allPipelines
          .flat()
          .filter(p => new Date(p.created_at) >= since);

    const successful = pipelines.filter(p => p.status === 'success').length;
    const failed = pipelines.filter(p => p.status === 'failed').length;
    const total = pipelines.length;

    const totalDuration = pipelines.reduce((sum, p) => sum + (p.duration || 0), 0);
    const avgDuration = total > 0 ? totalDuration / total : 0;

    // Calculate MTTR (Mean Time To Recovery)
    const failedPipelines = pipelines
      .filter(p => p.status === 'failed' && p.finished_at)
      .sort((a, b) => new Date(a.finished_at!).getTime() - new Date(b.finished_at!).getTime());

    let mttrSum = 0;
    let mttrCount = 0;

    for (let i = 0; i < failedPipelines.length; i++) {
      const failedPipeline = failedPipelines[i];
      const nextSuccess = pipelines.find(
        p =>
          p.project_id === failedPipeline.project_id &&
          p.status === 'success' &&
          new Date(p.created_at) > new Date(failedPipeline.created_at)
      );

      if (nextSuccess && nextSuccess.finished_at && failedPipeline.finished_at) {
        const recoveryTime =
          new Date(nextSuccess.finished_at).getTime() -
          new Date(failedPipeline.finished_at).getTime();
        mttrSum += recoveryTime / 1000 / 60; // Convert to minutes
        mttrCount++;
      }
    }

    const mttr = mttrCount > 0 ? mttrSum / mttrCount : 0;

        return {
          total_pipelines: total,
          successful_pipelines: successful,
          failed_pipelines: failed,
          success_rate: total > 0 ? (successful / total) * 100 : 0,
          avg_pipeline_duration: avgDuration,
          total_deployments: successful,
          mttr,
          change_failure_rate: total > 0 ? (failed / total) * 100 : 0,
        };
      },
      CacheTTL.MEDIUM // 2 minutes cache
    );
  }

  async getFailureAnalysis(days = 7): Promise<FailureAnalysis[]> {
    return cachedFetch(
      `gitlab:insights:failures:${days}`,
      async () => {
        // Limit to top 5 projects to reduce API calls
        const projects = await this.getProjects(1, 5);
        const since = new Date();
        since.setDate(since.getDate() - days);

        const failures: FailureAnalysis[] = [];

        // Process projects in batches to avoid overwhelming the API
        for (const project of projects) {
          try {
            const pipelines = await this.getPipelines(project.id, 1, 10);
            const failedPipelines = pipelines.filter(p => p.status === 'failed').slice(0, 3);

            // Batch fetch jobs for all failed pipelines
            const jobsPromises = failedPipelines.map(pipeline =>
              this.getPipelineJobs(project.id, pipeline.id).catch(() => [])
            );
            const allJobs = await Promise.all(jobsPromises);

            failedPipelines.forEach((pipeline, index) => {
              if (new Date(pipeline.created_at) < since) return;

              const jobs = allJobs[index];
              const failedJobs = jobs.filter(j => j.status === 'failed').slice(0, 2);

              for (const job of failedJobs) {
                const failureReason = `Job ${job.name} failed`;
                const errorMessage = '';
                const failureType: FailureAnalysis['failure_type'] = 'script_failure';

                failures.push({
                  job_id: job.id,
                  job_name: job.name,
                  project_name: project.name,
                  failure_reason: failureReason,
                  error_message: errorMessage,
                  failure_type: failureType,
                  failed_at: job.finished_at,
                  duration: job.duration || 0,
                  retry_count: 0,
                });
              }
            });
          } catch (error) {
            console.error(`Failed to analyze project ${project.id}:`, error);
          }
        }

        return failures.slice(0, 15); // Return top 15
      },
      CacheTTL.MEDIUM // 2 minutes cache
    );
  }

  async getFlakyTests(days = 30): Promise<FlakyTest[]> {
    return cachedFetch(
      `gitlab:insights:flaky-tests:${days}`,
      async () => {
        // Limit to 5 projects to reduce API calls
        const projects = await this.getProjects(1, 5);
        const since = new Date();
        since.setDate(since.getDate() - days);

        const testStats = new Map<string, {
          job_name: string;
          project_name: string;
          total: number;
          failed: number;
          success: number;
          last_failed: string;
          recent_results: boolean[];
        }>();

        for (const project of projects) {
          try {
            const jobs = await this.api.get(apiPath('projects', project.id, 'jobs'), {
              params: {
                per_page: 30, // Reduced from 50
                scope: ['success', 'failed'],
              },
            });

            for (const job of jobs.data) {
              if (new Date(job.created_at) < since) continue;
              if (!job.name.toLowerCase().includes('test')) continue;

              const key = `${project.name}:${job.name}`;
              const stats = testStats.get(key) || {
                job_name: job.name,
                project_name: project.name,
                total: 0,
                failed: 0,
                success: 0,
                last_failed: '',
                recent_results: [] as boolean[],
              };

              stats.total++;
              const isSuccess = job.status === 'success';
              stats.recent_results.push(isSuccess);

              if (job.status === 'failed') {
                stats.failed++;
                stats.last_failed = job.finished_at;
              } else if (job.status === 'success') {
                stats.success++;
              }

              testStats.set(key, stats);
            }
          } catch (error) {
            console.error(`Failed to get flaky tests for project ${project.id}:`, error);
          }
        }

        const flakyTests: FlakyTest[] = [];

        testStats.forEach((stats) => {
          if (stats.total < 3) return; // Need at least 3 runs
          const failureRate = (stats.failed / stats.total) * 100;

          // Flaky if failure rate is between 10% and 90%
          if (failureRate > 10 && failureRate < 90) {
            // Calculate trend
            const recentResults = stats.recent_results.slice(-5);
            const recentFailures = recentResults.filter(r => !r).length;
            const olderResults = stats.recent_results.slice(0, -5);
            const olderFailures = olderResults.filter(r => !r).length;

            let trend: FlakyTest['trend'] = 'stable';
            if (olderResults.length > 0) {
              const recentRate = recentFailures / recentResults.length;
              const olderRate = olderFailures / olderResults.length;
              if (recentRate < olderRate - 0.1) trend = 'improving';
              else if (recentRate > olderRate + 0.1) trend = 'worsening';
            }

            flakyTests.push({
              test_name: stats.job_name,
              job_name: stats.job_name,
              project_name: stats.project_name,
              total_runs: stats.total,
              failure_count: stats.failed,
              success_count: stats.success,
              failure_rate: failureRate,
              last_failed: stats.last_failed,
              trend,
            });
          }
        });

        return flakyTests.sort((a, b) => b.failure_rate - a.failure_rate).slice(0, 10);
      },
      CacheTTL.MEDIUM // 2 minutes cache
    );
  }

  async getPerformanceBottlenecks(days = 30): Promise<PerformanceBottleneck[]> {
    return cachedFetch(
      `gitlab:insights:bottlenecks:${days}`,
      async () => {
        // Limit to 5 projects to reduce API calls
        const projects = await this.getProjects(1, 5);
        const since = new Date();
        since.setDate(since.getDate() - days);

        const stageStats = new Map<string, {
          durations: number[];
          recent_durations: number[];
        }>();

        for (const project of projects) {
          try {
            const pipelines = await this.getPipelines(project.id, 1, 10);

            // Batch fetch jobs for all pipelines
            const jobsPromises = pipelines.slice(0, 5).map(pipeline =>
              this.getPipelineJobs(project.id, pipeline.id).catch(() => [])
            );
            const allJobs = await Promise.all(jobsPromises);

            pipelines.slice(0, 5).forEach((pipeline, index) => {
              if (new Date(pipeline.created_at) < since) return;

              const jobs = allJobs[index];

              for (const job of jobs) {
                if (!job.duration || job.duration < 1) continue;

                const key = `${project.name}:${job.stage}:${job.name}`;
                const stats = stageStats.get(key) || {
                  durations: [],
                  recent_durations: [],
                };

                stats.durations.push(job.duration);
                if (stats.durations.length <= 10) {
                  stats.recent_durations.push(job.duration);
                }

                stageStats.set(key, stats);
              }
            });
          } catch (error) {
            console.error(`Failed to get performance data for project ${project.id}:`, error);
          }
        }

        const bottlenecks: PerformanceBottleneck[] = [];

        stageStats.forEach((stats, key) => {
          if (stats.durations.length < 3) return;

          const [projectName, stage, jobName] = key.split(':');
          const avgDuration = stats.durations.reduce((a, b) => a + b, 0) / stats.durations.length;
          const maxDuration = Math.max(...stats.durations);
          const minDuration = Math.min(...stats.durations);

          // Calculate trend
          let trend: PerformanceBottleneck['trend'] = 'stable';
          if (stats.recent_durations.length >= 3) {
            const recentAvg =
              stats.recent_durations.reduce((a, b) => a + b, 0) / stats.recent_durations.length;
            const olderDurations = stats.durations.slice(0, -stats.recent_durations.length);
            if (olderDurations.length > 0) {
              const olderAvg = olderDurations.reduce((a, b) => a + b, 0) / olderDurations.length;
              if (recentAvg < olderAvg * 0.9) trend = 'improving';
              else if (recentAvg > olderAvg * 1.1) trend = 'worsening';
            }
          }

          bottlenecks.push({
            stage,
            job_name: jobName,
            project_name: projectName,
            avg_duration: avgDuration,
            max_duration: maxDuration,
            min_duration: minDuration,
            total_runs: stats.durations.length,
            trend,
          });
        });

        return bottlenecks
          .sort((a, b) => b.avg_duration - a.avg_duration)
          .slice(0, 10);
      },
      CacheTTL.MEDIUM // 2 minutes cache
    );
  }

  async getDeploymentFrequency(days = 30): Promise<DeploymentFrequency[]> {
    return cachedFetch(
      `gitlab:insights:deployments:${days}`,
      async () => {
        // Limit to 5 projects to reduce API calls
        const projects = await this.getProjects(1, 5);
        const since = new Date();
        since.setDate(since.getDate() - days);

        const deploymentStats: DeploymentFrequency[] = [];

        for (const project of projects) {
          try {
            const pipelines = await this.getPipelines(project.id, 1, 30);

            // Batch fetch jobs for all pipelines to reduce API calls
            const jobsPromises = pipelines.slice(0, 15).map(pipeline =>
              this.getPipelineJobs(project.id, pipeline.id).catch(() => [])
            );
            const allJobs = await Promise.all(jobsPromises);

            // Filter deployment pipelines (those with 'deploy' stage/job)
            const deploymentPipelines = pipelines.slice(0, 15).filter((pipeline, index) => {
              if (new Date(pipeline.created_at) < since) return false;

              const jobs = allJobs[index];
              return jobs.some(
                j => j.stage.toLowerCase().includes('deploy') ||
                     j.name.toLowerCase().includes('deploy')
              );
            });

            if (deploymentPipelines.length === 0) continue;

            const successful = deploymentPipelines.filter(p => p.status === 'success').length;
            const failed = deploymentPipelines.filter(p => p.status === 'failed').length;
            const totalDuration = deploymentPipelines.reduce((sum, p) => sum + (p.duration || 0), 0);
            const avgTime = totalDuration / deploymentPipelines.length;
            const deploymentsPerDay = deploymentPipelines.length / days;

            const sortedDeployments = deploymentPipelines
              .filter(p => p.finished_at)
              .sort((a, b) => new Date(b.finished_at!).getTime() - new Date(a.finished_at!).getTime());

            // Calculate trend
            const midpoint = Math.floor(deploymentPipelines.length / 2);
            const recentCount = deploymentPipelines.slice(0, midpoint).length;
            const olderCount = deploymentPipelines.slice(midpoint).length;
            const recentDays = days / 2;
            const recentRate = recentCount / recentDays;
            const olderRate = olderCount / recentDays;

            let trend: DeploymentFrequency['trend'] = 'stable';
            if (recentRate > olderRate * 1.2) trend = 'increasing';
            else if (recentRate < olderRate * 0.8) trend = 'decreasing';

            deploymentStats.push({
              project_name: project.name,
              total_deployments: deploymentPipelines.length,
              successful_deployments: successful,
              failed_deployments: failed,
              avg_deployment_time: avgTime,
              deployments_per_day: deploymentsPerDay,
              last_deployment: sortedDeployments[0]?.finished_at || '',
              trend,
            });
          } catch (error) {
            console.error(`Failed to get deployment stats for project ${project.id}:`, error);
          }
        }

        return deploymentStats.sort((a, b) => b.total_deployments - a.total_deployments);
      },
      CacheTTL.MEDIUM // 2 minutes cache
    );
  }
}

let gitlabApiInstance: GitLabAPI | null = null;

export const GITLAB_NOT_CONFIGURED_MESSAGE = 'GitLab token not configured. Please configure it in Settings.';

/** Client for the GitLab proxy. Does not check that GitLab is configured. */
export function getGitLabAPI(): GitLabAPI {
  if (!gitlabApiInstance) {
    gitlabApiInstance = new GitLabAPI();
  }
  return gitlabApiInstance;
}

// How long a "not configured" answer is trusted before /api/config is asked again.
const CONFIG_RECHECK_MS = 5000;

// Whether the user has a GitLab token. Only `true` is kept until reset; a
// negative answer is re-checked after CONFIG_RECHECK_MS so a token saved in
// another tab is picked up.
let tokenConfigured = false;
let configCheck: Promise<boolean> | null = null;
let lastNegativeCheckAt: number | null = null;
let configGeneration = 0;

function forgetTokenConfigured(): void {
  configGeneration++;
  tokenConfigured = false;
  configCheck = null;
  lastNegativeCheckAt = null;
}

async function fetchTokenConfigured(): Promise<boolean> {
  try {
    const response = await fetch('/api/config', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) return false;
    const config = (await response.json()) as { tokenConfigured?: unknown };
    return config.tokenConfigured === true;
  } catch {
    return false;
  }
}

/**
 * Client for the GitLab proxy, after checking (via the masked GET /api/config)
 * that the current user has a GitLab token configured. The check runs once:
 * concurrent callers share the request and a positive answer is cached until
 * resetGitLabAPI().
 */
export async function getGitLabAPIAsync(): Promise<GitLabAPI> {
  if (!tokenConfigured) {
    if (!configCheck) {
      if (lastNegativeCheckAt !== null && Date.now() - lastNegativeCheckAt < CONFIG_RECHECK_MS) {
        throw new Error(GITLAB_NOT_CONFIGURED_MESSAGE);
      }
      const generation = configGeneration;
      configCheck = fetchTokenConfigured().then((configured) => {
        if (generation === configGeneration) {
          tokenConfigured = configured;
          lastNegativeCheckAt = configured ? null : Date.now();
          configCheck = null;
        }
        return configured;
      });
    }
    if (!(await configCheck)) {
      throw new Error(GITLAB_NOT_CONFIGURED_MESSAGE);
    }
  }
  return getGitLabAPI();
}

/** Drops the client and the cached "token configured" answer (settings save, logout, login). */
export function resetGitLabAPI() {
  gitlabApiInstance = null;
  forgetTokenConfigured();
}

export default GitLabAPI;
