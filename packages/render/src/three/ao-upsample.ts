/**
 * GH-3437: the depth-aware upsample of the quarter-resolution ambient occlusion (`post-chain.ts`, `AO_COMPOSITE_FRAGMENT`).
 *
 * The AO is computed at a quarter of the frame and was scaled up with a plain bilinear filter. A pixel on a thin light edge then
 * took the AO of the ground under it, which the edge does not stand in: a row of dark dots, one a low-size texel, on every barrel,
 * wing and mast. The composite now weighs each of the four low-size taps by how close that tap's depth (the AO's own G-buffer) is
 * to the pixel's depth (the frame's), and a pixel no tap matches is left unshaded. A tap whose own surface the pixel lies on (by the
 * AO G-buffer's normal) also counts: a face seen nearly edge-on runs through more depth between two taps than the tolerance.
 *
 * The GLSL is scalar on purpose, so `ao-upsample.test.ts` runs the very text the shader compiles. Presentation only.
 */
import * as THREE from 'three';
import type { Ops } from './fog-ops';

/**
 * How far a tap's depth may stand from the pixel's and still count in full, in AO texels of the world. Two: flat ground under the
 * 30 degree camera moves at most about one texel of depth between a pixel and its four taps, so it keeps all four, while a thing a
 * few tenths of a tile above the ground is many texels away at every zoom where the AO is on. The weight reaches nothing at twice
 * this.
 */
export const AO_UPSAMPLE_FULL_TEXELS = 2;

/**
 * And never less than this many tiles. The frame moves foliage (wind sway, 0.035 of a tile and more in a gust) and running gear in
 * their vertex shaders, and the AO's G-buffer draws them where they stand; two texels at zoom 6 are 0.015, so every crown failed the
 * test and lost its shade. 0.09 is the two texels of zoom 1, and a barrel or mast 0.3 up is still far past it.
 */
export const AO_UPSAMPLE_FULL_WORLD = 0.09;

/**
 * `rlAoDepthWeight`: 1 while the tap is within `tolerance` of the pixel, falling to 0 at twice it.
 *
 * `rlAoTapWeight`: the larger of that and the same weight of the pixel's distance from the tap's surface (`n`, its view-space
 * normal; `dx`, `dy`, the screen offset from tap to pixel as depth). The distance has half the tolerance: a gap over flat ground is
 * half as long measured to the surface as along the view, so what stands above the ground is refused just as far.
 *
 * `rlAoUpsample`: `plain` is the hardware bilinear value. Where all four taps match, it is returned as it is, so a frame changes
 * only along depth edges. Otherwise the four are weighted by bilinear share times depth weight. The small constant on both sides
 * pulls a pixel no tap matches to 1 (no shade): it is a thin thing standing clear of everything around it.
 */
export const AO_UPSAMPLE_GLSL = /* glsl */ `
float rlAoDepthWeight(float pixelDepth, float tapDepth, float tolerance) {
  return clamp(2.0 - abs(tapDepth - pixelDepth) / tolerance, 0.0, 1.0);
}
float rlAoTapWeight(float pixelDepth, float tapDepth, float tolerance, float dx, float dy, float nx, float ny, float nz) {
  float off = nx * dx + ny * dy - nz * (pixelDepth - tapDepth);
  return max(rlAoDepthWeight(pixelDepth, tapDepth, tolerance), rlAoDepthWeight(0.0, off, 0.5 * tolerance));
}
float rlAoUpsample(float plain, float fx, float fy, float a00, float a10, float a01, float a11, float w00, float w10, float w01, float w11) {
  if (min(min(w00, w10), min(w01, w11)) >= 1.0) return plain;
  float b00 = (1.0 - fx) * (1.0 - fy) * w00;
  float b10 = fx * (1.0 - fy) * w10;
  float b01 = (1.0 - fx) * fy * w01;
  float b11 = fx * fy * w11;
  return (a00 * b00 + a10 * b10 + a01 * b01 + a11 * b11 + 0.0001) / (b00 + b10 + b01 + b11 + 0.0001);
}
`;

/**
 * The tolerance in depth-buffer units (0..1) for this camera and AO height, or 0 (keep the plain upsample) for a camera that is
 * not orthographic, whose depth is not linear. Re-read every frame: it follows the zoom.
 */
export function aoDepthTolerance(camera: THREE.Camera, lowHeight: number): number {
  if (!(camera as THREE.OrthographicCamera).isOrthographicCamera) return 0;
  const ortho = camera as THREE.OrthographicCamera;
  // `elements[5]` is 2 over the frustum's height in the world, zoom included.
  const worldPerTexel = 2 / (ortho.projectionMatrix.elements[5] * lowHeight);
  return Math.max(AO_UPSAMPLE_FULL_TEXELS * worldPerTexel, AO_UPSAMPLE_FULL_WORLD) / (ortho.far - ortho.near);
}

/**
 * Depth-buffer units per unit of screen UV, across and up: with it a screen offset and a depth difference are lengths of one kind.
 * Orthographic only, like the tolerance.
 */
export function aoDepthPerUv(camera: THREE.Camera, target: THREE.Vector2): THREE.Vector2 {
  if (!(camera as THREE.OrthographicCamera).isOrthographicCamera) return target.set(0, 0);
  const ortho = camera as THREE.OrthographicCamera;
  const span = ortho.far - ortho.near;
  return target.set(2 / (ortho.projectionMatrix.elements[0] * span), 2 / (ortho.projectionMatrix.elements[5] * span));
}

/** The four low-size taps, in the order the shader takes them: (0,0), (1,0), (0,1), (1,1). */
export type AoTaps<T> = readonly [T, T, T, T];

// ---------------------------------------------------------------------------------------------------------------------------------
// The same maths against `Ops<T>` (`fog-ops.ts`), for the node twin (`post-chain.node.ts`), which builds it as a TSL graph. The GLSL
// above keeps its own text; `ao-upsample.test.ts` holds the two together.
// ---------------------------------------------------------------------------------------------------------------------------------

/** `rlAoDepthWeight`. */
export function aoDepthWeightOps<T>(o: Ops<T>, pixelDepth: T, tapDepth: T, tolerance: T): T {
  return o.clamp01(o.sub(o.lit(2), o.div(o.abs(o.sub(tapDepth, pixelDepth)), tolerance)));
}

/** `rlAoTapWeight`. */
export function aoTapWeightOps<T>(
  o: Ops<T>, pixelDepth: T, tapDepth: T, tolerance: T, dx: T, dy: T, nx: T, ny: T, nz: T
): T {
  const off = o.sub(o.add(o.mul(nx, dx), o.mul(ny, dy)), o.mul(nz, o.sub(pixelDepth, tapDepth)));
  return o.max(
    aoDepthWeightOps(o, pixelDepth, tapDepth, tolerance),
    aoDepthWeightOps(o, o.lit(0), off, o.mul(o.lit(0.5), tolerance))
  );
}

/** `rlAoUpsample`. */
export function aoUpsampleOps<T>(o: Ops<T>, plain: T, fx: T, fy: T, ao: AoTaps<T>, w: AoTaps<T>): T {
  const one = o.lit(1);
  const gx = o.sub(one, fx);
  const gy = o.sub(one, fy);
  const b00 = o.mul(o.mul(gx, gy), w[0]);
  const b10 = o.mul(o.mul(fx, gy), w[1]);
  const b01 = o.mul(o.mul(gx, fy), w[2]);
  const b11 = o.mul(o.mul(fx, fy), w[3]);
  const eps = o.lit(0.0001);
  const sum = o.add(o.add(o.mul(ao[0], b00), o.mul(ao[1], b10)), o.add(o.mul(ao[2], b01), o.mul(ao[3], b11)));
  const share = o.add(o.add(b00, b10), o.add(b01, b11));
  const blend = o.div(o.add(sum, eps), o.add(share, eps));
  return o.selectLt(o.min(o.min(w[0], w[1]), o.min(w[2], w[3])), one, blend, plain);
}
