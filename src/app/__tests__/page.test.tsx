import { act, fireEvent, render, screen } from '@testing-library/react';
import Home from '../page';
import { useDashboardStore } from '@/store/dashboard-store';

jest.mock('@/components/Sidebar', () => ({
  __esModule: true,
  default: ({ activeTab }: { activeTab: string }) => <div data-testid="sidebar">{activeTab}</div>,
}));
jest.mock('@/components/Overview', () => ({ __esModule: true, default: () => <div>Overview content</div> }));
jest.mock('@/components/PipelinesTab', () => ({ __esModule: true, default: () => <div>Pipelines content</div> }));
jest.mock('@/components/NotificationToast', () => ({ __esModule: true, default: () => null }));
jest.mock('@/hooks/useConfigLoader', () => ({ useConfigLoader: jest.fn() }));
jest.mock('@/hooks/useUserPreferences', () => ({ useUserPreferences: jest.fn() }));

describe('Home', () => {
  beforeEach(() => {
    useDashboardStore.setState({ activeTab: 'overview', theme: 'dark' });
    window.history.replaceState(null, '', '/');
  });

  it('opens the tab named in ?tab= and drops the parameter', async () => {
    window.history.replaceState(null, '', '/?tab=pipelines#x');

    render(<Home />);

    expect(await screen.findByText('Pipelines content')).toBeInTheDocument();
    expect(useDashboardStore.getState().activeTab).toBe('pipelines');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#x');
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('CI/CD Dashboard/Pipelines');
  });

  it('ignores an unknown ?tab= value', () => {
    useDashboardStore.setState({ activeTab: 'overview' });
    window.history.replaceState(null, '', '/?tab=nope');

    render(<Home />);

    expect(useDashboardStore.getState().activeTab).toBe('overview');
    expect(screen.getByText('Overview content')).toBeInTheDocument();
    expect(window.location.search).toBe('');
  });

  it('toggles the theme from the breadcrumb bar and updates the html class', () => {
    render(<Home />);
    expect(document.documentElement).toHaveClass('dark');

    fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }));

    expect(useDashboardStore.getState().theme).toBe('light');
    expect(document.documentElement).toHaveClass('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toBeInTheDocument();

    act(() => useDashboardStore.getState().setTheme('dark'));
    expect(document.documentElement).toHaveClass('dark');
  });
});
