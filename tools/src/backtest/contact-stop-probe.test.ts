// The GH-2962 probe's INSTRUMENT, on literal fixtures: what it counts and what it does not. It asserts nothing about
// how often the fault happens in play; the probe prints that.
import { describe, expect, it } from 'vitest';
import { ONE, Sim, fx, type UnitTypeJson } from '@lions/sim';
import { ContactTracker, isolatedCase, report, type GameRecord, type Stop, isolatedLine } from './contact-stop-probe';

const hull = (id: string, speed: number): UnitTypeJson => ({
  id,
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: speed, turn_rate_deg_s: 90, footprint: { half_length_tiles: 1.0, half_width_tiles: 0.5 } },
  sensors: { optics: 1, sight_tiles: 2, signature: 1 },
});

/** A mover at x 6 ordered to `goalX` past (or short of) a parked friendly at x 14, watched for `ticks`. */
function watched(goalX: number, opts: { speed?: number; moverX?: number; disable?: boolean; walled?: boolean; ticks?: number; parkedFacing?: number; parkedSide?: number } = {}) {
  const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
  const mover = sim.addUnitType(hull('probe_mover', opts.speed ?? 3));
  const parked = sim.addUnitType(hull('probe_parked', 3));
  const a = sim.spawn(mover, 0, fx.from(opts.moverX ?? 6), fx.from(16), 0);
  sim.spawn(parked, opts.parkedSide ?? 0, fx.from(14), fx.from(16), opts.parkedFacing ?? 0);
  // Rock along both sides of the lane beside the parked hull: no way round, so the stop is on the near side.
  if (opts.walled === true) for (let x = 11; x <= 17; x++) for (const y of [15, 17]) sim.setBlocked(x, y, true);
  const tracker = new ContactTracker(sim);
  sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(goalX), y: fx.from(16) });
  for (let t = 0; t < (opts.ticks ?? 400); t++) {
    sim.tick();
    if (opts.disable === true && t === 0) sim.state.mobilityKilled[a] = 1;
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
    const t = watched(15.2, { moverX: 14.5, ticks: 60 });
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

describe('the report (GH-2962)', () => {
  const stop = (over: Partial<Stop>): Stop => ({ unit: 'a', id: 1, side: 0, short: 4, past: true, cls: 'beyond', blocker: 'hull', friendly: true, attackMove: false, ordered: false, ...over });
  const stall = (why: 'fighting' | 'other') => ({ unit: 'a', why, id: 1, tick: 0, sepWait: 0, x: 0, y: 0, gx: 0, gy: 0 });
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
      stalls: [stall('fighting'), stall('other')],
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
      'stalls (ordered, still 10 s beside a stationary hull): 2',
      'other: 1',
      'fighting: 1',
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
