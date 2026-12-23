/**
 * GH-298 (S9a, GH-2842): no officer is on the Roar-coin shelf (lead, 30 Sep: an officer is earned or bought with
 * credits, never with coins), and until `OFFICERS_OPEN` no officer is on any shelf (S9b). The coin rule is judged on the
 * shipped officer types fed to the catalogue builder directly, `storeUnitsOf`, because `storeUnits` leaves them out while
 * the switch is closed. Every id is a literal. The prices are this file's own, so a new shipped price changes nothing
 * here: tools/src/officers.test.ts holds the shipped ones.
 */
import { describe, expect, it } from 'vitest';
import { OFFICERS_OPEN, listedUnit, units } from '@lions/data';
import { creditPricesOf } from './credit-migrate';
import { storeUnits, storeUnitsOf } from './store-input';
import { buyEnabled, buyWithCoins, coinCost, storeItems, tierItem, type StoreInput, type StoreUnit } from './stores';
import { emptyRoar, type RoarWallet } from './wallet';

type UnitEntry = Parameters<typeof storeUnitsOf>[0][number];

const OFFICERS = ['officer_infantry', 'officer_fires', 'officer_armour', 'officer_engineer'] as const;
const PRICE = { officer_infantry: 1000, officer_fires: 2000, officer_armour: 3000, officer_engineer: 4000 } as const;
/** The shipped officer, at this file's price. */
function shipped(id: (typeof OFFICERS)[number]): UnitEntry {
  const u = units[id] as unknown as { unlock?: { price?: number } };
  return { ...u, unlock: { ...u.unlock, price: PRICE[id] } } as unknown as UnitEntry;
}

/** The same file with its `officer` block taken out: the control that proves a refusal is the filter's, not the price's. */
function unOfficered(id: (typeof OFFICERS)[number]): UnitEntry {
  const u = { ...(shipped(id) as unknown as Record<string, unknown>) };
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

describe('GH-298 S9b: no officer is in the Stores while OFFICERS_OPEN is false', () => {
  it('the switch is closed, and the shipped catalogue and its credit price book hold none of the four', () => {
    expect(OFFICERS_OPEN).toBe(false);
    const ids = storeUnits(new Set(OFFICERS)).map((u) => u.id);
    expect(ids).toContain('demo_tzav'); // the catalogue is a real one
    for (const id of OFFICERS) expect(ids, id).not.toContain(id);
    const book = JSON.stringify(creditPricesOf());
    expect(book).toContain('demo_tzav');
    expect(book).not.toMatch(/officer_/);
  });
  it('listedUnit: an officer only while open; a casualty and an enemy never', () => {
    expect([listedUnit(units.officer_infantry), listedUnit(units.officer_infantry, true)]).toEqual([false, true]);
    expect([units.inf_squad, units.wounded_kdf, units.militia_cell].map((u) => [listedUnit(u), listedUnit(u, true)])).toEqual([[true, true], [false, false], [false, false]]);
  });
});

describe('GH-298 S9a: officers are off the coin path', () => {
  it('reads all four officers as officers with a credit price (the fixture is what it claims)', () => {
    for (const id of OFFICERS) {
      const u = units[id] as unknown as { officer?: { branch: string }; unlock?: { price?: number } };
      expect(u.officer, id).toBeDefined();
      expect(u.unlock?.price, id).toBeGreaterThan(0);
    }
  });

  it('keeps every officer in the catalogue, marked noCoins, and marks nothing else', () => {
    const cat = storeUnitsOf([...OFFICERS.map(shipped), unOfficered('officer_infantry')], new Set());
    expect(cat.map((u) => [u.id, u.noCoins])).toEqual([
      ['officer_infantry', true],
      ['officer_fires', true],
      ['officer_armour', true],
      ['officer_engineer', true],
      ['officer_infantry_plain', undefined],
    ]);
  });

  it('puts no officer on the coin shelf: a credit price, no coin price, no Buy, against a wallet that could pay', () => {
    const { units: shelf } = storeItems(inputOf(OFFICERS.map(shipped)));
    expect(shelf.map((i) => [i.id, i.credits, i.coins])).toEqual([
      ['officer_infantry', 1000, undefined],
      ['officer_fires', 2000, undefined],
      ['officer_armour', 3000, undefined],
      ['officer_engineer', 4000, undefined],
    ]);
    for (const item of shelf) {
      expect(coinCost(item)).toBeNull();
      expect(buyEnabled(item, RICH)).toBe(false);
    }
  });

  it('refuses a coin Buy of each officer, and buys the same unit without its officer block (the control)', () => {
    const input = inputOf([...OFFICERS.map(shipped), unOfficered('officer_infantry')]);
    for (const id of OFFICERS) {
      const w = rich();
      const r = buyWithCoins(input, w, { kind: 'unit', unitId: id }, 7);
      expect(r.ok).toBe(false);
      expect(r.account).toBe(w);
    }
    // 1000 credits is 100 coins (`coinPrice`: credits / 10, rounded up to a multiple of 10).
    const ok = buyWithCoins(input, rich(), { kind: 'unit', unitId: 'officer_infantry_plain' }, 7);
    expect(ok.ok).toBe(true);
    expect(ok.account.coins.free).toBe(50_000 - 100);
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
