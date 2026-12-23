/**
 * GH-3103: the body blood stain (`blood.ts`, `blood-maths.ts`) as a term of the node unit twin (`unit-material.node.ts`), segment
 * `rl-blood`, so a WebGPU boot bleeds exactly as the legacy one does. It writes the COLOUR slot (the stained colour, on the colour the
 * earlier terms left, as the legacy splice runs after `#include <color_fragment>`) and the two SURFACE slots (a stained pixel loses
 * its metalness and takes roughness 0.72, so red never shows as a pink point on red metal).
 *
 * What differs per man is read per drawn OBJECT from that object's own legacy material (`userData.rlBloodRecord`, which every
 * `Material.clone` carries): the seed, the birth date, lie or stand, the eight wound points and the three ramp tones. The clock
 * (`bloodNow`) is one uniform for all, re-read every render. The part mask is the geometry's own `rlBloodPart` attribute, baked once
 * per TEMPLATE (`addBloodParts`), and the REST position is `positionGeometry` (before skinning), as the legacy `position` is.
 *
 * Imports TYPES of the legacy file only: the maths arrives as values (`BloodMaths`).
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type { BLOOD_STAIN_ROUGHNESS, bloodNow, bloodStainOps } from './blood-maths';
import type { UN, UnitTerm, UnitTermContext } from './unit-material.node';

/** The stain's shared maths and the names the legacy side owns, injected (`MATERIAL_MATHS.unit.blood`). */
export interface BloodMaths {
  readonly bloodStainOps: typeof bloodStainOps;
  readonly bloodNow: typeof bloodNow;
  readonly stainRoughness: typeof BLOOD_STAIN_ROUGHNESS;
  /** `userData` key of a bloodied material's record (`BLOOD_RECORD_KEY`). */
  readonly recordKey: string;
  /** The geometry attribute that says which figure's torso, pelvis or thigh a vertex is (`BLOOD_PART_ATTRIBUTE`). */
  readonly partAttribute: string;
  readonly maxFigures: number;
}

export const BLOOD_NODE_SEGMENT = 'rl-blood';

interface RecordLike {
  readonly seed: number;
  readonly birth: number;
  readonly lie: number;
  readonly wounds: readonly (readonly number[])[];
  readonly tones: readonly (readonly number[])[];
}

export function bloodTerms(maths: BloodMaths): readonly UnitTerm[] {
  return [
    {
      segment: BLOOD_NODE_SEGMENT,
      apply(ctx: UnitTermContext): void {
        const { T, o, W } = ctx;
        const recordOf = (l: { userData?: unknown }): RecordLike | undefined => (l.userData as Record<string, RecordLike | undefined> | undefined)?.[maths.recordKey];
        // One Vector3 list per record (a record is one man's, JSON-copied per material), so a frame allocates nothing.
        const cache = new WeakMap<object, { wounds: InstanceType<typeof W.Vector3>[]; tones: InstanceType<typeof W.Vector3>[] }>();
        const vecs = (r: RecordLike): { wounds: InstanceType<typeof W.Vector3>[]; tones: InstanceType<typeof W.Vector3>[] } => {
          let hit = cache.get(r);
          if (hit === undefined) {
            const v = (a: readonly number[] | undefined): InstanceType<typeof W.Vector3> => new W.Vector3(a?.[0] ?? 0, a?.[1] ?? 0, a?.[2] ?? 0);
            hit = { wounds: r.wounds.map(v), tones: r.tones.map(v) };
            cache.set(r, hit);
          }
          return hit;
        };
        const zero = (n: number): InstanceType<typeof W.Vector3>[] => Array.from({ length: n }, () => new W.Vector3());
        const seed = ctx.objectUniform((l) => recordOf(l)?.seed, 0, 'uBloodSeed');
        const birth = ctx.objectUniform((l) => recordOf(l)?.birth, 0, 'uBloodBirth');
        const lie = ctx.objectUniform((l) => recordOf(l)?.lie, 0, 'uBloodLie');
        const wounds = ctx.objectArray((l) => {
          const r = recordOf(l);
          return r === undefined ? undefined : vecs(r).wounds;
        }, zero(maths.maxFigures), 'vec3', 'uBloodW');
        const tones = ctx.objectArray((l) => {
          const r = recordOf(l);
          return r === undefined ? undefined : vecs(r).tones;
        }, zero(3), 'vec3', 'uBloodCol');
        const now = ctx.renderUniform(() => maths.bloodNow.value, 'uBloodNow');

        const part = T.attribute(maths.partAttribute, 'float');
        const rest = T.positionGeometry;
        // `int(part + 0.5) - 1` is the figure (a vertex of no figure has part 0: active 0, and its figure index is clamped to 0).
        const fig = o.max(o.sub(o.floor(o.add(part, o.lit(0.5))), o.lit(1)), o.lit(0));
        const wound = wounds.element(T.int(fig));
        const col = (i: number): UN => tones.element(i);
        const d = ctx.color;
        const r = maths.bloodStainOps(o, {
          rest: [rest.x, rest.y, rest.z],
          wound: [wound.x, wound.y, wound.z],
          age: o.sub(now, birth),
          seed: o.add(seed, o.mul(fig, o.lit(7.31))),
          lie,
          active: o.step(o.lit(0.5), part),
          fresh: [col(0).x, col(0).y, col(0).z],
          mid: [col(1).x, col(1).y, col(1).z],
          dry: [col(2).x, col(2).y, col(2).z],
          rgb: [d.x, d.y, d.z],
        });
        ctx.color = T.vec4(T.vec3(r.rgb[0], r.rgb[1], r.rgb[2]), d.w).toVar('rlUnitColorBlood');
        ctx.metalness = ctx.metalness.mul(o.sub(o.lit(1), r.k)) as UN;
        ctx.roughness = o.mix(ctx.roughness, o.lit(maths.stainRoughness), r.k) as UN;
      },
    },
  ];
}
