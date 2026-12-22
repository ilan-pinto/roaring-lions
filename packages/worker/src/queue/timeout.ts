/**
 * GH-687 slice 1 (review F4): every await on a thing outside the object's own storage (a D1 read, a room's stub) is bounded, and
 * FAILS CLOSED: a timeout rejects, and each caller turns a rejection into its refusal. One hung read must not hold the object's
 * serialised wake chain (`settleSoon`) and so stall every other player.
 */
export const IO_TIMEOUT_MS = 2500;

export async function withTimeout<T>(work: Promise<T>, ms: number = IO_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
