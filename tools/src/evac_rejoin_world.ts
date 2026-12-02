// GH-1946 slice 1: the world `evac-rejoin.test.ts` (the rule on, EVAC_REJOIN_TICKS mocked to 200) and `evac-rejoin-off.test.ts`
// (mocked to 0, today's behaviour: the control) both build. Test-only types; no shipped JSON is read.
import { expect } from 'vitest';
import { fx, type Fx } from '../../packages/sim/src/fixed';
import { Sim, type SimEvent, type UnitTypeJson } from '../../packages/sim/src/sim';

export const RIFLES: UnitTypeJson = {
  id: 'er_inf',
  name: 'Rifle Squad',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};

/** 400 hp / 4 men, chance 1: a 100-hp hit sheds one DOWN wounded. Bleeds 60 s, so nobody bleeds out mid-test. */
export const SQUAD: UnitTypeJson = {
  ...RIFLES,
  id: 'er_squad',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'er_wounded' } },
};

/** A second squad type with the same wounds: the "different type" a man never rejoins. */
export const OTHER_SQUAD: UnitTypeJson = { ...SQUAD, id: 'er_other' };

export const WOUNDED: UnitTypeJson = {
  id: 'er_wounded',
  role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 },
  sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};

/** A one-man civilian that goes down in place. */
export const CIVILIAN: UnitTypeJson = {
  ...RIFLES,
  id: 'er_civ',
  role: 'civilian',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, wounds: { wound_chance: 1, bleed_s: 60, type: 'er_wounded', in_place: true } },
};

export const AMBULANCE: UnitTypeJson = {
  id: 'er_ambulance',
  role: 'apc',
  hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 }, transport_slots: 4, can_carry: ['wounded'], stabilise_radius: 1.5 },
  mobility: { speed_tiles_s: 2 },
  sensors: { optics: 1, sight_tiles: 8 },
};

export const MEDEVAC: UnitTypeJson = {
  id: 'er_medevac',
  role: 'transport',
  hull: { hp: 900, armor: { front: 4, side: 4, rear: 4 }, transport_slots: 4, can_carry: ['wounded'] },
  mobility: { speed_tiles_s: 4, domain: 'air' },
  sensors: { optics: 1, sight_tiles: 10, signature: 1 },
};

export interface World {
  sim: Sim;
  shooter: number;
  put: (t: UnitTypeJson, side: number, x: number, y: number) => number;
  /** A DOWN wounded shed by a fresh SQUAD of `side` at (x, y): returns [squad, wounded]. */
  down: (x: number, y: number, side?: number, type?: UnitTypeJson) => [number, number];
}

export function world(width = 24, height = 12): World {
  const sim = new Sim({ seed: 0x7070_1946, width, height, capacity: 64 });
  const types = new Map<string, number>();
  const put = (t: UnitTypeJson, side: number, x: number, y: number): number => {
    let ti = types.get(t.id);
    if (ti === undefined) {
      ti = sim.addUnitType(t);
      types.set(t.id, ti);
    }
    return sim.spawn(ti, side, fx.from(x), fx.from(y));
  };
  put(WOUNDED, 0, 0.5, 0.5); // registers the wounded type; the body is the test's own throwaway
  sim.debugKill(0);
  const shooter = put(RIFLES, 1, 23.5, 11.5);
  const down = (x: number, y: number, side = 0, type: UnitTypeJson = SQUAD): [number, number] => {
    const squad = put(type, side, x, y);
    const w = sim.entityCount;
    hit(sim, squad, 100, shooter);
    expect(sim.state.woundState[w]).toBe(1);
    return [squad, w];
  };
  return { sim, shooter, put, down };
}

export function hit(sim: Sim, id: number, hp: number, by: number): void {
  (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(id, fx.fromInt(hp), by);
}

export const col = (sim: Sim, name: string): Int32Array | Uint8Array | Uint16Array =>
  (sim as unknown as Record<string, Int32Array | Uint8Array | Uint16Array>)[name];

export const of = <K extends SimEvent['kind']>(evs: readonly SimEvent[], k: K): Extract<SimEvent, { kind: K }>[] =>
  evs.filter((e): e is Extract<SimEvent, { kind: K }> => e.kind === k);

/** An ambulance at (3.5, 5.5) carrying `w`, with its side's evac point at (12.5, 5.5), driven there. Returns the tick the man
 *  left the board (the first tick he is no longer alive), and every event of the run up to `ticks`. */
export function deliver(w: World, man: number, ticks: number, evacSide = 0): { amb: number; at: number; evs: SimEvent[] } {
  const amb = w.put(AMBULANCE, 0, 3.5, 5.5);
  expect(w.sim.embarkAtSpawn(amb, man)).toBe(true);
  w.sim.addEvacPoint(evacSide, fx.from(12.5), fx.from(5.5));
  w.sim.queueCommand({ kind: 'move', ids: [amb], x: fx.from(12.5), y: fx.from(5.5) });
  const evs: SimEvent[] = [];
  let at = -1;
  for (let t = 0; t < ticks; t++) {
    evs.push(...w.sim.tick());
    if (at < 0 && w.sim.state.alive[man] === 0) at = w.sim.tickCount;
  }
  return { amb, at, evs };
}
