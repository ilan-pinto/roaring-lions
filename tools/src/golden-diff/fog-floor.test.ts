// GH-2053: the never-seen floor check, driven by synthetic frames. Every expectation is a LITERAL: the oracle never imports the numbers
// from the check it judges, except the spec under test, whose values the red cases then move.
import { describe, expect, it } from 'vitest';
import { evaluateFogFloor, FOG_FLOOR_TEL_MARUM_SPEC, FOG_PROBE_SCRIPT, lumaOf, readFogFloor, type FogFloorSpec, type FogProbePoint, type PixelBuffer } from './fog-floor';

const W = 40;
const H = 40;

/** A frame filled with one colour. */
function flat(rgb: readonly [number, number, number]): PixelBuffer {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  return { data, width: W, height: H };
}

/** The left half of a frame carries `left`, the right half `right` (never-seen on the left, in sight on the right). */
function halves(left: readonly [number, number, number], right: readonly [number, number, number]): PixelBuffer {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) data.set([...(x < W / 2 ? left : right), 255], (y * W + x) * 4);
  }
  return { data, width: W, height: H };
}

/** 200 never points on the left half, 60 visible on the right (at least the spec's minimums). */
function points(): FogProbePoint[] {
  const out: FogProbePoint[] = [];
  for (let i = 0; i < 200; i++) out.push({ x: 2 + (i % 16), y: 2 + Math.floor(i / 16), state: 'never' });
  for (let i = 0; i < 60; i++) out.push({ x: 22 + (i % 12), y: 2 + Math.floor(i / 12), state: 'visible' });
  return out;
}

const SPEC: FogFloorSpec = FOG_FLOOR_TEL_MARUM_SPEC;
const REVEALED: [number, number, number] = [110, 83, 46]; // luma ~87: ground that can carry the floor
const SEEN: [number, number, number] = [109, 78, 36]; // in-sight ground, luma ~82

const verdictOf = (never: readonly [number, number, number], visible = SEEN, revealed = REVEALED): { ok: boolean; failures: string[] } => {
  const shown = halves(never, visible);
  const fogOff = halves(revealed, visible);
  return evaluateFogFloor(readFogFloor(shown, fogOff, points(), SPEC), SPEC);
};

describe('the never-seen floor check (GH-2053)', () => {
  it('passes a frame whose never-seen ground sits at the floor, well under seen ground', () => {
    expect(verdictOf([44, 30, 13])).toEqual({ ok: true, failures: [] });
  });

  it('FAILS the frame the fog pass drew before the floor (23.9/15.5/5.9, the measured unfloored reading): the floor is missing', () => {
    const v = verdictOf([24, 16, 6]);
    expect(v.ok).toBe(false);
    expect(v.failures.join('\n')).toMatch(/under the floor/);
  });

  it('FAILS a floor that is too high: never-seen ground that no longer reads as a tier under seen ground', () => {
    const v = verdictOf([80, 60, 30]);
    expect(v.ok).toBe(false);
    expect(v.failures.join('\n')).toMatch(/no longer clearly darker than seen ground/);
    expect(v.failures.join('\n')).toMatch(/no longer reads as fog/);
  });

  it('measures the points the page named, not whatever is dark: dark pixels at never-seen centres read as the floor missing even when the rest of the frame is bright', () => {
    // Bright everywhere except the never-seen half: a "find the dark pixels" classifier would call the dark half never-seen on its own;
    // here the verdict follows the probe, so moving the probe off the dark half reads the bright pixels and the check refuses the frame instead.
    const shown = halves([24, 16, 6], SEEN);
    const fogOff = halves(REVEALED, SEEN);
    const moved: FogProbePoint[] = points().map((p) => (p.state === 'never' ? { ...p, x: 22 + (p.x % 12), y: p.y } : p));
    const reading = readFogFloor(shown, fogOff, moved, SPEC);
    expect(reading.neverMeanLuma).toBeGreaterThan(70);
  });

  it('REFUSES a frame with too few never-seen points or too few bright enough to carry the floor, instead of passing on nothing', () => {
    const few = points().filter((p) => p.state !== 'never').concat(points().filter((p) => p.state === 'never').slice(0, 5));
    const v = evaluateFogFloor(readFogFloor(halves([44, 30, 13], SEEN), halves(REVEALED, SEEN), few, SPEC), SPEC);
    expect(v.ok).toBe(false);
    expect(v.failures[0]).toMatch(/does not hold the tier/);
    // Dark ground cannot carry the floor: every never-seen point reads dark with the fog OFF as well, so none is floorable.
    const dark = evaluateFogFloor(readFogFloor(halves([10, 8, 4], SEEN), halves([30, 22, 10], SEEN), points(), SPEC), SPEC);
    expect(dark.ok).toBe(false);
    expect(dark.failures[0]).toMatch(/bright enough to carry the floor/);
  });

  it('REFUSES a frame with no in-sight ground to compare against', () => {
    const noVisible = points().filter((p) => p.state === 'never');
    const v = evaluateFogFloor(readFogFloor(halves([44, 30, 13], SEEN), halves(REVEALED, SEEN), noVisible, SPEC), SPEC);
    expect(v.ok).toBe(false);
    expect(v.failures[0]).toMatch(/in-sight points/);
  });

  it('reads the Rec. 709 luma of the encoded value, the unit the fog-spec table is written in', () => {
    expect(lumaOf(255, 255, 255)).toBeCloseTo(255, 9);
    expect(lumaOf(58, 48, 31)).toBeCloseTo(48.9, 1);
    expect(flat([0, 0, 0]).data.length).toBe(W * H * 4);
  });

  it('the probe script asks the renderer for its own fog grid and projection, and keeps to the central frame', () => {
    expect(FOG_PROBE_SCRIPT).toContain('R.fog');
    expect(FOG_PROBE_SCRIPT).toContain('worldToScreen');
    expect(FOG_PROBE_SCRIPT).toContain('fx < 0.2');
  });
});
