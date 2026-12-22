/**
 * GH-2270: every budgeted /api/account write route stays under the Workers Free plan's 50 D1 queries per invocation, each in
 * its worst case, with an EXACT pin. The claim and `credits/settle` were pinned first (`claim-budget.test.ts`); this file
 * pins every other row of `budget.test.ts`'s BUDGETED table, in the world `write-budget.test-helper.ts` builds (the session's
 * first request of the day, the credits flag open, every identity and all but one player slot) with 0 to `CAS_TRIES` of the
 * route's batches lost to a racing writer, for both shapes of member the credits flag meets:
 *   - MIGRATED: a `brigade_state` row and a stored campaign mirroring it;
 *   - UNMIGRATED: a stored campaign and NO row yet (reachable in production, GH-1680 C6): every credit route seeds the row
 *     lazily inside its own batch (`readOrSeed`), and pays the seed's reads on every attempt. This is the worst case.
 *
 * D1 only: the meter counts D1 queries, which are what the 50 limits. KV reads and writes (none here) are not metered.
 *
 * The GATE is the platform's own count, a batch as one query (`calls`), against 50; the per-statement count (`statements`) is
 * the worst case's, pinned exactly but not gated. Each `calls` row is the route's count with 0, 1, 2 and 3 batches lost, read
 * off this test's own run (15 Dec 2026), never computed: a new query on a route's path moves its row here, long before 50.
 *
 * What the rows say about each route, measured:
 *   - profile, identity, mission/start and slots write rows `budgetedOp` does not watch, so a racing write never fails their
 *     batch: the race is staged and the batch lands first time (`opBatches` 1). Their row is flat. So is new-campaign on a
 *     migrated member; on an unmigrated one its seed's insert loses to the race like any other guarded write.
 *   - PUT campaign guards the campaign revision the client sent as `base`: a lost batch is a real conflict, answered 409 on the
 *     rebuild, never retried, so its worst case is one loss.
 *   - victory, spend, coupon, reset-free and credits/spend guard the wallet or the brigade row: each lost batch costs a re-read
 *     and a rebuild, and the third loss answers 409 `busy` after one more revisions read. That busy path is the worst case:
 *     `POST victory` on an unmigrated member, 43 of 50, 7 spare.
 *   - coupon reads what the member already claimed in ONE query, whatever the entries under the code (GH-2289): before, one
 *     an entry on every attempt, so 8 entries under one code passed 50. Its busy path is 41 unmigrated, for 1 entry or 8.
 */
import { sha256Hex } from '@lions/economy';
import { describe, expect, it } from 'vitest';
import { CAS_TRIES } from './config';
import { checkRow, CODE, FLAT, LIMIT, RACED, unpinned, WRITE_ROWS, writeWorld, type CouponEntry, type Pin } from './write-budget.test-helper';

/** Another writer, landing between a route's read and its batch: every revision `budgetedOp` watches moves. */
const RACE = [
  "UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'",
  "UPDATE campaign_state SET revision = revision + 1 WHERE member_id = 'm1'",
  "UPDATE brigade_state SET revision = revision + 1 WHERE member_id = 'm1'",
];

const PINS: Readonly<Record<string, Pin>> = {
  'PATCH profile': FLAT(10, 12),
  'DELETE identity/:id': FLAT(11, 13),
  'POST mission/start': FLAT(10, 11),
  'POST victory': RACED([16, 27, 38, 40], 63),
  'POST spend': RACED([14, 22, 30, 32], 45),
  'POST coupon': RACED([16, 26, 36, 38], 54),
  'PUT campaign': { status: [200, 409, 409, 409], calls: [12, 18, 18, 18], statements: 23 },
  'PUT slots/:id': FLAT(11, 14),
  'DELETE slots/:id': FLAT(10, 12),
  'POST reset-free': RACED([14, 22, 30, 32], 48),
  'POST credits/spend': RACED([13, 20, 27, 29], 42),
  'POST credits/new-campaign': FLAT(12, 13),
};
/** The same routes on an UNMIGRATED member: each credit route seeds its row lazily, on every attempt. */
const UNMIGRATED_PINS: Readonly<Record<string, Pin>> = {
  'PATCH profile': FLAT(10, 12),
  'DELETE identity/:id': FLAT(11, 13),
  'POST mission/start': FLAT(10, 11),
  'POST victory': RACED([17, 29, 41, 43], 72),
  'POST spend': RACED([14, 22, 30, 32], 45),
  'POST coupon': RACED([17, 28, 39, 41], 63),
  'PUT campaign': { status: [200, 409, 409, 409], calls: [13, 19, 19, 19], statements: 25 },
  'PUT slots/:id': FLAT(11, 14),
  'DELETE slots/:id': FLAT(10, 12),
  'POST reset-free': RACED([15, 24, 33, 35], 57),
  'POST credits/spend': RACED([14, 22, 30, 32], 51),
  'POST credits/new-campaign': RACED([13, 20, 27, 29], 39),
};
/** The most expensive pinned route, and the room it leaves under 50: `POST victory`'s busy path on an unmigrated member, 43. */
const WORST = 43;
const HEADROOM = LIMIT - WORST;
describe('every budgeted write route stays under 50 D1 queries per invocation, pinned exactly (GH-2270)', () => {
  it('CAS_TRIES is the 3 these pins were measured for, and the worst pin leaves the stated headroom', () => {
    expect(CAS_TRIES).toBe(3);
    expect(Math.max(...[...Object.values(PINS), ...Object.values(UNMIGRATED_PINS)].flatMap((p) => p.calls))).toBe(WORST);
    expect(HEADROOM).toBe(7);
  });

  it('the meter is not blind: with 45 queries already spent, the costliest route throws past 50 and the throw is recorded', async () => {
    const row = WRITE_ROWS.find((r) => r.key === 'POST victory');
    if (row === undefined) throw new Error('POST victory is a row');
    const r = await (await writeWorld({ race: RACE, unmigrated: true })).run(row, 0, LIMIT - 5);
    expect(r.over).toBeGreaterThan(0);
  });

  it('the rows are exactly the pinned routes, in both worlds', () => {
    expect(WRITE_ROWS.map((r) => r.key).sort()).toEqual(Object.keys(PINS).sort());
    expect(WRITE_ROWS.map((r) => r.key).sort()).toEqual(Object.keys(UNMIGRATED_PINS).sort());
  });

  for (const row of WRITE_ROWS) {
    it(`${row.key}: 0 to ${CAS_TRIES} batches lost, pinned`, async () => {
      const pin = PINS[row.key];
      if (pin === undefined) throw new Error(`${row.key} has no pin`);
      await checkRow(row, pin, () => writeWorld({ race: RACE }), WORST);
    });
    it(`${row.key}, unmigrated (the lazy seed): 0 to ${CAS_TRIES} batches lost, pinned`, async () => {
      const pin = UNMIGRATED_PINS[row.key];
      if (pin === undefined) throw new Error(`${row.key} has no unmigrated pin`);
      await checkRow(row, pin, () => writeWorld({ race: RACE, unmigrated: true }), WORST);
    });
  }

  // GH-2289 (the Opus review of PR 2286, S2): the route read what the member had already claimed of each entry of the code, one D1
  // query an entry on every attempt, so its cost grew with the entries sharing one code: 8 passed 50. It is one query now, whatever
  // the table holds. Literal fixtures, alternating kinds: 3 is one past the most the shipped file can hold under one hash (validate:data
  // allows one grant of each kind there), 8 is the review's case over 50, and 1 is the plain coupon. Each costs the pin's CALLS; its
  // statements do grow (a `coupon_use` insert an entry, inside the one batch), and a batch is one D1 query.
  const sharing = (k: number): CouponEntry[] =>
    Array.from({ length: k }, (_, i) => ({ id: `share_${i}`, sha256: sha256Hex(CODE), ...(i % 2 === 0 ? { credits: 10 } : { coins: 100 }) }));
  const coupon = WRITE_ROWS.find((r) => r.key === 'POST coupon');
  for (const k of [1, 3, 8]) {
    it(`POST coupon, ${k} entries under one code: the pinned calls, migrated and unmigrated (GH-2289)`, async () => {
      if (coupon === undefined) throw new Error('POST coupon is a row');
      for (const [pin, unmigrated] of [[PINS['POST coupon'], false], [UNMIGRATED_PINS['POST coupon'], true]] as const) {
        const got: { status: number[]; calls: number[] } = { status: [], calls: [] };
        for (let fails = 0; fails <= CAS_TRIES; fails++) {
          const r = await (await writeWorld({ race: RACE, unmigrated, coupons: sharing(k) })).run(coupon, fails);
          expect(r.over, r.log.join('\n')).toBe(0);
          got.status.push(r.status);
          got.calls.push(r.calls);
        }
        expect(got).toEqual({ status: pin?.status, calls: pin?.calls });
      }
    });
  }
  it('the shared-code fixtures are redeemed: 8 entries under one code, all 8 ids in one request', async () => {
    if (coupon === undefined) throw new Error('POST coupon is a row');
    let body = { result: '', ids: [] as string[] };
    const seen = { ...coupon, call: async (w: Parameters<typeof coupon.call>[0]) => {
      const res = await coupon.call(w);
      body = (await res.clone().json()) as typeof body;
      return res;
    } };
    await (await writeWorld({ race: RACE, coupons: sharing(8) })).run(seen, 0);
    expect(body.result).toBe('ok');
    expect([...body.ids].sort()).toEqual(['share_0', 'share_1', 'share_2', 'share_3', 'share_4', 'share_5', 'share_6', 'share_7']);
  });

  it('every non-GET route is pinned or named exempt, and no list names a route that does not exist', () => {
    // GH-2682: the two branch routes are in the table since the switch shipped open. They act only on a member holding a
    // branched tier, so they are pinned on that world, in write-budget-open.test.ts (whose own coverage check holds them);
    // named here so a removed route still shows as a ghost.
    const onTheBranchedWorld = { 'POST branch/switch': null, 'POST branch/return': null };
    expect(unpinned({ ...PINS, ...onTheBranchedWorld }, 'write')).toEqual({ unlisted: [], ghosts: [] });
  });
});
