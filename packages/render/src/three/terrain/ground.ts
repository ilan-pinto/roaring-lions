/**
 * The ground mesh: an interpolated, smoothly-shaded surface over the open
 * ground, flat terraces where the sim says there is a wall, and the vertical
 * faces between the two.
 *
 * ## This file used to say the opposite, and both of its reasons are gone
 *
 * Until 2026-09-03 a tile top here was a flat quad at its own integer height
 * -- "terraces, not ramps" -- corners were never interpolated and vertices
 * were never shared, because a shared vertex would interpolate across a
 * terrace edge and produce an off-palette gradient. Two reasons stood behind
 * that: Pixi parity, and the palette guarantee.
 *
 * Pixi parity is retired. VFX have been exempt since 2026-08-30, the
 * cross-backend gate has been report-only since 2026-09-02, and three-only
 * is the intended end state. The palette guarantee is not retired -- it is
 * NARROWED, by a named exemption written to the same shape as the three that
 * came before it (see `surface.ts`'s `SURFACE_SHADING_EXEMPTION`, which is
 * the authority; this file's job is to keep to it). Concretely, and this
 * file is where it is kept:
 *
 *  - **Every vertex colour this builder emits is still a palette entry.**
 *    `tones.ts` was not touched (beyond `rampNeighbor`'s deletion on
 *    2026-09-15, which served only the retired `litColors` array). Colour
 *    is still decided ONCE PER TILE and written identically to every vertex
 *    of that tile, which is also why vertices are still not shared BETWEEN
 *    tiles: a shared vertex would interpolate a road tone into the open
 *    ground beside it. Within a tile they are shared freely -- one colour,
 *    nothing to smear.
 *  - **The exemption is the fragment stage.** `GroundMaterial` multiplies by
 *    a lit shade and by an albedo blend read from the control map at the
 *    fragment's own position (`control-map.ts`) -- sand on the interpolated
 *    open ground, rock on a `^` ridge, and so on. This builder no longer
 *    carries a per-vertex opinion about WHICH surface a fragment samples; the
 *    one per-vertex fact it still emits is `wallAlbedo`, which tells a WALL
 *    vertex (sitting exactly on the control map's own texel boundary, where
 *    the map cannot answer) apart from a top, which can. Every vertex still
 *    carries a colour that is a palette entry, and every wall still carries
 *    the UP normal, where the shade term is exactly 1.0 -- so its pixels are
 *    the same palette bytes they always were.
 *
 * ## A map with no relief takes the old path, byte for byte
 *
 * Four of the six shipped maps have no relief. `buildGround` still emits
 * exactly two triangles per tile and no side faces for those (true of every
 * shipped map; a wetland map's marsh fringe is the one exception, a 4x4
 * patch per fringe tile -- `shoreline.ts`), with the same
 * vertices in the same order and the same colours -- the pre-existing code,
 * unchanged, below `if (surface.flat)`. That is what makes "nothing moved on
 * a flat map" a property rather than a hope, and it is why the `quiet`,
 * `open-ground` and `vehicle` golden scenarios are expected to hold their
 * noise floor across this change while `relief` moves wholesale.
 */
import { composite, quantise, groundTone, quantisePalette } from './tones';
import { marshWeightAt, mixTones, shoreTileMask } from './shoreline';
import { DECOR_MARSH, DECOR_RIDGE, DECOR_ROAD, hexToUnit, levelAt, pushPolygon, WORLD_PER_LEVEL } from './shared';
import {
  buildTerrainSurface,
  hasWall,
  HUMP_FLANK_ROW_SHARES,
  HUMP_SUBDIVISIONS,
  humpAt,
  humpFlankAt,
  humpNormal,
  humpReachAt,
  humpRiseAt,
  humpRockAt,
  isTerrace,
  smoothLevel,
  smoothLevelAndRise,
  smoothLightNormal,
  SURFACE_SUBDIVISIONS,
  type TerrainSurface,
} from './surface';
import { SCRUB_TIER_STRENGTH, surfaceWeightsAt, tileSurface } from './control-map';
import type { MeshData, TerrainInput } from './types';
import { landBakedColour, landBakeVaries, landSample, landSoilShare, LAND_EARTH_TONE, type LandField } from './land-field';
import { buildTiledMesh, spliceTiledMesh, type TiledMeshData, type TileEmitter, type TileSink } from './tiled-mesh';
import { cliffContext, crownEdgeMask, crownRockWeightAt, pushCliffStones, pushCliffTile, CLIFF_EARTH_ROCK, CLIFF_TOP_LIFT } from './cliff';
import { BEND_UNDER_SINK, bendVertices, pushRoundFloor } from './cliff-bend';
import type { TerrainTones } from '../../api';

export type { MeshData, TerrainInput };

/** How far inside the map's own edge the sheet under a curved map's rock ends, in tiles. */
const UNDERLAY_IN = 0.04;

/** Alphas Pixi composites the two visible side faces at (`renderer.ts:1421`,
 *  `:1432`) -- different on purpose, so a ridge reads as mass rather than a
 *  flat shape. Exported so `scatter.ts`'s slope-face dressing (strata lines,
 *  lit edge, foot scree) composites over the same base tone this module's
 *  own faces use, rather than a second, independently-retunable copy that
 *  could silently drift off the face it sits on. */
export const FACE_ALPHA_EAST = 0.7;
export const FACE_ALPHA_SOUTH = 0.85;

/** The normal every terrace top, every wall and every vertex of a map with
 *  no relief carries. `groundSurfaceMaterial`'s shade term is exactly 1.0
 *  here -- see `surface.ts`'s `SURFACE_SHADING_EXEMPTION`. */
const UP_NORMAL: readonly [number, number, number] = [0, 1, 0];
const EAST_NORMAL: readonly [number, number, number] = [1, 0, 0];
const SOUTH_NORMAL: readonly [number, number, number] = [0, 0, 1];

/** How strongly each cover tier samples the scrub albedo. Owned by
 *  `control-map.ts` now (`tileSurface`'s only reader) -- re-exported here so
 *  this module's own existing callers and `ground.test.ts` are unaffected.
 *  See that module's own doc comment for the full account of why a contrast
 *  ladder rather than a tone ladder, and why it moved. */
export { SCRUB_TIER_STRENGTH };

/**
 * The one per-vertex surface fact the fragment shader still reads now the
 * control map carries the surfaces (R-5): whether a vertex belongs to a TOP
 * -- which samples the control map -- or to a WALL, and which kind.
 *
 * A wall cannot ask the control map. A vertical face sits exactly on the
 * texel boundary between the two tiles it separates, so the map would answer
 * with whichever side the rasteriser's rounding lands on -- and a ridge wall
 * and a building wall read the same there anyway. So the builder, which knows,
 * says: `WALL_ALBEDO_ROCK` is a ridge's cliff face and draws the rock image at
 * full weight; `WALL_ALBEDO_NONE` is a building's wall and keeps its authored
 * `FACE_ALPHA_*` composite untextured. `GroundMaterial` reads the value
 * directly as the wall's rock weight, which is why ROCK is 1 and NONE is 0
 * rather than any other pair of codes.
 */
export const WALL_ALBEDO_TOP = -1;
export const WALL_ALBEDO_NONE = 0;
export const WALL_ALBEDO_ROCK = 1;

/**
 * The five ground-albedo slots `mesh.ts`'s `GROUND_SLOTS` names, spelled out
 * again here rather than imported: `mesh.ts` is the one file in this
 * directory that touches `THREE.*` (`toGeometry`'s `BufferAttribute`,
 * `whitePixel`'s `DataTexture`), and this barrel's own doc comment
 * (`terrain/index.ts`) is explicit that nothing in it may drag three.js in.
 * `mesh.test.ts` pins that the two lists agree.
 *
 * `road` is not one of them -- since Task 6 (#226) the road is drawn from
 * control B's distance field, not from a slot of its own -- but a road tile
 * still needs the knoll image fetched, for its grain (R-7); see
 * `groundAlbedoSlotsUsed` below for where that rule now lives.
 */
export type GroundAlbedoSlot = 'sand' | 'rock' | 'scrub' | 'grove' | 'knoll';

/**
 * Which of the five ground-albedo slots a map's own tiles can ever land on --
 * derived by walking every tile through `tileSurface` (`control-map.ts`),
 * the SAME per-tile decision the control map itself is built from, rather
 * than a second, hand-kept rule about which map symbols imply which texture
 * (a hand-kept list is exactly the `SPRITE_MAP` failure mode CLAUDE.md
 * already names elsewhere, and it would go stale the same silent way).
 *
 * The one caller today is `packages/app`'s ground-texture loader
 * (`ThreeRenderer.loadGroundTexture`): a map with no `^` ridge has no use for
 * `rock_ground_tile.jpg`, one with no `o` grove has no use for
 * `orchard_floor_tile.jpg`, and so on -- fetching an image no fragment will
 * ever sample costs bytes and a request for nothing. `sand` covers BOTH
 * open-ground images (`desert_sand_tile`/`green_basin_tile`); which one a
 * caller resolves it to is a `map.terrain` decision this function has no
 * opinion on, the same split `TERRAIN_GROUND_TEXTURE` already keeps.
 *
 * A `road` tile reports BOTH `sand` (the open wash its vertex colour now
 * carries, since it draws through the ordinary top-surface path) AND
 * `knoll` -- not because a road samples the knoll ALBEDO slot, but because
 * the road's own grain, drawn from the distance field, borrows the knoll
 * IMAGE wholesale (R-7: one shared image, no road asset). Skipping the
 * fetch on a road map would leave that grain permanently white.
 *
 * A `pad` (a building footprint with no ridge decor) contributes nothing:
 * it is not ground, and `groundTone`'s own `underBuilding` wash is what
 * belongs there.
 *
 * GH-3392: a pasture's limestone is drawn with the rock image where the land field says, on open tiles, so it needs that image on a map
 * with no ridge at all.
 *
 * Short-circuits once all five slots have been seen: a slot already present
 * cannot become "more present" by scanning further tiles, so a large map
 * that uses everything pays for a partial scan, not a full one.
 */
export function groundAlbedoSlotsUsed(input: TerrainInput): ReadonlySet<GroundAlbedoSlot> {
  const used = new Set<GroundAlbedoSlot>();
  if (input.pasture === true) used.add('rock');
  const { width, height } = input;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const { kind } = tileSurface(input, x, y);
      switch (kind) {
        case 'open':
          used.add('sand');
          break;
        case 'road':
          used.add('sand');
          used.add('knoll');
          break;
        case 'pad':
          break;
        default:
          used.add(kind);
      }
      if (used.size === 5) return used;
    }
  }
  return used;
}

/**
 * The palette tone a tile's TOP vertices carry -- what `diffuseColor` holds
 * before `GroundMaterial` mixes the road in and multiplies the albedo and
 * macro ratio fields over it. One function for `buildGround` and for the
 * decal pool's local ground tone (`decal-ground-tone.ts`), so the two cannot
 * disagree about what the ground under a decal is.
 *
 * A road tile does not take `groundTone`'s own DECOR_ROAD branch
 * (`tones.road` composited over the open wash): the road's tone is the
 * shader's job, drawn from control B's distance field over whatever is
 * beneath it (Task 6, #226), and what belongs beneath it is the open
 * ground's own wash -- `groundTone`'s open branch, transcribed rather than
 * reached through `groundTone` itself so this one exception does not have to
 * route through (and risk disturbing) every other branch that function
 * still owns.
 */
export function tileBaseToneHex(input: TerrainInput, tones: TerrainTones, ti: number, background: string): string {
  const decorHere = input.decor ? input.decor[ti] : 0;
  return decorHere === DECOR_ROAD
    ? quantise(composite(background, tones.open, 1), quantisePalette(tones))
    : groundTone(input, tones, ti, quantisePalette(tones), background);
}

/**
 * Builds the ground mesh's `positions`/`colors`/`normals`/`indices` and its
 * one remaining per-vertex surface fact, `wallAlbedo`.
 *
 * It used to build a parallel `litColors` array as well -- every vertex's
 * tone recomputed through this same pipeline against a ramp-shifted "lit"
 * tone set, for the toon era's ramp-shift muzzle flash. That flash has been
 * a pooled `THREE.PointLight` since 2026-09-14 (`../flash-light.ts`),
 * `toGeometry` stopped uploading the attribute in the same change, and the
 * array was deleted on 2026-09-15 along with `tones.ts`'s `rampNeighbor`,
 * which nothing else called. Every vertex colour emitted here is still a
 * `quantise`d palette entry, and `surface.ts`'s `SURFACE_SHADING_EXEMPTION`
 * still says so.
 *
 * It used to build seven per-vertex albedo channels as well -- one for
 * WHICH surface a fragment was allowed to texture, mutually exclusive by
 * construction. Task 5 of the ground plan moved that decision to the
 * control map (`control-map.ts`'s `tileSurface`/`surfaceWeightsAt`), sampled
 * per FRAGMENT rather than decided per vertex, and Task 6 moved the road off
 * a slot entirely and onto control B's own distance field. Both channels
 * (all seven, `roadMask`/`roadAxis` included) had stopped reaching the
 * shader by the time this function still emitted them; this is where they
 * stop being emitted too.
 */
export function buildGround(input: TerrainInput, tones: TerrainTones, background: string): MeshData {
  return buildGroundTiled(input, tones, background).mesh;
}

/** `buildGround`, keeping where each tile's vertices and indices start, so a
 *  later rebuild can splice (`tiled-mesh.ts`). `surface` is
 *  `buildTerrainSurface(input)`; a caller that already holds it passes it in
 *  rather than paying for the fill twice. */
export function buildGroundTiled(
  input: TerrainInput,
  tones: TerrainTones,
  background: string,
  surface: TerrainSurface = buildTerrainSurface(input)
): TiledMeshData {
  return buildTiledMesh(input.width, input.height, GROUND_ATTRIBUTES, groundTileEmitter(input, tones, background, surface));
}

/** `buildGroundTiled`'s result with only the `dirty` tiles rebuilt -- see
 *  `spliceTiledMesh` for what makes that exact. */
export function spliceGround(
  prev: TiledMeshData,
  dirty: Uint8Array,
  input: TerrainInput,
  tones: TerrainTones,
  background: string,
  surface: TerrainSurface
): TiledMeshData {
  return spliceTiledMesh(prev, dirty, groundTileEmitter(input, tones, background, surface));
}

export const GROUND_ATTRIBUTES = ['normals', 'wallAlbedo', 'groundUv'] as const;

/**
 * One ground tile: its top (a flat terrace quad, or a smooth patch) and the
 * east and south walls it owns. What the tile loop in `buildGround` always
 * ran per tile, unchanged, lifted into an emitter so the same code serves the
 * full build and a splice.
 */
export function groundTileEmitter(
  input: TerrainInput,
  tones: TerrainTones,
  background: string,
  surface: TerrainSurface
): TileEmitter {
  const { width, height } = input;
  const faceEastHex = quantise(composite(background, tones.rock, FACE_ALPHA_EAST), quantisePalette(tones));
  const faceSouthHex = quantise(composite(background, tones.rock, FACE_ALPHA_SOUTH), quantisePalette(tones));
  const faceEastColor = hexToUnit(faceEastHex);
  const faceSouthColor = hexToUnit(faceSouthHex);
  // GH-3325: on the coastal plain the map's own east and south edge, where the tile is open ground, is the sand's
  // tone and not the rock's: a rock-toned band the length of the map read as a second ridge.
  // GH-3392: a pasture keeps today's cut edge; its open tone is grass, and a green side to the map reads as painted.
  const edgeOwn = tones.landFields === true && tones.pasture !== true;
  const edgeEastColor = edgeOwn ? hexToUnit(quantise(composite(background, tones.open, FACE_ALPHA_EAST), quantisePalette(tones))) : faceEastColor;
  const edgeSouthColor = edgeOwn ? hexToUnit(quantise(composite(background, tones.open, FACE_ALPHA_SOUTH), quantisePalette(tones))) : faceSouthColor;

  // GH-3187, cut cliffs: null on every build but one whose input carries `cliffs`, and then only the cliff tiles take the
  // branch below. Every tone is the theme's own rock, lit rock or earth; the faces take the scene's light from their own normals.
  const cliff = cliffContext(input, surface);
  const cliffShared =
    cliff === null
      ? null
      : {
          // The plateau's top: the blocked tone lifted toward the lit rock, so it stands nearer the open ground's brightness
          // and the darker ledges and faces below it read as the drop.
          top: hexToUnit(quantise(composite(tones.blocked, tones.rockLit, CLIFF_TOP_LIFT), quantisePalette(tones))),
          // One tone family. The darker and the lighter slab are the theme's own rock and lit rock, each the key
          // itself: laid over the background first, they snapped to a brown and a blue-grey from other ramps, and neighbouring
          // blocks in those two read as concrete piers.
          tread: hexToUnit(quantise(tones.rock, quantisePalette(tones))),
          treadLit: hexToUnit(quantise(tones.rockLit, quantisePalette(tones))),
          // Every face and bevel: the top's own tone. Light and shade separate the blocks.
          face: hexToUnit(quantise(composite(tones.blocked, tones.rockLit, CLIFF_TOP_LIFT), quantisePalette(tones))),
          // The far rim: the theme's rock itself, a step under the top.
          rim: hexToUnit(quantise(tones.rock, quantisePalette(tones))),
          // What lies in a joint is in shade: the theme's darker earth, most of the way to its rock, so a crack reads as a dark brown
          // seam and not as a red line.
          earth: hexToUnit(quantise(composite(tones.earth, tones.rock, CLIFF_EARTH_ROCK), quantisePalette(tones))),
          // A bay's floor: fallen rock over the earth it lies in.
          scree: hexToUnit(quantise(composite(tones.spoil, tones.rock, 0.6), quantisePalette(tones))),
          // A worn bank's bay floor: the open ground's own tone (`shoreOpen` below is the same).
          floor: hexToUnit(quantise(composite(background, tones.open, 1), quantisePalette(tones))),
        };

  // The marsh's ragged shoreline (`shoreline.ts`): only a theme that has a
  // marsh tone, on a map that has a `~` tile, selects any tile, so every
  // other build runs the old path below on every tile.
  const shore = tones.marsh !== undefined ? shoreTileMask(input) : null;
  // GH-3187, cut cliffs: the smooth rock summits' broken edge; null on every build without the key.
  const crownEdge = cliffShared !== null ? crownEdgeMask(input, surface) : null;
  const shoreOpen = hexToUnit(quantise(composite(background, tones.open, 1), quantisePalette(tones)));
  const shoreMarsh =
    tones.marsh !== undefined
      ? hexToUnit(quantise(composite(background, tones.marsh, 1), quantisePalette(tones)))
      : shoreOpen;

  /** Is the tile at `(x, y)` a `^` rock ridge? A wall between a ridge and
   *  anything lower IS the cliff face, so it takes the rock albedo. A
   *  BUILDING's wall deliberately does not: a structure footprint is not
   *  bedrock, and `groundTone`'s own `underBuilding` wash is what belongs
   *  under it. Off-map is false. */
  const ridgeAt = (rx: number, ry: number): boolean =>
    rx >= 0 &&
    rx < width &&
    ry >= 0 &&
    ry < height &&
    (input.decor ? input.decor[ry * width + rx] : 0) === DECOR_RIDGE;

  // `p0, p1, p2, p3` trace the quad's perimeter, not its diagonal. The two
  // fans through that perimeter -- (0,1,2)/(0,2,3) and its reverse
  // (0,2,1)/(0,3,2) -- point in opposite directions; which one is "up"
  // depends on which two edges of the perimeter are being crossed, so the
  // caller picks per quad (checked by hand against the camera's
  // +X/+Y/+Z-facing convention, not guessed). `pushPolygon` (`shared.ts`) is
  // the shared fan this delegates to -- see its own doc comment for why a
  // 4-point call reproduces this exact index sequence.
  let sink: TileSink = { positions: [], colors: [], indices: [] };
  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    color: [number, number, number],
    flip: boolean
  ): void => {
    const { positions, colors, indices } = sink;
    const groundUv = sink.groundUv as number[];
    const normals = sink.normals as number[];
    const wallAlbedo = sink.wallAlbedo as number[];
    pushPolygon(positions, colors, indices, [p0, p1, p2, p3], color, flip);
    // A horizontal quad: the albedo projects straight down, so its sampling
    // coordinates are its own world (x, z).
    for (const p of [p0, p1, p2, p3]) groundUv.push(p[0], p[2]);
    // `pushPolygon` already pushed 4 fresh vertices into `positions`/`colors`
    // and their triangles into `indices` -- `normals` and `wallAlbedo` need
    // no positions or indices of their own, only 4 more entries in the same
    // vertex order, so appending them directly (rather than calling
    // `pushPolygon` a second time, which would duplicate
    // `positions`/`indices`) keeps every array's vertex count in lockstep
    // with `colors`.
    for (let i = 0; i < 4; i++) {
      normals.push(UP_NORMAL[0], UP_NORMAL[1], UP_NORMAL[2]);
      wallAlbedo.push(WALL_ALBEDO_TOP);
    }
  };

  /** The lowest ground round each corner (`pushUnderlay`): four tiles meet at one, and it is worked out once. */
  const lowest = new Map<number, number>();
  /**
   * GH-3187, where the rock's outline curves: rock's own tone under the rock, a little below the ground. Two blocks that met along
   * one straight line meet along two slightly different ones once each is bent by its own corners, and through a slit a
   * tenth of a pixel wide the camera saw the dark behind the map.
   */
  const pushUnderlay = (x: number, y: number, color: [number, number, number]): void => {
    // The lowest rock that meets at a corner. Open ground can stand higher than the rock beside it, and there the piece came
    // out on top of the rock: a dark patch on Umm Zeitoun's north edge.
    const rock = (px: number, pz: number): number => {
      let top = Infinity;
      for (const [rx, ry] of [[px - 1, pz - 1], [px, pz - 1], [px - 1, pz], [px, pz]] as const) if (ridgeAt(rx, ry)) top = Math.min(top, levelAt(input, rx, ry));
      return top;
    };
    // Each corner lies under the lowest ground within a tile of it. So no part of the piece stands over the curving ground,
    // and two tiles side by side agree on their corners and leave no step.
    const at = (px: number, pz: number): [number, number, number] => {
      const corner = pz * (width + 1) + px;
      let low = lowest.get(corner);
      if (low === undefined) {
        low = rock(px, pz);
        for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) low = Math.min(low, smoothLevel(surface, px + i / 2, pz + j / 2));
        lowest.set(corner, low);
      }
      // On the map's own edge the piece ends a hand inside the wall, or its rim is drawn on the wall's face: a pale line.
      const inside = (v: number, size: number): number => Math.max(UNDERLAY_IN, Math.min(size - UNDERLAY_IN, v));
      return [inside(px, width), low * WORLD_PER_LEVEL - 2 * BEND_UNDER_SINK, inside(pz, height)];
    };
    pushQuad(at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), color, false);
    // The camera looks north-west and down. Where the piece ends on those two sides the open ground beyond lies higher, and a
    // sight line through a slit ran out between the two: a lip from the piece's edge up to that ground closes it. It ends a
    // hand under the ground where the ground dips between the tile's corners, and at the rock's top edge at the highest, so it never stands over either.
    for (const [ox, oy, a, b] of [[x, y - 1, [x, y], [x + 1, y]], [x - 1, y, [x, y + 1], [x, y]]] as const) {
      if (ox < 0 || oy < 0 || ridgeAt(ox, oy)) continue;
      const ga = smoothLevel(surface, a[0], a[1]);
      const gb = smoothLevel(surface, b[0], b[1]);
      let dip = 0;
      for (const f of [0.25, 0.5, 0.75]) dip = Math.max(dip, ga + (gb - ga) * f - smoothLevel(surface, a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f));
      const [la, lb] = [at(a[0], a[1]), at(b[0], b[1])];
      pushQuad(la, lb, [lb[0], Math.min((gb - dip) * WORLD_PER_LEVEL, rock(b[0], b[1]) * WORLD_PER_LEVEL), lb[2]], [la[0], Math.min((ga - dip) * WORLD_PER_LEVEL, rock(a[0], a[1]) * WORLD_PER_LEVEL), la[2]], color, false);
    }
  };

  // GH-3325: the land field's soil and dust, laid into the top's vertex colours where the program does not read the field.
  const bake = input.landBake ?? null;
  const soilTone = hexToUnit(tones.earth);
  const dustTone = tones.landDust === undefined ? soilTone : hexToUnit(tones.landDust);
  const soilStrength = tones.earthStrength ?? LAND_EARTH_TONE;
  const dustStrength = tones.landDust === undefined ? 0 : (tones.landDustStrength ?? 0);
  /** The soil's share and the dust's at a point of tile `(x, y)`'s top. The soil is gated by the open-ground weight, as
   *  High gates it (`rlSoilWide = rlW0 * rlAtLand.r`), so a grove or cover tile shades off it. The weight is read inside
   *  the tile: a vertex on the edge of a blocked tile takes its own side. */
  const sharesIn =
    (x: number, y: number) =>
    (px: number, pz: number): [number, number] => {
      const [r, g] = landSample(bake as LandField, width, height, px, pz);
      let soil = landSoilShare(r, soilStrength);
      if (soil > 0) {
        soil *= surfaceWeightsAt(input, Math.min(Math.max(px, x + 0.001), x + 0.999), Math.min(Math.max(pz, y + 0.001), y + 0.999)).open;
      }
      return [soil, dustStrength * g];
    };
  /** Recolours the top's vertices from `first` on. */
  const bakeTop = (target: TileSink, first: number, shares: (px: number, pz: number) => [number, number]): void => {
    const { positions, colors } = target;
    for (let v = first; v < positions.length / 3; v++) {
      const o = v * 3;
      const [soil, dust] = shares(positions[o] as number, positions[o + 2] as number);
      const c = landBakedColour([colors[o] as number, colors[o + 1] as number, colors[o + 2] as number], soilTone, soil, dustTone, dust);
      colors[o] = c[0];
      colors[o + 1] = c[1];
      colors[o + 2] = c[2];
    }
  };

  return (target: TileSink, x: number, y: number): void => {
    sink = target;
    const { positions, colors, indices } = target;
    const normals = target.normals as number[];
    const wallAlbedo = target.wallAlbedo as number[];
    const groundUv = target.groundUv as number[];
    const ti = y * width + x;
    const levelHere = levelAt(input, x, y);
    const topY = levelHere * WORLD_PER_LEVEL;

    // See `tileBaseToneHex` for the road tile's exception.
    // GH-3187, cut cliffs: every ridge tile takes the plateau's lifted top tone, the plain ones behind the cliff tiles
    // too, so the plateau is one surface and no tone line runs where the cut blocks end.
    const toneColor =
      cliffShared !== null && input.decor !== null && input.decor[ti] === DECOR_RIDGE ? cliffShared.top : hexToUnit(tileBaseToneHex(input, tones, ti, background));

    if (cliff !== null && cliffShared !== null && cliff.mask[ti] !== 0) {
      const from = positions.length / 3;
      pushCliffTile(target, cliff, x, y, cliffShared);
      pushCliffStones(target, cliff, input, x, y, cliffShared);
      if (cliff.round !== null) {
        // GH-3187: the rock's outline curves, and the open ground runs in to its foot.
        if (cliff.round.live[ti] !== 0) bendVertices(target, from, cliff.round, surface);
        pushUnderlay(x, y, cliffShared.tread);
        pushRoundFloor(target, cliff.round, cliff.mask, surface, x, y, shoreOpen, WALL_ALBEDO_TOP);
      }
      return;
    }

    const baked = bake !== null && input.blocked[ti] === 0;
    const firstTopVertex = positions.length / 3;

    if (cliffShared !== null && humpAt(surface, x, y)) {
      // GH-3187: a hump is earth low down and rock toward its crest (`humpRockAt`), on the open ground's tone. Where it ends
      // against a smooth summit it takes that summit's wandering edge too, so no tone line runs where the two meet.
      const rockColor = cliffShared.top;
      pushSmoothTile(positions, colors, normals, wallAlbedo, groundUv, indices, surface, x, y, toneColor, (px, pz) =>
        mixTones(shoreOpen, rockColor, Math.max(humpRockAt(surface, px, pz), crownEdge !== null ? crownRockWeightAt(input, surface, px, pz, false) : 0))
      );
    } else if (cliffShared !== null && humpFlankAt(surface, x, y)) {
      // The open tile a hump's flank runs into: its own tone, and the hump's rock wherever the flank has risen that far
      // (`humpRockAt`; almost nowhere outside the ridge's own tile), and a smooth summit's wandering edge where one is near.
      const rockColor = cliffShared.top;
      const nearCrown = crownEdge !== null && crownEdge[ti] !== 0;
      pushSmoothTile(positions, colors, normals, wallAlbedo, groundUv, indices, surface, x, y, toneColor, (px, pz) =>
        mixTones(toneColor, rockColor, Math.max(humpRockAt(surface, px, pz), nearCrown ? crownRockWeightAt(input, surface, px, pz, false) : 0))
      );
    } else if (crownEdge !== null && cliffShared !== null && crownEdge[ti] !== 0) {
      // GH-3187, cut cliffs: a smooth rock summit and the ground round it, the two tones mixed at each vertex so the
      // rock's edge wanders across the tile line (`crownRockWeightAt`). A summit tile mixes from the open ground's tone, a
      // ground tile from its own.
      const homeRock = input.decor !== null && input.decor[ti] === DECOR_RIDGE;
      const groundColor = homeRock ? shoreOpen : toneColor;
      const rockColor = cliffShared.top;
      pushSmoothTile(positions, colors, normals, wallAlbedo, groundUv, indices, surface, x, y, toneColor, (px, pz) =>
        mixTones(groundColor, rockColor, crownRockWeightAt(input, surface, px, pz, homeRock))
      );
    } else if (shore !== null && shore[ti] !== 0 && (surface.flat || !isTerrace(surface, x, y))) {
      // A shoreline tile: the same patch a hillside tile is (a flat map's is
      // flat, `smoothLevel` being 0 there), its vertex colours mixed by the
      // marsh weight at each vertex, so the tone crosses the tile edge raggedly.
      const homeMarsh = input.decor !== null && input.decor[ti] === DECOR_MARSH;
      pushSmoothTile(positions, colors, normals, wallAlbedo, groundUv, indices, surface, x, y, toneColor, (px, pz) =>
        mixTones(shoreOpen, shoreMarsh, marshWeightAt(input, px, pz, homeMarsh))
      );
    } else if (surface.flat || isTerrace(surface, x, y)) {
      // Tile top: a flat quad at its own height, four fresh vertices, no
      // sharing with any neighbour, up normal. `flip: false` gives it an
      // up-facing (+Y) geometric normal -- see the winding note above.
      // This is the pre-2026-09-03 path verbatim, and it is what a map
      // with no relief draws for every one of its tiles.
      //
      // No shipped flat map has a single `^` tile (counted: 0 on all
      // four), and a flat map's ordinary ground takes the same open-ground
      // tone a hill's does. "Flat sand is still sand" is the project
      // lead's own call, made once he saw that `beit_sahwan_outskirts`,
      // the DEFAULT sandbox map, would otherwise greet a player with
      // untextured palette ground while `qarn_hadid` and `tel_marum` were
      // sand.
      // GH-3325: a flat tile the baked soil or dust changes across is cut as a smooth one is; every other keeps its quad.
      if (baked && !isTerrace(surface, x, y) && landBakeVaries(sharesIn(x, y), x, y, SURFACE_SUBDIVISIONS)) {
        pushSmoothTile(positions, colors, normals, wallAlbedo, groundUv, indices, surface, x, y, toneColor);
      } else {
        pushQuad([x, topY, y], [x + 1, topY, y], [x + 1, topY, y + 1], [x, topY, y + 1], toneColor, false);
      }
      // Before the stones and the sheet under the rock, which are rock and take no soil.
      if (baked) bakeTop(target, firstTopVertex, sharesIn(x, y));
      // THE WORN BANK: the line of low stones along a rock tile's side that has no drop (`pushCliffStones`).
      if (cliff !== null && cliffShared !== null) pushCliffStones(target, cliff, input, x, y, cliffShared);
      if (cliff !== null && cliff.round !== null && cliffShared !== null && ridgeAt(x, y)) pushUnderlay(x, y, cliffShared.tread);
    } else {
      pushSmoothTile(positions, colors, normals, wallAlbedo, groundUv, indices, surface, x, y, toneColor);
      if (baked) bakeTop(target, firstTopVertex, sharesIn(x, y));
    }

    if (surface.flat) {
      // No relief: `levelAt` is 0 everywhere on and off the map, so no drop
      // exists in any direction and no face was ever emitted. Kept as an
      // explicit early-out rather than falling through the wall code below,
      // so the claim "a flat map's mesh is unchanged" needs no argument
      // about what `hasWall` returns.
      return;
    }

    // East face (this tile vs. the neighbour at x + 1), then south (vs.
    // y + 1). `hasWall` (`surface.ts`) is the single predicate deciding
    // whether either exists; `scatter.ts`'s slope dressing reads the same
    // one, so a strata band can never float over a hillside with no wall
    // beneath it.
    // GH-3389: at the map's own edge a cut block's side is the cut's stone, lit as the upright face it is (`pushCliffTile`).
    // Where the outline curves, the plain rock between two blocks is drawn the same, or the wall is a row of odd panels.
    const edgeStone = cliffShared !== null && cliff !== null && cliff.round !== null ? cliffShared.face : null;
    if (hasWall(surface, x, y, 0)) {
      pushWall(
        positions,
        colors,
        normals,
        wallAlbedo,
        groundUv,
        indices,
        surface,
        x,
        y,
        0,
        x < input.width - 1 ? faceEastColor : !ridgeAt(x, y) ? edgeEastColor : edgeStone ?? faceEastColor,
        ridgeAt(x, y) || ridgeAt(x + 1, y) ? 1 : 0,
        edgeStone !== null && x === input.width - 1 && ridgeAt(x, y) ? EAST_NORMAL : UP_NORMAL
      );
    }
    if (hasWall(surface, x, y, 1)) {
      pushWall(
        positions,
        colors,
        normals,
        wallAlbedo,
        groundUv,
        indices,
        surface,
        x,
        y,
        1,
        y < input.height - 1 ? faceSouthColor : !ridgeAt(x, y) ? edgeSouthColor : edgeStone ?? faceSouthColor,
        ridgeAt(x, y) || ridgeAt(x, y + 1) ? 1 : 0,
        edgeStone !== null && y === input.height - 1 && ridgeAt(x, y) ? SOUTH_NORMAL : UP_NORMAL
      );
    }
  };
}

/**
 * One open tile as a `SURFACE_SUBDIVISIONS`-square patch of the interpolated
 * surface.
 *
 * Vertices are shared WITHIN the tile (25 of them at the shipped
 * subdivision, not 4 per sub-quad) and never ACROSS tiles -- the same split
 * the palette rule has always drawn, for the same reason: one tile, one
 * colour. (One exception: a marsh's shoreline tile passes `colorAt`, and each
 * vertex carries its own mix of the open and marsh tones -- `shoreline.ts`.)
 * Two neighbouring tiles evaluate `smoothLevel`/`smoothNormal` at
 * the identical boundary points, so their duplicated edge vertices coincide
 * to the bit in both position and normal: no crack, no shading seam, and the
 * colour still steps cleanly at the tile line where a road meets open
 * ground.
 *
 * The normal is analytic (Catmull-Rom's own derivative), not face-averaged,
 * which is what makes that possible at all -- averaging faces needs shared
 * vertices.
 */
/**
 * How far from a hump's line row `k` of the vertices of the open tile beside it stands (1 is the row next to the line), where
 * the flank reaches `reach` tiles out: `HUMP_FLANK_ROW_SHARES` of the reach, the third row ON the flank's foot.
 */
function flankRowOut(reach: number, k: number): number {
  return reach * (HUMP_FLANK_ROW_SHARES[k - 1] as number);
}

/** How far out from a hump's line through `(lx, lz)` the flank's foot stands, going `(dx, dz)` (a unit step along an axis):
 *  the reach read where the foot is, not on the line, to one step of the fixed point (the two differ by 1 cm at the most). */
function flankFootOut(lx: number, lz: number, dx: number, dz: number): number {
  const first = humpReachAt(lx, lz);
  return humpReachAt(lx + dx * first, lz + dz * first);
}

function pushSmoothTile(
  positions: number[],
  colors: number[],
  normals: number[],
  wallAlbedo: number[],
  groundUv: number[],
  indices: number[],
  surface: TerrainSurface,
  x: number,
  y: number,
  color: readonly [number, number, number],
  colorAt?: (px: number, pz: number) => readonly [number, number, number]
): void {
  // GH-3187: a one-tile ridge's hump, and the open tile its flank runs into, are drawn finer (`HUMP_SUBDIVISIONS`) and light
  // with the rise's own tilt (`humpNormal`); the field's light normal knows nothing of it.
  const hump = humpAt(surface, x, y);
  const flank = !hump && humpFlankAt(surface, x, y);
  const fine = hump || flank;
  const fineAt = (tx: number, ty: number): boolean => humpAt(surface, tx, ty) || humpFlankAt(surface, tx, ty);
  const n = fine ? HUMP_SUBDIVISIONS : SURFACE_SUBDIVISIONS;
  const base = positions.length / 3;
  // A tile beyond the flank draws the edge it shares with this one in `SURFACE_SUBDIVISIONS` straight pieces. This tile's
  // in-between vertices are put ON those pieces, or the two meshes would part by the curve's sagitta.
  const step = HUMP_SUBDIVISIONS / SURFACE_SUBDIVISIONS;
  const plainWest = fine && !fineAt(x - 1, y);
  const plainEast = fine && !fineAt(x + 1, y);
  const plainNorth = fine && !fineAt(x, y - 1);
  const plainSouth = fine && !fineAt(x, y + 1);
  // The flank's foot wanders (`humpReachAt`), and a grid of even pieces would draw it on the nearest eighth of a tile. So in
  // the open tile beside a hump the three rows of vertices next to the hump's line are moved: `HUMP_FLANK_ROW_SHARES` of the
  // reach there, the third ON the foot. A vertex on one of the tile's own lines stays put, but for one on a line shared
  // with another flank tile that has the hump on the same side: both tiles then move it alike, and their shared edge stays
  // one line.
  const humpWest = flank && humpAt(surface, x - 1, y);
  const humpEast = flank && humpAt(surface, x + 1, y);
  const humpNorth = flank && humpAt(surface, x, y - 1);
  const humpSouth = flank && humpAt(surface, x, y + 1);
  const sameWest = (ty: number): boolean => humpFlankAt(surface, x, ty) && humpAt(surface, x - 1, ty);
  const sameEast = (ty: number): boolean => humpFlankAt(surface, x, ty) && humpAt(surface, x + 1, ty);
  const sameNorth = (tx: number): boolean => humpFlankAt(surface, tx, y) && humpAt(surface, tx, y - 1);
  const sameSouth = (tx: number): boolean => humpFlankAt(surface, tx, y) && humpAt(surface, tx, y + 1);
  const half = n / 2;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      let px = x + i / n;
      let pz = y + j / n;
      if (flank) {
        // Along x: free inside the tile, and on a north or south line only where the tile beyond it moves it alike.
        const west = i > 0 && i < half && humpWest && (j === 0 ? sameWest(y - 1) : j === n ? sameWest(y + 1) : true);
        const east = i > half && i < n && humpEast && (j === 0 ? sameEast(y - 1) : j === n ? sameEast(y + 1) : true);
        if (west) px = x + flankRowOut(flankFootOut(x, pz, 1, 0), i);
        else if (east) px = x + 1 - flankRowOut(flankFootOut(x + 1, pz, -1, 0), n - i);
        const north = j > 0 && j < half && humpNorth && (i === 0 ? sameNorth(x - 1) : i === n ? sameNorth(x + 1) : true);
        const south = j > half && j < n && humpSouth && (i === 0 ? sameSouth(x - 1) : i === n ? sameSouth(x + 1) : true);
        if (north) pz = y + flankRowOut(flankFootOut(px, y, 0, 1), j);
        else if (south) pz = y + 1 - flankRowOut(flankFootOut(px, y + 1, 0, -1), n - j);
      }
      let level: number;
      let rise = -1;
      if (((i === 0 && plainWest) || (i === n && plainEast)) && j % step !== 0) {
        const lo = y + (j - (j % step)) / n;
        const f = (j % step) / step;
        level = smoothLevel(surface, px, lo) * (1 - f) + smoothLevel(surface, px, lo + step / n) * f;
      } else if (((j === 0 && plainNorth) || (j === n && plainSouth)) && i % step !== 0) {
        const lo = x + (i - (i % step)) / n;
        const f = (i % step) / step;
        level = smoothLevel(surface, lo, pz) * (1 - f) + smoothLevel(surface, lo + step / n, pz) * f;
      } else {
        [level, rise] = smoothLevelAndRise(surface, px, pz);
      }
      positions.push(px, level * WORLD_PER_LEVEL, pz);
      const c = colorAt ? colorAt(px, pz) : color;
      colors.push(c[0], c[1], c[2]);
      const nrm = fine ? humpNormal(surface, px, pz) : smoothLightNormal(surface, px, pz);
      normals.push(nrm[0], nrm[1], nrm[2]);
      // Every vertex an interpolated patch emits is a TOP: rock is the `^`
      // ridge and a ridge is a terrace that never reaches this function.
      wallAlbedo.push(WALL_ALBEDO_TOP);
      // A (near-)horizontal surface: project straight down. A hump's flank is not one: its grain would be drawn out into
      // streaks up a slope a few metres tall (run 15), so the projection leans by the rise, the same way on every flank, and
      // is the plain one again wherever the hump has not risen. It leans AGAINST the rise: on the two flanks the camera sees
      // (east and south, where the height falls as x or z grows) the image then runs `1 + slope` times as fast as on level
      // ground and never stands still. Leaning with the rise it ran `1 - slope` times as fast there, which is 0 where the
      // flank passes 45 degrees: the thin parallel lines up the face in run 16.
      const lean = fine ? (rise < 0 ? humpRiseAt(surface, px, pz) : rise) * WORLD_PER_LEVEL : 0;
      groundUv.push(px - lean, pz - lean);
    }
  }
  // Same rotational order and the same winding the flat tile top above uses:
  // corners (i,j) -> (i+1,j) -> (i+1,j+1) -> (i,j+1) fanned as (0,2,1) and
  // (0,3,2), which is `pushPolygon`'s `flip: false`.
  const idx = (i: number, j: number): number => base + j * (n + 1) + i;
  // GH-3389: a join of two humps that runs from north-east to south-west has its crest along the other diagonal. Split along
  // this one, every square of it was a tooth.
  const joins = surface.humps?.joins;
  const cornerAt = (i: number, j: number): number => (joins === undefined ? 0 : (joins.corner[(y + j) * (surface.width + 1) + x + i] as number));
  // The rock's own tile is split that way in every quarter but one that holds a join along the usual diagonal.
  const across = joins !== undefined && hump && (cornerAt(1, 0) === 2 || cornerAt(0, 1) === 2);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = idx(i, j);
      const b = idx(i + 1, j);
      const c = idx(i + 1, j + 1);
      const d = idx(i, j + 1);
      const corner = cornerAt(i < half ? 0 : 1, j < half ? 0 : 1);
      if (corner === 2 || (across && corner === 0)) indices.push(a, d, b, b, d, c);
      else indices.push(a, c, b, a, d, c);
    }
  }
}

/**
 * The vertical face along tile `(x, y)`'s east (`axis` 0) or south (`axis`
 * 1) edge.
 *
 * Sized to the DROP rather than to this tile's absolute height, exactly as
 * before -- two tiles at the same height show no wall along their shared
 * edge, which is why a continuous slope has no crack across it.
 *
 * What is new is that either side of the edge may be a POLYLINE rather than
 * a constant: a hillside's edge follows the interpolated surface. So the
 * face is a strip of `SURFACE_SUBDIVISIONS` quads following both profiles,
 * unless both sides are constant (terrace against terrace, or a terrace
 * against the map edge), in which case one quad reproduces the pre-existing
 * single face exactly. The bottom of each segment is clamped to its own
 * top, so a Catmull-Rom overshoot that crosses the terrace it is being
 * walled against degenerates to a zero-height segment rather than inverting
 * the quad and flipping its winding.
 *
 * Wall vertices carry the UP normal deliberately (but for rock at the edge of a map with curved cliffs), not the face's own
 * outward one: the shade term is exactly 1.0 there, so the shading half of
 * the palette exemption stays scoped to sloped open ground and a wall keeps
 * the authored `FACE_ALPHA_EAST`/`SOUTH` composite it has always had. A
 * RIDGE wall gets a real rock texture instead (`rock`), which is a better
 * answer than a synthetic normal on a face that is vertical by construction.
 */
function pushWall(
  positions: number[],
  colors: number[],
  normals: number[],
  wallAlbedo: number[],
  groundUv: number[],
  indices: number[],
  surface: TerrainSurface,
  x: number,
  y: number,
  axis: 0 | 1,
  color: readonly [number, number, number],
  rock: number,
  normal: readonly [number, number, number]
): void {
  const nx = axis === 0 ? x + 1 : x;
  const ny = axis === 0 ? y : y + 1;
  const offMap = nx < 0 || nx >= surface.width || ny < 0 || ny >= surface.height;
  const hereTerrace = isTerrace(surface, x, y);
  const thereTerrace = !offMap && isTerrace(surface, nx, ny);
  const hereLevel = surface.levels ? surface.levels[y * surface.width + x] : 0;
  const thereLevel = surface.levels && !offMap ? surface.levels[ny * surface.width + nx] : 0;

  const constantTop = hereTerrace;
  const constantBottom = offMap || thereTerrace;
  const segments = constantTop && constantBottom ? 1 : SURFACE_SUBDIVISIONS;

  const pointAt = (f: number): { px: number; pz: number } =>
    axis === 0 ? { px: x + 1, pz: y + f } : { px: x + f, pz: y + 1 };

  const topAt = (f: number): number => {
    if (constantTop) return hereLevel * WORLD_PER_LEVEL;
    const { px, pz } = pointAt(f);
    return smoothLevel(surface, px, pz) * WORLD_PER_LEVEL;
  };
  const bottomAt = (f: number): number => {
    if (offMap) return 0;
    if (thereTerrace) return thereLevel * WORLD_PER_LEVEL;
    const { px, pz } = pointAt(f);
    return smoothLevel(surface, px, pz) * WORLD_PER_LEVEL;
  };

  for (let k = 0; k < segments; k++) {
    const f0 = k / segments;
    const f1 = (k + 1) / segments;
    const t0 = topAt(f0);
    const t1 = topAt(f1);
    const b0 = Math.min(bottomAt(f0), t0);
    const b1 = Math.min(bottomAt(f1), t1);
    if (t0 - b0 <= 0 && t1 - b1 <= 0) continue;
    const a0 = pointAt(f0);
    const a1 = pointAt(f1);
    const base = positions.length / 3;
    positions.push(a0.px, t0, a0.pz, a1.px, t1, a1.pz, a1.px, b1, a1.pz, a0.px, b0, a0.pz);
    // A VERTICAL face: project onto its own plane, not straight down. An east
    // face has a constant world X, so `(x, z)` would give every fragment on
    // it the same U and smear one column of the texture down the whole cliff.
    // `(z, y)` for east and `(x, y)` for south run the image across the face
    // and up it, at the same world scale the horizontal projection uses -- so
    // a ridge top and the wall beneath it show the same grain size.
    if (axis === 0) {
      groundUv.push(a0.pz, t0, a1.pz, t1, a1.pz, b1, a0.pz, b0);
    } else {
      groundUv.push(a0.px, t0, a1.px, t1, a1.px, b1, a0.px, b0);
    }
    // Each of the quad's two triangles is skipped when its own end is
    // PINCHED (top meets bottom there) rather than the quad being skipped
    // only when both ends are. A wall strip that runs out where a hillside
    // rises to meet the terrace it is being walled against has exactly one
    // pinched end, and the resulting zero-area triangle has a zero normal --
    // which is not merely wasteful, it fails this module's own "every
    // terrace top and every wall winds toward the camera" test, whose
    // `d > 0` cannot be satisfied by a degenerate. The two areas are
    // proportional to `t1 - b1` and `t0 - b0` respectively (worked out from
    // the cross products, not guessed), so those are the exact conditions.
    if (axis === 0) {
      // East: matches the pre-existing face quad's `flip: true` winding,
      // giving a +X-facing geometric normal.
      if (t1 - b1 > 0) indices.push(base, base + 1, base + 2);
      if (t0 - b0 > 0) indices.push(base, base + 2, base + 3);
    } else {
      // South: `flip: false`, a +Z-facing geometric normal.
      if (t1 - b1 > 0) indices.push(base, base + 2, base + 1);
      if (t0 - b0 > 0) indices.push(base, base + 3, base + 2);
    }
    for (let i = 0; i < 4; i++) {
      colors.push(color[0], color[1], color[2]);
      normals.push(normal[0], normal[1], normal[2]);
    }
    // A wall is bedrock or it is nothing. Not sand, not scrub, not an orchard
    // floor: every OTHER surface lies ON ground, and a wall is the cut
    // through it. A building's wall keeps its authored
    // `FACE_ALPHA_EAST`/`SOUTH` composite untextured.
    const wall = rock !== 0 ? WALL_ALBEDO_ROCK : WALL_ALBEDO_NONE;
    for (let i = 0; i < 4; i++) wallAlbedo.push(wall);
  }
}
