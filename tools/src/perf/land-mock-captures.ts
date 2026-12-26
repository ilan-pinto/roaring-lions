/**
 * MOCK (GH-3187): the land mock's before-and-after sheet, its brightness steps and its cost table, in ONE Metal browser.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/land-mock-captures.ts -- --port=5191 --out=<dir>
 *       [--presets=high,medium,low] [--rounds=8] [--frames=30] [--ticks=4000] [--no-time] [--no-dusk] [--no-sheet]
 *
 * WHAT IT BOOTS. `?sandbox=tel_marum&sur` under the capture freeze (`__lionsFreezeLoop`, so every page holds tick 0 until this
 * tool steps it), 1440x900 CSS at DPR 2, hardware GPU only (exit 2 on a software adapter):
 *   high    today, the mock (`&cliffs&calmground&clumps`), and each switch alone;
 *   high    `&tod=dusk`, today and the mock, at play zoom and close (pictures and steps; `--no-dusk` skips it);
 *   medium, low    today and the mock (the cost table; `--presets=high` skips them).
 * `--no-sheet` takes no picture and measures no brightness step (the cost table alone: two boots a preset); `--no-time` skips
 * the frame-time rounds (the sheet alone).
 *
 * THE SCENE. A calm frame: a Lavi, a KDF rifle squad, a Sarim rifle squad and a Sarim pickup standing at the foot of the big
 * south cliff, nobody firing and nobody hurt. It is staged with the sim's own means and nothing else: `Command`s through
 * `sim.queueCommand` (`move`, and `setStance` ambush, which holds a unit's weapons cold where it stands) and two debug hooks,
 * `debugDisableFirepower` and `debugKill`. Nothing dies in view (the second run removed the other side where it stood, and
 * its wrecks, its dead and their blast lights were all in the picture): the rest of the other side has its firepower
 * disabled and walks, each unit to its own tile, to the far north-east corner, which no view shows; the two units that
 * dive on a target whatever their firepower (the charge squad, the loitering drone) are removed there, once they stand in
 * that corner. Of the four in the picture only the two rifle squads are disabled (a disabled vehicle draws a drooped gun
 * and smoke; a squad draws nothing). A tank on the move has live weapons, so the order of arrival keeps the peace: the
 * pickup and the Sarim squad first leave north behind the ridge, the Lavi drives to its mark with nothing in sight and is
 * set cold, the pickup drives back and is set cold, and the two squads walk in last. Rehearsed without a browser on the same
 * spawner: about 2,700 ticks, the only shots 25 from the pickup at the Lavi's armour on its way in, no damage. Then fifteen
 * seconds of frames are painted and thrown away, because effects run on the frame clock and a page stepped without painting
 * would otherwise open every one of them on its first picture. A page whose four units are not on their marks unhurt, whose
 * staging did not settle, or that shows any other unit of the other side in a view, is refused. The frame is drawn at three
 * views: play zoom (1) on the cliff foot, closer (2.2) on the units, and play zoom on the pass.
 *
 * THE BRIGHTNESS STEP (the issue's bar: a unit must stand out from the ground at least as well as today). Per unit, at both
 * zooms: its silhouette is the pixels that change when the `units` layer is hidden WITH the sun's shadows off (so a shadow is
 * not counted as the unit); its ground is the ring around it, taken from the frame without units, less any pixel a unit or a
 * unit's shadow touches. Both are mean linear luminance; the step is reported as a ratio and as a CIE L* difference.
 *
 * THE COST. Per preset, today and the mock: draw calls and triangles of one frame, geometry and texture counts, the scene's
 * geometry bytes and the ground textures' GPU bytes, and the frame time of the two pages INTERLEAVED in every round (the
 * interquartile mean of `--frames` frames, synced by a 1x1 readPixels, as `antitile-spike.ts` measures).
 *
 * Refuses a mock page whose ground program is not the land program (terrain2, soft soil, the land field) on high and medium, a
 * today page whose program is terrain2, and any page
 * that logged a console error. Music off (`musicOffInitScript`). The port is claimed (never 5177, refused if held); the dev
 * server is started from THIS tree and stopped by this process alone.
 */
import { chromium, type Page } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';

const argv = process.argv.slice(2);
const arg = (n: string, d: string): string => (argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(HERE, '../../..');
const out = path.resolve(arg('out', path.join(root, 'dist-land-mock')));
const PRESETS = arg('presets', 'high,medium,low').split(',').filter(Boolean);
const ROUNDS = Number(arg('rounds', '8'));
const FRAMES = Number(arg('frames', '30'));
/** The most ticks the staging may take before the page is refused. */
const TICKS = Number(arg('ticks', '4000'));
const SHEET = !argv.includes('--no-sheet');
const DPR = 2;
const MAP = 'tel_marum';
/** `&sur` on every page: it is what places a Sarim rifle squad on the map. */
const BASE = '&sur';
const MOCK = '&cliffs&calmground&clumps';
/** Where the four units stand: open ground two to five tiles south of the big ridge's south face (its foot is row 18). */
const MARKS = { tank: [33.5, 21], squad: [36, 20.5], sarim: [35, 23], pickup: [37.5, 23.5] } as const;
/** Where the two Sarim units wait, north of the ridge and out of every line of sight from the south, while the Lavi drives in. */
const HIDES = { sarim: [30.5, 9.5], pickup: [36.5, 8.5] } as const;
/** Where the rest of the other side stands, a tile each: the far north-east corner, right of every view's right edge. */
const AWAY: [number, number][] = [];
for (let x = 41.5; x >= 36.5; x--) for (let y = 0.5; y <= 3.5; y++) if (x - y >= 36) AWAY.push([x, y]);
/** The types that dive on a target whatever their firepower: removed once they stand in the corner. */
const DIVERS = ['charge_squad', 'loiter_drone'];
/** Frames painted and discarded after the staging, and their length: the frame clock runs every effect out. */
const SETTLE_FRAMES = 300;
const SETTLE_FRAME_MS = 50;
/** How far outside the canvas, CSS px, every other unit of the other side must be in every view. */
const AWAY_MARGIN_PX = 40;
const WHO = ['tank', 'squad', 'sarim', 'pickup'] as const;
type Who = (typeof WHO)[number];
const NAMES: Record<Who, string> = { tank: 'Lavi', squad: 'KDF squad', sarim: 'Sarim squad', pickup: 'Sarim pickup' };
/** How far around its centre a unit's silhouette is looked for, in tiles. */
const REACH: Record<Who, number> = { tank: 1.5, squad: 0.9, sarim: 0.9, pickup: 1.2 };
const VIEWS: readonly { id: string; label: string; zoom: number; at: readonly [number, number] }[] = [
  { id: 'play', label: 'play zoom (1)', zoom: 1, at: [33, 22] },
  { id: 'close', label: 'closer (2.2)', zoom: 2.2, at: [35.4, 21] },
  { id: 'pass', label: 'play zoom (1), the pass', zoom: 1, at: [22, 17] },
];
mkdirSync(out, { recursive: true });

const port = await claimPort('land-mock', 'LAND_MOCK_PORT', 5191);
const stop = devServerStopper(await ensureDevServer(port, root, 'land-mock'), 'land-mock');
const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle', '--enable-gpu-rasterization', '--disable-gpu-sandbox'],
});

async function fail(msg: string, code: number): Promise<never> {
  console.error(`land-mock: ${msg}`);
  await browser.close();
  stop();
  process.exit(code);
}

interface Booted {
  page: Page;
  gpu: string;
  errors: string[];
  warnings: string[];
}

async function boot(query: string, preset: string): Promise<Booted> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DPR });
  await page.addInitScript(musicOffInitScript({}, { quality: preset as 'high' | 'medium' | 'low' }));
  await page.addInitScript('window.__name = (f) => f; window.__lionsFreezeLoop = true;');
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(`[page error] ${e.message}`);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text());
      console.error(`[console error] ${m.text()}`);
    } else if (m.type() === 'warning' && m.text().startsWith('[lions]')) warnings.push(m.text());
  });
  await page.goto(`http://localhost:${port}/?sandbox=${MAP}${BASE}${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as unknown as { __lions?: { renderer?: unknown } }).__lions?.renderer, null, { timeout: 180000 });
  await page.waitForTimeout(7000); // textures and GLBs land
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
  if (/swiftshader|llvmpipe|software/i.test(gpu) || gpu === 'unknown') await fail(`refusing to capture on "${gpu}" (need hardware Metal)`, 2);
  return { page, gpu, errors, warnings };
}

interface UnitAt {
  id: number;
  type: string;
  x: number;
  y: number;
  /** Hit points now and at tick 0, as the sim holds them: a calm frame's units are unhurt. */
  hp: number;
  hp0: number;
}
interface Staged {
  tick: number;
  startTick: number;
  units: Record<Who, UnitAt | null>;
  /** The living units of the other side besides the two staged ones, where they stand. */
  away: { id: number; type: string; x: number; y: number }[];
  /** Units of the other side with no corner tile to stand on, or not on it when the staging went on. */
  astray: number;
  removed: number;
  phases: string[];
  canvas: [number, number];
}

/** Installs the page helpers, stages the calm frame (see THE SCENE) and reports where the four units ended. */
async function stage(page: Page): Promise<Staged> {
  return page.evaluate(
    ([marks, hides, maxTicks, away, divers, settleFrames, settleMs]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const L = (window as any).__lions;
      const r = L.renderer;
      const sim = L.sim;
      const st = sim.state;
      const startTick = sim.tickCount as number;
      const FX = 65536;
      const typeOf = (i: number): string => String(sim.unitTypes[st.typeIdx[i]]?.id ?? '?');
      const pos = (i: number): [number, number] => [st.posX[i] / FX, st.posY[i] / FX];
      const far = (i: number, at: readonly number[]): number => Math.hypot(pos(i)[0] - (at[0] as number), pos(i)[1] - (at[1] as number));
      const firstOf = (type: string, side: number): number => {
        for (let i = 0; i < sim.entityCount; i++) if (st.alive[i] === 1 && st.side[i] === side && typeOf(i) === type) return i;
        return -1;
      };
      const own = L.units() as { id: number; type: string }[];
      const ownSide = st.side[(own[0] ?? { id: 0 }).id] as number;
      const other = ownSide === 0 ? 1 : 0;
      const tank = firstOf('mbt_lavi', ownSide);
      const squad = firstOf('inf_squad', ownSide);
      const sarim = firstOf('sarim_rifles', other);
      // The pickup that already stands nearest its mark.
      let pickup = -1;
      let best = Infinity;
      for (let i = 0; i < sim.entityCount; i++) {
        if (st.alive[i] !== 1 || st.side[i] !== other || typeOf(i) !== 'technical') continue;
        const d = far(i, marks.pickup);
        if (d < best) {
          best = d;
          pickup = i;
        }
      }
      const ids = { tank, squad, sarim, pickup };
      const phases: string[] = [];
      let removed = 0;
      let astray = 0;
      const others: number[] = [];
      const hp0: Record<string, number> = {};
      if (tank >= 0 && squad >= 0 && sarim >= 0 && pickup >= 0) {
        for (const [k, i] of Object.entries(ids)) hp0[k] = st.hp[i];
        const move = (i: number, at: readonly number[]): void =>
          sim.queueCommand({ kind: 'move', ids: [i], x: Math.round((at[0] as number) * FX), y: Math.round((at[1] as number) * FX) });
        const cold = (list: number[]): void => sim.queueCommand({ kind: 'setStance', ids: list, stance: 'ambush', radius: Math.round(0.5 * FX) });
        const parked: number[] = [];
        for (let i = 0; i < sim.entityCount; i++) {
          if (st.alive[i] !== 1) continue;
          if (st.side[i] === ownSide) {
            if (i !== squad) parked.push(i);
          } else if (i !== sarim && i !== pickup) {
            others.push(i);
          }
        }
        others.forEach((i, n) => {
          sim.debugDisableFirepower(i);
          const slot = away[n];
          if (slot === undefined) astray++;
          else move(i, slot);
        });
        sim.debugDisableFirepower(squad);
        sim.debugDisableFirepower(sarim);
        cold(parked); // the whole KDF force but the squad, the Lavi included: weapons cold where it stands
        move(pickup, hides.pickup);
        move(sarim, hides.sarim);
        let phase = 1;
        let settle = -1;
        const order = [tank, squad, sarim, pickup];
        let last = order.map(pos);
        let lastOthers = others.map(pos);
        while ((sim.tickCount as number) - startTick < maxTicks) {
          L.step(10, { paint: false });
          const tick = (sim.tickCount as number) - startTick;
          const now = order.map(pos);
          const still = (n: number): boolean => Math.hypot((now[n] as number[])[0]! - (last[n] as number[])[0]!, (now[n] as number[])[1]! - (last[n] as number[])[1]!) < 1e-6;
          const nowOthers = others.map(pos);
          const othersIn = others.every((i, n) => {
            const slot = away[n];
            const was = lastOthers[n] as number[];
            const is = nowOthers[n] as number[];
            return slot !== undefined && far(i, slot) < 1.5 && Math.hypot((is[0] as number) - (was[0] as number), (is[1] as number) - (was[1] as number)) < 1e-6;
          });
          lastOthers = nowOthers;
          if (phase === 1 && othersIn && far(pickup, hides.pickup) < 1.5 && far(sarim, hides.sarim) < 1.5 && still(3) && still(2)) {
            for (const i of others) {
              if (!divers.includes(typeOf(i))) continue;
              sim.debugKill(i);
              removed++;
            }
            move(tank, marks.tank);
            phase = 2;
            phases.push(`lavi-drives@${tick}`);
          } else if (phase === 2 && far(tank, marks.tank) < 0.6 && still(0)) {
            cold([tank]);
            move(pickup, marks.pickup);
            move(sarim, marks.sarim);
            phase = 3;
            phases.push(`lavi-cold@${tick}`);
          } else if (phase === 3 && far(pickup, marks.pickup) < 0.8 && still(3)) {
            cold([pickup]);
            move(squad, marks.squad);
            phase = 4;
            phases.push(`pickup-cold@${tick}`);
          } else if (phase === 4 && far(squad, marks.squad) < 0.8 && far(sarim, marks.sarim) < 0.8 && still(1) && still(2)) {
            phase = 5;
            settle = tick + 100;
            phases.push(`all-in@${tick}`);
          } else if (phase === 5 && tick >= settle) {
            phases.push(`settled@${tick}`);
            break;
          }
          last = now;
        }
      }
      const at = (k: string, i: number): { id: number; type: string; x: number; y: number; hp: number; hp0: number } | null =>
        i >= 0 && st.alive[i] === 1 ? { id: i, type: typeOf(i), x: pos(i)[0], y: pos(i)[1], hp: st.hp[i], hp0: hp0[k] ?? -1 } : null;
      const units = { tank: at('tank', tank), squad: at('squad', squad), sarim: at('sarim', sarim), pickup: at('pickup', pickup) };
      const awayNow: { id: number; type: string; x: number; y: number }[] = [];
      for (let i = 0; i < sim.entityCount; i++) {
        if (st.alive[i] === 1 && st.side[i] !== ownSide && i !== sarim && i !== pickup) awayNow.push({ id: i, type: typeOf(i), x: pos(i)[0], y: pos(i)[1] });
      }
      // Effects run on the frame clock, and nothing has been painted since tick 0: run them out before the first picture.
      for (let f = 0; f < settleFrames; f++) L.paint(1, settleMs);

      const canvas: HTMLCanvasElement = r.canvas;
      const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
      const px = new Uint8Array(4);
      const sync = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const info = r.renderer.info;
      const gm = r.groundMat;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const suns: any[] = [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      r.scene.traverse((o: any) => {
        if (o.isDirectionalLight && o.castShadow) suns.push(o);
      });
      const draw = (n = 4): void => {
        for (let i = 0; i < n; i++) r.frame(1, 0);
        sync();
      };
      const helpers = {
        setView(zoom: number, x: number, y: number): void {
          r.selection = [];
          r.camera.x = x;
          r.camera.y = y;
          r.camera.zoom = zoom;
        },
        draw,
        hideHud(): void {
          const keep = new Set<Element>();
          for (let e: Element | null = canvas; e; e = e.parentElement) keep.add(e);
          for (const e of Array.from(document.body.querySelectorAll('*'))) {
            if (!keep.has(e) && !e.contains(canvas) && e !== canvas) (e as HTMLElement).style.visibility = 'hidden';
          }
          canvas.style.visibility = 'visible';
          r.setDebugLayerVisible('fog', false);
        },
        layer(name: string, visible: boolean): void {
          r.setDebugLayerVisible(name, visible);
        },
        shadows(on: boolean): number {
          for (const s of suns) s.castShadow = on;
          return suns.length;
        },
        screen(wx: number, wy: number): { x: number; y: number } {
          return r.worldToScreen(wx, wy);
        },
        time(n: number): number {
          const t: number[] = [];
          for (let i = 0; i < n; i++) {
            const t0 = performance.now();
            r.frame(1, 0);
            sync();
            t.push(performance.now() - t0);
          }
          t.sort((a, b) => a - b);
          const mid = t.slice(Math.floor(t.length / 4), Math.ceil((t.length * 3) / 4));
          return mid.reduce((a, b) => a + b, 0) / mid.length;
        },
        facts(): Record<string, unknown> {
          info.autoReset = false;
          info.reset();
          r.frame(1, 0);
          const calls = info.render.calls as number;
          const triangles = info.render.triangles as number;
          info.autoReset = true;
          const u = gm.uniforms;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const texBytes = (t: any): number => {
            const img = t?.image;
            const w = img?.width ?? 0;
            const h = img?.height ?? 0;
            return w > 1 && h > 1 ? Math.round(w * h * 4 * (t.generateMipmaps === false ? 1 : 4 / 3)) : 0;
          };
          let groundTex = 0;
          const seenTex = new Set<unknown>();
          for (const k of ['uSand', 'uRock', 'uScrub', 'uGrove', 'uKnoll', 'uSoil', 'uMottle']) {
            const t = u[k]?.value;
            if (!t || seenTex.has(t)) continue;
            seenTex.add(t);
            groundTex += texBytes(t);
          }
          let geomBytes = 0;
          const seen = new Set<unknown>();
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          r.scene.traverse((o: any) => {
            const g = o.geometry;
            if (!g || seen.has(g)) return;
            seen.add(g);
            for (const a of Object.values(g.attributes ?? {}) as { array?: ArrayBufferView }[]) geomBytes += a.array?.byteLength ?? 0;
            if (g.index?.array) geomBytes += g.index.array.byteLength as number;
          });
          const p = r.renderer.properties.get(gm).currentProgram;
          return {
            key: String(p?.cacheKey ?? '').slice(-40),
            calls,
            triangles,
            textures: info.memory.textures,
            geometries: info.memory.geometries,
            geometryBytes: geomBytes,
            groundTextureBytes: groundTex,
          };
        },
      };
      (window as unknown as { __lm: unknown }).__lm = helpers;
      helpers.hideHud();
      return { tick: sim.tickCount as number, startTick, units, away: awayNow, astray, removed, phases, canvas: [canvas.width, canvas.height] as [number, number] };
    },
    [MARKS, HIDES, TICKS, AWAY, DIVERS, SETTLE_FRAMES, SETTLE_FRAME_MS] as const
  );
}

type Lm = {
  setView(z: number, x: number, y: number): void;
  draw(n?: number): void;
  layer(name: string, visible: boolean): void;
  shadows(on: boolean): number;
  screen(wx: number, wy: number): { x: number; y: number };
  time(n: number): number;
  facts(): Record<string, unknown>;
};
const lm = <T>(p: Page, fn: (a: Lm, x: never) => T, x?: unknown): Promise<T> =>
  p.evaluate(([src, a]) => new Function('a', 'x', `return (${src})(a, x)`)((window as unknown as { __lm: Lm }).__lm, a), [fn.toString(), x] as const) as Promise<T>;

async function shot(p: Page, file: string): Promise<string> {
  await p.locator('canvas').first().screenshot({ path: file });
  return file;
}

// -- image maths ------------------------------------------------------------------------------------------------------------------
const lin = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};
const lumAt = (img: PNG, i: number): number => 0.2126 * lin(img.data[i] as number) + 0.7152 * lin(img.data[i + 1] as number) + 0.0722 * lin(img.data[i + 2] as number);
const lstar = (y: number): number => (y <= 216 / 24389 ? (24389 / 27) * y : 116 * Math.cbrt(y) - 16);
const differs = (a: PNG, b: PNG, i: number, by: number): boolean =>
  Math.abs((a.data[i] as number) - (b.data[i] as number)) + Math.abs((a.data[i + 1] as number) - (b.data[i + 1] as number)) + Math.abs((a.data[i + 2] as number) - (b.data[i + 2] as number)) > by;

interface Step {
  unit: string;
  view: string;
  /** The unit's centre in the picture, image pixels: where a crop for a side-by-side is cut. */
  at: [number, number];
  unitPx: number;
  groundPx: number;
  unitY: number;
  groundY: number;
  ratio: number;
  dLstar: number;
}

/**
 * One unit's brightness step. `withUnits`/`without` are the frame as played; `maskOn`/`maskOff` are the same two with the sun's
 * shadows off, whose difference is the unit's silhouette alone. `cx, cy` is the unit's centre in image pixels, `reach` the radius
 * its silhouette is looked for in.
 */
function brightnessStep(files: { withUnits: string; without: string; maskOn: string; maskOff: string }, cx: number, cy: number, reach: number, ring: number): Omit<Step, 'unit' | 'view' | 'at'> {
  const F = PNG.sync.read(readFileSync(files.withUnits));
  const G = PNG.sync.read(readFileSync(files.without));
  const A = PNG.sync.read(readFileSync(files.maskOn));
  const B = PNG.sync.read(readFileSync(files.maskOff));
  const { width, height } = F;
  let unitSum = 0;
  let unitPx = 0;
  let far = 0;
  for (let y = Math.max(0, Math.floor(cy - reach)); y < Math.min(height, Math.ceil(cy + reach)); y++) {
    for (let x = Math.max(0, Math.floor(cx - reach)); x < Math.min(width, Math.ceil(cx + reach)); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d > reach) continue;
      const i = (y * width + x) * 4;
      if (!differs(A, B, i, 24)) continue;
      unitSum += lumAt(F, i);
      unitPx++;
      if (d > far) far = d;
    }
  }
  let groundSum = 0;
  let groundPx = 0;
  const r0 = far + 6;
  const r1 = r0 + ring;
  for (let y = Math.max(0, Math.floor(cy - r1)); y < Math.min(height, Math.ceil(cy + r1)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r1)); x < Math.min(width, Math.ceil(cx + r1)); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d < r0 || d > r1) continue;
      const i = (y * width + x) * 4;
      // Ground only: nothing a unit or a unit's shadow touches.
      if (differs(F, G, i, 6) || differs(A, B, i, 6)) continue;
      groundSum += lumAt(G, i);
      groundPx++;
    }
  }
  const unitY = unitPx > 0 ? unitSum / unitPx : NaN;
  const groundY = groundPx > 0 ? groundSum / groundPx : NaN;
  return { unitPx, groundPx, unitY, groundY, ratio: unitY / groundY, dLstar: lstar(unitY) - lstar(groundY) };
}

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

// -- the run ----------------------------------------------------------------------------------------------------------------------
const report: Record<string, unknown> = {
  conditions: { map: MAP, dpr: DPR, viewport: '1440x900', ticks: TICKS, rounds: ROUNDS, framesPerCell: FRAMES, platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model },
};
const steps: Step[] = [];
const sheetShots: Record<string, Record<string, string>> = {};

async function photograph(tag: string, b: Booted, staged: Staged, measure: boolean, views: typeof VIEWS = VIEWS): Promise<void> {
  sheetShots[tag] = {};
  for (const v of views) {
    await lm(b.page, (a, x) => {
      const [z, cx, cy] = x as [number, number, number];
      a.setView(z, cx, cy);
      a.draw();
    }, [v.zoom, v.at[0], v.at[1]]);
    (sheetShots[tag] as Record<string, string>)[v.id] = await shot(b.page, path.join(out, `${tag}-${v.id}.png`));
    // Nobody else of the other side may stand in this picture: each must be outside the canvas by a margin.
    const seen = await lm(b.page, (a, x) => {
      const [list, margin] = x as [{ id: number; type: string; x: number; y: number }[], number];
      const out: string[] = [];
      for (const u of list) {
        const p = a.screen(u.x, u.y);
        if (p.x > -margin && p.x < window.innerWidth + margin && p.y > -margin && p.y < window.innerHeight + margin) out.push(`${u.type} at ${u.x.toFixed(1)},${u.y.toFixed(1)}`);
      }
      return out;
    }, [staged.away, AWAY_MARGIN_PX]);
    if (seen.length > 0) await fail(`${tag} ${v.id}: other units of the other side are in the picture: ${seen.join('; ')}`, 1);
    if (!measure || v.id === 'pass') continue;
    // The four measurement frames: overlays off throughout, so a health bar is not read as the unit.
    const files = { withUnits: '', without: '', maskOn: '', maskOff: '' };
    await lm(b.page, (a) => {
      a.layer('overlays', false);
      a.draw();
    });
    files.withUnits = await shot(b.page, path.join(out, `m-${tag}-${v.id}-units.png`));
    await lm(b.page, (a) => {
      a.layer('units', false);
      a.draw();
    });
    files.without = await shot(b.page, path.join(out, `m-${tag}-${v.id}-nounits.png`));
    const suns = await lm(b.page, (a) => {
      const n = a.shadows(false);
      a.draw(6);
      return n;
    });
    if (suns === 0) await fail(`${tag}: no shadow-casting sun found, so a unit's shadow cannot be told from the unit`, 1);
    files.maskOff = await shot(b.page, path.join(out, `m-${tag}-${v.id}-nounits-noshadow.png`));
    await lm(b.page, (a) => {
      a.layer('units', true);
      a.draw();
    });
    files.maskOn = await shot(b.page, path.join(out, `m-${tag}-${v.id}-units-noshadow.png`));
    await lm(b.page, (a) => {
      a.shadows(true);
      a.layer('overlays', true);
      a.draw(6);
    });
    for (const who of WHO) {
      const u = staged.units[who];
      const what = NAMES[who];
      if (u === null) {
        console.log(`[step] ${tag} ${v.id}: no ${what} on this page`);
        continue;
      }
      const sc = await lm(b.page, (a, x) => {
        const [wx, wy] = x as [number, number];
        return a.screen(wx, wy);
      }, [u.x, u.y]);
      // 45 px a tile at zoom 1 along the ground, in CSS px; the screenshot is DPR times that.
      const got = brightnessStep(files, sc.x * DPR, sc.y * DPR, REACH[who] * 45 * v.zoom * DPR, 26 * v.zoom * DPR);
      steps.push({ unit: `${what} (${u.type})`, view: `${tag} ${v.id}`, at: [Math.round(sc.x * DPR), Math.round(sc.y * DPR)], ...got });
      console.log(`[step] ${tag} ${v.id} ${what}: unit ${got.unitY.toFixed(4)} (${got.unitPx} px) ground ${got.groundY.toFixed(4)} (${got.groundPx} px) ratio ${got.ratio.toFixed(3)} dL* ${got.dLstar.toFixed(1)}`);
    }
  }
}

/** Refuses a page that is not the calm frame: a unit off its mark or hurt, or another unit of the other side with no corner tile. */
async function placed(tag: string, s: Staged): Promise<void> {
  if (s.astray > 0) await fail(`${tag}: ${s.astray} units of the other side have no tile in the far corner (${AWAY.length} tiles)`, 1);
  for (const who of WHO) {
    const u = s.units[who];
    if (u === null) await fail(`${tag}: no living ${NAMES[who]} (phases: ${s.phases.join(' ')})`, 1);
    else if (Math.hypot(u.x - MARKS[who][0], u.y - MARKS[who][1]) > 1) await fail(`${tag}: the ${NAMES[who]} is not on its mark (${JSON.stringify(u)}; phases: ${s.phases.join(' ')})`, 1);
    else if (u.hp !== u.hp0) await fail(`${tag}: the ${NAMES[who]} was hurt on the way (${u.hp} of ${u.hp0})`, 1);
  }
  if (!s.phases.some((p) => p.startsWith('settled@'))) await fail(`${tag}: the staging did not settle within ${TICKS} ticks (phases: ${s.phases.join(' ')})`, 1);
}

async function time(A: Page, B: Page, tag: string): Promise<Record<string, unknown>> {
  const row: Record<string, unknown> = {};
  for (const v of VIEWS.slice(0, 2)) {
    for (const p of [A, B]) {
      await lm(p, (a, x) => {
        const [z, cx, cy] = x as [number, number, number];
        a.setView(z, cx, cy);
        a.draw(8);
      }, [v.zoom, v.at[0], v.at[1]]);
    }
    const cells: Record<string, number[]> = { today: [], mock: [] };
    for (let round = 0; round < ROUNDS; round++) {
      const order: [Page, string][] = round % 2 === 0 ? [[A, 'today'], [B, 'mock']] : [[B, 'mock'], [A, 'today']];
      for (const [p, cell] of order) (cells[cell] as number[]).push(await lm(p, (a, n) => a.time(n as number), FRAMES));
    }
    const delta = median((cells.mock as number[]).map((m, i) => m - ((cells.today as number[])[i] as number)));
    row[v.id] = { today: median(cells.today as number[]), mock: median(cells.mock as number[]), delta, rounds: cells };
    console.log(`[time] ${tag} ${v.id}: today ${median(cells.today as number[]).toFixed(2)} ms, mock ${median(cells.mock as number[]).toFixed(2)} ms, paired delta ${delta >= 0 ? '+' : ''}${delta.toFixed(2)} ms`);
  }
  return row;
}

const cost: Record<string, unknown> = {};
for (const preset of PRESETS) {
  const A = await boot('', preset);
  const B = await boot(MOCK, preset);
  const sa = await stage(A.page);
  const sb = await stage(B.page);
  console.log(`[stage] ${preset} today: ${JSON.stringify(sa)}`);
  console.log(`[stage] ${preset} mock:  ${JSON.stringify(sb)}`);
  if (sa.startTick !== 0 || sb.startTick !== 0) await fail(`${preset}: a page was not frozen at tick 0 (today ${sa.startTick}, mock ${sb.startTick})`, 1);
  if (JSON.stringify([sa.units, sa.tick]) !== JSON.stringify([sb.units, sb.tick])) await fail(`${preset}: the two pages' units ended in different places`, 1);
  await placed(`${preset} today`, sa);
  for (const p of [A.page, B.page]) {
    await lm(p, (a, x) => {
      const [z, cx, cy] = x as [number, number, number];
      a.setView(z, cx, cy);
      a.draw(8);
    }, [VIEWS[0]?.zoom, VIEWS[0]?.at[0], VIEWS[0]?.at[1]]);
  }
  const fa = await lm(A.page, (a) => a.facts());
  const fb = await lm(B.page, (a) => a.facts());
  console.log(`[facts] ${preset} today: ${JSON.stringify(fa)}`);
  console.log(`[facts] ${preset} mock:  ${JSON.stringify(fb)}`);
  const wantT2 = preset !== 'low';
  if (String(fa.key).includes('-t2')) await fail(`${preset}: today's page drew a terrain2 ground (...${String(fa.key)})`, 1);
  if (String(fb.key).includes('-t2') !== wantT2) await fail(`${preset}: the mock page drew ground program ...${String(fb.key)}`, 1);
  // Round 2: the mock's ground is the land program (the soft terrain2 ground with the land field), nothing less.
  if (wantT2 && !String(fb.key).endsWith('-t2-soft-land')) await fail(`${preset}: the mock page drew ground program ...${String(fb.key)}, not the land program`, 1);
  if ((fb.triangles as number) <= (fa.triangles as number)) console.warn(`[facts] ${preset}: the mock drew no more triangles than today; is &cliffs on?`);
  if (A.errors.length + B.errors.length > 0) await fail(`${preset}: ${A.errors.length + B.errors.length} console error(s): ${[...A.errors, ...B.errors][0]}`, 1);
  for (const w of [...A.warnings, ...B.warnings]) console.log(`[warn] ${preset}: ${w}`);
  const row: Record<string, unknown> = { gpu: A.gpu, canvas: sa.canvas, today: fa, mock: fb, staged: sa };
  if (!argv.includes('--no-time')) row.time = await time(A.page, B.page, preset);
  cost[preset] = row;
  if (preset === 'high' && SHEET) {
    await photograph('today', A, sa, true);
    await photograph('mock', B, sb, true);
  }
  await A.page.close();
  await B.page.close();
}
report.cost = cost;

if (PRESETS.includes('high') && SHEET) {
  for (const [tag, q] of [['cliffs', '&cliffs'], ['calmground', '&calmground'], ['clumps', '&clumps']] as const) {
    const P = await boot(q, 'high');
    const s = await stage(P.page);
    await placed(tag, s);
    if (P.errors.length > 0) await fail(`${tag}: ${P.errors.length} console error(s): ${P.errors[0]}`, 1);
    await photograph(tag, P, s, false);
    await P.page.close();
  }
  if (!argv.includes('--no-dusk')) {
    for (const [tag, q] of [['dusk-today', '&tod=dusk'], ['dusk-mock', `&tod=dusk${MOCK}`]] as const) {
      const P = await boot(q, 'high');
      const s = await stage(P.page);
      console.log(`[stage] ${tag}: ${JSON.stringify(s)}`);
      await placed(tag, s);
      if (P.errors.length > 0) await fail(`${tag}: ${P.errors.length} console error(s): ${P.errors[0]}`, 1);
      await photograph(tag, P, s, true, VIEWS.slice(0, 2));
      await P.page.close();
    }
  }
  // Two pages of pictures, by file name beside the page, never inlined (the first run inlined 15 as base64 and the page died).
  // The lead's sheet: today beside the mock at play zoom and closer, by day and at dusk, then the brightness steps as a small
  // table. Nothing else.
  // The second page is the record: the pass, and each change alone.
  const img = (f: string | undefined): string => (f ? path.basename(f) : '');
  const fig = (cap: string, f: string | undefined, w: number): string => `<figure style="margin:0"><figcaption>${cap}</figcaption><img width="${w}" src="${img(f)}"></figure>`;
  const row = (figs: string[]): string => `<div style="display:flex;gap:6px;margin:6px">${figs.join('')}</div>`;
  const pair = (v: (typeof VIEWS)[number], pre = ''): string =>
    row([fig(`today, ${pre === '' ? '' : 'dusk, '}${v.label}`, sheetShots[`${pre}today`]?.[v.id], 720), fig(`mock, ${pre === '' ? '' : 'dusk, '}${v.label}`, sheetShots[`${pre}mock`]?.[v.id], 720)]);
  // The steps as the lead reads them: one row a unit, the L* step between the unit and the ground beside it (negative: the unit
  // is the darker of the two; further from zero stands out more), today then mock, for each light and zoom photographed.
  const stepOf = (who: Who, view: string): string => {
    const got = steps.find((x) => x.view === view && x.unit.startsWith(`${NAMES[who]} (`));
    return got === undefined ? '' : got.dLstar.toFixed(1);
  };
  const lights = sheetShots['dusk-today'] === undefined ? [['day', '']] : [['day', ''], ['dusk', 'dusk-']];
  const cols = lights.flatMap(([light, pre]) => VIEWS.slice(0, 2).map((v) => ({ head: `${light}, ${v.id}`, today: `${pre}today ${v.id}`, mock: `${pre}mock ${v.id}` })));
  const cell = 'style="border:1px solid;padding:3px 9px;text-align:right"';
  const table = `<table style="border-collapse:collapse;margin:8px;font:14px sans-serif">
<tr><th ${cell}>L* step, unit against the ground beside it</th>${cols.map((c) => `<th ${cell} colspan="2">${c.head}</th>`).join('')}</tr>
<tr><th ${cell}></th>${cols.map(() => `<th ${cell}>today</th><th ${cell}>mock</th>`).join('')}</tr>
${WHO.map((who) => `<tr><td ${cell}>${NAMES[who]}</td>${cols.map((c) => `<td ${cell}>${stepOf(who, c.today)}</td><td ${cell}>${stepOf(who, c.mock)}</td>`).join('')}</tr>`).join('\n')}
</table>
<p style="margin:8px">Negative: the unit is darker than the ground. Further from zero: it stands out more.</p>`;
  const alone = (v: (typeof VIEWS)[number]): string =>
    row([fig(`cliffs alone, ${v.label}`, sheetShots.cliffs?.[v.id], 478), fig(`calmer ground alone, ${v.label}`, sheetShots.calmground?.[v.id], 478), fig(`clumped plants alone, ${v.label}`, sheetShots.clumps?.[v.id], 478)]);
  const head = `Tel Marum, same tick, camera and light. Legacy WebGL2 on ANGLE/Metal, preset high, 1440x900 at DPR ${DPR}, HUD and fog of war hidden.`;
  const pages: [string, string][] = [
    [
      'sheet-land-mock',
      `<h3 style="margin:8px">GH-3187 land mock: today (left) and the mock (right). ${head}</h3>
${VIEWS.slice(0, 2).map((v) => pair(v)).join('\n')}
${sheetShots['dusk-today'] === undefined ? '' : `<h3 style="margin:8px">Dusk</h3>\n${VIEWS.slice(0, 2).map((v) => pair(v, 'dusk-')).join('\n')}`}
${table}`,
    ],
    [
      'sheet-land-mock-more',
      `<h3 style="margin:8px">GH-3187 land mock, the record: the pass, and each change alone. ${head}</h3>
${pair(VIEWS[2] as (typeof VIEWS)[number])}
<h3 style="margin:8px">Each change alone</h3>
${VIEWS.slice(0, 2).map(alone).join('\n')}`,
    ],
  ];
  for (const [name, body] of pages) {
    const htmlFile = path.join(out, `${name}.html`);
    writeFileSync(htmlFile, `<!doctype html><html><body style="margin:0;font:15px sans-serif">\n${body}\n</body></html>`);
    // music-off: exempt -- a static sheet page of pictures read from disk, never the game, so it has no audio to seed.
    const sheet = await browser.newPage({ viewport: { width: 1460, height: 400 }, deviceScaleFactor: 2 });
    await sheet.goto(pathToFileURL(htmlFile).href, { waitUntil: 'load' });
    const file = path.join(out, `${name}.png`);
    await sheet.screenshot({ path: file, fullPage: true });
    await sheet.close();
    console.log(`[sheet] ${file}`);
  }
}

report.steps = steps;
writeFileSync(path.join(out, 'land-mock.json'), JSON.stringify(report, null, 2));
console.log(`[done] ${path.join(out, 'land-mock.json')} (load average ${os.loadavg()[0]?.toFixed(2)})`);
await browser.close();
stop();
process.exit(0);
