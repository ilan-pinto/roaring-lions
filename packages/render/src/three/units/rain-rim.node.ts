/**
 * GH-943 WebGPU P3 (T4): the KDF figure's rain rim, exposure and contrast (`rain-rim.ts`) as a term of the node unit twin
 * (`unit-material.node.ts`), segment `rl-unit-rain-rim`. It writes the COLOUR slot (the exposure, then the contrast, on the colour
 * the earlier terms left, before lighting) and the EMISSIVE slot (the rim), as the legacy chunks do after `emissivemap_fragment`.
 *
 * What it mirrors:
 *  - the maths, `rimOps` (one body the number tests run), over the twin's colour taps, the flavour choosing the albedo treatment
 *    when the graph is built (GH-3111: rain has `uRainChroma` and lifts lightness, dusk scales each channel);
 *  - the view vector `v` of the rim, a GRAPH choice on the camera type: `(0, 0, 1)` under an orthographic camera (the game's, the
 *    legacy `isOrthographic` branch), the position's view direction under a perspective one;
 *  - the shared uniforms, `rimUniforms(flavour)`'s own objects re-read every render (`uRimColor`, `uRimGain`, `uRimPower`,
 *    `uRainExposure`, `uRainContrast`, `uRainChroma`, `uRainPlainExposure`), so the `unit-surface` debug layer and `debugSetRainRead` move every figure with one write.
 *
 * Imports TYPES of the legacy file only: the maths arrives as values (`RimMaths`).
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type { rimFlavourOf, rimOps, rimUniforms } from './rain-rim';
import type { UN, UnitTerm, UnitTermContext } from './unit-material.node';

/** The rim's shared maths, injected (`MATERIAL_MATHS.unit.rim`). */
export interface RimMaths {
  readonly rimOps: typeof rimOps;
  readonly rimUniforms: typeof rimUniforms;
  /** GH-1403: which shared set a legacy rim material reads (the dusk figure read has its own). */
  readonly rimFlavourOf: typeof rimFlavourOf;
}

export const RAIN_RIM_SEGMENT = 'rl-unit-rain-rim';

export function rimTerms(maths: RimMaths): readonly UnitTerm[] {
  return [
    {
      segment: RAIN_RIM_SEGMENT,
      apply(ctx: UnitTermContext): void {
        const { T, o } = ctx;
        // GH-1403: the legacy material's own flavour (rain, or the dusk figure read), read at BUILD time. A renderer is rain or
        // dusk, never both, so the twin adoption shares (one per base and segments) never mixes the two sets.
        const flavour = maths.rimFlavourOf(ctx.legacy);
        const u = maths.rimUniforms(flavour);
        const colour = ctx.renderUniform(() => u.colour.value, 'uRimColor');
        const gain = ctx.renderUniform(() => u.gain.value, 'uRimGain');
        const power = ctx.renderUniform(() => u.power.value, 'uRimPower');
        // GH-3111: a rain part with no texture has its own brightness (the legacy `USE_MAP`; a node boot never merges a team's parts).
        const plain = flavour === 'rain' && (ctx.legacy as { readonly map?: unknown }).map == null;
        const exposure = plain ? ctx.renderUniform(() => u.plainExposure.value, 'uRainPlainExposure') : ctx.renderUniform(() => u.exposure.value, 'uRainExposure');
        const contrast = ctx.renderUniform(() => u.contrast.value, 'uRainContrast');
        const chroma = flavour === 'rain' ? ctx.renderUniform(() => u.chroma.value, 'uRainChroma') : null;
        // The legacy `isOrthographic ? vec3( 0, 0, 1 ) : normalize( vViewPosition )`: chosen when the graph is built, by the camera.
        const view = T.Fn((builder) => (builder.camera?.isOrthographicCamera === true ? T.vec3(0, 0, 1) : T.positionViewDirection))();
        const nDotV = T.dot(T.normalize(T.normalView), view);
        const d = ctx.color;
        const r = maths.rimOps(o, {
          diffuse: [d.x, d.y, d.z],
          exposure,
          contrast,
          rimColor: [colour.x, colour.y, colour.z],
          gain,
          power,
          nDotV,
          chroma,
        });
        ctx.color = T.vec4(T.vec3(r.rgb[0], r.rgb[1], r.rgb[2]), d.w).toVar('rlUnitColorRain');
        const rim = T.vec3(r.emissive[0], r.emissive[1], r.emissive[2]);
        ctx.emissive = ctx.emissive === null ? rim : (ctx.emissive.add(rim) as UN);
      },
    },
  ];
}
