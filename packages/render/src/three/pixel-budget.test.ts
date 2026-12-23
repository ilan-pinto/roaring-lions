// GH-2069 (Performance C5): the per-preset pixel budget. Literals, never the table under test, are the oracle.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS, type RenderQuality } from '../quality';
import { PIXEL_BUDGETS, PIXEL_RATIO_CAP, pixelBudgetOf, pixelRatioFor, pixelRatioOfBudget } from './pixel-budget';
import { PIXEL_RATIO_CAP as POST_CHAIN_CAP } from './post-chain';

describe('the pixel budget per preset (GH-2069)', () => {
  it('pins high to the pre-GH-2069 ratio: cap 2, scale 1 (the lead, 12 Nov 2026; the golden baselines are high)', () => {
    expect(PIXEL_RATIO_CAP).toBe(2);
    expect(POST_CHAIN_CAP).toBe(2);
    expect(POST_CHAIN_CAP).toBe(PIXEL_RATIO_CAP); // two copies (post-chain.ts is twin-ruled): they never drift apart
    expect(PIXEL_BUDGETS.high).toEqual({ maxPixelRatio: 2, resolutionScale: 1 });
    expect(pixelRatioFor(QUALITY_PRESETS.high, 1)).toBe(1);
    expect(pixelRatioFor(QUALITY_PRESETS.high, 1.5)).toBe(1.5);
    expect(pixelRatioFor(QUALITY_PRESETS.high, 2)).toBe(2);
    expect(pixelRatioFor(QUALITY_PRESETS.high, 3)).toBe(2);
  });

  it('a 1x screen draws exactly what it drew before, on every preset', () => {
    expect(pixelRatioFor(QUALITY_PRESETS.medium, 1)).toBe(1);
    expect(pixelRatioFor(QUALITY_PRESETS.low, 1)).toBe(1);
    expect(pixelRatioFor(QUALITY_PRESETS.medium, 1.25)).toBe(1.25);
  });

  it("keeps medium at today's cap, 2 (the lead's ruling, 23 Dec 2026: only low is capped): a Retina screen draws medium at 2x", () => {
    expect(PIXEL_BUDGETS.medium).toEqual({ maxPixelRatio: 2, resolutionScale: 1 });
    expect(pixelRatioFor(QUALITY_PRESETS.medium, 1.5)).toBe(1.5);
    expect(pixelRatioFor(QUALITY_PRESETS.medium, 2)).toBe(2);
    expect(pixelRatioFor(QUALITY_PRESETS.medium, 3)).toBe(2);
  });

  it("caps low's pixel ratio at 1 (the lead's ruling, 8 Dec 2026): a Retina or 3x screen draws low at 1x", () => {
    expect(PIXEL_BUDGETS.low.maxPixelRatio).toBe(1);
    expect(PIXEL_BUDGETS.low.resolutionScale).toBe(1);
    expect(pixelRatioFor(QUALITY_PRESETS.low, 2)).toBe(1);
    expect(pixelRatioFor(QUALITY_PRESETS.low, 3)).toBe(1);
  });

  it('keeps every budget inside (0, PIXEL_RATIO_CAP] with a scale in (0, 1]', () => {
    for (const b of Object.values(PIXEL_BUDGETS)) {
      expect(b.maxPixelRatio).toBeGreaterThan(0);
      expect(b.maxPixelRatio).toBeLessThanOrEqual(2);
      expect(b.resolutionScale).toBeGreaterThan(0);
      expect(b.resolutionScale).toBeLessThanOrEqual(1);
    }
  });

  it('reads high for no quality and for a quality that is not a shipped preset (a test fake draws as before)', () => {
    expect(pixelBudgetOf(undefined)).toEqual({ maxPixelRatio: 2, resolutionScale: 1 });
    const fake: RenderQuality = { grade: false, ao: false, smaa: false, shadowMapSize: 1024, bloom: 'off' };
    expect(pixelBudgetOf(fake)).toEqual({ maxPixelRatio: 2, resolutionScale: 1 });
    expect(pixelRatioFor(fake, 2)).toBe(2);
  });

  it('finds a sandbox copy of a preset (a spread with a live key over it) by its preset', () => {
    expect(pixelBudgetOf({ ...QUALITY_PRESETS.medium, softParticles: true })).toBe(PIXEL_BUDGETS.medium);
    expect(pixelBudgetOf({ ...QUALITY_PRESETS.low, physics: { ragdolls: 16 } })).toBe(PIXEL_BUDGETS.low);
  });

  it("lets an explicit maxPixelRatio replace the preset's budget, cap and scale both (the menu's backdrop passes 1)", () => {
    expect(pixelRatioFor(QUALITY_PRESETS.medium, 2, 1)).toBe(1);
    expect(pixelRatioFor(QUALITY_PRESETS.low, 2, 1)).toBe(1);
    expect(pixelRatioFor(QUALITY_PRESETS.low, 2, 2)).toBe(2);
    expect(pixelRatioFor(QUALITY_PRESETS.low, 1, 2)).toBe(1);
  });

  it('applies the resolution scale to the capped ratio (no shipped preset uses one below 1 yet)', () => {
    expect(pixelRatioOfBudget({ maxPixelRatio: 1.5, resolutionScale: 0.75 }, 2)).toBe(1.125);
    expect(pixelRatioOfBudget({ maxPixelRatio: 1.5, resolutionScale: 0.75 }, 1)).toBe(0.75);
    expect(pixelRatioOfBudget({ maxPixelRatio: 2, resolutionScale: 1 }, 3)).toBe(2);
  });

  it('treats a missing or zero devicePixelRatio as 1', () => {
    expect(pixelRatioFor(QUALITY_PRESETS.high, 0)).toBe(1);
  });

  it('is what the renderer reads: init resolves its ratio through pixelRatioFor, with the preset and the caller cap', () => {
    const src = readFileSync(new URL('./ThreeRenderer.ts', import.meta.url), 'utf8');
    expect(src).toContain('this.pixelRatio = pixelRatioFor(this.opts.quality, globalThis.devicePixelRatio || 1, this.opts.maxPixelRatio);');
    expect(src).not.toMatch(/Math\.min\(globalThis\.devicePixelRatio/);
  });
});
