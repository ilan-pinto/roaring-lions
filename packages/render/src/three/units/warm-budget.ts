/**
 * GH-3167: how many of a mission's vehicle types the first frame may draw (`ThreeRenderer.warmVehicleTypes`) before the graphics memory of
 * the mission would pass its limit. Pure: bytes in, keys out.
 *
 * `perf:memory` holds a mission to 1015 MiB of textures, buffers and drawing buffer (`tools/src/perf/memory-budgets.ts`). Two parts of that are
 * not in the count the renderer can make of itself (`memory-inventory.ts`) at the first frame:
 *  - the canvas, the composer's targets and small change: up to 80 MiB at 1400x900. A constant on purpose: a larger window must not change
 *    which vehicle stutters.
 *  - what play adds that no vehicle brings: 70 MiB in 120 s of `wadi_halam_5_depot`, the most any mission measured. Nearly all of it is the pictures of
 *    ruins, which load at the first hit on a building type (GH-2190), so they cannot be counted here. A long fight can bring more, with or without this warm.
 * No shipped mission reaches it since GH-3173 (all 48 with a vehicle draw every type, 28 Dec 2026). It holds for what a mission can load on top, a
 * brigade's bought vehicles first (GH-3223).
 * The readings are in `docs/notes/gh3167-vehicle-warmup`.
 */
const MIB = 1048576;
export const MISSION_GPU_LIMIT_MIB = 1015;
export const UNCOUNTED_MIB = 80;
export const GAINED_IN_PLAY_MIB = 70;
export const WARM_CEILING_BYTES = (MISSION_GPU_LIMIT_MIB - UNCOUNTED_MIB - GAINED_IN_PLAY_MIB) * MIB;

export interface WarmCandidate {
  readonly key: string;
  /** What this type adds to everything before it: a picture two types share is counted in the first. */
  readonly bytes: number;
}

/**
 * The types to draw: `own` (the player has them on the field, so `held` counts them already), then `later` in the order given (the order the
 * mission brings them). It STOPS at the first that would pass `ceiling`: a later, smaller one is not let past it, so what stays cold is
 * always what comes last. A mission whose `held` is over already draws none, not even its own.
 */
export function warmWithin(held: number, own: readonly string[], later: readonly WarmCandidate[], ceiling: number = WARM_CEILING_BYTES): string[] {
  if (held > ceiling) return [];
  const out = [...own];
  let total = held;
  for (const c of later) {
    total += c.bytes;
    if (total > ceiling) break;
    out.push(c.key);
  }
  return out;
}
