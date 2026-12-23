// GH-2181: a building's geometry is held once on the GPU, and a lost graphics context that comes back must put it back IN PLACE.
// The renderer, `loadBuildingMesh`, the hold and the restore are the shipped ones; only the GLB fetch is replaced (it parses the
// real `art/meshes/buildings/<id>.glb` headlessly) and the first upload is played by hand (the GL renderer is a stub here, so
// three's `onUploadCallback`, which is what releases the arrays, is called as three would after `bufferData`).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { isReleased } from './array-release';
import { surfaceAlong } from './units/building-geometry-read';
import type { BuildingMeshTemplate } from './units/mesh-building';
import { instantiateBuildingMesh } from './units/mesh-building';

const dom = vi.hoisted(() => {
  const listeners = new Map<string, Set<() => void>>();
  return {
    listeners,
    element: {
      addEventListener: (t: string, f: () => void): void => { (listeners.get(t) ?? listeners.set(t, new Set()).get(t) as Set<() => void>).add(f); },
      removeEventListener: (t: string, f: () => void): void => { listeners.get(t)?.delete(f); },
    },
    fire: (t: string): void => { for (const f of [...(listeners.get(t) ?? [])]) f(); },
  };
});

const stub = vi.hoisted(() => ({
  made: [] as { url: string; template: unknown; allowTextured: boolean }[], gate: null as Promise<void> | null, fail: false, swap: null as string | null,
  /** Meshes `render()` was handed over a geometry with an attribute whose array is gone and was never put back: three's upload would throw on each. */
  bad: 0,
}));

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = dom.element;
    setClearColor(): void {}
    render(scene: { traverse(f: (o: unknown) => void): void }): void {
      // What three's `WebGLAttributes.createBuffer` does with an attribute that has no array and no buffer: it throws, one frame each.
      scene.traverse((o) => {
        const m = o as { isMesh?: boolean; geometry?: { attributes: Record<string, { array: unknown; isInterleavedBufferAttribute?: boolean; data?: { array: unknown } }>; index: { array: unknown } | null } };
        if (m.isMesh !== true || m.geometry === undefined) return;
        const dead = Object.values(m.geometry.attributes).some((a) => (a.isInterleavedBufferAttribute === true ? a.data?.array : a.array) === null);
        // An index with no position is drawn (three only skips an UNindexed geometry with none), so it must not survive a give-up.
        const headless = m.geometry.attributes.position === undefined && m.geometry.index !== null;
        if (dead || headless || m.geometry.index?.array === null) stub.bad++;
      });
    }
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

vi.mock('./units/mesh-building', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-building')>();
  return {
    ...actual,
    loadBuildingMeshTemplate: async (url: string, wallColorKey: string, wallSurface: Parameters<typeof actual.buildBuildingMeshTemplate>[2], allowTextured = false) => {
      if (stub.fail && stub.made.length > 0) throw new Error('the file is gone');
      if (stub.gate !== null && stub.made.length > 0) await stub.gate;
      const { parseGlbHeadless: parse } = await import('./units/headless-gltf');
      const { readFileSync: read } = await import('node:fs');
      const id = (stub.swap !== null && stub.made.length > 0 ? stub.swap : url).replace(/\.glb$/, '');
      const t = actual.buildBuildingMeshTemplate(await parse(read(new URL(`../../../../art/meshes/buildings/${id}.glb`, import.meta.url))), wallColorKey, wallSurface, allowTextured);
      stub.made.push({ url, template: t, allowTextured });
      return t;
    },
  };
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
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  heldBuildingGeometry: Map<string, { geometries: readonly THREE.BufferGeometry[] }>;
  buildingMeshesOut: Map<THREE.Mesh, THREE.BufferGeometry>;
  buildingPending: Set<THREE.BufferGeometry>;
  scene: THREE.Scene;
  updateBuildingMeshes(): void;
  updateCutaway: (alpha: number, dtMs: number) => void;
  promoteToClone(s: number): THREE.Object3D | undefined;
  surfaceAlong(root: THREE.Object3D, o: THREE.Vector3, d: THREE.Vector3, far: number): THREE.Vector3 | null;
  worldGeometryOf(root: THREE.Object3D): { chunks: number[]; tri: number[] };
}

const W = 24;
function world(): { r: ThreeRenderer; p: Priv; s: number } {
  const sim = new Sim({ seed: 1, width: W, height: W, capacity: 1 });
  const t = sim.addStructureType({ id: 'hall', hp_per_tile: 600, height_px: 40, color: 'limestone.1' } as never);
  const s = sim.addStructure(t, [8 * W + 4, 8 * W + 5, 9 * W + 4, 9 * W + 5]);
  const r = new ThreeRenderer(sim, makeOpts());
  r.snapshot();
  r.snapshot();
  return { r, p: r as unknown as Priv, s };
}

const meshesOf = (root: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
};

const backingsOf = (g: THREE.BufferGeometry): (THREE.BufferAttribute | THREE.InterleavedBuffer)[] => {
  const out = new Set<THREE.BufferAttribute | THREE.InterleavedBuffer>();
  for (const a of Object.values(g.attributes)) out.add((a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (a as THREE.InterleavedBufferAttribute).data : (a as THREE.BufferAttribute));
  if (g.index) out.add(g.index);
  return [...out];
};

/** What three does after `gl.bufferData`: the hook `releaseAfterUpload` armed runs, and the array goes. */
function firstUpload(geometries: readonly THREE.BufferGeometry[]): void {
  for (const g of geometries) {
    for (const b of backingsOf(g)) (b as unknown as { onUploadCallback?: () => void }).onUploadCallback?.();
  }
}

/** A ray down through the middle of the clone's footprint and four across its walls: the readers' own calls. */
function reads(p: Priv, root: THREE.Object3D): unknown {
  const box = new THREE.Box3().setFromObject(root);
  const c = box.getCenter(new THREE.Vector3());
  const rays: (number[] | null)[] = [];
  const shoot = (o: THREE.Vector3, d: THREE.Vector3, far: number): void => {
    const h = p.surfaceAlong(root, o, d, far);
    rays.push(h === null ? null : [h.x, h.y, h.z]);
  };
  shoot(new THREE.Vector3(c.x, box.max.y + 2, c.z), new THREE.Vector3(0, -1, 0), box.max.y - box.min.y + 4);
  for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) shoot(new THREE.Vector3(c.x + nx * 20, c.y, c.z + nz * 20), new THREE.Vector3(-nx, 0, -nz), 40);
  return { rays, world: p.worldGeometryOf(root) };
}

const settled = async (p: Priv): Promise<void> => {
  for (let i = 0; i < 120 && (p.buildingMeshesOut.size > 0 || p.buildingPending.size > 0); i++) await new Promise((r) => setTimeout(r, 25));
};

beforeEach(() => {
  stub.made = [];
  stub.bad = 0;
  stub.gate = null;
  stub.fail = false;
  stub.swap = null;
  dom.listeners.clear();
});
afterEach(() => vi.restoreAllMocks());

describe('a held building: its geometry is put back in place after a lost graphics context', () => {
  it('files the standing template, releases all but its positions and index at the first upload, and the readers read the same', async () => {
    // Red without `holdBuildingTemplate` in `loadBuildingMesh` (nothing filed, nothing released) and when the positions go too.
    const { r, p, s } = world();
    await r.loadBuildingMesh('hall', 'hall.glb', null);
    const held = p.heldBuildingGeometry.get('hall:standing');
    expect(held).toBeDefined();
    r.frame(1, 16);
    // `hall` draws as an instance; a hole or a cut stands it up as a clone (GH-2030), which is what the readers walk.
    const clone = p.promoteToClone(s) as THREE.Object3D;
    expect(clone).toBeDefined();
    const before = reads(p, clone);
    firstUpload((held as { geometries: readonly THREE.BufferGeometry[] }).geometries);
    for (const g of (held as { geometries: readonly THREE.BufferGeometry[] }).geometries) {
      expect(g.getAttribute('position').array as unknown).not.toBeNull();
      expect(g.index === null || (g.index.array as unknown) !== null).toBe(true);
      expect(isReleased(g.getAttribute('normal'))).toBe(true);
    }
    expect(reads(p, clone)).toEqual(before);
    r.dispose();
  }, 60_000);

  it('a restore takes the clone out of the draw at once, then puts the SAME geometry back with its arrays, and the readers read the same', async () => {
    // Red without `restoreBuildingGeometry` (the clone stays empty), without `patchBuildingGeometry` (it returns with null arrays), and
    // when the restore drops the building with its type (a new geometry object, a lost hole).
    const { r, p, s } = world();
    await r.loadBuildingMesh('hall', 'hall.glb', 'hall_wreck.glb');
    r.frame(1, 16);
    const clone = p.promoteToClone(s) as THREE.Object3D;
    const meshes = meshesOf(clone);
    const geoms = meshes.map((m) => m.geometry);
    // The wreck is held too (all of it goes at its first upload, the first collapse of the type) and comes back with the rest.
    const wreck = (p.heldBuildingGeometry.get('hall:wreck') as { geometries: readonly THREE.BufferGeometry[] }).geometries;
    expect(wreck.length).toBeGreaterThan(0);
    const reference = new Map<THREE.BufferGeometry, number[][]>();
    for (const g of [...geoms, ...wreck]) reference.set(g, backingsOf(g).map((b) => Array.from(b.array as unknown as ArrayLike<number>)));
    const before = reads(p, clone);
    firstUpload((p.heldBuildingGeometry.get('hall:standing') as { geometries: readonly THREE.BufferGeometry[] }).geometries);
    firstUpload(wreck);
    expect(geoms.some((g) => backingsOf(g).some((b) => isReleased(b)))).toBe(true);
    expect(wreck.every((g) => backingsOf(g).every((b) => isReleased(b)))).toBe(true);

    dom.fire('webglcontextlost');
    dom.fire('webglcontextrestored');
    // At once: nothing three would upload from a missing array is drawn.
    expect(meshes.every((m) => m.geometry.attributes.position === undefined)).toBe(true);
    expect(p.buildingMeshIdleEntities.get(s)).toBe(clone);

    await settled(p);
    expect(stub.made.length).toBeGreaterThanOrEqual(2);
    // The same objects, filled again, byte for byte.
    expect(meshes.map((m) => m.geometry)).toEqual(geoms);
    meshes.forEach((m, i) => expect(m.geometry).toBe(geoms[i]));
    for (const g of [...geoms, ...wreck]) {
      expect(backingsOf(g).map((b) => Array.from(b.array as unknown as ArrayLike<number>))).toEqual(reference.get(g));
    }
    expect(p.buildingPending.size).toBe(0);
    expect(reads(p, clone)).toEqual(before);
    r.dispose();
  }, 60_000);

  it('a mesh stood up LATE in a frame, after updateBuildingMeshes, never reaches the draw over a geometry with no arrays', async () => {
    // Red with the guard back at the top of `updateBuildingMeshes` (the cutaway's promotion, `grow()` and the settle all stand up
    // meshes after it): the late clone's geometry has no arrays, and the draw throws in `WebGLAttributes.createBuffer`, once a frame.
    const { r, p } = world();
    await r.loadBuildingMesh('hall', 'hall.glb', null);
    const template = p.buildingMeshIdleTemplates.get('hall') as BuildingMeshTemplate;
    const standing = (p.heldBuildingGeometry.get('hall:standing') as { geometries: readonly THREE.BufferGeometry[] }).geometries;
    firstUpload(standing);
    let open: () => void = () => {};
    stub.gate = new Promise<void>((resolve) => { open = resolve; });
    dom.fire('webglcontextrestored');

    let late: THREE.Object3D | null = null;
    p.updateCutaway = (): void => {
      if (late !== null) return;
      late = instantiateBuildingMesh(template);
      p.scene.add(late);
    };
    stub.bad = 0;
    r.frame(1, 16);
    expect(late).not.toBeNull();
    expect(stub.bad).toBe(0);
    expect(meshesOf(late as unknown as THREE.Object3D).every((m) => m.geometry.attributes.position === undefined)).toBe(true);

    open();
    await settled(p);
    expect(meshesOf(late as unknown as THREE.Object3D).every((m) => m.geometry.attributes.position !== undefined && m.geometry.getAttribute('normal').array !== null)).toBe(true);
    stub.bad = 0;
    r.frame(1, 16);
    expect(stub.bad).toBe(0);
    r.dispose();
  }, 60_000);

  it('a file that parses to another shape leaves its meshes out of the draw, patches nothing, and says so', async () => {
    // Red if a mismatched parse is written anyway or its meshes are given back: the arrays would be another file's, or missing.
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { r, p, s } = world();
    await r.loadBuildingMesh('hall', 'hall.glb', null);
    r.frame(1, 16);
    const clone = p.promoteToClone(s) as THREE.Object3D;
    const standing = (p.heldBuildingGeometry.get('hall:standing') as { geometries: readonly THREE.BufferGeometry[] }).geometries;
    firstUpload(standing);
    stub.swap = 'house.glb';
    dom.fire('webglcontextrestored');
    for (let i = 0; i < 40; i++) await new Promise((res) => setTimeout(res, 25));
    expect(meshesOf(clone).every((m) => m.geometry.attributes.position === undefined)).toBe(true);
    expect(standing.every((g) => backingsOf(g).every((b) => !isReleased(b) || b.array === null))).toBe(true);
    expect(err.mock.calls.some((c) => String(c[0]).includes('hall:standing could not be put back'))).toBe(true);
    r.dispose();
  }, 60_000);

  it('a file that cannot be parsed again leaves its meshes out of the draw and says so, and nothing else changes', async () => {
    // Red if a failed parse restores the meshes anyway: three would upload released arrays and throw every frame.
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { r, p, s } = world();
    await r.loadBuildingMesh('hall', 'hall.glb', null);
    r.frame(1, 16);
    const clone = p.promoteToClone(s) as THREE.Object3D;
    firstUpload((p.heldBuildingGeometry.get('hall:standing') as { geometries: readonly THREE.BufferGeometry[] }).geometries);
    stub.fail = true;
    dom.fire('webglcontextrestored');
    for (let i = 0; i < 40; i++) await new Promise((res) => setTimeout(res, 25));
    expect(meshesOf(clone).every((m) => m.geometry.attributes.position === undefined)).toBe(true);
    expect(err.mock.calls.some((c) => String(c[0]).includes('hall:standing could not be loaded again'))).toBe(true);
    // Given up on: the guard no longer walks the scene for it, and a building stood up from that template later draws nothing broken.
    expect(p.buildingPending.size).toBe(0);
    const template = p.buildingMeshIdleTemplates.get('hall') as BuildingMeshTemplate;
    const later = instantiateBuildingMesh(template);
    p.scene.add(later);
    stub.bad = 0;
    r.frame(1, 16);
    expect(stub.bad).toBe(0);
    r.dispose();
  }, 60_000);
});

describe('a wreck loaded at the first hit (GH-2190) survives a lost graphics context, loaded or not', () => {
  /** `hall` with its wreck deferred to the first hit, as `main.ts` hands it over. */
  async function deferredWorld(): Promise<{ r: ThreeRenderer; p: Priv; s: number; sim: Sim }> {
    const { r, p, s } = world();
    await r.loadBuildingMesh('hall', 'hall.glb', null);
    r.deferBuildingWreckMeshes(['hall'], (id) => r.loadBuildingWreckMesh(id, `${id}_wreck.glb`));
    r.frame(1, 16);
    return { r, p, s, sim: (r as unknown as { sim: Sim }).sim };
  }
  const wreckGeometries = (p: Priv): readonly THREE.BufferGeometry[] =>
    (p.heldBuildingGeometry.get('hall:wreck') as { geometries: readonly THREE.BufferGeometry[] }).geometries;
  const hit = (sim: Sim, p: Priv, s: number): void => {
    sim.structures.hp[s] = sim.structures.maxHp[s] - 1;
    (p as unknown as { refreshBuildingDamage(s: number): void }).refreshBuildingDamage(s);
  };

  it('a wreck that had not loaded when the context came back loads after it, is filed, draws whole, and is put back at a second loss', async () => {
    // Red if a wreck that lands after a restore is not filed for the hold (`loadBuildingWreckMesh` without `holdBuildingTemplate`):
    // its arrays go at the first collapse, and the next restore has nothing to put back.
    const { r, p, s, sim } = await deferredWorld();
    firstUpload((p.heldBuildingGeometry.get('hall:standing') as { geometries: readonly THREE.BufferGeometry[] }).geometries);
    expect(p.heldBuildingGeometry.has('hall:wreck')).toBe(false);
    dom.fire('webglcontextlost');
    dom.fire('webglcontextrestored');
    await settled(p);
    hit(sim, p, s);
    await expect(r.wrecksReady()).resolves.toBe(true);
    const wreck = wreckGeometries(p);
    expect(wreck.length).toBeGreaterThan(0);
    const reference = wreck.map((g) => backingsOf(g).map((b) => Array.from(b.array as unknown as ArrayLike<number>)));
    // The building falls: its wreck stands up and draws with every array it needs.
    sim.structures.alive[s] = 0;
    stub.bad = 0;
    r.frame(1, 16);
    expect(stub.bad).toBe(0);
    firstUpload(wreck);
    expect(wreck.every((g) => backingsOf(g).every((b) => isReleased(b)))).toBe(true);
    dom.fire('webglcontextlost');
    dom.fire('webglcontextrestored');
    await settled(p);
    expect(wreck.map((g) => backingsOf(g).map((b) => Array.from(b.array as unknown as ArrayLike<number>)))).toEqual(reference);
    stub.bad = 0;
    r.frame(1, 16);
    expect(stub.bad).toBe(0);
    r.dispose();
  }, 60_000);

  it('an INSTANCED building killed from untouched stays standing in its set until the wreck lands, then swaps to an instanced wreck', async () => {
    // The real `hall` GLB draws as an instance (`StructureInstances`): red without the hold on this path (the instance goes at
    // the death while the parse is still waiting).
    const { r, p, s, sim } = await deferredWorld();
    const inst = (p as unknown as { structureInstances: { hasIdle(s: number): boolean; hasWreck(s: number): boolean } }).structureInstances;
    expect(inst.hasIdle(s)).toBe(true);
    let open: () => void = () => undefined;
    stub.gate = new Promise<void>((res) => (open = res));
    sim.structures.alive[s] = 0;
    for (let i = 0; i < 3; i++) {
      r.frame(1, 16);
      await new Promise((res) => setTimeout(res, 10));
    }
    expect(inst.hasIdle(s)).toBe(true);
    expect(inst.hasWreck(s)).toBe(false);
    open();
    await expect(r.wrecksReady()).resolves.toBe(true);
    stub.bad = 0;
    r.frame(1, 16);
    expect(inst.hasIdle(s)).toBe(false);
    expect(inst.hasWreck(s)).toBe(true);
    expect(stub.bad).toBe(0);
    r.dispose();
  }, 60_000);

  it('a wreck still parsing when the context comes back lands after the restore, filed whole, and draws', async () => {
    // `restoreBuildingGeometry` copies the held set at the restore; a wreck that lands after it must be filed by its own load.
    const { r, p, s, sim } = await deferredWorld();
    let open: () => void = () => undefined;
    stub.gate = new Promise<void>((res) => (open = res));
    hit(sim, p, s);
    await new Promise((res) => setTimeout(res, 10));
    dom.fire('webglcontextlost');
    dom.fire('webglcontextrestored');
    open();
    await settled(p);
    await expect(r.wrecksReady()).resolves.toBe(true);
    const wreck = wreckGeometries(p);
    expect(wreck.every((g) => backingsOf(g).every((b) => !isReleased(b)))).toBe(true);
    sim.structures.alive[s] = 0;
    stub.bad = 0;
    r.frame(1, 16);
    expect(stub.bad).toBe(0);
    r.dispose();
  }, 60_000);

  it('a wreck that had loaded (at a hit) before the context was lost is put back in place, byte for byte', async () => {
    // Red without `restoreBuildingGeometry` reaching the wreck filed by the deferred load (it returns with null arrays).
    const { r, p, s, sim } = await deferredWorld();
    hit(sim, p, s);
    await expect(r.wrecksReady()).resolves.toBe(true);
    const wreck = wreckGeometries(p);
    const reference = wreck.map((g) => backingsOf(g).map((b) => Array.from(b.array as unknown as ArrayLike<number>)));
    firstUpload(wreck);
    dom.fire('webglcontextlost');
    dom.fire('webglcontextrestored');
    await settled(p);
    expect(wreckGeometries(p)).toBe(wreck);
    expect(wreck.map((g) => backingsOf(g).map((b) => Array.from(b.array as unknown as ArrayLike<number>)))).toEqual(reference);
    sim.structures.alive[s] = 0;
    stub.bad = 0;
    r.frame(1, 16);
    expect(stub.bad).toBe(0);
    r.dispose();
  }, 60_000);
});

describe('a type whose restore was given up draws nothing, wherever its geometry is held', () => {
  it('an instanced set that grows after the give-up draws no geometry with missing arrays', async () => {
    // Red if the give-up only swaps the meshes standing today: the set that grows builds a NEW InstancedMesh on the dead geometry
    // (`StructureInstances` keeps `part.geometry` from load), and three throws in `createBuffer` every frame after.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const sim = new Sim({ seed: 1, width: W, height: W, capacity: 1 });
    const t = sim.addStructureType({ id: 'house', hp_per_tile: 300, height_px: 30, color: 'limestone.1' } as never);
    const tileOf = (k: number): number => (2 + 2 * Math.floor(k / 10)) * W + 2 + 2 * (k % 10);
    for (let k = 0; k < 10; k++) sim.addStructure(t, [tileOf(k)]);
    const r = new ThreeRenderer(sim, makeOpts());
    const p = r as unknown as Priv;
    r.snapshot();
    r.snapshot();
    await r.loadBuildingMesh('house', 'house.glb', null);
    r.frame(1, 16);
    const standing = (p.heldBuildingGeometry.get('house:standing') as { geometries: readonly THREE.BufferGeometry[] }).geometries;
    // The building sets only: the scene's terrain and decor are instanced too.
    const capacityNow = (): number => {
      let most = 0;
      p.scene.traverse((o) => {
        const m = o as THREE.InstancedMesh;
        if (m.isInstancedMesh === true && standing.includes(m.geometry)) most = Math.max(most, m.instanceMatrix.count);
      });
      return most;
    };
    const before = capacityNow();
    expect(before).toBeGreaterThan(0);
    firstUpload(standing);
    stub.fail = true;
    dom.fire('webglcontextrestored');
    for (let i = 0; i < 40; i++) await new Promise((res) => setTimeout(res, 25));
    expect(p.buildingPending.size).toBe(0);
    // More houses than the set holds: it grows, building a new InstancedMesh.
    for (let k = 10; k < 60; k++) sim.addStructure(t, [tileOf(k)]);
    r.snapshot();
    stub.bad = 0;
    r.frame(1, 16);
    expect(capacityNow()).toBeGreaterThan(before);
    expect(stub.bad).toBe(0);
    r.dispose();
  }, 60_000);
});

describe('every template a building type loads is filed for the hold', () => {
  it('the standing mesh, its LOD1 twin, its wreck and its construction site each have an entry, and the twin is released whole', async () => {
    // Red without the matching `holdBuildingTemplate` call in `loadBuildingMesh`, `loadBuildingWreckMesh` or `loadBuildingConstructionMesh`.
    const sim = new Sim({ seed: 1, width: W, height: W, capacity: 1 });
    sim.addStructureType({ id: 'house', hp_per_tile: 300, height_px: 30, color: 'limestone.1' } as never);
    sim.addStructureType({ id: 'kdf_outpost', hp_per_tile: 300, height_px: 30, color: 'limestone.1' } as never);
    const r = new ThreeRenderer(sim, makeOpts());
    const p = r as unknown as Priv;
    await r.loadBuildingMesh('house', 'house.glb', 'house_wreck.glb', undefined, 'house_lod1.glb');
    await r.loadBuildingMesh('kdf_outpost', 'kdf_outpost.glb', 'kdf_outpost_wreck.glb', 'kdf_outpost_construction.glb');
    expect([...p.heldBuildingGeometry.keys()].sort()).toEqual(
      ['house:lod1', 'house:standing', 'house:wreck', 'kdf_outpost:construction', 'kdf_outpost:standing', 'kdf_outpost:wreck']
    );
    // The twin and the wreck are never read: every array of theirs goes at the first upload, positions and index too.
    for (const key of ['house:lod1', 'house:wreck', 'kdf_outpost:construction']) {
      const gs = (p.heldBuildingGeometry.get(key) as { geometries: readonly THREE.BufferGeometry[] }).geometries;
      firstUpload(gs);
      expect(gs.every((g) => backingsOf(g).every((b) => isReleased(b))), key).toBe(true);
    }
    // The standing mesh keeps its readers' arrays.
    const standing = (p.heldBuildingGeometry.get('house:standing') as { geometries: readonly THREE.BufferGeometry[] }).geometries;
    firstUpload(standing);
    expect(standing.every((g) => (g.getAttribute('position').array as unknown) !== null)).toBe(true);
    r.dispose();
  }, 60_000);
});

describe('an instanced LOD1 twin the instanced set refused is not filed', () => {
  const load = async (refuse: boolean): Promise<boolean> => {
    const sim = new Sim({ seed: 1, width: W, height: W, capacity: 1 });
    sim.addStructureType({ id: 'wall', hp_per_tile: 300, height_px: 30, color: 'limestone.1', per_tile: true } as never);
    const r = new ThreeRenderer(sim, makeOpts());
    const p = r as unknown as Priv & { structureInstances: { setIdleLod1: (...a: unknown[]) => boolean } };
    if (refuse) {
      vi.spyOn(p.structureInstances, 'setIdleLod1').mockReturnValue(false);
      vi.spyOn(console, 'error').mockImplementation(() => {});
    }
    await r.loadBuildingMesh('wall', 'wall.glb', null, undefined, 'wall_lod1.glb');
    const filed = p.heldBuildingGeometry.has('wall:lod1');
    r.dispose();
    return filed;
  };

  it('a twin that setIdleLod1 turned down was disposed, so nothing is held for it', async () => {
    // Red if the twin is filed whenever its type is instanced: a disposed template would stay in the map and be parsed again at a restore.
    expect(await load(false)).toBe(true);
    expect(await load(true)).toBe(false);
  }, 60_000);
});

describe('the compound wall LOD1 twin draws with its own bake (GH-3043)', () => {
  it('a per-tile type with a textured twin keeps it as a template of its own, and its sets draw that material', async () => {
    const sim = new Sim({ seed: 1, width: W, height: W, capacity: 1 });
    sim.addStructureType({ id: 'wall', hp_per_tile: 300, height_px: 30, color: 'limestone.1', per_tile: true } as never);
    const r = new ThreeRenderer(sim, makeOpts());
    const p = r as unknown as Priv & {
      buildingMeshLod1Templates: Map<string, BuildingMeshTemplate>;
      structureInstances: { setIdleLod1: (id: string, t: BuildingMeshTemplate, own?: boolean) => boolean };
    };
    const paired = vi.spyOn(p.structureInstances, 'setIdleLod1');
    await r.loadBuildingMesh('wall', 'wall.glb', null, undefined, 'wall_lod1.glb');
    // Red if the per-tile path borrows the full wall's material: the twin's UVs map into its own atlas.
    const twin = p.buildingMeshLod1Templates.get('wall');
    expect(twin).toBeDefined();
    expect(paired).toHaveBeenCalledWith('wall', twin, true);
    // Red if it is loaded as untextured: the real loader throws on a textured GLB it was not told about.
    expect(stub.made.find((m) => m.url === 'wall_lod1.glb')?.allowTextured).toBe(true);
    r.dispose();
  }, 60_000);
});

describe('the standing reader is the module the renderer calls', () => {
  it('ThreeRenderer.surfaceAlong returns what units/building-geometry-read returns', async () => {
    const { r, p, s } = world();
    await r.loadBuildingMesh('hall', 'hall.glb', null);
    r.frame(1, 16);
    const clone = p.promoteToClone(s) as THREE.Object3D;
    const box = new THREE.Box3().setFromObject(clone);
    const c = box.getCenter(new THREE.Vector3());
    const o = new THREE.Vector3(c.x, box.max.y + 2, c.z);
    const d = new THREE.Vector3(0, -1, 0);
    expect(p.surfaceAlong(clone, o, d, 50)).toEqual(surfaceAlong(clone, o, d, 50));
    r.dispose();
  }, 60_000);
});
