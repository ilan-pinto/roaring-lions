// GH-3264: the rounds left in a weapon that can run out, as the card and the chip read them. No DOM and no Sim here: the facts are read
// from two plain arrays, the way the sim hands them over (`type.weapons[slot].magazine` and `state.storesLeft[id * 2 + slot]`), and every
// oracle below is a literal number or a literal English line.
import { afterEach, describe, expect, it } from 'vitest';
import { roundsCardLines, roundsFacts, type RoundsFact } from './rounds-card';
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
