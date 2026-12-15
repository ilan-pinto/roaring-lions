/**
 * The claim route's query-budget world (GH-1680 C6 review), shared by `claim-budget.test.ts` (the shipped switch, the pin)
 * and `claim-budget-open.test.ts` (GH-1680 C9: the same worst case with the branch switch flipped open by `vi.mock`, which a
 * module imported after the mock sees). Moved here unchanged but for three options: `brigade` (the stored and claimed
 * campaign's brigade), `row` (a `brigade_state` row the member already holds) and `newDay` (the session's first request of
 * the day). GH-1680 C10 adds `settle` (the follow-up `credits/settle`, metered like the claim, its own invocation) and
 * `raceFrom` (the smallest batch a staged race fires on: the claim's is over 5 statements, the settle's seed 4).
 */
import type { DatabaseSync } from 'node:sqlite';
import { emptyAccount, migrateRoar, parseWorld, SAVE_VERSION, storeInputFor, storeItems, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember, testCouponTable, TEST_COUPON_COIN_ID, TEST_COUPON_CREDIT_ID } from './test-kit';
import { metered, newMeter, type Meter } from '../test-d1-meter';
export const DAY = 86_400_000;
export const T0 = 20_000 * DAY + 3_600_000;
/** The Free plan's queries per Worker invocation (a batch counts as one). */
export const LIMIT = 50;
export const [M1 = '', M2 = ''] = worldMissionIds(parseWorld(world));
const CODE = 'BUDGET-CODE';
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-b0b0-4b0b-8b0b-b0b0b0b0b0b0`;
const dev = (n: number): string => `dddddddd-${String(n).padStart(4, '0')}-4ddd-8ddd-dddddddddddd`;
export const ledgerOf = (ids: string[]) => ({
  'campaign.completed_missions': ids,
  'campaign.mission_results': Object.fromEntries(ids.map((id) => [id, { stars: 3, roe: 0, ticks: 0, lost: 0 }])),
});
export const earned = (missionId: string, amount: number) => ({ source: 'earned', amount, missionId, at: 1 });
export const brigade = { ...emptyAccount(), balance: 310, earned_total: 310, grants: [earned(M2, 310)] };

export interface World {
  meter: Meter;
  /** One claim; `spent` is what the invocation has already spent before it (the not-blind check). */
  claim: (n: number, spent?: number) => Promise<Response>;
  /** GH-1680 C10: one `credits/settle`, metered as its own invocation (`spent` as for `claim`). */
  settle: (spent?: number) => Promise<Response>;
  /** The claim batches that failed their CAS (a racing wallet write before each). */
  raced: () => number;
  /** A count read straight off the database, outside the meter. */
  count: (sql: string) => number;
  /** Rows read straight off the database, outside the meter (GH-1680 C10: the closed claim's byte comparison). */
  rows: (sql: string) => unknown[];
}

/** A member with a stored campaign and no credits row, the flag open, and `fails` claim batches lost to a racing wallet write. */
export interface RowSeed {
  balance: number;
  upgrades: Record<string, Record<string, number>>;
  picks: Record<string, Record<string, number>>;
  legacy: Record<string, Record<string, true>>;
}

/** `newDay`: the session was last seen yesterday, so this request is its first of the day and `readSession` adds its
 *  refresh batch (`session.ts`): the claim's true worst case (the steward's correction to the C6 pin). */
/** `race`: the statement a racing wallet write runs ahead of the claim's batch. It is the CALLER's literal (a test file), so this
 *  helper names no wallet write: `coin.test.ts`'s A2-27 reads every non-test source in this directory for one. */
export async function world0(o: { fails: number; race: string; open?: boolean; stored?: boolean; brigade?: object; row?: RowSeed; newDay?: boolean; raceFrom?: number }): Promise<World> {
  const camp = o.brigade ?? brigade;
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
              if (count >= (o.raceFrom ?? 6) && raced < o.fails && acc !== null) {
                raced++;
                acc.prepare(o.race).run();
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
  if (o.newDay === true) await h.db.prepare('UPDATE session SET last_seen_day = last_seen_day - 1').run();
  if (o.stored !== false) {
    await h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', ?1, ?2, 10, 1, 1)").bind(JSON.stringify(ledgerOf([M1])), JSON.stringify(camp)).run();
  }
  if (o.open !== false) await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  if (o.row !== undefined) {
    await h.db
      .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', ?1, ?1, '{}', '{}', '[]', ?2, ?3, ?4, 1, 1)")
      .bind(o.row.balance, JSON.stringify(o.row.upgrades), JSON.stringify(o.row.picks), JSON.stringify(o.row.legacy))
      .run();
    await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', ?1, '{}', 'seed', 'migrate')").bind(o.row.balance).run();
  }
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
        campaign: { ledger: ledgerOf([M1, M2]), brigade: camp, tutorialDone: true },
        // More than the 12 player slots, so the room is counted and the rest are `rejected: cap`.
        slots: Array.from({ length: 16 }, (_, i) => slot(i)),
        wallet: { coins: { free: 1_000_000, paid: 0 }, entitlements: { units, upgrades } },
        coupons: [TEST_COUPON_CREDIT_ID, TEST_COUPON_COIN_ID, 'unknown'],
      },
    });
  };
  const settle = (spent = 0) => {
    meter.n = 0;
    meter.calls = spent;
    meter.over = 0;
    meter.log = [];
    return h.call('POST', '/api/account/credits/settle', { cookie, body: { op_id: op() } });
  };
  const raw = acc;
  return { meter, claim, settle, raced: () => raced, count: (sql) => (raw.prepare(sql).get() as { n: number }).n, rows: (sql) => raw.prepare(sql).all() };
}
