/**
 * The visual gate's toggle seam, pinned where it is implemented.
 *
 * `tools/src/golden-diff/baseline.test.ts` checks the other end -- that every
 * layer the gate declares is a name this module knows. This file checks that a
 * name the gate uses actually reaches a scene object, which is the half a
 * string-matching test cannot see. Both halves matter: a check that toggles
 * nothing reads as a layer that draws nothing, and would fail the gate on a
 * healthy tree; a check that toggles the wrong thing passes on a broken one.
 *
 * `new THREE.WebGLRenderer(...)` cannot construct under this suite's headless
 * `environment: 'node'`, so the same `vi.mock` stand-in `ThreeRenderer.test.ts`
 * established is used here, for the same reason and with the same scope.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { DEBUG_LAYERS, isDebugLayer, unknownDebugLayerMessage } from './debug-layers';
import type { GroundMaterial } from './terrain/mesh';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    render(): void {}
    // `ThreeRenderer.dispose` loses the context last (`context-release.ts`).
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};

function makeOpts(): RendererOptions {
  return {
    background: '#14150F',
    teamColors: ['#C8B494', '#6E7449', '#8E9491'],
    hullColors: ['#8F9464', '#6E7449', '#4E5433'],
    infantryColors: ['#8F9464', '#6E7449', '#4E5433'],
    groupColors: ['#C8B494', '#6E7449', '#8E9491', '#3A3C33', '#E6D8BE', '#4E5433', '#8E9491', '#F2E8D5', '#6E7449'],
    terrainTones: TONES,
    tracerColors: ['#F2E8D5', '#E6D8BE'],
    shellColors: ['#FFB43C', '#E8541E'],
    flashColor: '#F2E8D5',
    nearMissColor: '#6E7449',
    interceptColor: '#8E9491',
  };
}

function makeRenderer(): ThreeRenderer {
  return new ThreeRenderer(new Sim({ seed: 1, width: 4, height: 4, capacity: 1 }), makeOpts());
}

/** Reaches the private fields the same way `ThreeRenderer.test.ts` reaches
 *  `shroud`: there is no public accessor, and adding one purely for a test
 *  would widen `Renderer`'s surface for no runtime reason. (It said `fogMesh`
 *  until 2026-09-14; fog of war is a depth-reading post pass over a
 *  `ShroudTexture` now, not a mesh.) */
function internals(r: ThreeRenderer): {
  scatterMesh: THREE.Mesh | null;
  terrainMesh: THREE.Mesh | null;
  sway: { time: { value: number }; amp: { value: number } };
  residualMesh: THREE.Mesh | null;
  decorGroup: THREE.Object3D | null;
  texturedDecorGroup: THREE.Object3D | null;
  propMesh: THREE.BatchedMesh | null;
  structureBoxes: Map<number, THREE.Mesh>;
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  groundMat: GroundMaterial;
  skirtMesh: THREE.Mesh;
  vignettePass: { enabled: boolean } | null;
  fogPass: { enabled: boolean; uniforms: { uRevealAll: { value: number }; uHazeAmp?: { value: number } } } | null;
  overlayBatch: { mesh: THREE.Mesh };
  numeralBatch: { mesh: THREE.Mesh };
  chevronBatch: { mesh: THREE.Mesh };
  selectionRingGroup: THREE.Group;
  zoneBandGroup: THREE.Group;
  silhouetteMeshMaterials: THREE.MeshBasicMaterial[];
  rebuildTerrain(): void;
} {
  return r as unknown as ReturnType<typeof internals>;
}

/** The blast package's own private fields, reached the same way `internals`
 *  above reaches the terrain's -- kept separate so `internals`' own list
 *  stays the terrain/post-chain one it has always been. */
function blastInternals(r: ThreeRenderer): {
  decalsPersistent: { mesh: THREE.Mesh };
  decalsFading: { mesh: THREE.Mesh };
} {
  return r as unknown as ReturnType<typeof blastInternals>;
}

describe('DEBUG_LAYERS', () => {
  it('rejects a name it does not know, loudly and by name', () => {
    // The distinction this preserves: an unknown name must NOT return 0
    // objects, because 0 is also what a real layer with nothing on screen
    // returns, and the gate would read a typo as "this layer draws nothing".
    const r = makeRenderer();
    expect(() => r.setDebugLayerVisible('scater', false)).toThrow(/unknown layer "scater"/);
    expect(unknownDebugLayerMessage('x')).toContain(DEBUG_LAYERS.join(', '));
    expect(isDebugLayer('scatter')).toBe(true);
    // `units` became a real layer on 2026-09-10 -- see `unitsDebugHidden`.
    // `unitz` stands in as the not-a-layer, so this keeps asserting what it
    // was written to assert rather than quietly passing on a stale name.
    expect(isDebugLayer('units')).toBe(true);
    expect(isDebugLayer('unitz')).toBe(false);
    r.dispose();
  });

  it('hides every overlay mesh -- HP bars, badges, chevrons, all three batches, the selection ring\'s group and the zone band\'s -- and back, with a plain visible flag', () => {
    // Unlike `units`, this one is built unconditionally in the constructor
    // (`OverlayBatch`/`NumeralBatch`/`ChevronBatch`, `ThreeRenderer`'s own
    // ctor) and nothing in the per-frame beginFrame/push/endFrame cycle
    // touches `.visible` -- see `debug-layers.ts`'s own comment for the check
    // that makes a bare `setObjectsVisible` correct here rather than assumed.
    const r = makeRenderer();
    expect(r.setDebugLayerVisible('overlays', false)).toBe(8);
    const i = internals(r);
    expect(i.overlayBatch.mesh.visible).toBe(false);
    expect(i.numeralBatch.mesh.visible).toBe(false);
    expect(i.chevronBatch.mesh.visible).toBe(false);
    expect(i.selectionRingGroup.visible).toBe(false);
    expect(i.zoneBandGroup.visible).toBe(false);
    expect(r.setDebugLayerVisible('overlays', true)).toBe(8);
    expect(i.overlayBatch.mesh.visible).toBe(true);
    expect(i.numeralBatch.mesh.visible).toBe(true);
    expect(i.chevronBatch.mesh.visible).toBe(true);
    expect(i.selectionRingGroup.visible).toBe(true);
    expect(i.zoneBandGroup.visible).toBe(true);
    r.dispose();
  });

  it('hides the ground rings by their GROUP alone (selection, team, wound), and the other overlays stay', () => {
    // GH-943 P2 (T5). The meshes' `visible` is rewritten by every `endFrame`, so the toggle that holds is the group's.
    const r = makeRenderer();
    const i = internals(r);
    expect(r.setDebugLayerVisible('selection-ring', false)).toBe(1);
    expect(i.selectionRingGroup.visible).toBe(false);
    expect(i.overlayBatch.mesh.visible).toBe(true);
    expect(i.zoneBandGroup.visible).toBe(true);
    expect(r.setDebugLayerVisible('selection-ring', true)).toBe(1);
    expect(i.selectionRingGroup.visible).toBe(true);
    r.dispose();
  });

  it('also hides the occlusion silhouette -- a different subsystem folded into the same name', () => {
    // Found while framing the key-art plate near a civic structure: a
    // hostile unit standing behind it showed as a thin red occlusion
    // outline (`units/silhouette.ts`, render-order band 6) -- NOT one of the
    // three overlay batches above, and not a HUD element, but just as
    // unwelcome in key art. Three shared `MeshBasicMaterial`s (one per side)
    // cover every mesh unit's silhouette with no per-entity traversal.
    const r = makeRenderer();
    const i = internals(r);
    expect(i.silhouetteMeshMaterials).toHaveLength(3);
    expect(r.setDebugLayerVisible('overlays', false)).toBe(8);
    for (const m of i.silhouetteMeshMaterials) expect(m.visible).toBe(false);
    expect(r.setDebugLayerVisible('overlays', true)).toBe(8);
    for (const m of i.silhouetteMeshMaterials) expect(m.visible).toBe(true);
    r.dispose();
  });

  it('outline (GH-943 P3 T5): the team silhouettes alone, and shown only while overlays is shown too', () => {
    const r = makeRenderer();
    const i = internals(r);
    const others = [i.overlayBatch.mesh, i.numeralBatch.mesh, i.chevronBatch.mesh, i.selectionRingGroup];
    expect(r.setDebugLayerVisible('outline', false)).toBe(3);
    for (const m of i.silhouetteMeshMaterials) expect(m.visible).toBe(false);
    // Not the other overlays.
    for (const o of others) expect(o.visible).toBe(true);
    expect(r.setDebugLayerVisible('outline', true)).toBe(3);
    for (const m of i.silhouetteMeshMaterials) expect(m.visible).toBe(true);
    // Composition: overlays hidden keeps them hidden whatever outline says, and outline hidden survives overlays coming back.
    r.setDebugLayerVisible('overlays', false);
    r.setDebugLayerVisible('outline', true);
    for (const m of i.silhouetteMeshMaterials) expect(m.visible).toBe(false);
    r.setDebugLayerVisible('outline', false);
    r.setDebugLayerVisible('overlays', true);
    for (const m of i.silhouetteMeshMaterials) expect(m.visible).toBe(false);
    r.setDebugLayerVisible('outline', true);
    for (const m of i.silhouetteMeshMaterials) expect(m.visible).toBe(true);
    r.dispose();
  });

  it('flips the skirt beyond the map, and back', () => {
    // Built in the CONSTRUCTOR rather than in `rebuildTerrain` (it is a
    // function of the map's dimensions alone), so unlike every other layer
    // here this one is togglable before any terrain build.
    const r = makeRenderer();
    const i = internals(r);
    expect(r.setDebugLayerVisible('skirt', false)).toBe(1);
    expect(i.skirtMesh.visible).toBe(false);
    expect(r.setDebugLayerVisible('skirt', true)).toBe(1);
    expect(i.skirtMesh.visible).toBe(true);
    r.dispose();
  });

  it('the vignette toggle reports 0 when the pass does not exist, and flips it when it does', () => {
    // The first layer here that is not a scene object: it is a post pass,
    // built in `init()`, which these fakes never reach. Reporting 0 rather
    // than 1 in that state is what stops a gate run against a renderer with
    // no post chain reading as a real (passing) toggle -- the gate's floor
    // then fails on a zero delta, which is the honest answer.
    const r = makeRenderer();
    const i = internals(r);
    expect(i.vignettePass).toBeNull();
    expect(r.setDebugLayerVisible('vignette', false)).toBe(0);

    // With a pass in place it is a real toggle, and it reports a change only
    // when there was one -- `enabled` is already true, so switching it off
    // counts and switching it off again does not.
    i.vignettePass = { enabled: true };
    expect(r.setDebugLayerVisible('vignette', false)).toBe(1);
    expect(i.vignettePass.enabled).toBe(false);
    expect(r.setDebugLayerVisible('vignette', false)).toBe(0);
    expect(r.setDebugLayerVisible('vignette', true)).toBe(1);
    expect(i.vignettePass.enabled).toBe(true);
    i.vignettePass = null;
    r.dispose();
  });

  it('the fog toggle reports 0 when the pass does not exist, and otherwise drives uRevealAll rather than enabled (C2)', () => {
    // task-10 follow-up 2: the plate's large dark diagonal, first read as a
    // shadow, was the fog-of-war boundary (`FogOfWarPass`) -- never-seen
    // ground pulled to 85% shroud beside explored ground at 40%. With no
    // pass in place these fakes never reach `init()`, so 0 rather than 1 is
    // the honest reading.
    const r = makeRenderer();
    const i = internals(r);
    expect(i.fogPass).toBeNull();
    expect(r.setDebugLayerVisible('fog', false)).toBe(0);

    // C2: disabling the WHOLE pass also disabled its off-map fade, which
    // reinstated the pale wedge the fade exists to remove -- so this layer
    // now leaves `enabled` alone and drives `uRevealAll` on the pass's own
    // uniforms instead. visible=false reveals every on-map sample
    // (uRevealAll=1); visible=true restores real fog-of-war (uRevealAll=0).
    // `enabled` never moves.
    i.fogPass = { enabled: true, uniforms: { uRevealAll: { value: 0 } } };
    expect(r.setDebugLayerVisible('fog', false)).toBe(1);
    expect(i.fogPass.uniforms.uRevealAll.value).toBe(1);
    expect(i.fogPass.enabled).toBe(true);
    expect(r.setDebugLayerVisible('fog', false)).toBe(0);
    expect(r.setDebugLayerVisible('fog', true)).toBe(1);
    expect(i.fogPass.uniforms.uRevealAll.value).toBe(0);
    expect(i.fogPass.enabled).toBe(true);
    i.fogPass = null;
    r.dispose();
  });

  it('drives the haze amplitude to 0 and back, and neither it nor fog touches the other (ground plan 2, Task 9)', () => {
    expect(DEBUG_LAYERS).toContain('haze');
    expect(isDebugLayer('haze')).toBe(true);
    const r = makeRenderer();
    const i = internals(r);
    // No pass before `init()`: 0, the fog layer's honest reading.
    expect(r.setDebugLayerVisible('haze', false)).toBe(0);
    i.fogPass = { enabled: true, uniforms: { uRevealAll: { value: 0 }, uHazeAmp: { value: 1 } } };
    const u = i.fogPass.uniforms;
    expect(r.setDebugLayerVisible('haze', false)).toBe(1);
    expect(u.uHazeAmp?.value).toBe(0);
    expect(u.uRevealAll.value).toBe(0);
    expect(r.setDebugLayerVisible('haze', false)).toBe(0);
    // R-14: the fog layer reveals the map and leaves the haze where it is.
    expect(r.setDebugLayerVisible('fog', false)).toBe(1);
    expect(u.uHazeAmp?.value).toBe(0);
    expect(r.setDebugLayerVisible('fog', true)).toBe(1);
    expect(r.setDebugLayerVisible('haze', true)).toBe(1);
    expect(u.uHazeAmp?.value).toBe(1);
    expect(r.setDebugLayerVisible('fog', false)).toBe(1);
    expect(u.uHazeAmp?.value).toBe(1);
    expect(u.uRevealAll.value).toBe(1);
    i.fogPass = null;
    r.dispose();
  });

  it('flips visibility on the real scatter mesh, and back', () => {
    const r = makeRenderer();
    const i = internals(r);
    i.scatterMesh = new THREE.Mesh();
    expect(r.setDebugLayerVisible('scatter', false)).toBe(1);
    expect(i.scatterMesh.visible).toBe(false);
    expect(r.setDebugLayerVisible('scatter', true)).toBe(1);
    expect(i.scatterMesh.visible).toBe(true);
    r.dispose();
  });

  it('covers BOTH decor batches under one name, because one authoring fault empties both', () => {
    // `decor-place.ts`'s `familyFor` feeds the palette batch and the textured
    // batch alike. A toggle that hid only one would leave a real erasure
    // half-visible and the delta above the floor.
    const r = makeRenderer();
    const i = internals(r);
    i.decorGroup = new THREE.Group();
    i.texturedDecorGroup = new THREE.Group();
    expect(r.setDebugLayerVisible('decor', false)).toBe(2);
    expect(i.decorGroup.visible).toBe(false);
    expect(i.texturedDecorGroup.visible).toBe(false);
    r.dispose();
  });

  it('names props as their own layer, and decor does not hide them (ground plan 2, Task 5)', () => {
    // Each layer is its own witness: a `props` check that `decor` also
    // cleared would let a prop erasure hide behind the decor delta, and the
    // other way round.
    expect(DEBUG_LAYERS).toContain('props');
    expect(isDebugLayer('props')).toBe(true);
    const r = makeRenderer();
    const i = internals(r);
    i.decorGroup = new THREE.Group();
    i.texturedDecorGroup = new THREE.Group();
    // A real `BatchedMesh`, because `dispose()` disposes it as one.
    i.propMesh = new THREE.BatchedMesh(1, 3, 3, new THREE.MeshStandardMaterial());
    expect(r.setDebugLayerVisible('decor', false)).toBe(2);
    expect(i.propMesh.visible).toBe(true);
    expect(r.setDebugLayerVisible('props', false)).toBe(1);
    expect(i.propMesh.visible).toBe(false);
    expect(i.decorGroup.visible).toBe(false);
    r.setDebugLayerVisible('decor', true);
    expect(i.propMesh.visible).toBe(false);
    expect(r.setDebugLayerVisible('props', true)).toBe(1);
    expect(i.propMesh.visible).toBe(true);
    r.dispose();
  });

  it('kit: draws each kitted template geometry as its host alone and back, leaves a kit-less one alone, and survives a repaint (GH-238)', () => {
    expect(isDebugLayer('kit')).toBe(true);
    const r = makeRenderer();
    const templates = (r as unknown as { vehicleMeshTemplates: Map<string, { geometries: THREE.BufferGeometry[] }> })
      .vehicleMeshTemplates;
    const kitted = new THREE.BufferGeometry();
    kitted.userData.rlKitBaseCount = 36;
    const plain = new THREE.BufferGeometry();
    // The first frame draws one of every template filed by then (GH-3167), and this one is geometries alone.
    r.frame(1, 0);
    templates.set('mbt_lavi', { geometries: [kitted, plain] });
    expect(r.setDebugLayerVisible('kit', false)).toBe(1);
    expect(kitted.drawRange.count).toBe(36);
    expect(plain.drawRange.count).toBe(Infinity);
    // Nothing per-frame writes a template's draw range.
    r.frame(1, 0);
    expect(kitted.drawRange.count).toBe(36);
    expect(r.setDebugLayerVisible('kit', true)).toBe(1);
    expect(kitted.drawRange.count).toBe(Infinity);
    templates.clear();
    r.dispose();
  });

  it('drives the crown sway amplitude to 0 and back, and only it (ground plan 2, Task 7)', () => {
    expect(isDebugLayer('wind')).toBe(true);
    const r = makeRenderer();
    const i = internals(r);
    expect(i.sway.amp.value).toBe(1);
    expect(r.setDebugLayerVisible('wind', false)).toBe(1);
    expect(i.sway.amp.value).toBe(0);
    // Hidden twice changes nothing and says so.
    expect(r.setDebugLayerVisible('wind', false)).toBe(0);
    // The frame writes the clock, never the amplitude: a repaint cannot undo it.
    r.frame(1, 0);
    expect(i.sway.amp.value).toBe(0);
    expect(r.setDebugLayerVisible('wind', true)).toBe(1);
    expect(i.sway.amp.value).toBe(1);
    r.dispose();
  });

  it('sways on SIM time: a zero-time repaint moves nothing, and a tick does', () => {
    const sim = new Sim({ seed: 1, width: 4, height: 4, capacity: 1 });
    const r = new ThreeRenderer(sim, makeOpts());
    const i = internals(r);
    for (let k = 0; k < 10; k++) sim.tick();
    r.frame(1, 16);
    const at = i.sway.time.value;
    expect(at).toBeCloseTo((10 - 1 + 1) * 0.05, 12);
    // Wall-clock passing without a tick must not move the crowns.
    r.frame(1, 5000);
    r.frame(1, 0);
    expect(i.sway.time.value).toBe(at);
    sim.tick();
    r.frame(1, 16);
    expect(i.sway.time.value).toBeCloseTo(at + 0.05, 12);
    r.dispose();
  });

  it('documents props in the layer list, one entry saying what it hides and that decor does not', () => {
    // The doc block above `DEBUG_LAYERS` is the list a harness author reads;
    // a name there with no entry is a layer nobody can reason about.
    const src = readFileSync(fileURLToPath(new URL('./debug-layers.ts', import.meta.url)), 'utf8');
    const doc = src.slice(0, src.indexOf('export const DEBUG_LAYERS'));
    const entry = /^ \* - `props` +(.*)$/m.exec(doc);
    expect(entry).not.toBeNull();
    const text = entry === null ? '' : entry[1];
    expect(text).toMatch(/prop/i);
    expect(text).toMatch(/`decor` does not/);
  });

  it('reaches every building collection, palette boxes and mesh clones alike', () => {
    const r = makeRenderer();
    const i = internals(r);
    i.structureBoxes.set(0, new THREE.Mesh());
    i.buildingMeshIdleEntities.set(1, new THREE.Object3D());
    expect(r.setDebugLayerVisible('buildings', false)).toBe(2);
    expect(i.structureBoxes.get(0)?.visible).toBe(false);
    expect(i.buildingMeshIdleEntities.get(1)?.visible).toBe(false);
    r.dispose();
  });

  it('counts zero, without throwing, for a layer nothing has built yet', () => {
    // A scenario that frames no building must be able to run the toggle and
    // read a zero PIXEL delta -- the honest reading -- rather than crash the
    // capture. (Which is also why no scenario declares `buildings` where the
    // measured delta is 0.)
    const r = makeRenderer();
    expect(r.setDebugLayerVisible('scatter', false)).toBe(0);
    expect(r.setDebugLayerVisible('buildings', false)).toBe(0);
    r.dispose();
  });

  it('drives the ground albedo to the material\'s own fail-soft path, and restores the loaded gains', () => {
    // Not a visibility flag: strength 0 is exactly what a 404 leaves behind
    // (`loadGroundTexture`), so this measures the shipped tiles' whole
    // contribution over the flat palette tone. Restoring must put back the
    // image's OWN gain, never 1 -- getting that wrong would leave the ground
    // permanently over- or under-driven for every later scenario in the run.
    const r = makeRenderer();
    const i = internals(r);
    i.groundMat.uniforms.uSandStrength.value = 0.7;
    i.groundMat.uniforms.uRockStrength.value = 0.4;
    expect(r.setDebugLayerVisible('ground-albedo', false)).toBe(5);
    expect(i.groundMat.uniforms.uSandStrength.value).toBe(0);
    expect(i.groundMat.uniforms.uRockStrength.value).toBe(0);
    // A 404 leaves the macro field on, so the "texture never arrived" hide
    // must too -- otherwise the macro's contribution is credited to the tiles.
    expect(i.groundMat.uniforms.uMacroAmp.value).toBe(1);
    r.setDebugLayerVisible('ground-albedo', true);
    expect(i.groundMat.uniforms.uSandStrength.value).toBe(0.7);
    expect(i.groundMat.uniforms.uRockStrength.value).toBe(0.4);
    r.dispose();
  });

  it('drives the macro field to amplitude 0 and back, and touches no albedo slot', () => {
    // `macro` + `ground-albedo` together are the flat palette tone the scatter
    // tone check flattens to (`ToneCollapseSpec.over`).
    const r = makeRenderer();
    const i = internals(r);
    i.groundMat.uniforms.uSandStrength.value = 0.7;
    expect(r.setDebugLayerVisible('macro', false)).toBe(1);
    expect(i.groundMat.uniforms.uMacroAmp.value).toBe(0);
    expect(i.groundMat.uniforms.uSandStrength.value).toBe(0.7);
    r.setDebugLayerVisible('macro', true);
    expect(i.groundMat.uniforms.uMacroAmp.value).toBe(1);
    r.dispose();
  });

  it('names the ground\'s two new contributions', () => {
    expect(DEBUG_LAYERS).toContain('macro');
    expect(DEBUG_LAYERS).toContain('roads');
  });

  it.each([
    ['macro', 'uMacroAmp'],
    ['roads', 'uRoadOn'],
  ])('%s drives %s to 0 and back, and a second hide reports nothing changed', (layer, uniform) => {
    // `was === want ? 0 : 1`, the vignette/fog contract: the count is what
    // the gate prints, and a second hide that claimed to change something
    // would hide a caller that toggles twice.
    const r = makeRenderer();
    const u = internals(r).groundMat.uniforms[uniform];
    expect(u.value).toBe(1);
    expect(r.setDebugLayerVisible(layer, false)).toBe(1);
    expect(u.value).toBe(0);
    expect(r.setDebugLayerVisible(layer, false)).toBe(0);
    expect(r.setDebugLayerVisible(layer, true)).toBe(1);
    expect(u.value).toBe(1);
    expect(r.setDebugLayerVisible(layer, true)).toBe(0);
    r.dispose();
  });

  it('hides the road alone: no slot strength, grain gain or macro moves', () => {
    // The roads check must measure the road itself (Task 6 advisory C), so
    // the hide must not reach into the texture half the ground-albedo check
    // already owns.
    const r = makeRenderer();
    const g = internals(r).groundMat.uniforms;
    g.uSandStrength.value = 0.7;
    g.uRoadGrainGain.value = 0.5;
    r.setDebugLayerVisible('roads', false);
    expect(g.uSandStrength.value).toBe(0.7);
    expect(g.uRoadGrainGain.value).toBe(0.5);
    expect(g.uMacroAmp.value).toBe(1);
    r.dispose();
  });

  it('sets the terrain layers\' shadow flags the way rebuildTerrain claims', () => {
    // The asymmetry is deliberate and is argued in `rebuildTerrain`'s own
    // comment -- receiving is universal (every terrain layer is ground or
    // lies on it and must darken under a building or a tank), casting is
    // not. Nothing pinned it, so a stray `castShadow = true` on the ground
    // heightfield (acne along every slope) would only show up as a
    // re-blessed golden baseline.
    const sim = new Sim({ seed: 1, width: 4, height: 4, capacity: 1 });
    const hut = sim.addStructureType({ id: 'hut', hp_per_tile: 80, height_px: 14, color: 'dust.1' });
    sim.addStructure(hut, [5]);
    const r = new ThreeRenderer(sim, makeOpts());
    const i = internals(r);
    i.rebuildTerrain();

    for (const [name, mesh] of [
      ['ground', i.terrainMesh],
      ['scatter', i.scatterMesh],
      ['residual', i.residualMesh],
    ] as const) {
      expect(mesh, `${name} mesh was not built`).not.toBeNull();
      expect(mesh!.receiveShadow, `${name} must receive`).toBe(true);
      expect(mesh!.castShadow, `${name} must not cast`).toBe(false);
    }

    // The one terrain layer with real height, and the only one that casts.
    expect(i.structureBoxes.size).toBe(1);
    const box = [...i.structureBoxes.values()][0];
    expect(box.castShadow).toBe(true);
    expect(box.receiveShadow).toBe(true);
    r.dispose();
  });

  it('does not stash a set of zeroes when hidden twice', () => {
    // The idempotence that matters: a second hide must not overwrite the
    // stashed gains with the zeroes it just wrote, or restoring would leave the
    // ground flat for the rest of the run and every later ground-albedo check
    // would read a delta of nothing -- a red gate with no defect behind it.
    const r = makeRenderer();
    const i = internals(r);
    i.groundMat.uniforms.uSandStrength.value = 0.7;
    r.setDebugLayerVisible('ground-albedo', false);
    r.setDebugLayerVisible('ground-albedo', false);
    r.setDebugLayerVisible('ground-albedo', true);
    expect(i.groundMat.uniforms.uSandStrength.value).toBe(0.7);
    r.dispose();
  });

  it('names the two blast layers, so a typo throws instead of reading as a layer that draws nothing', () => {
    // Both subjects only exist once they are wired, which is why the names
    // land in the same commit as the things they hide -- a `DEBUG_LAYERS`
    // entry whose `switch` arm draws nothing is exactly the false green this
    // module's own header is about.
    expect(DEBUG_LAYERS).toContain('decals');
    expect(DEBUG_LAYERS).toContain('blast-light');
    expect(isDebugLayer('decals')).toBe(true);
    expect(isDebugLayer('blast-light')).toBe(true);
    expect(unknownDebugLayerMessage('decalz')).toContain('decals');
  });

  it('smoke-screen hides the smoke mesh through a flag the per-frame update leaves alone', () => {
    const r = makeRenderer();
    const smoke = (r as unknown as { smokeMesh: { mesh: { visible: boolean } } }).smokeMesh;
    expect(isDebugLayer('smoke-screen')).toBe(true);
    expect(r.setDebugLayerVisible('smoke-screen', false)).toBe(1);
    expect(smoke.mesh.visible).toBe(false);
    r.frame(1, 16);
    expect(smoke.mesh.visible).toBe(false);
    r.setDebugLayerVisible('smoke-screen', true);
    expect(smoke.mesh.visible).toBe(true);
    r.dispose();
  });

  it('names the decal pool as one layer, and no longer knows "scorch"', () => {
    // R-17: `scorch` is REMOVED, not aliased. A caller still asking for it
    // is a harness that was not migrated, and the loud throw is how it
    // finds out -- an alias would keep it green while it measured a layer
    // that now also carries oil, rubble, craters and tracks.
    expect(DEBUG_LAYERS).toContain('decals');
    expect(isDebugLayer('scorch')).toBe(false);
    expect(() => makeRenderer().setDebugLayerVisible('scorch', false)).toThrow(/unknown layer "scorch"/);
  });

  it('hides both pools with one name', () => {
    // `overlays`/`skirt`'s rule: nothing in `frame()` ever writes either
    // pool's `mesh.visible` -- a mark is written once at `stamp()` and the
    // fading pool ages marks by alpha, not by visibility -- so a plain
    // toggle holds across the gate's repaint. The count is 2 because the
    // layer is BOTH pools (D5): the persistent one (craters, scorch, oil,
    // rubble) and the fading one (tread and tyre prints). Its sibling
    // `blast-light` follows the OTHER rule and is pinned in
    // `ThreeRenderer.blast.test.ts` instead, because proving that one needs
    // a live flash in the pool: with an empty pool `FlashLightManager.step`
    // writes 0 to every slot anyway, so a toggle test on a quiet scene
    // passes whether the flag is consulted or not. (Measured -- deleting the
    // `frame()` consult left an earlier version of this test green.)
    const r = makeRenderer();
    const b = blastInternals(r);
    expect(r.setDebugLayerVisible('decals', false)).toBe(2);
    expect(b.decalsPersistent.mesh.visible).toBe(false);
    expect(b.decalsFading.mesh.visible).toBe(false);
    expect(r.setDebugLayerVisible('decals', true)).toBe(2);
    expect(b.decalsPersistent.mesh.visible).toBe(true);
    expect(b.decalsFading.mesh.visible).toBe(true);
    r.dispose();
  });
});

describe('the wet-ground layers: wet, marsh, ripples (GH-871 P4 T4, R-10)', () => {
  const wetRenderer = (): ThreeRenderer =>
    new ThreeRenderer(new Sim({ seed: 1, width: 4, height: 4, capacity: 1 }), { ...makeOpts(), weather: 'rain' });
  const uniforms = (r: ThreeRenderer): Record<string, THREE.IUniform> => internals(r).groundMat.uniforms;

  it('names all three, each with an entry in the doc block a harness author reads', () => {
    const src = readFileSync(fileURLToPath(new URL('./debug-layers.ts', import.meta.url)), 'utf8');
    const doc = src.slice(0, src.indexOf('export const DEBUG_LAYERS'));
    for (const name of ['wet', 'marsh', 'ripples']) {
      expect(DEBUG_LAYERS).toContain(name);
      expect(isDebugLayer(name)).toBe(true);
      expect(doc, name).toMatch(new RegExp(`^ \\* - \`${name}\` +\\S`, 'm'));
    }
    expect(unknownDebugLayerMessage('x')).toContain('wet, marsh, ripples');
  });

  it('wet: uWetAmp to 0 and back, a second hide reports nothing and does not re-stash', () => {
    const r = wetRenderer();
    const u = uniforms(r);
    expect(r.setDebugLayerVisible('wet', false)).toBe(1);
    expect(u.uWetAmp.value).toBe(0);
    expect(u.uMarshAmp.value, 'the marsh weight is its own layer').toBe(1);
    expect(r.setDebugLayerVisible('wet', false)).toBe(0);
    expect(r.setDebugLayerVisible('wet', true)).toBe(1);
    expect(u.uWetAmp.value, 'the stash was 1, not the 0 a second hide would have stashed').toBe(1);
    expect(r.setDebugLayerVisible('wet', true)).toBe(0);
    r.dispose();
  });

  it('marsh: uMarshAmp to 0 and back, idempotent, the puddles untouched', () => {
    const r = wetRenderer();
    const u = uniforms(r);
    expect(r.setDebugLayerVisible('marsh', false)).toBe(1);
    expect(u.uMarshAmp.value).toBe(0);
    expect(u.uWetAmp.value).toBe(1);
    expect(r.setDebugLayerVisible('marsh', false)).toBe(0);
    expect(r.setDebugLayerVisible('marsh', true)).toBe(1);
    expect(u.uMarshAmp.value).toBe(1);
    expect(r.setDebugLayerVisible('marsh', true)).toBe(0);
    r.dispose();
  });

  it('ripples: a flag the frame consults, idempotent both ways, holding across a repaint', () => {
    const r = wetRenderer();
    const u = uniforms(r);
    expect(r.setDebugLayerVisible('ripples', false)).toBe(1);
    expect(u.uRippleAmp.value).toBe(0);
    expect(r.setDebugLayerVisible('ripples', false)).toBe(0);
    r.frame(1, 0);
    expect(u.uRippleAmp.value, 'the repaint must not undo the hide').toBe(0);
    expect(r.setDebugLayerVisible('ripples', true)).toBe(1);
    expect(u.uRippleAmp.value).toBe(1);
    expect(r.setDebugLayerVisible('ripples', true)).toBe(0);
    r.dispose();
  });

  it('all three report 0 on a map that does not rain (the dry ground has no such uniform)', () => {
    const r = makeRenderer();
    for (const name of ['wet', 'marsh', 'ripples']) {
      expect(r.setDebugLayerVisible(name, false), name).toBe(0);
      expect(r.setDebugLayerVisible(name, true), name).toBe(0);
    }
    expect(uniforms(r).uWetAmp).toBeUndefined();
    r.dispose();
  });
});

describe('the rain layer (GH-871 P4 T8, R-10)', () => {
  const wetRenderer = (): ThreeRenderer =>
    new ThreeRenderer(new Sim({ seed: 1, width: 4, height: 4, capacity: 1 }), { ...makeOpts(), weather: 'rain' });
  const rainMesh = (r: ThreeRenderer): THREE.Object3D | undefined => {
    let found: THREE.Object3D | undefined;
    (r as unknown as { scene: THREE.Scene }).scene.traverse((o: THREE.Object3D) => {
      if (o.name === 'rain-batch') found = o;
    });
    return found;
  };

  it('is named, and has an entry in the doc block a harness author reads', () => {
    const src = readFileSync(fileURLToPath(new URL('./debug-layers.ts', import.meta.url)), 'utf8');
    const doc = src.slice(0, src.indexOf('export const DEBUG_LAYERS'));
    expect(DEBUG_LAYERS).toContain('rain');
    expect(isDebugLayer('rain')).toBe(true);
    expect(doc).toMatch(/^ \* - `rain` +\S/m);
    expect(unknownDebugLayerMessage('x')).toContain('ripples, rain');
  });

  it('hides the batch behind a flag, idempotent both ways, holding across a repaint', () => {
    const r = wetRenderer();
    r.frame(1, 0);
    const mesh = rainMesh(r);
    expect(mesh, 'the wetland builds a rain mesh').toBeDefined();
    expect(mesh?.visible).toBe(true);
    expect(r.setDebugLayerVisible('rain', false)).toBe(1);
    expect(mesh?.visible).toBe(false);
    expect(r.setDebugLayerVisible('rain', false)).toBe(0);
    r.frame(1, 0);
    expect(mesh?.visible, 'the repaint must not undo the hide').toBe(false);
    expect(r.setDebugLayerVisible('rain', true)).toBe(1);
    expect(mesh?.visible).toBe(true);
    expect(r.setDebugLayerVisible('rain', true)).toBe(0);
    r.dispose();
  });

  it('reports 0 on a map that does not rain (and builds nothing)', () => {
    const r = makeRenderer();
    r.frame(1, 0);
    expect(r.setDebugLayerVisible('rain', false)).toBe(0);
    expect(r.setDebugLayerVisible('rain', true)).toBe(0);
    expect(rainMesh(r)).toBeUndefined();
    r.dispose();
  });
});

describe('the FX layers (GH-943 P3 T2): trail, wreck-soot, particles, tracers, muzzle-burst, smoke-plume, collapse-shroud', () => {
  const FX = ['trail', 'wreck-soot', 'particles', 'tracers', 'muzzle-burst', 'smoke-plume', 'collapse-shroud'] as const;
  type Priv = {
    trailMesh: { mesh: THREE.Object3D };
    particleInstancerBelow: { mesh: THREE.Object3D };
    particleInstancerAbove: { mesh: THREE.Object3D };
    particleInstancerBelowAdditive: { mesh: THREE.Object3D };
    particleInstancerAboveAdditive: { mesh: THREE.Object3D };
    tracerBatch: { mesh: THREE.Object3D };
    collapseShrouds: { mesh: THREE.Object3D };
    muzzleFlashes: { meshes: unknown };
    explosionBursts: { meshes: unknown };
    collapseFlashBursts: { meshes: unknown };
    smokePlumes: { meshes: unknown };
    vehicleMeshEntities: Map<number, { root: THREE.Object3D }>;
  };
  const priv = (r: ThreeRenderer): Priv => r as unknown as Priv;
  // `step` writes `count` and `instanceMatrix.needsUpdate` on each zone, so a zone is a real (empty) InstancedMesh.
  const zone = (): THREE.InstancedMesh => new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 1);
  const zones = (): { core: THREE.InstancedMesh; mid: THREE.InstancedMesh; outer: THREE.InstancedMesh } => ({ core: zone(), mid: zone(), outer: zone() });
  const plumeZones = (): { base: THREE.InstancedMesh; mid: THREE.InstancedMesh; top: THREE.InstancedMesh } => ({ base: zone(), mid: zone(), top: zone() });

  /** The per-frame scans that read the sim's state for each mesh entity: the fake entity has no unit behind it. */
  const stubEntityScans = (r: ThreeRenderer): void => {
    (r as unknown as { stepSmokeOutlines: () => void }).stepSmokeOutlines = () => {};
  };

  /** A renderer holding one live object for every layer: the manager pairs are given the meshes their GLB load would, and a vehicle
   *  entity carries one `WRECK_` twin. Returns what each layer must hide. */
  function populated(): { r: ThreeRenderer; objects: Record<(typeof FX)[number], THREE.Object3D[]> } {
    const r = makeRenderer();
    const p = priv(r);
    const muzzle = zones();
    const burst = zones();
    const collapseFlash = zones();
    const plume = plumeZones();
    p.muzzleFlashes.meshes = muzzle;
    p.explosionBursts.meshes = burst;
    p.collapseFlashBursts.meshes = collapseFlash;
    p.smokePlumes.meshes = plume;
    const root = new THREE.Group();
    const live = new THREE.Mesh();
    const wreck = new THREE.Mesh();
    wreck.userData.rl_wreck = true;
    root.add(live, wreck);
    p.vehicleMeshEntities.set(7, { root });
    stubEntityScans(r);
    return {
      r,
      objects: {
        trail: [p.trailMesh.mesh],
        'wreck-soot': [wreck],
        particles: [p.particleInstancerBelow.mesh, p.particleInstancerAbove.mesh, p.particleInstancerBelowAdditive.mesh, p.particleInstancerAboveAdditive.mesh],
        tracers: [p.tracerBatch.mesh],
        'muzzle-burst': [...Object.values(muzzle), ...Object.values(burst), ...Object.values(collapseFlash)],
        'smoke-plume': Object.values(plume),
        'collapse-shroud': [p.collapseShrouds.mesh],
      },
    };
  }

  it('names every layer, and the unknown-name message still lists them', () => {
    for (const name of FX) expect(isDebugLayer(name), name).toBe(true);
    expect(unknownDebugLayerMessage('x')).toContain('collapse-shroud');
  });

  it('hides exactly its own objects and shows them again, reporting how many it wrote', () => {
    const { r, objects } = populated();
    for (const name of FX) {
      expect(r.setDebugLayerVisible(name, false), name).toBe(objects[name].length);
      for (const o of objects[name]) expect(o.visible, `${name} hidden`).toBe(false);
      for (const other of FX) if (other !== name) for (const o of objects[other]) expect(o.visible, `${name} must not hide ${other}`).toBe(true);
      expect(r.setDebugLayerVisible(name, true), name).toBe(objects[name].length);
      for (const o of objects[name]) expect(o.visible, `${name} shown`).toBe(true);
    }
    r.dispose();
  });

  it('G4: every layer HOLDS across frames, even when something re-shows its objects between them', () => {
    const { r, objects } = populated();
    for (const name of FX) {
      r.setDebugLayerVisible(name, false);
      r.frame(1, 16);
      for (const o of objects[name]) expect(o.visible, `${name} after frame 1`).toBe(false);
      // What a per-frame writer (a manager's own `step`, a batch's `endFrame`) does: put `visible` back.
      for (const o of objects[name]) o.visible = true;
      r.frame(1, 16);
      for (const o of objects[name]) expect(o.visible, `${name} after frame 2: the flag, not a one-off write, holds it`).toBe(false);
      r.setDebugLayerVisible(name, true);
      r.frame(1, 16);
      for (const o of objects[name]) expect(o.visible, `${name} shown again`).toBe(true);
    }
    r.dispose();
  });

  it('a hide taken before the objects exist applies to them when they arrive (a GLB that loads, a vehicle that spawns, later)', () => {
    const r = makeRenderer();
    const p = priv(r);
    r.setDebugLayerVisible('muzzle-burst', false);
    r.setDebugLayerVisible('smoke-plume', false);
    r.setDebugLayerVisible('wreck-soot', false);
    const muzzle = zones();
    const plume = plumeZones();
    p.muzzleFlashes.meshes = muzzle;
    p.smokePlumes.meshes = plume;
    const wreck = new THREE.Mesh();
    wreck.userData.rl_wreck = true;
    const root = new THREE.Group();
    root.add(wreck);
    p.vehicleMeshEntities.set(1, { root });
    stubEntityScans(r);
    r.frame(1, 16);
    for (const o of [...Object.values(muzzle), ...Object.values(plume), wreck]) expect(o.visible).toBe(false);
    r.dispose();
  });

  it('wreck-soot touches only the rl_wreck meshes, and a layer never hidden writes nothing', () => {
    const { r, objects } = populated();
    const live = priv(r).vehicleMeshEntities.get(7)?.root.children[0] as THREE.Object3D;
    r.setDebugLayerVisible('wreck-soot', false);
    r.frame(1, 16);
    expect(live.visible, 'the live twin stays').toBe(true);
    expect(objects['wreck-soot'][0]?.visible).toBe(false);
    expect(r.setDebugLayerVisible('tracers', true)).toBe(0);
    r.dispose();
  });

  it('a show restores exactly what a hide took: a living vehicle\'s hidden WRECK_ twin stays hidden', () => {
    const { r } = populated();
    const p = priv(r);
    const livingTwin = new THREE.Mesh();
    livingTwin.userData.rl_wreck = true;
    livingTwin.visible = false; // hidden for its own reasons (the vehicle is alive)
    const root = new THREE.Group();
    root.add(livingTwin);
    p.vehicleMeshEntities.set(8, { root });
    r.setDebugLayerVisible('wreck-soot', false);
    r.frame(1, 16);
    r.setDebugLayerVisible('wreck-soot', true);
    r.frame(1, 16);
    expect(livingTwin.visible, 'the twin was hidden before the hide and must be after the show').toBe(false);
    for (const e of p.vehicleMeshEntities.values()) {
      e.root.traverse((o) => {
        if (o !== livingTwin && (o.userData as { rl_wreck?: unknown }).rl_wreck === true) expect(o.visible, 'a visible wreck comes back').toBe(true);
      });
    }
    r.dispose();
  });

  it('wreck-soot also reaches the wrecks left standing after a death (meshWrecks), the ones a player sees', () => {
    const r = makeRenderer();
    const wreck = new THREE.Mesh();
    wreck.userData.rl_wreck = true;
    const root = new THREE.Group();
    root.add(wreck);
    (r as unknown as { meshWrecks: { root: THREE.Object3D }[] }).meshWrecks.push({ root });
    expect(r.setDebugLayerVisible('wreck-soot', false)).toBe(1);
    r.frame(1, 16);
    expect(wreck.visible).toBe(false);
    r.setDebugLayerVisible('wreck-soot', true);
    expect(wreck.visible).toBe(true);
    r.dispose();
  });
});
