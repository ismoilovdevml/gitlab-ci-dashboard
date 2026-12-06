import { act, fireEvent, render, screen, within } from '@testing-library/react';
import Overview, { PROJECTS_REFRESH_MS } from '../Overview';
import { useDashboardStore } from '@/store/dashboard-store';
import { GITLAB_NOT_CONFIGURED_MESSAGE } from '@/lib/gitlab-api';
import { OVERVIEW_JOB_PROJECT_LIMIT, OVERVIEW_PROJECT_LIMIT } from '@/lib/overview-data';
import { makeJob, makePipeline, makeProject } from '../__fixtures__/gitlab';

const mockApi = {
  getProjects: jest.fn(),
  getPipelines: jest.fn(),
  getProjectJobs: jest.fn(),
};
const mockGetGitLabAPIAsync = jest.fn();
jest.mock('@/lib/gitlab-api', () => ({
  ...jest.requireActual('@/lib/gitlab-api'),
  getGitLabAPIAsync: () => mockGetGitLabAPIAsync(),
}));

const flush = async (ms = 0) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    for (let i = 0; i < 30; i++) await Promise.resolve();
  });
};

let hidden = false;
function setHidden(value: boolean) {
  hidden = value;
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('Overview', () => {
  beforeAll(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    hidden = false;
    useDashboardStore.setState({
      projects: [],
      activePipelines: [],
      stats: null,
      error: null,
      isLoading: false,
      autoRefresh: true,
      refreshInterval: 10000,
      activeTab: 'overview',
    });
    mockGetGitLabAPIAsync.mockResolvedValue(mockApi);
    mockApi.getProjects.mockResolvedValue([makeProject({ id: 1, name: 'web' })]);
    mockApi.getPipelines.mockResolvedValue([
      makePipeline({ id: 100, project_id: 1, ref: 'release-1', status: 'running' }),
      makePipeline({ id: 101, project_id: 1, status: 'success' }),
      makePipeline({ id: 102, project_id: 1, status: 'failed' }),
    ]);
    mockApi.getProjectJobs.mockResolvedValue([
      makeJob({ id: 1, name: 'deploy-prod', status: 'running', pipeline: { id: 100, project_id: 1, ref: 'main', sha: 'a', status: 'running' } }),
      makeJob({ id: 2, name: 'finished-job', status: 'success' }),
    ]);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('loads projects, derives stats from the pipelines and lists active jobs', async () => {
    render(<Overview />);
    await flush();

    const state = useDashboardStore.getState();
    expect(state.projects).toHaveLength(1);
    expect(state.activePipelines.map((p) => p.id)).toEqual([100]);
    expect(state.stats).toEqual({ total: 3, running: 1, pending: 0, success: 1, failed: 1, canceled: 0 });
    expect(state.isLoading).toBe(false);
    expect(state.error).toBeNull();

    expect(screen.getByText('deploy-prod')).toBeInTheDocument();
    expect(screen.queryByText('finished-job')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Active Jobs/ })).toHaveTextContent('1');
    expect(mockApi.getPipelines).toHaveBeenCalledWith(1, 1, 20, expect.objectContaining({ force: true }));
    expect(mockApi.getProjectJobs).toHaveBeenCalledWith(1, ['running', 'pending'], 20, expect.anything());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('polls at the configured interval without refetching projects, and stops on unmount', async () => {
    const { unmount } = render(<Overview />);
    await flush();
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(1);

    await flush(10000);
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(2);

    await flush(10000);
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(3);
    expect(mockApi.getProjects).toHaveBeenCalledTimes(1);

    unmount();
    await flush(30000);
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(3);
  });

  it('refreshes the project list on a slower cadence', async () => {
    render(<Overview />);
    await flush();
    expect(mockApi.getProjects).toHaveBeenCalledTimes(1);

    for (let t = 0; t < PROJECTS_REFRESH_MS; t += 10000) await flush(10000);

    expect(mockApi.getProjects).toHaveBeenCalledTimes(2);
    expect(mockApi.getProjects).toHaveBeenLastCalledWith(1, 50, expect.objectContaining({ force: true }));
  });

  it('reuses projects already in the store', async () => {
    useDashboardStore.setState({ projects: [makeProject({ id: 1, name: 'web' })] });
    render(<Overview />);
    await flush();

    expect(mockApi.getProjects).not.toHaveBeenCalled();
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(1);
  });

  it('loads once and shows Paused when auto refresh is off', async () => {
    useDashboardStore.setState({ autoRefresh: false });
    render(<Overview />);
    await flush();
    await flush(60000);

    expect(mockApi.getPipelines).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('refresh-indicator')).toHaveTextContent('Paused');
  });

  it('shows the live interval when auto refresh is on', async () => {
    render(<Overview />);
    await flush();
    expect(screen.getByTestId('refresh-indicator')).toHaveTextContent('Live • 10s');
  });

  it('restarts polling when the interval changes', async () => {
    render(<Overview />);
    await flush();
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(1);

    await act(async () => {
      useDashboardStore.setState({ refreshInterval: 5000 });
    });
    await flush();
    // Changing the interval reloads right away, then every 5s.
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(2);

    await flush(5000);
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(3);
  });

  it('pauses polling while the tab is hidden and refreshes when it is visible again', async () => {
    render(<Overview />);
    await flush();
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(1);

    await act(async () => setHidden(true));
    await flush(60000);
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(1);

    await act(async () => setHidden(false));
    await flush();
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(2);

    await flush(10000);
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(3);
  });

  it('lets a slow cycle finish instead of aborting it on the next tick', async () => {
    let seenSignal: AbortSignal | undefined;
    let resolveSlow: ((value: unknown) => void) | undefined;
    const pipelines = await mockApi.getPipelines();
    mockApi.getPipelines.mockClear();
    mockApi.getPipelines.mockImplementationOnce((_id: number, _page: number, _per: number, options: { signal?: AbortSignal }) => {
      seenSignal = options.signal;
      return new Promise((resolve) => { resolveSlow = resolve; });
    });
    render(<Overview />);
    await flush();
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(1);

    // Two ticks pass while the first cycle is still waiting on GitLab.
    await flush(20000);
    expect(seenSignal?.aborted).toBe(false);
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(1);

    resolveSlow?.(pipelines);
    await flush();
    await flush(10000);
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(2);
  });

  it('aborts the in-flight requests on unmount', async () => {
    let seenSignal: AbortSignal | undefined;
    mockApi.getPipelines.mockImplementation((_id: number, _page: number, _per: number, options: { signal?: AbortSignal }) => {
      seenSignal = options.signal;
      return new Promise(() => undefined);
    });
    const { unmount } = render(<Overview />);
    await flush();
    expect(seenSignal?.aborted).toBe(false);

    unmount();
    expect(seenSignal?.aborted).toBe(true);
    expect(useDashboardStore.getState().isLoading).toBe(false);
  });

  it('shows the error in an alert, with dashes instead of zeros, and retries', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockGetGitLabAPIAsync.mockRejectedValueOnce(new Error('GitLab unreachable'));

    render(<Overview />);
    await flush();

    expect(useDashboardStore.getState().error).toBe('GitLab unreachable');
    expect(useDashboardStore.getState().isLoading).toBe(false);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Could not load overview data');
    expect(alert).toHaveTextContent('GitLab unreachable');
    expect(screen.getAllByText('—')).toHaveLength(5);

    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await flush();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(useDashboardStore.getState().stats?.total).toBe(3);
  });

  it('explains a missing GitLab connection and links to settings', async () => {
    mockGetGitLabAPIAsync.mockRejectedValue(new Error(GITLAB_NOT_CONFIGURED_MESSAGE));

    render(<Overview />);
    await flush();

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('GitLab is not connected');
    fireEvent.click(within(alert).getByRole('button', { name: 'Open settings' }));
    expect(useDashboardStore.getState().activeTab).toBe('settings');
  });

  it('shows an error, not zeros, when every pipelines request fails', async () => {
    mockApi.getPipelines.mockRejectedValue(new Error('Request failed with status code 502'));

    render(<Overview />);
    await flush();

    expect(screen.getByRole('alert')).toHaveTextContent('Request failed with status code 502');
    expect(screen.getAllByText('—')).toHaveLength(5);
  });

  it('warns when only some projects could be loaded', async () => {
    mockApi.getProjects.mockResolvedValue([makeProject({ id: 1 }), makeProject({ id: 2 })]);
    mockApi.getPipelines.mockImplementation(async (id: number) => {
      if (id === 2) throw new Error('500');
      return [makePipeline({ id: 101, project_id: 1, status: 'success' })];
    });

    render(<Overview />);
    await flush();

    expect(screen.getByRole('alert')).toHaveTextContent('1 of 2 requests failed');
    expect(useDashboardStore.getState().stats?.total).toBe(1);
  });

  it('stays within the request budget for one refresh cycle', async () => {
    const projects = Array.from({ length: 50 }, (_, i) => makeProject({ id: i + 1 }));
    mockApi.getProjects.mockResolvedValue(projects);
    mockApi.getPipelines.mockImplementation(async (id: number) => [
      makePipeline({ id: id * 100, project_id: id, status: 'running' }),
      makePipeline({ id: id * 100 + 1, project_id: id, status: 'success' }),
    ]);
    mockApi.getProjectJobs.mockResolvedValue([]);

    render(<Overview />);
    await flush();

    const firstCycle = mockApi.getProjects.mock.calls.length + mockApi.getPipelines.mock.calls.length + mockApi.getProjectJobs.mock.calls.length;
    expect(mockApi.getPipelines).toHaveBeenCalledTimes(OVERVIEW_PROJECT_LIMIT);
    expect(mockApi.getProjectJobs).toHaveBeenCalledTimes(OVERVIEW_JOB_PROJECT_LIMIT);
    expect(firstCycle).toBe(1 + OVERVIEW_PROJECT_LIMIT + OVERVIEW_JOB_PROJECT_LIMIT);

    jest.clearAllMocks();
    await flush(10000);
    const nextCycle = mockApi.getProjects.mock.calls.length + mockApi.getPipelines.mock.calls.length + mockApi.getProjectJobs.mock.calls.length;
    expect(nextCycle).toBe(OVERVIEW_PROJECT_LIMIT + OVERVIEW_JOB_PROJECT_LIMIT);
  });
});
