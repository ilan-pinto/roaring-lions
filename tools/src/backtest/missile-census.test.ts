// GH-3281 (resupply slice S1): the missile count. Every expected number is a literal worked out by hand.

import { describe, expect, it } from 'vitest';
import { fx, Sim } from '@lions/sim';
import { units } from '@lions/data';
import {
  checkSeedCounts,
  checkStock,
  countedRuns,
  MISSILE_TEAMS,
  outcomesOf,
  pairedRecord,
  report,
  stockOf,
  targetClassOf,
  teamStats,
  targetShares,
  teamsOf,
  watchMissiles,
  whole,
  withStock,
  type RunRow,
  type TeamRow,
} from './missile-census';

const team = (unit: string, vehicle: number, men = 0, building = 0, aircraft = 0): TeamRow => ({ unit, shots: { men, vehicle, building, aircraft } });
const run = (mission: string, seed: number, teams: TeamRow[], over: Partial<RunRow> = {}): RunRow => ({ mission, seed, result: 'victory', stars: 2, lost: 0, teams, ...over });

describe('what a missile went at', () => {
  it('a building has no target unit', () => {
    expect(targetClassOf(undefined)).toBe('building');
  });
  it('aircraft comes before wheels: a drone defaults to wheeled', () => {
    expect(targetClassOf({ isAir: true, wheeled: true, role: 'drone' })).toBe('aircraft');
    expect(targetClassOf({ isAir: false, wheeled: true, role: 'mbt' })).toBe('vehicle');
    expect(targetClassOf({ isAir: false, wheeled: false, role: 'infantry' })).toBe('men');
  });
  it('a ground robot is a vehicle though it walks: the recon dog is not a man on foot', () => {
    const dog = units.ugv_recon_dog;
    expect([dog.role, dog.mobility.wheeled]).toEqual(['drone', false]);
    expect(targetClassOf({ isAir: false, wheeled: false, role: 'drone' })).toBe('vehicle');
  });
});

describe('which teams are counted', () => {
  it('every unit on the ground that carries a missile is one of them, so a new team cannot be left out quietly', () => {
    const carriers = Object.values(units).filter((u) => (u.mobility as { domain?: string }).domain !== 'air' && (u as { weapons?: { type: string }[] }).weapons?.some((w) => w.type === 'atgm'));
    expect(carriers.map((u) => u.id).sort()).toEqual([...MISSILE_TEAMS].sort());
  });
});

describe('the tallies', () => {
  // Two seeds of `a` and one of `b`. Spike teams fired 0, 4, 7 (seed 1), 5 (seed 2) and 1.
  const rows: RunRow[] = [
    run('a', 1, [team('at_team', 0), team('at_team', 4), team('at_team', 3, 4), team('atgm_cell', 2)]),
    run('a', 2, [team('at_team', 1, 2, 2)]),
    run('b', 1, [team('at_team', 1)], { result: 'defeat', stars: 0, lost: 3 }),
  ];

  it('counts one row per team per run', () => {
    expect(teamStats(rows, 'at_team')).toEqual({
      seen: 5,
      neverPct: 20,
      mean: 3.4,
      most: 7,
      atLeast: { 3: 60, 4: 60, 5: 40, 7: 20 },
      missions: 2,
      // Mission `a`: the busiest team fired 7 and 5, four or more on both seeds. Mission `b`: 1.
      missionsBusiest4: 1,
    });
    expect(teamStats(rows, 'manpad_team')).toMatchObject({ seen: 0, most: 0, missions: 0, missionsBusiest4: 0 });
  });

  it('a mission where the busiest team fires four or more on fewer than half the seeds does not count', () => {
    const three = [run('c', 1, [team('at_team', 4)]), run('c', 2, [team('at_team', 1)]), run('c', 3, [team('at_team', 1)])];
    expect(teamStats(three, 'at_team').missionsBusiest4).toBe(0);
    expect(teamStats(three.slice(0, 2), 'at_team').missionsBusiest4).toBe(1);
  });

  it('shares each team\'s missiles by target', () => {
    // at_team: men 4 + 2, vehicles 4 + 3 + 1 + 1, buildings 2: 17 missiles.
    expect(targetShares(rows, 'at_team')).toEqual({ total: 17, men: (100 * 6) / 17, vehicle: (100 * 9) / 17, building: (100 * 2) / 17, aircraft: 0 });
    expect(targetShares(rows, 'manpad_team')).toEqual({ total: 0, men: 0, vehicle: 0, building: 0, aircraft: 0 });
  });

  it('counts lost runs, units lost and missiles at vehicles a run', () => {
    expect(outcomesOf(rows)).toEqual({ runs: 3, lostRuns: 1, unitsLost: 1, vehicleShots: { at_team: 3, atgm_cell: 2 / 3, manpad_team: 0, at_nlos_team: 0 } });
  });

  it('counts a mission\'s own winning plan once a mission, won or lost, and nothing else', () => {
    const rec = (id: string, label: string, expected: string) => ({ id, label, expect: expected });
    const log = [rec('a', 'a (line only)', 'victory'), rec('a', 'a', 'victory'), rec('b', 'b', 'defeat'), rec('b', 'b', 'victory'), rec('a', 'a', 'victory')];
    expect(countedRuns(log)).toEqual([1, 3]);
  });

  it('says what share of teams used their whole stock, and only when there is one', () => {
    // Spike teams fired 0, 4, 7, 5 and 1: with a stock of 4, three of the five are empty.
    expect(report(rows, 4, 2)).toContain('Teams that used their whole stock: `at_team` 60%, `atgm_cell` 0%.');
    expect(report(rows, 1, 2)).toContain('Teams that used their whole stock: `at_team` 80%, `atgm_cell` 100%.');
    expect(report(rows, undefined, 2)).not.toContain('whole stock');
  });

  it('refuses a team that fired more than its stock', () => {
    expect(() => checkStock(rows, 7)).not.toThrow();
    expect(() => checkStock(rows, 6)).toThrow(/a, seed 1: at_team fired 7 with a stock of 6/);
  });
});

describe('the trial stock', () => {
  it('gives each missile weapon of the four teams a magazine and leaves the shipped data alone', () => {
    const stocked = withStock(units, 3);
    for (const id of ['at_team', 'atgm_cell', 'manpad_team', 'at_nlos_team'] as const) {
      expect(stocked[id].weapons.map((w) => (w as { magazine?: number }).magazine)).toEqual([3]);
      expect(stocked[id].weapons[0], id).not.toHaveProperty('hold_last');
    }
    // The shipped data keeps its own: four with the last two saved, and none on the shoulder-launched anti-air team.
    for (const id of ['at_team', 'atgm_cell', 'at_nlos_team'] as const) expect(units[id].weapons[0], id).toMatchObject({ magazine: 4, hold_last: 2 });
    expect(units.manpad_team.weapons[0]).not.toHaveProperty('magazine');
    expect(stocked.gun_truck).toBe(units.gun_truck);
  });

  it('no limit is no magazine at all, and either trial has no unit that hands rounds out', () => {
    for (const trial of [withStock(units, Infinity), withStock(units, 3)]) {
      expect(JSON.stringify(trial)).not.toMatch(/restock_s|hold_last/);
    }
    const free = withStock(units, Infinity);
    for (const id of ['at_team', 'atgm_cell', 'manpad_team', 'at_nlos_team'] as const) expect(free[id].weapons[0], id).not.toHaveProperty('magazine');
    expect(JSON.stringify(units.ifv_namer)).toContain('restock_s');
  });

  it('refuses a team with no missile weapon to stock', () => {
    const bare = { ...units, at_team: { ...units.at_team, weapons: [] } };
    expect(() => withStock(bare, 1)).toThrow(/at_team has no missile/);
  });

  /** A Spike team and four bulldozers in front of it (vehicles that cannot shoot back), on open ground, for a minute. */
  const fight = (types: typeof units): TeamRow[] => {
    const watch = watchMissiles(Sim.prototype);
    try {
      const sim = new Sim({ seed: 7, width: 64, height: 64, capacity: 16 });
      const spike = sim.addUnitType(types.at_team);
      sim.spawn(spike, 0, fx.from(10.5), fx.from(30.5));
      // A second team in a far corner with nothing in reach: it is still a team seen.
      sim.spawn(spike, 0, fx.from(60.5), fx.from(2.5));
      const dozer = sim.addUnitType(types.dozer_d9);
      for (let i = 0; i < 4; i++) sim.spawn(dozer, 1, fx.from(17.5), fx.from(27.5 + i * 2));
      for (let t = 0; t < 1200; t++) sim.tick();
      return teamsOf(sim, watch.of(sim));
    } finally {
      watch.restore();
    }
  };
  const fired = (rows: TeamRow[]): number => rows[0].shots.vehicle + rows[0].shots.men + rows[0].shots.building + rows[0].shots.aircraft;

  it('a real Spike team fires more than one missile, and one with a stock of 1', () => {
    const free = fight(units);
    expect(free.map((r) => r.unit)).toEqual(['at_team', 'at_team']);
    expect(fired(free.slice(1))).toBe(0);
    expect(free[0].shots.vehicle).toBeGreaterThanOrEqual(2);
    expect(fired(fight({ ...units, ...withStock(units, 1) }))).toBe(1);
  });

  it('puts the prototype back', () => {
    const before = Sim.prototype.tick;
    watchMissiles(Sim.prototype).restore();
    expect(Sim.prototype.tick).toBe(before);
  });
});

describe('the refusals that keep a reading honest', () => {
  it('an option takes a whole number from 1, and is the fallback when it is not given', () => {
    expect(whole(['--seeds=1'], 'seeds', 30)).toBe(1);
    expect(whole([], 'seeds', 30)).toBe(30);
    expect(whole([], 'stock')).toBeUndefined();
    expect([stockOf([]), stockOf(['--stock=3']), stockOf(['--unlimited'])]).toEqual([undefined, 3, Infinity]);
    expect(() => stockOf(['--stock=3', '--unlimited'])).toThrow('give one');
    for (const bad of ['0', '-2', '1.5', 'four', '']) expect(() => whole([`--jobs=${bad}`], 'jobs', 4), bad).toThrow('missile-census: --jobs takes a whole number from 1');
  });
  it('a tapped run is paired with the one record it added, and a run that added none is not counted', () => {
    const log = [{ id: 'first', endTick: 100 }, { id: 'second', endTick: 250 }];
    expect(pairedRecord(log, 1, 'second', 250)).toBe(1);
    expect(pairedRecord(log, 2, 'third', 90)).toBeUndefined();
  });
  it('refuses two records for one tapped run', () => {
    const log = [{ id: 'first', endTick: 100 }, { id: 'first', endTick: 100 }];
    expect(() => pairedRecord(log, 0, 'first', 100)).toThrow('missile-census: 2 records for one tapped run of first; the pairing is lost');
  });
  it('refuses a record of another mission', () => {
    expect(() => pairedRecord([{ id: 'second', endTick: 250 }], 0, 'first', 250)).toThrow('missile-census: the tapped run is first, its record second; the pairing is lost');
  });
  it('refuses a record that ended on another tick', () => {
    expect(() => pairedRecord([{ id: 'first', endTick: 251 }], 0, 'first', 250)).toThrow('missile-census: first ended at tick 250, its record at 251; the pairing is lost');
  });
  it('every seed counts the same number of missions, and at least one', () => {
    expect(() => checkSeedCounts([40, 40, 40])).not.toThrow();
    expect(() => checkSeedCounts([40, 39, 40])).toThrow('missile-census: the seeds counted 40, 39, 40 missions; they should all count the same');
    expect(() => checkSeedCounts([0, 0])).toThrow('missile-census: the seeds counted 0, 0 missions; they should all count the same');
  });
});
