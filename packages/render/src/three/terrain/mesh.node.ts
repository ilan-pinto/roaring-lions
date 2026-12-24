/**
 * GH-943 WebGPU P2 (T3): the NODE twin of the ground (`mesh.ts`'s `GroundMaterial`). The dry blend as a TSL `colorNode` on a
 * `MeshStandardNodeMaterial`, built by the node backend's `materials.ground` factory and swapped onto every ground chunk by
 * `ThreeRenderer.adoptNodeMaterials`.
 *
 * What it mirrors, in the order of the legacy material's `GROUND_BLEND_GLSL`:
 *   1. `wallAlbedo` and `groundUv` as attributes, the world xz from `positionWorld`;
 *   2. five UNCONDITIONAL slot taps (`GROUND_SLOTS`: sand, rock, scrub, the grove's orchard floor, knoll), each a ratio to its
 *      image's mean, mixed from 1 by its strength;
 *   3. control A and B at `worldXZ / uMapSize`; `rlTop = step(wallAlbedo, -0.5)`; a wall takes its rock weight;
 *   4. the height bias and the rescale (`ground-maths.ts`'s `heightBiased`, `rescaleWeights`);
 *   5. the road, BRANCH-FREE: the legacy material skips the block where control B's road distance saturates, and every band is
 *      exactly 0 there, so computing it everywhere is pixel-identical. Its grain tap is the explicit-gradient form, with the two
 *      derivatives of the grain uv taken before it (WGSL rejects an implicit-gradient sample in non-uniform control flow, and the
 *      gate in `mesh.node.test.ts` pins the form, not the absence of a branch);
 *   6. the road, shoulder and rut tones mixed into the vertex colour, then `albedo x macro`.
 * Steps 2-6 after the taps are ONE function, `ground-maths.ts`'s `groundBlend`, written against `Ops<T>`: this file samples and
 * wires, and `ground-maths.test.ts` evaluates the composition on numbers (`mesh.node.test.ts` pins the wiring).
 *
 * **Not drawn here, and said so** (`userData.rlUnportedTerms`, the census's `partial` kind): on a wet owner, the wet terms (P4, ruled 7 Nov). A wet owner gets the DRY graph, byte for byte: the graph
 * never reads `owner.wet` or its define; only the list of unported terms does.
 *
 * **A terrain2 owner** (GH-3114; the default ground on arid and green at `high` and `medium`) is drawn whole, as `mesh.ts`'s
 * `terrain2BlendGlsl` draws it: the open image tapped ONCE (the lead, round 3: keep the ripples) with the mottle under it; rock,
 * scrub, grove, knoll and a sixth slot, dry soil, hex-tiled with their height in alpha, each tapped only where its raw weight is
 * above 0; the height-aware weights in place of the luminance bias; the soil's tone. The taps and the skips are here; the maths is
 * `ground-maths.ts`'s `groundBlend` with a `GroundTerrain2`, checked on numbers against the legacy result
 * (`ground-maths.terrain2.test.ts`); `mesh.node.terrain2-eval.test.ts` runs the program three generates from this graph on numbers
 * against the same legacy transcription. A plain owner builds none of it. Steps 2 and 4 above (five unconditional taps, the height
 * bias) and "the eight textures" below describe the PLAIN owner: a terrain2 owner has ten images (the mottle and the soil), its taps
 * and weights are as said here, and with the height-blend stage installed (arid node boots) its rock slot is never skipped.
 *
 * **The uniforms stay a record.** The twin reads the legacy object's `uniforms` table every render (`onRenderUpdate`): numbers and
 * vectors are re-bound from `rec.value` (a slot's mean is REPLACED when its image lands, not mutated), and the eight textures are
 * re-bound too, because `ThreeRenderer` replaces `uniforms[slot].value` when an image lands and the control textures on every
 * rebuild. A texture node has no render update of its own that survives its setup, so each texture rides on the uniform it is read
 * with: a slot's image on that slot's strength, the controls and the macro field on `uMapSize` (every one of them is indexed by it).
 * The legacy object keeps the debug setters (`setRoadsVisible`, `setAlbedoVisible`, `setMacroVisible`), so no toggle code changes.
 *
 * `vertexColors` is FALSE: the graph reads `vertexColor()` itself, and three r186's `setupDiffuseColor` would multiply `colorNode`
 * by the vertex colour a second time. Roughness 1, metalness 0, DoubleSide and no envMap, as the legacy material.
 *
 * ADDON-FREE: `three/webgpu` and `three/tsl` arrive injected, the shared maths as VALUES (`MATERIAL_MATHS.ground`); every import
 * below is a type, except `three` itself and `tslOps` from the node fog twin, which lives in the same node-backend chunk.
 *
 * Presentation only. Nothing here is read by the sim.
 */
import * as THREE from 'three';
import type { GroundMaterial, GroundSlot, slotUniforms } from './mesh';
import type { ROAD_DISTANCE_RANGE_TILES } from './control-map';
import type { GroundStage, GroundTerrain2, controlWeights, groundBlend, heightBiased, macroDecode, macroFactor, rescaleWeights, roadBands } from './ground-maths';
import type { heightOfAlpha, hexHeightBlend, mottledOpen, slotHeight, terrain2RawWeights } from './terrain2';
import type { heightBlendStage } from './height-blend';
import type { antiTileLattice, antiTileOffset, antiTileWeights } from './anti-tile';
import type { HeightBlendRecord } from './height-blend-record';
import type {
  RELIEF_CONTOUR_STRENGTH,
  RELIEF_CONTOUR_WIDTH_PX,
  RELIEF_SLOPE_MAX_TILT_RAD,
  RELIEF_TINT_HIGH,
  RELIEF_TINT_LOW,
  contourFactorOps,
  reliefTiltOps,
  reliefTintRampOps,
} from './relief-read';
import { tslIntOps, tslOps, type N, type Tsl } from '../fog-pass.node';

/** The name every ground twin carries (`NODE_MATERIAL_MARKER`'s prefix, `tools/src/perf/bundle-census.ts`). */
export const NODE_GROUND_MATERIAL_NAME = 'rl-node-material-ground';
/** What the twin does not draw, as the census names it (`UNPORTED_TERMS_KEY`). The relief read landed in T4: only the wet terms remain. */
export const GROUND_WET_TERM = 'rl-ground: wet terms';

/**
 * The ground maths the twin is handed as VALUES (`material-maths.ts`'s `MATERIAL_MATHS.ground`). `mesh.ts`, `control-map.ts` and
 * `ground-maths.ts` are also imported by the legacy material, so the bundler keeps them in the ThreeRenderer chunk, and a value import
 * here would make the node-backend chunk load that chunk statically: the bundle census fails on exactly that.
 */
export interface GroundMaths {
  readonly slots: readonly GroundSlot[];
  readonly slotUniforms: typeof slotUniforms;
  readonly roadDistanceRangeTiles: typeof ROAD_DISTANCE_RANGE_TILES;
  readonly roadBands: typeof roadBands;
  readonly heightBiased: typeof heightBiased;
  readonly rescaleWeights: typeof rescaleWeights;
  readonly macroDecode: typeof macroDecode;
  readonly macroFactor: typeof macroFactor;
  /** T4: the relief read's scalar parts (`relief-read.ts`) and the constants the GLSL is generated from. */
  readonly relief: {
    readonly tilt: typeof reliefTiltOps;
    readonly contour: typeof contourFactorOps;
    readonly tintRamp: typeof reliefTintRampOps;
    readonly maxTiltRad: typeof RELIEF_SLOPE_MAX_TILT_RAD;
    readonly contourStrength: typeof RELIEF_CONTOUR_STRENGTH;
    readonly contourWidthPx: typeof RELIEF_CONTOUR_WIDTH_PX;
    readonly tintLow: typeof RELIEF_TINT_LOW;
    readonly tintHigh: typeof RELIEF_TINT_HIGH;
  };
  /** The whole dry composition after the taps (T3 fix round): the graph's wiring, testable on numbers. */
  readonly groundBlend: typeof groundBlend;
  /**
   * GH-1226 S4: the height blend, as VALUES (`height-blend.ts` and `height-blend-record.ts` are also imported by the legacy chunk): the
   * stage, and the two `userData` keys (the record is read from the owner; the build seals the owner against a later install).
   */
  readonly heightBlend: {
    readonly stage: typeof heightBlendStage;
    readonly recordKey: string;
    readonly builtKey: string;
  };
  /** SPIKE (`&antitile`): the hex-tiled slot taps (`anti-tile.ts`), as VALUES. Read only when the owner is `antiTile` or `terrain2`. */
  readonly antiTile: {
    readonly lattice: typeof antiTileLattice;
    readonly offset: typeof antiTileOffset;
    readonly weights: typeof antiTileWeights;
  };
  /** GH-3114: the terrain2 ground's parts (`terrain2.ts`, and the control weights of `ground-maths.ts`), as VALUES. Read only when the owner is `terrain2`. */
  readonly terrain2: {
    readonly controlWeights: typeof controlWeights;
    readonly rawWeights: typeof terrain2RawWeights;
    readonly heightOfAlpha: typeof heightOfAlpha;
    readonly mottledOpen: typeof mottledOpen;
    readonly hexHeightBlend: typeof hexHeightBlend;
    readonly slotHeight: typeof slotHeight;
  };
}

export interface NodeGroundDeps {
  readonly W: typeof import('three/webgpu');
  readonly TSL: typeof import('three/tsl');
  readonly maths: GroundMaths;
}

/** The node slice this file reads beyond the fog twin's `N`. */
interface GN extends N {
  readonly r: GN;
  readonly a: GN;
  readonly g: GN;
  readonly b: GN;
  readonly xz: GN;
  grad(dx: N, dy: N): GN;
}
interface GroundTsl extends Omit<Tsl, 'texture'> {
  texture(value: unknown, uv: N): GN;
  attribute(name: string, type: string): GN;
  vertexColor(): GN;
  readonly positionWorld: GN;
  dFdx(a: N): GN;
  dFdy(a: N): GN;
  fwidth(a: N): GN;
  normalize(a: N): GN;
  /** The vertex normal in world space (a varying, unflipped) and the face sign (+1 front, -1 back). */
  readonly normalWorldGeometry: GN;
  readonly faceDirection: GN;
  readonly cameraViewMatrix: GN;
  If(cond: N, body: () => void): void;
}

/** The legacy uniform record, as the twin reads it. */
type Rec = Record<string, { value: unknown }>;

/** The twin and the nodes it re-binds every render, by uniform name: the legacy names, plus `uHeightBlend*` from the height-blend record (not legacy uniforms). */
export interface NodeGround {
  readonly material: THREE.Material;
  /** Every number and vector uniform, re-bound each render from the legacy record (or, for `uHeightBlend*`, the height-blend record). */
  readonly numbers: Readonly<Record<string, N>>;
  /** Every texture tap, by uniform name (`uHeightBlendField` is the height-blend record's), re-bound each render (on the uniform it rides with). */
  readonly textures: Readonly<Record<string, readonly N[]>>;
}

/** Rec. 709 luminance, the weights `neutralTint` and the legacy blend use. */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

export function buildNodeGround(deps: NodeGroundDeps, owner: GroundMaterial): NodeGround {
  const { W, maths } = deps;
  const TSL = deps.TSL as unknown as GroundTsl;
  const o = tslOps(deps.TSL as unknown as Tsl);
  const rec = owner.uniforms as unknown as Rec;
  const read = (name: string): { value: unknown } => {
    const r = rec[name];
    if (r === undefined) throw new Error(`node ground: the legacy record has no uniform "${name}"`);
    return r;
  };

  const numbers: Record<string, N> = {};
  const textures: Record<string, N[]> = {};
  const carried = new Map<string, Array<() => void>>();
  /** A number or vector uniform over `rec[name]`, re-bound every render (with the textures it carries). */
  const uni = (name: string): N => {
    const hit = numbers[name];
    if (hit !== undefined) return hit;
    const r = read(name);
    const n = TSL.uniform(r.value);
    numbers[name] = n;
    n.onRenderUpdate(() => {
      n.value = r.value;
      for (const sync of carried.get(name) ?? []) sync();
    });
    return n;
  };
  /**
   * One tap of the texture `rec[name]` at `uv`, re-bound by `carrier`'s render update. Built as `texture(value, uv)`, so the tap
   * applies no `texture.matrix` (the legacy GLSL samples the raw uv); three's own per-backend flip is unchanged.
   */
  const tap = (name: string, carrier: string, uv: N): GN => {
    const r = read(name);
    uni(carrier);
    const t = TSL.texture(r.value, uv) as GN;
    (textures[name] ??= []).push(t);
    const list = carried.get(carrier) ?? [];
    list.push(() => {
      t.value = r.value;
    });
    carried.set(carrier, list);
    return t;
  };

  // The record, bound up front (the graph below only reads these nodes).
  const slots = maths.slots.map((slot) => {
    const u = maths.slotUniforms(slot);
    return { slot, map: u.map, carrier: u.strength, strength: uni(u.strength), mean: uni(u.mean), tiles: uni(u.tiles) };
  });
  const knoll = slots.find((s) => s.slot === 'knoll');
  if (knoll === undefined || slots.length !== 5) throw new Error(`node ground: expected the five slots with a knoll, got ${maths.slots.join(', ')}`);
  const mapSize = uni('uMapSize');
  const roadOn = uni('uRoadOn');
  const grainTiles = uni('uRoadGrainTiles');
  const grainGain = uni('uRoadGrainGain');
  const roadTone = uni('uRoadTone');
  const shoulderTone = uni('uShoulderTone');
  const rutTone = uni('uRutTone');
  const macroAmp = uni('uMacroAmp');
  const macroBright = uni('uMacroBright');
  const macroDark = uni('uMacroDark');
  // T4: the relief read's five uniforms (the debug layers write `uReliefSlopeGain` / `uReliefContour` / `uReliefTint`).
  const slopeGain = uni('uReliefSlopeGain');
  const contourAmp = uni('uReliefContour');
  const tintAmp = uni('uReliefTint');
  const medianY = uni('uReliefMedianY');
  const levelY = uni('uReliefLevelY');
  const relief = maths.relief;

  // GH-1226 S4: the height blend. With NO record on the owner nothing below is created, and the graph is today's, node for node (pin N1).
  // The owner is sealed either way: a record installed after this build would be silently ignored, so `installHeightBlend` throws.
  const record = owner.userData[maths.heightBlend.recordKey] as HeightBlendRecord | undefined;
  Object.defineProperty(owner.userData, maths.heightBlend.builtKey, { value: true, enumerable: false, configurable: true, writable: true });
  /** A record value as a uniform, re-read from the record EVERY render (by reference: a tone is bound, never copied). */
  const recUni = (name: string, read: () => unknown): N => {
    const n = TSL.uniform(read());
    numbers[name] = n;
    n.onRenderUpdate(() => {
      n.value = read();
    });
    return n;
  };
  /** The field tap: `record.field` at `uv`, re-read each render through the carrier `uMapSize` (a texture node's own update does not survive setup). */
  const fieldTap = (rec: HeightBlendRecord, uv: N): GN => {
    const t = TSL.texture(rec.field, uv) as GN;
    (textures.uHeightBlendField ??= []).push(t);
    const list = carried.get('uMapSize') ?? [];
    list.push(() => {
      t.value = rec.field;
    });
    carried.set('uMapSize', list);
    return t;
  };

  /**
   * SPIKE (`&antitile`): one slot's hex-tiled RAW texel (the blend divides by the mean itself, `groundBlend`): three explicit-gradient
   * taps at the lattice vertices' offsets, weighted by `antiTileWeights` on their luminance RATIOS. The legacy `rlAntiTile`, from the
   * same maths.
   */
  const io = tslIntOps(deps.TSL as unknown as Tsl);
  const antiTileTexel = (map: string, carrier: string, groundUv: N, tiles: N, mean: N, slot: number, dx: N, dy: N): N => {
    const at = maths.antiTile;
    const uv = groundUv.div(tiles) as GN;
    const gx = dx.div(tiles);
    const gy = dy.div(tiles);
    const luma = TSL.vec3(LUMA[0], LUMA[1], LUMA[2]);
    const verts = at.lattice(o, uv.x, uv.y);
    const texels = verts.map((v) => {
      const off = at.offset(o, io, v.ix, v.iy, slot);
      return tap(map, carrier, uv.add(TSL.vec2(off.u, off.v))).grad(gx, gy).rgb;
    });
    const lumas = texels.map((t) => TSL.dot(t.div(mean), luma)) as [N, N, N];
    const w = at.weights(o, [verts[0].w, verts[1].w, verts[2].w], lumas);
    return (texels[0] as GN).mul(w[0]).add((texels[1] as GN).mul(w[1])).add((texels[2] as GN).mul(w[2]));
  };

  // GH-3114: a terrain2 owner's own uniforms, bound up front like the rest. A plain owner has none of them and makes none.
  const t2u = owner.terrain2
    ? {
        soil: { map: 'uSoil', carrier: 'uSoilStrength', strength: uni('uSoilStrength'), mean: uni('uSoilMean'), tiles: uni('uSoilTiles') },
        soilTone: uni('uSoilTone'),
        soilBias: uni('uSoilBias'),
        mottle: { map: 'uMottle', carrier: 'uMottleStrength', strength: uni('uMottleStrength'), mean: uni('uMottleMean'), tiles: uni('uMottleTiles') },
        // Which slots' images carry a height, in `GROUND_SLOTS` order then soil. The loader writes the ARRAY's elements in place, so
        // each is its own number, re-read from the array every render.
        hasHeight: [0, 1, 2, 3, 4, 5].map((i) => {
          const r = read('uT2HasHeight');
          const at = (): number => (r.value as number[])[i] ?? 0;
          const n = TSL.uniform(at());
          numbers[`uT2HasHeight[${i}]`] = n;
          n.onRenderUpdate(() => {
            n.value = at();
          });
          return n;
        }),
      }
    : null;

  /**
   * GH-3114: one terrain2 slot's hex-tiled texel with its height: `mesh.ts`'s `rlAntiTile4`, RAW rgb (the blend divides by the mean)
   * and the blended height in alpha. Three explicit-gradient taps; the patch weights are biased by height (`hexHeightBlend`).
   */
  const heightTileTexel = (map: string, carrier: string, groundUv: N, tiles: N, slot: number, dx: N, dy: N): GN => {
    const at = maths.antiTile;
    const t2 = maths.terrain2;
    const uv = groundUv.div(tiles) as GN;
    const gx = dx.div(tiles);
    const gy = dy.div(tiles);
    const verts = at.lattice(o, uv.x, uv.y);
    const texels = verts.map((v) => {
      const off = at.offset(o, io, v.ix, v.iy, slot);
      return tap(map, carrier, uv.add(TSL.vec2(off.u, off.v))).grad(gx, gy);
    }) as [GN, GN, GN];
    const h = texels.map((t) => t2.heightOfAlpha(o, t.a)) as [N, N, N];
    const blend = t2.hexHeightBlend(o, at.weights, [verts[0].w, verts[1].w, verts[2].w], h);
    const rgb = texels[0].rgb.mul(blend.w[0]).add(texels[1].rgb.mul(blend.w[1])).add(texels[2].rgb.mul(blend.w[2]));
    return TSL.vec4(rgb, blend.height) as GN;
  };

  const colour = TSL.Fn(() => {
    // 1. Attributes and the world position. The road grain's derivatives FIRST, as statements (an `assign` is emitted where it is
    //    called; a bare expression is emitted where it is first read), so they run in uniform control flow before any tap or select.
    const worldXZ = TSL.positionWorld.xz;
    const grainUv = TSL.vec2(0, 0).toVar();
    grainUv.assign(worldXZ.div(grainTiles));
    const grainDx = TSL.vec2(0, 0).toVar();
    grainDx.assign(TSL.dFdx(grainUv));
    const grainDy = TSL.vec2(0, 0).toVar();
    grainDy.assign(TSL.dFdy(grainUv));
    // The contour's screen rate, taken here for the same reason (a derivative in uniform control flow, before any select).
    const levels = TSL.positionWorld.y.div(levelY);
    const levelRate = TSL.float(0).toVar();
    levelRate.assign(TSL.fwidth(levels));
    const wall = TSL.attribute('wallAlbedo', 'float');
    const groundUv = TSL.attribute('groundUv', 'vec2');
    // SPIKE (`&antitile`): the ground uv's derivatives, as statements here (uniform control flow, before any select), only on an
    // anti-tiled owner; off, nothing is created and the graph is today's, node for node.
    const anti = owner.antiTile || owner.terrain2 ? { dx: TSL.vec2(0, 0).toVar(), dy: TSL.vec2(0, 0).toVar() } : null;
    if (anti !== null) {
      anti.dx.assign(TSL.dFdx(groundUv));
      anti.dy.assign(TSL.dFdy(groundUv));
    }
    const vertexTone = TSL.vertexColor().rgb;
    const ones = TSL.vec3(1, 1, 1);
    const luma = TSL.vec3(LUMA[0], LUMA[1], LUMA[2]);

    // 2-6. The taps (unconditional; the road grain explicit-gradient), then the composition, written once in `ground-maths.ts`.
    const ctlUv = worldXZ.div(mapSize);
    const ctlA = tap('uControlA', 'uMapSize', ctlUv);
    const ctlB = tap('uControlB', 'uMapSize', ctlUv);
    const vec = { luma: (rgb: N): N => TSL.dot(rgb, luma), one3: ones };
    // GH-3114: the terrain2 taps. The six raw weights FIRST, as statements (the controls and the macro are implicit-gradient taps,
    // so they must be emitted before any `If`); then the open image and its mottle, unconditional; then each hex-tiled slot inside
    // an `If` on its own raw weight. A slot that is not tapped reads a ratio of 1 and height 0, as the legacy skip does, and its
    // weight is 0 and stays 0, so the skip changes no pixel (`mesh.node.terrain2-eval.test.ts` runs the generated program).
    let t2: GroundTerrain2<N> | undefined;
    let t2Texels: N[] | undefined;
    let t2Macro: GN | undefined;
    if (t2u !== null && anti !== null) {
      const m2 = maths.terrain2;
      t2Macro = tap('uMacro', 'uMapSize', ctlUv).r;
      const top = o.step(wall, o.lit(-0.5));
      const five = m2.controlWeights(o, top, wall, [ctlA.r, ctlA.g, ctlA.b, ctlA.a], ctlB.r);
      const raw = m2.rawWeights(o, five, top, maths.macroDecode(o, t2Macro), t2u.soilBias).map((w) => {
        const v = TSL.float(0).toVar();
        v.assign(w);
        return v;
      });
      const [sand, ...tiled] = slots as [(typeof slots)[number], ...Array<(typeof slots)[number]>];
      // The image whole, at its own repeat: one explicit-gradient tap (no hex tiling: the lead, round 3, keep the ripples).
      const whole = (s: { map: string; carrier: string; tiles: N }): GN =>
        tap(s.map, s.carrier, groundUv.div(s.tiles)).grad(anti.dx.div(s.tiles), anti.dy.div(s.tiles));
      const mottle = whole(t2u.mottle);
      const texels: N[] = [m2.mottledOpen(o, ones, whole(sand).rgb, mottle.rgb, t2u.mottle.mean, t2u.mottle.strength)];
      const decoded: N[] = [m2.heightOfAlpha(o, mottle.a)];
      [...tiled, t2u.soil].forEach((s, j) => {
        const i = j + 1;
        // Not tapped: the slot's own mean (a ratio of exactly 1, legacy's (1, 1, 1) after its division) and height 0.
        const texel = TSL.vec4(s.mean, 0).toVar() as GN;
        // Built here, once (three runs an `If` body more than once while it builds), and READ only inside the `If`, which is where
        // its taps are emitted.
        const tiledTexel = heightTileTexel(s.map, s.carrier, groundUv, s.tiles, i, anti.dx, anti.dy);
        // The height-blend stage (node only; legacy has none) MOVES weight into rock on slopes and crests, exactly where the raw rock
        // weight is 0, and reads the rock factor's luminance for its texture edge. So under a stage rock is always tapped. No other
        // slot can gain weight in a stage: open, scrub and knoll only give, grove is untouched, soil rides with open.
        if (i === 1 && record !== undefined) texel.assign(tiledTexel);
        else {
          TSL.If((raw[i] as N).greaterThan(0), () => {
            texel.assign(tiledTexel);
          });
        }
        texels.push(texel.rgb);
        decoded.push(texel.a);
      });
      t2Texels = texels.slice(0, 5);
      t2 = {
        soilTexel: texels[5] as N,
        soilMean: t2u.soil.mean,
        soilStrength: t2u.soil.strength,
        soilTone: t2u.soilTone,
        soilBias: t2u.soilBias,
        heights: decoded.map((d, i) => m2.slotHeight(o, t2u.hasHeight[i] as N, d)),
        raw,
      };
    }
    let stage: GroundStage<N> | undefined;
    if (record !== undefined) {
      const opts = record.options;
      const fx = fieldTap(record, ctlUv);
      stage = maths.heightBlend.stage(
        o,
        vec,
        [fx.r, fx.g, fx.b],
        {
          rockTone: recUni('uHeightBlendRockTone', () => record.rockTone),
          // Joints compiled out (low, arid): the stage never reads these two, so no uniform is made (it would leave the update list unread).
          jointTone: opts.joints ? recUni('uHeightBlendJointTone', () => record.jointTone ?? record.rockTone) : ones,
          hollowTone: recUni('uHeightBlendHollowTone', () => record.hollowTone),
          rockAmp: recUni('uHeightBlendAR', () => record.aR),
          jointAmp: opts.joints ? recUni('uHeightBlendAJ', () => record.aJ ?? 0) : o.lit(0),
          hollowAmp: recUni('uHeightBlendAH', () => record.aH),
          soften: recUni('uHeightBlendKH', () => record.kH),
          amp: recUni('uHeightBlendAmp', () => record.amp),
        },
        opts
      );
    }
    const blend = maths.groundBlend(
      o,
      vec,
      maths.roadDistanceRangeTiles,
      {
        vertexTone,
        wall,
        slotTexels:
          t2Texels ??
          slots.map((s, i) =>
            anti === null ? tap(s.map, s.carrier, groundUv.div(s.tiles)).rgb : antiTileTexel(s.map, s.carrier, groundUv, s.tiles, s.mean, i, anti.dx, anti.dy)
          ),
        controlA: [ctlA.r, ctlA.g, ctlA.b, ctlA.a],
        controlB: [ctlB.r, ctlB.g, ctlB.b, ctlB.a],
        grainTexel: tap(knoll.map, knoll.carrier, grainUv).grad(grainDx, grainDy).rgb,
        macroTexel: t2Macro ?? tap('uMacro', 'uMapSize', ctlUv).r,
      },
      {
        strengths: slots.map((s) => s.strength),
        means: slots.map((s) => s.mean),
        grainMean: knoll.mean,
        roadOn,
        grainGain,
        roadTone,
        shoulderTone,
        rutTone,
        macroAmp,
        macroBright,
        macroDark,
      },
      stage,
      t2
    );

    // 7. The relief read, on tops only (`blend.top`): a contour line at every half level, and a tint by height against the map's median.
    const line = relief.contour(o, levels, levelRate, o.lit(relief.contourStrength).mul(contourAmp), o.lit(relief.contourWidthPx));
    const ramp = relief.tintRamp(o, levels, medianY.div(levelY), tintAmp);
    const low = TSL.vec3(...relief.tintLow);
    const high = TSL.vec3(...relief.tintHigh);
    const end = TSL.select(ramp.t.lessThan(0), low, high);
    const tint = TSL.mix(ones, end, ramp.k);
    const reliefTerm = TSL.mix(ones, tint.mul(line), blend.top);
    return TSL.vec4(blend.colour.mul(reliefTerm), 1);
  })();

  // The slope light: the LIGHTING normal only (view space), the geometry and the shadows keep the real surface. The vertex normal in
  // world space, flipped on a back face as the legacy does, tilted by the shared maths, passed through where it has no horizontal
  // part or points down (a wall, a back-facing sliver).
  const lightNormal = TSL.Fn(() => {
    const n = TSL.normalWorldGeometry.mul(TSL.faceDirection);
    const h = TSL.length(TSL.vec2(n.x, n.z));
    const tilt = relief.tilt(o, h, n.y, slopeGain, o.lit(relief.maxTiltRad));
    const tilted = TSL.vec3(n.x.mul(tilt.s), tilt.c, n.z.mul(tilt.s));
    const world = TSL.select(n.y.greaterThan(0), TSL.select(h.lessThan(1e-6), n, tilted), n);
    return TSL.normalize(TSL.cameraViewMatrix.mul(TSL.vec4(world, 0)).xyz);
  })();

  const mat = new W.MeshStandardNodeMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide });
  mat.vertexColors = false;
  mat.name = NODE_GROUND_MATERIAL_NAME;
  mat.colorNode = colour as never;
  mat.normalNode = lightNormal as never;
  // A terrain2 owner is drawn whole (GH-3114), so only the wet terms are named.
  const unported = owner.wet ? [GROUND_WET_TERM] : [];
  if (unported.length > 0) mat.userData.rlUnportedTerms = unported;
  return { material: mat as unknown as THREE.Material, numbers, textures };
}

/** The `materials.ground` factory body: the twin of `owner`. */
export function createNodeGroundMaterial(deps: NodeGroundDeps, owner: GroundMaterial): THREE.Material {
  return buildNodeGround(deps, owner).material;
}
