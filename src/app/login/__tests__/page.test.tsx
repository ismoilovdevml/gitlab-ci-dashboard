import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import LoginPage from '../page';
import { clearClientSessionState } from '@/lib/session-reset';
import { clearCsrfToken } from '@/lib/api/csrf-client';
import { useDashboardStore } from '@/store/dashboard-store';

jest.mock('@/lib/session-reset', () => ({ clearClientSessionState: jest.fn() }));
jest.mock('@/lib/api/csrf-client', () => ({ clearCsrfToken: jest.fn() }));

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('axios', () => {
  const isAxiosError = (e: unknown) => Boolean((e as { isAxiosError?: boolean } | null)?.isAxiosError);
  return {
    __esModule: true,
    default: { get: jest.fn(), post: jest.fn(), isAxiosError },
    isAxiosError,
  };
});

const mockGet = axios.get as jest.Mock;
const mockPost = axios.post as jest.Mock;

describe('LoginPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockResolvedValue({ data: { authenticated: false } });
  });

  it('renders a flat sign-in card without entrance animations', async () => {
    render(<LoginPage />);

    const username = screen.getByLabelText(/username/i);
    const card = username.closest('form')?.parentElement as HTMLElement;
    expect(card).toHaveClass('bg-gl-card', 'border-gl-border', 'rounded-lg');
    expect(card.className).not.toMatch(/opacity-0|backdrop-blur|animate-/);
    expect(screen.getByRole('heading', { name: 'GitLab CI/CD Dashboard' })).toBeInTheDocument();
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/api/auth/session'));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('follows the stored theme', async () => {
    useDashboardStore.setState({ theme: 'light' });
    render(<LoginPage />);

    expect(document.documentElement).toHaveClass('light');
    expect(document.documentElement).not.toHaveClass('dark');
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
  });

  it('toggles password visibility with an accessible button', async () => {
    render(<LoginPage />);
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('type', 'password');

    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');

    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input).toHaveAttribute('type', 'password');
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
  });

  it('redirects to the dashboard when a session already exists', async () => {
    mockGet.mockResolvedValue({ data: { authenticated: true } });

    render(<LoginPage />);

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
  });

  it('logs in and redirects', async () => {
    mockPost.mockResolvedValue({ data: { success: true } });
    render(<LoginPage />);

    const submit = screen.getByRole('button', { name: /sign in/i });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
    expect(mockPost).toHaveBeenCalledWith('/api/auth/login', { username: 'admin', password: 'secret' });
    // The previous user's client state is dropped before the new login is sent.
    expect(clearCsrfToken).toHaveBeenCalled();
    expect((clearClientSessionState as jest.Mock).mock.invocationCallOrder[0])
      .toBeLessThan(mockPost.mock.invocationCallOrder[0]);
  });

  it('shows the server error when login fails', async () => {
    mockPost.mockRejectedValue({ isAxiosError: true, response: { data: { error: 'Invalid credentials' } } });
    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');
    expect(mockPush).not.toHaveBeenCalled();
  });
});
