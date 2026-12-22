/**
 * GH-1226 S7 (design 2026-11-12, section 5, "Counts on CI, free"): the height-blend probe. COUNTS ONLY, report-only, on SwiftShader on CI
 * (`webgpu-noise.yml probe=height-blend`). Two rows, one fresh page per (map, mode) because the record is installed at boot:
 *   - `qarn_hadid` (the rock map): the G arm with the blend on against off at z0.5, z1 and z2.5 and each figure count, reading `stats().perPass`
 *     calls and triangles of one frame, plus whether the field is bound (the page's own read of the ground material);
 *   - `beit_sahwan_outskirts` (flat): the changed pixels between a record-on boot and a record-off boot. The stage adds 0 there, so the number
 *     reads only what the compiler did to the rest of the program (design 3.2).
 * The bound TEXTURE COUNT is not readable in the page (the node backend does not expose three's renderer info): the table reports whether the
 * field is bound, and the sampler count stays pinned by `mesh.node.height-blend.test.ts` (9 against 8 as literals).
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/webgpu-height-blend-probe.ts --out-dir=<dir> [--counts=0,300] [--map=qarn_hadid]
 *       [--flat-map=beit_sahwan_outskirts] [--port=5198] [--falsify=no-bake]
 *
 * REFUSES (exit 2): a backend that is not node-webgpu; a console GPUValidationError; an `on` arm with no record or whose field is still the 1x1
 * placeholder, an `off` arm that has a record (`heightBlendRefusals`, `quietRowRefusals`). `--falsify=no-bake` boots the on page and then puts the
 * placeholder back, the baked field never bound: the run MUST exit 2, which is how the refusal is watched going red.
 * Its timing is the Metal hold's (`webgpu:abba --height-blend`), never SwiftShader's.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { resolveCensusGpu } from './bloom-census-args';
import { ARM_KIND } from './webgpu-refusals';
import { HEIGHT_BLEND_ZOOMS, changedPixelCount, heightBlendCondition, heightBlendRefusals, heightBlendTable, quietRowRefusals, type HeightBlendReading, type HeightBlendState } from './webgpu-height-blend-lib';

const args = process.argv.slice(2);
const arg = (n: string, d: string): string => (args.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const TOOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = path.resolve(TOOLS, '..');
const MAP = arg('map', 'qarn_hadid');
const FLAT_MAP = arg('flat-map', 'beit_sahwan_outskirts');
const COUNTS = arg('counts', '0,300').split(',').map(Number);
const OUT = path.resolve(arg('out-dir', ''));
const FALSIFY = arg('falsify', '');
const MODULE = `/@fs${ROOT}/tools/src/perf/webgpu-page.ts`;
const WARM_FIRST = 61;
const BAD_CONSOLE = [/GPUValidationError/i, /Destroyed texture/i, /uploaded again/i];

function refuse(msg: string): never {
  console.error(`webgpu-height-blend-probe: REFUSED: ${msg}`);
  process.exit(2);
}
if (args.find((a) => a.startsWith('--out-dir=')) === undefined) refuse('--out-dir=<dir> is required');
if (FALSIFY !== '' && FALSIFY !== 'no-bake') refuse(`--falsify=${FALSIFY}: expected no-bake`);
if (COUNTS.some((n) => !Number.isInteger(n) || n < 0)) refuse(`--counts=${arg('counts', '')}: expected non-negative integers`);
mkdirSync(OUT, { recursive: true });

const port = await claimPort('webgpu-height-blend-probe', 'WEBGPU_HEIGHT_BLEND_PROBE_PORT', 5198);
const startedAt = new Date().toISOString();
const stop = devServerStopper(await ensureDevServer(port, ROOT, 'webgpu-height-blend-probe'), 'webgpu-height-blend-probe');
const gpu = resolveCensusGpu(['--gpu=webgpu', '--hw=swiftshader'], process.platform);
const browser = await chromium.launch(gpu.launchArgs.length === 0 ? { headless: true } : { headless: true, args: gpu.launchArgs });
const lines: string[] = [];
const readings: (HeightBlendReading & { n: number })[] = [];
interface Boot {
  backendKind: string;
  adapter: string;
  heightBlend: HeightBlendState;
}
const boots: { map: string; mode: 'on' | 'off'; boot: Boot }[] = [];
let quiet: { on: HeightBlendState; off: HeightBlendState; changed: number | null; size: string } | undefined;

/** One fresh page: boots `mapId` in `mode`, hands the open page to `use`, closes it. */
async function withPage<T>(mapId: string, mode: 'on' | 'off', capacity: number, use: (page: import('playwright').Page, boot: Boot) => Promise<T>): Promise<T> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  try {
    await page.addInitScript(musicOffInitScript({}, { quality: 'high' }));
    await page.addInitScript('window.__name = (f) => f; window.process = { env: {} };');
    page.on('pageerror', (e) => lines.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') lines.push(m.text());
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`http://localhost:${port}/`, { waitUntil: 'load', timeout: 120_000 });
    const booted = (await page.evaluate(
      async ({ mod, mapId: id, capacity: cap, mode: md, noBake }) => {
        const m = (await import(/* @vite-ignore */ mod)) as typeof import('./webgpu-page');
        return m.submitSetup({ mapId: id as never, arm: 'G', capacity: cap, timestamps: false, heightBlend: md, noBake });
      },
      { mod: MODULE, mapId, capacity, mode, noBake: FALSIFY === 'no-bake' && mode === 'on' }
    )) as Boot | null;
    if (booted === null) refuse('the page returned no boot reading');
    if (booted.backendKind !== ARM_KIND.G) refuse(`backendInfo().kind is "${booted.backendKind}", expected "${ARM_KIND.G}" (a fallback is evidence about the fallback)`);
    boots.push({ map: mapId, mode, boot: booted });
    return await use(page, booted);
  } finally {
    await page.close();
  }
}

const decode = (b64: string): PNG => PNG.sync.read(Buffer.from(b64, 'base64'));

try {
  // Row 1: the rock map, one page per mode, every count and zoom on it.
  for (const mode of ['on', 'off'] as const) {
    await withPage(MAP, mode, Math.max(...COUNTS) + 50, async (page) => {
      for (const n of COUNTS) {
        let first = true;
        for (const zoom of HEIGHT_BLEND_ZOOMS) {
          const r = (await page.evaluate(
            async ({ mod, p }) => {
              const m = (await import(/* @vite-ignore */ mod)) as typeof import('./webgpu-page');
              return m.heightBlendRead(p);
            },
            { mod: MODULE, p: { zoom, mode, n, warmFrames: first ? WARM_FIRST : 3 } }
          )) as HeightBlendReading;
          first = false;
          readings.push({ ...r, n });
          console.log(`[height-blend-probe] ${MAP} n${n} z${zoom} ${mode}: scene calls ${r.perPass.scene.calls}, shadow ${r.perPass.shadow.calls}, ao ${r.perPass.ao.calls}, tris ${r.triangles}, record ${r.state.record}, field ${r.state.fieldWidth}x${r.state.fieldHeight}, amp ${String(r.state.amp)}`);
        }
      }
    });
  }
  // Row 2: the flat map, the frame with the record on against off.
  const frames: Record<'on' | 'off', { png: PNG; state: HeightBlendState }> = {} as never;
  for (const mode of ['on', 'off'] as const) {
    await withPage(FLAT_MAP, mode, 50, async (page, boot) => {
      await page.evaluate(
        async ({ mod, p }) => {
          const m = (await import(/* @vite-ignore */ mod)) as typeof import('./webgpu-page');
          return m.heightBlendRead(p);
        },
        { mod: MODULE, p: { zoom: 1, mode, n: 0, warmFrames: WARM_FIRST } }
      );
      const b64 = (await page.evaluate(
        async ({ mod, p }) => {
          const m = (await import(/* @vite-ignore */ mod)) as typeof import('./webgpu-page');
          return m.heightBlendGrab(p);
        },
        { mod: MODULE, p: { zoom: 1 } }
      )) as string;
      const png = decode(b64);
      writeFileSync(path.join(OUT, `quiet-${mode}.png`), PNG.sync.write(png));
      frames[mode] = { png, state: boot.heightBlend };
    });
  }
  const a = frames.on.png;
  const b = frames.off.png;
  const sameSize = a.width === b.width && a.height === b.height;
  quiet = {
    on: frames.on.state,
    off: frames.off.state,
    changed: sameSize ? changedPixelCount(a.data, b.data) : null,
    size: `${a.width}x${a.height} against ${b.width}x${b.height}`,
  };
  console.log(`[height-blend-probe] ${FLAT_MAP} z1: ${quiet.changed} changed pixels of ${a.width * a.height} (${quiet.size})`);
} finally {
  await browser.close();
  stop();
}

const refusals: string[] = [];
for (const l of lines) for (const re of BAD_CONSOLE) if (re.test(l)) refusals.push(`console carries ${re.source}: "${l.slice(0, 120)}"`);
for (const n of COUNTS) refusals.push(...heightBlendRefusals(readings.filter((r) => r.n === n)).map((m) => `${MAP} n${n} ${m}`));
if (quiet !== undefined) refusals.push(...quietRowRefusals(quiet.on, quiet.off, quiet.changed).map((m) => `${FLAT_MAP} ${m}`));

const onBoot = boots.find((b) => b.map === MAP && b.mode === 'on')?.boot;
const conditions = [
  `map=${MAP} (rock) and ${FLAT_MAP} (flat) 1280x720 DPR 1, quality high, music off, reduced motion, hw=swiftshader`,
  `arm G (${onBoot?.backendKind} on ${onBoot?.adapter}); on page: ${heightBlendCondition('on')}, field ${onBoot?.heightBlend.fieldWidth}x${onBoot?.heightBlend.fieldHeight} (placeholder ${onBoot?.heightBlend.placeholder}); off page: no record (today's node graph)`,
  `counts only (no timing on SwiftShader), figures ${COUNTS.join(', ')}, zooms ${HEIGHT_BLEND_ZOOMS.join(', ')}; one fresh page per (map, mode)`,
  'the bound texture count is not readable in the page: the table reports the field bound; the sampler count is pinned statically (9 against 8)',
  FALSIFY === '' ? 'no falsification' : `FALSIFIED: --falsify=${FALSIFY} (the baked field never bound on the on page: this run must refuse)`,
  `loadavg at end ${os.loadavg()[0]?.toFixed(2)}`,
].join('\n- ');
const md = [
  '# GH-1226 S7: the height-blend probe (SwiftShader, counts only)',
  '',
  `Run ${startedAt}. Machine: ${os.cpus()[0]?.model ?? 'unknown'}, ${os.platform()}.`,
  '',
  `Conditions:\n- ${conditions}`,
  '',
  ...COUNTS.flatMap((n) => [`## ${MAP} n${n}`, '', ...heightBlendTable(readings.filter((r) => r.n === n)), '']),
  `## ${FLAT_MAP} (flat): record on against record off, z1`,
  '',
  quiet === undefined ? 'not read' : `${quiet.changed === null ? 'frames differ in size' : `${quiet.changed} changed pixels`} (${quiet.size}). The stage adds 0 on flat ground, so a nonzero count is what the compiler did to the rest of the program.`,
  '',
  '## Refusals',
  '',
  ...(refusals.length === 0 ? ['none'] : refusals.map((r) => `- ${r}`)),
];
writeFileSync(path.join(OUT, 'height-blend-probe.md'), md.join('\n') + '\n');
writeFileSync(path.join(OUT, 'height-blend-probe.json'), JSON.stringify({ startedAt, conditions, boots, readings, quiet, refusals, console: lines }, null, 2));
console.log(md.join('\n'));
if (refusals.length > 0) refuse(`${refusals.length} refusal(s); the table above is what was read`);
process.exit(0);
