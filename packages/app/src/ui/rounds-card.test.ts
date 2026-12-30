// GH-3264: the rounds left in a weapon that can run out, as the card and the chip read them. No DOM and no Sim here: the facts are read
// from two plain arrays, the way the sim hands them over (`type.weapons[slot].magazine` and `state.storesLeft[id * 2 + slot]`), and every
// oracle below is a literal number or a literal English line.
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  RESTOCK_COUNTING,
  RESTOCK_FIRED,
  RESTOCK_HIT,
  RESTOCK_MOVING,
  RESTOCK_NONE,
  RESTOCK_NO_SUPPLY,
  restockCardLine,
  roundsCardLines,
  roundsFacts,
  roundsFull,
  roundsSpent,
  suppliesRounds,
  type RoundsFact,
} from './rounds-card';
import { setCatalogue, t } from '../i18n/t';
import { pseudo } from '../i18n/pseudo';
import en from '../i18n/en.json';

afterEach(() => setCatalogue('en', en));

const RIFLE = { id: 'rifle', magazine: -1 };
const LAUNCHER = { id: 'launcher', magazine: 4 };
const BOMB = { id: 'bomb', magazine: 2 };
/** The words a line prints, the weapon named by its id in capitals so a test can see which weapon a line is about. */
const say = (facts: readonly RoundsFact[], weapons: number): string[] => roundsCardLines(facts, weapons, (id) => id.toUpperCase()).map((l) => t(l.key, l.params));

describe('roundsFacts: what the sim holds, weapon by weapon', () => {
  it('a weapon without a magazine has no fact, whatever its slot of the stores array holds', () => {
    expect(roundsFacts([RIFLE], [7, 7], 0)).toEqual([]);
    expect(roundsFacts([], [7, 7], 0)).toEqual([]);
  });

  it('a magazine reads its own slot of its own unit: unit 1 slot 0 is entry 2, not unit 0\'s', () => {
    expect(roundsFacts([LAUNCHER], [9, 9, 3, 9], 1)).toEqual([{ slot: 0, weaponId: 'launcher', left: 3, full: 4 }]);
    expect(roundsFacts([LAUNCHER], [1, 9, 3, 9], 0)).toEqual([{ slot: 0, weaponId: 'launcher', left: 1, full: 4 }]);
  });

  it('a second weapon keeps its slot when the first has no magazine', () => {
    expect(roundsFacts([RIFLE, BOMB], [9, 1], 0)).toEqual([{ slot: 1, weaponId: 'bomb', left: 1, full: 2 }]);
  });

  it('two magazines are two facts, in the weapons\' order', () => {
    expect(roundsFacts([LAUNCHER, BOMB], [4, 0], 0)).toEqual([
      { slot: 0, weaponId: 'launcher', left: 4, full: 4 },
      { slot: 1, weaponId: 'bomb', left: 0, full: 2 },
    ]);
  });

  it('the sim keeps stores for a unit\'s first two weapons only, so a third is never read (it would be the next unit\'s entry)', () => {
    expect(roundsFacts([RIFLE, RIFLE, LAUNCHER], [9, 9, 3, 9], 0)).toEqual([]);
  });

  it('a count below zero reads as none left', () => {
    expect(roundsFacts([LAUNCHER], [-1, 0], 0)[0].left).toBe(0);
  });
});

describe('roundsCardLines: the card\'s words', () => {
  it('full, and one left: a unit with one weapon says "Rounds"', () => {
    expect(say([{ slot: 0, weaponId: 'launcher', left: 4, full: 4 }], 1)).toEqual(['Rounds 4 of 4']);
    expect(say([{ slot: 0, weaponId: 'launcher', left: 1, full: 4 }], 1)).toEqual(['Rounds 1 of 4']);
  });

  it('empty says so in words, and its state is "empty"', () => {
    const lines = roundsCardLines([{ slot: 0, weaponId: 'launcher', left: 0, full: 4 }], 1, (id) => id);
    expect(lines.map((l) => l.state)).toEqual(['empty']);
    expect(t(lines[0].key, lines[0].params)).toBe('No rounds left (0 of 4)');
    expect(roundsCardLines([{ slot: 0, weaponId: 'launcher', left: 1, full: 4 }], 1, (id) => id)[0].state).toBe('stocked');
  });

  it('a unit with two weapons names the weapon, even when only one of them can run out', () => {
    expect(say([{ slot: 0, weaponId: 'launcher', left: 3, full: 4 }], 2)).toEqual(['LAUNCHER: 3 of 4']);
    expect(say([{ slot: 1, weaponId: 'bomb', left: 0, full: 2 }], 2)).toEqual(['BOMB: none left (0 of 2)']);
  });

  it('two magazines are two lines, each with its own count and its own state', () => {
    const facts = [
      { slot: 0, weaponId: 'launcher', left: 4, full: 4 },
      { slot: 1, weaponId: 'bomb', left: 0, full: 2 },
    ];
    expect(say(facts, 2)).toEqual(['LAUNCHER: 4 of 4', 'BOMB: none left (0 of 2)']);
    expect(roundsCardLines(facts, 2, (id) => id).map((l) => [l.slot, l.state])).toEqual([[0, 'stocked'], [1, 'empty']]);
  });

  it('no magazine, no line', () => {
    expect(roundsCardLines([], 1, (id) => id)).toEqual([]);
    expect(roundsCardLines([], 2, (id) => id)).toEqual([]);
  });

  it('every word goes through t(): the pseudo-locale brackets all four lines', () => {
    setCatalogue('pseudo', en, pseudo);
    const all = [
      ...say([{ slot: 0, weaponId: 'a', left: 2, full: 4 }], 1),
      ...say([{ slot: 0, weaponId: 'a', left: 0, full: 4 }], 1),
      ...say([{ slot: 0, weaponId: 'a', left: 2, full: 4 }, { slot: 1, weaponId: 'b', left: 0, full: 4 }], 2),
    ];
    expect(all).toHaveLength(4);
    for (const line of all) expect(line.startsWith('⟦') && line.endsWith('⟧'), line).toBe(true);
  });
});

// GH-3284: the last rounds a team keeps for vehicles, and the restock clock.
describe('a low stock: the rounds a team keeps for vehicles and aircraft', () => {
  const KEEPER = { id: 'launcher', magazine: 4, holdLast: 2 };
  const state = (left: number): string => roundsCardLines(roundsFacts([KEEPER], [left, 0], 0), 1, (id) => id)[0].state;

  it('is low at the kept number and under it, stocked above it, and empty (not low) at zero', () => {
    expect([4, 3, 2, 1, 0].map(state)).toEqual(['stocked', 'stocked', 'low', 'low', 'empty']);
  });

  it('keeps the approved count line and adds one note, only while low', () => {
    const notes = (left: number): (string | null)[] =>
      roundsCardLines(roundsFacts([KEEPER], [left, 0], 0), 1, (id) => id).flatMap((l) => [t(l.key, l.params), l.note === undefined ? null : t(l.note.key, l.note.params)]);
    expect(notes(3)).toEqual(['Rounds 3 of 4', null]);
    expect(notes(2)).toEqual(['Rounds 2 of 4', 'last 2 kept for vehicles and aircraft']);
    expect(notes(1)).toEqual(['Rounds 1 of 4', 'last 2 kept for vehicles and aircraft']);
    expect(notes(0)).toEqual(['No rounds left (0 of 4)', null]);
  });

  it('a weapon that keeps none is never low', () => {
    expect(roundsCardLines(roundsFacts([{ id: 'launcher', magazine: 4, holdLast: 0 }], [1, 0], 0), 1, (id) => id)[0].state).toBe('stocked');
    expect(roundsCardLines(roundsFacts([LAUNCHER], [1, 0], 0), 1, (id) => id)[0].state).toBe('stocked');
  });
});

describe('restockCardLine: where the sim says the next round stands', () => {
  const say1 = (code: number, ticks: number, spent = false, inside = false): string | null => {
    const l = restockCardLine(code, ticks, spent, inside);
    return l === null ? null : t(l.key, l.params);
  };

  it('counts down in whole seconds, rounded up, so it never reads 0 while a round is still to come', () => {
    expect([300, 181, 180, 20, 1].map((n) => say1(RESTOCK_COUNTING, n))).toEqual(['next round in 15\u00a0s', 'next round in 10\u00a0s', 'next round in 9\u00a0s', 'next round in 1\u00a0s', 'next round in 1\u00a0s']);
  });

  it('says why it waits, a different word for each of the sim\'s three reasons', () => {
    expect(say1(RESTOCK_MOVING, 0)).toBe('restock waiting: moving');
    expect(say1(RESTOCK_FIRED, 0)).toBe('restock waiting: just fired');
    expect(say1(RESTOCK_HIT, 0)).toBe('restock waiting: under fire');
  });

  it('with no supply point: how to restock, for a team with nothing left, and nothing for one that can still fire', () => {
    expect(say1(RESTOCK_NO_SUPPLY, 0, true)).toBe('restocks beside a parked Namer, Eitan or Kipod, or at the camp or workshop');
    expect(say1(RESTOCK_NO_SUPPLY, 0, false)).toBeNull();
    // Inside a building the sim restocks nobody, so a carrier parked at the door does not help: the building is the reason.
    expect(say1(RESTOCK_NO_SUPPLY, 0, true, true)).toBe("can't restock inside a building");
    expect(say1(RESTOCK_NO_SUPPLY, 0, false, true)).toBeNull();
  });

  it('says nothing for a unit with nothing to fill, and for a code it does not know', () => {
    expect(say1(RESTOCK_NONE, 0, true)).toBeNull();
    expect(say1(99, 40, true)).toBeNull();
  });

  it('its codes are the sim\'s: every copy is read against packages/sim/src/sim.ts, and the sim has no seventh', () => {
    const src = readFileSync(new URL('../../../sim/src/sim.ts', import.meta.url), 'utf8');
    const theirs = [...src.matchAll(/^export const (RESTOCK_[A-Z_]+) = (\d+);/gm)].map((m) => [m[1], Number(m[2])]);
    expect(theirs).toEqual([
      ['RESTOCK_NONE', RESTOCK_NONE],
      ['RESTOCK_NO_SUPPLY', RESTOCK_NO_SUPPLY],
      ['RESTOCK_MOVING', RESTOCK_MOVING],
      ['RESTOCK_FIRED', RESTOCK_FIRED],
      ['RESTOCK_HIT', RESTOCK_HIT],
      ['RESTOCK_COUNTING', RESTOCK_COUNTING],
    ]);
  });
});

describe('spent and full, as the feed asks them', () => {
  it('spent: every weapon the unit has is empty; a gun that never runs out keeps it armed; an unarmed unit is not spent', () => {
    expect(roundsSpent([LAUNCHER], [0, 0], 0)).toBe(true);
    expect(roundsSpent([LAUNCHER], [1, 0], 0)).toBe(false);
    expect(roundsSpent([LAUNCHER, RIFLE], [0, 0], 0)).toBe(false);
    expect(roundsSpent([LAUNCHER, BOMB], [0, 1], 0)).toBe(false);
    expect(roundsSpent([LAUNCHER, BOMB], [0, 0], 0)).toBe(true);
    expect(roundsSpent([], [0, 0], 0)).toBe(false);
  });

  it('full: every weapon that can run out holds its load, and there is one', () => {
    expect(roundsFull([LAUNCHER], [4, 0], 0)).toBe(true);
    expect(roundsFull([LAUNCHER], [3, 0], 0)).toBe(false);
    expect(roundsFull([LAUNCHER, BOMB], [4, 1], 0)).toBe(false);
    expect(roundsFull([LAUNCHER, BOMB], [4, 2], 0)).toBe(true);
    expect(roundsFull([RIFLE], [0, 0], 0)).toBe(false);
  });

  it('a supplier is a type with a restock effect, whatever else its aura does', () => {
    expect(suppliesRounds(null)).toBe(false);
    expect(suppliesRounds([{ restockTicks: 0 }])).toBe(false);
    expect(suppliesRounds([{ restockTicks: 0 }, { restockTicks: 300 }])).toBe(true);
  });
});
