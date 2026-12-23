/**
 * `pnpm net:rejoin-measure` (snapshot S4 Task 1C): how long a REAL browser seat
 * takes to come back from a reload today, and how long the other seat is frozen
 * meanwhile. Today's reload replays the whole frame log from tick 0 (spec
 * 2026-10-25-net-sim-snapshot-design §2.2); this is the "before" that S4's
 * payoff is judged against.
 *
 *   pnpm net:rejoin-measure -- [--port=5251] [--ticks=6000,24000] [--modes=off,on] [--throttle=1,6,20] [--catchup=12,60]
 *                              [--tick-ms=50] [--out=<file.json>] [--shot-dir=<dir>] [--no-browser]
 *
 * `--throttle` (GH-2958 part 2): the reloading page's CPU throttle (CDP `Emulation.setCPUThrottlingRate`), set before
 * it navigates, so the whole reload (boot and replay) runs on the slow device; a room for each tick count and throttle.
 * Each row also reads the room's OWN stall from the drop to live, charged to the seat it names (`stall-ledger.ts`):
 * `gone` is the boot, while the socket is closed (the 60 s disconnect clock runs), and `behind` is the replay after the
 * hello: how long the room waits on the replay. A room that ends during the reload (a slow boot
 * past the disconnect clock) is reported as such.
 *
 * Modes: `off` is today's reload (no snapshot is produced, the room's cadence is 0, the browser replays the
 * whole log). `on` (S4 Task 16) has both Node seats produce the room's snapshot, so the browser reloads by
 * snapshot; it must report `__lions.net().rejoin.path === 'snapshot'` with producer `mismatch` 0 and
 * `stored + held + recorded` above 0, or the run exits 1 naming why (`onFailures`).
 *
 * NEVER RUNS IN CI, and no test starts it: it opens one Chromium on Metal and
 * takes about 21 minutes, nearly all of it Node pre-play at the room's real
 * 50 ms tick. The pure parts (the argument parser, the phase arithmetic and the
 * frozen-gap reader) are what `rejoin-measure.test.ts` covers.
 *
 * What it does, in order:
 *  1. Claims its own port (`claimPort`, default 5251; never 5177), launches ONE
 *     headless Chromium on Metal (ANGLE) and refuses to go on unless the
 *     unmasked renderer string says Metal. The GPU string is printed.
 *  2. Per mode: a local relay (real Worker routes, real `MatchRoom`, tick
 *     `--tick-ms`), a dev server of this checkout whose `/api` proxy is pointed
 *     at that relay (`LIONS_API_TARGET`), and one warm-up boot so a cold Vite
 *     transform cannot eat the 60 s forfeit clock.
 *  3. Per tick count, a KDF v Sarim `tel_marum` room with two scripted `rush`
 *     seats in Node (the log carries orders and the world fights). All rooms
 *     pre-play CONCURRENTLY.
 *  4. When a room reaches its tick count: seat 0's stats are taken, seat 1's
 *     client detaches with no `bye` (a reload), and the browser opens
 *     `/free-play/tel_marum?net=<CODE>&seat=1` with seat 1's ticket in
 *     `sessionStorage`, music off. `window.__lions` first defined is the boot;
 *     `__lions.net().status` live with the sim at the drop's tick is "live".
 *  5. Seat 0's newest tick is sampled every 10 ms: the longest stretch with no
 *     new frame, inside the window from the drop to live, is the frozen time.
 *
 * Writes the table as JSON (`--out`, default the OS temp directory, never the
 * repo). `--no-browser` pre-plays and reports in Node only, so the Node half
 * and "does the match still stand at that tick" can be checked without a GPU.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { ensureDevServer, readUnmaskedRenderer, stopDevServer } from '../golden-diff/browser';
import { claimPort } from '../ui-review/port';
import { gpuLaunchArgs } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { startLocalRelay, type LocalRelay } from './local-relay';
import { buildId } from './build-id';
import { inProcess, rush, type RunningPlayer } from './players';
import type { NetStats } from '@lions/net';
import type { ProducerStats } from '../../../packages/app/src/net/snapshot-producer';
import { isMain } from '../../is-main.mjs';
import { chargeStall, newLedger, type StallLedger } from './stall-ledger';
import { frameSummary, type FrameSummary } from './stall-seat';

// ---------------------------------------------------------------- pure parts

export const MODES = ['off', 'on'] as const;
export type Mode = (typeof MODES)[number];

/** The room cap (`MATCH_CAP_TICKS`, 25 min): a room is not measured past it. */
const MAX_TICKS = 30_000;
const USAGE = 'usage: pnpm net:rejoin-measure -- [--port=5251] [--ticks=6000,24000] [--modes=off,on] [--throttle=1,6,20] [--catchup=12,60] [--tick-ms=50] [--out=<file.json>] [--shot-dir=<dir>] [--no-browser]';
/** The highest CPU throttle `--throttle` takes. */
const MAX_THROTTLE = 40;

export interface MeasureArgs {
  /** Ascending, unique. */
  ticks: number[];
  modes: Mode[];
  /** The reloading page's CPU throttles (1: none), ascending, unique: a room for each, at each tick count. */
  throttles: number[];
  /** GH-3080: the catch-up budget the reloading page spends while the room waits on its replay, through the app's DEV seam
   *  (`&catchup=<ms>`, 13-100); null (`12`): no seam, the build's own behaviour -- before GH-3080's fix the 12 ms batch drawn
   *  every frame, after it the replay's 100 ms batch drawn twice a second. Since the fix every seam value skips draws too, so
   *  compare builds by their branch, never one `--catchup` value across the fix. A room for each, at each tick count and throttle. */
  catchups: (number | null)[];
  /** The relay rooms' clock period in ms. */
  tickMs: number;
  out: string | null;
  /** Where the `on` mode saves one screenshot of the settled wrecks after its reload; null: none. */
  shotDir: string | null;
  /** false: pre-play and report in Node only. */
  browser: boolean;
}

/** The command line, or what is wrong with it. `--port=` is read by `claimPort`, not here. */
export function parseArgs(argv: readonly string[]): MeasureArgs | { error: string } {
  let ticks = [6000, 24000];
  let modes: Mode[] = ['off'];
  let throttles = [1];
  let catchups: (number | null)[] = [null];
  let tickMs = 50;
  let out: string | null = null;
  let shotDir: string | null = null;
  let browser = true;
  for (const arg of argv) {
    if (arg === '--') continue;   // pnpm passes the separator through
    if (arg === '--no-browser') { browser = false; continue; }
    const eq = arg.indexOf('=');
    const name = eq < 0 ? arg : arg.slice(0, eq);
    const value = eq < 0 ? undefined : arg.slice(eq + 1);
    if (name === '--port') {
      if (value === undefined) return { error: `--port needs a value\n${USAGE}` };
      continue;
    }
    if (!['--ticks', '--modes', '--throttle', '--catchup', '--tick-ms', '--out', '--shot-dir'].includes(name)) return { error: `unknown option ${name}\n${USAGE}` };
    if (value === undefined || value === '') return { error: `${name} needs a value: write ${name}=<value>` };
    if (name === '--ticks') {
      const parts = value.split(',');
      const parsed: number[] = [];
      for (const p of parts) {
        if (!/^\d+$/.test(p)) return { error: `--ticks is a comma-separated list of whole numbers, got "${p}"` };
        const n = Number(p);
        if (n < 100 || n >= MAX_TICKS) return { error: `--ticks entries are 100-${MAX_TICKS - 1}, got ${n}` };
        parsed.push(n);
      }
      if (new Set(parsed).size !== parsed.length) return { error: '--ticks entries must be distinct' };
      ticks = parsed.sort((a, b) => a - b);
    } else if (name === '--modes') {
      const parts = value.split(',');
      for (const p of parts) if (!(MODES as readonly string[]).includes(p)) return { error: `unknown mode "${p}": ${MODES.join(', ')}` };
      if (new Set(parts).size !== parts.length) return { error: '--modes entries must be distinct' };
      modes = parts as Mode[];
    } else if (name === '--throttle') {
      const parts = value.split(',');
      if (!parts.every((p) => /^\d+$/.test(p) && Number(p) >= 1 && Number(p) <= MAX_THROTTLE)) return { error: `--throttle is a comma-separated list of whole numbers 1-${MAX_THROTTLE}, got "${value}"` };
      if (new Set(parts).size !== parts.length) return { error: '--throttle entries must be distinct' };
      throttles = parts.map(Number).sort((a, b) => a - b);
    } else if (name === '--catchup') {
      const parts = value.split(',');
      if (!parts.every((p) => /^\d+$/.test(p) && Number(p) >= 12 && Number(p) <= 100)) return { error: `--catchup is a comma-separated list of whole ms 12-100 (12: no seam, the build's own), got "${value}"` };
      if (new Set(parts).size !== parts.length) return { error: '--catchup entries must be distinct' };
      catchups = parts.map(Number).sort((a, b) => a - b).map((n) => (n === 12 ? null : n));
    } else if (name === '--tick-ms') {
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 1000) return { error: '--tick-ms is 1-1000' };
      tickMs = Number(value);
    } else if (name === '--shot-dir') {
      shotDir = value;
    } else {
      out = value;
    }
  }
  return { ticks, modes, throttles, catchups, tickMs, out, shotDir, browser };
}

/** Wall-clock stamps of one rejoin, in ms on one clock. `bootAt`/`liveAt` are null until seen. */
export interface Timeline { navAt: number; bootAt: number | null; liveAt: number | null }
export interface Phases {
  /** Navigation to `window.__lions` first defined. */
  bootMs: number;
  /** Navigation to live (the sim at the drop's tick, status live, behind <= 2). */
  liveMs: number;
  /** Boot to live: the part a snapshot shortens. */
  replayMs: number;
}

/** The phases from a timeline, or null if the rejoin never got that far. */
export function phases(t: Timeline): Phases | null {
  if (t.bootAt === null || t.liveAt === null) return null;
  return { bootMs: t.bootAt - t.navAt, liveMs: t.liveAt - t.navAt, replayMs: t.liveAt - t.bootAt };
}

export interface TickSample { t: number; tick: number }
export interface Frozen {
  /** The longest stretch in the window with no new frame at seat 0. */
  longestMs: number;
  /** `longestMs` in room ticks of `tickMs`. */
  longestRoomTicks: number;
  /** Seat 0's newest tick just before that stretch. */
  tickBeforeLongest: number;
  /** The sum of every stretch longer than `3 * tickMs`: the whole time the room held seat 0 still. */
  totalMs: number;
  totalRoomTicks: number;
}

/**
 * The stretches with no new frame at seat 0, between `fromT` (the drop) and
 * `toT` (live). A stretch runs from the sample where the newest tick last
 * rose (the first sample in the window counts as that moment) to the sample
 * where it rose again; one still open at `toT` is closed there.
 * Samples are `{ t, tick }` in time order, and `tick` never falls.
 */
export function frozenOf(samples: readonly TickSample[], fromT: number, toT: number, tickMs: number): Frozen {
  const inWindow = samples.filter((s) => s.t >= fromT && s.t <= toT);
  let longest = 0;
  let before = 0;
  let total = 0;
  if (inWindow.length > 0) {
    let lastRise = fromT;
    let prevTick = inWindow[0].tick;
    const close = (until: number): void => {
      const gap = until - lastRise;
      if (gap > longest) { longest = gap; before = prevTick; }
      if (gap > 3 * tickMs) total += gap;
    };
    for (const s of inWindow.slice(1)) {
      if (s.tick > prevTick) {
        close(s.t);
        lastRise = s.t;
        prevTick = s.tick;
      }
    }
    close(toT);
  }
  return {
    longestMs: longest,
    longestRoomTicks: Math.round(longest / tickMs),
    tickBeforeLongest: before,
    totalMs: total,
    totalRoomTicks: Math.round(total / tickMs),
  };
}

// ------------------------------------------------------------------- the run

const TAG = 'rejoin-measure';
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const MAP = 'tel_marum';
/** Fixed, so two runs play the same world. */
const SEED = 1000;
/** A browser that has not gone live this long after navigation is a failed measurement. */
const LIVE_TIMEOUT_MS = 10 * 60_000;
/** The warm-up boot's allowance (a cold Vite transform of the whole app). */
const WARM_TIMEOUT_MS = 3 * 60_000;

export interface RoomResult {
  mode: Mode;
  ticks: number;
  /** The reloading page's CPU throttle. */
  throttle: number;
  /** The catch-up budget through the DEV seam, ms; null: no seam, the build's own behaviour. */
  catchup: number | null;
  /** The room's own stall from the drop to live, charged to seat 1 (GH-2958 part 2): `gone` while its socket was closed
   *  (the boot), `behind` after its hello (the replay); and its longest single stall. Null when not read. */
  charged: { gone: number; behind: number; longest: number } | null;
  code: string;
  /** Why this room was not measured, else null. */
  skipped: string | null;
  seat0TickAtDrop: number | null;
  seat1TickAtDrop: number | null;
  boot: Phases | null;
  frozen: Frozen | null;
  /** The browser's `net()` as read at live. */
  browserNet: unknown;
  /** The rejoiner's first reading after boot. */
  firstSeen: { status: unknown; tickCount: number } | null;
  tickCountAtLive: number | null;
  /** Seat 0's counters when seat 1 dropped: the baseline. */
  seat0Stats: NetStats | null;
  /** Seat 0's counters again at live: the stall counts the freeze left (the plan's cross-check). */
  seat0StatsAtLive: NetStats | null;
  consoleErrors: string[];
  load: { start: number; end: number };
  /** Mode `on` only: what the snapshot path did, else null. */
  snapshot: OnReadings | null;
  /** The browser's replay as it went: its first and its last tick reading after the boot, and the room's tick at the
   *  end (what it had to reach). Read whether or not it went live, so a run cut off at the time limit still gives a
   *  speed. Null when the browser never reported a tick. */
  replay: ReplayProgress | null;
  /** GH-3080: the reloading page's frames (gaps between animation frames, ms) from its first tick reading to the end of
   *  the room's stall on it (the replay the room waited on), or to the end of the reading; absent when not read. */
  frames?: FrameSummary | null;
  /** GH-3080: the frames over 250 ms while it replayed: when each began, ms after the replay's first reading. */
  longFrames?: { atMs: number; ms: number }[];
  /** GH-3080: when the room's stall on the reloading seat ended, ms after navigation: the end of the replay the room
   *  waited on. A very slow page can catch up and still never be live by the tool's test (2 ticks behind at most), so this
   *  is its own column. Null: the room never stalled on it during the reading, or the stall had not ended. */
  waitEndMs?: number | null;
}

/** The end of the room's wait on the reloading seat, as one line. */
export function waitEndLine(r: Pick<RoomResult, 'waitEndMs'>, prefix: string): string {
  if (r.waitEndMs === undefined) return `${prefix}room's wait on it: not read`;
  return r.waitEndMs === null ? `${prefix}room's wait on it: no stall ended during the reading` : `${prefix}room's wait on it ended ${(r.waitEndMs / 1000).toFixed(1)} s after navigation`;
}

/** The replay's frames as one line: whether the page stayed responsive while it replayed. */
export function framesLine(f: FrameSummary | null | undefined, prefix: string): string {
  if (f === null || f === undefined || f.frames === 0) return `${prefix}frames while replaying: not read`;
  return `${prefix}frames while replaying: ${f.frames}, p50 ${f.p50.toFixed(1)} p95 ${f.p95.toFixed(1)} max ${f.max.toFixed(0)} ms, ${f.over250} over 250 ms`;
}

/** GH-3080: every frame over 250 ms, from the page's frame stamps: when it began, ms after `fromMs` (the start of the
 *  replay), and how long it ran. */
export function longFrames(stamps: readonly number[], fromMs: number): { atMs: number; ms: number }[] {
  const out: { atMs: number; ms: number }[] = [];
  for (let i = 1; i < stamps.length; i++) {
    const a = stamps[i - 1] ?? 0;
    const ms = (stamps[i] ?? 0) - a;
    if (ms > 250) out.push({ atMs: Math.round(a - fromMs), ms: Math.round(ms) });
  }
  return out;
}

/** The long frames as one line, the first twelve. */
export function longFramesLine(l: readonly { atMs: number; ms: number }[], prefix: string): string {
  if (l.length === 0) return `${prefix}frames over 250 ms at: none`;
  const shown = l.slice(0, 12).map((f) => `${(f.atMs / 1000).toFixed(1)} s (${f.ms} ms)`).join(', ');
  return `${prefix}frames over 250 ms at: ${shown}${l.length > 12 ? `, and ${l.length - 12} more` : ''} after the replay began`;
}

/** Records every animation frame's time on the page (GH-3080), read back as `window.__rmFrames`. */
const FRAME_RECORDER = `(() => { const a = []; window.__rmFrames = a; const f = (t) => { a.push(t); requestAnimationFrame(f); }; requestAnimationFrame(f); })();`;

/** The replay's progress: `fromTick` at `fromAt`, `toTick` at `toAt` (wall ms), and the room's tick, `target`. */
export interface ReplayProgress { fromTick: number; fromAt: number; toTick: number; toAt: number; target: number }

/** The replay's speed in ticks a second, and at that speed the seconds still to go to `target` (0 once reached); null
 *  with under a second of readings, too short to time. A LINEAR estimate: a sim's tick cost changes over a match. */
export function replaySpeed(p: ReplayProgress): { ticksPerS: number; remainingS: number } | null {
  const spanMs = p.toAt - p.fromAt;
  if (spanMs < 1000 || p.toTick <= p.fromTick) return null;
  const ticksPerS = ((p.toTick - p.fromTick) * 1000) / spanMs;
  return { ticksPerS, remainingS: Math.max(0, p.target - p.toTick) / ticksPerS };
}

/** The replay line under a row: how far it got, how fast, and (cut off) what is left at that speed. */
export function replayLine(p: ReplayProgress | null, prefix: string): string {
  if (p === null) return `${prefix}replay: no tick reading`;
  const sp = replaySpeed(p);
  const head = `${prefix}replay: tick ${p.toTick} of ${p.target} after ${f1((p.toAt - p.fromAt) / 1000)} s of readings (from tick ${p.fromTick})`;
  if (sp === null) return `${head}, too short to time`;
  const rest = p.toTick >= p.target ? '' : `; at that speed about ${Math.round(sp.remainingS)} s more to reach the room (a linear estimate)`;
  return `${head}, ${Math.round(sp.ticksPerS)} ticks/s${rest}`;
}

/** What mode `on` reads beside the timing: the browser's own report and both Node seats' producer counters. */
export interface OnReadings {
  /** The browser's `__lions.net().rejoin`, read at live. */
  rejoin: unknown;
  /** The browser's own `restoreMs` (the restore and its digest, not the world build), when it restored. */
  restoreMs: number | null;
  /** The browser's producer after one cadence live (its `lastEncodeMs` is the frame cost of one encode), else null. */
  browserProducer: ProducerStats | null;
  seat0: ProducerStats | null;
  seat1AtDrop: ProducerStats | null;
  /** Dead entities in the rejoiner's sim, and how many of them the renderer says are on explored ground. */
  dead: { total: number; explored: number | null } | null;
  /** `renderer.debugSettle()` after the reload: what D4 queued and drew. */
  settle: { pending: number; taken: number; wrecks: number } | null;
  /** The screenshot of the settled wrecks, when one was taken. */
  shot: string | null;
  /** Why this row is not a snapshot rejoin; empty when it is one. */
  failures: string[];
}

/**
 * Why a mode-`on` row does not prove the snapshot path, as plain sentences (empty: it does). A green `on` row
 * that fell back to the full log would measure nothing (the casebook's "empty array" shape), so the run exits 1
 * on any of these. `stored + held + recorded` is the producers' accepted count; `mismatch` must stay 0.
 */
export function onFailures(r: Pick<OnReadings, 'rejoin' | 'browserProducer' | 'seat0' | 'seat1AtDrop'>): string[] {
  const out: string[] = [];
  const j = r.rejoin as { path?: unknown; reason?: unknown } | null | undefined;
  if (j === null || j === undefined || typeof j !== 'object') out.push('the browser reported no rejoin');
  else if (j.path !== 'snapshot') out.push(`the browser's rejoin path was ${JSON.stringify(j.path)}${typeof j.reason === 'string' ? ` (${j.reason})` : ''}, not "snapshot"`);
  const seat = (name: string, p: ProducerStats | null): void => {
    if (p === null) { out.push(`${name} has no producer counters`); return; }
    if (p.mismatch !== 0) out.push(`${name} mismatch ${p.mismatch}, not 0`);
    if (p.stored + p.held + p.recorded === 0) out.push(`${name} has no accepted snapshot (stored + held + recorded is 0)`);
  };
  seat('seat 0', r.seat0);
  seat('seat 1 at the drop', r.seat1AtDrop);
  if (r.browserProducer !== null && r.browserProducer.mismatch !== 0) out.push(`the browser's producer mismatch ${r.browserProducer.mismatch}, not 0`);
  return out;
}

export interface Room {
  code: string;
  ticks: number;
  throttle: number;
  catchup: number | null;
  tickets: [string, string];
  players: [RunningPlayer, RunningPlayer];
}

const catchupOf = (ms: number | null): string => (ms === null ? '' : `, catch-up ${ms} ms`);

/** The reloading page's address: seat 1 of the room, and the DEV catch-up seam when a budget is given (GH-3080). */
export function reloadUrl(origin: string, code: string, catchup: number | null): string {
  return `${origin}/free-play/${MAP}?net=${code}&seat=1${catchup === null ? '' : `&catchup=${catchup}`}`;
}

const log = (s: string): void => { process.stderr.write(`[${TAG}] ${s}\n`); };
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function post(relay: LocalRelay, path: string, body: unknown): Promise<Response> {
  return fetch(`${relay.url}${path}`, { method: 'POST', headers: { origin: relay.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

/** A KDF v Sarim `tel_marum` room, real time, two scripted `rush` seats. */
async function openRoom(relay: LocalRelay, ticks: number, throttle: number, catchup: number | null, build: string, mode: Mode): Promise<Room> {
  const created = await post(relay, '/api/match', { player: randomUUID(), callsign: 'Host', build, map: MAP, mode: 'versus', matchup: 'kdf' });
  if (created.status !== 201) throw new Error(`the room refused to open: HTTP ${created.status} ${await created.text()}`);
  const { code, ticket } = (await created.json()) as { code: string; ticket: string };
  const joined = await post(relay, `/api/match/${code}/join`, { player: randomUUID(), callsign: 'Guest' });
  if (joined.status !== 200) throw new Error(`the room refused the second seat: HTTP ${joined.status}`);
  const j = (await joined.json()) as { seat: unknown; ticket: string };
  if (j.seat !== 1) throw new Error(`the join answered seat ${String(j.seat)}, not 1`);
  const tickets: [string, string] = [ticket, j.ticket];
  // `on`: both seats produce the room's snapshot; `off` is the production default (a bot seat does not).
  const player = inProcess('rush', rush, { log: () => {}, ...(mode === 'on' ? { snapshots: { produce: true } } : {}) });
  const players: RunningPlayer[] = [];
  for (const seat of [0, 1] as const) {
    players.push(await player.start({ server: relay.url, origin: relay.origin, code, seat, ticket: tickets[seat], build }));
  }
  return { code, ticks, throttle, catchup, tickets, players: [players[0], players[1]] };
}

/** How long a room may take to reach `ticks` before the tool gives up on it: three times the real-time length, and a minute (S4 review F11: a stalled room must not hang the run). */
export function reachDeadlineMs(ticks: number, tickMs: number): number {
  return ticks * tickMs * 3 + 60_000;
}

/** How far past its tick count a room may be and still be measured: 10 s of room ticks. Past it the room was waiting
 *  while another was measured, and the row would not be the reload asked for. */
export const LATE_TICKS = 200;

/** A browser measurement's window: the live timeout (`LIVE_TIMEOUT_MS`, 10 min) plus a minute for the boot and the read. */
export const MEASURE_WINDOW_MS = 11 * 60_000;

/**
 * When to open each room, in ms from the mode's start, so that each reaches its tick count `windowMs` after the one
 * before it (rooms in the order given, which the run sorts by ticks, then throttle): a room is measured when it gets
 * there, never left playing on toward the match cap (30,000 ticks, `MAX_TICKS`) while another is measured. Without a
 * browser the window is 0, and every room opens at once.
 */
export function openSchedule(ticks: readonly number[], tickMs: number, windowMs: number): number[] {
  const out: number[] = [];
  let prevReach = -Infinity;
  for (const t of ticks) {
    const natural = t * tickMs;
    const reach = Math.max(natural, prevReach + windowMs);
    out.push(reach - natural);
    prevReach = reach;
  }
  return out;
}

/** Resolves when seat 0 has run `ticks` frames, or says why it never will, `deadlineMs` at the latest. An ended or
 *  closed match is refused BEFORE the tick count is read (an ended room has its ticks too), and so is a room more
 *  than `LATE_TICKS` past its count. */
export async function reachTicks(
  room: Pick<Room, 'ticks' | 'players'>,
  deadlineMs: number,
  clock: { now: () => number; sleep: (ms: number) => Promise<void> } = { now: Date.now, sleep },
): Promise<string | null> {
  const c0 = room.players[0].client;
  const c1 = room.players[1].client;
  if (c0 === null || c1 === null) return 'no in-process client';
  const gaveUpAt = clock.now() + deadlineMs;
  for (;;) {
    const r = c0.result() ?? c1.result();
    if (r !== null) return `the match ended at tick ${c0.tick()} (asked for ${room.ticks}) (${JSON.stringify(r)})`;
    const st = c0.transport.status();
    if (st.kind === 'closed' || st.kind === 'desync') return `seat 0 is ${st.kind} at tick ${c0.tick()}`;
    if (c0.tick() > room.ticks + LATE_TICKS) return `seat 0 is already at tick ${c0.tick()}, more than ${LATE_TICKS} past ${room.ticks}: the room waited while another was measured`;
    if (c0.tick() >= room.ticks && c1.tick() >= room.ticks - 40) return null;
    if (clock.now() > gaveUpAt) return `seat 0 was at tick ${c0.tick()}, seat 1 at ${c1.tick()}, ${deadlineMs / 1000} s after the wait began: short of ${room.ticks}`;
    await clock.sleep(20);
  }
}

interface Seen { status: { kind?: string; behind?: number } | null; tickCount: number | null }

/** One poll of the page: null when `__lions` is not there yet (or the page is between documents). */
async function readPage(page: Page): Promise<{ defined: boolean; seen: Seen | null; errors?: string }> {
  try {
    return await page.evaluate(() => {
      const l = (window as unknown as { __lions?: { net?: () => { status?: unknown; tickCount?: number } | null } }).__lions;
      if (l === undefined) return { defined: false, seen: null };
      const n = ((): { status?: unknown; tickCount?: number } | null => { try { return l.net?.() ?? null; } catch { return null; } })();
      return { defined: true, seen: n === null ? null : { status: (n.status ?? null) as Seen['status'], tickCount: n.tickCount ?? null } };
    });
  } catch {
    return { defined: false, seen: null };
  }
}

/** How long mode `on` waits, after live, for the browser's own producer to encode once: one cadence of 1,200 ticks is 60 s at the room's tick. */
const PRODUCER_WAIT_MS = 150_000;

interface PageProbe {
  dead: { total: number; explored: number | null };
  settle: { pending: number; taken: number; wrecks: number } | null;
  target: { x: number; y: number } | null;
}

/** The rejoiner's dead (alive 0, not removed) and the densest knot of them, preferring explored ground; the renderer's settle counters. */
async function probeSettled(page: Page): Promise<PageProbe | null> {
  try {
    return await page.evaluate(() => {
      type R = { debugSettle?: () => { pending: number; taken: number; wrecks: number }; isExplored?: (x: number, y: number) => boolean };
      const l = (window as unknown as { __lions: { sim: { entityCount: number; state: { alive: ArrayLike<number>; removed: ArrayLike<number>; posX: ArrayLike<number>; posY: ArrayLike<number> } }; renderer: R } }).__lions;
      const st = l.sim.state;
      const pts: { x: number; y: number; seen: boolean | null }[] = [];
      for (let i = 0; i < l.sim.entityCount; i++) {
        if (st.alive[i] !== 0 || st.removed[i] !== 0) continue;
        const x = (st.posX[i] ?? 0) / 65536;
        const y = (st.posY[i] ?? 0) / 65536;
        let seen: boolean | null = null;
        try { if (typeof l.renderer.isExplored === 'function') seen = l.renderer.isExplored(x, y); } catch { seen = null; }
        pts.push({ x, y, seen });
      }
      const pool = pts.some((p) => p.seen === true) ? pts.filter((p) => p.seen === true) : pts;
      let best: { x: number; y: number } | null = null;
      let bestN = -1;
      for (const a of pool) {
        const n = pool.filter((b) => Math.abs(a.x - b.x) < 5 && Math.abs(a.y - b.y) < 5).length;
        if (n > bestN) { bestN = n; best = { x: a.x, y: a.y }; }
      }
      return {
        dead: { total: pts.length, explored: pts.some((p) => p.seen !== null) ? pts.filter((p) => p.seen === true).length : null },
        settle: typeof l.renderer.debugSettle === 'function' ? l.renderer.debugSettle() : null,
        target: best,
      };
    });
  } catch {
    return null;
  }
}

/** The browser's producer counters (`__lions.net().snapshot`), or null when it has none yet. */
async function readBrowserProducer(page: Page): Promise<ProducerStats | null> {
  try {
    return await page.evaluate(() => {
      const n = (window as unknown as { __lions: { net: () => { snapshot?: unknown } | null } }).__lions.net();
      return (n?.snapshot ?? null) as ProducerStats | null;
    });
  } catch {
    return null;
  }
}

/** Mode `on`'s readings once the browser is live: the settle probe and one screenshot, then one cadence of its own producer. */
async function readOn(page: Page, room: Room, c0: AgentClientLike, seat1AtDrop: ProducerStats | null, browserNet: unknown, shotDir: string | null): Promise<OnReadings> {
  const rejoin = (browserNet as { rejoin?: unknown } | null)?.rejoin ?? null;
  const restoreMs = typeof (rejoin as { restoreMs?: unknown } | null)?.restoreMs === 'number' ? (rejoin as { restoreMs: number }).restoreMs : null;
  await sleep(2500);   // the settle drains 24 a frame; let the first frames land
  const probe = await probeSettled(page);
  let shot: string | null = null;
  if (shotDir !== null && probe?.target) {
    try {
      await page.evaluate(([x, y]) => { (window as unknown as { __lions: { goto: (x: number, y: number) => unknown } }).__lions.goto(x as number, y as number); }, [probe.target.x, probe.target.y]);
      await sleep(2000);
      mkdirSync(shotDir, { recursive: true });
      shot = join(shotDir, `rejoin-on-${room.ticks}-settled.png`);
      await page.screenshot({ path: shot });
    } catch (e) {
      log(`screenshot failed: ${messageOf(e)}`);
      shot = null;
    }
  }
  let browserProducer: ProducerStats | null = null;
  const t0 = Date.now();
  while (Date.now() - t0 < PRODUCER_WAIT_MS) {
    browserProducer = await readBrowserProducer(page);
    if (browserProducer !== null && browserProducer.encodes >= 1) break;
    await sleep(1000);
  }
  const readings: OnReadings = {
    rejoin, restoreMs, browserProducer, seat0: c0.snapshotStats(), seat1AtDrop,
    dead: probe?.dead ?? null, settle: probe?.settle ?? null, shot, failures: [],
  };
  readings.failures = onFailures(readings);
  return readings;
}

/** The part of `AgentClient` the readings use. */
interface AgentClientLike { snapshotStats(): ProducerStats | null }

/** Seat 1's share of a ledger, or null when nothing was read. */
export function chargedOf(l: StallLedger): { gone: number; behind: number; longest: number } {
  return { gone: l.bySeat[1].gone, behind: l.bySeat[1].behind, longest: l.longest[1] };
}

async function measureBrowserRejoin(ctx: BrowserContext, origin: string, relay: LocalRelay, room: Room, mode: Mode, tickMs: number, shotDir: string | null): Promise<RoomResult> {
  const c0 = room.players[0].client;
  const c1 = room.players[1].client;
  if (c0 === null || c1 === null) throw new Error('no in-process client');
  const result: RoomResult = {
    mode, ticks: room.ticks, throttle: room.throttle, catchup: room.catchup, charged: null, code: room.code, skipped: null, seat0TickAtDrop: null, seat1TickAtDrop: null,
    boot: null, frozen: null, browserNet: null, firstSeen: null, tickCountAtLive: null, seat0Stats: null, seat0StatsAtLive: null, consoleErrors: [],
    load: { start: loadavg()[0], end: loadavg()[0] },
    snapshot: null, replay: null,
  };
  const samples: TickSample[] = [];
  const sampler = setInterval(() => { samples.push({ t: Date.now(), tick: c0.tick() }); }, 10);
  result.seat0Stats = c0.transport.stats();
  // The reload: seat 1's tab goes with no `bye`.
  const dropAt = Date.now();
  result.seat0TickAtDrop = c0.tick();
  result.seat1TickAtDrop = c1.tick();
  const seat1AtDrop = c1.snapshotStats();
  samples.push({ t: dropAt, tick: c0.tick() });
  // The room's own stall from the drop on, charged to the seat it names (GH-2958 part 2).
  const ledger = newLedger();
  let lastCharge = dropAt;
  const charger = setInterval(() => { const now = Date.now(); chargeStall(ledger, now, now - lastCharge, relay.roomStateOf(room.code) as never); lastCharge = now; }, 50);
  c1.transport.detach();
  const page = await ctx.newPage();
  try {
    // The whole reload runs on the slow device: the throttle is set before the page navigates.
    if (room.throttle > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: room.throttle });
    page.on('console', (m) => { if (m.type() === 'error' && result.consoleErrors.length < 8) result.consoleErrors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => { if (result.consoleErrors.length < 8) result.consoleErrors.push(`pageerror: ${e.message.slice(0, 300)}`); });
    await page.addInitScript(`try { sessionStorage.setItem(${JSON.stringify(`lions.versus.seat.${room.code}`)}, ${JSON.stringify(JSON.stringify({ ticket: room.tickets[1], seat: 1 }))}); } catch (e) {}`);
    await page.addInitScript(FRAME_RECORDER);
    const pageNow = (): Promise<number | null> => page.evaluate(() => performance.now()).catch(() => null);
    let framesFrom: number | null = null;
    let framesTo: number | null = null;
    let sawStall = false;
    const tl: Timeline = { navAt: Date.now(), bootAt: null, liveAt: null };
    await page.goto(reloadUrl(origin, room.code, room.catchup), { waitUntil: 'commit' });
    while (tl.liveAt === null && Date.now() - tl.navAt < LIVE_TIMEOUT_MS) {
      const r = await readPage(page);
      const now = Date.now();
      if (r.defined && tl.bootAt === null) tl.bootAt = now;
      if (r.seen !== null) {
        if (result.firstSeen === null && r.seen.tickCount !== null) result.firstSeen = { status: r.seen.status, tickCount: r.seen.tickCount };
        if (r.seen.tickCount !== null) {
          if (result.replay === null) { result.replay = { fromTick: r.seen.tickCount, fromAt: now, toTick: r.seen.tickCount, toAt: now, target: c0.tick() }; framesFrom = await pageNow(); }
          else { result.replay.toTick = r.seen.tickCount; result.replay.toAt = now; result.replay.target = c0.tick(); }
        }
        const st = r.seen.status;
        if (st?.kind === 'live' && (st.behind ?? Infinity) <= 2 && (r.seen.tickCount ?? 0) >= (result.seat1TickAtDrop ?? 0)) {
          tl.liveAt = now;
          result.tickCountAtLive = r.seen.tickCount;
        }
      }
      // A boot past the disconnect clock ends the room: that is a reading, not a hang.
      const st = relay.roomStateOf(room.code);
      // The replay the room waited on ends when its stall on this seat does.
      if (framesFrom !== null && st !== null && st.status === 'stalled') sawStall = true;
      if (framesFrom !== null && framesTo === null && sawStall && st !== null && st.status === 'running') { framesTo = await pageNow(); result.waitEndMs = now - tl.navAt; }
      if (tl.liveAt === null && st !== null && st.status === 'ended') { result.skipped = `the room ended (${String(st.endedReason)}) during the reload`; break; }
      if (tl.liveAt === null) await sleep(50);
    }
    clearInterval(charger);
    result.charged = chargedOf(ledger);
    if (result.waitEndMs === undefined) result.waitEndMs = null;
    if (framesFrom !== null) {
      const to = framesTo ?? (await pageNow()) ?? Infinity;
      const stamps = await page.evaluate(() => (window as unknown as { __rmFrames?: number[] }).__rmFrames ?? []).catch((): number[] => []);
      const inReplay = stamps.filter((t) => t >= (framesFrom ?? 0) && t <= to);
      result.frames = frameSummary(inReplay);
      result.longFrames = longFrames(inReplay, framesFrom);
    }
    result.load.end = loadavg()[0];
    result.boot = phases(tl);
    if (result.skipped !== null) {
      // the room ended: already said
    } else if (tl.liveAt === null) {
      result.skipped = `the browser was not live ${LIVE_TIMEOUT_MS / 1000} s after navigation (booted: ${tl.bootAt !== null})`;
    } else {
      result.frozen = frozenOf(samples, dropAt, tl.liveAt, tickMs);
      result.seat0StatsAtLive = c0.transport.stats();
      try {
        result.browserNet = await page.evaluate(() => (window as unknown as { __lions: { net: () => unknown } }).__lions.net());
      } catch { /* the instrument was optional */ }
      if (mode === 'on') {
        result.snapshot = await readOn(page, room, c0, seat1AtDrop, result.browserNet, shotDir);
        if (result.snapshot.failures.length > 0) result.skipped = `mode on is not a snapshot rejoin: ${result.snapshot.failures.join('; ')}`;
      }
    }
  } finally {
    clearInterval(sampler);
    clearInterval(charger);
    await page.close().catch(() => {});
  }
  return result;
}

/** A page boot of the sandbox alone: warms Vite's transform and the browser's cache. */
async function warmUp(ctx: BrowserContext, origin: string): Promise<void> {
  const page = await ctx.newPage();
  try {
    const t0 = Date.now();
    await page.goto(`${origin}/free-play/${MAP}`, { waitUntil: 'commit' });
    for (;;) {
      if ((await readPage(page)).defined) break;
      if (Date.now() - t0 > WARM_TIMEOUT_MS) throw new Error(`the warm-up boot did not define __lions in ${WARM_TIMEOUT_MS / 1000} s`);
      await sleep(250);
    }
    log(`warm-up boot: ${Date.now() - t0} ms (cold)`);
  } finally {
    await page.close().catch(() => {});
  }
}

/** Whether the unmasked renderer string (`readUnmaskedRenderer`) names Metal: the
 *  only GPU this instrument's numbers are meaningful on. SwiftShader, 'no-webgl'
 *  and 'no-debug-renderer-info' are all false. */
export function isMetalRenderer(gpu: string): boolean {
  return /\bmetal\b/i.test(gpu);
}

/** Seat 0's stall counts from its counters, e.g. `gone 1 (longest 1455 ms), behind 0 (longest 0 ms)`. */
export function stallSummary(stats: NetStats | null): string {
  if (stats === null) return 'not read';
  const g = stats.stalls.gone;
  const b = stats.stalls.behind;
  return `gone ${g.count} (longest ${Math.round(g.longestMs)} ms), behind ${b.count} (longest ${Math.round(b.longestMs)} ms)`;
}

export interface DevDeps<H> {
  /** `ensureDevServer`: the handle of a server it started, or null when one was already answering. */
  start(): Promise<H | null>;
  stop(h: H): void;
  isUp(): Promise<boolean>;
  sleep(ms: number): Promise<void>;
}

/**
 * The dev server for the next mode: stop the last one THIS run started, wait for
 * its port to go quiet, start a fresh one. A start that comes back `null` means
 * something else is answering on the port, whose /api proxy points at the wrong
 * relay, so it is an error and never a `null` handle that would hide the leak.
 */
export async function restartDev<H>(prev: H | null, deps: DevDeps<H>, downTimeoutMs = 15_000): Promise<H> {
  if (prev !== null) {
    deps.stop(prev);
    const t0 = Date.now();
    while (await deps.isUp()) {
      if (Date.now() - t0 > downTimeoutMs) throw new Error(`the previous mode's dev server still answers ${downTimeoutMs / 1000} s after it was stopped`);
      await deps.sleep(200);
    }
  }
  const h = await deps.start();
  if (h === null) throw new Error('a dev server this run did not start is answering on the port; its /api proxy would point at the wrong relay');
  return h;
}

const f1 = (n: number): string => (Math.round(n * 10) / 10).toString();

/** Mode `on`'s extra lines under a row. */
export function onLines(o: OnReadings): string[] {
  const j = o.rejoin as { path?: string; from?: number; reason?: string } | null;
  const acc = (p: ProducerStats | null): string => (p === null ? 'not read' : `stored ${p.stored} held ${p.held} recorded ${p.recorded} mismatch ${p.mismatch} refused ${p.refused} failed ${p.failed}, ${p.encodes} encodes, last ${f1(p.lastEncodeMs)} ms`);
  return [
    `  rejoin: ${j === null ? 'none' : j.path === 'snapshot' ? `snapshot from ${String(j.from)}, restore ${o.restoreMs === null ? '?' : f1(o.restoreMs)} ms` : `full (${String(j.reason)})`}`,
    `  producers: seat 0 ${acc(o.seat0)}; seat 1 at the drop ${acc(o.seat1AtDrop)}; browser after one cadence ${acc(o.browserProducer)}`,
    `  D4 settle: ${o.settle === null ? 'not read' : JSON.stringify(o.settle)}; dead in the rejoiner's sim ${o.dead === null ? 'not read' : `${o.dead.total} (explored ${String(o.dead.explored)})`}; screenshot ${o.shot ?? 'none'}`,
    ...(o.failures.length > 0 ? [`  NOT A SNAPSHOT REJOIN: ${o.failures.join('; ')}`] : []),
  ];
}

const s1 = (ms: number): string => (ms / 1000).toFixed(1);
/** The room's own stall charged to the reloading seat, as one line: `prefix` and then the reading, or '' when none. */
export function chargedLine(c: RoomResult['charged'], prefix: string): string {
  if (c === null) return '';
  return `${prefix}room charged seat 1: gone ${s1(c.gone)} s (the boot, on the disconnect clock), behind ${s1(c.behind)} s (the replay), longest ${s1(c.longest)} s`;
}

/** The table, one row a measured room. */
export function formatTable(rows: readonly RoomResult[], gpu: string, conditions: string): string {
  const lines = [`GPU: ${gpu}`, conditions, ''];
  for (const r of rows) {
    if (r.boot === null || r.frozen === null) {
      const at = r.seat0TickAtDrop === null && r.seat1TickAtDrop === null ? '' : ` (seat 0 at ${r.seat0TickAtDrop ?? '?'}, seat 1 at ${r.seat1TickAtDrop ?? '?'})`;
      lines.push(`${r.mode} @ ${r.ticks}, ${r.throttle}x${catchupOf(r.catchup)}${at}: NOT MEASURED -- ${r.skipped ?? 'no browser'}${chargedLine(r.charged, '; ')}`);
      if (r.replay !== null) lines.push(replayLine(r.replay, '  '));
      if (r.waitEndMs !== undefined) lines.push(waitEndLine(r, '  '));
      if (r.frames !== undefined && r.frames !== null) lines.push(framesLine(r.frames, '  '));
      if (r.longFrames !== undefined) lines.push(longFramesLine(r.longFrames, '  '));
      continue;
    }
    lines.push(
      `${r.mode} @ ${r.ticks} ticks, ${r.throttle}x CPU${catchupOf(r.catchup)} (room ${r.code}, seat 0 at ${r.seat0TickAtDrop}, seat 1 at ${r.seat1TickAtDrop}):`,
      `  time to live ${r.boot.liveMs} ms   boot ${r.boot.bootMs} ms   replay phase ${r.boot.replayMs} ms`,
      `  frames replayed ${r.tickCountAtLive}   (first reading ${JSON.stringify(r.firstSeen)})`,
      `  opponent frozen: longest ${r.frozen.longestMs} ms (${r.frozen.longestRoomTicks} room ticks, newest tick before it ${r.frozen.tickBeforeLongest}), total ${r.frozen.totalMs} ms (${r.frozen.totalRoomTicks} room ticks)`,
      `  seat 0 stalls at live: ${stallSummary(r.seat0StatsAtLive)}   (at the drop: ${stallSummary(r.seat0Stats)})`,
      ...(r.charged === null ? [] : [chargedLine(r.charged, '  ')]),
      replayLine(r.replay, '  '),
      waitEndLine(r, '  '),
      framesLine(r.frames, '  '),
      ...(r.longFrames === undefined ? [] : [longFramesLine(r.longFrames, '  ')]),
      `  load average (1 min) ${f1(r.load.start)} -> ${f1(r.load.end)}`,
    );
    if (r.snapshot !== null) lines.push(...onLines(r.snapshot));
  }
  return lines.join('\n');
}

export async function run(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  if ('error' in args) { process.stderr.write(`${args.error}\n`); return 2; }
  const port = args.browser ? await claimPort(TAG, 'REJOIN_MEASURE_PORT', 5251) : 0;
  const build = buildId();
  const origin = `http://localhost:${port}`;
  const results: RoomResult[] = [];
  let browser: Browser | null = null;
  let ctx: BrowserContext | null = null;
  let gpu = 'none (--no-browser)';
  const relays: LocalRelay[] = [];
  const rooms: Room[] = [];
  let dev: Awaited<ReturnType<typeof ensureDevServer>> = null;
  let code = 0;
  const cleanup = async (): Promise<void> => {
    for (const room of rooms) for (const p of room.players) p.client?.transport.detach();
    await ctx?.close().catch(() => {});
    await browser?.close().catch(() => {});
    stopDevServer(dev, TAG);
    dev = null;
    for (const r of relays) await r.close().catch(() => {});
  };
  const onSignal = (): void => { void cleanup().finally(() => process.exit(130)); };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
    if (args.browser) {
      browser = await chromium.launch({ headless: true, args: gpuLaunchArgs('metal') });
      gpu = await readUnmaskedRenderer(browser);
      log(`GPU: ${gpu}`);
      if (!isMetalRenderer(gpu)) throw new Error(`the unmasked renderer is "${gpu}", not Metal: this instrument is only meaningful on the GPU`);
      ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      await ctx.addInitScript(musicOffInitScript());
    }
    for (const mode of args.modes) {
      const relay = await startLocalRelay({
        tickMs: args.tickMs,
        seedFor: () => SEED,
        snapshotEveryTicks: mode === 'off' ? 0 : undefined,   // undefined: the room's own cadence
        extraOrigins: args.browser ? [origin, `http://127.0.0.1:${port}`] : [],
        log: () => {},
      });
      relays.push(relay);
      if (args.browser && ctx !== null) {
        process.env.LIONS_API_TARGET = relay.url;
        // One dev server a mode: its /api proxy is read once, at start, so a server
        // left from the last mode would still point at that mode's relay.
        dev = await restartDev(dev, {
          start: () => ensureDevServer(port, REPO, TAG),
          stop: (h) => stopDevServer(h, TAG),
          isUp: async () => { try { return (await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(1000) })).status < 500; } catch { return false; } },
          sleep,
        });
        await warmUp(ctx, origin);
      }
      log(`mode ${mode}: relay ${relay.url}, build ${build}; pre-playing ${args.ticks.join(', ')} ticks at ${args.tickMs} ms, reloads at ${args.throttles.join(', ')}x`);
      // Each room opens late enough to reach its tick count one measurement window after the one before it, so it is
      // measured when it gets there; without a browser every room opens at once.
      const plan = args.ticks.flatMap((ticks) => args.throttles.flatMap((throttle) => args.catchups.map((catchup) => ({ ticks, throttle, catchup }))));
      const delays = openSchedule(plan.map((p) => p.ticks), args.tickMs, args.browser ? MEASURE_WINDOW_MS : 0);
      const modeStart = Date.now();
      const opening = plan.map((p, i) => sleep(delays[i] ?? 0).then(async () => {
        const room = await openRoom(relay, p.ticks, p.throttle, p.catchup, build, mode);
        rooms.push(room);
        return room;
      }));
      // Every opening is awaited below in order; a failure is caught there, not left unhandled here.
      for (const o of opening) o.catch(() => {});
      log(`mode ${mode}: rooms open at ${delays.map((d) => `${Math.round(d / 1000)} s`).join(', ')} from ${new Date(modeStart).toISOString()}`);
      for (const o of opening) {
        const room = await o;
        const why = await reachTicks(room, reachDeadlineMs(room.ticks, args.tickMs));
        const c0 = room.players[0].client;
        if (why !== null || c0 === null) {
          log(`room ${room.code} @ ${room.ticks}: ${why ?? 'no client'}`);
          results.push({ mode, ticks: room.ticks, throttle: room.throttle, catchup: room.catchup, charged: null, code: room.code, skipped: why, seat0TickAtDrop: c0?.tick() ?? null, seat1TickAtDrop: room.players[1].client?.tick() ?? null, boot: null, frozen: null, browserNet: null, firstSeen: null, tickCountAtLive: null, seat0Stats: null, seat0StatsAtLive: null, consoleErrors: [], load: { start: loadavg()[0], end: loadavg()[0] }, snapshot: null, replay: null });
          continue;
        }
        if (ctx === null) {
          log(`room ${room.code} reached tick ${c0.tick()} (--no-browser: not measured)`);
          results.push({ mode, ticks: room.ticks, throttle: room.throttle, catchup: room.catchup, charged: null, code: room.code, skipped: 'no browser', seat0TickAtDrop: c0.tick(), seat1TickAtDrop: room.players[1].client?.tick() ?? null, boot: null, frozen: null, browserNet: null, firstSeen: null, tickCountAtLive: null, seat0Stats: c0.transport.stats(), seat0StatsAtLive: null, consoleErrors: [], load: { start: loadavg()[0], end: loadavg()[0] }, snapshot: null, replay: null });
          continue;
        }
        log(`room ${room.code} reached ${room.ticks}: reloading seat 1 in the browser at ${room.throttle}x${catchupOf(room.catchup)}`);
        const r = await measureBrowserRejoin(ctx, origin, relay, room, mode, args.tickMs, args.shotDir);
        results.push(r);
        // This room is done: seat 0 leaves quietly so the room stops costing Node time.
        for (const p of room.players) p.client?.transport.detach();
      }
    }
    const conditions = !args.browser ? `no browser; ${args.tickMs} ms room tick, ${process.platform}/${process.arch}` : `Chromium headless (Playwright), ANGLE/Metal, 1280x720 viewport, warm dev server of ${build}, ${args.tickMs} ms room tick, `
      + `${process.platform}/${process.arch}, load average at the end ${f1(loadavg()[0])}; each room opened to reach its tick count one measurement window (${MEASURE_WINDOW_MS / 60_000} min) after the one before it`;
    const table = formatTable(results, gpu, conditions);
    process.stdout.write(`${table}\n`);
    const outFile = resolve(args.out ?? join(tmpdir(), 'lions-rejoin-measure', `rejoin-measure-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, `${JSON.stringify({ gpu, conditions, build, args, results }, null, 2)}\n`);
    log(`wrote ${outFile}`);
    if (results.some((r) => r.skipped !== null && r.skipped !== 'no browser')) code = 1;
  } catch (e) {
    process.stderr.write(`${TAG}: ${messageOf(e)}\n`);
    code = 1;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await cleanup();
  }
  return code;
}

if (isMain(import.meta.url, process.argv[1])) {
  void run(process.argv.slice(2)).then((c) => { process.exit(c); });
}
