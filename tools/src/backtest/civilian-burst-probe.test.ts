// The civilian same-burst probe's reader and its four worlds (GH-2975). The worlds are the witness: on the shipped unit JSON, over 17 seeds,
// no civilian a round put down in place is destroyed by that round. Each world must also put somebody down, or "0 killed" is vacuous.
import { describe, expect, it } from 'vitest';
import type { SimEvent } from '@lions/sim';
import { device, kamikaze, readBurst, salvo, shell, strike } from './civilian-burst-probe';

const down = (entity: number, tick: number): SimEvent => ({ kind: 'woundedDown', tick, entity, parent: -1, by: -1 });
const dead = (entity: number, tick: number): SimEvent => ({ kind: 'destroyed', tick, entity, by: -1, cause: 'splash' });

describe('readBurst', () => {
  const ids = new Set([1, 2]);
  it('counts a civilian destroyed on the tick he went down, not one destroyed later, not one that is not a civilian of the world', () => {
    expect(readBurst([down(1, 10), dead(1, 10), down(2, 10), dead(2, 11), down(9, 10), dead(9, 10)], ids)).toEqual({ down: 2, sameRound: 1 });
  });
  it('reads a world nobody went down in as zero down and zero killed', () => {
    expect(readBurst([], ids)).toEqual({ down: 0, sameRound: 0 });
  });
});

describe('no civilian a round put down is destroyed by that same round, on 17 seeds', () => {
  const seeds = Array.from({ length: 17 }, (_, k) => k + 1);
  // Mutation (any of the splash paths loses its `evFrom`): sameRound goes above 0 on most seeds, as the probe's dev column shows.
  for (const [name, world, min] of [['salvo', salvo, 20], ['kamikaze', kamikaze, 5], ['shell', shell, 10], ['device', device, 10], ['strike', strike, 10]] as const) {
    it(name, () => {
      let downTotal = 0;
      for (const s of seeds) {
        const b = world(s);
        downTotal += b.down;
        expect(b.sameRound, `${name} seed ${s}`).toBe(0);
      }
      expect(downTotal).toBeGreaterThanOrEqual(min);
    });
  }
});
