/**
 * GH-2332 (part of GH-2182): REPORT-ONLY. On a WebGPU node boot, does a gear set grown past the state table's first 16 rows draw
 * every moving hull? `vehicle-instances.ts`'s `GearStateTable` starts at 16 rows and, when a frame needs more, disposes its ONE
 * texture object and gives it a larger image. On the node path the twin's `textureLoad` holds that object, so the question is whether
 * three's WebGPU backend rebuilds the texture and every bind group that held the old one. A bind group left on the old 16-row
 * storage would read rows 16 and up out of bounds: those hulls would draw no wheel turn and no tread.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/gear-rows-probe.ts --out-dir=<dir> [--port=5188] [--hw=metal|swiftshader]
 *       [--falsify=no-dispose]
 *
 * The staging, on `?sandbox=tel_marum&gpu=webgpu` (its flat open basin, x 6-31, y 34-47), with the frame loop frozen and every
 * frame pumped by hand (`running-gear-captures.ts`'s hand-ticking):
 *  1. 20 `ifv_namer` (road wheels and tracks: the largest running-gear A/B of the four captured types) in a 4 x 5 grid, plus one
 *     PARKED Namer, the control. All are one type and one team, so their gear parts share gear sets.
 *  2. ONE hull moves first, so the table is uploaded at 16 rows and its bind groups are built and cached against that texture.
 *  3. The other 19 then move, so the table grows mid-run (the case the issue names).
 *  4. After 24 ticks of cruise, the running-gear debug layer's A/B at zero elapsed time: the frame as drawn, then the same frame
 *     with the layer hidden (every row rewritten to the rest pose and no tread). A hull whose row is READ changes; a hull reading
 *     the stale texture out of bounds draws zeros both times and changes by 0 px. Each hull's crop is diffed on its own.
 *  5. Then once per gear set, an A/B with ONLY that set's rows POISONED (a patch on the page's table instance, after its own write):
 *     every wheel turned half a revolution, the row's 3x3 scaled 20 times (so a wheel vertex's displacement is thrown far off the
 *     hull) and the tread's amplitude set to 50. A row the GPU reads changes its hull's crop by far more than the rest pose would; a
 *     row read out of bounds (zeros) changes nothing. So each (hull, row) pair is shown read on its own: a hull has one row per gear
 *     part, and the layer A/B alone could pass on one of them (the Namer's first gear part barely shows at rest-vs-turning at zoom 1).
 *  The pixels that differ between two repaints of the same frame are UNSTABLE and every crop diff skips them (`webgpu-banding-probe`).
 *
 * REFUSES (exit 2): a backend that is not node-webgpu; the table not at 16 rows (with rows in use) before the growth, or not past
 * 16 after it; a console GPUValidationError or destroyed-texture message; the debug layer's count not equal to the 20 movers; a
 * moving hull whose crop changed by 0 px, or any one of its rows that changes nothing when only its set is at rest (named); the parked
 * control changing at all; two repaints of the same frame differing; a canvas read back black.
 * `--falsify=no-dispose` makes the growth skip its `texture.dispose()` (an instance patch in the page, no render code changed),
 * so three keeps the 16-row storage: the run MUST refuse, which is how the check is watched going red.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { bootFreezeScriptFor, FREEZE_FRAME_LOOP_SCRIPT } from '../golden-diff/capture-protocol';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { resolveCensusGpu } from './bloom-census-args';
import { RG_MATRIX_TEXEL, RG_MAX_WHEELS, RG_STATE_FLOATS, RG_TRACK_TEXEL } from '../../../packages/render/src/three/units/running-gear';

const TAG = 'gear-rows-probe';
const args = process.argv.slice(2);
const arg = (n: string, d: string): string => (args.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = path.resolve(arg('out-dir', ''));
const FALSIFY = arg('falsify', '');
const HW = arg('hw', process.platform === 'darwin' ? 'metal' : 'swiftshader');

const MAP = 'tel_marum';
const TYPE = 'ifv_namer';
/** The movers: 4 columns x 5 rows, 4 tiles and 3 tiles apart, each ordered 5 tiles east along its own row. */
const COLS = [7, 11, 15, 19];
const ROWS = [35, 38, 41, 44, 47];
const MOVE_TILES = 5;
const CONTROL: readonly [number, number] = [29, 41];
const FIRST_TABLE_ROWS = 16;
const FIRST_MOVER_TICKS = 12;
const CRUISE_TICKS = 24;
const FRAME_MS = 1000 / 60;
const TICK_MS = 1000 / 20;
const FIXED = 65536;
const VIEWPORT = { width: 1400, height: 900 } as const;
const SETTLE_VIEWPORT = { width: 320, height: 200 } as const;
const BAD_CONSOLE = [/GPUValidationError/i, /Destroyed texture/i, /validation/i];

function refuse(msg: string): never {
  console.error(`${TAG}: REFUSED: ${msg}`);
  process.exit(2);
}
if (args.find((a) => a.startsWith('--out-dir=')) === undefined) refuse('--out-dir=<dir> is required');
if (FALSIFY !== '' && FALSIFY !== 'no-dispose') refuse(`--falsify=${FALSIFY}: expected no-dispose`);
mkdirSync(OUT, { recursive: true });

interface HullReading {
  id: number;
  role: 'mover' | 'control';
  /** Screen centre, CSS px. */
  x: number;
  y: number;
  /** The state-table rows this hull's gear parts read (empty for a hull not in a gear set). */
  rows: number[];
  /** The whole layer's A/B on this hull's crop. */
  changedPixels: number;
  meanAbsDelta: number;
  /** Per table row of this hull: the crop's change when ONLY that row's gear set is POISONED (see step 5). */
  perRow: { row: number; changedPixels: number }[];
}

const port = await claimPort(TAG, 'GEAR_ROWS_PROBE_PORT', 5188);
const startedAt = new Date().toISOString();
const stop = devServerStopper(await ensureDevServer(port, ROOT, TAG), TAG);
const gpu = resolveCensusGpu(['--gpu=webgpu', `--hw=${HW}`], process.platform);
const browser = await chromium.launch(gpu.launchArgs.length === 0 ? { headless: true } : { headless: true, args: gpu.launchArgs });
const consoleLines: string[] = [];
let boot: { kind: string; adapter: string } | undefined;
let before: { height: number; rows: number } | undefined;
let after:
  | { height: number; rows: number; gearSets: number; layerCount: number; moving: number; others: number[]; zoom: number; tick: number; canvas: string; repaintChangedPixels: number }
  | undefined;
let hulls: HullReading[] | undefined;
let shotAfter0Black: boolean | undefined;
try {
  const page = await browser.newPage({ viewport: { ...SETTLE_VIEWPORT }, deviceScaleFactor: 1 });
  await page.addInitScript(musicOffInitScript());
  // tsx names the arrow functions inside a page.evaluate body with its `__name` helper, which the page does not have.
  await page.addInitScript('window.__name = (f) => f;');
  // The node arm's freeze: the app's own flag, so the loop runs no tick and draws no frame but rAF stays native (the node passes redraw
  // once per frameId, which advances on the renderer's own rAF: a stubbed rAF would freeze the canvas too).
  await page.addInitScript(bootFreezeScriptFor('webgpu'));
  page.setDefaultTimeout(180_000);
  page.on('pageerror', (e) => consoleLines.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleLines.push(m.text());
  });
  await page.goto(`http://localhost:${port}/?sandbox=${MAP}&gpu=webgpu`, { waitUntil: 'load' });
  await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined');
  await page.waitForTimeout(2500);
  await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
  await page.setViewportSize({ ...VIEWPORT });

  boot = await page.evaluate(() => {
    const r = (window as unknown as { __lions: { renderer: { backendInfo(): { kind: string; adapter: string } } } }).__lions.renderer;
    return r.backendInfo();
  });
  if (boot.kind !== 'node-webgpu') refuse(`backendInfo().kind is "${boot.kind}" on ${boot.adapter}, expected "node-webgpu" (a fallback is evidence about the fallback)`);

  // Spawn, disarm, and wait for every body to hold its mesh (stepping is safe: nothing has been ordered yet).
  const ids = await page.evaluate(
    ([type, cols, rows, control, fixed, falsify]) => {
      const L = (window as unknown as { __lions: any }).__lions; // eslint-disable-line @typescript-eslint/no-explicit-any
      const idx = (L.sim.unitTypes as { id: string }[]).findIndex((t) => t.id === type);
      if (idx < 0) throw new Error(`no unit type "${type}" in this build`);
      const spawn = (x: number, y: number): number => {
        const id = L.sim.spawn(idx, 0, (x + 0.5) * fixed, (y + 0.5) * fixed);
        L.sim.debugDisableFirepower(id);
        return id;
      };
      const movers: number[] = [];
      for (const y of rows) for (const x of cols) movers.push(spawn(x, y));
      const parked = spawn(control[0], control[1]);
      if (falsify === 'no-dispose') {
        // The falsification: the growth keeps the texture's first storage (no dispose), so three never reallocates it.
        const table = L.renderer.vehicleInstances.table.texture;
        table.dispose = () => undefined;
      }
      return { movers, parked };
    },
    [TYPE, COLS, ROWS, CONTROL, FIXED, FALSIFY] as const
  );
  const deadline = Date.now() + 90_000;
  for (;;) {
    const missing = await page.evaluate(
      ([all]) => {
        const L = (window as unknown as { __lions: any }).__lions; // eslint-disable-line @typescript-eslint/no-explicit-any
        L.step(1);
        return all.filter((id) => !L.renderer.vehicleMeshEntities.has(id)).length;
      },
      [[...ids.movers, ids.parked]] as const
    );
    if (missing === 0) break;
    if (Date.now() > deadline) refuse(`${missing} hull(s) never got a mesh in 90 s`);
    await page.waitForTimeout(300);
  }

  /** Real 60 fps frames: `sim.tick()` + `snapshot()` every third (20 Hz), `frame(alpha, FRAME_MS)` every frame, camera on the grid. */
  const pump = (frames: number) =>
    page.evaluate(
      ([n, frameMs, tickMs, cx, cy]) => {
        const L = (window as unknown as { __lions: any }).__lions; // eslint-disable-line @typescript-eslint/no-explicit-any
        const w = window as unknown as { __grAlpha?: number };
        let alpha = w.__grAlpha ?? 1;
        for (let i = 0; i < n; i++) {
          alpha += frameMs / tickMs;
          if (alpha > 1 + 1e-9) {
            const events = L.sim.tick();
            L.renderer.snapshot();
            L.renderer.onEvents(events);
            alpha -= 1;
          }
          L.renderer.camera.x = cx;
          L.renderer.camera.y = cy;
          L.renderer.frame(Math.min(1, alpha), frameMs);
        }
        w.__grAlpha = alpha;
      },
      [Math.round(frames), FRAME_MS, TICK_MS, (COLS[0] + COLS[COLS.length - 1] + MOVE_TILES) / 2 + 0.5, (ROWS[0] + ROWS[ROWS.length - 1]) / 2 + 0.5] as const
    );
  /** The canvas as a PNG, copied out in the render's own task (a WebGPU canvas screenshot reads black on Metal: `webgpu-page.ts`),
   *  after one native rAF, so the node passes redraw for this repaint (`webgpu-banding-probe.ts`'s `CANVAS_GRAB_SCRIPT`). */
  const grab = async (): Promise<PNG> => {
    const b64 = (await page.evaluate(`(async () => {
      const R = window.__lions.renderer;
      await new Promise(function (r) { window.requestAnimationFrame(function () { r(); }); });
      R.frame(1, 0);
      const c = document.createElement('canvas');
      c.width = R.canvas.width; c.height = R.canvas.height;
      c.getContext('2d').drawImage(R.canvas, 0, 0);
      await R.whenGpuIdle();
      return c.toDataURL('image/png').split(',')[1];
    })()`)) as string;
    return PNG.sync.read(Buffer.from(b64, 'base64'));
  };
  const table = () =>
    page.evaluate(() => {
      const vi = (window as unknown as { __lions: any }).__lions.renderer.vehicleInstances; // eslint-disable-line @typescript-eslint/no-explicit-any
      return { height: vi.gearStateHeight as number, rows: vi.table.rows as number };
    });
  const order = (which: number[]) =>
    page.evaluate(
      ([list, fixed, move]) => {
        const L = (window as unknown as { __lions: any }).__lions; // eslint-disable-line @typescript-eslint/no-explicit-any
        for (const id of list) {
          const x = L.sim.state.posX[id] / fixed + move;
          L.sim.queueCommand({ kind: 'move', ids: [id], x: Math.round(x * fixed), y: L.sim.state.posY[id] });
        }
      },
      [which, FIXED, MOVE_TILES] as const
    );

  await page.evaluate(() => {
    (window as unknown as { __lions: { renderer: { camera: { zoom: number } } } }).__lions.renderer.camera.zoom = 1;
  });
  // 2. One mover first: the table is uploaded at its first size and its bind groups are cached against it.
  await order([ids.movers[0]]);
  await pump(FIRST_MOVER_TICKS * (TICK_MS / FRAME_MS));
  before = await table();
  // 3. The other 19: the table grows mid-run.
  await order(ids.movers.slice(1));
  await pump(CRUISE_TICKS * (TICK_MS / FRAME_MS));

  // 4. Frame every hull: the largest zoom (in 0.05 steps, from 1 down) at which every hull sits 60 px inside the viewport.
  const framed = await page.evaluate(
    ([all, fixed, w, h]) => {
      const L = (window as unknown as { __lions: any }).__lions; // eslint-disable-line @typescript-eslint/no-explicit-any
      const at = (z: number) => {
        L.renderer.camera.zoom = z;
        L.renderer.frame(1, 0);
        return all.map((id) => L.renderer.worldToScreen(L.sim.state.posX[id] / fixed, L.sim.state.posY[id] / fixed) as { x: number; y: number });
      };
      for (let z = 1; z >= 0.4; z -= 0.05) {
        const pts = at(z);
        if (pts.every((p) => p.x > 60 && p.x < w - 60 && p.y > 60 && p.y < h - 60)) return { zoom: z, pts };
      }
      return { zoom: 0.4, pts: at(0.4) };
    },
    [[...ids.movers, ids.parked], FIXED, VIEWPORT.width, VIEWPORT.height] as const
  );

  // Which table rows each hull's gear parts read: a gear set's instance k reads row `uRgRowBase + k`, and its matrix names the hull.
  const rowsOf = await page.evaluate(
    ([mine, fixed]) => {
      const L = (window as unknown as { __lions: any }).__lions; // eslint-disable-line @typescript-eslint/no-explicit-any
      const vi = L.renderer.vehicleInstances;
      const m = new (L.renderer.scene.matrixWorld.constructor)();
      // Every living vehicle, the sandbox's own force included (it may move too), so a row is never pinned on the wrong hull.
      const all = [...(L.renderer.vehicleMeshEntities.keys() as Iterable<number>)];
      const out: Record<number, number[]> = {};
      for (const id of all) out[id] = [];
      let sets = 0;
      for (const byMat of vi.gearSets.values()) {
        for (const set of byMat.values()) {
          if (set.n === 0) continue;
          sets++;
          const base = set.gearUniforms.uRgRowBase.value as number;
          for (let k = 0; k < set.n; k++) {
            set.mesh.getMatrixAt(k, m);
            const e = m.elements as number[];
            // The nearest hull on the ground plane (world x, z) to this instance's translation.
            let best = -1;
            let bestD = Infinity;
            for (const id of all) {
              const ent = L.renderer.vehicleMeshEntities.get(id);
              const p = ent.root.getWorldPosition(new (ent.root.position.constructor)());
              const d = (p.x - e[12]) ** 2 + (p.z - e[14]) ** 2;
              if (d < bestD) {
                bestD = d;
                best = id;
              }
            }
            out[best].push(base + k);
          }
        }
      }
      void fixed;
      void mine;
      const withRows = all.filter((id) => out[id].length > 0 && L.renderer.vehicleMeshEntities.get(id).root.visible);
      const ranges: { base: number; n: number }[] = [];
      for (const byMat of vi.gearSets.values()) for (const set of byMat.values()) if (set.n > 0) ranges.push({ base: set.gearUniforms.uRgRowBase.value, n: set.n });
      return { rows: out, sets, ranges, moving: withRows.length, others: withRows.filter((id) => !mine.includes(id)) };
    },
    [[...ids.movers, ids.parked], FIXED] as const
  );

  const grown = await table();
  await grab(); // a settle repaint: the first after the pump may still differ from the next
  const shotAfter = await grab();
  const repaint = await grab();
  // The pixels two repaints of one frame disagree on: every crop diff below skips them.
  const unstable = new Uint8Array(shotAfter.width * shotAfter.height);
  for (let i = 0; i < unstable.length; i++) {
    const o = i * 4;
    if (shotAfter.data[o] !== repaint.data[o] || shotAfter.data[o + 1] !== repaint.data[o + 1] || shotAfter.data[o + 2] !== repaint.data[o + 2]) unstable[i] = 1;
  }
  const layerCount = await page.evaluate(() => {
    const L = (window as unknown as { __lions: any }).__lions; // eslint-disable-line @typescript-eslint/no-explicit-any
    return L.renderer.setDebugLayerVisible('running-gear', false) as number;
  });
  const shotBefore = await grab();
  await page.evaluate(() => {
    const L = (window as unknown as { __lions: any }).__lions; // eslint-disable-line @typescript-eslint/no-explicit-any
    L.renderer.setDebugLayerVisible('running-gear', true);
    L.renderer.frame(1, 0);
  });
  // Per gear set: an A/B with ONLY that set's rows poisoned (step 5 of the header), so every (hull, row) pair is read on its own. A
  // patch on this page's table instance, after its own write; no render code is changed.
  await page.evaluate(
    ([floats, wheels, track, matrix]) => {
      const t = (window as unknown as { __lions: any }).__lions.renderer.vehicleInstances.table; // eslint-disable-line @typescript-eslint/no-explicit-any
      const w = window as unknown as { __grPoisonBase?: number };
      const write = t.write.bind(t);
      t.write = (base: number, from: Float32Array, rows: number) => {
        write(base, from, rows);
        if (w.__grPoisonBase !== base) return;
        const d = t.data as Float32Array;
        for (let r = 0; r < rows; r++) {
          const at = (base + r) * floats;
          for (let k = 0; k < wheels; k++) d.set([-1, 0, 1, 0], at + k * 4);
          for (let c = 0; c < 3; c++) for (let j = 0; j < 3; j++) d[at + (matrix + c) * 4 + j] *= 20;
          d[at + track * 4 + 2] = 50;
        }
      };
    },
    [RG_STATE_FLOATS, RG_MAX_WHEELS, RG_TRACK_TEXEL, RG_MATRIX_TEXEL] as const
  );
  const restShots: { base: number; n: number; shot: PNG }[] = [];
  for (const r of rowsOf.ranges) {
    await page.evaluate((b) => {
      (window as unknown as { __grPoisonBase?: number }).__grPoisonBase = b;
    }, r.base);
    restShots.push({ ...r, shot: await grab() });
  }
  await page.evaluate(() => {
    delete (window as unknown as { __grPoisonBase?: number }).__grPoisonBase;
  });
  const tick = await page.evaluate(() => (window as unknown as { __lions: { sim: { tickCount: number } } }).__lions.sim.tickCount);
  const control0 = diff(shotAfter, repaint);
  after = {
    height: grown.height, rows: grown.rows, gearSets: rowsOf.sets, layerCount, moving: rowsOf.moving, others: rowsOf.others,
    zoom: Number(framed.zoom.toFixed(2)), tick, canvas: `${shotAfter.width}x${shotAfter.height}`, repaintChangedPixels: control0.changedPixels,
  };

  // Each hull's crop: a box of 0.7 x the smallest distance between two hull centres on screen, so no crop holds a neighbour's centre.
  const pts = framed.pts;
  let minD = Infinity;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) minD = Math.min(minD, Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y));
  const side = Math.max(16, Math.floor(minD * 0.7));
  const all = [...ids.movers, ids.parked];
  hulls = all.map((id, i) => {
    const p = pts[i];
    const a = crop(shotAfter, p.x, p.y, side, side);
    const b = crop(shotBefore, p.x, p.y, side, side);
    const m = cropMask(unstable, shotAfter.width, shotAfter.height, p.x, p.y, side, side);
    const d = diff(a, b, m);
    writeFileSync(path.join(OUT, `hull-${id}-after.png`), PNG.sync.write(a));
    const rows = rowsOf.rows[id] ?? [];
    const perRow = rows.map((row) => {
      const set = restShots.find((r) => row >= r.base && row < r.base + r.n);
      return { row, changedPixels: set === undefined ? -1 : diff(a, crop(set.shot, p.x, p.y, side, side), m).changedPixels };
    });
    return { id, role: id === ids.parked ? 'control' : 'mover', x: Math.round(p.x), y: Math.round(p.y), rows, ...d, perRow };
  });
  let lit = 0;
  for (let i = 0; i < shotAfter.data.length; i += 4) if (shotAfter.data[i] + shotAfter.data[i + 1] + shotAfter.data[i + 2] > 30) lit++;
  shotAfter0Black = lit < (shotAfter.width * shotAfter.height) / 10;
  writeFileSync(path.join(OUT, 'frame-after.png'), PNG.sync.write(shotAfter));
  writeFileSync(path.join(OUT, 'frame-before.png'), PNG.sync.write(shotBefore));
  await page.close();
} finally {
  await browser.close();
  stop();
}

function crop(png: PNG, cx: number, cy: number, w: number, h: number): PNG {
  const out = new PNG({ width: w, height: h });
  const x0 = Math.round(Math.min(Math.max(0, cx - w / 2), png.width - w));
  const y0 = Math.round(Math.min(Math.max(0, cy - h / 2), png.height - h));
  PNG.bitblt(png, out, x0, y0, w, h, 0, 0);
  return out;
}

/** The unstable mask under the same box `crop` takes. */
function cropMask(mask: Uint8Array, width: number, height: number, cx: number, cy: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const x0 = Math.round(Math.min(Math.max(0, cx - w / 2), width - w));
  const y0 = Math.round(Math.min(Math.max(0, cy - h / 2), height - h));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = mask[(y0 + y) * width + x0 + x];
  return out;
}

function diff(a: PNG, b: PNG, skip?: Uint8Array): { changedPixels: number; meanAbsDelta: number } {
  let sum = 0;
  let changedPixels = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (skip !== undefined && skip[i / 4] === 1) continue;
    const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    sum += d;
    if (d > 0) changedPixels++;
  }
  return { changedPixels, meanAbsDelta: Number((sum / ((a.data.length / 4) * 3)).toFixed(4)) };
}

const read: HullReading[] = hulls ?? [];
const movers = read.filter((h) => h.role === 'mover');
const control = read.find((h) => h.role === 'control');
const refusals: string[] = [];
// One refusal per distinct bad console line (the same validation error repeats every frame).
for (const l of new Set(consoleLines.filter((x) => BAD_CONSOLE.some((re) => re.test(x))))) refusals.push(`console: "${l.slice(0, 200)}"`);
if (before === undefined || after === undefined) refusals.push('the run stopped before its readings');
else {
  if (before.height !== FIRST_TABLE_ROWS || before.rows === 0) refusals.push(`before the growth the table was ${before.height} rows tall with ${before.rows} in use: want ${FIRST_TABLE_ROWS} with some in use`);
  if (after.rows <= FIRST_TABLE_ROWS || after.height <= FIRST_TABLE_ROWS) refusals.push(`after the growth the table holds ${after.rows} rows in a texture ${after.height} tall: the staging never grew it past ${FIRST_TABLE_ROWS}`);
  if (after.layerCount !== after.moving) refusals.push(`the running-gear layer counts ${after.layerCount} moving hulls, but ${after.moving} visible hulls draw through a gear set`);
  if (after.repaintChangedPixels > (VIEWPORT.width * VIEWPORT.height) / 100) refusals.push(`two repaints of the same frame differ by ${after.repaintChangedPixels} px, over 1% of the frame: too unstable to read`);
  if (shotAfter0Black) refusals.push('the canvas read back black: the A/B saw nothing');
}
for (const h of movers) {
  if (h.rows.length === 0) refusals.push(`hull ${h.id} draws through no gear set`);
  if (h.changedPixels === 0) refusals.push(`hull ${h.id} (table rows ${h.rows.join(', ')}) changed by 0 px: its wheels and tread are not read from the table`);
  for (const r of h.perRow) if (r.changedPixels <= 0) refusals.push(`hull ${h.id}, table row ${r.row}: poisoning only that row's set changed ${r.changedPixels} px: the row is not read`);
}
if (control !== undefined && (control.changedPixels !== 0 || control.rows.length !== 0)) {
  refusals.push(`the parked control changed by ${control.changedPixels} px and reads rows [${control.rows.join(', ')}]: a hull that never moved must draw as before`);
}

const conditions = [
  `?sandbox=${MAP}&gpu=webgpu, ${VIEWPORT.width}x${VIEWPORT.height} DPR 1, music off, frame loop frozen, frames pumped by hand`,
  `backend ${boot?.kind} on ${boot?.adapter} (launch hw=${gpu.hardware})`,
  `${movers.length} moving ${TYPE} + 1 parked control; capture tick ${after?.tick}, zoom ${after?.zoom}`,
  FALSIFY === '' ? 'no falsification' : `FALSIFIED: --falsify=${FALSIFY} (the growth keeps its first texture storage: this run must refuse)`,
  `loadavg at end ${os.loadavg()[0]?.toFixed(2)}`,
];
const md = [
  '# GH-2332: gear set rows past 16 on a WebGPU node boot (report-only)',
  '',
  `Run ${startedAt}. Machine: ${os.cpus()[0]?.model ?? 'unknown'}, ${os.platform()}.`,
  '',
  'Conditions:',
  ...conditions.map((c) => `- ${c}`),
  '',
  `Table before the growth: ${before?.rows} rows in use, texture ${before?.height} rows. After: ${after?.rows} rows in use, texture ${after?.height} rows, ${after?.gearSets} gear sets drawing.`,
  `running-gear layer count: ${after?.layerCount}; visible hulls drawing through a gear set: ${after?.moving} (the ${movers.length} movers, plus the sandbox force's own: ${after?.others.join(', ') || 'none'}).`,
  `Canvas ${after?.canvas}; two repaints of the same frame differ by ${after?.repaintChangedPixels} px (unstable: every crop diff skips them).`,
  '',
  '| hull | role | table rows | layer A/B changed px | mean abs delta | per row: changed px with only that row\'s set poisoned |',
  '|---|---|---|---|---|---|',
  ...read.map((h) => `| ${h.id} | ${h.role} | ${h.rows.join(', ') || '-'} | ${h.changedPixels} | ${h.meanAbsDelta} | ${h.perRow.map((r) => `row ${r.row}: ${r.changedPixels}`).join('; ') || '-'} |`),
  '',
  '## Refusals',
  '',
  ...(refusals.length === 0 ? ['none'] : refusals.map((r) => `- ${r}`)),
];
writeFileSync(path.join(OUT, 'gear-rows.md'), md.join('\n') + '\n');
writeFileSync(path.join(OUT, 'gear-rows.json'), JSON.stringify({ startedAt, conditions, boot, before, after, hulls: read, refusals, console: consoleLines }, null, 2));
console.log(md.join('\n'));
if (refusals.length > 0) refuse(`${refusals.length} refusal(s); the table above is what was read`);
process.exit(0);
