// The browser-driving half of tools/src/perf/three-units.ts. That file's own
// top comment names two execution modes -- a Node CLI (sim tick cost only)
// and a browser mode ("dynamically imported from a page the real Vite dev
// server is serving") -- and this file drives the second one: a real
// headless Chromium (Playwright) against a real Vite dev server, running
// `measureThreeMesh`/`measureSkinnedInfantry` inside it and printing a
// reproducible report -- so "re-run this" is a command, not a transcription
// of a session's console output.
//
// Until WP-A3.3 it also ran `measurePixi` and a billboard-only
// `measureThree`; both backends' billboard paths are deleted, and their
// recorded curves are history in `docs/PERFORMANCE.md`. The name stays so
// every doc line that cites it still resolves.
//
// ============================================================================
// Why navigate to `/` and not a `?sandbox=...` URL
// ============================================================================
//
// The visual gate navigates to a sandbox/mission URL because it needs the
// real app's own renderer on screen to screenshot. This harness needs the
// OPPOSITE: `measureThreeMesh` builds its
// own independent `Sim` + `Renderer` entirely inside the imported module
// (`buildWorld`, `runBackendCurve`) -- they do not touch `window.__lions` at
// all. Navigating to a `?sandbox=` URL would boot `main.ts`'s OWN renderer
// in the same tab, running its own rAF loop concurrently with this harness's
// renderer for the whole measurement -- exactly the "sharing a tab with a
// live renderer" contamination `docs/PERFORMANCE.md` quantifies (a
// co-resident Pixi renderer inflated bare `sim.tick()` cost 5-8x in that
// investigation, before Pixi was retired). The bare `/` route renders the
// campaign menu only -- confirmed live (`document.body.innerText` shows "ROARING
// LIONS" / "CAMPAIGN", `window.__lions` stays `undefined`) -- so this
// harness's own renderer is the ONLY renderer running in the tab for the
// whole measurement. A cross-origin `about:blank` + absolute-URL dynamic
// import was tried first and rejected: Chromium blocks it with
// `net::ERR_FAILED` / "more-private address space" CORS (a null-origin page
// fetching a loopback resource), confirmed live, not assumed.
//
// ============================================================================
// One fresh page per measurement function
// ============================================================================
//
// Each measurement function gets its own fresh `page.goto('/')`, so every
// run starts from a clean tab with nothing else resident -- the skinned
// stand-in never shares GL state with the backend curve.
//
// ============================================================================
// Why the GPU string is printed, and why `--only` exists
// ============================================================================
//
// `docs/PERFORMANCE.md`'s own capture-conditions section names the GPU
// backend as "the single largest confound found while producing this doc":
// Playwright's default headless Chromium renders WebGL through SwiftShader,
// and under it this curve's own numbers were dominated by 1,000-13,000 ms
// single-frame stalls. The launch args below switch that to real hardware --
// but nothing PROVED it per run until 2026-09-15, so a reader of a recorded
// number had to take the args on trust. Every run now prints
// `WEBGL_debug_renderer_info`'s `UNMASKED_RENDERER_WEBGL` before it measures
// anything, and says loudly when it reads SwiftShader; the same thing
// `render-frame-cost.ts` already does.
//
// `--only` exists because the measurement functions answer different
// questions and a ladder step (spec 2026-09-14 section 11) re-measures ONE of
// them repeatedly.
//
// ============================================================================
// GH-1411: conditions, repeats, and the census gate
// ============================================================================
//
// Every run prints the capture-conditions block (`capture-conditions.ts`) and,
// per page, the GPU string, the drawing buffer actually allocated (CSS size x
// pixel ratio, read back from the WebGLRenderer), the preset, the tick and the
// load average before and after. `--dpr`, `--quality` and `--repeat` run their
// product as fresh pages in ONE browser (one Metal session, the house rule).
// `--gpu=metal` refuses (exit 2) a GPU string that is not Metal, before any
// mesh is loaded. The `--out` JSON is rewritten after every page.
//
// `render p95` is a CPU bracket of `frame()` with no GPU sync (no `gl.finish`,
// no readPixels): the time to SUBMIT the frame, not the time the GPU takes to
// draw it. It is not an fps figure and must not be quoted as one.
//
// `--only=census --gate` is the CI gate (`draw-census.ts`): the draw-call
// census of the same world, no timed frames, judged against `CENSUS_BUDGET`.
// Exit 1 over budget, 2 the instrument failing (an unstable count, a page
// error, a world that did not fight).
//
// Usage: npx tsx tools/src/perf/backend-curve-gate.ts [--port=5190] [--attach]
//   (or BACKEND_CURVE_PORT; a held port is refused unless --attach)
//   [--host=localhost] [--out=path.json] [--skip-skinned]
//   [--only=three-mesh,skinned,census] [--gpu=metal|swiftshader]
//   [--dpr=1,2] [--quality=high,medium,low] [--repeat=1] [--frames=<n>] [--gate] [--no-role-merge]
//   [--moving] [--no-moving] (GH-2295: one more census page after the parked ones, in which every living ground hull (air excluded) is ordered to move;
//   its calls and shadow figures are REPORT-ONLY, NOT GATED. GH-2651's gear witness on that page is structural, no band: under `--gate` a
//   FAIL raises the exit code to at least 1. On under `--gate`, `--no-moving` turns it off; off otherwise, `--moving` turns it on)
//   (`--no-role-merge`, GH-2066: the A arm of the role-merge A/B. It sets `window.__rlRoleMerge = false` before the page boots,
//   so every team draws as its separate role meshes, as it did before `role-merge.ts`. Under `--gate` it is the falsification.)
//   [--no-program-warm] (GH-2217: boot with the vehicle death-program warm-up off, `window.__rlProgramWarm = false`: the A arm)
//   [--trace-draw-states] (GH-2215: name each draw state a timed frame submitted for the first time since boot; costs a
//   lookup a draw, so its frame times are not the curve's)
//   [--map64] (GH-2766, REPORT-ONLY: every page builds its world on the bigger-maps spike's 64x64 scratch map,
//   `map64-spike-map.ts`, and the census prints the gate's reading without judging it; refused with `--gate`)
//   [--pixel-budget=preset,off] [--passes-at=300] [--pass-rounds=6] [--burn-pass=<Pass>:<ms>]
//
// GH-2069 (Performance C5):
// - `--pixel-budget` runs each page under the preset's own pixel budget (`preset`, the default: `three/pixel-budget.ts`) or
//   with it switched off (`off`: `maxPixelRatio` = `PIXEL_RATIO_CAP`, the ratio every preset drew at before GH-2069). Both
//   in one list interleave the arms page by page, so a before/after reads one tree, one browser, one load.
// - `--passes-at=<target>` adds the post chain's per-pass breakdown (`measurePasses`) at that checkpoint.
// - `--burn-pass=<Pass>:<ms>` is its falsification: a busy-wait inside that pass's `render()`. Only that pass's arm and
//   `-post` may move by about `ms`; if another arm moves, the breakdown is attributing cost to the wrong pass.

import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page, type Browser } from 'playwright';
import { BENCH_QUALITIES, type BackendReport, type BenchOptions, type BenchQuality } from './three-units';
import { CENSUS_BUDGET, censusDrawListsAgree, censusFrameDiffs, censusRepeatsAgree, censusVerdict } from './draw-census';
import { exitWithGear, exitWithMoving, gearWitness, MOVING_PAGE_TIMEOUT_MS, movingLines, movingReading, withDeadline } from './moving-census';
import { conditionsBlock, formatLoad, readConditions } from './capture-conditions';
import { musicOffInitScript } from '../ui-review/music-off';
import { formatLongFrames, wreckFrameCompiles } from './long-frames';
import { claimPortOrAttach } from '../ui-review/port';
import { gpuLaunchArgs, resolveGpuBackend, type GpuBackend } from '../ui-review/gpu';
import { ensureDevServer, stopDevServer } from '../golden-diff/browser';
import { PIXEL_RATIO_CAP } from '../../../packages/render/src/three/pixel-budget';

const TAG = 'backend-curve-gate';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
// Vite dev's own mechanism for serving an arbitrary absolute filesystem
// path, independent of which page/module asks for it -- the same `/@fs/`
// convention `three-units.ts`'s own `repoRootFromModuleUrl()` uses for the
// skinned-infantry spike GLB.
const MODULE_PATH = `/@fs${REPO_ROOT}/tools/src/perf/three-units.ts`;

/** The measurement functions `--only` can select, in run order. The default
 *  (`three-mesh,skinned`) is what every recorded curve in `docs/PERFORMANCE.md`
 *  was taken with; `census` is the GH-1411 gate's reading. */
const MEASUREMENTS = ['three-mesh', 'skinned', 'census'] as const;
type Measurement = (typeof MEASUREMENTS)[number];
const DEFAULT_ONLY: readonly Measurement[] = ['three-mesh', 'skinned'];

interface Args {
  host: string;
  outFile: string;
  only: ReadonlySet<Measurement>;
  gpu: GpuBackend;
  dprs: readonly number[];
  qualities: readonly BenchQuality[];
  repeat: number;
  gate: boolean;
  /** GH-2295: a moving-force census page after the parked ones, REPORT-ONLY (`moving-census.ts`). On with `--gate` unless `--no-moving`. */
  moving: boolean;
  frames: number | undefined;
  /** GH-2066: boot every page with the role merge off (`window.__rlRoleMerge = false`, read by `roleMergeOn`). */
  noRoleMerge: boolean;
  /** GH-2217: boot every page with the vehicle program warm-up off (`window.__rlProgramWarm = false`, read by `programWarmOn`). */
  noProgramWarm: boolean;
  /** GH-2215: name the draw states each long frame drew for the first time (`BenchOptions.traceDrawStates`). */
  traceDrawStates: boolean;
  /** GH-2766: build every page's world on the 64x64 scratch map (`BenchOptions.map64`); report only. */
  map64: boolean;
  budgets: readonly PixelBudgetArm[];
  passesAt: number | undefined;
  passRounds: number | undefined;
  burnPass: { pass: string; ms: number } | undefined;
}

/** GH-2069: a page under the preset's pixel budget, or with it off (the pre-GH-2069 ratio). */
type PixelBudgetArm = 'preset' | 'off';

function parseList<T>(raw: string | undefined, fallback: readonly T[], parse: (s: string) => T): readonly T[] {
  if (raw === undefined || raw === 'true') return fallback;
  return raw.split(',').map((s) => s.trim()).filter(Boolean).map(parse);
}

function parseArgs(argv: readonly string[]): Args {
  const flags = new Map(
    argv
      .filter((a) => a.startsWith('--'))
      .map((a) => {
        const [k, v] = a.slice(2).split('=');
        return [k, v ?? 'true'] as const;
      })
  );
  const only = new Set<Measurement>(
    parseList<Measurement>(flags.get('only'), DEFAULT_ONLY, (name) => {
      if (!(MEASUREMENTS as readonly string[]).includes(name)) {
        throw new Error(`${TAG}: unknown --only "${name}" (known: ${MEASUREMENTS.join(', ')})`);
      }
      return name as Measurement;
    })
  );
  if (flags.has('skip-skinned')) only.delete('skinned');
  const dprs = parseList(flags.get('dpr'), [1], (s) => {
    const n = Number(s);
    if (!(n > 0 && n <= 4)) throw new Error(`${TAG}: --dpr "${s}" is not a device scale factor (0-4]`);
    return n;
  });
  const qualities = parseList<BenchQuality>(flags.get('quality'), ['high'], (s) => {
    if (!(BENCH_QUALITIES as readonly string[]).includes(s)) throw new Error(`${TAG}: --quality "${s}" (known: ${BENCH_QUALITIES.join(', ')})`);
    return s as BenchQuality;
  });
  const repeatRaw = flags.get('repeat') ?? '1';
  const repeat = Number(repeatRaw);
  if (!Number.isInteger(repeat) || repeat < 1) throw new Error(`${TAG}: --repeat "${repeatRaw}" is not a positive integer`);
  const gate = flags.has('gate');
  const framesRaw = flags.get('frames');
  const frames = framesRaw === undefined ? undefined : Number(framesRaw);
  if (frames !== undefined && !(Number.isInteger(frames) && frames >= 1)) throw new Error(`${TAG}: --frames "${framesRaw}" is not a positive integer`);
  if (gate && (only.size !== 1 || !only.has('census'))) throw new Error(`${TAG}: --gate judges the census alone: pass --only=census`);
  if (gate && flags.has('map64')) throw new Error(`${TAG}: --map64 is report-only: the census budget is the 48x48 world's, so it never runs with --gate`);
  const budgets = parseList<PixelBudgetArm>(flags.get('pixel-budget'), ['preset'], (b) => {
    if (b !== 'preset' && b !== 'off') throw new Error(`${TAG}: --pixel-budget "${b}" (known: preset, off)`);
    return b;
  });
  const intFlag = (k: string): number | undefined => {
    const raw = flags.get(k);
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!(Number.isInteger(n) && n >= 1)) throw new Error(`${TAG}: --${k} "${raw}" is not a positive integer`);
    return n;
  };
  const burnRaw = flags.get('burn-pass');
  let burnPass: { pass: string; ms: number } | undefined;
  if (burnRaw !== undefined) {
    const [pass, msRaw] = burnRaw.split(':');
    const ms = Number(msRaw);
    if (!pass || !(ms > 0)) throw new Error(`${TAG}: --burn-pass "${burnRaw}" is not <Pass>:<ms>`);
    burnPass = { pass, ms };
  }
  const passesAt = intFlag('passes-at');
  if (burnPass !== undefined && passesAt === undefined) throw new Error(`${TAG}: --burn-pass falsifies the breakdown: pass --passes-at too`);
  return {
    // `localhost` by default (what every recorded run used); overridable
    // because a dev server started with `--host 127.0.0.1` is NOT reachable
    // over `localhost`'s IPv6 answer on this platform, and the failure reads
    // as a dead server rather than as a wrong hostname.
    host: flags.get('host') ?? 'localhost',
    // Resolved against the repo root, as `memory.ts` does: `pnpm perf:census` runs in `tools/` (`pnpm --filter`), and a
    // cwd-relative `--out=memory-output/...` would land where CI's upload step never looks.
    outFile: path.resolve(REPO_ROOT, flags.get('out') ?? path.join('.superpowers', 'perf-evidence-raw.json')),
    only,
    // Before GH-1411 this file hard-coded the Metal flags. It still defaults to Metal on macOS (`resolveGpuBackend`),
    // so every recorded command line means what it meant; CI passes `--gpu=swiftshader`.
    gpu: resolveGpuBackend(argv, process.platform),
    dprs,
    qualities,
    repeat,
    gate,
    moving: gate ? !flags.has('no-moving') : flags.has('moving'),
    frames,
    noRoleMerge: flags.has('no-role-merge'),
    noProgramWarm: flags.has('no-program-warm'),
    traceDrawStates: flags.has('trace-draw-states'),
    map64: flags.has('map64'),
    budgets,
    passesAt,
    passRounds: intFlag('pass-rounds'),
    burnPass,
  };
}

/** GH-2066: set once by `main` from `--no-role-merge`; every page this file opens reads it. */
let noRoleMerge = false;
/** GH-2217: set once by `main` from `--no-program-warm`; every page this file opens reads it. */
let noProgramWarm = false;

async function freshPage(browser: Browser, origin: string, dpr: number, errors: string[]): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: dpr });
  await page.addInitScript(musicOffInitScript());
  if (noRoleMerge) await page.addInitScript('window.__rlRoleMerge = false;');
  if (noProgramWarm) await page.addInitScript('window.__rlProgramWarm = false;');
  page.on('pageerror', (err) => {
    console.error('[pageerror]', err.message);
    errors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'log' || msg.type() === 'info') console.log(msg.text());
    if (msg.type() === 'error') {
      console.error(`[console.error] ${msg.text()}`);
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  await page.goto(`${origin}/`, { waitUntil: 'load', timeout: 60_000 });
  return page;
}

/** The unmasked GL renderer string this run's numbers were taken on, read
 *  from a throwaway canvas in the page. A SwiftShader run is not comparable
 *  to a hardware one and this is how a reader of a recorded number finds out
 *  which they are holding; `--gpu=metal` refuses one that is not Metal. */
async function readGpuString(page: Page): Promise<string> {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return 'no webgl2 context';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return 'WEBGL_debug_renderer_info unavailable';
    return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  });
}

const fmt = (n: number, w: number): string => n.toFixed(2).padStart(w);

/** One line per checkpoint, p95 first, so the curve is in the transcript and
 *  not only in the `--out` JSON. `render p95` is the figure the 16.7 ms
 *  budget is read against (spec 2026-09-14 section 11) -- as a SUBMIT time. */
function printCurve(label: string, report: BackendReport): void {
  const c0 = report.canvas;
  console.log(`\n[${TAG}] ${label} curve (ms):`);
  console.log(
    `  canvas ${c0.cssWidth}x${c0.cssHeight} CSS px x DPR ${c0.pixelRatio} = drawing buffer ${c0.bufferWidth}x${c0.bufferHeight}` +
      ` (composer target ${c0.composerWidth}x${c0.composerHeight}${c0.composerWidth === c0.bufferWidth && c0.composerHeight === c0.bufferHeight ? '' : ' -- MISMATCH'}); ` +
      `preset ${report.quality}; empty-scene calls ${report.emptyCensus.calls.join('/')}`
  );
  console.log('  render = frame() alone (submit, no GPU sync); synced = frame() + 1x1 readPixels (CPU + GPU wall)');
  console.log(
    '  target | living |  tick | tick avg | tick p95 | render med | render p95 | render max | synced med | synced p95 | synced max | calls | triangles'
  );
  const cells = (r: { medianMs: number; p95Ms: number; maxMs: number } | null): string =>
    r === null ? `${'-'.padStart(10)} | ${'-'.padStart(10)} | ${'-'.padStart(10)} | ` : `${fmt(r.medianMs, 10)} | ${fmt(r.p95Ms, 10)} | ${fmt(r.maxMs, 10)} | `;
  for (const c of report.checkpoints) {
    console.log(
      `  ${String(c.target).padStart(6)} | ${String(c.livingAtMeasure).padStart(6)} | ${String(c.tickCount).padStart(5)} | ` +
        `${fmt(c.tick.avgMs, 8)} | ${fmt(c.tick.p95Ms, 8)} | ` +
        cells(c.render) +
        cells(c.synced) +
        `${c.census.calls.join('/')} | ${c.census.triangles.join('/')}`
    );
  }
  // GH-2215: the one long frame a p95 hides, with whether it compiled. Report-only.
  for (const c of report.checkpoints) {
    if (c.longFrames === undefined) continue;
    console.log(
      `  long frames at ${c.target}: ${formatLongFrames(c.longFrames)} [${c.programsCompiled ?? 0} programs compiled so far; ` +
        `queue drain before the synced phase ${c.syncDrainMs === undefined ? '-' : c.syncDrainMs.toFixed(1)} ms]`
    );
    if (c.programWarm !== undefined) {
      const fx = c.programWarm.fx;
      console.log(
        `  program warm-up by ${c.target}: ${c.programWarm.programs} programs, ${c.programWarm.ms.toFixed(1)} ms on the main thread (summed)` +
          (fx === undefined ? '' : `; of it the blast pools ${fx.programs} programs, ${fx.ms.toFixed(1)} ms`)
      );
    }
    if (c.compiledFrames !== undefined) {
      const n = c.compiledFrames.reduce((t, f) => t + f.programs.length, 0);
      console.log(`  programs compiled in the timed frames at ${c.target}: ${n === 0 ? 'none' : c.compiledFrames.map((f) => `${f.frame} +${f.programs.length}`).join(', ')}`);
      for (const f of c.compiledFrames) for (const name of f.programs) console.log(`    ${f.frame} compiled ${name}`);
    }
    if (c.firstDrawFrames !== undefined) {
      console.log(`  first-seen draw states in the timed frames at ${c.target}: ${c.firstDrawFrames.map((x) => `${x.frame} x${x.draws}`).join(', ') || 'none'}`);
      for (const x of c.firstDrawFrames) for (const l of x.labels) console.log(`    ${x.frame} first drew ${l}`);
    }
    if (c.firstDrawFrames !== undefined && c.compiledFrames !== undefined) {
      // GH-2217 (report-only): a frame that first draws a wreck must compile nothing; the warm-up did it at the first spawn.
      const bad = wreckFrameCompiles(c.firstDrawFrames, c.compiledFrames);
      const wrecks = c.firstDrawFrames.filter((f) => f.labels.some((l) => l.startsWith('WRECK_'))).length;
      console.log(
        `  wreck frames at ${c.target}: ${wrecks === 0 ? 'none drawn first in the timed frames' : bad.length === 0 ? `${wrecks}, none compiled (ok)` : `${wrecks}, COMPILED in ${bad.map((b) => `${b.frame} +${b.programs}`).join(', ')}`}`
      );
    }
  }
}

/** GH-2069: the per-pass breakdown, one line per arm. `paired` is the arm minus `all` in the same round, the median over
 *  rounds: what turning that pass off saves, so a pass's cost reads as the negative of it. */
function printPasses(label: string, report: BackendReport): void {
  for (const c of report.checkpoints) {
    const b = c.passes;
    if (!b) continue;
    console.log(`\n[${TAG}] ${label} post chain by pass at target ${c.target} (living ${c.livingAtMeasure}, tick ${c.tickCount}); ${b.rounds} rounds x ${b.frames} synced frames${b.burn ? `; BURN ${b.burn.ms} ms in ${b.burn.pass}` : ''}`);
    console.log(`  chain ${b.passNames.join('>')}`);
    const med = (v: readonly number[]): number => [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)] as number;
    const all = b.arms.find((a) => a.name === 'all');
    for (const a of b.arms) {
      const paired = all ? a.medians.map((m, i) => m - (all.medians[i] as number)) : [];
      console.log(
        `  ${a.name.padEnd(20)} synced med ${fmt(med(a.medians), 6)}  paired ${fmt(paired.length ? med(paired) : 0, 6)} ` +
          `(faster ${paired.filter((d) => d < 0).length}/${paired.length})  calls ${a.calls}  held ${a.held ? 'yes' : 'NO'}  rounds ${a.medians.map((m) => m.toFixed(1)).join('/')}`
      );
    }
  }
}

/** Runs one exported measurement function (`measureThreeMesh`,
 *  `measureSkinnedInfantry`) inside a fresh page,
 *  serialising its result back to Node as JSON. The `onProgress` callback
 *  passed to the in-page function is a plain in-page closure (not a Node
 *  function threaded across the CDP boundary) that just `console.log`s --
 *  `page.on('console')` above relays it to this process's own stdout, which
 *  is simpler and has no `page.exposeFunction` round-trip cost per call. */
async function runInPage<T>(page: Page, exportName: string, bench: BenchOptions = {}): Promise<T> {
  const raw = await page.evaluate(
    async ({ modulePath, name, opts }) => {
      const mod = (await import(/* @vite-ignore */ modulePath)) as Record<
        string,
        (onProgress?: (msg: string) => void, bench?: unknown) => Promise<unknown>
      >;
      const fn = mod[name];
      if (typeof fn !== 'function') throw new Error(`three-units.ts has no export "${name}"`);
      const result = await fn((msg: string) => console.log(msg), opts);
      return JSON.stringify(result);
    },
    { modulePath: MODULE_PATH, name: exportName, opts: bench }
  );
  return JSON.parse(raw) as T;
}

interface PageRun {
  /** `census-moving` is GH-2295's report-only page: its `report` is `{ movingCensus, outcome, report }`, not a census run. */
  measurement: Measurement | 'census-moving';
  dpr: number;
  budget: PixelBudgetArm;
  quality: BenchQuality;
  repeat: number;
  loadBefore: string;
  loadAfter: string;
  pageErrors: string[];
  report: unknown;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  noRoleMerge = args.noRoleMerge;
  noProgramWarm = args.noProgramWarm;
  const { host, outFile, only } = args;
  // `--port=<n>`, else BACKEND_CURVE_PORT, else 5190; a port something else
  // holds is REFUSED (exit 2, `ui-review/port.ts`) unless `--attach` says the
  // caller started that server on purpose (the `--host 127.0.0.1` case below).
  const { port } = await claimPortOrAttach(TAG, 'BACKEND_CURVE_PORT', 5190);
  const origin = `http://${host}:${port}`;
  // Its own process GROUP, stopped as a group (`golden-diff/browser.ts`): a non-detached `child.kill` reaches the pnpm
  // wrapper only, and on Linux the orphaned vite kept this process alive for 40 minutes once (visual-baseline-bless).
  const devServer = await ensureDevServer(port, REPO_ROOT, TAG);
  // Playwright's default headless Chromium renders WebGL through SwiftShader
  // (software) -- confirmed live via `WEBGL_debug_renderer_info`. `--gpu=metal`
  // (the macOS default) switches it to the REAL hardware backend -- load-bearing
  // for every TIME this file produces, since a mesh-heavy scene's draw-call
  // submission cost (the documented bottleneck) is dramatically different in
  // software vs hardware rasterisation, and a player never runs on SwiftShader.
  // The census COUNTS do not depend on it (GH-1411, measured on both).
  const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(args.gpu) });
  const report: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    port,
    only: [...only],
    gpuArm: args.gpu,
    // GH-2766: only a --map64 run carries the key, so a gate run's JSON is unchanged and a spike run's says what it is.
    ...(args.map64 ? { map64: true, map: '64x64 spike (map64-spike-map.ts), never shipped' } : {}),
    runs: [] as PageRun[],
  };
  const write = (): void => {
    mkdirSync(path.dirname(outFile), { recursive: true });
    writeFileSync(outFile, JSON.stringify(report, null, 2));
  };
  let exit = 0;
  try {
    const probeErrors: string[] = [];
    const probe = await freshPage(browser, origin, 1, probeErrors);
    const gpu = await readGpuString(probe);
    await probe.close();
    report.gpu = gpu;
    const conditions = readConditions(`three.js WebGLRenderer (legacy path, the shipped one) on ${gpu}`);
    report.conditions = conditions;
    for (const line of conditionsBlock(conditions)) console.log(line);
    console.log(`  gpu arm:      --gpu=${args.gpu}`);
    console.log(`[${TAG}] GPU: ${gpu}`);
    if (/swiftshader|software/i.test(gpu)) {
      console.warn(
        `[${TAG}] WARNING: this is the SOFTWARE rasteriser. Every TIME below is ` +
          'incomparable to a hardware run -- see docs/PERFORMANCE.md capture conditions. Counts are comparable.'
      );
    }
    if (args.gpu === 'metal' && !/metal/i.test(gpu)) {
      console.error(`[${TAG}] --gpu=metal asked for Metal and the page reports "${gpu}": refusing to measure (exit 2).`);
      return 2;
    }

    const runs = report.runs as PageRun[];
    const runPage = async (measurement: Measurement, dpr: number, quality: BenchQuality, repeat: number, budget: PixelBudgetArm = 'preset'): Promise<PageRun> => {
      const pageErrors: string[] = [];
      const loadBefore = formatLoad({ loadavg });
      console.log(`\n[${TAG}] === ${measurement} dpr=${dpr} quality=${quality} pixel-budget=${budget} repeat=${repeat} (load ${loadBefore}) ===`);
      const page = await freshPage(browser, origin, dpr, pageErrors);
      let result: unknown;
      if (measurement === 'skinned') {
        result = await runInPage(page, 'measureSkinnedInfantry');
      } else {
        const bench: BenchOptions = {
          quality,
          censusOnly: measurement === 'census',
          timedFrames: args.frames,
          traceDrawStates: args.traceDrawStates,
          map64: args.map64,
          ...(budget === 'off' ? { maxPixelRatio: PIXEL_RATIO_CAP } : {}),
          ...(args.passesAt === undefined ? {} : { passBreakdownAt: args.passesAt }),
          ...(args.passRounds === undefined ? {} : { passRounds: args.passRounds }),
          ...(args.burnPass === undefined ? {} : { burnPass: args.burnPass }),
        };
        const r = await runInPage<BackendReport>(page, 'measureThreeMesh', bench);
        printCurve(`three (real shipped meshes, ${measurement}, pixel budget ${budget})`, r);
        printPasses(`three (dpr ${dpr}, ${quality}, pixel budget ${budget})`, r);
        result = r;
      }
      await page.close();
      const run: PageRun = { measurement, dpr, budget, quality, repeat, loadBefore, loadAfter: formatLoad({ loadavg }), pageErrors, report: result };
      console.log(`[${TAG}] load after: ${run.loadAfter}`);
      runs.push(run);
      write();
      return run;
    };

    const censusByArm = new Map<string, BackendReport[]>();
    for (const measurement of MEASUREMENTS) {
      if (!only.has(measurement)) continue;
      if (measurement === 'skinned') {
        await runPage('skinned', 1, 'high', 1);
        continue;
      }
      for (let rep = 1; rep <= args.repeat; rep++) {
        for (const dpr of args.dprs) {
          for (const quality of args.qualities) for (const budget of args.budgets) {
            const run = await runPage(measurement, dpr, quality, rep, budget);
            if (measurement === 'census') {
              const arm = `dpr ${dpr}, ${quality}, budget ${budget}`;
              censusByArm.set(arm, [...(censusByArm.get(arm) ?? []), run.report as BackendReport]);
            }
            if (args.map64 && measurement === 'census') {
              // GH-2766: the gate's own reading of the 64x64 world, printed and never judged (its budget is the 48x48 world's).
              const verdict = censusVerdict(run.report as BackendReport, CENSUS_BUDGET, run.pageErrors);
              console.log(`\n[${TAG}] census on the 64x64 spike map (dpr ${dpr}, ${quality}), REPORT-ONLY, the 48x48 budget's verdict would be: ${verdict.kind}`);
              for (const line of verdict.lines) console.log(`  ${line}`);
            }
            if (args.gate) {
              const verdict = censusVerdict(run.report as BackendReport, CENSUS_BUDGET, run.pageErrors);
              const word = verdict.kind === 'pass' ? 'PASS' : verdict.kind === 'over-budget' ? 'FAIL' : 'INSTRUMENT FAILURE';
              console.log(`\n[${TAG}] census gate (dpr ${dpr}, ${quality}): ${word}`);
              for (const line of verdict.lines) console.log(`  ${line}`);
              // GH-2004: a count that moved between this page's frames names the object that moved it (a report).
              const moved = censusFrameDiffs(run.report as BackendReport, CENSUS_BUDGET.target);
              if (moved.length > 0) {
                console.log(`  the count moved between frames (report only):`);
                for (const line of moved) console.log(`    ${line}`);
              }
              const code = verdict.kind === 'pass' ? 0 : verdict.kind === 'over-budget' ? 1 : 2;
              exit = Math.max(exit, code);
            }
          }
        }
      }
    }

    for (const [arm, reports] of censusByArm) {
      // GH-2004: the stricter reading, report only: do the pages' frame-0 draw lists agree, instance counts included?
      for (const line of censusDrawListsAgree(reports, CENSUS_BUDGET.target)) console.log(`[${TAG}] ${line} (${arm})`);
      const disagreement = censusRepeatsAgree(reports, CENSUS_BUDGET.target);
      if (disagreement === null) {
        if (reports.length > 1) console.log(`[${TAG}] census reproduced across ${reports.length} pages (${arm})`);
        continue;
      }
      console.log(`\n[${TAG}] census (${arm}): ${args.gate ? 'INSTRUMENT FAILURE' : 'WARNING'}`);
      for (const line of disagreement) console.log(`  ${line}`);
      if (args.gate) exit = Math.max(exit, 2);
    }

    // GH-2295: the force on the move, one more page AFTER every parked page (so no parked world is touched), REPORT-ONLY. Nothing
    // below reads or writes `exit` except through `exitWithMoving`, which returns it unchanged, and GH-2651's structural gear
    // witness (`exitWithGear`), which raises it on a FAIL alone; a page that fails is printed and votes nothing.
    if (args.moving && only.has('census')) {
      const dpr = args.dprs[0];
      const quality = args.qualities[0];
      const parkedReports = censusByArm.get(`dpr ${dpr}, ${quality}`) ?? [];
      const parkedVerdict = parkedReports.length > 0 ? censusVerdict(parkedReports[0], CENSUS_BUDGET, []) : undefined;
      const parked = parkedVerdict !== undefined && parkedVerdict.kind !== 'instrument' ? parkedVerdict.reading : undefined;
      let moved: BackendReport | undefined;
      let failure = '';
      const pageErrors: string[] = [];
      const loadBefore = formatLoad({ loadavg });
      const t0 = Date.now();
      console.log(`\n[${TAG}] === census-moving dpr=${dpr} quality=${quality} (REPORT-ONLY, NOT GATED; load ${loadBefore}) ===`);
      try {
        const page = await freshPage(browser, origin, dpr, pageErrors);
        try {
          moved = await withDeadline(
            runInPage<BackendReport>(page, 'measureThreeMesh', { quality, censusOnly: true, movingCensus: true, map64: args.map64 }),
            MOVING_PAGE_TIMEOUT_MS,
            'the moving page'
          );
        } finally {
          await withDeadline(page.close(), 30_000, 'closing the moving page');
        }
      } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
      }
      const outcome = failure === '' ? movingReading(moved) : ({ kind: 'unavailable', why: `the page failed: ${failure}` } as const);
      console.log(`[${TAG}] moving page took ${((Date.now() - t0) / 1000).toFixed(0)} s; ${pageErrors.length} page error(s)${pageErrors.length > 0 ? ' (not judged)' : ''}`);
      console.log(`\n[${TAG}] census, force on the move (dpr ${dpr}, ${quality}):`);
      for (const line of movingLines(outcome, parked)) console.log(`  ${line}`);
      for (const e of pageErrors.slice(0, 5)) console.log(`  moving page error (report only): ${e}`);
      runs.push({ measurement: 'census-moving', dpr, budget: 'preset', quality, repeat: 0, loadBefore, loadAfter: formatLoad({ loadavg }), pageErrors, report: { movingCensus: true, outcome, report: moved } });
      exit = exitWithMoving(exit, outcome);
      const gear = gearWitness(outcome);
      console.log(`\n[${TAG}] ${gear.line}`);
      // Under --gate alone, as the parked verdict votes.
      if (args.gate) exit = exitWithGear(exit, gear);
    }

    write();
    console.log(`\n[${TAG}] wrote ${outFile}`);
  } finally {
    await browser.close();
    stopDevServer(devServer, TAG);
  }
  return exit;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(err);
    process.exitCode = 2;
  }
);
