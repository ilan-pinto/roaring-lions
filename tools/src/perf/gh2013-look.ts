/**
 * GH-2013 look sheet: the low-sun slope shade, photographed for the lead before a ruling. Report only: it
 * gates nothing, writes no baseline and never runs in CI.
 *
 * One page per (map, time of day, low-sun K): the sandbox is booted with `?sandbox=<map>&tod=<tod>` (plus
 * `&lowsun=<K>` when a K is asked for, a flag only the GH-2013 mock branch knows), stepped to a fixed tick,
 * its frame loop frozen, the HUD, minimap, overlays and fog hidden, and then photographed from two cameras:
 *
 *   z1    the map's centre at zoom 1 (the S8 sheets' wide view)
 *   z2.5  the steepest slope of the map's elevation grid at zoom 2.5 (`slopeCamera`), a close-up of one face
 *
 * `--haze-amp=<a>` adds a DEBUG PREVIEW column from the same boot: the fog pass's `uHazeAmp` (the `haze`
 * debug layer's amplitude, 1 when shown) set to `a`. No shipped flag does this; the column is labelled so.
 *
 * Conditions are the lead's: ANGLE Metal (`--gpu=metal`, checked against the unmasked renderer string),
 * 1440x900 at DPR 2, music off, our own port (never 5173 or 5177). Every PNG has a JSON beside it with the
 * conditions it was taken under (renderer string, tick, URL, camera).
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/gh2013-look.ts -- --maps=wadi_tarfan --tods=dawn \
 *     --lowsun=0.25,0.40 --haze-amp=2 --port=5185 --out=/abs/dir
 *
 * Run it from the checkout whose build you want photographed (dev for "today", the mock branch for K).
 * On this Mac it runs only with the lead's go: long captures belong on RL Old Mac.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { musicOffInitScript } from '../ui-review/music-off';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';
import { claimPort, resolvePort } from '../ui-review/port';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');

export const VIEWPORT = { width: 1440, height: 900 } as const;
export const DPR = 2;
/** RL Old Mac's S8 sheets froze at tick 139-140. */
export const TARGET_TICK = 140;
export const FORBIDDEN_PORTS: readonly number[] = [5173, 5177];
export const DEFAULT_PORT = 5185;
export const TODS = ['dawn', 'dusk', 'day'] as const;
export type Tod = (typeof TODS)[number];

export interface View {
  readonly id: 'z1' | 'z2.5';
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/**
 * The tile to centre a slope close-up on: the open tile whose 5x5 neighbourhood has the largest mean level
 * change between 4-neighbours, kept `margin` tiles in from the edge so the zoomed frame stays on the map. Ties
 * go to the first in row order. Returns tile CENTRES (x + 0.5). Null when the grid is flat everywhere.
 */
export function slopeCamera(elevation: readonly string[], blocked: (x: number, y: number) => boolean, margin = 6): { x: number; y: number; score: number } | null {
  const h = elevation.length;
  const w = h > 0 ? elevation[0].length : 0;
  const lv = (x: number, y: number): number => Number(elevation[y][x]);
  const step = (x: number, y: number): number => {
    let s = 0;
    if (x + 1 < w) s += Math.abs(lv(x + 1, y) - lv(x, y));
    if (y + 1 < h) s += Math.abs(lv(x, y + 1) - lv(x, y));
    return s;
  };
  let best: { x: number; y: number; score: number } | null = null;
  for (let y = margin; y < h - margin; y++) {
    for (let x = margin; x < w - margin; x++) {
      if (blocked(x, y)) continue;
      let sum = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) sum += step(x + dx, y + dy);
      const score = sum / 25;
      if (score > 0 && (best === null || score > best.score)) best = { x: x + 0.5, y: y + 0.5, score };
    }
  }
  return best;
}

/** The two views of a map: its centre at zoom 1, and its steepest open slope at zoom 2.5 (its centre again on a flat map). */
export function viewsFor(map: { rows: readonly string[]; elevation?: readonly string[] }): View[] {
  const h = map.rows.length;
  const w = map.rows[0].length;
  const centre: View = { id: 'z1', x: w / 2, y: h / 2, zoom: 1 };
  const blocked = (x: number, y: number): boolean => map.rows[y][x] === '#' || map.rows[y][x] === '^';
  const s = map.elevation ? slopeCamera(map.elevation, blocked) : null;
  return [centre, { id: 'z2.5', x: s?.x ?? w / 2, y: s?.y ?? h / 2, zoom: 2.5 }];
}

/** `<map>_<tod>_<view>_<variant>.png`: variant is `today`, `k0.25`, `haze2x`. */
export function frameName(map: string, tod: Tod, view: View['id'], variant: string): string {
  return `${map}_${tod}_${view}_${variant}.png`;
}

export function lowsunVariant(k: number): string {
  return `k${k.toFixed(2)}`;
}

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? fallback : hit.slice(name.length + 3);
};
const list = (s: string): string[] => s.split(',').map((v) => v.trim()).filter((v) => v.length > 0);

/** In-page: hide every DOM layer over the stage (HUD, minimap, toasts), keep only the largest canvas. */
const HIDE_CHROME = `(() => {
  const canvases = [...document.querySelectorAll('canvas')];
  const main = canvases.reduce((a, c) => (c.clientWidth * c.clientHeight > a.clientWidth * a.clientHeight ? c : a), canvases[0]);
  const style = document.createElement('style');
  style.textContent = '* { visibility: hidden !important; } canvas.gh2013-main, canvas.gh2013-main * { visibility: visible !important; }';
  main.classList.add('gh2013-main');
  document.head.appendChild(style);
  return { canvases: canvases.length, w: main.clientWidth, h: main.clientHeight };
})()`;

interface Shot {
  readonly file: string;
  readonly map: string;
  readonly tod: Tod;
  readonly view: View;
  readonly variant: string;
  readonly url: string;
  readonly tick: number;
  readonly renderer: string;
  readonly note?: string;
}

async function main(): Promise<void> {
  const { chromium } = await import('playwright');
  const { ensureDevServer, devServerStopper, readUnmaskedRenderer } = await import('../golden-diff/browser');
  const { FREEZE_FRAME_LOOP_SCRIPT } = await import('../golden-diff/capture-protocol');
  const { settleScript, parseSettleResult, settleLine } = await import('./blast-captures');
  const { maps: mapData } = (await import('@lions/data/content')) as unknown as { maps: Record<string, { rows: string[]; elevation?: string[] }> };

  const maps = list(arg('maps', 'wadi_tarfan,milh_flats,qarn_hadid'));
  const tods = list(arg('tods', 'dawn,dusk')) as Tod[];
  for (const t of tods) if (!TODS.includes(t)) throw new Error(`--tods: ${t} is not one of ${TODS.join(', ')}`);
  const lowsun = list(arg('lowsun', '')).map(Number);
  const withToday = arg('today', '1') !== '0';
  const hazeAmp = Number(arg('haze-amp', '0'));
  const out = path.resolve(arg('out', path.join(REPO_ROOT, '.superpowers', 'gh2013-look')));
  fs.mkdirSync(out, { recursive: true });
  const wantedPort = resolvePort(process.argv, process.env, 'GH2013_PORT', DEFAULT_PORT).port;
  if (FORBIDDEN_PORTS.includes(wantedPort)) throw new Error(`refusing port ${wantedPort}: it is somebody else's server`);
  const port = await claimPort('gh2013-look', 'GH2013_PORT', DEFAULT_PORT);
  const backend = resolveGpuBackend(process.argv, process.platform);

  const server = await ensureDevServer(port, REPO_ROOT, 'gh2013-look');
  if (server === null) throw new Error(`port ${port} is not ours: refusing to drive somebody else's server`);
  const stop = devServerStopper(server, 'gh2013-look');
  const shots: Shot[] = [];
  const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(backend) }).catch((e: unknown) => {
    stop();
    throw e;
  });
  try {
    const renderer = await readUnmaskedRenderer(browser);
    console.log(`GPU renderer: ${renderer}`);
    if (backend === 'metal' && !/Metal/i.test(renderer)) throw new Error(`asked for Metal, got "${renderer}": not comparable with RL Old Mac's sheets`);
    const pages: { variant: string; query: string; haze: boolean }[] = [];
    if (withToday) pages.push({ variant: 'today', query: '', haze: hazeAmp > 0 });
    for (const k of lowsun) pages.push({ variant: lowsunVariant(k), query: `&lowsun=${k}`, haze: false });
    for (const map of maps) {
      const data = mapData[map];
      if (data === undefined) throw new Error(`no map ${map} in @lions/data`);
      const views = viewsFor(data);
      for (const tod of tods) {
        for (const p of pages) {
          const url = `http://localhost:${port}/?sandbox=${map}&tod=${tod}${p.query}`;
          const page = await browser.newPage({ viewport: { ...VIEWPORT }, deviceScaleFactor: DPR });
          await page.addInitScript(musicOffInitScript());
          const errors: string[] = [];
          page.on('pageerror', (e) => errors.push(e.message));
          page.on('console', (m) => {
            if (m.type() === 'error') errors.push(m.text());
            if (/unknown (sandbox )?param/i.test(m.text())) errors.push(`flag not understood by this build: ${m.text()}`);
          });
          await page.goto(url, { waitUntil: 'load' });
          await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined', undefined, { timeout: 120_000 });
          await page.evaluate(() => document.fonts.ready);
          console.log(`  ${settleLine(`${map} ${tod} ${p.variant}`, parseSettleResult(await page.evaluate(settleScript(60_000))))}`);
          const tick = await page.evaluate((target) => {
            const L = (window as unknown as { __lions: { sim: { tickCount: number }; step(n: number): void } }).__lions;
            if (L.sim.tickCount < target) L.step(target - L.sim.tickCount);
            return L.sim.tickCount;
          }, TARGET_TICK);
          await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
          await page.evaluate(() => {
            const r = (window as unknown as { __lions: { renderer: { setDebugLayerVisible(n: string, v: boolean): number } } }).__lions.renderer;
            for (const layer of ['fog', 'overlays']) r.setDebugLayerVisible(layer, false);
          });
          await page.evaluate(HIDE_CHROME);
          const variants: { name: string; amp: number | null; note?: string }[] = [{ name: p.variant, amp: null }];
          if (p.haze) variants.push({ name: `haze${hazeAmp}x`, amp: hazeAmp, note: `DEBUG PREVIEW: fog pass uHazeAmp = ${hazeAmp} (the haze amount times ${hazeAmp}; the mix is unclamped, so an amount past 1 would overshoot the tint); no shipped flag does this` });
          for (const v of variants) {
            if (v.amp !== null) {
              const ok = await page.evaluate((amp) => {
                const fp = (window as unknown as { __lions: { renderer: { fogPass?: { material?: { uniforms?: Record<string, { value: number }> } } } } }).__lions.renderer.fogPass;
                const u = fp?.material?.uniforms?.uHazeAmp;
                if (u === undefined) return false;
                u.value = amp;
                return true;
              }, v.amp);
              if (!ok) throw new Error('the fog pass has no uHazeAmp uniform on this build: the haze preview cannot be taken');
            }
            for (const view of views) {
              await page.evaluate(([x, y, zoom]) => {
                const r = (window as unknown as { __lions: { renderer: { camera: { x: number; y: number; zoom: number }; frame(a: number, d: number): void } } }).__lions.renderer;
                r.camera.x = x;
                r.camera.y = y;
                r.camera.zoom = zoom;
                r.frame(1, 0);
                r.frame(1, 0);
              }, [view.x, view.y, view.zoom] as const);
              const file = frameName(map, tod, view.id, v.name);
              await page.screenshot({ path: path.join(out, file) });
              const shot: Shot = { file, map, tod, view, variant: v.name, url, tick, renderer, ...(v.note ? { note: v.note } : {}) };
              fs.writeFileSync(path.join(out, file.replace(/\.png$/, '.json')), JSON.stringify(shot, null, 2) + '\n');
              shots.push(shot);
              console.log(`  ${file} (tick ${tick}, camera ${view.x},${view.y} z${view.zoom})`);
            }
          }
          if (errors.length > 0) throw new Error(`${map} ${tod} ${p.variant}: ${errors.length} page error(s): ${errors.slice(0, 3).join(' | ')}`);
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
    stop();
  }
  fs.writeFileSync(path.join(out, 'shots.json'), JSON.stringify({ viewport: VIEWPORT, dpr: DPR, tick: TARGET_TICK, shots }, null, 2) + '\n');
  console.log(`wrote ${shots.length} frames to ${out}`);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
