/**
 * Open-ground plants gathered where they grow (GH-3187): at the foot of a cliff, along a bench and around a boulder field,
 * and thinned on the open field so the fight stays clear.
 *
 * Without this, grass and bushes are rolled per tile with one probability everywhere, so nothing marks an edge. With
 * `TerrainInput.clumps` set (a map's `land.plants: "clumps"`), the same rolls are scaled by `clumpGain` of the tile's
 * distance to the nearest edge feature, a bush becomes a group of low cushions (the dwarf-shrub batha of the hills), a
 * tree roll at the foot of relief becomes oak scrub, and the plain's trees and loose stones stand in groups. Same models,
 * same colours, no more grass than the map rolls without it (within a twentieth) and at most a tenth more objects
 * (`packages/app/src/land-clumps.test.ts` holds both).
 *
 * Presentation only: decor never reaches the sim.
 *
 * ## What a collapse may not move
 *
 * A building collapse re-places decor only within a few tiles of what changed (`decor-place.ts`, `decorSpliceRadiusFor`).
 * So everything here that reaches further than that reads only what a running mission never changes: the map's own
 * symbols (`decor`), its boulder tiles and its elevation. `isClumpFeature` does not read `cover` or `blocked` for that
 * reason (an edge distance reaches the whole map), and a group's cell picks its anchor tile from static ground alone
 * (`decor-place.ts`, `groupGroundStatic`).
 */
import { tileHash } from '../../tile-hash';
import { DECOR_GROVE, DECOR_KNOLL, DECOR_RIDGE } from './shared';
import { landFieldEdgeAt } from './land-field';
import { lowBankAt, lowPlanOf } from './low-ground';
import type { TerrainInput } from './types';

/** Within this many tiles of an edge feature, plants are `CLUMP_NEAR_GAIN` times as likely. */
export const CLUMP_NEAR_TILES = 1.5;
export const CLUMP_NEAR_GAIN = 3;
/** From there to this many tiles, `CLUMP_MID_GAIN`; beyond it, `CLUMP_FAR_GAIN`. */
export const CLUMP_MID_TILES = 4;
export const CLUMP_MID_GAIN = 0.6;
export const CLUMP_FAR_GAIN = 0.15;
/** Open ground is a bench where it stands this many levels above or below an orthogonal neighbour. */
export const CLUMP_BENCH_LEVELS = 2;
/** A cushion group: this many bushes, each at this scale (the bush model is 0.9 m tall, so 0.45 to 0.7 m), this far from the roll. */
export const CUSHION_MIN = 3;
export const CUSHION_MAX = 5;
export const CUSHION_SCALE_MIN = 0.5;
export const CUSHION_SCALE_MAX = 0.77;
export const CUSHION_R_MIN = 0.2;
export const CUSHION_R_MAX = 0.85;
/**
 * A tree roll at the foot of relief is no tree but a clump of low evergreen bush, the oak maquis of these hills: the
 * wide bush model (1.8 m across, 0.9 m tall at scale 1) with one or two of the round one against it, each under a metre. A
 * tree roll on the plain stays the single tree it was, of the species the theme names.
 */
export const MAQUIS_MIN = 2;
export const MAQUIS_MAX = 3;
export const MAQUIS_WIDE_VARIANT = 1;
export const MAQUIS_ROUND_VARIANT = 0;
/** Clumps under a metre vanish at play zoom and the plain reads as empty. Oak scrub stands 1 to 3 m:
 * the wide bush in the middle is 1.26 to 1.71 m tall (2.5 to 3.4 m across), the round ones about it 1.0 to 1.5 m. */
export const MAQUIS_MAIN_SCALE_MIN = 1.4;
export const MAQUIS_MAIN_SCALE_MAX = 1.9;
export const MAQUIS_SCALE_MIN = 1.1;
export const MAQUIS_SCALE_MAX = 1.7;
export const MAQUIS_R_MIN = 0.45;
export const MAQUIS_R_MAX = 1.0;
/**
 * An outcrop on open ground is otherwise any of the three boulder models at up to 2.6 m, and the tall pointed one reads as a
 * cone. Here it is a group: the low model (0.91 m tall and 2.5 m across at scale 1) under 0.86 m, with one or two smaller
 * stones beside it, the low model again or the blunt one (2.16 m at scale 1) under 0.82 m. Never the pointed model. The `b`
 * boulder FIELD is not touched: it stops a vehicle, and has to look as if it does.
 */
export const OUTCROP_MIN = 2;
export const OUTCROP_MAX = 3;
export const OUTCROP_LOW_VARIANT = 2;
export const OUTCROP_BLUNT_VARIANT = 1;
export const OUTCROP_MAIN_SCALE_MIN = 0.55;
export const OUTCROP_MAIN_SCALE_MAX = 0.94;
export const OUTCROP_LOW_SCALE_MIN = 0.3;
export const OUTCROP_LOW_SCALE_MAX = 0.5;
export const OUTCROP_BLUNT_SCALE_MIN = 0.2;
export const OUTCROP_BLUNT_SCALE_MAX = 0.38;
export const OUTCROP_R_MIN = 0.45;
export const OUTCROP_R_MAX = 0.8;

/**
 * On the plain a single tree roll draws nothing; the trees stand in loose groups of two or three, one group at most to a
 * cell of `TREE_GROUP_CELL` tiles a side, in `TREE_GROUP_P` of the cells: the cell's first candidate tile that is plain open
 * ground at least `TREE_GROUP_EDGE_TILES` from an edge feature, and clear of the map's protected tiles
 * (`TerrainInput.treeClear`), holds a tree, and one or two more stand `TREE_GROUP_R_MIN` to `TREE_GROUP_R_MAX` tiles from
 * it, a third of a turn apart give or take `TREE_GROUP_TURN_JITTER` between them. The species is the theme's own
 * open-ground tree (`OpenScatter.tree`) at the size a single tree of it has always had, so a swap of species is one word of
 * data.
 *
 * OLD TREES STAND APART (run 9): at 0.8 to 1.3 tiles two or three crowns melted into one mass on several trunks. Old
 * olives in a grove stand 6 m and more apart, so no two trunks are nearer than `TREE_APART_TILES`: the trees of a group by
 * these numbers (the far two are 2.7 tiles apart at the least), and a grove tile's tree is left out for a nearer one
 * (`groveTreeKept` in `decor-place.ts`). `TREE_GROUP_R_MAX` keeps every tree of a group within two tiles of its first
 * tree's tile, which the splice margin counts on (`decorSpliceRadiusFor`).
 *
 * NO RULE keeps two GROUPS apart, or a group off a grove: a group's ground is three tiles from a grove's, and on the four
 * Tel Marum maps no two groups come within two tiles (`land-trees.test.ts` holds every pair of trunks on each). One was
 * written and left out no tree on any of them, so it was taken out again; a map where two groups meet needs it.
 */
export const TREE_GROUP_CELL = 7;
export const TREE_GROUP_CORE = 2;
export const TREE_GROUP_P = 0.9;
export const TREE_GROUP_TRIES = 3;
/** GH-3187: when none of the core's tries can hold a tree (the map keeps the core clear of trees, or it is not plain
 *  ground), the group is MOVED, not dropped: this many more tries anywhere in the cell but its outer ring of tiles. */
export const TREE_GROUP_WIDE_TRIES = 16;
export const TREE_GROUP_MIN = 2;
export const TREE_GROUP_MAX = 3;
export const TREE_GROUP_R_MIN = 2.02;
export const TREE_GROUP_R_MAX = 2.15;
export const TREE_GROUP_TURN_JITTER = 0.1;
export const TREE_APART_TILES = 2;
/** A grove tile whose tree is left out draws a wide bush and a round one this far from it, in tiles (`emitGroveShrub`). */
export const GROVE_SHRUB_R_MIN = 0.25;
export const GROVE_SHRUB_R_MAX = 0.4;
export const TREE_GROUP_EDGE_TILES = 3;
/**
 * GH-3389 (an olive basin, `TerrainInput.landTilled`): a small worked orchard is planted in rows. On a map whose open tree
 * is the old olive and whose grove tiles number at most `ORCHARD_ROWS_MAX_TILES`, a grove tile on a row draws one old olive
 * and a tile between rows draws none: two diagonals of tiles in every `ORCHARD_ROW_EVERY`, the empty one at
 * `ORCHARD_ROW_GAP`. The camera sees a diagonal of tiles as a level line, so these are level rows with earth between.
 * The trees are `ORCHARD_SCALE_MIN` to `ORCHARD_SCALE_MAX` of the old olive, 3 m tall with a crown 3 m across at 0.6: at
 * full size the crowns of rows a tile apart are one roof. There is no 2-tile thinning (`TREE_APART_TILES`): an orchard is
 * planted close, and thinned it read as bare ground with a few saplings (the pictures of 30 Dec 2026, Umm Zeitoun: 7 trees
 * on the 27 tiles by the wells).
 * The tile limit is a triangle budget. The old olive is 1,522 triangles, so rows on Umm Zeitoun III's 165 grove tiles would
 * be 110 trees and 167,000 triangles; a map with more grove tiles than the limit is planted on an even grid instead, the
 * same tree on every `ORCHARD_GRID_TILES`th tile each way (6 m apart, a quarter of the grove's tiles). It was the thinned
 * grove of small olives, two to a tile and 2,900 triangles each, which read as a tangle and not as anything planted.
 */
export const ORCHARD_ROWS_MAX_TILES = 40;
export const ORCHARD_ROW_EVERY = 3;
export const ORCHARD_ROW_GAP = 2;
export const ORCHARD_SCALE_MIN = 0.55;
export const ORCHARD_SCALE_MAX = 0.65;
export const ORCHARD_JITTER = 0.3;
export const ORCHARD_GRID_TILES = 2;
/**
 * GH-3389 (an olive basin, `TerrainInput.landTilled`): a lone tree. The plain of a clumps map has no single tree, and on
 * Umm Zeitoun that left the western and southern slopes with none at all. There, a tile where today's map rolls its tree
 * keeps ONE old olive when its own roll is under `LONE_TREE_P`, it is not kept clear (`treeClear`), no tilled strip lies on
 * it, and no tree group is anchored within `LONE_TREE_APART` tiles: a lone tree stands on empty ground, not beside a group.
 */
export const LONE_TREE_P = 0.3;
export const LONE_TREE_APART = 8;
/**
 * The tree and bush models are flat fans (the olive 3.0 m wide and 1.1 m deep, the bushes 0.4 to 1.8 m wide and 0.1 to
 * 0.4 m deep), and a random turn stands half of them edge-on to the camera, which never turns: a crown reads as a stick and
 * the scrub is not seen. A fan is turned to FACE the camera, which looks from +X and +Z (`FAN_FACE_TURNS`, an eighth of a
 * turn about the vertical: the model's thin axis is its Z), and then `FAN_TURN_MIN` to `FAN_TURN_MAX` of a turn off that to
 * either side, so its shadow, which the sun throws along the camera's own line, has width too. Half are seen from behind.
 */
export const FAN_FACE_TURNS = 0.125;
export const FAN_TURN_MIN = 0.05;
export const FAN_TURN_MAX = 0.1;
export function fanYaw(roll: number): number {
  const side = roll < 0.5 ? -1 : 1;
  const u = roll < 0.5 ? roll * 2 : roll * 2 - 1;
  const back = (roll * 8) % 1 < 0.5 ? 0.5 : 0;
  return FAN_FACE_TURNS + side * (FAN_TURN_MIN + u * (FAN_TURN_MAX - FAN_TURN_MIN)) + back;
}
/**
 * Scrub at a wall's foot, where the play view sees it. Under a STANDING stretch of a cut wall (`land.cliffs`) of two levels
 * or more, on the two sides the camera sees, oak scrub stands against the face in GROUPS: one group to every
 * `FOOT_SCRUB_STRETCH_CELLS` cells of the wall (1.65 tiles), of one to three bushes (`FOOT_SCRUB_GROUP_SHARES`: how many groups
 * hold one, two and three), `FOOT_SCRUB_STEP_MIN` to `FOOT_SCRUB_STEP_MAX` tiles apart along the wall and
 * `FOOT_SCRUB_OUT_MIN` to `FOOT_SCRUB_OUT_MAX` out from it. The group stands anywhere in its stretch that leaves
 * `FOOT_SCRUB_CLEAR` at each end, so two groups stand 0.64 of a tile apart or more and the gaps between them are uneven. The first bush is the wide one
 * at 1.2 to 1.6 m; each other is a wide one too `FOOT_SCRUB_WIDE_SHARE` of the time, else a round one. Under a collapse the
 * heap lies there and no scrub.
 *
 * (Before run 8 every cell of the wall rolled its own one or two bushes, three cells in five: an even row, a hedge, 519
 * plants on the four Tel Marum maps. The groups first kept that number, 2.85 to a stretch in ones to fours. The frame's cost
 * then took them to ones to threes, 1.9 to a stretch and 354 plants, with as many groups as before: a bush is 445 triangles
 * in three passes, and no stretch of a wall's foot lost its group. An inner corner drops a few, where the two walls' groups
 * would meet.)
 */
export const FOOT_SCRUB_STRETCH_CELLS = 3;
export const FOOT_SCRUB_GROUP_SHARES: readonly number[] = [0.35, 0.4, 0.25];
export const FOOT_SCRUB_STEP_MIN = 0.2;
export const FOOT_SCRUB_STEP_MAX = 0.3;
export const FOOT_SCRUB_CLEAR = 0.36;
export const FOOT_SCRUB_WIDE_SHARE = 0.5;
export const FOOT_SCRUB_OUT_MIN = 0.22;
export const FOOT_SCRUB_OUT_MAX = 0.4;
export const FOOT_SCRUB_MAIN_SCALE_MIN = 1.3;
export const FOOT_SCRUB_MAIN_SCALE_MAX = 1.8;
export const FOOT_SCRUB_SCALE_MIN = 1.0;
export const FOOT_SCRUB_SCALE_MAX = 1.5;
/**
 * At the foot of a CLIFF the outcrops and loose stones would lie one after another down the foot's two tiles, a dotted
 * line. They lie in patches: the foot is cut into squares `FOOT_STONE_PATCH_TILES` a side and `FOOT_STONE_PATCH_SHARE` of
 * the squares hold stones. The foot of a small rock summit, of a knoll and of a bench keeps every stone it rolls
 * (`decor-place.ts`, `footStones`): each is a few tiles round, and the patch rule left it bare.
 */
export const FOOT_STONE_PATCH_TILES = 3;
export const FOOT_STONE_PATCH_SHARE = 0.4;
export function footStonePatch(x: number, y: number): boolean {
  return tileHash(Math.floor(x / FOOT_STONE_PATCH_TILES) + 31013, Math.floor(y / FOOT_STONE_PATCH_TILES) + 31121) < FOOT_STONE_PATCH_SHARE;
}

/** The candidate tile `k` of the tree-group cell `(cx, cy)`. */
export function treeGroupCandidate(cx: number, cy: number, k: number): readonly [number, number] {
  if (k >= TREE_GROUP_TRIES) {
    return [
      cx * TREE_GROUP_CELL + 1 + Math.floor(tileHash(cx * 5 + k + 31013, cy + 31121) * (TREE_GROUP_CELL - 2)),
      cy * TREE_GROUP_CELL + 1 + Math.floor(tileHash(cx + 31223, cy * 5 + k + 31327) * (TREE_GROUP_CELL - 2)),
    ];
  }
  return [
    cx * TREE_GROUP_CELL + Math.floor((TREE_GROUP_CELL - TREE_GROUP_CORE) / 2) + Math.floor(tileHash(cx * 3 + k + 26209, cy + 26309) * TREE_GROUP_CORE),
    cy * TREE_GROUP_CELL + Math.floor((TREE_GROUP_CELL - TREE_GROUP_CORE) / 2) + Math.floor(tileHash(cx + 26407, cy * 3 + k + 26501) * TREE_GROUP_CORE),
  ];
}

/**
 * On the plain no single stone and no outcrop is rolled: the open plain is nearly bare. Loose stone lies in groups, one at most to a cell of `STONE_GROUP_CELL` tiles a side, in
 * `STONE_GROUP_P` of the cells, laid out like the tree groups on streams of their own: one low boulder (the outcrop's main
 * stone, under 0.86 m) with `STONE_GROUP_MIN` to `STONE_GROUP_MAX` small stones within `STONE_GROUP_R_MAX` tiles of it, most
 * of them close in. The foot of relief keeps its own stones.
 */
export const STONE_GROUP_CELL = 8;
export const STONE_GROUP_P = 0.45;
export const STONE_GROUP_TRIES = 3;
export const STONE_GROUP_MIN = 4;
export const STONE_GROUP_MAX = 7;
export const STONE_GROUP_R_MIN = 0.3;
export const STONE_GROUP_R_MAX = 1.1;
export const STONE_GROUP_SCALE_MIN = 0.5;
export const STONE_GROUP_SCALE_MAX = 1.1;

/** The candidate tile `k` of the stone-group cell `(cx, cy)`. */
export function stoneGroupCandidate(cx: number, cy: number, k: number): readonly [number, number] {
  return [
    cx * STONE_GROUP_CELL + Math.floor(tileHash(cx * 3 + k + 28001, cy + 28109) * STONE_GROUP_CELL),
    cy * STONE_GROUP_CELL + Math.floor(tileHash(cx + 28201, cy * 3 + k + 28307) * STONE_GROUP_CELL),
  ];
}

/** How much more (or less) likely a plant is at `dist` tiles from the nearest edge feature. */
export function clumpGain(dist: number): number {
  return dist <= CLUMP_NEAR_TILES ? CLUMP_NEAR_GAIN : dist <= CLUMP_MID_TILES ? CLUMP_MID_GAIN : CLUMP_FAR_GAIN;
}

/**
 * True where a tile is an edge feature: a `^` ridge, a knoll, a grove, a boulder field, or a bench. All read from what a
 * mission never changes (this module's header): not from `cover` or `blocked`, which a collapsing building rewrites.
 */
export function isClumpFeature(input: TerrainInput, x: number, y: number): boolean {
  const { width, height, decor, boulder, elevation } = input;
  const t = y * width + x;
  const d = decor ? decor[t] : 0;
  if (d === DECOR_RIDGE || d === DECOR_KNOLL || d === DECOR_GROVE) return true;
  if (boulder && boulder[t] !== 0) return true;
  // GH-3325 (the coastal plain): a field patch's edge is where the plain's scrub gathers.
  // GH-3394: in a wadi and on a salt flat it is the foot of the bank round the low ground.
  if (input.lowGround !== undefined) {
    if (lowBankAt(lowPlanOf(input), width, height, x, y)) return true;
  } else if (input.landFields === true && landFieldEdgeAt(x + 0.5, y + 0.5)) return true;
  if (!elevation) return false;
  const h = elevation[t] as number;
  const steps: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [dx, dy] of steps) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
    if (Math.abs((elevation[ny * width + nx] as number) - h) >= CLUMP_BENCH_LEVELS) return true;
  }
  return false;
}

/** Tiles from each tile's centre to the nearest edge feature (0 on one), by a two-pass 1 / sqrt 2 chamfer. Infinity on a map with none. */
export function clumpEdgeDistance(input: TerrainInput): Float32Array {
  const { width, height } = input;
  const dist = new Float32Array(width * height).fill(Infinity);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (isClumpFeature(input, x, y)) dist[y * width + x] = 0;
  const D = Math.SQRT2;
  const relax = (t: number, x: number, y: number, dx: number, dy: number, w: number): void => {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
    const v = (dist[ny * width + nx] as number) + w;
    if (v < (dist[t] as number)) dist[t] = v;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      relax(t, x, y, -1, 0, 1);
      relax(t, x, y, 0, -1, 1);
      relax(t, x, y, -1, -1, D);
      relax(t, x, y, 1, -1, D);
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const t = y * width + x;
      relax(t, x, y, 1, 0, 1);
      relax(t, x, y, 0, 1, 1);
      relax(t, x, y, 1, 1, D);
      relax(t, x, y, -1, 1, D);
    }
  }
  return dist;
}
