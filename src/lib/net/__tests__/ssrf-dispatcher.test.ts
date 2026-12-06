/**
 * @jest-environment node
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Dispatcher } from 'undici';
import { publicOnlyDispatcher, publicOnlyLookup, UnsafeTargetError } from '../ssrf';

// Real sockets and real DNS: `localhost` resolves to a loopback address, which
// is exactly what a rebinding DNS server would hand out on the second lookup.
describe('publicOnlyDispatcher', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createServer((_req, res) => res.end('internal'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('refuses to connect when the host resolves to a private address at connect time', async () => {
    const init = { dispatcher: publicOnlyDispatcher() } as RequestInit & { dispatcher: Dispatcher };
    const error = await fetch(`http://localhost:${port}/`, init).then(
      () => null,
      (e: unknown) => e
    );
    // fetch wraps connection errors ("fetch failed"); the cause is ours.
    expect((error as Error).name).toBe('TypeError');
    expect(String(((error as Error).cause as Error).message)).toMatch(/private or local network address/);
  });

  it('connects normally without the dispatcher (the server is reachable)', async () => {
    const res = await fetch(`http://localhost:${port}/`);
    expect(await res.text()).toBe('internal');
  });
});

describe('publicOnlyLookup', () => {
  function lookupResult(hostname: string, options: { all?: boolean } = {}) {
    return new Promise<{ error: Error | null; address: unknown; family?: number }>((resolve) =>
      publicOnlyLookup(hostname, options, (error, address, family) => resolve({ error, address, family }))
    );
  }

  it('fails for a name that resolves to loopback', async () => {
    const { error } = await lookupResult('localhost');
    expect(error).toBeInstanceOf(UnsafeTargetError);
  });

  it('passes public addresses through, in the shape the caller asked for', async () => {
    const single = await lookupResult('8.8.8.8');
    expect(single.error).toBeNull();
    expect(single.address).toBe('8.8.8.8');
    expect(single.family).toBe(4);

    const all = await lookupResult('8.8.8.8', { all: true });
    expect(all.address).toEqual([{ address: '8.8.8.8', family: 4 }]);
  });
});
