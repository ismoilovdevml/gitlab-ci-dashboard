import { stringifySetCookie } from 'cookie';

export const SESSION_COOKIE_NAME = 'gitlab_dashboard_session';
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/**
 * Whether the browser reached us over HTTPS, directly or through a reverse
 * proxy that sets X-Forwarded-Proto. Self-hosted installs often run on plain
 * HTTP, where a Secure cookie can be neither set nor cleared.
 */
export function isHttpsRequest(request: Request): boolean {
  const forwarded = request.headers.get('x-forwarded-proto');
  if (forwarded?.split(',')[0].trim().toLowerCase() === 'https') return true;
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return false;
  }
}

function sessionCookieOptions(request: Request) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    secure: isHttpsRequest(request),
    sameSite: 'lax' as const,
    path: '/',
  };
}

/** Set-Cookie value that stores a new session token. */
export function sessionCookie(request: Request, token: string): string {
  return stringifySetCookie({ ...sessionCookieOptions(request), value: token, maxAge: SESSION_MAX_AGE_SECONDS });
}

/**
 * Set-Cookie value that removes the session cookie. Uses the same attributes
 * as sessionCookie(), otherwise the browser keeps the cookie (a Secure cookie
 * cannot be overwritten over HTTP) and /login and / redirect to each other.
 */
export function clearedSessionCookie(request: Request): string {
  return stringifySetCookie({ ...sessionCookieOptions(request), value: '', maxAge: 0 });
}
