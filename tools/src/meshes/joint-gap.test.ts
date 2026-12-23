// The geometry under gate G3 (`joint-gap.ts`), against literals worked by hand.
import { describe, expect, it } from 'vitest';
import { distToTriSq, windingNumber } from './joint-gap';

type V = readonly [number, number, number];
const A: V = [0, 0, 0];
const B: V = [1, 0, 0];
const C: V = [0, 1, 0];

describe('distance from a point to a triangle', () => {
  it('reads the face, an edge and a corner', () => {
    expect(distToTriSq([0.25, 0.25, 2], A, B, C)).toBeCloseTo(4, 12);
    expect(distToTriSq([0.5, -3, 0], A, B, C)).toBeCloseTo(9, 12);
    expect(distToTriSq([2, 0, 0], A, B, C)).toBeCloseTo(1, 12);
  });

  // The militia figure has triangles with a repeated corner. A 0/0 here is NaN, `Math.min` keeps it, and every
  // comparison with it is false: the gap then reads 0 for any pose.
  it('stays a number on a triangle with no area', () => {
    // over the middle of the one real edge: the projection that divides by that edge's missing partner
    const p: V = [0.5, 2, 0];
    for (const [a, b, c] of [[A, A, B], [A, B, A], [B, A, A], [A, B, B], [B, A, B], [B, B, A]] as const)
      expect(distToTriSq(p, a, b, c)).toBeCloseTo(4, 12);
    expect(distToTriSq(p, A, A, A)).toBeCloseTo(4.25, 12);
    expect(distToTriSq(p, A, [0.25, 0, 0], B)).toBeCloseTo(4, 12);
  });
});

describe('the winding number', () => {
  // a unit tetrahedron, wound outward
  const at: V[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const tris: [number, number, number][] = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];
  it('is 1 inside a closed solid and 0 outside', () => {
    expect(windingNumber([0.1, 0.1, 0.1], at, tris)).toBeCloseTo(1, 6);
    expect(windingNumber([2, 2, 2], at, tris)).toBeCloseTo(0, 6);
  });
});
