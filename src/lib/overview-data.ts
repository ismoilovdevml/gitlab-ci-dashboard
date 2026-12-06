import type GitLabAPI from './gitlab-api';
import { isAbortError, REQUEST_CONCURRENCY } from './gitlab-api';
import type { Job, Pipeline, PipelineStats, Project } from './gitlab-api';
import { mapWithConcurrency } from './concurrency';

/** Projects (most recently active first) whose pipelines feed the overview. */
export const OVERVIEW_PROJECT_LIMIT = 12;
/** Pipelines read per project; stats, recent builds and top projects come from these. */
export const OVERVIEW_PIPELINES_PER_PROJECT = 20;
/** Projects with an active pipeline whose running/pending jobs are listed. */
export const OVERVIEW_JOB_PROJECT_LIMIT = 6;

const ACTIVE_PIPELINE_STATUSES = new Set(['created', 'waiting_for_resource', 'preparing', 'pending', 'running']);
const ACTIVE_JOB_SCOPE = ['running', 'pending'];

export type OverviewApi = Pick<GitLabAPI, 'getPipelines' | 'getProjectJobs'>;

export interface OverviewData {
  stats: PipelineStats;
  /** Active pipelines, most recently updated first (at most 50). */
  activePipelines: Pipeline[];
  /** All loaded pipelines, most recently updated first (at most 50). */
  recentPipelines: Pipeline[];
  /** Running and pending jobs, newest first (at most 20). */
  activeJobs: Job[];
  /** GitLab requests of this cycle that failed; the numbers above miss their data. */
  failedRequests: number;
  totalRequests: number;
}

const byUpdatedDesc = (a: Pipeline, b: Pipeline) =>
  new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();

function countStats(pipelines: Pipeline[]): PipelineStats {
  const count = (status: Pipeline['status']) => pipelines.filter((p) => p.status === status).length;
  return {
    total: pipelines.length,
    running: count('running'),
    pending: count('pending'),
    success: count('success'),
    failed: count('failed'),
    canceled: count('canceled'),
  };
}

/**
 * One overview refresh: one pipelines request per scanned project plus one
 * jobs request per project with an active pipeline, at most
 * OVERVIEW_PROJECT_LIMIT + OVERVIEW_JOB_PROJECT_LIMIT requests, run
 * REQUEST_CONCURRENCY at a time. Everything else (stats, active pipelines,
 * recent builds) is derived from the same responses.
 *
 * A failed project is counted in `failedRequests` and skipped; if every
 * pipelines request fails the first error is thrown. Aborts are rethrown.
 */
export async function loadOverviewData(
  api: OverviewApi,
  projects: readonly Project[],
  signal?: AbortSignal
): Promise<OverviewData> {
  let failedRequests = 0;
  let firstError: unknown = null;
  const failed = (error: unknown) => {
    if (signal?.aborted || isAbortError(error)) throw error;
    failedRequests++;
    firstError ??= error;
  };

  const scanned = [...projects]
    .sort((a, b) => new Date(b.last_activity_at).getTime() - new Date(a.last_activity_at).getTime())
    .slice(0, OVERVIEW_PROJECT_LIMIT);

  const pipelineLists = await mapWithConcurrency(
    scanned,
    REQUEST_CONCURRENCY,
    async (project): Promise<Pipeline[]> => {
      try {
        // force: polling wants fresh data; the result still refreshes the shared cache.
        return await api.getPipelines(project.id, 1, OVERVIEW_PIPELINES_PER_PROJECT, { force: true, signal });
      } catch (error) {
        failed(error);
        return [];
      }
    },
    signal
  );
  if (scanned.length > 0 && failedRequests === scanned.length) throw firstError;

  const pipelines = pipelineLists.flat().sort(byUpdatedDesc);
  const activePipelines = pipelines.filter((p) => ACTIVE_PIPELINE_STATUSES.has(p.status));

  const jobProjectIds = Array.from(new Set(activePipelines.map((p) => p.project_id))).slice(
    0,
    OVERVIEW_JOB_PROJECT_LIMIT
  );
  const jobLists = await mapWithConcurrency(
    jobProjectIds,
    REQUEST_CONCURRENCY,
    async (projectId): Promise<Job[]> => {
      try {
        return await api.getProjectJobs(projectId, ACTIVE_JOB_SCOPE, 20, { signal });
      } catch (error) {
        failed(error);
        return [];
      }
    },
    signal
  );

  // The project jobs endpoint omits `project`; fill it in from the project list.
  const projectsById = new Map(projects.map((p) => [p.id, p]));
  const activeJobs = jobLists
    .flatMap((jobs, index) => {
      const project = projectsById.get(jobProjectIds[index]);
      if (!project) return jobs;
      const ref = { id: project.id, name: project.name, name_with_namespace: project.name_with_namespace };
      return jobs.map((job) => (job.project ? job : { ...job, project: ref }));
    })
    .filter((job) => job.status === 'running' || job.status === 'pending')
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 20);

  return {
    stats: countStats(pipelines),
    activePipelines: activePipelines.slice(0, 50),
    recentPipelines: pipelines.slice(0, 50),
    activeJobs,
    failedRequests,
    totalRequests: scanned.length + jobProjectIds.length,
  };
}
