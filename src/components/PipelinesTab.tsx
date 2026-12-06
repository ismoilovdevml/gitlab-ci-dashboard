'use client';

import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useDebouncedCallback } from 'use-debounce';
import { AlertCircle, ArrowLeft, Calendar, CheckCircle2, Clock, Filter, Loader2, RefreshCw, Search, TrendingUp, XCircle } from 'lucide-react';
import PipelineCard from './PipelineCard';
import PipelineVisualization from './PipelineVisualization';
import PipelineStatistics from './pipelines/PipelineStatistics';
import { useDashboardStore } from '@/store/dashboard-store';
import { getGitLabAPIAsync } from '@/lib/gitlab-api';
import type { Job, Pagination, Pipeline } from '@/lib/gitlab-api';
import { cn, formatDuration, formatPercentage } from '@/lib/utils';
import { useNotifications } from '@/hooks/useNotifications';
import { useJobLog } from '@/hooks/useJobLog';

const LogViewer = lazy(() => import('./LogViewer'));

const PIPELINES_PER_PAGE = 20;

/** Up to five page numbers around the current page. */
function pageWindow(currentPage: number, totalPages: number): number[] {
  const size = Math.min(5, totalPages);
  const start = Math.min(Math.max(1, currentPage - 2), totalPages - size + 1);
  return Array.from({ length: size }, (_, i) => start + i);
}

const selectClass =
  'h-8 appearance-none rounded-md border border-gl-border-strong bg-gl-raised pl-8 pr-8 text-sm text-gl-text focus:border-gl-focus focus:outline-none focus:ring-2 focus:ring-gl-focus/30';
const selectChevron = {
  backgroundImage:
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16'%3E%3Cpath d='M4 6l4 4 4-4' fill='none' stroke='%23737278' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")",
  backgroundRepeat: 'no-repeat',
  backgroundPosition: 'right 0.5rem center',
} as const;
const pageButton =
  'inline-flex h-8 min-w-8 items-center justify-center rounded-md border border-gl-border-strong bg-gl-raised px-3 text-sm text-gl-text hover:bg-gl-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus';

/** GitLab single-stat tile: muted label, large tabular number. */
function SingleStat({ icon: Icon, label, value, tone }: { icon: typeof TrendingUp; label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-lg border border-gl-border bg-gl-card px-4 py-3">
      <p className="flex items-center gap-1.5 text-sm text-gl-text-subtle">
        <Icon className="h-4 w-4 text-gl-text-muted" aria-hidden="true" />
        {label}
      </p>
      <p className={cn('tabular mt-1 text-2xl font-semibold', tone ?? 'text-gl-text')}>{value}</p>
    </div>
  );
}

export default function PipelinesTab() {
  const projects = useDashboardStore((s) => s.projects);
  const setProjects = useDashboardStore((s) => s.setProjects);
  const { notifyPipelineRetry, notifyPipelineCancel, notifyError } = useNotifications();
  const [selectedProject, setSelectedProject] = useState<number | null>(null);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  // Durations of the page's most recent finished pipelines (the list API has none).
  const [durations, setDurations] = useState<number[] | null>(null);
  const [selectedPipeline, setSelectedPipeline] = useState<Pipeline | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateRange, setDateRange] = useState<string>('7');
  const [currentPage, setCurrentPage] = useState(1);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  // Only the latest request may update the list; a slow earlier page (or a page of the
  // previously selected project) must not overwrite it.
  const latestRequest = useRef(0);
  const latestJobsRequest = useRef(0);

  const jobLog = useJobLog({
    projectId: selectedJob?.pipeline.project_id ?? selectedProject ?? 0,
    jobId: selectedJob?.id ?? null,
    status: selectedJob?.status,
    active: selectedJob !== null,
  });

  const loadPipelines = async (page: number = currentPage) => {
    if (!selectedProject) return;
    const requestId = ++latestRequest.current;

    try {
      setIsLoading(true);
      const api = await getGitLabAPIAsync();

      const updatedAfter = new Date();
      updatedAfter.setDate(updatedAfter.getDate() - parseInt(dateRange, 10));

      // Filter in GitLab so the pagination headers describe the filtered list.
      const result = await api.getPipelinePage(selectedProject, {
        page,
        perPage: PIPELINES_PER_PAGE,
        status: statusFilter === 'all' ? undefined : (statusFilter as Pipeline['status']),
        updatedAfter: updatedAfter.toISOString(),
      });
      if (requestId !== latestRequest.current) return;

      const { pipelines: pageItems, ...pageInfo } = result;
      setPipelines(pageItems);
      setPagination(pageInfo);
      setDurations(null);
      void api
        .getPipelineDurations(selectedProject, pageItems)
        .then((values) => {
          if (requestId === latestRequest.current) setDurations(values);
        })
        .catch(() => undefined);
    } catch (error) {
      if (requestId === latestRequest.current) {
        console.error('Failed to load pipelines:', error);
      }
    } finally {
      if (requestId === latestRequest.current) {
        setIsLoading(false);
      }
    }
  };

  // Debounced pipeline loading to reduce API calls. It runs the loader from the latest render,
  // so it sees the project/filters set by the handler that scheduled it.
  const debouncedLoadPipelines = useDebouncedCallback(() => {
    loadPipelines();
  }, 300);

  // Load projects once and select the first one.
  useEffect(() => {
    let ignore = false;
    getGitLabAPIAsync()
      .then((api) => api.getProjects(1, 50))
      .then((projectsList) => {
        setProjects(projectsList);
        if (!ignore && projectsList.length > 0) {
          setSelectedProject(projectsList[0].id);
          debouncedLoadPipelines();
        }
      })
      .catch((error) => {
        console.error('Failed to load projects:', error);
      });
    return () => {
      ignore = true;
    };
  }, [setProjects, debouncedLoadPipelines]);

  // A new project or filter starts again from the first page.
  const reloadFromFirstPage = (projectId: number | null) => {
    if (projectId) {
      setCurrentPage(1);
      debouncedLoadPipelines();
    }
  };

  const handleSelectProject = (projectId: number) => {
    if (projectId === selectedProject) return;
    // Drop everything that belonged to the previous project and invalidate its requests.
    latestRequest.current += 1;
    latestJobsRequest.current += 1;
    setPipelines([]);
    setDurations(null);
    setPagination(null);
    setSelectedPipeline(null);
    setJobs([]);
    setJobsLoading(false);
    setSelectedJob(null);
    jobLog.reset();
    setIsLoading(false);
    setSelectedProject(projectId);
    reloadFromFirstPage(projectId);
  };

  const handleStatusFilterChange = (value: string) => {
    setStatusFilter(value);
    reloadFromFirstPage(selectedProject);
  };

  const handleDateRangeChange = (value: string) => {
    setDateRange(value);
    reloadFromFirstPage(selectedProject);
  };

  const goToPage = (page: number) => {
    if (page === currentPage) return;
    setCurrentPage(page);
    loadPipelines(page);
  };

  const loadPipelineJobs = async (pipeline: Pipeline) => {
    const requestId = ++latestJobsRequest.current;
    setSelectedPipeline(pipeline);
    setJobs([]);
    setJobsLoading(true);
    try {
      const api = await getGitLabAPIAsync();
      const jobsList = await api.getPipelineJobs(pipeline.project_id, pipeline.id);
      if (requestId === latestJobsRequest.current) setJobs(jobsList);
    } catch (error) {
      console.error('Failed to load jobs:', error);
    } finally {
      if (requestId === latestJobsRequest.current) setJobsLoading(false);
    }
  };

  const backToPipelines = () => {
    latestJobsRequest.current += 1;
    setSelectedPipeline(null);
    setJobs([]);
    setJobsLoading(false);
  };

  const closeLog = () => {
    setSelectedJob(null);
    jobLog.reset();
  };

  const handleRetryPipeline = async (pipeline: Pipeline) => {
    try {
      const api = await getGitLabAPIAsync();
      await api.retryPipeline(pipeline.project_id, pipeline.id);
      notifyPipelineRetry(`#${pipeline.id}`);
      loadPipelines();
    } catch (error) {
      console.error('Failed to retry pipeline:', error);
      notifyError('Retry Failed', `Failed to retry pipeline #${pipeline.id}`);
    }
  };

  const handleCancelPipeline = async (pipeline: Pipeline) => {
    try {
      const api = await getGitLabAPIAsync();
      await api.cancelPipeline(pipeline.project_id, pipeline.id);
      notifyPipelineCancel(`#${pipeline.id}`);
      loadPipelines();
    } catch (error) {
      console.error('Failed to cancel pipeline:', error);
      notifyError('Cancel Failed', `Failed to cancel pipeline #${pipeline.id}`);
    }
  };

  const filteredProjects = useMemo(() =>
    projects.filter(p =>
      p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.path_with_namespace.toLowerCase().includes(searchTerm.toLowerCase())
    ),
    [projects, searchTerm]
  );

  // Calculate statistics with memoization
  const stats = useMemo(() => {
    const successCount = pipelines.filter(p => p.status === 'success').length;
    const failedCount = pipelines.filter(p => p.status === 'failed').length;
    const runningCount = pipelines.filter(p => p.status === 'running').length;
    const pendingCount = pipelines.filter(p => p.status === 'pending').length;
    const known = durations ?? pipelines.map((p) => p.duration).filter((d): d is number => typeof d === 'number' && d > 0);

    return {
      total: pipelines.length,
      success: successCount,
      failed: failedCount,
      running: runningCount,
      pending: pendingCount,
      avgDuration: known.length > 0 ? known.reduce((sum, d) => sum + d, 0) / known.length : null,
      successRate: pipelines.length > 0
        ? formatPercentage((successCount / pipelines.length) * 100)
        : '0',
    };
  }, [pipelines, durations]);

  const totalPages = pagination?.totalPages ?? null;
  const hasNextPage =
    pagination !== null &&
    (pagination.nextPage !== null || (totalPages !== null && currentPage < totalPages));
  const showPagination = currentPage > 1 || hasNextPage;
  // Rate, duration, failures and the chart come from the loaded page only; say so
  // whenever that page is not every run the header total counts.
  const statsArePageOnly =
    pagination?.total != null ? pagination.total > pipelines.length : showPagination;
  const pageSuffix = statsArePageOnly ? ' (this page)' : '';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gl-text">Pipelines</h1>
        <p className="mt-1 text-sm text-gl-text-subtle">Browse and manage CI/CD pipelines</p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Projects */}
        <div className="space-y-3 lg:col-span-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gl-text-muted" />
            <input
              type="text"
              placeholder="Search projects..."
              aria-label="Search projects"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-8 w-full rounded-md border border-gl-border-strong bg-gl-raised pl-8 pr-3 text-sm text-gl-text placeholder-gl-text-muted focus:border-gl-focus focus:outline-none focus:ring-2 focus:ring-gl-focus/30"
            />
          </div>

          <div className="overflow-hidden rounded-lg border border-gl-border bg-gl-card">
            <ul className="custom-scrollbar max-h-72 divide-y divide-gl-border overflow-y-auto lg:max-h-[600px]">
              {filteredProjects.map((project) => {
                const selected = selectedProject === project.id;
                return (
                  <li key={project.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectProject(project.id)}
                      aria-current={selected ? 'true' : undefined}
                      className={cn(
                        'flex w-full items-center gap-3 border-l-2 px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gl-focus',
                        selected ? 'border-l-gl-blue bg-gl-selected' : 'border-l-transparent hover:bg-gl-hover',
                      )}
                    >
                      {project.avatar_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={project.avatar_url} alt="" className="h-8 w-8 shrink-0 rounded-md border border-gl-border object-cover" />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-gl-neutral-bg text-sm font-semibold text-gl-text-subtle"
                        >
                          {project.name.charAt(0).toUpperCase()}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate text-sm text-gl-text', selected && 'font-semibold')}>{project.name}</span>
                        <span className="block truncate text-xs text-gl-text-subtle">{project.namespace.name}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        {/* Pipelines */}
        <div className="min-w-0 space-y-4 lg:col-span-9">
          {selectedProject && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <SingleStat
                icon={TrendingUp}
                label={pagination?.total == null && statsArePageOnly ? 'Runs (this page)' : 'Total Runs'}
                value={pagination?.total ?? stats.total}
              />
              <SingleStat icon={CheckCircle2} label={`Success Rate${pageSuffix}`} value={`${stats.successRate}%`} />
              <SingleStat icon={Clock} label={`Avg Duration${pageSuffix}`} value={stats.avgDuration === null ? '—' : formatDuration(stats.avgDuration)} />
              <SingleStat
                icon={XCircle}
                label={`Failed${pageSuffix}`}
                value={stats.failed}
                tone={stats.failed > 0 ? 'text-gl-danger' : undefined}
              />
            </div>
          )}

          {selectedProject && pipelines.length > 0 && (
            <PipelineStatistics stats={stats} titleSuffix={pageSuffix} />
          )}

          {/* Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Filter className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gl-text-muted" />
                <select
                  value={statusFilter}
                  onChange={(e) => handleStatusFilterChange(e.target.value)}
                  aria-label="Status"
                  className={selectClass}
                  style={selectChevron}
                >
                  <option value="all">All Status</option>
                  <option value="success">Success</option>
                  <option value="failed">Failed</option>
                  <option value="running">Running</option>
                  <option value="pending">Pending</option>
                  <option value="canceled">Canceled</option>
                </select>
              </div>

              <div className="relative">
                <Calendar className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gl-text-muted" />
                <select
                  value={dateRange}
                  onChange={(e) => handleDateRangeChange(e.target.value)}
                  aria-label="Date range"
                  className={selectClass}
                  style={selectChevron}
                >
                  <option value="1">Last 24 hours</option>
                  <option value="7">Last 7 days</option>
                  <option value="30">Last 30 days</option>
                  <option value="90">Last 90 days</option>
                  <option value="365">Last year</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() => loadPipelines()}
              disabled={isLoading}
              className="inline-flex h-8 items-center gap-2 rounded-md border border-gl-blue bg-gl-blue px-3 text-sm font-medium text-white hover:border-gl-blue-hover hover:bg-gl-blue-hover disabled:opacity-50"
            >
              <RefreshCw className={cn('h-4 w-4', isLoading && 'animate-spin')} />
              Refresh
            </button>
          </div>

          {!selectedPipeline ? (
            <>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {pipelines.length > 0 ? (
                  pipelines.map((pipeline) => (
                    <PipelineCard
                      key={pipeline.id}
                      pipeline={pipeline}
                      onClick={() => loadPipelineJobs(pipeline)}
                      onRetry={() => handleRetryPipeline(pipeline)}
                      onCancel={() => handleCancelPipeline(pipeline)}
                    />
                  ))
                ) : isLoading ? (
                  <div className="col-span-full flex items-center justify-center gap-2 py-12 text-sm text-gl-text-subtle">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading pipelines...
                  </div>
                ) : (
                  <div className="col-span-full rounded-lg border border-gl-border bg-gl-card py-12 text-center">
                    <AlertCircle className="mx-auto mb-3 h-8 w-8 text-gl-text-muted" />
                    <p className="text-sm text-gl-text-subtle">No pipelines found for selected filters</p>
                  </div>
                )}
              </div>

              {showPagination && (
                <nav aria-label="Pipeline pages" className="mt-6 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => goToPage(currentPage - 1)}
                    disabled={currentPage === 1}
                    className={pageButton}
                  >
                    Previous
                  </button>

                  {totalPages !== null && (
                    <div className="flex items-center gap-1">
                      {pageWindow(currentPage, totalPages).map((pageNum) => (
                        <button
                          type="button"
                          key={pageNum}
                          onClick={() => goToPage(pageNum)}
                          aria-label={`Page ${pageNum}`}
                          aria-current={currentPage === pageNum ? 'page' : undefined}
                          className={cn(
                            pageButton,
                            'tabular px-2',
                            currentPage === pageNum && 'border-gl-blue bg-gl-blue text-white hover:bg-gl-blue-hover',
                          )}
                        >
                          {pageNum}
                        </button>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => goToPage(currentPage + 1)}
                    disabled={!hasNextPage}
                    className={pageButton}
                  >
                    Next
                  </button>

                  <span className="tabular ml-3 text-sm text-gl-text-subtle" aria-live="polite">
                    {totalPages !== null ? `Page ${currentPage} of ${totalPages}` : `Page ${currentPage}`}
                    {pagination?.total != null && ` · ${pagination.total} pipelines`}
                  </span>
                </nav>
              )}
            </>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={backToPipelines}
                  className="inline-flex items-center gap-1 text-sm text-gl-link hover:underline"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back to pipelines
                </button>
                <h3 className="text-base font-semibold text-gl-text">
                  Pipeline <span className="tabular">#{selectedPipeline.id}</span> - Jobs
                </h3>
              </div>

              {jobsLoading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-sm text-gl-text-subtle">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading jobs...
                </div>
              ) : jobs.length > 0 ? (
                <div className="rounded-lg border border-gl-border bg-gl-card p-4">
                  <PipelineVisualization jobs={jobs} onJobClick={setSelectedJob} onViewLogs={setSelectedJob} />
                </div>
              ) : (
                <div className="rounded-lg border border-gl-border bg-gl-card py-12 text-center">
                  <AlertCircle className="mx-auto mb-3 h-8 w-8 text-gl-text-muted" />
                  <p className="text-sm text-gl-text-subtle">No jobs found for this pipeline</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {selectedJob && (jobLog.logs !== null || jobLog.failed) && (
        <Suspense fallback={null}>
          <LogViewer
            logs={jobLog.logs ?? 'Failed to load logs'}
            jobName={selectedJob.name}
            jobStatus={jobLog.status}
            onClose={closeLog}
          />
        </Suspense>
      )}
    </div>
  );
}
