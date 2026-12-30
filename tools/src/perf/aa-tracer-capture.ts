/**
 * GH-941: the KDF autocannon (`ifv_namer`, left) and the Sarim AA gun truck
 * (`gun_truck`, right) firing in one frame, so the two tracers are judged under
 * the same light, camera and bloom.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/aa-tracer-capture.ts --label=after --port=5251 --gpu=metal [--pair=aa|mg|rifle]
 *
 * Method: the frame loop is frozen, and the sim, the renderer snapshot and the
 * event hand-off are stepped by hand in lockstep (20 Hz ticks, three 16 ms
 * frames a tick), exactly as `grenade-captures.ts` does. Both scenes are staged
 * far enough apart that neither shooter ever sees the other's target. Output
 * goes to `--out=<dir>` (default `.superpowers/art-captures/aa-tracers/<label>` under the repo root).
 *
 * Hero moment C2 (docs/art/hero-moments.md, "Capture requests"), every option absent-means-today:
 *   --tod=dawn|day|dusk|night        the sandbox light (`&tod=`), appended to the page URL
 *   --pair=tank                      a Lavi duel at 7 tiles (`mbt_lavi` against `mbt_lavi_camo`, both armed)
 *   --burst=0,60,150                 instead of "every tick with a round up on both sides": the first `fire`
 *                                    event is rung zero, and a photograph is taken at each offset (ms) after it,
 *                                    the sim ticking every 50 ms in step with 10 ms frames, as a running game does
 *   --zoom=<z>                       the camera zoom (absent: whatever the sandbox booted with)
 *   --row=<y>                        stage every scene on this map row instead of its own (absent: today's y=4,
 *                                    which puts the map's dark north edge in a zoom-2 frame; rows 6-7 are open
 *                                    end to end on beit_sahwan_outskirts)
 *   --scene=<name>                   stage only that scene of the pair (`kdf`, `enemy`; `duel` for `tank`), so the
 *                                    camera centres on one exchange (absent: every scene, today's framing)
 *   With --burst the HUD is taken off the page (`hideHudExceptCanvas`): a hero frame is a picture of the world.
 *   --quality= --dpr= --viewport=    `hero-capture-conditions.ts`
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HERO_PIN_TICK,
  conditionsLine,
  parseBurst,
  parseCaptureConditions,
  parseTod,
  pinLine,
  pinTickScript,
  videoSeed,
  type PinResult,
} from './hero-capture-conditions';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';

const VIEWPORT = { width: 1400, height: 900 } as const;
const SETTLE_VIEWPORT = { width: 320, height: 200 } as const;
const FIXED = 65536;
const TICK_MS = 50;
const FRAMES_PER_TICK = 3;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
/** Under the repo root's `.superpowers` (git-ignored), as atgm-captures.ts and support-captures.ts do, never a path on one machine (GH-2448). */
const OUT_ROOT = path.join(REPO_ROOT, '.superpowers', 'art-captures', 'aa-tracers');
const MAP = 'beit_sahwan_outskirts';

/** One staged firing pair. `side` is the SHOOTER's; the target is the other. */
interface Scene {
  name: string;
  shooter: string;
  target: string;
  side: 0 | 1;
  x: number;
  y: number;
  gap: number;
}
/** `--pair=aa` (default, GH-941): KDF autocannon vs Sarim AA gun. `mg` and `rifle`: the same
 *  exchange for the machine-gun and rifle streaks (the lead's follow-up, 1 Nov). */
const PAIRS: Record<string, readonly Scene[]> = {
  aa: [
    { name: 'kdf', shooter: 'ifv_namer', target: 'digger_crew', side: 0, x: 4, y: 4, gap: 7 },
    { name: 'enemy', shooter: 'gun_truck', target: 'veh_ambulance', side: 1, x: 24, y: 4, gap: 7 },
  ],
  mg: [
    { name: 'kdf', shooter: 'apc_eitan', target: 'digger_crew', side: 0, x: 4, y: 4, gap: 6 },
    { name: 'enemy', shooter: 'technical', target: 'veh_ambulance', side: 1, x: 24, y: 4, gap: 6 },
  ],
  rifle: [
    { name: 'kdf', shooter: 'inf_squad', target: 'digger_crew', side: 0, x: 4, y: 4, gap: 6 },
    { name: 'enemy', shooter: 'sarim_rifles', target: 'veh_ambulance', side: 1, x: 24, y: 4, gap: 6 },
  ],
  /** C2's tank duel: one scene, both hulls armed, 7 tiles apart. The roster's only tanks are the two Lavis. */
  tank: [{ name: 'duel', shooter: 'mbt_lavi', target: 'mbt_lavi_camo', side: 0, x: 4, y: 4, gap: 7 }],
};

let SCENES: readonly Scene[] = PAIRS.aa;

interface SimEvent { kind: string; weaponId?: string; shooter?: number; target?: number }
interface LionsWindow {
  __lions: {
    renderer: {
      camera: { x: number; y: number; zoom: number };
      frame(alpha: number, dtMs: number): void;
      snapshot(): void;
      onEvents(events: unknown[]): void;
      worldToScreen(x: number, y: number): { x: number; y: number };
      bolts?: { kind: string; side: number; t: number; duration: number }[];
      meshUnitTemplates?: Map<string, unknown>;
      vehicleMeshTemplates?: Map<string, unknown>;
      failedMeshTypes?(): ReadonlySet<string>;
    };
    sim: {
      tickCount: number;
      unitTypes: { id: string }[];
      state: { alive: Int8Array | Uint8Array };
      spawn(typeIdx: number, side: number, x: number, y: number): number;
      tick(): SimEvent[];
      hash(): number;
      removeFromPlay(id: number): void;
    };
    step(n: number): void;
  };
}

function arg(name: string): string {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : '';
}

const BURST_FRAME_MS = 10;

async function main(): Promise<void> {
  const { chromium } = await import('playwright');
  const { ensureDevServer, stopDevServer, readUnmaskedRenderer } = await import('../golden-diff/browser');
  const { FREEZE_FRAME_LOOP_SCRIPT, hideHudExceptCanvas } = await import('../golden-diff/capture-protocol');
  const { settleScript, parseSettleResult, settleLine } = await import('./blast-captures');

  const label = arg('label') || 'after';
  const pair = arg('pair') || 'aa';
  if (PAIRS[pair] === undefined) throw new Error(`--pair=${pair}: one of ${Object.keys(PAIRS).join(', ')}`);
  SCENES = PAIRS[pair];
  const gpu = arg('gpu') || 'metal';
  const cond = parseCaptureConditions(process.argv.slice(2), { viewport: VIEWPORT });
  const vp = cond.viewport;
  const tod = parseTod(arg('tod'));
  const burst = parseBurst(arg('burst'));
  const sceneArg = arg('scene');
  if (sceneArg !== '') {
    const one = SCENES.filter((sc) => sc.name === sceneArg);
    if (one.length === 0) throw new Error(`--scene=${sceneArg}: one of ${SCENES.map((sc) => sc.name).join(', ')}`);
    SCENES = one;
  }
  const rowArg = arg('row');
  if (rowArg !== '') {
    const row = Number(rowArg);
    if (!Number.isInteger(row) || row < 0) throw new Error(`--row=${rowArg}: a map row (a non-negative integer)`);
    SCENES = SCENES.map((sc) => ({ ...sc, y: row }));
  }
  const zoomArg = arg('zoom');
  const zoom = zoomArg === '' ? null : Number(zoomArg);
  if (zoom !== null && !(zoom > 0)) throw new Error(`--zoom=${zoomArg}: a positive number`);
  const port = await claimPort('aa-tracer-capture', 'AA_TRACER_CAPTURE_PORT', 5251);
  if (port === 5177 || port === 5173) throw new Error(`port ${port} is someone else's`);
  const out = arg('out') || path.join(OUT_ROOT, label);
  fs.mkdirSync(out, { recursive: true });
  const server = await ensureDevServer(port, REPO_ROOT, 'aa-tracer-capture');
  if (server === null) {
    console.error(`port ${port} is not ours`);
    process.exitCode = 2;
    return;
  }
  const browser = await chromium.launch({
    headless: true,
    args: gpu === 'metal' ? ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle', '--enable-gpu-rasterization', '--disable-gpu-sandbox'] : [],
  });
  const notes: string[] = [`load ${os.loadavg().map((n) => n.toFixed(2)).join('/')} on ${os.cpus().length} cpus`];
  try {
    const gl = (await readUnmaskedRenderer(browser)).replace(/\|/g, '/');
    if (gpu === 'metal' && !/Metal/i.test(gl)) throw new Error(`asked for Metal, got "${gl}"`);
    notes.push(`${process.platform}-${process.arch} ${gl} ${vp.width}x${vp.height} dsf${cond.dpr}, port ${port}, ?sandbox=${MAP}${tod === null ? '' : `&tod=${tod}`}`);
    if (cond.quality !== null || tod !== null || burst !== null || zoom !== null) {
      notes.push(`hero conditions: ${conditionsLine(cond)}; tod ${tod ?? 'sandbox default'}; zoom ${zoom ?? 'sandbox default'}; burst ${burst === null ? 'off' : burst.join('/') + ' ms'}`);
    }
    const page = await browser.newPage({ viewport: { ...SETTLE_VIEWPORT }, deviceScaleFactor: cond.dpr });
    await page.addInitScript(musicOffInitScript({}, videoSeed(cond)));
    page.setDefaultTimeout(120_000);
    page.on('pageerror', (err) => console.log('  page error:', err.message));
    await page.goto(`http://localhost:${port}/?sandbox=${MAP}${tod === null ? '' : `&tod=${tod}`}`, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined');
    await page.evaluate(() => document.fonts.ready);
    notes.push(settleLine(MAP, parseSettleResult(await page.evaluate(settleScript(30_000)))));

    // Warm-up before the freeze: the unit GLBs load late, through a 1 Hz sweep.
    const types = [...new Set(SCENES.flatMap((s) => [s.shooter, s.target]))];
    const warm = await page.evaluate(
      async ([ids, fixed]) => {
        const L = (window as unknown as LionsWindow).__lions;
        const spawned: number[] = [];
        let k = 0;
        for (const id of ids) {
          const ti = L.sim.unitTypes.findIndex((t) => t.id === id);
          if (ti < 0) throw new Error(`${id} not in this build`);
          spawned.push(L.sim.spawn(ti, k % 2, (4 + 2 * k++) * fixed, 3 * fixed));
        }
        L.step(20);
        // Off the field after EXACTLY those 20 ticks, not after the wall-time wait below: a body whose life is a fixed
        // number of ticks leaves the same state behind in every run, which the --burst pin's hash then witnesses.
        // Its type's load was started by the app's 1 Hz roster check inside `step`, and carries on without it.
        for (const id of spawned) if (L.sim.state.alive[id] === 1) L.sim.removeFromPlay(id);
        const t0 = performance.now();
        let missing: string[] = ids.slice();
        while (performance.now() - t0 < 60000) {
          const vk = [...(L.renderer.vehicleMeshTemplates?.keys() ?? [])];
          missing = ids.filter((i) => !(L.renderer.meshUnitTemplates?.has(i) ?? false) && !vk.some((k) => k === i || k.startsWith(i + ':') || k.startsWith(i + '|')));
          if (missing.length === 0) break;
          await new Promise((r) => setTimeout(r, 250));
        }
        const failed = [...(L.renderer.failedMeshTypes?.() ?? [])];
        L.renderer.frame(1, 0);
        return { missing, failed, ms: Math.round(performance.now() - t0) };
      },
      [types, FIXED] as const
    );
    notes.push(`mesh warm-up: missing [${warm.missing.join(',')}], failed [${warm.failed.join(',')}], ${warm.ms} ms`);
    if (warm.missing.length > 0 || warm.failed.length > 0) throw new Error(`REFUSED: ${notes[notes.length - 1]}`);

    await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
    await page.setViewportSize({ ...vp });
    await page.waitForFunction(
      ([w, h]) => {
        const c = document.querySelector('canvas');
        return c !== null && c.clientWidth === w && c.clientHeight === h;
      },
      [vp.width, vp.height] as const
    );

    // C2 (`--burst`): stage at an absolute tick, so two runs stage the same world (`HERO_PIN_TICK`). The page's own
    // loop ticked on wall time through the settle and the warm-up: the "before" set's dawn DShK first fired on tick
    // 78 in one run and 79 in the other. Without --burst, today's staging, unpinned.
    if (burst !== null) {
      const pin = (await page.evaluate(pinTickScript(HERO_PIN_TICK))) as PinResult;
      notes.push(pinLine(pin, HERO_PIN_TICK));
      if (!pin.ok) throw new Error(notes[notes.length - 1]);
    }

    // Clear the sandbox's own task force so nothing else fires into the frame.
    const staged = await page.evaluate(
      ([scenes, fixed, z]) => {
        const L = (window as unknown as LionsWindow).__lions;
        const n = L.sim.state.alive.length;
        for (let i = 0; i < n; i++) if (L.sim.state.alive[i] === 1) L.sim.removeFromPlay(i);
        const ids: { name: string; shooter: number; target: number }[] = [];
        (window as unknown as { __aaScenes: unknown }).__aaScenes = ids;
        for (const s of scenes) {
          const si = L.sim.unitTypes.findIndex((t) => t.id === s.shooter);
          const ti = L.sim.unitTypes.findIndex((t) => t.id === s.target);
          const shooter = L.sim.spawn(si, s.side, s.x * fixed, s.y * fixed);
          const target = L.sim.spawn(ti, 1 - s.side, (s.x + s.gap) * fixed, s.y * fixed);
          ids.push({ name: s.name, shooter, target });
        }
        const mid = scenes.reduce((a, s) => a + s.x + s.gap / 2, 0) / scenes.length;
        const cam = L.renderer.camera;
        cam.x = mid;
        cam.y = scenes[0].y;
        if (z !== null) cam.zoom = z;
        L.renderer.frame(1, 0);
        return { ids, zoom: cam.zoom, mid, tick: L.sim.tickCount, hash: L.sim.hash() >>> 0 };
      },
      [SCENES, FIXED, zoom] as const
    );
    notes.push(
      `staged ${JSON.stringify(staged.ids)}; camera zoom ${staged.zoom}, centred x=${staged.mid}` +
        (burst === null ? '' : `; at tick ${staged.tick}, state hash ${staged.hash.toString(16).padStart(8, '0')}`)
    );
    console.log(notes.join('\n'));

    const frames: string[] = [];
    let firstFire = -1;
    if (burst !== null) {
      await page.evaluate(hideHudExceptCanvas);
      // C2: tick (three frames a tick, as below) until the first `fire`; that tick's events are handed over and
      // rung zero is presented at zero elapsed time, so the muzzle is age 0. Then 10 ms frames, ticking at every
      // 50 ms of sim time, photographed at each offset.
      const fire = await page.evaluate(
        ([ticks, frameMs, cap]) => {
          const L = (window as unknown as LionsWindow).__lions;
          for (let n = 0; n < cap; n++) {
            const ev = L.sim.tick();
            L.renderer.snapshot();
            L.renderer.onEvents(ev);
            const fires = ev.filter((e) => e.kind === 'fire');
            if (fires.length > 0) {
              L.renderer.frame(1, 0);
              return { tick: L.sim.tickCount, fires: fires.map((e) => e.weaponId ?? '') };
            }
            for (let f = 0; f < ticks; f++) L.renderer.frame((f + 1) / ticks, frameMs);
          }
          return null;
        },
        [FRAMES_PER_TICK, TICK_MS / FRAMES_PER_TICK, 400] as const
      );
      if (fire === null) throw new Error('REFUSED: no shooter fired in 400 ticks -- nothing to photograph');
      firstFire = fire.tick;
      notes.push(`burst rung zero: tick ${fire.tick}, fire ${fire.fires.join(', ')}`);
      let at = 0;
      let sinceTick = 0;
      for (const ms of burst) {
        const r = await page.evaluate(
          ([from, to, step, tickMs, since0]) => {
            const L = (window as unknown as LionsWindow).__lions;
            let since = since0;
            for (let t = from; t < to; t += step) {
              const dt = Math.min(step, to - t);
              since += dt;
              if (since >= tickMs) {
                since -= tickMs;
                const ev = L.sim.tick();
                L.renderer.snapshot();
                L.renderer.onEvents(ev);
              }
              L.renderer.frame(Math.min(1, since / tickMs), dt);
            }
            const bolts = L.renderer.bolts ?? [];
            return { tick: L.sim.tickCount, since, bolts: bolts.filter((b) => b.t >= 0).map((b) => `${b.kind}/s${b.side}`) };
          },
          [at, ms, BURST_FRAME_MS, TICK_MS, sinceTick] as const
        );
        at = ms;
        sinceTick = r.since;
        const file = `${pair}-${label}${tod === null ? '' : `-${tod}`}${cond.quality === null ? '' : `-${cond.quality}`}-burst${String(ms).padStart(4, '0')}ms.png`;
        await page.screenshot({ path: path.join(out, file) });
        frames.push(`${file}: +${ms} ms after the fire tick, sim tick ${r.tick}, rounds up ${r.bolts.join(' ') || 'none'}`);
      }
    }
    // Run: step, and photograph every tick that has a round up in BOTH scenes.
    for (let n = 1; n <= (burst === null ? 160 : 0); n++) {
      const r = await page.evaluate(
        ([ticks, frameMs, scenes, fixed]) => {
          const L = (window as unknown as LionsWindow).__lions;
          const ids = (window as unknown as { __aaScenes: { name: string; shooter: number; target: number }[] }).__aaScenes;
          // A target that dies is replaced where it stood, so the shooter keeps firing.
          for (let k = 0; k < ids.length; k++) {
            if (L.sim.state.alive[ids[k].target] !== 1) {
              const sc = scenes[k];
              const ti = L.sim.unitTypes.findIndex((t) => t.id === sc.target);
              ids[k].target = L.sim.spawn(ti, 1 - sc.side, (sc.x + sc.gap) * fixed, sc.y * fixed);
            }
          }
          const ev = L.sim.tick();
          L.renderer.snapshot();
          L.renderer.onEvents(ev);
          for (let f = 0; f < ticks; f++) L.renderer.frame((f + 1) / ticks, frameMs);
          const bolts = L.renderer.bolts ?? [];
          return {
            tick: L.sim.tickCount,
            fires: ev.filter((e) => e.kind === 'fire').map((e) => e.weaponId ?? ''),
            bolts: bolts.filter((b) => b.t >= 0).map((b) => `${b.kind}/s${b.side}`),
          };
        },
        [FRAMES_PER_TICK, TICK_MS / FRAMES_PER_TICK, SCENES, FIXED] as const
      );
      if (r.fires.length > 0 && firstFire < 0) firstFire = r.tick;
      const sides = new Set(r.bolts.map((b) => b.split('/')[1]));
      if (firstFire >= 0 && sides.has('s0') && sides.has('s1') && frames.length < 14) {
        const file = `${pair}-${label}-t${String(r.tick).padStart(4, '0')}.png`;
        await page.screenshot({ path: path.join(out, file) });
        frames.push(`${file}: ${r.bolts.join(' ')}`);
      }
      if (frames.length >= 14) break;
    }
    notes.push(`first fire at tick ${firstFire}`, ...frames);
    await page.close();
  } finally {
    await browser.close();
    stopDevServer(server, 'aa-tracer-capture');
  }
  fs.writeFileSync(path.join(out, 'notes.txt'), notes.join('\n') + '\n');
  console.log(notes.join('\n'));
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  }
);
