/**
 * The pure parts of main.ts's mission glue (GH-1075 A2, §0.10, Task 2.12 fix round 1, RULING R21): whether a mission asks the
 * server for its start nonce and what a missing answer means, which queued op is the victory a settle just wrote, and the
 * debrief's coin line for it. main.ts only calls these.
 */
import { minWinSeconds } from '@lions/data';
import type { CoinLineState, CreditLineState, DebriefCoins, DebriefCredits } from '../ui/debrief';
import type { AccountClient } from './client';
import type { OutboxOp } from './outbox';
import { provisionalLine, type SpendFlow } from './spend-flow';

/**
 * GH-3131: what a win takes from its mission's start.
 *  - `start`: the start's id, or null when the win names none (it then pays nothing, as always).
 *  - `pending`: the server has not answered that start yet, so it is queued again, directly ahead of the win.
 *  - `holdMs`: how long the win must then stay behind the start's answer: the mission's least time, or what is left of it. It
 *    is a length of time measured on this page's clock. No time of day goes to the server, ever: the server's own clock,
 *    read when it takes the start, is the only start time there is.
 */
export interface StartSettle {
  start: string | null;
  pending: boolean;
  holdMs: number;
}

/** What the victory handler reads: `start` is the answered start's id; `failed` is whether the briefing's offline note is due. */
export interface MissionStartHandle {
  readonly start: string | null;
  readonly failed: boolean;
  /** GH-3131: what the win takes with it. It ends the asking: an answer that lands afterwards changes nothing here. */
  settle(): StartSettle;
  /** The mission is over without a win: stop asking. */
  dispose(): void;
}

export interface MissionStartOptions {
  /** `mission.ledger.produces.length > 0`: the tutorial and sandboxes never ask. */
  campaign: boolean;
  missionId: string | undefined;
  /** The device is signed in (an account store). With no `client` (a cached device whose client failed to load) the mission cannot
   *  ask for a nonce, so the briefing says coins are not promised. Absent/false for a guest: nothing is said. */
  signedIn?: boolean;
  /** Null for a guest (no account session), or a signed-in device whose client failed to load: nothing is asked. */
  client: Pick<AccountClient, 'missionStart'> | null;
  /** The briefing says coins are not promised: the start is refused for good, or the device turns out to be signed out (a 401). */
  onFailed: () => void;
  /**
   * GH-3131: the start's id, made here so the same start can be sent again. With it, a start that could not be taken just
   * then (no connection, a 401, a 429, any 5xx) is no failure: what is still unanswered at the win is queued ahead of it, and
   * until then it is asked again during the mission, unless it was refused for the day, the device is signed out, or the
   * server has answered 500 five times. Without it the start is asked once, as before.
   */
  newId?: () => string;
  /** Run `fn` after `ms`; the returned function cancels it. Without it nothing is asked again during the mission. */
  schedule?: (ms: number, fn: () => void) => () => void;
  /** Ms on a clock that only runs forward: the device's own can be set during a mission. Defaults to `performance.now()`. */
  now?: () => number;
  /**
   * False while the queue still holds a campaign the server has not had: an earlier win there may be what opens this mission,
   * and the server decides what a start pays by when it takes it. The start then waits its turn, as after a "try later".
   */
  ready?: () => boolean;
  /** The queue already knows it cannot send for this player (signed out, or another member is signed in). Read while the start waits its turn. */
  signedOut?: () => boolean;
  /** The mission's least time, in ms (`minWinSeconds`); undefined for a mission with none, whose win is never held. */
  floorMs?: number;
}

/** A mission's least time in ms, from the table the server reads too (`data/accounts/min_win_seconds.json`); undefined for a mission with none. */
export function floorMsOf(missionId: string | undefined, floors: Readonly<Record<string, number>> = minWinSeconds): number | undefined {
  const s = missionId === undefined ? undefined : floors[missionId];
  return typeof s === 'number' && Number.isFinite(s) && s > 0 ? s * 1000 : undefined;
}

/** A start asked again during the mission waits this long first, doubling to the cap: the queue's own backoff. */
export const START_AGAIN_FIRST_MS = 2000;
export const START_AGAIN_MAX_MS = 60_000;
/** Answers that leave the start open: no connection, a lapsed session (the queue asks who is signed in), 429, and any fault of the server's own. */
const isOpen = (status: number): boolean => status === 0 || status === 401 || status === 429 || status >= 500;
/** Not worth asking again during the mission: a signed-out device, and a refusal for the day (`isDayLimit`, whose module loads later than this one). */
const restsNow = (r: { status: number; retryAfter?: number }): boolean => r.status === 401 || (r.status === 429 && r.retryAfter !== undefined);
/** After a 500 the start is asked at most this many times in all, as in the queue: most pass in seconds, but one that stays costs a write each time. */
export const START_FAULTS_MAX = 5;
const NO_START: StartSettle = { start: null, pending: false, holdMs: 0 };

/** Calls `mission/start` for a signed-in campaign mission only. Not awaited by the caller: the handle fills in when it lands. */
export function requestMissionStart(o: MissionStartOptions): MissionStartHandle {
  const now = o.now ?? ((): number => performance.now());
  let start: string | null = null;
  let failed = false;
  /** Asked under `id`, not answered, and not refused for good. */
  let pending = false;
  let over = false;
  let cancel: (() => void) | null = null;
  let wait = START_AGAIN_FIRST_MS;
  let answeredAt = 0;
  const askedAt = now();
  const id = o.newId?.();
  const stop = (): void => {
    over = true;
    cancel?.();
    cancel = null;
  };
  const h: MissionStartHandle = {
    get start() {
      return start;
    },
    get failed() {
      return failed;
    },
    settle(): StartSettle {
      const at = now();
      stop();
      const floor = o.floorMs !== undefined && Number.isFinite(o.floorMs) && o.floorMs > 0 ? Math.ceil(o.floorMs) : 0;
      // A mission that ran less than its least time is not held: its win is unpaid either way, as it always was.
      const ran = at - askedAt >= floor;
      if (start !== null) return { start, pending: false, holdMs: ran ? Math.ceil(Math.min(floor, Math.max(0, answeredAt + floor - at))) : 0 };
      if (pending && id !== undefined) return { start: id, pending: true, holdMs: ran ? floor : 0 };
      return NO_START;
    },
    dispose: stop,
  };
  if (!o.campaign || o.missionId === undefined) return h;
  const missionId = o.missionId;
  const fail = (): void => {
    pending = false;
    failed = true;
    o.onFailed();
  };
  if (o.client === null) {
    if (o.signedIn === true) fail();
    return h;
  }
  const client = o.client;
  let faults = 0;
  /** Signed out: the win is kept and pays once the same member signs in, but the briefing promises nothing until then. */
  const promiseNothing = (): void => {
    if (failed || id === undefined) return;
    failed = true;
    o.onFailed();
  };
  /** Not answered: it stays open for the win, and is asked again under the same id after a wait when `again`. */
  const later = (again: boolean): void => {
    if (id === undefined) return fail();
    pending = true;
    if (!again || o.schedule === undefined || over) return;
    const ms = wait;
    wait = Math.min(wait * 2, START_AGAIN_MAX_MS);
    cancel = o.schedule(ms, () => {
      cancel = null;
      ask();
    });
  };
  function ask(): void {
    if (over) return;
    pending = id !== undefined;
    if (id !== undefined && o.ready?.() === false) {
      if (o.signedOut?.() === true) promiseNothing();
      return later(true);
    }
    client.missionStart(missionId, id).then(
      (r) => {
        if (over) return;
        if (r.ok) {
          // A body that cannot be read, or that names another start, is no answer: the queue holds the same rule.
          const got: unknown = (r.body as { start?: unknown } | null)?.start;
          if (typeof got !== 'string' || (id !== undefined && got !== id)) return later(true);
          answeredAt = now();
          pending = false;
          start = got;
        } else if (isOpen(r.status)) {
          if (r.status === 500) faults++;
          later(!restsNow(r) && faults < START_FAULTS_MAX);
          if (r.status === 401) promiseNothing();
        } else fail();
      },
      () => {
        if (!over) later(true);
      },
    );
  }
  ask();
  return h;
}

/** The ids of the ops queued right now: take it BEFORE the settle, so the victory it queues is found by id, not by position. */
export const opIdsOf = (ops: readonly OutboxOp[]): ReadonlySet<string> => new Set(ops.map((op) => op.opId));

/** The victory op queued since `before` (the settle's own), or undefined. */
export function victoryOpSince(before: ReadonlySet<string>, ops: readonly OutboxOp[]): string | undefined {
  return ops.find((op) => op.kind === 'victory' && !before.has(op.opId))?.opId;
}

export interface VictoryCoinLineOptions {
  flow: Pick<SpendFlow, 'coinLine'> | null;
  /** Account store with a `saved` settle of a campaign mission; else there is nothing to show. */
  eligible: boolean;
  before: ReadonlySet<string>;
  ops: readonly OutboxOp[];
  start: string | null;
  total: number;
  balance: number;
}

/**
 * The debrief's coin line, or undefined (a guest, or no nonce so no provisional award). An eligible win with no spend flow is a
 * signed-in device running offline from its cache: the local award is NOT final, so the line is the static `willSync` one and
 * the caller must not draw the guest's final table. With a flow it is live: provisional, corrected in place on the answer.
 */
export function victoryCoinLine(o: VictoryCoinLineOptions): DebriefCoins | undefined {
  if (!o.eligible) return undefined;
  if (o.flow === null) {
    const initial = provisionalLine(o.start, o.total, o.balance);
    return initial === null ? undefined : { initial: { ...initial, phase: 'willSync' }, subscribe: () => () => undefined };
  }
  const opId = victoryOpSince(o.before, o.ops);
  const initial: CoinLineState | null = provisionalLine(o.start, o.total, o.balance);
  return opId !== undefined && initial !== null ? o.flow.coinLine(opId, initial) : undefined;
}

export interface VictoryCreditLineOptions {
  flow: Pick<SpendFlow, 'creditLine'> | null;
  /** An account store whose credits the SERVER holds, with a `saved` settle of a campaign mission that paid (`payVictory`). */
  eligible: boolean;
  before: ReadonlySet<string>;
  ops: readonly OutboxOp[];
  start: string | null;
  /** The local estimate: what `payVictory` would pay, and the balance it would leave. */
  paid: number;
  balance: number;
}

/**
 * GH-1680 C5: the debrief's credit line while the server holds the member's credits, or undefined (a guest, or credits that
 * are local: the report's static row then stands). Built like `victoryCoinLine`: provisional on the local estimate and
 * corrected in place from the server's answer. With no `mission/start` nonce the server grants nothing, so the line says
 * so at once: nothing paid, the balance as it stood. An eligible win with no spend flow (running from the cache) is the
 * static `willSync` line.
 */
export function victoryCreditLine(o: VictoryCreditLineOptions): DebriefCredits | undefined {
  if (!o.eligible) return undefined;
  const before = Math.max(0, o.balance - o.paid);
  if (o.start === null) return { initial: { paid: 0, balance: before, phase: 'saved' }, subscribe: () => () => undefined };
  const initial: CreditLineState = { paid: o.paid, balance: o.balance, phase: 'provisional' };
  if (o.flow === null) return { initial: { ...initial, phase: 'willSync' }, subscribe: () => () => undefined };
  const opId = victoryOpSince(o.before, o.ops);
  return opId === undefined ? undefined : o.flow.creditLine(opId, initial);
}
