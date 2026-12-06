'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Star, GitFork, Lock, Globe, Eye, Search, FolderGit2, GitBranch, Tag, GitCommit } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboard-store';
import { getGitLabAPIAsync } from '@/lib/gitlab-api';
import type { Project, ProjectRefCounts } from '@/lib/gitlab-api';
import { createTaskQueue, getStarredProjectIds, isNotModifiedError } from '@/lib/gitlab-extra';
import { useTheme } from '@/hooks/useTheme';
import { cn } from '@/lib/utils';
import ProjectDetailsModal from './ProjectDetailsModal';

/** Branch/tag counts cost two requests per project, so only visible rows load them, a few at a time. */
const REF_COUNT_CONCURRENCY = 6;

type VisibilityFilter = 'all' | Project['visibility'];

/** `undefined` while loading, `null` when GitLab did not report the count. */
function formatCount(value: number | null | undefined): string {
  if (value === undefined) return '…';
  if (value === null) return '—';
  return value.toLocaleString();
}

const VISIBILITY: Record<Project['visibility'], { icon: typeof Lock; label: string }> = {
  private: { icon: Lock, label: 'Private' },
  internal: { icon: Eye, label: 'Internal' },
  public: { icon: Globe, label: 'Public' },
};

/** Calls `onVisible` once, the first time the element scrolls near the viewport. */
function useOnFirstVisible(onVisible: () => void) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      onVisible();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          onVisible();
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [onVisible]);
  return ref;
}

interface ProjectRowProps {
  project: Project;
  starred: boolean;
  starring: boolean;
  refCounts: ProjectRefCounts | undefined;
  onOpen: (project: Project) => void;
  onToggleStar: (project: Project) => void;
  onVisible: (projectId: number) => void;
}

function ProjectRow({ project, starred, starring, refCounts, onOpen, onToggleStar, onVisible }: ProjectRowProps) {
  const handleVisible = useCallback(() => onVisible(project.id), [onVisible, project.id]);
  const ref = useOnFirstVisible(handleVisible);
  const visibility = VISIBILITY[project.visibility];
  const VisibilityIcon = visibility?.icon;

  return (
    <li
      ref={ref}
      data-testid={`project-row-${project.id}`}
      className="flex flex-col gap-3 px-4 py-3 hover:bg-gl-hover cursor-pointer md:flex-row md:items-center"
      onClick={() => onOpen(project)}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <ProjectAvatar project={project} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate font-semibold text-gl-text">{project.name}</h3>
            {VisibilityIcon && (
              <span title={visibility.label} aria-label={visibility.label} className="shrink-0 text-gl-text-subtle">
                <VisibilityIcon className="h-3.5 w-3.5" aria-hidden />
              </span>
            )}
          </div>
          <p className="truncate text-sm text-gl-text-subtle">
            {project.namespace.name}
            <span className="mx-1.5 text-gl-text-muted">/</span>
            <span className="font-mono text-xs">{project.path_with_namespace}</span>
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gl-text-subtle md:justify-end">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleStar(project);
          }}
          disabled={starring}
          aria-pressed={starred}
          aria-label={starred ? `Unstar ${project.name}` : `Star ${project.name}`}
          title={starred ? 'Unstar' : 'Star'}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-gl-border-strong bg-gl-raised px-2 hover:bg-gl-hover disabled:opacity-50"
        >
          <Star className={cn('h-3.5 w-3.5', starred ? 'fill-gl-warning text-gl-warning' : 'text-gl-text-subtle')} aria-hidden />
          <span className="tabular font-semibold text-gl-text">{project.star_count.toLocaleString()}</span>
        </button>

        <span className="inline-flex items-center gap-1.5" title="Forks">
          <GitFork className="h-3.5 w-3.5" aria-hidden />
          <span className="tabular text-gl-text">{project.forks_count.toLocaleString()}</span>
        </span>

        <span className="inline-flex items-center gap-1.5" data-testid="count-commits">
          <GitCommit className="h-3.5 w-3.5" aria-hidden />
          <span className="text-xs">Commits</span>
          <span className="tabular font-semibold text-gl-text">
            {formatCount(project.statistics ? project.statistics.commit_count : null)}
          </span>
        </span>

        <span className="inline-flex items-center gap-1.5" data-testid="count-branches">
          <GitBranch className="h-3.5 w-3.5" aria-hidden />
          <span className="text-xs">Branches</span>
          <span className="tabular font-semibold text-gl-text">{formatCount(refCounts?.branches)}</span>
        </span>

        <span className="inline-flex items-center gap-1.5" data-testid="count-tags">
          <Tag className="h-3.5 w-3.5" aria-hidden />
          <span className="text-xs">Tags</span>
          <span className="tabular font-semibold text-gl-text">{formatCount(refCounts?.tags)}</span>
        </span>

        <a
          href={project.web_url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          aria-label={`Open ${project.name} in GitLab`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text"
        >
          <ExternalLink className="h-4 w-4" aria-hidden />
        </a>
      </div>
    </li>
  );
}

function ProjectAvatar({ project }: { project: Project }) {
  const [failed, setFailed] = useState(false);
  if (project.avatar_url && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={project.avatar_url}
        alt=""
        className="h-8 w-8 shrink-0 rounded-md border border-gl-border object-cover"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div
      aria-hidden
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-gl-border bg-gl-subtle text-sm font-semibold text-gl-text-subtle"
    >
      {project.name.charAt(0).toUpperCase()}
    </div>
  );
}

export default function ProjectsTab() {
  const projects = useDashboardStore((s) => s.projects);
  const setProjects = useDashboardStore((s) => s.setProjects);
  const { input, inputFocus } = useTheme();
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [starringProjects, setStarringProjects] = useState<Set<number>>(new Set());
  // Projects the current user starred; `null` until known (or when it cannot be known).
  const [starredIds, setStarredIds] = useState<Set<number> | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState<VisibilityFilter>('all');
  const [refCounts, setRefCounts] = useState<Record<number, ProjectRefCounts>>({});
  const requestedRefCounts = useRef(new Set<number>());
  const [refCountQueue] = useState(() => createTaskQueue(REF_COUNT_CONCURRENCY));

  useEffect(() => {
    let ignore = false;
    (async () => {
      try {
        const api = await getGitLabAPIAsync();
        const projectsList = await api.getProjects(1, 50);
        if (!ignore) setProjects(projectsList);
      } catch (error) {
        console.error('Failed to load projects:', error);
      }
    })();
    getStarredProjectIds()
      .then((ids) => {
        if (!ignore) setStarredIds(ids);
      })
      .catch((error) => console.error('Failed to load starred projects:', error));
    return () => {
      ignore = true;
    };
  }, [setProjects]);

  // Drop queued ref-count requests when the tab unmounts.
  useEffect(() => () => refCountQueue.clear(), [refCountQueue]);

  const loadRefCounts = useCallback(
    (projectId: number) => {
      if (requestedRefCounts.current.has(projectId)) return;
      requestedRefCounts.current.add(projectId);
      refCountQueue.push(async () => {
        try {
          const api = await getGitLabAPIAsync();
          const counts = await api.getProjectRefCounts(projectId);
          setRefCounts((prev) => ({ ...prev, [projectId]: counts }));
        } catch (error) {
          // Allow a retry the next time the row becomes visible.
          requestedRefCounts.current.delete(projectId);
          console.error('Failed to load branch and tag counts:', error);
        }
      });
    },
    [refCountQueue]
  );

  const handleToggleStar = useCallback(
    async (project: Project) => {
      if (starringProjects.has(project.id)) return;
      const wasStarred = starredIds?.has(project.id) ?? false;

      const setStarred = (starred: boolean) =>
        setStarredIds((prev) => {
          const next = new Set(prev ?? []);
          if (starred) next.add(project.id);
          else next.delete(project.id);
          return next;
        });
      const patchProject = (patch: Partial<Project>) =>
        setProjects(
          useDashboardStore.getState().projects.map((p) => (p.id === project.id ? { ...p, ...patch } : p))
        );

      setStarringProjects((prev) => new Set(prev).add(project.id));
      // Optimistic: flip the star and the count straight away.
      setStarred(!wasStarred);
      patchProject({ star_count: Math.max(0, project.star_count + (wasStarred ? -1 : 1)) });

      try {
        const api = await getGitLabAPIAsync();
        const updated = wasStarred ? await api.unstarProject(project.id) : await api.starProject(project.id);
        // The star endpoints return the project without statistics; keep ours.
        patchProject({ star_count: updated.star_count });
      } catch (error) {
        if (isNotModifiedError(error)) {
          // GitLab already had the state we asked for: our view was stale.
          setStarred(!wasStarred);
          patchProject({ star_count: project.star_count });
        } else {
          console.error('Failed to toggle star:', error);
          setStarred(wasStarred);
          patchProject({ star_count: project.star_count });
        }
      } finally {
        setStarringProjects((prev) => {
          const next = new Set(prev);
          next.delete(project.id);
          return next;
        });
      }
    },
    [setProjects, starredIds, starringProjects]
  );

  const filteredProjects = useMemo(() => {
    const term = searchTerm.toLowerCase();
    return projects.filter((project) => {
      const matchesSearch =
        project.name.toLowerCase().includes(term) ||
        project.description?.toLowerCase().includes(term) ||
        project.namespace.name.toLowerCase().includes(term);
      const matchesVisibility = visibilityFilter === 'all' || project.visibility === visibilityFilter;
      return matchesSearch && matchesVisibility;
    });
  }, [projects, searchTerm, visibilityFilter]);

  const stats = useMemo(
    () => ({
      total: projects.length,
      private: projects.filter((p) => p.visibility === 'private').length,
      internal: projects.filter((p) => p.visibility === 'internal').length,
      public: projects.filter((p) => p.visibility === 'public').length,
    }),
    [projects]
  );

  const statCards: Array<{ key: VisibilityFilter; label: string; value: number; icon: typeof Lock }> = [
    { key: 'all', label: 'Total', value: stats.total, icon: FolderGit2 },
    { key: 'public', label: 'Public', value: stats.public, icon: Globe },
    { key: 'internal', label: 'Internal', value: stats.internal, icon: Eye },
    { key: 'private', label: 'Private', value: stats.private, icon: Lock },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gl-text">Projects</h1>
        <p className="mt-1 text-gl-text-subtle">All your GitLab projects</p>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {statCards.map(({ key, label, value, icon: Icon }) => (
          <button
            key={key}
            type="button"
            aria-pressed={visibilityFilter === key}
            onClick={() => {
              setVisibilityFilter(key);
              if (key === 'all') setSearchTerm('');
            }}
            className={cn(
              'flex items-center gap-3 rounded-lg border bg-gl-card p-4 text-left hover:border-gl-border-strong',
              visibilityFilter === key ? 'border-gl-focus' : 'border-gl-border'
            )}
          >
            <Icon className="h-5 w-5 text-gl-text-subtle" aria-hidden />
            <div>
              <p className="text-sm text-gl-text-subtle">{label}</p>
              <p className="tabular text-2xl font-semibold text-gl-text">{value}</p>
            </div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gl-text-muted" aria-hidden />
          <input
            type="text"
            placeholder="Search projects..."
            aria-label="Search projects"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className={`h-8 w-full rounded-md border pl-8 pr-3 text-sm ${input} ${inputFocus}`}
          />
        </div>

        <select
          value={visibilityFilter}
          aria-label="Visibility"
          onChange={(e) => setVisibilityFilter(e.target.value as VisibilityFilter)}
          className={`h-8 rounded-md border px-2 text-sm ${input} ${inputFocus}`}
        >
          <option value="all">All visibility</option>
          <option value="public">Public</option>
          <option value="private">Private</option>
          <option value="internal">Internal</option>
        </select>

        <span className="text-sm text-gl-text-subtle">
          Showing <span className="tabular font-semibold text-gl-text">{filteredProjects.length}</span> of{' '}
          <span className="tabular font-semibold text-gl-text">{projects.length}</span>
        </span>
      </div>

      {filteredProjects.length === 0 ? (
        <div className="rounded-lg border border-gl-border bg-gl-card px-4 py-12 text-center text-gl-text-subtle">
          {projects.length === 0 ? 'No projects found' : 'No projects match the current filters'}
        </div>
      ) : (
        <ul className="divide-y divide-gl-border overflow-hidden rounded-lg border border-gl-border bg-gl-card">
          {filteredProjects.map((project) => (
            <ProjectRow
              key={project.id}
              project={project}
              starred={starredIds?.has(project.id) ?? false}
              starring={starringProjects.has(project.id)}
              refCounts={refCounts[project.id]}
              onOpen={setSelectedProject}
              onToggleStar={handleToggleStar}
              onVisible={loadRefCounts}
            />
          ))}
        </ul>
      )}

      {selectedProject && (
        <ProjectDetailsModal project={selectedProject} onClose={() => setSelectedProject(null)} />
      )}
    </div>
  );
}
