import { describe, expect, it } from 'vitest';
import { addVertex, bindTo, columnsOf, orthoFrame, qfromColumns, removeFaces, type PrimData } from './hands-geometry';
import type { V3 } from './motion/math';

const H = Math.SQRT1_2;

/** Four vertices, two triangles: face 0 is [0, 1, 2], face 1 is [1, 3, 2]. Every field distinct per vertex. */
function quad(): PrimData {
  return {
    pos: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0],
    nrm: [0, 0, 1, 0, 0.6, 0.8, 0.8, 0, 0.6, 0, 1, 0],
    uv: [0, 0, 0.25, 0, 0.5, 0.5, 1, 1],
    joints: [1, 0, 0, 0, 2, 0, 0, 0, 3, 4, 0, 0, 5, 0, 0, 0],
    weights: [1, 0, 0, 0, 1, 0, 0, 0, 0.75, 0.25, 0, 0, 1, 0, 0, 0],
    idx: [0, 1, 2, 1, 3, 2],
  };
}

function expectVec(actual: readonly number[], expected: readonly number[], eps = 1e-9): void {
  expect(actual.length).toBe(expected.length);
  for (let k = 0; k < expected.length; k++) expect(Math.abs(actual[k]! - expected[k]!), `component ${k} of [${actual.join(', ')}]`).toBeLessThan(eps);
}

describe('removeFaces', () => {
  it('drops one of two triangles and the one vertex only it used, keeping the other triangle on the same positions', () => {
    const d = quad();
    const seen: number[][] = [];
    const out = removeFaces(d, (f, a, b, c) => {
      seen.push([f, a, b, c]);
      return f === 0;
    });
    expect(seen).toEqual([
      [0, 0, 1, 2],
      [1, 1, 3, 2],
    ]);
    expect(out).toEqual({ faces: 1, verts: 1 });
    // Vertex 0 is gone; old 1, 2, 3 are now 0, 1, 2, so face [1, 3, 2] reads [0, 2, 1].
    expect(d.idx).toEqual([0, 2, 1]);
    expect(d.pos).toEqual([1, 0, 0, 0, 1, 0, 1, 1, 0]);
    expect(d.nrm).toEqual([0, 0.6, 0.8, 0.8, 0, 0.6, 0, 1, 0]);
    expect(d.uv).toEqual([0.25, 0, 0.5, 0.5, 1, 1]);
    expect(d.joints).toEqual([2, 0, 0, 0, 3, 4, 0, 0, 5, 0, 0, 0]);
    expect(d.weights).toEqual([1, 0, 0, 0, 0.75, 0.25, 0, 0, 1, 0, 0, 0]);
    // The kept triangle's corners, read through its new indices, are the positions of old vertices 1, 3, 2.
    const corner = (k: number): number[] => d.pos.slice(d.idx[k]! * 3, d.idx[k]! * 3 + 3);
    expect([corner(0), corner(1), corner(2)]).toEqual([
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
    ]);
  });

  it('drops nothing when no face is dropped', () => {
    const d = quad();
    expect(removeFaces(d, () => false)).toEqual({ faces: 0, verts: 0 });
    expect(d).toEqual({
      pos: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0],
      nrm: [0, 0, 1, 0, 0.6, 0.8, 0.8, 0, 0.6, 0, 1, 0],
      uv: [0, 0, 0.25, 0, 0.5, 0.5, 1, 1],
      joints: [1, 0, 0, 0, 2, 0, 0, 0, 3, 4, 0, 0, 5, 0, 0, 0],
      weights: [1, 0, 0, 0, 1, 0, 0, 0, 0.75, 0.25, 0, 0, 1, 0, 0, 0],
      idx: [0, 1, 2, 1, 3, 2],
    });
  });
});

describe('addVertex and bindTo', () => {
  it('appends at the next index, writing position, normal and uv, bound to one joint at weight 1', () => {
    const d = quad();
    const i = addVertex(d, [7, 8, 9], [0, 0, -1], [0.125, 0.875], 6);
    expect(i).toBe(4);
    expect(d.pos.slice(12)).toEqual([7, 8, 9]);
    expect(d.nrm.slice(12)).toEqual([0, 0, -1]);
    expect(d.uv.slice(8)).toEqual([0.125, 0.875]);
    expect(d.joints.slice(16)).toEqual([6, 0, 0, 0]);
    expect(d.weights.slice(16)).toEqual([1, 0, 0, 0]);
    // The four vertices before it are untouched.
    expect(d.pos.slice(0, 12)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
    expect(addVertex(d, [1, 2, 3], [1, 0, 0], [0, 1], 2)).toBe(5);
  });

  it('bindTo moves a two-joint vertex onto one joint at weight 1', () => {
    const d = quad();
    bindTo(d, 2, 9);
    expect(d.joints.slice(8, 12)).toEqual([9, 0, 0, 0]);
    expect(d.weights.slice(8, 12)).toEqual([1, 0, 0, 0]);
    // Its neighbours keep their binds.
    expect(d.joints.slice(4, 8)).toEqual([2, 0, 0, 0]);
    expect(d.joints.slice(12, 16)).toEqual([5, 0, 0, 0]);
    expect(d.weights.slice(4, 8)).toEqual([1, 0, 0, 0]);
    expect(d.weights.slice(12, 16)).toEqual([1, 0, 0, 0]);
  });

  it('bindTo moves an appended vertex to another joint', () => {
    const d = quad();
    const i = addVertex(d, [0, 0, 2], [0, 1, 0], [0, 0], 6);
    bindTo(d, i, 3);
    expect(d.joints.slice(16)).toEqual([3, 0, 0, 0]);
    expect(d.weights.slice(16)).toEqual([1, 0, 0, 0]);
  });
});

describe('the frame helpers', () => {
  // Frames (columns x, y, z) and their quaternions [x, y, z, w], written out: one per branch of qfromColumns.
  const frames: { name: string; cols: [V3, V3, V3]; q: number[] }[] = [
    { name: 'identity (trace > 0)', cols: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], q: [0, 0, 0, 1] },
    { name: '90 deg about x (trace > 0)', cols: [[1, 0, 0], [0, 0, 1], [0, -1, 0]], q: [H, 0, 0, H] },
    { name: '90 deg about y (trace > 0)', cols: [[0, 0, -1], [0, 1, 0], [1, 0, 0]], q: [0, H, 0, H] },
    { name: '90 deg about z (trace > 0)', cols: [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], q: [0, 0, H, H] },
    { name: '180 deg about x (x largest)', cols: [[1, 0, 0], [0, -1, 0], [0, 0, -1]], q: [1, 0, 0, 0] },
    { name: '180 deg about y (y largest)', cols: [[-1, 0, 0], [0, 1, 0], [0, 0, -1]], q: [0, 1, 0, 0] },
    { name: '120 deg about (1,1,1) (z branch)', cols: [[0, 1, 0], [0, 0, 1], [1, 0, 0]], q: [0.5, 0.5, 0.5, 0.5] },
  ];

  it('qfromColumns gives the written-out quaternion of each frame', () => {
    expect(qfromColumns([1, 0, 0], [0, 1, 0], [0, 0, 1])).toEqual([0, 0, 0, 1]);
    for (const f of frames) {
      const q = qfromColumns(...f.cols);
      expectVec(q, f.q);
    }
  });

  it('qfromColumns returns a unit quaternion when the columns are not unit', () => {
    // Twice the identity: before the normalisation the branch gives [0, 0, 0, sqrt(7)/2].
    expectVec(qfromColumns([2, 0, 0], [0, 2, 0], [0, 0, 2]), [0, 0, 0, 1]);
  });

  it('columnsOf gives back the frame qfromColumns was given, within 1e-9', () => {
    for (const f of frames) {
      const [x, y, z] = columnsOf(qfromColumns(...f.cols));
      expectVec(x, f.cols[0]);
      expectVec(y, f.cols[1]);
      expectVec(z, f.cols[2]);
    }
    // And of a written-out quaternion, independently of qfromColumns: 90 deg about z.
    const [x, y, z] = columnsOf([0, 0, H, H]);
    expectVec(x, [0, 1, 0]);
    expectVec(y, [-1, 0, 0]);
    expectVec(z, [0, 0, 1]);
  });

  it('orthoFrame returns unit, mutually orthogonal axes with y along the given yAxis', () => {
    const cases: { yAxis: V3; xHint: V3; x: number[]; y: number[]; z: number[] }[] = [
      { yAxis: [0, 2, 0], xHint: [1, 1, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
      { yAxis: [0, 0, 3], xHint: [1, 0, 1], x: [1, 0, 0], y: [0, 0, 1], z: [0, -1, 0] },
      { yAxis: [1, 1, 0], xHint: [1, 0, 0], x: [H, -H, 0], y: [H, H, 0], z: [0, 0, 1] },
    ];
    for (const c of cases) {
      const f = orthoFrame(c.yAxis, c.xHint);
      expectVec(f.x, c.x);
      expectVec(f.y, c.y);
      expectVec(f.z, c.z);
    }
  });
});
