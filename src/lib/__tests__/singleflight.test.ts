/**
 * @jest-environment node
 */
import { createSingleflight } from '../singleflight';

describe('singleflight', () => {
  it('shares one execution between concurrent callers of the same key', async () => {
    const group = createSingleflight();
    let release: (v: number) => void = () => {};
    const fn = jest.fn(() => new Promise<number>((r) => (release = r)));

    const a = group.run('k', fn);
    const b = group.run('k', fn);
    await Promise.resolve();
    release(7);

    await expect(Promise.all([a, b])).resolves.toEqual([7, 7]);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(group.size()).toBe(0);
  });

  it('runs different keys independently', async () => {
    const group = createSingleflight();
    const fn = jest.fn(async () => 1);
    await Promise.all([group.run('a', fn), group.run('b', fn)]);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('shares a rejection and releases the key afterwards', async () => {
    const group = createSingleflight();
    const failing = jest.fn(async () => {
      throw new Error('boom');
    });

    const results = await Promise.allSettled([group.run('k', failing), group.run('k', failing)]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(failing).toHaveBeenCalledTimes(1);

    await expect(group.run('k', async () => 'ok')).resolves.toBe('ok');
  });

  it('releases the key when fn throws synchronously', async () => {
    const group = createSingleflight();
    const sync = (() => {
      throw new Error('sync');
    }) as unknown as () => Promise<never>;

    await expect(group.run('k', sync)).rejects.toThrow('sync');
    expect(group.size()).toBe(0);
  });

  it('runs again after the previous call settled', async () => {
    const group = createSingleflight();
    const fn = jest.fn(async () => 1);
    await group.run('k', fn);
    await group.run('k', fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
