/**
 * GH-1680 C6 review: one `POST claim` stays under the Workers Free plan's 50 D1 queries per invocation, in its worst case: the
 * credits flag open (the flag read, the row read and the migrate check, the seed), a stored campaign (so the device's campaign
 * goes to a `claim` slot and the system slots are counted), the slot room counted, a device with every entitlement the Stores
 * sell, coupons, and the batch failing its CAS on the first tries, so `budgetedOp` re-reads and rebuilds up to `CAS_TRIES` (3).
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

  it('a seeding claim that loses its batch twice and lands on the third try: the worst case, pinned', async () => {
    const w = await world0({ fails: CAS_TRIES - 1 });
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
    expect(w.meter.calls, w.meter.log.join('\n')).toBeLessThan(LIMIT);
    expect({ calls: w.meter.calls, statements: w.meter.n }).toEqual(WORST);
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

  it('the other paths cost no more: no stored campaign (the claim seeds from its own), and the flag closed', async () => {
    for (const o of [{ stored: false }, { open: false }]) {
      const w = await world0({ fails: CAS_TRIES - 1, ...o });
      const r = await w.claim(1);
      expect(r.status, JSON.stringify(o)).toBe(200);
      expect(w.raced(), JSON.stringify(o)).toBe(CAS_TRIES - 1);
      expect(w.count("SELECT COUNT(*) AS n FROM credit_journal WHERE kind = 'migrate'"), JSON.stringify(o)).toBe(o.open === false ? 0 : 1);
      expect(w.meter.calls, `${JSON.stringify(o)}\n${w.meter.log.join('\n')}`).toBeLessThanOrEqual(WORST.calls);
    }
  });
});

/**
 * The measured worst case (the seeding claim, two lost batches, the third lands). `calls` is gated against 50; it was 60
 * before this pin (C6 head 50cb1dcbd), and 53 with the flag closed (A2's claim alone), so the route trimmed 12: the revisions
 * read after a lost race is the next try's (`budgetedOp`, 2), the device's stored result and the device count are one read
 * (3), the used coupons and the coupon coins one read (3), the slot counts are read once a try and handed to `conflictSlot`
 * (3), and the state answer reuses the request's one `flags.credits` read (1). The per-statement count (`statements`) is
 * reported, not gated: one batch is 32 statements here, three tries are 96 of it.
 */
const WORST = { calls: 48, statements: 141 };

/**
 * GH-1680 C9 (the steward's correction): `WORST` is measured on a session already seen today. A session's first request of
 * the day refreshes it in one more batch (`readSession`, `session.ts`: the session's expiry and day, and the member's day),
 * so the claim's true worst case is one call more: 49 of the 50. C9 adds no read to the claim path (`claim-budget-open.test.ts`).
 */
const WORST_NEW_DAY = { calls: 49, statements: 143 };
