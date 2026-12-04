import { describe, expect, it } from 'vitest';
import type { LedgerData, MissionResult } from '@lions/sim';
import { buyEnabled, COIN_PACKS, meanPay, PREVIEW_WALLET, unitItem, type StoreInput, type StoreUnit } from './stores';

// GH-1385 batch 9: the numbers the Stores tell a player (what a mission pays on average, how many missions a gap takes) and the
// edges where a gate opens. Gates are written as literals, never read from unit data.

const input = (over: Partial<StoreInput> = {}): StoreInput => ({ units: [], ledger: {}, credits: 0, owned: {}, ...over });
const unit = (unlock: StoreUnit['unlock']): StoreUnit => ({ id: 'u1', name: 'U', unlock });
const results = (stars: MissionResult['stars'][]): LedgerData => ({
  'campaign.mission_results': Object.fromEntries(stars.map((s, i) => [`m${i}`, { stars: s, roe: 90, ticks: 0, lost: 0 }])),
});

describe('meanPay: what a mission pays on average', () => {
  it('is the account\'s own mean of whole positive pays, at least 1', () => {
    expect(meanPay({ a: 100, b: 200 })).toBe(150);
    expect(meanPay({ a: 0, b: 100 })).toBe(100); // a mission that paid nothing is not a pay
    expect(meanPay({ a: 1 })).toBe(1);
    expect(meanPay({ a: 1, b: 2 })).toBe(2); // 1.5 rounds up
  });

  it('is the ladder\'s mean (10,803 over 48 missions = 225, rounded; 11,128 = 232 before GH-1387; 11,188 = 233 before GH-1907 merged; 10,392 over 44 before Jurf Nadi; 9,422 over 40 before Mina Sahil) when the record has no whole positive pay', () => {
    for (const paid of [undefined, {}, { a: 0 }, { a: 1.5 }, { a: -3 }] as (Record<string, number> | undefined)[]) expect(meanPay(paid), JSON.stringify(paid)).toBe(225);
  });
});

describe('the honest line of a closed unit', () => {
  it('stars: missions needed at this player\'s own rate, and 3 a mission before any is graded', () => {
    const gate = { starsMin: 10 };
    expect(unitItem(unit(gate), input()).honest).toEqual({ kind: 'stars', missions: 4, have: 0, need: 10 }); // ceil(10 / 3)
    expect(unitItem(unit(gate), input({ ledger: results([1]) })).honest).toEqual({ kind: 'stars', missions: 9, have: 1, need: 10 }); // 1 a mission
    expect(unitItem(unit(gate), input({ ledger: results([0, 0]) })).honest).toEqual({ kind: 'stars', missions: 10, have: 0, need: 10 }); // never below 1 a mission
  });

  it('stars met exactly but a named mission still open: the line is the mission, not a stars estimate of 0 missions', () => {
    const gate = { starsMin: 3, afterMission: 'm1' };
    expect(unitItem(unit(gate), input({ ledger: results([3]) })).honest).toEqual({ kind: 'mission', missionId: 'm1' });
  });

  it('stars: exactly the floor opens it by play; one short does not', () => {
    const gate = { starsMin: 3 };
    expect(unitItem(unit(gate), input({ ledger: results([3]) })).state).toBe('earned');
    expect(unitItem(unit(gate), input({ ledger: results([2]) })).state).toBe('locked');
  });

  it('a named mission: open once the ledger lists it, closed for a ledger that does not hold a list', () => {
    const gate = { afterMission: 'm1' };
    expect(unitItem(unit(gate), input({ ledger: { 'campaign.completed_missions': ['m1'] } })).state).toBe('earned');
    expect(unitItem(unit(gate), input({ ledger: { 'campaign.completed_missions': [] } })).honest).toEqual({ kind: 'mission', missionId: 'm1' });
    // A string is not a list, even one that contains the id.
    expect(unitItem(unit(gate), input({ ledger: { 'campaign.completed_missions': 'm1' as unknown as string[] } })).honest).toEqual({ kind: 'mission', missionId: 'm1' });
    expect(unitItem(unit(gate), input({ ledger: { 'campaign.completed_missions': 'm1' as unknown as string[] } })).state).toBe('locked');
  });

  it('the credit path: a price the credits cover to the credit is payNow, one credit short is one mission', () => {
    const gate = { price: 500 };
    const at = unitItem(unit(gate), input({ credits: 500 }));
    expect([at.state, at.honest]).toEqual(['affordable', { kind: 'payNow' }]);
    const short = unitItem(unit(gate), input({ credits: 499 }));
    expect([short.state, short.honest]).toEqual(['locked', { kind: 'pay', missions: 1 }]);
    expect(unitItem(unit(gate), input({ credits: 0 })).honest).toEqual({ kind: 'pay', missions: 3 }); // ceil(500 / 233)
  });
});

describe('the preview wallet and the coin packs', () => {
  it('the preview wallet is not live and holds nothing, and buys nothing', () => {
    expect(PREVIEW_WALLET).toEqual({ live: false, coins: 0 });
    const item = unitItem(unit({ price: 100 }), input({ credits: 0 }));
    expect(buyEnabled(item)).toBe(false);
    expect(buyEnabled(item, { live: true, coins: 1000 })).toBe(true);
  });

  it('a coin pack is for sale only while purchases are open (they are not)', () => {
    for (const pack of COIN_PACKS) expect(buyEnabled(pack, { live: true, coins: 1_000_000 })).toBe(false);
  });
});
