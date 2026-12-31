/**
 * The valley backdrop: relief BEYOND the map, so a Wadi Halam frame reads as
 * the floor of a mountain valley (Lane B "Wadi Halam look", GH-161). The
 * record is `_coord/wadi-halam-look/` (proposal, kit spec, render-2 notes).
 *
 * Presentation only. Nothing here is read by the sim, by picking or by any
 * gate pin: it replaces `skirt.ts`'s flat dark ring on a map whose JSON
 * carries a `backdrop` block, and on every other map nothing changes.
 *
 * Two layers, in this order.
 *
 * 1. **The floor** (`floorHeight`, this file): a 1-tile grid ring around the
 *    map, 48 tiles out, that meets the map's rim to 1e-6 and settles to the
 *    rim's mean within 10 tiles. It is plain pasture, coloured by a baked
 *    4-texel-a-tile texture from palette keys. It is the prototype's floor
 *    with its procedural walls taken out: the walls are the kit.
 * 2. **The kit** (`backdrop-kit.ts`, `meshes/backdrop/<kit>.glb`): hand-built
 *    cliff, crest, scree, terrace and slope pieces, placed by the map's
 *    explicit `pieces` list, merged into ONE mesh whose every vertex height is
 *    baked from the floor under it. The olives on the terrace treads are one
 *    instanced batch. The placeholder hamlet houses are baked into the kit's mesh (an atlas patch), so a hamlet is no draw call.
 *
 * Four rules shape it, each the answer to a way it could hurt play.
 *
 * 1. **It never covers the playable lozenge.** The camera looks down at 30
 *    degrees along (+1, +1) in world x/z (`camera.ts`'s VIEW_DIRECTION). A
 *    point beyond the FAR edges (x < 0 or z < 0) can never stand between the
 *    camera and the map, so the walls there rise as steeply as they like. A
 *    point beyond the NEAR edges can, exactly when the ray from it back along
 *    (-1, 0, -1) enters the map: it then hides map ground at the entry point
 *    once it stands more than `t0 * sqrt2 * tan30 = 0.816 t0` above it, `t0`
 *    tiles out. `NEAR_CAP_SLOPE` holds those points to 0.45 t0 -- 55% of the
 *    limit. The near slopes are authored under it (kit-spec section 2) and
 *    `backdrop.test.ts` checks the PLACED vertices of every shipped map against
 *    both the design cap and the hard limit, and that no piece stands up out
 *    of the playable rectangle.
 * 2. **It casts no shadow and takes none**, like the skirt: the shadow box is
 *    fitted to the view, and a 14-unit wall beyond the west edge under the
 *    side sun (from -x) would lay a 7-tile band of shade across play.
 * 3. **It is the fog of war's "explored" ground, not never-seen.** The fog
 *    pass's off-map fade goes to `BACKDROP_OFFMAP_SEEN` instead of 0 when a
 *    backdrop is on (see `fog-pass.ts`), so the valley is lit scenery -- dimmed
 *    and desaturated a little, which also pushes it back behind play --
 *    rather than a black frame. No information lives out there.
 * 4. **The kit is outside the AO pre-pass** (lead ruling, 26 Oct): its AO is
 *    baked into the atlas, and a screen-space term over a wall would be a
 *    second, wrong one. Its meshes carry `userData.rlAoExempt`
 *    (`post-chain.ts`'s `isAoOccluder` honours it); the floor stays in, as the
 *    skirt it replaces always was.
 *
 * Colour: every tone is a palette key (`paletteHex`), mixed in sRGB in the
 * bake, and the textures are `SRGBColorSpace` like every base-colour map. Noise
 * is the repo's own hand-rolled value noise (`noise.ts`), seeded from the
 * map's block, so a backdrop is identical on every load.
 */
import * as THREE from 'three';
import { fbm2, valueNoise2 } from './noise';
import { hexToUnit, hexToLinear } from './shared';
import type { Ops } from '../fog-ops';
import { paletteHex } from '../palette-hex';
import { WORLD_RENDER_ORDER } from '../units/render-order';
import { BACKDROP_HOOK_KEY } from '../material-names';
import { legacyOf } from '../twin-identity';
import { assembleKit, floorSurface, LOD1_BELOW_ZOOM, type BackdropPiece, type KitSource, type PlacedKit, type LightLevel, type Taper } from './backdrop-kit';

/** A map's `backdrop` block (map.schema.json), as the renderer reads it. */
export interface BackdropSpec {
  /** The valley's axis in MAP terms (`ns` runs along the rows). The layout tool reads it; the renderer places
   *  only what `pieces` lists. */
  readonly valley: 'ns' | 'ew';
  /** Crest height above the valley floor, in elevation levels (the layout tool's input). */
  readonly crest: number;
  /** Noise seed for the floor's mottle and colour. */
  readonly seed: number;
  /** The kit GLB's id (`wadi_halam_kit`): `art/meshes/backdrop/<kit>.glb`. */
  readonly kit: string;
  /** GH-3308: tiles past the map's edge over which the fog's edge value runs into the backdrop's own; absent, the one-tile step. */
  readonly fog_edge?: number;
  /** The explicit piece list, written by `pnpm backdrop:layout` and then hand-edited. */
  readonly pieces: readonly BackdropPiece[];
  /** GH-3272: bring the outside grass to the map's own at the rim. Absent (Wadi Halam IV) draws the kit's own green to the edge. */
  readonly edge?: BackdropEdge;
}

/** GH-3272: the grass beyond the rim meets the map in the palette key `tone`, and is the kit's own again `tiles` out. Only green ground
 *  is tinted (`backdropEdgeOps`): rock, earth, roofs and the olives keep their colour. */
export interface BackdropEdge {
  readonly tone: string;
  readonly tiles: number;
}

/** World Y of the map's drawn ground at a point inside `[0,w]x[0,h]`. */
export type RimHeight = (x: number, z: number) => number;

/** How far the backdrop reaches past each edge, in map widths (the skirt's
 *  own extent, `skirt.ts`'s SKIRT_EXTENT 3 => one map out each way). */
const MARGIN_MAPS = 1;
/** Colour texels per tile in the floor bake. 4 => 576x576 on a 48x48 map. */
export const TEXELS_PER_TILE = 4;
/** See rule 1 in the header: 55% of the 0.816 occlusion slope. */
export const NEAR_CAP_SLOPE = 0.45;
/** The hard limit: `sqrt2 * tan30`, the camera's descent per tile along the view axis. */
export const NEAR_HARD_SLOPE = Math.SQRT2 * Math.tan(Math.PI / 6);
/** The fog pass's off-map value while a backdrop is on (0 never seen, 0.5
 *  explored, 1 in sight). 0.5 is a rule, not a taste: scenery is shown as
 *  explored ground -- dimmer than anything in sight, brighter than ground the
 *  player has never seen, so the unexplored play area never reads as a hole
 *  in a brighter frame. */
export const BACKDROP_OFFMAP_SEEN = 0.5;
/** The scene-background fade, as fractions of the margin (render-2: the kit's near slopes reach 40 tiles). */
export const FADE_FROM = 0.5;
export const FADE_TO = 0.8;
/** The share of the olives drawn below `LOD1_BELOW_ZOOM`: each is three pixels across there, and the atlas carries
 *  baked olive dots as well. */
export const OLIVE_SHARE_AT_MIN_ZOOM = 0.5;
/** The floor cells within this many tiles of the map stay in the AO pre-pass (AO_RADIUS_TILES is 0.6). */
export const AO_RING_TILES = 8;
/** The floor sits this far under the rim along the map's own boundary, so the two never z-fight (`skirt.ts`'s
 *  MARK_EPSILON reason). */
const RIM_EPSILON = 0.01;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
type Rgb = [number, number, number];
const mix3 = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const tone = (key: string): Rgb => hexToUnit(paletteHex(key));
/** A brightness-ordered list of palette keys walked by a float index (the kit tools' `Ladder`). */
const ladder = (keys: readonly string[]): ((i: number) => Rgb) => {
  const rgb = keys.map(tone);
  return (idx: number): Rgb => {
    const i = clamp(idx, 0, rgb.length - 1);
    const i0 = Math.min(Math.floor(i), rgb.length - 2);
    return mix3(rgb[i0], rgb[i0 + 1], i - i0);
  };
};

/**
 * The floor's colour, per terrain theme (GH-1402 S1; `TerrainTones.backdropFloor`, chosen in the app next to
 * `TERRAIN_THEMES`, never by map id). Palette keys only. `ground` is a brightness-ordered ladder walked by the mid and
 * fine noise; `patch` is a second ladder mixed over it, up to `patchShare`, where the 34 m noise runs high.
 */
export interface BackdropFloorTones {
  readonly ground: readonly string[];
  readonly patch: readonly string[];
  readonly patchShare: number;
  /** GH-3308: the first `tiles` past the map take `tone`, a palette key, by up to `share` at the very edge, so the ground of the map
   *  and the ground beyond it meet in one colour. The floor and the kit take it, the trees do not. Absent: no such band. */
  readonly join?: BackdropJoin;
}

export interface BackdropJoin {
  readonly tone: string;
  readonly share: number;
  readonly tiles: number;
}

/** The pasture the lead approved on Wadi Halam IV: every theme that names no floor of its own (green, wetland). */
export const PASTURE_FLOOR: BackdropFloorTones = {
  ground: ['grass.2', 'grass.3', 'grass.4', 'scrub.0', 'scrub.1', 'olive.2'],
  patch: ['dust.0', 'dust.1', 'dust.2', 'dust.3', 'dust.4', 'dust.5', 'dust.6'],
  patchShare: 0.35,
};

/**
 * The floor bake: `tw` x `th` sRGB texels, `T` to a tile, from world (`x0`, `z0`). Pure. The ladders are walked over
 * the pasture's own index ranges (0-5 and 0-6) rescaled to each ladder's length, so `PASTURE_FLOOR` bakes the bytes it
 * always did (`backdrop-floor.test.ts` pins them).
 */
export function bakeFloor(tones: BackdropFloorTones, seed: number, x0: number, z0: number, tw: number, th: number, T: number): Uint8Array {
  if (tones.ground.length < 2 || tones.patch.length < 2) throw new Error('backdrop: a floor ladder needs at least two palette keys');
  const data = new Uint8Array(tw * th * 4);
  const ground = ladder(tones.ground);
  const patch = ladder(tones.patch);
  const gScale = (tones.ground.length - 1) / 5;
  const pScale = (tones.patch.length - 1) / 6;
  // Periods in metres in the kit tools (3 m a tile): 34 m, 8 m, 1.6 m.
  for (let ty = 0; ty < th; ty++) {
    const wz = z0 + (ty + 0.5) / T;
    for (let tx = 0; tx < tw; tx++) {
      const wx = x0 + (tx + 0.5) / T;
      const nBig = fbm2(wx, wz, 34 / 3, 3, seed + 81);
      const nMid = fbm2(wx, wz, 8 / 3, 3, seed + 82);
      const nFine = valueNoise2(wx, wz, 3 / 1.6, seed + 83);
      let col = ground(clamp(1.3 + 1.1 * nMid + 0.5 * nFine, 0, 5) * gScale);
      col = mix3(col, patch(clamp(1.4 + 1.2 * nMid, 0, 6) * pScale), tones.patchShare * smooth(0, 0.6, nBig));
      const o = (ty * tw + tx) * 4;
      data[o] = clamp(Math.round(col[0] * 255), 0, 255);
      data[o + 1] = clamp(Math.round(col[1] * 255), 0, 255);
      data[o + 2] = clamp(Math.round(col[2] * 255), 0, 255);
      data[o + 3] = 255;
    }
  }
  return data;
}

/**
 * The floor's height. Pure: the same spec, rim and map size always give the
 * same surface. The rim blended to its own mean over 10 tiles, plus an
 * 18-tile swell fading in over 6 -- the render-2 mock's floor, which is the
 * one the lead approved.
 */
export function floorHeight(spec: Pick<BackdropSpec, 'seed'>, rim: RimHeight, w: number, h: number): (x: number, z: number) => number {
  const seed = spec.seed | 0;
  // The rim's mean along the four edges: where the floor settles a few tiles
  // out, so a building pad or a one-tile spike on the edge does not run on
  // across the whole backdrop.
  let rimSum = 0;
  let rimN = 0;
  for (let i = 0; i <= w; i++) {
    rimSum += rim(i, 0) + rim(i, h);
    rimN += 2;
  }
  for (let j = 0; j <= h; j++) {
    rimSum += rim(0, j) + rim(w, j);
    rimN += 2;
  }
  const rimMean = rimSum / rimN;
  return (x: number, z: number): number => {
    const out = Math.hypot(Math.max(-x, x - w, 0), Math.max(-z, z - h, 0));
    const base = rim(clamp(x, 0, w), clamp(z, 0, h));
    return base + (rimMean - base) * smooth(0, 10, out) + 0.3 * fbm2(x, z, 18, 2, seed + 6) * smooth(0, 6, out);
  };
}

/** The tint is full for this many tiles past the rim, then falls away to `BackdropEdge.tiles`. */
export const EDGE_HOLD_TILES = 2;

/**
 * GH-3272: the edge tint's gain, per linear channel: the palette tone over the MEAN of the floor the bake drew, so the floor's mottle
 * is kept and its average is the tone. Every 16th texel is read (20,736 on a 48 map): a mean, not a pin.
 */
export function edgeGain(tone: string, floorTexels: Uint8Array): Rgb {
  const want = hexToLinear(paletteHex(tone));
  const sum: Rgb = [0, 0, 0];
  let n = 0;
  for (let o = 0; o + 3 < floorTexels.length; o += 64) {
    for (let k = 0; k < 3; k++) {
      const c = floorTexels[o + k] / 255;
      sum[k] += c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }
    n++;
  }
  if (n === 0) throw new Error('backdrop: no floor texels to read the edge gain from');
  return [(want[0] * n) / sum[0], (want[1] * n) / sum[1], (want[2] * n) / sum[2]];
}

/** The highest a point may stand at `(x, z)` (rule 1), or Infinity. */
export function nearCap(rim: RimHeight, w: number, h: number, x: number, z: number): number {
  const t0 = Math.max(x - w, z - h);
  if (t0 <= 0) return Infinity;
  const ex = x - t0;
  const ez = z - t0;
  if (Math.min(ex, ez) < -6) return Infinity;
  return rim(clamp(ex, 0, w), clamp(ez, 0, h)) + NEAR_CAP_SLOPE * t0;
}

/** A kit once the renderer has read it: the source geometry, its atlas and the olive. */
export interface LoadedBackdropKit {
  readonly source: KitSource;
  /** The one atlas, `SRGBColorSpace`, shared by the kit mesh and the olives. */
  readonly map: THREE.Texture;
  /** The olive piece's geometry, in tiles, base at the origin; null when the kit has none. */
  readonly olive: THREE.BufferGeometry | null;
  /** GH-1402: each prop piece's geometry, in tiles, base at the origin (`backdrop-load.ts` asserts it); absent or empty for a kit
   *  without props (K1). */
  readonly props?: ReadonlyMap<string, THREE.BufferGeometry>;
}

export interface Backdrop {
  readonly group: THREE.Group;
  /** Swap the kit between its full meshes and their LOD1 twins, and thin the olives, for this camera zoom (per
   *  frame, cheap). */
  setZoom(zoom: number): void;
  readonly stats: {
    /** Floor + kit (houses included) + olives, with the kit at full detail. */
    readonly triangles: number;
    /** The same with the kit at LOD1: what is drawn below `LOD1_BELOW_ZOOM`. */
    readonly trianglesLod1: number;
    readonly pieces: number;
    readonly olives: number;
    /** GH-1402: prop instances, every type together. */
    readonly props: number;
    readonly houses: number;
    readonly bakeMs: number;
    readonly assembleMs: number;
    readonly texels: number;
  };
}

/** The floor's lattice margin, in tiles. */
export function floorMargin(w: number, h: number): number {
  return Math.round(Math.max(w, h) * MARGIN_MAPS);
}

/** The floor as a lattice: heights at integer `(x0 + i, z0 + j)`, the drawn mesh's own vertices. */
export interface FloorGrid {
  readonly heights: Float32Array;
  readonly x0: number;
  readonly z0: number;
  readonly nx: number;
  readonly nz: number;
  /** The margin in tiles. */
  readonly M: number;
}

/** The floor's lattice heights for a `w` x `h` map (the rim a hair under on the map's own boundary). */
export function floorGrid(spec: Pick<BackdropSpec, 'seed'>, rim: RimHeight, w: number, h: number): FloorGrid {
  const M = floorMargin(w, h);
  const x0 = -M;
  const z0 = -M;
  const nx = w + 2 * M + 1;
  const nz = h + 2 * M + 1;
  const field = floorHeight(spec, rim, w, h);
  const heights = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i;
      const z = z0 + j;
      const onRim = x >= 0 && x <= w && z >= 0 && z <= h;
      heights[j * nx + i] = field(x, z) - (onRim ? RIM_EPSILON : 0);
    }
  }
  return { heights, x0, z0, nx, nz, M };
}

/** Place the kit's pieces on the floor under `spec`: exactly what `buildBackdrop` draws, without the three objects. */
export function placeKit(spec: BackdropSpec, source: KitSource, rim: RimHeight, w: number, h: number): { grid: FloorGrid; placed: PlacedKit } {
  const grid = floorGrid(spec, rim, w, h);
  // Full height out to FADE_FROM of the margin, none where the fade completes (FADE_TO): see `TAPERED_PIECES`.
  const taper: Taper = (x, z, nearOnly) =>
    1 - smooth(grid.M * FADE_FROM, grid.M * FADE_TO, nearOnly ? Math.hypot(Math.max(x - w, 0), Math.max(z - h, 0)) : Math.hypot(Math.max(-x, x - w, 0), Math.max(-z, z - h, 0)));
  // GH-3272: with an `edge`, a near slope's light eases in from the map's own (level) at the rim, so the seam is not also a step in shade.
  const e = spec.edge;
  const level: LightLevel | undefined = e ? (x, z) => 1 - smooth(0, e.tiles / 2, Math.hypot(Math.max(-x, x - w, 0), Math.max(-z, z - h, 0))) : undefined;
  const placed = assembleKit(spec, source, floorSurface(grid.heights, grid.x0, grid.z0, grid.nx, grid.nz), (x, z) => nearCap(rim, w, h, x, z), taper, level);
  return { grid, placed };
}

/**
 * Build the backdrop for a `w` x `h` map. `rim` samples the map's drawn
 * ground; call again (and dispose the old one) if the elevation changes. The
 * kit is shared and owned by the caller: `disposeBackdrop` releases only what
 * this call made.
 */
export function buildBackdrop(
  spec: BackdropSpec,
  kit: LoadedBackdropKit,
  rim: RimHeight,
  w: number,
  h: number,
  background: string,
  floor?: BackdropFloorTones
): Backdrop {
  const t0 = performance.now();
  // The floor's lattice and the kit placed on it, in one call the tests also make: what they check is what is drawn.
  const { grid, placed } = placeKit(spec, kit.source, rim, w, h);
  const assembleMs = performance.now() - t0;
  // GH-1402: every prop the layout plants must be one the loaded kit carries, checked BEFORE anything is built, so the throw leaves
  // no geometry or material behind for nobody to dispose.
  for (const [name, list] of placed.props) {
    if (list.length > 0 && kit.props?.get(name) === undefined) throw new Error(`backdrop: the layout plants prop "${name}", which the loaded kit does not carry`);
  }
  const { heights, x0, z0, nx, nz, M } = grid;

  // --- the floor mesh: the grid minus the map's own footprint ---------------
  const positions = new Float32Array(nx * nz * 3);
  const normals = new Float32Array(nx * nz * 3);
  const uvs = new Float32Array(nx * nz * 2);
  const at = (i: number, j: number): number => heights[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)];
  const n = new THREE.Vector3();
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      positions[k * 3] = x0 + i;
      positions[k * 3 + 1] = heights[k];
      positions[k * 3 + 2] = z0 + j;
      n.set(-(at(i + 1, j) - at(i - 1, j)), 2, -(at(i, j + 1) - at(i, j - 1))).normalize();
      normals[k * 3] = n.x;
      normals[k * 3 + 1] = n.y;
      normals[k * 3 + 2] = n.z;
      uvs[k * 2] = i / (nx - 1);
      uvs[k * 2 + 1] = j / (nz - 1);
    }
  }
  // Two index lists over the one set of vertices: the ring of cells within AO_RING_TILES of the map (drawn in the AO
  // pre-pass, as the skirt it replaces always was, so the lozenge's rim AO is today's) and the rest (not: AO there
  // cannot reach the map, and a second pass over those cells is triangles for nothing).
  const index: number[] = [];
  const farIndex: number[] = [];
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const cx = x0 + i;
      const cz = z0 + j;
      if (cx >= 0 && cx < w && cz >= 0 && cz < h) continue; // the map's own tile
      const cellOut = Math.hypot(Math.max(0, -(cx + 1), cx - w), Math.max(0, -(cz + 1), cz - h));
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      // Front faces up (+Y), the winding `skirt.ts` documents. `floorSurface` triangulates the same way.
      const into = cellOut <= AO_RING_TILES ? index : farIndex;
      into.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
  const farGeometry = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) farGeometry.setAttribute(name, geometry.getAttribute(name));
  farGeometry.setIndex(new THREE.BufferAttribute(new Uint32Array(farIndex), 1));

  // --- the floor's colour bake ---------------------------------------------
  const T = TEXELS_PER_TILE;
  const tw = (nx - 1) * T;
  const th = (nz - 1) * T;
  const data = bakeFloor(floor ?? PASTURE_FLOOR, spec.seed | 0, x0, z0, tw, th, T);
  const floorMap = new THREE.DataTexture(data, tw, th, THREE.RGBAFormat, THREE.UnsignedByteType);
  floorMap.colorSpace = THREE.SRGBColorSpace;
  floorMap.wrapS = THREE.ClampToEdgeWrapping;
  floorMap.wrapT = THREE.ClampToEdgeWrapping;
  floorMap.magFilter = THREE.LinearFilter;
  floorMap.minFilter = THREE.LinearMipmapLinearFilter;
  floorMap.generateMipmaps = true;
  floorMap.anisotropy = 4;
  floorMap.needsUpdate = true;
  // DataTexture rows run bottom-up in GL; the uv above already maps j -> v.
  floorMap.flipY = false;
  const bakeMs = performance.now() - t0 - assembleMs;

  const edge: EdgeTint | undefined = spec.edge ? { gain: edgeGain(spec.edge.tone, data), tiles: spec.edge.tiles } : undefined;
  const floorMat = new THREE.MeshStandardMaterial({ map: floorMap, roughness: 1, metalness: 0 });
  fadeToBackground(floorMat, w, h, M, background, floor, true, edge);
  const ground = new THREE.Mesh(geometry, floorMat);
  ground.name = 'backdrop-ground';
  ground.renderOrder = WORLD_RENDER_ORDER;
  ground.castShadow = false;
  ground.receiveShadow = false;
  ground.frustumCulled = false;
  const farGround = new THREE.Mesh(farGeometry, floorMat);
  farGround.name = 'backdrop-ground-far';
  farGround.renderOrder = WORLD_RENDER_ORDER;
  farGround.castShadow = false;
  farGround.receiveShadow = false;
  farGround.frustumCulled = false;
  farGround.userData.rlAoExempt = true;
  const group = new THREE.Group();
  group.name = 'backdrop';
  group.add(ground);
  group.add(farGround);

  // --- the kit: placed on the floor, merged into one mesh ----------------------
  const kitGeo = new THREE.BufferGeometry();
  kitGeo.setAttribute('position', new THREE.BufferAttribute(placed.positions, 3));
  kitGeo.setAttribute('normal', new THREE.BufferAttribute(placed.normals, 3));
  kitGeo.setAttribute('uv', new THREE.BufferAttribute(placed.uvs, 2));
  kitGeo.setIndex(new THREE.BufferAttribute(placed.indices, 1));
  // One material per mesh, one atlas between them (the olive instances draw through the second).
  const kitMat = new THREE.MeshStandardMaterial({ map: kit.map, roughness: 1, metalness: 0, envMapIntensity: 0 });
  fadeToBackground(kitMat, w, h, M, background, floor, true, edge);
  const kitMesh = new THREE.Mesh(kitGeo, kitMat);
  kitMesh.name = 'backdrop-kit';
  kitMesh.renderOrder = WORLD_RENDER_ORDER;
  kitMesh.castShadow = false;
  kitMesh.receiveShadow = false;
  kitMesh.frustumCulled = false;
  kitMesh.userData.rlAoExempt = true;
  group.add(kitMesh);
  // The LOD1 twin: same material, the reduced meshes, drawn instead of the full ones below LOD1_BELOW_ZOOM.
  const lodGeo = new THREE.BufferGeometry();
  lodGeo.setAttribute('position', new THREE.BufferAttribute(placed.lod1.positions, 3));
  lodGeo.setAttribute('normal', new THREE.BufferAttribute(placed.lod1.normals, 3));
  lodGeo.setAttribute('uv', new THREE.BufferAttribute(placed.lod1.uvs, 2));
  lodGeo.setIndex(new THREE.BufferAttribute(placed.lod1.indices, 1));
  const kitLod1 = new THREE.Mesh(lodGeo, kitMat);
  kitLod1.name = 'backdrop-kit-lod1';
  kitLod1.renderOrder = WORLD_RENDER_ORDER;
  kitLod1.castShadow = false;
  kitLod1.receiveShadow = false;
  kitLod1.frustumCulled = false;
  kitLod1.userData.rlAoExempt = true;
  kitLod1.visible = false;
  group.add(kitLod1);

  let triangles = (index.length + farIndex.length) / 3 + placed.triangles;
  let oliveInst: THREE.InstancedMesh | null = null;
  if (placed.olives.length > 0 && kit.olive !== null) {
    const oliveMat = new THREE.MeshStandardMaterial({ map: kit.map, roughness: 1, metalness: 0, envMapIntensity: 0 });
    fadeToBackground(oliveMat, w, h, M, background, floor, false);
    const inst = new THREE.InstancedMesh(kit.olive, oliveMat, placed.olives.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const sc = new THREE.Vector3();
    for (let k = 0; k < placed.olives.length; k++) {
      const o = placed.olives[k];
      q.setFromAxisAngle(up, o.yaw);
      m.compose(pos.set(o.x, o.y, o.z), q, sc.set(o.scale, o.scaleY, o.scale));
      inst.setMatrixAt(k, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.name = 'backdrop-olives';
    inst.renderOrder = WORLD_RENDER_ORDER;
    inst.castShadow = false;
    inst.receiveShadow = false;
    inst.frustumCulled = false;
    inst.userData.rlAoExempt = true;
    group.add(inst);
    oliveInst = inst;
    triangles += placed.olives.length * (kit.olive.index ? kit.olive.index.count / 3 : 0);
  }

  // GH-1402: the props, ONE instanced draw per planted prop type, lit and faded like the olives (the one backdrop hook) and drawn
  // at every zoom: a K2 eucalyptus is 18 m, not a three-pixel olive. Their geometry is the kit's, like the olive's.
  let propCount = 0;
  for (const [name, list] of placed.props) {
    if (list.length === 0) continue;
    const geo = kit.props?.get(name) as THREE.BufferGeometry; // checked above, before anything was built
    const propMat = new THREE.MeshStandardMaterial({ map: kit.map, roughness: 1, metalness: 0, envMapIntensity: 0 });
    fadeToBackground(propMat, w, h, M, background, floor, false);
    const inst = new THREE.InstancedMesh(geo, propMat, list.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const sc = new THREE.Vector3();
    for (let k = 0; k < list.length; k++) {
      const o = list[k];
      q.setFromAxisAngle(up, o.yaw);
      m.compose(pos.set(o.x, o.y, o.z), q, sc.set(o.scale, o.scaleY, o.scale));
      inst.setMatrixAt(k, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.name = `backdrop-prop-${name}`;
    inst.renderOrder = WORLD_RENDER_ORDER;
    inst.castShadow = false;
    inst.receiveShadow = false;
    inst.frustumCulled = false;
    inst.userData.rlAoExempt = true;
    group.add(inst);
    propCount += list.length;
    triangles += list.length * (geo.index ? geo.index.count / 3 : geo.getAttribute('position').count / 3);
  }

  const extra = triangles - placed.triangles; // floor + olives
  const oliveTris = kit.olive?.index ? kit.olive.index.count / 3 : 0;
  return {
    group,
    setZoom(zoom: number): void {
      const low = zoom < LOD1_BELOW_ZOOM;
      kitMesh.visible = !low;
      kitLod1.visible = low;
      // The list is in a fixed hash order, so the first half is an even half of the trees.
      if (oliveInst) oliveInst.count = low ? Math.ceil(placed.olives.length * OLIVE_SHARE_AT_MIN_ZOOM) : placed.olives.length;
    },
    stats: {
      triangles,
      trianglesLod1: extra - (placed.olives.length - Math.ceil(placed.olives.length * OLIVE_SHARE_AT_MIN_ZOOM)) * oliveTris + placed.lod1.triangles,
      pieces: placed.pieces,
      olives: placed.olives.length,
      props: propCount,
      houses: placed.houses.length,
      bakeMs,
      assembleMs,
      texels: tw * th,
    },
  };
}

/** The `userData` key a backdrop fade material carries its three uniforms under (`BackdropFadeRecord`), for the node twin. */
export const BACKDROP_FADE_KEY = 'rlBackdropFade';

/** The fade's uniforms, `uBdBg` (linear background), `uBdSize` (map w, h in tiles) and `uBdFade` (the smoothstep edges, tiles past the map). */
export interface BackdropFadeRecord {
  readonly bg: { readonly value: THREE.Vector3 };
  readonly size: { readonly value: THREE.Vector2 };
  readonly fade: { readonly value: THREE.Vector2 };
  /** GH-3272: the edge tint, on the floor and the kit of a map whose block has an `edge`; absent everywhere else. `uBdEdgeGain` (linear)
   *  and `uBdEdge` (hold, end: tiles past the map). */
  readonly edge?: { readonly gain: { readonly value: THREE.Vector3 }; readonly span: { readonly value: THREE.Vector2 } };
  /** GH-3308: the join band, `uBdJoin` (the linear tone, and its share at the edge in w) and `uBdJoinTiles` (its width). Only on a
   *  material that carries one. */
  readonly join?: { readonly value: THREE.Vector4 };
  readonly joinTiles?: { readonly value: number };
}

/** The edge tint as `fadeToBackground` takes it. */
interface EdgeTint {
  readonly gain: readonly [number, number, number];
  readonly tiles: number;
}

/** What `backdropJoinOps` reads: the fragment's world x and z, the map's size, the band, and the UNLIT albedo. */
export interface BackdropJoinInputs<T> {
  readonly x: T;
  readonly z: T;
  readonly sizeX: T;
  readonly sizeZ: T;
  readonly tiles: T;
  readonly share: T;
  readonly albedo: readonly [T, T, T];
  readonly tone: readonly [T, T, T];
}

/** The linear brightness at which the band keeps its tone as it is; a darker or a lighter texel moves it a quarter as much. */
const JOIN_MID_LUMA = 0.12;

/**
 * GH-3308: the join band, on the ALBEDO, before lighting: `w = share * (1 - smoothstep(0, tiles, length(out)))` toward the tone,
 * which keeps a quarter of the texel's own light and shade (`clamp(0.75 + 0.25 * luma / JOIN_MID_LUMA, 0.6, 1.25)`) so the band is
 * ground and not paint. Written once, for the node twin; `JOIN_GLSL` keeps its own text, like the fade's.
 */
export function backdropJoinOps<T>(o: Ops<T>, p: BackdropJoinInputs<T>): readonly [T, T, T] {
  const zero = o.lit(0);
  const beyond = (v: T, size: T): T => o.max(zero, o.max(o.sub(zero, v), o.sub(v, size)));
  const luma = o.add(o.add(o.mul(p.albedo[0], o.lit(0.2126)), o.mul(p.albedo[1], o.lit(0.7152))), o.mul(p.albedo[2], o.lit(0.0722)));
  const shade = o.clamp(o.add(o.lit(0.75), o.mul(luma, o.lit(0.25 / JOIN_MID_LUMA))), 0.6, 1.25);
  const w = o.mul(p.share, o.sub(o.lit(1), o.smoothstep(zero, p.tiles, o.length2(beyond(p.x, p.sizeX), beyond(p.z, p.sizeZ)))));
  const one = (k: 0 | 1 | 2): T => o.mix(p.albedo[k], o.mul(p.tone[k], shade), w);
  return [one(0), one(1), one(2)];
}

/**
 * GH-3308: three works out a matte surface's faint shine for every light in the scene, and the flash pool (`flash-light.ts`) keeps
 * eight that are dark until something goes off. The hills fill the screen, so that was the whole of what they cost. A light with no
 * colour adds exactly zero: leave it out before the work instead of after. Same picture, no uniform, so the node twin needs none.
 */
const LIT_ONLY_GLSL = `
#undef RE_Direct
void RE_Direct_LitOnly( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  if ( max( directLight.color.r, max( directLight.color.g, directLight.color.b ) ) > 0.0 ) RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
}
#define RE_Direct RE_Direct_LitOnly
`;

const JOIN_GLSL = `
  {
    vec2 bdPast = max(vec2(0.0), max(-vBdXZ, vBdXZ - uBdSize));
    float bdShade = clamp(0.75 + ${(0.25 / JOIN_MID_LUMA).toFixed(6)} * dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.6, 1.25);
    diffuseColor.rgb = mix(diffuseColor.rgb, uBdJoin.rgb * bdShade, uBdJoin.a * (1.0 - smoothstep(0.0, uBdJoinTiles, length(bdPast))));
  }`;

/** What `backdropFadeOps` reads: the fragment's world x and z, the three uniforms, and the LIT colour. */
export interface BackdropFadeInputs<T> {
  readonly x: T;
  readonly z: T;
  readonly sizeX: T;
  readonly sizeZ: T;
  readonly fadeFrom: T;
  readonly fadeTo: T;
  readonly lit: readonly [T, T, T];
  readonly bg: readonly [T, T, T];
}

/**
 * The fade's fragment lines, written ONCE against `Ops<T>` (GH-943 P3 T10; the GLSL in `fadeToBackground` keeps its own text):
 * `out = max(0, max(-xz, xz - size))` per axis, `f = smoothstep(fadeFrom, fadeTo, length(out))`, and the LIT colour mixed toward
 * the linear background by `f`. The node twin (`backdrop.node.ts`) is handed this as a value and runs it over the lit output.
 */
export function backdropFadeOps<T>(o: Ops<T>, p: BackdropFadeInputs<T>): { readonly f: T; readonly rgb: readonly [T, T, T] } {
  const zero = o.lit(0);
  const beyond = (v: T, size: T): T => o.max(zero, o.max(o.sub(zero, v), o.sub(v, size)));
  const f = o.smoothstep(p.fadeFrom, p.fadeTo, o.length2(beyond(p.x, p.sizeX), beyond(p.z, p.sizeZ)));
  return { f, rgb: [o.mix(p.lit[0], p.bg[0], f), o.mix(p.lit[1], p.bg[1], f), o.mix(p.lit[2], p.bg[2], f)] };
}

/** What `backdropEdgeOps` reads: the fragment's place, the tint's uniforms and the LIT colour. */
export interface BackdropEdgeInputs<T> {
  readonly x: T;
  readonly z: T;
  readonly sizeX: T;
  readonly sizeZ: T;
  readonly hold: T;
  readonly end: T;
  readonly gain: readonly [T, T, T];
  readonly lit: readonly [T, T, T];
}

/** How far green must lead the other channels, as a share of itself, before the tint is full: grass leads by 0.24 and more, limestone,
 *  dust, earth and roof tiles by none (red leads). */
export const EDGE_GREEN_FULL = 0.2;

/**
 * GH-3272: the edge tint, before the fade, written ONCE against `Ops<T>` like it (the GLSL under `BD_EDGE` keeps its own text). A gain on
 * the LIT colour is a gain on the albedo here: these materials are matt (roughness 1, metalness 0, no environment).
 */
export function backdropEdgeOps<T>(o: Ops<T>, p: BackdropEdgeInputs<T>): readonly [T, T, T] {
  const zero = o.lit(0);
  const beyond = (v: T, size: T): T => o.max(zero, o.max(o.sub(zero, v), o.sub(v, size)));
  const near = o.sub(o.lit(1), o.smoothstep(p.hold, p.end, o.length2(beyond(p.x, p.sizeX), beyond(p.z, p.sizeZ))));
  const [r, g, b] = p.lit;
  const green = o.smoothstep(zero, o.lit(EDGE_GREEN_FULL), o.div(o.sub(g, o.max(r, b)), o.max(g, o.lit(1e-4))));
  const t = o.mul(near, green);
  const tint = (c: T, k: T): T => o.mul(c, o.mix(o.lit(1), k, t));
  return [tint(r, p.gain[0]), tint(g, p.gain[1]), tint(b, p.gain[2])];
}

/**
 * The mesh ends `M` tiles out and the camera, at minimum zoom, sees past that
 * on the near sides (the ramp lifts its own far edge up the screen), so an
 * unfaded edge is a hard line against the clear colour. Fade the lit colour
 * to the scene background over `FADE_FROM`-`FADE_TO` of the margin, in the
 * fragment shader and in linear light (the colour pass is HalfFloat,
 * tone-mapped later), so the edge is exactly the background and never a step.
 */
function fadeToBackground(mat: THREE.MeshStandardMaterial, w: number, h: number, M: number, background: string, floor?: BackdropFloorTones, banded = true, edge?: EdgeTint): void {
  const hills = floor?.join !== undefined;
  const join = banded ? floor?.join : undefined;
  const bg = hexToLinear(background);
  // GH-943 P3 (T10): the three uniforms as a RECORD on the material, made up front (they used to be made inside the compile hook), so the
  // node twin reads the same objects the shader below binds. Vectors by reference; nothing writes them after this.
  const record: BackdropFadeRecord = {
    bg: { value: new THREE.Vector3(bg[0], bg[1], bg[2]) },
    size: { value: new THREE.Vector2(w, h) },
    fade: { value: new THREE.Vector2(M * FADE_FROM, M * FADE_TO) },
    ...(edge ? { edge: { gain: { value: new THREE.Vector3(...edge.gain) }, span: { value: new THREE.Vector2(EDGE_HOLD_TILES, edge.tiles) } } } : {}),
    ...(join === undefined ? {} : { join: { value: new THREE.Vector4(...hexToLinear(paletteHex(join.tone)), join.share) }, joinTiles: { value: join.tiles } }),
  };
  // GH-3272: a define, not another hook key, so the edge program is its own and a map without an edge compiles the text it always did.
  if (edge) mat.defines = { ...(mat.defines ?? {}), BD_EDGE: '' };
  mat.userData[BACKDROP_FADE_KEY] = record;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBdBg = record.bg;
    shader.uniforms.uBdSize = record.size;
    shader.uniforms.uBdFade = record.fade;
    if (record.edge) {
      shader.uniforms.uBdEdgeGain = record.edge.gain;
      shader.uniforms.uBdEdge = record.edge.span;
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBdXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\n  vBdXZ = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xz;\n#else\n  vBdXZ = (modelMatrix * vec4(position, 1.0)).xz;\n#endif');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBdXZ;\nuniform vec3 uBdBg;\nuniform vec2 uBdSize;\nuniform vec2 uBdFade;\n#ifdef BD_EDGE\nuniform vec3 uBdEdgeGain;\nuniform vec2 uBdEdge;\n#endif')
      .replace(
        '#include <dithering_fragment>',
        '#include <dithering_fragment>\n  {\n    vec2 bdOut = max(vec2(0.0), max(-vBdXZ, vBdXZ - uBdSize));\n#ifdef BD_EDGE\n    float bdGreen = smoothstep(0.0, 0.2, (gl_FragColor.g - max(gl_FragColor.r, gl_FragColor.b)) / max(gl_FragColor.g, 1e-4));\n    gl_FragColor.rgb *= mix(vec3(1.0), uBdEdgeGain, bdGreen * (1.0 - smoothstep(uBdEdge.x, uBdEdge.y, length(bdOut))));\n#endif\n    float bdF = smoothstep(uBdFade.x, uBdFade.y, length(bdOut));\n    gl_FragColor.rgb = mix(gl_FragColor.rgb, uBdBg, bdF);\n  }'
      );
    if (hills) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>' + LIT_ONLY_GLSL);
    if (record.join === undefined || record.joinTiles === undefined) return;
    shader.uniforms.uBdJoin = record.join;
    shader.uniforms.uBdJoinTiles = record.joinTiles;
    shader.fragmentShader = shader.fragmentShader
      .replace('uniform vec2 uBdFade;', 'uniform vec2 uBdFade;\nuniform vec4 uBdJoin;\nuniform float uBdJoinTiles;')
      .replace('#include <map_fragment>', '#include <map_fragment>' + JOIN_GLSL);
  };
  // GH-3308: the define is what tells the two sources apart under the one hook key below (three keys a program by its defines too),
  // so a material with no band compiles exactly the text it always did.
  if (join !== undefined) mat.defines = { ...mat.defines, RL_BD_JOIN: '' };
  // The dark lights are skipped on every material of a map with a band (the limestone hills), its trees included, and on no other.
  if (hills) mat.defines = { ...mat.defines, RL_BD_LIT_ONLY: '' };
  // GH-943 P3 (T1): a constant key, so the census and the twin table name the hook (`rl-backdrop-fade`, the `backdrop` slot) rather
  // than the mesh. All five materials share the one hook source, so three already keyed them as one program: no program moves.
  mat.customProgramCacheKey = () => BACKDROP_HOOK_KEY;
}

/** Releases what `buildBackdrop` made: the floor and kit geometry, the floor's
 *  texture and every material. The kit's own atlas and olive geometry belong to
 *  the loader (`disposeBackdropKit`) and survive a rebuild. */
export function disposeBackdrop(b: Backdrop): void {
  b.group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) {
      // The olive geometry is the kit's.
      o.dispose();
    } else if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
    }
    if (o instanceof THREE.Mesh) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        // GH-943 P3 (T10): on a node boot `o.material` is the NodeMaterial TWIN, which is not a `MeshStandardMaterial`, so the floor
        // texture is read off the LEGACY material the twin stands for (`legacyOf` is the identity on a legacy boot).
        const legacy = legacyOf(m, o);
        if (legacy instanceof THREE.MeshStandardMaterial && o.name === 'backdrop-ground') legacy.map?.dispose();
        if (legacy !== m) legacy.dispose();
        m.dispose();
      }
    }
  });
}

/** Releases a loaded kit's atlas and olive geometry. */
export function disposeBackdropKit(kit: LoadedBackdropKit): void {
  kit.map.dispose();
  kit.olive?.dispose();
  // GH-1402: the props' geometry is the loader's too.
  for (const g of kit.props?.values() ?? []) g.dispose();
}
