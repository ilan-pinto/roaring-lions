/**
 * GH-3167: how many of a mission's vehicle types the first frame may draw (`ThreeRenderer.warmVehicleTypes`) before the graphics memory of
 * the mission would pass its limit. Pure: bytes in, keys out.
 *
 * `perf:memory` holds a mission to 1015 MiB of textures, buffers and drawing buffer (`tools/src/perf/memory-budgets.ts`). The renderer can
 * count what it HOLDS (`memory-inventory.ts`): every texture and geometry in the scene and in the templates units, soldiers and buildings are cloned
 * from, seen yet or not. That is the most the mission can come to, so no guess is needed for what play adds. What the count leaves out, the
 * canvas and the composer's own targets, was 55.6, 55.9 and 55.6 MiB at 1400x900 on the walks where everything counted had been drawn
 * (`docs/notes/gh3167-vehicle-warmup`). It is a constant on purpose: a larger window must not change which vehicle stutters.
 */
const MIB = 1048576;
export const MISSION_GPU_LIMIT_MIB = 1015;
export const UNCOUNTED_MIB = 56;
export const WARM_CEILING_BYTES = (MISSION_GPU_LIMIT_MIB - UNCOUNTED_MIB) * MIB;

export interface WarmCandidate {
  readonly key: string;
  /** What this type adds to everything before it: a picture two types share is counted in the first. */
  readonly bytes: number;
}

/**
 * The candidates to draw, in the order given (the order the mission brings them). It STOPS at the first that would pass `ceiling`: a later,
 * smaller one is not let past it, so what stays cold is always what comes last. A mission whose `held` is over already warms none.
 */
export function warmWithin(held: number, candidates: readonly WarmCandidate[], ceiling: number = WARM_CEILING_BYTES): string[] {
  const out: string[] = [];
  let total = held;
  for (const c of candidates) {
    total += c.bytes;
    if (total > ceiling) break;
    out.push(c.key);
  }
  return out;
}
