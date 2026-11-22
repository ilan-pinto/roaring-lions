/**
 * GH-1680 C6 review: one `POST claim` stays under the Workers Free plan's 50 D1 queries per invocation, in its worst case: the
 * credits flag open, a stored campaign (so the device's campaign goes to a `claim` slot and the system slots are counted), the
 * slot room counted, a device with every entitlement the Stores sell, coupons, and the batch failing its CAS on the first
 * tries, so `budgetedOp` re-reads and rebuilds up to `CAS_TRIES` (3).
 *
 * GH-1680 C10 (the claim split): the claim reads the credits in no query of its own (they are sub-selects of its first read)
 * and seeds nothing; the seed runs in the follow-up `credits/settle`, its own invocation, pinned here too (`SETTLE_WORST`).
 *
 * Metered with the cron's meter (`test-d1-meter.ts`, GH-1432). The GATE is the platform's own count, a batch as ONE query
 * (`calls`, Cloudflare's "Queries per Worker invocation"): the claim's one batch carries a statement per carried entitlement,
 * journal row and stored slot, so the cron's stricter per-statement policy is not one a claim can meet, and it is reported
 * (`n`), not gated. The 51st call throws, so a run past the limit cannot pass quietly. The pins are exact, so any new query
 * on the claim path shows here and is weighed against the 50.
 */
import { describe, expect, it } from 'vitest';
import { CAS_TRIES } from './config';
import { LIMIT, world0 as world0Of } from './claim-budget.test-helper';
/** The racing wallet write a lost batch is staged with (the helper takes it from here: see its `race`). */
const RACE = "UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'";
const world0 = (o: Omit<Parameters<typeof world0Of>[0], 'race'>) => world0Of({ ...o, race: RACE });

describe('one claim stays under 50 D1 queries per invocation, the worst case over CAS_TRIES (GH-1680 C6 review)', () => {
  it('CAS_TRIES is the 3 this budget was measured for', () => {
    expect(CAS_TRIES).toBe(3);
  });

  it('the meter is not blind: with the limit lowered under the claim\'s cost, the call throws and the throw is recorded', async () => {
    const w = await world0({ fails: 0 });
    // As if 45 queries were already spent in this invocation: the claim's own cost takes it past 50.
    const out = await w.claim(1, LIMIT - 5).then((r) => r.status, (e: unknown) => String(e));
    expect(w.meter.over, String(out)).toBeGreaterThan(0);
  });

  it('a claim by an unmigrated member that loses its batch twice and lands on the third try: the worst case, pinned', async () => {
    const w = await world0({ fails: CAS_TRIES - 1 });
    const r = await w.claim(1);
    expect(r.status, w.meter.log.join('\n')).toBe(200);
    // Not vacuous: the batch really was lost twice, and the slot cap really cut.
    expect(w.raced()).toBe(CAS_TRIES - 1);
    const body = (await r.json()) as { campaign: { serverId: string }; slots: { status: string; reason?: string }[]; carried: unknown[]; state: { credits?: unknown } };
    expect(body.campaign.serverId).not.toBe('campaign');
    expect(body.slots.filter((s) => s.reason === 'cap').length).toBe(4);
    expect(body.carried.length).toBeGreaterThan(0);
    // C10: the claim seeds nothing, and its answer carries the marker: the flag open, no row yet (`credits: null`).
    expect(body.state.credits).toBeNull();
    expect(w.count("SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1'")).toBe(0);
    expect(w.count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1'")).toBe(0);
    expect(w.meter.over).toBe(0);
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThan(LIMIT);
    expect({ calls: w.meter.calls, statements: w.meter.n }).toEqual(WORST);
    // The follow-up seeds, once, from the stored campaign (Q5: the device's campaign is in its claim slot).
    const st = await w.settle();
    expect(st.status, w.meter.log.join('\n')).toBe(200);
    expect(((await st.json()) as { credits: unknown }).credits).toMatchObject({ balance: 310, revision: 1 });
    expect((await w.settle()).status).toBe(200);
    expect(w.count("SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1' AND kind = 'migrate'")).toBe(1);
  });

  it("the TRUE worst case: the same claim as the session's first request of the day, whose refresh adds one batch (GH-1680 C9)", async () => {
    const w = await world0({ fails: CAS_TRIES - 1, newDay: true });
    const r = await w.claim(1);
    expect(r.status, w.meter.log.join('\n')).toBe(200);
    expect(w.raced()).toBe(CAS_TRIES - 1);
    // Not vacuous: the session really was refreshed by this request (its day moved), and the refresh is in the count.
    expect(w.count('SELECT COUNT(*) AS n FROM session WHERE last_seen_day = (SELECT MAX(last_seen_day) FROM member)')).toBe(1);
    expect(w.meter.log.some((l) => /UPDATE session SET expires_at/.test(l)), w.meter.log.join('\n')).toBe(true);
    expect(w.meter.over).toBe(0);
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThan(LIMIT);
    expect({ calls: w.meter.calls, statements: w.meter.n }).toEqual(WORST_NEW_DAY);
  });

  it('a claim that loses every try answers 409 busy, under the limit too', async () => {
    const w = await world0({ fails: CAS_TRIES });
    const r = await w.claim(1);
    expect([r.status, await r.json()]).toEqual([409, { error: 'busy' }]);
    expect(w.raced()).toBe(CAS_TRIES);
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThan(LIMIT);
    expect(w.meter.calls).toBeLessThanOrEqual(WORST.calls);
  });

  it('the reads the budget merged still decide: a repeat device gets its stored result, a second device\'s journal row is a claim', async () => {
    const w = await world0({ fails: 0 });
    const first = await w.claim(1);
    expect(first.status).toBe(200);
    const again = await w.claim(1);
    expect(again.status).toBe(200);
    expect(w.count("SELECT COUNT(*) AS n FROM device_claim WHERE member_id = 'm1'")).toBe(1);
    expect((await w.claim(2)).status).toBe(200);
    expect(w.count("SELECT COUNT(*) AS n FROM coin_journal WHERE member_id = 'm1' AND kind = 'backfill'")).toBe(1);
    expect(w.count("SELECT COUNT(*) AS n FROM coin_journal WHERE member_id = 'm1' AND kind = 'claim'")).toBe(1);
  });

  it("the other paths cost no more: no stored campaign (the claim's own is stored, for the settle to seed from), a member with a row, and the flag closed", async () => {
    const row = { balance: 310, upgrades: {}, picks: {}, legacy: {} };
    for (const o of [{ stored: false }, { row }, { open: false }]) {
      const w = await world0({ fails: CAS_TRIES - 1, ...o });
      const r = await w.claim(1);
      expect(r.status, JSON.stringify(o)).toBe(200);
      expect(w.raced(), JSON.stringify(o)).toBe(CAS_TRIES - 1);
      expect(w.count("SELECT COUNT(*) AS n FROM credit_journal WHERE kind = 'migrate'"), JSON.stringify(o)).toBe('row' in o ? 1 : 0);
      expect(w.meter.calls, `${JSON.stringify(o)}\n${w.meter.log.join('\n')}`).toBeLessThanOrEqual(WORST.calls);
    }
  });

  it("the follow-up settle, as the session's first request of the day, its seed batch lost twice: its own worst case, pinned", async () => {
    // The member as a claim leaves them (a stored campaign, no row): exactly the world's start.
    const w = await world0({ fails: CAS_TRIES - 1, newDay: true, raceFrom: 3 });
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

  it("a settle that loses every try answers 409 busy: the settle's true worst case, pinned", async () => {
    const w = await world0({ fails: CAS_TRIES, newDay: true, raceFrom: 3 });
    const r = await w.settle();
    expect([r.status, await r.json()]).toEqual([409, { error: 'busy' }]);
    expect(w.raced()).toBe(CAS_TRIES);
    expect(w.count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1'")).toBe(0);
    expect(w.meter.over).toBe(0);
    expect(w.meter.calls, w.meter.log.join('\n')).toBe(SETTLE_WORST);
  });
});

/**
 * The measured worst case (the claim, two lost batches, the third lands). `calls` is gated against 50; it was 60 before the C6
 * review's pin (C6 head 50cb1dcbd), and 53 with the flag closed (A2's claim alone), so the route trimmed 12: the revisions
 * read after a lost race is the next try's (`budgetedOp`, 2), the device's stored result and the device count are one read
 * (3), the used coupons and the coupon coins one read (3), the slot counts are read once a try and handed to `conflictSlot`
 * (3), and the state answer reuses the request's one `flags.credits` read (1). That pin was 48.
 *
 * GH-1680 C10 took 8 more: the `flags.credits` read (1) and, each try, the row read and the migrate check (6) are sub-selects of
 * the claim's first read (`CREDITS_FACTS_SQL`), and the state answer reuses the row that read (1); the seed's statements left
 * the batch for `credits/settle`. 40 of 50, the flag open or closed. The per-statement count (`statements`) is reported, not
 * gated.
 */
const WORST = { calls: 40, statements: 127 };

/**
 * GH-1680 C9 (the steward's correction): `WORST` is measured on a session already seen today. A session's first request of
 * the day refreshes it in one more batch (`readSession`, `session.ts`: the session's expiry and day, and the member's day),
 * so the claim's true worst case is one call more. It was 49 of the 50 on C9; C10 makes it 41, the dev-alone claim's count
 * (PR 1728), with 9 to spare.
 */
const WORST_NEW_DAY = { calls: 41, statements: 129 };

/**
 * GH-1680 C10: the follow-up `credits/settle`, on the session's first request of the day, an unmigrated member with a stored
 * campaign, the seed's batch lost to a racing coin write (its wallet guard). Each try reads the op, the wallet, the campaign,
 * the row and the migrate mark, then sends the seed as one batch. `SETTLE_LANDS`: lost twice, the third lands. `SETTLE_WORST`:
 * lost all three (409 `busy`, the revisions read once more), which is the settle's true worst case: 32 of 50, 18 spare.
 */
const SETTLE_LANDS = { calls: 30, statements: 43 };
const SETTLE_WORST = 32;
