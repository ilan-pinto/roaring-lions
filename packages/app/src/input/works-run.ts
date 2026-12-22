/**
 * GH-73 (B2), the line drag (design §6): a run type, armed from the dock, is laid by a left press and drag. The run goes
 * from the pressed tile along the drag's dominant axis, snapped orthogonal and clamped to `MAX_RUN_TILES` and to the
 * offer's tiles left; a plain click is a run of one. The runtime is asked which prefix of the run it would take: an
 * invalid tile clips the run to its longest valid prefix from the pressed tile, and a seal refusal marks the whole run
 * invalid (it is the run's shape, not a tile, that would cut two anchors apart).
 *
 * No DOM, no renderer. Directions are the sim's: 0 east (+x), 1 south (+y), 2 west, 3 north.
 */
import { MAX_RUN_TILES, type WorksRefusal } from '@lions/sim';

export interface RunShape {
  dir: number;
  len: number;
}

/** The run a press at tile (`sx`, `sy`) and a pointer now over tile (`cx`, `cy`) describe, clamped to `cap` tiles (at least
 *  one: a type with none left still previews its one tile, refused `none_left`). A tie between the axes runs east-west. */
export function runFromDrag(sx: number, sy: number, cx: number, cy: number, cap: number): RunShape {
  const dx = cx - sx;
  const dy = cy - sy;
  const ax = dx < 0 ? -dx : dx;
  const ay = dy < 0 ? -dy : dy;
  const limit = Math.max(1, Math.min(MAX_RUN_TILES, cap));
  if (ax >= ay) return { dir: dx < 0 ? 2 : 0, len: Math.min(ax + 1, limit) };
  return { dir: dy < 0 ? 3 : 1, len: Math.min(ay + 1, limit) };
}

/** Tile `i` of a run from (`x`, `y`). */
export function runTile(x: number, y: number, dir: number, i: number): { x: number; y: number } {
  return { x: x + (dir === 0 ? i : dir === 2 ? -i : 0), y: y + (dir === 1 ? i : dir === 3 ? -i : 0) };
}

export interface RunPlan extends RunShape {
  /** Tiles the release would lay: the longest valid prefix, 0 when nothing would be taken. */
  send: number;
  /** Every tile of the dragged run, in order, each valid or not. */
  tiles: { x: number; y: number; valid: boolean }[];
  /** The refusal of the first prefix the runtime would not take, or null when the whole run is taken. */
  why: WorksRefusal | null;
  /** The length of that refused prefix (GH-73 B3: a seal names the ground THIS prefix cuts off, not the whole drag's), or
   *  the run's length when nothing is refused. */
  whyLen: number;
  /** The refusal is the seal: the whole run is marked invalid and nothing is sent. */
  sealed: boolean;
}

/**
 * What the runtime would take of the run `shape` from (`x`, `y`). `reason(len)` is the runtime's `constructReason` for the
 * run's first `len` tiles. The whole run is asked first (the usual answer, one question); only a refused run is asked
 * prefix by prefix, shortest first, for the first length it refuses.
 */
export function planRun(x: number, y: number, shape: RunShape, reason: (len: number) => WorksRefusal | null): RunPlan {
  const whole = reason(shape.len);
  let send = shape.len;
  let why: WorksRefusal | null = null;
  let whyLen = shape.len;
  if (whole !== null) {
    send = shape.len - 1;
    why = whole;
    for (let k = 1; k < shape.len; k++) {
      const r = reason(k);
      if (r !== null) {
        send = k - 1;
        why = r;
        whyLen = k;
        break;
      }
    }
  }
  const sealed = why === 'seals_passage';
  if (sealed) send = 0;
  const tiles: RunPlan['tiles'] = [];
  for (let i = 0; i < shape.len; i++) tiles.push({ ...runTile(x, y, shape.dir, i), valid: i < send });
  return { dir: shape.dir, len: shape.len, send, tiles, why, whyLen, sealed };
}

/** Seconds `len` tiles take with builders adding `rates` (each Q16.16) of `buildStep` (Q16.16) a tick, at `ticksPerSecond`:
 *  the sim's per-tile `ceil(ONE / sum)` ticks, tile after tile (walking between tiles not counted). No builder: one at rate 1. */
export function runBuildSeconds(len: number, buildStep: number, rates: readonly number[], ticksPerSecond: number): number {
  const ONE = 65536;
  let per = 0;
  for (const r of rates) per += Math.floor((buildStep * r) / ONE);
  if (per <= 0) per = buildStep;
  return Math.ceil((len * Math.ceil(ONE / per)) / ticksPerSecond);
}
