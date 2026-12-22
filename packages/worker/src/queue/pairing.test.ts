// GH-687 slice 1: the pair-legality table, the newcomer pool, the address rule and the rematch hold, all with LITERAL oracles
// (each expected value is written here, never read from the code under test).
import { describe, expect, it } from 'vitest';
import { pickPair, sidePairs, type Cand } from './pairing';
import type { CasualMap } from './contract';
import type { Side } from './protocol';

const c = (id: string, o: Partial<Cand> = {}): Cand => ({ id, net: `net-${id}`, band: 0, newcomer: false, build: 'b1', sides: ['kdf'], maps: ['tel_marum'], at: 0, ...o });
const NOW = 100_000;
const first = (): number => 0;

describe('pair legality (side ticks x map subsets)', () => {
  // [a ticks, b ticks, map, legal (seat0, seat1) side pairs]
  const table: [Side[], Side[], string, [Side, Side][]][] = [
    [['kdf'], ['kdf'], 'beit_sahwan_outskirts', [['kdf', 'kdf']]],
    [['kdf'], ['kdf'], 'tel_marum', [['kdf', 'kdf']]],
    [['kdf'], ['sarim'], 'beit_sahwan_outskirts', []],
    [['kdf'], ['sarim'], 'milh_flats', []],
    [['kdf'], ['sarim'], 'tel_marum', [['kdf', 'sarim']]],
    [['sarim'], ['kdf'], 'wadi_tarfan', [['sarim', 'kdf']]],
    [['sarim'], ['sarim'], 'tel_marum', []],
    [['sarim'], ['sarim'], 'beit_sahwan_outskirts', []],
    [['kdf', 'sarim'], ['kdf', 'sarim'], 'beit_sahwan_outskirts', [['kdf', 'kdf']]],
    [['kdf', 'sarim'], ['kdf', 'sarim'], 'tel_marum', [['kdf', 'kdf'], ['kdf', 'sarim'], ['sarim', 'kdf']]],
    [['kdf', 'sarim'], ['sarim'], 'wadi_tarfan', [['kdf', 'sarim']]],
    [['kdf', 'sarim'], ['sarim'], 'milh_flats', []],
  ];
  it.each(table)('%j v %j on %s', (a, b, map, want) => {
    expect(sidePairs(a, b, map)).toEqual(want);
  });

  it('a pick never seats a player on a side they did not tick, and never makes Sarim v Sarim, over 200 draws', () => {
    let k = 0;
    const rnd = (): number => { k = (k * 48271 + 11) % 2147483647; return (k % 10_000) / 10_000; };
    for (let i = 0; i < 200; i++) {
      const a = c('a', { sides: ['kdf', 'sarim'], maps: ['tel_marum', 'milh_flats', 'beit_sahwan_outskirts'] });
      const b = c('b', { sides: ['sarim'], maps: ['tel_marum', 'milh_flats'] });
      const p = pickPair([a, b], NOW, rnd);
      expect(p).not.toBeNull();
      expect(p?.map).toBe('tel_marum');   // the only map both ticked where a Sarim seat is legal
      expect(p?.matchup === 'kdf' || p?.matchup === 'sarim').toBe(true);
      const [s0, s1] = p?.seats ?? [];
      expect(s0?.id === 'a' || s0?.id === 'b').toBe(true);
      // b ticked only Sarim: whoever seat b holds, the matchup puts b on Sarim.
      expect(p?.matchup === 'kdf' ? s1?.id : s0?.id).toBe('b');
    }
  });

  it('two Sarim-only players, or a map outside the casual pool, make no pair', () => {
    expect(pickPair([c('a', { sides: ['sarim'] }), c('b', { sides: ['sarim'] })], NOW, first)).toBeNull();
    expect(pickPair([c('a', { maps: ['wadi_tarfan_l' as CasualMap] }), c('b', { maps: ['wadi_tarfan_l' as CasualMap] })], NOW, first)).toBeNull();
    expect(pickPair([c('a', { maps: ['tel_marum'] }), c('b', { maps: ['wadi_tarfan'] })], NOW, first)).toBeNull();
  });
});

describe('the newcomer pool (design 2.2)', () => {
  const vet = (id: string, at: number): Cand => c(id, { at });
  const nw = (id: string, at: number): Cand => c(id, { at, newcomer: true });

  it('in the first 30 s a newcomer pairs with a newcomer before a veteran, even when the veteran waited longer', () => {
    const p = pickPair([vet('V', 80_000), nw('N1', 95_000), nw('N2', 96_000)], NOW, first);
    expect([p?.seats[0].id, p?.seats[1].id].sort()).toEqual(['N1', 'N2']);
  });
  it('a lone newcomer is not given to a veteran inside 30 s, and is after 30 s', () => {
    expect(pickPair([vet('V', 0), nw('N', 80_000)], NOW, first)).toBeNull();            // N waited 20 s
    expect(pickPair([vet('V', 0), nw('N', 70_000)], NOW, first)).not.toBeNull();        // N waited 30 s
  });
  it('between 30 s and 60 s a newcomer pair is still ranked first', () => {
    const p = pickPair([vet('V', 90_000), nw('N1', 50_000), nw('N2', 51_000)], NOW, first);
    expect([p?.seats[0].id, p?.seats[1].id].sort()).toEqual(['N1', 'N2']);
  });
  it('after 60 s the pool is ignored: the oldest entry pairs first', () => {
    const p = pickPair([vet('V', 0), nw('N1', 30_000), nw('N2', 31_000)], NOW, first);
    expect([p?.seats[0].id, p?.seats[1].id].sort()).toEqual(['N1', 'V']);   // V (oldest) takes its closest class: both newcomers released, equal rank, drawn first
  });
  it('in the first 30 s the closer band wins a tie, and after 30 s the band is ignored', () => {
    const near = [c('A', { at: 95_000, band: 2 }), c('B', { at: 96_000, band: 4 }), c('C', { at: 97_000, band: 2 })];
    const p = pickPair(near, NOW, first);
    expect([p?.seats[0].id, p?.seats[1].id].sort()).toEqual(['A', 'C']);
    const late = [c('A', { at: 0, band: 2 }), c('B', { at: 1_000, band: 4 }), c('C', { at: 2_000, band: 2 })];
    const q = pickPair(late, NOW, first);
    expect(q?.seats.map((s) => s.id).sort()).toEqual(['A', 'B']);   // band no longer decides: A, the oldest, takes the next in order
  });
});

describe('the address and rematch rules', () => {
  it('the same address is never paired, however long it waits', () => {
    const a = c('a', { net: 'same', at: 0 });
    const b = c('b', { net: 'same', at: 0 });
    expect(pickPair([a, b], 10 * 60_000, first)).toBeNull();
    expect(pickPair([a, c('b', { net: 'other', at: 0 })], 10 * 60_000, first)).not.toBeNull();
  });
  it('GH-2234 6b: one address across the UTC-midnight rollover is still the same address (each carries yesterday\'s key too)', () => {
    // a joined on day 1 (key d1, yesterday's d0); b joined on day 2 (key d2, yesterday's d1): b's yesterday IS a's today.
    const a = c('a', { net: 'd1', netPrev: 'd0', at: 0 });
    const b = c('b', { net: 'd2', netPrev: 'd1', at: 0 });
    expect(pickPair([a, b], 10 * 60_000, first), 'the same address, a day apart').toBeNull();
    expect(pickPair([b, a], 10 * 60_000, first)).toBeNull();
    // Control: two different addresses across the same rollover pair.
    expect(pickPair([a, c('x', { net: 'e2', netPrev: 'e1', at: 0 })], 10 * 60_000, first)).not.toBeNull();
  });
  it('a different build never pairs', () => {
    expect(pickPair([c('a'), c('b', { build: 'b2' })], NOW, first)).toBeNull();
  });
  it('no immediate rematch inside 60 s, and allowed after both have waited 60 s with nobody else', () => {
    const a = c('a', { at: 50_000, last: 'b' });
    const b = c('b', { at: 50_000 });
    expect(pickPair([a, b], NOW, first)).toBeNull();                       // 50 s
    expect(pickPair([{ ...a, at: 40_000 }, { ...b, at: 40_000 }], NOW, first)).not.toBeNull();   // 60 s
  });
  it('a rematch is skipped for a third player who is feasible', () => {
    const p = pickPair([c('a', { at: 0, last: 'b' }), c('b', { at: 1 }), c('c', { at: 2 })], 30_000, first);
    expect(p?.seats.map((s) => s.id).sort()).toEqual(['a', 'c']);
  });
});
