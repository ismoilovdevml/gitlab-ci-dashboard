/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';
import { csrfRequest, TEST_SESSION_SECRET, TEST_SESSION_TOKEN } from '@/lib/testing/csrf';
import { POST as LOGIN } from '../login/route';
import { POST as LOGOUT } from '../logout/route';
import { getClientIp, rateLimit } from '@/lib/rate-limit';

const mockPrisma = {
  user: { findUnique: jest.fn(), update: jest.fn() },
};

jest.mock('@/lib/db/prisma', () => ({
  __esModule: true,
  get default() {
    return mockPrisma;
  },
  get prisma() {
    return mockPrisma;
  },
}));

const mockVerifyPassword = jest.fn();
const mockCreateSession = jest.fn();
const mockDeleteSession = jest.fn();
jest.mock('@/lib/auth', () => ({
  verifyPassword: (...args: unknown[]) => mockVerifyPassword(...args),
  createSession: (...args: unknown[]) => mockCreateSession(...args),
  deleteSession: (...args: unknown[]) => mockDeleteSession(...args),
}));

jest.mock('@/lib/rate-limit', () => ({
  rateLimit: jest.fn().mockResolvedValue({ success: true, remaining: 4, reset: Date.now() }),
  getClientIp: jest.fn(() => '127.0.0.1'),
}));

jest.mock('next/headers', () => ({
  cookies: jest.fn().mockResolvedValue({
    get: () => ({ value: 'old-session-token' }),
  }),
}));

function loginRequest(url: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ username: 'admin', password: 'correct-password' }),
  });
}

describe('session cookie', () => {
  beforeAll(() => {
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      username: 'admin',
      email: 'admin@example.com',
      role: 'admin',
      theme: 'dark',
      isActive: true,
      password: 'hash',
    });
    mockPrisma.user.update.mockResolvedValue({});
    mockVerifyPassword.mockResolvedValue(true);
    mockCreateSession.mockResolvedValue({ token: 'new-session-token' });
  });

  it('sets an httpOnly session cookie on login', async () => {
    const res = await LOGIN(loginRequest('http://localhost/api/auth/login'));

    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBe(
      'gitlab_dashboard_session=new-session-token; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax'
    );
  });

  it('rate limits by the client IP from the shared proxy-aware helper', async () => {
    const req = loginRequest('http://localhost/api/auth/login', { 'x-forwarded-for': '6.6.6.6, 10.0.0.1' });
    await LOGIN(req);

    expect(getClientIp).toHaveBeenCalledWith(req.headers);
    expect(rateLimit).toHaveBeenCalledWith('127.0.0.1:/api/auth/login', { limit: 5, window: 60 });
  });

  it('marks the login cookie Secure behind an HTTPS proxy', async () => {
    const res = await LOGIN(
      loginRequest('http://localhost/api/auth/login', { 'x-forwarded-proto': 'https' })
    );

    expect(res.headers.get('set-cookie')).toContain('; Secure');
  });

  it('expires the session cookie on logout', async () => {
    const res = await LOGOUT(csrfRequest('http://localhost/api/auth/logout', 'POST', 'valid'));

    expect(res.status).toBe(200);
    expect(mockDeleteSession).toHaveBeenCalledWith(TEST_SESSION_TOKEN);
    expect(res.headers.get('set-cookie')).toBe(
      'gitlab_dashboard_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax'
    );
  });

  describe('logout clears the cookie with the attributes login set it with', () => {
    const originalEnv = process.env.NODE_ENV;
    afterEach(() => {
      (process.env as Record<string, string | undefined>).NODE_ENV = originalEnv;
    });

    it('omits Secure on plain HTTP even in production (self-hosted without TLS)', async () => {
      (process.env as Record<string, string | undefined>).NODE_ENV = 'production';

      const login = await LOGIN(loginRequest('http://dashboard.lan/api/auth/login'));
      const logout = await LOGOUT(csrfRequest('http://dashboard.lan/api/auth/logout', 'POST', 'valid'));

      expect(login.headers.get('set-cookie')).not.toContain('Secure');
      expect(logout.headers.get('set-cookie')).not.toContain('Secure');
      expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
    });

    it('marks the clearing cookie Secure behind an HTTPS proxy', async () => {
      const req = csrfRequest('http://localhost/api/auth/logout', 'POST', 'valid');
      req.headers.set('x-forwarded-proto', 'https');

      const res = await LOGOUT(req);

      expect(res.headers.get('set-cookie')).toContain('; Secure');
    });

    it('still clears the cookie when the session cannot be deleted', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      mockDeleteSession.mockRejectedValueOnce(new Error('Failed to invalidate session'));

      const res = await LOGOUT(csrfRequest('http://localhost/api/auth/logout', 'POST', 'valid'));

      expect(res.status).toBe(500);
      expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    });
  });
});

describe('login does not reveal which usernames exist', () => {
  beforeAll(() => {
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'info').mockImplementation(() => undefined);
    mockCreateSession.mockResolvedValue({ token: 'new-session-token' });
    mockPrisma.user.update.mockResolvedValue({});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const activeUser = { id: 'user-1', username: 'admin', isActive: true, password: 'real-hash' };

  it('runs bcrypt against a dummy hash for an unknown user', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockVerifyPassword.mockResolvedValue(false);

    const res = await LOGIN(loginRequest('http://localhost/api/auth/login'));

    expect(res.status).toBe(401);
    expect(mockVerifyPassword).toHaveBeenCalledTimes(1);
    const [, hash] = mockVerifyPassword.mock.calls[0];
    expect(hash).toMatch(/^\$2[aby]\$10\$.{53}$/);
  });

  it('answers an unknown user and a wrong password identically', async () => {
    mockPrisma.user.findUnique.mockResolvedValueOnce(null);
    mockVerifyPassword.mockResolvedValue(false);
    const unknown = await LOGIN(loginRequest('http://localhost/api/auth/login'));

    mockPrisma.user.findUnique.mockResolvedValueOnce(activeUser);
    const wrong = await LOGIN(loginRequest('http://localhost/api/auth/login'));

    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(await unknown.json()).toEqual(await wrong.json());
  });

  it('does not reveal a disabled account to a wrong password', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...activeUser, isActive: false });
    mockVerifyPassword.mockResolvedValue(false);

    const res = await LOGIN(loginRequest('http://localhost/api/auth/login'));

    expect(res.status).toBe(401);
    expect((await res.json()).error).not.toMatch(/disabled/i);
    expect(mockVerifyPassword).toHaveBeenCalledWith('correct-password', 'real-hash');
  });

  it('reports a disabled account only after a correct password and creates no session', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...activeUser, isActive: false });
    mockVerifyPassword.mockResolvedValue(true);

    const res = await LOGIN(loginRequest('http://localhost/api/auth/login'));

    expect(res.status).toBe(403);
    expect(mockCreateSession).not.toHaveBeenCalled();
  });
});
