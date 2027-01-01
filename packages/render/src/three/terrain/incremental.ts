/**
 * Which ground and scatter tiles a terrain rebuild has to redo, and which it
 * can copy from the last build -- the dirty rectangle `ThreeRenderer`'s
 * `rebuildTerrain` uses so a building collapse stops rebuilding the map
 * (docs/PERFORMANCE.md, "Low-end": a collapse blocked the main thread for
 * 141-175 ms unthrottled and 499-643 ms at 4x CPU, all of it a full rebuild
 * for one footprint).
 *
 * The set is DERIVED from what changed, never assumed from the event: the new
 * build's per-tile inputs are diffed against the last build's, and the
 * changed tiles are grown by how far a tile's own geometry reads. So a
 * collapse that reopens one pad redoes the pad and its margin; one that also
 * re-flows the terrace fill under a neighbouring building (`surface.ts`'s
 * fill spreads through a whole connected terrace) redoes that too, because
 * that neighbour's field values changed and the diff sees them.
 *
 * Per tile, what the two builders read (`ground.ts`, `scatter.ts`):
 *
 *  - its own `blocked`, `cover` and `decor` (the tone, the marks);
 *  - `isTerrace` of itself and its east/south neighbours (`hasWall`), and of
 *    the tile under any mark it draws -- marks reach at most ~0.9 tile off
 *    their tile's centre (`scatter.ts`'s widest offset is a stone fleck at
 *    26 px across, 0.81 tile, plus its own corner), so that is tiles -1..+1;
 *  - the smooth field (`smoothLevel`/`smoothNormal`), which is Catmull-Rom
 *    over tile CENTRES with a 4-sample support: any point in tile `x` (or
 *    within 0.9 of it) reads field columns `x - 2 .. x + 2`.
 *
 * GH-2007: the GROUND's vertex normals are taken from the pre-smoothed `lightField` (`LIGHT_FIELD_RADIUS` = 2, a 5 x 5 window) and so read
 *    field columns `x - 4 .. x + 4`: the 4-sample support of Catmull-Rom (2) and then the window (2).
 *
 * Hence `SPLICE_RADIUS_TILES = 4` (it was 2 before GH-2007), for both builders. `decor` and
 * `elevation` never change under a running mission; if either array is not
 * the one the last build used, or the map's size or flatness differs, there
 * is nothing to diff against and the caller does a full build.
 */
import type { LandField } from './land-field';
import type { ChunkSource } from './chunks';
import type { TiledDecorPlacements } from './decor-place';
import { cliffRoundField } from './cliff-bend';
import { ROUND_STEPS, type RoundField } from './cliff-round';
import { LIGHT_FIELD_RADIUS, type TerrainSurface } from './surface';
import type { TiledMeshData, TilePiece } from './tiled-mesh';
import { dilateTileMask } from './tiled-mesh';
import type { TerrainInput } from './types';

/** How far, in tiles, a changed tile's influence reaches into its
 *  neighbours' ground and scatter geometry -- see this module's top comment
 *  for the derivation. `packages/app/src/terrain-splice.test.ts` holds a splice at this radius
 *  byte-equal to a full build, and shows one at radius 1 is not. */
export const SPLICE_RADIUS_TILES = 2 + LIGHT_FIELD_RADIUS;

/** The same where the changed tile's height in the smooth field stayed: the light field's window is nothing to it. */
export const SPLICE_NEAR_RADIUS_TILES = 2;

/** What the last ground/scatter build was made from, and what it made. */
export interface TerrainBuildState {
  readonly width: number;
  readonly height: number;
  /** By reference: the renderer replaces these arrays, never writes them. */
  readonly decor: Uint8Array | null;
  readonly elevation: Uint8Array | null;
  /** By CONTENT, as copies: the draw mask is a fresh array every build, and
   *  `sim.cover` is the sim's own array, written in place when a building
   *  falls -- a reference would always compare equal. */
  readonly blocked: Uint8Array;
  readonly cover: Uint8Array;
  readonly surface: TerrainSurface;
  /** GH-3187: the field the rock was bent by; null where its outline does not curve. */
  readonly round: RoundField | null;
  /** The whole-map ground build, kept so a collapse can splice it. NULL on a CHUNKED map (GH-1819, cut C): there nothing
   *  whole-map is held at all, and `groundSource` re-emits a touched chunk from the inputs instead. */
  readonly ground: TiledMeshData | null;
  readonly scatter: TiledMeshData | null;
  /** Where the chunked layers cut a chunk of the ground and scatter from: over `ground` and `scatter` when they are held, an
   *  emitter closing over this build's own inputs when they are not. A re-cut chunk equals a slice of a full build either way
   *  (`chunk-build.test.ts`). */
  readonly groundSource: ChunkSource;
  readonly scatterSource: ChunkSource;
  /** The decor placed from it, per source tile (`decor-place.ts`), spliced
   *  the same way with its own wider margin, `DECOR_SPLICE_RADIUS_TILES`. */
  readonly decorPlacements: TiledDecorPlacements;
  /** GH-1167 S5: the scatter's `swardMarks` option it was built with. A build with the other value cannot splice from this one. */
  readonly swardMarks: boolean;
  /** GH-3325: the mission's land field, where the build bakes it into the ground (`TerrainInput.landBake`). */
  readonly landBake?: LandField;
  /** GH-3389: on a chunked map that cuts its cliffs, the rock tiles this build's ground source has emitted (`keepingTiles`). */
  readonly rockTiles?: Map<number, TilePiece>;
}

export function terrainBuildState(
  input: TerrainInput,
  surface: TerrainSurface,
  ground: { tiled: TiledMeshData | null; source: ChunkSource },
  scatter: { tiled: TiledMeshData | null; source: ChunkSource },
  decorPlacements: TiledDecorPlacements,
  swardMarks: boolean = true,
  /** The copies of `blocked` and `cover` the diff compares against. A chunk-source build passes the very arrays its emitters
   *  were given (`composeTerrainFrom` freezes them), so a later re-cut reads what this build saw, never the sim's live array. */
  frozen?: { blocked: Uint8Array; cover: Uint8Array }
): TerrainBuildState {
  return {
    swardMarks,
    width: input.width,
    height: input.height,
    decor: input.decor,
    elevation: input.elevation,
    blocked: frozen?.blocked ?? input.blocked.slice(),
    cover: frozen?.cover ?? input.cover.slice(),
    surface,
    round: cliffRoundField(input, surface),
    ground: ground.tiled,
    scatter: scatter.tiled,
    groundSource: ground.source,
    scatterSource: scatter.source,
    decorPlacements,
  };
}

/** The whole-map ground and scatter builds of a state built with `retain: 'whole'`; throws on a chunk-source state. For the
 *  specs and the splice, which compare whole builds. */
export function wholeBuilds(s: Pick<TerrainBuildState, 'ground' | 'scatter'>): { ground: TiledMeshData; scatter: TiledMeshData } {
  if (s.ground === null || s.scatter === null) throw new Error('this terrain state holds no whole-map build (it was built with retain: "chunks")');
  return { ground: s.ground, scatter: s.scatter };
}

/**
 * Every tile whose own inputs differ between the last build and `input` (with
 * its freshly built `surface`): `blocked`, `cover`, and on a map with relief
 * the terrace flag and the smooth field's source value. `null` when the two
 * cannot be compared at all -- a different map, a replaced decor or
 * elevation array, or a change in flatness -- which means a full build.
 */
export function changedTerrainTiles(
  prev: TerrainBuildState,
  input: TerrainInput,
  surface: TerrainSurface
): Uint8Array | null {
  if (prev.width !== input.width || prev.height !== input.height) return null;
  if (prev.decor !== input.decor || prev.elevation !== input.elevation) return null;
  if (prev.surface.flat !== surface.flat) return null;
  const n = input.width * input.height;
  const changed = new Uint8Array(n);
  for (let t = 0; t < n; t++) {
    if (prev.blocked[t] !== input.blocked[t] || prev.cover[t] !== input.cover[t]) changed[t] = 1;
  }
  if (!surface.flat) {
    for (let t = 0; t < n; t++) {
      if (prev.surface.terrace[t] !== surface.terrace[t] || prev.surface.field[t] !== surface.field[t]) changed[t] = 1;
    }
  }
  return changed;
}

/** `changed` grown by `radius` tiles: the tiles a splice must re-emit. */
export function spliceMask(changed: Uint8Array, width: number, height: number, radius = SPLICE_RADIUS_TILES): Uint8Array {
  return dilateTileMask(changed, width, height, radius);
}

/**
 * The tiles the ground and the scatter really have to be made again on: `changed` grown by `SPLICE_RADIUS_TILES` where the
 * smooth field's own value moved, and by `SPLICE_NEAR_RADIUS_TILES` everywhere else. A house on level ground leaves the field
 * alone: 25 tiles instead of 81 (GH-3187), and nine falls in ten are such. Where the rock is bent, a tile whose piece of that
 * field moved counts as changed too: a pad that opens lets go of the rock beside it.
 */
export function spliceGroundMask(changed: Uint8Array, prev: TerrainBuildState, input: TerrainInput, surface: TerrainSurface): Uint8Array {
  const { width, height } = input;
  const near = changed.slice();
  const far = new Uint8Array(changed.length);
  if (!surface.flat) for (let t = 0; t < far.length; t++) if (prev.surface.field[t] !== surface.field[t]) far[t] = 1;
  const round = cliffRoundField(input, surface);
  if (round !== prev.round) {
    if (round === null || prev.round === null) return dilateTileMask(near.fill(1), width, height, 0);
    const cols = width * ROUND_STEPS + 1;
    for (let node = 0; node < round.dx.length; node++) {
      if (round.dx[node] === prev.round.dx[node] && round.dz[node] === prev.round.dz[node]) continue;
      const x = Math.min(width - 1, Math.floor((node % cols) / ROUND_STEPS));
      near[Math.min(height - 1, Math.floor(Math.floor(node / cols) / ROUND_STEPS)) * width + x] = 1;
    }
  }
  const out = dilateTileMask(near, width, height, SPLICE_NEAR_RADIUS_TILES);
  const wide = dilateTileMask(far, width, height, SPLICE_RADIUS_TILES);
  for (let t = 0; t < out.length; t++) if (wide[t] !== 0) out[t] = 1;
  return out;
}

/** True when no tile is marked. */
export function maskEmpty(mask: Uint8Array): boolean {
  for (let i = 0; i < mask.length; i++) if (mask[i] !== 0) return false;
  return true;
}
