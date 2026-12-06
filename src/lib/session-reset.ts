import { invalidateCache, resetGitLabAPI } from '@/lib/gitlab-api';
import { resetLogParserCache } from '@/lib/log-parser';
import { useDashboardStore } from '@/store/dashboard-store';

/**
 * Forgets everything the browser holds for the signed-in user: the GitLab
 * response cache, the API client, the last parsed job log and the dashboard
 * data in the store. Call it on logout and before a new login so a second user
 * in the same tab never sees the first user's data. UI preferences (theme,
 * active tab) are kept.
 */
export function clearClientSessionState(): void {
  void invalidateCache();
  resetGitLabAPI();
  resetLogParserCache();
  useDashboardStore.setState({
    projects: [],
    activePipelines: [],
    runners: [],
    stats: null,
    selectedProject: null,
    selectedPipeline: null,
    isLoading: false,
    error: null,
    notifications: [],
  });
}
