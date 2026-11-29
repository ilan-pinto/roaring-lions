/**
 * GH-1705 A1: the ONE transmittance blend, shared by every FX material on both backends. IMPORT-FREE on purpose: the legacy
 * materials call it with `THREE`'s constants (`writeTransmittance`, `fx-transmittance.ts`) and the node twins with the injected
 * `three/webgpu` namespace `W`, so a twin file keeps its type-only imports and nothing here can hoist three into a chunk.
 *
 * Keeps the colour factors of the blend the FX had (three's non-premultiplied `NormalBlending` for `translucent`, `AdditiveBlending`
 * for `additive`) and sets the alpha factors so the scene alpha becomes the FX transmittance:
 *  - `translucent`: alpha `(ZERO, ONE_MINUS_SRC_ALPHA)`, so `dstA' = dstA * (1 - srcA)`;
 *  - `additive`: alpha `(ZERO, ONE)`, so light added in front of a surface leaves its alpha alone.
 *
 * The node twins also receive these fields by adoption (`copyRenderState`, `RENDER_STATE_KEYS`); that copy is the fallback, the
 * twin's own call is what makes a twin built without adoption blend the same (`fx-transmittance.test.ts` builds them that way).
 */

export type FxAlphaKind = 'translucent' | 'additive';

/** The blend constants both `three` and `three/webgpu` export under these names. */
export interface BlendConstants {
  readonly CustomBlending: number;
  readonly AddEquation: number;
  readonly SrcAlphaFactor: number;
  readonly OneMinusSrcAlphaFactor: number;
  readonly OneFactor: number;
  readonly ZeroFactor: number;
}

/** The material fields the blend writes (a `THREE.Material` and a node material both have them). */
export interface BlendFields {
  blending: number;
  blendEquation: number;
  blendEquationAlpha: number | null;
  blendSrc: number;
  blendDst: number;
  blendSrcAlpha: number | null;
  blendDstAlpha: number | null;
}

/** Sets `material`'s blend as above, with `C`'s constants. Returns the material, for use inside a constructor expression. */
export function applyTransmittanceBlend<M extends BlendFields>(material: M, kind: FxAlphaKind, C: BlendConstants): M {
  material.blending = C.CustomBlending;
  material.blendEquation = C.AddEquation;
  material.blendEquationAlpha = C.AddEquation;
  material.blendSrc = C.SrcAlphaFactor;
  material.blendDst = kind === 'translucent' ? C.OneMinusSrcAlphaFactor : C.OneFactor;
  material.blendSrcAlpha = C.ZeroFactor;
  material.blendDstAlpha = kind === 'translucent' ? C.OneMinusSrcAlphaFactor : C.OneFactor;
  return material;
}
