/**
 * GH-3181: a mission's first wounded man is drawn on programs that are already built.
 *
 * A hit soldier becomes a unit of a wounded type: his figure is cloned, stained and ringed in one frame. The stained body's program
 * was built at a type's first clone (GH-3103), which for him is that same frame, and the wound ring's was built at its first draw. The
 * fake `WebGLRenderer` below records every `compile` three is asked for, by frame, with what it was given: a figure cut for blood, or
 * the wound ring. The claim is that the first frame asks for all of them, and the frame the wounded man appears in asks for none.
 * Real costs are read on Metal by `tools/src/perf/frame-gap-trace.ts` (`+names+cpu`).
 *
 * Falsified by hand, each red: the list is in the commit that added this file.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { parseFixture } from './units/mesh-fixture';
import { addBloodParts } from './units/blood';
import { BLOOD_RECORD_KEY } from './units/blood-maths';

/** One `compile` call: the frame it was asked in, how many of the root's materials are cut for blood, and whether it was a ring. */
interface Compile {
  frame: number;
  blood: number;
  ring: boolean;
}
const seam = vi.hoisted(() => ({ compiles: [] as unknown[], frame: 0, bloodKey: '' }));
const compiles = (): Compile[] => seam.compiles as Compile[];

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    shadowMap = { type: actual.PCFShadowMap, enabled: false };
    info = { programs: [] as { id: number }[] };
    setClearColor(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
    getRenderTarget(): null {
      return null;
    }
    setRenderTarget(): void {}
    initTexture(): void {}
    compile(root: THREE.Object3D): void {
      let blood = 0;
      let ring = false;
      root.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (m === undefined) return;
        for (const one of Array.isArray(m) ? m : [m]) {
          if ((one.userData as Record<string, unknown>)[seam.bloodKey] !== undefined) blood++;
          if (one.name === 'rl-selection-ring') ring = true;
        }
      });
      if (blood > 0 || ring) seam.compiles.push({ frame: seam.frame, blood, ring });
    }
    render(): void {}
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
const unit = (id: string, role: UnitTypeJson['role']): UnitTypeJson => ({
  id,
  role,
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
});

interface Privates {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  meshUnitLoads: Map<string, { glbUrl: string; faction: string; opts: object }>;
  coldUnitTypes: Set<string>;
  scene: THREE.Scene;
}

/**
 * The fixture's one-triangle figure with a man's torso (its two bones take the names a kit rig gives a pelvis and a spine), and its
 * parts marked for blood as `loadMeshUnit` marks a soldier's when Blood is on.
 */
async function template(): Promise<MeshUnitTemplate> {
  const gltf = await parseFixture({ roleName: 'uniform', clipName: ['idle', 'down'] });
  const bones: THREE.Object3D[] = [];
  gltf.scene.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.push(o);
  });
  ['f0_pelvis', 'f0_spine'].forEach((name, k) => {
    const bone = bones[k];
    if (bone === undefined) throw new Error('spec: the fixture has fewer than two bones');
    for (const clip of gltf.animations) for (const t of clip.tracks) if (t.name.startsWith(`${bone.name}.`)) t.name = name + t.name.slice(bone.name.length);
    bone.name = name;
  });
  const built = buildMeshUnitTemplate(gltf, 'enemy');
  expect(addBloodParts(built.root), 'the fixture has a figure that can bleed').not.toBeNull();
  return built;
}

const FIELDED = 'inf_squad';
/** The type a hit rifleman becomes. Loaded from the start, and nobody is of it until the first wound. */
const WOUNDED = 'inf_squad_wounded';
const ORDERED = 'sniper_team';
const CIVILIAN = 'civilians';

async function setUp(o: { blood?: boolean; wounded?: boolean } = {}) {
  const blood = o.blood ?? true;
  seam.compiles.length = 0;
  seam.frame = 0;
  seam.bloodKey = BLOOD_RECORD_KEY;
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const types: Record<string, number> = { [FIELDED]: sim.addUnitType(unit(FIELDED, 'infantry')), [ORDERED]: sim.addUnitType(unit(ORDERED, 'infantry')) };
  types[CIVILIAN] = sim.addUnitType(unit(CIVILIAN, 'infantry'));
  if (o.wounded ?? true) types[WOUNDED] = sim.addUnitType(unit(WOUNDED, 'wounded'));
  const spawn = (id: string, side: number, x: number): number => sim.spawn(types[id], side, fx.from(x), fx.from(11.5));
  spawn(FIELDED, 0, 9.5);
  const renderer = new ThreeRenderer(sim, { ...OPTS, blood });
  const priv = renderer as unknown as Privates;
  for (const id of Object.keys(types)) {
    // Every figure CAN bleed here, the civilians' and with Blood off too, so that what holds the warm back is the rule and not the figure.
    priv.meshUnitTemplates.set(id, [await template()]);
    priv.meshUnitLoads.set(id, { glbUrl: '', faction: id === CIVILIAN ? 'civilian' : 'kdf', opts: {} });
  }
  priv.coldUnitTypes.add(ORDERED);
  renderer.camera.x = 11;
  renderer.camera.y = 11.5;
  renderer.snapshot();
  renderer.snapshot();
  /** One frame; returns what it asked three to build. */
  const frame = (): Compile[] => {
    seam.frame++;
    renderer.frame(1, 16);
    return compiles().filter((c) => c.frame === seam.frame);
  };
  const again = (): void => {
    renderer.snapshot();
    renderer.snapshot();
  };
  return { sim, renderer, priv, spawn, frame, again };
}

afterEach(() => {
  delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
});

describe('GH-3181: the first frame builds what the first wounded man is drawn with', () => {
  it('the frame a wounded man first appears in builds nothing', async () => {
    const g = await setUp();
    const first = g.frame();
    // The player's own type and the wounded type, each cut for blood; the wound ring once.
    expect(first.filter((c) => c.blood > 0).length).toBe(2);
    expect(first.filter((c) => c.ring).length).toBe(1);
    expect(g.frame()).toEqual([]);
    const id = g.spawn(WOUNDED, 0, 11.5);
    g.again();
    expect(g.frame()).toEqual([]);
    expect(g.priv.meshUnitEntities.has(id), 'he is really cloned in that frame').toBe(true);
  });

  it('without the warm that frame builds his stained body (the check can fail)', async () => {
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    const g = await setUp();
    expect(g.frame()).toEqual([]);
    delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
    g.spawn(WOUNDED, 0, 11.5);
    g.again();
    expect(g.frame().filter((c) => c.blood > 0).length).toBe(1);
  });

  it('with Blood off it builds no blood, and still the wound ring', async () => {
    const g = await setUp({ blood: false });
    const first = g.frame();
    expect(first.filter((c) => c.blood > 0)).toEqual([]);
    expect(first.filter((c) => c.ring).length).toBe(1);
    g.spawn(WOUNDED, 0, 11.5);
    g.again();
    expect(g.frame()).toEqual([]);
  });

  it('a mission with no wounded type builds no wound ring', async () => {
    const g = await setUp({ wounded: false });
    const first = g.frame();
    expect(first.filter((c) => c.ring)).toEqual([]);
    expect(first.filter((c) => c.blood > 0).length).toBe(1);
  });

  it('a build-menu type, whose pictures are not decoded, and a civilian, who never bleeds, are left alone', async () => {
    const g = await setUp();
    g.frame();
    // Four soldier types are loaded; two are warmed (the test above counts them): not the cold one, not the civilians.
    expect(compiles().filter((c) => c.blood > 0).length).toBe(2);
    g.priv.coldUnitTypes.delete(ORDERED);
    g.spawn(ORDERED, 0, 12.5);
    g.again();
    // Its first clone warms it, as before this change.
    expect(g.frame().filter((c) => c.blood > 0).length).toBe(1);
  });

  it('programs take no memory: a mission over its graphics memory limit builds them all the same', async () => {
    const g = await setUp();
    const picture = new THREE.Texture({ width: 1024, height: 900 * 192 } as unknown as HTMLImageElement);
    g.priv.scene.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: picture })));
    const first = g.frame();
    expect(g.renderer.soldierWarmReport?.warmed).toEqual([]);
    expect(first.filter((c) => c.blood > 0).length).toBe(2);
    expect(first.filter((c) => c.ring).length).toBe(1);
  });
});
