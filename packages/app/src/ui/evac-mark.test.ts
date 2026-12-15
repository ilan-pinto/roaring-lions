import { describe, expect, it } from 'vitest';
import { evacMarks, evacPoint } from './evac-mark';

describe('the evacuation point on the field (GH-1946)', () => {
  it('reads the wounded_evac marker at its tile centre, and none when the map declares none', () => {
    expect(evacPoint({ wounded_evac: [12, 7] })).toEqual({ x: 12.5, y: 7.5 });
    expect(evacPoint({ entry: [1, 1] })).toBeNull();
    expect(evacPoint({ wounded_evac: [3] })).toBeNull();
  });
  it('draws a line from each selected rescuer to it, and nothing with no rescuer or no point', () => {
    const e = { x: 12.5, y: 7.5 };
    expect(evacMarks(e, [{ x: 2, y: 3 }, { x: 4, y: 5 }])).toEqual([
      { from: { x: 2, y: 3 }, to: e },
      { from: { x: 4, y: 5 }, to: e }
    ]);
    expect(evacMarks(e, [])).toBeNull();
    expect(evacMarks(null, [{ x: 2, y: 3 }])).toBeNull();
  });
});
