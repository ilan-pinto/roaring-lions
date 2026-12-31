/**
 * GH-3390: the lighter tone of a cut bank's side where it is turned from the sun (`TerrainTones.rockShade`).
 *
 * A cut face carries its own normal (`cliff.ts`), so the light tells one side of a bank from another. A face the sun does not
 * reach has the sky's light alone, about a seventh of the sun's: in a stone dark enough to tell the rock top from sand
 * (`land.rock_step` 2, `limestone.6`) it drew L* 5 of 100 on Deir Amun III, against 24 for the wall of before.
 *
 * The tone goes on those faces only: on a side the sun does reach it would outshine the rock's top. It fades out as a face turns
 * into the light, quickly (`ROCK_SHADE_SUN`), so no line runs down a round corner. Decided by each vertex's own normal, after
 * the outline's curve has turned it. The top, the ledges, the stones and the light itself are untouched.
 *
 * Only vertex colours: the ground program and its WebGPU twin are the same.
 */
import { landBakedColour } from './land-field';

type Rgb = readonly [number, number, number];

export interface RockShade {
  /** The tone of a face the sun does not reach, as unit RGB. */
  readonly tone: Rgb;
  /** The direction to the sun, unit length. */
  readonly sun: Rgb;
}

/** How fast the tone fades as a face turns into the light: it is gone where the sun's share, times this, makes up for the lighter
 *  stone. By eye, on III's round corner: at 9 a pale patch stood where the bank turns into the sun, at 18 none does. */
export const ROCK_SHADE_SUN = 18;

const linear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (c: Rgb): number => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);

/** How much of the shade's tone a face of rock `face` takes with the normal `(nx, ny, nz)`: 1 turned from the sun, 0 in its light. */
export function rockShadeShare(shade: RockShade, face: Rgb, nx: number, ny: number, nz: number): number {
  const lit = Math.max(0, nx * shade.sun[0] + ny * shade.sun[1] + nz * shade.sun[2]) / (Math.hypot(nx, ny, nz) || 1);
  const rock = luminance(face);
  const tone = luminance(shade.tone);
  if (tone <= rock) return 0;
  return Math.min(1, Math.max(0, (tone / (1 + ROCK_SHADE_SUN * lit) - rock) / (tone - rock)));
}

/** Lifts the bank's sides among the vertices from `first` on: the ones on a rock wall (`rockWall`, `WALL_ALBEDO_ROCK`) that are drawn in `face`. */
export function shadeRock(
  target: { readonly colors: number[]; readonly normals?: number[]; readonly wallAlbedo?: number[] },
  first: number,
  shade: RockShade,
  face: Rgb,
  rockWall: number
): void {
  const { colors } = target;
  const normals = target.normals as number[];
  const wall = target.wallAlbedo as number[];
  for (let v = first; v < wall.length; v++) {
    const o = v * 3;
    if (wall[v] !== rockWall || colors[o] !== face[0] || colors[o + 1] !== face[1] || colors[o + 2] !== face[2]) continue;
    const share = rockShadeShare(shade, face, normals[o] as number, normals[o + 1] as number, normals[o + 2] as number);
    if (share <= 0) continue;
    const c = landBakedColour(face, shade.tone, share, face, 0);
    colors[o] = c[0];
    colors[o + 1] = c[1];
    colors[o + 2] = c[2];
  }
}
