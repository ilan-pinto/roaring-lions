/**
 * GH-1226 (S2): the height-blend FIELD: the relief bake (`relief-bake.ts`, which says what each byte is and how it splices) under the
 * height blend's own marker. The texture wrapper is `height-blend-texture.ts`, the one sibling that imports three, so the
 * `@lions/render/terrain` barrel (and the app's census) stays three-free.
 *
 * THE DEFAULT RENDERER NEVER LOADS THIS MODULE: the height blend is drawn on the WebGPU path alone, and the bundle census looks for
 * the marker in the main and ThreeRenderer chunks. What the default renderer shares with it (the pasture, GH-3392) lives in
 * `relief-bake.ts`; import that.
 * Design: `docs/superpowers/specs/2026-11-12-gh1226-height-blend-design.md`, section 3.1.
 */
import { bakeReliefField, type HeightBlendFieldData } from './relief-bake';
import type { TerrainSurface } from './surface';

export * from './relief-bake';

/** The marker of the module (the bundle pin L1 in the design, section 3.6, looks for it in the main and ThreeRenderer chunks). Must equal nothing else. */
export const HEIGHT_BLEND_FIELD_MARKER = 'rl-height-blend-field';

/** The whole-map bake, marked as the height blend's. */
export function bakeHeightBlendField(surface: TerrainSurface, tilesW: number, tilesH: number): HeightBlendFieldData {
  return bakeReliefField(surface, tilesW, tilesH, HEIGHT_BLEND_FIELD_MARKER);
}
