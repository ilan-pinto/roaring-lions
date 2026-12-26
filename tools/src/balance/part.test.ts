import { describe, expect, it } from 'vitest';
import { partOf } from './part';

describe('partOf: the balance gate split into parts', () => {
  const list = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  it('the parts together hold every entry exactly once, for every part count', () => {
    for (let n = 1; n <= list.length; n++) {
      const all = Array.from({ length: n }, (_, k) => partOf(list, `${k + 1}/${n}`));
      expect(all.every((p) => p.length > 0), `${n} parts`).toBe(true);
      expect(all.flat().sort(), `${n} parts`).toEqual(list);
    }
  });
  it('no spec is the whole list', () => {
    expect(partOf(list, undefined)).toEqual(list);
  });
  it('a spec that would run nothing, or is not one, throws', () => {
    for (const bad of ['0/4', '5/4', '1/8', '1', '', 'a/b']) expect(() => partOf(list, bad), bad).toThrow(/--part/);
  });
});
