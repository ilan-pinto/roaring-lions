/**
 * GH-1225 slice 2 (L6): where a garrisoned unit is DRAWN, through the real `updateMeshUnits` and a shipped GLB (the
 * `kneel-rise` fixture). Uncut, its root stands exactly at the interpolated sim position, so the no-garrison and the
 * fogged-garrison draw is unchanged; cut, at its station from `placeGarrisonStations`.
 * Falsify: read the station in `updateMeshUnits` whatever `garrisonStationAt` holds (e.g. always the footprint corner) and the
 * uncut row goes red; drop the station read and the cut row goes red.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { parseGlbHeadless } from './units/headless-gltf';
import { MESH_SCALE } from './units/mesh-anim';
import type { BuildingMeshTemplate } from './units/mesh-building';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './units/textured-infantry';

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

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
};
const OPTS: RendererOptions = {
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

interface Private {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  buildingMeshIdleTemplates: Map<string, BuildingMeshTemplate>;
  garrisonStationAt: Map<number, [number, number]>;
  cutVolumes: { yCut: number; yTop: number }[];
  garrisonFloors: Map<number, THREE.Mesh>;
  buildingCuts: Map<number, unknown>;
  overlayBatch: { ellipseRing(center: readonly [number, number, number], ...rest: unknown[]): void };
  updateOverlays(alpha: number): void;
  garrisonStationLift: Map<number, number>;
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  topFloorOf(s: number, root: THREE.Object3D): { floor: number; kept: number; modelled: boolean };
  garrisonFloorGroup: THREE.Group;
  garrisonFloorsWanted: Set<number>;
  syncGarrisonFloors(want: ReadonlySet<number>): void;
  fog: Uint8Array;
  updateBuildingMeshes(): void;
  updateCutaway(alpha: number, dtMs: number): void;
  updateMeshUnits(alpha: number, dtMs: number): void;
}

const W = 16;
const TEAM = 'demo_squad';

async function setUp(side: number, floors = 1, typeId = 'house', interiorSlab = false, open = false) {
  const sim = new Sim({ seed: 1, width: W, height: W, capacity: 8 });
  const type: UnitTypeJson = {
    id: TEAM,
    role: 'infantry',
    hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
    mobility: { speed_tiles_s: 0.9 },
    sensors: { optics: 1, sight_tiles: 9, signature: 0.6 },
  };
  const house = sim.addStructureType({ id: typeId, hp_per_tile: 200, height_px: 22, color: 'limestone.3', garrison_slots: 4, floors });
  const s = sim.addStructure(house, [5 * W + 5, 5 * W + 6, 6 * W + 5, 6 * W + 6]);
  const id = sim.spawn(sim.addUnitType(type), side, fx.from(6), fx.from(6));
  sim.state.garrisonedIn[id] = s;
  sim.structures.occupants[s] = 1;
  const renderer = new ThreeRenderer(sim, typeId === 'hall' ? { ...OPTS, garrisonFloorShares: { hall: 0.25 } } : OPTS);
  const priv = renderer as unknown as Private;
  const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${TEAM}.glb`));
  priv.meshUnitTemplates.set(TEAM, [buildMeshUnitTemplate(gltf, 'kdf', `${TEAM}.glb`, TEXTURED_INFANTRY_TYPES.has(TEAM))]);
  const root = new THREE.Group();
  root.scale.setScalar(MESH_SCALE);
  const base = new THREE.MeshStandardMaterial();
  // GH-1868: `open` is the camp: four walls and not one horizontal face.
  if (open) {
    for (const [ry, x, z] of [[0, 0, -3], [0, 0, 3], [Math.PI / 2, -3, 0], [Math.PI / 2, 3, 0]]) root.add(new THREE.Mesh(new THREE.PlaneGeometry(6, 6).rotateY(ry).translate(x, 3, z), base));
  } else root.add(new THREE.Mesh(new THREE.BoxGeometry(6, 6, 6).translate(0, 3, 0), base));
  // GH-1869: a mesh that MODELS its upper floor (the house and the relay do): a horizontal interior slab across the whole
  // footprint, half-way up, under the roof deck. `topFloorLevel` reads it as the top floor of a two-storey building.
  if (interiorSlab) root.add(new THREE.Mesh(new THREE.PlaneGeometry(6, 6).rotateX(-Math.PI / 2).translate(0, 3, 0), base));
  priv.buildingMeshIdleTemplates.set(typeId, { root, materials: [base], geometries: [] });
  renderer.snapshot();
  renderer.snapshot();
  priv.updateBuildingMeshes();
  priv.fog.fill(0);
  const frames = (n: number): THREE.Vector3 => {
    for (let k = 0; k < n; k++) {
      priv.updateMeshUnits(1, 10);
      priv.updateCutaway(1, 10);
    }
    priv.updateMeshUnits(1, 10);
    return priv.meshUnitEntities.get(id)!.root.position;
  };
  return { renderer, priv, id, frames, sim };
}

describe('roof cutaway slice 2: where a garrisoned figure is drawn', () => {
  it('uncut (a fogged enemy garrison): the root stands exactly at the sim position', async () => {
    const { renderer, frames } = await setUp(1);
    const p = frames(30);
    expect(renderer.cutawayCount()).toBe(0);
    expect([p.x, p.z]).toEqual([6, 6]);
  }, 60_000);

  it('fog reads the SIM position, not the station: a cut enemy garrison whose tile is fogged stays hidden, though its station is in sight', async () => {
    const { renderer, priv, id, frames } = await setUp(1);
    priv.fog[5 * W + 5] = 2; // one footprint tile in sight (the house is shown and cut); the garrison's own tile (6, 6) stays fogged
    frames(30);
    expect(renderer.cutawayCount(), 'the building is cut: its garrison is known').toBe(1);
    const station = priv.garrisonStationAt.get(id)!;
    expect(Math.floor(station[0]) + Math.floor(station[1]) * W, 'the station stands on the visible tile').toBe(5 * W + 5);
    expect(priv.meshUnitEntities.get(id)!.root.visible).toBe(false);
  }, 60_000);

  it('cut (the viewer\'s own garrison): the root stands at its station, inside the footprint and off the centre', async () => {
    const { renderer, priv, id, frames } = await setUp(0);
    const p = frames(30);
    expect(renderer.cutawayCount()).toBe(1);
    const station = priv.garrisonStationAt.get(id)!;
    expect([p.x, p.z]).toEqual(station);
    expect([p.x, p.z]).not.toEqual([6, 6]);
  }, 60_000);

  // The garrison roof cut: the cut and the figures stand on the TOP floor, where the sim fires from (`eyeLift` = floors - 1).
  // The fixture's house is a plain 6-tile box (no interior slab), so the top floor is (floors - 1) / floors of its roof deck.
  // Falsify: make `topFloorOf` return floor 0 for every building and the 2- and 3-floor rows go red.
  const rows = async (floors: number) => {
    const { renderer, priv, frames, sim } = await setUp(0, floors);
    const p = frames(30);
    expect(renderer.cutawayCount()).toBe(1);
    const volumes = priv.cutVolumes;
    expect(volumes.length).toBe(1);
    const ground = 0;
    return { figureY: p.y - ground, yCut: volumes[0].yCut, yTop: volumes[0].yTop, sim };
  };
  it('floors 1: the figure on the ground, the cut at the rim as before', async () => {
    const r = await rows(1);
    expect(r.figureY).toBeCloseTo(0, 5);
    expect(r.yCut).toBeLessThan(1.2);
  }, 60_000);
  it('floors 2 and 3: the figure stands (floors - 1) / floors up the building, and the cut sits above that floor and under the roof', async () => {
    const one = await rows(1);
    const two = await rows(2);
    const three = await rows(3);
    expect(two.figureY).toBeGreaterThan(0.5);
    expect(three.figureY).toBeGreaterThan(two.figureY);
    expect(three.figureY / two.figureY).toBeCloseTo((2 / 3) / (1 / 2), 1);
    for (const r of [two, three]) {
      expect(r.yCut).toBeGreaterThan(r.figureY);
      expect(r.yCut).toBeLessThan(r.yTop);
    }
    expect(three.yCut).toBeGreaterThanOrEqual(two.yCut); // the fixture's roof is only 2 t up, so both press against it
    expect(two.yCut).toBeGreaterThan(one.yCut);
  }, 120_000);

  // GH-1704: a structure's `garrison_floor_share` reaches the fallback. Falsify: stop passing the share to `topFloorLevel` in
  // `topFloorOf` and this row goes red (the figure stays at half the deck).
  it('an authored garrison_floor_share (the hall\'s 0.25, handed in as the app does) moves the fallback floor, and the figure with it', async () => {
    const even = await rows(2);
    const { priv, frames } = await setUp(0, 2, 'hall');
    const p = frames(30);
    expect(priv.cutVolumes.length).toBe(1);
    expect(even.figureY).toBeCloseTo(1.0, 1); // the fixture's deck is 2 t up: (floors - 1) / floors of it
    expect(p.y).toBeCloseTo(0.5, 1); // 0.25 of it
  }, 120_000);

  // GH-1704 (the 21 Nov review's gaps). Falsify: delete `this.garrisonStationLift.clear()` from `placeGarrisonStations` and the first row goes red;
  // invert the `known.root === root` memo check in `topFloorOf` and the second goes red.
  it('the station lift empties with the stations: cut, then uncut, no frame holds a lift without a station', async () => {
    const { priv, id, frames, sim } = await setUp(0, 2);
    frames(30);
    expect(priv.garrisonStationLift.get(id), 'cut: lifted').toBeGreaterThan(0);
    sim.state.garrisonedIn[id] = -1; // the garrison leaves: the cut closes
    for (let k = 0; k < 90; k++) {
      priv.updateMeshUnits(1, 10);
      priv.updateCutaway(1, 10);
      if (priv.garrisonStationAt.size === 0) expect(priv.garrisonStationLift.size, `frame ${k}`).toBe(0);
    }
    expect(priv.garrisonStationAt.size).toBe(0);
    expect(priv.garrisonStationLift.size).toBe(0);
  }, 120_000);

  it('the top-floor memo is per CLONE: a re-cloned root is measured again, not read back from the old one', async () => {
    const { priv } = await setUp(0, 2);
    const root = priv.buildingMeshIdleEntities.get(0)!;
    const first = priv.topFloorOf(0, root);
    expect(priv.topFloorOf(0, root), 'the same clone: the memo').toBe(first);
    const taller = root.clone(true); // a re-cloned building: same place (same parent), a new root object
    root.parent?.add(taller);
    taller.scale.y *= 2; // twice as tall: its deck, and so its fallback floor, stands twice as high
    taller.updateMatrix(); // building roots are static: their matrix is composed by hand
    taller.updateMatrixWorld(true);
    expect(priv.topFloorOf(0, taller).floor).toBeCloseTo(first.floor * 2, 1);
  }, 60_000);

  // The garrison floor cap: a slab at the station height under the troops where the mesh models no floor there.
  // Falsify: never add to `capped` in `placeGarrisonStations` (or force `modelled` true) and the 2- and 3-floor rows go red.
  const floorTop = (m: THREE.Mesh): number => m.position.y + m.scale.y / 2;
  it('floors 2 and 3: a floor cap stands at the figure\'s feet; floors 1 has none', async () => {
    for (const floors of [2, 3]) {
      const { priv, id, frames } = await setUp(0, floors);
      const p = frames(30);
      expect(priv.garrisonFloors.size, `floors ${floors}`).toBe(1);
      const cap = [...priv.garrisonFloors.values()][0];
      expect(floorTop(cap)).toBeCloseTo(p.y, 5);
      // Out of the shadow pass and the AO pre-pass, and drawn in the group the minimap photograph hides.
      expect(cap.castShadow).toBe(false);
      expect(cap.userData.rlAoExempt).toBe(true);
      expect(cap.parent).toBe(priv.garrisonFloorGroup);
      expect(priv.meshUnitEntities.get(id)!.root.position.y).toBeGreaterThan(0.5);
      // the cap covers the whole station grid: footprint [5, 7] x [5, 7], so it spans more than the stations' inset box
      expect(cap.scale.x).toBeGreaterThan(1);
      expect(cap.scale.z).toBeGreaterThan(1);
    }
    const one = await setUp(0, 1);
    one.frames(30);
    expect(one.priv.garrisonFloors.size).toBe(0);
  }, 120_000);
  it('an uncut building has no floor cap: a fogged enemy garrison, and the cap goes when the cut closes', async () => {
    const fogged = await setUp(1, 3);
    fogged.frames(30);
    expect(fogged.renderer.cutawayCount()).toBe(0);
    expect(fogged.priv.garrisonFloors.size).toBe(0);
    const own = await setUp(0, 3);
    own.frames(30);
    expect(own.priv.garrisonFloors.size).toBe(1);
    // The closed cap leaves the scene and frees its GPU geometry and material (one would leak per cut toggle otherwise).
    const cap = [...own.priv.garrisonFloors.values()][0];
    const freed: string[] = [];
    cap.geometry.addEventListener('dispose', () => freed.push('geometry'));
    (cap.material as THREE.Material).addEventListener('dispose', () => freed.push('material'));
    own.sim.state.garrisonedIn[own.id] = -1;
    own.frames(120);
    expect(own.priv.garrisonFloors.size).toBe(0);
    expect(own.priv.garrisonFloorGroup.children.length).toBe(0);
    expect(freed.sort()).toEqual(['geometry', 'material']);
  }, 120_000);

  // GH-1868: the field camp has no roof. Falsify: make `topFloorLevel` answer `open: false`, or drop the `open` test from `updateCutaway`,
  // `collectGarrisonCutTriggers` or `updateOverlays`, and it goes red.
  it('a two-storey mesh with no deck: its men stay on the ground at the sim position, held or selected, with no plate and no cut', async () => {
    const { renderer, priv, id, frames } = await setUp(0, 2, 'house', false, true);
    const held = frames(30).clone();
    expect(held.toArray()).toEqual([6, 0, 6]);
    expect(renderer.cutawayCount(), 'held: nothing to look under').toBe(0);
    expect(priv.cutVolumes.length, 'and no volume that could reach a neighbour').toBe(0);
    renderer.selection = [id];
    expect(frames(30).toArray(), 'selecting them moves nobody').toEqual(held.toArray());
    expect(priv.buildingCuts.size, 'the walls, tent and mast stay whole').toBe(0);
    expect(priv.garrisonFloors.size).toBe(0);
    // The garrison's ring lies at their feet, not at a roof's height.
    const ringY = (p: Private): number => {
      const ring = vi.spyOn(p.overlayBatch, 'ellipseRing');
      p.updateOverlays(1);
      expect(ring).toHaveBeenCalledTimes(1);
      return ring.mock.calls[0][0][1];
    };
    const feet = ringY(priv);
    expect(Math.abs(feet)).toBeLessThan(0.1);
    // Non-vacuous: the same men selected in the same house WITH a roof are lifted, on a plate, in a cut building.
    const roofed = await setUp(0, 2);
    roofed.renderer.selection = [roofed.id];
    expect(roofed.frames(30).y).toBeGreaterThan(0.5);
    expect([roofed.priv.buildingCuts.size, roofed.priv.garrisonFloors.size]).toEqual([1, 1]);
    expect(ringY(roofed.priv), 'on the roof').toBeGreaterThan(feet + 0.3);
  }, 120_000);

  // GH-1869 (PR 1703's review): the three renderer follow-ups.
  describe('GH-1869: the modelled guard, the frame\'s allocations, and dispose', () => {
    // Falsify: drop `!this.topFloorOf(s, root).modelled` from `placeGarrisonStations` (cap every lifted building) and this goes red.
    it('a mesh that models its top floor (an interior slab) gets no cap, though its figures stand on that floor', async () => {
      const { priv, id, frames } = await setUp(0, 2, 'house', true);
      const root = priv.buildingMeshIdleEntities.get(0)!;
      expect(priv.topFloorOf(0, root).modelled, 'the fixture models the floor').toBe(true);
      const p = frames(30);
      expect(priv.garrisonStationLift.get(id), 'the figure is lifted to the modelled floor').toBeGreaterThan(0.5);
      expect(p.y).toBeGreaterThan(0.5);
      expect(priv.garrisonFloors.size).toBe(0);
      expect(priv.garrisonFloorGroup.children.length).toBe(0);
    }, 120_000);

    // Falsify: put back `new Set()` in `placeGarrisonStations` or in `updateCutaway`'s idle return, and the identity rows go red.
    it('no frame allocates a want: every frame hands syncGarrisonFloors the SAME field set (cut) or the shared empty one (idle)', async () => {
      const own = await setUp(0, 3);
      const seen: ReadonlySet<number>[] = [];
      const real = own.priv.syncGarrisonFloors.bind(own.priv);
      own.priv.syncGarrisonFloors = (want) => {
        seen.push(want);
        real(want);
      };
      own.frames(10);
      expect(own.priv.garrisonFloors.size, 'cut: one cap').toBe(1);
      expect(seen.length).toBeGreaterThan(5);
      expect(new Set(seen).size, 'one set object across every cut frame').toBe(1);
      expect(seen[0]).toBe(own.priv.garrisonFloorsWanted);
      // Idle: a world with nothing garrisoned (the garrison trigger is memoised per sim tick, which a test never advances, so a
      // fresh world, not an emptied one): every frame takes the early return, and takes the caps down with the shared empty set.
      const idle = await setUp(0, 3);
      idle.sim.state.garrisonedIn[idle.id] = -1;
      idle.sim.structures.occupants[0] = 0;
      const idleSeen: ReadonlySet<number>[] = [];
      const idleReal = idle.priv.syncGarrisonFloors.bind(idle.priv);
      idle.priv.syncGarrisonFloors = (want) => {
        idleSeen.push(want);
        idleReal(want);
      };
      idle.frames(10);
      expect(idle.renderer.cutawayCount(), 'nothing is cut').toBe(0);
      expect(idle.priv.garrisonFloors.size).toBe(0);
      expect(idleSeen.length).toBeGreaterThan(5);
      expect(new Set(idleSeen).size, 'one empty set across every idle frame').toBe(1);
      expect(idleSeen[0].size).toBe(0);
      expect(idleSeen[0]).not.toBe(idle.priv.garrisonFloorsWanted);
    }, 120_000);

    // Falsify: drop the `removeFromParent` from `releaseResources` and the group stays in the scene.
    it('dispose() takes the caps down, frees them, and removes the group from the scene', async () => {
      const own = await setUp(0, 3);
      own.frames(30);
      expect(own.priv.garrisonFloors.size).toBe(1);
      expect(own.priv.garrisonFloorGroup.parent, 'in the scene while a cap stands').not.toBeNull();
      const cap = [...own.priv.garrisonFloors.values()][0];
      const freed: string[] = [];
      cap.geometry.addEventListener('dispose', () => freed.push('geometry'));
      (cap.material as THREE.Material).addEventListener('dispose', () => freed.push('material'));
      own.renderer.dispose();
      expect(own.priv.garrisonFloors.size).toBe(0);
      expect(own.priv.garrisonFloorGroup.children.length).toBe(0);
      expect(own.priv.garrisonFloorGroup.parent).toBeNull();
      expect(freed.sort()).toEqual(['geometry', 'material']);
    }, 120_000);
  });
});
