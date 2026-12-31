import { describe, it, expect } from 'vitest';
import { units } from '@lions/data';
import type { MatchConfig } from '@lions/net';
import { versusSpawns, campOf, factionsBySide, versusForceOf, versusUnitTypes, VERSUS_KDF, VERSUS_SARIM, VERSUS_SARIM_TEL_MARUM, VERSUS_SARIM_WADI_TARFAN, VERSUS_SARIM_WADI_TARFAN_L } from './versus-force';
import { unitCost } from './outcome';
import { SANDBOX_KDF } from '../sandbox-force';
import { parseMap } from '@lions/data';
import { maps } from '@lions/data/content';
import { versusAnchors } from './versus-seats';
import { buildWorld } from './versus-world.test-helper';

describe('the versus force is the sandbox force plus a second Spike team', () => {
  const atTeams = (force: readonly (readonly [string, number, number])[]) => force.filter(([id]) => id === 'at_team');

  it('leaves the single-player sandbox force alone (the golden gate photographs it)', () => {
    expect(SANDBOX_KDF).toHaveLength(14);
    expect(atTeams(SANDBOX_KDF)).toEqual([['at_team', 1, -2]]);
  });

  it('adds exactly one at_team, appended so every earlier placement keeps its index', () => {
    expect(VERSUS_KDF.slice(0, SANDBOX_KDF.length)).toEqual(SANDBOX_KDF);
    expect(VERSUS_KDF).toHaveLength(SANDBOX_KDF.length + 1);
    expect(atTeams(VERSUS_KDF)).toEqual([
      ['at_team', 1, -2],
      ['at_team', 1, 2],
    ]);
    const spots = VERSUS_KDF.map(([, dx, dy]) => `${dx},${dy}`);
    expect(new Set(spots).size).toBe(spots.length);
  });

  it('fields two at_team per side on a real map', () => {
    const { sim, typeOf, map } = buildWorld('beit_sahwan_outskirts');
    const force = versusSpawns(sim, typeOf, versusAnchors(map));
    const at = typeOf.get('at_team');
    for (const side of [0, 1] as const) {
      expect(force.bySide[side].filter((id) => sim.state.typeIdx[id] === at)).toHaveLength(2);
    }
  });
});

describe('versusSpawns', () => {
  // GH-1360 S4: the two exact-mirror tests that stood here ("the second at_team on the exact mirrored tiles", "side 1 is side 0's formation
  // mirrored through its own anchor") are retired with the thing they pinned: each end now stands in the assembly layout facing the other
  // end, so its tiles are the layout's, not the table's offsets mirrored. What replaces them, and fails if a layout is scrambled, swapped or
  // skipped, is `tools/src/start_layout_s4.test.ts` (facing, class rows, ids in table order, 0 overlapping pairs, the move ratchet).
  for (const mapId of ['beit_sahwan_outskirts', 'tel_marum'] as const) {
    it(`fields the same KDF force on each side, nothing else, on open ground (${mapId})`, () => {
      const { sim, typeOf, map } = buildWorld(mapId);
      const force = versusSpawns(sim, typeOf, versusAnchors(map));
      expect(force.bySide[0]).toHaveLength(VERSUS_KDF.length);
      expect(force.bySide[1]).toHaveLength(VERSUS_KDF.length);
      expect(sim.entityCount).toBe(2 * VERSUS_KDF.length);
      for (let i = 0; i < sim.entityCount; i++) {
        expect([0, 1]).toContain(sim.state.side[i]);
        const tx = sim.state.posX[i] >> 16;
        const ty = sim.state.posY[i] >> 16;
        expect(sim.blocked[ty * sim.width + tx]).toBe(0);
      }
    });
  }

  it('is deterministic: two worlds spawn identical states', () => {
    const a = buildWorld('beit_sahwan_outskirts');
    const b = buildWorld('beit_sahwan_outskirts');
    versusSpawns(a.sim, a.typeOf, versusAnchors(a.map));
    versusSpawns(b.sim, b.typeOf, versusAnchors(b.map));
    expect(a.sim.hash()).toBe(b.sim.hash());
  });

  it("a camp is its END's anchor", () => {
    const anchors = { friendly: [5, 24] as const, hostile: [40, 24] as const };
    expect(campOf(anchors, 'friendly')).toEqual([5, 24]);
    expect(campOf(anchors, 'hostile')).toEqual([40, 24]);
  });
});

describe('KDF vs Sarim (2026-10-14)', () => {
  const value = (force: readonly (readonly [string, number, number])[]): number => force.reduce((sum, [id]) => sum + unitCost(id), 0);
  const factionOf = (id: string): string => (units as Record<string, { faction: string }>)[id].faction;

  it('the mirror is untouched: the same spawn, tick for tick, as before KDF vs Sarim existed', () => {
    // Pinned from the tree before this change (`versusSpawns` with no factions, 200 ticks).
    // Re-pinned 2026-10-14 for targeted fire (GH-420): two per-unit columns, focusTarget and focusLost, join the sim hash. No behaviour moved: with their hashArray lines removed, both maps reproduce the old values. Was 873892333 / 3176591845.
    // Re-pinned 2026-10-22 for beit's versus seats (`versus-seats.ts`): seat 1 moved from
    // town_center (31,22) to (40,24) after the probe read the mirror west 38 / east 10.
    // The spawn moved and nothing else. Was 580559085. tel_marum re-pinned the same day when
    // its seat 0 moved from start_line (24,44) to (24,46) (the lead's ruling). Was 1260439781.
    // Re-pinned when wounds opened to versus (the lead, 23 Oct 2026): the two wounded types join the roster, every infantry type keeps hull.wounds, and the wound block is in the hash.
    // Was 3296182002 (beit) and 1524988923 (tel).
    // tel_marum re-pinned 24 Oct 2026 when its seat 0 moved from (24,46) to (27,45) (GH-774). The spawn moved and nothing else. Was 280818962.
    // beit re-pinned 24 Oct 2026 for its seat 1 at (40,23) (GH-561): the spawn moved and nothing else. Was 2485993817.
    // Re-pinned 25 Oct 2026 for GH-421 Stage 2 (vehicle avoidance): the columns sepWait and sepLast join the hash and nothing else moved (with their hashArray lines removed the old values read back). Was 1732930723 (beit) and 792859212 (tel).
    // tel_marum re-pinned for its seat 1 at (29,17) (GH-421 Stage 2 rebalance): the spawn moved. Was 52130380.
    // beit re-pinned 28 Oct 2026 for its seat 0 at (4,22) (GH-560 Task 7B): the spawn moved and nothing else. Was 695551139.
    // Re-pinned for GH-884 (5 Nov 2026): mbt_lavi gained hull.aps.reserve, so a room that registers the KDF roster turns apsStockLive on and folds its marker word and two columns; with that fold disabled the old values read back (watched). Was 4158212441 (beit) and 682632360 (tel).
    // tel_marum was 2541694446 before GH-1360 S1 (placeOnOpen refuses occupied tiles; tel_marum spawn moved).
    // Re-pinned for GH-1360 S4 (each end stands in the assembly layout facing the other end): the spawn moved and nothing else (ids, types and sides
    // are the tables'; `tools/src/start_layout_s4.test.ts` pins facing, rows and the move bound). Was 3497186305 (beit) and 2673683950 (tel).
    const want: Record<string, number> = { beit_sahwan_outskirts: 918580220, tel_marum: 1645840476 };
    for (const mapId of ['beit_sahwan_outskirts', 'tel_marum'] as const) {
      for (const factions of [undefined, ['kdf', 'kdf'] as const]) {
        const { sim, typeOf, map } = buildWorld(mapId);
        versusSpawns(sim, typeOf, versusAnchors(map), factions);
        for (let i = 0; i < 200; i++) sim.tick();
        expect(sim.hash()).toBe(want[mapId]);
      }
    }
  });

  it('the Sarim force is opposition units only, worth the KDF force to within 5%', () => {
    for (const [id] of VERSUS_SARIM) expect(['sarim', 'rif', 'ashwar']).toContain(factionOf(id));
    const kdf = value(VERSUS_KDF);
    const sarim = value(VERSUS_SARIM);
    expect(Math.abs(sarim - kdf) / kdf).toBeLessThan(0.05);
    const spots = VERSUS_SARIM.map(([, dx, dy]) => `${dx},${dy}`);
    expect(new Set(spots).size).toBe(spots.length);
  });

  it('is the force the probe measured: a change here re-runs the probe and the PR table', () => {
    const counts: Record<string, number> = {};
    for (const [id] of VERSUS_SARIM) counts[id] = (counts[id] ?? 0) + 1;
    expect(counts).toEqual({ sarim_rifles: 2, atgm_cell: 14, gun_truck: 6, manpad_team: 2, rocket_battery: 2 });
    expect(value(VERSUS_SARIM)).toBe(6736);
    expect(value(VERSUS_KDF)).toBe(6664);
  });

  it('a faction fields its own force', () => {
    expect(versusForceOf('kdf')).toBe(VERSUS_KDF);
    expect(versusForceOf('sarim')).toBe(VERSUS_SARIM);
  });

  // LD1: the KDF is side 0; a Sarim host is side 1 at the friendly end.
  for (const ends of [['friendly', 'hostile'], ['hostile', 'friendly']] as const) {
    const factions = ['kdf', 'sarim'] as const;
    it(`each side spawns its faction's force on open ground (KDF side 0 at the ${ends[0]} end, tel_marum)`, () => {
      const { sim, typeOf, map } = buildWorld('tel_marum');
      const force = versusSpawns(sim, typeOf, versusAnchors(map), factions, ends);
      for (const side of [0, 1] as const) {
        const want = versusForceOf(factions[side]).map(([id]) => id);
        expect(force.bySide[side].map((i) => sim.unitTypes[sim.state.typeIdx[i]].id)).toEqual(want);
        for (const i of force.bySide[side]) {
          expect(sim.state.side[i]).toBe(side);
          expect(sim.blocked[(sim.state.posY[i] >> 16) * sim.width + (sim.state.posX[i] >> 16)]).toBe(0);
        }
      }
    });
  }

  it('factions are read by SIDE from the shared config; no config is the mirror', () => {
    const cfg = (a: 'kdf' | 'sarim', b: 'kdf' | 'sarim') => ({ seats: [{ side: 0, faction: a }, { side: 1, faction: b }] }) as unknown as MatchConfig;
    expect(factionsBySide(cfg('sarim', 'kdf'))).toEqual(['sarim', 'kdf']);
    expect(factionsBySide({ seats: [{ side: 1, faction: 'sarim' }, { side: 0, faction: 'kdf' }] } as unknown as MatchConfig)).toEqual(['kdf', 'sarim']);
    expect(factionsBySide(null)).toEqual(['kdf', 'kdf']);
  });

  it('the mesh roster is both factions\' forces', () => {
    const roster = versusUnitTypes(['kdf', 'sarim']);
    for (const [id] of [...VERSUS_KDF, ...VERSUS_SARIM]) expect(roster.has(id)).toBe(true);
    expect(versusUnitTypes(['kdf', 'kdf']).has('atgm_cell')).toBe(false);
  });

  it('both seats of one KDF-vs-Sarim room spawn the same world', () => {
    const a = buildWorld('tel_marum');
    const b = buildWorld('tel_marum');
    versusSpawns(a.sim, a.typeOf, versusAnchors(a.map), ['kdf', 'sarim'], ['hostile', 'friendly']);
    versusSpawns(b.sim, b.typeOf, versusAnchors(b.map), ['kdf', 'sarim'], ['hostile', 'friendly']);
    for (let i = 0; i < 100; i++) { a.sim.tick(); b.sim.tick(); }
    expect(a.sim.hash()).toBe(b.sim.hash());
  });
});

describe('LD1 (N3 Task 2): the spawn end follows the seat, the side follows the faction', () => {
  // The world before LD1 for a Sarim host: Sarim on side 0, at the friendly end.
  // After: Sarim on side 1, at the friendly end. Only the side labels may differ.
  const read = (sim: ReturnType<typeof buildWorld>['sim'], ids: readonly number[]) =>
    ids.map((i) => [sim.unitTypes[sim.state.typeIdx[i]].id, sim.state.posX[i], sim.state.posY[i], sim.state.facing[i]]);
  for (const mapId of ['tel_marum', 'wadi_tarfan'] as const) {
    it(`a Sarim host's side-1 unit k stands where the side-0 Sarim unit k stood, with the same facing (${mapId})`, () => {
      const before = buildWorld(mapId);
      const old = versusSpawns(before.sim, before.typeOf, versusAnchors(before.map), ['sarim', 'kdf']);
      const after = buildWorld(mapId);
      const now = versusSpawns(after.sim, after.typeOf, versusAnchors(after.map), ['kdf', 'sarim'], ['hostile', 'friendly']);
      expect(read(after.sim, now.bySide[1])).toEqual(read(before.sim, old.bySide[0]));
      expect(read(after.sim, now.bySide[0])).toEqual(read(before.sim, old.bySide[1]));
      for (const i of now.bySide[1]) expect(after.sim.state.side[i]).toBe(1);
      for (const i of now.bySide[0]) expect(after.sim.state.side[i]).toBe(0);
    });
    it(`the friendly end's force is placed first, whichever side it is: the same entity ids (${mapId})`, () => {
      const before = buildWorld(mapId);
      const old = versusSpawns(before.sim, before.typeOf, versusAnchors(before.map), ['sarim', 'kdf']);
      const after = buildWorld(mapId);
      const now = versusSpawns(after.sim, after.typeOf, versusAnchors(after.map), ['kdf', 'sarim'], ['hostile', 'friendly']);
      expect(now.bySide[1]).toEqual(old.bySide[0]);
      expect(now.bySide[0]).toEqual(old.bySide[1]);
      expect(now.bySide[1][0]).toBe(0);
    });
  }
  it('refuses two sides on one end', () => {
    const { sim, typeOf, map } = buildWorld('tel_marum');
    expect(() => versusSpawns(sim, typeOf, versusAnchors(map), ['kdf', 'sarim'], ['friendly', 'friendly'])).toThrow(/two ends/);
  });
});

// GH-2990: once a vehicle goes round a parked one and does not stop inside it, the generic Sarim table reads off level in opposite directions on the two Wadi
// Tarfan maps. Each gets a table one unit apart from it. The tables are written out here as LITERALS (the type and place of the one unit), not derived from the
// constants under test.
describe("Sarim's tables on the two Wadi Tarfan maps (GH-2990)", () => {
  const value = (force: readonly (readonly [string, number, number])[]): number => force.reduce((sum, [id]) => sum + unitCost(id), 0);
  const seatsOf = (id: 'wadi_tarfan' | 'wadi_tarfan_l' | 'tel_marum' | 'milh_flats' | 'beit_sahwan_outskirts') => versusAnchors(parseMap(maps[id]));

  it('the small map fields the generic table without its last rocket battery; the large map fields it plus one Kornet team, all a tile forward and a tile along the line', () => {
    expect(VERSUS_SARIM).toHaveLength(26);
    expect(VERSUS_SARIM[25]).toEqual(['rocket_battery', -4, 5]);
    expect(VERSUS_SARIM_WADI_TARFAN).toHaveLength(25);
    expect(VERSUS_SARIM_WADI_TARFAN).toEqual(VERSUS_SARIM.slice(0, 25));
    expect(VERSUS_SARIM_WADI_TARFAN.filter(([id]) => id === 'rocket_battery')).toEqual([['rocket_battery', -4, -5]]);
    expect(VERSUS_SARIM_WADI_TARFAN_L).toHaveLength(27);
    // GH-3293: the large map's whole force stands one tile further forward and one along the line; who is in it, and in which order, does not change.
    expect(VERSUS_SARIM_WADI_TARFAN_L.map(([id]) => id)).toEqual([...VERSUS_SARIM.map(([id]) => id), 'atgm_cell']);
    expect(VERSUS_SARIM_WADI_TARFAN_L.map(([, dx, dy]) => `${dx},${dy}`).join(' ')).toBe(
      '3,-4 3,6 2,-8 2,-6 2,-4 2,-3 2,-1 2,1 2,3 2,5 2,6 2,8 2,10 1,-6 1,1 1,8 -1,-8 -1,-5 -1,-3 -1,0 -1,2 -1,5 -1,7 -1,10 -3,-4 -3,6 1,-2',
    );
    // No two of a table's units are placed on one spot, and the generic table itself did not move.
    for (const t of [VERSUS_SARIM_WADI_TARFAN, VERSUS_SARIM_WADI_TARFAN_L]) expect(new Set(t.map(([, dx, dy]) => `${dx},${dy}`)).size).toBe(t.length);
    expect(value(VERSUS_SARIM)).toBe(6736);
    expect(value(VERSUS_SARIM_WADI_TARFAN)).toBe(6535);
    expect(value(VERSUS_SARIM_WADI_TARFAN_L)).toBe(6971);
  });

  it('each map reads its own table by its seats, and no other map, faction or caller without seats does', () => {
    expect(versusForceOf('sarim', undefined, seatsOf('wadi_tarfan'))).toBe(VERSUS_SARIM_WADI_TARFAN);
    expect(versusForceOf('sarim', undefined, seatsOf('wadi_tarfan_l'))).toBe(VERSUS_SARIM_WADI_TARFAN_L);
    expect(versusForceOf('sarim', undefined, seatsOf('tel_marum'))).toBe(VERSUS_SARIM_TEL_MARUM);
    for (const id of ['milh_flats', 'beit_sahwan_outskirts'] as const) expect(versusForceOf('sarim', undefined, seatsOf(id)), id).toBe(VERSUS_SARIM);
    expect(versusForceOf('sarim')).toBe(VERSUS_SARIM);
    for (const id of ['wadi_tarfan', 'wadi_tarfan_l'] as const) expect(versusForceOf('kdf', undefined, seatsOf(id)), id).toBe(VERSUS_KDF);
    // A handicap is taken from the map's own table.
    expect(versusForceOf('sarim', { rocket_battery: 1 }, seatsOf('wadi_tarfan')).filter(([id]) => id === 'rocket_battery')).toHaveLength(0);
    expect(versusForceOf('sarim', { atgm_cell: 15 }, seatsOf('wadi_tarfan_l')).filter(([id]) => id === 'atgm_cell')).toHaveLength(0);
  });

  it('the large map is entered in the seat table on its own named seats, to the tile: no seat moved', () => {
    const m = maps.wadi_tarfan_l as { markers: Record<string, readonly number[]> };
    expect([m.markers.versus_0, m.markers.versus_1]).toEqual([[20, 20], [75, 75]]);
    const a = seatsOf('wadi_tarfan_l');
    expect([[...a.friendly], [...a.hostile]]).toEqual([[20, 20], [75, 75]]);
  });

  for (const [mapId, n] of [['wadi_tarfan', 25], ['wadi_tarfan_l', 27]] as const) {
    for (const ends of [['friendly', 'hostile'], ['hostile', 'friendly']] as const) {
      it(`a room on ${mapId} spawns Sarim's ${n} units on open ground (KDF at the ${ends[0]} end), and the KDF's as everywhere`, () => {
        const { sim, typeOf, map } = buildWorld(mapId);
        const force = versusSpawns(sim, typeOf, versusAnchors(map), ['kdf', 'sarim'], ends);
        expect(force.bySide[1]).toHaveLength(n);
        expect(force.bySide[0]).toHaveLength(VERSUS_KDF.length);
        const ids = force.bySide[1].map((i) => sim.unitTypes[sim.state.typeIdx[i]].id);
        expect(ids.filter((id) => id === 'rocket_battery')).toHaveLength(mapId === 'wadi_tarfan' ? 1 : 2);
        expect(ids.filter((id) => id === 'atgm_cell')).toHaveLength(mapId === 'wadi_tarfan' ? 14 : 15);
        for (const i of force.bySide[1]) expect(sim.blocked[(sim.state.posY[i] >> 16) * sim.width + (sim.state.posX[i] >> 16)]).toBe(0);
      });
    }
  }
});

describe('a swap puts a special in a standard unit\'s place (GH-3349)', () => {
  /** `VERSUS_KDF` in its own order, as a literal. */
  const STANDARD = ['mbt_lavi', 'mbt_lavi', 'ifv_namer', 'ifv_namer', 'apc_eitan', 'inf_squad', 'inf_squad', 'inf_squad', 'at_team', 'mortar_team', 'jeep_shoded', 'recon_drone', 'dozer_d9', 'heli_peten', 'at_team'];
  const ids = (f: readonly (readonly [string, number, number])[]): string[] => f.map(([id]) => id);

  it('with none, the force is the very array it was', () => {
    expect(ids(VERSUS_KDF)).toEqual(STANDARD);
    expect(versusForceOf('kdf', undefined, undefined, undefined)).toBe(VERSUS_KDF);
    expect(versusForceOf('kdf', undefined, undefined, [])).toBe(VERSUS_KDF);
    expect(versusForceOf('kdf', {}, undefined, [])).toBe(VERSUS_KDF);
  });

  it('the special takes the FIRST placement of its base, on that placement\'s own offsets; nothing else moves', () => {
    const f = versusForceOf('kdf', undefined, undefined, [['inf_grenadier', 'inf_squad'], ['at_nlos_team', 'at_team']]);
    expect(f).toHaveLength(15);
    expect(f[5]).toEqual(['inf_grenadier', 2, -5]);
    expect(f[8]).toEqual(['at_nlos_team', 1, -2]);
    for (let i = 0; i < 15; i++) if (i !== 5 && i !== 8) expect(f[i], String(i)).toBe(VERSUS_KDF[i]);
    // The table itself is not written to.
    expect(ids(VERSUS_KDF)).toEqual(STANDARD);
  });

  it('the level leaves its units at home first, and the swap takes what is left', () => {
    // One Lavi withheld is the LAST one (index 1), so the first becomes the ambush tank.
    expect(ids(versusForceOf('kdf', { mbt_lavi: 1 }, undefined, [['mbt_lavi_camo', 'mbt_lavi']]))).toEqual(['mbt_lavi_camo', ...STANDARD.slice(2)]);
    expect(() => versusForceOf('kdf', { mbt_lavi: 2 }, undefined, [['mbt_lavi_camo', 'mbt_lavi']])).toThrow('versusForceOf: no mbt_lavi is left in the kdf force for mbt_lavi_camo to take the place of');
    expect(() => versusForceOf('kdf', undefined, undefined, [['demo_tzav', 'yahalom_squad']])).toThrow('no yahalom_squad is left');
  });

  it('the mesh roster holds the swapped-in types beside both forces', () => {
    const plain = versusUnitTypes(['kdf', 'kdf']);
    expect(plain.has('spg_long_range')).toBe(false);
    const withSwaps = versusUnitTypes(['kdf', 'kdf'], [[['spg_long_range', 'mortar_team']], [['demo_tzav', 'dozer_d9']]]);
    expect([...withSwaps].filter((id) => !plain.has(id)).sort()).toEqual(['demo_tzav', 'spg_long_range']);
    expect(versusUnitTypes(['kdf', 'kdf'], [[], []])).toEqual(plain);
  });

  it('spawns it: the same entity ids, the special\'s type on the swapped body, side by side', () => {
    const plain = buildWorld('beit_sahwan_outskirts');
    const a = versusSpawns(plain.sim, plain.typeOf, versusAnchors(plain.map));
    const w = buildWorld('beit_sahwan_outskirts');
    const b = versusSpawns(w.sim, w.typeOf, versusAnchors(w.map), undefined, undefined, undefined, undefined, [[['inf_grenadier', 'inf_squad']], undefined]);
    expect(b.bySide).toEqual(a.bySide);
    const typesOf = (side: 0 | 1): string[] => b.bySide[side].map((i) => w.sim.unitTypes[w.sim.state.typeIdx[i]].id);
    expect(typesOf(0)).toEqual(STANDARD.map((id, i) => (i === 5 ? 'inf_grenadier' : id)));
    expect(typesOf(1)).toEqual(STANDARD);
  });
});
