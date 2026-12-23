/**
 * GH-3103: the body stain's arithmetic, written once against `Ops<T>` (`NUMBER_OPS` in the tests, TSL in the node twin
 * `blood.node.ts`). THREE-FREE on purpose (the bundle census): the legacy GLSL in `blood.ts` is the same rule written by hand, and
 * `blood-maths.test.ts` pins this body against a literal transcription of that GLSL.
 *
 * `rest` is the vertex's REST position (before skinning), `wound` the man's wound point for this figure in the same space, `age`
 * seconds since the stain began on the sim clock, `seed` the per-figure seed (`uBloodSeed + figure * 7.31`), `lie` 1 for a man who
 * is already down (the stain then hangs in all directions) and 0 for one who is standing, `active` 1 for a vertex that belongs to
 * a figure's torso, pelvis or thigh and 0 for one that takes no blood (every mix is then by 0 and `k` is 0).
 *
 * It answers the stained colour and `k`, how much stain this pixel carries: the surface rule (no metal, roughness 0.72) is built
 * from it. Presentation only.
 */
import type { Ops } from '../fog-ops';

/** One clock for every bloodied material: seconds on the SIM clock, written once a frame (`ThreeRenderer`). */
export const bloodNow: { value: number } = { value: 0 };

/** On a bloodied MATERIAL: the man's stain record (`BloodRecord`, `blood.ts`), read by the node twin per drawn object. */
export const BLOOD_RECORD_KEY = 'rlBloodRecord';
/** The per-vertex part attribute: 0 = takes no blood, k = the k-th figure's torso, pelvis or thigh. */
export const BLOOD_PART_ATTRIBUTE = 'rlBloodPart';
/** The most figures a type may carry; a team with more would need a wider uniform array (the test over the roster pins the real maximum). */
export const BLOOD_MAX_FIGURES = 8;

/** The surface a stained pixel takes: no bare metal, and this roughness (cloth soaked through; a lit wet patch on metal was a pink pixel). */
export const BLOOD_STAIN_ROUGHNESS = 0.72;

type V3<T> = readonly [T, T, T];

export interface BloodStainInput<T> {
  readonly rest: V3<T>;
  readonly wound: V3<T>;
  readonly age: T;
  readonly seed: T;
  readonly lie: T;
  readonly active: T;
  readonly fresh: V3<T>;
  readonly mid: V3<T>;
  readonly dry: V3<T>;
  readonly rgb: V3<T>;
}

export function bloodStainOps<T>(o: Ops<T>, i: BloodStainInput<T>): { rgb: [T, T, T]; k: T } {
  const L = (n: number): T => o.lit(n);
  const age = o.max(i.age, L(0));
  const grow = o.smoothstep(L(0), L(5), age);
  const px = o.sub(i.rest[0], i.wound[0]);
  const py = o.sub(i.rest[1], i.wound[1]);
  const pz = o.sub(i.rest[2], i.wound[2]);
  // A standing man's stain does not climb: below the wound it is squashed (0.40), above it is whole; a man who is down has it whole.
  const dy = o.mul(py, o.selectLt(py, L(0), o.mix(L(0.4), L(1), i.lie), L(1)));
  const len3 = (x: T, y: T, z: T): T => o.sqrt(o.add(o.add(o.mul(x, x), o.mul(y, y)), o.mul(z, z)));
  const dd = len3(px, dy, pz);
  const nz = o.mul(
    o.mul(o.sin(o.add(o.mul(px, L(41)), i.seed)), o.sin(o.add(o.mul(py, L(31)), o.mul(i.seed, L(1.7))))),
    o.sin(o.add(o.mul(pz, L(37)), o.mul(i.seed, L(2.3))))
  );
  const rad = o.mul(o.mul(L(0.21), o.mix(L(0.3), L(1), grow)), o.add(L(1), o.mul(L(0.45), nz)));
  const mask = o.sub(L(1), o.smoothstep(o.mul(rad, L(0.55)), rad, dd));
  const pl = len3(px, py, pz);
  const core = o.sub(L(1), o.smoothstep(L(0.035), L(0.055), pl));
  const rim = o.sub(L(1), o.smoothstep(L(0.055), L(0.095), pl));
  const toMid = o.smoothstep(L(8), L(30), age);
  const toDry = o.smoothstep(L(30), L(120), age);
  const rlIn = o.mul(o.smoothstep(L(0), L(0.8), age), i.active);
  const out: T[] = [];
  for (let c = 0; c < 3; c++) {
    const stain = o.mix(o.mix(i.fresh[c] as T, i.mid[c] as T, toMid), i.dry[c] as T, toDry);
    const wet = o.mix(i.fresh[c] as T, i.mid[c] as T, o.mul(toMid, L(0.5)));
    let d = i.rgb[c] as T;
    d = o.mix(d, stain, o.mul(o.mul(mask, L(0.93)), rlIn));
    d = o.mix(d, wet, o.mul(o.mul(rim, L(0.95)), rlIn));
    d = o.mix(d, o.mul(i.dry[c] as T, L(0.55)), o.mul(core, rlIn));
    out.push(d);
  }
  return { rgb: [out[0] as T, out[1] as T, out[2] as T], k: o.mul(o.max(mask, rim), rlIn) };
}

/**
 * Dusk lifts the DRY blood tone (GH-3103, Old Mac's Metal pictures): a pool is the lit ground times (tone / ground albedo), and the dusk
 * grade lifts blue in near-black. The dry tone #4A2012 lands at about 6-18 on the screen against a ground of (84, 64, 40), so the blue lift
 * wins and the pool reads blue-black ((6, 4, 11) on one side, (18, 7, 12) on the other). Lifted by this factor in sRGB it keeps its hue
 * (red the largest channel, at about twice green) and sits nearer the ground's value. Dawn and day are untouched. The factor is a first
 * reading, not a measurement: the pictures at dusk are the witness, and it is the one number to turn.
 */
export const BLOOD_DUSK_DRY_LIFT = 1.9;

/** The dry tone `hex` ('#RRGGBB') under `light`: lifted at dusk, as given otherwise. */
export function bloodDryHexFor(hex: string, light: 'dawn' | 'day' | 'dusk'): string {
  if (light !== 'dusk') return hex;
  const h = hex.charAt(0) === '#' ? hex.slice(1) : hex;
  const ch = (i: number): string => Math.min(255, Math.round(parseInt(h.slice(i, i + 2), 16) * BLOOD_DUSK_DRY_LIFT)).toString(16).padStart(2, '0');
  return `#${ch(0)}${ch(2)}${ch(4)}`.toUpperCase();
}
