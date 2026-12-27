/**
 * Where a sandbox force stands on a map nobody authored a sandbox for.
 *
 * The sandbox used to hardcode one map's coordinates, so walking any other
 * map meant writing a throwaway mission and deleting it afterwards. These two
 * anchors let the same formation land on any map that declares markers, which
 * is what makes a new map walkable the moment it exists.
 *
 * Marker names are entirely map-specific — `kdf_assembly`, `kdf_start`,
 * `kdf_crossing`, `start_line`, and nothing shared across all five shipped
 * maps — so nothing here may require a particular name. The rule is a
 * heuristic with a map-relative fallback, and the fallback is the part that
 * has to keep working.
 *
 * Pure and DOM-free: it takes dimensions and a marker table and returns two
 * points, so a test can describe a map without building one.
 */

export type Point = readonly [number, number];

export interface SandboxAnchors {
  /** Where the player's force forms up. */
  friendly: Point;
  /** Where the opposition sits — at contact range, not the far edge. */
  hostile: Point;
  /** GH-2031: the front each end deploys facing, when the map authors one (`start_fronts`); absent derives it from the two anchors. */
  fronts?: { friendly: 'N' | 'E' | 'S' | 'W'; hostile: 'N' | 'E' | 'S' | 'W' };
}

/** The two seats of a versus map, by marker name: seat 0 is side 0's start
 *  (the friendly anchor), seat 1 is side 1's (the hostile one). */
export const VERSUS_SEAT_MARKERS = ['versus_0', 'versus_1'] as const;

/** A marker that reads as a player start. Ordered: the first match wins. */
const FRIENDLY_HINTS = [/^kdf[_-]/, /^player[_-]/, /^start[_-]/, /[_-]start$/];

/**
 * Markers no opposition should ever stand on.
 *
 * Every shipped map declares a `civ_refuge`, and the tutorial adds a
 * `clinic_house`. On beit_sahwan_outskirts the refuge sits 28.4 tiles from the
 * player start against the town centre's 27.0 — so a rule that reads distance
 * alone puts the enemy in the civilian shelter, which is both wrong and in the
 * opposite direction from the fight. Excluding a class is not the same as
 * requiring a name: a map that declares none of these still works.
 */
const NEVER_HOSTILE = /civ|refuge|clinic/i;

/**
 * How far across the map the opposition should sit, as a fraction of the
 * longer dimension.
 *
 * NOT the farthest marker, which is the obvious rule and the wrong one. A
 * hostile draws no sprite until a friendly unit sees its tile, so a force
 * parked on the far edge is invisible for the whole opening — the existing
 * sandbox carries a comment about exactly that, after its raider set was
 * first placed at x 45 and could not be found. Contact range is what makes
 * the opposition reachable in the first push.
 */
const CONTACT_FRACTION = 0.6;

// The square root is IEEE-exact on every engine; the engines' built-in
// two-argument length function is not, and this pick moves every sandbox
// spawn, the tunnel, the ditch and the refuge.
const dist = (a: Point, b: Point): number => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);

/**
 * Measured seats, by map id, for a map whose heuristic pick stands the two forces too close together (GH-1895). The contact rule below picks the marker nearest
 * 60% of the map from the friendly anchor, and on a small map that can only be a near one: `beit_sahwan_4` has `town_center` (28,22) and `mortar_line` (44,24), 16.1
 * tiles apart, so with both forces in the assembly layout their closest ground units start 7.1 tiles apart and a Sarim Free play opens in a real firefight at tick 15
 * (a `gun_truck` against the Lavi: 486 rounds at units in 600 idle ticks). The entry keeps the friendly anchor and moves the hostile one to open ground on the west
 * edge, 24.3 tiles away, where neither a Sarim nor a KDF Free play fires a round at a unit in the first 600 idle ticks. A table, as `VERSUS_SEATS` is for the versus maps:
 * `sandbox-anchors.test.ts` holds each entry to 20 tiles apart AND to the heuristic still picking closer than that (when it does not, delete the entry).
 *
 * The three wetland maps are here for the ground, not the distance (GH-3196): the contact rule knows nothing of marsh. On `ein_qasab` it picked `causeway_n`
 * (22,12), the middle of the north causeway, with 5 of the opposition's bodies on marsh; the rain-terrain design (5.3) gives the opposition the hamlet and crest
 * on the east side. On `ein_qasab_3` it picked the mill islet (23,25): bodies on marsh, a `rocket_battery` with no route, and the forces 3 tiles apart, firing
 * before an order. On `jebel_matar` it put one body in a marsh pocket. `sandbox-seats.test.ts` holds all three.
 */
export const SANDBOX_SEATS: Readonly<Record<string, SandboxAnchors>> = {
  beit_sahwan_4: { friendly: [28, 22], hostile: [4, 26] },
  ein_qasab: { friendly: [4, 44], hostile: [38, 23] },
  ein_qasab_3: { friendly: [8, 44], hostile: [31, 8] },
  jebel_matar: { friendly: [24, 45], hostile: [22, 15] },
};

export function sandboxAnchors(map: {
  id?: string;
  width: number;
  height: number;
  markers?: Readonly<Record<string, readonly number[]>>;
}): SandboxAnchors {
  if (map.id !== undefined && Object.hasOwn(SANDBOX_SEATS, map.id)) return SANDBOX_SEATS[map.id];
  const entries = Object.entries(map.markers ?? {})
    .filter(([, p]) => Array.isArray(p) && p.length >= 2)
    .map(([name, p]) => [name, [p[0], p[1]] as Point] as const);

  // No usable markers at all: fall back to map-relative thirds rather than
  // throwing. An unmarked map is still worth walking, and a sandbox that
  // refuses to load is worse than one that guesses.
  if (entries.length === 0) {
    return {
      friendly: [Math.round(map.width * 0.1), Math.round(map.height / 2)],
      hostile: [Math.round(map.width * 0.7), Math.round(map.height / 2)],
    };
  }

  // A versus map NAMES its two seats, and they are read by name before any
  // heuristic: the contact-range rule below picks whichever marker sits
  // nearest 60% of the map from the friendly anchor, which on a
  // point-symmetric map is some feature on the near side and never the other
  // seat -- on wadi_tarfan it chose `farm_far_0` (6,38), on milh_flats the
  // crown at (11,9). Both names, or neither: a map declaring only one seat
  // falls through to the heuristic. No map before the versus maps declares
  // either name, so every older pick stands (sandbox-anchors.pinned.json).
  const seat0 = entries.find(([name]) => name === VERSUS_SEAT_MARKERS[0])?.[1];
  const seat1 = entries.find(([name]) => name === VERSUS_SEAT_MARKERS[1])?.[1];
  if (seat0 && seat1) return { friendly: seat0, hostile: seat1 };

  const friendly =
    FRIENDLY_HINTS.reduce<Point | null>(
      (found, re) => found ?? (entries.find(([name]) => re.test(name))?.[1] ?? null),
      null
    ) ?? entries[0][1];

  // The marker sitting closest to contact range from the friendly anchor.
  // With one marker this is that marker, which is why the hostile fallback
  // below only fires when it would collide with the friendly anchor.
  const want = CONTACT_FRACTION * Math.max(map.width, map.height);
  const candidates = entries.filter(([name]) => !NEVER_HOSTILE.test(name));
  // If a map declares nothing BUT civilian markers, take them rather than
  // returning no opposition at all — a stacked spawn is caught below.
  const pool = candidates.length > 0 ? candidates : entries;
  let hostile = pool[0][1];
  let best = Infinity;
  for (const [, p] of pool) {
    const err = Math.abs(dist(friendly, p) - want);
    if (err < best) {
      best = err;
      hostile = p;
    }
  }

  // A map with a single marker would put both forces on the same tile, which
  // is a spawn stack rather than a sandbox.
  if (hostile[0] === friendly[0] && hostile[1] === friendly[1]) {
    hostile = [Math.round(map.width * 0.7), Math.round(map.height / 2)];
  }

  return { friendly, hostile };
}
