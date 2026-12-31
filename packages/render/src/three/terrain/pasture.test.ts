/** GH-3392: where a green hill's limestone and hollows lie (`pasture.ts`). Each spec names its one-line falsification. */
import { describe, expect, it } from 'vitest';
import { pastureShares } from './pasture';

const N = 48;
/** A map whose west is level 1, whose east is level 4, with a slope of one level a tile between them (x 20 to 23). */
const hill = (): Uint8Array => Uint8Array.from({ length: N * N }, (_, i) => Math.min(4, Math.max(1, (i % N) - 19)));
const grid = (elevation: Uint8Array | null): Parameters<typeof pastureShares>[0] => ({ width: N, height: N, elevation });
/** The mean of `f` over the tiles from x0 to x1, a quarter tile a step, over the map's whole height. */
function mean(f: (x: number, z: number) => number, x0: number, x1: number): number {
  let sum = 0;
  let n = 0;
  for (let z = 0.125; z < N; z += 0.25) for (let x = x0 + 0.125; x < x1; x += 0.25) {
    sum += f(x, z);
    n++;
  }
  return sum / n;
}

describe('GH-3392: limestone and hollows', () => {
  const s = pastureShares(grid(hill()));

  it('stone is much likelier on the slope, is not all of it, and still comes out here and there on level ground', () => {
    // Falsify: `OUTCROP_THIN` 0 (the slope is no stonier than the plain) or 2 (the slope is one solid stripe).
    const slope = mean(s.rockAt, 20.5, 23.5);
    const level = mean(s.rockAt, 0, 17);
    expect(slope).toBeGreaterThan(2 * level);
    expect(slope).toBeGreaterThan(0.12);
    expect(slope).toBeLessThan(0.35);
    expect(level).toBeGreaterThan(0.01);
    expect(level).toBeLessThan(0.12);
  });

  it('a hollow lies at the low foot of the slope, comes and goes along it, and never on the high side', () => {
    // Falsify: drop the slow noise from `hollow[k]`: the foot is one unbroken ditch and its least reads as its most.
    expect(mean(s.hollowAt, 20, 21)).toBeGreaterThan(0.05);
    expect(mean(s.hollowAt, 26, 48)).toBeLessThan(0.01);
    const foot = Array.from({ length: N }, (_, z) => s.hollowAt(20.5, z + 0.5));
    expect(foot.filter((h) => h < 0.1).length).toBeGreaterThan(N / 3);
    expect(Math.max(...foot)).toBeGreaterThan(0.5);
  });

  it('both stay within 0 to 1', () => {
    // Falsify: return `m.exposure + 1` for the stone.
    for (let z = 0; z < N; z += 0.2) for (let x = 0; x < N; x += 0.2) for (const v of [s.rockAt(x, z), s.hollowAt(x, z)]) if (!(v >= 0 && v <= 1)) throw new Error(`share ${v} at ${x},${z}`);
  });

  it('level ground has pavements and no hollow, and a map with no heights has neither', () => {
    // Falsify: return the pavement noise for a null grid.
    const flat = pastureShares(grid(new Uint8Array(N * N).fill(1)));
    expect(mean(flat.hollowAt, 2, N - 2)).toBe(0);
    expect(mean(flat.rockAt, 2, N - 2)).toBeGreaterThan(0.01);
    expect(mean(pastureShares(grid(null)).rockAt, 0, N)).toBe(0);
  });

  it('is made once for a height grid', () => {
    // Falsify: drop `KEPT.set`.
    const e = hill();
    expect(pastureShares(grid(e))).toBe(pastureShares(grid(e)));
  });
});
