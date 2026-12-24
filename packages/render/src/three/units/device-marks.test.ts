/**
 * GH-7 S5: `device-marks.ts` against literals -- the roadside charge's 0.75 trigger and 1.6 splash and its `buried_charge` class
 * (data/devices.json), and the contact ladder's three levels (0 unseen, 1 suspected, 2 identified).
 */
import { describe, expect, it } from 'vitest';
import { contactTriangles } from './contact-marks';
import { DEVICE_MARK_LIFT_PX, deviceMarkOf, deviceMunition, identifiedDeviceTriangles, suspectedDeviceHalo, suspectedDeviceTriangles } from './device-marks';

describe('deviceMarkOf', () => {
  it('draws nothing for a device the side has not suspected', () => {
    expect(deviceMarkOf('roadside_charge', 0)).toBeNull();
  });

  it('draws the suspicion mark alone, with no ring, while only suspected', () => {
    expect(deviceMarkOf('roadside_charge', 1)).toEqual({ shape: 'suspected' });
  });

  it('draws the found mark and the trigger ring at the sim\'s own 0.75 tiles once identified', () => {
    expect(deviceMarkOf('roadside_charge', 2)).toEqual({ shape: 'identified', ringTiles: 0.75 });
  });

  it('a type the catalogue lacks still marks, with no ring', () => {
    expect(deviceMarkOf('nonesuch', 2)).toEqual({ shape: 'identified', ringTiles: 0 });
  });
});

describe('deviceMunition', () => {
  it('is the buried_charge class at the type\'s own 1.6-tile splash', () => {
    expect(deviceMunition('roadside_charge')).toEqual({ cls: 'buried_charge', splash: 1.6 });
  });

  it('is null for a type the catalogue lacks', () => {
    expect(deviceMunition('nonesuch')).toBeNull();
  });
});

describe('identifiedDeviceTriangles', () => {
  it('is a filled diamond of half-diagonal h: two triangles, area 2h^2, inside |x| + |y| <= h', () => {
    const tris = identifiedDeviceTriangles(6);
    expect(tris).toHaveLength(2);
    const area = tris.reduce((s, [a, b, c]) => s + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2, 0);
    expect(area).toBeCloseTo(72, 9);
    for (const tri of tris) for (const [x, y] of tri) expect(Math.abs(x) + Math.abs(y)).toBeLessThanOrEqual(6 + 1e-9);
  });
});

describe('suspectedDeviceTriangles', () => {
  const points = (tris: readonly (readonly (readonly [number, number])[])[]) => tris.flat();
  const half = (tris: Parameters<typeof points>[0]) => [Math.max(...points(tris).map(([x]) => Math.abs(x))), Math.max(...points(tris).map(([, y]) => Math.abs(y)))];

  it('lies flat like the 64 by 32 tile it stands on: 24 px wide and 12 px tall at zoom 1', () => {
    expect(half(suspectedDeviceTriangles(6))).toEqual([12, 6]);
  });

  it('is not the diamond a suspected unit wears, which stands as tall as it is wide', () => {
    expect(half(contactTriangles('unknown', 6))).toEqual([6, 6]);
  });

  it('is hollow: no triangle comes nearer the middle than 0.55 of the way out', () => {
    for (const [x, y] of points(suspectedDeviceTriangles(6))) expect(Math.abs(x) / 12 + Math.abs(y) / 6).toBeGreaterThanOrEqual(0.55 - 1e-9);
  });

  it('its halo is flat too, and goes past both edges of the ring', () => {
    const halo = suspectedDeviceHalo(6, 1.5);
    expect(half(halo)).toEqual([15, 7.5]);
    const inner = Math.min(...points(halo).map(([x, y]) => Math.abs(x) / 12 + Math.abs(y) / 6));
    expect(inner).toBeCloseTo(0.3, 9); // (3.3 - 1.5) / 6
  });
});

describe('where the mark lies', () => {
  it('a point anywhere on it is inside the device\'s own tile, the one a right-click must land on', () => {
    // At zoom 1 the tile is a diamond 64 px by 32 px about the device; the found mark, halo included, reaches
    // 7.5 px, and the suspected one 15 px across and 7.5 px up.
    for (const tri of [...identifiedDeviceTriangles(7.5), ...suspectedDeviceHalo(6, 1.5)]) {
      for (const [x, y] of tri) expect(Math.abs(x) / 32 + Math.abs(y - DEVICE_MARK_LIFT_PX) / 16).toBeLessThanOrEqual(1);
    }
  });
});
