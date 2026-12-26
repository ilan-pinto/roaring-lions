/**
 * MOCK (GH-3187): the land mock's before-and-after sheet, its brightness steps and its cost table, in ONE Metal browser.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/land-mock-captures.ts -- --port=5191 --out=<dir>
 *       [--presets=high,medium,low] [--rounds=8] [--frames=30] [--ticks=900] [--no-sarim] [--no-time]
 *
 * WHAT IT BOOTS. `?sandbox=tel_marum` under the capture freeze (`__lionsFreezeLoop`, so every page holds tick 0 until this tool
 * steps it), 1440x900 CSS at DPR 2, hardware GPU only (exit 2 on a software adapter):
 *   high    today, the mock (`&cliffs&calmground&clumps`), and each switch alone;
 *   high    `&side=sarim`, today and the mock (the Sarim squad's brightness step; `--no-sarim` skips it);
 *   high    `&tod=dusk`, today and the mock, at play zoom only (one small picture and its steps; `--no-dusk` skips it);
 *   medium, low    today and the mock (the cost table; `--presets=high` skips them).
 * `--no-sheet` takes no picture and measures no brightness step (the cost table alone: two boots a preset); `--no-time` skips
 * the frame-time rounds (the sheet alone).
 *
 * THE SCENE. On every page the same two move orders are queued at tick 0 (a tank and a rifle squad to the foot of the big
 * south cliff), the sim is stepped `--ticks` ticks without painting, and the frame is drawn at three views: play zoom (1) on the
 * cliff foot, closer (2.2) on the units, and play zoom on the pass. The orders are `Command`s through `sim.queueCommand`, the way
 * the app sends them; nothing writes sim state. Each page prints where its units ended, so a pair that differs is seen.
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
 * Refuses a mock page whose ground program is not terrain2 on high and medium, a today page whose program is, and any page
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
const TICKS = Number(arg('ticks', '900'));
const SHEET = !argv.includes('--no-sheet');
const DPR = 2;
const MAP = 'tel_marum';
const MOCK = '&cliffs&calmground&clumps';
/** Where the two units are sent: open ground two to three tiles south of the big ridge's south face (its foot is row 18). */
const TANK_AT: readonly [number, number] = [33.5, 20.5];
const SQUAD_AT: readonly [number, number] = [36.5, 20.5];
const VIEWS: readonly { id: string; label: string; zoom: number; at: readonly [number, number] }[] = [
  { id: 'play', label: 'play zoom (1)', zoom: 1, at: [33, 22] },
  { id: 'close', label: 'closer (2.2)', zoom: 2.2, at: [35, 20.2] },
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
  await page.goto(`http://localhost:${port}/?sandbox=${MAP}${query}`, { waitUntil: 'load' });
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
}
interface Staged {
  tick: number;
  startTick: number;
  tank: UnitAt | null;
  squad: UnitAt | null;
  enemiesNear: number;
  removed: number;
  canvas: [number, number];
}

/** Installs the page helpers, queues the two orders, steps the sim and reports where the units ended. */
async function stage(page: Page, squadType: string, tankType: string): Promise<Staged> {
  return page.evaluate(
    ([sqType, tkType, tankAt, squadAt, ticks]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const L = (window as any).__lions;
      const r = L.renderer;
      const sim = L.sim;
      const startTick = sim.tickCount as number;
      const FX = 65536;
      const own = L.units() as { id: number; type: string; x: number; y: number }[];
      const tank = own.find((u) => u.type === tkType) ?? own.find((u) => /^mbt_|^tank_|^t\d/.test(u.type)) ?? null;
      const squad = own.find((u) => u.type === sqType) ?? null;
      // A quiet field: the other side is removed at tick 0 (`debugKill`, the house way to isolate a unit), so the two units
      // walk to their marks and stand there, and no blast, tracer or dust is read as a unit. The first run of this tool had
      // the battle in frame: the squad died on the way and the tank stopped to fight.
      const ownSide = sim.state.side[(tank ?? squad ?? own[0] ?? { id: 0 }).id];
      let removed = 0;
      for (let i = 0; i < sim.entityCount; i++) {
        if (sim.state.alive[i] !== 1 || sim.state.side[i] === ownSide) continue;
        sim.debugKill(i);
        removed++;
      }
      if (tank) sim.queueCommand({ kind: 'move', ids: [tank.id], x: Math.round(tankAt[0] * FX), y: Math.round(tankAt[1] * FX) });
      if (squad) sim.queueCommand({ kind: 'move', ids: [squad.id], x: Math.round(squadAt[0] * FX), y: Math.round(squadAt[1] * FX) });
      L.step(ticks, { paint: false });
      const at = (u: { id: number; type: string } | null): { id: number; type: string; x: number; y: number } | null =>
        u && sim.state.alive[u.id] === 1 ? { id: u.id, type: u.type, x: sim.state.posX[u.id] / FX, y: sim.state.posY[u.id] / FX } : null;
      const tankNow = at(tank);
      const squadNow = at(squad);
      let enemiesNear = 0;
      for (let i = 0; i < sim.entityCount; i++) {
        if (sim.state.alive[i] !== 1 || sim.state.side[i] === ownSide) continue;
        const ex = sim.state.posX[i] / FX;
        const ey = sim.state.posY[i] / FX;
        if (Math.hypot(ex - tankAt[0], ey - tankAt[1]) < 14) enemiesNear++;
      }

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
      return { tick: sim.tickCount as number, startTick, tank: tankNow, squad: squadNow, enemiesNear, removed, canvas: [canvas.width, canvas.height] as [number, number] };
    },
    [squadType, tankType, TANK_AT, SQUAD_AT, TICKS] as const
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
function brightnessStep(files: { withUnits: string; without: string; maskOn: string; maskOff: string }, cx: number, cy: number, reach: number, ring: number): Omit<Step, 'unit' | 'view'> {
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

async function photograph(tag: string, b: Booted, staged: Staged, measure: { squad: string; tank: string } | null, views: typeof VIEWS = VIEWS): Promise<void> {
  sheetShots[tag] = {};
  for (const v of views) {
    await lm(b.page, (a, x) => {
      const [z, cx, cy] = x as [number, number, number];
      a.setView(z, cx, cy);
      a.draw();
    }, [v.zoom, v.at[0], v.at[1]]);
    (sheetShots[tag] as Record<string, string>)[v.id] = await shot(b.page, path.join(out, `${tag}-${v.id}.png`));
    if (measure === null || v.id === 'pass') continue;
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
    for (const [what, u, reachTiles] of [[measure.tank, staged.tank, 1.5], [measure.squad, staged.squad, 0.9]] as const) {
      if (u === null) {
        console.log(`[step] ${tag} ${v.id}: no ${what} on this page`);
        continue;
      }
      const s = await lm(b.page, (a, x) => {
        const [wx, wy] = x as [number, number];
        return a.screen(wx, wy);
      }, [u.x, u.y]);
      // 45 px a tile at zoom 1 along the ground, in CSS px; the screenshot is DPR times that.
      const got = brightnessStep(files, s.x * DPR, s.y * DPR, reachTiles * 45 * v.zoom * DPR, 26 * v.zoom * DPR);
      steps.push({ unit: `${what} (${u.type})`, view: `${tag} ${v.id}`, ...got });
      console.log(`[step] ${tag} ${v.id} ${what}: unit ${got.unitY.toFixed(4)} (${got.unitPx} px) ground ${got.groundY.toFixed(4)} (${got.groundPx} px) ratio ${got.ratio.toFixed(3)} dL* ${got.dLstar.toFixed(1)}`);
    }
  }
}

/** Refuses a page whose units are not standing on their marks: a brightness step read off a unit elsewhere is not the step. */
async function placed(tag: string, s: Staged, needTank: boolean): Promise<void> {
  const off = (u: UnitAt | null, at: readonly [number, number]): number => (u === null ? Infinity : Math.hypot(u.x - at[0], u.y - at[1]));
  if (s.enemiesNear > 0) await fail(`${tag}: ${s.enemiesNear} living enemies within 14 tiles of the marks`, 1);
  if (off(s.squad, SQUAD_AT) > 1.5) await fail(`${tag}: the squad is not on its mark (${JSON.stringify(s.squad)})`, 1);
  if (needTank && off(s.tank, TANK_AT) > 1.5) await fail(`${tag}: the tank is not on its mark (${JSON.stringify(s.tank)})`, 1);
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
  const sa = await stage(A.page, 'inf_squad', 'mbt_lavi');
  const sb = await stage(B.page, 'inf_squad', 'mbt_lavi');
  console.log(`[stage] ${preset} today: ${JSON.stringify(sa)}`);
  console.log(`[stage] ${preset} mock:  ${JSON.stringify(sb)}`);
  if (sa.startTick !== 0 || sb.startTick !== 0) await fail(`${preset}: a page was not frozen at tick 0 (today ${sa.startTick}, mock ${sb.startTick})`, 1);
  if (JSON.stringify([sa.tank, sa.squad]) !== JSON.stringify([sb.tank, sb.squad])) await fail(`${preset}: the two pages' units ended in different places`, 1);
  await placed(`${preset} today`, sa, true);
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
  if ((fb.triangles as number) <= (fa.triangles as number)) console.warn(`[facts] ${preset}: the mock drew no more triangles than today; is &cliffs on?`);
  if (A.errors.length + B.errors.length > 0) await fail(`${preset}: ${A.errors.length + B.errors.length} console error(s): ${[...A.errors, ...B.errors][0]}`, 1);
  for (const w of [...A.warnings, ...B.warnings]) console.log(`[warn] ${preset}: ${w}`);
  const row: Record<string, unknown> = { gpu: A.gpu, canvas: sa.canvas, today: fa, mock: fb, staged: sa };
  if (!argv.includes('--no-time')) row.time = await time(A.page, B.page, preset);
  cost[preset] = row;
  if (preset === 'high' && SHEET) {
    await photograph('today', A, sa, { squad: 'KDF squad', tank: 'Lavi' });
    await photograph('mock', B, sb, { squad: 'KDF squad', tank: 'Lavi' });
  }
  await A.page.close();
  await B.page.close();
}
report.cost = cost;

if (PRESETS.includes('high') && SHEET) {
  for (const [tag, q] of [['cliffs', '&cliffs'], ['calmground', '&calmground'], ['clumps', '&clumps']] as const) {
    const P = await boot(q, 'high');
    const s = await stage(P.page, 'inf_squad', 'mbt_lavi');
    if (P.errors.length > 0) await fail(`${tag}: ${P.errors.length} console error(s): ${P.errors[0]}`, 1);
    await photograph(tag, P, s, null);
    await P.page.close();
  }
  if (!argv.includes('--no-sarim')) {
    for (const [tag, q] of [['sarim-today', '&side=sarim'], ['sarim-mock', `&side=sarim${MOCK}`]] as const) {
      const P = await boot(q, 'high');
      const s = await stage(P.page, 'sarim_rifles', 'none');
      console.log(`[stage] ${tag}: ${JSON.stringify(s)}`);
      await placed(tag, s, false);
      if (P.errors.length > 0) await fail(`${tag}: ${P.errors.length} console error(s): ${P.errors[0]}`, 1);
      await photograph(tag, P, s, { squad: 'Sarim squad', tank: 'Sarim vehicle' });
      await P.page.close();
    }
  }
  if (!argv.includes('--no-dusk')) {
    for (const [tag, q] of [['dusk-today', '&tod=dusk'], ['dusk-mock', `&tod=dusk${MOCK}`]] as const) {
      const P = await boot(q, 'high');
      const s = await stage(P.page, 'inf_squad', 'mbt_lavi');
      console.log(`[stage] ${tag}: ${JSON.stringify(s)}`);
      await placed(tag, s, true);
      if (P.errors.length > 0) await fail(`${tag}: ${P.errors.length} console error(s): ${P.errors[0]}`, 1);
      await photograph(tag, P, s, { squad: 'KDF squad', tank: 'Lavi' }, VIEWS.slice(0, 1));
      await P.page.close();
    }
  }

  // The sheet: today beside the mock at both zooms and on the pass, then each change alone, then dusk.
  // By file name beside the page, never inlined: the first run inlined 15 pictures as base64 and the page died of its size.
  const img = (f: string | undefined): string => (f ? path.basename(f) : '');
  const fig = (cap: string, f: string | undefined, w: number): string => `<figure style="margin:0"><figcaption>${cap}</figcaption><img width="${w}" src="${img(f)}"></figure>`;
  const pair = (v: (typeof VIEWS)[number]): string =>
    `<div style="display:flex;gap:6px;margin:6px">${fig(`today, ${v.label}`, sheetShots.today?.[v.id], 720)}${fig(`mock (all three), ${v.label}`, sheetShots.mock?.[v.id], 720)}</div>`;
  const alone = (v: (typeof VIEWS)[number]): string =>
    `<div style="display:flex;gap:6px;margin:6px">${fig(`cliffs alone, ${v.label}`, sheetShots.cliffs?.[v.id], 478)}${fig(`calmer ground alone, ${v.label}`, sheetShots.calmground?.[v.id], 478)}${fig(`clumped plants alone, ${v.label}`, sheetShots.clumps?.[v.id], 478)}</div>`;
  const html = `<!doctype html><html><body style="margin:0;font:15px sans-serif">
<h3 style="margin:8px">GH-3187 land mock, Tel Marum: today (left) and the mock (right). Same tick, camera and light. Legacy WebGL2 on ANGLE/Metal, preset high, 1440x900 at DPR ${DPR}, HUD and fog of war hidden.</h3>
${VIEWS.map(pair).join('\n')}
<h3 style="margin:8px">Each change alone</h3>
${VIEWS.slice(0, 2).map(alone).join('\n')}
${sheetShots['dusk-today'] === undefined ? '' : `<h3 style="margin:8px">Dusk (&amp;tod=dusk), play zoom</h3>
<div style="display:flex;gap:6px;margin:6px">${fig('today, dusk', sheetShots['dusk-today']?.play, 478)}${fig('mock (all three), dusk', sheetShots['dusk-mock']?.play, 478)}</div>`}
</body></html>`;
  const htmlFile = path.join(out, 'sheet-land-mock.html');
  writeFileSync(htmlFile, html);
  // music-off: exempt -- a static sheet page of pictures read from disk, never the game, so it has no audio to seed.
  const sheet = await browser.newPage({ viewport: { width: 1460, height: 400 }, deviceScaleFactor: 2 });
  await sheet.goto(pathToFileURL(htmlFile).href, { waitUntil: 'load' });
  const file = path.join(out, 'sheet-land-mock.png');
  await sheet.screenshot({ path: file, fullPage: true });
  await sheet.close();
  console.log(`[sheet] ${file}`);
}

report.steps = steps;
writeFileSync(path.join(out, 'land-mock.json'), JSON.stringify(report, null, 2));
console.log(`[done] ${path.join(out, 'land-mock.json')} (load average ${os.loadavg()[0]?.toFixed(2)})`);
await browser.close();
stop();
process.exit(0);
