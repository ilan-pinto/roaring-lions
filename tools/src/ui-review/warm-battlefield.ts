// Warm Vite's on-disk dependency cache with one battlefield load, before `ui:shots` runs (CI's `visual-shots` job).
//
//   tsx src/ui-review/warm-battlefield.ts --port=<n> --log=<file> [--path=/free-play/beit_sahwan_outskirts] [--timeout-s=240]
//
// Why. Since the visual split (PR 1771) `ui:shots` runs alone on a fresh runner. Its first battlefield navigation
// timed out after 30 s in 2 of 3 runs (`page.goto: Timeout 30000ms exceeded`), cutting the contact sheet from 34
// captures to 12 or 14. In the old one-job layout, golden-baseline and ui:routes ran first and loaded battlefield
// pages. The leading suspect: on its first battlefield page the dev server meets the battlefield's dependencies,
// optimises them into `node_modules/.vite` and reloads the page, and on SwiftShader that outlasts the 30 s limit.
//
// What it does. It starts its OWN dev server on --port (a port it refuses if anything already holds it, and never
// 5177), with the server's output written to --log so Vite's own lines can be read afterwards. It loads one
// battlefield page with a generous wait, then stops the server it started (its process group, `stopDevServer`).
// `ui:shots` then starts its own server, as it always does: `ui:shots` refuses a held port by design, so the two
// share only the on-disk cache, which is exactly what the old job shared.
//
// REPORT ONLY: it always exits 0. A warm-up that fails must not change what `ui:shots` does; it says what it saw.
// The browser starts with music off (`musicOffInitScript`), as every test browser in this repo does.
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, createWriteStream, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { isServerUp, stopDevServer } from '../golden-diff/browser';
import { musicOffInitScript } from './music-off';
import { decidePort } from './port';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TAG = 'warm-battlefield';

export interface WarmArgs {
  port: number;
  log: string;
  path: string;
  timeoutS: number;
}

export const DEFAULT_PATH = '/free-play/beit_sahwan_outskirts';
export const DEFAULT_TIMEOUT_S = 240;
/** The lead's own dev server: never started, warmed or driven by a tool. */
export const LEAD_PORT = 5177;
/** The port's environment override (port.ts's rule: one no other harness uses), and its default. */
export const PORT_ENV = 'WARM_BATTLEFIELD_PORT';
export const DEFAULT_PORT = 5181;

/** The flags, or a usage problem. Pure. */
export function parseWarmArgs(argv: readonly string[]): WarmArgs | { problem: string } {
  const flag = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const port = Number(flag('port'));
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { problem: '--port=<n> is required' };
  if (port === LEAD_PORT) return { problem: `port ${LEAD_PORT} is the lead's dev server; never use it` };
  const log = flag('log');
  if (!log) return { problem: '--log=<file> is required (the dev server output goes there)' };
  const p = flag('path') ?? DEFAULT_PATH;
  if (!p.startsWith('/')) return { problem: '--path must start with /' };
  const timeoutS = flag('timeout-s') === undefined ? DEFAULT_TIMEOUT_S : Number(flag('timeout-s'));
  if (!Number.isFinite(timeoutS) || timeoutS <= 0) return { problem: '--timeout-s must be a positive number of seconds' };
  return { port, log, path: p, timeoutS };
}

/** The lines of a Vite dev-server log that say it optimised dependencies or reloaded the page. Pure. */
export function viteOptimiseLines(log: string): string[] {
  return log
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /optimi[sz]|new dependenc|reloading|pre-bundl/i.test(l));
}

function startServer(port: number, logPath: string): ChildProcess {
  const out = createWriteStream(logPath);
  const child = spawn('pnpm', ['--filter', '@lions/app', 'dev'], {
    cwd: REPO_ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true, // its own process group, so stopDevServer reaches vite and esbuild too
  });
  child.stdout?.pipe(out);
  child.stderr?.pipe(out);
  return child;
}

async function waitUp(port: number, timeoutMs: number): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await isServerUp(port)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function main(argv: string[]): Promise<void> {
  const args = parseWarmArgs(argv);
  if ('problem' in args) {
    console.log(`[${TAG}] not run: ${args.problem}`);
    return;
  }
  // port.ts's own door (decidePort: resolve the port, refuse a held one) without its exit, so this stays exit 0.
  const claim = await decidePort(TAG, PORT_ENV, DEFAULT_PORT, argv, process.env, 'own');
  if (!claim.ok) {
    console.log(`[${TAG}] not run: ${claim.message}`);
    return;
  }
  const started = Date.now();
  const server = startServer(args.port, args.log);
  let requested = false; // a battlefield page was actually requested: only then does the log say anything
  try {
    if (!(await waitUp(args.port, 60_000))) {
      console.log(`[${TAG}] not run: the dev server on :${args.port} did not come up in 60 s (see ${args.log})`);
      return;
    }
    let browser;
    try {
      browser = await chromium.launch();
    } catch (err) {
      console.log(`[${TAG}] not run: the browser did not launch (${err instanceof Error ? err.message.split('\n')[0] : String(err)})`);
      return;
    }
    try {
      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      await context.addInitScript(musicOffInitScript());
      const page = await context.newPage();
      let navigations = 0;
      page.on('framenavigated', (f) => {
        if (f === page.mainFrame()) navigations++;
      });
      const t0 = Date.now();
      requested = true;
      await page.goto(`http://localhost:${args.port}${args.path}`, { waitUntil: 'load', timeout: args.timeoutS * 1000 });
      const loadS = (Date.now() - t0) / 1000;
      await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined', undefined, {
        timeout: Math.max(1000, args.timeoutS * 1000 - (Date.now() - t0)),
      });
      const bootS = (Date.now() - t0) / 1000;
      console.log(
        `[${TAG}] ${args.path}: load ${loadS.toFixed(1)} s, battlefield booted ${bootS.toFixed(1)} s, ` +
          `main-frame navigations ${navigations} (more than 1 means the page reloaded)`
      );
    } catch (err) {
      console.log(`[${TAG}] ${args.path}: not booted (${err instanceof Error ? err.message.split('\n')[0] : String(err)}); ui:shots runs anyway`);
    } finally {
      await browser.close();
    }
  } finally {
    stopDevServer(server, TAG);
    await new Promise((r) => setTimeout(r, 500)); // let the log stream flush
    let lines: string[] = [];
    try {
      lines = viteOptimiseLines(readFileSync(args.log, 'utf8'));
    } catch {
      // no log: nothing to report
    }
    const verdict = !requested
      ? 'No battlefield page was requested, so the log says nothing about the cause.'
      : lines.length
        ? `Vite optimised dependencies or reloaded during the warm-up (${lines.length} line(s)):`
        : 'Vite printed no optimise or reload line during the warm-up.';
    console.log(`[${TAG}] ${verdict}`);
    for (const l of lines.slice(0, 20)) console.log(`[${TAG}]   ${l}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      try {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Battlefield warm-up\n\n${verdict}\n\n${lines.slice(0, 20).map((l) => `- \`${l.replace(/`/g, "'")}\``).join('\n')}\n`);
      } catch {
        // report only
      }
    }
    console.log(`[${TAG}] done in ${((Date.now() - started) / 1000).toFixed(1)} s; the dev server's output is in ${args.log}`);
  }
}

if (process.argv[1] && /warm-battlefield\.ts$/.test(process.argv[1])) {
  main(process.argv.slice(2))
    .catch((err: unknown) => console.log(`[${TAG}] not run: ${err instanceof Error ? err.message : String(err)}`))
    .finally(() => process.exit(0));
}
