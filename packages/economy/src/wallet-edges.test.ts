import { describe, expect, it } from 'vitest';
import { emptyAccount, payMission } from './brigade';
import { buyTierWithCoins, buyUnitWithCoins, emptyRoar, grantCouponCoins, resetFree, type RoarReceipt, type RoarWallet } from './wallet';

// GH-1385 batch 8: the whole-number guards on a coin amount, the paid half of a tier purchase, what a reset keeps, and the
// first one-credit pay of a mission. Every expected value is a literal; wallets are written out by hand.

const wallet = (free: number, paid = 0): RoarWallet => ({ ...emptyRoar(), coins: { free, paid } });

describe('a coin amount must be a whole number of at least 1', () => {
  it('a coupon grant of 1.5, NaN, 0 or -2 leaves the wallet as it was; 2 adds 2', () => {
    const w = wallet(10);
    for (const n of [1.5, Number.NaN, 0, -2]) expect(grantCouponCoins(w, n, ['c'], 1), String(n)).toBe(w);
    expect(grantCouponCoins(w, 2, ['c'], 1).coins).toEqual({ free: 12, paid: 0 });
  });

  it('a unit or a tier cannot be bought for 1.5 coins or 0, even with coins to spare; for 1 it can', () => {
    const w = wallet(100);
    for (const n of [1.5, Number.NaN, 0]) {
      expect(buyUnitWithCoins(w, 'at_team', n, 15, 1).ok, `unit ${n}`).toBe(false);
      expect(buyTierWithCoins(w, 'at_team', 'armour', 1, 0, n, 15, 1).ok, `tier ${n}`).toBe(false);
    }
    expect(buyUnitWithCoins(w, 'at_team', 1, 10, 1).ok).toBe(true);
    expect(buyTierWithCoins(w, 'at_team', 'armour', 1, 0, 1, 10, 1).ok).toBe(true);
  });
});

describe('a tier bought partly with paid coins', () => {
  it('counts a paid tier only when a paid coin was spent, and the receipt names the split', () => {
    const paidBuy = buyTierWithCoins(wallet(0, 30), 'at_team', 'armour', 1, 0, 20, 200, 7);
    expect(paidBuy.ok).toBe(true);
    expect(paidBuy.account.entitlements.upgrades['at_team']?.['armour']).toEqual({ tier: 1, paidTiers: 1 });
    expect(paidBuy.account.receipts.at(-1)).toMatchObject({ kind: 'tier', tier: 1, coins: { free: 0, paid: 20 }, credits: 200 });
    const freeBuy = buyTierWithCoins(wallet(30, 0), 'at_team', 'armour', 1, 0, 20, 200, 7);
    expect(freeBuy.account.entitlements.upgrades['at_team']?.['armour']).toEqual({ tier: 1, paidTiers: 0 });
    expect(freeBuy.account.receipts.at(-1)).toMatchObject({ coins: { free: 20, paid: 0 } });
  });
});

describe('what a reset of the free half keeps', () => {
  it('keeps a receipt that spent even one paid coin, and drops the free-only ones', () => {
    const r = (id: string, free: number, paid: number): RoarReceipt => ({ kind: 'unit', id, at: 1, coins: { free, paid }, unitId: 'at_team', credits: 10 });
    const w: RoarWallet = { ...wallet(5, 3), receipts: [r('free-only', 10, 0), r('one-paid', 9, 1), r('mixed', 5, 5)] };
    const after = resetFree(w);
    expect(after.receipts.map((x) => x.id)).toEqual(['one-paid', 'mixed']);
    expect(after.coins).toEqual({ free: 0, paid: 3 });
  });
});

describe('the first pay of a mission', () => {
  it('a mission paid 1 credit is recorded as paid 1 in the lifetime and the campaign record, and a repeat pays nothing', () => {
    const first = payMission(emptyAccount(), 'm1', 1, 5);
    expect(first.paid).toBe(1);
    expect(first.account.paid).toEqual({ m1: 1 });
    expect(first.account.campaign_paid).toEqual({ m1: 1 });
    expect(first.account.balance).toBe(1);
    const again = payMission(first.account, 'm1', 1, 6);
    expect(again.paid).toBe(0);
    expect(again.account).toBe(first.account);
  });

  it('the campaign record advances alone when the lifetime best is already higher', () => {
    const base = { ...emptyAccount(), paid: { m1: 5 }, campaign_paid: {} };
    const r = payMission(base, 'm1', 3, 9, 'campaign');
    expect(r.paid).toBe(3);
    expect(r.account.paid).toEqual({ m1: 5 });
    expect(r.account.campaign_paid).toEqual({ m1: 3 });
  });
});
