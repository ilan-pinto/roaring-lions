/**
 * GH-3296: the commander's flag task. Fixture views for each part of it (the guard on the seat's own flag ground, the raider on the enemy's,
 * the hold, the answer to a raid, where the march and the sweep go) and the proof that a room with no flag board is untouched. The rooms
 * that are really played are in `tools/src/backtest/commander-scenarios.test.ts`.
 *
 * Every oracle is a literal. The unit facts they lean on are the data's own, restated here so a roster change shows as a red test and not
 * as a silently different pick: speeds in tiles a second dozer_d9 0.6, at_nlos_team 0.6, mortar_team 0.65, inf_squad 0.9, mbt_lavi 1.1,
 * apc_eitan 1.8, jeep_shoded 2.9; prices dozer_d9 586, at_nlos_team 265, mortar_team 209, inf_squad 292, jeep_shoded 317, apc_eitan 520,
 * mbt_lavi 906.
 */
import { describe, expect, it } from 'vitest';
import type { Command } from '@lions/sim';
import { createCommander, type CommanderContext, type CommanderOptions, type PolicyResult } from './commander';
import { ComputerSeat, sweepStragglers, sweepViewOf } from './computer-seat';
import { REALTIME_EVERY_TICKS } from './policy';
import { LEVEL_BEHAVIOUR, commanderOptionsOf } from './level-behaviour';
import { buildMatchWorld } from '../match-world';
import { offlineMatch } from '../offline-match';
import { SOFT_PENETRATION_CEILING, costOf, frontArmourOf, speedOf } from './composition';
import type { FlagBoard, FlagBoardLine, SideView, UnitLine, ContactLine } from './view';

const CAMP: [number, number] = [37, 37];
const ENEMY_CAMP: [number, number] = [10, 10];
/** The seat's own flag ground and the enemy's, as Wadi Tarfan's set-up room stands them from the east end: 5 x 5, centres (42, 42) and (5, 5). */
const MINE: [number, number, number, number] = [40, 40, 5, 5];
const THEIRS: [number, number, number, number] = [3, 3, 5, 5];
const MINE_CENTRE: [number, number] = [42, 42];
const THEIRS_CENTRE: [number, number] = [5, 5];
/** The flank corner: the seat's own camp's column, the enemy camp's row. */
const FLANK: [number, number] = [37, 10];

type Raid = FlagBoardLine['state'];
const line = (at: [number, number, number, number], state: Raid, raider: 'you' | 'enemy'): FlagBoardLine => ({
  at, state, held: state === 'raiding' ? 10 : 0, raider, holder: state === 'raiding' || state === 'captured' ? raider : null, secondsLeft: state === 'raiding' ? 35 : null,
});
const board = (mine: Raid = 'open', theirs: Raid = 'open'): FlagBoard => ({ holdSeconds: 45, mine: line(MINE, mine, 'enemy'), theirs: line(THEIRS, theirs, 'you') });

const unit = (id: number, type: string, tile: [number, number], flags: string[] = ['idle']): UnitLine => ({ id, type, tile, hp: 100, flags, stance: 'free' });
const contact = (id: number, tile: [number, number], type = 'inf_squad'): ContactLine => ({ id, type, tile, hp: 100, inSight: true, seenTick: 0 });
const view = (o: Partial<SideView> = {}): SideView => ({
  tick: 100, clock: '00:05', side: 1, faction: 'kdf', map: 'wadi_tarfan', size: [48, 48], camp: CAMP, enemyCamp: ENEMY_CAMP,
  units: [], contacts: [], casualties: { mine: [], theirs: [] }, held: [], stances: [], score: { mine: {}, theirs: {} } as never,
  mode: 'flag', flags: board(), win: '', result: null, by: null, ...o,
} as SideView);
const ctx = (unsent: number[] = []): CommanderContext => ({ zones: [], unsent: new Set(unsent) });
/** The commander as the probe plays it (no scout, no counter), with the options a test names. */
const commander = (o: CommanderOptions = {}) => createCommander({ scout: false, counter: false, ...o });

const tileOf = (c: { x: number; y: number }): [number, number] => [Math.floor(c.x / 65536), Math.floor(c.y / 65536)];
const moves = (r: PolicyResult) => r.commands.filter((c): c is Extract<Command, { kind: 'move' }> => c.kind === 'move').map((c) => ({ ids: [...c.ids], to: tileOf(c) }));
const marches = (r: PolicyResult) => r.commands.filter((c): c is Extract<Command, { kind: 'attackMove' }> => c.kind === 'attackMove').map((c) => ({ ids: [...c.ids].sort((a, b) => a - b), to: tileOf(c), sweep: c.sweep === true }));

/** A small force at home: a tank, an 8x8, a rifle squad, a jeep, a mortar team, a dozer and a gunship. */
const force = (): UnitLine[] => [
  unit(1, 'mbt_lavi', [37, 38]), unit(2, 'apc_eitan', [36, 37]), unit(3, 'inf_squad', [38, 37]), unit(4, 'jeep_shoded', [37, 36]),
  unit(5, 'mortar_team', [36, 36]), unit(6, 'dozer_d9', [38, 38]), unit(7, 'heli_peten', [35, 37], ['idle', 'aircraft']),
];

describe('the unit facts the picks below lean on', () => {
  it('are the data\'s own', () => {
    expect([speedOf('dozer_d9'), speedOf('at_nlos_team'), speedOf('mortar_team'), speedOf('inf_squad'), speedOf('mbt_lavi'), speedOf('apc_eitan'), speedOf('jeep_shoded')]).toEqual([0.6, 0.6, 0.65, 0.9, 1.1, 1.8, 2.9]);
    expect([costOf('dozer_d9'), costOf('at_nlos_team'), costOf('mortar_team'), costOf('inf_squad'), costOf('jeep_shoded'), costOf('apc_eitan'), costOf('mbt_lavi')]).toEqual([586, 265, 209, 292, 317, 520, 906]);
  });
});

describe('the guard: one unit stands in the seat\'s own flag ground', () => {
  it('a unit in a carrier, in a building or in a tunnel is not the guard, cheapest or not; a unit as cheap away from home is not either', () => {
    for (const where of ['carried', 'garrisoned', 'buried']) {
      const r = commander({ flagRaid: 'none' })(view({ units: [unit(1, 'mbt_lavi', [37, 38]), unit(2, 'apc_eitan', [36, 37], ['idle', where]), unit(6, 'apc_eitan', [38, 38])] }), ctx());
      expect(moves(r), where).toEqual([{ ids: [6], to: MINE_CENTRE }]);
    }
    // An 8x8 and the jeep stand idle in the field: the guard and the raider are picked at home, the other 8x8 and the tank.
    const away = commander()(view({ units: [unit(1, 'mbt_lavi', [37, 38]), unit(2, 'apc_eitan', [20, 20]), unit(4, 'jeep_shoded', [20, 22]), unit(5, 'apc_eitan', [36, 36]), unit(6, 'mortar_team', [38, 38])] }), ctx());
    expect(moves(away)).toEqual([{ ids: [5], to: MINE_CENTRE }, { ids: [1], to: FLANK }]);
  });

  it('the cheapest armoured ground unit at home is sent there with a move and is kept: the march and the sweep leave it', () => {
    const v = view({ units: force() });
    const r = commander()(v, ctx());
    expect(moves(r)).toContainEqual({ ids: [2], to: MINE_CENTRE }); // the 8x8, 520: the dozer is 586 and the tank 906; the mortar team (209) and the squad (292) are cheaper and soft
    expect(r.keep.has(2)).toBe(true);
    for (const m of marches(r)) expect(m.ids).not.toContain(2);
    expect(sweepStragglers(v, r.commands, r.keep).flatMap((c) => ('ids' in c ? [...c.ids] : []))).not.toContain(2);
  });

  it('armoured is a hull no weapon but an anti-armour one can pierce, armed or not; as cheap: the lower id; with none at home: the cheapest ground unit', () => {
    expect(SOFT_PENETRATION_CEILING).toBe(120);
    expect(['mbt_lavi', 'apc_eitan', 'dozer_d9', 'jeep_shoded', 'inf_squad', 'mortar_team'].map(frontArmourOf)).toEqual([700, 220, 240, 14, 10, 10]);
    const unarmed = commander()(view({ units: [unit(1, 'mbt_lavi', [37, 38]), unit(2, 'dozer_d9', [36, 37]), unit(3, 'inf_squad', [38, 37])] }), ctx());
    expect(moves(unarmed)).toContainEqual({ ids: [2], to: MINE_CENTRE }); // the dozer has no weapon and a 240 hull: 586 against the tank's 906
    const lower = commander()(view({ units: [unit(1, 'mbt_lavi', [37, 38]), unit(9, 'apc_eitan', [36, 37]), unit(4, 'apc_eitan', [38, 37])] }), ctx());
    expect(moves(lower)).toContainEqual({ ids: [4], to: MINE_CENTRE });
    const soft = commander()(view({ units: [unit(1, 'jeep_shoded', [37, 38]), unit(9, 'inf_squad', [36, 37]), unit(4, 'mortar_team', [38, 37]), unit(5, 'inf_squad', [38, 38])] }), ctx());
    expect(moves(soft)).toContainEqual({ ids: [4], to: MINE_CENTRE }); // 209 against 292 and 317
  });

  it('cheapest (Easy and Medium): the cheapest ground unit at home whatever its hull; none: no guard at all', () => {
    const cheap = commander({ flagGuard: 'cheapest', flagRaid: 'none' })(view({ units: force() }), ctx());
    expect(moves(cheap)).toEqual([{ ids: [5], to: MINE_CENTRE }]); // the mortar team, 209
    expect(cheap.keep.has(5)).toBe(true);
    expect(cheap.keep.has(2)).toBe(false);
    const none = commander({ flagGuard: 'none', flagRaid: 'none' })(view({ units: force() }), ctx());
    expect(moves(none)).toEqual([]);
    expect(none.keep.size).toBe(0);
  });

  it('an aircraft is never the guard, a unit that cannot walk is not, and the seat\'s only unit is not', () => {
    const air = commander()(view({ units: [unit(1, 'heli_peten', [37, 38], ['idle', 'aircraft']), unit(2, 'recon_drone', [36, 37], ['idle', 'aircraft']), unit(3, 'inf_squad', [38, 37])] }), ctx());
    expect(moves(air)).toContainEqual({ ids: [3], to: MINE_CENTRE }); // the drone is cheaper (210 against 292) and cannot hold ground
    const immobile = commander()(view({ units: [unit(1, 'apc_eitan', [36, 37], ['idle', 'immobile']), unit(2, 'dozer_d9', [38, 37]), unit(3, 'mbt_lavi', [37, 38])] }), ctx());
    expect(moves(immobile)).toContainEqual({ ids: [2], to: MINE_CENTRE });
    const alone = commander()(view({ units: [unit(1, 'apc_eitan', [36, 37])] }), ctx());
    expect(moves(alone)).toEqual([]);
    expect(alone.keep.size).toBe(0);
  });

  it('a ground unit already standing idle in the ground is the guard: nobody is sent, and it is kept', () => {
    const r = commander({ flagRaid: 'none' })(view({ units: [unit(1, 'mbt_lavi', [37, 38]), unit(2, 'apc_eitan', [36, 37]), unit(3, 'inf_squad', [41, 43])] }), ctx());
    expect(moves(r).filter((m) => m.to[0] === MINE_CENTRE[0] && m.to[1] === MINE_CENTRE[1])).toEqual([]);
    expect(r.keep.has(3)).toBe(true);
    expect(r.keep.has(2)).toBe(false);
  });

  it('under way it is not ordered again; idle short of the ground it is; an order still at the desk is not repeated; lost, it is replaced', () => {
    const c = commander();
    const lavi = unit(1, 'mbt_lavi', [37, 38], ['moving']);
    const squad = unit(3, 'inf_squad', [38, 37], ['moving']);
    expect(moves(c(view({ units: [unit(1, 'mbt_lavi', [37, 38]), unit(2, 'apc_eitan', [36, 37]), unit(3, 'inf_squad', [38, 37])] }), ctx()))).toContainEqual({ ids: [2], to: MINE_CENTRE });
    const underWay = c(view({ tick: 200, units: [lavi, unit(2, 'apc_eitan', [37, 38], ['moving']), squad] }), ctx());
    expect(moves(underWay)).toEqual([]);
    expect(underWay.keep.has(2)).toBe(true);
    const short = c(view({ tick: 300, units: [lavi, unit(2, 'apc_eitan', [39, 39]), squad] }), ctx());
    expect(moves(short)).toEqual([{ ids: [2], to: MINE_CENTRE }]);
    const waiting = c(view({ tick: 400, units: [lavi, unit(2, 'apc_eitan', [39, 39]), squad] }), ctx([2]));
    expect(moves(waiting)).toEqual([]);
    expect(waiting.keep.has(2)).toBe(true);
    // The 8x8 is gone; the squad stands idle at home again, and nothing armoured does: it is the guard now.
    const replaced = c(view({ tick: 500, units: [lavi, unit(3, 'inf_squad', [38, 37])] }), ctx());
    expect(moves(replaced)).toEqual([{ ids: [3], to: MINE_CENTRE }]);
  });
});

describe('the raider: one fast ground unit goes round to the enemy flag ground', () => {
  it('at the first decision, the fastest ground unit left at home is sent to the flank corner with a move, and kept', () => {
    // The guard is the 8x8. Left: dozer 0.6, mortar team 0.65, squad 0.9, tank 1.1, jeep 2.9. The gunship (3.4) is faster than all of them and is
    // not a ground unit.
    const v = view({ units: force() });
    const r = commander()(v, ctx());
    expect(moves(r)).toEqual([{ ids: [2], to: MINE_CENTRE }, { ids: [4], to: FLANK }]);
    expect(r.keep.has(4)).toBe(true);
    for (const m of marches(r)) expect(m.ids).not.toContain(4);
  });

  it('idle again, it turns for the flag ground; it is sent again while it stands short of it, left alone under way, kept standing in it, and never replaced', () => {
    const c = commander();
    c(view({ units: force() }), ctx());
    const rest = (jeep: UnitLine | null): UnitLine[] => [
      unit(1, 'mbt_lavi', [20, 20], ['moving']), unit(2, 'apc_eitan', [42, 42]), unit(3, 'inf_squad', [20, 21], ['moving']),
      ...(jeep === null ? [] : [jeep]), unit(5, 'apc_eitan', [21, 20], ['moving']), unit(6, 'mortar_team', [21, 21], ['moving']),
    ];
    expect(moves(c(view({ tick: 200, units: rest(unit(4, 'jeep_shoded', [24, 24], ['moving'])) }), ctx()))).toEqual([]);
    expect(moves(c(view({ tick: 300, units: rest(unit(4, 'jeep_shoded', [37, 11])) }), ctx()))).toEqual([{ ids: [4], to: THEIRS_CENTRE }]); // at the corner
    expect(moves(c(view({ tick: 350, units: rest(unit(4, 'jeep_shoded', [37, 11])) }), ctx([4])))).toEqual([]); // that order is still at the desk
    expect(moves(c(view({ tick: 400, units: rest(unit(4, 'jeep_shoded', [20, 6])) }), ctx()))).toEqual([{ ids: [4], to: THEIRS_CENTRE }]); // stopped short
    const standing = c(view({ tick: 500, units: rest(unit(4, 'jeep_shoded', [6, 4])) }), ctx());
    expect(moves(standing)).toEqual([]);
    expect(standing.keep.has(4)).toBe(true);
    // Lost: nobody takes its place, though the 8x8 stands idle at home.
    const lost = c(view({ tick: 600, units: [unit(2, 'apc_eitan', [42, 42]), unit(5, 'apc_eitan', [36, 36]), unit(1, 'mbt_lavi', [37, 38])] }), ctx());
    expect(moves(lost)).toEqual([]);
    expect(marches(lost).flatMap((m) => m.ids).sort((a, b) => a - b)).toEqual([1, 5]);
  });

  it('with one unit left at home after the guard, none is sent: the march comes first', () => {
    const r = commander()(view({ units: [unit(1, 'jeep_shoded', [37, 38]), unit(2, 'apc_eitan', [36, 37])] }), ctx());
    expect(moves(r)).toEqual([{ ids: [2], to: MINE_CENTRE }]);
    expect(marches(r).flatMap((m) => m.ids)).toEqual([1]);
  });
});

describe('the raider: the cases at the edges', () => {
  it('an earlier order of its own still at the desk: it is kept and not ordered, and its first order, when it comes, is still the corner', () => {
    const c = commander();
    const first = c(view({ units: force() }), ctx([4]));
    expect(moves(first)).toEqual([{ ids: [2], to: MINE_CENTRE }]);
    expect(first.keep.has(4)).toBe(true);
    expect(moves(c(view({ tick: 200, units: force() }), ctx([2])))).toEqual([{ ids: [4], to: FLANK }]);
  });

  it('routed on its way it is neither kept nor ordered: it is no longer the flag task\'s', () => {
    const c = commander();
    c(view({ units: force() }), ctx());
    const r = c(view({ tick: 200, units: [unit(1, 'mbt_lavi', [20, 20], ['moving']), unit(2, 'apc_eitan', [42, 42]), unit(4, 'jeep_shoded', [37, 20], ['idle', 'routed'])] }), ctx());
    expect(moves(r)).toEqual([]);
    expect(r.keep.has(4)).toBe(false);
  });

  it('a level that retreats does not walk it home from in front of a stronger foe: it is on its way to the flag', () => {
    const c = commander({ retreat: true });
    c(view({ units: force() }), ctx());
    const units = [...force().filter((u) => u.id !== 4 && u.id !== 2), unit(2, 'apc_eitan', [42, 42]), unit(4, 'jeep_shoded', [30, 10], ['moving'])];
    const r = c(view({ tick: 200, units, contacts: [contact(90, [26, 10], 'mbt_lavi')] }), ctx());
    expect(moves(r)).toEqual([]); // a tank (906) in the face of a jeep (317), and a force at home to join: any other unit would be walked home
    // The control: the same scene with the 8x8 in the jeep's place is walked home.
    const d = commander({ retreat: true });
    d(view({ units: force() }), ctx());
    const other = [...force().filter((u) => u.id !== 5 && u.id !== 2 && u.id !== 4), unit(2, 'apc_eitan', [42, 42]), unit(4, 'jeep_shoded', [37, 20], ['moving']), unit(5, 'apc_eitan', [30, 10], ['moving'])];
    expect(moves(d(view({ tick: 200, units: other, contacts: [contact(90, [26, 10], 'mbt_lavi')] }), ctx()))).toEqual([{ ids: [5], to: CAMP }]);
  });
});

describe('the raid by level: none, round the fight late, or round the fight at once', () => {
  it('the level table: Easy sends no raider, Medium one round from 255 s on the room clock, Hard one round at once; Easy and Medium post the cheapest guard, Hard an armoured one; no level plays as Hard does', () => {
    expect([LEVEL_BEHAVIOUR.easy.flagRaid, LEVEL_BEHAVIOUR.medium.flagRaid, LEVEL_BEHAVIOUR.hard.flagRaid]).toEqual(['none', 'round', 'round']);
    expect([LEVEL_BEHAVIOUR.easy.flagRaidFromSeconds, LEVEL_BEHAVIOUR.medium.flagRaidFromSeconds, LEVEL_BEHAVIOUR.hard.flagRaidFromSeconds]).toEqual([0, 255, 0]);
    expect([commanderOptionsOf('easy').flagGuard, commanderOptionsOf('medium').flagGuard, commanderOptionsOf('hard').flagGuard]).toEqual(['cheapest', 'cheapest', 'armoured']);
    expect([commanderOptionsOf('easy').flagRaid, commanderOptionsOf('medium').flagRaid, commanderOptionsOf('hard').flagRaid]).toEqual(['none', 'round', 'round']);
    expect([commanderOptionsOf('easy').flagRaidFromSeconds, commanderOptionsOf('medium').flagRaidFromSeconds, commanderOptionsOf('hard').flagRaidFromSeconds]).toEqual([0, 255, 0]);
    expect(commanderOptionsOf(undefined)).toEqual({});
    expect(moves(commander()(view({ units: force() }), ctx()))).toEqual([{ ids: [2], to: MINE_CENTRE }, { ids: [4], to: FLANK }]);
  });

  it('a raider that leaves later: chosen at the first decision and kept at home, ordered nowhere and left out of the march, until the room clock reads its time', () => {
    // 255 s on the room clock is tick 5,100 at 20 ticks a second.
    const c = commander({ flagRaidFromSeconds: 255 });
    const first = c(view({ units: force() }), ctx());
    expect(moves(first)).toEqual([{ ids: [2], to: MINE_CENTRE }]); // the guard goes; the jeep is not sent
    expect(first.keep.has(4)).toBe(true);
    expect(marches(first).some((m) => m.ids.includes(4))).toBe(false);
    const waiting = (): UnitLine[] => [unit(1, 'mbt_lavi', [20, 20], ['moving']), unit(2, 'apc_eitan', [42, 42]), unit(4, 'jeep_shoded', [37, 36])];
    // Tick 300 is where a delay read in ticks, not seconds, would let it go; tick 5,000 is 250 s.
    for (const tick of [300, 5000]) {
      const r = c(view({ tick, units: waiting() }), ctx());
      expect([moves(r), r.keep.has(4), marches(r).some((m) => m.ids.includes(4))], `tick ${tick}`).toEqual([[], true, false]);
    }
    expect(moves(c(view({ tick: 5100, units: waiting() }), ctx()))).toEqual([{ ids: [4], to: FLANK }]); // its time: the corner first, as at once
    expect(moves(c(view({ tick: 5200, units: [...waiting().slice(0, 2), unit(4, 'jeep_shoded', [37, 10])] }), ctx()))).toEqual([{ ids: [4], to: THEIRS_CENTRE }]);
  });

  it('a raider sent straight waits for its time too', () => {
    const c = commander({ flagRaid: 'straight', flagRaidFromSeconds: 255 });
    expect(moves(c(view({ units: force() }), ctx()))).toEqual([{ ids: [2], to: MINE_CENTRE }]);
    const waiting: UnitLine[] = [unit(1, 'mbt_lavi', [20, 20], ['moving']), unit(2, 'apc_eitan', [42, 42]), unit(4, 'jeep_shoded', [37, 36])];
    expect(moves(c(view({ tick: 5000, units: waiting }), ctx()))).toEqual([]);
    expect(moves(c(view({ tick: 5100, units: waiting }), ctx()))).toEqual([{ ids: [4], to: THEIRS_CENTRE }]);
  });

  it('straight: the raider\'s first order is the enemy flag ground itself, and it is sent there again when it stops short', () => {
    const c = commander({ flagRaid: 'straight' });
    const first = c(view({ units: force() }), ctx());
    expect(moves(first)).toEqual([{ ids: [2], to: MINE_CENTRE }, { ids: [4], to: THEIRS_CENTRE }]);
    expect(first.keep.has(4)).toBe(true);
    const rest = [unit(1, 'mbt_lavi', [20, 20], ['moving']), unit(2, 'apc_eitan', [42, 42])];
    expect(moves(c(view({ tick: 200, units: [...rest, unit(4, 'jeep_shoded', [24, 24])] }), ctx()))).toEqual([{ ids: [4], to: THEIRS_CENTRE }]);
    expect(moves(c(view({ tick: 300, units: [...rest, unit(4, 'jeep_shoded', [4, 4])] }), ctx()))).toEqual([]); // on the ground: it stands
  });

  it('none: every unit but the guard marches, and the march still goes for the enemy flag ground', () => {
    const r = commander({ flagRaid: 'none' })(view({ units: force() }), ctx());
    expect(moves(r)).toEqual([{ ids: [2], to: MINE_CENTRE }]);
    expect(r.keep.has(4)).toBe(false);
    expect(marches(r).flatMap((m) => m.ids).sort((a, b) => a - b)).toEqual([1, 3, 4, 5, 6, 7]);
    expect(marches(r).every((m) => m.to[0] === THEIRS_CENTRE[0] && m.to[1] === THEIRS_CENTRE[1])).toBe(true);
  });
});

describe('the raider that cannot reach the corner', () => {
  it('turns for the flag ground from wherever it stopped: the corner is a way round, never a place it must reach', () => {
    const c = commander();
    c(view({ units: force() }), ctx());
    const stopped = c(view({ tick: 200, units: [unit(1, 'mbt_lavi', [20, 20], ['moving']), unit(2, 'apc_eitan', [42, 42]), unit(4, 'jeep_shoded', [37, 30])] }), ctx());
    expect(moves(stopped)).toEqual([{ ids: [4], to: THEIRS_CENTRE }]);
  });
});

describe('the hold: a flag ground is held by being stood in', () => {
  it('a ground unit idle in the enemy flag ground is kept from the march and from the sweep; one beside it, and an aircraft over it, are not', () => {
    const units = [unit(1, 'mbt_lavi', [5, 5]), unit(2, 'inf_squad', [7, 7]), unit(3, 'inf_squad', [8, 7]), unit(4, 'heli_peten', [4, 4], ['idle', 'aircraft']), unit(5, 'dozer_d9', [42, 42])];
    const v = view({ tick: 4000, units });
    const c = commander();
    c(view({ units: [unit(5, 'dozer_d9', [42, 42])] }), ctx()); // the first decision is behind it: no raider is picked from the field
    const r = c(v, ctx());
    expect([1, 2, 3, 4].map((id) => r.keep.has(id))).toEqual([true, true, false, false]);
    const swept = sweepStragglers(sweepViewOf(v, r), r.commands, r.keep).flatMap((x) => ('ids' in x ? [...x.ids] : [])).sort((a, b) => a - b);
    expect(swept).toEqual([3, 4]);
  });
});

describe('the answer: a raid on the seat\'s own flag', () => {
  const settled = (): UnitLine[] => [unit(1, 'mbt_lavi', [37, 38]), unit(2, 'apc_eitan', [42, 42]), unit(3, 'inf_squad', [38, 37]), unit(6, 'mortar_team', [38, 38])];

  it('the count is running and the raiders are in the fog: every idle unit at home attack-moves on the flag ground with the sweep, and none marches out', () => {
    const r = commander()(view({ units: settled(), flags: board('raiding') }), ctx());
    expect(marches(r)).toEqual([{ ids: [1, 3, 6], to: MINE_CENTRE, sweep: true }]);
  });

  it('contested (the guard is still on it) is answered the same way; an open board is not answered at all', () => {
    expect(marches(commander()(view({ units: settled(), flags: board('contested') }), ctx()))).toEqual([{ ids: [1, 3, 6], to: MINE_CENTRE, sweep: true }]);
    const open = marches(commander()(view({ units: settled(), flags: board('open') }), ctx()));
    expect(open.filter((m) => m.to[0] === MINE_CENTRE[0] && m.to[1] === MINE_CENTRE[1])).toEqual([]);
  });

  it('nobody idle at home: the two able ground units nearest the flag are called back together with one move, once, and let go when the board reads open again', () => {
    const c = commander();
    const out = (flags: string[] = ['moving'], near: [number, number] = [30, 30]): UnitLine[] => [
      unit(1, 'mbt_lavi', [12, 12], ['engaging']), unit(3, 'inf_squad', near, flags), unit(6, 'mortar_team', [20, 20], ['moving']), unit(7, 'heli_peten', [40, 39], ['moving', 'aircraft']),
    ];
    c(view({ units: out() }), ctx()); // the first decision: nobody is idle at home, so no guard and no raider
    const called = c(view({ tick: 200, units: out(), flags: board('raiding') }), ctx());
    // (30, 30) is nearer (42, 42) than (20, 20), and (20, 20) than (12, 12); the gunship is nearer still and cannot hold ground. Two, never one.
    expect(moves(called)).toEqual([{ ids: [3, 6], to: MINE_CENTRE }]);
    expect([called.keep.has(3), called.keep.has(6), called.keep.has(1)]).toEqual([true, true, false]);
    expect(moves(c(view({ tick: 300, units: out(), flags: board('raiding') }), ctx()))).toEqual([]); // under way: not ordered again, and no third is called
    expect(moves(c(view({ tick: 400, units: out(['idle'], [36, 36]), flags: board('raiding') }), ctx()))).toEqual([{ ids: [3], to: MINE_CENTRE }]); // one stopped short
    expect(c(view({ tick: 450, units: out(['idle'], [28, 28]), flags: board('raiding') }), ctx([3])).keep.has(3)).toBe(true); // still the flag task's
    const over = c(view({ tick: 500, units: out(['idle'], [28, 28]), flags: board('open') }), ctx());
    expect(moves(over)).toEqual([]);
    expect([over.keep.has(3), over.keep.has(6)]).toEqual([false, false]); // let go: idle in the field, they are the sweep's again
  });

  it('aircraft idle at home cannot hold the ground and are not counted: two ground units are still called back', () => {
    const c = commander({ flagGuard: 'none', flagRaid: 'none' });
    const out = (air: string[]): UnitLine[] => [
      unit(1, 'mbt_lavi', [12, 12], ['engaging']), unit(3, 'inf_squad', [30, 30], ['moving']), unit(6, 'mortar_team', [20, 20], ['moving']),
      unit(7, 'heli_peten', [36, 37], air), unit(8, 'recon_drone', [38, 37], air),
    ];
    c(view({ units: out(['moving', 'aircraft']) }), ctx());
    const r = c(view({ tick: 200, units: out(['idle', 'aircraft']), flags: board('raiding') }), ctx());
    expect(moves(r)).toEqual([{ ids: [3, 6], to: MINE_CENTRE }]);
    expect(marches(r).filter((m) => m.to[0] === MINE_CENTRE[0] && m.to[1] === MINE_CENTRE[1])).toEqual([]);
  });

  it('one of the two is lost on the way: the next nearest is called to make two again', () => {
    const c = commander();
    const out: UnitLine[] = [unit(1, 'mbt_lavi', [12, 12], ['engaging']), unit(3, 'inf_squad', [30, 30], ['moving']), unit(6, 'mortar_team', [20, 20], ['moving'])];
    c(view({ units: out }), ctx());
    c(view({ tick: 200, units: out, flags: board('raiding') }), ctx()); // 3 and 6 are called
    expect(moves(c(view({ tick: 300, units: out.filter((u) => u.id !== 3), flags: board('raiding') }), ctx()))).toEqual([{ ids: [1], to: MINE_CENTRE }]);
  });

  it('one unit idle at home is not sent alone: it attack-moves on the ground and the nearest in the field is called back with it', () => {
    const c = commander({ flagGuard: 'none', flagRaid: 'none' }); // with a guard to post, the one unit at home would be it
    const units = (flags: string[]): UnitLine[] => [unit(1, 'mbt_lavi', [12, 12], ['engaging']), unit(3, 'inf_squad', [38, 37], flags), unit(6, 'mortar_team', [20, 20], ['moving']), unit(8, 'at_team', [30, 30], ['moving'])];
    c(view({ units: units(['moving']) }), ctx());
    const r = c(view({ tick: 200, units: units(['idle']), flags: board('raiding') }), ctx());
    expect(marches(r)).toEqual([{ ids: [3], to: MINE_CENTRE, sweep: true }]);
    expect(moves(r)).toEqual([{ ids: [8], to: MINE_CENTRE }]);
    // The two are the answer until the board reads open: under way neither is ordered again and nobody else is called.
    const next = c(view({ tick: 300, units: units(['moving']), flags: board('raiding') }), ctx());
    expect([moves(next), marches(next).filter((m) => m.ids.includes(3) || m.ids.includes(8))]).toEqual([[], []]);
    expect([next.keep.has(3), next.keep.has(8), next.keep.has(6)]).toEqual([true, true, false]);
  });

  it('the units answering from home stay the answer: standing on the ground they are not marched out while the raid lasts, and are let go when it ends', () => {
    const c = commander({ flagGuard: 'none', flagRaid: 'none' });
    c(view({ units: settled(), flags: board('raiding') }), ctx());
    const on = (): UnitLine[] => [unit(1, 'mbt_lavi', [41, 41]), unit(2, 'apc_eitan', [42, 42]), unit(3, 'inf_squad', [43, 41]), unit(6, 'mortar_team', [39, 39])];
    const held = c(view({ tick: 200, units: on(), flags: board('contested') }), ctx());
    expect(marches(held)).toEqual([]);
    expect(moves(held)).toEqual([{ ids: [6], to: MINE_CENTRE }]); // idle a tile short of the ground: sent on
    expect([1, 2, 3, 6].map((id) => held.keep.has(id))).toEqual([true, true, true, true]);
    const over = c(view({ tick: 300, units: on(), flags: board('open') }), ctx());
    expect([1, 2, 3, 6].map((id) => over.keep.has(id))).toEqual([false, false, false, false]);
  });

  it('the guard on its way and the raider on its way are not called back, however near they are', () => {
    const c = commander();
    c(view({ units: force() }), ctx()); // the 8x8 is the guard, the jeep the raider
    const field: UnitLine[] = [unit(1, 'mbt_lavi', [12, 12], ['engaging']), unit(2, 'apc_eitan', [38, 38], ['moving']), unit(3, 'inf_squad', [20, 20], ['moving']), unit(4, 'jeep_shoded', [37, 30], ['moving'])];
    expect(moves(c(view({ tick: 200, units: field, flags: board('raiding') }), ctx()))).toEqual([{ ids: [3, 1], to: MINE_CENTRE }]);
  });

  it('contested (the guard holds, the count is not running), and nobody idle at home: two are called back just the same', () => {
    const c = commander();
    const out: UnitLine[] = [unit(1, 'mbt_lavi', [12, 12], ['engaging']), unit(2, 'apc_eitan', [42, 42]), unit(3, 'inf_squad', [30, 30], ['moving']), unit(6, 'mortar_team', [20, 20], ['moving'])];
    c(view({ units: out }), ctx());
    expect(moves(c(view({ tick: 200, units: out, flags: board('contested') }), ctx()))).toEqual([{ ids: [3, 6], to: MINE_CENTRE }]);
  });

  it('a seat with one unit to call calls that one', () => {
    const c = commander();
    const out: UnitLine[] = [unit(3, 'inf_squad', [30, 30], ['moving']), unit(7, 'heli_peten', [40, 39], ['moving', 'aircraft'])];
    c(view({ units: out }), ctx());
    expect(moves(c(view({ tick: 200, units: out, flags: board('raiding') }), ctx()))).toEqual([{ ids: [3], to: MINE_CENTRE }]);
  });
});

describe('where the march and the sweep go in a flag room', () => {
  it('with nothing in sight the march goes to the enemy flag ground, not the enemy camp, and the result names it for the seat\'s sweep', () => {
    const r = commander()(view({ units: [unit(1, 'mbt_lavi', [37, 38]), unit(2, 'apc_eitan', [42, 42])] }), ctx());
    expect(marches(r)).toEqual([{ ids: [1], to: THEIRS_CENTRE, sweep: true }]);
    expect(r.goal).toEqual(THEIRS_CENTRE);
  });

  it('with a contact in sight the march goes on it, as in any room', () => {
    const r = commander()(view({ units: [unit(1, 'mbt_lavi', [37, 38]), unit(2, 'apc_eitan', [42, 42])], contacts: [contact(90, [20, 22])] }), ctx());
    expect(marches(r)).toEqual([{ ids: [1], to: [20, 22], sweep: true }]);
  });

  it('the seat\'s sweep aims by the goal: a stray with nothing in sight is sent to the flag ground; with no goal, to the camp, on the very view it was given', () => {
    const v = view({ units: [unit(1, 'mbt_lavi', [20, 20])] });
    const withGoal: PolicyResult = { commands: [], keep: new Set(), goal: THEIRS_CENTRE };
    const none: PolicyResult = { commands: [], keep: new Set() };
    expect(sweepViewOf(v, none)).toBe(v);
    expect(sweepViewOf(v, withGoal).enemyCamp).toEqual(THEIRS_CENTRE);
    expect(sweepStragglers(sweepViewOf(v, withGoal), [], new Set()).map((c) => (c.kind === 'attackMove' ? tileOf(c) : null))).toEqual([THEIRS_CENTRE]);
    expect(sweepStragglers(sweepViewOf(v, none), [], new Set()).map((c) => (c.kind === 'attackMove' ? tileOf(c) : null))).toEqual([ENEMY_CAMP]);
    // A level's aim (GH-2059) still rides on top of the goal.
    const aimed = sweepViewOf(view({ units: [unit(1, 'mbt_lavi', [20, 20])], contacts: [contact(90, [22, 22])] }), { ...withGoal, target: 'camp' });
    expect(aimed.contacts).toEqual([]);
    expect(aimed.enemyCamp).toEqual(THEIRS_CENTRE);
  });
});

describe('a room with no flag board is untouched, and the task can be switched off', () => {
  const scenes = (): Partial<SideView>[] => [
    { units: force() },
    { units: force(), contacts: [contact(90, [39, 39])] },
    { units: [unit(1, 'mbt_lavi', [5, 5]), unit(2, 'inf_squad', [42, 42]), unit(3, 'jeep_shoded', [20, 20])], contacts: [contact(91, [8, 8])] },
  ];

  it('no board: the commander gives exactly what it gives with the flag task off, with no goal and no move', () => {
    for (const s of scenes()) {
      const bare = { ...s, mode: 'annihilation' as const, flags: undefined };
      const on = commander()(view(bare), ctx());
      const off = commander({ flag: false })(view(bare), ctx());
      expect(on.commands).toEqual(off.commands);
      expect([...on.keep]).toEqual([...off.keep]);
      expect('goal' in on).toBe(false);
      expect(moves(on)).toEqual([]);
    }
  });

  it('a board, and the task off: the same orders as with no board at all', () => {
    for (const s of scenes()) {
      const off = commander({ flag: false })(view(s), ctx());
      const none = commander()(view({ ...s, flags: undefined }), ctx());
      expect(off.commands).toEqual(none.commands);
      expect([...off.keep]).toEqual([...none.keep]);
      expect('goal' in off).toBe(false);
    }
  });

  it('and with the task on, the same scenes are not the same orders: the control for the two specs above', () => {
    for (const s of scenes()) {
      const on = commander()(view(s), ctx());
      const none = commander()(view({ ...s, flags: undefined }), ctx());
      expect(on.commands).not.toEqual(none.commands);
    }
  });
});

describe('each part has its own switch, for the readings that take one part out', () => {
  it('no guard: nobody is sent to the seat\'s own ground, and the raider still goes', () => {
    const r = commander({ flagGuard: 'none' })(view({ units: force() }), ctx());
    expect(moves(r)).toEqual([{ ids: [4], to: FLANK }]);
    expect(r.keep.has(2)).toBe(false);
  });

  it('no raider: the guard is posted, and nobody goes round', () => {
    const r = commander({ flagRaid: 'none' })(view({ units: force() }), ctx());
    expect(moves(r)).toEqual([{ ids: [2], to: MINE_CENTRE }]);
    expect(r.keep.has(4)).toBe(false);
  });

  it('no goal: the march goes to the enemy camp and the result names no goal; the guard and the raider stand', () => {
    const r = commander({ flagGoal: false })(view({ units: force() }), ctx());
    expect(r.goal).toBeUndefined();
    expect(marches(r).map((m) => m.to)).toEqual([ENEMY_CAMP]);
    expect(moves(r)).toEqual([{ ids: [2], to: MINE_CENTRE }, { ids: [4], to: FLANK }]);
  });
});

describe('the seat itself sweeps by what its commander decided', () => {
  const attackTiles = (goal?: [number, number]): string[] => {
    const { config } = offlineMatch({ map: 'tel_marum', matchup: 'mirror', callsign: 'Ari', computerName: 'Basic computer', build: 'test+0', seed: 1234 });
    const world = buildMatchWorld(config);
    const seat = new ComputerSeat({ seat: 1, side: config.seats[1].side, commander: () => ({ commands: [], keep: new Set<number>(), ...(goal === undefined ? {} : { goal }) }) });
    seat.attach(world);
    const tiles = new Set<string>();
    for (let t = 0; t <= REALTIME_EVERY_TICKS * 3; t++) {
      for (const s of seat.commandsFor(t)) if (s.cmd.kind === 'attackMove') tiles.add(tileOf(s.cmd).join(','));
    }
    return [...tiles];
  };

  it('a commander that orders nothing and names a goal: the seat\'s own sweep sends the idle force there; with no goal, to the enemy camp', () => {
    expect(attackTiles([5, 7])).toEqual(['5,7']);
    expect(attackTiles()).toEqual(['26,45']); // Tel Marum's west camp, as the east seat's view gives it (read off the run)
  }, 60_000);
});
