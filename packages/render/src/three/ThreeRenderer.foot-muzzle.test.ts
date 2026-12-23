/**
 * GH-3083: a foot soldier's shot leaves his own rifle, not the squad's centre.
 *
 * Real renderer, the real shipped GLBs (parsed headless), a `fire` event at a Rifle Squad and at Sarim Rifles. The expected point is worked
 * out HERE from the bone's own world matrix and a LITERAL tip (bone-local metres, measured off `art/meshes/<id>.glb` by
 * `tools/src/perf/muzzle-weapon-probe.mts`, which shares no code with `footMuzzleWorld`): never from the function under test.
 * Red-first: the old origin (the unit's centre plus 0.4 tile along its bearing, on the ground) fails every assertion on the point.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { parseGlbHeadless } from './units/headless-gltf';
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
  bolts: { sx: number; sy: number; muzzleLiftPx?: number; kind: string }[];
}

/** Bone-local rifle tips, metres, literal (see the header). */
const TIPS: Record<string, Record<string, readonly [number, number, number]>> = {
  inf_squad: { f0: [0.1974, -0.5774, -0.5115], f1: [0.2021, -0.5604, -0.5237], f2: [0.2155, -0.5346, -0.5582] },
  sarim_rifles: { sar0: [0.8563, 0.0678, 0.2187], sar1: [0.8563, 0.0678, 0.2187], sar2: [0.8563, 0.0678, 0.2187] },
};
const FACTION = { inf_squad: 'kdf', sarim_rifles: 'enemy' } as const;
type Team = keyof typeof FACTION;

const TYPE = (id: string): UnitTypeJson => ({
  id,
  role: 'infantry',
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
});

function fireEvent(shooter: number, target: number): SimEvent {
  return {
    kind: 'fire', tick: 0, shooter, target, weaponId: 'rifle',
    pHit: fx.from(0.5), roll: fx.from(0.4), willHit: true,
    breakdown: {
      accuracy: fx.from(0.5), rangeFalloff: fx.from(1), coverMod: fx.from(1),
      motionMod: fx.from(1), stanceMod: fx.from(1), suppressionMod: fx.from(1),
    },
  } as unknown as SimEvent;
}

async function setUp(team: Team) {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const shooter = sim.spawn(sim.addUnitType(TYPE(team)), 0, fx.from(10.5), fx.from(10.5));
  const target = sim.spawn(sim.addUnitType(TYPE('digger_crew')), 1, fx.from(10.5), fx.from(5.5));
  const r = new ThreeRenderer(sim, makeOpts());
  const p = r as unknown as Privates;
  const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`));
  p.meshUnitTemplates.set(team, [buildMeshUnitTemplate(gltf, FACTION[team], `${team}.glb`, TEXTURED_INFANTRY_TYPES.has(team))]);
  r.snapshot();
  r.snapshot();
  (r as unknown as { updateMeshUnits(a: number, dt: number): void }).updateMeshUnits(1, 50);
  const entity = p.meshUnitEntities.get(shooter);
  if (!entity?.squad) throw new Error(`${team}: no squad rig -- the template did not install`);
  // The last render refreshes every bone's world matrix; the faked renderer here draws nothing, so do what it would.
  entity.root.updateWorldMatrix(true, true);
  return { sim, r, p, shooter, target, squad: entity.squad, entity };
}

for (const team of ['inf_squad', 'sarim_rifles'] as const) {
  describe(`${team}: the shot leaves the rifle of the man who recoils (GH-3083)`, () => {
    it('the round starts at the own tip of the man who shoots, at a real height, not at the squad centre', async () => {
      const { r, p, shooter, target, squad } = await setUp(team);
      r.onEvents([fireEvent(shooter, target)]);
      const shooters = squad.figures.filter((f) => f.kicks.length === 1);
      expect(shooters.length, 'exactly one man takes the shot').toBe(1);
      const fig = shooters[0];
      const bone = fig.weapon;
      expect(bone, 'his weapon bone is found').toBeTruthy();
      const expected = new THREE.Vector3(...TIPS[team][fig.prefix]).applyMatrix4((bone as THREE.Bone).matrixWorld);
      expect(p.bolts.length).toBeGreaterThan(0);
      const round = p.bolts[0];
      expect(round.sx).toBeCloseTo(expected.x, 3);
      expect(round.sy).toBeCloseTo(expected.z, 3);
      // A rifle is well above the ground: the round carries a real lift over its kind's base lift.
      expect(round.muzzleLiftPx ?? 0).toBeGreaterThan(0);
      r.dispose();
    });

    it('the men take turns: consecutive shots leave consecutive men, each from his own rifle', async () => {
      const { r, p, shooter, target, squad } = await setUp(team);
      const starts: string[] = [];
      for (let k = 0; k < squad.figures.length; k++) {
        const before = p.bolts.length;
        const kicksBefore = squad.figures.map((f) => f.kicks.length);
        r.onEvents([fireEvent(shooter, target)]);
        const fig = squad.figures.find((f, i) => f.kicks.length === kicksBefore[i] + 1 && !starts.includes(f.prefix));
        expect(fig, `shot ${k} belongs to a man who has not shot yet`).toBeTruthy();
        const expected = new THREE.Vector3(...TIPS[team][(fig as { prefix: string }).prefix]).applyMatrix4(((fig as { weapon: THREE.Bone }).weapon).matrixWorld);
        expect(p.bolts[before].sx).toBeCloseTo(expected.x, 3);
        expect(p.bolts[before].sy).toBeCloseTo(expected.z, 3);
        starts.push((fig as { prefix: string }).prefix);
      }
      expect(new Set(starts).size, 'every man shot once').toBe(squad.figures.length);
      r.dispose();
    });

    it('a bone matrix that is not believable (never refreshed: far from the unit) falls back to the old origin', async () => {
      const { r, p, shooter, target, squad } = await setUp(team);
      for (const f of squad.figures) (f.weapon as THREE.Bone).matrixWorld.makeTranslation(100, 0, 100);
      r.onEvents([fireEvent(shooter, target)]);
      const round = p.bolts[0];
      expect(Math.hypot(round.sx - 10.5, round.sy - 10.5), 'the old origin: the unit centre plus 0.4 tile').toBeLessThan(0.6);
      r.dispose();
    });
  });
}
