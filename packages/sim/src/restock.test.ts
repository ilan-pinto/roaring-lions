// GH-3282 (missile resupply, slice S2): the engine half of the design the lead accepted on 28 Dec 2026 (GH-3190). A unit whose
// weapon has a `magazine` gets rounds back by standing in a supply point's `restock_s` effect; a weapon with `hold_last` keeps its
// last rounds for vehicles and aircraft; a unit on an attack-move that will not fire for want of rounds stops where it would have
// stopped to fire. No shipped data uses any of it. Every expected number is a literal with its arithmetic beside it, or a tick the
// run itself reports (a shot, a hit, a stop) plus a literal; each rule was falsified by a one-line mutation of sim.ts,
// structures.ts or snapshot.ts (listed in the commit message).
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { encodeSim, internals, restoreSim } from './snapshot';
import { structureTypeFromJson, type StructureTypeJson } from './structures';
import {
  RESTOCK_COUNTING, RESTOCK_FIRED, RESTOCK_HIT, RESTOCK_MOVING, RESTOCK_NONE, RESTOCK_NO_SUPPLY, Sim, unitTypeFromJson,
  type SimEvent, type UnitTypeJson, type WeaponJson,
} from './sim';

const at = (n: number): number => fx.from(n + 0.5);
const W = 40;
const SOFT = { front: 10, side: 10, rear: 10 };
const SENSORS = { optics: 2, sight_tiles: 14, signature: 1 };

/** A launcher of 4 rounds, one a second. `he` on purpose: not an anti-armour class, so nearest comes first and only rule 4 prefers
 *  a vehicle; and it hurts a house. */
const LAUNCHER: WeaponJson = { id: 'rs_launcher', type: 'he', range_tiles: 10, accuracy: 0.9, penetration: 900, damage: 40, rof_per_min: 60, magazine: 4 };
/** The same, keeping its last two. */
const SAVER: WeaponJson = { ...LAUNCHER, id: 'rs_saver', hold_last: 2 };
/** The launcher with an effective range under its reach, as every real missile team has (`at_team` 7.2 of 13): rule 7 stops a
 *  team at EFFECTIVE range, and a weapon whose two ranges are one number cannot show which was read. */
const CLOSE: WeaponJson = { ...LAUNCHER, id: 'rs_close', effective_range_tiles: 6 };
const TEAM: UnitTypeJson = {
  id: 'rs_team', role: 'infantry', hull: { hp: 30000, armor: SOFT, can_embark: true }, mobility: { speed_tiles_s: 1 }, sensors: SENSORS,
  weapons: [LAUNCHER], abilities: ['garrison'],
};
const teamOf = (weapon: WeaponJson, patch: Partial<UnitTypeJson> = {}): UnitTypeJson => ({ ...TEAM, weapons: [weapon], ...patch });
/** A rifle squad: armed, and nothing of it can run out. */
const RIFLES: UnitTypeJson = {
  ...TEAM, id: 'rs_rifles', weapons: [{ id: 'rs_rifle', type: 'small_arms', range_tiles: 8, accuracy: 0.9, damage: 6, suppression: 0, rof_per_min: 120 }],
};
/** Unarmed men nothing here can end. */
const MEN: UnitTypeJson = { ...TEAM, id: 'rs_men', weapons: [], sensors: { optics: 1, sight_tiles: 2, signature: 1 } };
/** An unarmed hull nothing here can end, and which the launcher does hurt. */
const HULK: UnitTypeJson = {
  id: 'rs_hulk', role: 'mbt', hull: { hp: 3000000, armor: { front: 20, side: 20, rear: 20 } }, mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 2, signature: 1 },
};
/** An aircraft the launcher cannot bring down (one penetration ends an aircraft, so it is given the armour to refuse it). */
const PLANE: UnitTypeJson = {
  ...HULK, id: 'rs_plane', role: 'helicopter', hull: { hp: 3000000, armor: { front: 5000, side: 5000, rear: 5000 } }, mobility: { speed_tiles_s: 1, domain: 'air' },
};
/** A carrier that restocks men standing within 2 tiles, and its riders, at 15 s a round, while it stands. */
const carrierOf = (restock_s: number, id = 'rs_carrier'): UnitTypeJson => ({
  id, role: 'apc', hull: { hp: 3000, armor: { front: 200, side: 200, rear: 200 }, transport_slots: 4 }, mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 4, signature: 1 },
  aura: { area: [{ radius: 2, affects: 'foot', stationary: true, restock_s }, { radius: 1, affects: 'passengers', stationary: true, restock_s }] },
});
const CARRIER = carrierOf(15);
/** A camp: no owner; it produces for side 0, and restocks men within 4 tiles. */
const CAMP: StructureTypeJson = {
  id: 'rs_camp', name: 'Camp', hp_per_tile: 3000, garrison_slots: 0, rubble_cover: 1, produces_for: 0,
  aura: { area: [{ radius: 4, affects: 'foot', restock_s: 15 }] },
};
const HOUSE: StructureTypeJson = { id: 'rs_house', name: 'House', hp_per_tile: 30000, garrison_slots: 2, rubble_cover: 1 };

function field(types: readonly UnitTypeJson[], seed = 0x3282): { sim: Sim; idx: number[] } {
  const sim = new Sim({ seed, width: W, height: 24, capacity: 24 });
  return { sim, idx: types.map((t) => sim.addUnitType(t)) };
}
/** Steps `ticks` ticks; `each` runs before every one with the tick about to run. */
function run(sim: Sim, ticks: number, each?: (t: number) => void): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    each?.(sim.tickCount);
    out.push(...sim.tick());
  }
  return out;
}
const handed = (es: readonly SimEvent[], unit: number): { tick: number; slot: number; left: number; of: number }[] =>
  es.flatMap((e) => (e.kind === 'restocked' && e.entity === unit ? [{ tick: e.tick, slot: e.slot, left: e.left, of: e.of }] : []));
const handedAt = (es: readonly SimEvent[], unit: number): number[] => handed(es, unit).map((h) => h.tick);
const firedAt = (es: readonly SimEvent[], unit: number): number[] => es.flatMap((e) => (e.kind === 'fire' && e.shooter === unit ? [e.tick] : []));
const targets = (es: readonly SimEvent[], unit: number): number[] => es.flatMap((e) => (e.kind === 'fire' && e.shooter === unit ? [e.target] : []));
const col = (sim: Sim, name: string): ArrayLike<number> => internals(sim)[name] as ArrayLike<number>;
const setRounds = (sim: Sim, unit: number, rounds: number, slot = 0): void => {
  sim.state.storesLeft[unit * 2 + slot] = rounds;
};

/** A team of `rounds` rounds one tile west of a standing carrier. */
function beside(rounds: number, carrier: UnitTypeJson = CARRIER, team: UnitTypeJson = TEAM): { sim: Sim; team: number; carrier: number; idx: number[] } {
  const { sim, idx } = field([team, carrier, MEN, HULK, RIFLES]);
  const t = sim.spawn(idx[0], 0, at(10), at(10));
  const c = sim.spawn(idx[1], 0, at(11), at(10));
  setRounds(sim, t, rounds);
  return { sim, team: t, carrier: c, idx };
}

describe('rule 3: one round every restock_s, after 10 quiet seconds', () => {
  it('a team that stands by a carrier gets a round every 300 ticks, and never more than its magazine', () => {
    const { sim, team } = beside(1);
    const es = run(sim, 1500);
    // 15 s is 300 ticks. The cover is written on tick 0 (an aura tick) and tick 0 counts one, so the 300th count is tick 299.
    expect(handed(es, team)).toEqual([
      { tick: 299, slot: 0, left: 2, of: 4 },
      { tick: 599, slot: 0, left: 3, of: 4 },
      { tick: 899, slot: 0, left: 4, of: 4 },
    ]);
    expect(sim.state.storesLeft[team * 2]).toBe(4);
    expect(col(sim, 'restockClock')[team]).toBe(0); // full: no round in hand
  });

  it('firing stops the clock: the next round comes 200 quiet ticks and 300 counted ones after the shot', () => {
    const { sim, team, idx } = beside(1);
    sim.spawn(idx[2], 1, at(10), at(15)); // men five tiles south
    const es = run(sim, 1100);
    const fired = firedAt(es, team);
    const got = handedAt(es, team);
    const emptied = es.flatMap((e) => (e.kind === 'storesEmpty' && e.entity === team ? [e.tick] : []));
    expect(fired.length).toBeGreaterThanOrEqual(2);
    expect(fired[0]).toBeLessThan(100);
    // The shot at F: ticks F to F+199 are not quiet, F+200 counts one, F+499 is the 300th, and the round is fired on F+500.
    expect(got[0]).toBe(fired[0] + 499);
    expect(fired[1]).toBe(fired[0] + 500);
    expect(got[1]).toBe(fired[1] + 499);
    // Every one of those shots was its last round, and said so once.
    expect(emptied).toEqual(fired);
  });

  it('being hit stops it the same way', () => {
    const skyOnly = teamOf({ ...LAUNCHER, can_target: ['air'] }); // it cannot answer the rifles, so only the hits speak
    const { sim, team, idx } = beside(1, CARRIER, skyOnly);
    const rifles = sim.spawn(idx[4], 1, at(10), at(14));
    const es = run(sim, 1200, (t) => {
      if (t === 300) sim.debugKill(rifles);
    });
    const lastHit = col(sim, 'lastDamagedTick')[team];
    expect(lastHit).toBeGreaterThan(100);
    expect(lastHit).toBeLessThan(320); // a round in the air at the kill may still land
    expect(firedAt(es, team)).toEqual([]);
    expect(handedAt(es, team)).toEqual([lastHit + 499, lastHit + 799, lastHit + 1099].filter((t) => t < 1200));
  });

  it('moving zeroes the round in hand, and the rounds already handed over stay', () => {
    const { sim, team } = beside(1);
    let stopped = -1;
    const es = run(sim, 1000, (t) => {
      if (t === 400) sim.queueCommand({ kind: 'move', ids: [team], x: at(10), y: at(11) }); // one tile south, still within 2 of the carrier
      if (t > 401 && stopped < 0 && sim.state.moving[team] === 0) stopped = t - 1; // the tick whose movement step ended the walk
    });
    expect(stopped).toBeGreaterThan(405);
    expect(stopped).toBeLessThan(440);
    // 299 as before. At tick 399 the clock held 100 of 300; the walk zeroed it, so the next round is 300 counts from the stop
    // (the stop tick counts one), not at 599.
    expect(handedAt(es, team)).toEqual([299, stopped + 299]);
    expect(sim.state.storesLeft[team * 2]).toBe(3);
  });

  it('a carrier that drives off stops handing rounds out', () => {
    const { sim, team, carrier } = beside(1);
    const es = run(sim, 700, (t) => {
      if (t === 100) sim.queueCommand({ kind: 'move', ids: [carrier], x: at(30), y: at(10) });
    });
    expect(handedAt(es, team)).toEqual([]);
    expect(sim.state.storesLeft[team * 2]).toBe(1);
    expect(col(sim, 'auraRestock')[team]).toBe(0);
  });

  it('riding inside a standing carrier counts, and inside a moving one does not', () => {
    const { sim, team, carrier } = beside(1);
    let aboard = -1;
    let halted = -1;
    const es = run(sim, 1400, (t) => {
      if (t === 0) sim.queueCommand({ kind: 'load', ids: [team], carrier });
      if (aboard < 0 && sim.state.carriedBy[team] === carrier) {
        aboard = t - 1;
        sim.queueCommand({ kind: 'move', ids: [carrier], x: at(30), y: at(10) }); // 19 tiles at a tile a second: 380 ticks on the road
      }
      if (aboard >= 0 && halted < 0 && t > aboard + 2 && sim.state.moving[carrier] === 0) halted = t - 1;
    });
    expect(aboard).toBeGreaterThanOrEqual(0);
    expect(halted).toBeGreaterThan(aboard + 300);
    expect(sim.state.carriedBy[team]).toBe(carrier);
    // Nothing on the road. The carrier stops on tick `halted`; the cover is written on the next aura tick (every 10th), which
    // counts one, so the round is 299 ticks after it.
    const covered = Math.ceil(halted / 10) * 10;
    expect(handedAt(es, team)).toEqual([covered + 299, covered + 599, covered + 899].filter((t) => t < 1400));
    expect(handedAt(es, team).length).toBeGreaterThanOrEqual(1);
  });

  it('two supply points do not add up: the shortest time covering the team wins', () => {
    const play = (carriers: readonly UnitTypeJson[]): number[] => {
      const { sim, idx } = field([TEAM, ...carriers]);
      const team = sim.spawn(idx[0], 0, at(10), at(10));
      carriers.forEach((_, k) => sim.spawn(idx[1 + k], 0, at(11), at(9 + k * 2)));
      setRounds(sim, team, 1);
      return handedAt(run(sim, 700), team);
    };
    const slow = carrierOf(30, 'rs_slow');
    expect(play([slow])).toEqual([599]); // 30 s is 600 ticks
    expect(play([slow, CARRIER])).toEqual([299, 599]);
    expect(play([CARRIER, slow])).toEqual([299, 599]); // in either spawn order
    expect(play([CARRIER, carrierOf(15, 'rs_second')])).toEqual([299, 599]); // two of the same: still one round every 300
  });

  it('the reach is the effect radius from the carrier centre: at 2 tiles yes, at 2.5 no', () => {
    const play = (dx: number): number[] => {
      const { sim, idx } = field([TEAM, CARRIER]);
      const team = sim.spawn(idx[0], 0, fx.from(10.5), at(10));
      sim.spawn(idx[1], 0, fx.from(10.5 + dx), at(10));
      setRounds(sim, team, 1);
      return handedAt(run(sim, 320), team);
    };
    expect(play(2)).toEqual([299]);
    expect(play(2.5)).toEqual([]);
  });

  it('only a type with a magazine is written: a rifle squad beside the carrier keeps a zero column', () => {
    const { sim, team, idx } = beside(1);
    const rifles = sim.spawn(idx[4], 0, at(10), at(11));
    run(sim, 20);
    expect([col(sim, 'auraRestock')[team], col(sim, 'auraRestock')[rifles]]).toEqual([300, 0]);
    expect(sim.restockState(rifles)).toBe(RESTOCK_NONE);
  });

  it('a prisoner and a team that is down are handed nothing, and lose the round in hand', () => {
    for (const out of ['prisoner', 'down'] as const) {
      const { sim, team } = beside(1);
      run(sim, 150);
      expect(col(sim, 'restockClock')[team], out).toBe(150);
      // The columns the two rules read, written here directly: neither state is reachable in a world this small.
      if (out === 'prisoner') (col(sim, 'prisoner') as Uint8Array)[team] = 1;
      else {
        (sim as unknown as { woundLive: boolean }).woundLive = true;
        (col(sim, 'woundState') as Uint8Array)[team] = 1;
      }
      const es = run(sim, 400);
      expect(handedAt(es, team), out).toEqual([]);
      expect([col(sim, 'restockClock')[team], sim.restockState(team)], out).toEqual([0, RESTOCK_NONE]);
    }
  });

  it('a team that dies mid-clock has both its columns zeroed on the next tick, not at the next aura tick', () => {
    const { sim, team } = beside(1);
    run(sim, 153);
    expect([col(sim, 'auraRestock')[team], col(sim, 'restockClock')[team]]).toEqual([300, 153]);
    sim.debugKill(team);
    run(sim, 1); // tick 153: not an aura tick (those are the ticks divisible by 10)
    expect([col(sim, 'auraRestock')[team], col(sim, 'restockClock')[team]]).toEqual([0, 0]);
  });

  it('a unit with two magazines fills its first slot first, on one clock', () => {
    const two = teamOf(LAUNCHER, { weapons: [LAUNCHER, { ...LAUNCHER, id: 'rs_second', magazine: 3 }] });
    const { sim, team } = beside(3, CARRIER, two);
    setRounds(sim, team, 1, 1);
    const got = handed(run(sim, 1000), team);
    expect(got).toEqual([
      { tick: 299, slot: 0, left: 4, of: 4 },
      { tick: 599, slot: 1, left: 2, of: 3 },
      { tick: 899, slot: 1, left: 3, of: 3 },
    ]);
  });
});

describe('rule 2 and rule 6: who hands rounds out', () => {
  /** A team of side `side` three tiles from a structure of `type` placed with `owner`. */
  function byPost(type: StructureTypeJson, side: number, owner?: number): { sim: Sim; team: number } {
    const { sim, idx } = field([TEAM]);
    const st = sim.addStructureType(type);
    sim.addStructure(st, [10 * W + 13], owner === undefined ? undefined : { owner });
    const team = sim.spawn(idx[0], side, at(10), at(10));
    setRounds(sim, team, 1);
    return { sim, team };
  }
  it('a camp with no owner restocks the side it produces for, and field works stay off', () => {
    const { sim, team } = byPost(CAMP, 0);
    expect(handedAt(run(sim, 320), team)).toEqual([299]);
    // The camp is still nobody's: no owner, so no target and no field-works fold.
    expect(internals(sim).fwLive).toBe(false);
  });
  it('and nobody else: not the other side, and a camp that produces for nobody restocks nobody', () => {
    const other = byPost(CAMP, 1);
    expect(handedAt(run(other.sim, 320), other.team)).toEqual([]);
    const nobodys: StructureTypeJson = { ...CAMP, produces_for: undefined };
    const idle = byPost(nobodys, 0);
    expect(handedAt(run(idle.sim, 320), idle.team)).toEqual([]);
  });
  it('a camp with no owner hands out rounds and nothing else: its healing stays an owned building\'s', () => {
    const { sim, idx } = field([TEAM, CARRIER]);
    const healer: StructureTypeJson = { ...CAMP, aura: { area: [{ radius: 4, affects: 'foot', restock_s: 15, heal_per_s: 0.02, heal_cap: 1 }] } };
    const st = sim.addStructureType(healer);
    sim.addStructure(st, [10 * W + 13]);
    const team = sim.spawn(idx[0], 0, at(10), at(10));
    sim.spawn(idx[1], 0, at(30), at(20)); // a unit with an aura far off: field works are live, so the heal columns are written
    run(sim, 20);
    expect(internals(sim).fwLive).toBe(true);
    expect([col(sim, 'auraRestock')[team], col(sim, 'auraHealRate')[team]]).toEqual([300, 0]);
    // The control: the same building, owned, heals too (0.02 of 30000 hp a second is 30 hp a tick, Q16.16).
    const owned = field([TEAM]);
    owned.sim.addStructure(owned.sim.addStructureType(healer), [10 * W + 13], { owner: 0 });
    const mine = owned.sim.spawn(owned.idx[0], 0, at(10), at(10));
    run(owned.sim, 20);
    expect(col(owned.sim, 'auraRestock')[mine]).toBe(300);
    expect(col(owned.sim, 'auraHealRate')[mine]).toBeGreaterThan(0);
  });
  it('an owned building restocks its owner (the enemy workshop), and not the side that does not own it', () => {
    const workshop: StructureTypeJson = { ...CAMP, produces_for: undefined };
    const mine = byPost(workshop, 1, 1);
    expect(handedAt(run(mine.sim, 320), mine.team)).toEqual([299]);
    const theirs = byPost(workshop, 0, 1);
    expect(handedAt(run(theirs.sim, 320), theirs.team)).toEqual([]);
  });
  it('the reach of a building is its own radius: at 4 tiles yes, at 4.5 no', () => {
    const play = (dx: number): number[] => {
      const { sim, idx } = field([TEAM]);
      sim.addStructure(sim.addStructureType(CAMP), [10 * W + 20]); // centre (20.5, 10.5)
      const team = sim.spawn(idx[0], 0, fx.from(20.5 - dx), at(10));
      setRounds(sim, team, 1);
      return handedAt(run(sim, 320), team);
    };
    expect(play(4)).toEqual([299]);
    expect(play(4.5)).toEqual([]);
  });
  it('a team inside a house is not covered: it must step out', () => {
    const { sim, idx } = field([TEAM]);
    sim.addStructure(sim.addStructureType(CAMP), [10 * W + 13]);
    const house = sim.addStructure(sim.addStructureType(HOUSE), [10 * W + 11]);
    const team = sim.spawn(idx[0], 0, at(10), at(10));
    setRounds(sim, team, 1);
    let inside = -1;
    let out = -1;
    const es = run(sim, 900, (t) => {
      if (t === 0) sim.queueCommand({ kind: 'garrison', ids: [team], structure: house });
      if (inside < 0 && sim.state.garrisonedIn[team] === house) inside = t - 1;
      if (t === 400) sim.queueCommand({ kind: 'move', ids: [team], x: at(10), y: at(10) });
      if (t > 401 && out < 0 && sim.state.garrisonedIn[team] < 0 && sim.state.moving[team] === 0) out = t - 1;
    });
    expect(inside).toBeGreaterThanOrEqual(0);
    expect(inside).toBeLessThan(100);
    expect(out).toBeGreaterThan(400);
    // Nothing in the 300-odd ticks inside. Out and standing at `out`: the cover is written on the next aura tick.
    expect(handedAt(es, team)).toEqual([Math.ceil(out / 10) * 10 + 299]);
  });
});

describe('rule 4: the last rounds are kept for vehicles and aircraft', () => {
  /** A saving team at (10,10) with `rounds` rounds, and whatever `place` adds. */
  function saver(rounds: number, weapon: WeaponJson = SAVER): { sim: Sim; team: number; idx: number[] } {
    const { sim, idx } = field([teamOf(weapon), MEN, HULK, PLANE]);
    const team = sim.spawn(idx[0], 0, at(10), at(10));
    setRounds(sim, team, rounds);
    return { sim, team, idx };
  }
  it('with only men to shoot it fires down to two and stops', () => {
    const { sim, team, idx } = saver(4);
    const men = sim.spawn(idx[1], 1, at(10), at(15));
    const es = run(sim, 600);
    expect(targets(es, team)).toEqual([men, men]);
    expect(sim.state.storesLeft[team * 2]).toBe(2);
    expect(sim.state.curTarget[team]).toBe(-1);
  });
  it('a weapon with no hold_last fires all four at them', () => {
    const { sim, team, idx } = saver(4, LAUNCHER);
    const men = sim.spawn(idx[1], 1, at(10), at(15));
    expect(targets(run(sim, 600), team)).toEqual([men, men, men, men]);
  });
  it('the saved rounds go to a vehicle, past nearer men', () => {
    const { sim, team, idx } = saver(4);
    const men = sim.spawn(idx[1], 1, at(10), at(13)); // three tiles
    const hulk = sim.spawn(idx[2], 1, at(10), at(17)); // seven
    // Nearest first while it has more than two; then the men are passed over.
    expect(targets(run(sim, 600), team)).toEqual([men, men, hulk, hulk]);
    expect(sim.state.storesLeft[team * 2]).toBe(0);
  });
  it('and to an aircraft', () => {
    const { sim, team, idx } = saver(2, { ...SAVER, can_target: ['ground', 'air'] });
    sim.spawn(idx[1], 1, at(10), at(13));
    const plane = sim.spawn(idx[3], 1, at(10), at(16));
    expect(targets(run(sim, 600), team)).toEqual([plane, plane]);
  });
  it('an attack order overrides it: the ordered men take the last two', () => {
    const { sim, team, idx } = saver(2);
    const men = sim.spawn(idx[1], 1, at(10), at(15));
    run(sim, 100); // identified by now, and nothing fired
    expect(sim.state.storesLeft[team * 2]).toBe(2);
    expect(sim.canFocus(team, men)).toBe(true);
    sim.queueCommand({ kind: 'attack', ids: [team], target: men });
    expect(targets(run(sim, 300), team)).toEqual([men, men]);
    expect(sim.state.storesLeft[team * 2]).toBe(0);
  });
  it('a saved round is not spent on a civilian by a unit marked to fire on them', () => {
    const shotsAtCivilian = (weapon: WeaponJson): number => {
      const { sim, idx } = field([teamOf(weapon), { ...MEN, id: 'rs_civilian', role: 'civilian' }]);
      const cell = sim.spawn(idx[0], 1, at(10), at(10));
      const civilian = sim.spawn(idx[1], 2, at(10), at(13));
      sim.setCivFire(cell);
      setRounds(sim, cell, 2);
      return targets(run(sim, 300), cell).filter((t) => t === civilian).length;
    };
    expect(shotsAtCivilian(LAUNCHER)).toBe(2); // the control: with nothing kept, both rounds go
    expect(shotsAtCivilian(SAVER)).toBe(0);
  });
  /** Enemy men ordered into a house six tiles south of the team; the team is held silent until they are inside. */
  function houseWith(rounds: number): { fired: SimEvent[]; house: number; team: number; sim: Sim } {
    const { sim, team, idx } = saver(0);
    const house = sim.addStructure(sim.addStructureType(HOUSE), [16 * W + 10]);
    const men = sim.spawn(idx[1], 1, at(11), at(16));
    sim.queueCommand({ kind: 'garrison', ids: [men], structure: house });
    run(sim, 100);
    expect(sim.state.garrisonedIn[men]).toBe(house);
    setRounds(sim, team, rounds);
    return { fired: run(sim, 500).filter((e) => e.kind === 'fire' && e.shooter === team), house, team, sim };
  }
  it('a building is not worth a saved round: four rounds shell the house twice, two not at all', () => {
    const four = houseWith(4);
    expect(four.fired.map((e) => (e.kind === 'fire' ? e.structure : -2))).toEqual([four.house, four.house]);
    expect(four.sim.state.storesLeft[four.team * 2]).toBe(2);
    expect(houseWith(2).fired).toEqual([]);
  });
  it('nor is a wall in the way', () => {
    const wallShots = (rounds: number): number => {
      const { sim, idx } = field([teamOf(SAVER)]);
      const panel = sim.addStructureType({ id: 'rs_wall', name: 'Wall', hp_per_tile: 30000, garrison_slots: 0, rubble_cover: 1 });
      for (let y = 0; y < 24; y++) sim.addStructure(panel, [y * W + 14]);
      const team = sim.spawn(idx[0], 1, at(12), at(10)); // side 1: a side a person holds never cuts a wall by itself
      setRounds(sim, team, rounds);
      sim.queueCommand({ kind: 'attackMove', ids: [team], x: at(24), y: at(10) });
      return firedAt(run(sim, 400), team).length;
    };
    expect(wallShots(4)).toBe(2); // down to the two it keeps
    expect(wallShots(2)).toBe(0);
  });
});

describe('rule 7: a team that will not shoot does not walk on', () => {
  /** A team at (6,10) attack-moving east along the row to (30,10), and enemy men standing 4 tiles south of the row at x = 16. */
  function advance(weapon: WeaponJson, rounds: number, opts: { order?: 'attackMove' | 'move'; men?: boolean } = {}): { sim: Sim; team: number; men: number } {
    const { sim, idx } = field([teamOf(weapon), MEN]);
    const team = sim.spawn(idx[0], 0, at(6), at(10));
    const men = opts.men === false ? -1 : sim.spawn(idx[1], 1, at(16), at(14));
    setRounds(sim, team, rounds);
    sim.queueCommand({ kind: opts.order ?? 'attackMove', ids: [team], x: at(30), y: at(10) });
    return { sim, team, men };
  }
  const xOf = (sim: Sim, id: number): number => sim.state.posX[id] >> 16;
  /** Where an empty team with `weapon` is standing 400 ticks into that advance. */
  const advanceX = (weapon: WeaponJson): number => {
    const { sim, team } = advance(weapon, 0);
    run(sim, 400);
    return xOf(sim, team);
  };

  it('an empty team stops where it would have stopped to fire, picks nothing, and walks on once the men are gone', () => {
    const { sim, team, men } = advance(LAUNCHER, 0);
    const es = run(sim, 600);
    expect(firedAt(es, team)).toEqual([]);
    expect([sim.state.curTarget[team], col(sim, 'engaging')[team]]).toEqual([-1, 1]);
    const held = xOf(sim, team);
    expect(held).toBeGreaterThan(6); // it did set off
    expect(held).toBeLessThan(17); // and never passed them
    sim.debugKill(men);
    run(sim, 600);
    expect(col(sim, 'engaging')[team]).toBe(0);
    expect(xOf(sim, team)).toBe(30);
  });
  it('it stops on the tile a team with rounds stops on: at effective range, not at its reach', () => {
    const empty = advance(CLOSE, 0);
    const armed = advance({ ...CLOSE, magazine: 10000 }, 10000);
    run(empty.sim, 400);
    run(armed.sim, 400);
    expect(firedAt(run(armed.sim, 100), armed.team).length).toBeGreaterThan(0);
    expect([empty.sim.state.posX[empty.team], empty.sim.state.posY[empty.team]]).toEqual([armed.sim.state.posX[armed.team], armed.sim.state.posY[armed.team]]);
    // The men stand at (16.5, 14.5), 4 rows off the team's row. Effective range 6 has them from x = 12.03 (16.5 - sqrt(36 - 16)),
    // which is tile 12. Reach 10 would have them from x = 7.33 (16.5 - sqrt(100 - 16)).
    expect(xOf(empty.sim, empty.team)).toBe(12);
    // The control, one range of 10 for both: it stops the moment it has the men identified, at x = 9.2, three tiles sooner.
    expect(advanceX(LAUNCHER)).toBe(9);
  });
  it('a house holding the enemy stops it at effective range too, where a team with rounds stops to shell it', () => {
    const houseX = (rounds: number, magazine: number): { x: number; fired: number } => {
      const { sim, idx } = field([teamOf({ ...CLOSE, magazine }), MEN]);
      const house = sim.addStructure(sim.addStructureType(HOUSE), [14 * W + 16]);
      const team = sim.spawn(idx[0], 0, at(6), at(10));
      const men = sim.spawn(idx[1], 1, at(17), at(14));
      setRounds(sim, team, 0);
      sim.queueCommand({ kind: 'garrison', ids: [men], structure: house });
      run(sim, 100);
      expect(sim.state.garrisonedIn[men]).toBe(house);
      setRounds(sim, team, rounds);
      sim.queueCommand({ kind: 'attackMove', ids: [team], x: at(30), y: at(10) });
      const es = run(sim, 500);
      return { x: sim.state.posX[team], fired: firedAt(es, team).length };
    };
    const empty = houseX(0, 4);
    const armed = houseX(10000, 10000);
    expect(empty.fired).toBe(0);
    expect(armed.fired).toBeGreaterThan(0);
    expect(empty.x).toBe(armed.x);
    expect(empty.x >> 16).toBe(12); // the house tile is (16,14), centre (16.5, 14.5): the same 12.03 as the men above
  });
  it('a team saving its last two and seeing only men stops the same, and fires nothing', () => {
    const { sim, team } = advance(SAVER, 2);
    const es = run(sim, 600);
    expect(firedAt(es, team)).toEqual([]);
    expect(sim.state.storesLeft[team * 2]).toBe(2);
    expect(col(sim, 'engaging')[team]).toBe(1);
    expect(xOf(sim, team)).toBeLessThan(17);
  });
  it('with nobody in reach it walks to its goal', () => {
    const { sim, team } = advance(LAUNCHER, 0, { men: false });
    run(sim, 600);
    expect(xOf(sim, team)).toBe(30);
  });
  it('a house holding the enemy stops it too', () => {
    const { sim, idx } = field([teamOf(SAVER), MEN]);
    const house = sim.addStructure(sim.addStructureType(HOUSE), [14 * W + 16]);
    const team = sim.spawn(idx[0], 0, at(6), at(10));
    const men = sim.spawn(idx[1], 1, at(17), at(14));
    setRounds(sim, team, 0);
    sim.queueCommand({ kind: 'garrison', ids: [men], structure: house });
    run(sim, 100);
    expect(sim.state.garrisonedIn[men]).toBe(house);
    setRounds(sim, team, 2);
    sim.queueCommand({ kind: 'attackMove', ids: [team], x: at(30), y: at(10) });
    const es = run(sim, 600);
    expect(firedAt(es, team)).toEqual([]);
    expect(col(sim, 'engaging')[team]).toBe(1);
    expect(xOf(sim, team)).toBeLessThan(17);
  });
  // The manager's condition on rule 7 (28 Dec): an empty team is never stuck for good by an enemy it can see. The stop lasts
  // only while the attack-move stands, so any order that is not an attack-move past that enemy frees it on the spot.
  it('a new order frees it at once: a move walks it past the men, and a halt ends the order', () => {
    for (const order of ['move', 'halt'] as const) {
      const { sim, team } = advance(LAUNCHER, 0);
      run(sim, 600);
      const held = xOf(sim, team);
      expect(col(sim, 'engaging')[team], order).toBe(1);
      sim.queueCommand(order === 'move' ? { kind: 'move', ids: [team], x: at(30), y: at(10) } : { kind: 'halt', ids: [team] });
      run(sim, 2);
      expect(col(sim, 'engaging')[team], order).toBe(0); // from the very next combat step
      run(sim, 40);
      // A tile a second: 40 ticks is two tiles.
      if (order === 'move') expect(xOf(sim, team), order).toBeGreaterThanOrEqual(held + 1);
      run(sim, 600);
      expect(xOf(sim, team), order).toBe(order === 'move' ? 30 : held);
      expect(firedAt(run(sim, 20), team), order).toEqual([]);
    }
  });
  it('and so does an order to board a carrier that has driven up (rule 8: the carrier comes to the team)', () => {
    const { sim, idx } = field([TEAM, MEN, CARRIER]);
    const team = sim.spawn(idx[0], 0, at(6), at(10));
    sim.spawn(idx[1], 1, at(16), at(14));
    const carrier = sim.spawn(idx[2], 0, at(2), at(10));
    setRounds(sim, team, 0);
    sim.queueCommand({ kind: 'attackMove', ids: [team], x: at(30), y: at(10) });
    run(sim, 600);
    expect(col(sim, 'engaging')[team]).toBe(1);
    sim.queueCommand({ kind: 'load', ids: [team], carrier });
    run(sim, 400);
    expect(sim.state.carriedBy[team]).toBe(carrier);
  });
  it('an enemy it could never hurt holds it no longer than it holds a team with rounds', () => {
    // Armour the launcher cannot hurt: the team stops by it with rounds or without, and a move order takes it away either way.
    const armour: UnitTypeJson = { ...HULK, id: 'rs_fort', hull: { hp: 3000000, armor: { front: 5000, side: 5000, rear: 5000 } } };
    for (const rounds of [0, 4]) {
      const { sim, idx } = field([TEAM, armour]);
      const team = sim.spawn(idx[0], 0, at(6), at(10));
      sim.spawn(idx[1], 1, at(16), at(14));
      setRounds(sim, team, rounds);
      sim.queueCommand({ kind: 'attackMove', ids: [team], x: at(30), y: at(10) });
      run(sim, 600);
      expect(col(sim, 'engaging')[team], String(rounds)).toBe(1);
      expect(xOf(sim, team), String(rounds)).toBeLessThan(17);
      sim.queueCommand({ kind: 'move', ids: [team], x: at(30), y: at(10) });
      run(sim, 600);
      expect(xOf(sim, team), String(rounds)).toBe(30);
    }
  });
  // The sim-guard read's finding: "will not shoot" is the whole unit, not one weapon of it.
  it('a unit with an empty weapon and one it can still fight with closes to that weapon, and fires it', () => {
    const COAX: WeaponJson = { id: 'rs_coax', type: 'small_arms', range_tiles: 5, accuracy: 0.9, damage: 6, suppression: 0, rof_per_min: 120 };
    const closing = (second: WeaponJson, secondRounds: number): { x: number; fired: string[]; engaging: number } => {
      const { sim, idx } = field([{ ...TEAM, id: 'rs_two', weapons: [LAUNCHER, second] }, MEN]);
      const team = sim.spawn(idx[0], 0, at(6), at(10));
      sim.spawn(idx[1], 1, at(16), at(14));
      setRounds(sim, team, 0);
      if (second.magazine !== undefined) setRounds(sim, team, secondRounds, 1);
      sim.queueCommand({ kind: 'attackMove', ids: [team], x: at(30), y: at(10) });
      const es = run(sim, 500);
      const fired = es.flatMap((e) => (e.kind === 'fire' && e.shooter === team ? [e.weaponId] : []));
      return { x: xOf(sim, team), fired: [...new Set(fired)], engaging: col(sim, 'engaging')[team] };
    };
    // The coax reaches 5 tiles: the men, 4 rows off, are in it only from x = 13.5 (16.5 - sqrt(25 - 16)), tile 13. The empty
    // launcher's 10 has them as soon as they are identified, at x = 9.2, where this unit stood silent before the fix.
    expect(closing(COAX, 0)).toEqual({ x: 13, fired: ['rs_coax'], engaging: 1 });
    // The same with rounds counted in the second weapon...
    expect(closing({ ...COAX, magazine: 10000 }, 10000)).toEqual({ x: 13, fired: ['rs_coax'], engaging: 1 });
    // ...and with that one empty too it is a unit that will not shoot: it stops by the launcher's range, silent.
    expect(closing({ ...COAX, magazine: 30 }, 0)).toEqual({ x: 9, fired: [], engaging: 1 });
  });
  it('an empty unit marked to fire on civilians stops by a civilian, as it would have stopped to fire', () => {
    const { sim, idx } = field([teamOf(CLOSE), { ...MEN, id: 'rs_civilian', role: 'civilian' }]);
    const cell = sim.spawn(idx[0], 1, at(6), at(10));
    sim.spawn(idx[1], 2, at(16), at(14));
    sim.setCivFire(cell);
    setRounds(sim, cell, 0);
    sim.queueCommand({ kind: 'attackMove', ids: [cell], x: at(30), y: at(10) });
    run(sim, 500);
    expect([xOf(sim, cell), col(sim, 'engaging')[cell]]).toEqual([12, 1]); // effective range 6, as for the men above
  });
  it('an attack-move that still passes the men does not free it: only an order off the attack-move does', () => {
    const { sim, team } = advance(LAUNCHER, 0);
    run(sim, 600);
    expect(col(sim, 'engaging')[team]).toBe(1);
    // Back west, the way it came: still an attack-move, and the men are still in reach where it stands, so it stays, as rule 7
    // says. That is the one order that does not move it; the test above is the way out.
    sim.queueCommand({ kind: 'attackMove', ids: [team], x: at(2), y: at(10) });
    run(sim, 200);
    expect(col(sim, 'engaging')[team]).toBe(1);
  });
  it('only on an attack-move: a plain move walks through, and a team standing with no order never latches', () => {
    const moved = advance(LAUNCHER, 0, { order: 'move' });
    let latched = 0;
    run(moved.sim, 600, () => {
      latched += col(moved.sim, 'engaging')[moved.team];
    });
    expect(latched).toBe(0);
    expect(xOf(moved.sim, moved.team)).toBe(30);
    const { sim, idx } = field([TEAM, MEN]);
    const still = sim.spawn(idx[0], 0, at(10), at(10));
    sim.spawn(idx[1], 1, at(10), at(14));
    setRounds(sim, still, 0);
    run(sim, 200, () => {
      latched += col(sim, 'engaging')[still];
    });
    expect(latched).toBe(0);
  });
  it('an aircraft out of rounds keeps the old rule: it flies on', () => {
    // The gunship is given the team's eyes (PLANE's own see two tiles, so it would pass the men unseen whatever the rule says).
    const flight = (rounds: number): { x: number; latched: number; fired: number } => {
      const { sim, idx } = field([{ ...PLANE, id: 'rs_gunship', sensors: SENSORS, weapons: [LAUNCHER] }, MEN]);
      const ship = sim.spawn(idx[0], 0, at(6), at(10));
      sim.spawn(idx[1], 1, at(16), at(14));
      setRounds(sim, ship, rounds);
      sim.queueCommand({ kind: 'attackMove', ids: [ship], x: at(30), y: at(10) });
      let latched = 0;
      const es = run(sim, 100, () => {
        latched += col(sim, 'engaging')[ship];
      });
      return { x: xOf(sim, ship), latched, fired: firedAt(es, ship).length };
    };
    // The control: with rounds it sees the men, halts at x = 9.2 as the team does, and fires. So it could have been held.
    const armed = flight(4);
    expect([armed.x, armed.fired]).toEqual([9, 3]);
    expect(armed.latched).toBeGreaterThan(0);
    // Empty, it never latches: 100 ticks at a tile a second from x = 6.5 is x = 11.5.
    expect(flight(0)).toEqual({ x: 11, latched: 0, fired: 0 });
  });
});

describe('rule 5: the click on an enemy with an empty team (emptyFor)', () => {
  function facing(weapons: WeaponJson[], foe: UnitTypeJson = MEN): { sim: Sim; team: number; foe: number } {
    const { sim, idx } = field([{ ...TEAM, weapons }, foe]);
    const team = sim.spawn(idx[0], 0, at(10), at(10));
    const enemy = sim.spawn(idx[1], 1, at(10), at(15));
    setRounds(sim, team, 0);
    run(sim, 100);
    return { sim, team, foe: enemy };
  }
  it('true when an empty weapon is all that refuses the order, false the moment it has a round', () => {
    const { sim, team, foe } = facing([LAUNCHER]);
    expect([sim.canFocus(team, foe), sim.emptyFor(team, foe)]).toEqual([false, true]);
    setRounds(sim, team, 1);
    expect([sim.canFocus(team, foe), sim.emptyFor(team, foe)]).toEqual([true, false]);
  });
  it('false when something else refuses it: a target it could never aim at, its own side, a dead man, an id out of range', () => {
    const sky = facing([LAUNCHER], PLANE); // a ground-only launcher under an aircraft
    expect([sky.sim.canFocus(sky.team, sky.foe), sky.sim.emptyFor(sky.team, sky.foe)]).toEqual([false, false]);
    const { sim, team, foe } = facing([LAUNCHER]);
    expect(sim.emptyFor(team, team)).toBe(false);
    expect(sim.emptyFor(team, 99)).toBe(false);
    expect(sim.emptyFor(-1, foe)).toBe(false);
    sim.debugKill(foe);
    expect(sim.emptyFor(team, foe)).toBe(false);
    // An enemy its side has not identified yet (no tick has run): the order is refused for that, not for the rounds.
    const fresh = field([TEAM, MEN]);
    const t = fresh.sim.spawn(fresh.idx[0], 0, at(10), at(10));
    const unseen = fresh.sim.spawn(fresh.idx[1], 1, at(10), at(15));
    setRounds(fresh.sim, t, 0);
    expect(fresh.sim.emptyFor(t, unseen)).toBe(false);
    fresh.sim.identifyTo(0, unseen);
    expect(fresh.sim.emptyFor(t, unseen)).toBe(true);
  });
  it('false for a unit that can still fire something at it, and in a world with no magazine', () => {
    const rifle = RIFLES.weapons?.[0] as WeaponJson;
    const both = facing([LAUNCHER, rifle]);
    expect([both.sim.canFocus(both.team, both.foe), both.sim.emptyFor(both.team, both.foe)]).toEqual([true, false]);
    const none = facing([rifle]);
    expect(none.sim.emptyFor(none.team, none.foe)).toBe(false);
  });
});

describe('the card reads (restockState, restockTicksLeft)', () => {
  it('nothing to fill, no supply, counting with the ticks left, moving, and full again', () => {
    const { sim, team, carrier } = beside(4);
    run(sim, 20);
    expect(sim.restockState(team)).toBe(RESTOCK_NONE); // full
    setRounds(sim, team, 3);
    run(sim, 100);
    // 100 ticks counted of 300.
    expect([sim.restockState(team), sim.restockTicksLeft(team)]).toEqual([RESTOCK_COUNTING, 200]);
    sim.queueCommand({ kind: 'move', ids: [team], x: at(10), y: at(11) });
    run(sim, 5);
    expect([sim.restockState(team), sim.restockTicksLeft(team)]).toEqual([RESTOCK_MOVING, 0]);
    sim.queueCommand({ kind: 'move', ids: [carrier], x: at(30), y: at(10) });
    run(sim, 100);
    expect(sim.restockState(team)).toBe(RESTOCK_NO_SUPPLY);
    expect(sim.restockState(-1)).toBe(RESTOCK_NONE);
    expect(sim.restockState(99)).toBe(RESTOCK_NONE);
  });
  it('fired and hit, each for 200 ticks', () => {
    const fired = beside(1);
    fired.sim.spawn(fired.idx[2], 1, at(10), at(15));
    const shot = firedAt(run(fired.sim, 100), fired.team)[0];
    expect(fired.sim.restockState(fired.team)).toBe(RESTOCK_FIRED);
    // The read is about the tick that runs next. Tick shot+199 is the last one held; shot+200 counts the first of 300.
    run(fired.sim, shot + 199 - fired.sim.tickCount);
    expect([fired.sim.restockState(fired.team), fired.sim.restockTicksLeft(fired.team)]).toEqual([RESTOCK_FIRED, 0]);
    run(fired.sim, 1);
    expect([fired.sim.restockState(fired.team), fired.sim.restockTicksLeft(fired.team)]).toEqual([RESTOCK_COUNTING, 300]);
    run(fired.sim, 1);
    expect([fired.sim.restockState(fired.team), fired.sim.restockTicksLeft(fired.team)]).toEqual([RESTOCK_COUNTING, 299]);

    const hit = beside(1, CARRIER, teamOf({ ...LAUNCHER, can_target: ['air'] }));
    const rifles = hit.sim.spawn(hit.idx[4], 1, at(10), at(14));
    run(hit.sim, 200);
    expect(hit.sim.restockState(hit.team)).toBe(RESTOCK_HIT);
    hit.sim.debugKill(rifles);
  });
});

describe('the hash and the save', () => {
  it('folds both columns once a magazine and a supply point are registered, and neither before', () => {
    const { sim, team } = beside(1);
    run(sim, 50);
    const h = sim.hash();
    (col(sim, 'restockClock') as Int32Array)[team] += 1;
    expect(sim.hash()).not.toBe(h);
    (col(sim, 'restockClock') as Int32Array)[team] -= 1;
    (col(sim, 'auraRestock') as Int32Array)[team] += 1;
    expect(sim.hash()).not.toBe(h);
    (col(sim, 'auraRestock') as Int32Array)[team] -= 1;
    expect(sim.hash()).toBe(h);
    // A magazine and no supply point: the columns are outside the hash (the magazine world's pin is the proof it never moved).
    const lone = field([TEAM]);
    const t = lone.sim.spawn(lone.idx[0], 0, at(10), at(10));
    const before = lone.sim.hash();
    (col(lone.sim, 'restockClock') as Int32Array)[t] = 7;
    expect(lone.sim.hash()).toBe(before);
    expect(internals(lone.sim).restockLive).toBe(false);
    // A supply point and no magazine: the same.
    const idle = field([RIFLES, CARRIER]);
    const r = idle.sim.spawn(idle.idx[0], 0, at(10), at(10));
    idle.sim.spawn(idle.idx[1], 0, at(11), at(10));
    run(idle.sim, 30);
    expect([internals(idle.sim).restockLive, internals(idle.sim).storesLive, col(idle.sim, 'auraRestock')[r]]).toEqual([true, false, 0]);
  });
  it('a save taken mid-clock resumes to the same rounds on the same ticks', () => {
    const a = beside(1);
    run(a.sim, 450);
    const b = beside(1);
    restoreSim(b.sim, encodeSim(a.sim));
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect([col(b.sim, 'auraRestock')[b.team], col(b.sim, 'restockClock')[b.team], b.sim.state.storesLeft[b.team * 2]]).toEqual([300, 150, 2]);
    expect(handedAt(run(b.sim, 500), b.team)).toEqual([599, 899]);
    expect(handedAt(run(a.sim, 500), a.team)).toEqual([599, 899]);
    expect(b.sim.hash()).toBe(a.sim.hash());
  });
  it('a poisoned save is refused: a clock at its cover, a cover with no magazine, a latch that disagrees with the types', () => {
    const cut = (poison: (sim: Sim, team: number, carrier: number) => void): (() => void) => {
      const a = beside(1);
      run(a.sim, 450);
      poison(a.sim, a.team, a.carrier);
      const bytes = encodeSim(a.sim);
      return () => restoreSim(beside(1).sim, bytes);
    };
    const set = (sim: Sim, name: string, id: number, v: number): void => {
      (col(sim, name) as Int32Array)[id] = v;
    };
    expect(cut(() => undefined)).not.toThrow();
    expect(cut((s, t) => set(s, 'restockClock', t, 300))).toThrow(/unit 0: a restock clock of 300 under a restock time of 300/);
    expect(cut((s, t) => set(s, 'restockClock', t, -1))).toThrow(/a restock clock of -1/);
    expect(cut((s, t) => set(s, 'auraRestock', t, 0))).toThrow(/a restock clock of 150 under a restock time of 0/);
    expect(cut((s, t) => set(s, 'auraRestock', t, 12001))).toThrow(/a restock time of 12001 ticks, outside 0..12000/);
    expect(cut((s, _t, c) => set(s, 'auraRestock', c, 300))).toThrow(/unit 1: a restock time of 300 ticks, where nothing restocks/);
    expect(cut((s) => set(s, 'auraRestock', 20, 300))).toThrow(/unit 20: a restock time of 300 ticks, where nothing restocks/); // no unit there
    expect(cut((s) => { (s as unknown as { restockLive: boolean }).restockLive = false; })).toThrow(/restockLive is false and the registered types say true/);
  });
});

describe('the loader', () => {
  const unit = (weapon: Partial<WeaponJson>, patch: Partial<UnitTypeJson> = {}) => (): unknown => unitTypeFromJson({ ...TEAM, weapons: [{ ...LAUNCHER, ...weapon }], ...patch });
  it('hold_last is a whole number from 1 to the magazine, and needs one', () => {
    for (const h of [0, -1, 1.5, 5]) expect(unit({ hold_last: h }), String(h)).toThrow(/hold_last must be a whole number in 1-4 \(its magazine\)/);
    expect(unit({ hold_last: 4 })).not.toThrow();
    expect(unit({ hold_last: 1 })).not.toThrow();
    expect(unit({ hold_last: 2, magazine: undefined })).toThrow(/hold_last needs a magazine/);
    expect(unitTypeFromJson(teamOf(SAVER)).weapons[0].holdLast).toBe(2);
    expect(unitTypeFromJson(TEAM).weapons[0].holdLast).toBe(0);
  });
  it('hold_last is for a unit with one weapon: beside a second it is refused, on either', () => {
    const second: WeaponJson = { ...LAUNCHER, id: 'rs_second' };
    expect(() => unitTypeFromJson({ ...TEAM, weapons: [SAVER, second] })).toThrow(/unit rs_team: hold_last is for a unit with one weapon/);
    expect(() => unitTypeFromJson({ ...TEAM, weapons: [second, SAVER] })).toThrow(/hold_last is for a unit with one weapon/);
    expect(() => unitTypeFromJson({ ...TEAM, weapons: [LAUNCHER, second] })).not.toThrow();
  });
  const effect = (e: Record<string, unknown>, forUnit: boolean) => (): unknown =>
    forUnit
      ? unitTypeFromJson({ ...CARRIER, aura: { area: [{ radius: 2, affects: 'foot', ...e }] } })
      : structureTypeFromJson({ ...CAMP, aura: { area: [{ radius: 4, affects: 'foot', ...e }] } }, 20);
  it('restock_s is above 0 and at most 600, at least a tick, and on a unit needs stationary', () => {
    for (const forUnit of [true, false]) {
      const base = forUnit ? { stationary: true } : {};
      for (const s of [0, -15, 601]) expect(effect({ ...base, restock_s: s }, forUnit), String(s)).toThrow(/restock_s must be above 0 and at most 600/);
      expect(effect({ ...base, restock_s: 0.01 }, forUnit)).toThrow(/restock_s 0.01 is under one tick/);
      expect(effect({ ...base, restock_s: 600 }, forUnit)).not.toThrow();
    }
    expect(effect({ restock_s: 15 }, true)).toThrow(/restock_s on a unit needs stationary: true/);
    expect(effect({ restock_s: 15, stationary: false }, true)).toThrow(/restock_s on a unit needs stationary: true/);
    // 15 s at 20 ticks a second is 300 ticks; 0.5 s is 10.
    expect(unitTypeFromJson(CARRIER).aura?.map((e) => e.restockTicks)).toEqual([300, 300]);
    expect(structureTypeFromJson({ ...CAMP, aura: { area: [{ radius: 4, affects: 'foot', restock_s: 0.5 }] } }, 20).aura?.area[0].restockTicks).toBe(10);
    expect(structureTypeFromJson(CAMP, 20).aura?.supplies).toBe(true);
    expect(structureTypeFromJson({ ...CAMP, aura: { area: [{ radius: 4, affects: 'foot', heal_per_s: 0.01 }] } }, 20).aura?.supplies).toBe(false);
    expect(unitTypeFromJson(TEAM).stocked).toBe(true);
    expect(unitTypeFromJson(RIFLES).stocked).toBe(false);
  });
});
