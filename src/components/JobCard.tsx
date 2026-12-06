'use client';

import { Job } from '@/lib/gitlab-api';
import { formatDuration, formatRelativeTime } from '@/lib/utils';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { ExternalLink, Play, RotateCw, X, FileText } from 'lucide-react';

interface JobCardProps {
  job: Job;
  onViewLogs?: () => void;
  onRetry?: () => void;
  onCancel?: () => void;
  onPlay?: () => void;
}

const actionButton =
  'w-8 h-8 flex items-center justify-center rounded-md border border-gl-border-strong bg-gl-raised text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text transition-colors';

export default function JobCard({ job, onViewLogs, onRetry, onCancel, onPlay }: JobCardProps) {
  return (
    <div className="bg-gl-card border border-gl-border rounded-lg p-4 hover:border-gl-border-strong transition-colors">
      <div className="flex items-start gap-3 mb-3">
        <StatusBadge status={job.status} />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gl-text truncate">{job.name}</p>
          <p className="text-xs text-gl-text-muted">Stage: {job.stage}</p>
        </div>
        <a
          href={job.web_url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open job ${job.name} in GitLab`}
          title="Open in GitLab"
          className="p-1 rounded-md text-gl-text-muted hover:text-gl-link transition-colors"
        >
          <ExternalLink className="w-4 h-4" />
        </a>
      </div>

      {job.commit && (
        <div className="mb-3 px-3 py-2 rounded-md bg-gl-subtle border border-gl-border">
          <p className="text-sm text-gl-text truncate">{job.commit.title}</p>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-gl-text-muted">
            <span className="font-mono text-gl-link">{job.commit.short_id}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{job.commit.author_name}</span>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between pt-3 border-t border-gl-border">
        <div className="flex items-center gap-2 text-xs text-gl-text-muted tabular">
          {job.started_at && <span>{formatRelativeTime(job.started_at)}</span>}
          {job.duration ? (
            <>
              {job.started_at && <span aria-hidden="true">·</span>}
              <span>{formatDuration(job.duration)}</span>
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          {onViewLogs && (
            <button type="button" onClick={onViewLogs} className={actionButton} title="View logs" aria-label="View logs">
              <FileText className="w-4 h-4" />
            </button>
          )}
          {job.status === 'manual' && onPlay && (
            <button type="button" onClick={onPlay} className={actionButton} title="Play job" aria-label="Play job">
              <Play className="w-4 h-4" />
            </button>
          )}
          {job.status === 'failed' && onRetry && (
            <button type="button" onClick={onRetry} className={actionButton} title="Retry job" aria-label="Retry job">
              <RotateCw className="w-4 h-4" />
            </button>
          )}
          {(job.status === 'running' || job.status === 'pending') && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className={`${actionButton} hover:text-gl-danger`}
              title="Cancel job"
              aria-label="Cancel job"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
