/**
 * GH-298 (S9a, GH-2842): no officer is on the Roar-coin shelf (lead, 30 Sep: an officer is earned or bought with
 * credits, never with coins). No officer is in `data/units` yet, so these tests feed the four STAGED officer files
 * (`docs/campaign/heroes/staged/`) through the same catalogue builder the shipped units go through, `storeUnitsOf`.
 * Every id and price below is a literal. When S9 lands the four types in `data/units`, this switches to the shipped
 * catalogue, `storeUnits(new Set())`, and pins that none of the four has a coin price there.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { storeUnitsOf } from './store-input';
import { buyEnabled, buyWithCoins, coinCost, storeItems, tierItem, type StoreInput, type StoreUnit } from './stores';
import { emptyRoar, type RoarWallet } from './wallet';

type UnitEntry = Parameters<typeof storeUnitsOf>[0][number];

const OFFICERS = ['officer_infantry', 'officer_fires', 'officer_armour', 'officer_engineer'] as const;
const staged = (id: string): UnitEntry =>
  JSON.parse(fs.readFileSync(fileURLToPath(new URL(`../../../docs/campaign/heroes/staged/${id}.json`, import.meta.url)), 'utf8')) as UnitEntry;

/** The same file with its `officer` block taken out: the control that proves a refusal is the filter's, not the price's. */
function unOfficered(id: string): UnitEntry {
  const u = { ...(staged(id) as unknown as Record<string, unknown>) };
  delete u.officer;
  return { ...u, id: `${id}_plain` } as unknown as UnitEntry;
}

/** A wallet that could buy anything on the shelf: 50,000 free coins. */
function rich(): RoarWallet {
  return { ...emptyRoar(), coins: { free: 50_000, paid: 0 } };
}
const RICH = { live: true, coins: 50_000 } as const;

function inputOf(list: readonly UnitEntry[]): StoreInput {
  return { units: storeUnitsOf(list, new Set()), ledger: {}, credits: 0, owned: {} };
}

describe('GH-298 S9a: officers are off the coin path', () => {
  it('reads all four staged officers as officers with a credit price (the fixture is what it claims)', () => {
    const prices = OFFICERS.map((id) => {
      const u = staged(id) as unknown as { officer?: { branch: string }; unlock?: { price?: number } };
      expect(u.officer).toBeDefined();
      return u.unlock?.price;
    });
    // Literals from the staged files: 1200, 1500, 2400, 1800 credits.
    expect(prices).toEqual([1200, 1500, 2400, 1800]);
  });

  it('keeps every officer in the catalogue, marked noCoins, and marks nothing else', () => {
    const cat = storeUnitsOf([...OFFICERS.map(staged), unOfficered('officer_infantry')], new Set());
    expect(cat.map((u) => [u.id, u.noCoins])).toEqual([
      ['officer_infantry', true],
      ['officer_fires', true],
      ['officer_armour', true],
      ['officer_engineer', true],
      ['officer_infantry_plain', undefined],
    ]);
  });

  it('puts no officer on the coin shelf: a credit price, no coin price, no Buy, against a wallet that could pay', () => {
    const { units: shelf } = storeItems(inputOf(OFFICERS.map(staged)));
    expect(shelf.map((i) => [i.id, i.credits, i.coins])).toEqual([
      ['officer_infantry', 1200, undefined],
      ['officer_fires', 1500, undefined],
      ['officer_armour', 2400, undefined],
      ['officer_engineer', 1800, undefined],
    ]);
    for (const item of shelf) {
      expect(coinCost(item)).toBeNull();
      expect(buyEnabled(item, RICH)).toBe(false);
    }
  });

  it('refuses a coin Buy of each officer, and buys the same unit without its officer block (the control)', () => {
    const input = inputOf([...OFFICERS.map(staged), unOfficered('officer_infantry')]);
    for (const id of OFFICERS) {
      const w = rich();
      const r = buyWithCoins(input, w, { kind: 'unit', unitId: id }, 7);
      expect(r.ok).toBe(false);
      expect(r.account).toBe(w);
    }
    // 1200 credits is 120 coins (`coinPrice`: credits / 10, rounded up to a multiple of 10).
    const ok = buyWithCoins(input, rich(), { kind: 'unit', unitId: 'officer_infantry_plain' }, 7);
    expect(ok.ok).toBe(true);
    expect(ok.account.coins.free).toBe(50_000 - 120);
  });

  it('refuses a coin Buy of a tier on a noCoins unit, on the card and in the purchase; the unmarked tier sells (the control)', () => {
    // An officer has no upgrade tracks today; the guard does not depend on that. inf_squad's tracks, borrowed.
    const tracks = units.inf_squad.upgrades;
    const track = Object.keys(tracks)[0];
    const marked: StoreUnit = { id: 'officer_infantry', name: 'x', upgrades: tracks, noCoins: true };
    const plain: StoreUnit = { id: 'officer_infantry', name: 'x', upgrades: tracks };
    const ask = { kind: 'tier', unitId: 'officer_infantry', track, tier: 1 } as const;
    const input = { units: [marked], ledger: {}, credits: 0, owned: {} };
    expect(coinCost(tierItem(marked, track, input, true))).toBeNull();
    expect(buyEnabled(tierItem(marked, track, input, true), RICH)).toBe(false);
    expect(buyEnabled(tierItem(plain, track, { ...input, units: [plain] }, true), RICH)).toBe(true);
    expect(buyWithCoins(input, rich(), ask, 7).ok).toBe(false);
    expect(buyWithCoins({ units: [plain], ledger: {}, credits: 0, owned: {} }, rich(), ask, 7).ok).toBe(true);
  });
});
