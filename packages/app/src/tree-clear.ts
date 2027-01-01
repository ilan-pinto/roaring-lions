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
 *  - every tile code stands a body on in a versus room or a Free play (`FORMED_UP`), kept at one tile and not two;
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
 * wider and lower, and its sum is the same: measured on the model, the far tip of the shadow lies 5.4 m from the
 * olive's trunk, 1.8 tiles (`docs/agent-notes/terrain-rendering.md`). A third tile of margin, and a tile off a
 * lane's edge, left the plain thin (23 trees on tel_marum against 36), so the manager took them out (27 Dec 2026).
 *
 * Presentation only. It reads the map and a flow field of its own and gives the renderer one byte a tile; the sim never
 * sees it, and it is the same for every mode a map is played in, so a map has one picture.
 */
import { mapManifest, type MapSummary, type ParsedMap } from '@lions/data';
import { FlowField } from '@lions/sim';
import { ORCHARD_GROVE } from './terrain-themes';

/**
 * The rule's two distances, in tiles, on one line: how far a trunk stays from every protected place (see the header for
 * the parts of the number), and how far from a lane's edge. On tel_marum 2 and 0 leave 36 open-ground trees, 3 and 1
 * left 23. `land-clumps.test.ts` states both distances as literals, so a change here is a change there too.
 */
export const TREE_CLEAR = { places: 2, lanes: 0, camps: 4, formed: 1 } as const;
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
/** How far, in tiles, a trunk stays from a tile code stands a body on (`FORMED_UP`): one, so over a tile from the body's
 *  middle, clear of a crown's reach (0.6) and of a carrier's hull. Two, as for a written place, left tel_marum 20 trees
 *  of 33: these tiles are 160, spread over the whole valley, and the shadow's reach is not kept off them. */
export const TREE_FORMED_CLEAR_TILES = TREE_CLEAR.formed;
/**
 * GH-3389: on a map listed here no trunk stands this many tiles or fewer from a body's tile (`FORMED_UP`) on the CAMERA's side
 * of it, toward +x and +y. The reach above keeps a crown off a body seen from over it; the camera looks from a side, and an
 * olive of 6 m two tiles in front of a tank covers the tank (The Long Crest, the picture of 1 Jan 2027, its trunks two tiles
 * off). At three a tree stands below the body on the screen, or beside it. Not for every map: the others' trees were approved
 * where they stand.
 */
export const TREE_FORMED_VIEW_TILES: Readonly<Record<string, number>> = { long_crest: 3 };
/** The mask's bits: 1 on a tile no tree of a group may stand on, and this one as well on a camp's ground, where a grove
 *  tile draws a shrub for its tree. The renderer reads the second as the literal 2 (`decor-place.ts`). */
export const TREE_CLEAR_CAMP = 2;
/**
 * The mask's third bit (GH-3389): a tile within `TREE_MIDDLE_TILES` of a marker the map names, centre to centre, so a round
 * patch and not a square. An orchard planted in rows keeps no other keep-clear rule (the first bit would take the whole
 * grove by Umm Zeitoun's wells), and leaves only this middle open: a crown of 3 m hid a man at the objective (the manager,
 * from the picture of 30 Dec 2026). The renderer reads it as the literal 4 (`decor-place.ts`).
 */
export const TREE_CLEAR_MIDDLE = 4;
export const TREE_MIDDLE_TILES = 2;
/** A marker whose name holds this word is where a force forms up. */
const CAMP_MARKER = /start/;

/** The tiles the fight is written at in the files that use a map (`MapSummary.authored`), and, where a map has them, the
 *  tiles code stands a body on (`FORMED_UP`). */
export type AuthoredTiles = NonNullable<MapSummary['authored']> & { readonly formed?: readonly (readonly [number, number])[]; readonly formedView?: number };

const NONE: AuthoredTiles = { starts: [], points: [] };

/**
 * Where CODE stands a force on a map, which no file writes: the bodies of a versus room (each pairing of the two
 * factions) and of a Free play (the KDF force with and without the Sur additions, and the Sarim one, each with its
 * opposition), and of each mission on the map (everybody at its start as a campaign that has played and bought nothing
 * starts it, and everybody who arrives while it runs with no order given), as whole tiles sorted by row then column. They
 * are placed round the map's seats by the spawn tables and the assembly layout (`net/versus-force.ts`, `sandbox-spawn.ts`,
 * the mission runtime), up to a dozen tiles from a camp, so
 * the camp's own clearing does not reach them: the first pictures with the block had an olive standing through a parked
 * carrier. A map is listed here when its file is given `land.plants`; `land-trees.test.ts` places every one of those forces
 * with the real spawners and holds this list equal to what it finds, so a changed spawn table fails there and names the
 * tiles to write. Not covered: a force with units withheld (a computer level's handicap), the sandbox's dev flags, and what
 * a player adds to a mission's force from the Stores or the deploy screen.
 */
export const FORMED_UP: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  // prettier-ignore
  tel_marum_1: [
    [25, 2], [26, 2], [29, 3], [29, 5], [25, 6], [29, 7], [34, 7], [44, 7], [36, 8], [23, 10], [26, 12], [38, 12],
    [24, 13], [34, 13], [35, 13], [27, 14], [28, 14], [30, 14], [32, 14], [34, 14], [32, 15], [40, 15], [27, 16],
    [32, 16], [33, 16], [42, 16], [29, 17], [46, 17], [31, 18], [15, 19], [26, 19], [29, 19], [30, 19], [32, 19],
    [35, 19], [38, 19], [28, 21], [11, 22], [35, 22], [21, 24], [22, 24], [23, 24], [44, 25], [27, 30], [24, 35],
    [18, 37], [21, 37], [23, 37], [24, 37], [27, 37], [18, 39], [24, 39], [30, 39], [24, 40], [30, 40], [24, 41],
    [30, 41], [16, 42], [18, 42], [20, 42], [21, 42], [22, 42], [24, 42], [26, 42], [27, 42], [28, 42], [30, 42],
    [32, 42], [22, 43], [24, 43], [26, 43], [28, 43], [16, 44], [18, 44], [20, 44], [22, 44], [24, 44], [26, 44],
    [28, 44], [30, 44], [32, 44], [24, 45], [26, 45], [22, 46], [24, 46], [26, 46],
  ],
  // prettier-ignore
  tel_marum: [
    [24, 6], [30, 6], [22, 8], [24, 8], [26, 8], [28, 8], [30, 8], [32, 8], [34, 8], [36, 8], [39, 8], [25, 9], [27, 9],
    [29, 9], [30, 9], [27, 10], [30, 10], [33, 10], [18, 11], [25, 11], [27, 11], [28, 11], [29, 11], [30, 11],
    [25, 12], [22, 13], [23, 13], [24, 13], [25, 13], [26, 13], [22, 14], [22, 15], [24, 15], [27, 15], [28, 15],
    [27, 16], [22, 17], [25, 17], [28, 17], [29, 17], [20, 18], [21, 18], [22, 18], [23, 18], [24, 18], [25, 18],
    [27, 18], [30, 18], [31, 18], [33, 18], [36, 18], [41, 18], [24, 19], [26, 19], [35, 19], [37, 19], [19, 20],
    [22, 20], [28, 20], [31, 20], [33, 20], [34, 20], [22, 21], [27, 21], [34, 21], [37, 21], [40, 21], [23, 22],
    [17, 23], [19, 23], [21, 23], [23, 23], [25, 23], [27, 23], [29, 23], [30, 23], [31, 23], [34, 23], [20, 24],
    [28, 24], [39, 26], [22, 31], [18, 37], [21, 37], [24, 37], [27, 37], [30, 37], [13, 38], [24, 38], [11, 39],
    [14, 39], [17, 39], [18, 39], [20, 39], [21, 39], [23, 39], [24, 39], [26, 39], [27, 39], [29, 39], [30, 39],
    [32, 39], [23, 40], [24, 40], [20, 41], [22, 41], [24, 41], [26, 41], [28, 41], [30, 41], [32, 41], [34, 41],
    [36, 41], [14, 42], [16, 42], [17, 42], [18, 42], [19, 42], [20, 42], [21, 42], [22, 42], [24, 42], [26, 42],
    [27, 42], [28, 42], [29, 42], [30, 42], [32, 42], [22, 43], [24, 43], [26, 43], [28, 43], [30, 43], [32, 43],
    [34, 43], [16, 44], [17, 44], [18, 44], [19, 44], [20, 44], [22, 44], [24, 44], [26, 44], [28, 44], [30, 44],
    [32, 44], [17, 46], [19, 46], [22, 46], [24, 46], [26, 46], [28, 46],
  ],
  // prettier-ignore
  tel_marum_2: [
    [25, 2], [25, 6], [31, 9], [33, 11], [36, 11], [46, 11], [28, 12], [30, 12], [32, 12], [29, 14], [30, 14], [32, 14],
    [32, 15], [28, 16], [30, 16], [32, 16], [21, 18], [31, 18], [34, 18], [36, 18], [37, 18], [16, 19], [34, 19], [36, 19],
    [42, 19], [15, 20], [44, 20], [23, 21], [31, 21], [34, 21], [37, 21], [40, 21], [47, 21], [33, 22], [27, 23], [32, 23],
    [40, 23], [29, 26], [37, 26], [46, 29], [29, 34], [18, 37], [21, 37], [24, 37], [27, 37], [30, 37], [18, 39], [21, 39],
    [24, 39], [27, 39], [24, 40], [16, 42], [18, 42], [20, 42], [21, 42], [22, 42], [24, 42], [26, 42], [27, 42], [28, 42],
    [30, 42], [32, 42], [16, 44], [18, 44], [20, 44], [22, 44], [24, 44], [26, 44], [28, 44], [30, 44], [32, 44], [22, 46],
    [24, 46], [26, 46],
  ],
  // prettier-ignore
  tel_marum_3: [
    [25, 2], [8, 4], [27, 5], [28, 5], [30, 5], [25, 6], [29, 6], [23, 8], [30, 8], [32, 8], [33, 8], [34, 8],
    [44, 8], [35, 9], [28, 10], [30, 10], [32, 10], [34, 10], [36, 10], [10, 11], [30, 11], [34, 11], [29, 12], [30, 12],
    [31, 12], [32, 12], [35, 12], [21, 13], [36, 13], [33, 14], [26, 15], [32, 15], [40, 15], [41, 15], [43, 15], [32, 16],
    [29, 18], [32, 18], [35, 18], [31, 19], [30, 20], [38, 20], [27, 21], [37, 21], [4, 23], [43, 25], [26, 32], [18, 37],
    [21, 37], [24, 37], [27, 37], [30, 37], [18, 39], [21, 39], [24, 39], [27, 39], [30, 39], [24, 40], [16, 42], [18, 42],
    [20, 42], [21, 42], [22, 42], [24, 42], [26, 42], [27, 42], [28, 42], [30, 42], [32, 42], [16, 44], [18, 44], [20, 44],
    [22, 44], [24, 44], [26, 44], [28, 44], [30, 44], [32, 44], [22, 46], [24, 46], [26, 46],
  ],
  // prettier-ignore
  umm_zeitoun: [
    [8, 7], [14, 7], [13, 9], [23, 9], [6, 11], [8, 11], [10, 11], [2, 12], [3, 12], [13, 12], [20, 12], [8, 13],
    [9, 13], [10, 13], [12, 13], [14, 13], [16, 13], [15, 14], [9, 15], [12, 15], [15, 15], [11, 17], [19, 17], [6, 18],
    [12, 18], [15, 18], [18, 18], [21, 18], [8, 19], [9, 19], [25, 19], [8, 20], [17, 21], [30, 22], [36, 22], [37, 22],
    [8, 23], [10, 23], [37, 23], [14, 24], [23, 27], [30, 30], [6, 32], [23, 33], [14, 35], [15, 35], [17, 35],
    [24, 36], [17, 37], [20, 37], [23, 37], [26, 37], [29, 37], [24, 38], [25, 38], [18, 39], [21, 39], [24, 39],
    [27, 39], [30, 39], [23, 40], [14, 41], [15, 42], [17, 42], [19, 42], [21, 42], [23, 42], [24, 42], [25, 42],
    [26, 42], [27, 42], [29, 42], [31, 42], [16, 43], [15, 44], [17, 44], [19, 44], [21, 44], [22, 44], [23, 44],
    [24, 44], [25, 44], [26, 44], [27, 44], [28, 44], [29, 44], [31, 44], [25, 45], [28, 45],
  ],
  // prettier-ignore
  umm_zeitoun_2: [
    [24, 3], [23, 9], [38, 11], [29, 12], [24, 14], [26, 14], [28, 14], [33, 14], [24, 15], [41, 15], [4, 16], [5, 16],
    [15, 16], [22, 16], [24, 16], [26, 16], [28, 16], [30, 16], [27, 17], [23, 18], [26, 18], [29, 18], [26, 19],
    [27, 19], [34, 19], [36, 20], [39, 20], [20, 21], [23, 21], [26, 21], [29, 21], [32, 21], [8, 22], [25, 22],
    [38, 22], [24, 23], [32, 23], [28, 24], [22, 25], [29, 26], [38, 29], [23, 31], [21, 34], [25, 34], [25, 35],
    [25, 36], [17, 37], [20, 37], [23, 37], [26, 37], [29, 37], [25, 38], [24, 39], [23, 40], [15, 42], [17, 42],
    [18, 42], [19, 42], [21, 42], [23, 42], [24, 42], [25, 42], [27, 42], [29, 42], [30, 42], [31, 42], [15, 44],
    [17, 44], [19, 44], [21, 44], [22, 44], [23, 44], [24, 44], [25, 44], [26, 44], [27, 44], [28, 44], [29, 44],
    [30, 44], [31, 44], [24, 45], [28, 45], [22, 46], [23, 46], [24, 46], [25, 46], [26, 46], [22, 47], [24, 47],
    [26, 47], [28, 47],
  ],
  // prettier-ignore
  umm_zeitoun_3: [
    [13, 6], [8, 7], [23, 9], [14, 10], [9, 12], [11, 12], [13, 12], [0, 13], [9, 13], [3, 14], [4, 14], [7, 14],
    [9, 14], [11, 14], [13, 14], [15, 14], [44, 14], [12, 15], [30, 15], [5, 16], [8, 16], [11, 16], [14, 16], [11, 17],
    [12, 17], [19, 17], [20, 17], [14, 18], [8, 19], [11, 19], [14, 19], [17, 19], [24, 19], [10, 20], [16, 20], [9, 21],
    [27, 21], [36, 21], [19, 22], [25, 22], [26, 22], [28, 22], [6, 23], [14, 24], [40, 24], [41, 24], [43, 24], [5, 25],
    [6, 25], [20, 25], [21, 25], [23, 25], [30, 26], [23, 27], [6, 32], [33, 34], [18, 37], [21, 37], [24, 37], [27, 37],
    [30, 37], [18, 39], [21, 39], [24, 39], [27, 39], [30, 39], [24, 40], [16, 42], [18, 42], [20, 42], [21, 42], [22, 42],
    [24, 42], [26, 42], [27, 42], [28, 42], [30, 42], [32, 42], [16, 44], [18, 44], [20, 44], [22, 44], [24, 44], [26, 44],
    [28, 44], [30, 44], [32, 44], [22, 46], [24, 46], [26, 46], [28, 46],
  ],
  // prettier-ignore
  umm_zeitoun_4: [
    [24, 3], [25, 3], [18, 6], [29, 6], [17, 7], [32, 7], [33, 7], [35, 7], [36, 7], [16, 8], [32, 8], [15, 9],
    [17, 9], [18, 9], [20, 9], [20, 10], [33, 10], [11, 11], [34, 11], [35, 11], [37, 11], [3, 12], [32, 12], [26, 13],
    [31, 13], [18, 14], [15, 15], [12, 16], [14, 16], [16, 16], [12, 17], [3, 18], [10, 18], [12, 18], [14, 18], [16, 18],
    [18, 18], [15, 19], [11, 20], [14, 20], [14, 21], [22, 21], [8, 23], [11, 23], [14, 23], [17, 23], [20, 23], [23, 23],
    [28, 23], [13, 24], [12, 25], [20, 25], [10, 27], [17, 28], [26, 31], [9, 36], [18, 37], [21, 37], [24, 37], [27, 37],
    [30, 37], [18, 39], [21, 39], [24, 39], [27, 39], [30, 39], [24, 40], [16, 42], [17, 42], [18, 42], [20, 42], [22, 42],
    [23, 42], [24, 42], [26, 42], [27, 42], [28, 42], [29, 42], [30, 42], [32, 42], [16, 44], [18, 44], [19, 44], [20, 44],
    [21, 44], [22, 44], [23, 44], [24, 44], [25, 44], [26, 44], [27, 44], [28, 44], [29, 44], [30, 44], [32, 44], [21, 46],
    [22, 46], [23, 46], [24, 46], [25, 46], [26, 46], [27, 46],
  ],
  // prettier-ignore
  qarn_hadid: [
    [20, 2], [19, 4], [25, 4], [27, 4], [35, 4], [26, 5], [19, 6], [21, 6], [23, 6], [25, 6], [27, 6], [20, 7],
    [25, 7], [20, 8], [12, 9], [24, 10], [26, 10], [12, 11], [13, 11], [17, 11], [23, 12], [24, 12], [31, 12], [33, 13],
    [17, 14], [20, 14], [23, 14], [26, 14], [29, 14], [37, 14], [22, 15], [32, 15], [21, 16], [29, 16], [30, 16], [24, 17],
    [19, 18], [34, 23], [33, 26], [18, 27], [40, 30], [34, 31], [35, 31], [36, 32], [37, 32], [18, 35], [21, 35], [24, 35],
    [27, 35], [30, 35], [19, 37], [22, 37], [25, 37], [28, 37], [31, 37], [24, 38], [38, 38], [16, 40], [18, 40], [20, 40],
    [22, 40], [24, 40], [25, 40], [26, 40], [27, 40], [28, 40], [30, 40], [32, 40], [25, 41], [16, 42], [18, 42], [20, 42],
    [22, 42], [23, 42], [24, 42], [25, 42], [26, 42], [27, 42], [28, 42], [29, 42], [30, 42], [32, 42], [23, 44], [24, 44],
    [25, 44], [26, 44], [27, 44],
  ],
  // prettier-ignore
  qarn_hadid_2: [
    [28, 4], [10, 5], [12, 7], [14, 7], [16, 7], [25, 7], [16, 8], [24, 8], [25, 8], [10, 9], [12, 9], [13, 9],
    [14, 9], [16, 9], [18, 9], [26, 9], [15, 10], [16, 10], [34, 10], [35, 10], [1, 11], [11, 11], [14, 11], [16, 11],
    [17, 11], [14, 13], [13, 14], [14, 14], [13, 15], [21, 15], [22, 15], [22, 16], [13, 17], [14, 17], [17, 17], [20, 17],
    [20, 18], [10, 20], [9, 21], [16, 22], [22, 22], [39, 29], [45, 29], [8, 30], [18, 37], [21, 37], [24, 37], [27, 37],
    [30, 37], [39, 38], [18, 39], [21, 39], [24, 39], [27, 39], [30, 39], [24, 40], [21, 41], [24, 41], [27, 41], [30, 41],
    [16, 42], [18, 42], [20, 42], [22, 42], [24, 42], [26, 42], [27, 42], [28, 42], [30, 42], [32, 42], [20, 43], [22, 43],
    [24, 43], [26, 43], [28, 43], [16, 44], [18, 44], [20, 44], [22, 44], [24, 44], [26, 44], [28, 44], [30, 44], [32, 44],
    [22, 45], [24, 45], [26, 45], [22, 46], [24, 46], [26, 46],
  ],
  // prettier-ignore
  qarn_hadid_3: [
    [22, 3], [23, 3], [24, 3], [28, 4], [29, 4], [5, 5], [27, 6], [20, 7], [10, 8], [11, 8], [12, 8], [14, 8], [36, 8],
    [9, 9], [12, 10], [37, 10], [6, 11], [28, 11], [29, 11], [0, 12], [4, 12], [12, 12], [14, 12], [16, 12], [21, 12],
    [9, 13], [5, 14], [7, 14], [11, 14], [15, 14], [9, 15], [16, 15], [33, 15], [10, 16], [18, 16], [2, 17], [5, 17],
    [8, 17], [11, 17], [14, 17], [22, 17], [7, 18], [6, 19], [14, 19], [39, 19], [4, 21], [10, 21], [20, 25], [3, 30],
    [21, 30], [23, 31], [24, 31], [23, 36], [25, 36], [18, 37], [21, 37], [24, 37], [25, 37], [27, 37], [30, 37],
    [19, 38], [22, 38], [23, 38], [25, 38], [28, 38], [31, 38], [20, 39], [23, 39], [26, 39], [29, 39], [24, 40],
    [19, 41], [21, 41], [23, 41], [25, 41], [27, 41], [28, 41], [16, 42], [18, 42], [20, 42], [22, 42], [24, 42],
    [26, 42], [28, 42], [30, 42], [32, 42], [21, 43], [23, 43], [25, 43], [27, 43], [29, 43], [22, 44], [24, 44],
    [26, 44], [23, 45], [25, 45], [22, 46], [24, 46], [26, 46], [25, 47],
  ],  // prettier-ignore
  long_crest: [
    [17, 12], [19, 12], [17, 14], [19, 14], [24, 14], [24, 15], [17, 16], [19, 16], [19, 17], [24, 17], [17, 18],
    [19, 18], [24, 18], [17, 19], [19, 19], [15, 20], [17, 20], [19, 20], [21, 20], [24, 20], [17, 21], [19, 21],
    [21, 21], [24, 21], [15, 22], [17, 22], [19, 22], [17, 23], [19, 23], [24, 23], [17, 24], [19, 24], [21, 24],
    [24, 24], [19, 25], [17, 26], [19, 26], [24, 26], [24, 27], [17, 28], [19, 28], [71, 65], [76, 67], [78, 67],
    [86, 67], [71, 68], [77, 68], [71, 69], [76, 69], [78, 69], [76, 70], [71, 71], [72, 71], [74, 71], [76, 71],
    [78, 71], [63, 72], [71, 72], [76, 72], [78, 72], [75, 73], [76, 73], [78, 73], [80, 73], [71, 74], [74, 74],
    [76, 74], [78, 74], [71, 75], [74, 75], [76, 75], [78, 75], [80, 75], [82, 75], [76, 76], [78, 76], [84, 76],
    [71, 77], [76, 77], [78, 77], [88, 77], [71, 78], [73, 78], [76, 78], [72, 79], [76, 79], [78, 79], [80, 79],
    [71, 80], [70, 81], [71, 81], [76, 81], [78, 81], [77, 82], [76, 83], [78, 83], [86, 85], [69, 90],
  ],
};

/** `authored` with the tiles code stands a force on (`FORMED_UP`) beside it; the very object for a map with none. */
export function withFormedUp(id: string, authored: AuthoredTiles): AuthoredTiles {
  const formed = Object.hasOwn(FORMED_UP, id) ? (FORMED_UP[id] as readonly (readonly [number, number])[]) : [];
  const view = Object.hasOwn(TREE_FORMED_VIEW_TILES, id) ? { formedView: TREE_FORMED_VIEW_TILES[id] as number } : {};
  return formed.length === 0 ? authored : { starts: authored.starts, points: authored.points, formed, ...view };
}

/** What the manifest holds for map `id`, and where code stands a force on it: nothing for a map that does not draw its
 *  plants in clumps. */
export function authoredFor(id: string): AuthoredTiles {
  const written = (mapManifest as Readonly<Record<string, MapSummary>>)[id]?.authored;
  return written === undefined ? NONE : withFormedUp(id, written);
}

type MaskMap = Pick<ParsedMap, 'width' | 'height' | 'blocked' | 'boulder' | 'elevation' | 'markers' | 'zones' | 'tunnels' | 'grove'>;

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
  /** Where code stands a body (`FORMED_UP`). */
  readonly formed: Uint8Array;
}

export function protectedTiles(map: MaskMap, authored: AuthoredTiles): ProtectedTiles {
  const { width, height } = map;
  const places = new Uint8Array(width * height);
  const camps = new Uint8Array(width * height);
  const routes = new Uint8Array(width * height);
  const formed = new Uint8Array(width * height);
  for (const [x, y] of authored.formed ?? []) if (x >= 0 && y >= 0 && x < width && y < height) formed[Math.floor(y) * width + Math.floor(x)] = 1;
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
  return { places, camps, routes, formed };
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
 * within `TREE_LANE_CLEAR_TILES` of a lane, within `TREE_FORMED_CLEAR_TILES` of a tile code stands a body on, or within
 * `TREE_CAMP_CLEAR_TILES` of a camp, counted in whole tiles along
 * either axis. A trunk anywhere on a tile that reads 0 is therefore at least that far from the nearest edge of every
 * protected tile. A camp's ground reads 1 + `TREE_CLEAR_CAMP`, every other kept tile 1; a camp's ground is the tiles
 * within `TREE_CAMP_CLEAR_TILES` of the camp, those within `TREE_CLEAR_TILES` of a protected place that lies there, and
 * those within `TREE_FORMED_CLEAR_TILES` of a tile code stands a body on.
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
  // Where code stands a body is a camp's ground in small: no tree of a group within a tile, and a grove tile within a
  // tile draws its shrub. An authored grove tile's tree is not a tree of a group, so the first bit alone would leave it.
  // In an olive basin the groves are the cover and are planted close, so there a stood body clears those tiles and no
  // more (they join after the spread below). Spread as a camp's ground it took 14 of Umm Zeitoun's 33 olives where 3
  // stood over a body.
  const orchard = map.grove === ORCHARD_GROVE;
  if (!orchard) grow(kept.formed, TREE_FORMED_CLEAR_TILES, width, height, near);
  // A place on a camp's ground is part of the camp (a unit the mission places at the edge of its force), so the ground
  // within `placeClear` of it is the camp's too.
  const edge = new Uint8Array(width * height);
  for (let t = 0; t < edge.length; t++) edge[t] = near[t] !== 0 && kept.places[t] !== 0 ? 1 : 0;
  grow(edge, placeClear, width, height, near);
  if (orchard) grow(kept.formed, TREE_FORMED_CLEAR_TILES, width, height, near);
  for (let t = 0; t < out.length; t++) if (near[t] !== 0) out[t] = 1 + TREE_CLEAR_CAMP;
  // GH-3389: and the tiles in front of a stood body, as the camera sees it. No tree of a group; a grove there keeps its trees.
  const view = authored.formedView ?? 0;
  for (let t = 0; view > 0 && t < out.length; t++) {
    if (kept.formed[t] === 0) continue;
    const x = t % width;
    const y = (t - x) / width;
    for (let ny = y; ny <= Math.min(height - 1, y + view); ny++) for (let nx = x; nx <= Math.min(width - 1, x + view); nx++) if (out[ny * width + nx] === 0) out[ny * width + nx] = 1;
  }
  // Every such tile is within `TREE_CLEAR_TILES` of its marker already, so the bit never turns a 0 into a kept tile.
  const reach = Math.floor(TREE_MIDDLE_TILES);
  for (const [mx, my] of Object.values(map.markers)) {
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const x = mx + dx;
        const y = my + dy;
        if (x < 0 || y < 0 || x >= width || y >= height || dx * dx + dy * dy > TREE_MIDDLE_TILES * TREE_MIDDLE_TILES) continue;
        out[y * width + x] = (out[y * width + x] as number) | TREE_CLEAR_MIDDLE;
      }
    }
  }
  return out;
}
