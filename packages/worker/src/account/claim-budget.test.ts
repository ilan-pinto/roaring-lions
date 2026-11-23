/**
 * One `POST claim` stays under the Workers Free plan's 50 D1 queries per invocation, in its worst case: a stored campaign (so
 * the device's campaign goes to a `claim` system slot and the system slots are counted), the player-slot room counted, a
 * device with every entitlement the Stores sell, coupons, and the batch failing its CAS on the first tries, so `budgetedOp`
 * re-reads and rebuilds up to `CAS_TRIES` (3). Before this pin the route made 51 calls there, so a claim that lost two races
 * threw on its 51st query and the player's sign-in sync failed.
 *
 * Metered with the cron's meter (`test-d1-meter.ts`, GH-1432). The GATE is the platform's own count, a batch as ONE query
 * (`calls`, Cloudflare's "Queries per Worker invocation"): the claim's one batch carries a statement per carried entitlement,
 * journal row and stored slot, so the cron's stricter per-statement policy is not one a claim can meet, and it is reported
 * (`statements`), not gated. The 51st call throws, so a run past the limit cannot pass quietly. The pin is EXACT, so a new
 * query on the claim path fails here (above the pin, long before 50) and is weighed against the headroom.
 *
 * GH-1680 C6: with the credits flag open, a member with no `brigade_state` row is seeded by the claim (the row read and the
 * migrate check each try, the seed in the batch, the state answer's row read), so the flag-open seeding claim is the worst
 * case, pinned as `WORST`; the flag-closed route keeps its own exact pin (`CLOSED`).
 */
import { emptyAccount } from '@lions/economy';
import { describe, expect, it } from 'vitest';
import { CAS_TRIES } from './config';
import { LIMIT, world0 as world0Of } from './claim-budget.test-helper';
import { TEST_COUPON_COIN_ID } from './test-kit';
/** The racing wallet write a lost batch is staged with (the helper takes it from here: see its `race`). GH-1680 C9: the world
 *  lives in `claim-budget.test-helper.ts`, shared with `claim-budget-open.test.ts`. */
const RACE = "UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'";
/** A member (with a stored campaign unless `stored: false`), and `fails` claim batches lost to a racing wallet write. With
 *  `open` (GH-1680 C6), the credits flag is open and the member has no credits row, so the claim seeds one from the helper's
 *  310-credit brigade; closed, the campaigns carry the empty account, as dev's pin measured. */
const world0 = (o: { fails: number; stored?: boolean; newDay?: boolean; open?: boolean }) =>
  world0Of({ ...o, open: o.open === true, ...(o.open === true ? {} : { brigade: emptyAccount() }), race: RACE });

/**
 * The measured worst case (a session's first request of the day, which refreshes it in one batch; a stored campaign; two
 * lost batches, the third lands), gated by `calls` against 50. It was 51
 * before this pin (dev at ac080ac12: the 51st call threw; 49 on the busy path, 48 with no stored campaign), so the route
 * trimmed 11 with no change in behaviour: the revisions read after a lost race is the next try's `seen` (`budgetedOp`, 2),
 * the device's stored result and the device count are one read (3), the used coupons and the coupon coins one read (3),
 * and the slot counts are read once a try and handed to `conflictSlot` (3). The per-statement count (`statements`) is
 * reported, not gated. GH-1680 C4 adds one: the answer's `stateOf` reads `flags.credits` (41 -> 42, 126 -> 127 statements;
 * with the flag open it reads the member's brigade row too, one more). That is the flag-CLOSED route's pin, kept exact here.
 */
const CLOSED = { calls: 42, statements: 127 };
/**
 * GH-1680 C6: the worst case with the credits flag open, a member with no credits row, so the claim seeds one (the same
 * session-first-of-the-day, stored-campaign, two-lost-batches claim). It reads the row and the migrate check each try, writes
 * the seed in the batch, and the state answer reads the row: 42 -> 49 calls, 127 -> 143 statements (C6's own head measured
 * 48 without the session refresh dev's pin added). Measured by this test, not by arithmetic. C10 moves the claim's credits
 * work into its own request, which is meant to lower it.
 */
const WORST = { calls: 49, statements: 143 };
/** The room left under the platform's 50 at the worst case: 49 of 50, 1 spare (48 on a session already seen today). */
const HEADROOM = 1;

describe('one claim stays under 50 D1 queries per invocation, the worst case over CAS_TRIES', () => {
  it('CAS_TRIES is the 3 this budget was measured for, and the pin leaves the stated headroom', () => {
    expect(CAS_TRIES).toBe(3);
    expect(LIMIT - WORST.calls).toBe(HEADROOM);
  });

  it('the meter is not blind: with the limit lowered under the claim\'s cost, the call throws and the throw is recorded', async () => {
    const w = await world0({ fails: 0 });
    // As if 45 queries were already spent in this invocation: the claim's own cost takes it past 50.
    const out = await w.claim(1, LIMIT - 5).then((r) => r.status, (e: unknown) => String(e));
    expect(w.meter.over, String(out)).toBeGreaterThan(0);
  });

  it('flag closed: a claim on a session first used today, with a stored campaign, that loses its batch twice and lands on the third try, pinned', async () => {
    const w = await world0({ fails: CAS_TRIES - 1, newDay: true });
    const r = await w.claim(1);
    expect(r.status, w.meter.log.join('\n')).toBe(200);
    // Not vacuous: the batch really was lost twice, the campaign really went to a system slot, and the slot cap really cut.
    expect(w.raced()).toBe(CAS_TRIES - 1);
    const body = (await r.json()) as { campaign: { serverId: string }; slots: { status: string; reason?: string }[]; carried: unknown[]; coupons: unknown[] };
    expect(body.campaign.serverId).not.toBe('campaign');
    expect(w.count("SELECT COUNT(*) AS n FROM save_slot WHERE member_id = 'm1' AND origin <> 'player'")).toBe(1);
    expect(body.slots.filter((s) => s.reason === 'cap').length).toBe(4);
    expect(body.carried.length).toBeGreaterThan(0);
    expect(body.coupons.length).toBe(2);
    // GH-1680 C9: not vacuous: the session really was refreshed by this request, and the refresh is in the count.
    expect(w.meter.log.some((l) => /UPDATE session SET expires_at/.test(l)), w.meter.log.join('\n')).toBe(true);
    expect(w.meter.over).toBe(0);
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThanOrEqual(LIMIT - HEADROOM);
    expect({ calls: w.meter.calls, statements: w.meter.n }).toEqual(CLOSED);
  });

  it('GH-1680 C6, flag open: the same claim SEEDS the member\'s credits row, and is the worst case, pinned', async () => {
    const w = await world0({ fails: CAS_TRIES - 1, newDay: true, open: true });
    const r = await w.claim(1);
    expect(r.status, w.meter.log.join('\n')).toBe(200);
    // Not vacuous: the batch really was lost twice, the seed really landed (one migrate row), and the slot cap really cut.
    expect(w.raced()).toBe(CAS_TRIES - 1);
    const body = (await r.json()) as { campaign: { serverId: string }; slots: { status: string; reason?: string }[]; carried: unknown[]; state: { credits?: unknown } };
    expect(body.campaign.serverId).not.toBe('campaign');
    expect(body.slots.filter((s) => s.reason === 'cap').length).toBe(4);
    expect(body.carried.length).toBeGreaterThan(0);
    // The state answer reuses the request's flag read: open, it carries the seeded row.
    expect(body.state.credits).toMatchObject({ balance: 310, revision: 1 });
    expect(w.count("SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1' AND kind = 'migrate'")).toBe(1);
    expect(w.meter.over).toBe(0);
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThanOrEqual(LIMIT - HEADROOM);
    expect({ calls: w.meter.calls, statements: w.meter.n }).toEqual(WORST);
  });

  it('GH-1680 C6, flag open: a busy claim, and one with no stored campaign (the claim seeds from its own), cost no more', async () => {
    const busy = await world0({ fails: CAS_TRIES, open: true });
    const r = await busy.claim(1);
    expect([r.status, await r.json()]).toEqual([409, { error: 'busy' }]);
    expect(busy.raced()).toBe(CAS_TRIES);
    expect(busy.meter.calls, busy.meter.log.join('\n')).toBe(45);
    const own = await world0({ fails: CAS_TRIES - 1, open: true, stored: false });
    const r2 = await own.claim(1);
    expect(r2.status, own.meter.log.join('\n')).toBe(200);
    expect(own.raced()).toBe(CAS_TRIES - 1);
    expect(own.count("SELECT COUNT(*) AS n FROM credit_journal WHERE kind = 'migrate'")).toBe(1);
    expect(own.meter.calls, own.meter.log.join('\n')).toBe(48);
  });

  it('a claim that loses every try answers 409 busy, under the pin too', async () => {
    const w = await world0({ fails: CAS_TRIES });
    const r = await w.claim(1);
    expect([r.status, await r.json()]).toEqual([409, { error: 'busy' }]);
    expect(w.raced()).toBe(CAS_TRIES);
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThanOrEqual(CLOSED.calls);
    // Exact, so a query added only to the busy path shows here too (it was 49 before the trims, 38 before GH-1680 C6 moved
    // the one `flags.credits` read to the top of the request, ahead of the tries, where a busy answer pays it too).
    expect(w.meter.calls).toBe(39);
  });

  it('no stored campaign (the device\'s campaign becomes the active one) costs no more', async () => {
    const w = await world0({ fails: CAS_TRIES - 1, stored: false });
    const r = await w.claim(1);
    expect(r.status, w.meter.log.join('\n')).toBe(200);
    expect(w.raced()).toBe(CAS_TRIES - 1);
    expect(((await r.json()) as { campaign: { serverId: string } }).campaign.serverId).toBe('campaign');
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThanOrEqual(CLOSED.calls);
    // Exact: it was 48 before the trims, 40 before C4's `flags.credits` read.
    expect(w.meter.calls).toBe(41);
  });

  it('the reads the budget merged still decide: a repeat device gets its stored result, a second device\'s journal row is a claim, a used coupon pays nothing', async () => {
    const w = await world0({ fails: 0 });
    const first = await w.claim(1);
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { coupons: { id: string; credited: number }[] };
    expect(firstBody.coupons.find((c) => c.id === TEST_COUPON_COIN_ID)?.credited).toBeGreaterThan(0);
    const again = await w.claim(1);
    expect(again.status).toBe(200);
    expect(w.count("SELECT COUNT(*) AS n FROM device_claim WHERE member_id = 'm1'")).toBe(1);
    const second = await w.claim(2);
    expect(second.status).toBe(200);
    // The coin coupon was used by the first device: the second is credited nothing for it.
    expect(((await second.json()) as { coupons: { id: string; credited: number }[] }).coupons.find((c) => c.id === TEST_COUPON_COIN_ID)?.credited).toBe(0);
    expect(w.count("SELECT COUNT(*) AS n FROM coin_journal WHERE member_id = 'm1' AND kind = 'backfill'")).toBe(1);
    expect(w.count("SELECT COUNT(*) AS n FROM coin_journal WHERE member_id = 'm1' AND kind = 'claim'")).toBe(1);
  });
});
