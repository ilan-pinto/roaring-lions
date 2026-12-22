// GH-2409: the test skirmish-model.ts's header promises. Every fair versus ground reaches the Skirmish screen, once, in
// order, with every pairing it plays, and a ground the open-cells table does not list is shown closed, never dropped.
// The grounds and their pairings are literals read off packages/net/src/config.ts (VERSUS_FAIR_MAPS and
// FACTION_MATCHUP_MAPS), not computed by the module under test.
import { VERSUS_FAIR_MAPS } from '@lions/net';
import { describe, expect, it } from 'vitest';
import { computerSeatOpen } from '../net/computer/open-cells';
import { skirmishMaps } from './skirmish-model';

/** Grounds that play both factions and the mirror (FACTION_MATCHUP_MAPS). */
const FACTION_GROUNDS = ['tel_marum', 'wadi_tarfan', 'wadi_tarfan_l'];
/** Grounds that play the mirror only. */
const MIRROR_GROUNDS = ['beit_sahwan_outskirts', 'milh_flats', 'rujm_sawda', 'milh_flats_l', 'long_crest'];

const fair = (): { id: string; label: string }[] => VERSUS_FAIR_MAPS.map((id) => ({ id, label: `Label ${id}` }));

describe('skirmishMaps', () => {
  it('lists every fair ground once, in the order it is handed, with its label', () => {
    const out = skirmishMaps(fair());
    expect(out.map((m) => m.id)).toEqual([...VERSUS_FAIR_MAPS]);
    expect(out.map((m) => m.label)).toEqual(VERSUS_FAIR_MAPS.map((id) => `Label ${id}`));
    // The literal lists below cover every fair ground, so a new ground has to be placed in one of them.
    expect([...VERSUS_FAIR_MAPS].sort()).toEqual([...FACTION_GROUNDS, ...MIRROR_GROUNDS].sort());
  });

  it('gives a faction ground kdf, sarim and the mirror, in that order', () => {
    const out = skirmishMaps(fair());
    for (const id of FACTION_GROUNDS) {
      expect(out.find((m) => m.id === id)?.options.map((o) => o.matchup), id).toEqual(['kdf', 'sarim', 'mirror']);
    }
  });

  it('gives a mirror-only ground the mirror alone', () => {
    const out = skirmishMaps(fair());
    for (const id of MIRROR_GROUNDS) {
      expect(out.find((m) => m.id === id)?.options.map((o) => o.matchup), id).toEqual(['mirror']);
    }
  });

  it('marks each pairing open exactly when the commander seats it in annihilation', () => {
    for (const m of skirmishMaps(fair())) {
      for (const o of m.options) expect(o.open, `${m.id} ${o.matchup}`).toBe(computerSeatOpen(m.id, o.matchup, null));
    }
  });

  it('opens the cells the table has held for weeks', () => {
    // Pinned as literals. The Long Crest's mirror cell is deliberately not pinned: an open PR may change it.
    const out = skirmishMaps(fair());
    const opens = (id: string) => out.find((m) => m.id === id)?.options.map((o) => [o.matchup, o.open]);
    expect(opens('tel_marum')).toEqual([['kdf', true], ['sarim', true], ['mirror', true]]);
    expect(opens('wadi_tarfan')).toEqual([['kdf', true], ['sarim', true], ['mirror', true]]);
    expect(opens('wadi_tarfan_l')).toEqual([['kdf', true], ['sarim', true], ['mirror', true]]);
    expect(opens('beit_sahwan_outskirts')).toEqual([['mirror', true]]);
  });

  it('still lists a ground the open-cells table does not know, closed', () => {
    expect(skirmishMaps([{ id: 'no_such_ground', label: 'Nowhere' }])).toEqual([
      { id: 'no_such_ground', label: 'Nowhere', options: [{ matchup: 'mirror', open: false }] },
    ]);
    expect(skirmishMaps([])).toEqual([]);
  });
});
