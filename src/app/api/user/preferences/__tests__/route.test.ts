/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';
import { GET, PUT } from '../route';
import { prisma } from '@/lib/db/prisma';
import { cookies } from 'next/headers';

jest.mock('@/lib/db/prisma', () => {
  const client = {
    session: { findUnique: jest.fn(), deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    user: { update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  return { __esModule: true, prisma: client, default: client };
});

jest.mock('next/headers', () => ({
  cookies: jest.fn(),
}));

jest.mock('@/lib/csrf', () => ({
  requireCsrf: jest.fn(() => null),
}));

const mockCookies = cookies as jest.Mock;
const mockFindSession = prisma.session.findUnique as jest.Mock;
const mockUpdateUser = prisma.user.update as jest.Mock;

const USER_ID = 'user-secret-id-123';

function sessionRow(user: Record<string, unknown> = {}, expiresInMs = 60_000) {
  return {
    id: 'session-1',
    userId: USER_ID,
    expiresAt: new Date(Date.now() + expiresInMs),
    user: {
      id: USER_ID,
      isActive: true,
      theme: 'light',
      autoRefresh: false,
      refreshInterval: 30000,
      notifyPipelineFailures: true,
      notifyPipelineSuccess: false,
      lastActivityAt: new Date(),
      ...user,
    },
  };
}

function withSessionCookie(value?: string) {
  mockCookies.mockResolvedValue({
    get: () => (value ? { value } : undefined),
  });
}

function putRequest(body: unknown) {
  return new NextRequest('http://localhost/api/user/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('/api/user/preferences logging', () => {
  let spies: jest.SpyInstance[];

  beforeEach(() => {
    jest.clearAllMocks();
    spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined)
    );
  });

  afterEach(() => {
    spies.forEach((spy) => spy.mockRestore());
  });

  it('returns 401 without logging when no session cookie is present', async () => {
    withSessionCookie();

    const res = await GET();

    expect(res.status).toBe(401);
    spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  it('updates preferences without logging the user id or session token', async () => {
    withSessionCookie('session-token-abc');
    mockFindSession.mockResolvedValue(sessionRow());
    mockUpdateUser.mockResolvedValue({
      theme: 'dark',
      autoRefresh: true,
      refreshInterval: 30,
      notifyPipelineFailures: true,
      notifyPipelineSuccess: false,
    });

    const res = await PUT(putRequest({ theme: 'dark' }));

    expect(res.status).toBe(200);
    const output = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    expect(output).not.toContain(USER_ID);
    expect(output).not.toContain('session-token-abc');
  });

  it('logs failures through the structured logger', async () => {
    withSessionCookie('session-token-abc');
    mockFindSession.mockRejectedValue(new Error('db down'));

    const res = await GET();

    expect(res.status).toBe(500);
    const errorSpy = spies[3];
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const output = JSON.stringify(errorSpy.mock.calls);
    expect(output).toContain('Failed to get user preferences');
    expect(output).toContain('db down');
    expect(output).not.toContain('session-token-abc');
  });
});

describe('/api/user/preferences session and validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    withSessionCookie('session-token-abc');
    mockUpdateUser.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      theme: 'dark',
      autoRefresh: true,
      refreshInterval: 10000,
      notifyPipelineFailures: true,
      notifyPipelineSuccess: false,
      ...data,
    }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('GET returns the preferences of an active user', async () => {
    mockFindSession.mockResolvedValue(sessionRow());
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      theme: 'light',
      autoRefresh: false,
      refreshInterval: 30000,
      notifyPipelineFailures: true,
      notifyPipelineSuccess: false,
    });
  });

  it.each([
    ['GET', () => GET()],
    ['PUT', () => PUT(putRequest({ theme: 'dark' }))],
  ])('%s rejects a disabled user', async (_method, call) => {
    mockFindSession.mockResolvedValue(sessionRow({ isActive: false }));
    const res = await call();
    expect(res.status).toBe(401);
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('rejects an expired session', async () => {
    mockFindSession.mockResolvedValue(sessionRow({}, -1000));
    expect((await GET()).status).toBe(401);
  });

  it.each([
    [{ refreshInterval: 1000 }],
    [{ refreshInterval: 3_600_001 }],
    [{ refreshInterval: 'fast' }],
    [{ refreshInterval: 10000.5 }],
    [{ theme: 'neon' }],
    [{ autoRefresh: 'yes' }],
    [{ notifyPipelineFailures: 1 }],
    ['not an object'],
  ])('PUT rejects %p with 400 and writes nothing', async (body) => {
    mockFindSession.mockResolvedValue(sessionRow());
    const res = await PUT(putRequest(body));
    expect(res.status).toBe(400);
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('PUT writes only known preference fields', async () => {
    mockFindSession.mockResolvedValue(sessionRow());
    const res = await PUT(
      putRequest({ theme: 'light', refreshInterval: 5000, role: 'admin', isActive: true, activeTab: 'x' })
    );
    expect(res.status).toBe(200);
    expect(mockUpdateUser).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: { theme: 'light', refreshInterval: 5000 },
    });
  });
});

