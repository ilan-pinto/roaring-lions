import { afterEach, describe, expect, it } from 'vitest';
import en from './i18n/en.json';
import { pseudo } from './i18n/pseudo';
import { setCatalogue } from './i18n/t';

import { missions } from '@lions/data/content';

import worldJson from '../../../data/campaign/world.json';
import commanderJson from '../../../data/campaign/commander.json';
import type { LedgerData, MissionJson } from '@lions/sim';
import {
  campaignRoe,
  campaignSummary,
  carryReaderOf,
  commanderForMission,
  continueTarget,
  nextOperation,
  hostagesAccount,
  hostagesLine,
  missionOpen,
  newlyUnlocked,
  nextMissionAfter,
  nextMissionOf,
  parseCommander,
  parseWorld,
  possibleStars,
  promotionAfter,
  regionForTown,
  regionProgress,
  regionStars,
  townLockedBecause,
  townProgress,
  townStars,
  villainPortrait,
  villainState,
  type CommanderData,
  type ParsedWorld,
} from './campaign';
import { EIN_QASAB_GATE, gatedWorldJson, ledgerBeforeNaharin } from './gated-town.fixture';
import { t } from './i18n/t';

const world = parseWorld(worldJson);
const marj = world.regions[0]!;
const sur = world.regions[1]!;
const beitSahwan = marj.towns[0]!;
const ALL_BS = beitSahwan.missions;
// The Marj's full roster, across all three towns (Beit Sahwan, Khan Rafid,
// Deir Amun) -- used wherever a test needs region-wide completion rather
// than one town's.
const ALL_MARJ = marj.towns.flatMap((t) => t.missions);
const commander = parseCommander(commanderJson);

describe('parseWorld', () => {
  it('maps snake_case authoring keys onto the runtime spelling', () => {
    // Moved with the Marj's completion (Khan Rafid + Deir Amun, design.md C3
    // / O-KR1): Sur now opens only once the whole Marj -- Beit Sahwan, Khan
    // Rafid and Deir Amun -- is finished, not two-thirds of it.
    expect(sur.unlock?.afterMission).toBe('bir_tarsha_5_subterranean');
  });

  it('keeps town positions as a fixed pair', () => {
    expect(beitSahwan.at).toHaveLength(2);
  });

  it('rejects a world whose regions are missing rather than yielding a half object', () => {
    expect(() => parseWorld({ id: 'x', name: 'x', art: 'a.svg' })).toThrow();
  });
});

describe('regionProgress', () => {
  it('is live with nothing done when the first region has no gate', () => {
    const p = regionProgress(marj, {});
    expect(p.status).toBe('live');
    expect(p.done).toBe(0);
    expect(p.lockedBecause).toBe(null);
  });

  it('counts completed missions across all of a region towns', () => {
    // The Marj is three towns now (Beit Sahwan, Khan Rafid, Deir Amun), so
    // the region's total is all eleven of their missions, not just Beit
    // Sahwan's five.
    const p = regionProgress(marj, { 'campaign.completed_missions': [ALL_BS[0]!] });
    expect(p.done).toBe(1);
    expect(p.total).toBe(ALL_MARJ.length);
  });

  it('is complete only when every mission of every town is done', () => {
    const p = regionProgress(marj, { 'campaign.completed_missions': [...ALL_MARJ] });
    expect(p.status).toBe('complete');
    expect(p.done).toBe(p.total);
  });

  it('is locked, and says why as a human sentence, while its gate is unmet', () => {
    // No missionName resolver: the neutral fallback, never the raw mission id
    // the sim's own unlockReason would print.
    const p = regionProgress(sur, {});
    expect(p.status).toBe('locked');
    expect(p.lockedBecause).toBe('Clear an earlier mission first');
    expect(p.lockedBecause).not.toContain('bir_tarsha_5_subterranean');
  });

  it('names the gating mission once a resolver can supply its title', () => {
    const p = regionProgress(sur, {}, (id) =>
      id === 'bir_tarsha_5_subterranean' ? 'Bir Tarsha V — Under the Fence' : undefined
    );
    expect(p.lockedBecause).toBe('Clear Bir Tarsha V — Under the Fence first');
  });

  it('opens once the gating mission is cleared', () => {
    const p = regionProgress(sur, { 'campaign.completed_missions': ['bir_tarsha_5_subterranean'] });
    expect(p.status).toBe('live');
    expect(p.lockedBecause).toBe(null);
  });

  it('reports an unlocked region with nothing authored as empty, not complete and not live', () => {
    // Every real town in world.json now carries missions -- Khan Rafid and
    // Deir Amun landed theirs alongside Sur's gate moving to
    // deir_amun_3_subterranean -- so this is a synthetic fixture rather than
    // a real town standing in for "unlocked region, one town, nothing
    // authored", the way nextMissionOf's equivalent case below is.
    //
    // It must not read as `live` either (#117): the card printed the badge
    // `live` directly above "no operations authored yet", and the badge is the
    // half a player acts on. `live` promises something to click; `empty` is
    // open ground with nothing on it. The un-clickable hover affordances that
    // made that promise worse are gated on the same distinction -- see
    // worldmap.test.ts.
    const marjWithOneEmptyTown = {
      ...marj,
      towns: [{ id: 'empty_town', name: 'Empty Town', at: [0, 0] as [number, number], missions: [] }],
    };
    const p = regionProgress(marjWithOneEmptyTown, {});
    expect(p.total).toBe(0);
    expect(p.status).toBe('empty');
    expect(p.lockedBecause).toBe(null);
  });

  it('ignores completed missions that belong to other regions', () => {
    const p = regionProgress(sur, { 'campaign.completed_missions': [...ALL_BS] });
    expect(p.done).toBe(0);
  });
});

describe('nextMissionOf', () => {
  it('is the first mission when nothing is done', () => {
    expect(nextMissionOf(beitSahwan, {})).toBe(ALL_BS[0]);
  });

  it('skips what is already complete, in authored order', () => {
    expect(nextMissionOf(beitSahwan, { 'campaign.completed_missions': [ALL_BS[0]!] })).toBe(ALL_BS[1]);
  });

  it('returns the first incomplete mission even when a later one was cleared out of order', () => {
    const done = { 'campaign.completed_missions': [ALL_BS[2]!] };
    expect(nextMissionOf(beitSahwan, done)).toBe(ALL_BS[0]);
  });

  it('is null for a finished town, which is how the map knows to stop offering it', () => {
    expect(nextMissionOf(beitSahwan, { 'campaign.completed_missions': [...ALL_BS] })).toBe(null);
  });

  it('is null for a town with no missions authored yet', () => {
    // Every real town in world.json now carries missions -- Khan Rafid and
    // Deir Amun (marj.towns[1] and marj.towns[2]) landed theirs -- so this is
    // a synthetic fixture rather than a real, still-empty town.
    expect(nextMissionOf({ id: 'empty_town', name: 'Empty Town', at: [0, 0], missions: [] }, {})).toBe(null);
  });
});

describe('nextMissionAfter', () => {
  it('resolves through the owning town for a mission that is on the map', () => {
    const done = { 'campaign.completed_missions': [ALL_BS[0]!, ALL_BS[1]!] };
    expect(nextMissionAfter(world, ALL_BS[1]!, done)).toBe(ALL_BS[2]);
  });

  it('hands off to the current front when no town owns the finished mission', () => {
    // beit_sahwan_0_tutorial is deliberately not listed under any town -- it teaches
    // the mouse, not the war -- so this exercises the fallback, not the owning-town path.
    expect(nextMissionAfter(world, 'beit_sahwan_0_tutorial', {})).toBe(ALL_BS[0]);
  });

  it('is undefined for the last mission of the last authored town, not a wrap-around', () => {
    const done = { 'campaign.completed_missions': [...ALL_BS] };
    expect(nextMissionAfter(world, ALL_BS[ALL_BS.length - 1]!, done)).toBeUndefined();
  });

  it('still returns the following mission when the ledger already records the one that just finished', () => {
    // This is the shape main.ts actually calls it with -- updatedLedger already has the
    // just-finished mission merged in before nextMissionAfter ever sees it.
    const done = { 'campaign.completed_missions': [ALL_BS[0]!] };
    expect(nextMissionAfter(world, ALL_BS[0]!, done)).toBe(ALL_BS[1]);
  });

  it('resolves through the owning town, not the fallback, when both are live and disagree', () => {
    // Synthetic, not world.json: in the real fixture, beit_sahwan is both the only
    // authored town and the current front, so the owning-town path and the fallback
    // always land on the same mission and no real input can tell them apart. This world
    // gives two live regions with different available missions, and lists the *other*
    // one (B) first, specifically so the two paths disagree -- if the owning-town lookup
    // were skipped, the fallback would reach B before it ever got to A.
    const synthetic: ParsedWorld = {
      id: 'synthetic',
      name: 'Synthetic Theatre',
      art: 'synthetic.svg',
      regions: [
        {
          id: 'region_b',
          name: 'Region B',
          faction: 'b-faction',
          doctrine: 'b-doctrine',
          towns: [{ id: 'town_b', name: 'Town B', at: [0, 0], missions: ['b1'] }],
        },
        {
          id: 'region_a',
          name: 'Region A',
          faction: 'a-faction',
          doctrine: 'a-doctrine',
          towns: [{ id: 'town_a', name: 'Town A', at: [0, 0], missions: ['a1', 'a2'] }],
        },
      ],
    };
    const ledger = { 'campaign.completed_missions': ['a1'] };
    expect(nextMissionAfter(synthetic, 'a1', ledger)).toBe('a2');
  });
});

describe('townProgress', () => {
  it('counts only its own missions', () => {
    const p = townProgress(beitSahwan, { 'campaign.completed_missions': [ALL_BS[0]!, 'unrelated'] });
    expect(p).toEqual({ done: 1, total: ALL_BS.length });
  });
});

describe('campaignRoe', () => {
  it('is null before any mission has been rated', () => {
    expect(campaignRoe({})).toBe(null);
  });

  it('averages the per-mission bests', () => {
    const r = campaignRoe({ 'roe.mission_ratings': { a: 40, b: 80 } });
    expect(r?.mean).toBe(60);
  });

  it('names the worst-rated mission, so a low average is explainable', () => {
    const r = campaignRoe({ 'roe.mission_ratings': { a: 40, b: 80 } });
    expect(r?.worst).toEqual(['a', 40]);
  });

  it('reports no worst mission when only one has been played', () => {
    expect(campaignRoe({ 'roe.mission_ratings': { a: 40 } })?.worst).toBe(null);
  });

  it('falls back to a legacy save with a bare cumulative rating and no map', () => {
    const r = campaignRoe({ 'roe.cumulative_rating': 64 } as LedgerData);
    expect(r?.mean).toBe(64);
    expect(r?.worst).toBe(null);
  });
});

describe('parseCommander', () => {
  it('reads Shai and Idit from the shipped commander.json', () => {
    // Both carry a `portrait` file name (Shai's and Idit's landed 2026-09-04);
    // exercised by the same `toEqual` this file used before the field existed.
    expect(commander.people.shai).toEqual({
      name: 'Shai Hammai',
      plate: 'Hammai',
      portrait: 'shai_hammai.png',
    });
    expect(commander.people.idit).toEqual({ name: 'Idit Zohar', plate: 'Zohar', portrait: 'idit_zohar.png' });
  });

  it('reads Gal Sela, who has a plate and no portrait yet (GH-2176)', () => {
    expect(commander.people.gal).toEqual({ name: 'Gal Sela', plate: 'Sela' });
    // A fixture without her still parses: the type keeps her optional.
    expect(parseCommander({ people: { shai: { name: 'S', plate: 'P' }, idit: { name: 'I', plate: 'Q' } }, ranks: [{ rank: 'R', stars: 1 }] }).people.gal).toBeUndefined();
  });

  it('carries an unresolved portrait file name through untouched -- resolving it to a URL is not this module\'s job', () => {
    expect(parseCommander(commanderJson).people.shai.portrait).toBe('shai_hammai.png');
    expect(parseCommander({ people: { shai: { name: 'S', plate: 'P' }, idit: { name: 'I', plate: 'Q' } }, ranks: [{ rank: 'R', stars: 1 }] }).people.shai.portrait).toBeUndefined();
  });

  it('maps the authoring spelling (until_mission) onto the runtime one (untilMission)', () => {
    // Moved with Khan Rafid / Deir Amun (design.md C4): the Captain's tenure
    // now runs through all six of those missions too, so the act boundary --
    // and the third star -- landed at deir_amun_3_subterranean rather than at
    // beit_sahwan_4_subterranean. Bir Tarsha, the Marj's fourth town (GH-1438), moved it on to bir_tarsha_5_subterranean.
    expect(commander.ranks[0]!.untilMission).toBe('bir_tarsha_5_subterranean');
    // The last entry is the default and carries no until_mission at all.
    expect(commander.ranks[commander.ranks.length - 1]!.untilMission).toBeUndefined();
  });

  it('rejects a commander object with no people or no ranks, rather than yielding a half object', () => {
    expect(() => parseCommander({ ranks: [] })).toThrow();
    expect(() => parseCommander({ people: { shai: {}, idit: {} } })).toThrow();
  });
});

describe('commanderForMission', () => {
  it('is Captain for every Beit Sahwan mission, including the tutorial and First Light', () => {
    // The tutorial (beit_sahwan_0_tutorial) is deliberately unlisted under
    // any town (`nextMissionAfter`'s own doc comment) -- this is the case
    // `missionPosition`'s id-prefix fallback exists for. First Light is
    // `beit_sahwan_breach`, ALL_BS[0], already in the list.
    for (const id of [...ALL_BS, 'beit_sahwan_0_tutorial']) {
      expect(commanderForMission(commander, world, id).rank).toBe('Captain');
    }
  });

  it('is Captain throughout Khan Rafid and Deir Amun -- the arc these six missions belong to', () => {
    // design.md D1/D2 and C4: the whole point of moving the Captain
    // until_mission to deir_amun_3_subterranean is that Shai is not promoted
    // mid-arc. Every one of the six missions, including the last, must still
    // read Captain.
    for (const id of [
      'khan_rafid_1_recon',
      'khan_rafid_2_foothold',
      'khan_rafid_3_clearance',
      'deir_amun_1_recon',
      'deir_amun_2_foothold',
      'deir_amun_3_subterranean',
    ]) {
      expect(commanderForMission(commander, world, id).rank).toBe('Captain');
    }
  });

  it('is Major at Tel Marum I', () => {
    expect(commanderForMission(commander, world, 'tel_marum_1_recon').rank).toBe('Major');
  });

  it('is Lieutenant Colonel at Wadi Halam I', () => {
    expect(commanderForMission(commander, world, 'wadi_halam_1_fords').rank).toBe('Lieutenant Colonel');
  });

  it('defaults to Colonel -- the last entry, which names no until_mission -- for an unknown mission id', () => {
    expect(commanderForMission(commander, world, 'not_a_real_mission').rank).toBe('Colonel');
  });

  it("resolves Shai's name, plate and stars from commander.json rather than a hard-coded constant", () => {
    const r = commanderForMission(commander, world, 'beit_sahwan_breach');
    expect(r).toEqual({ name: 'Shai Hammai', plate: 'Hammai', rank: 'Captain', stars: 2 });
  });

  it('never promotes early -- the mission that ENDS a rank still holds it, not the one after', () => {
    expect(commanderForMission(commander, world, 'beit_sahwan_4_subterranean').rank).toBe('Captain');
    expect(commanderForMission(commander, world, 'wadi_halam_5_depot').rank).toBe('Lieutenant Colonel');
  });

  it('resolves at mission granularity, not just town granularity, for a synthetic mid-town promotion', () => {
    // None of commander.json's real boundaries fall mid-town today (every
    // until_mission is a town's own last mission), so this is the one case
    // that needs a synthetic fixture: proof that a future promotion placed
    // BETWEEN two missions of the same town would still land correctly,
    // rather than only by the accident of every boundary so far being a
    // town's last mission.
    const midTown: CommanderData = {
      people: commander.people,
      ranks: [
        { rank: 'Lieutenant', stars: 1, untilMission: 'beit_sahwan_1_recon' },
        { rank: 'Captain', stars: 2 },
      ],
    };
    expect(commanderForMission(midTown, world, 'beit_sahwan_breach').rank).toBe('Lieutenant');
    expect(commanderForMission(midTown, world, 'beit_sahwan_1_recon').rank).toBe('Lieutenant');
    expect(commanderForMission(midTown, world, 'beit_sahwan_2_foothold').rank).toBe('Captain');
  });
});

describe('regionForTown', () => {
  it('finds the region that owns a town id', () => {
    expect(regionForTown(world, 'beit_sahwan')?.id).toBe('marj');
    expect(regionForTown(world, 'tel_marum')?.id).toBe('sur');
    expect(regionForTown(world, 'umm_zeitoun')?.id).toBe('sur');
    expect(regionForTown(world, 'wadi_halam')?.id).toBe('naharin');
  });

  it('is undefined for a town id world.json does not have, and for undefined itself', () => {
    expect(regionForTown(world, 'not_a_real_town')).toBeUndefined();
    expect(regionForTown(world, undefined)).toBeUndefined();
  });
});

describe('villainPortrait', () => {
  it("reads each front's villain face from the shipped commander.json (storyline.md G18)", () => {
    expect(villainPortrait(commander, 'marj')).toBe('nadir_sahim.png');
    expect(villainPortrait(commander, 'sur')).toBe('karim_adhal.png');
    expect(villainPortrait(commander, 'naharin')).toBe('jubran_hallaq.png');
  });

  it('is undefined for a region with no villain entry, and for undefined itself', () => {
    expect(villainPortrait(commander, 'not_a_real_region')).toBeUndefined();
    expect(villainPortrait(commander, undefined)).toBeUndefined();
  });

  it('is undefined on a commander object with no villains block at all, rather than throwing', () => {
    const noVillains: CommanderData = { people: commander.people, ranks: commander.ranks };
    expect(villainPortrait(noVillains, 'marj')).toBeUndefined();
  });

  it('composes with regionForTown the way main.ts resolves the enemy face end to end', () => {
    const region = regionForTown(world, 'tel_marum');
    expect(villainPortrait(commander, region?.id)).toBe('karim_adhal.png');
    const unknown = regionForTown(world, 'not_a_real_town');
    expect(villainPortrait(commander, unknown?.id)).toBeUndefined();
  });
});

describe('campaignSummary', () => {
  it('reads the mean of the per-mission ratings, not the legacy key nothing writes', () => {
    expect(campaignSummary({ 'roe.mission_ratings': { a: 80, b: 60 } })).toBe('campaign: Conduct 70');
    expect(campaignSummary({})).toBe('campaign: fresh start');
  });
});

describe('stars on the board', () => {
  const bs = world.regions[0]!.towns[0]!;
  it('sums each mission\'s best stars against three per mission', () => {
    const ledger: LedgerData = { 'campaign.mission_results': { [bs.missions[0]!]: { stars: 2, roe: 90, ticks: 1, lost: 0 } } };
    expect(townStars(bs, ledger)).toEqual({ earned: 2, possible: bs.missions.length * 3 });
    expect(regionStars(world.regions[0]!, ledger).earned).toBe(2);
    expect(townStars(bs, undefined)).toEqual({ earned: 0, possible: bs.missions.length * 3 });
  });
});

describe('possibleStars', () => {
  it('counts only missions whose ledger contract can produce campaign.mission_results', () => {
    // F10: main.ts:500 used to count every mission a town names as worth 3
    // stars, with no check that the mission's own ledger contract can carry
    // one at all -- exactly the tutorial's own shape, which is why it is
    // never named by any town's `missions` list in the first place.
    const fakeWorld: ParsedWorld = {
      id: 'test',
      name: 'Test',
      art: 'campaign/test.svg',
      regions: [
        {
          id: 'r1',
          name: 'R1',
          faction: 'kdf',
          doctrine: 'test doctrine',
          towns: [{ id: 't1', name: 'T1', at: [0, 0], missions: ['produces_it', 'does_not'] }],
        },
      ],
    };
    const missionsById: Record<string, MissionJson | undefined> = {
      produces_it: { ledger: { requires: [], produces: ['campaign.mission_results'] } } as unknown as MissionJson,
      does_not: { ledger: { requires: [], produces: [] } } as unknown as MissionJson,
    };
    expect(possibleStars(fakeWorld, missionsById, {})).toBe(3);
  });

  // GH-1394 slice 2 (ruling 3): Easier grades to two stars at most, so the count says two a mission there, and a mission
  // already won at three (on another posture) keeps its three, so the total never reads below what was earned.
  it('under Easier counts two a mission, a stored three stays three, and Standard and Harder count three', () => {
    const world2: ParsedWorld = {
      id: 'test', name: 'Test', art: 'campaign/test.svg',
      regions: [{ id: 'r1', name: 'R1', faction: 'kdf', doctrine: 'd', towns: [{ id: 't1', name: 'T1', at: [0, 0], missions: ['m1', 'm2', 'tut'] }] }],
    };
    const ms: Record<string, MissionJson | undefined> = {
      m1: { ledger: { requires: [], produces: ['campaign.mission_results'] } } as unknown as MissionJson,
      m2: { ledger: { requires: [], produces: ['campaign.mission_results'] } } as unknown as MissionJson,
      tut: { ledger: { requires: [], produces: [] } } as unknown as MissionJson,
    };
    expect(possibleStars(world2, ms, {})).toBe(6);
    expect(possibleStars(world2, ms, { 'campaign.difficulty': 'harder' })).toBe(6);
    expect(possibleStars(world2, ms, { 'campaign.difficulty': 'easier' })).toBe(4);
    const won3 = { 'campaign.difficulty': 'easier', 'campaign.mission_results': { m1: { stars: 3, roe: 90, ticks: 1, lost: 0 } } } as LedgerData;
    expect(possibleStars(world2, ms, won3)).toBe(5);
    const town = world2.regions[0]!.towns[0]!;
    expect(townStars(town, { 'campaign.difficulty': 'easier' })).toEqual({ earned: 0, possible: 6 });
    expect(townStars(town, won3)).toEqual({ earned: 3, possible: 7 });
    expect(townStars(town, {})).toEqual({ earned: 0, possible: 9 });
  });
});

describe('newlyUnlocked', () => {
  it('lists units locked before and open after, and nothing else', () => {
    const units = [
      { id: 'a', name: 'A', unlock: { roeMin: 60 } },
      { id: 'b', name: 'B', unlock: { roeMin: 90 } },
      { id: 'c', name: 'C' },
    ];
    const before = { 'roe.mission_ratings': { m1: 50 } };
    const after = { 'roe.mission_ratings': { m1: 50, m2: 80 } }; // mean 65
    expect(newlyUnlocked(units, before, after)).toEqual([{ id: 'a', name: 'A', gate: 'conduct' }]);
  });

  it('says which gate opened, so the debrief can print the why', () => {
    // Spec §4.5 wants "Campaign Conduct 58 → 62: Namer IFV available", and the
    // two figures only make sense for a Conduct gate -- a unit opened by
    // clearing a mission has no before/after number to show.
    const units = [
      { id: 'a', name: 'A', unlock: { roeMin: 60 } },
      { id: 'b', name: 'B', unlock: { afterMission: 'm2' } },
    ];
    const before = { 'roe.mission_ratings': { m1: 50 }, 'campaign.completed_missions': [] };
    const after = {
      'roe.mission_ratings': { m1: 50, m2: 80 },
      'campaign.completed_missions': ['m2'],
    };
    expect(newlyUnlocked(units, before, after)).toEqual([
      { id: 'a', name: 'A', gate: 'conduct' },
      { id: 'b', name: 'B', gate: 'mission' },
    ]);
  });

  it('names the stars gate kind when stars opened the unit', () => {
    const units = [{ id: 's', name: 'S', unlock: { starsMin: 2 } }];
    const before: LedgerData = { 'campaign.mission_results': { a: { stars: 1, roe: 90, ticks: 1, lost: 0 } } };
    const after: LedgerData = { 'campaign.mission_results': { a: { stars: 1, roe: 90, ticks: 1, lost: 0 }, b: { stars: 1, roe: 90, ticks: 1, lost: 0 } } };
    expect(newlyUnlocked(units, before, after)).toEqual([{ id: 's', name: 'S', gate: 'stars' }]);
  });
});

describe('promotionAfter', () => {
  it('names the next rank when the mission ends a rank, and nothing otherwise', () => {
    // deir_amun_3_subterranean, not beit_sahwan_4_subterranean: Captain's authored
    // until_mission moved there when Khan Rafid and Deir Amun landed in the Marj
    // (design.md C3/C4), and the motivation-layer spec (§4.5) says ranks already
    // live in commander.json matching the act ends -- deir_amun_3_subterranean is
    // that act end today.
    const p = promotionAfter(commander, world, 'bir_tarsha_5_subterranean');
    expect(p?.rank).toBe('Major');
    expect(p?.stars).toBe(3);
    expect(promotionAfter(commander, world, 'beit_sahwan_1_recon')).toBeNull();
  });
});

describe('villainState', () => {
  const marj = world.regions[0]!;
  const last = marj.towns[marj.towns.length - 1]!.missions.at(-1)!;
  it('is at large until the front\'s last mission is done', () => {
    expect(villainState(marj, {}, () => undefined)).toBe('at_large');
  });
  it('is captured when that mission\'s primaries include a capture, else killed', () => {
    const done = { 'campaign.completed_missions': [last] };
    expect(villainState(marj, done, () => ({ objectives: [{ type: 'capture', primary: true }] }))).toBe('captured');
    expect(villainState(marj, done, () => ({ objectives: [{ type: 'eliminate_hvt', primary: true }] }))).toBe('killed');
  });

  // The defect. Marj's villain ends at Beit Sahwan IV -- mission 5 of 26 -- because
  // Khan Rafid and Deir Amun were added to the front after his ending shipped, and
  // khan_rafid/design.md O-KR2 decided his ending would not move to follow them.
  // Without the pointer the board reads the wrong mission's primaries entirely.
  it('reads the mission the villain ends at, not the region\'s last, when one is named', () => {
    const ends = 'beit_sahwan_4_subterranean';
    const objectivesOf = (id: string) =>
      id === ends
        ? { objectives: [{ type: 'capture', primary: true }, { type: 'collapse', primary: true }] }
        : { objectives: [{ type: 'eliminate_hvt', primary: true }] };
    const doneEnds = { 'campaign.completed_missions': [ends] };
    expect(villainState(marj, doneEnds, objectivesOf, ends)).toBe('captured');
    // ...and the region's own last mission being done is neither necessary nor sufficient.
    expect(villainState(marj, { 'campaign.completed_missions': [last] }, objectivesOf, ends)).toBe('at_large');
  });

  it('names a mission that exists in its own region', () => {
    // An ends_at nobody can complete would read at_large forever, silently. Every
    // authored pointer must be a mission world.json actually lists -- IN THE
    // VILLAIN'S OWN REGION, not merely somewhere in the world: `listed` built from
    // every region's missions flattened together would pass a pointer that strayed
    // into a different front's town, since that id is still a real mission
    // somewhere -- and villainState would then read a wholly unrelated front's
    // primaries for this villain. On its own this check is vacuous when no villain
    // names one -- what stops that being a silent hole is the spec below, which
    // fails the moment marj's pointer goes missing.
    for (const [regionId, v] of Object.entries(commander.villains ?? {})) {
      if (v.ends_at === undefined) continue;
      const region = world.regions.find((r) => r.id === regionId);
      const listed = new Set(region?.towns.flatMap((t) => t.missions) ?? []);
      expect(listed.has(v.ends_at), `${regionId}.ends_at`).toBe(true);
    }
  });

  it('is what the shipped data says: Sahim is taken at the shaft head', () => {
    const done = { 'campaign.completed_missions': ['beit_sahwan_4_subterranean'] };
    const missionOf = (id: string) => (missions as Record<string, MissionJson | undefined>)[id];
    expect(villainState(marj, done, missionOf, commander.villains!.marj!.ends_at)).toBe('captured');
  });
});

// GH-912 G-Q: Naharin's villain card must not depend on which town happens to be listed last.
describe('the Naharin villain ends at the depot (GH-912 G-Q)', () => {
  const depot = 'wadi_halam_5_depot';
  const naharinRaw = gatedWorldJson() as { regions: { id: string; towns: { id: string; missions: string[] }[] }[] };
  // The shape that bites: a town listed AFTER Wadi Halam, so the region's last mission is not the depot.
  const appended = structuredClone(naharinRaw);
  appended.regions
    .find((r) => r.id === 'naharin')!
    .towns.push({ id: 'late_town', name: 'Late Town', at: [800, 470], missions: ['late_1'] } as never);
  const naharinLate = parseWorld(appended).regions.find((r) => r.id === 'naharin')!;
  const hallaq = commander.villains!.naharin!;
  const missionOf = (id: string) =>
    id === depot ? { objectives: [{ type: 'eliminate_hvt', primary: true }] } : { objectives: [{ type: 'capture', primary: true }] };

  it('names the depot in the shipped data, in his own region', () => {
    expect(hallaq.ends_at).toBe(depot);
    const real = world.regions.find((r) => r.id === 'naharin')!;
    expect(real.towns.flatMap((tw) => tw.missions)).toContain(depot);
  });

  it('is decided by the depot, not by whichever mission the region lists last', () => {
    const lateOnly = { 'campaign.completed_missions': ['late_1'] };
    const depotDone = { 'campaign.completed_missions': [depot] };
    expect(villainState(naharinLate, lateOnly, missionOf, hallaq.ends_at)).toBe('at_large');
    expect(villainState(naharinLate, depotDone, missionOf, hallaq.ends_at)).toBe('killed');
  });
});

describe('the account of the taken', () => {
  it('subtracts what came back from what was taken, and reads nothing when the world names no number', () => {
    expect(hostagesAccount(world, { 'civ.hostages_recovered': { a: 2, b: 3 } })).toEqual({ taken: 32, recovered: 5 }); // Was 24 before Mina Sahil's eight (the Line); 19: Bir Tarsha's five (four in III, one in V)
    expect(hostagesAccount({ ...world, taken: undefined }, {})).toBeNull();
  });
  it('is Idit\'s line', () => {
    expect(hostagesLine({ taken: 19, recovered: 0 })).toBe('Nineteen still out.');
    expect(hostagesLine({ taken: 19, recovered: 2 }, { count: 2, place: 'the shaft head' })).toBe(
      'Seventeen still out. Two came back at the shaft head.'
    );
    expect(hostagesLine({ taken: 19, recovered: 19 })).toBe('Nobody still out.');
    expect(hostagesLine({ taken: 40, recovered: 0 })).toBe('40 still out.');
  });
  describe('goes through the catalogue (i18n variable sink, GH-1079)', () => {
    afterEach(() => setCatalogue('en', en));
    it('every word of the line is bracketed under the pseudo-locale', () => {
      setCatalogue('pseudo', en, pseudo);
      const line = hostagesLine({ taken: 19, recovered: 2 }, { count: 2, place: 'the shaft head' });
      // An unbracketed sentence never went through t().
      expect(line).toContain('⟦');
      expect(line).not.toContain('Seventeen still out.');
      expect(line).not.toContain('came back at the');
      expect(hostagesLine({ taken: 3, recovered: 3 })).not.toBe('Nobody still out.');
    });
    it('reads each piece from its own catalogue key (sentinel messages, no transform to hide behind)', () => {
      setCatalogue('xx', {
        ...en,
        'world.hostages.none': 'NONE-S',
        'world.hostages.out': '{count} OUT-S',
        'world.hostages.back': '{head} / {count} BACK-S @ {place}',
        'world.hostages.n17': 'W17-S',
        'world.hostages.n2': 'W2-S',
      });
      expect(hostagesLine({ taken: 5, recovered: 5 })).toBe('NONE-S');
      expect(hostagesLine({ taken: 19, recovered: 2 })).toBe('W17-S OUT-S');
      expect(hostagesLine({ taken: 19, recovered: 2 }, { count: 2, place: 'P' })).toBe('W17-S OUT-S / W2-S BACK-S @ P');
    });
  });
});

describe('continueTarget', () => {
  const tutorial = { id: 'beit_sahwan_0_tutorial', done: false };
  it('names the tutorial first on an empty ledger', () => {
    expect(continueTarget(world, {}, tutorial)).toEqual({ missionId: 'beit_sahwan_0_tutorial', kind: 'tutorial' });
  });
  it('names the first open mission of the live region once the tutorial is done', () => {
    // ALL_BS[0], not a literal: `nextMissionOf`'s own tests above already pin
    // ALL_BS[0] as Beit Sahwan's first authored mission on an empty ledger --
    // this is the same lookup, so the fixture decides which id that is.
    expect(continueTarget(world, {}, { ...tutorial, done: true })).toEqual({ missionId: ALL_BS[0], kind: 'next' });
  });
  it('follows the ledger through a town', () => {
    const ledger = { 'campaign.completed_missions': [ALL_BS[0]!, ALL_BS[1]!] };
    expect(continueTarget(world, ledger, { ...tutorial, done: true })?.missionId).toBe(ALL_BS[2]);
  });
  it('returns null when every mission is complete', () => {
    const all = world.regions.flatMap((r) => r.towns).flatMap((t) => t.missions);
    expect(continueTarget(world, { 'campaign.completed_missions': all }, { ...tutorial, done: true })).toBeNull();
  });
});

// PA-20: the board's "Next: <mission>" button. The tutorial is off the map, so
// unlike `continueTarget` this never names it: it is the first open mission
// of wherever the map is live, and null once the campaign is complete.
describe('nextOperation', () => {
  it('names the first open mission on an empty ledger, never the tutorial', () => {
    expect(nextOperation(world, {})).toBe(ALL_BS[0]);
  });
  it('follows the ledger through a town', () => {
    const ledger = { 'campaign.completed_missions': [ALL_BS[0]!, ALL_BS[1]!] };
    expect(nextOperation(world, ledger)).toBe(ALL_BS[2]);
  });
  it('is null once every mission is complete, which hides the button', () => {
    const all = world.regions.flatMap((r) => r.towns).flatMap((t) => t.missions);
    expect(nextOperation(world, { 'campaign.completed_missions': all })).toBeNull();
  });
});

// GH-912 G1: a town takes the same `unlock` a region does. `gatedWorldJson()` lists a gated
// Ein Qasab FIRST in Naharin, the shape that breaks every "first town with something to play"
// walk unless `nextMissionOf` reads the gate.
describe('a town-level unlock (GH-912 G1)', () => {
  const gated = parseWorld(gatedWorldJson());
  const naharin = gated.regions.find((r) => r.id === 'naharin')!;
  const einQasab = naharin.towns.find((tw) => tw.id === 'ein_qasab')!;
  const EQ1 = 'ein_qasab_1_recon';
  const before = ledgerBeforeNaharin();
  const wh = naharin.towns.find((tw) => tw.id === 'wadi_halam')!;
  const afterWh3 = { 'campaign.completed_missions': [...before['campaign.completed_missions'], ...wh.missions.slice(0, 3)] };
  const tutorial = { id: 'beit_sahwan_0_tutorial', done: true };

  it('T1 parses a town gate onto the runtime spelling, and a town without one has none', () => {
    expect(einQasab.unlock).toEqual({ afterMission: EIN_QASAB_GATE });
    expect(wh.unlock).toBeUndefined();
    expect(parseWorld(worldJson).regions[0]!.towns[0]!.unlock).toBeUndefined();
  });

  it('T2 keeps a gated town closed until its mission is done, and missionOpen agrees', () => {
    const fixture: ParsedWorld = {
      id: 'f',
      name: 'f',
      art: 'f.svg',
      regions: [
        {
          id: 'r',
          name: 'R',
          faction: 'f',
          doctrine: 'd',
          towns: [
            { id: 'a', name: 'A', at: [0, 0], missions: ['a1'] },
            { id: 'b', name: 'B', at: [0, 0], missions: ['b1'], unlock: { afterMission: 'a1' } },
          ],
        },
      ],
    };
    const b = fixture.regions[0]!.towns[1]!;
    expect(nextMissionOf(b, {})).toBeNull();
    expect(missionOpen(fixture, 'b1', {})).toBe(false);
    const done = { 'campaign.completed_missions': ['a1'] };
    expect(nextMissionOf(b, done)).toBe('b1');
    expect(missionOpen(fixture, 'b1', done)).toBe(true);
  });

  it('T3 listing a gated town first does not move Continue, Next or the board off Wadi Halam I', () => {
    expect(naharin.towns[0]!.id).toBe('ein_qasab');
    expect(nextOperation(gated, before)).toBe('wadi_halam_1_fords');
    expect(continueTarget(gated, before, tutorial)?.missionId).toBe('wadi_halam_1_fords');
    expect(missionOpen(gated, EQ1, before)).toBe(false);
    expect(missionOpen(gated, EQ1, afterWh3)).toBe(true);
  });

  it('T4 the tutorial fallback skips a locked town', () => {
    expect(nextMissionAfter(gated, 'beit_sahwan_0_tutorial', before)).toBe('wadi_halam_1_fords');
  });

  it('T5 the lock reads as a sentence with the mission name, never its id', () => {
    const name = (id: string): string | undefined => (missions as Record<string, { name?: string }>)[id]?.name;
    const sentence = townLockedBecause(einQasab, {}, name);
    expect(sentence).toBe('Clear Wadi Halam III \u2014 The Cattle Track first');
    expect(sentence).not.toContain(EIN_QASAB_GATE);
    expect(townLockedBecause(einQasab, {})).toBe(t('gate.clearUnknown'));
    expect(townLockedBecause(einQasab, afterWh3, name)).toBeNull();
  });

  it('still counts a locked town in its progress: the gate closes the door, not the ledger', () => {
    expect(townProgress(einQasab, before)).toEqual({ done: 0, total: 3 });
  });
});

// GH-912 G-T: which later mission reads a recon tag.
describe('carryReaderOf (GH-912 G-T)', () => {
  const real = missions as Record<string, MissionJson | undefined>;

  it('names the mission that places the tag, skipping the town\u2019s next one', () => {
    // Beit Sahwan II does not place bs_hvt_atgm; III does. The town's next mission after I is II.
    expect(carryReaderOf(world, real, 'beit_sahwan_1_recon', 'bs_hvt_atgm')).toBe('beit_sahwan_3_clearance');
    expect(nextMissionAfter(world, 'beit_sahwan_1_recon', { 'campaign.completed_missions': ['beit_sahwan_breach', 'beit_sahwan_1_recon'] })).toBe('beit_sahwan_2_foothold');
    expect(carryReaderOf(world, real, 'beit_sahwan_1_recon', 'bs_track_north')).toBe('beit_sahwan_4_subterranean');
  });

  it('reads the other shipped carries too', () => {
    const qarn = parseWorld(worldJson);
    expect(carryReaderOf(qarn, real, 'qarn_hadid_1_recon', 'qh_atgm_ditch')).toBe('qarn_hadid_3_clearance');
  });

  it('is undefined when nothing later reads the tag, or the tag is unknown, or the mission is off the map', () => {
    expect(carryReaderOf(world, real, 'beit_sahwan_1_recon', 'no_such_tag')).toBeUndefined();
    expect(carryReaderOf(world, real, 'beit_sahwan_0_tutorial', 'bs_hvt_atgm')).toBeUndefined();
  });

  it('only looks forward, and only at missions that REQUIRE the marks', () => {
    // BS III places the tag too, but looking from III forward finds no later reader of bs_hvt_atgm.
    expect(carryReaderOf(world, real, 'beit_sahwan_3_clearance', 'bs_hvt_atgm')).toBeUndefined();
    const fx = (requires: string[], tagged: boolean): MissionJson =>
      ({
        ledger: { requires, produces: [] },
        enemy: { garrison: [{ unit: 'u', ...(tagged ? { tag: 'eq_reed_cell' } : {}) }] },
      }) as unknown as MissionJson;
    const w: ParsedWorld = {
      id: 'f',
      name: 'f',
      art: 'f.svg',
      regions: [{ id: 'r', name: 'R', faction: 'f', doctrine: 'd', towns: [{ id: 't', name: 'T', at: [0, 0], missions: ['m1', 'm2', 'm3'] }] }],
    };
    // m2 places the tag but does not require marks (it cannot read them): the reader is m3.
    const cat = { m1: fx([], true), m2: fx([], true), m3: fx(['intel.marked_positions'], true) };
    expect(carryReaderOf(w, cat, 'm1', 'eq_reed_cell')).toBe('m3');
  });
});
