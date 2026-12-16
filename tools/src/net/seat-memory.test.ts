// GH-2370: what a seat remembers (`SeatMemory`), against a small real Sim and a stub fog the test controls: a generation counter and
// the set of tiles that are visible. Never the shipped fog: what is under test is the memory's reading of "in sight at the last
// refresh", not how the fog decides it.
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { Sim, fx } from '@lions/sim';
import type { FogTracker } from './fog-tracker';
import { LAST_SEEN_MAX, SeatMemory } from './seat-memory';

/** A fog the test drives: bump `generation` to stand for a refresh; `visible` holds the tiles in sight, as "x,y". */
interface StubFog { generation: number; visible: Set<string>; all: boolean }
function stubFog(): StubFog & FogTracker {
  const f: StubFog = { generation: 0, visible: new Set(), all: false };
  return Object.assign(f, {
    visibleTile: (x: number, y: number): boolean => f.all || f.visible.has(`${Math.floor(x)},${Math.floor(y)}`),
  }) as unknown as StubFog & FogTracker;
}

function world(capacity: number, size = 40) {
  const sim = new Sim({ seed: 7, width: size, height: size, capacity });
  const jeep = sim.addUnitType(units.jeep_shoded);
  const technical = sim.addUnitType(units.technical);
  const own = (x: number, y: number): number => sim.spawn(jeep, 0, fx.from(x), fx.from(y));
  const enemy = (x: number, y: number): number => sim.spawn(technical, 1, fx.from(x), fx.from(y));
  return { sim, own, enemy };
}

describe('SeatMemory: what a seat saw die, and what became of its own (GH-2370)', () => {
  it('a death in sight at the last refresh is a kill at the tick it was noticed; one never in sight, or removed alive, is not', () => {
    const { sim, own, enemy } = world(8);
    own(5.5, 5.5);
    const seen = enemy(30.5, 30.5);
    const unseen = enemy(30.5, 5.5);
    const taken = enemy(5.5, 30.5);
    const fog = stubFog();
    fog.visible = new Set(['30,30', '5,30']); // `seen` and `taken`, never `unseen`
    const mem = new SeatMemory(sim, 0, fog);
    const step = (): void => { sim.tick(); mem.onTick(); };
    fog.generation++;
    step(); // tick 1: the refresh puts `seen` and `taken` in sight
    expect(sim.tickCount).toBe(1);
    expect(mem.lastSeen(seen)).toEqual({ tile: [30, 30], tick: 1 });
    expect(mem.lastSeen(unseen)).toBeNull();
    sim.debugKill(seen);
    sim.debugKill(unseen);
    sim.removeFromPlay(taken);
    step(); // tick 2, no refresh: the memory notices the three gone
    expect(mem.killedInSight(seen)).toBe(2);
    expect(mem.killedInSight(unseen)).toBeNull(); // died where the seat could not see
    expect(mem.killedInSight(taken)).toBeNull(); // taken off the board alive: not a kill
    step();
    expect(mem.killedInSight(seen)).toBe(2); // noticed once, never re-dated
    // A refresh after the death, its tile still in view: the dead are never back in sight, so neither the kill nor the sighting moves.
    fog.generation++;
    step(); // tick 4
    step(); // tick 5
    expect(mem.killedInSight(seen)).toBe(2);
    expect(mem.lastSeen(seen)).toEqual({ tile: [30, 30], tick: 1 });
  });

  it('an own unit that dies reads died at its tick, one taken off alive reads removed, one dead before memory reads unknown at -1', () => {
    const { sim, own, enemy } = world(8);
    const before = own(3.5, 3.5);
    const dies = own(5.5, 5.5);
    const leaves = own(7.5, 5.5);
    const stays = own(9.5, 5.5);
    enemy(35.5, 35.5);
    sim.debugKill(before);
    const mem = new SeatMemory(sim, 0, stubFog());
    const step = (): void => { sim.tick(); mem.onTick(); };
    expect(mem.fateOf(before)).toEqual({ fate: 'unknown', tick: -1 });
    step();
    step();
    sim.debugKill(dies);
    step(); // tick 3
    sim.removeFromPlay(leaves);
    step(); // tick 4
    expect(mem.fateOf(dies)).toEqual({ fate: 'died', tick: 3 });
    expect(mem.fateOf(leaves)).toEqual({ fate: 'removed', tick: 4 });
    expect(mem.fateOf(stays)).toBeNull();
    expect(mem.lostUnits(10)).toEqual([
      { id: leaves, type: 'jeep_shoded', fate: 'removed', tick: 4 },
      { id: dies, type: 'jeep_shoded', fate: 'died', tick: 3 },
      { id: before, type: 'jeep_shoded', fate: 'unknown', tick: -1 },
    ]);
    expect(mem.lostUnits(2)).toEqual([ // at most `max`, the newest
      { id: leaves, type: 'jeep_shoded', fate: 'removed', tick: 4 },
      { id: dies, type: 'jeep_shoded', fate: 'died', tick: 3 },
    ]);
  });

  it('lastSeen is the integer tile and tick of the last refresh that saw the unit, and holds still between refreshes', () => {
    const { sim, own, enemy } = world(8);
    own(2.5, 2.5);
    const mover = enemy(12.75, 30.25);
    const fog = stubFog();
    fog.all = true;
    const mem = new SeatMemory(sim, 0, fog);
    const step = (): void => { sim.tick(); mem.onTick(); };
    fog.generation++;
    step(); // tick 1
    expect(mem.lastSeen(mover)).toEqual({ tile: [12, 30], tick: 1 });
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(30.5), y: fx.from(30.5) });
    for (let i = 0; i < 60; i++) step(); // ticks 2..61, no refresh
    expect(sim.state.posX[mover] >> 16).toBeGreaterThan(12); // it did move
    expect(mem.lastSeen(mover)).toEqual({ tile: [12, 30], tick: 1 }); // the memory did not follow
    fog.generation++;
    step(); // tick 62: a refresh
    // Not a literal tile on purpose: where 61 ticks of driving leave the technical is its tuning's business, not this test's. The
    // claim is that the refresh moved the sighting on, east along row 30 and short of the goal, to a whole tile.
    const at = mem.lastSeen(mover);
    expect(at?.tick).toBe(62);
    const [tx, ty] = at?.tile ?? [-1, -1];
    expect([Number.isInteger(tx), tx > 12, tx < 30, ty]).toEqual([true, true, true, 30]);
  });

  it(`past LAST_SEEN_MAX (${LAST_SEEN_MAX}) the oldest sighting is dropped, and a refreshed one is not`, () => {
    expect(LAST_SEEN_MAX).toBe(2048);
    const n = 2049; // one past the cap
    const { sim, own, enemy } = world(n + 1, 64);
    own(63.5, 63.5);
    const ids: number[] = [];
    for (let i = 0; i < n; i++) ids.push(enemy((i % 64) + 0.5, Math.floor(i / 64) + 0.5)); // one to a tile, never ticked
    const tile = (i: number): string => `${i % 64},${Math.floor(i / 64)}`;
    const fog = stubFog();
    const mem = new SeatMemory(sim, 0, fog);
    // Refresh 1 sees all but the last: 2048, at the cap, nothing dropped.
    fog.visible = new Set(ids.slice(0, n - 1).map((_, i) => tile(i)));
    fog.generation++;
    mem.onTick();
    expect(ids.flatMap((id, i) => (mem.lastSeen(id) === null ? [i] : []))).toEqual([2048]); // only the unseen last one
    // Refresh 2 sees ids[0] again and the last one for the first time: 2049, one over. The oldest sighting is ids[1] (ids[0] was
    // refreshed), so ids[1] goes and every other stays.
    fog.visible = new Set([tile(0), tile(n - 1)]);
    fog.generation++;
    mem.onTick();
    expect(mem.lastSeen(ids[1] ?? -1)).toBeNull();
    expect(mem.lastSeen(ids[0] ?? -1)).toEqual({ tile: [0, 0], tick: 0 });
    expect(mem.lastSeen(ids[2] ?? -1)).toEqual({ tile: [2, 0], tick: 0 });
    expect(mem.lastSeen(ids[n - 1] ?? -1)).toEqual({ tile: [0, 32], tick: 0 });
    expect(ids.filter((id) => mem.lastSeen(id) !== null)).toHaveLength(2048);
  });
});
