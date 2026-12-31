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
import { footBarrelError } from './units/foot-muzzle';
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
/** Bone-local barrel directions (butt to tip), literal, from `muzzle-weapon-probe.mts` output (tip minus butt, normalised). */
const AXES: Record<string, Record<string, readonly [number, number, number]>> = {
  // f1 and f2 probed again on GH-2961's file, which took their sleeves off the weapon bone: see `foot-muzzle.ts`.
  inf_squad: { f0: [0.3116, -0.7176, -0.6229], f1: [0.3201, -0.6987, -0.6398], f2: [0.337, -0.658, -0.6734] },
  sarim_rifles: { sar0: [0.9634, 0.1409, 0.2282], sar1: [0.9634, 0.1409, 0.2282], sar2: [0.9634, 0.1409, 0.2282] },
};
/** Bone-local butt (rearmost vertex of the rifle), literal, same probe: the second measured point, so the barrel line is tip - butt and not a bone axis. */
const BUTTS: Record<string, Record<string, readonly [number, number, number]>> = {
  inf_squad: { f0: [-0.0581, 0.0109, -0.0008], f1: [-0.0587, 0.0088, -0.0025], f2: [-0.0661, 0.0154, 0.0047] },
  sarim_rifles: { sar0: [0.0009, -0.0573, 0.0161], sar1: [0.0009, -0.0573, 0.0161], sar2: [0.0009, -0.0573, 0.0161] },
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

/**
 * Pose one man's weapon bone by hand: his rifle points along world bearing `deg` (0 = +x tile, 90 = -y tile... see `compose`), his tip
 * lands at the unit's centre plus `spread` so the believability guard holds. The renderer reads exactly this matrix at fire time.
 */
function aim(bone: THREE.Bone, tip: readonly [number, number, number], axis: readonly [number, number, number], towardX: number, towardZ: number, cx: number, cz: number, spread: number): void {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...axis).normalize(), new THREE.Vector3(towardX, 0, towardZ).normalize());
  const rotatedTip = new THREE.Vector3(...tip).applyQuaternion(q);
  bone.matrixWorld.compose(new THREE.Vector3(cx + spread - rotatedTip.x, 1 - rotatedTip.y, cz - rotatedTip.z), q, new THREE.Vector3(1, 1, 1));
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

    it('the angle is read from the rifle itself: it equals the line from butt to tip, worked out from two literal points, in the real pose', async () => {
      const { sim, squad, shooter, target } = await setUp(team);
      const tx = fx.toNumber(sim.state.posX[target]);
      const ty = fx.toNumber(sim.state.posY[target]);
      // put each man's rifle in a different, known direction by turning his real bone about the vertical, then compare
      squad.figures.forEach((f, i) => {
        const bone = f.weapon as THREE.Bone;
        bone.matrixWorld.premultiply(new THREE.Matrix4().makeRotationY(((i * 70 + 20) * Math.PI) / 180));
        // keep the tip believable: shift the rotated bone so its tip is back at the unit centre
        const tipW = new THREE.Vector3(...TIPS[team][f.prefix]).applyMatrix4(bone.matrixWorld);
        bone.matrixWorld.premultiply(new THREE.Matrix4().makeTranslation(10.5 - tipW.x, 0, 10.5 - tipW.z));
      });
      squad.figures.forEach((f) => {
        const bone = f.weapon as THREE.Bone;
        const tip = new THREE.Vector3(...TIPS[team][f.prefix]).applyMatrix4(bone.matrixWorld);
        const butt = new THREE.Vector3(...BUTTS[team][f.prefix]).applyMatrix4(bone.matrixWorld);
        const bx = tip.x - butt.x;
        const bz = tip.z - butt.z;
        const dx = tx - tip.x;
        const dz = ty - tip.z;
        const expected = Math.abs(Math.atan2(bx * dz - bz * dx, bx * dx + bz * dz));
        const got = footBarrelError(f, tx, ty, fx.toNumber(sim.state.posX[shooter]), fx.toNumber(sim.state.posY[shooter]));
        expect(got, `${f.prefix} is believable`).not.toBeNull();
        expect(Math.abs((got as number) - expected) * (180 / Math.PI), `${f.prefix}: the table axis and the two-point barrel agree to 1 degree`).toBeLessThan(1);
      });
      void shooter;
    });

    it('the men who bear take turns, each from his own rifle, and the man 120 degrees off never shoots', async () => {
      const { r, p, shooter, target, squad } = await setUp(team);
      // target is straight up the -y lane from the shooter: world direction (0, 0, -1). Men 0 and 1 point at it (one 15 degrees off);
      // man 2 points 120 degrees off (a vector 120 degrees round from (0,0,-1)).
      const toward = [[0, -1], [Math.sin((15 * Math.PI) / 180), -Math.cos((15 * Math.PI) / 180)], [Math.sin((120 * Math.PI) / 180), -Math.cos((120 * Math.PI) / 180)]];
      squad.figures.forEach((f, i) => aim(f.weapon as THREE.Bone, TIPS[team][f.prefix], AXES[team][f.prefix], toward[i][0], toward[i][1], 10.5, 10.5, 0.15 * i));
      const shotBy: number[] = [];
      for (let k = 0; k < 8; k++) {
        const before = p.bolts.length;
        const kicksBefore = squad.figures.map((f) => f.kicks.length);
        r.onEvents([fireEvent(shooter, target)]);
        const who = squad.figures.map((f, i) => (f.kicks.length === kicksBefore[i] + 1 ? i : -1)).filter((i) => i >= 0);
        expect(who.length, `shot ${k}: exactly one man recoils`).toBe(1);
        const fig = squad.figures[who[0]];
        // the recoil man and the muzzle man are one man: the round starts at HIS tip
        const expected = new THREE.Vector3(...TIPS[team][fig.prefix]).applyMatrix4((fig.weapon as THREE.Bone).matrixWorld);
        expect(p.bolts[before].sx).toBeCloseTo(expected.x, 3);
        expect(p.bolts[before].sy).toBeCloseTo(expected.z, 3);
        shotBy.push(who[0]);
      }
      expect(shotBy, 'man 2, whose rifle is 120 degrees off, never shoots').not.toContain(2);
      expect(new Set(shotBy), 'men 0 and 1, who bear, both shoot').toEqual(new Set([0, 1]));
      for (let k = 1; k < shotBy.length; k++) expect(shotBy[k], 'and they take turns').not.toBe(shotBy[k - 1]);
      r.dispose();
    });

    it('when nobody bears, the man whose rifle comes closest takes every shot', async () => {
      const { r, p, shooter, target, squad } = await setUp(team);
      const deg = [150, 100, 170].map((d) => (d * Math.PI) / 180);
      squad.figures.forEach((f, i) => aim(f.weapon as THREE.Bone, TIPS[team][f.prefix], AXES[team][f.prefix], Math.sin(deg[i]), -Math.cos(deg[i]), 10.5, 10.5, 0.15 * i));
      for (let k = 0; k < 5; k++) {
        const before = p.bolts.length;
        r.onEvents([fireEvent(shooter, target)]);
        const expected = new THREE.Vector3(...TIPS[team][squad.figures[1].prefix]).applyMatrix4((squad.figures[1].weapon as THREE.Bone).matrixWorld);
        expect(p.bolts[before].sx).toBeCloseTo(expected.x, 3);
      }
      expect(squad.figures[1].kicks.length).toBe(5);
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
