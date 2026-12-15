/**
 * GH-2270: every budgeted /api/account write route stays under the Workers Free plan's 50 D1 queries per invocation, each in
 * its worst case, with an EXACT pin. The claim and `credits/settle` were pinned first (`claim-budget.test.ts`); this file
 * pins every other row of `budget.test.ts`'s BUDGETED table, in the world `write-budget.test-helper.ts` builds (the session's
 * first request of the day, the credits flag open, a migrated member with a stored campaign, every identity and all but one
 * player slot) with 0 to `CAS_TRIES` of the route's batches lost to a racing writer.
 *
 * The GATE is the platform's own count, a batch as one query (`calls`), against 50; the per-statement count (`statements`) is
 * the worst case's, pinned exactly but not gated. Each `calls` row is the route's count with 0, 1, 2 and 3 batches lost, read
 * off this test's own run (15 Dec 2026), never computed: a new query on a route's path moves its row here, long before 50.
 *
 * What the rows say about each route, measured:
 *   - profile, identity, mission/start, slots and new-campaign write rows `budgetedOp` does not watch, so a racing write never
 *     fails their batch: the race is staged and the batch lands first time (`opBatches` 1). Their row is flat.
 *   - PUT campaign guards the campaign revision the client sent as `base`: a lost batch is a real conflict, answered 409 on the
 *     rebuild, never retried, so its worst case is one loss.
 *   - victory, spend, coupon, reset-free and credits/spend guard the wallet or the brigade row: each lost batch costs a re-read
 *     and a rebuild, and the third loss answers 409 `busy` after one more revisions read. That busy path is the worst case.
 */
import { describe, expect, it } from 'vitest';
import { CAS_TRIES } from './config';
import { checkRow, FLAT, LIMIT, RACED, unpinned, WRITE_ROWS, writeWorld, type Pin } from './write-budget.test-helper';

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
  'POST coupon': RACED([17, 28, 39, 41], 57),
  'PUT campaign': { status: [200, 409, 409, 409], calls: [12, 18, 18, 18], statements: 23 },
  'PUT slots/:id': FLAT(11, 14),
  'DELETE slots/:id': FLAT(10, 12),
  'POST reset-free': RACED([14, 22, 30, 32], 48),
  'POST credits/spend': RACED([13, 20, 27, 29], 42),
  'POST credits/new-campaign': FLAT(12, 13),
};
/** The most expensive pinned route, and the room it leaves under 50: `POST coupon`'s busy path, 41 of 50. */
const WORST = 41;
const HEADROOM = LIMIT - WORST;
describe('every budgeted write route stays under 50 D1 queries per invocation, pinned exactly (GH-2270)', () => {
  it('CAS_TRIES is the 3 these pins were measured for, and the worst pin leaves the stated headroom', () => {
    expect(CAS_TRIES).toBe(3);
    expect(Math.max(...Object.values(PINS).flatMap((p) => p.calls))).toBe(WORST);
    expect(HEADROOM).toBe(9);
  });

  it('the meter is not blind: with 45 queries already spent, the costliest route throws past 50 and the throw is recorded', async () => {
    const row = WRITE_ROWS.find((r) => r.key === 'POST coupon');
    if (row === undefined) throw new Error('POST coupon is a row');
    const r = await (await writeWorld({ race: RACE })).run(row, 0, LIMIT - 5);
    expect(r.over).toBeGreaterThan(0);
  });

  it('the rows are exactly the pinned routes', () => {
    expect(WRITE_ROWS.map((r) => r.key).sort()).toEqual(Object.keys(PINS).sort());
  });

  for (const row of WRITE_ROWS) {
    it(`${row.key}: 0 to ${CAS_TRIES} batches lost, pinned`, async () => {
      const pin = PINS[row.key];
      if (pin === undefined) throw new Error(`${row.key} has no pin`);
      await checkRow(row, pin, () => writeWorld({ race: RACE }), WORST);
    });
  }

  it('every non-GET route is pinned or named exempt, and no list names a route that does not exist', () => {
    expect(unpinned(PINS)).toEqual({ unlisted: [], ghosts: [] });
  });
});
