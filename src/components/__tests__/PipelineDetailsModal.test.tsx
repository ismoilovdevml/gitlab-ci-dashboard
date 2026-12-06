import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import PipelineDetailsModal from '../PipelineDetailsModal';
import { useDashboardStore } from '@/store/dashboard-store';
import { deferred, makeJob, makePipeline } from '../__fixtures__/gitlab';
import type { Job } from '@/lib/gitlab-api';

const mockGetPipelineJobs = jest.fn();
const mockRetryJob = jest.fn();
const mockPlayJob = jest.fn();
const mockGetPipeline = jest.fn();
const mockRetryPipeline = jest.fn();
const mockCancelPipeline = jest.fn();
const mockGetJobTrace = jest.fn();
jest.mock('@/lib/gitlab-api', () => ({
  getGitLabAPIAsync: jest.fn(() =>
    Promise.resolve({
      getPipelineJobs: mockGetPipelineJobs,
      retryJob: mockRetryJob,
      playJob: mockPlayJob,
      getPipeline: mockGetPipeline,
      retryPipeline: mockRetryPipeline,
      cancelPipeline: mockCancelPipeline,
      getJobTrace: mockGetJobTrace,
    })
  ),
}));

describe('PipelineDetailsModal', () => {
  const pipeline = makePipeline({ id: 100, project_id: 1 });

  beforeEach(() => {
    jest.clearAllMocks();
    useDashboardStore.setState({ notifications: [] });
  });

  it('shows the loading state until the pipeline jobs arrive', async () => {
    const request = deferred<Job[]>();
    mockGetPipelineJobs.mockReturnValue(request.promise);

    render(<PipelineDetailsModal pipeline={pipeline} projectId={1} onClose={jest.fn()} />);

    expect(screen.getByText('Loading jobs...')).toBeInTheDocument();
    expect(screen.queryByText('No Jobs Found')).not.toBeInTheDocument();

    await act(async () => request.resolve([makeJob({ id: 1, name: 'compile', status: 'success' })]));

    expect(await screen.findByText('Pipeline Jobs (1)')).toBeInTheDocument();
    expect(screen.queryByText('Loading jobs...')).not.toBeInTheDocument();
    expect(mockGetPipelineJobs).toHaveBeenCalledWith(1, 100);
  });

  it('shows the empty state when the pipeline has no jobs or the request fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockGetPipelineJobs.mockRejectedValue(new Error('boom'));

    render(<PipelineDetailsModal pipeline={pipeline} projectId={1} onClose={jest.fn()} />);

    expect(await screen.findByText('No Jobs Found')).toBeInTheDocument();
    jest.restoreAllMocks();
  });

  it('reloads the jobs, with the loading state, after a job is retried', async () => {
    mockGetPipelineJobs.mockResolvedValueOnce([makeJob({ id: 1, name: 'compile', status: 'failed' })]);
    mockRetryJob.mockResolvedValue({});

    render(<PipelineDetailsModal pipeline={pipeline} projectId={1} onClose={jest.fn()} />);
    expect(await screen.findByText('Pipeline Jobs (1)')).toBeInTheDocument();

    const reload = deferred<Job[]>();
    mockGetPipelineJobs.mockReturnValueOnce(reload.promise);
    fireEvent.click(screen.getByTitle('Retry job'));

    await waitFor(() => expect(mockRetryJob).toHaveBeenCalledWith(1, 1));
    expect(await screen.findByText('Loading jobs...')).toBeInTheDocument();

    await act(async () =>
      reload.resolve([
        makeJob({ id: 1, name: 'compile', status: 'running' }),
        makeJob({ id: 2, name: 'lint', status: 'success' }),
      ])
    );

    expect(await screen.findByText('Pipeline Jobs (2)')).toBeInTheDocument();
    expect(mockGetPipelineJobs).toHaveBeenCalledTimes(2);
    expect(useDashboardStore.getState().notifications[0]).toMatchObject({
      type: 'success',
      title: 'Job Retrying',
    });
  });

  it('plays a manual job and reloads the jobs', async () => {
    mockGetPipelineJobs.mockResolvedValue([makeJob({ id: 9, name: 'deploy', status: 'manual' })]);
    mockPlayJob.mockResolvedValue({});

    render(<PipelineDetailsModal pipeline={pipeline} projectId={1} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByTitle('Run job'));

    await waitFor(() => expect(mockPlayJob).toHaveBeenCalledWith(1, 9));
    expect(mockRetryJob).not.toHaveBeenCalled();
    await waitFor(() => expect(mockGetPipelineJobs).toHaveBeenCalledTimes(2));
    expect(useDashboardStore.getState().notifications[0]).toMatchObject({
      type: 'success',
      title: 'Job Started',
    });
  });
  describe('pipeline actions', () => {
    // jsdom does not implement navigation, so a reload shows up as a "Not implemented" error.
    let consoleError: jest.SpyInstance;
    beforeEach(() => {
      consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
      const navigation = consoleError.mock.calls.flat().map(String).filter((m) => /navigation/i.test(m));
      expect(navigation).toEqual([]);
      consoleError.mockRestore();
    });

    it('refetches the pipeline and its jobs after a retry instead of reloading the page', async () => {
      const failed = makePipeline({ id: 100, project_id: 1, status: 'failed' });
      mockGetPipelineJobs.mockResolvedValueOnce([makeJob({ id: 1, name: 'compile', status: 'failed' })]);
      mockRetryPipeline.mockResolvedValue({});
      mockGetPipeline.mockResolvedValue({ ...failed, status: 'running' });
      const onPipelineChange = jest.fn();

      render(<PipelineDetailsModal pipeline={failed} projectId={1} onClose={jest.fn()} onPipelineChange={onPipelineChange} />);
      expect(await screen.findByText('Pipeline Jobs (1)')).toBeInTheDocument();

      mockGetPipelineJobs.mockResolvedValueOnce([
        makeJob({ id: 1, name: 'compile', status: 'running' }),
        makeJob({ id: 2, name: 'lint', status: 'pending' }),
      ]);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

      expect(await screen.findByText('Pipeline Jobs (2)')).toBeInTheDocument();
      expect(mockRetryPipeline).toHaveBeenCalledWith(1, 100);
      expect(mockGetPipeline).toHaveBeenCalledWith(1, 100);
      expect(onPipelineChange).toHaveBeenCalledWith(expect.objectContaining({ id: 100, status: 'running' }));
      // The header follows the refetched status: retry is gone, cancel is offered.
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
      expect(useDashboardStore.getState().notifications[0]).toMatchObject({ title: 'Pipeline Retrying' });
    });

    it('refetches after a cancel', async () => {
      const running = makePipeline({ id: 100, project_id: 1, status: 'running' });
      mockGetPipelineJobs.mockResolvedValue([makeJob({ id: 1, status: 'running' })]);
      mockCancelPipeline.mockResolvedValue({});
      mockGetPipeline.mockResolvedValue({ ...running, status: 'canceled' });

      render(<PipelineDetailsModal pipeline={running} projectId={1} onClose={jest.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument());
      expect(mockCancelPipeline).toHaveBeenCalledWith(1, 100);
      expect(mockGetPipelineJobs).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Canceled')).toBeInTheDocument();
    });
  });

  it('opens the log of a job that has no output yet', async () => {
    mockGetPipelineJobs.mockResolvedValue([makeJob({ id: 7, name: 'deploy', status: 'success' })]);
    mockGetJobTrace.mockResolvedValue('');

    render(<PipelineDetailsModal pipeline={pipeline} projectId={1} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByTitle('View logs'));

    expect(await screen.findByText('Job Logs: deploy')).toBeInTheDocument();
    expect(screen.getByText('No log output yet')).toBeInTheDocument();
    expect(mockGetJobTrace).toHaveBeenCalledWith(1, 7);
  });
});
