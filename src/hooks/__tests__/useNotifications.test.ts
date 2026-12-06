import { renderHook } from '@testing-library/react';
import { createNotificationId, useNotifications } from '../useNotifications';
import { useDashboardStore } from '@/store/dashboard-store';

describe('useNotifications', () => {
  beforeEach(() => {
    useDashboardStore.setState({ notifications: [], notifyPipelineFailures: true, notifyPipelineSuccess: false });
  });

  it('gives toasts created in the same millisecond distinct ids', () => {
    const { result } = renderHook(() => useNotifications());
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);

    result.current.notifyError('A', 'a');
    result.current.notifyError('B', 'b');
    now.mockRestore();

    const ids = useDashboardStore.getState().notifications.map((n) => n.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it('falls back to a unique id when crypto.randomUUID is unavailable', () => {
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const ids = new Set(Array.from({ length: 50 }, () => createNotificationId()));
      expect(ids.size).toBe(50);
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
    }
  });

  it('respects the pipeline notification preferences at call time', () => {
    const { result } = renderHook(() => useNotifications());

    result.current.notifyPipelineSuccess('build');
    expect(useDashboardStore.getState().notifications).toHaveLength(0);

    useDashboardStore.setState({ notifyPipelineSuccess: true, notifyPipelineFailures: false });
    result.current.notifyPipelineSuccess('build');
    result.current.notifyPipelineFailed('build');

    const types = useDashboardStore.getState().notifications.map((n) => n.type);
    expect(types).toEqual(['success']);
  });

  it('returns stable functions', () => {
    const { result, rerender } = renderHook(() => useNotifications());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
