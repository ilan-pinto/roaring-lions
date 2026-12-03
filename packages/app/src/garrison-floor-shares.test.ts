import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { structures } from '@lions/data';
import { garrisonFloorSharesOf } from './garrison-floor-shares';

describe('garrisonFloorSharesOf (GH-1704)', () => {
  it('the shipped data hands the renderer the hall\'s 0.25 and nothing else', () => {
    expect(garrisonFloorSharesOf(structures)).toEqual({ hall: 0.25 });
  });
  it('keeps a share in (0, 1) and drops everything else', () => {
    expect(garrisonFloorSharesOf({ a: { garrison_floor_share: 0.5 }, b: {}, c: undefined, d: { garrison_floor_share: 0 }, e: { garrison_floor_share: 1 }, f: { garrison_floor_share: NaN }, g: { garrison_floor_share: -0.2 } })).toEqual({ a: 0.5 });
  });
  it('main.ts hands it to the renderer: the options carry garrisonFloorShares built from the structure data', () => {
    const src = readFileSync(fileURLToPath(new URL('./main.ts', import.meta.url)), 'utf8');
    expect(src).toMatch(/garrisonFloorShares:\s*garrisonFloorSharesOf\(structures\)/);
  });
});
