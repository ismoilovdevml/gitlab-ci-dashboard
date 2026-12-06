/**
 * @jest-environment node
 */
import prisma from '@/lib/db/prisma';
import { cookies } from 'next/headers';
import { deleteSession, getSession, validateSessionToken, ACTIVITY_UPDATE_INTERVAL_MS } from '../session';
import { getSessionAuth } from '../session-adapter';

jest.mock('@/lib/db/prisma', () => {
  const client = {
    session: { findUnique: jest.fn(), delete: jest.fn(), deleteMany: jest.fn() },
    user: { update: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  return { __esModule: true, default: client, prisma: client };
});

jest.mock('next/headers', () => ({ cookies: jest.fn() }));

const db = prisma as unknown as {
  session: { findUnique: jest.Mock; delete: jest.Mock; deleteMany: jest.Mock };
  user: { update: jest.Mock; updateMany: jest.Mock };
};

function row(opts: { isActive?: boolean; expiresInMs?: number; lastActivityAt?: Date | null } = {}) {
  return {
    id: 'session-1',
    token: 'tok',
    userId: 'u1',
    expiresAt: new Date(Date.now() + (opts.expiresInMs ?? 60_000)),
    user: {
      id: 'u1',
      username: 'jane',
      email: null,
      role: 'user',
      isActive: opts.isActive ?? true,
      gitlabUrl: '',
      gitlabToken: '',
      theme: 'dark',
      autoRefresh: true,
      refreshInterval: 10000,
      notifyPipelineFailures: true,
      notifyPipelineSuccess: false,
      lastActivityAt: opts.lastActivityAt === undefined ? null : opts.lastActivityAt,
    },
  };
}

const p2025 = () => Object.assign(new Error('Record to delete does not exist.'), { code: 'P2025' });

describe('validateSessionToken', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    db.session.deleteMany.mockResolvedValue({ count: 1 });
    db.user.updateMany.mockResolvedValue({ count: 1 });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns null without a token and does not query', async () => {
    expect(await validateSessionToken(undefined)).toBeNull();
    expect(db.session.findUnique).not.toHaveBeenCalled();
  });

  it('never selects the password hash', async () => {
    db.session.findUnique.mockResolvedValue(row());
    await validateSessionToken('tok');
    const { include } = db.session.findUnique.mock.calls[0][0];
    expect(include.user.select).not.toHaveProperty('password');
  });

  it('rejects a disabled user', async () => {
    db.session.findUnique.mockResolvedValue(row({ isActive: false }));
    expect(await validateSessionToken('tok')).toBeNull();
  });

  it('removes an expired session with deleteMany and survives a concurrent delete', async () => {
    db.session.findUnique.mockResolvedValue(row({ expiresInMs: -1000 }));
    db.session.deleteMany.mockResolvedValueOnce({ count: 0 });

    await expect(validateSessionToken('tok')).resolves.toBeNull();
    expect(db.session.deleteMany).toHaveBeenCalledWith({ where: { id: 'session-1' } });
    expect(db.session.delete).not.toHaveBeenCalled();
  });

  it('does not fail the request when removing the expired session fails', async () => {
    db.session.findUnique.mockResolvedValue(row({ expiresInMs: -1000 }));
    db.session.deleteMany.mockRejectedValueOnce(p2025());
    await expect(validateSessionToken('tok')).resolves.toBeNull();
  });

  it('records activity when the last write is older than the interval', async () => {
    const stale = new Date(Date.now() - ACTIVITY_UPDATE_INTERVAL_MS - 1000);
    db.session.findUnique.mockResolvedValue(row({ lastActivityAt: stale }));

    expect(await validateSessionToken('tok')).not.toBeNull();

    expect(db.user.updateMany).toHaveBeenCalledTimes(1);
    const { where } = db.user.updateMany.mock.calls[0][0];
    expect(where.id).toBe('u1');
    expect(where.OR).toEqual([{ lastActivityAt: null }, { lastActivityAt: { lt: expect.any(Date) } }]);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('records activity on the first request', async () => {
    db.session.findUnique.mockResolvedValue(row({ lastActivityAt: null }));
    await validateSessionToken('tok');
    expect(db.user.updateMany).toHaveBeenCalledTimes(1);
  });

  it('skips the write within five minutes of the last one', async () => {
    db.session.findUnique.mockResolvedValue(row({ lastActivityAt: new Date(Date.now() - 60_000) }));
    for (let i = 0; i < 10; i++) await validateSessionToken('tok');
    expect(db.user.updateMany).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
    expect(ACTIVITY_UPDATE_INTERVAL_MS).toBe(5 * 60 * 1000);
  });

  it('does not fail the request when the activity write fails', async () => {
    db.session.findUnique.mockResolvedValue(row());
    db.user.updateMany.mockRejectedValueOnce(new Error('db down'));
    await expect(validateSessionToken('tok')).resolves.not.toBeNull();
  });
});

describe('cookie-based helpers share the validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (cookies as jest.Mock).mockResolvedValue({ get: () => ({ value: 'tok' }) });
    db.user.updateMany.mockResolvedValue({ count: 1 });
  });

  it('getSession and getSessionAuth reject a disabled user', async () => {
    db.session.findUnique.mockResolvedValue(row({ isActive: false }));
    expect(await getSession()).toBeNull();
    expect(await getSessionAuth()).toBeNull();
  });

  it('getSessionAuth maps an active session to the auth user', async () => {
    db.session.findUnique.mockResolvedValue(row({ lastActivityAt: new Date() }));
    expect(await getSessionAuth()).toMatchObject({ id: 'u1', username: 'jane', organizationId: null });
  });
});

describe('deleteSession', () => {
  beforeEach(() => jest.clearAllMocks());

  it('uses deleteMany, so a session that is already gone is not an error', async () => {
    db.session.deleteMany.mockResolvedValue({ count: 0 });
    await expect(deleteSession('gone')).resolves.toBe(true);
    expect(db.session.deleteMany).toHaveBeenCalledWith({ where: { token: 'gone' } });
    expect(db.session.delete).not.toHaveBeenCalled();
  });

  it('still reports a database failure', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    db.session.deleteMany.mockRejectedValue(new Error('db down'));
    await expect(deleteSession('t')).rejects.toThrow('Failed to invalidate session');
    spy.mockRestore();
  });
});
