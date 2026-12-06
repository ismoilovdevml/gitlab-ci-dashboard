'use client';

import { type ReactNode, Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { X, ExternalLink, GitCommit, RotateCw, XCircle, GitBranch, User, Timer, Layers, Loader2 } from 'lucide-react';
import { Pipeline, Job } from '@/lib/gitlab-api';
import { getGitLabAPIAsync } from '@/lib/gitlab-api';
import { formatDuration, formatRelativeTime, formatPercentage } from '@/lib/utils';
import PipelineVisualization from './PipelineVisualization';
import { StatusBadge } from './ui/StatusBadge';
import { useNotifications } from '@/hooks/useNotifications';
import { useJobLog } from '@/hooks/useJobLog';

const LogViewer = lazy(() => import('./LogViewer'));

interface PipelineDetailsModalProps {
  pipeline: Pipeline;
  projectId: number;
  onClose: () => void;
  /** Called with the refetched pipeline after a retry or cancel. */
  onPipelineChange?: (pipeline: Pipeline) => void;
}

const iconButton =
  'inline-flex h-8 w-8 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus';

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-lg border border-gl-border bg-gl-card px-4 py-3">
      <p className="text-xs text-gl-text-subtle">{label}</p>
      <p className={`tabular mt-1 text-2xl font-semibold ${tone ?? 'text-gl-text'}`}>{value}</p>
    </div>
  );
}

export default function PipelineDetailsModal({ pipeline: initialPipeline, projectId, onClose, onPipelineChange }: PipelineDetailsModalProps) {
  const { notifySuccess, notifyError } = useNotifications();
  // The pipeline as refetched after an action; the prop is used until then.
  const [refetched, setRefetched] = useState<Pipeline | null>(null);
  const pipeline = refetched && refetched.id === initialPipeline.id ? refetched : initialPipeline;
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  // Id of the pipeline whose jobs are loaded; null while a reload is in flight.
  const [loadedPipelineId, setLoadedPipelineId] = useState<number | null>(null);
  const loading = loadedPipelineId !== pipeline.id;

  // The only poller for the open job log.
  const jobLog = useJobLog({
    projectId,
    jobId: selectedJob?.id ?? null,
    status: selectedJob?.status,
    active: selectedJob !== null,
  });

  useEffect(() => {
    let ignore = false;
    const pipelineId = initialPipeline.id;
    getGitLabAPIAsync()
      .then((api) => api.getPipelineJobs(projectId, pipelineId))
      .then((jobsList) => {
        if (!ignore) setJobs(jobsList);
      })
      .catch((error) => {
        console.error('Failed to load jobs:', error);
      })
      .finally(() => {
        if (!ignore) setLoadedPipelineId(pipelineId);
      });
    return () => {
      ignore = true;
    };
  }, [projectId, initialPipeline.id]);

  const loadJobs = useCallback(async () => {
    const pipelineId = initialPipeline.id;
    try {
      setLoadedPipelineId(null);
      const api = await getGitLabAPIAsync();
      const jobsList = await api.getPipelineJobs(projectId, pipelineId);
      setJobs(jobsList);
    } catch (error) {
      console.error('Failed to load jobs:', error);
    } finally {
      setLoadedPipelineId(pipelineId);
    }
  }, [projectId, initialPipeline.id]);

  /** Refetch the pipeline and its jobs after an action instead of reloading the page. */
  const refresh = useCallback(async () => {
    try {
      const api = await getGitLabAPIAsync();
      const fresh = await api.getPipeline(projectId, initialPipeline.id);
      setRefetched(fresh);
      onPipelineChange?.(fresh);
    } catch (error) {
      console.error('Failed to refresh pipeline:', error);
    }
    await loadJobs();
  }, [projectId, initialPipeline.id, onPipelineChange, loadJobs]);

  const runPipelineAction = async (action: 'retryPipeline' | 'cancelPipeline') => {
    const verb = action === 'retryPipeline' ? 'retry' : 'cancel';
    setBusy(true);
    try {
      const api = await getGitLabAPIAsync();
      await api[action](projectId, pipeline.id);
      notifySuccess(
        action === 'retryPipeline' ? 'Pipeline Retrying' : 'Pipeline Canceled',
        `Pipeline #${pipeline.id} ${action === 'retryPipeline' ? 'is being retried' : 'has been canceled'}`,
      );
      await refresh();
    } catch (error) {
      console.error(`Failed to ${verb} pipeline:`, error);
      notifyError(verb === 'retry' ? 'Retry Failed' : 'Cancel Failed', `Failed to ${verb} pipeline #${pipeline.id}`);
    } finally {
      setBusy(false);
    }
  };

  const runJobAction = async (
    job: Job,
    action: 'retryJob' | 'playJob' | 'cancelJob',
    done: [string, string],
    fail: [string, string],
  ) => {
    try {
      const api = await getGitLabAPIAsync();
      await api[action](projectId, job.id);
      notifySuccess(done[0], done[1]);
      loadJobs();
    } catch (error) {
      console.error(`Failed to run ${action}:`, error);
      notifyError(fail[0], fail[1]);
    }
  };

  const handleRetryJob = (job: Job) =>
    runJobAction(job, 'retryJob', ['Job Retrying', `Job "${job.name}" is being retried`], ['Retry Failed', `Failed to retry job "${job.name}"`]);
  const handlePlayJob = (job: Job) =>
    runJobAction(job, 'playJob', ['Job Started', `Job "${job.name}" has been started`], ['Start Failed', `Failed to start job "${job.name}"`]);
  const handleCancelJob = (job: Job) =>
    runJobAction(job, 'cancelJob', ['Job Canceled', `Job "${job.name}" has been canceled`], ['Cancel Failed', `Failed to cancel job "${job.name}"`]);

  const closeLog = () => {
    setSelectedJob(null);
    jobLog.reset();
  };

  const pipelineDuration = useMemo(() => {
    if (pipeline.duration) return pipeline.duration;
    if (pipeline.started_at && pipeline.finished_at) {
      const start = new Date(pipeline.started_at).getTime();
      const end = new Date(pipeline.finished_at).getTime();
      return Math.floor((end - start) / 1000);
    }
    const totalJobDuration = jobs.reduce((sum, job) => sum + (job.duration || 0), 0);
    return totalJobDuration > 0 ? totalJobDuration : null;
  }, [pipeline.duration, pipeline.started_at, pipeline.finished_at, jobs]);

  const pipelineStats = useMemo(() => {
    const count = (status: Job['status']) => jobs.filter((j) => j.status === status).length;
    const total = jobs.length;
    const success = count('success');
    return {
      total,
      success,
      failed: count('failed'),
      running: count('running'),
      pending: count('pending'),
      totalDuration: jobs.reduce((sum, job) => sum + (job.duration || 0), 0),
      successRate: total > 0 ? formatPercentage((success / total) * 100) : '0',
    };
  }, [jobs]);

  const info: Array<{ icon: typeof GitBranch; label: string; value: ReactNode }> = [
    { icon: GitBranch, label: 'Branch', value: <span className="font-mono">{pipeline.ref}</span> },
    { icon: GitCommit, label: 'Commit', value: <span className="font-mono">{pipeline.sha.substring(0, 8)}</span> },
    { icon: Timer, label: 'Duration', value: <span className="tabular">{pipelineDuration ? formatDuration(pipelineDuration) : '-'}</span> },
    {
      icon: User,
      label: 'Triggered by',
      value: (
        <span className="flex min-w-0 items-center gap-2">
          {pipeline.user?.avatar_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pipeline.user.avatar_url} className="h-5 w-5 rounded-full" alt="" />
          )}
          <span className="truncate">{pipeline.user?.name || 'Auto'}</span>
        </span>
      ),
    },
  ];

  return (
    <>
      <div className="fixed inset-0 z-999 bg-black/50" onClick={onClose} />
      <div className="pointer-events-none fixed inset-0 z-999 flex items-center justify-center overflow-y-auto p-0 sm:p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Pipeline #${pipeline.id}`}
          className="pointer-events-auto flex h-dvh w-full max-w-7xl flex-col border border-gl-border bg-gl-raised shadow-lg max-sm:overflow-y-auto sm:h-auto sm:max-h-[90vh] sm:overflow-hidden sm:rounded-lg"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-gl-border px-4 py-3 max-sm:flex-wrap sm:px-6 sm:py-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold text-gl-text">Pipeline #{pipeline.id}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gl-text-subtle">
                <StatusBadge status={pipeline.status} />
                <span aria-hidden="true">·</span>
                <span>{formatRelativeTime(pipeline.created_at)}</span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2 max-sm:ml-auto">
              {pipeline.status === 'failed' && (
                <button
                  type="button"
                  onClick={() => runPipelineAction('retryPipeline')}
                  disabled={busy}
                  className="inline-flex h-8 items-center gap-2 rounded-md border border-gl-blue bg-gl-blue px-3 text-sm font-medium text-white hover:border-gl-blue-hover hover:bg-gl-blue-hover disabled:opacity-50"
                >
                  <RotateCw className="h-4 w-4" />
                  Retry
                </button>
              )}
              {(pipeline.status === 'running' || pipeline.status === 'pending') && (
                <button
                  type="button"
                  onClick={() => runPipelineAction('cancelPipeline')}
                  disabled={busy}
                  className="inline-flex h-8 items-center gap-2 rounded-md border border-gl-danger bg-gl-danger px-3 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
                >
                  <XCircle className="h-4 w-4" />
                  Cancel
                </button>
              )}
              <a href={pipeline.web_url} target="_blank" rel="noopener noreferrer" className={iconButton} title="Open in GitLab">
                <ExternalLink className="h-4 w-4" />
              </a>
              <button type="button" onClick={onClose} className={iconButton} aria-label="Close" title="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Pipeline info and job statistics */}
          <div className="space-y-3 border-b border-gl-border bg-gl-subtle px-4 py-4 sm:px-6">
            <dl className="grid grid-cols-1 divide-gl-border overflow-hidden rounded-lg border border-gl-border bg-gl-card max-md:divide-y md:grid-cols-4 md:divide-x">
              {info.map(({ icon: Icon, label, value }) => (
                <div key={label} className="min-w-0 px-4 py-3">
                  <dt className="flex items-center gap-1.5 text-xs text-gl-text-subtle">
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </dt>
                  <dd className="mt-1 truncate text-sm text-gl-text">{value}</dd>
                </div>
              ))}
            </dl>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Success" value={pipelineStats.success} tone="text-gl-success" />
              <Stat label="Failed" value={pipelineStats.failed} tone={pipelineStats.failed > 0 ? 'text-gl-danger' : undefined} />
              {pipelineStats.running > 0 && <Stat label="Running" value={pipelineStats.running} tone="text-gl-info" />}
              {pipelineStats.pending > 0 && <Stat label="Pending" value={pipelineStats.pending} tone="text-gl-warning" />}
              <Stat label="Success Rate" value={`${pipelineStats.successRate}%`} />
            </div>
          </div>

          {/* Jobs */}
          <div className="p-4 sm:flex-1 sm:overflow-y-auto sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-gl-text">Pipeline Jobs ({jobs.length})</h3>
              {jobs.length > 0 && (
                <span className="flex items-center gap-1.5 text-xs text-gl-text-subtle">
                  <Timer className="h-3.5 w-3.5" />
                  Total Duration:
                  <span className="tabular font-semibold text-gl-text">{formatDuration(pipelineStats.totalDuration)}</span>
                </span>
              )}
            </div>

            {loading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-gl-text-subtle">
                <Loader2 className="h-4 w-4 animate-spin" />
                <p>Loading jobs...</p>
              </div>
            ) : jobs.length > 0 ? (
              <PipelineVisualization
                jobs={jobs}
                onJobClick={setSelectedJob}
                onRetryJob={handleRetryJob}
                onCancelJob={handleCancelJob}
                onPlayJob={handlePlayJob}
                onViewLogs={setSelectedJob}
              />
            ) : (
              <div className="rounded-lg border border-gl-border bg-gl-card py-12 text-center">
                <Layers className="mx-auto mb-3 h-8 w-8 text-gl-text-muted" />
                <p className="text-sm font-semibold text-gl-text">No Jobs Found</p>
                <p className="mt-1 text-sm text-gl-text-subtle">This pipeline doesn&apos;t have any jobs yet</p>
              </div>
            )}
          </div>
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
    </>
  );
}
