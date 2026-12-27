/**
 * `pnpm net:capacity` (GH-2060, B4): the relay's busy-match arithmetic, as code a reviewer can run and a test can pin.
 *
 * Two kinds of number go in, and they are kept apart on purpose:
 *  - MEASURED here, by `pnpm net:budget` (the real `MatchRoom` and Worker routes over the fake Durable Object, loopback, no wrangler,
 *    no D1, no production): messages a second into the room and rows written a minute. See `MEASURED` below for the runs.
 *  - PUBLISHED by Cloudflare: the daily Free allowances and the Paid plan's price. `PRICES` states, per figure, the page it comes
 *    from and HOW it was read, because `developers.cloudflare.com` did not resolve from the container that wrote this (a search
 *    summary of the page, not the page). They must be re-read against the live pages before the lead rules (the note says so too).
 *
 * Nothing here calls a network. The output is a table: matches a day each resource allows on Free, which resource binds, and what
 * a month of N matches a day costs on Paid.
 */
import { isMain } from '../../is-main.mjs';

/** What one room does, per game minute. A match is `minutes` long; the room keeps its clock running (no hibernation) the whole time. */
export interface MatchModel {
  label: string;
  minutes: number;
  /** Incoming WebSocket messages a second, BOTH seats together (acks, hashes, orders). Billed at `PRICES.wsMessagesPerRequest` to 1. */
  inMsgsPerS: number;
  /** Rows written a minute, snapshot rows included. */
  rowsPerMin: number;
}

/** Durable Object requests a match makes besides its incoming messages: the room's create and join calls and the two seat upgrades. */
export const FIXED_DO_REQUESTS = 4;
/** A snapshot is POSTed once every 1,200 ticks (a minute) and each POST reaches the room: one DO request a minute, and one Worker request. */
export const SNAPSHOTS_PER_MIN = 1;
/**
 * The room's watchdog alarm fires every 5 s while a match's clock runs (`WATCHDOG_MS`, `packages/worker/src/match/match-room.ts`);
 * Cloudflare bills each alarm invocation as a Durable Object request. A 20-minute match is 240 of them: a third of its requests.
 * `relay-capacity.test.ts` reads the worker's constant out of that file, so changing one without the other goes red.
 */
export const WATCHDOG_ALARM_S = 5;
/** A Durable Object is billed at 128 MB while it is active. */
export const BILLED_GB = 0.125;

/**
 * MEASURED 2026-12-08, `pnpm net:budget -- --map=rujm_sawda --cap-ticks=12000` (10 game minutes, 12,000 ticks), the local relay,
 * Node 22, one 4-core Linux container, paced rounds at `--tick-ms=2`. Messages and rows are counted per TICK and per BATCH, so they
 * do not depend on the wall pace (the watchdog's wall-clock alarm rows are swapped for the real-time ones, as `realTimeRows` does).
 * Rows: idle 737 and heavy 753 at real-time pacing in 10 minutes. Incoming: idle 2 hello + 5 ready + 2,398 ack + 1,198 hash;
 * heavy the same plus 952 cmd (7.59 a second against 6.00).
 * The rows are from before GH-2958, when a quiet stretch was saved every second. It is saved every 5 s now, so a match writes fewer
 * and both figures are an upper reading; the room caps were set on them and stay.
 */
export const MEASURED = {
  idle: { inMsgsPerS: 6.0, rowsPerMin: 73.7 },
  heavy: { inMsgsPerS: 7.59, rowsPerMin: 75.3 },
} as const;

/**
 * The design's own busy bound (`match-room.ts`, "at most one row a command frame, one per 5 s of quiet and 0.2 a second for the watchdog", and
 * `budget-measure.ts`'s ROWS_PER_MIN_BUSY + SNAPSHOT_ROWS_PER_MIN): 133 rows a minute, 2.2 a second. NOT measured: no human match
 * has been recorded, and the harness's heavy play issues its orders in bursts, so it closes about one batch a second. This is the
 * ceiling a player who orders in two different ticks every second would reach.
 */
export const DESIGN_BUSY = { inMsgsPerS: 7.0, rowsPerMin: 133 } as const;

export interface Price {
  /** The figure, in the unit named by its field. */
  value: number;
  /** The page the figure is published on. */
  source: string;
  /** How THIS repo's author read it. */
  readBy: string;
}

const SEARCH =
  'a web-search summary of the page, 2026-12-08 (the docs host did not resolve from the writing container); the factory manager then re-read the figures against developers.cloudflare.com the same day and relayed the corrections, which are in this table';

export const PRICES = {
  freeDoRequestsPerDay: { value: 100_000, source: 'https://developers.cloudflare.com/durable-objects/platform/pricing/', readBy: SEARCH },
  freeDoGbSecondsPerDay: { value: 13_000, source: 'https://developers.cloudflare.com/durable-objects/platform/pricing/', readBy: SEARCH },
  freeSqliteRowsWrittenPerDay: { value: 100_000, source: 'https://developers.cloudflare.com/workers/platform/pricing/', readBy: SEARCH },
  freeWorkerRequestsPerDay: { value: 100_000, source: 'docs/superpowers/specs/2026-10-28-public-matchmaking-design.md, 3.1 (not re-read)', readBy: 'the repo spec' },
  wsMessagesPerRequest: { value: 20, source: 'https://developers.cloudflare.com/workers/platform/pricing/ (Durable Objects, WebSockets)', readBy: SEARCH },
  paidBaseUsdPerMonth: { value: 5, source: 'https://developers.cloudflare.com/durable-objects/platform/pricing/', readBy: SEARCH },
  paidIncludedDoRequestsPerMonth: { value: 1_000_000, source: 'https://developers.cloudflare.com/durable-objects/platform/pricing/', readBy: SEARCH },
  paidDoRequestsUsdPerMillion: { value: 0.15, source: 'https://developers.cloudflare.com/durable-objects/platform/pricing/', readBy: SEARCH },
  paidIncludedGbSecondsPerMonth: { value: 400_000, source: 'https://developers.cloudflare.com/durable-objects/platform/pricing/', readBy: SEARCH },
  paidGbSecondsUsdPerMillion: { value: 12.5, source: 'https://developers.cloudflare.com/durable-objects/platform/pricing/', readBy: SEARCH },
  paidIncludedRowsWrittenPerMonth: { value: 50_000_000, source: 'https://developers.cloudflare.com/workers/platform/pricing/', readBy: SEARCH },
  paidRowsWrittenUsdPerMillion: { value: 1, source: 'https://developers.cloudflare.com/workers/platform/pricing/', readBy: SEARCH },
} as const satisfies Record<string, Price>;

export interface PerMatch {
  /** Durable Object requests: the fixed ones, the snapshot POSTs, the incoming messages at 20 to 1, and the watchdog alarms. */
  doRequests: number;
  /** The watchdog alarm invocations in the match (each is one billed DO request): minutes x 60 / `WATCHDOG_ALARM_S`. */
  alarms: number;
  /** GB-seconds of duration: the room is active for the whole match. */
  gbSeconds: number;
  rowsWritten: number;
  /** Incoming WebSocket messages (not billed one for one). */
  inMessages: number;
}

export function perMatch(m: MatchModel): PerMatch {
  const inMessages = m.inMsgsPerS * m.minutes * 60;
  const alarms = (m.minutes * 60) / WATCHDOG_ALARM_S;
  return {
    inMessages,
    alarms,
    doRequests: FIXED_DO_REQUESTS + SNAPSHOTS_PER_MIN * m.minutes + inMessages / PRICES.wsMessagesPerRequest.value + alarms,
    gbSeconds: BILLED_GB * m.minutes * 60,
    rowsWritten: m.rowsPerMin * m.minutes,
  };
}

export type Resource = 'rows written' | 'DO duration' | 'DO requests';

/** Matches a day Workers Free allows by each resource, and the one that runs out first. Other users of the account's allowance
 *  (the matchmaker, feedback, snapshots outside a match) are NOT subtracted: this is the room alone. */
export function freeMatchesPerDay(m: MatchModel): { byResource: Record<Resource, number>; binds: Resource; matches: number } {
  const p = perMatch(m);
  const byResource: Record<Resource, number> = {
    'rows written': PRICES.freeSqliteRowsWrittenPerDay.value / p.rowsWritten,
    'DO duration': PRICES.freeDoGbSecondsPerDay.value / p.gbSeconds,
    'DO requests': PRICES.freeDoRequestsPerDay.value / p.doRequests,
  };
  const binds = (Object.keys(byResource) as Resource[]).reduce((a, b) => (byResource[a] <= byResource[b] ? a : b));
  return { byResource, binds, matches: Math.floor(byResource[binds]) };
}

/** Workers Paid, USD for a 30-day month of `perDay` matches a day: the base fee, plus each resource's overage past what the base includes.
 *  Workers requests, D1 and the static assets are not in it (they are small beside these; see the note). */
export function paidUsdPerMonth(m: MatchModel, perDay: number): { total: number; base: number; requests: number; duration: number; rows: number } {
  const p = perMatch(m);
  const n = perDay * 30;
  const over = (used: number, included: number, perMillion: number): number => (Math.max(0, used - included) / 1e6) * perMillion;
  const requests = over(p.doRequests * n, PRICES.paidIncludedDoRequestsPerMonth.value, PRICES.paidDoRequestsUsdPerMillion.value);
  const duration = over(p.gbSeconds * n, PRICES.paidIncludedGbSecondsPerMonth.value, PRICES.paidGbSecondsUsdPerMillion.value);
  const rows = over(p.rowsWritten * n, PRICES.paidIncludedRowsWrittenPerMonth.value, PRICES.paidRowsWrittenUsdPerMillion.value);
  const base = PRICES.paidBaseUsdPerMonth.value;
  return { base, requests, duration, rows, total: base + requests + duration + rows };
}

/** Matches a MONTH the Paid base fee covers before any overage, by the first resource to run out. */
export function paidIncludedMatchesPerMonth(m: MatchModel): { byResource: Record<Resource, number>; binds: Resource; matches: number } {
  const p = perMatch(m);
  const byResource: Record<Resource, number> = {
    'rows written': PRICES.paidIncludedRowsWrittenPerMonth.value / p.rowsWritten,
    'DO duration': PRICES.paidIncludedGbSecondsPerMonth.value / p.gbSeconds,
    'DO requests': PRICES.paidIncludedDoRequestsPerMonth.value / p.doRequests,
  };
  const binds = (Object.keys(byResource) as Resource[]).reduce((a, b) => (byResource[a] <= byResource[b] ? a : b));
  return { byResource, binds, matches: Math.floor(byResource[binds]) };
}

/** The models the note tabulates: a 20-minute match (the spec's) and the 35-minute cap, each idle, heavy (measured) and the design bound. */
export function models(): MatchModel[] {
  const out: MatchModel[] = [];
  for (const minutes of [20, 35]) {
    out.push({ label: `idle, ${minutes} min`, minutes, ...MEASURED.idle });
    out.push({ label: `heavy (measured), ${minutes} min`, minutes, ...MEASURED.heavy });
    out.push({ label: `design bound, ${minutes} min`, minutes, ...DESIGN_BUSY });
  }
  return out;
}

export function main(): void {
  const f = (n: number, d = 0): string => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
  process.stdout.write('net:capacity: per match, and what Workers Free allows a day (this room alone)\n');
  for (const m of models()) {
    const p = perMatch(m);
    const fr = freeMatchesPerDay(m);
    const inc = paidIncludedMatchesPerMonth(m);
    process.stdout.write(
      `  ${m.label.padEnd(30)} rows ${f(p.rowsWritten)}  DO req ${f(p.doRequests)} (alarms ${f(p.alarms)})  GB-s ${f(p.gbSeconds)}  -> Free ${fr.matches}/day (binds: ${fr.binds}; ` +
        Object.entries(fr.byResource).map(([k, v]) => `${k} ${f(v, 1)}`).join(', ') + `)  Paid base covers ${f(inc.matches)}/month (binds: ${inc.binds})\n`
    );
  }
  process.stdout.write('net:capacity: Workers Paid, USD a month, 20-minute heavy matches\n');
  for (const perDay of [30, 100, 300, 1000, 3000]) {
    const c = paidUsdPerMonth({ label: 'heavy', minutes: 20, ...MEASURED.heavy }, perDay);
    process.stdout.write(`  ${String(perDay).padStart(5)} a day: $${c.total.toFixed(2)} (base ${c.base}, requests ${c.requests.toFixed(2)}, duration ${c.duration.toFixed(2)}, rows ${c.rows.toFixed(2)})\n`);
  }
}

if (isMain(import.meta.url, process.argv[1])) main();
