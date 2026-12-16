import { Document, type Primitive } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { inLostTyre, lostTyre, type LostTyre } from './lost-tyre';

/**
 * A rubber primitive built in memory. Tag 1 is wheel index 0, its rubber spanning z 0.10 to 0.30; tag 2 is
 * wheel index 1, spanning z 0.9 to 1.1; tag 0 is untagged rubber at z -0.5 and 2.0. Positions are written as
 * float32, so the z literals below compare to 6 places.
 */
function rubber(withTag = true): Primitive {
  const doc = new Document();
  const verts: [number, number, number, number][] = [
    // x, y, z, tag
    [1.4, 0.5, 0.1, 1],
    [1.0, 0.9, 0.3, 1],
    [0.6, 0.5, 0.2, 1],
    [3.4, 0.5, 0.9, 2],
    [3.0, 0.9, 1.1, 2],
    [1.0, 0.5, -0.5, 0],
    [1.0, 0.5, 2.0, 0],
  ];
  const pos = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array(verts.flatMap(([x, y, z]) => [x, y, z])));
  const prim = doc.createPrimitive().setAttribute('POSITION', pos);
  if (withTag) {
    const tag = doc
      .createAccessor()
      .setType('SCALAR')
      .setArray(new Uint8Array(verts.map((v) => v[3])));
    prim.setAttribute('_RL_WHEEL', tag);
  }
  return prim;
}

const WHEEL0 = { centre: [1, 0.5, 0.2], radius: 0.5 };

describe('lostTyre, the volume of one lost wheel', () => {
  it('pads the tagged rubber slab by 0.02 m, puts the rim at 0.6 and the outer edge at 1.04 of the radius', () => {
    const t = lostTyre(rubber(), WHEEL0, 0);
    expect(t.cx).toBe(1);
    expect(t.cy).toBe(0.5);
    expect(t.rim).toBeCloseTo(0.3, 12);
    expect(t.outer).toBeCloseTo(0.52, 12);
    expect(t.zMin).toBeCloseTo(0.08, 6);
    expect(t.zMax).toBeCloseTo(0.32, 6);
  });

  it('measures each wheel off its own tag: the other wheel and untagged rubber do not widen the slab', () => {
    const t1 = lostTyre(rubber(), { centre: [3, 0.5, 1], radius: 0.4 }, 1);
    expect(t1.zMin).toBeCloseTo(0.88, 6);
    expect(t1.zMax).toBeCloseTo(1.12, 6);
    expect(t1.rim).toBeCloseTo(0.24, 12);
    expect(t1.outer).toBeCloseTo(0.416, 12);
  });

  it('throws on a primitive with no _RL_WHEEL, and on an index no vertex is tagged for', () => {
    expect(() => lostTyre(rubber(false), WHEEL0, 0)).toThrow(/_RL_WHEEL/);
    expect(() => lostTyre(rubber(), WHEEL0, 5)).toThrow(/no rubber vertex tagged for wheel 5/);
  });
});

describe('inLostTyre', () => {
  it('holds the ring between the rim and 1.04 of the radius, inside the padded slab', () => {
    const t = lostTyre(rubber(), WHEEL0, 0);
    // Along -y from the axle (1, 0.5), mid-slab at z 0.2.
    expect(inLostTyre(t, 1, 0.5 - 0.51, 0.2)).toBe(true);
    expect(inLostTyre(t, 1, 0.5 - 0.4, 0.2)).toBe(true);
    expect(inLostTyre(t, 1, 0.5 - 0.53, 0.2)).toBe(false);
    expect(inLostTyre(t, 1, 0.5 - 0.2, 0.2)).toBe(false);
    // Out of the slab across the hull, and inside the pad but outside the tagged rubber.
    expect(inLostTyre(t, 1, 0.5 - 0.51, 0.35)).toBe(false);
    expect(inLostTyre(t, 1, 0.5 - 0.51, 0.05)).toBe(false);
    expect(inLostTyre(t, 1, 0.5 - 0.51, 0.31)).toBe(true);
    expect(inLostTyre(t, 1, 0.5 - 0.51, 0.09)).toBe(true);
  });

  it('excludes the rim itself and includes the outer edge itself', () => {
    const t: LostTyre = { cx: 0, cy: 0, rim: 0.3, outer: 0.52, zMin: 0.08, zMax: 0.32 };
    expect(inLostTyre(t, 0.3, 0, 0.2)).toBe(false);
    expect(inLostTyre(t, 0.52, 0, 0.2)).toBe(true);
    expect(inLostTyre(t, 0.52, 0, 0.08)).toBe(true);
    expect(inLostTyre(t, 0.52, 0, 0.32)).toBe(true);
  });
});
