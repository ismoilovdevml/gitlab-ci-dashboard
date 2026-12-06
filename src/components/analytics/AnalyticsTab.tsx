'use client';

import { useState } from 'react';
import { useTheme } from '@/hooks/useTheme';
import { useDoraMetrics, type DoraPeriod, type DoraProjectSummary, type TrendPoint } from '@/hooks/useDoraMetrics';
import DoraMetricsCard from './DoraMetricsCard';
import TrendChart, { type ChartTone } from './TrendChart';
import { BarChart3, Calendar, AlertCircle, FolderGit2 } from 'lucide-react';

const SOURCE_LABEL: Record<DoraProjectSummary['source'], string> = {
  deployments: 'Production deployments',
  pipelines: 'Default-branch pipelines',
  none: 'No default branch',
  error: 'Not readable',
};

export default function AnalyticsTab() {
  const { textPrimary, textSecondary, input, inputFocus } = useTheme();
  const [period, setPeriod] = useState<DoraPeriod>('30d');
  const [projectId, setProjectId] = useState<number | undefined>(undefined);
  const [knownProjects, setKnownProjects] = useState<DoraProjectSummary[]>([]);

  const { loading, error, metrics, summary, trendData, hasData } = useDoraMetrics(projectId, period);

  // The all-projects report lists the analysed projects; keep them for the project selector
  // while a single project is shown.
  if (summary?.scope === 'all' && summary.projects !== knownProjects) {
    setKnownProjects(summary.projects);
  }

  const selectClass = `h-8 rounded-md border px-2 text-sm ${input} ${inputFocus}`;
  const card = 'rounded-lg border border-gl-border bg-gl-card';

  const bucketLabel = period === '90d' ? 'per week' : 'per day';

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 className={`text-2xl font-semibold ${textPrimary} flex items-center gap-2`}>
          <BarChart3 className="h-6 w-6 text-gl-text-subtle" aria-hidden />
          Advanced Analytics
        </h2>
        <p className={`${textSecondary} mt-1`}>
          DORA metrics and trends computed from your GitLab deployments and pipelines
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <FolderGit2 className="h-4 w-4 text-gl-text-subtle" aria-hidden />
          <select
            aria-label="Project"
            value={projectId ?? ''}
            onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : undefined)}
            className={selectClass}
          >
            <option value="">All projects</option>
            {knownProjects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <Calendar className="h-4 w-4 text-gl-text-subtle" aria-hidden />
          <select
            aria-label="Period"
            value={period}
            onChange={(e) => setPeriod(e.target.value as DoraPeriod)}
            className={selectClass}
          >
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
          </select>
        </div>
      </div>
    </div>
  );

  if (error) {
    return (
      <div className="space-y-6">
        {header}
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-gl-danger/30 bg-gl-danger-bg px-4 py-3">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-gl-danger" aria-hidden />
          <div>
            <h3 className={`font-semibold ${textPrimary}`}>Failed to Load Analytics</h3>
            <p className={`text-sm ${textSecondary}`}>{error}</p>
          </div>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-6">
        {header}
        <div className="flex items-center justify-center h-64">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-gl-border border-t-gl-blue" />
        </div>
      </div>
    );
  }

  const trendCard = (data: TrendPoint[] | undefined, title: string, yAxisLabel: string, tone: ChartTone) =>
    data && data.length > 0 ? (
      <TrendChart data={data} title={title} yAxisLabel={yAxisLabel} tone={tone} />
    ) : (
      <div className={`${card} p-4`}>
        <h3 className={`text-base font-semibold ${textPrimary} mb-4`}>{title}</h3>
        <div className={`flex items-center justify-center h-[300px] ${textSecondary}`}>No data</div>
      </div>
    );

  const projectRows = summary?.scope === 'all' ? summary.projects : [];
  const bySource = (source: DoraProjectSummary['source']) => projectRows.filter((p) => p.source === source).length;

  return (
    <div className="space-y-6">
      {header}

      {hasData ? (
        <DoraMetricsCard metrics={metrics} />
      ) : (
        <div className={`${card} p-8 text-center`}>
          <p className={`${textPrimary} font-semibold`}>No data</p>
          <p className={`text-sm ${textSecondary} mt-2`}>
            No production deployments or default-branch pipelines finished in this period.
          </p>
        </div>
      )}

      {summary?.scope === 'all' && projectRows.length > 0 && (
        <p className={`text-sm ${textSecondary}`}>
          Based on {projectRows.length} recently active project{projectRows.length === 1 ? '' : 's'}:{' '}
          {bySource('deployments')} with production environments, {bySource('pipelines')} measured by
          default-branch pipelines.
          {summary.truncated && ' Only the most recently active projects and deliveries are included.'}
        </p>
      )}

      {hasData && trendData && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {trendCard(trendData.deploymentFrequency, `Deployments (${bucketLabel})`, 'Deployments', 'success')}
            {trendCard(trendData.leadTime, 'Lead Time (median)', 'Hours', 'blue')}
          </div>
          <div className="grid grid-cols-1">
            {trendCard(trendData.successRate, 'Deployment Success Rate', 'Success %', 'warning')}
          </div>
        </>
      )}

      {projectRows.length > 0 && (
        <div className={`${card} overflow-hidden`}>
          <h3 className={`border-b border-gl-border px-4 py-3 text-base font-semibold ${textPrimary}`}>Projects</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gl-subtle">
                <tr className={`text-left ${textSecondary}`}>
                  <th className="px-4 py-2 font-semibold">Project</th>
                  <th className="px-4 py-2 font-semibold">Measured by</th>
                  <th className="px-4 py-2 text-right font-semibold">Successful</th>
                  <th className="px-4 py-2 text-right font-semibold">Failed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gl-border border-t border-gl-border">
                {projectRows.map((p) => (
                  <tr key={p.id} className="hover:bg-gl-hover">
                    <td className="px-4 py-2">
                      <button type="button" className="text-gl-link hover:underline" onClick={() => setProjectId(p.id)}>
                        {p.name}
                      </button>
                    </td>
                    <td className={`px-4 py-2 ${textSecondary}`}>{SOURCE_LABEL[p.source]}</td>
                    <td className={`tabular px-4 py-2 text-right ${textPrimary}`}>{p.successCount}</td>
                    <td className={`tabular px-4 py-2 text-right ${textPrimary}`}>{p.failedCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
