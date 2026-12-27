/** The row meter itself: it must see a scan, a write and every statement of a batch, or a row budget built on it proves nothing. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openRowD1, type RowD1 } from './test-d1-rows';

let d1: RowD1;
beforeAll(async () => {
  d1 = await openRowD1();
}, 60_000);
afterAll(() => d1.close());

const seed = (n: number) =>
  d1.raw.db
    .prepare(
      `WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ?1)
       INSERT INTO rate_day (scope, key, day, n) SELECT 'seed', 'k' || i, 1, 1 FROM c`,
    )
    .bind(n)
    .run();

describe('the D1 row meter', () => {
  it('counts rows SCANNED, not rows returned, through first, all and run alike', async () => {
    await seed(1000);
    const sql = "SELECT COUNT(*) AS n FROM rate_day WHERE scope = 'seed'";
    const first = await d1.measure(() => d1.db.prepare(sql).first<{ n: number }>());
    expect(first.value).toEqual({ n: 1000 });
    expect([first.read, first.written]).toEqual([1000, 0]);
    const all = await d1.measure(() => d1.db.prepare(sql).all<{ n: number }>());
    expect(all.value.results).toEqual([{ n: 1000 }]);
    expect(all.read).toBe(1000);
    expect((await d1.measure(() => d1.db.prepare(sql).run())).read).toBe(1000);
  });

  it('counts rows written, one a bump, and a read by primary key as one row', async () => {
    const put = await d1.measure(() => d1.db.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?1, ?2, 1, 1)').bind('w', 'a').run());
    expect(put.written).toBe(1);
    const get = await d1.measure(() => d1.db.prepare("SELECT n FROM rate_day WHERE scope = 'w' AND key = 'a' AND day = 1").first<{ n: number }>());
    expect(get.value).toEqual({ n: 1 });
    expect([get.read, get.written]).toEqual([1, 0]);
  });

  it('counts every statement of a batch, over both databases, and starts each measure at zero', async () => {
    const got = await d1.measure(async () => {
      const add = (db: RowD1['db'], key: string) => db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('b', ?1, 1, 1)").bind(key);
      await d1.db.batch([add(d1.db, '1'), add(d1.db, '2')]);
      await d1.accounts.batch([add(d1.accounts, '1'), add(d1.accounts, '2'), add(d1.accounts, '3')]);
    });
    expect(got.written).toBe(5);
    expect(got.log).toHaveLength(5);
    expect(await d1.measure(async () => undefined)).toEqual({ value: undefined, read: 0, written: 0, log: [] });
  });

  it('applied every migration to its own database, a trigger included', async () => {
    const names = (db: RowD1['db'], type: string) =>
      db.prepare("SELECT name FROM sqlite_master WHERE type = ?1 AND name NOT LIKE '\\_cf%' ESCAPE '\\'").bind(type).all<{ name: string }>();
    expect((await names(d1.raw.db, 'table')).results.map((r) => r.name)).toEqual(expect.arrayContaining(['event_batch', 'feedback', 'crash_report', 'rate_day']));
    expect((await names(d1.raw.accounts, 'table')).results.map((r) => r.name)).toEqual(expect.arrayContaining(['member', 'coin_journal', 'device_claim', 'queue_lock', 'rate_day']));
    expect((await names(d1.raw.accounts, 'trigger')).results.map((r) => r.name)).toContain('queue_tester_member_gone');
  });
});
