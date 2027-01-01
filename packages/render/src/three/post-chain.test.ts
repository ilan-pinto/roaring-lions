/**
 * @vitest-environment jsdom
 *
 * jsdom, uniquely among this package's tests, because `SMAAPass` builds its
 * two lookup textures from `new Image()` with a base64 `src` -- a DOM global
 * the repo's default `environment: 'node'` does not have, so constructing
 * the real chain throws `ReferenceError: Image is not defined`. Stubbing the
 * pass instead would leave the one assertion that matters here -- that SMAA
 * is LAST, after the output transform -- testing a stand-in. jsdom never
 * fetches the data URI (no `resources: 'usable'`), so the cost is the
 * environment and nothing else.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  createPostChain,
  createAoPass,
  isAoOccluder,
  AO_RADIUS_TILES,
  AO_RESOLUTION_SCALE,
  AO_SCALE,
  PIXEL_RATIO_CAP,
} from './post-chain';
import { GTAOPass as THREE_GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import type { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { QUALITY_PRESETS } from '../quality';
import { bloomPassFor, QuarterBloomPass } from './bloom';
import { GroundMaterial } from './terrain/mesh';
import type { Pass } from 'three/addons/postprocessing/Pass.js';

/**
 * The order-sensitive digest of the 64x64 RGBA Poisson-denoise noise texture
 * `seededAoNoiseTexture` builds from `AO_NOISE_SEED`.
 *
 * Recorded here rather than recomputed, because the property under test is
 * that this number is the same in EVERY process -- comparing two textures
 * built side by side would pass even with three's own `Math.random()`
 * version. Changing the seed, the generator, or upgrading three's
 * `SimplexNoise` moves it, and moving it means every golden baseline needs
 * re-blessing.
 */
const AO_NOISE_DIGEST = 3346967380;

/** The composer needs only these members of a renderer at construction. */
function fakeRenderer(): THREE.WebGLRenderer {
  const size = new THREE.Vector2(1440, 900);
  return {
    getSize: (v: THREE.Vector2) => v.copy(size),
    getPixelRatio: () => 1,
    setRenderTarget: () => undefined,
    getRenderTarget: () => null,
    getContext: () => ({}),
  } as unknown as THREE.WebGLRenderer;
}

describe('createPostChain', () => {
  it('orders RenderPass, OutputPass, SMAAPass with a single-sampled HalfFloat target that carries depth+stencil', () => {
    const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 1440, 900, 1);
    expect(chain.passNames).toEqual(['RenderPass', 'OutputPass', 'SMAAPass']);
    const target = chain.composer.renderTarget1;
    expect(target.samples).toBe(0);
    expect(target.texture.type).toBe(THREE.HalfFloatType);
    expect(target.stencilBuffer).toBe(true);
    expect(target.depthTexture).not.toBeNull();
    expect(target.depthTexture?.format).toBe(THREE.DepthStencilFormat);
    expect(chain.composer.renderTarget2.depthTexture).not.toBeNull();
  });

  it('gives each buffer its OWN depth-stencil texture, not the clone that shares a Source', () => {
    // `EffectComposer` builds renderTarget2 as `renderTarget1.clone()`, and
    // that clone's depth texture shares a `THREE.Source` with the original
    // (`Texture.copy` does `this.source = source.source`; `RenderTarget.copy`
    // re-sources only the colour texture). `WebGLTextures` caches the GL
    // texture per Source under a parameters-only key, so a shared Source
    // means ONE `__webglTexture` for both buffers -- and a pass that samples
    // `readBuffer.depthTexture` while drawing into `writeBuffer` is then a
    // WebGL2 feedback loop, silently dropping the draw. Identity of the
    // `Source`, not of the `DepthTexture`, is the thing that has to differ.
    const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 1440, 900, 1);
    const one = chain.composer.renderTarget1.depthTexture;
    const two = chain.composer.renderTarget2.depthTexture;
    expect(one).not.toBeNull();
    expect(two).not.toBeNull();
    expect((one as THREE.DepthTexture).source).not.toBe((two as THREE.DepthTexture).source);
    expect((two as THREE.DepthTexture).format).toBe(THREE.DepthStencilFormat);
    expect((two as THREE.DepthTexture).type).toBe(THREE.UnsignedInt248Type);
  });

  it('slots the fog pass after RenderPass and the AO pass after fog, OutputPass and SMAA last', () => {
    const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600, 1);
    const fog = { name: 'FogOfWarPass', render() {}, setSize() {}, dispose() {}, needsSwap: true, enabled: true, clear: false, renderToScreen: false } as unknown as import('three/addons/postprocessing/Pass.js').Pass;
    const ao = { ...fog, name: 'GTAOPass' } as unknown as import('three/addons/postprocessing/Pass.js').Pass;
    chain.setFogPass(fog);
    chain.setAoPass(ao);
    expect(chain.passNames).toEqual(['RenderPass', 'FogOfWarPass', 'GTAOPass', 'OutputPass', 'SMAAPass']);
    chain.setAoPass(null);
    expect(chain.passNames).toEqual(['RenderPass', 'FogOfWarPass', 'OutputPass', 'SMAAPass']);
  });

  it('quality low: no SMAAPass is even built, and fog still slots normally', () => {
    // Task 14. `low` never calls `setAoPass` at all in the real renderer
    // (`ThreeRenderer.init` gates that call on `quality.ao`, not on this
    // file) -- so this test only has to prove the half `createPostChain`
    // itself owns: `quality.smaa === false` means `new SMAAPass` is never
    // constructed, not merely that it is left out of `rebuild()`. Falsify:
    // drop the `quality.smaa ?` guard around `new SMAAPass(w, h)` and this
    // goes red on the SMAAPass entry alone.
    const chain = createPostChain(
      fakeRenderer(),
      new THREE.Scene(),
      new THREE.OrthographicCamera(),
      800,
      600,
      1,
      QUALITY_PRESETS.low
    );
    const fog = { name: 'FogOfWarPass', render() {}, setSize() {}, dispose() {}, needsSwap: true, enabled: true, clear: false, renderToScreen: false } as unknown as import('three/addons/postprocessing/Pass.js').Pass;
    chain.setFogPass(fog);
    chain.vignette.enabled = true; // folded into OutputPass: it adds no pass (GH-829)
    expect(chain.passNames).toEqual(['RenderPass', 'FogOfWarPass', 'OutputPass']);
    chain.dispose();
  });

  it('quality high (and the no-argument default): SMAAPass is built and slotted last, unchanged from before this task', () => {
    const withHigh = createPostChain(
      fakeRenderer(),
      new THREE.Scene(),
      new THREE.OrthographicCamera(),
      1440,
      900,
      1,
      QUALITY_PRESETS.high
    );
    const withDefault = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 1440, 900, 1);
    expect(withHigh.passNames).toEqual(['RenderPass', 'OutputPass', 'SMAAPass']);
    expect(withDefault.passNames).toEqual(withHigh.passNames);
    withHigh.dispose();
    withDefault.dispose();
  });

  it('createAoPass is a GTAOPass at the spec radius and scale, in world units', () => {
    const pass = createAoPass(new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600) as GTAOPass;
    // `instanceof`, not `constructor.name`: what ships is `WorldGTAOPass`, a
    // subclass, because this scene needs its G-buffer filtered and its
    // targets scaled (both below). The plan's own expectation was the bare
    // class name, and it is recorded here as changed rather than worked
    // around -- a diagnostic that reported plain `GTAOPass` for a pass that
    // does not behave like one would be the worse outcome.
    expect(pass).toBeInstanceOf(THREE_GTAOPass);
    expect(pass.constructor.name).toBe('WorldGTAOPass');
    expect(AO_RADIUS_TILES).toBe(0.6);
    expect(AO_SCALE).toBe(1.2);
    // The two constants have to reach the SHADER, not merely be exported at
    // the right value -- `updateGtaoMaterial` is the only thing that carries
    // them across, and a call that silently dropped a key would leave three's
    // own defaults (radius 0.25, scale 1) shading the scene while the
    // assertions above stayed green.
    expect(pass.gtaoMaterial.uniforms.radius.value).toBe(AO_RADIUS_TILES);
    expect(pass.gtaoMaterial.uniforms.scale.value).toBe(AO_SCALE);
    // World units, not screen: `screenSpaceRadius` is a shader DEFINE, and
    // with it on, `radius` would be read as pixels and the contact shadow
    // would swim as the player zooms. See `createAoPass` for why this is the
    // deliberate opposite of the occlusion outline's constant pixel width.
    expect(pass.gtaoMaterial.defines.SCREEN_SPACE_RADIUS).toBe(0);
    // An ORTHOGRAPHIC define, taken from the camera once at construction --
    // which is why `init()` hands over the persistent `viewCamera`.
    expect(pass.gtaoMaterial.defines.PERSPECTIVE_CAMERA).toBe(0);
    expect(pass.blendIntensity).toBe(1.0);
    pass.dispose();
  });

  it('builds the AO denoise noise texture from a seed, so two processes photograph the same frame', () => {
    // The gate found this, not a reviewer. `GTAOPass.generateNoise` does `new
    // SimplexNoise()`, and three's `SimplexNoise` defaults its random source
    // to `Math` -- so the Poisson-denoise kernel rotation was a fresh draw
    // from `Math.random()` per process. Inside one process the frame is
    // bit-identical (the visual gate's zero-time repaint control reads 0 px /
    // 0.0000), which is why it survived every in-process test; ACROSS
    // processes `quiet` moved 20 px / 0.1021 and `relief` 2 px / 0.1418
    // against a baseline blessed from the same commit minutes before, where
    // the pre-AO renderer read 0-1 px / 0.0000-0.0001 over 73 runs.
    //
    // Two passes built in the SAME process would agree even with the bug, so
    // this asserts against a stored digest of the seeded stream rather than
    // against a sibling: the texture has to be the same NUMBER, not merely
    // the same twice.
    const a = createAoPass(new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600) as GTAOPass;
    const b = createAoPass(new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600) as GTAOPass;
    const dataA = a.pdNoiseTexture.image.data as Uint8Array;
    const dataB = b.pdNoiseTexture.image.data as Uint8Array;
    expect(dataA.length).toBe(64 * 64 * 4);
    expect(Array.from(dataA)).toEqual(Array.from(dataB));
    // A cheap order-sensitive digest of the whole texture. Any change to the
    // seed, the generator or three's noise function moves it -- which is the
    // point: this number IS the contract that every capture environment
    // shares, and a deliberate change to it means re-blessing the baselines.
    let digest = 0;
    for (let i = 0; i < dataA.length; i++) digest = (digest * 31 + dataA[i]) >>> 0;
    expect(digest).toBe(AO_NOISE_DIGEST);
    // And it is real noise, not a constant field the assertions above would
    // also accept.
    expect(new Set(dataA).size).toBeGreaterThan(32);
    // And it is the texture the denoise actually SAMPLES. r186 renamed the
    // base hook this used to override, so a texture that is merely built is
    // not enough: it has to be the one bound to `tNoise`.
    expect(a.pdMaterial.uniforms.tNoise.value).toBe(a.pdNoiseTexture);
    a.dispose();
    b.dispose();
  });

  it('the real AO pass lands between fog and OutputPass, and the composer sizes it', () => {
    // The stand-in test above proves the ORDER with a plain object labelled
    // the way the plan names the slot; this one proves the REAL pass takes
    // that slot -- reporting `WorldGTAOPass`, the subclass this scene needs
    // -- and that the size it was constructed with is not the size it runs
    // at: `EffectComposer.addPass` re-sizes every pass it takes to css x
    // pixel ratio, so a half-resolution AO cannot be bought by passing half
    // the width here (it must intercept `setSize`, and does).
    const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600, 2);
    const fog = { name: 'FogOfWarPass', render() {}, setSize() {}, dispose() {}, needsSwap: true, enabled: true, clear: false, renderToScreen: false } as unknown as import('three/addons/postprocessing/Pass.js').Pass;
    const ao = createAoPass(new THREE.Scene(), new THREE.OrthographicCamera(), 400, 300) as GTAOPass;
    chain.setFogPass(fog);
    chain.setAoPass(ao);
    expect(chain.passNames).toEqual(['RenderPass', 'FogOfWarPass', 'WorldGTAOPass', 'OutputPass', 'SMAAPass']);
    expect(ao.width).toBe(1600);
    expect(ao.height).toBe(1200);
    chain.setAoPass(null);
    ao.dispose();
  });

  /** A mesh with the geometry attributes and material flags named, and
   *  nothing else -- the three things `isAoOccluder` reads. */
  function meshWith(opts: { normals: boolean; transparent?: boolean; depthWrite?: boolean }): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    if (opts.normals) geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
    const material = new THREE.MeshBasicMaterial();
    material.transparent = opts.transparent ?? false;
    material.depthWrite = opts.depthWrite ?? true;
    return new THREE.Mesh(geometry, material);
  }

  it('keeps everything but the opaque world out of the AO G-buffer', () => {
    // Each `false` below is a shape GTAO's `MeshNormalMaterial` override
    // would otherwise stamp into its normal AND depth buffers -- see
    // `isAoOccluder`. The no-normals case is the one that drew every unit on
    // screen solid black: three normalises the absent attribute's zero
    // vector and writes NaN.
    expect(isAoOccluder(meshWith({ normals: true }))).toBe(true);
    expect(isAoOccluder(meshWith({ normals: false }))).toBe(false);
    expect(isAoOccluder(meshWith({ normals: true, transparent: true }))).toBe(false);
    expect(isAoOccluder(meshWith({ normals: true, depthWrite: false }))).toBe(false);
    // A construction clone cut by a clip plane: the override ignores the plane.
    const clipped = meshWith({ normals: true });
    (clipped.material as THREE.Material).clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 1)];
    expect(isAoOccluder(clipped)).toBe(false);
    (clipped.material as THREE.Material).clippingPlanes = [];
    expect(isAoOccluder(clipped)).toBe(true);
    // Not a mesh: the override material never draws it, and the base pass
    // hides points and lines itself. Saying `false` here would hide whole
    // subtrees, because visibility in three is inherited.
    expect(isAoOccluder(new THREE.Group())).toBe(true);
    expect(isAoOccluder(new THREE.Object3D())).toBe(true);
  });

  /**
   * Enough renderer for the REAL `GTAOPass.render` to run without a GL
   * context, and a window onto its G-buffer pre-pass: `render(scene, ...)`
   * with the pass's own scene is that pre-pass (every other draw is a
   * full-screen quad in a private scene), so `onScene` sees the scene
   * exactly as the normal material would.
   *
   * Driven through `render` and three's own clear-colour calls rather than
   * by stubbing the base pass's helpers BY NAME: r186 renamed every one of
   * them (`renderOverride` -> `_renderOverride`, `overrideVisibility` ->
   * `_overrideVisibility`, ...), and stubs and overrides keyed on the old
   * names went silently dead -- which is how this suite stopped testing
   * anything on dependabot's #569 while `@types/three` still declared them.
   */
  function fakeRendererWithShadows(scene: THREE.Scene, onScene: () => void = () => undefined): THREE.WebGLRenderer {
    const renderer = {
      shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
      autoClear: true,
      getClearColor: (c: THREE.Color) => c.set(0x000000),
      getClearAlpha: () => 1,
      setClearColor: () => undefined,
      setClearAlpha: () => undefined,
      setRenderTarget: () => undefined,
      getRenderTarget: () => null,
      clear: () => undefined,
      render: (drawn: THREE.Object3D) => {
        if (drawn === scene) onScene();
      },
    };
    return renderer as unknown as THREE.WebGLRenderer;
  }

  /** A scene with one piece of world and one outline hull, plus the pass
   *  that will hide the hull for its G-buffer render. */
  function aoOverScene(): { scene: THREE.Scene; pass: GTAOPass; world: THREE.Mesh; outlineHull: THREE.Mesh } {
    const scene = new THREE.Scene();
    const world = meshWith({ normals: true });
    const outlineHull = meshWith({ normals: false, transparent: true, depthWrite: false });
    scene.add(world, outlineHull);
    return { scene, pass: createAoPass(scene, new THREE.OrthographicCamera(), 8, 6) as GTAOPass, world, outlineHull };
  }

  it('the AO pass hides non-occluders for its own G-buffer render and puts them back', () => {
    // The predicate above is only half of it; this is the half that was
    // broken on screen. GTAO re-renders the scene through its normal
    // material, so a unit's outline hull must be invisible during THAT
    // render and visible again by the time the next RenderPass draws it, or
    // the outline disappears from the game.
    const { scene, pass, world, outlineHull } = aoOverScene();
    const seen: Array<{ world: boolean; hull: boolean }> = [];
    const renderer = fakeRendererWithShadows(scene, () => seen.push({ world: world.visible, hull: outlineHull.visible }));

    const target = new THREE.WebGLRenderTarget(8, 6);
    pass.render(renderer, target, target, 0, false);

    expect(seen).toEqual([{ world: true, hull: false }]);
    expect(world.visible).toBe(true);
    expect(outlineHull.visible).toBe(true);
    target.dispose();
    pass.dispose();
  });

  // GH-3437: rings, rain, beams and FX are two-sided AND see-through. They stay out of the G-buffer: the two-sided stand-in is only
  // for what was going to be drawn there anyway.
  it('keeps a two-sided see-through mesh hidden rather than drawing it two-sided', () => {
    const { scene, pass } = aoOverScene();
    const ring = meshWith({ normals: true, transparent: true, depthWrite: false });
    (ring.material as THREE.Material).side = THREE.DoubleSide;
    const own = ring.material;
    scene.add(ring);
    const seen: Array<{ visible: boolean; same: boolean }> = [];
    const renderer = fakeRendererWithShadows(scene, () => seen.push({ visible: ring.visible, same: ring.material === own }));
    const target = new THREE.WebGLRenderTarget(8, 6);
    pass.render(renderer, target, target, 0, false);
    expect(seen).toEqual([{ visible: false, same: true }]);
    expect(ring.visible).toBe(true);
    target.dispose();
    pass.dispose();
  });

  it('leaves a mesh that was already hidden hidden', () => {
    // The restore list is "what THIS render hid", not "every non-occluder":
    // a decal pool or overlay the game had switched off must not be switched
    // back on by an AO pass.
    const { scene, pass, outlineHull } = aoOverScene();
    outlineHull.visible = false;
    const target = new THREE.WebGLRenderTarget(8, 6);
    pass.render(fakeRendererWithShadows(scene), target, target, 0, false);
    expect(outlineHull.visible).toBe(false);
    target.dispose();
    pass.dispose();
  });

  // GH-1225 slice 2: GTAO draws its G-buffer through `scene.overrideMaterial`, which never reads a depth material, so a cut
  // building's mask reaches AO by a swap: its mesh draws the cut's mask normal material (`allowOverride` false) for the G-buffer
  // render, and its own material again after. Falsify: drop the swap in `WorldGTAOPass.render` and the first expect goes red.
  it('a cut building occludes AO through its mask material during the G-buffer render, and gets its own back', () => {
    const { scene, pass, world } = aoOverScene();
    const own = world.material;
    const mask = new THREE.MeshNormalMaterial();
    mask.allowOverride = false;
    world.userData.rlCutAo = mask;
    const seen: THREE.Material[] = [];
    const renderer = fakeRendererWithShadows(scene, () => seen.push(world.material as THREE.Material));
    const target = new THREE.WebGLRenderTarget(8, 6);
    pass.render(renderer, target, target, 0, false);
    expect(seen).toEqual([mask]);
    expect(world.material).toBe(own);
    target.dispose();
    pass.dispose();
  });

  it('renders its G-buffer with the shadow map switched off, and hands it back', () => {
    // The pre-pass is a full `renderer.render(scene, camera)`, and a shadow
    // pass runs on every one of those -- so without this, the sun's 4096 map
    // was being redrawn for the whole scene once per frame and thrown away,
    // for a pre-pass that draws through `MeshNormalMaterial` and consumes no
    // shadows.
    const { scene, pass } = aoOverScene();
    const seen: boolean[] = [];
    const renderer: THREE.WebGLRenderer = fakeRendererWithShadows(scene, () => seen.push(renderer.shadowMap.autoUpdate));

    const target = new THREE.WebGLRenderTarget(8, 6);
    pass.render(renderer, target, target, 0, false);

    expect(seen).toEqual([false]);
    // Restored, because the composer's RenderPass draws this frame's real
    // shadows and must go on doing so -- this is scoped to the nested
    // render, NOT the frame-level freeze that would pin shadows under
    // moving units.
    expect(renderer.shadowMap.autoUpdate).toBe(true);
    target.dispose();
    pass.dispose();
  });

  it('restores visibility, the override material and the shadow flag when the G-buffer render throws', () => {
    // While the base pass renders, every billboard, tracer, decal, overlay
    // and outline hull in the scene is invisible and the scene draws through
    // `MeshNormalMaterial`. A transient throw in there -- a shader compile
    // failure, a lost context -- must not leave it that way for the rest of
    // the session.
    const { scene, pass, world, outlineHull } = aoOverScene();
    const renderer = fakeRendererWithShadows(scene, () => {
      throw new Error('G-buffer render failed');
    });

    const target = new THREE.WebGLRenderTarget(8, 6);
    expect(() => pass.render(renderer, target, target, 0, false)).toThrow('G-buffer render failed');

    expect(outlineHull.visible).toBe(true);
    expect(world.visible).toBe(true);
    expect(scene.overrideMaterial).toBeNull();
    expect(renderer.shadowMap.autoUpdate).toBe(true);
    target.dispose();
    pass.dispose();
  });

  it('does not touch visibility on a scene that has nothing to hide', () => {
    // r170's `restoreVisibility` was not idempotent (a second call wrote
    // `undefined` onto every object); the restore is a local list now, but
    // the property it guarded is still worth pinning: a clean render leaves
    // the world exactly as it found it.
    const { scene, pass, world, outlineHull } = aoOverScene();
    const target = new THREE.WebGLRenderTarget(8, 6);
    pass.render(fakeRendererWithShadows(scene), target, target, 0, false);
    pass.render(fakeRendererWithShadows(scene), target, target, 0, false);

    expect(world.visible).toBe(true);
    expect(outlineHull.visible).toBe(true);
    target.dispose();
    pass.dispose();
  });

  // GH-3437: the override material is front-faced, so a mesh the frame draws two-sided (the textured Meshy hulls) had holes in the AO's
  // own depth, and wore the shade of what lay under it. Such a mesh draws the G-buffer two-sided; every other keeps the override.
  it('draws a two-sided mesh two-sided into the AO G-buffer, leaves a one-sided one alone, and gives it its material back', () => {
    const { scene, pass, world } = aoOverScene();
    const oneSided = meshWith({ normals: true });
    scene.add(oneSided);
    (world.material as THREE.Material).side = THREE.DoubleSide;
    const own = world.material;
    const ownOneSided = oneSided.material;
    const seen: Array<{ two: THREE.Material; one: THREE.Material | THREE.Material[] }> = [];
    const renderer = fakeRendererWithShadows(scene, () => seen.push({ two: world.material as THREE.Material, one: oneSided.material }));
    const target = new THREE.WebGLRenderTarget(8, 6);
    pass.render(renderer, target, target, 0, false);

    expect(seen).toHaveLength(1);
    expect(seen[0].two).not.toBe(own);
    expect(seen[0].two.type).toBe('MeshNormalMaterial');
    expect(seen[0].two.side).toBe(THREE.DoubleSide);
    expect(seen[0].two.allowOverride).toBe(false);
    expect(seen[0].two.blending).toBe(THREE.NoBlending);
    expect(seen[0].one).toBe(ownOneSided);
    expect(world.material).toBe(own);
    target.dispose();
    pass.dispose();
  });

  // GH-3437: the ground is two-sided for the frame as well, but drawn two-sided into the G-buffer it smeared black down the rock
  // walls (Tel Marum). It keeps the front-faced override, as before the two-sided draw.
  it('leaves the two-sided ground to the override, so only the other two-sided meshes are drawn from both sides', () => {
    const { scene, pass, world } = aoOverScene();
    const ground = new GroundMaterial();
    world.material = ground;
    let seen: THREE.Material | THREE.Material[] | undefined;
    const renderer = fakeRendererWithShadows(scene, () => (seen = world.material));
    const target = new THREE.WebGLRenderTarget(8, 6);
    pass.render(renderer, target, target, 0, false);

    expect(ground.side).toBe(THREE.DoubleSide);
    expect(seen).toBe(ground);
    target.dispose();
    pass.dispose();
    ground.dispose();
  });

  // GH-3437: the depth copy runs after the pass has hidden and swapped, so it sits inside the same `try` as the G-buffer render.
  it('restores visibility and materials when the depth copy for the upsample throws', () => {
    const { scene, pass, world, outlineHull } = aoOverScene();
    const ao = pass as GTAOPass & { sceneDepth: (() => THREE.DepthTexture | null) | null };
    const twoSided = meshWith({ normals: true });
    (twoSided.material as THREE.Material).side = THREE.DoubleSide;
    const own = twoSided.material;
    scene.add(twoSided);
    const write = new THREE.WebGLRenderTarget(8, 6);
    const read = new THREE.WebGLRenderTarget(8, 6);
    write.depthTexture = new THREE.DepthTexture(8, 6);
    read.depthTexture = new THREE.DepthTexture(8, 6);
    ao.sceneDepth = () => write.depthTexture;
    const renderer = fakeRendererWithShadows(scene);
    (renderer as unknown as { copyTextureToTexture: () => void }).copyTextureToTexture = () => {
      throw new Error('depth copy failed');
    };

    expect(() => ao.render(renderer, write, read, 0, false)).toThrow('depth copy failed');

    expect(outlineHull.visible).toBe(true);
    expect(world.visible).toBe(true);
    expect(twoSided.material).toBe(own);
    expect(renderer.shadowMap.autoUpdate).toBe(true);
    write.dispose();
    read.dispose();
    pass.dispose();
  });

  describe('GH-3437: the depth the AO upsample reads', () => {
    type AoInternals = GTAOPass & {
      sceneDepth: (() => THREE.DepthTexture | null) | null;
      blendMaterial: THREE.ShaderMaterial;
      depthTexture: THREE.DepthTexture;
    };
    const depthTarget = (): THREE.WebGLRenderTarget => {
      const t = new THREE.WebGLRenderTarget(8, 6);
      t.depthTexture = new THREE.DepthTexture(8, 6);
      return t;
    };
    function drawn(source: 'write' | 'read' | 'none') {
      const { scene, pass } = aoOverScene();
      const ao = pass as AoInternals;
      const write = depthTarget();
      const read = depthTarget();
      const held = source === 'write' ? write.depthTexture : read.depthTexture;
      if (source !== 'none') ao.sceneDepth = () => held;
      const copies: Array<[THREE.Texture, THREE.Texture]> = [];
      const renderer = fakeRendererWithShadows(scene);
      (renderer as unknown as { copyTextureToTexture: (a: THREE.Texture, b: THREE.Texture) => void }).copyTextureToTexture = (a, b) =>
        copies.push([a, b]);
      ao.render(renderer, write, read, 0, false);
      return { ao, write, read, copies, uniforms: ao.blendMaterial.uniforms };
    }

    // The composite draws into the WRITE buffer: its depth cannot be sampled there, so it is copied across first.
    it('copies the depth off the buffer the composite draws into, and samples the copy', () => {
      const { ao, write, read, copies, uniforms } = drawn('write');
      expect(copies).toEqual([[write.depthTexture, read.depthTexture]]);
      expect(uniforms.tSceneDepth.value).toBe(read.depthTexture);
      expect(uniforms.tAoDepth.value).toBe(ao.depthTexture);
      expect(uniforms.depthTolerance.value).toBeGreaterThan(0);
      // The surface test reads the G-buffer's own normals, and both screen axes as depth.
      expect(uniforms.tAoNormal.value).toBe((ao as unknown as { normalRenderTarget: THREE.WebGLRenderTarget }).normalRenderTarget.texture);
      expect((uniforms.depthPerUv.value as THREE.Vector2).x).toBeGreaterThan(0);
      expect((uniforms.depthPerUv.value as THREE.Vector2).y).toBeGreaterThan(0);
      ao.dispose();
    });

    it('samples the depth where it lies when it is already on the read buffer (no fog pass)', () => {
      const { ao, read, copies, uniforms } = drawn('read');
      expect(copies).toEqual([]);
      expect(uniforms.tSceneDepth.value).toBe(read.depthTexture);
      expect(uniforms.depthTolerance.value).toBeGreaterThan(0);
      ao.dispose();
    });

    it('keeps the plain upsample when nothing hands it a depth', () => {
      const { ao, copies, uniforms } = drawn('none');
      expect(copies).toEqual([]);
      expect(uniforms.depthTolerance.value).toBe(0);
      ao.dispose();
    });

    it('a chain hands the AO pass the depth of whichever buffer the scene was drawn into', () => {
      const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600, 1);
      const ao = createAoPass(new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600) as AoInternals;
      chain.setAoPass(ao);
      const renderPass = chain.composer.passes[0];
      const renderer = fakeRendererWithShadows(new THREE.Scene());
      const { renderTarget1: a, renderTarget2: b } = chain.composer;
      renderPass.render(renderer, a, b, 0, false);
      expect(ao.sceneDepth?.()).toBe(b.depthTexture);
      renderPass.render(renderer, b, a, 0, false);
      expect(ao.sceneDepth?.()).toBe(a.depthTexture);
      expect(chain.passNames[0]).toBe('RenderPass');
      chain.setAoPass(null);
      ao.dispose();
    });
  });

  it('runs the AO targets at AO_RESOLUTION_SCALE of the frame, through resize', () => {
    // Half resolution is the reason this pass fits the frame budget at all
    // (see `AO_RESOLUTION_SCALE`), and `setSize` is the only place it can
    // live -- `addPass` overwrites the constructor's size. A resize must not
    // quietly restore full resolution, which is what a scale applied only at
    // construction would do.
    expect(AO_RESOLUTION_SCALE).toBe(0.5);
    const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600, 2);
    const ao = createAoPass(
      new THREE.Scene(),
      new THREE.OrthographicCamera(),
      800,
      600,
      AO_RESOLUTION_SCALE
    ) as GTAOPass;
    chain.setAoPass(ao);
    expect(ao.width).toBe(800);
    expect(ao.height).toBe(600);
    chain.setSize(1000, 500, 2);
    expect(ao.width).toBe(1000);
    expect(ao.height).toBe(500);
    chain.setAoPass(null);
    ao.dispose();
  });

  it('sizes the target by css size times pixel ratio', () => {
    const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600, 2);
    expect(chain.composer.renderTarget1.width).toBe(1600);
    chain.setSize(400, 300, 2);
    expect(chain.composer.renderTarget1.width).toBe(800);
    expect(PIXEL_RATIO_CAP).toBe(2);
  });
});

/** A plain-object pass carrying its label in `name` (see `passName`). */
function stubPass(name: string): Pass {
  return { name, render() {}, setSize() {}, dispose() {}, needsSwap: true, enabled: true, clear: false, renderToScreen: false } as unknown as Pass;
}

describe('bloom slot (Defilade Task 4)', () => {
  // The chain per preset, built the way `ThreeRenderer.init` builds it: fog
  // always (the vignette is inside OutputPass), AO behind `quality.ao`, bloom behind
  // `bloomPassFor` -- the same gate init calls, so the order pinned here is
  // the order the renderer actually gets.
  const expected: Record<'low' | 'medium' | 'high', string[]> = {
    high: ['RenderPass', 'FogOfWarPass', 'GTAOPass', 'QuarterBloomPass', 'OutputPass', 'SMAAPass'],
    medium: ['RenderPass', 'FogOfWarPass', 'OutputPass', 'SMAAPass'],
    low: ['RenderPass', 'FogOfWarPass', 'OutputPass'],
  };
  for (const preset of ['high', 'medium', 'low'] as const) {
    it(`${preset}: bloom after fog and AO, before OutputPass (absent on medium and low)`, () => {
      // Falsify: move `if (bloomPass) composer.addPass(bloomPass)` below
      // `composer.addPass(outputPass)` in `rebuild` and high goes
      // red; set `medium.bloom` or `low.bloom` to 'quarter' and that preset does.
      const quality = QUALITY_PRESETS[preset];
      const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600, 1, quality);
      chain.setFogPass(stubPass('FogOfWarPass'));
      if (quality.ao) chain.setAoPass(stubPass('GTAOPass'));
      const bloom = bloomPassFor(quality, 800, 600, 1);
      if (bloom) chain.setBloomPass(bloom);
      chain.vignette.enabled = true;
      expect(chain.passNames).toEqual(expected[preset]);
      chain.setBloomPass(null);
      expect(chain.passNames).toEqual(expected[preset].filter((n) => n !== 'QuarterBloomPass'));
      bloom?.dispose();
      chain.dispose();
    });
  }

  it('the composer sizes the bloom at a quarter of the drawing buffer, and keeps it there on resize', () => {
    // `EffectComposer.addPass` calls `setSize(css x pr)` on every pass it
    // takes, and `setSize` on resize: both must land at a quarter.
    const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 1440, 900, 1);
    const bloom = bloomPassFor(QUALITY_PRESETS.high, 1440, 900, 1) as QuarterBloomPass;
    chain.setBloomPass(bloom);
    expect([bloom.renderTargetBright.width, bloom.renderTargetBright.height]).toEqual([360, 225]);
    chain.setSize(1000, 800, 2);
    expect([bloom.renderTargetBright.width, bloom.renderTargetBright.height]).toEqual([500, 400]);
    bloom.dispose();
    chain.dispose();
  });

  it('withPreBloomBuffer renders up to the bloom slot short of the screen, then restores everything', () => {
    // Falsify: drop the bloom pass from `later` in `withPreBloomBuffer` and
    // the "seen" list below gains QuarterBloomPass -- the census would then
    // read the frame AFTER the glow was added.
    const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600, 1);
    chain.setFogPass(stubPass('FogOfWarPass'));
    chain.setAoPass(stubPass('GTAOPass'));
    const bloom = bloomPassFor(QUALITY_PRESETS.high, 800, 600, 1) as QuarterBloomPass;
    chain.setBloomPass(bloom);
    // The vignette is inside OutputPass, so the census (which disables OutputPass) reads
    // the frame before it; and a debug-hidden layer must come back hidden, not forced on.
    chain.vignette.enabled = false;
    let seen: string[] = [];
    let toScreen: boolean | null = null;
    chain.composer.render = () => {
      seen = chain.composer.passes.filter((p) => p.enabled).map((p) => (p.constructor.name !== 'Object' ? p.constructor.name : (p as { name?: string }).name ?? 'Pass'));
      toScreen = chain.composer.renderToScreen;
    };
    const target = chain.withPreBloomBuffer((t) => t);
    expect(seen).toEqual(['RenderPass', 'FogOfWarPass', 'GTAOPass']);
    expect(toScreen).toBe(false);
    expect(target).toBe(chain.composer.readBuffer);
    expect(chain.composer.renderToScreen).toBe(true);
    expect(bloom.enabled).toBe(true);
    expect(chain.vignette.enabled).toBe(false);
    expect(chain.composer.passes.find((p) => p.constructor.name === 'OutputPass')?.enabled).toBe(true);
    expect(chain.composer.passes.find((p) => p.constructor.name === 'SMAAPass')?.enabled).toBe(true);
    // Restored even when the reader throws.
    expect(() => chain.withPreBloomBuffer(() => { throw new Error('read failed'); })).toThrow('read failed');
    expect(bloom.enabled).toBe(true);
    expect(chain.composer.renderToScreen).toBe(true);
    bloom.dispose();
    chain.dispose();
  });
});
