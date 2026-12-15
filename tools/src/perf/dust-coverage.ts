/**
 * GH-1962 follow-up: the dust COVERAGE gate, REPORT-ONLY. `pnpm dust:coverage -- [--out=<dir>] [--port=<n>] [--gpu=metal|swiftshader]`.
 *
 * The GH-1197 "keep the fight visible" caps are stated as dust coverage over alpha 0.3 per event, at zoom 1 on a 1440x900 screen: an air
 * strike at most 6% at 1 s and 2% at 4 s, a 155 round at most 3% at 1 s (design 2026-11-09, section 4; the air strike's 2 s and 4 s caps were raised by the lead, see `CAPS`). `pnpm blast:capture` could only INFER
 * that, from a shown and a hidden picture of the whole frame, which reads grey-brown dust on tan ground as "no change" wherever the two are
 * close and cannot be trusted at dusk. This reads the dust's OWN alpha: `Renderer.photographDustCoverage` draws only the flipbook into a render
 * target whose alpha starts at 1 and counts the pixels the dust covers by more than 0.3 (`dust-alpha.ts`).
 *
 * What it stages (`support-captures.ts`'s harness, on `?sandbox=beit_sahwan_outskirts`): a mortar barrage and an air strike called the way the
 * app calls them, then the frame clock aged to 1, 2, 4 and 8 s after the first detonation (read off `renderer.smokeClockMs`, never assumed),
 * and at each age two readings: the smoke and dirt alone, and with the fireball layer. Only the strike has a cap; the barrage is a reading.
 *
 * Self-checks, because a gate that cannot fail is worse than none (exit 1 when one fails): the target must read 0 over the clean scene before
 * any call, and with every flipbook spawn stubbed a strike must read under `FALSIFIED_CEILING_PCT` at 1 s. Every cap reading is then a REPORT: it prints OVER or under and exits 0, because whether a map or a class is
 * opened is the lead's call. Run on RL Old Mac (Metal, M3 Pro), 9 times over 3 trees: the dev air strike reads 6.91% at 2 s and 2.23% at 4 s, so dev itself is over the 4 s cap.
 *
 * GH-2385: every staging starts on ONE sim tick, `STAGE_TICK`. The renderer salts each support impact's crater with the strike's own tick
 * (`spawnSupportImpact` -> `stampCrater({ salt: tick })`), and the crater throws its class's ejecta jets and base surge into the flipbook, so a
 * call one tick earlier is another crater and every reading moves together: the "second mode" (the barrage 3,392 px at 1 s, the strike
 * 87,276 / 92,577 / 42,864 px) was the freeze landing on tick 3 instead of 4 before the barrage was called. The tool now freezes at the latest
 * on the stage tick, steps up to it, and refuses a run that froze past it (exit 2). It prints the run's conditions on one line.
 *
 * Legacy WebGL only (`photographDustCoverage` answers null on a node boot, and the run says so and exits 2). 155 round: not staged (a howitzer
 * shot needs its own staging), so its 3% cap is not read here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { musicOffInitScript } from '../ui-review/music-off';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';
import { claimPort } from '../ui-review/port';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PORT = 5194;
const MAP = 'beit_sahwan_outskirts';
/** The screen the caps are stated for (design 2026-11-09, section 4). */
export const CAP_VIEWPORT = { width: 1440, height: 900 } as const;
export const STEP_TIMEOUT_MS = 120_000;
export const MESH_WAIT_MS = 90_000;
/** FX ages, in ms after the first detonation, the dust is read at. */
export const AGES_MS: readonly number[] = [1000, 2000, 4000, 8000];
/** The age a frame-clock step may overshoot its target by before the reading is refused (one 60 fps frame, with room). */
export const AGE_TOLERANCE_MS = 40;
/** The frame step used to age the FX. */
export const FRAME_MS = 16;
/** A bound on the frames one rung may take (an 8 s rung is 500 frames; the hit-stop adds a few). */
export const MAX_AGE_FRAMES = 2000;
/**
 * GH-2385: the sim tick every staging starts from. 4 is the tick the air strike's caps were read on (PR 1965's head, RL Old Mac): the
 * freeze used to land on tick 3 or 4 by the mesh load's wall-clock race, and tick 3 reads another crater (see the header).
 */
export const STAGE_TICK = 4;

/** Why a run whose frame loop froze at `frozeAt` cannot be staged at `stage`, or null when it can (the sim steps forward only). */
export function stageTickRefusal(frozeAt: number, stage: number): string | null {
  if (!Number.isInteger(frozeAt) || frozeAt < 0) return `the freeze reported tick ${frozeAt}, not a tick count: the stage tick cannot be reached from it`;
  if (frozeAt > stage) {
    return `the frame loop froze at tick ${frozeAt}, past the stage tick ${stage}: the sim cannot step back, so every call would land on another tick's crater and read another mode`;
  }
  return null;
}

/** A strike that spawns no dust (every flipbook spawn stubbed) must read under this share of the screen at 1 s, or the gate could not have seen the dust. */
export const FALSIFIED_CEILING_PCT = 0.05;

export type Subject = 'air_strike' | 'mortar_barrage';

export interface Cap {
  readonly ageMs: number;
  readonly maxPct: number;
}
/**
 * The caps per subject. The GH-1197 design (section 4) said an air strike at most 6% of the screen at 1 s and 2% at 4 s. The lead ruled on
 * 1 Dec 2026 (GH-1962), after RL Old Mac's runs of this tool on Metal (M3 Pro) showed dev itself reading 7.46% at 1 s, 6.91% at 2 s and
 * 2.23% at 4 s: "air strike's limits be raised to match the photo". The air strike's caps are the readings on PR 1965's head (the Mk 82
 * photo's shape: a dark cauliflower on the surge, then the surge), 7.62% / 7.65% / 3.16% at 1, 2 and 4 s (identical across 3 runs, both
 * self-checks passing, the 1 s rung read at 1008 ms), rounded up past run noise: 8.0% at 1 s, 8.0% at 2 s, 3.4% at 4 s. Every other class
 * keeps its GH-1197 cap (a 155 round at most 3% at 1 s, not staged here).
 */
export const CAPS: Readonly<Record<Subject, readonly Cap[]>> = {
  air_strike: [
    { ageMs: 1000, maxPct: 8 },
    { ageMs: 2000, maxPct: 8 },
    { ageMs: 4000, maxPct: 3.4 },
  ],
  mortar_barrage: [],
};

export type CapVerdict = 'under' | 'OVER' | 'no cap';

/** The report line's verdict for one reading: `under` or `OVER` against the cap at that age, `no cap` where the design states none. */
export function capVerdict(subject: Subject, ageMs: number, pct: number): CapVerdict {
  const cap = CAPS[subject].find((c) => c.ageMs === ageMs);
  if (cap === undefined) return 'no cap';
  return pct > cap.maxPct ? 'OVER' : 'under';
}

export interface Reading {
  readonly subject: Subject;
  readonly ageMs: number;
  /** The age the frame clock actually read when the photograph was taken. */
  readonly actualAgeMs: number;
  readonly fire: boolean;
  readonly over: number;
  readonly any: number;
  readonly pct: number;
  readonly width: number;
  readonly height: number;
  readonly verdict: CapVerdict;
}

/** Percent of the screen, to two places. */
export function pctOf(over: number, width: number, height: number): number {
  return Math.round((10000 * over) / (width * height)) / 100;
}

/** Refuses a reading taken at an age that is not the one asked for: the FX clock must be within `AGE_TOLERANCE_MS` above the target. */
export function ageRefusal(targetMs: number, actualMs: number): string | null {
  if (actualMs < targetMs) return `read at ${actualMs} ms, before the ${targetMs} ms rung`;
  if (actualMs - targetMs > AGE_TOLERANCE_MS) return `read at ${actualMs} ms, ${Math.round(actualMs - targetMs)} ms past the ${targetMs} ms rung`;
  return null;
}

/** The self-check on the staged-clean scene and the falsified strike: the lines that fail, or an empty list. */
export function selfCheckFailures(clean: { over: number; any: number } | null, falsified: { pct: number } | null): string[] {
  const out: string[] = [];
  if (clean === null) out.push('the clean scene was never photographed');
  else if (clean.any !== 0) out.push(`the clean scene reads ${clean.any} px of dust before any call: the target is not clear, so no reading below can be trusted`);
  if (falsified === null) out.push('the falsified strike was never photographed: the gate was not shown to fail');
  else if (falsified.pct >= FALSIFIED_CEILING_PCT) {
    out.push(`with every flipbook spawn stubbed a strike still reads ${falsified.pct}% at 1 s (ceiling ${FALSIFIED_CEILING_PCT}%): the gate could not have seen the dust`);
  }
  return out;
}

/** One printed line per reading. */
export function readingLine(r: Reading): string {
  const cap = CAPS[r.subject].find((c) => c.ageMs === r.ageMs);
  return (
    `  ${r.subject.padEnd(14)} ${String(r.ageMs).padStart(5)} ms (read ${r.actualAgeMs.toFixed(0)}) ${r.fire ? 'smoke+fire' : 'smoke    '} ` +
    `${String(r.over).padStart(8)} px over 0.3 = ${r.pct.toFixed(2)}%` +
    (cap === undefined || r.verdict === 'no cap' ? '' : ` (cap ${cap.maxPct}%: ${r.verdict})`)
  );
}

function arg(name: string, fallback: string): string {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? fallback : hit.slice(name.length + 3);
}

interface LionsWindow {
  __lions: {
    sim: { tickCount: number; width: number; height: number; blocked: Uint8Array; queueCommand(cmd: unknown): void; hash(): number };
    renderer: {
      frame(alpha: number, dtMs: number): void;
      camera: { x: number; y: number; zoom: number };
      isVisible(x: number, y: number): boolean;
      supportCalled(call: string, x: number, y: number, tick: number): void;
      debugSupport(): { flights: number; heli: boolean; jet: boolean; warm: boolean; rings: number; lights: number };
      emitterLibrary: { byName(id: string): unknown };
      smokeClockMs: number;
      photographDustCoverage?(opts?: { fire?: boolean; threshold?: number }): { width: number; height: number; over: number; any: number } | null;
    };
    step(n: number): number;
    units(side?: number): { id: number; type: string; x: number; y: number }[];
  };
}

async function main(): Promise<void> {
  const { chromium } = await import('playwright');
  const { ensureDevServer, stopDevServer, readUnmaskedRenderer } = await import('../golden-diff/browser');

  if (arg('port', '') === '5177' || arg('port', '') === '5173') throw new Error('refusing a port a human dev server uses');
  const port = await claimPort('dust-coverage', 'DUST_COVERAGE_PORT', PORT);
  // `--stage-tick=<n>` stages on another tick (another crater): how a reading's mode is forced on demand. The caps are read at `STAGE_TICK`.
  const stageTick = Number(arg('stage-tick', String(STAGE_TICK)));
  if (!Number.isInteger(stageTick) || stageTick < 0) throw new Error(`--stage-tick must be a tick count, got ${arg('stage-tick', '')}`);
  const out = path.resolve(REPO_ROOT, arg('out', path.join('.superpowers', 'art-captures', 'dust')));
  fs.mkdirSync(out, { recursive: true });

  const server = await ensureDevServer(port, REPO_ROOT, 'dust-coverage');
  const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(resolveGpuBackend(process.argv, process.platform)) });
  const readings: Reading[] = [];
  const notes: string[] = [];
  let exit = 0;
  try {
    const gl = await readUnmaskedRenderer(browser);
    notes.push(`gpu: ${gl}`);
    console.log(`gpu: ${gl}`);
    const page = await browser.newPage({ viewport: { ...CAP_VIEWPORT }, deviceScaleFactor: 1 });
    await page.addInitScript(musicOffInitScript());
    page.setDefaultTimeout(STEP_TIMEOUT_MS);
    page.on('pageerror', (err) => console.log('  page error:', err.message));
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('  console error:', m.text());
    });
    await page.goto(`http://localhost:${port}/?sandbox=${MAP}&renderer=three`, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined');
    // GH-2385: freeze INSIDE the poll, on the first frame that has the aircraft meshes or has reached the stage tick, whichever is first, so
    // the loop cannot run past the stage tick while the meshes load; the two native frames after it let an already-queued app frame finish.
    // A string, not a function: tsx would wrap the inner named function in a `__name` helper the page does not have.
    const frozeAt = (await page.evaluate(`new Promise((resolve, reject) => {
      const raf = window.requestAnimationFrame.bind(window);
      const t0 = performance.now();
      function poll() {
        const L = window.__lions;
        const d = L.renderer.debugSupport();
        if ((d.heli && d.jet) || L.sim.tickCount >= ${stageTick}) {
          window.requestAnimationFrame = function () { return 0; };
          window.__lionsCaptureFrozen = true;
          raf(function () { raf(function () { resolve(L.sim.tickCount); }); });
        } else if (performance.now() - t0 > ${MESH_WAIT_MS}) reject(new Error('the support aircraft meshes never loaded'));
        else raf(poll);
      }
      raf(poll);
    })`)) as number;
    const stageRefusal = stageTickRefusal(frozeAt, stageTick);
    if (stageRefusal !== null) {
      // An instrument failure (exit 2), returned through the `finally` so the browser and the dev server are taken down.
      console.error(`REFUSED: ${stageRefusal}`);
      process.exitCode = 2;
      return;
    }
    // Frozen before the meshes landed: repaint (no time passes) until they have.
    await page.waitForFunction(
      () => {
        const r = (window as unknown as LionsWindow).__lions.renderer;
        r.frame(1, 0);
        const d = r.debugSupport();
        return d.heli && d.jet;
      },
      undefined,
      { timeout: MESH_WAIT_MS, polling: 100 }
    );
    const simHash = await page.evaluate((stage) => {
      const L = (window as unknown as LionsWindow).__lions;
      while (L.sim.tickCount < stage) L.step(1);
      return L.sim.hash();
    }, stageTick);

    const aim = (await page.evaluate(`(() => {
      const L = window.__lions;
      const own = L.units(0);
      const cx = own.reduce((s, u) => s + u.x, 0) / Math.max(1, own.length);
      const cy = own.reduce((s, u) => s + u.y, 0) / Math.max(1, own.length);
      const w = L.sim.width, h = L.sim.height, blocked = L.sim.blocked;
      function clear(x, y) {
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const tx = x + dx, ty = y + dy;
          if (tx < 0 || ty < 0 || tx >= w || ty >= h || blocked[ty * w + tx] !== 0) return false;
        }
        return L.renderer.isVisible(x + 0.5, y + 0.5);
      }
      for (let r = 5; r <= 9; r++) for (let a = 0; a < 32; a++) {
        const x = Math.round(cx + r * Math.cos((a / 32) * 2 * Math.PI));
        const y = Math.round(cy + r * Math.sin((a / 32) * 2 * Math.PI));
        if (clear(x, y)) return { x: x + 0.5, y: y + 0.5, caller: own.length > 0 ? own[0].id : -1 };
      }
      return null;
    })()`)) as { x: number; y: number; caller: number } | null;
    if (aim === null || aim.caller < 0) throw new Error('no open, seen ground 5-9 tiles from the force');
    notes.push(`aim (${aim.x}, ${aim.y}); caller ${aim.caller}`);
    // Zoom 1, centred on the aim point: the zoom the caps are stated at.
    await page.evaluate(([x, y]) => {
      const r = (window as unknown as LionsWindow).__lions.renderer;
      r.camera.x = x;
      r.camera.y = y;
      r.camera.zoom = 1;
      r.frame(1, 0);
    }, [aim.x, aim.y] as const);

    const supported = await page.evaluate(() => typeof (window as unknown as LionsWindow).__lions.renderer.photographDustCoverage === 'function');
    if (!supported) throw new Error('this renderer has no photographDustCoverage');

    const photograph = async (fire: boolean): Promise<{ width: number; height: number; over: number; any: number } | null> =>
      page.evaluate((f) => (window as unknown as LionsWindow).__lions.renderer.photographDustCoverage?.({ fire: f }) ?? null, fire);

    // --- self-check 1: the clean scene reads no dust ---
    const clean = await photograph(true);
    if (clean === null) {
      console.error('photographDustCoverage answered null: a node boot, or the readback failed. This gate reads the legacy WebGL renderer only.');
      process.exit(2);
    }
    console.log(`clean scene: ${clean.over} px over 0.3, ${clean.any} px with any dust (of ${clean.width * clean.height})`);

    const call = async (kind: Subject): Promise<number> =>
      (await page.evaluate(`(() => {
        const L = window.__lions;
        const cmd = { kind: 'callStrike', caller: ${aim.caller}, x: ${Math.round(aim.x * 65536)}, y: ${Math.round(aim.y * 65536)} };
        if (${JSON.stringify(kind)} === 'mortar_barrage') cmd.profile = 1;
        L.sim.queueCommand(cmd);
        L.renderer.supportCalled(${JSON.stringify(kind)}, ${aim.x}, ${aim.y}, L.sim.tickCount + 1);
        return L.sim.tickCount;
      })()`)) as number;
    const stepTo = async (tick: number): Promise<void> => {
      await page.evaluate((t) => {
        const L = (window as unknown as LionsWindow).__lions;
        while (L.sim.tickCount < t) L.step(1);
      }, tick);
    };
    const stepUntilRings = async (max: number): Promise<boolean> => {
      for (let i = 0; i < max; i++) {
        const ok = await page.evaluate(() => {
          const L = (window as unknown as LionsWindow).__lions;
          L.step(1);
          return L.renderer.debugSupport().rings > 0;
        });
        if (ok) return true;
      }
      return false;
    };
    const clock = async (): Promise<number> => page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.smokeClockMs);
    /**
     * Ages the frame clock to AT LEAST `target` ms past `base` with no sim tick, and returns the age it reached. It reads the clock after
     * every frame rather than counting frames: a strike's 60 ms hit-stop swallows the first frames' time without moving `smokeClockMs`, so
     * a computed count lands one or two frames short (the first run read 976 ms against a 1000 ms rung).
     */
    const ageTo = async (base: number, target: number): Promise<number> => {
      const age = (await page.evaluate(
        ([b, t, dt, cap]) => {
          const r = (window as unknown as LionsWindow).__lions.renderer;
          for (let i = 0; i < cap && r.smokeClockMs - b < t; i++) r.frame(1, dt);
          return r.smokeClockMs - b;
        },
        [base, target, FRAME_MS, MAX_AGE_FRAMES] as const
      )) as number;
      return Math.round(age * 100) / 100;
    };
    const ladder = async (subject: Subject, base: number, into: Reading[]): Promise<void> => {
      for (const ageMs of AGES_MS) {
        const actual = await ageTo(base, ageMs);
        const refusal = ageRefusal(ageMs, actual);
        if (refusal !== null) {
          console.log(`  ${subject} ${ageMs} ms: REFUSED, ${refusal}`);
          notes.push(`${subject} ${ageMs} ms refused: ${refusal}`);
          continue;
        }
        for (const fire of [false, true]) {
          const c = await photograph(fire);
          if (c === null) throw new Error(`${subject} ${ageMs} ms: the photograph answered null`);
          const pct = pctOf(c.over, c.width, c.height);
          const r: Reading = { subject, ageMs, actualAgeMs: actual, fire, over: c.over, any: c.any, pct, width: c.width, height: c.height, verdict: fire ? capVerdict(subject, ageMs, pct) : 'no cap' };
          // The caps are stated for the whole effect, fireball included: only the with-fire reading is judged.
          into.push(r);
          console.log(readingLine(r));
        }
      }
    };

    // --- the barrage (a reading, no cap) ---
    const b0 = await call('mortar_barrage');
    await page.waitForFunction(() => (window as unknown as LionsWindow).__lions.renderer.debugSupport().warm, undefined, { timeout: MESH_WAIT_MS });
    const clock0 = await clock();
    await stepTo(b0 + 120);
    // The frame clock each `__lions.step` advances is the last LIVE frame's time, latched at the freeze (wall clock): printed, because it
    // moves every reading a few pixels within one mode (GH-2385: 12.1 ms read the barrage at 2,773 px, 18.0 ms at 2,790).
    const stepDtMs = Math.round((100 * ((await clock()) - clock0)) / 120) / 100;
    const conditions = `conditions: ${gl}; ${CAP_VIEWPORT.width}x${CAP_VIEWPORT.height} DPR 1; froze at tick ${frozeAt}, staged at tick ${stageTick}${stageTick === STAGE_TICK ? '' : ` (NOT the caps' ${STAGE_TICK})`}; sim hash ${simHash}; step dt ${stepDtMs} ms`;
    console.log(conditions);
    notes.push(conditions);
    if (!(await stepUntilRings(200))) throw new Error('barrage: no round detonated');
    await ladder('mortar_barrage', await clock(), readings);
    // Let the barrage and its dust finish before the strike.
    await stepTo(b0 + 120 + 5 * 36 + 400);

    // --- the air strike (the cap) ---
    const s0 = await call('air_strike');
    await stepTo(s0 + 56);
    if (!(await stepUntilRings(200))) throw new Error('air strike: the detonation never threw its shock ring');
    await ladder('air_strike', await clock(), readings);

    // --- self-check 2: a strike that spawns no dust ---
    // Not just `air_strike_impact` unregistered: `spawnSupportImpact` stamps the crater BEFORE it asks for the emitter, and the crater
    // throws the class's ejecta jets and base surge into the same flipbook (GH-1918), so an unregistered emitter alone still reads ~6%.
    // Every flipbook spawn is stubbed instead, so the strike is a real call that draws no dust of any kind.
    await stepTo(s0 + 600);
    await page.evaluate(`(() => {
      const fb = window.__lions.renderer.flipbook;
      fb.spawn = function () { return 0; };
      fb.spawnRecipe = function () { return 0; };
    })()`);
    const f0 = await call('air_strike');
    await stepTo(f0 + 56);
    await stepUntilRings(60);
    const fbase = await clock();
    await ageTo(fbase, 1000);
    const fal = await photograph(true);
    const falPct = fal === null ? null : pctOf(fal.over, fal.width, fal.height);
    console.log(`falsified strike (every flipbook spawn stubbed) at 1 s: ${falPct === null ? 'null' : `${fal?.over} px = ${falPct}%`}`);

    const failures = selfCheckFailures({ over: clean.over, any: clean.any }, falPct === null ? null : { pct: falPct });
    for (const f of failures) console.error(`SELF-CHECK FAILED: ${f}`);
    if (failures.length > 0) exit = 1;
    else console.log('self-check: the clean scene reads 0 and the stubbed strike reads under its ceiling (the gate can fail)');

    const over = readings.filter((r) => r.fire && r.verdict === 'OVER');
    console.log(over.length === 0 ? 'caps: every capped reading is under (report only)' : `caps: ${over.length} capped reading(s) OVER (report only; exit stays 0)`);
    fs.writeFileSync(path.join(out, 'dust-coverage.json'), JSON.stringify({ notes, caps: CAPS, readings, failures }, null, 2) + '\n');
    await page.close();
  } finally {
    await browser.close();
    stopDevServer(server, 'dust-coverage');
  }
  process.exit(exit);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  // `process.exit()` takes `process.exitCode`: a refusal returns through the `finally` with exit code 2 and must not wait on a lingering handle.
  main().then(() => process.exit(), (err: unknown) => {
    console.error(err);
    process.exit(2);
  });
}
