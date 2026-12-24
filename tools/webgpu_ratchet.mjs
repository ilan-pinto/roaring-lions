// GH-943 WebGPU-primary migration (P0): the ESLint ratchet.
//
// A "ported file" is one whose look now lives in TSL (an `X.node.ts` twin, P1-P5). GLSL hooks are banned in it, so a ported area
// cannot quietly grow a hand-written shader back: `onBeforeCompile`, `ShaderMaterial` / `RawShaderMaterial`, `customProgramCacheKey`,
// the legacy `three/addons/postprocessing/*` passes, and a `glsl` tagged template. (A `/* glsl */` comment cannot be selected by
// ESLint; `tools/src/lint/webgpu-ratchet.test.ts` scans each ported file's text for it.)
//
// PORTED_FILES STARTS EMPTY and only ever GAINS entries, one per ported file, in the PR that ports it (the same-PR rule, design
// section 8). A flat-config `files: []` is invalid, so with an empty list no block is emitted at all.
export const PORTED_FILES = [
  // GH-943 P1 (T2): the node post chain. The ratchet lists the NODE twin: it is the file that must stay GLSL-free. Its legacy
  // twin (post-chain.ts, the EffectComposer) keeps its passes until P8, so it is not listed here.
  'packages/render/src/three/post-chain.node.ts',
  // GH-943 P1 (T4): the fog, haze, shroud and beam-shimmer stage. Its legacy twin (fog-pass.ts) keeps its GLSL until P8.
  'packages/render/src/three/fog-pass.node.ts',
  // GH-943 P1 (T3): the grade LUT + dither, and the vignette, as nodes of the output stage.
  'packages/render/src/three/output-grade.node.ts',
  'packages/render/src/three/vignette-pass.node.ts',
  // GH-943 P1 (T5): the node bloom (BloomNode). Twin of bloom.ts, which keeps UnrealBloomPass until P8.
  'packages/render/src/three/bloom.node.ts',
  // GH-943 P1 (T6): the node sky environment.
  'packages/render/src/three/environment.node.ts',
  // GH-943 P1 (T8): the async ground photograph and view capture.
  'packages/render/src/three/capture-view.node.ts',
  // GH-943 P2 (T3): the node ground (the dry blend, the macro and the road). Its legacy twin (terrain/mesh.ts) keeps its splice until P8.
  'packages/render/src/three/terrain/mesh.node.ts',
  // GH-943 P2 (T6): the swaying foliage and trunk (the wind). Its legacy twin (terrain/decor-mesh.ts) keeps its splice until P7.
  'packages/render/src/three/terrain/decor-mesh.node.ts',
  // GH-943 P2 (T5): the selection, team and wound rings. Its legacy twin (units/selection-ring.ts) keeps its GLSL until P8.
  'packages/render/src/three/units/selection-ring.node.ts',
  // GH-943 P3 (T6): the garrison banner. Its legacy twin (units/garrison-banner.ts) keeps its splice until P8.
  'packages/render/src/three/units/garrison-banner.node.ts',
  // GH-943 P3 (T11): the simple FX families. Their legacy twins keep their GLSL until P8.
  'packages/render/src/three/units/fx.node.ts',
  'packages/render/src/three/units/vfx-mesh-material.node.ts',
  'packages/render/src/three/units/rim-fade.node.ts',
  'packages/render/src/three/units/beam-batch.node.ts',
  'packages/render/src/three/units/swarm-batch.node.ts',
  // GH-943 P3 (T10): the valley backdrop's distance fade. Its legacy twin (terrain/backdrop.ts) keeps its splice until P8.
  'packages/render/src/three/terrain/backdrop.node.ts',
  // GH-943 P3 (T3): the vehicle terms of the node unit twin (team mark, running gear, soot). Their legacy twins keep their splices
  // until P7. The composer (`units/unit-material.node.ts`) twins no single legacy file, so it has no TWINS row and is not listed.
  'packages/render/src/three/units/team-mask.node.ts',
  'packages/render/src/three/units/running-gear.node.ts',
  'packages/render/src/three/world-materials.node.ts',
  // GH-943 P3 (T4): the rain rim and the wounded floor terms of the same twin.
  'packages/render/src/three/units/rain-rim.node.ts',
  'packages/render/src/three/units/wounded-read.node.ts',
  // GH-1438 E14: a civilian's clothing hue and chroma, the unit twin's `rl-civ-hue` term.
  'packages/render/src/three/units/civilian-hue.node.ts',
  // GH-943 P3 (T5): the occlusion and smoke outline. Its legacy twin (units/silhouette.ts) keeps its GLSL until P8.
  'packages/render/src/three/units/silhouette.node.ts',
  // GH-943 P3 (T8): the overlay batch, zone band, supply route and tunnel trail. Their legacy twins keep their GLSL until P8.
  'packages/render/src/three/units/overlays.node.ts',
  'packages/render/src/three/units/zone-band.node.ts',
  'packages/render/src/three/supply-route.node.ts',
  'packages/render/src/three/trail-mesh.node.ts',
  // GH-943 P3 (T12): the flipbook and the smoke screen. Their legacy twins keep their GLSL until P8.
  'packages/render/src/three/units/flipbook-fx.node.ts',
  'packages/render/src/three/smoke-mesh.node.ts',
  // GH-943 P3 (T9): the tunnel x-ray (tube, collar, figure, beam). Its legacy twin (tunnel-xray.ts) keeps its GLSL until P8.
  'packages/render/src/three/tunnel-xray.node.ts',
  // GH-943 P3 (T7): the decal pools and the crater rim. Its legacy twin (decal-pool.ts) keeps its GLSL until P8.
  'packages/render/src/three/decal-pool.node.ts',
  // GH-1167 S4: the 3D grass field's node material. NODE-NATIVE: there is no legacy file to twin (the legacy path keeps today's
  // grass, lead ruling 9 Nov), so it has no TWINS row; it is listed so it stays GLSL-free from the day it exists.
  'packages/render/src/three/terrain/grass-field.node.ts',
  // GH-1225 slice 3 (L7): the roof cut and the P4 holes, one twin. Its legacy twins (cut-material.ts, holed-material.ts) keep their splices.
  'packages/render/src/three/units/building-cut.node.ts',
];

/**
 * GH-1167 S4: the PORTED_FILES entries that twin NO legacy file, because the legacy path has no counterpart to keep in step: the
 * node-native files. Each must also be in PORTED_FILES (so it stays GLSL-free), and none may be a TWINS twin (a twin with a legacy
 * file is not node-native, and the same-PR rule must keep covering it). Design 2026-11-11-wadi-halam-3d-grass-design.md section 3.6.
 */
export const NODE_NATIVE_FILES = Object.freeze([
  // The 3D grass field: the legacy path keeps today's grass (lead ruling 9 Nov, GH-1167).
  'packages/render/src/three/terrain/grass-field.node.ts',
]);

/**
 * GH-943 P1 T1: the TWINS table, legacy GLSL file -> its node twin. The same-PR rule (design section 8): once a twin EXISTS on
 * disk, a PR that touches the legacy file must touch the twin too (`tools/src/ci/twin-check.ts`). A row whose twin does not exist
 * yet is not armed, so a row can be declared before the port lands. Rows are APPENDED by the task that owns the area and only
 * removed at the P7 cutover, when the legacy file itself goes. Paths are repo-relative.
 */
const THREE = 'packages/render/src/three/';
export const TWINS = Object.freeze({
  [`${THREE}post-chain.ts`]: `${THREE}post-chain.node.ts`,
  [`${THREE}output-grade.ts`]: `${THREE}output-grade.node.ts`,
  [`${THREE}vignette-pass.ts`]: `${THREE}vignette-pass.node.ts`,
  [`${THREE}fog-pass.ts`]: `${THREE}fog-pass.node.ts`,
  [`${THREE}bloom.ts`]: `${THREE}bloom.node.ts`,
  [`${THREE}environment.ts`]: `${THREE}environment.node.ts`,
  [`${THREE}capture-view.ts`]: `${THREE}capture-view.node.ts`,
  [`${THREE}terrain/mesh.ts`]: `${THREE}terrain/mesh.node.ts`,
  // GH-943 P2 (T4). relief-read.ts feeds the ground twin's slope light and contours: a change to it must touch mesh.node.ts too.
  [`${THREE}terrain/relief-read.ts`]: `${THREE}terrain/mesh.node.ts`,
  // GH-943 P2 (T6). wind.ts also feeds the rain and the banners: a rain-only change to it must touch the twin too (intended).
  [`${THREE}terrain/decor-mesh.ts`]: `${THREE}terrain/decor-mesh.node.ts`,
  [`${THREE}terrain/wind.ts`]: `${THREE}terrain/decor-mesh.node.ts`,
  // GH-943 P2 (T7): the disturbers (N2 vehicles, N3 rotor wash) are the same twin's second term; disturb.ts feeds the legacy chunk too.
  [`${THREE}terrain/disturb.ts`]: `${THREE}terrain/decor-mesh.node.ts`,
  // GH-2647: the rock detail layer's body and generated GLSL; its twin is the rock half of the decor twin.
  [`${THREE}terrain/rock-detail.ts`]: `${THREE}terrain/decor-mesh.node.ts`,
  // GH-943 P2 (T5)
  [`${THREE}units/selection-ring.ts`]: `${THREE}units/selection-ring.node.ts`,
  // GH-943 P3 (T6)
  [`${THREE}units/garrison-banner.ts`]: `${THREE}units/garrison-banner.node.ts`,
  // GH-943 P3 (T11): the simple FX families.
  [`${THREE}units/fx.ts`]: `${THREE}units/fx.node.ts`,
  [`${THREE}units/vfx-mesh-material.ts`]: `${THREE}units/vfx-mesh-material.node.ts`,
  [`${THREE}units/smoke-plume.ts`]: `${THREE}units/rim-fade.node.ts`,
  [`${THREE}units/collapse-shroud.ts`]: `${THREE}units/rim-fade.node.ts`,
  [`${THREE}units/beam-batch.ts`]: `${THREE}units/beam-batch.node.ts`,
  [`${THREE}units/swarm-batch.ts`]: `${THREE}units/swarm-batch.node.ts`,
  // GH-943 P3 (T10)
  [`${THREE}terrain/backdrop.ts`]: `${THREE}terrain/backdrop.node.ts`,
  // GH-943 P3 (T3)
  [`${THREE}units/team-mask.ts`]: `${THREE}units/team-mask.node.ts`,
  // running-gear.ts carries the wheel and tread maths the twin runs (`rgVertexOps`, `rgBarOps`); running-gear-material.ts the splice.
  [`${THREE}units/running-gear.ts`]: `${THREE}units/running-gear.node.ts`,
  [`${THREE}units/running-gear-material.ts`]: `${THREE}units/running-gear.node.ts`,
  [`${THREE}world-materials.ts`]: `${THREE}world-materials.node.ts`,
  // GH-943 P3 (T4)
  [`${THREE}units/rain-rim.ts`]: `${THREE}units/rain-rim.node.ts`,
  [`${THREE}units/wounded-read.ts`]: `${THREE}units/wounded-read.node.ts`,
  // GH-1438 E14
  [`${THREE}units/civilian-hue.ts`]: `${THREE}units/civilian-hue.node.ts`,
  // GH-943 P3 (T5)
  [`${THREE}units/silhouette.ts`]: `${THREE}units/silhouette.node.ts`,
  // GH-943 P3 (T8). supply-route-maths.ts holds the dash the route twin shares (a change to it must touch the twin too, intended).
  [`${THREE}units/overlays.ts`]: `${THREE}units/overlays.node.ts`,
  [`${THREE}units/zone-band.ts`]: `${THREE}units/zone-band.node.ts`,
  [`${THREE}supply-route.ts`]: `${THREE}supply-route.node.ts`,
  [`${THREE}supply-route-maths.ts`]: `${THREE}supply-route.node.ts`,
  [`${THREE}trail-mesh.ts`]: `${THREE}trail-mesh.node.ts`,
  // GH-943 P3 (T12). The shared billow noise (units/vfx-noise.ts) has no GLSL; both legacy files pin their own copy to it by test.
  [`${THREE}units/flipbook-fx.ts`]: `${THREE}units/flipbook-fx.node.ts`,
  [`${THREE}smoke-mesh.ts`]: `${THREE}smoke-mesh.node.ts`,
  // GH-943 P3 (T9)
  [`${THREE}tunnel-xray.ts`]: `${THREE}tunnel-xray.node.ts`,
  // GH-943 P3 (T7). decal-maths.ts holds the kinds and the rim the decal twin shares (a change to it must touch the twin too, intended).
  [`${THREE}decal-pool.ts`]: `${THREE}decal-pool.node.ts`,
  [`${THREE}decal-maths.ts`]: `${THREE}decal-pool.node.ts`,
  // GH-1225 slice 3 (L7): the roof cut and the P4 holes, one twin. building-cutaway.ts holds `cutawayOps`, building-holes.ts the hole
  // constants, building-cut-maths.ts the fragment body the twin runs, and building-mask.ts the legacy depth/AO mask (a change to any
  // of them must touch the twin too, intended).
  [`${THREE}units/cut-material.ts`]: `${THREE}units/building-cut.node.ts`,
  [`${THREE}units/holed-material.ts`]: `${THREE}units/building-cut.node.ts`,
  [`${THREE}units/building-cutaway.ts`]: `${THREE}units/building-cut.node.ts`,
  [`${THREE}units/building-holes.ts`]: `${THREE}units/building-cut.node.ts`,
  // GH-1947: the breach shapes and marks, written once against Ops<T> (the maths the twin runs and the GLSL's text is held to).
  [`${THREE}units/building-holes-shapes.ts`]: `${THREE}units/building-cut.node.ts`,
  [`${THREE}units/building-cut-maths.ts`]: `${THREE}units/building-cut.node.ts`,
  [`${THREE}units/building-mask.ts`]: `${THREE}units/building-cut.node.ts`,
});

/** The identifiers that mean "this file still carries GLSL" (also scanned for as text by the test). */
export const BANNED_NAMES = ['onBeforeCompile', 'customProgramCacheKey', 'ShaderMaterial', 'RawShaderMaterial'];

const MESSAGE =
  'GH-943 ratchet: this file is ported to TSL (see tools/webgpu_ratchet.mjs). Hand-written GLSL hooks (onBeforeCompile, ' +
  'ShaderMaterial, RawShaderMaterial, customProgramCacheKey, glsl templates, three/addons/postprocessing/*) are banned here. ' +
  'Write the effect as a node.';

/**
 * `base` is the standing fences a ported file already has (tools/webgpu_fences.mjs RATCHET_BASE). The block ADDS to them: flat config
 * replaces a rule's options wholesale, so passing nothing would silently drop the roar-wallet and @lions/app|data fences.
 * A ported file outside packages/render/src/three/ would not have these exact fences, so it is refused here.
 */
export function portedFilesBlocks(files, base) {
  if (files.length === 0) return [];
  if (!base) throw new Error('portedFilesBlocks: pass RATCHET_BASE, or a ported file loses the standing import fences');
  for (const f of files) {
    if (!f.startsWith('packages/render/src/three/')) {
      throw new Error(`ported file ${f} is outside packages/render/src/three/: the ratchet's base fences are that folder's`);
    }
  }
  return [
    {
      name: 'webgpu-ratchet/ported-files',
      files: [...files],
      rules: {
        'no-restricted-syntax': [
          'error',
          ...base.syntax,
          ...BANNED_NAMES.map((name) => ({ selector: `Identifier[name="${name}"]`, message: MESSAGE })),
          { selector: 'TaggedTemplateExpression[tag.name="glsl"]', message: MESSAGE },
        ],
        'no-restricted-imports': [
          'error',
          {
            ...base.imports,
            patterns: [
              ...base.imports.patterns,
              { group: ['three/addons/postprocessing/*', 'three/examples/jsm/postprocessing/*'], message: MESSAGE },
            ],
          },
        ],
      },
    },
  ];
}
