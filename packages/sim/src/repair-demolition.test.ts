// GH-3290: a team on an ordered repair sets no charge on its own initiative, and none after the job until an order sends it somewhere
// or designates a building: a repair order holds a demolisher exactly as a breach's end does (the manager's ruling, 28 Dec 2026).
//
// What dev did (seen with the first five specs below, before the fix): a repairer that is also a demolisher (the shipped `demo_squad` and
// `dozer_d9`), in place on its hull and so standing still, was a demolisher holding station to `stepDemolition`. Any building whose
// nearest tile centre was within 2 tiles of it, and that the automatic rule does not spare (a protected site, a fence, the side's own
// camp or works, a house with friends inside), came down: 100 ticks after the team stopped for a charge team, 40 for a blade. A neutral
// house and an enemy's alike. The repair did NOT stop: the hull's gear step still ended at tick 599 and the job at 600. Not on the walk
// (a moving team sets no charge), and not from 2.19 tiles.
// With the job-only fix that came first, the house then fell 100 ticks after the job's `done` (tick 699), or 100 ticks after a halt.
//
// Every expected number is a literal with its arithmetic beside it. The world is `repair.test.ts`'s bay: a Lavi at (20.5, 15.5) facing
// east, slowed (so the job is one 30 s gear step, 600 ticks), and a repairer on its north flank point, (20.28, 16.32).
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { encodeSim, internals, restoreSim } from './snapshot';
import type { StructureTypeJson } from './structures';

const W = 48;
const SENSORS = { optics: 1, sight_tiles: 2, signature: 1 };
const BLOCK = { component_s: 30, hp_per_s: 0.01, hp_cap: 0.85 };
const LAVI: UnitTypeJson = {
  id: 'rd_lavi', role: 'mbt', hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 1.03, half_width_tiles: 0.57, centre_along_tiles: -0.22 } },
  sensors: SENSORS,
};
/** The engineer squad's two jobs on one foot team: charges at the default 5 s (100 ticks), and the shipped repair block. */
const SAPPER: UnitTypeJson = {
  id: 'rd_sapper', role: 'engineer', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 }, sensors: SENSORS, abilities: ['demolish', 'repair'], repair: BLOCK,
};
/** The D9's two jobs: a blade at 2 s (40 ticks) that bites the building every tick it works, and the same repair block. */
const BLADE: UnitTypeJson = {
  ...SAPPER, id: 'rd_blade', hull: { hp: 2000, armor: { front: 100, side: 100, rear: 100 } },
  mobility: { speed_tiles_s: 1, wheeled: true, footprint: { half_length_tiles: 1.14, half_width_tiles: 0.73 } },
  demolition_time_s: 2, demolition_method: 'blade',
};
/** The engineer squad as shipped: it can breach too. */
const BREACHER: UnitTypeJson = { ...SAPPER, id: 'rd_breacher', abilities: ['demolish', 'breach', 'repair'] };
const SHACK: StructureTypeJson = { id: 'rd_shack', hp_per_tile: 100 };

/** A house men can hold: what a breach is for. */
const HOUSE: StructureTypeJson = { id: 'rd_house', hp_per_tile: 100, garrison_slots: 4 };
const CELL: UnitTypeJson = { ...SAPPER, id: 'rd_cell', role: 'infantry', abilities: ['garrison'], repair: undefined };

/** North of the sapper's flank point: tile centre (20.5, 17.5), sqrt(0.22^2 + 1.18^2) = 1.20 tiles off. Inside the 2-tile reach. */
const NEAR: readonly [number, number] = [20, 17];
/** One tile further: centre (20.5, 18.5), sqrt(0.22^2 + 2.18^2) = 2.19 tiles off. Outside it. */
const FAR: readonly [number, number] = [20, 18];

interface Opts { unit?: UnitTypeJson; at?: readonly [number, number]; tile?: readonly [number, number]; owner?: number; breach?: boolean; house?: boolean }

function bay(opts: Opts = {}) {
  const sim = new Sim({ seed: 10, width: W, height: 32, capacity: 32, ...(opts.breach ? { breach: true } : {}) });
  const lavi = sim.addUnitType(LAVI);
  const type = sim.addUnitType(opts.unit ?? SAPPER);
  const shackType = sim.addStructureType(opts.house ? HOUSE : SHACK);
  const tile = opts.tile ?? NEAR;
  const shack = sim.addStructure(shackType, [tile[1] * W + tile[0]], opts.owner === undefined ? undefined : { owner: opts.owner });
  const hull = sim.spawn(lavi, 0, fx.from(20.5), fx.from(15.5), 0);
  const at = opts.at ?? [20.28, 16.32];
  const team = sim.spawn(type, 0, fx.from(at[0]), fx.from(at[1]), 0);
  sim.state.mobilityDamaged[hull] = 1;
  return { sim, hull, team, type, shack, shackType, tile };
}

interface Seen { fell: string[]; hits: number; repaired: string[] }

/** Tick `n` times; `orders[t]` is queued before tick t. What came out, as `kind@tick` strings a reader can check by eye. */
function play(sim: Sim, n: number, orders: Record<number, () => void> = {}): Seen {
  const ev: SimEvent[] = [];
  for (let t = 0; t < n; t++) {
    orders[t]?.();
    ev.push(...sim.tick());
  }
  const fell: string[] = [];
  const repaired: string[] = [];
  let hits = 0;
  for (const e of ev) {
    if (e.kind === 'structureDestroyed') fell.push(`${e.structure} by ${e.by}@${e.tick}`);
    if (e.kind === 'structureHit') hits++;
    if (e.kind === 'repaired') repaired.push(`${e.step}@${e.tick}`);
  }
  return { fell, hits, repaired };
}

const repair = (w: { sim: Sim; hull: number }, ids: number[]) => () => w.sim.queueCommand({ kind: 'repair', ids, target: w.hull });

describe('GH-3290: on an ordered repair, a team sets no charge of its own', () => {
  it('a charge team in place on its hull, 1.20 tiles from a house: the house stands, and the repair runs to its end', () => {
    const w = bay();
    // 650 ticks: the whole job and 50 ticks past it. (Past the job the team has no order; that case is pinned below.)
    const seen = play(w.sim, 650, { 0: repair(w, [w.team]) });
    // The job is what it was: one gear step, 600 ticks from the order at tick 0, then the `done` on the next.
    expect(seen).toEqual({ fell: [], hits: 0, repaired: ['gear@599', 'done@600'] });
    expect(w.sim.structureAt(NEAR[0], NEAR[1])).toBe(w.shack);
  });

  it('no charge is counted at all while the job runs: progress 0 at ticks 1, 50, 99 and 599', () => {
    const w = bay();
    w.sim.queueCommand({ kind: 'repair', ids: [w.team], target: w.hull });
    const read: number[] = [];
    for (let t = 1; t <= 599; t++) {
      w.sim.tick();
      if (t === 1 || t === 50 || t === 99 || t === 599) read.push(w.sim.demolitionProgress(w.team));
    }
    expect(read).toEqual([0, 0, 0, 0]);
    expect(w.sim.repairTargetOf(w.team)).toBe(w.hull);
  });

  it('an enemy-owned building is spared the same way', () => {
    const w = bay({ owner: 1 });
    expect(play(w.sim, 650, { 0: repair(w, [w.team]) })).toEqual({ fell: [], hits: 0, repaired: ['gear@599', 'done@600'] });
  });

  it('a blade takes no bite: not one `structureHit` in the 600 ticks of the job', () => {
    // The D9 nose to tail with the hull, centres 2.4 apart (a gap of 0.45, `repair.test.ts`); the house at tile (24, 16), centre
    // (24.5, 16.5), sqrt(1.6^2 + 1^2) = 1.89 tiles from the D9.
    const w = bay({ unit: BLADE, at: [22.9, 15.5], tile: [24, 16] });
    expect(play(w.sim, 600, { 0: repair(w, [w.team]) })).toEqual({ fell: [], hits: 0, repaired: ['gear@599'] });
    expect(w.sim.structureAt(24, 16)).toBe(w.shack);
  });

  it('a stand-by is on the job too: two teams ordered on, a house beside each, and both houses stand', () => {
    const w = bay();
    const south = w.sim.spawn(w.type, 0, fx.from(20.28), fx.from(14.68)); // the south flank point, 15.5 - 0.82
    const shack2 = w.sim.addStructure(w.shackType, [13 * W + 20]); // centre (20.5, 13.5): 1.20 tiles from it
    const seen = play(w.sim, 650, { 0: repair(w, [w.team, south]) });
    expect(seen).toEqual({ fell: [], hits: 0, repaired: ['gear@599', 'done@600'] });
    expect(w.sim.structureAt(20, 13)).toBe(shack2);
  });

  it('charges already counting when the order comes are dropped: 0.5 at the order, 0 on the next tick, and the house stands', () => {
    const w = bay();
    const read: number[] = [];
    const seen = play(w.sim, 300, {
      50: () => {
        read.push(w.sim.demolitionProgress(w.team)); // 50 of 100 ticks, on its own initiative
        repair(w, [w.team])();
      },
      51: () => read.push(w.sim.demolitionProgress(w.team)),
    });
    expect(read).toEqual([0.5, 0]);
    expect(seen.fell).toEqual([]);
  });
});

describe('GH-3290: what did not change', () => {
  it('a team with no order still levels the house beside it: 100 ticks of charges, 40 of a blade', () => {
    const a = bay();
    expect(play(a.sim, 150).fell).toEqual([`${a.shack} by ${a.team}@99`]);
    const b = bay({ unit: BLADE, at: [22.9, 15.5], tile: [24, 16] });
    const seen = play(b.sim, 150);
    expect(seen.fell).toEqual([`${b.shack} by ${b.team}@39`]);
    expect(seen.hits).toBe(39); // a bite on each of the 39 ticks before the one that brings it down
  });

  it('the reach is 2 tiles to a tile centre: at 2.19 nothing falls, order or no order', () => {
    const a = bay({ tile: FAR });
    expect(play(a.sim, 300).fell).toEqual([]);
    // With the order: nothing during the job, and nothing in the 150 ticks after it either (the team holds out of reach).
    const b = bay({ tile: FAR });
    expect(play(b.sim, 750, { 0: repair(b, [b.team]) })).toEqual({ fell: [], hits: 0, repaired: ['gear@599', 'done@600'] });
  });

  it('an ordered demolition still works, and ends the repair', () => {
    const w = bay();
    const seen = play(w.sim, 400, {
      0: repair(w, [w.team]),
      10: () => w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.shack }),
    });
    // The order at tick 10 turns the team toward the house (one tick displaced, no charge), then 100 ticks of charges: 10 + 100.
    expect(seen).toEqual({ fell: [`${w.shack} by ${w.team}@110`], hits: 0, repaired: [] });
    expect(w.sim.repairTargetOf(w.team)).toBe(-1);
    expect(w.sim.state.mobilityDamaged[w.hull]).toBe(1); // nobody finished the gear
  });

  it('a refused repair (a sound hull) changes nothing: the team has no job, and the house falls at tick 99', () => {
    const w = bay();
    w.sim.state.mobilityDamaged[w.hull] = 0; // sound and at full hp: `repairGate` refuses
    const seen = play(w.sim, 150, { 0: repair(w, [w.team]) });
    expect(w.sim.repairTargetOf(w.team)).toBe(-1);
    expect(seen.fell).toEqual([`${w.shack} by ${w.team}@99`]);
  });
});

describe('GH-3290: after the repair the team is held, as after a breach', () => {
  it('the job ends and the house still stands 400 ticks later: no charge is counted once the job is done', () => {
    const w = bay();
    const seen = play(w.sim, 1000, { 0: repair(w, [w.team]) });
    // Before the hold the house fell at tick 699: `done` at 600 was the first of 100 ticks of charges.
    expect(seen).toEqual({ fell: [], hits: 0, repaired: ['gear@599', 'done@600'] });
    expect(w.sim.demolitionProgress(w.team)).toBe(0);
    expect(w.sim.repairTargetOf(w.team)).toBe(-1);
  });

  it('a blade is held the same way: no bite in the 400 ticks after its job', () => {
    const w = bay({ unit: BLADE, at: [22.9, 15.5], tile: [24, 16] });
    expect(play(w.sim, 1000, { 0: repair(w, [w.team]) })).toEqual({ fell: [], hits: 0, repaired: ['gear@599', 'done@600'] });
  });

  it('a halt, a held stance and a fire order keep the hold (before: halted at 150, the house fell at 249)', () => {
    // An armed squad that sees 8 tiles, for the fire order, and a target for it: an unarmed enemy cell 1.6 tiles east.
    const ARMED: UnitTypeJson = {
      ...SAPPER, id: 'rd_armed', sensors: { optics: 1, sight_tiles: 8, signature: 1 },
      weapons: [{ id: 'rd_rifle', type: 'small_arms', range_tiles: 5, accuracy: 0.9, damage: 12, suppression: 4, rof_per_min: 120, penetration: 5 }],
    };
    for (const order of ['halt', 'stance', 'attack'] as const) {
      const w = bay({ unit: ARMED });
      const foe = w.sim.spawn(w.sim.addUnitType({ ...CELL, hull: { hp: 20000, armor: { front: 10, side: 10, rear: 10 } } }), 1, fx.from(21.9), fx.from(16.32));
      let accepted = false;
      const seen = play(w.sim, 500, {
        0: repair(w, [w.team]),
        150: () => {
          if (order === 'halt') w.sim.queueCommand({ kind: 'halt', ids: [w.team] });
          if (order === 'stance') w.sim.queueCommand({ kind: 'setStance', ids: [w.team], stance: 'hold' });
          if (order === 'attack') {
            accepted = w.sim.canFocus(w.team, foe);
            w.sim.queueCommand({ kind: 'attack', ids: [w.team], target: foe });
          }
        },
      });
      expect(seen.fell, order).toEqual([]);
      // Each order did take the team off its job: the hold is what spares the house, not the job.
      expect(w.sim.repairTargetOf(w.team), order).toBe(-1);
      expect(seen.repaired, order).toEqual([]);
      if (order === 'attack') expect(accepted).toBe(true);
    }
  });

  it('an ordered demolition works at once after the job: ordered at tick 650, the house is down at 750', () => {
    const w = bay();
    const seen = play(w.sim, 800, {
      0: repair(w, [w.team]),
      650: () => w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.shack }),
    });
    // As during the job: one tick turning toward the house, then 100 ticks of charges. 650 + 100.
    expect(seen.fell).toEqual([`${w.shack} by ${w.team}@750`]);
  });

  it('an order that sends the team somewhere releases it: moved beside a second house, it levels that one and not the first', () => {
    const w = bay();
    const second = w.sim.addStructure(w.shackType, [17 * W + 26]); // centre (26.5, 17.5)
    const seen = play(w.sim, 1000, {
      0: repair(w, [w.team]),
      650: () => w.sim.queueCommand({ kind: 'move', ids: [w.team], x: fx.from(26.28), y: fx.from(16.32) }),
    });
    // 6 tiles at 0.05 a tick is 120 ticks of walk, then 100 of charges: not before 650 + 120 + 99 = 869.
    expect(seen.fell.length).toBe(1);
    const [, who, tick] = /^(\d+ by \d+)@(\d+)$/.exec(seen.fell[0]) ?? [];
    expect(who).toBe(`${second} by ${w.team}`);
    expect(Number(tick)).toBeGreaterThanOrEqual(869);
    expect(Number(tick)).toBeLessThanOrEqual(899); // and no later than 30 ticks of slack for the stop
    expect(w.sim.structureAt(NEAR[0], NEAR[1])).toBe(w.shack);
  });

  it('a shift-appended move sends it somewhere too: queued on the walk to the hull, it releases the hold when the leg is taken', () => {
    // The team starts 5 tiles south of its flank point and is ordered to repair; at tick 20, still walking, the player shift-clicks
    // a point beside a second house. The job is dropped (any order drops it), the team walks its leg and then the appended one.
    const w = bay({ at: [20.28, 21.32] });
    const second = w.sim.addStructure(w.shackType, [22 * W + 26]); // centre (26.5, 22.5)
    const seen = play(w.sim, 600, {
      0: repair(w, [w.team]),
      20: () => {
        expect(w.sim.state.moving[w.team]).toBe(1);
        w.sim.queueCommand({ kind: 'move', ids: [w.team], x: fx.from(26.28), y: fx.from(21.32), append: true });
      },
    });
    expect(seen.repaired).toEqual([]);
    expect(w.sim.repairTargetOf(w.team)).toBe(-1);
    // It levels the house it was sent beside, and only that one. Not before 20 + 100 ticks of charges; the walk is measured, not derived.
    expect(seen.fell.length).toBe(1);
    const [, who, tick] = /^(\d+ by \d+)@(\d+)$/.exec(seen.fell[0]) ?? [];
    expect(who).toBe(`${second} by ${w.team}`);
    expect(Number(tick)).toBeGreaterThan(120);
    expect(w.sim.structureAt(NEAR[0], NEAR[1])).toBe(w.shack);
  });

  it('a shift-appended move that is never walked releases nothing: halted beside a house before the leg is taken, the team lets it stand', () => {
    // The same walk, with the first house beside the point where the halt stops it. The hold is the breach's mode, 2: it stands on the
    // click, and the halt drops the queue.
    const w = bay({ at: [20.28, 21.32], tile: [21, 20] });
    const mode = (): number => (internals(w.sim).demoMode as Int32Array)[w.team];
    const seen = play(w.sim, 400, {
      0: repair(w, [w.team]),
      20: () => w.sim.queueCommand({ kind: 'move', ids: [w.team], x: fx.from(26.28), y: fx.from(21.32), append: true }),
      21: () => {
        expect.soft(mode()).toBe(2);
        expect(w.sim.state.moving[w.team]).toBe(1);
        w.sim.queueCommand({ kind: 'halt', ids: [w.team] });
      },
    });
    expect.soft(mode()).toBe(2);
    expect(seen.fell).toEqual([]);
  });

  it('a team that cannot demolish is not touched: its repair runs, and the world keeps no demolition mode', () => {
    const w = bay({ unit: { ...SAPPER, id: 'rd_fitter', abilities: ['repair'] } });
    const seen = play(w.sim, 700, { 0: repair(w, [w.team]) });
    expect(seen).toEqual({ fell: [], hits: 0, repaired: ['gear@599', 'done@600'] });
    expect((w.sim as unknown as { breachLive: boolean }).breachLive).toBe(false);
  });

  it('the hold is saved: a snapshot taken after the job restores into a fresh world, with the same hash, and the house stands on', () => {
    const w = bay();
    play(w.sim, 650, { 0: repair(w, [w.team]) });
    const twin = bay();
    restoreSim(twin.sim, encodeSim(w.sim, {})); // a world built WITHOUT the breach option: the hold is not a breach
    expect(twin.sim.hash()).toBe(w.sim.hash());
    expect(play(twin.sim, 300).fell).toEqual([]);
    expect(twin.sim.hash()).toBe((play(w.sim, 300), w.sim.hash()));
  });
});

describe('GH-3290: a repair order keeps a breach\'s hold', () => {
  /** A breach ordered on an empty house (one with seats: a breach is refused on any other) ends at the wall with no charge, and the
   *  squad is held (GH-3031). */
  const breachAt = (w: ReturnType<typeof bay>) => () => w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.shack, mode: 'breach' });

  it('the control: a squad whose breach ended is held, with no repair in the story', () => {
    const w = bay({ unit: BREACHER, breach: true, house: true });
    expect(play(w.sim, 400, { 0: breachAt(w) }).fell).toEqual([]);
    // And without the breach order the same squad levels the house at tick 99.
    const plain = bay({ unit: BREACHER, breach: true, house: true });
    expect(play(plain.sim, 400).fell).toEqual([`${plain.shack} by ${plain.team}@99`]);
  });

  it('held after a breach, then ordered to repair: the house stands through the job and 400 ticks past it', () => {
    const w = bay({ unit: BREACHER, breach: true, house: true });
    const seen = play(w.sim, 1020, { 0: breachAt(w), 20: repair(w, [w.team]) });
    expect(seen).toEqual({ fell: [], hits: 0, repaired: ['gear@619', 'done@620'] });
  });

  it('a repair order on a squad in the middle of a breach ends the breach with no charge, and holds it', () => {
    // An enemy cell inside makes the breach a real one: 5 s (100 ticks) at the wall, from the order at tick 40.
    const story = (withRepair: boolean): string[] => {
      const w = bay({ unit: BREACHER, breach: true, house: true });
      const cell = w.sim.spawn(w.sim.addUnitType(CELL), 1, fx.from(20.5), fx.from(18.6));
      const ev: string[] = [];
      for (let t = 0; t < 1100; t++) {
        if (t === 0) w.sim.queueCommand({ kind: 'garrison', ids: [cell], structure: w.shack });
        if (t === 40) {
          expect(w.sim.state.garrisonedIn[cell]).toBe(w.shack);
          breachAt(w)();
        }
        if (withRepair && t === 50) repair(w, [w.team])();
        for (const e of w.sim.tick()) if (e.kind === 'structureBreached' || e.kind === 'structureDestroyed') ev.push(`${e.kind}@${e.tick}`);
      }
      return ev;
    };
    // The control: one tick turning toward the house, then 100 at the wall (40 + 100), and the house stands after it.
    expect(story(false)).toEqual(['structureBreached@140']);
    expect(story(true)).toEqual([]);
  });

  it('the breach is over on the tick the repair order lands, for a breacher that cannot demolish too: mode 0 on the walk, not when it next stands', () => {
    // A team that breaches and repairs but does not demolish, 6.7 tiles south of the house: still walking to its breach at tick 5.
    const w = bay({ unit: { ...SAPPER, id: 'rd_breach_fitter', abilities: ['breach', 'repair'] }, at: [20.28, 24.0], breach: true, house: true });
    const mode = (): number => (w.sim as unknown as { demoMode: Uint8Array }).demoMode[w.team];
    const read: number[] = [];
    play(w.sim, 12, { 0: breachAt(w), 4: () => read.push(mode()), 5: repair(w, [w.team]), 6: () => read.push(mode()), 11: () => read.push(mode()) });
    // On its breach at tick 4; off it from the order's own tick, with nothing held (it has no automatic demolition to be held off).
    expect(read).toEqual([1, 0, 0]);
    expect(w.sim.repairTargetOf(w.team)).toBe(w.hull);
    expect(w.sim.state.moving[w.team]).toBe(1); // still on the walk: stepDemolition has had no standing tick to end it on
  });

  it('an appended move leaves a breach under way standing, as it always has: the charge still fires and the house stands', () => {
    // Releasing a HOLD on an appended move must not touch a breach in progress: with its mode cleared and its designation
    // left, the squad would level the house as a plain demolition.
    const w = bay({ unit: BREACHER, at: [20.28, 22.32], breach: true, house: true });
    const cell = w.sim.spawn(w.sim.addUnitType(CELL), 1, fx.from(20.5), fx.from(18.6));
    const kinds: string[] = [];
    for (let t = 0; t < 600; t++) {
      if (t === 0) w.sim.queueCommand({ kind: 'garrison', ids: [cell], structure: w.shack });
      if (t === 40) breachAt(w)();
      if (t === 60) {
        expect(w.sim.state.moving[w.team]).toBe(1);
        w.sim.queueCommand({ kind: 'move', ids: [w.team], x: fx.from(26.28), y: fx.from(22.32), append: true });
      }
      for (const e of w.sim.tick()) if (e.kind === 'structureBreached' || e.kind === 'structureDestroyed') kinds.push(e.kind);
    }
    expect(kinds).toEqual(['structureBreached']);
    expect(w.sim.structureAt(NEAR[0], NEAR[1])).toBe(w.shack);
  });
});
