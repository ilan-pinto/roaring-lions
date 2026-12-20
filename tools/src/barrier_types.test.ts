// GH-66 S2 (GH-73 B0): the four barrier types that came with their art -- concertina wire, the earth berm, the rubble
// barricade and the Jersey barrier (staged under docs/design/barriers-staged/ until this slice) -- parse as the lead ruled
// them on GH-66 (28 Nov): wire is a cheap WALL until the per-tile foot cost lands (Q1); the other three stop wheels and
// tracks only and are low (they pass sight, Q3); every one shrugs small arms off. The numbers are barriers.md section 2.5.
import { describe, expect, it } from 'vitest';
import { TICKS_PER_SECOND } from '@lions/sim';
import { structureTypeFromJson, type StructureTypeJson } from '../../packages/sim/src/structures';
import { STRUCTURE_SYMBOLS, PER_TILE_SYMBOLS } from '../../packages/data/src/map';
import structureCatalogue from '../../data/structures.json';

const types = structureCatalogue.types as unknown as Record<string, StructureTypeJson & { symbol: string }>;
const parsed = (id: string) => structureTypeFromJson(types[id], TICKS_PER_SECOND);

describe('the GH-66 S2 barrier types', () => {
  it.each([
    ['concertina_wire', 'x', false, 40],
    ['earth_berm', 'B', true, 800],
    ['rubble_barricade', 'u', true, 250],
    ['jersey_barrier', 'j', true, 300],
  ] as const)('%s is symbol %s, wheeled-only %s, %i hp a tile, per tile, low, and immune to small arms', (id, symbol, wheeled, hp) => {
    const t = parsed(id);
    expect(STRUCTURE_SYMBOLS[symbol]).toBe(id);
    expect(PER_TILE_SYMBOLS.has(symbol)).toBe(true);
    expect(t.barrierWheeled).toBe(wheeled);
    expect(t.perTile).toBe(true);
    expect(t.lowProfile).toBe(true);
    expect(types[id].hp_per_tile).toBe(hp);
    expect(t.resist).not.toBeNull();
    expect(t.resist?.[5]).toBe(0); // small_arms, in WEAPON_CLASS order
  });

  it('gives wire no standing cover (it hides nobody) and the other three the cover of a low wall', () => {
    expect(types.concertina_wire.standing_cover).toBe(0);
    for (const id of ['earth_berm', 'rubble_barricade', 'jersey_barrier']) expect(types[id].standing_cover).toBe(2);
  });
});
