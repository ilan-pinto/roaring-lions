/**
 * GH-3187: the cut cliffs drawn through the field of `cliff-round.ts` (a map's `land.outline`).
 *
 * `pushCliffTile` cuts a tile on its straight lines, as on every map without the key. Then every vertex it made is moved by the
 * field. Where the rock has moved in from its tile's line, the open ground is carried in to its foot (`pushRoundFloor`).
 */
import { WORLD_PER_LEVEL } from './shared';
import { readShift, ridgeRoundField, roundFrom, ROUND_STEPS, sameBytes, SHIFT, type RoundField, type RoundStrength } from './cliff-round';
import { smoothLevel, smoothLightNormal, SURFACE_SUBDIVISIONS, type TerrainSurface } from './surface';
import type { TerrainInput } from './types';
import type { TileSink } from './tiled-mesh';

/** What stands at the ground's height moves up and down with it, and nothing does that stands this far over it, in WORLD units. */
export const BEND_FOLLOW = 0.25;
/** The carried-in ground runs on this far under the rock, in tiles, and lies this much lower there, in WORLD units. */
export const BEND_UNDER = 0.15;
/** The same under a `swept` outline: its line is nearer the blocks' own straight sides, and less ground has to reach under them. */
export const BEND_UNDER_SWEPT = 0.1;
export const BEND_UNDER_SINK = 0.03;

/** Each surface's field. A surface is made once and never written, so it stands for the terraces, levels and mounds on it. */
const FIELDS = new WeakMap<TerrainSurface, { readonly decor: Uint8Array; readonly strength: RoundStrength; readonly field: RoundField | null }>();

/**
 * The field of a map's rock (`ridgeRoundField`), or null where its outline does not curve. Kept with the surface (GH-3348):
 * one rebuild asks for it five times, and each time the whole map was read again to find that nothing had moved.
 */
export function cliffRoundField(input: TerrainInput, surface: TerrainSurface): RoundField | null {
  if (input.cliffsRound === undefined || input.decor === null || surface.levels === null) return null;
  const had = FIELDS.get(surface);
  if (had !== undefined && had.decor === input.decor && had.strength === input.cliffsRound) return had.field;
  const field = ridgeRoundField({ decor: input.decor, terrace: surface.terrace, levels: surface.levels, mounds: surface.humps?.mask ?? null, width: input.width, height: input.height }, input.cliffsRound);
  FIELDS.set(surface, { decor: input.decor, strength: input.cliffsRound, field });
  return field;
}

/** Where a thing at `(x, y, z)` stands once the field has moved it: what stands at the ground's height keeps to the ground. */
export function bendPoint(f: RoundField, surface: TerrainSurface, x: number, y: number, z: number): [number, number, number] {
  readShift(f, x, z);
  const dx = SHIFT[0] as number;
  const dz = SHIFT[1] as number;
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
    readShift(f, x + e, z);
    const ex = SHIFT[0] as number;
    const ez = SHIFT[1] as number;
    readShift(f, x - e, z);
    const a = 1 + (ex - (SHIFT[0] as number)) / (2 * e);
    const c = (ez - (SHIFT[1] as number)) / (2 * e);
    readShift(f, x, z + e);
    const sx = SHIFT[0] as number;
    const sz = SHIFT[1] as number;
    readShift(f, x, z - e);
    const b = (sx - (SHIFT[0] as number)) / (2 * e);
    const d = 1 + (sz - (SHIFT[1] as number)) / (2 * e);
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

/** `bareState`, kept with the field: it reads the rock alone, so a building that falls asks for it again only beside itself (GH-3389). */
function bareStates(f: RoundField, mask: Uint8Array, x: number, y: number): Uint8Array | null {
  const kept = f.bare;
  if (kept.mask === null || !sameBytes(kept.mask, mask)) {
    kept.mask = mask.slice();
    kept.tiles.clear();
  }
  const t = y * f.width + x;
  let state = kept.tiles.get(t);
  if (state === undefined) kept.tiles.set(t, (state = bareState(f, mask, x, y)));
  return state;
}

/** Which points of cut tile `(x, y)` the rock has moved off (`roundBare`), or null where it stands on them all. */
function bareState(f: RoundField, mask: Uint8Array, x: number, y: number): Uint8Array | null {
  const half = 2 * SURFACE_SUBDIVISIONS;
  const under = f.swept ? BEND_UNDER_SWEPT : BEND_UNDER;
  // Twice as fine as the pieces: 0 rock, 1 within the margin, 2 bare.
  const state = new Uint8Array((half + 1) * (half + 1));
  // A hair inside the tile, so a point on its line reads this tile and not the next.
  const along = (from: number, i: number): number => Math.min(from + 1 - 1e-6, Math.max(from + 1e-6, from + i / half));
  let any = false;
  for (let j = 0; j <= half; j++) {
    for (let i = 0; i <= half; i++) {
      const bare = roundBare(f, mask, along(x, i), along(y, j));
      if (bare) any = true;
      state[j * (half + 1) + i] = bare ? 2 : 0;
    }
  }
  // Most tiles show none: the margin's eight looks a point are for those that do.
  if (!any) return null;
  for (let j = 0; j <= half; j++) {
    for (let i = 0; i <= half; i++) {
      const at = j * (half + 1) + i;
      for (let k = 0; k < 8 && state[at] === 0; k++) {
        const a = (k * Math.PI) / 4;
        if (roundBare(f, mask, along(x, i) + under * Math.cos(a), along(y, j) + under * Math.sin(a))) state[at] = 1;
      }
    }
  }
  return state;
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
  const state = bareStates(f, mask, x, y);
  // Most tiles show none.
  if (state === null) return;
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
