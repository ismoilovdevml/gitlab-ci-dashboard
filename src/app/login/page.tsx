'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, XCircle } from 'lucide-react';
import axios from 'axios';
import { TanukiLogo } from '@/components/ui/TanukiLogo';
import { useThemeClass } from '@/hooks/useThemeClass';
import { clearCsrfToken } from '@/lib/api/csrf-client';
import { clearClientSessionState } from '@/lib/session-reset';

const inputClass =
  'w-full h-8 px-3 rounded-md border border-gl-border-strong bg-gl-raised text-sm text-gl-text placeholder-gl-text-muted ' +
  'focus:outline-none focus:border-gl-focus focus:ring-2 focus:ring-gl-focus/30';

export default function LoginPage() {
  const router = useRouter();
  useThemeClass();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Already signed in: go straight to the dashboard.
  useEffect(() => {
    const checkSession = async () => {
      try {
        const response = await axios.get('/api/auth/session');
        if (response.data.authenticated) {
          router.push('/');
        }
      } catch {
        // Not authenticated, stay on the login page
      }
    };
    checkSession();
  }, [router]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    // Nothing from a previous user in this tab may leak into the new session.
    clearCsrfToken();
    clearClientSessionState();

    try {
      const response = await axios.post('/api/auth/login', { username, password });
      if (response.data.success) {
        router.push('/');
      }
    } catch (err) {
      if (axios.isAxiosError(err)) {
        setError(err.response?.data?.error || 'Login failed');
      } else {
        setError('An unexpected error occurred');
      }
    } finally {
      setLoading(false);
    }
  };

  const isFormValid = username.length > 0 && password.length > 0;

  return (
    <div className="min-h-screen max-lg:min-h-dvh flex flex-col items-center justify-center px-4 py-10 bg-gl-canvas">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-6">
          <TanukiLogo size={48} />
          <h1 className="mt-4 text-xl font-semibold text-gl-text">GitLab CI/CD Dashboard</h1>
        </div>

        <div className="bg-gl-card border border-gl-border rounded-lg p-6">
          <form onSubmit={handleLogin} className="space-y-4" noValidate>
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-gl-danger/30 bg-gl-danger-bg px-3 py-2 text-sm text-gl-text"
              >
                <XCircle className="w-4 h-4 mt-0.5 shrink-0 text-gl-danger" aria-hidden="true" />
                <p>{error}</p>
              </div>
            )}

            <div>
              <label htmlFor="username" className="block mb-1 text-sm font-semibold text-gl-text">
                Username
              </label>
              <input
                id="username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoComplete="username"
                autoFocus
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="password" className="block mb-1 text-sm font-semibold text-gl-text">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  className={`${inputClass} pr-9`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-md text-gl-text-muted hover:text-gl-text hover:bg-gl-hover"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !isFormValid}
              className="w-full h-8 inline-flex items-center justify-center gap-2 rounded-md border border-gl-blue bg-gl-blue text-sm font-semibold text-white hover:bg-gl-blue-hover hover:border-gl-blue-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading && (
                <span className="w-3.5 h-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" aria-hidden="true" />
              )}
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
          </form>
        </div>

        <p className="mt-4 text-center text-xs text-gl-text-muted">
          Default credentials are set in your environment variables
        </p>
      </div>
    </div>
  );
}
