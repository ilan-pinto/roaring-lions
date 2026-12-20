/**
 * GH-2072 (key art): twelve in-engine frames of First Light (`beit_sahwan_breach`) at 3840x2160, six of them again with the HUD
 * on, and one 7680x2480 valley panorama. Not a gate. In-engine only: every pixel is the shipped renderer's.
 *
 *   pnpm exec tsx tools/src/perf/key-art-captures.ts --out=<dir> [--port=5241] [--gpu=metal|swiftshader] [--scout-only]
 *
 * TWO PASSES, ONE SEED. Both boot the real mission (`?mission=beit_sahwan_breach`) frozen at tick 0
 * (`BOOT_FREEZE_INIT_SCRIPT`), clear the deploy gate, and drive it with the playtest harness's winning plan for this mission,
 * `firstLightPlan` (`backtest/plans/beit_sahwan.ts`, the object `pnpm playtest` runs; `fl_ladder.ts` calls the same plan its
 * `optimal` tier). The plan's orders are taken off the imported object as data (`planOrders`), never copied by hand, and queued
 * through `sim.queueCommand` at the plan's own ticks, as the harness queues them. The seed is the game's own `SIM_SEED`
 * (`main.ts`), read back off the page.
 *
 *   1. Scout: step the whole mission, logging its events (`sim.tick` and `runtime.step` are wrapped to READ their returns) and
 *      every unit every 10 ticks. `pickBeats` turns the log into ticks and cameras.
 *   2. Capture: a fresh page, the same orders, stepped to each beat in tick order. The last two seconds before a beat run at
 *      real cadence (one tick, three frames of 16.7 ms, 50 ms of wall clock), so shells, flashes and impacts that live on the
 *      frame clock are in flight on the frame. `sim.hash()` is read every 200 ticks and must equal the scout pass's.
 *
 * Frames: the twelve and the HUD-on six at 1920x1080 CSS pixels, DPR 2, preset `high`, the player's camera range (zoom
 * 0.35..2.5), fog of war as the player sees it, no staging. HUD off means the DOM chrome AND the world overlays (`overlays`,
 * `tunnel-xray`: rings, bars, objective lines) are hidden; HUD on shows both, with nothing selected and the pointer parked off
 * the map. The panorama is one drawing buffer, 3840x1240 CSS at DPR 2 (7680x2480 device pixels, asserted off the WebGL
 * context), at beat 11's tick, zoomed out until the map fills the frame (which can be past the player's range), fog of war
 * lifted (`fog` layer), HUD off. Disclosed in the manifest.
 *
 * One Chromium, one page at a time, music off (SILENT_AUDIO), its own dev server on its own port (never 5177). `--gpu=metal`
 * (the default) refuses a page whose WEBGL_debug_renderer_info does not name Metal.
 *
 * Writes under --out: `scout.json`, `beats.json`, `NN-<id>.png` (+ `NN-<id>-hud.png`), `hero-valley-panorama.png`,
 * `manifest.json` and `sheet.html`.
 */
import { chromium, type Browser, type Page } from 'playwright';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { firstLightPlan } from '../backtest/plans/beit_sahwan';
import { devServerStopper, ensureDevServer, readUnmaskedRenderer } from '../golden-diff/browser';
import { BOOT_FREEZE_INIT_SCRIPT, INSIGNIA_READY_SCRIPT, insigniaReadyRefusal, WRECKS_READY_SCRIPT, wrecksReadyRefusal } from '../golden-diff/capture-protocol';
import { dismissDeployGate } from '../golden-diff/capture-guard';
import { gpuLaunchArgs } from '../ui-review/gpu';
import { musicOffInitScript, SILENT_AUDIO } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import {
  beatRefusal,
  freezeRefusal,
  hashRefusal,
  HASH_EVERY,
  MISSION_ID,
  pickBeats,
  planOrders,
  pngSize,
  SAMPLE_EVERY,
  TICKS_PER_SECOND,
  type Beat,
  type BeatPlan,
  type PlanOrder,
  type ScoutLog,
} from './key-art-beats';

const TAG = 'key-art';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const flag = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const gpuMode = (flag('gpu') ?? 'metal') as 'metal' | 'swiftshader';
if (gpuMode !== 'metal' && gpuMode !== 'swiftshader') {
  console.error(`[${TAG}] --gpu must be metal or swiftshader`);
  process.exit(2);
}
const OUT = path.resolve(flag('out') ?? path.join(REPO_ROOT, '.superpowers/key-art'));
const SCOUT_ONLY = args.includes('--scout-only');

const VIEWPORT = { width: 1920, height: 1080 } as const;
const HERO_VIEWPORT = { width: 3840, height: 1240 } as const;
const DPR = 2;
const QUALITY = 'high' as const;
/** Ticks before a beat stepped at real cadence. */
const LEAD_TICKS = 2 * TICKS_PER_SECOND;
/** How far past the result the scout keeps stepping, so the aftermath beat has samples. */
const SCOUT_TAIL_TICKS = 10 * TICKS_PER_SECOND;
const SCOUT_MAX_TICKS = 400 * TICKS_PER_SECOND;

/** The game's own seed, read from `main.ts`'s source; the page's `sim.seed` must equal it. */
function simSeedFromSource(): number {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'packages/app/src/main.ts'), 'utf8');
  const m = /const SIM_SEED = (\d+);/.exec(src);
  if (m === null) throw new Error('main.ts no longer spells `const SIM_SEED = <n>;`');
  return Number(m[1]);
}

const git = (...a: string[]): string => {
  try {
    return execFileSync('git', a, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};

// ------------------------------------------------------------------------------------------------------------- the page ----

/**
 * Installed in the page at tick 0, after the deploy gate: the event recorder, the order queue and the stepper. Plain
 * statements in one string (tsx's `__name` cannot reach it). Reads the sim; its only writes are the plan's own
 * `queueCommand`s, the camera and debug-layer visibility.
 */
const PAGE_KIT = `
(() => {
  const L = window.__lions, sim = L.sim, rt = L.runtime;
  const log = { fire: [], destroyed: [], seen: [], stabilised: [], woundCarried: [], evacuated: [], gates: [], samples: [], types: {}, hashes: {} };
  const seen = new Set();
  const note = (id) => {
    if (typeof id !== 'number' || id < 0 || log.types[id] !== undefined) return;
    log.types[id] = [sim.unitTypes[sim.state.typeIdx[id]].id, sim.state.side[id]];
  };
  const tick0 = sim.tick.bind(sim);
  sim.tick = function () {
    const evs = tick0();
    for (const e of evs) {
      if (e.kind === 'fire' && e.target >= 0) { note(e.shooter); note(e.target); log.fire.push({ t: e.tick, shooter: e.shooter, target: e.target }); }
      else if (e.kind === 'destroyed') { note(e.entity); note(e.by); log.destroyed.push({ t: e.tick, entity: e.entity, by: e.by }); }
      else if (e.kind === 'contact' && e.side === 0 && !seen.has(e.target)) { note(e.target); if (sim.state.side[e.target] === 1) { seen.add(e.target); log.seen.push({ t: e.tick, target: e.target }); } }
      else if (e.kind === 'woundStabilised') { note(e.entity); note(e.medic); log.stabilised.push({ t: e.tick, entity: e.entity, medic: e.medic }); }
      else if (e.kind === 'woundEvacuated' && e.carrier >= 0) { note(e.entity); note(e.carrier); log.woundCarried.push({ t: e.tick, entity: e.entity, carrier: e.carrier }); }
      else if (e.kind === 'gateOpened' || e.kind === 'gateClosed') log.gates.push({ t: e.tick, kind: e.kind, structure: e.structure });
    }
    return evs;
  };
  const step0 = rt.step.bind(rt);
  rt.step = function (evs) {
    const out = step0(evs);
    for (const e of out) if (e.kind === 'evacuated') { note(e.entity); log.evacuated.push({ t: e.tick, entity: e.entity }); }
    return out;
  };
  const sample = () => {
    const units = [];
    for (let i = 0; i < sim.entityCount; i++) {
      if (sim.state.alive[i] !== 1) continue;
      note(i);
      units.push([i, sim.unitTypes[sim.state.typeIdx[i]].id, sim.state.side[i], sim.state.posX[i] / 65536, sim.state.posY[i] / 65536]);
    }
    log.samples.push({ t: sim.tickCount, units });
  };
  // The plan's ids(t), resolved once at tick 0, as the harness resolves them when it calls the plan.
  const idsAt0 = {};
  const idsOf = (t) => {
    if (idsAt0[t] === undefined) {
      idsAt0[t] = [];
      for (let i = 0; i < sim.entityCount; i++)
        if (sim.state.side[i] === 0 && sim.state.alive[i] === 1 && sim.unitTypes[sim.state.typeIdx[i]].id === t) idsAt0[t].push(i);
    }
    return idsAt0[t];
  };
  let orders = [];
  const queueDue = () => {
    for (const o of orders) if (o.tick === sim.tickCount && !o.done) {
      const ids = [].concat(...o.idsOf.map(idsOf)).filter((i) => sim.state.alive[i] === 1);
      sim.queueCommand(Object.assign({}, o.command, { ids }));
      o.done = true;
    }
  };
  const nextStop = (to) => {
    let n = to;
    const t = sim.tickCount;
    const s = Math.floor(t / ${SAMPLE_EVERY}) * ${SAMPLE_EVERY} + ${SAMPLE_EVERY};
    if (s < n) n = s;
    for (const o of orders) if (!o.done && o.tick > t && o.tick < n) n = o.tick;
    return n;
  };
  const book = () => {
    const t = sim.tickCount;
    if (t % ${SAMPLE_EVERY} === 0) sample();
    if (t % ${HASH_EVERY} === 0) log.hashes[t] = sim.hash();
    if (log.resultTick === undefined && rt.result !== 'ongoing') log.resultTick = t;
  };
  window.__ka = {
    log,
    setOrders: (o) => { orders = o.map((x) => Object.assign({}, x, { done: false })); idsOf('__warm__'); for (const x of orders) for (const t of x.idsOf) idsOf(t); },
    seed: () => sim.seed,
    tick: () => sim.tickCount,
    result: () => rt.result,
    /** Fast: to tick 'to', sampling, hashing and queueing on the way; one frame per step call. */
    advance: (to) => {
      book();
      while (sim.tickCount < to) {
        queueDue();
        L.step(nextStop(to) - sim.tickCount);
        book();
      }
      queueDue();
      return sim.tickCount;
    },
    /** One tick at real cadence: the tick, then two more presentation frames, so the frame clock keeps up with the sim's. */
    cadenceTick: () => {
      queueDue();
      L.step(1);
      L.renderer.frame(1, 1000 / 60);
      L.renderer.frame(1, 1000 / 60);
      book();
      return sim.tickCount;
    },
    camera: (x, y, zoom) => { const c = L.renderer.camera; c.x = x; c.y = y; c.zoom = zoom; },
    cameraNow: () => { const c = L.renderer.camera; return { x: c.x, y: c.y, zoom: c.zoom }; },
  };
  return true;
})()`;

/** Hides the chrome (reversibly) or shows it again, and the world overlays with it. */
const CHROME = (on: boolean): string => `
(() => {
  const L = window.__lions;
  L.sel([]);
  L.hover(-1000, -1000);
  L.renderer.setDebugLayerVisible('overlays', ${on});
  L.renderer.setDebugLayerVisible('tunnel-xray', ${on});
  if (${on}) {
    for (const [el, d] of (window.__kaHidden || [])) el.style.display = d;
    window.__kaHidden = [];
    document.getElementById('ka-hide')?.remove();
  } else {
    window.__kaHidden = [];
    if (!document.getElementById('ka-hide')) { const st = document.createElement('style'); st.id = 'ka-hide'; st.textContent = '.rl-feed,.rl-clock{display:none !important}'; document.head.appendChild(st); }
    const cv = document.querySelector('canvas');
    for (let n = cv; n && n !== document.body; n = n.parentElement)
      for (const sib of Array.from(n.parentElement.children)) if (sib !== n) { window.__kaHidden.push([sib, sib.style.display]); sib.style.display = 'none'; }
  }
  L.renderer.frame(1, 0);
  return true;
})()`;

/** The share of the viewport the map's diamond covers, at the current camera (16x16 grid of probe points). */
const MAP_COVERAGE = `
(() => {
  const L = window.__lions, sim = L.sim, r = L.renderer;
  const c = [r.worldToScreen(0, 0), r.worldToScreen(sim.width, 0), r.worldToScreen(sim.width, sim.height), r.worldToScreen(0, sim.height)];
  const w = window.innerWidth, h = window.innerHeight;
  const inside = (px, py) => {
    let s = 0;
    for (let i = 0; i < 4; i++) {
      const a = c[i], b = c[(i + 1) % 4];
      const z = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
      if (z !== 0) { if (s === 0) s = Math.sign(z); else if (Math.sign(z) !== s) return false; }
    }
    return true;
  };
  let n = 0;
  for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) if (inside((i + 0.5) * w / 16, (j + 0.5) * h / 16)) n++;
  return n / 256;
})()`;

const BUFFER = `(() => { const c = document.querySelector('canvas'); const gl = c.getContext('webgl2'); return { w: gl.drawingBufferWidth, h: gl.drawingBufferHeight, lost: gl.isContextLost() }; })()`;

interface Booted {
  page: Page;
  errors: string[];
  frozeAt: number;
  seed: number;
}

async function boot(browser: Browser, label: string): Promise<Booted> {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: DPR });
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(musicOffInitScript(SILENT_AUDIO, { quality: QUALITY }));
  await page.addInitScript(BOOT_FREEZE_INIT_SCRIPT);
  await page.goto(`http://localhost:${port}/?mission=${MISSION_ID}`, { waitUntil: 'load', timeout: 120_000 });
  await dismissDeployGate(page as never, `${TAG}:${label}`, { timeoutMs: 120_000 });
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => (window as unknown as { __lions?: unknown }).__lions !== undefined, null, { timeout: 120_000 });
  const frozeAt = (await page.evaluate('window.__lions.sim.tickCount')) as number;
  await page.evaluate(() => document.fonts.ready);
  const insignia = JSON.parse((await page.evaluate(INSIGNIA_READY_SCRIPT)) as string) as { ready: boolean | null };
  const ir = insigniaReadyRefusal(insignia.ready);
  if (ir !== null) throw new Error(ir);
  // GH-2190: the building wrecks load at a type's first hit now; a key-art frame of a collapse waits for all of them first.
  const wrecks = JSON.parse((await page.evaluate(WRECKS_READY_SCRIPT)) as string) as { ready: boolean | null };
  const wr = wrecksReadyRefusal(wrecks.ready);
  if (wr !== null) throw new Error(wr);
  // The boot tail (the mission's own unit meshes, the deferred buildables and wrecks) lands while the loop is frozen.
  await page.waitForTimeout(8000);
  await page.evaluate(PAGE_KIT);
  const seed = (await page.evaluate('window.__ka.seed()')) as number;
  return { page, errors, frozeAt, seed };
}

// ------------------------------------------------------------------------------------------------------------------ run ----

const port = await claimPort(TAG, 'KEY_ART_PORT', 5241);
fs.mkdirSync(OUT, { recursive: true });
const expectedSeed = simSeedFromSource();
const orders: PlanOrder[] = planOrders(firstLightPlan);
const stopServer = devServerStopper(await ensureDevServer(port, REPO_ROOT, TAG), TAG);
const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(gpuMode) });
let exitCode = 0;
try {
  const gpu = await readUnmaskedRenderer(browser);
  console.log(`[${TAG}] tree ${git('rev-parse', '--short', 'HEAD')}; port ${port}; gpu "${gpu}"; seed ${expectedSeed}; orders ${JSON.stringify(orders)}`);
  if (gpuMode === 'metal' && (!/Metal/.test(gpu) || /SwiftShader/i.test(gpu))) throw new Error(`REFUSED: --gpu=metal but the page reads "${gpu}"`);

  // ---- pass 1: scout
  const scout = await boot(browser, 'scout');
  let log: ScoutLog;
  try {
    if (scout.seed !== expectedSeed) throw new Error(`REFUSED: the page's sim seed is ${scout.seed}, main.ts says ${expectedSeed}`);
    const fr = freezeRefusal(scout.frozeAt, orders);
    if (fr !== null) throw new Error(`REFUSED: ${fr}`);
    await scout.page.evaluate((o) => (window as unknown as { __ka: { setOrders(o: unknown): void } }).__ka.setOrders(o), orders);
    for (let to = 200; to <= SCOUT_MAX_TICKS; to += 200) {
      await scout.page.evaluate(`window.__ka.advance(${to})`);
      const rt = (await scout.page.evaluate('window.__ka.log.resultTick ?? -1')) as number;
      if (rt >= 0 && to >= rt + SCOUT_TAIL_TICKS) break;
      await scout.page.waitForTimeout(20);
    }
    const raw = (await scout.page.evaluate('window.__ka.log')) as Omit<ScoutLog, 'seed' | 'frozeAt' | 'result'> & { resultTick?: number };
    const result = (await scout.page.evaluate('window.__ka.result()')) as string;
    // resultTick: the first sample boundary (at most 10 ticks late) at which the runtime no longer read 'ongoing'.
    log = { ...raw, seed: scout.seed, frozeAt: scout.frozeAt, result, resultTick: raw.resultTick ?? -1 };
    if (scout.errors.length > 0) console.warn(`[${TAG}] scout: ${scout.errors.length} console error(s): ${scout.errors.slice(0, 3).join(' | ')}`);
  } finally {
    await scout.page.close();
  }
  fs.writeFileSync(path.join(OUT, 'scout.json'), JSON.stringify(log) + '\n');
  const plan: BeatPlan = pickBeats(log);
  fs.writeFileSync(path.join(OUT, 'beats.json'), JSON.stringify(plan, null, 2) + '\n');
  console.log(`[${TAG}] scout: ${log.result} at ~tick ${log.resultTick}; ${log.fire.length} fire, ${log.destroyed.length} destroyed, ${log.seen.length} seen, ${log.evacuated.length} evacuated, ${log.stabilised.length} stabilised`);
  for (const b of plan.beats) console.log(`[${TAG}]   ${b.slot} ${b.id.padEnd(20)} tick ${String(b.tick).padStart(5)} (${(b.tick / TICKS_PER_SECOND).toFixed(1)} s) cam ${b.camera.x.toFixed(1)},${b.camera.y.toFixed(1)} z${b.camera.zoom}${b.hud ? ' +HUD' : ''}  ${b.why}`);
  for (const m of plan.missing) console.log(`[${TAG}]   ${m.slot} ${m.id.padEnd(20)} MISSING: ${m.reason}`);
  for (const b of plan.beats) {
    const r = beatRefusal(b, log.frozeAt);
    if (r !== null) throw new Error(`REFUSED: ${r}`);
  }

  if (!SCOUT_ONLY) {
    // ---- pass 2: capture
    const cap = await boot(browser, 'capture');
    const records: Record<string, unknown>[] = [];
    try {
      if (cap.seed !== expectedSeed) throw new Error(`REFUSED: capture seed ${cap.seed} != ${expectedSeed}`);
      const fr = freezeRefusal(cap.frozeAt, orders);
      if (fr !== null) throw new Error(`REFUSED: ${fr}`);
      await cap.page.evaluate((o) => (window as unknown as { __ka: { setOrders(o: unknown): void } }).__ka.setOrders(o), orders);
      const shots: { beat: Beat; hero: boolean }[] = plan.beats.map((b) => ({ beat: b, hero: false }));
      if (plan.hero !== null) shots.push({ beat: plan.hero, hero: true });
      shots.sort((a, b) => a.beat.tick - b.beat.tick || Number(a.hero) - Number(b.hero));
      const errorsBefore = (): number => cap.errors.length;
      for (const { beat, hero } of shots) {
        const now = (await cap.page.evaluate('window.__ka.tick()')) as number;
        if (beat.tick > now) {
          const leadFrom = Math.max(now, beat.tick - LEAD_TICKS);
          await cap.page.evaluate(`window.__ka.advance(${leadFrom})`);
          await cap.page.evaluate(`window.__ka.camera(${beat.camera.x}, ${beat.camera.y}, ${hero ? 1 : beat.camera.zoom})`);
          while (((await cap.page.evaluate('window.__ka.tick()')) as number) < beat.tick) {
            await cap.page.evaluate(`window.__ka.cadenceTick()`);
            await cap.page.waitForTimeout(35); // with the three frames' own time, about one tick of wall clock
          }
        }
        const tick = (await cap.page.evaluate('window.__ka.tick()')) as number;
        if (tick !== beat.tick) throw new Error(`${beat.slot}: at tick ${tick}, wanted ${beat.tick}`);
        const errs0 = errorsBefore();
        const stem = hero ? 'hero-valley-panorama' : `${beat.slot}-${beat.id}`;
        const files: { file: string; hud: boolean }[] = [];
        let camera: { x: number; y: number; zoom: number };
        let coverage: number;
        let buffer: { w: number; h: number; lost: boolean };
        if (hero) {
          await cap.page.setViewportSize(HERO_VIEWPORT);
          await cap.page.waitForTimeout(500);
          await cap.page.evaluate(CHROME(false));
          await cap.page.evaluate(`window.__lions.renderer.setDebugLayerVisible('fog', false)`);
          // The least zoom at which the map's diamond fills the whole frame (the map has no backdrop beyond its edge).
          let z = 0.3;
          for (; z <= 3; z += 0.02) {
            await cap.page.evaluate(`(() => { window.__ka.camera(${beat.camera.x}, ${beat.camera.y}, ${z.toFixed(2)}); window.__lions.renderer.frame(1, 0); })()`);
            if (((await cap.page.evaluate(MAP_COVERAGE)) as number) >= 1) break;
          }
          for (let i = 0; i < 3; i++) await cap.page.evaluate('window.__lions.renderer.frame(1, 0)');
          await cap.page.waitForTimeout(1500); // LOD swaps and late GLBs at the new zoom
          await cap.page.evaluate('window.__lions.renderer.frame(1, 0)');
          buffer = (await cap.page.evaluate(BUFFER)) as typeof buffer;
          if (buffer.w !== HERO_VIEWPORT.width * DPR || buffer.h !== HERO_VIEWPORT.height * DPR || buffer.lost) {
            throw new Error(`hero: drawing buffer ${buffer.w}x${buffer.h}${buffer.lost ? ' (context lost)' : ''}, wanted ${HERO_VIEWPORT.width * DPR}x${HERO_VIEWPORT.height * DPR}`);
          }
          camera = (await cap.page.evaluate('window.__ka.cameraNow()')) as typeof camera;
          coverage = (await cap.page.evaluate(MAP_COVERAGE)) as number;
          await cap.page.screenshot({ path: path.join(OUT, `${stem}.png`) });
          files.push({ file: `${stem}.png`, hud: false });
          await cap.page.evaluate(`window.__lions.renderer.setDebugLayerVisible('fog', true)`);
          await cap.page.setViewportSize(VIEWPORT);
          await cap.page.waitForTimeout(500);
          await cap.page.evaluate(CHROME(true));
        } else {
          await cap.page.evaluate(`window.__ka.camera(${beat.camera.x}, ${beat.camera.y}, ${beat.camera.zoom})`);
          await cap.page.evaluate(CHROME(false));
          camera = (await cap.page.evaluate('window.__ka.cameraNow()')) as typeof camera;
          coverage = (await cap.page.evaluate(MAP_COVERAGE)) as number;
          buffer = (await cap.page.evaluate(BUFFER)) as typeof buffer;
          await cap.page.screenshot({ path: path.join(OUT, `${stem}.png`) });
          files.push({ file: `${stem}.png`, hud: false });
          await cap.page.evaluate(CHROME(true));
          if (beat.hud) {
            await cap.page.screenshot({ path: path.join(OUT, `${stem}-hud.png`) });
            files.push({ file: `${stem}-hud.png`, hud: true });
          }
        }
        const want = hero ? { w: HERO_VIEWPORT.width * DPR, h: HERO_VIEWPORT.height * DPR } : { w: VIEWPORT.width * DPR, h: VIEWPORT.height * DPR };
        for (const f of files) {
          const bytes = fs.readFileSync(path.join(OUT, f.file));
          const sz = pngSize(bytes);
          if (sz.w !== want.w || sz.h !== want.h) throw new Error(`${f.file}: ${sz.w}x${sz.h}, wanted ${want.w}x${want.h}`);
          const errs = cap.errors.slice(errs0);
          records.push({
            slot: beat.slot,
            id: beat.id,
            title: beat.title,
            file: f.file,
            hud: f.hud,
            hero,
            seed: cap.seed,
            tick: beat.tick,
            seconds: beat.tick / TICKS_PER_SECOND,
            camera,
            why: beat.why,
            size: sz,
            drawingBuffer: { w: buffer.w, h: buffer.h },
            mapCoverage: Number(coverage.toFixed(3)),
            fogOfWar: hero ? 'lifted (fog layer hidden)' : 'as the player sees it',
            worldOverlays: f.hud ? 'shown' : 'hidden (overlays, tunnel-xray)',
            playerReachable: !hero,
            staged: false,
            consoleErrors: errs,
            sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
          });
          console.log(`[${TAG}] ${f.file}: tick ${beat.tick}; cam ${camera.x.toFixed(1)},${camera.y.toFixed(1)} z${camera.zoom.toFixed(2)}; map ${Math.round(coverage * 100)}%; ${sz.w}x${sz.h}${errs.length ? `; ${errs.length} console error(s)` : ''}`);
          if (errs.length > 0) exitCode = 1;
        }
      }
      // Step on past the last beat to the scout's last hash, then compare every hash both passes read.
      const hr = hashRefusal(log.hashes, (await cap.page.evaluate('window.__ka.log.hashes')) as Record<number, number>);
      if (hr !== null) throw new Error(`REFUSED: ${hr}`);
      console.log(`[${TAG}] capture pass reproduced the scout pass (sim.hash agrees at every shared 200-tick mark)`);
    } finally {
      await cap.page.close();
    }
    const conditions = {
      mission: MISSION_ID,
      map: 'marj_perimeter',
      timeOfDay: 'dawn (the mission\'s own)',
      seed: expectedSeed,
      plan: 'firstLightPlan (backtest/plans/beit_sahwan.ts), the plan pnpm playtest runs for this mission',
      orders,
      viewport: VIEWPORT,
      heroViewport: HERO_VIEWPORT,
      dpr: DPR,
      quality: QUALITY,
      gpu,
      port,
      tree: git('rev-parse', 'HEAD'),
      branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
      capturedAt: new Date().toISOString(),
      leadIn: `${LEAD_TICKS} ticks at real cadence (one tick, two extra 16.7 ms frames, ~50 ms wall clock) before every frame`,
      relief: 'The mission draws no relief column (its triggers are four commits and one remove); beat 12 is the aftermath.',
    };
    fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ issue: 'GH-2072', conditions, frames: records, missing: plan.missing }, null, 2) + '\n');
    fs.writeFileSync(path.join(OUT, 'sheet.html'), sheetHtml(records, plan, conditions));
    console.log(`[${TAG}] wrote ${records.length} frame(s) to ${OUT}`);
  }
} catch (err) {
  console.error(`[${TAG}] ${(err as Error).message}`);
  exitCode = exitCode || 2;
} finally {
  await browser.close();
  stopServer();
}
process.exit(exitCode);

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sheetHtml(records: readonly Record<string, unknown>[], plan: BeatPlan, conditions: Record<string, unknown>): string {
  const figs = records
    .map((r) => {
      const cam = r.camera as { x: number; y: number; zoom: number };
      return `<figure><img src="${esc(String(r.file))}" loading="lazy"><figcaption><b>${esc(String(r.slot))} ${esc(String(r.title))}${r.hud ? ' (HUD on)' : ''}</b><br>tick ${r.tick} (${Number(r.seconds).toFixed(1)} s), seed ${r.seed}, camera ${cam.x.toFixed(1)}, ${cam.y.toFixed(1)}, zoom ${cam.zoom.toFixed(2)}, map ${Math.round(Number(r.mapCoverage) * 100)}% of frame; fog ${esc(String(r.fogOfWar))}; overlays ${esc(String(r.worldOverlays))}<br>${esc(String(r.why))}</figcaption></figure>`;
    })
    .join('\n');
  const miss = plan.missing.map((m) => `<li><b>${esc(m.slot)} ${esc(m.title)}</b>: ${esc(m.reason)}</li>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>GH-2072 key art: First Light</title>
<style>body{font:14px system-ui;background:#111;color:#ddd;margin:24px}figure{margin:0 0 28px}img{width:100%;height:auto;display:block}figcaption{padding-top:6px;max-width:110ch}code{color:#bbb}</style></head><body>
<h1>GH-2072 key art: First Light (beit_sahwan_breach)</h1>
<p>${esc(String(conditions.gpu))}; ${VIEWPORT.width}x${VIEWPORT.height} CSS at DPR ${DPR} (hero ${HERO_VIEWPORT.width}x${HERO_VIEWPORT.height} at DPR ${DPR}); preset ${QUALITY}; seed ${conditions.seed}; plan ${esc(String(conditions.plan))}; tree <code>${esc(String(conditions.tree))}</code>. In-engine only, no staging. ${esc(String(conditions.relief))}</p>
${miss ? `<h2>Not shot</h2><ul>${miss}</ul>` : ''}
${figs}
</body></html>
`;
}
