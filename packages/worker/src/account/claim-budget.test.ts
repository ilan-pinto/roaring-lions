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
 *
 * GH-1680 C10 (the claim split): the claim reads the credits in no query of its own (they are sub-selects of its first read)
 * and seeds nothing; the seed runs in the follow-up `credits/settle`, its own invocation, pinned here too (`SETTLE_LANDS`,
 * `SETTLE_WORST`).
 */
import { emptyAccount } from '@lions/economy';
import { describe, expect, it, vi } from 'vitest';
import { CAS_TRIES } from './config';
import { LIMIT, world0 as world0Of, type RowSeed } from './claim-budget.test-helper';
import { TEST_COUPON_COIN_ID } from './test-kit';
/** The racing wallet write a lost batch is staged with (the helper takes it from here: see its `race`). GH-1680 C9: the world
 *  lives in `claim-budget.test-helper.ts`, shared with `claim-budget-open.test.ts`. */
const RACE = "UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'";
/** A member (with a stored campaign unless `stored: false`), and `fails` claim batches lost to a racing wallet write. With
 *  `open` (GH-1680 C6), the credits flag is open and the member has no credits row, so the claim seeds one from the helper's
 *  310-credit brigade (C10: the follow-up settle seeds it, the claim does not); closed, the campaigns carry the empty account,
 *  as dev's pin measured. `row` and `raceFrom` are the helper's (C9, C10). */
const world0 = (o: { fails: number; stored?: boolean; newDay?: boolean; open?: boolean; row?: RowSeed; raceFrom?: number }) =>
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
 * GH-1680 C10: 42 -> 41, 127 -> 126: the `flags.credits` read is a sub-select of the claim's first read (`CREDITS_FACTS_SQL`).
 */
const CLOSED = { calls: 41, statements: 126 };
/**
 * GH-1680 C6: the worst case with the credits flag open, a member with no credits row, so the claim seeds one (the same
 * session-first-of-the-day, stored-campaign, two-lost-batches claim). It reads the row and the migrate check each try, writes
 * the seed in the batch, and the state answer reads the row: 42 -> 49 calls, 127 -> 143 statements (C6's own head measured
 * 48 without the session refresh dev's pin added). Measured by this test, not by arithmetic.
 *
 * GH-1680 C10 moved the claim's credits work into its own request (`credits/settle`): the flag read (1) and, each try, the
 * row read and the migrate check (6) are sub-selects of the claim's first read, and the state answer reuses the row that read
 * (1); the seed's statements left the batch. 49 -> 41 calls, 143 -> 129 statements, read from this test's run: the same 41 as
 * the flag-closed claim, the dev-alone count of PR 1728 (40 on a session already seen today).
 */
const WORST = { calls: 41, statements: 129 };
/** The room left under the platform's 50 at the worst case: 41 of 50, 9 spare. */
const HEADROOM = 9;
/**
 * GH-1680 C10: the follow-up `credits/settle`, on the session's first request of the day, an unmigrated member with a stored
 * campaign, the seed's batch lost to a racing coin write (its wallet guard). `SETTLE_LANDS`: lost twice, the third lands.
 * `SETTLE_WORST`: lost all three (409 `busy`, the revisions read once more), the settle's true worst case: 32 of 50.
 */
const SETTLE_LANDS = { calls: 30, statements: 43 };
const SETTLE_WORST = 32;
/** GH-2715: a claim whose batch loses the device key to a racing claim of the same device, then answers the racer's result:
 *  measured by this test, not by arithmetic. Under the worst case (`WORST`): one batch, not three. */
const LOST_RACE = { calls: 25, statements: 54 };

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

  it('GH-1680 C6, C10, flag open: the same claim by an unmigrated member seeds NOTHING, is the worst case, pinned; the follow-up settle seeds once', async () => {
    const w = await world0({ fails: CAS_TRIES - 1, newDay: true, open: true });
    const r = await w.claim(1);
    expect(r.status, w.meter.log.join('\n')).toBe(200);
    // Not vacuous: the batch really was lost twice, the session really was refreshed, and the slot cap really cut.
    expect(w.raced()).toBe(CAS_TRIES - 1);
    expect(w.meter.log.some((l) => /UPDATE session SET expires_at/.test(l)), w.meter.log.join('\n')).toBe(true);
    const body = (await r.json()) as { campaign: { serverId: string }; slots: { status: string; reason?: string }[]; carried: unknown[]; state: { credits?: unknown } };
    expect(body.campaign.serverId).not.toBe('campaign');
    expect(body.slots.filter((s) => s.reason === 'cap').length).toBe(4);
    expect(body.carried.length).toBeGreaterThan(0);
    // C10: the claim seeds nothing, and its answer carries the marker: the flag open, no row yet (`credits: null`).
    expect(body.state.credits).toBeNull();
    expect(w.count("SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1'")).toBe(0);
    expect(w.count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1'")).toBe(0);
    expect(w.meter.over).toBe(0);
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThanOrEqual(LIMIT - HEADROOM);
    expect({ calls: w.meter.calls, statements: w.meter.n }).toEqual(WORST);
    // The follow-up seeds, once, from the stored campaign (Q5: the device's campaign is in its claim slot).
    const st = await w.settle();
    expect(st.status, w.meter.log.join('\n')).toBe(200);
    expect(((await st.json()) as { credits: unknown }).credits).toMatchObject({ balance: 310, revision: 1 });
    expect((await w.settle()).status).toBe(200);
    expect(w.count("SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1' AND kind = 'migrate'")).toBe(1);
  });

  it('GH-1680 C6, C10, flag open: a busy claim, one with no stored campaign (stored for the settle to seed from), and a member with a row cost no more', async () => {
    const busy = await world0({ fails: CAS_TRIES, open: true });
    const r = await busy.claim(1);
    expect([r.status, await r.json()]).toEqual([409, { error: 'busy' }]);
    expect(busy.raced()).toBe(CAS_TRIES);
    // Was 45 before C10 (the per-try row read and migrate check).
    expect(busy.meter.calls, busy.meter.log.join('\n')).toBe(38);
    const own = await world0({ fails: CAS_TRIES - 1, open: true, stored: false });
    const r2 = await own.claim(1);
    expect(r2.status, own.meter.log.join('\n')).toBe(200);
    expect(own.raced()).toBe(CAS_TRIES - 1);
    // C10: the claim seeds nothing; the follow-up settle does.
    expect(own.count("SELECT COUNT(*) AS n FROM credit_journal WHERE kind = 'migrate'")).toBe(0);
    // Was 48 before C10.
    expect(own.meter.calls, own.meter.log.join('\n')).toBe(40);
    const held = await world0({ fails: CAS_TRIES - 1, open: true, row: { balance: 310, upgrades: {}, picks: {}, legacy: {} } });
    const r3 = await held.claim(1);
    expect(r3.status, held.meter.log.join('\n')).toBe(200);
    expect(held.raced()).toBe(CAS_TRIES - 1);
    expect(held.count("SELECT COUNT(*) AS n FROM credit_journal WHERE kind = 'migrate'")).toBe(1);
    expect(held.meter.calls, held.meter.log.join('\n')).toBe(40);
  });

  it('a claim that loses every try answers 409 busy, under the pin too', async () => {
    const w = await world0({ fails: CAS_TRIES });
    const r = await w.claim(1);
    expect([r.status, await r.json()]).toEqual([409, { error: 'busy' }]);
    expect(w.raced()).toBe(CAS_TRIES);
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThanOrEqual(CLOSED.calls);
    // Exact, so a query added only to the busy path shows here too (it was 49 before the trims; 38, then 39 once GH-1680 C6
    // read `flags.credits` at the top of the request, and 38 again since C10 made that read a sub-select of the first one).
    expect(w.meter.calls).toBe(38);
  });

  // GH-2715 (the R5 read of PR 2541): another request for the SAME device lands first, so the claim's batch trips the
  // `device_claim` key (`lostRace`): the revisions are read again (`seen`), the build re-runs, and its re-read answers the
  // racer's stored result through `storedClaimResult`. Its own count, pinned exactly; and a racer's result that does not read
  // back answers the GH-2482 500 `storage` there too, writing nothing.
  const RACER = (result: string) => `INSERT INTO device_claim (member_id, device_id, at, result) VALUES ('m1', 'dddddddd-0001-4ddd-8ddd-dddddddddddd', 1, '${result}')`;
  it('GH-2715: a claim that loses its device key to a racing claim of the same device answers the racer\'s result, pinned', async () => {
    const w = await world0Of({ fails: 1, race: RACER('{"racer":true,"carried":[]}') });
    const r = await w.claim(1);
    expect(r.status, w.meter.log.join('\n')).toBe(200);
    expect(await r.json()).toMatchObject({ racer: true });
    // Not vacuous: the race really fired, and the claim wrote nothing of its own (the racer's row is the only one).
    expect(w.raced()).toBe(1);
    expect(w.count("SELECT COUNT(*) AS n FROM device_claim WHERE member_id = 'm1'")).toBe(1);
    expect(w.count("SELECT COUNT(*) AS n FROM coin_journal WHERE member_id = 'm1'")).toBe(0);
    expect(w.meter.over).toBe(0);
    expect({ calls: w.meter.calls, statements: w.meter.n }).toEqual(LOST_RACE);
  });

  it('GH-2715: the racer\'s stored result that does not read back answers 500 storage on the re-run, writing nothing', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const w = await world0Of({ fails: 1, race: RACER('dana: not json') });
      const r = await w.claim(1);
      expect([r.status, await r.json()]).toEqual([500, { error: 'storage' }]);
      expect(w.raced()).toBe(1);
      expect(w.count("SELECT COUNT(*) AS n FROM coin_journal WHERE member_id = 'm1'")).toBe(0);
      expect(w.count("SELECT COUNT(*) AS n FROM account_op WHERE member_id = 'm1'")).toBe(0);
      const line = errors.mock.calls.find((c) => c[0] === 'device_claim result does not read back');
      expect(line, 'the guard ran').toBeDefined();
      expect(line?.join(' ')).not.toContain('dana');
    } finally {
      errors.mockRestore();
    }
  });

  it('no stored campaign (the device\'s campaign becomes the active one) costs no more', async () => {
    const w = await world0({ fails: CAS_TRIES - 1, stored: false });
    const r = await w.claim(1);
    expect(r.status, w.meter.log.join('\n')).toBe(200);
    expect(w.raced()).toBe(CAS_TRIES - 1);
    expect(((await r.json()) as { campaign: { serverId: string } }).campaign.serverId).toBe('campaign');
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThanOrEqual(CLOSED.calls);
    // Exact: it was 48 before the trims, 40 before C4's `flags.credits` read, 41 until C10 made it a sub-select.
    expect(w.meter.calls).toBe(40);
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

  it("GH-1680 C10: the follow-up settle, as the session's first request of the day, its seed batch lost twice: its own worst case, pinned", async () => {
    // The member as a claim leaves them (a stored campaign, no row): exactly the world's start.
    const w = await world0({ fails: CAS_TRIES - 1, newDay: true, open: true, raceFrom: 3 });
    const r = await w.settle();
    expect(r.status, w.meter.log.join('\n')).toBe(200);
    // Not vacuous: the seed's batch really was lost twice (the wallet guard tripped), the session really was refreshed, and the
    // seed really landed once.
    expect(w.raced()).toBe(CAS_TRIES - 1);
    expect(w.meter.log.some((l) => /UPDATE session SET expires_at/.test(l)), w.meter.log.join('\n')).toBe(true);
    expect(((await r.json()) as { credits: unknown }).credits).toMatchObject({ balance: 310, revision: 1 });
    expect(w.count("SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1' AND nonce = 'migrate'")).toBe(1);
    expect(w.meter.over).toBe(0);
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThan(LIMIT);
    expect({ calls: w.meter.calls, statements: w.meter.n }).toEqual(SETTLE_LANDS);
  });

  it("GH-1680 C10: a settle that loses every try answers 409 busy: the settle's true worst case, pinned", async () => {
    const w = await world0({ fails: CAS_TRIES, newDay: true, open: true, raceFrom: 3 });
    const r = await w.settle();
    expect([r.status, await r.json()]).toEqual([409, { error: 'busy' }]);
    expect(w.raced()).toBe(CAS_TRIES);
    expect(w.count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1'")).toBe(0);
    expect(w.meter.over).toBe(0);
    expect(w.meter.calls, w.meter.log.join('\n')).toBe(SETTLE_WORST);
  });

  // GH-1752 gap 3: the no-stored-campaign claim was pinned only on a session already seen today (40, both flag states); on
  // its first request of the day `readSession` adds the session refresh, the path the 23 Nov review found unpinned (49 of 50
  // while C6 stood alone). Pinned at its reading on dev after C10, flag closed and open, so a query added to it shows here.
  it('GH-1752: no stored campaign, on a session first used today, two lost batches, the third lands: pinned, flag closed and open', async () => {
    for (const open of [false, true]) {
      const w = await world0({ fails: CAS_TRIES - 1, stored: false, newDay: true, open });
      const r = await w.claim(1);
      expect(r.status, w.meter.log.join('\n')).toBe(200);
      // Not vacuous: the batch was lost twice, the device's campaign became the active one, and the session was refreshed.
      expect(w.raced()).toBe(CAS_TRIES - 1);
      expect(((await r.json()) as { campaign: { serverId: string } }).campaign.serverId).toBe('campaign');
      expect(w.meter.log.some((l) => /UPDATE session SET expires_at/.test(l)), w.meter.log.join('\n')).toBe(true);
      expect(w.meter.over).toBe(0);
      expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThanOrEqual(LIMIT - HEADROOM);
      expect({ open, calls: w.meter.calls }, w.meter.log.join('\n')).toEqual({ open, calls: 41 });
    }
  });
});
