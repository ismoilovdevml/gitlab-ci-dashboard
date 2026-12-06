'use client';

import { useEffect, useState, useMemo } from 'react';
import { Download, Trash2, Clock, HardDrive, FileArchive, ChevronDown, ChevronRight, File, ExternalLink } from 'lucide-react';
import { getGitLabAPIAsync, JobArtifact } from '@/lib/gitlab-api';
import { formatRelativeTime, formatBytes } from '@/lib/utils';
import { useNotifications } from '@/hooks/useNotifications';
import { StatusIcon } from './ui/StatusBadge';
import DeleteConfirmDialog from './DeleteConfirmDialog';

interface CommitInfo {
  short_id?: string;
  title?: string;
  author_name?: string;
}

interface GroupedArtifact {
  jobName: string;
  jobId: number;
  projectName: string;
  projectId: number;
  status: string;
  ref: string;
  createdAt: string;
  /** The job page on the configured GitLab instance, as GitLab reported it. */
  webUrl: string | null;
  commit: CommitInfo | null;
  artifacts: {
    filename: string;
    size: number;
  }[];
  totalSize: number;
}

export default function ArtifactsTab() {
  const { notifySuccess, notifyError } = useNotifications();
  const [artifacts, setArtifacts] = useState<JobArtifact[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingIds, setDeletingIds] = useState<Set<number>>(new Set());
  const [downloadingIds, setDownloadingIds] = useState<Set<number>>(new Set());
  const [expandedJobs, setExpandedJobs] = useState<Set<number>>(new Set());
  const [deleteDialog, setDeleteDialog] = useState<{ isOpen: boolean; group: GroupedArtifact | null }>({
    isOpen: false,
    group: null,
  });

  useEffect(() => {
    let ignore = false;
    const loadArtifacts = async () => {
      try {
        const api = await getGitLabAPIAsync();
        const artifactsList = await api.getAllArtifacts();
        if (!ignore) setArtifacts(artifactsList);
      } catch (error) {
        console.error('Failed to load artifacts:', error);
        if (!ignore) notifyError('Load Failed', 'Failed to load artifacts');
      } finally {
        if (!ignore) setLoading(false);
      }
    };
    loadArtifacts();
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Group artifacts by job
  const groupedArtifacts = useMemo(() => {
    const groups = new Map<number, GroupedArtifact>();

    artifacts.forEach(artifact => {
      if (!groups.has(artifact.id)) {
        const artifactFiles = artifact.artifacts_file ? [{
          filename: artifact.artifacts_file.filename || 'artifacts.zip',
          size: artifact.artifacts_file.size || 0
        }] : [];

        // Use pipeline.project_id as fallback if project.id is not available
        const projectId = artifact.project?.id || artifact.pipeline?.project_id || 0;
        const projectName = artifact.project?.name_with_namespace || 'Unknown Project';

        groups.set(artifact.id, {
          jobName: artifact.name,
          jobId: artifact.id,
          projectName: projectName,
          projectId: projectId,
          status: artifact.status,
          ref: artifact.ref,
          createdAt: artifact.created_at,
          webUrl: artifact.web_url || null,
          commit: artifact.commit,
          artifacts: artifactFiles,
          totalSize: artifactFiles.reduce((sum, f) => sum + f.size, 0)
        });
      }
    });

    return Array.from(groups.values()).sort((a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [artifacts]);

  const toggleExpand = (jobId: number) => {
    setExpandedJobs(prev => {
      const next = new Set(prev);
      if (next.has(jobId)) {
        next.delete(jobId);
      } else {
        next.add(jobId);
      }
      return next;
    });
  };

  const handleDownload = async (group: GroupedArtifact) => {
    if (downloadingIds.has(group.jobId)) return;

    setDownloadingIds(prev => new Set(prev).add(group.jobId));

    try {
      // The download route reads the GitLab credentials server-side.
      const filename = group.artifacts[0]?.filename || `artifacts-${group.jobId}.zip`;
      const response = await fetch(
        `/api/artifacts/download?projectId=${group.projectId}&jobId=${group.jobId}&filename=${encodeURIComponent(filename)}`,
        { method: 'GET', credentials: 'same-origin' }
      );

      if (!response.ok) {
        const error = await response.json().catch(() => ({ error: 'Failed to download' }));
        throw new Error(error.error || 'Failed to download artifact');
      }

      // Download the file
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      notifySuccess('Download Started', `Downloading artifacts from ${group.jobName}`);
    } catch (error) {
      console.error('Failed to download artifact:', error);
      const err = error as { message?: string };
      const errorMsg = err?.message || 'Failed to download artifact';
      notifyError('Download Failed', errorMsg);
    } finally {
      setDownloadingIds(prev => {
        const next = new Set(prev);
        next.delete(group.jobId);
        return next;
      });
    }
  };

  const handleDeleteClick = (group: GroupedArtifact) => {
    setDeleteDialog({ isOpen: true, group });
  };

  const handleDeleteConfirm = async () => {
    const group = deleteDialog.group;
    if (!group || deletingIds.has(group.jobId)) return;

    setDeletingIds(prev => new Set(prev).add(group.jobId));

    try {
      const api = await getGitLabAPIAsync();
      await api.deleteArtifacts(group.projectId, group.jobId);
      setArtifacts((prev) => prev.filter((a) => a.id !== group.jobId));
      notifySuccess('Deleted', `Artifacts from ${group.jobName} deleted`);
      setDeleteDialog({ isOpen: false, group: null });
    } catch (error) {
      console.error('Failed to delete artifact:', error);
      const err = error as { response?: { data?: { message?: string } }; message?: string };
      const errorMsg = err?.response?.data?.message || err?.message || 'Failed to delete artifact';
      notifyError('Delete Failed', errorMsg);
    } finally {
      setDeletingIds(prev => {
        const next = new Set(prev);
        next.delete(group.jobId);
        return next;
      });
    }
  };

  const handleDeleteCancel = () => {
    if (!deletingIds.has(deleteDialog.group?.jobId || 0)) {
      setDeleteDialog({ isOpen: false, group: null });
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-gl-border border-t-gl-blue" />
          <div className="text-gl-text-subtle">Loading artifacts...</div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gl-text">Artifacts</h1>
        <p className="mt-1 text-gl-text-subtle">
          <span className="tabular">{groupedArtifacts.length}</span> job{groupedArtifacts.length !== 1 ? 's' : ''} with
          artifacts
        </p>
      </div>

      {groupedArtifacts.length === 0 ? (
        <div className="rounded-lg border border-gl-border bg-gl-card p-12 text-center">
          <FileArchive className="mx-auto mb-3 h-10 w-10 text-gl-text-muted" aria-hidden />
          <h3 className="mb-1 font-semibold text-gl-text">No Artifacts Found</h3>
          <p className="text-gl-text-subtle">No job artifacts available across your projects</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gl-border bg-gl-card">
          {/* Keeps the columns readable on narrow screens; the card scrolls instead. */}
          <div className="min-w-[880px]">
            <div className="grid grid-cols-12 gap-4 border-b border-gl-border bg-gl-subtle px-4 py-2 text-xs font-semibold text-gl-text-subtle">
              <div className="col-span-1"></div>
              <div className="col-span-4">Job</div>
              <div className="col-span-2 text-right">Size</div>
              <div className="col-span-2 text-right">Created</div>
              <div className="col-span-3 text-right">Actions</div>
            </div>

            <div className="divide-y divide-gl-border">
              {groupedArtifacts.map((group) => {
                const isExpanded = expandedJobs.has(group.jobId);
                const isDownloading = downloadingIds.has(group.jobId);
                const isDeleting = deletingIds.has(group.jobId);

                return (
                  <div key={group.jobId}>
                    <div className="grid grid-cols-12 items-center gap-4 px-4 py-3 hover:bg-gl-hover">
                      <div className="col-span-1 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleExpand(group.jobId)}
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? 'Collapse files' : 'Expand files'}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover"
                        >
                          {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                        <span className="tabular text-xs text-gl-text-subtle">
                          {group.artifacts.length} file{group.artifacts.length !== 1 ? 's' : ''}
                        </span>
                      </div>

                      <div className="col-span-4">
                        <div className="flex items-start gap-2">
                          <span className="mt-0.5" title={group.status}>
                            <StatusIcon status={group.status} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-semibold text-gl-text">{group.jobName}</span>
                              <span className="tabular font-mono text-xs text-gl-text-subtle">#{group.jobId}</span>
                            </div>
                            <div className="truncate text-xs text-gl-text-subtle">{group.projectName}</div>
                            <div className="mt-0.5 truncate font-mono text-xs text-gl-text-subtle">{group.ref}</div>
                          </div>
                        </div>
                      </div>

                      <div className="col-span-2 flex items-center justify-end gap-1 text-gl-text">
                        <HardDrive className="h-3.5 w-3.5 text-gl-text-subtle" aria-hidden />
                        <span className="tabular text-sm">{formatBytes(group.totalSize)}</span>
                      </div>

                      <div className="col-span-2 flex items-center justify-end gap-1 text-gl-text-subtle">
                        <Clock className="h-3.5 w-3.5" aria-hidden />
                        <span className="tabular text-sm">{formatRelativeTime(group.createdAt)}</span>
                      </div>

                      <div className="col-span-3 flex items-center justify-end gap-2">
                        {group.webUrl && (
                          <a
                            href={group.webUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text"
                            title="Open in GitLab"
                            aria-label="Open in GitLab"
                          >
                            <ExternalLink className="h-4 w-4" aria-hidden />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDownload(group)}
                          disabled={isDownloading || isDeleting}
                          className="inline-flex h-8 items-center gap-2 rounded-md border border-gl-border-strong bg-gl-raised px-3 text-sm text-gl-text hover:bg-gl-hover disabled:cursor-not-allowed disabled:opacity-50"
                          title="Download artifacts"
                        >
                          <Download className="h-4 w-4" aria-hidden />
                          {isDownloading ? 'Downloading...' : 'Download'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteClick(group)}
                          disabled={isDeleting || isDownloading}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-gl-border-strong bg-gl-raised text-gl-danger hover:bg-gl-danger-bg disabled:cursor-not-allowed disabled:opacity-50"
                          title="Delete artifacts"
                          aria-label="Delete artifacts"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-gl-border bg-gl-subtle px-4 py-3">
                        <div className="ml-8 space-y-2">
                          <ul className="divide-y divide-gl-border rounded-lg border border-gl-border bg-gl-card">
                            {group.artifacts.map((artifact, idx) => (
                              <li key={idx} className="flex items-center gap-3 px-3 py-2">
                                <File className="h-4 w-4 text-gl-text-subtle" aria-hidden />
                                <span className="flex-1 font-mono text-sm text-gl-text">{artifact.filename}</span>
                                <span className="tabular text-xs text-gl-text-subtle">{formatBytes(artifact.size)}</span>
                              </li>
                            ))}
                          </ul>

                          {group.commit && (
                            <div className="rounded-lg border border-gl-border bg-gl-card px-3 py-2 text-xs text-gl-text-subtle">
                              <span className="font-mono text-gl-link">{group.commit.short_id}</span> {group.commit.title}
                              {group.commit.author_name && <div className="mt-1">by {group.commit.author_name}</div>}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      <DeleteConfirmDialog
        isOpen={deleteDialog.isOpen}
        onClose={handleDeleteCancel}
        onConfirm={handleDeleteConfirm}
        title="Delete Artifacts"
        description="This action cannot be undone. This will permanently delete all artifacts from this job."
        jobName={deleteDialog.group?.jobName || ''}
        isDeleting={deletingIds.has(deleteDialog.group?.jobId || 0)}
      />
    </div>
  );
}
