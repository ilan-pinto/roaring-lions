// Foot separation groundwork (GH-1360 S5a-1, spec docs/superpowers/specs/2026-11-15-unit-spacing-design.md §3.3
// items 1 and 3, §4): the circle fast path, the foot grid and the pair exemptions. The sim imports no data, so every
// footprint here is a TEST-ONLY literal, and every expected number is a literal with its arithmetic beside it; the
// shipped types' circles (S5c, GH-3293) are tested in tools/src/foot_footprint.test.ts. Raw Q16.16 throughout: 65536
// is one tile, 3277 is 0.05 tile.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DW_DEVICE } from './device-world.test-helper';
import { fx, type Fx } from './fixed';
import type { FormationJson } from './formation-template';
import { Sim, type UnitTypeJson } from './sim';
import { SEP_VALVE_TICKS } from './tuning';
import { forkWitnessSeries } from './snapshot-witness';

const SENSORS = { optics: 1, sight_tiles: 2, signature: 1 };
const SOFT = { hp: 400, armor: { front: 10, side: 10, rear: 10 } };
const HULL = { hp: 3000, armor: { front: 300, side: 200, rear: 100 } };
/** A foot team as a circle of radius r: 1 tile/s is 3277 raw a tick (fx.mul(65536, DT 3277)). */
const team = (id: string, r: number, extra: Partial<UnitTypeJson> = {}): UnitTypeJson => ({
  id,
  role: 'infantry',
  hull: SOFT,
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: r, half_width_tiles: r } },
  sensors: SENSORS,
  ...extra,
});
/** A 2 x 1 tile hull (half length 1.0, half width 0.5, centred), 3 tiles/s, 90 degrees/s, with four seats. */
const CARRIER: UnitTypeJson = {
  id: 'fs5_carrier',
  role: 'apc',
  hull: { ...HULL, transport_slots: 4 },
  mobility: { speed_tiles_s: 3, turn_rate_deg_s: 90, footprint: { half_length_tiles: 1.0, half_width_tiles: 0.5 } },
  sensors: SENSORS,
};

const EAST = 0;
interface Internals {
  sepWait: Uint8Array;
  sepLast: Uint8Array;
  sepOff: Uint8Array;
  sepFootN: number;
  sepHitStationary: boolean;
  buildSepGrid(): void;
  sepBlockedBy(i: number, px: Fx, py: Fx, nx: Fx, ny: Fx): number;
  seat(car: number, id: number): void;
}
const raw = (sim: Sim): Internals => sim as unknown as Internals;
const carriedBy = (sim: Sim): Int32Array => (sim as unknown as { carriedBy: Int32Array }).carriedBy;
const f = fx.from;
function go(sim: Sim, id: number, x: number, y: number): void {
  sim.queueCommand({ kind: 'move', ids: [id], x: f(x), y: f(y), exact: true });
}
/** Centre distance, raw: the test's own measure (fx.sqrt of the squared raw distance). */
function dist(sim: Sim, a: number, b: number): Fx {
  const dx = sim.state.posX[a] - sim.state.posX[b];
  const dy = sim.state.posY[a] - sim.state.posY[b];
  return fx.sqrt(fx.mul(dx, dx) + fx.mul(dy, dy));
}

/**
 * Runs `ticks` ticks and checks GH-421's rule on every one: while the mover's valve is shut (its count below
 * SEP_VALVE_TICKS before the tick), a tick that ends inside contact (`contact` tiles) never ends nearer than it began.
 * The distance is the test's own, in floating point (Math as the oracle): centre to centre, or, with `segment`, the
 * mover's hull segment (half length 1.0 less half width 0.5 along its facing) to the other's centre. The other body
 * has no order, and every tick it must stand exactly where it began (no push). Returns how many ticks the mover spent
 * inside 0.05 tile of contact with its valve shut, so a caller can see the rule was met.
 */
function noDeeperWhileShut(sim: Sim, mover: number, other: number, contact: number, ticks: number, segment = false): number {
  const gap = (): number => {
    const ox = sim.state.posX[other] / 65536;
    const oy = sim.state.posY[other] / 65536;
    const mx = sim.state.posX[mover] / 65536;
    const my = sim.state.posY[mover] / 65536;
    if (!segment) return Math.hypot(mx - ox, my - oy);
    const a = (sim.state.facing[mover] / 65536) * 2 * Math.PI;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const t = Math.max(-0.5, Math.min(0.5, (ox - mx) * ux + (oy - my) * uy));
    return Math.hypot(mx + ux * t - ox, my + uy * t - oy);
  };
  const x0 = sim.state.posX[other];
  const y0 = sim.state.posY[other];
  let held = 0;
  for (let tick = 1; tick <= ticks; tick++) {
    const shut = raw(sim).sepWait[mover] < SEP_VALVE_TICKS;
    const before = gap();
    sim.tick();
    const after = gap();
    expect(sim.state.posX[other], `tick ${tick}`).toBe(x0);
    expect(sim.state.posY[other], `tick ${tick}`).toBe(y0);
    if (!shut) continue;
    if (after < contact - 1e-4) expect(after, `tick ${tick}`).toBeGreaterThanOrEqual(before - 1e-4);
    if (after < contact + 0.05) held++;
  }
  return held;
}

describe('the circle fast path, two circles (GH-1360 §3.3 item 1)', () => {
  // Two circles of r 0.5: contact at 1.0 tile, 65536 raw, so (r_i + r_j)^2 is exactly 65536 too.
  function pair(): { sim: Sim; a: number; b: number } {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const t = sim.addUnitType(team('fs5_r50', 0.5));
    const a = sim.spawn(t, 0, f(10), f(10), EAST);
    const b = sim.spawn(t, 0, f(12), f(10), EAST);
    raw(sim).buildSepGrid();
    return { sim, a, b };
  }

  it('a step that ends exactly touching is apart; a step one raw unit closer is blocked by the stationary circle', () => {
    const { sim, a, b } = pair();
    // b from 12.0 to 11.0: the centres end 1.0 apart, newSq 65536, not below 65536.
    expect(raw(sim).sepBlockedBy(b, f(12), f(10), f(11), f(10))).toBe(-1);
    // to 11.0 less one raw unit: newSq = fx.mul(65535, 65535) = 65534 < 65536, and nearer than 65536 * 4 before.
    expect(raw(sim).sepBlockedBy(b, f(12), f(10), f(11) - 1, f(10))).toBe(a);
    expect(raw(sim).sepHitStationary).toBe(true);
  });

  it('inside contact, a step that keeps the distance is not blocked (no deeper); one that closes it is', () => {
    const { sim, a, b } = pair();
    // b at (10.5, 10) to (10, 10.5): 0.5 tile from a before and after, newSq = oldSq = 16384. Equal is not deeper.
    expect(raw(sim).sepBlockedBy(b, f(10.5), f(10), f(10), f(10.5))).toBe(-1);
    // to (10.25, 10): 0.25 from a, 4096 < 16384.
    expect(raw(sim).sepBlockedBy(b, f(10.5), f(10), f(10.25), f(10))).toBe(a);
  });

  it('two circles spawned inside each other: one ordered away leaves at once, and its valve never moves', () => {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const t = sim.addUnitType(team('fs5_r45', 0.45));
    const stay = sim.spawn(t, 0, f(10.5), f(10.5), EAST);
    const leave = sim.spawn(t, 0, f(10.5), f(10.5), EAST);
    go(sim, leave, 20.5, 10.5);
    const x0 = sim.state.posX[stay];
    let clearAt = -1;
    for (let tick = 1; tick <= 60; tick++) {
      sim.tick();
      expect(sim.state.posX[stay]).toBe(x0);
      expect(raw(sim).sepWait[leave], `tick ${tick}`).toBe(0);
      if (clearAt < 0 && dist(sim, stay, leave) >= f(0.9)) clearAt = tick;
    }
    // 0.9 tile at 3277 raw a tick: 58982 / 3277 = 17.99, so clear on tick 18. Blocked, it would stand 20 ticks to the
    // valve first.
    expect(clearAt).toBe(18);
  });

  it('a team walking into a parked team: the parked one never moves, and no tick with the valve shut takes it deeper inside contact', () => {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const t = sim.addUnitType(team('fs5_r45', 0.45));
    const parked = sim.spawn(t, 0, f(15.5), f(10.5), EAST);
    const walker = sim.spawn(t, 0, f(8.5), f(10.5), EAST);
    go(sim, walker, 22.5, 10.5);
    const refused = noDeeperWhileShut(sim, walker, parked, 0.9, 400);
    // It did meet contact and was held there (the spec is not vacuous), and it got to its goal in the end.
    expect(refused).toBeGreaterThan(0);
    expect(sim.state.moving[walker]).toBe(0);
    expect(fx.toNumber(sim.state.posX[walker])).toBeCloseTo(22.5, 3);
  });
});

describe('the circle fast path, steering and B+ (GH-1360 §3.3 item 1)', () => {
  it('an off-axis walker meeting a parked team steers to the far side, away from it', () => {
    // The walker runs east on y = 10.3, 0.2 tile NORTH (y down) of the parked team's centre line: going round it on
    // the north is the side away from it. The steer is read off the sign of the closest-point vector (walker minus
    // parked); turned the wrong way, both candidates point into the team, are refused, and the walker stands. (Past
    // the first steer the flow field pulls it back each tick and it reaches the valve in the end, GH-421's livelock
    // at a small body's pace; that is S5a-2's and S5c's to measure, not this spec's.)
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const t = sim.addUnitType(team('fs5_r45', 0.45));
    const parked = sim.spawn(t, 0, f(15.5), f(10.5), EAST);
    const walker = sim.spawn(t, 0, f(8.5), f(10.3), EAST);
    go(sim, walker, 22.5, 10.3);
    let firstSteer: Fx | null = null; // the y step of the first tick the walker was blocked
    let northmost = sim.state.posY[walker];
    for (let tick = 1; tick <= 400; tick++) {
      const y0 = sim.state.posY[walker];
      sim.tick();
      if (firstSteer === null && raw(sim).sepLast[walker] === 1) firstSteer = sim.state.posY[walker] - y0;
      if (sim.state.posY[walker] < northmost) northmost = sim.state.posY[walker];
    }
    expect(firstSteer).not.toBeNull();
    expect(firstSteer ?? 0).toBeLessThan(0); // north, the far side: a step, not a stand
    expect(northmost).toBeLessThan(f(10.3));
    expect(dist(sim, walker, parked)).toBeGreaterThan(f(5));
    expect(sim.state.moving[walker]).toBe(0);
  });

  it('B+: a team sent exact to a point a stationary team covers ends its leg at contact, not inside it', () => {
    // The first team stands at (15.5, 10.5). The second is sent from the east to (16.2, 10.5): 0.7 tile from the
    // first, inside contact (0.9), and in ANOTHER tile, so B+'s same-goal-tile rule does not decide it and the body
    // compare (the circle's squared one) must. It stops where it meets the first: about 0.9 out, never at 0.7.
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const t = sim.addUnitType(team('fs5_r45', 0.45));
    const first = sim.spawn(t, 0, f(10.5), f(10.5), EAST);
    const second = sim.spawn(t, 0, f(22.5), f(10.5), EAST);
    go(sim, first, 15.5, 10.5);
    sim.sepDiag.on = true;
    for (let tick = 1; tick <= 120; tick++) sim.tick(); // 5 tiles at 0.05 a tick: there on tick 100
    expect([sim.state.posX[first], sim.state.moving[first]]).toEqual([f(15.5), 0]);
    go(sim, second, 16.2, 10.5);
    let stoppedAt = -1;
    for (let tick = 1; tick <= 300 && stoppedAt < 0; tick++) {
      sim.tick();
      if (sim.state.moving[second] === 0) stoppedAt = tick;
    }
    // 22.5 to contact at 15.5 + 0.9 = 16.4 is 6.1 tiles: 122 ticks at 0.05.
    expect(stoppedAt).toBe(122);
    expect(sim.sepDiag.arrive).toBe(1);
    expect(dist(sim, first, second)).toBeGreaterThanOrEqual(f(0.85));
    expect(dist(sim, first, second)).toBeLessThan(f(0.95));
    expect(raw(sim).sepWait[second]).toBe(0);
  });
});

// GH-3322: the case a shipped plan met once foot teams have bodies (Bir Tarsha III): the carrier sent to a tile is
// knocked out short of it, and the team sent to the same tile afterwards stood behind it for good.
describe('a team sent to the tile a knocked-out hull was bound for (GH-3322)', () => {
  function scene(killed: boolean): { sim: Sim; hull: number; t: number; x0: Fx } {
    const sim = new Sim({ seed: 3, width: 48, height: 32, capacity: 8 });
    const ht = sim.addUnitType(CARRIER);
    const tt = sim.addUnitType(team('fs5_r40', 0.4));
    const hull = sim.spawn(ht, 0, f(8.5), f(10.5), EAST);
    const t = sim.spawn(tt, 0, f(4.5), f(10.5), EAST);
    go(sim, hull, 30.5, 10.5);
    for (let tick = 0; tick < 60; tick++) sim.tick();
    sim.state.moving[hull] = 0;
    if (killed) {
      sim.state.mobilityKilled[hull] = 1;
      (sim as unknown as { fieldRef: Int32Array }).fieldRef[hull] = -1;
    }
    const x0 = sim.state.posX[hull];
    go(sim, t, 30.5, 10.5);
    return { sim, hull, t, x0 };
  }

  it('it gets past the hull and arrives on the tile; the hull never moves', () => {
    const { sim, hull, t, x0 } = scene(true);
    for (let tick = 0; tick < 700; tick++) { // 26 tiles at 0.05 a tick is 520 ticks; the rest is the way round
      sim.tick();
      expect(sim.state.posX[hull]).toBe(x0);
    }
    expect(sim.state.moving[t]).toBe(0);
    expect(Math.abs(sim.state.posX[t] - f(30.5))).toBeLessThanOrEqual(f(0.1));
    expect(Math.abs(sim.state.posY[t] - f(10.5))).toBeLessThanOrEqual(f(0.1));
  });

  it('the control: behind a hull that stopped short and can still move, it stops at contact as before', () => {
    const { sim, hull, t, x0 } = scene(false);
    for (let tick = 0; tick < 700; tick++) sim.tick();
    expect(sim.state.posX[hull]).toBe(x0);
    expect(sim.state.moving[t]).toBe(0);
    // Behind its tail: the hull's segment ends 0.5 behind its centre, and contact is 0.5 + 0.4 from there.
    expect(sim.state.posX[t]).toBeLessThan(x0 - f(1.3));
    expect(sim.state.posX[t]).toBeGreaterThan(x0 - f(1.6));
  });

  // GH-3341, the same table as separation.test.ts's, with a team following: a knocked-out hull is a PARKED hull, whatever goal or order it carries.
  type Carry = (sim: Sim, h: number) => void;
  const goalOf = (sim: Sim): { goalX: Int32Array; goalY: Int32Array } => sim as unknown as { goalX: Int32Array; goalY: Int32Array };
  const CARRIES: readonly (readonly [string, Carry, number])[] = [
    ['the goal it had when it fell', (sim, h) => { goalOf(sim).goalX[h] = f(30.5); goalOf(sim).goalY[h] = f(10.5); }, 0],
    ['an order to the same tile, given after it fell', (sim, h) => go(sim, h, 30.5, 10.5), 1],
    ['an order to another tile, given after it fell', (sim, h) => go(sim, h, 40.5, 10.5), 1],
  ];
  function past(x: number, carry?: Carry): { end: number[]; hullMoving: number; hullAt: Fx } {
    const sim = new Sim({ seed: 3, width: 48, height: 32, capacity: 8 });
    const ht = sim.addUnitType(CARRIER);
    const tt = sim.addUnitType(team('fs5_r40', 0.4));
    const hull = sim.spawn(ht, 0, f(x), f(10.5), EAST);
    const t = sim.spawn(tt, 0, f(22.5), f(10.5), EAST);
    if (carry) {
      sim.state.mobilityKilled[hull] = 1;
      carry(sim, hull);
    }
    go(sim, t, 30.5, 10.5);
    for (let tick = 0; tick < 500; tick++) sim.tick();
    return { end: [sim.state.posX[t], sim.state.posY[t], sim.state.facing[t], sim.state.moving[t]], hullMoving: sim.state.moving[hull], hullAt: sim.state.posX[hull] };
  }
  describe.each(CARRIES)('carrying %s', (_name, carry, moving) => {
    it.each([28.4, 28.9, 29.2, 29.6, 30.5])('at x %f the team ends exactly where it ends past a parked hull', (x) => {
      const out = past(x, carry);
      expect(out.hullAt).toBe(f(x));
      expect(out.hullMoving).toBe(moving);
      expect(out.end).toEqual(past(x).end);
      expect(out.end[3]).toBe(0);
    });
  });
  it('the table is not one answer fifteen times: a team takes the tile past a hull short of it, and stops against one that stands on it', () => {
    expect(past(28.4).end.slice(0, 2)).toEqual([f(30.5), f(10.5)]);
    // Contact is 0.5 (the segment's end) + 0.5 + 0.4 from the hull's centre: 29.1.
    expect(Math.abs(past(30.5).end[0] - f(29.1))).toBeLessThanOrEqual(f(0.15));
  });
});

// GH-3293: a halted body kept the tile it had been sent to, so the next one sent there took it for the head of a queue,
// stopped behind it and counted its own order as done, however far short. Tanks did this before teams had bodies.
describe('a unit sent to the tile a halted unit was bound for goes on to it', () => {
  type Order = (sim: Sim, id: number) => void;
  const move: Order = (sim, id) => go(sim, id, 30.5, 10.5);
  // The order a camp gives everyone it builds, to one rally point.
  const rally: Order = (sim, id) => sim.queueCommand({ kind: 'attackMove', ids: [id], x: f(30.5), y: f(10.5) });
  const team40 = team('fs5_r40', 0.4);
  // Ticks: 26 tiles is 520 at a team's 0.05 a tick and 174 at a hull's 0.15; the rest is the way round.
  it.each([
    ['a team behind a team', team40, team40, move, 700],
    ['a hull behind a hull', CARRIER, CARRIER, move, 400],
    ['a team behind a hull', CARRIER, team40, move, 700],
    ['two teams to one rally point', team40, team40, rally, 700],
  ] as const)('%s', (_name, firstType, secondType, order, ticks) => {
    const sim = new Sim({ seed: 3, width: 48, height: 32, capacity: 8 });
    const a = sim.addUnitType(firstType);
    const b = firstType === secondType ? a : sim.addUnitType(secondType);
    const first = sim.spawn(a, 0, f(8.5), f(10.5), EAST);
    order(sim, first);
    for (let tick = 0; tick < 60; tick++) sim.tick();
    sim.queueCommand({ kind: 'halt', ids: [first] });
    sim.tick();
    const [x0, y0] = [sim.state.posX[first], sim.state.posY[first]];
    expect(x0).toBeGreaterThan(f(11)); // it was on its way
    expect(x0).toBeLessThan(f(20)); // and is well short
    const second = sim.spawn(b, 0, f(4.5), f(10.5), EAST);
    order(sim, second);
    for (let tick = 0; tick < ticks; tick++) sim.tick();
    expect(sim.state.moving[second]).toBe(0);
    expect(Math.abs(sim.state.posX[second] - f(30.5))).toBeLessThanOrEqual(f(0.1));
    expect(Math.abs(sim.state.posY[second] - f(10.5))).toBeLessThanOrEqual(f(0.1));
    // The halted one stays halted, where it stood.
    expect([sim.state.moving[first], sim.state.posX[first], sim.state.posY[first]]).toEqual([0, x0, y0]);
  });
});

// The halt above writes the unit's own position as its goal, so "stopped at its goal" is true of it wherever it stands. Two
// steps ask exactly that, and each has a halt that is not a player's order: the find of a device, and a Column's contact drill.
describe('a halt on the way is not an arrival (GH-3293)', () => {
  it.each([['no body', 0], ['a body', 0.4]] as const)('%s: a team halted by its find of a device, bound for its tunnel, does not go under there', (_n, r) => {
    const sim = new Sim({ seed: 5, width: 40, height: 14, capacity: 16, humanHeld: [true, true] });
    const route = sim.addTunnel({ id: 't', points: [[30, 6], [36, 6]], dig_tiles_per_s: 1, pre_dug: true, side: 1 });
    const body = r > 0 ? { footprint: { half_length_tiles: r, half_width_tiles: r } } : {};
    const type = sim.addUnitType({ ...team('fs5_finder', 0.4), sensors: { optics: 1, sight_tiles: 6, signature: 1 }, abilities: ['defuse'], mobility: { speed_tiles_s: 1, ...body } });
    sim.addDeviceType(DW_DEVICE);
    sim.addDevice('dw_charge', 14, 6, 0);
    const u = sim.spawn(type, 1, f(4.5), f(6.5));
    sim.queueCommand({ kind: 'enterTunnel', ids: [u], tunnel: route });
    let found = false;
    for (let tick = 0; tick < 200; tick++) found = sim.tick().some((e) => e.kind === 'deviceContact' && e.level === 'identified') || found;
    expect(found).toBe(true);
    expect(sim.state.moving[u]).toBe(0);
    expect(sim.state.posX[u]).toBeLessThan(f(12)); // the mouth is at tile 30
    expect(sim.state.tunnelIn[u]).toBe(-1);
    // And its order is over, as a halt order ends it: put on the mouth later, it does not go under either.
    sim.state.posX[u] = f(30.5);
    sim.tick();
    expect(sim.state.tunnelIn[u]).toBe(-1);
  });

  interface Med {
    medState: Uint8Array;
    medTarget: Int32Array;
    fmDuty: Uint8Array;
    fgState: Uint8Array;
    startDrag(m: number, w: number, tile: number): void;
  }
  it.each([['no body', 0], ['a body', 0.45]] as const)("%s: a medic dragging a man clear when his Column halts takes him the whole way", (_n, r) => {
    const sim = new Sim({ seed: 3, width: 48, height: 48, capacity: 32 });
    sim.addUnitType({ id: 'fs5_down', role: 'wounded', hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true }, mobility: { speed_tiles_s: 0.12 }, sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 } });
    const body = r > 0 ? { footprint: { half_length_tiles: r, half_width_tiles: r } } : {};
    const rifles = sim.addUnitType({ ...team('fs5_rifles', 0.4), hull: { ...SOFT, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'fs5_down' } }, mobility: { speed_tiles_s: 1 } });
    const medic = sim.addUnitType({
      ...team('fs5_medic', 0.45), abilities: ['rescue'], hull: { ...SOFT, hp: 200, figures: 2, transport_slots: 1, can_carry: ['wounded'] },
      mobility: { speed_tiles_s: 1, ...body }, rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 },
    });
    sim.addFormationType(JSON.parse(readFileSync(new URL('../../../data/formations/column.json', import.meta.url), 'utf8')) as FormationJson);
    const a = sim.spawn(rifles, 0, f(24.5), f(30.5));
    const b = sim.spawn(rifles, 0, f(25.5), f(30.5));
    const m = sim.spawn(medic, 0, f(24.5), f(31.5));
    sim.queueCommand({ kind: 'move', ids: [a, b, m], x: f(24.5), y: f(8.5), formation: 'column' });
    for (let tick = 0; tick < 30; tick++) sim.tick();
    // One man of `a` goes down with nobody to blame for it, so the Column marches on and the medic is called out to him.
    sim.debugSplash(sim.state.posX[a], sim.state.posY[a], fx.fromInt(100), fx.fromInt(100), f(0.2), -1, -1);
    const med = sim as unknown as Med;
    for (let tick = 0; tick < 10 && med.medTarget[m] < 0; tick++) sim.tick();
    const w = med.medTarget[m];
    expect(w).toBeGreaterThanOrEqual(0);
    expect(med.fmDuty[m]).toBe(2); // OUT
    // Poked: he takes hold of the man at once, with a tile two west to drag him to (the sim's own writer of a drag).
    sim.state.posX[w] = sim.state.posX[m];
    sim.state.posY[w] = sim.state.posY[m];
    const tx = (sim.state.posX[m] >> 16) - 2;
    med.startDrag(m, w, (sim.state.posY[m] >> 16) * 48 + tx);
    const dragging = med.medState[m];
    expect(med.fgState[0]).toBe(1); // marching
    // An enemy's round lands by `b`: that is the contact, and its halt drill runs over every member, the medic too.
    const foe = sim.spawn(rifles, 1, f(40.5), f(40.5));
    sim.debugSplash(sim.state.posX[b], sim.state.posY[b], fx.fromInt(1), 0, f(0.2), foe, -1);
    for (let tick = 0; tick < 3; tick++) sim.tick();
    expect(med.fgState[0]).toBe(3); // in contact
    expect(med.medState[m]).toBe(dragging);
    for (let tick = 0; tick < 300 && med.medState[m] === dragging; tick++) sim.tick();
    expect(sim.state.posX[m]).toBe(fx.fromInt(tx) + 32768);
  });
});

describe('the circle fast path, a circle against a hull (GH-1360 §3.3 item 1)', () => {
  // The hull at (10, 10) facing east: segment x 9.5..10.5 on y = 10 (half length 1.0 less half width 0.5), radius
  // 0.5. A circle of r 0.5 is in contact with it at 1.0 tile from the segment.
  function pair(): { sim: Sim; hull: number; c: number } {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const ht = sim.addUnitType(CARRIER);
    const ct = sim.addUnitType(team('fs5_r50', 0.5));
    const hull = sim.spawn(ht, 0, f(10), f(10), EAST);
    const c = sim.spawn(ct, 0, f(10), f(12), EAST);
    raw(sim).buildSepGrid();
    return { sim, hull, c };
  }

  it('a circle stepping onto the flank: exactly touching is apart, one raw unit closer is blocked', () => {
    const { sim, hull, c } = pair();
    // The closest point is (10, 10) on the segment: 1.0 tile, 65536, not below (0.5 + 0.5)^2 = 65536.
    expect(raw(sim).sepBlockedBy(c, f(10), f(12), f(10), f(11))).toBe(-1);
    expect(raw(sim).sepBlockedBy(c, f(10), f(12), f(10), f(11) - 1)).toBe(hull);
  });

  it('beyond the nose the closest point is the segment end, not the centre', () => {
    const { sim, hull, c } = pair();
    // (11.4, 10): 0.9 tile from the nose end (10.5, 10) -> blocked from 2 tiles out. From the CENTRE it is 1.4,
    // which a centre-only test would call apart.
    expect(raw(sim).sepBlockedBy(c, f(12.5), f(10), f(11.4), f(10))).toBe(hull);
    // (11.6, 10): 1.1 tile from the nose end, apart.
    expect(raw(sim).sepBlockedBy(c, f(12.5), f(10), f(11.6), f(10))).toBe(-1);
  });

  it('a circle spawned inside a parked hull walks straight out, and its valve never moves', () => {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const ht = sim.addUnitType(CARRIER);
    const ct = sim.addUnitType(team('fs5_r45', 0.45));
    const hull = sim.spawn(ht, 0, f(10.5), f(10.5), EAST);
    const c = sim.spawn(ct, 0, f(10.5), f(10.5), EAST);
    go(sim, c, 10.5, 20.5);
    const x0 = sim.state.posX[hull];
    for (let tick = 1; tick <= 40; tick++) {
      sim.tick();
      expect(sim.state.posX[hull]).toBe(x0);
      expect(raw(sim).sepWait[c], `tick ${tick}`).toBe(0);
    }
    // 40 unblocked steps south: 10.5 + 40 x 0.05 = 12.5 (40 x 3277 = 131080 raw from 688128).
    expect(sim.state.posY[c]).toBe(f(10.5) + 40 * 3277);
  });

  it('a hull walking into a parked team: the team never moves, and no tick with the valve shut takes it deeper inside contact', () => {
    const sim = new Sim({ seed: 3, width: 40, height: 32, capacity: 8 });
    const ht = sim.addUnitType(CARRIER);
    const ct = sim.addUnitType(team('fs5_r45', 0.45));
    const parked = sim.spawn(ct, 0, f(20.5), f(10.5), EAST);
    const hull = sim.spawn(ht, 0, f(8.5), f(10.5), EAST);
    go(sim, hull, 32.5, 10.5);
    // The hull's own body against the team's: the oracle is the segment, measured here in floating point.
    const refused = noDeeperWhileShut(sim, hull, parked, 0.95, 300, true);
    expect(refused).toBeGreaterThan(0);
    expect(sim.state.moving[hull]).toBe(0);
    expect(fx.toNumber(sim.state.posX[hull])).toBeCloseTo(32.5, 3);
  });
});

describe('the foot grid (GH-1360 §4)', () => {
  // A 3.5 x 1 hull (half length 1.75, the longest the hull grid takes: 2 x 1.75 + 0.5 = 4) and a circle of r 0.75
  // (the widest the foot grid takes: 2 x 0.75 + 0.5 = 2). They overlap at up to 1.25 + 0.5 + 0.75 = 2.5 tiles
  // between centres along the axis, beyond the 2 tiles a 3 x 3 visit of 2-tile cells is sure to reach.
  const LONG: UnitTypeJson = { ...CARRIER, id: 'fs5_long', mobility: { ...CARRIER.mobility, footprint: { half_length_tiles: 1.75, half_width_tiles: 0.5 } } };
  it('a hull mover sees a circle 2.4 tiles ahead across two cell edges: the 5 x 5 visit', () => {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const ht = sim.addUnitType(LONG);
    const ct = sim.addUnitType(team('fs5_r75', 0.75));
    const hull = sim.spawn(ht, 0, f(13.85), f(10.5), EAST);
    const c = sim.spawn(ct, 0, f(16.3), f(10.5), EAST);
    raw(sim).buildSepGrid();
    expect(raw(sim).sepFootN).toBe(1);
    // n = 13.9 is in foot cell 6 (12..14); the circle at 16.3 is in cell 8, two cells over. Nose end after the step
    // 13.9 + 1.25 = 15.15: gap 1.15 < 1.25 (0.5 + 0.75), and nearer than 1.2 before -> blocked.
    expect(raw(sim).sepBlockedBy(hull, f(13.85), f(10.5), f(13.9), f(10.5))).toBe(c);
  });

  it('a circle wider than the foot grid takes is refused at registration; the widest it takes is not', () => {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 4 });
    expect(() => sim.addUnitType(team('fs5_r80', 0.8))).toThrow(/foot separation grid/);
    expect(() => sim.addUnitType(team('fs5_r75', 0.75))).not.toThrow();
  });

  it('a half length below the half width is refused: a circle declares them equal (the radius is read one way)', () => {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 4 });
    const fat = (len: number, wid: number): UnitTypeJson => ({ ...team(`fs5_fat_${len}_${wid}`, wid), mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: len, half_width_tiles: wid } } });
    expect(() => sim.addUnitType(fat(0.3, 0.45))).toThrow(/half length below its half width/);
    expect(() => sim.addUnitType(fat(0, 0.45))).toThrow(/half length below its half width/);
    expect(() => sim.addUnitType(fat(0.45, 0.45))).not.toThrow();
    expect(() => sim.addUnitType(fat(1.0, 0.5))).not.toThrow();
  });

  it('a world of hulls alone leaves the foot grid empty', () => {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const ht = sim.addUnitType(CARRIER);
    const a = sim.spawn(ht, 0, f(8.5), f(10.5), EAST);
    sim.spawn(ht, 0, f(20.5), f(10.5), EAST);
    go(sim, a, 28.5, 10.5);
    for (let tick = 0; tick < 50; tick++) {
      sim.tick();
      expect(raw(sim).sepFootN).toBe(0);
    }
  });
});

describe('pair exemption: a boarder and its carrier (GH-1360 §3.3 item 3)', () => {
  // A Namer's footprint (half length 1.22, half width 0.69): from the tail a team of r 0.45 meets it at
  // 0.53 (half the segment) + 0.69 + 0.45 = 1.67 tiles from its centre, OUTSIDE LOAD_RANGE (1.5).
  const NAMER: UnitTypeJson = { ...CARRIER, id: 'fs5_namer', mobility: { ...CARRIER.mobility, footprint: { half_length_tiles: 1.22, half_width_tiles: 0.69 } } };
  it('a team boarding a parked hull from behind walks straight in: never blocked, never steered', () => {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const ht = sim.addUnitType(NAMER);
    const ct = sim.addUnitType(team('fs5_r45', 0.45));
    const car = sim.spawn(ht, 0, f(12.5), f(10.5), EAST);
    const rider = sim.spawn(ct, 0, f(6.5), f(10.5), EAST);
    sim.queueCommand({ kind: 'load', ids: [rider], carrier: car });
    let aboard = -1;
    for (let tick = 1; tick <= 200 && aboard < 0; tick++) {
      sim.tick();
      if (carriedBy(sim)[rider] === car) aboard = tick;
      else {
        expect(raw(sim).sepLast[rider], `tick ${tick}`).toBe(0);
        expect(sim.state.posY[rider], `tick ${tick}`).toBe(f(10.5)); // straight along the axis, no steer
      }
    }
    // 6 - 1.5 = 4.5 tiles at 0.05 a tick: within 1.5 of the centre on tick 90, seated by stepTransport that tick.
    expect(aboard).toBe(90);
    // Aboard he is no participant: the next build finds no circle, and the foot grid is not walked.
    sim.tick();
    expect(raw(sim).sepFootN).toBe(0);
  });
});

describe('pair exemption: a medic and his casualty (GH-1360 §3.3 item 3)', () => {
  const WOUNDED: UnitTypeJson = {
    id: 'fs5_wounded',
    role: 'wounded',
    hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
    mobility: { speed_tiles_s: 0.12, footprint: { half_length_tiles: 0.75, half_width_tiles: 0.75 } },
    sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
  };
  /** 400 hp / 4 men, chance 1, bleed 60 s: a 100-hp hit sheds one DOWN wounded where the squad stands. No footprint. */
  const BLEEDER: UnitTypeJson = {
    id: 'fs5_bleeder',
    role: 'infantry',
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'fs5_wounded' } },
    mobility: { speed_tiles_s: 0.9 },
    sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  };
  const SHOOTER: UnitTypeJson = { id: 'fs5_shooter', role: 'infantry', hull: SOFT, mobility: { speed_tiles_s: 0.9 }, sensors: SENSORS };
  /** A medic whose body is a 3.5-tile hull (test-only): his nose meets an r 0.75 casualty 1.25 + 0.5 + 0.75 = 2.5 tiles
   *  from his centre, outside the 2 tiles at which he stops to treat (MEDIC_TREAT_REACH_SQ). One seat, treats in 6 s. */
  const MEDIC: UnitTypeJson = {
    id: 'fs5_medic',
    role: 'infantry',
    abilities: ['rescue'],
    hull: { hp: 200, armor: { front: 10, side: 10, rear: 10 }, transport_slots: 1, can_carry: ['wounded'] },
    mobility: { speed_tiles_s: 1, turn_rate_deg_s: 90, footprint: { half_length_tiles: 1.75, half_width_tiles: 0.5 } },
    sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
    rescue: { radius_tiles: 12, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 },
  };
  it('a medic walking up to a casualty nose first reaches him and treats him; it never stops at contact short of him', () => {
    const sim = new Sim({ seed: 0x7070_0004, width: 32, height: 20, capacity: 16 });
    const wt = sim.addUnitType(WOUNDED);
    const bt = sim.addUnitType(BLEEDER);
    const st = sim.addUnitType(SHOOTER);
    const mt = sim.addUnitType(MEDIC);
    const shooter = sim.spawn(st, 1, f(30.5), f(18.5), EAST);
    const squad = sim.spawn(bt, 0, f(16.5), f(10.5), EAST);
    const w = sim.entityCount;
    (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(squad, fx.fromInt(100), shooter);
    expect([sim.state.woundState[w], sim.state.typeIdx[w]]).toEqual([1, wt]);
    const medic = sim.spawn(mt, 0, f(8.5), f(10.5), EAST);
    let treated = -1;
    for (let tick = 1; tick <= 400 && treated < 0; tick++) {
      sim.tick();
      if (sim.state.woundState[w] === 2) treated = tick;
    }
    // 8 tiles to the casualty, stopping at 2: 6 tiles at 0.05 a tick is 120 ticks, then 6 s (120 ticks) of treatment.
    // Without the exemption his nose meets the casualty at 2.5 tiles: B+ ends the leg there (the casualty's body covers
    // the goal), the next tick sends him again, and he is never treated.
    expect(treated).toBe(240);
    expect(dist(sim, medic, w)).toBeLessThanOrEqual(f(2));
  });
});

describe('pair exemption: a medic delivering a casualty and the carrier he hands it to (GH-3293, the S5c note on GH-1360)', () => {
  const WOUNDED: UnitTypeJson = {
    id: 'fs5c_wounded', role: 'wounded', hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
    mobility: { speed_tiles_s: 0.12 }, sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
  };
  const BLEEDER: UnitTypeJson = {
    id: 'fs5c_bleeder', role: 'infantry',
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'fs5c_wounded' } },
    mobility: { speed_tiles_s: 0.9 }, sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  };
  const SHOOTER: UnitTypeJson = { id: 'fs5c_shooter', role: 'infantry', hull: SOFT, mobility: { speed_tiles_s: 0.9 }, sensors: SENSORS };
  /** The shipped medic's body: a circle of r 0.45. */
  const MEDIC: UnitTypeJson = {
    id: 'fs5c_medic', role: 'infantry', abilities: ['rescue'],
    hull: { hp: 200, armor: { front: 10, side: 10, rear: 10 }, transport_slots: 1, can_carry: ['wounded'] },
    mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 0.45, half_width_tiles: 0.45 } },
    sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
    rescue: { radius_tiles: 12, treat_s: 6, drag_speed_mult: 1, carry_speed_mult: 1 },
  };
  /** A Namer's footprint, with seats that take wounded: its tail is 0.53 + 0.69 = 1.22 tiles behind its centre. */
  const NAMER: UnitTypeJson = {
    ...CARRIER, id: 'fs5c_namer', hull: { ...HULL, transport_slots: 4, can_carry: ['wounded'] },
    mobility: { ...CARRIER.mobility, footprint: { half_length_tiles: 1.22, half_width_tiles: 0.69 } },
  };
  it('from the tail of a parked Namer he walks straight to the hand-over: never blocked, never steered, no valve', () => {
    const sim = new Sim({ seed: 0x7070_3293, width: 40, height: 20, capacity: 16 });
    const wt = sim.addUnitType(WOUNDED);
    const bt = sim.addUnitType(BLEEDER);
    const st = sim.addUnitType(SHOOTER);
    const mt = sim.addUnitType(MEDIC);
    const nt = sim.addUnitType(NAMER);
    const shooter = sim.spawn(st, 1, f(38.5), f(18.5), EAST);
    const squad = sim.spawn(bt, 0, f(12.5), f(10.5), EAST);
    const w = sim.entityCount;
    (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(squad, fx.fromInt(100), shooter);
    expect([sim.state.woundState[w], sim.state.typeIdx[w]]).toEqual([1, wt]);
    sim.debugKill(squad); // out of the medic's road east
    const namer = sim.spawn(nt, 0, f(24.5), f(10.5), EAST); // facing east: the medic comes at its tail
    const medic = sim.spawn(mt, 0, f(8.5), f(10.5), EAST);
    const medState = (sim as unknown as { medState: Uint8Array }).medState;
    let seated = -1;
    let delivering = 0;
    let nearest = Infinity;
    for (let tick = 1; tick <= 900 && seated < 0; tick++) {
      sim.tick();
      if (carriedBy(sim)[w] === namer) seated = tick;
      if (carriedBy(sim)[w] !== medic) continue;
      delivering++;
      nearest = Math.min(nearest, dist(sim, medic, namer));
      expect(raw(sim).sepWait[medic], `tick ${tick}`).toBe(0); // the valve never starts
      expect(raw(sim).sepLast[medic], `tick ${tick}`).toBe(0); // and nothing ever blocked him
      expect(sim.state.posY[medic], `tick ${tick}`).toBe(f(10.5)); // straight up the axis, no steer
      expect(medState[medic], `tick ${tick}`).not.toBe(0);
    }
    expect(seated).toBeGreaterThan(0);
    expect(delivering).toBeGreaterThan(100); // he did carry him the 12 tiles
    // The hand-over happens inside LOAD_RANGE (1.5 tiles), which is INSIDE contact at the tail (0.53 + 0.69 + 0.45 = 1.67).
    expect(nearest).toBeLessThanOrEqual(f(1.5));
    expect(nearest).toBeGreaterThan(f(1.4));
  });
  it('only while he delivers, only his own side, and only a carrier that takes wounded and is no medic itself', () => {
    const ex = (sim: Sim, i: number, j: number): boolean => (sim as unknown as { sepExempt(i: number, j: number): boolean }).sepExempt(i, j);
    const sim = new Sim({ seed: 12, width: 32, height: 20, capacity: 8 });
    const mt = sim.addUnitType(MEDIC);
    const nt = sim.addUnitType(NAMER);
    const plain = sim.addUnitType(CARRIER); // seats, and none for wounded
    const medic = sim.spawn(mt, 0, f(8.5), f(10.5), EAST);
    const namer = sim.spawn(nt, 0, f(12.5), f(10.5), EAST);
    const theirs = sim.spawn(nt, 1, f(12.5), f(14.5), EAST);
    const truck = sim.spawn(plain, 0, f(12.5), f(6.5), EAST);
    const other = sim.spawn(mt, 0, f(8.5), f(14.5), EAST); // a second medic: he carries wounded, and is not a carrier to hand to
    const state = (sim as unknown as { medState: Uint8Array }).medState;
    const pairs = (): boolean[] => [namer, theirs, truck, other].flatMap((c) => [ex(sim, medic, c), ex(sim, c, medic)]);
    for (const idle of [0, 1, 2, 3, 5, 6, 7, 8]) { // every state but MED_DELIVERING (4, tuning.ts)
      state[medic] = idle;
      expect(pairs(), String(idle)).toEqual([false, false, false, false, false, false, false, false]);
    }
    state[medic] = 4;
    expect(pairs()).toEqual([true, true, false, false, false, false, false, false]);
  });
});

describe('pair exemption: a kamikaze team and the body it dives on (GH-3322)', () => {
  /** A two-man charge team: a circle of r 0.35, 2 tiles/s, sees 7 tiles, one vest. */
  const CHARGE: UnitTypeJson = {
    id: 'fs5c_charge', role: 'infantry', abilities: ['kamikaze'], hull: { hp: 190, armor: { front: 0, side: 0, rear: 0 } },
    mobility: { speed_tiles_s: 2, footprint: { half_length_tiles: 0.35, half_width_tiles: 0.35 } },
    sensors: { optics: 1, sight_tiles: 7, signature: 0.5 },
    weapons: [{ id: 'fs5c_vest', type: 'demolition', range_tiles: 1.1, effective_range_tiles: 1.1, accuracy: 1, penetration: 120, damage: 420, splash_tiles: 1.6, suppression: 90, rof_per_min: 60, can_target: ['ground'] }],
  };
  /** An unarmed hull with a Namer's body: its tail is 1.22 tiles behind its centre, exactly the strike reach (KAMIKAZE_STRIKE_SQ 1.5). */
  const NAMER: UnitTypeJson = { ...CARRIER, id: 'fs5c_target', sensors: { optics: 1, sight_tiles: 2, signature: 1 }, mobility: { ...CARRIER.mobility, footprint: { half_length_tiles: 1.22, half_width_tiles: 0.69 } } };
  const dive = (fromX: number, extra?: (sim: Sim, ct: number) => void): { gone: number; held: number; d: number } => {
    const sim = new Sim({ seed: 9, width: 40, height: 20, capacity: 8 });
    const ht = sim.addUnitType(NAMER);
    const ct = sim.addUnitType(CHARGE);
    const hull = sim.spawn(ht, 0, f(20.5), f(10.5), EAST);
    const team = sim.spawn(ct, 1, f(fromX), f(10.5), EAST);
    extra?.(sim, ct);
    let gone = -1;
    let held = 0;
    for (let tick = 1; tick <= 600 && gone < 0; tick++) {
      sim.tick();
      if (sim.state.alive[team] === 0) gone = tick;
      else if (raw(sim).sepLast[team] !== 0) held++;
    }
    return { gone, held, d: dist(sim, team, hull) / 65536 };
  };
  it('at the tail and at the nose it runs straight in to its strike reach and goes off: never held', () => {
    // Contact at either end is 0.53 + 0.69 + 0.35 = 1.57 tiles, outside the 1.22 reach: without the exemption the team
    // stops there, its leg ends at contact, the run-in is sent again next tick, and it never goes off.
    const tail = dive(13.5);
    const nose = dive(27.5);
    expect([tail.held, nose.held]).toEqual([0, 0]);
    expect(tail.gone).toBeGreaterThan(0);
    expect(nose.gone).toBe(tail.gone); // 7 tiles either way
    expect(tail.d).toBeLessThanOrEqual(1.2248); // sqrt(1.5)
    expect(tail.d).toBeGreaterThan(1.1);
  });
  it('a body standing where it would go off does not stop it for good: the run-in is a range leg and the valve lets it through', () => {
    // The target is a man on foot (r 0.45) and a prisoner of the team's own side kneels 0.6 west of him, on the team's
    // road: the team's circle placed at its goal (the target's centre) overlaps the prisoner, so B+ would end the leg at
    // contact with him, 1.3 tiles from the target and outside the 1.22 reach -- and the run-in is sent again every tick.
    const sim = new Sim({ seed: 9, width: 40, height: 20, capacity: 8 });
    const tt = sim.addUnitType(team('fs5c_bystander', 0.45));
    const ct = sim.addUnitType(CHARGE);
    const target = sim.spawn(tt, 0, f(20.5), f(10.5), EAST);
    const mate = sim.spawn(ct, 1, f(19.9), f(10.5), EAST);
    (sim as unknown as { prisoner: Uint8Array }).prisoner[mate] = 1;
    const team1 = sim.spawn(ct, 1, f(13.5), f(10.5), EAST);
    let gone = -1;
    let held = 0;
    for (let tick = 1; tick <= 600 && gone < 0; tick++) {
      sim.tick();
      if (sim.state.alive[team1] === 0) gone = tick;
      else if (raw(sim).sepLast[team1] !== 0) held++;
    }
    expect(held).toBeGreaterThan(0); // it WAS held at the prisoner: he is not the body it dives on
    expect(gone).toBeGreaterThan(0);
    expect(sim.state.alive[target]).toBe(0);
  });
  it('its walk is a range leg only while it has a body to dive on: sent somewhere with no target it stops at contact like any team', () => {
    const sim = new Sim({ seed: 9, width: 40, height: 20, capacity: 8 });
    const team1 = sim.spawn(sim.addUnitType(CHARGE), 1, f(13.5), f(10.5), EAST);
    const r = sim as unknown as { curTarget: Int32Array; footJobLeg(i: number): boolean };
    expect(r.curTarget[team1]).toBe(-1);
    expect(r.footJobLeg(team1)).toBe(false);
    r.curTarget[team1] = 0;
    expect(r.footJobLeg(team1)).toBe(true);
  });
  it('only a kamikaze: a rifle team whose target is the body in front of it is not exempt from it', () => {
    const sim = new Sim({ seed: 9, width: 40, height: 20, capacity: 8 });
    const rt = sim.addUnitType(team('fs5c_rifles', 0.45));
    const ct = sim.addUnitType(CHARGE);
    const hull = sim.spawn(sim.addUnitType(NAMER), 0, f(20.5), f(10.5), EAST);
    const rifles = sim.spawn(rt, 1, f(13.5), f(10.5), EAST);
    const charge = sim.spawn(ct, 1, f(13.5), f(12.5), EAST);
    const r = sim as unknown as { curTarget: Int32Array; sepExempt(i: number, j: number): boolean };
    r.curTarget[rifles] = hull;
    r.curTarget[charge] = hull;
    expect([r.sepExempt(rifles, hull), r.sepExempt(hull, rifles)]).toEqual([false, false]);
    expect([r.sepExempt(charge, hull), r.sepExempt(hull, charge)]).toEqual([true, true]);
    expect(r.sepExempt(charge, rifles)).toBe(false);
  });
  it('the exemption is the pair, not the team: a second team of its own side standing in its road still holds it, and the valve lets it by', () => {
    // A team-mate parked at (17.5, 10.5) on the way to the tail: contact at 0.7. The diver is held there (it is not exempt
    // from HIM), waits out the valve as any range leg does, and still goes off -- later than the clear run.
    const clear = dive(13.5);
    const blocked = dive(13.5, (sim, ct) => {
      const mate = sim.spawn(ct, 1, f(17.5), f(10.5), EAST);
      (sim as unknown as { prisoner: Uint8Array }).prisoner[mate] = 1; // a prisoner never dives, so he stands (GH-18)
    });
    expect(blocked.held).toBeGreaterThan(0);
    expect(blocked.gone).toBeGreaterThan(clear.gone);
  });
});

describe('a foot team\'s walk to a job is a range leg; a hull\'s is not (GH-3322)', () => {
  interface Jobs {
    footJobLeg(i: number): boolean;
    sepGoalCovered(i: number): boolean;
    defuseOrder: Int32Array;
    repairTarget: Int32Array;
    tunnelGoal: Int32Array;
    buildSite: Int32Array;
    sweepOrder: Uint8Array;
    medState: Uint8Array;
    boardGoal: Int32Array;
    goalX: Int32Array;
    goalY: Int32Array;
  }
  const jobs = (sim: Sim): Jobs => sim as unknown as Jobs;
  const pair = (): { sim: Sim; foot: number; hull: number } => {
    const sim = new Sim({ seed: 3, width: 30, height: 20, capacity: 8 });
    const foot = sim.spawn(sim.addUnitType(team('fs5c_worker', 0.4)), 0, f(5.5), f(5.5), EAST);
    const hull = sim.spawn(sim.addUnitType(CARRIER), 0, f(5.5), f(10.5), EAST);
    return { sim, foot, hull };
  };
  it.each([
    ['a defuse', (j: Jobs, i: number): void => {
        j.defuseOrder[i] = 0;
      }],
    ['an ordered repair', (j: Jobs, i: number): void => {
        j.repairTarget[i] = 0;
      }],
    ['a tunnel mouth', (j: Jobs, i: number): void => {
        j.tunnelGoal[i] = 0;
      }],
    ['a tunnel vent', (j: Jobs, i: number): void => {
        j.tunnelGoal[i] = -2;
      }],
    ['a medic walking to a casualty', (j: Jobs, i: number): void => {
        j.medState[i] = 1;
      }],
    ['a medic delivering', (j: Jobs, i: number): void => {
        j.medState[i] = 4;
      }],
  ] as const)('%s: the circle\'s leg is one, the hull\'s is not', (_name, set) => {
    const { sim, foot, hull } = pair();
    expect([jobs(sim).footJobLeg(foot), jobs(sim).footJobLeg(hull)]).toEqual([false, false]); // no job, no range leg
    set(jobs(sim), foot);
    set(jobs(sim), hull);
    expect([jobs(sim).footJobLeg(foot), jobs(sim).footJobLeg(hull)]).toEqual([true, false]);
  });
  it('a sweep is not one, for either', () => {
    const { sim, foot, hull } = pair();
    jobs(sim).sweepOrder[foot] = 1;
    jobs(sim).sweepOrder[hull] = 1;
    expect([jobs(sim).footJobLeg(foot), jobs(sim).footJobLeg(hull)]).toEqual([false, false]);
  });

  describe('sepGoalCovered: does a STANDING body cover a foot team\'s goal', () => {
    const scene = (): { sim: Sim; foot: number; other: number; hull: number; ft: number } => {
      const sim = new Sim({ seed: 3, width: 30, height: 20, capacity: 8 });
      const ft = sim.addUnitType(team('fs5c_sweeper', 0.4));
      const foot = sim.spawn(ft, 0, f(5.5), f(5.5), EAST);
      const other = sim.spawn(ft, 0, f(12.5), f(5.5), EAST); // stands 7 tiles east
      const hull = sim.spawn(sim.addUnitType(CARRIER), 0, f(12.5), f(12.5), EAST);
      return { sim, foot, other, hull, ft };
    };
    const aim = (sim: Sim, i: number, x: number, y: number): void => {
      jobs(sim).goalX[i] = f(x);
      jobs(sim).goalY[i] = f(y);
    };
    it('yes under a standing circle and under a standing hull; no on open ground and no at contact', () => {
      const { sim, foot } = scene();
      aim(sim, foot, 12.5, 5.5); // on the other team
      expect(jobs(sim).sepGoalCovered(foot)).toBe(true);
      aim(sim, foot, 11.75, 5.5); // 0.75 from it: inside 0.4 + 0.4
      expect(jobs(sim).sepGoalCovered(foot)).toBe(true);
      aim(sim, foot, 11.65, 5.5); // 0.85 from it: clear
      expect(jobs(sim).sepGoalCovered(foot)).toBe(false);
      aim(sim, foot, 13.2, 12.5); // on the hull's axis
      expect(jobs(sim).sepGoalCovered(foot)).toBe(true);
      aim(sim, foot, 12.5, 13.5); // 1.0 off its axis: clear of 0.5 + 0.4
      expect(jobs(sim).sepGoalCovered(foot)).toBe(false);
      aim(sim, foot, 20.5, 5.5); // open ground
      expect(jobs(sim).sepGoalCovered(foot)).toBe(false);
    });
    it('a body on the MOVE covers nothing, nor does one this team is exempt from; and a hull is never asked', () => {
      const { sim, foot, other, hull } = scene();
      aim(sim, foot, 12.5, 5.5);
      go(sim, other, 25.5, 5.5);
      sim.tick();
      expect(sim.state.moving[other]).toBe(1);
      aim(sim, foot, sim.state.posX[other] / 65536, 5.5); // right on the mover
      expect(jobs(sim).sepGoalCovered(foot)).toBe(false);
      aim(sim, foot, 13.2, 12.5);
      expect(jobs(sim).sepGoalCovered(foot)).toBe(true);
      jobs(sim).boardGoal[foot] = hull; // boarding it: exempt
      expect(jobs(sim).sepGoalCovered(foot)).toBe(false);
      jobs(sim).boardGoal[foot] = -1;
      aim(sim, hull, 5.5, 5.5); // the hull's own goal on the standing team: GH-421's legs are not this rule's
      expect(jobs(sim).sepGoalCovered(hull)).toBe(false);
    });
  });
});

describe('a civilian with a body: his walk is a range leg, and an order to one under way keeps the valve\'s count (GH-3322)', () => {
  // A civilian walks only where a RULE sends him: the flight to a refuge (sent again on every stop) and the captives'
  // follow (sent again every ten ticks). 30 is a count the valve has reached (it opens at 40); a free step pays one off.
  const civWorld = (): { sim: Sim; walking: number; stopped: number; soldier: number; bodiless: number; car: number } => {
    const sim = new Sim({ seed: 3, width: 30, height: 20, capacity: 8 });
    const body = sim.addUnitType(team('fs_civ', 0.25));
    const none = sim.addUnitType({ ...team('fs_civ_none', 0.25), mobility: { speed_tiles_s: 1 } });
    const walking = sim.spawn(body, 2, f(5.5), f(3.5), EAST);
    const stopped = sim.spawn(body, 2, f(5.5), f(6.5), EAST);
    const soldier = sim.spawn(body, 0, f(5.5), f(9.5), EAST);
    const bodiless = sim.spawn(none, 2, f(5.5), f(12.5), EAST);
    const car = sim.spawn(sim.addUnitType(CARRIER), 2, f(5.5), f(16.5), EAST);
    return { sim, walking, stopped, soldier, bodiless, car };
  };
  it('the leg of a civilian with a body is a range leg; a soldier\'s with no job is not', () => {
    const { sim, walking, soldier } = civWorld();
    const r = sim as unknown as { footJobLeg(i: number): boolean };
    expect([r.footJobLeg(walking), r.footJobLeg(soldier)]).toEqual([true, false]);
  });
  it('an order to one under way keeps the count; one who stood, a soldier, a civilian with no body and a civilian HULL start it closed', () => {
    const { sim, walking, stopped, soldier, bodiless, car } = civWorld();
    go(sim, walking, 20.5, 3.5);
    go(sim, soldier, 20.5, 9.5);
    go(sim, bodiless, 20.5, 12.5);
    go(sim, car, 20.5, 16.5);
    sim.tick();
    sim.tick();
    for (const id of [walking, stopped, soldier, bodiless, car]) raw(sim).sepWait[id] = 30;
    go(sim, walking, 21.5, 3.5);
    go(sim, stopped, 21.5, 6.5);
    go(sim, soldier, 21.5, 9.5);
    go(sim, bodiless, 21.5, 12.5);
    go(sim, car, 21.5, 16.5);
    sim.tick();
    // 29: kept, and this tick's free step paid one off. The others were closed by the order (0).
    expect([walking, stopped, soldier, bodiless, car].map((id) => raw(sim).sepWait[id])).toEqual([29, 0, 0, 0, 0]);
  });
});

describe('pair exemption: a medic and a squad he has given up on (GH-1946 slice 2)', () => {
  // The tend job remembers a squad it gave up walking to in the medic's IDLE `medTarget` (so it is not re-picked for ever). That memory is not work:
  // the pair is exempt only while the medic is on the job (a medic and his casualty, or his patient), never for a remembered squad.
  const ex = (sim: Sim, i: number, j: number): boolean => (sim as unknown as { sepExempt(i: number, j: number): boolean }).sepExempt(i, j);
  it('an idle medic remembering a squad is held off it like anyone; the same pair while he tends is exempt', () => {
    const sim = new Sim({ seed: 11, width: 32, height: 20, capacity: 8 });
    const mt = sim.addUnitType({ id: 'fs5_med2', role: 'infantry', hull: { hp: 200, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 8, signature: 0.6 } });
    const medic = sim.spawn(mt, 0, f(8.5), f(10.5), EAST);
    const squad = sim.spawn(mt, 0, f(9.5), f(10.5), EAST);
    const r = sim as unknown as { medTarget: Int32Array; medState: Uint8Array };
    r.medTarget[medic] = squad;                                   // given up on: remembered, the medic idle
    expect(ex(sim, medic, squad)).toBe(false);
    expect(ex(sim, squad, medic)).toBe(false);
    r.medState[medic] = 5;                                        // MED_TENDING (tuning.ts): on the job
    expect(ex(sim, medic, squad)).toBe(true);
    expect(ex(sim, squad, medic)).toBe(true);
  });
});

describe('pair exemption: a rider for the tick it unloads (GH-1360 §3.3 item 3)', () => {
  // The hull at (10.5, 10.5) facing east; its rider, an r 0.45 circle, is put down at +HALF on both axes,
  // (11, 11), 0.5 tile from the segment's nose end (11, 10.5): 0.45 inside contact. The hull is ordered
  // south-east, toward him, on the very tick he comes out. Since GH-3295 he stands there only when no place in reach is clear: the
  // four tiles (10..11, 10..11) are walled in, and a second team at (11, 11.95) is within 0.71 of each spot the hull leaves free.
  function unloadAndDrive(rider: boolean): { sim: Sim; car: number; man: number; after1: [Fx, Fx]; after2: [Fx, Fx] } {
    const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 8 });
    const ht = sim.addUnitType(CARRIER);
    const ct = sim.addUnitType(team('fs5_r45', 0.45));
    const car = sim.spawn(ht, 0, f(10.5), f(10.5), EAST);
    const man = sim.spawn(ct, 0, f(10.5), f(10.5), EAST);
    sim.spawn(ct, 0, f(11), f(11.95), EAST);
    for (let y = 9; y <= 12; y++) for (let x = 9; x <= 12; x++) if (x === 9 || x === 12 || y === 9 || y === 12) sim.setBlocked(x, y, true);
    raw(sim).seat(car, man);
    if (rider) sim.queueCommand({ kind: 'unload', ids: [car] });
    else (sim as unknown as { debugKill(id: number): void }).debugKill(man);
    go(sim, car, 11.5, 11.5);
    sim.tick();
    const after1: [Fx, Fx] = [sim.state.posX[car], sim.state.posY[car]];
    expect(raw(sim).sepOff[man]).toBe(rider ? 1 : 0); // marked on the tick he came out
    sim.tick();
    const after2: [Fx, Fx] = [sim.state.posX[car], sim.state.posY[car]];
    return { sim, car, man, after1, after2 };
  }

  it('on the unload tick the hull drives on exactly as if he were not there; on the next it is held off him', () => {
    const control = unloadAndDrive(false);
    const live = unloadAndDrive(true);
    expect(carriedBy(live.sim)[live.man]).toBe(-1);
    expect([live.sim.state.posX[live.man], live.sim.state.posY[live.man]]).toEqual([f(11), f(11)]);
    // Tick 1: the full step, the same bytes as a world with no rider at all.
    expect(live.after1).toEqual(control.after1);
    // Tick 2: the mark was zeroed at the top of the tick, and the step toward him is refused or turned aside.
    expect(live.after2).not.toEqual(control.after2);
  });
});

describe('the new scratch is written before it is read (GH-1360 S5a-1, the snapshot contract)', () => {
  // A circle crowd: six teams converging on one point, a hull driving through them, and a carrier that puts its
  // circle rider down at tick 30 and drives off while he walks away. B is restored at each cut, every scratch row
  // (the foot grid, its count and the rider marks included) is then filled with garbage, and both run on in lockstep.
  interface Crowd {
    sim: Sim;
  }
  const TEAMS = 6;
  const HULL_ID = TEAMS;
  const CAR_ID = TEAMS + 1;
  const MAN_ID = TEAMS + 2;
  function build(): Crowd {
    const sim = new Sim({ seed: 5, width: 32, height: 32, capacity: 16 });
    const ct = sim.addUnitType(team('fs5_r45', 0.45));
    const ht = sim.addUnitType(CARRIER);
    for (let k = 0; k < TEAMS; k++) sim.spawn(ct, 0, f(6.5 + (k % 3)), f(8.5 + 2 * ((k / 3) | 0)), EAST);
    sim.spawn(ht, 0, f(16.5), f(4.5), EAST);
    const car = sim.spawn(ht, 0, f(18.5), f(12.5), EAST);
    const man = sim.spawn(ct, 0, f(18.5), f(12.5), EAST);
    raw(sim).seat(car, man);
    return { sim };
  }
  function drive(w: Crowd, t: number): void {
    if (t === 0) {
      for (let k = 0; k < TEAMS; k++) go(w.sim, k, 18.5, 10.5);
      go(w.sim, HULL_ID, 16.5, 20.5);
    }
    if (t === 30) {
      w.sim.queueCommand({ kind: 'unload', ids: [CAR_ID] });
      go(w.sim, CAR_ID, 24.5, 16.5);
    }
    if (t === 31) go(w.sim, MAN_ID, 12.5, 14.5);
  }
  it('cut before, on and after the unload tick, poisoned: hashes and encodings equal through every horizon', () => {
    const verdicts = forkWitnessSeries({ build, drive, hashEvery: 1, poison: true, Ts: [10, 29, 30, 31, 60], horizon: 80, endTick: 140 });
    expect(verdicts).toHaveLength(5);
    for (const v of verdicts) {
      const label = `T=${v.T}`;
      expect(v.roundTripEqualAtT, label).toBe(true);
      expect(v.hashDivergedAt, label).toBeNull();
      expect(v.encodingEqualAtEnd, `${label} (${v.firstDifference ?? ''})`).toBe(true);
    }
  });
  it('the crowd is not vacuous: its teams (circles) are blocked on some ticks', () => {
    const w = build();
    let held = 0;
    for (let t = 0; t < 140; t++) {
      drive(w, t);
      w.sim.tick();
      for (let k = 0; k < TEAMS; k++) if (raw(w.sim).sepLast[k] === 1) held++;
    }
    expect(held).toBeGreaterThan(0);
  });
});
