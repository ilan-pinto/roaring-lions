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
import type { DatabaseSync } from 'node:sqlite';
import { emptyAccount, migrateRoar, parseWorld, SAVE_VERSION, storeInputFor, storeItems, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it } from 'vitest';
import { CAS_TRIES } from './config';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember, testCouponTable, TEST_COUPON_COIN_ID, TEST_COUPON_CREDIT_ID } from './test-kit';
import { metered, newMeter, type Meter } from '../test-d1-meter';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
/** The Free plan's queries per Worker invocation (a batch counts as one). */
const LIMIT = 50;
const [M1 = '', M2 = ''] = worldMissionIds(parseWorld(world));
const CODE = 'BUDGET-CODE';
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-b0b0-4b0b-8b0b-b0b0b0b0b0b0`;
const dev = (n: number): string => `dddddddd-${String(n).padStart(4, '0')}-4ddd-8ddd-dddddddddddd`;
const ledgerOf = (ids: string[]) => ({
  'campaign.completed_missions': ids,
  'campaign.mission_results': Object.fromEntries(ids.map((id) => [id, { stars: 3, roe: 0, ticks: 0, lost: 0 }])),
});
const earned = (missionId: string, amount: number) => ({ source: 'earned', amount, missionId, at: 1 });
const brigade = { ...emptyAccount(), balance: 310, earned_total: 310, grants: [earned(M2, 310)] };

interface World {
  meter: Meter;
  /** One claim; `spent` is what the invocation has already spent before it (the not-blind check). */
  claim: (n: number, spent?: number) => Promise<Response>;
  /** The claim batches that failed their CAS (a racing wallet write before each). */
  raced: () => number;
  /** A count read straight off the database, outside the meter. */
  count: (sql: string) => number;
}

/** A member with a stored campaign and no credits row, the flag open, and `fails` claim batches lost to a racing wallet write. */
async function world0(o: { fails: number; open?: boolean; stored?: boolean }): Promise<World> {
  const meter = newMeter();
  let raced = 0;
  let acc: DatabaseSync | null = null;
  const h = accountHarness({
    now: T0,
    handler: (req, env, now) =>
      handleAccount(
        req,
        {
          ...env,
          ACCOUNTS: metered(env.ACCOUNTS, meter, {
            limit: LIMIT,
            by: 'calls',
            // The claim's batch (a wallet write, journal rows, the slots, device_claim, the guards): a racing wallet write
            // lands first, so the wallet's revision guard fails the batch and `budgetedOp` tries again.
            beforeBatch: (count) => {
              if (count > 5 && raced < o.fails && acc !== null) {
                raced++;
                acc.prepare("UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'").run();
              }
            },
          }),
        },
        now,
        { fetch: async () => new Response('no', { status: 500 }), coupons: testCouponTable(CODE) },
      ),
  });
  acc = (h.db as unknown as { raw: DatabaseSync }).raw;
  const { cookie } = await seedWalletMember(h.db, 'm1', T0);
  if (o.stored !== false) {
    await h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', ?1, ?2, 10, 1, 1)").bind(JSON.stringify(ledgerOf([M1])), JSON.stringify(brigade)).run();
  }
  if (o.open !== false) await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  // Every entitlement the Stores sell, carried as asks; the claim prices each one.
  const items = storeItems(storeInputFor({ ledger: {}, brigade: emptyAccount(), roar: migrateRoar({}) }));
  const upgrades: Record<string, Record<string, { tier: number; paidTiers: number }>> = {};
  for (const t of items.tiers) (upgrades[t.unitId] ??= {})[t.track] = { tier: t.length, paidTiers: 0 };
  const units = Object.fromEntries(items.units.map((u) => [u.id, { free: true }]));
  const slot = (i: number) => ({ id: `s${i}`, slot: { version: SAVE_VERSION, id: `s${i}`, name: `slot ${i}`, savedAt: i, build: 'b1', ledger: ledgerOf([M1]), account: emptyAccount(), tutorialDone: false } });
  const claim = (n: number, spent = 0) => {
    meter.n = 0;
    meter.calls = spent;
    meter.over = 0;
    meter.log = [];
    return h.call('POST', '/api/account/claim', {
      cookie,
      body: {
        op_id: op(),
        device_id: dev(n),
        campaign: { ledger: ledgerOf([M1, M2]), brigade, tutorialDone: true },
        // More than the 12 player slots, so the room is counted and the rest are `rejected: cap`.
        slots: Array.from({ length: 16 }, (_, i) => slot(i)),
        wallet: { coins: { free: 1_000_000, paid: 0 }, entitlements: { units, upgrades } },
        coupons: [TEST_COUPON_CREDIT_ID, TEST_COUPON_COIN_ID, 'unknown'],
      },
    });
  };
  const raw = acc;
  return { meter, claim, raced: () => raced, count: (sql) => (raw.prepare(sql).get() as { n: number }).n };
}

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
