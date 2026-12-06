/**
 * @jest-environment node
 */
import { getOrgPrisma } from '@/lib/db/scoped-prisma';
import { csrfRequest, TEST_SESSION_SECRET } from '@/lib/testing/csrf';
import { POST } from '../route';

jest.mock('@/lib/db/scoped-prisma', () => ({
  getOrgPrisma: jest.fn(),
}));

// Writes need the organization admin role (see src/app/api/__tests__/rbac.test.ts).
jest.mock('@/lib/org/scope', () => ({
  checkOrgAccess: jest.fn().mockResolvedValue(true),
}));

const mockGetOrgPrisma = getOrgPrisma as jest.Mock;

const body = {
  projectId: 1,
  projectName: 'proj',
  pipelineId: 10,
  environment: 'production',
  status: 'success',
  startedAt: '2026-12-01T10:00:00.000Z',
  commitSha: 'abc',
  ref: 'main',
};

describe('POST /api/dora/deployments', () => {
  beforeAll(() => {
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
  });

  it('returns 500 when the deployment cannot be stored', async () => {
    const create = jest.fn().mockRejectedValue(new Error('db down'));
    mockGetOrgPrisma.mockResolvedValue({ db: { deployment: { create } }, auth: { user: { id: 'u1' }, organizationId: 'o' } });

    const res = await POST(csrfRequest('http://localhost/api/dora/deployments', 'POST', 'valid', body));

    expect(create).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(500);
  });

  it('returns 200 when the deployment is stored', async () => {
    const create = jest.fn().mockResolvedValue({});
    mockGetOrgPrisma.mockResolvedValue({ db: { deployment: { create } }, auth: { user: { id: 'u1' }, organizationId: 'o' } });

    const res = await POST(csrfRequest('http://localhost/api/dora/deployments', 'POST', 'valid', body));

    expect(res.status).toBe(200);
  });
});
