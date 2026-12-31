// GH-3168: the first hit on a house no longer uploads the full model's own picture in one frame. Its small twin goes on
// drawing while the picture goes to the graphics card in tiles, one step a frame, and the full model shows the frame the
// picture is whole. The renderer and its building update are the shipped ones; the GL renderer is a recorder.
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { MESH_SCALE } from './units/mesh-anim';
import type { BuildingMeshTemplate } from './units/mesh-building';
import { censusUnported } from './backend/unported';
import { imageReleaseIsEnabled, markColdTexture, releaseImageAfterUpload, setImageReleaseEnabled } from './units/gltf-loader';
import { STRUCTURE_CHUNK_TILES_BUILDING, type StructureInstances } from './units/structure-instances';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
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

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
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

interface Priv {
  camera: { zoom: number };
  scene: THREE.Scene;
  buildingMeshIdleTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshWreckTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshLod1Templates: Map<string, BuildingMeshTemplate>;
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  buildingMeshLod1Entities: Map<number, THREE.Object3D>;
  buildingMeshWreckEntities: Map<number, THREE.Object3D>;
  heldFullArt: Map<string, { pictures: THREE.Texture[]; queued: boolean }>;
  buildingHoles: Map<number, unknown>;
  buildingCuts: Map<number, unknown>;
  coldWreckTypes: Set<string>;
  structureInstances: StructureInstances;
  imageDecoder: ((b: Blob) => Promise<ImageBitmap>) | undefined;
  glRenderer: unknown;
  nodeBackend: unknown;
  hitStop: { remainingMs: number };
  frameLive: boolean;
  cloneForced: Set<number>;
  promoteToClone(s: number): THREE.Object3D | undefined;
  holdFullArt(structureId: string): void;
  updateBuildingMeshes(): void;
  refreshBuildingDamage(s: number): void;
  stepTiledUploads(): void;
  reloadHeldMeshUnits(): void;
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function part(name: string, material: THREE.Material): THREE.Group {
  const root = new THREE.Group();
  root.scale.setScalar(MESH_SCALE);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.name = name;
  root.add(mesh);
  return root;
}

/** One building type's art as the loader files it: the full model, with one decoded picture nothing has drawn, and its own-bake twin. */
function art(size: number) {
  const closes = vi.fn();
  const image = { width: size, height: size, close: closes };
  // After the upload three calls the texture's hook, and the loader's hook closes the bitmap: a closed bitmap has no size.
  closes.mockImplementation(() => {
    image.width = 0;
    image.height = 0;
  });
  const tex = new THREE.Texture(image as unknown as HTMLImageElement);
  tex.flipY = false; // as a glTF picture
  releaseImageAfterUpload(tex); // as the loader arms every picture it parses
  const fullMat = new THREE.MeshStandardMaterial({ map: tex });
  const twinMat = new THREE.MeshStandardMaterial({ color: 0x00ff00 });
  const full: BuildingMeshTemplate = { root: part('wall', fullMat), materials: [fullMat], geometries: [] };
  const twin: BuildingMeshTemplate = { root: part('wall', twinMat), materials: [twinMat], geometries: [] };
  return { tex, closes, full, twin, fullMat, twinMat };
}

/** A GL renderer that records what it was asked, in order. */
function recorder(): { gl: unknown; calls: { kind: string; dst: THREE.Texture }[]; context: { lost: boolean } } {
  const calls: { kind: string; dst: THREE.Texture }[] = [];
  const context = { lost: false };
  return {
    calls,
    context,
    gl: {
      initTexture: (t: THREE.Texture) => void calls.push({ kind: 'init', dst: t }),
      copyTextureToTexture: (_src: THREE.Texture, dst: THREE.Texture) => void calls.push({ kind: 'copy', dst }),
      render: () => {},
      setClearColor: () => {},
      getContext: () => ({ isContextLost: () => context.lost }),
      forceContextLoss: () => {},
      dispose: () => {},
    },
  };
}

interface RigOptions {
  /** The full picture's edge in texels. */
  size?: number;
  /** A node boot has no legacy GL renderer: its backend sends the tiles (GH-3302), or cannot. */
  boot?: 'legacy' | 'node' | 'node-no-tiles';
  /** Draw the houses through the instanced sets, as the game does, and not as clones. */
  instanced?: boolean;
  /** How many houses stand. */
  houses?: number;
  /** Give the type a ruin whose own picture is still encoded. */
  wreck?: boolean;
  /** With `instanced`: the instances were refused their twin, and draw full art at every zoom. */
  twinRefused?: boolean;
  /** The full picture went to the graphics card at load (the shanty's does). */
  sentAtLoad?: boolean;
  /** Give the type a ruin that draws with the standing model's own picture (`units/shared-textures.ts`). */
  sharedWreck?: boolean;
}

/** Houses standing at play zoom: the full model (one decoded picture nothing has drawn) and its own-bake twin. */
function rig(o: RigOptions = {}) {
  const { size = 2048, boot = 'legacy', instanced = false, houses = 1, wreck = false, twinRefused = false, sentAtLoad = false, sharedWreck = false } = o;
  const sim = new Sim({ seed: 1, width: 32, height: 8, capacity: 1 });
  // A node boot is asked for as the game asks (`&gpu=`): the constructor then makes no GL renderer and turns the image release off,
  // before anything is loaded. Its backend exists only from `init`, which the game calls after every building has loaded.
  setImageReleaseEnabled(true); // a page's own start: nothing turns it back on after a node boot
  const r = new ThreeRenderer(sim, { ...makeOpts(), ...(boot === 'legacy' ? {} : { gpu: 'webgl2' as const }) });
  const p = r as unknown as Priv;
  expect(imageReleaseIsEnabled()).toBe(boot === 'legacy');
  const rec = recorder();
  if (boot === 'legacy') p.glRenderer = rec.gl;
  expect([p.glRenderer === null, p.nodeBackend]).toEqual([boot !== 'legacy', null]);
  p.camera.zoom = 1;
  p.frameLive = true; // a running frame loop: what `frame(alpha, dt, true)` says, for the tests that call the building update directly
  const { tex, closes, full, twin, fullMat, twinMat } = art(size);
  const type = sim.addStructureType({ id: 'house', hp_per_tile: 50, height_px: 11, color: 'dust.1' });
  const ids = Array.from({ length: houses }, (_, i) => sim.addStructure(type, [i * 3]));
  p.buildingMeshIdleTemplates.set('house', full);
  p.buildingMeshLod1Templates.set('house', twin);
  if (instanced) {
    p.structureInstances.setIdleTemplate('house', full, STRUCTURE_CHUNK_TILES_BUILDING);
    if (!twinRefused) expect(p.structureInstances.setIdleLod1('house', twin, true)).toBe(true);
  }
  let wreckTex: THREE.Texture | undefined;
  if (wreck) {
    wreckTex = new THREE.Texture();
    wreckTex.flipY = false;
    markColdTexture(wreckTex, new Blob(['house']));
    const wreckMat = new THREE.MeshStandardMaterial({ map: wreckTex });
    p.buildingMeshWreckTemplates.set('house', { root: part('wall', wreckMat), materials: [wreckMat], geometries: [] });
    p.coldWreckTypes.add('house');
    p.imageDecoder = vi.fn(async () => ({ width: 2048, height: 2048, close: vi.fn() }) as unknown as ImageBitmap);
  }
  if (sharedWreck) {
    const wreckMat = new THREE.MeshStandardMaterial({ map: tex });
    p.buildingMeshWreckTemplates.set('house', { root: part('wall', wreckMat), materials: [wreckMat], geometries: [] });
  }
  if (sentAtLoad) tex.onUpdate?.(tex); // three's call after an upload: the loader's hook closes the bitmap
  p.holdFullArt('house'); // what `loadBuildingMesh` does once both templates are filed
  if (boot !== 'legacy') p.nodeBackend = { ...(boot === 'node' ? { tiles: () => rec.gl } : {}), dispose: () => {} }; // `init`
  p.updateBuildingMeshes(); // the standing buildings
  // The node backend's census: before its first frame and every 60, over everything in the scene, drawn or not.
  if (boot !== 'legacy') censusUnported(p.scene);
  /** One frame, in the frame's own order. */
  const frame = (): void => {
    p.stepTiledUploads();
    p.updateBuildingMeshes();
  };
  /** Scar a house: below the clean bands, as a shell does. */
  const hit = (s: number): void => {
    sim.structures.hp[s] = 1;
    p.refreshBuildingDamage(s);
  };
  /** What draws for a clone-drawn house: its twin, its full model, both or neither. */
  const shows = (s: number): string => {
    const t = p.buildingMeshLod1Entities.get(s)?.visible === true;
    const f = p.buildingMeshIdleEntities.get(s)?.visible === true;
    return t && f ? 'both' : t ? 'twin' : f ? 'full' : 'none';
  };
  /** The materials the instanced sets draw with this frame. */
  const drawn = (): THREE.Material[] => p.structureInstances.meshes().filter((m) => m.visible && m.count > 0).map((m) => m.material as THREE.Material);
  return { sim, r, p, ids, tex, wreckTex, fullMat, twinMat, closes, frame, hit, shows, drawn, ...rec };
}

describe('GH-3168: a full model behind its own-bake twin waits for its own picture', () => {
  it('the first hit: the twin goes on drawing while the picture goes up, one GL step a frame, then the scarred full model shows', () => {
    const { r, p, ids, tex, calls, closes, frame, hit, shows } = rig();
    const [s] = ids;
    expect(shows(s)).toBe('twin');
    frame();
    expect([calls.length, r.tiledUploadStats().queued], 'nothing wants the full model yet').toEqual([0, 0]);

    hit(s);
    frame(); // the frame of the hit: the picture is queued, and nothing of it is on the card
    // Red before this: the full model drew in the frame of the hit, and three uploaded 2048 x 2048 in that frame.
    expect([shows(s), calls.length, r.tiledUploadStats().queued]).toEqual(['twin', 0, 1]);
    for (let step = 1; step <= 16; step++) {
      frame();
      expect([step, shows(s), calls.length]).toEqual([step, 'twin', step]);
    }
    expect(closes).not.toHaveBeenCalled();
    frame(); // the 16th tile: whole
    expect(calls.map((c) => c.kind)).toEqual(['init', ...Array<string>(16).fill('copy')]);
    expect(calls.every((c) => c.dst === tex)).toBe(true);
    expect(shows(s)).toBe('full');
    expect(p.heldFullArt.size).toBe(0);
    expect(r.tiledUploadStats()).toEqual({ queued: 0, pictures: 1, steps: 17, finished: 1, rushed: 0 });
    // And from here the twin and the full model swap by the usual rules, with nothing more sent.
    frame();
    expect([shows(s), calls.length]).toEqual(['full', 17]);
  });

  // GH-3302. Red before it, three times over: the picture was only marked as waiting when its bitmap would be closed after the
  // upload, which a node boot never does; the census took the mark away; and the backend is not there yet when a building loads.
  it.each([{ instanced: false }, { instanced: true }])('a node boot: the first hit waits behind the twin for its 17 steps, as on the legacy renderer (%o)', (how) => {
    const { r, p, ids, tex, twinMat, closes, calls, frame, hit, shows, drawn } = rig({ boot: 'node', ...how });
    const [s] = ids;
    const now = (): string => (how.instanced ? drawn().map((m) => (m === twinMat ? 'twin' : (m as THREE.MeshStandardMaterial).map === tex ? 'full' : 'other')).join() : shows(s));
    expect(p.heldFullArt.size).toBe(1);
    hit(s);
    for (let i = 0; i <= 16; i++) {
      frame();
      expect([i, now(), calls.length]).toEqual([i, 'twin', i]);
    }
    frame();
    expect([now(), calls.length, p.heldFullArt.size]).toEqual(['full', 17, 0]);
    expect(r.tiledUploadStats()).toEqual({ queued: 0, pictures: 1, steps: 17, finished: 1, rushed: 0 });
    // A node renderer may upload it again, so its bitmap stays open. And it has been uploaded: a second load holds nothing.
    expect([closes.mock.calls.length, (tex.image as { width: number }).width]).toEqual([0, 2048]);
    p.holdFullArt('house');
    expect(p.heldFullArt.size).toBe(0);
  });

  it('a second house hit while the picture goes up waits with the first, and neither is hit twice by the wait', () => {
    const { ids, calls, frame, hit, shows } = rig({ houses: 3 });
    const [a, b, c] = ids;
    hit(a);
    for (let i = 0; i < 6; i++) frame();
    hit(b);
    for (let i = 0; i < 11; i++) {
      frame();
      expect([shows(a), shows(b), shows(c)]).toEqual(['twin', 'twin', 'twin']);
    }
    frame();
    expect(calls.length).toBe(17);
    // The two that were hit are scarred full models; the third was never hit and keeps its twin at play zoom.
    expect([shows(a), shows(b), shows(c)]).toEqual(['full', 'full', 'twin']);
    // A hit on the third now shows at once: the picture is on the card.
    hit(c);
    frame();
    expect([shows(c), calls.length]).toEqual(['full', 17]);
  });

  it('zooming past the twin\'s band is held the same way: the twins stay until the picture is whole', () => {
    const { p, ids, calls, frame, shows } = rig({ houses: 2 });
    p.camera.zoom = 2.5;
    frame();
    expect([shows(ids[0]), shows(ids[1]), calls.length]).toEqual(['twin', 'twin', 0]);
    for (let i = 0; i < 16; i++) frame();
    expect([shows(ids[0]), calls.length]).toEqual(['twin', 16]);
    frame();
    expect([shows(ids[0]), shows(ids[1]), calls.length]).toEqual(['full', 'full', 17]);
    // Back out and in again: the usual zoom rule, and no second upload.
    p.camera.zoom = 1;
    frame();
    expect(shows(ids[0])).toBe('twin');
    p.camera.zoom = 2.5;
    frame();
    expect([shows(ids[0]), calls.length]).toEqual(['full', 17]);
  });

  it('a hole or a roof cut on a clean building asks for the full model too: the twin has neither', () => {
    for (const ask of ['buildingHoles', 'buildingCuts'] as const) {
      const { p, ids, calls, frame, shows } = rig();
      frame();
      p[ask].set(ids[0], {});
      for (let i = 0; i < 17; i++) {
        frame();
        expect([ask, shows(ids[0])]).toEqual([ask, 'twin']);
      }
      frame();
      expect([ask, shows(ids[0]), calls.length]).toEqual([ask, 'full', 17]);
    }
  });

  it('lets go one type at a time: a second held type keeps its twin until something asks for it', () => {
    const { sim, p, ids, calls, frame, hit, shows } = rig();
    const other = art(2048);
    const hall = sim.addStructure(sim.addStructureType({ id: 'hall', hp_per_tile: 50, height_px: 11, color: 'dust.1' }), [20]);
    p.buildingMeshIdleTemplates.set('hall', other.full);
    p.buildingMeshLod1Templates.set('hall', other.twin);
    p.holdFullArt('hall');
    frame();
    expect([...p.heldFullArt.keys()]).toEqual(['house', 'hall']);
    hit(ids[0]);
    for (let i = 0; i < 18; i++) frame();
    expect([shows(ids[0]), shows(hall), calls.length]).toEqual(['full', 'twin', 17]);
    expect([...p.heldFullArt.keys()]).toEqual(['hall']);
    hit(hall);
    for (let i = 0; i < 17; i++) frame();
    expect(shows(hall)).toBe('twin');
    frame();
    expect([shows(hall), calls.filter((c) => c.dst === other.tex).length, p.heldFullArt.size]).toEqual(['full', 17, 0]);
  });

  it('through the instanced sets, as the game draws a house: only the twin\'s material draws until the picture is whole', () => {
    const { ids, tex, twinMat, calls, frame, hit, drawn, p } = rig({ instanced: true, houses: 2 });
    expect(p.buildingMeshIdleEntities.size, 'no clone: the houses are instances').toBe(0);
    expect(drawn().every((m) => m === twinMat)).toBe(true);
    hit(ids[0]);
    for (let i = 0; i < 17; i++) {
      frame();
      // Red before this: the scarred tile drew from its scar set, whose material carries the full picture.
      expect(drawn().every((m) => m === twinMat), `frame ${i}`).toBe(true);
    }
    frame();
    expect(calls.length).toBe(17);
    const after = drawn();
    expect(after.filter((m) => m === twinMat), 'the house that was not hit keeps its twin').toHaveLength(1);
    const scarred = after.filter((m) => m !== twinMat);
    expect(scarred).toHaveLength(1);
    expect((scarred[0] as THREE.MeshStandardMaterial).map, 'the scar material draws the picture that just went up').toBe(tex);

    // And a zoom past the twin's band, with no house hit: the twins stay until the picture is whole.
    const zoomed = rig({ instanced: true, houses: 2 });
    zoomed.p.camera.zoom = 2.5;
    for (let i = 0; i < 17; i++) {
      zoomed.frame();
      expect(zoomed.drawn().every((m) => m === zoomed.twinMat), `frame ${i}`).toBe(true);
    }
    zoomed.frame();
    expect([zoomed.calls.length, zoomed.drawn().map((m) => m === zoomed.fullMat)]).toEqual([17, [true]]);
  });

  it('a house destroyed while its picture goes up: no full model is drawn half-sent, the upload ends, and the hold with it', () => {
    const { sim, r, p, ids, calls, frame, hit, shows } = rig({ houses: 2 });
    const [a, b] = ids;
    hit(a);
    for (let i = 0; i < 5; i++) frame();
    expect(calls.length).toBe(4);
    sim.structures.alive[a] = 0; // destroyed, 4 steps in
    for (let i = 0; i < 12; i++) {
      frame();
      expect([shows(a) === 'full', shows(b)]).toEqual([false, 'twin']);
    }
    frame();
    // The picture is whole, though the house that asked for it is gone: the type is free, and the next hit shows at once.
    expect([calls.length, p.heldFullArt.size, r.tiledUploadStats().finished]).toEqual([17, 0, 1]);
    expect(p.buildingMeshIdleEntities.has(a), 'the dead house left the standing set').toBe(false);
    hit(b);
    frame();
    expect([shows(b), calls.length]).toEqual(['full', 17]);
  });

  it('a house destroyed mid-upload whose ruin has its own picture: the ruin\'s picture is served first, and nothing draws either half-sent', async () => {
    const { sim, r, p, ids, tex, wreckTex, calls, frame, hit, shows } = rig({ houses: 2, wreck: true });
    const [a, b] = ids;
    hit(a); // queues the full picture, and starts the ruin's decode
    frame();
    await flush(); // the ruin's decode lands: its picture joins the queue behind the standing one
    for (let i = 0; i < 4; i++) frame();
    expect(calls.every((c) => c.dst === tex)).toBe(true);
    sim.structures.alive[a] = 0;
    const before = calls.length;
    let ruinedAt = -1;
    for (let i = 0; i < 40 && r.tiledUploadStats().queued > 0; i++) {
      frame();
      const ruined = p.buildingMeshWreckEntities.has(a);
      if (ruined && ruinedAt < 0) ruinedAt = calls.length;
      // The dead house keeps its twin under the cloud; the living one keeps its twin until the full picture is whole.
      if (!ruined) expect(shows(a)).toBe('twin');
      if (calls.filter((c) => c.dst === tex).length < 17) expect(shows(b)).toBe('twin');
    }
    // The dead building's ruin is served before the rest of the standing picture. (The frame of the death takes its one
    // step before the buildings are read, so that step is still the standing picture's.)
    expect(calls[before]?.dst).toBe(tex);
    const afterDeath = calls.slice(before + 1, before + 18);
    expect(afterDeath.every((c) => c.dst === wreckTex), 'the 17 steps after the death is read are the ruin\'s').toBe(true);
    expect(ruinedAt).toBe(before + 18);
    expect(calls.filter((c) => c.dst === tex)).toHaveLength(17);
    expect(calls).toHaveLength(34);
    expect(r.tiledUploadStats()).toMatchObject({ queued: 0, pictures: 2, finished: 2, rushed: 0 });
    expect(p.heldFullArt.size).toBe(0);
  });

  it('a house destroyed outright asks nothing of its standing picture, even zoomed in: only its ruin\'s picture goes up', async () => {
    const { sim, r, p, ids, tex, wreckTex, calls, frame, shows } = rig({ wreck: true });
    const [s] = ids;
    sim.structures.alive[s] = 0; // never hit before: killed in one blow
    frame();
    p.camera.zoom = 2.5; // and the player zooms in on the collapse
    await flush(); // the ruin's decode lands
    for (let i = 0; i < 40 && !p.buildingMeshWreckEntities.has(s); i++) {
      frame();
      if (!p.buildingMeshWreckEntities.has(s)) expect(shows(s), 'under its cloud').toBe('twin');
    }
    expect(p.buildingMeshWreckEntities.has(s)).toBe(true);
    expect(calls.length).toBe(17);
    expect(calls.every((c) => c.dst === wreckTex)).toBe(true);
    // The standing picture was never sent: its 22 MiB stay off the card, as before.
    expect(calls.some((c) => c.dst === tex)).toBe(false);
    expect(r.tiledUploadStats()).toMatchObject({ queued: 0, pictures: 1, finished: 1 });
  });

  it('holds nothing where there is nothing to wait for: a node backend with no tiles, a small picture, a picture three already has, a type with no twin', () => {
    // A backend that cannot send tiles: the hit shows the full model at once, and three sends the picture whole.
    const node = rig({ boot: 'node-no-tiles' });
    node.hit(node.ids[0]);
    node.frame();
    expect([node.shows(node.ids[0]), node.calls.length, node.p.heldFullArt.size]).toEqual(['full', 0, 0]);

    // One tile or less is not worth cutting: three uploads it at its first draw, and the hold lets go in the frame of the hit.
    const small = rig({ size: 512 });
    small.hit(small.ids[0]);
    small.frame();
    expect([small.shows(small.ids[0]), small.calls.length, small.p.heldFullArt.size]).toEqual(['full', 0, 0]);

    // A picture uploaded since the hold was set (a model that shares it drew): its bitmap is closed, and nothing is sent again.
    const sent = rig();
    sent.tex.onUpdate?.(sent.tex);
    expect(sent.closes).toHaveBeenCalledTimes(1);
    // (Even where a closed bitmap still reports its size: the texture's own record says it went up.)
    Object.assign(sent.tex.image as object, { width: 2048, height: 2048 });
    sent.hit(sent.ids[0]);
    sent.frame();
    expect([sent.shows(sent.ids[0]), sent.calls.length, sent.p.heldFullArt.size]).toEqual(['full', 0, 0]);

    // A picture sent at load (the shanty's): there was never anything to wait for.
    const atLoad = rig({ sentAtLoad: true });
    expect([atLoad.p.heldFullArt.size, atLoad.closes.mock.calls.length]).toEqual([0, 1]);

    // Instances that were refused their twin draw full art from the first frame: nothing stands in for it.
    const refused = rig({ instanced: true, twinRefused: true });
    expect(refused.p.heldFullArt.size).toBe(0);
    expect(refused.drawn()).toHaveLength(1);
    expect((refused.drawn()[0] as THREE.MeshStandardMaterial).map).toBe(refused.tex);

    // No twin template: nothing stands in for the full model, so nothing is held.
    const bare = rig();
    bare.p.heldFullArt.clear();
    bare.p.buildingMeshLod1Templates.delete('house');
    bare.p.holdFullArt('house');
    expect(bare.p.heldFullArt.size).toBe(0);
  });

  it('wrecksReady lets every hold go: a capture never waits on frames, and draws as it did before the hold', async () => {
    // Nothing started: the picture goes back to three, which uploads it whole at its first draw.
    const idle = rig();
    await idle.r.wrecksReady();
    expect(idle.p.heldFullArt.size).toBe(0);
    idle.hit(idle.ids[0]);
    idle.frame();
    expect([idle.shows(idle.ids[0]), idle.calls.length]).toEqual(['full', 0]);

    // Started: the remaining tiles go up in that call, so the full model that draws next is whole.
    const { r, p, ids, calls, frame, hit, shows } = rig();
    hit(ids[0]);
    for (let i = 0; i < 5; i++) frame();
    expect(calls.length).toBe(4);
    await r.wrecksReady();
    expect([calls.length, p.heldFullArt.size]).toEqual([17, 0]);
    expect(r.tiledUploadStats()).toMatchObject({ queued: 0, finished: 1, rushed: 1 });
    frame();
    expect(shows(ids[0])).toBe('full');
  });

  it('through the real frame: one step a frame, and a hit-stop frame (zero clocks, after a blast) is still a live frame', () => {
    const { r, p, ids, calls, hit, shows } = rig();
    hit(ids[0]);
    r.frame(0, 16, true); // the frame of the hit: queued
    expect([shows(ids[0]), calls.length]).toEqual(['twin', 0]);
    p.hitStop = { remainingMs: 40 }; // the blast's own hit-stop: the next frames are handed 16 ms and run their clocks on 0
    for (let f = 1; f <= 16; f++) {
      // And a posed camera hands 0 (`timeScale`): live all the same.
      r.frame(0, f === 9 ? 0 : 16, true);
      expect([f, shows(ids[0]), calls.length]).toEqual([f, 'twin', f]);
    }
    r.frame(0, 16, true);
    expect([shows(ids[0]), calls.length, r.tiledUploadStats().rushed]).toEqual(['full', 17, 0]);
  });

  it('a paint outside the live loop does not wait: a capture with its loop stopped draws the full model in that paint, as before the hold', () => {
    // The three paints a tool makes by hand: the repaint `frame(1, 0)`, the console's `step` (a nominal frame time) and `paint`.
    for (const dt of [0, 1000 / 60, 250]) {
      // Zoomed in with the loop stopped.
      const still = rig({ houses: 2 });
      still.p.camera.zoom = 2.5;
      still.r.frame(1, dt);
      // Nothing went up in tiles: three uploads the picture whole when it draws, in a frame nobody is playing.
      expect([dt, still.shows(still.ids[0]), still.shows(still.ids[1]), still.calls.length, still.p.heldFullArt.size]).toEqual([dt, 'full', 'full', 0, 0]);

      // A house hit with the loop stopped: scarred in the first paint.
      const struck = rig();
      struck.hit(struck.ids[0]);
      struck.r.frame(1, dt);
      expect([dt, struck.shows(struck.ids[0]), struck.calls.length]).toEqual([dt, 'full', 0]);

      // A loop stopped in the middle of an upload: the first paint by hand finishes it in that call.
      const { r, p, ids, calls, hit, shows } = rig();
      hit(ids[0]);
      for (let f = 0; f < 5; f++) r.frame(0, 16, true);
      expect([shows(ids[0]), calls.length]).toEqual(['twin', 4]);
      r.frame(1, dt);
      expect([dt, shows(ids[0]), calls.length, p.heldFullArt.size]).toEqual([dt, 'full', 17, 0]);

      // A paint that wants nothing of the full model leaves the hold alone.
      const calm = rig();
      calm.r.frame(1, dt);
      expect([calm.shows(calm.ids[0]), calm.p.heldFullArt.size]).toEqual(['twin', 1]);
    }
  });

  it('a renderer nobody has told is live holds nothing back: the old behaviour is the default', () => {
    const { r, p, ids, calls, hit, shows } = rig();
    p.frameLive = false; // as constructed
    hit(ids[0]);
    r.frame(0, 16);
    expect([shows(ids[0]), calls.length, p.heldFullArt.size]).toEqual(['full', 0, 0]);
  });

  it('a house promoted to a clone in the middle of the upload (a shell cut a hole) shows its twin, then its holed full model', () => {
    const { p, ids, twinMat, calls, frame, hit, shows, drawn } = rig({ instanced: true, houses: 2 });
    const [a] = ids;
    hit(a);
    for (let i = 0; i < 4; i++) frame();
    expect(calls.length).toBe(3);
    // The hole's own path: the instance becomes a clone, between two frames, and picks its art at once.
    expect(p.promoteToClone(a)).toBeDefined();
    p.buildingHoles.set(a, {});
    expect([shows(a), drawn().every((m) => m === twinMat)]).toEqual(['twin', true]);
    for (let i = 0; i < 13; i++) {
      frame();
      expect([shows(a), drawn().every((m) => m === twinMat)]).toEqual(['twin', true]);
    }
    frame();
    expect([calls.length, shows(a), p.heldFullArt.size]).toEqual([17, 'full', 0]);
    // The other house is still an instance, and still its twin at play zoom.
    expect(drawn().filter((m) => m === twinMat)).toHaveLength(1);
  });

  it('a ruin that draws with the picture its standing type is still sending: the rest goes up before the ruin stands', () => {
    // No shipped type with a twin shares its picture with its ruin (the house's ruin has its own). Eleven other ruins do share.
    const { sim, r, p, ids, tex, calls, frame, hit } = rig({ houses: 2, sharedWreck: true });
    const [a] = ids;
    hit(a);
    for (let i = 0; i < 5; i++) frame();
    expect(calls.length).toBe(4);
    sim.structures.alive[a] = 0;
    frame(); // one more step in the frame itself, then the dead building is read: its ruin would draw `tex`
    // Red before this: the ruin stood with 5 of 17 steps done, its missing tiles black.
    expect(p.buildingMeshWreckEntities.has(a)).toBe(true);
    expect([calls.length, calls.every((c) => c.dst === tex), p.heldFullArt.size]).toEqual([17, true, 0]);
    expect(r.tiledUploadStats()).toMatchObject({ queued: 0, pictures: 1, finished: 1, rushed: 1 });
  });

  it('the twin\'s A/B switch off is the pre-twin path: the hold lets go, finishing what had started', () => {
    const { r, p, ids, calls, frame, hit, shows } = rig();
    hit(ids[0]);
    for (let i = 0; i < 3; i++) frame();
    expect(calls.length).toBe(2);
    r.debugStructureLod1(false);
    frame();
    expect([shows(ids[0]), calls.length, p.heldFullArt.size]).toEqual(['full', 17, 0]);
  });

  it('gives the picture back to three when the graphics context is lost under the queue, and holds nothing after', () => {
    const { r, p, ids, calls, context, frame, hit, shows } = rig();
    hit(ids[0]);
    for (let i = 0; i < 5; i++) frame();
    context.lost = true;
    frame();
    expect([r.tiledUploadStats().queued, p.heldFullArt.size, calls.length]).toEqual([0, 0, 4]);
    expect(shows(ids[0])).toBe('full');
  });

  it('a hold nothing has asked for yet outlives a lost and restored context: its picture is still decoded and unsent', () => {
    const { p, ids, calls, context, frame, hit, shows } = rig();
    context.lost = true;
    frame();
    context.lost = false;
    p.reloadHeldMeshUnits();
    frame();
    expect([p.heldFullArt.size, shows(ids[0])]).toEqual([1, 'twin']);
    hit(ids[0]);
    for (let i = 0; i < 18; i++) frame();
    expect([shows(ids[0]), calls.length]).toEqual(['full', 17]);
  });

  it('a template replaced under the upload ends the hold: its picture is disposed out of the queue', () => {
    const { r, p, ids, tex, calls, frame, hit, shows } = rig();
    hit(ids[0]);
    for (let i = 0; i < 5; i++) frame();
    tex.dispose();
    frame();
    expect([r.tiledUploadStats().queued, p.heldFullArt.size, calls.length]).toEqual([0, 0, 4]);
    expect(shows(ids[0])).toBe('full');
  });

  it('a disposed renderer holds nothing', () => {
    const { r, p } = rig();
    expect(p.heldFullArt.size).toBe(1);
    r.dispose();
    expect(p.heldFullArt.size).toBe(0);
  });
});
