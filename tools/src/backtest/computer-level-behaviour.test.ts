// GH-2059: the levels PLAY differently, not only field different forces. The pure readings first (literal orders, literal camps), then real matches.
import { describe, expect, it } from 'vitest';
import { fx, type Command } from '@lions/sim';
import { COMPUTER_LEVEL_IDS } from '@lions/data';
import { LEVEL_BEHAVIOUR, commanderOptionsOf } from '../../../packages/app/src/net/computer/level-behaviour';
import { aimOf, createCommander } from '../../../packages/app/src/net/computer/commander';
import type { SideView } from '../../../packages/app/src/net/computer/view';
import { campShare, classify, emptyProfile, fold, identicalLevels, kindOf, playProfiled, type Profile } from './computer-level-behaviour';

const OWN: [number, number] = [40, 40];
const ENEMY: [number, number] = [10, 10];
const at = (t: [number, number]) => ({ x: fx.from(t[0] + 0.5), y: fx.from(t[1] + 0.5) });
const move = (ids: number[], t: [number, number]): Command => ({ kind: 'move', ids, ...at(t) }) as Command;
const attack = (ids: number[], t: [number, number]): Command => ({ kind: 'attackMove', ids, ...at(t), sweep: true }) as Command;

describe('classify reads an order against the two camps', () => {
  it('a single unit sent to the enemy standoff is a scout; a group sent to the own camp is a retreat', () => {
    expect(classify(move([1], [14, 14]), OWN, ENEMY)).toBe('scout');
    expect(classify(move([1, 2, 3], [41, 41]), OWN, ENEMY)).toBe('retreat');
    expect(classify(move([1, 2], [25, 25]), OWN, ENEMY)).toBeNull();
  });
  it('a swept attack-move is a march: at the camp, or at something seen', () => {
    expect(classify(attack([1, 2], [10, 10]), OWN, ENEMY)).toBe('march-camp');
    expect(classify(attack([1, 2], [25, 18]), OWN, ENEMY)).toBe('march-other');
    expect(classify(attack([1], [25, 18]), OWN, ENEMY)).toBe('march-other');
    expect(classify({ kind: 'attackMove', ids: [1, 2], ...at([10, 10]) } as Command, OWN, ENEMY)).toBeNull();
  });
});

// GH-3156: the camp share of a real match cannot say this. It counts swept orders, and a group march moves most of the force in unswept legs, so what
// it counted was stragglers and defenders: Easy and Medium read 0.42 and 0.40 over 40 seeds. The target is read here off the march order itself.
describe('where each level sends its march when it sees something', () => {
  const unit = (id: number, type: string) => ({ id, type, tile: [40, 40] as [number, number], hp: 100, flags: ['idle'], stance: 'free' });
  const view = {
    tick: 100, clock: '0:05', side: 1, faction: 'rif', map: 'wadi_tarfan_l', size: [96, 96], camp: OWN, enemyCamp: ENEMY,
    units: [unit(1, 'atgm_cell'), unit(2, 'atgm_cell'), unit(3, 'atgm_cell')], contacts: [{ id: 90, type: 'inf_squad', tile: [70, 10], hp: 100, inSight: true, seenTick: 0 }],
    casualties: { mine: [], theirs: [] }, held: [], stances: [], score: { mine: {}, theirs: {} }, mode: 'camp', win: '', result: null, by: null,
  } as unknown as SideView;
  it.each([['easy', ENEMY], ['medium', [70, 10]], ['hard', [70, 10]]] as const)('%s', (level, to) => {
    const out = createCommander(commanderOptionsOf(level))(view, { zones: [] });
    const march = out.commands.find((c) => c.kind === 'attackMove' && c.ids.includes(3));
    expect(march).toMatchObject(at(to as [number, number]));
  });
});

describe('the march target: camp, contacts, weakest', () => {
  const c = (id: number, type: string, hp: number, tile: [number, number]) => ({ id, type, hp, tile, inSight: true as const, seenTick: 0 });
  const view = { camp: OWN, enemyCamp: ENEMY, contacts: [c(7, 'mbt_lavi', 100, [20, 20]), c(3, 'inf_squad', 40, [30, 30]), c(5, 'inf_squad', 40, [22, 22])] } as unknown as SideView;
  it('contacts keeps every contact (rush as it is), camp none, weakest the cheapest-by-worth one', () => {
    expect(aimOf(view, 'contacts')).toHaveLength(3);
    expect(aimOf(view, 'camp')).toEqual([]);
    const w = aimOf(view, 'weakest');
    expect(w.map((x) => x.id)).toEqual([3]); // ids 3 and 5 tie on worth (inf_squad, 40 hp): the one nearer the seat's camp (40,40) wins, (30,30) over (22,22)
  });
});

describe('an unpriced contact is not always the weakest', () => {
  const c = (id: number, type: string, hp: number, tile: [number, number]) => ({ id, type, hp, tile, inSight: true as const, seenTick: 0 });
  it('a civilian beside a priced squad: Hard does not pick the civilian just because it has no price', () => {
    const view = { camp: OWN, enemyCamp: ENEMY, contacts: [c(1, 'civilians', 100, [20, 20]), c(2, 'inf_squad', 100, [30, 30])] } as unknown as SideView;
    expect(aimOf(view, 'weakest').map((x) => x.id)).toEqual([2]);
  });
});

describe('the levels, in the shipped table', () => {
  it('every level has a behaviour, and no two are the same in kind', () => {
    for (const id of COMPUTER_LEVEL_IDS) expect(LEVEL_BEHAVIOUR[id]).toBeDefined();
    const kinds = COMPUTER_LEVEL_IDS.map((id) => JSON.stringify(commanderOptionsOf(id)));
    expect(new Set(kinds).size).toBe(COMPUTER_LEVEL_IDS.length);
    expect(commanderOptionsOf(undefined)).toEqual({});
  });
});

describe('identicalLevels (the probe\'s self-check) goes red when two levels play the same', () => {
  const mk = (level: Profile['level'], scout: number, retreat: number, atCamp: number): Profile => ({ ...emptyProfile(level), games: 4, scoutOrders: scout, retreatOrders: retreat, marchOrders: 10, marchAtCamp: atCamp });
  it('distinct readings pass', () => {
    expect(identicalLevels([mk('easy', 0, 0, 9), mk('medium', 3, 0, 2), mk('hard', 3, 5, 2)])).toEqual([]);
  });
  it('medium made hard (the mutation) is named', () => {
    const v = identicalLevels([mk('easy', 0, 0, 9), mk('medium', 3, 5, 2), mk('hard', 3, 5, 2)]);
    expect(v).toHaveLength(1);
    expect(v[0]).toContain('medium and hard play the same');
  });
});

describe('real matches: each level plays as its table says (one map, fixed plan)', () => {
  it('against rush on tel_marum the readings differ by level in kind', () => {
    const profiles = COMPUTER_LEVEL_IDS.map((l) => emptyProfile(l));
    for (const p of profiles) for (const seed of [89000, 89001]) playProfiled('tel_marum', p.level, 'rush', seed, p);
    const by = Object.fromEntries(profiles.map((p) => [p.level, p])) as Record<string, Profile>;
    expect(by.easy.scoutOrders).toBe(0);
    expect(by.medium.scoutOrders).toBeGreaterThan(0);
    expect(by.hard.scoutOrders).toBeGreaterThan(0);
    expect(by.easy.retreatOrders).toBe(0);
    expect(by.medium.retreatOrders).toBe(0);
    expect(identicalLevels(profiles)).toEqual([]);
    fold(by.easy, null);
    void kindOf;
  }, 600_000);
});
