// GH-2766: the throwaway 64x64 map the bigger-maps spike measures (GH-161). It is built in memory from a shipped 48x48
// map and never written to data/maps/: nothing ships it, no mission names it, and `pnpm validate:data` never sees it.
//
// The construction is a MIRROR EXTENSION: the base map's 48 rows and columns stand unchanged at (0,0), and the 16 new
// rows and columns are the base's last 16 reflected about its edge (row 48 is row 47, row 63 is row 32; the same for
// columns). That keeps the base's own density of buildings, cover, ridges and open ground on the new strip, so a cost
// that grows with the map reads as the map's size and not as a different mix of terrain. Markers, zones and tunnels are
// the base's own, unmoved. A building cut by the seam is reflected whole, so two mirrored halves read as one wider house;
// the spike reports structures as counted, not as authored.
//
// Browser-safe on purpose (no node: imports): `three-units.ts` builds the same map inside the census page.

import type { MapJson } from '@lions/data';

/** The spike's map side, in tiles. */
export const SPIKE_SIZE = 64;

/** Index `i` of a mirror extension of a run of length `n`: the base for `i < n`, then the base reflected about its edge,
 *  then (GH-3348, sides past twice the base) the base again, and so on: a fold, so every seam is a reflection. */
function mirrorIndex(i: number, n: number): number {
  const k = i % (2 * n);
  return k < n ? k : 2 * n - 1 - k;
}

function mirrorGrid(rows: readonly string[], size: number): string[] {
  const h = rows.length;
  const out: string[] = [];
  for (let y = 0; y < size; y++) {
    const row = rows[mirrorIndex(y, h)];
    let s = '';
    for (let x = 0; x < size; x++) s += row[mirrorIndex(x, row.length)];
    out.push(s);
  }
  return out;
}

/** The largest side a map file may have (`map.schema.json`'s maximum for width and height). */
export const MAX_SIDE = 128;

/** The scratch map: `base` mirror-extended to `size` x `size` (64 by default; GH-3348: up to `MAX_SIDE`, folding the
 *  base as often as the side needs). Throws if `base` is not square or `size` is outside [base, MAX_SIDE]. */
export function scratchMap64(base: MapJson, size: number = SPIKE_SIZE): MapJson {
  if (base.width !== base.height) throw new Error(`map64-spike: base ${base.id} is ${base.width}x${base.height}, not square`);
  if (!Number.isInteger(size) || size < base.width || size > MAX_SIDE) {
    throw new Error(`map64-spike: cannot mirror ${base.id} (${base.width}) to ${size}: the size must lie in [${base.width}, ${MAX_SIDE}]`);
  }
  const out: MapJson = {
    ...base,
    id: `${base.id}_spike${size}`,
    name: `${base.name} (GH-2766 spike, ${size}x${size}, never shipped)`,
    width: size,
    height: size,
    rows: mirrorGrid(base.rows, size),
  };
  // The valley backdrop is sized to the base's rectangle; the spike draws the plain skirt.
  delete out.backdrop;
  if (base.elevation !== undefined) out.elevation = mirrorGrid(base.elevation, size);
  return out;
}

/** The side the issue asks about. A literal of its own, NOT `SPIKE_SIZE`: shrinking `SPIKE_SIZE` to 48 (the red-first
 *  mutation) must trip this guard, and a guard that compared against the constant it guards would follow it down. */
const REQUIRED_SIDE = 64;

/** The red-first guard (GH-2766): a spike report on a map that is not 64x64 measures nothing the issue asked about, so
 *  the measuring script refuses to print one. Called on the PARSED map the world was built on, not on the JSON. */
export function refuseUnlessSpikeSize(map: { id: string; width: number; height: number }): void {
  refuseUnlessSide(map, REQUIRED_SIDE);
}

/** The same guard for a side asked for with `--side=` (GH-3348: the 300-unit order on a 96, 124 or 128 map). `side` is
 *  the number the caller was ASKED for, never one read back from the scratch map it guards. */
export function refuseUnlessSide(map: { id: string; width: number; height: number }, side: number): void {
  if (map.width !== side || map.height !== side) {
    throw new Error(`map64-spike: refusing to report: the scratch map ${map.id} is ${map.width}x${map.height}, not ${side}x${side}`);
  }
}

/** The baseline's side: today's maps. A literal of its own, as `REQUIRED_SIDE` is. */
const BASELINE_SIDE = 48;

/** The baseline arm's guard (GH-2766): the comparison is 64x64 against today's 48x48, so a base that is not 48x48
 *  (a `MAP_ID` moved to a bigger map) would make it a comparison of nothing. */
export function refuseUnlessBaseline(map: { id: string; width: number; height: number }): void {
  if (map.width !== BASELINE_SIDE || map.height !== BASELINE_SIDE) {
    throw new Error(
      `map64-spike: refusing to report: the baseline map ${map.id} is ${map.width}x${map.height}, not ${BASELINE_SIDE}x${BASELINE_SIDE}`
    );
  }
}
