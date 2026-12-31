/**
 * GH-3394: the flat marks of the low grounds (`low-ground.ts`), for `scatter.ts` to drape: the stones of a wadi's gravel bars,
 * the crack pattern of a salt crust, and the black stones of a basalt desert (GH-3395). Each is a quad in the ground's own mark mesh: no texture, no shader, no extra draw call,
 * and nothing that stands up from the ground.
 */
import { tileHash } from '../../tile-hash';
import { barShareAt, bedNear, lowGroundAt, lowPlanOf, type LowGroundPlan } from './low-ground';
import { DECOR_KNOLL } from './shared';
import type { TerrainInput } from './types';

/** One mark: its centre in tiles from the tile's own centre, its four corners in tiles from that, and which of the two tones. */
export interface LowMark {
  readonly dx: number;
  readonly dz: number;
  readonly corners: readonly (readonly [number, number])[];
  readonly tone: 0 | 1;
}

/** Stones tried on a tile. Each lies only where its own spot is bar, so a bar's outline is its stones' and not the grid's. */
export const BAR_STONES = 52;
/** A stone's half width, in tiles of 3 m: 5 to 20 cm. Most are small (the roll is squared). */
export const BAR_STONE_R_MIN = 0.017;
export const BAR_STONE_R_SPAN = 0.05;

export function barStones(input: TerrainInput, x: number, y: number): LowMark[] {
  const out: LowMark[] = [];
  const plan = lowPlanOf(input);
  if (!bedNear(plan, input.width, input.height, x, y)) return out;
  for (let k = 0; k < BAR_STONES; k++) {
    const dx = tileHash(x * 7 + k * 131 + 34019, y * 5 + k + 34123) - 0.5;
    const dz = tileHash(x * 5 + k + 34211, y * 7 + k * 137 + 34303) - 0.5;
    // Thinner towards the bar's edge: a stone lies where the share beats its own roll.
    if (barShareAt(plan, input.width, input.height, x + 0.5 + dx, y + 0.5 + dz) <= 0.25 + 0.6 * tileHash(x * 11 + k * 3 + 34403, y * 13 + k * 7 + 34501)) continue;
    const size = tileHash(x * 17 + k * 5 + 34603, y * 19 + k * 3 + 34703);
    const r = BAR_STONE_R_MIN + size * size * BAR_STONE_R_SPAN;
    const turn = tileHash(x * 23 + k * 11 + 34807, y * 29 + k * 13 + 34913) * Math.PI * 2;
    const long = 0.6 + 0.4 * tileHash(x * 31 + k + 35023, y * 37 + k + 35111);
    // Four corners about an oval, in the winding of the ground's other marks.
    const corners = [0, 1, 2, 3].map((q): readonly [number, number] => {
      const a = turn + (q * Math.PI) / 2;
      return [Math.cos(a) * r * (q % 2 === 0 ? 1 : long), Math.sin(a) * r * (q % 2 === 0 ? 1 : long)];
    });
    out.push({ dx, dz, corners, tone: k % 3 === 0 ? 1 : 0 });
  }
  return out;
}

/** GH-3395: the black stones of a basalt desert, tried on a tile of the plain, and on a tile of a boulder field. */
export const BASALT_STONES = 14;
export const BASALT_FIELD_STONES = 32;
/** A knoll is cover: it takes far more stones than the plain, so it reads apart from it. */
export const BASALT_KNOLL_STONES = 40;
/** A stone's half width in tiles: 9 to 27 cm. Most are small (the roll is squared). */
export const BASALT_STONE_R_MIN = 0.03;
export const BASALT_STONE_R_SPAN = 0.06;
/** No stone lies where the pale flat's share is over this, so the flat stays smooth. A boulder field keeps its own. */
export const BASALT_FLAT_CLEAR = 0.15;

/** Flat quads in the ground's own mark mesh, as the bar stones are: nothing stands up, so nothing reads as cover. */
export function basaltStones(input: TerrainInput, x: number, y: number): LowMark[] {
  const out: LowMark[] = [];
  const plan = lowPlanOf(input);
  const field = (input.boulder?.[y * input.width + x] ?? 0) !== 0;
  const knoll = input.decor?.[y * input.width + x] === DECOR_KNOLL;
  const count = field ? BASALT_FIELD_STONES : knoll ? BASALT_KNOLL_STONES : BASALT_STONES;
  for (let k = 0; k < count; k++) {
    const dx = tileHash(x * 7 + k * 131 + 36011, y * 5 + k + 36107) - 0.5;
    const dz = tileHash(x * 5 + k + 36209, y * 7 + k * 137 + 36307) - 0.5;
    if (!field && lowGroundAt('basalt', plan, input.width, input.height, x + 0.5 + dx, y + 0.5 + dz)[0] > BASALT_FLAT_CLEAR) continue;
    const size = tileHash(x * 17 + k * 5 + 36401, y * 19 + k * 3 + 36503);
    const r = BASALT_STONE_R_MIN + size * size * BASALT_STONE_R_SPAN;
    const turn = tileHash(x * 23 + k * 11 + 36607, y * 29 + k * 13 + 36709) * Math.PI * 2;
    // Four corners, each at its own reach and a little off the quarter turn: a neat square reads as a tile, not as a stone.
    const corners = [0, 1, 2, 3].map((q): readonly [number, number] => {
      const a = turn + (q * Math.PI) / 2 + (tileHash(x * 31 + k * 7 + q + 36809, y * 37 + k + q * 5 + 36901) - 0.5) * 0.7;
      const reach = r * (0.75 + 0.35 * tileHash(x * 43 + k + q * 17 + 37013, y * 47 + k * 3 + q + 37117));
      return [Math.cos(a) * reach, Math.sin(a) * reach];
    });
    out.push({ dx, dz, corners, tone: k % 4 === 0 ? 1 : 0 });
  }
  return out;
}

/** Salt plates are Voronoi cells of one seed to a square of this many tiles: 2 to 4 m across. */
export const PLATE_TILES = 1;
/** A crack's half width in tiles: 3 to 6 cm. */
export const CRACK_HALF_MIN = 0.01;
export const CRACK_HALF_SPAN = 0.01;
/** Both ends of a crack lie on this much crust, or it is not drawn. */
export const CRACK_CRUST = 0.85;

const seedAt = (i: number, j: number): readonly [number, number] => [
  (i + 0.12 + 0.76 * tileHash(i + 35201, j + 35311)) * PLATE_TILES,
  (j + 0.12 + 0.76 * tileHash(i + 35407, j + 35509)) * PLATE_TILES,
];

/** The cracks whose middle lies on tile `(x, y)`. The whole map's are worked out once and kept by its plan: a fallen building
 *  re-emits some eighty tiles, and must not cut the pattern again. */
const CRACKS = new WeakMap<LowGroundPlan, ReadonlyMap<number, LowMark[]>>();
export function crustCracks(input: TerrainInput, x: number, y: number): readonly LowMark[] {
  const plan = lowPlanOf(input);
  let all = CRACKS.get(plan);
  if (all === undefined) CRACKS.set(plan, (all = mapCracks(plan, input.width, input.height)));
  return all.get(y * input.width + x) ?? [];
}

/** The edges between the plates of a Voronoi pattern, each made once and filed under the tile its middle lies on. */
function mapCracks(plan: LowGroundPlan, width: number, height: number): Map<number, LowMark[]> {
  const out = new Map<number, LowMark[]>();
  const crust = (px: number, pz: number): number => lowGroundAt('salt', plan, width, height, px, pz)[0];
  // Seeds: one more ring than the pairs and their cutters reach, so no edge of the map is short of one.
  const RING = 6;
  const across = Math.ceil(width / PLATE_TILES) + 2 * RING;
  const down = Math.ceil(height / PLATE_TILES) + 2 * RING;
  const seeds = new Float64Array(across * down * 2);
  for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) seeds.set(seedAt(i - RING, j - RING), (j * across + i) * 2);
  const at = (i: number, j: number): number => ((j + RING) * across + i + RING) * 2;
  for (let j = -2; j < down - 2 * RING + 2; j++) for (let i = -2; i < across - 2 * RING + 2; i++) {
    const a = at(i, j);
    const ax = seeds[a] as number;
    const az = seeds[a + 1] as number;
    for (let v = 0; v <= 2; v++) for (let u = v === 0 ? 1 : -2; u <= 2; u++) {
      const b = at(i + u, j + v);
      const bx = seeds[b] as number;
      const bz = seeds[b + 1] as number;
      // The line halfway between the two seeds, cut by every nearer seed: what is left is their plates' shared edge.
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const len = Math.hypot(bx - ax, bz - az);
      const tx = -(bz - az) / len;
      const tz = (bx - ax) / len;
      let lo = -3;
      let hi = 3;
      for (let n = -3; n <= 3 && lo < hi; n++) for (let m = -3; m <= 3; m++) {
        if ((m === 0 && n === 0) || (m === u && n === v)) continue;
        const c = at(i + m, j + n);
        const cx = seeds[c] as number;
        const cz = seeds[c + 1] as number;
        // |m + t*T - a|^2 <= |m + t*T - c|^2, linear in t.
        const k = 2 * (tx * (cx - ax) + tz * (cz - az));
        const rhs = (mx - cx) ** 2 + (mz - cz) ** 2 - (mx - ax) ** 2 - (mz - az) ** 2;
        if (Math.abs(k) < 1e-9) {
          if (rhs < 0) lo = hi;
        } else if (k > 0) hi = Math.min(hi, rhs / k);
        else lo = Math.max(lo, rhs / k);
      }
      if (hi - lo < 0.06) continue;
      const px = mx + ((lo + hi) / 2) * tx;
      const pz = mz + ((lo + hi) / 2) * tz;
      const x = Math.floor(px);
      const y = Math.floor(pz);
      if (x < 0 || y < 0 || x >= width || y >= height || crust(x + 0.5, y + 0.5) <= 0) continue;
      if (crust(mx + lo * tx, mz + lo * tz) < CRACK_CRUST || crust(mx + hi * tx, mz + hi * tz) < CRACK_CRUST) continue;
      const w = CRACK_HALF_MIN + CRACK_HALF_SPAN * tileHash(i * 3 + u + 35603, j * 5 + v + 35711);
      const h = (hi - lo) / 2;
      const mark: LowMark = {
        dx: px - x - 0.5,
        dz: pz - y - 0.5,
        corners: [
          [-tx * h + tz * w, -tz * h - tx * w],
          [tx * h + tz * w, tz * h - tx * w],
          [tx * h - tz * w, tz * h + tx * w],
          [-tx * h - tz * w, -tz * h + tx * w],
        ],
        tone: 1,
      };
      const list = out.get(y * width + x);
      if (list === undefined) out.set(y * width + x, [mark]);
      else list.push(mark);
    }
  }
  return out;
}
