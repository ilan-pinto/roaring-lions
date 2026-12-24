/**
 * GH-3098 (the lead, 24 Dec 2026: "combine the moving ground with the red dots"): the ground over a found tunnel, as numbers. It
 * has SAGGED along the route: a soft, uneven dip with its own shadow, and cracks along both sides. Three-free, so it is tested as
 * plain numbers; `tunnel-xray.ts` puts the result on the ground.
 *
 * What is baked is LIGHT, not colour: how much brighter or darker the sun leaves each point than flat ground would be, and how
 * cracked it is. The draw MULTIPLIES the ground by it, so sand stays sand and grass stays grass, and nothing has an edge to look
 * drawn on. Once per route at load: per pixel it would be sixty noise reads.
 *
 * Coordinates are the route's own: `s` along it from the mouth, `u` across it, tiles. The noise is a hand-rolled lattice on
 * `hash01`, the same on every machine. Presentation only: the sim's ground does not move.
 */
import { hash01 } from './tunnel-xray-state';

/** Half the drawn width, tiles: past it the ground is untouched. */
export const SOIL_HALF = 1.1;
/** How far the dip runs on past the middle of each shaft, tiles. */
export const SOIL_RUN = 0.75;
/** The darkest the dip itself gets: the sky still lights a hollow (sun to sky is about 4 to 1), and shadows and fog come on top. */
export const SOIL_DARKEST = 0.2;
/** Toward the light the dip is shaded by: the side light's own quarter (`SUN_DIRECTION`), a little lower so a shallow dip reads. */
const SUN = { x: -0.532, y: 0.66, z: 0.532 } as const;

function lattice(x: number, y: number): number {
  return hash01(Math.imul(x, 73856093) ^ Math.imul(y, 19349663));
}

/** Smooth value noise, 0 to 1. */
export function soilNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const f = (t: number): number => t * t * (3 - 2 * t);
  const wx = f(x - ix);
  const wy = f(y - iy);
  const a = lattice(ix, iy) * (1 - wx) + lattice(ix + 1, iy) * wx;
  const b = lattice(ix, iy + 1) * (1 - wx) + lattice(ix + 1, iy + 1) * wx;
  return a * (1 - wy) + b * wy;
}

function rough(x: number, y: number): number {
  return soilNoise(x, y) * 0.55 + soilNoise(x * 2.1 + 7, y * 2.1 + 7) * 0.3 + soilNoise(x * 4.3 + 3, y * 4.3 + 3) * 0.15;
}

function ramp(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Where the middle of the dip wanders to at `s`, tiles off the route: the men below are marked along it too. */
export function soilMiddle(r: number, s: number): number {
  return (soilNoise(s * 0.45, r * 9 + 0.5) - 0.5) * 0.42;
}

/** Everything about the dip at one `s` that does not depend on `u`: a bake asks for it once a column, not once a texel. */
interface Column {
  readonly s: number;
  readonly salt: number;
  readonly mid: number;
  readonly width: number;
  readonly depth: number;
  /** 1 along the route, falling to 0 past its two ends. */
  readonly ends: number;
  /** Per side (u below the middle, above it): where its two long cracks run, in widths, and how whole each is here. */
  readonly near: readonly [number, number];
  readonly nearOn: readonly [number, number];
  readonly far: readonly [number, number];
  readonly farOn: readonly [number, number];
  /** The short cracks: how far along their beat, and whether this one is there on each side. */
  readonly beat: number;
  readonly short: readonly [boolean, boolean];
}

function columnAt(r: number, s: number, length: number): Column {
  const beat = s * 1.15 + soilNoise(s * 0.7, r + 0.5) * 1.5;
  const both = <V>(f: (side: number) => V): readonly [V, V] => [f(0), f(1)];
  return {
    s,
    salt: r * 17,
    mid: soilMiddle(r, s),
    width: 0.26 + 0.26 * soilNoise(s * 0.8, r * 5 + 2.5),
    depth: 0.1 + 0.25 * ramp(0.25, 0.75, soilNoise(s * 0.75 + 3, r * 3 + 0.5)),
    ends: ramp(-0.7, 0.1, Math.min(s, length - s)),
    near: both((side) => 1.45 + (rough(s * 2.6, side * 4 + r * 11) - 0.5) * 1.3),
    nearOn: both((side) => ramp(0.22, 0.4, soilNoise(s * 1.3, side * 3 + r * 7 + 0.5))),
    far: both((side) => 2.1 + (rough(s * 3.4 + 9, side * 6 + r * 13) - 0.5) * 1.5),
    farOn: both((side) => 0.8 * ramp(0.42, 0.55, soilNoise(s * 1.1 + 5, side * 5 + r * 3 + 0.5))),
    beat,
    short: both((side) => lattice(Math.floor(beat), side + r * 2) >= 0.35),
  };
}

function heightIn(c: Column, u: number): number {
  const v = (u - c.mid) / c.width;
  const v2 = v * v;
  // Out here the dip, its shoulders and the rubble in it are all under a hundredth of a texel's light.
  if (v2 > 16) return 0;
  const dip = -c.depth * Math.exp(-0.9 * v2 * v2 - 0.35 * v2);
  const shoulder = 0.05 * Math.exp(-(((Math.abs(v) - 1.75) / 0.45) ** 2));
  const rubble = 0.05 * (rough(c.s * 4.5, u * 4.5 + c.salt) - 0.5) * Math.exp(-0.25 * v2);
  return (dip + shoulder + rubble) * c.ends;
}

function crackIn(c: Column, u: number): number {
  const off = u - c.mid;
  const side = off < 0 ? 0 : 1;
  const v = Math.abs(off) / c.width;
  const t = 0.024 / c.width;
  const line = (at: number, wide: number): number => 1 - ramp(t * wide * 0.3, t * wide, Math.abs(v - at));
  let deep = line(c.near[side], 2.4) * c.nearOn[side] + line(c.far[side], 2) * c.farOn[side];
  if (c.short[side] && v > 0.35 && v < 2) {
    const at = c.beat + (soilNoise(u * 6, Math.floor(c.beat) + 0.5) - 0.5) * 0.25;
    const across = Math.abs(at - Math.floor(at) - 0.5) / 1.15;
    deep += 0.85 * (1 - ramp(0.008, 0.035, across)) * ramp(0.35, 0.8, v) * (1 - ramp(1.2, 2, v));
  }
  return Math.min(1, deep) * c.ends;
}

/** The ground's height against where it lay, tiles: a dip of uneven depth between two low shoulders, and rubble in it. */
export function soilHeight(r: number, s: number, u: number, length: number): number {
  return heightIn(columnAt(r, s, length), u);
}

/** 0 to 1: two broken lines along each side, and short ones between them. */
export function soilCrack(r: number, s: number, u: number, length: number): number {
  return crackIn(columnAt(r, s, length), u);
}

export interface SoilBake {
  readonly width: number;
  readonly height: number;
  /** Light against flat ground's, 1 where nothing changed; row 0 is `u = -SOIL_HALF`, column 0 `s = -SOIL_RUN`. */
  readonly light: Float32Array;
  readonly crack: Float32Array;
}

/**
 * Route `r`'s soil. `tangent(s)` is the route's own direction on the ground at `s` (unit x, z), which turns the sun into the
 * route's frame; `deep` scales the dip's relief (lower light asks for more).
 */
export function bakeSoil(r: number, length: number, tangent: (s: number) => readonly [number, number], deep: number, perTile: number): SoilBake {
  const width = Math.max(2, Math.ceil((length + SOIL_RUN * 2) * perTile));
  const height = Math.max(2, Math.ceil(SOIL_HALF * 2 * perTile));
  const ds = (length + SOIL_RUN * 2) / width;
  const du = (SOIL_HALF * 2) / height;
  const sAt = (i: number): number => -SOIL_RUN + (i + 0.5) * ds;
  const uAt = (j: number): number => -SOIL_HALF + (j + 0.5) * du;
  const h = new Float32Array(width * height);
  const light = new Float32Array(width * height);
  const crack = new Float32Array(width * height);
  const columns = Array.from({ length: width }, (_, i) => columnAt(r, sAt(i), length));
  for (let i = 0; i < width; i++) for (let j = 0; j < height; j++) h[j * width + i] = heightIn(columns[i], uAt(j)) * deep;
  const read = (i: number, j: number): number => h[Math.min(height - 1, Math.max(0, j)) * width + Math.min(width - 1, Math.max(0, i))];
  for (let i = 0; i < width; i++) {
    const [tx, tz] = tangent(sAt(i));
    const ls = SUN.x * tx + SUN.z * tz;
    const lu = -SUN.x * tz + SUN.z * tx;
    for (let j = 0; j < height; j++) {
      const at = j * width + i;
      const gs = (read(i + 1, j) - read(i - 1, j)) / (2 * ds);
      const gu = (read(i, j + 1) - read(i, j - 1)) / (2 * du);
      const lit = Math.max(0, (-gs * ls - gu * lu + SUN.y) / Math.sqrt(1 + gs * gs + gu * gu)) / SUN.y;
      let sun = 1;
      for (let k = 1; k < 7; k++) {
        const t = k * 0.075;
        const rise = read(i + Math.round((ls * t) / ds), j + Math.round((lu * t) / du)) - h[at] - SUN.y * t;
        sun = Math.min(sun, 1 - Math.min(1, Math.max(0, rise * 14)));
      }
      const open = 1 - 0.75 * Math.min(1, Math.max(0, -h[at] / 0.45));
      const v = (0.3 * open + 0.7 * lit * sun) * (0.65 + 0.35 * open);
      // Nothing at the strip's own border, so it has no edge of its own.
      const edge = (1 - ramp(0.92, 1.05, Math.abs(uAt(j)))) * ramp(-0.7, -0.58, Math.min(sAt(i), length - sAt(i)));
      light[at] = 1 + (Math.min(1.45, Math.max(SOIL_DARKEST, v)) - 1) * edge;
      crack[at] = edge > 0 ? crackIn(columns[i], uAt(j)) * edge : 0;
    }
  }
  return { width, height, light, crack };
}
