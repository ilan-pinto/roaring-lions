// GH-3103 mock: the gate that keeps civilians from ever bleeding, and the shader patch's anchors.
import { describe, expect, it } from 'vitest';
import { bloodAllowed, patchBloodFragment, patchBloodVertex, BLOOD_FIGURES } from './blood';

describe('bloodAllowed (the one gate)', () => {
  it('lets a soldier of either side bleed, at either strength', () => {
    for (const strength of [1, 2] as const) {
      expect(bloodAllowed(strength, 'kdf', 0)).toBe(true);
      expect(bloodAllowed(strength, 'enemy', 1)).toBe(true);
    }
  });
  it('never lets a civilian bleed: not by faction, not by side, whichever one is wrong', () => {
    expect(bloodAllowed(2, 'civilian', 2)).toBe(false);
    expect(bloodAllowed(2, 'civilian', 0)).toBe(false); // a civilian type placed on a soldier's side
    expect(bloodAllowed(2, 'kdf', 2)).toBe(false); // a soldier type on the civilian side
    expect(bloodAllowed(1, undefined, 0)).toBe(false); // no catalogue entry: unknown is not a soldier
  });
  it('is off at strength 0, whoever it is', () => {
    expect(bloodAllowed(0, 'kdf', 0)).toBe(false);
  });
  it('has figure centres only for soldier types (no civilian id is in the table)', () => {
    for (const id of Object.keys(BLOOD_FIGURES)) expect(id).not.toMatch(/civil/);
  });
});

describe('the shader patch', () => {
  it('anchors on chunks every standard material has, and survives a role-merged fragment (no map_fragment)', () => {
    const frag = 'void main() {\n#include <color_fragment>\n}';
    const out = patchBloodFragment(frag);
    expect(out).toContain('vRlRest');
    expect(out).toContain('uBloodNow');
    expect(patchBloodVertex('void main() {\n#include <begin_vertex>\n}')).toContain('vRlRest = position;');
  });
  it('throws, rather than silently drawing nothing, when three drops a chunk', () => {
    expect(() => patchBloodFragment('void main() {\n}')).toThrow(/color_fragment/);
  });
});
