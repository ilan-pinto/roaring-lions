// LIVE frame cadence at a living-unit count, per quality preset (GH-2064, Performance C1). The instrument behind
// docs/PERFORMANCE.md, R2.
//
//   pnpm perf:cadence -- --port=5264 [--units=65,150,300] [--quality=high,medium,low] [--repeat=2] [--frames=900]
//                        [--map=beit_sahwan_outskirts] [--cap=512] [--floor] [--throttle=4,20] [--busy=20] [--gpuload=400] [--throttle-units=65]
//                        [--throttle-quality=low]
//                        [--out=<file.json>]
//
// What it measures. The interval between two PRESENTED frames of `main.ts`'s own loop: the rAF timestamps of a recorder
// that registers its callback every frame beside the app's (all rAF callbacks of one frame share one timestamp). It
// never calls `renderer.frame()` and never reads pixels: the sim ticks at 20 Hz inside the loop, the HUD, audio and
// hover run, and the frame presents when the compositor takes it. R1 (`backend-curve-gate.ts`) times `frame()` alone
// ("submit") and `frame()` plus a 1x1 readPixels ("synced"): neither is this. The recorder is `low-end.ts`'s, copied
// rather than imported because that module runs its own `main()` when loaded.
//
// The world. `?sandbox=<map>&cap=<n>` (the real app, Free play; `&cap` is the sandbox-only capacity flag this
// instrument needs, because the default 256 lifetime spawns cannot hold 300 living units). The sandbox's own force
// (15 a side on beit_sahwan_outskirts) is topped up to the asked count through the sim's PUBLIC `spawn`, side by side:
// each new unit copies the type of one of its side's starting units in turn, on the nearest open tile (the vehicle
// mask, so a tank never lands in a boulder field) that is nearer its own side's centroid than the other's. The forces
// stand idle where they spawned; the camera sits on the centroid of everything living at the boot zoom (1). The
// living count and the tick are read at the start and end of every window, and the number of living units whose
// position projects inside the canvas is printed: a window where the force left the frame is not the same window.
//
// `--floor`: the same boot with every unit killed through `sim.debugKill` (the probe's documented isolation tool) and
// 4 s for the deaths to play out: the near-empty scene, which states this browser's own rAF floor.
//
// `--throttle=<k>[,<k>...]` and `--busy=<ms>[,...]`: the falsification. One cell (`--throttle-units`,
// `--throttle-quality`, default 65 on low, a cell expected at the floor) is booted unthrottled, then once per
// throttle and once per busy-wait, back to back. A throttle is Chrome's CDP CPU throttle at k x (it slows the renderer
// process's main thread; not the GPU process or the compositor); a busy-wait is a rAF callback beside the app's that
// spins that many ms every frame. Both are switched on AFTER the boot and the top-up, so every twin measures the same
// world. A twin that adds more work than the cell's headroom must read slower, or the instrument cannot fail.
//
// One fresh browser context per cell, because the preset is read once at boot. Repeats are interleaved (every cell of
// repeat 1, then repeat 2), so the machine's drift lands on every arm. Conditions printed with every cell and written
// into the JSON: the unmasked GL renderer (refused unless Metal under --gpu=metal), the drawing buffer read back from
// the canvas, the preset as saved and as the renderer built it (shadow map edge, post passes), the capacity, the
// visibility state (a hidden tab throttles rAF), the load average, the tick rate across the window (a frozen or paused
// loop reads a clean 16.7 ms and would pass vacuously, so a window whose sim ran under 0.9 x real time is flagged).
import os from 'node:os';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ChildProcess } from 'node:child_process';
import { chromium, type Browser, type Page } from 'playwright';
import { ensureDevServer, readUnmaskedRenderer, stopDevServer } from '../golden-diff/browser';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { isMain } from '../../is-main.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
const TAG = 'live-cadence';
const VIEWPORT = { width: 1280, height: 720 } as const;
/** The default device pixel ratio (`--dpr` changes it, for a GPU-plane twin). */
const DPR_DEFAULT = 1;
/** The lead's own dev server. Never measured against, never started on. */
const LEAD_PORT = 5177;

type Quality = 'high' | 'medium' | 'low';

interface Args {
  units: number[];
  qualities: Quality[];
  repeat: number;
  frames: number;
  map: string;
  cap: number;
  floor: boolean;
  throttles: number[];
  busy: number[];
  gpuload: number[];
  throttleUnits: number;
  throttleQuality: Quality;
  out: string | null;
  dpr: number;
}

function parseArgs(argv: readonly string[]): Args {
  const get = (k: string): string | undefined => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const nums = (k: string, d: string): number[] => (get(k) ?? d).split(',').map((s) => {
    const n = Number(s);
    if (!Number.isInteger(n) || n < 0) throw new Error(`--${k}: "${s}" is not a whole number`);
    return n;
  });
  const qualities = (get('quality') ?? 'high,medium,low').split(',') as Quality[];
  for (const q of qualities) if (!['high', 'medium', 'low'].includes(q)) throw new Error(`--quality: unknown preset ${q}`);
  const throttleQuality = (get('throttle-quality') ?? 'low') as Quality;
  if (!['high', 'medium', 'low'].includes(throttleQuality)) throw new Error(`--throttle-quality: unknown preset ${throttleQuality}`);
  return {
    units: nums('units', '65,150,300'),
    qualities,
    repeat: nums('repeat', '2')[0] ?? 2,
    frames: nums('frames', '900')[0] ?? 900,
    map: get('map') ?? 'beit_sahwan_outskirts',
    cap: nums('cap', '512')[0] ?? 512,
    floor: argv.includes('--floor'),
    throttles: (get('throttle') ?? '').split(',').filter(Boolean).map(Number),
    busy: (get('busy') ?? '').split(',').filter(Boolean).map(Number),
    gpuload: (get('gpuload') ?? '').split(',').filter(Boolean).map(Number),
    throttleUnits: nums('throttle-units', '65')[0] ?? 65,
    throttleQuality,
    out: get('out') ?? null,
    dpr: Number(get('dpr') ?? DPR_DEFAULT),
  };
}

/** Installed before any page script: a rAF recorder that is OFF until a window opens, and a long-task observer
 *  (`low-end.ts`'s RECORDER_INIT): per presented frame, its timestamp, the ticks it ran, their time, and the time
 *  `renderer.frame()` took (its CPU share, submission included). */
const RECORDER_INIT = `(() => {
  const R = { on: false, t: [], ticks: [], tickMs: [], draw: [], long: [], fires: 0, curTicks: 0, curTick: 0, curDraw: 0 };
  window.__cadence = R;
  const raf = window.requestAnimationFrame.bind(window);
  const loop = (ts) => { if (R.on) { R.t.push(ts); R.ticks.push(R.curTicks); R.tickMs.push(R.curTick); R.draw.push(R.curDraw); } R.curTicks = 0; R.curTick = 0; R.curDraw = 0; raf(loop); };
  raf(loop);
  try { new PerformanceObserver((l) => { if (R.on) for (const e of l.getEntries()) R.long.push(e.duration); }).observe({ type: 'longtask', buffered: false }); } catch (e) {}
})();`;

/** Wraps `sim.tick` (count, time, and the \`fire\` events it returns) and `renderer.frame` (time, and on request the
 *  draw calls of one whole frame) on the live instances, once: `low-end.ts`'s WRAP. Draw calls are summed by hand
 *  with \`info.autoReset\` off for that one frame, because a frame is several \`render()\` calls. */
const WRAP_TICK = `(() => {
  const L = window.__lions, R = window.__cadence;
  if (R.wrapped) return; R.wrapped = true;
  const tick = L.sim.tick.bind(L.sim);
  L.sim.tick = (...a) => { const t0 = performance.now(); const ev = tick(...a); R.curTick += performance.now() - t0; R.curTicks++;
    if (R.on && ev) for (const e of ev) if (e.kind === 'fire') R.fires++; return ev; };
  const frame = L.renderer.frame.bind(L.renderer);
  const info = L.renderer.renderer && L.renderer.renderer.info;
  L.renderer.frame = (...a) => { const count = R.count && info; if (count) { info.autoReset = false; info.reset(); }
    const t0 = performance.now(); frame(...a); R.curDraw += performance.now() - t0;
    if (count) { R.calls = info.render.calls; R.tris = info.render.triangles; info.autoReset = true; R.count = false; } };
})()`;

/** Tops the world up to `target` living units through `sim.spawn`, both sides in turn; returns what it read back. */
const TOP_UP = (target: number): string => `(() => {
  const L = window.__lions, s = L.sim, st = s.state, F = 65536, W = s.width, H = s.height;
  const mask = s.blockedVehicleMask || s.blocked;
  const living = () => L.units(0).length + L.units(1).length;
  const before = living();
  const side = [L.units(0), L.units(1)];
  const tmpl = side.map((us) => us.map((u) => st.typeIdx[u.id]));
  const cen = side.map((us) => [us.reduce((a, u) => a + u.x, 0) / us.length, us.reduce((a, u) => a + u.y, 0) / us.length]);
  const used = new Uint8Array(W * H);
  for (const us of side) for (const u of us) used[Math.floor(u.y) * W + Math.floor(u.x)] = 1;
  const tiles = [0, 1].map((k) => {
    const out = [];
    for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
      const i = ty * W + tx; if (mask[i] || used[i]) continue;
      const d0 = Math.hypot(tx + 0.5 - cen[k][0], ty + 0.5 - cen[k][1]), d1 = Math.hypot(tx + 0.5 - cen[1 - k][0], ty + 0.5 - cen[1 - k][1]);
      if (d0 < d1) out.push([d0, tx, ty]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  });
  const next = [0, 0], made = [0, 0];
  let k = 0, guard = 0;
  while (living() < ${target} && guard++ < 4096) {
    const t = tiles[k][next[k]++];
    if (!t) { k = 1 - k; if (!tiles[k][next[k]]) break; continue; }
    s.spawn(tmpl[k][made[k] % tmpl[k].length], k, t[1] * F + F / 2, t[2] * F + F / 2);
    made[k]++; k = 1 - k;
  }
  const types = {}; for (const u of [...L.units(0), ...L.units(1)]) types[u.type] = (types[u.type] || 0) + 1;
  return { before, after: living(), made, capacity: s.capacity, lifetime: s.entityCount ?? null, types };
})()`;

/** The second falsification: a rAF callback that spins `ms` of main-thread work every frame, beside the app's loop. */
const BUSY = (ms: number): string => `(() => { const raf = window.requestAnimationFrame.bind(window);
  const spin = () => { const end = performance.now() + ${ms}; while (performance.now() < end) {} raf(spin); }; raf(spin); })()`;

/** The GPU-plane falsification: a second WebGL2 canvas over the viewport (opacity 0.02, so it is composited and its work
 *  must finish before the frame presents) drawing one full-screen triangle a frame whose fragment shader loops `n`
 *  times a pixel. One draw call and no readback: it adds GPU time and almost no main-thread time, which
 *  `renderer.frame()`'s own time (printed beside the cadence) shows. */
const GPU_LOAD = (n: number): string => `(() => {
  const c = document.createElement('canvas'); c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio;
  Object.assign(c.style, { position: 'fixed', left: '0', top: '0', width: '100vw', height: '100vh', opacity: '0.02', pointerEvents: 'none', zIndex: '2147483647' });
  document.body.appendChild(c);
  const gl = c.getContext('webgl2'); if (!gl) throw new Error('no webgl2 for the GPU load');
  const sh = (t, src) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\\nvoid main(){ vec2 v = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(v * 2.0 - 1.0, 0.0, 1.0); }'));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, '#version 300 es\\nprecision highp float; uniform float u; out vec4 o; void main(){ vec2 q = gl_FragCoord.xy * 0.001 + u; float a = 0.0; for (int i = 0; i < ${n}; i++) { a += sin(q.x * float(i) + a) * cos(q.y + a * 0.5); } o = vec4(fract(a), 0.0, 0.0, 1.0); }'));
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const loc = gl.getUniformLocation(p, 'u'); const raf = window.requestAnimationFrame.bind(window); let k = 0;
  const draw = () => { gl.viewport(0, 0, c.width, c.height); gl.useProgram(p); gl.uniform1f(loc, (k++ % 97) * 0.01); gl.drawArrays(gl.TRIANGLES, 0, 3); raf(draw); };
  raf(draw);
})()`;

/** Kills every living unit through the sim's own debug kill: the near-empty floor scene. */
const KILL_ALL = `(() => { const L = window.__lions; const ids = [...L.units(0), ...L.units(1)].map((u) => u.id); for (const id of ids) L.sim.debugKill(id); return ids.length; })()`;

/** The camera on the centroid of everything living, at zoom 1; returns it. With nothing living, the boot camera. */
const FRAME_FORCE = `(() => {
  const L = window.__lions, r = L.renderer, us = [...L.units(0), ...L.units(1)];
  if (us.length) { r.camera.x = us.reduce((a, u) => a + u.x, 0) / us.length + 0.5; r.camera.y = us.reduce((a, u) => a + u.y, 0) / us.length + 0.5; }
  r.camera.zoom = 1;
  return [r.camera.x, r.camera.y, r.camera.zoom];
})()`;

/** Living units, how many project inside the canvas, the tick, and the visibility state. */
const READ_WORLD = `(() => {
  const L = window.__lions, r = L.renderer, us = [...L.units(0), ...L.units(1)];
  let inFrame = 0;
  for (const u of us) { const p = r.worldToScreen(u.x + 0.5, u.y + 0.5); if (p.x >= 0 && p.y >= 0 && p.x <= innerWidth && p.y <= innerHeight) inFrame++; }
  return { living: us.length, inFrame, tick: L.sim.tickCount, vis: document.visibilityState };
})()`;

/** What preset the renderer actually BUILT, beside what the settings say: the sun's shadow map edge and the post passes. */
const READ_PRESET = `(() => {
  let saved = 'none';
  try { const raw = localStorage.getItem('lions.settings'); if (raw) saved = JSON.parse(raw).video.quality; } catch (e) {}
  const R = window.__lions.renderer; let shadow = null; const passes = [];
  try { R.scene.traverse((o) => { if (o.isDirectionalLight && o.castShadow) shadow = o.shadow.mapSize.x; }); } catch (e) {}
  try { const c = R.postChain && R.postChain(); if (c && c.passNames) passes.push(...c.passNames); } catch (e) {}
  const c = R.canvas || document.querySelector('canvas');
  return { saved, shadow, passes, buffer: c ? [c.width, c.height] : null, dpr: devicePixelRatio, capacity: window.__lions.sim.capacity };
})()`;

interface Stats {
  frames: number;
  wallMs: number;
  fps: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  over20: number;
  over25: number;
  over34: number;
  simRate: number;
  longTasks: number;
  longMax: number;
}

/** The p-th percentile of a sorted list: the value at floor(p% of n), clamped (`low-end.ts`'s `pct`). */
export function pct(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] as number;
}

/** The window's statistics from its rAF timestamps and the ticks each frame ran. Pure. */
export function windowStats(t: readonly number[], ticks: readonly number[], long: readonly number[]): Stats {
  const iv: number[] = [];
  for (let i = 1; i < t.length; i++) iv.push((t[i] as number) - (t[i - 1] as number));
  const s = [...iv].sort((a, b) => a - b);
  const wallMs = t.length > 1 ? (t[t.length - 1] as number) - (t[0] as number) : 0;
  const nTicks = ticks.slice(1).reduce((a, b) => a + b, 0);
  const share = (ms: number): number => iv.filter((v) => v > ms).length / Math.max(1, iv.length);
  return {
    frames: iv.length,
    wallMs,
    fps: wallMs > 0 ? (iv.length * 1000) / wallMs : 0,
    p50: pct(s, 50),
    p95: pct(s, 95),
    p99: pct(s, 99),
    max: s[s.length - 1] ?? NaN,
    over20: share(20),
    over25: share(25),
    over34: share(34),
    simRate: wallMs > 0 ? nTicks / (wallMs / 1000) / 20 : 0,
    longTasks: long.length,
    longMax: long.length ? Math.max(...long) : 0,
  };
}

/** Carried beside `process.exitCode`, because the success path's `process.exit` would otherwise overwrite it. */
let runFailed = false;

/** GH-2064 review: the conditions that make a window not a measurement, and so FAIL the run (exit 1, the JSON still
 *  written). A tab that was not `visible` (rAF throttled), a page error, a living count at the window's start that is not the
 *  cell's own (the top-up or the kill fell short), more than max(1, 2%) of it lost by the window's end (the world changed
 *  under the window), and a sim under 0.9x real time. The sim rule spares the load twins: loading the main thread is
 *  their purpose, so a sim that falls behind there is the load showing, not a broken window. Pure. */
export function cellFailures(
  cell: { kind: string; units: number },
  simRate: number,
  start: { living: number; vis: string },
  end: { living: number; vis: string },
  errors: number
): string[] {
  const out: string[] = [];
  if (start.vis !== 'visible' || end.vis !== 'visible') out.push(`HIDDEN ${start.vis}/${end.vis}`);
  if (errors > 0) out.push(`ERRORS ${errors}`);
  if (start.living !== cell.units) out.push(`LIVING ${start.living} at the start, asked ${cell.units}`);
  const lost = start.living - end.living;
  if (lost > Math.max(1, Math.floor(start.living * 0.02))) out.push(`DRIFT ${start.living}->${end.living}`);
  const loadTwin = cell.kind === 'twin-throttled' || cell.kind === 'twin-busy' || cell.kind === 'twin-gpu';
  if (!loadTwin && simRate < 0.9) out.push(`SIM ${simRate.toFixed(2)}x`);
  return out;
}

/** The loop's own work per presented frame: `renderer.frame()`'s time over every frame, and the tick time over the
 *  frames that ran a tick (20 Hz under a 60 Hz loop, so two frames in three run none). Pure. */
export function workStats(draw: readonly number[], tickMs: readonly number[], ticks: readonly number[]): { drawP50: number; drawP95: number; tickP50: number; tickP95: number } {
  const d = [...draw].sort((a, b) => a - b);
  const tk = tickMs.filter((_, i) => (ticks[i] ?? 0) > 0).sort((a, b) => a - b);
  return { drawP50: pct(d, 50), drawP95: pct(d, 95), tickP50: pct(tk, 50), tickP95: pct(tk, 95) };
}

interface Cell {
  units: number;
  quality: Quality;
  repeat: number;
  kind: 'grid' | 'floor' | 'twin-plain' | 'twin-throttled' | 'twin-busy' | 'twin-gpu';
  throttle: number;
  /** ms of busy-wait injected into every frame (a rAF callback beside the app's), 0 for none. */
  busy: number;
  /** fragment-shader iterations a pixel of the GPU-only load (a second canvas), 0 for none. */
  gpuload: number;
}

async function measureCell(browser: Browser, url: string, cell: Cell, frames: number, dpr: number): Promise<Record<string, unknown>> {
  const load = os.loadavg().map((v) => +v.toFixed(2));
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: dpr });
  await context.addInitScript(musicOffInitScript({}, { quality: cell.quality }));
  await context.addInitScript(RECORDER_INIT);
  const page: Page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
    await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined', null, { timeout: 180_000 });
    await page.waitForTimeout(6000);
    await page.evaluate(WRAP_TICK);
    let topUp: unknown = null;
    let killed = 0;
    if (cell.kind === 'floor') {
      killed = (await page.evaluate(KILL_ALL)) as number;
    } else {
      topUp = await page.evaluate(TOP_UP(cell.units));
    }
    const camera = await page.evaluate(FRAME_FORCE);
    await page.waitForTimeout(4000); // new meshes in, deaths played out
    const preset = await page.evaluate(READ_PRESET);
    const cdp = await context.newCDPSession(page);
    if (cell.throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cell.throttle });
    if (cell.busy > 0) await page.evaluate(BUSY(cell.busy));
    if (cell.gpuload > 0) await page.evaluate(GPU_LOAD(cell.gpuload));
    const start = await page.evaluate(READ_WORLD);
    await page.evaluate(() => { const R = (window as unknown as { __cadence: Record<string, unknown> }).__cadence; R.t = []; R.ticks = []; R.tickMs = []; R.draw = []; R.long = []; R.fires = 0; R.count = true; R.on = true; });
    await page.waitForFunction((n) => (window as unknown as { __cadence: { t: number[] } }).__cadence.t.length > n, frames, { timeout: 600_000, polling: 250 });
    const raw = await page.evaluate(() => { const R = (window as unknown as { __cadence: { on: boolean; t: number[]; ticks: number[]; tickMs: number[]; draw: number[]; long: number[]; fires: number; calls?: number; tris?: number } }).__cadence; R.on = false; return { t: R.t, ticks: R.ticks, tickMs: R.tickMs, draw: R.draw, long: R.long, fires: R.fires, calls: R.calls ?? null, tris: R.tris ?? null }; });
    const end = await page.evaluate(READ_WORLD);
    if (cell.throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const stats = windowStats(raw.t.slice(0, frames + 1), raw.ticks.slice(0, frames + 1), raw.long);
    const work = workStats(raw.draw.slice(1, frames + 1), raw.tickMs.slice(1, frames + 1), raw.ticks.slice(1, frames + 1));
    return { ...cell, dpr, load, preset, topUp, killed, camera, start, end, stats, work: { ...work, fires: raw.fires, calls: raw.calls, tris: raw.tris }, errors };
  } finally {
    await context.close();
  }
}

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : 'n/a';
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const gpu = resolveGpuBackend(argv, process.platform);
  const port = await claimPort(TAG, 'PERF_CADENCE_PORT', 5264);
  if (port === LEAD_PORT) throw new Error(`${TAG}: port ${LEAD_PORT} is the lead's dev server; pass --port=<another>`);
  const url = `http://localhost:${port}/?sandbox=${args.map}&cap=${args.cap}`;
  const cells: Cell[] = [];
  for (let repeat = 1; repeat <= args.repeat; repeat++) {
    for (const units of args.units) for (const quality of args.qualities) cells.push({ units, quality, repeat, kind: 'grid', throttle: 1, busy: 0, gpuload: 0 });
    if (args.floor) for (const quality of args.qualities) cells.push({ units: 0, quality, repeat, kind: 'floor', throttle: 1, busy: 0, gpuload: 0 });
    if (args.throttles.length || args.busy.length || args.gpuload.length) {
      cells.push({ units: args.throttleUnits, quality: args.throttleQuality, repeat, kind: 'twin-plain', throttle: 1, busy: 0, gpuload: 0 });
      for (const k of args.throttles) cells.push({ units: args.throttleUnits, quality: args.throttleQuality, repeat, kind: 'twin-throttled', throttle: k, busy: 0, gpuload: 0 });
      for (const ms of args.busy) cells.push({ units: args.throttleUnits, quality: args.throttleQuality, repeat, kind: 'twin-busy', throttle: 1, busy: ms, gpuload: 0 });
      for (const n of args.gpuload) cells.push({ units: args.throttleUnits, quality: args.throttleQuality, repeat, kind: 'twin-gpu', throttle: 1, busy: 0, gpuload: n });
    }
  }
  let server: ChildProcess | null = null;
  const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(gpu) });
  const results: Record<string, unknown>[] = [];
  try {
    server = await ensureDevServer(port, REPO_ROOT, TAG);
    const gl = await readUnmaskedRenderer(browser);
    if (gpu === 'metal' && !/Metal/i.test(gl)) throw new Error(`${TAG}: asked for Metal, the page reads "${gl}"`);
    const head = `[${TAG}] ${gl} | ${VIEWPORT.width}x${VIEWPORT.height} CSS at DPR ${args.dpr} | ${url} | ${args.frames} intervals a window | ${cells.length} cells | node ${process.version}, ${os.cpus().length} cores`;
    console.log(head);
    const failed: string[] = [];
    for (const cell of cells) {
      const r = await measureCell(browser, url, cell, args.frames, args.dpr);
      results.push({ gl, url, ...r });
      const s = r.stats as Stats;
      const w = r.work as ReturnType<typeof workStats> & { fires: number; calls: number | null };
      const p = r.preset as { saved: string; shadow: number | null; passes: string[]; buffer: number[] | null; capacity: number };
      const a = r.start as { living: number; inFrame: number; tick: number; vis: string };
      const b = r.end as { living: number; inFrame: number; tick: number; vis: string };
      const fails = cellFailures(cell, s.simRate, a, b, (r.errors as string[]).length);
      if (fails.length) failed.push(`${cell.kind} r${cell.repeat} ${cell.units} ${cell.quality}: ${fails.join(', ')}`);
      const warn = fails.length ? `FAIL ${fails.join(' ')}` : '';
      console.log(
        `[${TAG}] ${cell.kind.padEnd(14)} r${cell.repeat} ${String(cell.units).padStart(3)} ${cell.quality.padEnd(6)} x${cell.throttle}${cell.busy ? ` busy${cell.busy}` : ''}${cell.gpuload ? ` gpu${cell.gpuload}` : ''}` +
          `  living ${a.living}->${b.living} (in frame ${a.inFrame}) tick ${a.tick}->${b.tick}` +
          `  p50 ${fmt(s.p50)}  p95 ${fmt(s.p95)}  p99 ${fmt(s.p99)}  max ${fmt(s.max)}  >20 ${(s.over20 * 100).toFixed(1)}%  >25 ${(s.over25 * 100).toFixed(1)}%  >34 ${(s.over34 * 100).toFixed(1)}%` +
          `  fps ${s.fps.toFixed(1)}  sim ${s.simRate.toFixed(2)}x  long ${s.longTasks}/${fmt(s.longMax)}` +
          `  frame() p50/p95 ${fmt(w.drawP50)}/${fmt(w.drawP95)}  tick p50/p95 ${fmt(w.tickP50)}/${fmt(w.tickP95)}  calls ${w.calls}  fires ${w.fires}` +
          `  | saved ${p.saved} shadow ${p.shadow} passes ${p.passes.map((n) => n.replace(/Pass$/, '')).join('+')} buf ${p.buffer?.join('x')} cap ${p.capacity} load ${(r.load as number[]).join('/')}${warn ? '  ' + warn : ''}`
      );
    }
    if (failed.length) {
      console.error(`[${TAG}] ${failed.length} window(s) are not measurements, so the run FAILS (the JSON is still written):\n  ${failed.join('\n  ')}`);
      process.exitCode = 1;
      runFailed = true;
    }
  } finally {
    if (args.out) writeFileSync(args.out, JSON.stringify(results, null, 1));
    await browser.close();
    if (server) stopDevServer(server, TAG);
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  main().then(() => process.exit(runFailed ? 1 : 0), (e: unknown) => { console.error(e); process.exit(1); });
}
