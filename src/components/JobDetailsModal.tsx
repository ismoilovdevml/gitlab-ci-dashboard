'use client';

import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { X, ExternalLink, Layers, FileText, Loader2, Maximize2 } from 'lucide-react';
import { Job } from '@/lib/gitlab-api';
import { getGitLabAPIAsync } from '@/lib/gitlab-api';
import { cn, formatDuration } from '@/lib/utils';
import JobLogContent from './JobLogContent';
import { parseJobLogCached } from '@/lib/log-parser';
import PipelineVisualization from './PipelineVisualization';
import { StatusBadge } from './ui/StatusBadge';
import { useNotifications } from '@/hooks/useNotifications';
import { useJobLog } from '@/hooks/useJobLog';
import { useDashboardStore } from '@/store/dashboard-store';

const LogViewer = lazy(() => import('./LogViewer'));

interface JobDetailsModalProps {
  job: Job;
  projectId: number;
  onClose: () => void;
}

const iconButton =
  'inline-flex h-8 w-8 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus';

export default function JobDetailsModal({ job, projectId, onClose }: JobDetailsModalProps) {
  const { notifySuccess, notifyError } = useNotifications();
  const projects = useDashboardStore((s) => s.projects);
  const [pipelineJobs, setPipelineJobs] = useState<Job[]>([]);
  const [showLogViewer, setShowLogViewer] = useState(false);
  const [selectedTab, setSelectedTab] = useState<'pipeline' | 'logs'>('pipeline');
  // Id of the job whose pipeline jobs are loaded; null while a reload is in flight.
  const [pipelineJobsFor, setPipelineJobsFor] = useState<number | null>(null);
  const loadingPipeline = pipelineJobsFor !== job.id;

  // The only poller for this job's trace; the full log viewer renders what it loads.
  const { logs, loading, failed, status: liveStatus } = useJobLog({
    projectId,
    jobId: job.id,
    status: job.status,
    active: selectedTab === 'logs' || showLogViewer,
  });
  const status = liveStatus ?? job.status;
  const isRunning = status === 'running';

  const project = projects.find(p => p.id === projectId) ||
                  projects.find(p => p.id === job.project?.id) ||
                  projects.find(p => p.id === job.pipeline?.project_id);
  const projectName = project?.name || job.project?.name || job.project?.name_with_namespace || 'Loading...';

  const parsedLog = useMemo(() => parseJobLogCached(logs ?? ''), [logs]);

  const pipelineId = job.pipeline.id;

  useEffect(() => {
    let ignore = false;
    const jobId = job.id;
    getGitLabAPIAsync()
      .then((api) => api.getPipelineJobs(projectId, pipelineId))
      .then((jobs) => {
        if (!ignore) setPipelineJobs(jobs);
      })
      .catch((error) => {
        console.error('Failed to load pipeline jobs:', error);
      })
      .finally(() => {
        if (!ignore) setPipelineJobsFor(jobId);
      });
    return () => {
      ignore = true;
    };
  }, [job.id, projectId, pipelineId]);

  const loadPipelineJobs = useCallback(async () => {
    const jobId = job.id;
    try {
      setPipelineJobsFor(null);
      const api = await getGitLabAPIAsync();
      const jobs = await api.getPipelineJobs(projectId, pipelineId);
      setPipelineJobs(jobs);
    } catch (error) {
      console.error('Failed to load pipeline jobs:', error);
    } finally {
      setPipelineJobsFor(jobId);
    }
  }, [job.id, projectId, pipelineId]);

  const runJobAction = async (
    target: Job,
    action: 'retryJob' | 'playJob' | 'cancelJob',
    done: [string, string],
    fail: [string, string],
  ) => {
    try {
      const api = await getGitLabAPIAsync();
      await api[action](projectId, target.id);
      notifySuccess(done[0], done[1]);
      setTimeout(() => {
        loadPipelineJobs();
      }, 1000);
    } catch (error) {
      console.error(`Failed to run ${action}:`, error);
      notifyError(fail[0], fail[1]);
    }
  };

  const handleRetryJob = (target: Job) =>
    runJobAction(target, 'retryJob', ['Job Retrying', `Job "${target.name}" is being retried`], ['Retry Failed', `Failed to retry job "${target.name}"`]);
  const handlePlayJob = (target: Job) =>
    runJobAction(target, 'playJob', ['Job Started', `Job "${target.name}" has been started`], ['Start Failed', `Failed to start job "${target.name}"`]);
  const handleCancelJob = (target: Job) =>
    runJobAction(target, 'cancelJob', ['Job Canceled', `Job "${target.name}" has been canceled`], ['Cancel Failed', `Failed to cancel job "${target.name}"`]);

  const handleJobClick = (clickedJob: Job) => {
    if (clickedJob.id === job.id) setSelectedTab('logs');
  };

  const handleViewLogs = (logJob: Job) => {
    if (logJob.id === job.id) setShowLogViewer(true);
  };

  const tabClass = (active: boolean) =>
    cn(
      '-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gl-focus',
      active
        ? 'border-gl-blue font-semibold text-gl-text'
        : 'border-transparent text-gl-text-subtle hover:border-gl-border-strong hover:text-gl-text',
    );

  return (
    <>
      <div className="fixed inset-0 z-999 bg-black/50" onClick={onClose} />

      <div className="pointer-events-none fixed inset-0 z-999 flex items-center justify-center overflow-y-auto p-0 sm:p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Job ${job.name}`}
          className="pointer-events-auto flex h-dvh w-full max-w-7xl flex-col overflow-hidden border border-gl-border bg-gl-raised shadow-lg sm:h-auto sm:max-h-[90vh] sm:rounded-lg"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-gl-border px-4 py-3 sm:px-6 sm:py-4">
            <div className="min-w-0 flex-1">
              <h2 className="break-words font-mono text-lg font-semibold text-gl-text">{job.name}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gl-text-subtle">
                <StatusBadge status={status} />
                <span aria-hidden="true">·</span>
                <span>{projectName}</span>
                <span aria-hidden="true">·</span>
                <span>Stage: {job.stage}</span>
                {job.duration && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular">{formatDuration(job.duration)}</span>
                  </>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <a
                href={job.web_url}
                target="_blank"
                rel="noopener noreferrer"
                className={iconButton}
                title="Open in GitLab"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
              <button type="button" onClick={onClose} className={iconButton} aria-label="Close" title="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex border-b border-gl-border px-2 sm:px-4">
            <button
              type="button"
              aria-pressed={selectedTab === 'pipeline'}
              onClick={() => setSelectedTab('pipeline')}
              className={tabClass(selectedTab === 'pipeline')}
            >
              <Layers className="h-4 w-4" />
              Pipeline Stages
            </button>
            <button
              type="button"
              aria-pressed={selectedTab === 'logs'}
              onClick={() => setSelectedTab('logs')}
              className={tabClass(selectedTab === 'logs')}
            >
              <FileText className="h-4 w-4" />
              Job Logs
              {isRunning && selectedTab === 'logs' && (
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gl-info" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-auto">
            {selectedTab === 'pipeline' && (
              <div className="p-4 sm:p-6">
                {loadingPipeline ? (
                  <div className="flex h-64 items-center justify-center">
                    <Loader2 className="h-6 w-6 animate-spin text-gl-text-muted" aria-label="Loading pipeline" />
                  </div>
                ) : pipelineJobs.length > 0 ? (
                  <PipelineVisualization
                    jobs={pipelineJobs}
                    onJobClick={handleJobClick}
                    onRetryJob={handleRetryJob}
                    onCancelJob={handleCancelJob}
                    onPlayJob={handlePlayJob}
                    onViewLogs={handleViewLogs}
                  />
                ) : (
                  <div className="py-12 text-center text-sm text-gl-text-subtle">
                    <Layers className="mx-auto mb-3 h-8 w-8 text-gl-text-muted" />
                    <p>No pipeline jobs found</p>
                  </div>
                )}
              </div>
            )}

            {selectedTab === 'logs' && (
              <div className="h-full">
                {loading ? (
                  <div className="flex h-64 items-center justify-center gap-2 text-sm text-gl-text-subtle">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <p>Loading logs...</p>
                  </div>
                ) : failed ? (
                  <div className="p-6 text-sm text-gl-danger">
                    Failed to load logs. The job may not have started yet or logs are not available.
                  </div>
                ) : (
                  // Bounded height: the log must scroll on its own for row virtualization to work.
                  <JobLogContent
                    id="job-log-container"
                    className="max-h-[calc(90vh-14rem)]"
                    log={parsedLog}
                    follow={isRunning}
                  />
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          {selectedTab === 'logs' && logs !== null && (
            <div className="flex items-center justify-between gap-3 border-t border-gl-border bg-gl-subtle px-4 py-2">
              <div className="flex items-center gap-2 text-xs text-gl-text-subtle">
                <span className="tabular">{parsedLog.lines.length} lines</span>
                {isRunning && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="flex items-center gap-1.5 text-gl-info">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gl-info" aria-hidden="true" />
                      Live updating every 3s
                    </span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowLogViewer(true)}
                className="inline-flex h-8 items-center gap-2 rounded-md border border-gl-blue bg-gl-blue px-3 text-sm font-medium text-white hover:border-gl-blue-hover hover:bg-gl-blue-hover"
              >
                <Maximize2 className="h-4 w-4" />
                Open Full Log Viewer
              </button>
            </div>
          )}
        </div>
      </div>

      {showLogViewer && logs !== null && (
        <Suspense fallback={null}>
          <LogViewer
            logs={logs}
            jobName={job.name}
            jobStatus={status}
            onClose={() => setShowLogViewer(false)}
          />
        </Suspense>
      )}
    </>
  );
}
