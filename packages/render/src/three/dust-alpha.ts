/**
 * GH-1962 follow-up: the dust coverage reading, from the dust layers' OWN alpha.
 *
 * The GH-1197 "keep the fight visible" caps are stated as dust coverage over alpha 0.3, per event, at zoom 1 (1440x900): an air strike
 * at most 6% of the screen at 1 s and 2% at 4 s, a 155 round at most 3% at 1 s (design 2026-11-09, section 4). Until now that was INFERRED
 * from shown and hidden frames of the whole picture, which counts grey-brown dust on tan ground as a different colour wherever the ground
 * is close to it, and cannot be trusted at dusk. This module reads it instead: the flipbook's meshes are drawn ALONE into a render target
 * whose alpha starts at 1, and every FX material writes its TRANSMITTANCE into the destination alpha (`fx-transmittance.ts`: dst alpha
 * becomes dstA x (1 - srcA)), so what is left in the alpha channel is the share of the cleared target still visible through the dust, and
 * the dust's own coverage is `1 - alpha`.
 *
 * Pure, three-free: `ThreeRenderer.photographDustCoverage` does the drawing and the readback and hands the bytes here, and
 * `dust-alpha.test.ts` drives it with constructed buffers.
 */

/** The alpha a dust pixel must exceed to count as cover (the design's 0.3). */
export const DUST_ALPHA_THRESHOLD = 0.3;

/** The camera layer the dust photograph switches to (layer 0 is the scene; nothing else in the renderer uses 7). */
export const DUST_PHOTO_LAYER = 7;

export interface DustCoverage {
  readonly width: number;
  readonly height: number;
  /** Pixels whose dust alpha exceeds `threshold`. */
  readonly over: number;
  /** Pixels with any dust at all (alpha above 0). */
  readonly any: number;
  /** `over` as a share of the target, 0..1. */
  readonly overFraction: number;
  readonly threshold: number;
}

/**
 * Reads an RGBA8 readback of the dust target. The alpha byte is transmittance (255 clear, 0 opaque), so a pixel's dust alpha is
 * `(255 - a) / 255`; it counts as over when that is above `threshold`. Integer comparison, so a byte exactly on the line is decided once.
 */
export function readDustCoverage(rgba: ArrayLike<number>, width: number, height: number, threshold = DUST_ALPHA_THRESHOLD): DustCoverage {
  if (!(width > 0) || !(height > 0)) throw new Error(`readDustCoverage: a ${width}x${height} target has no pixels`);
  if (rgba.length !== width * height * 4) throw new Error(`readDustCoverage: ${rgba.length} bytes is not ${width}x${height} RGBA`);
  if (!(threshold >= 0 && threshold < 1)) throw new Error(`readDustCoverage: threshold ${threshold} is outside [0, 1)`);
  const cut = threshold * 255;
  let over = 0;
  let any = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    const dust = 255 - (rgba[i] as number);
    if (dust > 0) any++;
    if (dust > cut) over++;
  }
  return { width, height, over, any, overFraction: over / (width * height), threshold };
}
