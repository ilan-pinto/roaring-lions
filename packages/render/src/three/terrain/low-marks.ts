/**
 * GH-3394: the flat marks of the two low grounds (`low-ground.ts`), for `scatter.ts` to drape: the stones of a wadi's gravel bars
 * and the crack pattern of a salt crust. Each is a quad in the ground's own mark mesh: no texture, no shader, no extra draw call,
 * and nothing that stands up from the ground.
 */
import { tileHash } from '../../tile-hash';
import { barShareAt, lowGroundAt, lowPlanOf } from './low-ground';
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
  if (!plan.any) return out;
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

/** The cracks whose middle lies on tile `(x, y)`: the edges between the plates of a Voronoi pattern, each made once. */
export function crustCracks(input: TerrainInput, x: number, y: number): LowMark[] {
  const out: LowMark[] = [];
  const plan = lowPlanOf(input);
  const crust = (px: number, pz: number): number => lowGroundAt('salt', plan, input.width, input.height, px, pz)[0];
  if (crust(x + 0.5, y + 0.5) <= 0) return out;
  const i0 = Math.floor((x + 0.5) / PLATE_TILES);
  const j0 = Math.floor((y + 0.5) / PLATE_TILES);
  for (let j = j0 - 2; j <= j0 + 2; j++) for (let i = i0 - 2; i <= i0 + 2; i++) {
    const [ax, az] = seedAt(i, j);
    for (let v = 0; v <= 2; v++) for (let u = v === 0 ? 1 : -2; u <= 2; u++) {
      const [bx, bz] = seedAt(i + u, j + v);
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
        const [cx, cz] = seedAt(i + m, j + n);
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
      if (Math.floor(px) !== x || Math.floor(pz) !== y) continue;
      if (crust(mx + lo * tx, mz + lo * tz) < CRACK_CRUST || crust(mx + hi * tx, mz + hi * tz) < CRACK_CRUST) continue;
      const w = CRACK_HALF_MIN + CRACK_HALF_SPAN * tileHash(i * 3 + u + 35603, j * 5 + v + 35711);
      const h = (hi - lo) / 2;
      out.push({
        dx: px - x - 0.5,
        dz: pz - y - 0.5,
        corners: [
          [-tx * h + tz * w, -tz * h - tx * w],
          [tx * h + tz * w, tz * h - tx * w],
          [tx * h - tz * w, tz * h + tx * w],
          [-tx * h - tz * w, -tz * h + tx * w],
        ],
        tone: 1,
      });
    }
  }
  return out;
}
