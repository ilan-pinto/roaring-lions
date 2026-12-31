import { describe, expect, it } from 'vitest';
import { slotImageStrength } from './slot-strength';

// GH-3187: which slot each of the tones' two shares reaches. The renderer sets every slot's strength through this.
describe('slotImageStrength: the open share reaches the open image, the rock share the rock image, and no other slot moves', () => {
  it('scales `sand` by openGrain alone and `rock` by rockGrain alone', () => {
    expect(slotImageStrength('sand', 2, { openGrain: 0.5 })).toBe(1);
    expect(slotImageStrength('sand', 2, { rockGrain: 0.5 })).toBe(2);
    expect(slotImageStrength('rock', 2, { rockGrain: 0.5 })).toBe(1);
    expect(slotImageStrength('rock', 2, { openGrain: 0.5 })).toBe(2);
    expect(slotImageStrength('rock', 3, { openGrain: 0.5, rockGrain: 0.25 })).toBe(0.75);
  });

  it('leaves every other slot at its gain, and every slot at its gain when the tones say nothing', () => {
    for (const slot of ['scrub', 'grove', 'knoll', 'soil']) expect(slotImageStrength(slot, 1.5, { openGrain: 0.5, rockGrain: 0.5 }), slot).toBe(1.5);
    for (const slot of ['sand', 'rock', 'scrub', 'grove', 'knoll', 'soil']) expect(slotImageStrength(slot, 1.5, {}), slot).toBe(1.5);
  });
});
