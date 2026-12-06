'use client';

import { useState, useEffect, type ReactNode } from 'react';
import { Settings, RefreshCw, Bell, Moon, Sun, Eye, EyeOff, Lock, LogOut, Info, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import axios from 'axios';
import { useDashboardStore } from '@/store/dashboard-store';
import { useNotifications } from '@/hooks/useNotifications';
import { useLogout } from '@/hooks/useLogout';
import { withCsrf } from '@/lib/api/csrf-client';
import { invalidateCache, resetGitLabAPI } from '@/lib/gitlab-api';
import { cn } from '@/lib/utils';
import { buttonClass, inputClass } from '@/components/ui/button-classes';

const REFRESH_INTERVALS = [
  { value: 5000, label: '5 seconds' },
  { value: 10000, label: '10 seconds' },
  { value: 30000, label: '30 seconds' },
  { value: 60000, label: '1 minute' },
  { value: 300000, label: '5 minutes' },
];

const labelClass = 'block mb-1 text-sm font-semibold text-gl-text';

function Section({ icon: Icon, title, description, children }: {
  icon: LucideIcon;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="bg-gl-card border border-gl-border rounded-lg">
      <header className="px-4 py-3 border-b border-gl-border">
        <h2 className="flex items-center gap-2 text-base font-semibold text-gl-text">
          <Icon className="w-4 h-4 text-gl-text-subtle" aria-hidden="true" />
          {title}
        </h2>
        {description && <p className="mt-0.5 text-sm text-gl-text-subtle">{description}</p>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

/** Pajamas toggle switch. */
function Toggle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors',
        checked ? 'bg-gl-blue' : 'bg-gl-border-strong'
      )}
    >
      <span
        className={cn(
          'inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform',
          checked ? 'translate-x-[18px]' : 'translate-x-0.5'
        )}
      />
    </button>
  );
}

function PasswordInput({ id, value, onChange, autoComplete, placeholder }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        className={cn(inputClass, 'pr-9')}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-md text-gl-text-muted hover:text-gl-text hover:bg-gl-hover"
      >
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
}

export default function SettingsTab() {
  const handleLogout = useLogout();
  const currentTheme = useDashboardStore((s) => s.theme);
  const setTheme = useDashboardStore((s) => s.setTheme);
  const setStoreAutoRefresh = useDashboardStore((s) => s.setAutoRefresh);
  const setStoreRefreshInterval = useDashboardStore((s) => s.setRefreshInterval);
  const setStoreNotifyPipelineFailures = useDashboardStore((s) => s.setNotifyPipelineFailures);
  const setStoreNotifyPipelineSuccess = useDashboardStore((s) => s.setNotifyPipelineSuccess);

  // State
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshInterval, setRefreshInterval] = useState(10000);
  const [tokenConfigured, setTokenConfigured] = useState(false);
  const [notifyPipelineFailures, setNotifyPipelineFailures] = useState(true);
  const [notifyPipelineSuccess, setNotifyPipelineSuccess] = useState(false);
  const [username, setUsername] = useState('');
  const [role, setRole] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const { notifySuccess, notifyError, notifyInfo } = useNotifications();

  const [showToken, setShowToken] = useState(false);
  const [localUrl, setLocalUrl] = useState('https://gitlab.com');
  const [localToken, setLocalToken] = useState('');
  const [saved, setSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  // Set from package.json at build time (next.config.js).
  const appVersion = process.env.NEXT_PUBLIC_APP_VERSION;

  // Load user config on mount
  useEffect(() => {
    let ignore = false;

    const loadUserConfig = async () => {
      try {
        const response = await axios.get('/api/auth/session');
        if (response.data.authenticated && response.data.user) {
          const user = response.data.user;

          // Keep the shared store in sync even if this tab was already left.
          setStoreAutoRefresh(user.autoRefresh ?? true);
          setStoreRefreshInterval(user.refreshInterval ?? 10000);
          setStoreNotifyPipelineFailures(user.notifyPipelineFailures ?? true);
          setStoreNotifyPipelineSuccess(user.notifyPipelineSuccess ?? false);

          if (ignore) return;
          setUsername(user.username || '');
          setRole(user.role || '');

          // The session endpoint only reports whether a token is stored, never the token.
          setLocalUrl(user.gitlabUrl || 'https://gitlab.com');
          setTokenConfigured(Boolean(user.gitlabToken));
          setLocalToken('');
          setAutoRefresh(user.autoRefresh ?? true);
          setRefreshInterval(user.refreshInterval ?? 10000);
          setNotifyPipelineFailures(user.notifyPipelineFailures ?? true);
          setNotifyPipelineSuccess(user.notifyPipelineSuccess ?? false);
        }
      } catch (error) {
        console.error('Failed to load user config:', error);
      }
    };

    loadUserConfig();
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The server tests the connection before saving; the browser never calls GitLab.
  // A blank token keeps the stored one (only accepted for the same GitLab host).
  const handleSaveGitLabConfig = async () => {
    setTesting(true);
    try {
      const response = await withCsrf((headers) =>
        axios.post('/api/config', {
          url: localUrl,
          token: localToken,
          autoRefresh,
          refreshInterval,
          theme: currentTheme,
          notifyPipelineFailures,
          notifyPipelineSuccess,
        }, { headers })
      );

      setLocalToken('');
      setTokenConfigured(Boolean(response.data?.tokenConfigured));

      // The GitLab host or token may have changed: drop the client and its cache
      // so nothing keeps talking to the old instance before the reload.
      resetGitLabAPI();
      void invalidateCache();

      setStoreAutoRefresh(autoRefresh);
      setStoreRefreshInterval(refreshInterval);
      setStoreNotifyPipelineFailures(notifyPipelineFailures);
      setStoreNotifyPipelineSuccess(notifyPipelineSuccess);

      setSaved(true);
      const who = response.data?.gitlabUsername;
      notifySuccess('Configuration Saved', who ? `Connected as ${who}` : 'Settings saved successfully');

      setTimeout(() => {
        setSaved(false);
        window.location.reload();
      }, 2000);
    } catch (error) {
      if (axios.isAxiosError(error)) {
        notifyError('Connection Failed', error.response?.data?.error || 'Could not save configuration');
      } else {
        notifyError('Save Failed', 'Could not save configuration');
      }
    } finally {
      setTesting(false);
    }
  };

  const canSaveGitLab = Boolean(localUrl) && (Boolean(localToken) || tokenConfigured) && !testing;

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      notifyError('Validation Error', 'All password fields are required');
      return;
    }

    if (newPassword !== confirmPassword) {
      notifyError('Validation Error', 'New passwords do not match');
      return;
    }

    if (newPassword.length < 8) {
      notifyError('Validation Error', 'Password must be at least 8 characters');
      return;
    }

    setChangingPassword(true);
    try {
      const response = await withCsrf((headers) =>
        axios.post('/api/auth/change-password', {
          currentPassword,
          newPassword,
        }, { headers })
      );

      if (response.data.success) {
        notifySuccess('Password Changed', 'Your password has been updated');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 401) {
        notifyError('Change Failed', 'Current password is incorrect');
      } else {
        notifyError('Change Failed', 'Could not change password');
      }
    } finally {
      setChangingPassword(false);
    }
  };

  const handleThemeChange = (newTheme: 'dark' | 'light') => {
    setTheme(newTheme);
    notifyInfo('Theme Changed', `Switched to ${newTheme} theme`);
  };

  const handleAutoRefreshToggle = () => {
    const newValue = !autoRefresh;
    setAutoRefresh(newValue);
    setStoreAutoRefresh(newValue); // Save to Zustand store (will trigger database save)
    if (newValue) {
      notifySuccess('Auto Refresh Enabled', 'Dashboard will refresh automatically');
    } else {
      notifyInfo('Auto Refresh Disabled', 'Dashboard refresh paused');
    }
  };

  const handleNotificationToggle = (type: 'failure' | 'success') => {
    if (type === 'failure') {
      const newValue = !notifyPipelineFailures;
      setNotifyPipelineFailures(newValue);
      setStoreNotifyPipelineFailures(newValue); // Save to Zustand store (will trigger database save)
    } else {
      const newValue = !notifyPipelineSuccess;
      setNotifyPipelineSuccess(newValue);
      setStoreNotifyPipelineSuccess(newValue); // Save to Zustand store (will trigger database save)
    }
  };

  const passwordReady = Boolean(currentPassword && newPassword && confirmPassword);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-gl-text">Settings</h1>
        <div className="flex items-center gap-2">
          <span className="text-sm text-gl-text-subtle">{username}</span>
          {role && (
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-xs font-semibold',
                role === 'admin' ? 'bg-gl-info-bg text-gl-info' : 'bg-gl-neutral-bg text-gl-neutral'
              )}
            >
              {role}
            </span>
          )}
          <button type="button" onClick={handleLogout} className={buttonClass('secondary')}>
            <LogOut className="w-4 h-4" aria-hidden="true" />
            Logout
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <div className="space-y-4">
          <Section icon={Settings} title="GitLab Configuration" description="The server tests the connection before saving.">
            <div className="space-y-3">
              <div>
                <label htmlFor="gitlab-url" className={labelClass}>GitLab URL</label>
                <input
                  id="gitlab-url"
                  type="text"
                  value={localUrl}
                  onChange={(e) => setLocalUrl(e.target.value)}
                  placeholder="https://gitlab.com"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="gitlab-token" className={labelClass}>Access Token</label>
                <div className="relative">
                  <input
                    id="gitlab-token"
                    type={showToken ? 'text' : 'password'}
                    value={localToken}
                    onChange={(e) => setLocalToken(e.target.value)}
                    autoComplete="off"
                    placeholder={tokenConfigured ? 'Saved (leave blank to keep)' : 'glpat-xxxxxxxxxxxxx'}
                    className={cn(inputClass, 'pr-9 font-mono')}
                  />
                  <button
                    type="button"
                    aria-label={showToken ? 'Hide token' : 'Show token'}
                    onClick={() => setShowToken(!showToken)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-md text-gl-text-muted hover:text-gl-text hover:bg-gl-hover"
                  >
                    {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <button
                onClick={handleSaveGitLabConfig}
                type="button"
                disabled={!canSaveGitLab}
                className={buttonClass('primary')}
              >
                {testing && <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {testing ? 'Testing...' : saved ? 'Saved' : 'Test & Save'}
              </button>
            </div>
          </Section>

          <Section icon={Lock} title="Change Password">
            <div className="space-y-3">
              <div>
                <label htmlFor="current-password" className={labelClass}>Current password</label>
                <PasswordInput
                  id="current-password"
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  autoComplete="current-password"
                />
              </div>
              <div>
                <label htmlFor="new-password" className={labelClass}>New password</label>
                <PasswordInput
                  id="new-password"
                  value={newPassword}
                  onChange={setNewPassword}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                />
              </div>
              <div>
                <label htmlFor="confirm-password" className={labelClass}>Confirm new password</label>
                <input
                  id="confirm-password"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  className={inputClass}
                />
              </div>
              <button
                type="button"
                onClick={handleChangePassword}
                disabled={changingPassword || !passwordReady}
                className={buttonClass('primary')}
              >
                {changingPassword && <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {changingPassword ? 'Changing...' : 'Change Password'}
              </button>
            </div>
          </Section>
        </div>

        <div className="space-y-4">
          <Section icon={SlidersHorizontal} title="Preferences">
            <div className="space-y-4">
              <div>
                <span className={labelClass} id="theme-label">Theme</span>
                <div role="group" aria-labelledby="theme-label" className="inline-flex rounded-md">
                  {([
                    { value: 'light', label: 'Light', icon: Sun },
                    { value: 'dark', label: 'Dark', icon: Moon },
                  ] as const).map(({ value, label, icon: Icon }, i) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => handleThemeChange(value)}
                      aria-pressed={currentTheme === value}
                      className={cn(
                        buttonClass('secondary'),
                        i === 0 ? 'rounded-r-none' : '-ml-px rounded-l-none',
                        currentTheme === value && 'bg-gl-selected font-semibold'
                      )}
                    >
                      <Icon className="w-4 h-4" aria-hidden="true" />
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-gl-text">Auto Refresh</p>
                    <p className="text-sm text-gl-text-subtle">Reload dashboard data in the background</p>
                  </div>
                  <Toggle checked={autoRefresh} onChange={handleAutoRefreshToggle} label="Auto Refresh" />
                </div>
                {autoRefresh && (
                  <div>
                    <label htmlFor="refresh-interval" className={labelClass}>Refresh interval</label>
                    <select
                      id="refresh-interval"
                      value={refreshInterval}
                      onChange={(e) => {
                        const newValue = Number(e.target.value);
                        setRefreshInterval(newValue);
                        setStoreRefreshInterval(newValue); // saved to the database by useUserPreferences
                      }}
                      className={inputClass}
                    >
                      {REFRESH_INTERVALS.map((interval) => (
                        <option key={interval.value} value={interval.value}>
                          {interval.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>
          </Section>

          <Section icon={Bell} title="Notifications">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-gl-text">Pipeline Failures</p>
                  <p className="text-sm text-gl-text-subtle">Get notified when pipelines fail</p>
                </div>
                <Toggle
                  checked={notifyPipelineFailures}
                  onChange={() => handleNotificationToggle('failure')}
                  label="Pipeline Failures"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-gl-text">Pipeline Success</p>
                  <p className="text-sm text-gl-text-subtle">Get notified when pipelines succeed</p>
                </div>
                <Toggle
                  checked={notifyPipelineSuccess}
                  onChange={() => handleNotificationToggle('success')}
                  label="Pipeline Success"
                />
              </div>
            </div>
          </Section>

          <Section icon={Info} title="About">
            <dl className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-gl-text-subtle">Product</dt>
                <dd className="font-semibold text-gl-text">GitLab CI/CD Dashboard</dd>
              </div>
              {appVersion && (
                <div className="flex items-center justify-between">
                  <dt className="text-gl-text-subtle">Version</dt>
                  <dd className="font-semibold text-gl-text tabular">v{appVersion}</dd>
                </div>
              )}
            </dl>
          </Section>
        </div>
      </div>
    </div>
  );
}
