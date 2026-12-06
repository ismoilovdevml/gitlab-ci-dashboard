'use client';

import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useTheme } from '@/hooks/useTheme';

/** Pajamas data-viz colours per theme; recharts needs literal colours, not CSS variables. */
export const CHART_PALETTE = {
  light: {
    blue: '#1f75cb',
    success: '#108548',
    danger: '#dd2b0e',
    warning: '#ab6100',
    neutral: '#626168',
    grid: '#dcdcde',
    axis: '#626168',
    tooltipBg: '#ffffff',
    tooltipBorder: '#dcdcde',
    tooltipText: '#28272d',
  },
  dark: {
    blue: '#63a6e9',
    success: '#52b87a',
    danger: '#f57f6c',
    warning: '#e99b40',
    neutral: '#bfbfc3',
    grid: '#3a383f',
    axis: '#bfbfc3',
    tooltipBg: '#28272d',
    tooltipBorder: '#3a383f',
    tooltipText: '#ececef',
  },
} as const;

export type ChartTone = 'blue' | 'success' | 'danger' | 'warning' | 'neutral';

interface TrendChartProps {
  data: Array<{
    timestamp: Date | string;
    value: number;
    [key: string]: unknown;
  }>;
  title: string;
  yAxisLabel?: string;
  tone?: ChartTone;
}

export default function TrendChart({ data, title, yAxisLabel, tone = 'blue' }: TrendChartProps) {
  const { theme } = useTheme();
  const palette = CHART_PALETTE[theme];
  const color = palette[tone];

  const chartData = data.map((point) => ({
    ...point,
    timestamp: typeof point.timestamp === 'string'
      ? new Date(point.timestamp).toLocaleDateString()
      : point.timestamp.toLocaleDateString(),
  }));

  const tick = { fontSize: 12, fill: palette.axis };

  return (
    <div className="rounded-lg border border-gl-border bg-gl-card p-4">
      <h3 className="mb-4 text-base font-semibold text-gl-text">{title}</h3>

      <ResponsiveContainer width="100%" height={300}>
        <LineChart data={chartData}>
          <CartesianGrid stroke={palette.grid} vertical={false} />
          <XAxis dataKey="timestamp" stroke={palette.grid} tick={tick} tickLine={false} />
          <YAxis
            label={{ value: yAxisLabel || '', angle: -90, position: 'insideLeft', fill: palette.axis, fontSize: 12 }}
            stroke={palette.grid}
            tick={tick}
            tickLine={false}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: palette.tooltipBg,
              border: `1px solid ${palette.tooltipBorder}`,
              borderRadius: '0.5rem',
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.12)',
              color: palette.tooltipText,
              fontSize: 13,
              fontVariantNumeric: 'tabular-nums',
            }}
            labelStyle={{ color: palette.tooltipText, fontWeight: 600 }}
            itemStyle={{ color: palette.tooltipText }}
            cursor={{ stroke: palette.grid }}
          />
          <Line
            type="monotone"
            dataKey="value"
            name={yAxisLabel || title}
            stroke={color}
            strokeWidth={2}
            dot={{ fill: color, r: 3 }}
            activeDot={{ r: 5 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
