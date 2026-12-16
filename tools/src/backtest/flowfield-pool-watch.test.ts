// GH-2432: the flow-field pool watch, on a constructed world. One jeep on open ground is ordered to a new tile every tick, so every
// field but its current one is unreferenced; past the cap each new goal evicts the oldest. Every expected value is typed out.
import { afterEach, describe, expect, it } from 'vitest';
import { Sim, fx } from '@lions/sim';
import { units } from '@lions/data';
import { watchPool, type PoolWatch } from './flowfield-pool-watch';

let undo: (() => void) | undefined;
afterEach(() => { undo?.(); undo = undefined; });

/** A 40x40 open map, one jeep at (1.5, 1.5), and a watch on Sim.prototype for the test's length. */
function world(): { sim: Sim; jeep: number; watch: (s: Sim) => PoolWatch } {
  const w = watchPool(Sim.prototype);
  undo = w.restore;
  const sim = new Sim({ seed: 7, width: 40, height: 40, capacity: 4 });
  const jeep = sim.spawn(sim.addUnitType(units.jeep_shoded), 0, fx.from(1.5), fx.from(1.5), 0);
  return { sim, jeep, watch: w.of };
}

/** Goal n: a distinct open tile for every n below 1,000. */
const goal = (n: number): [number, number] => [5 + (n % 30), 5 + Math.floor(n / 30)];

describe('watchPool (GH-2432)', () => {
  it('140 goals one a tick: the pool fills at 128 and the last 12 evict, one a tick; a re-ordered evicted goal is a rebuild 12 ticks on', () => {
    const { sim, jeep, watch } = world();
    const order = (n: number): void => {
      const [x, y] = goal(n);
      sim.queueCommand({ kind: 'move', ids: [jeep], x: fx.from(x + 0.5), y: fx.from(y + 0.5) });
      sim.tick();
    };
    // A queued command applies at the start of the next tick, while `tickCount` still reads the ticks before it: goal n is issued at
    // tickCount n.
    for (let n = 0; n < 140; n++) order(n); // issued at tickCount 0..139
    expect(sim.flowFieldCount).toBe(128);
    const w = watch(sim);
    expect(w.evictions).toBe(12);
    expect(w.unkeyedReuses).toBe(0);
    expect(w.rebuilds).toEqual([]);
    expect(w.evictionTicks).toEqual([128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139]);
    order(0); // issued at 140: goal 0 was evicted at 128 (and goal 1, the oldest left, makes room)
    expect(watch(sim)).toMatchObject({ evictions: 13, rebuilds: [12] });
    order(139); // issued at 141: goal 139 is still in the pool, a hit
    expect(watch(sim)).toMatchObject({ evictions: 13, rebuilds: [12] });
    order(0); // issued at 142: goal 0, rebuilt at 140, is in the pool again, a hit and no second rebuild
    expect(watch(sim)).toMatchObject({ evictions: 13, rebuilds: [12] });
  });

  it('a slot the terrain unkeyed is reused, not evicted: no goal is lost, and asking for an unkeyed goal again is no rebuild', () => {
    const { sim, jeep, watch } = world();
    const order = (n: number): void => {
      const [x, y] = goal(n);
      sim.queueCommand({ kind: 'move', ids: [jeep], x: fx.from(x + 0.5), y: fx.from(y + 0.5) });
      sim.tick();
    };
    for (let n = 0; n < 128; n++) order(n); // the pool full, nothing evicted
    sim.setBlocked(39, 39, true); // recomputeFields: every field the jeep does not follow loses its goal
    order(128);
    order(0);
    expect(sim.flowFieldCount).toBe(128);
    expect(watch(sim)).toEqual({ evictions: 0, unkeyedReuses: 2, rebuilds: [], evictionTicks: [] });
  });

  it('an eviction is keyed by domain: an AIR field evicted at a tile, then the same tile asked for on foot, is no rebuild', () => {
    const { sim, jeep, watch } = world();
    const drone = sim.spawn(sim.addUnitType(units.recon_drone), 0, fx.from(1.5), fx.from(3.5), 0);
    const to = (id: number, x: number, y: number): void => {
      sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(x + 0.5), y: fx.from(y + 0.5) });
      sim.tick();
    };
    to(drone, 2, 30); // issued at 0: air (2, 30)
    to(drone, 38, 38); // issued at 1: air (38, 38); the drone leaves (2, 30) unreferenced, the oldest field
    for (let n = 0; n < 126; n++) to(jeep, ...goal(n)); // issued at 2..127: the pool full at 128
    expect(sim.flowFieldCount).toBe(128);
    to(jeep, ...goal(126)); // issued at 128: evicts air (2, 30)
    to(jeep, 2, 30); // issued at 129: foot (2, 30), never in the pool on foot; evicts foot goal 0
    expect(watch(sim)).toEqual({ evictions: 2, unkeyedReuses: 0, rebuilds: [], evictionTicks: [128, 129] });
  });

  it('below the cap nothing evicts, and a sim the watch never saw reads zero', () => {
    const { sim, jeep, watch } = world();
    for (let n = 0; n < 50; n++) {
      const [x, y] = goal(n);
      sim.queueCommand({ kind: 'move', ids: [jeep], x: fx.from(x + 0.5), y: fx.from(y + 0.5) });
      sim.tick();
    }
    expect(sim.flowFieldCount).toBe(50);
    expect(watch(sim)).toEqual({ evictions: 0, unkeyedReuses: 0, rebuilds: [], evictionTicks: [] });
  });

  it('restore puts the two methods back as they were', () => {
    const proto = Sim.prototype as unknown as Record<string, unknown>;
    const before = [proto.evictableField, proto.fieldFor];
    const w = watchPool(Sim.prototype);
    expect(proto.evictableField).not.toBe(before[0]);
    w.restore();
    expect([proto.evictableField, proto.fieldFor]).toEqual(before);
    expect(proto.evictableField).toBe(before[0]);
    expect(proto.fieldFor).toBe(before[1]);
  });
});
