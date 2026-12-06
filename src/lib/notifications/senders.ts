/**
 * Server-side delivery of alerts to chat channels. Channel configs hold
 * secrets (bot tokens, webhook URLs), so these run on the server only.
 *
 * Alerts are structured (title, fields, plain text) and each sender renders
 * them in its own markup, escaping every dynamic value: project, branch and
 * user names come from GitLab and may contain markup characters.
 */

import type { Dispatcher } from 'undici';
import { allowPrivateWebhookTargets, publicOnlyDispatcher } from '@/lib/net/ssrf';

export interface TelegramConfig {
  botToken: string;
  chatId: string;
}

export interface WebhookUrlConfig {
  webhookUrl: string;
}

export interface AlertField {
  label: string;
  value: string;
  /** Render the value as inline code (branch names, refs). */
  code?: boolean;
}

export interface AlertMessage {
  title: string;
  status: string;
  /** Labelled values, one per line. */
  fields?: AlertField[];
  /** Plain-text lines shown after the fields (commit titles, notes). */
  lines?: string[];
  /** Link to the event in GitLab. Omitted when not known. */
  url?: string;
}

export interface SendOptions {
  /** Abort the request after this many milliseconds. */
  timeoutMs?: number;
}

const REQUEST_TIMEOUT_MS = 10_000;

const STATUS_EMOJI: Record<string, string> = {
  success: '✅',
  failed: '❌',
  running: '🏃',
  canceled: '🚫',
  pending: '⏳',
  created: '🆕',
  updated: '🔄',
  opened: '📂',
  merged: '🔀',
  closed: '✅',
  push: '📤',
};

const DISCORD_COLOR: Record<string, number> = {
  success: 3066993, // green
  failed: 15158332, // red
  running: 3447003, // blue
  canceled: 10070709, // gray
  pending: 16776960, // yellow
  created: 5763719, // green
  updated: 3447003, // blue
  opened: 3447003, // blue
  merged: 5793266, // purple
  closed: 10070709, // gray
  push: 3447003, // blue
};

function statusEmoji(status: string): string {
  return STATUS_EMOJI[status] ?? '•';
}

/** Only absolute http(s) URLs are linked; chat APIs reject anything else. */
export function linkableUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Escape text for Telegram's HTML parse mode (and HTML attribute values). */
export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Escape text for Slack mrkdwn: only &, < and > are control characters. */
export function escapeSlack(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Escape Discord markdown so names like my_service render literally. */
export function escapeDiscord(value: string): string {
  return value.replace(/([\\*_~`|>[\]#])/g, '\\$1');
}

/** Inline code cannot contain its own delimiter; a backtick becomes a quote. */
function codeSafe(value: string): string {
  return value.replace(/`/g, "'");
}

export function renderTelegramHtml(alert: AlertMessage): string {
  const parts = [`${statusEmoji(alert.status)} <b>${escapeHtml(alert.title)}</b>`];
  const body = [
    ...(alert.fields ?? []).map(
      (f) =>
        `<b>${escapeHtml(f.label)}:</b> ${f.code ? `<code>${escapeHtml(f.value)}</code>` : escapeHtml(f.value)}`
    ),
    ...(alert.lines ?? []).map(escapeHtml),
  ];
  if (body.length > 0) parts.push(body.join('\n'));
  const url = linkableUrl(alert.url);
  if (url) parts.push(`🔗 <a href="${escapeHtml(url)}">View details</a>`);
  return parts.join('\n\n');
}

function renderSlackBody(alert: AlertMessage): string {
  const body = [
    ...(alert.fields ?? []).map(
      (f) => `*${escapeSlack(f.label)}:* ${f.code ? `\`${codeSafe(escapeSlack(f.value))}\`` : escapeSlack(f.value)}`
    ),
    ...(alert.lines ?? []).map(escapeSlack),
  ];
  const title = `*${escapeSlack(alert.title)}*`;
  return body.length > 0 ? `${title}\n\n${body.join('\n')}` : title;
}

function renderDiscordBody(alert: AlertMessage): string {
  return [
    ...(alert.fields ?? []).map(
      (f) => `**${escapeDiscord(f.label)}:** ${f.code ? `\`${codeSafe(f.value)}\`` : escapeDiscord(f.value)}`
    ),
    ...(alert.lines ?? []).map(escapeDiscord),
  ].join('\n');
}

function postJson(url: string, body: unknown, options: SendOptions = {}): Promise<Response> {
  const init: RequestInit & { dispatcher?: Dispatcher } = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    // Webhook endpoints do not redirect; following one would let a saved URL bounce elsewhere.
    redirect: 'error',
    signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
  };
  // Re-check the address at connect time, so a host that resolved to a public
  // address during validation cannot be re-pointed at an internal one.
  if (!allowPrivateWebhookTargets()) init.dispatcher = publicOnlyDispatcher();
  return fetch(url, init);
}

export async function sendTelegramAlert(
  config: TelegramConfig,
  alert: AlertMessage,
  options?: SendOptions
): Promise<void> {
  const response = await postJson(
    `https://api.telegram.org/bot${config.botToken}/sendMessage`,
    {
      chat_id: config.chatId,
      text: renderTelegramHtml(alert),
      parse_mode: 'HTML',
      disable_web_page_preview: false,
    },
    options
  );

  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as { description?: unknown } | null;
    const description = typeof error?.description === 'string' ? error.description : null;
    throw new Error(description ?? `Telegram API error (HTTP ${response.status})`);
  }
}

export async function sendSlackAlert(
  config: WebhookUrlConfig,
  alert: AlertMessage,
  options?: SendOptions
): Promise<void> {
  const url = linkableUrl(alert.url);
  const blocks: unknown[] = [{ type: 'section', text: { type: 'mrkdwn', text: renderSlackBody(alert) } }];
  // Slack rejects the whole message (invalid_blocks) for a button without a valid URL.
  if (url) {
    blocks.push({
      type: 'actions',
      elements: [{ type: 'button', text: { type: 'plain_text', text: 'View Details' }, url }],
    });
  }

  const response = await postJson(
    config.webhookUrl,
    { text: `${statusEmoji(alert.status)} ${alert.title}`, blocks },
    options
  );

  if (!response.ok) {
    throw new Error(`Slack webhook failed (HTTP ${response.status})`);
  }
}

export async function sendDiscordAlert(
  config: WebhookUrlConfig,
  alert: AlertMessage,
  options?: SendOptions
): Promise<void> {
  const url = linkableUrl(alert.url);
  const response = await postJson(
    config.webhookUrl,
    {
      embeds: [
        {
          title: `${statusEmoji(alert.status)} ${alert.title}`,
          description: renderDiscordBody(alert),
          ...(url ? { url } : {}),
          color: DISCORD_COLOR[alert.status] ?? 9807270,
          timestamp: new Date().toISOString(),
        },
      ],
    },
    options
  );

  if (!response.ok) {
    throw new Error(`Discord webhook failed (HTTP ${response.status})`);
  }
}
