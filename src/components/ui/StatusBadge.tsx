import { cn, getStatusColor } from '@/lib/utils';

/**
 * GitLab-style CI status icon: a 16px circle glyph in the status colour.
 * Shapes follow the Pajamas `status_*` icons (check, cross, running arc,
 * pause, slash, chevrons, gear, dashed ring).
 */
export function StatusIcon({ status, size = 16, className }: { status: string; size?: number; className?: string }) {
  const color = getStatusColor(status).split(' ')[0];
  const common = { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true as const, className: cn('shrink-0', color, className) };
  const ring = <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />;

  switch (status) {
    case 'success':
    case 'passed':
      return (
        <svg {...common}>
          {ring}
          <path d="M5 8.2l2 2 4-4.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'failed':
      return (
        <svg {...common}>
          {ring}
          <path d="M5.75 5.75l4.5 4.5m0-4.5l-4.5 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'running':
      return (
        <svg {...common}>
          {ring}
          <path d="M8 4a4 4 0 010 8z" fill="currentColor" />
        </svg>
      );
    case 'pending':
    case 'waiting_for_resource':
    case 'preparing':
    case 'scheduled':
      return (
        <svg {...common}>
          {ring}
          <path d="M6.5 5.5v5m3-5v5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'canceled':
    case 'canceling':
      return (
        <svg {...common}>
          {ring}
          <path d="M5.5 10.5l5-5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'skipped':
      return (
        <svg {...common}>
          {ring}
          <path d="M5.5 5.5L8 8l-2.5 2.5M8.5 5.5L11 8l-2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'manual':
      return (
        <svg {...common}>
          {ring}
          <circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 4.5v1.2m0 4.6v1.2M4.5 8h1.2m4.6 0h1.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.6 2" />
        </svg>
      );
  }
}

const LABELS: Record<string, string> = {
  success: 'Passed',
  passed: 'Passed',
  failed: 'Failed',
  running: 'Running',
  pending: 'Pending',
  created: 'Created',
  canceled: 'Canceled',
  canceling: 'Canceling',
  skipped: 'Skipped',
  manual: 'Manual',
  scheduled: 'Scheduled',
  preparing: 'Preparing',
  waiting_for_resource: 'Waiting',
};

/** Rounded status pill with icon and label, like GitLab's CI badge. */
export function StatusBadge({ status, label, className }: { status: string; label?: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold leading-4 whitespace-nowrap',
        getStatusColor(status),
        className,
      )}
    >
      <StatusIcon status={status} size={14} />
      {label ?? LABELS[status] ?? status}
    </span>
  );
}
