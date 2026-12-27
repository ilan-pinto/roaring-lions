/**
 * GH-3004: a database's size as D1 reports it with a query's result, `meta.size_after`: on `run()`, `all()` and each statement
 * of a `batch()`, never on `first()`. Cloudflare's API reference gives it "in bytes", and the local runtime reports bytes in
 * pages of 4,096. The smallest database is several pages, so a figure under one page is not a size: it is no reading, like a
 * missing one, and is never taken for a full database or an empty one.
 */
export const DB_PAGE_BYTES = 4096;

/** The size on one result, in bytes; null when it carries none that can be bytes. */
export function dbSizeOf(result: unknown): number | null {
  const size = (result as { meta?: { size_after?: unknown } } | null | undefined)?.meta?.size_after;
  return typeof size === 'number' && Number.isFinite(size) && size >= DB_PAGE_BYTES ? size : null;
}

/** The size after a batch's whole write: the last statement's result that carries one. */
export function dbSizeAfter(results: readonly unknown[]): number | null {
  for (let i = results.length - 1; i >= 0; i--) {
    const size = dbSizeOf(results[i]);
    if (size !== null) return size;
  }
  return null;
}
