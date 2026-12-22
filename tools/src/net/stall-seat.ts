/**
 * `pnpm net:stall-seat` (GH-2958 part 2): how long an HONEST slow seat stalls a versus room over a whole match, in a real
 * browser, on a slow CPU, a poor network and a loading hitch. The measurement the per-match stall limit (60 s) waits on.
 *
 *   pnpm net:stall-seat -- [--port=5268] [--cells=2,4,6,7] [--minutes=10] [--out=<file.json>]   (all: --cells=1,2,3,4,5,6,7,8,9)
 *
 * NEVER RUNS IN CI, and no test starts it: one Chromium on Metal, about ten minutes a cell. The pure parts (the
 * argument parser, the fault schedule, the stall ledger and the frame summary) are what `stall-seat.test.ts` covers.
 *
 * Per cell, in order:
 *  1. A local relay (the real Worker routes and the real `MatchRoom`, 50 ms tick) and, between it and the dev server's
 *     `/api` proxy, a FAULT PROXY: a byte-level TCP proxy that keeps the order of what it carries, as TCP does (one
 *     queue and one timer a direction). It adds
 *     `delayMs` each way, holds a chunk back by `retransmitMs` with probability `lossP` (everything after it waits
 *     behind it), and can hold both directions for an outage with the socket left open. DevTools network throttling is
 *     not used: it does not reliably touch WebSocket frames. The Node seat dials the relay directly, unfaulted.
 *  2. A KDF v Sarim `tel_marum` economy room with two scripted `rush` seats in Node. Once it runs, seat 1's Node client
 *     drops without a `bye` and the browser takes the seat (`/free-play/tel_marum?net=<CODE>&seat=1`), the reload path
 *     `net:rejoin-measure` uses; that early, the log it replays is a few seconds.
 *  3. The browser seat is throttled from live on (CDP `Emulation.setCPUThrottlingRate`; its boot is not, as a real seat
 *     boots in the lobby and this one boots with its seat gone, on the forfeit clock) and plays: every 15 s it selects its living
 *     units and right-clicks the nearest enemy in view, or the ground towards the enemy's centroid, with the camera on
 *     its own force; so there is a fight on its screen.
 *  4. At match minute 2 the page's main thread is blocked for `hitchMs` (a busy loop), standing in for a long asset
 *     load or GC; at minute 3 the proxy holds both directions for `outageMs`.
 *  5. Every 50 ms the room's OWN `stall` is read (`LocalRelay.roomStateOf`) and its time charged to the seat it names,
 *     by reason; a pause is never charged. The browser's presented-frame intervals are recorded by a rAF recorder
 *     started at live, so the loading frames are not counted. A page that is not `visible`, or has left it since live,
 *     stops the cell: the browser throttles a hidden page itself, so what it measured is not the seat's.
 *  6. The cell ends with the match, or at `--minutes` of wall time from live, whichever is first.
 *
 * The JSON is rewritten after every cell, so a run cut short keeps what it measured. Conditions are printed and written
 * with every cell: the unmasked GL renderer (must say Metal, or the run stops), the
 * viewport, preset, throttle, faults, `document.visibilityState`, the load average.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, connect, type Server, type Socket } from 'node:net';
import { cpus, loadavg, tmpdir, totalmem, type as osType, release as osRelease } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { ensureDevServer, readUnmaskedRenderer, stopDevServer } from '../golden-diff/browser';
import { claimPort } from '../ui-review/port';
import { gpuLaunchArgs } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { startLocalRelay, type LocalRelay } from './local-relay';
import { buildId } from './build-id';
import { inProcess, rush, type RunningPlayer } from './players';
import { isMetalRenderer } from './rejoin-measure';
import { isMain } from '../../is-main.mjs';

// ---------------------------------------------------------------- pure parts

export interface Faults {
  /** Added to every chunk, each way. */
  delayMs: number;
  /** The chance a chunk is held back by `retransmitMs` (a lost segment and its retransmit). */
  lossP: number;
  retransmitMs: number;
}
export interface Cell {
  id: number;
  throttle: number;
  /** null: the game's own default preset (no `quality` written). */
  preset: 'low' | null;
  net: NetworkName;
  faults: Faults | null;
  /** The main-thread block at match minute 2, ms; 0 for none. */
  hitchMs: number;
  /** Both directions held at match minute 3, ms; 0 for none. */
  outageMs: number;
  /** `&catchup=`: the budget while the room is stalled behind this seat; null: the shipped 12 ms. */
  catchupMs: number | null;
}

/** The two networks (the manager, 23 Dec). Each also has one 10 s drop of both ways at match minute 3 (`outageMs`).
 *  - `poor`: an honest player on weak home or mobile internet, the one that must stay well under 60 s: 100 ms each way,
 *    0.5% of chunks held 300 ms. The manager's figures: no sourced figure for a WEAK connection was found. For scale, ITU-T
 *    G.114 puts 150 ms one way as the upper end of good interactive quality, so 100 ms each way is inside it.
 *  - `harsh`: the first brief's numbers, for information only: 300 ms each way, 2% of chunks held 1 s. At 20 chunks a
 *    second that is about 24 holds a minute each way, and about a third of the messages arrive late. */
export const NETWORKS = {
  poor: { delayMs: 100, lossP: 0.005, retransmitMs: 300 },
  harsh: { delayMs: 300, lossP: 0.02, retransmitMs: 1000 },
} as const satisfies Record<string, Faults>;
export type NetworkName = 'clean' | keyof typeof NETWORKS;

const cell = (id: number, throttle: number, net: NetworkName, catchupMs: number | null = null): Cell => ({
  id, throttle, preset: throttle === 1 ? null : 'low', net, faults: net === 'clean' ? null : NETWORKS[net],
  hitchMs: net === 'clean' ? 0 : 5000, outageMs: net === 'clean' ? 0 : 10_000, catchupMs,
});
/** The cells. Cell 1 (1x clean) was run on 23 Dec: 0.0 s stalled in 600 s. */
export const CELLS: readonly Cell[] = [
  cell(1, 1, 'clean'),
  cell(2, 1, 'poor'),
  cell(3, 4, 'poor'),
  cell(4, 6, 'poor'),
  cell(5, 10, 'poor'),
  cell(6, 20, 'poor'),
  cell(7, 20, 'harsh'),
  cell(8, 10, 'poor', 40),
  cell(9, 20, 'poor', 40),
];

/** The first round (the manager, 23 Dec): 1x, 6x and 20x on the poor network, and 20x on the harsh one. The rest only
 *  if these do not settle it; the 40 ms budget (8, 9) only if 20x poor stalls. */
export const FIRST_ROUND: readonly number[] = [2, 4, 6, 7];

export interface Args { cells: Cell[]; minutes: number; out: string | null }
const USAGE = 'usage: pnpm net:stall-seat -- [--port=5268] [--cells=1,2,...,9] [--minutes=10] [--out=<file.json>]';

/** The command line, or what is wrong with it. `--port=` is read by `claimPort`, not here. */
export function parseArgs(argv: readonly string[]): Args | { error: string } {
  let ids = [...FIRST_ROUND];
  let minutes = 10;
  let out: string | null = null;
  for (const arg of argv) {
    if (arg === '--') continue;
    const eq = arg.indexOf('=');
    const name = eq < 0 ? arg : arg.slice(0, eq);
    const value = eq < 0 ? '' : arg.slice(eq + 1);
    if (name === '--port') { if (value === '') return { error: `--port needs a value\n${USAGE}` }; continue; }
    if (value === '') return { error: `${name} needs a value\n${USAGE}` };
    if (name === '--cells') {
      const parts = value.split(',');
      if (!parts.every((p) => /^\d+$/.test(p) && CELLS.some((c) => c.id === Number(p)))) return { error: `--cells takes ids from ${CELLS.map((c) => c.id).join(',')}, got "${value}"` };
      if (new Set(parts).size !== parts.length) return { error: '--cells entries must be distinct' };
      ids = parts.map(Number);
    } else if (name === '--minutes') {
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 25) return { error: '--minutes is 1-25' };
      minutes = Number(value);
    } else if (name === '--out') {
      out = value;
    } else {
      return { error: `unknown option ${name}\n${USAGE}` };
    }
  }
  return { cells: ids.map((id) => CELLS.find((c) => c.id === id) as Cell), minutes, out };
}

/** A seeded uniform draw in [0, 1): the same faults on every run (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** When a chunk arriving at `now` on one direction leaves, given when the one before it left: never before it (order is
 *  kept, so a held chunk holds everything behind it), never inside an outage, plus the delay, plus a retransmit when lost. */
export function releaseAt(now: number, prevRelease: number, f: Faults, lost: boolean, outageUntil: number): number {
  const due = Math.max(now + f.delayMs + (lost ? f.retransmitMs : 0), prevRelease);
  return Math.max(due, outageUntil);
}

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

/** Why a cell stops for visibility, or null: a hidden page is throttled by the browser itself, so its frames and its
 *  stall are not the seat's. `hiddenAt` is the first moment the page left `visible` since live, if it did. */
export function visibilityRefusal(state: string, hiddenAt: number | null): string | null {
  if (state !== 'visible') return `the page was ${state}`;
  if (hiddenAt !== null) return `the page was hidden at ${(hiddenAt / 1000).toFixed(1)} s and came back`;
  return null;
}

export interface FrameSummary { frames: number; p50: number; p95: number; max: number; over250: number }
/** Presented-frame intervals from rAF timestamps. */
export function frameSummary(stamps: readonly number[]): FrameSummary {
  const d: number[] = [];
  for (let i = 1; i < stamps.length; i++) d.push((stamps[i] ?? 0) - (stamps[i - 1] ?? 0));
  const s = [...d].sort((a, b) => a - b);
  const q = (p: number): number => (s.length === 0 ? 0 : s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0);
  return { frames: d.length, p50: q(0.5), p95: q(0.95), max: s.length === 0 ? 0 : s[s.length - 1] ?? 0, over250: d.filter((x) => x > 250).length };
}

// ---------------------------------------------------------------- the fault proxy

const NO_FAULTS: Faults = { delayMs: 0, lossP: 0, retransmitMs: 0 };

export interface FaultProxy { url: string; outage(ms: number): void; /** The faults from the next chunk on (a new cell). */ setFaults(f: Faults | null, seed: number): void; close(): Promise<void> }

/** A TCP proxy to `target` (`http://127.0.0.1:<port>`) applying `faults` to every byte both ways; null faults pass through. */
export function startFaultProxy(target: string, initial: Faults | null, seed: number): Promise<FaultProxy> {
  const t = new URL(target);
  let faults = initial;
  let rnd = seededRandom(seed);
  let outageUntil = 0;
  const sockets = new Set<Socket>();
  // One queue and ONE timer a direction, sending from the front while its time has come. A timer a chunk is wrong: Node
  // fires timers of different lengths that fall due in the same millisecond in no fixed order, so a held chunk's
  // followers left out of order (RL Old Mac, 23 Dec: 126 of 700 numbered chunks), which TCP never does.
  const pipe = (from: Socket, to: Socket): void => {
    let prev = 0;
    const q: { at: number; chunk: Buffer }[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    const flush = (): void => {
      timer = null;
      const now = Date.now();
      if (now < outageUntil) { timer = setTimeout(flush, outageUntil - now); return; }
      for (let head = q[0]; head !== undefined && head.at <= now; head = q[0]) {
        q.shift();
        if (!to.destroyed) to.write(head.chunk);
      }
      const next = q[0];
      if (next !== undefined) timer = setTimeout(flush, next.at - now);
      else if (closed) to.destroy();
    };
    from.on('data', (chunk: Buffer) => {
      const now = Date.now();
      // Straight through only with no faults, no outage and nothing queued ahead of it.
      if (faults === null && q.length === 0 && now >= outageUntil) { to.write(chunk); return; }
      const f = faults ?? NO_FAULTS;
      const at = releaseAt(now, prev, f, f.lossP > 0 && rnd() < f.lossP, outageUntil);
      prev = at;
      q.push({ at, chunk });
      if (timer === null) flush();
    });
    from.on('close', () => { closed = true; if (q.length === 0 && timer === null) to.destroy(); });
    from.on('error', () => to.destroy());
  };
  const server: Server = createServer((client) => {
    const upstream = connect(Number(t.port), t.hostname);
    sockets.add(client);
    sockets.add(upstream);
    client.on('close', () => sockets.delete(client));
    upstream.on('close', () => sockets.delete(upstream));
    pipe(client, upstream);
    pipe(upstream, client);
  });
  return new Promise((res) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
      res({
        url: `http://127.0.0.1:${port}`,
        outage: (ms) => { outageUntil = Date.now() + ms; },
        setFaults: (f, s) => { faults = f; rnd = seededRandom(s); outageUntil = 0; },
        close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }),
      });
    });
  });
}

// ---------------------------------------------------------------- the run

const TAG = 'stall-seat';
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const MAP = 'tel_marum';
const SEED = 2958;
const ORDER_EVERY_MS = 15_000;
const LIVE_TIMEOUT_MS = 5 * 60_000;
const log = (s: string): void => { process.stderr.write(`[${TAG}] ${s}\n`); };
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface CellResult {
  cell: Cell;
  code: string;
  skipped: string | null;
  /** Wall ms from the browser live to the end of the cell. */
  playedMs: number;
  endedBy: string;
  ledger: StallLedger | null;
  frames: FrameSummary | null;
  bootMs: number | null;
  visibility: string | null;
  tickCostMs: number | null;
  consoleErrors: string[];
  load: { start: number; end: number };
}

async function post(relay: LocalRelay, path: string, body: unknown): Promise<Response> {
  return fetch(`${relay.url}${path}`, { method: 'POST', headers: { origin: relay.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

/** A KDF v Sarim economy room on `tel_marum` with two scripted `rush` seats; resolves once both run. */
export async function openRoom(relay: LocalRelay, build: string): Promise<{ code: string; tickets: [string, string]; players: [RunningPlayer, RunningPlayer] }> {
  const created = await post(relay, '/api/match', { player: randomUUID(), callsign: 'Host', build, map: MAP, mode: 'versus', matchup: 'kdf' });
  if (created.status !== 201) throw new Error(`the room refused to open: HTTP ${created.status} ${await created.text()}`);
  const { code, ticket } = (await created.json()) as { code: string; ticket: string };
  const joined = await post(relay, `/api/match/${code}/join`, { player: randomUUID(), callsign: 'Guest' });
  if (joined.status !== 200) throw new Error(`the room refused the second seat: HTTP ${joined.status}`);
  const j = (await joined.json()) as { ticket: string };
  const tickets: [string, string] = [ticket, j.ticket];
  const player = inProcess('rush', rush, { log: () => {} });
  const players: RunningPlayer[] = [];
  for (const seat of [0, 1] as const) players.push(await player.start({ server: relay.url, origin: relay.origin, code, seat, ticket: tickets[seat], build }));
  return { code, tickets, players: [players[0] as RunningPlayer, players[1] as RunningPlayer] };
}

/** The presented-frame recorder, started once the seat is live (the loading frames are not the match's): every rAF
 *  timestamp from then on, and the first moment the page leaves `visible`. */
const RECORDER = `(() => { const a = []; window.__stallFrames = a; window.__stallHiddenAt = null; document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible' && window.__stallHiddenAt === null) window.__stallHiddenAt = performance.now(); }); const f = (t) => { a.push(t); requestAnimationFrame(f); }; requestAnimationFrame(f); })();`;

/** One order round of the browser seat: its own living units selected, the camera on them, and a right-click on the
 *  nearest enemy in view or the ground a few tiles towards the enemy. Returns false when there was nothing to order. */
async function orderRound(page: Page): Promise<boolean> {
  const at = await page.evaluate(() => {
    type U = { id: number; x: number; y: number };
    const l = (window as unknown as { __lions?: { units: (side?: number) => U[]; sel: (ids: number[]) => number[]; goto: (x: number, y: number) => unknown; renderer: { worldToScreen: (x: number, y: number) => { x: number; y: number } } } }).__lions;
    if (l === undefined) return null;
    const mine = l.units();
    const ids = new Set(mine.map((u) => u.id));
    const enemy = [...l.units(0), ...l.units(1)].filter((u) => !ids.has(u.id));
    if (mine.length === 0 || enemy.length === 0) return null;
    const c = (us: U[]): { x: number; y: number } => ({ x: us.reduce((a, u) => a + u.x, 0) / us.length, y: us.reduce((a, u) => a + u.y, 0) / us.length });
    const m = c(mine);
    const e = c(enemy);
    l.goto(m.x, m.y);
    l.sel(mine.map((u) => u.id));
    const near = enemy.map((u) => ({ u, d: Math.hypot(u.x - m.x, u.y - m.y) })).sort((a, b) => a.d - b.d)[0];
    const dist = Math.hypot(e.x - m.x, e.y - m.y) || 1;
    const step = Math.min(dist, 8);
    const target = near !== undefined && near.d < 10 ? { x: near.u.x + 0.5, y: near.u.y + 0.5 } : { x: m.x + ((e.x - m.x) / dist) * step, y: m.y + ((e.y - m.y) / dist) * step };
    return l.renderer.worldToScreen(target.x, target.y);
  }).catch(() => null);
  if (at === null) return false;
  await page.mouse.click(at.x, at.y, { button: 'right' }).catch(() => {});
  return true;
}

async function runCell(browser: Browser, origin: string, relay: LocalRelay, proxy: FaultProxy, cell: Cell, build: string, minutes: number): Promise<CellResult> {
  const result: CellResult = { cell, code: '', skipped: null, playedMs: 0, endedBy: '', ledger: null, frames: null, bootMs: null, visibility: null, tickCostMs: null, consoleErrors: [], load: { start: loadavg()[0] ?? 0, end: 0 } };
  const room = await openRoom(relay, build);
  result.code = room.code;
  const c0 = room.players[0].client;
  const c1 = room.players[1].client;
  if (c0 === null || c1 === null) throw new Error('no in-process client');
  const t0 = Date.now();
  while (c0.tick() < 20 && Date.now() - t0 < 60_000) await sleep(20);
  await room.players[1].release?.();
  // A context a cell: the preset is written through the settings module's own init script, and read once, at boot.
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(musicOffInitScript({}, cell.preset === null ? {} : { quality: cell.preset }));
  const page = await ctx.newPage();
  const ledger = newLedger();
  let sampler: ReturnType<typeof setInterval> | null = null;
  try {
    page.on('console', (m) => { if (m.type() === 'error' && result.consoleErrors.length < 8) result.consoleErrors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => { if (result.consoleErrors.length < 8) result.consoleErrors.push(`pageerror: ${e.message.slice(0, 300)}`); });
    await page.addInitScript(`try { sessionStorage.setItem(${JSON.stringify(`lions.versus.seat.${room.code}`)}, ${JSON.stringify(JSON.stringify({ ticket: room.tickets[1], seat: 1 }))}); } catch (e) {}`);
    const cdp = await ctx.newCDPSession(page);
    const nav = Date.now();
    await page.goto(`${origin}/free-play/${MAP}?net=${room.code}&seat=1${cell.catchupMs === null ? '' : `&catchup=${cell.catchupMs}`}`, { waitUntil: 'commit' });
    let live = false;
    while (!live && Date.now() - nav < LIVE_TIMEOUT_MS) {
      live = await page.evaluate(() => {
        const n = (window as unknown as { __lions?: { net?: () => { status?: { kind?: string } } | null } }).__lions?.net?.();
        return n?.status?.kind === 'live';
      }).catch(() => false);
      if (!live) await sleep(100);
    }
    if (!live) { result.skipped = `the browser was not live ${LIVE_TIMEOUT_MS / 1000} s after navigation`; return result; }
    result.bootMs = Date.now() - nav;
    // Throttled from live on: a real seat boots in the lobby, where no forfeit clock runs, and this one boots mid-match
    // with seat 1 gone, so a throttled boot past FORFEIT_MS would end the cell before it measured anything.
    if (cell.throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cell.throttle });
    await page.evaluate(RECORDER);
    const liveAt = Date.now();
    let last = liveAt;
    sampler = setInterval(() => { const now = Date.now(); chargeStall(ledger, now, now - last, relay.roomStateOf(room.code) as never); last = now; }, 50);
    let hitched = cell.hitchMs === 0;
    let dropped = cell.outageMs === 0;
    let nextOrder = liveAt;
    let nextLook = liveAt;
    for (;;) {
      const now = Date.now();
      if (now >= nextLook) {
        nextLook = now + 2000;
        const v = await page.evaluate(() => ({ state: document.visibilityState, at: (window as unknown as { __stallHiddenAt?: number | null }).__stallHiddenAt ?? null })).catch(() => null);
        const why = v === null ? null : visibilityRefusal(v.state, v.at);
        if (why !== null) { result.skipped = `${why}: stopped, the cell does not count`; result.endedBy = 'not visible'; break; }
      }
      const st = relay.roomStateOf(room.code);
      if (st === null || st.status === 'ended') { result.endedBy = st?.endedReason ?? 'gone'; break; }
      if (now - liveAt >= minutes * 60_000) { result.endedBy = `${minutes} min`; break; }
      if (!hitched && now - liveAt >= 120_000) { hitched = true; await page.evaluate((ms) => { const e = performance.now() + ms; while (performance.now() < e) { /* the hitch */ } }, cell.hitchMs).catch(() => {}); }
      if (!dropped && now - liveAt >= 180_000) { dropped = true; proxy.outage(cell.outageMs); }
      if (now >= nextOrder) { nextOrder = now + ORDER_EVERY_MS; await orderRound(page); }
      await sleep(250);
    }
    result.playedMs = Date.now() - liveAt;
    const tail = await page.evaluate(() => ({
      frames: (window as unknown as { __stallFrames?: number[] }).__stallFrames ?? [],
      visibility: document.visibilityState,
    })).catch(() => null);
    if (tail !== null) { result.frames = frameSummary(tail.frames); result.visibility = tail.visibility; }
    if (cell.throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
  } finally {
    if (sampler !== null) clearInterval(sampler);
    result.ledger = ledger;
    result.load.end = loadavg()[0] ?? 0;
    await page.close().catch(() => {});
    await ctx.close().catch(() => {});
    for (const p of room.players) await p.stop().catch(() => {});
  }
  return result;
}

/** One page boot of the sandbox alone, before the first cell: warms Vite's transform and the browser's cache, so a cold
 *  transform cannot eat the room's 60 s forfeit clock while a cell's seat is gone. */
async function warmUp(browser: Browser, origin: string): Promise<void> {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await ctx.addInitScript(musicOffInitScript());
  const page = await ctx.newPage();
  try {
    const t0 = Date.now();
    await page.goto(`${origin}/free-play/${MAP}`, { waitUntil: 'commit' });
    for (;;) {
      if (await page.evaluate(() => (window as unknown as { __lions?: unknown }).__lions !== undefined).catch(() => false)) break;
      if (Date.now() - t0 > 3 * 60_000) throw new Error('the warm-up boot did not define __lions in 180 s');
      await sleep(250);
    }
    log(`warm-up boot: ${Date.now() - t0} ms`);
  } finally {
    await ctx.close().catch(() => {});
  }
}

const s1 = (ms: number): string => (ms / 1000).toFixed(1);
export function formatRow(r: CellResult): string {
  const c = r.cell;
  const head = `cell ${c.id}: ${c.throttle}x, ${c.preset ?? 'default preset'}, ${c.net === 'clean' ? 'clean' : `${c.net} network`}${c.hitchMs > 0 ? ' + hitch' : ''}${c.catchupMs === null ? '' : `, catchup ${c.catchupMs} ms`}`;
  if (r.skipped !== null || r.ledger === null) return `${head}: NOT MEASURED -- ${r.skipped ?? 'no ledger'}`;
  const b = r.ledger.bySeat[1];
  return [
    `${head} (room ${r.code}, ${s1(r.playedMs)} s played, ended by ${r.endedBy})`,
    `  browser seat charged ${s1(b.behind + b.gone)} s (behind ${s1(b.behind)}, gone ${s1(b.gone)}), longest ${s1(r.ledger.longest[1])} s; Node seat ${s1(r.ledger.bySeat[0].behind + r.ledger.bySeat[0].gone)} s; paused ${s1(r.ledger.pausedMs)} s`,
    `  frames ${r.frames === null ? 'not read' : `p50 ${r.frames.p50.toFixed(1)} p95 ${r.frames.p95.toFixed(1)} max ${r.frames.max.toFixed(0)} ms, ${r.frames.over250} over 250 ms`}; boot ${r.bootMs === null ? '?' : s1(r.bootMs)} s; ${r.visibility ?? '?'}; load ${r.load.start.toFixed(1)} -> ${r.load.end.toFixed(1)}`,
    ...(r.consoleErrors.length > 0 ? [`  console errors: ${r.consoleErrors.join(' | ')}`] : []),
  ].join('\n');
}

export async function run(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  if ('error' in args) { process.stderr.write(`${args.error}\n`); return 2; }
  const port = await claimPort(TAG, 'STALL_SEAT_PORT', 5268);
  const build = buildId();
  const origin = `http://localhost:${port}`;
  const results: CellResult[] = [];
  let browser: Browser | null = null;
  let dev: Awaited<ReturnType<typeof ensureDevServer>> = null;
  let relay: LocalRelay | null = null;
  let proxy: FaultProxy | null = null;
  let code = 0;
  const machine = `${osType()} ${osRelease()}, ${cpus()[0]?.model ?? '?'} x${cpus().length}, ${Math.round(totalmem() / 2 ** 30)} GiB`;
  const cleanup = async (): Promise<void> => {
    await browser?.close().catch(() => {});
    stopDevServer(dev, TAG);
    dev = null;
    await proxy?.close().catch(() => {});
    await relay?.close({ now: true }).catch(() => {});
  };
  const onSignal = (): void => { void cleanup().finally(() => process.exit(130)); };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  let gpu: string;
  try {
    browser = await chromium.launch({ headless: true, args: gpuLaunchArgs('metal') });
    gpu = await readUnmaskedRenderer(browser);
    log(`GPU: ${gpu}; machine: ${machine}`);
    if (!isMetalRenderer(gpu)) throw new Error(`the unmasked renderer is "${gpu}", not Metal`);
    // One relay, one fault proxy and one dev server for the whole run: the dev server's /api target is read once, at
    // start, so it points at the proxy, whose faults change per cell. Each cell is its own room.
    relay = await startLocalRelay({ tickMs: 50, seedFor: () => SEED, extraOrigins: [origin, `http://127.0.0.1:${port}`], log: () => {} });
    proxy = await startFaultProxy(relay.url, null, SEED);
    process.env.LIONS_API_TARGET = proxy.url;
    dev = await ensureDevServer(port, REPO, TAG);
    if (dev === null) throw new Error('a dev server this run did not start is answering on the port; its /api proxy would point at the wrong relay');
    await warmUp(browser, origin);
    const conditions = `Chromium headless (Playwright), ANGLE/Metal, 1366x768 DPR 1, dev server of ${build}, 50 ms room tick, ${machine}`;
    const outFile = resolve(args.out ?? join(tmpdir(), 'lions-stall-seat', `stall-seat-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
    mkdirSync(dirname(outFile), { recursive: true });
    // Written after every cell, so a run cut short keeps what it measured.
    const write = (): void => { writeFileSync(outFile, `${JSON.stringify({ gpu, conditions, build, args: { minutes: args.minutes }, networks: NETWORKS, results }, null, 2)}\n`); };
    for (const cell of args.cells) {
      proxy.setFaults(cell.faults, SEED + cell.id);
      log(`cell ${cell.id}: load ${(loadavg()[0] ?? 0).toFixed(1)}`);
      const r = await runCell(browser, origin, relay, proxy, cell, build, args.minutes).catch((e: unknown): CellResult => ({ cell, code: '', skipped: messageOf(e), playedMs: 0, endedBy: '', ledger: null, frames: null, bootMs: null, visibility: null, tickCostMs: null, consoleErrors: [], load: { start: 0, end: 0 } }));
      results.push(r);
      process.stdout.write(`${formatRow(r)}\n`);
      write();
      log(`wrote ${outFile} (${results.length} of ${args.cells.length} cells)`);
    }
    process.stdout.write(`GPU: ${gpu}\n${conditions}\n`);
    if (results.some((r) => r.skipped !== null)) code = 1;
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
