'use client';

import { useEffect, lazy, Suspense, type ComponentType } from 'react';
import { Moon, Sun } from 'lucide-react';
import Sidebar from '@/components/Sidebar';
import Overview from '@/components/Overview';
import NotificationToast from '@/components/NotificationToast';
import { isTabId, tabLabel } from '@/components/layout/nav-items';
import { useDashboardStore } from '@/store/dashboard-store';
import { useConfigLoader } from '@/hooks/useConfigLoader';
import { useUserPreferences } from '@/hooks/useUserPreferences';
import { useThemeClass } from '@/hooks/useThemeClass';

// Lazy load heavy components
const LAZY_TABS: Record<string, ComponentType> = {
  pipelines: lazy(() => import('@/components/PipelinesTab')),
  projects: lazy(() => import('@/components/ProjectsTab')),
  runners: lazy(() => import('@/components/RunnersTab')),
  analytics: lazy(() => import('@/components/analytics/AnalyticsTab')),
  artifacts: lazy(() => import('@/components/ArtifactsTab')),
  registry: lazy(() => import('@/components/ContainerRegistryTab')),
  alerting: lazy(() => import('@/components/AlertingTab')),
  settings: lazy(() => import('@/components/SettingsTab')),
};

function LoadingSpinner() {
  return (
    <div className="flex items-center justify-center h-64" role="status" aria-label="Loading">
      <div className="h-8 w-8 rounded-full border-2 border-gl-border border-t-gl-blue animate-spin" />
    </div>
  );
}

function TabContent({ tab }: { tab: string }) {
  const Tab = LAZY_TABS[tab];
  if (!Tab) return <Overview />;
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <Tab />
    </Suspense>
  );
}

export default function Home() {
  const activeTab = useDashboardStore((s) => s.activeTab);
  const setActiveTab = useDashboardStore((s) => s.setActiveTab);
  const setTheme = useDashboardStore((s) => s.setTheme);
  const theme = useThemeClass();

  // Load preferences from the database (one shared request) and keep them saved.
  useConfigLoader();
  useUserPreferences();

  // Deep links such as the manifest shortcuts (/?tab=pipelines) pick the tab once,
  // then the parameter is dropped so a reload keeps the tab the user moved to.
  useEffect(() => {
    const url = new URL(window.location.href);
    const tab = url.searchParams.get('tab');
    if (tab === null) return;
    if (isTabId(tab)) setActiveTab(tab);
    url.searchParams.delete('tab');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [setActiveTab]);

  const nextTheme = theme === 'dark' ? 'light' : 'dark';

  return (
    <div className="flex h-screen max-lg:h-dvh max-lg:pt-14 bg-gl-canvas">
      <Sidebar activeTab={activeTab} onTabChange={setActiveTab} />
      <main className="flex-1 min-w-0 overflow-auto">
        <div className="sticky top-0 z-20 h-12 flex items-center gap-2 px-4 sm:px-6 border-b border-gl-border bg-gl-canvas/95 backdrop-blur">
          <nav aria-label="Breadcrumb" className="flex-1 min-w-0">
            <ol className="flex items-center gap-2 text-sm min-w-0">
              <li className="shrink-0 text-gl-text-subtle">CI/CD Dashboard</li>
              <li aria-hidden="true" className="text-gl-text-muted">/</li>
              <li aria-current="page" className="truncate font-semibold text-gl-text">
                {tabLabel(activeTab)}
              </li>
            </ol>
          </nav>
          <button
            type="button"
            onClick={() => setTheme(nextTheme)}
            aria-label={`Switch to ${nextTheme} theme`}
            title={`Switch to ${nextTheme} theme`}
            className="w-8 h-8 shrink-0 flex items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
        <div className="max-w-7xl mx-auto p-4 sm:p-6">
          <TabContent tab={activeTab} />
        </div>
      </main>
      <NotificationToast />
    </div>
  );
}
