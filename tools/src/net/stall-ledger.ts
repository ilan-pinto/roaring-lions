/**
 * The room's OWN stall, charged to the seat it names, by reason (GH-2958 part 2): what `net:stall-seat` and
 * `net:rejoin-measure` read from a local relay's room every 50 ms. A pause charges nobody. Pure; `stall-seat.test.ts`
 * covers it.
 */
export interface StallLedger {
  /** Milliseconds charged to each seat, by reason. */
  bySeat: [{ behind: number; gone: number }, { behind: number; gone: number }];
  /** The longest single stall charged to each seat: one unbroken spell, whatever its reason became along the way. */
  longest: [number, number];
  /** Milliseconds the room was paused (never charged). */
  pausedMs: number;
  /** Internal: the stall running at the last reading. */
  open: { seat: 0 | 1; since: number } | null;
}
export const newLedger = (): StallLedger => ({ bySeat: [{ behind: 0, gone: 0 }, { behind: 0, gone: 0 }], longest: [0, 0], pausedMs: 0, open: null });

/** One reading of the room at `now`, `dt` after the last: the stall it names is charged `dt` to its seat and reason; a
 *  paused room charges nobody. */
export function chargeStall(l: StallLedger, now: number, dt: number, st: { status: string; stall: { reason: 'behind' | 'gone'; seat: 0 | 1 } | null; pause: unknown } | null): void {
  const stall = st !== null && st.status === 'stalled' && st.pause === null ? st.stall : null;
  if (st !== null && st.pause !== null && st.pause !== undefined) l.pausedMs += dt;
  if (l.open !== null && (stall === null || stall.seat !== l.open.seat)) l.open = null;
  if (stall === null) return;
  l.bySeat[stall.seat][stall.reason] += dt;
  if (l.open === null) l.open = { seat: stall.seat, since: now - dt };
  l.longest[stall.seat] = Math.max(l.longest[stall.seat], now - l.open.since);
}

