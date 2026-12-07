/**
 * GH-2066 (Performance C2b, option 1 of the C2a design): a team's role meshes become ONE skinned mesh.
 *
 * Every infantry team ships 4 to 9 skinned role meshes (`boot`, `face`, `uniform`, `weapon`, ...) on one skeleton, and each is drawn
 * in the sun's depth pass, the GTAO normal pre-pass and the colour pass: 13 calls a team, and `SkeletonUtils.clone` gave each role
 * mesh its own `Skeleton` besides. One mesh is one draw per pass and one skeleton.
 *
 * What made them separate meshes was a MATERIAL per role: a ramp colour, a roughness and metalness per surface class
 * (`unit-surface.ts`), an environment class (a metal part takes the sky, cloth takes a third of it), the sun glint on the
 * weapon, and whether the part samples the team's bake at all (the parts with no `uv` are ramp-coloured, their siblings take the
 * map). All of that is a number per PART, so it is baked here into per-vertex attributes of the one geometry and read by one
 * material:
 *
 * - `color` (linear): the part's own `Material.color` (a ramp part's palette colour; a textured part's, normally white);
 * - `rlLook` (vec4): roughness, metalness, environment-intensity multiplier, map mix (1: take the bake, 0: the flat colour);
 * - `rlGlint` (float): 1 where the part is a glint class.
 *
 * Flat per part, never interpolated across a seam: every vertex of a part carries the same value, so a seam between two parts is
 * a vertex split already (they were separate meshes), and no role blends into its neighbour.
 *
 * What is NOT merged, and why it matters here:
 * - A civilian (`faction === 'civilian'`): its skin and cloth tones are a material per ROLE per entity (`civilian-tint.ts`).
 * - A part that carries a roughness or metalness MAP (a per-role factor against a map is not a per-vertex number). No shipped
 *   team does today; the check is the guard.
 * - A team whose skinned meshes do not share one skeleton, one bind matrix and one parent (nothing shipped).
 *
 * The compile hook below is one more of the hooks a unit material already chains (team mark, sun glint, rain rim, wounded
 * floor, civilian hue): `Material.clone` drops it, so a clone site calls `carryRoleMerge` (`mesh-death.ts`'s fade).
 *
 * Presentation only. Nothing here is read by the sim.
 */
import * as THREE from 'three';
import { applySunGlint, isSunGlintMaterial } from './sun-glint';
import { applyRainRim, isRainRimMaterial, rimFlavourOf } from './rain-rim';
import { ENV_USERDATA_KEY, envSpecFor } from '../environment-classes';
import { mergedSurfaceOn, surfaceLookOf } from './unit-surface';
import { WORLD_ROUGHNESS } from '../world-materials';

/** The attribute names the merged geometry carries beyond the skinned set (`position`, `normal`, `uv`, `skinIndex`, `skinWeight`). */
export const ROLE_LOOK_ATTRIBUTE = 'rlLook';
export const ROLE_GLINT_ATTRIBUTE = 'rlGlint';

/** `userData` mark of a merged team's material (`Material.clone` copies it, so a clone knows what its source was). */
export const ROLE_MERGE_USERDATA_KEY = 'rlRoleMerge';
const ROLE_MERGE_PROGRAM_KEY = 'rl-role-merge-v1';

/** The class a merged material is tagged with (a dielectric's 0.3); a part's own class scales it per vertex. */
const MERGED_ENV_CLASS = 'unitDielectric';

/** One role mesh handed to the merge, with the material it would have drawn with. */
export interface RolePart {
  readonly mesh: THREE.SkinnedMesh;
  /** The part's final material (the surface clone). */
  readonly material: THREE.MeshStandardMaterial;
}

export interface MergedTeam {
  readonly mesh: THREE.SkinnedMesh;
  readonly material: THREE.MeshStandardMaterial;
  readonly geometry: THREE.BufferGeometry;
}

const COMMON = ['position', 'normal', 'skinIndex', 'skinWeight'] as const;

/** Why `parts` cannot be merged, or null when they can. Pure: reads, never writes. */
export function mergeRefusal(parts: readonly RolePart[]): string | null {
  if (parts.length < 2) return 'fewer than two skinned role meshes';
  const first = parts[0].mesh;
  for (const { mesh, material } of parts) {
    if (!mesh.isSkinnedMesh) return 'a part is not skinned';
    if (mesh.parent !== first.parent) return 'parts have different parents';
    if (mesh.skeleton !== first.skeleton) return 'parts do not share one skeleton';
    if (!mesh.bindMatrix.equals(first.bindMatrix)) return 'parts have different bind matrices';
    if (!isIdentity(mesh)) return 'a part has a local transform';
    if (!mesh.geometry.index !== !first.geometry.index) return 'indexed and non-indexed parts';
    for (const name of COMMON) if (!mesh.geometry.getAttribute(name)) return `a part has no ${name}`;
    if (material.roughnessMap || material.metalnessMap) return 'a part carries a roughness or metalness map';
    if (material.normalMap || material.aoMap || material.emissiveMap || material.alphaMap) return 'a part carries a map the merge does not bake';
    if (Array.isArray(mesh.material)) return 'a part has a material array';
    if (mesh.geometry.groups.length > 0) return 'a part has geometry groups';
  }
  return null;
}

function isIdentity(o: THREE.Object3D): boolean {
  return (
    o.position.lengthSq() === 0 &&
    Math.abs(o.quaternion.w - 1) < 1e-9 &&
    o.scale.x === 1 &&
    o.scale.y === 1 &&
    o.scale.z === 1
  );
}

/** The environment intensity a part wants over the merged material's own (`MERGED_ENV_CLASS`'s). 1 when no part is tagged (no environment). */
function envMultOf(envClass: string | null): number {
  if (envClass === null) return 1;
  return envSpecFor(envClass).intensity / envSpecFor(MERGED_ENV_CLASS).intensity;
}

/**
 * Merges `parts` into one skinned mesh in `parts[0]`'s place and returns it. The caller owns the disposal of the originals' geometries
 * and materials (this does not dispose them) and removes the originals from the scene (this does).
 *
 * `base` is the team's textured base material when any part samples the bake (its map, colour space and filtering are kept by
 * cloning it), or null for a team of ramp parts only.
 */
export function mergeRoleMeshes(parts: readonly RolePart[], base: THREE.MeshStandardMaterial | null): MergedTeam {
  const refusal = mergeRefusal(parts);
  if (refusal !== null) throw new Error(`role-merge: ${refusal}`);
  const first = parts[0].mesh;
  const total = parts.reduce((n, p) => n + p.mesh.geometry.getAttribute('position').count, 0);
  const indexed = parts[0].mesh.geometry.index !== null;
  const indexTotal = indexed ? parts.reduce((n, p) => n + (p.mesh.geometry.index?.count ?? 0), 0) : 0;

  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const skinIndex = new Uint16Array(total * 4);
  const skinWeight = new Float32Array(total * 4);
  const color = new Float32Array(total * 3);
  const look = new Float32Array(total * 4);
  const glint = new Float32Array(total);
  const index = indexed ? (total > 65535 ? new Uint32Array(indexTotal) : new Uint16Array(indexTotal)) : null;

  let v = 0;
  let ix = 0;
  let anyMap = false;
  let anyGlint = false;
  let anyEnv = false;
  let anyRim: ReturnType<typeof rimFlavourOf> | null = null;
  for (const { mesh, material } of parts) {
    const g = mesh.geometry;
    const n = g.getAttribute('position').count;
    copyAttr(g.getAttribute('position'), position, v, 3);
    copyAttr(g.getAttribute('normal'), normal, v, 3);
    copyAttr(g.getAttribute('skinIndex'), skinIndex, v, 4);
    copyAttr(g.getAttribute('skinWeight'), skinWeight, v, 4);
    const uvAttr = g.getAttribute('uv');
    const mapped = !!material.map && !!uvAttr;
    if (uvAttr) copyAttr(uvAttr, uv, v, 2);
    const s = surfaceLookOf(material);
    const envMult = envMultOf(s.envClass);
    const glints = isSunGlintMaterial(material);
    if (mapped) anyMap = true;
    if (glints) anyGlint = true;
    if (s.envClass !== null) anyEnv = true;
    if (isRainRimMaterial(material)) anyRim = rimFlavourOf(material);
    for (let i = 0; i < n; i++) {
      const c = (v + i) * 3;
      color[c] = material.color.r;
      color[c + 1] = material.color.g;
      color[c + 2] = material.color.b;
      const l = (v + i) * 4;
      look[l] = s.roughness;
      look[l + 1] = s.metalness;
      look[l + 2] = envMult;
      look[l + 3] = mapped ? 1 : 0;
      glint[v + i] = glints ? 1 : 0;
    }
    if (index && g.index) {
      for (let i = 0; i < g.index.count; i++) index[ix + i] = g.index.getX(i) + v;
      ix += g.index.count;
    }
    v += n;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geometry.setAttribute(ROLE_LOOK_ATTRIBUTE, new THREE.BufferAttribute(look, 4));
  geometry.setAttribute(ROLE_GLINT_ATTRIBUTE, new THREE.BufferAttribute(glint, 1));
  if (index) geometry.setIndex(new THREE.BufferAttribute(index, 1));

  const material = anyMap && base ? base.clone() : new THREE.MeshStandardMaterial();
  material.map = anyMap && base ? base.map : null;
  material.color.setRGB(1, 1, 1);
  material.vertexColors = true;
  // Today's values, which the `unit-surface` layer shows when it turns the pass off (`mergedSurfaceOn`).
  material.roughness = WORLD_ROUGHNESS;
  material.metalness = 0;
  material.metalnessMap = null;
  material.roughnessMap = null;
  material.envMapIntensity = 0;
  if (anyEnv) material.userData = { ...material.userData, [ENV_USERDATA_KEY]: MERGED_ENV_CLASS };
  installRoleMerge(material);
  if (anyRim) applyRainRim(material, anyRim);
  if (anyGlint) applySunGlint(material);

  const merged = new THREE.SkinnedMesh(geometry, material);
  merged.name = 'team_merged';
  // Which parts went in, and how many triangles each brought (a part's own mesh is gone; this is how a test or a probe still reads it).
  merged.userData = {
    rl_merged_parts: parts.map((p) => p.mesh.name),
    rl_merged_tris: Object.fromEntries(parts.map((p) => [p.mesh.name, (p.mesh.geometry.index?.count ?? 0) / 3])),
  };
  merged.castShadow = true;
  merged.receiveShadow = true;
  merged.renderOrder = first.renderOrder;
  merged.frustumCulled = first.frustumCulled;
  const parent = first.parent;
  if (parent) {
    parent.add(merged);
    for (const p of parts) parent.remove(p.mesh);
  }
  merged.bind(first.skeleton, first.bindMatrix);
  return { mesh: merged, material, geometry };
}

function copyAttr(src: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, dst: ArrayLike<number> & { [i: number]: number }, at: number, size: number): void {
  for (let i = 0; i < src.count; i++) for (let k = 0; k < size; k++) dst[(at + i) * size + k] = src.getComponent(i, k);
}

/** The GLSL the merged material's one hook splices in. Exported for the tests. */
export const ROLE_MERGE_VERTEX_DECL = `attribute vec4 rlLook;
attribute float rlGlint;
varying vec4 vRlLook;
varying float vRlGlint;`;
export const ROLE_MERGE_FRAGMENT_DECL = `varying vec4 vRlLook;
varying float vRlGlint;
uniform float uRlSurfOn;`;

/** The fragment patch: per-vertex roughness, metalness, map mix and environment intensity. */
export function patchRoleMergeFragment(fs: string): string {
  let out = replaceOnce(fs, '#include <common>', `#include <common>\n${ROLE_MERGE_FRAGMENT_DECL}`);
  out = replaceOnce(
    out,
    '#include <map_fragment>',
    `#ifdef USE_MAP
  vec4 rlSampled = texture2D( map, vMapUv );
  diffuseColor *= mix( vec4( 1.0 ), rlSampled, vRlLook.w );
#endif`
  );
  out = replaceOnce(out, '#include <roughnessmap_fragment>', 'float roughnessFactor = mix( roughness, vRlLook.x, uRlSurfOn );');
  out = replaceOnce(out, '#include <metalnessmap_fragment>', 'float metalnessFactor = mix( metalness, vRlLook.y, uRlSurfOn );');
  out = replaceOnce(
    out,
    '#include <lights_fragment_maps>',
    `#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse )
  iblIrradiance *= vRlLook.z;
#endif
#if defined( RE_IndirectSpecular )
  radiance *= vRlLook.z;
#endif`
  );
  return out;
}

/** The vertex patch: pass the per-vertex look to the fragment stage. */
export function patchRoleMergeVertex(vs: string): string {
  const declared = replaceOnce(vs, '#include <common>', `#include <common>\n${ROLE_MERGE_VERTEX_DECL}`);
  return replaceOnce(declared, '#include <color_vertex>', '#include <color_vertex>\n  vRlLook = rlLook;\n  vRlGlint = rlGlint;');
}

function replaceOnce(src: string, find: string, by: string): string {
  const at = src.indexOf(find);
  if (at < 0) throw new Error(`role-merge: the shader has no "${find}" to patch (three changed its chunks?)`);
  return src.slice(0, at) + by + src.slice(at + find.length);
}

const hooked = new WeakSet<THREE.Material>();

function installRoleMerge(mat: THREE.MeshStandardMaterial): void {
  if (hooked.has(mat)) return;
  const prior = mat.onBeforeCompile;
  const baseKey = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${baseKey}|${ROLE_MERGE_PROGRAM_KEY}`;
  mat.onBeforeCompile = (shader, renderer) => {
    prior.call(mat, shader, renderer);
    shader.uniforms.uRlSurfOn = mergedSurfaceOn;
    shader.vertexShader = patchRoleMergeVertex(shader.vertexShader);
    shader.fragmentShader = patchRoleMergeFragment(shader.fragmentShader);
  };
  mat.userData = { ...mat.userData, [ROLE_MERGE_USERDATA_KEY]: true };
  hooked.add(mat);
  mat.needsUpdate = true;
}

/** True for a material a merge made (or a clone of one). */
export function isRoleMergeMaterial(mat: THREE.Material): boolean {
  return (mat.userData as Record<string, unknown>)[ROLE_MERGE_USERDATA_KEY] === true;
}

/**
 * A clone cut from `source` keeps what `source` carries: `Material.clone` copies `userData` and `vertexColors` but drops
 * `onBeforeCompile`, which a merged team cannot draw without. Re-hooked here; a no-op for any other material and for a clone that
 * already carries the hook. Call it BEFORE the glint carry, as `installRoleMerge` is the first hook of the chain.
 */
export function carryRoleMerge(clone: THREE.Material, source: THREE.Material): void {
  if (!isRoleMergeMaterial(source) || hooked.has(clone)) return;
  const std = clone as THREE.MeshStandardMaterial;
  if (!std.isMeshStandardMaterial) return;
  installRoleMerge(std);
}
