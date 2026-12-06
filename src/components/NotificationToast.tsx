'use client';

import { useCallback, useEffect, useRef } from 'react';
import { X, CheckCircle2, XCircle, AlertTriangle, Info, type LucideIcon } from 'lucide-react';
import { useDashboardStore, type Notification } from '@/store/dashboard-store';
import { cn } from '@/lib/utils';

export const TOAST_DURATION_MS = 5000;

const VARIANTS: Record<Notification['type'], { icon: LucideIcon; accent: string; iconColor: string }> = {
  success: { icon: CheckCircle2, accent: 'border-l-gl-success', iconColor: 'text-gl-success' },
  error: { icon: XCircle, accent: 'border-l-gl-danger', iconColor: 'text-gl-danger' },
  warning: { icon: AlertTriangle, accent: 'border-l-gl-warning', iconColor: 'text-gl-warning' },
  info: { icon: Info, accent: 'border-l-gl-info', iconColor: 'text-gl-info' },
};

export default function NotificationToast() {
  const notifications = useDashboardStore((s) => s.notifications);
  const removeNotification = useDashboardStore((s) => s.removeNotification);
  // One auto-dismiss timer per toast id.
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const map = timers.current;
    const visible = new Set(notifications.map((n) => n.id));

    for (const { id } of notifications) {
      if (map.has(id)) continue;
      map.set(
        id,
        setTimeout(() => {
          map.delete(id);
          removeNotification(id);
        }, TOAST_DURATION_MS)
      );
    }

    // Toasts removed elsewhere (dismissed, session reset) no longer need a timer.
    for (const [id, timer] of map) {
      if (!visible.has(id)) {
        clearTimeout(timer);
        map.delete(id);
      }
    }
  }, [notifications, removeNotification]);

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const timer of map.values()) clearTimeout(timer);
      map.clear();
    };
  }, []);

  const dismiss = useCallback(
    (id: string) => {
      const timer = timers.current.get(id);
      if (timer) clearTimeout(timer);
      timers.current.delete(id);
      removeNotification(id);
    },
    [removeNotification]
  );

  if (notifications.length === 0) return null;

  return (
    <div
      className="fixed top-4 right-4 z-50 space-y-2 w-[calc(100vw-2rem)] sm:w-96"
      role="region"
      aria-label="Notifications"
    >
      {notifications.map((notification) => {
        const { icon: Icon, accent, iconColor } = VARIANTS[notification.type] ?? VARIANTS.info;
        return (
          <div
            key={notification.id}
            role={notification.type === 'error' ? 'alert' : 'status'}
            className={cn(
              'flex items-start gap-3 rounded-lg border border-gl-border border-l-4 bg-gl-raised p-3 shadow-lg animate-slide-in-right',
              accent
            )}
          >
            <Icon className={cn('w-4 h-4 mt-0.5 shrink-0', iconColor)} aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-gl-text">{notification.title}</p>
              {notification.message && (
                <p className="mt-0.5 text-sm text-gl-text-subtle break-words">{notification.message}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(notification.id)}
              aria-label="Dismiss notification"
              className="-m-1 p-1 rounded-md text-gl-text-muted hover:bg-gl-hover hover:text-gl-text transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
