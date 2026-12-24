/**
 * GH-3103: blood and injuries on fallen and wounded soldiers. Three parts, all presentation, all behind the "Blood" setting
 * (`RendererOptions.blood`; absent or false installs and draws nothing), and all behind the one gate `blood-gate.ts`.
 *
 *  1. THE BODY. A wound, a stain with drips and a bright wet rim, on the torso or a thigh only. WHERE it may show is decided per VERTEX by
 *     the bone that owns it (`bakeBloodParts`, baked once into each geometry before its arrays go to the GPU): only the spine, pelvis,
 *     hip and thigh bones take blood, so an arm, a hand, the head, a boot and above all the weapon never do, and a red stain stops at
 *     the shoulder seam instead of painting a whole thin arm. WHERE the wound is comes from the rig's own bind-pose bones
 *     (`bloodWoundSpot`), turned by a seed (the entity id), in the figure's REST space, so it rides the body through any clip or ragdoll.
 *     It needs a per-ENTITY material (a template's is shared by every man of the type), cut at death or when a wounded man is first drawn.
 *  2. THE GROUND. A `blood` decal kind (`decal-maths.ts`): a pool that spreads for 6 s and dries, stamped by `ThreeRenderer` where the
 *     body LIES (its settled torso bone), once it is down.
 *  3. THE HIT. A short spatter of drops from a hit (`BloodSpatter`), the few that land leaving a small, fading mark.
 *
 * A type whose rig has no spine and pelvis bones (the recon dog, a motorcycle rider's rig) has no figure to bleed: `bakeBloodParts`
 * returns no rig for it and it draws no blood at all.
 */
import * as THREE from 'three';
import { hexToLinear } from '../terrain/shared';
import { FX_RENDER_ORDER } from './render-order';
import { recordLegacyBase } from '../twin-identity';
import { instantiateMeshUnit, type MeshUnitTemplate } from './mesh-unit';
import type { ProgramWarmer } from './program-warm';
import { BLOOD_MAX_FIGURES, BLOOD_PART_ATTRIBUTE, BLOOD_RECORD_KEY, BLOOD_STAIN_ROUGHNESS, bloodNow } from './blood-maths';

export { BLOOD_MAX_FIGURES, BLOOD_PART_ATTRIBUTE, BLOOD_RECORD_KEY };

export { bloodNow };

/** The program-key segment of a bloodied material; the import-free copy is `BLOOD_SEGMENT` in `material-names.ts` (pinned equal in `blood.test.ts`). */
export const PROGRAM_KEY = 'rl-blood';
/** On a bloodied MESH: true once its materials are cut (`bloodifyEntity` is idempotent on it). */
export const BLOOD_USERDATA_KEY = 'rlBlood';

/** What a bloodied material is cut with: JSON-safe, so a `Material.clone` keeps it. */
export interface BloodRecord {
  readonly seed: number;
  readonly birth: number;
  readonly lie: number;
  readonly wounds: readonly V3[];
  readonly tones: readonly V3[];
}
/** Where a template root keeps its rig (`BloodRig`), read back by every clone of it (`Object3D.clone` copies `userData`). */
export const BLOOD_RIG_KEY = 'rlBloodRig';

// ---------------------------------------------------------------------------------------------------------------------------------
// The pure core: bone names -> figures -> a per-vertex mask -> a wound spot. No three, no sim; `tools/src/blood_parts.test.ts` runs it.
// ---------------------------------------------------------------------------------------------------------------------------------

export type BloodStem = 'spine' | 'pelvis' | 'thigh' | 'hip';

/** `f0_spine`, `demo_a_pelvis`, `atgm_crew0_thigh_f`, `spine` (no prefix): its figure prefix and which body part it is, else null (arms, hands, head, weapon...). */
const BONE = /^(?:(.*)_)?(spine|pelvis|thigh_[LRfr]|hip_[LR])$/;

export function boneStem(name: string): { readonly prefix: string; readonly stem: BloodStem } | null {
  const m = BONE.exec(name);
  if (m === null) return null;
  const raw = m[2];
  return { prefix: m[1] ?? '', stem: raw === 'spine' ? 'spine' : raw === 'pelvis' ? 'pelvis' : raw.startsWith('thigh') ? 'thigh' : 'hip' };
}

/** The figure prefixes of a skeleton: those that own both a spine and a pelvis bone, in name order. A rig with none has nobody to bleed. */
export function bloodFigurePrefixes(boneNames: readonly string[]): string[] {
  const spine = new Set<string>();
  const pelvis = new Set<string>();
  for (const n of boneNames) {
    const s = boneStem(n);
    if (s === null) continue;
    if (s.stem === 'spine') spine.add(s.prefix);
    if (s.stem === 'pelvis') pelvis.add(s.prefix);
  }
  return [...spine].filter((p) => pelvis.has(p)).sort();
}

/**
 * The part of each vertex: for the bone with the largest weight among its four (the first of equals), 0 when that bone is an arm, a hand,
 * the head, a boot, the weapon or anything else, and `figure index + 1` when it is a spine, pelvis, hip or thigh bone of a figure in
 * `prefixes`. `skinIndex` and `skinWeight` are the geometry's own arrays, four per vertex.
 */
export function bakeBloodParts(
  boneNames: readonly string[],
  skinIndex: ArrayLike<number>,
  skinWeight: ArrayLike<number>,
  prefixes: readonly string[]
): Float32Array {
  const partOfBone = boneNames.map((n) => {
    const s = boneStem(n);
    if (s === null) return 0;
    const k = prefixes.indexOf(s.prefix);
    return k < 0 || k >= BLOOD_MAX_FIGURES ? 0 : k + 1;
  });
  const n = Math.floor(skinIndex.length / 4);
  const out = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    let best = 0;
    let bestW = -1;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight[v * 4 + k];
      if (w > bestW) {
        bestW = w;
        best = skinIndex[v * 4 + k];
      }
    }
    out[v] = bestW <= 0 ? 0 : (partOfBone[best] ?? 0);
  }
  return out;
}

export type V3 = readonly [number, number, number];

/** One figure of a rig: its bones' names (to find them again under a clone) and their bind-pose positions in the figure's rest space. */
export interface BloodFigRig {
  readonly spine: string;
  readonly pelvis: string;
  readonly spinePos: V3;
  readonly pelvisPos: V3;
  readonly thighs: readonly { readonly name: string; readonly pos: V3 }[];
}
export interface BloodRig {
  readonly figs: readonly BloodFigRig[];
}

/** A rig from bone names and bind positions (parallel arrays), or null when no figure has a spine and a pelvis. */
export function bloodRigOf(boneNames: readonly string[], bonePos: readonly V3[]): BloodRig | null {
  const prefixes = bloodFigurePrefixes(boneNames).slice(0, BLOOD_MAX_FIGURES);
  if (prefixes.length === 0) return null;
  const figs: BloodFigRig[] = prefixes.map((prefix) => {
    let spine = '';
    let pelvis = '';
    let spinePos: V3 = [0, 1, 0];
    let pelvisPos: V3 = [0, 0.9, 0];
    const thighs: { name: string; pos: V3 }[] = [];
    boneNames.forEach((name, i) => {
      const s = boneStem(name);
      if (s === null || s.prefix !== prefix) return;
      if (s.stem === 'spine') {
        spine = name;
        spinePos = bonePos[i];
      } else if (s.stem === 'pelvis') {
        pelvis = name;
        pelvisPos = bonePos[i];
      } else if (s.stem === 'thigh') thighs.push({ name, pos: bonePos[i] });
    });
    return { spine, pelvis, spinePos, pelvisPos, thighs };
  });
  return { figs };
}

const hash01 = (x: number): number => {
  const v = Math.sin(x * 12.9898 + 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * The wound of figure `fig` for the man `seed`, in rest space: on the torso (a point between the pelvis and the spine bones) in two
 * cases of three, else on a thigh. A seeded sideways nudge keeps the squad's wounds from lining up.
 */
export function bloodWoundSpot(figRig: BloodFigRig, seed: number, fig: number): { readonly pos: V3; readonly part: 'torso' | 'thigh' } {
  const h1 = hash01(seed * 1.37 + fig * 7.31);
  const h2 = hash01(seed * 2.11 + fig * 3.17 + 5.5);
  const h3 = hash01(seed * 0.73 + fig * 1.91 + 9.1);
  const nudgeX = (h2 - 0.5) * 0.1;
  const nudgeZ = (h3 - 0.5) * 0.1;
  if (h1 < 0.34 && figRig.thighs.length > 0) {
    const t = figRig.thighs[Math.floor(h2 * figRig.thighs.length) % figRig.thighs.length];
    return { pos: [t.pos[0] + nudgeX, t.pos[1] - 0.12, t.pos[2] + nudgeZ], part: 'thigh' };
  }
  const k = 0.55 + 0.4 * h2;
  const p = figRig.pelvisPos;
  const s = figRig.spinePos;
  return { pos: [p[0] + (s[0] - p[0]) * k + nudgeX, p[1] + (s[1] - p[1]) * k + 0.04, p[2] + (s[2] - p[2]) * k + nudgeZ], part: 'torso' };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The template half: bake the mask into a figure team's geometry, keep its rig.
// ---------------------------------------------------------------------------------------------------------------------------------

/** Rest-space position of every bone of `mesh`'s skeleton (the bind pose, in the mesh's own space, which is the `position` attribute's). */
function bindPositions(mesh: THREE.SkinnedMesh): V3[] {
  const out: V3[] = [];
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  // NOT `mesh.bindMatrixInverse`: three rewrites it from the mesh's WORLD matrix every `updateMatrixWorld` in 'attached' bind mode, so on
  // a scaled template root it carries the root's scale (a wound 2.5 times too far out, off the body: no blood on any man). The inverse of
  // `bindMatrix`, which is fixed at `bind()`, is the bind-pose space the `position` attribute is in.
  const inv = new THREE.Matrix4().copy(mesh.bindMatrix).invert();
  mesh.skeleton.bones.forEach((_, i) => {
    m.copy(mesh.skeleton.boneInverses[i]).invert().premultiply(inv);
    v.setFromMatrixPosition(m);
    out.push([v.x, v.y, v.z]);
  });
  return out;
}

/**
 * Bakes the part attribute into every skinned geometry under a TEMPLATE root and stores the rig on the root. MUST run before the
 * geometry's arrays are released (`holdMeshTemplateOnGpu`: the skin arrays are gone after the first upload). Returns the rig, or null
 * (and bakes nothing) for a type with no figure to bleed. A geometry whose every vertex is owned by another bone gets no attribute. Idempotent.
 */
export function addBloodParts(root: THREE.Object3D): BloodRig | null {
  const skinned: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh);
  });
  if (skinned.length === 0) return null;
  root.updateMatrixWorld(true);
  const names: string[] = [];
  const pos: V3[] = [];
  const seen = new Set<string>();
  for (const m of skinned) {
    const p = bindPositions(m);
    m.skeleton.bones.forEach((b, i) => {
      if (seen.has(b.name)) return;
      seen.add(b.name);
      names.push(b.name);
      pos.push(p[i]);
    });
  }
  const rig = bloodRigOf(names, pos);
  if (rig === null) return null;
  const prefixes = bloodFigurePrefixes(names).slice(0, BLOOD_MAX_FIGURES);
  for (const m of skinned) {
    const g = m.geometry;
    if (g.getAttribute(BLOOD_PART_ATTRIBUTE) !== undefined) continue;
    const si = g.getAttribute('skinIndex');
    const sw = g.getAttribute('skinWeight');
    if (si === undefined || sw === undefined || si.array === null || sw.array === null) {
      throw new Error('blood: a skinned geometry\'s skin arrays are already released; addBloodParts must run before holdMeshTemplateOnGpu');
    }
    const part = bakeBloodParts(
      m.skeleton.bones.map((b) => b.name),
      si.array as ArrayLike<number>,
      sw.array as ArrayLike<number>,
      prefixes
    );
    // A geometry nothing of which can take blood (the weapon, the boots, the face) gets no attribute, and so no per-man material.
    if (part.some((v) => v > 0)) g.setAttribute(BLOOD_PART_ATTRIBUTE, new THREE.BufferAttribute(part, 1));
  }
  root.userData[BLOOD_RIG_KEY] = rig;
  return rig;
}

/** The rig a template (or a clone of one) carries, or null: the type has no figure to bleed. */
export function bloodRigOfRoot(root: THREE.Object3D): BloodRig | null {
  const r = root.userData[BLOOD_RIG_KEY] as BloodRig | undefined;
  return r === undefined ? null : r;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The body shader.
// ---------------------------------------------------------------------------------------------------------------------------------

/** The three ramp tones, linear. */
export interface BloodTones {
  readonly fresh: readonly [number, number, number];
  readonly mid: readonly [number, number, number];
  readonly dry: readonly [number, number, number];
}
/** `bodyScale` (1 on a dry map) dims the BODY's stain on a rain map, where the pool on wet ground reads dull beside it (GH-3103 6). */
export function bloodTones(hex: { fresh: string; mid: string; dry: string }, bodyScale = 1): BloodTones {
  const s = (c: readonly [number, number, number]): [number, number, number] => [c[0] * bodyScale, c[1] * bodyScale, c[2] * bodyScale];
  return { fresh: s(hexToLinear(hex.fresh)), mid: s(hexToLinear(hex.mid)), dry: s(hexToLinear(hex.dry)) };
}
/** The body stain's brightness on a rain map, against 1 on a dry one. */
export const BLOOD_WET_BODY_SCALE = 0.7;

const GLSL = /* glsl */ `float rlStainK = 0.0;
{
  float rlAge = max(uBloodNow - uBloodBirth, 0.0);
  int rlFi = int(vRlPart + 0.5) - 1;
  if (rlFi >= 0) {
    vec3 wp = uBloodW[rlFi];
    float rlFs = uBloodSeed + float(rlFi) * 7.31;
    float rlGrow = smoothstep(0.0, 5.0, rlAge);
    vec3 p = vRlRest - wp;
    float dy = (uBloodLie > 0.5 || p.y >= 0.0) ? p.y : p.y * 0.40;
    float dd = length(vec3(p.x, dy, p.z));
    float nz = sin(p.x * 41.0 + rlFs) * sin(p.y * 31.0 + rlFs * 1.7) * sin(p.z * 37.0 + rlFs * 2.3);
    float rad = 0.21 * mix(0.30, 1.0, rlGrow) * (1.0 + 0.45 * nz);
    float rlMask = 1.0 - smoothstep(rad * 0.55, rad, dd);
    float pl = length(p);
    float rlCore = 1.0 - smoothstep(0.035, 0.055, pl);
    float rlRim = 1.0 - smoothstep(0.055, 0.095, pl);
    float rlToMid = smoothstep(8.0, 30.0, rlAge);
    float rlToDry = smoothstep(30.0, 120.0, rlAge);
    vec3 rlStain = mix(mix(uBloodCol[0], uBloodCol[1], rlToMid), uBloodCol[2], rlToDry);
    vec3 rlWet = mix(uBloodCol[0], uBloodCol[1], rlToMid * 0.5);
    float rlIn = smoothstep(0.0, 0.8, rlAge);
    diffuseColor.rgb = mix(diffuseColor.rgb, rlStain, rlMask * 0.93 * rlIn);
    diffuseColor.rgb = mix(diffuseColor.rgb, rlWet, rlRim * 0.95 * rlIn);
    diffuseColor.rgb = mix(diffuseColor.rgb, uBloodCol[2] * 0.55, rlCore * rlIn);
    rlStainK = max(rlMask, rlRim) * rlIn;
  }
}`;

/** After the metalness is read: a stained patch is cloth soaked through, never bare metal (a lit wet patch on a metallic part was a pink pixel). */
const GLSL_SURFACE = `metalnessFactor *= 1.0 - rlStainK;
roughnessFactor = mix(roughnessFactor, ${BLOOD_STAIN_ROUGHNESS.toFixed(2)}, rlStainK);`;
/** A role-merged material (`role-merge.ts`) has already REPLACED the metalness chunk with this declaration, so the rule goes after it. */
const MERGED_METALNESS = /float metalnessFactor = [^;]*;/;

function replaceOnce(src: string, find: string, by: string): string {
  const at = src.indexOf(find);
  if (at < 0) throw new Error(`blood: the shader has no "${find}" to patch (three changed its chunks?)`);
  return src.slice(0, at) + by + src.slice(at + find.length);
}

export function patchBloodVertex(v: string): string {
  const declared = replaceOnce(v, 'void main() {', `attribute float ${BLOOD_PART_ATTRIBUTE};\nvarying float vRlPart;\nvarying vec3 vRlRest;\nvoid main() {`);
  return replaceOnce(declared, '#include <begin_vertex>', `#include <begin_vertex>\nvRlPart = ${BLOOD_PART_ATTRIBUTE};\nvRlRest = position;`);
}
export function patchBloodFragment(f: string): string {
  const declared = replaceOnce(
    f,
    'void main() {',
    `varying float vRlPart;\nvarying vec3 vRlRest;\nuniform float uBloodNow;\nuniform float uBloodBirth;\nuniform float uBloodSeed;\nuniform float uBloodLie;\nuniform vec3 uBloodW[${BLOOD_MAX_FIGURES}];\nuniform vec3 uBloodCol[3];\nvoid main() {`
  );
  // After the colour chunk, not the map chunk: a role-merged material has already replaced `map_fragment` with its own mix.
  const coloured = replaceOnce(declared, '#include <color_fragment>', `#include <color_fragment>\n${GLSL}`);
  const chunk = '#include <metalnessmap_fragment>';
  if (coloured.includes(chunk)) return replaceOnce(coloured, chunk, `${chunk}\n${GLSL_SURFACE}`);
  const merged = MERGED_METALNESS.exec(coloured);
  if (merged === null) throw new Error('blood: the shader reads metalness neither from its chunk nor from a role-merged declaration');
  const at = merged.index + merged[0].length;
  return `${coloured.slice(0, at)}\n${GLSL_SURFACE}${coloured.slice(at)}`;
}

/** A material cut for one man: a clone of `src` (which may already be a corpse twin) that keeps every hook `src` has, plus the blood rule. */
export function bloodMaterialFor(src: THREE.Material, seed: number, lie: boolean, nowSec: number, wounds: readonly V3[], tones: BloodTones): THREE.Material {
  const std = src as THREE.MeshStandardMaterial;
  const clone = std.clone();
  clone.customProgramCacheKey = () => `${std.customProgramCacheKey()}|${PROGRAM_KEY}`;
  const prior = std.onBeforeCompile;
  // The record the node twin reads per drawn object (`blood.node.ts`): plain numbers, so every `Material.clone` (JSON-copied userData)
  // carries it. The legacy uniforms below are built from the SAME record, so the two backends cannot be fed different men.
  const record: BloodRecord = {
    seed,
    birth: nowSec,
    lie: lie ? 1 : 0,
    wounds: Array.from({ length: BLOOD_MAX_FIGURES }, (_, k) => [...(wounds[Math.min(k, wounds.length - 1)] ?? [0, 0, 0])] as V3),
    tones: [[...tones.fresh], [...tones.mid], [...tones.dry]] as V3[],
  };
  const uniforms = {
    uBloodNow: bloodNow,
    uBloodBirth: { value: record.birth },
    uBloodSeed: { value: record.seed },
    uBloodLie: { value: record.lie },
    uBloodW: { value: record.wounds.map((w) => new THREE.Vector3(w[0], w[1], w[2])) },
    uBloodCol: { value: record.tones.map((c) => new THREE.Vector3(c[0], c[1], c[2])) },
  };
  clone.onBeforeCompile = (shader, renderer) => {
    prior.call(std, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = patchBloodVertex(shader.vertexShader);
    shader.fragmentShader = patchBloodFragment(shader.fragmentShader);
  };
  clone.userData = { ...(clone.userData as Record<string, unknown>), [BLOOD_RECORD_KEY]: record };
  // A clone site: the shared unit twin is memoised on the root of this chain, so 60 men of one template draw ONE node twin, not 60.
  // After the userData rewrite above, which would drop the (non-enumerable) link.
  recordLegacyBase(clone, std);
  clone.needsUpdate = true;
  return clone;
}

/**
 * Cuts per-entity blood materials for every mesh under `root` that has the part attribute (one clone per distinct source), with one wound
 * per figure of `rig` placed by `seed`. Idempotent per root (a marked mesh is skipped). The caller has decided the man may bleed
 * (`bloodAllowed`). A mesh without the attribute (a static prop on the rig) keeps its material.
 */
export function bloodifyEntity(root: THREE.Object3D, rig: BloodRig, seed: number, lie: boolean, nowSec: number, tones: BloodTones): boolean {
  const wounds = rig.figs.map((f, k) => bloodWoundSpot(f, seed, k).pos);
  const cut = new Map<THREE.Material, THREE.Material>();
  let any = false;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.userData[BLOOD_USERDATA_KEY] === true) return;
    if (mesh.geometry.getAttribute(BLOOD_PART_ATTRIBUTE) === undefined) return;
    const swap = (m: THREE.Material): THREE.Material => {
      if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return m;
      let c = cut.get(m);
      if (c === undefined) {
        c = bloodMaterialFor(m, seed, lie, nowSec, wounds, tones);
        cut.set(m, c);
      }
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
    mesh.userData[BLOOD_USERDATA_KEY] = true;
    any = true;
  });
  return any;
}

/** A throwaway figure of `template` (a clone, never in the scene, no entity id: a civilian, who has none to tint by, never bleeds) for `warmBloodBody` or the node warm. */
export function bloodProbeFigure(template: MeshUnitTemplate, typeId: string): THREE.Object3D {
  return instantiateMeshUnit(template, typeId).root;
}

/**
 * GH-3103: the programs the FIRST bleeding body and the FIRST spatter of a mission would otherwise compile inside the frame that
 * draws them (a ~13 ms hitch on Metal: the stained body's program, and the spatter's unlit one). Legacy path: a throwaway figure
 * of the template (`probe`, never in the scene) is cut for blood the way a dying man is, and compiled through the warmer, which
 * keeps the cut materials so their programs are not released. The program key is the source material's key plus `PROGRAM_KEY`,
 * so ONE warm serves every man of that template. Returns the number of programs compiled (0 for a key already warmed).
 */
export function warmBloodBody(
  warmer: ProgramWarmer,
  key: string,
  probe: THREE.Object3D,
  camera: THREE.Camera,
  scene: THREE.Scene,
  tones: BloodTones
): number {
  const rig = bloodRigOfRoot(probe);
  if (rig === null) return 0;
  return warmer.warm(key, probe, camera, scene, [
    (subtree) => {
      bloodifyEntity(subtree, rig, 0, false, 0, tones);
      subtree.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (m === undefined) return;
        for (const one of Array.isArray(m) ? m : [m]) if ((one.userData as Record<string, unknown>)[BLOOD_RECORD_KEY] !== undefined) warmer.keep(one);
      });
      return () => undefined;
    },
  ]);
}

/** The world position (scene units) of each figure's torso bone under a (posed) entity root: where the body LIES. Null for a figure whose bone is gone. */
export function bloodLieSpots(root: THREE.Object3D, rig: BloodRig): [number, number, number][] {
  root.updateMatrixWorld(true);
  const out: [number, number, number][] = [];
  const v = new THREE.Vector3();
  for (const f of rig.figs) {
    const bone = root.getObjectByName(f.spine) ?? root.getObjectByName(f.pelvis);
    if (bone === undefined || bone === null) continue;
    bone.getWorldPosition(v);
    out.push([v.x, v.y, v.z]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The hit: a spatter of drops. A fixed pool of instanced blobs, ballistic on the frame clock, each landing as a small ground mark.
// ---------------------------------------------------------------------------------------------------------------------------------

const GRAVITY = 9.8;
const DROP_LIFE_MAX = 0.9;

/** The quad a landed drop's mark is stamped on: its two half-extents (world tiles) and the heading of its long axis. */
export interface SmallMarkShape {
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly facingRad: number;
}

/** A tiny integer hash of a landing place and a salt, in [0, 1): a mark's variety must not come out of the spatter's own stream (that would move every later drop). */
function landHash(x: number, z: number, salt: number): number {
  let h = (Math.imul(Math.floor(x * 64) | 0, 0x27d4eb2d) ^ Math.imul(Math.floor(z * 64) | 0, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/**
 * GH-3103 (Old Mac's dusk pictures): a landed drop was one of two round sizes, so at zoom 2.5 the marks read as dots. Now the size varies
 * from 0.65x to 1.65x of its class, and the mark is round (a third), a short oval (a third) or a long streak (a third) whose long axis
 * points along the drop's flight (vx, vz); the area stays that of the round mark (`half * half`), so the marks cover no more ground than
 * before. The variety comes from the landing place, not from the spatter's random stream.
 */
export function smallMarkShape(half: number, x: number, z: number, vx: number, vz: number): SmallMarkShape {
  const size = half * (0.65 + landHash(x, z, 1));
  const e = landHash(x, z, 2);
  const stretch = e < 0.34 ? 1 : e < 0.67 ? 1.6 : 2.5;
  return { halfLength: size * Math.sqrt(stretch), halfWidth: size / Math.sqrt(stretch), facingRad: vx === 0 && vz === 0 ? 0 : Math.atan2(vz, vx) };
}

export class BloodSpatter {
  readonly mesh: THREE.InstancedMesh;
  private readonly cap: number;
  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly pz: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly size: Float32Array;
  private readonly life: Float32Array;
  private head = 0;
  private live = 0;
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private rnd = 0x9e3779b9;

  constructor(
    capacity: number,
    tone: readonly [number, number, number],
    private readonly groundY: (x: number, z: number) => number,
    private readonly onLand: (x: number, z: number, big: boolean, vx: number, vz: number) => void
  ) {
    this.cap = capacity;
    const n = capacity;
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.size = new Float32Array(n);
    this.life = new Float32Array(n);
    const mat = new THREE.MeshBasicMaterial({ toneMapped: true });
    mat.color.setRGB(tone[0], tone[1], tone[2]);
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 0), mat, n);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.name = 'rl-blood-spatter';
    this.mesh.count = 0;
    // The single source for every renderOrder: the drops are small opaque spheres, so they sit in the FX band, never the silhouette's (6).
    this.mesh.renderOrder = FX_RENDER_ORDER;
  }

  private rand(): number {
    // xorshift: presentation only, a spatter needs no stream a sim would read.
    let x = this.rnd;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rnd = x >>> 0;
    return this.rnd / 4294967296;
  }

  /** `n` drops thrown from world (x, y, z), mostly along (dx, dz), the line of fire. Sizes and speeds are metres scaled by `tileUnits`. */
  spawn(x: number, y: number, z: number, dx: number, dz: number, n: number, tileUnits: number): void {
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    for (let k = 0; k < n; k++) {
      const i = this.head;
      this.head = (this.head + 1) % this.cap;
      const spd = (1.6 + 2.6 * this.rand()) * tileUnits * 0.33;
      const spread = (this.rand() - 0.5) * 1.6;
      this.px[i] = x + (this.rand() - 0.5) * 0.1 * tileUnits;
      this.py[i] = y;
      this.pz[i] = z + (this.rand() - 0.5) * 0.1 * tileUnits;
      this.vx[i] = (ux + spread * -uz) * spd;
      this.vz[i] = (uz + spread * ux) * spd;
      this.vy[i] = (1.2 + 2.6 * this.rand()) * tileUnits * 0.33;
      this.size[i] = (0.045 + 0.075 * this.rand()) * tileUnits * 0.33;
      this.life[i] = DROP_LIFE_MAX;
    }
    this.live = Math.min(this.cap, this.live + n);
  }

  /** Steps every live drop `dt` seconds; lands (and reports) those that reach the ground. */
  step(dt: number, tileUnits: number): void {
    let drawn = 0;
    const g = GRAVITY * tileUnits * 0.33;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      this.vy[i] -= g * dt;
      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;
      const gy = this.groundY(this.px[i], this.pz[i]);
      if (this.py[i] <= gy || this.life[i] <= 0) {
        if (this.life[i] > 0 || this.py[i] <= gy) this.onLand(this.px[i], this.pz[i], this.size[i] > 0.09 * tileUnits * 0.33, this.vx[i], this.vz[i]);
        this.life[i] = 0;
        continue;
      }
      this.p.set(this.px[i], this.py[i], this.pz[i]);
      this.s.setScalar(this.size[i]);
      this.m4.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(drawn++, this.m4);
    }
    this.mesh.count = drawn;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
