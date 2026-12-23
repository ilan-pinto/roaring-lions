/**
 * GH-3103 MOCK (never merges): blood and injuries on fallen and wounded soldiers. Three parts, all presentation, all behind `&blood=1|2`
 * (`RendererOptions.blood`; 0 or absent draws nothing and installs nothing).
 *
 *  1. THE BODY. One shader rule for every team, in the figure's own REST space (the `position` attribute, before skinning), so the
 *     wound and its stain ride the body through any clip or ragdoll. A wound point per figure is placed by a seed (the entity id) on the
 *     torso; a dark opening, a bright wet rim, and a stain with drips running down around it. No texture, no per-team asset. Strength 2
 *     adds a second wound and a larger stain. The colour goes fresh -> mid -> dry on the sim clock, like the ground pool.
 *     It needs a per-ENTITY material (the template's is shared by every man of the type), cut at death or when a wounded man is first drawn.
 *  2. THE GROUND. A `blood` decal kind (`decal-maths.ts`, `decal-pool.ts`): a pool that spreads for 6 s under the man and darkens.
 *  3. THE HIT. A short spatter of drops from a hit (`BloodSpatter`), landing as small pools.
 *
 * Civilians never bleed: `bloodAllowed` is the single gate (side 2 or the catalogue's `civilian` faction), and everything above goes through it.
 */
import * as THREE from 'three';
import { hexToLinear } from '../terrain/shared';

export type BloodStrength = 0 | 1 | 2;

/** Who may bleed. A civilian, whatever its side id, never does. */
export function bloodAllowed(strength: BloodStrength, faction: string | undefined, side: number): boolean {
  return strength > 0 && side !== 2 && faction !== undefined && faction !== 'civilian';
}

/** The rest-space centre (x, z, metres) of each figure of a type, and whether it lies down. The REAL build reads these from the rig's pelvis bones. */
export const BLOOD_FIGURES: Readonly<Record<string, { readonly centres: readonly (readonly [number, number])[]; readonly lie: boolean }>> = {
  inf_squad: { centres: [[-0.43, 0.99], [0.46, -0.05], [-0.43, -1.11]], lie: false },
  sarim_rifles: { centres: [[-0.27, 1.1], [0.53, -0.01], [-0.57, -1.01]], lie: false },
  wounded_kdf: { centres: [[0.17, 0]], lie: true },
  wounded_sarim: { centres: [[0.17, 0]], lie: true },
};

/** One clock for every bloodied material: seconds on the SIM clock, written once a frame. */
export const bloodNow: { value: number } = { value: 0 };

const PROGRAM_KEY = 'rl-blood';
export const BLOOD_USERDATA_KEY = 'rlBlood';

/** The three ramp tones, linear. */
export interface BloodTones {
  readonly fresh: readonly [number, number, number];
  readonly mid: readonly [number, number, number];
  readonly dry: readonly [number, number, number];
}
export function bloodTones(hex: { fresh: string; mid: string; dry: string }): BloodTones {
  return { fresh: hexToLinear(hex.fresh), mid: hexToLinear(hex.mid), dry: hexToLinear(hex.dry) };
}

const GLSL = /* glsl */ `{
  float rlAge = max(uBloodNow - uBloodP.y, 0.0);
  int rlFig = 0;
  float rlBest = 1e9;
  for (int k = 0; k < 3; k++) {
    if (float(k) >= uBloodN) break;
    float d = distance(vRlRest.xz, uBloodC[k]);
    if (d < rlBest) { rlBest = d; rlFig = k; }
  }
  vec2 rlC = uBloodC[rlFig];
  float rlFs = uBloodP.x + float(rlFig) * 7.31;
  float rlGrow = smoothstep(0.0, 5.0, rlAge);
  float rlS = uBloodP.z > 1.5 ? 1.45 : 1.0;
  float rlMask = 0.0;
  float rlCore = 0.0;
  float rlRim = 0.0;
  for (int w = 0; w < 2; w++) {
    if (w == 1 && uBloodP.z < 1.5) break;
    float h1 = fract(sin((rlFs + float(w) * 3.7) * 12.9898) * 43758.5453);
    float h2 = fract(sin((rlFs + float(w) * 3.7) * 78.233 + 1.3) * 43758.5453);
    float ang = 6.2831853 * h1;
    vec3 wp;
    if (uBloodP.w > 0.5) {
      wp = vec3(rlC.x - 0.30 + 0.60 * h2, 0.22, rlC.y + 0.10 * (h1 - 0.5) * 2.0);
    } else {
      float hh = w == 0 ? 1.10 + 0.30 * h2 : 0.62 + 0.30 * h2;
      wp = vec3(rlC.x + 0.17 * cos(ang), hh, rlC.y + 0.17 * sin(ang));
    }
    vec3 p = vRlRest - wp;
    float dy = p.y < 0.0 ? p.y * 0.40 : p.y;
    float dd = length(vec3(p.x, dy, p.z));
    float nz = sin(p.x * 41.0 + rlFs) * sin(p.y * 31.0 + rlFs * 1.7) * sin(p.z * 37.0 + rlFs * 2.3);
    float rad = 0.21 * rlS * mix(0.30, 1.0, rlGrow) * (1.0 + 0.45 * nz);
    rlMask = max(rlMask, 1.0 - smoothstep(rad * 0.55, rad, dd));
    float pl = length(p);
    rlCore = max(rlCore, 1.0 - smoothstep(0.035, 0.055, pl));
    rlRim = max(rlRim, 1.0 - smoothstep(0.055, 0.095, pl));
  }
  float rlToMid = smoothstep(8.0, 30.0, rlAge);
  float rlToDry = smoothstep(30.0, 120.0, rlAge);
  vec3 rlStain = mix(mix(uBloodCol[0], uBloodCol[1], rlToMid), uBloodCol[2], rlToDry);
  vec3 rlWet = mix(uBloodCol[0], uBloodCol[1], rlToMid * 0.5);
  float rlIn = smoothstep(0.0, 0.8, rlAge);
  diffuseColor.rgb = mix(diffuseColor.rgb, rlStain, rlMask * 0.93 * rlIn);
  diffuseColor.rgb = mix(diffuseColor.rgb, rlWet, rlRim * 0.95 * rlIn);
  diffuseColor.rgb = mix(diffuseColor.rgb, uBloodCol[2] * 0.55, rlCore * rlIn);
}`;

function replaceOnce(src: string, find: string, by: string): string {
  const at = src.indexOf(find);
  if (at < 0) throw new Error(`blood: the shader has no "${find}" to patch (three changed its chunks?)`);
  return src.slice(0, at) + by + src.slice(at + find.length);
}

export function patchBloodVertex(v: string): string {
  const declared = replaceOnce(v, 'void main() {', 'varying vec3 vRlRest;\nvoid main() {');
  return replaceOnce(declared, '#include <begin_vertex>', '#include <begin_vertex>\nvRlRest = position;');
}
export function patchBloodFragment(f: string): string {
  const declared = replaceOnce(
    f,
    'void main() {',
    'varying vec3 vRlRest;\nuniform float uBloodNow;\nuniform vec4 uBloodP;\nuniform float uBloodN;\nuniform vec2 uBloodC[3];\nuniform vec3 uBloodCol[3];\nvoid main() {'
  );
  // After the colour chunk, not the map chunk: a role-merged material has already replaced `map_fragment` with its own mix.
  return replaceOnce(declared, '#include <color_fragment>', `#include <color_fragment>\n${GLSL}`);
}

/** A material cut for one man: a clone of `src` (which may already be a corpse twin) that keeps every hook `src` has, plus the blood rule. */
function bloodMaterialFor(src: THREE.Material, seed: number, strength: BloodStrength, lie: boolean, nowSec: number, centres: readonly (readonly [number, number])[], tones: BloodTones): THREE.Material {
  const std = src as THREE.MeshStandardMaterial;
  const clone = std.clone();
  clone.customProgramCacheKey = () => `${std.customProgramCacheKey()}|${PROGRAM_KEY}`;
  const prior = std.onBeforeCompile;
  const uniforms = {
    uBloodNow: bloodNow,
    uBloodP: { value: new THREE.Vector4(seed, nowSec, strength, lie ? 1 : 0) },
    uBloodN: { value: centres.length },
    uBloodC: { value: [0, 1, 2].map((k) => new THREE.Vector2(...(centres[Math.min(k, centres.length - 1)] ?? [0, 0]))) },
    uBloodCol: { value: [tones.fresh, tones.mid, tones.dry].map((c) => new THREE.Vector3(c[0], c[1], c[2])) },
  };
  clone.onBeforeCompile = (shader, renderer) => {
    prior.call(std, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = patchBloodVertex(shader.vertexShader);
    shader.fragmentShader = patchBloodFragment(shader.fragmentShader);
  };
  clone.userData = { ...(clone.userData as Record<string, unknown>), [BLOOD_USERDATA_KEY]: { seed, strength } };
  clone.needsUpdate = true;
  return clone;
}

/**
 * Cuts per-entity blood materials for every mesh under `root` (one clone per distinct source). Idempotent per root (a marked mesh is skipped).
 * The caller has decided the man may bleed (`bloodAllowed`). The mock never disposes these; the real build must (see the cost note).
 */
export function bloodifyEntity(root: THREE.Object3D, typeId: string, seed: number, strength: BloodStrength, nowSec: number, tones: BloodTones): boolean {
  const fig = BLOOD_FIGURES[typeId];
  if (fig === undefined || strength === 0) return false;
  const cut = new Map<THREE.Material, THREE.Material>();
  let any = false;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.userData[BLOOD_USERDATA_KEY] === true) return;
    const swap = (m: THREE.Material): THREE.Material => {
      if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return m;
      let c = cut.get(m);
      if (c === undefined) {
        c = bloodMaterialFor(m, seed, strength, fig.lie, nowSec, fig.centres, tones);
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

// ---------------------------------------------------------------------------------------------------------------------------------
// The hit: a spatter of drops. A fixed pool of instanced blobs, ballistic on the frame clock, each landing as a small ground pool.
// ---------------------------------------------------------------------------------------------------------------------------------

const GRAVITY = 9.8;
const DROP_LIFE_MAX = 0.9;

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
    private readonly onLand: (x: number, z: number, big: boolean) => void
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
    this.mesh.renderOrder = 6;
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

  /**
   * `n` drops thrown from world (x, y, z) in metre-scale world units (the renderer's own frame), mostly along (dx, dz), the line of fire.
   * Positions are the scene's own units (a tile is `tileUnits` long); sizes and speeds are metres scaled by it.
   */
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
        if (this.life[i] > 0 || this.py[i] <= gy) this.onLand(this.px[i], this.pz[i], this.size[i] > 0.09 * tileUnits * 0.33);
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
