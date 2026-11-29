/**
 * The shared GPU material recipe for every zone of every "modelled,
 * palette-shaded VFX mesh" asset class (`./vfx-mesh-role.ts`'s own top
 * comment names the two shipped so far: `muzzle-flash.ts`,
 * `explosion-burst.ts`). Extracted out of `muzzle-flash.ts`'s own
 * module-private `createMuzzleFlashMaterial` once a SECOND asset class
 * needed the byte-identical recipe -- see this task's report
 * ("explosion-burst-report.md") for the full account; `vfx-mesh-role.ts`'s
 * own top comment gives the identical reasoning for why the role
 * vocabulary moved here too.
 *
 * One flat, unlit, forced-opaque colour per zone -- meant to read as
 * EMITTING light, not reflecting it, so every fragment of one zone is the
 * same resolved `reserved.vfx` entry regardless of the mesh's own surface
 * normal. No lighting term at all -- unlike every WORLD material, which is a
 * `MeshStandardMaterial` under the scene sun since 2026-09-14 (and the
 * `toonRampMaterial` that quantized `N.L` before that) -- because there is no
 * "dark side" of a flash or a fireball.
 *
 * `blending: THREE.NormalBlending` with alpha pinned to 1.0 in the
 * fragment shader (never real `AdditiveBlending`) is the recipe
 * `units/fx.ts`'s `createParticleMaterial` already proved keeps every
 * fragment a single flat colour (a palette key times an HDR gain, see
 * `./hdr-gains.ts`) -- the GPU's real additive blend stage runs AFTER the
 * fragment shader and sums two such colours into a third nothing authored;
 * see that function's own doc comment for the argument against summing
 * blend modes. The authored colour is a palette key; its brightness may
 * exceed 1 as an HDR gain (Phase 0 retired the per-pixel palette rule; PM
 * ruling D9, reversible), which is what the bloom threshold keys on. `depthTest: false` / `depthWrite: false`
 * matches the `above_units`, additive-tier particle layer this recipe's
 * callers each supersede -- an unconditional pass, never hidden behind a
 * unit or terrain, exactly the guarantee `FX_RENDER_ORDER_ABOVE_ADDITIVE`'s
 * own row in `render-order.ts` documents for its particle sibling.
 */
import * as THREE from 'three';
import { writeTransmittance } from '../fx-transmittance';

/** The legacy name the node twin table and the census key this material by (`material-names.ts`); the node twin's test pins them equal. */
export const VFX_MESH_MATERIAL_NAME = 'rl-fx-mesh';

export function createVfxMeshMaterial(): THREE.ShaderMaterial {
  return writeTransmittance(new THREE.ShaderMaterial({
    // GH-943 P3 (T1): the legacy name the node twin table and the census key it by (`material-names.ts`); no program moves.
    name: VFX_MESH_MATERIAL_NAME,
    uniforms: {
      uColor: { value: new THREE.Color(0, 0, 0) },
    },
    vertexShader: /* glsl */ `
      void main() {
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      void main() {
        // Opaque overwrite, not a sum -- every fragment this material ever
        // writes is exactly uColor: one palette key times its HDR gain
        // (setColors multiplies it in; brightness may exceed 1, D9). See
        // this file's own top comment for the argument against real
        // additive blending.
        gl_FragColor = vec4(uColor, 1.0);
      }
    `,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.FrontSide,
    // NormalBlending's colour factors; GH-1705 A1: alpha 1 here writes a transmittance of 0, so the AO composite leaves it alone.
  }), 'translucent');
}
