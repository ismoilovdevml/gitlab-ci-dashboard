/**
 * @jest-environment node
 */
import bcrypt from 'bcryptjs';
import { csrfRequest, TEST_SESSION_SECRET } from '@/lib/testing/csrf';
import { POST as CHANGE_PASSWORD } from '../change-password/route';

const mockPrisma = {
  session: { findUnique: jest.fn(), deleteMany: jest.fn() },
  user: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  $transaction: jest.fn(),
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

jest.mock('next/headers', () => ({ cookies: jest.fn() }));

const URL_ = 'http://localhost/api/auth/change-password';
const body = { currentPassword: 'old-password', newPassword: 'new-password-123' };

function session(isActive: boolean) {
  return {
    id: 's1',
    userId: 'u1',
    expiresAt: new Date(Date.now() + 60_000),
    user: { id: 'u1', username: 'jane', isActive, lastActivityAt: new Date() },
  };
}

describe('POST /api/auth/change-password', () => {
  beforeAll(() => {
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'info').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rejects a disabled user even with a live session and the right password', async () => {
    mockPrisma.session.findUnique.mockResolvedValue(session(false));
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'u1', username: 'jane', password: await bcrypt.hash('old-password', 4) });

    const res = await CHANGE_PASSWORD(csrfRequest(URL_, 'POST', 'valid', body));

    expect(res.status).toBe(401);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('changes the password of an active user', async () => {
    mockPrisma.session.findUnique.mockResolvedValue(session(true));
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'u1', username: 'jane', password: await bcrypt.hash('old-password', 4) });
    mockPrisma.$transaction.mockResolvedValue(undefined);

    const res = await CHANGE_PASSWORD(csrfRequest(URL_, 'POST', 'valid', body));

    expect(res.status).toBe(200);
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects a non-string new password', async () => {
    mockPrisma.session.findUnique.mockResolvedValue(session(true));
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'u1', username: 'jane', password: 'x' });

    const res = await CHANGE_PASSWORD(
      csrfRequest(URL_, 'POST', 'valid', { currentPassword: 'old-password', newPassword: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] })
    );

    expect(res.status).toBe(400);
  });
});
