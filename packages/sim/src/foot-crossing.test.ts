// Two teams on foot on crossing courses pass through each other (GH-3293; spec
// docs/superpowers/specs/2026-11-15-unit-spacing-design.md, "Crossing courses"). The sim imports no data, so every type
// here is a TEST-ONLY literal and every expected number is a literal with its arithmetic beside it. Raw Q16.16
// throughout: 65536 is one tile. A team of radius 0.45 is 29491 raw, so two of them touch at 58982 raw (0.9 tile).
import { describe, expect, it } from 'vitest';
import { fx, type Fx } from './fixed';
import { BRACE_KNEELING, BRACE_NONE, Sim, type UnitTypeJson } from './sim';
import { forkWitnessSeries } from './snapshot-witness';

const SENSORS = { optics: 1, sight_tiles: 2, signature: 1 };
const SOFT = { hp: 400, armor: { front: 10, side: 10, rear: 10 } };
const ROUND = { half_length_tiles: 0.45, half_width_tiles: 0.45 };
/** An unarmed foot team, a circle of radius 0.45, 1 tile/s: it never stops to fire. */
const TEAM: UnitTypeJson = { id: 'fc_team', role: 'infantry', hull: SOFT, mobility: { speed_tiles_s: 1, footprint: ROUND }, sensors: SENSORS };
/** The same body with a rifle: it stops and gets down to fire (the default for an armed unit on foot). */
const rifles = (speed: number): UnitTypeJson => ({
  id: `fc_rifles_${speed}`,
  role: 'infantry',
  hull: { hp: 100000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: speed, footprint: ROUND },
  sensors: { optics: 1, sight_tiles: 14, signature: 0.6 },
  weapons: [
    { id: 'rifle', type: 'small_arms', range_tiles: 10, effective_range_tiles: 6, accuracy: 0.6, penetration: 8, damage: 1, suppression: 0, rof_per_min: 300 },
  ],
});
/** Something to shoot at that shoots at nothing and does not die. */
const POST: UnitTypeJson = {
  id: 'fc_post',
  role: 'support',
  hull: { hp: 1000000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 1, signature: 1 },
};
/** A round-bodied VEHICLE (a motorcycle team): the same circle, on wheels. */
const MOTO: UnitTypeJson = { id: 'fc_moto', role: 'technical', hull: SOFT, mobility: { speed_tiles_s: 1, wheeled: true, footprint: ROUND }, sensors: SENSORS };
/** A 2 x 1 tile hull. */
const HULL: UnitTypeJson = {
  id: 'fc_hull',
  role: 'apc',
  hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 1, turn_rate_deg_s: 90, footprint: { half_length_tiles: 1.0, half_width_tiles: 0.5 } },
  sensors: SENSORS,
};

const EAST = 0;
const SOUTH = 16384; // a quarter turn: +y
const CONTACT = 58982; // 2 x 29491
const PASS_TICKS = 120; // six seconds: the longest a pass puts a stop off (SEP_THRU_TICKS, written out)
const PASS_OVER = 255; // a pass that ran out (SEP_THRU_HELD, written out)
interface Internals {
  moving: Uint8Array;
  attackMove: Uint8Array;
  engaging: Uint8Array;
  pinned: Uint8Array;
  routed: Uint8Array;
  brace: Uint8Array;
  goalX: Int32Array;
  goalY: Int32Array;
  sepWait: Uint8Array;
  sepThru: Uint8Array;
  sepHitStationary: boolean;
  sepThruLive: boolean;
  fieldRef: Int32Array;
  fields: { dirs: Uint8Array }[];
  fmDuty: Uint8Array;
  buildSepGrid(): void;
  sepAgePasses(): void;
  sepPassOwed(i: number): boolean;
  sepHaltRefused(i: number): boolean;
  sepBlockedBy(i: number, px: Fx, py: Fx, nx: Fx, ny: Fx): number;
}
const raw = (sim: Sim): Internals => sim as unknown as Internals;
const f = fx.from;
function go(sim: Sim, id: number, x: number, y: number): void {
  sim.queueCommand({ kind: 'move', ids: [id], x: f(x), y: f(y), exact: true });
}
/** Centre distance, raw: the test's own measure. */
function dist(sim: Sim, a: number, b: number): Fx {
  const dx = sim.state.posX[a] - sim.state.posX[b];
  const dy = sim.state.posY[a] - sim.state.posY[b];
  return fx.sqrt(fx.mul(dx, dx) + fx.mul(dy, dy));
}

/** Two teams whose roads cross at right angles at (14.5, 14.5), six tiles (six seconds) from each. `first` is spawned
 *  first, so it has the lower id and is handled first every tick. `orders` says which of the two is sent. */
function crossing(first: 'east' | 'south', orders: 'both' | 'east' | 'south'): { sim: Sim; east: number; south: number } {
  const sim = new Sim({ seed: 7, width: 32, height: 32, capacity: 8 });
  const t = sim.addUnitType(TEAM);
  let east: number;
  let south: number;
  if (first === 'east') {
    east = sim.spawn(t, 0, f(8.5), f(14.5), EAST);
    south = sim.spawn(t, 0, f(14.5), f(8.5), SOUTH);
  } else {
    south = sim.spawn(t, 0, f(14.5), f(8.5), SOUTH);
    east = sim.spawn(t, 0, f(8.5), f(14.5), EAST);
  }
  if (orders !== 'south') go(sim, east, 20.5, 14.5);
  if (orders !== 'east') go(sim, south, 14.5, 20.5);
  return { sim, east, south };
}

describe('two teams on foot whose roads cross at right angles (GH-3293)', () => {
  it('each walks tick for tick as it would with the other standing far away; they are inside each other on the way; no random number is drawn', () => {
    const w = crossing('east', 'both');
    const e = crossing('east', 'east');
    const s = crossing('east', 'south');
    let nearest = 1 << 30;
    let marked = 0;
    for (let t = 1; t <= 260; t++) {
      w.sim.tick();
      e.sim.tick();
      s.sim.tick();
      expect(w.sim.state.posX[w.east], `east x, tick ${t}`).toBe(e.sim.state.posX[e.east]);
      expect(w.sim.state.posY[w.east], `east y, tick ${t}`).toBe(e.sim.state.posY[e.east]);
      expect(w.sim.state.posX[w.south], `south x, tick ${t}`).toBe(s.sim.state.posX[s.south]);
      expect(w.sim.state.posY[w.south], `south y, tick ${t}`).toBe(s.sim.state.posY[s.south]);
      expect(raw(w.sim).sepWait[w.east], `tick ${t}`).toBe(0);
      expect(raw(w.sim).sepWait[w.south], `tick ${t}`).toBe(0);
      nearest = Math.min(nearest, dist(w.sim, w.east, w.south));
      // Both are in the pass on the same ticks, whichever is handled first.
      expect(raw(w.sim).sepThru[w.east] !== 0, `tick ${t}`).toBe(raw(w.sim).sepThru[w.south] !== 0);
      if (raw(w.sim).sepThru[w.east] !== 0) marked++;
    }
    // Both are on the crossing at the same tick: the centres come within a tenth of a tile (6554 raw).
    expect(nearest).toBeLessThan(6554);
    expect(w.sim.state.posX[w.east]).toBe(f(20.5));
    expect(w.sim.state.posY[w.south]).toBe(f(20.5));
    // They were in a pass for about as long as they overlapped: 0.9 tile each way of the crossing at a closing speed
    // of 1.41 tile/s is 1.27 s, 25 ticks. And the pass is over: nothing is owed.
    expect(marked).toBeGreaterThanOrEqual(22);
    expect(marked).toBeLessThanOrEqual(28);
    expect(raw(w.sim).sepThru[w.east]).toBe(0);
    expect(raw(w.sim).sepThru[w.south]).toBe(0);
    // No draw: each team's stream gives the number it gives in the world where it walked alone.
    expect(w.sim.rng.nextU32(w.east)).toBe(e.sim.rng.nextU32(e.east));
    expect(w.sim.rng.nextU32(w.south)).toBe(s.sim.rng.nextU32(s.south));
  });

  it('the pass is state: it is in the hash', () => {
    const a = crossing('east', 'both');
    const b = crossing('east', 'both');
    for (let t = 1; t <= 125; t++) {
      a.sim.tick();
      b.sim.tick();
    }
    // Tick 125 is five ticks past the middle of the crossing (tick 120): both are in the pass.
    expect(raw(a.sim).sepThru[a.east]).toBeGreaterThan(1);
    expect(a.sim.hash()).toBe(b.sim.hash());
    raw(b.sim).sepThru[b.east]--;
    expect(a.sim.hash()).not.toBe(b.sim.hash());
  });

  it('whichever of the two is handled first, each walks the same road and is in the pass on the same ticks', () => {
    const p = crossing('east', 'both');
    const q = crossing('south', 'both');
    for (let t = 1; t <= 260; t++) {
      p.sim.tick();
      q.sim.tick();
      expect(p.sim.state.posX[p.east], `tick ${t}`).toBe(q.sim.state.posX[q.east]);
      expect(p.sim.state.posY[p.east], `tick ${t}`).toBe(q.sim.state.posY[q.east]);
      expect(p.sim.state.posX[p.south], `tick ${t}`).toBe(q.sim.state.posX[q.south]);
      expect(p.sim.state.posY[p.south], `tick ${t}`).toBe(q.sim.state.posY[q.south]);
      expect(raw(p.sim).sepThru[p.east], `tick ${t}`).toBe(raw(q.sim).sepThru[q.east]);
      expect(raw(p.sim).sepThru[p.south], `tick ${t}`).toBe(raw(q.sim).sepThru[q.south]);
    }
    expect(p.sim.state.posX[p.east]).toBe(f(20.5));
  });
});

/**
 * One step asked of the rule directly. `a` stands at (20, 20); `b` is at (21, 20), a tenth of a tile clear of it, and
 * is asked for a step west to (20.8, 20): 0.8 from a, inside contact (0.9) and nearer than the 1.0 it began at, so `a`
 * blocks it unless the pair is crossing. Both are made walkers by hand: an order, and a goal `aTo` / `bTo` tiles from
 * where each stands, so that vector is its course (within three tiles it is the course exactly; beyond, each axis is
 * cut to three). `before` runs before the tick's grid is built, `after` between the grid and the question.
 */
function step(opts: {
  aType?: UnitTypeJson;
  bType?: UnitTypeJson;
  aTo: [number, number];
  bTo: [number, number];
  before?: (r: Internals, a: number, b: number) => void;
  after?: (r: Internals, a: number, b: number) => void;
  /** b's side (a is side 0). */
  bSide?: number;
  /** Count the tick's passes after the grid is built, as `stepMovement` does when any pass is live. */
  age?: boolean;
}): { blockedBy: number; stationary: boolean; a: number; b: number; r: Internals } {
  const sim = new Sim({ seed: 3, width: 48, height: 48, capacity: 8 });
  const aType = opts.aType ?? TEAM;
  const bType = opts.bType ?? TEAM;
  const ta = sim.addUnitType(aType);
  const tb = bType === aType ? ta : sim.addUnitType(bType);
  const a = sim.spawn(ta, 0, f(20), f(20), EAST);
  const b = sim.spawn(tb, opts.bSide ?? 0, f(21), f(20), EAST);
  const r = raw(sim);
  r.moving[a] = 1;
  r.goalX[a] = f(20 + opts.aTo[0]);
  r.goalY[a] = f(20 + opts.aTo[1]);
  r.moving[b] = 1;
  r.goalX[b] = f(21 + opts.bTo[0]);
  r.goalY[b] = f(20 + opts.bTo[1]);
  opts.before?.(r, a, b);
  r.buildSepGrid();
  if (opts.age) r.sepAgePasses();
  opts.after?.(r, a, b);
  const blockedBy = r.sepBlockedBy(b, f(21), f(20), f(20.8), f(20));
  return { blockedBy, stationary: r.sepHitStationary, a, b, r };
}

describe('what counts as crossing (GH-3293)', () => {
  it('courses a right angle apart cross, and both teams are then in a pass; the same step is blocked when the two walk the same way', () => {
    // a walks south, b walks west: 90 degrees.
    const cross = step({ aTo: [0, 10], bTo: [-10, 0] });
    expect(cross.blockedBy).toBe(-1);
    expect(cross.r.sepThru[cross.a]).toBe(1);
    expect(cross.r.sepThru[cross.b]).toBe(1);
    // Both walk west, b a little south of west (17.6 degrees off): b closes on a from behind and is held off it, a mover.
    const same = step({ aTo: [-10, 0], bTo: [-10, 0.95] });
    expect(same.blockedBy).toBe(same.a);
    expect(same.stationary).toBe(false);
    expect(same.r.sepThru[same.a]).toBe(0);
    expect(same.r.sepThru[same.b]).toBe(0);
  });

  it('exactly 45 degrees apart is not crossing; more is, and so is head-on', () => {
    // b walks west, (-3, 0) once cut to three tiles. a walks (-3, 3): cos^2 = 9^2 / (18 x 9) = 1/2 exactly, 45 degrees.
    const at45 = step({ aTo: [-10, 10], bTo: [-10, 0] });
    expect(at45.blockedBy).toBe(at45.a);
    // a walks (-2, 3): cos^2 = 6^2 / (13 x 9) = 0.31, 56.3 degrees.
    expect(step({ aTo: [-2, 3], bTo: [-10, 0] }).blockedBy).toBe(-1);
    // a walks (-3, 2): cos^2 = 9^2 / (13 x 9) = 0.69, 33.7 degrees.
    const at34 = step({ aTo: [-3, 2], bTo: [-10, 0] });
    expect(at34.blockedBy).toBe(at34.a);
    // a walks east, into b: 180 degrees.
    expect(step({ aTo: [10, 0], bTo: [-10, 0] }).blockedBy).toBe(-1);
  });

  it('the same answers a few steps from the end of a walk, where the course is a short vector', () => {
    // a's walk ends 0.0036 tile on (236 raw: its square is below one raw unit, so read as it stands the vector would
    // have no length): (-0.002, 0.003), 56.3 degrees from b's west, and (-0.003, 0.002), 33.7 degrees. b's walk is
    // long, so the two places are nine tiles apart.
    expect(step({ aTo: [-0.002, 0.003], bTo: [-10, 0] }).blockedBy).toBe(-1);
    const short34 = step({ aTo: [-0.003, 0.002], bTo: [-10, 0] });
    expect(short34.blockedBy).toBe(short34.a);
  });

  it('never a standing team, whichever way it would go: idle, halted to fire, gone to ground, routed or down on a knee', () => {
    const cases: [string, (r: Internals, a: number) => void][] = [
      ['idle', (r, a) => (r.moving[a] = 0)],
      ['halted to fire', (r, a) => ((r.attackMove[a] = 1), (r.engaging[a] = 1))],
      ['gone to ground', (r, a) => (r.pinned[a] = 1)],
      ['routed', (r, a) => (r.routed[a] = 1)],
      ['on a knee', (r, a) => (r.brace[a] = BRACE_KNEELING)],
    ];
    for (const [name, set] of cases) {
      const got = step({ aTo: [0, 10], bTo: [-10, 0], before: (r, a) => set(r, a) });
      expect(got.blockedBy, name).toBe(got.a);
      expect(got.stationary, name).toBe(true);
      expect(got.r.sepThru[got.b], name).toBe(0);
    }
    // And the team asking: gone to ground itself (it creeps), it is held off a walker as it is off anyone.
    const creeping = step({ aTo: [0, 10], bTo: [-10, 0], before: (r, _a, b) => (r.pinned[b] = 1) });
    expect(creeping.blockedBy).toBe(creeping.a);
  });

  it('a team finishing its pass before it stops to fire still counts as walking; one whose pass ran out does not', () => {
    const halted = (r: Internals, a: number, mark: number): void => {
      r.attackMove[a] = 1;
      r.engaging[a] = 1;
      r.sepThru[a] = mark;
    };
    expect(step({ aTo: [0, 10], bTo: [-10, 0], before: (r, a) => halted(r, a, 2) }).blockedBy).toBe(-1);
    const over = step({ aTo: [0, 10], bTo: [-10, 0], before: (r, a) => halted(r, a, PASS_OVER) });
    expect(over.blockedBy).toBe(over.a);
    expect(over.stationary).toBe(true);
  });

  it('never a vehicle: a round-bodied one and a hull hold a team off as before, and a round-bodied one is held off a team', () => {
    const moto = step({ aType: MOTO, aTo: [0, 10], bTo: [-10, 0] });
    expect(moto.blockedBy).toBe(moto.a);
    const motoStepping = step({ bType: MOTO, aTo: [0, 10], bTo: [-10, 0] });
    expect(motoStepping.blockedBy).toBe(motoStepping.a);
    const hull = step({ aType: HULL, aTo: [0, 10], bTo: [-10, 0] });
    expect(hull.blockedBy).toBe(hull.a);
    for (const got of [moto, motoStepping, hull]) {
      expect(got.r.sepThru[got.a]).toBe(0);
      expect(got.r.sepThru[got.b]).toBe(0);
    }
  });

  it('bound for the same place they do not cross: goals nearer than the two bodies touch', () => {
    // a bound for (20.4, 20.4), course (0.4, 0.4); b for (20.6, 20.4), course (-0.4, 0.4). A right angle apart, and the
    // two places 0.2 tile apart: one of them cannot stand on its own without being inside the other.
    const meet = step({ aTo: [0.4, 0.4], bTo: [-0.4, 0.4] });
    expect(meet.blockedBy).toBe(meet.a);
    // Roads that swap sides: a bound for (20.95, 20.3), course (0.95, 0.3); b for a place `gap` west of that, course
    // (-0.85, 0.3) at a gap of 0.9: 145 degrees apart. Exactly touching (58982 raw) is two places; one raw unit less is one.
    const swap = (gap: number): ReturnType<typeof step> =>
      step({ aTo: [0.95, 0.3], bTo: [0, 0.3], before: (r, a, b) => (r.goalX[b] = r.goalX[a] - gap) });
    expect(swap(CONTACT).blockedBy).toBe(-1);
    const one = swap(CONTACT - 1);
    expect(one.blockedBy).toBe(one.a);
  });

  it('the answer is the one the top of the tick gave: a team that ended its walk earlier in the same tick is still passed, and from the next tick is a standing team', () => {
    // The grid is built with a walking; then a stops, as a lower id that reached its goal this tick has by the time
    // b is handled. b's answer is the one a would have had about b.
    expect(step({ aTo: [0, 10], bTo: [-10, 0], after: (r, a) => (r.moving[a] = 0) }).blockedBy).toBe(-1);
    const next = step({ aTo: [0, 10], bTo: [-10, 0], before: (r, a) => (r.moving[a] = 0) });
    expect(next.blockedBy).toBe(next.a);
    // The place too: a team given b's own goal after the grid was built (a new leg begun earlier in the tick) is
    // still passed this tick, and from the next is bound for the same place.
    const sameGoal = (r: Internals, a: number, b: number): void => {
      r.goalX[a] = r.goalX[b];
      r.goalY[a] = r.goalY[b];
    };
    expect(step({ aTo: [0, 10], bTo: [-10, 0], after: sameGoal }).blockedBy).toBe(-1);
    const nextGoal = step({ aTo: [0, 10], bTo: [-10, 0], before: sameGoal });
    expect(nextGoal.blockedBy).toBe(nextGoal.a);
    // Each axis on its own: head-on along one row (the two goals differ in x alone), and up and down one column
    // (a bound for (20, 30), b for (20, 10): they differ in y alone).
    expect(step({ aTo: [10, 0], bTo: [-10, 0], after: sameGoal }).blockedBy).toBe(-1);
    expect(step({ aTo: [0, 10], bTo: [-1, -10], after: sameGoal }).blockedBy).toBe(-1);
  });

  it('a team following a flow field round a wall: its course is the field\'s direction where it stands, not the line to its goal', () => {
    // A wall down x = 19 from y = 12 to the south edge. a at (20.5, 20.5) is sent west to (14.5, 20.5): the line to its
    // goal is west, through the wall, and its field leads it north along the wall to the open ground above y = 12.
    const sim = new Sim({ seed: 3, width: 48, height: 48, capacity: 8 });
    const t = sim.addUnitType(TEAM);
    for (let y = 12; y < 48; y++) sim.setBlocked(19, y, true);
    const a = sim.spawn(t, 0, f(20.5), f(20.5), EAST);
    const b = sim.spawn(t, 0, f(21.5), f(20.5), EAST);
    go(sim, a, 14.5, 20.5);
    sim.tick();
    const r = raw(sim);
    // It took one step north: 3277 raw (1 tile/s x the 0.05 s tick).
    expect(sim.state.posX[a]).toBe(f(20.5));
    expect(sim.state.posY[a]).toBe(f(20.5) - 3277);
    expect(r.fieldRef[a]).toBeGreaterThanOrEqual(0);
    const ask = (bx: number, by: number): number => {
      r.moving[b] = 1;
      r.goalX[b] = f(bx);
      r.goalY[b] = f(by);
      r.buildSepGrid();
      // b, a tile east of where a began, is asked for a step to 0.8 from a: inside contact, and nearer.
      return r.sepBlockedBy(b, f(21.5), f(20.5), sim.state.posX[a] + f(0.8), sim.state.posY[a]);
    };
    // b bound north, as a's field goes: the same way, so a holds it off. (By the line to a's goal, west, the two
    // would be a right angle apart.)
    expect(ask(21.5, 10.5)).toBe(a);
    // b bound east: a right angle from north. They cross.
    expect(ask(31.5, 20.5)).toBe(-1);
  });
});

describe('when a pass is over (GH-3293)', () => {
  it('touching is apart: a team exactly touching another is in no pass any more; one raw unit nearer it still is, and counts a tick', () => {
    const aged = (gap: number): number[] => {
      const sim = new Sim({ seed: 3, width: 48, height: 48, capacity: 8 });
      const t = sim.addUnitType(TEAM);
      const a = sim.spawn(t, 0, f(20), f(20), EAST);
      const b = sim.spawn(t, 0, f(20) + gap, f(20), EAST);
      const r = raw(sim);
      r.sepThru[a] = 5;
      r.sepThru[b] = 7;
      r.buildSepGrid();
      r.sepAgePasses();
      return [r.sepThru[a], r.sepThru[b]];
    };
    expect(aged(CONTACT)).toEqual([0, 0]);
    expect(aged(CONTACT - 1)).toEqual([6, 8]);
    // And the count ends at a hundred and twenty: the tick after is a pass that ran out.
    const sim = new Sim({ seed: 3, width: 48, height: 48, capacity: 8 });
    const t = sim.addUnitType(TEAM);
    const a = sim.spawn(t, 0, f(20), f(20), EAST);
    sim.spawn(t, 0, f(20.5), f(20), EAST);
    const r = raw(sim);
    r.sepThru[a] = PASS_TICKS - 1;
    r.buildSepGrid();
    r.sepAgePasses();
    expect(r.sepThru[a]).toBe(PASS_TICKS);
    r.sepAgePasses();
    expect(r.sepThru[a]).toBe(PASS_OVER);
    r.sepAgePasses();
    expect(r.sepThru[a]).toBe(PASS_OVER);
  });
});

/**
 * Two rifle teams sent across each other on an attack-move, and a target that appears while they are inside each other:
 * each wants to stop and get down at once. `speed` is tiles a second; they start `lead` tiles short of the crossing at
 * (14.5, 14.5). The post is put 4.2 tiles from the crossing, inside the rifles' effective range (6), on the tick
 * `postAt` (a tick number, or the first tick the two are in a pass). `sent` says which of the two is ordered. `pin` is
 * suppression put on both on the tick after the post: an amount of 1.0 lands on this type as 0.744 (48784 raw), over the
 * 0.70 that sends a team to ground, and decays to the 0.45 that lets it up in 67 ticks (0.744 x 0.99253^67 = 0.45).
 */
interface Fight {
  sim: Sim;
  east: number;
  south: number;
  /** The tick the post was spawned on, 0 if never. */
  postTick: number;
  /** Per team: the first tick after the post it was no longer upright (BRACE_NONE), 0 if never; and the distance between the two then. */
  dropTick: [number, number];
  dropDist: [number, number];
  /** The first tick both were in a pass, 0 if never. */
  passTick: number;
  /** Index = tick: the distance between the two at the end of it. */
  dists: number[];
  /** Ticks on which both were gone to ground. */
  bothPinned: number;
}
function fight(opts: { speed: number; lead: number; sent: 'both' | 'east' | 'south'; postAt: number | 'pass'; pin?: number; ticks: number }): Fight {
  const sim = new Sim({ seed: 11, width: 32, height: 32, capacity: 8 });
  const t = sim.addUnitType(rifles(opts.speed));
  const pt = sim.addUnitType(POST);
  const east = sim.spawn(t, 0, f(14.5 - opts.lead), f(14.5), EAST);
  const south = sim.spawn(t, 0, f(14.5), f(14.5 - opts.lead), SOUTH);
  const ids = opts.sent === 'both' ? [east, south] : opts.sent === 'east' ? [east] : [south];
  for (const id of ids) {
    const x = id === east ? 14.5 + opts.lead : 14.5;
    const y = id === east ? 14.5 : 14.5 + opts.lead;
    sim.queueCommand({ kind: 'attackMove', ids: [id], x: f(x), y: f(y) });
  }
  const out: Fight = { sim, east, south, postTick: 0, dropTick: [0, 0], dropDist: [0, 0], passTick: 0, dists: [0], bothPinned: 0 };
  const r = raw(sim);
  for (let tick = 1; tick <= opts.ticks; tick++) {
    if (opts.pin !== undefined && out.postTick > 0 && tick === out.postTick + 1) {
      sim.debugSuppress(east, f(opts.pin));
      sim.debugSuppress(south, f(opts.pin));
    }
    sim.tick();
    out.dists.push(dist(sim, east, south));
    if (out.passTick === 0 && r.sepThru[east] !== 0 && r.sepThru[south] !== 0) out.passTick = tick;
    if (r.pinned[east] === 1 && r.pinned[south] === 1) out.bothPinned++;
    [east, south].forEach((id, k) => {
      if (out.dropTick[k] === 0 && out.postTick > 0 && r.moving[id] === 1 && r.brace[id] !== BRACE_NONE) {
        out.dropTick[k] = tick;
        out.dropDist[k] = out.dists[tick];
      }
    });
    const due = opts.postAt === 'pass' ? out.passTick === tick : opts.postAt === tick;
    if (due && out.postTick === 0) {
      sim.spawn(pt, 1, f(17.5), f(17.5), EAST);
      out.postTick = tick;
    }
  }
  return out;
}

describe('two passing teams that both want to stop while they overlap get clear of each other first (GH-3293)', () => {
  it('a target appears in mid-pass: neither gets down until the two are apart, and both then do', () => {
    const pair = fight({ speed: 1, lead: 4, sent: 'both', postAt: 'pass', ticks: 200 });
    expect(pair.passTick).toBeGreaterThan(0);
    // The controls: each alone, the post on the same tick. It is no longer upright within a second of the post (it
    // is seen, then picked, then in the fight).
    const e = fight({ speed: 1, lead: 4, sent: 'east', postAt: pair.postTick, ticks: 200 });
    const s = fight({ speed: 1, lead: 4, sent: 'south', postAt: pair.postTick, ticks: 200 });
    expect(e.dropTick[0]).toBeGreaterThan(pair.postTick);
    expect(e.dropTick[0]).toBeLessThan(pair.postTick + 20);
    expect(s.dropTick[1]).toBe(e.dropTick[0]);
    // In the pair, on the tick each would have got down alone, the two are still inside each other.
    expect(pair.dists[e.dropTick[0]]).toBeLessThan(CONTACT);
    // Each gets down later than it would alone, clear of the other, and well inside the six seconds.
    for (const k of [0, 1]) {
      expect(pair.dropTick[k], `team ${k}`).toBeGreaterThan(e.dropTick[0]);
      expect(pair.dropTick[k], `team ${k}`).toBeLessThan(pair.passTick + PASS_TICKS);
      expect(pair.dropDist[k], `team ${k}`).toBeGreaterThanOrEqual(CONTACT);
    }
    // And they stay apart, on a knee, for as long as the target stands.
    expect(raw(pair.sim).brace[pair.east]).toBe(BRACE_KNEELING);
    expect(raw(pair.sim).brace[pair.south]).toBe(BRACE_KNEELING);
    expect(pair.dists[200]).toBeGreaterThanOrEqual(CONTACT);
  });

  it('the slowest armed teams at a right angle need more than two seconds, and get them: 57 ticks inside each other, then clear, then down', () => {
    // 0.45 tile/s each (the slowest armed team on foot): closing at 0.45 x 1.414 = 0.636 tile/s, they are inside each
    // other for 1.8 / 0.636 = 2.83 s, 57 ticks. A two-second limit would put them down on top of each other.
    const pair = fight({ speed: 0.45, lead: 4, sent: 'both', postAt: 'pass', ticks: 400 });
    expect(pair.passTick).toBeGreaterThan(0);
    let inside = 0;
    for (let t = pair.passTick; t <= 400; t++) if (pair.dists[t] < CONTACT) inside++;
    expect(inside).toBeGreaterThanOrEqual(55);
    expect(inside).toBeLessThanOrEqual(59);
    for (const k of [0, 1]) {
      expect(pair.dropTick[k], `team ${k}`).toBeGreaterThan(pair.passTick + 40);
      expect(pair.dropTick[k], `team ${k}`).toBeLessThan(pair.passTick + PASS_TICKS);
      expect(pair.dropDist[k], `team ${k}`).toBeGreaterThanOrEqual(CONTACT);
    }
    expect(pair.dists[400]).toBeGreaterThanOrEqual(CONTACT);
  });

  it('six seconds at most: teams still inside each other when the pass runs out get down where they are', () => {
    // 0.1 tile/s each: closing at 0.14 tile/s, they are inside each other for 1.8 / 0.14 = 12.7 s, 254 ticks.
    const pair = fight({ speed: 0.1, lead: 1, sent: 'both', postAt: 'pass', ticks: 300 });
    expect(pair.passTick).toBeGreaterThan(0);
    // The pass begins in the movement of tick `passTick`. The kneel is asked before the movement of each tick, so it is
    // put off on ticks passTick + 1 to passTick + 120, and happens on passTick + 121.
    expect(pair.dropTick).toEqual([pair.passTick + PASS_TICKS + 1, pair.passTick + PASS_TICKS + 1]);
    expect(pair.dropDist[0]).toBeLessThan(CONTACT);
    expect(raw(pair.sim).sepThru[pair.east]).toBe(PASS_OVER);
    expect(raw(pair.sim).sepThru[pair.south]).toBe(PASS_OVER);
  });

  it('a pass that ran out stays run out until the team is clear of the other, and is not begun again', () => {
    // The same slow teams and no target: a plain walk through each other, 254 ticks long.
    const pair = fight({ speed: 0.1, lead: 1, sent: 'both', postAt: 0, ticks: 0 });
    const r = raw(pair.sim);
    let began = 0;
    let over = 0;
    let after = 0;
    for (let tick = 1; tick <= 460; tick++) {
      pair.sim.tick();
      const p = r.sepThru[pair.east];
      expect(r.sepThru[pair.south], `tick ${tick}`).toBe(p);
      if (p !== 0 && began === 0) began = tick;
      if (p === PASS_OVER) over++;
      else if (over > 0) {
        // Once it has run out the only thing it becomes is nothing, when the two are apart.
        expect(p, `tick ${tick}`).toBe(0);
        expect(dist(pair.sim, pair.east, pair.south), `tick ${tick}`).toBeGreaterThanOrEqual(CONTACT);
        after++;
      } else if (began > 0) expect(p, `tick ${tick}`).toBe(tick - began + 1); // 1 on the tick it begins, then one a tick
    }
    // Began to ran-out is 120 ticks; ran-out to clear is the rest of the 254 (the count is read off the run: 128 to 140).
    expect(over).toBeGreaterThanOrEqual(128);
    expect(over).toBeLessThanOrEqual(140);
    expect(after).toBeGreaterThan(20);
    expect(pair.sim.state.posX[pair.east]).toBe(f(15.5));
    expect(pair.sim.state.posY[pair.south]).toBe(f(15.5));
  });

  it('both gone to ground in mid-pass, for longer than the six seconds: when they can get up they get clear first, then down', () => {
    const pair = fight({ speed: 1, lead: 4, sent: 'both', postAt: 'pass', pin: 1.6, ticks: 400 });
    expect(pair.passTick).toBeGreaterThan(0);
    // Both were on the ground, inside each other, for six and a half seconds (a dose of 1.6 keeps this team down for
    // 130 ticks): longer than a pass lasts on its feet.
    expect(pair.bothPinned).toBeGreaterThanOrEqual(125);
    expect(pair.bothPinned).toBeLessThanOrEqual(135);
    expect(pair.dists[pair.postTick + 125]).toBeLessThan(CONTACT);
    // Time on the ground is not time in the pass: it was still owed when they got up. Neither got down before it
    // was clear of the other, both did get down, and neither ran.
    for (const k of [0, 1]) {
      expect(pair.dropTick[k], `team ${k}`).toBeGreaterThan(pair.postTick + 125);
      expect(pair.dropDist[k], `team ${k}`).toBeGreaterThanOrEqual(CONTACT);
    }
    expect(raw(pair.sim).routed[pair.east] + raw(pair.sim).routed[pair.south]).toBe(0);
    expect(raw(pair.sim).brace[pair.east]).toBe(BRACE_KNEELING);
    expect(raw(pair.sim).brace[pair.south]).toBe(BRACE_KNEELING);
    expect(pair.dists[400]).toBeGreaterThanOrEqual(CONTACT);
  });
});

describe('a pass that ends this tick, a held formation member, and the other side (GH-3293, from the sim-guard read)', () => {
  const haltingInPass = (mark: number) => (r: Internals, a: number): void => {
    r.attackMove[a] = 1;
    r.engaging[a] = 1;
    r.sepThru[a] = mark;
  };

  it('a team whose pass ended at the top of this tick, and which now halts to fire, stands for the whole tick: it is held off and not put back in a pass', () => {
    // a is in a pass (5) only by its count: it is on an attack-move with a target, a tile from b and so clear of it.
    // Without the tick's count a still owes its pass and counts as walking (the test above this group, mark 2).
    const stale = step({ aTo: [0, 10], bTo: [-10, 0], before: haltingInPass(5) });
    expect(stale.blockedBy).toBe(-1);
    // With it the pass is over before anything moves: a halts this tick, so b is held off a standing team, a is
    // in no pass, and a's own halt is not refused. Whichever of the two is stepped first, a does not walk.
    const done = step({ aTo: [0, 10], bTo: [-10, 0], before: haltingInPass(5), age: true });
    expect(done.blockedBy).toBe(done.a);
    expect(done.stationary).toBe(true);
    expect(done.r.sepThru[done.a]).toBe(0);
    expect(done.r.sepThru[done.b]).toBe(0);
    expect(done.r.sepHaltRefused(done.a)).toBe(false);
  });

  it('the same when its pass ran out at the top of this tick with the other still touching it', () => {
    const sim = new Sim({ seed: 3, width: 48, height: 48, capacity: 8 });
    const t = sim.addUnitType(TEAM);
    const a = sim.spawn(t, 0, f(20), f(20), EAST);
    // b is one raw unit inside contact with a, and walks west, deeper into it. a's road goes south.
    const b = sim.spawn(t, 0, f(20) + CONTACT - 1, f(20), EAST);
    const r = raw(sim);
    r.moving[a] = 1;
    r.goalX[a] = f(20);
    r.goalY[a] = f(30);
    haltingInPass(PASS_TICKS)(r, a);
    r.moving[b] = 1;
    r.goalX[b] = f(10);
    r.goalY[b] = f(20);
    r.buildSepGrid();
    r.sepAgePasses();
    expect(r.sepThru[a]).toBe(PASS_OVER);
    const by = r.sepBlockedBy(b, f(20) + CONTACT - 1, f(20), f(20) + CONTACT - 1 - 3277, f(20));
    expect(by).toBe(a);
    expect(r.sepHitStationary).toBe(true);
    expect(r.sepThru[b]).toBe(0);
    expect(r.sepHaltRefused(a)).toBe(false);
  });

  it('a member held at a formation checkpoint owes no pass: it goes nowhere, so nothing of its is put off', () => {
    const sim = new Sim({ seed: 3, width: 48, height: 48, capacity: 8 });
    const t = sim.addUnitType(TEAM);
    const a = sim.spawn(t, 0, f(20), f(20), EAST);
    const r = raw(sim);
    r.moving[a] = 1;
    r.sepThru[a] = 5;
    expect(r.sepPassOwed(a)).toBe(true);
    r.fmDuty[a] = 1; // FM_DUTY_WAIT, written out
    expect(r.sepPassOwed(a)).toBe(false);
    expect(r.sepHaltRefused(a)).toBe(false);
  });

  it('never two teams of different sides: they hold each other off as before, on the same courses that let two of one side through', () => {
    expect(step({ aTo: [0, 10], bTo: [-10, 0] }).blockedBy).toBe(-1);
    const foes = step({ aTo: [0, 10], bTo: [-10, 0], bSide: 1 });
    expect(foes.blockedBy).toBe(foes.a);
    expect(foes.stationary).toBe(false);
    expect(foes.r.sepThru[foes.a]).toBe(0);
    expect(foes.r.sepThru[foes.b]).toBe(0);
    // Head-on too.
    expect(step({ aTo: [10, 0], bTo: [-10, 0], bSide: 1 }).blockedBy).not.toBe(-1);
  });
});

describe('the crossing rule and a snapshot (GH-3293)', () => {
  // Three teams walking east and three walking south, over nine crossings; the three on the diagonal are met at the
  // same tick by both (6, 8 and 10 seconds in). B is restored at each cut, every scratch row (each team's course and
  // place among them) is then filled with garbage, and both run on in lockstep. Cuts before, in and after the passes.
  interface World {
    sim: Sim;
  }
  function build(): World {
    const sim = new Sim({ seed: 5, width: 32, height: 32, capacity: 8 });
    const t = sim.addUnitType(TEAM);
    const h = sim.addUnitType(HULL);
    for (let k = 0; k < 3; k++) sim.spawn(t, 0, f(6.5), f(12.5 + 2 * k), EAST);
    for (let k = 0; k < 3; k++) sim.spawn(t, 0, f(12.5 + 2 * k), f(6.5), SOUTH);
    // A hull that drives north up the middle column, into the teams coming south: it has no course of its own (it is
    // in no foot grid), so garbage in its slot must never be read as one.
    sim.spawn(h, 0, f(14.5), f(24.5), 49152);
    return { sim };
  }
  function drive(w: World, t: number): void {
    if (t !== 0) return;
    for (let k = 0; k < 3; k++) go(w.sim, k, 24.5, 12.5 + 2 * k);
    for (let k = 0; k < 3; k++) go(w.sim, 3 + k, 12.5 + 2 * k, 24.5);
    go(w.sim, 6, 14.5, 4.5);
  }
  it('cut before, in and after a pass, poisoned: hashes and encodings equal through every horizon', () => {
    const verdicts = forkWitnessSeries({ build, drive, hashEvery: 1, poison: true, Ts: [60, 118, 124, 130, 165, 205], horizon: 60, endTick: 300 });
    expect(verdicts).toHaveLength(6);
    for (const v of verdicts) {
      const label = `T=${v.T}`;
      expect(v.roundTripEqualAtT, label).toBe(true);
      expect(v.hashDivergedAt, label).toBeNull();
      expect(v.encodingEqualAtEnd, `${label} (${v.firstDifference ?? ''})`).toBe(true);
    }
  });
  it('the world is not vacuous: teams are in a pass at the cuts, the hull and the teams hold each other off, and all seven arrive', () => {
    const w = build();
    const inPass: Record<number, number> = {};
    let held = 0;
    for (let t = 0; t < 700; t++) {
      drive(w, t);
      w.sim.tick();
      let n = 0;
      for (let k = 0; k < 6; k++) if (raw(w.sim).sepThru[k] !== 0) n++;
      inPass[t + 1] = n;
      for (let k = 0; k < 7; k++) if (raw(w.sim).sepWait[k] > 0) held++;
    }
    expect(inPass[118] + inPass[124] + inPass[130]).toBeGreaterThanOrEqual(4);
    expect(held).toBeGreaterThan(0);
    for (let k = 0; k < 3; k++) {
      expect(w.sim.state.posX[k]).toBe(f(24.5));
      expect(w.sim.state.posY[3 + k]).toBe(f(24.5));
    }
    expect(w.sim.state.posY[6]).toBe(f(4.5));
  });
});
