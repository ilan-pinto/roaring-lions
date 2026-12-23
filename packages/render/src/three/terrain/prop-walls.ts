/**
 * GH-3104: the drawn shapes a prop must not stand in.
 *
 * A low-profile structure (compound wall, fence, sandbags, HESCO) stands on open ground in the DRAW mask
 * (`draw-mask.ts`), so the placer took its tile for a yard. The mesh is far thinner than the tile (a wall is 0.6 m on a
 * 3 m tile), so the test is between drawn rectangles and never between tiles: a prop beside a wall is a village, a
 * prop inside one is the defect.
 */
import { perTileYawFor } from '../units/run-direction';
import type { PropKind } from './prop-role';

/** A rectangle on the ground, tiles. `yawTurns` turns local +x as three.js turns it about +Y. */
export interface GroundRect {
  readonly x: number;
  readonly z: number;
  readonly halfX: number;
  readonly halfZ: number;
  readonly yawTurns: number;
}

/** Tiles of clear ground that count as not touching: a hand's width, 10 cm on a 3 m tile. */
export const HAND_TILES = 0.1 / 3;

/**
 * Half extents, tiles, of each per-tile low piece's mesh at yaw 0, read off its GLB (metres / 3). `prop-walls.test.ts`
 * in `tools/` holds them to the files.
 */
export const LOW_PIECE_HALF: Readonly<Record<string, readonly [number, number]>> = {
  wall: [0.5, 0.1],
  fence: [0.5, 0.08],
  hesco: [0.506, 0.186],
  sandbag_wall: [0.5, 0.119],
  sandbag_post: [0.42, 0.42],
};

/** Half thickness of a compound gate's leaves, tiles (0.55 m). */
const GATE_HALF = 0.092;

/** Ground sizes, tiles, [local x, local z], of the props `prop-place.ts` places (GLB metres / 3). */
export const PROP_FOOTPRINT: Partial<Readonly<Record<PropKind, readonly [number, number]>>> = {
  jersey_barrier: [1.84 / 3, 0.61 / 3],
  water_tank: [1.14 / 3, 1.05 / 3],
  satellite_dish: [0.66 / 3, 0.7 / 3],
  laundry_line: [2.03 / 3, 0.23 / 3],
  tyre_pile: [1.42 / 3, 1.29 / 3],
  rebar: [0.29 / 3, 0.33 / 3],
  wrecked_car: [4.2 / 3, 1.78 / 3],
  round_bale: [1.1 / 3, 1.1 / 3],
  culvert_pipe: [1.09 / 3, 1.7 / 3],
};

/** What `lowPiecesOf` reads; `Sim` satisfies it. */
export interface PieceWorld {
  readonly width: number;
  readonly height: number;
  readonly structureCount: number;
  readonly structures: {
    readonly minX: ArrayLike<number>;
    readonly minY: ArrayLike<number>;
    readonly maxX: ArrayLike<number>;
    readonly maxY: ArrayLike<number>;
    readonly typeIdx: ArrayLike<number>;
  };
  readonly structureTypes: readonly { readonly id: string; readonly lowProfile: boolean; readonly perTile: boolean }[];
}

/**
 * Every low piece the world has ever held, standing or fallen: a fallen wall leaves rubble where it stood, and a prop
 * must not hop back onto it when the terrain is rebuilt. A per-tile piece turns along its run exactly as the renderer
 * turns its mesh (`units/run-direction.ts`).
 */
export function lowPiecesOf(world: PieceWorld): GroundRect[] {
  const st = world.structures;
  const { width, height } = world;
  const layout = new Int32Array(width * height).fill(-1);
  for (let s = 0; s < world.structureCount; s++) layout[st.minY[s] * width + st.minX[s]] = st.typeIdx[s];
  const out: GroundRect[] = [];
  for (let s = 0; s < world.structureCount; s++) {
    const type = world.structureTypes[st.typeIdx[s]];
    if (!type.lowProfile) continue;
    const x = (st.minX[s] + st.maxX[s] + 1) / 2;
    const z = (st.minY[s] + st.maxY[s] + 1) / 2;
    if (!type.perTile) {
      // A gate: as long as its footprint, as thick as its leaves. No shipped map or mission places one today.
      const w = st.maxX[s] - st.minX[s] + 1;
      const d = st.maxY[s] - st.minY[s] + 1;
      out.push({ x, z, halfX: w >= d ? w / 2 : GATE_HALF, halfZ: w >= d ? GATE_HALF : d / 2, yawTurns: 0 });
      continue;
    }
    const [halfX, halfZ] = LOW_PIECE_HALF[type.id] ?? [0.5, 0.5];
    const yaw = perTileYawFor(type.id, (dx, dy) => {
      const nx = st.minX[s] + dx;
      const ny = st.minY[s] + dy;
      return nx >= 0 && ny >= 0 && nx < width && ny < height && layout[ny * width + nx] === st.typeIdx[s];
    });
    out.push({ x, z, halfX, halfZ, yawTurns: yaw / (Math.PI * 2) });
  }
  return out;
}

type Point = readonly [number, number];

function corners(r: GroundRect): Point[] {
  const cos = Math.cos(r.yawTurns * Math.PI * 2);
  const sin = Math.sin(r.yawTurns * Math.PI * 2);
  return (
    [
      [-r.halfX, -r.halfZ],
      [r.halfX, -r.halfZ],
      [r.halfX, r.halfZ],
      [-r.halfX, r.halfZ],
    ] as const
  ).map(([a, b]) => [r.x + a * cos + b * sin, r.z - a * sin + b * cos]);
}

/** Whether some edge of `p` has every corner of `q` strictly on its far side. */
function separates(p: readonly Point[], q: readonly Point[]): boolean {
  for (let i = 0; i < p.length; i++) {
    const [ax, az] = p[i];
    const [bx, bz] = p[(i + 1) % p.length];
    const nx = bz - az;
    const nz = ax - bx;
    let edge = -Infinity;
    for (const [x, z] of p) edge = Math.max(edge, x * nx + z * nz);
    if (q.every(([x, z]) => x * nx + z * nz > edge)) return true;
  }
  return false;
}

function pointToSegment([px, pz]: Point, [ax, az]: Point, [bx, bz]: Point): number {
  const dx = bx - ax;
  const dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(px - ax - t * dx, pz - az - t * dz);
}

/** The clear ground between two rectangles, tiles; 0 when they overlap. */
export function rectGap(a: GroundRect, b: GroundRect): number {
  const p = corners(a);
  const q = corners(b);
  if (!separates(p, q) && !separates(q, p)) return 0;
  let gap = Infinity;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      gap = Math.min(gap, pointToSegment(p[i], q[j], q[(j + 1) % 4]), pointToSegment(q[i], p[j], p[(j + 1) % 4]));
    }
  }
  return gap;
}

/** The upright box round a rectangle: its centre and half extents. */
export interface Box {
  readonly x: number;
  readonly z: number;
  readonly ex: number;
  readonly ez: number;
}

export function boxOf(r: GroundRect): Box {
  const c = Math.abs(Math.cos(r.yawTurns * Math.PI * 2));
  const s = Math.abs(Math.sin(r.yawTurns * Math.PI * 2));
  return { x: r.x, z: r.z, ex: r.halfX * c + r.halfZ * s, ez: r.halfX * s + r.halfZ * c };
}

/**
 * Whether two rectangles come within `margin` of each other. Their boxes settle most pairs, and the search asks this
 * many thousands of times, so a caller that holds a box passes it.
 */
export function rectsTouch(
  a: GroundRect,
  b: GroundRect,
  margin: number = HAND_TILES,
  boxA: Box = boxOf(a),
  boxB: Box = boxOf(b)
): boolean {
  if (Math.abs(boxA.x - boxB.x) >= boxA.ex + boxB.ex + margin) return false;
  if (Math.abs(boxA.z - boxB.z) >= boxA.ez + boxB.ez + margin) return false;
  return rectGap(a, b) < margin;
}

/** The tiles a rectangle lies on, as `z * width + x`; tiles off the map are left out. */
export function tilesUnder(r: GroundRect, width: number, height: number): Set<number> {
  const out = new Set<number>();
  const cos = Math.cos(r.yawTurns * Math.PI * 2);
  const sin = Math.sin(r.yawTurns * Math.PI * 2);
  const nx = Math.max(1, Math.ceil((r.halfX * 2) / 0.1));
  const nz = Math.max(1, Math.ceil((r.halfZ * 2) / 0.1));
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nz; j++) {
      // Pulled in a hair, so a piece exactly one tile long does not claim its neighbours.
      const a = (i / nx - 0.5) * r.halfX * 1.998;
      const b = (j / nz - 0.5) * r.halfZ * 1.998;
      const tx = Math.floor(r.x + a * cos + b * sin);
      const tz = Math.floor(r.z - a * sin + b * cos);
      if (tx >= 0 && tz >= 0 && tx < width && tz < height) out.add(tz * width + tx);
    }
  }
  return out;
}
