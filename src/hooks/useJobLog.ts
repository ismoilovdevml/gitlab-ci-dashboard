import { useCallback, useEffect, useRef, useState } from 'react';
import { getGitLabAPIAsync } from '@/lib/gitlab-api';

/** How often the trace of an unfinished job is fetched again. */
export const LOG_POLL_INTERVAL = 3000;

const UNFINISHED = new Set(['created', 'pending', 'running', 'preparing', 'waiting_for_resource', 'scheduled']);

/** True while a job can still write to its trace. */
export function isJobUnfinished(status: string | undefined): boolean {
  return status !== undefined && UNFINISHED.has(status);
}

interface UseJobLogOptions {
  projectId: number;
  /** Job whose trace is shown; null when no log is open. */
  jobId: number | null;
  /** Status known by the caller; replaced by the live status once polling learns it. */
  status: string | undefined;
  /** The log is on screen: load it once and keep it fresh while the job runs. */
  active: boolean;
}

interface LoadedLog {
  jobId: number;
  logs: string;
  status?: string;
}

/**
 * Single owner of a job trace: loads it the first time it is shown, then polls it every
 * LOG_POLL_INTERVAL while the job is unfinished, the log is shown and the tab is visible.
 * Each tick makes one trace request; when the trace did not change, the job itself is
 * fetched to learn whether it finished, which stops the polling.
 *
 * An empty string is a valid trace (the job has not written anything yet).
 */
export function useJobLog({ projectId, jobId, status, active }: UseJobLogOptions) {
  const [data, setData] = useState<LoadedLog | null>(null);
  const [failedFor, setFailedFor] = useState<number | null>(null);

  const current = data !== null && data.jobId === jobId ? data : null;
  const logs = current?.logs ?? null;
  const failed = jobId !== null && failedFor === jobId;
  const liveStatus = current?.status ?? status;
  const needsLoad = active && jobId !== null && logs === null && !failed;
  const polling = active && jobId !== null && logs !== null && isJobUnfinished(liveStatus);

  // The poller compares against the latest trace without restarting on every update.
  const logsRef = useRef<string | null>(logs);
  useEffect(() => {
    logsRef.current = logs;
  }, [logs]);

  useEffect(() => {
    if (!needsLoad || jobId === null) return undefined;
    let ignore = false;
    getGitLabAPIAsync()
      .then((api) => api.getJobTrace(projectId, jobId))
      .then((trace) => {
        if (!ignore) setData({ jobId, logs: trace ?? '' });
      })
      .catch((error) => {
        console.error('Failed to load logs:', error);
        if (!ignore) setFailedFor(jobId);
      });
    return () => {
      ignore = true;
    };
  }, [needsLoad, projectId, jobId]);

  useEffect(() => {
    if (!polling || jobId === null) return undefined;
    let cancelled = false;
    let busy = false;

    const tick = async () => {
      if (busy || (typeof document !== 'undefined' && document.hidden)) return;
      busy = true;
      try {
        const api = await getGitLabAPIAsync();
        const trace = (await api.getJobTrace(projectId, jobId)) ?? '';
        if (cancelled) return;
        if (trace !== logsRef.current) {
          logsRef.current = trace;
          setData((prev) => ({ jobId, logs: trace, status: prev?.jobId === jobId ? prev.status : undefined }));
          return;
        }
        // Nothing new: the job may have finished.
        const job = await api.getJob(projectId, jobId);
        if (!cancelled && job?.status) {
          setData((prev) => (prev && prev.jobId === jobId ? { ...prev, status: job.status } : prev));
        }
      } catch (error) {
        console.error('Failed to refresh logs:', error);
      } finally {
        busy = false;
      }
    };

    const interval = setInterval(tick, LOG_POLL_INTERVAL);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [polling, projectId, jobId]);

  /** Forget the loaded trace so the next time it is shown it is fetched again. */
  const reset = useCallback(() => {
    setData(null);
    setFailedFor(null);
  }, []);

  return {
    logs,
    loading: needsLoad,
    failed,
    status: liveStatus,
    polling,
    reset,
  };
}
