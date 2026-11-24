-- GH-1680 C1 (the approved design, issue comment 7070351217, section 1; the lead's ruling 7073858486 adds the 'reset'
-- kind). Applied to production by the LEAD himself, never by an agent:
--   npx wrangler d1 migrations apply roaring-lions-accounts --remote
-- It must be applied BEFORE this code reaches production: export and delete read both tables through MEMBER_TABLES.
-- Two new tables and nothing else: no existing table is touched, so there is no rebuild (unlike 0002 and 0004).
-- INERT at C1: account/credit.ts's creditWrite is the one writer and no route calls it yet.

-- The brigade credits. One row, so a spend is one row written; the journal below is the history. A member with no row
-- has never been migrated (the lazy seed and the claim seed of section 4 create it, through creditWrite).
CREATE TABLE brigade_state (
  member_id     TEXT PRIMARY KEY REFERENCES member (id) ON DELETE CASCADE,
  balance       INTEGER NOT NULL DEFAULT 0 CHECK (balance BETWEEN 0 AND 10000000),   -- a stale write sets -1 (the guard)
  earned_total  INTEGER NOT NULL DEFAULT 0,  -- every earned credit ever; never decremented
  paid          TEXT NOT NULL,           -- JSON: the best each mission has ever paid, the lifetime record
  campaign_paid TEXT NOT NULL,           -- JSON: the best each mission has paid in THIS campaign; new-campaign clears it
  unlocks       TEXT NOT NULL,           -- JSON: unit ids opened by purchase
  upgrades      TEXT NOT NULL,           -- JSON: per unit type, the tier reached on each track
  picks         TEXT NOT NULL,           -- JSON: per unit and branched track, the branch held (GH-1384)
  legacy        TEXT NOT NULL,           -- JSON: per unit and branched track, a pre-branching tier's marker (GH-1384)
  revision      INTEGER NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL
);

-- Append-only. brigade_state.balance = SUM(delta) for the member, always (test C-1, the twin of A2-8).
-- `nonce` is a second idempotency key that is never swept (account_op is swept after 30 days): a grant's is its
-- mission/start id, the migrate row's is 'migrate', the branch-open settle's is 'branches'. Spends and admin rows carry
-- NULL, and SQLite counts every NULL as distinct, so the UNIQUE below never refuses one of them.
CREATE TABLE credit_journal (
  id            INTEGER PRIMARY KEY,
  member_id     TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  at            INTEGER NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('grant', 'spend', 'refund', 'migrate', 'admin', 'reset')),
  delta         INTEGER NOT NULL,
  detail        TEXT NOT NULL,           -- JSON: missionId, unitId, track, tier, couponId, cut; admin: mode, reason, by
  op_id         TEXT NOT NULL,
  nonce         TEXT,
  UNIQUE (member_id, nonce)              -- a second grant for one mission/start, or a second migrate, is refused
);
CREATE INDEX credit_journal_member ON credit_journal (member_id, id);
