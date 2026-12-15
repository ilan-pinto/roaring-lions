/**
 * GH-1384, GH-2248: the D1 query budget of the member's Switch and Return (`POST branch/switch`, `POST branch/return`), live now the
 * branch switch is open. Metered as `claim-budget.test.ts` is: `calls` (a batch is one query, the platform's count) against the Free
 * plan's 50, and `n` (a query per statement, the repository's conservative count) beside it.
 *
 * The worst case: a member with a coin wallet AND a campaign account both holding the Lavi's firepower tier 3 as a legacy tier,
 * `flags.credits` open with a `brigade_state` row already held (so the move is written through `creditWrite`), the session's first
 * request of the day (the sliding refresh batch, `session.ts`), and the move's own batch losing its wallet revision race
 * `CAS_TRIES - 1` times so `budgetedOp` re-reads and re-decides each time (the claim's worst-case shape).
 * Measured: with the credits row held both routes spend 30 platform calls; the WORST case, credits open and no row yet (the lazy seed on
 * every try), spends 33 platform calls against the limit of 50. `n` (a query per statement, stricter than the platform's count, and not
 * what this Worker is gated on) reads 40 and 46 with a row. In the seeding worst case the strict statement count reads 49 for
 * Switch and 55 for Return: pinned, not gated, as `claim-budget` pins its own 126.
 * The pins are LITERALS read off the meter, under `toEqual`: a route that got cheaper would hide a path the pin no longer covers.
 */
import { describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { CAS_TRIES } from './config';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember, setWalletEntitlements } from './test-kit';
import { metered, newMeter } from '../test-d1-meter';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const LIMIT = 50;
/** The racing wallet write a lost batch is staged with. */
const RACE = "UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'";
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-b1b1-4b1b-8b1b-b1b1b1b1b1b1`;
/** What the meter read when this test was written (the switch open, three batch tries, the session refresh due). */
const PINS = {
  switch: { calls: 30, n: 40 },
  return: { calls: 30, n: 46 },
} as const;

async function world(which: 'switch' | 'return', o: { fails: number; newDay: boolean; credits?: boolean; noRow?: boolean }) {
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
            // The move's batch (wallet, journal, campaign, row) is the large one; the session refresh is a small batch.
            beforeBatch: (count) => {
              if (count >= 4 && raced < o.fails && acc !== null) {
                raced++;
                acc.prepare(RACE).run();
              }
            },
          }),
        },
        now,
        { fetch: async () => new Response('no', { status: 500 }) },
      ),
  });
  acc = (h.db as unknown as { raw: DatabaseSync }).raw;
  const { cookie } = await seedWalletMember(h.db, 'm1', T0, { free: 200 });
  if (o.newDay) await h.db.prepare('UPDATE session SET last_seen_day = last_seen_day - 1').run();
  await setWalletEntitlements(h.db, 'm1', { units: { mbt_lavi: { free: true } }, upgrades: { mbt_lavi: { firepower: { tier: 3, paidTiers: 0 } } } });
  // A receipt the Return prices its coins from (the server's journal holds the purchase), so the receipts read has a row.
  const receipt = { kind: 'tier', id: '1-1', at: 1, coins: { free: 80, paid: 0 }, unitId: 'mbt_lavi', track: 'firepower', tier: 3, credits: 950 };
  await h.db.prepare("INSERT INTO coin_journal (member_id, at, kind, free_delta, detail, op_id) VALUES ('m1', 1, 'tier', 0, ?1, 'old-buy')").bind(JSON.stringify({ receipt })).run();
  const camp = { balance: 0, earned_total: 2000, grants: [{ source: 'earned', amount: 2000, missionId: 'beit_sahwan_1_outskirts', at: 1 }], upgrades: { mbt_lavi: { firepower: 3 } } };
  await h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 1, 1)").bind(JSON.stringify(camp)).run();
  if (o.credits !== false) {
    await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
    // With `noRow` no credits row is seeded: the route seeds it lazily on every try (the worst case).
    if (o.noRow !== true) {
    // The credits row, settled: tier 3 as pick 1 with its legacy marker, the journal balancing it.
    await h.db
      .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 0, 2000, '{}', '{}', '[\"mbt_lavi\"]', '{\"mbt_lavi\":{\"firepower\":3}}', '{\"mbt_lavi\":{\"firepower\":1}}', '{\"mbt_lavi\":{\"firepower\":true}}', 1, 1)")
      .run();
    await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 0, '{}', 'seed', 'migrate')").run();
    }
  }
  const res = await h.call('POST', `/api/account/branch/${which}`, { cookie, body: { op_id: op(), unitId: 'mbt_lavi', track: 'firepower' } });
  return { res, meter, raced: () => raced, h };
}

describe.each(['switch', 'return'] as const)('POST branch/%s, the worst case with the branch switch open (GH-2248)', (which) => {
  it('the worst case, pinned by literal, and under the Free plan\'s 50', async () => {
    const w = await world(which, { fails: CAS_TRIES - 1, newDay: true });
    expect(w.res.status, w.meter.log.join('\n')).toBe(200);
    expect(w.raced(), 'the race fired on the move\'s batch each time').toBe(CAS_TRIES - 1);
    expect(w.meter.over).toBe(0);
    expect({ calls: w.meter.calls, n: w.meter.n }, w.meter.log.join('\n')).toEqual(PINS[which]);
    expect(w.meter.calls).toBeLessThan(LIMIT);
    expect(w.meter.n).toBeLessThan(LIMIT);
  });

  it('is not blind: the meter throws past its limit, and `over` records it', async () => {
    const w = await world(which, { fails: 0, newDay: false });
    const tight = newMeter();
    const db = metered(w.h.db as never, tight, { limit: 1, by: 'calls' });
    await db.prepare('SELECT 1').first();
    await expect(db.prepare('SELECT 1').first()).rejects.toThrow(/past the 1 allowed/);
    expect(tight.over).toBe(1);
  });
});

/** THE worst case: `flags.credits` open and no `brigade_state` row yet, so the move seeds the row lazily (`readOrSeed`) on each of its three tries. */
const SEEDING = { switch: { calls: 33, n: 49 }, return: { calls: 33, n: 55 } } as const;
describe.each(['switch', 'return'] as const)('POST branch/%s, credits open but the member has no row yet: the lazy seed rides the same batch (GH-1680 C9)', (which) => {
  it('is the worst case: pinned by literal, and under the platform limit of 50 calls', async () => {
    const w = await world(which, { fails: CAS_TRIES - 1, newDay: true, noRow: true });
    expect(w.res.status, w.meter.log.join('\n')).toBe(200);
    expect(w.meter.over).toBe(0);
    expect({ calls: w.meter.calls, n: w.meter.n }, w.meter.log.join('\n')).toEqual(SEEDING[which]);
    expect(w.meter.calls).toBeLessThan(LIMIT);
  });
});
