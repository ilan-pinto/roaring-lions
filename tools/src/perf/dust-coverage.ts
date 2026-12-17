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
 * Legacy WebGL only (`photographDustCoverage` answers null on a node boot, and the run says so and exits 2).
 *
 * The 155 round (GH-2327) is staged the way the app lands one, not hand-built: a side-0 `spg_long_range` is spawned and a side-1 bait stands
 * in its sight, the sim fires for real (`sim.tick()` + `renderer.snapshot()` + `renderer.onEvents()`, `main.ts`'s own `runTick`), the
 * renderer's `onFire` files the round with its `Munition` in `renderer.shells`, and the frame clock flies it until
 * `updateFx`'s `shellHasLanded` drops it, which is the frame `spawnShellImpactFx` -> `spawnShellLandingAt` -> `spawnClassBlast` runs on
 * (the same drive as `blast-captures.ts`'s `triggerImpact`, C4). The bait is taken off the field once the round is up, so it lands on empty ground. The camera
 * then centres on the tile the round really landed on (`onFire` takes the target's drawn position at fire time, so it lands on its aim; the landing is read off the shell anyway), at zoom 1. Its second self-check: with every
 * flipbook spawn stubbed, a second round must read under `FALSIFIED_CEILING_PCT` at 1 s.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { musicOffInitScript } from '../ui-review/music-off';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';
import { claimPort } from '../ui-review/port';
import { isMain } from '../../is-main.mjs';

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

/** Ticks the second 155 staging waits (nothing hostile on the field) so the first round has landed: its flight is ~6 s, 117 ticks up to launch plus the arc; 400 covers it and part of the reload. */
export const SETTLE_TICKS_155 = 400;

/**
 * The class-blast proof: landing a 155 must have added a `<cls>:<splash>` recipe to the renderer's `classRecipes` (`spawnClassBlast`, only
 * reached for `drawsClassBlast`, with `flipbook.ready`). Without it the round landed through the fallback look and a plausible "under" would be
 * meaningless. Returns the refusal, or null.
 */
export function classBlastRefusal(before: readonly string[], after: readonly string[], cls: string): string | null {
  const fresh = after.filter((k) => k.startsWith(`${cls}:`) && !before.includes(k));
  if (fresh.length > 0) return null;
  return `the ${cls} class blast never ran for the staged round (recipes seen: [${after.join(', ')}]): it landed through the fallback, so the reading is not the 155's`;
}

export type Subject = 'air_strike' | 'mortar_barrage' | 'howitzer_155';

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
 * keeps its GH-1197 cap: a 155 round at most 3% at 1 s (GH-2327 stages it).
 */
export const CAPS: Readonly<Record<Subject, readonly Cap[]>> = {
  air_strike: [
    { ageMs: 1000, maxPct: 8 },
    { ageMs: 2000, maxPct: 8 },
    { ageMs: 4000, maxPct: 3.4 },
  ],
  mortar_barrage: [],
  howitzer_155: [{ ageMs: 1000, maxPct: 3 }],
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
export function selfCheckFailures(
  clean: { over: number; any: number } | null,
  falsified: { pct: number } | null,
  falsified155: { pct: number } | null,
  clean155: { over: number } | null
): string[] {
  const out: string[] = [];
  if (clean === null) out.push('the clean scene was never photographed');
  else if (clean.any !== 0) out.push(`the clean scene reads ${clean.any} px of dust before any call: the target is not clear, so no reading below can be trusted`);
  if (falsified === null) out.push('the falsified strike was never photographed: the gate was not shown to fail');
  else if (falsified.pct >= FALSIFIED_CEILING_PCT) {
    out.push(`with every flipbook spawn stubbed a strike still reads ${falsified.pct}% at 1 s (ceiling ${FALSIFIED_CEILING_PCT}%): the gate could not have seen the dust`);
  }
  if (falsified155 === null) out.push('the falsified 155 round was never photographed: the 155 reading was not shown able to fail');
  else if (falsified155.pct >= FALSIFIED_CEILING_PCT) {
    out.push(`with every flipbook spawn stubbed a 155 round still reads ${falsified155.pct}% at 1 s (ceiling ${FALSIFIED_CEILING_PCT}%): the gate could not have seen the dust`);
  }
  // The 155's own clean reading, taken just before it fires. `over`, not `any`: the reading counts pixels over alpha 0.3, so a leftover
  // that adds to that count is what biases it; a haze below 0.3 never enters the number (the first, whole-scene clean check keeps `any`).
  if (clean155 === null) out.push('the scene was not photographed clean just before the 155 fired: leftover dust could not be ruled out');
  else if (clean155.over !== 0) out.push(`the scene reads ${clean155.over} px over 0.3 just before the 155 fires: earlier dust is still up, so the 155 reading would count it`);
  return out;
}

/**
 * Folds a 155 staging failure (an instrument failure) into the failures and decides the exit code: 2 for an instrument failure, else 1 for
 * any failed self-check, else 0. A refusal is never lost: it is listed beside the self-check failures it caused.
 */
export function foldInstrumentFailure(failures: readonly string[], instrument: string | null): { failures: string[]; exit: 0 | 1 | 2 } {
  const all = instrument === null ? [...failures] : [...failures, instrument];
  return { failures: all, exit: instrument !== null ? 2 : all.length > 0 ? 1 : 0 };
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
    sim: {
      tickCount: number;
      width: number;
      height: number;
      blocked: Uint8Array;
      queueCommand(cmd: unknown): void;
      unitTypes: { id: string }[];
      spawn(typeIdx: number, side: number, x: number, y: number): number;
      tick(): unknown[];
      removeFromPlay(id: number): void;
      entityCount: number;
      state: { alive: Int8Array | Uint8Array };
      hash(): number;
    };
    renderer: {
      frame(alpha: number, dtMs: number): void;
      camera: { x: number; y: number; zoom: number };
      isVisible(x: number, y: number): boolean;
      supportCalled(call: string, x: number, y: number, tick: number): void;
      debugSupport(): { flights: number; heli: boolean; jet: boolean; warm: boolean; rings: number; lights: number };
      emitterLibrary: { byName(id: string): unknown };
      snapshot(): void;
      onEvents(events: unknown[]): void;
      shells: { tx: number; ty: number; kind: string }[];
      vehicleMeshEntities: Map<number, unknown>;
      classRecipes: Map<string, unknown>;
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
  let exit: 0 | 1 | 2;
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
    const stubFlipbook = async (): Promise<void> => {
      await page.evaluate(`(() => {
        const fb = window.__lions.renderer.flipbook;
        if (!window.__fbOrig) window.__fbOrig = { spawn: fb.spawn, spawnRecipe: fb.spawnRecipe };
        fb.spawn = function () { return 0; };
        fb.spawnRecipe = function () { return 0; };
      })()`);
    };
    const unstubFlipbook = async (): Promise<void> => {
      await page.evaluate(`(() => {
        const fb = window.__lions.renderer.flipbook;
        fb.spawn = window.__fbOrig.spawn;
        fb.spawnRecipe = window.__fbOrig.spawnRecipe;
        delete window.__fbOrig;
      })()`);
    };
    await stepTo(s0 + 600);
    await stubFlipbook();
    const f0 = await call('air_strike');
    await stepTo(f0 + 56);
    await stepUntilRings(60);
    const fbase = await clock();
    await ageTo(fbase, 1000);
    const fal = await photograph(true);
    const falPct = fal === null ? null : pctOf(fal.over, fal.width, fal.height);
    console.log(`falsified strike (every flipbook spawn stubbed) at 1 s: ${falPct === null ? 'null' : `${fal?.over} px = ${falPct}%`}`);
    await unstubFlipbook();

    let clean155: { over: number; any: number } | null = null;
    let fal155Pct: number | null = null;
    let instrumentFailure: string | null = null;
    // A 155 staging failure (the warm-up, the staging, the class-blast proof) must not discard what the barrage, the strike and the
    // self-checks already read: it is folded into the failures and notes, exit 2, and the JSON is still written.
    try {
      // --- the 155 round (GH-2327), landed the way the app lands one ---
      // The field is emptied (every body, both sides) so nothing else fires into the frame; one `spg_long_range` and a bait stay.
      // The 155's tube is off the sandbox roster, so it has no mesh template until the app's own 1 Hz roster check (inside `step`) sees one
      // alive: one body is put on the field in the map's corner for 20 ticks and taken off, AFTER the existing subjects are read, so
      // their world is exactly the one they were read in before GH-2327 (the shared flipbook stream and the tick count are untouched
      // until then). `step` works after the freeze, as `stepTo` uses it.
      await page.evaluate(() => {
        const L = (window as unknown as LionsWindow).__lions;
        const wi = L.sim.unitTypes.findIndex((t) => t.id === 'spg_long_range');
        if (wi < 0) throw new Error('no spg_long_range in this build');
        const warm = L.sim.spawn(wi, 0, 65536, 65536);
        L.step(20);
        if (L.sim.state.alive[warm] === 1) L.sim.removeFromPlay(warm);
      });
      await page.waitForFunction(
        () => {
          const r = (window as unknown as LionsWindow).__lions.renderer as unknown as {
            vehicleMeshTemplates: Map<string, unknown>;
            coldUnitTypes: Set<string>;
            warmUnitMesh(id: string): void;
          };
          r.warmUnitMesh('spg_long_range');
          return r.vehicleMeshTemplates.has('spg_long_range') && !r.coldUnitTypes.has('spg_long_range');
        },
        undefined,
        { timeout: MESH_WAIT_MS, polling: 250 }
      );
      const classRecipeKeys = async (): Promise<string[]> =>
        (await page.evaluate(() => [...(window as unknown as LionsWindow).__lions.renderer.classRecipes.keys()])) as string[];
      let tube = -1;
      const stage155 = async (settleTicks: number): Promise<{ base: number; tx: number; ty: number }> => {
        if (tube < 0) {
          const placed = (await page.evaluate(`(() => {
            const L = window.__lions;
            const w = L.sim.width, blocked = L.sim.blocked;
            const ax = ${aim.x}, ay = ${aim.y};
            let at = null;
            // 6.5 tiles off the aim (outside the 6-tile minimum, inside the 7-tile sight), on open ground with an open line to it.
            for (let a = 0; a < 32 && at === null; a++) {
              const ang = (a / 32) * 2 * Math.PI;
              const tx = ax + 6.5 * Math.cos(ang), ty = ay + 6.5 * Math.sin(ang);
              let ok = true;
              for (let k = 0; k <= 13; k++) {
                const x = Math.floor(tx + (ax - tx) * (k / 13)), y = Math.floor(ty + (ay - ty) * (k / 13));
                if (x < 0 || y < 0 || x >= w || y >= L.sim.height || blocked[y * w + x] !== 0) { ok = false; break; }
              }
              if (ok) at = { x: tx, y: ty };
            }
            if (at === null) return null;
            for (let e = 0; e < L.sim.entityCount; e++) if (L.sim.state.alive[e] === 1) L.sim.removeFromPlay(e);
            const idx = L.sim.unitTypes.findIndex((t) => t.id === 'spg_long_range');
            if (idx < 0) throw new Error('no spg_long_range in this build');
            return { id: L.sim.spawn(idx, 0, Math.round(at.x * 65536), Math.round(at.y * 65536)), x: at.x, y: at.y };
          })()`)) as { id: number; x: number; y: number } | null;
          if (placed === null) throw new Error('155: no open line 6.5 tiles from the aim for the tube');
          tube = placed.id;
          notes.push(`155 tube ${tube} at (${placed.x.toFixed(2)}, ${placed.y.toFixed(2)}), 6.5 tiles from the aim`);
          const deadline = Date.now() + MESH_WAIT_MS;
          for (;;) {
            const ready = await page.evaluate((id) => {
              const r = (window as unknown as LionsWindow).__lions.renderer;
              r.snapshot();
              r.frame(1, 0);
              return r.vehicleMeshEntities.has(id);
            }, tube);
            if (ready) break;
            if (Date.now() > deadline) throw new Error('155: the tube never got a mesh');
            await page.waitForTimeout(400);
          }
        }
        // A second round must not find the first one still in the air: the old round's landing (280 damage, 2.4 splash) would kill the new
        // bait. Tick (nothing of side 1 is on the field) past it, and through the reload, before the bait goes in.
        if (settleTicks > 0) {
          await page.evaluate((n) => {
            const L = (window as unknown as LionsWindow).__lions;
            for (let i = 0; i < n; i++) {
              const events = L.sim.tick();
              L.renderer.snapshot();
              L.renderer.onEvents(events);
              L.renderer.frame(1, 50);
            }
          }, settleTicks);
        }
        // The bait goes in sight; the sim fires for real, by hand, as `main.ts`'s runTick does; the bait leaves once the round is up.
        const up = (await page.evaluate(
          ([bx, by, cap, tickMs]) => {
            const L = (window as unknown as LionsWindow).__lions;
            const idx = L.sim.unitTypes.findIndex((t) => t.id === 'digger_crew');
            if (idx < 0) throw new Error('no digger_crew in this build');
            const bait = L.sim.spawn(idx, 1, Math.round(bx * 65536), Math.round(by * 65536));
            let ticks = 0;
            while (L.renderer.shells.length === 0 && ticks < cap) {
              const events = L.sim.tick();
              L.renderer.snapshot();
              L.renderer.onEvents(events);
              L.renderer.frame(1, tickMs);
              ticks++;
            }
            L.sim.removeFromPlay(bait);
            const s = L.renderer.shells[0];
            return s === undefined ? null : { tx: s.tx, ty: s.ty, kind: s.kind, ticks };
          },
          [aim.x, aim.y, 1200, 50] as const
        )) as { tx: number; ty: number; kind: string; ticks: number } | null;
        if (up === null) throw new Error('155: no round left the tube in 1200 ticks');
        console.log(`  howitzer_155: a ${up.kind} is up after ${up.ticks} ticks, impacting [${up.tx.toFixed(2)}, ${up.ty.toFixed(2)}]`);
        const landed = (await page.evaluate(
          ([step, cap]) => {
            const r = (window as unknown as LionsWindow).__lions.renderer;
            let frames = 0;
            while (r.shells.length > 0 && frames < cap) {
              r.frame(1, step);
              frames++;
            }
            return { frames, stillUp: r.shells.length, fx: r.smokeClockMs };
          },
          [FRAME_MS, 900] as const
        )) as { frames: number; stillUp: number; fx: number };
        if (landed.stillUp > 0) throw new Error('155: the round was still in the air after 900 frames');
        notes.push(`155 round aimed at (${aim.x}, ${aim.y}), landed at (${up.tx.toFixed(2)}, ${up.ty.toFixed(2)}) (aim ${up.tx === aim.x && up.ty === aim.y ? 'hit' : 'missed'}) after ${landed.frames} frames`);
        // Zoom 1, centred on the landing tile.
        await page.evaluate(([x, y]) => {
          const r = (window as unknown as LionsWindow).__lions.renderer;
          r.camera.x = x;
          r.camera.y = y;
          r.camera.zoom = 1;
        }, [up.tx, up.ty] as const);
        return { base: landed.fx, tx: up.tx, ty: up.ty };
      };
      const heavyBefore = await classRecipeKeys();
      // A second clean reading, just before the real round: the 155 lands ~40 s of sim after the air strike, and a leftover would be counted.
      clean155 = await photograph(true);
      const real155 = await stage155(0);
      const heavyAfter = await classRecipeKeys();
      const blastRefusal = classBlastRefusal(heavyBefore, heavyAfter, 'heavy_artillery');
      if (blastRefusal !== null) throw new Error(blastRefusal);
      console.log(`  howitzer_155: class blast ran (recipes ${heavyAfter.filter((k) => !heavyBefore.includes(k)).join(', ')})`);
      await ladder('howitzer_155', real155.base, readings);

      // --- self-check 3: a 155 round that spawns no dust ---
      await stubFlipbook();
      const fal155Stage = await stage155(SETTLE_TICKS_155);
      await ageTo(fal155Stage.base, 1000);
      const fal155 = await photograph(true);
      fal155Pct = fal155 === null ? null : pctOf(fal155.over, fal155.width, fal155.height);
      console.log(`falsified 155 (every flipbook spawn stubbed) at 1 s: ${fal155Pct === null ? 'null' : `${fal155?.over} px = ${fal155Pct}%`}`);
      await unstubFlipbook();
    } catch (err) {
      instrumentFailure = `155 staging failed: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`INSTRUMENT FAILURE: ${instrumentFailure}`);
      notes.push(instrumentFailure);
    }

    const failures = selfCheckFailures({ over: clean.over, any: clean.any }, falPct === null ? null : { pct: falPct }, fal155Pct === null ? null : { pct: fal155Pct }, clean155 === null ? null : { over: clean155.over });
    const outcome = foldInstrumentFailure(failures, instrumentFailure);
    for (const f of outcome.failures) console.error(`SELF-CHECK FAILED: ${f}`);
    exit = outcome.exit;
    if (outcome.exit === 0) console.log('self-check: the clean scene reads 0 and the stubbed strike and the stubbed 155 read under their ceiling (the gate can fail)');

    const over = readings.filter((r) => r.fire && r.verdict === 'OVER');
    console.log(over.length === 0 ? 'caps: every capped reading is under (report only)' : `caps: ${over.length} capped reading(s) OVER (report only; exit stays 0)`);
    fs.writeFileSync(path.join(out, 'dust-coverage.json'), JSON.stringify({ notes, caps: CAPS, readings, failures: outcome.failures, exit }, null, 2) + '\n');
    await page.close();
  } finally {
    await browser.close();
    stopDevServer(server, 'dust-coverage');
  }
  process.exit(exit);
}

if (isMain(import.meta.url, process.argv[1])) {
  // `process.exit()` takes `process.exitCode`: a refusal returns through the `finally` with exit code 2 and must not wait on a lingering handle.
  main().then(() => process.exit(), (err: unknown) => {
    console.error(err);
    process.exit(2);
  });
}
