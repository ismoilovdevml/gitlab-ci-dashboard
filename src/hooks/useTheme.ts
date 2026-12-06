import { useDashboardStore } from '@/store/dashboard-store';

/**
 * Semantic class names backed by the GitLab Pajamas tokens in globals.css.
 * The CSS variables switch with the `.dark` / `.light` class on <html>, so the
 * same class strings serve both themes and these objects never change.
 */
const THEME_CLASSES = {
  // Backgrounds
  bg: 'bg-gl-canvas',
  surface: 'bg-gl-card',
  surfaceHover: 'hover:bg-gl-hover',

  // Borders
  border: 'border-gl-border',
  borderLight: 'border-gl-border',

  // Text
  textPrimary: 'text-gl-text',
  textSecondary: 'text-gl-text-subtle',
  textMuted: 'text-gl-text-muted',

  // Cards
  card: 'bg-gl-card border border-gl-border',
  cardHover: 'hover:border-gl-border-strong',

  // Inputs
  input: 'bg-gl-raised border-gl-border-strong text-gl-text placeholder-gl-text-muted',
  inputFocus: 'focus:outline-none focus:border-gl-focus focus:ring-2 focus:ring-gl-focus/30',

  // Buttons
  btnPrimary:
    'bg-gl-blue text-white border border-gl-blue hover:bg-gl-blue-hover hover:border-gl-blue-hover disabled:opacity-50',
  btnSecondary: 'bg-gl-raised text-gl-text border border-gl-border-strong hover:bg-gl-hover',
  btnDanger: 'bg-gl-danger text-white border border-gl-danger hover:opacity-90 disabled:opacity-50',

  // Sidebar
  sidebar: 'bg-gl-subtle border-r border-gl-border',
  sidebarItem: 'text-gl-text hover:bg-gl-hover',
  sidebarItemActive: 'bg-gl-selected text-gl-text font-semibold',
} as const;

export type ThemeClasses = typeof THEME_CLASSES;

const LIGHT_THEME = { theme: 'light' as const, ...THEME_CLASSES };
const DARK_THEME = { theme: 'dark' as const, ...THEME_CLASSES };

export function useTheme() {
  const theme = useDashboardStore((s) => s.theme);
  return theme === 'light' ? LIGHT_THEME : DARK_THEME;
}
