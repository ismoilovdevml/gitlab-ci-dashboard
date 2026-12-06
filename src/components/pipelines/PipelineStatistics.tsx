'use client';

import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';

interface PipelineStatisticsProps {
  stats: {
    total: number;
    success: number;
    failed: number;
    running: number;
    pending: number;
    successRate: string | number;
  };
  /** Appended to the title, e.g. " (this page)" when the stats cover one page only. */
  titleSuffix?: string;
}

// Pajamas status colours as CSS variables, so the chart follows the theme.
const SERIES = [
  { key: 'success', name: 'Success', color: 'var(--gl-success)', dot: 'bg-gl-success' },
  { key: 'failed', name: 'Failed', color: 'var(--gl-danger)', dot: 'bg-gl-danger' },
  { key: 'running', name: 'Running', color: 'var(--gl-info)', dot: 'bg-gl-info' },
  { key: 'pending', name: 'Pending', color: 'var(--gl-warning)', dot: 'bg-gl-warning' },
] as const;

function rateTone(rate: number): string {
  if (rate >= 80) return 'text-gl-success';
  if (rate >= 50) return 'text-gl-warning';
  return 'text-gl-danger';
}

export default function PipelineStatistics({ stats, titleSuffix = '' }: PipelineStatisticsProps) {
  if (stats.total === 0) return null;

  const chartData = SERIES.map((s) => ({ name: s.name, value: stats[s.key], color: s.color })).filter((d) => d.value > 0);
  const rate = parseFloat(String(stats.successRate));

  return (
    <section className="rounded-lg border border-gl-border bg-gl-card p-4">
      <h3 className="mb-3 text-sm font-semibold text-gl-text">Pipeline Status Distribution{titleSuffix}</h3>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <ResponsiveContainer width="100%" height={220}>
          <PieChart>
            <Pie
              data={chartData}
              cx="50%"
              cy="50%"
              innerRadius={55}
              outerRadius={80}
              paddingAngle={1}
              stroke="var(--gl-card)"
              dataKey="value"
              // The list refreshes every few seconds; re-running the sweep
              // animation each time leaves the ring half drawn most of the time.
              isAnimationActive={false}
            >
              {chartData.map((entry) => (
                <Cell key={entry.name} fill={entry.color} />
              ))}
            </Pie>
            <Tooltip
              contentStyle={{
                backgroundColor: 'var(--gl-raised)',
                border: '1px solid var(--gl-border)',
                borderRadius: '8px',
                color: 'var(--gl-text)',
                fontSize: 12,
              }}
              itemStyle={{ color: 'var(--gl-text)' }}
            />
          </PieChart>
        </ResponsiveContainer>
        <dl className="flex flex-col justify-center divide-y divide-gl-border text-sm">
          {SERIES.map((s) => (
            <div key={s.key} className="flex items-center justify-between py-2">
              <dt className="flex items-center gap-2 text-gl-text-subtle">
                <span className={`h-2.5 w-2.5 rounded-full ${s.dot}`} aria-hidden="true" />
                {s.name}
              </dt>
              <dd className="tabular font-semibold text-gl-text">{stats[s.key]}</dd>
            </div>
          ))}
          <div className="flex items-center justify-between py-2">
            <dt className="font-medium text-gl-text-subtle">Success Rate</dt>
            <dd className={`tabular text-base font-semibold ${rateTone(rate)}`}>{stats.successRate}%</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
