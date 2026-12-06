import { cookies } from 'next/headers';
import { randomBytes } from 'crypto';
import prisma from '@/lib/db/prisma';
import { logger } from '@/lib/logger';
import { SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from './cookie';

const SESSION_DURATION = SESSION_MAX_AGE_SECONDS * 1000;

/**
 * Generate cryptographically secure random session token
 * Uses crypto.randomBytes instead of Math.random() for security
 */
export function generateSessionToken(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Create new session for user
 */
export async function createSession(userId: string) {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_DURATION);

  const session = await prisma.session.create({
    data: {
      userId,
      token,
      expiresAt,
    },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          email: true,
          role: true,
          isActive: true,
          gitlabUrl: true,
          theme: true,
          autoRefresh: true,
          refreshInterval: true,
          notifyPipelineFailures: true,
          notifyPipelineSuccess: true,
        },
      },
    },
  });

  // Update last login time
  await prisma.user.update({
    where: { id: userId },
    data: { lastLoginAt: new Date() },
  });

  return session;
}

/** User fields loaded with a session. Never includes the password hash. */
const SESSION_USER_SELECT = {
  id: true,
  username: true,
  email: true,
  role: true,
  isActive: true,
  gitlabUrl: true,
  gitlabToken: true,
  theme: true,
  autoRefresh: true,
  refreshInterval: true,
  notifyPipelineFailures: true,
  notifyPipelineSuccess: true,
  lastActivityAt: true,
} as const;

/** User.lastActivityAt is written at most this often per user. */
export const ACTIVITY_UPDATE_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Record user activity, at most once per ACTIVITY_UPDATE_INTERVAL_MS. The
 * condition is part of the update so parallel requests do not all write.
 * Fire-and-forget: a failed write must not fail the request.
 */
function touchLastActivity(userId: string, lastActivityAt: Date | null): void {
  const now = Date.now();
  if (lastActivityAt && now - lastActivityAt.getTime() < ACTIVITY_UPDATE_INTERVAL_MS) return;
  const threshold = new Date(now - ACTIVITY_UPDATE_INTERVAL_MS);
  prisma.user
    .updateMany({
      where: { id: userId, OR: [{ lastActivityAt: null }, { lastActivityAt: { lt: threshold } }] },
      data: { lastActivityAt: new Date(now) },
    })
    .catch((error: unknown) => logger.warn('Failed to record user activity', { error }));
}

/**
 * The one place a session token is checked. Returns the session with its user
 * only when the session exists, has not expired and the user is active.
 * Expired sessions are removed (deleteMany: a parallel request may already
 * have removed it).
 */
export async function validateSessionToken(token: string | undefined | null) {
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { token },
    include: { user: { select: SESSION_USER_SELECT } },
  });
  if (!session) return null;

  if (session.expiresAt < new Date()) {
    try {
      await prisma.session.deleteMany({ where: { id: session.id } });
    } catch (error) {
      logger.warn('Failed to delete expired session', { error });
    }
    return null;
  }

  if (!session.user.isActive) return null;

  touchLastActivity(session.user.id, session.user.lastActivityAt);
  return session;
}

/**
 * Get session from cookie
 */
export async function getSession() {
  const cookieStore = await cookies();
  return validateSessionToken(cookieStore.get(SESSION_COOKIE_NAME)?.value);
}

/**
 * Delete session (logout). Deleting a session that is already gone (expired
 * and cleaned up, or a parallel logout) is not an error.
 */
export async function deleteSession(token: string): Promise<boolean> {
  try {
    await prisma.session.deleteMany({ where: { token } });
    return true;
  } catch (error) {
    logger.error('Failed to delete session', { error });
    throw new Error('Failed to invalidate session');
  }
}

/**
 * Delete all sessions for user
 */
export async function deleteAllUserSessions(userId: string) {
  await prisma.session.deleteMany({
    where: { userId },
  });
}

/**
 * Cleanup expired sessions (call this periodically)
 */
export async function cleanupExpiredSessions() {
  await prisma.session.deleteMany({
    where: {
      expiresAt: {
        lt: new Date(),
      },
    },
  });
}

/**
 * Check if user is authenticated
 */
export async function isAuthenticated(): Promise<boolean> {
  const session = await getSession();
  return session !== null;
}

/**
 * Get current user from session
 */
export async function getCurrentUser() {
  const session = await getSession();
  return session?.user || null;
}

/**
 * Check if user has admin role
 */
export async function isAdmin(): Promise<boolean> {
  const user = await getCurrentUser();
  return user?.role === 'admin';
}
