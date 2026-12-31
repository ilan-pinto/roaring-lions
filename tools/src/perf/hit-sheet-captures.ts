/**
 * GH-3088: the hit sheet. One house, each weapon (a rifle squad, a 30 mm IFV, a Kornet team, a 120 mm tank, and for
 * GH-3298 a Hellfire and the two RPGs) hitting it through the real renderer, photographed at zoom 1 and zoom 2.5,
 * before and after the branch. A `before` checkout without a row needs this file copied into it.
 *
 *   pnpm hit-sheet:capture -- --label=before --port=5197     (run in a checkout of origin/dev; on a Mac it starts on Metal by itself,
 *                                                            --gpu=swiftshader for the software one, and it refuses to run on a backend it did not ask for)
 *   pnpm hit-sheet:capture -- --label=after  --port=5198     (run in the branch)
 *   (--only=120mm,kornet re-takes just those rows; a long run needs `timeout` of 40 minutes on SwiftShader, about 4 minutes a row)
 *   pnpm hit-sheet:capture -- --label=after --landing     (every 50 ms for 300 ms after each round LANDS, one picture a rung: weapons at the same moment of their own hit)
 *   pnpm hit-sheet:capture -- --label=after --load [--seconds=60]    (the pool and frame-time run: four 120 mm tanks, a house down)
 *   pnpm hit-sheet:capture -- --compose --before=<dir> --after=<dir> --out=<dir>
 *
 * Presentation only, and it plays the two events the sim emits for an aimed round (a `fire` with a `structure`, then
 * the `structureHit` that resolves it) into the renderer by hand, exactly as `ThreeRenderer.building-hit.test.ts`
 * does, rather than staging a garrison and waiting for a unit to pick the house: the sheet judges what a hit DRAWS.
 * The sim is never asked to damage the house. The frame loop is frozen and every frame is pumped by hand, as
 * `atgm-captures.ts` does, and the sim runs in lockstep with the frames (50 ms a tick, 16.7 ms a frame).
 *
 * State the capture conditions with the sheet: GPU backend, resolution, tick. It prints them and writes them to
 * `sheet.json`. SwiftShader and Metal draw the same picture but not the same frame cost, so no cost is read here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { isMain } from '../../is-main.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const VIEWPORT = { width: 1280, height: 720 } as const;
const CROP = { width: 640, height: 400 } as const;
const TICK_MS = 50;
const FRAME_MS = 1000 / 60;
const FIXED = 65536;
const ZOOMS = [1, 2.5] as const;
/** Times after the first round, ms: the hit landing, the cloud, the settled rubble. */
const RUNGS_MS = [150, 600, 2500] as const;
const MAP = 'beit_sahwan_outskirts';
/** `--landing`: pictures this long after the round LANDS (the first impact drawn), every 50 ms for 300 ms, so weapons whose rounds
 *  take different times to arrive are compared at the same moment of their own hit. 50 ms is exactly 3 frames at 60 fps. */
export const LANDING_OFFSETS_MS = [0, 50, 100, 150, 200, 250, 300] as const;
export const landingName = (id: string, zoom: number, offsetMs: number): string => `${id}-z${zoom}-land+${String(offsetMs).padStart(3, '0')}.png`;

export interface HitSubject {
  id: string;
  /** The unit type that fires, and the weapon id it fires. */
  unit: string;
  weapon: string;
  /** Rounds, one every `everyTicks`, starting at tick 0 of the window. */
  rounds: number;
  everyTicks: number;
}

/** The rows of the sheet. A rifle squad fires a second of rounds; the 30 mm fires 1.5 s of bursts; a missile, an RPG
 *  and the tank round are one shot each, which is what they are. */
export const HIT_SUBJECTS: readonly HitSubject[] = [
  { id: 'rifle', unit: 'inf_squad', weapon: 'rifles', rounds: 10, everyTicks: 2 },
  { id: '30mm', unit: 'ifv_namer', weapon: 'cannon_30', rounds: 15, everyTicks: 2 },
  { id: 'kornet', unit: 'atgm_cell', weapon: 'kornet', rounds: 1, everyTicks: 1 },
  { id: '120mm', unit: 'mbt_lavi', weapon: 'gun_120', rounds: 1, everyTicks: 1 },
  { id: 'hellfire', unit: 'heli_peten', weapon: 'hellfire', rounds: 1, everyTicks: 1 },
  { id: 'moto-rpg', unit: 'moto_rpg', weapon: 'rpg', rounds: 1, everyTicks: 1 },
  { id: 'rpg7', unit: 'rpg_team', weapon: 'rpg7', rounds: 1, everyTicks: 1 },
];

/**
 * The backend the run asked for must be the backend it got: `--gpu=metal` (the default on macOS) on a machine whose
 * WebGL renderer is not Metal is a refusal, never a quiet SwiftShader sheet taken for a Metal one. Returns the problem, or null.
 */
export function backendMismatch(backend: 'metal' | 'swiftshader', unmaskedRenderer: string): string | null {
  const metal = /metal/i.test(unmaskedRenderer);
  if (backend === 'metal' && !metal) return `asked for Metal, the browser reports "${unmaskedRenderer}"`;
  if (backend === 'swiftshader' && !/swiftshader/i.test(unmaskedRenderer)) return `asked for SwiftShader, the browser reports "${unmaskedRenderer}"`;
  return null;
}

export function hitSheetHtml(labels: readonly string[], rows: readonly { subject: string; zoom: number; tMs: number; files: Record<string, string> }[]): string {
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const head = labels.map((l) => `<th>${esc(l)}</th>`).join('');
  const body = rows
    .map((r) => `<tr><td>${esc(r.subject)}<br>zoom ${r.zoom}<br>+${r.tMs} ms</td>${labels.map((l) => `<td><img src="${esc(r.files[l] ?? '')}" width="${CROP.width / 2}"></td>`).join('')}</tr>`)
    .join('\n');
  return `<!doctype html><meta charset="utf-8"><title>GH-3088 hit sheet</title><style>body{font:13px sans-serif;background:#111;color:#ddd}td,th{padding:4px;vertical-align:top}img{display:block}</style><table><tr><th></th>${head}</tr>\n${body}</table>\n`;
}

function arg(name: string): string {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : '';
}

interface Lions {
  sim: {
    tick(): unknown[];
    tickCount: number;
    spawn(type: number, side: number, x: number, y: number): number;
    unitTypes: { id: string }[];
    structureTypes: { id: string }[];
    structureCount: number;
    structures: { typeIdx: ArrayLike<number>; cx: ArrayLike<number>; cy: ArrayLike<number>; minX: ArrayLike<number>; maxX: ArrayLike<number>; minY: ArrayLike<number>; maxY: ArrayLike<number> };
    removeFromPlay(id: number): void;
  };
  renderer: {
    frame(n: number, ms: number): void;
    snapshot(): void;
    onEvents(e: unknown[]): void;
    camera: { x: number; y: number; zoom: number };
    worldToScreen(x: number, y: number): { x: number; y: number };
  };
}
type LionsWindow = { __lions: Lions };

async function main(): Promise<void> {
  const { chromium } = await import('playwright');
  const { ensureDevServer, stopDevServer, readUnmaskedRenderer } = await import('../golden-diff/browser');
  const { claimGpuBackend, gpuLaunchArgs } = await import('../ui-review/gpu');
  const { FREEZE_FRAME_LOOP_SCRIPT } = await import('../golden-diff/capture-protocol');
  const { settleScript, parseSettleResult } = await import('./blast-captures');

  if (process.argv.includes('--compose')) {
    const dirs = { before: arg('before'), after: arg('after') };
    const out = arg('out');
    if (!dirs.before || !dirs.after || !out) throw new Error('--compose needs --before=<dir> --after=<dir> --out=<dir>');
    fs.mkdirSync(out, { recursive: true });
    const rows: { subject: string; zoom: number; tMs: number; files: Record<string, string> }[] = [];
    for (const s of HIT_SUBJECTS) for (const zoom of ZOOMS) for (const tMs of RUNGS_MS) {
      const name = `${s.id}-z${zoom}-${String(tMs).padStart(5, '0')}.png`;
      const files: Record<string, string> = {};
      for (const l of ['before', 'after'] as const) {
        fs.copyFileSync(path.join(dirs[l], name), path.join(out, `${l}-${name}`));
        files[l] = `${l}-${name}`;
      }
      rows.push({ subject: s.id, zoom, tMs, files });
    }
    fs.writeFileSync(path.join(out, 'sheet.html'), hitSheetHtml(['before', 'after'], rows));
    console.log(`sheet at ${path.join(out, 'sheet.html')}`);
    return;
  }

  const landing = process.argv.includes('--landing');
  const label = arg('label');
  if (label !== 'before' && label !== 'after') throw new Error('--label=before|after is required');
  const port = await claimPort('hit-sheet-captures', 'HIT_SHEET_PORT', 5197);
  const out = path.join(REPO_ROOT, '.superpowers', 'art-captures', 'hit-sheet', label);
  fs.mkdirSync(out, { recursive: true });
  const server = await ensureDevServer(port, REPO_ROOT, 'hit-sheet-captures');
  if (server === null) {
    console.error(`port ${port} is not ours`);
    process.exitCode = 2;
    return;
  }
  const backend = claimGpuBackend('hit-sheet-captures');
  const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(backend) });
  const notes: string[] = [];
  try {
    const gl = (await readUnmaskedRenderer(browser)).replace(/\|/g, '/');
    const mismatch = backendMismatch(backend, gl);
    if (mismatch !== null) throw new Error(`${mismatch}: no sheet was taken (pass --gpu=swiftshader to take one on purpose)`);
    const env = `${process.platform}-${process.arch} ${gl} ${VIEWPORT.width}x${VIEWPORT.height} dsf1`;
    const page = await browser.newPage({ viewport: { width: VIEWPORT.width, height: VIEWPORT.height }, deviceScaleFactor: 1 });
    await page.addInitScript(musicOffInitScript());
    page.setDefaultTimeout(120_000);
    page.on('pageerror', (err) => console.log('  page error:', err.message));
    page.on('framenavigated', (f) => console.log('  navigated:', f.url()));
    page.on('console', (m) => { if (m.type() === 'error') console.log('  console error:', m.text().slice(0, 200)); });
    // Every subject gets a freshly booted page: a piece of masonry lies 90 s, so a second subject on the same page would be
    // photographed in the first one's rubble.
    const boot = async (): Promise<void> => {
      await page.goto(`http://localhost:${port}/?sandbox=${MAP}&renderer=three`, { waitUntil: 'load' });
      await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined');
      const settle = parseSettleResult(await page.evaluate(settleScript(30_000)));
      notes.push(`settle: ${JSON.stringify(settle)}`);
      await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
      // The shroud off, as a still of the hit and not of the fog (on Metal the house stood in it).
      await page.evaluate(() => (window as unknown as { __lions: { renderer: { setDebugLayerVisible(l: string, v: boolean): void } } }).__lions.renderer.setDebugLayerVisible('fog', false));
    };
    await boot();
    let booted = true;

    // The house: the smallest structure of 4 to 12 tiles wide in both directions, so the whole front fits the crop at
    // zoom 2.5 and the hit lands mid-face. `face` is its east side, the one the shooter stands in front of.
    const houses = await page.evaluate(() => {
      const L = (window as unknown as LionsWindow).__lions;
      const st = L.sim.structures;
      const all: { s: number; id: string; cx: number; cy: number; face: number; area: number }[] = [];
      for (let s = 0; s < L.sim.structureCount; s++) {
        const w = st.maxX[s] - st.minX[s] + 1;
        const h = st.maxY[s] - st.minY[s] + 1;
        if (w < 2 || h < 2 || w > 4 || h > 4) continue;
        all.push({ s, id: L.sim.structureTypes[st.typeIdx[s]].id, cx: st.cx[s] / 65536, cy: st.cy[s] / 65536, face: st.maxX[s] + 1, area: w * h });
      }
      return all.sort((x, y) => x.area - y.area || x.s - y.s);
    });
    const house = houses[0] ?? null;
    if (house === null) throw new Error(`no house on ${MAP}`);
    notes.push(`house #${house.s} (${house.id}) at ${house.cx.toFixed(1)},${house.cy.toFixed(1)}`);

    if (process.argv.includes('--load')) {
      // The pool and frame-time run for the Metal pass: four 120 mm tanks, each at its own house, every one firing at 9
      // rounds a minute with no pause (staggered), for `--seconds` of sim time (default 60); one house is brought down
      // at the half. Prints live masonry pieces and the frame cost (ms) each second, and at the end the p50 and p95.
      const seconds = Number(arg('seconds') || '60');
      const four = houses.slice(0, 4);
      if (four.length < 4) throw new Error(`only ${four.length} houses of 2-4 tiles on ${MAP}`);
      const rows = await page.evaluate(
        async ([hs, secs, tickMs, frameMs, fixed, collapseAt]) => {
          const L = (window as unknown as LionsWindow).__lions;
          const ti = L.sim.unitTypes.findIndex((t) => t.id === 'mbt_lavi');
          if (ti < 0) throw new Error('mbt_lavi is not in this build');
          const tanks = hs.map((h, i) => ({ s: h.s, id: L.sim.spawn(ti, 1, (h.face + 4.5) * fixed, h.cy * fixed), offset: i * 33 }));
          const rr = L.renderer as unknown as { debris: { liveCount: number } | null };
          const costs: number[] = [];
          const perSecond: { t: number; live: number; p95: number }[] = [];
          let acc = 0;
          let done = 0;
          let second: number[] = [];
          const totalTicks = secs * 20;
          const rof = Math.round(1200 / 9);
          const start = L.sim.tickCount;
          while (done < totalTicks) {
            const t0 = performance.now();
            L.renderer.frame(1, frameMs);
            const cost = performance.now() - t0;
            costs.push(cost);
            second.push(cost);
            acc += frameMs;
            while (done < totalTicks && acc >= (done + 1) * tickMs) {
              const evs = L.sim.tick() as unknown[];
              L.renderer.snapshot();
              const tick = L.sim.tickCount;
              const k = tick - start;
              const synth: unknown[] = evs.slice();
              for (const tk of tanks) {
                if ((k + tk.offset) % rof === 0) {
                  synth.push({ kind: 'fire', tick, shooter: tk.id, target: -1, structure: tk.s, weaponId: 'gun_120', pHit: 0, roll: 0, willHit: true, breakdown: { accuracy: 0, rangeFalloff: 0, coverMod: 0, motionMod: 0, stanceMod: 0 } });
                  synth.push({ kind: 'structureHit', tick, structure: tk.s, by: tk.id, damage: 65536, hpLeft: 65536 * 1000 });
                }
              }
              if (k === Math.floor(totalTicks * collapseAt)) (L.sim as unknown as { debugDamageStructure(id: number, eighths: number): void }).debugDamageStructure(tanks[0].s, 0);
              L.renderer.onEvents(synth);
              done++;
              if (done % 20 === 0) {
                second.sort((a, b) => a - b);
                perSecond.push({ t: done / 20, live: rr.debris?.liveCount ?? -1, p95: second[Math.floor(second.length * 0.95)] ?? 0 });
                second = [];
              }
            }
          }
          costs.sort((a, b) => a - b);
          return { perSecond, p50: costs[Math.floor(costs.length * 0.5)], p95: costs[Math.floor(costs.length * 0.95)], frames: costs.length };
        },
        [four, seconds, TICK_MS, FRAME_MS, FIXED, 0.5] as const
      );
      const peak = Math.max(...rows.perSecond.map((r) => r.live));
      console.log(`conditions: ${env}`);
      console.log(rows.perSecond.map((r) => `t=${r.t}s live=${r.live} frame p95=${r.p95.toFixed(1)}ms`).join('\n'));
      console.log(`4 Lavis x ${seconds} s, one house down at the half: peak live pieces ${peak} of the pool, frame cost p50 ${rows.p50.toFixed(1)} ms, p95 ${rows.p95.toFixed(1)} ms over ${rows.frames} frames`);
      fs.writeFileSync(path.join(out, 'load.json'), JSON.stringify({ env, seconds, peak, ...rows }, null, 2) + '\n');
      await page.close();
      return;
    }
    const only = arg('only').split(',').filter((x) => x.length > 0);
    for (const sub of HIT_SUBJECTS) {
      if (only.length > 0 && !only.includes(sub.id)) continue;
      if (!booted) await boot();
      booted = false;
      // A shooter east of the house, four and a half tiles off its east face, on its own ground. Spawned for the window, removed after it.
      const shooter = await page.evaluate(
        ([unit, hx, hy, fixed]) => {
          const L = (window as unknown as LionsWindow).__lions;
          const ti = L.sim.unitTypes.findIndex((t) => t.id === unit);
          if (ti < 0) return -1;
          return L.sim.spawn(ti, 1, (hx + 4.5) * fixed, hy * fixed);
        },
        [sub.unit, house.face, house.cy, FIXED] as const
      );
      if (shooter < 0) {
        notes.push(`${sub.id}: ${sub.unit} is not in this build -- subject skipped`);
        process.exitCode = 1;
        continue;
      }
      const firstTick = await page.evaluate(() => (window as unknown as LionsWindow).__lions.sim.tickCount + 1);
      if (landing) {
        // The first impact drawn at the building (a wall burst, a face puff, a missile's blast) is the round's landing:
        // wrap the three entries the renderer draws one through and flag the first, read by the pump above.
        await page.evaluate(() => {
          const R = (window as unknown as { __lions: { renderer: Record<string, unknown> } }).__lions.renderer;
          (window as unknown as { __hitLanded: boolean }).__hitLanded = false;
          for (const name of ['spawnBuildingHitFx', 'spawnFacePuff', 'spawnMissileImpactFx']) {
            const orig = (R[name] as (...a: unknown[]) => unknown).bind(R);
            R[name] = (...a: unknown[]) => {
              (window as unknown as { __hitLanded: boolean }).__hitLanded = true;
              return orig(...a);
            };
          }
        });
      }
      let pumped = 0;
      const rungs: { name: (id: string, zoom: number) => string; step: number; untilLanded: boolean; label: string }[] = landing
        ? LANDING_OFFSETS_MS.map((off, i) => ({
            name: (id, zoom) => landingName(id, zoom, off), step: i === 0 ? 4000 : off - LANDING_OFFSETS_MS[i - 1], untilLanded: i === 0, label: `land+${off}`,
          }))
        : RUNGS_MS.map((tMs) => {
            const step = tMs - pumped;
            pumped = tMs;
            return { name: (id: string, zoom: number) => `${id}-z${zoom}-${String(tMs).padStart(5, '0')}.png`, step, untilLanded: false, label: `+${tMs}` };
          });
      for (const rung of rungs) {
        const step = rung.step;
        await page.evaluate(
          ([ms, startTick, sh, hs, wid, rounds, every, tickMs, frameMs, untilLanded]) => {
            const L = (window as unknown as LionsWindow).__lions;
            let acc = 0;
            let done = 0;
            const total = Math.floor(ms / tickMs);
            const frames: number[] = [];
            for (let left = ms; left > 0; left -= frameMs) frames.push(Math.min(frameMs, left));
            for (const f of frames) {
              if (untilLanded && (window as unknown as { __hitLanded?: boolean }).__hitLanded === true) break;
              L.renderer.frame(1, f);
              acc += f;
              while (done < total && acc >= (done + 1) * tickMs) {
                const evs = L.sim.tick() as unknown[];
                L.renderer.snapshot();
                const tick = L.sim.tickCount;
                const k = tick - startTick;
                const synth: unknown[] = evs.slice();
                if (k >= 0 && k % every === 0 && k / every < rounds) {
                  synth.push({ kind: 'fire', tick, shooter: sh, target: -1, structure: hs, weaponId: wid, pHit: 0, roll: 0, willHit: true, breakdown: { accuracy: 0, rangeFalloff: 0, coverMod: 0, motionMod: 0, stanceMod: 0 } });
                  synth.push({ kind: 'structureHit', tick, structure: hs, by: sh, damage: 65536, hpLeft: 65536 * 1000 });
                }
                L.renderer.onEvents(synth);
                done++;
              }
            }
          },
          [step, firstTick, shooter, house.s, sub.weapon, sub.rounds, sub.everyTicks, TICK_MS, FRAME_MS, rung.untilLanded] as const
        );
        for (const zoom of ZOOMS) {
          const at = await page.evaluate(
            ([x, y, z]) => {
              const L = (window as unknown as LionsWindow).__lions;
              L.renderer.camera.x = x;
              L.renderer.camera.y = y;
              L.renderer.camera.zoom = z;
              L.renderer.frame(1, 0);
              return L.renderer.worldToScreen(x, y);
            },
            [house.face - 0.5, house.cy, zoom] as const
          );
          const clip = {
            x: Math.min(Math.max(0, at.x - CROP.width / 2), VIEWPORT.width - CROP.width),
            y: Math.min(Math.max(0, at.y - CROP.height / 2 - 40), VIEWPORT.height - CROP.height),
            width: CROP.width,
            height: CROP.height,
          };
          await page.screenshot({ path: path.join(out, rung.name(sub.id, zoom)), clip });
        }
      }
      await page.evaluate(
        ([id]) => {
          (window as unknown as LionsWindow).__lions.sim.removeFromPlay(id);
        },
        [shooter] as const
      );
      console.log(`${label}: ${sub.id} done`);
    }
    const tick = await page.evaluate(() => (window as unknown as LionsWindow).__lions.sim.tickCount);
    fs.writeFileSync(path.join(out, 'sheet.json'), JSON.stringify({ label, env, port, map: MAP, house, tick, zooms: ZOOMS, rungsMs: landing ? LANDING_OFFSETS_MS : RUNGS_MS, landing, notes }, null, 2) + '\n');
    console.log(`conditions: ${env}, tick ${tick}`);
    await page.close();
  } finally {
    await browser.close();
    stopDevServer(server, 'hit-sheet-captures');
  }
  console.log(`captures at ${out}`);
}

const invokedDirectly = isMain(import.meta.url, process.argv[1]);
if (invokedDirectly) {
  main().then(
    () => process.exit(process.exitCode ?? 0),
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    }
  );
}
