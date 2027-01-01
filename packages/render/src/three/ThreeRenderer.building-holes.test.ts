/**
 * GH-1197 P4: real holes in buildings, through the real renderer -- which hits cut which holes (coordinator ruling Q1),
 * that the holes survive a band change, leave with the building, keep the full art at low zoom, and -- the design's
 * visual-gate argument -- that a map nobody has hit mints NO holed material at all.
 *
 * Harness: `ThreeRenderer.building-damage.test.ts`'s (a hand-built template, injected; no GLB, no GL), with real box
 * geometry so the renderer's raycast finds the wall and the roof.
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { MESH_SCALE } from './units/mesh-anim';
import type { BuildingMeshTemplate } from './units/mesh-building';
import { scarredMaterial } from './units/building-damage';
import type { Hole } from './units/building-holes';
import type { BuildingHoleMaterials } from './units/holed-material';
import {
  BuildingCutMaterials,
  CUT_PROGRAM_KEY,
  HOLES_CUT_MASK_PROGRAM_KEY,
  createCutMaskMaterials,
  createCutUniforms,
  cutColorsFor,
  type CutMaskMaterials,
  type CutUniforms,
} from './units/cut-material';
import { hexToLinear } from './terrain/shared';
import { MUNITIONS } from './munitions';
import { paletteHex } from './palette-hex';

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

function unit(id: string, weapon: Record<string, unknown>): UnitTypeJson {
  return {
    id,
    role: 'armor',
    hull: { hp: 3000, armor: { front: 700, side: 300, rear: 120 } },
    mobility: { speed_tiles_s: 0 },
    sensors: { optics: 1, sight_tiles: 20 },
    weapons: [{ range_tiles: 30, effective_range_tiles: 20, accuracy: 0.8, damage: 300, suppression: 50, rof_per_min: 6, can_target: ['ground', 'structure'], ...weapon } as never],
  };
}
// GH-1930: an explosive direct round the munitions table does not map (so direct_he, the RPG's row); `gun_120` has its own
// `tank_gun` class and `hellfire` its own `missile_he` (GH-1947), each with its own breach (munitions.test.ts pins the rows).
const TANK = unit('t_tank', { id: 'cannon_30', type: 'autocannon', penetration: 120 });
const MORTAR = unit('t_mortar', { id: 'mortar_82', type: 'mortar', penetration: 35, splash_tiles: 2.0, min_range_tiles: 4 });
const LAVI = unit('t_lavi', { id: 'gun_120', type: 'apfsds', penetration: 700 });
const SAPPER = unit('t_sapper', { id: 'charges', type: 'demolition', penetration: 200, splash_tiles: 1.2 });
const RIFLES = unit('t_rifles', { id: 'rifles', type: 'small_arms', penetration: 8 });
// GH-1957: two missile-kind rounds (`shellKindFor`: atgm, rpg, heat and he fly as missiles), the shipped weapon ids.
const HELLFIRE = unit('t_heli', { id: 'hellfire', type: 'atgm', penetration: 900, damage: 420, splash_tiles: 0.8 });
const RPG = unit('t_rpg', { id: 'rpg', type: 'rpg', penetration: 500, damage: 300, splash_tiles: 0.5 });

const W = 40;

/** A 2x2 house (tiles 20..21) as a box 1.8 x 1.0 x 1.8 tiles, base on the ground: GLB metres under MESH_SCALE. */
function template(): { template: BuildingMeshTemplate; base: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  root.scale.setScalar(MESH_SCALE);
  const base = new THREE.MeshStandardMaterial({ color: 0xc8b494, roughness: 0.8 });
  const walls = new THREE.Mesh(new THREE.BoxGeometry(5.4, 3, 5.4).translate(0, 1.5, 0), base);
  walls.name = 'walls';
  const roof = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.3, 5.4).translate(0, 3.15, 0), base);
  roof.name = 'roof';
  root.add(walls, roof);
  return { template: { root, materials: [base], geometries: [] }, base };
}

interface Priv {
  buildingMeshIdleTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshWreckTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  buildingMeshLod1Entities: Map<number, THREE.Object3D>;
  buildingMeshBounds: Map<string, THREE.Vector3>;
  buildingHoles: Map<number, { holes: Hole[]; mats: BuildingHoleMaterials }>;
  buildingCuts: Map<number, { root: THREE.Object3D; mats: BuildingCutMaterials }>;
  cutUniforms: CutUniforms | null;
  cutMask: CutMaskMaterials | null;
  applyBuildingSkin(s: number, root: THREE.Object3D): void;
  releaseBuildingCut(s: number): void;
  updateBuildingMeshes(): void;
  stepLod1(zoom: number): void;
  onStrike(e: { x: number; y: number; tick: number; profile: number }): void;
  spawnFlatFx(...args: unknown[]): void;
  scene: THREE.Scene;
}

/** A house modelled bigger than its 2x2 plot, as the shipped GLBs are: a 4 x 4 x 4 tile template (walls 3.6 t wide under a
 *  4 t roof slab), which the default `stretch` fit draws at half size: walls to x = 21.9, roof top at 2.0. */
function oversizeTemplate(): { template: BuildingMeshTemplate; base: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  root.scale.setScalar(MESH_SCALE);
  const base = new THREE.MeshStandardMaterial({ color: 0xc8b494, roughness: 0.8 });
  const walls = new THREE.Mesh(new THREE.BoxGeometry(10.8, 11.1, 10.8).translate(0, 5.55, 0), base);
  walls.name = 'walls';
  const roof = new THREE.Mesh(new THREE.BoxGeometry(12, 0.9, 12).translate(0, 11.55, 0), base);
  roof.name = 'roof';
  root.add(walls, roof);
  return { template: { root, materials: [base], geometries: [] }, base };
}

function world(type: UnitTypeJson, at: [number, number] = [27.5, 20.5], make = template, owner?: number) {
  const sim = new Sim({ seed: 1, width: W, height: W, capacity: 8 });
  const t = sim.addUnitType(type);
  const shooter = sim.spawn(t, 1, fx.from(at[0]), fx.from(at[1]));
  const house = sim.addStructureType({ id: 'house', hp_per_tile: 4000, height_px: 30, color: 'limestone.3' });
  const s = sim.addStructure(house, [20 * W + 20, 20 * W + 21, 21 * W + 20, 21 * W + 21], owner === undefined ? undefined : { owner });
  const r = new ThreeRenderer(sim, makeOpts());
  r.snapshot();
  r.snapshot();
  const p = r as unknown as Priv;
  const tpl = make();
  p.buildingMeshIdleTemplates.set('house', tpl.template);
  p.buildingMeshWreckTemplates.set('house', make().template);
  // The loader measures a template's bounds as it loads it (`buildingMeshBounds`), and the fit reads them: the oversize house
  // is measured, so it is drawn fitted, as the shipped houses are.
  if (make !== template) p.buildingMeshBounds.set('house', new THREE.Box3().setFromObject(tpl.template.root).getSize(new THREE.Vector3()));
  p.updateBuildingMeshes();
  return { sim, r, p, shooter, s, base: tpl.base };
}

function fireAt(shooter: number, s: number, weaponId: string, tick = 5): SimEvent {
  return {
    kind: 'fire', tick, shooter, target: -1, structure: s, weaponId, pHit: 0, roll: 0, willHit: true,
    breakdown: { accuracy: 0, rangeFalloff: 0, coverMod: 0, motionMod: 0, stanceMod: 0 },
  } as unknown as SimEvent;
}
function hit(shooter: number, s: number, tick = 5): SimEvent {
  return { kind: 'structureHit', tick, structure: s, by: shooter, damage: fx.from(1), hpLeft: fx.from(15999) } as SimEvent;
}

function meshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

/** Every material in the scene whose program key names the holes. */
function holedInScene(scene: THREE.Scene): number {
  const seen = new Set<THREE.Material>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    for (const x of Array.isArray(m) ? m : m ? [m] : []) if (x.customProgramCacheKey().includes('rl-holes')) seen.add(x);
    const d = (o as THREE.Mesh).customDepthMaterial;
    if (d && d.customProgramCacheKey().includes('rl-holes')) seen.add(d);
  });
  return seen.size;
}


/** GH-1930: a direct round's breach (hole, dust, bricks) or ground blast waits for its bolt to land on the frame clock
 *  (the lead: "tie to arrival"), so a test steps frames until every bolt in flight has landed. */
function landBolts(r: ThreeRenderer): void {
  const bolts = (): unknown[] => (r as unknown as { bolts: unknown[] }).bolts;
  for (let i = 0; i < 400 && bolts().length > 0; i++) r.frame(1, 50);
  expect(bolts()).toHaveLength(0);
}

describe('an unhit map mints no holed material (the quiet and relief argument, design 3a)', { timeout: 60_000 }, () => {
  it('a standing, unhit building draws its template material, front-sided, with no depth hook, frame after frame', () => {
    const { r, p, s, base } = world(TANK);
    for (let i = 0; i < 3; i++) r.frame(1, 16);
    expect(p.buildingHoles.size).toBe(0);
    expect(holedInScene(p.scene)).toBe(0);
    for (const m of meshes(p.buildingMeshIdleEntities.get(s)!)) {
      expect(m.material).toBe(base);
      expect((m.material as THREE.Material).side).toBe(THREE.FrontSide);
      expect(m.customDepthMaterial).toBeUndefined();
    }
    r.dispose();
  });
  it('a hit that cuts no hole (a rifle) mints none either', () => {
    const { r, p, shooter, s } = world(RIFLES);
    r.onEvents([fireAt(shooter, s, 'rifles'), hit(shooter, s)]);
    landBolts(r);
    expect(p.buildingHoles.size).toBe(0);
    expect(holedInScene(p.scene)).toBe(0);
    r.dispose();
  });
});

describe('an explosive direct-fire hit cuts a wall hole (ruling Q1 a)', { timeout: 60_000 }, () => {
  it("an unmapped direct round on the east face: one RPG-row breach (0.07 half-extents, ragged) on the wall the mesh draws, facing east", () => {
    const { r, p, shooter, s } = world(TANK);
    r.onEvents([fireAt(shooter, s, 'cannon_30'), hit(shooter, s)]);
    landBolts(r);
    const entry = p.buildingHoles.get(s)!;
    expect(entry.holes).toHaveLength(1);
    const h = entry.holes[0];
    expect([h.hw, h.hh, h.shape, h.soot, h.spall]).toEqual([0.07, 0.07, 1, 0.25, 0.2]);
    expect(h.axis).toEqual([1, 0, 0]);
    // The box's east face is at x = 21 + 0.9 (1.8 t wide about the footprint centre): the raycast found it.
    expect(h.c[0]).toBeCloseTo(21.9, 4);
    expect(entry.mats.uniforms.uRlHoleN.value).toBe(1);
    for (const m of meshes(p.buildingMeshIdleEntities.get(s)!)) {
      expect((m.material as THREE.Material).userData.rlHoles).toBe(true);
      expect((m.material as THREE.Material).side).toBe(THREE.DoubleSide);
      expect(m.customDepthMaterial).toBe(entry.mats.depth);
      expect(m.userData.rlCutAo).toBeUndefined();
    }
    r.dispose();
  });
  it("its edge is the wall's ramp and its interior dark: lip limestone.4, scar limestone.2, halo gunmetal.3, interior under half the wall", () => {
    const { r, p, shooter, s } = world(TANK);
    r.onEvents([fireAt(shooter, s, 'cannon_30'), hit(shooter, s)]);
    landBolts(r);
    const u = p.buildingHoles.get(s)!.mats.uniforms;
    const lin = (key: string): number[] => hexToLinear(paletteHex(key));
    expect(u.uRlLip.value.toArray().map((v, i) => Math.abs(v - lin('limestone.4')[i]) < 1e-6)).toEqual([true, true, true]);
    expect(u.uRlHalo.value.toArray().map((v, i) => Math.abs(v - lin('gunmetal.3')[i]) < 1e-6)).toEqual([true, true, true]);
    // GH-1947, RL Old Mac's review against S74: the spall crater is LIGHT, one step up the wall's own ramp (limestone.2).
    expect(u.uRlScar.value.toArray().map((v, i) => Math.abs(v - lin('limestone.2')[i]) < 1e-6)).toEqual([true, true, true]);
    const lum = (c: number[]): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    expect(lum(u.uRlInterior.value.toArray())).toBeLessThan(0.5 * lum(lin('limestone.3')));
    // ...and near-black (RL Old Mac's final crop): under a tenth of the wall, shadow.1 itself.
    expect(lum(u.uRlInterior.value.toArray())).toBeLessThan(0.1 * lum(lin('limestone.3')));
    r.dispose();
  });
  it('a second round at the same spot grows the hole; it never passes 1.6x (0.112 of the RPG row\'s 0.07)', () => {
    const { r, p, shooter, s } = world(TANK);
    for (let k = 0; k < 12; k++) r.onEvents([fireAt(shooter, s, 'cannon_30', 5), hit(shooter, s, 5)]);
    landBolts(r);
    const holes = p.buildingHoles.get(s)!.holes;
    expect(holes.length).toBeLessThanOrEqual(6);
    for (const h of holes) {
      expect(h.hw).toBeLessThanOrEqual(0.112 + 1e-9);
      expect(h.hh).toBeLessThanOrEqual(0.112 + 1e-9);
    }
    r.dispose();
  });
  it('keeps its holes across a band change: the holed clone of the scarred material', () => {
    const { sim, r, p, shooter, s, base } = world(TANK);
    r.onEvents([fireAt(shooter, s, 'cannon_30'), hit(shooter, s)]);
    landBolts(r);
    sim.debugDamageStructure(s, 3);
    r.onEvents(sim.tick());
    for (const m of meshes(p.buildingMeshIdleEntities.get(s)!)) {
      const mat = m.material as THREE.MeshStandardMaterial;
      expect(mat.userData.rlHoles).toBe(true);
      expect(mat.color.getHex()).toBe(scarredMaterial(base, 3).color.getHex());
    }
    r.dispose();
  });
});

describe('wall or roof is the DATA: the class row hole.axis (PR 1221 review)', { timeout: 60_000 }, () => {
  it('a direct_he row edited to `roof` makes the same tank round punch the roof', () => {
    const row = MUNITIONS.classes.direct_he!;
    const was = row.hole!.axis;
    row.hole!.axis = 'roof';
    try {
      const { r, p, shooter, s } = world(TANK);
      r.onEvents([fireAt(shooter, s, 'cannon_30'), hit(shooter, s)]);
      landBolts(r);
      expect(p.buildingHoles.get(s)!.holes[0].axis).toEqual([0, 1, 0]);
      r.dispose();
    } finally {
      row.hole!.axis = was;
    }
  });
  it('a mortar row edited to `wall` makes the mortar round hole the wall facing the mortar', () => {
    const row = MUNITIONS.classes.mortar!;
    const was = row.hole!.axis;
    row.hole!.axis = 'wall';
    try {
      const { r, p, shooter, s } = world(MORTAR, [27.5, 20.5]);
      r.onEvents([fireAt(shooter, s, 'mortar_82', 5)]);
      r.onEvents([hit(shooter, s, 45)]);
      expect(p.buildingHoles.get(s)!.holes[0].axis).toEqual([1, 0, 0]);
      r.dispose();
    } finally {
      row.hole!.axis = was;
    }
  });
});

describe('holes are world state: cut during a catch-up, like the scars (ruling Q1)', { timeout: 60_000 }, () => {
  it('a tank round resolved while quiet still cuts its hole (and throws no burst)', () => {
    const { r, p, shooter, s } = world(TANK);
    r.onEvents([fireAt(shooter, s, 'cannon_30')]);
    r.setQuiet(true);
    r.onEvents([hit(shooter, s)]);
    r.setQuiet(false);
    expect(p.buildingHoles.get(s)?.holes).toHaveLength(1);
    r.dispose();
  });
});

describe('an indirect round fired at the building punches the roof (ruling Q1 b)', { timeout: 60_000 }, () => {
  it('a mortar_82: a 0.12 ragged roof hole, axis up, on the roof, inside the footprint; the centroid puff stays', () => {
    const { r, p, shooter, s } = world(MORTAR, [27.5, 20.5]);
    const puff = vi.spyOn(p, 'spawnFlatFx');
    r.onEvents([fireAt(shooter, s, 'mortar_82', 5)]);
    r.onEvents([hit(shooter, s, 45)]);
    const h = p.buildingHoles.get(s)!.holes[0];
    expect([h.hw, h.hh, h.shape, h.spall, h.soot]).toEqual([0.12, 0.12, 1, 0.4, 0.28]);
    expect(h.axis).toEqual([0, 1, 0]);
    expect(h.c[0]).toBeGreaterThan(20);
    expect(h.c[0]).toBeLessThan(22);
    // The roof box's top: 3.3 m under MESH_SCALE.
    expect(h.c[1]).toBeCloseTo(3.3 * MESH_SCALE, 4);
    expect(puff.mock.calls.filter((c) => c[0] === 21 && c[1] === 21)).toHaveLength(1);
    r.dispose();
  });
});

describe('a demolition charge cuts a clean door cut at door height (ruling Q1 c, GH-1947)', { timeout: 60_000 }, () => {
  it('against the wall nearest the sapper: a cut of 0.13 x 0.21, its foot on the ground', () => {
    const { r, p, shooter, s } = world(SAPPER, [22.8, 20.5]);
    r.onEvents([fireAt(shooter, s, 'charges', 5)]);
    r.onEvents([hit(shooter, s, 30)]);
    const h = p.buildingHoles.get(s)!.holes[0];
    expect([h.hw, h.hh, h.shape, h.soot]).toEqual([0.13, 0.21, 3, 0.3]);
    expect(h.axis).toEqual([1, 0, 0]);
    expect(h.c[1]).toBeCloseTo(0.21, 4);
    r.dispose();
  });
});

describe('a team\'s breach cuts its own man-sized cut and throws a charge\'s dust, and states no reach (GH-3031 S3)', { timeout: 60_000 }, () => {
  const breached = (by: number, s: number, tick = 30): SimEvent => ({ kind: 'structureBreached', tick, structure: s, by }) as SimEvent;
  interface Fx { spawnCollapseFx(...a: unknown[]): boolean; blastRings: { spawn(...a: unknown[]): void }; spawnDebris(...a: unknown[]): void }
  const spies = (r: ThreeRenderer) => {
    const f = r as unknown as Fx;
    return { dust: vi.spyOn(f, 'spawnCollapseFx'), ring: vi.spyOn(f.blastRings, 'spawn'), debris: vi.spyOn(f, 'spawnDebris') };
  };

  // The team here carries rifles only, as the Breach Team does: the hole must not be looked up through its weapons.
  // Mutations: the event case dropped (no hole); the munition taken from the team's weapons (no hole for a rifle team);
  // the face taken from the centroid side and not the team's (the axis); the foot not on the ground (the height);
  // the breach's own row not read where the cut is sized (0.13 x 0.21, the thrown charge's) or where its height is
  // set (the foot 0.106 above or below the ground).
  it('by a team with no demolition weapon, on the east wall: one cut of 0.167 x 0.317 (1.0 by 1.9 m), its foot on the ground', () => {
    const { r, p, shooter, s } = world(RIFLES, [22.8, 20.5]);
    r.onEvents([breached(shooter, s)]);
    const entry = p.buildingHoles.get(s)!;
    expect(entry.holes).toHaveLength(1);
    const h = entry.holes[0];
    expect([h.hw, h.hh, h.shape, h.soot]).toEqual([0.167, 0.317, 3, 0.3]);
    expect(h.axis).toEqual([1, 0, 0]);
    expect(h.c[1]).toBeCloseTo(0.317, 4);
    r.dispose();
  });
  it('the hole is on the wall nearest the team: from the north it faces north', () => {
    const { r, p, shooter, s } = world(RIFLES, [21, 18.2]);
    r.onEvents([breached(shooter, s)]);
    expect(p.buildingHoles.get(s)!.holes[0].axis).toEqual([0, 0, -1]);
    r.dispose();
  });

  // Run for a rifle team and for a team that does carry charges (the demo squad): the second is the one a thrown charge's
  // ring would be drawn for, since that ring is sized by the weapon's splash.
  // Mutations: the dust dropped; the reach ring or the splash debris drawn (`spawnDemolitionBlast` called in its place).
  for (const [who, type] of [['a rifle team', RIFLES], ['a team that carries charges', SAPPER]] as const) it(`${who}: the dust is the thrown charge's, at the wall point and at its power; no ring and no splash debris`, () => {
    const { r, shooter, s } = world(type, [22.8, 20.5]);
    const spy = spies(r);
    r.onEvents([breached(shooter, s)]);
    expect(spy.dust).toHaveBeenCalledTimes(1);
    const [id, x, y, power] = spy.dust.mock.calls[0] as [string, number, number, number];
    expect([id, power]).toEqual(['demolition_blast', 0.35]);
    // The house's east face is x = 22; the team stands at y = 20.5.
    expect(x).toBeCloseTo(22, 4);
    expect(y).toBeCloseTo(20.5, 4);
    expect(spy.ring).not.toHaveBeenCalled();
    expect(spy.debris).not.toHaveBeenCalled();
    r.dispose();
  });

  // Mutation: the `quiet` test dropped (a catch-up throws its dust late), or made to skip the hole too.
  it('on a catch-up tick the hole is kept and the dust is not thrown', () => {
    const { r, p, shooter, s } = world(RIFLES, [22.8, 20.5]);
    const spy = spies(r);
    r.setQuiet(true);
    r.onEvents([breached(shooter, s)]);
    r.setQuiet(false);
    expect(p.buildingHoles.get(s)!.holes).toHaveLength(1);
    expect(spy.dust).not.toHaveBeenCalled();
    r.dispose();
  });

  // Mutation: the bounds test on `by` dropped (the wall point is read from undefined positions).
  // A building that fell on the same tick is already down when the batch is drawn: no dust at a wall that is not there.
  // Mutation: the `alive` test dropped.
  it('a breach of a building that is already down draws nothing', () => {
    const { sim, r, p, shooter, s } = world(RIFLES, [22.8, 20.5]);
    const spy = spies(r);
    sim.debugDestroyStructure(s);
    r.onEvents([breached(shooter, s)]);
    expect(p.buildingHoles.size).toBe(0);
    expect(spy.dust).not.toHaveBeenCalled();
    r.dispose();
  });

  it('an event that names no team draws nothing', () => {
    const { r, p, s } = world(RIFLES, [22.8, 20.5]);
    const spy = spies(r);
    r.onEvents([breached(-1, s)]);
    r.onEvents([breached(99, s)]);
    expect(p.buildingHoles.size).toBe(0);
    expect(spy.dust).not.toHaveBeenCalled();
    r.dispose();
  });

  // The holes' own rule (GH-1197 P4, `addHole`): a hit beside an older hole widens it, up to 1.6 times, and adds none.
  it('a second breach at the same place widens the first cut, as any second hit there does; it is still one hole', () => {
    const { r, p, shooter, s } = world(RIFLES, [22.8, 20.5]);
    r.onEvents([breached(shooter, s, 30)]);
    r.onEvents([breached(shooter, s, 400)]);
    const holes = p.buildingHoles.get(s)!.holes;
    expect(holes).toHaveLength(1);
    expect(holes[0].hw).toBeCloseTo(0.167 * 1.25, 6);
    r.dispose();
  });

  // The stones (the lead's decision of 23 Dec). The team stands at y = 20.5, east of the house. The house's plot ends at
  // x = 22 but its wall is DRAWN at x = 21.9 (a 5.4 m box on a 6 m plot), and the heap belongs at the foot of the drawn
  // wall. Found in the first pictures: the shanty is drawn half a tile inside its plot, and its stones lay two metres out
  // in the open, at the plot's edge.
  interface Stones { breachStones: { heapCount: number; pieceCount: number; heapsOf(s: number): readonly (readonly { x: number; z: number; size: number; groundY: number; color: THREE.Color }[])[] } | null }
  const stonesOf = (r: ThreeRenderer) => (r as unknown as Stones).breachStones!;

  // Mutations: `layBreachStones` not called; the stones laid from the plot's wall point and not from the cut's own
  // centre; the face taken from the wrong side (the heap west of the wall, inside the
  // house); the opening's half-width not read from the breach's row (the span along the wall); a darker step of the
  // ramp for the paler one; the charred key used.
  it('a breach lays one heap of twelve stones outside the wall it opened, within 0.75 m of it and at the opening, in the wall\'s own colour or one step paler', () => {
    const { r, shooter, s } = world(RIFLES, [22.8, 20.5]);
    r.onEvents([breached(shooter, s)]);
    const b = stonesOf(r);
    expect([b.heapCount, b.pieceCount]).toEqual([1, 12]);
    // The wall is `limestone.3`: its own key and the paler `limestone.2` of a fresh break. Nothing darker (`limestone.4`
    // was the first build's, and its pieces disappeared on the ground), and not `gunmetal.2`, the charred key of a collapse.
    const ramp = ['limestone.3', 'limestone.2'].map((k) => hexToLinear(paletteHex(k)));
    const dark = ['limestone.4', 'limestone.5', 'gunmetal.2'].map((k) => hexToLinear(paletteHex(k)));
    const same = (c: THREE.Color, k: number[]): boolean => Math.abs(c.r - k[0]) + Math.abs(c.g - k[1]) + Math.abs(c.b - k[2]) < 1e-4;
    for (const p of b.heapsOf(s)[0]) {
      expect(p.x - p.size / 2).toBeGreaterThanOrEqual(21.9 - 1e-6);
      expect(p.x + p.size / 2).toBeLessThanOrEqual(21.9 + 0.25 + 1e-6);
      expect(Math.abs(p.z - 20.5)).toBeLessThanOrEqual(0.167 + 0.25 + 1e-9);
      expect(ramp.some((k) => same(p.color, k))).toBe(true);
      expect(dark.some((k) => same(p.color, k))).toBe(false);
    }
    r.dispose();
  });

  // Mutations: the "new opening" test dropped (a second heap on the widened cut); the heap laid only when not `quiet`
  // (a player arriving late finds the opening and no stones).
  it('a second breach at the same place lays no second heap, and a catch-up tick lays the same heap as a live one', () => {
    const { r, shooter, s } = world(RIFLES, [22.8, 20.5]);
    r.onEvents([breached(shooter, s, 30)]);
    const first = stonesOf(r).heapsOf(s)[0].map((p) => [p.x, p.z, p.size]);
    r.onEvents([breached(shooter, s, 400)]);
    expect([stonesOf(r).heapCount, stonesOf(r).pieceCount]).toEqual([1, 12]);
    r.dispose();
    const late = world(RIFLES, [22.8, 20.5]);
    late.r.setQuiet(true);
    late.r.onEvents([breached(late.shooter, late.s, 30)]);
    late.r.setQuiet(false);
    expect(stonesOf(late.r).heapsOf(late.s)[0].map((p) => [p.x, p.z, p.size])).toEqual(first);
    late.r.dispose();
  });

  // They are part of the hole and have no clock: an hour of sim and frames later they lie where they were laid, and
  // they go when the building's holes go.
  // Mutations: the drop not wired into `dropBuildingHoles`; a fade put on the heap.
  it('the stones stay as long as the opening does, and leave with the building', () => {
    const { sim, r, p, shooter, s } = world(RIFLES, [22.8, 20.5]);
    r.onEvents([breached(shooter, s)]);
    const laid = stonesOf(r).heapsOf(s)[0].map((x) => [x.x, x.z]);
    for (let i = 0; i < 400; i++) r.frame(1, 10_000);
    expect(stonesOf(r).pieceCount).toBe(12);
    expect(stonesOf(r).heapsOf(s)[0].map((x) => [x.x, x.z])).toEqual(laid);
    sim.debugDestroyStructure(s);
    r.onEvents([{ kind: 'structureDestroyed', tick: sim.tickCount, structure: s, by: -1 } as SimEvent]);
    for (let i = 0; i < 40; i++) {
      p.updateBuildingMeshes();
      r.frame(1, 100);
    }
    expect(p.buildingHoles.has(s)).toBe(false);
    expect([stonesOf(r).heapCount, stonesOf(r).pieceCount]).toEqual([0, 0]);
    r.dispose();
  });

  // Mutation: the heap laid from `cutDoorHole` (every thrown charge would leave one).
  it('a thrown charge and a tank round lay none: the heap is the breach\'s', () => {
    const { r, shooter, s } = world(TANK);
    r.onEvents([fireAt(shooter, s, 'cannon_30'), hit(shooter, s)]);
    landBolts(r);
    expect(stonesOf(r).heapCount).toBe(0);
    r.dispose();
  });
});

describe('the strike and the barrage punch the roofs inside their splash (ruling Q1 d)', { timeout: 60_000 }, () => {
  it('the strike a 0.80 x 0.55 bay, the barrage round the mortar\'s 0.12; a building outside the splash stays whole', () => {
    const strike = world(RIFLES);
    strike.p.onStrike({ x: fx.from(21), y: fx.from(23.5), tick: 9, profile: 0 });
    expect(strike.p.buildingHoles.get(strike.s)!.holes[0].hw).toBeCloseTo(0.8, 9);
    expect(strike.p.buildingHoles.get(strike.s)!.holes[0].hh).toBeCloseTo(0.55, 9);
    expect(strike.p.buildingHoles.get(strike.s)!.holes[0].shape).toBe(4);
    expect(strike.p.buildingHoles.get(strike.s)!.holes[0].axis).toEqual([0, 1, 0]);
    strike.r.dispose();
    const barrage = world(RIFLES);
    barrage.p.onStrike({ x: fx.from(21), y: fx.from(22.5), tick: 9, profile: 1 });
    expect(barrage.p.buildingHoles.get(barrage.s)!.holes[0].hw).toBeCloseTo(0.12, 9);
    barrage.r.dispose();
    const far = world(RIFLES);
    far.p.onStrike({ x: fx.from(30), y: fx.from(30), tick: 9, profile: 0 });
    expect(far.p.buildingHoles.size).toBe(0);
    far.r.dispose();
  });
});

describe('every class cuts ITS breach: the shape, the half-extents and the marks come from the row (GH-1947)', { timeout: 60_000 }, () => {
  it('the tank gun: a coursed breach 0.13 x 0.21 with soot 0.62 and four short stair-step cracks (RL Old Mac\'s review)', () => {
    const { r, p, shooter, s } = world(LAVI);
    r.onEvents([fireAt(shooter, s, 'gun_120'), hit(shooter, s)]);
    landBolts(r);
    const h = p.buildingHoles.get(s)!.holes[0];
    expect([h.shape, h.hw, h.hh, h.soot, h.crackCount, h.crackReach]).toEqual([2, 0.13, 0.21, 0.62, 4, 0.8]);
    expect(p.buildingHoles.get(s)!.mats.uniforms.uRlHoleS.value[0].toArray()).toEqual([0.21, 2, 0.62, 0]);
    r.dispose();
  });
  it('the Hellfire and the kamikaze warhead: their own missile_he row, a ragged 0.2 x 0.2 with spall 0.3 and soot 0.4, bigger than the RPG\'s', () => {
    const { r, p, s } = world(RIFLES);
    // The class is what the table maps `hellfire` and `warhead` to (munitions.test.ts); the cut is the one the landing calls.
    (p as unknown as { cutClassHole(s: number, m: unknown, tick: number, at: unknown): void }).cutClassHole(s, { cls: MUNITIONS.weapons.hellfire, splash: 0.8 }, 5, { x: 21.9, y: 1.2, z: 21, nx: 1, nz: 0 });
    const h = p.buildingHoles.get(s)!.holes[0];
    expect([h.shape, h.hw, h.hh, h.spall, h.soot]).toEqual([1, 0.2, 0.2, 0.3, 0.4]);
    expect(h.hw).toBeGreaterThan(MUNITIONS.classes.direct_he!.hole!.half_width_tiles);
    r.dispose();
  });
  it('a grenade records a PITTED hole (its pits and soot, no opening): shape 0, and the cut it draws discards nothing', () => {
    const { r, p, s } = world(RIFLES);
    (p as unknown as { cutClassHole(s: number, m: unknown, tick: number, at: unknown): void }).cutClassHole(s, { cls: 'grenade', splash: 1.2 }, 5, { x: 21.9, y: 1.2, z: 21, nx: 1, nz: 0 });
    const h = p.buildingHoles.get(s)!.holes[0];
    expect([h.shape, h.hw, h.hh, h.soot, h.crackCount]).toEqual([0, 0.06, 0.06, 0.15, 0]);
    expect(h.axis).toEqual([1, 0, 0]);
    r.dispose();
  });
  it('each hit is seeded from its own data: two breaches of one class on one tick, in different places, do not share a seed', () => {
    const { r, p, shooter, s } = world(LAVI);
    r.onEvents([fireAt(shooter, s, 'gun_120', 5), hit(shooter, s, 5)]);
    landBolts(r);
    const seeds = new Set<number>();
    for (let k = 0; k < 6; k++) {
      const priv = p as unknown as { cutClassHole(s: number, m: unknown, tick: number, at: unknown): void };
      priv.cutClassHole(s, { cls: 'tank_gun', splash: 1 }, 5, { x: 21.9, y: 1.0 + k * 0.5, z: 20 + k * 0.3, nx: 1, nz: 0 });
    }
    for (const h of p.buildingHoles.get(s)!.holes) seeds.add(h.seed);
    expect(seeds.size).toBeGreaterThanOrEqual(5);
    r.dispose();
  });
});

describe('a wall breach lands on the wall the player sees, on a fitted house too (GH-1947, RL Old Mac crops)', { timeout: 60_000 }, () => {
  it('the hit height is a share of the DRAWN height: every hole is on the 21.9 wall and under the 2.0 roof top, never in the air', () => {
    const ys: number[] = [];
    for (let tick = 1; tick <= 16; tick++) {
      const { r, p, shooter, s } = world(TANK, [27.5, 20.5], oversizeTemplate);
      r.onEvents([fireAt(shooter, s, 'cannon_30', tick), hit(shooter, s, tick)]);
      landBolts(r);
      const h = p.buildingHoles.get(s)!.holes[0];
      // On the template's 4 t height, half these ticks hit above the drawn roof: the raycast missed and the hole fell back
      // to the footprint edge (x = 22) in the air.
      expect(h.c[0]).toBeCloseTo(21.9, 4);
      expect(h.c[1]).toBeLessThan(1.85);
      ys.push(h.c[1]);
      r.dispose();
    }
    // The ticks reach the upper half of the 0.3-0.8 band, where the template height put every hit over the roof.
    expect(Math.max(...ys)).toBeGreaterThan(1.2);
  });
  it('a ray that misses the wall (a window, a door, a set-back storey) puts the hole on the drawn face, under the top (RL Old Mac\'s tank crop)', () => {
    const { r, p, s: st } = world(TANK, [27.5, 20.5], oversizeTemplate);
    const cut = (r as unknown as { cutWallHole(s: number, m: { cls: string; splash: number }, x: number, y: number, z: number, nx: number, nz: number, tick: number): void });
    // Aimed over the drawn roof (2.0): the ray finds nothing. The footprint's face is x = 22; the drawn wall is at 21.9.
    cut.cutWallHole(st, { cls: 'direct_he', splash: 0 }, 22, 2.6, 21, 1, 0, 5);
    const h = p.buildingHoles.get(st)!.holes[0];
    expect(h.c[0]).toBeCloseTo(22 - 0.1, 3);
    expect(h.c[1]).toBeLessThanOrEqual(2.0 - 0.07 - 0.1 + 1e-6);
    expect(h.axis).toEqual([1, 0, 0]);
    r.dispose();
  });
});

describe('a holed building keeps its full art and leaves with its holes', { timeout: 60_000 }, () => {
  it('no LOD1 twin below the zoom band once holed', () => {
    const { r, p, shooter, s } = world(TANK);
    const twin = new THREE.Group();
    p.buildingMeshLod1Entities.set(s, twin);
    p.stepLod1(0.3);
    expect(twin.visible).toBe(true);
    r.onEvents([fireAt(shooter, s, 'cannon_30'), hit(shooter, s)]);
    landBolts(r);
    p.stepLod1(0.3);
    expect(twin.visible).toBe(false);
    r.dispose();
  });
  it('a destroyed building releases its holed materials', () => {
    const { sim, r, p, shooter, s } = world(TANK);
    r.onEvents([fireAt(shooter, s, 'cannon_30'), hit(shooter, s)]);
    landBolts(r);
    expect(p.buildingHoles.has(s)).toBe(true);
    sim.debugDestroyStructure(s);
    r.onEvents([{ kind: 'structureDestroyed', tick: sim.tickCount, structure: s, by: -1 } as SimEvent]);
    for (let i = 0; i < 40; i++) {
      p.updateBuildingMeshes();
      r.frame(1, 100);
    }
    expect(p.buildingHoles.has(s)).toBe(false);
    expect(holedInScene(p.scene)).toBe(0);
    r.dispose();
  });
});

describe('a holed building keeps its holes once a roof cut opens and closes (PR 1221 review, GH-1225 L7)', { timeout: 60_000 }, () => {
  it('hole, then cut (both hooks), then the cut closes: the holes hook is back, uRlHoleN > 0, the cut hook gone', () => {
    const { r, p, shooter, s } = world(TANK);
    r.onEvents([fireAt(shooter, s, 'cannon_30'), hit(shooter, s)]);
    landBolts(r);
    const entry = p.buildingHoles.get(s)!;
    const root = p.buildingMeshIdleEntities.get(s)!;
    // The cut opens as updateCutaway opens it: uniforms and the shared cut pair, the building's cut clones, then the one skin write.
    p.cutUniforms = createCutUniforms();
    p.cutMask = createCutMaskMaterials(p.cutUniforms);
    const type = (r as unknown as { sim: Sim }).sim.structureTypes[0];
    const cutMats = new BuildingCutMaterials(p.cutUniforms, cutColorsFor(type.color));
    p.buildingCuts.set(s, { root, mats: cutMats });
    p.applyBuildingSkin(s, root);
    // ONE mask: every mesh casts and occludes through the building's holes-and-cut pair, never the cut-only or holes-only one.
    // Falsify: write `holes.depth` (P4's) or the shared cut pair in `applyBuildingSkin` and these go red.
    const mask = cutMats.maskWith(entry.mats);
    expect(meshes(root).length, 'the clone has meshes to check').toBeGreaterThan(0);
    for (const m of meshes(root)) {
      const key = (m.material as THREE.Material).customProgramCacheKey();
      expect(key).toContain('rl-holes');
      expect(key).toContain(CUT_PROGRAM_KEY);
      expect(m.customDepthMaterial).toBe(mask.depth);
      expect(m.userData.rlCutAo).toBe(mask.ao);
      expect(mask.depth.customProgramCacheKey()).toBe(HOLES_CUT_MASK_PROGRAM_KEY);
    }
    // The cut closes.
    p.releaseBuildingCut(s);
    expect(p.buildingCuts.has(s)).toBe(false);
    expect(entry.mats.uniforms.uRlHoleN.value).toBeGreaterThan(0);
    for (const m of meshes(root)) {
      const mat = m.material as THREE.Material;
      expect(mat.userData.rlHoles).toBe(true);
      expect(mat.customProgramCacheKey()).toContain('rl-holes');
      expect(mat.customProgramCacheKey()).not.toContain(CUT_PROGRAM_KEY);
      expect(m.customDepthMaterial).toBe(entry.mats.depth);
      expect(m.userData.rlCutAo).toBeUndefined();
    }
    r.dispose();
  });
});

describe('GH-1957: a missile at a building cuts its class hole on the sim\'s own timing, when the drawn round lands', { timeout: 60_000 }, () => {
  // The REAL sim fires and resolves (no hand-made events): it aims a structure shot at the footprint tile nearest the
  // shooter (`fireAtStructure`), so the hit comes a flight to that tile after the fire. Shooter 11 tiles east of the
  // house's near tiles; the house is owned by the other side, which is what the sim fires on.
  for (const [label, type, hw] of [['the Hellfire (atgm)', HELLFIRE, 0.2], ['an RPG', RPG, 0.07]] as const) {
    it(`${label}: every structure hit cuts a hole or enlarges the one beside it, never before the missile lands, and on its landing frame`, () => {
      const { sim, r, p, s } = world(type, [32.5, 20.5], template, 0);
      const flying = (): number => (p as unknown as { missileFx: { missiles: unknown[] } }).missileFx.missiles.length;
      // A cut writes a new array, whether it adds a hole or enlarges one (`addHole`: a hit beside a hole enlarges it; GH-3507's flight time puts the second Hellfire there).
      const holes = (): readonly unknown[] | undefined => p.buildingHoles.get(s)?.holes;
      let cuts = 0;
      let hits = 0;
      let landed = 0;
      let hitTick = -1;
      for (let k = 0; k < 420; k++) {
        const events = sim.tick();
        for (const e of events) if (e.kind === 'structureHit' && e.structure === s) {
          hits++;
          hitTick = e.tick;
        }
        r.onEvents(events);
        const before = flying();
        const holesBefore = holes();
        r.frame(1, 50);
        // Falsify (GH-1930's latch dropped, the hole cut on the hit): the hole comes with no missile landing.
        if (holes() !== holesBefore) {
          cuts++;
          expect(flying(), `a hole at tick ${sim.tickCount} with no missile landing`).toBeLessThan(before);
          // The drawn round lands with the sim's hit: within two ticks of it.
          // Falsify (the flight timed to the centroid): the missile holds for a later tick, and the hole comes late.
          expect(sim.tickCount - hitTick, `the hole ${sim.tickCount - hitTick} ticks after the hit`).toBeLessThanOrEqual(2);
        }
        if (flying() < before) landed++;
      }
      // Two volleys resolved in the window: the sim fired and hit twice.
      expect(hits).toBeGreaterThanOrEqual(2);
      expect(landed).toBeGreaterThanOrEqual(hits);
      // Falsify (the shot timed to the centroid, as before GH-1957): the hit comes before the match window, and no hole.
      expect(cuts, `${hits} structure hits`).toBe(hits);
      expect(p.buildingHoles.get(s)!.holes[0].classHw).toBe(hw);
      r.dispose();
    });
  }

  it('a hit EARLIER than the renderer\'s flight estimate (a garrisoned shooter: the sim flies from its window) still cuts, on landing', () => {
    // The house is neutral here, so the sim fires nothing of its own; its clock is ticked only so the missile can land.
    const { sim, r, p, shooter, s } = world(HELLFIRE, [32.5, 20.5]);
    r.onEvents([fireAt(shooter, s, 'hellfire', 5)]);
    // The renderer flies this round 11 tiles (36 ticks); the hit comes one tick after the fire.
    // Falsify (the match window from the flight estimate, as before GH-1957): no hole.
    r.onEvents([hit(shooter, s, 6)]);
    expect(p.buildingHoles.size).toBe(0);
    for (let k = 0; k < 120; k++) {
      r.onEvents(sim.tick());
      r.frame(1, 50);
    }
    expect(p.buildingHoles.get(s)?.holes.length).toBe(1);
    r.dispose();
  });
});
