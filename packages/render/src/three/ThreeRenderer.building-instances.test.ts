/**
 * GH-2030: the clone-drawn buildings (house, shed, concrete, pump house ...) draw INSTANCED, as the compound wall has since
 * GH-974, and a building that needs a per-object material hook (the roof cutaway, a hole in its wall) is PROMOTED to a
 * clone for as long as it needs one.
 *
 * The oracle is the clone path itself: `debugPerTileInstancing(false)` makes the SAME renderer stand the same houses up as
 * `template.root.clone(true)` again, so a claim is "the instance is where, and as, the clone was", never a number typed in.
 * The cutaway and hole claims run the same scenario instanced and as a clone and compare what each wrote.
 *
 * The fixture is `ThreeRenderer.cutaway.test.ts`'s (no `fetch`, no GLB, a hand-built multi-mesh template over one shared
 * material), plus the instanced registration `loadBuildingMesh` makes: the idle and wreck templates, and the LOD1 twin with
 * a material of its OWN (the house's 512 px bake).
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { MESH_SCALE } from './units/mesh-anim';
import type { BuildingMeshTemplate } from './units/mesh-building';
import { STRUCTURE_CHUNK_TILES_BUILDING } from './units/structure-instances';
import { scarMixForBand } from './units/building-damage';
import { MUNITIONS } from './munitions';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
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

const RIFLES: UnitTypeJson = {
  id: 'inst_rifles',
  role: 'infantry',
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
};

const W = 16;
const MESH_NAMES = ['wall', 'roof', 'door'];

/** A three-mesh template over ONE shared material (the shape of a textured house), its root turned a little so a facing
 *  that only reads `rotation.y` would be wrong. */
function houseTemplate(rotated = false, material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }), heightM = 6): BuildingMeshTemplate {
  const root = new THREE.Group();
  root.scale.setScalar(MESH_SCALE);
  if (rotated) root.rotation.set(0.05, 0.4, -0.03);
  const geos: THREE.BufferGeometry[] = [];
  for (const name of MESH_NAMES) {
    const geo = new THREE.BoxGeometry(6, heightM, 6).translate(0, heightM / 2, 0);
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    root.add(mesh);
    geos.push(geo);
  }
  return { root, materials: [material], geometries: geos };
}

interface Private {
  buildingMeshIdleTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshWreckTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshConstructionTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshLod1Templates: Map<string, BuildingMeshTemplate>;
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  buildingMeshWreckEntities: Map<number, THREE.Object3D>;
  buildingMeshLod1Entities: Map<number, THREE.Object3D>;
  buildingMeshBounds: Map<string, THREE.Vector3>;
  buildingDamageBand: Map<number, number>;
  buildingHoles: Map<number, unknown>;
  buildingCuts: Map<number, unknown>;
  cloneForced: Set<number>;
  camera: { zoom: number };
  fog: Uint8Array;
  structureInstances: {
    meshes(): THREE.InstancedMesh[];
    hasIdle(s: number): boolean;
    hasWreck(s: number): boolean;
    stateOf(s: number): number | undefined;
    idleIds(typeId: string): ReadonlySet<number>;
    idleSetKeys(typeId: string): string[];
    setIdleTemplate(id: string, t: BuildingMeshTemplate, chunkTiles?: number): void;
    setWreckTemplate(id: string, t: BuildingMeshTemplate, chunkTiles?: number): void;
    setIdleLod1(id: string, t: BuildingMeshTemplate, ownMaterial?: boolean): boolean;
  };
  updateBuildingMeshes(): void;
  updateCutaway(alpha: number, dtMs: number): void;
  stepBuildingMeshSettle(dt: number): void;
  refreshBuildingDamage(s: number): void;
  promoteToClone(s: number): THREE.Object3D | undefined;
  demoteToInstance(s: number): boolean;
  holeRoot(s: number): THREE.Object3D | null;
  standingPositionOf(s: number): THREE.Vector3 | undefined;
  cutClassHole(s: number, m: unknown, tick: number, at: unknown): void;
  cutUniforms: { uRlCutN: { value: number }; uRlCutV: { value: Float32Array } } | null;
}

interface Options {
  /** Register the house for instancing (`loadBuildingMesh` does): false is the clone path, the oracle. */
  instanced?: boolean;
  rotatedRoot?: boolean;
  /** A second house, far from the first, on tiles (11..12, 11..12). */
  second?: boolean;
  /** A second house one tile east of the first, on tiles (8..9, 5..6): inside the reach of a cut over the first. */
  neighbour?: boolean;
  units?: readonly [number, number][];
  garrison?: { side: number; count: number } | null;
  /** A per-tile fence on tile (2, 2), registered for instancing, to show a building-only switch leaves walls alone. */
  fence?: boolean;
  /** A type id other than `house`: an explicit-list miss draws as clones whatever is registered. */
  typeId?: string;
  size?: number;
}

function arm(o: Options = {}) {
  const size = o.size ?? W;
  const sim = new Sim({ seed: 1, width: size, height: size, capacity: 32 });
  const rifles = sim.addUnitType(RIFLES);
  const typeId = o.typeId ?? 'house';
  const type = sim.addStructureType({ id: typeId, hp_per_tile: 200, height_px: 22, color: 'limestone.3', garrison_slots: 4 });
  const s = sim.addStructure(type, [5 * size + 5, 5 * size + 6, 6 * size + 5, 6 * size + 6]);
  const s2 = o.second
    ? sim.addStructure(type, [11 * size + 11, 11 * size + 12, 12 * size + 11, 12 * size + 12])
    : o.neighbour
      ? sim.addStructure(type, [5 * size + 8, 5 * size + 9, 6 * size + 8, 6 * size + 9])
      : -1;
  const fenceType = o.fence ? sim.addStructureType({ id: 'fence', hp_per_tile: 80, height_px: 6, color: 'dust.3', per_tile: true }) : -1;
  const fence = o.fence ? sim.addStructure(fenceType, [2 * size + 2]) : -1;
  const units = (o.units ?? []).map(([x, y]) => sim.spawn(rifles, 0, fx.from(x), fx.from(y)));
  const garrisoned: number[] = [];
  const g = o.garrison ?? null;
  for (let k = 0; g !== null && k < g.count; k++) {
    const u = sim.spawn(rifles, g.side, fx.from(6), fx.from(6));
    sim.state.garrisonedIn[u] = s;
    garrisoned.push(u);
  }
  if (g !== null) sim.structures.occupants[s] = g.count;
  const renderer = new ThreeRenderer(sim, makeOpts());
  const priv = renderer as unknown as Private;
  renderer.snapshot();
  renderer.snapshot();
  const idle = houseTemplate(o.rotatedRoot);
  const wreck = houseTemplate(o.rotatedRoot, new THREE.MeshStandardMaterial({ color: 0x555555 }), 1.5);
  // The twin ships its OWN material, as the house's own bake does: a texture UV0 reads into THAT bake.
  const twinMaterial = new THREE.MeshStandardMaterial({ color: 0x00ff00, roughness: 0.9 });
  const twin = houseTemplate(o.rotatedRoot, twinMaterial);
  priv.buildingMeshIdleTemplates.set(typeId, idle);
  priv.buildingMeshWreckTemplates.set(typeId, wreck);
  priv.buildingMeshLod1Templates.set(typeId, twin);
  priv.buildingMeshBounds.set(typeId, new THREE.Box3().setFromObject(idle.root).getSize(new THREE.Vector3()));
  if (o.instanced !== false) {
    priv.structureInstances.setIdleTemplate(typeId, idle, STRUCTURE_CHUNK_TILES_BUILDING);
    expect(priv.structureInstances.setIdleLod1(typeId, twin, true)).toBe(true);
    priv.structureInstances.setWreckTemplate(typeId, wreck, STRUCTURE_CHUNK_TILES_BUILDING);
  }
  if (o.fence) {
    const fenceTpl = houseTemplate();
    priv.buildingMeshIdleTemplates.set('fence', fenceTpl);
    priv.structureInstances.setIdleTemplate('fence', fenceTpl);
  }
  priv.updateBuildingMeshes();
  const frames = (n: number, dtMs = 10): void => {
    for (let i = 0; i < n; i++) priv.updateCutaway(1, dtMs);
  };
  return { sim, s, s2, fence, priv, renderer, units, garrisoned, frames, idle, wreck, twin, twinMaterial, typeId, rifles };
}

function matrixOf(mesh: THREE.InstancedMesh, i: number): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(i, m);
  return m;
}

function close(a: THREE.Matrix4, b: THREE.Matrix4): void {
  for (let i = 0; i < 16; i++) expect(a.elements[i]).toBeCloseTo(b.elements[i], 5);
}

/** The instanced meshes drawing `geo` (a template mesh's geometry) with `material`, as their matrices. */
function instancesOf(priv: Private, geo: THREE.BufferGeometry): THREE.Matrix4[] {
  const out: THREE.Matrix4[] = [];
  for (const mesh of priv.structureInstances.meshes()) {
    if (mesh.geometry !== geo) continue;
    for (let i = 0; i < mesh.count; i++) out.push(matrixOf(mesh, i));
  }
  return out;
}

const cloneMeshMaterials = (root: THREE.Object3D): THREE.Material[] => {
  const out: THREE.Material[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push((o as THREE.Mesh).material as THREE.Material);
  });
  return out;
};

describe('GH-2030: a clone-drawn building draws instanced', () => {
  it('stands a house up as instances of its template meshes, one set a mesh in a 32-tile chunk, and not also as a clone', () => {
    const { priv, s } = arm();
    expect(priv.structureInstances.hasIdle(s)).toBe(true);
    expect(priv.buildingMeshIdleEntities.has(s)).toBe(false);
    expect(priv.buildingMeshLod1Entities.has(s)).toBe(false);
    // Three template meshes: three full sets and three twin sets, in the one chunk this 16-tile map has.
    expect(priv.structureInstances.meshes()).toHaveLength(6);
    expect(priv.structureInstances.idleSetKeys('house')).toEqual(['0|0|0']);
  });

  it('places the instance exactly where the clone path stood the same house: position, fit, and a root the GLB turned', () => {
    const inst = arm({ rotatedRoot: true, second: true });
    const clone = arm({ rotatedRoot: true, second: true, instanced: false });
    for (const [a, b] of [[inst.s, clone.s], [inst.s2, clone.s2]] as const) {
      const root = clone.priv.buildingMeshIdleEntities.get(b)!;
      root.updateMatrixWorld(true);
      for (const name of MESH_NAMES) {
        const want = root.getObjectByName(name)!.matrixWorld;
        const geo = (inst.idle.root.getObjectByName(name) as THREE.Mesh).geometry;
        const got = instancesOf(inst.priv, geo).find((m) => [12, 13, 14].every((e) => Math.abs(m.elements[e] - want.elements[e]) < 1e-6));
        expect(got, `an instance of ${name} at house ${a}'s position`).toBeDefined();
        close(got!, want);
      }
    }
  });

  it("draws the twin with the twin's OWN material, never the full mesh's, and only below the zoom band", () => {
    const { priv, twinMaterial, idle } = arm();
    const fullMaterial = (idle.root.getObjectByName('wall') as THREE.Mesh).material;
    const sets = priv.structureInstances.meshes();
    const twinSets = sets.filter((m) => m.material === twinMaterial);
    expect(twinSets, 'one twin set a template mesh').toHaveLength(3);
    expect(sets.filter((m) => m.material === fullMaterial)).toHaveLength(3);
    const visible = (): { full: number; twin: number } => {
      priv.updateBuildingMeshes();
      return {
        full: sets.filter((m) => m.material === fullMaterial && m.visible).length,
        twin: sets.filter((m) => m.material === twinMaterial && m.visible).length,
      };
    };
    priv.camera.zoom = 1.5;
    expect(visible()).toEqual({ full: 0, twin: 3 });
    priv.camera.zoom = 2.5;
    expect(visible()).toEqual({ full: 3, twin: 0 });
  });

  it('a scarred house moves to its band set in the scar material and keeps full art below the zoom band', () => {
    const { sim, s, priv, idle } = arm();
    priv.camera.zoom = 1.5;
    priv.updateBuildingMeshes();
    sim.structures.hp[s] = Math.floor(sim.structures.maxHp[s] * 0.2);
    priv.refreshBuildingDamage(s);
    const band = priv.buildingDamageBand.get(s)!;
    expect(scarMixForBand(band)).toBeGreaterThan(0);
    expect(priv.structureInstances.stateOf(s)).toBe(band);
    priv.updateBuildingMeshes();
    const wall = (idle.root.getObjectByName('wall') as THREE.Mesh);
    const drawn = priv.structureInstances.meshes().filter((m) => m.geometry === wall.geometry && m.visible);
    expect(drawn, 'the scarred house is drawn by one full set, in a material that is not the template\'s').toHaveLength(1);
    expect(drawn[0].material).not.toBe(wall.material);
    expect(drawn[0].count).toBe(1);
  });

  it('a house destroyed leaves the standing set and is drawn once in the wreck set, settling in on its own height', () => {
    const { sim, s, priv, wreck } = arm();
    sim.structures.alive[s] = 0;
    priv.updateBuildingMeshes();
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
    expect(priv.structureInstances.hasWreck(s)).toBe(true);
    const geo = (wreck.root.getObjectByName('wall') as THREE.Mesh).geometry;
    const squashed = instancesOf(priv, geo);
    expect(squashed).toHaveLength(1);
    priv.stepBuildingMeshSettle(5);
    const settled = instancesOf(priv, geo)[0];
    expect(settled.elements[5], 'the Y scale grew while the footprint stayed').toBeGreaterThan(squashed[0].elements[5]);
    expect(settled.elements[0]).toBeCloseTo(squashed[0].elements[0], 6);
    expect(priv.buildingMeshWreckEntities.has(s)).toBe(false);
  });

  it('the A/B switch stands the houses up as clones and back on takes them down again, nothing drawn twice', () => {
    const { renderer, priv, s, s2 } = arm({ second: true });
    renderer.debugPerTileInstancing(false);
    priv.updateBuildingMeshes();
    for (const x of [s, s2]) {
      expect(priv.buildingMeshIdleEntities.has(x)).toBe(true);
      expect(priv.structureInstances.hasIdle(x)).toBe(false);
    }
    renderer.debugPerTileInstancing(true);
    priv.updateBuildingMeshes();
    for (const x of [s, s2]) {
      expect(priv.buildingMeshIdleEntities.has(x), `clone ${x} survived the switch back`).toBe(false);
      expect(priv.buildingMeshLod1Entities.has(x), `the twin of clone ${x} survived the switch back`).toBe(false);
      expect(priv.structureInstances.hasIdle(x)).toBe(true);
    }
  });

  it('the building switch draws houses as clones and leaves a wall run instanced, and back on restores both', () => {
    const { renderer, priv, s, fence } = arm({ fence: true });
    expect(priv.structureInstances.hasIdle(s)).toBe(true);
    expect(priv.structureInstances.hasIdle(fence)).toBe(true);
    renderer.debugBuildingInstancing(false);
    priv.updateBuildingMeshes();
    expect(priv.buildingMeshIdleEntities.has(s), 'the house is a clone, as on dev').toBe(true);
    expect(priv.buildingMeshLod1Entities.has(s)).toBe(true);
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
    expect(priv.structureInstances.hasIdle(fence), 'the wall stays instanced').toBe(true);
    expect(priv.buildingMeshIdleEntities.has(fence)).toBe(false);
    renderer.debugBuildingInstancing(true);
    priv.updateBuildingMeshes();
    expect(priv.buildingMeshIdleEntities.has(s)).toBe(false);
    expect(priv.buildingMeshLod1Entities.has(s)).toBe(false);
    expect(priv.structureInstances.hasIdle(s)).toBe(true);
    expect(priv.structureInstances.hasIdle(fence)).toBe(true);
  });

  it('a type outside the explicit list is a clone however its template is registered', () => {
    const { priv, s } = arm({ typeId: 'bunker' });
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
    expect(priv.buildingMeshIdleEntities.has(s)).toBe(true);
  });

  it('a type with a construction mesh stays a clone (a clip plane is per material, not per instance)', () => {
    const { priv, s } = arm({ instanced: false });
    priv.structureInstances.setIdleTemplate('house', priv.buildingMeshIdleTemplates.get('house')!, STRUCTURE_CHUNK_TILES_BUILDING);
    priv.buildingMeshConstructionTemplates.set('house', houseTemplate());
    // Complete (`progress` is ONE for a placed structure), so the standing path decides: it must still be a clone.
    priv.updateBuildingMeshes();
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
    expect(priv.buildingMeshIdleEntities.has(s)).toBe(true);
  });

  it('a banner reads the same position from an instance as from its clone', () => {
    const inst = arm();
    const clone = arm({ instanced: false });
    const a = inst.priv.standingPositionOf(inst.s)!.clone();
    const b = clone.priv.standingPositionOf(clone.s)!;
    expect([a.x, a.y, a.z]).toEqual([b.x, b.y, b.z]);
  });
});

describe('GH-2030: promote to a clone, and back', () => {
  it('promotes an instance to a clone (the instance gone, the band re-applied) and demotes it once nothing needs it', () => {
    const { sim, s, priv } = arm();
    sim.structures.hp[s] = Math.floor(sim.structures.maxHp[s] * 0.2);
    priv.refreshBuildingDamage(s);
    const band = priv.buildingDamageBand.get(s)!;
    const root = priv.promoteToClone(s)!;
    expect(root).toBeDefined();
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
    expect(priv.buildingMeshIdleEntities.get(s)).toBe(root);
    expect(priv.cloneForced.has(s)).toBe(true);
    expect(priv.buildingMeshLod1Entities.has(s), 'the clone has its twin, as every clone does').toBe(true);
    expect(priv.buildingDamageBand.get(s), 'the clone is scarred to the same band').toBe(band);
    const scarred = cloneMeshMaterials(root);
    expect(scarred.every((m) => m !== priv.buildingMeshIdleTemplates.get('house')!.materials[0])).toBe(true);
    // A second promote is the same clone, not another.
    expect(priv.promoteToClone(s)).toBe(root);
    expect(priv.demoteToInstance(s)).toBe(true);
    expect(priv.buildingMeshIdleEntities.has(s)).toBe(false);
    expect(priv.buildingMeshLod1Entities.has(s)).toBe(false);
    expect(priv.cloneForced.has(s)).toBe(false);
    expect(priv.structureInstances.hasIdle(s)).toBe(true);
    expect(priv.structureInstances.stateOf(s), 'back in the scar set of its band').toBe(band);
  });

  it('never demotes a holed building or a cut one', () => {
    const { s, priv } = arm();
    priv.promoteToClone(s);
    priv.buildingHoles.set(s, {});
    expect(priv.demoteToInstance(s)).toBe(false);
    priv.buildingHoles.delete(s);
    priv.buildingCuts.set(s, {});
    expect(priv.demoteToInstance(s)).toBe(false);
    priv.buildingCuts.delete(s);
    expect(priv.demoteToInstance(s)).toBe(true);
  });

  it('a hole is cut on a clone: the instance is promoted, the hole recorded, and the building stays a clone', () => {
    const { renderer, s, priv } = arm();
    expect(priv.structureInstances.hasIdle(s)).toBe(true);
    priv.cutClassHole(s, { cls: MUNITIONS.weapons.hellfire, splash: 0.8 }, 5, { x: 7.1, y: 1.2, z: 6, nx: 1, nz: 0 });
    expect(priv.buildingHoles.has(s)).toBe(true);
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
    const holed = priv.buildingMeshIdleEntities.get(s)!;
    expect(holed).toBeDefined();
    // Frames of an idle cutaway demote what nothing needs, and a hole is something that needs a clone for good.
    for (let i = 0; i < 5; i++) priv.updateCutaway(1, 10);
    renderer.debugPerTileInstancing(true);
    priv.updateBuildingMeshes();
    expect(priv.buildingMeshIdleEntities.get(s), 'the SAME holed clone survives the switch back on, not a fresh one').toBe(holed);
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
  });

  it('a forced clone that is destroyed forgets its promotion and leaves a wreck', () => {
    const { sim, s, priv } = arm();
    priv.promoteToClone(s);
    sim.structures.alive[s] = 0;
    priv.updateBuildingMeshes();
    expect(priv.buildingMeshIdleEntities.has(s)).toBe(false);
    expect(priv.cloneForced.has(s)).toBe(false);
    expect(priv.structureInstances.hasWreck(s)).toBe(true);
  });
});

describe('GH-2030: the roof cutaway on an instanced house', () => {
  const isCut = (m: THREE.Material): boolean => (m.userData as { rlCut?: boolean }).rlCut === true;

  it('with nothing selected the house stays an instance and nothing is minted', () => {
    const { priv, renderer, s, frames } = arm({ units: [[8, 6]] });
    frames(200);
    expect(renderer.cutawayCount()).toBe(0);
    expect(priv.cutUniforms).toBeNull();
    expect(priv.structureInstances.hasIdle(s)).toBe(true);
    expect(priv.cloneForced.size).toBe(0);
  });

  it('a selected unit beside it promotes it and cuts it exactly as the clone path cuts the same house', () => {
    const inst = arm({ units: [[8, 6]] });
    const clone = arm({ units: [[8, 6]], instanced: false });
    for (const w of [inst, clone]) {
      w.renderer.selection = [w.units[0]];
      w.frames(40);
    }
    expect(inst.priv.structureInstances.hasIdle(inst.s)).toBe(false);
    const root = inst.priv.buildingMeshIdleEntities.get(inst.s)!;
    expect(inst.renderer.cutawayCount()).toBe(1);
    const mats = cloneMeshMaterials(root);
    expect(mats.length).toBeGreaterThan(0);
    for (const m of mats) expect(isCut(m)).toBe(true);
    // The volume written (centre, reach, band, the cut's height and the roof) is the clone path's, value for value.
    expect(Array.from(inst.priv.cutUniforms!.uRlCutV.value.slice(0, 8))).toEqual(Array.from(clone.priv.cutUniforms!.uRlCutV.value.slice(0, 8)));
    expect(inst.priv.cutUniforms!.uRlCutN.value).toBe(clone.priv.cutUniforms!.uRlCutN.value);
  });

  it('released, it is an instance again: the clone and its cut gone, the template material back', () => {
    const { priv, renderer, s, units, frames, idle } = arm({ units: [[8, 6]] });
    // Full art (zoom over the twin's band): the sets the template's own material draws.
    priv.camera.zoom = 2.5;
    priv.updateBuildingMeshes();
    renderer.selection = [units[0]];
    frames(30);
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
    renderer.selection = [];
    frames(102);
    expect(renderer.cutawayCount(), 'still held in the hold').toBe(1);
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
    frames(60);
    expect(renderer.cutawayCount()).toBe(0);
    expect(priv.buildingMeshIdleEntities.has(s)).toBe(false);
    expect(priv.cloneForced.size).toBe(0);
    expect(priv.structureInstances.hasIdle(s)).toBe(true);
    const wall = idle.root.getObjectByName('wall') as THREE.Mesh;
    const drawn = priv.structureInstances.meshes().filter((m) => m.geometry === wall.geometry && m.visible);
    expect(drawn.map((m) => m.material)).toEqual([wall.material]);
  });

  it('a cut volume that reaches a neighbour the unit never came near promotes it too, and releases it with the cut', () => {
    const { priv, renderer, s, s2, garrisoned, sim, frames } = arm({ neighbour: true, garrison: { side: 0, count: 2 } });
    priv.fog.fill(0);
    frames(40);
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
    expect(priv.structureInstances.hasIdle(s2), 'the garrison volume (reach 1.66 t + band) passes over the next house').toBe(false);
    expect(renderer.cutawayCount()).toBe(2);
    for (const g of garrisoned) sim.state.garrisonedIn[g] = -1;
    sim.structures.occupants[s] = 0;
    sim.tick();
    frames(160);
    expect(renderer.cutawayCount()).toBe(0);
    expect(priv.structureInstances.hasIdle(s)).toBe(true);
    expect(priv.structureInstances.hasIdle(s2)).toBe(true);
  });

  it('a unit far from the house does not promote it', () => {
    const { priv, renderer, s, units, frames } = arm({ units: [[14, 14]] });
    renderer.selection = [units[0]];
    frames(50);
    expect(priv.structureInstances.hasIdle(s)).toBe(true);
    expect(renderer.cutawayCount()).toBe(0);
  });

  it("the viewer's own garrison promotes its house for as long as it is held, and the house drops back when it steps out", () => {
    const { sim, s, priv, renderer, garrisoned, frames } = arm({ garrison: { side: 0, count: 2 } });
    priv.fog.fill(0);
    frames(30);
    expect(priv.structureInstances.hasIdle(s)).toBe(false);
    expect(renderer.cutawayCount()).toBe(1);
    for (const g of garrisoned) sim.state.garrisonedIn[g] = -1;
    sim.structures.occupants[s] = 0;
    sim.tick();
    frames(160);
    expect(renderer.cutawayCount()).toBe(0);
    expect(priv.structureInstances.hasIdle(s)).toBe(true);
    expect(priv.buildingMeshIdleEntities.has(s)).toBe(false);
  });
});
