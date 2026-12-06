import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import AlertHistory from '../AlertHistory';
import { useDashboardStore } from '@/store/dashboard-store';
import { deferred } from '../__fixtures__/gitlab';

const mockCsrfFetch = jest.fn();
jest.mock('@/lib/api/csrf-client', () => ({
  csrfFetch: (...args: unknown[]) => mockCsrfFetch(...args),
}));

interface Entry {
  id: string;
  projectName: string;
}

const entry = (id: string, projectName: string) => ({
  id,
  projectName,
  pipelineId: 1,
  status: 'failed',
  channel: 'slack',
  message: `Pipeline failed in ${projectName}`,
  sent: true,
  error: null,
  createdAt: new Date().toISOString(),
});

const analytics = {
  summary: { totalAlerts: 1234, successfulAlerts: 1200, failedAlerts: 34, successRate: 97.2 },
  channelStats: {},
  statusStats: {},
  projectStats: [],
  timeSeries: [],
};

const jsonResponse = (body: unknown, status = 200) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response);

describe('AlertHistory', () => {
  const originalFetch = global.fetch;
  let historyPages: Array<{ data: Entry[]; pagination: { hasMore: boolean; nextCursor: string | null } }>;
  const fetchMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    useDashboardStore.setState({ notifications: [] });
    historyPages = [{ data: [entry('a', 'web')], pagination: { hasMore: false, nextCursor: null } }];
    fetchMock.mockImplementation((url: string) => {
      if (url.startsWith('/api/history/analytics')) return jsonResponse(analytics);
      if (url.startsWith('/api/history?')) return jsonResponse(historyPages.shift() ?? { data: [], pagination: { hasMore: false, nextCursor: null } });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  const historyUrls = () =>
    fetchMock.mock.calls.map(([u]) => u as string).filter((u) => u.startsWith('/api/history?'));

  it('loads history and analytics on mount', async () => {
    render(<AlertHistory />);

    expect(screen.getByText('Loading history...')).toBeInTheDocument();
    expect(await screen.findByText('Pipeline failed in web')).toBeInTheDocument();
    expect(await screen.findByText('1,234')).toBeInTheDocument();
    expect(historyUrls()).toEqual(['/api/history?limit=50']);
    expect(fetchMock).toHaveBeenCalledWith('/api/history/analytics?days=30');
  });

  it('reloads with the new filters and shows the loading state meanwhile', async () => {
    render(<AlertHistory />);
    expect(await screen.findByText('Pipeline failed in web')).toBeInTheDocument();

    const pending = deferred<Response>();
    fetchMock.mockImplementation((url: string) =>
      url.startsWith('/api/history?') ? pending.promise : jsonResponse(analytics)
    );

    fireEvent.change(screen.getByPlaceholderText('Search by project name...'), { target: { value: 'api' } });

    // The stale list stays visible (as before), but the analytics cards are hidden while loading.
    await waitFor(() => expect(screen.queryByText('1,234')).not.toBeInTheDocument());
    await waitFor(() => expect(historyUrls()).toContain('/api/history?limit=50&search=api'));

    await act(async () => {
      pending.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: [entry('b', 'api')], pagination: { hasMore: false, nextCursor: null } }),
      } as Response);
    });

    expect(await screen.findByText('Pipeline failed in api')).toBeInTheDocument();
    expect(screen.queryByText('Pipeline failed in web')).not.toBeInTheDocument();
    expect(await screen.findByText('1,234')).toBeInTheDocument();
  });

  it('passes status and channel filters to the API', async () => {
    render(<AlertHistory />);
    await screen.findByText('Pipeline failed in web');

    fireEvent.click(screen.getByRole('button', { name: /filters/i }));
    fireEvent.change(screen.getByDisplayValue('All Status'), { target: { value: 'failed' } });
    fireEvent.change(screen.getByDisplayValue('All Channels'), { target: { value: 'slack' } });

    await waitFor(() =>
      expect(historyUrls()).toContain('/api/history?limit=50&status=failed&channel=slack')
    );
  });

  it('appends the next page on "Load More"', async () => {
    historyPages = [
      { data: [entry('a', 'web')], pagination: { hasMore: true, nextCursor: 'cursor-1' } },
      { data: [entry('b', 'api')], pagination: { hasMore: false, nextCursor: null } },
    ];
    render(<AlertHistory />);

    fireEvent.click(await screen.findByRole('button', { name: 'Load More' }));

    expect(await screen.findByText('Pipeline failed in api')).toBeInTheDocument();
    expect(screen.getByText('Pipeline failed in web')).toBeInTheDocument();
    expect(historyUrls()).toEqual(['/api/history?limit=50', '/api/history?limit=50&cursor=cursor-1']);
    expect(screen.queryByRole('button', { name: 'Load More' })).not.toBeInTheDocument();
  });

  it('notifies when history cannot be loaded', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchMock.mockImplementation((url: string) =>
      url.startsWith('/api/history?') ? Promise.reject(new Error('down')) : jsonResponse(analytics)
    );

    render(<AlertHistory />);

    await waitFor(() =>
      expect(useDashboardStore.getState().notifications).toEqual([
        expect.objectContaining({ type: 'error', title: 'Error', message: 'Failed to load history' }),
      ])
    );
    expect(await screen.findByText('No Alert History')).toBeInTheDocument();
  });

  it('deletes an entry through the CSRF-protected API and refreshes analytics', async () => {
    mockCsrfFetch.mockResolvedValue({ ok: true });
    render(<AlertHistory />);
    await screen.findByText('Pipeline failed in web');
    const analyticsCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).startsWith('/api/history/analytics')).length;
    const before = analyticsCalls();

    const row = screen.getByText('Pipeline failed in web').closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Delete alert' }));

    await waitFor(() => expect(screen.queryByText('Pipeline failed in web')).not.toBeInTheDocument());
    expect(mockCsrfFetch).toHaveBeenCalledWith('/api/history?id=a', { method: 'DELETE' });
    expect(analyticsCalls()).toBe(before + 1);
    expect(useDashboardStore.getState().notifications).toEqual([
      expect.objectContaining({ type: 'success', title: 'Success', message: 'Item deleted successfully' }),
    ]);
  });

  it('debounces the search so typing does not query on every keystroke', async () => {
    render(<AlertHistory />);
    await screen.findByText('Pipeline failed in web');
    const analyticsCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).startsWith('/api/history/analytics')).length;
    const before = { history: historyUrls().length, analytics: analyticsCalls() };

    jest.useFakeTimers();
    try {
      const box = screen.getByPlaceholderText('Search by project name...');
      for (const value of ['a', 'ap', 'api']) {
        fireEvent.change(box, { target: { value } });
        act(() => {
          jest.advanceTimersByTime(100);
        });
      }
      expect(historyUrls()).toHaveLength(before.history);

      act(() => {
        jest.advanceTimersByTime(300);
      });
    } finally {
      jest.useRealTimers();
    }

    await waitFor(() => expect(historyUrls()).toHaveLength(before.history + 1));
    expect(historyUrls().at(-1)).toBe('/api/history?limit=50&search=api');
    expect(analyticsCalls()).toBe(before.analytics + 1);
  });

  it('shows a danger alert instead of crashing when the history API returns an error', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchMock.mockImplementation((url: string) =>
      url.startsWith('/api/history?') ? jsonResponse({ error: 'Forbidden' }, 403) : jsonResponse(analytics)
    );

    render(<AlertHistory />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load alert history');
    expect(alert).toHaveTextContent('Forbidden');
    expect(screen.getByText('No Alert History')).toBeInTheDocument();
  });

  it('shows a danger alert when analytics fail with a server error', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchMock.mockImplementation((url: string) =>
      url.startsWith('/api/history/analytics')
        ? jsonResponse({ error: 'Internal error' }, 500)
        : jsonResponse({ data: [entry('a', 'web')], pagination: { hasMore: false, nextCursor: null } })
    );

    render(<AlertHistory />);

    expect(await screen.findByText('Pipeline failed in web')).toBeInTheDocument();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load alert analytics');
    expect(alert).toHaveTextContent('Internal error');
  });

  it('keeps the entry and reports an error when DELETE fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCsrfFetch.mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({ error: 'Database down' }) });
    render(<AlertHistory />);
    const row = (await screen.findByText('Pipeline failed in web')).closest('li') as HTMLElement;

    fireEvent.click(within(row).getByRole('button', { name: 'Delete alert' }));

    await waitFor(() => expect(useDashboardStore.getState().notifications).toHaveLength(1));
    expect(useDashboardStore.getState().notifications[0]).toEqual(
      expect.objectContaining({ type: 'error', message: 'Failed to delete item: Database down' })
    );
    expect(screen.getByText('Pipeline failed in web')).toBeInTheDocument();
  });

  it('only reports "cleared successfully" when the clear request succeeds', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    mockCsrfFetch.mockResolvedValue({ ok: false, status: 403, json: () => Promise.resolve({ error: 'Forbidden' }) });
    render(<AlertHistory />);
    await screen.findByText('Pipeline failed in web');

    fireEvent.click(screen.getByRole('button', { name: 'Clear All' }));

    await waitFor(() => expect(useDashboardStore.getState().notifications).toHaveLength(1));
    expect(useDashboardStore.getState().notifications[0]).toEqual(
      expect.objectContaining({ type: 'error', message: 'Failed to clear history: Forbidden' })
    );
    expect(screen.getByText('Pipeline failed in web')).toBeInTheDocument();
    expect(mockCsrfFetch).toHaveBeenCalledWith('/api/history', { method: 'DELETE' });
  });

  it('clears the list and confirms when the clear request succeeds', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    mockCsrfFetch.mockResolvedValue({ ok: true, status: 200 });
    render(<AlertHistory />);
    await screen.findByText('Pipeline failed in web');

    fireEvent.click(screen.getByRole('button', { name: 'Clear All' }));

    expect(await screen.findByText('No Alert History')).toBeInTheDocument();
    expect(useDashboardStore.getState().notifications).toEqual([
      expect.objectContaining({ type: 'success', message: 'History cleared successfully' }),
    ]);
  });
});
