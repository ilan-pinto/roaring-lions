// GH-3304: tools/validate_structure_size.mjs. A mission structure with no `size` is 2x2 in the game, and the two checks that
// ask which tiles a placed building covers must read it the same way.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_STRUCTURE_SIZE, placedSymbolAt, standableTiles } from '../validate_structure_size.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf8');
const catalogue = { types: { house: { symbol: 'h' }, wall: { symbol: 'w' } } };
const map = { rows: ['......', '......', '......', '......', '......', '......'] };

describe('the size of a placement that states none', () => {
  it('is the sim\'s: MissionRuntime.raiseMissionStructures and the mission schema both say 2x2', () => {
    expect(read('packages', 'sim', 'src', 'mission.ts')).toContain(`const [w, h] = spec.size ?? [${DEFAULT_STRUCTURE_SIZE.join(', ')}];`);
    const size = JSON.parse(read('data', 'schemas', 'mission.schema.json')).properties.structures.items.properties.size;
    expect(size.description).toContain(`default [${DEFAULT_STRUCTURE_SIZE.join(',')}]`);
  });

  it('a garrison order onto the far side of a size-less building finds it (a made-up mission)', () => {
    const mission = { structures: [{ type: 'house', at: [2, 2] }] };
    for (const tile of [[2, 2], [3, 2], [2, 3], [3, 3]]) expect(placedSymbolAt(tile, mission, catalogue), `(${tile})`).toBe('h');
    for (const tile of [[1, 2], [4, 2], [2, 4]]) expect(placedSymbolAt(tile, mission, catalogue), `(${tile})`).toBeUndefined();
  });

  it('a zone a size-less building covers has no tile to stand on (a made-up mission)', () => {
    const mission = { structures: [{ type: 'wall', at: [2, 2] }] };
    expect(standableTiles([2, 2, 2, 2], mission, map, new Set())).toBe(0);
    expect(standableTiles([3, 3, 2, 2], mission, map, new Set())).toBe(3);
  });

  it('a stated size is read as stated', () => {
    const mission = { structures: [{ type: 'house', at: [1, 1], size: [3, 1] }] };
    expect(placedSymbolAt([3, 1], mission, catalogue)).toBe('h');
    expect(placedSymbolAt([1, 2], mission, catalogue)).toBeUndefined();
    expect(standableTiles([1, 1, 3, 2], mission, map, new Set())).toBe(3);
  });

  it('rows that are a ridge, a drawn building or off the map are never standable', () => {
    expect(standableTiles([0, 0, 4, 1], {}, { rows: ['^#.'] }, new Set(['#']))).toBe(1);
  });

  it('validate_data.mjs asks this module both questions and holds no default of its own', () => {
    const src = read('tools', 'validate_data.mjs');
    expect(src).toContain('placedSymbolAt(b, mi, structureCatalogue)');
    expect(src).toContain('standableTiles(rect, mi, map, structureSymbols)');
    expect(src).not.toMatch(/size \?\? \[/);
  });
});
