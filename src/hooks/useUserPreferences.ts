import { useCallback, useEffect, useRef } from 'react';
import axios from 'axios';
import { useShallow } from 'zustand/react/shallow';
import { useDashboardStore } from '@/store/dashboard-store';
import { withCsrf } from '@/lib/api/csrf-client';
import { logger } from '@/lib/logger';
import { loadStoredPreferences } from './useConfigLoader';

interface Preferences {
  theme: 'dark' | 'light';
  autoRefresh: boolean;
  refreshInterval: number;
  notifyPipelineFailures: boolean;
  notifyPipelineSuccess: boolean;
}

const SAVE_DEBOUNCE_MS = 1000;

const selectPreferences = (s: Preferences): Preferences => ({
  theme: s.theme,
  autoRefresh: s.autoRefresh,
  refreshInterval: s.refreshInterval,
  notifyPipelineFailures: s.notifyPipelineFailures,
  notifyPipelineSuccess: s.notifyPipelineSuccess,
});

const serialize = (prefs: Preferences) => JSON.stringify(prefs);

/**
 * Keeps the user's preferences in sync with the database: loads them once on
 * mount (shared with useConfigLoader), then saves every change after a short
 * debounce. A change made while a save is running is queued and saved as soon
 * as that save finishes; only the latest queued value is sent.
 */
export function useUserPreferences() {
  const prefs = useDashboardStore(useShallow(selectPreferences));

  const isLoaded = useRef(false);
  const lastSaved = useRef<string | null>(null);
  const pending = useRef<Preferences | null>(null);
  const isSaving = useRef(false);

  // The database is the source of truth: load it before saving anything.
  useEffect(() => {
    let active = true;
    void loadStoredPreferences().then(() => {
      if (!active) return;
      // What is in the store now matches the database (or the load failed and
      // we keep the local values); either way there is nothing to write back.
      lastSaved.current = serialize(selectPreferences(useDashboardStore.getState()));
      isLoaded.current = true;
    });
    return () => {
      active = false;
    };
  }, []);

  const flush = useCallback(async () => {
    if (isSaving.current) return; // the running loop picks up the queued value
    isSaving.current = true;
    try {
      while (pending.current) {
        const next = pending.current;
        pending.current = null;
        const key = serialize(next);
        if (key === lastSaved.current) continue;
        try {
          await withCsrf((headers) =>
            axios.put('/api/user/preferences', next, { withCredentials: true, headers })
          );
          lastSaved.current = key;
        } catch (error) {
          logger.error('Failed to save user preferences', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    } finally {
      isSaving.current = false;
    }
  }, []);

  useEffect(() => {
    if (!isLoaded.current) return;
    const timeoutId = setTimeout(() => {
      pending.current = prefs;
      void flush();
    }, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timeoutId);
  }, [prefs, flush]);
}
