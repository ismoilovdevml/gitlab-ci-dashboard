'use client';

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Activity, AlertTriangle, CheckCircle, Clock, GitBranch, Info, Search, XCircle } from 'lucide-react';
import StatsCard from './StatsCard';
import { StatusBadge, StatusIcon } from './ui/StatusBadge';

// Modals load on first open, keeping them out of the initial bundle.
const PipelineDetailsModal = lazy(() => import('./PipelineDetailsModal'));
const PipelineListModal = lazy(() => import('./PipelineListModal'));
const JobDetailsModal = lazy(() => import('./JobDetailsModal'));
import { useDashboardStore } from '@/store/dashboard-store';
import { getGitLabAPIAsync, GITLAB_NOT_CONFIGURED_MESSAGE, isAbortError } from '@/lib/gitlab-api';
import type { Job, Pipeline, Project } from '@/lib/gitlab-api';
import { loadOverviewData } from '@/lib/overview-data';
import { formatRelativeTime } from '@/lib/utils';

/** The project list changes rarely; refresh it on a slower cadence than pipelines. */
export const PROJECTS_REFRESH_MS = 5 * 60_000;

const EMPTY = '—';

type LoadProblem =
  | { kind: 'not-configured' }
  | { kind: 'error'; message: string }
  | { kind: 'partial'; failed: number; total: number };

function Alert({
  variant,
  title,
  children,
  action,
}: {
  variant: 'danger' | 'warning' | 'info';
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const styles = {
    danger: { box: 'border-gl-danger/40 bg-gl-danger-bg', icon: 'text-gl-danger', Icon: XCircle },
    warning: { box: 'border-gl-warning/40 bg-gl-warning-bg', icon: 'text-gl-warning', Icon: AlertTriangle },
    info: { box: 'border-gl-info/40 bg-gl-info-bg', icon: 'text-gl-info', Icon: Info },
  }[variant];
  const Icon = styles.Icon;
  return (
    <div role="alert" className={`flex items-start gap-3 rounded-lg border px-4 py-3 text-sm text-gl-text ${styles.box}`}>
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${styles.icon}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        {children && <div className="mt-0.5 text-gl-text-subtle">{children}</div>}
      </div>
      {action}
    </div>
  );
}

function SectionCard({
  title,
  count,
  action,
  children,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-gl-border bg-gl-card">
      <header className="flex items-center justify-between gap-2 border-b border-gl-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-gl-text">
          {title}
          {count !== undefined && (
            <span className="tabular rounded-full bg-gl-neutral-bg px-2 py-0.5 text-xs font-semibold text-gl-text-subtle">
              {count}
            </span>
          )}
        </h2>
        {action}
      </header>
      {children}
    </section>
  );
}

function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="px-4 py-6 text-center text-sm text-gl-text-subtle">{children}</p>;
}

export default function Overview() {
  const stats = useDashboardStore((s) => s.stats);
  const projects = useDashboardStore((s) => s.projects);
  const autoRefresh = useDashboardStore((s) => s.autoRefresh);
  const refreshInterval = useDashboardStore((s) => s.refreshInterval);
  const setActiveTab = useDashboardStore((s) => s.setActiveTab);

  const [selectedPipeline, setSelectedPipeline] = useState<Pipeline | null>(null);
  const [showPipelineList, setShowPipelineList] = useState<{ title: string; status?: string } | null>(null);
  const [recentPipelines, setRecentPipelines] = useState<Pipeline[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeJobs, setActiveJobs] = useState<Job[]>([]);
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [problem, setProblem] = useState<LoadProblem | null>(null);

  const projectsLoadedAt = useRef(0);
  const refreshNow = useRef<() => void>(() => undefined);

  const load = useCallback(async (signal: AbortSignal) => {
    const store = useDashboardStore.getState();
    store.setIsLoading(true);
    try {
      const api = await getGitLabAPIAsync();

      // Fresh state, not a render-time closure: reuse loaded projects and only
      // refetch them every PROJECTS_REFRESH_MS.
      let projectList: Project[] = useDashboardStore.getState().projects;
      const loadedAt = projectsLoadedAt.current;
      const stale = loadedAt > 0 && Date.now() - loadedAt >= PROJECTS_REFRESH_MS;
      if (projectList.length === 0 || stale) {
        projectList = await api.getProjects(1, 50, { force: stale, signal });
        if (signal.aborted) return;
        store.setProjects(projectList);
        projectsLoadedAt.current = Date.now();
      } else if (loadedAt === 0) {
        // Projects another view already loaded.
        projectsLoadedAt.current = Date.now();
      }

      const data = await loadOverviewData(api, projectList, signal);
      if (signal.aborted) return;

      store.setActivePipelines(data.activePipelines);
      store.setStats(data.stats);
      store.setError(null);
      setRecentPipelines(data.recentPipelines);
      setActiveJobs(data.activeJobs);
      setProblem(data.failedRequests > 0 ? { kind: 'partial', failed: data.failedRequests, total: data.totalRequests } : null);
    } catch (error) {
      if (signal.aborted || isAbortError(error)) return;
      const message = error instanceof Error ? error.message : 'Failed to load data';
      store.setError(message);
      setProblem(message === GITLAB_NOT_CONFIGURED_MESSAGE ? { kind: 'not-configured' } : { kind: 'error', message });
    } finally {
      if (!signal.aborted) store.setIsLoading(false);
    }
  }, []);

  // Poll while the tab is visible. A timer tick never cuts short a cycle that
  // is still running (a slow GitLab would otherwise never finish one); an
  // explicit refresh or the tab becoming visible again starts a fresh cycle.
  useEffect(() => {
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let loadedOnce = false;
    let inFlight = false;

    const start = () => {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      loadedOnce = true;
      inFlight = true;
      void load(current.signal).finally(() => {
        if (controller === current) inFlight = false;
      });
    };
    const run = () => start();
    const tick = () => {
      if (!inFlight) start();
    };
    const stopTimer = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const startTimer = () => {
      stopTimer();
      if (autoRefresh) timer = setInterval(tick, refreshInterval);
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        stopTimer();
        return;
      }
      if (autoRefresh || !loadedOnce) run();
      startTimer();
    };

    refreshNow.current = run;
    if (!document.hidden) {
      run();
      startTimer();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stopTimer();
      if (controller) {
        controller.abort();
        useDashboardStore.getState().setIsLoading(false);
      }
    };
  }, [autoRefresh, refreshInterval, load]);

  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  // Top projects by recent pipeline count, then by latest activity.
  const topProjects = useMemo(() => {
    const counts = new Map<number, { project: Project; count: number; lastActivity: number }>();
    for (const pipeline of recentPipelines) {
      const project = projectsById.get(pipeline.project_id);
      if (!project) continue;
      const updated = new Date(pipeline.updated_at).getTime();
      const entry = counts.get(project.id);
      if (entry) {
        entry.count++;
        entry.lastActivity = Math.max(entry.lastActivity, updated);
      } else {
        counts.set(project.id, { project, count: 1, lastActivity: updated });
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || b.lastActivity - a.lastActivity)
      .slice(0, 5);
  }, [recentPipelines, projectsById]);

  const filteredPipelines = useMemo(() => {
    if (!searchTerm) return recentPipelines;
    const term = searchTerm.toLowerCase();
    return recentPipelines.filter(
      (pipeline) =>
        projectsById.get(pipeline.project_id)?.name.toLowerCase().includes(term) ||
        pipeline.ref.toLowerCase().includes(term) ||
        pipeline.id.toString().includes(term)
    );
  }, [recentPipelines, searchTerm, projectsById]);

  const filteredJobs = useMemo(() => {
    if (!searchTerm) return activeJobs;
    const term = searchTerm.toLowerCase();
    return activeJobs.filter((job) => job.name.toLowerCase().includes(term) || job.stage?.toLowerCase().includes(term));
  }, [activeJobs, searchTerm]);

  // Without data a failed load shows a dash, never a misleading zero.
  const statValue = (value: number | undefined) => (stats ? (value ?? 0) : EMPTY);

  const statTiles = [
    { title: 'Running', value: stats?.running, icon: Activity, color: 'blue', list: { title: 'Running Pipelines', status: 'running' } },
    { title: 'Success', value: stats?.success, icon: CheckCircle, color: 'green', list: { title: 'Successful Pipelines', status: 'success' } },
    { title: 'Failed', value: stats?.failed, icon: XCircle, color: 'red', list: { title: 'Failed Pipelines', status: 'failed' } },
    { title: 'Pending', value: stats?.pending, icon: Clock, color: 'yellow', list: { title: 'Pending Pipelines', status: 'pending' } },
    { title: 'Total', value: stats?.total, icon: GitBranch, color: 'purple', list: { title: 'All Pipelines' } },
  ] as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
        <div>
          <h1 className="text-2xl font-semibold text-gl-text">Control Center</h1>
          <p className="text-sm text-gl-text-subtle">Manage and monitor all CI/CD operations</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative flex-1 md:w-80">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gl-text-muted" aria-hidden />
            <input
              type="text"
              placeholder="Search pipelines, jobs, projects..."
              aria-label="Search pipelines, jobs, projects"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-8 w-full rounded-md border border-gl-border-strong bg-gl-raised pl-9 pr-3 text-sm text-gl-text placeholder:text-gl-text-muted focus:border-gl-focus focus:outline-none focus:ring-2 focus:ring-gl-focus/30"
            />
          </div>
          {autoRefresh ? (
            <span
              data-testid="refresh-indicator"
              className="tabular inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-md border border-gl-border bg-gl-success-bg px-3 text-xs font-semibold text-gl-success"
            >
              <span className="h-2 w-2 rounded-full bg-gl-success motion-safe:animate-pulse" aria-hidden />
              Live • {refreshInterval / 1000}s
            </span>
          ) : (
            <span
              data-testid="refresh-indicator"
              className="inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-md border border-gl-border bg-gl-neutral-bg px-3 text-xs font-semibold text-gl-text-subtle"
            >
              <span className="h-2 w-2 rounded-full bg-gl-neutral" aria-hidden />
              Paused
            </span>
          )}
        </div>
      </div>

      {problem?.kind === 'not-configured' && (
        <Alert
          variant="info"
          title="GitLab is not connected"
          action={
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="h-8 shrink-0 rounded-md bg-gl-blue px-3 text-sm font-medium text-white hover:bg-gl-blue-hover"
            >
              Open settings
            </button>
          }
        >
          Add your GitLab URL and access token in Settings to see pipelines and jobs.
        </Alert>
      )}
      {problem?.kind === 'error' && (
        <Alert
          variant="danger"
          title="Could not load overview data"
          action={
            <button
              type="button"
              onClick={() => refreshNow.current()}
              className="h-8 shrink-0 rounded-md border border-gl-border-strong bg-gl-card px-3 text-sm font-medium text-gl-text hover:bg-gl-hover"
            >
              Retry
            </button>
          }
        >
          {problem.message}
          {stats && ' The numbers below are from the last successful refresh.'}
        </Alert>
      )}
      {problem?.kind === 'partial' && (
        <Alert variant="warning" title="Some GitLab data could not be loaded">
          {problem.failed} of {problem.total} requests failed; the numbers below may be incomplete.
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {statTiles.map((tile) => (
          <button
            key={tile.title}
            type="button"
            onClick={() => setShowPipelineList(tile.list)}
            className="block w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus"
          >
            <StatsCard title={tile.title} value={statValue(tile.value)} icon={tile.icon} color={tile.color} />
          </button>
        ))}
      </div>

      <SectionCard title="Active Jobs" count={filteredJobs.length}>
        {filteredJobs.length === 0 ? (
          <EmptyRow>No active jobs running</EmptyRow>
        ) : (
          <ul className="divide-y divide-gl-border">
            {filteredJobs.map((job) => {
              const projectName =
                projectsById.get(job.pipeline.project_id)?.name ||
                job.project?.name ||
                job.project?.name_with_namespace ||
                'Unknown project';
              return (
                <li key={job.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedJob(job)}
                    className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-gl-hover focus-visible:bg-gl-hover focus-visible:outline-none"
                  >
                    <StatusIcon status={job.status} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-gl-text">{job.name}</span>
                      <span className="block truncate text-xs text-gl-text-subtle">
                        {projectName} · {job.stage}
                      </span>
                    </span>
                    <span className="hidden min-w-0 items-center gap-1 text-xs text-gl-text-subtle sm:flex">
                      <GitBranch className="h-3 w-3 shrink-0" aria-hidden />
                      <span className="max-w-40 truncate font-mono">{job.ref}</span>
                    </span>
                    <span className="tabular whitespace-nowrap text-xs text-gl-text-muted">
                      {formatRelativeTime(job.created_at)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <SectionCard
            title="Recent Builds"
            action={
              <button
                type="button"
                onClick={() => setShowPipelineList({ title: 'All Recent Pipelines' })}
                className="text-sm text-gl-link hover:underline"
              >
                View all
              </button>
            }
          >
            {filteredPipelines.length === 0 ? (
              <EmptyRow>No recent builds</EmptyRow>
            ) : (
              <ul className="divide-y divide-gl-border">
                {filteredPipelines.slice(0, 10).map((pipeline) => (
                  <li key={pipeline.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedPipeline(pipeline)}
                      className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-gl-hover focus-visible:bg-gl-hover focus-visible:outline-none"
                    >
                      <StatusBadge status={pipeline.status} className="w-24 justify-center" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-gl-text">
                          {projectsById.get(pipeline.project_id)?.name || 'Unknown project'}
                        </span>
                        <span className="tabular block text-xs text-gl-text-subtle">#{pipeline.id}</span>
                      </span>
                      <span className="hidden min-w-0 items-center gap-1 text-xs text-gl-text-subtle sm:flex">
                        <GitBranch className="h-3 w-3 shrink-0" aria-hidden />
                        <span className="max-w-40 truncate font-mono">{pipeline.ref}</span>
                      </span>
                      <span className="tabular whitespace-nowrap text-xs text-gl-text-muted">
                        {formatRelativeTime(pipeline.updated_at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>

        <SectionCard title="Top Active Projects">
          {topProjects.length === 0 ? (
            <EmptyRow>No project activity</EmptyRow>
          ) : (
            <ol className="divide-y divide-gl-border">
              {topProjects.map(({ project, count }, index) => (
                <li key={project.id} className="flex items-center gap-3 px-4 py-2">
                  <span className="tabular w-5 text-sm font-semibold text-gl-text-muted">{index + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-gl-text">{project.name}</span>
                    <span className="block truncate text-xs text-gl-text-subtle">{project.namespace?.name}</span>
                  </span>
                  <span className="text-right">
                    <span className="tabular block text-sm font-semibold text-gl-text">{count}</span>
                    <span className="block text-xs text-gl-text-muted">pipelines</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </SectionCard>
      </div>

      <Suspense fallback={null}>
        {showPipelineList && (
          <PipelineListModal
            title={showPipelineList.title}
            status={showPipelineList.status}
            onClose={() => setShowPipelineList(null)}
          />
        )}

        {selectedPipeline && (
          <PipelineDetailsModal
            pipeline={selectedPipeline}
            projectId={selectedPipeline.project_id}
            onClose={() => setSelectedPipeline(null)}
          />
        )}

        {selectedJob && (
          <JobDetailsModal
            job={selectedJob}
            projectId={selectedJob.pipeline.project_id}
            onClose={() => setSelectedJob(null)}
          />
        )}
      </Suspense>
    </div>
  );
}
