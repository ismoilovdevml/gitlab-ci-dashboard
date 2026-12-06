'use client';

import { useState, useEffect } from 'react';
import { Bell, TestTube, Settings, History, Check, Webhook, Lock } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboard-store';
import { useTheme } from '@/hooks/useTheme';
import { useNotifications } from '@/hooks/useNotifications';
import {
  channelsApi,
  SECRET_FIELDS,
  TESTABLE_CHANNELS,
  type AlertChannel,
  type StoredChannel,
} from '@/lib/api/alerts';
import WebhookSetup from './WebhookSetup';
import AlertHistory from './AlertHistory';
import { TelegramIcon, SlackIcon, DiscordIcon, EmailIcon, WebhookIcon } from './icons/BrandIcons';

interface ChannelConfig {
  telegram: {
    enabled: boolean;
    botToken: string;
    chatId: string;
  };
  slack: {
    enabled: boolean;
    webhookUrl: string;
    channel: string;
  };
  discord: {
    enabled: boolean;
    webhookUrl: string;
  };
  email: {
    enabled: boolean;
    smtpHost: string;
    smtpPort: string;
    username: string;
    password: string;
    from: string;
    to: string;
  };
  webhook: {
    enabled: boolean;
    url: string;
  };
}

const CHANNELS: AlertChannel[] = ['telegram', 'slack', 'discord', 'email', 'webhook'];

const DEFAULT_CONFIG: ChannelConfig = {
  telegram: { enabled: false, botToken: '', chatId: '' },
  slack: { enabled: false, webhookUrl: '', channel: '#general' },
  discord: { enabled: false, webhookUrl: '' },
  email: { enabled: false, smtpHost: '', smtpPort: '587', username: '', password: '', from: '', to: '' },
  webhook: { enabled: false, url: '' },
};

function isAlertChannel(type: string): type is AlertChannel {
  return (CHANNELS as string[]).includes(type);
}

/** Saved form state per channel, to tell whether the form has unsaved edits. */
type SavedSnapshots = Partial<Record<AlertChannel, string>>;

/** Masked value of each stored secret, e.g. `***abcd`, shown instead of the secret. */
type SecretHints = Partial<Record<AlertChannel, Record<string, string>>>;

type ChannelForm = Record<string, unknown>;

/**
 * Form state for a stored channel. Secret inputs start blank (blank keeps the
 * stored value on save); their masks go to the hints.
 */
function formFromStored(channel: AlertChannel, stored: StoredChannel): { form: ChannelForm; hints: Record<string, string> } {
  const form: ChannelForm = { ...DEFAULT_CONFIG[channel], enabled: stored.enabled === true };
  const hints: Record<string, string> = {};
  for (const [field, value] of Object.entries(stored.config ?? {})) {
    if (!(field in form) || field === 'enabled') continue;
    if (SECRET_FIELDS[channel].includes(field)) {
      if (typeof value === 'string' && value !== '') hints[field] = value;
      continue;
    }
    form[field] = value === null || value === undefined ? '' : String(value);
  }
  return { form, hints };
}

function applyStoredChannels(stored: StoredChannel[]): { config: ChannelConfig; saved: SavedSnapshots; hints: SecretHints } {
  const config: ChannelConfig = { ...DEFAULT_CONFIG };
  const saved: SavedSnapshots = {};
  const hints: SecretHints = {};
  const forms = config as unknown as Record<AlertChannel, ChannelForm>;
  for (const channel of stored) {
    if (!isAlertChannel(channel.type)) continue;
    const { form, hints: channelHints } = formFromStored(channel.type, channel);
    forms[channel.type] = form;
    hints[channel.type] = channelHints;
    saved[channel.type] = JSON.stringify(form);
  }
  return { config, saved, hints };
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export default function AlertingTab() {
  const { textPrimary, textSecondary, input, inputFocus, btnPrimary, btnSecondary } = useTheme();
  const addNotification = useDashboardStore((s) => s.addNotification);
  const { notifyError, notifySuccess } = useNotifications();

  const [activeTab, setActiveTab] = useState<'webhook' | 'channels' | 'history'>('webhook');
  const [activeChannel, setActiveChannel] = useState<AlertChannel>('telegram');

  const [channelConfig, setChannelConfig] = useState<ChannelConfig>(DEFAULT_CONFIG);
  const [savedSnapshots, setSavedSnapshots] = useState<SavedSnapshots>({});
  const [secretHints, setSecretHints] = useState<SecretHints>({});
  const [canManage, setCanManage] = useState(false);
  const [testing, setTesting] = useState(false);

  // Load config from API
  useEffect(() => {
    let ignore = false;

    channelsApi
      .getAll()
      .then(({ channels, canManage: mayManage }) => {
        if (ignore) return;
        const { config, saved, hints } = applyStoredChannels(channels);
        setChannelConfig(config);
        setSavedSnapshots(saved);
        setSecretHints(hints);
        setCanManage(mayManage);
      })
      .catch((error) => {
        console.error('Failed to load data:', error);
        addNotification({
          id: Date.now().toString(),
          type: 'error',
          title: 'Error',
          message: 'Failed to load configuration',
          timestamp: Date.now()
        });
      });

    return () => {
      ignore = true;
    };
  }, [addNotification]);

  /** Replace the channel's form with what the server stored, clearing typed secrets. */
  const applySaved = (channel: AlertChannel, stored: StoredChannel) => {
    const { form, hints } = formFromStored(channel, stored);
    setChannelConfig((previous) => ({ ...previous, [channel]: form }));
    setSecretHints((previous) => ({ ...previous, [channel]: hints }));
    setSavedSnapshots((previous) => ({ ...previous, [channel]: JSON.stringify(form) }));
  };

  const saveChannel = async (channel: AlertChannel, form: ChannelConfig[AlertChannel]) => {
    const { enabled, ...fields } = form;
    const stored = await channelsApi.save(channel, enabled, fields);
    applySaved(channel, stored);
  };

  const saveChannelConfig = async () => {
    try {
      await saveChannel(activeChannel, channelConfig[activeChannel]);
      notifySuccess('Saved', 'Channel configuration saved successfully');
    } catch (error) {
      notifyError('Error', errorText(error, 'Failed to save channel configuration'));
    }
  };

  const toggleChannel = async () => {
    const channel = activeChannel;
    const previous = channelConfig[channel];
    const updated = { ...previous, enabled: !previous.enabled };
    setChannelConfig((current) => ({ ...current, [channel]: updated }));

    try {
      await saveChannel(channel, updated);
      notifySuccess('Saved', `${channel} ${updated.enabled ? 'enabled' : 'disabled'}`);
    } catch (error) {
      setChannelConfig((current) => ({ ...current, [channel]: previous }));
      notifyError('Error', errorText(error, `Failed to ${updated.enabled ? 'enable' : 'disable'} ${channel}`));
    }
  };

  const updateField = <C extends AlertChannel>(channel: C, field: keyof ChannelConfig[C], value: string) => {
    setChannelConfig((current) => ({ ...current, [channel]: { ...current[channel], [field]: value } }));
  };

  const canTest = TESTABLE_CHANNELS.includes(activeChannel);
  const savedSnapshot = savedSnapshots[activeChannel];
  const hasUnsavedChanges = savedSnapshot !== JSON.stringify(channelConfig[activeChannel]);
  const testHint = !savedSnapshot
    ? 'Save the configuration to send a test message.'
    : hasUnsavedChanges
      ? 'Save your changes first; the test uses the saved configuration.'
      : 'Sends a test message from the server using the saved configuration.';

  const sendTestMessage = async () => {
    setTesting(true);
    try {
      await channelsApi.test(activeChannel);
      notifySuccess('Test sent', `Test message sent to ${activeChannel}`);
    } catch (error) {
      notifyError('Test failed', error instanceof Error ? error.message : `Failed to test ${activeChannel}`);
    } finally {
      setTesting(false);
    }
  };

  /** Placeholder for a secret input: the stored mask when one exists. */
  const secretPlaceholder = (channel: AlertChannel, field: string, example: string): string => {
    const hint = secretHints[channel]?.[field];
    return hint ? `Saved (${hint}) - leave blank to keep` : example;
  };

  const inputClass = `h-8 w-full rounded-md border px-3 text-sm ${input} ${inputFocus} disabled:cursor-not-allowed disabled:opacity-60`;
  const labelClass = `mb-1 block text-sm font-semibold ${textPrimary}`;
  const tabClass = (tab: typeof activeTab) =>
    `-mb-px shrink-0 whitespace-nowrap border-b-2 px-4 py-2 text-sm ${
      activeTab === tab
        ? 'border-gl-blue font-semibold text-gl-text'
        : 'border-transparent text-gl-text-subtle hover:border-gl-border-strong hover:text-gl-text'
    }`;

  const getChannelIcon = (channel: AlertChannel, size: 'sm' | 'md' = 'md') => {
    const sizeClass = size === 'sm' ? 'w-4 h-4' : 'w-6 h-6';
    switch (channel) {
      case 'telegram': return <TelegramIcon className={sizeClass} />;
      case 'slack': return <SlackIcon className={sizeClass} />;
      case 'discord': return <DiscordIcon className={sizeClass} />;
      case 'email': return <EmailIcon className={sizeClass} />;
      case 'webhook': return <WebhookIcon className={sizeClass} />;
    }
  };

  const enabledChannelsCount = Object.values(channelConfig).filter(c => c.enabled).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className={`text-2xl font-semibold ${textPrimary} flex items-center gap-2`}>
            <Bell className="h-6 w-6 text-gl-text-subtle" aria-hidden />
            Alerting & Notifications
          </h1>
          <p className={`mt-1 ${textSecondary}`}>
            Configure multi-channel alerts for pipeline events · <span className="tabular">{enabledChannelsCount}</span> channels enabled
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto border-b border-gl-border">
        <button
          type="button"
          onClick={() => setActiveTab('webhook')}
          aria-current={activeTab === 'webhook' ? 'page' : undefined}
          className={tabClass('webhook')}
        >
          <Webhook className="mr-2 inline h-4 w-4" aria-hidden />
          Webhook Setup
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('channels')}
          aria-current={activeTab === 'channels' ? 'page' : undefined}
          className={tabClass('channels')}
        >
          <Settings className="mr-2 inline h-4 w-4" aria-hidden />
          Channels ({enabledChannelsCount})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          aria-current={activeTab === 'history' ? 'page' : undefined}
          className={tabClass('history')}
        >
          <History className="mr-2 inline h-4 w-4" aria-hidden />
          History
        </button>
      </div>

      {/* Webhook Setup Tab */}
      {activeTab === 'webhook' && <WebhookSetup />}

      {/* Channels Tab */}
      {activeTab === 'channels' && (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* Channel Selector */}
          <div className="divide-y divide-gl-border self-start overflow-hidden rounded-lg border border-gl-border bg-gl-card">
            {CHANNELS.map((channel) => (
              <button
                type="button"
                key={channel}
                onClick={() => setActiveChannel(channel)}
                aria-current={activeChannel === channel ? 'true' : undefined}
                className={`flex w-full items-center gap-3 px-4 py-3 text-left ${
                  activeChannel === channel
                    ? 'bg-gl-selected shadow-[inset_2px_0_0_var(--color-gl-blue)]'
                    : 'hover:bg-gl-hover'
                }`}
              >
                <span className="text-gl-text-subtle">{getChannelIcon(channel, 'sm')}</span>
                <div className="flex-1">
                  <div className="font-semibold capitalize text-gl-text">{channel}</div>
                  <div className={`text-xs ${channelConfig[channel].enabled ? 'text-gl-success' : 'text-gl-text-subtle'}`}>
                    {channelConfig[channel].enabled ? 'Enabled' : 'Disabled'}
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Channel Configuration */}
          <div className="lg:col-span-3">
            <div className="space-y-6 rounded-lg border border-gl-border bg-gl-card p-4 sm:p-6">
              <div className="flex items-center justify-between">
                <h3 className={`text-base font-semibold ${textPrimary} capitalize flex items-center gap-2`}>
                  {getChannelIcon(activeChannel, 'sm')}
                  {activeChannel} Configuration
                </h3>
                <button
                  type="button"
                  role="switch"
                  aria-checked={channelConfig[activeChannel].enabled}
                  aria-label={`Enable ${activeChannel} alerts`}
                  onClick={toggleChannel}
                  disabled={!canManage}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus disabled:cursor-not-allowed disabled:opacity-50 ${
                    channelConfig[activeChannel].enabled ? 'bg-gl-blue' : 'bg-gl-border-strong'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      channelConfig[activeChannel].enabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {!canManage && (
                <p role="note" className={`text-sm ${textSecondary} flex items-center gap-2`}>
                  <Lock className="h-4 w-4" aria-hidden />
                  Only organization owners and admins can change alert channels.
                </p>
              )}

              {/* Telegram Config */}
              {activeChannel === 'telegram' && (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="telegram-bot-token" className={labelClass}>Bot Token</label>
                    <input
                      id="telegram-bot-token"
                      type="password"
                      autoComplete="off"
                      value={channelConfig.telegram.botToken}
                      onChange={(e) => updateField('telegram', 'botToken', e.target.value)}
                      disabled={!canManage}
                      placeholder={secretPlaceholder('telegram', 'botToken', '1234567890:ABCdefGHIjklMNOpqrsTUVwxyz')}
                      className={inputClass}
                    />
                    <p className={`text-sm ${textSecondary} mt-1`}>Get from @BotFather</p>
                  </div>
                  <div>
                    <label htmlFor="telegram-chat-id" className={labelClass}>Chat ID</label>
                    <input
                      id="telegram-chat-id"
                      type="text"
                      value={channelConfig.telegram.chatId}
                      onChange={(e) => updateField('telegram', 'chatId', e.target.value)}
                      disabled={!canManage}
                      placeholder="-1001234567890"
                      className={inputClass}
                    />
                    <p className={`text-sm ${textSecondary} mt-1`}>Changing the chat ID requires entering the bot token again.</p>
                  </div>
                </div>
              )}

              {/* Slack Config */}
              {activeChannel === 'slack' && (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="slack-webhook-url" className={labelClass}>Webhook URL</label>
                    <input
                      id="slack-webhook-url"
                      type="password"
                      autoComplete="off"
                      value={channelConfig.slack.webhookUrl}
                      onChange={(e) => updateField('slack', 'webhookUrl', e.target.value)}
                      disabled={!canManage}
                      placeholder={secretPlaceholder('slack', 'webhookUrl', 'https://hooks.slack.com/services/...')}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="slack-channel" className={labelClass}>Channel</label>
                    <input
                      id="slack-channel"
                      type="text"
                      value={channelConfig.slack.channel}
                      onChange={(e) => updateField('slack', 'channel', e.target.value)}
                      disabled={!canManage}
                      placeholder="#general"
                      className={inputClass}
                    />
                  </div>
                </div>
              )}

              {/* Discord Config */}
              {activeChannel === 'discord' && (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="discord-webhook-url" className={labelClass}>Webhook URL</label>
                    <input
                      id="discord-webhook-url"
                      type="password"
                      autoComplete="off"
                      value={channelConfig.discord.webhookUrl}
                      onChange={(e) => updateField('discord', 'webhookUrl', e.target.value)}
                      disabled={!canManage}
                      placeholder={secretPlaceholder('discord', 'webhookUrl', 'https://discord.com/api/webhooks/...')}
                      className={inputClass}
                    />
                  </div>
                </div>
              )}

              {/* Email Config */}
              {activeChannel === 'email' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="email-smtp-host" className={labelClass}>SMTP Host</label>
                      <input
                        id="email-smtp-host"
                        type="text"
                        value={channelConfig.email.smtpHost}
                        onChange={(e) => updateField('email', 'smtpHost', e.target.value)}
                        disabled={!canManage}
                        placeholder="smtp.gmail.com"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="email-smtp-port" className={labelClass}>SMTP Port</label>
                      <input
                        id="email-smtp-port"
                        type="text"
                        inputMode="numeric"
                        value={channelConfig.email.smtpPort}
                        onChange={(e) => updateField('email', 'smtpPort', e.target.value)}
                        disabled={!canManage}
                        placeholder="587"
                        className={inputClass}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="email-username" className={labelClass}>Username</label>
                      <input
                        id="email-username"
                        type="text"
                        autoComplete="off"
                        value={channelConfig.email.username}
                        onChange={(e) => updateField('email', 'username', e.target.value)}
                        disabled={!canManage}
                        placeholder={secretPlaceholder('email', 'username', 'user@gmail.com')}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="email-password" className={labelClass}>Password</label>
                      <input
                        id="email-password"
                        type="password"
                        autoComplete="new-password"
                        value={channelConfig.email.password}
                        onChange={(e) => updateField('email', 'password', e.target.value)}
                        disabled={!canManage}
                        placeholder={secretPlaceholder('email', 'password', '••••••••')}
                        className={inputClass}
                      />
                    </div>
                  </div>
                  <p className={`text-sm ${textSecondary}`}>
                    Changing the SMTP host or port requires entering the credentials again.
                  </p>
                  <div>
                    <label htmlFor="email-from" className={labelClass}>From Email</label>
                    <input
                      id="email-from"
                      type="email"
                      value={channelConfig.email.from}
                      onChange={(e) => updateField('email', 'from', e.target.value)}
                      disabled={!canManage}
                      placeholder="alerts@example.com"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="email-to" className={labelClass}>To Email</label>
                    <input
                      id="email-to"
                      type="email"
                      multiple
                      value={channelConfig.email.to}
                      onChange={(e) => updateField('email', 'to', e.target.value)}
                      disabled={!canManage}
                      placeholder="team@example.com, oncall@example.com"
                      className={inputClass}
                    />
                  </div>
                  <p className={`text-sm ${textSecondary}`}>
                    Email alerts are not sent yet; the settings are stored for when delivery is added.
                  </p>
                </div>
              )}

              {/* Webhook Config */}
              {activeChannel === 'webhook' && (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="webhook-url" className={labelClass}>Webhook URL</label>
                    <input
                      id="webhook-url"
                      type="password"
                      autoComplete="off"
                      value={channelConfig.webhook.url}
                      onChange={(e) => updateField('webhook', 'url', e.target.value)}
                      disabled={!canManage}
                      placeholder={secretPlaceholder('webhook', 'url', 'https://your-api.com/webhook')}
                      className={inputClass}
                    />
                  </div>
                  <p className={`text-sm ${textSecondary}`}>
                    Generic webhook alerts are not sent yet; the settings are stored for when delivery is added.
                  </p>
                </div>
              )}

              {/* Actions */}
              <div className="pt-4 space-y-2">
                <div className="flex gap-3">
                  {canManage && (
                    <button
                      type="button"
                      onClick={saveChannelConfig}
                      className={`inline-flex h-8 items-center gap-2 rounded-md px-3 text-sm font-medium ${btnPrimary} ${inputFocus}`}
                    >
                      <Check className="h-4 w-4" aria-hidden />
                      Save Configuration
                    </button>
                  )}
                  {canTest && (
                    <button
                      type="button"
                      onClick={sendTestMessage}
                      disabled={!savedSnapshot || hasUnsavedChanges || testing}
                      aria-describedby="channel-test-hint"
                      className={`inline-flex h-8 items-center gap-2 rounded-md px-3 text-sm font-medium ${btnSecondary} ${inputFocus} disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      <TestTube className="h-4 w-4" aria-hidden />
                      {testing ? 'Sending...' : 'Send Test Message'}
                    </button>
                  )}
                </div>
                {canTest && (
                  <p id="channel-test-hint" className={`text-sm ${textSecondary}`}>
                    {testHint}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* History Tab */}
      {activeTab === 'history' && <AlertHistory />}
    </div>
  );
}
