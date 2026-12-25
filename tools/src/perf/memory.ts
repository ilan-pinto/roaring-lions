// How much memory does the game use, and does leaving a mission give it back?
// (GH-469.)
//
//   pnpm build && pnpm perf:memory                     # report: menu, board, 3 missions, leaves, on the production bundle
//   pnpm build && pnpm perf:memory -- --gate           # and judge it against memory-budgets.ts (what CI's `memory` job runs)
//   pnpm perf:memory -- --missions=a,b --play-s=60 --out=/tmp/mem.json
//   pnpm perf:memory -- --late --missions=a,b --play-s=5   # each one's graphics memory at the start and with everything seen (GH-3173)
//   pnpm perf:memory -- --sandbox=rujm_sawda,wadi_tarfan --play-s=30   # a map no mission plays on (GH-913 L7)
//   pnpm perf:memory -- --gpu=swiftshader              # CI's rasteriser, on a Mac
//   pnpm perf:memory -- --viewport=1440x900 --dpr=2    # a retina laptop's drawing buffer
//   pnpm perf:memory -- --quiet-s=120 --pressure       # after the walk: leave the menu alone, then ask for memory back (GH-3180)
//   pnpm perf:memory -- --disk-profile                 # cache and Cache Storage on disk, as a player's profile has them
//   pnpm perf:memory -- --footprints=/tmp/fp           # per-category `footprint` tables at every menu checkpoint (macOS)
//   pnpm perf:memory -- --memory-dumps=/tmp/md         # memory-infra allocator sizes of every process at every menu checkpoint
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
// reading a fresh heap and make the leak check unable to fail. After it, a second page reads the graphics card alone for
// `HEAVIEST_MISSION`, at the start and with everything it loads seen (`memory-late.ts`, GH-3173).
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
//            GH-3180: a `process` total here is NOT what a player holds. Playwright switches network inspection on, and an
//            inspected browser keeps copies of what it downloaded: about 85 MiB more in the browser process for every
//            mission of the walk. `tab-memory.ts` reads the same walk through a browser that is not inspected.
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
import { readFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from 'playwright';
import { ensureDevServer, isServerUp, readUnmaskedRenderer, stopDevServer } from '../golden-diff/browser';
import { dismissDeployGate } from '../golden-diff/capture-guard';
import { GARAGE_SEED_ACCOUNT, garageSeedScript } from '../ui-review/garage-seed';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { claimGpuBackend, gpuLaunchArgs } from '../ui-review/gpu';
import { GL_LEDGER_INIT_SCRIPT, liveContexts, liveGpuBytes, type LedgerReadout } from './memory-ledger';
import { envKeyFor, type Reading } from './memory-budgets';
import { LATE_SCRIPT, lateProblem, type LateReport } from './memory-late';
import { ORDERS_READING, gateFor, InstrumentError, parseArgs, QUIET_STEP_S, type Args } from './memory-args';
import { addToTally, emptyTally, stripInlineSourceMaps, type StripTally } from './strip-inline-maps';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
const TAG = 'perf:memory';

export const EXIT_OK = 0;
export const EXIT_OVER_BUDGET = 1;
export const EXIT_INSTRUMENT = 2;
export const EXIT_NO_BUDGET = 3;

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

/** `--footprints`: one text file per Chromium process, `<checkpoint>-<type>-<pid>.txt`, with `footprint`'s category table. */
async function writeFootprints(browserCdp: CDPSession, dir: string, checkpoint: string): Promise<void> {
  if (process.platform !== 'darwin') throw new InstrumentError('--footprints needs macOS `footprint`');
  const info = (await browserCdp.send('SystemInfo.getProcessInfo')) as { processInfo: { type: string; id: number }[] };
  mkdirSync(dir, { recursive: true });
  for (const p of info.processInfo) {
    const table = await new Promise<string>((resolve) => {
      const child = spawn('footprint', ['-p', String(p.id)], { stdio: ['ignore', 'pipe', 'ignore'] });
      let out = '';
      child.stdout.on('data', (d: Buffer) => (out += d.toString()));
      child.on('close', () => resolve(out));
      child.on('error', () => resolve(''));
    });
    if (!table.includes('Footprint:')) throw new InstrumentError(`footprint said nothing about ${p.type} process ${p.id}`);
    writeFileSync(path.join(dir, `${checkpoint.replace(/[^a-z0-9_-]+/gi, '_')}-${p.type.replace(/[^a-z0-9_-]+/gi, '_')}-${p.id}.txt`), table);
  }
}

/** `--memory-dumps`: a detailed memory-infra dump of every process, written as `<checkpoint>.json`:
 *  `{ "<process type>:<pid>": { "<allocator path>": bytes } }`. */
async function writeMemoryDump(browserCdp: CDPSession, dir: string, checkpoint: string): Promise<void> {
  interface DumpEvent { ph: string; pid: number; args?: { dumps?: { allocators?: Record<string, { attrs?: { size?: { value: string } } }> } } }
  const events: DumpEvent[] = [];
  const onData = (e: unknown): void => void events.push(...(e as { value: DumpEvent[] }).value);
  browserCdp.on('Tracing.dataCollected', onData);
  try {
    await browserCdp.send('Tracing.start', {
      transferMode: 'ReportEvents',
      traceConfig: { includedCategories: ['disabled-by-default-memory-infra'], excludedCategories: ['*'] },
    });
    await browserCdp.send('Tracing.requestMemoryDump', { levelOfDetail: 'detailed' });
    const done = new Promise<void>((resolve) => browserCdp.once('Tracing.tracingComplete', () => resolve()));
    await browserCdp.send('Tracing.end');
    await done;
  } finally {
    browserCdp.off('Tracing.dataCollected', onData);
  }
  const info = (await browserCdp.send('SystemInfo.getProcessInfo')) as { processInfo: { type: string; id: number }[] };
  const out: Record<string, Record<string, number>> = {};
  for (const e of events) {
    const allocators = e.args?.dumps?.allocators;
    if (e.ph !== 'v' || !allocators) continue;
    const key = `${info.processInfo.find((p) => p.id === e.pid)?.type ?? 'unknown'}:${e.pid}`;
    out[key] ??= {};
    for (const [name, a] of Object.entries(allocators)) if (a.attrs?.size) out[key][name] = parseInt(a.attrs.size.value, 16);
  }
  if (Object.keys(out).length === 0) throw new InstrumentError(`${checkpoint}: the memory dump held no allocator sizes`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${checkpoint.replace(/[^a-z0-9_-]+/gi, '_')}.json`), JSON.stringify(out));
}

/** One line of process totals with NO forced GC: what a player's machine holds while the game is left alone. */
async function sample(label: string, browserCdp: CDPSession): Promise<{ label: string; total: number; byType: Record<string, number> }> {
  const proc = await processMemory(browserCdp);
  const parts = Object.entries(proc.byType).map(([k, v]) => `${k} ${mib(v)}`).join('  ');
  console.log(`[${TAG}] sample ${label.padEnd(27)} process ${mib(proc.total).padStart(7)} MiB  (${parts})`);
  return { label, total: proc.total, byType: proc.byType };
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

async function startMission(page: Page, id: string): Promise<void> {
  // A free-play sandbox has no deploy gate (GH-913 L7): waiting for one would only time out.
  if (!id.startsWith('sandbox:')) {
    await dismissDeployGate(page, `${TAG} ${id}`, { selectorTimeoutMs: STEP_TIMEOUT_MS, timeoutMs: STEP_TIMEOUT_MS });
  }
  await page.waitForFunction(() => (window as unknown as { __lions?: unknown }).__lions !== undefined, null, {
    timeout: STEP_TIMEOUT_MS,
  });
}

async function playMission(page: Page, playS: number, sliceS: number): Promise<void> {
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

/** GH-3173: the mission as it opens, for the graphics card. */
async function readStart(id: string, page: Page, cdp: CDPSession, browserCdp: CDPSession, t0: number): Promise<Reading> {
  await page.waitForTimeout(4000);
  return read(`start ${id}`, page, cdp, browserCdp, t0);
}

/** GH-3173: the mission with everything it loads seen (`memory-late.ts`), which spends it: read it last. `ordered` names
 *  types that must be among those seen, and labels the reading `orders` (GH-3179). */
async function readLate(id: string, page: Page, cdp: CDPSession, browserCdp: CDPSession, t0: number, ordered?: readonly string[]): Promise<Reading> {
  const late = (await page.evaluate(LATE_SCRIPT)) as LateReport;
  const unseen = ordered?.filter((type) => !late.vehicles.includes(type)) ?? [];
  if (unseen.length > 0) throw new InstrumentError(`${id}: ordered but never put in view: ${unseen.join(', ')}`);
  const problem = lateProblem(late);
  if (problem !== null) throw new InstrumentError(`${id}, late: ${problem}`);
  console.log(
    `[${TAG}] ${id}, late: ${late.vehicles.length} vehicle and ${late.infantry.length} infantry type(s) in view, ${late.aircraft.length} aircraft flown, ` +
      `${late.fell.length} building type(s) fell, ${late.ruins.length} ruin(s) drawn`
  );
  return read(`${ordered ? 'orders' : 'late'} ${id}`, page, cdp, browserCdp, t0);
}

async function main(): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2), REPO_ROOT);
  } catch (err) {
    console.error(`[${TAG}] ${err instanceof Error ? err.message : String(err)}`);
    return EXIT_INSTRUMENT;
  }
  const backend = claimGpuBackend(TAG);
  const port = await claimPort(TAG, 'PERF_MEMORY_PORT', 5178);
  let server: ChildProcess | null = null;
  let browser: Browser | null = null;
  let profileDir: string | null = null;
  let profileContext: BrowserContext | null = null;
  const samples: { label: string; total: number; byType: Record<string, number> }[] = [];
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
    const contextOptions = { viewport: { width: args.width, height: args.height }, deviceScaleFactor: args.dpr };
    let context: BrowserContext;
    if (args.diskProfile) {
      await browser.close();
      browser = null;
      profileDir = mkdtempSync(path.join(tmpdir(), 'rl-memory-profile-'));
      profileContext = await chromium.launchPersistentContext(profileDir, { headless: true, args: gpuLaunchArgs(backend), ...contextOptions });
      context = profileContext;
      browser = context.browser();
      if (!browser) throw new InstrumentError('the persistent context has no Browser handle to read its processes through');
    } else context = await browser.newContext(contextOptions);
    console.log(`[${TAG}] Chromium ${browser.version()}  profile ${args.diskProfile ? 'on disk (temporary directory)' : 'off-the-record (caches in memory)'}`);
    await context.addInitScript(musicOffInitScript());
    await context.addInitScript(GL_LEDGER_INIT_SCRIPT);
    const strip = args.stripMaps ? emptyTally() : null;
    if (strip) await routeStripInlineMaps(context, strip, routeFailures);
    const page = await context.newPage();
    const errors: string[] = [];
    const watch = (p: Page): void => {
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('console', (m) => {
        if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
      });
    };
    watch(page);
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
    if (args.footprints) await writeFootprints(browserCdp, args.footprints, '00 menu');
    if (args.memoryDumps) await writeMemoryDump(browserCdp, args.memoryDumps, '00 menu');
    let visit = 0;
    for (const { id, href, label } of walks) {
      visit++;
      await softNav(page, href);
      await startMission(page, id);
      if (args.late) readings.push(await readStart(id, page, cdp, browserCdp, t0));
      await playMission(page, args.playS, args.sliceS);
      readings.push(await read(label, page, cdp, browserCdp, t0));
      if (args.late) readings.push(await readLate(id, page, cdp, browserCdp, t0));
      // A free-play map's leave goes to the picker, not the board `leaveMission` waits for: the
      // soft link home is the same router unmount (GH-913 L7).
      const how = id.startsWith('sandbox:') ? 'soft link to / (free play has no board to return to)' : await leaveMission(page);
      console.log(`[${TAG}] left ${id} by ${how}`);
      await softNav(page, '/');
      await waitForMenu(page);
      await page.waitForTimeout(3000);
      readings.push(await read(`menu after ${id}`, page, cdp, browserCdp, t0));
      if (args.footprints) await writeFootprints(browserCdp, args.footprints, `${String(visit).padStart(2, '0')} ${id}`);
      if (args.memoryDumps) await writeMemoryDump(browserCdp, args.memoryDumps, `${String(visit).padStart(2, '0')} ${id}`);
      if (args.heapSnapshots) await writeHeapSnapshot(cdp, page, path.join(args.heapSnapshots, `menu-after-${id.replace(/[^a-z0-9_-]/gi, '_')}.heapsnapshot`));
    }
    if (args.quietS > 0) {
      for (let s = QUIET_STEP_S; s <= args.quietS; s += QUIET_STEP_S) {
        await page.waitForTimeout(QUIET_STEP_S * 1000);
        samples.push(await sample(`quiet ${s} s`, browserCdp));
      }
      readings.push(await read(`quiet ${args.quietS} s, then GC`, page, cdp, browserCdp, t0));
      if (args.footprints) await writeFootprints(browserCdp, args.footprints, '98 quiet');
    }
    if (args.pressure) {
      await cdp.send('Memory.simulatePressureNotification', { level: 'critical' });
      await page.waitForTimeout(10_000);
      samples.push(await sample('10 s after pressure', browserCdp));
      readings.push(await read('after pressure', page, cdp, browserCdp, t0));
      if (args.footprints) await writeFootprints(browserCdp, args.footprints, '99 pressure');
    }
    const boots = (await page.evaluate('performance.getEntriesByType("navigation").length')) as number;
    if (args.apart.length > 0) await page.close();
    for (const id of args.apart) {
      const own = await context.newPage();
      watch(own);
      const ownCdp = await context.newCDPSession(own);
      await ownCdp.send('Performance.enable');
      await own.goto(`${base}/`, { waitUntil: 'load' });
      await waitForMenu(own);
      await softNav(own, `/mission/${id}`);
      await startMission(own, id);
      readings.push(await readStart(id, own, ownCdp, browserCdp, t0));
      // Long enough for the models that load after the first frame.
      await playMission(own, 5, args.sliceS);
      readings.push(await readLate(id, own, ownCdp, browserCdp, t0));
      await own.close();
    }
    // GH-3179: the dearest vehicle orders, in a context of its own whose brigade account owns them, so the mission loads them
    // the way it loads any buildable. No vehicle may come from the full-size set on the way.
    const fullFetched: string[] = [];
    if (args.apart.length > 0) {
      const { mission: id, vehicles } = ORDERS_READING;
      const bought = await browser.newContext({ viewport: { width: args.width, height: args.height }, deviceScaleFactor: args.dpr });
      await bought.addInitScript(musicOffInitScript());
      await bought.addInitScript(GL_LEDGER_INIT_SCRIPT);
      await bought.addInitScript(garageSeedScript({} as never, { ...GARAGE_SEED_ACCOUNT, upgrades: {}, unlocks: [...vehicles] }));
      if (strip) await routeStripInlineMaps(bought, strip, routeFailures);
      const own = await bought.newPage();
      watch(own);
      bought.on('request', (r) => {
        if (/\/meshes\/vehicles\//.test(r.url())) fullFetched.push(r.url().replace(base, ''));
      });
      const ownCdp = await bought.newCDPSession(own);
      await ownCdp.send('Performance.enable');
      await own.goto(`${base}/`, { waitUntil: 'load' });
      await waitForMenu(own);
      // The menu scene shows its two vehicles from the full set, and rightly.
      await own.waitForTimeout(3000);
      fullFetched.length = 0;
      await softNav(own, `/mission/${id}`);
      await startMission(own, id);
      // The buildables load after deploy.
      await own
        .waitForFunction(
          (ids) => ids.every((t) => (window as unknown as { __lions: { renderer: { vehicleMeshTemplates: Map<string, unknown> } } }).__lions.renderer.vehicleMeshTemplates.has(t)),
          [...vehicles],
          { timeout: STEP_TIMEOUT_MS }
        )
        .catch(() => {
          throw new InstrumentError(`${id}: not every ordered vehicle's model loaded (${vehicles.join(', ')})`);
        });
      await playMission(own, 5, args.sliceS);
      readings.push(await readLate(id, own, ownCdp, browserCdp, t0, vehicles));
      await bought.close();
    }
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
      writeFileSync(args.out, JSON.stringify({ env, renderer, chromium: browser.version(), args, strip, readings, samples }, null, 2));
      console.log(`[${TAG}] wrote ${args.out}`);
    }
    if (!args.gate) return EXIT_OK;
    // GH-2070: `--desktop` swaps the judge for the per-tab budget; the exit codes and the "no budget for this environment"
    // refusal (3, never a pass) are the same for both.
    const budget = gateFor(env, args);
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
    const verdicts = budget.judge(readings);
    if (args.apart.length > 0) {
      verdicts.push({
        ok: fullFetched.length === 0,
        detail: `orders ${ORDERS_READING.mission}: ${fullFetched.length} full-size vehicle file(s) fetched by the mission (GH-3179)${fullFetched.length ? `: ${fullFetched.slice(0, 4).join(', ')}` : ''}`,
      });
    }
    for (const v of verdicts) console.log(`[${TAG}] ${v.ok ? 'PASS' : 'FAIL'}  ${v.detail}`);
    const failed = verdicts.filter((v) => !v.ok).length;
    console.log(`[${TAG}] ${failed === 0 ? 'every budget met' : `${failed} check(s) OVER BUDGET`} (${budget.conditions})`);
    return failed === 0 ? EXIT_OK : EXIT_OVER_BUDGET;
  } catch (err) {
    console.error(`[${TAG}] INSTRUMENT FAILED: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    for (const f of routeFailures.slice(0, 5)) console.error(`[${TAG}]   a script the strip route could not fetch: ${f}`);
    return EXIT_INSTRUMENT;
  } finally {
    if (profileContext) await profileContext.close().catch(() => undefined);
    if (browser) await browser.close().catch(() => undefined);
    // Only the directory this run made (`mkdtempSync`).
    if (profileDir) rmSync(profileDir, { recursive: true, force: true });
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
