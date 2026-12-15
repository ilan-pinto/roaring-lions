/**
 * GH-1438 E14: a civilian's clothing hue and chroma shift (`civilian-hue.ts`) as a term of the node unit twin
 * (`unit-material.node.ts`), segment `rl-civ-hue`. It writes the COLOUR slot, on the colour the map chunk left (the object's
 * colour times the texel), as the legacy splice does right after `#include <map_fragment>`.
 *
 * The one uniform, `uCivHue` (a `vec2 (a, b)`), is read PER DRAWN OBJECT from that object's own legacy material
 * (`userData.rlCivHue`, which every `Material.clone` carries), so the twin the adoption shares by base serves all 25 looks of a
 * role with one program, exactly as the legacy path shares one program across them.
 *
 * Imports TYPES of the legacy file only: the maths arrives as values (`CivilianHueMaths`).
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type { civilianHueOf, civilianHueOps } from './civilian-hue';
import type { UN, UnitTerm, UnitTermContext } from './unit-material.node';

/** The hue shift's shared maths, injected (`MATERIAL_MATHS.unit.hue`). */
export interface CivilianHueMaths {
  readonly civilianHueOps: typeof civilianHueOps;
  readonly civilianHueOf: typeof civilianHueOf;
}

export const CIVILIAN_HUE_NODE_SEGMENT = 'rl-civ-hue';

export function civilianHueTerms(maths: CivilianHueMaths): readonly UnitTerm[] {
  return [
    {
      segment: CIVILIAN_HUE_NODE_SEGMENT,
      apply(ctx: UnitTermContext): void {
        const { T, o } = ctx;
        // One Vector2 per distinct (a, b) (25 at most), so the per-object read allocates nothing; the identity for no hue.
        const pairs = new Map<string, InstanceType<typeof ctx.W.Vector2>>();
        const identity = new ctx.W.Vector2(1, 0);
        const ab = ctx.objectUniform(
          (l) => {
            const v = maths.civilianHueOf(l);
            if (v === null) return identity;
            const key = `${v.a},${v.b}`;
            let hit = pairs.get(key);
            if (hit === undefined) {
              hit = new ctx.W.Vector2(v.a, v.b);
              pairs.set(key, hit);
            }
            return hit;
          },
          identity,
          'uCivHue'
        );
        const d = ctx.color;
        const r = maths.civilianHueOps(o, { rgb: [d.x, d.y, d.z], a: ab.x as UN, b: ab.y as UN });
        ctx.color = T.vec4(T.vec3(r[0], r[1], r[2]), d.w).toVar('rlUnitColorHue');
      },
    },
  ];
}
