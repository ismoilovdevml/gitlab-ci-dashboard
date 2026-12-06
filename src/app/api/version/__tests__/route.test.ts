/**
 * @jest-environment node
 */
import packageJson from '../../../../../package.json';
import { GET } from '../route';

jest.mock('@/lib/logger', () => ({
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const fetchMock = jest.fn();
const originalFetch = global.fetch;

describe('GET /api/version', () => {
  beforeAll(() => {
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  afterAll(() => {
    global.fetch = originalFetch;
  });
  beforeEach(() => fetchMock.mockReset());

  it('bounds the GitHub request with a timeout signal', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ tag_name: 'v999.0.0', html_url: 'u', published_at: 'p', body: 'b' }))
    );

    const res = await GET();
    const body = await res.json();

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(body).toMatchObject({ currentVersion: packageJson.version, latestVersion: '999.0.0', updateAvailable: true });
  });

  it.each([
    ['times out', () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))],
    ['returns a non-2xx status', () => Promise.resolve(new Response('rate limited', { status: 403 }))],
    ['returns an unexpected payload', () => Promise.resolve(new Response(JSON.stringify({ message: 'x' })))],
  ])('answers 200 without an update when GitHub %s', async (_label, impl) => {
    fetchMock.mockImplementation(impl);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      currentVersion: packageJson.version,
      latestVersion: packageJson.version,
      updateAvailable: false,
      error: 'Failed to check for updates',
    });
  });
});
