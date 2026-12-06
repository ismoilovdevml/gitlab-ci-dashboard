/**
 * @jest-environment node
 */
import { NextRequest, NextResponse } from 'next/server';
import { getOrgPrisma } from '@/lib/db/scoped-prisma';
import { checkOrgAccess } from '@/lib/org/scope';
import { deleteOrgGitLabConfig, storeOrgGitLabToken, testGitLabConnection } from '@/lib/gitlab/token';
import { createIncident, resolveIncident, trackDeployment } from '@/lib/dora-metrics';
import { csrfRequest, TEST_SESSION_SECRET } from '@/lib/testing/csrf';
import { POST as POST_GITLAB, DELETE as DELETE_GITLAB } from '../gitlab/route';
import { POST as POST_HISTORY, DELETE as DELETE_HISTORY } from '../history/route';
import { POST as POST_DEPLOYMENT } from '../dora/deployments/route';
import { POST as POST_INCIDENT, PATCH as PATCH_INCIDENT } from '../dora/incidents/route';

jest.mock('@/lib/db/scoped-prisma', () => ({ getOrgPrisma: jest.fn() }));
jest.mock('@/lib/org/scope', () => ({ checkOrgAccess: jest.fn() }));
jest.mock('@/lib/db/redis', () => ({
  redis: { get: jest.fn(), setex: jest.fn() },
  cacheHelpers: { invalidate: jest.fn().mockResolvedValue(0) },
}));
jest.mock('@/lib/gitlab/token', () => ({
  GitLabConfigNotFoundError: class extends Error {},
  storeOrgGitLabToken: jest.fn().mockResolvedValue({ id: 'cfg', url: 'https://gitlab.example.com' }),
  getOrgGitLabConfigs: jest.fn(),
  deleteOrgGitLabConfig: jest.fn(),
  testGitLabConnection: jest.fn().mockResolvedValue({ success: true, username: 'jane' }),
}));
jest.mock('@/lib/dora-metrics', () => ({
  trackDeployment: jest.fn(),
  createIncident: jest.fn().mockResolvedValue('inc-1'),
  resolveIncident: jest.fn(),
}));

const mockGetOrgPrisma = getOrgPrisma as jest.Mock;
const mockCheckOrgAccess = checkOrgAccess as jest.Mock;

const db = {
  alertHistory: {
    create: jest.fn().mockResolvedValue({ id: 'h1' }),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
};

function signIn(opts: { orgAdmin: boolean; organizationId?: string | null; role?: string }) {
  const organizationId = opts.organizationId === undefined ? 'org-a' : opts.organizationId;
  mockGetOrgPrisma.mockResolvedValue({
    db,
    auth: { user: { id: 'u1', username: 'jane', role: opts.role ?? 'viewer' }, organizationId },
  });
  mockCheckOrgAccess.mockResolvedValue(opts.orgAdmin);
}

type Handler = (request: NextRequest) => Promise<NextResponse | Response>;

const deployment = {
  projectId: 1,
  projectName: 'api',
  pipelineId: 2,
  environment: 'production',
  status: 'success',
  startedAt: '2026-01-01T00:00:00Z',
};
const incident = { projectId: 1, projectName: 'api', title: 'Down', severity: 'high', createdBy: 'mallory' };

const cases: Array<[string, Handler, string, string, unknown, () => unknown[]]> = [
  ['POST /api/gitlab', POST_GITLAB, 'POST', 'http://localhost/api/gitlab', { url: 'https://gitlab.example.com', token: 'glpat-x' }, () => [
    storeOrgGitLabToken,
    testGitLabConnection,
  ]],
  ['DELETE /api/gitlab', DELETE_GITLAB, 'DELETE', 'http://localhost/api/gitlab?id=cfg', undefined, () => [deleteOrgGitLabConfig]],
  ['POST /api/history', POST_HISTORY, 'POST', 'http://localhost/api/history', {
    projectName: 'api',
    pipelineId: 1,
    status: 'failed',
    channel: 'slack',
    message: 'x',
  }, () => [db.alertHistory.create]],
  ['DELETE /api/history', DELETE_HISTORY, 'DELETE', 'http://localhost/api/history', undefined, () => [db.alertHistory.deleteMany]],
  ['DELETE /api/history?id', DELETE_HISTORY, 'DELETE', 'http://localhost/api/history?id=h1', undefined, () => [db.alertHistory.deleteMany]],
  ['POST /api/dora/deployments', POST_DEPLOYMENT, 'POST', 'http://localhost/api/dora/deployments', deployment, () => [trackDeployment]],
  ['POST /api/dora/incidents', POST_INCIDENT, 'POST', 'http://localhost/api/dora/incidents', incident, () => [createIncident]],
  ['PATCH /api/dora/incidents', PATCH_INCIDENT, 'PATCH', 'http://localhost/api/dora/incidents', { incidentId: 'inc-1' }, () => [resolveIncident]],
];

describe('mutating endpoints require the organization admin role', () => {
  beforeAll(() => {
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe.each(cases)('%s', (_name, handler, method, url, body, effects) => {
    it('returns 403 to a viewer and changes nothing', async () => {
      signIn({ orgAdmin: false });

      const res = await handler(csrfRequest(url, method, 'valid', body));

      expect(res.status).toBe(403);
      expect(mockCheckOrgAccess).toHaveBeenCalledWith('u1', 'org-a', ['owner', 'admin']);
      for (const effect of effects()) expect(effect).not.toHaveBeenCalled();
    });

    it('lets an organization admin through', async () => {
      signIn({ orgAdmin: true });

      const res = await handler(csrfRequest(url, method, 'valid', body));

      expect(res.status).toBe(200);
    });
  });

  it('refuses a non-admin user without an organization (history delete)', async () => {
    signIn({ orgAdmin: false, organizationId: null, role: 'user' });

    const res = await DELETE_HISTORY(csrfRequest('http://localhost/api/history', 'DELETE', 'valid'));

    expect(res.status).toBe(403);
    expect(db.alertHistory.deleteMany).not.toHaveBeenCalled();
  });

  it('records the signed-in user as the incident author, ignoring createdBy in the body', async () => {
    signIn({ orgAdmin: true });

    await POST_INCIDENT(csrfRequest('http://localhost/api/dora/incidents', 'POST', 'valid', incident));

    const args = (createIncident as jest.Mock).mock.calls[0];
    expect(args[args.length - 1]).toBe('jane');
    expect(JSON.stringify(args)).not.toContain('mallory');
  });
});
