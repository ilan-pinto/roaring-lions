/**
 * GH-3187: where no tree of a clump group may stand, so a crown or its shadow never lies on the fight.
 *
 * A map that draws its plants in clumps (`land.plants: "clumps"`) stands its open-ground trees in loose groups
 * (`packages/render/src/three/terrain/clumps.ts`). A tree is the one plant tall enough to cover a unit on the screen and
 * to shade the ground a unit is read against, so the groups are kept off the PROTECTED tiles of the map:
 *
 *  - every marker of the map (a start line, an objective, a wave's way in);
 *  - every tile of a zone of `TREE_CLEAR_ZONE_MAX_TILES` tiles or fewer (an objective's ground; a larger zone is a whole
 *    plain, and keeping it clear would keep the map bare);
 *  - every point of the map's own tunnels;
 *  - every tile the fight is written at in a mission or a versus file that uses the map (`MapSummary.authored`, made by
 *    `tools/content_manifest.mjs`: placed units, garrisons, structures, camps, tunnel routes, a versus mode's ground);
 *  - the LANES: the cheapest route on wheels from each place a force sets out from to every marker, and
 *    `TREE_LANE_HALF_WIDTH` tiles to each side of it. The route is the sim's own flow field's, so it is where a column sent
 *    to that marker drives.
 *
 * And the CAMPS: where a force forms up, each start the files write (`authored.starts`) and each marker of the map named
 * for a start (`start_line`). A force stands spread over several tiles round that point, so no trunk stands within
 * `TREE_CAMP_CLEAR_TILES` of it, and a GROVE tile that near draws a low shrub and no tree (the renderer reads the mask's
 * second bit, `TREE_CLEAR_CAMP`): the tile is still cover, and nothing as tall as a man stands over the force. Run 9 had
 * three olives inside the force on tel_marum_3, whose grove runs up to its start line.
 *
 * No trunk stands within `TREE_CLEAR_TILES` of a protected tile. Two tiles: a crown reaches about 0.6 of a tile from
 * its trunk and a 6 m tree's shadow about 1.4 tiles more under the game's sun. The old olive (`land.trees: "olive"`) is
 * wider and lower, and its sum is the same: measured on the two models, the far tip of the shadow lies 5.4 m from the
 * olive's trunk and 5.5 m from the terebinth's, 1.8 tiles (`docs/agent-notes/terrain-rendering.md`). A third tile of margin, and a tile off a
 * lane's edge, left the plain thin (23 trees on tel_marum against 36), so the manager took them out (27 Dec 2026).
 *
 * Presentation only. It reads the map and a flow field of its own and gives the renderer one byte a tile; the sim never
 * sees it, and it is the same for every mode a map is played in, so a map has one picture.
 */
import { mapManifest, type MapSummary, type ParsedMap } from '@lions/data';
import { FlowField } from '@lions/sim';

/**
 * The rule's two distances, in tiles, on one line: how far a trunk stays from every protected place (see the header for
 * the parts of the number), and how far from a lane's edge. On tel_marum 2 and 0 leave 36 open-ground trees, 3 and 1
 * left 23. `land-clumps.test.ts` states both distances as literals, so a change here is a change there too.
 */
export const TREE_CLEAR = { places: 2, lanes: 0, camps: 4 } as const;
/** How far, in tiles, a trunk stays from every protected place. */
export const TREE_CLEAR_TILES = TREE_CLEAR.places;
/** A zone larger than this many tiles is ground, not an objective, and is not protected as a whole. */
export const TREE_CLEAR_ZONE_MAX_TILES = 100;
/** A lane is its route and this many tiles to each side. */
export const TREE_LANE_HALF_WIDTH = 1;
/** How far, in tiles, a trunk stays from a lane's edge. */
export const TREE_LANE_CLEAR_TILES = TREE_CLEAR.lanes;
/** How far, in tiles, a trunk stays from where a force forms up. The real missions on the Tel Marum maps place theirs
 *  within 4 tiles of the start along the line and 2 behind and in front of it. */
export const TREE_CAMP_CLEAR_TILES = TREE_CLEAR.camps;
/** The mask's bits: 1 on a tile no tree of a group may stand on, and this one as well on a camp's ground, where a grove
 *  tile draws a shrub for its tree. The renderer reads the second as the literal 2 (`decor-place.ts`). */
export const TREE_CLEAR_CAMP = 2;
/** A marker whose name holds this word is where a force forms up. */
const CAMP_MARKER = /start/;

/** The tiles the fight is written at in the files that use a map (`MapSummary.authored`). */
export type AuthoredTiles = NonNullable<MapSummary['authored']>;

const NONE: AuthoredTiles = { starts: [], points: [] };

/** What the manifest holds for map `id`: nothing for a map that does not draw its plants in clumps. */
export function authoredFor(id: string): AuthoredTiles {
  return (mapManifest as Readonly<Record<string, MapSummary>>)[id]?.authored ?? NONE;
}

type MaskMap = Pick<ParsedMap, 'width' | 'height' | 'blocked' | 'boulder' | 'elevation' | 'markers' | 'zones' | 'tunnels'>;

/**
 * The tiles of the cheapest route on wheels from `(sx, sy)` to the goal `field` was computed for, both ends included:
 * from each tile, the open neighbour that is cheapest to the goal, never across a corner. Empty when the start cannot
 * reach the goal on wheels (a start on a boulder field, a goal behind a wall).
 */
function laneTiles(field: FlowField, closed: Uint8Array, sx: number, sy: number): number[] {
  const { width, height } = field;
  const out: number[] = [];
  if (sx < 0 || sy < 0 || sx >= width || sy >= height || closed[sy * width + sx] !== 0) return out;
  let x = sx;
  let y = sy;
  // A route never visits a tile twice, so it ends within `width * height` steps.
  for (let step = 0; step < width * height; step++) {
    const here = field.costAt(y * width + x);
    out.push(y * width + x);
    if (x === field.goalX && y === field.goalY) return out;
    let best = here;
    let bx = x;
    let by = y;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || closed[ny * width + nx] !== 0) continue;
        // No corner cutting, as the field itself is computed.
        if (dx !== 0 && dy !== 0 && (closed[y * width + nx] !== 0 || closed[ny * width + x] !== 0)) continue;
        const c = field.costAt(ny * width + nx);
        if (c < best) {
          best = c;
          bx = nx;
          by = ny;
        }
      }
    }
    // No neighbour is nearer the goal: the goal cannot be reached from here.
    if (bx === x && by === y) return [];
    x = bx;
    y = by;
  }
  return [];
}

/** The protected tiles of a map, one byte a tile each: the places (the header's first four kinds), the camps and the
 *  lanes' routes. */
export interface ProtectedTiles {
  readonly places: Uint8Array;
  /** Where a force forms up: each written start and each marker named for one. A camp is a place too. */
  readonly camps: Uint8Array;
  /** The routes alone, one tile wide; a lane is `TREE_LANE_HALF_WIDTH` to each side of one. */
  readonly routes: Uint8Array;
}

export function protectedTiles(map: MaskMap, authored: AuthoredTiles): ProtectedTiles {
  const { width, height } = map;
  const places = new Uint8Array(width * height);
  const camps = new Uint8Array(width * height);
  const routes = new Uint8Array(width * height);
  const camp = (x: number, y: number): void => {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx >= 0 && ty >= 0 && tx < width && ty < height) camps[ty * width + tx] = 1;
  };
  const mark = (x: number, y: number): void => {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx >= 0 && ty >= 0 && tx < width && ty < height) places[ty * width + tx] = 1;
  };
  const markers = Object.values(map.markers);
  for (const [x, y] of markers) mark(x, y);
  for (const [x, y, w, h] of Object.values(map.zones)) {
    if (w * h > TREE_CLEAR_ZONE_MAX_TILES) continue;
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) mark(x + dx, y + dy);
  }
  for (const t of map.tunnels) for (const [x, y] of t.points) mark(x, y);
  for (const [x, y] of authored.points) mark(x, y);
  for (const [x, y] of authored.starts) {
    mark(x, y);
    camp(x, y);
  }
  for (const [name, [x, y]] of Object.entries(map.markers)) if (CAMP_MARKER.test(name)) camp(x, y);

  // The lanes. What closes a tile to wheels is the sim's own second mask: blocked, or a boulder field.
  if (authored.starts.length > 0 && markers.length > 0) {
    const closed = new Uint8Array(width * height);
    for (let t = 0; t < closed.length; t++) closed[t] = map.blocked[t] !== 0 || map.boulder[t] !== 0 ? 1 : 0;
    const field = new FlowField(width, height);
    for (const [gx, gy] of markers) {
      field.compute(closed, map.elevation, Math.floor(gx), Math.floor(gy));
      for (const [sx, sy] of authored.starts) for (const t of laneTiles(field, closed, Math.floor(sx), Math.floor(sy))) routes[t] = 1;
    }
  }
  return { places, camps, routes };
}

/** `out` gains a 1 on every tile within `reach` whole tiles, along either axis, of a tile `from` marks. */
function grow(from: Uint8Array, reach: number, width: number, height: number, out: Uint8Array): void {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (from[y * width + x] === 0) continue;
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < width && ny < height) out[ny * width + nx] = 1;
        }
      }
    }
  }
}

/**
 * The renderer's mask (`TerrainTones.treeClear`): not 0 on every tile within `TREE_CLEAR_TILES` of a protected place,
 * within `TREE_LANE_CLEAR_TILES` of a lane or within `TREE_CAMP_CLEAR_TILES` of a camp, counted in whole tiles along
 * either axis. A trunk anywhere on a tile that reads 0 is therefore at least that far from the nearest edge of every
 * protected tile. A camp's ground reads 1 + `TREE_CLEAR_CAMP`, every other kept tile 1; a camp's ground is the tiles
 * within `TREE_CAMP_CLEAR_TILES` of the camp and those within `TREE_CLEAR_TILES` of a protected place that lies there.
 */
export function treeClearMask(
  map: MaskMap,
  authored: AuthoredTiles,
  placeClear = TREE_CLEAR_TILES,
  laneClear = TREE_LANE_CLEAR_TILES,
  campClear = TREE_CAMP_CLEAR_TILES
): Uint8Array {
  const { width, height } = map;
  const kept = protectedTiles(map, authored);
  const out = new Uint8Array(width * height);
  grow(kept.places, placeClear, width, height, out);
  grow(kept.routes, TREE_LANE_HALF_WIDTH + laneClear, width, height, out);
  const near = new Uint8Array(width * height);
  grow(kept.camps, campClear, width, height, near);
  // A place on a camp's ground is part of the camp (a unit the mission places at the edge of its force), so the ground
  // within `placeClear` of it is the camp's too.
  const edge = new Uint8Array(width * height);
  for (let t = 0; t < edge.length; t++) edge[t] = near[t] !== 0 && kept.places[t] !== 0 ? 1 : 0;
  grow(edge, placeClear, width, height, near);
  for (let t = 0; t < out.length; t++) if (near[t] !== 0) out[t] = 1 + TREE_CLEAR_CAMP;
  return out;
}
