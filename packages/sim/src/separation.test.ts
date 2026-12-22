// Vehicle separation (GH-421, Stage 2, spec docs/superpowers/specs/2026-10-23-vehicle-separation-design.md,
// Option B + B+): a hull never pushes another, it steers round, waits, or ends its leg at contact.
//
// Fixtures are role-less in the sense that matters: armed with nothing, so no fire, no focus and no
// engagement moves anything. Every footprint is a literal (half length 1.0, half width 0.5, centred
// on the origin), and every expected number is a literal with its arithmetic beside it. "Overlap" is
// `capsuleOverlap` of the two hulls at their drawn facing, in raw Q16.16: 3277 raw is 0.05 tile.
import { describe, expect, it } from 'vitest';
import { fx, ONE, type Fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import { capsuleOverlap, hullCapsule } from './separation';
import { SEP_VALVE_TICKS } from './tuning';

const HULL = { hp: 3000, armor: { front: 300, side: 200, rear: 100 } };
const SENSORS = { optics: 1, sight_tiles: 2, signature: 1 };
/** A 2 x 1 tile hull on tracks: speed 3 tiles/s is 0.15 tile (9830 raw) a tick, 4.5 degrees a tick, like a heavy hull. */
const TANK: UnitTypeJson = {
  id: 'sep_tank',
  role: 'mbt',
  hull: HULL,
  mobility: {
    speed_tiles_s: 3,
    turn_rate_deg_s: 90,
    footprint: { half_length_tiles: 1.0, half_width_tiles: 0.5 },
  },
  sensors: SENSORS,
};
/** The same hull 1.6 tiles across (half width 0.8): two of them do not fit side by side in a two-wide street. */
const WIDE: UnitTypeJson = {
  ...TANK,
  id: 'sep_wide',
  mobility: {
    speed_tiles_s: 3,
    turn_rate_deg_s: 90,
    footprint: { half_length_tiles: 1.0, half_width_tiles: 0.8 },
  },
};
/** A gun that cannot hurt anything (damage 1 into 30000 hp), range 8: it only makes its owner halt to fight. */
const GUN = {
  type: 'small_arms',
  range_tiles: 8,
  effective_range_tiles: 6,
  accuracy: 0.6,
  penetration: 8,
  damage: 1,
  suppression: 0,
  rof_per_min: 60,
};
const GUNNER: UnitTypeJson = { ...TANK, id: 'sep_gunner', hull: { hp: 30000, armor: { front: 300, side: 200, rear: 100 } }, weapons: [{ id: 'gun', ...GUN }] };
/** Something to shoot at: it neither fires nor moves (a dummy on foot, 30000 hp). */
const TARGET: UnitTypeJson = {
  id: 'sep_target',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 300, side: 300, rear: 300 } },
  mobility: { speed_tiles_s: 0.5 },
  sensors: { optics: 1, sight_tiles: 4, signature: 1 },
};

/** The D9 in miniature: a blade demolisher, 2 s (40 ticks) a building, wheeled so it is a vehicle. */
const DOZER: UnitTypeJson = {
  id: 'sep_dozer',
  role: 'engineer',
  hull: HULL,
  mobility: {
    speed_tiles_s: 3,
    turn_rate_deg_s: 90,
    wheeled: true,
    footprint: { half_length_tiles: 1.0, half_width_tiles: 0.5 },
  },
  sensors: SENSORS,
  abilities: ['demolish'],
  demolition_time_s: 8.0,
  demolition_method: 'blade',
};

const W = 48;
const EAST = 0;
const WEST = ONE / 2;
const NORTH = (ONE * 3) / 4;

/** Raw-fixed-point internals a test reaches through a cast, the pattern the other specs use. */
interface World {
  sim: Sim;
  tank: number;
  wide: number;
  gunner: number;
  target: number;
  dozer: number;
}
function world(h = 40, capacity = 32): World {
  const sim = new Sim({ seed: 3, width: W, height: h, capacity });
  const tank = sim.addUnitType(TANK);
  const wide = sim.addUnitType(WIDE);
  const gunner = sim.addUnitType(GUNNER);
  const target = sim.addUnitType(TARGET);
  const dozer = sim.addUnitType(DOZER);
  return { sim, tank, wide, gunner, target, dozer };
}
/** Walls on every row of the strip except `open` (inclusive), over the whole width. */
function corridor(sim: Sim, h: number, openFrom: number, openTo: number): void {
  for (let y = 0; y < h; y++) {
    if (y >= openFrom && y <= openTo) continue;
    for (let x = 0; x < W; x++) sim.setBlocked(x, y, true);
  }
}
function go(sim: Sim, id: number, x: number, y: number): void {
  sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(x), y: fx.from(y), exact: true });
}
const capBuf = new Int32Array(10);
const outBuf = new Int32Array(4);
/** Overlap of two hulls as drawn now, raw Q16.16 (> 0 is overlapping). */
function overlap(sim: Sim, a: number, b: number): Fx {
  const ta = sim.unitTypes[sim.state.typeIdx[a]];
  const tb = sim.unitTypes[sim.state.typeIdx[b]];
  hullCapsule(sim.state.posX[a], sim.state.posY[a], sim.state.facing[a], ta.sepHalfLen, ta.sepHalfWid, ta.sepCentre, capBuf, 0);
  hullCapsule(sim.state.posX[b], sim.state.posY[b], sim.state.facing[b], tb.sepHalfLen, tb.sepHalfWid, tb.sepCentre, capBuf, 5);
  return capsuleOverlap(capBuf, 0, 5, outBuf);
}
const near = (sim: Sim, id: number, x: number, y: number, tiles: number): boolean =>
  Math.abs(fx.toNumber(sim.state.posX[id]) - x) <= tiles && Math.abs(fx.toNumber(sim.state.posY[id]) - y) <= tiles;
const isBlocked = (sim: Sim, x: number, y: number): boolean => sim.blocked[y * W + x] !== 0;
const tilePos = (sim: Sim, id: number): string => `${fx.toNumber(sim.state.posX[id]).toFixed(2)},${fx.toNumber(sim.state.posY[id]).toFixed(2)}`;

describe('stationary hulls never move (GH-421)', () => {
  it('a parked hull in the road of a column of three: its position is bit-identical every tick, and the column gets past', () => {
    const { sim, tank } = world();
    const parked = sim.spawn(tank, 0, fx.from(24.5), fx.from(20.5), EAST);
    const col = [6.5, 9.5, 12.5].map((x) => sim.spawn(tank, 0, fx.from(x), fx.from(20.5), EAST));
    // Three distinct goals three tiles apart: one shared goal would end the followers' legs at contact (B+).
    col.forEach((c, k) => go(sim, c, 34.5 + 3 * k, 20.5));
    const x0 = sim.state.posX[parked];
    const y0 = sim.state.posY[parked];
    let allPast = -1;
    let worst = 0;
    for (let t = 1; t <= 400; t++) {
      sim.tick();
      expect(sim.state.posX[parked]).toBe(x0);
      expect(sim.state.posY[parked]).toBe(y0);
      for (const c of col) worst = Math.max(worst, overlap(sim, parked, c));
      if (allPast < 0 && col.every((c) => sim.state.moving[c] === 0)) allPast = t;
    }
    // They go round it, not through it: no hull of the column ever overlaps the parked one by 0.05 tile.
    expect(worst).toBeLessThanOrEqual(3277);
    // 34 tiles at 0.15 a tick is 227 ticks flat; steering round the parked hull costs the rest.
    // Stated bound: every one of the three has arrived within 330 ticks (16.5 s).
    expect(allPast).toBeGreaterThan(0);
    expect(allPast).toBeLessThanOrEqual(330);
  });
});

describe('two hulls meeting head-on (GH-421)', () => {
  it('on open ground they pass on a tile-centre line: both arrive, overlap never above 0.05 tile, the valve never opens', () => {
    const { sim, tank } = world();
    const a = sim.spawn(tank, 0, fx.from(8.5), fx.from(20.5), EAST);
    const b = sim.spawn(tank, 0, fx.from(38.5), fx.from(20.5), WEST);
    go(sim, a, 38.5, 20.5);
    go(sim, b, 8.5, 20.5);
    let worst = 0;
    let maxWait = 0;
    for (let t = 1; t <= 500; t++) {
      sim.tick();
      worst = Math.max(worst, overlap(sim, a, b));
      maxWait = Math.max(maxWait, sim.state.sepWait[a], sim.state.sepWait[b]);
    }
    expect(near(sim, a, 38.5, 20.5, 0.6)).toBe(true);
    expect(near(sim, b, 8.5, 20.5, 0.6)).toBe(true);
    expect(sim.state.moving[a]).toBe(0);
    expect(sim.state.moving[b]).toBe(0);
    expect(worst).toBeLessThanOrEqual(3277);
    expect(maxWait).toBeLessThan(SEP_VALVE_TICKS);
  });

  it('in a two-wide corridor two 1.6-wide hulls cannot pass: both still arrive, and the valve opens to let them through', () => {
    const { sim, wide } = world();
    corridor(sim, 40, 20, 21);
    const a = sim.spawn(wide, 0, fx.from(8.5), fx.from(20.5), EAST);
    const b = sim.spawn(wide, 0, fx.from(38.5), fx.from(20.5), WEST);
    go(sim, a, 38.5, 20.5);
    go(sim, b, 8.5, 20.5);
    let maxWait = 0;
    for (let t = 1; t <= 900; t++) {
      sim.tick();
      maxWait = Math.max(maxWait, sim.state.sepWait[a], sim.state.sepWait[b]);
    }
    expect(maxWait).toBeGreaterThanOrEqual(SEP_VALVE_TICKS);
    expect(near(sim, a, 38.5, 20.5, 0.6)).toBe(true);
    expect(near(sim, b, 8.5, 20.5, 0.6)).toBe(true);
  });
});

describe('a mobility-killed hulk in the road (GH-421)', () => {
  it('a column of three gets past a hulk in a three-wide street, and the hulk never moves', () => {
    const { sim, tank } = world();
    corridor(sim, 40, 19, 21);
    const hulk = sim.spawn(tank, 0, fx.from(24.5), fx.from(20.5), EAST);
    sim.state.mobilityKilled[hulk] = 1;
    const col = [6.5, 9.5, 12.5].map((x) => sim.spawn(tank, 0, fx.from(x), fx.from(20.5), EAST));
    col.forEach((c, k) => go(sim, c, 34.5 + 3 * k, 20.5));
    const x0 = sim.state.posX[hulk];
    const y0 = sim.state.posY[hulk];
    let allPast = -1;
    let worst = 0;
    for (let t = 1; t <= 600; t++) {
      sim.tick();
      expect(sim.state.posX[hulk]).toBe(x0);
      expect(sim.state.posY[hulk]).toBe(y0);
      for (const c of col) worst = Math.max(worst, overlap(sim, hulk, c));
      if (allPast < 0 && col.every((c) => sim.state.moving[c] === 0)) allPast = t;
    }
    expect(worst).toBeLessThanOrEqual(3277);
    expect(allPast).toBeGreaterThan(0);
    expect(allPast).toBeLessThanOrEqual(450);
  });
});

describe('arrival at contact, B+ (GH-421)', () => {
  it('four hulls in a column ordered exact to one point queue up nose to tail behind the hull at the goal: each stops in contact, none on top of another', () => {
    const { sim, tank } = world();
    const ids = [6.5, 9.5, 12.5, 15.5].map((x) => sim.spawn(tank, 0, fx.from(x), fx.from(20.5), EAST));
    for (const id of ids) go(sim, id, 30.5, 20.5);
    for (let t = 0; t < 400; t++) sim.tick();
    // The front hull is on the goal; each behind it stops 2.1 tiles back (nose and tail touching, 0.1
    // of gap): 28.4, 26.3, 24.2 in raw Q16.16 within one step (9830).
    expect(ids.map((id) => sim.state.moving[id])).toEqual([0, 0, 0, 0]);
    [24.2, 26.3, 28.4, 30.5].forEach((x, k) => expect(Math.abs(fx.toNumber(sim.state.posX[ids[k]]) - x)).toBeLessThanOrEqual(0.15));
    for (let k = 0; k + 1 < ids.length; k++) expect(overlap(sim, ids[k], ids[k + 1])).toBeLessThanOrEqual(0);
  });
});

describe('hulls that spawned inside each other (GH-421)', () => {
  it('one ordered away leaves at once -- a step that reduces an overlap is never blocked, so its valve never moves', () => {
    const { sim, tank } = world();
    const stay = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const leave = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    go(sim, leave, 30.5, 20.5);
    const x0 = sim.state.posX[stay];
    let clearAt = -1;
    for (let t = 1; t <= 200; t++) {
      sim.tick();
      expect(sim.state.posX[stay]).toBe(x0);
      expect(sim.state.sepWait[leave], `tick ${t}`).toBe(0);
      if (clearAt < 0 && overlap(sim, stay, leave) < 0) clearAt = t;
    }
    // Coincident hulls (overlap 1.0): the leaver is a hull length (2.0 tiles) clear after 2.0 / 0.15
    // = 14 ticks. Blocked, it would stand 20 ticks to the valve and ghost: clear at 34 or later.
    expect(clearAt).toBeGreaterThan(0);
    expect(clearAt).toBeLessThanOrEqual(16);
    expect(near(sim, leave, 30.5, 20.5, 0.6)).toBe(true);
  });
});

describe('a demolishing hull is never disturbed (GH-421)', () => {
  it('its charge clock counts up undisturbed while a column drives past it', () => {
    const { sim, tank, dozer } = world();
    const shack = sim.addStructureType({ id: 'sep_shack', hp_per_tile: 100 });
    sim.addStructure(shack, [18 * W + 24]);
    const d = sim.spawn(dozer, 0, fx.from(24.5), fx.from(20.5), NORTH);
    const col = [6.5, 9.5, 12.5].map((x) => sim.spawn(tank, 0, fx.from(x), fx.from(20.5), EAST));
    col.forEach((c, k) => go(sim, c, 34.5 + 3 * k, 20.5));
    const x0 = sim.state.posX[d];
    const y0 = sim.state.posY[d];
    // The dozer's blade charge runs 160 ticks (8 s); progress is ticks / 160, one tick after the
    // first it is 1/160. It reads exactly its tick count over 160 while the column passes.
    for (let t = 1; t <= 120; t++) {
      sim.tick();
      expect(sim.state.posX[d]).toBe(x0);
      expect(sim.state.posY[d]).toBe(y0);
      expect(sim.demolitionProgress(d)).toBeCloseTo(t / 160, 6);
    }
    expect(col.every((c) => fx.toNumber(sim.state.posX[c]) > 20)).toBe(true);
    for (let t = 121; t <= 170; t++) sim.tick();
    expect(sim.structureAt(24, 18)).toBeLessThan(0);
  });
});

describe('two hulls converging abreast on one lane (GH-421, R2)', () => {
  it('neither waits for the other: the lower id steers on, the higher follows, and the valve stays shut for the higher', () => {
    const { sim, tank } = world();
    // Both face north; the lower id is 0.9 tile ahead and 1.6 tiles to the west, and their goals (tiles
    // 24 and 24) pull them onto one lane. Each regards the other as "ahead" of its own heading.
    const a = sim.spawn(tank, 0, fx.from(23), fx.from(30), NORTH);
    const b = sim.spawn(tank, 0, fx.from(24.6), fx.from(30.9), NORTH);
    go(sim, a, 24, 10);
    go(sim, b, 24.5, 10);
    let maxWaitB = 0;
    for (let t = 1; t <= 60; t++) {
      sim.tick();
      maxWaitB = Math.max(maxWaitB, sim.state.sepWait[b]);
    }
    // Free running is 0.15 tile a tick: 60 ticks is 9 tiles, from y 30 and 30.9 to 21 and 21.9. With
    // the pair both waiting for each other (measured) they sit at 24.4 and 24.9 and both reach the
    // valve at 40. With the priority rule: a at 21.83, b at 23.70, and b's wait peaks at 23, under the valve.
    expect(fx.toNumber(sim.state.posY[a])).toBeLessThan(23);
    expect(fx.toNumber(sim.state.posY[b])).toBeLessThan(24.2);
    expect(maxWaitB).toBeLessThan(SEP_VALVE_TICKS);
  });
});

describe('two hulls abreast whose goals cross (GH-421, R2)', () => {
  it('a same-way hull beside one is steered round, not waited for: both clear the cross-over within a second of free running', () => {
    const { sim, tank } = world();
    // Abreast (1.0 apart, the second 0.2 behind), both facing north, goals crossing: a to the east, b to
    // the west. Each is beside the other, so neither is "ahead" of it.
    const a = sim.spawn(tank, 0, fx.from(23), fx.from(30), NORTH);
    const b = sim.spawn(tank, 0, fx.from(24), fx.from(30.2), NORTH);
    go(sim, a, 25.5, 10);
    go(sim, b, 22.5, 10);
    for (let t = 1; t <= 60; t++) sim.tick();
    // Free running covers 9 tiles in 60 ticks (y 21 and 21.2). Measured with the rule: 21.83 and 23.59;
    // with each waiting for the other (the beside hull treated as ahead): 24.83 and 24.79, both stalled.
    expect(fx.toNumber(sim.state.posY[a])).toBeLessThan(24);
    expect(fx.toNumber(sim.state.posY[b])).toBeLessThan(24);
  });
});

describe('a column does not stop-start behind its leader (GH-421)', () => {
  it('a follower with the LOWER id keeps station at the leader\'s speed: the leader is read one step ahead', () => {
    const { sim, tank } = world();
    // Nose to tail, 2.1 tiles apart (the hulls are 2.0 long: 0.1 of gap, under one 0.15 step), the follower spawned first.
    const follower = sim.spawn(tank, 0, fx.from(6.5), fx.from(20.5), EAST);
    const leader = sim.spawn(tank, 0, fx.from(8.6), fx.from(20.5), EAST);
    go(sim, follower, 40.5, 20.5);
    go(sim, leader, 44.5, 20.5);
    let worst = 0;
    for (let t = 1; t <= 100; t++) {
      sim.tick();
      worst = Math.max(worst, overlap(sim, follower, leader));
    }
    // 100 ticks at 0.15 is 15 tiles each: the follower at 21.5. Reading the leader where it stood last
    // tick (the follower runs first) makes every follow step close the 0.1 gap to -0.05, which is an
    // overlap that deepens, so it waits: it stops dead behind the leader's old tail.
    expect(fx.toNumber(sim.state.posX[follower])).toBeGreaterThan(21.4);
    expect(worst).toBeLessThanOrEqual(0);
  });
});

describe('the valve decays, it does not reset (GH-421, R1)', () => {
  it('once open it stays open until the count falls below the threshold, one a free tick', () => {
    const { sim, wide } = world();
    corridor(sim, 40, 20, 21);
    const a = sim.spawn(wide, 0, fx.from(8.5), fx.from(20.5), EAST);
    const b = sim.spawn(wide, 0, fx.from(38.5), fx.from(20.5), WEST);
    go(sim, a, 38.5, 20.5);
    go(sim, b, 8.5, 20.5);
    let prev = 0;
    let sawDecay = false;
    let sawStand = false;
    let lastX = sim.state.posX[a];
    let lastY = sim.state.posY[a];
    for (let t = 1; t <= 900; t++) {
      sim.tick();
      const w = sim.state.sepWait[a];
      // A tick spent standing blocked costs two.
      if (w > prev && w < SEP_VALVE_TICKS && sim.state.posX[a] === lastX && sim.state.posY[a] === lastY) {
        expect(w - prev, `tick ${t}`).toBe(2);
        sawStand = true;
      }
      lastX = sim.state.posX[a];
      lastY = sim.state.posY[a];
      // A count that has been at the threshold or above falls by exactly one on a free tick.
      if (prev >= SEP_VALVE_TICKS && w < prev) {
        expect(w, `tick ${t}`).toBe(prev - 1);
        sawDecay = true;
      }
      prev = w;
    }
    expect(sawDecay).toBe(true);
    expect(sawStand).toBe(true);
  });

  it('a free tick right after a blocked one does not pay it off; the second free tick does', () => {
    const { sim, tank } = world();
    const h = sim.spawn(tank, 0, fx.from(10.5), fx.from(20.5), EAST);
    go(sim, h, 40.5, 20.5);
    sim.tick(); // the order lands (a new order clears the valve: N1), then the count is set
    sim.state.sepWait[h] = 10;
    sim.state.sepLast[h] = 1; // the last test was blocked
    sim.tick();
    expect([sim.state.sepWait[h], sim.state.sepLast[h]]).toEqual([10, 0]);
    sim.tick();
    expect(sim.state.sepWait[h]).toBe(9);
    sim.tick();
    expect(sim.state.sepWait[h]).toBe(8);
  });
});

describe('a hull that steers round and is pulled back does not livelock (GH-421)', () => {
  it('in a seven-wide lane past a hulk 1.6 wide, a hull arrives 24 tiles on; steering that cost nothing would creep forever', () => {
    const { sim, tank, wide } = world();
    for (let y = 0; y < 40; y++) for (let x = 0; x < W; x++) if (x < 26 || x > 32) sim.setBlocked(x, y, true);
    const hulk = sim.spawn(wide, 0, fx.from(28), fx.from(21), EAST);
    sim.state.mobilityKilled[hulk] = 1;
    const m = sim.spawn(tank, 0, fx.from(28.5), fx.from(16), NORTH + ONE / 2);
    go(sim, m, 27.5, 38.5);
    for (let t = 1; t <= 600; t++) sim.tick();
    // The goal lies on the far side of the hulk, so the field pulls the hull back into it after every
    // steer. Measured with a steered tick counted at +1: the valve opens after about 40 ticks of that and
    // the hull passes, through the hulk (the safety valve, 0.56 tile deep) -- and arrives. With a steered
    // tick worth nothing the count never builds: the hull stood at y 19.8 for the whole run, moving,
    // wait 0, 20 tiles short.
    expect(fx.toNumber(sim.state.posY[m])).toBeGreaterThan(38);
  });
});

describe('arrival at contact only AT the goal (GH-421, B+)', () => {
  it('a hull passed by another bound for the same goal tile 18 tiles on does not stop in the open', () => {
    const { sim, tank } = world();
    // Both face north, 1.8 apart and both ordered to tile (24, 10). a is blocked in passing, 18 tiles
    // short, by b (which is nearer to the goal): with arrival at contact anywhere, a stops at y 28.4.
    const a = sim.spawn(tank, 0, fx.from(22.6), fx.from(30), NORTH);
    const b = sim.spawn(tank, 0, fx.from(24.4), fx.from(30.3), NORTH);
    go(sim, a, 24.1, 10);
    go(sim, b, 24.9, 10);
    for (let t = 1; t <= 400; t++) sim.tick();
    expect(sim.state.moving[a]).toBe(0);
    expect(sim.state.moving[b]).toBe(0);
    // Both end in the queue at the goal: within 3.5 tiles (one hull length and a gap) of it.
    expect(fx.toNumber(sim.state.posY[a])).toBeLessThan(14);
    expect(fx.toNumber(sim.state.posY[b])).toBeLessThan(14);
  });
});

describe('what counts as stationary (GH-421, R3 and R4)', () => {
  it('R3: a hull halted to fight does not hold a goal, so a leg ordered onto it does not end at contact', () => {
    const { sim, gunner, tank, target } = world();
    // The fighter attack-moves east and halts in range of the dummy it sees (moving 1, attack-move,
    // engaging: stepMovement skips it). Another hull is then ordered onto the very tile it stands on.
    const fighter = sim.spawn(gunner, 0, fx.from(24.5), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(34.5), fx.from(20.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [fighter], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 60; t++) sim.tick();
    const fx0 = sim.state.posX[fighter];
    const fy0 = sim.state.posY[fighter];
    const px = fx.toNumber(fx0);
    expect(sim.state.moving[fighter]).toBe(1);
    const comer = sim.spawn(tank, 0, fx.from(px - 14), fx.from(20.5), EAST);
    go(sim, comer, px, 20.5);
    // 14 tiles at 0.15 a tick: first blocked at about tick 78 and the valve (wait +2 a tick) opens 20
    // ticks later. 90 ticks in it has been blocked a dozen ticks and is still a mover, not finished.
    for (let t = 0; t < 90; t++) {
      sim.tick();
      expect(sim.state.posX[fighter]).toBe(fx0);
      expect(sim.state.posY[fighter]).toBe(fy0);
    }
    // Blocked by the fighter and going round it: 0.1 tile off its row by now (the first steer is 0.106).
    expect(Math.abs(fx.toNumber(sim.state.posY[comer]) - 20.5), 'steering round the fighter').toBeGreaterThan(0.1);
    expect(sim.state.moving[comer], `comer at ${tilePos(sim, comer)}`).toBe(1);
  });

  it('R4: a pinned leader is steered round, not waited behind', () => {
    const { sim, tank } = world();
    const leader = sim.spawn(tank, 0, fx.from(14.5), fx.from(20.5), EAST);
    const follower = sim.spawn(tank, 0, fx.from(6.5), fx.from(20.5), EAST);
    go(sim, leader, 44.5, 20.5);
    go(sim, follower, 40.5, 20.5);
    let passedAt = -1;
    let worst = 0;
    for (let t = 1; t <= 300; t++) {
      sim.state.pinned[leader] = 1; // a pinned hull crawls at half speed
      sim.tick();
      worst = Math.max(worst, overlap(sim, leader, follower));
      if (passedAt < 0 && sim.state.posX[follower] > sim.state.posX[leader] + fx.from(1.5)) passedAt = t;
    }
    // Round it, not through it: waiting behind a leader that never speeds up ends at the valve, which
    // walks the follower through the leader's hull.
    expect(worst).toBeLessThanOrEqual(3277);
    // The follower closes at 0.075 a tick and meets the leader about tick 107; a wait would keep it
    // behind the leader's x for the whole run, a steer puts it a hull length ahead by tick 190.
    expect(passedAt).toBeGreaterThan(0);
    expect(passedAt).toBeLessThanOrEqual(190);
  });
});

/** The TANK hull at another speed, for the follow specs. */
const at = (id: string, speed: number): UnitTypeJson => ({ ...TANK, id, mobility: { ...TANK.mobility, speed_tiles_s: speed } });

describe('a faster hull behind a slower one follows it and never ghosts through (GH-421, M1)', () => {
  // Leader and follower on one lane of open ground, both heading east, the follower much the faster.
  // `leaderFirst` gives the leader the lower id (the follower reads it where it stands); otherwise the
  // leader is read one nominal step ahead. 3277 raw is 0.05 tile of overlap.
  for (const [ls, fs, leaderFirst] of [
    [1.0, 3.0, true],
    [1.5, 3.0, true],
    [0.5, 1.0, false],
    [2.0, 3.0, true],
  ] as const) {
    it(`leader ${ls} tiles/s, follower ${fs}: 300 ticks, overlap never over 3277, the valve never opens`, () => {
      const sim = new Sim({ seed: 3, width: W, height: 40, capacity: 8 });
      const slow = sim.addUnitType(at('sep_slow', ls));
      const fast = sim.addUnitType(at('sep_fast', fs));
      let leader: number;
      let follower: number;
      if (leaderFirst) {
        leader = sim.spawn(slow, 0, fx.from(10.6), fx.from(20.5), EAST);
        follower = sim.spawn(fast, 0, fx.from(6.5), fx.from(20.5), EAST);
      } else {
        follower = sim.spawn(fast, 0, fx.from(6.5), fx.from(20.5), EAST);
        leader = sim.spawn(slow, 0, fx.from(10.6), fx.from(20.5), EAST);
      }
      go(sim, leader, 46.5, 20.5);
      go(sim, follower, 46.5, 20.5);
      let worst = -ONE;
      let maxWait = 0;
      for (let t = 1; t <= 300; t++) {
        sim.tick();
        worst = Math.max(worst, overlap(sim, leader, follower));
        maxWait = Math.max(maxWait, sim.state.sepWait[follower]);
        // Behind the leader's tail the whole way: the follower's centre never passes the leader's.
        expect(sim.state.posX[follower], `tick ${t}`).toBeLessThan(sim.state.posX[leader]);
      }
      expect(worst).toBeLessThanOrEqual(3277);
      // Following is not waiting: the hull gains ground every tick, so the count never builds. Before the
      // partial step, a blocked tick cost 2 and the free tick after it nothing, so at 1.5 / 3.0 the valve
      // (40) opened at tick 66 and the follower drove through its leader.
      expect(maxWait).toBeLessThan(SEP_VALVE_TICKS / 2);
      // And a tick spent following is a free tick for the count: a stale count of 30 falls as it goes on.
      sim.state.sepWait[follower] = 30;
      sim.state.sepLast[follower] = 0;
      for (let t = 0; t < 10; t++) sim.tick();
      expect(sim.state.sepWait[follower]).toBeLessThan(30);
    });
  }
});

describe('a new order starts with a closed valve (GH-421, N1)', () => {
  it('a move order clears a stale open valve and its last-blocked flag', () => {
    const { sim, tank } = world();
    const h = sim.spawn(tank, 0, fx.from(10.5), fx.from(20.5), EAST);
    go(sim, h, 20.5, 20.5);
    sim.tick();
    sim.state.sepWait[h] = 60; // open from an earlier jam
    sim.state.sepLast[h] = 1;
    go(sim, h, 30.5, 20.5);
    sim.tick();
    // Without the reset the first free tick after a blocked one leaves the count at 60 (it only falls on
    // a free tick that follows a free tick), and the valve stays open for the new order.
    expect([sim.state.sepWait[h], sim.state.sepLast[h]]).toEqual([0, 0]);
  });

  it('an attack order does too', () => {
    const { sim, gunner, target } = world();
    const g = sim.spawn(gunner, 0, fx.from(10.5), fx.from(20.5), EAST);
    const e = sim.spawn(target, 1, fx.from(12.5), fx.from(20.5), WEST);
    for (let t = 0; t < 5; t++) sim.tick();
    sim.state.sepWait[g] = 60;
    sim.state.sepLast[g] = 1;
    sim.queueCommand({ kind: 'attack', ids: [g], target: e });
    sim.tick();
    expect(sim.state.focusTarget[g], 'the order was accepted').toBe(e);
    expect(sim.state.sepWait[g]).toBe(0);
    expect(sim.state.sepLast[g]).toBe(0);
  });
});

describe('a leg that ends in a range test does not end at contact (GH-421, N2)', () => {
  it('a dozer ordered at a shack beside a parked hull keeps trying until it is within demolition range', () => {
    const { sim, tank, dozer } = world();
    const shack = sim.addStructureType({ id: 'sep_shack2', hp_per_tile: 100 });
    sim.addStructure(shack, [18 * W + 24]);
    // A hulk (mobility killed: it never moves) on the shack's west flank. A dozer is aimed at the shack's
    // centre (24.5, 18.5); a hull stood there would overlap the hulk (its nose reaches 23.7, the dozer's
    // tail 23.5), so B+ would end the dozer's leg at the hulk's flank, 3 tiles short, out of demolition range.
    const hulk = sim.spawn(tank, 0, fx.from(22.7), fx.from(18.5), EAST);
    sim.state.mobilityKilled[hulk] = 1;
    const d = sim.spawn(dozer, 0, fx.from(12.5), fx.from(18.5), EAST);
    sim.queueCommand({ kind: 'demolish', ids: [d], structure: sim.structureAt(24, 18) });
    for (let t = 1; t <= 700; t++) sim.tick();
    // The shack is down: the dozer got within range (steering round the hulk, or through the valve) and
    // charged. Ended at contact, it stood moving 0 at x 20.7 for the rest of the run and the shack stood.
    expect(sim.structureAt(24, 18), `dozer at ${tilePos(sim, d)}`).toBeLessThan(0);
  });
});

describe('a steered candidate never leaves the open ground (GH-421)', () => {
  it('a diagonal steer that would cut a wall corner is refused: the hull waits where it is', () => {
    const { sim, tank, wide } = world();
    // The hull stands at (20.9, 20.95) facing east. A wide hulk's nearest point to its nose (21.4, 20.95) is
    // 0.92 east and 0.92 north, just touching (radius sum 1.3): any step east deepens the overlap, a
    // 45-degree step south-east does not. That step lands at (21.0, 21.06), tile (21, 21), diagonal from
    // its own tile (20, 20), with (21, 20) and (21, 21) open and (20, 21) a wall: a step across that
    // wall's corner. The straight-south candidate is in the wall tile. Both are refused, and it waits.
    sim.setBlocked(20, 21, true);
    const hulk = sim.spawn(wide, 0, fx.from(22.52), fx.from(20.03), EAST);
    sim.state.mobilityKilled[hulk] = 1;
    const h = sim.spawn(tank, 0, fx.from(20.9), fx.from(20.95), EAST);
    go(sim, h, 40.5, 20.95);
    for (let t = 1; t <= 15; t++) {
      sim.tick();
      expect(`${sim.state.posX[h] >> 16},${sim.state.posY[h] >> 16}`, `tick ${t} at ${tilePos(sim, h)}`).toBe('20,20');
    }
  });

  it('in a two-wide lane past a hulk, no tick puts a hull on a blocked tile or across a wall corner', () => {
    const { sim, tank, wide } = world();
    corridor(sim, 40, 17, 24);
    // Lone pillars on a staggered lattice: a steered diagonal step has a blocked tile at a corner to cut.
    for (let x = 14; x < 40; x += 2) for (const y of [x % 4 === 0 ? 18 : 23, x % 4 === 0 ? 22 : 19]) sim.setBlocked(x, y, true);
    const hulk = sim.spawn(wide, 0, fx.from(24), fx.from(20.9), EAST);
    sim.state.mobilityKilled[hulk] = 1;
    const ids = [6.5, 9.5, 12.5].map((x) => sim.spawn(tank, 0, fx.from(x), fx.from(20.5), EAST));
    ids.forEach((id, k) => go(sim, id, 40.5 + k, 20.5));
    const prev = ids.map((id) => [sim.state.posX[id] >> 16, sim.state.posY[id] >> 16]);
    let steeredOff = false;
    for (let t = 1; t <= 500; t++) {
      sim.tick();
      ids.forEach((id, k) => {
        const tx = sim.state.posX[id] >> 16;
        const ty = sim.state.posY[id] >> 16;
        expect(isBlocked(sim, tx, ty), `tick ${t}: unit ${id} at ${tilePos(sim, id)}`).toBe(false);
        if (tx !== prev[k][0] && ty !== prev[k][1]) {
          expect(isBlocked(sim, tx, prev[k][1]), `tick ${t}: corner cut`).toBe(false);
          expect(isBlocked(sim, prev[k][0], ty), `tick ${t}: corner cut`).toBe(false);
        }
        prev[k] = [tx, ty];
        if (Math.abs(fx.toNumber(sim.state.posY[id]) - 20.5) > 0.05) steeredOff = true;
      });
    }
    expect(steeredOff, 'the hulls did steer, so the check had something to refuse').toBe(true);
  });
});

describe('a footprint whose segment is a sliver is refused at registration (GH-421, N4)', () => {
  const foot = (len: number, wid: number): UnitTypeJson => ({ ...TANK, id: `sep_foot_${len}_${wid}`, mobility: { ...TANK.mobility, footprint: { half_length_tiles: len, half_width_tiles: wid } } });
  it('a segment under 1/64 tile throws; a point (a round hull) and a real segment do not', () => {
    const sim = new Sim({ seed: 3, width: W, height: 40, capacity: 4 });
    // 0.505 - 0.5 = 0.005 tile = 328 raw, under the 1024 (1/64 tile) the division by its squared length needs.
    expect(() => sim.addUnitType(foot(0.505, 0.5))).toThrow(/segment/);
    expect(() => sim.addUnitType(foot(0.5, 0.5))).not.toThrow();
    expect(() => sim.addUnitType(foot(0.52, 0.5))).not.toThrow(); // 0.02 tile = 1311 raw
  });
});


/** The private columns S5a-2's specs force, reached through a cast (the pattern the other specs use). */
interface HeldColumns {
  fmDuty: Uint8Array;
}
const FM_DUTY_WAIT_LITERAL = 1; // sim.ts FM_DUTY_WAIT: the member is held at a formation checkpoint

describe("a member held at a formation checkpoint is stationary (GH-1360 S5a-2, section 3.3 item 2)", () => {
  it("a same-way hull behind a held one steers round and reaches its goal; it does not follow and queue behind", () => {
    const { sim, tank } = world();
    // m (the lower id, so it is processed while h is still `moving` 1) drives east along y 20.5 toward (34.5, 20.5)
    // through h. h is parked at its own goal, forced into the state `fmMarchHold` leaves a member in: moving 1,
    // duty WAIT. A mover ahead on the same heading is FOLLOWED (waited for, nose to tail); a stationary body is
    // STEERED ROUND. h never moves in this world, so only the clause can tell the two apart.
    const m = sim.spawn(tank, 0, fx.from(8.5), fx.from(20.5), EAST);
    const h = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    go(sim, m, 34.5, 20.5);
    go(sim, h, 20.5, 20.5);
    const cols = sim as unknown as HeldColumns;
    let worst = 0;
    let valve = 0;
    for (let t = 1; t <= 400; t++) {
      sim.state.moving[h] = 1;
      cols.fmDuty[h] = FM_DUTY_WAIT_LITERAL;
      sim.tick();
      worst = Math.max(worst, overlap(sim, m, h));
      valve = Math.max(valve, sim.state.sepWait[m]);
    }
    // 8.5 to 34.5 is 26 tiles, 3 tiles/s: 174 ticks straight, steering round a 2 x 1 hull adds a few. Followed
    // behind h, m would sit at x 18.4 (nose to tail, 2.1 back) for ever.
    expect(Math.abs(fx.toNumber(sim.state.posX[m]) - 34.5)).toBeLessThanOrEqual(
      0.2,
    );
    expect(sim.state.posX[h]).toBe(fx.from(20.5));
    // Steered round: never inside h on any tick (its count peaks at 25), and the valve stays shut. Taken for a
    // mover, h is queued behind until the valve opens at 40 and m ghosts through it (overlap 65536 raw, one whole tile).
    expect(worst).toBeLessThanOrEqual(0);
    expect(valve).toBeLessThan(SEP_VALVE_TICKS);
  });
});

describe("B+ runs before the valve at a held goal (GH-1360 S5a-2, section 3.3 item 4)", () => {
  it("a hull whose valve is open on its last leg stops in contact with the hull on its goal, instead of ghosting into it", () => {
    const { sim, tank } = world();
    const h = sim.spawn(tank, 0, fx.from(30.5), fx.from(20.5), EAST); // parked on the goal
    const a = sim.spawn(tank, 0, fx.from(24.0), fx.from(20.5), EAST);
    go(sim, a, 30.5, 20.5);
    sim.tick();
    sim.state.sepWait[a] = 250; // the valve opened while it queued, and decays one a free tick: still open at contact
    sim.state.sepLast[a] = 1;
    for (let t = 1; t <= 200; t++) sim.tick();
    // Contact: nose to tail, 2.0 apart plus the 0.1 gap, so a rests near x 28.4. Ghosting through leaves it on 30.5.
    expect(sim.state.moving[a]).toBe(0);
    expect(overlap(sim, a, h)).toBeLessThanOrEqual(0);
    expect(Math.abs(fx.toNumber(sim.state.posX[a]) - 28.4)).toBeLessThanOrEqual(
      0.2,
    );
    expect(sim.state.posX[h]).toBe(fx.from(30.5));
  });
});

describe('B+ before the valve is for the FINAL leg only (GH-1360 S5a-2)', () => {
  it('with a waypoint queued and the valve open, a hull ghosts on through the held intermediate goal and does not end its leg at contact', () => {
    const { sim, tank } = world();
    const h = sim.spawn(tank, 0, fx.from(30.5), fx.from(20.5), EAST); // parked on the first goal
    const a = sim.spawn(tank, 0, fx.from(24.0), fx.from(20.5), EAST);
    go(sim, a, 30.5, 20.5);
    sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(30.5), y: fx.from(30.5), exact: true, append: true });
    sim.tick();
    sim.state.sepWait[a] = 250;
    sim.state.sepLast[a] = 1;
    let worst = 0;
    for (let t = 1; t <= 300; t++) {
      sim.tick();
      worst = Math.max(worst, overlap(sim, a, h));
    }
    // The valve goes first on a leg with more to come: a drives into h's hull on its way (a whole tile of overlap
    // is what the unmutated rule gives), and ends on the second goal. Ending the first leg at contact never overlaps.
    expect(worst).toBeGreaterThan(0);
    expect(sim.state.moving[a]).toBe(0);
    expect(near(sim, a, 30.5, 30.5, 0.3)).toBe(true);
  });
});

// GH-2978: hulls sent after a target none of them can reach all take the same stand-in, the tile of their own
// ground nearest it. That leg is a leg to a TILE, so B+ ends it at contact with the hull already holding the
// tile. Before, every focus leg was a range leg: the valve opened after 2 s and each hull ghosted into the
// one ahead to rest inside it.
describe('hulls chasing a target none of them can reach (GH-2978)', () => {
  it('queue at the stand-in tile and rest clear of one another', () => {
    const { sim, gunner, target } = world();
    // A closed boulder ring, x 14..34 and y 8..32. The target at its centre is 11 tiles from the nearest tile
    // outside it, (13, 20): past the gun's 8, so nobody is ever in reach and the order stands.
    for (let x = 14; x <= 34; x++) for (const y of [8, 32]) sim.setBoulder(x, y, true);
    for (let y = 9; y <= 31; y++) for (const x of [14, 34]) sim.setBoulder(x, y, true);
    const hulls = [18.5, 20.5, 22.5].map((y) => sim.spawn(gunner, 0, fx.from(4.5), fx.from(y), EAST));
    const foe = sim.spawn(target, 1, fx.from(24.5), fx.from(20.5));
    sim.identifyTo(0, foe);
    sim.queueCommand({ kind: 'attack', ids: hulls, target: foe });
    let worst = 0;
    for (let t = 0; t < 60 * 20; t++) {
      sim.identifyTo(0, foe);
      sim.tick();
      // Past the approach (4.5 to 13.5 at 3 tiles/s is 3 s): from here on nothing may sit inside anything.
      if (t >= 10 * 20) for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) worst = Math.max(worst, overlap(sim, hulls[a], hulls[b]));
    }
    expect(hulls.map((id) => sim.state.focusTarget[id])).toEqual([foe, foe, foe]);
    expect(hulls.map((id) => sim.state.moving[id])).toEqual([0, 0, 0]);
    // One of them holds the tile itself.
    expect(hulls.filter((id) => sim.state.posX[id] >> 16 === 13 && sim.state.posY[id] >> 16 === 20)).toHaveLength(1);
    expect(worst).toBeLessThanOrEqual(3277); // 0.05 tile, the separation spec's bound
  });

  /** The ring of the test above, hulls at `starts` (ids in that order) ordered onto the target at its centre. */
  function ringAttack(
    starts: readonly (readonly [number, number])[],
    extra: readonly (readonly [number, number])[] = [],
    opts: { foeX?: number; lead?: UnitTypeJson } = {},
  ) {
    const { sim, gunner, target } = world();
    for (let x = 14; x <= 34; x++) for (const y of [8, 32]) sim.setBoulder(x, y, true);
    for (let y = 9; y <= 31; y++) for (const x of [14, 34]) sim.setBoulder(x, y, true);
    for (const [x, y] of extra) sim.setBoulder(x, y, true);
    // The first hull is of `opts.lead`'s type when one is given.
    const leadType = opts.lead === undefined ? gunner : sim.addUnitType(opts.lead);
    const hulls = starts.map(([x, y], k) => sim.spawn(k === 0 ? leadType : gunner, 0, fx.from(x), fx.from(y), EAST));
    const foe = sim.spawn(target, 1, fx.from(opts.foeX ?? 24.5), fx.from(20.5));
    sim.identifyTo(0, foe);
    sim.queueCommand({ kind: 'attack', ids: hulls, target: foe });
    /** Shots fired so far, by shooter id. */
    const shots = new Map<number, number>();
    /** Runs `seconds`; the worst overlap of any pair once `from` seconds have passed. */
    const run = (seconds: number, from = 0, each?: (t: number) => void): number => {
      let worst = 0;
      for (let t = 0; t < seconds * 20; t++) {
        sim.identifyTo(0, foe);
        each?.(t);
        for (const e of sim.tick()) if (e.kind === 'fire') shots.set(e.shooter, (shots.get(e.shooter) ?? 0) + 1);
        if (t >= from * 20)
          for (let a = 0; a < hulls.length; a++)
            for (let b = a + 1; b < hulls.length; b++)
              if (sim.state.alive[hulls[a]] === 1 && sim.state.alive[hulls[b]] === 1) worst = Math.max(worst, overlap(sim, hulls[a], hulls[b]));
      }
      return worst;
    };
    /** Tiles between two units' centres. */
    const apart = (a: number, b: number): number =>
      Math.hypot(fx.toNumber(fx.sub(sim.state.posX[a], sim.state.posX[b])), fx.toNumber(fx.sub(sim.state.posY[a], sim.state.posY[b])));
    return { sim, hulls, foe, run, shots, apart };
  }

  // The sim-guard read of this change found the first version of it stacking a column. stepFocus started every
  // queued hull's leg again each tick, so a follower that stepMovement reached BEFORE the hull ahead of it (a lower
  // id) saw a mover, not a stopped hull; B+ could not end its leg, its valve opened and it drove in to rest inside.
  // Three abreast never showed it. A queued hull now tries its step on its own turn in stepMovement, and reads as
  // stopped to everyone else until it has really moved.
  it.each([
    ['three in column, the lead with the highest id', [5.5, 8.5, 11.5]],
    ['three in column, the lead with the lowest id', [11.5, 8.5, 5.5]],
    ['four in column, the lead with the highest id', [2.5, 5.5, 8.5, 11.5]],
    ['four in column, ids in no order', [8.5, 2.5, 11.5, 5.5]],
  ] as const)('%s: they queue nose to tail and none rests inside another', (_name, xs) => {
    const { sim, hulls, foe, run } = ringAttack(xs.map((x) => [x, 20.5] as const));
    expect(run(60, 10)).toBeLessThanOrEqual(3277);
    expect(hulls.map((id) => sim.state.focusTarget[id])).toEqual(hulls.map(() => foe));
    expect(hulls.map((id) => sim.state.moving[id])).toEqual(hulls.map(() => 0));
    expect(hulls.map((id) => sim.state.sepWait[id])).toEqual(hulls.map(() => 0));
    expect(hulls.filter((id) => sim.state.posX[id] >> 16 === 13 && sim.state.posY[id] >> 16 === 20)).toHaveLength(1);
  });

  it('a queued hull moves up when the one ahead of it is gone', () => {
    const { sim, hulls, run } = ringAttack([[8.5, 20.5], [11.5, 20.5]]);
    const [rear, lead] = hulls;
    run(30);
    expect([sim.state.posX[lead] >> 16, sim.state.posY[lead] >> 16]).toEqual([13, 20]);
    const restedAt = sim.state.posX[rear];
    expect(restedAt >> 16).toBeLessThan(13);
    expect(sim.state.moving[rear]).toBe(0);
    run(10);
    expect(sim.state.posX[rear]).toBe(restedAt); // holding: not a creep
    sim.debugKill(lead);
    run(20);
    expect([sim.state.posX[rear] >> 16, sim.state.posY[rear] >> 16]).toEqual([13, 20]);
    expect(sim.state.moving[rear]).toBe(0);
  });

  it('a queued hull moves up along its route, not in a straight line at the tile', () => {
    // A boulder wall west of the stand-in, x 11 and y 18..26: the way to (13, 20) from the west is round its north
    // end. Four hulls queue along that way, and the last rests west of the wall with the tile due east-south-east
    // of it, the wall between. When the queue moves up it has to take a field again: steering straight at the tile
    // would run it south down the wall's west face, away from the queue.
    const wall = [18, 19, 20, 21, 22, 23, 24, 25, 26].map((y) => [11, y] as const);
    const { sim, hulls, run } = ringAttack([[8.5, 20.5], [6.0, 20.5], [3.5, 20.5], [1.0, 20.5]], wall);
    expect(run(60, 20)).toBeLessThanOrEqual(3277);
    const last = hulls[3];
    const x0 = fx.toNumber(sim.state.posX[last]);
    expect(x0).toBeLessThan(10.5); // west of the wall
    expect(fx.toNumber(sim.state.posY[last])).toBeLessThan(18.5); // level with its north end
    sim.debugKill(hulls[0]);
    // No hull is ever under way without a field, the tick it starts again included: its first step is along the
    // route too. (Read before each tick, so it is the state the tick before left.)
    const fieldRef = (sim as unknown as { fieldRef: Int16Array | Int32Array }).fieldRef;
    let fieldless = 0;
    let underWay = 0;
    const worst = run(40, 0, () => {
      for (const id of hulls.slice(1)) {
        if (sim.state.moving[id] !== 1) continue;
        underWay++;
        if (fieldRef[id] < 0) fieldless++;
      }
    });
    expect(worst).toBeLessThanOrEqual(3277);
    expect(underWay).toBeGreaterThan(0);
    expect(fieldless).toBe(0);
    expect(hulls.slice(1).map((id) => sim.state.moving[id])).toEqual([0, 0, 0]);
    expect([sim.state.posX[hulls[1]] >> 16, sim.state.posY[hulls[1]] >> 16]).toEqual([13, 20]);
    // One place up the queue: further east, and still round the wall's end, not down its face.
    expect(fx.toNumber(sim.state.posX[last])).toBeGreaterThan(x0 + 1);
    expect(fx.toNumber(sim.state.posY[last])).toBeLessThan(18.5);
  });

  // The second sim-guard read. Every chaser of one target has the same stand-in for a goal, and a goal outlives the
  // stop that ends a leg. So to B+ ("stopped, bound for my goal tile, nearer to it") ANY stopped hull ahead looked
  // queued for the tile, however far short of it and whyever it stopped, and the hull behind parked there for good:
  // out of range, the stand-in free. A stand-in leg now queues only behind a hull that is itself on a stand-in leg
  // or holding the stand-in; any other stopped hull is a parked hull, steered round like one.
  it('a lead that stops short because its longer gun already reaches does not hold up the hull behind it', () => {
    // The target is 5 tiles inside the ring from the stand-in (13, 20). The lead's gun is good to 9 tiles and it
    // stops at about x 9.5; the follower's is good to 6, so it has to pass the lead to x 12.5 before it can fire.
    const long: UnitTypeJson = { ...GUNNER, id: 'sep_long_gun', weapons: [{ id: 'long_gun', ...GUN, range_tiles: 12, effective_range_tiles: 9 }] };
    const { sim, hulls, foe, run, shots, apart } = ringAttack([[6.5, 20.5], [3.5, 20.5]], [], { foeX: 18.5, lead: long });
    const [lead, follower] = hulls;
    expect(run(60, 20)).toBeLessThanOrEqual(3277);
    expect(apart(lead, foe)).toBeGreaterThan(8);
    expect(shots.get(lead) ?? 0).toBeGreaterThan(0);
    expect(apart(follower, foe)).toBeLessThanOrEqual(6.05);
    expect(shots.get(follower) ?? 0).toBeGreaterThan(0);
    expect(sim.state.moving[follower]).toBe(0);
  });

  it.each([
    ['halted', (sim: Sim, id: number): void => sim.queueCommand({ kind: 'halt', ids: [id] })],
    ['left with no working gun', (sim: Sim, id: number): void => sim.debugDisableFirepower(id)],
  ] as const)('a lead %s on the way does not hold up the hull behind it: that one goes round to the stand-in', (_name, stop) => {
    const { sim, hulls, foe, run } = ringAttack([[5.5, 20.5], [2.5, 20.5]]);
    const [lead, follower] = hulls;
    const worst = run(60, 0, (t) => {
      if (t === 20) stop(sim, lead);
    });
    expect(worst).toBeLessThanOrEqual(3277);
    expect(sim.state.posX[lead] >> 16).toBeLessThan(11); // stopped well short
    expect(sim.state.moving[lead]).toBe(0);
    expect(sim.state.focusTarget[follower]).toBe(foe);
    expect([sim.state.posX[follower], sim.state.posY[follower]]).toEqual([fx.from(13.5), fx.from(20.5)]);
    expect(sim.state.moving[follower]).toBe(0);
  });

  // The third sim-guard read. The rule above asks whether the stopped hull ahead is standing in, and a pinned hull
  // at rest had no flag (stepFocus skips a pinned unit, and flagged it only while it was under way). So pinning a
  // QUEUED hull made it a parked hull to the one behind, which steered, opened its valve and drove into it.
  it('a queued hull that is pinned where it waits is still in the queue: the hull behind does not drive into it', () => {
    const { sim, hulls, run } = ringAttack([[8.5, 20.5], [5.5, 20.5], [2.5, 20.5]]);
    expect(run(40, 20)).toBeLessThanOrEqual(3277);
    expect(hulls.map((h) => sim.state.moving[h])).toEqual([0, 0, 0]);
    const before = hulls.map((h) => [sim.state.posX[h], sim.state.posY[h]]);
    let pinnedTicks = 0;
    const worst = run(60, 0, (t) => {
      if (t < 20) sim.debugSuppress(hulls[1], fx.from(50));
      pinnedTicks += sim.state.pinned[hulls[1]];
    });
    expect(pinnedTicks).toBeGreaterThan(100); // pinned for seconds, and the pin has ended by the end
    expect(sim.state.pinned[hulls[1]]).toBe(0);
    expect(worst).toBeLessThanOrEqual(3277);
    expect(hulls.map((h) => [sim.state.posX[h], sim.state.posY[h]])).toEqual(before);
  });

  it('a pinned hull on an ordinary chase, to a target it can reach, is not on a stand-in leg', () => {
    // Open ground, no ring. The flag is decided by the target, never by the pin: flagged, the pinned follower would
    // queue behind the lead (it ended at x 16.8, out of reach of a target at 20.5, for good).
    const { sim, target } = world();
    const short: UnitTypeJson = { ...GUNNER, id: 'sep_short_gun', weapons: [{ id: 'short_gun', ...GUN, range_tiles: 2.8, effective_range_tiles: 1.8 }] };
    const type = sim.addUnitType(short);
    const lead = sim.spawn(type, 0, fx.from(12.5), fx.from(20.5), EAST);
    const follower = sim.spawn(type, 0, fx.from(9.5), fx.from(20.5), EAST);
    const foe = sim.spawn(target, 1, fx.from(20.5), fx.from(20.5));
    sim.identifyTo(0, foe);
    sim.queueCommand({ kind: 'attack', ids: [lead, follower], target: foe });
    const flag = (sim as unknown as { focusStandIn: Uint8Array }).focusStandIn;
    let flagged = 0;
    let pinnedTicks = 0;
    for (let t = 0; t < 200 * 20; t++) {
      sim.identifyTo(0, foe);
      if (t > 20) sim.debugSuppress(follower, fx.from(50));
      sim.tick();
      flagged += flag[follower] + flag[lead];
      pinnedTicks += sim.state.pinned[follower];
    }
    expect(pinnedTicks).toBeGreaterThan(3000);
    expect(flagged).toBe(0);
    expect(fx.toNumber(fx.sub(sim.state.posX[foe], sim.state.posX[follower]))).toBeLessThan(2.9);
  });

  it('a queued hull is one stop to the diagnostics, not one every tick', () => {
    const { sim, run } = ringAttack([[5.5, 20.5], [8.5, 20.5], [11.5, 20.5]]);
    sim.sepDiag.on = true;
    run(60);
    // Two hulls queue behind the one on the tile. Before, each logged a stop every tick it stood there: 2,000 odd.
    expect(sim.sepDiag.arrive).toBeGreaterThanOrEqual(2);
    expect(sim.sepDiag.arrive).toBeLessThanOrEqual(6);
    expect(sim.sepDiag.valve).toBe(0);
  });

  it('a follower pinned on the way keeps the stand-in rule: it does not drive into the hull ahead', () => {
    // A pinned unit still walks its leg, slowly, and stepFocus leaves a pinned unit's order alone. The first
    // version cleared the flag for it, so its leg read as a range leg again and the valve let it through.
    const { sim, hulls, run } = ringAttack([[11.5, 20.5], [8.5, 20.5]]);
    // Pinned, it crawls: 45 s to reach the hull ahead, and the valve would open 2 s after that.
    const worst = run(90, 0, (t) => {
      if (t >= 5) sim.debugSuppress(hulls[1], fx.from(50));
    });
    expect(sim.state.pinned[hulls[1]]).toBe(1);
    expect(sim.state.moving[hulls[1]]).toBe(0); // it got there, and its leg ended at contact
    expect(worst).toBeLessThanOrEqual(3277);
    expect(sim.state.sepWait[hulls[1]]).toBeLessThan(SEP_VALVE_TICKS);
  });
});
