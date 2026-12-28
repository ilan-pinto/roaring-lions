/**
 * GH-2271, the branch switch open: `read-budget.test.ts`'s routes re-run with `BRANCHES_OPEN` flipped by `vi.mock`, on the full
 * world holding the Lavi's firepower at the unsettled legacy tier 3 in every store. Measured (15 Dec 2026): no read settles,
 * so every pin is the closed file's. Pinned here as its own literals, so a read the open switch adds fails here.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { BRANCHES_OPEN } = await import('@lions/data/branches-open');
const { checkRow, DELETE_ROW, ONCE, READ_ROWS, unpinned, writeWorld } = await import('./write-budget.test-helper');
type Pin = import('./write-budget.test-helper').Pin;

const SIGN_IN = ["UPDATE member SET last_seen_day = last_seen_day + 1 WHERE id = 'm1'"];
/** More coin rows and matches than a full page (50) of each: the coin rows in +1/-1 pairs so the journal still sums to the
 *  wallet, each match against a bot. */
const FULL_ROWS = (db: import('node:sqlite').DatabaseSync): void => {
  for (let i = 0; i < 60; i++) {
    db.prepare("INSERT INTO coin_journal (member_id, at, kind, free_delta, detail, op_id) VALUES ('m1', ?, 'earn', ?, '{\"source\":\"mission\"}', ?)").run(i + 1, i % 2 === 0 ? 1 : -1, `full-${i}`);
    const code = `C${String(i).padStart(4, '0')}`;
    db.prepare("INSERT INTO match_record VALUES (?, ?, ?, 'm', 'x', NULL, 'k', 'ended', 0, 10, 'b', 1)").run(code, 1000 + i, 2000 + i);
    db.prepare("INSERT INTO match_seat VALUES (?, ?, 0, 'm1', 'member', 'kdf', NULL, NULL)").run(code, 1000 + i);
    db.prepare("INSERT INTO match_seat VALUES (?, ?, 1, NULL, 'bot', 'sarim', 'easy', NULL)").run(code, 1000 + i);
  }
};

const PINS: Readonly<Record<string, Pin>> = {
  'GET open': ONCE(200, 2, 2),
  'GET me': ONCE(200, 4, 5),
  'GET state': ONCE(200, 8, 9),
  'GET matches': ONCE(200, 4, 5),
  'GET coins': ONCE(200, 3, 4),
  'GET slots/:id': ONCE(200, 3, 4),
  'GET export': ONCE(200, 17, 18),
  'POST logout': ONCE(200, 3, 4),
  'POST logout-all': ONCE(200, 3, 4),
  'POST gone': ONCE(404, 0, 0),
  // One batch: a sign-in racing it once is all a race can do (the guard holds the batch back, 503 retry).
  'POST delete': { status: [200, 503], calls: [5, 7], statements: 32 },
};
const WORST = 17;

describe('the GET routes and delete, gone, logout and logout-all with the branch switch open, pinned exactly (GH-2271)', () => {
  it('the flip reached the Worker', () => {
    expect(BRANCHES_OPEN).toBe(true);
    expect(Math.max(...Object.values(PINS).flatMap((p) => p.calls))).toBe(WORST);
  });

  it('the rows are exactly the pinned routes', () => {
    expect([...READ_ROWS, DELETE_ROW].map((r) => r.key).sort()).toEqual(Object.keys(PINS).sort());
  });

  for (const row of [...READ_ROWS, DELETE_ROW]) {
    it(`${row.key}: pinned${row.key === DELETE_ROW.key ? ', with and without a racing sign-in' : ', once'}`, async () => {
      const pin = PINS[row.key];
      if (pin === undefined) throw new Error(`${row.key} has no pin`);
      await checkRow(row, pin, () => writeWorld({ race: row.key === DELETE_ROW.key ? SIGN_IN : [], full: true, branched: true, seed: FULL_ROWS }), WORST);
    });
  }

  it('every GET route open is pinned or named exempt', () => {
    expect(unpinned(PINS, 'read')).toEqual({ unlisted: [], ghosts: [] });
  });
});
