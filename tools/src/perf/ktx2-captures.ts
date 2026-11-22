/**
 * SPIKE (KTX2/Basis): the A/B sheet. One Metal browser, three sequential pages (baseline JPEG, `&ktx2=uastc`,
 * `&ktx2=etc1s`) of the SAME sandbox frame, photographed at a close-up and a play zoom for each sample (the Lavi,
 * a `house`, an `inf_squad` and open ground), plus load-time readings.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/ktx2-captures.ts <outDir> [--map=wadi_tarfan] [--probe]
 *
 * Own server on `KTX2_CAPTURE_PORT` (else 5192), music off, Metal via ui-review/gpu.ts. Stops only the server it started.
 */
import { chromium, type Page } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devServerStopper, ensureDevServer, readUnmaskedRenderer } from '../golden-diff/browser';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { claimGpuBackend, gpuLaunchArgs } from '../ui-review/gpu';

const TAG = 'ktx2-captures';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const argv = process.argv.slice(2);
const arg = (n: string, d: string): string => argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const out = argv.find((a) => !a.startsWith('--')) ?? '.superpowers/ktx2-captures';
const map = arg('map', 'wadi_tarfan');
const probe = argv.includes('--probe');
const port = await claimPort(TAG, 'KTX2_CAPTURE_PORT', 5192);
const backend = claimGpuBackend(TAG);
fs.mkdirSync(out, { recursive: true });
const stopServer = devServerStopper(await ensureDevServer(port, REPO_ROOT, TAG), TAG);
const base = `http://localhost:${port}`;

interface L {
  __lions: {
    step(n: number): number;
    renderer: { camera: { x: number; y: number; zoom: number }; frame(a: number, dt: number): void; groundTexturesSettled?(): Promise<void> };
    sim: {
      unitTypes: { id: string }[];
      structureTypes: { id: string }[];
      structures: { alive: Uint8Array; typeIdx: Uint16Array; cx: Int32Array; cy: Int32Array };
      spawn(typeIdx: number, side: number, x: number, y: number): number;
    };
  };
}
const FIXED = 65536;
const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(backend) });
const gpu = await readUnmaskedRenderer(browser);
console.log(`[${TAG}] backend ${backend}, GPU ${gpu}, viewport 1440x900 dpr 1, map ${map}`);

interface Run { mode: string; ms: Record<string, number>; formats: string[] }
const runs: Run[] = [];

async function frames(page: Page, n: number): Promise<void> {
  await page.evaluate((c) => { const r = (window as unknown as L).__lions.renderer; for (let i = 0; i < c; i++) r.frame(1, 1000 / 60); }, n);
}
async function cam(page: Page, x: number, y: number, zoom: number): Promise<void> {
  await page.evaluate(([cx, cy, cz]) => { const c = (window as unknown as L).__lions.renderer.camera; c.x = cx; c.y = cy; c.zoom = cz; }, [x, y, zoom]);
  await page.waitForTimeout(1500);
  await frames(page, 3);
  const z = await page.evaluate(() => (window as unknown as L).__lions.renderer.camera.zoom);
  if (Math.abs(z - zoom) > 0.01) console.log(`  WARNING camera zoom is ${z}, asked ${zoom}`);
}

async function runMode(mode: string): Promise<void> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.addInitScript(musicOffInitScript());
  await page.addInitScript('performance.setResourceTimingBufferSize(20000)');
  // JPEG decode wall time per image (the baseline half of the load comparison); KTX2 transcode is `__ktx2Parse`.
  await page.addInitScript(`(() => { const o = window.createImageBitmap.bind(window); window.__jpegDecode = []; window.createImageBitmap = function (src, ...a) { const t0 = performance.now(); return o(src, ...a).then((b) => { window.__jpegDecode.push({ w: b.width, h: b.height, ms: performance.now() - t0 }); return b; }); }; })()`);
  page.on('requestfinished', (r) => { if (/ktx2-spike|\/meshes\/(vehicles\/mbt_lavi|buildings\/house|inf_squad)|desert_sand_tile|basis_transcoder/.test(r.url())) console.log(`  fetched[${mode}]`, r.url().split('/').slice(-3).join('/')); });
  page.on('console', (m) => { const t = m.text(); if (/\[lions\]|ktx|KTX|rror/.test(t)) console.log(`  page[${mode}]:`, t.slice(0, 240)); });
  page.on('pageerror', (e) => console.log(`  pageerror[${mode}]:`, String(e).slice(0, 240)));
  const t0 = Date.now();
  await page.goto(`${base}/?sandbox=${map}&sur${mode === 'jpeg' ? '' : `&ktx2=${mode}`}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as unknown as L).__lions?.renderer, null, { timeout: 90000 });
  const tReady = Date.now() - t0;
  await page.evaluate(() => (window as unknown as L).__lions.renderer.groundTexturesSettled?.());
  await page.waitForTimeout(8000); // GLBs + transcode land
  const placed = await page.evaluate(({ FIXED, probe }) => {
    const L = (window as unknown as L).__lions;
    const sx = L.sim.structures;
    const houses: [number, number][] = [];
    const seen: Record<string, number> = {};
    for (let s = 0; s < sx.alive.length; s++) {
      if (!sx.alive[s]) continue;
      const id = L.sim.structureTypes[sx.typeIdx[s]]?.id ?? '?';
      seen[id] = (seen[id] ?? 0) + 1;
      if (id === 'house') houses.push([sx.cx[s] / FIXED, sx.cy[s] / FIXED]);
    }
    return { seen, houses, probe };
  }, { FIXED, probe });
  console.log(`[${mode}] ready ${tReady} ms; structures`, JSON.stringify(placed.seen), 'houses', JSON.stringify(placed.houses.slice(0, 4)));
  // Spawn the Lavi and the squad on open ground near the map centre line (same tiles every run).
  const spots = await page.evaluate(({ FIXED }) => {
    const L = (window as unknown as L).__lions;
    const lavi = L.sim.unitTypes.findIndex((u) => u.id === 'mbt_lavi');
    const squad = L.sim.unitTypes.findIndex((u) => u.id === 'inf_squad');
    L.sim.spawn(lavi, 0, 23 * FIXED, 23 * FIXED);
    L.sim.spawn(squad, 0, 26 * FIXED, 23 * FIXED);
    L.step(20);
    return true;
  }, { FIXED });
  void spots;
  await page.waitForTimeout(4000);
  await frames(page, 6);
  if (!probe) {
    const shots: [string, number, number, number][] = [
      ['lavi-close', 23, 23, 2.4], ['lavi-play', 24.5, 23, 1.0],
      ['squad-close', 26, 23, 2.4], ['squad-play', 26, 23, 1.0],
      ['ground-close', 20, 20, 2.4], ['ground-play', 20, 20, 1.0],
    ];
    // The house at (26,16) stands in sight of the Lavi and is lit; (43,11) sits in shade, where a texture error cannot show.
    const h = placed.houses.find((p) => p[0] === 26 && p[1] === 16) ?? placed.houses[0];
    if (h) shots.push(['house-close', h[0], h[1], 2.0], ['house-play', h[0], h[1], 1.0]);
    for (const [name, x, y, z] of shots) {
      await cam(page, x, y, z);
      await page.screenshot({ path: path.join(out, `${name}.${mode}.png`) });
    }
  }
  const ms = await page.evaluate(() =>
    Object.fromEntries(
      performance.getEntriesByType('resource')
        .filter((e) => /mbt_lavi\.glb|house(_wreck)?\.glb|inf_squad\.glb|desert_sand_tile|basis_transcoder/.test(e.name))
        .map((e) => [e.name.split('/').slice(-2).join('/'), Math.round(e.duration)])
    )
  );
  const decode = await page.evaluate(() => {
    const w = window as unknown as { __jpegDecode?: { w: number; h: number; ms: number }[]; __ktx2Parse?: { ms: number; bytes: number }[] };
    const big = (w.__jpegDecode ?? []).filter((d) => d.w >= 1024);
    return { jpegBig: big.length, jpegMsSum: big.reduce((a, d) => a + d.ms, 0), ktx2N: (w.__ktx2Parse ?? []).length, ktx2MsSum: (w.__ktx2Parse ?? []).reduce((a, d) => a + d.ms, 0), ktx2List: (w.__ktx2Parse ?? []).map((d) => `${Math.round(d.bytes / 1024)}KiB:${Math.round(d.ms)}ms`), jpegList: big.map((d) => `${d.w}x${d.h}:${Math.round(d.ms)}ms`) };
  });
  console.log(`[${mode}] decode`, JSON.stringify(decode));
  // Which base-colour maps in the live scene are compressed, and which mesh draws them (proves each sample is on the KTX2 path).
  const maps = await page.evaluate(() => {
    const scene = (window as unknown as { __lions: { renderer: { scene?: { traverse(f: (o: unknown) => void): void } } } }).__lions.renderer.scene;
    const seen = new Map<string, string>();
    scene?.traverse((o) => {
      const m = (o as { material?: { map?: { isCompressedTexture?: boolean; id: number; image?: { width: number; height: number }; mipmaps?: unknown[]; format?: number } | null } }).material;
      const t = m?.map;
      if (!t || !t.image || t.image.width < 1024) return;
      seen.set(String(t.id), `${(o as { name?: string }).name ?? '?'} ${t.image.width}x${t.image.height} ${t.isCompressedTexture ? 'COMPRESSED fmt ' + t.format : 'plain'}`);
    });
    return [...seen.values()];
  });
  console.log(`[${mode}] maps>=1024:`, JSON.stringify(maps));
  const fmts = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    return gl ? (gl.getSupportedExtensions() ?? []).filter((e) => /compressed|astc|bptc|etc/i.test(e)) : [];
  });
  runs.push({ mode, ms: { readyMs: tReady, ...ms }, formats: fmts });
  await ctx.close();
}

for (const m of ['jpeg', 'uastc', 'etc1s']) await runMode(m);
fs.writeFileSync(path.join(out, 'runs.json'), JSON.stringify(runs, null, 1));
console.log(JSON.stringify(runs, null, 1));
await browser.close();
stopServer();
