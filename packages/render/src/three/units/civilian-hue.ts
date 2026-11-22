/**
 * GH-1438 E14 (lead ruling 22 Nov, option 1): a per-material CLOTHING HUE and SATURATION shift for the civilians, the second half
 * of `civilian-tint.ts`. The luminance tones are a pure scale (`material.color`), which leaves every figure's hue and chroma
 * locked to its Meshy bake and read weakly (`civilian-tint-crowd.test.ts`). This rotates the bake's colour about the LUMA axis and
 * scales its chroma, so the luminance spread stays exactly as it is.
 *
 * ## The maths: YIQ, in the shader, on the sampled bake
 *
 * `diffuseColor.rgb` after `#include <map_fragment>` (linear) goes to YIQ (NTSC weights; Y is the luma), I and Q are rotated by
 * the hue offset and scaled by the chroma factor, and it comes back: `I' = a I - b Q`, `Q' = b I + a Q` with
 * `a = chroma * cos(hue)`, `b = chroma * sin(hue)`. Y is untouched, so luma is preserved for any `(a, b)` (before the clamp at 0,
 * which only bites a colour pushed out of gamut). The uniform is ONE `vec2 (a, b)`.
 *
 * ## Why this does not leave the palette
 *
 * No new palette key and no new colour: the shift is a bounded rotation of the colour the bake (and so the `water` cloth ramp and
 * the `skin` ramp it was authored against) already has. Cloth and scarf: at most +-25 degrees and +-25% chroma. Skin: at most
 * +-8 degrees and +-15% chroma, because a skin hue past a few degrees reads as sickly or painted, and real skin sits in a narrow
 * hue band; the lead left that choice open, and a small shift toward the neighbouring skin-ramp steps is all `face` takes.
 *
 * ## Per-material, one program (the `carryTeamMark` shape)
 *
 * The hook is one `onBeforeCompile` splice with ONE program-key segment (`rl-civ-hue`), so every hued material of every template
 * shares one program; what differs is the material's own `uCivHue` uniform value. The values ride `userData.rlCivHue` as a plain
 * `{ a, b }` (`Material.clone` JSON-copies `userData`, so a clone, a wounded copy or a death fade keeps what it was cut from, and
 * the node twin reads the same pair per drawn object). `carryCivilianHue` is the clone-site call, as `carrySunGlint` is.
 *
 * Presentation only. The entity id is an index, not a sim decision; nothing here reads the sim.
 */
import * as THREE from 'three';
import { NUMBER_OPS, type Ops } from '../fog-ops';

/** The program-key segment of a hued material. Literal in `material-names.ts` (import-free), pinned by a test. */
export const CIVILIAN_HUE_PROGRAM_KEY = 'rl-civ-hue';
/** `userData` key: the material's `{ a, b }` (JSON-safe, so every `Material.clone` carries it). */
export const CIVILIAN_HUE_USERDATA_KEY = 'rlCivHue';

/** Hue and chroma steps per role. The middle one (`NEUTRAL_HUE`) is the bake exactly. */
export const CIVILIAN_HUE_STEPS = 5;
export const NEUTRAL_HUE = 2;

/** The bounds, in degrees and as chroma fractions, per hue axis. The tests pin the tables below to these. */
export const CIVILIAN_HUE_BOUNDS = {
  cloth: { maxDeg: 25, maxChroma: 0.25 },
  skin: { maxDeg: 8, maxChroma: 0.15 },
} as const;

type HueBand = keyof typeof CIVILIAN_HUE_BOUNDS;
interface HueStep {
  readonly deg: number;
  /** Chroma factor (1 = the bake's own). */
  readonly chroma: number;
}

/** Five steps per band. Hue runs the full span; chroma alternates so the two are not locked (a step at +hue is sometimes richer,
 *  sometimes greyer), and the middle step is exactly the identity. */
const STEPS: Readonly<Record<HueBand, readonly HueStep[]>> = {
  cloth: [
    { deg: -25, chroma: 1.25 },
    { deg: -12.5, chroma: 0.75 },
    { deg: 0, chroma: 1 },
    { deg: 12.5, chroma: 1.25 },
    { deg: 25, chroma: 0.75 },
  ],
  skin: [
    { deg: -8, chroma: 1.15 },
    { deg: -4, chroma: 0.85 },
    { deg: 0, chroma: 1 },
    { deg: 4, chroma: 1.15 },
    { deg: 8, chroma: 0.85 },
  ],
};

/** The band a role's hue is drawn from, or null for a role that takes none. */
export function civilianHueBand(role: string): HueBand | null {
  if (role === 'face') return 'skin';
  if (role === 'uniform' || role === 'keffiyeh') return 'cloth';
  return null;
}

/** The hue step table of a band (read-only, for the tests and the crowd readback). */
export function civilianHueSteps(band: HueBand): readonly HueStep[] {
  return STEPS[band];
}

/** The `{ a, b }` of `role`'s hue step `step` (0..4). `{ a: 1, b: 0 }` at `NEUTRAL_HUE`. */
export function civilianHueAB(role: string, step: number): { a: number; b: number } {
  const band = civilianHueBand(role);
  if (band === null) throw new Error(`civilian-hue: role "${role}" takes no hue`);
  const s = STEPS[band][step];
  if (s === undefined) throw new Error(`civilian-hue: hue step ${step} out of range`);
  const rad = (s.deg * Math.PI) / 180;
  return { a: s.chroma * Math.cos(rad), b: s.chroma * Math.sin(rad) };
}

/** NTSC YIQ, the luma-preserving space: Y row, I row, Q row (RGB to YIQ) and the inverse columns. */
const Y_W = [0.299, 0.587, 0.114] as const;
const I_W = [0.596, -0.274, -0.322] as const;
const Q_W = [0.211, -0.523, 0.312] as const;
/** The exact inverse of the three rows above (to 8 digits), so a round trip at `(1, 0)` is the identity to 1e-7, not 1e-3. */
const R_IQ = [0.95617069, 0.62143257] as const;
const G_IQ = [-0.2726886, -0.64681324] as const;
const B_IQ = [-1.10374408, 1.70062309] as const;

/**
 * The shift, written once against `Ops<T>` (`NUMBER_OPS` in the tests, TSL in the node twin): `rgb` (linear, as the map left it)
 * to the shifted colour, floored at 0.
 */
export function civilianHueOps<T>(o: Ops<T>, i: { readonly rgb: readonly [T, T, T]; readonly a: T; readonly b: T }): [T, T, T] {
  const dot = (w: readonly [number, number, number]): T =>
    o.add(o.add(o.mul(i.rgb[0], o.lit(w[0])), o.mul(i.rgb[1], o.lit(w[1]))), o.mul(i.rgb[2], o.lit(w[2])));
  const y = dot(Y_W);
  const ii = dot(I_W);
  const qq = dot(Q_W);
  const i2 = o.sub(o.mul(i.a, ii), o.mul(i.b, qq));
  const q2 = o.add(o.mul(i.b, ii), o.mul(i.a, qq));
  const out = (c: readonly [number, number]): T => o.max(o.add(y, o.add(o.mul(i2, o.lit(c[0])), o.mul(q2, o.lit(c[1])))), o.lit(0));
  return [out(R_IQ), out(G_IQ), out(B_IQ)];
}

/** The same shift on plain numbers: the test oracle and the app-side reader. */
export function shiftRgb(rgb: readonly [number, number, number], a: number, b: number): [number, number, number] {
  return civilianHueOps(NUMBER_OPS, { rgb: [rgb[0], rgb[1], rgb[2]], a, b });
}

/** The luma (the Y of the space) of a linear colour. */
export function hueLuma(rgb: readonly [number, number, number]): number {
  return rgb[0] * Y_W[0] + rgb[1] * Y_W[1] + rgb[2] * Y_W[2];
}

/** The hue angle, degrees, of a linear colour in the IQ plane (NaN-free: a grey is 0). */
export function hueAngleDeg(rgb: readonly [number, number, number]): number {
  const ii = rgb[0] * I_W[0] + rgb[1] * I_W[1] + rgb[2] * I_W[2];
  const qq = rgb[0] * Q_W[0] + rgb[1] * Q_W[1] + rgb[2] * Q_W[2];
  return (Math.atan2(qq, ii) * 180) / Math.PI;
}

/** The chroma (IQ radius) of a linear colour. */
export function hueChroma(rgb: readonly [number, number, number]): number {
  const ii = rgb[0] * I_W[0] + rgb[1] * I_W[1] + rgb[2] * I_W[2];
  const qq = rgb[0] * Q_W[0] + rgb[1] * Q_W[1] + rgb[2] * Q_W[2];
  return Math.hypot(ii, qq);
}

const UNIFORM = 'uCivHue';
const GLSL = /* glsl */ `{
  const vec3 rlYw = vec3( ${Y_W.join(', ')} );
  const vec3 rlIw = vec3( ${I_W.join(', ')} );
  const vec3 rlQw = vec3( ${Q_W.join(', ')} );
  float rlY = dot( diffuseColor.rgb, rlYw );
  float rlI = dot( diffuseColor.rgb, rlIw );
  float rlQ = dot( diffuseColor.rgb, rlQw );
  float rlI2 = ${UNIFORM}.x * rlI - ${UNIFORM}.y * rlQ;
  float rlQ2 = ${UNIFORM}.y * rlI + ${UNIFORM}.x * rlQ;
  diffuseColor.rgb = max( vec3( rlY + ${R_IQ[0]} * rlI2 + ${R_IQ[1]} * rlQ2, rlY + ${G_IQ[0]} * rlI2 + ${G_IQ[1]} * rlQ2, rlY + ${B_IQ[0]} * rlI2 + ${B_IQ[1]} * rlQ2 ), vec3( 0.0 ) );
}`;

function replaceOnce(src: string, find: string, by: string): string {
  const at = src.indexOf(find);
  if (at < 0) throw new Error(`civilian-hue: the shader has no "${find}" to patch (three changed its chunks?)`);
  return src.slice(0, at) + by + src.slice(at + find.length);
}

/** The fragment patch: declare the uniform, and shift the colour the map chunk left. */
export function patchCivilianHue(fragmentShader: string): string {
  const declared = replaceOnce(fragmentShader, 'void main() {', `uniform vec2 ${UNIFORM};\nvoid main() {`);
  return replaceOnce(declared, '#include <map_fragment>', `#include <map_fragment>\n${GLSL}`);
}

/** The materials whose compile hook IS the hue patch (identity, not the key). */
const hooked = new WeakSet<THREE.Material>();

function install(mat: THREE.MeshStandardMaterial, a: number, b: number, addKey: boolean): void {
  const prior = mat.onBeforeCompile;
  if (addKey) {
    const baseKey = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => `${baseKey}|${CIVILIAN_HUE_PROGRAM_KEY}`;
  }
  // This material's own uniform object: one program, a different value per material.
  const uniform = { value: new THREE.Vector2(a, b) };
  mat.onBeforeCompile = (shader, renderer) => {
    prior.call(mat, shader, renderer);
    shader.uniforms[UNIFORM] = uniform;
    shader.fragmentShader = patchCivilianHue(shader.fragmentShader);
  };
  mat.userData = { ...(mat.userData as Record<string, unknown>), [CIVILIAN_HUE_USERDATA_KEY]: { a, b } };
  hooked.add(mat);
  mat.needsUpdate = true;
}

/** Makes `mat` a hued material (chaining the hook it already has). A no-op at the identity `(1, 0)`. Idempotent. */
export function applyCivilianHue(mat: THREE.MeshStandardMaterial, a: number, b: number): void {
  if (hooked.has(mat) || (a === 1 && b === 0)) return;
  install(mat, a, b, !mat.customProgramCacheKey().includes(CIVILIAN_HUE_PROGRAM_KEY));
}

/** The `{ a, b }` a material carries (it or the material it was cut from), or null. */
export function civilianHueOf(m: THREE.Material): { a: number; b: number } | null {
  const v = (m.userData as Record<string, unknown> | undefined)?.[CIVILIAN_HUE_USERDATA_KEY] as { a?: unknown; b?: unknown } | undefined;
  return v !== undefined && typeof v.a === 'number' && typeof v.b === 'number' ? { a: v.a, b: v.b } : null;
}

/**
 * A clone cut from `source`: keep the hue. `Material.clone()` copies `userData` (so the pair survives) but drops
 * `onBeforeCompile` and the key, so a clone of a hued source is re-hooked here, AFTER its own hook. A no-op for any other material
 * and for a clone that already carries the patch (a wounded copy chains its source's hook itself).
 */
export function carryCivilianHue(clone: THREE.Material, source: THREE.Material): void {
  const ab = civilianHueOf(source);
  if (ab === null || hooked.has(clone)) return;
  const std = clone as THREE.MeshStandardMaterial;
  if (!std.isMeshStandardMaterial) return;
  install(std, ab.a, ab.b, !std.customProgramCacheKey().includes(CIVILIAN_HUE_PROGRAM_KEY));
}
