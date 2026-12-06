import { renderHook, waitFor } from '@testing-library/react';
import axios from 'axios';
import { loadStoredPreferences, useConfigLoader } from '../useConfigLoader';
import { useDashboardStore } from '@/store/dashboard-store';
import { logger } from '@/lib/logger';

jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const mockGet = axios.get as jest.Mock;

const DEFAULTS = {
  theme: 'light' as const,
  autoRefresh: true,
  refreshInterval: 10000,
  notifyPipelineFailures: false,
  notifyPipelineSuccess: true,
};

describe('useConfigLoader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useDashboardStore.setState(DEFAULTS);
  });

  it('applies the loaded config to the store without console output', async () => {
    const consoleLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    mockGet.mockResolvedValue({
      data: { autoRefresh: false, refreshInterval: 30, notifyPipelineFailures: true, notifyPipelineSuccess: false, theme: 'dark' },
    });

    renderHook(() => useConfigLoader());

    await waitFor(() => expect(useDashboardStore.getState().theme).toBe('dark'));
    expect(mockGet).toHaveBeenCalledWith('/api/config');
    expect(useDashboardStore.getState()).toMatchObject({
      autoRefresh: false,
      refreshInterval: 30,
      notifyPipelineFailures: true,
      notifyPipelineSuccess: false,
    });
    expect(consoleLog).not.toHaveBeenCalled();
    consoleLog.mockRestore();
  });

  it('ignores malformed fields', async () => {
    mockGet.mockResolvedValue({ data: { theme: 'neon', refreshInterval: '5', autoRefresh: null } });

    await loadStoredPreferences();

    expect(useDashboardStore.getState()).toMatchObject(DEFAULTS);
  });

  it('logs a failure through the logger', async () => {
    mockGet.mockRejectedValue(new Error('network down'));

    renderHook(() => useConfigLoader());

    await waitFor(() => expect(logger.error).toHaveBeenCalledWith(
      'Failed to load config from database',
      { error: 'network down' }
    ));
    expect(useDashboardStore.getState().theme).toBe('light');
  });

  it('shares one request between concurrent callers and fetches again later', async () => {
    mockGet.mockResolvedValue({ data: { theme: 'dark' } });

    const [a, b] = await Promise.all([loadStoredPreferences(), loadStoredPreferences()]);
    expect(a).toBe(true);
    expect(b).toBe(true);
    expect(mockGet).toHaveBeenCalledTimes(1);

    // A later mount (e.g. after signing in as someone else) loads fresh data.
    await loadStoredPreferences();
    expect(mockGet).toHaveBeenCalledTimes(2);
  });
});
