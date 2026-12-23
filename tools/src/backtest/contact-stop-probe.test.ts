// The GH-2962 probe's INSTRUMENT, on literal fixtures: what it counts and what it does not. It asserts nothing about
// how often the fault happens in play; the probe prints that.
import { describe, expect, it } from 'vitest';
import { FM_DUTY_WAIT, ONE, Sim, fx, type UnitTypeJson } from '@lions/sim';
import { SEP_THRU_CLEAR, SEP_THRU_HELD, SEP_THRU_TICKS, SEP_VALVE_TICKS } from '../../../packages/sim/src/tuning';
import { formations, units } from '@lions/data';
import { ContactTracker, hullDepth, DEEP_TILES, THRU_HELD, VALVE_OPEN, causeReport, haltedToFire, isolatedCase, refusalReport, refusalState, report, type GameRecord, type Onset, type Refusal, type Stop, isolatedLine } from './contact-stop-probe';

const hull = (id: string, speed: number): UnitTypeJson => ({
  id,
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: speed, turn_rate_deg_s: 90, footprint: { half_length_tiles: 1.0, half_width_tiles: 0.5 } },
  sensors: { optics: 1, sight_tiles: 2, signature: 1 },
});

/** A mover at x 6 ordered to `goalX` past (or short of) a parked friendly at x 14, watched for `ticks`. */
/** The pass-through rule (GH-2990) refuses the very rests these fixtures stage: a leg that ends inside a parked hull
 *  is followed by up to 6 s of clearing. Writing the last clearing value (248) over a clearing count before a tick
 *  makes the rule give up on that tick, so the hull rests where its leg ended, one tick late, and the probe is read
 *  on the overlap it exists to measure. */
const acceptStop = (sim: Sim, id: number): void => {
  const p = sim.state.sepThru[id];
  if (p > 128 && p < 255) sim.state.sepThru[id] = 248;
};

function watched(goalX: number, opts: { speed?: number; moverX?: number; disable?: boolean; walled?: boolean; ticks?: number; parkedFacing?: number; parkedSide?: number; staged?: boolean; firing?: (t: number) => boolean; reorderAt?: number; arrives?: number } = {}) {
  const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
  const mover = sim.addUnitType(hull('probe_mover', opts.speed ?? 3));
  const parked = sim.addUnitType(hull('probe_parked', 3));
  const a = sim.spawn(mover, 0, fx.from(opts.moverX ?? 6), fx.from(16), 0);
  const b = sim.spawn(parked, opts.parkedSide ?? 0, fx.from(opts.arrives === undefined ? 14 : 40), fx.from(16), opts.parkedFacing ?? 0);
  // Rock along both sides of the lane beside the parked hull: no way round, so the stop is on the near side.
  if (opts.walled === true) for (let x = 11; x <= 17; x++) for (const y of [15, 17]) sim.setBlocked(x, y, true);
  const tracker = new ContactTracker(sim);
  sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(goalX), y: fx.from(16) });
  for (let t = 0; t < (opts.ticks ?? 400); t++) {
    if (opts.staged === true) acceptStop(sim, a);
    // The parked hull is set down beside the mover part way through the run.
    if (t === opts.arrives) sim.state.posX[b] = fx.from(14);
    if (t === opts.reorderAt) sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(goalX - 1), y: fx.from(16) });
    sim.tick();
    if (opts.disable === true && t === 0) sim.state.mobilityKilled[a] = 1;
    if (opts.firing !== undefined) {
      // The fixtures carry no weapon: the two columns that say "halted to fire" are written for the probe to read.
      const c = sim as unknown as { attackMove: Uint8Array; engaging: Uint8Array };
      c.attackMove[a] = opts.firing(t) ? 1 : 0;
      c.engaging[a] = opts.firing(t) ? 1 : 0;
    }
    tracker.sample();
  }
  return tracker;
}

describe('ContactTracker (GH-2962)', () => {
  it('a goal just past a hull there is no way round: one stop, short of the goal, with the goal on the far side', () => {
    const t = watched(15.5, { walled: true });
    expect(t.stops).toHaveLength(1);
    const s = t.stops[0];
    expect(s).toMatchObject({ unit: 'probe_mover', blocker: 'hull', friendly: true, past: true, cls: 'beyond', ordered: false, attackMove: false });
    expect(s.short).toBeGreaterThan(3.4);
    expect(s.short).toBeLessThan(3.8);
    expect(t.spells).toBe(1);
    expect(t.stalls).toEqual([]);
  });

  it('a goal short of the parked hull but under it: a stop, not past the blocker', () => {
    const t = watched(12.5);
    expect(t.stops).toHaveLength(1);
    expect(t.stops[0].past).toBe(false);
    expect(t.stops[0].cls).toBe('near side');
    expect(t.stops[0].short).toBeLessThan(0.7);
  });

  it('a goal well past the hull: the mover drives round, nothing is counted but the order', () => {
    const t = watched(24);
    expect(t.stops).toEqual([]);
    expect(t.stalls).toEqual([]);
    expect(t.spells).toBe(1);
  });

  it('four hulls ordered to one point queue behind each other: shared goal, never the case beyond a hull', () => {
    const sim = new Sim({ seed: 1, width: 48, height: 40, capacity: 8 });
    const type = sim.addUnitType(hull('probe_mover', 3));
    const ids = [6.5, 9.5, 12.5, 15.5].map((x) => sim.spawn(type, 0, fx.from(x), fx.from(20.5), 0));
    const tracker = new ContactTracker(sim);
    for (const id of ids) sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(30.5), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 400; t++) {
      sim.tick();
      tracker.sample();
    }
    expect(tracker.stops.map((s) => s.cls)).toEqual(['shared goal', 'shared goal', 'shared goal']);
  });

  it('an enemy hull standing on the goal: a taken spot, though the goal is 0.3 past its centre', () => {
    const t = watched(14.3, { parkedSide: 1 });
    expect(t.stops.map((s) => [s.cls, s.past, s.friendly])).toEqual([['taken spot', true, false]]);
  });

  it('a mover the 2 s valve lets through a hull parked across its road is not a stop', () => {
    const t = watched(24, { parkedFacing: ONE / 8 });
    expect(t.sim.sepDiag.valve).toBeGreaterThan(0);
    expect(t.stops).toEqual([]);
  });

  it('an order standing still for 10 s beside a stationary hull is one stall, counted once', () => {
    const t = watched(24, { speed: 0, moverX: 11.5, ticks: 600 });
    expect(t.stalls).toMatchObject([{ unit: 'probe_mover', why: 'other' }]);
  });

  it('a vehicle halted to fire is not stalled, however long it stands', () => {
    expect(watched(24, { speed: 0, moverX: 11.5, ticks: 600, firing: () => true }).stalls).toEqual([]);
  });

  it('time halted to fire does not count: 20 s of firing and then under 10 s of standing is not a stall', () => {
    expect(watched(24, { speed: 0, moverX: 11.5, ticks: 550, firing: (t) => t < 400 }).stalls).toEqual([]);
  });

  // Traced on umm_zeitoun_4, seed 8: an Eitan halted to fire for 9 s, then given a plain move and held one second.
  // Counted whole, the 10 s ran out under the new order and read "other".
  it('9 s of firing, then a new order and a short hold, is not a stall', () => {
    expect(watched(24, { speed: 0, moverX: 11.5, ticks: 220, firing: (t) => t < 180, reorderAt: 180 }).stalls).toEqual([]);
  });

  it('a new order does not restart the count: a vehicle ordered again while stuck is still a stall', () => {
    const t = watched(24, { speed: 0, moverX: 11.5, ticks: 230, reorderAt: 100 });
    expect(t.stalls).toMatchObject([{ unit: 'probe_mover', why: 'other' }]);
  });

  it('firing does not forgive the standing either: stuck between bursts, the quiet time adds up to a stall', () => {
    // 5 s firing, 5 s quiet, in turn: no quiet spell is 10 s long, the three of them are 15 s.
    const t = watched(24, { speed: 0, moverX: 11.5, ticks: 600, firing: (k) => Math.floor(k / 100) % 2 === 0 });
    expect(t.stalls).toMatchObject([{ unit: 'probe_mover', why: 'other' }]);
  });

  // Traced on milh_flats, versus seed 1: a Lavi stood quiet for 12 s with nothing beside it, then fired from that spot
  // for 170 s. A hull that stopped beside it then got the old quiet time counted against it.
  it('quiet time with no hull beside is not counted: one arriving while the vehicle fires is no stall', () => {
    expect(watched(24, { speed: 0, moverX: 11.5, ticks: 600, arrives: 300, firing: (t) => t >= 240 }).stalls).toEqual([]);
  });

  it('the 10 s are spent beside the hull: one arriving after a long quiet spell is no stall at once', () => {
    expect(watched(24, { speed: 0, moverX: 11.5, ticks: 450, arrives: 300 }).stalls).toEqual([]);
  });

  it('and 10 s beside the arrived hull is a stall', () => {
    expect(watched(24, { speed: 0, moverX: 11.5, ticks: 520, arrives: 300 }).stalls).toMatchObject([{ unit: 'probe_mover', why: 'other' }]);
  });

  it('the same stillness under 10 s is not a stall', () => {
    expect(watched(24, { speed: 0, moverX: 11.5, ticks: 195 }).stalls).toEqual([]);
  });

  it('the same stillness with no hull beside it is not a stall', () => {
    expect(watched(24, { speed: 0, moverX: 6, ticks: 600 }).stalls).toEqual([]);
  });

  it('a mover whose own tracks are gone is classed disabled', () => {
    const t = watched(24, { moverX: 11.5, disable: true, ticks: 600 });
    expect(t.stalls).toMatchObject([{ unit: 'probe_mover', why: 'disabled' }]);
  });
});

describe('coming to rest overlapping another hull (GH-2962)', () => {
  it('a hull that stops inside a parked one is recorded with how deep, and the pair is still overlapping at the end', () => {
    // Spawned half a tile apart (nose to tail would be 2 tiles), it drives 0.7 further out and stops still inside.
    // (A goal on the parked hull's own tile would be moved to a free one.)
    const t = watched(15.2, { moverX: 14.5, ticks: 60, staged: true });
    expect(t.rests).toBe(1);
    expect(t.overlaps.map((o) => [o.unit, o.with])).toEqual([['probe_mover', 'probe_parked']]);
    expect(t.overlaps[0].depth).toBeGreaterThan(0.1);
    expect(t.record('r', 'g').overlapPairsAtEnd).toBe(1);
  });

  it('a hull that stops in the open is a rest with no overlap', () => {
    const t = watched(9, { ticks: 100 });
    expect([t.rests, t.overlaps.length, t.record('r', 'g').overlapPairsAtEnd]).toEqual([1, 0, 0]);
  });
});

describe('why a vehicle came to rest, and how two stationary hulls came to overlap (GH-2990)', () => {
  /** A mover and a hull parked at (14, 16), both side 0, watched for `ticks`; `each` runs before every tick, and
   *  `wait` is written as the mover's valve count after it (an order taken up resets the sim's own). */
  function pair(opts: { moverX: number; moverY?: number; goalX?: number; ticks: number; each?: (sim: Sim, mover: number, t: number) => void; wait?: (t: number) => number; mover?: UnitTypeJson }) {
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const a = sim.spawn(sim.addUnitType(opts.mover ?? hull('probe_mover', 3)), 0, fx.from(opts.moverX), fx.from(opts.moverY ?? 16), 0);
    sim.spawn(sim.addUnitType(hull('probe_parked', 3)), 0, fx.from(14), fx.from(16), 0);
    const tracker = new ContactTracker(sim);
    if (opts.goalX !== undefined) sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(opts.goalX), y: fx.from(16) });
    for (let t = 0; t < opts.ticks; t++) {
      opts.each?.(sim, a, t);
      acceptStop(sim, a);
      sim.tick();
      if (opts.wait !== undefined) sim.state.sepWait[a] = opts.wait(t);
      tracker.sample();
    }
    return tracker;
  }
  const spells = (t: ContactTracker): (string | number | boolean)[][] => t.onsets.map((o) => [o.cause, o.ticks, o.open]);

  it('a hull that reaches its goal inside a parked one: the rest is an arrival, and so is the spell it starts', () => {
    // Its leg ends on its fifth tick (0.7 tiles at 3 tiles a second) and the staged rule gives up on the sixth, so
    // the spell has run 55 of the 60 at the end.
    const t = pair({ moverX: 14.5, goalX: 15.2, ticks: 60 });
    expect(t.restsBy).toEqual({ arrived: 1 });
    expect(t.overlaps.map((o) => o.cause)).toEqual(['arrived']);
    expect(spells(t)).toEqual([['arrived', 55, true]]);
    // The parked hull had stopped long before; and the two overlapped from the start, the mover under way.
    expect(t.onsets[0]).toMatchObject({ a: 'probe_mover', b: 'probe_parked', friendly: true, first: true, into: true, before: true });
    expect(t.onsets[0].depth).toBeGreaterThan(0.7);
  });

  it('the same arrival with the separation valve open is a valve arrival', () => {
    // The fixture writes the valve count: a hull driving OUT of another is never held, so nothing here opens it.
    const t = pair({ moverX: 14.5, goalX: 15.2, ticks: 60, wait: () => 60 });
    expect(t.restsBy).toEqual({ valve: 1 });
    expect(spells(t)).toEqual([['valve', 55, true]]);
    expect(t.onsets[0].made).toBe('valve one');
  });

  it('a hull halted while it is inside another: a halt, not an arrival', () => {
    const t = pair({ moverX: 14.5, goalX: 30, ticks: 60, each: (sim, a, k) => k === 3 && sim.queueCommand({ kind: 'halt', ids: [a] }) });
    expect(t.restsBy).toEqual({ halt: 1 });
    expect(t.overlaps.map((o) => o.cause)).toEqual(['halt']);
    expect(spells(t)).toEqual([['halt', 57, true]]);
  });

  it('a leg B+ ends against a parked hull is a contact rest', () => {
    const t = watched(15.5);
    expect(t.stops).toHaveLength(1);
    expect(t.restsBy).toEqual({ contact: 1 });
  });

  it('a hull stopped by an order that is not a halt (a move to where it already is): an order, not a halt', () => {
    const t = pair({
      moverX: 14.5,
      goalX: 30,
      ticks: 60,
      each: (sim, a, k) => k === 3 && sim.queueCommand({ kind: 'move', ids: [a], x: sim.state.posX[a], y: sim.state.posY[a], exact: true }),
    });
    expect(t.restsBy).toEqual({ order: 1 });
    expect(t.onsets.map((o) => o.cause)).toEqual(['order']);
  });

  it('a hull whose tracks go while it is inside another keeps its order, so it is no rest, but the spell is counted', () => {
    const t = pair({ moverX: 14.5, goalX: 30, ticks: 60, each: (sim, a, k) => void (k === 3 && (sim.state.mobilityKilled[a] = 1)) });
    expect(t.rests).toBe(0);
    expect(spells(t)).toEqual([['immobilised', 57, true]]);
    // The older count, which asks for `moving` 0, does not see this pair.
    expect(t.record('r', 'g').overlapPairsAtEnd).toBe(0);
  });

  it('two hulls placed overlapping, with no order: placed that way', () => {
    const t = pair({ moverX: 14.5, ticks: 20 });
    expect(t.rests).toBe(0);
    expect(spells(t)).toEqual([['spawn', 20, true]]);
  });

  it('a hull that turns where it stands into its neighbour: a turn', () => {
    // Side by side, 1.2 apart, they clear each other (0.5 + 0.5); a quarter turn swings a 1.0 half-length across.
    const t = pair({ moverX: 14, moverY: 17.2, ticks: 20, each: (sim, a, k) => void (k === 5 && (sim.state.facing[a] = fx.from(0.25))) });
    expect(t.rests).toBe(0);
    expect(spells(t)).toEqual([['turn', 15, true]]);
  });

  it('an attack-mover that halts to fire while it is inside another keeps its order: no rest, a spell begun by firing', () => {
    const gun = { id: 'gun', type: 'small_arms', range_tiles: 8, effective_range_tiles: 6, accuracy: 0.6, penetration: 8, damage: 1, suppression: 0, rof_per_min: 60 };
    const gunner: UnitTypeJson = { ...hull('probe_mover', 3), sensors: { optics: 1, sight_tiles: 12, signature: 1 }, weapons: [gun] };
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const a = sim.spawn(sim.addUnitType(gunner), 0, fx.from(13.2), fx.from(16), 0);
    sim.spawn(sim.addUnitType(hull('probe_parked', 3)), 0, fx.from(14), fx.from(16), 0);
    const foe = sim.spawn(sim.addUnitType({ ...hull('probe_foe', 3), hull: { hp: 900000, armor: { front: 900, side: 900, rear: 900 } } }), 1, fx.from(19), fx.from(16), 0);
    const tracker = new ContactTracker(sim);
    sim.queueCommand({ kind: 'attackMove', ids: [a], x: fx.from(40), y: fx.from(16) });
    for (let t = 0; t < 60; t++) {
      if (t >= 2) sim.identifyTo(0, foe);
      sim.tick();
      tracker.sample();
    }
    expect(sim.state.moving[a]).toBe(1);
    expect(tracker.rests).toBe(0);
    expect(tracker.onsets.map((o) => [o.cause, o.open, o.a, o.b, o.into])).toEqual([['engaged', true, 'probe_mover', 'probe_parked', true]]);
  });

  it('two hulls that stop on the same tick: neither stopped inside a hull that had already stopped', () => {
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const type = sim.addUnitType(hull('probe_mover', 3));
    const ids = [14, 14.5].map((x) => sim.spawn(type, 0, fx.from(x), fx.from(16), 0));
    const tracker = new ContactTracker(sim);
    sim.queueCommand({ kind: 'move', ids, x: fx.from(40), y: fx.from(16) });
    for (let t = 0; t < 30; t++) {
      if (t === 3) sim.queueCommand({ kind: 'halt', ids });
      sim.tick();
      tracker.sample();
    }
    expect(tracker.onsets.map((o) => [o.cause, o.into, o.before])).toEqual([['halt', false, true]]);
  });

  it('a mover the valve lets through a hull parked across its road, halted while inside it: made in motion, by the valve', () => {
    // The GH-2962 fixture above: the parked hull stands across the road and the 2 s valve lets the mover through.
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const a = sim.spawn(sim.addUnitType(hull('probe_mover', 3)), 0, fx.from(6), fx.from(16), 0);
    const b = sim.spawn(sim.addUnitType(hull('probe_parked', 3)), 0, fx.from(14), fx.from(16), ONE / 8);
    const tracker = new ContactTracker(sim);
    sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(24), y: fx.from(16) });
    let halted = false;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      tracker.sample();
      // Halt it the first time it is well inside the parked hull.
      if (!halted && Math.hypot(sim.state.posX[a] - sim.state.posX[b], sim.state.posY[a] - sim.state.posY[b]) / ONE < 1.1) {
        sim.queueCommand({ kind: 'halt', ids: [a] });
        halted = true;
      }
    }
    expect(halted).toBe(true);
    expect(tracker.onsets.map((o) => [o.cause, o.into, o.before, o.made])).toEqual([['halt', true, true, 'valve one']]);
  });

  it('a hull that was inside another from the start and stops there: made in motion with nobody held', () => {
    const t = pair({ moverX: 14.5, goalX: 15.2, ticks: 60 });
    expect(t.onsets.map((o) => o.made)).toEqual(['free one']);
  });

  it('the same, with the mover held by separation but its valve not yet open: held, not free and not the valve', () => {
    // The fixture writes the count, as the valve case above does.
    const t = pair({ moverX: 14.5, goalX: 15.2, ticks: 60, wait: () => 10 });
    expect(t.onsets.map((o) => o.made)).toEqual(['held one']);
  });

  it('how it was made is read on the tick the bodies first overlap, and kept: a valve open then and shut after is still the valve', () => {
    const t = pair({ moverX: 14.5, goalX: 15.2, ticks: 60, wait: (k) => (k === 0 ? 60 : 0) });
    expect(t.onsets.map((o) => [o.cause, o.made])).toEqual([['arrived', 'valve one']]);
  });

  it('two hulls under way whose bodies come to overlap, halted on the same tick: both were under way', () => {
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const type = sim.addUnitType(hull('probe_mover', 3));
    const ids = [8, 14].map((x) => sim.spawn(type, 0, fx.from(x), fx.from(16), 0));
    const tracker = new ContactTracker(sim);
    sim.queueCommand({ kind: 'move', ids, x: fx.from(40), y: fx.from(16) });
    for (let t = 0; t < 30; t++) {
      // The fixture puts the rear one inside the lead while both drive (the sim would not).
      if (t === 3) sim.state.posX[ids[0]] = sim.state.posX[ids[1]] - ONE / 2;
      if (t === 6) sim.queueCommand({ kind: 'halt', ids });
      sim.tick();
      tracker.sample();
    }
    expect(tracker.onsets.map((o) => [o.cause, o.made])).toEqual([['halt', 'free both']]);
  });

  it('a hull that goes under way for two ticks and is halted, still inside the other: one spell, with its first cause', () => {
    // It arrives inside the parked hull on its fifth tick. Ordered off at tick 30 and halted two ticks later, it has
    // moved a fifth of a tile and never left the other's body: the same spell, and only the stationary ticks count.
    const t = pair({
      moverX: 14.5,
      goalX: 15.2,
      ticks: 60,
      each: (sim, a, k) => {
        if (k === 30) sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(14.2), y: fx.from(16) });
        if (k === 32) sim.queueCommand({ kind: 'halt', ids: [a] });
      },
    });
    expect(t.onsets.map((o) => [o.cause, o.made, o.open])).toEqual([['arrived', 'free one', true]]);
    expect(t.onsets[0].ticks).toBeLessThan(56);
    expect(t.onsets[0].ticks).toBeGreaterThan(50);
  });

  it('a spell ends when the bodies part, and the same pair overlapping again is a second spell', () => {
    const t = pair({
      moverX: 14.5,
      goalX: 15.2,
      ticks: 60,
      each: (sim, a, k) => {
        if (k === 20) sim.state.posX[a] = fx.from(30);
        if (k === 40) sim.state.posX[a] = fx.from(14.5);
      },
    });
    // The second time it is put there standing: that overlap was not made in motion, and keeps nothing of the first.
    expect(t.onsets.map((o) => [o.first, o.open, o.made])).toEqual([
      [true, false, 'free one'],
      [false, true, undefined],
    ]);
  });

  it('counts as deep only the ticks the bodies are over 0.3 tile inside each other', () => {
    // Side by side, 0.9 apart (two half-widths of 0.5): 0.1 inside for 20 ticks, then 0.5 apart: 0.5 inside for 10.
    const t = pair({ moverX: 14, moverY: 16.9, ticks: 30, each: (sim, a, k) => void (k === 20 && (sim.state.posY[a] = fx.from(16.5))) });
    expect(DEEP_TILES).toBe(0.3);
    expect(t.onsets.map((o) => [o.ticks, o.deep, +o.depth.toFixed(1)])).toEqual([[30, 10, 0.5]]);
  });

  it('a formation member held at a checkpoint is stationary, as the sim has it', () => {
    // A waiting member keeps `moving` 1 and goes nowhere. No formation is formed here: the fixture writes the duty
    // after each tick, on a crawler that covers a hundredth of a tile in the whole watch.
    const duty = (sim: Sim): Uint8Array => (sim as unknown as { fmDuty: Uint8Array }).fmDuty;
    const crawl = (waiting: boolean): ContactTracker => {
      const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
      const a = sim.spawn(sim.addUnitType(hull('probe_mover', 0.005)), 0, fx.from(14.5), fx.from(16), 0);
      sim.spawn(sim.addUnitType(hull('probe_parked', 3)), 0, fx.from(14), fx.from(16), 0);
      const tracker = new ContactTracker(sim);
      sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(30), y: fx.from(16) });
      for (let k = 0; k < 40; k++) {
        sim.tick();
        expect(sim.state.moving[a]).toBe(1);
        if (waiting) duty(sim)[a] = FM_DUTY_WAIT;
        tracker.sample();
      }
      return tracker;
    };
    expect(crawl(true).onsets.map((o) => o.ticks)).toEqual([40]);
    // The same crawler with no duty is under way, and the two are never both stationary.
    expect(crawl(false).onsets).toEqual([]);
  });

  it('a hull that turns into its neighbour did not stop inside it, and the overlap was not made in motion', () => {
    const t = pair({ moverX: 14, moverY: 17.2, ticks: 20, each: (sim, a, k) => void (k === 5 && (sim.state.facing[a] = fx.from(0.25))) });
    expect(t.onsets.map((o) => [o.into, o.before, o.made])).toEqual([[false, false, undefined]]);
  });

  it('a leg that ends in reach of its work (a demolish order) is a work rest, not an unexplained one', () => {
    const sapper: UnitTypeJson = { ...hull('probe_mover', 3), abilities: ['demolish'], demolition_time_s: 2, weapons: [] };
    const shack: Parameters<Sim['addStructureType']>[0] = { id: 'probe_shack', hp_per_tile: 100 };
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const s = sim.addStructure(sim.addStructureType(shack), [16 * 48 + 20]);
    const a = sim.spawn(sim.addUnitType(sapper), 0, fx.from(6), fx.from(16.5), 0);
    const tracker = new ContactTracker(sim);
    sim.queueCommand({ kind: 'demolish', ids: [a], structure: s });
    for (let t = 0; t < 300 && tracker.rests === 0; t++) {
      sim.tick();
      tracker.sample();
    }
    expect(tracker.restsBy).toEqual({ work: 1 });
  });

  it('members of a formation that reach their places are formation rests', () => {
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const column = formations.find((f) => f.id === 'column');
    if (column === undefined) throw new Error('no column formation');
    sim.addFormationType(column as never);
    const type = sim.addUnitType(hull('probe_mover', 3));
    const ids = [6, 9, 12].map((x) => sim.spawn(type, 0, fx.from(x), fx.from(16), 0));
    const tracker = new ContactTracker(sim);
    sim.queueCommand({ kind: 'move', ids, x: fx.from(30), y: fx.from(16), formation: 'column' } as never);
    for (let t = 0; t < 900; t++) {
      sim.tick();
      tracker.sample();
    }
    expect(ids.map((i) => sim.state.moving[i])).toEqual([0, 0, 0]);
    expect(tracker.restsBy).toEqual({ formation: 3 });
  });

  it('a pair that parts closes its spell, and overlapping again is a second spell of the same pair', () => {
    // In at tick 5, ordered on at tick 40 and clear soon after, at rest at x 30 by tick 150; put back by hand at 160.
    const t = pair({
      moverX: 14.5,
      goalX: 15.2,
      ticks: 200,
      each: (sim, a, k) => {
        if (k === 40) sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(30), y: fx.from(16) });
        if (k === 160) sim.state.posX[a] = fx.from(15.2);
      },
    });
    expect(t.onsets.map((o) => [o.cause, o.first, o.open])).toEqual([
      ['arrived', true, false],
      ['shoved', false, true],
    ]);
    expect(t.onsets[0].ticks).toBe(35); // one tick later to rest: the staged rule gives up a tick after the leg ends
  });

  it('the tracker leaves the sim with the same commands and no property a listing would see', () => {
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const before = Object.keys(sim);
    const a = sim.spawn(sim.addUnitType(hull('probe_mover', 3)), 0, fx.from(6), fx.from(16), 0);
    new ContactTracker(sim);
    expect(Object.keys(sim)).toEqual(before);
    sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(9), y: fx.from(16) });
    sim.tick();
    expect(sim.state.moving[a]).toBe(1);
  });

  it('a run with the tracker ends on the same state hash as the run without it', () => {
    const run = (tracked: boolean): number | string => {
      const sim = new Sim({ seed: 7, width: 48, height: 32, capacity: 8 });
      const a = sim.spawn(sim.addUnitType(hull('probe_mover', 3)), 0, fx.from(6), fx.from(16), 0);
      sim.spawn(sim.addUnitType(hull('probe_parked', 3)), 0, fx.from(14), fx.from(16), ONE / 8);
      const tracker = tracked ? new ContactTracker(sim) : undefined;
      sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(24), y: fx.from(16) });
      for (let t = 0; t < 300; t++) {
        if (t === 150) sim.queueCommand({ kind: 'halt', ids: [a] });
        sim.tick();
        tracker?.sample();
      }
      return sim.hash();
    };
    expect(run(true)).toBe(run(false));
  });

  it('the valve threshold is the sim\'s own', () => {
    expect(VALVE_OPEN).toBe(SEP_VALVE_TICKS);
  });

  it('a command that leaves the leg as it is, queued as the hull arrives, does not make the rest an order', () => {
    const t = pair({ moverX: 14.5, goalX: 15.2, ticks: 60, each: (sim, a, k) => void (k === 3 && sim.queueCommand({ kind: 'setStance', ids: [a], stance: 'hold' } as Parameters<Sim['queueCommand']>[0])) });
    expect(t.restsBy).toEqual({ arrived: 1 });
  });
});

describe('a hull whose halt the pass-through rule refused is under way (GH-2990)', () => {
  it("pins the probe's accepted-stop floor to the sim's, and the sim's ranges to the literals the probe assumes", () => {
    expect(THRU_HELD).toBe(SEP_THRU_HELD);
    expect([SEP_THRU_TICKS, SEP_THRU_CLEAR, SEP_THRU_HELD]).toEqual([120, 128, 255]);
  });

  it('reads halted to fire only with nothing owed or an accepted stop, and never without a held target', () => {
    // Units 0..5 hold a target under an attack-move; 6 holds none; 7 is not attack-moving.
    const attackMove = Uint8Array.from([1, 1, 1, 1, 1, 1, 1, 0]);
    const engaging = Uint8Array.from([1, 1, 1, 1, 1, 1, 0, 1]);
    const sepThru = Uint8Array.from([0, 1, 120, 129, 248, 255, 0, 0]);
    const read = (c: Parameters<typeof haltedToFire>[0]): boolean[] => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => haltedToFire(c, i));
    expect(read({ attackMove, engaging, sepThru })).toEqual([true, false, false, false, false, true, false, false]);
    // A sim without the rule has no column: every held target is a halt, as before.
    expect(read({ attackMove, engaging })).toEqual([true, true, true, true, true, true, false, false]);
  });
});

describe('the causes in the report (GH-2990)', () => {
  const onset = (cause: Onset['cause'], depth: number, ticks: number, open: boolean, first = true, into = false, before = false): Onset => ({ a: 'ifv_namer', b: 'apc_eitan', cause, friendly: true, first, into, before, depth, ticks, deep: depth > 0.3 ? ticks : 0, open });
  const game = (over: Partial<GameRecord>): GameRecord => ({ name: 'g', group: 'm1', offPlan: false, spells: 0, stops: [], stalls: [], rests: 0, overlaps: [], overlapPairsAtEnd: 0, ...over });

  it('prints nothing for records written before the causes were', () => {
    expect(causeReport([game({})])).toEqual([]);
  });

  it('counts rests and overlapping rests by cause, and the spells the sim chose the spot of', () => {
    const lines = causeReport([
      game({
        restsBy: { arrived: 8, halt: 2 },
        overlaps: [
          { unit: 'ifv_namer', id: 1, with: 'apc_eitan', depth: 0.5, cause: 'arrived' },
          { unit: 'ifv_namer', id: 2, with: 'apc_eitan', depth: 0.2, cause: 'halt' },
        ],
        onsets: [
          onset('arrived', 0.5, 2000, true, true, true),
          onset('halt', 0.2, 40, false),
          onset('turn', 0.4, 100, false),
          onset('arrived', 0.1, 20, false, false, false, true),
          onset('engaged', 0.6, 30, false, true, true, true),
        ],
      }),
    ]).join('\n');
    expect(lines).toMatch(/\n {2}arrived +8 +1 +12\.5% +1 +0\.50\n/);
    expect(lines).toMatch(/\n {2}halt +2 +1 +50\.0% +0 +0\.20\n/);
    // spells, pairs, over 0.3, deepest, median seconds, over 60 s, open at end, enemy pairs, into a stopped hull, made in motion
    expect(lines).toMatch(/\n {2}arrived +2 +1 +1 +0\.50 +51 +1 +1 +0 +1 +1\n/);
    expect(lines).toMatch(/\n {2}turn +1 +1 +1 +0\.40 +5 +0 +0 +0 +0 +0\n/);
    expect(lines).toMatch(/\n {2}engaged +1 +1 +1 +0\.60 +2 +0 +0 +0 +1 +1\n/);
    expect(lines).toMatch(/\n {2}all +5 +4 +3 +0\.60 /);
    expect(lines).toContain('a leg the sim ended (arrived, formation, valve, contact, work, fire): 2 of 5 spells (40.0%); over 0.3 tile 1 of 3; over 60 s 1 of 1; open at the end 1 of 1');
    expect(lines).toContain('could remove): 1 of 5 spells (20.0%); over 0.3 tile 1 of 3; over 60 s 1 of 1; open at the end 1 of 1');
    expect(lines).toContain('an attack-mover halted to fire inside a hull that had already stopped: 1 of 5 spells (20.0%); over 0.3 tile 1 of 3; over 60 s 0 of 1; open at the end 0 of 1');
    expect(lines).toContain('made in motion (already overlapping the tick before, one of them under way): 2 of 5 spells (40.0%); over 0.3 tile 1 of 3;');
    expect(lines).toContain('most often over 0.3 tile: apc_eitan + ifv_namer 3');
    expect(lines).toContain('by mission or map: m1 1');
  });
});

describe('the summary lines (GH-2990)', () => {
  const o = (cause: Onset['cause'], into: boolean): Onset => ({ a: 'ifv_namer', b: 'apc_eitan', cause, friendly: true, first: true, into, before: false, depth: 0.5, ticks: 10, deep: 10, open: false });
  const lines = causeReport([{ name: 'g', group: 'm', offPlan: false, spells: 0, stops: [], stalls: [], rests: 0, overlaps: [], overlapPairsAtEnd: 0, restsBy: {}, onsets: [o('engaged', true), o('engaged', false), o('work', true), o('work', false), o('halt', true)] }]).join('\n');

  it('a work leg is a leg the sim ended; a halt is not', () => {
    expect(lines).toContain('a leg the sim ended (arrived, formation, valve, contact, work, fire): 2 of 5 spells');
    expect(lines).toContain('could remove): 1 of 5 spells');
  });

  it('the halted-to-fire line counts only a halt inside a hull that had already stopped', () => {
    expect(lines).toContain('an attack-mover halted to fire inside a hull that had already stopped: 1 of 5 spells');
  });
});

describe('how the overlaps made in motion began, in the report (GH-2990)', () => {
  it('shares the time spent deep inside another hull out by how the overlap was made, and by how the spell began', () => {
    // `deep` is the spell's own count of ticks over 0.3 tile, not its whole length: the 1,000-tick spell was deep for 100.
    const o = (made: Onset['made'], ticks: number, deep: number, cause: Onset['cause'] = 'contact', into = true): Onset => ({ a: 'ifv_namer', b: 'apc_eitan', cause, friendly: true, first: true, into, before: made !== undefined, made, depth: deep > 0 ? 0.5 : 0.2, ticks, deep, open: false });
    const lines = causeReport([{ name: 'g', group: 'm', offPlan: false, spells: 0, stops: [], stalls: [], rests: 0, overlaps: [], overlapPairsAtEnd: 0, restsBy: {}, onsets: [o('valve one', 600, 600), o('valve one', 100, 0), o('free both', 1000, 100, 'engaged', false), o(undefined, 300, 300, 'turn', false)] }]);
    expect(lines).toContain('    valve one        2 spells   60.0% of the time');
    expect(lines).toContain('    free both        1 spells   10.0% of the time');
    expect(lines.join('\n')).not.toContain('not seen');
    expect(lines).toContain('  time two stationary hulls spent over 0.3 tile inside each other: 0.0 pair-hours, by how the spell began:');
    expect(lines).toContain('    contact      60.0% of the time; inside a hull that had already stopped  60.0%');
    expect(lines).toContain('    engaged      10.0% of the time; inside a hull that had already stopped   0.0%');
    expect(lines).toContain('    turn         30.0% of the time; inside a hull that had already stopped   0.0%');
    expect(lines.find((l) => l.includes('could remove'))).toMatch(/; 60\.0% of the time over 0\.3 tile$/);
  });
});

describe('the pairs that never parted (GH-2990)', () => {
  it('names a mission only for a deep, long spell still open at the end', () => {
    const o = (depth: number, ticks: number, open: boolean): Onset => ({ a: 'ifv_namer', b: 'apc_eitan', cause: 'arrived', friendly: true, first: true, into: true, before: false, depth, ticks, deep: depth > 0.3 ? ticks : 0, open });
    const g = (group: string, onset: Onset): GameRecord => ({ name: 'g', group, offPlan: false, spells: 0, stops: [], stalls: [], rests: 0, overlaps: [], overlapPairsAtEnd: 0, restsBy: {}, onsets: [onset] });
    const last = causeReport([g('open', o(0.5, 2000, true)), g('parted', o(0.5, 2000, false)), g('shallow', o(0.2, 2000, true)), g('brief', o(0.5, 600, true))]).at(-1);
    expect(last).toBe('  never parted (over 0.3 tile, over 60 s, open at the end), by mission or map: open 1');
  });
});

describe('the report (GH-2962)', () => {
  const stop = (over: Partial<Stop>): Stop => ({ unit: 'a', id: 1, side: 0, short: 4, past: true, cls: 'beyond', blocker: 'hull', friendly: true, attackMove: false, ordered: false, ...over });
  const stall = (why: 'at-work' | 'other') => ({ unit: 'a', why, id: 1, tick: 0, sepWait: 0, x: 0, y: 0, gx: 0, gy: 0 });
  const records: GameRecord[] = [
    {
      name: 'run 1',
      group: 'alpha',
      offPlan: false,
      spells: 10,
      rests: 9,
      overlaps: [
        { unit: 'a', id: 1, with: 'b', depth: 0.35 },
        { unit: 'a', id: 2, with: 'b', depth: 0.05 },
      ],
      overlapPairsAtEnd: 1,
      stops: [
        stop({}),
        stop({ short: 2, ordered: true }),
        stop({ id: 2, short: 6, friendly: false, attackMove: true, side: 1, blocker: 'hulk' }),
        stop({ cls: 'near side', past: false }),
        stop({ cls: 'shared goal' }),
        stop({ cls: 'taken spot', short: 1 }),
        stop({ short: 1 }),
        stop({ blocker: 'foot' }),
      ],
      stalls: [stall('at-work'), stall('other')],
    },
    { name: 'run 2', group: 'alpha', offPlan: true, spells: 5, stops: [], stalls: [], rests: 1, overlaps: [], overlapPairsAtEnd: 0 },
    { name: 'run 3', group: 'beta', offPlan: false, spells: 5, stops: [], stalls: [], rests: 2, overlaps: [{ unit: 'a', id: 3, with: 'b', depth: 0.6 }], overlapPairsAtEnd: 2 },
  ];

  it("counts only the issue's case as such; games, runs and vehicles are counted once each", () => {
    const lines = report('x', records).map((l) => l.trim().replace(/ +/g, ' '));
    expect(lines).toEqual([
      '== x: 3 runs over 2 missions or maps, 20 vehicle move orders taken up, 1 runs did not end as their plan expects',
      'contact stops: 8',
      'class over 1 tile short 1 tile or less',
      'beyond a parked hull 4 1',
      'near side of it 1 0',
      'shared goal (queue) 1 0',
      'goal inside the hull 0 1',
      "THE ISSUE'S CASE (beyond a hull or hulk, over 1 tile short): 3, in 1 of 3 runs, 1 of 2 missions or maps",
      '2 distinct vehicles; median 4.0 tiles short; over 3 tiles short 2',
      'friendly blocker 2, enemy 1; plain move 2, attack-move 1; side 0 2, other sides 1; order carried on to a queued leg 1',
      'most often: alpha 3',
      'stalls (ordered, still 10 s beside a stationary hull, time halted to fire not counted): 2',
      'other: 1',
      'at-work: 1',
      'came to rest: 12 times; overlapping another hull 3 (over 0.1 tile 2), deepest 0.60; pairs still overlapping at the end 3',
    ]);
  });
});

describe('the isolated table (GH-2962)', () => {
  it('reads the shortfall as a straight line, so an end off to one side is not short-changed', () => {
    expect(isolatedLine('jeep', 15.5, { x: 14.5, y: 17 })).toContain('1.41 short');
  });
});

describe('the isolated case on real hulls (GH-2962)', () => {
  // Only the jeep gets there. A long hull cannot swing round from contact (both steering turns would clip the
  // Lavi), so it stands there until SEP_PASS_TICKS ends the order: off the lane, clear, still short.
  it('a jeep ordered just past a parked Lavi ends within 0.3 of the point and never goes inside it', () => {
    for (const goal of [15.0, 15.5]) {
      const r = isolatedCase('jeep_shoded', goal);
      expect([goal, r.ordered]).toEqual([goal, false]);
      expect([goal, Math.hypot(r.x - goal, r.y - 16) < 0.3]).toEqual([goal, true]);
      expect([goal, r.deepest < 0.001]).toEqual([goal, true]);
    }
  });
  it.each([
    ['mbt_lavi', 12.3],
    ['ifv_namer', 12.3],
    ['dozer_d9', 12.3],
  ] as const)('%s ordered just past a parked Lavi gets past x %s and never goes inside it', (mover, reaches) => {
    for (const goal of [15.0, 15.5]) {
      const r = isolatedCase(mover, goal);
      expect([goal, r.ordered]).toEqual([goal, false]);
      expect([goal, r.x > reaches]).toEqual([goal, true]);
      expect([goal, Math.abs(r.y - 16) > 0.9]).toEqual([goal, true]);
      expect([goal, r.deepest < 0.001]).toEqual([goal, true]);
    }
  });
});

describe("the probe's record of what the pass-through rule refused (GH-2990)", () => {
  it('reads the column in its three ranges', () => {
    // 249..254 are never written; the sim's own test for a clearing is "above 128, below 255", and so is this.
    expect([0, 1, 120, 121, 127, 128, 129, 248, 254, 255].map(refusalState)).toEqual([0, 1, 1, 0, 0, 0, 2, 2, 2, 0]);
  });

  const refusalsOf = (t: ContactTracker): Refusal[] => t.record('fixture', 'spec').refusals ?? [];

  it('a leg that ends inside a parked hull: one refused end, which got clear, with its seconds and tiles', () => {
    const got = refusalsOf(watched(15.2, { moverX: 14.5, ticks: 200 }));
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ unit: 'probe_mover', kind: 'end', inside: false, intoEnd: false, open: false });
    // The hull is 1.2 tiles from the parked one's centre when its leg ends and clear at 2: under a tile, in under 2 s.
    expect(got[0].ticks).toBeGreaterThan(2);
    expect(got[0].ticks).toBeLessThan(40);
    expect(got[0].tiles).toBeGreaterThan(0.4);
    expect(got[0].tiles).toBeLessThan(1.2);
    expect(got[0].tick).toBeGreaterThan(0);
  });

  it('the same end with the rule made to give up: one sample long, and it ended inside', () => {
    const got = refusalsOf(watched(15.2, { moverX: 14.5, ticks: 200, staged: true }));
    expect(got.map((r) => [r.kind, r.ticks, r.inside, r.open])).toEqual([['end', 1, true, false]]);
    expect(got[0].tiles, 'measured from where the leg ended, not from the step before').toBe(0);
  });

  it('a refusal still running when the game ends is recorded open, once', () => {
    const t = watched(15.2, { moverX: 14.5, ticks: 7 });
    const first = refusalsOf(t);
    expect(first.map((r) => [r.kind, r.open])).toEqual([['end', true]]);
    // Reading the record again does not add it again.
    expect(refusalsOf(t)).toHaveLength(1);
  });

  const GUN = { id: 'probe_gun', type: 'small_arms', range_tiles: 8, effective_range_tiles: 6, accuracy: 0.6, penetration: 8, damage: 1, suppression: 0, rof_per_min: 60 };
  const gunner: UnitTypeJson = { ...hull('probe_gunner', 3), sensors: { optics: 1, sight_tiles: 12, signature: 1 }, weapons: [GUN] };
  const prey: UnitTypeJson = { id: 'probe_prey', role: 'infantry', hull: { hp: 30000, armor: { front: 5, side: 5, rear: 5 } }, mobility: { speed_tiles_s: 0.5 }, sensors: { optics: 1, sight_tiles: 4, signature: 4 } };
  /** A gunner 0.4 tile inside a hull parked at 14, and prey to the east: 5 tiles off for an attack-move (in reach
   *  from the first tick), 6.6 for an attack order (it comes into reach a tile from the parked hull's centre). */
  function armed(order: 'attackMove' | 'attack'): Refusal[] {
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    sim.spawn(sim.addUnitType(hull('probe_parked', 3)), 0, fx.from(14), fx.from(16), 0);
    const a = sim.spawn(sim.addUnitType(gunner), 0, fx.from(14.4), fx.from(16), 0);
    const b = sim.spawn(sim.addUnitType(prey), 1, fx.from(order === 'attack' ? 21 : 19.4), fx.from(16), 0);
    for (let k = 0; k < 200 && !sim.canFocus(a, b); k++) sim.tick();
    const tracker = new ContactTracker(sim);
    if (order === 'attack') sim.queueCommand({ kind: 'attack', ids: [a], target: b });
    else sim.queueCommand({ kind: 'attackMove', ids: [a], x: fx.from(30), y: fx.from(16) });
    for (let t = 0; t < 200; t++) {
      sim.tick();
      tracker.sample();
    }
    return refusalsOf(tracker);
  }

  it('a halt to fire refused inside a parked hull is a `halt`, and it got clear', () => {
    const got = armed('attackMove');
    expect(got.map((r) => [r.unit, r.kind, r.inside, r.open])).toEqual([['probe_gunner', 'halt', false, false]]);
    // From 0.4 tile past the parked hull's centre to clear of it at 2: measured from where it stood, though this is
    // the first tick the probe has seen it.
    expect(got[0].tiles).toBeGreaterThan(1);
    expect(got[0].tiles).toBeLessThan(2.5);
  });

  it('the hold of an attack order refused inside a parked hull is a `hold`, not the end of a leg', () => {
    const got = armed('attack');
    expect(got.map((r) => [r.unit, r.kind, r.inside, r.open])).toEqual([['probe_gunner', 'hold', false, false]]);
  });

  it('the report counts each kind, lists vehicle types under it, and leaves the hold row out when there is none', () => {
    const r = (unit: string, kind: Refusal['kind'], ticks: number, tiles: number, inside = false): Refusal => ({ unit, id: 0, tick: 1, kind, ticks, tiles, inside, intoEnd: false, open: false });
    const game = (refusals: Refusal[] | undefined): GameRecord => ({ ...watched(15.5, { ticks: 1 }).record('g', 'spec'), refusals });
    expect(refusalReport([game(undefined)]), 'a sim without the rule').toEqual([]);
    const two = refusalReport([game([r('tank', 'halt', 20, 1), r('tank', 'halt', 40, 3), r('jeep', 'halt', 120, 5, true), r('tank', 'end', 10, 0.5)])]);
    expect(two[0]).toBe('stops the pass-through rule refused: 4 (a halt to fire 3, the end of a leg 1, the hold of an attack order 0)');
    expect(two.some((l) => l.includes('attack order hold'))).toBe(false);
    const cells = (line: string | undefined): string[] => (line ?? '').trim().split(/\s+/);
    // "a halt to fire": n 3, clear 2, inside 1, into end 0, open 0, then seconds p50 p90 max and tiles p50 p90 p99 max.
    expect(cells(two.find((l) => l.trim().startsWith('a halt to fire'))).slice(4)).toEqual(['3', '2', '1', '0', '0', '2.0', '6.0', '6.0', '3.0', '5.0', '5.0', '5.0']);
    expect(cells(two.find((l) => l.trim().startsWith('tank')))).toEqual(['tank', '2', '2', '0', '0', '0', '1.0', '2.0', '2.0', '1.0', '3.0', '3.0', '3.0']);
    const three = refusalReport([game([r('tank', 'hold', 12, 0.8)])]);
    expect(three[0]).toContain('the hold of an attack order 1');
    expect(cells(three.find((l) => l.trim().startsWith('an attack order hold'))).slice(4, 6)).toEqual(['1', '1']);
  });
});

describe('a vehicle already inside a parked one still gets out (GH-2962)', () => {
  // Traced in qasr_liwan_2_foothold, seed 10: two parked carriers turned into each other on their formation facing
  // (today's sim does that too), then the Namer was ordered off. The Eitan covers its goal, so it was held: it backed to
  // the map edge and every order since ended where it stood, inside. Today it drives out and arrives.
  it('a Namer 0.16 inside a parked Eitan reaches the point it is ordered to, clear of it', () => {
    const types = units as unknown as Record<string, UnitTypeJson>;
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const namer = sim.spawn(sim.addUnitType(types.ifv_namer), 0, fx.from(7.02), fx.from(0.5), Math.round(0.166 * ONE));
    const eitan = sim.spawn(sim.addUnitType(types.apc_eitan), 0, fx.from(7.5), fx.from(2.5), Math.round(0.141 * ONE));
    expect(hullDepth(sim, namer, eitan)).toBeGreaterThan(0.1);
    sim.queueCommand({ kind: 'move', ids: [namer], x: fx.from(5.5), y: fx.from(2.5) });
    let ticks = 0;
    do {
      sim.tick();
      ticks++;
    } while (sim.state.moving[namer] === 1 && ticks < 1200);
    expect(Math.hypot(sim.state.posX[namer] / ONE - 5.5, sim.state.posY[namer] / ONE - 2.5)).toBeLessThan(0.3);
    expect(hullDepth(sim, namer, eitan)).toBeLessThanOrEqual(0);
  });
});
