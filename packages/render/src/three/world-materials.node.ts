/**
 * GH-943 WebGPU P3 (T3): the soot recolour of a textured wreck (`world-materials.ts`'s `charredTexturedMaterial`) as a term of the
 * node unit twin (`units/unit-material.node.ts`), segment `rl-soot`. It writes the COLOUR slot and REPLACES the map stage, as the
 * legacy chunk replaces the map chunk: `min(color * luma(texel), 1)`, alpha the texel's (`sootOps`, the one body the number tests
 * run). `color` is the object's own legacy colour (object-scoped, ruling P3-R3): the per-vehicle soot gain rides in it, and a scar
 * written on a clone reaches the twin with no rebuild.
 *
 * **The flat roughness numbers (GH-3173) need nothing here.** `texturedMaterial` and `charredTexturedMaterial` now keep the number a
 * flat metal-roughness picture became (0.8, where the picture gave 1 x 204/255). The unit twin reads the drawn object's own `roughness`
 * and `metalness`, times a picture only where the bake still has one, so it draws the same product; the other two routes below copy
 * both fields.
 *
 * **The two-byte normal maps (GH-3173) need nothing here.** `packNormalMaps` stores a bake's tangent-space normal map as `RGFormat`, so
 * its blue is not on the card. On the legacy path three's `USE_PACKED_NORMALMAP` works the third value out; on the node path three's own
 * `MaterialNode` does (scope NORMAL: an RG `normalMap` sets `unpackNormalMode`, and `NormalMapNode` writes sqrt(1 - dot(xy, xy))), in
 * WGSL and GLSL. Every textured body keeps that stock normal: the converted building bake, the unit twin (this soot, and the running
 * gear, which turns the geometry normal under the map) and the cut building's twin. **A twin that sets its own `normalNode` over a
 * bake's normal map has to set `unpackNormalMode` too**: without it three writes 0 for the third value, a normal lying flat in the
 * wall. `world-materials.node.test.ts` holds them.
 *
 * One limit is three's: its program cache key (`RenderObject.getMaterialCacheKey`) holds a texture's mapping and not its format, so a
 * four-byte and a two-byte normal map in otherwise equal materials would share whichever program was built first. No shipped model
 * draws a four-byte one: `tools/src/vehicle_flat_pictures.test.ts` loads them all.
 *
 * Imports TYPES of the legacy file only: the maths arrives as values (`SootMaths`).
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type { sootOps } from './world-materials';
import type { UnitTerm, UnitTermContext } from './units/unit-material.node';

/** The soot's shared maths, injected (`MATERIAL_MATHS.unit.soot`). */
export interface SootMaths {
  readonly sootOps: typeof sootOps;
}

export const SOOT_SEGMENT = 'rl-soot';

export function sootTerms(maths: SootMaths): readonly UnitTerm[] {
  return [
    {
      segment: SOOT_SEGMENT,
      apply(ctx: UnitTermContext): void {
        const texel = ctx.texel;
        if (texel === null) throw new Error(`node unit: a ${SOOT_SEGMENT} material ("${ctx.legacy.name}") has no map (charredTexturedMaterial requires one)`);
        const { T, o } = ctx;
        const c = ctx.materialColor;
        const s = maths.sootOps(o, [c.x, c.y, c.z], [texel.x, texel.y, texel.z, texel.w]);
        ctx.color = T.vec4(s[0], s[1], s[2], s[3]).toVar('rlUnitColorSoot');
      },
    },
  ];
}
