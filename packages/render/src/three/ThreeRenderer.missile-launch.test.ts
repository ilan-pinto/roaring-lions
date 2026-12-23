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
import { describe, expect, it, vi } from 'vitest';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import type { EmitterSpec } from '../vfx/emitters';
import type { ParticleSystem } from '../vfx/particles';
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

interface Privates {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  missileFx: { missiles: MissileModel[] };
  particleSystem: ParticleSystem;
  emitterLibrary: { byName(id: string): EmitterSpec | undefined };
}

/** One particle layer as it was spawned: whose emitter, which layer of it, where, how high, how strong. */
interface Puff { emitter: 'launch' | 'backblast'; layer: number; x: number; y: number; lift: number; magnitude: number }

/** The seated Spike team's points (GH-2955, the file not landed yet), given to today's at_team so the squad case is tested now. */
const SEATED_SPIKE: FirePoints = { muzzle: [1.1714, 1.032, 0.4988], backblast: [-0.0243, 1.0265, 0.4966] };

interface Case { team: string; faction: 'kdf' | 'enemy'; fire?: FirePoints; mouth: [number, number, number]; liftPx: number; rear: [number, number, number] }
const CASES: Case[] = [
  { team: 'at_nlos_team', faction: 'kdf', mouth: [10.7951, 10.5579, 0.7008], liftPx: 27.46, rear: [10.6462, 10.5839, 0.1134] },
  { team: 'atgm_cell', faction: 'enemy', mouth: [10.7446, 10.502, 0.239], liftPx: 9.37, rear: [10.4229, 10.506, 0.2384] },
  { team: 'at_team', faction: 'kdf', fire: SEATED_SPIKE, mouth: [10.8905, 10.6663, 0.344], liftPx: 13.48, rear: [10.4919, 10.6655, 0.3422] },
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

/** One shot of `team` toward +x: the missile in flight and every particle layer of the two launch emitters. */
async function shoot(team: string, faction: 'kdf' | 'enemy', o: { fire?: FirePoints; weapon?: 'atgm' | 'mortar' } = {}) {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const shooter = sim.spawn(sim.addUnitType(TYPE(team, o.weapon)), 0, fx.from(10.5), fx.from(10.5));
  const target = sim.spawn(sim.addUnitType(TYPE('digger_crew')), 1, fx.from(16.5), fx.from(10.5));
  sim.state.facing[shooter] = 0;
  const r = new ThreeRenderer(sim, makeOpts());
  const p = r as unknown as Privates;
  const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`));
  const template = buildMeshUnitTemplate(gltf, faction, `${team}.glb`, TEXTURED_INFANTRY_TYPES.has(team));
  p.meshUnitTemplates.set(team, [o.fire ? { ...template, fire: o.fire } : template]);
  r.useEmitters([fireMissile, fireMortar, rpgBackblast] as unknown as EmitterSpec[], (key) => (key.startsWith('#') ? key : '#FFB43C'));
  r.snapshot();
  r.snapshot();
  (r as unknown as { updateMeshUnits(a: number, dt: number): void }).updateMeshUnits(1, 50);
  const entity = p.meshUnitEntities.get(shooter);
  if (!entity) throw new Error(`${team}: not drawn as a mesh -- the template did not install`);
  const launch = p.emitterLibrary.byName(o.weapon === 'mortar' ? fireMortar.id : 'fire_missile')?.particles ?? [];
  const back = p.emitterLibrary.byName('rpg_backblast')?.particles ?? [];
  const puffs: Puff[] = [];
  vi.spyOn(p.particleSystem, 'spawn').mockImplementation(((spec: never, x: number, y: number, _d: number, magnitude: number,
    _p: number, _l: number, _vx: number, _vy: number, _det: unknown, _s: number, lift: number | undefined) => {
    const a = launch.indexOf(spec);
    const b = back.indexOf(spec);
    if (a >= 0) puffs.push({ emitter: 'launch', layer: a, x, y, lift: lift ?? 0, magnitude });
    if (b >= 0) puffs.push({ emitter: 'backblast', layer: b, x, y, lift: lift ?? 0, magnitude });
  }) as never);
  r.onEvents([fireEvent(shooter, target)]);
  const missiles = p.missileFx.missiles;
  r.dispose();
  return { missiles, puffs, entity, layers: { launch: launch.length, back: back.length } };
}

describe.each(CASES)('$team: the launch leaves the tube (GH-3095)', ({ team, faction, fire, mouth, liftPx, rear }) => {
  it('the missile starts at the mouth, at its height', async () => {
    const { missiles } = await shoot(team, faction, { fire });
    expect(missiles.length).toBe(1);
    expect(missiles[0].sx).toBeCloseTo(mouth[0], 3);
    expect(missiles[0].sy).toBeCloseTo(mouth[1], 3);
    expect(missiles[0].launchLiftPx).toBeCloseTo(liftPx, 1);
    expect(missiles[0].impactLiftPx, 'where it lands is not the tube\'s business').toBe(6);
  });

  it('the flash and the smoke stand at the mouth; the dust ring stays on the ground under it', async () => {
    const { puffs } = await shoot(team, faction, { fire });
    const launch = puffs.filter((q) => q.emitter === 'launch');
    expect(launch.map((q) => q.layer)).toEqual([0, 1, 2]);
    for (const q of launch) {
      expect(q.x).toBeCloseTo(mouth[0], 3);
      expect(q.y).toBeCloseTo(mouth[1], 3);
    }
    expect(launch[0].lift, 'the hot core').toBeCloseTo(mouth[2], 3);
    expect(launch[1].lift, 'the smoke').toBeCloseTo(mouth[2], 3);
    expect(launch[2].lift, 'the dust ring').toBe(0);
  });

  it('one backblast, out of the tube\'s rear, at its height', async () => {
    const { puffs, layers } = await shoot(team, faction, { fire });
    const back = puffs.filter((q) => q.emitter === 'backblast');
    expect(layers.back).toBeGreaterThan(0);
    expect(back.length, 'each layer once: the measured rear replaces the guess, it does not join it').toBe(layers.back);
    for (const q of back) {
      expect(q.x).toBeCloseTo(rear[0], 3);
      expect(q.y).toBeCloseTo(rear[1], 3);
      expect(q.lift).toBeCloseTo(rear[2], 3);
    }
  });
});

describe('what GH-3095 leaves alone', () => {
  it('a launcher team with no rl_fire (rpg_team) keeps its fixed height, ground particles and the guessed backblast', async () => {
    const { missiles, puffs, layers } = await shoot('rpg_team', 'enemy');
    expect(missiles[0].launchLiftPx).toBe(6);
    expect(puffs.filter((q) => q.emitter === 'launch').map((q) => q.lift)).toEqual([0, 0, 0]);
    const back = puffs.filter((q) => q.emitter === 'backblast');
    expect(back.length).toBe(layers.back);
    for (const q of back) {
      expect(q.x).toBeCloseTo(10.25, 3);
      expect(q.y).toBeCloseTo(10.5, 3);
      expect(q.lift).toBe(0);
      expect(q.magnitude).toBeCloseTo(0.4, 6);
    }
  });

  it('a crew weapon keeps its own, smaller backblast strength; a squad\'s launcher keeps its own', async () => {
    const strength = async (team: string, faction: 'kdf' | 'enemy', fire?: FirePoints): Promise<number> =>
      (await shoot(team, faction, { fire })).puffs.filter((q) => q.emitter === 'backblast')[0].magnitude;
    expect(await strength('atgm_cell', 'enemy')).toBeCloseTo(0.28, 6);
    expect(await strength('at_nlos_team', 'kdf')).toBeCloseTo(0.28, 6);
    expect(await strength('at_team', 'kdf', SEATED_SPIKE)).toBeCloseTo(0.4, 6);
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
});
