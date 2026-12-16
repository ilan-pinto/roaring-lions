// GH-2418: the read-bounds classifier on literal SQL and a literal key table, `keysOf` on literal migrations, and the
// collector once on the real Worker tree (so an empty walk, a duplicate or a lost substitution is red).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { classify, collectReads, isStatement, keysOf, tablesNamed, workerKeys, type KeyTable } from './d1-read-bounds';

const KEYS: KeyTable = new Map([
  ['member', [{ cols: ['rowid'] }, { cols: ['id'] }, { cols: ['public_id'] }]],
  ['profile', [{ cols: ['rowid'] }, { cols: ['member_id'] }]],
  ['save_slot', [{ cols: ['rowid'] }, { cols: ['member_id', 'slot_id'] }]],
  ['member_identity', [{ cols: ['rowid'] }, { cols: ['id'] }, { cols: ['member_id'], where: { provider: 'google' } }]],
  ['credit_journal', [{ cols: ['rowid'] }, { cols: ['id'] }, { cols: ['member_id', 'nonce'] }]],
  ['events', [{ cols: ['rowid'] }, { cols: ['id'] }]],
]);
const cls = (sql: string) => classify(sql, KEYS).cls;

describe('classify', () => {
  it('a LIMIT at the top level bounds a read; LIMIT -1 is no limit', () => {
    expect(cls('SELECT id, t FROM events WHERE type = ? ORDER BY t DESC LIMIT 50')).toBe('limit');
    expect(cls('select * from events limit ?1')).toBe('limit');
    expect(cls('SELECT * FROM events LIMIT -1')).toBe('unbounded');
    expect(cls('SELECT * FROM events LIMIT -1 OFFSET 5')).toBe('unbounded');
    // SQLite's `LIMIT offset, count`: the count is the bound, not the offset.
    expect(cls('SELECT * FROM events LIMIT 10, 5')).toBe('limit');
    expect(cls('SELECT * FROM events LIMIT 10, -1')).toBe('unbounded');
    expect(cls('SELECT * FROM events LIMIT ?1, ?2')).toBe('limit');
    expect(cls('SELECT * FROM events LIMIT 5 OFFSET ?1')).toBe('limit');
    // An expression can come out negative: only a literal count or a bound value is a bound.
    expect(cls('SELECT * FROM events LIMIT 0 - 1')).toBe('unbounded');
    expect(cls('SELECT * FROM events LIMIT (SELECT -1)')).toBe('unbounded');
    expect(cls('SELECT * FROM events LIMIT abs(?1) - 2')).toBe('unbounded');
  });

  it('a LIMIT only inside a subquery bounds nothing, unless the read is that subquery alone', () => {
    expect(cls('SELECT * FROM events WHERE id IN (SELECT id FROM events ORDER BY t LIMIT 10)')).toBe('unbounded');
    expect(cls('SELECT e.* FROM (SELECT * FROM events) e')).toBe('unbounded');
    expect(cls('SELECT e.* FROM (SELECT * FROM events LIMIT 5) e')).toBe('limit');
    // A subquery joined to a pinned table is still a subquery's rows.
    expect(cls('SELECT m.id FROM member m JOIN (SELECT id FROM events) x ON x.id = m.id WHERE m.id = ?1')).toBe('unbounded');
    expect(cls('SELECT m.id FROM (SELECT id FROM events LIMIT 5) x JOIN member m ON m.created_at = x.id')).toBe('unbounded');
  });

  it('an equality on a primary or unique key is a key lookup, a composite key only when every column is pinned', () => {
    expect(cls('SELECT public_id FROM member WHERE id = ?1')).toBe('key');
    expect(cls('SELECT id FROM member WHERE public_id = ?')).toBe('key');
    expect(cls('SELECT id FROM member WHERE rowid = ?1')).toBe('key');
    expect(cls('SELECT body FROM save_slot WHERE member_id = ?1 AND slot_id = ?2')).toBe('key');
    expect(cls('SELECT body FROM save_slot WHERE member_id = ?1')).toBe('unbounded');
  });

  it('IS is not an equality: a UNIQUE column holds many NULLs', () => {
    expect(cls('SELECT id FROM credit_journal WHERE member_id = ?1 AND nonce = ?2')).toBe('key');
    expect(cls('SELECT id FROM credit_journal WHERE member_id = ?1 AND nonce IS ?2')).toBe('unbounded');
    expect(cls('SELECT id FROM credit_journal WHERE member_id = ?1 AND nonce IS NULL')).toBe('unbounded');
  });

  it('a key IN a list of values is bounded by the list; IN a subquery, or NOT IN, is not', () => {
    expect(cls('SELECT id FROM member WHERE id IN (?1, ?2, ?3)')).toBe('key');
    expect(cls('SELECT id FROM member WHERE id IN (SELECT member_id FROM profile)')).toBe('unbounded');
    expect(cls('SELECT id FROM member WHERE id NOT IN (?1, ?2)')).toBe('unbounded');
    expect(cls('SELECT id FROM events WHERE type IN (?1, ?2)')).toBe('unbounded');
  });

  it('a join is a key lookup only when every table is pinned, through the ON of a pinned one', () => {
    expect(cls('SELECT m.public_id, p.display_name FROM member m LEFT JOIN profile p ON p.member_id = m.id WHERE m.id = ?1')).toBe('key');
    expect(cls('SELECT m.public_id, s.body FROM member m JOIN save_slot s ON s.member_id = m.id WHERE m.id = ?1')).toBe('unbounded');
    // An ON alone pins nothing: two tables keyed to each other, with no bound value, are every pair.
    expect(cls('SELECT m.public_id, p.display_name FROM member m JOIN profile p ON p.member_id = m.id')).toBe('unbounded');
    // An inner join's ON filters both sides; a LEFT join's never filters the left one.
    expect(cls('SELECT m.id FROM member m JOIN profile p ON p.member_id = m.id AND m.id = ?1')).toBe('key');
    expect(cls('SELECT m.id FROM member m LEFT JOIN profile p ON p.member_id = m.id AND m.id = ?1')).toBe('unbounded');
    expect(cls('SELECT m.id FROM member m RIGHT JOIN profile p ON p.member_id = ?1 WHERE m.id = ?2')).toBe('unbounded');
  });

  it('a table joined to itself is pinned per alias, not per name', () => {
    expect(cls('SELECT b.id FROM member a JOIN member b ON b.created_at = a.created_at WHERE a.id = ?1')).toBe('unbounded');
    expect(cls('SELECT b.id FROM member a JOIN member b ON b.id = a.id WHERE a.id = ?1')).toBe('key');
  });

  it('a bare column pins only when the FROM has one table', () => {
    expect(cls('SELECT member.id FROM member, profile WHERE id = ?1 AND profile.member_id = ?2')).toBe('unbounded');
    expect(cls('SELECT member.id FROM member, profile WHERE member.id = ?1 AND profile.member_id = ?2')).toBe('key');
    expect(cls('SELECT id FROM member WHERE id = ?1')).toBe('key');
  });

  it('a FROM item it cannot read (quoted, a function, an alias twice) is never pinned', () => {
    expect(cls('SELECT id FROM "events" WHERE id = ?1')).toBe('unbounded');
    expect(cls('SELECT id FROM member m JOIN [events] e ON e.id = m.id WHERE m.id = ?1')).toBe('unbounded');
    expect(cls("SELECT j.id FROM member j, json_each(j.detail, '$.x') c WHERE j.id = ?1")).toBe('unbounded');
    expect(cls('SELECT m.id FROM member m JOIN profile m ON m.member_id = ?1 WHERE m.id = ?1')).toBe('unbounded');
  });

  it('a quoted identifier named limit is not a LIMIT', () => {
    expect(cls('SELECT "limit" FROM events')).toBe('unbounded');
    expect(cls('SELECT id AS [limit] FROM events WHERE type = `limit`')).toBe('unbounded');
    expect(cls('SELECT id AS "limit 5" FROM events')).toBe('unbounded');
    // A quoted name is opaque: its parenthesis or its OR is not the statement's.
    expect(cls('SELECT id AS "a(" FROM member WHERE id = ?1')).toBe('key');
    expect(cls('SELECT id FROM member WHERE id = ?1 AND [x or y] = 1')).toBe('key');
  });

  it('a partial unique index pins only under its own WHERE literal, compared exactly as SQLite does', () => {
    expect(cls("SELECT id FROM member_identity WHERE member_id = ?1 AND provider = 'google'")).toBe('key');
    expect(cls("SELECT id FROM member_identity WHERE member_id = ?1 AND provider = 'steam'")).toBe('unbounded');
    expect(cls("SELECT id FROM member_identity WHERE member_id = ?1 AND provider = 'GOOGLE'")).toBe('unbounded');
  });

  it('an OR at the top of a JOIN ... ON pins nothing either', () => {
    expect(cls('SELECT m.id FROM member m JOIN profile p ON p.member_id = ?2 AND p.rowid > 0 OR 1 = 1 WHERE m.id = ?1')).toBe('unbounded');
    expect(cls('SELECT m.id FROM member m LEFT JOIN profile p ON p.member_id = m.id AND 1 = 1 OR p.rowid > 0 WHERE m.id = ?1')).toBe('unbounded');
  });

  it('a fragment with unbalanced parentheses says so, never a bound', () => {
    const r = classify('SELECT COUNT(*) FROM events WHERE id IN (', KEYS);
    expect(r.cls).toBe('unbounded');
    expect(r.why).toMatch(/unbalanced/);
    expect(cls('SELECT id FROM member WHERE id = ?1)')).toBe('unbounded');
  });

  it('a CTE that shadows a table name has none of its keys', () => {
    expect(cls('WITH member AS (SELECT * FROM events) SELECT * FROM member WHERE id = ?1')).toBe('unbounded');
    expect(cls('WITH x(id) AS (VALUES (1)), member AS (SELECT * FROM events) SELECT * FROM member WHERE id = ?1')).toBe('unbounded');
    expect(cls('WITH RECURSIVE member(id) AS (SELECT 1) SELECT * FROM member WHERE id = ?1')).toBe('unbounded');
    // The shadow holds in a compound's branches and in a subquery read alone.
    expect(cls('WITH member AS (SELECT * FROM events) SELECT id FROM member WHERE id = ?1 UNION ALL SELECT id FROM member WHERE id = ?2')).toBe('unbounded');
    expect(cls('WITH member AS (SELECT * FROM events) SELECT * FROM (SELECT * FROM member WHERE id = ?1)')).toBe('unbounded');
    // A CTE of another name leaves the real table its keys.
    expect(cls('WITH x AS (SELECT 1) SELECT * FROM member WHERE id = ?1')).toBe('key');
  });

  it('an OR at the top of the WHERE pins nothing', () => {
    expect(cls('SELECT public_id FROM member WHERE id = ?1 OR public_id = ?2')).toBe('unbounded');
    // A key equality AND-ed before an OR: read as (id = ?1 AND ...) OR ..., every row can match.
    expect(cls('SELECT public_id FROM member WHERE id = ?1 AND created_at > 0 OR created_at < 0')).toBe('unbounded');
  });

  it('an equality to a subquery pins nothing (it can be correlated)', () => {
    expect(cls('SELECT id FROM member m WHERE m.id = (SELECT member_id FROM profile p WHERE p.display_name = m.public_id)')).toBe('unbounded');
  });

  it('an aggregate with no GROUP BY is one row; with GROUP BY, as a window, or a two-argument MAX/MIN it is not', () => {
    expect(cls('SELECT COUNT(*) AS n FROM events WHERE type = ?')).toBe('aggregate');
    expect(cls('SELECT type, COUNT(*) FROM events GROUP BY type')).toBe('unbounded');
    expect(cls('SELECT (SELECT revision FROM profile WHERE member_id = ?1) AS r')).toBe('aggregate');
    expect(cls('SELECT COALESCE(SUM(length(payload)), 0) AS total FROM events WHERE type = ?')).toBe('aggregate');
    expect(cls('SELECT MAX(t) FROM events')).toBe('aggregate');
    expect(cls('SELECT MIN(abs(t)) FROM events')).toBe('aggregate');
    // An aggregate inside a subquery makes one VALUE per row, not one row.
    expect(cls('SELECT id, (SELECT COUNT(*) FROM events) AS n FROM events WHERE type = ?')).toBe('unbounded');
    expect(cls('SELECT id, COUNT(*) OVER () AS n FROM events')).toBe('unbounded');
    expect(cls('SELECT id, group_concat(type) OVER (PARTITION BY id) FROM events')).toBe('unbounded');
    expect(cls('SELECT max(t, 0) AS t FROM events')).toBe('unbounded');
    expect(cls('SELECT min(t, ?1) FROM events')).toBe('unbounded');
  });

  it('an unfiltered scan, and a filter on a column that is no key, are unbounded', () => {
    expect(cls('SELECT * FROM events')).toBe('unbounded');
    expect(cls('SELECT id FROM events WHERE type = ?1 ORDER BY t')).toBe('unbounded');
  });

  it('a compound SELECT is bounded by a top-level LIMIT, or when every branch is', () => {
    expect(cls('SELECT id FROM member WHERE id = ?1 UNION ALL SELECT id FROM member')).toBe('unbounded');
    expect(cls('SELECT id FROM member UNION ALL SELECT id FROM member LIMIT 3')).toBe('limit');
    expect(cls('SELECT id FROM member WHERE id = ?1 UNION ALL SELECT id FROM member WHERE public_id = ?2')).toBe('key');
    expect(cls('SELECT id FROM (SELECT id FROM member LIMIT 4) UNION ALL SELECT id FROM member WHERE id IN (?1, ?2)')).toBe('limit');
  });

  it('comments and string literals cannot fake a clause', () => {
    expect(cls("SELECT * FROM events WHERE payload = 'limit 1' -- limit 1")).toBe('unbounded');
    expect(cls("SELECT * FROM events WHERE type = '(' AND id = ?1")).toBe('key');
    expect(cls("SELECT * FROM events /* it's */ WHERE type = ?2 AND id = ?1")).toBe('key');
  });

  it('names the tables it read, and what a limit or aggregate read may still scan', () => {
    expect(classify('SELECT m.id FROM member m JOIN profile p ON p.member_id = m.id WHERE m.id = ?', KEYS).tables).toEqual(['member', 'profile']);
    expect(classify('SELECT COUNT(*) FROM events WHERE type = ?1', KEYS).scans).toEqual(['events']);
    expect(classify('SELECT id FROM member WHERE id = ?1 LIMIT 1', KEYS).scans).toEqual([]);
    expect(classify('SELECT m.id FROM member m JOIN events e ON e.id = ?2 WHERE m.id = ?1 LIMIT 5', KEYS).scans).toEqual([]);
    expect(classify('SELECT m.id FROM member m JOIN events e ON e.t = m.id WHERE m.id = ?1 LIMIT 5', KEYS).scans).toEqual(['events']);
    // A link pins a table only through a table that is itself pinned.
    expect(classify('SELECT m.id FROM member m JOIN events e ON e.t = m.id JOIN profile p ON p.member_id = e.t WHERE m.id = ?1 LIMIT 5', KEYS).scans).toEqual(['events', 'profile']);
  });
});

describe('keysOf', () => {
  const keys = keysOf([
    `-- a comment naming UNIQUE (nothing)
    CREATE TABLE member (
      id TEXT PRIMARY KEY,
      public_id TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE save_slot (member_id TEXT NOT NULL, slot_id TEXT NOT NULL, body TEXT, PRIMARY KEY (member_id, slot_id)) WITHOUT ROWID;
    CREATE TABLE member_identity (id TEXT PRIMARY KEY, member_id TEXT, provider TEXT, subject TEXT, state TEXT, UNIQUE (provider, subject));
    CREATE INDEX member_identity_member ON member_identity (member_id);
    CREATE UNIQUE INDEX one_google ON member_identity (member_id) WHERE provider = 'Google';
    CREATE UNIQUE INDEX one_open ON member_identity (member_id) WHERE state IS NULL;
    CREATE UNIQUE INDEX by_lower ON member_identity (lower(subject));
    CREATE VIEW events_all AS SELECT 1;`,
    // A later migration that rebuilds a table without its UNIQUE, and renames another.
    `CREATE TABLE gone (a TEXT UNIQUE);
    CREATE TABLE old_name (k TEXT PRIMARY KEY);
    DROP TABLE gone;
    CREATE TABLE gone (a TEXT);
    ALTER TABLE old_name RENAME TO new_name;`,
  ]);
  it('reads primary keys, UNIQUE, unique indexes (a partial one with its WHERE, case kept), and views', () => {
    expect(keys.get('member')).toEqual([{ cols: ['rowid'] }, { cols: ['id'] }, { cols: ['public_id'] }]);
    expect(keys.get('save_slot')).toEqual([{ cols: ['member_id', 'slot_id'] }]);
    expect(keys.get('member_identity')).toEqual([
      { cols: ['rowid'] },
      { cols: ['id'] },
      { cols: ['member_id'], where: { provider: 'Google' } },
      { cols: ['provider', 'subject'] },
    ]);
    expect(keys.get('events_all')).toEqual([]);
  });
  it('a partial index whose WHERE is not `col = literal`, and an expression index, are no key', () => {
    const ix = keys.get('member_identity') ?? [];
    expect(ix.some((k) => k.cols.includes('state') || k.where?.state !== undefined)).toBe(false);
    expect(ix.filter((k) => k.cols.join() === 'member_id')).toHaveLength(1);
    expect(ix.some((k) => k.cols.includes('subject') && k.cols.length === 1)).toBe(false);
  });
  it('the schema the migrations LEAVE: a dropped UNIQUE is gone, a renamed table is under its new name', () => {
    expect(keys.get('gone')).toEqual([{ cols: ['rowid'] }]);
    expect(keys.has('old_name')).toBe(false);
    expect(keys.get('new_name')).toEqual([{ cols: ['rowid'] }, { cols: ['k'] }]);
  });
});

describe('tablesNamed and isStatement', () => {
  it('names a table inside a CTE or subquery, which is what tells the database', () => {
    expect(tablesNamed('WITH x AS (SELECT id FROM wallet) SELECT * FROM x JOIN member m ON m.id = x.id').sort()).toEqual(['member', 'wallet', 'x']);
  });
  it('a WITH prefix with no SELECT of its own is a fragment, not a read', () => {
    expect(isStatement('WITH due(id, day) AS (VALUES (?1, ?2)) ')).toBe(false);
    expect(isStatement('WITH due(id) AS (VALUES (?1)) SELECT id FROM due')).toBe(true);
    expect(isStatement('WITH x AS (SELECT id FROM member) ')).toBe(false);
  });
});

describe('collectReads on a literal tree', () => {
  const dir = mkdtempSync(join(tmpdir(), 'd1-read-bounds-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'admin'));
  writeFileSync(join(dir, 'a.ts'), [
    "export const one = (id: string) => db.prepare('SELECT id FROM member WHERE id = ?1');",
    // Not a read: a chain whose head is not SQL; its SELECT piece is not one either.
    "export const wrapped = '(' + 'SELECT id FROM member' + ' WHERE id = ?1)';",
    "const HEAD = 'SELECT id FROM member m';",
    'export const two = `${HEAD} WHERE m.id = ?1`;',
  ].join('\n'));
  writeFileSync(join(dir, 'a.test.ts'), "export const t = 'SELECT * FROM member';");
  writeFileSync(join(dir, 'seed-kit.ts'), "export const k = 'SELECT * FROM member';");
  writeFileSync(join(dir, 'admin', 'kit.ts'), "export const k = 'SELECT * FROM member';");
  const walked = collectReads(dir, () => '?', new Map([['member', [{ cols: ['id'] }]]]));
  it('reads each statement once, a chain whole, a const head spliced into its use, and no test or kit file', () => {
    expect(walked.reads.map((r) => `${r.file}:${r.line} ${r.result.cls} ${r.sql}`)).toEqual([
      'a.ts:1 key SELECT id FROM member WHERE id = ?1',
      'a.ts:4 key SELECT id FROM member m WHERE m.id = ?1',
    ]);
    expect(walked.fragments).toEqual([expect.stringMatching(/^a\.ts:3 .*a head/)]);
  });
});

describe('collectReads on the real Worker tree', () => {
  const worker = join(dirname(fileURLToPath(import.meta.url)), '../../../packages/worker/src');
  const { reads, fragments } = collectReads(worker, () => '?', workerKeys().merged);
  it('finds the reads, each once', () => {
    expect(reads.length).toBeGreaterThanOrEqual(100);
    const at = reads.map((r) => `${r.file}:${r.line}`);
    expect(new Set(at).size).toBe(at.length);
  });
  it('the session lookup is a key read on token_hash (its key from the accounts migrations)', () => {
    const r = reads.find((x) => x.file === 'account/session.ts' && /FROM session WHERE token_hash = \?1/.test(x.sql));
    expect(r?.result.cls).toBe('key');
  });
  it('leaves Durable Object storage out, though its files hold SQL', () => {
    for (const f of ['match/match-room.ts', 'match/snapshot-sql.ts', 'match/fake-do.ts']) {
      expect(readFileSync(join(worker, f), 'utf8')).toMatch(/\bSELECT\b/);
      expect(reads.filter((r) => r.file === f)).toEqual([]);
    }
  });
  it('a same-file const head is spliced into its uses, and is listed as a head, not a read', () => {
    const finds = reads.filter((r) => r.file === 'admin/api.ts' && r.sql.startsWith('SELECT m.id AS id'));
    expect(finds.filter((r) => r.result.cls === 'key').length).toBeGreaterThanOrEqual(2); // WHERE m.id = ?1, WHERE m.public_id = ?1
    expect(finds.filter((r) => r.result.cls === 'limit').length).toBeGreaterThanOrEqual(1); // the name search, LIMIT ?2
    expect(finds.every((r) => /\bFROM member m\b/.test(r.sql))).toBe(true);
    expect(fragments.some((f) => f.startsWith('admin/api.ts:') && f.includes('FIND_SELECT'))).toBe(true);
  });
});
