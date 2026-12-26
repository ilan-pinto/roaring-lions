// GH-1384: the balance gates over every branch mix, split into parts that run side by side.

/** `list`'s share for part `spec` ("2/4" is the second of four), round-robin, so the parts together hold every entry
 *  exactly once. No spec is the whole list; anything else is an error, never a silently empty part. */
export function partOf<T>(list: readonly T[], spec: string | undefined): T[] {
  if (spec === undefined) return [...list];
  const m = /^(\d+)\/(\d+)$/.exec(spec);
  const i = Number(m?.[1]);
  const n = Number(m?.[2]);
  if (m === null || i < 1 || i > n || n > list.length) {
    throw new Error(`--part=${spec}: want i/n with 1 <= i <= n <= ${list.length}`);
  }
  return list.filter((_, k) => k % n === i - 1);
}
