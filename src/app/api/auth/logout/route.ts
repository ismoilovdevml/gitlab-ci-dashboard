import { NextRequest, NextResponse } from 'next/server';
import { deleteSession } from '@/lib/auth';
import { clearedSessionCookie, SESSION_COOKIE_NAME } from '@/lib/auth/cookie';
import { requireCsrf } from '@/lib/csrf';
import { logger } from '@/lib/logger';

export async function POST(request: NextRequest) {
  const csrfError = requireCsrf(request);
  if (csrfError) return csrfError;

  // Past the CSRF check (which stops other sites from logging users out), the
  // cookie is cleared whether or not the session delete succeeds, with the same
  // attributes it was set with, so a failed logout cannot cause a redirect loop.
  let response: NextResponse;
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (sessionToken) {
      await deleteSession(sessionToken);
    }
    response = NextResponse.json({ success: true });
  } catch (error) {
    logger.error('Logout error', { error });
    response = NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  response.headers.set('Set-Cookie', clearedSessionCookie(request));
  return response;
}
