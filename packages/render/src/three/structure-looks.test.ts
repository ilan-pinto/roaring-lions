import { describe, expect, it } from 'vitest';
import { collapsesWithoutDebris, structureBurns } from './structure-looks';

describe('GH-3002: which structure types are cut rather than blown', () => {
  it('the wire is', () => {
    expect(collapsesWithoutDebris('concertina_wire')).toBe(true);
  });

  it('a wall, the fence (a later slice) and an unknown type are not', () => {
    expect(['wall', 'fence', 'no_such_type'].map(collapsesWithoutDebris)).toEqual([false, false, false]);
  });

  it('the wire does not burn; a wall and an unknown type do', () => {
    expect(['concertina_wire', 'wall', 'no_such_type'].map(structureBurns)).toEqual([false, true, true]);
  });
});
