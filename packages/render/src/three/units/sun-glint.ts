/**
 * Sun glint on unit metal and glass (GH-1361, slice 1: technique G).
 *
 * The orthographic camera and the side sun fix the half-vector H between them for every pixel, so a surface mirrors the sun to the
 * viewer only where its NORMAL is near H, whatever its screen position. The physical GGX lobe on `glass` (roughness 0.2) and
 * `gunmetal` (0.42) is both narrow and low (peak under 1.0 at battle zoom), so nothing reads. G adds ONE extra, wider lobe on
 * the sun's DIRECT light for those two surface classes only:
 *
 *     directSpecular += directLight.color * gain * smoothstep(cosCone, mix(cosCone, 1, 0.6), n.h) * step(0, n.l)
 *
 * with `h = normalize(sunDirection + viewDirection)`. It decouples the highlight's width (a ~10 degree cone) from its peak (an HDR
 * gain, `HDR_GAINS.sunGlint`, so it crosses the bloom threshold on `high`, and ACES clips it to a small bright point on `medium` and
 * `low`, where there is no bloom).
 *
 * **Shadowed by construction.** `directLight.color` already carries the sun's shadow (three multiplies it in
 * `lights_fragment_begin` before `RE_Direct`), and the colour is the preset's sun colour at the rain's `RAIN_SUN_SCALE` under rain. No
 * colour is written here, so there is no hex and no palette key to name: the gain is a pure number in `hdr-gains.ts`.
 *
 * **Which surfaces.** `SUN_GLINT_CLASSES`: the `glass` and `gunmetal` classes of `unit-surface.ts`, applied where
 * `surfaceMaterialFor` cuts the clone. That is every vehicle metal and glass node and every infantry weapon (lead ruling D2). It is
 * NOT applied to `armour`, `plate`, `rubber`, cloth, buildings, props or the swarm drone batch (one `unitDielectric` material), nor to
 * the support helicopter, which `support-aircraft.ts` builds with `SUPPORT_SURFACES`, a table whose clones carry no glint (ruling D7); the
 * main tanks have no glass node, so their optics stay metal (D8).
 *
 * **Corpses do not glint.** A settled wreck keeps its live weapon materials on explored-but-unseen ground, where the fog pass dims only
 * 0.4 before bloom and a glint of about 4 would still bloom through the shroud. `stripSunGlint` (called by `pushMeshWreck`, the one
 * entry every settled corpse and ragdoll passes) swaps each glint material for a memoised twin that runs the SAME hook chain (so a
 * rain rim, a mark, a wounded floor all stay) with its glint gain bound to a constant 0. Living units are drawn only where visible.
 * GH-2869: a killed figure is stripped at the KILL (`beginMeshDeath`), not first at the settle: a falling weapon swings through every
 * angle, and one lined up with the sun bloomed mid-fall. A death-fade clone cut from a stripped twin stays dead (`carrySunGlint`).
 *
 * **The sun.** The unit programs light with the sun as their only `DirectionalLight` (`lighting.ts`; the muzzle-flash lights are point
 * lights), so the term is restricted to the directional loop and, in the shader, to the light whose direction IS
 * `directionalLights[0]`'s. The sun is the only shadow caster, so three's light sort puts it first.
 *
 * **Compile-time variant.** A glint clone carries its own `customProgramCacheKey` segment (`SUN_GLINT_PROGRAM_KEY`) and chains
 * whatever `onBeforeCompile` it already has, the `applyRainRim` shape. `Material.clone()` drops the hook and the key, so
 * `carrySunGlint` re-applies it at every clone site that carries `carryTeamMark` (a scar, a running-gear clone, a death fade). A
 * wounded copy chains its source's hook itself (`wounded-read.ts`).
 *
 * **The flag.** ONE module flag (`passOn`) and ONE pair of shared uniforms, handed to every glint program. `setSunGlintPass` is the
 * `glint` debug layer; `stepSunGlint` is the per-frame write (ThreeRenderer, every frame) and CONSULTS the flag, so a hide holds
 * across a repaint however many writers there are.
 *
 * **Slice 2.** The glint on a rain map's ripple rings reads this same flag (`sunGlintPassOn`, in `ThreeRenderer.writeGlitterGain`); it is
 * the sky's light, not the sun's, a separate term in `terrain/mesh.ts` with its mirror in `terrain/wet-shading.ts`. The WebGPU twin of G is not built either: the segment is declared in
 * `UNIT_HOOK_SEGMENTS` with no node term, so the node census names it (`rl-unit: rl-sun-glint`) rather than hiding it.
 *
 * **The barrel tier (GH-2158, decided 8 Dec 2026: option B with D, on vehicle `gunmetal` only).** A straight tube lined up with the
 * fixed half-vector glints along its whole length, so the D5 "small bloomed point" became a full-length white rod at zoom 3 that read
 * as a tracer. A vehicle's `gunmetal` clone (`surfaceMaterialFor(..., { vehicle: true })`) is cut as the `barrel` tier: its own pair
 * of shared uniforms, a 6-degree cone (`SUN_GLINT_BARREL_CONE_DEG`) at `HDR_GAINS.sunGlintBarrel` 0.45, so a lined-up barrel draws a
 * thin line, like the hard-sun photograph in the issue, instead of a rod. Measured (Metal, z3, facing 0.375): the Lavi's pre-bloom
 * peak 4.56 -> 1.49, a one-pixel line along the tube top at 1.07-1.32; the Eitan 3.92 -> 0.98. `glass` and every
 * infantry weapon stay the `point` tier (10 degrees, gain 2). The tier rides `userData` (`SUN_GLINT_TIER_KEY`), which
 * `Material.clone()` copies, so `carrySunGlint` re-binds a scar, running-gear or death-fade clone to the SAME tier. The GLSL is one
 * string for both tiers (only the uniform objects differ), so the tier adds no program key and no program.
 *
 * **The tube tier (GH-3125: the infantry `tube` role).** The same white rod on bare steel a man carries: the RPG Team's tube, the
 * Machine-Gun Team's barrel. A team is ONE merged material (`role-merge.ts`), so it has one cone; what a part carries per vertex is
 * `rlGlint`, a factor on the gain. The `tube` ROLE (`mesh-role.ts`) is cut as the `tube` tier: the point tier's 10-degree cone at
 * `HDR_GAINS.sunGlintTube` 0.45. Unmerged it binds its own pair of shared uniforms; merged, its vertices carry
 * `sunGlintMergeShare`, 0.45 / 2 = 0.225, against the weapon's 1. No new GLSL, program key or program on either path.
 * WHAT IT BUYS, and what it does not (the survey's reading on an ideal straight tube, glint alone = gain x the sun's 2.6 x the lobe;
 * `sun-glint-tube.test.ts`): the glint's peak falls from 5.20 to 1.17, the vehicles' own, so the bloom that fattened the line into a
 * rod goes. The steel's own shading adds to it (about 0.6 on the Lavi's barrel), so the line's core is still near white. And the cone
 * is unchanged, so the line is nearly as WIDE and as OFTEN there: the strip over 1.0 is 13% of the tube's diameter at its widest
 * (16% as `weapon`; 8% on a 6-degree cone), at 13.8% of facings (16.9%; 8.3%). The vehicles' 6 degrees needs a second value per
 * vertex, which changes every merged team's program text; not built. Computed, never photographed: no file carries the role yet.
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type * as THREE from 'three';
import { isTwin, type HasUserData } from '../twin-identity';
import { HDR_GAINS } from './hdr-gains';
import type { SurfaceClass } from './unit-surface';

/** The program-key segment of a glint clone. */
export const SUN_GLINT_PROGRAM_KEY = 'rl-sun-glint';
/** The `userData` mark of a glint material (`Material.clone` copies `userData`, so a clone knows what its source was). */
export const SUN_GLINT_USERDATA_KEY = 'rlSunGlint';

/** The surface classes that glint. A literal list: the selection test pins it against every class. */
export const SUN_GLINT_CLASSES: ReadonlySet<SurfaceClass> = new Set<SurfaceClass>(['glass', 'gunmetal']);

/** True when a clone of class `cls` takes the lobe. */
export function surfaceGlints(cls: SurfaceClass): boolean {
  return SUN_GLINT_CLASSES.has(cls);
}

/**
 * The glint tiers: `point` (glass and infantry weapons, D5), `barrel` (a vehicle's gunmetal, GH-2158) and `tube` (a figure's
 * `tube` role, GH-3125: the point tier's cone at a lower gain).
 */
export type SunGlintTier = 'point' | 'barrel' | 'tube';
/** Every tier, in the order the per-frame write walks them. */
export const SUN_GLINT_TIERS: readonly SunGlintTier[] = ['point', 'barrel', 'tube'];
/** The `userData` key naming a glint material's tier; absent means `point`. */
export const SUN_GLINT_TIER_KEY = 'rlSunGlintTier';

/** The cone's half-angle, degrees (ruling D5: "about 10 degrees"). The lobe is 1 inside `SUN_GLINT_INNER` of it and 0 beyond. */
export const SUN_GLINT_CONE_DEG = 10;
/** `cos(SUN_GLINT_CONE_DEG)`: the n.h at which the lobe starts to rise. */
export const SUN_GLINT_COS = Math.cos((SUN_GLINT_CONE_DEG * Math.PI) / 180);
/** GH-2158: the barrel tier's half-angle, degrees (option B). */
export const SUN_GLINT_BARREL_CONE_DEG = 6;
/** `cos(SUN_GLINT_BARREL_CONE_DEG)`. */
export const SUN_GLINT_BARREL_COS = Math.cos((SUN_GLINT_BARREL_CONE_DEG * Math.PI) / 180);
/** The smoothstep's upper edge is `mix(cosCone, 1, SUN_GLINT_INNER)`. */
export const SUN_GLINT_INNER = 0.6;

function smoothstep(lo: number, hi: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/**
 * The TS mirror of the shader's lobe, a factor in [0, 1] on the gain: `smoothstep(cos, mix(cos, 1, inner), saturate(n.h))`, and 0 on
 * the far side of the light (`n.l <= 0`; the GLSL's `step(0.0, nl)` is 1 AT zero, matching `nDotL >= 0`).
 */
export function sunGlintLobe(nDotH: number, nDotL: number, cosCone = SUN_GLINT_COS): number {
  if (nDotL < 0) return 0;
  const nh = Math.min(1, Math.max(0, nDotH));
  return smoothstep(cosCone, cosCone + (1 - cosCone) * SUN_GLINT_INNER, nh);
}

/** The lobe added to `directSpecular` at one fragment, as a multiple of the sun's (shadowed) colour. */
export function sunGlintAdd(nDotH: number, nDotL: number, gain: number, cosCone = SUN_GLINT_COS): number {
  return gain * sunGlintLobe(nDotH, nDotL, cosCone);
}

/** The declarations and the wrapper, spliced after `#include <lights_physical_pars_fragment>`. */
export const SUN_GLINT_GLSL = /* glsl */ `
uniform float uGlintGain;
uniform float uGlintCos;
void RE_Direct_Glint( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#if NUM_DIR_LIGHTS > 0
  if ( all( equal( directLight.direction, directionalLights[ 0 ].direction ) ) ) {
    vec3 rlGlintH = normalize( directLight.direction + geometryViewDir );
    float rlGlintNH = saturate( dot( geometryNormal, rlGlintH ) );
    float rlGlintLobe = smoothstep( uGlintCos, mix( uGlintCos, 1.0, ${SUN_GLINT_INNER.toFixed(1)} ), rlGlintNH );
    reflectedLight.directSpecular += directLight.color * ( uGlintGain * rlGlintLobe * step( 0.0, dot( geometryNormal, directLight.direction ) ) );
  }
#endif
}
#undef RE_Direct
#define RE_Direct RE_Direct_Glint
`;

const ANCHOR = '#include <lights_physical_pars_fragment>';
/** The lobe's gain term in `SUN_GLINT_GLSL`, and what a merged team's patch makes of it (`vRlGlint`: 1 on a glint part, 0 on cloth). */
export const GLINT_LOBE_TERM = '( uGlintGain * rlGlintLobe';
export const GLINT_LOBE_TERM_MASKED = '( uGlintGain * vRlGlint * rlGlintLobe';

function replaceOnce(src: string, find: string, by: string): string {
  const at = src.indexOf(find);
  if (at < 0) throw new Error(`sun-glint: the shader has no "${find}" to patch (three changed its chunks?)`);
  return src.slice(0, at) + by + src.slice(at + find.length);
}

/** The glint patch of a meshphysical fragment shader. */
export function patchSunGlint(fragmentShader: string): string {
  // GH-2066: a merged team's one material (`role-merge.ts`) declares `vRlGlint`, a per-vertex 0/1 mask of the parts that glint
  // (the weapon and metal, never the cloth), and the lobe is scaled by it. A shader without it is exactly today's.
  // `replaceOnce` THROWS when the lobe's term is not where this expects it: a silent no-op here would draw every merged part's glint
  // at full gain (the cloth too), which no compile error and no draw-call count would show.
  const glsl = fragmentShader.includes('vRlGlint') ? replaceOnce(SUN_GLINT_GLSL, GLINT_LOBE_TERM, GLINT_LOBE_TERM_MASKED) : SUN_GLINT_GLSL;
  return replaceOnce(fragmentShader, ANCHOR, `${ANCHOR}\n${glsl}`);
}

export interface SunGlintUniforms {
  readonly gain: { value: number };
  readonly cos: { value: number };
}

let passOn = true;
/** Each tier's gain and cone: the numbers the per-frame write puts in its uniforms while the layer shows. */
const TIER_NUMBERS: Readonly<Record<SunGlintTier, { gain: () => number; cos: number }>> = {
  point: { gain: () => HDR_GAINS.sunGlint, cos: SUN_GLINT_COS },
  barrel: { gain: () => HDR_GAINS.sunGlintBarrel, cos: SUN_GLINT_BARREL_COS },
  tube: { gain: () => HDR_GAINS.sunGlintTube, cos: SUN_GLINT_COS },
};
const shared: Readonly<Record<SunGlintTier, SunGlintUniforms>> = {
  point: { gain: { value: HDR_GAINS.sunGlint }, cos: { value: SUN_GLINT_COS } },
  barrel: { gain: { value: HDR_GAINS.sunGlintBarrel }, cos: { value: SUN_GLINT_BARREL_COS } },
  tube: { gain: { value: HDR_GAINS.sunGlintTube }, cos: { value: SUN_GLINT_COS } },
};

/** The one set of uniform objects every glint program of `tier` is handed. */
export function sunGlintUniforms(tier: SunGlintTier = 'point'): SunGlintUniforms {
  return shared[tier];
}

/** What a `tier` shader reads now: the gain is 0 while the `glint` layer is hidden. */
export function sunGlintGainNow(tier: SunGlintTier = 'point'): number {
  return passOn ? TIER_NUMBERS[tier].gain() : 0;
}

/** The per-frame write, every tier. It CONSULTS the flag, so no other writer can turn a hidden glint back on. */
export function stepSunGlint(): void {
  for (const tier of SUN_GLINT_TIERS) {
    shared[tier].gain.value = sunGlintGainNow(tier);
    shared[tier].cos.value = TIER_NUMBERS[tier].cos;
  }
}

/** The tier a glint material was made as (read from `userData`, which a clone copies). */
export function sunGlintTierOf(mat: THREE.Material): SunGlintTier {
  const tier = (mat.userData as Record<string, unknown>)[SUN_GLINT_TIER_KEY];
  return tier === 'barrel' || tier === 'tube' ? tier : 'point';
}

/**
 * GH-3125: what one part of a MERGED team writes into `rlGlint`, the per-vertex factor on the merged material's gain (which is the
 * point tier's): 0 for a part that does not glint, 1 for a point-tier part, and the tube tier's share of the point gain
 * (`sunGlintTube / sunGlint`). The merged material has ONE cone, so a part whose tier has another (a vehicle's `barrel`, which
 * never reaches a merge) THROWS: a silent 1 there would draw it at the point gain.
 */
export function sunGlintMergeShare(mat: THREE.Material): number {
  if (!isSunGlintMaterial(mat)) return 0;
  const tier = sunGlintTierOf(mat);
  if (tier === 'point') return 1;
  if (TIER_NUMBERS[tier].cos !== TIER_NUMBERS.point.cos) {
    throw new Error(`sun-glint: a part of the ${tier} tier cannot ride a merged material (its cone is not the point tier's)`);
  }
  return TIER_NUMBERS[tier].gain() / TIER_NUMBERS.point.gain();
}

/** The `glint` debug layer: the lobe on (true) or off (false). Idempotent both ways. */
export function setSunGlintPass(on: boolean): void {
  passOn = on;
  stepSunGlint();
}

/** Whether the layer shows the glint (the flag). */
export function sunGlintPassOn(): boolean {
  return passOn;
}

/** The materials whose compile hook IS the glint patch (identity, not the key: a running-gear clone's key can name glint while its hook does not). */
const hooked = new WeakSet<THREE.Material>();

function install(mat: THREE.MeshStandardMaterial, addKey: boolean): void {
  const prior = mat.onBeforeCompile;
  if (addKey) {
    const baseKey = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => `${baseKey}|${SUN_GLINT_PROGRAM_KEY}`;
  }
  const tier = sunGlintTierOf(mat);
  mat.onBeforeCompile = (shader, renderer) => {
    prior.call(mat, shader, renderer);
    const u = sunGlintUniforms(tier);
    shader.uniforms.uGlintGain = u.gain;
    shader.uniforms.uGlintCos = u.cos;
    shader.fragmentShader = patchSunGlint(shader.fragmentShader);
  };
  mat.userData = { ...mat.userData, [SUN_GLINT_USERDATA_KEY]: true };
  hooked.add(mat);
  mat.needsUpdate = true;
}

/**
 * Makes `mat` a glint material of `tier`: its fragment shader gains the lobe, its program its own cache key, and the compile hook it
 * already has (if any) still runs first. Idempotent (a second call, whatever its tier, changes nothing). `mat` must be a standard /
 * physical material.
 */
export function applySunGlint(mat: THREE.MeshStandardMaterial, tier: SunGlintTier = 'point'): void {
  if (hooked.has(mat)) return;
  if (tier !== 'point') mat.userData = { ...mat.userData, [SUN_GLINT_TIER_KEY]: tier };
  install(mat, !mat.customProgramCacheKey().includes(SUN_GLINT_PROGRAM_KEY));
}

/** True for a material `applySunGlint` made (or a clone of one: `Material.clone` copies the `userData` mark). */
export function isSunGlintMaterial(mat: THREE.Material): boolean {
  return (mat.userData as Record<string, unknown>)[SUN_GLINT_USERDATA_KEY] === true;
}

/**
 * A clone cut from `source`: keep what `source` carries. `Material.clone()` copies `userData` but drops `onBeforeCompile` (and
 * the program key, unless the clone's own code read it from the source, as the running gear's does), so a clone whose source was a
 * glint material is re-hooked here, AFTER the clone's own hook (which it chains), and the key is added only when it does not
 * already name glint. A no-op for an ordinary material and for a clone that already carries the patch.
 */
export function carrySunGlint(clone: THREE.Material, source: THREE.Material): void {
  if (!isSunGlintMaterial(source) || hooked.has(clone)) return;
  const std = clone as THREE.MeshStandardMaterial;
  if (!std.isMeshStandardMaterial) return;
  install(std, !std.customProgramCacheKey().includes(SUN_GLINT_PROGRAM_KEY));
  // GH-2869: a clone cut from a corpse's twin (a death fade of a figure stripped at the kill) stays a corpse: its gain is the
  // constant 0, not the live pair the install just bound. Note `carryTeamMark` finds its source by identity, so a fade cut from
  // a twin would lose a team mark; harmless today, since only vehicles carry a mark and no vehicle reaches `beginMeshDeath`.
  if (deadTwins.has(source)) bindDead(std);
}

/** The constant-zero gain a corpse's twin is bound to. */
const deadGain: { value: number } = { value: 0 };
const twinOf = new WeakMap<THREE.Material, THREE.Material>();
const deadTwins = new WeakSet<THREE.Material>();

/** Chains `mat`'s compile hook so its glint gain is the constant 0, and marks it a corpse material. */
function bindDead(mat: THREE.Material): void {
  const prior = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prior.call(mat, shader, renderer);
    shader.uniforms.uGlintGain = deadGain;
  };
  deadTwins.add(mat);
}

/** True for a material that draws with the glint gain held at 0: a corpse's twin, or a clone `carrySunGlint` cut from one. */
export function isDeadSunGlintMaterial(mat: THREE.Material): boolean {
  return deadTwins.has(mat);
}

/** The material a corpse draws with: `mat`'s twin, whose glint gain is a constant 0 (everything else `mat` does it still does). */
export function deadSunGlintMaterial(mat: THREE.Material): THREE.Material {
  // GH-2869: a node twin copies its legacy `userData` (so it reads as a glint material) but has no glint term to strip
  // (`UNIT_SEGMENTS_WITHOUT_NODE_TERM`), and a clone of it would drop the hidden legacy record a later death fade reads.
  if (isTwin(mat as HasUserData)) return mat;
  if (!isSunGlintMaterial(mat) || deadTwins.has(mat)) return mat;
  const hit = twinOf.get(mat);
  if (hit) return hit;
  const src = mat as THREE.MeshStandardMaterial;
  const twin = src.clone();
  twin.customProgramCacheKey = src.customProgramCacheKey.bind(src);
  twin.onBeforeCompile = (shader, renderer) => src.onBeforeCompile(shader, renderer);
  bindDead(twin);
  hooked.add(twin);
  twinOf.set(mat, twin);
  mat.addEventListener('dispose', () => {
    twinOf.delete(mat);
    twin.dispose();
  });
  return twin;
}

/** Swaps every glint material under `root` for its corpse twin (see the header). Idempotent: a twin is itself marked, and is returned as is. */
export function stripSunGlint(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(deadSunGlintMaterial);
    else mesh.material = deadSunGlintMaterial(mesh.material);
  });
}
