import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import axios from 'axios';
import { withCsrf, clearCsrfToken } from '@/lib/api/csrf-client';
import { clearClientSessionState } from '@/lib/session-reset';

/**
 * Ends the session on the server, then drops everything the browser holds for
 * this user (CSRF token, API client, caches, store data) before going to /login.
 */
export function useLogout() {
  const router = useRouter();

  return useCallback(async () => {
    try {
      await withCsrf((headers) => axios.post('/api/auth/logout', null, { headers }));
    } catch (error) {
      console.error('Logout failed:', error);
      return;
    }
    clearCsrfToken();
    clearClientSessionState();
    router.push('/login');
  }, [router]);
}
