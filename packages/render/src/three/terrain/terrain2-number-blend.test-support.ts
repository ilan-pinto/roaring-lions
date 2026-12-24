/**
 * GH-3114: the terrain2 blend on NUMBERS, as the node twin is meant to wire it, for two specs: `ground-maths.terrain2.test.ts`
 * (against the legacy oracle) and `mesh.node.terrain2-eval.test.ts` (the reference where legacy has none: a height-blend stage).
 *
 * `VEC` is `Ops` over number vectors (as `ground-maths.test.ts`'s harness, with every op lifted), a length-1 vector broadcasting. `shared` builds the taps,
 * knobs and terrain2 parts of one fragment from an oracle `Sample` and runs `groundBlend`. Test support only.
 */
import { NUMBER_OPS, type Ops } from '../fog-ops';
import { antiTileWeights } from './anti-tile';
import { groundBlend, type BlendVec, type GroundKnobs, type GroundStage, type GroundTaps, type GroundTerrain2 } from './ground-maths';
import { heightOfAlpha, hexHeightBlend, mottledOpen, slotHeight, terrain2RawWeights } from './terrain2';
import type { Knobs, Rgb, Sample } from './terrain2-legacy-oracle.test-support';

export type V = readonly number[];
const n = NUMBER_OPS;
export const at = (x: V, i: number): number => x[x.length === 1 ? 0 : i] as number;
/** Every op of `NUMBER_OPS`, run channel by channel: a length-1 vector broadcasts, and a plain number argument (a literal bound) passes through. */
const lift =
  (fn: (...xs: number[]) => number) =>
  (...args: Array<V | number>): V => {
    const len = Math.max(1, ...args.map((a) => (typeof a === 'number' ? 1 : a.length)));
    return Array.from({ length: len }, (_, i) => fn(...args.map((a) => (typeof a === 'number' ? a : at(a, i)))));
  };
export const VEC = Object.fromEntries(Object.entries(n).map(([k, fn]) => [k, lift(fn as (...xs: number[]) => number)])) as unknown as Ops<V>;
export const BV: BlendVec<V> = { luma: (c) => [0.2126 * at(c, 0) + 0.7152 * at(c, 1) + 0.0722 * at(c, 2)], one3: [1, 1, 1] };

/** What a slot that is not tapped is fed: `skipped slots as the twin feeds them` gives it the slot's own mean (a ratio of exactly 1, as legacy's (1, 1, 1) after its division) and height 0. */
export type Feed = 'every texel' | 'skipped slots as the twin feeds them' | 'raw weights built by the blend';

export function shared(s: Sample, u: Knobs, feed: Feed, handed?: readonly V[], stage?: GroundStage<V>): V {
  const top = VEC.step([s.wall], [-0.5]);
  const m = VEC.div(VEC.sub(VEC.mul([s.macro], [255]), [128]), [127]);
  const five = [VEC.mul(top, [s.a[0]]), VEC.add(VEC.mul(top, [s.a[1]]), VEC.mul(VEC.sub([1], top), VEC.max([s.wall], [0]))), VEC.mul(top, [s.a[2]]), VEC.mul(top, [s.a[3]]), VEC.mul(top, [s.b[0]])];
  const raw = terrain2RawWeights(VEC, five, top, m, [u.soilBias]);
  const texels: V[] = [mottledOpen(VEC, BV.one3, s.sand, s.mottle.slice(0, 3), u.mottleMean, [u.mottleStrength])];
  const heights: V[] = [slotHeight(VEC, [u.hasHeight[0] as number], heightOfAlpha(VEC, [s.mottle[3]]))];
  s.hex.forEach((hex, j) => {
    const slot = j + 1;
    const skip = feed === 'skipped slots as the twin feeds them' && !(at(raw[slot] as V, 0) > 0);
    let texel: V = [...(u.mean[slot] as Rgb)];
    let height: V = [0];
    if (!skip) {
      const h = hex.texels.map((t) => heightOfAlpha(VEC, [t[3]])) as [V, V, V];
      const blend = hexHeightBlend(VEC, antiTileWeights, [[hex.bary[0]], [hex.bary[1]], [hex.bary[2]]], h);
      texel = hex.texels.map((t, i) => VEC.mul(t.slice(0, 3), blend.w[i] as V)).reduce((acc, x) => VEC.add(acc, x));
      height = blend.height;
    }
    texels.push(texel);
    heights.push(slotHeight(VEC, [u.hasHeight[slot] as number], height));
  });
  const taps: GroundTaps<V> = {
    vertexTone: s.vertexTone,
    wall: [s.wall],
    slotTexels: texels.slice(0, 5),
    controlA: [[s.a[0]], [s.a[1]], [s.a[2]], [s.a[3]]],
    controlB: [[s.b[0]], [s.b[1]], [s.b[2]], [s.b[3]]],
    grainTexel: s.grain,
    macroTexel: [s.macro],
  };
  const knobs: GroundKnobs<V> = {
    strengths: u.strength.slice(0, 5).map((x) => [x]),
    means: u.mean.slice(0, 5),
    grainMean: u.mean[4] as Rgb,
    roadOn: [u.roadOn],
    grainGain: [u.grainGain],
    roadTone: u.roadTone,
    shoulderTone: u.shoulderTone,
    rutTone: u.rutTone,
    macroAmp: [u.macroAmp],
    macroBright: u.macroBright,
    macroDark: u.macroDark,
  };
  const t2: GroundTerrain2<V> = {
    soilTexel: texels[5] as V,
    soilMean: u.mean[5] as Rgb,
    soilStrength: [u.strength[5] as number],
    soilTone: u.soilTone,
    soilBias: [u.soilBias],
    heights,
    ...(feed === 'raw weights built by the blend' ? {} : { raw: handed ?? raw }),
  };
  return groundBlend(VEC, BV, 1, taps, knobs, stage, t2).colour;
}
