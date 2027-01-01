/**
 * GH-3349 (the lead's ruling of 29 Dec 2026 on GH-3345: "Yes, swap them"): in an offline match against the computer that has no camp,
 * a Store special the player owns takes the place of the standard unit it resembles, and in KDF against KDF the computer makes the
 * same swaps after its level has left its units at home.
 *
 * Oracles are literals: the eight pairs, the KDF placed force in its own order, a room's roster size (39), and the mirror pin
 * `match-world.test.ts` holds for seed 20260727 (a match with no swap builds exactly that world).
 */
import { describe, expect, it } from 'vitest';
import { validateConfig, type MatchConfig } from '@lions/net';
import { buildMatchWorld, matchTick, type MatchWorld } from './match-world';
import { fieldedRequest, offlineConfig, COMPUTER_SEAT, HUMAN_SEAT, type OfflineRequest } from './offline-match';
import { offlineSwapsBySide, pickedOfflineSwaps, swapsAfterLevel, swapsRefusal, SWAP_PAIRS } from './offline-swaps';
import { scrubbedConfig } from './match-recorder';

/** `data/computer/swaps.json`, as a literal: special, then the unit whose place it takes. */
const PAIRS: readonly (readonly [string, string])[] = [
  ['mbt_lavi_camo', 'mbt_lavi'], ['heli_peten_gunship', 'heli_peten'], ['inf_grenadier', 'inf_squad'], ['at_nlos_team', 'at_team'],
  ['spg_long_range', 'mortar_team'], ['recon_zikit', 'jeep_shoded'], ['ugv_recon_dog', 'recon_drone'], ['demo_tzav', 'dozer_d9'],
];
const EIGHT = ['mbt_lavi_camo', 'heli_peten_gunship', 'inf_grenadier', 'at_nlos_team', 'spg_long_range', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav'];
/** The eight without the ambush tank: what a seat with no Lavi left can still make. */
const SEVEN = ['heli_peten_gunship', 'inf_grenadier', 'at_nlos_team', 'spg_long_range', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav'];
/** The twelve Store specials: the eight above, the cluster howitzer and the three medical units. */
const TWELVE = [...EIGHT, 'spg_cluster', 'inf_medic_squad', 'veh_ambulance', 'air_medevac_heli'];
/** The KDF placed force (`VERSUS_KDF`) in spawn order, as a literal: 15 bodies. */
const STANDARD = ['mbt_lavi', 'mbt_lavi', 'ifv_namer', 'ifv_namer', 'apc_eitan', 'inf_squad', 'inf_squad', 'inf_squad', 'at_team', 'mortar_team', 'jeep_shoded', 'recon_drone', 'dozer_d9', 'heli_peten', 'at_team'];
/** The same force with all eight swaps: each special where the FIRST placement of its partner stood. */
const SWAPPED = ['mbt_lavi_camo', 'mbt_lavi', 'ifv_namer', 'ifv_namer', 'apc_eitan', 'inf_grenadier', 'inf_squad', 'inf_squad', 'at_nlos_team', 'spg_long_range', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav', 'heli_peten_gunship', 'at_team'];
const ROOM_TYPES = 39;
const SEED = 20260727;
/** `match-world.test.ts`'s mirror pin for seed 20260727 on tel_marum, 200 ticks. */
const TEL_MARUM_MIRROR_PIN = 3967566699;

const REQ: OfflineRequest = { map: 'tel_marum', matchup: 'mirror', callsign: 'Ari', computerName: 'Computer', build: 'test+0', seed: SEED };
const ALL = { owned: TWELVE, swaps: TWELVE };

const force = (w: MatchWorld, side: 0 | 1): string[] => w.bySide[side].map((i) => w.sim.unitTypes[w.sim.state.typeIdx[i]].id);
/** GH-3508: a match against the computer also starts each KDF force with a medic team, which a room does not. This takes the medics
 *  out of a config, so that what is asserted here is asserted against the same literals as before (`offline-medic.test.ts` is
 *  the medic's own test). */
const noMedic = (c: MatchConfig): MatchConfig => ({ ...c, seats: c.seats.map((s) => ({ ...s, medic: undefined })) as MatchConfig['seats'] });
/** The medic team stands after its force (GH-3508). */
const withMedic = (f: readonly string[]): string[] => [...f, 'inf_medic_squad'];
const run = (w: MatchWorld, n: number): void => {
  for (let i = 0; i < n; i++) matchTick(w);
};
/** `c` with one seat's fields replaced, NOT passed through `validateConfig`: a hand-edited or stored config. */
const edited = (c: MatchConfig, seat: 0 | 1, extra: Record<string, unknown>, top: Record<string, unknown> = {}): MatchConfig =>
  ({ ...c, ...top, seats: c.seats.map((s) => (s.seat === seat ? { ...s, ...extra } : s)) }) as unknown as MatchConfig;

describe('the pairs', () => {
  it('are the eight of the data file, in its order', () => {
    expect(SWAP_PAIRS).toEqual(PAIRS);
  });
  it('a player fields what they own AND picked, if it has a partner, in the table order', () => {
    expect(pickedOfflineSwaps(['spg_cluster', 'demo_tzav', 'mbt_lavi_camo', 'inf_medic_squad', 'mbt_lavi'], ['demo_tzav', 'mbt_lavi_camo', 'spg_cluster', 'recon_zikit', 'mbt_lavi'])).toEqual(['mbt_lavi_camo', 'demo_tzav']);
    expect(pickedOfflineSwaps(TWELVE, TWELVE)).toEqual(EIGHT);
    expect(pickedOfflineSwaps(TWELVE, [])).toEqual([]);
    expect(pickedOfflineSwaps([], TWELVE)).toEqual([]);
  });
  it('a level that leaves both Lavis at home leaves no place for the ambush tank; one Lavi left is enough', () => {
    expect(swapsAfterLevel(EIGHT, undefined)).toEqual(EIGHT);
    expect(swapsAfterLevel(EIGHT, { mbt_lavi: 1 })).toEqual(EIGHT);
    expect(swapsAfterLevel(EIGHT, { mbt_lavi: 2 })).toEqual(SEVEN);
    expect(swapsAfterLevel(EIGHT, { mortar_team: 1, heli_peten: 4 })).toEqual(['mbt_lavi_camo', 'inf_grenadier', 'at_nlos_team', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav']);
    expect(swapsAfterLevel(['spg_cluster'], undefined)).toEqual([]);
  });
});

describe('offlineConfig writes the swaps where the match has no camp, and nowhere else', () => {
  const swapsOf = (c: MatchConfig): (string[] | undefined)[] => c.seats.map((s) => s.swaps);

  it('KDF against KDF: the player fields the eight, and the computer makes the same swaps', () => {
    const c = offlineConfig({ ...REQ, ...ALL });
    expect(swapsOf(c)).toEqual([EIGHT, EIGHT]);
    expect(c.seats.map((s) => s.unlocks)).toEqual([[], []]);
  });
  it('the level leaves its units at home first: Easy has no Lavi, so its computer fields no ambush tank', () => {
    const easy = offlineConfig({ ...REQ, ...ALL, level: 'easy' });
    expect(easy.seats[COMPUTER_SEAT].withhold).toEqual({ mbt_lavi: 2 });
    expect(swapsOf(easy)).toEqual([EIGHT, SEVEN]);
    expect(swapsOf(offlineConfig({ ...REQ, ...ALL, level: 'medium' }))).toEqual([EIGHT, EIGHT]);
    expect(swapsOf(offlineConfig({ ...REQ, ...ALL, level: 'hard' }))).toEqual([EIGHT, EIGHT]);
    // A player who picks the ambush tank alone against Easy: the computer makes no swap, and carries no list at all.
    const lone = offlineConfig({ ...REQ, owned: TWELVE, swaps: ['mbt_lavi_camo'], level: 'easy' });
    expect(swapsOf(lone)).toEqual([['mbt_lavi_camo'], undefined]);
    expect('swaps' in lone.seats[COMPUTER_SEAT]).toBe(false);
  });
  it('every goal mode, and KDF against Sarim to a goal, where the Sarim computer swaps nothing', () => {
    expect(swapsOf(offlineConfig({ ...REQ, ...ALL, winMode: 'points' }))).toEqual([EIGHT, EIGHT]);
    expect(swapsOf(offlineConfig({ ...REQ, ...ALL, map: 'wadi_tarfan', winMode: 'flag' }))).toEqual([EIGHT, EIGHT]);
    expect(swapsOf(offlineConfig({ ...REQ, ...ALL, map: 'wadi_tarfan', winMode: 'camp' }))).toEqual([EIGHT, EIGHT]);
    expect(swapsOf(offlineConfig({ ...REQ, ...ALL, map: 'wadi_tarfan', matchup: 'kdf', winMode: 'camp' }))).toEqual([EIGHT, undefined]);
  });
  it('nothing reaches a player yet: with no pick the config is the one it always was, whatever the player owns', () => {
    for (const r of [REQ, { ...REQ, level: 'easy' as const }, { ...REQ, map: 'wadi_tarfan', matchup: 'kdf' as const, winMode: 'camp' as const }]) {
      const plain = JSON.stringify(offlineConfig(r));
      expect(JSON.stringify(offlineConfig({ ...r, owned: TWELVE }))).toBe(plain);
      expect(JSON.stringify(offlineConfig({ ...r, swaps: TWELVE }))).toBe(plain);
      expect(JSON.stringify(offlineConfig({ ...r, owned: TWELVE, swaps: [] }))).toBe(plain);
      // Picked but not owned, and owned but with no partner.
      expect(JSON.stringify(offlineConfig({ ...r, owned: ['mbt_lavi'], swaps: TWELVE }))).toBe(plain);
      expect(JSON.stringify(offlineConfig({ ...r, owned: TWELVE, swaps: ['spg_cluster', 'inf_medic_squad', 'veh_ambulance', 'air_medevac_heli'] }))).toBe(plain);
    }
  });
  it('the kind that is open today stays as it is: with a camp, the camp menu and no swap', () => {
    const eco = offlineConfig({ ...REQ, matchup: 'kdf', ...ALL });
    expect(swapsOf(eco)).toEqual([undefined, undefined]);
    expect(JSON.stringify(eco)).toBe(JSON.stringify(offlineConfig({ ...REQ, matchup: 'kdf', owned: TWELVE })));
    expect(eco.seats[HUMAN_SEAT].unlocks).toHaveLength(12);
  });
  it('a player on Sarim fields the standard kit, with a camp or without', () => {
    for (const r of [{ ...REQ, matchup: 'sarim' as const }, { ...REQ, map: 'wadi_tarfan', matchup: 'sarim' as const, winMode: 'camp' as const }]) {
      expect(JSON.stringify(offlineConfig({ ...r, ...ALL }))).toBe(JSON.stringify(offlineConfig(r)));
    }
  });
});

describe('a config whose swaps cannot be fielded is refused', () => {
  const hard = offlineConfig({ ...REQ, ...ALL });
  const easy = offlineConfig({ ...REQ, ...ALL, level: 'easy' });
  const camp = offlineConfig({ ...REQ, ...ALL, map: 'wadi_tarfan', matchup: 'kdf', winMode: 'camp' });

  it('what offlineConfig writes is not', () => {
    for (const c of [hard, easy, camp, offlineConfig(REQ), offlineConfig({ ...REQ, matchup: 'kdf', ...ALL })]) expect(swapsRefusal(c)).toBeNull();
  });
  it('a unit with no partner: the cluster howitzer and the three medical units stay on the camp menu only', () => {
    for (const id of ['spg_cluster', 'inf_medic_squad', 'veh_ambulance', 'air_medevac_heli', 'mbt_lavi', 'no_such_unit']) {
      expect(swapsRefusal(edited(camp, 0, { swaps: [id] })), id).toBe(`seat 0: ${id} has no partner to take the place of`);
      expect(swapsRefusal(edited(camp, 0, { swaps: ['demo_tzav', id] })), id).toBe(`seat 0: ${id} has no partner to take the place of`);
    }
  });
  it('a partner the level left at home', () => {
    expect(swapsRefusal(edited(easy, 1, { swaps: EIGHT }))).toBe('seat 1: mbt_lavi_camo takes the place of mbt_lavi, which this seat left at home');
    // Medium leaves one Lavi at home and one in the force: the swap stands.
    expect(swapsRefusal(offlineConfig({ ...REQ, ...ALL, level: 'medium' }))).toBeNull();
  });
  it('a computer that makes fewer swaps than the player, or none', () => {
    const same = 'seat 1: the computer makes the same swaps as the player, less those whose partner its level left at home';
    expect(swapsRefusal(edited(hard, 1, { swaps: SEVEN }))).toBe(same);
    expect(swapsRefusal(edited(hard, 1, { swaps: undefined }))).toBe(same);
    expect(swapsRefusal(edited(easy, 1, { swaps: ['demo_tzav'] }))).toBe(same);
  });
  it('a room, a match with a camp, a Sarim seat: the net rule, read again here for a config that skipped the validator', () => {
    const where = (seat: number): string => `seat ${seat}: a swap is only for a KDF seat in an offline match against the computer that has no camp`;
    expect(swapsRefusal(edited(hard, 0, {}, { code: 'ABCDEF', matchId: 'm1' }))).toBe(where(0));
    expect(swapsRefusal(edited(offlineConfig({ ...REQ, matchup: 'kdf' }), 0, { swaps: ['demo_tzav'] }))).toBe(where(0));
    expect(swapsRefusal(edited(offlineConfig({ ...REQ, matchup: 'sarim', map: 'wadi_tarfan', winMode: 'camp' }), 0, { swaps: ['demo_tzav'] }))).toBe(where(0));
    expect(swapsRefusal(edited(camp, 1, { swaps: ['demo_tzav'] }))).toBe(where(1));
  });
  it('a list that is empty, repeats a unit or is no list', () => {
    for (const bad of [[], ['demo_tzav', 'demo_tzav'], 'demo_tzav', null]) expect(swapsRefusal(edited(camp, 0, { swaps: bad })), JSON.stringify(bad)).toBe('seat 0: its swaps are not a list of distinct units');
  });
  it('the world is never built from one: buildMatchWorld throws, and so does the read the world uses', () => {
    const bad = edited(easy, 1, { swaps: EIGHT });
    expect(() => offlineSwapsBySide(bad)).toThrow('offline swaps: seat 1: mbt_lavi_camo takes the place of mbt_lavi, which this seat left at home');
    expect(() => buildMatchWorld(bad)).toThrow('offline swaps: seat 1: mbt_lavi_camo takes the place of mbt_lavi, which this seat left at home');
    expect(() => buildMatchWorld(edited(hard, 0, {}, { code: 'ABCDEF', matchId: 'm1' }))).toThrow('offline swaps: seat 0: a swap is only for a KDF seat');
  });
});

describe('the world a swap builds', () => {
  it('with no swap it is today\'s, byte for byte: the same types, the standard force, the mirror pin', () => {
    const w = buildMatchWorld(noMedic(offlineConfig({ ...REQ, owned: TWELVE })));
    expect(w.swapsBySide).toEqual([[], []]);
    expect(w.sim.unitTypes).toHaveLength(ROOM_TYPES);
    expect([force(w, 0), force(w, 1)]).toEqual([STANDARD, STANDARD]);
    for (let i = 0; i < 200; i++) w.sim.tick();
    expect(w.sim.hash()).toBe(TEL_MARUM_MIRROR_PIN);
  });
  it('each special stands in its partner\'s place in the order; the force is still 15 bodies a side, and the medic', () => {
    const plain = buildMatchWorld(offlineConfig(REQ));
    const w = buildMatchWorld(offlineConfig({ ...REQ, ...ALL }));
    expect(w.swapsBySide).toEqual([PAIRS, PAIRS]);
    expect([force(w, 0), force(w, 1)]).toEqual([withMedic(SWAPPED), withMedic(SWAPPED)]);
    // Entity ids are the standard world's: the friendly end's 15, then the other end's, then the two medics.
    expect(w.bySide).toEqual(plain.bySide);
    // The roster a room registers is untouched, index for index; the five swapped-in types a room holds back are appended.
    const ids = (x: MatchWorld): string[] => x.sim.unitTypes.map((t) => t.id);
    expect(ids(w).slice(0, ROOM_TYPES)).toEqual(ids(plain));
    expect(ids(w).slice(ROOM_TYPES).sort()).toEqual(['at_nlos_team', 'demo_tzav', 'mbt_lavi_camo', 'spg_long_range', 'ugv_recon_dog']);
    // A goal match has no runtime menu to join, and a mirror none at all.
    expect(w.specialsBySide).toEqual([[], []]);
  });
  it('against Easy the computer has 13 bodies, no Lavi and no ambush tank; the player has all 15 and theirs', () => {
    const w = buildMatchWorld(offlineConfig({ ...REQ, ...ALL, level: 'easy' }));
    expect(force(w, 0)).toEqual(withMedic(SWAPPED));
    expect(force(w, 1)).toEqual(withMedic(['ifv_namer', 'ifv_namer', 'apc_eitan', 'inf_grenadier', 'inf_squad', 'inf_squad', 'at_nlos_team', 'spg_long_range', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav', 'heli_peten_gunship', 'at_team']));
  });
  it('against Medium the computer\'s one Lavi left becomes the ambush tank', () => {
    const w = buildMatchWorld(offlineConfig({ ...REQ, ...ALL, level: 'medium' }));
    expect(force(w, 1)).toEqual(withMedic(SWAPPED.filter((_, i) => i !== 1)));
  });
  it('KDF against Sarim to a goal: the player swaps, Sarim fields its own force unchanged', () => {
    const r = { ...REQ, map: 'wadi_tarfan', matchup: 'kdf' as const, winMode: 'camp' as const };
    const plain = buildMatchWorld(offlineConfig(r));
    const w = buildMatchWorld(offlineConfig({ ...r, ...ALL }));
    const kdf = w.factions[0] === 'kdf' ? 0 : 1;
    const sarim = kdf === 0 ? 1 : 0;
    expect(force(w, kdf)).toEqual(withMedic(SWAPPED));
    expect(force(w, sarim)).toEqual(force(plain, sarim));
    expect(w.swapsBySide[sarim]).toEqual([]);
  });
  it('a picked subset swaps only what it names', () => {
    const w = buildMatchWorld(offlineConfig({ ...REQ, owned: TWELVE, swaps: ['demo_tzav', 'spg_long_range'] }));
    const want = STANDARD.map((id) => (id === 'mortar_team' ? 'spg_long_range' : id === 'dozer_d9' ? 'demo_tzav' : id));
    expect([force(w, 0), force(w, 1)]).toEqual([withMedic(want), withMedic(want)]);
  });
  it('the order a config lists its swaps in changes nothing: the same pairs, the same world', () => {
    const c = offlineConfig({ ...REQ, ...ALL });
    const reversed = validateConfig(JSON.parse(JSON.stringify(edited(edited(c, 0, { swaps: [...EIGHT].reverse() }), 1, { swaps: [...EIGHT].reverse() }))));
    if (reversed === null) throw new Error('the reversed config does not validate');
    expect(offlineSwapsBySide(reversed)).toEqual([PAIRS, PAIRS]);
    const a = buildMatchWorld(c);
    const b = buildMatchWorld(reversed);
    run(a, 100);
    run(b, 100);
    expect(b.sim.hash()).toBe(a.sim.hash());
  });
  it('it plays, and a replay of it rebuilds the same world: the scrubbed config keeps the offline word and the swaps', () => {
    const c = offlineConfig({ ...REQ, ...ALL, level: 'easy' });
    const scrubbed = scrubbedConfig(c);
    expect([scrubbed.matchId, scrubbed.code]).toEqual(['OFFLINE', 'OFFLINE']);
    const back = validateConfig(JSON.parse(JSON.stringify(scrubbed)));
    if (back === null) throw new Error('the scrubbed config does not validate');
    expect(back.seats.map((s) => s.swaps)).toEqual([EIGHT, SEVEN]);
    const a = buildMatchWorld(c);
    const b = buildMatchWorld(back);
    run(a, 200);
    run(b, 200);
    expect(b.sim.hash()).toBe(a.sim.hash());
    // And it is a different world from the one with no swap.
    const plain = buildMatchWorld(offlineConfig({ ...REQ, level: 'easy' }));
    run(plain, 200);
    expect(a.sim.hash()).not.toBe(plain.sim.hash());
    // With no swap and no medic the scrubbed words are what they always were.
    expect([scrubbedConfig(noMedic(offlineConfig(REQ))).matchId, scrubbedConfig(noMedic(offlineConfig(REQ))).code]).toEqual(['replay', 'REPLAY']);
  });
});

describe('the shell', () => {
  it("main.ts's mesh roster takes the world's swaps, so a swapped-in unit has its mesh at boot", async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const main = readFileSync(join(__dirname, '../main.ts'), 'utf8');
    expect(main).toMatch(/versusUnitTypes\(versusFactions, versusWorld\?\.swapsBySide, versusWorld\?\.medicBySide\)/);
  });
  it("GH-3350: playComputer turns the screen's ticks into the request through fieldedRequest, with the ACCOUNT's list, and writes neither field itself", async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const main = readFileSync(join(__dirname, '../main.ts'), 'utf8');
    const from = main.indexOf('playComputer: async ({ specials, ...req }) => {');
    expect(from).toBeGreaterThan(0);
    const play = main.slice(from, main.indexOf('discardComputer: () => dropOffline()'));
    expect(play).toContain('...fieldedRequest(accountState().boughtUnits, specials),');
    expect(play).not.toMatch(/\bowned:/);
    expect(play).not.toMatch(/\bswaps:/);
    // Both doors are handed the same account list to draw from.
    expect(main.match(/ownedUnits: \(\) => accountState\(\)\.boughtUnits,/g)).toHaveLength(1);
    expect(main).toContain('ownedUnits: versusDeps.ownedUnits,');
  });
});

describe('fieldedRequest: a setup screen\'s ticks become a request (GH-3350)', () => {
  const BOUGHT = new Set(['mbt_lavi_camo', 'demo_tzav', 'spg_cluster', 'mbt_lavi']);
  it('the ticked ids the account owns, as both the camp-menu list and the swap list', () => {
    expect(fieldedRequest(BOUGHT, ['demo_tzav', 'spg_cluster'])).toEqual({ owned: ['demo_tzav', 'spg_cluster'], swaps: ['demo_tzav', 'spg_cluster'] });
    expect(fieldedRequest(BOUGHT, [])).toEqual({ owned: [], swaps: [] });
  });
  it('a screen cannot grant a unit: a ticked id the account does not own is dropped', () => {
    expect(fieldedRequest(BOUGHT, ['heli_peten_gunship', 'demo_tzav'])).toEqual({ owned: ['demo_tzav'], swaps: ['demo_tzav'] });
    expect(fieldedRequest([], ['demo_tzav'])).toEqual({ owned: [], swaps: [] });
  });
  it('a caller with no tick list is the request it always was: everything owned, and no swap', () => {
    const r = fieldedRequest(BOUGHT, undefined);
    expect([...(r.owned ?? [])].sort()).toEqual(['demo_tzav', 'mbt_lavi', 'mbt_lavi_camo', 'spg_cluster']);
    expect('swaps' in r).toBe(false);
  });
  it('through to the world: an unticked special is not fielded, a ticked one is, and one never bought is not, in both kinds of match', () => {
    const ticks = ['demo_tzav', 'heli_peten_gunship', 'spg_cluster'];
    // No camp: demo_tzav swaps in; mbt_lavi_camo, owned and unticked, does not; heli_peten_gunship, ticked and not owned, does not.
    const mirror = offlineConfig({ ...REQ, ...fieldedRequest(BOUGHT, ticks) });
    expect(mirror.seats[0].swaps).toEqual(['demo_tzav']);
    expect(mirror.seats[1].swaps).toEqual(['demo_tzav']);
    expect(mirror.seats[0].unlocks).toEqual([]);
    expect(buildMatchWorld(mirror).swapsBySide).toEqual([[['demo_tzav', 'dozer_d9']], [['demo_tzav', 'dozer_d9']]]);
    // A camp: the two ticked and owned join the menu, and nothing swaps.
    const camp = offlineConfig({ ...REQ, map: 'tel_marum', matchup: 'kdf', ...fieldedRequest(BOUGHT, ticks) });
    expect([...camp.seats[0].unlocks].sort()).toEqual(['demo_tzav', 'spg_cluster']);
    expect(camp.seats[0].swaps).toBeUndefined();
    expect(camp.seats[1].swaps).toBeUndefined();
  });
});
