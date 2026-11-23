// GH-1680 C2 (design section 2): the credit earn rule's home. It re-exports the sim's own rules (so nothing re-derives them),
// clamps a victory's reported facts to the mission's bounds, never prices above the ceiling, pays through `payMission`'s
// improvement rule, and pays nothing for a mission with no bound (the tutorial). Nothing CALLS it to pay yet (that is C3).
import { describe, expect, it } from 'vitest';
import * as sim from '@lions/sim';
import { creditBounds, type CreditBound } from '@lions/data';
import { emptyAccount } from './brigade';
import * as earn from './credit-earn';
import { clampFacts, creditValue, factStars, payCredits, type CreditFacts } from './credit-earn';

const ids = Object.keys(creditBounds).sort();
const AT = 1_000;
/** A made-up mission for the literal cases: two carrying secondaries, a force of 6, a floor of 40 (stars at 60). */
const FIX: Readonly<Record<string, CreditBound>> = { m: { carrying: 2, force: 6, failBelow: 40, ceiling: 100 + 80 + 60 + 40 } };
const facts = (o: Partial<CreditFacts> = {}): CreditFacts => ({ carrying: 0, fielded: 0, lost: 0, roe: 0, ...o });

describe('credit-earn: the rules are the sim\'s own, re-exported, not copies', () => {
  it('creditsFor, creditInputFrom, CREDIT_WEIGHTS, starRoeFloor and starsFor are the @lions/sim bindings', () => {
    expect(earn.creditsFor).toBe(sim.creditsFor);
    expect(earn.creditInputFrom).toBe(sim.creditInputFrom);
    expect(earn.CREDIT_WEIGHTS).toBe(sim.CREDIT_WEIGHTS);
    expect(earn.starRoeFloor).toBe(sim.starRoeFloor);
    expect(earn.starsFor).toBe(sim.starsFor);
  });
});

describe('creditValue: the clamp', () => {
  it('literal cases on a made-up bound', () => {
    expect(creditValue('m', facts({ carrying: 2, fielded: 6, lost: 0, roe: 100 }), FIX)).toBe(280); // the ceiling
    expect(creditValue('m', facts({ carrying: 9, fielded: 60, lost: -5, roe: 900 }), FIX)).toBe(280); // every fact over: clamped to it
    expect(creditValue('m', facts({ carrying: 1, fielded: 6, lost: 2, roe: 70 }), FIX)).toBe(100 + 40 + 40 + 10);
    expect(creditValue('m', facts({ fielded: 3, lost: 9 }), FIX)).toBe(100); // lost clamped to fielded: nobody home, not negative
    expect(creditValue('m', facts({ carrying: 1.9, fielded: Number.NaN, roe: -3 }), FIX)).toBe(140); // floored, NaN reads 0
    expect(creditValue('m', { carrying: '2', fielded: null, lost: undefined, roe: {} } as unknown as CreditFacts, FIX)).toBe(100);
  });

  it('clampFacts holds each fact to its bound', () => {
    expect(clampFacts(facts({ carrying: 5, fielded: 7, lost: 9, roe: 101 }), FIX.m)).toEqual({ carrying: 2, fielded: 6, lost: 6, roe: 100 });
  });

  it('pays 0 for the tutorial and for an id no bound names', () => {
    const max = facts({ carrying: 99, fielded: 99, roe: 100 });
    expect(creditValue('beit_sahwan_0_tutorial', max)).toBe(0);
    expect(creditValue('no_such_mission', max)).toBe(0);
    expect(creditValue('toString', max)).toBe(0); // not a prototype key
  });

  it.each(ids)('%s: the maxima price at exactly the ceiling, and no report prices above it', (id) => {
    const b = creditBounds[id];
    expect(creditValue(id, facts({ carrying: b.carrying, fielded: b.force, lost: 0, roe: 100 }))).toBe(b.ceiling);
    expect(creditValue(id, facts({ carrying: 1e9, fielded: 1e9, lost: -1e9, roe: 1e9 }))).toBe(b.ceiling);
    for (const carrying of [0, b.carrying]) for (const fielded of [0, b.force]) for (const roe of [0, 69, 100]) {
      expect(creditValue(id, facts({ carrying, fielded, roe }))).toBeLessThanOrEqual(b.ceiling);
    }
  });
});

describe('factStars: the grade the facts imply, through starsFor', () => {
  it('literal cases on the made-up bound (floor 60, two carrying)', () => {
    expect(factStars('m', facts({ roe: 59, carrying: 2 }), FIX)).toBe(1);
    expect(factStars('m', facts({ roe: 60, carrying: 1 }), FIX)).toBe(2);
    expect(factStars('m', facts({ roe: 60, carrying: 2 }), FIX)).toBe(3);
    expect(factStars('m', facts({ roe: 100, carrying: 7 }), FIX)).toBe(3);
  });
  it('a mission with no carrying secondary tops out at two; no bound reads 0', () => {
    const none: Readonly<Record<string, CreditBound>> = { n: { carrying: 0, force: 1, failBelow: null, ceiling: 140 } };
    expect(factStars('n', facts({ roe: 100 }), none)).toBe(2);
    expect(factStars('n', facts({ roe: 69 }), none)).toBe(1);
    expect(factStars('beit_sahwan_0_tutorial', facts({ roe: 100 }))).toBe(0);
  });
});

describe('payCredits: payMission\'s improvement rule over the clamped value', () => {
  it('pays the value once, nothing on a replay, and the difference on a better run; the journal of grants sums to the balance', () => {
    const a0 = emptyAccount();
    const first = payCredits(a0, 'm', facts({ carrying: 1, fielded: 6, lost: 2, roe: 70 }), AT, 'lifetime', FIX);
    expect([first.paid, first.value, first.account.balance]).toEqual([190, 190, 190]);
    const replay = payCredits(first.account, 'm', facts({ carrying: 1, fielded: 6, lost: 2, roe: 70 }), AT + 1, 'lifetime', FIX);
    expect(replay.paid).toBe(0);
    expect(replay.account).toBe(first.account); // by identity
    const better = payCredits(replay.account, 'm', facts({ carrying: 2, fielded: 6, lost: 0, roe: 100 }), AT + 2, 'lifetime', FIX);
    expect([better.paid, better.account.balance, better.account.paid.m]).toEqual([90, 280, 280]);
    expect(better.account.grants.reduce((n, g) => n + g.amount, 0)).toBe(better.account.balance);
  });

  it('a forged report pays no more than the ceiling, however often it is sent', () => {
    let a = emptyAccount();
    for (let i = 0; i < 3; i++) a = payCredits(a, 'm', facts({ carrying: 1e6, fielded: 1e6, roe: 1e6 }), AT + i, 'lifetime', FIX).account;
    expect(a.balance).toBe(280);
  });

  it('the tutorial pays 0 and leaves the account as it was', () => {
    const a0 = emptyAccount();
    const r = payCredits(a0, 'beit_sahwan_0_tutorial', facts({ carrying: 9, fielded: 9, roe: 100 }), AT);
    expect([r.paid, r.value]).toEqual([0, 0]);
    expect(r.account).toBe(a0);
  });

  it('scope campaign measures against this campaign\'s record, as payMission does', () => {
    const a = payCredits(emptyAccount(), 'm', facts({ roe: 100, fielded: 6 }), AT, 'lifetime', FIX).account; // 100 + 60 + 40
    expect(a.paid.m).toBe(200);
    const fresh = { ...a, campaign_paid: {} };
    const r = payCredits(fresh, 'm', facts({ roe: 100, fielded: 6 }), AT + 1, 'campaign', FIX);
    expect(r.paid).toBe(200);
    expect(payCredits(fresh, 'm', facts({ roe: 100, fielded: 6 }), AT + 1, 'lifetime', FIX).paid).toBe(0);
  });
});
