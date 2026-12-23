// A browser and one page driven over the DevTools protocol with NOTHING attached but what the caller asks for (GH-3071).
//
// Why this exists. Playwright sends `Network.enable` to every page and every service worker it manages, and Blink's network
// inspector then keeps a copy of every download (the GLBs, the textures, the scripts) for as long as the page lives. Measured
// on one Mac (GH-2933): about 200 MiB in the renderer after a mission, and +63.6 MiB in the service worker's own process. The
// memory gate (`memory.ts`) reads the process total, so it judged the measuring tool as well as the game, and a ceiling that
// holds 200 MiB of tool can hide a real loss of that size. This module launches Chromium directly and talks to it over the
// DevTools websocket, enabling `Page`, `Runtime` and `Fetch` (the strip route) and NEVER `Network` -- there is no network
// agent, so there are no copies. It is not a Playwright replacement: it has the dozen methods the walk uses.
//
// `memory.ts --inspector=on` keeps the Playwright path, for the A/B in docs/PERFORMANCE.md.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import WebSocket from 'ws';

/** The two methods the gate's readings need from a protocol session; `Page`'s `CDPSession` has them too. */
export interface Cdp {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(method: string, listener: (params: Record<string, unknown>) => void): unknown;
  off(method: string, listener: (params: Record<string, unknown>) => void): unknown;
}

/** The slice of a page the walk uses. Playwright's `Page` and `RawPage` both fit it. */
export interface WalkPage {
  goto(url: string, options?: { waitUntil?: 'load' }): Promise<unknown>;
  evaluate<R = unknown, A = undefined>(pageFunction: string | ((arg: A) => R), arg?: A): Promise<R>;
  waitForFunction<A = undefined>(pageFunction: (arg: A) => unknown, arg?: A, options?: { timeout?: number }): Promise<unknown>;
  waitForSelector(selector: string, options?: { timeout?: number; state?: 'attached' | 'detached' | 'visible' | 'hidden' }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
}

interface Pending {
  resolve(v: unknown): void;
  reject(e: Error): void;
  method: string;
}

type Listener = (params: Record<string, unknown>) => void;

/** The one domain this module refuses to speak: with it enabled Blink keeps a copy of every download (see the head of this file). */
export const FORBIDDEN_DOMAIN = 'Network.';

/** One websocket to the browser; sessions are multiplexed over it by `sessionId` (flattened targets). */
export class Connection {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private closed = false;

  private constructor(private readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as { id?: number; method?: string; params?: Record<string, unknown>; sessionId?: string; result?: unknown; error?: { message: string } };
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
        else p.resolve(msg.result);
      } else if (msg.method) {
        for (const l of this.listeners.get(`${msg.sessionId ?? ''}|${msg.method}`) ?? []) l(msg.params ?? {});
      }
    });
    ws.on('close', () => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error(`${p.method}: the browser's DevTools socket closed`));
      this.pending.clear();
    });
  }

  /** Over an already-open socket: the tests' way in. */
  static over(ws: WebSocket): Connection {
    return new Connection(ws);
  }

  static async open(url: string): Promise<Connection> {
    const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 1024 * 1024 * 1024 });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    return new Connection(ws);
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    // A hard refusal, not a convention: the whole point of this module is that no network agent exists to hold copies.
    if (method.startsWith(FORBIDDEN_DOMAIN)) return Promise.reject(new Error(`${method}: the Network domain is never enabled here (GH-3071): it makes the browser keep a copy of every download`));
    if (this.closed) return Promise.reject(new Error(`${method}: the browser's DevTools socket is closed`));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(sessionId: string, method: string, l: Listener): void {
    const key = `${sessionId}|${method}`;
    let set = this.listeners.get(key);
    if (!set) this.listeners.set(key, (set = new Set()));
    set.add(l);
  }

  off(sessionId: string, method: string, l: Listener): void {
    this.listeners.get(`${sessionId}|${method}`)?.delete(l);
  }

  close(): void {
    this.ws.close();
  }
}

/** A protocol session on one target (or the browser itself, `sessionId` undefined). */
export class Session implements Cdp {
  constructor(
    private readonly conn: Connection,
    readonly sessionId: string | undefined
  ) {}
  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    return this.conn.send(method, params, this.sessionId);
  }
  on(method: string, l: Listener): void {
    this.conn.on(this.sessionId ?? '', method, l);
  }
  off(method: string, l: Listener): void {
    this.conn.off(this.sessionId ?? '', method, l);
  }
}

/** The headless shell Playwright's own `launch()` would run, so the A/B against `--inspector=on` is one binary. Playwright
 *  keeps it beside the full Chromium (`chromium_headless_shell-<rev>`), at the revision `chromium.executablePath()` names when
 *  that one is installed, else the newest. Falls back to the full Chromium in the new headless mode, and says so. */
export function findChromium(): { exe: string; headlessFlag: string; what: string } {
  const full = chromium.executablePath();
  const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH, path.join(homedir(), '.cache', 'ms-playwright'), path.join(homedir(), 'Library', 'Caches', 'ms-playwright'), path.join(homedir(), 'AppData', 'Local', 'ms-playwright'), path.dirname(path.dirname(path.dirname(full)))].filter(
    (r): r is string => !!r && existsSync(r)
  );
  const rev = /chromium-(\d+)/.exec(full)?.[1];
  const rel = ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-headless-shell-mac-x64/chrome-headless-shell', 'chrome-headless-shell-win64/chrome-headless-shell.exe'];
  for (const root of roots) {
    const dirs = readdirSync(root)
      .filter((d) => d.startsWith('chromium_headless_shell-'))
      .sort((a, b) => (a.endsWith(`-${rev}`) ? -1 : b.endsWith(`-${rev}`) ? 1 : b.localeCompare(a, undefined, { numeric: true })));
    for (const d of dirs) {
      for (const r of rel) {
        const exe = path.join(root, d, r);
        if (existsSync(exe)) return { exe, headlessFlag: '--headless', what: `headless shell ${d}` };
      }
    }
  }
  return { exe: full, headlessFlag: '--headless=new', what: 'full Chromium in the new headless mode (no headless shell installed: its baseline differs from Playwright\'s)' };
}

export class RawBrowser {
  private constructor(
    readonly child: ChildProcess,
    private readonly conn: Connection,
    readonly browserCdp: Session,
    private readonly profile: string,
    readonly what: string
  ) {}

  /** Launches Chromium with the DevTools port open on an ephemeral port and connects to it. `args` are the GPU flags. */
  static async launch(args: readonly string[]): Promise<RawBrowser> {
    const { exe, headlessFlag, what } = findChromium();
    const profile = mkdtempSync(path.join(tmpdir(), 'rl-raw-cdp-'));
    const child = spawn(
      exe,
      [headlessFlag, '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-sandbox', '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', ...args, 'about:blank'],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    );
    let stderr = '';
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
    // Chromium writes the port and the browser's websocket path to <profile>/DevToolsActivePort once it listens.
    const file = path.join(profile, 'DevToolsActivePort');
    const deadline = Date.now() + 30_000;
    while (!existsSync(file)) {
      if (child.exitCode !== null || Date.now() > deadline) {
        child.kill();
        rmSync(profile, { recursive: true, force: true });
        throw new Error(`${what} did not open a DevTools port (exit ${child.exitCode}): ${stderr.slice(-400)}`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    const [port, wsPath] = readFileSync(file, 'utf8').trim().split('\n');
    const conn = await Connection.open(`ws://127.0.0.1:${port}${wsPath}`);
    return new RawBrowser(child, conn, new Session(conn, undefined), profile, what);
  }

  /** A new page in the default context, sized `width`x`height` at `dpr`, with `initScripts` run before any of its scripts. */
  async newPage(opts: { width: number; height: number; dpr: number; initScripts: readonly string[] }): Promise<RawPage> {
    const { targetId } = (await this.browserCdp.send('Target.createTarget', { url: 'about:blank' })) as { targetId: string };
    const { sessionId } = (await this.browserCdp.send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string };
    const session = new Session(this.conn, sessionId);
    const page = new RawPage(session);
    // `Page` for navigation events and `Runtime` for page errors: the two Playwright also enables. NOT `Network` (this file's reason).
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', { width: opts.width, height: opts.height, deviceScaleFactor: opts.dpr, mobile: false });
    for (const source of opts.initScripts) await session.send('Page.addScriptToEvaluateOnNewDocument', { source });
    return page;
  }

  async close(): Promise<void> {
    try {
      this.conn.close();
    } catch {
      // already closed
    }
    if (this.child.exitCode === null) {
      this.child.kill();
      await new Promise<void>((r) => {
        const t = setTimeout(r, 5000);
        this.child.once('exit', () => {
          clearTimeout(t);
          r();
        });
      });
    }
    rmSync(this.profile, { recursive: true, force: true });
  }
}

export class RawPage implements WalkPage {
  readonly errors: string[] = [];

  constructor(readonly cdp: Session) {
    cdp.on('Runtime.exceptionThrown', (p) => {
      const d = (p.exceptionDetails ?? {}) as { text?: string; exception?: { description?: string } };
      this.errors.push(d.exception?.description ?? d.text ?? 'exception');
    });
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') this.errors.push(`console.error: ${((p.args as { value?: unknown; description?: string }[]) ?? []).map((a) => String(a.value ?? a.description ?? '')).join(' ')}`);
    });
  }

  async goto(url: string): Promise<void> {
    const loaded = new Promise<void>((resolve) => this.cdp.on('Page.loadEventFired', () => resolve()));
    await this.cdp.send('Page.navigate', { url });
    await loaded;
  }

  async evaluate<R = unknown, A = undefined>(pageFunction: string | ((arg: A) => R), arg?: A): Promise<R> {
    const expression = typeof pageFunction === 'string' ? pageFunction : `(${pageFunction.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`;
    const res = (await this.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })) as {
      result: { value?: unknown };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    };
    if (res.exceptionDetails) throw new Error(`evaluate threw: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
    return res.result.value as R;
  }

  async waitForFunction<A = undefined>(pageFunction: (arg: A) => unknown, arg?: A, options: { timeout?: number } = {}): Promise<void> {
    const deadline = Date.now() + (options.timeout ?? 30_000);
    for (;;) {
      if (await this.evaluate(pageFunction, arg)) return;
      if (Date.now() > deadline) throw new Error(`waitForFunction timed out after ${options.timeout ?? 30_000} ms: ${pageFunction.toString().slice(0, 160)}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** Returns `null`, not a handle: a handle is a DevTools global that keeps its element (and what the element's listeners
   *  close over) alive, which is the leak `dismissDeployGate` disposes of under Playwright. Here there is none to dispose. */
  async waitForSelector(selector: string, options: { timeout?: number; state?: 'attached' | 'detached' | 'visible' | 'hidden' } = {}): Promise<null> {
    const want = options.state ?? 'visible';
    const sel = JSON.stringify(selector);
    const test =
      want === 'attached'
        ? `document.querySelector(${sel}) !== null`
        : want === 'detached'
          ? `document.querySelector(${sel}) === null`
          : want === 'hidden'
            ? `(() => { const e = document.querySelector(${sel}); return e === null || e.offsetParent === null; })()`
            : `(() => { const e = document.querySelector(${sel}); return e !== null && e.offsetParent !== null; })()`;
    const deadline = Date.now() + (options.timeout ?? 30_000);
    for (;;) {
      if (await this.evaluate(test)) return null;
      if (Date.now() > deadline) throw new Error(`waitForSelector(${selector}, ${want}) timed out after ${options.timeout ?? 30_000} ms`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async waitForTimeout(ms: number): Promise<void> {
    await new Promise((r) => setTimeout(r, ms));
  }

  /** Answers every script response through `transform`, with the `Fetch` domain (response stage). Everything else is never
   *  paused. A failed transform passes the script on untouched and is counted in `failures`. `Fetch` hands the body over once and
   *  keeps no copy; it is not the network inspector. */
  async routeScripts(transform: (body: string) => string, failures: string[]): Promise<void> {
    this.cdp.on('Fetch.requestPaused', (p) => {
      const id = p.requestId as string;
      const status = (p.responseStatusCode as number | undefined) ?? 200;
      const headers = (p.responseHeaders as { name: string; value: string }[] | undefined) ?? [];
      const type = headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '';
      void (async () => {
        try {
          if (status !== 200 || !/javascript/i.test(type)) return void (await this.cdp.send('Fetch.continueResponse', { requestId: id }));
          const { body, base64Encoded } = (await this.cdp.send('Fetch.getResponseBody', { requestId: id })) as { body: string; base64Encoded: boolean };
          const text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body;
          const out = transform(text);
          await this.cdp.send('Fetch.fulfillRequest', { requestId: id, responseCode: status, responseHeaders: headers.filter((h) => h.name.toLowerCase() !== 'content-length'), body: Buffer.from(out, 'utf8').toString('base64') });
        } catch (err) {
          failures.push(`${String(p.request && (p.request as { url?: string }).url)}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
          await this.cdp.send('Fetch.continueResponse', { requestId: id }).catch(() => undefined);
        }
      })();
    });
    await this.cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Script', requestStage: 'Response' }] });
  }
}
