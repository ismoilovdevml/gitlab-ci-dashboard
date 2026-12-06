import { createTaskQueue, getStarredProjectIds, isNotModifiedError } from '../gitlab-extra';

function response(body: unknown, headers: Record<string, string> = {}, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('getStarredProjectIds', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  it('asks the proxy for starred projects and follows pages', async () => {
    fetchMock
      .mockResolvedValueOnce(
        response([{ id: 1 }, { id: 2 }], {
          link: '</api/gitlab/v4/projects?page=2&per_page=100&simple=true&starred=true>; rel="next"',
          'x-next-page': '2',
        })
      )
      .mockResolvedValueOnce(response([{ id: 5 }], { 'x-next-page': '' }));

    await expect(getStarredProjectIds()).resolves.toEqual(new Set([1, 2, 5]));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const url = new URL(fetchMock.mock.calls[0][0], 'http://x');
    expect(url.pathname).toBe('/api/gitlab/v4/projects');
    expect(url.searchParams.get('starred')).toBe('true');
    expect(url.searchParams.get('simple')).toBe('true');
  });

  it('returns null when the proxy dropped the starred filter', async () => {
    fetchMock.mockResolvedValueOnce(
      response([{ id: 1 }], { link: '</api/gitlab/v4/projects?page=1&per_page=100&simple=true>; rel="first"' })
    );
    await expect(getStarredProjectIds()).resolves.toBeNull();
  });

  it('returns null on an error response', async () => {
    fetchMock.mockResolvedValueOnce(response({ error: 'nope' }, {}, 403));
    await expect(getStarredProjectIds()).resolves.toBeNull();
  });
});

describe('isNotModifiedError', () => {
  it('recognises a 304 relayed by the proxy as a refused redirect', () => {
    expect(isNotModifiedError({ response: { status: 502, data: { code: 'GITLAB_REDIRECT' } } })).toBe(true);
    expect(isNotModifiedError({ response: { status: 304 } })).toBe(true);
    expect(isNotModifiedError({ response: { status: 502, data: { code: 'GITLAB_UNREACHABLE' } } })).toBe(false);
    expect(isNotModifiedError(new Error('x'))).toBe(false);
    expect(isNotModifiedError(null)).toBe(false);
  });
});

describe('createTaskQueue', () => {
  it('limits concurrency and drops queued tasks on clear', async () => {
    const queue = createTaskQueue(2);
    const releases: Array<() => void> = [];
    let started = 0;
    const task = () =>
      new Promise<void>((resolve) => {
        started++;
        releases.push(resolve);
      });

    for (let i = 0; i < 5; i++) queue.push(task);
    expect(started).toBe(2);

    releases[0]();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toBe(3);

    queue.clear();
    releases.slice(1).forEach((r) => r());
    await new Promise((r) => setTimeout(r, 0));
    expect(started).toBe(3);
  });
});
