-- GH-2877 (casual queue design 2026-12-14, slice 4: sections 7 item 3 and 9). Applied to production by the LEAD himself, never by an agent,
-- BEFORE this code reaches production (data/release/deploy-steps.json lists the step):
--   npx wrangler d1 migrations apply roaring-lions-accounts --remote
-- Dry-run it with --local first. It must be applied first: the upgrade's eligibility statement reads queue_lock, and a missing table makes
-- that read throw, which refuses every join (fail closed).
-- 1. queue_lock: an identity lock, keyed on HMAC-SHA256(QUEUE_LOCK_PEPPER, "qlock:" + provider + ":" + subject), 16 bytes, base64url (22
--    characters). It has NO column that references member, and it is NOT in MEMBER_TABLES (account/tables.ts) and has no delete trigger: a
--    member's deletion leaves the lock until `until`, which is the point (a deleted and re-made account keeps its lock). The retention pass
--    of the daily cron drops an expired row. `journal_id` is always NULL and means nothing: the journal row belongs to the member and goes with the account
--    (MEMBER_TABLES), and admin_action's rowid can be reused after that, so a stored id would point at some other row. No foreign key, on purpose.
-- 2. admin_action is rebuilt so its CHECKs widen: action gains 'tester' (slice 2's allow-list edits, so the rebuild happens once) and 'lock';
--    mode gains 'add', 'remove', 'lock', 'unlock'. SQLite cannot widen a CHECK in place, so it is rebuilt exactly as 0004 rebuilt
--    coin_journal: defer_foreign_keys (checked at commit), every row copied with its id, drop, rename, re-index. Nothing references admin_action.
PRAGMA defer_foreign_keys = true;

CREATE TABLE queue_lock (
  lock_key   TEXT PRIMARY KEY CHECK (length(lock_key) = 22),
  until      INTEGER NOT NULL,
  made_at    INTEGER NOT NULL,
  journal_id INTEGER
);
CREATE INDEX queue_lock_until ON queue_lock (until);

CREATE TABLE admin_action_new (
  id            INTEGER PRIMARY KEY,
  at            INTEGER NOT NULL,
  admin_id      TEXT REFERENCES member (id) ON DELETE SET NULL,
  member_id     TEXT REFERENCES member (id) ON DELETE CASCADE,
  action        TEXT NOT NULL CHECK (action IN ('coins', 'credits', 'switch', 'view', 'tester', 'lock')),
  mode          TEXT CHECK (mode IN ('grant', 'deduct', 'set', 'add', 'remove', 'lock', 'unlock')),
  delta         INTEGER,
  before        INTEGER,
  after         INTEGER,
  reason        TEXT,
  op_id         TEXT
);
INSERT INTO admin_action_new (id, at, admin_id, member_id, action, mode, delta, before, after, reason, op_id)
  SELECT id, at, admin_id, member_id, action, mode, delta, before, after, reason, op_id FROM admin_action;
DROP TABLE admin_action;
ALTER TABLE admin_action_new RENAME TO admin_action;
CREATE INDEX admin_action_member ON admin_action (member_id, id);
CREATE INDEX admin_action_at ON admin_action (at);
