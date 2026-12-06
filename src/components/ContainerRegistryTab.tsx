'use client';

import { useEffect, useRef, useState } from 'react';
import { Trash2, Package, Clock, HardDrive, Tag, ChevronDown, ChevronRight, Copy, Check, Terminal, ExternalLink } from 'lucide-react';
import { useNotifications } from '@/hooks/useNotifications';
import { getGitLabAPIAsync, ContainerRepository, ContainerTag, Project } from '@/lib/gitlab-api';
import { formatRelativeTime, formatBytes } from '@/lib/utils';
import ConfirmDialog from './ConfirmDialog';

/** Pull reference for a tag: GitLab's own `location`, else `<repo location>:<tag>`. */
function tagPullRef(repo: ContainerRepository, tag: ContainerTag): string {
  return tag.location || `${repo.location}:${tag.name}`;
}

/** Copy text, falling back to a hidden textarea where the async clipboard API is missing or refused. */
async function writeClipboard(text: string): Promise<void> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
    await navigator.clipboard.writeText(text);
    return;
  } catch (error) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    let copied = false;
    try {
      copied = typeof document.execCommand === 'function' && document.execCommand('copy');
    } finally {
      document.body.removeChild(textarea);
    }
    if (!copied) throw error;
  }
}

const iconButton =
  'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text disabled:opacity-50';
const dangerIconButton =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-gl-border-strong bg-gl-raised text-gl-danger hover:bg-gl-danger-bg disabled:opacity-50';

interface ConfirmState {
  isOpen: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
}

export default function ContainerRegistryTab() {
  const { notifyError, notifySuccess } = useNotifications();
  const [repositories, setRepositories] = useState<ContainerRepository[]>([]);
  // project id -> project web URL, for links to the registry page on the right GitLab instance.
  const [projectUrls, setProjectUrls] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [expandedRepos, setExpandedRepos] = useState<Set<number>>(new Set());
  const [loadingTags, setLoadingTags] = useState<Set<number>>(new Set());
  const [deletingRepoIds, setDeletingRepoIds] = useState<Set<number>>(new Set());
  const [deletingTags, setDeletingTags] = useState<Set<string>>(new Set());
  const [copiedCommand, setCopiedCommand] = useState<string | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmState>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const closeConfirm = () => setConfirmDialog((prev) => ({ ...prev, isOpen: false }));

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    []
  );

  const copyToClipboard = async (text: string, type: string) => {
    try {
      await writeClipboard(text);
    } catch (error) {
      console.error('Failed to copy to clipboard:', error);
      notifyError('Copy Failed', `Could not copy to the clipboard. Copy it manually: ${text}`);
      return;
    }
    setCopiedCommand(text);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopiedCommand(null), 2000);
    notifySuccess('Copied!', `${type} command copied to clipboard`);
  };

  // Loaded once on mount, while `loading` is still in its initial true state.
  useEffect(() => {
    let ignore = false;
    const loadRepositories = async () => {
      try {
        const api = await getGitLabAPIAsync();
        // Same (cached) project page the registry listing is built from.
        const projectsRequest = Promise.resolve()
          .then(() => api.getProjects(1, 20))
          .catch((): Project[] => []);
        const [reposList, projects] = await Promise.all([api.getAllContainerRepositories(), projectsRequest]);
        if (ignore) return;
        setRepositories(reposList);
        setProjectUrls(Object.fromEntries((projects ?? []).filter((p) => p.web_url).map((p) => [p.id, p.web_url])));
      } catch (error) {
        console.error('Failed to load container repositories:', error);
      } finally {
        if (!ignore) setLoading(false);
      }
    };
    loadRepositories();
    return () => {
      ignore = true;
    };
  }, []);

  const toggleRepository = async (repo: ContainerRepository) => {
    if (expandedRepos.has(repo.id)) {
      setExpandedRepos((prev) => {
        const next = new Set(prev);
        next.delete(repo.id);
        return next;
      });
      return;
    }

    setExpandedRepos((prev) => new Set(prev).add(repo.id));
    if (repo.tags && repo.tags.length > 0) return;

    setLoadingTags((prev) => new Set(prev).add(repo.id));
    try {
      const api = await getGitLabAPIAsync();
      const tags = await api.getContainerTags(repo.project_id, repo.id);
      // Functional update: several repositories may be loading tags at once.
      setRepositories((prev) => prev.map((r) => (r.id === repo.id ? { ...r, tags } : r)));
    } catch (error) {
      console.error('Failed to load tags:', error);
      notifyError('Load Failed', `Failed to load tags for "${repo.name}"`);
    } finally {
      setLoadingTags((prev) => {
        const next = new Set(prev);
        next.delete(repo.id);
        return next;
      });
    }
  };

  const confirmDeleteRepository = async (repo: ContainerRepository) => {
    closeConfirm();
    setDeletingRepoIds((prev) => new Set(prev).add(repo.id));

    try {
      const api = await getGitLabAPIAsync();
      await api.deleteContainerRepository(repo.project_id, repo.id);
      setRepositories((prev) => prev.filter((r) => r.id !== repo.id));
      notifySuccess('Repository Deleted', `Successfully deleted repository "${repo.name}"`);
    } catch (error) {
      console.error('Failed to delete repository:', error);
      notifyError('Delete Failed', `Failed to delete repository "${repo.name}"`);
    } finally {
      setDeletingRepoIds((prev) => {
        const next = new Set(prev);
        next.delete(repo.id);
        return next;
      });
    }
  };

  const handleDeleteRepository = (repo: ContainerRepository) => {
    if (deletingRepoIds.has(repo.id)) return;
    setConfirmDialog({
      isOpen: true,
      title: 'Delete Repository',
      message: `Are you sure you want to delete repository "${repo.name}"? This action cannot be undone.`,
      onConfirm: () => confirmDeleteRepository(repo),
    });
  };

  const confirmDeleteTag = async (repo: ContainerRepository, tag: ContainerTag) => {
    const tagKey = `${repo.id}-${tag.name}`;
    closeConfirm();
    setDeletingTags((prev) => new Set(prev).add(tagKey));

    try {
      const api = await getGitLabAPIAsync();
      await api.deleteContainerTag(repo.project_id, repo.id, tag.name);
      setRepositories((prev) =>
        prev.map((r) =>
          r.id === repo.id
            ? { ...r, tags: r.tags?.filter((t) => t.name !== tag.name), tags_count: Math.max(0, r.tags_count - 1) }
            : r
        )
      );
      notifySuccess('Tag Deleted', `Successfully deleted tag "${tag.name}"`);
    } catch (error) {
      console.error('Failed to delete tag:', error);
      notifyError('Delete Failed', `Failed to delete tag "${tag.name}"`);
    } finally {
      setDeletingTags((prev) => {
        const next = new Set(prev);
        next.delete(tagKey);
        return next;
      });
    }
  };

  const handleDeleteTag = (repo: ContainerRepository, tag: ContainerTag) => {
    if (deletingTags.has(`${repo.id}-${tag.name}`)) return;
    setConfirmDialog({
      isOpen: true,
      title: 'Delete Tag',
      message: `Are you sure you want to delete tag "${tag.name}"? This action cannot be undone.`,
      onConfirm: () => confirmDeleteTag(repo, tag),
    });
  };

  const renderCommand = (command: string, type: string) => (
    <div className="flex items-center gap-2 rounded-md border border-gl-border bg-gl-subtle px-2 py-1 font-mono text-xs">
      <Terminal className="h-3.5 w-3.5 shrink-0 text-gl-text-subtle" aria-hidden />
      <span className="flex-1 truncate text-gl-text">{command}</span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          copyToClipboard(command, type);
        }}
        className={iconButton}
        title="Copy pull command"
        aria-label="Copy pull command"
      >
        {copiedCommand === command ? (
          <Check className="h-3.5 w-3.5 text-gl-success" aria-hidden />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden />
        )}
      </button>
    </div>
  );

  if (loading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="text-gl-text-subtle">Loading container registries...</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gl-text">Container Registry</h1>
        <p className="mt-1 text-gl-text-subtle">Docker container images from all projects</p>
      </div>

      {repositories.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <div className="flex items-center gap-3 rounded-lg border border-gl-border bg-gl-card p-4">
            <Package className="h-5 w-5 text-gl-text-subtle" aria-hidden />
            <div>
              <p className="text-sm text-gl-text-subtle">Repositories</p>
              <p className="tabular text-2xl font-semibold text-gl-text">{repositories.length}</p>
            </div>
          </div>
        </div>
      )}

      {repositories.length === 0 ? (
        <div className="rounded-lg border border-gl-border bg-gl-card p-12 text-center">
          <Package className="mx-auto mb-3 h-10 w-10 text-gl-text-muted" aria-hidden />
          <h3 className="mb-1 font-semibold text-gl-text">No Container Registries Found</h3>
          <p className="text-gl-text-subtle">No container images available across your projects</p>
        </div>
      ) : (
        <ul className="divide-y divide-gl-border overflow-hidden rounded-lg border border-gl-border bg-gl-card">
          {repositories.map((repo) => {
            const expanded = expandedRepos.has(repo.id);
            const projectUrl = projectUrls[repo.project_id];
            return (
              <li key={repo.id} data-testid={`repository-${repo.id}`}>
                <div className="flex items-start justify-between gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleRepository(repo)}
                        aria-expanded={expanded}
                        aria-label={expanded ? `Collapse ${repo.name}` : `Expand ${repo.name}`}
                        className={iconButton}
                      >
                        {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                      <Package className="h-4 w-4 text-gl-text-subtle" aria-hidden />
                      <h3 className="truncate font-semibold text-gl-text">{repo.name}</h3>
                      <span
                        className="tabular rounded-full border border-gl-border bg-gl-neutral-bg px-2 text-xs text-gl-text-subtle"
                        title="Tags"
                      >
                        {repo.tags_count}
                      </span>
                    </div>
                    <div className="ml-9 mt-1 flex flex-wrap items-center gap-x-3 text-xs text-gl-text-subtle">
                      <span className="font-mono">{repo.path}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" aria-hidden />
                        <span className="tabular">{formatRelativeTime(repo.created_at)}</span>
                      </span>
                    </div>
                    <div className="ml-9 mt-2">{renderCommand(`docker pull ${repo.location}`, 'Pull')}</div>
                  </div>

                  <div className="flex items-center gap-2">
                    {projectUrl && (
                      <a
                        href={`${projectUrl}/container_registry/${repo.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text"
                        title="View in GitLab"
                        aria-label="View in GitLab"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <ExternalLink className="h-4 w-4" aria-hidden />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteRepository(repo)}
                      disabled={deletingRepoIds.has(repo.id)}
                      className={dangerIconButton}
                      title="Delete repository"
                      aria-label="Delete repository"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="border-t border-gl-border bg-gl-subtle">
                    {loadingTags.has(repo.id) ? (
                      <div className="p-4 text-center text-xs text-gl-text-subtle">Loading tags...</div>
                    ) : repo.tags && repo.tags.length > 0 ? (
                      <ul className="divide-y divide-gl-border">
                        {repo.tags.map((tag) => (
                          <li key={tag.name} className="px-4 py-3 pl-13">
                            <div className="mb-2 flex items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <Tag className="h-3.5 w-3.5 text-gl-text-subtle" aria-hidden />
                                  <span className="truncate font-mono text-sm text-gl-text">{tag.name}</span>
                                </div>
                                <div className="ml-5 mt-0.5 flex items-center gap-3 text-xs text-gl-text-subtle">
                                  <span className="inline-flex items-center gap-1">
                                    <HardDrive className="h-3 w-3" aria-hidden />
                                    <span className="tabular">{formatBytes(tag.total_size)}</span>
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="h-3 w-3" aria-hidden />
                                    <span className="tabular">{formatRelativeTime(tag.created_at)}</span>
                                  </span>
                                  <span className="font-mono text-gl-text-muted">{tag.short_revision}</span>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleDeleteTag(repo, tag)}
                                disabled={deletingTags.has(`${repo.id}-${tag.name}`)}
                                className={dangerIconButton}
                                title="Delete tag"
                                aria-label={`Delete tag ${tag.name}`}
                              >
                                <Trash2 className="h-4 w-4" aria-hidden />
                              </button>
                            </div>
                            <div className="ml-5">{renderCommand(`docker pull ${tagPullRef(repo, tag)}`, 'Tag pull')}</div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="p-4 text-center text-xs text-gl-text-subtle">No tags found</div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        isOpen={confirmDialog.isOpen}
        title={confirmDialog.title}
        message={confirmDialog.message}
        onConfirm={confirmDialog.onConfirm}
        onCancel={closeConfirm}
        type="danger"
      />
    </div>
  );
}
