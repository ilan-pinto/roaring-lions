// GH-2083: image decoding and colour helpers for the art inspector. Headless: jpeg-js and pngjs only, no GPU, no browser.
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';

/** An 8-bit RGBA image, row-major, top row first (the glTF UV origin: v = 0 is the top row). */
export interface Image {
  w: number;
  h: number;
  data: Uint8Array;
}

export function decodeImage(bytes: Uint8Array, mime: string): Image {
  if (mime === 'image/jpeg') {
    const d = jpeg.decode(Buffer.from(bytes), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 2048 });
    return { w: d.width, h: d.height, data: d.data as unknown as Uint8Array };
  }
  if (mime === 'image/png') {
    const p = PNG.sync.read(Buffer.from(bytes));
    return { w: p.width, h: p.height, data: new Uint8Array(p.data) };
  }
  throw new Error(`art-inspector: cannot decode ${mime} (only image/jpeg and image/png ship)`);
}

/** sRGB 0..255 -> linear 0..1, one lookup. */
export const SRGB_TO_LINEAR: Float32Array = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    t[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return t;
})();

/** Rec. 709 luminance of a LINEAR colour. */
export const lumaLinear = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Luminance of an 8-bit sRGB texel, in sRGB (gamma) space, 0..1: the perceptual axis the detail checks work on. */
export const lumaGamma8 = (r: number, g: number, b: number): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** HSV saturation and hue (0..1) of an 8-bit sRGB texel. Saturation is 0 for near-black (undefined hue). */
export function hsv8(r: number, g: number, b: number): { s: number; h: number; v: number } {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const v = mx / 255;
  if (mx < 10) return { s: 0, h: 0, v };
  const d = mx - mn;
  const s = d / mx;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = ((g - b) / d + 6) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return { s, h, v };
}

/** Box-downsample by an integer factor (a texture at 1/factor of the density, for the half-density falsification). */
export function downsample(img: Image, factor: number): Image {
  const w = Math.floor(img.w / factor);
  const h = Math.floor(img.h / factor);
  const out = new Uint8Array(w * h * 4);
  const n = factor * factor;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const i = ((y * factor + dy) * img.w + (x * factor + dx)) * 4;
          r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; a += img.data[i + 3];
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { w, h, data: out };
}
