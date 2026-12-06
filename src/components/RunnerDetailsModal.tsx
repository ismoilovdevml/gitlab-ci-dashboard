'use client';

import { useState, useEffect, type ReactNode } from 'react';
import { Runner, Job, getGitLabAPIAsync } from '@/lib/gitlab-api';
import { formatDistanceToNow } from 'date-fns';
import {
  X as XMarkIcon,
  CheckCircle as CheckCircleIcon,
  XCircle as XCircleIcon,
  Clock as ClockIcon,
  PlayCircle as PlayCircleIcon,
  PauseCircle as PauseCircleIcon,
  Cpu as CpuChipIcon,
  Server as ServerIcon,
  Zap as BoltIcon,
  BarChart3 as ChartBarIcon,
  Tag as TagIcon,
  Settings as SettingsIcon,
  Timer as TimerIcon,
  Shield as ShieldIcon,
  Calendar as CalendarIcon,
  GitCommit as GitCommitIcon,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';
import { cn, formatPercentage } from '@/lib/utils';
import { StatusBadge } from './ui/StatusBadge';
import { getRunnerStatusClasses } from './runnerStatus';

interface RunnerDetailsModalProps {
  runner: Runner | null;
  isOpen: boolean;
  onClose: () => void;
}

type TabId = 'overview' | 'jobs' | 'stats';

const TABS: Array<{ id: TabId; label: string; icon: typeof ServerIcon }> = [
  { id: 'overview', label: 'Overview', icon: ServerIcon },
  { id: 'jobs', label: 'Job History', icon: ChartBarIcon },
  { id: 'stats', label: 'Statistics', icon: BoltIcon },
];

/** Solid fill per job status, for the distribution bars and the last-jobs strip. */
const STATUS_FILL: Record<string, string> = {
  success: 'bg-gl-success',
  failed: 'bg-gl-danger',
  running: 'bg-gl-info',
  pending: 'bg-gl-warning',
};

function InfoTile({ icon: Icon, label, children }: { icon: typeof ServerIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-gl-border bg-gl-card p-4">
      <Icon className="h-5 w-5 shrink-0 text-gl-text-subtle" aria-hidden />
      <div className="min-w-0">
        <p className="text-xs text-gl-text-subtle">{label}</p>
        <div className="truncate text-sm font-semibold text-gl-text">{children}</div>
      </div>
    </div>
  );
}

function StatTile({ icon: Icon, label, value, tone = 'text-gl-text-subtle' }: { icon: typeof ServerIcon; label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="rounded-lg border border-gl-border bg-gl-card p-4">
      <div className="mb-1 flex items-center gap-2">
        <Icon className={cn('h-4 w-4', tone)} aria-hidden />
        <p className="text-xs font-medium text-gl-text-subtle">{label}</p>
      </div>
      <p className="tabular text-2xl font-semibold text-gl-text">{value}</p>
    </div>
  );
}

function YesNo({ value }: { value: boolean }) {
  return <span className={value ? 'text-gl-success' : 'text-gl-text-subtle'}>{value ? 'Yes' : 'No'}</span>;
}

export default function RunnerDetailsModal({
  runner,
  isOpen,
  onClose,
}: RunnerDetailsModalProps) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('overview');

  // Jobs are (re)loaded every time the modal opens or shows another runner. The loading flag and
  // the previous runner's jobs are reset while rendering when that happens, instead of from the effect.
  const activeRunner = isOpen ? runner : null;
  const [loadingFor, setLoadingFor] = useState<Runner | null>(activeRunner);
  const [loading, setLoading] = useState(activeRunner !== null);
  if (activeRunner !== loadingFor) {
    setLoadingFor(activeRunner);
    setLoading(activeRunner !== null);
    setJobs([]);
    setJobsError(null);
  }

  useEffect(() => {
    if (!isOpen || !runner) return;

    let ignore = false;
    getGitLabAPIAsync()
      .then((api) => api.getRunnerJobs(runner.id, 1, 50))
      .then((runnerJobs) => {
        if (!ignore) setJobs(runnerJobs);
      })
      .catch((error) => {
        console.error('Failed to load runner jobs:', error);
        if (!ignore) setJobsError(error instanceof Error ? error.message : 'Failed to load runner jobs');
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [isOpen, runner]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen || !runner) return null;

  const jobStats = {
    total: jobs.length,
    success: jobs.filter(j => j.status === 'success').length,
    failed: jobs.filter(j => j.status === 'failed').length,
    running: jobs.filter(j => j.status === 'running').length,
    pending: jobs.filter(j => j.status === 'pending').length,
    canceled: jobs.filter(j => j.status === 'canceled').length,
  };

  const avgDuration = jobs.length > 0
    ? jobs.reduce((sum, j) => sum + (j.duration || 0), 0) / jobs.length
    : 0;

  const successRate = jobStats.total > 0
    ? formatPercentage((jobStats.success / jobStats.total) * 100)
    : '0';

  const formatDuration = (seconds: number) => {
    if (!seconds) return 'N/A';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}m ${secs}s`;
  };

  const relative = (date: string | null | undefined, fallback: string) =>
    date ? formatDistanceToNow(new Date(date), { addSuffix: true }) : fallback;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={runner.description || `Runner #${runner.id}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl overflow-hidden border border-gl-border bg-gl-raised shadow-lg max-sm:flex max-sm:h-dvh max-sm:flex-col sm:max-h-[90vh] sm:rounded-lg"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-gl-border p-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <ServerIcon className="h-6 w-6 shrink-0 text-gl-text-subtle" aria-hidden />
            <div className="min-w-0">
              <h2 className="truncate text-xl font-semibold text-gl-text">
                {runner.description || `Runner #${runner.id}`}
              </h2>
              <div className="mt-1 flex items-center gap-2">
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-xs font-semibold capitalize',
                    getRunnerStatusClasses(runner.status)
                  )}
                >
                  {runner.status.replace('_', ' ')}
                </span>
                <span className="text-sm text-gl-text-subtle">{runner.is_shared ? 'Shared' : 'Dedicated'}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text"
          >
            <XMarkIcon className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex overflow-x-auto border-b border-gl-border px-4 sm:px-6">
          {TABS.map((tab) => (
            <button
              type="button"
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              aria-current={activeTab === tab.id ? 'page' : undefined}
              className={cn(
                '-mb-px flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2 text-sm',
                activeTab === tab.id
                  ? 'border-gl-blue font-semibold text-gl-text'
                  : 'border-transparent text-gl-text-subtle hover:border-gl-border-strong hover:text-gl-text'
              )}
            >
              <tab.icon className="h-4 w-4" aria-hidden />
              {tab.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="overflow-y-auto max-sm:min-h-0 max-sm:flex-1 sm:max-h-[calc(90vh-140px)]">
          {activeTab === 'overview' && (
            <div className="space-y-6 p-4 sm:p-6">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                <InfoTile icon={GitCommitIcon} label="Version">{runner.version || 'N/A'}</InfoTile>
                <InfoTile icon={SettingsIcon} label="Revision">
                  <span className="font-mono">{runner.revision ? runner.revision.substring(0, 8) : 'N/A'}</span>
                </InfoTile>
                <InfoTile icon={CpuChipIcon} label="Architecture">{runner.architecture || 'N/A'}</InfoTile>
                <InfoTile icon={ServerIcon} label="Platform">{runner.platform || 'N/A'}</InfoTile>
                <InfoTile icon={CalendarIcon} label="Created">{relative(runner.created_at, 'N/A')}</InfoTile>
                <InfoTile icon={ClockIcon} label="Last Contact">{relative(runner.contacted_at, 'Never')}</InfoTile>
                <InfoTile icon={ShieldIcon} label="Access Level">
                  <span className="capitalize">{runner.access_level || 'N/A'}</span>
                </InfoTile>
                <InfoTile icon={ChartBarIcon} label="Type">
                  <span className="capitalize">{runner.runner_type || 'N/A'}</span>
                </InfoTile>
                <InfoTile icon={TimerIcon} label="Max Timeout">
                  <span className="tabular">{runner.maximum_timeout ? `${runner.maximum_timeout}s` : 'Unlimited'}</span>
                </InfoTile>
              </div>

              {runner.tag_list && runner.tag_list.length > 0 && (
                <section className="rounded-lg border border-gl-border bg-gl-card p-4">
                  <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-gl-text">
                    <TagIcon className="h-4 w-4 text-gl-text-subtle" aria-hidden />
                    Tags ({runner.tag_list.length})
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {runner.tag_list.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-gl-border bg-gl-neutral-bg px-2 py-0.5 text-sm text-gl-text"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              <section className="rounded-lg border border-gl-border bg-gl-card p-4">
                <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-gl-text">
                  <SettingsIcon className="h-4 w-4 text-gl-text-subtle" aria-hidden />
                  Configuration
                </h3>
                <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
                  {[
                    { label: 'Run Untagged', value: runner.run_untagged },
                    { label: 'Locked', value: runner.locked },
                    { label: 'Paused', value: runner.paused },
                    { label: 'Active', value: runner.active },
                  ].map(({ label, value }) => (
                    <div key={label} className="rounded-md border border-gl-border bg-gl-subtle p-3">
                      <dt className="mb-1 text-xs text-gl-text-subtle">{label}</dt>
                      <dd className="font-semibold"><YesNo value={value} /></dd>
                    </div>
                  ))}
                </dl>
              </section>

              {runner.projects && runner.projects.length > 0 && (
                <section className="rounded-lg border border-gl-border bg-gl-card">
                  <h3 className="flex items-center gap-2 border-b border-gl-border px-4 py-3 text-base font-semibold text-gl-text">
                    <ServerIcon className="h-4 w-4 text-gl-text-subtle" aria-hidden />
                    Assigned Projects ({runner.projects.length})
                  </h3>
                  <ul className="divide-y divide-gl-border">
                    {runner.projects.map((project) => (
                      <li key={project.id} className="flex items-center justify-between px-4 py-2">
                        <span className="font-medium text-gl-text">{project.name}</span>
                        <span className="tabular text-xs text-gl-text-subtle">ID: {project.id}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}

          {activeTab === 'jobs' && (
            <div className="p-4 sm:p-6">
              {loading ? (
                <div className="flex items-center justify-center py-12">
                  <div className="h-8 w-8 animate-spin rounded-full border-2 border-gl-border border-t-gl-blue" />
                </div>
              ) : jobsError ? (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-gl-danger/30 bg-gl-danger-bg px-4 py-3 text-sm">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-gl-danger" aria-hidden />
                  <div>
                    <p className="font-semibold text-gl-text">Could not load the runner&apos;s jobs</p>
                    <p className="text-gl-text-subtle">{jobsError}</p>
                  </div>
                </div>
              ) : jobs.length === 0 ? (
                <div className="py-12 text-center">
                  <ServerIcon className="mx-auto mb-3 h-10 w-10 text-gl-text-muted" aria-hidden />
                  <p className="text-gl-text-subtle">No jobs found for this runner</p>
                </div>
              ) : (
                <div>
                  <h3 className="mb-3 text-base font-semibold text-gl-text">Recent Jobs ({jobs.length})</h3>
                  <ul className="max-h-[500px] divide-y divide-gl-border overflow-y-auto rounded-lg border border-gl-border bg-gl-card">
                    {jobs.map((job) => (
                      <li key={job.id} className="flex items-start justify-between gap-4 px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <div className="mb-2 flex flex-wrap items-center gap-2">
                            <StatusBadge status={job.status} />
                            <span className="font-semibold text-gl-text">{job.name}</span>
                            <span className="tabular text-sm text-gl-text-subtle">#{job.id}</span>
                          </div>
                          <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
                            <div>
                              <dt className="text-xs text-gl-text-subtle">Project</dt>
                              <dd className="truncate text-gl-text">{job.project?.name || 'N/A'}</dd>
                            </div>
                            <div>
                              <dt className="text-xs text-gl-text-subtle">Stage</dt>
                              <dd className="truncate text-gl-text">{job.stage}</dd>
                            </div>
                            <div>
                              <dt className="text-xs text-gl-text-subtle">Duration</dt>
                              <dd className="tabular text-gl-text">{formatDuration(job.duration)}</dd>
                            </div>
                            <div>
                              <dt className="text-xs text-gl-text-subtle">Created</dt>
                              <dd className="tabular text-gl-text">{relative(job.created_at, 'N/A')}</dd>
                            </div>
                          </dl>
                          {job.commit && (
                            <p className="mt-2 truncate text-xs text-gl-text-subtle">
                              <span className="font-mono text-gl-link">{job.commit.short_id}</span> {job.commit.title}
                            </p>
                          )}
                        </div>
                        {job.web_url && (
                          <a
                            href={job.web_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-gl-border-strong bg-gl-raised px-3 text-sm text-gl-text hover:bg-gl-hover"
                          >
                            View
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {activeTab === 'stats' && (
            <div className="space-y-6 p-4 sm:p-6">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
                <StatTile icon={ChartBarIcon} label="Total Jobs" value={jobStats.total} />
                <StatTile icon={CheckCircleIcon} label="Successful" value={jobStats.success} tone="text-gl-success" />
                <StatTile icon={XCircleIcon} label="Failed" value={jobStats.failed} tone="text-gl-danger" />
                <StatTile icon={BoltIcon} label="Success Rate" value={`${successRate}%`} />
                <StatTile icon={ClockIcon} label="Avg Duration" value={formatDuration(avgDuration)} />
                <StatTile icon={PlayCircleIcon} label="Running" value={jobStats.running} tone="text-gl-info" />
                <StatTile icon={ClockIcon} label="Pending" value={jobStats.pending} tone="text-gl-warning" />
                <StatTile icon={PauseCircleIcon} label="Canceled" value={jobStats.canceled} tone="text-gl-neutral" />
              </div>

              <section className="rounded-lg border border-gl-border bg-gl-card p-4">
                <h3 className="mb-4 text-base font-semibold text-gl-text">Performance Overview</h3>
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  <div>
                    <h4 className="mb-2 text-sm text-gl-text-subtle">Job Status Distribution</h4>
                    <div className="space-y-2">
                      {[
                        { label: 'Success', count: jobStats.success, status: 'success' },
                        { label: 'Failed', count: jobStats.failed, status: 'failed' },
                        { label: 'Running', count: jobStats.running, status: 'running' },
                        { label: 'Pending', count: jobStats.pending, status: 'pending' },
                        { label: 'Canceled', count: jobStats.canceled, status: 'canceled' },
                      ].map((item) => {
                        const percentage = jobStats.total > 0 ? (item.count / jobStats.total) * 100 : 0;
                        return (
                          <div key={item.label}>
                            <div className="mb-1 flex items-center justify-between text-sm">
                              <span className="text-gl-text-subtle">{item.label}</span>
                              <span className="tabular text-gl-text">
                                {item.count} ({formatPercentage(percentage)}%)
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-gl-neutral-bg">
                              <div
                                className={cn('h-2 rounded-full', STATUS_FILL[item.status] ?? 'bg-gl-neutral')}
                                style={{ width: `${percentage}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <h4 className="mb-2 text-sm text-gl-text-subtle">Recent Activity</h4>
                    <div className="space-y-3">
                      <div className="rounded-md border border-gl-border bg-gl-subtle p-3">
                        <p className="text-xs text-gl-text-subtle">Last 10 Jobs</p>
                        <div className="mt-2 flex gap-1">
                          {jobs.slice(0, 10).map((job) => (
                            <div
                              key={job.id}
                              className={cn('h-8 flex-1 rounded-sm', STATUS_FILL[job.status] ?? 'bg-gl-neutral')}
                              title={`${job.name} - ${job.status}`}
                            />
                          ))}
                        </div>
                      </div>

                      {runner.contacted_at && (
                        <div className="rounded-md border border-gl-border bg-gl-subtle p-3">
                          <p className="text-xs text-gl-text-subtle">Last Active</p>
                          <p className="tabular mt-1 font-medium text-gl-text">{relative(runner.contacted_at, 'Never')}</p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
