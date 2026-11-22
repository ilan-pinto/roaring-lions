/**
 * `&ktx2[=uastc|etc1s]` -- SPIKE: draw a small sample of textured assets from KTX2/Basis files instead of their
 * JPEGs (the Lavi, `house` and its wreck, `inf_squad`, and the `desert_sand_tile` ground tile). The encoded files
 * live in the gitignored `assets/ktx2-spike/<mode>/` (`node tools/spike/ktx2-encode.mjs` builds them).
 *
 * Sandbox only, like `&tod=`: a mission never reads it, so no score or outcome can depend on it. Presentation only,
 * off by default. A bare `&ktx2` is `uastc`; an unknown value is reported and ignored.
 */
export type Ktx2Mode = 'uastc' | 'etc1s';
export const KTX2_MODES: readonly Ktx2Mode[] = ['uastc', 'etc1s'];

export interface Ktx2Choice {
  readonly value: Ktx2Mode | undefined;
  readonly warning?: string;
}

export function ktx2Of(params: URLSearchParams, inSandbox: boolean): Ktx2Choice {
  const raw = params.get('ktx2');
  if (raw === null) return { value: undefined };
  if (!inSandbox) return { value: undefined, warning: `&ktx2=${raw} is sandbox-only; a mission draws its JPEG textures` };
  if (raw === '') return { value: 'uastc' };
  const known = KTX2_MODES.find((m) => m === raw);
  if (known === undefined) return { value: undefined, warning: `&ktx2=${raw} is not a known value (${KTX2_MODES.join(' | ')}); drawing JPEG textures` };
  return { value: known };
}
