import { describe, expect, it } from 'vitest';
import { WARM_CEILING_BYTES, warmWithin } from './warm-budget';

const MIB = 1048576;
const c = (key: string, mib: number) => ({ key, bytes: mib * MIB });

describe('GH-3167: how many vehicle types the first frame may draw', () => {
  it('holds a mission to 959 MiB of what the renderer counts: 1015 less the 56 it cannot', () => {
    expect(WARM_CEILING_BYTES).toBe(1005584384);
  });
  it('a mission with room draws them all, up to the last byte', () => {
    expect(warmWithin(800 * MIB, [c('a', 55), c('b', 55), c('c', 49)])).toEqual(['a', 'b', 'c']);
  });
  it('one that would pass the limit stops at the type that would, and lets no later, smaller one past it', () => {
    expect(warmWithin(800 * MIB, [c('a', 55), c('b', 105), c('c', 1)])).toEqual(['a']);
  });
  it('one already over draws none, not even a type that adds nothing', () => {
    expect(warmWithin(960 * MIB, [c('a', 0), c('b', 20)])).toEqual([]);
  });
});
