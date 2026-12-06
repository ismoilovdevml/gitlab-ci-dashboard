'use client';

import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { Pipeline } from '@/lib/gitlab-api';
import { getGitLabAPIAsync } from '@/lib/gitlab-api';
import { useDashboardStore } from '@/store/dashboard-store';
import PipelineCard from './PipelineCard';

const PipelineDetailsModal = lazy(() => import('./PipelineDetailsModal'));

interface PipelineListModalProps {
  title: string;
  status?: string;
  onClose: () => void;
}

export default function PipelineListModal({ title, status, onClose }: PipelineListModalProps) {
  const projects = useDashboardStore((s) => s.projects);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [selectedPipeline, setSelectedPipeline] = useState<Pipeline | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  const filteredPipelines = searchTerm
    ? pipelines.filter(p =>
        p.ref.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.sha.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.id.toString().includes(searchTerm)
      )
    : pipelines;

  // Loaded once when the modal opens.
  useEffect(() => {
    let ignore = false;

    const loadPipelines = async () => {
      try {
        const api = await getGitLabAPIAsync();

        const pipelinePromises = projects.map(project =>
          api.getPipelines(project.id, 1, 20).catch(() => [])
        );

        const allPipelines = await Promise.all(pipelinePromises);
        let result = allPipelines.flat();

        // Filter by status if provided
        if (status) {
          result = result.filter(p => p.status === status);
        }

        // Sort by updated_at
        result.sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

        if (!ignore) setPipelines(result);
      } catch (error) {
        console.error('Failed to load pipelines:', error);
      } finally {
        if (!ignore) setLoading(false);
      }
    };

    loadPipelines();
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePipelineClick = (pipeline: Pipeline) => {
    setSelectedPipeline(pipeline);
    setSelectedProjectId(pipeline.project_id);
  };

  // Keep the list in step with a retry or cancel done in the details modal.
  const handlePipelineChange = useCallback((updated: Pipeline) => {
    setPipelines((list) => list.map((p) => (p.id === updated.id ? updated : p)));
  }, []);

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50" onClick={onClose} />
      <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="pointer-events-auto flex max-h-[90vh] w-full max-w-7xl flex-col overflow-hidden rounded-lg border border-gl-border bg-gl-raised shadow-lg"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-gl-border px-6 py-4">
            <div>
              <h2 className="text-lg font-semibold text-gl-text">{title}</h2>
              <p className="tabular mt-0.5 text-sm text-gl-text-subtle">
                {loading ? 'Loading...' : `${filteredPipelines.length} pipelines`}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              title="Close"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Search */}
          <div className="border-b border-gl-border bg-gl-subtle px-6 py-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gl-text-muted" />
              <input
                type="text"
                placeholder="Search by ID, branch, or commit..."
                aria-label="Search pipelines"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-8 w-full rounded-md border border-gl-border-strong bg-gl-raised pl-8 pr-3 text-sm text-gl-text placeholder-gl-text-muted focus:border-gl-focus focus:outline-none focus:ring-2 focus:ring-gl-focus/30"
              />
            </div>
          </div>

          {/* Pipelines */}
          <div className="flex-1 overflow-y-auto p-6">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-gl-text-subtle">
                <Loader2 className="h-4 w-4 animate-spin" />
                <p>Loading pipelines...</p>
              </div>
            ) : filteredPipelines.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-sm text-gl-text-subtle">No pipelines found</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
                {filteredPipelines.map((pipeline, index) => {
                  const project = projects.find(p => p.id === pipeline.project_id);
                  return (
                    <PipelineCard
                      key={pipeline.id}
                      pipeline={pipeline}
                      projectName={project?.name}
                      onClick={() => handlePipelineClick(pipeline)}
                      index={index}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {selectedPipeline && selectedProjectId && (
        <Suspense fallback={null}>
          <PipelineDetailsModal
            pipeline={selectedPipeline}
            projectId={selectedProjectId}
            onPipelineChange={handlePipelineChange}
            onClose={() => {
              setSelectedPipeline(null);
              setSelectedProjectId(null);
            }}
          />
        </Suspense>
      )}
    </>
  );
}
