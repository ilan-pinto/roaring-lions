// GH-2068: the vehicle LOD's band, its hysteresis and its part rule. Every expected value is a literal. (The decision per instanced set,
// and that it does not depend on when a unit spawned, is in `vehicle-instances.test.ts` and `ThreeRenderer.unit-lod.test.ts`.)
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { geometryExtent, partScreenPx, UNIT_LOD_BELOW_ZOOM, unitLodActive, vehicleExtentLodHidden, vehiclePartLodHidden, VEHICLE_LOD_MIN_PX } from './unit-lod';

describe('the band', () => {
  it('enters strictly below 0.7 and leaves at 0.75 (hysteresis 0.05)', () => {
    expect(UNIT_LOD_BELOW_ZOOM).toBe(0.7);
    expect(unitLodActive(0.69, false)).toBe(true);
    expect(unitLodActive(0.7, false)).toBe(false); // exactly at the edge: full art
    expect(unitLodActive(0.72, false)).toBe(false);
    expect(unitLodActive(0.72, true)).toBe(true); // held
    expect(unitLodActive(0.749, true)).toBe(true);
    expect(unitLodActive(0.75, true)).toBe(false);
    expect(unitLodActive(1, false)).toBe(false);
    expect(unitLodActive(2.5, true)).toBe(false);
  });
});

describe('what the LOD hides: a vehicle part whose own bounding box is under 4 px', () => {
  it('is a function of the part size and the zoom: 10.667 px a glTF unit at zoom 1', () => {
    expect(VEHICLE_LOD_MIN_PX).toBe(4);
    expect(partScreenPx(1, 1)).toBeCloseTo(10.6667, 3);
    expect(partScreenPx(3, 0.5)).toBeCloseTo(16, 5);
    expect(vehicleExtentLodHidden(0.37, 1)).toBe(true); // 3.95 px
    expect(vehicleExtentLodHidden(0.38, 1)).toBe(false); // 4.05 px
    expect(vehicleExtentLodHidden(3, 0.125)).toBe(false); // exactly 4 px is still drawn
    expect(vehicleExtentLodHidden(3, 0.12)).toBe(true); // 3.84 px
  });

  it('a big part (a hull, a cage, a skirt) keeps drawing at the smallest zoom, and a small one (an aerial) goes by the same test', () => {
    expect(vehicleExtentLodHidden(6, 0.35)).toBe(false); // a 6-unit hull is 22 px even at the smallest zoom
    expect(vehicleExtentLodHidden(0.37, 0.7)).toBe(true);
  });

  it('reads the longest side of a geometry, and decides on it', () => {
    const g = new THREE.BoxGeometry(0.2, 0.6, 0.1);
    expect(geometryExtent(g)).toBeCloseTo(0.6, 5);
    expect(vehiclePartLodHidden(g, 0.7)).toBe(false); // 4.48 px
    expect(vehiclePartLodHidden(g, 0.65)).toBe(false); // 4.16 px
    expect(vehiclePartLodHidden(g, 0.6)).toBe(true); // 3.84 px
  });
});
