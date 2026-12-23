/**
 * GH-3085: the dry-soil patches on the WebGPU ground, photographed and timed beside today's path. REPORT-ONLY, Metal, one browser.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/dry-soil-run.ts
 *       [--maps=milh_flats,beit_sahwan_outskirts,wadi_halam_4,umm_zeitoun,deir_amun] [--time=milh_flats,wadi_halam_4,deir_amun]
 *       [--zooms=1,2.5] [--quality=high] [--rounds=8] [--frames=30] [--port=5241] [--base=<commit>] [--out=<dir>]
 *       [--views=<file.json>]   { "<map>": { "<zoom>": [x, y] } }: a camera centre in tiles, or [px, py, "px"]: the ground under that
 *       pixel of the boot camera's zoom 1 frame; a view not named keeps the boot camera
 *
 * THREE PAGES A MAP, at the sandbox's own boot camera, frozen before the first tick:
 *   today   the legacy path (`GroundMaterial`'s own shader), this tree;
 *   before  `&gpu=webgpu` on the tree this branch was cut from (`--base`, default the merge base with origin/dev);
 *   after   `&gpu=webgpu` on this tree.
 * The `before` tree is a detached git worktree beside this one (`<this tree>-dry-soil-base`), made and installed on the first run and
 * reused after; the last line prints how to remove it.
 *
 * WHAT IT PRINTS, a map and a zoom at a time:
 *   patches  the pixels a page's own dry soil moves: its frame against the same frame with `uSoilBias` at -10 (no soil anywhere). `after`
 *            is compared with `today` as intersection over union, with the GH-1226 rock and hollow layers on and off. `before` has none.
 *   rgb      the mean colour under the patches both paths draw, a page (the tone).
 *   changed  the pixels that differ between `before` and `after`. On a highland map (umm_zeitoun: no terrain2) it must be 0.
 *   ms       on `--time` maps: `before` and `after` interleaved, `frame(1, 0)` to GPU idle, each cell the interquartile mean of `--frames`.
 * It writes every frame, `report.json` and `sheet-<map>.jpg` (today | before | after, a row a zoom, then the layers-off row of zoom 1).
 *
 * REFUSES (exit 2): a node page that is not node-webgpu, a legacy page that is not legacy-gl, a held port, a software adapter.
 * Music off. Its two dev servers are started and stopped by this process alone.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright';
import { PNG } from 'pngjs';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { bootFreezeScriptFor } from '../golden-diff/capture-protocol';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { resolveCensusGpu } from './bloom-census-args';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const argv = process.argv.slice(2);
const arg = (n: string, d: string): string => (argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const list = (n: string, d: string): string[] => arg(n, d).split(',').filter(Boolean);
const MAPS = list('maps', 'milh_flats,beit_sahwan_outskirts,wadi_halam_4,umm_zeitoun,deir_amun');
const TIMED = list('time', 'milh_flats,wadi_halam_4,deir_amun');
const ZOOMS = list('zooms', '1,2.5').map(Number);
const QUALITY = arg('quality', 'high');
const ROUNDS = Number(arg('rounds', '8'));
const FRAMES = Number(arg('frames', '30'));
const VIEWS = (arg('views', '') === '' ? {} : JSON.parse(readFileSync(path.resolve(arg('views', '')), 'utf8'))) as Record<string, Record<string, At> | undefined>;
const VIEW = { width: 1440, height: 900 } as const;
const DPR = 2;
const OUT = path.resolve(ROOT, arg('out', `dist-dry-soil/${QUALITY}`));
if (QUALITY !== 'high' && QUALITY !== 'medium') refuse(`--quality=${QUALITY}: terrain2 draws at high and medium`);

function refuse(why: string): never {
  console.error(`dry-soil: REFUSED: ${why}`);
  process.exit(2);
}
const git = (...a: string[]): string => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();

const base = git('rev-parse', arg('base', '') || git('merge-base', 'HEAD', 'origin/dev'));
const BASE_TREE = `${ROOT}-dry-soil-base`;
if (!existsSync(BASE_TREE)) {
  console.log(`dry-soil: making the "before" tree of ${base.slice(0, 9)} at ${BASE_TREE}`);
  git('worktree', 'add', '--detach', BASE_TREE, base);
}
const has = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: BASE_TREE, encoding: 'utf8' }).trim();
if (has !== base) refuse(`${BASE_TREE} is at ${has.slice(0, 9)}, not ${base.slice(0, 9)}: remove it and run again`);
if (!existsSync(path.join(BASE_TREE, 'node_modules'))) execFileSync('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], { cwd: BASE_TREE, stdio: 'inherit' });
mkdirSync(OUT, { recursive: true });

const PORT = await claimPort('dry-soil', 'DRY_SOIL_PORT', 5241);
const BASE_PORT = PORT + 1;
if (await fetch(`http://localhost:${BASE_PORT}/`).then(() => true, () => false)) refuse(`port ${BASE_PORT} is held`);

type Arm = 'today' | 'before' | 'after';
const ARMS: Record<Arm, { port: number; query: string }> = {
  today: { port: PORT, query: '' },
  before: { port: BASE_PORT, query: '&gpu=webgpu' },
  after: { port: PORT, query: '&gpu=webgpu' },
};
const ARM_IDS = Object.keys(ARMS) as Arm[];

/** What the page's battlefield offers this harness (`window.__lions`, a dev handle with no exported type). */
interface PageRenderer {
  canvas: HTMLCanvasElement;
  camera: { x: number; y: number; zoom: number };
  groundMat: { terrain2?: boolean; uniforms: Record<string, { value: unknown } | undefined>; customProgramCacheKey(): string };
  frame(alpha: number, dtMs: number): void;
  screenToWorld(px: number, py: number): { x: number; y: number };
  whenGpuIdle(): Promise<void>;
  groundTexturesSettled(): Promise<void>;
  backendInfo(): { kind: string; adapter: string };
  unportedHooks(): readonly { kind: string; key: string }[];
  setDebugLayerVisible(name: string, visible: boolean): number;
}
interface DrySoilPage {
  draw(frames: number, dtMs?: number): Promise<void>;
  time(frames: number): Promise<number>;
  view: { x: number; y: number };
  bias: number | undefined;
}
declare global {
  interface Window {
    __drySoil?: DrySoilPage;
  }
}
interface Boot {
  kind: string;
  adapter: string;
  terrain2: boolean;
  key: string;
  tick: number;
  soilStrength: number | null;
  soilBias: number | null;
  mottleStrength: number | null;
  hasHeight: number[] | null;
  partial: string[];
}

const gpu = resolveCensusGpu(['--gpu=webgpu', '--hw=metal'], process.platform);
const stops: (() => void)[] = [];
const report: Record<string, unknown> = {
  head: git('rev-parse', 'HEAD'), base, quality: QUALITY, view: `${VIEW.width}x${VIEW.height} DPR ${DPR}`, music: 'off', machine: os.cpus()[0]?.model, loadAtStart: os.loadavg()[0],
};
const consoleLines = new Set<string>();
let refused: string | null = null;

const browser = await chromium.launch({ headless: true, args: gpu.launchArgs });

async function boot(map: string, arm: Arm): Promise<{ page: Page; info: Boot }> {
  const node = arm !== 'today';
  const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: DPR });
  page.on('pageerror', (e) => consoleLines.add(`${map} ${arm} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidation|WGSL|THREE\.TSL/i.test(m.text())) consoleLines.add(`${map} ${arm} ${m.type()}: ${m.text().slice(0, 300)}`);
  });
  await page.addInitScript(musicOffInitScript({}, { quality: QUALITY as 'high' | 'medium' }));
  await page.addInitScript('window.__name = (f) => f;');
  await page.addInitScript(bootFreezeScriptFor(node ? 'webgpu' : 'legacy'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`http://localhost:${ARMS[arm].port}/?sandbox=${map}${ARMS[arm].query}`, { waitUntil: 'load', timeout: 180_000 });
  await page.waitForFunction(() => (window as unknown as { __lions?: { renderer?: unknown } }).__lions?.renderer !== undefined, null, { timeout: 180_000 });
  const info = await page.evaluate(async (isNode) => {
    const lions = (window as unknown as { __lions: { renderer: PageRenderer; sim: { tickCount: number } } }).__lions;
    const r = lions.renderer;
    await r.groundTexturesSettled();
    const raf = (): Promise<void> => new Promise((done) => window.requestAnimationFrame(() => done()));
    const draw = async (frames: number, dtMs = 0): Promise<void> => {
      for (let i = 0; i < frames; i++) {
        // The node backend redraws the scene at most once an animation frame.
        if (isNode) await raf();
        r.frame(1, dtMs);
      }
      await r.whenGpuIdle();
    };
    const time = async (frames: number): Promise<number> => {
      const t: number[] = [];
      for (let i = 0; i < frames; i++) {
        await raf();
        const from = performance.now();
        r.frame(1, 0);
        await r.whenGpuIdle();
        t.push(performance.now() - from);
      }
      t.sort((a, b) => a - b);
      const mid = t.slice(Math.floor(t.length / 4), Math.ceil((t.length * 3) / 4));
      return mid.reduce((a, b) => a + b, 0) / mid.length;
    };
    const keep = new Set<Element>();
    for (let e: Element | null = r.canvas; e !== null; e = e.parentElement) keep.add(e);
    for (const e of Array.from(document.body.querySelectorAll('*'))) if (!keep.has(e)) (e as HTMLElement).style.visibility = 'hidden';
    r.canvas.style.visibility = 'visible';
    r.setDebugLayerVisible('fog', false);
    const u = r.groundMat.uniforms;
    const n = (k: string): number | null => (typeof u[k]?.value === 'number' ? (u[k].value as number) : null);
    window.__drySoil = { draw, time, view: { x: r.camera.x, y: r.camera.y }, bias: n('uSoilBias') ?? undefined };
    await draw(20, 16);
    return {
      ...r.backendInfo(), terrain2: r.groundMat.terrain2 === true, key: r.groundMat.customProgramCacheKey(), tick: lions.sim.tickCount,
      soilStrength: n('uSoilStrength'), soilBias: n('uSoilBias'), mottleStrength: n('uMottleStrength'),
      hasHeight: (u.uT2HasHeight?.value as number[] | undefined) ?? null,
      partial: r.unportedHooks().filter((h) => h.kind === 'partial').map((h) => h.key),
    };
  }, node);
  const want = node ? 'node-webgpu' : 'legacy-gl';
  if (info.kind !== want) throw new Error(`REFUSED: ${map} ${arm} draws on ${info.kind}, not ${want}`);
  if (/swiftshader|llvmpipe|software/i.test(info.adapter)) throw new Error(`REFUSED: ${map} ${arm} draws on ${info.adapter}`);
  console.log(`[boot] ${map} ${arm}: ${JSON.stringify(info)}`);
  return { page, info };
}

type At = [number, number] | [number, number, 'px'];
interface Pose {
  soil: boolean;
  layers: boolean;
  zoom: number;
  at: At | null;
}
const pose = (page: Page, p: Pose): Promise<void> =>
  page.evaluate(async (want) => {
    const r = (window as unknown as { __lions: { renderer: PageRenderer } }).__lions.renderer;
    const mine = window.__drySoil as DrySoilPage;
    const bias = r.groundMat.uniforms.uSoilBias;
    if (bias !== undefined && mine.bias !== undefined) bias.value = want.soil ? mine.bias : -10;
    r.setDebugLayerVisible('height-blend', want.layers);
    let to = want.at === null ? mine.view : { x: want.at[0], y: want.at[1] };
    if (want.at?.[2] === 'px') {
      Object.assign(r.camera, { x: mine.view.x, y: mine.view.y, zoom: 1 });
      await mine.draw(2);
      to = r.screenToWorld(want.at[0], want.at[1]);
    }
    Object.assign(r.camera, { x: to.x, y: to.y, zoom: want.zoom });
    await mine.draw(4);
  }, p);
/** A page screenshot of a WebGPU canvas reads black in headless Chromium: a node frame is copied out in the task that drew it. */
async function shoot(page: Page, node: boolean, name: string, p: Pose): Promise<PNG> {
  await pose(page, p);
  const file = path.join(OUT, `${name}.png`);
  if (!node) return PNG.sync.read(await page.screenshot({ path: file }));
  const b64 = await page.evaluate(async () => {
    const r = (window as unknown as { __lions: { renderer: PageRenderer } }).__lions.renderer;
    await new Promise<void>((done) => window.requestAnimationFrame(() => done()));
    r.frame(1, 0);
    const c = document.createElement('canvas');
    c.width = r.canvas.width;
    c.height = r.canvas.height;
    (c.getContext('2d') as CanvasRenderingContext2D).drawImage(r.canvas, 0, 0);
    await r.whenGpuIdle();
    return c.toDataURL('image/png').split(',')[1] as string;
  });
  const bytes = Buffer.from(b64, 'base64');
  writeFileSync(file, bytes);
  const png = PNG.sync.read(bytes);
  if (!png.data.some((v, i) => i % 4 !== 3 && v > 40)) throw new Error(`${name} is black`);
  return png;
}

/** The pixels whose three channels move by more than `floor` in all. */
function moved(a: PNG, b: PNG, floor: number): Uint8Array {
  if (a.width !== b.width || a.height !== b.height) throw new Error('two frames of one view differ in size');
  const d = (i: number): number => Math.abs((a.data[i] as number) - (b.data[i] as number));
  return Uint8Array.from({ length: a.width * a.height }, (_, i) => (d(i * 4) + d(i * 4 + 1) + d(i * 4 + 2) > floor ? 1 : 0));
}
const share = (m: Uint8Array): number => Number(((100 * m.reduce((a, b) => a + b, 0)) / m.length).toFixed(3));
function overlap(a: Uint8Array, b: Uint8Array): number | null {
  let both = 0;
  let any = 0;
  a.forEach((x, i) => {
    both += x & (b[i] as number);
    any += x | (b[i] as number);
  });
  return any === 0 ? null : Number((both / any).toFixed(4));
}
function meanUnder(p: PNG, m: Uint8Array): number[] | null {
  const sum = [0, 0, 0];
  let n = 0;
  m.forEach((x, i) => {
    if (x === 0) return;
    n++;
    for (let c = 0; c < 3; c++) sum[c] = (sum[c] as number) + (p.data[i * 4 + c] as number);
  });
  return n === 0 ? null : sum.map((x) => Number((x / n).toFixed(1)));
}
const median = (x: readonly number[]): number => [...x].sort((a, b) => a - b)[x.length >> 1] as number;

async function sheet(map: string): Promise<void> {
  const rows = [...ZOOMS.map((z) => [`z${z}`, ''] as const), [`z${ZOOMS[0]}`, '-layers-off'] as const];
  // From files, not data URLs: nine full frames in one document closed the browser.
  const cell = (arm: Arm, z: string, end: string): string => `<figure><img src="${map}-${z}-${arm}${end}.png"><figcaption>${arm} ${z}${end}</figcaption></figure>`;
  const html = path.join(OUT, `sheet-${map}.html`);
  // music-off: exempt -- a local HTML page of this run's own pictures; the game is never loaded on it
  const page = await browser.newPage({ viewport: { width: 2460, height: 800 } });
  writeFileSync(
    html,
    `<style>body{margin:12px;background:#181818;color:#eee;font:20px sans-serif}div{display:flex;gap:8px}figure{margin:0 0 12px}img{width:806px;display:block}</style>` +
      `<h2>${map}, ${QUALITY}</h2>${rows.map(([z, end]) => `<div>${ARM_IDS.map((a) => cell(a, z, end)).join('')}</div>`).join('')}`
  );
  await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
  await page.screenshot({ path: path.join(OUT, `sheet-${map}.jpg`), type: 'jpeg', quality: 88, fullPage: true });
  await page.close();
}

try {
  stops.push(devServerStopper(await ensureDevServer(PORT, ROOT, 'dry-soil'), 'dry-soil'));
  stops.push(devServerStopper(await ensureDevServer(BASE_PORT, BASE_TREE, 'dry-soil base'), 'dry-soil base'));
  for (const map of MAPS) {
    const pages = {} as Record<Arm, Page>;
    for (const arm of ARM_IDS) {
      const b = await boot(map, arm);
      pages[arm] = b.page;
      report[`${map} ${arm}`] = b.info;
    }
    for (const zoom of ZOOMS) {
      const at = VIEWS[map]?.[String(zoom)] ?? null;
      const frame = {} as Record<Arm, PNG>;
      const patch = {} as Record<Arm, Uint8Array>;
      const bare = {} as Record<Arm, Uint8Array>;
      for (const arm of ARM_IDS) {
        const name = `${map}-z${zoom}-${arm}`;
        frame[arm] = await shoot(pages[arm], arm !== 'today', name, { soil: true, layers: true, zoom, at });
        patch[arm] = moved(frame[arm], await shoot(pages[arm], arm !== 'today', `${name}-no-soil`, { soil: false, layers: true, zoom, at }), 24);
        const off = await shoot(pages[arm], arm !== 'today', `${name}-layers-off`, { soil: true, layers: false, zoom, at });
        bare[arm] = moved(off, await shoot(pages[arm], arm !== 'today', `${name}-layers-off-no-soil`, { soil: false, layers: false, zoom, at }), 24);
        await pose(pages[arm], { soil: true, layers: true, zoom, at });
      }
      const both = patch.today.map((x, i) => x & (patch.after[i] as number));
      const row = {
        patchPercent: { today: share(patch.today), before: share(patch.before), after: share(patch.after) },
        overlapTodayAfter: overlap(patch.today, patch.after),
        overlapTodayAfterLayersOff: overlap(bare.today, bare.after),
        rgbUnderPatches: { today: meanUnder(frame.today, both), before: meanUnder(frame.before, both), after: meanUnder(frame.after, both) },
        changedPercentBeforeAfter: share(moved(frame.before, frame.after, 0)),
      };
      report[`${map} z${zoom}`] = row;
      console.log(`[look] ${map} z${zoom}: ${JSON.stringify(row)}`);
      if (!TIMED.includes(map)) continue;
      const cells: { before: number[]; after: number[] } = { before: [], after: [] };
      for (let r = 0; r < ROUNDS; r++) {
        for (const arm of r % 2 === 0 ? (['before', 'after'] as const) : (['after', 'before'] as const)) {
          cells[arm].push(await pages[arm].evaluate((n) => (window.__drySoil as DrySoilPage).time(n), FRAMES));
        }
      }
      const deltas = cells.after.map((x, i) => Number((x - (cells.before[i] as number)).toFixed(2)));
      const ms = { before: Number(median(cells.before).toFixed(2)), after: Number(median(cells.after).toFixed(2)), deltaMedian: median(deltas), deltas, load: Number(os.loadavg()[0]?.toFixed(1)) };
      report[`${map} z${zoom} ms`] = ms;
      console.log(`[ms] ${map} z${zoom}: ${JSON.stringify(ms)}`);
    }
    for (const arm of ARM_IDS) await pages[arm].close();
    await sheet(map);
  }
} catch (e) {
  refused = e instanceof Error ? (e.stack ?? e.message) : String(e);
} finally {
  await browser.close();
  for (const s of stops) s();
}
report.console = [...consoleLines];
report.failed = refused;
report.loadAtEnd = os.loadavg()[0];
writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(`[console] ${consoleLines.size} line(s)\n${[...consoleLines].join('\n')}`);
console.log(`[out] ${OUT}\n[tidy] git worktree remove --force ${BASE_TREE}`);
if (refused !== null) {
  console.error(`dry-soil: FAILED: ${refused}`);
  process.exit(refused.includes('REFUSED') ? 2 : 1);
}
process.exit(0);
