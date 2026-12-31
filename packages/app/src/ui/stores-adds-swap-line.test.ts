// @vitest-environment jsdom
//
// GH-3350: the Stores' "Where you can use it" line for a special. One with a partner names the standard unit it replaces in a
// skirmish with no camp; one with none keeps the camp-menu line. Read off the drawn panel, against literal text.
import { describe, expect, it } from 'vitest';
import { buildAddsPanel } from './stores-adds-view';
import type { StoreInput } from './stores-model';

const store: StoreInput = { units: [], ledger: {}, credits: 0, owned: {} };
const panelText = (id: string): string => buildAddsPanel(id, store, () => undefined, 'p', 'h')?.textContent ?? '';

describe('the Stores line for a special in skirmish (GH-3350)', () => {
  it('a special with a partner: on the camp menu, or in place of its standard unit where there is no camp', () => {
    expect(panelText('spg_long_range')).toContain('Also in skirmish when you play KDF against the computer: on your camp menu, or in place of the 60mm Mortar Team where there is no camp. Never in a room');
    expect(panelText('demo_tzav')).toContain('or in place of the D9 Dov where there is no camp');
    expect(panelText('spg_long_range')).not.toContain('Also on your camp menu when you play KDF against the computer in skirmish, to annihilation, never in a room');
  });
  it('a special with no partner keeps the camp-menu line, and names no unit to replace', () => {
    expect(panelText('spg_cluster')).toContain('Also on your camp menu when you play KDF against the computer in skirmish, to annihilation, never in a room');
    expect(panelText('spg_cluster')).not.toContain('in place of');
  });
});
