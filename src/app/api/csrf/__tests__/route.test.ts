/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';
import { GET } from '../route';
import { validateCSRFToken, SESSION_COOKIE_NAME } from '@/lib/csrf';
import { TEST_SESSION_SECRET } from '@/lib/testing/csrf';
import prisma from '@/lib/db/prisma';

jest.mock('@/lib/db/prisma', () => {
  const client = {
    session: { findUnique: jest.fn(), deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  return { __esModule: true, default: client, prisma: client };
});

jest.mock('next/headers', () => ({ cookies: jest.fn() }));

const mockFindSession = prisma.session.findUnique as jest.Mock;

function liveSession(overrides: { isActive?: boolean; expiresInMs?: number } = {}) {
  return {
    id: 's1',
    userId: 'u1',
    expiresAt: new Date(Date.now() + (overrides.expiresInMs ?? 60_000)),
    user: { id: 'u1', isActive: overrides.isActive ?? true, lastActivityAt: new Date() },
  };
}

function withCookie(value: string) {
  return new NextRequest('http://localhost/api/csrf', {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${value}` },
  });
}

describe('GET /api/csrf', () => {
  beforeAll(() => {
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
  });

  it('returns 401 without a session instead of issuing an unbound token', async () => {
    const res = await GET(new NextRequest('http://localhost/api/csrf'));

    expect(res.status).toBe(401);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('issues a token bound to the caller session', async () => {
    mockFindSession.mockResolvedValue(liveSession());
    const res = await GET(withCookie('session-a'));
    const body = await res.json();

    expect(mockFindSession).toHaveBeenCalledWith(expect.objectContaining({ where: { token: 'session-a' } }));

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(validateCSRFToken(body.csrfToken, 'session-a')).toBe(true);
    expect(validateCSRFToken(body.csrfToken, 'session-b')).toBe(false);
  });

  it.each([
    ['an unknown session cookie', null],
    ['an expired session', liveSession({ expiresInMs: -1000 })],
    ['a disabled user', liveSession({ isActive: false })],
  ])('refuses to sign %s', async (_what, row) => {
    mockFindSession.mockResolvedValue(row);

    const res = await GET(withCookie('forged-or-stale'));

    expect(res.status).toBe(401);
    expect(await res.json()).not.toHaveProperty('csrfToken');
  });
});
