/**
 * A frozen picture holds its pose (the pause menu, a stalled room).
 *
 * `applyFigureAdditives` turns a figure's spine, neck and head AFTER the mixer: the aim, the recoil
 * kick, the suppression lean. It counted on the mixer to put the bones back first, and three's
 * `PropertyMixer.apply` writes a bone only when its clip's value CHANGED. On a frozen frame it never
 * does, so the same turn went on top of the last one sixty times a second: paused in a firefight, a
 * rifleman span at the waist (96-160 degrees in the first quarter second, 22 Dec, in the real game).
 *
 * The same happened in RUNNING play to any bone its clip holds still: eight teams' heads (rpg_team's
 * among them) went on turning for as long as they were suppressed.
 *
 * Read on the REAL shipped GLBs through the real draw loop, on a squad (each man his own player) and
 * on a team drawn as one. Harness as `ThreeRenderer.kneel-rise.test.ts`'s.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { parseGlbHeadless } from './units/headless-gltf';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { putBackClean } from './units/squad-rig';
import { TEXTURED_INFANTRY_TYPES } from './units/textured-infantry';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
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
  beginFrameSimClock(alpha: number, dtMs: number): void;
  updateMeshUnits(alpha: number, dtMs: number): void;
  applyFigureAdditives: (...args: never[]) => void;
}

/** A second of pause. Not 60: the aim turns an upper body by at most 60 degrees, and sixty of those are ten whole circles. */
const PAUSED_FRAMES = 61;

/** One 60 Hz display frame, and a third of a 50 ms tick. */
const FRAME_MS = 1000 / 60;

async function setUp(team: string) {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 4 });
  const type = (id: string): UnitTypeJson => ({
    id,
    role: 'infantry',
    hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
    mobility: { speed_tiles_s: 0.9 },
    sensors: { optics: 1, sight_tiles: 9, signature: 0.6 },
  });
  const id = sim.spawn(sim.addUnitType(type(team)), 0, fx.from(10.5), fx.from(10.5));
  const foe = sim.spawn(sim.addUnitType(type('foe')), 1, fx.from(10.5), fx.from(14.5));
  const renderer = new ThreeRenderer(sim, makeOpts());
  const priv = renderer as unknown as Privates;
  const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`));
  priv.meshUnitTemplates.set(team, [buildMeshUnitTemplate(gltf, 'kdf', `${team}.glb`, TEXTURED_INFANTRY_TYPES.has(team))]);
  renderer.snapshot();
  renderer.snapshot();
  /** One drawn frame at `alpha` into the current tick, on the clock `frame()` keeps. */
  const draw = (alpha: number): void => {
    priv.beginFrameSimClock(alpha, FRAME_MS);
    priv.updateMeshUnits(alpha, FRAME_MS);
  };
  /** `ticks` ticks, three frames each; `each` runs after every tick (the sim writes its own state then). */
  const run = (ticks: number, each: () => void = () => {}): void => {
    for (let k = 0; k < ticks; k++) {
      sim.tick();
      each();
      renderer.snapshot();
      for (const a of [0, 1 / 3, 2 / 3]) draw(a);
    }
  };
  const fire = (): void => {
    const e = {
      kind: 'fire', tick: sim.tickCount, shooter: id, target: foe, weaponId: 'rifle', pHit: fx.from(0.5), roll: 0,
      hit: false, impactX: fx.from(10.5), impactY: fx.from(14.5),
    } as unknown as SimEvent;
    renderer.onEvents([e]);
  };
  /** Every bone of the team, by name. */
  const pose = (): Map<string, THREE.Quaternion> => {
    const e = priv.meshUnitEntities.get(id);
    if (!e) throw new Error(`${team}: no mesh entity -- the template did not install`);
    const out = new Map<string, THREE.Quaternion>();
    e.root.traverse((o) => {
      if ((o as THREE.Bone).isBone) out.set(o.name, o.quaternion.clone());
    });
    return out;
  };
  /** The twin: the same team, never turned. */
  const neverTurn = (): void => {
    priv.applyFigureAdditives = () => {};
  };
  const rig = () => priv.meshUnitEntities.get(id)!.squad!;
  return { sim, id, run, draw, fire, pose, neverTurn, rig };
}

const DEG = 180 / Math.PI;

/** The furthest any one bone is turned between two poses, degrees. */
function furthest(a: ReadonlyMap<string, THREE.Quaternion>, b: ReadonlyMap<string, THREE.Quaternion>): number {
  let most = 0;
  for (const [name, q] of a) {
    // From the chord, not `angleTo`: an arccosine near 1 reads 0.04 degrees between a quaternion and itself.
    const r = b.get(name)!;
    const s = q.dot(r) < 0 ? -1 : 1;
    most = Math.max(most, 4 * Math.asin(Math.min(1, Math.hypot(q.x - s * r.x, q.y - s * r.y, q.z - s * r.z, q.w - s * r.w) / 2)) * DEG);
  }
  return most;
}

/** A rifle squad with a player a man, and a team drawn as one player. */
const TEAMS = ['inf_squad', 'demo_squad'] as const;

describe('a frozen frame draws the pose it froze on', () => {
  for (const team of TEAMS) {
    it(`${team}: a recoil kick caught by the pause stays one kick`, async () => {
      const { run, draw, fire, pose } = await setUp(team);
      run(20);
      const before = pose();
      fire();
      run(3);
      const caught = pose();
      // The control: the kick is on, so a frame that dropped it would pass for a held one.
      expect(furthest(before, caught), `${team}: the kick shows`).toBeGreaterThan(5);
      for (let k = 0; k < PAUSED_FRAMES; k++) draw(2 / 3);
      expect(furthest(caught, pose()), `${team}: after a second of pause`).toBeLessThan(0.01);
    }, 60_000);

    it(`${team}: a suppressed man's lean stays one lean`, async () => {
      const { sim, id, run, draw, pose } = await setUp(team);
      run(60);
      const upright = pose();
      run(60, () => {
        sim.state.suppression[id] = fx.from(0.6);
      });
      const caught = pose();
      expect(furthest(upright, caught), `${team}: the lean shows`).toBeGreaterThan(5);
      for (let k = 0; k < PAUSED_FRAMES; k++) draw(2 / 3);
      expect(furthest(caught, pose()), `${team}: after a second of pause`).toBeLessThan(0.01);
    }, 60_000);

    it(`${team}: an upper body turned to the aim stays turned that far`, async () => {
      const { sim, id, run, draw, pose } = await setUp(team);
      sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(20.5), y: fx.from(10.5) });
      // Walking east with the aim held south: the legs and the shoulders disagree.
      const aimSouth = (): void => {
        sim.state.facing[id] = fx.from(0.25);
      };
      run(20, aimSouth);
      const caught = pose();
      // The control: the same walk with nobody turned to the aim.
      const plain = await setUp(team);
      plain.neverTurn();
      plain.sim.queueCommand({ kind: 'move', ids: [plain.id], x: fx.from(20.5), y: fx.from(10.5) });
      plain.run(20, () => {
        plain.sim.state.facing[plain.id] = fx.from(0.25);
      });
      expect(furthest(plain.pose(), caught), `${team}: the turn shows`).toBeGreaterThan(5);
      for (let k = 0; k < PAUSED_FRAMES; k++) draw(2 / 3);
      expect(furthest(caught, pose()), `${team}: after a second of pause`).toBeLessThan(0.01);
    }, 60_000);
  }
});

describe('a running frame adds the lean once', () => {
  it("rpg_team: a suppressed man's head, which his kneel clip never moves, bows once and stays", async () => {
    const { sim, id, run, pose } = await setUp('rpg_team');
    run(60);
    const upright = pose().get('rpg_fire_head')!;
    const most: number[] = [];
    run(60, () => {
      sim.state.suppression[id] = fx.from(0.6);
      most.push(pose().get('rpg_fire_head')!.angleTo(upright) * DEG);
    });
    // The head's own share of the lean is 12 degrees at full suppression.
    expect(Math.max(...most)).toBeGreaterThan(5);
    expect(Math.max(...most)).toBeLessThan(13);
  }, 60_000);
});

describe('the turn leaves nothing behind it', () => {
  // The clip decides every bone and the turn goes on top, so with the turn taken off a team must stand exactly as a twin that
  // was never turned: through leans that end, clips that change and cross-fade, kicks, pauses and rides in a carrier.
  for (const team of ['inf_squad', 'demo_squad', 'rpg_team', 'recoilless_team']) {
    it(`${team}: 300 ticks of a fight against a twin that is never turned`, async () => {
      const turned = await setUp(team);
      const twin = await setUp(team);
      twin.neverTurn();
      let seed = 7;
      const rnd = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
      let most = 0;
      let worst = 0;
      let suppression = 0;
      let carrier = -1;
      for (let t = 0; t < 300; t++) {
        if (rnd() < 0.04) suppression = rnd() < 0.5 ? 0 : 0.3 + rnd() * 0.7;
        if (rnd() < 0.02) carrier = carrier < 0 ? 1 : -1;
        const kick = rnd() < 0.12;
        const to = rnd() < 0.03 ? ([4 + rnd() * 16, 4 + rnd() * 16] as const) : null;
        const pause = rnd() < 0.05;
        for (const x of [turned, twin]) {
          if (to) x.sim.queueCommand({ kind: 'move', ids: [x.id], x: fx.from(to[0]), y: fx.from(to[1]) });
          x.run(1, () => {
            x.sim.state.suppression[x.id] = fx.from(suppression);
            x.sim.state.carriedBy[x.id] = carrier;
          });
          x.sim.state.carriedBy[x.id] = -1;
          if (kick) x.fire();
          if (pause) for (let k = 0; k < 5; k++) x.draw(2 / 3);
        }
        const drawn = turned.pose();
        most = Math.max(most, furthest(drawn, twin.pose()));
        // Read what is under the turn, then put the turn back: the next frame must find the team as it was drawn.
        const was = turned.rig().figures.map((f) => ({ on: f.turned, q: f.clean.map((c) => c.bone.quaternion.clone()) }));
        putBackClean(turned.rig());
        worst = Math.max(worst, furthest(turned.pose(), twin.pose()));
        turned.rig().figures.forEach((f, i) => {
          f.clean.forEach((c, k) => c.bone.quaternion.copy(was[i].q[k]));
          f.turned = was[i].on;
        });
      }
      expect(most, `${team}: the turns show`).toBeGreaterThan(5);
      expect(worst, `${team}: what the turns left behind, degrees`).toBeLessThan(0.01);
    }, 120_000);
  }
});
