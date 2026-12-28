// GH-3306: a move added with Shift behind a job order (tunnel charge, demolish, breach, a placed charge) is walked once the job is
// over, as GH-3289 does for a defuse. One table, one set of rules: every job takes every case. All four teams are shipped units.
import { describe, expect, it } from 'vitest';
import demoSquadJson from '../../../data/units/kdf/demo_squad.json';
import demoTzavJson from '../../../data/units/kdf/demo_tzav.json';
import dozerJson from '../../../data/units/kdf/dozer_d9.json';
import namerJson from '../../../data/units/kdf/ifv_namer.json';
import yahalomJson from '../../../data/units/kdf/yahalom_squad.json';
import structuresJson from '../../../data/structures.json';
import { fx } from './fixed';
import { Sim, type Command, type SimEvent, type UnitTypeJson } from './sim';
import { internals } from './snapshot';
import type { StructureTypeJson } from './structures';

const at = (n: number): number => fx.from(n);
/** The state the sim has no public read for. */
const col = (sim: Sim, name: 'stAlive' | 'tnAlive' | 'garrisonedIn' | 'carriedBy' | 'boardGoal' | 'routed' | 'stHp' | 'stance', i: number): number => (internals(sim)[name] as Int32Array)[i];
const unitType = (json: unknown): UnitTypeJson => json as UnitTypeJson;
const structureType = (id: keyof typeof structuresJson.types): StructureTypeJson => structuresJson.types[id] as unknown as StructureTypeJson;

const W = 32;
const H = 16;
/** The two Shift points, south of every job site. */
const A: [number, number] = [12.5, 11.5];
const B: [number, number] = [18.5, 11.5];

interface Job {
  sim: Sim;
  unit: number;
  order: Command;
  /** Is the team at work on its job (the clock has started)? */
  working: () => boolean;
  /** The event that says the job was done. */
  done: SimEvent['kind'];
  /** Takes the target away, by nobody: the building is brought down, the route is closed. */
  targetGone: () => void;
  targetAlive: () => boolean;
}

function building(json: unknown, type: StructureTypeJson, from: [number, number], breach: boolean, done: SimEvent['kind']): Job {
  const sim = new Sim({ seed: 0x3306, width: W, height: H, capacity: 16, ...(breach ? { breach: true } : {}) });
  const team = sim.addUnitType(unitType(json));
  const structure = sim.addStructure(sim.addStructureType(type), [6 * W + 12]);
  const unit = sim.spawn(team, 0, at(from[0]), at(from[1]));
  return {
    sim,
    unit,
    order: { kind: 'demolish', ids: [unit], structure, ...(breach ? { mode: 'breach' as const } : {}) },
    working: () => sim.demolitionProgress(unit) > 0,
    done,
    targetGone: () => sim.debugDestroyStructure(structure),
    targetAlive: () => col(sim, 'stAlive', structure) === 1,
  };
}

function tunnel(): Job {
  const sim = new Sim({ seed: 0x3306, width: W, height: H, capacity: 16 });
  const team = sim.addUnitType(unitType(yahalomJson));
  const route = sim.addTunnel({ id: 'jq', points: [[8, 6], [16, 6]], dig_tiles_per_s: 1, pre_dug: true });
  const unit = sim.spawn(team, 0, at(10.5), at(10.5));
  return {
    sim,
    unit,
    order: { kind: 'chargeTunnel', ids: [unit], tunnel: route },
    working: () => sim.tunnelChargeProgress(unit) > 0,
    done: 'tunnelCollapsed',
    targetGone: () => sim.debugCollapseTunnel(route),
    targetAlive: () => col(sim, 'tnAlive', route) === 1,
  };
}

const JOBS: [string, () => Job][] = [
  ['tunnel charge (Yahalom)', tunnel],
  ['demolish (D9)', () => building(dozerJson, structureType('house'), [6.5, 6.5], false, 'structureDestroyed')],
  ['breach a wall (demolition squad)', () => building(demoSquadJson, structureType('wall'), [8.5, 6.5], true, 'structureDestroyed')],
  ['placed charge (Tzav)', () => building(demoTzavJson, structureType('house'), [6.5, 6.5], false, 'chargeSet')],
];

/** The first tick A and B are stood on, the tick the job was done, and where the run ends. */
function walk(job: Job, ticks: number, before?: () => void): { done: number; atA: number; atB: number; end: [boolean, number, number] } {
  const { sim, unit } = job;
  let done = -1;
  let atA = -1;
  let atB = -1;
  const on = (p: [number, number]): boolean => Math.abs(sim.state.posX[unit] - at(p[0])) < at(0.1) && Math.abs(sim.state.posY[unit] - at(p[1])) < at(0.1);
  for (let i = 0; i < ticks; i++) {
    before?.();
    for (const e of sim.tick()) if (done < 0 && e.kind === job.done) done = e.tick;
    if (atA < 0 && on(A)) atA = sim.tickCount;
    if (atB < 0 && on(B)) atB = sim.tickCount;
  }
  return { done, atA, atB, end: [on(B), sim.state.moving[unit], sim.waypointCount(unit)] };
}

const ENDS_AT_B = [true, 0, 0];
const TICKS = 1500;

function shift(job: Job): void {
  job.sim.queueCommand({ kind: 'move', ids: [job.unit], x: at(A[0]), y: at(A[1]), append: true });
  job.sim.queueCommand({ kind: 'attackMove', ids: [job.unit], x: at(B[0]), y: at(B[1]), append: true });
}

function orderThenShift(job: Job): void {
  job.sim.queueCommand(job.order);
  shift(job);
}

function inOrder(r: ReturnType<typeof walk>): void {
  expect(r.atA).toBeGreaterThan(0);
  expect(r.atB).toBeGreaterThan(r.atA);
  expect(r.end).toEqual(ENDS_AT_B);
}

describe.each(JOBS)('a move added with Shift behind a job order is walked after it (GH-3306): %s', (_name, make) => {
  /** The tick the job is done with nothing queued: a Shift move must not move it. */
  const aloneDoneAt = (): number => {
    const job = make();
    job.sim.queueCommand(job.order);
    const { done } = walk(job, TICKS);
    expect(done, 'premise: the job is done with nothing queued').toBeGreaterThan(0);
    return done;
  };

  it('given with the order: the job is done on the same tick as without the legs, then both are walked in order', () => {
    const job = make();
    orderThenShift(job);
    const r = walk(job, TICKS);
    expect(r.done).toBe(aloneDoneAt());
    expect(r.atA).toBeGreaterThan(r.done);
    inOrder(r);
  });

  it('given while the team is at work: it waits behind the job instead of dropping it', () => {
    const job = make();
    job.sim.queueCommand(job.order);
    let asked = false;
    const r = walk(job, TICKS, () => {
      if (!asked && job.working()) {
        asked = true;
        shift(job);
      }
    });
    expect(asked, 'premise: the team was seen at work').toBe(true);
    expect(r.done).toBe(aloneDoneAt());
    inOrder(r);
  });

  it('the target gone while the team works: the legs are walked', () => {
    const job = make();
    orderThenShift(job);
    let gone = false;
    const r = walk(job, TICKS, () => {
      if (!gone && job.working()) {
        gone = true;
        job.targetGone();
      }
    });
    expect(gone).toBe(true);
    inOrder(r);
  });

  it('the target gone before the team gets there: the legs are still walked in order', () => {
    const job = make();
    orderThenShift(job);
    let ticks = 0;
    const r = walk(job, TICKS, () => {
      if (ticks++ === 5) job.targetGone();
    });
    expect(job.targetAlive()).toBe(false);
    inOrder(r);
  });

  it('a plain move still drops the job and the legs', () => {
    const job = make();
    orderThenShift(job);
    let asked = false;
    const r = walk(job, TICKS, () => {
      if (!asked && job.working()) {
        asked = true;
        job.sim.queueCommand({ kind: 'move', ids: [job.unit], x: at(3.5), y: at(11.5) });
      }
    });
    expect(asked).toBe(true);
    expect([r.done, r.atA, r.atB]).toEqual([-1, -1, -1]);
    expect(job.targetAlive()).toBe(true);
    expect([job.sim.state.moving[job.unit], job.sim.waypointCount(job.unit)]).toEqual([0, 0]);
  });
});

// `halt` leaves a demolish and a charge order on the unit (their steps only ever stop a unit, never start one), so a team can
// stand with the order live far from the job. Mutation: the reach test dropped from either branch of `jobHolds` -- the Shift
// move is queued behind an order nobody is working, and the team never moves.
describe.each(JOBS.filter(([name]) => !name.startsWith('breach')))('halted short of the job, a Shift move replaces the order: %s', (_name, make) => {
  it('walks to the point at once; the job is not done', () => {
    const job = make();
    job.sim.queueCommand(job.order);
    for (let i = 0; i < 5; i++) job.sim.tick();
    job.sim.queueCommand({ kind: 'halt', ids: [job.unit] });
    for (let i = 0; i < 40; i++) job.sim.tick();
    expect([job.sim.state.moving[job.unit], job.working()], 'premise: standing, not at work').toEqual([0, false]);
    job.sim.queueCommand({ kind: 'move', ids: [job.unit], x: at(A[0]), y: at(A[1]), append: true });
    const r = walk(job, TICKS);
    expect(r.atA).toBeGreaterThan(0);
    expect(r.done).toBe(-1);
    expect(job.targetAlive()).toBe(true);
  });
});

describe('a breach with legs queued (GH-3306)', () => {
  /** A house with `men` of side 1 inside, and demolition squads of side 0 west of it. */
  function house(men: number, squadsAt: [number, number][]): { jobs: Job[]; cells: number[] } {
    const sim = new Sim({ seed: 0x3306, width: W, height: H, capacity: 16, breach: true });
    const squad = sim.addUnitType(unitType(demoSquadJson));
    const cell = sim.addUnitType({ ...unitType(yahalomJson), id: 'jq_cell', abilities: ['garrison'], weapons: [] });
    const structure = sim.addStructure(sim.addStructureType(structureType('house')), [6 * W + 12]);
    const cells = Array.from({ length: men }, (_, k) => sim.spawn(cell, 1, at(14.5), at(6.5 + 0.25 * k)));
    if (men > 0) sim.queueCommand({ kind: 'garrison', ids: cells, structure });
    for (let i = 0; i < 100; i++) sim.tick();
    const jobs = squadsAt.map(([x, y]) => {
      const unit = sim.spawn(squad, 0, at(x), at(y));
      return {
        sim,
        unit,
        order: { kind: 'demolish', ids: [unit], structure, mode: 'breach' } as Command,
        working: () => sim.demolitionProgress(unit) > 0,
        done: 'structureBreached' as const,
        targetGone: () => sim.debugDestroyStructure(structure),
        targetAlive: () => col(sim, 'stAlive', structure) === 1,
      };
    });
    return { jobs, cells };
  }

  it('with a man inside: the team breaches, and walks its legs instead of walking in', () => {
    const { jobs } = house(1, [[8.5, 6.5]]);
    orderThenShift(jobs[0]);
    const r = walk(jobs[0], TICKS);
    expect(r.done).toBeGreaterThan(0);
    expect(r.atA).toBeGreaterThan(r.done);
    inOrder(r);
  });

  it('nobody inside: the order ends with no charge, and the legs are walked', () => {
    const { jobs } = house(0, [[8.5, 6.5]]);
    orderThenShift(jobs[0]);
    const r = walk(jobs[0], TICKS);
    expect(r.done, 'premise: nothing is breached').toBe(-1);
    inOrder(r);
  });

  it('a second team still walking in when the first breaches takes its legs', () => {
    const { jobs } = house(1, [[8.5, 6.5], [1.5, 6.5]]);
    const [first, second] = jobs;
    first.sim.queueCommand(first.order);
    orderThenShift(second);
    let atBreach = Number.NaN;
    const r = walk(second, TICKS, () => {
      if (Number.isNaN(atBreach) && second.sim.state.moving[first.unit] === 0 && second.sim.demolitionProgress(first.unit) > 0) atBreach = second.sim.state.posX[second.unit];
    });
    expect(atBreach, 'premise: the second is still well short when the first is at work').toBeLessThan(at(9));
    expect(r.done).toBeGreaterThan(0);
    inOrder(r);
  });
});

describe('a team with no job takes nothing from an old queue (GH-3306)', () => {
  // `stepTunnelCharge` clears the order of every charge team every tick, with or without one. Mutation: the release not behind `r >= 0`.
  it('a charge team that walks into a house with a leg still queued is not walked out again', () => {
    const sim = new Sim({ seed: 0x3306, width: W, height: H, capacity: 16 });
    const team = sim.addUnitType(unitType(yahalomJson));
    const structure = sim.addStructure(sim.addStructureType(structureType('house')), [6 * W + 12]);
    const unit = sim.spawn(team, 0, at(8.5), at(6.5));
    sim.queueCommand({ kind: 'move', ids: [unit], x: at(8.5), y: at(9.5) });
    sim.queueCommand({ kind: 'move', ids: [unit], x: at(A[0]), y: at(A[1]), append: true });
    sim.queueCommand({ kind: 'garrison', ids: [unit], structure });
    for (let i = 0; i < 600; i++) sim.tick();
    expect(col(sim, 'garrisonedIn', unit), 'premise: inside, the old leg still queued').toBe(structure);
    expect([sim.state.moving[unit], sim.waypointCount(unit)]).toEqual([0, 1]);
  });
});

// A job order can outlive the team's attention to it: `garrison` and `load` leave a demolish or a charge order on the unit, and a
// rout leaves it too. A team that is somewhere else takes nothing from that order. Mutations: each clause of `jobFree` dropped.
describe('a team inside, aboard or routed takes nothing from a job order it still carries (GH-3306)', () => {
  /** A team with its job, and a second building west of it to go into. */
  function withRefuge(job: Job, at_: [number, number]): number {
    return job.sim.addStructure(job.sim.addStructureType(structureType('house')), [at_[1] * W + at_[0]]);
  }
  const state = (job: Job): [number, number, number] => [job.sim.state.moving[job.unit], job.sim.waypointCount(job.unit), col(job.sim, 'garrisonedIn', job.unit)];
  const steps = (job: Job, n: number): void => {
    for (let i = 0; i < n; i++) job.sim.tick();
  };

  it('inside a house when the route closes: it stays in, its legs untouched', () => {
    const job = tunnel();
    const refuge = withRefuge(job, [4, 12]);
    orderThenShift(job);
    job.sim.queueCommand({ kind: 'garrison', ids: [job.unit], structure: refuge });
    steps(job, 400);
    expect(state(job), 'premise: inside, both legs still queued').toEqual([0, 2, refuge]);
    job.targetGone();
    steps(job, 100);
    expect(state(job)).toEqual([0, 2, refuge]);
  });

  it('aboard a carrier when the building goes: the passenger is not set moving', () => {
    const job = building(demoSquadJson, structureType('house'), [6.5, 6.5], false, 'structureDestroyed');
    const carrier = job.sim.spawn(job.sim.addUnitType(unitType(namerJson)), 0, at(5.5), at(9.5));
    job.sim.queueCommand(job.order);
    job.sim.queueCommand({ kind: 'load', ids: [job.unit], carrier });
    shift(job);
    steps(job, 400);
    expect([col(job.sim, 'carriedBy', job.unit), job.sim.waypointCount(job.unit)], 'premise: aboard, both legs still queued').toEqual([carrier, 2]);
    job.targetGone();
    steps(job, 100);
    expect([job.sim.state.moving[job.unit], job.sim.waypointCount(job.unit), col(job.sim, 'carriedBy', job.unit)]).toEqual([0, 2, carrier]);
  });

  it('told to go into a house while at work: when the job ends it does not walk the legs given before that order', () => {
    const job = tunnel();
    const refuge = withRefuge(job, [4, 12]);
    orderThenShift(job);
    let asked = false;
    const r = walk(job, TICKS, () => {
      if (!asked && job.working()) {
        asked = true;
        job.sim.queueCommand({ kind: 'garrison', ids: [job.unit], structure: refuge });
      }
    });
    expect(asked).toBe(true);
    expect([r.done > 0, r.atA, r.atB]).toEqual([true, -1, -1]);
  });

  it('told to board while at work, a Shift move is a new order, as before: it is not held behind the job', () => {
    const job = tunnel();
    const carrier = job.sim.spawn(job.sim.addUnitType(unitType(namerJson)), 0, at(1.5), at(13.5));
    job.sim.queueCommand(job.order);
    for (let i = 0; i < 600 && !job.working(); i++) job.sim.tick();
    job.sim.queueCommand({ kind: 'load', ids: [job.unit], carrier });
    steps(job, 2);
    expect([job.sim.state.moving[job.unit], col(job.sim, 'boardGoal', job.unit)], 'premise: bound for it, still at work').toEqual([0, carrier]);
    shift(job);
    const r = walk(job, TICKS);
    inOrder(r);
    expect(r.done).toBe(-1);
  });

  // The squad goes into the house two tiles west of its target, so from inside it is within reach of the job it left.
  it('inside and within reach of its old target, a Shift move brings it out, as before', () => {
    const job = building(demoSquadJson, structureType('house'), [6.5, 6.5], false, 'structureDestroyed');
    const refuge = withRefuge(job, [10, 6]);
    job.sim.queueCommand(job.order);
    job.sim.queueCommand({ kind: 'garrison', ids: [job.unit], structure: refuge });
    steps(job, 300);
    expect(col(job.sim, 'garrisonedIn', job.unit), 'premise: inside').toBe(refuge);
    job.sim.queueCommand({ kind: 'move', ids: [job.unit], x: at(A[0]), y: at(A[1]), append: true });
    const r = walk(job, TICKS);
    expect(r.atA).toBeGreaterThan(0);
  });

  it('routed and standing when the route closes: it does not set off on its legs', () => {
    const job = tunnel();
    orderThenShift(job);
    for (let i = 0; i < 600 && !job.working(); i++) job.sim.tick();
    for (let i = 0; i < 200 && col(job.sim, 'routed', job.unit) === 0; i++) {
      job.sim.debugSuppress(job.unit, at(1));
      job.sim.tick();
    }
    expect([col(job.sim, 'routed', job.unit), job.sim.state.moving[job.unit], job.sim.waypointCount(job.unit)], 'premise: broken, standing, legs queued').toEqual([1, 0, 2]);
    job.targetGone();
    job.sim.tick();
    expect([job.sim.state.moving[job.unit], job.sim.waypointCount(job.unit)]).toEqual([0, 2]);
  });
});

// Releasing the queue leaves no tick for the automatic demolition: the D9 must not take a bite of the house beside its target on
// the way out. Mutation: the `continue` after the release dropped.
describe('a D9 leaving a finished job (GH-3306)', () => {
  it('takes nothing out of the house beside the one it was ordered onto', () => {
    const job = building(dozerJson, structureType('house'), [6.5, 6.5], false, 'structureDestroyed');
    const beside = job.sim.addStructure(job.sim.addStructureType(structureType('house')), [7 * W + 11]);
    const whole = col(job.sim, 'stHp', beside);
    orderThenShift(job);
    const r = walk(job, TICKS);
    expect(r.done).toBeGreaterThan(0);
    inOrder(r);
    expect(col(job.sim, 'stHp', beside)).toBe(whole);
  });
});

// `setStance` leaves a tunnel charge and a demolition live, so a working team can be put in ambush (the job orders themselves
// end an earlier one). A Shift move is queued, not fresh, and must still end it. Mutation: the clear dropped from the append path.
describe.each(JOBS.filter(([name]) => name.startsWith('tunnel') || name.startsWith('demolish')))('an ambush stance ends with a Shift move: %s', (_name, make) => {
  const ambush = (job: Job): Command => ({ kind: 'setStance', ids: [job.unit], stance: 'ambush' });
  const stance = (job: Job): number => (internals(job.sim).stance as Uint8Array)[job.unit];

  it('ambush set on the working team, then a Shift move: it ends at once, and the legs are walked without it', () => {
    const job = make();
    job.sim.queueCommand(job.order);
    for (let i = 0; i < 600 && !job.working(); i++) job.sim.tick();
    job.sim.queueCommand(ambush(job));
    job.sim.tick();
    expect([stance(job), job.working()], 'premise: in ambush, still at work').toEqual([1, true]);
    shift(job);
    job.sim.tick();
    expect(stance(job)).toBe(0);
    const r = walk(job, TICKS);
    expect(r.done).toBeGreaterThan(0);
    inOrder(r);
  });
});
