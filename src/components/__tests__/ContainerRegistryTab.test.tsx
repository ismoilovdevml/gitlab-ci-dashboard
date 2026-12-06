import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import ContainerRegistryTab from '../ContainerRegistryTab';
import { useDashboardStore } from '@/store/dashboard-store';
import { deferred, makeProject, makeRepository } from '../__fixtures__/gitlab';
import type { ContainerRepository, ContainerTag } from '@/lib/gitlab-api';

function makeTag(overrides: Partial<ContainerTag> = {}): ContainerTag {
  return {
    name: 'latest',
    path: 'group/project-1/image-5:latest',
    location: 'registry.example.com/group/project-1/image-5:latest',
    revision: 'abcdef',
    short_revision: 'abcdef',
    digest: 'sha256:abc',
    created_at: new Date().toISOString(),
    total_size: 1024,
    ...overrides,
  };
}

const mockApi = {
  getProjects: jest.fn(),
  getAllContainerRepositories: jest.fn(),
  getContainerTags: jest.fn(),
  deleteContainerRepository: jest.fn(),
};
jest.mock('@/lib/gitlab-api', () => ({
  getGitLabAPIAsync: jest.fn(() => Promise.resolve(mockApi)),
}));

describe('ContainerRegistryTab', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useDashboardStore.setState({ notifications: [] });
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockResolvedValue(undefined) } });
    mockApi.getProjects.mockResolvedValue([]);
  });

  it('shows the loading state until the repositories arrive', async () => {
    const request = deferred<ContainerRepository[]>();
    mockApi.getAllContainerRepositories.mockReturnValue(request.promise);

    render(<ContainerRegistryTab />);
    expect(screen.getByText('Loading container registries...')).toBeInTheDocument();

    await act(async () => request.resolve([makeRepository({ id: 5, name: 'backend' })]));

    expect(await screen.findByText('backend')).toBeInTheDocument();
    expect(screen.queryByText('Loading container registries...')).not.toBeInTheDocument();
  });

  it('shows the empty state when loading fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockApi.getAllContainerRepositories.mockRejectedValue(new Error('boom'));

    render(<ContainerRegistryTab />);

    expect(await screen.findByText('No Container Registries Found')).toBeInTheDocument();
    jest.restoreAllMocks();
  });

  it('copies the pull command and notifies', async () => {
    mockApi.getAllContainerRepositories.mockResolvedValue([
      makeRepository({ id: 5, name: 'backend', location: 'registry.example.com/g/backend' }),
    ]);
    render(<ContainerRegistryTab />);

    fireEvent.click(await screen.findByTitle('Copy pull command'));

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('docker pull registry.example.com/g/backend');
    await waitFor(() => expect(useDashboardStore.getState().notifications).toHaveLength(1));
    expect(useDashboardStore.getState().notifications).toEqual([
      expect.objectContaining({ type: 'success', title: 'Copied!', message: 'Pull command copied to clipboard' }),
    ]);
  });

  it('deletes a repository after confirmation', async () => {
    mockApi.getAllContainerRepositories.mockResolvedValue([
      makeRepository({ id: 5, name: 'backend', project_id: 3 }),
      makeRepository({ id: 6, name: 'frontend' }),
    ]);
    mockApi.deleteContainerRepository.mockResolvedValue(undefined);
    render(<ContainerRegistryTab />);

    fireEvent.click((await screen.findAllByTitle('Delete repository'))[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByText('backend')).not.toBeInTheDocument());
    expect(mockApi.deleteContainerRepository).toHaveBeenCalledWith(3, 5);
    expect(screen.getByText('frontend')).toBeInTheDocument();
    expect(useDashboardStore.getState().notifications).toEqual([
      expect.objectContaining({
        type: 'success',
        title: 'Repository Deleted',
        message: 'Successfully deleted repository "backend"',
      }),
    ]);
  });

  it('shows an error instead of "Copied!" when the clipboard refuses', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockRejectedValue(new Error('denied')) } });
    mockApi.getAllContainerRepositories.mockResolvedValue([
      makeRepository({ id: 5, name: 'backend', location: 'registry.example.com/g/backend' }),
    ]);
    render(<ContainerRegistryTab />);

    fireEvent.click(await screen.findByTitle('Copy pull command'));

    await waitFor(() => expect(useDashboardStore.getState().notifications).toHaveLength(1));
    expect(useDashboardStore.getState().notifications[0]).toEqual(
      expect.objectContaining({ type: 'error', title: 'Copy Failed' })
    );
    expect(useDashboardStore.getState().notifications[0].message).toContain('docker pull registry.example.com/g/backend');
    jest.restoreAllMocks();
  });

  it('links to the registry page under the project web_url, not a scheme-less registry host', async () => {
    mockApi.getProjects.mockResolvedValue([makeProject({ id: 3, web_url: 'https://git.example.org/team/app' })]);
    mockApi.getAllContainerRepositories.mockResolvedValue([
      makeRepository({ id: 5, name: 'backend', project_id: 3, location: 'registry.example.org/team/app/backend' }),
      makeRepository({ id: 6, name: 'orphan', project_id: 99 }),
    ]);
    render(<ContainerRegistryTab />);

    await screen.findByText('backend');
    const links = screen.getAllByRole('link', { name: 'View in GitLab' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://git.example.org/team/app/container_registry/5');
  });

  it('uses the tag location GitLab reports for the tag pull command', async () => {
    mockApi.getAllContainerRepositories.mockResolvedValue([makeRepository({ id: 5, name: 'backend' })]);
    mockApi.getContainerTags.mockResolvedValue([
      makeTag({ name: 'v1', location: 'registry.example.com:5050/group/project-1/image-5:v1' }),
    ]);
    render(<ContainerRegistryTab />);

    fireEvent.click(await screen.findByRole('button', { name: 'Expand backend' }));

    expect(
      await screen.findByText('docker pull registry.example.com:5050/group/project-1/image-5:v1')
    ).toBeInTheDocument();
  });

  it('keeps tags of repositories expanded in parallel', async () => {
    mockApi.getAllContainerRepositories.mockResolvedValue([
      makeRepository({ id: 5, name: 'backend' }),
      makeRepository({ id: 6, name: 'frontend' }),
    ]);
    const first = deferred<ContainerTag[]>();
    const second = deferred<ContainerTag[]>();
    mockApi.getContainerTags.mockImplementation((_p: number, repoId: number) =>
      repoId === 5 ? first.promise : second.promise
    );
    render(<ContainerRegistryTab />);

    fireEvent.click(await screen.findByRole('button', { name: 'Expand backend' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expand frontend' }));
    await waitFor(() => expect(mockApi.getContainerTags).toHaveBeenCalledTimes(2));

    await act(async () => second.resolve([makeTag({ name: 'fe-tag', location: 'r/fe:fe-tag' })]));
    await act(async () => first.resolve([makeTag({ name: 'be-tag', location: 'r/be:be-tag' })]));

    expect(await screen.findByText('be-tag')).toBeInTheDocument();
    expect(screen.getByText('fe-tag')).toBeInTheDocument();
  });
});
