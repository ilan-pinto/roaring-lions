/**
 * GH-1402 S1: the backdrop floor's colour is per theme, and the pasture (green, wetland: every theme that names no
 * floor) bakes exactly the bytes it did before the floor became a parameter.
 *
 * Falsification, run and watched (the commit message lists each): a pasture key changed in `PASTURE_FLOOR`; the
 * ground index scaled by `length / 5` instead of `(length - 1) / 5`; `buildBackdrop` ignoring its `floor` argument
 * (the highland bake equal to the pasture's).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bakeFloor, PASTURE_FLOOR, type BackdropFloorTones } from './backdrop';

const T = 4;
const sha = (d: Uint8Array): string => createHash('sha256').update(d).digest('hex');
const bake = (tones: BackdropFloorTones): Uint8Array => bakeFloor(tones, 7, -48, -48, 64 * T, 40 * T, T);

describe('the backdrop floor bake', () => {
  // Provenance of the hash: the floor loop of `buildBackdrop` as it stood at f6ea475ca (before this change), copied verbatim into a
  // throwaway spec with these same inputs (seed 7, origin (-48, -48), 64 x 40 tiles at T = 4) and its Uint8Array hashed with sha256.
  // The literal below is that output; nothing here recomputes it from the code under test.
  it("the pasture bakes the bytes it did before GH-1402 S1 (hash taken from the pre-change loop)", () => {
    expect(sha(bake(PASTURE_FLOOR))).toBe('c25147a444f0adb975554ee5fa621f6fc4cabf441eeaec4c917dfaab4c278090');
  });
  it('another theme bakes another floor, from its own keys', () => {
    const rossa: BackdropFloorTones = { ground: ['karst.1', 'karst.2', 'scrub.0'], patch: ['terracotta.1', 'terracotta.2'], patchShare: 0.4 };
    const a = bake(rossa);
    expect(sha(a)).not.toBe(sha(bake(PASTURE_FLOOR)));
    // a karst-grey ground: red and green within a few steps of each other on the mean, where the pasture is green
    let r = 0;
    let g = 0;
    for (let i = 0; i < a.length; i += 4) {
      r += a[i];
      g += a[i + 1];
    }
    expect(Math.abs(r - g) / (a.length / 4)).toBeLessThan(12);
  });
  it('refuses a ladder of one key', () => {
    expect(() => bake({ ...PASTURE_FLOOR, patch: ['dust.0'] })).toThrow(/at least two/);
  });
});
