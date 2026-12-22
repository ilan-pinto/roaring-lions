/**
 * GH-2831 (the trailer's T1 capture tool; design GH-2798, section 3): the gameplay trailer's frames, from the shot data in
 * `docs/trailer/shots.json`. Not a gate, and never run in CI.
 *
 *   pnpm trailer:frames  [-- --only=s01_rocket_salvo,s04_trophy] [--out=<dir>] [--port=5241]
 *   pnpm trailer:capture -- --shot=<id> [--out=<dir>] [--port=5241] [--no-encode]
 *
 * `frames` writes each shot's head, peak and tail stills (the first gate's pictures). `capture` writes one shot's motion
 * master as a 60 fps PNG sequence and encodes it with the `ffmpeg` on PATH (a ProRes 4444 master and a 1080p H.264
 * delivery). Both paint every frame of the window the same way, so a still is the very frame the master holds at that tick:
 * the sim ticks with no repaint (`__lions.step(1, { paint: false })`, GH-2830), and each tick is then painted three times at
 * alpha 1/3, 2/3 and 1 with 50/3 ms each (`__lions.paint`), which is 60 fps on the sim clock, the same on every run. Before
 * the window the mission is stepped with no paint at all.
 *
 * Conditions are enforced, not assumed (design 3.1), and each refusal lives in `trailer-shots.ts`, shown failing in its test:
 *  - Metal only: the page's WEBGL_debug_renderer_info must name Metal, and SwiftShader is refused. There is no `--gpu`.
 *  - A mission route with no query string (a mission still reads presentation A/B flags), checked before and after load.
 *  - Preset `high`, seeded through the settings and read back from what the renderer resolved.
 *  - A fresh browser context per shot: an empty campaign, nothing bought, no tiers (`lions.brigade.account` survives `?fresh`).
 *  - Music off (`SILENT_AUDIO`); every DOM element but the canvas hidden, and the world overlays with it; no selection or
 *    hover in any frame, asserted before each screenshot; the pointer parked.
 *  - A runtime command (fire support) is queued only when the runtime's own `canSupport` says yes, or the shot is refused.
 *  - The shot's named unit types are in frame at the peak, or the shot is refused with where they are.
 *  - One browser, one page at a time, its own dev server on its own port (never 5177; a busy port is refused), stopped on exit.
 * The resolved renderer options, the GPU string, the seed and the frames are written beside every shot (`conditions.json`).
 * A motion capture also writes `sound-log.json` (T2, GH-2952): per tick, the events, board, fog and camera the game's mixer
 * reads, from `PRE_ROLL_TICKS` before the window; `pnpm trailer:audio` turns it into the shot's stem.
 *
 * Writes under --out (default `.superpowers/trailer/<run>/`, out of git as the store shots are): `<shot>/head.png`,
 * `peak.png`, `tail.png` (frames), or `<shot>/frame-NNNNN.png` and the encodes (capture), and `<shot>/conditions.json`.
 * The menu plate (shot 15) is `pnpm plate:host`'s, not this tool's.
 */
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paletteColor } from '@lions/data';
import { devServerStopper, ensureDevServer, readUnmaskedRenderer } from '../golden-diff/browser';
import { BOOT_FREEZE_INIT_SCRIPT, INSIGNIA_READY_SCRIPT, insigniaReadyRefusal, PARK_POINTER_STATEMENTS, WRECKS_READY_SCRIPT, wrecksReadyRefusal } from '../golden-diff/capture-protocol';
import { dismissDeployGate } from '../golden-diff/capture-guard';
import { gpuLaunchArgs } from '../ui-review/gpu';
import { musicOffInitScript, SILENT_AUDIO } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import {
  backendRefusal,
  BUFFER,
  bufferRefusal,
  cameraAt,
  commandTicks,
  DPR,
  encodeArgs,
  FPS,
  framingRefusal,
  freezeRefusal,
  HANDLE_S,
  hudRefusal,
  loadErrorRefusal,
  PAINT_MS,
  paintSchedule,
  portRefusal,
  pngSize,
  presetRefusal,
  routeRefusal,
  runtimeRefusal,
  selectionRefusal,
  stillTicks,
  toTick,
  VIEWPORT,
  yawAt,
  type FramedUnit,
  type GarageShot,
  type MissionShot,
  type Shot,
} from './trailer-shots';
import { logRefusal, PRE_ROLL_TICKS, type SoundLog, type SoundTick, type SoundType } from './trailer-sound';

const TAG = 'trailer';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SHOTS_FILE = path.join(REPO_ROOT, 'docs/trailer/shots.json');
const STUB_PATH = '/__trailer-garage__';

// pnpm passes its `--` separators through as arguments; they carry nothing.
const argv = process.argv.slice(2).filter((a) => a !== '--');
const mode = argv[0];
const flag = (n: string): string | undefined => argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const KNOWN = new Set(['only', 'shot', 'out', 'port']);
for (const a of argv.slice(1)) {
  const name = a.startsWith('--') ? a.slice(2).split('=')[0] : '';
  if (a === '--no-encode' && mode === 'capture') continue;
  if (!KNOWN.has(name) || !a.includes('=')) {
    console.error(`[${TAG}] unknown argument ${a}`);
    process.exit(2);
  }
}
if (mode !== 'frames' && mode !== 'capture') {
  console.error(`[${TAG}] usage: trailer-capture.ts frames [--only=<ids>] | capture --shot=<id> [--no-encode]`);
  process.exit(2);
}
if (mode === 'capture' && flag('shot') === undefined) {
  console.error(`[${TAG}] capture needs --shot=<id>`);
  process.exit(2);
}
if ((mode === 'capture' && flag('only') !== undefined) || (mode === 'frames' && flag('shot') !== undefined)) {
  console.error(`[${TAG}] frames takes --only=<ids>; capture takes --shot=<id>`);
  process.exit(2);
}
const ENCODE = mode === 'capture' && !argv.includes('--no-encode');

const git = (...a: string[]): string => {
  try {
    return execFileSync('git', a, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};
const RUN = new Date().toISOString().replace(/[:.]/g, '-');
const OUT = path.resolve(REPO_ROOT, flag('out') ?? path.join('.superpowers/trailer', RUN));

/** The game's own seed, read from `main.ts`'s source; the page's `sim.seed` must equal it (the tool records it, never picks it). */
function simSeedFromSource(): number {
  const m = /const SIM_SEED = (\d+);/.exec(fs.readFileSync(path.join(REPO_ROOT, 'packages/app/src/main.ts'), 'utf8'));
  if (m === null) throw new Error('main.ts no longer spells `const SIM_SEED = <n>;`');
  return Number(m[1]);
}

const allShots = (JSON.parse(fs.readFileSync(SHOTS_FILE, 'utf8')) as { shots: Shot[] }).shots;
const wanted = mode === 'capture' ? [flag('shot') as string] : flag('only')?.split(',');
const shots = allShots.filter((s) => wanted === undefined || wanted.includes(s.id));
if (wanted !== undefined && shots.length !== wanted.length) {
  console.error(`[${TAG}] no such shot: ${wanted.filter((w) => !shots.some((s) => s.id === w)).join(', ')}`);
  process.exit(2);
}
if (mode === 'capture' && shots[0].source === 'plate') {
  console.error(`[${TAG}] ${shots[0].id} is the menu plate: pnpm plate:host makes it, not this tool`);
  process.exit(2);
}
if (mode === 'capture') {
  const s = shots[0];
  const frames = Math.round((s.length_s + 2 * HANDLE_S) * FPS);
  // A 4K PNG of the battlefield ran ~9.4 MB on the first Metal check (shot 3's stills).
  console.log(`[${TAG}] ${s.id}: ${frames} frames, about ${((frames * 9.4) / 1024).toFixed(1)} GB of PNG before the encode`);
}

// ------------------------------------------------------------------------------------------------------------- the page ----

/**
 * Installed once the battlefield has booted, frozen at tick 0. Plain statements in one string (tsx's `__name` cannot reach
 * it). Its only writes are the shot's own commands through `sim.queueCommand` (the door every player order ends in), the
 * camera, and the overlays' visibility.
 */
const PAGE_KIT = `
(() => {
  const L = window.__lions, sim = L.sim, rt = L.runtime, r = L.renderer, FX = 65536;
  let cmds = [];
  const own = (types) => {
    const ids = [];
    for (let i = 0; i < sim.entityCount; i++)
      if (sim.state.alive[i] === 1 && sim.state.side[i] === 0 && types.includes(sim.unitTypes[sim.state.typeIdx[i]].id)) ids.push(i);
    return ids;
  };
  const due = () => {
    const t = sim.tickCount;
    for (const c of cmds) {
      if (c.done || t < c.tick) continue;
      if (c.kind === 'support') {
        if (rt.canSupport(c.support)) {
          sim.queueCommand({ kind: 'support', side: 0, support: c.support, x: Math.round(c.to[0] * FX), y: Math.round(c.to[1] * FX) });
          c.done = true; c.queuedAt = t;
        } else if (t >= c.untilTick) { c.done = true; c.refused = true; }
        continue;
      }
      c.done = true; c.queuedAt = t;
      const ids = own(c.units);
      c.ids = ids.length;
      if (ids.length === 0) { c.refused = 'no living ' + c.units.join(', '); continue; }
      if (c.kind === 'move' || c.kind === 'attackMove') {
        const o = { kind: c.kind, ids, x: Math.round(c.to[0] * FX), y: Math.round(c.to[1] * FX) };
        if (c.formation) o.formation = c.formation;
        sim.queueCommand(o);
      } else {
        const s = sim.structureAt(c.structure_at[0], c.structure_at[1]);
        if (s < 0) { c.refused = 'no living structure at ' + c.structure_at.join(','); continue; }
        sim.queueCommand({ kind: c.kind, ids, structure: s });
      }
    }
  };
  // T2 (GH-2952): what the game's mixer reads each tick, logged as the renderer is handed the tick's events: the events, the
  // board (in fixed point, as the sim holds it), the fog over each unit and the camera the mixer listens from. Main.ts calls
  // renderer.onEvents(events), then audio.setListener(renderer.camera), audio.onEvents and audio.updateEngines(isVisible), so
  // what is read here, after the renderer's own call returns, is what the mixer reads. Read only: nothing here writes sim state.
  let sound = null;
  const onEvents0 = r.onEvents;
  r.onEvents = function (ev) {
    const out = onEvents0.apply(this, arguments);
    const t = sim.tickCount;
    if (sound !== null && t >= sound.first && t <= sound.last) {
      const s = sim.state, n = sim.entityCount, cam = r.camera;
      const col = (a) => Array.from(a.slice(0, n));
      const vis = [];
      for (let i = 0; i < n; i++) vis.push(r.isVisible(s.posX[i] / FX, s.posY[i] / FX) ? 1 : 0);
      sound.ticks.push({ tick: t, listener: { x: cam.x, y: cam.y, zoom: cam.zoom }, events: JSON.parse(JSON.stringify(ev)),
        board: { posX: col(s.posX), posY: col(s.posY), alive: col(s.alive), removed: col(s.removed), typeIdx: col(s.typeIdx), side: col(s.side),
          carriedBy: col(s.carriedBy), tunnelIn: col(s.tunnelIn), vis } });
    }
    return out;
  };
  window.__tr = {
    /** T2: log ticks first..last (inclusive) as they run. */
    logSound: (first, last) => { sound = { first, last, ticks: [] }; },
    /** The ticks logged since the last drain. */
    drainSound: () => { if (sound === null) return []; const out = sound.ticks; sound.ticks = []; return out; },
    /** The unit-type facts the mixer reads, by type index. */
    soundTypes: () => sim.unitTypes.map((u) => ({ id: u.id, isAir: u.isAir, wheeled: u.wheeled, stepPerTick: u.stepPerTick,
      weapons: u.weapons.map((w) => ({ id: w.id, cls: w.cls })) })),
    setCommands: (list) => { cmds = list.map((c) => Object.assign({}, c, { done: false })); },
    commands: () => cmds.map((c) => ({ index: c.index, kind: c.kind, tick: c.tick, queuedAt: c.queuedAt ?? null, ids: c.ids ?? null, refused: c.refused ?? null })),
    seed: () => sim.seed,
    tick: () => sim.tickCount,
    /** Ticks to 'to' with no paint, queueing each command at its tick. */
    advance: (to) => { while (sim.tickCount < to) { due(); L.step(1, { paint: false }); } due(); return sim.tickCount; },
    /** One tick, no paint (the three paints follow from the tool). */
    tickOnce: () => { due(); L.step(1, { paint: false }); return sim.tickCount; },
    /** T2: the camera the mixer listens from before the first paint sets it (the window's opening camera). */
    setCamera: (x, y, zoom) => { const c = r.camera; c.x = x; c.y = y; c.zoom = zoom; },
    paint: (alpha, ms, x, y, zoom) => { const c = r.camera; c.x = x; c.y = y; c.zoom = zoom; return L.paint(alpha, ms); },
    pointerState: () => ({ selection: Array.from(r.selection), hoverEntity: r.hoverEntity }),
    /** Every element a viewer would see besides the canvas and its ancestors: its tag and class, at most five. */
    visibleChrome: () => {
      const out = [];
      for (const el of Array.from(document.body.querySelectorAll('*'))) {
        if (el.hasAttribute('data-tr-keep') || el.tagName === 'STYLE' || el.tagName === 'SCRIPT') continue;
        const cs = getComputedStyle(el), b = el.getBoundingClientRect();
        if (cs.display === 'none' || cs.visibility !== 'visible' || Number(cs.opacity) === 0 || b.width * b.height === 0) continue;
        out.push(el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').filter(Boolean).join('.') : ''));
        if (out.length === 5) break;
      }
      return out;
    },
    framed: () => {
      const w = window.innerWidth, h = window.innerHeight, out = [];
      for (let i = 0; i < sim.entityCount; i++) {
        if (sim.state.alive[i] !== 1) continue;
        const x = sim.state.posX[i] / FX, y = sim.state.posY[i] / FX, p = r.worldToScreen(x, y);
        out.push({ type: sim.unitTypes[sim.state.typeIdx[i]].id, side: sim.state.side[i], x, y, onScreen: p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h });
      }
      return out;
    },
    /** What the renderer resolved, as plain data (functions dropped). */
    options: () => JSON.parse(JSON.stringify(r.opts, (k, v) => (typeof v === 'function' ? undefined : v))),
    savedQuality: () => { try { return JSON.parse(localStorage.getItem('lions.settings')).video.quality; } catch (e) { return null; } },
    storageKeys: () => { try { return Object.keys(localStorage).sort(); } catch (e) { return null; } },
    buffer: () => { const gl = window.__trCanvas.getContext('webgl2'); return { w: gl.drawingBufferWidth, h: gl.drawingBufferHeight, lost: gl.isContextLost() }; },
  };
  // HUD off: every element but the canvas and its ancestors is hidden by ONE stylesheet rule, so chrome the HUD re-shows on
  // a tick (the clock sets its own inline display) and chrome mounted later stay hidden too. The world overlays (rings, bars,
  // objective lines) go with it. The tunnel x-ray stays: it ships.
  // The battlefield's canvas is the largest on the page (the minimap has its own, smaller one).
  const big = Array.from(document.querySelectorAll('canvas')).sort((a, b) => b.width * b.height - a.width * a.height)[0];
  window.__trCanvas = big;
  for (let n = big; n && n !== document.documentElement; n = n.parentElement) n.setAttribute('data-tr-keep', '');
  const st = document.createElement('style');
  st.textContent = 'body *:not([data-tr-keep]) { visibility: hidden !important; }';
  document.head.appendChild(st);
  r.setDebugLayerVisible('overlays', false);
  L.sel([]);
  ${PARK_POINTER_STATEMENTS}
  return true;
})()`;

interface Recorded {
  shot: string;
  mission?: string;
  url?: string;
  gpu: string;
  seed?: number;
  savedQuality?: unknown;
  rendererOptions?: unknown;
  storageAtBoot?: unknown;
  viewport: typeof VIEWPORT;
  dpr: number;
  buffer?: unknown;
  commit: string;
  dirty: boolean;
  mode: string;
  commands?: unknown;
  frames: string[];
  framedAtPeak?: unknown;
  /** T2: the sound log beside the frames (capture only). */
  soundLog?: { file: string; ticks: number; events: number };
}

async function bootMission(context: BrowserContext, shot: MissionShot, port: number): Promise<{ page: Page; errors: string[]; url: string }> {
  const url = `http://localhost:${port}/mission/${shot.mission}`;
  const r0 = routeRefusal(url, shot.mission);
  if (r0 !== null) throw new Error(`REFUSED: ${r0}`);
  const page = await context.newPage();
  page.setDefaultTimeout(300_000);
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(BOOT_FREEZE_INIT_SCRIPT);
  await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
  await dismissDeployGate(page as never, `${TAG}:${shot.id}`, { timeoutMs: 120_000 });
  await page.mouse.move(VIEWPORT.width - 10, 60);
  await page.waitForFunction(() => (window as unknown as { __lions?: unknown }).__lions !== undefined, null, { timeout: 120_000 });
  const r1 = routeRefusal(page.url(), shot.mission);
  if (r1 !== null) throw new Error(`REFUSED after load: ${r1}`);
  await page.evaluate(() => document.fonts.ready);
  const ins = JSON.parse((await page.evaluate(INSIGNIA_READY_SCRIPT)) as string) as { ready: boolean | null };
  const ir = insigniaReadyRefusal(ins.ready);
  if (ir !== null) throw new Error(`REFUSED: ${ir}`);
  const wr0 = JSON.parse((await page.evaluate(WRECKS_READY_SCRIPT)) as string) as { ready: boolean | null };
  const wr = wrecksReadyRefusal(wr0.ready);
  if (wr !== null) throw new Error(`REFUSED: ${wr}`);
  // The boot tail (the mission's unit meshes, the deferred buildables) lands while the loop is frozen.
  await page.waitForTimeout(8000);
  await page.evaluate(PAGE_KIT);
  const fz = freezeRefusal((await page.evaluate('window.__tr.tick()')) as number, (await page.evaluate('window.__lionsCaptureFrozen === true')) as boolean);
  if (fz !== null) throw new Error(`REFUSED: ${fz}`);
  const le = loadErrorRefusal(errors);
  if (le !== null) throw new Error(`REFUSED: ${le}`);
  return { page, errors, url: page.url() };
}

async function screenshot(page: Page, file: string): Promise<void> {
  const ps = (await page.evaluate('window.__tr.pointerState()')) as { selection: number[]; hoverEntity: number };
  const sr = selectionRefusal(ps);
  if (sr !== null) throw new Error(`REFUSED at ${path.basename(file)}: ${sr}`);
  const hr = hudRefusal((await page.evaluate('window.__tr.visibleChrome()')) as string[]);
  if (hr !== null) throw new Error(`REFUSED at ${path.basename(file)}: ${hr}`);
  await page.screenshot({ path: file, type: 'png' });
  const [w, h] = pngSize(fs.readFileSync(file));
  if (w !== BUFFER.width || h !== BUFFER.height) throw new Error(`REFUSED: ${path.basename(file)} is ${w}x${h}, not ${BUFFER.width}x${BUFFER.height}`);
}

async function missionShot(browser: Browser, shot: MissionShot, port: number, gpu: string, seed: number): Promise<Recorded> {
  const dir = path.join(OUT, shot.id);
  fs.mkdirSync(dir, { recursive: true });
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: DPR });
  // Music off and the `high` preset on the CONTEXT, so every page it opens starts with both.
  await context.addInitScript(musicOffInitScript(SILENT_AUDIO, { quality: 'high' }));
  const rec: Recorded = { shot: shot.id, mission: shot.mission, gpu, viewport: VIEWPORT, dpr: DPR, commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain', '-uno') !== '', mode, frames: [] };
  try {
    const { page, errors, url } = await bootMission(context, shot, port);
    rec.url = url;
    rec.storageAtBoot = await page.evaluate('window.__tr.storageKeys()');
    rec.seed = (await page.evaluate('window.__tr.seed()')) as number;
    if (rec.seed !== seed) throw new Error(`REFUSED: the page's sim seed is ${rec.seed}, main.ts says ${seed}`);
    rec.savedQuality = await page.evaluate('window.__tr.savedQuality()');
    rec.rendererOptions = await page.evaluate('window.__tr.options()');
    const pr = presetRefusal(rec.savedQuality, (rec.rendererOptions as { quality?: unknown }).quality);
    if (pr !== null) throw new Error(`REFUSED: ${pr}`);
    rec.buffer = await page.evaluate('window.__tr.buffer()');
    const bf = bufferRefusal(rec.buffer as { w: number; h: number; lost: boolean });
    if (bf !== null) throw new Error(`REFUSED: ${bf}`);

    const resolve = (p: string | readonly [number, number]): readonly [number, number] => {
      if (typeof p !== 'string') return p;
      const at = mapMarker(shot.mission, p);
      if (at === null) throw new Error(`marker ${p} is not on the mission's map`);
      return at;
    };
    const cmds = commandTicks(shot.commands).map(({ tick, index, cmd }) => ({
      ...cmd,
      index,
      tick,
      ...('to' in cmd ? { to: resolve(cmd.to) } : {}),
      ...(cmd.kind === 'support' ? { untilTick: toTick(cmd.until_s) } : {}),
    }));
    await page.evaluate((c) => (window as unknown as { __tr: { setCommands(c: unknown): void } }).__tr.setCommands(c), cmds);

    const from = toTick(shot.from_s);
    // T2 (GH-2952): a motion capture logs what the mixer reads, for `trailer:audio`, from PRE_ROLL_TICKS before the window.
    const soundTicks: SoundTick[] = [];
    const drain = async (): Promise<void> => {
      if (mode === 'capture') soundTicks.push(...((await page.evaluate('window.__tr.drainSound()')) as SoundTick[]));
    };
    if (mode === 'capture') {
      // The mixer listens from the camera; until the first paint sets it, the pre-roll and the window's first tick would be
      // heard from the boot camera. Place it at the window's opening (presentation state only).
      const cam0 = cameraAt(shot.camera, shot.from_s);
      await page.evaluate(`window.__tr.setCamera(${cam0.x}, ${cam0.y}, ${cam0.zoom})`);
      await page.evaluate(`window.__tr.logSound(${Math.max(1, from - PRE_ROLL_TICKS + 1)}, ${toTick(shot.to_s)})`);
    }
    // The pre-roll: ticks with no paint, 200 at a time so no one evaluate runs for minutes.
    for (let t = 0; t < from; ) {
      t = Math.min(t + 200, from);
      await page.evaluate(`window.__tr.advance(${t})`);
      checkCommands((await page.evaluate('window.__tr.commands()')) as CommandState[], shot);
      await drain();
    }

    const stills = new Map(stillTicks(shot).map((s) => [s.tick, s.name]));
    const peakTick = toTick(shot.peak_s);
    let lastTick = from;
    for (const p of paintSchedule(shot.from_s, shot.to_s)) {
      if (p.tick !== lastTick) {
        await page.evaluate('window.__tr.tickOnce()');
        lastTick = p.tick;
        if (p.tick % 20 === 0) {
          checkCommands((await page.evaluate('window.__tr.commands()')) as CommandState[], shot);
          await drain();
        }
      }
      const cam = cameraAt(shot.camera, p.t);
      await page.evaluate(`window.__tr.paint(${p.alpha}, ${PAINT_MS}, ${cam.x}, ${cam.y}, ${cam.zoom})`);
      if (p.alpha !== 1) {
        if (mode === 'capture') await shoot(page, dir, `frame-${String(p.frame).padStart(5, '0')}.png`, rec);
        continue;
      }
      if (p.tick === peakTick) {
        const units = (await page.evaluate('window.__tr.framed()')) as FramedUnit[];
        rec.framedAtPeak = shot.in_frame.map((t) => ({ type: t, onScreen: units.filter((u) => u.type === t && u.onScreen).length }));
        const fr = framingRefusal(shot.in_frame, units);
        if (fr !== null) throw new Error(`REFUSED: ${fr}`);
      }
      if (mode === 'capture') await shoot(page, dir, `frame-${String(p.frame).padStart(5, '0')}.png`, rec);
      else if (stills.has(p.tick)) await shoot(page, dir, `${stills.get(p.tick)}.png`, rec);
    }
    rec.commands = await page.evaluate('window.__tr.commands()');
    checkCommands(rec.commands as CommandState[], shot);
    const le = loadErrorRefusal(errors);
    if (le !== null) throw new Error(`REFUSED: ${le}`);
    // T2: the sound log is written only for a capture no refusal stopped.
    if (mode === 'capture') {
      await drain();
      const log: SoundLog = { version: 1, shot: shot.id, mission: shot.mission, fromTick: from, toTick: toTick(shot.to_s), types: (await page.evaluate('window.__tr.soundTypes()')) as SoundType[], ticks: soundTicks };
      const lr = logRefusal(log);
      if (lr !== null) throw new Error(`REFUSED: the sound log: ${lr}`);
      fs.writeFileSync(path.join(dir, 'sound-log.json'), JSON.stringify(log) + '\n');
      rec.soundLog = { file: 'sound-log.json', ticks: log.ticks.length, events: log.ticks.reduce((n, t) => n + t.events.length, 0) };
    }
    if (errors.length > 0) console.warn(`[${TAG}] ${shot.id}: ${errors.length} console error(s): ${errors.slice(0, 3).join(' | ')}`);
    return rec;
  } finally {
    fs.writeFileSync(path.join(dir, 'conditions.json'), JSON.stringify(rec, null, 2) + '\n');
    await context.close().catch((e: Error) => console.warn(`[${TAG}] ${shot.id}: closing the context failed: ${e.message}`));
  }
}

async function shoot(page: Page, dir: string, name: string, rec: Recorded): Promise<void> {
  await screenshot(page, path.join(dir, name));
  rec.frames.push(name);
}

interface CommandState { index: number; kind: string; tick: number; queuedAt: number | null; ids: number | null; refused: string | boolean | null }

function checkCommands(states: CommandState[], shot: MissionShot): void {
  for (const s of states) {
    if (s.refused === null) continue;
    const cmd = shot.commands[s.index];
    if (s.refused === true && cmd.kind === 'support') throw new Error(`REFUSED: ${runtimeRefusal(cmd, false)}`);
    throw new Error(`REFUSED: command ${s.index} (${s.kind} at ${cmd.at_s} s): ${String(s.refused)}`);
  }
}

const mapCache = new Map<string, Record<string, [number, number]>>();
/** A marker's tiles, from the mission's map file. */
function mapMarker(missionId: string, name: string): [number, number] | null {
  if (!mapCache.has(missionId)) {
    const m = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'data/missions', `${missionId}.json`), 'utf8')) as { map: { file: string } };
    const map = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'data/maps', `${m.map.file}.json`), 'utf8')) as { markers?: Record<string, [number, number]> };
    mapCache.set(missionId, map.markers ?? {});
  }
  return mapCache.get(missionId)?.[name] ?? null;
}

// ---------------------------------------------------------------------------------------------------------- the garage ----

/** The bay as the brigade screen shows it, mounted the way `closeups:garage` mounts it (a stub on the dev server, no app
 *  boot), with the yaw set per frame from the shot rather than spun on the wall clock. */
function garageStub(): string {
  const fsPath = (rel: string): string => `/@fs${path.join(REPO_ROOT, rel)}`;
  const bg = paletteColor('shadow.0');
  return `<!doctype html><html><head><meta charset="utf-8"><title>trailer garage</title></head>
<body style="margin:0;background:${bg}">
<div id="host" style="width:${VIEWPORT.width}px;height:${VIEWPORT.height}px;background:${bg}"></div>
<script type="module">
import { mountGarageView } from ${JSON.stringify(fsPath('packages/render/src/three/garage/garage-view.ts'))};
import { garageModelSource, garageColors, garageGroundTexture } from ${JSON.stringify(fsPath('packages/app/src/garage-model-source.ts'))};
import { dracoDecoderPath } from ${JSON.stringify(fsPath('packages/app/src/mesh-catalogue.ts'))};
let view = null;
window.__garage = async (id) => {
  const source = garageModelSource(id);
  if (!source) throw new Error(id + ': no GLB in the mesh catalogue');
  view = await mountGarageView(document.getElementById('host'), {
    typeId: id, kind: source.kind, meshUrl: source.url, faction: source.faction,
    dracoDecoderPath: dracoDecoderPath(), groundTextureUrl: garageGroundTexture('/'), colors: garageColors(),
  });
  return true;
};
window.__garageDraw = (yaw) => { view.draw(yaw); return true; };
window.__garageReady = true;
</script></body></html>`;
}

async function garageShot(browser: Browser, shot: GarageShot, port: number, gpu: string): Promise<Recorded> {
  const dir = path.join(OUT, shot.id);
  fs.mkdirSync(dir, { recursive: true });
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: DPR });
  // Music off and the `high` preset on the CONTEXT, so every page it opens starts with both.
  await context.addInitScript(musicOffInitScript(SILENT_AUDIO, { quality: 'high' }));
  const rec: Recorded = { shot: shot.id, gpu, viewport: VIEWPORT, dpr: DPR, commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain', '-uno') !== '', mode, frames: [] };
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    const base = `http://localhost:${port}`;
    await page.route(`${base}${STUB_PATH}`, (route) => route.fulfill({ contentType: 'text/html', body: garageStub() }));
    await page.goto(`${base}${STUB_PATH}`, { waitUntil: 'load', timeout: 120_000 });
    await page.waitForFunction(() => (window as unknown as { __garageReady?: boolean }).__garageReady === true);
    await page.evaluate((id) => (window as unknown as { __garage(i: string): Promise<boolean> }).__garage(id), shot.unit);
    // The bay has no quality preset of its own: it is outside the high-preset claim, and says so.
    rec.rendererOptions = { note: 'the garage view has no quality preset; it is the shipped brigade screen\'s bay, mounted as closeups:garage mounts it' };
    // Its ground texture loads after the mount resolves: let the network go quiet before the first frame.
    await page.waitForLoadState('networkidle');
    const window_s = shot.length_s + 2 * HANDLE_S;
    const total = Math.round(window_s * FPS);
    const stills = new Map([[Math.round(HANDLE_S * FPS), 'head'], [Math.round((window_s / 2) * FPS), 'peak'], [total - Math.round(HANDLE_S * FPS), 'tail']]);
    for (let f = 1; f <= total; f++) {
      await page.evaluate((y) => (window as unknown as { __garageDraw(y: number): boolean }).__garageDraw(y), yawAt(shot.yaw, f / FPS));
      const name = mode === 'capture' ? `frame-${String(f - 1).padStart(5, '0')}.png` : stills.get(f);
      if (name === undefined) continue;
      const file = path.join(dir, name);
      await page.locator('#host').screenshot({ path: file, type: 'png' });
      const [w, h] = pngSize(fs.readFileSync(file));
      if (w !== BUFFER.width || h !== BUFFER.height) throw new Error(`REFUSED: ${name} is ${w}x${h}, not ${BUFFER.width}x${BUFFER.height}`);
      rec.frames.push(name);
    }
    return rec;
  } finally {
    fs.writeFileSync(path.join(dir, 'conditions.json'), JSON.stringify(rec, null, 2) + '\n');
    await context.close().catch((e: Error) => console.warn(`[${TAG}] ${shot.id}: closing the context failed: ${e.message}`));
  }
}

// ------------------------------------------------------------------------------------------------------------- the run ----

function encode(shotId: string): void {
  const dir = path.join(OUT, shotId);
  const { master, delivery } = encodeArgs(dir, shotId);
  for (const [what, args] of [['master', master], ['delivery', delivery]] as const) {
    const r = spawnSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
    if (r.error) throw new Error(`ffmpeg could not start (${r.error.message}); install it, or pass --no-encode`);
    if (r.status !== 0) throw new Error(`ffmpeg ${what} failed (exit ${r.status}): ${(r.stderr ?? '').split('\n').slice(-4).join(' | ')}`);
    console.log(`[${TAG}] ${shotId}: ${path.relative(REPO_ROOT, args[args.length - 1])}`);
  }
}

const port = await claimPort(TAG, 'TRAILER_PORT', 5241);
const pr = portRefusal(port);
if (pr !== null) {
  console.error(`[${TAG}] REFUSED: ${pr}`);
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });
const seed = simSeedFromSource();
const stopServer = devServerStopper(await ensureDevServer(port, REPO_ROOT, TAG), TAG);
// The stopper hooks 'exit', which a signal does not emit, and the server is detached: a Ctrl-C must stop it too.
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => { stopServer(); process.exit(130); });
const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs('metal') });
let exitCode = 0;
try {
  const gpu = await readUnmaskedRenderer(browser);
  const br = backendRefusal(gpu);
  if (br !== null) throw new Error(`REFUSED: ${br}`);
  console.log(`[${TAG}] ${mode}: tree ${git('rev-parse', '--short', 'HEAD')}; port ${port}; gpu "${gpu}"; seed ${seed}; ${VIEWPORT.width}x${VIEWPORT.height} at DPR ${DPR}; out ${OUT}`);
  for (const shot of shots) {
    const t0 = Date.now();
    try {
      if (shot.source === 'plate') {
        console.log(`[${TAG}] ${shot.id}: the menu plate, made by pnpm plate:host (not this tool)`);
        continue;
      }
      const rec = shot.source === 'garage' ? await garageShot(browser, shot, port, gpu) : await missionShot(browser, shot, port, gpu, seed);
      console.log(`[${TAG}] ${shot.id}: ${rec.frames.length} frame(s) in ${((Date.now() - t0) / 1000).toFixed(0)} s` +
        (rec.framedAtPeak ? `; in frame at the peak: ${JSON.stringify(rec.framedAtPeak)}` : ''));
      if (ENCODE) encode(shot.id);
    } catch (e) {
      exitCode = 1;
      console.error(`[${TAG}] ${shot.id}: ${(e as Error).message}`);
    }
  }
} catch (e) {
  exitCode = 1;
  console.error(`[${TAG}] ${(e as Error).message}`);
} finally {
  await browser.close();
  stopServer();
}
process.exit(exitCode);
