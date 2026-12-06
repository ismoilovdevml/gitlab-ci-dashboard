'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LogOut, User, Download, Menu, X } from 'lucide-react';
import axios from 'axios';
import { cn } from '@/lib/utils';
import { getGitLabAPIAsync } from '@/lib/gitlab-api';
import { useLogout } from '@/hooks/useLogout';
import { NAV_ITEMS } from '@/components/layout/nav-items';
import { TanukiLogo } from '@/components/ui/TanukiLogo';
import UpdateModal from './UpdateModal';

interface SidebarProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
}

const DRAWER_ID = 'app-sidebar';
// Matches Tailwind's `lg` breakpoint: below it the sidebar is an off-canvas drawer.
const MOBILE_QUERY = '(max-width: 1023.98px)';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function Sidebar({ activeTab, onTabChange }: SidebarProps) {
  const handleLogout = useLogout();
  const [isConnected, setIsConnected] = useState<boolean | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [username, setUsername] = useState<string>('');
  const [userRole, setUserRole] = useState<string>('');
  const [versionInfo, setVersionInfo] = useState<{
    currentVersion: string;
    latestVersion: string;
    updateAvailable: boolean;
    releaseUrl: string;
    releaseDate: string;
  } | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);

  const closeDrawer = useCallback((restoreFocus = true) => {
    restoreFocusRef.current = restoreFocus;
    setDrawerOpen(false);
  }, []);

  // Drawer open: move focus inside, trap Tab, close on Escape.
  useEffect(() => {
    if (!drawerOpen) {
      if (restoreFocusRef.current) {
        restoreFocusRef.current = false;
        menuButtonRef.current?.focus();
      }
      return;
    }

    closeButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDrawer();
        return;
      }
      if (event.key !== 'Tab' || !drawerRef.current) return;
      const focusable = Array.from(drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !drawerRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !drawerRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, closeDrawer]);

  // Growing past the breakpoint turns the drawer back into the static sidebar.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(MOBILE_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      if (!event.matches) closeDrawer(false);
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [closeDrawer]);

  const handleSelect = (tab: string) => {
    onTabChange(tab);
    if (drawerOpen) closeDrawer();
  };

  // Get user info on mount
  useEffect(() => {
    const getUserInfo = async () => {
      try {
        const response = await axios.get('/api/auth/session');
        if (response.data.authenticated && response.data.user) {
          setUsername(response.data.user.username);
          setUserRole(response.data.user.role);
        }
      } catch (error) {
        console.error('Failed to get user info:', error);
      }
    };

    getUserInfo();
  }, []);

  // Check for updates
  useEffect(() => {
    const checkVersion = async () => {
      try {
        const response = await fetch('/api/version');
        const data = await response.json();
        setVersionInfo(data);
      } catch (error) {
        console.error('Failed to check version:', error);
      }
    };

    checkVersion();
    // Check every 6 hours
    const interval = setInterval(checkVersion, 6 * 60 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const checkConnection = async () => {
      setIsChecking(true);
      try {
        const api = await getGitLabAPIAsync();
        const connected = await api.checkConnection(); // Direct API check, no cache
        setIsConnected(connected);
      } catch (error) {
        // Don't log as error when token is simply not configured yet
        if (error instanceof Error && error.message.includes('not configured')) {
          console.warn('GitLab token not configured yet');
        } else {
          console.warn('GitLab connection check failed:', error);
        }
        setIsConnected(false);
      } finally {
        setIsChecking(false);
      }
    };

    checkConnection();

    // Check connection every 30 seconds
    const interval = setInterval(checkConnection, 30000);
    return () => clearInterval(interval);
  }, []);

  const iconButton =
    'w-8 h-8 shrink-0 flex items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text transition-colors';

  return (
    <>
      <header className="lg:hidden fixed inset-x-0 top-0 z-30 h-14 flex items-center gap-2 px-2 bg-gl-subtle border-b border-gl-border">
        <button
          ref={menuButtonRef}
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Open navigation"
          aria-expanded={drawerOpen}
          aria-controls={DRAWER_ID}
          className={cn(iconButton, 'w-10 h-10')}
        >
          <Menu className="w-5 h-5" />
        </button>
        <TanukiLogo size={24} />
        <p className="min-w-0 truncate text-sm font-semibold text-gl-text">CI/CD Dashboard</p>
      </header>

      {drawerOpen && (
        <div
          aria-hidden="true"
          data-testid="sidebar-overlay"
          onClick={() => closeDrawer()}
          className="lg:hidden fixed inset-0 z-40 bg-black/50"
        />
      )}

      <aside
        id={DRAWER_ID}
        ref={drawerRef}
        aria-label="Main navigation"
        role={drawerOpen ? 'dialog' : undefined}
        aria-modal={drawerOpen || undefined}
        className={cn(
          'w-64 shrink-0 h-screen flex flex-col bg-gl-subtle border-r border-gl-border',
          'max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-50 max-lg:h-auto max-lg:w-72 max-lg:max-w-[85vw]',
          'max-lg:transition-[translate,visibility] max-lg:duration-200 max-lg:ease-out motion-reduce:transition-none',
          drawerOpen ? 'max-lg:translate-x-0 max-lg:shadow-lg' : 'max-lg:-translate-x-full max-lg:invisible'
        )}
      >
        <div className="h-12 shrink-0 flex items-center gap-2 px-3 border-b border-gl-border">
          <TanukiLogo size={28} title="GitLab" />
          <span className="flex-1 min-w-0 truncate text-sm font-semibold text-gl-text">CI/CD Dashboard</span>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={() => closeDrawer()}
            aria-label="Close navigation"
            className={cn(iconButton, 'lg:hidden')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto p-2">
          <ul className="space-y-0.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => handleSelect(item.id)}
                    aria-current={active ? 'page' : undefined}
                    title={item.label}
                    className={cn(
                      'relative w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm text-left transition-colors',
                      active
                        ? "bg-gl-selected font-semibold text-gl-text before:absolute before:left-0 before:inset-y-1.5 before:w-[3px] before:rounded-full before:bg-gl-blue before:content-['']"
                        : 'text-gl-text hover:bg-gl-hover'
                    )}
                  >
                    <Icon className={cn('w-4 h-4 shrink-0', active ? 'text-gl-text' : 'text-gl-text-subtle')} aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="p-2 space-y-1 border-t border-gl-border">
          {versionInfo?.updateAvailable && (
            <button
              type="button"
              onClick={() => {
                if (drawerOpen) closeDrawer(false);
                setShowUpdateModal(true);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm text-gl-link bg-gl-blue-subtle hover:bg-gl-hover transition-colors"
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="flex-1 text-left font-semibold">v{versionInfo.latestVersion} available</span>
            </button>
          )}

          {username && (
            <div className="flex items-center gap-2 px-3 py-2">
              <span className="w-6 h-6 shrink-0 rounded-full flex items-center justify-center bg-gl-hover text-gl-text-subtle">
                <User className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-gl-text truncate">{username}</p>
                {userRole && <p className="text-xs text-gl-text-muted">{userRole}</p>}
              </div>
              <button
                type="button"
                onClick={handleLogout}
                title="Logout"
                aria-label="Logout"
                className={cn(iconButton, 'max-lg:w-10 max-lg:h-10 hover:text-gl-danger')}
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="px-3 py-1.5" role="status">
            <div className="flex items-center gap-2 text-xs text-gl-text-subtle">
              <span
                aria-hidden="true"
                className={cn(
                  'w-2 h-2 shrink-0 rounded-full',
                  isChecking && 'animate-pulse',
                  isConnected === null ? 'bg-gl-neutral' : isConnected ? 'bg-gl-success' : 'bg-gl-danger'
                )}
              />
              <span className="flex-1">
                {isConnected === null ? 'Checking...' : isConnected ? 'Connected to GitLab' : 'Disconnected'}
              </span>
              {versionInfo && <span className="tabular text-gl-text-muted">v{versionInfo.currentVersion}</span>}
            </div>
            {isConnected === false && (
              <p className="mt-1 text-xs text-gl-danger">Check your GitLab URL and token</p>
            )}
          </div>
        </div>
      </aside>

      {/* Rendered outside the drawer: a transformed ancestor would clip a fixed-position modal. */}
      {showUpdateModal && versionInfo && (
        <UpdateModal
          currentVersion={versionInfo.currentVersion}
          latestVersion={versionInfo.latestVersion}
          releaseUrl={versionInfo.releaseUrl}
          releaseDate={versionInfo.releaseDate}
          onClose={() => setShowUpdateModal(false)}
        />
      )}
    </>
  );
}
