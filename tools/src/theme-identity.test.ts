/**
 * GH-871 P2 T1: what each shipped terrain theme's ground PROGRAM and boot
 * LIGHT are today, pinned before the wetland theme is wired in.
 *
 * `terrain-defaults.test.ts` pins the composed geometry and vertex colours of
 * all 35 maps. It cannot see two things a new theme can still move on a map it
 * never meant to touch: the ground shader's program (`GroundMaterial`'s
 * injected GLSL, its cache key and defines are shared by every theme) and the
 * light a map boots with (sun, hemisphere, shadow map, the fog pass's haze and
 * the output exposure). So one map per shipped theme is booted through the
 * app's own route, `rendererOptionsFor(parseMap(map), HIGH, '/')`, with an
 * `applyTerrain`-built `Sim`, into the real `ThreeRenderer` over a faked
 * `WebGLRenderer` (the `ThreeRenderer.ground-control.test.ts` harness), and
 * two SHA-256 digests are recorded:
 *
 *  - program: `GroundMaterial.onBeforeCompile` applied to three's own
 *    `meshphysical_vert` and `meshphysical_frag` (the `mesh.test.ts`
 *    `compiled()` seam), plus `customProgramCacheKey()` and `defines`.
 *  - light: the sun's intensity, colour (r, g, b) and direction; the
 *    hemisphere's intensity, sky colour and ground colour; the sun's shadow
 *    map size (x, y); the fog pass's `uHazeFar` and `uHazeTint`; its own
 *    `hazeLow` (the value compiled into its source); and the renderer's `toneMappingExposure`.
 *
 *  - scene (GH-871 P4 T1, added before any rain wiring): everything P4 can
 *    touch that `program` and `light` cannot see. The fog pass's fragment
 *    source, defines and uniform names; the foliage material's compiled
 *    vertex and fragment source and cache key (the live `decor-foliage`
 *    batches in the scene, and one built with the renderer's own sway
 *    uniforms, so a map without trees is not a vacuous read); the decal
 *    pool's fragment source, defines and its eight resolved linear colours in
 *    `DECAL_PALETTE_ORDER`; `surfaceMaterialFor`'s roughness and metalness per
 *    `SurfaceClass`, plus (a rain renderer's KDF figure only) the rain rim's compiled
 *    fragment source and cache key (GH-871 P4 PR 914); the sun's `shadow.intensity`; the ground material's
 *    sorted uniform names and defines; a census of the scene graph (the count
 *    of `Object3D`s by `type` and the sorted `renderOrder`s of visible
 *    meshes); and the name of the emitter `updateVehicleAmbientFx` chooses
 *    for a moving vehicle (`vehicleMoveEmitterName()`). It is a THIRD digest
 *    so the `program` and `light` lines stay byte-unchanged and the fixture
 *    only gains lines. The rain wiring (P4) must leave the three shipped
 *    entries' `scene` byte-identical.
 *
 * `init()` needs a live GL context, so the fog pass is slotted in the way
 * `init()` does it (`createFogPass()`, then
 * `applyHaze()`), and one `frame()` runs first so the terrain rebuild has run.
 *
 * GH-1892 (craters) moved `scene` only, through `decalProgram`: the decal fragment shader
 * gains the four-harmonic crater outline and the `ejecta` kind. `program` and `light` did not move.
 *      arid, green and highland: d0dcdf713317. Was df00c776d85c.
 *      wetland:                  579df10b2c7d. Was 16731a96467e.
 *
 * GH-2053 (the never-seen fog floor) moved `scene` only, through `fog`: the fog pass's fragment source gains `uNeverSeenFloor`,
 * `uFloorOfExplored` and the `rlTarget` floor. `program` and `light` did not move.
 *      arid, green and highland: 431d5f59c9c4. Was d0dcdf713317.
 *      wetland:                  e4186f79277d. Was 579df10b2c7d.
 *
 * Regenerate (only for a DELIBERATE change to a shipped theme's program or
 * light, and say so in the commit): `UPDATE_THEME_IDENTITY=1 pnpm vitest run
 * tools/src/theme-identity.test.ts`.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
// `tools/` declares no `three` dependency, so it is reached through the render
// package that does: the types from its @types/three, the runtime by the
// very file the renderer's own `import 'three'` resolves to (so the mock below
// replaces what the renderer sees).
import type * as ThreeTypes from '../../packages/render/node_modules/@types/three';
// @ts-expect-error TS7016: the entry file carries no declarations; typed by the cast below.
import * as ThreeRuntime from '../../packages/render/node_modules/three/build/three.module.js';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { ThreeRenderer } from '../../packages/render/src/three/ThreeRenderer';
import { FogOfWarPass } from '../../packages/render/src/three/fog-pass';
import type { GroundMaterial } from '../../packages/render/src/three/terrain/mesh';
import type { SceneLights } from '../../packages/render/src/three/lighting';
import { swayingFoliageMaterial, type SwayUniforms } from '../../packages/render/src/three/terrain/decor-mesh';
import { figureRimFor, surfaceMaterialFor, type SurfaceClass, type SurfaceTable } from '../../packages/render/src/three/units/unit-surface';
import type { ShroudTexture } from '../../packages/render/src/three/shroud-texture';
import { rendererOptionsFor } from '../../packages/app/src/renderer-options';

const THREE = ThreeRuntime as unknown as typeof ThreeTypes;

vi.mock('../../packages/render/node_modules/three/build/three.module.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ThreeTypes>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    render(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const FIXTURE = join(__dirname, 'theme-identity.fixture.json');
/*
 * LOOK UPLIFT L1 (GH-943) shipped on 2 Nov 2026 and moved these pins, regenerated
 * with UPDATE_THEME_IDENTITY=1 and nothing else. Why each moved, and what it was
 * (first 12 hex digits of the sha-256):
 *
 *  - `program` did NOT move on any case: the ground gets no environment, and the
 *    ground shader's compiled source is byte-identical (the spec's "confirm no
 *    environment chunk runs", measured).
 *  - `scene`, because `surfaces` records the surface table in force and its
 *    gunmetal metalness is 0.7 now. Was 0.45.
 *      arid, green and highland: 6bb56a5afc7f. Was e1e5a1317039.
 *      wetland:                  5d65653d9ca7. Was 90e380cc4fdc.
 *  - `light`, because the hemisphere is the per-preset census value (day 0.82,
 *    was 0.9) and the haze tint is scaled by the lights it reads (hazeRadiance).
 *      beit_sahwan_outskirts: 9453d06f9c68. Was 25bf8031d5ff.
 *      wadi_halam_basin:      e65f15a8268c. Was a1d7cdfd7f49.
 *      tel_marum:             0e3068ca202e. Was 8c3d8a18f478.
 *      wetland (rain):        de5c90a2d67a. Was a62c229f4269.
 *
 * GH-1197 P1 (the blast rings) moved `scene` only, regenerated the same way: the
 * strike's four-mesh `ShockRingPool` became the two-mesh `BlastRingPool`, so the
 * census reads two fewer meshes (34, was 36 on the shipped themes). Both are
 * hidden at boot; `program` and `light` did not move.
 *      arid, green and highland: 9674d4010402. Was 1d42154a4fa5.
 *      wetland:                  41f938a36c4b. Was 0f264f473907.
 *
 * GH-1197 P2 (the debris pool) moved `scene` only, the same way: the high preset's
 * pool adds its group and three instanced meshes (Group 10, was 9; Mesh 37, was 34),
 * all hidden until a landing; `program` and `light` did not move.
 *      arid, green and highland: da3e7776707e. Was 9674d4010402.
 *      wetland:                  22b183ab7e71. Was 41f938a36c4b.
 * Merged with main's GH-1207 (the pivot scuff, which moved `scene` on main to d1671b28e72f /
 * 5e15ed1bdc46), the two together read:
 *      arid, green and highland: df00c776d85c. Was da3e7776707e.
 *      wetland:                  e1842083f7c8. Was 22b183ab7e71.
 * GH-1361 slice 1 (the sun-glint lobe): the wetland `scene` digest reads the compiled program of the KDF rain-rim clones, and the
 * weapon and glass clones among them now also carry the glint splice (`rl-sun-glint`):
 *      wetland:                  16731a96467e. Was e1842083f7c8.
 *      arid, green and highland: unchanged (df00c776d85c). Their digests record no compiled unit program (only a rim clone is
 *      compiled into the entry), so the glint is NOT pinned there; its GLSL is pinned line for line in `sun-glint.test.ts` and the
 *      selection by class in the same file. A program-hash pin for the glint on arid would need a new digest field; not added.
 * GH-2056 (the `wear` decal kind and its ninth palette colour): `scene` only, regenerated (`UPDATE_THEME_IDENTITY=1`): the decal program
 * gained one branch and `decalColours` one entry (9, was 8). `program` and `light` did not move.
 *      arid, green and highland: 31f0a3d8d423. Was d0dcdf713317.
 *      wetland:                  ca8de7ace0da. Was 579df10b2c7d.
 * GH-3098 (a found tunnel is sunken ground with red dots): `scene` only, regenerated the same way. With no tunnel on the map the
 * x-ray keeps three hidden meshes (the life over the fighters, their dots behind a roof, the beam) where it kept two, so the census
 * reads one Mesh more. Checked by hashing the same fields with that one mesh taken off: all four old digests came back.
 *      arid, green and highland: 93d9f4057df4. Was 786ef6eb9c8c.
 *      wetland:                  497cd14ec67d. Was 1d69126e30ac.
 * GH-3031 (the breach's stones): `scene` only, regenerated the same way. The stone batch adds its group and three instanced meshes
 * under the debris group, all hidden until an opening is cut, so the census reads one Group and three Meshes more (Group 11, was 10;
 * Mesh 41, was 38; on the wetland Mesh 42, was 39) and the visible mesh count and render orders did not move. Checked by hashing the
 * same fields with that group and those three meshes taken off: all four of GH-3098's digests came back.
 *      arid, green and highland: c255f8507ae3. Was 93d9f4057df4.
 *      wetland:                  1ec02d14d1a7. Was 497cd14ec67d.
 * GH-3403 (30 Dec 2026, a large map's plants drawn by instancing when the camera is far out): `scene` only, regenerated the same way.
 * The foliage program's two vertex chunks (`terrain/wind.ts`, `terrain/disturb.ts`) each gained an `#elif defined(USE_INSTANCING)`
 * branch of two lines, which the preprocessor drops from every batched draw. No map here is above 48x48, so none builds the far set and
 * the census did not move. Checked by hashing the same source with those two branches taken out: all four of GH-3031's digests came back.
 *      arid, green and highland: f15a49f87a95. Was c255f8507ae3.
 *      wetland:                  93cb3fad50dc. Was 1ec02d14d1a7.
 * GH-1361 slice 2 (the glint on ripple rings, `high` on a rain map): the wetland's `program` (a fifth THEME_WET block and the terms in
 * the header and colour blocks) and its `scene` (the ground's three new uniform names), regenerated. Its `light` did not move.
 *      wetland:                  program 6e87c8818148. Was 0ce466f4749b.   scene 22cd8d312eb7. Was 93cb3fad50dc.
 *      arid, green and highland: unchanged, all three lines.
 */
const UPDATE = process.env.UPDATE_THEME_IDENTITY === '1';
const HIGH = { colorVision: 'default', quality: 'high' } as const;

/**
 * A literal wetland map (GH-871 P2 T4): no wetland map ships until Task 7, so
 * the fourth theme is booted from this fixture. A road, three cover levels and
 * a ridge, so the terrain build has something to draw.
 */
const WETLAND_FIXTURE: MapJson = {
  id: 'wetland_identity_fixture',
  name: 'Wetland identity fixture',
  width: 16,
  height: 16,
  terrain: 'wetland',
  rows: [
    '................',
    '..11............',
    '..11....rrrr....',
    '........r.......',
    '....222.r.......',
    '....222.r..^^...',
    '........r..^^...',
    '..3.....rrrr....',
    '................',
    '................',
    '.1..............',
    '................',
    '......2.........',
    '................',
    '................',
    '................',
  ],
  markers: { entry: [0, 15] },
  zones: { yard: [1, 0, 2, 2] },
};

/** One map per shipped theme, with the theme each is expected to be, then the
 *  wetland fixture. `key` is the fixture file's key. */
const CASES: ReadonlyArray<{ key: string; json: MapJson; terrain: string }> = [
  { key: 'beit_sahwan_outskirts', json: maps.beit_sahwan_outskirts, terrain: 'arid' },
  { key: 'wadi_halam_basin', json: maps.wadi_halam_basin, terrain: 'green' },
  { key: 'tel_marum', json: maps.tel_marum, terrain: 'highland' },
  { key: 'wetland', json: WETLAND_FIXTURE, terrain: 'wetland' },
];
/** The three shipped entries, which the wetland case never edits. */
const SHIPPED_KEYS = ['beit_sahwan_outskirts', 'wadi_halam_basin', 'tel_marum'];

interface Private {
  scene: ThreeTypes.Scene;
  sway: SwayUniforms;
  /** The renderer's own unit surface table and options (GH-871 P4 T5), so the
   *  digest reads what THIS renderer was built with, not a default. */
  surfaceTable: Parameters<typeof surfaceMaterialFor>[3];
  opts: { weather?: string };
  decalMaterial: ThreeTypes.ShaderMaterial;
  vehicleMoveEmitterName(): string;
  groundMat: GroundMaterial;
  sceneLights: SceneLights;
  renderer: { toneMappingExposure: number };
  shroud: ShroudTexture;
  fogPass: FogOfWarPass | null;
  createFogPass(): FogOfWarPass;
  applyHaze(): void;
}

interface Identity {
  program: string;
  scene: string;
  light: string;
  /** The values behind `light`, for a failure message that can be read. */
  lightFields: Record<string, unknown>;
  /** The values behind `scene`, for a failure message that can be read. */
  sceneFields: Record<string, unknown>;
  fragmentLength: number;
  /** The ground program's four digested parts, raw, for the strip test. */
  programParts: { vertex: string; fragment: string; cacheKey: string; defines: Record<string, unknown> };
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
/** Six decimals: a sun direction is derived from float positions. */
const r6 = (xs: readonly number[]): number[] => xs.map((x) => Number(x.toFixed(6)));

/** `onBeforeCompile` applied to three's own meshphysical chunks (the `compiled()` seam). */
function compileOf(material: ThreeTypes.Material): { vertexShader: string; fragmentShader: string } {
  const shader = {
    uniforms: {} as Record<string, ThreeTypes.IUniform>,
    vertexShader: THREE.ShaderChunk.meshphysical_vert,
    fragmentShader: THREE.ShaderChunk.meshphysical_frag,
  };
  material.onBeforeCompile(shader as unknown as ThreeTypes.WebGLProgramParametersWithUniforms, {} as ThreeTypes.WebGLRenderer);
  return { vertexShader: shader.vertexShader, fragmentShader: shader.fragmentShader };
}

/** One role that resolves to each `SurfaceClass` (`unit-surface.ts`'s role tables). */
const SURFACE_ROLES: Readonly<Record<SurfaceClass, string>> = {
  cloth: 'uniform',
  leather: 'boot',
  skin: 'face',
  wood: 'wood',
  gear: 'webbing',
  gunmetal: 'metal',
  armour: 'hull',
  plate: 'plate',
  rubber: 'rubber',
  glass: 'glass',
};

/** Everything `scene` digests, as readable values (long GLSL goes in as a hash). */
function sceneFieldsOf(priv: Private): Record<string, unknown> {
  const fogMat = priv.fogPass!.material;
  const decalMat = priv.decalMaterial;
  const decalColours = (decalMat.uniforms.uColors.value as ThreeTypes.Vector3[]).map((c) => r6(c.toArray()));

  // The live foliage batches (a map with trees), and one built the way the
  // renderer builds them, from the renderer's OWN sway uniforms: a fixture
  // with no trees must still read the foliage program.
  const live: ThreeTypes.Material[] = [];
  priv.scene.traverse((o) => {
    if (o.name === 'decor-foliage') live.push((o as ThreeTypes.Mesh).material as ThreeTypes.Material);
  });
  const liveFoliage = live.map((m) => {
    const c = compileOf(m);
    return sha(JSON.stringify([c.vertexShader, c.fragmentShader, m.customProgramCacheKey()]));
  });
  const built = swayingFoliageMaterial(['#808080'], priv.sway, priv.opts.weather === 'rain');
  const builtCompiled = compileOf(built);

  // Built the way `mesh-unit.ts` builds a KDF figure (`figureRimFor`), so the rain rim's program
  // (GH-871 P4 PR 914) is read. Its compiled fragment source and cache key are appended ONLY for a
  // rim material: a shipped renderer's entry stays `[roughness, metalness]` and its digest byte-identical.
  const surfaces: Record<string, (number | string)[]> = {};
  for (const cls of Object.keys(SURFACE_ROLES) as SurfaceClass[]) {
    const base = new THREE.MeshStandardMaterial();
    const m = surfaceMaterialFor(
      base,
      SURFACE_ROLES[cls],
      undefined,
      priv.surfaceTable,
      figureRimFor(priv.surfaceTable as SurfaceTable, 'kdf')
    ) as ThreeTypes.MeshStandardMaterial;
    const entry: (number | string)[] = [m.roughness, m.metalness];
    if (m.userData.rlRainRim === true) {
      const c = compileOf(m);
      entry.push(sha(JSON.stringify([c.vertexShader, c.fragmentShader, m.customProgramCacheKey()])));
    }
    surfaces[cls] = entry;
  }

  const ground = priv.groundMat as unknown as { uniforms: Record<string, unknown>; defines: Record<string, unknown> };
  const byType: Record<string, number> = {};
  priv.scene.traverse((o) => {
    byType[o.type] = (byType[o.type] ?? 0) + 1;
  });
  const orders: number[] = [];
  priv.scene.traverseVisible((o) => {
    if ((o as ThreeTypes.Mesh).isMesh) orders.push(o.renderOrder);
  });
  orders.sort((a, b) => a - b);

  // GH-871 P4 T8: the rain batch's program, ONLY when one is in the scene -- a spread of nothing on
  // the shipped three, so their digests stay byte-identical, and a rain shader edit moves the
  // wetland's.
  const rainMeshes: ThreeTypes.Mesh[] = [];
  priv.scene.traverse((o) => {
    if (o.name === 'rain-batch') rainMeshes.push(o as ThreeTypes.Mesh);
  });
  const rain = rainMeshes.map((m) => {
    const mat = m.material as ThreeTypes.ShaderMaterial;
    const g = m.geometry as ThreeTypes.InstancedBufferGeometry;
    return sha(
      JSON.stringify([
        mat.vertexShader,
        mat.fragmentShader,
        Object.keys(mat.uniforms).sort(),
        [mat.transparent, mat.depthTest, mat.depthWrite, m.renderOrder, m.castShadow],
        Object.keys(g.attributes).sort(),
        g.instanceCount,
      ])
    );
  });

  return {
    ...(rain.length > 0 ? { rainProgram: rain } : {}),
    fog: sha(JSON.stringify([fogMat.fragmentShader, fogMat.vertexShader, fogMat.defines, Object.keys(fogMat.uniforms).sort()])),
    foliageLive: liveFoliage,
    foliageBuilt: sha(JSON.stringify([builtCompiled.vertexShader, builtCompiled.fragmentShader, built.customProgramCacheKey()])),
    decalProgram: sha(JSON.stringify([decalMat.fragmentShader, decalMat.defines])),
    decalColours,
    surfaces,
    shadowIntensity: priv.sceneLights.sun.shadow.intensity,
    groundUniformNames: Object.keys(ground.uniforms).sort(),
    groundDefines: ground.defines,
    censusByType: Object.fromEntries(Object.entries(byType).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    visibleMeshRenderOrders: sha(JSON.stringify(orders)),
    visibleMeshCount: orders.length,
    vehicleMoveEmitter: priv.vehicleMoveEmitterName(),
  };
}

function identityOf(json: MapJson, weather?: 'clear'): Identity {
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 20260727, width: parsed.width, height: parsed.height, capacity: 4 });
  applyTerrain(parsed, sim);
  // `weather: 'clear'` is a seam P4 reads (GH-871): naming it must change nothing.
  const r = new ThreeRenderer(sim, { ...rendererOptionsFor(parsed, HIGH, '/'), ...(weather ? { weather } : {}) });
  const priv = r as unknown as Private;
  // What `init()` does with the fog pass, minus the GL-dependent rest: the
  // very method `init()` calls, so a rain-only option reaches this pass too.
  priv.fogPass = priv.createFogPass();
  r.frame(1, 0);
  priv.applyHaze();

  const mat = priv.groundMat;
  const shader = {
    uniforms: {} as Record<string, ThreeTypes.IUniform>,
    vertexShader: THREE.ShaderChunk.meshphysical_vert,
    fragmentShader: THREE.ShaderChunk.meshphysical_frag,
  };
  mat.onBeforeCompile(shader as unknown as ThreeTypes.WebGLProgramParametersWithUniforms, {} as ThreeTypes.WebGLRenderer);
  const program = sha(
    JSON.stringify([shader.vertexShader, shader.fragmentShader, mat.customProgramCacheKey(), mat.defines])
  );
  const programParts = {
    vertex: shader.vertexShader,
    fragment: shader.fragmentShader,
    cacheKey: mat.customProgramCacheKey(),
    defines: { ...(mat.defines as Record<string, unknown>) },
  };

  const { sun, hemisphere } = priv.sceneLights;
  const fog = priv.fogPass.uniforms;
  const lightFields = {
    sunIntensity: sun.intensity,
    sunColor: r6(sun.color.toArray()),
    sunDirection: r6(sun.position.clone().sub(sun.target.position).normalize().toArray()),
    hemiIntensity: hemisphere.intensity,
    hemiSkyColor: r6(hemisphere.color.toArray()),
    hemiGroundColor: r6(hemisphere.groundColor.toArray()),
    shadowMapSize: [sun.shadow.mapSize.x, sun.shadow.mapSize.y],
    hazeFar: fog.uHazeFar.value,
    hazeTint: r6(fog.uHazeTint.value.toArray()),
    // The pass's own value (GH-871 P4 T2), not the `haze.ts` import: a wet
    // `HAZE_LOW` is compiled into the pass and would be invisible to the import.
    hazeLow: priv.fogPass.hazeLow,
    exposure: priv.renderer.toneMappingExposure,
  };
  const sceneFields = sceneFieldsOf(priv);
  r.dispose();
  return {
    program,
    scene: sha(JSON.stringify(sceneFields)),
    light: sha(JSON.stringify(lightFields)),
    lightFields,
    sceneFields,
    fragmentLength: shader.fragmentShader.length,
    programParts,
  };
}

/**
 * The 9.1 property, on output: a wet program's source with every
 * `#ifdef THEME_WET ... #endif` block removed. The block's leading newline goes
 * with it (that is how `mesh.ts`'s `wetBlock` lays one down), and it matches to
 * the FIRST `#endif`, which is why a wet block may hold no nested conditional.
 * Written out here on purpose: an oracle must not import the strip it checks.
 */
function stripWetBlocks(src: string): string {
  return src.replace(/\n#ifdef THEME_WET\n[\s\S]*?\n#endif/g, '');
}

/** The uniforms only a wet ground declares (`GroundMaterial`'s `wetUniforms`), as literals. */
const WET_UNIFORMS = [
  'uControlC',
  'uGlitterDir',
  'uGlitterGain',
  'uGlitterShroud',
  'uMarshAmp',
  'uMarshReflect',
  'uPuddleReflect',
  'uRippleAmp',
  'uRippleTimeSec',
  'uWetAmp',
  'uWetRim',
  'uWetSky',
];

describe('the ground program and the boot light, per shipped theme (GH-871)', () => {
  if (UPDATE) {
    it('regenerates the fixture', () => {
      // `scene` sits between `program` and `light`, so adding it only ADDS
      // lines to the fixture (no existing line gains a comma).
      const out: Record<string, { program: string; scene: string; light: string }> = {};
      for (const c of CASES) {
        const { program, scene, light } = identityOf(c.json);
        out[c.key] = { program, scene, light };
      }
      writeFileSync(FIXTURE, `${JSON.stringify(out, null, 2)}\n`);
    }, 120_000);
    return;
  }
  const recorded = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<
    string,
    { program: string; scene: string; light: string }
  >;

  it('covers exactly the three shipped themes and the wetland fixture', () => {
    expect(Object.keys(recorded).sort()).toEqual(CASES.map((c) => c.key).sort());
    expect(SHIPPED_KEYS.every((k) => k in recorded)).toBe(true);
  });

  for (const c of CASES) {
    describe(c.key, () => {
      const parsed = parseMap(c.json);
      it(`is a ${c.terrain} map`, () => {
        expect(parsed.terrain).toBe(c.terrain);
      });
      // Built in a hook, not at collection: a boot that throws fails these
      // tests with its own message rather than the whole file at collection.
      let got: Identity;
      beforeAll(() => {
        got = identityOf(c.json);
      });

      it('read a real program and a live light, not an empty one', () => {
        // The injected ground GLSL ran, and every light field is non-vacuous.
        expect(got.fragmentLength).toBeGreaterThan(THREE.ShaderChunk.meshphysical_frag.length + 500);
        const f = got.lightFields;
        expect(f.sunIntensity).toBeGreaterThan(0);
        expect(f.hemiIntensity).toBeGreaterThan(0);
        if (SHIPPED_KEYS.includes(c.key)) expect(f.shadowMapSize).toEqual([4096, 4096]);
        else {
          // The wetland case: a positive power of two (P4 Task 2 pins its value).
          const [w, h] = f.shadowMapSize as number[];
          for (const n of [w, h]) {
            expect(n).toBeGreaterThan(0);
            expect(Number.isInteger(Math.log2(n))).toBe(true);
          }
        }
        expect(f.hazeFar).toBeGreaterThan(0);
        expect((f.hazeTint as number[]).some((x) => x > 0)).toBe(true);
        expect(f.hazeLow).toBeGreaterThan(0);
        expect(f.exposure).toBe(1);
      });
      it('draws the recorded ground program', () => {
        expect(got.program).toBe(recorded[c.key].program);
      });
      it('read a live scene, not an empty one', () => {
        const f = got.sceneFields;
        // Each family of the digest saw something: a vacuous read (a missing
        // pass, an empty pool, a bare scene) would hash the same everywhere.
        expect((f.decalColours as number[][]).length).toBe(9);
        expect(Object.keys(f.surfaces as object).length).toBe(10);
        expect(f.shadowIntensity).toBeGreaterThan(0);
        expect((f.groundUniformNames as string[]).length).toBeGreaterThan(10);
        expect(f.visibleMeshCount).toBeGreaterThan(5);
        expect(Object.values(f.censusByType as Record<string, number>).reduce((a, b) => a + b, 0)).toBeGreaterThan(20);
        // The shipped value; the wetland throws mud (P4 Task 5).
        expect(f.vehicleMoveEmitter).toBe(SHIPPED_KEYS.includes(c.key) ? 'vehicle_dust' : 'vehicle_mud');
      });
      it('draws the recorded scene', () => {
        expect(got.scene, JSON.stringify(got.sceneFields)).toBe(recorded[c.key].scene);
      });
      // GH-871 P4 T8, asserted directly as well as through the census: the rain batch exists on the
      // wetland and on no shipped theme.
      it('builds the rain batch only on the wetland', () => {
        const rain = got.sceneFields.rainProgram as string[] | undefined;
        if (SHIPPED_KEYS.includes(c.key)) expect(rain).toBeUndefined();
        else expect(rain).toHaveLength(1);
      });
      it('boots the recorded light', () => {
        expect(got.light, JSON.stringify(got.lightFields)).toBe(recorded[c.key].light);
      });
      // The wetland rains by default, so naming 'clear' there DOES change it (below).
      it.runIf(SHIPPED_KEYS.includes(c.key))("names weather: 'clear' and gets the identical program and light", () => {
        const clear = identityOf(c.json, 'clear');
        expect(clear.program).toBe(recorded[c.key].program);
        expect(clear.scene).toBe(recorded[c.key].scene);
        expect(clear.light).toBe(recorded[c.key].light);
      });
    });
  }

  // GH-871 P4 T4: the wetland rains, so it draws the THEME_WET ground program,
  // which DIFFERS from arid's -- and differs by exactly its own `#ifdef`
  // blocks, its define and its uniforms: with those removed it is arid's
  // program byte for byte (spec 9.1, on output). Its LIGHT differs too (the
  // haze key is `overcast.1`), and is only recorded, not compared.
  describe('the wetland fixture', () => {
    it("draws a ground program of its own, not arid's", () => {
      expect(recorded.wetland.program).not.toBe(recorded.beit_sahwan_outskirts.program);
      expect(identityOf(WETLAND_FIXTURE).program).not.toBe(recorded.beit_sahwan_outskirts.program);
    });
    it("is arid's ground program byte for byte once its THEME_WET blocks, define and uniforms are removed", () => {
      const arid = identityOf(maps.beit_sahwan_outskirts);
      const wet = identityOf(WETLAND_FIXTURE);
      const p = wet.programParts;
      // Non-vacuous: the blocks are there to remove (four of them, one per
      // anchor), the define is set and the cache key is the wet program's.
      expect(p.fragment.match(/#ifdef THEME_WET/g)?.length).toBe(5);
      expect(p.vertex).not.toContain('THEME_WET');
      expect(p.defines).toEqual({ STANDARD: '', THEME_WET: '' });
      expect(p.cacheKey).toBe('rl-ground-wet');
      expect(p.fragment.length).toBeGreaterThan(arid.programParts.fragment.length + 2000);
      // The strip: sources, then the cache key and the defines.
      const { THEME_WET: _wetDefine, ...definesWithoutWet } = p.defines;
      void _wetDefine;
      const stripped = sha(
        JSON.stringify([stripWetBlocks(p.vertex), stripWetBlocks(p.fragment), p.cacheKey.replace(/-wet$/, ''), definesWithoutWet])
      );
      expect(stripped).toBe(recorded.beit_sahwan_outskirts.program);
      expect(stripped).toBe(arid.program);
      // And the uniform record: the wetland's minus the wet uniforms is arid's.
      const names = wet.sceneFields.groundUniformNames as string[];
      expect(WET_UNIFORMS.every((n) => names.includes(n))).toBe(true);
      expect(names.filter((n) => !WET_UNIFORMS.includes(n))).toEqual(arid.sceneFields.groundUniformNames);
      expect(arid.sceneFields.groundDefines).toEqual({ STANDARD: '' });
    });
    it('boots a light of its own (the haze differs by design)', () => {
      expect(recorded.wetland.light).not.toBe(recorded.beit_sahwan_outskirts.light);
    });
    it("names weather: 'clear' and gets the dry light: nothing rains", () => {
      // The seam's other side: `rendererOptionsFor` sets 'rain' for this
      // theme, and an explicit 'clear' overrides it back to today's path.
      const f = identityOf(WETLAND_FIXTURE, 'clear').lightFields;
      expect(f.shadowMapSize).toEqual([4096, 4096]);
      expect(f.sunIntensity).toBe(2.6);
      // L1 (GH-943) shipped on: the day hemisphere is the census-solved 0.82. Was 0.9.
      expect(f.hemiIntensity).toBe(0.82);
      expect(f.hazeLow).toBe(0.06);
    });
    it('boots the rain light (GH-871 P4 T2), as literals', () => {
      const got = identityOf(WETLAND_FIXTURE);
      const f = got.lightFields;
      // Under rain the shadow map is one step down from high's 4096, by design.
      expect(f.shadowMapSize).toEqual([2048, 2048]);
      expect(f.sunIntensity as number).toBeCloseTo(1.196, 9);
      // Rain's 1.5 x the fill, then L1's day factor 0.82 / 0.9: 1.35 x 0.82 / 0.9. Was 1.35.
      expect(f.hemiIntensity as number).toBeCloseTo(1.23, 9);
      expect(f.hazeFar).toBe(0.26);
      expect(f.hazeLow).toBe(0.1);
      expect(f.exposure).toBe(1);
      expect(got.sceneFields.shadowIntensity).toBe(0.45);
      // And the scene digest moved with the fog source (hazeLow is compiled in).
      expect(recorded.wetland.scene).not.toBe(recorded.beit_sahwan_outskirts.scene);
    });
  });
});
