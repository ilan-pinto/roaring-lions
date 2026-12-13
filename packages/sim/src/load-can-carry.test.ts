import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import { AIR_AIRBORNE, AIR_WANT_LOAD, AIR_WANT_NONE } from './tuning';

// GH-2201: an AIR carrier's `load` order applies the carrier's `can_carry` filter, as seating
// (`seatEligible`) already does. On dev a healthy squad ordered into a wounded-only medevac was never
// seated, but the order was accepted: the medevac landed to load and waited with its want held, and the
// squad stood at it with its board goal set, forever. The ground path (an ambulance, a medic team's
// stretcher seat) is left as it is on purpose: CivilianFlight reaches it and its fix moves shipped play,
// so it is its own issue; the last case pins that it is unchanged here. Literal types: the shapes of
// `air_medevac_heli` and `veh_ambulance` (role apc, can_carry ["wounded"]) with nothing else from data.

const RIFLES: UnitTypeJson = {
  id: 'lc_inf',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};

const MEDEVAC: UnitTypeJson = {
  id: 'lc_medevac',
  role: 'apc',
  hull: { hp: 800, armor: { front: 32, side: 20, rear: 14 }, transport_slots: 4, can_carry: ['wounded'] },
  mobility: { speed_tiles_s: 3, domain: 'air' },
  sensors: { optics: 1, sight_tiles: 11, signature: 1.4 },
  weapons: [],
};

const AMBULANCE: UnitTypeJson = {
  id: 'lc_ambulance',
  role: 'apc',
  hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 }, transport_slots: 4, can_carry: ['wounded'] },
  mobility: { speed_tiles_s: 2, turn_rate_deg_s: 90 },
  sensors: { optics: 1, sight_tiles: 9, signature: 1 },
  weapons: [],
};

/** The same airframe with no filter: the control, which must still take the squad. */
const TRANSPORT: UnitTypeJson = { ...MEDEVAC, id: 'lc_transport', hull: { ...MEDEVAC.hull, can_carry: undefined } };

const at = (n: number): number => fx.add(fx.fromInt(n), 32768);

function world(carrier: UnitTypeJson): { sim: Sim; car: number; sq: number } {
  const sim = new Sim({ seed: 0x2201, width: 24, height: 24, capacity: 8 });
  const ti = sim.addUnitType(RIFLES);
  const tc = sim.addUnitType(carrier);
  const car = sim.spawn(tc, 0, at(6), at(6));
  const sq = sim.spawn(ti, 0, at(12), at(6));
  for (let i = 0; i < 3; i++) sim.tick();
  return { sim, car, sq };
}

describe('an air carrier load order applies can_carry (GH-2201)', () => {
  it('a healthy squad is refused by a wounded-only medevac: it does not land, and the squad does not walk', () => {
    const { sim, car, sq } = world(MEDEVAC);
    sim.queueCommand({ kind: 'load', ids: [sq], carrier: car });
    for (let t = 0; t < 200; t++) sim.tick();
    expect(sim.state.airWant[car]).toBe(AIR_WANT_NONE);
    expect(sim.state.airState[car]).toBe(AIR_AIRBORNE);
    expect(sim.boardGoalOf(sq)).toBe(-1);
    expect(sim.state.carriedBy[sq]).toBe(-1);
  });

  it('the same airframe with no filter still lands for the squad and seats it (control)', () => {
    const { sim, car, sq } = world(TRANSPORT);
    sim.queueCommand({ kind: 'load', ids: [sq], carrier: car });
    sim.tick();
    expect(sim.state.airWant[car]).toBe(AIR_WANT_LOAD);
    expect(sim.boardGoalOf(sq)).toBe(car);
    for (let t = 0; t < 300 && sim.state.carriedBy[sq] !== car; t++) sim.tick();
    expect(sim.state.carriedBy[sq]).toBe(car);
  });

  it('a ground wounded-only carrier still draws the walk, as on dev (the ground path is not this change)', () => {
    const { sim, car, sq } = world(AMBULANCE);
    sim.queueCommand({ kind: 'load', ids: [sq], carrier: car });
    sim.tick();
    expect(sim.boardGoalOf(sq)).toBe(car);
    for (let t = 0; t < 200; t++) sim.tick();
    expect(sim.state.carriedBy[sq]).toBe(-1);
  });
});
