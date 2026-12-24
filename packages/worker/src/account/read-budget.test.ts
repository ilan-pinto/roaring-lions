/**
 * GH-2271: the GET /api/account routes and the four unbudgeted writes (delete, gone, logout, logout-all) stay under the Workers
 * Free plan's 50 D1 queries per invocation, each in its worst case, with an EXACT pin, in the world `write-budget.test-helper.ts`
 * builds with `full`: the session's first request of the day, the credits flag open, a migrated member with a stored campaign,
 * every identity, every player and system slot, and more coin-history rows and matches than a full page (50).
 *
 * Gated by `calls` (a batch as one query) against 50, with BOTH databases on one meter: `POST delete` writes the telemetry
 * database (`env.DB`) too, and the limit is the invocation's. D1 only, as the limit is: KV (gone's tombstone read, delete's
 * tombstone write) is not metered. Each `calls` row is read off this test's run (15 Dec 2026). A route no race can reach runs
 * once; `POST delete` runs with and without a racing sign-in.
 *
 * Measured: every GET is one query per thing it shows, never one per row: a full page of matches or coins costs what an empty
 * one does, and `GET export` is one query per member table (`MEMBER_TABLES`), so its pin moves when a table is added, which is
 * the point. `state`, `matches`, `coins`, `export` and `delete` spend one query more than they show, the member's day count, taken first
 * (`overDayLimit`, limits.ts). `POST gone` reads KV alone. `POST delete`'s worst case is a sign-in racing it: the guard holds the batch back, the
 * route reads the member again and the tombstone's member, and answers 503 `retry`.
 */
import { describe, expect, it } from 'vitest';
import { checkRow, DELETE_ROW, FULL_PAGE, LIMIT, READ_FILE_WRITES, READ_ROWS, ONCE, unpinned, writeWorld, type Pin } from './write-budget.test-helper';

/** A sign-in landing after `POST delete` read the member: it raises `last_seen_day`, so the delete's guard holds. The read
 *  routes run no batch, so they stage nothing. */
const SIGN_IN = ["UPDATE member SET last_seen_day = last_seen_day + 1 WHERE id = 'm1'"];

/** More coin rows and matches than a full page (50) of each: the coin rows in +1/-1 pairs so the journal still sums to the
 *  wallet, each match against a bot. */
const FULL_ROWS = (db: import('node:sqlite').DatabaseSync): void => {
  for (let i = 0; i < 60; i++) {
    db.prepare("INSERT INTO coin_journal (member_id, at, kind, free_delta, detail, op_id) VALUES ('m1', ?, 'earn', ?, '{\"source\":\"mission\"}', ?)").run(i + 1, i % 2 === 0 ? 1 : -1, `full-${i}`);
    const code = `C${String(i).padStart(4, '0')}`;
    db.prepare("INSERT INTO match_record VALUES (?, ?, ?, 'm', 'x', NULL, 'k', 'ended', 0, 10, 'b', 1)").run(code, 1000 + i, 2000 + i);
    db.prepare("INSERT INTO match_seat VALUES (?, ?, 0, 'm1', 'member', 'kdf', NULL)").run(code, 1000 + i);
    db.prepare("INSERT INTO match_seat VALUES (?, ?, 1, NULL, 'bot', 'sarim', 'easy')").run(code, 1000 + i);
  }
};

const PINS: Readonly<Record<string, Pin>> = {
  'GET open': ONCE(200, 2, 2),
  'GET me': ONCE(200, 4, 5),
  'GET state': ONCE(200, 9, 10),
  'GET matches': ONCE(200, 5, 6),
  'GET coins': ONCE(200, 4, 5),
  'GET slots/:id': ONCE(200, 3, 4),
  'GET export': ONCE(200, 18, 19),
  'POST logout': ONCE(200, 3, 4),
  'POST logout-all': ONCE(200, 3, 4),
  'POST gone': ONCE(404, 0, 0),
  // One batch: a sign-in racing it once is all a race can do (the guard holds the batch back, 503 retry).
  'POST delete': { status: [200, 503], calls: [6, 8], statements: 33 },
};
/** The most expensive: `GET export`, 18 of 50 (16 until GH-687 added `queue_tester` to the export, 17 until its day count). */
const WORST = 18;
const worldFor = (key: string) => () => writeWorld({ race: key === DELETE_ROW.key ? SIGN_IN : [], full: true, seed: FULL_ROWS });

describe('every GET route, and delete, gone, logout and logout-all, stays under 50 D1 queries, pinned exactly (GH-2271)', () => {
  it('the worst pin is the stated one, far under 50', () => {
    expect(Math.max(...Object.values(PINS).flatMap((p) => p.calls))).toBe(WORST);
    expect(LIMIT - WORST).toBe(32);
  });

  it('the meter is not blind: with 45 queries already spent, export throws past 50 and the throw is recorded', async () => {
    const row = READ_ROWS.find((r) => r.key === 'GET export');
    if (row === undefined) throw new Error('GET export is a row');
    const r = await (await worldFor(row.key)()).run(row, 0, LIMIT - 5);
    expect(r.over).toBeGreaterThan(0);
  });

  it('the world is the largest the limits allow: full pages with a next, every slot in the export, the delete really raced', async () => {
    const get = async (key: string) => {
      const row = [...READ_ROWS, DELETE_ROW].find((r) => r.key === key);
      if (row === undefined) throw new Error(`${key} is a row`);
      return (await worldFor(key)()).run(row, 1);
    };
    const coins = JSON.parse((await get('GET coins')).body) as { rows: unknown[]; next: string | null };
    expect([coins.rows.length, coins.next !== null]).toEqual([FULL_PAGE, true]);
    const matches = JSON.parse((await get('GET matches')).body) as { matches: unknown[]; next: string | null };
    expect([matches.matches.length, matches.next !== null]).toEqual([FULL_PAGE, true]);
    const exp = JSON.parse((await get('GET export')).body) as { tables: Record<string, unknown[]> };
    expect([exp.tables.save_slot?.length, exp.tables.member_identity?.length, exp.tables.campaign_state?.length]).toEqual([16, 2, 1]);
    const del = await get('POST delete');
    expect([del.status, del.raced, del.body]).toEqual([503, 1, JSON.stringify({ error: 'retry' })]);
    expect(del.log.some((l) => /DELETE FROM feedback_picture/.test(l)), del.log.join('\n')).toBe(true);
  });

  it('the rows are exactly the pinned routes', () => {
    expect([...READ_ROWS, DELETE_ROW].map((r) => r.key).sort()).toEqual(Object.keys(PINS).sort());
  });

  for (const row of [...READ_ROWS, DELETE_ROW]) {
    it(`${row.key}: pinned${row.key === DELETE_ROW.key ? ', with and without a racing sign-in' : ', once'}`, async () => {
      const pin = PINS[row.key];
      if (pin === undefined) throw new Error(`${row.key} has no pin`);
      await checkRow(row, pin, worldFor(row.key), WORST);
    });
  }

  it('every GET route is pinned (the OAuth returns in oauth-budget.test.ts) or named exempt, and no list names a route that does not exist', () => {
    expect(unpinned(PINS, 'read')).toEqual({ unlisted: [], ghosts: [] });
    // The write sweep counts these four as pinned here: they are.
    expect(READ_FILE_WRITES.filter((k) => PINS[k] === undefined)).toEqual([]);
  });
});
