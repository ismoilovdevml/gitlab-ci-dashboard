'use client';

import { useState, useEffect } from 'react';
import { useDebounce } from 'use-debounce';
import { csrfFetch } from '@/lib/api/csrf-client';
import {
  History,
  Search,
  Filter,
  Download,
  Trash2,
  TrendingUp,
  AlertCircle,
  CheckCircle,
  XCircle,
  BarChart3,
  Calendar,
  RefreshCw
} from 'lucide-react';
import { useTheme } from '@/hooks/useTheme';
import { useDashboardStore } from '@/store/dashboard-store';
import { StatusBadge } from './ui/StatusBadge';
import { useNotifications } from '@/hooks/useNotifications';
import { TelegramIcon, SlackIcon, DiscordIcon, EmailIcon } from './icons/BrandIcons';
import { formatPercentage } from '@/lib/utils';

interface AlertHistory {
  id: string;
  projectName: string;
  pipelineId: number;
  status: string;
  channel: string;
  message: string;
  sent: boolean;
  error?: string | null;
  createdAt: string;
}

interface Analytics {
  summary: {
    totalAlerts: number;
    successfulAlerts: number;
    failedAlerts: number;
    successRate: number;
  };
  channelStats: Record<string, { total: number; success: number; failed: number }>;
  statusStats: Record<string, number>;
  projectStats: Array<{ name: string; total: number; success: number; failed: number }>;
  timeSeries: Array<{ date: string; total: number; success: number; failed: number }>;
}

interface HistoryFilters {
  search: string;
  statusFilter: string;
  channelFilter: string;
  startDate: string;
  endDate: string;
}

interface HistoryPage {
  data: AlertHistory[];
  pagination: { hasMore: boolean; nextCursor: string | null };
}

async function fetchHistoryPage(filters: HistoryFilters, cursor?: string): Promise<HistoryPage> {
  const params = new URLSearchParams();
  params.append('limit', '50');
  if (cursor) params.append('cursor', cursor);
  if (filters.search) params.append('search', filters.search);
  if (filters.statusFilter !== 'all') params.append('status', filters.statusFilter);
  if (filters.channelFilter !== 'all') params.append('channel', filters.channelFilter);
  if (filters.startDate) params.append('startDate', filters.startDate);
  if (filters.endDate) params.append('endDate', filters.endDate);

  const page = await readJson<HistoryPage>(await fetch(`/api/history?${params.toString()}`));
  if (!Array.isArray(page?.data) || !page.pagination) throw new Error('Unexpected history response');
  return page;
}

async function fetchAnalytics(): Promise<Analytics> {
  const data = await readJson<Analytics>(await fetch('/api/history/analytics?days=30'));
  if (!data?.summary) throw new Error('Unexpected analytics response');
  return data;
}

/** Error message from an `{ error }` body, falling back to the HTTP status. */
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body?.error === 'string' && body.error) return body.error;
  } catch {
    // Not JSON.
  }
  return `Request failed (${res.status})`;
}

/** Parsed JSON body of a 2xx response; throws with the server's message otherwise. */
async function readJson<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as T;
}

/** Throws unless the response is 2xx. */
async function ensureOk(res: Response): Promise<void> {
  if (!res.ok) throw new Error(await errorMessage(res));
}

const SEARCH_DEBOUNCE_MS = 300;

function ErrorAlert({ title, message }: { title: string; message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-gl-danger/30 bg-gl-danger-bg px-4 py-3">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-gl-danger" aria-hidden />
      <div className="text-sm">
        <p className="font-semibold text-gl-text">{title}</p>
        <p className="text-gl-text-subtle">{message}</p>
      </div>
    </div>
  );
}

const btnBase = 'inline-flex h-8 items-center gap-2 rounded-md px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50';

export default function AlertHistory() {
  const { input, inputFocus, btnSecondary, btnDanger } = useTheme();
  const addNotification = useDashboardStore((s) => s.addNotification);
  const { notifySuccess, notifyError } = useNotifications();

  const [history, setHistory] = useState<AlertHistory[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  // Filters. The search box is debounced so typing does not hit the API on every keystroke.
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebounce(search.trim(), SEARCH_DEBOUNCE_MS);
  const [statusFilter, setStatusFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  // Pagination
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const filters: HistoryFilters = { search: debouncedSearch, statusFilter, channelFilter, startDate, endDate };

  const loadHistory = async (cursor?: string) => {
    try {
      setLoading(true);
      const page = await fetchHistoryPage(filters, cursor);
      setHistory((prev) => (cursor ? [...prev, ...page.data] : page.data));
      setHasMore(page.pagination.hasMore);
      setNextCursor(page.pagination.nextCursor);
      setHistoryError(null);
    } catch (error) {
      console.error('Failed to load history:', error);
      setHistoryError(error instanceof Error ? error.message : 'Failed to load history');
      notifyError('Error', 'Failed to load history');
    } finally {
      setLoading(false);
    }
  };

  const loadAnalytics = async () => {
    try {
      setAnalyticsLoading(true);
      setAnalytics(await fetchAnalytics());
      setAnalyticsError(null);
    } catch (error) {
      console.error('Failed to load analytics:', error);
      setAnalyticsError(error instanceof Error ? error.message : 'Failed to load analytics');
    } finally {
      setAnalyticsLoading(false);
    }
  };

  // Changing a filter reloads history and analytics: flag both as loading in the same render
  // instead of from the effect below.
  const filterKey = [debouncedSearch, statusFilter, channelFilter, startDate, endDate].join('\u0000');
  const [loadingFilterKey, setLoadingFilterKey] = useState(filterKey);
  if (filterKey !== loadingFilterKey) {
    setLoadingFilterKey(filterKey);
    setLoading(true);
    setAnalyticsLoading(true);
  }

  useEffect(() => {
    let ignore = false;

    fetchHistoryPage({ search: debouncedSearch, statusFilter, channelFilter, startDate, endDate })
      .then((page) => {
        if (ignore) return;
        setHistory(page.data);
        setHasMore(page.pagination.hasMore);
        setNextCursor(page.pagination.nextCursor);
        setHistoryError(null);
      })
      .catch((error) => {
        if (ignore) return;
        console.error('Failed to load history:', error);
        setHistory([]);
        setHasMore(false);
        setHistoryError(error instanceof Error ? error.message : 'Failed to load history');
        addNotification({
          id: Date.now().toString(),
          type: 'error',
          title: 'Error',
          message: 'Failed to load history',
          timestamp: Date.now()
        });
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });

    fetchAnalytics()
      .then((data) => {
        if (ignore) return;
        setAnalytics(data);
        setAnalyticsError(null);
      })
      .catch((error) => {
        if (ignore) return;
        console.error('Failed to load analytics:', error);
        setAnalyticsError(error instanceof Error ? error.message : 'Failed to load analytics');
      })
      .finally(() => {
        if (!ignore) setAnalyticsLoading(false);
      });

    return () => {
      ignore = true;
    };
  }, [debouncedSearch, statusFilter, channelFilter, startDate, endDate, addNotification]);

  const handleExport = async (format: 'csv' | 'json') => {
    try {
      const params = new URLSearchParams();
      params.append('format', format);
      if (debouncedSearch) params.append('search', debouncedSearch);
      if (statusFilter !== 'all') params.append('status', statusFilter);
      if (channelFilter !== 'all') params.append('channel', channelFilter);
      if (startDate) params.append('startDate', startDate);
      if (endDate) params.append('endDate', endDate);

      const res = await fetch(`/api/history/export?${params.toString()}`);
      await ensureOk(res);
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `alert-history-${new Date().toISOString().split('T')[0]}.${format}`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      notifySuccess('Success', `Exported ${history.length} records as ${format.toUpperCase()}`);
    } catch (error) {
      console.error('Failed to export:', error);
      notifyError('Error', `Failed to export history: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  };

  const handleClearHistory = async () => {
    if (!confirm('Are you sure you want to clear all history? This cannot be undone.')) return;

    try {
      await ensureOk(await csrfFetch('/api/history', { method: 'DELETE' }));
      setHistory([]);
      setHasMore(false);
      loadAnalytics();
      notifySuccess('Success', 'History cleared successfully');
    } catch (error) {
      console.error('Failed to clear history:', error);
      notifyError('Error', `Failed to clear history: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  };

  const handleDeleteItem = async (id: string) => {
    try {
      await ensureOk(await csrfFetch(`/api/history?id=${encodeURIComponent(id)}`, { method: 'DELETE' }));
      setHistory((prev) => prev.filter((h) => h.id !== id));
      loadAnalytics();
      notifySuccess('Success', 'Item deleted successfully');
    } catch (error) {
      console.error('Failed to delete item:', error);
      notifyError('Error', `Failed to delete item: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  };

  const getChannelIcon = (channel: string) => {
    switch (channel) {
      case 'telegram': return <TelegramIcon className="h-3 w-3" />;
      case 'slack': return <SlackIcon className="h-3 w-3" />;
      case 'discord': return <DiscordIcon className="h-3 w-3" />;
      case 'email': return <EmailIcon className="h-3 w-3" />;
      default: return null;
    }
  };

  const fieldClass = `h-8 w-full rounded-md border px-2 text-sm ${input} ${inputFocus}`;
  const showAnalytics = !analyticsLoading && analytics && !analyticsError;

  return (
    <div className="space-y-6">
      {analyticsError && !analyticsLoading && (
        <ErrorAlert title="Could not load alert analytics" message={analyticsError} />
      )}

      {/* Analytics Cards */}
      {showAnalytics && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[
            { label: 'Total Alerts', value: analytics.summary.totalAlerts.toLocaleString(), icon: BarChart3, tone: 'text-gl-text-subtle' },
            { label: 'Success Rate', value: `${formatPercentage(analytics.summary.successRate)}%`, icon: TrendingUp, tone: 'text-gl-success' },
            { label: 'Successful', value: analytics.summary.successfulAlerts.toLocaleString(), icon: CheckCircle, tone: 'text-gl-success' },
            { label: 'Failed', value: analytics.summary.failedAlerts.toLocaleString(), icon: XCircle, tone: 'text-gl-danger' },
          ].map(({ label, value, icon: Icon, tone }) => (
            <div key={label} className="rounded-lg border border-gl-border bg-gl-card p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-gl-text-subtle">{label}</p>
                  <p className="tabular text-2xl font-semibold text-gl-text">{value}</p>
                </div>
                <Icon className={`h-5 w-5 ${tone}`} aria-hidden />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Channel Statistics */}
      {showAnalytics && Object.keys(analytics.channelStats).length > 0 && (
        <section className="rounded-lg border border-gl-border bg-gl-card p-4">
          <h3 className="mb-3 text-base font-semibold text-gl-text">Channel Statistics</h3>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3 lg:grid-cols-5">
            {Object.entries(analytics.channelStats).map(([channel, stats]) => (
              <div key={channel} className="rounded-lg border border-gl-border bg-gl-subtle p-3">
                <div className="mb-2 flex items-center gap-2 text-gl-text">
                  <span className="text-gl-text-subtle">{getChannelIcon(channel)}</span>
                  <span className="font-semibold capitalize">{channel}</span>
                </div>
                <dl className="tabular space-y-0.5 text-sm">
                  <div className="flex justify-between"><dt className="text-gl-text-subtle">Total</dt><dd className="text-gl-text">{stats.total}</dd></div>
                  <div className="flex justify-between"><dt className="text-gl-text-subtle">Success</dt><dd className="text-gl-success">{stats.success}</dd></div>
                  <div className="flex justify-between"><dt className="text-gl-text-subtle">Failed</dt><dd className="text-gl-danger">{stats.failed}</dd></div>
                </dl>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Top Projects */}
      {showAnalytics && analytics.projectStats.length > 0 && (
        <section className="rounded-lg border border-gl-border bg-gl-card">
          <h3 className="border-b border-gl-border px-4 py-3 text-base font-semibold text-gl-text">Top 5 Projects</h3>
          <ol className="divide-y divide-gl-border">
            {analytics.projectStats.map((project, idx) => (
              <li key={project.name} className="flex items-center gap-4 px-4 py-3">
                <span className="tabular w-6 text-sm font-semibold text-gl-text-subtle">{idx + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-gl-text">{project.name}</p>
                  <div className="tabular flex gap-4 text-sm">
                    <span className="text-gl-text-subtle">Total: {project.total}</span>
                    <span className="text-gl-success">Success: {project.success}</span>
                    <span className="text-gl-danger">Failed: {project.failed}</span>
                  </div>
                </div>
                <div className="h-2 w-32 overflow-hidden rounded-full bg-gl-neutral-bg" aria-hidden>
                  <div
                    className="h-2 rounded-full bg-gl-success"
                    style={{ width: `${project.total > 0 ? (project.success / project.total) * 100 : 0}%` }}
                  />
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Search and Filters */}
      <div className="rounded-lg border border-gl-border bg-gl-card p-4">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 lg:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gl-text-muted" aria-hidden />
              <input
                type="text"
                placeholder="Search by project name..."
                aria-label="Search by project name"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`${fieldClass} pl-8`}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowFilters(!showFilters)}
                aria-expanded={showFilters}
                className={`${btnBase} ${btnSecondary} ${showFilters ? 'bg-gl-selected' : ''}`}
              >
                <Filter className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">Filters</span>
              </button>

              <button
                type="button"
                onClick={() => { loadHistory(); loadAnalytics(); }}
                className={`${btnBase} ${btnSecondary}`}
                aria-label="Refresh"
              >
                <RefreshCw className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">Refresh</span>
              </button>

              <button type="button" onClick={() => handleExport('csv')} className={`${btnBase} ${btnSecondary}`} aria-label="Export CSV">
                <Download className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">CSV</span>
              </button>

              <button type="button" onClick={() => handleExport('json')} className={`${btnBase} ${btnSecondary}`} aria-label="Export JSON">
                <Download className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">JSON</span>
              </button>

              <button type="button" onClick={handleClearHistory} className={`${btnBase} ${btnDanger}`} aria-label="Clear All">
                <Trash2 className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">Clear All</span>
              </button>
            </div>
          </div>

          {showFilters && (
            <div className="grid grid-cols-1 gap-4 rounded-lg border border-gl-border bg-gl-subtle p-4 md:grid-cols-2 lg:grid-cols-4">
              <label className="block text-sm font-semibold text-gl-text">
                <span className="mb-1 block">Status</span>
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={fieldClass}>
                  <option value="all">All Status</option>
                  <option value="success">Success</option>
                  <option value="failed">Failed</option>
                  <option value="running">Running</option>
                  <option value="canceled">Canceled</option>
                </select>
              </label>

              <label className="block text-sm font-semibold text-gl-text">
                <span className="mb-1 block">Channel</span>
                <select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)} className={fieldClass}>
                  <option value="all">All Channels</option>
                  <option value="telegram">Telegram</option>
                  <option value="slack">Slack</option>
                  <option value="discord">Discord</option>
                  <option value="email">Email</option>
                  <option value="webhook">Webhook</option>
                </select>
              </label>

              <label className="block text-sm font-semibold text-gl-text">
                <span className="mb-1 block">Start Date</span>
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={fieldClass} />
              </label>

              <label className="block text-sm font-semibold text-gl-text">
                <span className="mb-1 block">End Date</span>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={fieldClass} />
              </label>
            </div>
          )}
        </div>
      </div>

      {historyError && !loading && <ErrorAlert title="Could not load alert history" message={historyError} />}

      {/* History List */}
      {loading && history.length === 0 ? (
        <div className="rounded-lg border border-gl-border bg-gl-card py-12 text-center">
          <RefreshCw className="mx-auto mb-3 h-8 w-8 animate-spin text-gl-text-subtle" aria-hidden />
          <p className="text-gl-text-subtle">Loading history...</p>
        </div>
      ) : history.length === 0 ? (
        <div className="rounded-lg border border-gl-border bg-gl-card py-12 text-center">
          <History className="mx-auto mb-3 h-10 w-10 text-gl-text-muted" aria-hidden />
          <h3 className="mb-1 font-semibold text-gl-text">No Alert History</h3>
          <p className="text-gl-text-subtle">No alerts found matching your filters</p>
        </div>
      ) : (
        <div>
          <ul className="divide-y divide-gl-border overflow-hidden rounded-lg border border-gl-border bg-gl-card">
            {history.map((alert) => (
              <li key={alert.id} className="group flex items-start justify-between gap-3 px-4 py-3 hover:bg-gl-hover">
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-gl-text">{alert.projectName}</span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-gl-border bg-gl-neutral-bg px-2 py-0.5 text-xs text-gl-text-subtle">
                      {getChannelIcon(alert.channel)}
                      <span className="capitalize">{alert.channel}</span>
                    </span>
                    <span className="tabular text-xs text-gl-text-subtle">#{alert.pipelineId}</span>
                    <StatusBadge status={alert.status} label={alert.status} />
                    {alert.sent ? (
                      <CheckCircle className="h-4 w-4 text-gl-success" aria-label="Sent" />
                    ) : (
                      <XCircle className="h-4 w-4 text-gl-danger" aria-label="Not sent" />
                    )}
                  </div>
                  <p className="mb-1 break-words text-sm text-gl-text-subtle">{alert.message}</p>
                  {alert.error && (
                    <p className="flex items-center gap-1 text-xs text-gl-danger">
                      <AlertCircle className="h-3 w-3" aria-hidden />
                      {alert.error}
                    </p>
                  )}
                  <span className="tabular text-xs text-gl-text-subtle">
                    <Calendar className="mr-1 inline h-3 w-3" aria-hidden />
                    {new Date(alert.createdAt).toLocaleString()}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteItem(alert.id)}
                  aria-label="Delete alert"
                  title="Delete alert"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-gl-danger opacity-0 hover:bg-gl-danger-bg focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100"
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>

          {hasMore && (
            <button
              type="button"
              onClick={() => loadHistory(nextCursor || undefined)}
              disabled={loading}
              className={`${btnBase} ${btnSecondary} mt-4 w-full justify-center`}
            >
              {loading ? 'Loading...' : 'Load More'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
