/**
 * @jest-environment node
 */
import {
  ChannelConfigError,
  isDeliverableChannelType,
  parseTelegramConfig,
  parseWebhookUrlConfig,
  sendChannelAlert,
  sendDiscordAlert,
  sendSlackAlert,
  sendTelegramAlert,
  sealChannelConfig,
} from '@/lib/notifications';
import { renderTelegramHtml, type AlertMessage } from '@/lib/notifications/senders';
import { startMockWebhookServer, type MockWebhookServer } from '@/lib/notifications/testing/mock-webhook-server';
import { lookup } from 'node:dns/promises';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));
const mockLookup = lookup as unknown as jest.Mock;

const ALERT: AlertMessage = {
  title: 'Pipeline FAILED',
  fields: [{ label: 'Project', value: 'demo' }],
  url: 'https://gitlab.example.com/demo/-/pipelines/1',
  status: 'failed',
};

describe('notification senders', () => {
  let server: MockWebhookServer;

  beforeEach(async () => {
    server = await startMockWebhookServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it('posts a Slack message to the webhook URL', async () => {
    await sendSlackAlert({ webhookUrl: server.url('/services/T/B/X') }, ALERT);

    expect(server.requests).toHaveLength(1);
    const [req] = server.requests;
    expect(req.method).toBe('POST');
    expect(req.path).toBe('/services/T/B/X');
    expect(req.headers['content-type']).toBe('application/json');
    expect(req.body).toMatchObject({
      text: '❌ Pipeline FAILED',
      blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: '*Pipeline FAILED*\n\n*Project:* demo' } },
        { type: 'actions', elements: [{ url: ALERT.url }] },
      ],
    });
  });

  it('posts a Discord embed to the webhook URL', async () => {
    await sendDiscordAlert({ webhookUrl: server.url() }, { ...ALERT, status: 'success' });

    expect(server.requests[0].body).toMatchObject({
      embeds: [{ title: '✅ Pipeline FAILED', description: '**Project:** demo', url: ALERT.url, color: 3066993 }],
    });
  });

  it('reports the upstream status when the webhook rejects the message', async () => {
    server.respondWith(404);

    await expect(sendSlackAlert({ webhookUrl: server.url() }, ALERT)).rejects.toThrow(
      'Slack webhook failed (HTTP 404)'
    );
    await expect(sendDiscordAlert({ webhookUrl: server.url() }, ALERT)).rejects.toThrow(
      'Discord webhook failed (HTTP 404)'
    );
  });

  it('does not follow redirects from a webhook URL', async () => {
    server.respondWith(307, server.url('/elsewhere'));

    await expect(sendSlackAlert({ webhookUrl: server.url('/hook') }, ALERT)).rejects.toThrow();
    expect(server.requests.map((r) => r.path)).toEqual(['/hook']);
  });

  it('sends a Telegram message through the Bot API', async () => {
    const originalFetch = global.fetch;
    const fetchMock = jest.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      await sendTelegramAlert({ botToken: '123:abc', chatId: '-100' }, ALERT);
    } finally {
      global.fetch = originalFetch;
    }

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.telegram.org/bot123:abc/sendMessage');
    expect(JSON.parse(init.body as string)).toMatchObject({ chat_id: '-100', parse_mode: 'HTML' });
  });

  it('omits the Slack button and Discord link when the alert has no usable URL', async () => {
    for (const url of [undefined, '', 'undefined', 'javascript:alert(1)']) {
      await sendSlackAlert({ webhookUrl: server.url('/s') }, { ...ALERT, url });
      await sendDiscordAlert({ webhookUrl: server.url('/d') }, { ...ALERT, url });
    }
    for (const req of server.requests) {
      const body = req.body as { blocks?: Array<{ type: string }>; embeds?: Array<Record<string, unknown>> };
      if (req.path === '/s') {
        expect(body.blocks?.map((b) => b.type)).toEqual(['section']);
      } else {
        expect(body.embeds?.[0]).not.toHaveProperty('url');
      }
    }
    expect(server.requests).toHaveLength(8);
  });

  it('escapes user content for Slack mrkdwn and Discord markdown', async () => {
    const alert: AlertMessage = {
      title: 'Pipeline <FAILED> & co',
      status: 'failed',
      fields: [
        { label: 'Project', value: 'my_service *x*' },
        { label: 'Branch', value: 'feat/`tick`', code: true },
      ],
    };
    await sendSlackAlert({ webhookUrl: server.url('/s') }, alert);
    await sendDiscordAlert({ webhookUrl: server.url('/d') }, alert);

    const slack = server.requests[0].body as { blocks: Array<{ text: { text: string } }> };
    expect(slack.blocks[0].text.text).toBe(
      "*Pipeline &lt;FAILED&gt; &amp; co*\n\n*Project:* my_service *x*\n*Branch:* `feat/'tick'`"
    );
    const discord = server.requests[1].body as { embeds: Array<{ description: string }> };
    expect(discord.embeds[0].description).toBe("**Project:** my\\_service \\*x\\*\n**Branch:** `feat/'tick'`");
  });

  it("uses Telegram's error description, or the status when there is none", async () => {
    const originalFetch = global.fetch;
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(new Response('{"description":"Bad Request: chat not found"}', { status: 400 }))
      .mockResolvedValueOnce(new Response('<html>', { status: 502 })) as unknown as typeof fetch;
    try {
      const config = { botToken: '123:abc', chatId: '-100' };
      await expect(sendTelegramAlert(config, ALERT)).rejects.toThrow('Bad Request: chat not found');
      await expect(sendTelegramAlert(config, ALERT)).rejects.toThrow('Telegram API error (HTTP 502)');
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe('Telegram HTML rendering', () => {
  it('escapes every dynamic value so names like my_service cannot break parsing', () => {
    const text = renderTelegramHtml({
      title: 'Pipeline <b>FAILED</b>',
      status: 'failed',
      fields: [
        { label: 'Project', value: 'my_service & <script>' },
        { label: 'Branch', value: 'feature/*bold*_x_', code: true },
      ],
      lines: ['  • fix [link](x) <i>'],
      url: 'https://gitlab.example.com/g/my_service/-/pipelines/1?a=1&b="2"',
    });

    expect(text).toBe(
      [
        '❌ <b>Pipeline &lt;b&gt;FAILED&lt;/b&gt;</b>',
        '<b>Project:</b> my_service &amp; &lt;script&gt;\n<b>Branch:</b> <code>feature/*bold*_x_</code>\n  • fix [link](x) &lt;i&gt;',
        '🔗 <a href="https://gitlab.example.com/g/my_service/-/pipelines/1?a=1&amp;b=%222%22">View details</a>',
      ].join('\n\n')
    );
  });

  it('leaves the link out when there is no URL', () => {
    const text = renderTelegramHtml({ title: 'T', status: 'success', url: undefined });
    expect(text).toBe('✅ <b>T</b>');
    expect(text).not.toContain('undefined');
  });
});

describe('send-time webhook target check', () => {
  const originalFetch = global.fetch;
  const originalFlag = process.env.ALLOW_PRIVATE_WEBHOOK_TARGETS;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    mockLookup.mockReset();
    delete process.env.ALLOW_PRIVATE_WEBHOOK_TARGETS;
    fetchMock = jest.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalFlag === undefined) delete process.env.ALLOW_PRIVATE_WEBHOOK_TARGETS;
    else process.env.ALLOW_PRIVATE_WEBHOOK_TARGETS = originalFlag;
  });

  it.each([
    'http://169.254.169.254/latest/meta-data/',
    'http://127.0.0.1:6379/',
    'http://[::1]/hook',
    'http://10.0.0.8/hook',
  ])('refuses to post to %s', async (webhookUrl) => {
    await expect(sendChannelAlert('slack', { webhookUrl }, ALERT)).rejects.toThrow(ChannelConfigError);
    await expect(sendChannelAlert('discord', { webhookUrl }, ALERT)).rejects.toThrow(/ALLOW_PRIVATE_WEBHOOK_TARGETS/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a hostname that resolves to a private address', async () => {
    mockLookup.mockResolvedValue([{ address: '192.168.1.5', family: 4 }]);
    await expect(
      sendChannelAlert('slack', { webhookUrl: 'https://hooks.internal.example/x' }, ALERT)
    ).rejects.toThrow(ChannelConfigError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('decrypts a sealed stored config before sending', async () => {
    const originalKey = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = 'senders-test-key';
    try {
      mockLookup.mockResolvedValue([{ address: '34.1.2.3', family: 4 }]);
      const sealed = sealChannelConfig('slack', { webhookUrl: 'https://hooks.slack.com/services/x' });
      expect(String(sealed.webhookUrl)).toMatch(/^sec:/);

      await sendChannelAlert('slack', sealed, ALERT);
      expect(fetchMock.mock.calls[0][0]).toBe('https://hooks.slack.com/services/x');

      process.env.TOKEN_ENCRYPTION_KEY = 'rotated';
      await expect(sendChannelAlert('slack', sealed, ALERT)).rejects.toThrow(ChannelConfigError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      if (originalKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
      else process.env.TOKEN_ENCRYPTION_KEY = originalKey;
    }
  });

  it('posts to a public host', async () => {
    mockLookup.mockResolvedValue([{ address: '34.1.2.3', family: 4 }]);
    await sendChannelAlert('slack', { webhookUrl: 'https://hooks.slack.com/services/x' }, ALERT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('allows private targets with ALLOW_PRIVATE_WEBHOOK_TARGETS=true', async () => {
    process.env.ALLOW_PRIVATE_WEBHOOK_TARGETS = 'true';
    await sendChannelAlert('discord', { webhookUrl: 'http://10.0.0.8/hook' }, ALERT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockLookup).not.toHaveBeenCalled();
  });

  it('passes the timeout through to the request', async () => {
    mockLookup.mockResolvedValue([{ address: '34.1.2.3', family: 4 }]);
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    await sendChannelAlert('slack', { webhookUrl: 'https://hooks.slack.com/x' }, ALERT, { timeoutMs: 1234 });
    expect(timeout).toHaveBeenCalledWith(1234);
    timeout.mockRestore();
  });
});

describe('channel config parsing', () => {
  it('accepts deliverable channel types only', () => {
    expect(['telegram', 'slack', 'discord'].every(isDeliverableChannelType)).toBe(true);
    expect(isDeliverableChannelType('email')).toBe(false);
    expect(isDeliverableChannelType('webhook')).toBe(false);
    expect(isDeliverableChannelType(undefined)).toBe(false);
  });

  it('requires a bot token and chat id', () => {
    expect(parseTelegramConfig({ botToken: ' t ', chatId: '1', enabled: true })).toEqual({
      botToken: 't',
      chatId: '1',
    });
    expect(() => parseTelegramConfig({ chatId: '1' })).toThrow(new ChannelConfigError('Bot token is not set'));
    expect(() => parseTelegramConfig(null)).toThrow(ChannelConfigError);
  });

  it.each([
    [{}, 'Webhook URL is not set'],
    [{ webhookUrl: 'not a url' }, 'Webhook URL is not a valid URL'],
    [{ webhookUrl: 'file:///etc/passwd' }, 'Webhook URL must use http or https'],
  ])('rejects webhook config %p', (config, message) => {
    expect(() => parseWebhookUrlConfig(config)).toThrow(new ChannelConfigError(message));
  });

  it('refuses to send with an incomplete config', async () => {
    const originalFetch = global.fetch;
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      await expect(sendChannelAlert('slack', { webhookUrl: '' }, ALERT)).rejects.toThrow(ChannelConfigError);
    } finally {
      global.fetch = originalFetch;
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
