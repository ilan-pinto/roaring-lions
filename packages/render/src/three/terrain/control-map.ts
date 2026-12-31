/**
 * The ground's control map: a per-texel record of which of the ground's
 * albedo surfaces a fragment sits on, and how strongly -- Task 4a of
 * `docs/superpowers/sdd/2026-09-25-ground-plan-1`.
 *
 * `ground.ts`'s `albedoFor` makes one per-TILE decision and writes it
 * identically to every vertex of that tile -- the palette guarantee `ground.ts`
 * itself documents at length. A control map is the opposite kind of object: a
 * dense `CONTROL_TEXELS_PER_TILE`-per-tile texture, sampled by the fragment
 * shader `ground.ts` does not touch, whose whole reason to exist is to
 * SOFTEN the edge between two neighbouring tiles' surfaces rather than
 * cutting hard at the tile line. `tileSurface` is `albedoFor`'s decision
 * restated as data (kind + strength) rather than as an `Albedo` record, and
 * it is the one place that decision is made -- `surfaceWeightsAt` calls it
 * for every tile it touches rather than re-deriving the order.
 *
 * Two kinds are deliberately hard, never blended: `tileSurface`'s `'pad'`
 * (a building footprint -- not ground at all) and `'rock'` (a `^` ridge
 * top). Blending a building edge into the sand around it would draw a
 * footprint bleeding past its own walls; blending a ridge top down to sand
 * would draw a cliff face melting into the ground it stands on. Both are
 * "terraces" in the sense `surface.ts` already uses the word for: flat,
 * bounded, and drawn with a hard edge. A ridge's OWN hard edge is not the end
 * of the story, though -- `APRON_TILES` still walks up to half a tile of rock
 * onto the OPEN ground beside it (never the reverse), because a ridge is
 * bedrock and the ground touching it is naturally littered with the same
 * stone, not a a clean line between two materials. See `surfaceWeightsAt`'s
 * step 5 doc for the mechanics.
 *
 * This file is Task 4a only. `heightBiased`, `HEIGHT_BLEND`, the `MACRO_*`
 * family and the macro tint helpers are Task 4b's addition to this same
 * file, appended rather than redesigned around -- the split exists purely
 * because Task 4's combined size crosses the controller's file cap, not
 * because the two halves are independent ideas.
 */
import { DECOR_GROVE, DECOR_KNOLL, DECOR_MARSH, DECOR_RIDGE, DECOR_ROAD, hexToLinear } from './shared';
import { boxBlur, fbm2, valueNoise2 } from './noise';
import { NUMBER_OPS } from '../fog-ops';
import { heightBiased as heightBiasOps, macroFactor as macroFactorOps, rescaleWeights } from './ground-maths';
import { buildRoadGraph, junctionDistanceAt, roadDistanceAt, ROAD_EDGE_BEND_CYCLES, type RoadGraph } from './road-graph';
import type { TerrainSurface } from './surface';
import type { TerrainInput } from './types';
import { marshTexel, poolTexel, puddleTexel, POOL_NEAR_TILES, type WetField } from './wet-masks';

/** Texels per tile side, in EITHER control texture. `CONTROL_TEXELS_PER_TILE
 *  x CONTROL_TEXELS_PER_TILE` texels cover one tile, so an 8x8 map is a
 *  64x64 texture. */
export const CONTROL_TEXELS_PER_TILE = 8;

/** Width, in tiles, of the soft band a tile's own surface is blended across
 *  at its edge -- centred ON the tile edge, so it reaches `EDGE_BAND_TILES /
 *  2` into each of the two neighbouring tiles. D1: the plan's own text said
 *  1.5 tiles; a lone cover tile at that width smeared past recognition, so
 *  the shipped value is 0.5 and `control-map.test.ts`'s D1 case is the
 *  falsification that rejects 1.5. */
export const EDGE_BAND_TILES = 0.5;
/** How far, in tiles, the query point itself is allowed to wander off its
 *  straight-line position before the band is measured -- what keeps every
 *  tile edge in the control map from reading as a ruler-straight line. */
export const EDGE_BEND_TILES = 0.2;
/** `valueNoise2` cycles-per-tile the edge-bend jitter is sampled at. */
export const EDGE_BEND_CYCLES_PER_TILE = 1.5;
/** How far, in tiles, a ridge's rock apron reaches onto the open ground
 *  beside it. */
export const APRON_TILES = 0.5;
/** The distance, in tiles, at which the road-distance and junction-distance
 *  control channels saturate to 1 (fully "far"). */
export const ROAD_DISTANCE_RANGE_TILES = 1;

/** The road edge's wander noise seed -- control B's alpha channel. Named so
 *  `decal-ground-tone.ts` reads the same wander the shader does. */
export const ROAD_BEND_SEED = 303;

/**
 * How strongly each cover tier samples the scrub albedo -- the mix weight
 * toward the image's own variation, so tier 1 is faintly rough ground and
 * tier 3 is a thicket.
 *
 * **A contrast ladder, not a tone ladder, and that was decided by
 * measurement rather than taste.** The obvious move is to branch `groundTone`
 * on cover and composite the already-authored `tones.cover[tier - 1]` over
 * the open wash, which would give each tier its own palette entry. It does
 * not work, twice over. Quantisation eats it: sweeping the alpha for `arid`,
 * everything below 0.5 snaps all three tiers back onto `limestone.3` -- the
 * open-ground tone itself -- so there is no gentle version. And at the 0.6
 * where three distinct entries finally appear, the entries are
 * `limestone.2` / `dust.1` / `dust.0`, whose luminances are 193 / 175 / 185
 * against open ground's 182: three different colours in no order at all.
 * That triple was authored for TUFTS, which need to contrast with the ground
 * they sit on, not for a density ramp. Inventing new palette keys to fix
 * that is a palette change, not a terrain one.
 *
 * Contrast is also the physically right cue. Seen from above, sparse bushes
 * on open ground are mostly the open ground, so the tile's variation is low;
 * a thicket is all highlight and shadow. The scrub source's per-pixel std is
 * 29.1 grey levels on a mean of 92, so the ratio it applies swings roughly
 * 0.6-1.5 -- at strength 0.4 that is a +/-24% mottle and at 1.0 a +/-60% one.
 *
 * The tuft marks `scatter.ts` already places (`cover + 2` of them, in the
 * tier's own authored tone) are KEPT on top and are the second, palette-legal
 * cue: count and colour, over contrast and texture.
 *
 * Lives here, not in `ground.ts` (which re-exports it for its existing
 * callers): `tileSurface` below is this constant's only reader, and
 * `ground.ts` importing `tileSurface` from this module while this module
 * imported `SCRUB_TIER_STRENGTH` back from `ground.ts` was an import cycle
 * between the two files.
 */
export const SCRUB_TIER_STRENGTH: readonly [number, number, number] = [0.4, 0.65, 1.0];

/** The seven things `tileSurface` can call a tile. `'pad'` is a building
 *  footprint -- not ground, and carries no channel of its own in either
 *  control texture. */
export type SurfaceKind = 'open' | 'road' | 'rock' | 'scrub' | 'grove' | 'knoll' | 'pad';

export interface TileSurface {
  readonly kind: SurfaceKind;
  readonly strength: number;
}

/**
 * The one per-tile decision, restated from `ground.ts`'s `albedoFor`
 * (`ground.ts:228-243`) rather than re-derived: blocked tiles first (a `^`
 * ridge is rock, everything else blocked is a bare pad), then road, then
 * grove, then knoll, then a plain cover tier as scrub at its tier's
 * strength, and open ground last. `albedoFor` is deleted in Task 7 and its
 * callers move to this function; until then the two copies coexist; and
 * `packages/app/src/ground-texture-slots.test.ts` pins that they agree on
 * every shipped map.
 */
export function tileSurface(input: TerrainInput, x: number, y: number): TileSurface {
  const ti = y * input.width + x;
  const decorHere = input.decor ? input.decor[ti] : 0;
  // A `^` tile is ROCK by its symbol, not by the mask: the draw mask may
  // stop terracing a ridge tile (a tell's crown drawn as a smooth summit),
  // and it is still bedrock. Neutral on every shipped map today, where a
  // ridge tile is always blocked (`rock-keying.test.ts` pins that).
  if (decorHere === DECOR_RIDGE) return { kind: 'rock', strength: 1 };
  if (input.blocked[ti] !== 0) return { kind: 'pad', strength: 0 };
  if (decorHere === DECOR_ROAD) return { kind: 'road', strength: 1 };
  // GH-3389 (the olive basin): under the land program a grove's floor has no image of its own (it is the open ground's grain
  // under the open ground's tone), so with `landOrchard` it is the open slot itself, which is the slot the land field's
  // earth is drawn on.
  if (decorHere === DECOR_GROVE) return input.landOrchard === true ? { kind: 'open', strength: 1 } : { kind: 'grove', strength: 1 };
  if (decorHere === DECOR_KNOLL) return { kind: 'knoll', strength: 1 };
  // A marsh tile (`~`, wetland only) is scrub at the cover-1 strength (R-11):
  // it carries cover 1 in the sim, and the `decorHere === 0` guard below
  // would otherwise hand it `open`. No shipped map carries decor 6.
  if (decorHere === DECOR_MARSH) return { kind: 'scrub', strength: SCRUB_TIER_STRENGTH[0] };
  // DECOR none is 0, same reasoning as `albedoFor`: "no decor" is the
  // absence of an entry rather than a kind of its own.
  const tier = decorHere === 0 ? input.cover[ti] : 0;
  if (tier > 0) return { kind: 'scrub', strength: SCRUB_TIER_STRENGTH[Math.min(tier, 3) - 1] };
  return { kind: 'open', strength: 1 };
}

export interface SurfaceWeights {
  readonly open: number;
  readonly rock: number;
  readonly scrub: number;
  readonly grove: number;
  readonly knoll: number;
}

const ZERO_WEIGHTS: SurfaceWeights = { open: 0, rock: 0, scrub: 0, grove: 0, knoll: 0 };

/** A road tile is open ground in control A -- the sand runs on under the
 *  road's worn edge and shoulder (R-3). The road surface itself is baked
 *  from `roadDistanceAt` into control B, not from this weight. */
type BlendKind = 'open' | 'rock' | 'scrub' | 'grove' | 'knoll';
function blendChannel(kind: SurfaceKind): BlendKind | null {
  if (kind === 'open' || kind === 'road') return 'open';
  if (kind === 'scrub' || kind === 'grove' || kind === 'knoll') return kind;
  return null; // 'pad' and a terraced 'rock' are handled outside the blend.
}

/** A tile's own weights with nothing borrowed from a neighbour -- what a
 *  hard terrace returns immediately (step 1), and what an isolated tile
 *  falls back to when no neighbour overlaps it at all (step 6). */
/** How far, in tiles, a crown summit's rock fades out onto the ground
 *  around it (`terrain/crown.ts`). Twice a ridge's `APRON_TILES`: a ridge
 *  apron is litter at a cliff's foot; a crown's skirt is the summit's own
 *  rock running down the upper flank of a smooth dome, and at 0.5 the mock
 *  still photographed a ruled diamond edge on Milh Flats. */
export const CROWN_SKIRT_TILES = 1;

/** A rock tile the DRAW mask terraces -- a ridge wall's top. A crown summit
 *  (`terrain/crown.ts`) is rock the draw mask has cleared: drawn smooth, so it
 *  blends rather than stopping hard. Neutral on a map with no crown, where
 *  every ridge tile is terraced (#635). */
function isTerracedAt(input: TerrainInput, x: number, z: number): boolean {
  return input.blocked[z * input.width + x] !== 0;
}

function oneHot(s: TileSurface): SurfaceWeights {
  if (s.kind === 'pad') return ZERO_WEIGHTS;
  if (s.kind === 'rock') return { ...ZERO_WEIGHTS, rock: s.strength };
  const channel = blendChannel(s.kind);
  // `channel` cannot be null here: every remaining kind (open/road/scrub/
  // grove/knoll) maps to one of the four blend channels.
  return { ...ZERO_WEIGHTS, [channel as BlendKind]: s.strength };
}

/** The fraction of the `EDGE_BAND_TILES`-wide window centred on `q` that
 *  falls inside tile `t`'s span `[t, t + 1]`. 0 when the window misses the
 *  tile entirely, up to 1 when the whole window is inside it. */
function bandOverlap(q: number, t: number): number {
  const half = EDGE_BAND_TILES / 2;
  const lo = Math.max(q - half, t);
  const hi = Math.min(q + half, t + 1);
  return Math.max(0, hi - lo) / EDGE_BAND_TILES;
}

/** Euclidean distance from point `(qx, qz)` to the axis-aligned rectangle
 *  `[tx, tx + 1] x [tz, tz + 1]` -- 0 when the point is inside it. */
function distanceToTileRect(qx: number, qz: number, tx: number, tz: number): number {
  const dx = Math.max(tx - qx, 0, qx - (tx + 1));
  const dz = Math.max(tz - qz, 0, qz - (tz + 1));
  return Math.hypot(dx, dz);
}

/**
 * The control-A weights (plus the knoll weight, control B's own channel 0)
 * at world point `(px, pz)`. `ground.ts`'s tile decision, softened at the
 * edges:
 *
 *  1. A pad or a ridge tile at `(floor(px), floor(pz))` returns its own
 *     one-hot at once -- terraces are hard, never blended into or out of.
 *  2. Otherwise the query point is jittered by up to `EDGE_BEND_TILES`
 *     along each axis, independently, so a long straight tile edge does not
 *     read as a ruled line in the control map.
 *  3. For each non-terrace tile in the 3x3 neighbourhood of the jittered
 *     point, `bandOverlap` on both axes weights that tile's contribution to
 *     its own blend channel (road folds into open -- R-3).
 *  4. The weighted sums are renormalised by the summed overlap, which is
 *     what keeps open ground reading at full strength right up to a pad's
 *     edge (R-4): a pad contributes nothing to the sum, so the open tile
 *     beside it is divided by its own overlap alone.
 *  5. A ridge's apron is computed independently of the blend above (it
 *     multiplies the blend result rather than joining its sum): the
 *     strongest `1 - distance/APRON_TILES` over every ridge tile in the same
 *     3x3 neighbourhood becomes the rock weight outright, and the other four
 *     weights are scaled down by `1 - apron` so the total stays 1.
 *  6. If no neighbour overlaps the jittered point at all (every tile in the
 *     3x3 window is a terrace), the blend falls back to the ORIGINAL tile's
 *     own one-hot rather than dividing by zero.
 */
export function surfaceWeightsAt(input: TerrainInput, px: number, pz: number): SurfaceWeights {
  const homeX = Math.floor(px);
  const homeZ = Math.floor(pz);
  const home = tileSurface(input, homeX, homeZ);
  if (home.kind === 'pad' || (home.kind === 'rock' && isTerracedAt(input, homeX, homeZ))) return oneHot(home);

  const qx = px + EDGE_BEND_TILES * valueNoise2(px, pz, EDGE_BEND_CYCLES_PER_TILE, 101);
  const qz = pz + EDGE_BEND_TILES * valueNoise2(px, pz, EDGE_BEND_CYCLES_PER_TILE, 202);
  const baseX = Math.floor(qx);
  const baseZ = Math.floor(qz);

  const sums = { open: 0, rock: 0, scrub: 0, grove: 0, knoll: 0 };
  let overlapSum = 0;
  let apron = 0;

  for (let dz = -1; dz <= 1; dz++) {
    const tz = baseZ + dz;
    if (tz < 0 || tz >= input.height) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const tx = baseX + dx;
      if (tx < 0 || tx >= input.width) continue;
      const s = tileSurface(input, tx, tz);
      // A crown summit's rock (`terrain/crown.ts`) is NOT a terrace: it is
      // drawn smooth, so it blends across its edge like any open-ground
      // surface (step 3) instead of stopping dead at the tile boundary.
      //
      // And it throws a SKIRT, `CROWN_SKIRT_TILES` wide, the apron's shape
      // at twice its reach: rock fading linearly from the crown's edge down
      // its flank, so the summit reads as an outcrop weathering into scree
      // rather than a cap with a ruled edge.
      if (s.kind === 'rock' && !isTerracedAt(input, tx, tz)) {
        const dist = distanceToTileRect(qx, qz, tx, tz);
        apron = Math.max(apron, Math.max(0, 1 - dist / CROWN_SKIRT_TILES));
        const overlap = bandOverlap(qx, tx) * bandOverlap(qz, tz);
        if (overlap <= 0) continue;
        overlapSum += overlap;
        sums.rock += overlap * s.strength;
        continue;
      }
      if (s.kind === 'rock') {
        const dist = distanceToTileRect(qx, qz, tx, tz);
        apron = Math.max(apron, Math.max(0, 1 - dist / APRON_TILES));
        continue;
      }
      if (s.kind === 'pad') continue;
      const overlap = bandOverlap(qx, tx) * bandOverlap(qz, tz);
      if (overlap <= 0) continue;
      overlapSum += overlap;
      const channel = blendChannel(s.kind) as BlendKind;
      sums[channel] += overlap * s.strength;
    }
  }

  const blended: SurfaceWeights =
    overlapSum > 0
      ? {
          open: sums.open / overlapSum,
          rock: sums.rock / overlapSum,
          scrub: sums.scrub / overlapSum,
          grove: sums.grove / overlapSum,
          knoll: sums.knoll / overlapSum,
        }
      : oneHot(home);

  if (apron <= 0) return blended;
  const keep = 1 - apron;
  return {
    open: blended.open * keep,
    rock: apron + blended.rock * keep,
    scrub: blended.scrub * keep,
    grove: blended.grove * keep,
    knoll: blended.knoll * keep,
  };
}

export interface ControlMap {
  readonly width: number;
  readonly height: number;
  /** open, rock, scrub, grove -- one byte each, RGBA order. */
  readonly a: Uint8Array;
  /** knoll, road distance, junction distance, road-edge bend -- one byte
   *  each, RGBA order. */
  readonly b: Uint8Array;
  /**
   * Control C (GH-871 P4, R-4): R the marsh water weight, G the puddle mask,
   * B and A spare, written 0 -- RGBA order. **Null unless the input is wet**
   * (`TerrainInput.wet === true`) **and a surface was given**: no shipped
   * map rains, so none allocates it, and a build with `wet` absent is
   * byte-for-byte today's two-texture map. See `wet-masks.ts`.
   */
  readonly c: Uint8Array | null;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function byteOf(v: number): number {
  return Math.round(clamp01(v) * 255);
}

/**
 * Builds both control textures at `CONTROL_TEXELS_PER_TILE` texels a tile,
 * sampling every builder above at each texel's own centre
 * `((i + 0.5) / CONTROL_TEXELS_PER_TILE, (j + 0.5) / CONTROL_TEXELS_PER_TILE)`.
 *
 * One `buildRoadGraph` per call, shared by every texel's road- and
 * junction-distance sample -- rebuilding it per texel would repeat the same
 * O(tiles) graph walk 64 times over for nothing. Cost: `width * height`
 * texels, each a 3x3 `tileSurface` walk (`surfaceWeightsAt`) plus two
 * `+/-2`-tile road-graph window queries; Task 5 measures this on the largest
 * shipped map and must keep it under 60 ms, or `rebuildTerrain` needs a
 * dirty region -- reported there, not solved here.
 *
 * **Control C (GH-871 P4)** is built only when `input.wet === true` AND a
 * `surface` is given (the puddle rule reads the drawn normal and level, which
 * a `TerrainInput` alone cannot answer). Otherwise `c` is null and nothing
 * else about the build differs: the gate is `wet`, never "the map has a `~`".
 */
export function buildControlMap(
  input: TerrainInput,
  surface?: TerrainSurface,
): ControlMap {
  const N = CONTROL_TEXELS_PER_TILE;
  const width = input.width * N;
  const height = input.height * N;
  const a = new Uint8Array(width * height * 4);
  const b = new Uint8Array(width * height * 4);
  const graph = buildRoadGraph(input);
  const wet = input.wet === true && surface !== undefined;
  const c = wet ? new Uint8Array(width * height * 4) : null;
  const map: ControlMap = {
    width,
    height,
    a,
    b,
    c,
  };
  const field = wet && surface !== undefined ? buildWetField(input, graph, surface) : null;

  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const roadDist = writeControlTexel(map, input, graph, i, j);
      if (field !== null && surface !== undefined) writeWetTexel(map, input, surface, field, i, j, roadDist);
    }
  }

  return map;
}

/** The inputs control C's texels read besides the input and the surface: the
 *  road graph, the tile-kind decision, the water table and the tiles near a
 *  marsh. `input` is captured, so build a new one per input. */
export function buildWetField(input: TerrainInput, graph: RoadGraph, surface: TerrainSurface): WetField {
  const { width, height } = input;
  const nearMarsh = new Uint8Array(width * height);
  let marshLevelSum = 0;
  let marshTiles = 0;
  if (input.decor) {
    for (let z = 0; z < height; z++) {
      for (let x = 0; x < width; x++) {
        if (input.decor[z * width + x] !== DECOR_MARSH) continue;
        marshTiles++;
        if (surface.levels) marshLevelSum += surface.levels[z * width + x];
        for (let dz = -POOL_NEAR_TILES; dz <= POOL_NEAR_TILES; dz++) {
          for (let dx = -POOL_NEAR_TILES; dx <= POOL_NEAR_TILES; dx++) {
            const nx = x + dx;
            const nz = z + dz;
            if (nx >= 0 && nz >= 0 && nx < width && nz < height) nearMarsh[nz * width + nx] = 1;
          }
        }
      }
    }
  }
  return {
    graph,
    kindAt: (tx, tz) => tileSurface(input, tx, tz).kind,
    waterLevel: waterTable(surface, marshTiles, marshLevelSum),
    nearMarsh,
  };
}

/**
 * The water table, in levels (GH-940): the marsh's own mean level (integer levels of its tiles), else the lowest
 * level of any non-terrace tile (a map with no marsh floods its low roads), else 0 (a flat map has no relief). The
 * INTEGER grid, not the smoothed field: a structure's collapse re-flows the field around it and must not move the
 * table (the splice has to equal a full build).
 */
function waterTable(surface: TerrainSurface, marshTiles: number, marshLevelSum: number): number {
  if (surface.flat || !surface.levels) return 0;
  if (marshTiles > 0) return marshLevelSum / marshTiles;
  let lowest = Infinity;
  for (let t = 0; t < surface.levels.length; t++) if (surface.terrace[t] === 0 && surface.levels[t] < lowest) lowest = surface.levels[t];
  return Number.isFinite(lowest) ? lowest : 0;
}

/** Texel `(i, j)` of both control textures, sampled at its own centre. The
 *  one body `buildControlMap` and `updateControlMapRegion` share, so a
 *  rewritten texel cannot differ from a freshly built one by construction.
 *  Returns the texel's road distance (tiles), which control C's road term
 *  reads too. */
function writeControlTexel(map: ControlMap, input: TerrainInput, graph: RoadGraph, i: number, j: number): number {
  const N = CONTROL_TEXELS_PER_TILE;
  const { a, b } = map;
  const px = (i + 0.5) / N;
  const pz = (j + 0.5) / N;
  const w = surfaceWeightsAt(input, px, pz);
  const o = (j * map.width + i) * 4;

  a[o] = byteOf(w.open);
  a[o + 1] = byteOf(w.rock);
  a[o + 2] = byteOf(w.scrub);
  a[o + 3] = byteOf(w.grove);

  const roadDist = roadDistanceAt(graph, px, pz);
  const juncDist = junctionDistanceAt(graph, px, pz);
  const bend = 0.5 + 0.5 * valueNoise2(px, pz, ROAD_EDGE_BEND_CYCLES, ROAD_BEND_SEED);
  b[o] = byteOf(w.knoll);
  b[o + 1] = byteOf(Math.min(1, roadDist / ROAD_DISTANCE_RANGE_TILES));
  b[o + 2] = byteOf(Math.min(1, juncDist / ROAD_DISTANCE_RANGE_TILES));
  b[o + 3] = byteOf(bend);
  return roadDist;
}

/** Texel `(i, j)` of control C, sampled at its own centre: R the marsh water
 *  and the flood margin around it, G the road puddles and fords, B and A written 0. */
function writeWetTexel(
  map: ControlMap,
  input: TerrainInput,
  surface: TerrainSurface,
  field: WetField,
  i: number,
  j: number,
  roadDist: number
): void {
  const c = map.c;
  if (c === null) return;
  const N = CONTROL_TEXELS_PER_TILE;
  const px = (i + 0.5) / N;
  const pz = (j + 0.5) / N;
  const o = (j * map.width + i) * 4;
  // R is the marsh's own water and, around it, the flood margin (GH-940): a pool takes the marsh's look.
  c[o] = byteOf(Math.max(marshTexel(input, px, pz), poolTexel(input, surface, field, px, pz)));
  c[o + 1] = byteOf(puddleTexel(input, surface, field, px, pz, roadDist));
  c[o + 2] = 0;
  c[o + 3] = 0;
}

/**
 * How far, in TEXELS, a changed non-road, non-ridge tile reaches into the
 * control map beyond its own texels -- what `updateControlMapRegion`
 * rewrites around each one.
 *
 * Derived from `surfaceWeightsAt`, not measured: a texel's query point is
 * jittered by under `EDGE_BEND_TILES` (`valueNoise2` stays inside (-1, 1)),
 * and a tile then contributes only while that jittered point lies within
 * `EDGE_BAND_TILES / 2` of it (`bandOverlap`). So a tile's influence ends
 * 0.2 + 0.25 = 0.45 tile past its edge -- 3.6 texels at 8 a tile, and the
 * first texel centre beyond that is the fifth: 4 texels.
 *
 * A ridge's APRON reaches further (0.2 + `APRON_TILES` = 0.7 tile). No
 * structure stands on a `^` ridge, so `changedControlTiles` sends that case to
 * a full build. A road tile reaches further still and does change in play:
 * `ROAD_SPLICE_MARGIN_TEXELS`.
 */
export const CONTROL_SPLICE_MARGIN_TEXELS = Math.ceil(
  (EDGE_BEND_TILES + EDGE_BAND_TILES / 2) * CONTROL_TEXELS_PER_TILE
);

/**
 * How far, in TEXELS, a road tile that opens or closes reaches into the control map beyond its own texels (GH-3348: a gate
 * across a road, a barrier on one). It is a node of the road graph, or stops being one, and control B holds two distances to
 * that graph, each cut off at `ROAD_DISTANCE_RANGE_TILES` (1 tile).
 *
 * Derived from `road-graph.ts`, not measured: whether a node is a junction reads the road two tiles off (the rung rule), so the
 * furthest node that changes stands 2 tiles from this one, centre to centre, and is seen from under 1 tile further: 3 tiles from
 * this tile's centre, 2.5 from its edge. An edge of the graph that comes or goes stays within 1 tile of this one's centre, which
 * is nearer. Control C asks for the road within `ROAD_HALF_WIDTH`, nearer again.
 */
export const ROAD_SPLICE_MARGIN_TEXELS = 2.5 * CONTROL_TEXELS_PER_TILE;

/**
 * How far, in TEXELS, a changed tile's surface reaches into control C beyond
 * its own texels -- what `updateControlMapRegion` rewrites around each tile
 * `changedControlTiles` marks `CHANGED_SURFACE`.
 *
 * Derived from `surface.ts`, not measured: the puddle rule reads
 * `smoothNormal` and `smoothLevel` at the texel, and a Catmull-Rom sample in
 * tile `T` reads the smoothing field at columns `T - 2 .. T + 2` (the same
 * stencil `incremental.ts` derives `SPLICE_RADIUS_TILES` = 2 from). So a tile
 * whose field value changed reaches texels two tiles away: 2 x 8 = 16 texels.
 * That is far wider than `CONTROL_SPLICE_MARGIN_TEXELS` (4), which is why it
 * is a second constant rather than a bigger first one: control A and B read
 * no surface, and raising theirs would loosen a margin
 * `packages/app/src/terrain-splice.test.ts` pins tight.
 */
export const WET_SPLICE_MARGIN_TEXELS = 2 * CONTROL_TEXELS_PER_TILE;

/** `changedControlTiles`'s marks: the tile's `blocked` or `cover` differ. */
export const CHANGED_TILE = 1;
/** ...or, on a wet map, the smoothing field or the terrace flag at the tile
 *  differs (a collapse can re-flow the fill under a neighbouring building). */
export const CHANGED_SURFACE = 2;
/** ...or the tile is road, whose reach is `ROAD_SPLICE_MARGIN_TEXELS`. Set beside `CHANGED_TILE`. */
export const CHANGED_ROAD = 4;

/**
 * Which tiles' control-map inputs differ between `prev` and `input`
 * (`blocked`, `cover`), or `null` when the map cannot be updated in place: a
 * different size or decor array, or a changed tile that is ridge
 * (see `CONTROL_SPLICE_MARGIN_TEXELS`). A changed road tile is marked
 * `CHANGED_ROAD` as well.
 *
 * On a wet map (`input.wet` and a `surface`), control C also reads the
 * surface, so the answer is also `null` when wetness itself differs from the
 * snapshot, and a tile whose smoothing field
 * or terrace flag changed is marked `CHANGED_SURFACE`. A mask without that
 * bit is exactly the dry answer.
 */
export function changedControlTiles(
  prev: ControlInputs,
  input: TerrainInput,
  surface?: TerrainSurface
): Uint8Array | null {
  if (prev.width !== input.width || prev.height !== input.height || prev.decor !== input.decor) return null;
  const wet = input.wet === true && surface !== undefined;
  if (wet !== prev.wet) return null;
  if (wet && surface !== undefined) {
    if (surface.flat !== (prev.field === null)) return null;
  }
  const n = input.width * input.height;
  const changed = new Uint8Array(n);
  for (let t = 0; t < n; t++) {
    if (prev.blocked[t] === input.blocked[t] && prev.cover[t] === input.cover[t]) continue;
    const d = input.decor ? input.decor[t] : 0;
    if (d === DECOR_RIDGE) return null;
    changed[t] = d === DECOR_ROAD ? CHANGED_TILE | CHANGED_ROAD : CHANGED_TILE;
  }
  if (wet && surface !== undefined && !surface.flat && prev.field !== null && prev.terrace !== null) {
    for (let t = 0; t < n; t++) {
      if (prev.field[t] !== surface.field[t] || prev.terrace[t] !== surface.terrace[t]) changed[t] |= CHANGED_SURFACE;
    }
  }
  return changed;
}

/**
 * Rewrites, in place, every texel of `map` within `margin` texels of a tile
 * `changed` marks, from `input` -- so the map ends byte-identical to
 * `buildControlMap(input)` when the margin covers every texel those tiles
 * reach (`CONTROL_SPLICE_MARGIN_TEXELS`, held by `packages/app/src/terrain-splice.test.ts`).
 * Round a tile marked `CHANGED_ROAD` the margin is `roadMargin` instead.
 * Returns how many texels it rewrote.
 *
 * A wet map (`map.c` non-null) also takes `surface` and rewrites control C
 * over the union of the same region and `WET_SPLICE_MARGIN_TEXELS` around any
 * tile marked `CHANGED_SURFACE`; a map without C ignores both. **A wet map with
 * no `surface` THROWS**: it would leave C stale without a sound.
 */
export function updateControlMapRegion(
  map: ControlMap,
  input: TerrainInput,
  changed: Uint8Array,
  margin: number = CONTROL_SPLICE_MARGIN_TEXELS,
  surface?: TerrainSurface,
  wetMargin: number = WET_SPLICE_MARGIN_TEXELS,
  roadMargin: number = ROAD_SPLICE_MARGIN_TEXELS
): number {
  // Control C reads the drawn surface. A wet map spliced WITHOUT one would
  // rewrite A and B and leave C silently stale (the wrong puddles under a
  // collapsed building), so it is refused rather than degraded.
  if (map.c !== null && surface === undefined) {
    throw new Error('updateControlMapRegion: this map has a control C (it is wet), so the surface it was built from is required');
  }
  const N = CONTROL_TEXELS_PER_TILE;
  const { width, height } = map;
  const wet = map.c !== null && surface !== undefined;
  // bit 1: rewrite A and B (and C); bit 2: rewrite C alone.
  const mark = new Uint8Array(width * height);
  for (let t = 0; t < changed.length; t++) {
    if (changed[t] === 0) continue;
    const x = t % input.width;
    const y = (t - x) / input.width;
    if ((changed[t] & CHANGED_TILE) !== 0) {
      const reach = (changed[t] & CHANGED_ROAD) !== 0 ? roadMargin : margin;
      const i0 = Math.max(0, x * N - reach);
      const i1 = Math.min(width, (x + 1) * N + reach);
      const j0 = Math.max(0, y * N - reach);
      const j1 = Math.min(height, (y + 1) * N + reach);
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) mark[j * width + i] |= 1;
    }
    if (wet && (changed[t] & CHANGED_SURFACE) !== 0) {
      const i0 = Math.max(0, x * N - wetMargin);
      const i1 = Math.min(width, (x + 1) * N + wetMargin);
      const j0 = Math.max(0, y * N - wetMargin);
      const j1 = Math.min(height, (y + 1) * N + wetMargin);
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) mark[j * width + i] |= 2;
    }
  }
  const graph = buildRoadGraph(input);
  const field = wet && surface !== undefined ? buildWetField(input, graph, surface) : null;
  let written = 0;
  for (let k = 0; k < mark.length; k++) {
    if (mark[k] === 0) continue;
    const i = k % width;
    const j = (k - i) / width;
    if ((mark[k] & 1) !== 0) {
      const roadDist = writeControlTexel(map, input, graph, i, j);
      if (field !== null && surface !== undefined) writeWetTexel(map, input, surface, field, i, j, roadDist);
    } else if (field !== null && surface !== undefined) {
      writeWetTexel(map, input, surface, field, i, j, roadDistanceAt(graph, (i + 0.5) / N, (j + 0.5) / N));
    }
    written++;
  }
  return written;
}

/**
 * Everything `buildControlMap` and `buildRoadGraph` read, kept from the last
 * build so an unchanged rebuild can skip both (fix wave I-1). Neither reads
 * `elevation` or which structures have art, and those are what most of a
 * boot's 3-5 `terrainDirty` rebuilds change: a building template landing, a
 * decor set loading, `setElevation`. Before this each of those paid 48-80 ms
 * for a map identical to the one already bound.
 *
 * `decor` is kept by REFERENCE: the renderer replaces the array when the map
 * changes and never writes into it. `blocked` and `cover` are kept by
 * CONTENT, as copies, and that is not caution: `drawBlockedMask` returns a
 * NEW array on every call, so a reference compare would never match, and
 * `sim.cover` is the sim's own array, written IN PLACE when a structure dies
 * (the tile becomes rubble), so a reference compare would always match.
 *
 * A WET map's control C also reads the surface (GH-871 P4), which a boot's
 * `setElevation` DOES change, so a wet snapshot also keeps the smoothing field
 * and terrace flag by content; a dry snapshot keeps
 * `wet: false` and nulls, and compares exactly as before.
 */
export interface ControlInputs {
  readonly width: number;
  readonly height: number;
  readonly decor: Uint8Array | null;
  readonly blocked: Uint8Array;
  readonly cover: Uint8Array;
  /** True when the snapshot was of a wet input with a surface (control C). */
  readonly wet: boolean;
  /** `surface.field` and `surface.terrace` by content; null when dry or flat. */
  readonly field: Float32Array | null;
  readonly terrace: Uint8Array | null;
}

/** A snapshot of `input`'s control-map inputs -- see `ControlInputs`. */
export function snapshotControlInputs(input: TerrainInput, surface?: TerrainSurface): ControlInputs {
  const wet = input.wet === true && surface !== undefined;
  const surfaced = wet && surface !== undefined && !surface.flat;
  return {
    width: input.width,
    height: input.height,
    decor: input.decor,
    blocked: input.blocked.slice(),
    cover: input.cover.slice(),
    wet,
    field: surfaced && surface !== undefined ? surface.field.slice() : null,
    terrace: surfaced && surface !== undefined ? surface.terrace.slice() : null,
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** True when a control map built from `input` would be byte-identical to the
 *  one `prev` was snapshotted from -- see `ControlInputs`. Pass the `surface`
 *  on a wet map: control C reads it. */
export function controlInputsMatch(prev: ControlInputs | null, input: TerrainInput, surface?: TerrainSurface): boolean {
  if (
    !(
      prev !== null &&
      prev.width === input.width &&
      prev.height === input.height &&
      prev.decor === input.decor &&
      bytesEqual(prev.blocked, input.blocked) &&
      bytesEqual(prev.cover, input.cover)
    )
  )
    return false;
  const wet = input.wet === true && surface !== undefined;
  if (wet !== prev.wet) return false;
  if (!wet || surface === undefined) return true;
  if (surface.flat) return prev.field === null;
  return (
    prev.field !== null &&
    prev.terrace !== null &&
    floatsEqual(prev.field, surface.field) &&
    bytesEqual(prev.terrace, surface.terrace)
  );
}

function floatsEqual(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Task 4b: the height bias and the macro field -- appended to this same file
 * rather than a sibling module, purely because the controller's file-size cap
 * split Task 4 in two, not because the two halves are independent ideas. Both
 * still feed the same fragment shader `control-map.ts`'s A/B textures do.
 */

// `HEIGHT_BLEND`, `MACRO_LUMINANCE` and `MACRO_HUE` live in `ground-maths.ts` (GH-943 P2 T3), beside the one implementation of
// the bias and the macro factor that this module and the node ground share; they are re-exported here under their old names.
export { HEIGHT_BLEND, MACRO_LUMINANCE, MACRO_HUE } from './ground-maths';

/**
 * Biases a set of blend weights `w` toward whichever channel sits on higher
 * relative ground `h` (its own sign carries the direction; magnitude does not
 * need to be normalised, since the whole expression is rescaled afterward),
 * without inventing or destroying weight overall.
 *
 * `w_i' = max(0, w_i + HEIGHT_BLEND * h_i * 4 * w_i * (1 - w_i))`, then every
 * entry is scaled so `sum(w') = sum(w)`. The `4 * w_i * (1 - w_i)` factor is
 * a parabola that is exactly 0 at `w_i = 0` and `w_i = 1` and peaks at 1
 * when `w_i = 0.5` -- so a tile interior, where one weight is already 1 and
 * the rest 0, is untouched (every factor is 0 there), and the bias only ever
 * acts inside an edge blend, where it is needed. `max(0, ...)` guards a
 * weight from going negative when its height is unfavourable; the rescale
 * afterward is what makes that guard meaningful rather than just shrinking
 * the total. Falls back to `w` itself, unchanged, on the degenerate case
 * where every biased weight collapsed to 0 (only possible if every input
 * weight was already 0).
 */
export function heightBiased(w: readonly number[], h: readonly number[]): number[] {
  if (w.length === 0) return [];
  const raw = w.map((wi, i) => heightBiasOps(NUMBER_OPS, wi, h[i] as number));
  return rescaleWeights(NUMBER_OPS, w, raw);
}

/** Side length, in texels, of the macro field -- fixed regardless of map
 *  size, since the field is stretched to cover the whole map rather than
 *  scaled per-tile the way the control textures above are. */
export const MACRO_SIZE = 256;
/** How many tiles one full noise cycle of the macro field's base octave
 *  spans. */
export const MACRO_PERIOD_TILES = 12;
/** `fbm2` octave count for the macro field. */
export const MACRO_OCTAVES = 3;
/** Box-blur radius for the macro field, in TILES -- converted to texels by
 *  `macroBlurTexels` for a given map width. Also doubles, deliberately, as
 *  the width of the border band the field is faded to neutral across (F-13):
 *  reusing the one number rather than adding a second keeps the fade band
 *  and the blur radius from ever drifting apart, and there is no
 *  design reason for them to differ -- both exist to keep the field smooth
 *  at the scale a `fbm2` sample can actually resolve. */
export const MACRO_BLUR_TILES = 1.5;
export interface MacroField {
  readonly size: number;
  /** `size * size` bytes, row-major, one per texel: 128 is neutral (`m = 0`),
   *  0 is the darkest extreme (`m = -1`) and 255 the brightest (`m = 1`). */
  readonly data: Uint8Array;
}

/** How many texels of the fixed `MACRO_SIZE` grid `MACRO_BLUR_TILES` tiles
 *  work out to on a map `mapWidth` tiles wide -- the field is stretched over
 *  the whole map, so a tile is worth fewer texels on a wider map. Takes only
 *  the width (not height) because `boxBlur`'s radius is a single number
 *  shared by both passes; on a non-square map this makes the blur (and the
 *  border fade that reuses it) span `MACRO_BLUR_TILES` tiles along X and a
 *  proportionally different tile count along Z, which is an accepted
 *  approximation rather than a bug -- nothing this task's tests measure
 *  depends on the two axes agreeing on a non-square map. */
export function macroBlurTexels(mapWidth: number): number {
  return Math.round((MACRO_BLUR_TILES * MACRO_SIZE) / mapWidth);
}

/** Linear fade-to-neutral weight for texel `(i, j)` in a `size x size` grid,
 *  0 at the outermost texel and reaching 1 by `band` texels in from every
 *  edge. `band <= 0` never fades. F-13: without this, a macro luminance step
 *  of up to `2 * MACRO_LUMINANCE` (7%) can land exactly on the map's own
 *  edge and outline it against the skirt beyond, which never sees the field
 *  at all. */
function borderFade(i: number, j: number, size: number, band: number): number {
  if (band <= 0) return 1;
  const edge = Math.min(i, size - 1 - i, j, size - 1 - j);
  return Math.min(1, Math.max(0, edge / band));
}

/**
 * Builds the macro field: a single low-frequency scalar over the WHOLE map
 * (not per-tile like the control textures above), sampled once per texel of
 * a fixed `MACRO_SIZE x MACRO_SIZE` grid stretched across `mapWidth x
 * mapHeight` tiles.
 *
 *  1. Each texel centre maps to a world tile position and samples
 *     `fbm2(..., MACRO_PERIOD_TILES, MACRO_OCTAVES, 404)`.
 *  2. The raw field is box-blurred by `macroBlurTexels(mapWidth)`.
 *  3. The blurred field is normalised by its own `max|v|` (not by separate
 *     min/max, which would move neutral off `m = 0` and bias the ground's
 *     overall tone -- F-2) to bytes `round(128 + 127 * v)`, THEN faded to
 *     neutral over the outer `MACRO_BLUR_TILES` tiles of texels (F-13) --
 *     applied last so the fade cannot itself skew the normalisation.
 */
export function buildMacroField(mapWidth: number, mapHeight: number): MacroField {
  const size = MACRO_SIZE;
  const raw = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    const pz = ((j + 0.5) / size) * mapHeight;
    for (let i = 0; i < size; i++) {
      const px = ((i + 0.5) / size) * mapWidth;
      raw[j * size + i] = fbm2(px, pz, MACRO_PERIOD_TILES, MACRO_OCTAVES, 404);
    }
  }

  const blurred = boxBlur(raw, size, size, macroBlurTexels(mapWidth));

  let maxAbs = 0;
  for (const v of blurred) maxAbs = Math.max(maxAbs, Math.abs(v));
  const norm = maxAbs > 0 ? 1 / maxAbs : 0;

  const band = macroBlurTexels(mapWidth);
  const data = new Uint8Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const v = blurred[j * size + i] * norm * borderFade(i, j, size, band);
      data[j * size + i] = Math.min(255, Math.max(0, Math.round(128 + 127 * v)));
    }
  }
  return { size, data };
}

/**
 * `hex`'s linear-space colour, rescaled so its own Rec. 709 luminance
 * (`0.2126 R + 0.7152 G + 0.0722 B`) is exactly 1. `macroFactor` mixes toward
 * this rather than toward the raw palette colour so that the macro field
 * changes HUE without also changing the luminance `MACRO_LUMINANCE` already
 * controls on its own -- mixing toward an un-normalised swatch would double
 * up the two effects and make `MACRO_LUMINANCE` a lie for any tint whose own
 * luminance is not 1.
 */
export function neutralTint(hex: string): [number, number, number] {
  const [r, g, b] = hexToLinear(hex);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [r / lum, g / lum, b / lum];
}

/**
 * The per-channel multiplier the macro field applies to the ground's albedo
 * at a texel where the field reads `m` (in `[-1, 1]`, `0` neutral) and the
 * effect's own amplitude is `amp` (so a caller can fade the whole effect in
 * or out, e.g. by distance or by theme, without touching `m` itself):
 *
 * `(1 + MACRO_LUMINANCE * m * amp) * mix(1, m >= 0 ? bright : dark, MACRO_HUE * |m| * amp)`
 *
 * -- a luminance term (brighter when `m > 0`, darker when `m < 0`) times a
 * hue term that mixes from neutral (1) toward `bright` or `dark` (both
 * `neutralTint`-normalised, so this mix cannot itself move luminance) by a
 * weight that grows with `|m|`. Neutral (`[1, 1, 1]`) whenever `m = 0` or
 * `amp = 0`, regardless of `bright`/`dark`.
 */
export function macroFactor(
  m: number,
  amp: number,
  bright: readonly number[],
  dark: readonly number[]
): [number, number, number] {
  return [0, 1, 2].map((c) => macroFactorOps(NUMBER_OPS, m, amp, bright[c] as number, dark[c] as number)) as [number, number, number];
}
