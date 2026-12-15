// GH-687 slice 1: `queue_tester` is cleared by the member delete in BOTH foreign-key modes, with no statement of its own in the delete
// map (the cron's budget test pins 49 of 50, so a table there would make 50). With foreign keys OFF only the trigger does it.
import { describe, expect, it } from 'vitest';
import { deleteStatements, MEMBER_TABLES } from '../account/tables';
import { ACCOUNTS_MIGRATIONS, accountHarness, seedFullMember } from '../account/test-kit';
import { openTestD1 } from '../test-d1';

describe('queue_tester and the member delete', () => {
  it.each([false, true])('the delete leaves no tester row, and clears added_by, with foreign keys %s', async (foreignKeys) => {
    const h = accountHarness({ foreignKeys });
    await seedFullMember(h.db, 1_000_000);
    await h.db.prepare("INSERT INTO queue_tester (member_id, added_at, added_by) VALUES ('n1', 1, 'm1')").run();
    const all = async () => (await h.db.prepare('SELECT member_id, added_by FROM queue_tester ORDER BY member_id').all<{ member_id: string; added_by: string | null }>()).results;
    // Before the delete: m1 is a tester, and m1 added n1. Nothing below may pass unless the delete itself clears both.
    expect((await all()).map((r) => r.member_id)).toEqual(['m1', 'n1']);
    expect((await all()).find((r) => r.member_id === 'n1')?.added_by).toBe('m1');
    for (const s of deleteStatements()) await (s.bindsMember ? h.db.prepare(s.sql).bind('m1') : h.db.prepare(s.sql)).run();
    // After it: m1's own row is gone, and the row m1 added stays with added_by cleared.
    expect(await all()).toEqual([{ member_id: 'n1', added_by: null }]);
  });
  it('is not in the delete map: the map\'s length is what the cron budget pinned', () => {
    expect(MEMBER_TABLES.map((t) => t.table)).not.toContain('queue_tester');
    expect(deleteStatements().length).toBe(19);   // a literal: delete.test.ts pins the same 19
  });
});

// GH-2234 F15: the trigger is what clears the row when foreign keys are off, and a later migration that REBUILDS `member` (a new table
// renamed over the old) drops every trigger on it without a word. So the check reads the schema after ALL the accounts migrations ran.
describe('the queue_tester_member_gone trigger survives every accounts migration', () => {
  it('exists on `member`, AFTER DELETE, and clears both the row and added_by', () => {
    const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const rows = (db.raw.prepare("SELECT tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND name = 'queue_tester_member_gone'").all() as { tbl_name: string; sql: string }[]);
    expect(rows, 'the trigger is gone: a migration rebuilt `member`, or 0008 lost it').toHaveLength(1);
    expect(rows[0]?.tbl_name).toBe('member');
    expect(rows[0]?.sql).toMatch(/AFTER DELETE ON member/);
    expect(rows[0]?.sql).toMatch(/DELETE FROM queue_tester WHERE member_id = OLD\.id/);
    expect(rows[0]?.sql).toMatch(/UPDATE queue_tester SET added_by = NULL WHERE added_by = OLD\.id/);
  });
});
