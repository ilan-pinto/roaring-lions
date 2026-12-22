/**
 * GH-2952 (the trailer's T2 sound; design GH-2798, section 3.4): the pure half of a shot's sound stem. No browser, no files.
 *
 * `trailer:capture` logs, per tick, what the game's own mixer reads: the sim events the renderer was handed, the board
 * (positions, alive, type, side, carried and tunnel state, and whether the fog shows each unit), and the listener (the camera).
 * `trailer:audio` hands that log, tick by tick, to the shipped `BattleAudio` in an `OfflineAudioContext` (the `pnpm audio:mix`
 * technique), so the stem holds the cues `audio.ts` maps to each event and the engine loops `engines.ts` steers, from the same
 * code the game runs. This module holds the arithmetic that ties that render to the picture, and the refusals:
 *  - a tick's sound starts on the first frame painted after it (`tickSample`), which places every tick in the render and
 *    cuts the stem (`renderPlan`); a render that slips a frame or more from that plan is refused (`timingRefusal`);
 *  - a stem is exactly its frame run long (`stemLengthRefusal`);
 *  - the log covers every tick of the window once, in order (`logRefusal`);
 *  - every file a mapped cue, an engine loop or the bed can play exists, or the stem is refused naming it (`missingCueRefusal`):
 *    the game falls back to a synth tone or silence for a set with nothing decoded, and a stem must not.
 */
import { FPS, PAINTS_PER_TICK, TICKS_PER_SECOND } from './trailer-shots';

/** The stem's rate: 48 kHz, an edit's rate, and a whole number of samples a frame at 60 fps. */
export const SAMPLE_RATE = 48_000;
export const SAMPLES_PER_FRAME = SAMPLE_RATE / FPS;
export const SAMPLES_PER_TICK = SAMPLES_PER_FRAME * PAINTS_PER_TICK;
/** Ticks of board logged before the shot's first tick: the engine share ramps (`ENGINE_RAMP_S` 0.8 s) and a cue fired just
 *  before the window rings into it, as they would in the game. */
export const PRE_ROLL_TICKS = 2 * TICKS_PER_SECOND;

/** The sim event kinds `BattleAudio.onEvents` voices, and the `data/audio.json` set `event` each reaches. */
export const COMBAT_SET_EVENTS: readonly string[] = ['fire', 'penetration', 'ricochet', 'near_miss', 'aps_intercept', 'destroyed', 'strike'];

/** The unit-type facts the mixer reads: `engineFamilyOf` (id, isAir, wheeled), the engine share (`stepPerTick`, fixed point),
 *  and a `fire` event's weapon class. */
export interface SoundType {
  readonly id: string;
  readonly isAir: boolean;
  readonly wheeled: boolean;
  readonly stepPerTick: number;
  readonly weapons: readonly { readonly id: string; readonly cls: number }[];
}

/** One tick's board, column by column over entity ids 0..n-1 (fixed-point positions as the sim holds them). */
export interface SoundBoard {
  readonly posX: readonly number[];
  readonly posY: readonly number[];
  readonly alive: readonly number[];
  readonly removed: readonly number[];
  readonly typeIdx: readonly number[];
  readonly side: readonly number[];
  readonly carriedBy: readonly number[];
  readonly tunnelIn: readonly number[];
  /** 1 where `renderer.isVisible` shows the unit's tile: the fog gate on an enemy engine. */
  readonly vis: readonly number[];
}

export interface SoundTick {
  readonly tick: number;
  /** The camera the mixer listens from at this tick (`audio.setListener(renderer.camera)`), in tiles. */
  readonly listener: { readonly x: number; readonly y: number; readonly zoom: number };
  /** The tick's sim events, as the renderer was handed them. */
  readonly events: readonly Record<string, unknown>[];
  readonly board: SoundBoard;
}

export interface SoundLog {
  readonly version: 1;
  readonly shot: string;
  readonly mission: string;
  /** The tick the shot's frames start after (`toTick(from_s)`), and its last tick (`toTick(to_s)`). */
  readonly fromTick: number;
  readonly toTick: number;
  readonly types: readonly SoundType[];
  readonly ticks: readonly SoundTick[];
}

/** The frames a window paints: three a tick, ticks `fromTick + 1` to `toTick` (`paintSchedule`). */
export function frameCount(fromTick: number, toTick: number): number {
  return (toTick - fromTick) * PAINTS_PER_TICK;
}

/**
 * The stem sample a tick's sound starts on. Tick `fromTick + k` is painted as frames `3(k-1)` to `3(k-1)+2`; its events reach
 * the mixer as the tick runs, before the first of those paints, so its sound starts on frame `3(k-1)`. A pre-roll tick
 * (`tick <= fromTick`) lands before the stem's first sample, which is negative here.
 */
export function tickSample(tick: number, fromTick: number): number {
  return (tick - fromTick - 1) * SAMPLES_PER_TICK;
}

/**
 * Where the render puts each logged tick, and where the stem is cut from it, both from `tickSample`. The render's clock starts
 * at the first logged (pre-roll) tick: tick `t` runs at render sample `at[k] = tickSample(t) - tickSample(first)`, and the
 * stem opens at `stemStart = -tickSample(first)`, so a tick sounds at stem sample `tickSample(t)`, on its own frame.
 * `samples` is the render's length: every logged tick, a tick each.
 */
export function renderPlan(log: Pick<SoundLog, 'fromTick' | 'ticks'>): { at: number[]; stemStart: number; samples: number } {
  const origin = tickSample(log.ticks[0].tick, log.fromTick);
  return { at: log.ticks.map((t) => tickSample(t.tick, log.fromTick) - origin), stemStart: -origin, samples: log.ticks.length * SAMPLES_PER_TICK };
}

/** A stem whose length is not its frame run's (frames x 800 samples), or null. */
export function stemLengthRefusal(samples: number, frames: number): string | null {
  const want = frames * SAMPLES_PER_FRAME;
  if (samples === want) return null;
  const s = (n: number): string => `${n} samples (${(n / SAMPLE_RATE).toFixed(4)} s)`;
  return `the stem is ${s(samples)}, ${samples < want ? 'shorter' : 'longer'} than its ${frames} frames at ${FPS} fps, ${s(want)}`;
}

/**
 * A render that did not stop where `renderPlan` asked, or null: `planned` is the sample a tick's mixer call was scheduled at,
 * `actual` the render's clock when it ran. The render can only stop on its 128-sample quantum, so a tick may run up to 127
 * samples (2.6 ms) off; a frame (800 samples) or more off would put its sound on another frame. This reads the render's slip
 * only: which frame a tick belongs to is `tickSample`'s, pinned to `paintSchedule` in the test and used by `renderPlan`.
 */
export function timingRefusal(ticks: readonly { tick: number; planned: number; actual: number }[]): string | null {
  for (const t of ticks) {
    if (Math.abs(t.actual - t.planned) >= SAMPLES_PER_FRAME)
      return `tick ${t.tick} sounded at sample ${t.actual}, ${t.actual - t.planned} from its frame's sample ${t.planned} (a frame is ${SAMPLES_PER_FRAME})`;
  }
  return null;
}

/** A log that does not cover its window, or null: every tick from `fromTick - PRE_ROLL_TICKS + 1` (or 1) to `toTick`, once, in
 *  order, each with a full board. */
export function logRefusal(log: Pick<SoundLog, 'shot' | 'fromTick' | 'toTick' | 'ticks' | 'types'>): string | null {
  if (log.toTick <= log.fromTick) return `${log.shot}: its window is empty (ticks ${log.fromTick} to ${log.toTick})`;
  const first = Math.max(1, log.fromTick - PRE_ROLL_TICKS + 1);
  const want = log.toTick - first + 1;
  if (log.ticks.length !== want) return `${log.shot}: the log holds ${log.ticks.length} ticks, the window and its pre-roll are ${want} (ticks ${first} to ${log.toTick})`;
  for (let k = 0; k < log.ticks.length; k++) {
    const t = log.ticks[k];
    if (t.tick !== first + k) return `${log.shot}: the log's tick ${k} is ${t.tick}, not ${first + k}`;
    const n = t.board.posX.length;
    for (const col of ['posY', 'alive', 'removed', 'typeIdx', 'side', 'carriedBy', 'tunnelIn', 'vis'] as const)
      if (t.board[col].length !== n) return `${log.shot}: tick ${t.tick}'s board has ${t.board[col].length} ${col} for ${n} entities`;
    for (let i = 0; i < n; i++)
      if (t.board.alive[i] === 1 && log.types[t.board.typeIdx[i]] === undefined) return `${log.shot}: tick ${t.tick}: entity ${i} has type ${t.board.typeIdx[i]}, which the log does not carry`;
  }
  return null;
}

/** The sim event kinds `BattleAudio.onEvents` plays a cue for (an `aps` only when it intercepts). */
export function isVoicedEvent(e: Record<string, unknown>): boolean {
  return e.kind === 'fire' || e.kind === 'impact' || e.kind === 'nearMiss' || e.kind === 'destroyed' || e.kind === 'strike' || (e.kind === 'aps' && e.intercepted === true);
}

/** The cue events inside the shot's window (ticks after `fromTick`): the pre-roll's are not in the picture. */
export function voicedInWindow(log: Pick<SoundLog, 'fromTick' | 'ticks'>): number {
  let n = 0;
  for (const t of log.ticks) if (t.tick > log.fromTick) for (const e of t.events) if (isVoicedEvent(e)) n++;
  return n;
}

/** Below this peak a stem is silence: -80 dBFS. */
export const SILENT_PEAK = 1e-4;

/** A stem that is silent although its shot has cues in its window, or null. */
export function silentStemRefusal(peak: number, voiced: number): string | null {
  if (voiced === 0 || peak >= SILENT_PEAK) return null;
  return `the stem is silent (peak ${peak.toExponential(2)}, under -80 dBFS) though its window holds ${voiced} cue event(s)`;
}

interface ManifestVariant { readonly file: string }
interface ManifestLike {
  readonly sets?: Readonly<Record<string, { readonly event?: string; readonly variants?: readonly ManifestVariant[] }>>;
  readonly engines?: { readonly loops?: Readonly<Record<string, Readonly<Record<string, unknown>>>> };
  readonly ambience?: { readonly beds?: Readonly<Record<string, ManifestVariant>> };
}

/**
 * Every file the stem can play: each variant of each set an event `onEvents` voices reaches, each variant of each engine loop
 * (the data pick a mission plays, and the other one), and the bed, if one is laid. As `{ owner, file }`, file relative to
 * `assets/audio/`.
 */
export function cueFiles(manifest: ManifestLike, bed: string | null): { owner: string; file: string }[] {
  const out: { owner: string; file: string }[] = [];
  for (const [name, set] of Object.entries(manifest.sets ?? {})) {
    if (set.event === undefined || !COMBAT_SET_EVENTS.includes(set.event)) continue;
    for (const v of set.variants ?? []) out.push({ owner: `set ${name}`, file: v.file });
  }
  for (const [name, loop] of Object.entries(manifest.engines?.loops ?? {})) {
    for (const [k, v] of Object.entries(loop)) {
      if (v !== null && typeof v === 'object' && typeof (v as ManifestVariant).file === 'string') out.push({ owner: `engine loop ${name} (${k})`, file: (v as ManifestVariant).file });
    }
  }
  if (bed !== null) {
    const b = manifest.ambience?.beds?.[bed];
    if (b === undefined) out.push({ owner: `ambience bed ${bed}`, file: `<no bed "${bed}" in data/audio.json>` });
    else out.push({ owner: `ambience bed ${bed}`, file: b.file });
  }
  return out;
}

/** The files that do not exist, by name, or null. `exists` takes a path relative to `assets/audio/`. */
export function missingCueRefusal(files: readonly { owner: string; file: string }[], exists: (file: string) => boolean): string | null {
  const missing = files.filter((f) => !exists(f.file));
  if (missing.length === 0) return null;
  return `${missing.length} cue file(s) missing, so the stem would fall silent or play a synth where the game plays a recording: ` +
    missing.map((m) => `${m.owner}: assets/audio/${m.file}`).join('; ');
}
