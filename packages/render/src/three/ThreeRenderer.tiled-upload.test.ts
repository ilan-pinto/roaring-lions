// GH-3146: a ruin's own picture goes to the graphics card in tiles, one step a frame, and the ruin does not stand up until
// the picture is whole. The renderer and its building update are the shipped ones; the GL renderer is a recorder.
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { MESH_SCALE } from './units/mesh-anim';
import type { BuildingMeshTemplate } from './units/mesh-building';
import { markColdTexture, setImageReleaseEnabled } from './units/gltf-loader';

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
  buildingMeshIdleTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshWreckTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  buildingMeshWreckEntities: Map<number, THREE.Object3D>;
  coldWreckTypes: Set<string>;
  uploadingWreckTypes: Map<string, THREE.Texture[]>;
  wreckHoldLeftMs: Map<number, number>;
  imageDecoder: ((b: Blob) => Promise<ImageBitmap>) | undefined;
  glRenderer: unknown;
  nodeBackend: unknown;
  updateBuildingMeshes(): void;
  refreshBuildingDamage(s: number): void;
  stepTiledUploads(): void;
  reloadHeldMeshUnits(): void;
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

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

/** One building of each type, standing, each with a ruin whose one picture is still encoded (as a ruin's own bake ships). */
function rig(types: readonly string[], size = 2048, boot: 'legacy' | 'node' | 'node-no-tiles' = 'legacy') {
  const sim = new Sim({ seed: 1, width: 8, height: 8, capacity: 1 });
  setImageReleaseEnabled(true); // a page's own start; asking for a node boot (`&gpu=`) turns it off in the constructor
  const r = new ThreeRenderer(sim, { ...makeOpts(), ...(boot === 'legacy' ? {} : { gpu: 'webgl2' as const }) });
  const p = r as unknown as Priv;
  const closes = vi.fn();
  p.imageDecoder = vi.fn(async () => ({ width: size, height: size, close: closes }) as unknown as ImageBitmap);
  const rec = recorder();
  // A node boot (`&gpu=`) has no legacy GL renderer; its backend says how a tile is sent (GH-3302), or null for a lost device.
  p.glRenderer = boot === 'legacy' ? rec.gl : null;
  if (boot !== 'legacy') p.nodeBackend = { ...(boot === 'node' ? { tiles: () => (rec.context.lost ? null : rec.gl) } : {}), dispose: () => {} };
  const built = types.map((id, i) => {
    const s = sim.addStructure(sim.addStructureType({ id, hp_per_tile: 50, height_px: 11, color: 'dust.1' }), [i * 9]);
    p.buildingMeshIdleTemplates.set(id, { root: new THREE.Group(), materials: [], geometries: [] });
    const tex = new THREE.Texture();
    tex.flipY = false; // as a glTF picture
    markColdTexture(tex, new Blob([id]));
    const root = new THREE.Group();
    root.scale.setScalar(MESH_SCALE);
    const material = new THREE.MeshStandardMaterial({ map: tex });
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), material));
    p.buildingMeshWreckTemplates.set(id, { root, materials: [material], geometries: [] });
    p.coldWreckTypes.add(id); // what `loadBuildingWreckMesh` records
    return { id, s, tex };
  });
  p.updateBuildingMeshes(); // the standing clones
  return { sim, r, p, built, closes, ...rec };
}
const ruined = (p: Priv, s: number): boolean => p.buildingMeshWreckEntities.has(s);
const standing = (p: Priv, s: number): boolean => p.buildingMeshIdleEntities.has(s);

describe('a ruin whose own picture is uploaded in tiles', () => {
  it('holds the standing building while the tiles go up, one GL step a frame, then stands the ruin up', async () => {
    const { sim, p, built, calls, closes } = rig(['house']);
    const { s, tex } = built[0];
    sim.structures.alive[s] = 0; // killed outright
    p.updateBuildingMeshes();
    await flush(); // the decode lands
    expect(p.coldWreckTypes.has('house')).toBe(false);
    expect(p.uploadingWreckTypes.get('house')).toEqual([tex]);
    expect(calls.length).toBe(0);

    // Red before this: the ruin stood up on the frame after the decode, and three uploaded 2048 x 2048 in the frame that drew it.
    for (let frame = 1; frame <= 16; frame++) {
      p.stepTiledUploads();
      p.updateBuildingMeshes();
      expect(calls.length).toBe(frame);
      expect([frame, ruined(p, s), standing(p, s)]).toEqual([frame, false, true]);
    }
    expect(closes).not.toHaveBeenCalled();
    p.stepTiledUploads(); // the 16th tile
    expect(calls.map((c) => c.kind)).toEqual(['init', ...Array<string>(16).fill('copy')]);
    expect(calls.every((c) => c.dst === tex)).toBe(true);
    expect(p.uploadingWreckTypes.has('house')).toBe(false);
    p.updateBuildingMeshes();
    expect([ruined(p, s), standing(p, s)]).toEqual([true, false]);
    // Nothing more is asked of the graphics card.
    p.stepTiledUploads();
    expect(calls.length).toBe(17);
  });

  it('starts at the first hit, so a building that dies later swaps at once', async () => {
    const { sim, p, built, calls } = rig(['house']);
    const { s } = built[0];
    sim.structures.hp[s] = sim.structures.maxHp[s] - 1;
    p.refreshBuildingDamage(s);
    await flush();
    for (let frame = 0; frame < 17; frame++) p.stepTiledUploads();
    expect(calls.length).toBe(17);
    sim.structures.alive[s] = 0;
    p.updateBuildingMeshes();
    expect(ruined(p, s)).toBe(true);
  });

  it('never holds a dead building past its cloud: out of time, the rest goes up in that frame', async () => {
    const { sim, p, built, calls } = rig(['house']);
    const { s } = built[0];
    sim.structures.alive[s] = 0;
    p.updateBuildingMeshes();
    await flush();
    for (let frame = 0; frame < 5; frame++) p.stepTiledUploads(); // allocated, 4 tiles
    p.updateBuildingMeshes();
    expect(ruined(p, s)).toBe(false);
    expect(p.wreckHoldLeftMs.get(s)).toBeGreaterThan(0);
    p.wreckHoldLeftMs.set(s, 0); // the cloud's clock ran out (`stepCollapseShrouds`)
    p.updateBuildingMeshes();
    expect(calls.length).toBe(17);
    expect(p.uploadingWreckTypes.size).toBe(0);
    expect(ruined(p, s)).toBe(true);
  });

  it('out of time, finishes the dead building\'s type alone: another type keeps its one step a frame', async () => {
    const { sim, p, built, calls } = rig(['hall', 'house']);
    const [hall, house] = built;
    for (const b of built) {
      sim.structures.hp[b.s] = sim.structures.maxHp[b.s] - 1;
      p.refreshBuildingDamage(b.s);
    }
    await flush();
    for (let frame = 0; frame < 3; frame++) p.stepTiledUploads(); // the hall: allocated, 2 tiles
    sim.structures.alive[house.s] = 0;
    p.updateBuildingMeshes(); // the house goes first from here
    p.stepTiledUploads(); // the house: allocated
    p.wreckHoldLeftMs.set(house.s, 0);
    p.updateBuildingMeshes();
    expect(calls.filter((c) => c.dst === house.tex).length).toBe(17);
    expect(calls.filter((c) => c.dst === hall.tex).length).toBe(3);
    expect([...p.uploadingWreckTypes.keys()]).toEqual(['hall']);
    expect(ruined(p, house.s)).toBe(true);
  });

  it('takes its one step in the frame itself, before the buildings are read', async () => {
    const { sim, r, p, built, calls } = rig(['house']);
    const { s } = built[0];
    sim.structures.alive[s] = 0;
    p.updateBuildingMeshes();
    await flush();
    // The frame loop alone: nothing else in this test steps the queue.
    for (let frame = 1; frame <= 16; frame++) {
      r.frame(0, 16);
      expect([frame, calls.length, ruined(p, s)]).toEqual([frame, frame, false]);
    }
    // The 17th frame uploads the last tile AND stands the ruin up: the step comes before the building update.
    r.frame(0, 16);
    expect([calls.length, ruined(p, s), standing(p, s)]).toEqual([17, true, false]);
  });

  it('queues nothing for a template replaced while its pictures decoded', async () => {
    const { sim, p, built, calls } = rig(['house']);
    const { s, tex } = built[0];
    sim.structures.hp[s] = sim.structures.maxHp[s] - 1;
    p.refreshBuildingDamage(s); // the decode starts
    // A second load of the type lands first (`loadBuildingWreckMesh` files it and disposes the old one's pictures).
    const next = new THREE.Group();
    next.scale.setScalar(MESH_SCALE);
    p.buildingMeshWreckTemplates.set('house', { root: next, materials: [], geometries: [] });
    await flush();
    expect(p.uploadingWreckTypes.size).toBe(0);
    for (let frame = 0; frame < 3; frame++) p.stepTiledUploads();
    expect(calls.filter((c) => c.dst === tex).length).toBe(0);
  });

  it('counts the hold from the death: the clock runs on through the decode and is not restarted for the upload', async () => {
    const { sim, p, built } = rig(['house']);
    const { s } = built[0];
    sim.structures.alive[s] = 0;
    p.wreckHoldLeftMs.set(s, 900); // started at the death (`beginCollapseShroud`), part of it spent under the swap hold
    p.updateBuildingMeshes(); // cold: the decode starts
    expect(p.wreckHoldLeftMs.get(s)).toBe(900);
    await flush();
    p.updateBuildingMeshes(); // decoded: the upload hold
    expect(p.wreckHoldLeftMs.get(s)).toBe(900);
    expect(ruined(p, s)).toBe(false);
  });

  it('serves the type a dead building waits for before one that was only hit', async () => {
    const { sim, p, built, calls } = rig(['hall', 'house']);
    const [hall, house] = built;
    sim.structures.hp[hall.s] = sim.structures.maxHp[hall.s] - 1;
    p.refreshBuildingDamage(hall.s);
    await flush();
    p.stepTiledUploads(); // hall allocated
    sim.structures.alive[house.s] = 0;
    p.updateBuildingMeshes();
    await flush();
    p.updateBuildingMeshes(); // the house is held: its picture goes first
    for (let frame = 0; frame < 3; frame++) p.stepTiledUploads();
    expect(calls.map((c) => c.dst)).toEqual([hall.tex, house.tex, house.tex, house.tex]);
  });

  it('leaves a small picture, and a node backend that cannot send tiles, to three, with no hold', async () => {
    const small = rig(['house'], 512);
    small.sim.structures.alive[small.built[0].s] = 0;
    small.p.updateBuildingMeshes();
    await flush();
    small.p.updateBuildingMeshes();
    expect([small.p.uploadingWreckTypes.size, ruined(small.p, small.built[0].s), small.calls.length]).toEqual([0, true, 0]);

    const node = rig(['house'], 2048, 'node-no-tiles');
    node.sim.structures.alive[node.built[0].s] = 0;
    node.p.updateBuildingMeshes();
    await flush();
    node.p.updateBuildingMeshes();
    expect([node.p.uploadingWreckTypes.size, ruined(node.p, node.built[0].s)]).toEqual([0, true]);
  });

  // GH-3302. Red before it: a node boot queued nothing, so the ruin stood up on the frame after the decode and three sent it whole.
  it('a node boot: the same hold, one step a frame through the backend, and the ruin only when the picture is whole', async () => {
    const { sim, r, p, built, calls, closes } = rig(['house'], 2048, 'node');
    const { s, tex } = built[0];
    sim.structures.alive[s] = 0;
    p.updateBuildingMeshes();
    await flush();
    expect(p.uploadingWreckTypes.get('house')).toEqual([tex]);
    for (let frame = 1; frame <= 16; frame++) {
      p.stepTiledUploads();
      p.updateBuildingMeshes();
      expect([frame, calls.length, ruined(p, s), standing(p, s)]).toEqual([frame, frame, false, true]);
    }
    expect(closes).not.toHaveBeenCalled();
    p.stepTiledUploads();
    p.updateBuildingMeshes();
    expect(calls.map((c) => c.kind)).toEqual(['init', ...Array<string>(16).fill('copy')]);
    expect([ruined(p, s), standing(p, s)]).toEqual([true, false]);
    expect((r as unknown as { tiledUploadStats(): unknown }).tiledUploadStats()).toEqual({ queued: 0, pictures: 1, steps: 17, finished: 1, rushed: 0 });
    expect(closes, 'a node renderer may upload it again: its bitmap stays open').not.toHaveBeenCalled();
  });

  it('a node boot: a lost device mid-way gives the picture back to three, whole, and holds nothing', async () => {
    for (const how of ['the next step', 'a capture'] as const) {
      const { sim, r, p, built, calls, context } = rig(['house'], 2048, 'node');
      const { s, tex } = built[0];
      sim.structures.hp[s] = sim.structures.maxHp[s] - 1;
      p.refreshBuildingDamage(s);
      await flush();
      for (let frame = 0; frame < 3; frame++) p.stepTiledUploads();
      const version = tex.version;
      context.lost = true;
      if (how === 'the next step') p.stepTiledUploads();
      else await r.wrecksReady();
      const stats = (r as unknown as { tiledUploadStats(): { queued: number; finished: number } }).tiledUploadStats();
      expect([calls.length, stats.queued, stats.finished, p.uploadingWreckTypes.size, tex.version], how).toEqual([3, 0, 0, 0, version + 1]);
      sim.structures.alive[s] = 0;
      p.updateBuildingMeshes();
      expect(ruined(p, s), how).toBe(true);
    }
  });

  it('wrecksReady leaves nothing in the queue: a capture never waits on frames', async () => {
    const { sim, r, p, built, calls } = rig(['hall', 'house']);
    const [hall, house] = built;
    sim.structures.hp[hall.s] = sim.structures.maxHp[hall.s] - 1;
    p.refreshBuildingDamage(hall.s);
    await flush();
    for (let frame = 0; frame < 3; frame++) p.stepTiledUploads(); // the hall: allocated and 2 tiles
    expect(await r.wrecksReady()).toBe(true);
    // The hall had started, so its other 14 tiles went up in the call; the house had not, and is three's to upload whole.
    expect(calls.filter((c) => c.dst === hall.tex).length).toBe(17);
    expect(calls.filter((c) => c.dst === house.tex).length).toBe(0);
    expect(p.uploadingWreckTypes.size).toBe(0);
    expect(p.coldWreckTypes.size).toBe(0);
    p.stepTiledUploads();
    expect(calls.length).toBe(17);
    // And a building that falls now swaps with no hold.
    sim.structures.alive[house.s] = 0;
    p.updateBuildingMeshes();
    expect(ruined(p, house.s)).toBe(true);
  });

  it('stops when the picture is disposed, and when the renderer is', async () => {
    const { sim, r, p, built, calls } = rig(['hall', 'house']);
    const [hall, house] = built;
    for (const b of built) {
      sim.structures.hp[b.s] = sim.structures.maxHp[b.s] - 1;
      p.refreshBuildingDamage(b.s);
    }
    await flush();
    p.stepTiledUploads();
    p.stepTiledUploads();
    hall.tex.dispose(); // its template was replaced
    p.stepTiledUploads();
    expect(p.uploadingWreckTypes.has('hall')).toBe(false);
    expect(calls.at(-1)?.dst).toBe(house.tex);
    const n = calls.length;
    const stats = (r as unknown as { tiledUploadStats(): { queued: number } }).tiledUploadStats.bind(r);
    expect(stats().queued).toBe(1);
    // The house's own `dispose` listener must not be what empties the queue here: take it off the texture first.
    (house.tex as unknown as { _listeners: Record<string, unknown[]> })._listeners.dispose = [];
    r.dispose();
    expect(p.uploadingWreckTypes.size).toBe(0);
    expect(stats().queued).toBe(0);
    p.stepTiledUploads();
    expect(calls.length).toBe(n);
  });

  it('lets a type go when its only picture is disposed: no dead building waits on an empty queue', async () => {
    const { sim, p, built } = rig(['house']);
    const { s, tex } = built[0];
    sim.structures.alive[s] = 0;
    p.updateBuildingMeshes();
    await flush();
    p.stepTiledUploads();
    tex.dispose();
    p.stepTiledUploads();
    expect(p.uploadingWreckTypes.size).toBe(0);
    p.updateBuildingMeshes();
    expect(ruined(p, s)).toBe(true);
  });

  it('does not hurry for a dead building with no standing mesh left: nothing is in clear air, so one step a frame goes on', async () => {
    const { sim, p, built, calls } = rig(['house']);
    const { s } = built[0];
    sim.structures.alive[s] = 0;
    p.updateBuildingMeshes();
    await flush();
    p.stepTiledUploads(); // allocated
    // Its hold ran out while the ruin's FILE was still loading, so the standing clone went then (GH-2190), before any decode.
    const clone = p.buildingMeshIdleEntities.get(s);
    clone?.removeFromParent();
    p.buildingMeshIdleEntities.delete(s);
    p.wreckHoldLeftMs.set(s, 0);
    p.updateBuildingMeshes();
    // Red before the fix: 16 tiles in this one frame, the stall this change is here to remove, to hide nothing.
    expect(calls.length).toBe(1);
    expect(ruined(p, s)).toBe(false);
    for (let frame = 0; frame < 16; frame++) p.stepTiledUploads();
    p.updateBuildingMeshes();
    expect([calls.length, ruined(p, s)]).toEqual([17, true]);
  });

  it('serves the dead building with the least time left first, whichever was hit or listed first', async () => {
    const { sim, p, built, calls } = rig(['hall', 'house', 'clinic']);
    const [hall, house, clinic] = built;
    for (const b of built) sim.structures.alive[b.s] = 0;
    p.wreckHoldLeftMs.set(hall.s, 2000);
    p.wreckHoldLeftMs.set(house.s, 700); // fell first
    p.wreckHoldLeftMs.set(clinic.s, 1500);
    p.updateBuildingMeshes();
    await flush();
    for (let frame = 0; frame < 51; frame++) {
      p.stepTiledUploads();
      p.updateBuildingMeshes();
    }
    const order = calls.map((c) => c.dst);
    expect(order.slice(0, 17).every((t) => t === house.tex)).toBe(true);
    expect(order.slice(17, 34).every((t) => t === clinic.tex)).toBe(true);
    expect(order.slice(34, 51).every((t) => t === hall.tex)).toBe(true);
  });

  it('three large buildings killed in the same frame: the ruins stand up 17 frames apart, all inside their clouds, nothing hurried', async () => {
    const { sim, r, p, built } = rig(['hall', 'house', 'clinic']);
    for (const b of built) {
      sim.structures.alive[b.s] = 0;
      p.wreckHoldLeftMs.set(b.s, 2400); // `beginCollapseShroud`, at the death
    }
    p.updateBuildingMeshes();
    await flush();
    const stoodUpAt = new Map<string, number>();
    for (let frame = 1; frame <= 60; frame++) {
      r.frame(0, 16);
      for (const b of built) if (ruined(p, b.s) && !stoodUpAt.has(b.id)) stoodUpAt.set(b.id, frame);
    }
    expect([...stoodUpAt]).toEqual([['hall', 17], ['house', 34], ['clinic', 51]]);
    expect((r as unknown as { tiledUploadStats(): { rushed: number; steps: number } }).tiledUploadStats()).toMatchObject({ rushed: 0, steps: 51 });
  });

  it('all five own-bake ruins killed in the same frame at 25 frames a second: the clouds run out on the fourth, which is finished in one frame', async () => {
    const { sim, r, p, built, calls } = rig(['apartment', 'clinic', 'hall', 'house', 'warehouse']);
    for (const b of built) {
      sim.structures.alive[b.s] = 0;
      p.wreckHoldLeftMs.set(b.s, 2400);
    }
    p.updateBuildingMeshes();
    await flush();
    const stoodUpAt = new Map<string, number>();
    const callsAt: number[] = [0];
    for (let frame = 1; frame <= 62; frame++) {
      r.frame(0, 40);
      callsAt.push(calls.length);
      for (const b of built) if (ruined(p, b.s) && !stoodUpAt.has(b.id)) stoodUpAt.set(b.id, frame);
    }
    // 2,400 ms is 60 frames of 40 ms. Three are whole by then (17, 34, 51); the fourth has had 9 of its 17 steps and gets the
    // other 8 in frame 60; the fifth never started and is three's, whole, in the frame that first draws it.
    expect([...stoodUpAt]).toEqual([['apartment', 17], ['clinic', 34], ['hall', 51], ['house', 60], ['warehouse', 60]]);
    expect(callsAt[59]).toBe(59);
    expect(callsAt[60]).toBe(68);
    expect(calls.filter((c) => c.dst === built[4].tex).length).toBe(0);
    // `rushed` counts both types whose queue was emptied in that frame; `finished` only the four made whole in tiles.
    expect((r as unknown as { tiledUploadStats(): unknown }).tiledUploadStats()).toEqual({ queued: 0, pictures: 5, steps: 60, finished: 4, rushed: 2 });
  });

  it('gives every picture back to three when the graphics context was lost under the queue', async () => {
    const { sim, p, built, calls, context } = rig(['hall', 'house']);
    const [hall, house] = built;
    for (const b of built) {
      sim.structures.hp[b.s] = sim.structures.maxHp[b.s] - 1;
      p.refreshBuildingDamage(b.s);
    }
    await flush();
    for (let frame = 0; frame < 3; frame++) p.stepTiledUploads(); // the hall: allocated, 2 tiles
    const version = hall.tex.version;
    context.lost = true;
    p.stepTiledUploads();
    // Nothing is copied into a lost context, and the started picture is marked for a whole upload when it is next drawn.
    expect(calls.length).toBe(3);
    expect(p.uploadingWreckTypes.size).toBe(0);
    expect([hall.tex.version, hall.tex.generateMipmaps, house.tex.generateMipmaps]).toEqual([version + 1, true, true]);
    context.lost = false;
    p.stepTiledUploads();
    expect(calls.length).toBe(3);
  });

  it('gives every picture back to three when a restored context reloads the held meshes', async () => {
    const { sim, p, built, calls } = rig(['house']);
    const { s, tex } = built[0];
    sim.structures.hp[s] = sim.structures.maxHp[s] - 1;
    p.refreshBuildingDamage(s);
    await flush();
    for (let frame = 0; frame < 3; frame++) p.stepTiledUploads();
    const version = tex.version;
    p.reloadHeldMeshUnits(); // what the restore handler runs
    expect(p.uploadingWreckTypes.size).toBe(0);
    expect(tex.version).toBe(version + 1);
    p.stepTiledUploads();
    expect(calls.length).toBe(3);
  });

  it('reports what it did', async () => {
    const { sim, r, p, built } = rig(['house']);
    const stats = (): unknown => (r as unknown as { tiledUploadStats(): unknown }).tiledUploadStats();
    expect(stats()).toEqual({ queued: 0, pictures: 0, steps: 0, finished: 0, rushed: 0 });
    sim.structures.alive[built[0].s] = 0;
    p.updateBuildingMeshes();
    await flush();
    for (let frame = 0; frame < 5; frame++) p.stepTiledUploads();
    expect(stats()).toEqual({ queued: 1, pictures: 1, steps: 5, finished: 0, rushed: 0 });
    p.wreckHoldLeftMs.set(built[0].s, 0);
    p.updateBuildingMeshes();
    expect(stats()).toEqual({ queued: 0, pictures: 1, steps: 5, finished: 1, rushed: 1 });
  });
});
