import { useEffect } from 'react';
import axios from 'axios';
import { useDashboardStore } from '@/store/dashboard-store';
import { logger } from '@/lib/logger';

interface StoredPreferences {
  theme?: unknown;
  autoRefresh?: unknown;
  refreshInterval?: unknown;
  notifyPipelineFailures?: unknown;
  notifyPipelineSuccess?: unknown;
}

/** Copies the user's saved preferences into the store, ignoring missing or malformed fields. */
function applyStoredPreferences(prefs: StoredPreferences): void {
  const store = useDashboardStore.getState();
  if (typeof prefs.autoRefresh === 'boolean') store.setAutoRefresh(prefs.autoRefresh);
  if (typeof prefs.refreshInterval === 'number') store.setRefreshInterval(prefs.refreshInterval);
  if (typeof prefs.notifyPipelineFailures === 'boolean') store.setNotifyPipelineFailures(prefs.notifyPipelineFailures);
  if (typeof prefs.notifyPipelineSuccess === 'boolean') store.setNotifyPipelineSuccess(prefs.notifyPipelineSuccess);
  if (prefs.theme === 'dark' || prefs.theme === 'light') store.setTheme(prefs.theme);
}

let inflight: Promise<boolean> | null = null;

/**
 * Loads the signed-in user's saved preferences (GET /api/config) into the
 * store. Callers that ask while a load is running share that one request, so
 * the dashboard fetches preferences once per mount. The promise resolves to
 * true when the preferences were applied, false when the request failed.
 */
export function loadStoredPreferences(): Promise<boolean> {
  if (!inflight) {
    const request = axios
      .get('/api/config')
      .then((response) => {
        applyStoredPreferences(response.data ?? {});
        return true;
      })
      .catch((error: unknown) => {
        logger.error('Failed to load config from database', {
          error: error instanceof Error ? error.message : String(error),
        });
        return false;
      })
      .finally(() => {
        if (inflight === request) inflight = null;
      });
    inflight = request;
  }
  return inflight;
}

/**
 * Loads the user's saved preferences into the store on mount.
 * GitLab URL and token live in the database only, never in the store.
 */
export function useConfigLoader() {
  useEffect(() => {
    void loadStoredPreferences();
  }, []);
}
