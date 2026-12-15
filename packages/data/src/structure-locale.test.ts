// applyStructureLocale: the structure-name locale overlay (GH-1406). See index.ts's header on this section.
import { describe, expect, it } from 'vitest';
import { applyStructureLocale, structures, type StructureLocaleOverlay } from './index';

const wall = { id: 'sandbag_wall', name: 'Sandbag Wall', hp_per_tile: 40 };

describe('applyStructureLocale', () => {
  it('replaces the name, and nothing else', () => {
    const overlay: StructureLocaleOverlay = { sandbag_wall: { name: 'Mur de sacs' } };
    expect(applyStructureLocale(wall, overlay)).toEqual({ ...wall, name: 'Mur de sacs' });
  });

  it('returns the structure BY REFERENCE for a null overlay, an absent type and an entry that says nothing', () => {
    expect(applyStructureLocale(wall, null)).toBe(wall);
    expect(applyStructureLocale(wall, { other: { name: 'X' } })).toBe(wall);
    expect(applyStructureLocale(wall, { sandbag_wall: {} })).toBe(wall);
  });

  it('ignores an empty name: it would blank the screen, and the validator refuses it anyway', () => {
    expect(applyStructureLocale(wall, { sandbag_wall: { name: '' } })).toBe(wall);
  });

  it('reads nothing from src: the hash rides beside the text', () => {
    expect(applyStructureLocale(wall, { sandbag_wall: { name: 'Mur', src: { name: 'ab12cd34' } } })).toEqual({ ...wall, name: 'Mur' });
    expect(applyStructureLocale(wall, { sandbag_wall: { src: { name: 'ab12cd34' } } })).toBe(wall);
  });

  it('never reaches the prototype: an id that is an Object.prototype member finds no entry', () => {
    const odd = { id: 'constructor', name: 'Odd' };
    expect(applyStructureLocale(odd, {})).toBe(odd);
    expect(applyStructureLocale({ id: 'toString', name: 'Odd' }, {})).toEqual({ id: 'toString', name: 'Odd' });
  });

  it('does not touch the source structure or the shared `structures` table', () => {
    const before = JSON.stringify(structures);
    applyStructureLocale(wall, { sandbag_wall: { name: 'Changed' } });
    const real = Object.values(structures)[0] as { id: string; name?: string };
    const copy = applyStructureLocale(real, { [real.id]: { name: 'Changed' } });
    expect(copy).not.toBe(real);
    expect(copy.name).toBe('Changed');
    expect(wall.name).toBe('Sandbag Wall');
    expect(JSON.stringify(structures)).toBe(before);
  });
});
