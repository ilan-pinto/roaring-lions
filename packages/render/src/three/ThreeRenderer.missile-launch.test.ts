/**
 * GH-3095: a team's missile, its muzzle particles and its backblast leave the TUBE, at the tube's height.
 *
 * Every ground missile used to start 6 lift pixels (0.46 m) up whatever launched it, its particles lay on the ground under the mouth,
 * and a squad rig's backblast blew from a guess a quarter tile behind the team's centre. Real renderer, real GLBs (parsed headless),
 * a `fire` event. The expected points are LITERALS, worked out by hand from each file's `rl_fire` (metres, ahead / up / right) with the
 * team at (10.5, 10.5) facing +x: x = 10.5 + ahead / 3, y = 10.5 + right / 3, height = up / 3. Never from the code under test.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import type { EmitterSpec, ParticleSpec } from '../vfx/emitters';
import type { ParticleSystem } from '../vfx/particles';
import type { BuildingMeshTemplate } from './units/mesh-building';
import { MESH_SCALE } from './units/mesh-anim';
import { ThreeRenderer } from './ThreeRenderer';
import type { FirePoints } from './units/fire-points';
import { parseGlbHeadless } from './units/headless-gltf';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import type { MissileModel } from './units/missiles';
import { TEXTURED_INFANTRY_TYPES } from './units/textured-infantry';
import fireMissile from '../../../../data/vfx/fire_missile.json';
import fireMortar from '../../../../data/vfx/fire_mortar.json';
import rpgBackblast from '../../../../data/vfx/rpg_backblast.json';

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
    render(): void {}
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
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};

function makeOpts(room: Pick<RendererOptions, 'viewerSide' | 'versus'> = {}): RendererOptions {
  return {
    ...room,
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

interface Privates {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  missileFx: { missiles: MissileModel[] };
  particleSystem: ParticleSystem;
  emitterLibrary: { byName(id: string): EmitterSpec | undefined };
  flashLights: { spawn(x: number, y: number, baseY: number, spec: { intensity?: number; radius_tiles?: number }): void };
  buildingMeshIdleTemplates: Map<string, BuildingMeshTemplate>;
  fog: Uint8Array;
  updateBuildingMeshes(): void;
  updateCutaway(alpha: number, dtMs: number): void;
  updateMeshUnits(alpha: number, dtMs: number): void;
}

/** One particle layer as it was spawned: whose emitter, which layer of it, where, which way (turns), how high, how strong, how fast. */
interface Puff { emitter: 'launch' | 'backblast'; layer: number; x: number; y: number; dir: number; lift: number; magnitude: number; speed: number; centred: boolean; size: unknown; cone: number | undefined; hot: boolean }

/** The seated Spike team's points (GH-2955, the file not landed yet), given to today's at_team so the squad case is tested now. */
const SEATED_SPIKE: FirePoints = { muzzle: [1.1714, 1.032, 0.4988], backblast: [-0.0243, 1.0265, 0.4966] };

/** What leaves the rear: is it flame, its cone in degrees, its speed against the authored one. The flame, then the two smokes. */
const LEVEL: [hot: boolean, cone: number, speed: number][] = [[true, 22, 1], [false, 40, 1], [false, 30, 1]];
const UPRIGHT: [hot: boolean, cone: number, speed: number][] = [[true, 22, 0.249], [false, 360, 1], [false, 360, 1]];

interface Case { team: string; faction: 'kdf' | 'enemy'; fire?: FirePoints; mouth: [number, number, number]; liftPx: number; rear: [number, number, number]; jets: [hot: boolean, cone: number, speed: number][] }
const CASES: Case[] = [
  { team: 'at_nlos_team', faction: 'kdf', mouth: [10.7951, 10.5579, 0.7008], liftPx: 27.46, rear: [10.6462, 10.5839, 0.1134], jets: UPRIGHT },
  { team: 'atgm_cell', faction: 'enemy', mouth: [10.7446, 10.502, 0.239], liftPx: 9.37, rear: [10.4229, 10.506, 0.2384], jets: LEVEL },
  { team: 'at_team', faction: 'kdf', fire: SEATED_SPIKE, mouth: [10.8905, 10.6663, 0.344], liftPx: 13.48, rear: [10.4919, 10.6655, 0.3422], jets: LEVEL },
];

const TYPE = (id: string, weapon: 'atgm' | 'mortar' = 'atgm'): UnitTypeJson => ({
  id, role: 'at_team',
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
  weapons: [{ id: 'tube', type: weapon, range_tiles: 9, effective_range_tiles: 7.2, accuracy: 0.78,
    penetration: 900, damage: 800, suppression: 60, rof_per_min: 3, min_range_tiles: 1, ...(weapon === 'mortar' && { indirect: true, splash_tiles: 1 }) }],
} as unknown as UnitTypeJson);

function fireEvent(shooter: number, target: number): SimEvent {
  return {
    kind: 'fire', tick: 0, shooter, target, weaponId: 'tube',
    pHit: fx.from(0.5), roll: fx.from(0.4), willHit: true,
    breakdown: {
      accuracy: fx.from(0.5), rangeFalloff: fx.from(1), coverMod: fx.from(1),
      motionMod: fx.from(1), stanceMod: fx.from(1), suppressionMod: fx.from(1),
    },
  } as unknown as SimEvent;
}

/** One shot of `team`, facing +x unless `facing` (turns) says otherwise, at a target on +x: the missile in flight and every particle layer of the two launch emitters. */
async function shoot(team: string, faction: 'kdf' | 'enemy', o: { fire?: FirePoints; weapon?: 'atgm' | 'mortar'; facing?: number; ramp?: boolean; room?: 'seen' | 'hidden'; floors?: number; side?: 0 | 1; leaves?: boolean } = {}) {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  // In a house of tiles 10 and 11 each way the team's own position is the middle of it, (11, 11).
  const at = o.floors === undefined ? 10.5 : 11;
  const side = o.side ?? 0;
  const shooter = sim.spawn(sim.addUnitType(TYPE(team, o.weapon)), side, fx.from(at), fx.from(at));
  const target = sim.spawn(sim.addUnitType(TYPE('digger_crew')), 1 - side, fx.from(16.5), fx.from(10.5));
  if (o.floors !== undefined) {
    const house = sim.addStructureType({ id: 'house', hp_per_tile: 200, height_px: 22, color: 'limestone.3', garrison_slots: 4, floors: o.floors });
    const s = sim.addStructure(house, [10 * 24 + 10, 10 * 24 + 11, 11 * 24 + 10, 11 * 24 + 11]);
    sim.state.garrisonedIn[shooter] = s;
    sim.structures.occupants[s] = 1;
  }
  sim.state.facing[shooter] = fx.from(o.facing ?? 0);
  const r = new ThreeRenderer(sim, makeOpts(o.room ? { versus: true, viewerSide: 1 } : {}));
  if (o.room) vi.spyOn(r as unknown as { isVisible(x: number, y: number): boolean }, 'isVisible').mockReturnValue(o.room === 'seen');
  // One level a tile, climbing along +x: level 4 under the team's centre at x 10.5.
  if (o.ramp) r.setElevation(Uint8Array.from({ length: 24 * 24 }, (_, i) => Math.min(9, Math.max(0, (i % 24) - 6))));
  const p = r as unknown as Privates;
  const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`));
  const template = buildMeshUnitTemplate(gltf, faction, `${team}.glb`, TEXTURED_INFANTRY_TYPES.has(team));
  p.meshUnitTemplates.set(team, [o.fire ? { ...template, fire: o.fire } : template]);
  r.useEmitters([fireMissile, fireMortar, rpgBackblast] as unknown as EmitterSpec[], (key) => (key.startsWith('#') ? key : '#FFB43C'));
  if (o.floors !== undefined) {
    // A plain box 2 tiles high, so the floor of a two-storey house is 1 tile up.
    const root = new THREE.Group();
    root.scale.setScalar(MESH_SCALE);
    const wall = new THREE.MeshStandardMaterial();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(6, 6, 6).translate(0, 3, 0), wall));
    p.buildingMeshIdleTemplates.set('house', { root, materials: [wall], geometries: [] });
  }
  r.snapshot();
  r.snapshot();
  if (o.floors !== undefined) {
    p.updateBuildingMeshes();
    p.fog.fill(0);
    for (let k = 0; k < 30; k++) {
      p.updateMeshUnits(1, 10);
      p.updateCutaway(1, 10);
    }
  }
  p.updateMeshUnits(1, 50);
  const entity = p.meshUnitEntities.get(shooter);
  if (!entity) throw new Error(`${team}: not drawn as a mesh -- the template did not install`);
  const launch = p.emitterLibrary.byName(o.weapon === 'mortar' ? fireMortar.id : 'fire_missile')?.particles ?? [];
  const back = p.emitterLibrary.byName('rpg_backblast')?.particles ?? [];
  const puffs: Puff[] = [];
  vi.spyOn(p.particleSystem, 'spawn').mockImplementation(((spec: ParticleSpec, x: number, y: number, dir: number, magnitude: number,
    _p: number, _l: number, _vx: number, _vy: number, _det: unknown, speed: number | undefined, lift: number | undefined, centred: boolean | undefined) => {
    const rest = { x, y, dir: ((dir % 1) + 1) % 1, lift: lift ?? 0, magnitude, speed: speed ?? 1, centred: centred === true, size: spec.size_px, cone: spec.cone_deg, hot: spec.additive === true };
    // A softened core is a copy of its layer: known by the lifetime it still shares with it.
    const a = launch.findIndex((l) => l.lifetime_ms === spec.lifetime_ms);
    const b = back.findIndex((l) => l.lifetime_ms === spec.lifetime_ms);
    if (a >= 0) puffs.push({ emitter: 'launch', layer: a, ...rest });
    if (b >= 0) puffs.push({ emitter: 'backblast', layer: b, ...rest });
  }) as never);
  const bursts: string[] = [];
  vi.spyOn(r as unknown as { spawnNamedBurst(id: string): void }, 'spawnNamedBurst').mockImplementation((id) => void bursts.push(id));
  const drawn = entity.root.position.clone();
  if (o.leaves) sim.state.garrisonedIn[shooter] = -1; // out of the house since the last frame
  const lights: { baseY: number; intensity?: number; radius?: number }[] = [];
  vi.spyOn(p.flashLights, 'spawn').mockImplementation((_x, _y, baseY, spec) => void lights.push({ baseY, intensity: spec.intensity, radius: spec.radius_tiles }));
  r.onEvents([fireEvent(shooter, target)]);
  const missiles = p.missileFx.missiles;
  r.dispose();
  return { missiles, puffs, bursts, entity, drawn, lights, layers: { launch: launch.length, back: back.length } };
}

describe.each(CASES)('$team: the launch leaves the tube (GH-3095)', ({ team, faction, fire, mouth, liftPx, rear, jets }) => {
  it('the missile starts at the mouth, at its height', async () => {
    const { missiles } = await shoot(team, faction, { fire });
    expect(missiles.length).toBe(1);
    expect(missiles[0].sx).toBeCloseTo(mouth[0], 3);
    expect(missiles[0].sy).toBeCloseTo(mouth[1], 3);
    expect(missiles[0].launchLiftPx).toBeCloseTo(liftPx, 1);
    expect(missiles[0].impactLiftPx, 'where it lands is not the tube\'s business').toBe(6);
  });

  it('the hot core stands at the mouth, blowing forward; the dust ring stays on the ground under it', async () => {
    const { puffs } = await shoot(team, faction, { fire });
    const launch = puffs.filter((q) => q.emitter === 'launch');
    expect(launch.map((q) => q.layer)).toEqual([0, 1, 2]);
    for (const q of [launch[0], launch[2]]) {
      expect(q.x).toBeCloseTo(mouth[0], 3);
      expect(q.y).toBeCloseTo(mouth[1], 3);
      expect(q.dir).toBeCloseTo(0, 6);
      expect(q.speed).toBe(1);
    }
    expect(launch[0].lift, 'the hot core').toBeCloseTo(mouth[2], 3);
    expect(launch[2].lift, 'the dust ring').toBe(0);
    expect(launch.map((q) => q.centred), 'the core on the mouth, the smoke on the rear, the dust standing on the ground').toEqual([true, true, false]);
  });

  it('everything thrown backwards leaves the rear, once: the launch smoke and one backblast', async () => {
    const { puffs, layers } = await shoot(team, faction, { fire });
    const back = puffs.filter((q) => q.emitter === 'backblast');
    expect(layers.back).toBeGreaterThan(0);
    expect(back.length, 'each layer once: the measured rear replaces the guess, it does not join it').toBe(layers.back);
    for (const q of [...back, puffs.filter((x) => x.emitter === 'launch')[1]]) {
      expect(q.x).toBeCloseTo(rear[0], 3);
      expect(q.y).toBeCloseTo(rear[1], 3);
      expect(q.lift).toBeCloseTo(rear[2], 3);
      expect(q.dir).toBeCloseTo(0.5, 6);
    }
    expect(back.every((q) => q.centred)).toBe(true);
    for (const q of back) expect(q.magnitude, 'a soft launch: 0.7 of the RPG').toBeCloseTo(0.28, 6);
  });

  it('the flame leaves as level as the tube is; the smoke in a jet behind a level tube, all round under an upright one', async () => {
    const { puffs } = await shoot(team, faction, { fire });
    const rearward = puffs.filter((q) => q.emitter === 'backblast' || q.layer === 1);
    expect(rearward.map((q) => [q.hot, q.cone, Number(q.speed.toFixed(3))])).toEqual(jets);
  });
});

describe('the tube turns with the team and stands on its ground (GH-3095)', () => {
  it('facing +y with the target on +x: the points turn with the TEAM, not with the target', async () => {
    const { missiles, puffs } = await shoot('at_nlos_team', 'kdf', { facing: 0.25 });
    expect(missiles[0].sx).toBeCloseTo(10.4421, 3);
    expect(missiles[0].sy).toBeCloseTo(10.7951, 3);
    for (const q of puffs.filter((x) => x.emitter === 'backblast')) {
      expect(q.x).toBeCloseTo(10.4161, 3);
      expect(q.y).toBeCloseTo(10.6462, 3);
      expect(q.dir).toBeCloseTo(0.75, 6);
    }
  });

  it('on a slope the height is measured from the ground the team stands on', async () => {
    // One level is 0.255155 world units; the mouth is 0.2951 tile up the slope, the rear 0.1462.
    const { missiles, puffs } = await shoot('at_nlos_team', 'kdf', { ramp: true });
    expect(missiles[0].launchLiftPx).toBeCloseTo(24.51, 1);
    expect(puffs.filter((x) => x.emitter === 'launch')[0].lift).toBeCloseTo(0.7008 - 0.0753, 3);
    for (const q of puffs.filter((x) => x.emitter === 'backblast')) expect(q.lift).toBeCloseTo(0.1134 - 0.0373, 3);
  });

  it('a tube the seat cannot see in a versus room gives nothing away, and one it sees does draw', async () => {
    const hidden = await shoot('at_nlos_team', 'kdf', { room: 'hidden' });
    expect(hidden.puffs.length + hidden.missiles.length).toBe(0);
    const seen = await shoot('at_nlos_team', 'kdf', { room: 'seen' });
    expect(seen.puffs.length).toBeGreaterThan(0);
    expect(seen.missiles.length).toBe(1);
  });
});

describe('what GH-3095 leaves alone', () => {
  it('a launcher team with no rl_fire (rpg_team) keeps its fixed height, ground particles and the guessed backblast', async () => {
    const { missiles, puffs, layers } = await shoot('rpg_team', 'enemy');
    expect(missiles[0].launchLiftPx).toBe(6);
    const launch = puffs.filter((q) => q.emitter === 'launch');
    expect(launch.map((q) => q.lift)).toEqual([0, 0, 0]);
    expect(puffs.some((q) => q.centred)).toBe(false);
    expect(launch.map((q) => [q.x, q.y]), 'all three where they always were, the smoke too').toEqual(Array(3).fill([launch[0].x, launch[0].y]));
    const back = puffs.filter((q) => q.emitter === 'backblast');
    expect(back.length).toBe(layers.back);
    for (const q of back) {
      expect(q.x).toBeCloseTo(10.25, 3);
      expect(q.y).toBeCloseTo(10.5, 3);
      expect(q.lift).toBe(0);
      expect(q.magnitude).toBeCloseTo(0.4, 6);
    }
  });

  it('a mortar with a measured muzzle (mortar_crew) throws no missile and its particles stay on the ground', async () => {
    const { missiles, puffs, layers } = await shoot('mortar_crew', 'enemy', { weapon: 'mortar' });
    expect(missiles.length).toBe(0);
    expect(layers.launch, 'the mortar has an emitter to look at').toBeGreaterThan(0);
    expect(puffs.length).toBe(layers.launch);
    for (const q of puffs) {
      expect(q.x, 'at the measured muzzle').toBeCloseTo(10.8731, 3);
      expect(q.lift).toBe(0);
    }
  });

  it('the baseplate dust stays with the tripod mortar and does not come to the squad one', async () => {
    expect((await shoot('mortar_crew', 'enemy', { weapon: 'mortar' })).bursts).toEqual(['mortar_base_dust']);
    expect((await shoot('mortar_team', 'kdf', { weapon: 'mortar' })).bursts).toEqual([]);
  });
});

describe('the launch flash (GH-3095; the lead, 23 Dec: 0.3 for the NLOS, Spike and Kornet teams)', () => {
  /** Today's files, by hand: the core 8 to 12 px, the launch light 1.0 over 3 tiles, the backblast light 0.8 over 2.5. */
  const FULL = { core: [8, 12], launch: 1.0, back: 0.8 };
  const SOFT = { core: [2.4, 3.6], launch: 0.3, back: 0.24 };
  it.each([
    ['at_nlos_team', 'kdf', undefined, SOFT],
    ['atgm_cell', 'enemy', undefined, SOFT],
    ['at_team', 'kdf', SEATED_SPIKE, SOFT],
    ['at_team', 'kdf', undefined, SOFT],
    ['rpg_team', 'enemy', undefined, FULL],
    ['recoilless_team', 'enemy', undefined, FULL],
    ['manpad_team', 'enemy', undefined, FULL],
    ['inf_grenadier', 'kdf', undefined, FULL],
  ] as const)('%s', async (team, faction, fire, want) => {
    const { puffs, lights } = await shoot(team, faction, { fire });
    const launch = puffs.filter((q) => q.emitter === 'launch');
    const near = (v: readonly number[]) => v.map((x) => expect.closeTo(x, 6));
    expect(launch[0].size, 'the hot core').toEqual(near(want.core));
    expect([launch[1].size, launch[2].size], 'the smoke and the dust are not the flash').toEqual([fireMissile.particles[1].size_px, fireMissile.particles[2].size_px]);
    expect(puffs.filter((q) => q.emitter === 'backblast').map((q) => q.size)).toEqual(rpgBackblast.particles.map((l) => l.size_px));
    expect([...lights].sort((a, b) => b.radius! - a.radius!), 'the launch light, then the backblast\'s, as wide as before').toEqual([
      { baseY: 0, intensity: expect.closeTo(want.launch, 6), radius: 3 },
      { baseY: 0, intensity: expect.closeTo(want.back, 6), radius: 2.5 },
    ]);
  });

  it('is the missile\'s alone: the Kornet cell\'s file firing a mortar flashes as before', async () => {
    const { lights } = await shoot('atgm_cell', 'enemy', { weapon: 'mortar' });
    expect(lights.map((l) => l.intensity)).toEqual([0.9]);
  });
});

describe('a missile fired from inside a building starts where the team is drawn (GH-3097)', () => {
  /** One tile in lift pixels: 1 / 0.0255155. */
  const PX = 39.1919;

  it.each([[1, 0], [2, 1]])('a house of %i floor(s): the seated Spike\'s missile, core, smoke and backblast stand on floor height %f', async (floors, up) => {
    const { missiles, puffs, drawn, lights } = await shoot('at_team', 'kdf', { fire: SEATED_SPIKE, floors });
    expect(drawn.y, 'the team is drawn on that floor').toBeCloseTo(up, 3);
    expect(Math.hypot(drawn.x - 11, drawn.z - 11), 'at its own place, not in the middle').toBeGreaterThan(0.2);
    // Mouth (0.3905 ahead, 0.1663 right, 0.344 up) and rear (-0.0081, 0.1655, 0.3422), in tiles, from where it is drawn.
    expect(missiles[0].sx).toBeCloseTo(drawn.x + 0.3905, 3);
    expect(missiles[0].sy).toBeCloseTo(drawn.z + 0.1663, 3);
    expect(missiles[0].launchLiftPx).toBeCloseTo((up + 0.344) * PX, 1);
    const [core, smoke, dust] = puffs.filter((q) => q.emitter === 'launch');
    expect([core.x, core.y, core.lift]).toEqual([expect.closeTo(drawn.x + 0.3905, 3), expect.closeTo(drawn.z + 0.1663, 3), expect.closeTo(up + 0.344, 3)]);
    expect(dust.lift, 'the dust ring lies on the floor').toBeCloseTo(up, 3);
    const back = puffs.filter((q) => q.emitter === 'backblast');
    expect(back.length).toBeGreaterThan(0);
    for (const q of [smoke, ...back]) {
      expect([q.x, q.y, q.lift]).toEqual([expect.closeTo(drawn.x - 0.0081, 3), expect.closeTo(drawn.z + 0.1655, 3), expect.closeTo(up + 0.3422, 3)]);
    }
    expect(lights.length).toBe(2);
    for (const l of lights) expect(l.baseY, 'both lights stand over the floor').toBeCloseTo(up, 3);
  });

  it('a launcher whose file measures no tube keeps its old offsets, from where it is drawn and on that floor', async () => {
    const { missiles, puffs, drawn, lights } = await shoot('rpg_team', 'enemy', { floors: 2 });
    expect(drawn.y).toBeCloseTo(1, 3);
    expect(missiles[0].sx).toBeCloseTo(drawn.x + 0.4, 3);
    expect(missiles[0].sy).toBeCloseTo(drawn.z, 3);
    expect(missiles[0].launchLiftPx).toBeCloseTo(6 + PX, 1);
    for (const q of puffs.filter((x) => x.emitter === 'launch')) expect([q.lift, q.centred]).toEqual([expect.closeTo(1, 3), false]);
    const back = puffs.filter((q) => q.emitter === 'backblast');
    expect(back.length).toBeGreaterThan(0);
    for (const q of back) {
      // A quarter tile behind, on the line from (11, 11) to the target at (16.5, 10.5): (-0.249, +0.0226).
      expect(q.x).toBeCloseTo(drawn.x - 0.249, 3);
      expect(q.y).toBeCloseTo(drawn.z + 0.0226, 3);
      expect([q.lift, q.centred]).toEqual([expect.closeTo(1, 3), false]);
    }
    for (const l of lights) expect(l.baseY).toBeCloseTo(1, 3);
  });

  it('an enemy team in a building the seat does not see into still fires from the building\'s middle, on the ground', async () => {
    const { missiles, drawn } = await shoot('at_team', 'kdf', { fire: SEATED_SPIKE, floors: 2, side: 1 });
    expect([drawn.x, drawn.y, drawn.z]).toEqual([11, 0, 11]);
    expect(missiles.length).toBe(1);
    expect(missiles[0].sx).toBeCloseTo(11.3905, 3);
    expect(missiles[0].launchLiftPx).toBeCloseTo(13.48, 1);
  });

  /** The seated Spike with its tube's ends as the standing crew carries it: mouth (1.204, 1.544, 0.469) m, rear (0.006, 1.513, 0.541) m. */
  const BOTH: FirePoints = { ...SEATED_SPIKE, standing: { muzzle: [1.204, 1.544, 0.469], backblast: [0.006, 1.513, 0.541] } };

  it('a crew that measures its tube standing too launches from there in a building, where it never kneels', async () => {
    const { missiles, puffs, drawn } = await shoot('at_team', 'kdf', { fire: BOTH, floors: 2 });
    expect(missiles[0].sx).toBeCloseTo(drawn.x + 0.4013, 3);
    expect(missiles[0].sy).toBeCloseTo(drawn.z + 0.1563, 3);
    expect(missiles[0].launchLiftPx).toBeCloseTo((1 + 0.5147) * PX, 1);
    const back = puffs.filter((q) => q.emitter === 'backblast');
    expect(back.length).toBeGreaterThan(0);
    for (const q of back) expect([q.x, q.y, q.lift]).toEqual([expect.closeTo(drawn.x + 0.002, 3), expect.closeTo(drawn.z + 0.1803, 3), expect.closeTo(1.5043, 3)]);
  });

  it('and from its seat in the open', async () => {
    const { missiles } = await shoot('at_team', 'kdf', { fire: BOTH });
    expect(missiles[0].sx).toBeCloseTo(10.8905, 3);
    expect(missiles[0].launchLiftPx).toBeCloseTo(13.48, 1);
  });

  it('a team that has left the house since the last frame fires from where it is, not from its old room', async () => {
    const { missiles, drawn } = await shoot('at_team', 'kdf', { fire: SEATED_SPIKE, floors: 2, leaves: true });
    expect(drawn.y).toBeCloseTo(1, 3);
    expect(missiles[0].sx).toBeCloseTo(11.3905, 3);
    expect(missiles[0].launchLiftPx).toBeCloseTo(13.48, 1);
  });

  it('a mortar in the same house is as it was', async () => {
    const { bursts, puffs } = await shoot('mortar_crew', 'enemy', { weapon: 'mortar', floors: 2 });
    expect(bursts).toEqual(['mortar_base_dust']);
    for (const q of puffs) expect(q.lift).toBe(0);
  });
});
