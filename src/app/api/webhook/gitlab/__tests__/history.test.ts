/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';
import { POST } from '../route';
import prisma from '@/lib/db/prisma';
import { cacheHelpers } from '@/lib/db/redis';

// Webhook hosts in these tests are fake; resolve them to a public address for the SSRF check.
jest.mock('node:dns/promises', () => ({
  lookup: jest.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]),
}));

jest.mock('@/lib/db/redis', () => ({
  cacheHelpers: { invalidate: jest.fn().mockResolvedValue(0) },
}));

jest.mock('@/lib/db/prisma', () => ({
  __esModule: true,
  default: {
    alertChannel: { findMany: jest.fn() },
    alertHistory: { create: jest.fn() },
    organization: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn() },
  },
}));

const mockFindMany = prisma.alertChannel.findMany as jest.Mock;
const mockHistoryCreate = prisma.alertHistory.create as jest.Mock;

const WEBHOOK_SECRET = 'webhook-shared-secret';

function pipelineEvent(attrs: Record<string, unknown> = {}, project: Record<string, unknown> = {}) {
  return new NextRequest('http://localhost/api/webhook/gitlab', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Gitlab-Token': WEBHOOK_SECRET },
    body: JSON.stringify({
      object_kind: 'pipeline',
      project: { id: 7, name: 'demo', web_url: 'https://gitlab.example.com/demo', ...project },
      user: { name: 'Jane', username: 'jane' },
      object_attributes: {
        id: 99,
        iid: 1,
        ref: 'main',
        tag: false,
        sha: 'abc',
        status: 'failed',
        created_at: '',
        finished_at: '',
        duration: 61,
        url: 'https://gitlab.example.com/demo/-/pipelines/99',
        ...attrs,
      },
    }),
  });
}

function channel(type: string, config: Record<string, unknown>) {
  return { id: `id-${type}`, organizationId: null, type, enabled: true, config };
}

const historyRows = () => mockHistoryCreate.mock.calls.map((call) => call[0].data);

describe('POST /api/webhook/gitlab alert history', () => {
  const originalFetch = global.fetch;
  const originalSecret = process.env.GITLAB_WEBHOOK_SECRET;
  let fetchMock: jest.Mock;
  let consoleSpies: jest.SpyInstance[];

  beforeEach(() => {
    jest.clearAllMocks();
    consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined)
    );
    process.env.GITLAB_WEBHOOK_SECRET = WEBHOOK_SECRET;
    mockHistoryCreate.mockResolvedValue({});
    fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    consoleSpies.forEach((spy) => spy.mockRestore());
    global.fetch = originalFetch;
    if (originalSecret === undefined) delete process.env.GITLAB_WEBHOOK_SECRET;
    else process.env.GITLAB_WEBHOOK_SECRET = originalSecret;
  });

  it('records sent: true only for channels whose sender ran and succeeded', async () => {
    mockFindMany.mockResolvedValue([
      channel('slack', { webhookUrl: 'https://hooks.slack.test/ok' }),
      channel('email', { smtpHost: 'smtp.example.com', password: 'x' }),
      channel('webhook', { url: 'https://ops.example.com/hook' }),
    ]);

    const res = await POST(pipelineEvent());

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://hooks.slack.test/ok');
    // Email and generic webhook have no sender: nothing is attempted, nothing is recorded.
    expect(historyRows()).toEqual([expect.objectContaining({ channel: 'slack', sent: true, pipelineId: 99 })]);
  });

  it('records sent: false with the reason when the upstream rejects the alert', async () => {
    mockFindMany.mockResolvedValue([channel('discord', { webhookUrl: 'https://discord.test/hook' })]);
    fetchMock.mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });

    await POST(pipelineEvent());

    expect(historyRows()).toEqual([
      expect.objectContaining({ channel: 'discord', sent: false, error: 'Discord webhook failed (HTTP 404)' }),
    ]);
  });

  it('records sent: false without calling out when the stored config is unusable', async () => {
    mockFindMany.mockResolvedValue([
      channel('telegram', { chatId: '42' }),
      channel('slack', { webhookUrl: 'https://user:pw@hooks.slack.test/x' }),
    ]);

    await POST(pipelineEvent());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(historyRows()).toEqual([
      expect.objectContaining({ channel: 'telegram', sent: false, error: 'Bot token is not set' }),
      expect.objectContaining({ channel: 'slack', sent: false, error: 'Webhook URL must not contain credentials' }),
    ]);
  });

  it('does not turn a delivered alert into a failure when the history write fails', async () => {
    mockFindMany.mockResolvedValue([
      channel('slack', { webhookUrl: 'https://hooks.slack.test/a' }),
      channel('discord', { webhookUrl: 'https://discord.test/b' }),
    ]);
    mockHistoryCreate.mockRejectedValueOnce(new Error('db down'));

    const res = await POST(pipelineEvent());

    // 200 so GitLab does not retry and resend the alert; the next channel is still notified.
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(historyRows()).toEqual([
      expect.objectContaining({ channel: 'slack', sent: true }),
      expect.objectContaining({ channel: 'discord', sent: true }),
    ]);
  });

  it('stores the alert status (failed), not the event kind, in history', async () => {
    mockFindMany.mockResolvedValue([channel('slack', { webhookUrl: 'https://hooks.slack.test/ok' })]);

    await POST(pipelineEvent());

    expect(historyRows()).toEqual([expect.objectContaining({ status: 'failed', sent: true })]);
  });

  it("links to the pipeline from object_attributes.url (GitLab's field name)", async () => {
    mockFindMany.mockResolvedValue([channel('slack', { webhookUrl: 'https://hooks.slack.test/ok' })]);

    await POST(pipelineEvent());

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.blocks[1].elements[0].url).toBe('https://gitlab.example.com/demo/-/pipelines/99');
  });

  it('falls back to the project URL plus the pipeline id when url is missing', async () => {
    mockFindMany.mockResolvedValue([channel('slack', { webhookUrl: 'https://hooks.slack.test/ok' })]);

    await POST(pipelineEvent({ url: undefined }, { web_url: 'https://gitlab.example.com/demo/' }));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.blocks[1].elements[0].url).toBe('https://gitlab.example.com/demo/-/pipelines/99');
  });

  it('sends no link at all when neither URL is known (Slack would reject the blocks)', async () => {
    mockFindMany.mockResolvedValue([
      channel('slack', { webhookUrl: 'https://hooks.slack.test/ok' }),
      channel('telegram', { botToken: '1:abc', chatId: '42' }),
    ]);

    await POST(pipelineEvent({ url: undefined }, { web_url: undefined }));

    const bodies = fetchMock.mock.calls.map((call) => String(call[1].body));
    expect(bodies.every((b) => !b.includes('undefined'))).toBe(true);
    const slackBody = JSON.parse(bodies.find((b) => b.includes('blocks'))!);
    expect(slackBody.blocks).toHaveLength(1);
    const telegramBody = JSON.parse(bodies.find((b) => b.includes('chat_id'))!);
    expect(telegramBody.parse_mode).toBe('HTML');
    expect(telegramBody.text).not.toContain('<a href');
  });

  it('notifies channels in parallel with a per-channel timeout below GitLab\'s 10 s', async () => {
    mockFindMany.mockResolvedValue([
      channel('slack', { webhookUrl: 'https://hooks.slack.test/a' }),
      channel('discord', { webhookUrl: 'https://discord.test/b' }),
    ]);
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fetchMock.mockImplementation(async () => {
      await gate;
      return { ok: true, json: async () => ({}) };
    });

    const pending = POST(pipelineEvent());
    // Both requests start before either finishes.
    for (let i = 0; i < 20 && fetchMock.mock.calls.length < 2; i++) await new Promise((r) => setImmediate(r));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    release();
    expect((await pending).status).toBe(200);

    expect(timeout).toHaveBeenCalledTimes(2);
    for (const [ms] of timeout.mock.calls) expect(ms).toBeLessThan(10_000);
    timeout.mockRestore();
  });

  it('clears the cached history of the organization after recording', async () => {
    mockFindMany.mockResolvedValue([
      channel('slack', { webhookUrl: 'https://hooks.slack.test/a' }),
      { ...channel('discord', { webhookUrl: 'https://discord.test/b' }), organizationId: 'org1' },
    ]);

    await POST(pipelineEvent());

    const patterns = (cacheHelpers.invalidate as jest.Mock).mock.calls.map((c) => c[0]).sort();
    expect(patterns).toEqual(['history:default:*', 'history:org1:*']);
  });
});
