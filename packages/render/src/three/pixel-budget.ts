/**
 * GH-2069 (Performance C5): each quality preset's PIXEL BUDGET, a device-pixel-ratio cap and a resolution scale, and the one
 * function that turns a preset into the drawing buffer's pixel ratio.
 *
 *   pixel ratio = min(devicePixelRatio, the preset's cap) x the preset's resolution scale
 *
 * The cap only bites on a high-density screen (a Retina panel is DPR 2), so a 1x display draws exactly what it drew before.
 * The resolution scale bites everywhere: below 1 the buffer is smaller than the CSS canvas and the browser upscales it.
 *
 * Why the budget is not a field of `QUALITY_PRESETS`: `quality.ts` is on the entry's STATIC closure, and the entry is at its
 * byte ceiling (`webgpu-bundle-census.ts`; `preset-live.ts` keeps its caps out of that table for the same reason). This file
 * is reached only through `ThreeRenderer.ts`, behind a dynamic import, so the budget costs the entry nothing.
 *
 * `high` is pinned to the ratio every preset drew at before this file (cap `PIXEL_RATIO_CAP`, scale 1): the lead's ruling of
 * 12 Nov 2026 (`quality.ts`'s header) keeps the look of `high` uncut at DPR 2, and the golden baselines are captured at `high`.
 * A quality that is not a shipped preset (a test fake, a hand-built one) also reads `high`'s budget, so it draws as before.
 *
 * An explicit `RendererOptions.maxPixelRatio` (the menu's backdrop asks for 1, GH-469) is a caller that sized its own
 * budget: it REPLACES the preset's, cap and scale both, so the menu's plate does not move with a preset's numbers.
 *
 * Three-free (types and `QUALITY_PRESETS` only). Presentation only: nothing here reaches the sim (invariant 4).
 */
import type { RenderQuality } from '../quality';
import { presetTierOf, type PresetTier } from './preset-live';

/** Retina is worth paying for; a 3x phone panel is not, and this canvas is full-window. 2 caps the drawing buffer at 4x the
 *  pixels of a CSS-sized one, which is where the composer's three full-screen targets stop being affordable. The ceiling of
 *  every budget below, and the whole budget when a caller passes no preset. `post-chain.ts` keeps its own copy (editing that
 *  file needs its node twin edited in the same PR, GH-943) and `pixel-budget.test.ts` pins the two equal; this one is the
 *  copy a three-free tool can read. */
export const PIXEL_RATIO_CAP = 2;

export interface PixelBudget {
  /** The highest device pixel ratio the drawing buffer follows; above it the buffer stays at this ratio. */
  readonly maxPixelRatio: number;
  /** A factor on the capped ratio: 1 draws at it, below 1 draws fewer pixels and lets the browser upscale. */
  readonly resolutionScale: number;
}

/**
 * The budget per preset. `high` is pinned (see the header). The other two come from R3 (`docs/PERFORMANCE.md`): at 300
 * living units the synced frame grows 7-8 ms from DPR 1 to DPR 2 on `medium` and `low` while the submit time does not move,
 * and the post passes cost 1.0-2.5 ms in all at DPR 2, so the pixels the SCENE pass fills are most of the growth and only a cap
 * on the ratio buys them back. `low` ("it must run") draws at 1x: the lead's ruling (8 Dec 2026, GH-2069), a look change on
 * high-density screens only. `medium` keeps today's cap, `PIXEL_RATIO_CAP`: a cap of 1.5 was measured (R3) and the lead ruled
 * it out (23 Dec 2026), so `medium` draws as it did before this file. The resolution scale stays 1 on every preset: a scale
 * below 1 was not measured, and by extrapolation from the DPR growth it would buy roughly 1-2 ms for a visibly soft 1x screen.
 */
export const PIXEL_BUDGETS: { readonly [T in PresetTier]: PixelBudget } = {
  low: { maxPixelRatio: 1, resolutionScale: 1 },
  medium: { maxPixelRatio: PIXEL_RATIO_CAP, resolutionScale: 1 },
  high: { maxPixelRatio: PIXEL_RATIO_CAP, resolutionScale: 1 },
};

/** The budget `quality` draws with: its preset's, or `high`'s for anything that is not a shipped preset. */
export function pixelBudgetOf(quality: RenderQuality | undefined): PixelBudget {
  const tier = quality === undefined ? 'high' : presetTierOf(quality) ?? 'high';
  return PIXEL_BUDGETS[tier];
}

/**
 * The drawing buffer's pixel ratio for this device and preset. `maxPixelRatio`, when given, is the caller's own budget and
 * replaces the preset's (cap and scale both); it is still held under `PIXEL_RATIO_CAP`'s job by the caller, as before.
 */
export function pixelRatioFor(quality: RenderQuality | undefined, devicePixelRatio: number, maxPixelRatio?: number): number {
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1;
  if (maxPixelRatio !== undefined) return Math.min(dpr, maxPixelRatio);
  return pixelRatioOfBudget(pixelBudgetOf(quality), dpr);
}

/** One budget applied to one device: min(devicePixelRatio, cap) x scale. */
export function pixelRatioOfBudget(b: PixelBudget, devicePixelRatio: number): number {
  return Math.min(devicePixelRatio, b.maxPixelRatio) * b.resolutionScale;
}
