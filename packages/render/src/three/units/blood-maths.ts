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
 * Dusk lifts the blood ramp (GH-3103, Old Mac's Metal pictures). A pool is the lit ground times (tone / ground albedo), and the dusk grade
 * lifts blue in near-black, so the palette's tones land at about 6 to 20 on the screen against a ground of (83, 64, 40) and read blue-black.
 * Each tone is lifted in sRGB by its own factor, which keeps its hue (red the largest channel) and brings it nearer the ground's value.
 * The factors are READINGS from the pictures, not derived: fresh 1.4 gives red 72 / 71, drying (1.6 gave 58 / 53, 1.9 gave 74 / 71) 1.7, dry
 * 2.3 gives red 61 / 56 (the lead's reading on KDF / Sarim ground). They are chosen so a pool never brightens as it ages: the lifted red
 * channel goes down fresh, drying, dry (`blood-maths.test.ts`). Dawn and day are untouched, and nothing here keys on weather.
 */
export const BLOOD_DUSK_LIFT = { fresh: 1.4, mid: 1.7, dry: 2.3 } as const;

/**
 * The BODY's dusk factors (Old Mac's dusk pictures, the second round). The lift above was read off the GROUND, where the dusk grade sinks a
 * pool into near-black; a stain on a uniform is lit by the same dusk sun and needs no help, and with the ground's factors it glowed (on the
 * KDF dead the brightest thing in the frame; Sarim's light cloth turned the dry tone orange at x2.3). Start at x1.0: the stain keeps its
 * palette tone at dusk. The rule (`blood-maths.test.ts`): no tone is brighter in red than FRESH blood by day, and the dry tone reads brown,
 * not orange. A reading from the pictures may raise a factor, and no further than the rule allows.
 */
export const BLOOD_BODY_DUSK_LIFT = { fresh: 1, mid: 1, dry: 1 } as const;

/** The ramp tone `hex` ('#RRGGBB') of kind `tone` under `light`: lifted at dusk by `BLOOD_DUSK_LIFT[tone]`, as given otherwise. */
export function bloodToneHexFor(hex: string, light: 'dawn' | 'day' | 'dusk', tone: 'fresh' | 'mid' | 'dry', lift: Readonly<Record<'fresh' | 'mid' | 'dry', number>> = BLOOD_DUSK_LIFT): string {
  if (light !== 'dusk') return hex;
  const h = hex.charAt(0) === '#' ? hex.slice(1) : hex;
  const ch = (i: number): string => Math.min(255, Math.round(parseInt(h.slice(i, i + 2), 16) * lift[tone])).toString(16).padStart(2, '0');
  return `#${ch(0)}${ch(2)}${ch(4)}`.toUpperCase();
}
