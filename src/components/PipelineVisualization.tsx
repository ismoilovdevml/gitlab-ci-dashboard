'use client';

import type { ReactNode } from 'react';
import { Ban, FileText, Play, RotateCw } from 'lucide-react';
import { Job } from '@/lib/gitlab-api';
import { formatDuration } from '@/lib/utils';
import { StatusIcon } from './ui/StatusBadge';

interface PipelineVisualizationProps {
  jobs: Job[];
  onJobClick: (job: Job) => void;
  onRetryJob?: (job: Job) => void;
  onCancelJob?: (job: Job) => void;
  /** Starts a manual job (`POST jobs/:id/play`); retry does not start manual jobs. */
  onPlayJob?: (job: Job) => void;
  onViewLogs?: (job: Job) => void;
}

const circleButton =
  'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-gl-border-strong bg-gl-raised text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus';

/** Stage header height + gap + half a job pill: where the connector line meets the first job. */
const CONNECTOR_OFFSET = 'mt-[52px]';

function ActionButton({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={circleButton}
    >
      {children}
    </button>
  );
}

/**
 * Stages in the order their first job was created, like GitLab's pipeline graph.
 * Jobs of one pipeline share a creation time and the API lists them newest
 * first, so ties fall back to the job id, which GitLab assigns in stage order.
 */
export function groupByStage(jobs: Job[]): Array<[string, Job[]]> {
  const sorted = [...jobs].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.id - b.id,
  );
  const stages = new Map<string, Job[]>();
  for (const job of sorted) {
    const stage = job.stage || 'default';
    const list = stages.get(stage);
    if (list) list.push(job);
    else stages.set(stage, [job]);
  }
  return [...stages.entries()];
}

export default function PipelineVisualization({
  jobs,
  onJobClick,
  onRetryJob,
  onCancelJob,
  onPlayJob,
  onViewLogs,
}: PipelineVisualizationProps) {
  const stages = groupByStage(jobs);

  const actionFor = (job: Job) => {
    if ((job.status === 'failed' || job.status === 'success' || job.status === 'canceled') && onRetryJob) {
      return (
        <ActionButton title="Retry job" onClick={() => onRetryJob(job)}>
          <RotateCw className="h-3 w-3" />
        </ActionButton>
      );
    }
    if ((job.status === 'running' || job.status === 'pending') && onCancelJob) {
      return (
        <ActionButton title="Cancel job" onClick={() => onCancelJob(job)}>
          <Ban className="h-3 w-3" />
        </ActionButton>
      );
    }
    if (job.status === 'manual' && onPlayJob) {
      return (
        <ActionButton title="Run job" onClick={() => onPlayJob(job)}>
          <Play className="h-3 w-3" />
        </ActionButton>
      );
    }
    return null;
  };

  return (
    <div className="flex items-start overflow-x-auto pb-4" data-testid="pipeline-graph">
      {stages.map(([stageName, stageJobs], index) => (
        <div key={stageName} className="flex shrink-0 items-start">
          <div className="w-[220px]">
            <h3 className="mb-3 h-6 truncate px-3 text-sm font-semibold leading-6 text-gl-text-subtle" title={stageName}>
              {stageName}
            </h3>
            <ul className="space-y-2">
              {stageJobs.map((job) => (
                <li
                  key={job.id}
                  className="flex h-8 items-center gap-1 rounded-full border border-gl-border bg-gl-card pl-2 pr-1 hover:border-gl-border-strong hover:bg-gl-hover"
                >
                  <button
                    type="button"
                    onClick={() => onJobClick(job)}
                    title={`${job.name} - ${job.status}${job.duration ? ` (${formatDuration(job.duration)})` : ''}`}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-full text-left text-sm text-gl-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus"
                  >
                    <StatusIcon status={job.status} />
                    <span className="truncate">{job.name}</span>
                  </button>
                  {actionFor(job)}
                  {onViewLogs && (
                    <ActionButton title="View logs" onClick={() => onViewLogs(job)}>
                      <FileText className="h-3 w-3" />
                    </ActionButton>
                  )}
                </li>
              ))}
            </ul>
          </div>

          {index < stages.length - 1 && (
            <div aria-hidden="true" className={`${CONNECTOR_OFFSET} w-8 shrink-0 border-t border-gl-border-strong`} />
          )}
        </div>
      ))}
    </div>
  );
}
