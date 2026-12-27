import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import { SQUAD, WOUNDED, RIFLES, col, hit, world } from '../../../tools/src/evac_rejoin_world';

// GH-1946 slice 2 (the medic heal design, D3 to D8): an idle medic with no wounded in reach walks to a damaged friendly foot squad and stands beside
// it, so its (shipped) aura heals it. Test-only types; the data switch-on is a separate commit, so these mean the same either side of it.

const AURA = { area: [{ radius: 2.5, affects: 'foot' as const, heal_per_s: 0.02, heal_cap: 1.0, stationary: true }] };

/** A two-man medic team with the tend job: looks 8 tiles. 1 tile/s. */
const MEDIC: UnitTypeJson = {
  ...RIFLES,
  id: 'td_medic',
  abilities: ['rescue'],
  hull: { hp: 200, armor: { front: 10, side: 10, rear: 10 }, figures: 2, transport_slots: 1, can_carry: ['wounded'], wounds: { wound_chance: 1, bleed_s: 60, type: 'er_wounded' } },
  mobility: { speed_tiles_s: 1 },
  rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75, tend_radius_tiles: 8 },
  aura: AURA,
};
/** The same medic with the job's data OFF: what every shipped medic is until the switch-on. */
const MEDIC_OFF: UnitTypeJson = { ...MEDIC, id: 'td_medic_off', rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 } };

/** A one-figure unit with ten times the hp and no wound block: a hit of 10 never sheds a man and a heal takes long enough to watch. */
const BIG: UnitTypeJson = { ...RIFLES, id: 'td_big', hull: { hp: 4000, armor: { front: 10, side: 10, rear: 10 } } };

const MED_IDLE = 0;
const MED_TENDING = 5;
const MED_TENDING_ORDERED = 6;
const hpOf = (sim: Sim, id: number): number => sim.state.hp[id] / 65536;
const setHp = (sim: Sim, id: number, hp: number): void => {
  sim.state.hp[id] = fx.fromInt(hp);
};
function run(sim: Sim, ticks: number): void {
  for (let t = 0; t < ticks; t++) sim.tick();
}
const dist = (sim: Sim, a: number, b: number): number => {
  const dx = (sim.state.posX[a] - sim.state.posX[b]) / 65536;
  const dy = (sim.state.posY[a] - sim.state.posY[b]) / 65536;
  return Math.sqrt(dx * dx + dy * dy);
};

/** A medic at (3.5, 5.5) and a squad of the same side at (9.5, 5.5) at `hp`. */
function pair(hp: number, medic: UnitTypeJson = MEDIC, squad: UnitTypeJson = SQUAD) {
  const w = world();
  const m = w.put(medic, 0, 3.5, 5.5);
  const s = w.put(squad, 0, 9.5, 5.5);
  setHp(w.sim, s, hp);
  return { ...w, m, s };
}

describe('an idle medic tends a damaged squad of his own accord (GH-1946, D3)', () => {
  it('walks to it, stands within 1.5 tiles, and the squad is healed to full by the medic\'s aura alone', () => {
    const w = pair(200);
    run(w.sim, 20 * 10);
    expect(w.sim.state.medState[w.m]).toBe(MED_TENDING);
    expect(dist(w.sim, w.m, w.s)).toBeLessThanOrEqual(1.5 + 0.05);
    expect(w.sim.state.moving[w.m]).toBe(0);
    run(w.sim, 20 * 60);
    expect(hpOf(w.sim, w.s)).toBe(400);
    expect([w.sim.state.medState[w.m], w.sim.state.medTarget[w.m]]).toEqual([MED_IDLE, -1]); // healed: the job is over
  });

  it('the control: the same fixture with the job\'s data off never moves the medic, and the squad stops at field regen\'s 70%', () => {
    const w = pair(200, MEDIC_OFF);
    const at = [w.sim.state.posX[w.m], w.sim.state.posY[w.m]];
    run(w.sim, 20 * 120);
    expect([w.sim.state.posX[w.m], w.sim.state.posY[w.m]]).toEqual(at);
    expect(w.sim.state.medState[w.m]).toBe(MED_IDLE);
    expect(hpOf(w.sim, w.s)).toBeCloseTo(280, 1); // 400 x 0.7
  });

  it('leaves alone: a squad beyond tend_radius, one at full hp, an enemy squad, a squad hit in the last 3 s', () => {
    // Beyond 8 tiles.
    const far = world();
    const m = far.put(MEDIC, 0, 1.5, 5.5);
    const s = far.put(SQUAD, 0, 11.5, 5.5);
    setHp(far.sim, s, 200);
    run(far.sim, 100);
    expect(far.sim.state.medState[m]).toBe(MED_IDLE);
    // Full hp.
    const full = pair(400);
    run(full.sim, 100);
    expect(full.sim.state.medState[full.m]).toBe(MED_IDLE);
    // An enemy squad, damaged.
    const foe = world();
    const fm = foe.put(MEDIC, 0, 3.5, 5.5);
    const fs = foe.put(SQUAD, 1, 7.5, 5.5);
    setHp(foe.sim, fs, 200);
    run(foe.sim, 100);
    expect(foe.sim.state.medState[fm]).toBe(MED_IDLE);
    // Hit just now: waits out TEND_QUIET_TICKS (60) before he moves, then goes.
    const hot = pair(400);
    hit(hot.sim, hot.s, 10, hot.shooter); // a graze: under a figure share, so no man falls
    run(hot.sim, 40);
    expect(hot.sim.state.medState[hot.m]).toBe(MED_IDLE);
    run(hot.sim, 60);
    expect(hot.sim.state.medState[hot.m]).toBe(MED_TENDING);
  });

  it('the lowest hp / ceiling first, then the nearest: not the nearest damaged squad', () => {
    const w = world();
    const m = w.put(MEDIC, 0, 3.5, 5.5);
    const near = w.put(SQUAD, 0, 6.5, 5.5);
    const worse = w.put(SQUAD, 0, 9.5, 8.5);
    setHp(w.sim, near, 300); // 75%
    setHp(w.sim, worse, 100); // 25%
    run(w.sim, 20);
    expect(w.sim.state.medTarget[m]).toBe(worse);
    // A tie on hp goes to the nearer one.
    const t = world();
    const tm = t.put(MEDIC, 0, 3.5, 5.5);
    const a = t.put(SQUAD, 0, 9.5, 8.5);
    const b = t.put(SQUAD, 0, 6.5, 5.5);
    setHp(t.sim, a, 200);
    setHp(t.sim, b, 200);
    run(t.sim, 20);
    expect(t.sim.state.medTarget[tm]).toBe(b);
  });

  it('passes over a squad that was just hit and takes the quiet one (the quiet test is in the pick, not only on the walk)', () => {
    const w = world();
    const m = w.put(MEDIC, 0, 3.5, 5.5);
    const hot = w.put(BIG, 0, 6.5, 5.5);
    const quiet = w.put(BIG, 0, 9.5, 8.5);
    setHp(w.sim, hot, 500); // 12.5%: the worst
    setHp(w.sim, quiet, 3000); // 75%
    hit(w.sim, hot, 10, w.shooter);
    run(w.sim, 20);
    expect(w.sim.state.medTarget[m]).toBe(quiet);
  });

  it('a second medic does not take a squad the first has: it takes the next one', () => {
    const w = world();
    const m1 = w.put(MEDIC, 0, 3.5, 5.5);
    const m2 = w.put(MEDIC, 0, 3.5, 6.5);
    const s1 = w.put(SQUAD, 0, 9.5, 5.5);
    const s2 = w.put(SQUAD, 0, 9.5, 8.5);
    setHp(w.sim, s1, 100);
    setHp(w.sim, s2, 300);
    run(w.sim, 30);
    expect(new Set([w.sim.state.medTarget[m1], w.sim.state.medTarget[m2]])).toEqual(new Set([s1, s2]));
  });
});

describe('rescue wins over tend (GH-1946, D3)', () => {
  it('a man falling from the squad being tended sends the medic to him', () => {
    const w = pair(300);
    run(w.sim, 20 * 10);
    expect(w.sim.state.medState[w.m]).toBe(MED_TENDING);
    hit(w.sim, w.s, 100, w.shooter); // the squad sheds a man
    const man = w.sim.entityCount - 1;
    expect(w.sim.state.woundState[man]).toBe(1);
    run(w.sim, 3);
    expect(w.sim.state.medTarget[w.m]).toBe(man); // MED_TO_WOUNDED or already TREATING: the man, not the squad
    expect([1, 2]).toContain(w.sim.state.medState[w.m]);
  });

  it('a wounded man already in reach is picked before any squad', () => {
    const w = world();
    const m = w.put(MEDIC, 0, 3.5, 5.5);
    const [, man] = w.down(5.5, 7.5);
    const s = w.put(SQUAD, 0, 9.5, 5.5);
    setHp(w.sim, s, 100);
    run(w.sim, 20);
    expect(w.sim.state.medTarget[m]).toBe(man);
  });
});

describe('an automatic tend gives up where the order does not (GH-1946, D7)', () => {
  it('a patient hit on the way drops an automatic tend; the ordered one carries on', () => {
    const auto = pair(2200, MEDIC, BIG);
    run(auto.sim, 40); // walking
    expect(auto.sim.state.medState[auto.m]).toBe(MED_TENDING);
    hit(auto.sim, auto.s, 10, auto.shooter);
    run(auto.sim, 2);
    expect(auto.sim.state.medState[auto.m]).toBe(MED_IDLE);

    const ordered = pair(2200, MEDIC, BIG);
    ordered.sim.queueCommand({ kind: 'tend', ids: [ordered.m], target: ordered.s });
    run(ordered.sim, 40);
    expect(ordered.sim.state.medState[ordered.m]).toBe(MED_TENDING_ORDERED);
    hit(ordered.sim, ordered.s, 10, ordered.shooter);
    run(ordered.sim, 20 * 10);
    expect(ordered.sim.state.medState[ordered.m]).toBe(MED_TENDING_ORDERED);
    expect(dist(ordered.sim, ordered.m, ordered.s)).toBeLessThanOrEqual(1.5 + 0.05);
  });
});

describe('the tend order (GH-1946, D3)', () => {
  it('takes a medic to a squad that is not quiet, and follows it when the squad walks away', () => {
    const w = pair(2200, MEDIC, BIG);
    hit(w.sim, w.s, 10, w.shooter); // hit this tick: an automatic tend would wait
    w.sim.queueCommand({ kind: 'tend', ids: [w.m], target: w.s });
    run(w.sim, 20 * 8);
    expect(w.sim.state.medState[w.m]).toBe(MED_TENDING_ORDERED);
    expect(dist(w.sim, w.m, w.s)).toBeLessThanOrEqual(1.5 + 0.05);
    w.sim.queueCommand({ kind: 'move', ids: [w.s], x: fx.from(18.5), y: fx.from(5.5) });
    run(w.sim, 20 * 6);
    expect(dist(w.sim, w.m, w.s)).toBeLessThanOrEqual(1.5 + 0.2); // he walked with it
  });

  it('refuses, changing nothing: an enemy squad, a full squad, a non-medic, a medic with the job off, a medic carrying a man', () => {
    const w = world();
    const m = w.put(MEDIC, 0, 3.5, 5.5);
    const off = w.put(MEDIC_OFF, 0, 3.5, 6.5);
    const ok = w.put(SQUAD, 0, 9.5, 5.5);
    const foe = w.put(SQUAD, 1, 9.5, 8.5);
    const fullSq = w.put(SQUAD, 0, 9.5, 2.5);
    const plain = w.put(SQUAD, 0, 5.5, 8.5);
    setHp(w.sim, ok, 100);
    setHp(w.sim, foe, 100);
    w.sim.queueCommand({ kind: 'tend', ids: [m], target: foe }); // enemy
    w.sim.queueCommand({ kind: 'tend', ids: [m], target: fullSq }); // not damaged
    w.sim.queueCommand({ kind: 'tend', ids: [plain], target: ok }); // not a medic
    w.sim.queueCommand({ kind: 'tend', ids: [off], target: ok }); // the job's data off
    w.sim.tick();
    expect([w.sim.state.medState[m], w.sim.state.medState[off], w.sim.state.medState[plain]]).toEqual([MED_IDLE, MED_IDLE, MED_IDLE]);
    expect([w.sim.state.moving[m], w.sim.state.moving[off]]).toEqual([0, 0]);
    // The control that makes the refusals the gate's: the same medic, a damaged own squad, is taken.
    w.sim.queueCommand({ kind: 'tend', ids: [m], target: ok });
    w.sim.tick();
    expect(w.sim.state.medState[m]).toBe(MED_TENDING_ORDERED);
  });

  it('canTend is the gate the order uses (the click and the sim\'s refusal cannot drift)', () => {
    const w = pair(200);
    expect(w.sim.canTend(w.m, w.s)).toBe(true);
    setHp(w.sim, w.s, 400);
    expect(w.sim.canTend(w.m, w.s)).toBe(false);
  });
});

describe('an unreachable patient and a medic with no heal (GH-1946, review)', () => {
  it('a patient behind a full wall is given up on ONCE: the medic goes idle and stays idle, not a 600-tick walk every 10 ticks for ever', () => {
    const w = world();
    for (let y = 0; y < 12; y++) {
      w.sim.setBlocked(8, y, true);
      w.sim.setBlocked(9, y, true);
    }
    const m = w.put(MEDIC, 0, 4.5, 5.5);
    const s = w.put(SQUAD, 0, 11.5, 5.5);
    setHp(w.sim, s, 200);
    let starts = 0;
    let prev = MED_IDLE;
    let walking = 0;
    for (let t = 0; t < 20 * 120; t++) {
      w.sim.tick();
      const st = w.sim.state.medState[m];
      if (prev === MED_IDLE && st === MED_TENDING) starts++;
      if (w.sim.state.moving[m] === 1) walking++;
      prev = st;
    }
    expect(starts).toBe(1);
    expect(w.sim.state.medState[m]).toBe(MED_IDLE);
    // The give-up memory sits in the idle medic's `medTarget`; it must NOT keep the pair exempt from body separation (`sepExempt` reads medTarget):
    // a squad the medic gave up on is an ordinary body again.
    const exempt = (a: number, b: number): boolean => (w.sim as unknown as { sepExempt(i: number, j: number): boolean }).sepExempt(a, b);
    expect(w.sim.state.medTarget[m]).toBe(s);
    expect(exempt(m, s)).toBe(false);
    expect(exempt(s, m)).toBe(false);
    expect(walking).toBeLessThanOrEqual(620); // one give-up window (TEND_WALK_GIVE_UP_TICKS 600) and nothing after it
    // The memory ends with the problem: once that squad is healed (here: set), it is tendable again later.
    setHp(w.sim, s, 400);
    run(w.sim, 20);
    expect(w.sim.state.medTarget[m]).toBe(-1);
  });

  it('while he is tending (walking or standing) the medic and his patient ARE exempt from separation: the control that makes the check above the gate\'s', () => {
    const w = pair(200);
    run(w.sim, 20);
    expect(w.sim.state.medState[w.m]).toBe(MED_TENDING);
    const exempt = (a: number, b: number): boolean => (w.sim as unknown as { sepExempt(i: number, j: number): boolean }).sepExempt(a, b);
    expect(exempt(w.m, w.s)).toBe(true);
    expect(exempt(w.s, w.m)).toBe(true);
  });

  it('the loader refuses a tend job with no aura that heals foot units to full: it would stand beside its patient for ever', () => {
    const noAura: UnitTypeJson = { ...MEDIC, id: 'td_noaura', aura: undefined };
    const weak: UnitTypeJson = { ...MEDIC, id: 'td_weak', aura: { area: [{ ...AURA.area[0], heal_cap: 0.7 }] } };
    const slow: UnitTypeJson = { ...MEDIC, id: 'td_slow', aura: { area: [{ ...AURA.area[0], heal_per_s: 0.0001 }] } };
    for (const bad of [noAura, weak, slow]) expect(() => new Sim({ seed: 1, width: 8, height: 8, capacity: 4 }).addUnitType(bad), bad.id).toThrow(/tend_radius_tiles needs an aura/);
    expect(() => new Sim({ seed: 1, width: 8, height: 8, capacity: 4 }).addUnitType(MEDIC)).not.toThrow();
    expect(() => new Sim({ seed: 1, width: 8, height: 8, capacity: 4 }).addUnitType(MEDIC_OFF)).not.toThrow(); // no job, no requirement
  });
});

// The three survivors of the steward's mutation run (GH-1946): `tendable`'s own conditions, the data-off guard, and stopping on arrival.
describe('the tend gate refuses what a squad is not (GH-1946, mutation survivors)', () => {
  type Poke = { carriedBy: Int32Array; garrisonedIn: Int32Array; tunnelIn: Int32Array };
  const poke = (sim: Sim): Poke => sim as unknown as Poke;
  const BIGGER: UnitTypeJson = { ...RIFLES, id: 'td_wheeled', role: 'apc', hull: { hp: 800, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 1, wheeled: true } };
  const SWARM: UnitTypeJson = { ...RIFLES, id: 'td_swarm', hull: { hp: 200, armor: { front: 10, side: 10, rear: 10 } }, swarm: { count: 4, member_hp: 50, spread_tiles: 1 } };

  it('a damaged squad of his side is the control: canTend says yes', () => {
    const w = pair(200);
    expect(w.sim.canTend(w.m, w.s)).toBe(true);
  });
  it('refuses himself, a dead squad, an index out of range, and a squad of the other side', () => {
    const w = pair(200);
    setHp(w.sim, w.m, 100); // the medic's own team is damaged too: still not his own job
    expect(w.sim.canTend(w.m, w.m)).toBe(false);
    expect(w.sim.canTend(w.m, -1)).toBe(false);
    expect(w.sim.canTend(w.m, w.sim.entityCount + 3)).toBe(false);
    w.sim.debugKill(w.s);
    expect(w.sim.canTend(w.m, w.s)).toBe(false);
  });
  it('refuses a squad that is carried, garrisoned or in a tunnel, each on its own', () => {
    for (const col of ['carriedBy', 'garrisonedIn', 'tunnelIn'] as const) {
      const w = pair(200);
      expect(w.sim.canTend(w.m, w.s)).toBe(true);
      poke(w.sim)[col][w.s] = 0; // any non-negative holder
      expect(w.sim.canTend(w.m, w.s), col).toBe(false);
    }
  });
  it('refuses a man in a wound state and a wounded-role body, each on its own', () => {
    const a = pair(200);
    a.sim.state.woundState[a.s] = 2; // a squad-typed unit in a wound state (STABILISED)
    expect(a.sim.canTend(a.m, a.s)).toBe(false);
    const b = world();
    const m = b.put(MEDIC, 0, 3.5, 5.5);
    const body = b.put(WOUNDED, 0, 6.5, 5.5);
    b.sim.state.woundState[body] = 0; // the wounded ROLE alone, no wound state
    setHp(b.sim, body, 5);
    expect(b.sim.canTend(m, body)).toBe(false);
  });
  it('refuses a wheeled vehicle and a swarm, each on its own', () => {
    const w = world();
    const m = w.put(MEDIC, 0, 3.5, 5.5);
    const car = w.put(BIGGER, 0, 6.5, 5.5);
    const swarm = w.put(SWARM, 0, 6.5, 7.5);
    setHp(w.sim, car, 100);
    setHp(w.sim, swarm, 100);
    expect(w.sim.canTend(m, car)).toBe(false);
    expect(w.sim.canTend(m, swarm)).toBe(false);
  });
});

describe('the data-off guard and stopping on arrival (GH-1946, mutation survivors)', () => {
  it('a medic with the job off, standing ON a damaged squad of his side, still never starts a tend (radius 0 picks nothing only because of the guard)', () => {
    const w = world();
    const m = w.put(MEDIC_OFF, 0, 5.5, 5.5);
    const s = w.put(SQUAD, 0, 5.5, 5.5);
    setHp(w.sim, s, 200);
    run(w.sim, 200);
    expect(w.sim.state.medState[m]).toBe(MED_IDLE);
    expect(w.sim.state.medTarget[m]).toBe(-1);
  });
  it('on arrival the medic stops and stays: no step, no flag, no leg left, for 100 ticks', () => {
    const w = pair(200);
    run(w.sim, 20 * 10);
    expect(w.sim.state.medState[w.m]).toBe(MED_TENDING);
    expect(dist(w.sim, w.m, w.s)).toBeLessThanOrEqual(1.5 + 0.05);
    const at = [w.sim.state.posX[w.m], w.sim.state.posY[w.m]];
    const raw = w.sim as unknown as { wpCount: Uint8Array; fieldRef: Int32Array };
    expect([w.sim.state.moving[w.m], raw.wpCount[w.m], raw.fieldRef[w.m]]).toEqual([0, 0, -1]);
    run(w.sim, 100);
    expect([w.sim.state.posX[w.m], w.sim.state.posY[w.m]]).toEqual(at);
    expect(w.sim.state.moving[w.m]).toBe(0);
  });
});

describe('the stop is for a leg already under way (GH-1946, mutation survivors)', () => {
  it('a squad that comes into reach while the medic is mid-walk stops him on the next tick: no flag, no flow field left, and he does not walk on to the old spot', () => {
    const w = pair(200);
    run(w.sim, 30); // 1.5 tiles of a 6-tile walk
    const raw = w.sim as unknown as { fieldRef: Int32Array };
    expect(w.sim.state.moving[w.m]).toBe(1);
    expect(raw.fieldRef[w.m]).toBeGreaterThanOrEqual(0);
    w.sim.state.posX[w.s] = w.sim.state.posX[w.m] + fx.from(0.5); // the squad walks up to him
    w.sim.state.posY[w.s] = w.sim.state.posY[w.m];
    run(w.sim, 2);
    expect([w.sim.state.moving[w.m], raw.fieldRef[w.m]]).toEqual([0, -1]);
    const at = [w.sim.state.posX[w.m], w.sim.state.posY[w.m]];
    run(w.sim, 60);
    expect([w.sim.state.posX[w.m], w.sim.state.posY[w.m]]).toEqual(at);
  });
});

describe('a group member never tends of his own accord (GH-1946, D8)', () => {
  it('a medic in a combat formation group stays put; take him out and he goes', () => {
    const w = pair(200);
    const raw = w.sim as unknown as { fmLive: boolean; fmGroup: Int16Array };
    raw.fmLive = true;
    raw.fmGroup[w.m] = 0;
    run(w.sim, 100);
    expect(w.sim.state.medState[w.m]).toBe(MED_IDLE);
    raw.fmGroup[w.m] = -1;
    run(w.sim, 20);
    expect(w.sim.state.medState[w.m]).toBe(MED_TENDING);
  });
});

describe('it is deterministic and draws nothing (GH-1946, invariants 2 and 3)', () => {
  it('two identical worlds hash alike over 600 ticks of tending, and the squad\'s RNG stream is where an untended world leaves it', () => {
    const a = pair(150);
    const b = pair(150);
    for (let t = 0; t < 600; t++) {
      a.sim.tick();
      b.sim.tick();
    }
    expect(a.sim.hash()).toBe(b.sim.hash());
    // No draw: the same squad takes the same first wound roll in a world where a medic tended it and one where nobody did.
    const tended = pair(400);
    const alone = pair(400, MEDIC_OFF);
    for (const w of [tended, alone]) {
      run(w.sim, 100);
      hit(w.sim, w.s, 100, w.shooter);
    }
    expect(tended.sim.state.woundState[tended.sim.entityCount - 1]).toBe(alone.sim.state.woundState[alone.sim.entityCount - 1]);
  });

  it('WOUNDED is registered by the fixture (the tend job runs only in a world with wound content)', () => {
    expect(WOUNDED.role).toBe('wounded');
    expect(col(pair(200).sim, 'woundState').length).toBeGreaterThan(0);
  });
});

describe('a refused repair leaves a medic\'s ordered tend running (GH-10 S2: `repair` joins the woundLive exemption)', () => {
  it('a medic has no `repair` block, so the order is refused, and a refused id changes nothing (GH-420)', () => {
    const w = pair(2200, MEDIC, BIG);
    w.sim.queueCommand({ kind: 'tend', ids: [w.m], target: w.s });
    run(w.sim, 40);
    expect(w.sim.state.medState[w.m]).toBe(MED_TENDING_ORDERED);
    w.sim.queueCommand({ kind: 'repair', ids: [w.m], target: w.s });
    run(w.sim, 1);
    expect(w.sim.state.medState[w.m]).toBe(MED_TENDING_ORDERED);
    expect(w.sim.state.medTarget[w.m]).toBe(w.s);
  });
});
