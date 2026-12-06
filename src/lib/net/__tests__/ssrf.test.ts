/**
 * @jest-environment node
 */
import { lookup } from 'node:dns/promises';
import {
  allowPrivateArtifactRedirects,
  allowPrivateWebhookTargets,
  assertPublicHost,
  assertPublicUrl,
  isPrivateAddress,
  UnsafeTargetError,
} from '../ssrf';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));

const mockLookup = lookup as unknown as jest.Mock;

function resolvesTo(...addresses: string[]) {
  mockLookup.mockResolvedValue(addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
}

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.10',
    '169.254.169.254',
    '169.254.0.1',
    '100.64.0.1',
    '100.127.255.255',
    '0.0.0.0',
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    'not-an-ip',
  ])('blocks %s', (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'allows %s',
    (address) => {
      expect(isPrivateAddress(address)).toBe(false);
    }
  );
});

describe('assertPublicHost / assertPublicUrl', () => {
  beforeEach(() => mockLookup.mockReset());

  it('accepts a host whose addresses are all public', async () => {
    resolvesTo('93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946');
    await expect(assertPublicHost('example.com')).resolves.toBeUndefined();
    expect(mockLookup).toHaveBeenCalledWith('example.com', { all: true, verbatim: true });
  });

  it('rejects a host when any resolved address is private', async () => {
    resolvesTo('93.184.216.34', '10.0.0.5');
    await expect(assertPublicHost('mixed.example.com')).rejects.toThrow(UnsafeTargetError);
  });

  it('rejects hosts that resolve to loopback (localhost)', async () => {
    resolvesTo('127.0.0.1', '::1');
    await expect(assertPublicUrl('http://localhost:6379/')).rejects.toThrow(/private or local/);
  });

  it('rejects a host that does not resolve', async () => {
    mockLookup.mockRejectedValue(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }));
    await expect(assertPublicHost('nope.invalid')).rejects.toThrow('could not be resolved');
  });

  it.each([
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]:8080/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://[fe80::1]/',
    'http://0.0.0.0/',
  ])('rejects IP literal %s without a DNS lookup', async (url) => {
    await expect(assertPublicUrl(url)).rejects.toThrow(UnsafeTargetError);
    expect(mockLookup).not.toHaveBeenCalled();
  });

  it('rejects non-http schemes and invalid URLs', async () => {
    await expect(assertPublicUrl('file:///etc/passwd')).rejects.toThrow('http or https');
    await expect(assertPublicUrl('not a url')).rejects.toThrow('not valid');
  });

  it('accepts a public IP literal', async () => {
    await expect(assertPublicUrl('https://8.8.8.8/hook')).resolves.toBeUndefined();
  });
});

describe('opt-out flags', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('are off unless set to true', () => {
    delete process.env.ALLOW_PRIVATE_WEBHOOK_TARGETS;
    process.env.ALLOW_PRIVATE_ARTIFACT_REDIRECTS = '1';
    expect(allowPrivateWebhookTargets()).toBe(false);
    expect(allowPrivateArtifactRedirects()).toBe(false);

    process.env.ALLOW_PRIVATE_WEBHOOK_TARGETS = 'TRUE';
    process.env.ALLOW_PRIVATE_ARTIFACT_REDIRECTS = 'true';
    expect(allowPrivateWebhookTargets()).toBe(true);
    expect(allowPrivateArtifactRedirects()).toBe(true);
  });
});
