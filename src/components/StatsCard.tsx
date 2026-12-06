'use client';

import { LucideIcon, TrendingDown, TrendingUp } from 'lucide-react';
import { cn } from '@/lib/utils';

interface StatsCardProps {
  title: string;
  value: string | number;
  icon: LucideIcon;
  trend?: {
    value: number;
    isPositive: boolean;
  };
  color?: 'blue' | 'green' | 'red' | 'yellow' | 'purple' | 'orange';
}

// Legacy colour names map onto Pajamas status colours for the icon only.
const ICON_COLOR: Record<NonNullable<StatsCardProps['color']>, string> = {
  blue: 'text-gl-info',
  green: 'text-gl-success',
  red: 'text-gl-danger',
  yellow: 'text-gl-warning',
  orange: 'text-gl-warning',
  purple: 'text-gl-text-subtle',
};

/** Single-stat tile in the style of GitLab's GlSingleStat: label, big number, optional trend. */
export default function StatsCard({ title, value, icon: Icon, trend, color = 'blue' }: StatsCardProps) {
  const TrendIcon = trend?.isPositive ? TrendingUp : TrendingDown;

  return (
    <div className="bg-gl-card border border-gl-border rounded-lg p-4 transition-colors hover:border-gl-border-strong">
      <p className="flex items-center gap-1.5 text-sm text-gl-text-subtle min-w-0">
        <Icon className={cn('w-4 h-4 shrink-0', ICON_COLOR[color])} aria-hidden="true" />
        <span className="truncate">{title}</span>
      </p>
      <p className="mt-1 text-2xl leading-8 tabular font-semibold text-gl-text">{value}</p>
      {trend && (
        <p
          className={cn(
            'mt-0.5 flex items-center gap-1 text-xs tabular',
            trend.isPositive ? 'text-gl-success' : 'text-gl-danger'
          )}
        >
          <TrendIcon className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{Math.abs(trend.value)}%</span>
        </p>
      )}
    </div>
  );
}
