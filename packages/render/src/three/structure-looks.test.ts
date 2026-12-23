import { describe, expect, it } from 'vitest';
import table from '../../../../data/structure-looks.json';
import { barrierFall, collapsesWithoutDebris, structureBurns, structureHitLook, wreckStandsAtOnce } from './structure-looks';

describe('GH-3002: which structure types are cut rather than blown', () => {
  it('the wire is', () => {
    expect(collapsesWithoutDebris('concertina_wire')).toBe(true);
  });

  it('a wall, a broken barrier and an unknown type are not', () => {
    expect(['wall', 't_wall', 'no_such_type'].map(collapsesWithoutDebris)).toEqual([false, false, false]);
  });
});

describe('GH-3002: the barriers, and nothing else', () => {
  // A literal list: a building added to the table (or a barrier dropped from it) goes red here.
  it('lists exactly the eight barriers', () => {
    expect(Object.keys(table.types).sort()).toEqual([
      'concertina_wire', 'earth_berm', 'fence', 'hesco', 'jersey_barrier', 'sandbag_post', 'sandbag_wall', 't_wall',
    ]);
  });

  it('none of them burns; a wall and an unknown type do', () => {
    expect(Object.keys(table.types).map(structureBurns)).toEqual(Array(8).fill(false));
    expect(['wall', 'no_such_type'].map(structureBurns)).toEqual([true, true]);
  });

  it('the wire and the fence are cut and draw nothing when hit; the rest break', () => {
    expect(['concertina_wire', 'fence'].map((id) => [collapsesWithoutDebris(id), structureHitLook(id)])).toEqual([[true, 'none'], [true, 'none']]);
    const rest = ['t_wall', 'hesco', 'sandbag_wall', 'sandbag_post', 'jersey_barrier', 'earth_berm'];
    expect(rest.map((id) => barrierFall(id) !== undefined && structureHitLook(id) !== undefined)).toEqual(Array(6).fill(true));
  });

  it('every barrier wreck stands at once; a wall keeps the grow-in', () => {
    expect(Object.keys(table.types).map(wreckStandsAtOnce)).toEqual(Array(8).fill(true));
    expect(wreckStandsAtOnce('wall')).toBe(false);
  });
});
