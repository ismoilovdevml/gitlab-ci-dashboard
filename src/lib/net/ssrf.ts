/**
 * Server-side request forgery guard for outbound requests to URLs that users
 * control (alert webhook URLs, redirects returned by GitLab).
 *
 * Two layers: `assertPublicUrl` resolves the host up front and gives a clear
 * error, and `publicOnlyDispatcher` re-checks the address the socket actually
 * connects to, so a DNS server that answers differently on the second lookup
 * (rebinding) cannot reach a private address. Callers also refuse redirects
 * (or re-check every hop).
 */
import dns, { type LookupAddress, type LookupOptions } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Agent, type Dispatcher } from 'undici';

/** The target is not allowed; the message is safe to show to the user. */
export class UnsafeTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeTargetError';
  }
}

const BLOCKED = new BlockList();

const BLOCKED_IPV4: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this network", includes 0.0.0.0
  ['10.0.0.0', 8], // RFC 1918
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, includes cloud metadata 169.254.169.254
  ['172.16.0.0', 12], // RFC 1918
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16], // RFC 1918
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, includes broadcast
];

const BLOCKED_IPV6: Array<[string, number]> = [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
];

for (const [network, prefix] of BLOCKED_IPV4) BLOCKED.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of BLOCKED_IPV6) BLOCKED.addSubnet(network, prefix, 'ipv6');

/**
 * Whether an IP literal is loopback, private, link-local or otherwise not a
 * public unicast address. IPv4-mapped IPv6 addresses (::ffff:a.b.c.d) are
 * checked as the IPv4 address they carry. Anything that is not an IP literal
 * counts as private.
 */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return BLOCKED.check(address, 'ipv4');
  if (family === 6) return BLOCKED.check(address, 'ipv6');
  return true;
}

/** `[::1]` (URL hostname form) -> `::1`. */
function bareHostname(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

/** Resolve a hostname and throw unless every address is public. */
export async function assertPublicHost(hostname: string): Promise<void> {
  const host = bareHostname(hostname);
  if (!host) throw new UnsafeTargetError('The URL has no host');

  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);
    } catch {
      throw new UnsafeTargetError(`The host ${host} could not be resolved`);
    }
  }

  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new UnsafeTargetError(`The host ${host} points to a private or local network address`);
  }
}

/** Throw unless `url` is http(s) and its host resolves only to public addresses. */
export async function assertPublicUrl(url: string | URL): Promise<void> {
  let parsed: URL;
  try {
    parsed = typeof url === 'string' ? new URL(url) : url;
  } catch {
    throw new UnsafeTargetError('The URL is not valid');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeTargetError('The URL must use http or https');
  }
  await assertPublicHost(parsed.hostname);
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number
) => void;

/**
 * `dns.lookup` replacement for outbound sockets: resolves as usual, then fails
 * the connection if any resolved address is private.
 */
export function publicOnlyLookup(hostname: string, options: LookupOptions, callback: LookupCallback): void {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, []);
      return;
    }
    const list = addresses as LookupAddress[];
    if (list.length === 0 || list.some((entry) => isPrivateAddress(entry.address))) {
      callback(new UnsafeTargetError(`The host ${hostname} points to a private or local network address`), []);
      return;
    }
    if (options.all) callback(null, list);
    else callback(null, list[0].address, list[0].family);
  });
}

let publicDispatcher: Agent | null = null;

/**
 * Dispatcher for `fetch(url, { dispatcher })` whose sockets can only connect to
 * public addresses, checked at connect time (closes DNS rebinding).
 * IP-literal hosts skip DNS, so callers still run `assertPublicUrl` first.
 */
export function publicOnlyDispatcher(): Dispatcher {
  publicDispatcher ??= new Agent({ connect: { lookup: publicOnlyLookup } });
  return publicDispatcher;
}

function envFlag(name: string): boolean {
  return process.env[name]?.trim().toLowerCase() === 'true';
}

/**
 * ALLOW_PRIVATE_WEBHOOK_TARGETS=true lets alert webhooks point at intranet
 * hosts (self-hosted Mattermost, Rocket.Chat, ...).
 */
export function allowPrivateWebhookTargets(): boolean {
  return envFlag('ALLOW_PRIVATE_WEBHOOK_TARGETS');
}

/**
 * ALLOW_PRIVATE_ARTIFACT_REDIRECTS=true lets artifact downloads follow GitLab's
 * redirect to object storage on a private network (MinIO next to a
 * self-hosted GitLab).
 */
export function allowPrivateArtifactRedirects(): boolean {
  return envFlag('ALLOW_PRIVATE_ARTIFACT_REDIRECTS');
}
