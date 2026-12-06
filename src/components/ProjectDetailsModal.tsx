'use client';

import { useEffect, useState } from 'react';
import { X, ExternalLink, GitBranch, Star, GitFork, Clock, Activity, CheckCircle, XCircle } from 'lucide-react';
import { Project, Pipeline } from '@/lib/gitlab-api';
import { getGitLabAPIAsync } from '@/lib/gitlab-api';
import { formatRelativeTime } from '@/lib/utils';
import PipelineCard from './PipelineCard';
import PipelineDetailsModal from './PipelineDetailsModal';

interface ProjectDetailsModalProps {
  project: Project;
  onClose: () => void;
}

function StatTile({
  icon: Icon,
  label,
  iconClass = 'text-gl-text-subtle',
  children,
}: {
  icon: typeof Star;
  label: string;
  iconClass?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-gl-border bg-gl-card p-4">
      <div className="mb-1 flex items-center gap-2 text-sm text-gl-text-subtle">
        <Icon className={`h-4 w-4 ${iconClass}`} aria-hidden />
        <span>{label}</span>
      </div>
      {children}
    </div>
  );
}

export default function ProjectDetailsModal({ project, onClose }: ProjectDetailsModalProps) {
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [selectedPipeline, setSelectedPipeline] = useState<Pipeline | null>(null);
  // Id of the project whose pipelines are loaded.
  const [loadedProjectId, setLoadedProjectId] = useState<number | null>(null);
  const loading = loadedProjectId !== project.id;
  // All pipelines of the project (X-Total); null when GitLab does not report it.
  const [pipelineTotal, setPipelineTotal] = useState<number | null>(null);
  const [stats, setStats] = useState({
    total: 0,
    running: 0,
    success: 0,
    failed: 0,
  });

  useEffect(() => {
    let ignore = false;
    const projectId = project.id;

    const loadProjectData = async () => {
      try {
        const api = await getGitLabAPIAsync();
        const page = await api.getPipelinePage(projectId, { perPage: 50 });
        if (ignore) return;
        const pipelinesList = page.pipelines;
        setPipelines(pipelinesList);
        setPipelineTotal(page.total ?? (page.nextPage ? null : pipelinesList.length));

        // Calculate stats
        setStats({
          total: pipelinesList.length,
          running: pipelinesList.filter(p => p.status === 'running').length,
          success: pipelinesList.filter(p => p.status === 'success').length,
          failed: pipelinesList.filter(p => p.status === 'failed').length,
        });
      } catch (error) {
        console.error('Failed to load project data:', error);
      } finally {
        if (!ignore) setLoadedProjectId(projectId);
      }
    };

    loadProjectData();
    return () => {
      ignore = true;
    };
  }, [project.id]);

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50" onClick={onClose} />
      <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center p-0 sm:p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={project.name}
          className="pointer-events-auto h-dvh w-full max-w-7xl overflow-y-auto border border-gl-border bg-gl-raised shadow-lg sm:h-auto sm:max-h-[90vh] sm:rounded-lg"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-gl-border bg-gl-raised p-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              {project.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={project.avatar_url} alt="" className="h-10 w-10 shrink-0 rounded-md border border-gl-border" />
              ) : (
                <div
                  aria-hidden
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-gl-border bg-gl-subtle text-lg font-semibold text-gl-text-subtle"
                >
                  {project.name.charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <h2 className="truncate text-xl font-semibold text-gl-text">{project.name}</h2>
                <p className="truncate text-sm text-gl-text-subtle">
                  {project.namespace.name}
                  <span className="mx-1.5 text-gl-text-muted">/</span>
                  <span className="font-mono text-xs">{project.path_with_namespace}</span>
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <a
                href={project.web_url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open in GitLab"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text"
              >
                <ExternalLink className="h-4 w-4" aria-hidden />
              </a>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>

          {/* Project Info */}
          <div className="border-b border-gl-border bg-gl-subtle p-4 sm:px-6">
            {project.description && <p className="mb-4 text-gl-text-subtle">{project.description}</p>}

            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <StatTile icon={Star} label="Stars">
                <p className="tabular text-2xl font-semibold text-gl-text">{project.star_count}</p>
              </StatTile>
              <StatTile icon={GitFork} label="Forks">
                <p className="tabular text-2xl font-semibold text-gl-text">{project.forks_count}</p>
              </StatTile>
              <StatTile icon={GitBranch} label="Pipelines">
                <p className="tabular text-2xl font-semibold text-gl-text">
                  {pipelineTotal === null ? '—' : pipelineTotal.toLocaleString()}
                </p>
              </StatTile>
              <StatTile icon={Clock} label="Last Activity">
                <p className="tabular text-sm font-medium text-gl-text">{formatRelativeTime(project.last_activity_at)}</p>
              </StatTile>
            </div>
          </div>

          {/* Pipeline Stats */}
          <div className="border-b border-gl-border p-4 sm:px-6">
            <h3 className="mb-3 text-base font-semibold text-gl-text">Pipeline Statistics</h3>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <StatTile icon={Activity} label="Running" iconClass="text-gl-info">
                <p className="tabular text-2xl font-semibold text-gl-text">{stats.running}</p>
              </StatTile>
              <StatTile icon={CheckCircle} label="Success" iconClass="text-gl-success">
                <p className="tabular text-2xl font-semibold text-gl-text">{stats.success}</p>
              </StatTile>
              <StatTile icon={XCircle} label="Failed" iconClass="text-gl-danger">
                <p className="tabular text-2xl font-semibold text-gl-text">{stats.failed}</p>
              </StatTile>
              <StatTile icon={GitBranch} label="Total">
                <p className="tabular text-2xl font-semibold text-gl-text">{stats.total}</p>
              </StatTile>
            </div>
          </div>

          {/* Recent Pipelines */}
          <div className="p-4 sm:px-6">
            <h3 className="mb-3 text-base font-semibold text-gl-text">Recent Pipelines ({pipelines.length})</h3>

            {loading ? (
              <div className="py-12 text-center">
                <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-gl-border border-t-gl-blue" />
                <p className="mt-4 text-gl-text-subtle">Loading pipelines...</p>
              </div>
            ) : pipelines.length === 0 ? (
              <div className="rounded-lg border border-gl-border py-12 text-center">
                <GitBranch className="mx-auto mb-3 h-10 w-10 text-gl-text-muted" aria-hidden />
                <p className="text-gl-text-subtle">No pipelines found</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
                {pipelines.slice(0, 12).map((pipeline) => (
                  <PipelineCard key={pipeline.id} pipeline={pipeline} onClick={() => setSelectedPipeline(pipeline)} />
                ))}
              </div>
            )}

            {pipelines.length > 12 && (
              <p className="mt-6 text-center text-sm text-gl-text-subtle">Showing 12 of {pipelines.length} pipelines</p>
            )}
          </div>
        </div>
      </div>

      {selectedPipeline && (
        <PipelineDetailsModal
          pipeline={selectedPipeline}
          projectId={project.id}
          onClose={() => setSelectedPipeline(null)}
        />
      )}
    </>
  );
}
