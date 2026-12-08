import { describe, expect, it } from 'vitest';
import { DEATH_CALL_LINE, deathCallRecorded } from './mix-scenes';

// GH-2073: the (d) and (d1) mix scenes measure the death call, which has no take once the generated Hebrew lines are removed.
describe('deathCallRecorded', () => {
  it('is false for an empty slot, a missing slot and a manifest with no voices', () => {
    expect(deathCallRecorded({ voices: { lines: { [DEATH_CALL_LINE]: { variants: [] } } } })).toBe(false);
    expect(deathCallRecorded({ voices: { lines: {} } })).toBe(false);
    expect(deathCallRecorded({})).toBe(false);
  });

  it('is true as soon as one take is behind the line, so the 6 LU bar applies again', () => {
    expect(deathCallRecorded({ voices: { lines: { [DEATH_CALL_LINE]: { variants: [{ file: 'voice/he/infantry/death_01a.ogg' }] } } } })).toBe(true);
  });

  it('names the line the shipped manifest keys the death call by', () => {
    expect(DEATH_CALL_LINE).toBe('he.infantry.death');
  });
});
