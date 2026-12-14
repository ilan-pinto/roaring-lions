-- GH-687 slice 1 (casual queue design 2026-12-14, section 7 item 5 B). Applied to production by the LEAD himself, never by an agent:
--   npx wrangler d1 migrations apply roaring-lions-accounts --remote
-- It must be applied BEFORE this code reaches production: the upgrade's eligibility statement reads queue_tester, and a missing
-- table makes that read throw, which refuses every join (fail closed). The table is NOT in MEMBER_TABLES (account/tables.ts): the
-- trigger below clears it on a member's delete, and account/tables.ts's TRIGGER_CLEARED_TABLES exports it (without `added_by`).
-- One new table and nothing else: no existing table is touched, so there is no rebuild. (queue_lock is slice 4; admin_action's
-- CHECK gains 'tester' with the admin UI in slice 2.)

-- The tester allow-list: while flags.casual reads 'testers' (or 'open', which slice 1 reads as 'testers'), only these members
-- may queue. Written by the lead or an admin from /stats/members (slice 2); never by a client value. A row goes with its member.
CREATE TABLE queue_tester (
  member_id TEXT PRIMARY KEY REFERENCES member (id) ON DELETE CASCADE,
  added_at  INTEGER NOT NULL,
  added_by  TEXT REFERENCES member (id) ON DELETE SET NULL
);

-- A member's delete clears the row by a TRIGGER as well as by the foreign key, in either foreign-key mode, and costs the account
-- delete no statement of its own: the cron deletes up to 40 members in one batch and its budget test pins 49 of the 50 statements an
-- invocation may spend, so a table in the delete map (account/tables.ts) would make it 50. `added_by` goes NULL as the key says.
CREATE TRIGGER queue_tester_member_gone AFTER DELETE ON member
BEGIN
  DELETE FROM queue_tester WHERE member_id = OLD.id;
  UPDATE queue_tester SET added_by = NULL WHERE added_by = OLD.id;
END;
