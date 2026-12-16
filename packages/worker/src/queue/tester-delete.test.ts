// GH-687 slice 1: `queue_tester` is cleared by the member delete in BOTH foreign-key modes, with no statement of its own in the delete
// map (the cron's budget test pins 49 of 50, so a table there would make 50). With foreign keys OFF only the trigger does it.
import { describe, expect, it } from 'vitest';
import { deleteStatements, MEMBER_TABLES } from '../account/tables';
import { accountHarness, seedFullMember } from '../account/test-kit';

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
