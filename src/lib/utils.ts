import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDuration(seconds: number | null): string {
  if (!seconds) return '0s';

  // Round to nearest second first to avoid floating point issues
  const totalSeconds = Math.round(seconds);

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${secs}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${secs}s`;
  }
  return `${secs}s`;
}

export function formatRelativeTime(date: string): string {
  const target = new Date(date);
  const time = target.getTime();
  if (Number.isNaN(time)) return '—';

  // Clamp future timestamps (clock skew between browser and GitLab) to "just now".
  const diffInSeconds = Math.max(0, Math.floor((Date.now() - time) / 1000));

  if (diffInSeconds < 1) return 'just now';
  if (diffInSeconds < 60) return `${diffInSeconds}s ago`;
  if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)}m ago`;
  if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)}h ago`;
  if (diffInSeconds < 604800) return `${Math.floor(diffInSeconds / 86400)}d ago`;

  return target.toLocaleDateString();
}

export function formatPercentage(value: number): string {
  // Round to nearest integer to avoid decimals like 100.0%
  const rounded = Math.round(value);
  return `${rounded}`;
}

/** Pajamas status pill classes (text + background + border) for a pipeline/job status. */
export function getStatusColor(status: string): string {
  switch (status) {
    case 'success':
    case 'passed':
      return 'text-gl-success bg-gl-success-bg border-gl-success/30';
    case 'failed':
      return 'text-gl-danger bg-gl-danger-bg border-gl-danger/30';
    case 'running':
      return 'text-gl-info bg-gl-info-bg border-gl-info/30';
    case 'pending':
    case 'waiting_for_resource':
    case 'preparing':
    case 'scheduled':
      return 'text-gl-warning bg-gl-warning-bg border-gl-warning/30';
    case 'created':
    case 'canceled':
    case 'canceling':
    case 'skipped':
    case 'manual':
    default:
      return 'text-gl-neutral bg-gl-neutral-bg border-gl-neutral/30';
  }
}

/** Plain-text status glyph, for places that cannot render the StatusIcon SVG (exports, titles). */
export function getStatusIcon(status: string): string {
  switch (status) {
    case 'success':
      return '✓';
    case 'failed':
      return '✗';
    case 'running':
      return '⟳';
    case 'pending':
    case 'created':
      return '○';
    case 'canceled':
      return '⊘';
    case 'skipped':
      return '⊗';
    case 'manual':
      return '⊙';
    default:
      return '?';
  }
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const;

/** Human-readable size. Missing, negative or non-numeric input renders as an em dash. */
export function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';

  const k = 1024;
  const i = Math.min(Math.max(Math.floor(Math.log(bytes) / Math.log(k)), 0), BYTE_UNITS.length - 1);

  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${BYTE_UNITS[i]}`;
}
