// GH-3305: what a doctrine card says, held to what the built match then charges, and each "You give up" sentence held to
// the units its pick takes away, in every language.
import { describe, expect, it } from 'vitest';
import { DOCTRINE_IDS, validateConfig, type MatchConfig } from '@lions/net';
import { resolvedDoctrineOf } from './doctrine-prepass';
import { doctrineCards, doctrineName, type DoctrineCard } from './doctrine-card';
import { economyStreamConfig } from './net/economy-stream.test-helper';
import { buildMatchWorld, matchUnitInfo } from './net/match-world';
import en from './i18n/en.json';
import de from './i18n/de.json';
import fr from './i18n/fr.json';
import es from './i18n/es-ES.json';
import ru from './i18n/ru.json';

const FACTIONS = ['kdf', 'sarim'] as const;

const worldWith = (kdf: string | undefined, sarim: string | undefined) => {
  const c = economyStreamConfig();
  // By FACTION: this fixture's seat 0 is Sarim.
  const config: MatchConfig | null = validateConfig(
    { ...c, seats: c.seats.map((s) => ({ ...s, doctrine: s.faction === 'kdf' ? kdf : sarim })) },
    true,
  );
  if (config === null) throw new Error('the fixture does not validate');
  return buildMatchWorld(config);
};

describe('the cards a faction is offered', () => {
  it('are its three picks, in the order of the approved mock', () => {
    expect(doctrineCards('kdf').map((c) => c.id)).toEqual(['kdf_armour', 'kdf_airmobile', 'kdf_urban']);
    expect(doctrineCards('sarim').map((c) => c.id)).toEqual(['sarim_standoff', 'sarim_raid', 'sarim_militia']);
    for (const f of FACTIONS) expect(doctrineCards(f).map((c) => c.id).sort()).toEqual([...DOCTRINE_IDS[f]].sort());
  });

  it('a pick has its approved name, and no pick has none', () => {
    expect(doctrineName('sarim_raid')).toBe('Raid');
    expect(doctrineName(null)).toBeUndefined();
  });

  // The literal oracle: one card, typed from the mock the lead picked.
  it('KDF Armour reads as the mock does', () => {
    const c = doctrineCards('kdf')[0];
    expect(c.givesUp).toEqual(['heli_peten', 'jeep_shoded', 'yahalom_squad']);
    expect(c.gets).toEqual([{ unit: 'apc_kipod', logistics: 562 }]);
    expect(c.prices).toEqual([
      { unit: 'at_team', was: 236, now: 245 },
      { unit: 'ifv_namer', was: 630, now: 605 },
      { unit: 'inf_squad', was: 292, now: 308 },
      { unit: 'mbt_lavi', was: 906, now: 860 },
    ]);
    expect(c.limit).toEqual({ was: 40, now: 42 });
  });

  describe.each([0, 1, 2])('against what the build menu charges, pairing %i', (i) => {
    const cards = [doctrineCards('kdf')[i], doctrineCards('sarim')[i]] as const;
    const picked = worldWith(cards[0].id, cards[1].id);
    const base = worldWith(undefined, undefined);
    const charged = matchUnitInfo(picked);
    const before = matchUnitInfo(base);

    it.each([0, 1] as const)('side %i: the menu, every price and the unit limit', (side) => {
      const c: DoctrineCard = cards[side];
      const menu = picked.doctrineBySide[side].menu;
      const baseMenu = base.doctrineBySide[side].menu;
      expect([...c.givesUp].sort()).toEqual(baseMenu.filter((u) => !menu.includes(u)).sort());
      expect(c.gets.map((g) => g.unit)).toEqual(menu.filter((u) => !baseMenu.includes(u)));
      for (const g of c.gets) expect(charged(g.unit, side)?.logistics, g.unit).toBe(g.logistics);
      // Every unit kept: the card names a price change exactly where the menu charges a different price.
      for (const u of menu.filter((m) => baseMenu.includes(m))) {
        const was = before(u, side)!.logistics;
        const now = charged(u, side)!.logistics;
        expect(c.prices.find((p) => p.unit === u), u).toEqual(was === now ? undefined : { unit: u, was, now });
      }
      expect(c.prices.filter((p) => !menu.includes(p.unit))).toEqual([]);
      for (const u of c.givesUp) expect(charged(u, side), u).toBeNull();
      expect(c.limit).toEqual({ was: base.doctrineBySide[side].popCap, now: picked.doctrineBySide[side].popCap });
      // ...and it is the cap the running match counts to, which the dock's unit count shows.
      expect(picked.runtime?.populationView(side)?.cap).toBe(c.limit.now);
    });
  });
});

// The words that name each unit in a "You give up" sentence, typed here per language: a translated sentence declines its
// unit names, so these are stems, not the units' own names.
const STEMS: Record<string, Record<string, string>> = {
  en: { mbt_lavi: 'Lavi', ifv_namer: 'Namer', apc_eitan: 'Eitan', inf_squad: 'Rifle', at_team: 'Spike', mortar_team: 'Mortar', jeep_shoded: 'Shoded', recon_drone: 'Drone', dozer_d9: 'D9', heli_peten: 'Peten', yahalom_squad: 'Yahalom', inf_medic_squad: 'Medic', sarim_rifles: 'Sarim Rifles', atgm_cell: 'ATGM', gun_truck: 'AA Gun Truck', manpad_team: 'MANPAD', rocket_battery: 'Rocket Battery', recoilless_team: 'Recoilless' },
  de: { jeep_shoded: 'Shoded', yahalom_squad: 'Yahalom', heli_peten: 'Peten', mbt_lavi: 'Lavi', dozer_d9: 'D9', ifv_namer: 'Namer', gun_truck: 'Flak-Lkw', rocket_battery: 'Raketenbatterie', atgm_cell: 'ATGM', manpad_team: 'MANPAD' },
  fr: { jeep_shoded: 'Shoded', yahalom_squad: 'Yahalom', heli_peten: 'Peten', mbt_lavi: 'Lavi', dozer_d9: 'D9', ifv_namer: 'Namer', gun_truck: 'camion antiaérien', rocket_battery: 'batterie de roquettes', atgm_cell: 'ATGM', manpad_team: 'MANPAD' },
  'es-ES': { jeep_shoded: 'Shoded', yahalom_squad: 'Yahalom', heli_peten: 'Peten', mbt_lavi: 'Lavi', dozer_d9: 'D9', ifv_namer: 'Namer', gun_truck: 'camión antiaéreo', rocket_battery: 'batería de cohetes', atgm_cell: 'ATGM', manpad_team: 'MANPAD' },
  ru: { jeep_shoded: 'Shoded', yahalom_squad: 'Yahalom', heli_peten: 'Peten', mbt_lavi: 'Lavi', dozer_d9: 'D9', ifv_namer: 'Namer', gun_truck: 'зенитного грузовика', rocket_battery: 'ракетной батареи', atgm_cell: 'ПТРК', manpad_team: 'ПЗРК' },
};
const CATALOGUES: Record<string, Record<string, string>> = { en, de, fr, 'es-ES': es, ru };

describe.each(Object.keys(CATALOGUES))('the "You give up" sentence in %s', (lang) => {
  it.each(FACTIONS.flatMap((f) => doctrineCards(f).map((c) => [c.id, f, c] as const)))('%s names what it takes away, and nothing else', (_id, faction, card) => {
    const sentence = CATALOGUES[lang][card.givesUpKey].toLowerCase();
    for (const unit of card.givesUp) {
      expect(STEMS[lang][unit], `${lang} has no stem for ${unit}`).toBeDefined();
      expect(sentence).toContain(STEMS[lang][unit].toLowerCase());
    }
    for (const unit of resolvedDoctrineOf(faction, null).menu) {
      const stem = STEMS[lang][unit];
      if (card.givesUp.includes(unit) || stem === undefined) continue;
      expect(sentence).not.toContain(stem.toLowerCase());
    }
  });
});
