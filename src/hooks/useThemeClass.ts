import { useEffect } from 'react';
import { useDashboardStore } from '@/store/dashboard-store';

/**
 * Mirrors the store theme onto <html> (`.dark` / `.light` and `data-theme`),
 * which switches every `gl-*` token. layout.tsx sets the same class before the
 * first paint; this keeps it in sync when the theme changes at runtime.
 */
export function useThemeClass() {
  const theme = useDashboardStore((s) => s.theme);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.classList.toggle('dark', theme === 'dark');
    root.classList.toggle('light', theme !== 'dark');
  }, [theme]);

  return theme;
}
