/**
 * GH-3187, a map's `land.ground: "calm"`: the land field. One map-sized field that says where the open ground carries brown
 * earth and where a plateau's top has earth in its joints. The land ground program reads it once a pixel (`mesh.ts`,
 * `terrain2BlendGlsl`'s `land`), and the builders ask it the same questions on the CPU: where loose stone lies
 * (`landGravelAt`, `scatter.ts`) and where a rock top holds earth (`landTopPocketAt`, `decor-place.ts`).
 *
 * The picture the lead approved (round 3 of the mock): the plain is the open ground's own sand, with no pale tone; brown
 * earth, weak and soft-edged, lies only at the foot of the cliffs and in the pass; a rock top is calm, with small earth joints
 * near its edges and no large patches. Two of the four bytes are in use:
 *
 *   R  earth, 0 to 1: full at a cliff's foot and gone `LAND_EARTH_REACH_MIN` to `LAND_EARTH_REACH_MAX` tiles out, and
 *      `LAND_PASS_SHARE` through a pass (open ground with a cliff close on two opposite sides); broken by a noise, and 0
 *      everywhere else, so the plain is the open ground's own sand and the program skips the earth image there.
 *   B  pockets, 0 to 1, on a rock top only: where the top's rock hands weight to earth. The height blend then cuts the two on
 *      the rock image's own height, so the rock stands proud and the earth lies in its joints. Small, and in a band along
 *      the top's edge only.
 *   G  dust, 0 to 1, only with `TerrainInput.landFields` (GH-3325, the coastal plain's ground): grey concrete dust on the open
 *      ground within `LAND_DUST_REACH` tiles of a building. 0 on every other map.
 *   A  limestone, 0 to 1, only with `TerrainInput.pasture` (GH-3392, `pasture.ts`). 0 on every other map.
 *
 * With `landFields` R means something else on open ground: the red-brown field soil of the plain, in large soft-edged
 * patches (`landFieldAt`), never within `LAND_FIELD_HOUSE_LO` tiles of a building; a cliff's foot gets no earth (kurkar
 * crumbles into sand) and a rock top no pockets.
 *
 * It reads the map's cliffs alone (blocked `^` tiles), which no building collapse changes, so it is built once a mission.
 * Everything here is a pure function of the map's grids and of a world position, so a decor rule can ask the same question
 * the ground does (`landTopPocketAt`). Presentation only: nothing here is read by the sim.
 */
import { DECOR_GROVE, DECOR_RIDGE } from './shared';
import { T2_SOIL_SOFT_SHARE } from './terrain2';
import { fbm2 } from './noise';
import { pastureShares } from './pasture';
import { bedNear, lowGroundAt, lowPlanOf, openShares } from './low-ground';
import type { TerrainInput } from './types';

/** Texels a side, stretched over the map like the macro field (5.3 a tile on a 48-tile map). */
export const LAND_SIZE = 256;
/** GH-3394: the texels a side of one map's field. `LAND_SIZE`, but a wadi gets as many again for each 48 tiles past the first
 *  48: its cut bank is a line a third of a tile wide, and at 2.7 texels a tile a large map lost a third of it. */
export const landFieldSize = (input: Pick<TerrainInput, 'width' | 'height' | 'lowGround'>): number =>
  input.lowGround === 'gravel' ? LAND_SIZE * Math.max(1, Math.ceil(Math.max(input.width, input.height) / 48)) : LAND_SIZE;
/** Earth reaches this far from a cliff's foot, in tiles, by a slow noise of `LAND_EARTH_REACH_TILES` a cycle. */
export const LAND_EARTH_REACH_MIN = 1.3;
export const LAND_EARTH_REACH_MAX = 2.8;
export const LAND_EARTH_REACH_TILES = 7;
/** A finer noise (tiles a cycle) thins it unevenly, never below this share. */
export const LAND_EARTH_BREAK_TILES = 3.1;
export const LAND_EARTH_BREAK_FLOOR = 0.55;
/** Open ground is a pass where a cliff stands within this many tiles on two opposite sides; its earth is this share. */
export const LAND_PASS_TILES = 8;
export const LAND_PASS_SHARE = 0.8;
/** How far the field looks for a cliff, in tiles. */
export const LAND_CLIFF_REACH = 3;
/** Pockets: `smoothstep(LO, HI, noise)` of a noise of `LAND_POCKET_TILES` a cycle, times `LAND_POCKET_MAX`. */
export const LAND_POCKET_TILES = 0.9;
export const LAND_POCKET_OCTAVES = 2;
export const LAND_POCKET_LO = 0.12;
export const LAND_POCKET_HI = 0.45;
export const LAND_POCKET_MAX = 0.5;
/**
 * A pocket lies in a band along a top's edge. None within `LAND_POCKET_EDGE_LO` of a tile that is not cliff, full strength
 * from `LAND_POCKET_EDGE_HI` (tiles): earth at the rim and on the ledges matched the open ground beside it in the real
 * frame, and a blocked edge read as walkable. And none further in than `LAND_POCKET_IN_HI`, fading from `LAND_POCKET_IN_LO`:
 * the middle of a top is calm rock.
 */
export const LAND_POCKET_EDGE_LO = 0.35;
export const LAND_POCKET_EDGE_HI = 0.85;
export const LAND_POCKET_IN_LO = 1.5;
export const LAND_POCKET_IN_HI = 2.3;
/**
 * The land program's own numbers (`mesh.ts`, `terrain2BlendGlsl`'s `land`). The earth image takes the ground over where the
 * field is between `LAND_EARTH_CUT_LO` and `LAND_EARTH_CUT_HI`; the earth's tone is mixed in at `LAND_EARTH_TONE` of its
 * weight on open ground ("weak"), most of it on the field's own soft value, and at `LAND_JOINT_TONE` in a rock top's joints,
 * which are small. The program has its own key suffix.
 */
export const LAND_EARTH_CUT_LO = 0.45;
export const LAND_EARTH_CUT_HI = 0.9;
export const LAND_EARTH_TONE = 0.55;
export const LAND_JOINT_TONE = 0.5;
export const LAND_KEY = '-land';
/** GH-3392: the suffix of the land program that also reads the field's limestone. */
export const LAND_LIME_KEY = '-lime';
/**
 * Loose stone on the plain (`decor-place.ts`'s chips and outcrops, `scatter.ts`'s calm flecks) lies in gravel: on a tile
 * within `LAND_GRAVEL_CLIFF_TILES` of a cliff's foot, and in the few patches where a noise of `LAND_GRAVEL_TILES` a cycle is
 * over `LAND_GRAVEL_CUT`. The plain between is bare.
 */
export const LAND_GRAVEL_TILES = 9;
export const LAND_GRAVEL_CUT = 0.3;
export const LAND_GRAVEL_CLIFF_TILES = 2;
/**
 * GH-3325, the coastal plain's ground (`TerrainInput.landFields`). Field soil lies where a noise of `LAND_FIELD_TILES` a cycle is
 * over `LAND_FIELD_LO`, full from `LAND_FIELD_HI`: about a third of the open ground, in patches some 8 tiles across with an
 * edge about a tile wide. None within `LAND_FIELD_HOUSE_LO` tiles of a building, full from `LAND_FIELD_HOUSE_HI`. Dust lies
 * against a building and is gone `LAND_DUST_REACH` tiles out, thinned by a noise of `LAND_DUST_BREAK_TILES` a cycle, never
 * below `LAND_DUST_BREAK_FLOOR`. How far the field looks for a building: `LAND_HOUSE_REACH` tiles.
 */
export const LAND_FIELD_TILES = 16;
export const LAND_FIELD_LO = 0.02;
export const LAND_FIELD_HI = 0.2;
// Round 2, after run 13: 4 and 6 (were 2 and 4). A patch between houses read as a spill or a track; fields now lie outside
// the built-up ground.
export const LAND_FIELD_HOUSE_LO = 4;
export const LAND_FIELD_HOUSE_HI = 6;
export const LAND_DUST_REACH = 2;
export const LAND_DUST_BREAK_TILES = 2.3;
export const LAND_DUST_BREAK_FLOOR = 0.6;
export const LAND_HOUSE_REACH = 6;
/** Round 2: no field soil on a camp's ground (`TerrainInput.treeClear`'s second bit), and it is back in full this many tiles
 *  out. Run 12's assembly area lay on the biggest field, so the force stood on the darkest ground of the map. */
export const LAND_FIELD_CAMP_TILES = 2;
/**
 * GH-3389, the olive basin (`TerrainInput.landOrchard`). A worked grove stands on tilled earth: R is `LAND_ORCHARD_SHARE` on
 * a grove tile and gone `LAND_ORCHARD_REACH` tiles past its edge, thinned by a noise of `LAND_ORCHARD_BREAK_TILES` a cycle,
 * never below `LAND_ORCHARD_BREAK_FLOOR`. Where a cliff's foot or a pass asks for more, that stands.
 */
export const LAND_ORCHARD_SHARE = 0.95;
export const LAND_ORCHARD_REACH = 0.9;
export const LAND_ORCHARD_BREAK_TILES = 2.7;
export const LAND_ORCHARD_BREAK_FLOOR = 0.75;
const SEED_ORCHARD = 3251;
const SEED_FIELD = 3221;
const SEED_DUST = 3229;
const SEED_GRAVEL = 3217;
const SEED_REACH = 3191;
const SEED_BREAK = 3203;
const SEED_POCKET = 3209;

export interface LandField {
  readonly size: number;
  /** `size * size * 4` bytes, row-major, RGBA. */
  readonly data: Uint8Array;
}

function smoothstep(lo: number, hi: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/** True on a `^` cliff tile the ground draws as a block (a crown's smooth summit is rock too, but it has no foot). */
function isCliff(input: TerrainInput, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= input.width || y >= input.height) return false;
  const t = y * input.width + x;
  return input.blocked[t] !== 0 && input.decor !== undefined && input.decor !== null && input.decor[t] === DECOR_RIDGE;
}

/** True on a blocked tile that is not a cliff: a building (a `b`, `d` or `~` tile is on the other mask and is not one). */
function isHouse(input: TerrainInput, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= input.width || y >= input.height) return false;
  return input.blocked[y * input.width + x] !== 0 && !isCliff(input, x, y);
}

/** Tiles from a world point to the nearest building tile's edge (0 inside one), or Infinity when none is within reach. */
export function landHouseDistance(input: TerrainInput, px: number, pz: number): number {
  const reach = LAND_HOUSE_REACH;
  const hx = Math.floor(px);
  const hz = Math.floor(pz);
  let best = Infinity;
  for (let dz = -reach; dz <= reach; dz++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const tx = hx + dx;
      const tz = hz + dz;
      if (!isHouse(input, tx, tz)) continue;
      const d = Math.hypot(Math.max(tx - px, 0, px - (tx + 1)), Math.max(tz - pz, 0, pz - (tz + 1)));
      if (d < best) best = d;
    }
  }
  return best;
}

/** Tiles from a world point to the nearest tile of a camp's ground (0 on one), or Infinity when none is within
 *  `LAND_FIELD_CAMP_TILES` or the map names no camp. */
export function landCampDistance(input: TerrainInput, px: number, pz: number): number {
  const clear = input.treeClear;
  if (clear === undefined || clear === null) return Infinity;
  const reach = LAND_FIELD_CAMP_TILES;
  const hx = Math.floor(px);
  const hz = Math.floor(pz);
  let best = Infinity;
  for (let dz = -reach; dz <= reach; dz++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const tx = hx + dx;
      const tz = hz + dz;
      if (tx < 0 || tz < 0 || tx >= input.width || tz >= input.height || ((clear[tz * input.width + tx] as number) & 2) === 0) continue;
      const d = Math.hypot(Math.max(tx - px, 0, px - (tx + 1)), Math.max(tz - pz, 0, pz - (tz + 1)));
      if (d < best) best = d;
    }
  }
  return best;
}

/** The field-soil share at a world point of open ground, `house` tiles from the nearest building: 0 to 1. */
export function landFieldAt(px: number, pz: number, house: number): number {
  const away = smoothstep(LAND_FIELD_HOUSE_LO, LAND_FIELD_HOUSE_HI, house);
  if (away <= 0) return 0;
  return away * smoothstep(LAND_FIELD_LO, LAND_FIELD_HI, fbm2(px, pz, LAND_FIELD_TILES, 2, SEED_FIELD));
}

/** Whether a world point lies on a field patch's edge: the patch noise inside its soft band. Reads no grid, so no collapse moves it. */
export function landFieldEdgeAt(px: number, pz: number): boolean {
  const share = smoothstep(LAND_FIELD_LO, LAND_FIELD_HI, fbm2(px, pz, LAND_FIELD_TILES, 2, SEED_FIELD));
  return share > 0.1 && share < 0.9;
}

/** Tiles from a world point to the nearest grove tile's edge (0 on one), or Infinity when none is within a tile. */
export function landGroveDistance(input: TerrainInput, px: number, pz: number): number {
  const decor = input.decor;
  if (decor === undefined || decor === null) return Infinity;
  const hx = Math.floor(px);
  const hz = Math.floor(pz);
  let best = Infinity;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tx = hx + dx;
      const tz = hz + dz;
      if (tx < 0 || tz < 0 || tx >= input.width || tz >= input.height || decor[tz * input.width + tx] !== DECOR_GROVE) continue;
      const d = Math.hypot(Math.max(tx - px, 0, px - (tx + 1)), Math.max(tz - pz, 0, pz - (tz + 1)));
      if (d < best) best = d;
    }
  }
  return best;
}

/** The tilled-earth share at a world point, `grove` tiles from the nearest grove tile's edge: 0 to `LAND_ORCHARD_SHARE`. */
export function landOrchardAt(px: number, pz: number, grove: number): number {
  if (!(grove < LAND_ORCHARD_REACH)) return 0;
  const fine = 0.5 + 0.5 * fbm2(px, pz, LAND_ORCHARD_BREAK_TILES, 2, SEED_ORCHARD);
  return LAND_ORCHARD_SHARE * (1 - smoothstep(0, LAND_ORCHARD_REACH, grove)) * (LAND_ORCHARD_BREAK_FLOOR + (1 - LAND_ORCHARD_BREAK_FLOOR) * Math.min(1, Math.max(0, fine)));
}

/** The dust share at a world point of open ground, `house` tiles from the nearest building: 0 to 1, 0 from the reach on. */
export function landDustAt(px: number, pz: number, house: number): number {
  if (!(house < LAND_DUST_REACH)) return 0;
  const fine = 0.5 + 0.5 * fbm2(px, pz, LAND_DUST_BREAK_TILES, 2, SEED_DUST);
  return (1 - smoothstep(0, LAND_DUST_REACH, house)) * (LAND_DUST_BREAK_FLOOR + (1 - LAND_DUST_BREAK_FLOOR) * Math.min(1, Math.max(0, fine)));
}

/**
 * Each tile's pass share, 0 or 1: an open tile with a cliff within `LAND_PASS_TILES` tiles on two opposite sides (west and
 * east along its row, or north and south along its column), then a 3 x 3 mean, so a pass's ends fade over a tile.
 */
export function landPasses(input: TerrainInput): Float32Array {
  const { width, height } = input;
  const raw = new Float32Array(width * height);
  const sees = (x: number, y: number, dx: number, dy: number): boolean => {
    for (let k = 1; k <= LAND_PASS_TILES; k++) if (isCliff(input, x + dx * k, y + dy * k)) return true;
    return false;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (isCliff(input, x, y)) continue;
      if ((sees(x, y, -1, 0) && sees(x, y, 1, 0)) || (sees(x, y, 0, -1) && sees(x, y, 0, 1))) raw[y * width + x] = 1;
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || isCliff(input, nx, ny)) continue;
          sum += raw[ny * width + nx] as number;
          n++;
        }
      }
      out[y * width + x] = n > 0 ? sum / n : 0;
    }
  }
  return out;
}

/** `grid` (one value a tile, at tile centres) read at a world point, bilinear, clamped at the map's edge. */
function tileBilinear(grid: Float32Array, width: number, height: number, px: number, pz: number): number {
  const gx = Math.min(width - 1, Math.max(0, px - 0.5));
  const gz = Math.min(height - 1, Math.max(0, pz - 0.5));
  const x0 = Math.floor(gx);
  const z0 = Math.floor(gz);
  const x1 = Math.min(width - 1, x0 + 1);
  const z1 = Math.min(height - 1, z0 + 1);
  const fx = gx - x0;
  const fz = gz - z0;
  const a = (grid[z0 * width + x0] as number) * (1 - fx) + (grid[z0 * width + x1] as number) * fx;
  const b = (grid[z1 * width + x0] as number) * (1 - fx) + (grid[z1 * width + x1] as number) * fx;
  return a * (1 - fz) + b * fz;
}

/** Tiles from a world point to the nearest cliff tile's edge (0 inside one), or Infinity when none is within reach. */
export function landCliffDistance(input: TerrainInput, px: number, pz: number): number {
  const reach = LAND_CLIFF_REACH;
  const hx = Math.floor(px);
  const hz = Math.floor(pz);
  let best = Infinity;
  for (let dz = -reach; dz <= reach; dz++) {
    const ez = Math.max(hz + dz - pz, 0, pz - (hz + dz + 1));
    if (ez >= best) continue;
    for (let dx = -reach; dx <= reach; dx++) {
      const ex = Math.max(hx + dx - px, 0, px - (hx + dx + 1));
      if (ex >= best || !isCliff(input, hx + dx, hz + dz)) continue;
      const d = Math.hypot(ex, ez);
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * The earth share at a world point of open ground, `dist` tiles from a cliff's foot and `pass` (0 to 1) inside a pass: full
 * at the foot, fading smoothly to nothing at the reach, which a slow noise moves; the pass's share where that is more; and
 * the whole thinned unevenly by a finer noise. 0 beyond the reach and outside a pass, exactly.
 */
export function landEarthAt(px: number, pz: number, dist: number, pass: number): number {
  // Past the longest reach and outside a pass there is none, whatever the noises say: most of a map.
  if (!(dist < LAND_EARTH_REACH_MAX) && pass <= 0) return 0;
  const slow = 0.5 + 0.5 * fbm2(px, pz, LAND_EARTH_REACH_TILES, 2, SEED_REACH);
  const reach = LAND_EARTH_REACH_MIN + (LAND_EARTH_REACH_MAX - LAND_EARTH_REACH_MIN) * Math.min(1, Math.max(0, slow));
  const foot = dist < reach ? 1 - smoothstep(0, reach, dist) : 0;
  const share = Math.max(foot, LAND_PASS_SHARE * pass);
  if (share <= 0) return 0;
  const fine = 0.5 + 0.5 * fbm2(px, pz, LAND_EARTH_BREAK_TILES, 2, SEED_BREAK);
  return share * (LAND_EARTH_BREAK_FLOOR + (1 - LAND_EARTH_BREAK_FLOOR) * Math.min(1, Math.max(0, fine * 1.6 - 0.3)));
}

/** Whether the open tile `(x, y)` lies in gravel: beside a cliff's foot, or in a gravel patch. */
export function landGravelAt(input: TerrainInput, x: number, y: number): boolean {
  const px = x + 0.5;
  const pz = y + 0.5;
  // GH-3394: a wadi and a salt flat have marks of their own (`low-marks.ts`).
  if (input.lowGround !== undefined) return false;
  // The tile's centre is half a tile from its own edge, so "within N tiles of the foot" is N - 0.5 from the centre.
  if (landCliffDistance(input, px, pz) <= LAND_GRAVEL_CLIFF_TILES - 0.5) return true;
  return fbm2(px, pz, LAND_GRAVEL_TILES, 2, SEED_GRAVEL) > LAND_GRAVEL_CUT;
}

/** The pocket share at a world point (meaningful on a rock top; the field writes 0 elsewhere). */
export function landPocketAt(px: number, pz: number): number {
  return LAND_POCKET_MAX * smoothstep(LAND_POCKET_LO, LAND_POCKET_HI, fbm2(px, pz, LAND_POCKET_TILES, LAND_POCKET_OCTAVES, SEED_POCKET));
}

/** Tiles from a point on a cliff tile to the nearest tile that is not one (the map's own edge is not an edge). */
export function landTopEdgeDistance(input: TerrainInput, px: number, pz: number): number {
  const hx = Math.floor(px);
  const hz = Math.floor(pz);
  const reach = LAND_CLIFF_REACH;
  let best = Infinity;
  for (let dz = -reach; dz <= reach; dz++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const tx = hx + dx;
      const tz = hz + dz;
      const ex = Math.max(tx - px, 0, px - (tx + 1));
      const ez = Math.max(tz - pz, 0, pz - (tz + 1));
      if (ex >= best || ez >= best) continue;
      if (tx < 0 || tz < 0 || tx >= input.width || tz >= input.height || isCliff(input, tx, tz)) continue;
      const d = Math.hypot(ex, ez);
      if (d < best) best = d;
    }
  }
  return best;
}

/** The pocket share at a point of a rock top: `landPocketAt` in a band along the top's edge, none at the rim or further in. */
export function landTopPocketAt(input: TerrainInput, px: number, pz: number): number {
  const d = landTopEdgeDistance(input, px, pz);
  if (!(d < LAND_POCKET_IN_HI)) return 0;
  return landPocketAt(px, pz) * smoothstep(LAND_POCKET_EDGE_LO, LAND_POCKET_EDGE_HI, d) * (1 - smoothstep(LAND_POCKET_IN_LO, LAND_POCKET_IN_HI, d));
}

/**
 * The move the land program makes on a rock top before the height blend, as plain arithmetic (the GLSL in `mesh.ts` is its
 * transcription): the rock hands `pocket` of its weight to earth. The two weights keep their sum.
 */
export function landMoves(rock: number, soil: number, pocket: number): { rock: number; soil: number } {
  const toSoil = rock * pocket;
  return { rock: rock - toSoil, soil: soil + toSoil };
}

/** Builds the land field for a map. */
export function buildLandField(input: TerrainInput): LandField {
  const { width, height } = input;
  const size = landFieldSize(input);
  const fields = input.landFields === true;
  const orchard = input.landOrchard === true;
  const passes = fields ? new Float32Array(0) : landPasses(input);
  const pasture = fields && input.pasture === true ? pastureShares(input) : null;
  const low = fields ? input.lowGround : undefined;
  const plan = low !== undefined ? lowPlanOf(input) : null;
  const openShare = low !== undefined || pasture !== null ? openShares(input) : null;
  const data = new Uint8Array(size * size * 4);
  const byte = (v: number): number => Math.min(255, Math.max(0, Math.round(v * 255)));
  // A wadi's tiles that the bed or its bank reaches: the rest of the map has neither, and is most of it.
  const wet = low === 'gravel' && plan !== null ? Array.from({ length: width * height }, (_, t) => bedNear(plan, width, height, t % width, Math.floor(t / width))) : null;
  for (let j = 0; j < size; j++) {
    const pz = ((j + 0.5) / size) * height;
    for (let i = 0; i < size; i++) {
      const px = ((i + 0.5) / size) * width;
      const o = (j * size + i) * 4;
      const tx = Math.min(width - 1, Math.floor(px));
      const tz = Math.min(height - 1, Math.floor(pz));
      const top = isCliff(input, tx, tz);
      if (fields) {
        // GH-3325: field soil and house dust on ground that is neither cliff nor building; nothing else.
        if (top || isHouse(input, tx, tz)) continue;
        if (low !== undefined && plan !== null && openShare !== null) {
          if (wet !== null && wet[tz * width + tx] !== true) continue;
          // GH-3394: a wadi's gravel or a salt flat's crust, on the map's low ground.
          const [r, g] = lowGroundAt(low, plan, width, height, px, pz);
          data[o] = byte(r);
          data[o + 1] = byte(g * tileBilinear(openShare, width, height, px, pz));
          continue;
        }
        if (pasture !== null && openShare !== null) {
          // GH-3392: limestone on the slopes and the damp hollows of a green hill.
          data[o + 1] = byte(pasture.hollowAt(px, pz) * tileBilinear(openShare, width, height, px, pz));
          data[o + 3] = byte(pasture.rockAt(px, pz));
          continue;
        }
        const house = landHouseDistance(input, px, pz);
        data[o] = byte(landFieldAt(px, pz, house) * smoothstep(0, LAND_FIELD_CAMP_TILES, landCampDistance(input, px, pz)));
        data[o + 1] = byte(landDustAt(px, pz, house));
        continue;
      }
      const earth = top ? 0 : landEarthAt(px, pz, landCliffDistance(input, px, pz), tileBilinear(passes, width, height, px, pz));
      // GH-3389: tilled earth under a grove, where the map is an olive basin; a building's pad takes none.
      const tilled = orchard && !top && input.blocked[tz * width + tx] === 0 ? landOrchardAt(px, pz, landGroveDistance(input, px, pz)) : 0;
      data[o] = byte(Math.max(earth, tilled));
      data[o + 2] = top ? byte(landTopPocketAt(input, px, pz)) : 0;
    }
  }
  return { size, data };
}

/**
 * GH-3325: the field's earth (R) and dust (G) at a world point, 0 to 1, read as the land program's linear filter reads the
 * texture: between texel centres, held at the map's edge.
 */
export function landSample(field: LandField, width: number, height: number, px: number, pz: number): [number, number] {
  const { size, data } = field;
  const u = Math.min(size - 1, Math.max(0, (px / width) * size - 0.5));
  const v = Math.min(size - 1, Math.max(0, (pz / height) * size - 0.5));
  const i = Math.floor(u);
  const j = Math.floor(v);
  const i1 = Math.min(size - 1, i + 1);
  const j1 = Math.min(size - 1, j + 1);
  const fu = u - i;
  const fv = v - j;
  const at = (x: number, y: number, c: number): number => (data[(y * size + x) * 4 + c] as number) / 255;
  const channel = (c: number): number =>
    (at(i, j, c) * (1 - fu) + at(i1, j, c) * fu) * (1 - fv) + (at(i, j1, c) * (1 - fu) + at(i1, j1, c) * fu) * fv;
  return [channel(0), channel(1)];
}

/** A change of a tone's share under this across a tile draws as none: the tile keeps one colour and stays one quad. */
const LAND_BAKE_FLAT = 1 / 64;

/** Whether what is laid over tile `(x, y)` changes across it enough to be drawn, read at the vertices a cut tile would
 *  have. `shares` gives the soil's share and the dust's at a point. */
export function landBakeVaries(shares: (px: number, pz: number) => readonly [number, number], x: number, y: number, n: number): boolean {
  let lo0 = 1;
  let hi0 = 0;
  let lo1 = 1;
  let hi1 = 0;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const [soil, dust] = shares(x + i / n, y + j / n);
      lo0 = Math.min(lo0, soil);
      hi0 = Math.max(hi0, soil);
      lo1 = Math.min(lo1, dust);
      hi1 = Math.max(hi1, dust);
    }
  }
  return hi0 - lo0 > LAND_BAKE_FLAT || hi1 - lo1 > LAND_BAKE_FLAT;
}

/** How much of the soil tone the land program mixes over open ground where the field reads `r`, at `strength`: its own
 *  formula, the soft value and the cut mask at `T2_SOIL_SOFT_SHARE`, without the height blend's relief. */
export function landSoilShare(r: number, strength: number): number {
  return strength * (smoothstep(LAND_EARTH_CUT_LO, LAND_EARTH_CUT_HI, r) * (1 - T2_SOIL_SOFT_SHARE) + r * T2_SOIL_SOFT_SHARE);
}

type Rgb = readonly [number, number, number];
const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/**
 * GH-3325: a ground vertex's colour with the field soil and then the house dust laid over it, for a preset whose ground
 * program does not read the field (Low). Colours are sRGB in 0 to 1, as the builders hold them; the mix is made in linear
 * light, as the program makes it. No share of either hands back `base` to the bit.
 */
export function landBakedColour(base: Rgb, soil: Rgb, soilShare: number, dust: Rgb, dustShare: number): [number, number, number] {
  if (soilShare <= 0 && dustShare <= 0) return [base[0], base[1], base[2]];
  const channel = (c: 0 | 1 | 2): number => {
    const soiled = toLinear(base[c]) * (1 - soilShare) + toLinear(soil[c]) * soilShare;
    return toSrgb(soiled * (1 - dustShare) + toLinear(dust[c]) * dustShare);
  };
  return [channel(0), channel(1), channel(2)];
}
