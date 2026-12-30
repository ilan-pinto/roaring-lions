// GH-3311: the constructed worlds the report is judged on. Every expected figure is a literal, worked out from the world as set up.
import { describe, expect, it } from 'vitest';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import { FacingWatch, between, emptyRow, facingTable, sumRows, type FacingRow } from './vehicle-facing';

const PLATE = { front: 900, side: 900, rear: 900 };
const TANK: UnitTypeJson = {
  id: 'vf_tank', role: 'mbt', hull: { hp: 3000, armor: PLATE }, mobility: { speed_tiles_s: 1, turn_rate_deg_s: 30 },
  sensors: { optics: 2, sight_tiles: 12, signature: 1 },
};
/** Here only to be seen. */
const WATCHER: UnitTypeJson = { ...TANK, id: 'vf_watcher', mobility: { speed_tiles_s: 1 } };
/** A round that met the tank (entity 0). Which arc it met is the sim's answer (`resolveHit`); this report only sorts the events, so the
 *  tests hand them in, and the tank's own movement is the sim's. */
const hit = (arc: 'front' | 'side' | 'rear', target = 0, penetrated = false): SimEvent => ({ kind: 'impact', tick: 0, shooter: 1, target, weaponId: 'w', arc, effectiveArmor: 0, penetration: 0, pPen: 0, roll: 0, penetrated });
const at = (n: number): number => fx.from(n + 0.5);

/** A tank at (20, 10) facing east, and an enemy where the test puts it. The sim runs 60 ticks first, so what can be seen is identified. */
function field(enemy: { json: UnitTypeJson; x: number; y: number } | null) {
  const sim = new Sim({ seed: 0x3311, width: 48, height: 24, capacity: 8 });
  const tank = sim.spawn(sim.addUnitType(TANK), 0, at(20), at(10), 0);
  if (enemy !== null) sim.spawn(sim.addUnitType(enemy.json), 1, at(enemy.x), at(enemy.y), 0x8000);
  for (let i = 0; i < 60; i++) sim.tick();
  const watch = new FacingWatch(sim);
  /** Ticks on; `each` is what hits land on every one of them. */
  const run = (ticks: number, ...each: SimEvent[]): void => {
    for (let i = 0; i < ticks; i++) watch.after([...sim.tick(), ...each]);
  };
  const go = (x: number, y: number): void => sim.queueCommand({ kind: 'move', ids: [tank], x: at(x), y: at(y) });
  const row = (): FacingRow => watch.rows().find((r) => r.type === 'vf_tank') ?? emptyRow('vf_tank', 0);
  return { sim, tank, run, go, row, after: (events: SimEvent[]): void => watch.after(events) };
}
const EYE = { json: WATCHER, x: 28, y: 10 };

describe('a tank ordered back under an enemy it knows about (GH-3311)', () => {
  it('straight back is one event; straight on is none', () => {
    const back = field(EYE);
    expect(back.sim.contactLevel(0, 1)).toBe(2);
    back.go(10, 10);
    back.run(200);
    expect(back.row()).toMatchObject({ legs: 1, behind: 1, behindSeen: 1, rearShown: 1 });
    const on = field(EYE);
    on.go(24, 10);
    on.run(200);
    expect(on.row()).toMatchObject({ legs: 1, behind: 0, behindSeen: 0, rearShown: 0, over45Ticks: 0, over90Ticks: 0 });
  });

  it('straight back with nobody ahead is a leg that starts behind, and no event: no enemy, or one behind it', () => {
    for (const enemy of [null, { json: WATCHER, x: 12, y: 16 }]) {
      const w = field(enemy);
      w.go(10, 10);
      w.run(200);
      expect(w.row()).toMatchObject({ legs: 1, behind: 1, behindSeen: 0 });
    }
  });

  it('nor is it one with an enemy ahead that a scout sees and the tank is too far from, one its side has not identified, or a bystander', () => {
    const back = (setUp: (sim: Sim) => number, level: number): void => {
      const sim = new Sim({ seed: 0x3311, width: 48, height: 24, capacity: 8 });
      const tank = sim.spawn(sim.addUnitType(TANK), 0, at(20), at(10), 0);
      const other = setUp(sim);
      for (let i = 0; i < 60; i++) sim.tick();
      expect(sim.contactLevel(0, other)).toBe(level);
      const watch = new FacingWatch(sim);
      sim.queueCommand({ kind: 'move', ids: [tank], x: at(10), y: at(10) });
      for (let i = 0; i < 100; i++) watch.after(sim.tick());
      expect(watch.rows().find((r) => r.type === 'vf_tank')).toMatchObject({ legs: 1, behind: 1, behindSeen: 0 });
    };
    // 15 tiles off and the tank sees 12; the scout beside the enemy has it identified.
    back((sim) => {
      const t = sim.addUnitType(WATCHER);
      sim.spawn(t, 0, at(35), at(13), 0);
      return sim.spawn(t, 1, at(35), at(10), 0x8000);
    }, 2);
    // 8 tiles off, and too hard to make out.
    back((sim) => sim.spawn(sim.addUnitType({ ...WATCHER, id: 'vf_hidden', sensors: { optics: 1, sight_tiles: 2, signature: 0.01 } }), 1, at(28), at(10), 0x8000), 0);
    // A civilian in plain view: nobody's enemy.
    back((sim) => sim.spawn(sim.addUnitType(WATCHER), 2, at(28), at(10), 0x8000), 2);
  });

  it('a tank that has broken and runs is under no order: its flight is counted apart, and is no leg and no event', () => {
    const w = field(EYE);
    w.go(10, 10);
    const events = w.sim.tick();
    w.sim.state.routed[w.tank] = 1; // set by hand for the tick its goal is read: what is judged here is how the report reads it
    w.after(events);
    w.sim.state.routed[w.tank] = 0;
    w.run(80, hit('rear'));
    expect(w.row()).toMatchObject({ fled: 1, legs: 0, behind: 0, behindSeen: 0, rearShown: 0, rearHits: 80, rearHitsInTurn: 0, rearHitsAfterTurn: 0 });
    expect(w.row().over90Ticks).toBeGreaterThan(50);
    w.go(20, 1);
    w.run(1);
    expect(w.row()).toMatchObject({ fled: 1, legs: 1 });
  });

  it('nor with a wounded man or a prisoner ahead; with one who can fight beside him it is', () => {
    const back = (out: 'wounded' | 'prisoner', andOneFit: boolean): number => {
      const sim = new Sim({ seed: 0x3311, width: 48, height: 24, capacity: 8 });
      const tank = sim.spawn(sim.addUnitType(TANK), 0, at(20), at(10), 0);
      const t = sim.addUnitType({ ...WATCHER, id: 'vf_man', role: out === 'wounded' ? 'wounded' : 'infantry' });
      const man = sim.spawn(t, 1, at(27), at(10), 0x8000);
      if (andOneFit) sim.spawn(sim.addUnitType(WATCHER), 1, at(27), at(12), 0x8000);
      for (let i = 0; i < 60; i++) sim.tick();
      if (out === 'prisoner') sim.state.prisoner[man] = 1; // set by hand: what is judged here is only who is read as an enemy
      expect(sim.state.alive[man]).toBe(1);
      expect(sim.contactLevel(0, man)).toBe(2);
      expect(sim.outOfFight(man)).toBe(true);
      const watch = new FacingWatch(sim);
      sim.queueCommand({ kind: 'move', ids: [tank], x: at(10), y: at(10) });
      for (let i = 0; i < 100; i++) watch.after(sim.tick());
      return watch.rows().find((r) => r.type === 'vf_tank')?.behindSeen ?? -1;
    };
    expect([back('wounded', false), back('prisoner', false), back('wounded', true), back('prisoner', true)]).toEqual([0, 0, 1, 1]);
  });

  it('the rear is shown only when the hull has come round: not if a new order ends the turn first, and once however many are ahead', () => {
    const w = field(EYE);
    w.go(10, 10);
    w.run(70); // 105 degrees round: the enemy is not in the rear arc until 120, at tick 80
    expect(w.row()).toMatchObject({ behindSeen: 1, rearShown: 0 });
    w.run(20);
    expect(w.row()).toMatchObject({ behindSeen: 1, rearShown: 1 });
    w.run(100);
    expect(w.row()).toMatchObject({ behindSeen: 1, rearShown: 1 });
    const f = field(EYE);
    f.go(10, 10);
    f.run(20);
    f.go(30, 10); // on ahead after all
    f.run(200);
    expect(f.row()).toMatchObject({ behindSeen: 1, rearShown: 0 });
    const d = field(EYE);
    d.go(10, 10);
    d.run(20);
    d.sim.debugKill(1); // nobody left to show it to
    d.run(180);
    expect(d.row()).toMatchObject({ behindSeen: 1, rearShown: 0 });
  });

  it('a tank that holds its place to fight is not moving, though it is still under its order', () => {
    const sim = new Sim({ seed: 0x3311, width: 48, height: 24, capacity: 8 });
    const gun = { id: 'vf_gun', type: 'autocannon', range_tiles: 10, accuracy: 0.5, penetration: 900, damage: 1, rof_per_min: 60 } as const;
    const tank = sim.spawn(sim.addUnitType({ ...TANK, id: 'vf_armed', weapons: [gun] }), 0, at(20), at(10), 0);
    sim.spawn(sim.addUnitType({ ...WATCHER, hull: { hp: 1000000, armor: PLATE } }), 1, at(25), at(10), 0x8000);
    for (let i = 0; i < 60; i++) sim.tick();
    sim.queueCommand({ kind: 'attackMove', ids: [tank], x: at(30), y: at(10) });
    const watch = new FacingWatch(sim);
    for (let i = 0; i < 100; i++) watch.after(sim.tick());
    expect(sim.state.moving[tank]).toBe(1);
    expect(sim.state.posX[tank]).toBeLessThan(at(21));
    expect(watch.rows()[0].movingTicks).toBeLessThan(10);
  });

  it('a goal that creeps half a tile at a time, as a pursuit moves it, is one leg', () => {
    const w = field(null);
    w.go(26, 10);
    w.run(10);
    for (let x = 26.5; x <= 30; x += 0.5) {
      w.go(x, 10);
      w.run(10);
    }
    expect(w.row().legs).toBe(1);
  });

  it('an order to a place less than a tile off is not a leg', () => {
    const w = field(null);
    w.go(30, 10);
    w.run(20); // at 21.0
    w.go(21.5, 10);
    w.run(20);
    expect(w.row().legs).toBe(1);
  });

  it('the hull turns 30 degrees a second, so it slides for 4.5 s past 45 degrees and 3 s past 90', () => {
    const w = field(EYE);
    w.go(10, 10);
    w.run(400);
    // 180 degrees off, 1.5 a tick: 90 ticks to come within 45, 60 to come within 90. One tick of slack for the sim's rounding.
    expect(Math.abs(w.row().over45Ticks - 90)).toBeLessThanOrEqual(1);
    expect(Math.abs(w.row().over90Ticks - 60)).toBeLessThanOrEqual(1);
    // Ten tiles at one a second.
    expect(Math.abs(w.row().movingTicks - 200)).toBeLessThanOrEqual(4);
  });

  it('the same order again, or again to a place beside it while it still turns, is the same event', () => {
    const w = field(EYE);
    w.go(10, 10);
    w.run(20);
    w.go(10, 10);
    w.run(20);
    expect(w.row()).toMatchObject({ legs: 1, behindSeen: 1 });
    w.go(8, 10);
    w.run(100);
    expect(w.row()).toMatchObject({ legs: 2, behindSeen: 1 });
  });

  it('sent on to another place part-way through the turn: still the one turn, and its hits are still the turn\'s', () => {
    const w = field(EYE);
    w.go(10, 10);
    w.run(60); // 90 degrees round, so the new goal is 90 off the nose and no longer behind
    w.go(6, 10);
    w.run(20, hit('rear'));
    expect(w.row()).toMatchObject({ legs: 2, behind: 1, behindSeen: 1, rearHits: 20, rearHitsInTurn: 20, rearHitsAfterTurn: 0 });
    // Sent on ahead instead, it has no turn left to finish: what hits it then is neither figure's.
    const f = field(EYE);
    f.go(10, 10);
    f.run(60);
    f.go(18, 1); // the way its hull points by now
    f.run(20, hit('rear'));
    expect(f.row()).toMatchObject({ legs: 2, behindSeen: 1, rearHits: 20, rearHitsInTurn: 0, rearHitsAfterTurn: 0 });
  });

  it('a second fall-back after it has stood is a second event', () => {
    const w = field(EYE);
    w.go(10, 10);
    w.run(400);
    w.go(20, 10); // toward the enemy again: behind the hull now, and so is the enemy
    w.run(400);
    expect(w.row()).toMatchObject({ legs: 2, behind: 2, behindSeen: 1 });
    w.go(10, 10);
    w.run(20);
    expect(w.row()).toMatchObject({ legs: 3, behind: 3, behindSeen: 2 });
  });
});

describe('the hits it takes', () => {
  it('sorts rear hits into the turn and the rest of the leg; front and side hits are only hits', () => {
    const w = field(EYE);
    w.go(10, 10);
    w.run(80, hit('rear'), hit('side'), hit('front'));
    expect(w.row()).toMatchObject({ hits: 240, rearHits: 80, rearHitsInTurn: 80, rearHitsAfterTurn: 0 });
    w.run(20); // the hull comes within 45 degrees at tick 90
    w.run(40, hit('rear'));
    expect(w.row()).toMatchObject({ hits: 280, rearHits: 120, rearHitsInTurn: 80, rearHitsAfterTurn: 40 });
    w.run(100); // it has arrived, and stands
    w.run(10, hit('rear'));
    expect(w.row()).toMatchObject({ rearHits: 130, rearHitsInTurn: 80, rearHitsAfterTurn: 40 });
  });

  it('a tank that was sent forward, or back with nobody ahead, has rear hits and none of them the order\'s doing', () => {
    for (const [enemy, x] of [[EYE, 24], [null, 10]] as const) {
      const w = field(enemy);
      w.go(x, 10);
      w.run(40, hit('rear'));
      expect(w.row()).toMatchObject({ hits: 40, rearHits: 40, rearHitsInTurn: 0, rearHitsAfterTurn: 0 });
    }
  });

  it('counts the hits that went through beside each figure, and the one that ends the vehicle, with the leg it was on', () => {
    const w = field(EYE);
    w.go(10, 10);
    w.run(40, hit('rear', 0, true), hit('rear'), hit('side', 0, true));
    expect(w.row()).toMatchObject({ hits: 120, hitsThrough: 80, rearHits: 80, rearHitsThrough: 40, rearHitsInTurn: 80, rearHitsInTurnThrough: 40 });
    w.sim.debugKill(w.tank);
    w.run(1, hit('rear', 0, true));
    expect(w.row()).toMatchObject({ hits: 121, hitsThrough: 81, rearHitsThrough: 41, rearHitsInTurn: 81, rearHitsInTurnThrough: 41 });
    w.run(3, hit('rear', 0, true)); // a wreck is not counted
    expect(w.row().hits).toBe(121);
    const r = field(EYE);
    r.go(10, 10);
    r.run(100);
    r.run(10, hit('rear', 0, true), hit('rear'));
    expect(r.row()).toMatchObject({ rearHitsAfterTurn: 20, rearHitsAfterTurnThrough: 10, rearHitsInTurn: 0 });
  });

  it('a hit while it stands under its order, part-way through the turn, is a rear hit and no turn\'s', () => {
    const w = field(EYE);
    w.go(10, 10);
    w.run(30);
    const { posX, posY } = w.sim.state;
    const [x, y] = [posX[w.tank], posY[w.tank]];
    // Held where it is by hand, its order still on: what an attack-move that halts to fire looks like to the report.
    for (let i = 0; i < 10; i++) {
      const events = w.sim.tick();
      posX[w.tank] = x;
      posY[w.tank] = y;
      w.after([...events, hit('rear')]);
    }
    expect(w.sim.state.moving[w.tank]).toBe(1);
    expect(w.row()).toMatchObject({ rearHits: 10, rearHitsInTurn: 0, rearHitsAfterTurn: 0 });
    w.run(5, hit('rear'));
    expect(w.row()).toMatchObject({ rearHits: 15, rearHitsInTurn: 5 });
  });

  it('a hit on something that is not a vehicle is not counted', () => {
    const w = field(EYE);
    w.run(5, hit('rear', 99));
    expect(w.row().hits).toBe(0);
  });
});

describe('who is counted, and the sums', () => {
  it('a team on foot and an aircraft are not vehicles', () => {
    const sim = new Sim({ seed: 1, width: 48, height: 24, capacity: 8 });
    const foot = sim.spawn(sim.addUnitType({ ...TANK, id: 'vf_foot', role: 'infantry' }), 0, at(20), at(10), 0);
    const air = sim.spawn(sim.addUnitType({ ...TANK, id: 'vf_air', role: 'helicopter', mobility: { speed_tiles_s: 1, domain: 'air' } }), 0, at(20), at(14), 0);
    const watch = new FacingWatch(sim);
    sim.queueCommand({ kind: 'move', ids: [foot, air], x: at(8), y: at(12) });
    for (let i = 0; i < 100; i++) watch.after(sim.tick());
    expect(sim.state.posX[foot]).toBeLessThan(at(20));
    expect(watch.rows()).toEqual([]);
  });

  it('a soft vehicle\'s hits read "not measured", since the sim raises no event for them; a side of soft ones alone has no total either', () => {
    const sim = new Sim({ seed: 1, width: 48, height: 24, capacity: 8 });
    const jeep = sim.spawn(sim.addUnitType({ ...TANK, id: 'vf_jeep', hull: { hp: 300, armor: { front: 14, side: 10, rear: 10 } } }), 0, at(20), at(10), 0);
    const watch = new FacingWatch(sim);
    sim.queueCommand({ kind: 'move', ids: [jeep], x: at(24), y: at(10) });
    for (let i = 0; i < 40; i++) watch.after(sim.tick());
    expect(watch.rows()[0].soft).toBe(true);
    const lines = facingTable(sumRows(watch.rows())).split('\n').slice(2);
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l.split(' | ').slice(-4).join(' | ')).toBe('not measured | not measured | not measured | not measured |');
    const mixed = facingTable(sumRows([...watch.rows(), { ...emptyRow('tank', 0), legs: 1, hits: 3 }])).split('\n');
    expect(mixed[mixed.length - 1]).toMatch(/\| 0 \(0\) \| 0 \(0\) \| 0 \(0\) \| 3 \(0\) \|$/);
  });

  it('bearings: the short way round, whatever the sign', () => {
    expect([between(10, 350), between(-170, 170), between(0, 180), between(270, -90)]).toEqual([20, 20, 180, 0]);
  });

  it('rows of one type and side add up; the table gives shares of the time moving, a total a side, and leaves out a type that did nothing', () => {
    const a: FacingRow = { ...emptyRow('x', 0), movingTicks: 1200, over45Ticks: 120, over90Ticks: 60, legs: 3, behind: 2, behindSeen: 1, rearShown: 1, hits: 5, rearHits: 4, rearHitsInTurn: 2, rearHitsAfterTurn: 1, hitsThrough: 4, rearHitsThrough: 3, rearHitsInTurnThrough: 1, rearHitsAfterTurnThrough: 1 };
    const rows = sumRows([a, a, { ...a, side: 1 }, emptyRow('idle', 0)]);
    expect(rows).toHaveLength(3);
    const table = facingTable(rows).split('\n').slice(2);
    expect(table).toEqual([
      '| x | 2.0 | 10.0% | 5.0% | 6 | 4 | 2 | 2 | 4 (2) | 2 (2) | 8 (6) | 10 (8) |',
      "| **All of the player's** | 2.0 | 10.0% | 5.0% | 6 | 4 | 2 | 2 | 4 (2) | 2 (2) | 8 (6) | 10 (8) |",
      '| x | 1.0 | 10.0% | 5.0% | 3 | 2 | 1 | 1 | 2 (1) | 1 (1) | 4 (3) | 5 (4) |',
      "| **All of the enemy's** | 1.0 | 10.0% | 5.0% | 3 | 2 | 1 | 1 | 2 (1) | 1 (1) | 4 (3) | 5 (4) |",
    ]);
  });
});
