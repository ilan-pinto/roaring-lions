// GH-66 S1: the Jersey barrier's structure type is STAGED (docs/design/barriers-staged/jersey_barrier.json), not in
// data/structures.json, because a structure type needs its building GLB, its wreck and its `.blend` source in the same commit
// (tools/src/mesh_roster.test.ts, per_tile_instanceable.test.ts and PER_TILE_FACING all demand them) and Blender is not on every
// machine. It moves into the catalogue, with `PER_TILE_FACING`, `BUILDING_MESHES` and the English name, in the commit that
// brings its art: the pattern of docs/campaign/special_units/. This test keeps the staged file from rotting: it must still parse
// as a wheeled barrier and its symbol must still be free.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TICKS_PER_SECOND } from '@lions/sim';
import { structureTypeFromJson, type StructureTypeJson } from '../../packages/sim/src/structures';
import { STRUCTURE_SYMBOLS, TERRAIN_LEGEND } from '../../packages/data/src/map';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const staged = JSON.parse(readFileSync(join(ROOT, 'docs/design/barriers-staged/jersey_barrier.json'), 'utf8')) as StructureTypeJson & { symbol: string };

describe('the staged Jersey barrier (GH-66 S1)', () => {
  it('parses as a wheeled, low, per-tile barrier that shrugs small arms off', () => {
    const t = structureTypeFromJson(staged, TICKS_PER_SECOND);
    expect(t.barrierWheeled).toBe(true);
    expect(t.perTile).toBe(true);
    expect(t.lowProfile).toBe(true);
    expect(t.resist).not.toBeNull();
    expect(t.resist?.[5]).toBe(0); // small_arms, in WEAPON_CLASS order
  });

  it('keeps `j`, which no structure and no terrain symbol has taken, and no shipped catalogue entry shares its id', () => {
    expect(staged.symbol).toBe('j');
    expect(STRUCTURE_SYMBOLS.j).toBeUndefined();
    expect(TERRAIN_LEGEND.j).toBeUndefined();
    expect(Object.values(STRUCTURE_SYMBOLS)).not.toContain('jersey_barrier');
  });
});
