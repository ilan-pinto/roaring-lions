// The browser-driving half of the golden-image harness: `ci/three-baseline-
// gate.ts` (the pass/fail gate) and the perf capture harnesses that reuse its
// dev-server and capture helpers. It was extracted when a second gate, the
// cross-backend diagnostic `ci/golden-diff-gate.ts`, arrived; that one went
// with the Pixi backend (WP-A3.3). A capture protocol that drifts between two
// callers is a way to compare two pictures that were never taken the same
// way, which is why the helpers stay shared.
//
// Nothing here decides anything. It boots a dev server if one is not already
// answering, drives a page through this app's own boot sequence, and hands back
// a PNG plus the camera/tick state the capture was taken at.

import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { chromium, type Browser, type Page } from 'playwright';
import { BOOT_SETTLE_SCRIPT, FREEZE_FRAME_LOOP_SCRIPT, INSIGNIA_READY_SCRIPT, insigniaReadyRefusal, WRECKS_READY_SCRIPT, wrecksReadyRefusal, NODE_REPAINT_SCRIPT, bootFreezeRefusal, bootFreezeScriptFor } from './capture-protocol';
import { chromiumArgsFor, type GpuArm, type PageBackend } from './backend';
import { settledFrameRefusal } from './settled-frame';
import { captureRefusalMessage, frameContentRefusal, frameContentStats, retriedValidationRefusal, validationErrorRefusal } from './frame-content';
import { dismissDeployGate } from './capture-guard';

// Re-exported for every existing importer: the logic moved to `capture-guard.ts`
// so a test can drive it with a stub page, but this is still where a
// browser-driving caller expects to find it.
export { dismissDeployGate } from './capture-guard';

// Re-exported, not declared here any more: the viewport is part of "what counts
// as an identical scenario", so it belongs beside the rest of the protocol in a
// module with no dependencies -- `baseline.test.ts` reads it to check
// `RELIEF_SCENARIO`'s framing in `pnpm test`, and importing THIS file for it
// would pull playwright into the unit-test run. Every existing importer keeps
// working unchanged.
export { CAPTURE_VIEWPORT } from './capture-protocol';

/** What `captureScript` returns, parsed. */
export interface CaptureResult {
  tick: number;
  camera: { x: number; y: number; zoom: number };
  rect: { x: number; y: number; w: number; h: number };
  dpr: number;
  /** GH-943 P0: `backendInfo()` as the page reported it. Every capture carries it; the gate refuses a mismatch with its arm. */
  backend?: PageBackend;
}

export async function isServerUp(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(1000) });
    return res.status < 500;
  } catch {
    return false;
  }
}

async function waitForServer(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isServerUp(port)) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`golden-diff: dev server on port ${port} did not come up within ${timeoutMs}ms`);
}

/** Starts a dedicated dev server for this run UNLESS one is already answering on
 *  `port`, in which case it is reused, never managed: this repo's hard rule is to
 *  never kill a `pnpm dev` this process did not start, and "already up" is exactly
 *  the ambiguous case where the safe move is to leave it alone. Returns the child
 *  process to tear down at the end, or `null` if an existing server was reused
 *  (and therefore must not be touched). */
export async function ensureDevServer(
  port: number,
  repoRoot: string,
  tag: string,
  /** Also write the server's output to this file as it arrives (`ui:shots --diag`); otherwise it is printed only on a failed start. */
  logPath?: string
): Promise<ChildProcess | null> {
  if (await isServerUp(port)) {
    console.log(`[${tag}] reusing dev server already listening on :${port} (not managed, will not be killed)`);
    return null;
  }
  console.log(`[${tag}] starting a dev server on :${port}...`);
  const child = spawn('pnpm', ['--filter', '@lions/app', 'dev'], {
    cwd: repoRoot,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
    // Its own process GROUP, which is the whole point -- see `stopDevServer`.
    // `pnpm` is a wrapper: it forks a shell, which forks another node, which
    // forks vite, which forks esbuild. Signalling the pid we hold reaches the
    // first of those and none of the rest.
    detached: true,
  });
  let out = '';
  const tee = (d: Buffer) => {
    out += d.toString();
    if (logPath === undefined) return;
    try {
      appendFileSync(logPath, d);
    } catch {
      // a diagnostic log, never a reason to fail the server
    }
  };
  child.stdout?.on('data', tee);
  child.stderr?.on('data', tee);
  try {
    await waitForServer(port, 30_000);
  } catch (err) {
    console.error(`[${tag}] dev server output so far:\n${out}`);
    stopDevServer(child, tag);
    throw err;
  }
  return child;
}

/**
 * Tear down a dev server THIS process started, and release its handles.
 *
 * The 40-minute half of `visual-baseline-bless` run 33591712714. The script
 * threw at 04:43:50, logged the error, ran its `finally`, and then sat there
 * until it was cancelled at 05:23 -- a 3-minute failure billed as 43 minutes
 * of runner time, which is why it read as a hang rather than an error.
 *
 * `child.kill('SIGTERM')` signals only the `pnpm` wrapper. The runner's own
 * epilogue names what survived it, and it is a whole tree:
 *
 *   Terminate orphan process: pid (3174) (node)   <- pnpm
 *   Terminate orphan process: pid (3191) (sh)
 *   Terminate orphan process: pid (3192) (node)
 *   Terminate orphan process: pid (3209) (sh)
 *   Terminate orphan process: pid (3210) (node)
 *   Terminate orphan process: pid (3226) (node)   <- vite
 *   Terminate orphan process: pid (3234) (esbuild)
 *   Terminate orphan process: pid (3265) (node)
 *   Terminate orphan process: pid (3278) (esbuild)
 *
 * Those grandchildren inherited the stdout/stderr PIPES this function's caller
 * created, so their write ends stayed open, so the `data` listeners above
 * stayed subscribed to a socket that could never emit `end` -- an active libuv
 * handle, an event loop that can never drain, and a node process that never
 * exits. On macOS `pnpm` happens to forward the signal and the same code exits
 * in 10.9 s; the behaviour is the platform's, not the script's, which is
 * exactly why it was never seen locally.
 *
 * Negative pid = the process GROUP (`detached: true` above is what creates
 * one). Destroying the pipes afterwards is belt and braces: it drops this
 * side's handle even if something in the group outlives the signal.
 */
export function stopDevServer(child: ChildProcess | null, tag: string): void {
  if (child === null) return; // reused someone else's server -- never ours to kill
  const pid = child.pid;
  if (pid !== undefined) {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      // Already gone, or no group (a platform without one). Fall back to the
      // single pid rather than leaving it running.
      try {
        child.kill('SIGTERM');
      } catch {
        /* already dead */
      }
    }
  }
  child.stdout?.destroy();
  child.stderr?.destroy();
  child.unref();
  console.log(`[${tag}] dev server process group stopped.`);
}

/**
 * `stopDevServer` for a top-level script with no `try`/`finally` around its
 * body: an idempotent stop to call at the end, which ALSO runs on process exit
 * -- an uncaught throw out of a top-level await included -- so a crashed
 * capture never leaves its server's process group running. A `null` child (a
 * server the caller attached to) is never touched, as with `stopDevServer`.
 */
export function devServerStopper(child: ChildProcess | null, tag: string): () => void {
  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    process.removeListener('exit', stop);
    stopDevServer(child, tag);
  };
  if (child !== null) process.once('exit', stop);
  return stop;
}

/** Navigates, boots, steps to the scenario's tick, and screenshots the canvas
 *  rect. Up to 3 attempts: the dev server's module graph has been observed
 *  intermittently failing a dynamically-imported module, resolved only by a
 *  fresh tab -- a fresh `page.goto` here is this script's equivalent.
 *
 *  Page errors are collected and printed with a failed attempt. Without them
 *  the only thing a failure can say is "something timed out", which is what
 *  the first Linux bless said three times over while the real answer was a
 *  click landing on a button whose handler did not exist yet. A timeout is
 *  never a diagnosis. */
export async function capture(
  page: Page,
  url: string,
  script: string,
  outFile: string,
  label: string,
  needsDeploy = false,
  arm: GpuArm = 'legacy',
  /** How a mission's deploy gate is dismissed. The default is the gate's click-until-gone; the hero sheet passes the by-state one. */
  dismiss: (page: Page, label: string) => Promise<unknown> = dismissDeployGate
): Promise<CaptureResult> {
  const pageErrors: string[] = [];
  const onPageError = (err: Error): void => void pageErrors.push(`pageerror: ${err.message}`);
  const onConsole = (msg: { type: () => string; text: () => string }): void => {
    if (msg.type() === 'error') pageErrors.push(`console.error: ${msg.text()}`);
  };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  // Once per page: an init script survives every later `page.goto` on it, so
  // registering it per capture would only stack copies (each of which stands
  // down, but there is no reason to send them). See `BOOT_FREEZE_INIT_SCRIPT`.
  if (!bootFrozenPages.has(page)) {
    // GH-943 P0: the node arms freeze through the app's own flag, never a patched global rAF (legacy: unchanged).
    await page.addInitScript(bootFreezeScriptFor(arm));
    bootFrozenPages.add(page);
  }
  try {
    const result = await captureAttempts(page, url, script, outFile, label, needsDeploy, pageErrors, arm, dismiss);
    // GH-943 P1: a node capture must be a PICTURE, and one the GPU accepted. Outside the retry loop on purpose: a black frame or a
    // validation error is the code's answer, and a second attempt would give it again (`frame-content.ts` has the history).
    if (arm !== 'legacy') {
      const refusal = nodeCaptureRefusal(outFile, pageErrors);
      if (refusal !== null) throw new Error(captureRefusalMessage(label, arm, refusal));
    }
    return result;
  } finally {
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
  }
}

/** Why a node-arm capture is refused after it settled: GPU validation errors in the page, or a black or near-constant frame. */
export function nodeCaptureRefusal(pngFile: string, pageErrors: readonly string[]): string | null {
  const gpu = validationErrorRefusal(pageErrors);
  if (gpu !== null) return gpu;
  const png = PNG.sync.read(readFileSync(pngFile));
  return frameContentRefusal(frameContentStats(png.data, png.width, png.height));
}

/** Pages `capture()` has already given `BOOT_FREEZE_INIT_SCRIPT`. */
const bootFrozenPages = new WeakSet<Page>();

const CAPTURE_ATTEMPTS = 3;

async function captureAttempts(
  page: Page,
  url: string,
  script: string,
  outFile: string,
  label: string,
  needsDeploy: boolean,
  pageErrors: string[],
  arm: GpuArm,
  dismiss: (page: Page, label: string) => Promise<unknown>
): Promise<CaptureResult> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < CAPTURE_ATTEMPTS; attempt++) {
    pageErrors.length = 0;
    // GH-1873: how long each capture step takes, one report-only line per attempt (no waits of its own), so a scenario that times out
    // on CI shows which step ate the time (it found `soft-smoke`'s: GPU work queued by the script, waited for by the screenshot).
    const t0 = Date.now();
    let last = t0;
    const laps: string[] = [];
    const lap = (step: string): void => {
      const now = Date.now();
      laps.push(`${step} ${now - last}`);
      last = now;
    };
    const printLaps = (outcome: string): void => console.log(`[${label}] GH-1873 timing, attempt ${attempt + 1} (${outcome}, ${Date.now() - t0} ms in all): ${laps.join(', ')}`);
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 40_000 });
      lap('goto');
      if (needsDeploy) {
        await dismiss(page, label);
        // Move the real pointer off the spot the deploy button was at; the
        // capture script then parks the app's own hover (PARK_POINTER_STATEMENTS).
        await page.mouse.move(0, 0);
      }
      // The options bag is the THIRD argument -- the second is `arg`, the
      // value handed to the page function. Passed as the second, `{ timeout:
      // 25_000 }` was serialised into the page as an unused argument and the
      // wait silently ran on Playwright's 30 s default, which is why the first
      // Linux bless reported "Timeout 30000ms exceeded" from a call site that
      // reads 25000.
      await page.waitForFunction(
        () => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined',
        undefined,
        { timeout: 25_000 }
      );
      lap('lions');
      // The frame loop never ran: `BOOT_FREEZE_INIT_SCRIPT` (installed by
      // `capture()`) dropped its arm, so the sim is at tick 0 and the only
      // frame drawn so far is `main.ts`'s boot frame (GH-141). The old protocol froze
      // the loop HERE, after Playwright saw `__lions`, which let it draw a
      // run-dependent number of frames first -- and the renderer reads the
      // last of them back (the `kitted` flake). Kept as a flag-guarded no-op
      // for the record of why the settle accrues no ticks.
      await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
      // capture-protocol.ts's documented settle: await font load + a 1s settle
      // before stepping -- a first run read 6.5x noisier without it. The 1 s
      // is now `BOOT_SETTLE_SCRIPT`: a step to `BOOT_SETTLE_TICK`, then paced
      // frames at that tick with a fixed step and a fixed tail -- what the
      // loop used to draw, on a schedule that does not race anything.
      await page.evaluate(() => document.fonts.ready);
      lap('fonts');
      // GH-1741: the insignia's distance field loads unawaited, so whether the roundels draw was a race. Wait for it
      // (bounded) BEFORE the settle frames, and refuse by name if it never lands. The loop is frozen, so tick 0 holds.
      const insignia = JSON.parse((await page.evaluate(INSIGNIA_READY_SCRIPT)) as string) as { ready: boolean | null };
      const insigniaRefusal = insigniaReadyRefusal(insignia.ready);
      if (insigniaRefusal !== null) throw new Error(insigniaRefusal);
      lap('insignia');
      // GH-2190: a building type's wreck loads at its first hit, so a collapse in the settle would race it. Load and decode
      // every wreck (bounded) BEFORE the settle, and refuse by name if one never lands. The loop is frozen, so tick 0 holds.
      const wrecks = JSON.parse((await page.evaluate(WRECKS_READY_SCRIPT)) as string) as { ready: boolean | null };
      const wrecksRefusal = wrecksReadyRefusal(wrecks.ready);
      if (wrecksRefusal !== null) throw new Error(wrecksRefusal);
      lap('wrecks');
      const settled = JSON.parse((await page.evaluate(BOOT_SETTLE_SCRIPT)) as string) as { tick: number };
      // ASSERTED, not hoped for: a `main.ts` change that let the loop run
      // anyway fails the capture by name instead of drifting as "noise".
      const refusal = bootFreezeRefusal(settled.tick);
      if (refusal !== null) throw new Error(refusal);
      lap('settle');
      const raw = await page.evaluate(script);
      lap('script');
      const result = JSON.parse(raw as string) as CaptureResult;
      const clip = { x: result.rect.x, y: result.rect.y, width: result.rect.w, height: result.rect.h };
      if (arm !== 'legacy') {
        // GH-943 P0, the settled-frame check (design section 4): after compile, render and `onSubmittedWorkDone` (the capture
        // script's tail), two ZERO-TIME repaints must read byte-identical before anything is photographed. A frame that is
        // still settling is refused here, by name, instead of drifting later as "noise".
        await page.evaluate(NODE_REPAINT_SCRIPT);
        const first = await page.screenshot({ clip });
        await page.evaluate(NODE_REPAINT_SCRIPT);
        const second = await page.screenshot({ clip, path: outFile });
        const unsettled = settledFrameRefusal(first, second);
        if (unsettled !== null) throw new Error(unsettled);
        lap('screenshots');
        printLaps('ok');
        return result;
      }
      await page.screenshot({ path: outFile, clip });
      lap('screenshot');
      printLaps('ok');
      return result;
    } catch (err) {
      lastErr = err;
      printLaps(`failed: ${(err as Error).message.split('\n')[0]}`);
      console.warn(`[${label}] capture attempt ${attempt + 1} failed: ${(err as Error).message}`);
      for (const line of pageErrors.slice(0, 10)) console.warn(`[${label}]   page said: ${line}`);
      if (pageErrors.length === 0) console.warn(`[${label}]   the page reported no errors of its own.`);
      // GH-943: a GPU validation error from an attempt that failed and is retried must still reach the CI vote (the next attempt clears `pageErrors`).
      const lost = retriedValidationRefusal(label, arm, pageErrors);
      if (lost !== null) console.warn(lost);
    }
  }
  throw new Error(
    `[${label}] capture failed ${CAPTURE_ATTEMPTS} times: ${(lastErr as Error)?.message ?? String(lastErr)}` +
      (pageErrors.length > 0 ? ` (last attempt's page errors: ${pageErrors.slice(0, 3).join(' | ')})` : '')
  );
}

/**
 * Evaluate one script in an ALREADY-booted page and screenshot the same canvas
 * rect, returning whatever JSON the script produced.
 *
 * The toggle checks' primitive (`three-baseline-gate.ts`). Deliberately not
 * `capture()`: re-navigating would rebuild the scene, re-run the boot settle
 * and land on a different frame, so the "layer hidden" photograph would differ
 * from the "layer shown" one by a whole reload rather than by the layer. This
 * keeps the page exactly as `capture()` left it -- frame loop frozen, sim
 * pinned at its target tick -- and changes one thing.
 *
 * No retry loop, and that is deliberate too: `capture()`'s three attempts exist
 * for a boot that can fail intermittently, whereas anything that throws here is
 * a real fault in the page (an unknown layer name, a renderer without the
 * instrument) that a second attempt would reproduce exactly.
 */
export async function rephotograph(
  page: Page,
  script: string,
  outFile: string,
  rect: { x: number; y: number; w: number; h: number }
): Promise<unknown> {
  const raw = await page.evaluate(script);
  await page.screenshot({ path: outFile, clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h } });
  return JSON.parse(raw as string) as unknown;
}

/** Reads `WEBGL_debug_renderer_info`'s unmasked renderer string from a throwaway
 *  page. This is the whole reason `baseline.ts` can key a stored baseline on the
 *  capture environment rather than hoping one is portable: without it, a run on
 *  hardware ANGLE/Metal and a run on software SwiftShader are indistinguishable
 *  to the gate and differ by up to 100x the run-to-run noise on screen.
 *  `docs/PERFORMANCE.md` records the same read costing one full mismeasurement
 *  when it was NOT done. */
export async function readUnmaskedRenderer(browser: Browser): Promise<string> {
  // music-off: exempt -- a throwaway about:blank probe, not the game.
  const page = await browser.newPage();
  try {
    await page.goto('about:blank');
    return await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext | null;
      if (!gl) return 'no-webgl';
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'no-debug-renderer-info';
    });
  } finally {
    await page.close();
  }
}

/**
 * Wait for the menu scene host's poster to come off, i.e. for the 400 ms
 * crossfade that follows `data-host="live"` to finish (`CROSSFADE_MS`,
 * `packages/app/src/ui/scene-host-model.ts`). `data-host="live"` is stamped
 * at the START of the fade, and a CSS transition is not stopped by the frame
 * freeze, so a photograph taken on `live` alone can still show the poster
 * over the live canvas. It passed on SwiftShader only because a screenshot
 * there is slow enough to land after the fade; a fast rasteriser would shoot
 * mid-fade.
 *
 * Satisfied, too, by any host that is not `live` -- the plate path keeps its
 * poster for good, and waiting 5 s for it to go would be waiting for nothing.
 * Bounded and never throws: a poster that never leaves is something the
 * CALLER's own vote or picture shows, not a harness failure.
 */
export async function waitForHostCrossfade(page: Page, timeoutMs = 5_000): Promise<void> {
  await page
    .waitForFunction(
      () =>
        document.querySelector('.rl-scene-host')?.getAttribute('data-host') !== 'live' ||
        document.querySelector('.rl-scene-host__plate') === null,
      null,
      { timeout: timeoutMs }
    )
    .catch(() => undefined);
}

/** Headless Chromium with no GL arguments, which is a DELIBERATE choice rather
 *  than a default left unexamined: with none, Chromium renders WebGL through
 *  SwiftShader, and SwiftShader is a pure-CPU rasteriser that reproduces itself
 *  exactly. Passing `--use-angle=metal` (what `perf/backend-curve-gate.ts` does,
 *  correctly, because it measures SPEED and a player never runs on SwiftShader)
 *  would put this gate on a path whose output depends on the host GPU. Measured
 *  on one machine, the same commit read 230 differing pixels / 0.0320
 *  meanAbsChannelDelta between the two backends on `quiet` alone -- 100x that
 *  scenario's run-to-run noise. Speed wants the GPU; reproducibility wants the
 *  CPU. This gate wants reproducibility. */
export async function launchCaptureBrowser(arm: GpuArm = 'legacy'): Promise<Browser> {
  // GH-943 P0: `chromiumArgsFor('legacy')` is [], so the legacy launch is exactly `{ headless: true }`.
  const args = chromiumArgsFor(arm);
  return chromium.launch(args.length === 0 ? { headless: true } : { headless: true, args });
}
