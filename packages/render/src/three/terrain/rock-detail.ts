/**
 * GH-2647: the M2 detail layer on the decor ROCK role, the lead's pick of 5 Dec 2026 (GH-1998, `docs/mocks/gh1401/README.md`:
 * "props M1, rocks M2, no M3").
 *
 * What it draws, on the flat limestone ramp tone every rock, slab and boulder already takes (`decor-role.ts`), all of it a per-channel
 * multiplier, so the stone keeps its colour family (the lead's "surface detail, staying mid-grey"):
 *   - grain: object-space value noise, 0.72 to 1.28 of the tone;
 *   - faint cracks: a thin dark line where a third noise octave crosses 0.5 (35% darker at its centre);
 *   - a darker foot: the lowest 16% of each part's own height, warm-dark (the dirt band);
 *   - per-instance tint jitter: each copy 0.9 to 1.1 of the tone, a touch cooler or warmer, keyed off its origin.
 * NO M3 dark banding: the strata of real Golan basalt come with the real rocks (GH-2049), not from a stripe here.
 *
 * THE NUMBERS ARE THE MOCK'S, VERBATIM. The lead picked a picture, so nothing is retuned: every constant in `ROCK_DETAIL` is the
 * one the throwaway branch `mock/gh2049-2051` (f96dcdfb0, `visual-mock.ts`, `GENERIC` + `X2_EXTRAS`, decor level 2) drew on rocks.
 * Four deliberate departures, all forced:
 *   1. The foot band's height. The mock scaled it by the tallest rock part placed on the MAP (`RL_MOCK_EXT`), so the same rock got a
 *      0.4 m foot on a map with boulders and a 0.09 m one without, and the program text changed per map. Here it is 16% of each
 *      part's OWN height, through `rlRockH` (below): identical to the mock on the tallest part, the same rule on the rest.
 *   2. The crack's `smoothstep(0.015, 0.0, x)` is written `1 - smoothstep(0.0, 0.015, x)`. The two are the same function for every
 *      x, but GLSL and WGSL leave `smoothstep` undefined when edge0 >= edge1, and the node twin compiles to WGSL.
 *   3. NO EDGE CHIPS (GH-2647 review, tech-artist). The mock's chip was `clamp(|fwidth(objectNormal)| * 2.2)`, a curvature proxy, and
 *      every decor rock is faceted: inside a triangle the normal is constant, and a derivative is never taken across two triangles, so
 *      it is exactly 0 on every fragment and the chip never drew, in the mock or here. The term is removed rather than kept inert. A
 *      baked per-vertex convexity is the follow-up that would make chips real.
 *   4. THE OCTAVES FADE WITH THE PIXEL FOOTPRINT (same review). At zoom 1 and DPR 1 the speckle's top octave is about half a pixel
 *      a cycle, so it crawls on a pan. Each octave `i` of each fbm fades to its mean, 0.5, as its lattice cells per pixel
 *      (`footprint * f_i`) go from `fadeLo` to `fadeHi` (`rockOctaveFadeOps`); `footprint` is `length(fwidth(pos)) * freq` in the
 *      fbm's own units, each backend taking its own derivative. The crack, a level set of its fbm, keeps its line area as octaves fade
 *      by scaling its width by the surviving amplitude, and its darkness by the same amplitude, so a field with nothing left resolved
 *      draws no crack instead of one everywhere. With a zero footprint all of it is the mock to the bit (the oracles pin that).
 *      This is not a trim of the finest grain: it removes the SPECKLE at play zoom. At zoom 1 and DPR 1 `posRate` is 0.03 to 0.044
 *      object units a pixel (the tech-artist delta read), where even the speckle's lowest octave is past `fadeHi`; over a field of
 *      6000 fragments (the independent oracle, outside the repo) speckle coverage is 14.9% at a zero footprint, 10.2% at 0.010, 3.7%
 *      at 0.015 and 0% from 0.0175 up. Zoom 2 or DPR 2 halves the footprint, to 0.015 to 0.022: a few percent at most. The grain and
 *      the cracks fade later (their frequencies are 3.7x and 2.8x lower) and the foot and the jitter not at all. The mock, a still frame, drew
 *      the speckle; the lead chose the faded look from the GH-2647 crops (17 Dec). Two more facts from the tech-artist delta read:
 *      `length(fwidth(pos))` overestimates the true footprint by about sqrt(2) to 2 (fwidth adds |dFdx| and |dFdy| per axis), so
 *      an octave starts to fade at a coarser frequency than the cell counts above suggest; and at play zoom the fade lowers the
 *      rock surface's contrast by 24 to 41%.
 *
 * ## Why the tints are ratios, not palette keys
 *
 * `footTint` and `jitterTint` are per-channel MULTIPLIERS on the palette-derived ramp tone the rock already draws (the decor role's
 * ramp, liftTone'd, linear), not colours. A palette key names an absolute colour; expressing "60% as bright, warmer" as a key would
 * pin it to one ramp and change meaning the moment the theme's rock tone moves. As ratios the stone stays in the palette's colour
 * family on every theme, which is what "staying mid-grey" means. The palette is still the source of every authored colour here.
 *
 * ## One body, three interpreters
 *
 * The maths is written ONCE against `Ops<T>` (`fog-ops.ts`): `NUMBER_OPS` runs it in the tests, the node twin
 * (`decor-mesh.node.ts`, `createRockTwinFactory`) runs it on TSL nodes, and the legacy GLSL below is GENERATED by running the same
 * body on `glslOps`, an `Ops<string>` that writes one statement per operation. So the GLSL is not a transcription that can drift:
 * change a constant or a line of `rockDetailOps` and both programs change with it. The three levels (`rlRockHash`, `rlRockNoise`,
 * `rlRockFbm`) are real functions in both programs, each written against its callee.
 *
 * ## Cost: zero textures, zero draw calls, one program
 *
 * No texture (the noise is arithmetic), no new batch (the rock batch keeps its one `BatchedMesh`), one float attribute on rock parts
 * only (`rlRockH`, 4 B a vertex), and one compiled program: the rock batch stops sharing the stock standard program with the sand
 * batch. Every other decor program is dev's, byte for byte (`decor-programs.test.ts`).
 *
 * ## The debug layer
 *
 * `rock-detail` (`debug-layers.ts`) writes `RockDetailUniforms.strength` 1 -> 0: the final colour is `mix(tone, detailed, strength)`.
 * The record is owned by `ThreeRenderer` and handed to every rebuild's rock material BY REFERENCE (the `sway.amp` shape), so a hide
 * holds across a terrain rebuild and the node twin reads the same object.
 *
 * Presentation only. Nothing here is read by the sim.
 */
import * as THREE from 'three';
import { NUMBER_OPS, type Ops } from '../fog-ops';
import { rampMaterial } from '../world-materials';

/** The rock material's program key (`customProgramCacheKey`), and its one census segment. Literal in `backend/unported.ts`'s
 *  ported-key list and pinned against it by `rock-detail.test.ts`. */
export const ROCK_DETAIL_KEY = 'rl-rock-detail';

/** The per-vertex attribute: the vertex's height inside its own key's rock box, 0 at the foot and 1 at the top. */
export const ROCK_HEIGHT_ATTRIBUTE = 'rlRockH';

/** The mock's numbers (module doc). Every one is pinned as a literal by `rock-detail.test.ts`. */
export const ROCK_DETAIL = Object.freeze({
  /** Object-space noise frequency: the mock's `vMockPos * 6.0`. */
  freq: 6.0,
  /** The three fbm octaves, (weight, frequency). */
  fbm: Object.freeze([
    Object.freeze([0.5, 1.0]),
    Object.freeze([0.3, 2.1]),
    Object.freeze([0.2, 4.3]),
  ]) as readonly (readonly [number, number])[],
  /** The value-noise lattice hash: `p = fract(p * scale + offset) * gain; fract(x y z (x + y + z))`. */
  hashScale: 0.3183099,
  hashOffset: 0.1,
  hashGain: 17.0,
  /** Grain: `base + gain * fbm(q)`. */
  grainBase: 0.72,
  grainGain: 0.56,
  /** Speckle: `smoothstep(lo, hi, fbm(q * freq + offset))`, lifting to `gain`. */
  speckFreq: 3.7,
  speckOffset: 11.0,
  speckLo: 0.62,
  speckHi: 0.8,
  speckGain: 1.25,
  /** Cracks: `1 - smoothstep(0, width, |fbm(q * freq) - 0.5|)`, darkening by `dark` at the line. */
  crackFreq: 1.3,
  crackWidth: 0.015,
  crackDark: 0.35,
  /** The octave fade (departure 4): an octave fades to 0.5 between these LATTICE CELLS per pixel, 4 px and 2 px a cell. Value
   *  noise's feature period is 1.4 to 2 cells, so in cycles that is 5.6 to 8 px a cycle down to 2.8 to 4 px a cycle. */
  fadeLo: 0.25,
  fadeHi: 0.5,
  /** The crack width's floor as a fraction of its own width, so the smoothstep keeps edge0 < edge1 when every octave has faded. */
  crackWidthFloor: 0.001,
  /** The foot: `1 - smoothstep(0, band, h)`, mixing `mix` of the way toward `tone * tint`. */
  footBand: 0.16,
  footTint: Object.freeze([0.55, 0.47, 0.38]) as readonly [number, number, number],
  footMix: 0.65,
  /** Jitter: `j = hash(origin * freq)`; `tone * (base + gain j) * mix(1, tint, j - 0.5)`, clamped to [0, 1]. */
  jitterFreq: 3.1,
  jitterBase: 0.9,
  jitterGain: 0.2,
  jitterTint: Object.freeze([0.92, 1.0, 1.06]) as readonly [number, number, number],
});

/** The renderer-owned record the debug layer writes (1 drawn, 0 the plain tone). Shared by reference. */
export interface RockDetailUniforms {
  readonly strength: { value: number };
}

export function makeRockDetailUniforms(): RockDetailUniforms {
  return { strength: { value: 1 } };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The maths, once.
// ---------------------------------------------------------------------------------------------------------------------------------

type F3<T> = (x: T, y: T, z: T) => T;

/** The lattice hash, in [0, 1). */
export function rockHashOps<T>(o: Ops<T>, x: T, y: T, z: T): T {
  const k = ROCK_DETAIL;
  const c = (v: T): T => o.mul(o.fract(o.add(o.mul(v, o.lit(k.hashScale)), o.lit(k.hashOffset))), o.lit(k.hashGain));
  const a = c(x);
  const b = c(y);
  const d = c(z);
  return o.fract(o.mul(o.mul(o.mul(a, b), d), o.add(o.add(a, b), d)));
}

/** Trilinear value noise over the hash's integer lattice, smoothstep-faded, in [0, 1). */
export function rockNoiseOps<T>(o: Ops<T>, hash: F3<T>, x: T, y: T, z: T): T {
  const ix = o.floor(x);
  const iy = o.floor(y);
  const iz = o.floor(z);
  const fade = (v: T): T => {
    const f = o.fract(v);
    return o.mul(o.mul(f, f), o.sub(o.lit(3), o.mul(o.lit(2), f)));
  };
  const ux = fade(x);
  const uy = fade(y);
  const uz = fade(z);
  const h = (dx: number, dy: number, dz: number): T => hash(o.add(ix, o.lit(dx)), o.add(iy, o.lit(dy)), o.add(iz, o.lit(dz)));
  const z0 = o.mix(o.mix(h(0, 0, 0), h(1, 0, 0), ux), o.mix(h(0, 1, 0), h(1, 1, 0), ux), uy);
  const z1 = o.mix(o.mix(h(0, 0, 1), h(1, 0, 1), ux), o.mix(h(0, 1, 1), h(1, 1, 1), ux), uy);
  return o.mix(z0, z1, uz);
}

/** How far an octave of frequency `f` has faded at `footprint` (input units per pixel): 0 resolved, 1 gone to its mean. */
export function rockOctaveFadeOps<T>(o: Ops<T>, footprint: T, f: number): T {
  return o.smoothstep(o.lit(ROCK_DETAIL.fadeLo), o.lit(ROCK_DETAIL.fadeHi), o.mul(footprint, o.lit(f)));
}

/** Three octaves of `noise`, weights summing to 1, each faded to 0.5 by its footprint `w` (input units per pixel; 0 is the mock). */
export function rockFbmOps<T>(o: Ops<T>, noise: F3<T>, x: T, y: T, z: T, w: T): T {
  let sum: T | null = null;
  for (const [a, f] of ROCK_DETAIL.fbm) {
    const n = noise(o.mul(x, o.lit(f)), o.mul(y, o.lit(f)), o.mul(z, o.lit(f)));
    const term = o.mul(o.lit(a), o.mix(n, o.lit(0.5), rockOctaveFadeOps(o, w, f)));
    sum = sum === null ? term : o.add(sum, term);
  }
  if (sum === null) throw new Error('rock-detail: no fbm octave');
  return sum;
}

/** The fbm's surviving amplitude at footprint `w`: 1 with nothing faded, 0 with every octave gone. */
export function rockFbmAmplitudeOps<T>(o: Ops<T>, w: T): T {
  let sum: T | null = null;
  for (const [a, f] of ROCK_DETAIL.fbm) {
    const term = o.mul(o.lit(a), o.sub(o.lit(1), rockOctaveFadeOps(o, w, f)));
    sum = sum === null ? term : o.add(sum, term);
  }
  if (sum === null) throw new Error('rock-detail: no fbm octave');
  return sum;
}

/** What the detail reads at one fragment. */
export interface RockDetailInput<T> {
  /** The colour after the vertex and instance colours, linear. */
  readonly rgb: readonly [T, T, T];
  /** The part-local (unbatched) position. */
  readonly pos: readonly [T, T, T];
  /** `length(fwidth(pos))`, object units per pixel: each backend takes its own derivative and hands it in (`Ops` has none by
   *  design). 0 is the mock exactly (no octave fades). */
  readonly posRate: T;
  /** `rlRockH`: the height in the part's own box, 0 at the foot. */
  readonly height: T;
  /** The instance origin (the batching matrix's translation), world. */
  readonly origin: readonly [T, T, T];
  /** The debug layer's strength (1 drawn, 0 the plain tone). */
  readonly strength: T;
}

type F4<T> = (x: T, y: T, z: T, w: T) => T;

/** The levels a backend hands in (functions in its own program). `fbm`'s fourth argument is its footprint. */
export interface RockNoiseFns<T> {
  readonly hash: F3<T>;
  readonly fbm: F4<T>;
}

/**
 * The detail layer: the colour out. `bind` marks a value that is read more than once (identity on numbers and on the generated GLSL,
 * whose every operation is already its own statement; `.toVar()` on TSL nodes).
 */
export function rockDetailOps<T>(o: Ops<T>, fns: RockNoiseFns<T>, i: RockDetailInput<T>, bind: (v: T) => T = (v) => v): [T, T, T] {
  const k = ROCK_DETAIL;
  const lit = (n: number): T => o.lit(n);
  const qx = bind(o.mul(i.pos[0], lit(k.freq)));
  const qy = bind(o.mul(i.pos[1], lit(k.freq)));
  const qz = bind(o.mul(i.pos[2], lit(k.freq)));
  const scaled = (f: number, off: number): [T, T, T] => [
    o.add(o.mul(qx, lit(f)), lit(off)),
    o.add(o.mul(qy, lit(f)), lit(off)),
    o.add(o.mul(qz, lit(f)), lit(off)),
  ];
  // The footprint in q units per pixel, and in each fbm's own units (departure 4).
  const wq = bind(o.mul(i.posRate, lit(k.freq)));
  const wc = bind(o.mul(wq, lit(k.crackFreq)));
  // GENERIC: grain, speckle, cracks.
  const n1 = fns.fbm(qx, qy, qz, wq);
  const [sx, sy, sz] = scaled(k.speckFreq, k.speckOffset);
  const n2 = fns.fbm(sx, sy, sz, o.mul(wq, lit(k.speckFreq)));
  const [cx, cy, cz] = scaled(k.crackFreq, 0);
  const n3 = fns.fbm(cx, cy, cz, wc);
  const amp = bind(rockFbmAmplitudeOps(o, wc));
  const grain = o.add(lit(k.grainBase), o.mul(lit(k.grainGain), n1));
  const speck = o.smoothstep(lit(k.speckLo), lit(k.speckHi), n2);
  const crackWidth = o.mul(lit(k.crackWidth), o.max(amp, lit(k.crackWidthFloor)));
  const crack = o.sub(lit(1), o.smoothstep(lit(0), crackWidth, o.abs(o.sub(n3, lit(0.5)))));
  const crackDark = o.mul(o.mul(lit(k.crackDark), amp), crack);
  const generic = o.mul(o.mul(grain, o.sub(lit(1), crackDark)), o.mix(lit(1), lit(k.speckGain), speck));
  // X2: jitter (clamped), foot. (No edge chips: departure 3.)
  const jit = bind(fns.hash(o.mul(i.origin[0], lit(k.jitterFreq)), o.mul(i.origin[1], lit(k.jitterFreq)), o.mul(i.origin[2], lit(k.jitterFreq))));
  const jitGain = o.add(lit(k.jitterBase), o.mul(lit(k.jitterGain), jit));
  const jitT = o.sub(jit, lit(0.5));
  const foot = o.sub(lit(1), o.smoothstep(lit(0), lit(k.footBand), i.height));
  const shared = bind(o.mul(generic, jitGain));
  const out = (ch: 0 | 1 | 2): T => {
    const jittered = o.clamp01(o.mul(o.mul(i.rgb[ch], shared), o.mix(lit(1), lit(k.jitterTint[ch]), jitT)));
    const footed = o.mul(jittered, o.mix(lit(1), lit(k.footTint[ch]), o.mul(lit(k.footMix), foot)));
    return o.mix(i.rgb[ch], footed, i.strength);
  };
  return [out(0), out(1), out(2)];
}

/** The detail on plain numbers: the test oracle's subject, and what a probe reads. */
export function rockDetailRgb(i: RockDetailInput<number>): [number, number, number] {
  const hash: F3<number> = (x, y, z) => rockHashOps(NUMBER_OPS, x, y, z);
  const noise: F3<number> = (x, y, z) => rockNoiseOps(NUMBER_OPS, hash, x, y, z);
  const fbm: F4<number> = (x, y, z, w) => rockFbmOps(NUMBER_OPS, noise, x, y, z, w);
  return rockDetailOps(NUMBER_OPS, { hash, fbm }, i);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The legacy GLSL, generated from the body above.
// ---------------------------------------------------------------------------------------------------------------------------------

/** A float literal GLSL ES 3.00 accepts, negatives parenthesised. */
function glslFloat(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`rock-detail: ${n} is not a GLSL float`);
  const s = Number.isInteger(n) ? n.toFixed(1) : String(n);
  return n < 0 ? `( ${s} )` : s;
}

/** An `Ops<string>` that writes each operation as its own `float` statement into `lines` (and returns the temporary's name), and
 *  `call`, which does the same for a call to one of the generated functions: so nothing is evaluated twice. */
export function glslOps(lines: string[], prefix: string): Ops<string> & { call(name: string): (...args: string[]) => string } {
  let n = 0;
  const emit = (expr: string): string => {
    const name = `${prefix}${n++}`;
    lines.push(`  float ${name} = ${expr};`);
    return name;
  };
  return {
    call: (name) => (...args) => emit(`${name}( ${args.join(', ')} )`),
    lit: glslFloat,
    add: (a, b) => emit(`${a} + ${b}`),
    sub: (a, b) => emit(`${a} - ${b}`),
    mul: (a, b) => emit(`${a} * ${b}`),
    div: (a, b) => emit(`${a} / ${b}`),
    sin: (a) => emit(`sin( ${a} )`),
    clamp01: (a) => emit(`clamp( ${a}, 0.0, 1.0 )`),
    length2: (x, y) => emit(`length( vec2( ${x}, ${y} ) )`),
    mix: (a, b, t) => emit(`mix( ${a}, ${b}, ${t} )`),
    selectLt: (a, b, x, y) => emit(`( ${a} < ${b} ) ? ${x} : ${y}`),
    fract: (a) => emit(`fract( ${a} )`),
    clamp: (a, lo, hi) => emit(`clamp( ${a}, ${glslFloat(lo)}, ${glslFloat(hi)} )`),
    smoothstep: (e0, e1, x) => emit(`smoothstep( ${e0}, ${e1}, ${x} )`),
    min: (a, b) => emit(`min( ${a}, ${b} )`),
    max: (a, b) => emit(`max( ${a}, ${b} )`),
    abs: (a) => emit(`abs( ${a} )`),
    floor: (a) => emit(`floor( ${a} )`),
    step: (edge, x) => emit(`step( ${edge}, ${x} )`),
    pow: (a, b) => emit(`pow( ${a}, ${b} )`),
    cos: (a) => emit(`cos( ${a} )`),
    atan2: (y, x) => emit(`atan( ${y}, ${x} )`),
    sqrt: (a) => emit(`sqrt( ${a} )`),
    exp: (a) => emit(`exp( ${a} )`),
    sign: (a) => emit(`sign( ${a} )`),
  };
}

/** A `float name( float p0, ... )` whose body is `body` run on `glslOps`, its parameters named `params`. */
function glslFunction(name: string, params: readonly string[], body: (o: ReturnType<typeof glslOps>, ...p: string[]) => string): string {
  const lines: string[] = [];
  const result = body(glslOps(lines, 't'), ...params);
  return `float ${name}( ${params.map((p) => `float ${p}`).join(', ')} ) {\n${lines.join('\n')}\n  return ${result};\n}`;
}

/** The three function definitions, in dependency order. */
export function rockFunctionsGlsl(): string {
  return [
    glslFunction('rlRockHash', ['x', 'y', 'z'], (o, x, y, z) => rockHashOps(o, x as string, y as string, z as string)),
    glslFunction('rlRockNoise', ['x', 'y', 'z'], (o, x, y, z) => rockNoiseOps(o, o.call('rlRockHash'), x as string, y as string, z as string)),
    glslFunction('rlRockFbm', ['x', 'y', 'z', 'w'], (o, x, y, z, w) => rockFbmOps(o, o.call('rlRockNoise'), x as string, y as string, z as string, w as string)),
  ].join('\n');
}

const STRENGTH_UNIFORM = 'uRockDetail';

/** The fragment block spliced after `#include <color_fragment>`: `diffuseColor.rgb` in, detailed `diffuseColor.rgb` out. */
export function rockDetailFragmentGlsl(): string {
  const lines: string[] = [];
  const o = glslOps(lines, 'rlR');
  const rgb = rockDetailOps(
    o,
    { hash: o.call('rlRockHash'), fbm: o.call('rlRockFbm') },
    {
      rgb: ['diffuseColor.r', 'diffuseColor.g', 'diffuseColor.b'],
      pos: ['vRockPos.x', 'vRockPos.y', 'vRockPos.z'],
      posRate: 'length( fwidth( vRockPos ) )',
      height: 'vRockH',
      origin: ['vRockOrigin.x', 'vRockOrigin.y', 'vRockOrigin.z'],
      strength: STRENGTH_UNIFORM,
    }
  );
  return `{\n${lines.join('\n')}\n  diffuseColor.rgb = vec3( ${rgb[0]}, ${rgb[1]}, ${rgb[2]} );\n}`;
}

const VARYINGS = `varying vec3 vRockPos;
varying vec3 vRockOrigin;
varying float vRockH;`;

/** The vertex declarations (after `#include <common>`). */
export const ROCK_VERTEX_DECLS = `${VARYINGS}\nattribute float ${ROCK_HEIGHT_ATTRIBUTE};`;

/** After `#include <begin_vertex>` (the batching matrix is declared by `batching_vertex`, which three runs before it). */
export const ROCK_VERTEX_CHUNK = `vRockPos = position;
vRockH = ${ROCK_HEIGHT_ATTRIBUTE};
#ifdef USE_BATCHING
vRockOrigin = batchingMatrix[ 3 ].xyz;
#else
vRockOrigin = vec3( 0.0 );
#endif`;

function spliceAfter(src: string, anchor: string, text: string): string {
  const at = src.indexOf(anchor);
  if (at < 0) throw new Error(`rockDetailMaterial: the shader has no "${anchor}" to splice after (three changed its chunks?)`);
  return src.slice(0, at + anchor.length) + `\n${text}` + src.slice(at + anchor.length);
}

/** The two shader texts with the detail spliced in (exported for the program tests). */
export function patchRockDetail(shader: { vertexShader: string; fragmentShader: string }): void {
  shader.vertexShader = spliceAfter(spliceAfter(shader.vertexShader, '#include <common>', ROCK_VERTEX_DECLS), '#include <begin_vertex>', ROCK_VERTEX_CHUNK);
  const fragDecls = `${VARYINGS}\nuniform float ${STRENGTH_UNIFORM};\n${rockFunctionsGlsl()}`;
  shader.fragmentShader = spliceAfter(spliceAfter(shader.fragmentShader, '#include <common>', fragDecls), '#include <color_fragment>', rockDetailFragmentGlsl());
}

/** A `rockDetailMaterial`: the ramp material plus the record its splice (and its node twin) reads. */
export type RockDetailMaterial = THREE.MeshStandardMaterial & { readonly rlRockDetail: RockDetailUniforms };

/** `rampMaterial(ramp)` with the detail layer, its strength bound to `rec` by reference. */
export function rockDetailMaterial(ramp: readonly string[], rec: RockDetailUniforms): RockDetailMaterial {
  const material = Object.assign(rampMaterial(ramp), { rlRockDetail: rec });
  material.onBeforeCompile = (shader) => {
    shader.uniforms[STRENGTH_UNIFORM] = rec.strength;
    patchRockDetail(shader);
  };
  material.customProgramCacheKey = () => ROCK_DETAIL_KEY;
  return material;
}

/**
 * Writes `rlRockH` onto every rock part of one `<family>_<variant>` key, IN PLACE and once (the `addNatureAttribute` shape): the
 * vertex's height normalised to the box of ALL the key's rock parts, so a key exported as several rock sub-meshes shares one foot.
 */
export function addRockHeightAttribute(parts: readonly { role: string; geometry: THREE.BufferGeometry }[]): void {
  const rocks = parts.filter((p) => p.role === 'rock');
  if (rocks.length === 0) return;
  let lo = Infinity;
  let hi = -Infinity;
  for (const { geometry } of rocks) {
    const pos = geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
  }
  const span = hi - lo;
  for (const { geometry } of rocks) {
    if (geometry.getAttribute(ROCK_HEIGHT_ATTRIBUTE) !== undefined) continue;
    const pos = geometry.getAttribute('position');
    const out = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) out[i] = span > 0 ? (pos.getY(i) - lo) / span : 0;
    geometry.setAttribute(ROCK_HEIGHT_ATTRIBUTE, new THREE.BufferAttribute(out, 1));
  }
}
