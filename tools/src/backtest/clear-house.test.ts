import { describe, expect, it } from 'vitest';
import { clearHouse } from './clear-house';

// GH-3058: the arm's own self-check. Each assertion is one the probe's table rests on.
describe('clearHouse (the rout-exit arm)', () => {
  const INF = [{ id: 'inf_squad' as const, n: 1 }];
  it('forced to the cap, a held house empties at the 10 s rout line with the switch on and never with it off', () => {
    const off = clearHouse(INF, 'sarim_rifles', 2, 'west', 0, 3000, 40, 8, true);
    const near = clearHouse(INF, 'sarim_rifles', 2, 'west', 1, 3000, 40, 8, true);
    const far = clearHouse(INF, 'sarim_rifles', 2, 'west', 2, 3000, 40, 8, true);
    expect(off.out).toBeNull();
    expect(off.broke).toBe(2); // they broke ...
    expect(near.out).toBe(200); // ... and with the switch on they are out the tick they break (ROUT_AFTER_TICKS 200 = 10 s)
    expect(far.out).toBe(200);
  });
  it('left alone, one inf_squad never pins a man in a house: nothing breaks, nothing leaves', () => {
    const r = clearHouse(INF, 'sarim_rifles', 2, 'west', 1, 3000, 40);
    expect(r.broke).toBe(0);
    expect(r.out).toBeNull();
  });
  it('a tank levels the house whatever the switch says: the same tick off and on', () => {
    const t = [{ id: 'mbt_lavi' as const, n: 1 }];
    const a = clearHouse(t, 'sarim_rifles', 2, 'west', 0, 3000);
    const b = clearHouse(t, 'sarim_rifles', 2, 'west', 1, 3000);
    expect(a.wiped).not.toBeNull();
    expect(b.wiped).toBe(a.wiped);
  });
  it('the exit side matters: with the shooter to the west, a tank kills men who leave by the north-west tile and none who leave by the far side', () => {
    const tank = [{ id: 'mbt_lavi' as const, n: 1 }];
    const wiped = (mode: 1 | 2): number =>
      Array.from({ length: 6 }, (_, i) => clearHouse(tank, 'sarim_rifles', 2, 'west', mode, 3000 + i, 40, 8, true)).filter((r) => r.wiped !== null).length;
    expect(wiped(1)).toBeGreaterThan(0);
    expect(wiped(2)).toBe(0);
  });
});
