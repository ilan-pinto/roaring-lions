/**
 * GH-1705 A1: the FX write their TRANSMITTANCE into the scene target's alpha, so the AO composite can weight itself by it.
 *
 * The scene target's alpha is 1 after the opaque world (every opaque draw writes 1, and the clear is 1). An FX material that
 * calls `writeTransmittance` keeps today's COLOUR factors exactly and changes only the alpha factors:
 *
 * - `translucent` (normal-blended smoke, fire, dust, flipbooks, tracers, rain): alpha `(ZERO, ONE_MINUS_SRC_ALPHA)`, so the
 *   destination alpha becomes `dstA * (1 - srcA)`: the share of the opaque surface still visible through every FX layer drawn
 *   over it.
 * - `additive` (glows and hot rings): alpha `(ZERO, ONE)`. Light added in front of a surface does not hide it, and three's own
 *   `AdditiveBlending` adds `srcA` to the alpha, which in a HalfFloat target climbs above 1 and would over-darken in the composite.
 *
 * The composite then multiplies AO in by `mix(1, ao, intensity * a)` (`post-chain.ts`, `post-chain.node.ts`), so a fireball no
 * longer carries the ground's contact shadow on its face, and writes alpha 1. The output pass also writes alpha 1 on every preset
 * (`vignette-pass.ts`), because `medium` and `low` have no AO pass to consume the transmittance and the legacy canvas is
 * `alpha: true`; the ground photograph forces its alpha bytes to 255 (`opaqueAlpha`).
 *
 * Ground marks (decals, zone bands, trails), overlays, rings and unit bodies do NOT call this: they keep alpha 1, so AO still
 * darkens them exactly as before.
 *
 * Both backends: a node twin copies these fields from its legacy material (`copyRenderState`, `RENDER_STATE_KEYS`).
 */
import * as THREE from 'three';

export type FxAlphaKind = 'translucent' | 'additive';

/**
 * Sets `material`'s blend to today's colour factors (three's non-premultiplied `NormalBlending` for `translucent`, `AdditiveBlending`
 * for `additive`) with the alpha factors above. Returns the material, for use inside a constructor expression.
 */
export function writeTransmittance<M extends THREE.Material>(material: M, kind: FxAlphaKind): M {
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendEquationAlpha = THREE.AddEquation;
  material.blendSrc = THREE.SrcAlphaFactor;
  material.blendDst = kind === 'translucent' ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = kind === 'translucent' ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor;
  return material;
}

/**
 * Sets every alpha byte of an RGBA8 readback to 255, in place. The ground photograph (both backends) draws the scene, FX included,
 * through an output pass that passes alpha through; without this, transmittance would reach the minimap as see-through holes
 * wherever smoke stood when the photo was taken.
 */
export function opaqueAlpha(rgba: Uint8Array | Uint8ClampedArray): void {
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
}

/** Whether `material` writes transmittance (`writeTransmittance`), and of which kind; null when it does not. */
export function transmittanceKindOf(material: THREE.Material): FxAlphaKind | null {
  if (material.blending !== THREE.CustomBlending) return null;
  if (material.blendSrc !== THREE.SrcAlphaFactor || material.blendSrcAlpha !== THREE.ZeroFactor) return null;
  if (material.blendDst === THREE.OneMinusSrcAlphaFactor && material.blendDstAlpha === THREE.OneMinusSrcAlphaFactor) return 'translucent';
  if (material.blendDst === THREE.OneFactor && material.blendDstAlpha === THREE.OneFactor) return 'additive';
  return null;
}
