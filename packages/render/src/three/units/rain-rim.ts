/**
 * The KDF figure's rain rim (GH-871 P4 PR 914, the lead's ruling 1 of 31 Oct 2026).
 *
 * Under rain a KDF figure's surface clones (`unit-surface.ts`) take a thin, soft,
 * light edge on the figure's outline: a view-angle Fresnel term added as
 * emission after `#include <emissivemap_fragment>`, where the fragment's
 * `normal` (view space) and `vViewPosition` already exist:
 *
 *     totalEmissiveRadiance += uRimColor * uRimGain * pow(1 - saturate(n.v), uRimPower)
 *
 * with `v` the view vector three itself uses (`lights_fragment_begin`): `(0, 0, 1)` for an orthographic camera
 * (the game's camera is one, `camera.ts`), `normalize(vViewPosition)` for a perspective one. The perspective
 * form on an orthographic view skews the rim toward the screen edges (about 3 degrees at zoom 2.5, 7 at zoom 1
 * and 20 at the 0.35 floor), so the rim would be asymmetric when zoomed out. `isOrthographic` is in the
 * fragment prefix three builds for every non-raw shader (`WebGLProgram.js`), `onBeforeCompile`d standard
 * materials included. `rimFactor` below is the TS mirror the tests pin.
 *
 * It REPLACES the flat emissive lift of S-L2 ruling 3 (`overcast.1 x 0.4` on every
 * texel), which cleared the readability floor and drew the soldiers as flat pale
 * grey-blue ghosts with their camouflage, faces and helmets washed out. The
 * rim leaves the middle of a figure alone (n.v near 1 is a factor near 0), so
 * camouflage, faces and team colour read as they did before the lift.
 *
 * ## The exposure and contrast (GH-871 cheap-wet follow-up, the lead's readability ask)
 *
 * The rim lights only the grazing edge, so it cannot lift a figure off a dark wet road. Measured (look 5,
 * `_coord/wet-theme/p5-read/`): the KDF camouflage is so dark under rain (mean sRGB 27 against the wet road's 50
 * and the marsh water's 32) that its darkest 15% sits at CIEDE2000 11.9 from the road and 7.0 from the water
 * when it is already as dark as it can be, and a lift only brings it TOWARD the ground. The floor 15.6 on the
 * mean or the darkest 15% is out of reach on that ground for anything short of the pale ghosts the lead rejected
 * (a flat lift of 0.3 reaches 14.5 on the road). What does change the read is the figure's own exposure: the
 * texture is a desert-tan camouflage that the rain's dim light and the wet table have crushed to near black.
 * `RAIN_KDF_EXPOSURE` multiplies the albedo (capped at 1: a soft shoulder, `a k / (1 + a (k - 1))`, was tried and
 * compresses the figure toward the ground's own luminance, which lowers every number), and `RAIN_KDF_CONTRAST` is
 * a gamma above 1 that puts the darks back, so the camouflage keeps its pattern: both are shared uniforms like the rim's, applied BEFORE lighting (after
 * `emissivemap_fragment`, ahead of `lights_physical_fragment`), so faces, gear and team colour are lit as they
 * were, only from a lifted albedo.
 *
 * ONE set of uniform objects (`rimUniforms`) is handed to every program compiled
 * from a rim material, so a single `.value` write moves every figure on screen:
 * the `unit-surface` debug layer (gain 0 and back) and
 * `ThreeRenderer.debugSetRainRim` (the capture tool's calibration knob). three
 * re-uploads a material's `onBeforeCompile` uniforms on the first draw of each
 * material every frame (`_currentMaterialId` is reset per render), so a write
 * between frames reaches every figure (`wounded-read.ts` relies on the same).
 *
 * The rim is a COMPILE-TIME variant: a clone built for it carries its own
 * `customProgramCacheKey` (`RAIN_RIM_PROGRAM_KEY`) and `unit-surface.ts` keeps
 * it apart from an unrimmed clone of the same base in its memo. A renderer that
 * does not rain never builds one, so its materials, programs and digests are
 * today's. `userData.rlRainRim` marks a rim material (`Material.clone` copies
 * `userData`, so a wounded copy keeps the mark; its own `onBeforeCompile`
 * chains this one, see `wounded-read.ts`).
 *
 * ## Rain lifts lightness, not channels (GH-3111)
 *
 * Multiplying each channel by 6 clipped red in the Meshy uniforms' bake and turned a khaki-green uniform tan. Under rain the
 * same two knobs now drive LIGHTNESS only: the curve above is applied to the texel's luminance, and the colour moves there in
 * OKLab with `a` and `b` kept, so hue and colour strength stay as dry (a grey comes out exactly as the per-channel curve made
 * it). A texel the curve darkens is scaled instead (channel ratios kept). A colour that would pass 1 is scaled back under it.
 * Dusk keeps the per-channel text.
 *
 * ## Two flavours (GH-1403)
 *
 * The DUSK figure read (`../dusk-read.ts`) shares the rim line, the node term and the knob names, but has its OWN
 * set of shared uniforms (`rimUniforms('dusk')`), so a dusk value never reaches a rain figure or the other way round. A
 * clone carries its flavour in `userData.rlRimFlavour` (`rimFlavourOf`; absent is `'rain'`, so every rain clone is
 * built exactly as before), and the node twin reads its uniforms through it. The `unit-surface` debug layer turns both
 * flavours neutral and back; `setDuskRead` / `duskReadNow` are the dusk set's capture door.
 */
import * as THREE from 'three';
import { paletteHex } from '../palette-hex';
import { NUMBER_OPS, type Ops } from '../fog-ops';
import { RAIN_KDF_CHROMA, RAIN_KDF_CONTRAST, RAIN_KDF_EXPOSURE, RAIN_KDF_RIM_GAIN, RAIN_KDF_RIM_KEY, RAIN_KDF_RIM_POWER } from '../weather';
import { DUSK_READ_CONTRAST, DUSK_READ_EXPOSURE, DUSK_READ_RIM_GAIN, DUSK_READ_RIM_KEY, DUSK_READ_RIM_POWER } from '../dusk-read';

/** The program cache key of a rim clone (a constant: every figure shares one program). The two flavours share it although
 *  their albedo lines differ (GH-3111): it is also the node unit twin's segment name, and one renderer only ever builds one
 *  flavour (`surfaceTableFor`: rain wins over dusk), so no program cache holds both (`rain-rim.test.ts` pins that). */
export const RAIN_RIM_PROGRAM_KEY = 'rl-unit-rain-rim';
/** The `userData` mark of a rim material. */
export const RAIN_RIM_USERDATA_KEY = 'rlRainRim';

/** The fragment declarations (after `#include <common>`). */
export const RAIN_RIM_DECLARE_GLSL =
  'uniform vec3 uRimColor;\nuniform float uRimGain;\nuniform float uRimPower;\nuniform float uRainExposure;\nuniform float uRainContrast;';
/** The exposure and rim lines (after `#include <emissivemap_fragment>`). */
export const RAIN_RIM_GLSL =
  'diffuseColor.rgb = min( diffuseColor.rgb * uRainExposure, vec3( 1.0 ) );\n' +
  'diffuseColor.rgb = pow( max( diffuseColor.rgb, vec3( 0.0001 ) ), vec3( uRainContrast ) );\n' +
  'totalEmissiveRadiance += uRimColor * uRimGain * pow( 1.0 - saturate( dot( normalize( normal ), isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition ) ) ), uRimPower );';

/** The floor of the contrast's `max` (the shader's `vec3( 0.0001 )`). */
export const RAIN_CONTRAST_FLOOR = 0.0001;

/** GH-3111: Rec. 709 luminance of linear RGB. */
const LUMINANCE = [0.2126, 0.7152, 0.0722] as const;
/** GH-3111: OKLab's linear sRGB to LMS rows, and their inverse (Ottosson). `L`, `a`, `b` are sums of the cube roots. */
const TO_LMS = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
] as const;
const FROM_LMS = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
] as const;

const glslRows = (m: readonly (readonly number[])[], v: string): string =>
  `vec3( ${m.map((r) => `dot( vec3( ${r.join(', ')} ), ${v} )`).join(', ')} )`;

/** GH-3111: the rain flavour's lines, in `RAIN_RIM_GLSL`'s place: `lightnessOps` as text, then the same rim line. */
export const RAIN_HUE_GLSL = [
  `float rlY = dot( diffuseColor.rgb, vec3( ${LUMINANCE.join(', ')} ) );`,
  'float rlY0 = max( rlY, 0.0001 );',
  'float rlYt = pow( max( min( rlY * uRainExposure, 1.0 ), 0.0001 ), uRainContrast );',
  `vec3 rlU = pow( max( ${glslRows(TO_LMS, 'diffuseColor.rgb')}, vec3( 0.0 ) ), vec3( 1.0 / 3.0 ) );`,
  'float rlL0 = dot( vec3( 0.2104542553, 0.7936177850, -0.0040720468 ), rlU );',
  `vec3 rlV = rlU + ( ${RAIN_KDF_CHROMA} - 1.0 ) * ( rlU - rlL0 ) + ( pow( rlYt, 1.0 / 3.0 ) - pow( rlY0, 1.0 / 3.0 ) );`,
  'vec3 rlD = rlV * rlV * rlV - rlU * rlU * rlU;',
  `vec3 rlLit = max( diffuseColor.rgb + ${glslRows(FROM_LMS, 'rlD')}, vec3( 0.0 ) );`,
  'rlLit /= max( max( rlLit.r, max( rlLit.g, rlLit.b ) ), 1.0 );',
  'diffuseColor.rgb = rlYt < rlY ? diffuseColor.rgb * ( rlYt / rlY0 ) : rlLit;',
  RAIN_RIM_GLSL.slice(RAIN_RIM_GLSL.indexOf('totalEmissiveRadiance')),
].join('\n');

/**
 * GH-943 P3 (T4): the exposure, `min(a * k, 1)`, written once against `Ops<T>`. `NUMBER_OPS` runs it in the tests (and
 * `exposureCurve`); the node twin (`rain-rim.node.ts`) runs it on TSL nodes.
 */
export function exposureOps<T>(o: Ops<T>, albedo: T, k: T): T {
  return o.min(o.mul(albedo, k), o.lit(1));
}

/** GH-943 P3 (T4): the whole albedo treatment of one channel: the exposure FIRST, then the contrast gamma (`max` floor as the shader's). */
export function treatedOps<T>(o: Ops<T>, albedo: T, exposure: T, contrast: T): T {
  return o.pow(o.max(exposureOps(o, albedo, exposure), o.lit(RAIN_CONTRAST_FLOOR)), contrast);
}

/** GH-3111: the rain treatment of one linear colour (the header's "lifts lightness"), written once against `Ops<T>`. */
export function lightnessOps<T>(o: Ops<T>, rgb: readonly [T, T, T], exposure: T, contrast: T): [T, T, T] {
  const dot = (row: readonly number[], v: readonly [T, T, T]): T =>
    o.add(o.add(o.mul(o.lit(row[0] as number), v[0]), o.mul(o.lit(row[1] as number), v[1])), o.mul(o.lit(row[2] as number), v[2]));
  const floor = o.lit(RAIN_CONTRAST_FLOOR);
  const third = o.lit(1 / 3);
  const y = dot(LUMINANCE, rgb);
  const y0 = o.max(y, floor);
  const yt = treatedOps(o, y, exposure, contrast);
  const shift = o.sub(o.pow(yt, third), o.pow(y0, third));
  const u = TO_LMS.map((row) => o.pow(o.max(dot(row, rgb), o.lit(0)), third));
  const d = u.map((c) => {
    const l0 = dot([0.2104542553, 0.793617785, -0.0040720468], u as unknown as [T, T, T]);
    const v = o.add(o.add(c, o.mul(o.lit(RAIN_KDF_CHROMA - 1), o.sub(c, l0))), shift);
    return o.sub(o.mul(o.mul(v, v), v), o.mul(o.mul(c, c), c));
  }) as [T, T, T];
  const lit = FROM_LMS.map((row, i) => o.max(o.add(rgb[i] as T, dot(row, d)), o.lit(0))) as [T, T, T];
  const fit = o.max(o.max(lit[0], o.max(lit[1], lit[2])), o.lit(1));
  const dim = o.div(yt, y0);
  const one = (i: 0 | 1 | 2): T => o.selectLt(yt, y, o.mul(rgb[i], dim), o.div(lit[i], fit));
  return [one(0), one(1), one(2)];
}

/** GH-3111: the TS mirror of the rain treatment on a linear colour. */
export function rainAlbedo(rgb: readonly [number, number, number], exposure: number, contrast: number): [number, number, number] {
  return lightnessOps(NUMBER_OPS, rgb, exposure, contrast);
}

/** GH-943 P3 (T4): the rim factor `pow(1 - saturate(n.v), power)` from the dot product the caller took (a graph choice: the view vector). */
export function rimFactorOps<T>(o: Ops<T>, nDotV: T, power: T): T {
  return o.pow(o.sub(o.lit(1), o.clamp01(nDotV)), power);
}

/** What the rain rim reads, as `Ops<T>` inputs (`nDotV` = `dot(normalize(normal), v)`, `v` the view vector). */
export interface RimInput<T> {
  readonly diffuse: readonly [T, T, T];
  readonly exposure: T;
  readonly contrast: T;
  readonly rimColor: readonly [T, T, T];
  readonly gain: T;
  readonly power: T;
  readonly nDotV: T;
  /** Which albedo treatment (GH-3111): rain lifts lightness, dusk scales each channel. */
  readonly flavour: RimFlavour;
}

/**
 * GH-943 P3 (T4): `RAIN_HUE_GLSL` / `RAIN_RIM_GLSL`, written once against `Ops<T>`: the treated albedo (before lighting) and
 * the rim emission `rimColor * gain * factor`.
 */
export function rimOps<T>(o: Ops<T>, i: RimInput<T>): { rgb: [T, T, T]; emissive: [T, T, T] } {
  const t = (c: T): T => treatedOps(o, c, i.exposure, i.contrast);
  const f = o.mul(i.gain, rimFactorOps(o, i.nDotV, i.power));
  return {
    rgb: i.flavour === 'rain' ? lightnessOps(o, i.diffuse, i.exposure, i.contrast) : [t(i.diffuse[0]), t(i.diffuse[1]), t(i.diffuse[2])],
    emissive: [o.mul(i.rimColor[0], f), o.mul(i.rimColor[1], f), o.mul(i.rimColor[2], f)],
  };
}

/** The TS mirror of the exposure: `min(a * k, 1)` per channel, `k` = 1 the identity (an albedo is never above 1). */
export function exposureCurve(albedo: number, k: number): number {
  return exposureOps(NUMBER_OPS, albedo, k);
}

/** The TS mirror of the whole albedo treatment: exposure, then the contrast gamma (`max` floor as the shader's). */
export function treatedAlbedo(albedo: number, exposure: number, contrast: number): number {
  return treatedOps(NUMBER_OPS, albedo, exposure, contrast);
}

/**
 * The TS mirror of the rim factor `pow(1 - saturate(n.v), power)`: `normal` is the view-space shading normal,
 * `viewPosition` is `vViewPosition` (the vector from the fragment to the eye, view space), and under an
 * orthographic camera `v` is `(0, 0, 1)` whatever the fragment's view-space xy.
 */
export function rimFactor(
  normal: readonly [number, number, number],
  viewPosition: readonly [number, number, number],
  orthographic: boolean,
  power: number
): number {
  const len = (a: readonly [number, number, number]): number => Math.hypot(a[0], a[1], a[2]);
  const nl = len(normal);
  const v: readonly [number, number, number] = orthographic ? [0, 0, 1] : viewPosition;
  const vl = orthographic ? 1 : len(v);
  const nv = (normal[0] * v[0] + normal[1] * v[1] + normal[2] * v[2]) / (nl * vl);
  return rimFactorOps(NUMBER_OPS, nv, power);
}

function replaceOnce(src: string, find: string, by: string): string {
  const at = src.indexOf(find);
  if (at < 0) throw new Error(`rain-rim: the shader has no "${find}" to patch (three changed its chunks?)`);
  return src.slice(0, at) + by + src.slice(at + find.length);
}

/** The rim patch of a meshphysical fragment shader. */
export function patchRainRim(fragmentShader: string, flavour: RimFlavour = 'rain'): string {
  const declared = replaceOnce(fragmentShader, '#include <common>', `#include <common>\n${RAIN_RIM_DECLARE_GLSL}`);
  return replaceOnce(declared, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${flavour === 'rain' ? RAIN_HUE_GLSL : RAIN_RIM_GLSL}`);
}

export interface RimUniforms {
  readonly colour: { value: THREE.Color };
  readonly gain: { value: number };
  readonly power: { value: number };
  readonly exposure: { value: number };
  readonly contrast: { value: number };
}

/** What `ThreeRenderer.debugSetRainRead` writes: every knob of the KDF rain treatment. */
export interface RainRead {
  rimGain: number;
  rimPower: number;
  exposure: number;
  contrast: number;
}

/** Which shared uniform set a rim material reads: the KDF rain read, or the dusk figure read (GH-1403). */
export type RimFlavour = 'rain' | 'dusk';
/** The `userData` key carrying a rim material's flavour (absent: `'rain'`). */
export const RIM_FLAVOUR_USERDATA_KEY = 'rlRimFlavour';

interface Wanted {
  gain: number;
  power: number;
  exposure: number;
  contrast: number;
}

/** The gains each flavour's knob wants (the shipped defaults until `setRainRead` / `setDuskRead` / `setRainRimGain`), and
 *  whether the `unit-surface` debug layer has the pass on. The uniforms read `passOn ? wanted : neutral`. */
const wanted: Record<RimFlavour, Wanted> = {
  rain: { gain: RAIN_KDF_RIM_GAIN, power: RAIN_KDF_RIM_POWER, exposure: RAIN_KDF_EXPOSURE, contrast: RAIN_KDF_CONTRAST },
  dusk: { gain: DUSK_READ_RIM_GAIN, power: DUSK_READ_RIM_POWER, exposure: DUSK_READ_EXPOSURE, contrast: DUSK_READ_CONTRAST },
};
const RIM_KEY: Readonly<Record<RimFlavour, string>> = { rain: RAIN_KDF_RIM_KEY, dusk: DUSK_READ_RIM_KEY };
let passOn = true;
const shared: Partial<Record<RimFlavour, RimUniforms>> = {};

/** One set of uniform objects per flavour. Built on first use (the palette read is not a module-load cost). */
export function rimUniforms(flavour: RimFlavour = 'rain'): RimUniforms {
  let u = shared[flavour];
  if (!u) {
    const w = wanted[flavour];
    u = {
      colour: { value: new THREE.Color(paletteHex(RIM_KEY[flavour])) },
      gain: { value: passOn ? w.gain : 0 },
      power: { value: w.power },
      exposure: { value: passOn ? w.exposure : 1 },
      contrast: { value: passOn ? w.contrast : 1 },
    };
    shared[flavour] = u;
  }
  return u;
}

function sync(): void {
  for (const flavour of ['rain', 'dusk'] as const) {
    const u = shared[flavour];
    if (!u) continue;
    const w = wanted[flavour];
    u.gain.value = passOn ? w.gain : 0;
    u.power.value = w.power;
    u.exposure.value = passOn ? w.exposure : 1;
    u.contrast.value = passOn ? w.contrast : 1;
  }
}

function setRead(flavour: RimFlavour, p: RainRead): void {
  const bad = (n: string, v: number, ok: boolean): void => {
    if (!Number.isFinite(v) || !ok) throw new Error(`${flavour} read: ${n} is out of range: ${String(v)}`);
  };
  bad('rimGain', p.rimGain, p.rimGain >= 0);
  bad('rimPower', p.rimPower, p.rimPower > 0);
  bad('exposure', p.exposure, p.exposure >= 0.25 && p.exposure <= 16);
  bad('contrast', p.contrast, p.contrast > 0 && p.contrast <= 3);
  rimUniforms(flavour);
  wanted[flavour] = { gain: p.rimGain, power: p.rimPower, exposure: p.exposure, contrast: p.contrast };
  sync();
}

function readNow(flavour: RimFlavour): RainRead {
  const u = rimUniforms(flavour);
  return { rimGain: u.gain.value, rimPower: u.power.value, exposure: u.exposure.value, contrast: u.contrast.value };
}

/** Writes every treatment knob of the RAIN read (the capture tool's sweep). Throws on a non-finite or out-of-range value. */
export function setRainRead(p: RainRead): void {
  setRead('rain', p);
}

/** GH-1403: writes every knob of the DUSK figure read (`debugSetDuskRead`, the capture tool's sweep). Same ranges. */
export function setDuskRead(p: RainRead): void {
  setRead('dusk', p);
}

/** The `unit-surface` debug layer: the rim off (gain 0) or on (the stashed gain). Idempotent both ways. */
export function setRainRimPass(on: boolean): void {
  passOn = on;
  sync();
}

/** The calibration knob: the gain every rim material reads. Throws on a non-finite or negative gain. */
export function setRainRimGain(gain: number): void {
  if (!Number.isFinite(gain) || gain < 0) {
    throw new Error(`rain rim: the gain must be a finite number >= 0, got ${String(gain)}`);
  }
  rimUniforms('rain');
  wanted.rain = { ...wanted.rain, gain };
  sync();
}

/** Every treatment knob as the shaders read it now (effective: the `unit-surface` layer off reads gain 0, exposure and contrast 1). */
export function rainReadNow(): RainRead {
  return readNow('rain');
}

/** GH-1403: the DUSK read's knobs as the shaders read them now (effective, like `rainReadNow`). */
export function duskReadNow(): RainRead {
  return readNow('dusk');
}

/** What the shaders read now: the effective `gain` (0 while the `unit-surface` debug layer has the pass off),
 *  the `power`, and the `wanted` gain the knob holds (what the effective gain returns to when the layer is on). */
export function rainRimNow(): { gain: number; power: number; wanted: number } {
  const u = rimUniforms();
  return { gain: u.gain.value, power: u.power.value, wanted: wanted.rain.gain };
}

/**
 * Makes `mat` a rim material: its fragment shader gains the rim lines, its program its own cache key, and
 * the compile hook it already has (if any) still runs first. `mat` must be a standard / physical material.
 * `flavour` picks the shared uniform set it reads (GH-1403); the default `'rain'` builds exactly what it always built.
 */
export function applyRainRim(mat: THREE.MeshStandardMaterial, flavour: RimFlavour = 'rain'): void {
  const prior = mat.onBeforeCompile;
  const baseKey = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${baseKey}|${RAIN_RIM_PROGRAM_KEY}`;
  mat.onBeforeCompile = (shader, renderer) => {
    prior.call(mat, shader, renderer);
    const u = rimUniforms(flavour);
    shader.uniforms.uRimColor = u.colour;
    shader.uniforms.uRimGain = u.gain;
    shader.uniforms.uRimPower = u.power;
    shader.uniforms.uRainExposure = u.exposure;
    shader.uniforms.uRainContrast = u.contrast;
    shader.fragmentShader = patchRainRim(shader.fragmentShader, flavour);
  };
  mat.userData = {
    ...mat.userData,
    [RAIN_RIM_USERDATA_KEY]: true,
    ...(flavour === 'rain' ? {} : { [RIM_FLAVOUR_USERDATA_KEY]: flavour }),
  };
}

/** The shared uniform set a rim material reads (`userData.rlRimFlavour`; absent, and any non-rim material, is `'rain'`). */
export function rimFlavourOf(mat: { readonly userData: Record<string, unknown> }): RimFlavour {
  return mat.userData[RIM_FLAVOUR_USERDATA_KEY] === 'dusk' ? 'dusk' : 'rain';
}

/** True for a material `applyRainRim` made (or a clone of one). */
export function isRainRimMaterial(mat: THREE.Material): boolean {
  return (mat.userData as Record<string, unknown>)[RAIN_RIM_USERDATA_KEY] === true;
}
