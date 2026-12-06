/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';
import { GET } from '../route';
import { getOrgPrisma } from '@/lib/db/scoped-prisma';

jest.mock('@/lib/db/scoped-prisma', () => ({
  getOrgPrisma: jest.fn(),
}));

jest.mock('@/lib/logger', () => ({
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const mockGetOrgPrisma = getOrgPrisma as jest.Mock;

const row = {
  id: 'h1',
  projectName: '=HYPERLINK("http://evil","click")',
  pipelineId: 7,
  status: 'failed',
  channel: 'slack',
  message: 'Pipeline "main", failed\nsecond line',
  sent: false,
  error: '@SUM(1)',
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
};

describe('GET /api/history/export (CSV)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const findMany = jest.fn().mockResolvedValueOnce([row]).mockResolvedValue([]);
    mockGetOrgPrisma.mockResolvedValue({
      db: { alertHistory: { findMany } },
      auth: { user: { id: 'u1' }, organizationId: 'org-a' },
    });
  });

  it('quotes every field and neutralises formula injection', async () => {
    const res = await GET(new NextRequest('http://localhost/api/history/export?format=csv'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');

    const csv = await res.text();
    const [header, ...rest] = csv.split('\n');
    expect(header).toBe('"Date","Project","Pipeline ID","Status","Channel","Message","Sent","Error"');
    expect(rest.join('\n')).toBe(
      [
        '"2026-12-01T10:00:00.000Z"',
        `"'=HYPERLINK(""http://evil"",""click"")"`,
        '"7"',
        '"failed"',
        '"slack"',
        '"Pipeline ""main"", failed\nsecond line"',
        '"No"',
        `"'@SUM(1)"`,
      ].join(',')
    );
  });
});
