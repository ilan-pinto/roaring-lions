// Can the player SEE the fight? (GH-416, docs/campaign/ground-ladder.md "Keep the fight visible")
//
// The lead, 6 Oct: "Wadi Halam IV is too dense; I can't see the fight. Maps should be wide
// enough so the user can see the fight; most of it should not be eaten by a building."
//
// WHAT IS MEASURED. For every campaign map, the FIGHT TILES are the passable tiles a mission
// actually fights over: every tile within `NEAR_OBJECTIVE` of an objective's target (a zone's
// rectangle, a marker, or the placements an objective's tag names), plus a three-tile-wide
// corridor along every MAIN ROUTE -- the foot flow-field path from the player's start to each
// objective, and from each wave's spawn to where the wave is sent. A fight tile is HIDDEN when
// a building's drawn mesh covers more than half of a rifleman standing at its centre, as the
// default camera sees him. The share that is not hidden is the map's VISIBLE SHARE.
//
// WHY THE REAL MESH AND NOT THE FOOTPRINT. Until the lead's ruling of 7 Oct a building drew
// its shipped GLB at the footprint's centre at a FIXED size, so a house was 4.26 x 3.71 tiles in
// plan and 4.24 world units tall whatever its footprint said, and on Wadi Halam IV's 3x3 house
// blocks the one-tile lane was INSIDE the next house's mesh. Since that ruling the renderer fits
// each mesh to its footprint (`units/building-fit.ts`, `stretch` with a 1.2-unit height floor),
// but a fitted mesh is still not its footprint: the roof parapet, the stairwell and the height
// all throw a silhouette over the ground behind it. So the occluders here are the shipped
// `art/meshes/buildings/<type>.glb` triangles, read with @gltf-transform, scaled by the
// renderer's own `MESH_SCALE` AND its own `buildingFitScale` (imported, so the instrument and the
// renderer cannot draw different rules), rasterised at that per-axis scale, and placed the way
// the renderer places them. `--fit=off` measures the old shipped size.
//
// WHY THE REAL CAMERA. The view direction is `camera.ts`'s `VIEW_DIRECTION`, imported, not
// re-derived. The camera is ORTHOGRAPHIC, so whether a point is hidden depends only on that
// direction and never on zoom or pan: "at default zoom" and "at any zoom" are the same answer.
//
// THE TEST. For each building, every triangle is projected onto the screen plane (right/up
// axes perpendicular to `VIEW_DIRECTION`) and rasterised at `RASTER_RES` world units, keeping
// the NEAREST depth per cell. A body point is hidden by that building when its own screen
// position falls in a covered cell whose nearest depth is in front of the point -- i.e. the ray
// from the point to the camera meets the mesh. This is the occlusion silhouette's question
// (`units/silhouette.ts` outlines a unit the depth buffer has covered) asked of a standing
// rifleman, without a browser.
//
// What it deliberately does NOT count: rock ridges (`^`), decor and props. The rule is about
// buildings; a ridge that hides a valley is the map's relief doing its job.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO, type Node as GltfNode } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

import { parseMap, type MapJson, type ParsedMap } from '../../packages/data/src/index';
import { FlowField, DIR_DX, DIR_DY, DIR_NONE } from '../../packages/sim/src/flowfield';
import { VIEW_DIRECTION } from '../../packages/render/src/three/camera';
import { MESH_SCALE } from '../../packages/render/src/three/units/mesh-anim';
import { groundWorldY, tileGroundWorldY } from '../../packages/render/src/three/ground-height';
import {
  DEFAULT_BUILDING_FIT,
  buildingFitScale,
  type BuildingFit,
  type FitScale,
} from '../../packages/render/src/three/units/building-fit';
import { campaignMissions } from './map_distinctness';
import { isMain } from '../is-main.mjs';

export const ROOT = join(import.meta.dirname, '..', '..');
const readJson = (p: string) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

/**
 * THE FLOOR. At least this share of a campaign map's fight tiles must be visible.
 *
 * Why 0.84, and not the 0.60-0.70 the brief opened with. The one human judgement on record is
 * the lead's: on Wadi Halam IV as it shipped before GH-416 he "can't see the fight". It reads
 * 0.741 here. A floor at or under 0.74 passes the very map that raised the issue, so the 60-70%
 * band cannot be the line: "most of it" has to mean more than a bare majority.
 *
 * Where above 0.74. Measured on main (62a7f3d3), the 26 campaign maps fall in two groups with an
 * empty gap between them: seven at 0.457-0.806 (each a town or a village: Beit Sahwan III, Khan
 * Rafid I and III, Deir Amun III, Wadi Halam IV and V, Qarn Hadid III) and nineteen at 0.873 and
 * above. The floor sits mid-gap, as map_distinctness.ts puts FEATURE_GATE between its two
 * populations. And it is the one value that does not depend on this instrument's free
 * parameters: re-run with NEAR_OBJECTIVE 3 or 5 and HIDDEN_BODY_SHARE 0.2 or 0.5 (four
 * settings), the worst open map reads 0.849-0.873 and the best dense one 0.747-0.806, so 0.84
 * gives every map the same verdict under all four. 0.85 does not (deir_amun reads 0.849 at
 * 3/0.2), and 0.80 does not (Wadi Halam V and Qarn Hadid III read 0.806 at 5/0.5 and 0.710-0.788
 * elsewhere). A floor whose verdict flips when a parameter moves is a fitted number.
 *
 * In words: no more than about one fight tile in six behind a building.
 */
export const VISIBLE_FLOOR = 0.84;

/** Tiles (Chebyshev) around an objective's target that count as where it is fought. */
export const NEAR_OBJECTIVE = 5;
/** Tiles either side of a main-route path that count as the route (a 3-wide corridor). */
export const ROUTE_HALF_WIDTH = 1;
/** A fight tile is hidden when MORE than this share of the rifleman's body samples are. */
export const HIDDEN_BODY_SHARE = 0.5;
/** Screen-plane raster cell, world units. A rifleman is ~0.25 wide, so 0.05 is 5 cells across. */
export const RASTER_RES = 0.05;

/**
 * The rifleman: 1.67 m on a 3 m tile (`MESH_UNITS_PER_TILE`) is 0.56 world units tall, and
 * about 0.25 across. Sampled 3 across x 5 up, in the screen's own right axis.
 */
const BODY_HEIGHTS = [0.08, 0.19, 0.3, 0.41, 0.52];
const BODY_LATERAL = [-0.1, 0, 0.1];

// --- screen basis --------------------------------------------------------------------------
// V points from the scene toward the camera. R and U complete an orthonormal basis of the
// screen plane; their signs do not matter, only that every projection uses the same ones.
const V: readonly [number, number, number] = [VIEW_DIRECTION.x, VIEW_DIRECTION.y, VIEW_DIRECTION.z];
const R: readonly [number, number, number] = (() => {
  // right = forward x worldUp, forward = -V
  const x = V[2];
  const z = -V[0];
  const n = Math.hypot(x, z);
  return [x / n, 0, z / n] as const;
})();
const U: readonly [number, number, number] = [
  V[1] * R[2] - V[2] * R[1],
  V[2] * R[0] - V[0] * R[2],
  V[0] * R[1] - V[1] * R[0],
];
const dot = (a: readonly number[], x: number, y: number, z: number) => a[0] * x + a[1] * y + a[2] * z;

/** One building type's silhouette on the screen plane, origin at the mesh's own origin. */
export interface Occluder {
  type: string;
  u0: number;
  v0: number;
  cols: number;
  rows: number;
  /** Nearest (largest toward-camera) depth per cell; -Infinity where the mesh is absent. */
  depth: Float32Array;
  /** The type's max depth anywhere, for a cheap reject. */
  dMax: number;
  /** Plan extent of the mesh along game x and game y, world units (= tiles). */
  planW: number;
  planD: number;
  /** Height of the mesh, world units. */
  planH: number;
}

/** Triangles of a GLB's default scene in WORLD units (MESH_SCALE applied), flat xyz triples. */
async function readTriangles(path: string): Promise<Float32Array[]> {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(path);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const out: Float32Array[] = [];
  const visit = (node: GltfNode) => {
    const mesh = node.getMesh();
    if (mesh) {
      const m = node.getWorldMatrix();
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        if (!pos) continue;
        const idx = prim.getIndices();
        const n = idx ? idx.getCount() : pos.getCount();
        const tri = new Float32Array(n * 3);
        const p = [0, 0, 0];
        for (let i = 0; i < n; i++) {
          pos.getElement(idx ? idx.getScalar(i) : i, p);
          const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
          const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
          const z = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
          tri[i * 3] = x * MESH_SCALE;
          tri[i * 3 + 1] = y * MESH_SCALE;
          tri[i * 3 + 2] = z * MESH_SCALE;
        }
        out.push(tri);
      }
    }
    for (const c of node.listChildren()) visit(c);
  };
  for (const n of scene.listChildren()) visit(n);
  return out;
}

/** Rasterise a set of world-space triangles onto the screen plane, nearest depth per cell. */
export function rasterise(type: string, tris: Float32Array[]): Occluder {
  let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity, dMax = -Infinity;
  let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const t of tris)
    for (let i = 0; i < t.length; i += 3) {
      xMin = Math.min(xMin, t[i]);
      xMax = Math.max(xMax, t[i]);
      zMin = Math.min(zMin, t[i + 2]);
      zMax = Math.max(zMax, t[i + 2]);
      yMin = Math.min(yMin, t[i + 1]);
      yMax = Math.max(yMax, t[i + 1]);
      const u = dot(R, t[i], t[i + 1], t[i + 2]);
      const v = dot(U, t[i], t[i + 1], t[i + 2]);
      const d = dot(V, t[i], t[i + 1], t[i + 2]);
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
      if (d > dMax) dMax = d;
    }
  const cols = Math.max(1, Math.ceil((uMax - uMin) / RASTER_RES) + 1);
  const rows = Math.max(1, Math.ceil((vMax - vMin) / RASTER_RES) + 1);
  const depth = new Float32Array(cols * rows).fill(-Infinity);
  for (const t of tris)
    for (let i = 0; i < t.length; i += 9) {
      const pu = [0, 0, 0], pv = [0, 0, 0], pd = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const x = t[i + 3 * k], y = t[i + 3 * k + 1], z = t[i + 3 * k + 2];
        pu[k] = (dot(R, x, y, z) - uMin) / RASTER_RES;
        pv[k] = (dot(U, x, y, z) - vMin) / RASTER_RES;
        pd[k] = dot(V, x, y, z);
      }
      const area = (pu[1] - pu[0]) * (pv[2] - pv[0]) - (pu[2] - pu[0]) * (pv[1] - pv[0]);
      if (Math.abs(area) < 1e-9) continue;
      const c0 = Math.max(0, Math.floor(Math.min(pu[0], pu[1], pu[2])));
      const c1 = Math.min(cols - 1, Math.ceil(Math.max(pu[0], pu[1], pu[2])));
      const r0 = Math.max(0, Math.floor(Math.min(pv[0], pv[1], pv[2])));
      const r1 = Math.min(rows - 1, Math.ceil(Math.max(pv[0], pv[1], pv[2])));
      for (let r = r0; r <= r1; r++)
        for (let c = c0; c <= c1; c++) {
          // cell centre in raster units
          const x = c, y = r;
          const w0 = ((pu[1] - x) * (pv[2] - y) - (pu[2] - x) * (pv[1] - y)) / area;
          const w1 = ((pu[2] - x) * (pv[0] - y) - (pu[0] - x) * (pv[2] - y)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
          const d = w0 * pd[0] + w1 * pd[1] + w2 * pd[2];
          const k = r * cols + c;
          if (d > depth[k]) depth[k] = d;
        }
    }
  return { type, u0: uMin, v0: vMin, cols, rows, depth, dMax, planW: xMax - xMin, planD: zMax - zMin, planH: yMax - yMin };
}

const occluderCache = new Map<string, Occluder | null>();
const triangleCache = new Map<string, Float32Array[] | null>();
const perTileTypes = new Set(
  Object.values((readJson('data/structures.json') as { types: Record<string, { id: string; per_tile?: boolean }> }).types)
    .filter((t) => t.per_tile === true)
    .map((t) => t.id)
);

async function trianglesFor(type: string): Promise<Float32Array[] | null> {
  if (triangleCache.has(type)) return triangleCache.get(type) ?? null;
  let tris: Float32Array[] | null;
  try {
    tris = await readTriangles(join(ROOT, 'art/meshes/buildings', `${type}.glb`));
  } catch {
    tris = null;
  }
  triangleCache.set(type, tris);
  return tris;
}

/** The standing mesh of a structure type, or null for a type that ships no GLB. `scale` is
 *  the per-axis fit (`units/building-fit.ts`), applied about the mesh origin before
 *  rasterising, so an anisotropic fit is measured exactly rather than approximated. */
export async function occluderFor(type: string, scale: FitScale = { sx: 1, sy: 1, sz: 1 }): Promise<Occluder | null> {
  const key = `${type}|${scale.sx}|${scale.sy}|${scale.sz}`;
  if (occluderCache.has(key)) return occluderCache.get(key) ?? null;
  const tris = await trianglesFor(type);
  let occ: Occluder | null = null;
  if (tris) {
    const scaled =
      scale.sx === 1 && scale.sy === 1 && scale.sz === 1
        ? tris
        : tris.map((t) => {
            const o = new Float32Array(t.length);
            for (let i = 0; i < t.length; i += 3) {
              o[i] = t[i] * scale.sx;
              o[i + 1] = t[i + 1] * scale.sy;
              o[i + 2] = t[i + 2] * scale.sz;
            }
            return o;
          });
    occ = rasterise(type, scaled);
  }
  occluderCache.set(key, occ);
  return occ;
}

/** One placed building: its type's silhouette, shifted to where the renderer stands it. */
interface Placed {
  occ: Occluder;
  ou: number;
  ov: number;
  od: number;
  uLo: number;
  uHi: number;
  vLo: number;
  vHi: number;
  /** Structure index in the parsed map. */
  s: number;
  /** Uniform scale about the mesh origin applied at lookup. Always 1 now: a fit is baked into
   *  the occluder itself (`occluderFor`'s `scale`), so it can be anisotropic. */
  k: number;
}


/** Every building as the renderer places it: footprint centre, ground height there, MESH_SCALE,
 *  and `buildingFitScale` under `fit` -- by default the renderer's own default. */
export async function placeBuildings(map: ParsedMap, fit: BuildingFit = DEFAULT_BUILDING_FIT): Promise<Placed[]> {
  const out: Placed[] = [];
  for (let s = 0; s < map.structures.length; s++) {
    const st = map.structures[s];
    const shipped = await occluderFor(st.type);
    if (!shipped) continue;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const t of st.tiles) {
      const x = t % map.width, y = Math.floor(t / map.width);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    // footprintCentre (units/footprint.ts): (min + max + 1) / 2, max inclusive.
    const cx = (minX + maxX + 1) / 2;
    const cy = (minY + maxY + 1) / 2;
    const scale = buildingFitScale(shipped.planW, shipped.planD, shipped.planH, maxX - minX + 1, maxY - minY + 1, fit, perTileTypes.has(st.type));
    const occ = (await occluderFor(st.type, scale)) ?? shipped;
    const wy = groundWorldY(map.elevation, map.width, map.height, cx, cy);
    // per_tile runs (walls, fences) are turned a quarter by the renderer to follow their
    // neighbours; both are under 0.6 world units tall and nearly square in plan at the scale
    // that matters here, so the turn is not modelled.
    const ou = dot(R, cx, wy, cy);
    const ov = dot(U, cx, wy, cy);
    const od = dot(V, cx, wy, cy);
    const k = 1;
    out.push({
      occ,
      ou,
      ov,
      od,
      uLo: ou + occ.u0 * k,
      uHi: ou + (occ.u0 + occ.cols * RASTER_RES) * k,
      vLo: ov + occ.v0 * k,
      vHi: ov + (occ.v0 + occ.rows * RASTER_RES) * k,
      s,
      k,
    });
  }
  return out;
}

function pointHidden(placed: readonly Placed[], x: number, y: number, z: number): boolean {
  const u = dot(R, x, y, z);
  const v = dot(U, x, y, z);
  const d = dot(V, x, y, z);
  for (const p of placed) {
    if (u < p.uLo || u >= p.uHi || v < p.vLo || v >= p.vHi) continue;
    if (p.od + p.occ.dMax * p.k <= d) continue;
    const c = Math.floor(((u - p.ou) / p.k - p.occ.u0) / RASTER_RES + 0.5);
    const r = Math.floor(((v - p.ov) / p.k - p.occ.v0) / RASTER_RES + 0.5);
    if (c < 0 || r < 0 || c >= p.occ.cols || r >= p.occ.rows) continue;
    if (p.od + p.occ.depth[r * p.occ.cols + c] * p.k > d + 1e-4) return true;
  }
  return false;
}

/** Every building that hides a point, by structure index (design tooling: lets a caller ask
 *  "what if this one were lower" without re-rasterising). */
export function occludersOf(placed: readonly Placed[], x: number, y: number, z: number): number[] {
  const u = dot(R, x, y, z);
  const v = dot(U, x, y, z);
  const d = dot(V, x, y, z);
  const out: number[] = [];
  for (const p of placed) {
    if (u < p.uLo || u >= p.uHi || v < p.vLo || v >= p.vHi) continue;
    if (p.od + p.occ.dMax * p.k <= d) continue;
    const c = Math.floor(((u - p.ou) / p.k - p.occ.u0) / RASTER_RES + 0.5);
    const r = Math.floor(((v - p.ov) / p.k - p.occ.v0) / RASTER_RES + 0.5);
    if (c < 0 || r < 0 || c >= p.occ.cols || r >= p.occ.rows) continue;
    if (p.od + p.occ.depth[r * p.occ.cols + c] * p.k > d + 1e-4) out.push(p.s);
  }
  return out;
}

/** The rifleman's body sample points at tile (tx, ty), world xyz triples. */
export function bodySamples(map: ParsedMap, tx: number, ty: number): [number, number, number][] {
  const cx = tx + 0.5, cz = ty + 0.5;
  const g = tileGroundWorldY(map.elevation, map.width, map.height, tx, ty);
  const out: [number, number, number][] = [];
  for (const h of BODY_HEIGHTS) for (const l of BODY_LATERAL) out.push([cx + R[0] * l, g + h, cz + R[2] * l]);
  return out;
}

/** Share of a rifleman standing at tile (tx, ty)'s centre that buildings hide, 0..1. */
export function bodyHiddenShare(map: ParsedMap, placed: readonly Placed[], tx: number, ty: number): number {
  const cx = tx + 0.5, cz = ty + 0.5;
  const g = tileGroundWorldY(map.elevation, map.width, map.height, tx, ty);
  let hidden = 0, n = 0;
  for (const h of BODY_HEIGHTS)
    for (const l of BODY_LATERAL) {
      n++;
      if (pointHidden(placed, cx + R[0] * l, g + h, cz + R[2] * l)) hidden++;
    }
  return hidden / n;
}

// --- the fight tiles ------------------------------------------------------------------------

interface Mission {
  id: string;
  map: { file: string; player_start?: readonly number[] };
  objectives?: readonly { id: string; type: string; target?: string }[];
  enemy?: {
    garrison?: readonly { tag?: string; at?: readonly number[]; marker?: string }[];
    waves?: readonly { to?: string; units?: readonly { from?: string }[] }[];
  };
  starting_force?: readonly { tag?: string; at?: readonly number[]; marker?: string }[];
}

export type Rect = [number, number, number, number];

/** An objective's target as rectangles on the map (a point is a 1x1 rect). */
function targetRects(mission: Mission, map: ParsedMap, target: string): Rect[] {
  if (map.zones[target]) return [map.zones[target]];
  if (map.markers[target]) {
    const [x, y] = map.markers[target];
    return [[Math.floor(x), Math.floor(y), 1, 1]];
  }
  const out: Rect[] = [];
  const places = [...(mission.enemy?.garrison ?? []), ...(mission.starting_force ?? [])];
  for (const p of places) {
    if (p.tag !== target) continue;
    const at = p.at ?? (p.marker ? map.markers[p.marker] : undefined);
    if (at) out.push([Math.floor(at[0]), Math.floor(at[1]), 1, 1]);
  }
  return out;
}

export function nearestOpen(map: ParsedMap, x: number, y: number): [number, number] | null {
  for (let r = 0; r < 8; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const tx = x + dx, ty = y + dy;
        if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) continue;
        if (map.blocked[ty * map.width + tx] === 0) return [tx, ty];
      }
  return null;
}

/** The foot path a flow field gives from (sx, sy) to (gx, gy), tile indices, or [] if none. */
export function footPath(map: ParsedMap, s: [number, number], g: [number, number]): number[] {
  const f = new FlowField(map.width, map.height);
  f.compute(map.blocked, map.elevation, g[0], g[1]);
  const out: number[] = [];
  let x = s[0], y = s[1];
  for (let i = 0; i < map.width * map.height; i++) {
    out.push(y * map.width + x);
    if (x === g[0] && y === g[1]) return out;
    const d = f.dirs[y * map.width + x];
    if (d === DIR_NONE) return [];
    x += DIR_DX[d];
    y += DIR_DY[d];
  }
  return [];
}

export const rectCentre = (r: Rect): [number, number] => [
  Math.floor(r[0] + (r[2] - 1) / 2),
  Math.floor(r[1] + (r[3] - 1) / 2),
];

/** Passable tiles a set of missions fights over on one map: objectives' surroundings + routes. */
export function fightTiles(map: ParsedMap, missions: readonly Mission[]): Set<number> {
  const set = new Set<number>();
  const add = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) return;
    const t = y * map.width + x;
    if (map.blocked[t] === 0) set.add(t);
  };
  const corridor = (path: readonly number[]) => {
    for (const t of path) {
      const x = t % map.width, y = Math.floor(t / map.width);
      for (let dy = -ROUTE_HALF_WIDTH; dy <= ROUTE_HALF_WIDTH; dy++)
        for (let dx = -ROUTE_HALF_WIDTH; dx <= ROUTE_HALF_WIDTH; dx++) add(x + dx, y + dy);
    }
  };
  for (const m of missions) {
    const start = m.map.player_start;
    const startTile = start ? nearestOpen(map, Math.floor(start[0]), Math.floor(start[1])) : null;
    for (const o of m.objectives ?? []) {
      if (!o.target) continue;
      for (const r of targetRects(m, map, o.target)) {
        for (let y = r[1] - NEAR_OBJECTIVE; y < r[1] + r[3] + NEAR_OBJECTIVE; y++)
          for (let x = r[0] - NEAR_OBJECTIVE; x < r[0] + r[2] + NEAR_OBJECTIVE; x++) add(x, y);
        const [gx, gy] = rectCentre(r);
        const goal = nearestOpen(map, gx, gy);
        if (startTile && goal) corridor(footPath(map, startTile, goal));
      }
    }
    for (const w of m.enemy?.waves ?? []) {
      const to = w.to ? map.markers[w.to] : undefined;
      if (!to) continue;
      const goal = nearestOpen(map, Math.floor(to[0]), Math.floor(to[1]));
      for (const u of w.units ?? []) {
        const from = u.from ? map.markers[u.from] : undefined;
        if (!from || !goal) continue;
        const s = nearestOpen(map, Math.floor(from[0]), Math.floor(from[1]));
        if (s) corridor(footPath(map, s, goal));
      }
    }
  }
  return set;
}

export interface MapVisibility {
  map: string;
  missions: string[];
  fightTiles: number;
  hiddenTiles: number;
  /** Visible share of the fight tiles. */
  visible: number;
  /** Visible share of every passable tile, for context. */
  visibleWholeMap: number;
  /** The hidden fight tiles, for drawing. */
  hidden: Set<number>;
  fight: Set<number>;
}

export function loadParsedMap(id: string): ParsedMap {
  return parseMap(readJson(`data/maps/${id}.json`) as MapJson);
}

/** Measure one map against the missions that play on it. */
export async function measureMap(
  mapId: string,
  missionIds: readonly string[],
  mapOverride?: ParsedMap,
  fit: BuildingFit = DEFAULT_BUILDING_FIT
): Promise<MapVisibility> {
  const map = mapOverride ?? loadParsedMap(mapId);
  const missions = missionIds.map((id) => readJson(`data/missions/${id}.json`) as Mission);
  const placed = await placeBuildings(map, fit);
  const fight = fightTiles(map, missions);
  const hidden = new Set<number>();
  let passable = 0, passableHidden = 0;
  for (let t = 0; t < map.width * map.height; t++) {
    if (map.blocked[t] !== 0) continue;
    passable++;
    const x = t % map.width, y = Math.floor(t / map.width);
    if (bodyHiddenShare(map, placed, x, y) > HIDDEN_BODY_SHARE) {
      passableHidden++;
      if (fight.has(t)) hidden.add(t);
    }
  }
  return {
    map: mapId,
    missions: [...missionIds],
    fightTiles: fight.size,
    hiddenTiles: hidden.size,
    visible: fight.size === 0 ? 1 : 1 - hidden.size / fight.size,
    visibleWholeMap: passable === 0 ? 1 : 1 - passableHidden / passable,
    hidden,
    fight,
  };
}

// --- the versus gate (GH-974) ---------------------------------------------------------------------------------------------
//
// The 6 Oct rule for a campaign map is a floor on the FIGHT tiles of its missions (above). A versus map has no mission, so
// its fight is named by its own data: the seat-to-seat corridor (a three-wide foot path from seat to seat, as above) and
// the scoring zones (the zones its rules file pays income for, which are the zones a goal will be set on). The caps, from
// the design of 3 Nov (_coord/versus-maps-design/design.md 2), each measured on the shipped maps and approved by the lead:
//
//   whole map visible         >= 95%   (the 0.84 floor above is for the fight tiles of a town mission)
//   seat corridor, every scoring zone visible >= 92%
//   inside a town zone        >= 85%   (the campaign floor is 84%)
//   building tiles            <= 3% of the map, <= 25% of a town zone (a wall or a fence is not a building: it is per-tile
//                                      and low-profile, and hides nothing; its cost is the renderer's, capped elsewhere)
//   floors                    <= 2, no apartment, no warehouse
//   houses                    <= 40% of the building tiles
//
// A tile is HIDDEN by the same test as above (more than half a rifleman behind a building mesh, along the shipped camera),
// so the instrument and the rule cannot drift apart.
export const VERSUS_CAPS = {
  wholeMap: 0.95,
  corridorAndZones: 0.92,
  town: 0.85,
  maxBuiltShare: 0.03,
  maxTownBuiltShare: 0.25,
  maxFloors: 2,
  maxHouseShare: 0.4,
  forbiddenTypes: ['apartment', 'warehouse'],
} as const;

/** Structure types by id with their floors, from data/structures.json. */
const structureFloors: Record<string, number> = Object.fromEntries(
  Object.values((readJson('data/structures.json') as { types: Record<string, { id: string; floors?: number }> }).types).map((t) => [t.id, t.floors ?? 0])
);

export interface VersusVisibilitySpec {
  /** Zones that are a town: their visible share is held to `town`, and their building share to `maxTownBuiltShare`. */
  towns: readonly string[];
  /** Zones whose visible share is held to `corridorAndZones` (the rules file's income zones, which a goal will be set on). */
  scoring: readonly string[];
  /** The caps, defaulting to VERSUS_CAPS: a test passes a tighter one to watch the gate go red. */
  caps?: Partial<Record<keyof typeof VERSUS_CAPS, number | readonly string[]>>;
}

export interface VersusVisibility {
  failures: string[];
  facts: Record<string, string | number>;
}

const share = (hidden: number, n: number): number => (n === 0 ? 1 : 1 - hidden / n);

/** Measure a versus map (its parsed `map`, the seat markers, the zones it names) against the caps. */
export async function measureVersus(map: ParsedMap, spec: VersusVisibilitySpec, fit: BuildingFit = DEFAULT_BUILDING_FIT): Promise<VersusVisibility> {
  const caps = { ...VERSUS_CAPS, ...(spec.caps ?? {}) } as Record<string, number | readonly string[]>;
  const failures: string[] = [];
  const facts: Record<string, string | number> = {};
  const fail = (s: string) => failures.push(s);
  const placed = await placeBuildings(map, fit);
  const W = map.width;
  const hiddenAt = new Uint8Array(W * map.height);
  let passable = 0;
  let hiddenPassable = 0;
  for (let t = 0; t < W * map.height; t++) {
    if (map.blocked[t] !== 0) continue;
    passable++;
    if (bodyHiddenShare(map, placed, t % W, Math.floor(t / W)) > HIDDEN_BODY_SHARE) {
      hiddenAt[t] = 1;
      hiddenPassable++;
    }
  }
  const whole = share(hiddenPassable, passable);
  facts.visible_whole_map = Number(whole.toFixed(4));
  if (whole < (caps.wholeMap as number)) fail(`visibility: ${(whole * 100).toFixed(1)}% of the map is visible, under ${(caps.wholeMap as number) * 100}%`);

  // the seat-to-seat corridor: the three-wide foot path from seat to seat
  const seat0 = map.markers.versus_0;
  const seat1 = map.markers.versus_1;
  const s0 = nearestOpen(map, Math.floor(seat0[0]), Math.floor(seat0[1]));
  const s1 = nearestOpen(map, Math.floor(seat1[0]), Math.floor(seat1[1]));
  const corridor = new Set<number>();
  if (s0 && s1) {
    for (const t of footPath(map, s0, s1)) {
      const x = t % W;
      const y = Math.floor(t / W);
      for (let dy = -ROUTE_HALF_WIDTH; dy <= ROUTE_HALF_WIDTH; dy++)
        for (let dx = -ROUTE_HALF_WIDTH; dx <= ROUTE_HALF_WIDTH; dx++) {
          const tx = x + dx;
          const ty = y + dy;
          if (tx >= 0 && ty >= 0 && tx < W && ty < map.height && map.blocked[ty * W + tx] === 0) corridor.add(ty * W + tx);
        }
    }
  }
  const sub = (tiles: Iterable<number>) => {
    let n = 0;
    let h = 0;
    for (const t of tiles) {
      n++;
      if (hiddenAt[t]) h++;
    }
    return { n, h, visible: share(h, n) };
  };
  const c = sub(corridor);
  facts.corridor_tiles = c.n;
  facts.visible_corridor = Number(c.visible.toFixed(4));
  if (c.n < 100) fail(`visibility: the seat corridor has only ${c.n} tiles, so it measures nothing`);
  if (c.visible < (caps.corridorAndZones as number)) fail(`visibility: ${(c.visible * 100).toFixed(1)}% of the seat corridor is visible, under ${(caps.corridorAndZones as number) * 100}%`);

  const rectTiles = (r: readonly number[]) => {
    const out: number[] = [];
    for (let y = r[1]; y < r[1] + r[3]; y++) for (let x = r[0]; x < r[0] + r[2]; x++) if (map.blocked[y * W + x] === 0) out.push(y * W + x);
    return out;
  };
  const buildingTiles = (r: readonly number[] | null) => {
    let n = 0;
    for (const st of map.structures) {
      if (perTileTypes.has(st.type)) continue;
      for (const t of st.tiles) {
        const x = t % W;
        const y = Math.floor(t / W);
        if (r === null || (x >= r[0] && x < r[0] + r[2] && y >= r[1] && y < r[1] + r[3])) n++;
      }
    }
    return n;
  };
  for (const [kind, names, cap] of [['town', spec.towns, caps.town as number], ['zone', spec.scoring, caps.corridorAndZones as number]] as const) {
    for (const name of names) {
      const r = map.zones[name];
      if (!r) {
        fail(`visibility: ${kind} zone ${name} is not on the map`);
        continue;
      }
      const z = sub(rectTiles(r));
      facts[`visible_${name}`] = Number(z.visible.toFixed(4));
      if (z.n < 9) fail(`visibility: zone ${name} has only ${z.n} passable tiles, so it measures nothing`);
      if (z.visible < cap) fail(`visibility: ${(z.visible * 100).toFixed(1)}% of the ${kind} ${name} is visible, under ${cap * 100}%`);
      if (kind === 'town') {
        const b = buildingTiles(r) / (r[2] * r[3]);
        facts[`built_${name}`] = Number(b.toFixed(4));
        if (b > (caps.maxTownBuiltShare as number)) fail(`visibility: buildings cover ${(b * 100).toFixed(1)}% of town zone ${name}, over ${(caps.maxTownBuiltShare as number) * 100}%`);
      }
    }
  }
  // buildings: tiles, floors, types, houses
  const total = buildingTiles(null);
  const builtShare = total / (W * map.height);
  facts.building_tiles = total;
  facts.building_share = Number(builtShare.toFixed(5));
  if (builtShare > (caps.maxBuiltShare as number)) fail(`buildings: ${(builtShare * 100).toFixed(2)}% of the map is building, over ${(caps.maxBuiltShare as number) * 100}%`);
  const types = new Set(map.structures.map((s) => s.type));
  for (const type of types) {
    if (perTileTypes.has(type)) continue;
    const floors = structureFloors[type] ?? 0;
    if (floors > (caps.maxFloors as number)) fail(`buildings: ${type} has ${floors} floors, over ${caps.maxFloors}`);
    if ((caps.forbiddenTypes as readonly string[]).includes(type)) fail(`buildings: a ${type} stands on the map, and a versus map has none`);
  }
  const houseTiles = map.structures.filter((s) => s.type === 'house').reduce((a, s) => a + s.tiles.length, 0);
  const houseShare = total === 0 ? 0 : houseTiles / total;
  facts.house_share = Number(houseShare.toFixed(3));
  if (houseShare > (caps.maxHouseShare as number)) fail(`buildings: houses are ${(houseShare * 100).toFixed(0)}% of the building tiles, over ${(caps.maxHouseShare as number) * 100}%`);
  return { failures, facts };
}

/** Every map a campaign mission plays on, with the missions that play there. */
export function campaignMaps(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of campaignMissions()) {
    const list = out.get(m.map) ?? [];
    list.push(m.mission);
    out.set(m.map, list);
  }
  return out;
}

/** ASCII picture of a map with its hidden fight tiles: X hidden, + visible fight, rows as authored. */
export function drawVisibility(mapId: string, v: MapVisibility): string {
  const raw = readJson(`data/maps/${mapId}.json`) as MapJson;
  return raw.rows
    .map((row, y) =>
      [...row]
        .map((ch, x) => {
          const t = y * raw.width + x;
          if (v.hidden.has(t)) return 'X';
          if (v.fight.has(t)) return ch === '.' ? '+' : ch;
          return ch === '.' ? ' ' : ch;
        })
        .join('')
    )
    .join('\n');
}

// CLI: npx tsx tools/src/map_visibility.ts [--draw=<map id>] [--fit=off|uniform|clamped|stretch]
// No `--fit` measures what ships (`DEFAULT_BUILDING_FIT`); `--fit=off` the old shipped size.
if (isMain(import.meta.url, process.argv[1])) {
  const draw = process.argv.find((a) => a.startsWith('--draw='))?.slice(7);
  const fitArg = process.argv.find((a) => a === '--fit' || a.startsWith('--fit='));
  const fit: BuildingFit = !fitArg || fitArg === '--fit' ? DEFAULT_BUILDING_FIT : (fitArg.slice(6) as BuildingFit);
  const rows: MapVisibility[] = [];
  for (const [mapId, missions] of campaignMaps()) rows.push(await measureMap(mapId, missions, undefined, fit));
  console.log(`fit=${fit}${fit === DEFAULT_BUILDING_FIT ? ' (what ships)' : ''}: units/building-fit.ts`);
  rows.sort((a, b) => a.visible - b.visible);
  console.log(`floor ${VISIBLE_FLOOR}  (fight tiles = within ${NEAR_OBJECTIVE} of an objective + 3-wide main routes)`);
  console.log('map                       fight  hidden  visible  whole-map  missions');
  for (const r of rows)
    console.log(
      `${r.map.padEnd(24)} ${String(r.fightTiles).padStart(6)} ${String(r.hiddenTiles).padStart(7)}  ${(r.visible * 100).toFixed(1).padStart(6)}%  ${(r.visibleWholeMap * 100).toFixed(1).padStart(8)}%  ${r.visible < VISIBLE_FLOOR ? 'UNDER ' : ''}${r.missions.join(',')}`
    );
  if (draw) {
    const r = rows.find((x) => x.map === draw);
    if (r) console.log('\n' + drawVisibility(draw, r));
  }
}
