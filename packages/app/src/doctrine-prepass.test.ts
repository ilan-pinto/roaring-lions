// GH-1383 slice 2: the doctrine pre-pass (design docs/superpowers/specs/2026-11-17-doctrines-design.md §5, T1b, T2).
// Every expectation below that is a number or a menu is a LITERAL, read off the six pick files and §3.3's table, never
// imported from the code under test.
import { describe, expect, it } from 'vitest';
import { applyDoctrine, doctrines, resolveDoctrine, units } from '@lions/data';
import { matchDigest, sidesOfFactions, validateConfig, type MatchConfig } from '@lions/net';
import { doctrinePrepass, NO_PICKS, priceUnder, resolvedDoctrineOf } from './doctrine-prepass';
import { buildMatchWorld, matchTick, matchUnitInfo, type MatchWorld } from './net/match-world';
import { productionOf } from './net/outcome';
import { versusRoster } from './net/versus-roster';

function config(map: string, factions: ['kdf' | 'sarim', 'kdf' | 'sarim'], seed = 20260727): MatchConfig {
  const sides = sidesOfFactions(factions);
  const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed, map, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 });
  if (c === null) throw new Error('bad fixture');
  return c;
}

const ECONOMY = config('tel_marum', ['kdf', 'sarim']);
const KDF_ARMOUR_MENU = ['mbt_lavi', 'ifv_namer', 'apc_eitan', 'inf_squad', 'at_team', 'mortar_team', 'recon_drone', 'dozer_d9', 'inf_medic_squad', 'apc_kipod'];
const SARIM_RAID_MENU = ['sarim_rifles', 'gun_truck', 'manpad_team', 'recoilless_team', 'technical', 'moto_rpg', 'rpg_team', 'militia_cell', 'mortar_crew', 'paramotor'];

/** The orders both worlds are driven by: a Lavi, an IFV and a rifle squad for the KDF seat; a technical, a gun truck and a moto-RPG for the Sarim seat. */
const BUYS: readonly (readonly [0 | 1, string])[] = [
  [0, 'mbt_lavi'], [0, 'ifv_namer'], [1, 'technical'], [1, 'gun_truck'], [1, 'moto_rpg'], [0, 'inf_squad'], [1, 'manpad_team'],
];

function drive(w: MatchWorld, ticks: number): number[] {
  const digests: number[] = [matchDigest(w.sim.hash(), w.runtime?.digest() ?? NaN, 0)];
  for (let t = 1; t <= ticks; t++) {
    if (t === 1) for (const [side, unit] of BUYS) w.sim.queueCommand({ kind: 'build', side, unit, line: 0 });
    matchTick(w);
    if (t % 100 === 0) digests.push(matchDigest(w.sim.hash(), w.runtime?.digest() ?? NaN, 0));
  }
  return digests;
}

/**
 * The oracle world: NO pick, but the shipped files edited IN PLACE to the literal values §3.3 gives `kdf_armour` and
 * `sarim_raid`, then restored. It never goes through `doctrinePrepass`'s ops, so it is hand-written unit JSON and doctrine
 * JSON the sim is handed, which is all the sim ever sees of a doctrine (T1b). `run` is called with the built world while the edits
 * STAND: the runtime's catalogue holds the shipped unit objects themselves, so restoring them first would price every buy at the base.
 */
function withLiteralWorld<R>(laviPrice: number, run: (w: MatchWorld) => R): R {
  const price = units as unknown as Record<string, { cost: { logistics: number } }>;
  const doc = doctrines as unknown as Record<'kdf' | 'sarim', { menu: string[]; pop_cap: number }>;
  const keep = { kdf: { menu: doc.kdf.menu, pop_cap: doc.kdf.pop_cap }, sarim: { menu: doc.sarim.menu, pop_cap: doc.sarim.pop_cap } };
  const was: Record<string, number> = {};
  const set = (id: string, v: number): void => {
    was[id] = price[id].cost.logistics;
    price[id].cost.logistics = v;
  };
  try {
    set('mbt_lavi', laviPrice);
    set('ifv_namer', 605);
    set('inf_squad', 308);
    set('at_team', 245);
    set('technical', 315);
    set('gun_truck', 354);
    set('manpad_team', 218);
    set('moto_rpg', 230);
    doc.kdf.menu = [...KDF_ARMOUR_MENU];
    doc.kdf.pop_cap = 42;
    doc.sarim.menu = [...SARIM_RAID_MENU];
    doc.sarim.pop_cap = 49;
    return run(buildMatchWorld(ECONOMY));
  } finally {
    for (const [id, v] of Object.entries(was)) price[id].cost.logistics = v;
    doc.kdf.menu = keep.kdf.menu;
    doc.kdf.pop_cap = keep.kdf.pop_cap;
    doc.sarim.menu = keep.sarim.menu;
    doc.sarim.pop_cap = keep.sarim.pop_cap;
  }
}

describe('doctrinePrepass (T2: no doctrine, no change)', () => {
  const roster = versusRoster();

  it('with no pick it hands back the roster itself and the base\'s own menu arrays, by reference', () => {
    const p = doctrinePrepass(roster, ['kdf', 'sarim'], NO_PICKS);
    expect(p.registered).toBe(roster);
    expect(p.catalogueBySide[0]).toBe(roster);
    expect(p.catalogueBySide[1]).toBe(roster);
    expect(p.doctrineBySide[0].menu).toBe(doctrines.kdf.menu);
    expect(p.doctrineBySide[1].menu).toBe(doctrines.sarim.menu);
    expect(p.doctrineBySide[0].popCap).toBe(40);
    expect(p.doctrineBySide[1].popCap).toBe(56);
  });

  it('applyDoctrine of the unpicked base is the unit itself, for every shipped unit (toBe, not toEqual)', () => {
    for (const faction of ['kdf', 'sarim'] as const) {
      const none = resolveDoctrine(doctrines[faction], null);
      for (const u of Object.values(units)) expect(applyDoctrine(u, none), `${faction} ${u.id}`).toBe(u);
    }
  });

  it('with a pick, a unit no op names is the very object in the roster; a priced one is a copy that differs in cost.logistics alone', () => {
    const p = doctrinePrepass(roster, ['kdf', 'sarim'], ['kdf_armour', 'sarim_raid']);
    const priced = new Set(['mbt_lavi', 'ifv_namer', 'inf_squad', 'at_team', 'gun_truck', 'manpad_team', 'technical', 'moto_rpg']);
    let copies = 0;
    roster.forEach((u, k) => {
      if (!priced.has(u.id)) {
        expect(p.registered[k], u.id).toBe(u);
        expect(p.catalogueBySide[0][k], u.id).toBe(u);
        return;
      }
      copies++;
      expect(p.registered[k], u.id).not.toBe(u);
      expect({ ...p.registered[k], cost: { ...p.registered[k].cost, logistics: 0 } }, u.id).toEqual({ ...u, cost: { ...u.cost, logistics: 0 } });
    });
    expect(copies).toBe(priced.size);
  });

  it('each side\'s catalogue carries only its own doctrine\'s prices; the registered roster carries both', () => {
    const p = doctrinePrepass(roster, ['kdf', 'sarim'], ['kdf_armour', 'sarim_raid']);
    const at = (list: readonly (typeof roster)[number][], id: string): number => (list.find((u) => u.id === id) as { cost: { logistics: number } }).cost.logistics;
    expect(at(p.catalogueBySide[0], 'mbt_lavi')).toBe(860);
    expect(at(p.catalogueBySide[1], 'mbt_lavi')).toBe(906);
    expect(at(p.catalogueBySide[1], 'technical')).toBe(315);
    expect(at(p.catalogueBySide[0], 'technical')).toBe(331);
    expect(at(p.registered, 'mbt_lavi')).toBe(860);
    expect(at(p.registered, 'technical')).toBe(315);
  });

  it('refuses a pick this build does not ship, one of the other faction, and a prototype key', () => {
    expect(() => resolvedDoctrineOf('kdf', 'nope')).toThrow(/not shipped/);
    expect(() => resolvedDoctrineOf('kdf', '__proto__')).toThrow(/not shipped/);
    expect(() => resolvedDoctrineOf('kdf', 'toString')).toThrow(/not shipped/);
    expect(() => resolvedDoctrineOf('kdf', 'sarim_raid')).toThrow(/extends/);
    expect(resolvedDoctrineOf('kdf', 'kdf_armour').id).toBe('kdf_armour');
  });

  it('priceUnder reads own keys only', () => {
    const d = resolvedDoctrineOf('kdf', 'kdf_armour');
    expect(priceUnder(d, 'mbt_lavi', 906)).toBe(860);
    expect(priceUnder(d, 'heli_peten', 402)).toBe(402);
    expect(priceUnder(d, '__proto__', 7)).toBe(7);
    expect(priceUnder(d, 'constructor', 7)).toBe(7);
  });
});

describe('buildMatchWorld with a pick (T1b, T2d): the sim saw only JSON', () => {
  it('a room with no pick holds the base doctrines by reference, and a pick anywhere but a KDF-v-Sarim economy room throws', () => {
    const w = buildMatchWorld(ECONOMY);
    expect(w.doctrineBySide[0].menu).toBe(doctrines.kdf.menu);
    expect(w.doctrineBySide[1].menu).toBe(doctrines.sarim.menu);
    expect(w.doctrineBySide[0].id).toBeNull();
    expect(() => buildMatchWorld(config('tel_marum', ['kdf', 'kdf']), ['kdf_armour', null])).toThrow(/economy room/);
  });

  it('a picked room: the menu, the cap, the prices and the purses are the resolved ones, by side', () => {
    const w = buildMatchWorld(ECONOMY, ['kdf_armour', 'sarim_raid']);
    expect(w.doctrineBySide[0].menu).toEqual(KDF_ARMOUR_MENU);
    expect(w.doctrineBySide[1].menu).toEqual(SARIM_RAID_MENU);
    const info = matchUnitInfo(w);
    expect(info('mbt_lavi', 0)?.logistics).toBe(860);
    expect(info('apc_kipod', 0)).not.toBeNull();
    expect(info('heli_peten', 0)).toBeNull();
    expect(info('technical', 1)?.logistics).toBe(315);
    expect(info('atgm_cell', 1)).toBeNull();
    const rt = w.runtime;
    if (rt === null) throw new Error('no runtime');
    expect(rt.populationView(0)?.cap).toBe(42);
    expect(rt.populationView(1)?.cap).toBe(49);
    // The purses are the faction's own, untouched (no purse op in v1).
    expect(rt.logisticsOf(0)).toBe(1500);
    expect(rt.logisticsOf(1)).toBe(2400);
    // The runtime CHARGES the doctrine price, not the unit file's.
    w.sim.queueCommand({ kind: 'build', side: 0, unit: 'mbt_lavi', line: 0 });
    matchTick(w);
    expect(rt.logisticsOf(0)).toBe(1500 - 860);
  });

  it('the outcome rule prices a side\'s cheapest armed unit at the doctrine\'s price, not the unit file\'s', () => {
    // A stub runtime: one living, idle line and a purse of 150 on both sides. The Lavi's file price is 906, so only a doctrine that charges 100 can field one.
    const rt = { productionLines: () => [{ alive: true, current: null, items: [] as string[] }], logisticsOf: () => 150, popCapped: () => false };
    const world = (price: number): Parameters<typeof productionOf>[0] => {
      const d = { ...resolvedDoctrineOf('kdf', null), menu: ['mbt_lavi'], prices: { mbt_lavi: price } };
      return { runtime: rt, factions: ['kdf', 'kdf'], doctrineBySide: [d, d], winMode: null };
    };
    expect(productionOf(world(100))?.canField(0)).toBe(true);
    expect(productionOf(world(100))?.canField(1)).toBe(true);
    // The control that makes the line above the doctrine's: the same purse against the file's own price cannot field one.
    expect(productionOf(world(906))?.canField(0)).toBe(false);
  });

  it('T2d: a doctrine room\'s sim.hash() at tick 0 is the unpicked room\'s, byte for byte', () => {
    const base = buildMatchWorld(ECONOMY);
    for (const picks of [['kdf_armour', 'sarim_raid'], ['kdf_airmobile', null], [null, 'sarim_militia'], ['kdf_urban', 'sarim_standoff']] as const) {
      const w = buildMatchWorld(ECONOMY, picks);
      expect(w.sim.hash(), picks.join('/')).toBe(base.sim.hash());
    }
  });

  it('T1b: the picked world and a hand-written literal world agree at tick 0 and after 600 ticks of the same orders, purchases included', () => {
    const picked = drive(buildMatchWorld(ECONOMY, ['kdf_armour', 'sarim_raid']), 600);
    const literal = withLiteralWorld(860, (w) => drive(w, 600));
    expect(picked).toEqual(literal);
    // The orders bought: the purse moved, so the digest is not the tick-0 one all the way down (a vacuous pass would read it so).
    expect(new Set(picked).size).toBeGreaterThan(3);
  });

  it('T1b falsification: a literal world that charges a Lavi 861 reads a different digest from the first Lavi purchase', () => {
    const picked = drive(buildMatchWorld(ECONOMY, ['kdf_armour', 'sarim_raid']), 100);
    const off = withLiteralWorld(861, (w) => drive(w, 100));
    expect(off[0]).toBe(picked[0]);
    expect(off[1]).not.toBe(picked[1]);
  });

  it('and the base world is not the picked world (the control: the doctrine moves the run)', () => {
    expect(drive(buildMatchWorld(ECONOMY), 600)).not.toEqual(drive(buildMatchWorld(ECONOMY, ['kdf_armour', 'sarim_raid']), 600));
  });
});
