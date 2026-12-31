/**
 * Scattered decor as batched geometry.
 *
 * ONE BatchedMesh PER ROLE, not per family. Every family's `rock` parts share
 * one ramp and therefore one material, so a rock cluster, a boulder and a slab
 * all land in the same batch -- which is the whole point: draw-call submission
 * is this project's measured bottleneck, with the GPU otherwise idle. Six
 * families across four roles is four draws, not eighteen.
 */
import * as THREE from 'three';
import { memoizeBatchCulling } from './batch-cull';
import { tileHash } from '../../tile-hash';
import { liftTone, rampMaterial } from '../world-materials';
import { rampForDecorRole, type DecorMeshRole } from './decor-role';
import type { DecorPlacement } from './decor-place';
import { WIND_UNIFORM_DECLS, windClassOfKey, windLeanGlsl, windVertexChunk } from './wind';
import { legacyWindUniforms, type WindUniformSet } from './wind-uniforms';
import { DISTURB_UNIFORM_DECLS, disturbMathGlsl, disturbVertexChunk } from './disturb';
import { inertDisturbUniforms, type DisturbUniformSet } from './disturb-uniforms';

/**
 * The two uniforms every swaying foliage material shares BY REFERENCE:
 * `ThreeRenderer` owns one of these and writes `time` once a frame (sim time,
 * `sway.ts`'s top comment) and `amp` only from the `wind` debug layer, and
 * every rebuild's foliage batch reads the same two objects -- so a rebuild
 * never needs to be told the clock.
 */
export interface SwayUniforms {
  readonly time: { value: number };
  readonly amp: { value: number };
  /** The wind's mode, strength and heading (`wind-uniforms.ts`), shared the same way. Absent
   *  plays today's sway (mode 0): a caller that never heard of the wind is unchanged. */
  readonly wind?: WindUniformSet;
  /** The vehicles' disturbers (`disturb-uniforms.ts`), shared the same way. Absent bends nothing. */
  readonly disturb?: DisturbUniformSet;
}

const SWAY_ANCHOR = '#include <project_vertex>';

/** The foliage program's cache keys: the shipped one, and the wet variant's
 *  own (GH-871 P4 T5), so the two compile apart and a dry map's key is untouched.
 *  The trunk batch swaying with the same chunk (GH-984 N1) is the one added program. */
export const FOLIAGE_SWAY_KEY = 'rl-foliage-sway';
export const FOLIAGE_SWAY_WET_KEY = 'rl-foliage-sway-wet';
export const TRUNK_SWAY_KEY = 'rl-trunk-sway';
export const TRUNK_SWAY_WET_KEY = 'rl-trunk-sway-wet';

/**
 * GH-943 P2 (T6): what a swaying material reads, held on the material itself (`SwayingFoliageMaterial.rlSway`) so its node twin
 * (`decor-mesh.node.ts`, built from the legacy object alone by the `foliage` factory) binds the SAME objects the legacy splice binds:
 * the clock, the `wind` layer's amplitude, the resolved wind and disturber sets (a caller that gave none gets the legacy and inert
 * sets made here, once), and the two compile-time variants with the program key they select. Nothing here is a copy.
 */
export interface SwayRecord {
  readonly time: { value: number };
  readonly amp: { value: number };
  readonly wind: WindUniformSet;
  readonly disturb: DisturbUniformSet;
  readonly wet: boolean;
  readonly trunk: boolean;
  /** The legacy program key (`FOLIAGE_SWAY_KEY` and its three siblings). */
  readonly key: string;
}

/** A `swayingFoliageMaterial`: the ramp material plus the record its splice (and its node twin) reads. */
export type SwayingFoliageMaterial = THREE.MeshStandardMaterial & { readonly rlSway: SwayRecord };

/**
 * `rampMaterial(ramp)`, plus the wind spliced after `#include <project_vertex>`
 * (`wind.ts`'s `windVertexChunk` says why there). `trunk` is the trunk batch's
 * variant: the same chunk, whose reduced-motion branch holds still, as a trunk
 * always has. Throws at compile when three's vertex shader no longer carries
 * that chunk: a splice that silently matched nothing would ship trees that
 * stand still and a `wind` check that fails for no visible reason.
 */
export function swayingFoliageMaterial(
  ramp: readonly string[],
  sway: SwayUniforms,
  wet = false,
  trunk = false
): SwayingFoliageMaterial {
  const wind = sway.wind ?? legacyWindUniforms();
  const disturb = sway.disturb ?? inertDisturbUniforms();
  const key = trunk ? (wet ? TRUNK_SWAY_WET_KEY : TRUNK_SWAY_KEY) : wet ? FOLIAGE_SWAY_WET_KEY : FOLIAGE_SWAY_KEY;
  const rlSway: SwayRecord = { time: sway.time, amp: sway.amp, wind, disturb, wet, trunk, key };
  const material = Object.assign(rampMaterial(ramp), { rlSway });
  material.onBeforeCompile = (shader) => {
    if (!shader.vertexShader.includes(SWAY_ANCHOR)) {
      throw new Error(
        `swayingFoliageMaterial: the vertex shader has no "${SWAY_ANCHOR}" to splice the sway after`
      );
    }
    shader.uniforms.uSwayTime = sway.time;
    shader.uniforms.uSwayAmp = sway.amp;
    shader.uniforms.uWindMode = wind.mode;
    shader.uniforms.uWindStrength = wind.strength;
    shader.uniforms.uWindDir = wind.dir;
    shader.uniforms.uDisturbA = disturb.a;
    shader.uniforms.uDisturbB = disturb.b;
    shader.uniforms.uDisturbBox = disturb.box;
    shader.uniforms.uDisturbN = disturb.n;
    shader.uniforms.uDisturbAmp = disturb.amp;
    shader.uniforms.uDisturbSpring = disturb.spring;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${WIND_UNIFORM_DECLS}\n${windLeanGlsl(wet)}\n${DISTURB_UNIFORM_DECLS}\n${disturbMathGlsl()}`
      )
      .replace(SWAY_ANCHOR, `${SWAY_ANCHOR}\n${windVertexChunk(wet, trunk)}\n${disturbVertexChunk()}`);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

/** Keyed `${family}_${variant}`, each a role-tagged geometry list. */
export interface DecorGeometrySet {
  readonly parts: ReadonlyMap<
    string,
    readonly { role: DecorMeshRole; geometry: THREE.BufferGeometry }[]
  >;
}

/**
 * The only vertex attributes a decor batch may carry: `position` and `normal`, plus the wind's
 * `rlNature` (below) on a swaying batch.
 *
 * `BatchedMesh` takes its attribute set from the FIRST geometry added and then
 * requires every later one to match (`_validateGeometry`: "Added geometry
 * missing X. All geometries must have consistent attributes"). Decor's own
 * shipped GLBs do not agree: `tree_*.glb` exports a `TEXCOORD_0` that
 * `grass/bush/rock/sand/slab` lack, and trees share the `foliage` and `trunk`
 * roles -- therefore the same two batches -- with grass and bush. Which of the
 * two shapes lands first is decided by nothing more principled than map scan
 * order, so the same code booted `beit_sahwan_outskirts` and threw on
 * `wadi_halam_basin`.
 *
 * Normalising here rather than re-exporting the trees is the durable fix: the
 * next decor GLB to arrive with a stray attribute is a content change, not a
 * crash. `position` and `normal` are exactly what a lit `rampMaterial` draw
 * reads -- the flat tone is the material's own `color`, and the normal is what
 * the sun shades it by -- so nothing that survives this strip is ever missed.
 */
export const NATURE_ATTRIBUTE = 'rlNature';
const BATCH_ATTRIBUTES: ReadonlySet<string> = new Set(['position', 'normal', NATURE_ATTRIBUTE]);

/**
 * Strips every attribute a decor batch cannot use, IN PLACE, returning the
 * same geometry for call-site convenience.
 *
 * In place because the only caller (`ThreeRenderer.loadDecorMeshes`) already
 * owns a fresh clone at that point and is the sole owner for its lifetime --
 * see that method's own "seam fix 3". A second clone here would double the
 * decor geometry the renderer has to dispose for no benefit.
 */
export function stripToBatchAttributes(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const name of Object.keys(geometry.attributes)) {
    if (!BATCH_ATTRIBUTES.has(name)) geometry.deleteAttribute(name);
  }
  return geometry;
}

/**
 * Writes `rlNature` (height, class) onto every foliage and trunk part of one `<family>_<variant>`
 * key, IN PLACE and once (a part that has it is left alone, so a rebuild repeats nothing).
 *
 * `.x` is the vertex's height normalised to the box of ALL the key's foliage and trunk parts: a
 * bush's foliage starts half way up its trunk, and normalising each part by itself would hand the
 * two halves of one bush different bend curves and tear the crown off its stem. `.y` is the wind
 * class of the key's family (`windClassOfKey`). 8 B per vertex; no draw call, no program.
 */
export function addNatureAttribute(
  key: string,
  parts: readonly { role: DecorMeshRole; geometry: THREE.BufferGeometry }[]
): void {
  const swaying = parts.filter((p) => p.role === 'foliage' || p.role === 'trunk');
  if (swaying.length === 0) return;
  let lo = Infinity;
  let hi = -Infinity;
  for (const { geometry } of swaying) {
    const pos = geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
  }
  const span = hi - lo;
  const cls = windClassOfKey(key);
  for (const { geometry } of swaying) {
    if (geometry.getAttribute(NATURE_ATTRIBUTE) !== undefined) continue;
    const pos = geometry.getAttribute('position');
    const out = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      out[2 * i] = span > 0 ? (pos.getY(i) - lo) / span : 0;
      out[2 * i + 1] = cls;
    }
    geometry.setAttribute(NATURE_ATTRIBUTE, new THREE.BufferAttribute(out, 2));
  }
}

const TAU = Math.PI * 2;

/**
 * `sway`, when given, makes the `foliage` and `trunk` batches sway
 * (`swayingFoliageMaterial`; GH-984 N1 put the trunks on the same chunk);
 * `wet` (rain only, GH-871 P4 T5) gives them the wet sway variant -- its
 * own programs and cache keys, the reeds riding in the same batch. Every other
 * role keeps the plain ramp material. Each batch is named
 * `decor-<role>`.
 *
 * `decorColors` (`TerrainTones.decorColors`, GH-322) tints a family inside
 * its role's batch: keyed `<family>:<role>`, a hex each. A batch with at
 * least one keyed family takes a WHITE material and gives every instance its
 * absolute tone through `setColorAt` -- the keyed tone, or the role's own
 * `liftTone` for an unkeyed family, which is exactly the colour the material
 * would have carried (instance colour multiplies material colour). +0 draw
 * calls. A batch with no keyed family is built exactly as before, with no
 * instance-colour attribute at all.
 *
 * SMALL OBJECTS (GH-3187, `DecorPlacement.small`): a placement so marked goes into a second batch of its role,
 * `decor-<role>-small`, with the role's own material, that casts no shadow and stays out of the AO pre-pass
 * (`userData.rlAoExempt`): a stone 14 cm tall throws a shadow two pixels long at play zoom, and drawing it into the sun's
 * map costs what drawing it on screen does. It still RECEIVES shadows. A list with no small placement builds exactly the
 * batches it did, so every map without a `land` block is untouched.
 *
 * They are drawn as INSTANCES, one `InstancedMesh` for each shape and `SMALL_CELL_TILES` square of the map, and not from a
 * `BatchedMesh`: there every object is a draw call of its own (`multiDrawElementsWEBGL`, on ANGLE/Metal), about a microsecond
 * each, and Tel Marum III has a thousand of these in one view. The placement, the shape, the material and the shader's sums are
 * the batch's own, so the picture is too.
 */
export function buildDecorMesh(
  placements: readonly DecorPlacement[],
  set: DecorGeometrySet,
  sway?: SwayUniforms,
  decorColors?: Readonly<Record<string, string>>,
  wet = false
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'decor';
  const large = placements.some((p) => p.small === true) ? placements.filter((p) => p.small !== true) : placements;
  addDecorBatches(group, large, set, sway, decorColors, wet, false);
  if (large !== placements) addDecorBatches(group, placements.filter((p) => p.small === true), set, sway, decorColors, wet, true);
  return group;
}

/** The name ending of a batch of small objects (`buildDecorMesh`). */
export const DECOR_SMALL_SUFFIX = '-small';

/** The square of the map, in tiles a side, whose small objects of one shape are one draw: small enough to leave out what the
 *  camera does not see, and few enough that the squares themselves cost nothing. */
export const SMALL_CELL_TILES = 24;

/** One batch per role of `placements` into `group`; `small` builds the instanced meshes that cast no shadow. */
function addDecorBatches(
  group: THREE.Group,
  placements: readonly DecorPlacement[],
  set: DecorGeometrySet,
  sway: SwayUniforms | undefined,
  decorColors: Readonly<Record<string, string>> | undefined,
  wet: boolean,
  small: boolean
): void {

  // Pass 1: which parts are actually referenced, and how big each role's
  // batch must be. BatchedMesh is sized up front and cannot grow.
  //
  // Keyed once per DISTINCT key, not once per placement -- a shipped map can
  // reference the same family/variant key ~700 times, and `parts` is
  // `readonly` and never mutated by anything below, so storing the
  // reference (rather than `[...parts]`, a fresh copy on every single
  // placement) costs nothing and loses nothing.
  const used = new Map<string, readonly { role: DecorMeshRole; geometry: THREE.BufferGeometry }[]>();
  const live: DecorPlacement[] = [];
  for (const p of placements) {
    const key = `${p.family}_${p.variant}`;
    if (!used.has(key)) {
      const found = set.parts.get(key);
      // A family whose GLB failed to fetch loses its objects. Losing a bush
      // is acceptable; throwing here would lose the whole frame.
      if (!found) continue;
      used.set(key, found);
    }
    live.push(p);
  }
  if (live.length === 0) return;
  if (sway !== undefined) for (const [key, parts] of used) addNatureAttribute(key, parts);

  const byRole = new Map<
    string,
    {
      verts: number;
      idx: number;
      parts: Set<string>;
      /** The most same-role parts any single `${family}_${variant}` key
       *  holds for this role -- e.g. a rock-cluster family exported as two
       *  rock sub-meshes under one key contributes 2 here. One live
       *  placement referencing that key adds this many instances to this
       *  role's batch in a single pass, so it is the per-placement worst
       *  case the instance budget below is built from. */
      maxPartsPerKey: number;
    }
  >();
  for (const [key, parts] of used) {
    const countInKey = new Map<string, number>();
    for (const part of parts) {
      const acc = byRole.get(part.role) ?? {
        verts: 0,
        idx: 0,
        parts: new Set<string>(),
        maxPartsPerKey: 0,
      };
      const pos = part.geometry.getAttribute('position');
      acc.verts += pos.count;
      acc.idx += part.geometry.getIndex()?.count ?? pos.count;
      acc.parts.add(key);
      byRole.set(part.role, acc);
      countInKey.set(part.role, (countInKey.get(part.role) ?? 0) + 1);
    }
    for (const [role, count] of countInKey) {
      const acc = byRole.get(role);
      if (acc && count > acc.maxPartsPerKey) acc.maxPartsPerKey = count;
    }
  }

  // Pass 2: one batch per role. Instance count is bounded by (live
  // placements x the most same-role parts any single key holds for this
  // role) -- the worst case is every placement referencing that key. Sized
  // per role, not a shared magic multiplier: BatchedMesh is allocated up
  // front and cannot grow, and `addInstance` throws once its budget is
  // exhausted.
  for (const [role, acc] of byRole) {
    const maxInstances = live.length * acc.maxPartsPerKey;
    const ramp = rampForDecorRole(role);
    const material = (role === 'foliage' || role === 'trunk') && sway !== undefined ? swayingFoliageMaterial(ramp, sway, wet, role === 'trunk') : rampMaterial(ramp);
    const tinted = tintsForRole(decorColors, role, acc.parts);
    const darker = tinted === null ? null : tintsForRole(decorColors, role, acc.parts, DECOR_DARK_SUFFIX);
    const tintFor = (p: DecorPlacement): THREE.Color | undefined => (darker !== null && isDarkPlacement(p) ? darker.get(p.family) : undefined) ?? tinted?.get(p.family);
    let roleTone: THREE.Color | null = null;
    if (tinted !== null) {
      material.color.set(0xffffff);
      roleTone = new THREE.Color(liftTone(ramp));
    }
    if (small) {
      addSmallInstances(group, `decor-${role}${DECOR_SMALL_SUFFIX}`, role, material, live, used, (p) => (tinted !== null && roleTone !== null ? (tintFor(p) ?? roleTone) : null));
      continue;
    }
    const mesh = new THREE.BatchedMesh(maxInstances, acc.verts, acc.idx, material);
    mesh.name = `decor-${role}`;
    // Both, for every role. A boulder casts onto the ground it sits on and
    // takes a building's shadow across it; foliage is no different -- a tree
    // that took no shadow would be the one object on the map lit from
    // everywhere.
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // One geometry id per PART, not per key -- a key may legitimately hold
    // several same-role parts (a rock-cluster family exported as multiple
    // rock sub-meshes under one family/variant), and collapsing them to one
    // id per key would silently drop every part after the first: its
    // vertices are already reserved in the batch budget above (the byRole
    // tally sums every part unconditionally), so it would upload to the GPU
    // and never draw.
    const geomIds = new Map<string, number[]>();
    for (const key of acc.parts) {
      const ids: number[] = [];
      for (const part of used.get(key) ?? []) {
        if (part.role !== role) continue;
        ids.push(mesh.addGeometry(part.geometry));
      }
      geomIds.set(key, ids);
    }
    const m = new THREE.Matrix4();
    let added = 0;
    for (const p of live) {
      const ids = geomIds.get(`${p.family}_${p.variant}`);
      if (ids === undefined) continue;
      for (const id of ids) {
        const inst = mesh.addInstance(id);
        mesh.setMatrixAt(inst, placementMatrix(p, m));
        if (tinted !== null && roleTone !== null) mesh.setColorAt(inst, tintFor(p) ?? roleTone);
        added++;
      }
    }
    if (added === 0) {
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
      continue;
    }
    // Culled and sorted once per view, not once per pass (`batch-cull.ts`).
    group.add(memoizeBatchCulling(mesh));
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const TURN = new THREE.Quaternion();
const AT = new THREE.Vector3();
const SIZE = new THREE.Vector3();

/** Where a placement stands, written into `out`. */
function placementMatrix(p: DecorPlacement, out: THREE.Matrix4): THREE.Matrix4 {
  return out.compose(AT.set(p.x, p.y, p.z), TURN.setFromAxisAngle(UP, p.yawTurns * TAU), SIZE.setScalar(p.scale));
}

/** The small objects of one role, all with `material`: an instanced mesh for each part of each shape in each square of the map. */
function addSmallInstances(
  group: THREE.Group,
  name: string,
  role: string,
  material: THREE.Material,
  live: readonly DecorPlacement[],
  used: ReadonlyMap<string, readonly { role: DecorMeshRole; geometry: THREE.BufferGeometry }[]>,
  tintOf: (p: DecorPlacement) => THREE.Color | null
): void {
  const cells = new Map<string, DecorPlacement[]>();
  for (const p of live) {
    const id = `${p.family}_${p.variant}|${Math.floor(p.x / SMALL_CELL_TILES)}|${Math.floor(p.z / SMALL_CELL_TILES)}`;
    const there = cells.get(id);
    if (there === undefined) cells.set(id, [p]);
    else there.push(p);
  }
  const m = new THREE.Matrix4();
  let drawn = false;
  for (const [id, there] of cells) {
    for (const part of used.get(id.slice(0, id.indexOf('|'))) ?? []) {
      if (part.role !== role) continue;
      const mesh = new THREE.InstancedMesh(part.geometry, material, there.length);
      mesh.name = name;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.userData.rlAoExempt = true;
      there.forEach((p, i) => {
        mesh.setMatrixAt(i, placementMatrix(p, m));
        const tint = tintOf(p);
        if (tint !== null) mesh.setColorAt(i, tint);
      });
      group.add(mesh);
      drawn = true;
    }
  }
  if (!drawn) material.dispose();
}

/** GH-3395: a `decorColors` key ending in this names a second colour for some of a family's models. */
const DECOR_DARK_SUFFIX = ':dark';
/** The share of a family's models that take it. */
export const DECOR_DARK_SHARE = 0.3;

/** Which models take the second colour: by where each stands, so it is the same on every build. */
function isDarkPlacement(p: DecorPlacement): boolean {
  return tileHash(Math.floor(p.x * 16) + 38011, Math.floor(p.z * 16) + 38113) < DECOR_DARK_SHARE;
}

/** The `decorColors` entries that apply to `role`'s batch, by family, as
 *  colours -- or null when none does, which is what keeps an untinted theme's
 *  batches byte-identical to before (no material change, no colour
 *  attribute). `keys` are the batch's own `<family>_<variant>` keys, so a
 *  tint for a family the map never placed does not switch a batch over. */
function tintsForRole(
  decorColors: Readonly<Record<string, string>> | undefined,
  role: string,
  keys: ReadonlySet<string>,
  suffix = ''
): Map<string, THREE.Color> | null {
  if (decorColors === undefined) return null;
  const out = new Map<string, THREE.Color>();
  for (const key of keys) {
    const family = key.replace(/_\d+$/, '');
    if (out.has(family)) continue;
    const hex = decorColors[`${family}:${role}${suffix}`];
    if (hex !== undefined) out.set(family, new THREE.Color(hex));
  }
  return out.size === 0 ? null : out;
}

export function disposeDecorMesh(group: THREE.Group): void {
  for (const child of [...group.children]) {
    // GH-3403: the far-zoom set (`decor-far.ts`): its geometries share the batches' buffers, and its materials are theirs.
    if ((child as THREE.Group).isGroup) {
      for (const far of child.children as THREE.InstancedMesh[]) {
        far.geometry.dispose();
        far.dispose();
      }
      group.remove(child);
      continue;
    }
    // An instanced mesh's `dispose` frees its instances and not its shape, which belongs to the geometry set.
    const mesh = child as THREE.BatchedMesh | THREE.InstancedMesh;
    (mesh.material as THREE.Material).dispose();
    mesh.dispose();
    group.remove(child);
  }
}
