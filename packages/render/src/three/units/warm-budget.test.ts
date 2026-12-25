import { describe, expect, it } from 'vitest';
import { WARM_CEILING_BYTES, warmWithin } from './warm-budget';

const MIB = 1048576;
const c = (key: string, mib: number) => ({ key, bytes: mib * MIB });

describe('GH-3167: how many vehicle types the first frame may draw', () => {
  it('holds a mission to 865 MiB of what the renderer counts: 1015 less the 80 it cannot see and the 70 play adds', () => {
    expect(WARM_CEILING_BYTES).toBe(907018240);
  });
  it('a mission with room draws them all, up to the last byte', () => {
    expect(warmWithin(706 * MIB, ['own'], [c('a', 55), c('b', 55), c('c', 49)])).toEqual(['own', 'a', 'b', 'c']);
  });
  it('one that would pass the limit stops at the type that would, and lets no later, smaller one past it', () => {
    expect(warmWithin(706 * MIB, ['own'], [c('a', 55), c('b', 105), c('c', 1)])).toEqual(['own', 'a']);
  });
  it('one already over draws none, not even its own or a type that adds nothing', () => {
    expect(warmWithin(866 * MIB, ['own'], [c('a', 0), c('b', 20)])).toEqual([]);
  });
});
