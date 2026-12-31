-- GH-3004: stored daily totals for /stats, so long ranges read small stored totals.
-- Apply to production BEFORE merge, from the branch worktree:
--   npx wrangler d1 migrations apply roaring-lions-telemetry --remote
--
-- `stat_day`: one row a kind, a name and a UTC day of receipt, over everyone (dev traffic left out). `totals` is a JSON object of
-- counts whose keys the Worker knows (stat-day.ts): no string an event sends is stored, but a crash's hash of eight hex digits.
-- No row and no key names a player, a session or a tester, and nothing tells tester traffic from the rest.
CREATE TABLE stat_day (
  kind TEXT NOT NULL,                -- play, missions, starts, ends, health, crashes
  name TEXT NOT NULL,                -- the mission (missions, starts, ends), else empty
  day INTEGER NOT NULL,              -- floor(received_at / 86,400,000)
  totals TEXT NOT NULL,
  PRIMARY KEY (kind, name, day)
) WITHOUT ROWID;
CREATE INDEX stat_day_day ON stat_day (day);  -- the retention delete

-- One row: how far the totals have read each table, by id. It moves in the same batch as the totals it stands for.
CREATE TABLE stat_cursor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  events_id INTEGER NOT NULL,        -- the last `events` row totalled (the legacy per-event table, read first)
  batch_id INTEGER NOT NULL,         -- the last `event_batch` row totalled
  through INTEGER NOT NULL,          -- received_at of the last row totalled
  rev INTEGER NOT NULL               -- one more on every move; a write names the one it read
);
INSERT INTO stat_cursor (id, events_id, batch_id, through, rev) VALUES (1, 0, 0, 0, 0);
