/**
 * GH-3136: what the minimap shows after a house falls, on two builds side by side.
 *
 * The minimap's ground is a top-down photograph of the scene, kept until something retakes it. This instrument fells ONE house
 * through the path a shell takes (`sim.debugDestroyStructure`) and photographs the minimap canvas before the fall, 3 seconds
 * after it and 20 seconds after it, on each of two or three production builds, in one headless browser. It also reads when the
 * photograph was retaken (`renderer.groundPhotoStats()`, GH-3100) and writes one sheet with every picture enlarged.
 *
 *   npx tsx tools/src/perf/minimap-photo-captures.ts <out dir> --before=<dist dir> [--part1=<dist dir>] --now=<dist dir>
 *       [--map=long_crest] [--gpu=metal|swiftshader] [--port=5191] [--servers-only]
 *
 * Each `<dist dir>` is a `vite build --outDir <dir>` of one revision; this tool serves them with `vite preview` on `--port`,
 * one after the other (vite allows one preview of a project at a time), refuses a port something else holds, and stops each
 * server's process group before the next. It builds nothing and checks nothing out: which revision a dist holds is the
 * caller's statement, printed back with the pictures. `--servers-only` starts and stops both servers and no browser.
 *
 * Pictures, never a gate: a human reads the sheet. It refuses to write one when no house fell or the minimap never drew.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { devServerStopper, isServerUp } from '../golden-diff/browser';
import { claimGpuBackend, gpuLaunchArgs } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort, portBusy } from '../ui-review/port';

const TAG = 'minimap-photo';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function flag(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? undefined : hit.slice(name.length + 3);
}
function fail(message: string): never {
  console.error(`[${TAG}] ${message}`);
  process.exit(2);
}

const outDir = process.argv[2];
if (outDir === undefined || outDir.startsWith('--')) fail('usage: minimap-photo-captures.ts <out dir> --before=<dist dir> --now=<dist dir>');
const builds = [
  { label: 'before', dist: flag('before') },
  // Optional: a revision between the two (the first of two parts that land apart).
  ...(flag('part1') === undefined ? [] : [{ label: 'part1', dist: flag('part1') }]),
  { label: 'now', dist: flag('now') },
].map((b) => {
  if (b.dist === undefined) fail(`--${b.label}=<dist dir> is required`);
  const dist = path.resolve(b.dist);
  if (!fs.existsSync(path.join(dist, 'index.html'))) fail(`--${b.label}: ${dist} holds no index.html (run \`vite build --outDir\` first)`);
  return { label: b.label, dist };
});
const mapId = flag('map') ?? 'long_crest';
// Refuses a held port, exit 2, before anything starts (`--port=<n>` or MINIMAP_PHOTO_PORT).
const port = await claimPort(TAG, 'MINIMAP_PHOTO_PORT', 5191);
if (port === 5177) fail("port 5177 is the lead's; pass --port=<n>");
const gpu = claimGpuBackend(TAG);
fs.mkdirSync(outDir, { recursive: true });

interface PhotoStats {
  taken: number;
  held: number;
  forced: number;
  holding: boolean;
}
interface LionsWindow {
  __lions?: {
    sim: {
      tickCount: number;
      structureCount: number;
      structures: { alive: Uint8Array; typeIdx: ArrayLike<number>; minX: ArrayLike<number>; maxX: ArrayLike<number>; minY: ArrayLike<number>; maxY: ArrayLike<number> };
      structureTypes: Array<{ id: string }>;
      debugDestroyStructure(id: number): void;
    };
    renderer: { groundPhotoStats?: () => PhotoStats };
    goto(x: number, y: number): unknown;
    units(): Array<{ x: number; y: number }>;
  };
}

async function startPreview(dist: string): Promise<ChildProcess> {
  if (await portBusy(port)) fail(`port ${port} is held by something else; pass --port=<n>`);
  const child = spawn('pnpm', ['--filter', '@lions/app', 'exec', 'vite', 'preview', '--outDir', dist, '--port', String(port), '--strictPort'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  // What the server said, kept for the refusal below: a preview that does not come up has always printed why.
  let said = '';
  child.stdout?.on('data', (d: Buffer) => (said += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (said += d.toString()));
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await isServerUp(port)) return child;
    await new Promise((r) => setTimeout(r, 250));
  }
  devServerStopper(child, TAG)();
  fail(`vite preview of ${dist} did not come up on :${port} in 60 s. It said:\n${said.trim() || '(nothing)'}`);
}

interface Reading {
  label: string;
  house: { id: number; x: number; y: number };
  renderer: string;
  fallTick: number;
  /** Ticks after the fall at which the photograph count went up, read every 50 ms for 5 s. */
  retakesAtTick: number[];
  statsBefore: PhotoStats | null;
  statsAfter: PhotoStats | null;
  files: { before: string; s3: string; s20: string; world: string };
}

async function photographBuild(browser: Browser, label: string): Promise<Reading> {
  const page: Page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await page.addInitScript(musicOffInitScript());
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/?sandbox=${mapId}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as unknown as LionsWindow).__lions?.renderer, null, { timeout: 120_000 });
  await page.waitForTimeout(2500);

  // The house nearest the player's own force: the ground there is explored, so the minimap draws it.
  const house = await page.evaluate(() => {
    const L = (window as unknown as LionsWindow).__lions;
    if (!L) return null;
    const own = L.units();
    const cx = own.reduce((a, u) => a + u.x, 0) / Math.max(1, own.length);
    const cy = own.reduce((a, u) => a + u.y, 0) / Math.max(1, own.length);
    const st = L.sim.structures;
    let best: { id: number; x: number; y: number } | null = null;
    let bestD = Infinity;
    for (let s = 0; s < L.sim.structureCount; s++) {
      if (st.alive[s] !== 1 || L.sim.structureTypes[st.typeIdx[s]!]?.id !== 'house') continue;
      const x = (st.minX[s]! + st.maxX[s]! + 1) / 2;
      const y = (st.minY[s]! + st.maxY[s]! + 1) / 2;
      const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (d < bestD) {
        bestD = d;
        best = { id: s, x, y };
      }
    }
    if (best) L.goto(best.x, best.y);
    return best;
  });
  if (house === null) fail(`${label}: ${mapId} stands no living house`);
  await page.waitForTimeout(2000);

  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
  const minimap = page.locator('canvas.rl-minimap').first();
  if ((await minimap.count()) === 0) fail(`${label}: no canvas.rl-minimap on the page`);
  const file = (name: string): string => path.join(outDir, `${label}-${name}.png`);
  const stats = (): Promise<PhotoStats | null> => page.evaluate(() => (window as unknown as LionsWindow).__lions?.renderer.groundPhotoStats?.() ?? null);

  await minimap.screenshot({ path: file('minimap-before-the-fall') });
  const statsBefore = await stats();
  const fallTick = await page.evaluate((id) => {
    const L = (window as unknown as LionsWindow).__lions;
    if (!L) return -1;
    L.sim.debugDestroyStructure(id);
    return L.sim.tickCount;
  }, house.id);
  const fellAt = Date.now();
  const retakesAtTick: number[] = [];
  let taken = statsBefore?.taken ?? 0;
  let worldShot = false;
  while (Date.now() - fellAt < 5000) {
    const now = await page.evaluate(() => {
      const L = (window as unknown as LionsWindow).__lions;
      return L ? { tick: L.sim.tickCount, taken: L.renderer.groundPhotoStats?.().taken ?? 0 } : null;
    });
    if (now && now.taken > taken) {
      taken = now.taken;
      retakesAtTick.push(now.tick - fallTick);
    }
    if (!worldShot && Date.now() - fellAt >= 400) {
      worldShot = true;
      await page.screenshot({ path: file('world-at-the-fall') });
    }
    if (Date.now() - fellAt >= 3000 && !fs.existsSync(file('minimap-3s-after'))) await minimap.screenshot({ path: file('minimap-3s-after') });
    await page.waitForTimeout(50);
  }
  await page.waitForTimeout(Math.max(0, 20_000 - (Date.now() - fellAt)));
  await minimap.screenshot({ path: file('minimap-20s-after') });
  const statsAfter = await stats();
  const fell = await page.evaluate((id) => (window as unknown as LionsWindow).__lions?.sim.structures.alive[id] === 0, house.id);
  if (!fell) fail(`${label}: the house did not fall`);
  if (errors.length > 0) console.log(`[${TAG}] ${label}: page errors: ${errors.join(' | ')}`);
  await page.close();
  return {
    label,
    house,
    renderer,
    fallTick,
    retakesAtTick,
    statsBefore,
    statsAfter,
    files: { before: file('minimap-before-the-fall'), s3: file('minimap-3s-after'), s20: file('minimap-20s-after'), world: file('world-at-the-fall') },
  };
}

// One server at a time, on one port: vite refuses a second preview of the same project while the first runs (its command
// lock), so each build is served, photographed and stopped before the next. `--servers-only` proves both come up, with no browser.
const serve = async (b: { label: string; dist: string }): Promise<() => void> => {
  const stop = devServerStopper(await startPreview(b.dist), TAG);
  console.log(`[${TAG}] ${b.label}: ${b.dist} is served on :${port}`);
  return stop;
};
/** The port is free again: the next preview must not find the last one still listening. */
const released = async (): Promise<void> => {
  const deadline = Date.now() + 15_000;
  while ((await portBusy(port)) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
};
if (process.argv.includes('--servers-only')) {
  for (const b of builds) {
    (await serve(b))();
    await released();
  }
  console.log(`[${TAG}] --servers-only: both came up; no browser was started.`);
  process.exit(0);
}
const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(gpu) });
const readings: Reading[] = [];
let stopServer: (() => void) | null = null;
try {
  for (const b of builds) {
    stopServer = await serve(b);
    readings.push(await photographBuild(browser, b.label));
    stopServer();
    stopServer = null;
    await released();
  }
  // The sheet: the six minimap pictures at four times their size, nearest-neighbour, so a pixel stays a pixel.
  const cell = (r: Reading, f: string, caption: string): string =>
    `<figure><img src="${pathToFileURL(f).href}"><figcaption>${r.label}: ${caption}</figcaption></figure>`;
  const row = (r: Reading): string =>
    cell(r, r.files.before, 'before the fall') + cell(r, r.files.s3, '3 s after') + cell(r, r.files.s20, '20 s after');
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:16px;background:#fff;font:14px sans-serif;color:#000}
    .row{display:flex;gap:16px;margin-bottom:16px}
    figure{margin:0} img{display:block;image-rendering:pixelated;zoom:4;border:1px solid #888}
    figcaption{margin-top:4px}
  </style>
  <p>The minimap after one house falls, ${mapId}. ${readings.map((r) => `${r.label}: house ${r.house.id} at tile (${r.house.x}, ${r.house.y}), photograph retaken ${r.retakesAtTick.length === 0 ? 'never in 5 s' : `at tick +${r.retakesAtTick.join(', +')}`}`).join('; ')}. ${readings[0]?.renderer ?? ''}, 1280x720, DPR 1.</p>
  ${readings.map((r) => `<div class="row">${row(r)}</div>`).join('')}`;
  const sheetHtml = path.join(outDir, 'sheet.html');
  fs.writeFileSync(sheetHtml, html);
  // music-off: exempt -- the sheet is a local HTML file of pictures, not the game.
  const sheet = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await sheet.goto(pathToFileURL(sheetHtml).href, { waitUntil: 'load' });
  await sheet.screenshot({ path: path.join(outDir, 'sheet.png'), fullPage: true });
  await sheet.close();
  fs.writeFileSync(path.join(outDir, 'readings.json'), JSON.stringify({ map: mapId, gpu, viewport: '1280x720 DPR 1', builds, readings }, null, 2));
  for (const r of readings) {
    console.log(`[${TAG}] ${r.label}: ${r.renderer}; house ${r.house.id} at (${r.house.x}, ${r.house.y}); fell at tick ${r.fallTick}; photograph retaken at tick +[${r.retakesAtTick.join(', ')}]; taken ${r.statsBefore?.taken ?? '?'} -> ${r.statsAfter?.taken ?? '?'}, forced ${r.statsAfter?.forced ?? '?'}`);
  }
  console.log(`[${TAG}] sheet: ${path.join(outDir, 'sheet.png')}`);
} finally {
  await browser.close();
  stopServer?.();
}
// A harness script must exit: the preview servers' pipes are destroyed above, and nothing else is owed.
process.exit(0);
