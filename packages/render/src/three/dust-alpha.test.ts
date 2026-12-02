/**
 * GH-1962 follow-up: `readDustCoverage` against constructed readbacks. Every oracle is a literal count worked by hand, never the module's
 * own arithmetic.
 */
import { describe, expect, it } from 'vitest';
import { DUST_ALPHA_THRESHOLD, readDustCoverage } from './dust-alpha';

/** A w x h RGBA8 readback whose alpha bytes are `alpha(x, y)`. */
function target(w: number, h: number, alpha: (x: number, y: number) => number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[(y * w + x) * 4 + 3] = alpha(x, y);
  return out;
}

describe('readDustCoverage', () => {
  it('a clear target (alpha 255 everywhere) reads no dust at all', () => {
    const r = readDustCoverage(target(10, 10, () => 255), 10, 10);
    expect(r.over).toBe(0);
    expect(r.any).toBe(0);
    expect(r.overFraction).toBe(0);
  });

  it('a fully covered target (alpha 0 everywhere) reads every pixel, 100%', () => {
    const r = readDustCoverage(target(10, 10, () => 0), 10, 10);
    expect(r.over).toBe(100);
    expect(r.any).toBe(100);
    expect(r.overFraction).toBe(1);
  });

  it('a 4x5 opaque blob in a 10x10 target reads 20 px and 20%', () => {
    const r = readDustCoverage(target(10, 10, (x, y) => (x >= 2 && x < 6 && y >= 3 && y < 8 ? 0 : 255)), 10, 10);
    expect(r.over).toBe(20);
    expect(r.overFraction).toBeCloseTo(0.2, 12);
  });

  it('the threshold decides: a thin haze (dust alpha 0.2, byte 204) is in "any" but not "over 0.3"', () => {
    const r = readDustCoverage(target(10, 10, (x) => (x < 5 ? 204 : 255)), 10, 10);
    expect(r.any).toBe(50);
    expect(r.over).toBe(0);
    // ...and a lower threshold counts it.
    expect(readDustCoverage(target(10, 10, (x) => (x < 5 ? 204 : 255)), 10, 10, 0.1).over).toBe(50);
  });

  it('a byte exactly at the line is decided once: 0.3 x 255 = 76.5, so dust 76 is under and 77 is over', () => {
    const a = readDustCoverage(target(1, 2, (_x, y) => (y === 0 ? 255 - 76 : 255 - 77)), 1, 2);
    expect(a.over).toBe(1);
    expect(a.any).toBe(2);
  });

  it('a byte exactly ON an integer line is not over (strictly above): threshold 0.2 is dust 51, so 51 is under and 52 is over', () => {
    const r = readDustCoverage(target(1, 2, (_x, y) => (y === 0 ? 255 - 51 : 255 - 52)), 1, 2, 0.2);
    expect(r.over).toBe(1);
  });

  it('reads only the alpha byte: loud colour channels on a clear pixel change nothing', () => {
    const buf = target(4, 4, () => 255);
    for (let i = 0; i < buf.length; i += 4) {
      buf[i] = 255;
      buf[i + 1] = 0;
      buf[i + 2] = 128;
    }
    expect(readDustCoverage(buf, 4, 4).over).toBe(0);
  });

  it('refuses a buffer that is not the target (a short readback must not read as "no dust")', () => {
    expect(() => readDustCoverage(new Uint8Array(10), 10, 10)).toThrow(/not 10x10 RGBA/);
    expect(() => readDustCoverage(new Uint8Array(0), 0, 0)).toThrow(/no pixels/);
    expect(() => readDustCoverage(target(2, 2, () => 0), 2, 2, 1)).toThrow(/outside/);
  });

  it('the shipped threshold is the design\'s 0.3', () => {
    expect(DUST_ALPHA_THRESHOLD).toBe(0.3);
  });
});
