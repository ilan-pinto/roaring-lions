import { describe, expect, it } from 'vitest';
import { fx, type Fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import { MED_IDLE, MED_TO_WOUNDED, MED_TREATING, MEDIC_TAKEOVER_TILES } from './tuning';

// GH-3158: a fallen man goes to the medic who is clearly nearer, not to whoever claimed him first. Every type is test-only.
const WOUNDED: UnitTypeJson = {
  id: 'mc_wounded', role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 }, sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};
const BLEEDER: UnitTypeJson = {
  id: 'mc_bleeder', role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'mc_wounded' } },
  mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 0, signature: 1 }, weapons: [],
};
const MEDIC: UnitTypeJson = {
  id: 'mc_medic', role: 'infantry', abilities: ['rescue'],
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 2, transport_slots: 1, can_carry: ['wounded'] },
  mobility: { speed_tiles_s: 0.95 }, sensors: { optics: 1, sight_tiles: 0, signature: 1 },
  rescue: { radius_tiles: 24, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 },
};

/** One fallen man at (2.5, 5.5), a first medic `far` tiles east of him who sets off, then a second `near` tiles north. */
function scene(far: number, near: number) {
  const sim = new Sim({ seed: 0x3158_0002, width: 32, height: 16, capacity: 32 });
  const w = sim.addUnitType(WOUNDED);
  const b = sim.addUnitType(BLEEDER);
  const m = sim.addUnitType(MEDIC);
  sim.spawn(w, 0, fx.from(0.5), fx.from(15.5));
  sim.debugKill(0);
  const squad = sim.spawn(b, 0, fx.from(2.5), fx.from(5.5));
  const man = sim.entityCount;
  (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(squad, fx.fromInt(100), squad);
  const first = sim.spawn(m, 0, fx.from(2.5 + far), fx.from(5.5));
  sim.tick();
  const second = sim.spawn(m, 0, fx.from(2.5), fx.from(5.5 + near));
  const tick = (n: number): void => {
    for (let k = 0; k < n; k++) sim.tick();
  };
  const job = (id: number): [number, number] => [sim.state.medState[id] as number, sim.state.medTarget[id] as number];
  return { sim, man, first, second, tick, job };
}

describe('the nearer free medic gets the man (GH-3158)', () => {
  it('a medic clearly nearer takes him over, and the first one stops', () => {
    const s = scene(12, 4);
    expect(s.job(s.first)).toEqual([MED_TO_WOUNDED, s.man]);
    s.tick(1);
    expect(s.job(s.second)).toEqual([MED_TO_WOUNDED, s.man]);
    expect(s.job(s.first)).toEqual([MED_IDLE, -1]);
    const x = s.sim.state.posX[s.first];
    s.tick(40);
    expect(s.sim.state.posX[s.first]).toBe(x);
    expect(s.job(s.second)[1]).toBe(s.man); // and it never swaps back
  });

  it('nearer by less than the margin does not take him', () => {
    const s = scene(12, 10);
    s.tick(40);
    expect(s.job(s.first)).toEqual([MED_TO_WOUNDED, s.man]);
    expect(s.job(s.second)).toEqual([MED_IDLE, -1]);
    expect(MEDIC_TAKEOVER_TILES / 65536).toBe(3);
  });

  it('a job the player ordered is never taken over', () => {
    const s = scene(12, 4);
    s.sim.queueCommand({ kind: 'rescue', ids: [s.first], target: s.man });
    s.tick(40);
    expect(s.job(s.first)).toEqual([MED_TO_WOUNDED, s.man]);
    expect(s.job(s.second)).toEqual([MED_IDLE, -1]);
  });

  it('a medic already treating him keeps him', () => {
    const s = scene(1.5, 4);
    s.tick(40);
    expect(s.job(s.first)).toEqual([MED_TREATING, s.man]);
    expect(s.job(s.second)).toEqual([MED_IDLE, -1]);
  });

  it('who ordered the job is part of the state hash', () => {
    const s = scene(12, 10);
    const before = s.sim.hash();
    (s.sim as unknown as { medOrdered: Uint8Array }).medOrdered[s.first] = 1;
    expect(s.sim.hash()).not.toBe(before);
  });
});
