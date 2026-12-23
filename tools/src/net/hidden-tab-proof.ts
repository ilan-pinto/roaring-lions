/**
 * `pnpm net:hidden-tab` (GH-2958): does a room seat keep up while its tab is hidden?
 *
 *   pnpm net:hidden-tab -- [--engines=chromium,firefox,webkit] [--hidden-min=7] [--port=5253]
 *                          [--app-repo=<checkout>] [--headed] [--out=<file.json>]
 *
 * NEVER RUNS IN CI, and no test starts it: one engine at a time, about ten minutes an engine. The pure parts
 * (the argument parser, the ack-gap and stall arithmetic, the verdict) are what `hidden-tab-proof.test.ts` covers.
 *
 * Per engine, in order:
 *  1. A KDF v Sarim `tel_marum` room on a local relay (real Worker routes, real `MatchRoom`, 50 ms tick) with two
 *     PASSIVE Node seats (nobody attacks, so the match lasts the window). At 200 ticks seat 1's Node client detaches
 *     and the browser takes the seat over (a rejoin, as `net:rejoin-measure` does), music off.
 *  2. An init script in the page logs, on the page's own clock: every `ack` the page sends (by wrapping
 *     `WebSocket.prototype.send`), every `visibilitychange`, and a counter on its own `requestAnimationFrame` chain.
 *  3. 30 s visible, the baseline. Then the tab is hidden, by the first strategy the PAGE confirms: it must report
 *     `document.visibilityState === 'hidden'` AND its rAF counter must not move for 5 s. Headless pages often stay
 *     visible, so an engine no strategy hides is NOT MEASURED (exit 1), never a silent pass.
 *  4. `--hidden-min` minutes hidden (default 7: Chrome's intensive throttling starts at 5). Seat 0's status is
 *     sampled every 50 ms in Node: the time it spends behind-stalled ON SEAT 1 is the honest stalled time the
 *     60 s rule would count.
 *  5. The tab is shown again: the page must be live within 2 frames of seat 0 at once, so nothing is left to replay.
 *
 * `--app-repo` serves another checkout's app (a dev checkout without the fix): the control, which must show the
 * long ack gaps the fix removes, or this instrument cannot tell the two apart. The rooms are labelled with THAT
 * checkout's build, or its page is refused with `build_mismatch` and never joins.
 *
 * Each engine's row has one outcome, and only two are measurements:
 *   KEEPS UP (exit 0)    live, hidden by a named strategy, no ack gap over 2 s, no stalled time
 *   FAILS (exit 1)       live, hidden by a named strategy, and real ack gaps or stalled time
 *   NOT HIDDEN (exit 3)  live, but no strategy hid it (or it was seen visible inside the window)
 *   NEVER LIVE (exit 4)  the page never reached the live edge of its room
 *   ERROR (exit 5)       the run could not measure (no client, a throw, no rows)
 * The worst row decides the exit. A control is expected to exit 1, and only a real FAILS gives 1.
 * Chromium is started by this tool and attached over CDP with no Playwright defaults (`launchChromium`): Playwright's
 * own launch emulates focus on every page (so it always reports visible) and passes `THROTTLE_OFF_FLAGS`. Headless
 * works that way; `--headed` is not needed. Firefox and WebKit go through Playwright's launch, and nothing hides them
 * yet: they read NOT HIDDEN (RL Old Mac, 22 Dec).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type BrowserContext, type BrowserType, type Page } from 'playwright';
import { ensureDevServer, stopDevServer } from '../golden-diff/browser';
import { claimPort } from '../ui-review/port';
import { gpuLaunchArgs } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { startLocalRelay, type LocalRelay } from './local-relay';
import { buildId } from './build-id';
import { inProcess, passive, type RunningPlayer } from './players';
import { isMain } from '../../is-main.mjs';

const TAG = 'hidden-tab';
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const MAP = 'tel_marum';
const SEED = 1;
/** The room's behind-stall threshold, ticks (`STALL_BEHIND_TICKS`, room-core.ts): 2 s at the room's tick. */
export const STALL_BEHIND_MS = 2000;
const HANDOVER_TICKS = 200;
const VISIBLE_MS = 30_000;
const HIDE_CONFIRM_MS = 5000;
const LIVE_TIMEOUT_MS = 120_000;
/** At the return the page may be this many ticks behind seat 0 and no more: the room's 2-frame buffer plus the
 *  frames that land in the 200 ms before it is read. A seat that sat out the hidden spell is thousands behind. */
export const RETURN_BEHIND_TICKS = 10;

export const ENGINES = ['chromium', 'firefox', 'webkit'] as const;
export type Engine = (typeof ENGINES)[number];
const USAGE = 'usage: pnpm net:hidden-tab -- [--engines=chromium,firefox,webkit] [--hidden-min=7] [--port=5253] [--app-repo=<checkout>] [--headed] [--out=<file.json>]';

export interface ProofArgs {
  engines: Engine[];
  hiddenMs: number;
  appRepo: string | null;
  headed: boolean;
  out: string | null;
}

/** The command line, or what is wrong with it. `--port=` is read by `claimPort`, not here. */
export function parseArgs(argv: readonly string[]): ProofArgs | { error: string } {
  const a: ProofArgs = { engines: [...ENGINES], hiddenMs: 7 * 60_000, appRepo: null, headed: false, out: null };
  for (const arg of argv) {
    if (arg === '--') continue;
    if (arg === '--headed') { a.headed = true; continue; }
    const eq = arg.indexOf('=');
    const name = eq < 0 ? arg : arg.slice(0, eq);
    const value = eq < 0 ? undefined : arg.slice(eq + 1);
    if (name === '--port') { if (value === undefined) return { error: `--port needs a value\n${USAGE}` }; continue; }
    if (!['--engines', '--hidden-min', '--app-repo', '--out'].includes(name)) return { error: `unknown option ${name}\n${USAGE}` };
    if (value === undefined || value === '') return { error: `${name} needs a value: write ${name}=<value>` };
    if (name === '--engines') {
      const parts = value.split(',');
      for (const p of parts) if (!(ENGINES as readonly string[]).includes(p)) return { error: `unknown engine "${p}": ${ENGINES.join(', ')}` };
      if (new Set(parts).size !== parts.length) return { error: '--engines entries must be distinct' };
      a.engines = parts as Engine[];
    } else if (name === '--hidden-min') {
      if (!/^\d+(\.\d+)?$/.test(value) || Number(value) < 1 || Number(value) > 20) return { error: '--hidden-min is 1-20 minutes' };
      a.hiddenMs = Math.round(Number(value) * 60_000);
    } else if (name === '--app-repo') {
      a.appRepo = resolve(value);
    } else {
      a.out = value;
    }
  }
  return a;
}

export interface GapSummary {
  /** Acks sent inside the window. */
  acks: number;
  /** The longest stretch with no ack, ms, counting the window's own edges (a window with no ack is one gap its length). */
  longestMs: number;
  /** Gaps longer than the room's 2 s behind threshold: each one a stall the room raised. */
  overStall: number;
}

/** The ack gaps inside [from, to] from the page's ack times (ascending, ms on one clock). */
export function ackGaps(times: readonly number[], from: number, to: number): GapSummary {
  let prev = from;
  let longest = 0;
  let over = 0;
  let acks = 0;
  for (const t of times) {
    if (t < from || t > to) continue;
    acks++;
    const g = t - prev;
    if (g > longest) longest = g;
    if (g > STALL_BEHIND_MS) over++;
    prev = t;
  }
  const tail = to - prev;
  if (tail > longest) longest = tail;
  if (tail > STALL_BEHIND_MS) over++;
  return { acks, longestMs: longest, overStall: over };
}

/** One sample of seat 0's view: when, and whether the room said it is stalled behind on seat 1. */
export interface StallSample { t: number; behindOnSeat1: boolean }

/** Total ms seat 0 saw the room behind-stalled on seat 1 inside [from, to], each sample holding until the next. */
export function stalledMs(samples: readonly StallSample[], from: number, to: number): number {
  let total = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!s.behindOnSeat1) continue;
    const start = Math.max(s.t, from);
    const end = Math.min(i + 1 < samples.length ? samples[i + 1].t : to, to);
    if (end > start) total += end - start;
  }
  return total;
}

export interface EngineRow {
  engine: Engine;
  /** The strategy that hid the page, or null: none did, and the row is not measured. */
  hiddenBy: string | null;
  hideTries: { strategy: string; visibility: string; rafMoved: number }[];
  visible: GapSummary | null;
  hidden: GapSummary | null;
  /** rAF callbacks the page saw while it was hidden. */
  rafWhileHidden: number | null;
  stalledHiddenMs: number | null;
  /** At the return: seat 0's tick, the page's, and the page's status. */
  atReturn: { seat0: number; page: number | null; status: unknown } | null;
  heapMiB: { before: number | null; after: number | null } | null;
  consoleErrors: string[];
  /** The page reached the live edge of the room after the takeover. */
  live: boolean;
  /** Why the page never went live (null: it did, or the run stopped before it was asked). */
  notLive: string | null;
  /** Why the page does not count as hidden (null: it was hidden throughout, or never asked). */
  notHidden: string | null;
  /** The run could not measure for a reason of its own (no client, a throw). */
  error: string | null;
}

/** What one engine's row shows. Only `fails` and `keeps-up` are measurements; each other outcome says the
 *  instrument did not get as far as one, so a control that never joined its room is never read as a failing seat. */
export type Outcome = 'keeps-up' | 'fails' | 'never-live' | 'not-hidden' | 'error';

/** The exit code for each outcome: 0 only when every row keeps up. The worst row decides. */
export const EXIT: Record<Outcome, number> = { 'keeps-up': 0, fails: 1, 'not-hidden': 3, 'never-live': 4, error: 5 };
const RANK: Outcome[] = ['error', 'never-live', 'not-hidden', 'fails', 'keeps-up'];

export function outcome(r: EngineRow): Outcome {
  if (r.error !== null) return 'error';
  if (!r.live) return 'never-live';
  if (r.hiddenBy === null || r.notHidden !== null) return 'not-hidden';
  if (r.hidden === null) return 'error';
  return failures(r).length > 0 ? 'fails' : 'keeps-up';
}

/** The run's exit code: the worst outcome among its rows (no rows at all is an error). */
export function exitCode(rows: readonly EngineRow[]): number {
  const seen = new Set(rows.map(outcome));
  for (const o of RANK) if (seen.has(o)) return EXIT[o];
  return EXIT.error;   // no rows: nothing was measured
}

/** Why a MEASURED row (live, hidden by a named strategy) does not show a seat that keeps up while hidden; empty
 *  when it does. Read only through `outcome`, which first rules out a row that never measured anything. */
export function failures(r: EngineRow): string[] {
  const out: string[] = [];
  if (r.hidden === null || r.hidden.acks === 0) out.push('no ack was sent while hidden');
  else if (r.hidden.overStall > 0) out.push(`${r.hidden.overStall} ack gap(s) over ${STALL_BEHIND_MS} ms while hidden (longest ${Math.round(r.hidden.longestMs)} ms)`);
  if (r.stalledHiddenMs !== null && r.stalledHiddenMs > 0) out.push(`seat 0 saw ${Math.round(r.stalledHiddenMs)} ms behind-stalled on seat 1 while hidden`);
  if (r.atReturn !== null && (r.atReturn.page === null || r.atReturn.seat0 - r.atReturn.page > RETURN_BEHIND_TICKS)) out.push(`at the return the page was at tick ${String(r.atReturn.page)}, seat 0 at ${r.atReturn.seat0}`);
  return out;
}

const log = (s: string): void => { process.stderr.write(`[${TAG}] ${s}\n`); };
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The page's instrument: acks sent, visibility changes and its own rAF count, on `performance.timeOrigin + now()`. */
const PROOF_INIT = `(() => {
  const now = () => performance.timeOrigin + performance.now();
  const p = { acks: [], vis: [[now(), document.visibilityState]], raf: 0 };
  window.__proof = p;
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) {
    if (typeof d === 'string' && d.startsWith('{"t":"ack"')) { p.acks.push(now()); if (p.acks.length > 20000) p.acks.splice(0, 10000); }
    return send.call(this, d);
  };
  document.addEventListener('visibilitychange', () => { p.vis.push([now(), document.visibilityState]); });
  const tick = () => { p.raf++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
})();`;

interface ProofRead { acks: number[]; vis: [number, string][]; raf: number; state: string; heap: number | null; net: { status?: unknown; tickCount?: number } | null }

async function readProof(page: Page): Promise<ProofRead | null> {
  try {
    return await page.evaluate(() => {
      const w = window as unknown as { __proof: { acks: number[]; vis: [number, string][]; raf: number }; __lions?: { net?: () => { status?: unknown; tickCount?: number } | null }; performance: Performance & { memory?: { usedJSHeapSize: number } } };
      const net = ((): { status?: unknown; tickCount?: number } | null => { try { return w.__lions?.net?.() ?? null; } catch { return null; } })();
      const mem = w.performance.memory;
      return { acks: w.__proof.acks.slice(), vis: w.__proof.vis.slice(), raf: w.__proof.raf, state: document.visibilityState, heap: mem ? mem.usedJSHeapSize / 1048576 : null, net: net === null ? null : { status: net.status, tickCount: net.tickCount } };
    });
  } catch {
    return null;
  }
}

interface Hider { name: string; hide(): Promise<void>; show(): Promise<void> }

/** The ways to hide the seat's page, most faithful first. Each is confirmed by the page itself before it counts. */
function hiders(ctx: BrowserContext, page: Page): Hider[] {
  // A second tab brought to the front: a real tab switch, which every engine reports as hidden once nothing else keeps
  // the page visible (Chromium: Playwright's focus emulation, which `launchChromium` keeps off). RL Old Mac's check, 5 s
  // each: visible 301 rAF and 100 ticks of a 50 ms timer; hidden 0 and 5; visible again 300 and 100.
  let cover: Page | null = null;
  return [{
    name: 'second-tab',
    async hide() { cover = await ctx.newPage(); await cover.goto('about:blank'); await cover.bringToFront(); },
    async show() { await page.bringToFront(); await cover?.close().catch(() => {}); cover = null; },
  }];
}

/** Playwright's own Chromium launch passes these, and each one keeps a hidden or occluded page running as if it were in
 *  front: the control could then show no gap even in a hidden tab. `launchChromium` passes none of them. */
export const THROTTLE_OFF_FLAGS: readonly string[] = [
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
];

/** Playwright's own Chromium launch passes these too, and they are needed: without them a Chromium that Playwright did
 *  not start asks macOS for the login keychain, and every http page waits on it (RL Old Mac: `page.goto` timed out after
 *  30 s on 0fc62db07, while about:blank loaded). `launchChromium` passes both. */
export const NO_KEYCHAIN_FLAGS: readonly string[] = ['--use-mock-keychain', '--password-store=basic'];

/** The command line `launchChromium` starts Chromium with: new headless (unless headed), the DevTools port, a fresh
 *  profile, `NO_KEYCHAIN_FLAGS`, the GPU args, a 1280x720 window, and none of `THROTTLE_OFF_FLAGS`. */
export function chromiumArgs(o: { headed: boolean; userDataDir: string; gpu: readonly string[] }): string[] {
  const args = [
    ...(o.headed ? [] : ['--headless=new']),
    '--remote-debugging-port=0',
    `--user-data-dir=${o.userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    ...NO_KEYCHAIN_FLAGS,
    '--window-size=1280,720',
    ...o.gpu,
    'about:blank',
  ];
  const bad = args.filter((a) => THROTTLE_OFF_FLAGS.includes(a));
  if (bad.length > 0) throw new Error(`chromiumArgs would keep a hidden page running: ${bad.join(' ')}`);
  return args;
}

/** The least a page needs from the context for `preflightHttp`. */
export interface PreflightCtx { newPage(): Promise<{ goto(url: string, o: { waitUntil: 'domcontentloaded'; timeout: number }): Promise<{ ok(): boolean; status(): number } | null>; close(): Promise<void> }> }

/** Before anything is measured, one real http page of the served app must load in `timeoutMs`: a blank page proves
 *  nothing (about:blank loaded where every http page hung on the keychain). Throws, naming the URL, so the engine reads
 *  ERROR with the cause instead of timing out inside the measurement. */
export async function preflightHttp(ctx: PreflightCtx, origin: string, timeoutMs = 20_000): Promise<void> {
  const url = `${origin}/`;
  const page = await ctx.newPage();
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs }).catch((e: unknown) => {
      throw new Error(`self-check: ${url} did not load in ${timeoutMs / 1000} s (a keychain prompt? see NO_KEYCHAIN_FLAGS): ${messageOf(e)}`);
    });
    if (res === null || !res.ok()) throw new Error(`self-check: ${url} answered ${res === null ? 'nothing' : String(res.status())}`);
  } finally {
    await page.close().catch(() => {});
  }
}

/** The DevTools websocket URL from Chromium's stderr, or null until it has printed one. */
export function devtoolsUrl(stderr: string): string | null {
  const m = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
  return m === null ? null : m[1];
}

interface Engaged { browser: Browser; ctx: BrowserContext; stop(): Promise<void> }

/** Chromium started by this tool, not by Playwright (whose launch turns focus emulation on for every page and passes
 *  `THROTTLE_OFF_FLAGS`), attached over CDP with `noDefaults` so no override is applied to its default context. The
 *  default context is used as it is: `newContext()` would bring Playwright's overrides back. Stopped by its own pid. */
export async function launchChromium(headed: boolean): Promise<Engaged> {
  const userDataDir = mkdtempSync(join(tmpdir(), 'lions-hidden-tab-chromium-'));
  const proc: ChildProcess = spawn(chromium.executablePath(), chromiumArgs({ headed, userDataDir, gpu: gpuLaunchArgs('metal') }), { stdio: ['ignore', 'ignore', 'pipe'] });
  const stopProc = async (): Promise<void> => {
    if (proc.exitCode === null && proc.signalCode === null && proc.pid !== undefined) {
      const gone = new Promise<void>((r) => { proc.once('exit', () => r()); });
      process.kill(proc.pid, 'SIGTERM');
      const late = setTimeout(() => { if (proc.pid !== undefined && proc.exitCode === null) process.kill(proc.pid, 'SIGKILL'); }, 5000);
      await gone;
      clearTimeout(late);
    }
    rmSync(userDataDir, { recursive: true, force: true });
  };
  try {
    const url = await new Promise<string>((res, rej) => {
      let err = '';
      const t = setTimeout(() => rej(new Error(`Chromium printed no DevTools URL in 30 s: ${err.slice(-300)}`)), 30_000);
      proc.stderr?.on('data', (d: Buffer) => {
        err += d.toString();
        const u = devtoolsUrl(err);
        if (u !== null) { clearTimeout(t); res(u); }
      });
      proc.once('exit', (code) => { clearTimeout(t); rej(new Error(`Chromium exited (${String(code)}) before it listened: ${err.slice(-300)}`)); });
    });
    const browser = await chromium.connectOverCDP(url, { noDefaults: true });
    const ctx = browser.contexts()[0];
    if (ctx === undefined) throw new Error('the attached Chromium has no default context');
    await ctx.addInitScript(musicOffInitScript());
    return { browser, ctx, async stop() { await browser.close().catch(() => {}); await stopProc(); } };
  } catch (e) {
    await stopProc();
    throw e;
  }
}

/** Firefox and WebKit through Playwright's own launch. Nothing hides them yet (RL Old Mac): they read NOT HIDDEN. */
async function launchOther(engine: 'firefox' | 'webkit', headed: boolean): Promise<Engaged> {
  const browser = await TYPES[engine].launch({ headless: !headed });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(musicOffInitScript());
  return { browser, ctx, async stop() { await browser.close().catch(() => {}); } };
}

async function post(relay: LocalRelay, path: string, body: unknown): Promise<Response> {
  return fetch(`${relay.url}${path}`, { method: 'POST', headers: { origin: relay.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

async function openRoom(relay: LocalRelay, build: string): Promise<{ code: string; tickets: [string, string]; players: [RunningPlayer, RunningPlayer] }> {
  const created = await post(relay, '/api/match', { player: randomUUID(), callsign: 'Host', build, map: MAP, mode: 'versus', matchup: 'kdf' });
  if (created.status !== 201) throw new Error(`the room refused to open: HTTP ${created.status} ${await created.text()}`);
  const { code, ticket } = (await created.json()) as { code: string; ticket: string };
  const joined = await post(relay, `/api/match/${code}/join`, { player: randomUUID(), callsign: 'Guest' });
  if (joined.status !== 200) throw new Error(`the room refused the second seat: HTTP ${joined.status}`);
  const j = (await joined.json()) as { seat: unknown; ticket: string };
  if (j.seat !== 1) throw new Error(`the join answered seat ${String(j.seat)}, not 1`);
  const tickets: [string, string] = [ticket, j.ticket];
  const player = inProcess('passive', passive, { log: () => {} });
  const p0 = await player.start({ server: relay.url, origin: relay.origin, code, seat: 0, ticket: tickets[0], build });
  const p1 = await player.start({ server: relay.url, origin: relay.origin, code, seat: 1, ticket: tickets[1], build });
  return { code, tickets, players: [p0, p1] };
}

function emptyRow(engine: Engine, error: string | null): EngineRow {
  return { engine, hiddenBy: null, hideTries: [], visible: null, hidden: null, rafWhileHidden: null, stalledHiddenMs: null, atReturn: null, heapMiB: null, consoleErrors: [], live: false, notLive: null, notHidden: null, error };
}

async function measureEngine(engine: Engine, ctx: BrowserContext, relay: LocalRelay, origin: string, build: string, hiddenMs: number): Promise<EngineRow> {
  const row = emptyRow(engine, null);
  const room = await openRoom(relay, build);
  const c0 = room.players[0].client;
  const c1 = room.players[1].client;
  if (c0 === null || c1 === null) return emptyRow(engine, 'no in-process client');
  const samples: StallSample[] = [];
  const sampler = setInterval(() => {
    const st = c0.transport.status();
    samples.push({ t: Date.now(), behindOnSeat1: st.kind === 'stalled' && st.reason === 'behind' && st.seat === 1 });
  }, 50);
  const page = await ctx.newPage();
  try {
    page.on('console', (m) => { if (m.type() === 'error' && row.consoleErrors.length < 8) row.consoleErrors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => { if (row.consoleErrors.length < 8) row.consoleErrors.push(`pageerror: ${e.message.slice(0, 300)}`); });
    const t0 = Date.now();
    while (c0.tick() < HANDOVER_TICKS) { if (Date.now() - t0 > 60_000) return emptyRow(engine, `seat 0 never reached tick ${HANDOVER_TICKS}`); await sleep(50); }
    c1.transport.detach();
    await page.addInitScript(PROOF_INIT);
    await page.addInitScript(`try { sessionStorage.setItem(${JSON.stringify(`lions.versus.seat.${room.code}`)}, ${JSON.stringify(JSON.stringify({ ticket: room.tickets[1], seat: 1 }))}); } catch (e) {}`);
    await page.goto(`${origin}/free-play/${MAP}?net=${room.code}&seat=1`, { waitUntil: 'commit' });
    const nav = Date.now();
    for (;;) {
      const r = await readProof(page);
      const st = r?.net?.status as { kind?: string; behind?: number } | undefined;
      if (st?.kind === 'live' && (st.behind ?? Infinity) <= 2 && (r?.net?.tickCount ?? 0) >= HANDOVER_TICKS) break;
      if (Date.now() - nav > LIVE_TIMEOUT_MS) return { ...row, notLive: `the page was not live ${LIVE_TIMEOUT_MS / 1000} s after navigation (last status ${JSON.stringify(st ?? null)}; console ${JSON.stringify(row.consoleErrors)})` };
      await sleep(250);
    }
    row.live = true;
    const visFrom = Date.now();
    await sleep(VISIBLE_MS);
    const visTo = Date.now();
    // Hide, and believe the page only: hidden, and its rAF still.
    let hideAt = 0;
    let rafAtHide = 0;
    let used: Hider | null = null;
    for (const h of hiders(ctx, page)) {
      try { await h.hide(); } catch (e) { row.hideTries.push({ strategy: h.name, visibility: `threw: ${messageOf(e)}`, rafMoved: -1 }); continue; }
      await sleep(1000);
      const a = await readProof(page);
      await sleep(HIDE_CONFIRM_MS);
      const b = await readProof(page);
      const moved = a !== null && b !== null ? b.raf - a.raf : -1;
      row.hideTries.push({ strategy: h.name, visibility: b?.state ?? 'unread', rafMoved: moved });
      if (b?.state === 'hidden' && moved === 0) { used = h; hideAt = Date.now(); rafAtHide = b.raf; row.heapMiB = { before: b.heap, after: null }; break; }
      await h.show().catch(() => {});
    }
    if (used === null) return { ...row, notHidden: `no strategy hid the page: ${JSON.stringify(row.hideTries)}` };
    row.hiddenBy = used.name;
    log(`${engine}: hidden by ${used.name}; holding ${hiddenMs / 60000} min`);
    await sleep(hiddenMs);
    const end = await readProof(page);
    const hideTo = Date.now();
    await used.show();
    await sleep(200);
    const back = await readProof(page);
    const pageClock = (r: ProofRead | null): number[] => r?.acks ?? [];
    row.visible = ackGaps(pageClock(end), visFrom, visTo);
    row.hidden = ackGaps(pageClock(end), hideAt, hideTo);
    row.rafWhileHidden = end === null ? null : end.raf - rafAtHide;
    row.stalledHiddenMs = stalledMs(samples, hideAt, hideTo);
    row.atReturn = { seat0: c0.tick(), page: back?.net?.tickCount ?? null, status: back?.net?.status ?? null };
    if (row.heapMiB !== null) row.heapMiB.after = end?.heap ?? null;
    if (end !== null && end.vis.some(([t, s]) => t > hideAt && t < hideTo && s === 'visible')) row.notHidden = 'the page reported visible inside the hidden window';
    return row;
  } finally {
    clearInterval(sampler);
    await page.close().catch(() => {});
    for (const p of room.players) p.client?.transport.detach();
  }
}

const TYPES: Record<Engine, BrowserType> = { chromium, firefox, webkit };

export function formatRows(rows: readonly EngineRow[], conditions: string): string {
  const ms = (n: number | null | undefined): string => (n === null || n === undefined ? '?' : `${Math.round(n)} ms`);
  const lines = [conditions, ''];
  for (const r of rows) {
    const o = outcome(r);
    const why = o === 'fails' ? failures(r).join('; ') : o === 'never-live' ? r.notLive ?? 'the page never went live' : o === 'not-hidden' ? r.notHidden ?? 'no strategy hid the page' : o === 'error' ? r.error ?? 'nothing was measured' : '';
    lines.push(`${r.engine}: ${o.toUpperCase().replace('-', ' ')}${why === '' ? '' : ` -- ${why}`}`);
    lines.push(`  hidden by ${r.hiddenBy ?? 'nothing'}; tries ${JSON.stringify(r.hideTries)}`);
    if (r.visible !== null) lines.push(`  visible 30 s: ${r.visible.acks} acks, longest gap ${ms(r.visible.longestMs)}, over 2 s ${r.visible.overStall}`);
    if (r.hidden !== null) lines.push(`  hidden: ${r.hidden.acks} acks, longest gap ${ms(r.hidden.longestMs)}, over 2 s ${r.hidden.overStall}; rAF callbacks while hidden ${String(r.rafWhileHidden)}`);
    if (r.stalledHiddenMs !== null) lines.push(`  seat 0 saw the room behind-stalled on seat 1 for ${ms(r.stalledHiddenMs)} while hidden`);
    if (r.atReturn !== null) lines.push(`  at the return: seat 0 tick ${r.atReturn.seat0}, page tick ${String(r.atReturn.page)}, status ${JSON.stringify(r.atReturn.status)}`);
    if (r.heapMiB !== null) lines.push(`  JS heap MiB (Chromium only): ${String(r.heapMiB.before?.toFixed(1))} -> ${String(r.heapMiB.after?.toFixed(1))}`);
    if (r.consoleErrors.length > 0) lines.push(`  console errors: ${JSON.stringify(r.consoleErrors)}`);
  }
  return lines.join('\n');
}

export async function run(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  if ('error' in args) { process.stderr.write(`${args.error}\n`); return 2; }
  const port = await claimPort(TAG, 'HIDDEN_TAB_PORT', 5253);
  const origin = `http://localhost:${port}`;
  // The room is labelled with the SERVED app's build (its version and commit), or a control served from another
  // checkout is refused with build_mismatch and never joins (RL Old Mac's first run).
  const build = buildId(process.env, args.appRepo ?? REPO);
  const rows: EngineRow[] = [];
  let engaged: Engaged | null = null;
  let relay: LocalRelay | null = null;
  let dev: Awaited<ReturnType<typeof ensureDevServer>> = null;
  const cleanup = async (): Promise<void> => {
    await engaged?.stop().catch(() => {});
    engaged = null;
    stopDevServer(dev, TAG);
    dev = null;
    await relay?.close().catch(() => {});
  };
  const onSignal = (): void => { void cleanup().finally(() => process.exit(130)); };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  let code: number;
  try {
    relay = await startLocalRelay({ tickMs: 50, seedFor: () => SEED, extraOrigins: [origin, `http://127.0.0.1:${port}`], log: () => {} });
    process.env.LIONS_API_TARGET = relay.url;
    dev = await ensureDevServer(port, args.appRepo ?? REPO, TAG);
    for (const engine of args.engines) {
      log(`${engine}: launching (${args.headed ? 'headed' : 'headless'}), load ${loadavg()[0].toFixed(1)}`);
      try {
        engaged = engine === 'chromium' ? await launchChromium(args.headed) : await launchOther(engine, args.headed);
        await preflightHttp(engaged.ctx, origin);
        rows.push(await measureEngine(engine, engaged.ctx, relay, origin, build, args.hiddenMs));
      } catch (e) {
        rows.push(emptyRow(engine, `could not run: ${messageOf(e)}`));
      } finally {
        await engaged?.stop();
        engaged = null;
      }
    }
    const conditions = `${args.headed ? 'headed' : 'headless'} (Chromium: its own process, attached over CDP with no Playwright defaults; Firefox and WebKit: Playwright's launch), app from ${args.appRepo ?? 'this checkout'} (${build}), 50 ms room tick, hidden ${args.hiddenMs / 60000} min, ${process.platform}/${process.arch}, load at the end ${loadavg()[0].toFixed(1)}`;
    process.stdout.write(`${formatRows(rows, conditions)}\n`);
    const outFile = resolve(args.out ?? join(tmpdir(), 'lions-hidden-tab', `hidden-tab-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, `${JSON.stringify({ conditions, build, args, rows: rows.map((r) => ({ outcome: outcome(r), ...r })) }, null, 2)}\n`);
    log(`wrote ${outFile}`);
    code = exitCode(rows);
  } catch (e) {
    process.stderr.write(`${TAG}: ${messageOf(e)}\n`);
    // A run that threw measured nothing: never the FAILS code, which a control is expected to give.
    code = EXIT.error;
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
