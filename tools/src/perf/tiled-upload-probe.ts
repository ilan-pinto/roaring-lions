/**
 * GH-3146: what it costs to put one 2048 base colour on the graphics card, whole or in parts.
 *
 * A ruin's own base colour (`house_wreck.glb` and four more) is still uploaded in play: three allocates the texture, uploads
 * the picture and builds its mipmaps in the frame that first draws it, and GH-3100's note reads that frame at 28 to 39 ms.
 * Option 2 of GH-3146 spreads that over several frames. This instrument measures whether it CAN be spread, before anything is
 * built: it serves `tiled-upload-probe.html`, which does the same WebGL2 calls three r186 does on a bare canvas, and times
 * each scheme one step a frame, every frame ended by a 1-pixel `readPixels` so the graphics process has finished the work.
 *
 *   npx tsx tools/src/perf/tiled-upload-probe.ts <out dir> [--glb=assets/meshes/buildings/house_wreck.glb]
 *       [--gpu=metal|swiftshader] [--port=5192] [--reps=30] [--base=0,12] [--break=skip] [--three]
 *
 * It refuses a port something else holds (exit 2; `--port=<n>` or TILED_UPLOAD_PORT picks another).
 *
 * `--base` is a list of synthetic loads: for each, the page draws blended full-screen quads until a frame with no step takes
 * that many milliseconds, then measures every scheme on that busy card (0: no load). A step's COST is its frame's time less
 * the median frame with no step at the same load. The sheet gives the median, the p95 and the worst of each step, and the
 * worst step of each scheme: that last number, added to the game's own frame, is what must stay under 33 ms.
 *
 * What it is not: the game. No three, no scene, no other uploads in flight. It bounds the upload itself on one machine and
 * one backend, stated in the sheet. A number from SwiftShader says nothing about a graphics card.
 *
 * `--three` runs the other page, `tiled-upload-three.html`: the SHIPPED queue (`packages/render/src/three/units/tiled-upload.ts`,
 * served transpiled) against the real three `WebGLRenderer`. It uploads the picture whole (`initTexture`) and in tiles through
 * the queue, one step a frame, compares the two textures level by level with `textureLod` (levels 0, 1, 2, 4, 8 and 11, a 64 x
 * 64 grid each), and times each step. It exits 1 when a level differs by more than 1 of 255, when a level read nothing, or
 * when the after-upload hook did not run exactly once after the last tile; `--three --break=skip` must be refused.
 *
 * GH-3302: `--three --arm=webgpu` (or `--arm=webgl2`) is the same comparison on three's `WebGPURenderer`, through the node boot's own
 * uploader (`backend/node-tile-upload.ts`). `--break=three` there puts the queue on three's own `copyTextureToTexture` instead, which
 * must be refused: it is why that file exists. WebGPU on `--gpu=swiftshader` runs in software: right for the picture, not for a time.
 *
 * The tool's own check: every scheme must end with the SAME texture as the whole upload (ten probe pixels, within a
 * tolerance), or the run is refused, exit 1. `--break=skip` uploads every tile from the picture's top-left corner and must be
 * refused; that is the check's falsification.
 */
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import ts from 'typescript';
import { isMain } from '../../is-main.mjs';
import { claimGpuBackend, gpuLaunchArgs } from '../ui-review/gpu';
import { claimPort } from '../ui-review/port';

const TAG = 'tiled-upload';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');

function flag(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? undefined : hit.slice(name.length + 3);
}
function fail(message: string, code = 2): never {
  console.error(`[${TAG}] ${message}`);
  process.exit(code);
}

interface Step {
  label: string;
  ms: number[];
}
interface Case {
  name: string;
  probe: number[][];
  steps: Step[];
}
interface PageResult {
  renderer: string;
  picture: string;
  canvas: string;
  reps: number;
  loadQuads: number;
  baseline: number[];
  baselineAfter: number[];
  cases: Case[];
}

/** The value at quantile `q` of `values` (nearest rank; the worst for a short list). */
export function quantile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

/** The largest per-channel difference between two probes, top-level points and the low-level point apart. */
export function probeDelta(a: readonly number[][], b: readonly number[][]): { top: number; low: number } {
  let top = 0;
  let low = 0;
  for (let i = 0; i < a.length; i++) {
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a[i][c] - (b[i]?.[c] ?? Infinity));
      if (i === a.length - 1) low = Math.max(low, d);
      else top = Math.max(top, d);
    }
  }
  return { top, low };
}

/** A scheme's top level must be the whole upload's to this many steps of 255; a low level may differ by resampling. */
const TOP_TOLERANCE = 2;
const LOW_TOLERANCE = 24;

interface ThreeResult {
  renderer: string;
  three: string;
  reps: number;
  idleMs: number[];
  wholeMs: number[];
  stepMs: number[][];
  firstDrawMs: { whole: number[]; tiled: number[] };
  levels: { level: number; maxDelta: number; lit: number }[];
  hook: [number, number][];
}

/** Why a `--three` run is refused, or null. A level must match to 1 of 255 and must have read something. */
export function threeRefusal(r: Pick<ThreeResult, 'levels' | 'hook' | 'stepMs'>): string | null {
  if (r.levels.length === 0) return 'no level was compared';
  for (const l of r.levels) {
    if (l.lit === 0) return `level ${l.level} read nothing: the comparison is of two black textures`;
    if (l.maxDelta > 1) return `level ${l.level} of the tiled texture is off the whole upload's by ${l.maxDelta} of 255`;
  }
  for (const [whole, tiled] of r.hook) {
    if (whole !== 1 || tiled !== 1) return `the after-upload hook ran ${whole} time(s) for the whole upload and ${tiled} for the tiled one; each must be 1`;
  }
  if (r.stepMs.some((steps) => steps.length !== r.stepMs[0].length)) return 'the repetitions took different numbers of steps';
  return null;
}

const QUEUE_SOURCE = path.join(REPO_ROOT, 'packages/render/src/three/units/tiled-upload.ts');
const NODE_UPLOADER_SOURCE = path.join(REPO_ROOT, 'packages/render/src/three/backend/node-tile-upload.ts');
/** The renderers `--three` runs on. */
const ARMS = ['legacy', 'webgpu', 'webgl2'] as const;

async function main(): Promise<void> {
  const outDir = process.argv[2];
  if (outDir === undefined || outDir.startsWith('--')) fail('usage: tiled-upload-probe.ts <out dir> [--glb=] [--gpu=] [--port=] [--reps=] [--base=0,12]');
  const glb = path.resolve(REPO_ROOT, flag('glb') ?? 'assets/meshes/buildings/house_wreck.glb');
  if (!fs.existsSync(glb)) fail(`--glb: ${glb} does not exist`);
  // Refuses a held port, exit 2, before anything starts (`--port=<n>` or TILED_UPLOAD_PORT).
  const port = await claimPort(TAG, 'TILED_UPLOAD_PORT', 5192);
  if (port === 5177) fail("port 5177 is the lead's; pass --port=");
  const reps = Number(flag('reps') ?? 30);
  const bases = (flag('base') ?? '0,12').split(',').map(Number);
  if (!Number.isInteger(reps) || reps < 1 || bases.some((b) => !Number.isFinite(b) || b < 0)) fail('--reps is a count and --base a list of milliseconds');
  const broken = flag('break');
  const arm = flag('arm') ?? 'legacy';
  if (!(ARMS as readonly string[]).includes(arm)) fail(`--arm is one of ${ARMS.join(', ')}`);
  if (arm !== 'legacy' && !process.argv.includes('--three')) fail('--arm needs --three: the bare page is WebGL only');
  const gpu = claimGpuBackend(TAG);
  fs.mkdirSync(outDir, { recursive: true });

  const viaThree = process.argv.includes('--three');
  const threeBuild = path.dirname(createRequire(path.join(REPO_ROOT, 'packages/render/package.json')).resolve('three'));
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/favicon.ico') {
      // Full Chromium asks for one; a 404 would read as a page error.
      res.writeHead(204);
      res.end();
    } else if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(HERE, 'tiled-upload-probe.html')));
    } else if (url.pathname === '/three.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(HERE, 'tiled-upload-three.html')));
    } else if (/^\/three\/three\.(module|core|webgpu|tsl)\.js$/.test(url.pathname)) {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(fs.readFileSync(path.join(threeBuild, path.basename(url.pathname))));
    } else if (url.pathname === '/tiled-upload.js' || url.pathname === '/node-tile-upload.js') {
      // The shipped module, types stripped: nothing of it is rewritten.
      const js = ts.transpileModule(fs.readFileSync(url.pathname === '/tiled-upload.js' ? QUEUE_SOURCE : NODE_UPLOADER_SOURCE, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(js.outputText);
    } else if (url.pathname === '/glb') {
      res.writeHead(200, { 'content-type': 'model/gltf-binary' });
      res.end(fs.readFileSync(glb));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  let exit = 0;
  // WebGPU has its own switches; in software it needs its own adapter too (`--use-angle` is WebGL's).
  const webgpuArgs = arm !== 'webgpu' ? [] : ['--enable-unsafe-webgpu', ...(gpu === 'swiftshader' ? ['--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan'] : [])];
  const browser = await chromium.launch({ headless: true, args: [...gpuLaunchArgs(gpu), ...webgpuArgs] });
  try {
    if (viaThree) {
      // music-off: exempt -- a bare three page served by this tool, not the game: it has no audio and no settings.
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })).newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await page.goto(`http://127.0.0.1:${port}/three.html?arm=${arm}&reps=${reps}${broken === undefined ? '' : `&break=${broken}`}`);
      const deadline = Date.now() + 15 * 60_000;
      let r: ThreeResult | undefined;
      while (r === undefined) {
        if (errors.length > 0) fail(`the page failed: ${errors[0]}`, 1);
        if (Date.now() > deadline) fail('the page did not finish in 15 minutes', 1);
        await page.waitForTimeout(500);
        r = (await page.evaluate(() => (window as unknown as { __result?: unknown }).__result)) as ThreeResult | undefined;
      }
      fs.writeFileSync(path.join(outDir, 'three-readings.json'), JSON.stringify({ gpu, glb: path.relative(REPO_ROOT, glb), result: r }, null, 1));
      const refusal = threeRefusal(r);
      if (refusal !== null) {
        console.error(`[${TAG}] REFUSED: ${refusal}`);
        exit = 1;
      } else {
        const idle = quantile(r.idleMs, 0.5);
        const stepCount = r.stepMs[0].length;
        const lines = [
          `# Tiled upload through three (GH-3146)`,
          '',
          `- the shipped queue against three r${r.three}, arm ${arm}; picture: ${path.relative(REPO_ROOT, glb)} base colour`,
          `- backend asked: ${gpu}; renderer reported: ${r.renderer}`,
          `- ${r.reps} repetitions; milliseconds over the median idle frame (${idle.toFixed(2)})`,
          `- the tiled texture matches the whole upload at levels ${r.levels.map((l) => `${l.level} (off by ${l.maxDelta})`).join(', ')}`,
          '',
          '| what | frames | cost median | cost p95 | cost worst |',
          '|---|---|---|---|---|',
        ];
        const row = (label: string, ms: number[]): void => {
          const cost = ms.map((v) => v - idle);
          lines.push(`| ${label} | ${ms.length} | ${quantile(cost, 0.5).toFixed(2)} | ${quantile(cost, 0.95).toFixed(2)} | ${Math.max(...cost).toFixed(2)} |`);
        };
        row('whole, three\'s initTexture', r.wholeMs);
        row('tiled: the allocation', r.stepMs.map((s) => s[0]));
        row(`tiled: a tile (${stepCount - 2} of them, the last apart)`, r.stepMs.flatMap((s) => s.slice(1, -1)));
        row('tiled: the last tile, with the mipmaps and the hook', r.stepMs.map((s) => s[stepCount - 1]));
        row('first draw of the whole one', r.firstDrawMs.whole);
        row('first draw of the tiled one', r.firstDrawMs.tiled);
        fs.writeFileSync(path.join(outDir, 'three-sheet.md'), lines.join('\n'));
        console.log(lines.join('\n'));
      }
      await page.context().close();
    } else {
      const runs: { base: number; result: PageResult }[] = [];
      for (const base of bases) {
        // music-off: exempt -- a bare WebGL page served by this tool, not the game: it has no audio and no settings.
        const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })).newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => {
          if (m.type() === 'error') errors.push(m.text());
        });
        await page.goto(`http://127.0.0.1:${port}/?reps=${reps}&base=${base}${broken === undefined ? '' : `&break=${broken}`}`);
        const deadline = Date.now() + 15 * 60_000;
        let result: PageResult | undefined;
        while (result === undefined) {
          if (errors.length > 0) fail(`the page failed: ${errors[0]}`, 1);
          if (Date.now() > deadline) fail('the page did not finish in 15 minutes', 1);
          await page.waitForTimeout(500);
          result = (await page.evaluate(() => (window as unknown as { __result?: unknown }).__result)) as PageResult | undefined;
        }
        runs.push({ base, result });
        await page.context().close();
      }

      const lines: string[] = [];
      const first = runs[0].result;
      lines.push(`# Tiled upload probe (GH-3146)`, '');
      lines.push(`- picture: ${path.relative(REPO_ROOT, glb)} base colour, ${first.picture}`);
      lines.push(`- backend asked: ${gpu}; renderer reported: ${first.renderer}`);
      lines.push(`- canvas ${first.canvas}, DPR 1, headless; ${first.reps} repetitions a scheme`);
      lines.push(`- a step's cost is its frame less the median frame with no step at the same load; milliseconds`);
      lines.push(`- "a later frame" draws the finished texture and does nothing else: read "first draw" and the one-frame schemes against it`, '');
      for (const { base, result } of runs) {
        const idle = quantile(result.baseline, 0.5);
        const idleAfter = quantile(result.baselineAfter, 0.5);
        lines.push(`## Load: ${base === 0 ? 'none' : `about ${base} ms a frame (${result.loadQuads} quads)`}`, '');
        lines.push(`A frame with no step: median ${idle.toFixed(2)}, p95 ${quantile(result.baseline, 0.95).toFixed(2)} before; median ${idleAfter.toFixed(2)} after.`, '');
        lines.push('| scheme | step | frames | cost median | cost p95 | cost worst |', '|---|---|---|---|---|---|');
        const whole = result.cases[0];
        for (const c of result.cases) {
          let worstStep = { label: '', p95: -Infinity };
          for (const s of c.steps) {
            const cost = s.ms.map((ms) => ms - idle);
            const p95 = quantile(cost, 0.95);
            if (s.label !== 'a later frame' && p95 > worstStep.p95) worstStep = { label: s.label, p95 };
            lines.push(`| ${c.name} | ${s.label} | ${s.ms.length} | ${quantile(cost, 0.5).toFixed(2)} | ${p95.toFixed(2)} | ${Math.max(...cost).toFixed(2)} |`);
          }
          lines.push(`| ${c.name} | **worst step at p95** | | | **${worstStep.p95.toFixed(2)}** (${worstStep.label}) | |`);
          // The tool's own check: a 2048 sRGB scheme ends with the whole upload's texture.
          if (c !== whole && c.name.startsWith('2048 sRGB')) {
            const d = probeDelta(whole.probe, c.probe);
            if (d.top > TOP_TOLERANCE || d.low > LOW_TOLERANCE) {
              console.error(`[${TAG}] REFUSED: "${c.name}" does not end with the whole upload's texture (top level off by ${d.top} of 255, low level by ${d.low})`);
              exit = 1;
            }
          }
        }
        lines.push('');
      }
      fs.writeFileSync(path.join(outDir, 'readings.json'), JSON.stringify({ gpu, glb: path.relative(REPO_ROOT, glb), runs }, null, 1));
      if (exit === 0) {
        fs.writeFileSync(path.join(outDir, 'sheet.md'), lines.join('\n'));
        console.log(lines.join('\n'));
        console.log(`[${TAG}] wrote ${path.join(outDir, 'sheet.md')} and readings.json`);
      }
    }
  } catch (err) {
    // Harness scripts must exit: a throw is printed and becomes the exit code, after the browser and the server are down.
    console.error(err);
    exit = 1;
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  process.exit(exit);
}

if (isMain(import.meta.url, process.argv[1])) void main();
