/**
 * How many room frames one animation frame may run (N1b, R-B7). A seat that
 * rejoins mid-match receives the whole log and must run it down while the
 * room keeps adding 20 frames a second; at the normal cap of 4 a frame (240
 * ticks a second at 60 fps) a 12,000-tick log takes about a minute. Far
 * behind, it runs as many ticks as fit in a frame's budget at the measured
 * cost per tick. The battlefield only ever uses this to RAISE its cap.
 *
 * App code on the frame clock: the cost is wall time measured around the
 * battlefield's own `stepFrames`, never anything the sim reads.
 */

import type { TransportStatus } from '@lions/net';

/** In a room the room's clock is the only clock (R33): a render frame runs up
 *  to this many of the frames the transport holds, whatever the local pause
 *  or speed, so a client that fell behind catches up at 4x without one long
 *  frame. It is the floor: while far behind (a rejoin's whole log, live or
 *  stalled), `roomTickCap` raises it to what fits a frame's budget (R-B7, I-1).
 *  Single-player keeps its accumulator. */
export const MAX_CATCHUP_TICKS = 4;

/** How many ticks this animation frame may run: the normal cap when nearly
 *  caught up; while far behind, as many as fit in `budgetMs` at the measured
 *  cost per tick. */
export function catchUpTicks(behind: number, msPerTick: number, budgetMs = 12, normalCap = 4): number {
  if (behind <= 0) return 0;
  if (behind <= normalCap * 2) return Math.min(behind, normalCap);
  const fit = Math.floor(budgetMs / Math.max(msPerTick, 0.05));
  return Math.max(1, Math.min(behind, Math.max(normalCap, fit)));
}

/** The cost per tick to start from, before anything has been measured:
 *  pessimistic, so the first frame after a log is not a long one. */
export const INITIAL_TICK_COST_MS = 2;

/** One step of the exponential moving average of the cost per tick. A
 *  sample that is not a finite, non-negative number is ignored. */
export function tickCostEma(prev: number, sampleMs: number, alpha = 0.2): number {
  if (!Number.isFinite(sampleMs) || sampleMs < 0) return prev;
  return prev + alpha * (sampleMs - prev);
}

/** What one animation frame of a ROOM may run (the battlefield's loop):
 *  the floor, or -- far behind -- what fits the frame's budget, while live,
 *  stalled or paused; in every other status the floor. `held` is the clock's
 *  backlog (`WsTransport.behind()`); a `live` status carries its own, which
 *  stands in when none is given.
 *
 *  A stall raises the cap as live does (I-1): a reload rejoin keeps its old
 *  ack in the room, so the room behind-stalls on it 2 s into its replay and
 *  it spends most of the replay `stalled`, with the other seat frozen. R31
 *  needs only that a stalled seat go on running the frames it holds -- a cap
 *  of at least 1 -- and `max(floor, ...)` keeps the floor. A pause too: it
 *  mints no frames, so only a seat that rejoined into it (the room sends its
 *  log ahead of the pause in force) can be far behind, and that is the same
 *  replay with both seats held. Near caught up every case is the floor. */
export function roomTickCap(status: TransportStatus, tickCostMs: number, held?: number, waitedOn?: { seat: number; budgetMs: number }): number {
  switch (status.kind) {
    case 'live':
      return Math.max(MAX_CATCHUP_TICKS, catchUpTicks(held ?? status.behind, tickCostMs));
    case 'stalled': {
      // GH-2958 measurement (a DEV build's `&catchup=`): the room stalled behind THIS seat may spend a larger budget.
      const budget = waitedOn !== undefined && status.reason === 'behind' && status.seat === waitedOn.seat ? waitedOn.budgetMs : undefined;
      return Math.max(MAX_CATCHUP_TICKS, catchUpTicks(held ?? 0, tickCostMs, budget));
    }
    case 'paused':
      return Math.max(MAX_CATCHUP_TICKS, catchUpTicks(held ?? 0, tickCostMs));
    default:
      return MAX_CATCHUP_TICKS;
  }
}

/** GH-2958 part 2, a MEASUREMENT seam (`net:stall-seat`): `&catchup=<ms>`, the frame budget a seat spends while the
 *  room is stalled behind it, 13-100; anything else (or absent) is null, the build's own budget (`REPLAY_BUDGET_MS`). A production build never
 *  reads it: `import.meta.env.DEV` is `false` there, so the whole branch is dead code. */
export function waitedOnBudgetOf(params: URLSearchParams): number | null {
  if (!import.meta.env.DEV) return null;
  const v = params.get('catchup');
  if (v === null || !/^\d{2,3}$/.test(v)) return null;
  const n = Number(v);
  return n > 12 && n <= 100 ? n : null;
}

/** GH-3080: the batch one animation frame runs while the room waits on THIS seat's replay, ms. A slow computer's frame is
 *  mostly drawing, so at the shipped 12 ms its share of each frame for the replay shrank as the computer got slower (a 20x
 *  seat replayed under 48 ticks a second, with the other player frozen). Long enough to replay in earnest; short enough
 *  that the page still answers a click and acks the room every batch (each tick acks as it runs). */
export const REPLAY_BUDGET_MS = 100;
/** GH-3080: while the room waits on this seat's replay, the battlefield is drawn at most this often (twice a second): the
 *  player is watching a match hurry forward, and the HUD line says so, every frame. */
export const REPLAY_DRAW_EVERY_MS = 500;

/** GH-3080: the cap of a batch the room waits on (`waitedOn`), from what the last batch measured (`last`: how many ticks
 *  it ran and what each cost; null before any). The average starts from a pessimistic 2 ms, which is optimistic on a slow
 *  computer (10 ms a tick at 20x), so a first 100 ms batch sized on it ran 50 ticks, about 500 ms. Now the batch takes the
 *  higher of the average and the last measured cost, and runs at most twice what the last batch ran (the floor before
 *  any), so it starts small and grows with what was measured. Without `waitedOn` it is `roomTickCap`, unchanged. */
export function replayBatchCap(status: TransportStatus, tickCostMs: number, held: number | undefined, waitedOn: { seat: number; budgetMs: number } | undefined, last: { ran: number; msPerTick: number } | null): number {
  if (waitedOn === undefined) return roomTickCap(status, tickCostMs, held);
  const cap = roomTickCap(status, Math.max(tickCostMs, last?.msPerTick ?? 0), held, waitedOn);
  return Math.min(cap, Math.max(MAX_CATCHUP_TICKS, 2 * (last?.ran ?? 0)));
}

/** GH-3080: for this long after the player's last pointer, key or wheel input, every frame is today's (drawn, the shipped
 *  budget), so what they click is what they see: a pick reads the live positions, and an undrawn frame would leave them
 *  clicking a picture up to `REPLAY_DRAW_EVERY_MS` old. The replay runs at full speed again once they stop. */
export const REPLAY_INPUT_HOLD_MS = 500;

/** What one animation frame does (GH-3080): whether it draws the battlefield, and the budget `roomTickCap` gives a seat the
 *  room waits on (`undefined`: the shipped one). Only while the room is stalled `behind` on THIS seat with more than
 *  `QUIET_BEHIND_TICKS` held does a frame skip the draw and spend `REPLAY_BUDGET_MS` (or the DEV seam's `seamMs`); every
 *  `REPLAY_DRAW_EVERY_MS` it draws, with the shipped budget, so that frame stays short too, and so does every frame within
 *  `REPLAY_INPUT_HOLD_MS` of the player's input (`sinceInputMs`; never, by default). Anything else is today's frame,
 *  and the last second of a replay plays out drawn. App code on the frame clock: the sim never sees it. */
export function replayFrame(status: TransportStatus, seat: number | null, held: number, sinceDrawMs: number, seamMs: number | null, sinceInputMs = Infinity): { draw: boolean; waitedOn: { seat: number; budgetMs: number } | undefined } {
  const waited = seat !== null && status.kind === 'stalled' && status.reason === 'behind' && status.seat === seat && held > QUIET_BEHIND_TICKS;
  if (!waited || sinceDrawMs >= REPLAY_DRAW_EVERY_MS || sinceInputMs < REPLAY_INPUT_HOLD_MS) return { draw: true, waitedOn: undefined };
  return { draw: false, waitedOn: { seat, budgetMs: seamMs ?? REPLAY_BUDGET_MS } };
}

/** How far behind the live edge a tick may be and still be presented as it
 *  happens: more than this many frames still waiting behind it (one second
 *  of play) and the tick is OLD -- a rejoin running the room's log, or a tab
 *  that was hidden for a while. A live seat holds `bufferTicks` (2) and a few
 *  more at most, so ordinary play never reaches it. */
export const QUIET_BEHIND_TICKS = 20;

/**
 * Whether each tick of a batch is old enough to be presented silently (the
 * quiet catch-up, N1b follow-up). A 12,000-tick replay would otherwise fire
 * minutes of shots, blasts, barks and alert chimes in a few seconds; while a
 * tick is more than `QUIET_BEHIND_TICKS` from the live edge the battlefield
 * mutes the audio cues and voice lines and has the renderer drop its one-shot
 * bursts, and the moment it is within reach everything resumes by itself.
 *
 * Presentation only: it reads the transport's backlog and the sim never sees
 * it. `begin` takes the frames held when a batch starts (`WsTransport.behind()`;
 * 0 in single-player, which is therefore never quiet), and `next` answers for
 * the tick about to run and counts it off.
 */
export class CatchUpQuiet {
  private held = 0;
  private all = false;

  /** `all`: every tick of this batch is quiet whatever the backlog -- a batch run
   *  while the tab is hidden (GH-2958), which nobody sees or hears, and whose
   *  events must not burst out when the tab is shown again. */
  begin(heldFrames: number, all = false): void {
    this.held = Number.isFinite(heldFrames) ? Math.max(0, Math.floor(heldFrames)) : 0;
    this.all = all;
  }

  /** True when the tick about to run still has more than `QUIET_BEHIND_TICKS`
   *  frames waiting behind it, or the batch was begun quiet throughout. */
  next(): boolean {
    const quiet = this.all || this.held - 1 > QUIET_BEHIND_TICKS;
    if (this.held > 0) this.held--;
    return quiet;
  }
}
