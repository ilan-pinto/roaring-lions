/**
 * The queue cost model (GH-687 P0, design spec §2.3, §3.1 and §5). There is no queue yet: this is a model of the matchmaker core
 * the design describes, driven over `fake-do.ts`'s storage with synthetic queuers, so the cost the design CLAIMS is a number a test
 * pins before P1 builds anything, and a P1 that drifts from the design (a row for every entry that joins, a wake-up on a timer)
 * is a red test and not a surprise on the dashboard.
 *
 *   pnpm exec tsx src/net/queue-budget.ts          the report: rows, requests and alarms at 10, 100 and 1,000 queuers
 *
 * The modelled core, as the spec states it:
 * - Entries live in memory (a hibernating socket's attachment); nothing is stored on `join`.
 * - A pairing writes ONE row, the day's public-match counter (`budget`).
 * - It has no timer. After every event it sets ONE alarm, for the earliest moment some waiting pair becomes feasible (a band
 *   step of the pair with the smallest gap), and none when no pair can become feasible; it never sets an alarm to the one it has.
 * - Each entry has its own half-width band that widens with its wait (100, 200, 400, 700, then unbounded at 15, 30, 60, 120 s,
 *   the spec's P2 table with RD taken as 0); a pair is feasible when the gap fits inside BOTH. Pairing looks at neighbours in
 *   rating order, never all pairs.
 * A request count is reported too (Worker: the upgrade; Durable Object: the upgrade, five messages at a twentieth of a request each,
 * the room create, an alarm). Rows are the binding limit on Free (§3.1), so rows and alarms are what a test pins.
 *
 * The synthetic queuers are deterministic (a fixed-seed generator: the same report every run), arrive evenly over one minute, and
 * rate between 1,000 and 2,000.
 */
import { FakeStorage } from '../../../packages/worker/src/match/fake-do';

/** The half-width of an entry's band after `waitedMs`, in rating points; `Infinity` once unbounded. */
export const BAND_STEPS: readonly (readonly [number, number])[] = [[0, 100], [15_000, 200], [30_000, 400], [60_000, 700], [120_000, Infinity]];

export const bandAt = (waitedMs: number): number => {
  let w = BAND_STEPS[0][1];
  for (const [from, half] of BAND_STEPS) if (waitedMs >= from) w = half;
  return w;
};

/** The first wait at which a band reaches `gap` points. */
export const waitForGap = (gap: number): number => {
  for (const [from, half] of BAND_STEPS) if (half >= gap) return from;
  return BAND_STEPS[BAND_STEPS.length - 1][0];
};

export interface ModelOptions {
  /** A wrong design, for the falsification: store each entry when it joins. Off in the design. */
  persistEntries?: boolean;
  /** A wrong design, for the falsification: wake every this many ms while anyone waits, instead of at the next feasible moment. Absent in the design. */
  periodicMs?: number;
  /**
   * How the one alarm is kept. `lazy` (the design this model pins): a pending alarm that is not later than the wanted moment is left
   * alone, so waking early costs a request and never a row. `eager`: the spec's rule read literally, re-aimed after every event that
   * changes the earliest feasible moment. Reported, not pinned: it is over the row bound at small queues (see the test).
   */
  alarmRule?: 'lazy' | 'eager';
}

export interface ModelReport {
  queuers: number;
  pairings: number;
  /** Rows the matchmaker's own storage wrote (each put, and each alarm set or cleared). */
  rowsWritten: number;
  alarmsSet: number;
  workerRequests: number;
  doRequests: number;
  rowsPerPairing: number;
  alarmsPerPairing: number;
  /** Every key the matchmaker's storage holds at the end: the design holds the day's counter and no entry. */
  storedKeys: string[];
}

interface Entry { id: number; rating: number; joinedAt: number }

/** Deterministic noise (a 32-bit LCG): the model is a report, so it must read the same every run. */
const lcg = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

/** When this pair first fits inside both bands, never before either joined. */
const feasibleAt = (a: Entry, b: Entry): number => {
  const gap = Math.abs(a.rating - b.rating);
  const w = waitForGap(gap);
  return Math.max(a.joinedAt + w, b.joinedAt + w);
};

/** Runs `queuers` synthetic queuers, arriving evenly over `windowMs`, through the modelled core to `horizonMs`. */
export function runQueueModel(queuers: number, opts: ModelOptions = {}, windowMs = 60_000, horizonMs = 300_000): ModelReport {
  const storage = new FakeStorage();
  const rand = lcg(0x5eed + queuers);
  const arrivals: Entry[] = Array.from({ length: queuers }, (_, i) => ({ id: i, rating: 1000 + Math.floor(rand() * 1000), joinedAt: Math.floor((i * windowMs) / queuers) }));
  let waiting: Entry[] = [];   // sorted by rating, in memory only
  let pairings = 0;
  let alarms = 0;
  let doRequests = 0;
  const day = { n: 0 };

  const setAlarm = (t: number | null): void => {
    const cur = storage.alarmAt;
    // A pending alarm that is not later than the wanted moment is left alone: waking early finds nothing to do and costs a request, never a row.
    // Clearing a pending alarm because nothing is feasible is skipped too, for the same reason (a spent alarm is not a write).
    if (opts.alarmRule === 'eager') {
      if (t === cur) return;
      if (t === null) { void storage.deleteAlarm(); return; }
    } else if (t === null || (cur !== null && cur <= t)) return;
    void storage.setAlarm(t);
    alarms++;
  };
  /** Pairs every neighbouring pair that is feasible at `now`, closest first, then arranges the next wake-up. */
  const settle = (now: number): void => {
    for (;;) {
      let best = -1;
      let bestGap = Infinity;
      for (let i = 0; i + 1 < waiting.length; i++) {
        if (feasibleAt(waiting[i], waiting[i + 1]) <= now) {
          const g = waiting[i + 1].rating - waiting[i].rating;
          if (g < bestGap) { bestGap = g; best = i; }
        }
      }
      if (best < 0) break;
      waiting.splice(best, 2);
      pairings++;
      day.n++;
      void storage.put('budget', { day: 0, n: day.n });   // the one row a pairing writes
      doRequests += 1;                                     // the room create
    }
    if (opts.periodicMs !== undefined) {
      // The wrong design: a timer, re-armed on every wake whether or not anything changed.
      if (waiting.length > 0 && storage.alarmAt === null) { void storage.setAlarm(now + opts.periodicMs); alarms++; }
      return;
    }
    let next: number | null = null;
    for (let i = 0; i + 1 < waiting.length; i++) {
      const t = feasibleAt(waiting[i], waiting[i + 1]);
      if (t > now && (next === null || t < next)) next = t;
    }
    setAlarm(next);
  };

  const events: { at: number; kind: 'join' | 'alarm'; entry?: Entry }[] = arrivals.map((entry) => ({ at: entry.joinedAt, kind: 'join', entry }));
  let alarmPending = -1;
  for (let i = 0; i < events.length || storage.alarmAt !== null; ) {
    // The next thing that happens: the next arrival, or the alarm, whichever is first.
    const nextJoin = i < events.length ? events[i].at : Infinity;
    const alarm = storage.alarmAt ?? Infinity;
    if (Math.min(nextJoin, alarm) > horizonMs) break;
    if (alarm < nextJoin) {
      alarmPending = alarm;
      void storage.deleteAlarm();      // an alarm that has fired is spent; not a write the design pays for
      storage.rowsWritten--;
      doRequests += 1;
      settle(alarmPending);
    } else {
      const e = events[i++].entry as Entry;
      let at = waiting.findIndex((w) => w.rating > e.rating);
      if (at < 0) at = waiting.length;
      waiting.splice(at, 0, e);
      if (opts.persistEntries === true) void storage.put(`entry:${e.id}`, e);
      doRequests += 1 + 5 / 20;        // the upgrade, and five messages at a twentieth of a request
      settle(e.joinedAt);
    }
  }
  const rowsWritten = storage.rowsWritten;
  return {
    queuers, pairings, rowsWritten, alarmsSet: alarms, workerRequests: queuers, doRequests: Math.round(doRequests),
    rowsPerPairing: pairings === 0 ? Infinity : rowsWritten / pairings,
    alarmsPerPairing: pairings === 0 ? Infinity : alarms / pairings,
    storedKeys: [...storage.kv.keys()],
  };
}

/** The bounds the design states (spec §5, P0). */
export const QUEUE_BOUNDS = { rowsPerPairing: 2, alarmsPerPairing: 1 } as const;

export const QUEUER_COUNTS = [10, 100, 1000] as const;

export function report(opts: ModelOptions = {}): string {
  const lines = ['queuers | pairings | rows written | rows/pairing | alarms | alarms/pairing | Worker req | DO req'];
  for (const n of QUEUER_COUNTS) {
    const r = runQueueModel(n, opts);
    lines.push(`${n} | ${r.pairings} | ${r.rowsWritten} | ${r.rowsPerPairing.toFixed(2)} | ${r.alarmsSet} | ${r.alarmsPerPairing.toFixed(2)} | ${r.workerRequests} | ${r.doRequests}`);
  }
  return lines.join('\n');
}

if (process.argv[1]?.endsWith('queue-budget.ts')) process.stdout.write(`${report()}\n`);
