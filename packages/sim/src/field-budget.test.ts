import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { fx } from './fixed';
import type { FormationJson } from './formation-template';
import { FlowField } from './flowfield';
import { sharedWalk, walk, WALK_MEMO_MAX, type WalkMemo } from './formation';
import { Sim } from './sim';
import { FIELD_BUILD_BUDGET_CELLS } from './tuning';
import { encodeSim, internals, restoreSim, SnapshotRefused } from './snapshot';
import { forkWitness, type ForkVerdict } from './snapshot-witness';
import {
  FIELD_BUDGET_BACK_TICK,
  FIELD_BUDGET_CAPACITY,
  FIELD_BUDGET_H,
  FIELD_BUDGET_HALTED,
  FIELD_BUDGET_ORDER_TICK,
  FIELD_BUDGET_REORDER_TICK,
  FIELD_BUDGET_REORDERED,
  FIELD_BUDGET_W,
  fieldBudgetWorld,
  type FieldBudgetWorld,
} from './field-budget-world.test-helper';

// GH-2779: the field-build budget. A group order whose slot fields would take one tick past FIELD_BUILD_BUDGET_CELLS builds what the tick
// can afford, sends the rest of its members along the order's anchor field toward the click, and queues their own fields for later
// ticks, oldest first. The world is `field-budget-world.test-helper.ts`'s: side 0's 150 walkers and 10 trucks and side 1's 40 walkers on a
// 128 x 64 map with a wall, one plain group move a side at tick 10, a newer order and a halt for 40 of them at tick 11, everyone sent back at tick 300.

/** Fields one side may build in a tick at 128 x 64: half of 524,288, over 8,192, which is 32. */
const PER_TICK = (FIELD_BUILD_BUDGET_CELLS >> 1) / (FIELD_BUDGET_W * FIELD_BUDGET_H);

// `FlowField.compute` counted, so a test reads how many fields each tick built; restored after every test.
const proto = FlowField.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
const compute = proto.compute;
let builds = 0;
proto.compute = function (this: unknown, ...a: unknown[]): unknown {
  builds++;
  return compute.apply(this, a);
};
afterEach(() => {
  builds = 0;
});

interface Tick {
  t: number;
  builds: number;
  queued: number;
}

/** Runs `w` from tick 0 through tick `to - 1` (so `tickCount` ends at `to`), recording builds and the queue after each tick. */
function run(w: FieldBudgetWorld, to: number, from = 0): Tick[] {
  const out: Tick[] = [];
  for (let t = from; t < to; t++) {
    w.drive(t);
    builds = 0;
    w.sim.tick();
    out.push({ t, builds, queued: w.sim.deferredSlotFields });
  }
  return out;
}

/** The queued ids, each side's list oldest first, side 0's list first. */
function queue(sim: Sim): number[] {
  const it = internals(sim);
  const next = it.fpNext as Int32Array;
  const out: number[] = [];
  for (let q = 0; q < 3; q++) {
    let id = (it.fpFirst as Int32Array)[q];
    for (let k = 0; k < (it.fpCount as Int32Array)[q]; k++) {
      out.push(id);
      id = next[id];
    }
  }
  return out;
}

/** Whether unit `i` follows a field keyed toward its own goal tile. */
function onOwnField(sim: Sim, i: number): boolean {
  const it = internals(sim);
  const ref = (it.fieldRef as Int32Array)[i];
  if (ref < 0) return false;
  const key = (it.fieldGoalKey as number[])[ref];
  return key === ((it.goalY as Int32Array)[i] >> 16) * sim.width + ((it.goalX as Int32Array)[i] >> 16);
}

describe('the budget spreads one group order over ticks (GH-2779)', () => {
  // The red-first check. With the budget switched off (FIELD_BUILD_BUDGET_CELLS = 1e12) tick 10 builds every slot field at once and the
  // first assertion is red.
  // The order tick builds each side's 32 and one more: side 0's trucks' anchor. An anchor is built when its first deferred member needs
  // it, past the half, so a side's orders cost at most its half plus one anchor per movement domain per order (foot, vehicle, air).
  it('the order tick builds each side\'s 32 fields and the trucks\' anchor, queues the rest, and no tick builds more', () => {
    const ticks = run(fieldBudgetWorld(), 16);
    const at = (t: number): Tick => ticks[t];
    expect(at(FIELD_BUDGET_ORDER_TICK).builds).toBe(2 * PER_TICK + 1);
    expect(at(FIELD_BUDGET_ORDER_TICK).queued).toBe(127 + 8);
    // At most both halves and two anchors (tick 11: the re-order's anchor and a slot field of side 1's left over).
    for (const k of ticks) expect(k.builds, `tick ${k.t}`).toBeLessThanOrEqual(2 * PER_TICK + 2);
    // Tick 11 drains 32 of side 0's and side 1's last 8 before the commands; the newer order, with side 0's half spent, queues its 30 again
    // (none had been drained: they keep their places) and the halt leaves its 10 stale entries for a later drain to drop: 127 - 32 = 95.
    expect(at(FIELD_BUDGET_REORDER_TICK).queued).toBe(95);
    expect(at(14).queued).toBe(0);
  });

  it('once the queue is empty every moving walker follows a field toward its own slot, not the anchor', () => {
    const w = fieldBudgetWorld();
    run(w, 15);
    let moving = 0;
    for (const i of w.ids) {
      if (w.sim.state.moving[i] === 0) continue;
      moving++;
      expect(onOwnField(w.sim, i), `unit ${i}`).toBe(true);
    }
    expect(moving).toBeGreaterThan(130);
  });

  // Each list is the command loop's order (`cmd.ids`), so the earliest members are built first. Mutation: in `deferSlotField`, link at
  // the head instead of the tail: side 0's list reads descending and this is red.
  it('each side\'s list is oldest first: a member queued earlier is built earlier', () => {
    const w = fieldBudgetWorld();
    run(w, FIELD_BUDGET_ORDER_TICK + 1);
    const q = queue(w.sim);
    expect(q.length).toBe(127 + 8);
    const side0 = q.slice(0, 127);
    const side1 = q.slice(127);
    for (const list of [side0, side1]) for (let k = 1; k < list.length; k++) expect(list[k]).toBeGreaterThan(list[k - 1]);
    expect(side1.every((i) => w.east.includes(i))).toBe(true);
    // Tick 11 drains the first 32 of side 0's, in that order.
    run(w, FIELD_BUDGET_ORDER_TICK + 2, FIELD_BUDGET_ORDER_TICK + 1);
    for (const i of q.slice(0, PER_TICK)) {
      if (FIELD_BUDGET_REORDERED.includes(i) || FIELD_BUDGET_HALTED.includes(i)) continue;
      expect(onOwnField(w.sim, i), `unit ${i}`).toBe(true);
    }
  });

  // Why the budget is what it is. In a placed KDF against Sarim room the KDF orders 13 ground units and Sarim 27, on maps of 96 x 96 at
  // most. Equal shares are not equal waits, so a share has to cover the larger army. Mutation: the budget back at 262,144 (14 a side a
  // tick): 12 of the 27 wait and this is red.
  it('on a 96 x 96 map a side\'s share covers the larger army of a placed room: neither 13 units nor 27 wait', () => {
    const sim = new Sim({ seed: 9, width: 96, height: 96, capacity: 48 });
    const t = sim.addUnitType({ id: 'fb_room', role: 'infantry', hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 4, signature: 1 } });
    const side = (s: 0 | 1, n: number, x: number): number[] => Array.from({ length: n }, (_, k) => sim.spawn(t, s, fx.fromInt(x + (k % 7)), fx.fromInt(40 + (k - (k % 7)) / 7)));
    const small = side(0, 13, 8);
    const large = side(1, 27, 80);
    sim.queueCommand({ kind: 'attackMove', ids: small, x: fx.fromInt(70), y: fx.fromInt(44) });
    sim.queueCommand({ kind: 'attackMove', ids: large, x: fx.fromInt(20), y: fx.fromInt(44) });
    sim.tick();
    expect(sim.deferredSlotFields).toBe(0);
    for (const i of [...small, ...large]) expect(onOwnField(sim, i), `unit ${i}`).toBe(true);
  });

  it('an order the budget can afford builds every slot field in its own tick and queues nothing', () => {
    const w = fieldBudgetWorld();
    const ids = w.ids.slice(0, 30);
    w.sim.queueCommand({ kind: 'move', ids, x: fx.from(48.5), y: fx.from(31.5) });
    builds = 0;
    w.sim.tick();
    expect(w.sim.deferredSlotFields).toBe(0);
    for (const i of ids) expect(onOwnField(w.sim, i), `unit ${i}`).toBe(true);
    expect(builds).toBeLessThanOrEqual(PER_TICK);
  });
});

// GH-2779, the other half: a single order (one unit, or the leg a patrol gives each of its units) wants a field of its own as well, and has no
// group's click to walk toward meanwhile. Past its side's half the unit keeps its order and stands (`fpAnchor` -1) until its field is built.
describe('an order a unit, all in one tick, is spread as well: the unit stands until its own field is built', () => {
  /** The budget world's units on open ground, one plain move a unit to a tile of its own; side `first`'s orders are applied first. */
  function each(first: 0 | 1 = 0, spread = true): { w: FieldBudgetWorld; all: number[]; goalOf: Map<number, number> } {
    const w = fieldBudgetWorld();
    if (!spread) (w.sim as unknown as { fieldBudgetSpent: () => boolean }).fieldBudgetSpent = () => false;
    const goalOf = new Map<number, number>();
    const send = (ids: readonly number[], col0: number): void =>
      ids.forEach((id, k) => {
        const x = col0 + 2 * (k % 8);
        const y = 4 + 2 * ((k - (k % 8)) / 8);
        goalOf.set(id, y * FIELD_BUDGET_W + x);
        w.sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(x + 0.5), y: fx.from(y + 0.5) });
      });
    if (first === 1) send(w.east, 2);
    send(w.ids, 36);
    if (first === 0) send(w.east, 2);
    return { w, all: [...w.ids, ...w.east], goalOf };
  }
  const at = (sim: Sim, i: number): string => `${sim.state.posX[i]},${sim.state.posY[i]}`;
  const tile = (sim: Sim, i: number): number => (sim.state.posY[i] >> 16) * sim.width + (sim.state.posX[i] >> 16);

  // The red-first check: on the build before, the order tick builds all 200.
  it('no tick builds more than each side\'s 32 and one lone order, and side 0\'s 160 are all served by the fifth tick', () => {
    for (const first of [0, 1] as const) {
      const { w } = each(first);
      const seen: number[] = [];
      const left: number[] = [];
      for (let t = 0; t < 6; t++) {
        builds = 0;
        w.sim.tick();
        seen.push(builds);
        left.push(w.sim.deferredSlotFields);
      }
      // The order tick: 32 a side and one more, the lone order that may pass the half. Then side 0's 127 left are 32 a tick and side 1's 7
      // go in one, whichever side is applied first.
      expect(seen).toEqual([66, 39, 32, 32, 31, 0]);
      expect(left).toEqual([134, 95, 63, 31, 0, 0]);
    }
  });

  it('a unit that waits has its order and stands still, and walks the tick its field is built', () => {
    const { w, all } = each();
    const start = new Map(all.map((i) => [i, at(w.sim, i)]));
    w.sim.tick();
    let stood = 0;
    while (w.sim.deferredSlotFields > 0) {
      for (const i of queue(w.sim)) {
        stood++;
        expect(w.sim.state.moving[i], `unit ${i} moving`).toBe(1);
        expect(at(w.sim, i), `unit ${i} position`).toBe(start.get(i));
      }
      w.sim.tick();
    }
    expect(stood).toBe(134 + 95 + 63 + 31);
    for (const i of all) {
      expect(onOwnField(w.sim, i), `unit ${i}`).toBe(true);
      expect(at(w.sim, i), `unit ${i} has set off`).not.toBe(start.get(i));
    }
  });

  it('every unit ends on its own tile, as with the spreading off', () => {
    for (const spread of [true, false]) {
      const { w, all, goalOf } = each(0, spread);
      for (let t = 0; t < 2400; t++) w.sim.tick();
      expect(all.filter((i) => tile(w.sim, i) !== goalOf.get(i)), `spread ${spread}`).toEqual([]);
      expect(all.filter((i) => w.sim.state.moving[i] === 1)).toEqual([]);
    }
  }, 60_000);

  it('a halt, or a rule that sends a waiting unit straight somewhere else, is not held by the old entry', () => {
    const { w } = each();
    w.sim.tick();
    const [a, b] = queue(w.sim).slice(125, 127); // side 0's last two, whose entries are not reached for three more ticks
    const it2 = internals(w.sim);
    const startA = at(w.sim, a);
    const startB = at(w.sim, b);
    w.sim.queueCommand({ kind: 'halt', ids: [a] });
    // What a rule that walks a unit straight at a point writes (the medic's walk-up): a goal and no field.
    (it2.goalX as Int32Array)[b] += 3 << 16;
    w.sim.tick();
    expect(queue(w.sim)).toEqual(expect.arrayContaining([a, b]));
    expect(w.sim.state.moving[a]).toBe(0);
    expect(at(w.sim, a)).toBe(startA);
    expect(at(w.sim, b)).not.toBe(startB);
    for (let t = 0; t < 5; t++) w.sim.tick();
    expect((it2.fieldRef as Int32Array)[a]).toBe(-1);
    expect((it2.fieldRef as Int32Array)[b]).toBe(-1);
  });

  // Mutation: drop `this.fpAnchor[i] < 0 &&` from `fpStands`. The member is held by an entry that is not its rule's.
  it('a waiting member of a group order that a rule sends straight at its goal walks: only an order of one unit stands', () => {
    const w = fieldBudgetWorld();
    run(w, FIELD_BUDGET_ORDER_TICK + 1);
    const id = queue(w.sim)[120];
    const it2 = internals(w.sim);
    expect((it2.fpAnchor as Int32Array)[id]).toBeGreaterThanOrEqual(0);
    (it2.fieldRef as Int32Array)[id] = -1;
    const start = at(w.sim, id);
    w.sim.tick();
    expect(queue(w.sim), 'premise: still listed').toContain(id);
    expect(at(w.sim, id)).not.toBe(start);
  });

  it('a patrol, one order that the sim gives each unit, is spread the same way', () => {
    const w = fieldBudgetWorld();
    w.sim.queueCommand({ kind: 'setStance', ids: w.ids.slice(0, 150), stance: 'patrol', waypoints: [[fx.from(48.5), fx.from(31.5)], [fx.from(20.5), fx.from(31.5)]] });
    let most = 0;
    let waited = 0;
    for (let t = 0; t < 12; t++) {
      builds = 0;
      w.sim.tick();
      most = builds > most ? builds : most;
      waited = w.sim.deferredSlotFields > waited ? w.sim.deferredSlotFields : waited;
    }
    expect(waited).toBeGreaterThan(50);
    expect(most).toBe(PER_TICK + 1);
    expect(w.sim.deferredSlotFields).toBe(0);
  });

  // Mutation: drop `this.fieldRef[i] < 0 &&` from `fpStands`. The old entry holds the unit although its field is there.
  it('a waiting unit sent again to the same tile, whose field is built at once, sets off and does not wait for the old entry', () => {
    const { w, goalOf } = each();
    w.sim.tick();
    const id = queue(w.sim)[120]; // side 0's, three ticks from its turn
    const goal = goalOf.get(id) ?? 0;
    const start = at(w.sim, id);
    const [gx, gy] = [goal % FIELD_BUDGET_W, (goal - (goal % FIELD_BUDGET_W)) / FIELD_BUDGET_W];
    w.sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(gx + 0.5), y: fx.from(gy + 0.5) });
    w.sim.tick();
    expect(queue(w.sim), 'premise: the old entry is still listed').toContain(id);
    expect(onOwnField(w.sim, id)).toBe(true);
    expect(at(w.sim, id)).not.toBe(start);
  });

  // Mutation: queue a lone unit in the foot domain (`this.fpDomain[id] = ax < 0 ? 0 : d` in `deferSlotField`). The trucks' fields ignore the boulders.
  it('a lone truck that waited gets a field of its own domain on a map with a boulder', () => {
    const { w } = each();
    w.sim.setBoulder(100, 60, true);
    w.sim.tick();
    const trucks = queue(w.sim).filter((i) => i >= 150 && i < 160);
    expect(trucks.length).toBe(10);
    while (w.sim.deferredSlotFields > 0) w.sim.tick();
    const it2 = internals(w.sim);
    for (const i of trucks) expect((it2.fieldDomain as number[])[(it2.fieldRef as Int32Array)[i]], `truck ${i}`).toBe(1);
  });

  // Mutation: `exact` orders never deferred (`!cmd.exact &&`). They build all 100 in one tick.
  it('an exact order is spread too', () => {
    const w = fieldBudgetWorld();
    for (let k = 0; k < 100; k++) w.sim.queueCommand({ kind: 'move', ids: [w.ids[k]], x: fx.from(36.5 + (k % 10)), y: fx.from(4.5 + (k - (k % 10)) / 10), exact: true });
    builds = 0;
    w.sim.tick();
    expect(builds).toBe(PER_TICK + 1);
    expect(w.sim.deferredSlotFields).toBe(100 - PER_TICK - 1);
  });

  // Mutation: drop `!this.fpStands(j) &&` from `sepMoves`.
  it('others read a unit that stands waiting as standing, not as a mover', () => {
    const { w } = each();
    w.sim.tick();
    const id = queue(w.sim)[0];
    const moves = (w.sim as unknown as { sepMoves: (j: number) => boolean }).sepMoves.bind(w.sim);
    expect(moves(id)).toBe(false);
    w.sim.tick();
    expect(onOwnField(w.sim, id)).toBe(true);
    expect(moves(id)).toBe(true);
  });

  it('a snapshot cut while units stand waiting restores and replays to the same hashes', () => {
    const { w } = each();
    for (let t = 0; t < 2; t++) w.sim.tick();
    expect(w.sim.deferredSlotFields).toBe(95);
    const copy = fieldBudgetWorld().sim;
    restoreSim(copy, encodeSim(w.sim));
    for (let t = 0; t < 120; t++) {
      expect(copy.hash(), `tick ${t}`).toBe(w.sim.hash());
      copy.tick();
      w.sim.tick();
    }
  });
});

// A patrol gives each unit an order of its own round the same waypoint, so each one's slot search walked the same ground again, wider and
// wider as the near tiles filled (GH-3484 step 2). The pass now remembers its walks and hands them from leg to leg.
describe('the legs of one patrol pass share their walks over the ground (GH-3484)', () => {
  type Leg = (cmd: unknown, patrolLeg: boolean, walks?: WalkMemo) => void;
  /** Two beats on side 0 (one of them with the trucks) and one on side 1, with boulders, so there are two masks. */
  function beats(share: boolean): { sim: Sim; legs: { n: number; memos: Set<WalkMemo> } } {
    const w = fieldBudgetWorld();
    // On the columns the trucks' ranks fall on, with a gap every fourth row: a truck seated by the foot walk would stand on a boulder.
    for (let x = 34; x <= 46; x += 3) for (let y = 20; y < 44; y++) if (y % 4 !== 3) w.sim.setBoulder(x, y, true);
    const legs = { n: 0, memos: new Set<WalkMemo>() };
    const own = w.sim as unknown as { applyMove: Leg };
    const applyMove = own.applyMove.bind(w.sim);
    own.applyMove = (cmd, patrolLeg, walks): void => {
      if (patrolLeg) {
        legs.n++;
        if (walks !== undefined) legs.memos.add(walks);
      }
      applyMove(cmd, patrolLeg, share ? walks : undefined);
    };
    const beat = (ids: readonly number[], x: number, y: number, x2: number, y2: number): void =>
      w.sim.queueCommand({ kind: 'setStance', ids: [...ids], stance: 'patrol', waypoints: [[fx.from(x + 0.5), fx.from(y + 0.5)], [fx.from(x2 + 0.5), fx.from(y2 + 0.5)]] });
    beat(w.ids.slice(0, 80), 20, 12, 24, 50);
    beat(w.ids.slice(80), 46, 31, 20, 50);
    beat(w.east, 40, 20, 60, 50);
    return { sim: w.sim, legs };
  }

  // Red before the memo: no leg is handed one. Mutation: a fresh memo for each leg in `stepPatrolStance`: 200 of them.
  it('200 legs in one tick are handed one memo, and it holds a few walks, not one a leg', () => {
    const { sim, legs } = beats(true);
    sim.tick();
    expect(legs.n).toBe(200);
    expect(legs.memos.size).toBe(1);
    const [memo] = legs.memos;
    // Three waypoints, two masks, and a radius of 8, 16 or 32.
    expect(memo.length).toBeGreaterThan(3);
    expect(memo.length).toBeLessThanOrEqual(18);
  });

  // Mutations, each red here: `sharedWalk` compares no mask, no origin (both coordinates), or no depth.
  it('every unit stands where it stands without the sharing, tick by tick, over the beat and back', () => {
    const a = beats(true).sim;
    const b = beats(false).sim;
    for (let t = 0; t < 900; t++) {
      a.tick();
      b.tick();
      expect(a.hash(), `tick ${t}`).toBe(b.hash());
    }
  }, 60_000);

  // Mutation: drop the clear when the memo is full. It grows past WALK_MEMO_MAX.
  it('the memo is bounded: more walks than it holds are walked again, not kept', () => {
    const mask = new Uint8Array(32 * 32);
    const memo: WalkMemo = [];
    expect(WALK_MEMO_MAX).toBe(64);
    for (let k = 0; k < 3 * WALK_MEMO_MAX; k++) {
      const origin = [k % 32, (k - (k % 32)) / 32] as const;
      expect(sharedWalk(memo, mask, 32, 32, origin, 4)).toEqual(walk(mask, 32, 32, origin, 4));
      expect(memo.length).toBeLessThanOrEqual(WALK_MEMO_MAX);
    }
  });
});

// Teams on foot have bodies since GH-3293: they wait for, steer round and stop beside each other. A member that is held or steering while
// its slot field is still queued walks the shared anchor field meanwhile; none of that may cost it its own path, or leave it anywhere else
// than the same order leaves it with the spreading off.
describe('a deferred member with a body still gets its own path (GH-2779 with GH-3293)', () => {
  const RADIUS = 9 / 20;
  /** 200 teams a tile apart, so a neighbour's body is a tenth of a tile away; every fourth is given no order and stands in the way. */
  function crowd(): { sim: Sim; sent: number[] } {
    const sim = new Sim({ seed: 0x3293, width: FIELD_BUDGET_W, height: FIELD_BUDGET_H, capacity: 210 });
    for (let y = 8; y < 56; y++) sim.setBlocked(32, y, true);
    const type = sim.addUnitType({
      id: 'fb_body',
      role: 'infantry',
      hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
      mobility: { speed_tiles_s: 2, footprint: { half_length_tiles: RADIUS, half_width_tiles: RADIUS } },
      sensors: { optics: 1, sight_tiles: 8, signature: 1 },
    });
    const sent: number[] = [];
    for (let k = 0; k < 200; k++) {
      const id = sim.spawn(type, 0, fx.from(4.5 + (k % 20)), fx.from(26.5 + (k - (k % 20)) / 20));
      if (k % 4 !== 1) sent.push(id);
    }
    sim.queueCommand({ kind: 'move', ids: sent, x: fx.from(48.5), y: fx.from(31.5) });
    return { sim, sent };
  }
  const col = (sim: Sim, name: string): ArrayLike<number> => internals(sim)[name] as ArrayLike<number>;
  // Mutations, each red here: the drain drops an entry whose unit is waiting (`this.sepWait[id] === 0 &&` in `valid`); a held step gives up
  // its field (`this.fieldRef[i] = -1` where `stepMovement` adds 2 to `sepWait`).
  it('held or steering while queued, it is on its own field when the queue is empty', () => {
    const { sim } = crowd();
    const held = new Set<number>();
    sim.tick();
    expect(sim.deferredSlotFields).toBeGreaterThan(100); // premise: most of the order waits
    while (sim.deferredSlotFields > 0) {
      for (const i of queue(sim)) if (col(sim, 'sepWait')[i] > 0) held.add(i);
      sim.tick();
      expect(sim.tickCount).toBeLessThan(20);
    }
    expect(held.size).toBeGreaterThan(20); // premise: the bodies do hold queued members up
    for (const i of held) {
      if (sim.state.moving[i] === 0) continue;
      expect(onOwnField(sim, i), `unit ${i}`).toBe(true);
    }
  });

  it('the order ends as it does with the spreading off: the same teams on their slots, and none left walking', () => {
    const end = (spread: boolean): { onSlot: number; walking: number } => {
      const { sim, sent } = crowd();
      if (!spread) (sim as unknown as { fieldBudgetSpent: () => boolean }).fieldBudgetSpent = () => false;
      sim.tick();
      expect(sim.deferredSlotFields > 0).toBe(spread);
      const goal = new Map(sent.map((i) => [i, [col(sim, 'goalX')[i], col(sim, 'goalY')[i]] as const]));
      for (let t = 0; t < 900; t++) sim.tick();
      const onSlot = sent.filter((i) => sim.state.posX[i] === goal.get(i)?.[0] && sim.state.posY[i] === goal.get(i)?.[1]).length;
      return { onSlot, walking: sent.filter((i) => sim.state.moving[i] === 1).length };
    };
    expect(end(true)).toEqual({ onSlot: 150, walking: 0 });
    expect(end(false)).toEqual({ onSlot: 150, walking: 0 });
  }, 60_000);
});

describe('the budget is each side\'s, whichever order applies first (GH-2779, the manager\'s ruling)', () => {
  // Commands apply in the order they were queued (in a versus room, seat order), so a single shared budget always starved the side
  // whose order came second. Each side now has its own half. Mutation: key every unit to one budget (`fpSideOf` returns 0). Side 1's
  // order, applied second, gets nothing built in its order tick and this is red.
  const orderTick = (side1First: boolean): { charged: number[]; built1: number; queued1: number } => {
    const w = fieldBudgetWorld();
    run(w, FIELD_BUDGET_ORDER_TICK);
    const west = () => w.sim.queueCommand({ kind: 'move', ids: [...w.ids], x: fx.fromInt(48), y: fx.fromInt(31) });
    const east = () => w.sim.queueCommand({ kind: 'move', ids: [...w.east], x: fx.fromInt(14), y: fx.fromInt(31) });
    if (side1First) { east(); west(); } else { west(); east(); }
    w.sim.tick();
    const it = internals(w.sim);
    const cells = FIELD_BUDGET_W * FIELD_BUDGET_H;
    const charged = Array.from(it.fbSide as Int32Array, (c) => c / cells);
    return { charged, built1: w.east.filter((i) => onOwnField(w.sim, i)).length, queued1: (it.fpCount as Int32Array)[1] };
  };

  // What each side is CHARGED does not depend on which order applies first. (Which fields a side finds already built can: with side 1's
  // order first, 21 of side 0's back-rank slots reuse fields side 1's order built, free, which is reuse, not budget.)
  it('each side is charged its own half in the order tick, and side 1 gets its 32 whether its order applies second or first', () => {
    const a = orderTick(false);
    const b = orderTick(true);
    expect(a.charged).toEqual([PER_TICK + 1, PER_TICK, 0]); // side 0's 32 and its trucks' anchor
    expect(a.built1).toBe(PER_TICK);
    expect(a.queued1).toBe(8);
    expect(b).toEqual(a);
  });
});

describe('what the budget defers, and what it never does', () => {
  // A player sends the army, then picks one unit out while the army's paths are still being built. Mutation: `if (lone)` in
  // `fieldBudgetSpent` made false. The lone unit stands behind 95 others and this is red.
  it('a one-unit order given while a big one is still being served sets off in its own tick, one a side a tick', () => {
    const w = fieldBudgetWorld();
    run(w, FIELD_BUDGET_ORDER_TICK + 1);
    expect(w.sim.deferredSlotFields).toBe(127 + 8);
    const [first, second] = w.ids;
    w.sim.queueCommand({ kind: 'move', ids: [first], x: fx.fromInt(50), y: fx.fromInt(60) });
    w.sim.queueCommand({ kind: 'move', ids: [second], x: fx.fromInt(40), y: fx.fromInt(60) });
    w.sim.tick(); // the drain spends side 0's half before the orders are read
    expect(queue(w.sim)).not.toContain(first);
    expect(onOwnField(w.sim, first)).toBe(true);
    expect(queue(w.sim)).toContain(second);
  });

  // With a boulder under the click, a vehicle's snapped click tile is not the foot one, so a deferred truck's anchor must be the
  // vehicle snap, keyed in the vehicle domain. Mutation: anchor on (fgx, fgy) for every domain. The trucks' anchor is the boulder tile.
  it('a deferred truck walks a vehicle-domain anchor toward the vehicle snap of the click, not the foot snap', () => {
    const w = fieldBudgetWorld();
    w.sim.setBoulder(48, 31, true);
    run(w, FIELD_BUDGET_ORDER_TICK + 1);
    const it = internals(w.sim);
    const trucks = queue(w.sim).filter((i) => i >= 150 && i < 160);
    expect(trucks.length).toBeGreaterThan(0);
    for (const i of trucks) {
      const anchor = (it.fpAnchor as Int32Array)[i];
      expect((it.fieldDomain as number[])[anchor], `truck ${i}`).toBe(1);
      expect((it.fieldGoalKey as number[])[anchor], `truck ${i}`).not.toBe(31 * FIELD_BUDGET_W + 48);
    }
  });

  // On a map of more cells than the budget, no second field fits a tick, so the first build of a tick must always be affordable.
  // Mutation: drop `used > 0 &&` from fieldBudgetSpent. Every slot is deferred and the drain never builds: the queue stays full.
  it('on a map larger than the budget, a group order still gets one field a tick', () => {
    const side = 730; // 532,900 cells > 524,288
    expect(side * side).toBeGreaterThan(FIELD_BUILD_BUDGET_CELLS);
    const sim = new Sim({ seed: 5, width: side, height: side, capacity: 8 });
    const t = sim.addUnitType({ id: 'fb_big', role: 'infantry', hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 4, signature: 1 } });
    const ids = [0, 1, 2].map((k) => sim.spawn(t, 0, fx.fromInt(5 + k), fx.fromInt(5)));
    sim.queueCommand({ kind: 'move', ids, x: fx.fromInt(20), y: fx.fromInt(20) });
    const perTick: number[] = [];
    for (let k = 0; k < 4; k++) {
      builds = 0;
      sim.tick();
      perTick.push(builds);
    }
    expect(sim.deferredSlotFields).toBe(0);
    for (const i of ids) expect(onOwnField(sim, i), `unit ${i}`).toBe(true);
    expect(Math.max(...perTick)).toBeLessThanOrEqual(2); // one slot field, and the anchor on the order tick
  }, 60_000);
});

describe('a formation march deferred behind the budget', () => {
  // A march's goal is checkpoint 1's slot, so a deferred member must walk toward checkpoint 1, not toward the final click, which may be
  // a whole route away. Mutation: anchor on the snapped click for marches too (`const ax = vehicleAnchor ? vgx : fgx`). The anchors read
  // the click tile and lie far from the members' goals.
  it('a deferred column member walks an anchor at checkpoint 1, nearer its own slot than the click is', () => {
    const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
    const column = JSON.parse(readFileSync(join(ROOT, 'data', 'formations', 'column.json'), 'utf8')) as FormationJson;
    const w = fieldBudgetWorld();
    w.sim.addFormationType(column);
    run(w, FIELD_BUDGET_ORDER_TICK);
    // A plain order for 100 walkers spends the tick's budget; then a column march for 40 more, to the far east of the wall.
    w.sim.queueCommand({ kind: 'move', ids: w.ids.slice(0, 100), x: fx.fromInt(48), y: fx.fromInt(31) });
    const marchers = w.ids.slice(100, 140);
    const click = 58 * FIELD_BUDGET_W + 60;
    w.sim.queueCommand({ kind: 'move', ids: marchers, x: fx.fromInt(60), y: fx.fromInt(58), formation: 'column' } as never);
    w.sim.tick();
    const it = internals(w.sim);
    const deferred = queue(w.sim).filter((i) => marchers.includes(i));
    expect(deferred.length).toBeGreaterThan(0);
    for (const i of deferred) {
      const key = (it.fieldGoalKey as number[])[(it.fpAnchor as Int32Array)[i]];
      expect(key, `unit ${i}: anchored on the final click`).not.toBe(click);
      const ax = key % FIELD_BUDGET_W;
      const ay = (key - ax) / FIELD_BUDGET_W;
      const gx = (it.goalX as Int32Array)[i] >> 16;
      const gy = (it.goalY as Int32Array)[i] >> 16;
      // Checkpoint 1's column file runs back along the route, so the slot is a few tiles behind it, and the click is a route away.
      const toAnchor = Math.max(Math.abs(gx - ax), Math.abs(gy - ay));
      const toClick = Math.max(Math.abs(gx - 60), Math.abs(gy - 58));
      expect(toAnchor, `unit ${i}: goal (${gx}, ${gy}), anchor (${ax}, ${ay})`).toBeLessThan(toClick / 2);
    }
  });
});

describe('the drain charges only what it builds', () => {
  // Tick 11 (no new commands) affords side 0 32 builds. Its 33rd entry's field is built beforehand, outside any tick, so it costs that
  // tick nothing: the drain stamps it and stops at the 34th. Mutation: drop `!this.fieldCached(gx, gy, d) &&` from the drain. It stops at
  // the 33rd, a cached field it could have taken for free, and one more stays queued.
  it('an entry whose field is already built is taken even when the budget is spent', () => {
    const w = fieldBudgetWorld();
    run(w, FIELD_BUDGET_ORDER_TICK + 1);
    const q = queue(w.sim);
    const it = internals(w.sim);
    const id = q[PER_TICK];
    const tile = (it.fpTile as Int32Array)[id];
    const build = w.sim as unknown as { fieldFor(gx: number, gy: number, d: number): number };
    build.fieldFor(tile % FIELD_BUDGET_W, (tile - (tile % FIELD_BUDGET_W)) / FIELD_BUDGET_W, (it.fpDomain as Uint8Array)[id]);
    w.sim.tick();
    expect(onOwnField(w.sim, id)).toBe(true);
    // Side 1's 8 drain within its own half; side 0's list loses 32 and the free 33rd.
    expect(w.sim.deferredSlotFields).toBe(q.length - 8 - PER_TICK - 1);
  });
});

describe('the drain honours an entry only while the unit still walks the anchor toward that slot', () => {
  /** The world just after the order tick, and the unit at the head of the queue. */
  const atHead = (): { w: FieldBudgetWorld; id: number; anchor: number } => {
    const w = fieldBudgetWorld();
    run(w, FIELD_BUDGET_ORDER_TICK + 1);
    const id = queue(w.sim)[0];
    const anchor = (internals(w.sim).fieldRef as Int32Array)[id];
    expect((internals(w.sim).fpAnchor as Int32Array)[id]).toBe(anchor);
    return { w, id, anchor };
  };
  /** One tick (tick 11's drain), with no drive: only the drain decides. */
  const drainOnce = (w: FieldBudgetWorld): void => {
    w.sim.tick();
  };

  it('the head entry, untouched, is built on the next tick (the harness for the four cases below is sound)', () => {
    const { w, id } = atHead();
    drainOnce(w);
    expect(onOwnField(w.sim, id)).toBe(true);
  });

  // A death clears `moving` and `fieldRef` as well, so the other checks would catch it too; `removeFromPlay` (taken off the field: an
  // exfil, a withdrawal) clears only `alive`, so it is the case the alive check alone decides.
  // Mutation: drop `this.alive[id] === 1 &&` from the drain's checks. The removed man's field is built and stamped.
  it('a unit taken out of play while queued is not given a field', () => {
    const { w, id, anchor } = atHead();
    w.sim.removeFromPlay(id);
    expect((internals(w.sim).fieldRef as Int32Array)[id], 'removeFromPlay leaves fieldRef alone').toBe(anchor);
    drainOnce(w);
    expect((internals(w.sim).fieldRef as Int32Array)[id]).toBe(anchor);
    expect(queue(w.sim)).not.toContain(id);
  });

  // Mutation: drop `this.moving[id] === 1 &&`. A unit that has stopped (an aircraft lifting off or being armed on its pad has `moving` 0 and keeps `fieldRef`) is given one.
  it('a unit that stopped while queued is not given a field', () => {
    const { w, id, anchor } = atHead();
    (internals(w.sim).moving as Uint8Array)[id] = 0;
    drainOnce(w);
    expect((internals(w.sim).fieldRef as Int32Array)[id]).toBe(anchor);
  });

  // Mutation: drop `this.fieldRef[id] === this.fpAnchor[id] &&`. A unit some other rule re-routed is overwritten with the old slot's field.
  it('a unit already following another field keeps it', () => {
    const { w, id, anchor } = atHead();
    const other = anchor === 0 ? 1 : 0;
    (internals(w.sim).fieldRef as Int32Array)[id] = other;
    drainOnce(w);
    expect((internals(w.sim).fieldRef as Int32Array)[id]).toBe(other);
  });

  // Mutation: drop the two goal-tile comparisons. A unit whose goal moved is sent along a field toward the tile it no longer wants.
  it('a unit whose goal moved off the queued tile is not given that tile\'s field', () => {
    const { w, id, anchor } = atHead();
    const goalX = internals(w.sim).goalX as Int32Array;
    goalX[id] = fx.add(goalX[id], fx.fromInt(2));
    drainOnce(w);
    expect((internals(w.sim).fieldRef as Int32Array)[id]).toBe(anchor);
  });
});

// The first boulder (or wheeled barrier) on a map splits the vehicle mask from the foot mask and re-keys every vehicle's field
// (`splitVehicleMask`), the anchor a queued truck walks included. Mutation: delete the `fpAnchor` carry in `splitVehicleMask`. The trucks'
// entries are dropped as re-routed and they stay on the anchor.
describe('a vehicle mask split mid-queue', () => {
  it('a queued truck keeps its entry across the re-key and gets its own field', () => {
    const w = fieldBudgetWorld();
    run(w, FIELD_BUDGET_ORDER_TICK + 1);
    const trucks = queue(w.sim).filter((i) => i >= 150 && i < 160);
    expect(trucks.length).toBeGreaterThan(0);
    w.sim.setBoulder(60, 60, true);
    for (const i of trucks) expect((internals(w.sim).fpAnchor as Int32Array)[i], `truck ${i}`).toBe((internals(w.sim).fieldRef as Int32Array)[i]);
    run(w, FIELD_BUDGET_ORDER_TICK + 6, FIELD_BUDGET_ORDER_TICK + 1);
    expect(w.sim.deferredSlotFields).toBe(0);
    for (const i of trucks) {
      if (w.sim.state.moving[i] === 0) continue;
      expect(onOwnField(w.sim, i), `truck ${i}`).toBe(true);
      expect((internals(w.sim).fieldDomain as number[])[(internals(w.sim).fieldRef as Int32Array)[i]], `truck ${i} on a vehicle field`).toBe(1);
    }
  });
});

describe('the queue in hash() and in a snapshot', () => {
  // Mutations: leave the tile, the domain or the anchor out of hash()'s queue block: its own row is red. Delete the block: all six are. The
  // unit's id and the list's length are held by `LONE_ORDER_WORLD_PIN` alone: leaving either out changes no answer here.
  const same = (): FieldBudgetWorld => {
    const w = fieldBudgetWorld();
    run(w, FIELD_BUDGET_ORDER_TICK + 1);
    return w;
  };
  it.each<[string, (it: Record<string, unknown>, q: number[]) => void]>([
    ['the slot tile', (it, q) => { (it.fpTile as Int32Array)[q[5]] += 1; }],
    ['the domain', (it, q) => { (it.fpDomain as Uint8Array)[q[5]] ^= 1; }],
    ['the anchor: another field', (it, q) => { (it.fpAnchor as Int32Array)[q[5]] += 1; }],
    ['the anchor: none, as an order of one unit has', (it, q) => { (it.fpAnchor as Int32Array)[q[5]] = -1; }],
    ['the order of the list: its first two change places', (it, q) => {
      const next = it.fpNext as Int32Array;
      (it.fpFirst as Int32Array)[0] = q[1];
      next[q[0]] = next[q[1]];
      next[q[1]] = q[0];
    }],
    ['the length of the list: its last entry missing', (it) => { (it.fpCount as Int32Array)[0] -= 1; }],
  ])('a waiting unit is folded into hash(): %s', (_what, edit) => {
    const a = same();
    const b = same();
    expect(b.sim.hash()).toBe(a.sim.hash());
    edit(internals(b.sim), queue(b.sim));
    expect(b.sim.hash()).not.toBe(a.sim.hash());
  });

  // The fork witness cut mid-queue: the snapshot carries the queue, so a world restored there drains it as the uninterrupted run does.
  // Mutation: drop the `fpNext` row from snapshot-schema.ts. The restored world drains a queue of zeros and the hashes part at once.
  const fork = (T: number): ForkVerdict<FieldBudgetWorld> =>
    forkWitness<FieldBudgetWorld>({ build: () => fieldBudgetWorld(), drive: (world, t) => world.drive(t), T, horizon: 200, hashEvery: 1 });
  for (const [label, T, queued] of [
    ['after the order tick, 135 queued in both lists, before the newer order', FIELD_BUDGET_ORDER_TICK + 1, 135],
    ['after the newer order and the halt, 95 queued, 10 of them stale', FIELD_BUDGET_REORDER_TICK + 1, 95],
    ['after the second big orders, 135 queued in both lists', FIELD_BUDGET_BACK_TICK + 1, 135],
  ] as const) {
    it(`a snapshot cut ${label} (T = ${T}) restores to the uninterrupted run`, () => {
      const w = fieldBudgetWorld();
      run(w, T);
      expect(w.sim.deferredSlotFields, 'the cut is mid-queue').toBe(queued);
      const v = fork(T);
      expect(v.configDifference).toBeNull();
      expect(v.roundTripEqualAtT).toBe(true);
      expect(v.hashDivergedAt).toBeNull();
      expect(v.encodingEqualAtEnd, v.firstDifference ?? '').toBe(true);
    }, 60_000);
  }

  /** The world after the order tick, with one edit to its queue, encoded and restored into a fresh world: the reason it is refused. */
  const refusedFor = (edit: (it: Record<string, unknown>, head: number) => void): string => {
    const w = fieldBudgetWorld();
    run(w, FIELD_BUDGET_ORDER_TICK + 1);
    const it = internals(w.sim);
    edit(it, queue(w.sim)[0]);
    const bytes = encodeSim(w.sim);
    try {
      restoreSim(fieldBudgetWorld().sim, bytes);
    } catch (e) {
      if (e instanceof SnapshotRefused) return e.reason;
      throw e;
    }
    return 'accepted';
  };

  it('the unedited queue restores (the harness for the refusals below is sound)', () => {
    expect(refusedFor(() => undefined)).toBe('accepted');
  });
  // Each refusal below goes 'accepted' when its own check is deleted from `slotQueueFault` (watched, one at a time).
  for (const [label, edit, reason] of [
    ['a count past the capacity', (it: Record<string, unknown>) => { (it.fpCount as Int32Array)[0] = (it.fpNext as Int32Array).length + 1; }, /count .* is outside/],
    ['an empty list whose ends are set', (it: Record<string, unknown>) => { (it.fpCount as Int32Array)[1] = 0; (it.fpFirst as Int32Array)[1] = 5; }, /empty but its ends/],
    ['a unit queued twice', (it: Record<string, unknown>, head: number) => { const nx = it.fpNext as Int32Array; nx[nx[head]] = head; }, /queued twice/],
    ['an id outside the capacity', (it: Record<string, unknown>) => { (it.fpFirst as Int32Array)[0] = 999; }, /outside the capacity/],
    ['an id never spawned', (it: Record<string, unknown>) => { (it.fpFirst as Int32Array)[0] = FIELD_BUDGET_CAPACITY - 1; }, /never spawned/],
    ['a unit in another side\'s list', (it: Record<string, unknown>, head: number) => { const c = it.fpCount as Int32Array; (it.fpFirst as Int32Array)[1] = head; (it.fpLast as Int32Array)[1] = (it.fpLast as Int32Array)[0]; c[1] = c[0]; c[0] = 0; (it.fpFirst as Int32Array)[0] = -1; (it.fpLast as Int32Array)[0] = -1; }, /is of side key 0/],
    ['a queued tile off the map', (it: Record<string, unknown>, head: number) => { (it.fpTile as Int32Array)[head] = FIELD_BUDGET_W * FIELD_BUDGET_H; }, /off the map/],
    ['a queued domain that is not one', (it: Record<string, unknown>, head: number) => { (it.fpDomain as Uint8Array)[head] = 7; }, /not a domain/],
    ['an anchor outside the pool', (it: Record<string, unknown>, head: number) => { (it.fpAnchor as Int32Array)[head] = 10_000; }, /outside the pool/],
    ['a last that is not the list\'s end', (it: Record<string, unknown>, head: number) => { (it.fpLast as Int32Array)[0] = head; }, /not at its last/],
    ['a list that runs on past its count', (it: Record<string, unknown>) => {
      // One fewer counted, with `fpLast` moved to the new last entry: the ends agree, but that entry's `fpNext` still runs on.
      const c = it.fpCount as Int32Array;
      const nx = it.fpNext as Int32Array;
      c[0] -= 1;
      let id = (it.fpFirst as Int32Array)[0];
      for (let k = 1; k < c[0]; k++) id = nx[id];
      (it.fpLast as Int32Array)[0] = id;
    }, /runs on past/],
    ['an entry on a unit that is not queued', (it: Record<string, unknown>) => { (it.fpTile as Int32Array)[FIELD_BUDGET_CAPACITY - 1] = 3; }, /set but not queued/],
  ] as const) {
    it(`a snapshot with ${label} is refused`, () => {
      expect(refusedFor(edit)).toMatch(reason);
    });
  }
});
