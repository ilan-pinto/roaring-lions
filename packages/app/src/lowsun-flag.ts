/**
 * `&lowsun=<K>` -- GH-2013 MOCK (throwaway branch `claude/gh2013-mock`, never merged): the low-sun shade on the ground's tops.
 *
 * `<K>` is the multiplier's strength in `m = 1 - K * w(el) * smoothstep(0.05, 0.35, away)` (`three/terrain/relief-read.ts`), `w` = 1 - smoothstep(25, 50, sun
 * elevation degrees): dawn and dusk read 1, day 0. Sandbox only like `&tod=`: a mission never reads it, so no mission, score or outcome can depend on it.
 * Presentation only. ABSENT, `0` and anything that is not a number in 0..1 hand back the options object itself (today's frame, to the bit; the last two warn).
 * Both backends act on it, from one shared helper.
 */
import type { RendererOptions } from '@lions/render';

export interface LowSunChoice {
  readonly options: RendererOptions;
  readonly warning?: string;
}

export function withLowSun(options: RendererOptions, params: URLSearchParams, inSandbox: boolean): LowSunChoice {
  const raw = params.get('lowsun');
  if (raw === null) return { options };
  if (!inSandbox) return { options, warning: '&lowsun is sandbox-only; a mission draws today’s ground' };
  const k = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(k) || k < 0 || k > 1) return { options, warning: `unknown &lowsun value "${raw}" — expected a number 0..1; ignored` };
  if (k === 0) return { options };
  return { options: { ...options, lowSun: k } };
}
