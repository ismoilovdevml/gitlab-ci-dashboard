'use client';

import { Activity, Clock, AlertTriangle, Target, Info } from 'lucide-react';
import type { DoraMetric } from '@/hooks/useDoraMetrics';

interface DoraMetricsCardProps {
  metrics: DoraMetric[];
}

const RATING_CLASSES: Record<NonNullable<DoraMetric['rating']>, string> = {
  elite: 'text-gl-success bg-gl-success-bg border-gl-success/30',
  high: 'text-gl-info bg-gl-info-bg border-gl-info/30',
  medium: 'text-gl-warning bg-gl-warning-bg border-gl-warning/30',
  low: 'text-gl-danger bg-gl-danger-bg border-gl-danger/30',
};
const UNRATED = 'text-gl-neutral bg-gl-neutral-bg border-gl-neutral/30';

function getMetricDescription(name: string): string {
  switch (name) {
    case 'Deployment Frequency':
      return 'How often code is deployed to production. Elite: Multiple times per day';
    case 'Lead Time for Changes':
      return 'Time from code commit to production deployment. Elite: Less than 1 hour';
    case 'Mean Time to Recovery':
      return 'Time from a failed deployment to the next successful one on the same environment. Elite: Less than 1 hour';
    case 'Change Failure Rate':
      return 'Percentage of deployments that failed. Elite: 0-15%';
    default:
      return '';
  }
}

const ICONS: Record<string, typeof Activity> = {
  activity: Activity,
  clock: Clock,
  alert: AlertTriangle,
  target: Target,
};

export default function DoraMetricsCard({ metrics }: DoraMetricsCardProps) {
  return (
    <div className="rounded-lg border border-gl-border bg-gl-card p-4">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-base font-semibold text-gl-text">DORA Metrics</h3>
        <span className="text-sm text-gl-text-subtle">DevOps Performance</span>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {metrics.map((metric) => {
          const Icon = ICONS[metric.icon] ?? Activity;
          const description = getMetricDescription(metric.name);
          const tooltipId = `dora-${metric.name.replace(/\W+/g, '-').toLowerCase()}`;
          return (
            <div key={metric.name} className="group relative rounded-lg border border-gl-border bg-gl-subtle p-4">
              <div className="mb-3 flex items-start justify-between">
                <span className={`rounded-md border p-1.5 ${metric.rating ? RATING_CLASSES[metric.rating] : UNRATED}`}>
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                {description && (
                  <button
                    type="button"
                    aria-label={`About ${metric.name}`}
                    aria-describedby={tooltipId}
                    className="peer inline-flex h-6 w-6 items-center justify-center rounded-full text-gl-text-subtle hover:bg-gl-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus"
                  >
                    <Info className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </div>

              {description && (
                <div
                  id={tooltipId}
                  role="tooltip"
                  className="pointer-events-none absolute left-0 right-0 top-full z-10 mt-2 hidden rounded-lg border border-gl-border bg-gl-raised p-3 text-xs text-gl-text-subtle shadow-lg group-hover:block peer-focus-visible:block"
                >
                  {description}
                </div>
              )}

              <h4 className="mb-2 text-sm font-medium text-gl-text-subtle">{metric.name}</h4>

              {metric.value === null ? (
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-semibold text-gl-text-subtle">No data</span>
                </div>
              ) : (
                <div className="flex items-baseline gap-2">
                  <span className="tabular text-2xl font-semibold text-gl-text">{metric.value}</span>
                  <span className="text-sm text-gl-text-subtle">{metric.unit}</span>
                </div>
              )}

              {metric.detail && <p className="tabular mt-1 text-xs text-gl-text-subtle">{metric.detail}</p>}

              {metric.rating && (
                <div className="mt-3">
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${RATING_CLASSES[metric.rating]}`}
                  >
                    {metric.rating.toUpperCase()}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-4 rounded-lg border border-gl-info/30 bg-gl-info-bg px-4 py-3">
        <p className="text-sm text-gl-text">
          <strong>DORA Metrics</strong> measure software delivery performance based on Google&apos;s DevOps Research and Assessment team research.
        </p>
      </div>
    </div>
  );
}
