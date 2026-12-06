import { act, renderHook } from '@testing-library/react';
import axios from 'axios';
import { useUserPreferences } from '../useUserPreferences';
import { useConfigLoader } from '../useConfigLoader';
import { useDashboardStore } from '@/store/dashboard-store';

jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn() } }));
jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock('@/lib/api/csrf-client', () => ({
  CSRF_HEADER: 'x-csrf-token',
  getCsrfToken: () => Promise.resolve('csrf-test'),
  peekCsrfToken: () => 'csrf-test',
  withCsrf: <T,>(request: (headers: Record<string, string>) => Promise<T>) =>
    request({ 'x-csrf-token': 'csrf-test' }),
}));

const mockGet = axios.get as jest.Mock;
const mockPut = axios.put as jest.Mock;

const DB_PREFS = {
  theme: 'dark',
  autoRefresh: true,
  refreshInterval: 10000,
  notifyPipelineFailures: true,
  notifyPipelineSuccess: false,
};

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Lets pending promise callbacks (load, save loop) run. */
async function flushPromises() {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await flushPromises();
}

describe('useUserPreferences', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    useDashboardStore.setState({ ...DB_PREFS, theme: 'light' });
    mockGet.mockResolvedValue({ data: DB_PREFS });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('loads preferences once when the dashboard uses both hooks', async () => {
    renderHook(() => {
      useConfigLoader();
      useUserPreferences();
    });
    await flushPromises();

    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(useDashboardStore.getState().theme).toBe('dark');
  });

  it('does not write the freshly loaded values back to the database', async () => {
    renderHook(() => useUserPreferences());
    await flushPromises();
    await advance(2000);

    expect(mockPut).not.toHaveBeenCalled();
  });

  it('saves a change after the debounce', async () => {
    mockPut.mockResolvedValue({ data: {} });
    renderHook(() => useUserPreferences());
    await flushPromises();

    act(() => useDashboardStore.getState().setTheme('light'));
    await advance(999);
    expect(mockPut).not.toHaveBeenCalled();
    await advance(1);

    expect(mockPut).toHaveBeenCalledTimes(1);
    expect(mockPut).toHaveBeenCalledWith(
      '/api/user/preferences',
      { ...DB_PREFS, theme: 'light' },
      { withCredentials: true, headers: { 'x-csrf-token': 'csrf-test' } },
    );
  });

  it('queues a change made while a save is in flight and saves the latest value afterwards', async () => {
    const firstSave = deferred<unknown>();
    mockPut.mockReturnValueOnce(firstSave.promise).mockResolvedValue({ data: {} });
    renderHook(() => useUserPreferences());
    await flushPromises();

    act(() => useDashboardStore.getState().setTheme('light'));
    await advance(1000);
    expect(mockPut).toHaveBeenCalledTimes(1);

    // Two more changes while the first save is still running.
    act(() => useDashboardStore.getState().setAutoRefresh(false));
    await advance(1000);
    act(() => useDashboardStore.getState().setRefreshInterval(30000));
    await advance(1000);
    expect(mockPut).toHaveBeenCalledTimes(1);

    firstSave.resolve({ data: {} });
    await flushPromises();

    expect(mockPut).toHaveBeenCalledTimes(2);
    expect(mockPut.mock.calls[1][1]).toEqual({
      ...DB_PREFS,
      theme: 'light',
      autoRefresh: false,
      refreshInterval: 30000,
    });
  });

  it('sends a change still inside the debounce with a keepalive request when the page is hidden', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true });
    const originalFetch = global.fetch;
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      renderHook(() => useUserPreferences());
      await flushPromises();

      act(() => useDashboardStore.getState().setTheme('light'));
      await advance(200);
      window.dispatchEvent(new Event('pagehide'));

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('/api/user/preferences');
      expect(init).toMatchObject({ method: 'PUT', keepalive: true });
      expect(init.headers).toMatchObject({ 'x-csrf-token': 'csrf-test' });
      expect(JSON.parse(init.body)).toEqual({ ...DB_PREFS, theme: 'light' });

      // Nothing is sent twice: the debounced save sees the value as saved.
      await advance(1000);
      expect(mockPut).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('sends nothing on page hide when everything is saved', async () => {
    const fetchMock = jest.fn();
    const originalFetch = global.fetch;
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      renderHook(() => useUserPreferences());
      await flushPromises();
      window.dispatchEvent(new Event('pagehide'));
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
    }
  });
});
