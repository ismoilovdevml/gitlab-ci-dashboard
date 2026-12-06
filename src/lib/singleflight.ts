/**
 * In-process request coalescing ("singleflight"): concurrent calls with the same key share one
 * execution of `fn` and receive its result (or its error). The key is released as soon as the
 * call settles, so later calls run `fn` again. Use it on cache misses so N concurrent requests
 * for a cold key cause one upstream fetch instead of N.
 */
export function createSingleflight() {
  const inFlight = new Map<string, Promise<unknown>>();

  function run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = inFlight.get(key);
    if (existing) return existing as Promise<T>;

    // fn starts on the next microtask, so the key is registered before it can settle
    // (even when fn throws synchronously).
    const promise = Promise.resolve()
      .then(fn)
      .finally(() => {
        inFlight.delete(key);
      });
    inFlight.set(key, promise);
    return promise;
  }

  return {
    run,
    /** Number of keys currently in flight (for tests and diagnostics). */
    size: () => inFlight.size,
  };
}

const shared = createSingleflight();

/** Coalesce concurrent calls for `key` in the shared process-wide group. */
export function singleflight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return shared.run(key, fn);
}
