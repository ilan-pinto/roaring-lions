// GH-2349: `toCoinAsk` and `creditFacts`, the two converters of the account wire. Oracles are literal objects, compared
// with toStrictEqual so an extra key (an `undefined` branch included) fails rather than being ignored.
import { describe, expect, it } from 'vitest';
import { creditFacts, toCoinAsk } from './account-wire';

describe('toCoinAsk', () => {
  it('maps a unit ask', () => {
    expect(toCoinAsk({ item: 'unit', unitId: 'mbt_lavi' })).toStrictEqual({ kind: 'unit', unitId: 'mbt_lavi' });
  });
  it('maps a tier ask with its branch', () => {
    expect(toCoinAsk({ item: 'tier', unitId: 'inf_squad', track: 'armour', tier: 2, branch: 1 })).toStrictEqual({
      kind: 'tier',
      unitId: 'inf_squad',
      track: 'armour',
      tier: 2,
      branch: 1,
    });
  });
  it('a tier ask with no branch carries no branch key at all, so a canonical digest cannot move', () => {
    const ask = toCoinAsk({ item: 'tier', unitId: 'inf_squad', track: 'armour', tier: 3 });
    expect(Object.hasOwn(ask, 'branch')).toBe(false);
    expect(ask).toStrictEqual({ kind: 'tier', unitId: 'inf_squad', track: 'armour', tier: 3 });
  });
});

describe('creditFacts', () => {
  it('copies its four fields by name, and nothing else', () => {
    const input = { carryingComplete: 1, fielded: 12, lost: 4, roe: 87, missionId: 'm_alpha' };
    expect(creditFacts(input)).toStrictEqual({ carrying: 1, fielded: 12, lost: 4, roe: 87 });
  });
});
