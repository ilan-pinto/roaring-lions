/**
 * GH-3153: a man killed while he walks carries on. Every soldier's rig, played through the real renderer (WebGLRenderer stubbed, no GL)
 * with the real Rapier: he walks at his own unit's speed, is shot dead, and his chest is read off the drawn bones frame by frame.
 *
 * Before (24 Dec) his ragdoll started from rest, but for the bullet's push: a man running at 2.7 m/s stopped in one frame, and slid
 * back the way he came.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS, type RenderQuality } from '../quality';
import { ThreeRenderer } from './ThreeRenderer';
import { parseGlbHeadless } from './units/headless-gltf';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { CARRIED_MAX_M_S, PUSH_JITTER, PUSH_M_S, drawnFigureRoots, figureLinks, walkAtDeath } from './physics/ragdoll-rig';
import type { RagdollDeath } from './physics/ragdoll-system';
import { RAGDOLL_FRICTION } from './physics/ragdoll-world';
import { loadRapier } from './physics/rapier';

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

function makeOpts(quality: RenderQuality): RendererOptions {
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
    quality,
  };
}

const SQUAD: UnitTypeJson = {
  id: 'inf_squad',
  role: 'infantry',
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
};


const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const TEAMS = [
  'at_team', 'at_nlos_team', 'atgm_cell', 'breach_team', 'charge_squad', 'demo_squad', 'digger_crew', 'inf_grenadier', 'inf_medic_squad',
  'inf_squad', 'manpad_team', 'militia_cell', 'mortar_crew', 'mortar_team', 'officer_engineer', 'officer_fires', 'officer_infantry',
  'recoilless_team', 'recon_zikit', 'rpg_team', 'sarim_rifles', 'sniper_team', 'yahalom_squad',
];
const KILL_TICK = 24;
const FRAMES = 3;

interface Priv {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  ragdollRoots: Set<THREE.Object3D>;
  ragdolls: { claim(d: RagdollDeath<unknown>): boolean };
  cssWidth: number;
  cssHeight: number;
}

/** The chest of each man `root` draws (the body the hips carry), metres. */
const chests = (root: THREE.Object3D): THREE.Vector3[] =>
  drawnFigureRoots(root).map((f) => figureLinks(f)[1].bone.getWorldPosition(new THREE.Vector3()).multiplyScalar(3));

interface Walked { ms: number; at: THREE.Vector3[] }
/**
 * He walks from (8.5, 10.5) to `to` at `speed` tiles/s, is shot from `bearing` (the killer's, off +x) on `KILL_TICK`, and is drawn for
 * `after` ticks more, a frame only every `perFrame` ticks when that is over 1. `halt`: he is told to stop that many ticks before.
 */
async function walk(
  t: MeshUnitTemplate, speed: number, bearing: number, o: { after?: number; perFrame?: number; to?: [number, number]; halt?: number; pinned?: boolean; setDown?: number } = {}
): Promise<{ frames: Walked[]; ragdoll: boolean; walk: RagdollDeath<unknown>['walk'] }> {
  const { after = 12, perFrame = 1, to = [20.5, 10.5] } = o;
  const sim = new Sim({ seed: 7, width: 24, height: 20, capacity: 4 });
  const ti = sim.addUnitType({ ...SQUAD, mobility: { speed_tiles_s: speed } });
  const victim = sim.spawn(ti, 0, fx.from(8.5), fx.from(10.5));
  const killer = sim.spawn(ti, 1, fx.from(8.5 + 5 * Math.cos(bearing)), fx.from(10.5 + 5 * Math.sin(bearing)));
  const r = new ThreeRenderer(sim, makeOpts(QUALITY_PRESETS.high));
  const p = r as unknown as Priv;
  p.meshUnitTemplates.set(SQUAD.id, [t]);
  p.cssWidth = 1400;
  p.cssHeight = 900;
  r.camera.x = 10.5;
  r.camera.y = 10.5;
  await new Promise((res) => setTimeout(res, 0));
  r.snapshot();
  r.snapshot();
  r.frame(1, 16);
  sim.queueCommand({ kind: 'move', ids: [victim], x: fx.from(to[0]), y: fx.from(to[1]) });
  let offered: RagdollDeath<unknown> | undefined;
  const claim = p.ragdolls.claim.bind(p.ragdolls);
  p.ragdolls.claim = (d) => {
    offered = d;
    return claim(d);
  };
  const frames: Walked[] = [];
  let root: THREE.Object3D | undefined;
  for (let k = 0; k < KILL_TICK + after; k++) {
    if (o.halt !== undefined && k === KILL_TICK - o.halt) sim.queueCommand({ kind: 'halt', ids: [victim] });
    if (o.pinned && k <= KILL_TICK) {
      sim.state.pinned[victim] = 1;
      sim.state.suppression[victim] = fx.from(1);
    }
    // Set down this many of his own steps further on, on his last living tick.
    if (o.setDown !== undefined && k === KILL_TICK - 1) sim.state.posX[victim] += fx.from((o.setDown * speed) / 20);
    // A kill in combat comes before the tick's movement: he does not take that tick's step (`Sim.tick`).
    if (k === KILL_TICK) sim.debugKill(victim);
    const events = sim.tick().filter((e) => e.kind !== 'fire').map((e) => (e.kind === 'destroyed' ? { ...e, by: killer } : e)) as SimEvent[];
    r.snapshot();
    r.onEvents(events);
    root ??= p.meshUnitEntities.get(victim)?.root;
    if (perFrame > 1 && k >= KILL_TICK - 1 && (k - KILL_TICK + 1) % perFrame !== 0) continue;
    for (let j = 1; j <= FRAMES; j++) {
      r.frame(j / FRAMES, 50 / FRAMES);
      if (root === undefined) continue;
      root.updateMatrixWorld(true);
      frames.push({ ms: (k - KILL_TICK + j / FRAMES) * 50, at: chests(root) });
    }
  }
  const ragdoll = root !== undefined && p.ragdollRoots.has(root);
  r.dispose();
  expect(offered, 'his death was offered to the ragdolls').toBeDefined();
  return { frames, ragdoll, walk: offered!.walk };
}

beforeAll(async () => {
  await loadRapier();
}, 60_000);

const template = async (team: string): Promise<MeshUnitTemplate> =>
  buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`)), 'kdf', `${team}.glb`);

/** Every unit's own speed, tiles/s, from its file (`render` does not depend on `@lions/data`); an officer walks with the Rifle Squad. */
const SPEED = new Map<string, number>();
for (const side of ['kdf', 'enemy']) {
  for (const file of readdirSync(`${REPO}data/units/${side}`)) {
    const u = JSON.parse(readFileSync(`${REPO}data/units/${side}/${file}`, 'utf8')) as { id: string; mobility: { speed_tiles_s: number } };
    SPEED.set(u.id, u.mobility.speed_tiles_s);
  }
}
const speedOf = (team: string): number => (team.startsWith('officer_') ? SPEED.get('inf_squad')! : SPEED.get(team)!);

/** How fast his chest goes his way over the first 0.1 s, as a part of his walk: running at his killer, from him, and across. The least
 *  read over the 23 teams (24 Dec): 0.81, 1.11 and 1.07 (his chest leads his feet as he tips); before: -1.10, 0.24 and -0.04. */
const KEEPS = { 'at him': 0.6, 'from him': 1, across: 0.95 } as const;
/** How long a man is on his way down, s, and how far his chest gets from his feet by lying down, m. */
const FALL_S = 0.6;
const LENGTH_M = 1.75;

describe('a man killed while he walks carries on (GH-3153)', () => {
  it.each(TEAMS)('%s', async (team) => {
    const t = await template(team);
    const v = Math.min(speedOf(team) * 3, CARRIED_MAX_M_S);
    for (const [how, bearing] of [['at him', 0], ['from him', Math.PI], ['across', Math.PI / 2]] as const) {
      const { frames, ragdoll } = await walk(t, speedOf(team), bearing, { after: 80 });
      expect(ragdoll, `${how}: a ragdoll took him`).toBe(true);
      const at = (ms: number): THREE.Vector3[] => frames.find((f) => Math.abs(f.ms - ms) < 1)!.at;
      const [a, b, end] = [at(50 / 3), at(350 / 3), at(3950)];
      expect(a.length, `${how}: men drawn`).toBeGreaterThan(0);
      // No faster at the start than his walk or the push, whichever is more, and then a sliding man's own distance.
      const start = Math.max(v, PUSH_M_S * (1 + PUSH_JITTER));
      const far = start * FALL_S + start ** 2 / (2 * RAGDOLL_FRICTION * 9.81) + LENGTH_M;
      a.forEach((p, i) => {
        const who = `${team}, ${how}, man ${i}:`;
        expect((b[i].x - p.x) / 0.1 / v, `${who} the part of ${v.toFixed(2)} m/s he keeps`).toBeGreaterThan(KEEPS[how]);
        expect(Math.hypot(end[i].x - p.x, end[i].z - p.z), `${who} m from where he was shot to where he lies`).toBeLessThan(far);
      });
    }
  }, 60_000);
});

describe('the speed he carries (GH-3153)', () => {
  it('is the step he was taking, by its heading, however many ticks a frame draws; none if he stands, has just stopped, or is pinned', async () => {
    const t = await template('inf_squad');
    const read = async (o: Parameters<typeof walk>[3]): Promise<readonly [number, number] | undefined> => (await walk(t, 0.9, 1, { after: 4, ...o })).walk;
    for (const perFrame of [1, 3]) {
      const w = (await read({ perFrame }))!;
      expect(w[0]).toBeCloseTo(2.7, 2);
      expect(w[1]).toBeCloseTo(0, 5);
    }
    expect(await read({ setDown: 2 }), 'he was set down there').toBeUndefined();
    const back = (await read({ to: [2.5, 10.5] }))!;
    expect(back[0]).toBeCloseTo(-2.7, 2);
    const down = (await read({ to: [8.5, 18.5] }))!;
    expect(down[1]).toBeCloseTo(2.7, 2);
    expect(Math.abs(down[0])).toBeLessThan(0.05);
    expect(await read({ to: [8.5, 10.5] }), 'he never moved').toBeUndefined();
    expect(await read({ halt: 2 }), 'he had stopped').toBeUndefined();
    expect(await read({ pinned: true }), 'he was pinned').toBeUndefined();
    expect((await walk(t, SPEED.get('charge_squad')!, 1, { after: 4, pinned: true })).walk, 'the fastest team, pinned').toBeUndefined();
  }, 60_000);

  it('takes him the way he walked, whichever that is, and a rider killed with his carrier no way at all', async () => {
    const t = await template('inf_squad');
    for (const [name, to, sign] of [['south', [8.5, 18.5], 1], ['north', [8.5, 2.5], -1]] as const) {
      const { frames } = await walk(t, 0.9, 0, { after: 4, to: [...to] });
      const [a, b] = [50 / 3, 350 / 3].map((ms) => frames.find((f) => Math.abs(f.ms - ms) < 1)!.at);
      a.forEach((p, i) => expect(((b[i].z - p.z) / 0.1) * sign, `${name}, man ${i}: m/s his way`).toBeGreaterThan(2));
    }

    const sim = new Sim({ seed: 7, width: 24, height: 20, capacity: 4 });
    const jeep = sim.spawn(sim.addUnitType({ ...SQUAD, id: 'jeep', role: 'technical', hull: { ...SQUAD.hull, transport_slots: 2 }, mobility: { speed_tiles_s: 1.4 } }), 0, fx.from(8.5), fx.from(10.5));
    const rider = sim.spawn(sim.addUnitType({ ...SQUAD, mobility: { speed_tiles_s: 0.9 } }), 0, fx.from(8), fx.from(10.5));
    const r = new ThreeRenderer(sim, makeOpts(QUALITY_PRESETS.high));
    const p = r as unknown as Priv;
    p.meshUnitTemplates.set(SQUAD.id, [t]);
    p.cssWidth = 1400;
    p.cssHeight = 900;
    r.camera.x = 10.5;
    r.camera.y = 10.5;
    await new Promise((res) => setTimeout(res, 0));
    const tick = (n: number): void => {
      for (let k = 0; k < n; k++) {
        const events = sim.tick() as SimEvent[];
        r.snapshot();
        r.onEvents(events);
        r.frame(1, 50);
      }
    };
    sim.queueCommand({ kind: 'load', ids: [rider], carrier: jeep });
    for (let k = 0; k < 200 && sim.state.carriedBy[rider] !== jeep; k++) tick(1);
    expect(sim.state.carriedBy[rider], 'he is aboard').toBe(jeep);
    sim.queueCommand({ kind: 'move', ids: [jeep], x: fx.from(20.5), y: fx.from(10.5) });
    const x0 = sim.state.posX[rider];
    tick(20);
    expect(fx.toNumber(sim.state.posX[rider] - x0), 'and carried along, tiles').toBeGreaterThan(0.5);
    let offered: RagdollDeath<unknown> | undefined;
    p.ragdolls.claim = (d) => ((offered = d), false);
    // The bail-out's hurt is the end of him.
    sim.state.hp[rider] = 1;
    sim.debugKill(jeep);
    tick(1);
    r.dispose();
    expect(sim.state.alive[rider], 'he died with it').toBe(0);
    expect(offered, 'his death was offered to the ragdolls').toBeDefined();
    expect(offered!.walk).toBeUndefined();
  }, 60_000);

  it('is his unit\'s own at most: a longer step adds nothing, and a man set down out of a carrier was not running', () => {
    expect(walkAtDeath(0.03, 0.04, 0.05)).toEqual([expect.closeTo(1.8, 9), expect.closeTo(2.4, 9)]);
    expect(walkAtDeath(0.09, 0, 0.05)).toEqual([expect.closeTo(3, 9), 0]);
    expect(walkAtDeath(0.5, 0, 0.05)).toBeUndefined();
    // The Charge Squad's 5.7 m/s, by its heading: 4 (`CARRIED_MAX_M_S`).
    expect(walkAtDeath(0.057, 0.076, 0.095)).toEqual([expect.closeTo(2.4, 9), expect.closeTo(3.2, 9)]);
    expect(walkAtDeath(0.0005, 0, 0.05)).toBeUndefined();
    expect(walkAtDeath(0, 0, 0.05)).toBeUndefined();
  });
});
