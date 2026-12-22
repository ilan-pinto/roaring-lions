/**
 * GH-2215: the single long frame a p95 hides.
 *
 * The C2b role merge (GH-2066) improved the 300-unit window's synced p95 by about 20% on Metal, and the same windows each
 * carried ONE frame of 128-353 ms that the p95 never shows (180 or 90 samples: the 95th percentile skips the top 4 to 9).
 * This module names every timed frame over a threshold, with how many GPU programs the renderer gained while drawing it, so a
 * hitch that is a shader compile says so (`newPrograms > 0`) and one that is not says that too.
 *
 * Report-only: `backend-curve-gate.ts` prints it and writes it to `--out`; nothing fails on it yet.
 */

/** A frame over this is reported. The parent of GH-2066 and `--no-role-merge` never passed 56 ms on Metal (GH-2215). */
export const LONG_FRAME_MS = 100;

export interface LongFrame {
  /** Which timed phase drew it: `render` (submit only) or `synced` (submit plus a 1x1 readPixels). */
  readonly phase: 'render' | 'synced';
  /** Its index in that phase, from 0. */
  readonly index: number;
  readonly ms: number;
  /** Programs the renderer's cache gained during this frame (`renderer.info.programs.length` after minus before): above 0, it compiled. */
  readonly newPrograms: number;
  /** A label per program compiled in this frame (material name, shader id, cache-key tail), when the caller could read them. */
  readonly compiled?: readonly string[];
  /** Draw states this frame submitted for the first time since boot (`--trace-draw-states`), labelled. */
  readonly firstDraws?: readonly string[];
}

/**
 * The frames of one phase over `thresholdMs`. `samples[i]` is frame i's time; `programs[i]` is the program count BEFORE frame
 * i and `programs[i + 1]` after it, so `programs` has one more entry than `samples`. A missing count reads as no new program.
 */
export function longFrames(
  phase: LongFrame['phase'],
  samples: readonly number[],
  programs: readonly number[],
  thresholdMs: number = LONG_FRAME_MS
): LongFrame[] {
  const out: LongFrame[] = [];
  for (let i = 0; i < samples.length; i++) {
    if (!(samples[i] > thresholdMs)) continue;
    const before = programs[i];
    const after = programs[i + 1];
    const newPrograms = before === undefined || after === undefined ? 0 : after - before;
    out.push({ phase, index: i, ms: samples[i], newPrograms });
  }
  return out;
}

/** One line for the transcript: `none over 100 ms`, or each frame as `synced#3 212.4 ms (+2 programs)`. */
export function formatLongFrames(frames: readonly LongFrame[], thresholdMs: number = LONG_FRAME_MS): string {
  if (frames.length === 0) return `none over ${thresholdMs} ms`;
  return frames
    .map((f) => `${f.phase}#${f.index} ${f.ms.toFixed(1)} ms (${f.newPrograms > 0 ? `+${f.newPrograms} program${f.newPrograms === 1 ? '' : 's'}` : 'no new program'})`)
    .join(', ');
}

/**
 * GH-2217: the timed frames that first drew a vehicle WRECK (a first-drawn label starting `WRECK_`, from `--trace-draw-states`)
 * and compiled a program in the same frame: what the death-program warm-up exists to make empty. `firstDraws` and `compiled` are
 * a checkpoint's `firstDrawFrames` and `compiledFrames`.
 */
export function wreckFrameCompiles(
  firstDraws: readonly { frame: string; labels: readonly string[] }[],
  compiled: readonly { frame: string; programs: readonly string[] }[]
): { frame: string; programs: number }[] {
  const compiledIn = new Map(compiled.map((c) => [c.frame, c.programs.length]));
  const out: { frame: string; programs: number }[] = [];
  for (const f of firstDraws) {
    if (!f.labels.some((l) => l.startsWith('WRECK_'))) continue;
    const n = compiledIn.get(f.frame) ?? 0;
    if (n > 0) out.push({ frame: f.frame, programs: n });
  }
  return out;
}
