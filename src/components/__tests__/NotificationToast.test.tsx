import { act, fireEvent, render, screen } from '@testing-library/react';
import NotificationToast, { TOAST_DURATION_MS } from '../NotificationToast';
import { useDashboardStore, type Notification } from '@/store/dashboard-store';

function toast(id: string, overrides: Partial<Notification> = {}): Notification {
  return { id, type: 'info', title: `Title ${id}`, message: `Message ${id}`, timestamp: Date.now(), ...overrides };
}

function add(n: Notification) {
  act(() => useDashboardStore.getState().addNotification(n));
}

describe('NotificationToast', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useDashboardStore.setState({ notifications: [] });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('removes each toast exactly once after its own timeout', () => {
    const remove = jest.spyOn(useDashboardStore.getState(), 'removeNotification');
    useDashboardStore.setState({ removeNotification: remove as never });
    const setTimeoutSpy = jest.spyOn(global, 'setTimeout');

    render(<NotificationToast />);
    add(toast('a'));
    act(() => jest.advanceTimersByTime(2000));
    add(toast('b'));
    add(toast('c'));

    // One timer per toast, not one per toast per render.
    const toastTimers = setTimeoutSpy.mock.calls.filter(([, ms]) => ms === TOAST_DURATION_MS);
    expect(toastTimers).toHaveLength(3);

    act(() => jest.advanceTimersByTime(TOAST_DURATION_MS - 2000));
    expect(screen.queryByText('Title a')).toBeNull();
    expect(screen.getByText('Title b')).toBeInTheDocument();

    act(() => jest.advanceTimersByTime(2000));
    expect(screen.queryByText('Title b')).toBeNull();
    expect(screen.queryByText('Title c')).toBeNull();
    expect(remove.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'c']);
    setTimeoutSpy.mockRestore();
  });

  it('clears the timer when a toast is dismissed', () => {
    const clearSpy = jest.spyOn(global, 'clearTimeout');
    render(<NotificationToast />);
    add(toast('a', { type: 'error' }));

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));

    expect(screen.queryByText('Title a')).toBeNull();
    expect(clearSpy).toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
    clearSpy.mockRestore();
  });

  it('clears timers of toasts removed elsewhere and all timers on unmount', () => {
    const { unmount } = render(<NotificationToast />);
    add(toast('a'));
    add(toast('b'));
    expect(jest.getTimerCount()).toBe(2);

    act(() => useDashboardStore.setState({ notifications: [] }));
    expect(jest.getTimerCount()).toBe(0);

    add(toast('c'));
    expect(jest.getTimerCount()).toBe(1);
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('announces errors as alerts', () => {
    render(<NotificationToast />);
    add(toast('a', { type: 'error', title: 'Pipeline Failed' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Pipeline Failed');
  });
});
