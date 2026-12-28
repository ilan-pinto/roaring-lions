// GH-3290: a team on an ordered repair sets no charge on its own initiative.
//
// What dev did (seen with the first five specs below, before the fix): a repairer that is also a demolisher (the shipped `demo_squad` and
// `dozer_d9`), in place on its hull and so standing still, was a demolisher holding station to `stepDemolition`. Any building whose
// nearest tile centre was within 2 tiles of it, and that the automatic rule does not spare (a protected site, a fence, the side's own
// camp or works, a house with friends inside), came down: 100 ticks after the team stopped for a charge team, 40 for a blade. A neutral
// house and an enemy's alike. The repair did NOT stop: the hull's gear step still ended at tick 599 and the job at 600. Not on the walk
// (a moving team sets no charge), and not from 2.19 tiles.
//
// Every expected number is a literal with its arithmetic beside it. The world is `repair.test.ts`'s bay: a Lavi at (20.5, 15.5) facing
// east, slowed (so the job is one 30 s gear step, 600 ticks), and a repairer on its north flank point, (20.28, 16.32).
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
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
const SHACK: StructureTypeJson = { id: 'rd_shack', hp_per_tile: 100 };

/** North of the sapper's flank point: tile centre (20.5, 17.5), sqrt(0.22^2 + 1.18^2) = 1.20 tiles off. Inside the 2-tile reach. */
const NEAR: readonly [number, number] = [20, 17];
/** One tile further: centre (20.5, 18.5), sqrt(0.22^2 + 2.18^2) = 2.19 tiles off. Outside it. */
const FAR: readonly [number, number] = [20, 18];

interface Opts { unit?: UnitTypeJson; at?: readonly [number, number]; tile?: readonly [number, number]; owner?: number }

function bay(opts: Opts = {}) {
  const sim = new Sim({ seed: 10, width: W, height: 32, capacity: 32 });
  const lavi = sim.addUnitType(LAVI);
  const type = sim.addUnitType(opts.unit ?? SAPPER);
  const shackType = sim.addStructureType(SHACK);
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

  it('when the job ends the team has no order, and the automatic rule is its own again: the house falls 100 ticks on', () => {
    const w = bay();
    const seen = play(w.sim, 750, { 0: repair(w, [w.team]) });
    // `done` at tick 600 is the tick the job ends, and the first tick of charges: the 100th is tick 699.
    expect(seen).toEqual({ fell: [`${w.shack} by ${w.team}@699`], hits: 0, repaired: ['gear@599', 'done@600'] });
  });

  it('a halt takes the team off its job, and the same rule applies from that tick: halted at 150, the house falls at 249', () => {
    const w = bay();
    const seen = play(w.sim, 400, { 0: repair(w, [w.team]), 150: () => w.sim.queueCommand({ kind: 'halt', ids: [w.team] }) });
    expect(seen).toEqual({ fell: [`${w.shack} by ${w.team}@249`], hits: 0, repaired: [] });
    expect(w.sim.repairTargetOf(w.team)).toBe(-1);
  });

  it('a refused repair (a sound hull) changes nothing: the team has no job, and the house falls at tick 99', () => {
    const w = bay();
    w.sim.state.mobilityDamaged[w.hull] = 0; // sound and at full hp: `repairGate` refuses
    const seen = play(w.sim, 150, { 0: repair(w, [w.team]) });
    expect(w.sim.repairTargetOf(w.team)).toBe(-1);
    expect(seen.fell).toEqual([`${w.shack} by ${w.team}@99`]);
  });
});
