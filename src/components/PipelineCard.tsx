'use client';

import { Pipeline } from '@/lib/gitlab-api';
import { formatRelativeTime, formatDuration } from '@/lib/utils';
import { Clock, ExternalLink, GitBranch, GitCommit, RotateCw, X } from 'lucide-react';
import { StatusBadge } from './ui/StatusBadge';

interface PipelineCardProps {
  pipeline: Pipeline;
  projectName?: string;
  onClick?: () => void;
  onRetry?: () => void;
  onCancel?: () => void;
  index?: number;
}

const actionButton =
  'inline-flex h-7 w-7 items-center justify-center rounded-md border border-gl-border-strong bg-gl-raised text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus';

export default function PipelineCard({ pipeline, projectName, onClick, onRetry, onCancel, index }: PipelineCardProps) {
  return (
    <div
      onClick={onClick}
      className="group cursor-pointer rounded-lg border border-gl-border bg-gl-card p-4 transition-colors hover:border-gl-border-strong hover:bg-gl-hover/40"
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {index !== undefined && (
            <span className="tabular w-6 shrink-0 text-right text-xs text-gl-text-muted">{index + 1}</span>
          )}
          <StatusBadge status={pipeline.status} />
          <div className="min-w-0 flex-1">
            <p className="tabular text-sm font-semibold text-gl-link">#{pipeline.id}</p>
            {projectName && <p className="truncate text-xs text-gl-text-subtle">{projectName}</p>}
          </div>
        </div>
        <a
          href={pipeline.web_url}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-md p-1 text-gl-text-muted hover:bg-gl-hover hover:text-gl-text"
          title="Open in GitLab"
          onClick={(e) => e.stopPropagation()}
        >
          <ExternalLink className="h-4 w-4" />
        </a>
      </div>

      <div className="mb-3 space-y-1.5 text-sm">
        <div className="flex min-w-0 items-center gap-2">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-gl-text-muted" />
          <span className="truncate rounded-md bg-gl-neutral-bg px-1.5 font-mono text-xs leading-5 text-gl-text">
            {pipeline.ref}
          </span>
        </div>
        <div className="flex items-center gap-2 text-gl-text-subtle">
          <GitCommit className="h-3.5 w-3.5 shrink-0 text-gl-text-muted" />
          <span className="font-mono text-xs">{pipeline.sha.substring(0, 8)}</span>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-gl-border pt-3">
        <div className="tabular flex items-center gap-3 text-xs text-gl-text-subtle">
          <span>{formatRelativeTime(pipeline.updated_at)}</span>
          {pipeline.duration && (
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {formatDuration(pipeline.duration)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {pipeline.status === 'failed' && onRetry && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRetry();
              }}
              className={actionButton}
              title="Retry pipeline"
              aria-label="Retry pipeline"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          )}
          {(pipeline.status === 'running' || pipeline.status === 'pending') && onCancel && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCancel();
              }}
              className={actionButton}
              title="Cancel pipeline"
              aria-label="Cancel pipeline"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {pipeline.user && (
        <div className="mt-3 flex items-center gap-2 border-t border-gl-border pt-3">
          {pipeline.user.avatar_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pipeline.user.avatar_url} alt={pipeline.user.name} className="h-5 w-5 rounded-full" />
          )}
          <span className="text-xs text-gl-text-subtle">{pipeline.user.name}</span>
        </div>
      )}
    </div>
  );
}
