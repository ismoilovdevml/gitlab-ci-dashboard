'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Webhook,
  Copy,
  CheckCircle,
  AlertCircle,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import { useTheme } from '@/hooks/useTheme';
import { useDashboardStore } from '@/store/dashboard-store';

interface WebhookSetupData {
  url: string;
  secret: string;
  scope: 'organization' | 'global';
  organizationId: string | null;
  note?: string;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; data: WebhookSetupData }
  | { status: 'error'; message: string };

type CopyField = 'url' | 'secret';

const MASKED_SECRET = '•'.repeat(32);

async function loadWebhookSetup(): Promise<LoadState> {
  try {
    const res = await fetch('/api/webhook/setup', { cache: 'no-store' });
    if (res.ok) {
      return { status: 'ready', data: (await res.json()) as WebhookSetupData };
    }
    if (res.status === 403) {
      return {
        status: 'error',
        message: 'Only organization admins can view the webhook URL and secret. Ask an admin to set it up.',
      };
    }
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return { status: 'error', message: body?.error || `Failed to load webhook settings (HTTP ${res.status})` };
  } catch {
    return { status: 'error', message: 'Failed to load webhook settings. Check your connection and try again.' };
  }
}

export default function WebhookSetup() {
  const { textPrimary, textSecondary, btnSecondary, inputFocus } = useTheme();
  const addNotification = useDashboardStore((s) => s.addNotification);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState<CopyField | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    []
  );

  useEffect(() => {
    let active = true;
    loadWebhookSetup().then((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
    };
  }, []);

  const copy = useCallback(
    async (field: CopyField, value: string) => {
      const label = field === 'url' ? 'Webhook URL' : 'Secret token';
      try {
        await navigator.clipboard.writeText(value);
        setCopied(field);
        addNotification({
          id: Date.now().toString(),
          type: 'success',
          title: 'Copied!',
          message: `${label} copied to clipboard`,
          timestamp: Date.now(),
        });
        if (copiedTimer.current) clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => setCopied((current) => (current === field ? null : current)), 2000);
      } catch {
        addNotification({
          id: Date.now().toString(),
          type: 'error',
          title: 'Copy failed',
          message: `Could not copy the ${label.toLowerCase()}. Copy it manually.`,
          timestamp: Date.now(),
        });
      }
    },
    [addNotification]
  );

  const fieldClass = `h-8 min-w-0 flex-1 rounded-md border border-gl-border-strong bg-gl-subtle px-3 font-mono text-sm text-gl-text ${inputFocus}`;
  const stepBadge =
    'tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-gl-border bg-gl-subtle text-xs font-semibold text-gl-text-subtle';
  const buttonClass = `inline-flex h-8 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-medium ${btnSecondary} ${inputFocus}`;

  const copyButton = (field: CopyField, value: string, label: string) => (
    <button
      type="button"
      onClick={() => copy(field, value)}
      aria-label={`Copy ${label}`}
      className={buttonClass}
    >
      {copied === field ? (
        <CheckCircle className="h-4 w-4 text-gl-success" aria-hidden />
      ) : (
        <Copy className="h-4 w-4" aria-hidden />
      )}
      {copied === field ? 'Copied' : 'Copy'}
    </button>
  );

  const data = state.status === 'ready' ? state.data : null;
  const steps: Array<{ title: string; detail: string }> = [
    { title: 'Open your GitLab project or group', detail: 'Settings → Webhooks → Add new webhook' },
    { title: 'Paste the webhook URL', detail: 'Into the "URL" field' },
    { title: 'Paste the secret', detail: 'Into the "Secret token" field' },
    { title: 'Select triggers', detail: 'Enable "Pipeline events" and "Job events"' },
    { title: 'Save and test', detail: 'Click "Add webhook", then Test → Pipeline events' },
  ];

  return (
    <div className="space-y-6 rounded-lg border border-gl-border bg-gl-card p-4 sm:p-6">
      <div className="flex items-center gap-3">
        <Webhook className="h-5 w-5 shrink-0 text-gl-text-subtle" aria-hidden />
        <div>
          <h3 className={`text-base font-semibold ${textPrimary}`}>GitLab Webhook Setup</h3>
          <p className={`text-sm ${textSecondary}`}>
            Instant pipeline and job alerts pushed by GitLab, no polling
          </p>
        </div>
      </div>

      {state.status === 'loading' && (
        <div className={`flex items-center gap-2 text-sm ${textSecondary}`} role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Loading webhook settings…
        </div>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-gl-warning/30 bg-gl-warning-bg px-4 py-3"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-gl-warning" aria-hidden />
          <p className={`text-sm ${textPrimary}`}>{state.message}</p>
        </div>
      )}

      {data && (
        <>
          {data.note && (
            <p className={`text-sm ${textSecondary}`} data-testid="webhook-scope-note">
              {data.note}
            </p>
          )}

          <div className="space-y-2">
            <label htmlFor="webhook-url" className={`block text-sm font-semibold ${textPrimary}`}>
              Webhook URL
            </label>
            <div className="flex gap-2">
              <input id="webhook-url" type="text" value={data.url} readOnly className={fieldClass} />
              {copyButton('url', data.url, 'webhook URL')}
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="webhook-secret" className={`block text-sm font-semibold ${textPrimary}`}>
              Secret token
            </label>
            <div className="flex gap-2">
              <input
                id="webhook-secret"
                type="text"
                value={revealed ? data.secret : MASKED_SECRET}
                readOnly
                autoComplete="off"
                spellCheck={false}
                className={fieldClass}
              />
              <button
                type="button"
                onClick={() => setRevealed((r) => !r)}
                aria-label={revealed ? 'Hide secret' : 'Reveal secret'}
                aria-pressed={revealed}
                className={buttonClass}
              >
                {revealed ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
              </button>
              {copyButton('secret', data.secret, 'secret token')}
            </div>
            <p className={`text-xs ${textSecondary}`}>
              Treat this like a password. GitLab sends it in the X-Gitlab-Token header.
            </p>
          </div>

          <div className="space-y-4">
            <h4 className={`text-sm font-semibold ${textPrimary}`}>Setup steps</h4>
            <ol className={`space-y-3 text-sm ${textSecondary}`}>
              {steps.map((step, i) => (
                <li key={step.title} className="flex gap-3">
                  <div className={stepBadge}>{i + 1}</div>
                  <div>
                    <p className={textPrimary}>{step.title}</p>
                    <p className="text-xs mt-1">{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          {/localhost|127\.0\.0\.1/.test(data.url) && (
            <div className="rounded-lg border border-gl-warning/30 bg-gl-warning-bg px-4 py-3">
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-gl-warning" aria-hidden />
                <div>
                  <p className={`font-semibold ${textPrimary} mb-1`}>Local development</p>
                  <p className={`text-sm ${textSecondary}`}>
                    GitLab cannot reach <code>localhost</code>. Expose the dashboard with a tunnel
                    (ngrok, Cloudflare Tunnel) or use a publicly reachable deployment.
                  </p>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <div className="border-t border-gl-border pt-4">
        <a
          href="https://docs.gitlab.com/ee/user/project/integrations/webhooks.html"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 text-sm text-gl-link hover:underline"
        >
          <ExternalLink className="h-4 w-4" aria-hidden />
          GitLab Webhook Documentation
        </a>
      </div>
    </div>
  );
}
