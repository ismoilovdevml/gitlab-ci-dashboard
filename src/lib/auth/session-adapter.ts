import { cookies } from 'next/headers';
import { AuthUser } from './types';
import { SESSION_COOKIE_NAME } from './cookie';
import { validateSessionToken } from './session';

/**
 * Session-based auth adapter for self-hosted mode.
 * Reads session token from cookie, validates against database (expiry and
 * isActive, see validateSessionToken).
 */
export async function getSessionAuth(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const session = await validateSessionToken(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  if (!session) return null;

  const { user } = session;
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    gitlabUrl: user.gitlabUrl,
    gitlabToken: user.gitlabToken,
    organizationId: null, // Resolved by adapter.ts
    theme: user.theme,
    autoRefresh: user.autoRefresh,
    refreshInterval: user.refreshInterval,
    notifyPipelineFailures: user.notifyPipelineFailures,
    notifyPipelineSuccess: user.notifyPipelineSuccess,
  };
}
