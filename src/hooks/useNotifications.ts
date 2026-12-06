import { useDashboardStore, type Notification } from '@/store/dashboard-store';

let fallbackCounter = 0;

/** Unique toast id; `crypto.randomUUID` is missing on plain-HTTP origins and old browsers. */
export function createNotificationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  fallbackCounter += 1;
  return `${Date.now().toString(36)}-${fallbackCounter}-${Math.random().toString(36).slice(2, 10)}`;
}

function notify(type: Notification['type'], title: string, message: string): void {
  useDashboardStore.getState().addNotification({
    id: createNotificationId(),
    type,
    title,
    message,
    timestamp: Date.now(),
  });
}

// The notifiers read the store when called, so they never go stale and the
// hook does not re-render its caller when preferences change.
const notifiers = {
  notifyPipelineRetry: (pipelineName: string) =>
    notify('info', 'Pipeline Retrying', `Retrying pipeline ${pipelineName}`),
  notifyPipelineCancel: (pipelineName: string) =>
    notify('warning', 'Pipeline Canceled', `Pipeline ${pipelineName} has been canceled`),
  notifyPipelineSuccess: (pipelineName: string) => {
    if (useDashboardStore.getState().notifyPipelineSuccess) {
      notify('success', 'Pipeline Succeeded', `Pipeline ${pipelineName} completed successfully`);
    }
  },
  notifyPipelineFailed: (pipelineName: string) => {
    if (useDashboardStore.getState().notifyPipelineFailures) {
      notify('error', 'Pipeline Failed', `Pipeline ${pipelineName} has failed`);
    }
  },
  notifyError: (title: string, message: string) => notify('error', title, message),
  notifySuccess: (title: string, message: string) => notify('success', title, message),
  notifyInfo: (title: string, message: string) => notify('info', title, message),
  notifyWarning: (title: string, message: string) => notify('warning', title, message),
} as const;

export function useNotifications() {
  return notifiers;
}
