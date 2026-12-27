// GH-18 B2 (GH-2814, requirement 1): surrender is on where the campaign is played or copied, and never in a perf tool or a
// census. The mission harness's shared context carries the campaign's `surrender: true`; the two measuring tools that build
// on it take it back out with `withoutSurrender`. Read as text, as `road_mask_sites.test.ts` reads its sites.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { missionStage, withoutSurrender } from './mission-harness';

const ROOT = join(__dirname, '..', '..');

describe('surrender stays out of the measuring tools (GH-18 B2)', () => {
  it('the harness context carries it, and withoutSurrender takes it out and nothing else', () => {
    const ctx = missionStage('tel_marum_1_recon').context({});
    expect(ctx.surrender).toBe(true);
    const off = withoutSurrender(ctx);
    expect('surrender' in off).toBe(false);
    expect(Object.keys(off).sort()).toEqual(Object.keys(ctx).filter((k) => k !== 'surrender').sort());
  });

  it.each(['tools/src/perf/income-cost.ts', 'tools/src/backtest/spacing-census.ts'])('%s builds its runtime without it', (site) => {
    const text = readFileSync(join(ROOT, site), 'utf8');
    expect(text).toMatch(/withoutSurrender\((stage\.)?context\(\{\}\)\)/);
    expect(text).not.toMatch(/surrender:\s*true/);
  });
});
