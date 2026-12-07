// applyCommanderLocale: the commander text overlay (GH-1406). See index.ts's header on this section.
import { describe, expect, it } from 'vitest';
import commanderJson from '../../../data/campaign/commander.json';
import { applyCommanderLocale, type CommanderLocaleOverlay, type CommanderTextData } from './index';

const commander: CommanderTextData & { people: { shai: { name: string } } } = {
  people: { shai: { name: 'Shai Hammai' } },
  ranks: [
    { stars: 2, rank: 'Captain' },
    { stars: 3, rank: 'Major', promotionLine: { speaker: 'idit', text: 'Third star.' } },
  ],
  villains: {
    marj: { lines: { at_large: 'At large.', captured: 'Taken.', killed: 'Killed.' } },
    sur: {},
  },
};

describe('applyCommanderLocale', () => {
  it('replaces a rank title, by its stars, and nothing else', () => {
    const out = applyCommanderLocale(commander, { ranks: { '2': { rank: 'Capitaine' } } });
    expect(out.ranks[0]).toEqual({ stars: 2, rank: 'Capitaine' });
    expect(out.ranks[1]).toBe(commander.ranks[1]);
    expect(out.villains).toBe(commander.villains);
    expect(out.people).toBe(commander.people);
  });
  it('replaces a promotion line\'s text and keeps its speaker', () => {
    const out = applyCommanderLocale(commander, { ranks: { '3': { promotion_line: 'Troisième étoile.' } } });
    expect(out.ranks[1]).toEqual({ stars: 3, rank: 'Major', promotionLine: { speaker: 'idit', text: 'Troisième étoile.' } });
    expect(out.ranks[0]).toBe(commander.ranks[0]);
  });
  it('never adds a promotion line to a rank that has none', () => {
    expect(applyCommanderLocale(commander, { ranks: { '2': { promotion_line: 'x' } } })).toBe(commander);
  });
  it('replaces a villain line per state, leaves the other states, and the other villains', () => {
    const out = applyCommanderLocale(commander, { villains: { marj: { captured: 'Capturé.' } } });
    expect(out.villains?.marj.lines).toEqual({ at_large: 'At large.', captured: 'Capturé.', killed: 'Killed.' });
    expect(out.villains?.sur).toBe(commander.villains?.sur);
    expect(out.ranks).toBe(commander.ranks);
  });
  it('never adds lines to a villain that has none', () => {
    expect(applyCommanderLocale(commander, { villains: { sur: { captured: 'x' } } })).toBe(commander);
  });
  it('returns the data BY REFERENCE for a null overlay, an absent key, an empty entry, an empty text, a text equal to the English and a src-only overlay', () => {
    expect(applyCommanderLocale(commander, null)).toBe(commander);
    expect(applyCommanderLocale(commander, {})).toBe(commander);
    expect(applyCommanderLocale(commander, { ranks: { '9': { rank: 'X' } }, villains: { nobody: { killed: 'X' } } })).toBe(commander);
    expect(applyCommanderLocale(commander, { ranks: { '2': {} }, villains: { marj: {} } })).toBe(commander);
    expect(applyCommanderLocale(commander, { ranks: { '2': { rank: '' } }, villains: { marj: { killed: '' } } })).toBe(commander);
    expect(applyCommanderLocale(commander, { ranks: { '2': { rank: 'Captain' } }, villains: { marj: { killed: 'Killed.' } } })).toBe(commander);
    expect(applyCommanderLocale(commander, { src: { 'ranks.2.rank': 'ab12cd34' } })).toBe(commander);
  });
  it('never reaches the prototype: an inherited member of either table is not an entry', () => {
    const proto = Object.prototype as unknown as Record<string, unknown>;
    proto['2'] = { rank: 'INHERITED' };
    proto.marj = { captured: 'INHERITED' };
    try {
      expect(applyCommanderLocale(commander, { ranks: {}, villains: {} } as CommanderLocaleOverlay)).toBe(commander);
    } finally {
      delete proto['2'];
      delete proto.marj;
    }
  });
  it('works on the real commander file (the parsed shape the app holds) and does not touch it', () => {
    const real = {
      ranks: commanderJson.ranks.map((r) => ({ stars: r.stars, rank: r.rank, ...('promotion_line' in r ? { promotionLine: r.promotion_line } : {}) })),
      villains: commanderJson.villains,
    } as unknown as CommanderTextData;
    const before = JSON.stringify(commanderJson);
    const out = applyCommanderLocale(real, { ranks: { '4': { rank: 'Changed' } }, villains: { sur: { killed: 'Changed' } } });
    expect(out.ranks.find((r) => r.stars === 4)?.rank).toBe('Changed');
    expect(out.villains?.sur.lines?.killed).toBe('Changed');
    expect(JSON.stringify(commanderJson)).toBe(before);
  });
});
