/**
 * GH-1197 P4, GH-1947: the holed clone of a building's material -- the opening, the marks round it and the dark room behind it
 * (design 3a). The shapes and marks are `building-holes-shapes.ts`, written once against `Ops<T>`; the GLSL below is its text.
 *
 * A building takes these only on its FIRST hole: `BuildingHoleMaterials` is minted then, never before, so a map nobody
 * has shot draws its buildings on their band materials, untouched, and binds no new program, material or side.
 *
 * Each holed building owns ONE uniform set (up to `HOLE_CAP` holes: centre + half-width, axis + seed, half-height + shape +
 * soot + spall, crack count + reach + rebar) shared by its colour
 * clones and its depth material, so one write moves every mesh of the building and its shadow. The clone is the band's
 * own material (the template's, or the band's scar clone) cloned, `DoubleSide`, with an `onBeforeCompile` hook that:
 *
 * - **discards** every fragment inside a hole's opening (its shape: ragged, coursed, cut, bay; never a `pitted` hole's),
 *   axial distance under `HOLE_DEPTH_TILES`, so the near wall is cut and never the far one; a face turned off the axis (a roof
 *   slab, a floor) only within `HOLE_SIDE_DEPTH_TILES`, the wall's thickness;
 * - paints the **marks** on what is left: thin `shadow.1` cracks (wedges, or stair-steps on a coursed hole), pits, a rebar
 *   cross, a 0.03 t lip one ramp key darker than the wall, a darker broken spall ring and a radial soot halo (`gunmetal.3`
 *   toward `shadow.1` at the core, not shifted up: a fire's pattern, not a blast's), on the hole's OWN face only: a fragment
 *   whose face (its world position's derivatives) turns past `HOLE_FACE_COS` from the axis takes no mark (the roof behind a
 *   wall breach);
 * - shades **back faces** -- the far walls, floor and roof seen through the hole -- as interior: the wall ramp's
 *   darkest key, 0.6 toward `gunmetal.2`.
 *
 * The same cut is hooked onto the building's `customDepthMaterial`, so the hole cuts the sun's shadow and light falls
 * through it. AO draws through an override material and still sees the wall whole (accepted by the design) -- except on a
 * building that is also cut, whose depth and AO take ONE mask of holes and cut (`buildingMask`, GH-1225).
 *
 * `Material.clone()` drops `onBeforeCompile`, so the hook is put on every clone here, chained after any hook the base
 * already had; the program key is the base's plus `|rl-holes`. The node backend draws the holes through the cut's TSL twin
 * (GH-1225 slice 3, decision L7: `building-cut.node.ts`, reading `holesHookOf`).
 *
 * Positions are WORLD space, not the template's object space (the coordinator's ruling on PR 1221): a standing building
 * never moves or rotates at runtime -- it is placed once and frozen (`freezeStatic`), and its facing is gated
 * (CLAUDE.md, the building-facing rule) -- so its world frame IS its object frame, moved and scaled once. World space
 * also keeps a hole round under the per-building, non-uniform `buildingFitFor` scale, which object space would squash.
 * Anything that later moves a standing root (a P5 sag, say) must move the holes with it.
 */
import * as THREE from 'three';
import type { MaskTerm } from './building-mask';
import { TILE_HASH_MIX, TILE_HASH_MX, TILE_HASH_MY, TILE_HASH_SHIFT_A, TILE_HASH_SHIFT_B } from '../../tile-hash';
import {
  HOLE_BAY_AMP,
  HOLE_BAY_BASE,
  HOLE_BRICK_STEP_TILES,
  HOLE_CAP,
  HOLE_COURSE_JITTER,
  HOLE_COURSE_TILES,
  HOLE_CRACK_ALPHA,
  HOLE_CRACK_LEN_MIN,
  HOLE_CRACK_ROOT_RAD,
  HOLE_CRACKS,
  HOLE_CUT_JITTER_TILES,
  HOLE_DEPTH_TILES,
  HOLE_EDGE_AMP,
  HOLE_EDGE_BASE,
  HOLE_EDGE_CELLS,
  HOLE_EDGE_OCTAVES,
  HOLE_FACE_COS,
  HOLE_SIDE_DEPTH_TILES,
  HOLE_LIP_TILES,
  HOLE_PIT_R_MIN,
  HOLE_PIT_R_SPAN,
  HOLE_PIT_REACH,
  HOLE_PITS_MAX,
  HOLE_PITS_MIN,
  HOLE_PITS_SPAN,
  HOLE_REBAR_HALF_WIDTH,
  HOLE_SALT_COURSE,
  HOLE_SALT_CRACK_ANGLE,
  HOLE_SALT_CRACK_LEN,
  HOLE_SALT_EDGE,
  HOLE_SALT_PIT_ANGLE,
  HOLE_SALT_PIT_N,
  HOLE_SALT_PIT_RADIUS,
  HOLE_SALT_PIT_SIZE,
  HOLE_SALT_SIDE_X,
  HOLE_SALT_SIDE_Y,
  HOLE_SALT_SPALL,
  HOLE_SALT_STREAK,
  HOLE_SOOT_ALPHA,
  HOLE_SOOT_STREAK_AMP,
  HOLE_SOOT_STREAK_BASE,
  HOLE_SPALL_ALPHA,
  HOLE_SPALL_AMP,
  HOLE_SPALL_BASE,
  HOLE_SPALL_TOWARD_CRACK,
  HOLE_STAIR_HALF_WIDTH,
  type Hole,
} from './building-holes';
import { HOLE_FAR } from './building-holes-shapes';

export const HOLES_PROGRAM_KEY = 'rl-holes';
export const HOLES_DEPTH_PROGRAM_KEY = 'rl-holes-depth';

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/** The hook's declarations and functions (both programs). */
export const HOLES_PARS_GLSL = /* glsl */ `
uniform vec4 uRlHoleC[${HOLE_CAP}];
uniform vec4 uRlHoleA[${HOLE_CAP}];
uniform vec4 uRlHoleS[${HOLE_CAP}];
uniform vec4 uRlHoleK[${HOLE_CAP}];
uniform int uRlHoleN;
uniform vec3 uRlLip;
uniform vec3 uRlHalo;
uniform vec3 uRlCrack;
uniform vec3 uRlInterior;
varying vec3 vRlHoleW;
vec4 rlHoleTint;
float rlHoleHash(int xi, int yi) {
  uint h = uint(xi) * ${TILE_HASH_MX}u + uint(yi) * ${TILE_HASH_MY}u;
  h = (h ^ (h >> ${TILE_HASH_SHIFT_A}u)) * ${TILE_HASH_MIX}u;
  h = h ^ (h >> ${TILE_HASH_SHIFT_B}u);
  return float(h >> 8u) / 16777216.0;
}
float rlHoleNoise(float theta, int seed, int salt) {
  float turn = fract(theta / 6.283185307179586);
  float sum = 0.0;
  float norm = 0.0;
  float amp = 1.0;
  for (int o = 0; o < ${HOLE_EDGE_OCTAVES}; o++) {
    int cells = ${HOLE_EDGE_CELLS} << o;
    float u = turn * float(cells);
    int i0 = int(floor(u)) % cells;
    int i1 = (i0 + 1) % cells;
    float fr = u - floor(u);
    float s = fr * fr * (3.0 - 2.0 * fr);
    float a = rlHoleHash(i0, seed * 128 + salt + o);
    float b = rlHoleHash(i1, seed * 128 + salt + o);
    sum += amp * mix(a, b, s);
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}
void rlHoleApply() {
  rlHoleTint = vec4(0.0);
  vec3 rlFn = normalize(cross(dFdx(vRlHoleW), dFdy(vRlHoleW)));
  for (int i = 0; i < ${HOLE_CAP}; i++) {
    if (i >= uRlHoleN) break;
    vec3 c = uRlHoleC[i].xyz;
    float hw = uRlHoleC[i].w;
    vec3 a = uRlHoleA[i].xyz;
    int seed = int(uRlHoleA[i].w + 0.5);
    float hh = uRlHoleS[i].x;
    int shape = int(uRlHoleS[i].y + 0.5);
    float soot = uRlHoleS[i].z;
    float spall = uRlHoleS[i].w;
    int cracks = int(uRlHoleK[i].x + 0.5);
    float crackReach = uRlHoleK[i].y;
    vec3 d = vRlHoleW - c;
    float ax = dot(d, a);
    if (abs(ax) >= ${f(HOLE_DEPTH_TILES)}) continue;
    vec3 hlp = abs(a.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 t = normalize(cross(hlp, a));
    vec3 b = cross(a, t);
    float x = dot(d, t);
    float y = dot(d, b);
    float ext = max(hw, hh);
    float rhoT = length(vec2(x, y));
    if (rhoT >= max(max(soot * 1.1, spall), ext * (1.6 + crackReach))) continue;
    float th = atan(y, x);
    float u = x / hw;
    float v = y / hh;
    float rho = length(vec2(u, v));
    float rdir = rhoT / max(rho, 0.000001);
    float edge = rlHoleNoise(th, seed, ${HOLE_SALT_EDGE});
    bool gone = false;
    float od = ${f(HOLE_FAR)};
    if (shape == 1) {
      float n = ${f(HOLE_EDGE_BASE)} + ${f(HOLE_EDGE_AMP)} * edge;
      gone = rho < n;
      od = (rho - n) * rdir;
    } else if (shape == 4) {
      float u2 = u * u;
      float v2 = v * v;
      float r4 = sqrt(sqrt(u2 * u2 + v2 * v2));
      float n = ${f(HOLE_BAY_BASE)} + ${f(HOLE_BAY_AMP)} * edge;
      gone = r4 < n;
      od = (r4 - n) * rdir;
    } else if (shape == 3) {
      float hx = hw + ${f(HOLE_CUT_JITTER_TILES)} * rlHoleHash(x < 0.0 ? 0 : 1, seed * 128 + ${HOLE_SALT_SIDE_X});
      float hy = hh + ${f(HOLE_CUT_JITTER_TILES)} * rlHoleHash(y < 0.0 ? 0 : 1, seed * 128 + ${HOLE_SALT_SIDE_Y});
      float dx = abs(x) - hx;
      float dy = abs(y) - hy;
      gone = dx < 0.0 && dy < 0.0;
      od = length(vec2(max(dx, 0.0), max(dy, 0.0)));
    } else if (shape == 2) {
      float j = floor(y / ${f(HOLE_COURSE_TILES)});
      float yc = (j + 0.5) * ${f(HOLE_COURSE_TILES)};
      bool inRange = abs(yc) < hh;
      float yn = yc / hh;
      float ell = hw * sqrt(max(1.0 - yn * yn, 0.0));
      int jc = int(clamp(j, -15.0, 15.0)) + 16;
      float jit = (rlHoleHash(jc, seed * 128 + ${HOLE_SALT_COURSE}) - 0.5) * ${f(HOLE_COURSE_JITTER)};
      float wq = max(${f(HOLE_BRICK_STEP_TILES)} * floor(ell / ${f(HOLE_BRICK_STEP_TILES)} + 0.5 + jit), ${f(HOLE_BRICK_STEP_TILES)});
      gone = inRange && abs(x) < wq;
      float dxe = inRange ? abs(x) - wq : -1.0;
      float dye = abs(y) - hh;
      od = length(vec2(max(dxe, 0.0), max(dye, 0.0)));
    }
    bool onFace = abs(dot(rlFn, a)) >= ${f(HOLE_FACE_COS)};
    if (gone && (onFace || abs(ax) < ${f(HOLE_SIDE_DEPTH_TILES)})) discard;
    if (!onFace) continue;
    od = max(od, 0.0);
    float mark = 0.0;
    for (int k = 0; k < ${HOLE_CRACKS}; k++) {
      if (k >= cracks) break;
      float lenH = rlHoleHash(k, seed * 128 + ${HOLE_SALT_CRACK_LEN});
      float reachLen = crackReach * ext;
      if (shape != 2) {
        float ang = rlHoleHash(k, seed * 128 + ${HOLE_SALT_CRACK_ANGLE}) * 6.283185307179586;
        float len = max(reachLen * (${f(HOLE_CRACK_LEN_MIN)} + ${f(1 - HOLE_CRACK_LEN_MIN)} * lenH), 0.0001);
        float s = od / len;
        float raw = abs(th - ang);
        float dth = raw - 6.283185307179586 * floor(raw / 6.283185307179586);
        if (dth > 3.141592653589793) dth = 6.283185307179586 - dth;
        if (s <= 1.0 && dth < ${f(HOLE_CRACK_ROOT_RAD)} * (1.0 - s)) mark = 1.0;
      } else {
        float sx = (k % 2 == 0) ? 1.0 : -1.0;
        float sy = ((k % 4) / 2 == 0) ? 1.0 : -1.0;
        float qx0 = (x - hw * sx) * sx;
        float qy0 = (y - hh * sy) * sy;
        float qx = k >= 4 ? qy0 : qx0;
        float qy = k >= 4 ? qx0 : qy0;
        float ls = max(reachLen * 0.25 * (0.7 + 0.3 * lenH), 0.0001);
        float ls2 = ls * 2.0;
        float w = ${f(HOLE_STAIR_HALF_WIDTH)};
        if (abs(qy) < w && qx >= 0.0 && qx <= ls) mark = 1.0;
        if (abs(qx - ls) < w && qy >= 0.0 && qy <= ls) mark = 1.0;
        if (abs(qy - ls) < w && qx >= ls && qx <= ls2) mark = 1.0;
        if (abs(qx - ls2) < w && qy >= ls && qy <= ls2) mark = 1.0;
      }
    }
    if (uRlHoleK[i].z > 0.5 && ((abs(y) < ${f(HOLE_REBAR_HALF_WIDTH)} && abs(x) < spall) || (abs(x) < ${f(HOLE_REBAR_HALF_WIDTH)} && abs(y) < spall))) mark = 1.0;
    if (shape == 0) {
      int pitN = ${HOLE_PITS_MIN} + int(floor(rlHoleHash(0, seed * 128 + ${HOLE_SALT_PIT_N}) * ${f(HOLE_PITS_SPAN)}));
      for (int k = 0; k < ${HOLE_PITS_MAX}; k++) {
        if (k >= pitN) break;
        float pa = rlHoleHash(k, seed * 128 + ${HOLE_SALT_PIT_ANGLE}) * 6.283185307179586;
        float pr = soot * ${f(HOLE_PIT_REACH)} * sqrt(rlHoleHash(k, seed * 128 + ${HOLE_SALT_PIT_RADIUS}));
        float size = soot * (${f(HOLE_PIT_R_MIN)} + ${f(HOLE_PIT_R_SPAN)} * rlHoleHash(k, seed * 128 + ${HOLE_SALT_PIT_SIZE}));
        if (length(vec2(x - pr * cos(pa), y - pr * sin(pa))) < size) mark = 1.0;
      }
    }
    if (mark > 0.5 && rlHoleTint.a < ${f(HOLE_CRACK_ALPHA)}) rlHoleTint = vec4(uRlCrack, ${f(HOLE_CRACK_ALPHA)});
    if (od < ${f(HOLE_LIP_TILES)}) rlHoleTint = vec4(uRlLip, 1.0);
    float spallEdge = spall * (${f(HOLE_SPALL_BASE)} + ${f(HOLE_SPALL_AMP)} * rlHoleNoise(th, seed, ${HOLE_SALT_SPALL}));
    if (shape != 0 && spall > 0.0 && rhoT < spallEdge && rlHoleTint.a < ${f(HOLE_SPALL_ALPHA)}) rlHoleTint = vec4(mix(uRlLip, uRlCrack, ${f(HOLE_SPALL_TOWARD_CRACK)}), ${f(HOLE_SPALL_ALPHA)});
    float fall = 1.0 - min(rhoT / max(soot, 0.000001), 1.0);
    float sootA = ${f(HOLE_SOOT_ALPHA)} * fall * (${f(HOLE_SOOT_STREAK_BASE)} + ${f(HOLE_SOOT_STREAK_AMP)} * rlHoleNoise(th, seed, ${HOLE_SALT_STREAK}));
    if (rlHoleTint.a < sootA) rlHoleTint = vec4(mix(uRlHalo, uRlCrack, fall * fall), sootA);
  }
}
`;

/** The holes as a mask term (`building-mask.ts`): the same pars text the colour hook splices, discards and all. A holed
 *  building's AO takes it only while the building is also cut (`buildingMask`). */
export const HOLES_MASK_TERM: MaskTerm = { varying: 'vRlHoleW', pars: HOLES_PARS_GLSL, call: 'rlHoleApply();' };

/** The colour program's splice after the base colour is known: the interior on a back face, the edge on a front one. */
export const HOLES_COLOUR_GLSL = /* glsl */ `
  if (!gl_FrontFacing) diffuseColor.rgb = uRlInterior;
  else diffuseColor.rgb = mix(diffuseColor.rgb, rlHoleTint.rgb, rlHoleTint.a);
`;

/** The hook as a pure function of a program's text (vertex, fragment): `colour` adds the edge and interior splice. */
export function holesShaderHook(vertex: string, fragment: string, colour: boolean): { vertex: string; fragment: string } {
  const need = (src: string, token: string): void => {
    if (!src.includes(token)) throw new Error(`holes hook: program no longer holds "${token}"`);
  };
  need(vertex, '#include <project_vertex>');
  need(fragment, '#include <common>');
  const v = vertex
    .replace('#include <common>', '#include <common>\nvarying vec3 vRlHoleW;')
    .replace('#include <project_vertex>', '#include <project_vertex>\n  vRlHoleW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  let fr = fragment.replace('#include <common>', `#include <common>\n${HOLES_PARS_GLSL}`);
  fr = fr.replace(/void main\(\)\s*\{/, (m) => `${m}\n  rlHoleApply();`);
  if (colour) {
    need(fragment, '#include <map_fragment>');
    fr = fr.replace('#include <map_fragment>', `#include <map_fragment>\n${HOLES_COLOUR_GLSL}`);
  }
  return { vertex: v, fragment: fr };
}

/** The linear colours of a holed building's edge and interior. */
export interface HoleColors {
  readonly lip: THREE.Color;
  readonly halo: THREE.Color;
  readonly crack: THREE.Color;
  readonly interior: THREE.Color;
}

export interface HoleUniforms {
  uRlHoleC: { value: THREE.Vector4[] };
  uRlHoleA: { value: THREE.Vector4[] };
  uRlHoleS: { value: THREE.Vector4[] };
  uRlHoleK: { value: THREE.Vector4[] };
  uRlHoleN: { value: number };
  uRlLip: { value: THREE.Color };
  uRlHalo: { value: THREE.Color };
  uRlCrack: { value: THREE.Color };
  uRlInterior: { value: THREE.Color };
}

const STOCK_HOOK = THREE.Material.prototype.onBeforeCompile;

const holeHooks = new WeakMap<THREE.Material, HoleUniforms>();

/** GH-1225 slice 3 (L7): the uniform record a holed colour clone's hook binds, or undefined for any other material. The TSL twin
 *  (`building-cut.node.ts`) reads the holes through it, handed over as a value (`MATERIAL_MATHS`). */
export function holesHookOf(m: THREE.Material): HoleUniforms | undefined {
  return holeHooks.get(m);
}

function hook(material: THREE.Material, base: THREE.Material | null, uniforms: HoleUniforms, colour: boolean, key: string): void {
  const prior = base !== null && base.onBeforeCompile !== STOCK_HOOK ? base.onBeforeCompile : null;
  const baseKey = base !== null ? base.customProgramCacheKey() : '';
  material.onBeforeCompile = (shader, renderer) => {
    if (prior) prior.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    const out = holesShaderHook(shader.vertexShader, shader.fragmentShader, colour);
    shader.vertexShader = out.vertex;
    shader.fragmentShader = out.fragment;
  };
  material.customProgramCacheKey = () => (baseKey ? `${baseKey}|${key}` : key);
}

/**
 * The holes of ONE building: its uniform set, its holed colour clones (one per band material it draws), and its depth
 * material. Minted on the building's first hole.
 */
export class BuildingHoleMaterials {
  readonly uniforms: HoleUniforms;
  readonly depth: THREE.MeshDepthMaterial;
  private readonly byBase = new Map<THREE.Material, THREE.Material>();

  constructor(colors: HoleColors) {
    this.uniforms = {
      uRlHoleC: { value: Array.from({ length: HOLE_CAP }, () => new THREE.Vector4()) },
      uRlHoleA: { value: Array.from({ length: HOLE_CAP }, () => new THREE.Vector4()) },
      uRlHoleS: { value: Array.from({ length: HOLE_CAP }, () => new THREE.Vector4()) },
      uRlHoleK: { value: Array.from({ length: HOLE_CAP }, () => new THREE.Vector4()) },
      uRlHoleN: { value: 0 },
      uRlLip: { value: colors.lip.clone() },
      uRlHalo: { value: colors.halo.clone() },
      uRlCrack: { value: colors.crack.clone() },
      uRlInterior: { value: colors.interior.clone() },
    };
    this.depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    this.depth.name = HOLES_DEPTH_PROGRAM_KEY;
    hook(this.depth, null, this.uniforms, false, HOLES_DEPTH_PROGRAM_KEY);
  }

  /** The holed clone of `base` (memoised); a material that is not a `MeshStandardMaterial` is returned as it is. */
  materialFor(base: THREE.Material): THREE.Material {
    if (!(base as THREE.MeshStandardMaterial).isMeshStandardMaterial) return base;
    let holed = this.byBase.get(base);
    if (holed === undefined) {
      holed = base.clone();
      holed.side = THREE.DoubleSide;
      holed.userData = { ...base.userData, rlHoles: true };
      hook(holed, base, this.uniforms, true, HOLES_PROGRAM_KEY);
      holed.needsUpdate = true;
      holeHooks.set(holed, this.uniforms);
      this.byBase.set(base, holed);
    }
    return holed;
  }

  /** Writes the holes into the shared uniforms. */
  setHoles(holes: readonly Hole[]): void {
    const n = Math.min(holes.length, HOLE_CAP);
    for (let i = 0; i < n; i++) {
      const h = holes[i];
      this.uniforms.uRlHoleC.value[i].set(h.c[0], h.c[1], h.c[2], h.hw);
      this.uniforms.uRlHoleA.value[i].set(h.axis[0], h.axis[1], h.axis[2], h.seed);
      this.uniforms.uRlHoleS.value[i].set(h.hh, h.shape, h.soot, h.spall);
      this.uniforms.uRlHoleK.value[i].set(h.crackCount, h.crackReach, h.rebar, 0);
    }
    this.uniforms.uRlHoleN.value = n;
  }

  /** How many holed colour clones exist. */
  get size(): number {
    return this.byBase.size;
  }

  /** Is `m` one of this building's holed clones? */
  owns(m: THREE.Material): boolean {
    for (const v of this.byBase.values()) if (v === m) return true;
    return false;
  }

  dispose(): void {
    for (const m of this.byBase.values()) m.dispose();
    this.byBase.clear();
    this.depth.dispose();
  }
}
