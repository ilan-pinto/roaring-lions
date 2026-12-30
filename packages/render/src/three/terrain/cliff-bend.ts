/**
 * GH-3187: the cut cliffs drawn through the field of `cliff-round.ts` (a map's `land.outline`).
 *
 * `pushCliffTile` cuts a tile on its straight lines, as on every map without the key. Then every vertex it made is moved by the
 * field. Where the rock has moved in from its tile's line, the open ground is carried in to its foot (`pushRoundFloor`).
 */
import { DECOR_RIDGE, WORLD_PER_LEVEL } from './shared';
import { buildRoundField, roundFrom, roundShift, ROUND_STEPS, type RoundField } from './cliff-round';
import { isTerrace, smoothLevel, smoothLightNormal, SURFACE_SUBDIVISIONS, type TerrainSurface } from './surface';
import type { TerrainInput } from './types';
import type { TileSink } from './tiled-mesh';

/** What stands at the ground's height moves up and down with it, and nothing does that stands this far over it, in WORLD units. */
export const BEND_FOLLOW = 0.25;
/** The carried-in ground runs on this far under the rock, in tiles, and lies this much lower there, in WORLD units. */
export const BEND_UNDER = 0.15;
export const BEND_UNDER_SINK = 0.03;

/**
 * The field of a map's cut rock, or null where none of it may move. What stays still: the map's border, a building, rock that
 * is not cut (a smooth summit, a one-tile mound, a plain top behind the cliffs), and a side with no drop.
 */
export function cliffRoundField(input: TerrainInput, surface: TerrainSurface, mask: Uint8Array, levels: Uint8Array): RoundField | null {
  if (input.cliffsRound === undefined || input.decor === null) return null;
  const { width, height, decor } = input;
  const rock = new Uint8Array(width * height);
  const still = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      const terrace = isTerrace(surface, x, y);
      if (decor[t] === DECOR_RIDGE && terrace) rock[t] = 1;
      if (mask[t] === 0 && (terrace || decor[t] === DECOR_RIDGE)) still[t] = 1;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      if (rock[t] !== 0) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || rock[ny * width + nx] === 0) continue;
        if ((levels[ny * width + nx] as number) - (levels[t] as number) < 1) still[t] = 1;
      }
    }
  }
  return buildRoundField(rock, width, height, input.cliffsRound, still);
}

/** Where a thing at `(x, y, z)` stands once the field has moved it: what stands at the ground's height keeps to the ground. */
export function bendPoint(f: RoundField, surface: TerrainSurface, x: number, y: number, z: number): [number, number, number] {
  const [dx, dz] = roundShift(f, x, z);
  if (dx === 0 && dz === 0) return [x, y, z];
  const under = smoothLevel(surface, x, z) * WORLD_PER_LEVEL;
  const follow = Math.max(0, Math.min(1, 1 - (y - under) / BEND_FOLLOW));
  return [x + dx, follow > 0 ? y + follow * (smoothLevel(surface, x + dx, z + dz) * WORLD_PER_LEVEL - under) : y, z + dz];
}

/** Every vertex of `sink` from number `from` on, moved by the field: places, the heights at the ground, and normals. */
export function bendVertices(sink: TileSink, from: number, f: RoundField, surface: TerrainSurface): void {
  const P = sink.positions;
  const N = sink.normals as number[];
  const e = 0.5 / ROUND_STEPS;
  for (let i = from * 3; i < P.length; i += 3) {
    const x = P[i] as number;
    const z = P[i + 2] as number;
    const [bx, by, bz] = bendPoint(f, surface, x, P[i + 1] as number, z);
    if (bx === x && bz === z) continue;
    P[i] = bx;
    P[i + 1] = by;
    P[i + 2] = bz;
    const nx = N[i] as number;
    const nz = N[i + 2] as number;
    if (nx === 0 && nz === 0) continue;
    // A normal turns by the field's own slope, inverted and turned over.
    const [ex, ez] = roundShift(f, x + e, z);
    const [wx, wz] = roundShift(f, x - e, z);
    const [sx, sz] = roundShift(f, x, z + e);
    const [mx, mz] = roundShift(f, x, z - e);
    const a = 1 + (ex - wx) / (2 * e);
    const b = (sx - mx) / (2 * e);
    const c = (ez - wz) / (2 * e);
    const d = 1 + (sz - mz) / (2 * e);
    const det = Math.max(1e-3, a * d - b * c);
    const qx = (d * nx - c * nz) / det;
    const qz = (a * nz - b * nx) / det;
    // Only the turn is kept: how steep the face stands is its own.
    const k = Math.hypot(nx, nz) / (Math.hypot(qx, qz) || 1);
    N[i] = qx * k;
    N[i + 2] = qz * k;
  }
}

/** Whether `(x, z)` of a cut tile is open ground carried in, because the rock that stood there has moved away. */
export function roundBare(f: RoundField, mask: Uint8Array, x: number, z: number): boolean {
  const [qx, qz] = roundFrom(f, x, z);
  const tx = Math.floor(qx);
  const ty = Math.floor(qz);
  if (tx < 0 || ty < 0 || tx >= f.width || ty >= f.height) return false;
  return mask[ty * f.width + tx] === 0;
}

/**
 * The open ground carried in over cut tile `(x, y)` to the foot of rock that has moved in from the tile's line: the pieces of
 * the ground's own field (which runs on under every terrace) that show, and a margin under the rock. The pieces and the
 * light are the open tiles' own, so no line shows where the two meet.
 */
export function pushRoundFloor(sink: TileSink, f: RoundField, mask: Uint8Array, surface: TerrainSurface, x: number, y: number, color: readonly [number, number, number], up: number): void {
  if (f.live[y * f.width + x] === 0) return;
  const n = SURFACE_SUBDIVISIONS;
  const half = 2 * n;
  // Twice as fine as the pieces: 0 rock, 1 within the margin, 2 bare.
  const state: number[] = [];
  let any = false;
  for (let j = 0; j <= half; j++) {
    for (let i = 0; i <= half; i++) {
      // A hair inside the tile, so a point on its line reads this tile and not the next.
      const px = Math.min(x + 1 - 1e-6, Math.max(x + 1e-6, x + i / half));
      const pz = Math.min(y + 1 - 1e-6, Math.max(y + 1e-6, y + j / half));
      let v = 0;
      if (roundBare(f, mask, px, pz)) v = 2;
      else {
        for (let k = 0; k < 8 && v === 0; k++) {
          const a = (k * Math.PI) / 4;
          if (roundBare(f, mask, px + BEND_UNDER * Math.cos(a), pz + BEND_UNDER * Math.sin(a))) v = 1;
        }
      }
      if (v === 2) any = true;
      state.push(v);
    }
  }
  if (!any) return;
  const P = sink.positions;
  const C = sink.colors;
  const N = sink.normals as number[];
  const W = sink.wallAlbedo as number[];
  const U = sink.groundUv as number[];
  const at = new Map<number, number>();
  const vertex = (i: number, j: number): number => {
    const key = j * (n + 1) + i;
    const had = at.get(key);
    if (had !== undefined) return had;
    const px = x + i / n;
    const pz = y + j / n;
    const id = P.length / 3;
    const sunk = state[2 * j * (half + 1) + 2 * i] === 2 || i === 0 || j === 0 || i === n || j === n ? 0 : BEND_UNDER_SINK;
    P.push(px, smoothLevel(surface, px, pz) * WORLD_PER_LEVEL - sunk, pz);
    C.push(color[0], color[1], color[2]);
    const nrm = smoothLightNormal(surface, px, pz);
    N.push(nrm[0], nrm[1], nrm[2]);
    W.push(up);
    U.push(px, pz);
    at.set(key, id);
    return id;
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let shows = false;
      for (let b = 0; b <= 2 && !shows; b++) for (let a = 0; a <= 2; a++) if ((state[(2 * j + b) * (half + 1) + 2 * i + a] as number) > 0) shows = true;
      if (!shows) continue;
      const a = vertex(i, j);
      const b = vertex(i + 1, j);
      const c = vertex(i + 1, j + 1);
      const d = vertex(i, j + 1);
      sink.indices.push(a, c, b, a, d, c);
    }
  }
}
