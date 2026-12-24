// SCRATCH (GH-3118): Chromium for a memory walk, driven over a raw DevTools connection with NO network listener.
//
// Why: Playwright sends `Network.enable` to every page and service worker it drives, and Chromium then keeps the bodies of
// what they load, in the browser process and the page's. `perf:memory` read that as the game growing by about 110 MiB a mission.
//
// Turned ON:  Page.enable (navigate, init scripts), Emulation.setDeviceMetricsOverride (the window), and, sent without an enable,
//             Runtime.evaluate, HeapProfiler.collectGarbage, Runtime.getHeapUsage, Memory.getDOMCounters, SystemInfo.getProcessInfo.
// NEVER on:   the Network domain, on any target (page, service worker, browser); Fetch; Target.setAutoAttach, so the worker is not even
//             attached. `report()` prints every method sent and how many Network events arrived: it must say 0.
// `net: true` is the CONTROL, not a mode to measure with: Network on for the page and the service worker, and the climb is back.
//
// The memory comes from outside: SystemInfo.getProcessInfo gives each process's id and type, then `footprint --noCategories -f bytes -p <pid>`
// (macOS phys_footprint, `darwinFootprint` in memory.ts). The walk itself is memory.ts's own: `page`, `cdp` and `browserCdp` here have the
// few methods it calls. How it was wired in, and the readings: docs/agent-notes/gh3118-memory-no-listener.md and the .patch beside it.
//
// Limits: macOS on Apple silicon only (the binary's path), one browser at a time on a fixed port, a profile folder given by the caller.
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
const SWITCHES = ["--disable-field-trial-config", "--disable-background-networking", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-back-forward-cache", "--disable-breakpad", "--disable-component-extensions-with-background-pages", "--disable-component-update", "--no-default-browser-check", "--disable-default-apps", "--disable-dev-shm-usage", "--disable-edgeupdater", "--disable-extensions", "--allow-pre-commit-input", "--disable-hang-monitor", "--disable-ipc-flooding-protection", "--disable-popup-blocking", "--disable-prompt-on-repost", "--disable-renderer-backgrounding", "--disable-updater-scheduler", "--force-color-profile=srgb", "--metrics-recording-only", "--no-first-run", "--password-store=basic", "--use-mock-keychain", "--no-service-autorun", "--disable-search-engine-choice-screen", "--unsafely-disable-devtools-self-xss-warnings", "--enable-unsafe-swiftshader", "--edge-skip-compat-layer-relaunch", "--disable-stack-profiler", "--disable-infobars", "--disable-sync", "--do-not-de-elevate", "--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,LensOverlay,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,AvoidCorsURLLoaderRestartOnRedirect,TcpPortRandomizationWin,OptimizationHints,NetworkTimeServiceQuerying,AimEnabled,PreconnectToSearch,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion", "--enable-features=CDPScreenshotNewSurface,SkipListAccountsWithoutGaiaCookies"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function rawBrowser(dir: string, gpu: string[], w: number, h: number, dpr: number, net: boolean, port = 5268) {
  const child = spawn(chromium.executablePath().replace(/chromium-(\d+).*/, 'chromium_headless_shell-$1/chrome-headless-shell-mac-arm64/chrome-headless-shell'), [...SWITCHES, '--headless', '--hide-scrollbars', '--mute-audio', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4', '--no-sandbox', ...gpu, `--user-data-dir=${dir}`, `--remote-debugging-port=${port}`, 'about:blank'], { stdio: 'ignore' });
  type Version = { webSocketDebuggerUrl: string; Browser: string };
  let found: Version | null = null as Version | null;
  for (let i = 0; i < 100 && !found; i++) { try { found = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as Version; } catch { await sleep(100); } }
  const ver = found;
  if (!ver) { child.kill(); throw new Error('the raw browser did not come up'); }
  const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0; const wait = new Map<number, [(v: never) => void, (e: Error) => void]>(); const sent = new Set<string>(); let netEvents = 0; const logs: string[] = [];
  const send = (method: string, params: object = {}, sessionId?: string) => new Promise<never>((ok, no) => { const id = ++n; sent.add(method); wait.set(id, [ok, no]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  ws.onmessage = (m) => {
    const d = JSON.parse(String(m.data)); if (d.id) { const p = wait.get(d.id); wait.delete(d.id); if (p) { if (d.error) p[1](new Error(JSON.stringify(d.error))); else p[0](d.result as never); } return; }
    if (String(d.method).startsWith('Network.')) netEvents++;
    if (net && d.method === 'Target.targetCreated' && d.params.targetInfo.type === 'service_worker') void send('Target.attachToTarget', { targetId: d.params.targetInfo.targetId, flatten: true }).then((r: { sessionId: string }) => send('Network.enable', {}, r.sessionId)).then(() => logs.push('Network on for the service worker'));
  };
  const targets = (await send('Target.getTargets')) as { targetInfos: { type: string; targetId: string }[] };
  const { sessionId } = (await send('Target.attachToTarget', { targetId: targets.targetInfos.find((t) => t.type === 'page')?.targetId, flatten: true })) as { sessionId: string };
  if (net) { await send('Target.setDiscoverTargets', { discover: true }); await send('Network.enable', {}, sessionId); logs.push('Network on for the page'); }
  const s = (method: string, params: object = {}): Promise<never> => send(method, params, sessionId);
  await s('Page.enable'); await s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  await s('Page.addScriptToEvaluateOnNewDocument', { source: 'globalThis.__name = (f) => f; globalThis.__errs = []; addEventListener("error", (e) => __errs.push(String(e.message).slice(0, 200)));' });
  const evaluate = async (f: unknown, arg?: unknown) => {
    const r = (await s('Runtime.evaluate', { expression: typeof f === 'function' ? `(${String(f)})(${arg === undefined ? '' : JSON.stringify(arg)})` : String(f), awaitPromise: true, returnByValue: true })) as { result: { value: unknown }; exceptionDetails?: { text: string; exception?: { description?: string } } };
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value;
  };
  const poll = async (expr: () => Promise<unknown>, timeout: number, what: string) => { const t = Date.now(); while (!(await expr().catch(() => false))) { if (Date.now() - t > timeout) throw new Error(`timeout: ${what}`); await sleep(100); } };
  const page = {
    evaluate, waitForTimeout: sleep, on: () => undefined,
    waitForFunction: (f: unknown, arg: unknown, o?: { timeout?: number }) => poll(() => evaluate(f, arg ?? undefined), o?.timeout ?? 60_000, String(f).slice(0, 80)),
    waitForSelector: async (sel: string, o?: { timeout?: number }) => { await poll(() => evaluate(`!!document.querySelector(${JSON.stringify(sel)})`), o?.timeout ?? 60_000, sel); return { dispose: async () => undefined }; },
    goto: async (url: string) => { await s('Page.navigate', { url }); await poll(() => evaluate(`location.href.startsWith(${JSON.stringify(url)}) && document.readyState === 'complete'`), 60_000, url); },
  };
  return { page, cdp: { send: s }, browserCdp: { send: (m: string) => send(m) }, addInit: (source: string) => s('Page.addScriptToEvaluateOnNewDocument', { source }),
    report: async () => `${ver.Browser} methods sent: ${[...sent].sort().join(' ')}; Network events received ${netEvents}; ${logs.join(', ')}; page errors ${JSON.stringify(await evaluate('globalThis.__errs'))}; service worker controls the page: ${await evaluate('!!navigator.serviceWorker.controller')}`,
    close: async () => { await send('Browser.close').catch(() => undefined); await Promise.race([new Promise((r) => child.once('exit', r)), sleep(5000)]); if (child.exitCode === null) child.kill(); } };
}
