// How much memory does the game use, and does leaving a mission give it back?
// (GH-469.)
//
//   pnpm build && pnpm perf:memory                     # report: menu, board, 3 missions, leaves, on the production bundle
//   pnpm build && pnpm perf:memory -- --gate           # and judge it against memory-budgets.ts (what CI's `memory` job runs)
//   pnpm perf:memory -- --missions=a,b --play-s=60 --out=/tmp/mem.json
//   pnpm perf:memory -- --sandbox=rujm_sawda,wadi_tarfan --play-s=30   # a map no mission plays on (GH-913 L7)
//   pnpm perf:memory -- --gpu=swiftshader              # CI's rasteriser, on a Mac
//   pnpm perf:memory -- --viewport=1440x900 --dpr=2    # a retina laptop's drawing buffer
//   pnpm perf:memory -- --serve=dev                    # the Vite dev server instead (its own budgets, MEMORY_BUDGETS)
//   pnpm perf:memory -- --serve=dev --keep-source-maps # ...serving the dev server's inline maps as they are
//   pnpm perf:memory -- --desktop --gate               # GH-2070: the desktop build's per-tab budget, on the production bundle
//
// ONE browser, ONE page, ONE JS realm for the whole walk -- the menu, the
// campaign board, then each mission booted SOFTLY (a same-origin anchor click,
// which `interceptLinks` turns into a router navigation, exactly what a link
// in the shell does), played for `--play-s` seconds of sim time through
// `__lions.step`, left through the HUD's own leave button, and followed back
// to the menu softly. A hard `page.goto` between missions would hand every
// reading a fresh heap and make the leak check unable to fail.
//
// Five readings at every checkpoint, each after two forced garbage
// collections (CDP `HeapProfiler.collectGarbage`), so what is left is what is
// REACHABLE:
//
//   js       `Runtime.getHeapUsage`: V8's used heap, plus `backingStorageSize`
//            -- the ArrayBuffer backing stores, which `JSHeapUsedSize` does NOT
//            include. Every geometry array, decoded GLB buffer and typed-array
//            sim component lives there. `jsTotal` = used + backing store.
//   gpu      the GL ledger (`memory-ledger.ts`): every byte the page asked WebGL
//            for, per context, live contexts only, plus an estimate of each
//            default framebuffer. Logical bytes, not driver bytes.
//   process  every Chromium process (browser, GPU, renderer, utility), by pid
//            from CDP `SystemInfo.getProcessInfo`: `phys_footprint` on macOS
//            (`footprint`, what Activity Monitor's Memory column shows, which
//            counts the GPU process's Metal allocations) and PSS on Linux
//            (`/proc/<pid>/smaps_rollup`, shared pages split, not counted twice).
//   dom      CDP `Memory.getDOMCounters`: nodes, documents, JS event listeners.
//   uasm     `performance.measureUserAgentSpecificMemory()` -- only in a
//            cross-origin-isolated page, which the dev server is not; the
//            reading says so rather than going missing.
//
// At each mission checkpoint it also reads `__lions.renderer.debugMemoryInventory()`
// (scene and template bytes by owner) and the sim's flow-field pool.
//
// WHAT IT SERVES (GH-2905). By default the production bundle in packages/app/dist,
// through `vite preview`: `pnpm build` first (CI's `memory` job builds it in the
// job). The dev server serves every module unbundled, and V8 keeps each module's
// source text alive, comments included, so on it the JS readings counted prose a
// player never downloads (sim.ts alone is ~349 KB of comments): a comment added to
// sim code tripped the board budget on 21 Dec. `--serve=dev` still walks the dev
// server, judged by its own budgets (`MEMORY_BUDGETS`); the production walk is judged
// by `PREVIEW_MEMORY_BUDGETS`, and neither ever judges the other's walk.
//
// On the dev server, every script is fetched through a Playwright route that
// cuts the trailing `//# sourceMappingURL=data:...` off it (`strip-inline-maps.ts`)
// before the page sees it. Vite 8 inlines a base64 map into every module it
// serves and the page keeps each module's source text alive, so the maps were
// 14 of the menu's 77 MiB of JS -- dev-only bytes that blunted the leak
// check, which is a percentage of that menu. `--keep-source-maps` turns the
// route off; a strip that removes nothing is an instrument failure (exit 2),
// since it would mean the budgets are judging a different page than the one
// they were measured on.
//
// Exit codes: 0 report (or every budget met), 1 OVER BUDGET or a leak check
// failed, 2 the INSTRUMENT failed (bad arguments, a boot that never finished,
// a readback that came back empty), 3 `--gate` with no budget for this capture
// environment -- the same "compared nothing" code the visual gate uses.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from 'playwright';
import { ensureDevServer, isServerUp, readUnmaskedRenderer, stopDevServer } from '../golden-diff/browser';
import { dismissDeployGate } from '../golden-diff/capture-guard';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { claimGpuBackend, gpuLaunchArgs } from '../ui-review/gpu';
import { GL_LEDGER_INIT_SCRIPT, liveContexts, liveGpuBytes, type LedgerReadout } from './memory-ledger';
import { DESKTOP_TAB_BUDGETS, envKeyFor, judge, judgeTab, memoryBudgetFor, type MemoryBudget, type Reading } from './memory-budgets';
import { addToTally, emptyTally, stripInlineSourceMaps, type StripTally } from './strip-inline-maps';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
const TAG = 'perf:memory';

/** The three heaviest missions by what they make the renderer hold, measured
 *  2026-10-08 (see docs/PERFORMANCE.md, "Memory"): every map is 48x48, so the
 *  separator is the mesh payload a mission's roster, structures and decor
 *  plan (`meshPlanFor`) -- 26.0 / 24.5 / 24.4 MiB of GLB on disk, the top
 *  three of 27 -- and among those, the most units and unit types. */
export const DEFAULT_MISSIONS = ['qarn_hadid_3_clearance', 'umm_zeitoun_4_clearance', 'khan_rafid_3_clearance'];

export const EXIT_OK = 0;
export const EXIT_OVER_BUDGET = 1;
export const EXIT_INSTRUMENT = 2;
export const EXIT_NO_BUDGET = 3;

class InstrumentError extends Error {}

interface Args {
  missions: string[];
  /** `--sandbox=<map>,...`: free-play maps walked like missions (`/free-play/<map>`, labelled
   *  `mission sandbox:<map>` so the mission ceiling judges them). Given on its own it REPLACES the
   *  default missions: a walk of one big map has no use for three others. */
  sandboxes: string[];
  playS: number;
  /** Sim seconds per `__lions.step` call; see `playMission`. */
  sliceS: number;
  gate: boolean;
  out: string | null;
  /** `preview` (default; what CI runs, GH-2905) -- the production build in
   *  `dist/`, served by `vite preview`, which is what a player downloads; run
   *  `pnpm build` first -- or `dev`, the Vite dev server. */
  serve: 'dev' | 'preview';
  /** Cut inline source maps off every served script (dev only; a preview
   *  build has none). Default on; `--keep-source-maps` turns it off. */
  stripMaps: boolean;
  /** CSS viewport and device pixel ratio. Every full-screen target scales
   *  with width x height x dpr^2, so a number without these is half a number. */
  width: number;
  height: number;
  dpr: number;
  /** `--heap-snapshots=<dir>`: also write a V8 heap snapshot at every menu checkpoint (`menu.heapsnapshot`,
   *  `menu-after-<id>.heapsnapshot`), after the same forced GC, for a retainer diff (GH-1874). Off by default: a
   *  snapshot stalls the page and the readings are taken first. */
  heapSnapshots: string | null;
  /** `--desktop` (GH-2070): judge the walk against the desktop build's PER-TAB LOGICAL memory budget (`DESKTOP_TAB_BUDGETS`: V8 heap plus
   *  ArrayBuffers, the GL ledger, decoded bitmaps and their sum; plain Chromium under Playwright, not Electron's processes) instead of the dev-server ceilings. It is a walk of the PRODUCTION bundle, the code
   *  the desktop ships, so it implies `--serve=preview` and refuses a dev server. */
  desktop: boolean;
}

function parseArgs(argv: string[]): Args {
  const get = (k: string): string | undefined => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const sandboxes = get('sandbox')?.split(',').filter(Boolean) ?? [];
  const missions = get('missions')?.split(',').filter(Boolean) ?? (sandboxes.length > 0 ? [] : DEFAULT_MISSIONS);
  const playS = Number(get('play-s') ?? 120);
  if (!Number.isFinite(playS) || playS < 0) throw new InstrumentError(`--play-s must be a number of seconds, got ${get('play-s')}`);
  const sliceS = Number(get('slice-s') ?? 30);
  if (!(sliceS > 0)) throw new InstrumentError(`--slice-s must be a positive number of seconds, got ${get('slice-s')}`);
  const [w, h] = (get('viewport') ?? '1400x900').split('x').map(Number);
  const dpr = Number(get('dpr') ?? 1);
  if (!(w > 0 && h > 0 && dpr > 0)) throw new InstrumentError(`--viewport=<w>x<h> and --dpr=<n> must be positive, got ${get('viewport')} / ${get('dpr')}`);
  const desktop = argv.includes('--desktop');
  // GH-2905: the production bundle by default, for every walk; `--desktop` refuses anything else (the desktop ships it).
  const serve = get('serve') ?? 'preview';
  if (serve !== 'dev' && serve !== 'preview') throw new InstrumentError(`--serve must be dev or preview, got ${serve}`);
  if (desktop && serve !== 'preview') throw new InstrumentError('--desktop judges the production bundle the desktop ships: it needs --serve=preview (the default with --desktop), not the dev server');
  // Against the repo root, not the cwd: the npm script runs under
  // `pnpm --filter @lions/tools`, whose cwd is tools/ (the golden gate's
  // `--out-dir` was bitten by exactly this).
  const out = get('out');
  return {
    missions,
    sandboxes,
    playS,
    sliceS,
    gate: argv.includes('--gate'),
    out: out ? path.resolve(REPO_ROOT, out) : null,
    serve,
    stripMaps: serve === 'dev' && !argv.includes('--keep-source-maps'),
    width: w,
    height: h,
    dpr,
    heapSnapshots: get('heap-snapshots') ? path.resolve(REPO_ROOT, get('heap-snapshots') as string) : null,
    desktop,
  };
}

/** A hang guard for every wait in the walk, sized for SwiftShader on CI
 *  (a mission boot measured 60-80 s there, a leave 50-70 s), not a budget:
 *  nothing here asserts a duration. */
const STEP_TIMEOUT_MS = 240_000;

const MiB = 1048576;
const mib = (b: number): string => (b / MiB).toFixed(1);

async function processMemory(browserCdp: CDPSession): Promise<{ total: number; byType: Record<string, number>; method: string }> {
  const info = (await browserCdp.send('SystemInfo.getProcessInfo')) as { processInfo: { type: string; id: number }[] };
  const byType: Record<string, number> = {};
  let total = 0;
  let method = '';
  for (const p of info.processInfo) {
    let bytes = 0;
    if (process.platform === 'darwin') {
      method = 'phys_footprint (footprint)';
      bytes = await darwinFootprint(p.id);
    } else if (existsSync(`/proc/${p.id}/smaps_rollup`)) {
      method = 'PSS (/proc/<pid>/smaps_rollup)';
      const m = /^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${p.id}/smaps_rollup`, 'utf8'));
      bytes = m ? Number(m[1]) * 1024 : 0;
    }
    byType[p.type] = (byType[p.type] ?? 0) + bytes;
    total += bytes;
  }
  if (total === 0) throw new InstrumentError('process memory read 0 bytes for every Chromium process');
  return { total, byType, method };
}

function darwinFootprint(pid: number): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn('footprint', ['--noCategories', '-f', 'bytes', '-p', String(pid)], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.on('close', () => {
      const m = /Footprint:\s+(\d+)\s*B/.exec(out);
      resolve(m ? Number(m[1]) : 0);
    });
    child.on('error', () => resolve(0));
  });
}

/** Writes a V8 heap snapshot (after a forced GC) to `file`: `--heap-snapshots` only. */
async function writeHeapSnapshot(cdp: CDPSession, page: Page, file: string): Promise<void> {
  await collectGarbage(cdp, page);
  const chunks: string[] = [];
  const onChunk = (e: { chunk: string }): void => { chunks.push(e.chunk); };
  cdp.on('HeapProfiler.addHeapSnapshotChunk', onChunk);
  try {
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  } finally {
    cdp.off('HeapProfiler.addHeapSnapshotChunk', onChunk);
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, chunks.join(''));
  console.log(`[${TAG}] heap snapshot ${file}`);
}

async function collectGarbage(cdp: CDPSession, page: Page): Promise<void> {
  // An object the page logged is retained by the console for as long as the
  // inspector is attached -- which, under CDP, is always. Drop them first, or
  // a `console.warn(obj)` reads as a leak.
  await cdp.send('Runtime.discardConsoleEntries');
  await cdp.send('HeapProfiler.collectGarbage');
  await page.waitForTimeout(300);
  await cdp.send('HeapProfiler.collectGarbage');
  await page.waitForTimeout(700);
}

async function read(label: string, page: Page, cdp: CDPSession, browserCdp: CDPSession, t0: number): Promise<Reading> {
  await collectGarbage(cdp, page);
  const heap = (await cdp.send('Runtime.getHeapUsage')) as {
    usedSize: number;
    totalSize: number;
    embedderHeapUsedSize?: number;
    backingStorageSize?: number;
  };
  if (heap.backingStorageSize === undefined) {
    throw new InstrumentError('Runtime.getHeapUsage returned no backingStorageSize -- this Chromium is too old to see ArrayBuffers');
  }
  const dom = (await cdp.send('Memory.getDOMCounters')) as { documents: number; nodes: number; jsEventListeners: number };
  const ledger = (await page.evaluate('window.__rlMem ? window.__rlMem.read() : null')) as LedgerReadout | null;
  if (!ledger) throw new InstrumentError(`${label}: the GL ledger is missing -- the init script did not run`);
  const extras = (await page.evaluate(`(async () => {
    const l = window.__lions;
    let inventory = null, sim = null, uasm = null;
    if (l && l.renderer && typeof l.renderer.debugMemoryInventory === 'function') inventory = l.renderer.debugMemoryInventory();
    if (l && l.sim) sim = { entityCount: l.sim.entityCount, tick: l.sim.tickCount, flowFields: l.sim.flowFieldCount ?? null, width: l.sim.width, height: l.sim.height };
    if (self.crossOriginIsolated && performance.measureUserAgentSpecificMemory) {
      try { uasm = (await performance.measureUserAgentSpecificMemory()).bytes; } catch (e) { uasm = 'threw: ' + e; }
    } else uasm = 'unavailable: page is not cross-origin isolated';
    return { inventory, sim, uasm };
  })()`)) as Pick<Reading, 'inventory' | 'sim' | 'uasm'>;
  const proc = await processMemory(browserCdp);
  const r: Reading = {
    label,
    atS: (Date.now() - t0) / 1000,
    js: {
      used: heap.usedSize,
      total: heap.totalSize,
      backing: heap.backingStorageSize,
      embedder: heap.embedderHeapUsedSize ?? 0,
      jsTotal: heap.usedSize + heap.backingStorageSize,
    },
    dom: { nodes: dom.nodes, documents: dom.documents, listeners: dom.jsEventListeners },
    gpu: {
      liveBytes: liveGpuBytes(ledger),
      liveContexts: liveContexts(ledger),
      retainedLostContexts: ledger.contexts.filter((c) => c.lost).length,
      ledger,
    },
    process: proc,
    ...extras,
  };
  console.log(
    `[${TAG}] ${label.padEnd(34)} js ${mib(r.js.used).padStart(7)} + ab ${mib(r.js.backing).padStart(7)} = ${mib(r.js.jsTotal).padStart(7)} MiB` +
      `   gpu ${mib(r.gpu.liveBytes).padStart(7)} MiB in ${r.gpu.liveContexts} ctx (${r.gpu.retainedLostContexts} lost, still reachable)` +
      `   process ${mib(r.process.total).padStart(7)} MiB   nodes ${r.dom.nodes} listeners ${r.dom.listeners}`
  );
  return r;
}

/** A same-origin anchor click, which the shell's `interceptLinks` turns into
 *  a router navigation -- a SOFT one, the way every link in the shell works. */
async function softNav(page: Page, href: string): Promise<void> {
  await page.evaluate((h) => {
    const a = document.createElement('a');
    a.href = h;
    a.textContent = 'perf:memory';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, href);
}

async function waitForMenu(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const h = document.querySelector('.rl-scene-host')?.getAttribute('data-host');
      return h !== undefined && h !== null && h !== 'pending';
    },
    null,
    { timeout: STEP_TIMEOUT_MS }
  );
}

async function waitForBoard(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const wrap = document.querySelector('.rl-world');
      return wrap instanceof HTMLElement && (wrap.dataset.board === 'flat' || wrap.dataset.board === 'diorama');
    },
    null,
    { timeout: STEP_TIMEOUT_MS }
  );
}

async function playMission(page: Page, id: string, playS: number, sliceS: number): Promise<void> {
  // A free-play sandbox has no deploy gate (GH-913 L7): waiting for one would only time out.
  if (!id.startsWith('sandbox:')) {
    await dismissDeployGate(page, `${TAG} ${id}`, { selectorTimeoutMs: STEP_TIMEOUT_MS, timeoutMs: STEP_TIMEOUT_MS });
  }
  await page.waitForFunction(() => (window as unknown as { __lions?: unknown }).__lions !== undefined, null, {
    timeout: STEP_TIMEOUT_MS,
  });
  // `playS` of sim time at 20 Hz, in `sliceS` slices with a real pause
  // between them, so the frame loop draws (spawned units get their meshes,
  // the dead their wrecks, the pools fill) as the battle advances rather than
  // after one 2,400-tick jump. Each slice ends in one `renderer.frame`, and on
  // SwiftShader a frame is the expensive part: 10 s slices took the CI walk
  // to 917 s, three quarters of it here.
  const ticks = Math.round(playS * 20);
  const slice = Math.max(1, Math.round(sliceS * 20));
  for (let done = 0; done < ticks; done += slice) {
    const n = Math.min(slice, ticks - done);
    await page.evaluate((k) => (window as unknown as { __lions: { step(n: number): number } }).__lions.step(k), n);
    await page.waitForTimeout(250);
  }
}

/** A click through the page's own `HTMLElement.click()`, not Playwright's
 *  pointer click: on SwiftShader the main thread is busy with 0.5-1 s frames
 *  and the leave's own teardown, and `locator.click` timed out at 60 s on two
 *  of three CI runners waiting for the input to be acknowledged. Same
 *  handlers, same path; just no pointer simulation to wait on. */
async function domClick(page: Page, selector: string): Promise<void> {
  await page.waitForSelector(selector, { state: 'attached', timeout: STEP_TIMEOUT_MS }).then((h) => h.dispose());
  await page.evaluate((sel) => (document.querySelector(sel) as HTMLElement | null)?.click(), selector);
}

async function leaveMission(page: Page): Promise<string> {
  const hasLeave = await page.evaluate(() => {
    const b = document.querySelector('.rl-hud__leave');
    return b instanceof HTMLElement && b.offsetParent !== null;
  });
  if (hasLeave) {
    await domClick(page, '.rl-hud__leave');
    await domClick(page, '.rl-confirm__yes');
    await waitForBoard(page);
    return 'HUD leave + confirm';
  }
  // The end screen (victory/defeat inside the play window) covers the HUD;
  // the router is the same either way.
  await softNav(page, '/campaign');
  await waitForBoard(page);
  return 'soft link to /campaign (the HUD leave was not visible)';
}

async function main(): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[${TAG}] ${err instanceof Error ? err.message : String(err)}`);
    return EXIT_INSTRUMENT;
  }
  const backend = claimGpuBackend(TAG);
  const port = await claimPort(TAG, 'PERF_MEMORY_PORT', 5178);
  let server: ChildProcess | null = null;
  let browser: Browser | null = null;
  const routeFailures: string[] = [];
  const t0 = Date.now();
  try {
    server = args.serve === 'preview' ? await startPreview(port) : await ensureDevServer(port, REPO_ROOT, TAG);
    browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(backend) });
    const renderer = await readUnmaskedRenderer(browser);
    const env = envKeyFor(process.platform, process.arch, renderer);
    console.log(
      `[${TAG}] renderer: ${renderer}  env: ${env}  platform ${process.platform}/${process.arch}  ` +
        `viewport ${args.width}x${args.height} @${args.dpr}x  serve=${args.serve}${args.stripMaps ? ' (inline maps stripped)' : ''}  play ${args.playS} s sim time per mission`
    );
    const context = await browser.newContext({ viewport: { width: args.width, height: args.height }, deviceScaleFactor: args.dpr });
    await context.addInitScript(musicOffInitScript());
    await context.addInitScript(GL_LEDGER_INIT_SCRIPT);
    const strip = args.stripMaps ? emptyTally() : null;
    if (strip) await routeStripInlineMaps(context, strip, routeFailures);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    const browserCdp = await browser.newBrowserCDPSession();
    const readings: Reading[] = [];
    const base = `http://localhost:${port}`;

    await page.goto(`${base}/`, { waitUntil: 'load' });
    await waitForMenu(page);
    await page.waitForTimeout(3000);
    readings.push(await read('menu', page, cdp, browserCdp, t0));
    if (args.heapSnapshots) await writeHeapSnapshot(cdp, page, path.join(args.heapSnapshots, 'menu.heapsnapshot'));

    await softNav(page, '/campaign');
    await waitForBoard(page);
    await page.waitForTimeout(3000);
    readings.push(await read('board', page, cdp, browserCdp, t0));

    await softNav(page, '/');
    await waitForMenu(page);
    await page.waitForTimeout(3000);
    readings.push(await read('menu (again, after the board)', page, cdp, browserCdp, t0));

    const walks = [
      ...args.missions.map((id) => ({ id, href: `/mission/${id}`, label: `mission ${id}` })),
      ...args.sandboxes.map((id) => ({ id: `sandbox:${id}`, href: `/free-play/${id}`, label: `mission sandbox:${id}` })),
    ];
    for (const { id, href, label } of walks) {
      await softNav(page, href);
      await playMission(page, id, args.playS, args.sliceS);
      readings.push(await read(label, page, cdp, browserCdp, t0));
      // A free-play map's leave goes to the picker, not the board `leaveMission` waits for: the
      // soft link home is the same router unmount (GH-913 L7).
      const how = id.startsWith('sandbox:') ? 'soft link to / (free play has no board to return to)' : await leaveMission(page);
      console.log(`[${TAG}] left ${id} by ${how}`);
      await softNav(page, '/');
      await waitForMenu(page);
      await page.waitForTimeout(3000);
      readings.push(await read(`menu after ${id}`, page, cdp, browserCdp, t0));
      if (args.heapSnapshots) await writeHeapSnapshot(cdp, page, path.join(args.heapSnapshots, `menu-after-${id.replace(/[^a-z0-9_-]/gi, '_')}.heapsnapshot`));
    }
    const boots = (await page.evaluate('performance.getEntriesByType("navigation").length')) as number;
    if (errors.length > 0) {
      console.warn(`[${TAG}] ${errors.length} page error(s):`);
      for (const e of [...new Set(errors)].slice(0, 10)) console.warn(`  ${e.slice(0, 300)}`);
    }
    console.log(`[${TAG}] walk took ${((Date.now() - t0) / 1000).toFixed(0)} s, ${boots} document load(s)`);
    if (strip) {
      console.log(
        `[${TAG}] inline source maps stripped: ${strip.maps} from ${strip.withMaps} of ${strip.scripts} script(s), ` +
          `${mib(strip.removed)} MiB of text the page never saw (--keep-source-maps to serve them)`
      );
      if (routeFailures.length > 0) {
        throw new InstrumentError(`${routeFailures.length} script(s) could not be fetched through the strip route:\n  ${routeFailures.slice(0, 5).join('\n  ')}`);
      }
      if (strip.removed === 0) {
        throw new InstrumentError(
          `the inline-map strip removed nothing from ${strip.scripts} script(s) -- the dev server's map format changed, or the route never matched; ` +
            'the budgets were measured with the maps stripped, so this walk is not comparable to them'
        );
      }
    } else console.log(`[${TAG}] inline source maps NOT stripped (${args.serve === 'preview' ? 'a preview build has none' : '--keep-source-maps'})`);

    printAttribution(readings);
    if (args.out) {
      mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      writeFileSync(args.out, JSON.stringify({ env, renderer, args, strip, readings }, null, 2));
      console.log(`[${TAG}] wrote ${args.out}`);
    }
    if (!args.gate) return EXIT_OK;
    // GH-2070: `--desktop` swaps the judge for the per-tab budget; the exit codes and the "no budget for this environment"
    // refusal (3, never a pass) are the same for both.
    const budget = args.desktop ? DESKTOP_TAB_BUDGETS[env] : memoryBudgetFor(env, args.serve);
    if (budget && !args.desktop && args.serve === 'dev' && !args.stripMaps) {
      console.warn(
        `[${TAG}] --gate with --keep-source-maps: the JS budgets were measured with the inline maps stripped, ` +
          'so every JS reading here carries ~32 MiB of map text they do not allow for'
      );
    }
    if (!budget) {
      console.error(
        `[${TAG}] --gate${args.desktop ? ' --desktop' : ''}: no ${args.desktop ? 'desktop tab ' : ''}budget for capture environment "${env}"` +
          `${args.desktop ? '' : ` on --serve=${args.serve}`} -- nothing was judged (exit 3).`
      );
      return EXIT_NO_BUDGET;
    }
    const verdicts = args.desktop ? judgeTab(readings, DESKTOP_TAB_BUDGETS[env]) : judge(readings, budget as MemoryBudget);
    for (const v of verdicts) console.log(`[${TAG}] ${v.ok ? 'PASS' : 'FAIL'}  ${v.detail}`);
    const failed = verdicts.filter((v) => !v.ok).length;
    console.log(`[${TAG}] ${failed === 0 ? 'every budget met' : `${failed} check(s) OVER BUDGET`} (${budget.conditions})`);
    return failed === 0 ? EXIT_OK : EXIT_OVER_BUDGET;
  } catch (err) {
    console.error(`[${TAG}] INSTRUMENT FAILED: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    for (const f of routeFailures.slice(0, 5)) console.error(`[${TAG}]   a script the strip route could not fetch: ${f}`);
    return EXIT_INSTRUMENT;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    stopDevServer(server, TAG);
  }
}

/** Route every script through `stripInlineSourceMaps`. Only `script`
 *  requests are fetched through Node: everything else -- the GLBs, the
 *  textures, the audio -- `continue`s untouched, so the route costs the walk
 *  one round trip per module and nothing per asset. A response that is not
 *  JavaScript is passed on byte for byte.
 *
 *  The fetch is retried: Node opens a socket per routed request, where the
 *  browser would have kept six, and a boot's ~650 modules at once had the dev
 *  server reset one (`connect ECONNRESET`, one walk in three locally). A
 *  handler that throws is an unhandled rejection that kills the walk before
 *  its `finally` stops the dev server, so nothing here may throw: a script
 *  that still cannot be fetched is aborted, which fails the walk's boot --
 *  an instrument failure, exit 2, with the server stopped. */
async function routeStripInlineMaps(context: BrowserContext, tally: StripTally, failures: string[]): Promise<void> {
  await context.route('**/*', async (route) => {
    try {
      if (route.request().resourceType() !== 'script') return await route.continue();
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < ROUTE_FETCH_ATTEMPTS; attempt++) {
        try {
          const res = await route.fetch();
          const type = res.headers()['content-type'] ?? '';
          if (!/javascript/i.test(type)) return await route.fulfill({ response: res });
          const s = stripInlineSourceMaps(await res.text());
          addToTally(tally, s);
          return await route.fulfill({ response: res, body: s.text });
        } catch (err) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
        }
      }
      failures.push(`${route.request().url()}: ${lastErr instanceof Error ? lastErr.message.split('\n')[0] : String(lastErr)}`);
      await route.abort('failed');
    } catch {
      // The page or the context went away under a request in flight (the
      // walk's own `browser.close`): nothing left to answer.
    }
  });
}

/** See `routeStripInlineMaps`. */
const ROUTE_FETCH_ATTEMPTS = 5;

async function startPreview(port: number): Promise<ChildProcess> {
  const index = path.join(REPO_ROOT, 'packages', 'app', 'dist', 'index.html');
  if (!existsSync(index)) throw new InstrumentError('--serve=preview needs a build: run `pnpm build` first');
  // The walk measures whatever dist/ holds: a build older than the tree is the tree it was built from, not this one.
  const built = statSync(index).mtime;
  console.log(`[${TAG}] serving the production build in packages/app/dist, built ${built.toISOString()} (${((Date.now() - built.getTime()) / 60_000).toFixed(0)} min ago)`);
  const child = spawn('pnpm', ['--filter', '@lions/app', 'exec', 'vite', 'preview', '--port', String(port), '--strictPort'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await isServerUp(port)) return child;
    await new Promise((r) => setTimeout(r, 250));
  }
  stopDevServer(child, TAG);
  throw new InstrumentError(`vite preview did not come up on :${port}`);
}

function printAttribution(readings: Reading[]): void {
  for (const r of readings) {
    if (!r.inventory) continue;
    console.log(`\n[${TAG}] ${r.label}: scene + templates by owner (geo = declared size, what the GPU holds; held = the part still in the JS heap, GH-2177; textures are GPU estimates)`);
    console.log('  owner                          geo MiB  held MiB   tex MiB   geos  texs');
    for (const g of r.inventory.groups.slice(0, 18)) {
      console.log(
        `  ${g.label.padEnd(30)} ${mib(g.geometryBytes).padStart(8)}  ${mib(g.heldBytes).padStart(8)}  ${mib(g.textureBytes).padStart(8)}  ${String(g.geometries).padStart(5)} ${String(g.textures).padStart(5)}` +
          (g.topTextures[0] ? `   largest tex ${g.topTextures[0][1]}x${g.topTextures[0][2]} ${mib(g.topTextures[0][3])} MiB ${g.topTextures[0][0]}` : '')
      );
    }
    for (const c of r.gpu.ledger.contexts.filter((x) => !x.lost)) {
      console.log(
        `  GL ctx ${c.id} ${c.canvas.join('x')}${c.inDom ? '' : ' (canvas NOT in DOM)'}: tex ${mib(c.texture.bytes)} MiB (${c.texture.count})  buf ${mib(c.buffer.bytes)} MiB (${c.buffer.count})  rb ${mib(c.renderbuffer.bytes)} MiB (${c.renderbuffer.count})  framebuffer~ ${mib(c.drawingBufferEst)} MiB`
      );
      for (const t of c.topTextures.slice(0, 10)) console.log(`      tex ${t[0]}x${t[1]}x${t[2]}  ${mib(t[3]).padStart(6)} MiB  ${t[4]}`);
      for (const t of c.renderbuffers) console.log(`      rb  ${t[0]}x${t[1]}  ${mib(t[3]).padStart(6)} MiB  ${t[4]}`);
    }
    console.log(`  pixel sources still reachable: ${mib(r.gpu.ledger.sources.bytes)} MiB (${r.gpu.ledger.sources.count}) ${JSON.stringify(r.gpu.ledger.sources.byKind)}`);
    console.log(`  decoded ImageBitmaps still reachable, uploaded or not: ${mib(r.gpu.ledger.bitmaps.bytes)} MiB (${r.gpu.ledger.bitmaps.count})`);
    console.log(`  decoded audio still reachable: ${mib(r.gpu.ledger.audio.bytes)} MiB (${r.gpu.ledger.audio.count})`);
    console.log(`  sim: ${JSON.stringify(r.sim)}  process by type: ${JSON.stringify(Object.fromEntries(Object.entries(r.process.byType).map(([k, v]) => [k, mib(v)])))}`);
    if (r.gpu.ledger.unknownFormats.length) console.log(`  unknown GL formats counted at 4 B/texel: ${r.gpu.ledger.unknownFormats.join(', ')}`);
  }
}

main().then(
  (code) => {
    process.stdout.write('', () => process.exit(code));
  },
  (err: unknown) => {
    console.error(`[${TAG}] ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    process.exit(EXIT_INSTRUMENT);
  }
);
