/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';
import { lookup } from 'node:dns/promises';
import { GET } from '../route';
import { getCurrentUser } from '@/lib/auth';
import { encryptToken } from '@/lib/gitlab/token';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));

jest.mock('@/lib/auth', () => ({
  getCurrentUser: jest.fn(),
}));

jest.mock('@/lib/db/prisma', () => ({ __esModule: true, default: {} }));

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const mockGet = jest.fn();
const mockUser = getCurrentUser as jest.Mock;
const mockLookup = lookup as unknown as jest.Mock;
const originalFetch = global.fetch;

const GITLAB = 'https://gitlab.example.com';
const ARTIFACT_URL = `${GITLAB}/api/v4/projects/1/jobs/2/artifacts`;

function req(query = 'projectId=1&jobId=2') {
  return new NextRequest(`http://localhost/api/artifacts/download?${query}`);
}

function user(overrides: Record<string, unknown> = {}) {
  return { id: 'u1', gitlabUrl: GITLAB, gitlabToken: 'plain-token', ...overrides };
}

function ok(body = 'zipdata', headers: Record<string, string> = {}) {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'application/zip', 'content-length': String(Buffer.byteLength(body)), ...headers },
  });
}

function redirect(location: string) {
  return new Response(null, { status: 302, headers: { location } });
}

/** Headers sent on call `i`, as a plain object. */
function sentHeaders(i: number): Record<string, string> {
  return (mockGet.mock.calls[i][1] as RequestInit).headers as Record<string, string>;
}

describe('GET /api/artifacts/download', () => {
  const originalKey = process.env.TOKEN_ENCRYPTION_KEY;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockReset();
    delete process.env.TOKEN_ENCRYPTION_KEY;
    delete process.env.ALLOW_PRIVATE_ARTIFACT_REDIRECTS;
    mockUser.mockResolvedValue(user());
    mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    global.fetch = mockGet as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = originalKey;
  });

  it('rejects invalid ids', async () => {
    const res = await GET(req('projectId=1&jobId=abc'));
    expect(res.status).toBe(400);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('returns 401 without a user', async () => {
    mockUser.mockResolvedValue(null);
    const res = await GET(req());
    expect(res.status).toBe(401);
  });

  it.each([
    'file:///etc/passwd',
    'ftp://gitlab.example.com',
    'https://user:pass@gitlab.example.com',
  ])('rejects configured GitLab URL %s without calling out', async (gitlabUrl) => {
    mockUser.mockResolvedValue(user({ gitlabUrl }));
    const res = await GET(req());
    expect(res.status).toBe(400);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('downloads from the configured host with redirects disabled', async () => {
    mockGet.mockResolvedValueOnce(ok('zipdata'));
    const res = await GET(req('projectId=1&jobId=2&filename=../../evil name.zip'));

    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('zipdata');
    expect(res.headers.get('content-length')).toBe('7');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename=".._.._evil_name.zip"');

    expect(mockGet).toHaveBeenCalledTimes(1);
    const [url, config] = mockGet.mock.calls[0];
    expect(url).toBe(ARTIFACT_URL);
    expect(config.redirect).toBe('manual');
    expect(config.headers).toEqual({ 'PRIVATE-TOKEN': 'plain-token' });
  });

  it('normalises a trailing slash in the configured URL', async () => {
    mockUser.mockResolvedValue(user({ gitlabUrl: `${GITLAB}/` }));
    mockGet.mockResolvedValueOnce(ok());
    await GET(req());
    expect(mockGet.mock.calls[0][0]).toBe(ARTIFACT_URL);
  });

  it('decrypts an encrypted token before sending it', async () => {
    process.env.TOKEN_ENCRYPTION_KEY = 'test-key-for-artifact-download';
    const stored = encryptToken('secret-glpat');
    expect(stored.startsWith('tok:')).toBe(true);
    mockUser.mockResolvedValue(user({ gitlabToken: stored }));
    mockGet.mockResolvedValueOnce(ok());

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(sentHeaders(0)).toEqual({ 'PRIVATE-TOKEN': 'secret-glpat' });
  });

  it('returns 500 when an encrypted token cannot be decrypted', async () => {
    process.env.TOKEN_ENCRYPTION_KEY = 'key-a';
    const stored = encryptToken('secret');
    process.env.TOKEN_ENCRYPTION_KEY = 'key-b';
    mockUser.mockResolvedValue(user({ gitlabToken: stored }));

    const res = await GET(req());
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe('GITLAB_TOKEN_UNREADABLE');
    expect(mockGet).not.toHaveBeenCalled();
  });

  it.each([
    ['token', { gitlabToken: '' }],
    ['URL', { gitlabUrl: '' }],
  ])('returns 409 when the GitLab %s is not configured', async (_what, overrides) => {
    mockUser.mockResolvedValue(user(overrides));
    const res = await GET(req());
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('GITLAB_NOT_CONFIGURED');
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('follows a same-host redirect and keeps the token', async () => {
    mockGet
      .mockResolvedValueOnce(redirect('/api/v4/projects/1/jobs/2/artifacts/final'))
      .mockResolvedValueOnce(ok());

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(mockGet.mock.calls[1][0]).toBe(`${ARTIFACT_URL}/final`);
    expect(sentHeaders(1)).toEqual({ 'PRIVATE-TOKEN': 'plain-token' });
  });

  it('does not forward the token on a cross-host redirect (object storage)', async () => {
    const storage = 'https://storage.example.net/bucket/artifacts.zip?X-Amz-Signature=abc';
    mockGet.mockResolvedValueOnce(redirect(storage)).mockResolvedValueOnce(ok());

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(mockGet.mock.calls[1][0]).toBe(storage);
    expect(sentHeaders(1)).toEqual({});
    expect(mockGet.mock.calls[1][1].redirect).toBe('manual');
  });

  it('does not forward the token on a scheme downgrade to the same host', async () => {
    mockGet
      .mockResolvedValueOnce(redirect('http://gitlab.example.com/api/v4/projects/1/jobs/2/artifacts'))
      .mockResolvedValueOnce(ok());

    await GET(req());
    expect(sentHeaders(1)).toEqual({});
  });

  it('does not re-attach the token when a foreign host redirects back', async () => {
    mockGet
      .mockResolvedValueOnce(redirect('https://evil.example.org/x'))
      .mockResolvedValueOnce(ok());
    await GET(req());
    for (const call of mockGet.mock.calls.slice(1)) {
      expect(JSON.stringify((call[1] as RequestInit).headers)).not.toContain('plain-token');
    }
  });

  it('refuses redirects to non-http schemes', async () => {
    mockGet.mockResolvedValueOnce(redirect('file:///etc/passwd'));
    const res = await GET(req());
    expect(res.status).toBe(502);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it('stops after too many redirects', async () => {
    mockGet.mockImplementation(async () => redirect('/loop'));
    const res = await GET(req());
    expect(res.status).toBe(502);
    expect(mockGet).toHaveBeenCalledTimes(4);
  });

  it('returns 502 for a redirect without a location', async () => {
    mockGet.mockResolvedValueOnce(new Response(null, { status: 302 }));
    const res = await GET(req());
    expect(res.status).toBe(502);
  });

  it('maps GitLab 404 without leaking upstream details', async () => {
    mockGet.mockResolvedValueOnce(new Response('{"message":"internal detail"}', { status: 404 }));
    const res = await GET(req());
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe('Artifact not found');
    expect(JSON.stringify(body)).not.toContain('internal detail');
  });

  it('maps other upstream errors to 502', async () => {
    mockGet.mockResolvedValueOnce(new Response('boom', { status: 500 }));
    expect((await GET(req())).status).toBe(502);
  });

  it('returns 502 on network errors', async () => {
    mockGet.mockRejectedValueOnce(new TypeError('fetch failed'));
    const res = await GET(req());
    expect(res.status).toBe(502);
  });

  it('streams the upstream body instead of buffering it', async () => {
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        if (pulls > 3) controller.close();
        else controller.enqueue(new TextEncoder().encode(`chunk${pulls};`));
      },
    });
    const upstream = new Response(stream, {
      status: 200,
      headers: { 'content-type': 'application/octet-stream', 'content-length': '21' },
    });
    mockGet.mockResolvedValueOnce(upstream);

    const res = await GET(req());

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-length')).toBe('21');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="artifacts.zip"');
    // Nothing was read before the client consumed the response.
    expect(pulls).toBeLessThanOrEqual(1);
    expect(await res.text()).toBe('chunk1;chunk2;chunk3;');
  });

  describe('SSRF protection on redirects', () => {
    it.each([
      'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
      'http://127.0.0.1:6379/',
      'http://[::1]/x',
      'http://10.0.0.7/bucket/a.zip',
      'http://100.64.1.1/a.zip',
    ])('refuses a redirect to %s', async (target) => {
      mockGet.mockResolvedValueOnce(redirect(target));
      const res = await GET(req());
      expect(res.status).toBe(502);
      expect((await res.json()).error).toBe('GitLab returned an unsafe redirect');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('refuses a redirect to a hostname that resolves to a private address', async () => {
      mockLookup.mockResolvedValue([{ address: '172.20.0.3', family: 4 }]);
      mockGet.mockResolvedValueOnce(redirect('https://minio.internal/bucket/a.zip'));
      const res = await GET(req());
      expect(res.status).toBe(502);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('allows a GitLab on a private network and redirects that stay on it', async () => {
      const internal = 'http://10.0.0.5:8080';
      mockUser.mockResolvedValue(user({ gitlabUrl: internal }));
      mockGet
        .mockResolvedValueOnce(redirect('/api/v4/projects/1/jobs/2/artifacts/final'))
        .mockResolvedValueOnce(ok());

      const res = await GET(req());

      expect(res.status).toBe(200);
      expect(mockGet.mock.calls.map((c) => c[0])).toEqual([
        `${internal}/api/v4/projects/1/jobs/2/artifacts`,
        `${internal}/api/v4/projects/1/jobs/2/artifacts/final`,
      ]);
      expect(mockLookup).not.toHaveBeenCalled();
    });

    it('blocks a private GitLab redirecting to another private host', async () => {
      mockUser.mockResolvedValue(user({ gitlabUrl: 'http://10.0.0.5' }));
      mockGet.mockResolvedValueOnce(redirect('http://10.0.0.6/other'));
      expect((await GET(req())).status).toBe(502);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('allows private object storage with ALLOW_PRIVATE_ARTIFACT_REDIRECTS=true', async () => {
      process.env.ALLOW_PRIVATE_ARTIFACT_REDIRECTS = 'true';
      mockGet.mockResolvedValueOnce(redirect('http://10.0.0.7/bucket/a.zip')).mockResolvedValueOnce(ok());
      const res = await GET(req());
      expect(res.status).toBe(200);
      expect(sentHeaders(1)).toEqual({});
    });
  });
});
