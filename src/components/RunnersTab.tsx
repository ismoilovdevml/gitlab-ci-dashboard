'use client';

import { useEffect, useState, useMemo } from 'react';
import { Server, Circle, Search, Activity, CheckCircle, XCircle, Pause, Share2, Clock, Cpu, RefreshCw } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboard-store';
import { getGitLabAPIAsync, Runner } from '@/lib/gitlab-api';
import { formatRelativeTime, cn } from '@/lib/utils';
import { useTheme } from '@/hooks/useTheme';
import RunnerDetailsModal from '@/components/RunnerDetailsModal';
import { getRunnerStatusClasses } from './runnerStatus';

async function fetchRunners(force = false): Promise<Runner[]> {
  const api = await getGitLabAPIAsync();
  return api.getRunners(1, 100, { force });
}

function runnersErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Failed to load runners';
}

export default function RunnersTab() {
  const runners = useDashboardStore((s) => s.runners);
  const setRunners = useDashboardStore((s) => s.setRunners);
  const { input, inputFocus, btnSecondary } = useTheme();
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [sharingFilter, setSharingFilter] = useState<'all' | 'shared' | 'dedicated'>('all');
  const [selectedRunner, setSelectedRunner] = useState<Runner | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleRunnerClick = (runner: Runner) => {
    setSelectedRunner(runner);
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setSelectedRunner(null);
  };

  const loadRunners = async () => {
    try {
      setIsLoading(true);
      setError(null);
      setRunners(await fetchRunners(true));
    } catch (error) {
      console.error('Failed to load runners:', error);
      setError(runnersErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  };

  // Initial load; isLoading starts as true so no synchronous state update is needed here.
  useEffect(() => {
    let ignore = false;
    fetchRunners()
      .then((list) => {
        if (!ignore) setRunners(list);
      })
      .catch((error) => {
        console.error('Failed to load runners:', error);
        if (!ignore) setError(runnersErrorMessage(error));
      })
      .finally(() => {
        if (!ignore) setIsLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [setRunners]);

  // Filter runners
  const filteredRunners = useMemo(() => {
    return runners.filter(runner => {
      const matchesSearch =
        (runner.description || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (runner.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        runner.id.toString().includes(searchTerm);

      const matchesStatus = statusFilter === 'all' || runner.status === statusFilter;
      const matchesType = typeFilter === 'all' || runner.runner_type === typeFilter;
      const matchesSharing = sharingFilter === 'all' ||
        (sharingFilter === 'shared' && runner.is_shared) ||
        (sharingFilter === 'dedicated' && !runner.is_shared);

      return matchesSearch && matchesStatus && matchesType && matchesSharing;
    });
  }, [runners, searchTerm, statusFilter, typeFilter, sharingFilter]);

  // Calculate statistics
  const stats = useMemo(() => {
    const online = runners.filter(r => r.status === 'online').length;
    const offline = runners.filter(r => r.status === 'offline').length;
    const paused = runners.filter(r => r.status === 'paused').length;
    const shared = runners.filter(r => r.is_shared).length;

    return {
      total: runners.length,
      online,
      offline,
      paused,
      shared,
      dedicated: runners.length - shared,
    };
  }, [runners]);

  type StatKey = 'all' | 'online' | 'offline' | 'paused' | 'shared' | 'dedicated';
  const statCards: Array<{ key: StatKey; label: string; value: number; icon: typeof Server; tone: string; onClick: () => void; active: boolean }> = [
    {
      key: 'all', label: 'Total', value: stats.total, icon: Server, tone: 'text-gl-text-subtle',
      active: statusFilter === 'all' && typeFilter === 'all' && sharingFilter === 'all',
      onClick: () => { setStatusFilter('all'); setTypeFilter('all'); setSharingFilter('all'); },
    },
    {
      key: 'online', label: 'Online', value: stats.online, icon: CheckCircle, tone: 'text-gl-success',
      active: statusFilter === 'online',
      onClick: () => { setStatusFilter('online'); setSharingFilter('all'); },
    },
    {
      key: 'offline', label: 'Offline', value: stats.offline, icon: XCircle, tone: 'text-gl-neutral',
      active: statusFilter === 'offline',
      onClick: () => { setStatusFilter('offline'); setSharingFilter('all'); },
    },
    {
      key: 'paused', label: 'Paused', value: stats.paused, icon: Pause, tone: 'text-gl-warning',
      active: statusFilter === 'paused',
      onClick: () => { setStatusFilter('paused'); setSharingFilter('all'); },
    },
    {
      key: 'shared', label: 'Shared', value: stats.shared, icon: Share2, tone: 'text-gl-text-subtle',
      active: sharingFilter === 'shared',
      onClick: () => { setSharingFilter(sharingFilter === 'shared' ? 'all' : 'shared'); setStatusFilter('all'); },
    },
    {
      key: 'dedicated', label: 'Dedicated', value: stats.dedicated, icon: Activity, tone: 'text-gl-text-subtle',
      active: sharingFilter === 'dedicated',
      onClick: () => { setSharingFilter(sharingFilter === 'dedicated' ? 'all' : 'dedicated'); setStatusFilter('all'); },
    },
  ];

  const clearFilters = () => {
    setSearchTerm('');
    setStatusFilter('all');
    setTypeFilter('all');
    setSharingFilter('all');
  };

  const buttonClass = `inline-flex h-8 items-center gap-2 rounded-md px-3 text-sm font-medium ${btnSecondary} ${inputFocus}`;
  const fieldClass = `h-8 rounded-md border text-sm ${input} ${inputFocus}`;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-gl-text">Runners</h1>
          <p className="mt-1 text-gl-text-subtle">Monitor and manage GitLab CI/CD runners</p>
        </div>
        <button type="button" onClick={loadRunners} disabled={isLoading} className={buttonClass}>
          <RefreshCw className={cn('h-4 w-4', isLoading && 'animate-spin')} aria-hidden />
          Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-gl-danger/30 bg-gl-danger-bg px-4 py-3 text-sm">
          <p className="font-semibold text-gl-text">Error loading runners:</p>
          <p className="mt-1 text-gl-text-subtle">{error}</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        {statCards.map(({ key, label, value, icon: Icon, tone, onClick, active }) => (
          <button
            key={key}
            type="button"
            onClick={onClick}
            aria-pressed={active}
            className={cn(
              'flex items-center gap-3 rounded-lg border bg-gl-card p-4 text-left hover:border-gl-border-strong',
              active && key !== 'all' ? 'border-gl-focus' : 'border-gl-border'
            )}
          >
            <Icon className={cn('h-5 w-5 shrink-0', tone)} aria-hidden />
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
            placeholder="Search runners..."
            aria-label="Search runners"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className={`${fieldClass} w-full pl-8 pr-3`}
          />
        </div>

        <select
          value={statusFilter}
          aria-label="Status"
          onChange={(e) => setStatusFilter(e.target.value)}
          className={`${fieldClass} px-2`}
        >
          <option value="all">All Status</option>
          <option value="online">Online</option>
          <option value="offline">Offline</option>
          <option value="paused">Paused</option>
        </select>

        <select
          value={typeFilter}
          aria-label="Runner type"
          onChange={(e) => setTypeFilter(e.target.value)}
          className={`${fieldClass} px-2`}
        >
          <option value="all">All Types</option>
          <option value="instance_type">Instance</option>
          <option value="group_type">Group</option>
          <option value="project_type">Project</option>
        </select>

        <span className="text-sm text-gl-text-subtle">
          Showing <span className="tabular font-semibold text-gl-text">{filteredRunners.length}</span> of{' '}
          <span className="tabular font-semibold text-gl-text">{runners.length}</span>
        </span>
      </div>

      {isLoading && runners.length === 0 ? (
        <div className="rounded-lg border border-gl-border bg-gl-card p-12 text-center">
          <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-gl-border border-t-gl-blue" />
          <p className="text-gl-text-subtle">Loading runners...</p>
        </div>
      ) : runners.length === 0 ? (
        <div className="rounded-lg border border-gl-border bg-gl-card p-12 text-center">
          <Server className="mx-auto mb-3 h-10 w-10 text-gl-text-muted" aria-hidden />
          <p className="font-semibold text-gl-text">No runners found</p>
          <p className="mt-2 text-sm text-gl-text-subtle">This might happen if:</p>
          <ul className="mx-auto mt-2 max-w-md list-disc pl-5 text-left text-sm text-gl-text-subtle">
            <li>No runners are configured for your projects</li>
            <li>You don&apos;t have admin access to view all runners</li>
            <li>Your projects use shared runners only</li>
          </ul>
          <button type="button" onClick={loadRunners} className={`${buttonClass} mt-4`}>
            Try Again
          </button>
        </div>
      ) : filteredRunners.length === 0 ? (
        <div className="rounded-lg border border-gl-border bg-gl-card p-12 text-center">
          <Search className="mx-auto mb-3 h-10 w-10 text-gl-text-muted" aria-hidden />
          <p className="text-gl-text-subtle">No runners match your filters</p>
          <button type="button" onClick={clearFilters} className={`${buttonClass} mt-4`}>
            Clear Filters
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-gl-border overflow-hidden rounded-lg border border-gl-border bg-gl-card">
          {filteredRunners.map((runner) => (
            <li key={runner.id}>
              <button
                type="button"
                onClick={() => handleRunnerClick(runner)}
                className="grid w-full grid-cols-1 gap-3 px-4 py-3 text-left hover:bg-gl-hover md:grid-cols-12 md:items-center"
              >
                <div className="flex min-w-0 items-start gap-3 md:col-span-5">
                  <span
                    className={cn(
                      'mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-semibold capitalize',
                      getRunnerStatusClasses(runner.status)
                    )}
                  >
                    <Circle className="h-1.5 w-1.5 fill-current" aria-hidden />
                    {runner.status.replace('_', ' ')}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-semibold text-gl-text">
                      {runner.description || runner.name || `Runner #${runner.id}`}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="tabular text-gl-text-subtle">#{runner.id}</span>
                      <span className="text-gl-text-subtle">{runner.runner_type}</span>
                      {runner.is_shared && (
                        <span className="rounded-full border border-gl-info/30 bg-gl-info-bg px-1.5 text-gl-info">Shared</span>
                      )}
                      {runner.tag_list?.map((tag) => (
                        <span key={tag} className="rounded-full border border-gl-border bg-gl-neutral-bg px-1.5 text-gl-text-subtle">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4 md:col-span-7">
                  <div className="min-w-0">
                    <dt className="flex items-center gap-1 text-gl-text-subtle"><Cpu className="h-3 w-3" aria-hidden />Platform</dt>
                    <dd className="truncate text-sm text-gl-text">{runner.platform || 'N/A'}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="flex items-center gap-1 text-gl-text-subtle"><Activity className="h-3 w-3" aria-hidden />Version</dt>
                    <dd className="truncate font-mono text-sm text-gl-text">{runner.version || 'N/A'}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="flex items-center gap-1 text-gl-text-subtle"><Clock className="h-3 w-3" aria-hidden />Created</dt>
                    <dd className="tabular truncate text-sm text-gl-text">
                      {runner.created_at ? formatRelativeTime(runner.created_at) : 'N/A'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="flex items-center gap-1 text-gl-text-subtle"><Clock className="h-3 w-3" aria-hidden />Last Contact</dt>
                    <dd className="tabular truncate text-sm text-gl-text">
                      {runner.contacted_at ? formatRelativeTime(runner.contacted_at) : 'Never'}
                    </dd>
                  </div>
                  {runner.projects && runner.projects.length > 0 && (
                    <div className="col-span-full min-w-0 text-gl-text-subtle">
                      Projects (<span className="tabular">{runner.projects.length}</span>):{' '}
                      <span className="text-gl-text">
                        {runner.projects.slice(0, 2).map((project) => project.name).join(', ')}
                        {runner.projects.length > 2 && ` +${runner.projects.length - 2}`}
                      </span>
                    </div>
                  )}
                </dl>
              </button>
            </li>
          ))}
        </ul>
      )}

      <RunnerDetailsModal runner={selectedRunner} isOpen={isModalOpen} onClose={handleCloseModal} />
    </div>
  );
}
