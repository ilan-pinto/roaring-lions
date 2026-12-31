import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import type { FormationJson } from './formation-template';
import { attackHoldingAir } from './golden-worlds.test-helper';
import { Sim, type UnitTypeJson } from './sim';
import { encodeSim, restoreSim } from './snapshot';
import { wingLandWay } from './wing';
import { WING_GUNJET, WING_HULK, WING_JET, WING_ROTOR, runWingWorld, wingWorld } from './wing-world.test-helper';

/**
 * GH-3260: a fixed-wing aircraft flies along its heading, turns at its own rate, never stands and never spins, and cannot circle a point for
 * ever. Every number here is a literal worked out from the design (5.5 tiles a second, 90 degrees a second at 20 ticks a second), never read
 * from the code under test.
 */
const STEP = 0.275; // tiles a tick
const TURN_RAW = 820; // 90 degrees a second is 819.2 raw angle units a tick
const CIRCLE = 3.51; // tiles: the turning circle, 5.5 / (pi / 2)
const CIRCLE_TICKS = 81; // one whole turn
const EDGE = 0.5; // the map's edge: no unit's centre goes past half a tile
const DEG = 65536 / 360;

const at = (sim: Sim, id: number): [number, number] => [fx.toNumber(sim.state.posX[id]), fx.toNumber(sim.state.posY[id])];
const turnOf = (to: number, from: number): number => (((to - from) & 0xffff) << 16) >> 16;

interface Flight {
  ticks: number;
  /** Ticks on which it was under way and did not move. */
  stood: number;
  /** Ticks on which it turned without moving. */
  spun: number;
  /** The biggest turn in one tick, raw. */
  maxTurn: number;
  /** The shortest and longest step, tiles. */
  minStep: number;
  maxStep: number;
  /** The biggest angle between the step and the nose, degrees, away from the edge. */
  skid: number;
  /** The same at the edge, where the edge pushes it along. */
  edgeSkid: number;
  /** All turning added up, in whole turns. */
  turned: number;
}

/** Steps until `id` is no longer under way, or `limit` ticks, reading how it flew. */
function fly(sim: Sim, id: number, limit: number, size: number, each?: (x: number, y: number) => void): Flight {
  const f: Flight = { ticks: 0, stood: 0, spun: 0, maxTurn: 0, minStep: 99, maxStep: 0, skid: 0, edgeSkid: 0, turned: 0 };
  for (; f.ticks < limit; ) {
    const [x0, y0] = at(sim, id);
    const h0 = sim.state.facing[id];
    sim.tick();
    f.ticks++;
    const [x1, y1] = at(sim, id);
    const h1 = sim.state.facing[id];
    const turn = Math.abs(turnOf(h1, h0));
    const step = Math.hypot(x1 - x0, y1 - y0);
    f.maxTurn = Math.max(f.maxTurn, turn);
    f.turned += turn / 65536;
    if (step === 0) {
      if (turn > 0) f.spun++;
      if (sim.state.moving[id] === 1) f.stood++;
    } else {
      f.minStep = Math.min(f.minStep, step);
      f.maxStep = Math.max(f.maxStep, step);
      const way = (Math.atan2(y1 - y0, x1 - x0) / (2 * Math.PI)) * 65536;
      const off = Math.abs(turnOf(Math.round(way), h1)) / DEG;
      const edge = [x1, y1].some((v) => v <= EDGE + 0.001 || v >= size - EDGE - 0.001);
      if (edge) f.edgeSkid = Math.max(f.edgeSkid, off);
      else f.skid = Math.max(f.skid, off);
    }
    each?.(x1, y1);
    if (sim.state.moving[id] === 0) break;
  }
  return f;
}

function field(type: UnitTypeJson, x: number, y: number, deg: number, size = 48): { sim: Sim; id: number } {
  const sim = new Sim({ seed: 7, width: size, height: size, capacity: 8 });
  const t = sim.addUnitType(type);
  return { sim, id: sim.spawn(t, 0, fx.from(x), fx.from(y), Math.round(deg * DEG) & 0xffff) };
}
const send = (sim: Sim, id: number, x: number, y: number): void => sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(x), y: fx.from(y) });

/** The rules every flight keeps, whatever it was asked to do. */
function expectWing(f: Flight, what: string): void {
  expect(f.stood, `${what}: stood in the air`).toBe(0);
  expect(f.spun, `${what}: turned on the spot`).toBe(0);
  expect(f.maxTurn, `${what}: turned faster than its rate`).toBeLessThanOrEqual(TURN_RAW);
  expect(f.minStep, `${what}: slowed down`).toBeGreaterThan(STEP - 0.003);
  expect(f.maxStep, `${what}: jumped`).toBeLessThan(STEP + 0.003);
  expect(f.skid, `${what}: went sideways`).toBeLessThan(1);
}

describe('a fixed-wing aircraft flies along its heading (GH-3260)', () => {
  it('turns in an arc onto a goal behind it, where a rotor goes straight at it', () => {
    const { sim, id } = field(WING_JET, 24.5, 24.5, 0);
    send(sim, id, 8.5, 24.5);
    let off = 0;
    const f = fly(sim, id, 600, 48, (_x, y) => (off = Math.max(off, Math.abs(y - 24.5))));
    expectWing(f, 'goal behind');
    expect(sim.state.moving[id]).toBe(0);
    // Half a turn at its own rate: at least as wide as its circle, and never more than two of them.
    expect(off).toBeGreaterThan(CIRCLE);
    expect(off).toBeLessThan(2 * CIRCLE + 0.3);

    const r = field(WING_ROTOR, 24.5, 24.5, 0);
    send(r.sim, r.id, 8.5, 24.5);
    let rOff = 0;
    fly(r.sim, r.id, 600, 48, (_x, y) => (rOff = Math.max(rOff, Math.abs(y - 24.5))));
    expect(rOff).toBeLessThan(0.5);
  });

  it('flies over its goal and ends its leg just past it, not short of it', () => {
    const { sim, id } = field(WING_JET, 6.5, 24.5, 0);
    send(sim, id, 30.5, 24.5);
    expectWing(fly(sim, id, 600, 48), 'straight run');
    const [x, y] = at(sim, id);
    expect(x).toBeGreaterThanOrEqual(30.5);
    expect(x).toBeLessThan(30.5 + 2 * STEP);
    expect(Math.abs(y - 24.5)).toBeLessThan(0.05);
  });

  it('takes a queued leg without a pause', () => {
    const { sim, id } = field(WING_JET, 6.5, 24.5, 0);
    send(sim, id, 20.5, 24.5);
    sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(20.5), y: fx.from(8.5), append: true });
    expectWing(fly(sim, id, 600, 48), 'two legs');
    const [x, y] = at(sim, id);
    expect(Math.hypot(x - 20.5, y - 8.5)).toBeLessThan(CIRCLE + STEP);
  });
});

describe('it cannot circle a point for ever (GH-3260)', () => {
  /** Lands within the circle, in the time of the distance plus two whole turns, having turned less than two whole turns. */
  function expectArrives(x: number, y: number, deg: number, gx: number, gy: number, size = 48): Flight {
    const what = `from ${x.toFixed(2)},${y.toFixed(2)} nose ${deg} to ${gx.toFixed(2)},${gy.toFixed(2)}`;
    const { sim, id } = field(WING_JET, x, y, deg, size);
    send(sim, id, gx, gy);
    const f = fly(sim, id, 900, size);
    expect(sim.state.moving[id], `${what}: still going after 900 ticks`).toBe(0);
    expect(f.ticks, `${what}: went round`).toBeLessThan(Math.hypot(gx - x, gy - y) / STEP + 2 * CIRCLE_TICKS);
    const [ex, ey] = at(sim, id);
    expect(Math.hypot(ex - gx, ey - gy), `${what}: ended away from it`).toBeLessThan(CIRCLE + STEP);
    return f;
  }

  it('a goal right beside it, at the centre of its own turning circle, on either side', () => {
    for (const side of [1, -1]) expectWing(expectArrives(24.5, 24.5, 0, 24.5, 24.5 + side * CIRCLE), `beside, ${side}`);
  });

  it('a goal at every bearing and near distance, whatever way its nose points', { timeout: 60_000 }, () => {
    for (let deg = 0; deg < 360; deg += 45) {
      for (let b = 0; b < 360; b += 15) {
        for (const d of [0.4, 1.7, 3.2, 3.51, 3.9, 5.2, 6.9, 7.1, 9]) {
          const f = expectArrives(24.5, 24.5, deg, 24.5 + d * Math.cos((b / 180) * Math.PI), 24.5 + d * Math.sin((b / 180) * Math.PI));
          expectWing(f, `nose ${deg}, goal ${d} off at ${b}`);
        }
      }
    }
  });

  it('a goal at the edge or in a corner, from the open field: it never touches the edge on the way to an edge', () => {
    for (const [gx, gy] of [[47.5, 24.5], [0.5, 20.5], [30.5, 0.5], [24.5, 47.5], [47.5, 10.5]]) {
      const f = expectArrives(24.5, 24.5, 90, gx, gy);
      expectWing(f, `edge goal ${gx},${gy}`);
      expect(f.edgeSkid, `edge goal ${gx},${gy}: ran along the edge`).toBe(0);
    }
    for (const [gx, gy] of [[0.5, 0.5], [47.5, 0.5], [0.5, 47.5], [47.5, 47.5]]) expectWing(expectArrives(24.5, 24.5, 90, gx, gy), `corner ${gx},${gy}`);
  });

  it('from an edge or a corner, nose to the wall, to anywhere: it gets away, and never backwards', { timeout: 60_000 }, () => {
    const spots = [0.5, 1.5, 4.5, 23.5, 43.5, 46.5, 47.5];
    for (const x of spots) {
      for (const y of spots) {
        if (x === 23.5 && y === 23.5) continue;
        for (let deg = 0; deg < 360; deg += 30) {
          for (const [gx, gy] of [[24.5, 24.5], [0.5, 0.5], [47.5, 30.5], [x < 24 ? 3.5 : 44.5, y < 24 ? 3.5 : 44.5]]) {
            const f = expectArrives(x, y, deg + 7, gx, gy);
            // Put down with its nose to an edge, the edge holds it until its nose is round. That is a quarter turn at the most, and it
            // never goes backwards.
            const what = `${x},${y} nose ${deg + 7} to ${gx},${gy}`;
            expect(f.stood, `${what}: stuck`).toBeLessThan(CIRCLE_TICKS / 4);
            expect(f.edgeSkid, `${what}: backwards`).toBeLessThanOrEqual(91);
          }
        }
      }
    }
  });

  it('leaves itself room to turn: from a goal at an edge it goes home and never touches the edge', () => {
    for (const [gx, gy] of [[47.5, 24.5], [0.5, 20.5], [30.5, 0.5], [24.5, 47.5]]) {
      const { sim, id } = field(WING_JET, 24.5, 24.5, 90);
      send(sim, id, gx, gy);
      fly(sim, id, 900, 48);
      send(sim, id, 24.5, 24.5);
      const f = fly(sim, id, 900, 48);
      expectWing(f, `home from ${gx},${gy}`);
      expect(f.edgeSkid, `home from ${gx},${gy}: ran along the edge`).toBe(0);
    }
  });

  it('nor can it on a small field with hardly room for its circle', { timeout: 60_000 }, () => {
    for (let x = 0.5; x < 12; x += 1.5) for (let y = 0.5; y < 12; y += 1.5) for (let deg = 7; deg < 360; deg += 40) for (const [gx, gy] of [[0.5, 0.5], [6, 6], [11.5, 6], [3, 9]]) expectArrives(x, y, deg, gx, gy, 12);
  });
});

describe('it never stops to fight (GH-3260)', () => {
  function duel(type: UnitTypeJson, x: number, tx: number, ty = 24.5): { sim: Sim; id: number; foe: number } {
    const sim = new Sim({ seed: 11, width: 48, height: 48, capacity: 8 });
    const t = sim.addUnitType(type);
    const h = sim.addUnitType(WING_HULK);
    const id = sim.spawn(t, 0, fx.from(x), fx.from(24.5));
    const foe = sim.spawn(h, 1, fx.from(tx), fx.from(ty));
    sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(tx), y: fx.from(ty) });
    return { sim, id, foe };
  }

  it('an attack-move flies through its target and drops both bombs on the way, where a rotor halts and hovers', () => {
    const d = duel(WING_JET, 6.5, 24.5);
    d.sim.queueCommand({ kind: 'attackMove', ids: [d.id], x: fx.from(40.5), y: fx.from(24.5) });
    const shots: number[] = [];
    for (let t = 0; t < 200 && (t === 0 || d.sim.state.moving[d.id] === 1); t++) {
      const x = at(d.sim, d.id)[0];
      for (const e of d.sim.tick()) if (e.kind === 'fire') shots.push(x);
      if (d.sim.state.moving[d.id] === 1) expect(at(d.sim, d.id)[0] - x).toBeGreaterThan(STEP - 0.003);
    }
    expect(shots).toHaveLength(2);
    expect(shots[1]).toBeLessThan(24.5); // both on the run in
    expect(at(d.sim, d.id)[0]).toBeGreaterThanOrEqual(40.5);

    const r = duel(WING_ROTOR, 6.5, 24.5);
    r.sim.queueCommand({ kind: 'attackMove', ids: [r.id], x: fx.from(40.5), y: fx.from(24.5) });
    for (let t = 0; t < 200; t++) r.sim.tick();
    expect(at(r.sim, r.id)[0]).toBeLessThan(24.5);
  });

  it('is a moving target and a moving gun while it fires, attack-move or not', () => {
    const d = duel(WING_GUNJET, 6.5, 24.5);
    d.sim.queueCommand({ kind: 'attackMove', ids: [d.id], x: fx.from(40.5), y: fx.from(24.5) });
    let seen = 0;
    for (let t = 0; t < 110; t++) {
      d.sim.tick();
      const inner = d.sim as unknown as { engaging: Uint8Array; isEffectivelyMoving(i: number): boolean };
      if (inner.engaging[d.id] !== 1 || d.sim.state.moving[d.id] !== 1) continue;
      seen++;
      expect(inner.isEffectivelyMoving(d.id)).toBe(true);
    }
    expect(seen).toBeGreaterThan(20);
  });

  it.each([
    ['from afar', 6.5, 24.5, 24.5],
    ['already beside it, at the centre of its circle', 24.5, 24.5, 24.5 + CIRCLE],
    ['right behind it', 24.5, 22.5, 24.5],
    ['at the edge', 24.5, 47.5, 24.5],
    ['in a corner', 24.5, 47.5, 47.5],
  ])('an attack order on a target that will not die is pass after pass, never a circle and never a hover: %s', (_n, x, tx, ty) => {
    const d = duel(WING_GUNJET, x, tx, ty);
    d.sim.queueCommand({ kind: 'attack', ids: [d.id], target: d.foe });
    let passes = 0;
    let away = true;
    let farthest = 0;
    const f: Flight[] = [];
    for (let leg = 0; leg < 20; leg++) {
      f.push(
        fly(d.sim, d.id, 100, 48, (px, py) => {
          const r = Math.hypot(px - tx, py - ty);
          if (passes > 0) farthest = Math.max(farthest, r);
          if (away && r < 2.6) {
            passes++;
            away = false;
          } else if (r > CIRCLE) away = true;
        }),
      );
      expect(d.sim.state.moving[d.id], `tick ${d.sim.tickCount}`).toBe(1);
    }
    for (const g of f) expect(g.maxTurn).toBeLessThanOrEqual(TURN_RAW);
    // Over a target on the edge it runs into that edge, which holds it until its nose is round: two ticks in the hundred at most.
    const stood = f.reduce((n, g) => n + g.stood, 0);
    expect(stood).toBeLessThanOrEqual(tx === 47.5 ? 40 : 0);
    expect(passes).toBeGreaterThanOrEqual(10); // 2000 ticks: a pass at least every 10 s
    expect(farthest).toBeLessThan(14); // it comes about at once, two circles wide
  });

  it('when the target dies, or its last bomb is gone, it finishes the run it is on and then lets the order go', () => {
    for (const how of ['dies', 'dry'] as const) {
      const d = duel(how === 'dies' ? WING_GUNJET : WING_JET, 6.5, 30.5);
      d.sim.queueCommand({ kind: 'attack', ids: [d.id], target: d.foe });
      for (let t = 0; t < 40; t++) d.sim.tick();
      if (how === 'dies') d.sim.debugKill(d.foe);
      const f = fly(d.sim, d.id, 400, 48);
      expect(f.stood, how).toBe(0);
      expect(d.sim.state.moving[d.id], how).toBe(0);
      expect(d.sim.state.focusTarget[d.id], how).toBe(-1);
      expect(at(d.sim, d.id)[0], how).toBeGreaterThanOrEqual(30.5);
      expect(at(d.sim, d.id)[0], how).toBeLessThan(31.5);
    }
  });

  it('standing at the end of its leg it does not spin to face what it shoots at', () => {
    const d = duel(WING_GUNJET, 24.5, 24.5, 19.5);
    d.sim.state.facing[d.id] = 0;
    let fired = 0;
    for (let t = 0; t < 60; t++) for (const e of d.sim.tick()) if (e.kind === 'fire') fired++;
    expect(fired).toBeGreaterThan(0);
    expect(d.sim.state.facing[d.id]).toBe(0);
  });

  it('heavy fire does not slow it: it cannot go to ground', () => {
    const d = duel(WING_JET, 6.5, 24.5, 40.5);
    send(d.sim, d.id, 40.5, 24.5);
    d.sim.tick();
    d.sim.debugSuppress(d.id, fx.fromInt(4000));
    expectWing(fly(d.sim, d.id, 20, 48), 'pinned');
    expect(d.sim.state.pinned[d.id]).toBe(1);
  });

  it('an attack order given while it is pinned is flown', () => {
    const d = duel(WING_GUNJET, 6.5, 30.5);
    send(d.sim, d.id, 40.5, 40.5);
    d.sim.tick();
    d.sim.debugSuppress(d.id, fx.fromInt(4000));
    for (let t = 0; t < 3; t++) d.sim.tick();
    expect(d.sim.state.pinned[d.id]).toBe(1);
    d.sim.queueCommand({ kind: 'attack', ids: [d.id], target: d.foe });
    let nearest = 99;
    expectWing(fly(d.sim, d.id, 100, 48, (x, y) => (nearest = Math.min(nearest, Math.hypot(x - 30.5, y - 24.5)))), 'pinned, then ordered');
    expect(nearest).toBeLessThan(1);
  });

  it('an attack order it cannot fight, guns knocked out, is dropped and it flies on where it was going', () => {
    const d = duel(WING_GUNJET, 6.5, 30.5);
    send(d.sim, d.id, 24.5, 40.5);
    for (let t = 0; t < 5; t++) d.sim.tick();
    (d.sim as unknown as { firepowerKilled: Uint8Array }).firepowerKilled[d.id] = 1;
    d.sim.queueCommand({ kind: 'attack', ids: [d.id], target: d.foe });
    expectWing(fly(d.sim, d.id, 400, 48), 'no guns');
    expect(d.sim.state.focusTarget[d.id]).toBe(-1);
    expect(Math.hypot(at(d.sim, d.id)[0] - 24.5, at(d.sim, d.id)[1] - 40.5)).toBeLessThan(0.3);
  });

  it('a target whose spot has been searched is no goal: it holds the one it has', () => {
    const d = duel(WING_GUNJET, 6.5, 30.5);
    d.sim.queueCommand({ kind: 'attack', ids: [d.id], target: d.foe });
    for (let t = 0; t < 5; t++) d.sim.tick();
    const mem = d.sim as unknown as { lastSeenValid: Uint8Array; lastSeenX: Int32Array; goalX: Int32Array; stepFocus(): void };
    mem.lastSeenValid[d.foe] = 0;
    mem.lastSeenX[d.foe] = fx.from(1.5);
    mem.stepFocus();
    expect(fx.toNumber(mem.goalX[d.id])).toBe(30.5);
  });

  it('any other order takes the fire order and leaves it flying, smoke and an order for others alike; a halt stops it', () => {
    for (const kind of ['smoke', 'garrison', 'halt'] as const) {
      const d = duel(WING_GUNJET, 6.5, 30.5);
      const house = d.sim.addStructureType({ id: 'ww_house', name: 'House', hp_per_tile: 600, garrison_slots: 4, rubble_cover: 2 });
      const s = d.sim.addStructure(house, [20 + 40 * 48]);
      d.sim.queueCommand({ kind: 'attack', ids: [d.id], target: d.foe });
      for (let t = 0; t < 20; t++) d.sim.tick();
      if (kind === 'smoke') d.sim.queueCommand({ kind, ids: [d.id], x: fx.from(12.5), y: fx.from(24.5) });
      else if (kind === 'garrison') d.sim.queueCommand({ kind, ids: [d.id], structure: s });
      else d.sim.queueCommand({ kind, ids: [d.id] });
      const f = fly(d.sim, d.id, 400, 48);
      expect(d.sim.state.focusTarget[d.id], kind).toBe(-1);
      if (kind === 'halt') expect(f.ticks).toBe(1);
      else {
        expectWing(f, kind);
        expect(at(d.sim, d.id)[0], kind).toBeGreaterThanOrEqual(30.5);
      }
    }
  });

  it('when its target gives himself up it flies its run out', () => {
    const sim = new Sim({ seed: 0x18, width: 48, height: 48, capacity: 8 });
    sim.enableSurrender();
    const man: UnitTypeJson = {
      id: 'ww_man', role: 'infantry', hull: { hp: 6000, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 0.9 },
      sensors: { optics: 1, sight_tiles: 1, signature: 0.6 },
      weapons: [{ id: 'ww_rifle', type: 'small_arms', range_tiles: 1, accuracy: 0.6, penetration: 8, damage: 1, rof_per_min: 60 }],
    };
    // A gun of one tile's reach, so that it has not fired on him yet when he gives up: fire keeps a man from it.
    const jet = sim.spawn(sim.addUnitType({ ...WING_GUNJET, weapons: [{ ...(WING_GUNJET.weapons ?? [])[0], range_tiles: 1, effective_range_tiles: 1 }] }), 0, fx.from(4.5), fx.from(24.5));
    const cell = sim.spawn(sim.addUnitType(man), 1, fx.from(34.5), fx.from(24.5));
    sim.spawn(sim.addUnitType({ ...man, id: 'ww_captor', weapons: [], sensors: { optics: 1, sight_tiles: 8, signature: 0.6 } }), 0, fx.from(35.5), fx.from(24.5));
    let shock = 0;
    for (; shock < 400 && sim.state.routed[cell] === 0; shock++) {
      sim.debugSuppress(cell, fx.fromInt(50));
      sim.tick();
      if (shock === 170) {
        sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(34.5), y: fx.from(24.5) });
        sim.queueCommand({ kind: 'attack', ids: [jet], target: cell });
      }
    }
    let gaveUp = false;
    let stood = 0;
    for (let t = 0; t < 300 && !(gaveUp && sim.state.moving[jet] === 0); t++) {
      const p = sim.state.posX[jet];
      for (const e of sim.tick()) if (e.kind === 'surrendered') gaveUp = true;
      if (sim.state.moving[jet] === 1 && sim.state.posX[jet] === p) stood++;
    }
    expect(gaveUp).toBe(true);
    expect(stood).toBe(0);
    expect(sim.state.focusTarget[jet]).toBe(-1);
    expect(at(sim, jet)[0]).toBeGreaterThan(34);
  });

  it('broken, it flies away and flies its flight out when the fire lifts; broken by nobody it knows of, it flies on', () => {
    for (const known of [true, false]) {
      const d = duel(WING_JET, 24.5, known ? 34.5 : 47.5, known ? 24.5 : 0.5);
      const inner = d.sim as unknown as { contact: Int32Array };
      send(d.sim, d.id, 4.5, 40.5);
      for (let t = 0; t < 2; t++) d.sim.tick();
      if (!known) inner.contact.fill(0);
      (d.sim as unknown as { startRout(i: number): void }).startRout(d.id);
      d.sim.state.routed[d.id] = 1;
      d.sim.state.pinned[d.id] = 1;
      expect(d.sim.state.moving[d.id]).toBe(1);
      const f = fly(d.sim, d.id, 400, 48);
      expect(f.stood).toBe(0);
      expect(f.ticks).toBeGreaterThan(5);
      expect(d.sim.state.routed[d.id]).toBe(0);
    }
  });
});

describe('a random search for a flight that never ends (GH-3260)', () => {
  // Two edge rules that passed every test above were found this way to loop for ever, once in 37,000 flights. Before changing `wing.ts`, raise
  // this to 200,000 (about six minutes).
  const FLIGHTS = 4000;
  it('any wing the loader takes, from anywhere to anywhere: at most two turns over the straight line', { timeout: 600_000 }, () => {
    let q = 4242;
    const rnd = (): number => ((q = (Math.imul(q, 1103515245) + 12345) >>> 0) >>> 8) / 16777216;
    let flown = 0;
    for (let k = 0; k < FLIGHTS; k++) {
      const size = [48, 48, 80, 128][Math.floor(rnd() * 4)];
      const radius = 1 + rnd() * 10.4;
      const speed = 1 + rnd() * (radius * 4.7 - 1); // tiles a second: under a quarter of the circle's radius a tick
      const rate = (speed * 180) / (radius * Math.PI);
      const p = (): number => (rnd() < 0.5 ? (rnd() < 0.5 ? 0.5 : size - 0.5) : 0.5 + rnd() * (size - 1));
      const [x, y, gx, gy, nose] = [p(), p(), p(), p(), rnd() * 360];
      const { sim, id } = field({ ...WING_JET, mobility: { ...WING_JET.mobility, speed_tiles_s: speed, turn_rate_deg_s: rate } }, x, y, nose, size);
      send(sim, id, gx, gy);
      const limit = Math.hypot(gx - x, gy - y) / (speed / 20) + (2 * 7200) / rate + 2;
      let t = 0;
      do {
        sim.tick();
        t++;
      } while (sim.state.moving[id] === 1 && t <= limit);
      expect(t, `size ${size} speed ${speed} rate ${rate}: ${x},${y} nose ${nose} to ${gx},${gy}`).toBeLessThanOrEqual(limit);
      flown++;
    }
    expect(flown).toBe(FLIGHTS);
  });
});

describe('what may be a wing (GH-3260)', () => {
  const load = (over: Partial<UnitTypeJson>): (() => void) => () => void new Sim({ seed: 1, width: 8, height: 8, capacity: 2 }).addUnitType({ ...WING_JET, ...over });
  const mob = WING_JET.mobility;
  it('refuses a type that could not fly like one', () => {
    expect(load({})).not.toThrow();
    expect(load({ mobility: { ...mob, flight: 'rotary' } })).not.toThrow();
    expect(load({ mobility: { ...mob, flight: 'glider' } })).toThrow(/mobility.flight/);
    expect(load({ mobility: { ...mob, domain: 'ground' } })).toThrow(/domain/);
    expect(load({ mobility: { ...mob, halts_to_fire: true } })).toThrow(/halts_to_fire/);
    expect(load({ mobility: { speed_tiles_s: 5.5, domain: 'air', flight: 'fixed_wing' } })).toThrow(/needs its own mobility.turn_rate_deg_s/);
    expect(load({ mobility: { ...mob, turn_rate_deg_s: 0 } })).toThrow(/turn_rate_deg_s above 0/);
    expect(load({ mobility: { ...mob, speed_tiles_s: 0 } })).toThrow(/speed_tiles_s/);
    expect(load({ hull: { ...WING_JET.hull, transport_slots: 2 } })).toThrow(/transport_slots/);
    // The turning circle in tiles is 57.3 x speed / rate: 11.7 and 12.1 of the 12 allowed; 4.09 and 3.98 ticks' flight of the 4 asked.
    expect(load({ mobility: { ...mob, turn_rate_deg_s: 27 } })).not.toThrow();
    expect(load({ mobility: { ...mob, turn_rate_deg_s: 26 } })).toThrow(/turning circle/);
    expect(load({ mobility: { ...mob, turn_rate_deg_s: 280 } })).not.toThrow();
    expect(load({ mobility: { ...mob, turn_rate_deg_s: 288 } })).toThrow(/turning circle/);
    expect(load({ mobility: { ...mob, speed_tiles_s: 200, turn_rate_deg_s: 0.2 } })).toThrow(/turning circle/); // past an int32
    expect(load({ abilities: ['kamikaze'], weapons: [] })).toThrow(/kamikaze/);
    // Used in passing, and done standing still.
    expect(load({ abilities: ['smoke', 'mark_target', 'mark_tunnel'] })).not.toThrow();
    for (const a of ['garrison', 'breach', 'defuse', 'repair', 'demolish', 'dig_tunnel', 'tunnel_charge', 'construct', 'rescue']) {
      expect(load({ abilities: [a] }), a).toThrow(new RegExp(`the ${a} ability`));
    }
    expect(load({ hull: { ...WING_JET.hull, can_embark: true } })).toThrow(/not on foot/);
    expect(load({ hull: { ...WING_JET.hull, wounds: { type: 'x' } } } as unknown as Partial<UnitTypeJson>)).toThrow(/not on foot/);
    expect(load({ rescue: {} } as unknown as Partial<UnitTypeJson>)).toThrow(/not on foot/);
    expect(load({ role: 'infantry' })).toThrow(/not on foot/);
  });
});

describe('every other way it is given somewhere to go (GH-3260)', () => {
  it('a patrol flies its beat: from leg to leg without standing', () => {
    const { sim, id } = field(WING_JET, 24.5, 24.5, 0);
    sim.queueCommand({ kind: 'setStance', ids: [id], stance: 'patrol', waypoints: [[fx.from(10.5), fx.from(24.5)], [fx.from(36.5), fx.from(24.5)]] });
    sim.tick();
    let least = 99;
    let most = 0;
    let still = 0;
    const moves = sim as unknown as { isEffectivelyMoving(i: number): boolean };
    for (let t = 0; t < 1200; t++) {
      if (t > 0) expect(moves.isEffectivelyMoving(id)).toBe(true); // between two legs too: it has not stopped
      const [x, y] = at(sim, id);
      const h = sim.state.facing[id];
      sim.tick();
      const [nx, ny] = at(sim, id);
      if (nx === x && ny === y) still++;
      expect(Math.abs(turnOf(sim.state.facing[id], h))).toBeLessThanOrEqual(TURN_RAW);
      least = Math.min(least, nx);
      most = Math.max(most, nx);
    }
    expect(still).toBe(0);
    expect(least).toBeLessThan(10.6);
    expect(most).toBeGreaterThan(36.4);
  });

  it('a halt ends its flight where it is, and it does not turn there', () => {
    const { sim, id } = field(WING_JET, 6.5, 24.5, 0);
    send(sim, id, 40.5, 40.5);
    fly(sim, id, 20, 48);
    sim.queueCommand({ kind: 'halt', ids: [id] });
    sim.tick();
    const p = [...at(sim, id), sim.state.facing[id]];
    for (let t = 0; t < 40; t++) sim.tick();
    expect([...at(sim, id), sim.state.facing[id]]).toEqual(p);
  });

  it('a hunt (an attack-move that sweeps) ends: a memory inside its circle is searched, not flown at for ever', () => {
    const { sim, id } = field(WING_GUNJET, 6.5, 24.5, 0);
    const foe = sim.spawn(sim.addUnitType(WING_HULK), 1, fx.from(30.5), fx.from(24.5));
    sim.queueCommand({ kind: 'attackMove', ids: [id], x: fx.from(30.5), y: fx.from(24.5), sweep: true });
    fly(sim, id, 400, 48);
    // The memory it has is 2.5 tiles off: past the 1.5 any other unit searches from, inside the circle of this one.
    const mem = sim as unknown as { lastSeenValid: Uint8Array; lastSeenX: Int32Array; lastSeenY: Int32Array; contact: Int32Array; contactState: Uint8Array };
    sim.state.posX[foe] = fx.from(1.5);
    sim.state.posY[foe] = fx.from(1.5);
    mem.contact[foe] = 0;
    mem.contactState[foe] = 0;
    mem.lastSeenValid[foe] = 1;
    mem.lastSeenX[foe] = fx.add(sim.state.posX[id], fx.from(-2.5));
    mem.lastSeenY[foe] = sim.state.posY[id];
    for (let t = 0; t < 3; t++) sim.tick();
    expect(mem.lastSeenValid[foe]).toBe(0);
    expect(sim.state.moving[id]).toBe(0);
  });

  it('sent out on a formation call it goes, comes back, and the group counts nobody away', () => {
    const sim = new Sim({ seed: 5, width: 48, height: 24, capacity: 16 });
    const jet = sim.addUnitType(WING_GUNJET);
    const tank = sim.addUnitType({ ...WING_HULK, id: 'ww_tank', sensors: { optics: 2, sight_tiles: 12, signature: 1 }, weapons: [{ id: 'ww_mg', type: 'hmg', range_tiles: 8, accuracy: 0.6, penetration: 20, damage: 4, rof_per_min: 120 }] });
    const foe = sim.addUnitType({ ...WING_HULK, hull: { hp: 40, armor: { front: 10, side: 10, rear: 10 } } });
    sim.addFormationType({ ...attackHoldingAir(), id: 'attack' } as FormationJson);
    const ids = [tank, tank, tank, jet].map((t, k) => sim.spawn(t, 0, fx.from(6.5), fx.from(8.5 + 2 * k)));
    sim.spawn(foe, 1, fx.from(22.5), fx.from(12.5));
    sim.queueCommand({ kind: 'attackMove', ids, x: fx.from(30.5), y: fx.from(12.5), formation: 'attack' });
    const inner = sim as unknown as { fmDuty: Uint8Array; fgAway: Int32Array };
    const calls: string[] = [];
    let outAt = -1;
    let backAt = -1;
    for (let t = 0; t < 3000 && backAt < 0; t++) {
      for (const e of sim.tick()) if (e.kind === 'formationCall' && e.entity === ids[3]) calls.push(e.call);
      if (outAt < 0 && inner.fgAway[0] === 1) outAt = t;
      if (outAt >= 0 && inner.fgAway[0] === 0) backAt = t;
    }
    expect(calls).toEqual(['strike', 'return']);
    expect(outAt).toBeGreaterThan(0);
    expect(backAt).toBeGreaterThan(outAt);
  });

  it('a formation that halts on contact does not halt a jet with its bombs gone: it flies the leg it is on', () => {
    const sim = new Sim({ seed: 5, width: 48, height: 24, capacity: 16 });
    const jet = sim.addUnitType(WING_JET);
    const tank = sim.addUnitType({ ...WING_HULK, id: 'ww_tank', sensors: { optics: 2, sight_tiles: 12, signature: 1 }, weapons: [{ id: 'ww_mg', type: 'hmg', range_tiles: 8, accuracy: 0.6, penetration: 20, damage: 4, rof_per_min: 120 }] });
    const foe = sim.addUnitType(WING_HULK);
    sim.addFormationType({ ...attackHoldingAir(), id: 'attack', contact: { ...attackHoldingAir().contact, drill: 'halt' } } as FormationJson);
    const ids = [tank, tank, tank, jet].map((t, k) => sim.spawn(t, 0, fx.from(6.5), fx.from(8.5 + 2 * k)));
    sim.state.storesLeft[ids[3] * 2] = 0;
    // In sight and in reach from the start, so that the contact comes while the jet is on its way to the first checkpoint, 8 tiles on.
    sim.spawn(foe, 1, fx.from(12.5), fx.from(16.5));
    sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(12.5), y: fx.from(16.5) });
    sim.queueCommand({ kind: 'attackMove', ids, x: fx.from(40.5), y: fx.from(12.5), formation: 'attack', sweep: true });
    const inner = sim as unknown as { wpCount: Uint8Array; sweepOrder: Uint8Array };
    let contactAt = -1;
    let flewOn = 0;
    for (let t = 0; t < 1500; t++) {
      const was = [...at(sim, ids[3])];
      const fired = sim.tick().some((e) => e.kind === 'fire');
      if (contactAt < 0 && fired) contactAt = t;
      const now = at(sim, ids[3]);
      if (contactAt >= 0 && t > contactAt && sim.state.moving[ids[3]] === 1 && (now[0] !== was[0] || now[1] !== was[1])) flewOn++;
      if (contactAt >= 0 && t > contactAt + 2 && sim.state.moving[ids[3]] === 0) break;
    }
    expect(contactAt).toBeGreaterThanOrEqual(0);
    expect(sim.state.moving[ids[0]]).toBe(0); // the drill halted the tanks
    expect(inner.wpCount[ids[3]]).toBe(0);
    expect(inner.sweepOrder[ids[3]]).toBe(0);
    expect(flewOn).toBeGreaterThan(3);
  });

  it('in a set-up it is held at the line like any unit, and flies on at the bell', () => {
    const { sim, id } = field(WING_JET, 14.5, 24.5, 0);
    const region = new Int8Array(48 * 48).map((_v, k) => (k % 48 < 16 ? 0 : k % 48 >= 32 ? 1 : -1));
    sim.beginSetup({ untilTick: 100, region });
    send(sim, id, 6.5, 24.5); // its turn would swing it out to x 18, over the line at 16
    for (let t = 0; t < 90; t++) {
      sim.tick();
      expect(at(sim, id)[0]).toBeLessThan(16);
    }
    fly(sim, id, 200, 48);
    expect(at(sim, id)[0]).toBeLessThan(10.1);
  });

  it('brought down it comes down where it is, on the landing every aircraft has', () => {
    const { sim, id } = field(WING_JET, 6.5, 24.5, 0);
    send(sim, id, 40.5, 24.5);
    fly(sim, id, 20, 48);
    const inner = sim as unknown as { mobilityKilled: Uint8Array; airLive: boolean };
    inner.mobilityKilled[id] = 1;
    inner.airLive = true;
    const p = at(sim, id);
    for (let t = 0; t < 60; t++) sim.tick();
    expect(at(sim, id)).toEqual(p);
    expect(sim.state.airState[id]).toBe(2); // AIR_LANDED
  });
});

describe('the wing world (GH-3260)', () => {
  it('saves nothing of its own: a flight cut in a turn, on its run and between passes plays on to the same hash', () => {
    for (const cut of [30, 75, 130, 320, 470]) {
      const a = wingWorld();
      runWingWorld(a, cut);
      const b = wingWorld();
      restoreSim(b.sim, encodeSim(a.sim));
      runWingWorld(a, 200);
      runWingWorld(b, 200);
      expect(b.sim.hash(), `cut at ${cut}`).toBe(a.sim.hash());
    }
  });
});

describe('the turn onto a straight run in to land (GH-3261)', () => {
  // A turning circle of 3.5 tiles, a run of 5; 819 is 4.5 degrees a tick.
  const way = (x: number, y: number, deg: number, gx: number, gy: number, o: { size?: number; radius?: number } = {}): number => {
    const hi = fx.from((o.size ?? 96) - 0.5);
    const radius = o.radius ?? 3.5;
    return wingLandWay(fx.from(x), fx.from(y), Math.round((deg * 65536) / 360) & 0xffff, fx.from(gx), fx.from(gy), fx.from(radius), 819, fx.from(5), fx.from(radius + 0.3), hi, hi);
  };
  it('takes the short way when that leaves the run, else the long way, else flies on', () => {
    // Heading +x. A pad 20 tiles off to the left (+y) or the right.
    expect([way(48, 48, 0, 48, 68), way(48, 48, 0, 48, 28)]).toEqual([1, -1]);
    // 6 tiles square to the left: inside the short turn's circle, 8.8 tiles of run after the long one.
    expect([way(48, 48, 0, 48, 54), way(48, 48, 0, 48, 42)]).toEqual([-1, 1]);
    // Close by, neither way leaves 5 tiles.
    expect([way(48, 48, 0, 50, 48.5), way(48, 48, 0, 46, 48.5)]).toEqual([0, 0]);
    // Behind it, once it is 6 tiles past.
    expect(way(48, 48, 0, 42, 48.2)).toBe(1);
  });
  it('with no room to fly on it turns away from the wall, wherever the pad is', () => {
    for (const gy of [44.5, 51.5]) expect([way(95.4, 48, 10, 93.5, gy), way(95.4, 48, 350, 93.5, gy)], `${gy}`).toEqual([1, -1]);
  });
  it('a pad right across a map larger than any shipped is far enough, not a number that wrapped', () => {
    // 198 tiles, squared, wraps below nothing in the fixed point: it would read as too near and fly on.
    for (const deg of [0, 90]) expect(way(30, 30, deg, 170, 170, { size: 200 }), `${deg}`).toBe(deg === 0 ? 1 : -1);
  });
});
