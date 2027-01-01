/**
 * GH-2362 (the lead's ruling of 15 Dec 2026, option B): a player's owned Store specials join THEIR camp menu in an offline skirmish
 * against the computer, and in no room. Rooms with a friend and versus keep the GH-2045 standard kit, byte for byte.
 *
 * Oracles are literals: the unit ids, the KDF base menu, the room roster's size (39), and the economy and mirror pins
 * `match-world.test.ts` holds for seed 20260727 (an offline match with no special builds exactly that room's world).
 */
import { describe, expect, it } from 'vitest';
import { matchDigest, validateConfig, type MatchConfig, type SeatConfig } from '@lions/net';
import { units } from '@lions/data';
import { isBoughtOnly, type MissionEvent } from '@lions/sim';
import { kdfUnlockGate } from '../kdf-gate';
import { buildMatchWorld, matchTick, type MatchWorld } from './match-world';
import { offlineConfig, offlineMatch, COMPUTER_SEAT, HUMAN_SEAT, type OfflineRequest } from './offline-match';
import { offlineSpecialsBySide, ownedOfflineSpecials, STORE_SPECIAL_IDS } from './offline-specials';
import { scrubbedConfig } from './match-recorder';
import { runFrames, seatWorldFor } from './frame-step';

/** The KDF base menu, `data/doctrines/kdf.json`, as a literal. */
const KDF_MENU = ['mbt_lavi', 'ifv_namer', 'apc_eitan', 'inf_squad', 'at_team', 'mortar_team', 'jeep_shoded', 'recon_drone', 'dozer_d9', 'heli_peten', 'yahalom_squad', 'inf_medic_squad'];
/** The twelve Store specials (the Stores' "Special forces" shelf: KDF, bought-only), in `units` order, as a literal. */
const STORE_SPECIALS = ['recon_zikit', 'heli_peten_gunship', 'inf_medic_squad', 'veh_ambulance', 'air_medevac_heli', 'mbt_lavi_camo', 'spg_long_range', 'ugv_recon_dog', 'spg_cluster', 'at_nlos_team', 'inf_grenadier', 'demo_tzav'];
/** What a room registers (`MATCHED_TYPES` in `match-world.test.ts`). */
const ROOM_TYPES = 39;
const SEED = 20260727;
/** `match-world.test.ts`'s literals for seed 20260727, 200 ticks: VERSUS_ECONOMY_PINS (tel_marum, KDF host, matchDigest) and the mirror pin.
 *  The economy pin moved with GH-2789 (GH-2786), which re-authored Sarim's tel_marum table, and with GH-3293, which moved its second Kornet line; `match-world.test.ts` holds the same value. */
const TEL_MARUM_ECONOMY_PIN = 690151256;
const TEL_MARUM_MIRROR_PIN = 3967566699;

const REQ: OfflineRequest = { map: 'tel_marum', matchup: 'kdf', callsign: 'Ari', computerName: 'Computer', build: 'test+0', seed: SEED };
const OWNED = ['spg_long_range', 'mbt_lavi_camo', 'inf_grenadier'];

const ids = (w: MatchWorld): string[] => w.sim.unitTypes.map((t) => t.id);
/** GH-3508: a match against the computer also starts each KDF force with a medic team, which a room does not. This takes the medics
 *  out of a config, so that what is asserted here is asserted against the same literals as before (`offline-medic.test.ts` is
 *  the medic's own test). */
const noMedic = (c: MatchConfig): MatchConfig => ({ ...c, seats: c.seats.map((s) => ({ ...s, medic: undefined })) as MatchConfig['seats'] });
const run = (w: MatchWorld, n: number, into: MissionEvent[] = []): MissionEvent[] => {
  for (let i = 0; i < n; i++) into.push(...matchTick(w).mission);
  return into;
};

/** A friend room's config (two humans, a six-character room code), KDF v Sarim on tel_marum, as `match-world.test.ts` builds it. */
function roomConfig(): MatchConfig {
  const seat = (s: 0 | 1) => ({ seat: s, side: s, faction: s === 0 ? 'kdf' : 'sarim', kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed: SEED, map: 'tel_marum', mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 });
  if (c === null) throw new Error('bad fixture');
  return c;
}

describe('what a Store special is', () => {
  it('the twelve bought-only KDF units, read from the data, in units order', () => {
    expect(STORE_SPECIAL_IDS).toEqual(STORE_SPECIALS);
    expect(ownedOfflineSpecials(['mbt_lavi', 'spg_cluster', 'atgm_cell', 'recon_zikit', 'no_such_unit'])).toEqual(['recon_zikit', 'spg_cluster']);
  });
  it('is what the gate mapping the Stores and the campaign read (`kdfUnlockGate`) calls bought-only, unit for unit', () => {
    const shared = Object.values(units)
      .filter((u) => {
        const gate = u.faction === 'kdf' ? kdfUnlockGate(u, new Set()) : undefined;
        return gate !== undefined && isBoughtOnly(gate);
      })
      .map((u) => u.id);
    expect(STORE_SPECIAL_IDS).toEqual(shared);
  });
});

describe('1. an owned special is on the human camp menu of an offline skirmish, and builds', () => {
  it('rides the human seat of the config, joins the KDF menu after the base, and is registered after the room roster', () => {
    const c = offlineConfig({ ...REQ, owned: new Set(['mbt_lavi', ...OWNED]) });
    expect(c.matchId).toBe('OFFLINE');
    expect(c.seats[HUMAN_SEAT].unlocks).toEqual(['mbt_lavi_camo', 'spg_long_range', 'inf_grenadier']);
    expect(c.seats[COMPUTER_SEAT].unlocks).toEqual([]);
    const w = buildMatchWorld(c);
    expect(w.doctrineBySide[0].menu).toEqual([...KDF_MENU, 'mbt_lavi_camo', 'spg_long_range', 'inf_grenadier']);
    // The room roster first, untouched; the two held specials after it (inf_grenadier is in the room roster already, off its menu).
    const room = buildMatchWorld(roomConfig());
    expect(ids(w).slice(0, ROOM_TYPES)).toEqual(ids(room));
    expect(ids(w).slice(ROOM_TYPES)).toEqual(['mbt_lavi_camo', 'spg_long_range']);
    expect(w.typeOf.get('spg_long_range')).toBe(ROOM_TYPES + 1);
  });

  it('a build of one is accepted at its own price, and the unit comes out of the camp on the human side', () => {
    const w = buildMatchWorld(offlineConfig({ ...REQ, owned: OWNED }));
    const rt = w.runtime;
    if (rt === null) throw new Error('no runtime');
    expect(rt.canBuild('spg_long_range', 0, 0)).toBe(true);
    const before = rt.logisticsOf(0);
    // Through the wire's own path: a `build` command, set aside, drained by `matchTick`.
    w.sim.queueCommand({ kind: 'build', side: 0, unit: 'spg_long_range', line: 0 });
    const events = run(w, 1);
    expect(rt.productionLines(0)[0].current).toBe('spg_long_range');
    expect(rt.logisticsOf(0)).toBe(before - 400);
    run(w, 45 * 20 + 40, events);
    const built = events.filter((e) => e.kind === 'built');
    expect(built.map((e) => (e.kind === 'built' ? [e.side, e.unit] : null))).toEqual([[0, 'spg_long_range']]);
    const t = w.typeOf.get('spg_long_range');
    const spawned = [...Array(w.sim.entityCount).keys()].filter((i) => w.sim.state.typeIdx[i] === t && w.sim.state.side[i] === 0);
    expect(spawned).toHaveLength(1);
  }, 60_000);

  it('every one of the twelve, owned, is on the menu and buildable from the opening purse (1,500; the dearest, the Lavi Camo, is 960)', () => {
    const w = buildMatchWorld(offlineConfig({ ...REQ, owned: STORE_SPECIALS }));
    const rt = w.runtime;
    if (rt === null) throw new Error('no runtime');
    for (const id of STORE_SPECIALS) {
      expect(w.doctrineBySide[0].menu.includes(id), id).toBe(true);
      expect(rt.canBuild(id, 0, 0), id).toBe(true);
    }
  });

  it('a match with all twelve built and fielded plays against the computer down the battlefield path without a throw', () => {
    const { transport, config } = offlineMatch({ ...REQ, owned: STORE_SPECIALS, level: 'hard' });
    const w = buildMatchWorld(config);
    transport.attach(w);
    // Field each special at the human's camp, as built units come out (the sim's own spawn; the purse is not what is tested here).
    const [cx, cy] = [w.runtime?.productionLines(0)[0].exit[0] ?? 0, w.runtime?.productionLines(0)[0].exit[1] ?? 0];
    for (const id of STORE_SPECIALS) {
      const t = w.typeOf.get(id);
      if (t === undefined) throw new Error(id);
      w.sim.spawn(t, 0, cx, cy, 0);
    }
    const step = { transport, sim: w.sim, seatWorld: seatWorldFor(config, w.sim), config, runTick: () => { matchTick(w); }, runtimeDigest: () => w.runtime?.digest() ?? 0 };
    while (w.sim.tickCount < 1200) if (runFrames(step, 4).ran === 0) break;
    expect(w.sim.tickCount).toBe(1200);
  }, 120_000);
});

describe('2. an unowned special is neither listed nor buildable', () => {
  it('owning one special opens that one and no other', () => {
    const w = buildMatchWorld(offlineConfig({ ...REQ, owned: ['spg_long_range'] }));
    const rt = w.runtime;
    if (rt === null) throw new Error('no runtime');
    expect(w.doctrineBySide[0].menu).toEqual([...KDF_MENU, 'spg_long_range']);
    for (const id of ['mbt_lavi_camo', 'spg_cluster', 'inf_grenadier', 'demo_tzav']) {
      expect(w.doctrineBySide[0].menu.includes(id), id).toBe(false);
      expect(rt.canBuild(id, 0, 0), id).toBe(false);
      expect(rt.requestBuild(id, 0, 0), id).toBe(false);
    }
    // A held special nobody owns is not even registered.
    expect(w.typeOf.has('mbt_lavi_camo')).toBe(false);
  });
});

describe('3. a room never fields a special, whatever its config carries', () => {
  /** A config that skipped the validator: the room's, with Store specials forged onto its KDF seat. */
  const forged = (top: Partial<MatchConfig> = {}): MatchConfig => {
    const base = roomConfig();
    const seat0 = { ...base.seats[0], unlocks: [...STORE_SPECIALS] } as SeatConfig;
    return { ...base, ...top, seats: [seat0, base.seats[1]] };
  };

  it('the validator refuses it (the room guard, net\'s half)', () => {
    expect(validateConfig(JSON.parse(JSON.stringify(forged())))).toBeNull();
    // ...and refuses it on the offline code too when the other seat is a human: a room with a friend.
    expect(validateConfig(JSON.parse(JSON.stringify(forged({ matchId: 'OFFLINE', code: 'OFFLINE' }))))).toBeNull();
  });

  it('an OFFLINE config forged with other ids fields only the Store specials among them (the world\'s clean-up, review M15)', () => {
    const base = offlineConfig({ ...REQ, owned: ['spg_long_range'] });
    const c: MatchConfig = { ...base, seats: [{ ...base.seats[HUMAN_SEAT], unlocks: ['drone_swarm', 'atgm_cell', 'mbt_lavi', 'spg_long_range'] }, base.seats[COMPUTER_SEAT]] };
    expect(offlineSpecialsBySide(c)).toEqual([['spg_long_range'], []]);
    const w = buildMatchWorld(c);
    expect(w.sim.unitTypes).toHaveLength(ROOM_TYPES + 1);
    expect(ids(w).at(-1)).toBe('spg_long_range');
    expect(w.doctrineBySide[0].menu).toEqual([...KDF_MENU, 'spg_long_range']);
  });

  it('a world built from it anyway is the room\'s: no special on any menu, today\'s roster, the economy pin', () => {
    for (const c of [forged(), forged({ matchId: 'OFFLINE', code: 'OFFLINE' })]) {
      expect(offlineSpecialsBySide(c)).toEqual([[], []]);
      const w = buildMatchWorld(c);
      expect(w.doctrineBySide[0].menu).toEqual(KDF_MENU);
      expect(w.sim.unitTypes).toHaveLength(ROOM_TYPES);
      expect(ids(w)).toEqual(ids(buildMatchWorld(roomConfig())));
      expect(w.runtime?.canBuild('spg_long_range', 0, 0)).toBe(false);
      run(w, 200);
      expect(matchDigest(w.sim.hash(), w.runtime?.digest() ?? NaN, 0)).toBe(TEL_MARUM_ECONOMY_PIN);
    }
  });
});

describe('4. the computer seat keeps the standard kit', () => {
  it('its menu, purse and catalogue prices are the ones of a match where the human owns nothing', () => {
    const plain = buildMatchWorld(offlineConfig(REQ));
    const rich = buildMatchWorld(offlineConfig({ ...REQ, owned: STORE_SPECIALS }));
    expect(rich.doctrineBySide[1]).toEqual(plain.doctrineBySide[1]);
    // `data/doctrines/sarim.json`'s menu, as a literal.
    expect(rich.doctrineBySide[1].menu).toEqual([
      'sarim_rifles', 'atgm_cell', 'gun_truck', 'manpad_team', 'rocket_battery', 'recoilless_team', 'technical', 'moto_rpg', 'rpg_team', 'militia_cell', 'mortar_crew', 'paramotor',
    ]);
    expect(rich.catalogueBySide[1].find((u) => u.id === 'atgm_cell')?.cost.logistics).toBe(plain.catalogueBySide[1].find((u) => u.id === 'atgm_cell')?.cost.logistics);
    expect(rich.specialsBySide[1]).toEqual([]);
    const rt = rich.runtime;
    if (rt === null) throw new Error('no runtime');
    for (const id of STORE_SPECIALS) expect(rt.canBuild(id, 0, 1), id).toBe(false);
    // The computer seat itself carries nothing in the config.
    expect(offlineConfig({ ...REQ, owned: STORE_SPECIALS }).seats[COMPUTER_SEAT].unlocks).toEqual([]);
  });

  it('when the human plays Sarim, the KDF computer fields no special: the config carries none', () => {
    const c = offlineConfig({ ...REQ, matchup: 'sarim', owned: STORE_SPECIALS });
    expect(c.seats.map((s) => s.unlocks)).toEqual([[], []]);
    expect(buildMatchWorld(c).sim.unitTypes).toHaveLength(ROOM_TYPES);
  });
});

describe('5. with no special, the config and the world are today\'s, byte for byte', () => {
  it('owning nothing, or only units that are not specials, mints the very config', () => {
    const today = JSON.stringify(offlineConfig(REQ));
    expect(JSON.stringify(offlineConfig({ ...REQ, owned: [] }))).toBe(today);
    expect(JSON.stringify(offlineConfig({ ...REQ, owned: ['mbt_lavi', 'ifv_namer', 'atgm_cell'] }))).toBe(today);
  });

  it('an offline economy match with no special hashes to the room pin (tel_marum, KDF v Sarim, 200 ticks)', () => {
    const w = buildMatchWorld(noMedic(offlineConfig(REQ)));
    expect(w.sim.unitTypes).toHaveLength(ROOM_TYPES);
    expect(w.doctrineBySide[0].menu).toEqual(KDF_MENU);
    run(w, 200);
    expect(matchDigest(w.sim.hash(), w.runtime?.digest() ?? NaN, 0)).toBe(TEL_MARUM_ECONOMY_PIN);
  });

  it('owning only the medic team (already on the KDF menu) changes nothing in the world either', () => {
    const w = buildMatchWorld(noMedic(offlineConfig({ ...REQ, owned: ['inf_medic_squad'] })));
    expect(w.sim.unitTypes).toHaveLength(ROOM_TYPES);
    expect(w.doctrineBySide[0].menu).toEqual(KDF_MENU);
    run(w, 200);
    expect(matchDigest(w.sim.hash(), w.runtime?.digest() ?? NaN, 0)).toBe(TEL_MARUM_ECONOMY_PIN);
  });

  it('a mirror or a win-mode match has no camp menu for a special: the config carries none and the mirror pin holds', () => {
    const mirror = offlineConfig({ ...REQ, matchup: 'mirror', owned: STORE_SPECIALS });
    expect(mirror.seats.map((s) => s.unlocks)).toEqual([[], []]);
    const w = buildMatchWorld(noMedic(mirror));
    expect(w.sim.unitTypes).toHaveLength(ROOM_TYPES);
    for (let i = 0; i < 200; i++) w.sim.tick();
    expect(w.sim.hash()).toBe(TEL_MARUM_MIRROR_PIN);
    const camp = offlineConfig({ ...REQ, map: 'wadi_tarfan', winMode: 'camp', owned: STORE_SPECIALS });
    expect(camp.seats.map((s) => s.unlocks)).toEqual([[], []]);
    expect(JSON.stringify(camp)).toBe(JSON.stringify(offlineConfig({ ...REQ, map: 'wadi_tarfan', winMode: 'camp' })));
  });
});

describe('a replay of a specials skirmish rebuilds the same world', () => {
  it('the scrubbed config keeps the offline word, validates, and rebuilds the same types and hash', () => {
    const c = offlineConfig({ ...REQ, owned: OWNED });
    const scrubbed = scrubbedConfig(c);
    expect([scrubbed.matchId, scrubbed.code, scrubbed.seats[0].player, scrubbed.seats[0].callsign]).toEqual(['OFFLINE', 'OFFLINE', 'seat-0', 'Seat 0']);
    const back = validateConfig(JSON.parse(JSON.stringify(scrubbed)));
    if (back === null) throw new Error('the scrubbed config does not validate');
    const a = buildMatchWorld(c);
    const b = buildMatchWorld(back);
    expect(ids(b)).toEqual(ids(a));
    run(a, 200);
    run(b, 200);
    expect(b.sim.hash()).toBe(a.sim.hash());
    // With no special and no medic, the scrubbed words are what they always were; a KDF seat's medic keeps the offline word too.
    expect([scrubbedConfig(noMedic(offlineConfig(REQ))).matchId, scrubbedConfig(noMedic(offlineConfig(REQ))).code]).toEqual(['replay', 'REPLAY']);
    expect([scrubbedConfig(offlineConfig(REQ)).matchId, scrubbedConfig(offlineConfig(REQ)).code]).toEqual(['OFFLINE', 'OFFLINE']);
  });
});

describe('the shell hands the owned units to the offline match, and to nothing else', () => {
  it("main.ts's playComputer passes the single-player view's bought units; the room's open does not", async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const main = readFileSync(join(__dirname, '../main.ts'), 'utf8');
    // GH-3350: the bought units go through `fieldedRequest`, with the setup screen's ticks (`offline-swaps.test.ts` pins that line).
    const play = main.slice(main.indexOf('playComputer: async ({ specials, ...req }) => {'), main.indexOf('discardComputer: () => dropOffline()'));
    expect(play).toMatch(/\.\.\.fieldedRequest\(accountState\(\)\.boughtUnits, specials\),/);
    const open = main.slice(main.indexOf('open: async (req, signal) => {'), main.indexOf('playComputer: async ({ specials, ...req }) => {'));
    expect(open.length).toBeGreaterThan(0);
    expect(open).not.toMatch(/accountState|boughtUnits|owned/);
  });
});

describe('held specials, ordered by the human, play against the commander (review note a)', () => {
  /** An offline match against the hard commander: the human builds the long-range gun, the ambulance and the medevac from the menu
   *  (1,270 of the 1,500 purse), then sends the gun attack-moving and the two carriers moving at the enemy's end, down `runFrames`. */
  function played(ticks: number) {
    const ORDERED = ['spg_long_range', 'veh_ambulance', 'air_medevac_heli'];
    const { transport, config } = offlineMatch({ ...REQ, owned: ORDERED, level: 'hard' });
    const w = buildMatchWorld(config);
    transport.attach(w);
    const fires: number[] = [];
    const built: string[] = [];
    const step = {
      transport, sim: w.sim, seatWorld: seatWorldFor(config, w.sim), config,
      runTick: () => {
        const out = matchTick(w);
        for (const e of out.sim) if (e.kind === 'fire') fires.push(e.shooter);
        for (const e of out.mission) if (e.kind === 'built' && e.side === 0) built.push(e.unit);
      },
      runtimeDigest: () => w.runtime?.digest() ?? 0,
    };
    for (const unit of ORDERED) transport.queueCommand({ kind: 'build', side: 0, unit, line: 0 });
    const [ex, ey] = w.anchors[w.endOfSide[1]];
    const at = (v: number): number => v * 65536 + 32768;
    const ordered = new Set<number>();
    const idOf = (i: number): string => w.sim.unitTypes[w.sim.state.typeIdx[i]].id;
    const specials: number[] = [];
    while (w.sim.tickCount < ticks) {
      for (let i = 0; i < w.sim.entityCount; i++) {
        if (ordered.has(i) || w.sim.state.alive[i] !== 1 || w.sim.state.side[i] !== 0 || !ORDERED.includes(idOf(i))) continue;
        ordered.add(i);
        specials.push(i);
        transport.queueCommand(idOf(i) === 'spg_long_range' ? { kind: 'attackMove', ids: [i], x: at(ex), y: at(ey) } : { kind: 'move', ids: [i], x: at(ex), y: at(ey) });
      }
      if (runFrames(step, 4).ran === 0) break;
    }
    const gunFires = fires.filter((s) => idOf(s) === 'spg_long_range').length;
    const hurt = specials.filter((i) => idOf(i) !== 'spg_long_range' && (w.sim.state.alive[i] === 0 || w.sim.state.hp[i] < w.sim.unitTypes[w.sim.state.typeIdx[i]].hp)).length;
    return { tick: w.sim.tickCount, hash: w.sim.hash(), digest: w.runtime?.digest() ?? 0, built, gunFires, hurt };
  }

  it('4,000 ticks: all three built, the gun fires, a carrier is hit, no throw, and the same hash on two runs', () => {
    const a = played(4000);
    const b = played(4000);
    expect(a.tick).toBe(4000);
    expect([...a.built].sort()).toEqual(['air_medevac_heli', 'spg_long_range', 'veh_ambulance']);
    // They play, not just stand: the gun fires, and the carriers driven at the enemy are hit (hurt or killed).
    expect(a.gunFires).toBeGreaterThan(0);
    expect(a.hurt).toBeGreaterThan(0);
    expect([b.hash, b.digest]).toEqual([a.hash, a.digest]);
  }, 120_000);
});
