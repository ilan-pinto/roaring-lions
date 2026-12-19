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

/** Index `i` of a mirror extension of a run of length `n`: the base for `i < n`, then the base reflected about its edge. */
function mirrorIndex(i: number, n: number): number {
  return i < n ? i : 2 * n - 1 - i;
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

/** The scratch map: `base` mirror-extended to `size` x `size` (64 by default). Throws if `base` is not square and at
 *  least half of `size` (a reflection deeper than the base would read off its far edge). */
export function scratchMap64(base: MapJson, size: number = SPIKE_SIZE): MapJson {
  if (base.width !== base.height) throw new Error(`map64-spike: base ${base.id} is ${base.width}x${base.height}, not square`);
  if (size < base.width || size > 2 * base.width) {
    throw new Error(`map64-spike: cannot mirror ${base.id} (${base.width}) to ${size}: the size must lie in [${base.width}, ${2 * base.width}]`);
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
  if (map.width !== REQUIRED_SIDE || map.height !== REQUIRED_SIDE) {
    throw new Error(
      `map64-spike: refusing to report: the scratch map ${map.id} is ${map.width}x${map.height}, not ${REQUIRED_SIDE}x${REQUIRED_SIDE}`
    );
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
