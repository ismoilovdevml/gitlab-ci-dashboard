/**
 * Maps `items` through `fn` with at most `limit` calls in flight, keeping the
 * input order in the result. Unlike fixed-size batches, a slow item does not
 * hold back the next ones. The first rejection rejects the whole call and no
 * new items are started after it (or after `signal` aborts).
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const workers = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  let next = 0;
  let failed = false;

  async function worker(): Promise<void> {
    while (!failed && next < items.length) {
      signal?.throwIfAborted();
      const index = next++;
      try {
        results[index] = await fn(items[index], index);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }

  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}
