/**
 * The capture conditions a look-dev instrument can be asked for from the command line, shared by the five
 * hero-moment instruments (`blast-captures.ts`, `aa-tracer-capture.ts`, `wreck-captures.ts`,
 * `vehicle-damage-captures.ts`, `dusk-read-captures.ts`; `docs/art/hero-moments.md`, "Capture requests").
 *
 *   --quality=high|medium|low   the render preset, seeded through `musicOffInitScript`'s `video` override
 *                               (the one legal way to set it: `lions.settings` is never written by hand)
 *   --dpr=<n>                   the page's deviceScaleFactor (a screenshot is n x the CSS pixels)
 *   --viewport=<w>x<h>          the photographing viewport, in CSS pixels
 *
 * ABSENT MEANS TODAY. Each instrument passes its own current viewport as the default, the DPR defaults to 1, and
 * an absent `--quality` seeds NOTHING (`videoSeed` returns `{}`, so the seed is exactly `musicOffInitScript(audio)`), so every
 * existing caller and CI step gets the byte-identical page it had before this file existed. An explicit
 * `--quality=high` is NOT the same as absent: it writes `video.quality` into the seed, which is why the
 * difference is kept rather than defaulted away.
 */
import { QUALITIES, type Quality, type Settings } from '../../../packages/app/src/settings';

export interface CaptureConditions {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly dpr: number;
  /** null when `--quality` was not given: the page boots on the app's own default and nothing is seeded. */
  readonly quality: Quality | null;
}

function valueOf(argv: readonly string[], name: string): string | undefined {
  const hit = argv.filter((a) => a.startsWith(`--${name}=`)).at(-1);
  return hit === undefined ? undefined : hit.slice(name.length + 3);
}

/** Parses the three options. Throws on a malformed value, never guesses. */
export function parseCaptureConditions(
  argv: readonly string[],
  defaults: { readonly viewport: { readonly width: number; readonly height: number } }
): CaptureConditions {
  for (const bare of ['--quality', '--dpr', '--viewport']) {
    if (argv.includes(bare)) throw new Error(`${bare} needs a value (${bare}=...)`);
  }
  const q = valueOf(argv, 'quality');
  let quality: Quality | null = null;
  if (q !== undefined) {
    if (!(QUALITIES as readonly string[]).includes(q)) throw new Error(`--quality=${q}: one of ${QUALITIES.join(', ')}`);
    quality = q as Quality;
  }
  const d = valueOf(argv, 'dpr');
  let dpr = 1;
  if (d !== undefined) {
    dpr = Number(d);
    if (!Number.isFinite(dpr) || dpr <= 0 || dpr > 4) throw new Error(`--dpr=${d}: a number in (0, 4]`);
  }
  const v = valueOf(argv, 'viewport');
  let viewport = { width: defaults.viewport.width, height: defaults.viewport.height };
  if (v !== undefined) {
    const m = /^(\d{2,5})x(\d{2,5})$/.exec(v);
    if (m === null) throw new Error(`--viewport=${v}: write <width>x<height>, e.g. 1440x900`);
    viewport = { width: Number(m[1]), height: Number(m[2]) };
  }
  return { viewport, dpr, quality };
}

/**
 * The `video` override a capture page's seed carries: `{}` when no preset was asked for, so
 * `musicOffInitScript(audio, videoSeed(c))` is then byte-identical to `musicOffInitScript(audio)`.
 * Each instrument calls `musicOffInitScript(` itself, at the page it creates: `music-off.test.ts`
 * reads that call off the source within a few lines of every `newPage`/`newContext`, and a wrapper
 * hiding it would blind that guard.
 */
export function videoSeed(c: CaptureConditions): Partial<Settings['video']> {
  return c.quality === null ? {} : { quality: c.quality };
}

/** One line for a sheet or a manifest: what the page was, stated rather than implied. */
export function conditionsLine(c: CaptureConditions): string {
  return `${c.viewport.width}x${c.viewport.height} CSS px at DPR ${c.dpr}, quality ${c.quality ?? 'app default (not seeded)'}`;
}

/** `--burst=` parsed: absent is null (today's per-tick sheet); otherwise ascending, distinct, non-negative ms. */
export function parseBurst(raw: string): number[] | null {
  if (raw === '') return null;
  const ms = raw.split(',').map((x) => Number(x.trim()));
  if (ms.some((m) => !Number.isFinite(m) || m < 0)) throw new Error(`--burst=${raw}: a comma list of offsets in ms`);
  for (let i = 1; i < ms.length; i++) if (ms[i] <= ms[i - 1]) throw new Error(`--burst=${raw}: offsets must ascend`);
  return ms;
}

/**
 * The absolute sim tick a hero capture stages its subjects at (C1-C4: `blast-captures.ts`'s hero subjects and
 * `aa-tracer-capture.ts --burst`).
 *
 * WHY A PIN. Before the freeze the page runs its own frame loop, which ticks the sim on WALL time: the settle and the
 * mesh warm-up end at whatever tick the machine reached. A subject staged there is staged at a different tick each
 * run, and everything on the sim clock moves with it: the rain (`presentationSimMs`), foliage sway, a gun's reload,
 * a shooter's first acquisition. Measured on the C1-C4 "before" set (2026-11-26, M5 Pro): the same C4 frame at tick
 * 130 and 129, `jebel_matar`'s rain 3-12% of pixels apart at every rung, the C2 dawn DShK's first fire on tick 78 and
 * 79. The sim is deterministic per tick, so hand-ticking (`sim.tick()` + `snapshot()` + `onEvents()`, `main.ts`'s
 * `runTick` minus its audio and mission calls, with no frame presented) from wherever the loop stopped to THIS tick
 * puts every run's world in the same state, which the returned `hash()` witnesses.
 *
 * 400 ticks is 20 s of sim time. Measured freeze ticks (2026-11-26, M5 Pro, Metal): `blast-captures.ts` freezes at
 * tick 4-5 (its settle runs at 320x200 and steadies within ~100 ms), and the tracer stages before its first `fire`,
 * which the C2 "before" set read at ticks 78-118. A page already past the pin is REFUSED, never staged late: rerun it.
 * Not higher, because the pin is paid in hand ticks of the WHOLE sandbox with a snapshot each, ~110 ms a tick in the
 * page: a first cut at 2400 cost ~4.5 minutes per subject before a single frame.
 */
export const HERO_PIN_TICK = 400;

/** What `pinTickScript` returns. `ok` false: the sim was already past `tick` and nothing was ticked. */
export interface PinResult {
  readonly ok: boolean;
  /** `sim.tickCount` afterwards (or the tick it was already at, when refused). */
  readonly tick: number;
  /** `sim.hash()` at that tick, as an unsigned 32-bit number: the same tick and hash in two runs is the same world. */
  readonly hash: number;
  /** How many ticks were driven by hand to reach it. */
  readonly ticked: number;
  /** The renderer's accumulated effects clock (`smokeClockMs`) at the pin. Recorded, not pinned: it is the sum of
   *  every frame the page presented before the freeze, on wall time, and smoke and dust animate off its ABSOLUTE
   *  value (`smoke-mesh.ts`, GH-144), so it is the named residual between two runs at the same tick and hash. */
  readonly fxClockMs: number;
}

/**
 * A page script (a string, for `page.evaluate`) that hand-ticks the frozen page's sim up to exactly `target` and
 * reads the state hash there. Presents one zero-time frame at the end, which ages nothing. A string rather than a
 * function because a tsx-compiled named helper does not exist in the page (`spawnSubjects`' note).
 */
export function pinTickScript(target: number): string {
  if (!Number.isInteger(target) || target < 0) throw new Error(`pinTickScript: a non-negative integer tick, got ${target}`);
  return `(() => {
  const L = window.__lions;
  const target = ${target};
  if (L.sim.tickCount > target) return { ok: false, tick: L.sim.tickCount, hash: L.sim.hash() >>> 0, ticked: 0, fxClockMs: L.renderer.smokeClockMs };
  let ticked = 0;
  while (L.sim.tickCount < target) {
    const events = L.sim.tick();
    L.renderer.snapshot();
    L.renderer.onEvents(events);
    ticked++;
  }
  L.renderer.frame(1, 0);
  return { ok: true, tick: L.sim.tickCount, hash: L.sim.hash() >>> 0, ticked, fxClockMs: L.renderer.smokeClockMs };
})()`;
}

/** One line for the log and the sheet. */
export function pinLine(r: PinResult, target: number): string {
  return r.ok
    ? `pinned at sim tick ${r.tick} (${r.ticked} hand tick(s) from the freeze), state hash ${r.hash.toString(16).padStart(8, '0')}, ` +
      `FX clock ${r.fxClockMs.toFixed(1)} ms (wall-time frames before the freeze: recorded, not pinned)`
    : `REFUSED: the page was already at tick ${r.tick}, past the pin at ${target} -- staging there would not be the same world as another run's`;
}

/** `--tod=` checked against the app's own four values; absent is null (no `&tod`, today's URL). */
export function parseTod(raw: string): string | null {
  if (raw === '') return null;
  if (!['dawn', 'day', 'dusk', 'night'].includes(raw)) throw new Error(`--tod=${raw}: one of dawn, day, dusk, night`);
  return raw;
}
