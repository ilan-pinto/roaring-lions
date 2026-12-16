/**
 * GH-2270, the branch switch open: `write-budget.test.ts`'s routes re-run with `BRANCHES_OPEN` flipped by `vi.mock` (a module
 * imported after the mock sees it), on the branched world (every store holding the Lavi's firepower at the legacy tier 3,
 * unsettled, so a route that settles on its way does), plus the two routes that exist only then, `branch/switch` and
 * `branch/return`. Pinned exactly, read off this test's run (15 Dec 2026).
 *
 * Measured: on a migrated member, the open switch adds statements to the batches of the routes that write credits or coins
 * (the settle rides in the batch they already run) and NO call to any route: every `calls` row is the closed file's. On an
 * UNMIGRATED member (a stored campaign, no `brigade_state` row yet: the lazy seed, GH-1680 C6) the seed of a branched tier reads
 * the wallet where its route had not, one call more on `PUT campaign`, `credits/new-campaign` and the branch routes. The worst
 * is the closed file's, `POST victory`'s busy path unmigrated, 43 of 50.
 *
 * D1 only: the meter counts D1 queries, which are what the 50 limits. KV is not metered.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { BRANCHES_OPEN } = await import('@lions/data/branches-open');
const { CAS_TRIES } = await import('./config');
const { BRANCH_ROWS, checkRow, FLAT, LIMIT, RACED, unpinned, WRITE_ROWS, writeWorld } = await import('./write-budget.test-helper');
type Pin = import('./write-budget.test-helper').Pin;

/** Another writer, landing between a route's read and its batch: every revision `budgetedOp` watches moves (the closed file's). */
const RACE = [
  "UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'",
  "UPDATE campaign_state SET revision = revision + 1 WHERE member_id = 'm1'",
  "UPDATE brigade_state SET revision = revision + 1 WHERE member_id = 'm1'",
];

const PINS: Readonly<Record<string, Pin>> = {
  'PATCH profile': FLAT(10, 12),
  'DELETE identity/:id': FLAT(11, 13),
  'POST mission/start': FLAT(10, 11),
  'POST victory': RACED([16, 27, 38, 40], 66),
  'POST spend': RACED([14, 22, 30, 32], 48),
  'POST coupon': RACED([16, 26, 36, 38], 57),
  'PUT campaign': { status: [200, 409, 409, 409], calls: [12, 18, 18, 18], statements: 24 },
  'PUT slots/:id': FLAT(11, 14),
  'DELETE slots/:id': FLAT(10, 12),
  'POST reset-free': RACED([14, 22, 30, 32], 51),
  'POST credits/spend': RACED([13, 20, 27, 29], 45),
  'POST credits/new-campaign': FLAT(12, 13),
  'POST branch/switch': RACED([14, 22, 30, 32], 45),
  'POST branch/return': RACED([14, 22, 30, 32], 51),
};
/** The same routes on an UNMIGRATED member, branched: each credit route seeds its row lazily, on every attempt. */
const UNMIGRATED_PINS: Readonly<Record<string, Pin>> = {
  'PATCH profile': FLAT(10, 12),
  'DELETE identity/:id': FLAT(11, 13),
  'POST mission/start': FLAT(10, 11),
  'POST victory': RACED([17, 29, 41, 43], 72),
  'POST spend': RACED([14, 22, 30, 32], 45),
  'POST coupon': RACED([17, 28, 39, 41], 63),
  'PUT campaign': { status: [200, 409, 409, 409], calls: [14, 20, 20, 20], statements: 26 },
  'PUT slots/:id': FLAT(11, 14),
  'DELETE slots/:id': FLAT(10, 12),
  'POST reset-free': RACED([15, 24, 33, 35], 57),
  'POST credits/spend': RACED([14, 22, 30, 32], 51),
  'POST credits/new-campaign': RACED([14, 22, 30, 32], 42),
  'POST branch/switch': RACED([15, 24, 33, 35], 51),
  'POST branch/return': RACED([15, 24, 33, 35], 57),
};
/** The most expensive route open, as closed: `POST victory`'s busy path on an unmigrated member, 43 of 50 (GH-2289 took the
 *  coupon from 44 to 41). */
const WORST = 43;

describe('every budgeted write route with the branch switch open stays under 50 D1 queries, pinned exactly (GH-2270)', () => {
  it('the flip reached the Worker, CAS_TRIES is the 3 measured for, and the worst pin leaves 7 spare', () => {
    expect(BRANCHES_OPEN).toBe(true);
    expect(CAS_TRIES).toBe(3);
    expect(Math.max(...[...Object.values(PINS), ...Object.values(UNMIGRATED_PINS)].flatMap((p) => p.calls))).toBe(WORST);
    expect(LIMIT - WORST).toBe(7);
  });

  it('the rows are exactly the pinned routes, in both worlds', () => {
    expect([...WRITE_ROWS, ...BRANCH_ROWS].map((r) => r.key).sort()).toEqual(Object.keys(PINS).sort());
    expect([...WRITE_ROWS, ...BRANCH_ROWS].map((r) => r.key).sort()).toEqual(Object.keys(UNMIGRATED_PINS).sort());
  });

  for (const row of [...WRITE_ROWS, ...BRANCH_ROWS]) {
    it(`${row.key}: 0 to ${CAS_TRIES} batches lost, pinned`, async () => {
      const pin = PINS[row.key];
      if (pin === undefined) throw new Error(`${row.key} has no pin`);
      await checkRow(row, pin, () => writeWorld({ race: RACE, branched: true }), WORST);
    });
    it(`${row.key}, unmigrated (the lazy seed): 0 to ${CAS_TRIES} batches lost, pinned`, async () => {
      const pin = UNMIGRATED_PINS[row.key];
      if (pin === undefined) throw new Error(`${row.key} has no unmigrated pin`);
      await checkRow(row, pin, () => writeWorld({ race: RACE, branched: true, unmigrated: true }), WORST);
    });
  }

  it('every non-GET route open (the branch routes included) is pinned or named exempt, and no list names a ghost', () => {
    expect(unpinned(PINS, 'write')).toEqual({ unlisted: [], ghosts: [] });
  });
});
