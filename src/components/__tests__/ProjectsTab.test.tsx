import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import ProjectsTab from '../ProjectsTab';
import { useDashboardStore } from '@/store/dashboard-store';
import { deferred, makeProject } from '../__fixtures__/gitlab';

const mockApi = {
  getProjects: jest.fn(),
  getPipelines: jest.fn(),
  getPipelinePage: jest.fn(),
  getProjectRefCounts: jest.fn(),
  starProject: jest.fn(),
  unstarProject: jest.fn(),
};
jest.mock('@/lib/gitlab-api', () => ({
  getGitLabAPIAsync: jest.fn(() => Promise.resolve(mockApi)),
}));

const mockGetStarredProjectIds = jest.fn();
jest.mock('@/lib/gitlab-extra', () => {
  const actual = jest.requireActual('@/lib/gitlab-extra');
  return {
    ...actual,
    getStarredProjectIds: () => mockGetStarredProjectIds(),
  };
});

function row(projectId: number): HTMLElement {
  return screen.getByTestId(`project-row-${projectId}`);
}

function countFor(projectId: number, label: 'branches' | 'tags' | 'commits'): string | null {
  return within(row(projectId)).getByTestId(`count-${label}`).lastElementChild?.textContent ?? null;
}

/** IntersectionObserver stand-in: elements become visible only when `show` is called. */
class FakeObserver {
  static instances: FakeObserver[] = [];
  elements: Element[] = [];
  constructor(private callback: IntersectionObserverCallback) {
    FakeObserver.instances.push(this);
  }
  observe(el: Element) {
    this.elements.push(el);
  }
  unobserve() {}
  disconnect() {
    this.elements = [];
  }
  static show(el: Element) {
    for (const o of FakeObserver.instances) {
      if (o.elements.includes(el)) {
        o.callback(
          [{ target: el, isIntersecting: true } as unknown as IntersectionObserverEntry],
          o as unknown as IntersectionObserver
        );
      }
    }
  }
}

describe('ProjectsTab', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useDashboardStore.setState({ projects: [] });
    mockApi.getProjects.mockResolvedValue([
      makeProject({ id: 1, name: 'web', visibility: 'public', star_count: 4 }),
      makeProject({ id: 2, name: 'api', visibility: 'private', star_count: 7 }),
    ]);
    mockApi.getPipelines.mockResolvedValue([]);
    mockApi.getPipelinePage.mockResolvedValue({ pipelines: [], total: 0, nextPage: null });
    mockApi.getProjectRefCounts.mockImplementation((id: number) =>
      Promise.resolve(id === 1 ? { branches: 14, tags: 3 } : { branches: null, tags: 0 })
    );
    mockGetStarredProjectIds.mockResolvedValue(new Set([1]));
  });

  it('shows real branch and tag counts per project, or a dash when GitLab omits them', async () => {
    render(<ProjectsTab />);
    await screen.findByText('web');

    await waitFor(() => expect(countFor(1, 'branches')).toBe('14'));
    expect(countFor(1, 'tags')).toBe('3');
    await waitFor(() => expect(countFor(2, 'branches')).toBe('—'));
    expect(countFor(2, 'tags')).toBe('0');
    expect(countFor(2, 'commits')).toBe('—');
    expect(mockApi.getProjectRefCounts).toHaveBeenCalledTimes(2);
    expect(mockApi.getProjectRefCounts).toHaveBeenCalledWith(1);
    expect(mockApi.getProjectRefCounts).toHaveBeenCalledWith(2);
  });

  it('counts internal projects in their own card and filters by it', async () => {
    mockApi.getProjects.mockResolvedValue([
      makeProject({ id: 1, name: 'web', visibility: 'public' }),
      makeProject({ id: 2, name: 'api', visibility: 'private' }),
      makeProject({ id: 3, name: 'infra', visibility: 'internal' }),
    ]);
    render(<ProjectsTab />);
    await screen.findByText('infra');

    const card = screen.getByRole('button', { name: /Internal/ });
    expect(card).toHaveTextContent('1');
    fireEvent.click(card);
    expect(screen.getByText('infra')).toBeInTheDocument();
    expect(screen.queryByText('web')).not.toBeInTheDocument();
  });

  it('loads projects into the store once on mount', async () => {
    render(<ProjectsTab />);

    expect(await screen.findByText('web')).toBeInTheDocument();
    expect(screen.getByText('api')).toBeInTheDocument();
    expect(mockApi.getProjects).toHaveBeenCalledTimes(1);
    expect(mockApi.getProjects).toHaveBeenCalledWith(1, 50);
    expect(mockGetStarredProjectIds).toHaveBeenCalledTimes(1);
    expect(useDashboardStore.getState().projects).toHaveLength(2);
  });

  it('keeps the current projects when loading fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    useDashboardStore.setState({ projects: [makeProject({ id: 9, name: 'cached' })] });
    mockApi.getProjects.mockRejectedValue(new Error('down'));

    render(<ProjectsTab />);

    await waitFor(() => expect(mockApi.getProjects).toHaveBeenCalled());
    expect(screen.getByText('cached')).toBeInTheDocument();
    jest.restoreAllMocks();
  });

  it('opens the project details, which load its pipelines', async () => {
    render(<ProjectsTab />);

    fireEvent.click(await screen.findByText('api'));

    await waitFor(() => expect(mockApi.getPipelinePage).toHaveBeenCalledWith(2, { perPage: 50 }));
  });

  describe('stars', () => {
    it('marks only the projects the current user starred, not every project with stars', async () => {
      render(<ProjectsTab />);
      await screen.findByText('web');

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Unstar web' })).toHaveAttribute('aria-pressed', 'true')
      );
      expect(screen.getByRole('button', { name: 'Star api' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('stars an unstarred project even when others starred it, updating optimistically', async () => {
      const request = deferred<ReturnType<typeof makeProject>>();
      mockApi.starProject.mockReturnValue(request.promise);
      mockApi.getProjects.mockResolvedValue([
        makeProject({ id: 2, name: 'api', star_count: 7, statistics: { commit_count: 42 } as never }),
      ]);
      render(<ProjectsTab />);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Star api' })).toBeInTheDocument());

      fireEvent.click(screen.getByRole('button', { name: 'Star api' }));

      // Optimistic update before GitLab answers.
      const button = await screen.findByRole('button', { name: 'Unstar api' });
      expect(button).toHaveAttribute('aria-pressed', 'true');
      expect(button).toHaveTextContent('8');
      expect(mockApi.starProject).toHaveBeenCalledWith(2);
      expect(mockApi.unstarProject).not.toHaveBeenCalled();

      // The star response carries no statistics; the commit count must survive it.
      await act(async () => request.resolve(makeProject({ id: 2, name: 'api', star_count: 8 })));
      expect(useDashboardStore.getState().projects.find((p) => p.id === 2)?.star_count).toBe(8);
      expect(countFor(2, 'commits')).toBe('42');
    });

    it('unstars a project the user starred', async () => {
      mockApi.unstarProject.mockResolvedValue(makeProject({ id: 1, name: 'web', star_count: 3 }));
      render(<ProjectsTab />);
      fireEvent.click(await screen.findByRole('button', { name: 'Unstar web' }));

      await waitFor(() => expect(mockApi.unstarProject).toHaveBeenCalledWith(1));
      expect(await screen.findByRole('button', { name: 'Star web' })).toHaveTextContent('3');
      expect(mockApi.starProject).not.toHaveBeenCalled();
    });

    it('rolls back the optimistic update when the request fails', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      mockApi.starProject.mockRejectedValue(new Error('forbidden'));
      render(<ProjectsTab />);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Star api' })).toBeInTheDocument());

      fireEvent.click(screen.getByRole('button', { name: 'Star api' }));

      await waitFor(() => expect(mockApi.starProject).toHaveBeenCalled());
      const button = await screen.findByRole('button', { name: 'Star api' });
      await waitFor(() => expect(button).not.toBeDisabled());
      expect(button).toHaveTextContent('7');
      jest.restoreAllMocks();
    });

    it('accepts GitLab "not modified" as the project already being starred', async () => {
      mockGetStarredProjectIds.mockResolvedValue(null);
      mockApi.starProject.mockRejectedValue({ response: { status: 502, data: { code: 'GITLAB_REDIRECT' } } });
      render(<ProjectsTab />);
      fireEvent.click(await screen.findByRole('button', { name: 'Star api' }));

      const button = await screen.findByRole('button', { name: 'Unstar api' });
      await waitFor(() => expect(button).not.toBeDisabled());
      expect(button).toHaveTextContent('7');
    });
  });

  describe('branch and tag counts', () => {
    const original = global.IntersectionObserver;

    beforeEach(() => {
      FakeObserver.instances = [];
      global.IntersectionObserver = FakeObserver as unknown as typeof IntersectionObserver;
    });
    afterEach(() => {
      global.IntersectionObserver = original;
    });

    it('loads counts only for rows that become visible', async () => {
      render(<ProjectsTab />);
      await screen.findByText('web');
      await act(async () => {});

      expect(mockApi.getProjectRefCounts).not.toHaveBeenCalled();
      expect(countFor(1, 'branches')).toBe('…');

      await act(async () => FakeObserver.show(row(2)));

      await waitFor(() => expect(countFor(2, 'tags')).toBe('0'));
      expect(mockApi.getProjectRefCounts).toHaveBeenCalledTimes(1);
      expect(mockApi.getProjectRefCounts).toHaveBeenCalledWith(2);
    });

    it('keeps at most six count requests in flight', async () => {
      mockApi.getProjects.mockResolvedValue(
        Array.from({ length: 20 }, (_, i) => makeProject({ id: i + 1, name: `p${i + 1}` }))
      );
      const pending: Array<() => void> = [];
      mockApi.getProjectRefCounts.mockImplementation(
        () =>
          new Promise((resolve) => {
            pending.push(() => resolve({ branches: 1, tags: 1 }));
          })
      );

      render(<ProjectsTab />);
      await screen.findByText('p20');
      await act(async () => {
        for (let id = 1; id <= 20; id++) FakeObserver.show(row(id));
      });

      await waitFor(() => expect(mockApi.getProjectRefCounts).toHaveBeenCalledTimes(6));

      await act(async () => pending.splice(0, 2).forEach((done) => done()));
      await waitFor(() => expect(mockApi.getProjectRefCounts).toHaveBeenCalledTimes(8));
    });
  });
});
