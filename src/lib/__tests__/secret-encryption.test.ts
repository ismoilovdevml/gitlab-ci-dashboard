/**
 * @jest-environment node
 */
import { decryptSecret, decryptToken, encryptSecret, encryptToken, isEncryptedSecret } from '@/lib/gitlab/token';
import {
  ChannelSecretError,
  maskChannelConfig,
  openChannelConfig,
  openChannelConfigLenient,
  sealChannelConfig,
} from '@/lib/notifications/channel-config';

jest.mock('@/lib/db/prisma', () => ({ __esModule: true, default: {} }));

const SLACK_URL = 'https://hooks.slack.com/services/T000/B000/SLACKSECRETVALUE1234';
const BOT_TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';

describe('secret encryption at rest', () => {
  const originalKey = process.env.TOKEN_ENCRYPTION_KEY;
  const originalLegacy = process.env.LICENSE_ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.TOKEN_ENCRYPTION_KEY = 'test-key-for-channel-secrets';
    delete process.env.LICENSE_ENCRYPTION_KEY;
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = originalKey;
    if (originalLegacy !== undefined) process.env.LICENSE_ENCRYPTION_KEY = originalLegacy;
  });

  it('encrypts with a sec: prefix and decrypts back', () => {
    const sealed = encryptSecret('hello');
    expect(sealed).toMatch(/^sec:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(isEncryptedSecret(sealed)).toBe(true);
    expect(encryptSecret('hello')).not.toBe(sealed); // random IV
    expect(decryptSecret(sealed)).toBe('hello');
  });

  it('keeps tok: and sec: values apart', () => {
    const secret = encryptSecret('x');
    const token = encryptToken('y');
    expect(decryptToken(secret)).toBe(secret);
    expect(decryptSecret(token)).toBe(token);
  });

  it('stores plain text when no key is configured, and returns legacy plain text as-is', () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    expect(encryptSecret('plain')).toBe('plain');
    expect(decryptSecret('plain')).toBe('plain');
  });

  it('fails to decrypt with a different key', () => {
    const sealed = encryptSecret('hello');
    process.env.TOKEN_ENCRYPTION_KEY = 'another-key';
    expect(() => decryptSecret(sealed)).toThrow();
  });

  describe('channel configs', () => {
    it('seals only the secret fields of the channel type', () => {
      const sealed = sealChannelConfig('slack', { webhookUrl: SLACK_URL, channel: '#ci' });
      expect(sealed.channel).toBe('#ci');
      expect(String(sealed.webhookUrl)).toMatch(/^sec:/);
      expect(JSON.stringify(sealed)).not.toContain('SLACKSECRETVALUE');

      const telegram = sealChannelConfig('telegram', { botToken: BOT_TOKEN, chatId: '-100' });
      expect(telegram.chatId).toBe('-100');
      expect(String(telegram.botToken)).toMatch(/^sec:/);

      const webhook = sealChannelConfig('webhook', { url: 'https://ops.example.com/x' });
      expect(String(webhook.url)).toMatch(/^sec:/);
    });

    it('does not double-encrypt and opens back to the original', () => {
      const once = sealChannelConfig('discord', { webhookUrl: SLACK_URL });
      const twice = sealChannelConfig('discord', once);
      expect(twice).toEqual(once);
      expect(openChannelConfig('discord', twice)).toEqual({ webhookUrl: SLACK_URL });
    });

    it('reads rows saved before encryption unchanged', () => {
      const legacy = { webhookUrl: SLACK_URL, channel: '#ci' };
      expect(openChannelConfig('slack', legacy)).toEqual(legacy);
    });

    it('masks from the decrypted value so the hint still shows', () => {
      const sealed = sealChannelConfig('slack', { webhookUrl: SLACK_URL, channel: '#ci' });
      expect(maskChannelConfig('slack', sealed)).toEqual({ webhookUrl: '***1234', channel: '#ci' });
    });

    it('reports undecryptable secrets, or treats them as unset when lenient', () => {
      const sealed = sealChannelConfig('slack', { webhookUrl: SLACK_URL, channel: '#ci' });
      process.env.TOKEN_ENCRYPTION_KEY = 'rotated-key';
      expect(() => openChannelConfig('slack', sealed)).toThrow(ChannelSecretError);
      expect(openChannelConfigLenient('slack', sealed)).toEqual({ channel: '#ci' });
      expect(maskChannelConfig('slack', sealed)).toEqual({ channel: '#ci' });
    });
  });
});
