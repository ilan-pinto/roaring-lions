import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { matchDigest, validateConfig, type MatchConfig } from '@lions/net';
import { structures, units } from '@lions/data';
import { buildMatchWorld, matchTick, type MatchWorld } from './match-world';
import { offlineConfig } from './offline-match';
import { VERSUS_HELD_UNITS, versusRoster, withoutMissileStock, withoutSupply, type VersusRosterUnit } from './versus-roster';

// GH-3283 (the missile resupply design, section 6): a room fields its missile teams without a stock and its supply points without a supply, unless its
// config says `missileStock: true`. The shipped data has neither yet, so this spec puts the switch-on's data in itself (`switchOn`, literals from the
// design's section 4), reads each room before and after, and puts the data back.

type Json = Record<string, unknown>;
type AreaJson = Record<string, unknown>;
const U = units as unknown as Record<string, Json>;
const S = structures as unknown as Record<string, Json>;

/** The teams that carry a stock, the carriers and the buildings that refill it, as the design names them. `at_nlos_team` is held out of a room. */
const TEAMS = ['at_team', 'at_nlos_team', 'atgm_cell'];
const CARRIERS = ['ifv_namer', 'apc_eitan', 'apc_kipod'];
const SUPPLIES = ['camp', 'kdf_forward_camp', 'kdf_workshop', 'militia_weapons_workshop'];

/** Lays the switch-on's data over the shipped types, in place, and returns the undo. */
function switchOn(): () => void {
  const undo: (() => void)[] = [];
  const put = (o: Json, key: string, value: unknown): void => {
    const had = key in o;
    const was = o[key];
    undo.push(() => { if (had) o[key] = was; else delete o[key]; });
    o[key] = value;
  };
  for (const id of TEAMS) put(U[id], 'weapons', (U[id].weapons as Json[]).map((w) => ({ ...w, magazine: 4, hold_last: 2 })));
  const addArea = (o: Json, more: AreaJson[]): void => {
    const aura = (o.aura ?? {}) as { area?: AreaJson[] };
    put(o, 'aura', { ...aura, area: [...(aura.area ?? []), ...more] });
  };
  for (const id of CARRIERS) {
    addArea(U[id], [
      { radius: 2, affects: 'foot', stationary: true, restock_s: 15 },
      { radius: 1, affects: 'passengers', stationary: true, restock_s: 15 },
    ]);
  }
  for (const id of SUPPLIES) addArea(S[id], [{ radius: 4, affects: 'foot', restock_s: 15 }]);
  return () => { for (const f of undo.reverse()) f(); };
}

type Seats = readonly ['kdf' | 'sarim', 'kdf' | 'sarim'];
function room(map: string, factions: Seats, over: Partial<MatchConfig> = {}): MatchConfig {
  const flip = factions[0] === 'sarim' && factions[1] === 'kdf';
  const seat = (s: 0 | 1) => ({ seat: s, side: flip ? 1 - s : s, faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  const c = validateConfig({
    matchId: 'M', code: 'ABCDEF', seed: 3283, map, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' },
    hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0, ...over,
  });
  if (c === null) throw new Error('bad fixture');
  return c;
}

/** Every kind of room there is: each builds its world down a different path. */
const ROOMS: readonly (readonly [string, () => MatchConfig])[] = [
  ['mirror', () => room('wadi_tarfan', ['kdf', 'kdf'])],
  ['placed (KDF v Sarim, camp mode)', () => room('wadi_tarfan', ['kdf', 'sarim'], { winMode: 'camp' })],
  ['economy (KDF v Sarim)', () => room('tel_marum', ['kdf', 'sarim'])],
  ['economy, a Sarim host', () => room('tel_marum', ['sarim', 'kdf'])],
  ['works-only', () => room('tel_marum', ['kdf', 'kdf'], { fieldWorks: true })],
];

const TICKS = 1200; // one minute: the forces are ordered at each other and the missile teams fire inside it

/** One room's whole record: what it registers, the hash both machines compare on every tick, and every event. Both sides march on each other. */
function record(w: MatchWorld, ticks = TICKS): { types: string; buildings: string; digests: number[]; events: string } {
  const digests: number[] = [];
  const events: string[] = [];
  const digest = (): number => matchDigest(w.sim.hash(), w.runtime?.digest() ?? 0, 0);
  digests.push(digest());
  for (const side of [0, 1] as const) {
    const foe = w.bySide[side === 0 ? 1 : 0][0];
    w.sim.queueCommand({ kind: 'attackMove', ids: [...w.bySide[side]], x: w.sim.state.posX[foe], y: w.sim.state.posY[foe] });
  }
  for (let t = 0; t < ticks; t++) {
    events.push(JSON.stringify(matchTick(w)));
    digests.push(digest());
  }
  return { types: JSON.stringify(w.sim.unitTypes), buildings: JSON.stringify(w.sim.structureTypes), digests, events: events.join('\n') };
}

/** The first tick two records part at, -1 when they never do: a readable failure, where the whole array is not. */
function partsAt(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i;
  return -1;
}

describe('GH-3283: a room keeps missiles without limit', () => {
  // Read while the shipped data is still today's.
  const rosterToday = JSON.stringify(versusRoster());
  const today = new Map<string, ReturnType<typeof record>>();
  let undo = (): void => undefined;
  beforeAll(() => {
    for (const [name, config] of ROOMS) today.set(name, record(buildMatchWorld(config())));
    undo = switchOn();
  }, 240_000);
  afterAll(() => undo());

  it('the fixture is the switch-on: three teams with four missiles, seven supply points, and none of it in today\'s data', () => {
    for (const id of TEAMS) expect((U[id].weapons as Json[])[0], id).toMatchObject({ magazine: 4, hold_last: 2 });
    for (const o of [...CARRIERS.map((id) => U[id]), ...SUPPLIES.map((id) => S[id])]) expect(JSON.stringify(o.aura), String(o.id)).toContain('restock_s');
    expect(rosterToday).not.toMatch(/restock_s|hold_last|"magazine":4/);
    expect(TEAMS.filter((id) => VERSUS_HELD_UNITS.has(id))).toEqual(['at_nlos_team']);
  });

  it('the roster a room registers equals today\'s, byte for byte, with the switch-on\'s data in', () => {
    expect(JSON.stringify(versusRoster())).toBe(rosterToday);
  });

  it.each(ROOMS)('%s: the same types, the same hash on every tick and the same events as today', (name, config) => {
    const was = today.get(name);
    if (was === undefined) throw new Error('no record');
    const now = record(buildMatchWorld(config()));
    expect(now.types).toBe(was.types);
    expect(now.buildings).toBe(was.buildings);
    expect(partsAt(now.digests, was.digests)).toBe(-1);
    expect(now.events === was.events).toBe(true);
  }, 120_000);

  it.each(ROOMS)('%s: with the setting on the stocks are real, and the hash parts from a closed room\'s before the first tick', (name, config) => {
    const was = today.get(name);
    if (was === undefined) throw new Error('no record');
    const w = buildMatchWorld({ ...config(), missileStock: true });
    const stocked = w.sim.unitTypes.filter((t) => t.weapons.some((x) => x.magazine === 4)).map((t) => t.id).sort();
    expect(stocked).toEqual(['at_team', 'atgm_cell']);
    expect(w.sim.unitTypes.filter((t) => t.aura?.some((e) => e.restockTicks > 0) === true).map((t) => t.id).sort()).toEqual([...CARRIERS].sort());
    expect(w.sim.structureTypes.filter((t) => t.aura?.supplies === true).map((t) => t.id).sort()).toEqual([...SUPPLIES].sort());
    expect(partsAt(record(w, 1).digests, was.digests)).toBe(0);
  }, 60_000);

  it('an offline match against the computer is closed too, the bought long-range team included', () => {
    const c = offlineConfig({ map: 'tel_marum', matchup: 'kdf', callsign: 'Ari', computerName: 'Computer', build: 't+0', seed: 3283, owned: new Set(['at_nlos_team']) });
    const w = buildMatchWorld(c);
    expect(w.sim.unitTypes.map((t) => t.id)).toContain('at_nlos_team');
    expect(w.sim.unitTypes.filter((t) => t.weapons.some((x) => x.magazine >= 0)).map((t) => t.id)).toEqual([]);
    const open = buildMatchWorld({ ...c, missileStock: true });
    expect(open.sim.unitTypes.filter((t) => t.weapons.some((x) => x.magazine >= 0)).map((t) => t.id).sort()).toEqual([...TEAMS].sort());
  });

  it('a skirmish with no camp is closed too, where the long-range team stands in for a standard team (GH-3349)', () => {
    const c = offlineConfig({ map: 'tel_marum', matchup: 'mirror', callsign: 'Ari', computerName: 'Computer', build: 't+0', seed: 3283, owned: new Set(['at_nlos_team']), swaps: ['at_nlos_team'] });
    const stocked = (w: MatchWorld): string[] => w.sim.unitTypes.filter((t) => t.weapons.some((x) => x.magazine >= 0)).map((t) => t.id).sort();
    const w = buildMatchWorld(c);
    const nlos = w.sim.unitTypes.findIndex((t) => t.id === 'at_nlos_team');
    expect(w.bySide[0].some((id) => w.sim.state.typeIdx[id] === nlos)).toBe(true);
    expect(stocked(w)).toEqual([]);
    expect(stocked(buildMatchWorld({ ...c, missileStock: true }))).toEqual([...TEAMS].sort());
  });
});

describe('withoutMissileStock', () => {
  const unit = (over: Json): VersusRosterUnit => ({ id: 'u', ...over }) as unknown as VersusRosterUnit;
  const restock = { radius: 2, affects: 'foot', stationary: true, restock_s: 15 };
  const heal = { radius: 3, affects: 'foot', heal_per_s: 0.01, heal_cap: 1 };

  it('drops the stock and what is saved of it from every weapon, as a copy, and touches nothing else', () => {
    const team = unit({ weapons: [{ id: 'a', damage: 9, magazine: 4, hold_last: 2 }, { id: 'b' }] });
    expect(withoutMissileStock(team)).toEqual({ id: 'u', weapons: [{ id: 'a', damage: 9 }, { id: 'b' }] });
    expect((team as unknown as { weapons: Json[] }).weapons[0].magazine).toBe(4);
  });
  it('drops a supply effect whole, and the aura with its last one; an effect that also does something else keeps that', () => {
    expect(withoutMissileStock(unit({ weapons: [], aura: { area: [restock] } }))).toEqual({ id: 'u', weapons: [] });
    expect(withoutMissileStock(unit({ weapons: [], aura: { area: [heal, restock] } }))).toEqual({ id: 'u', weapons: [], aura: { area: [heal] } });
    expect(withoutMissileStock(unit({ weapons: [], aura: { area: [{ ...heal, restock_s: 15 }] } }))).toEqual({ id: 'u', weapons: [], aura: { area: [heal] } });
  });
  it('an aircraft that rearms at its base keeps its stores: they are not a missile team\'s stock', () => {
    const plane = unit({ weapons: [{ id: 'bomb', magazine: 2 }], sortie: { rearm_s: 60 } });
    expect(withoutMissileStock(plane)).toBe(plane);
  });
  it('a type with nothing to drop is the same object, a type with no weapons too', () => {
    for (const u of [unit({ weapons: [{ id: 'a' }] }), unit({}), unit({ weapons: [], aura: { area: [heal] } }), unit({ aura: { sensor: { sight: 9 } } })]) expect(withoutMissileStock(u)).toBe(u);
  });
  it('a building loses its supply and keeps its garrison, its sensor and its repairs', () => {
    const sensor = { sight: 10, optics: 1 };
    expect(withoutSupply({ id: 's', aura: { area: [restock], sensor } })).toEqual({ id: 's', aura: { sensor } });
    expect(withoutSupply({ id: 's', aura: { area: [restock] } })).toEqual({ id: 's' });
    const plain = { id: 's', aura: { area: [heal], sensor } };
    expect(withoutSupply(plain)).toBe(plain);
  });
});
