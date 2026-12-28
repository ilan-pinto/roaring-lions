// What does a long sitting in one tab keep, as a PLAYER's browser holds it? (GH-3180.)
//
//   pnpm build && pnpm --filter @lions/tools exec tsx src/perf/tab-memory.ts --port=<n> --out=/tmp/tab.json
//     --missions=a,b          the walk, in order (default: ten recon missions, one a town)
//     --quiet-s=120           after the walk: leave the menu alone, sampling with no forced GC
//     --pressure              then tell Chromium memory pressure is critical, and read again
//     --allocators=each|ends  memory-infra dumps at every reading, or (default) only around the self-check and at the end: a
//                             dump leaves tens of MiB behind in the browser process, which would sit in the slope
//     --network=off|page|all  switch Chromium's network inspection on: none (default), the page, or the page and its workers
//
// `perf:memory --inspector=on` (the only way before GH-3071) drives its walk through Playwright, which switches the Network
// domain on for the page and every worker. An inspected browser keeps copies of what it downloaded (as blobs, in the BROWSER
// process), and no player runs one. So this walk is the same walk -- one tab, soft navigations, the menu after each mission, on
// the production bundle -- driven by a bare DevTools client that enables only `Page`, with a profile on disk. `--network` is
// the one-switch proof of the difference.
//
// Each reading, after two forced GCs: every Chromium process (`footprint`, macOS only), V8's used heap plus ArrayBuffers, the GL
// ledger, the browser process's memory-infra allocators, and the Blobs alive in the page. Before the walk it plants a Blob and
// reads it back both ways: a reader that cannot see it would read "no blobs" for any game.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { claimPort } from '../ui-review/port';
import { claimGpuBackend, gpuLaunchArgs } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { GL_LEDGER_INIT_SCRIPT, liveGpuBytes, type LedgerReadout } from './memory-ledger';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
const TAG = 'tab-memory';
const MiB = 1048576;
const PLANTED_MIB = 8;
const DEFAULT_WALK = [
  'beit_sahwan_1_recon', 'khan_rafid_1_recon', 'umm_zeitoun_1_recon', 'deir_amun_1_recon', 'qarn_hadid_1_recon',
  'bir_tarsha_1_recon', 'ein_qasab_1_recon', 'jurf_nadi_1_recon', 'qasr_liwan_1_recon', 'tel_marum_1_recon',
];

type Message = { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message: string }; sessionId?: string };
interface Processes { total: number; byType: Record<string, number>; pids: Record<number, string> }

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const arg = (k: string): string | undefined => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);

/** One DevTools connection: commands by id, events to whoever listens. */
class Devtools {
  private n = 0;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  readonly listeners = new Set<(method: string, params: unknown) => void>();
  constructor(private readonly ws: WebSocket) {
    ws.onmessage = (ev): void => {
      const m = JSON.parse(String(ev.data)) as Message;
      if (m.id !== undefined) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p?.reject(new Error(m.error.message));
        else p?.resolve(m.result);
      } else for (const l of this.listeners) l(m.method ?? '', m.params);
    };
  }
  send<T = Record<string, never>>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = ++this.n;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
}

/** The headless shell Playwright's `chromium.launch` uses, newest first. */
function headlessShell(): string {
  const cache = path.join(homedir(), 'Library/Caches/ms-playwright');
  const dir = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().at(-1);
  const exe = dir ? path.join(cache, dir, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell') : '';
  if (!existsSync(exe)) throw new Error('no Playwright headless shell on this Mac');
  return exe;
}

function footprint(pid: number): Promise<number> {
  return new Promise((resolve) => {
    const c = spawn('footprint', ['--noCategories', '-f', 'bytes', '-p', String(pid)], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    c.stdout.on('data', (d: Buffer) => (out += d.toString()));
    c.on('close', () => resolve(Number(/Footprint:\s+(\d+)\s*B/.exec(out)?.[1] ?? 0)));
    c.on('error', () => resolve(0));
  });
}

async function processes(dt: Devtools): Promise<Processes> {
  const info = await dt.send<{ processInfo: { type: string; id: number }[] }>('SystemInfo.getProcessInfo');
  const byType: Record<string, number> = {};
  const pids: Record<number, string> = {};
  let total = 0;
  for (const p of info.processInfo) {
    const bytes = (await footprint(p.id)) / MiB;
    byType[p.type] = (byType[p.type] ?? 0) + bytes;
    total += bytes;
    pids[p.id] = p.type;
  }
  if (total === 0) throw new Error('process memory read 0 for every Chromium process');
  return { total, byType, pids };
}

/** The browser process's memory-infra allocators, MiB, two path parts deep. */
async function browserAllocators(dt: Devtools, pids: Record<number, string>): Promise<Record<string, number>> {
  type Event = { ph: string; pid: number; args?: { dumps?: { allocators?: Record<string, { attrs?: { size?: { value: string } } }> } } };
  const events: Event[] = [];
  let complete = (): void => {};
  const done = new Promise<void>((r) => (complete = r));
  const on = (method: string, params: unknown): void => {
    if (method === 'Tracing.dataCollected') events.push(...(params as { value: Event[] }).value);
    if (method === 'Tracing.tracingComplete') complete();
  };
  dt.listeners.add(on);
  try {
    await dt.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['disabled-by-default-memory-infra'], excludedCategories: ['*'], memoryDumpConfig: { triggers: [] } } });
    await dt.send('Tracing.requestMemoryDump', { levelOfDetail: 'detailed' });
    await dt.send('Tracing.end');
    await done;
  } finally {
    dt.listeners.delete(on);
  }
  const out: Record<string, number> = {};
  for (const e of events) {
    if (e.ph !== 'v' || pids[e.pid] !== 'browser') continue;
    for (const [name, a] of Object.entries(e.args?.dumps?.allocators ?? {})) {
      if (a.attrs?.size && name.split('/').length <= 2) out[name] = parseInt(a.attrs.size.value, 16) / MiB;
    }
  }
  if (out['site_storage/blob_storage'] === undefined) throw new Error('the dump named no blob_storage in the browser process');
  return out;
}

async function main(): Promise<void> {
  const out = arg('out');
  const missions = arg('missions')?.split(',').filter(Boolean) ?? DEFAULT_WALK;
  const network = arg('network') ?? 'off';
  if (!['off', 'page', 'all'].includes(network)) throw new Error(`--network must be off, page or all, got ${network}`);
  const quietS = Number(arg('quiet-s') ?? 0);
  if (!(quietS >= 0) || quietS % 30 !== 0) throw new Error(`--quiet-s must be a whole number of 30 s steps, got ${arg('quiet-s')}`);
  const pressure = process.argv.includes('--pressure');
  const each = arg('allocators') === 'each';
  if (process.platform !== 'darwin') throw new Error('process memory is read with macOS `footprint`');
  if (!existsSync(path.join(REPO_ROOT, 'packages/app/dist/index.html'))) throw new Error('run `pnpm build` first');
  const backend = claimGpuBackend(TAG);
  const port = await claimPort(TAG, 'TAB_MEMORY_PORT', 5180);
  const exe = headlessShell();
  const profile = mkdtempSync(path.join(tmpdir(), 'rl-tab-memory-'));
  let server: ChildProcess | null = null;
  let browser: ChildProcess | null = null;
  let ws: WebSocket | null = null;
  try {
    server = spawn('pnpm', ['--filter', '@lions/app', 'exec', 'vite', 'preview', '--port', String(port), '--strictPort'], { cwd: REPO_ROOT, stdio: 'ignore', detached: true });
    for (let i = 0; !(await fetch(`http://localhost:${port}/`).then((r) => r.ok, () => false)); i++) {
      if (i > 120) throw new Error(`vite preview did not come up on :${port}`);
      await sleep(250);
    }
    browser = spawn(exe, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--mute-audio', '--window-size=1400,900', '--no-first-run', ...gpuLaunchArgs(backend), 'about:blank'], { stdio: 'ignore' });
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; !existsSync(portFile); i++) {
      if (i > 120) throw new Error('the browser never wrote its DevTools port');
      await sleep(250);
    }
    await sleep(300);
    const [dport, dpath] = readFileSync(portFile, 'utf8').split('\n');
    ws = new WebSocket(`ws://127.0.0.1:${dport}${dpath}`);
    const socket = ws;
    await new Promise<void>((resolve, reject) => {
      socket.onopen = (): void => resolve();
      socket.onerror = (): void => reject(new Error('no DevTools socket'));
    });
    const dt = new Devtools(socket);

    const { targetId } = await dt.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await dt.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    const page = <T = Record<string, never>>(method: string, params: object = {}): Promise<T> => dt.send<T>(method, params, sessionId);
    const inspected: string[] = [];
    const inspect = async (session: string, what: string): Promise<void> => {
      await dt.send('Network.enable', {}, session).then(() => inspected.push(what), () => undefined);
    };
    await page('Page.enable');
    await page('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    await page('Page.addScriptToEvaluateOnNewDocument', { source: musicOffInitScript() });
    await page('Page.addScriptToEvaluateOnNewDocument', { source: GL_LEDGER_INIT_SCRIPT });
    if (network !== 'off') await inspect(sessionId, 'page');
    if (network === 'all') {
      dt.listeners.add((method, params) => {
        if (method === 'Target.attachedToTarget') {
          const e = params as { sessionId: string; targetInfo: { type: string } };
          if (e.sessionId !== sessionId) void inspect(e.sessionId, e.targetInfo.type);
        }
        if (method === 'Target.targetCreated') {
          const t = (params as { targetInfo: { type: string; targetId: string } }).targetInfo;
          if (t.type === 'service_worker' || t.type === 'shared_worker') void dt.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
        }
      });
      await page('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
      await dt.send('Target.setDiscoverTargets', { discover: true });
    }

    const js = async <T>(expression: string): Promise<T> => {
      const r = await page<{ result: { value: T }; exceptionDetails?: { text: string } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${expression.slice(0, 120)}`);
      return r.result.value;
    };
    const until = async (expression: string, what: string): Promise<void> => {
      for (let i = 0; i < 960; i++) {
        if (await js<boolean>(expression)) return;
        await sleep(250);
      }
      throw new Error(`timed out: ${what}`);
    };
    const softNav = (href: string): Promise<void> =>
      js(`(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(href)}; document.body.appendChild(a); a.click(); a.remove(); })()`);
    const click = (selector: string): Promise<void> => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const MENU = `(() => { const h = document.querySelector('.rl-scene-host')?.getAttribute('data-host'); return h != null && h !== 'pending'; })()`;
    const BOARD = `(() => { const w = document.querySelector('.rl-world'); return !!w && (w.dataset.board === 'flat' || w.dataset.board === 'diorama'); })()`;

    const liveBlobs = async (): Promise<{ count: number; mib: number }> => {
      const proto = await page<{ result: { objectId: string } }>('Runtime.evaluate', { expression: 'Blob.prototype', objectGroup: 'q' });
      const found = await page<{ objects: { objectId: string } }>('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId, objectGroup: 'q' });
      const r = await page<{ result: { value: { n: number; s: number } } }>('Runtime.callFunctionOn', {
        objectId: found.objects.objectId,
        returnByValue: true,
        functionDeclaration: 'function () { let n = 0, s = 0; for (const b of this) if (b instanceof Blob) { n++; s += b.size; } return { n, s }; }',
      });
      await page('Runtime.releaseObjectGroup', { objectGroup: 'q' });
      return { count: r.result.value.n, mib: r.result.value.s / MiB };
    };

    const readings: object[] = [];
    const samples: object[] = [];
    const part = (p: Processes, k: string): string => (p.byType[k] ?? 0).toFixed(0).padStart(5);
    const read = async (label: string, dump = each): Promise<{ allocators: Record<string, number>; live: { count: number; mib: number } }> => {
      await page('Runtime.discardConsoleEntries');
      await page('HeapProfiler.collectGarbage');
      await sleep(300);
      await page('HeapProfiler.collectGarbage');
      await sleep(700);
      const p = await processes(dt);
      const heap = await page<{ usedSize: number; backingStorageSize: number }>('Runtime.getHeapUsage');
      const ledger = await js<LedgerReadout>('window.__rlMem.read()');
      const allocators = dump ? await browserAllocators(dt, p.pids) : {};
      const live = await liveBlobs();
      const script = (heap.usedSize + heap.backingStorageSize) / MiB;
      const graphics = liveGpuBytes(ledger) / MiB;
      const blob = allocators['site_storage/blob_storage']?.toFixed(1) ?? '-';
      readings.push({ label, total: p.total, byType: p.byType, script, graphics, allocators, live });
      console.log(
        `[${TAG}] ${label.padEnd(36)} total ${p.total.toFixed(0).padStart(5)}  browser ${part(p, 'browser')}  gpu ${part(p, 'GPU')}  page ${part(p, 'renderer')}` +
          `  script ${script.toFixed(1).padStart(6)}  graphics ${graphics.toFixed(1).padStart(6)}  blob_storage ${blob.padStart(6)}  blobs alive ${live.count} (${live.mib.toFixed(1)})`
      );
      return { allocators, live };
    };
    const sample = async (label: string): Promise<void> => {
      const p = await processes(dt);
      samples.push({ label, total: p.total, byType: p.byType });
      console.log(`[${TAG}] sample ${label.padEnd(29)} total ${p.total.toFixed(0).padStart(5)}  browser ${part(p, 'browser')}  gpu ${part(p, 'GPU')}  page ${part(p, 'renderer')}  (no forced GC)`);
    };

    await page('Page.navigate', { url: `http://localhost:${port}/` });
    await sleep(2000);
    await until(MENU, 'the menu');
    await sleep(3000);

    // The readers prove themselves: a Blob planted in the page must show in both, and be gone once dropped.
    const before = await read('menu, before the planted blob', true);
    await js(`window.__planted = new Blob([new Uint8Array(${PLANTED_MIB * MiB}).fill(1)]); true`);
    const planted = await read('menu, blob planted', true);
    const rose = (planted.allocators['site_storage/blob_storage'] ?? 0) - (before.allocators['site_storage/blob_storage'] ?? 0);
    if (rose < PLANTED_MIB - 1 || planted.live.mib - before.live.mib < PLANTED_MIB - 1) {
      throw new Error(`the readers did not see a planted ${PLANTED_MIB} MiB Blob (blob_storage +${rose.toFixed(1)}, alive +${(planted.live.mib - before.live.mib).toFixed(1)})`);
    }
    await js(`delete window.__planted; true`);
    await read('menu');

    const version = (await dt.send<{ product: string }>('Browser.getVersion')).product;
    const worker = await js<boolean>('!!navigator.serviceWorker?.controller');
    const quality = await js<string>(`(() => { try { return JSON.parse(localStorage.getItem('lions.settings')).video.quality } catch { return 'unread' } })()`);
    const conditions = `${version}, headless, 1400x900@1, ${backend}, production bundle, profile on disk, quality ${quality}, service worker ${worker ? 'in control' : 'not in control'}, network inspection ${network}`;
    console.log(`[${TAG}] ${conditions}`);

    let visit = 0;
    for (const mission of missions) {
      visit++;
      await softNav(`/mission/${mission}`);
      await until(`!!document.querySelector('.rl-loading__deploy')`, `${mission}: the deploy screen`);
      await until(`(() => { document.querySelector('.rl-loading__deploy')?.click(); return !document.querySelector('.rl-loading'); })()`, `${mission}: the gate`);
      await until(`window.__lions !== undefined`, `${mission}: __lions`);
      for (let done = 0; done < 2400; done += 600) {
        await js(`window.__lions.step(600); true`);
        await sleep(250);
      }
      const tick = await js<number>('window.__lions.sim.tickCount');
      if (visit === 1) await read(`in ${mission} (tick ${tick})`);
      const hud = await js<boolean>(`(() => { const b = document.querySelector('.rl-hud__leave'); return !!b && b.offsetParent !== null; })()`);
      if (hud) {
        await click('.rl-hud__leave');
        await until(`!!document.querySelector('.rl-confirm__yes')`, `${mission}: the confirm`);
        await click('.rl-confirm__yes');
      } else await softNav('/campaign');
      await until(BOARD, `${mission}: the board`);
      await softNav('/');
      await until(MENU, `${mission}: the menu`);
      await sleep(3000);
      await read(`${String(visit).padStart(2, '0')} menu after ${mission} (t${tick})`, each || visit === missions.length);
    }
    if (quietS > 0) {
      for (let s = 30; s <= quietS; s += 30) {
        await sleep(30_000);
        await sample(`quiet ${s} s`);
      }
      await read(`quiet ${quietS} s, then GC`);
    }
    if (pressure) {
      await page('Memory.simulatePressureNotification', { level: 'critical' });
      await sleep(10_000);
      await sample('10 s after pressure');
      await read('after pressure', true);
    }
    if (network !== 'off') console.log(`[${TAG}] network inspection switched on for: ${inspected.join(', ') || 'nothing'}`);
    if (out) {
      const file = path.resolve(REPO_ROOT, out);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ conditions, network, inspected, missions, readings, samples }, null, 2));
    }
  } finally {
    ws?.close();
    // Only what this run started: the browser by its handle, the preview server by its process group.
    browser?.kill('SIGTERM');
    if (server?.pid) {
      try {
        process.kill(-server.pid, 'SIGTERM');
      } catch {
        // already gone
      }
    }
    await sleep(1500);
    rmSync(profile, { recursive: true, force: true });
  }
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(`[${TAG}] ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    process.exit(2);
  }
);
