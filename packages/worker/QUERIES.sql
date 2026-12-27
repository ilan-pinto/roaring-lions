-- #559 M-3: raw events are read through the `events_all` view (migration 0005):
-- the legacy `events` rows plus `event_batch` rows expanded one event each.
-- Ready-made telemetry queries (WP-T1). Run one against the live database with:
--   npx wrangler d1 execute roaring-lions-telemetry --remote --file packages/worker/QUERIES.sql
-- or paste a single query into --command "...". Every query skips sandbox traffic (dev = 0).
-- Durations are in ticks at 20 Hz: 1200 ticks = 1 minute.
-- This is an alternative route to the same numbers as the /stats page, not a
-- stand-in for a closed one -- /stats is behind a password login (STATS_PASSWORD).

-- @players_per_day
SELECT date(t / 1000, 'unixepoch') AS day, COUNT(DISTINCT player) AS players
FROM events_all WHERE dev = 0
GROUP BY day ORDER BY day;

-- @results_by_mission
SELECT mission, json_extract(payload, '$.result') AS result, COUNT(*) AS runs
FROM events_all WHERE dev = 0 AND type = 'mission_end'
GROUP BY mission, result ORDER BY mission, result;

-- @median_win_minutes
-- Compare against each mission's target_minutes (data/missions/<id>.json, or
-- MISSION_TARGET_MINUTES in packages/worker/src/campaign-order.ts).
WITH wins AS (
  SELECT mission,
         json_extract(payload, '$.tick') / 1200.0 AS minutes,
         ROW_NUMBER() OVER (PARTITION BY mission ORDER BY json_extract(payload, '$.tick')) AS rn,
         COUNT(*) OVER (PARTITION BY mission) AS n
  FROM events_all
  WHERE dev = 0 AND type = 'mission_end' AND json_extract(payload, '$.result') = 'victory'
)
SELECT mission, MAX(n) AS wins, ROUND(AVG(minutes), 1) AS median_minutes
FROM wins WHERE rn IN ((n + 1) / 2, (n + 2) / 2)
GROUP BY mission ORDER BY mission;

-- @loss_causes
SELECT mission, json_extract(payload, '$.cause') AS cause, COUNT(*) AS losses
FROM events_all WHERE dev = 0 AND type = 'mission_end' AND json_extract(payload, '$.result') = 'defeat'
GROUP BY mission, cause ORDER BY losses DESC;

-- @tutorial_funnel
-- GH-345 cut the tutorial from 14 beats to 9 and began sending the beat id.
-- Rows with a NULL id are the old 14-step funnel: read them by step index only
-- (index 0 = take_command ... 13 = command_groups; the list is
-- LEGACY_TUTORIAL_STEP_IDS in src/tutorial-funnel.ts). Never add the two up.
SELECT json_extract(payload, '$.id') AS beat, json_extract(payload, '$.step') AS step,
       json_extract(payload, '$.steps') AS steps, COUNT(DISTINCT player) AS players
FROM events_all WHERE dev = 0 AND type = 'tutorial_step'
GROUP BY beat, step, steps ORDER BY beat IS NULL, step;

-- @testers
SELECT tester, COUNT(DISTINCT session) AS sessions,
       SUM(CASE WHEN type = 'heartbeat' THEN 1 ELSE 0 END) AS minutes_played,
       datetime(MAX(t) / 1000, 'unixepoch') AS last_seen
FROM events_all WHERE tester IS NOT NULL
GROUP BY tester ORDER BY last_seen DESC;

-- @feedback (GH-464): open notes per status and kind. Read-only, like every
-- query above. The kill switch is NOT in this file on purpose (the file is run
-- whole); its one-line command is in migrations/0003_feedback.sql.
SELECT status, category, COUNT(*) AS notes,
       SUM(shot_bytes IS NOT NULL) AS with_picture, SUM(replay_bytes IS NOT NULL) AS with_replay,
       SUM(COALESCE(shot_bytes, 0) + COALESCE(replay_bytes, 0)) AS attachment_bytes,
       datetime(MAX(received_at) / 1000, 'unixepoch') AS latest
FROM feedback GROUP BY status, category ORDER BY status, notes DESC;

-- GH-254: rebuild the accounts summary from raw events. Terminal -- run once,
-- by hand, only if 0002_accounts.sql was applied to a database that already
-- held `account` events (i.e. the migration landed after the Worker started
-- receiving them). Not part of normal ingest, which upserts `accounts`
-- itself on every request; this is the recovery path for the gap before that.
INSERT OR REPLACE INTO accounts (player, t, credits, earned, unlocks, tiers, tester, dev)
SELECT e.player, e.t, json_extract(e.payload, '$.credits'), json_extract(e.payload, '$.earned'),
       json_extract(e.payload, '$.unlocks'), json_extract(e.payload, '$.tiers'), e.tester, e.dev
FROM events_all e
WHERE e.type = 'account'
  AND e.t = (SELECT MAX(t) FROM events_all x WHERE x.type = 'account' AND x.player = e.player);

-- N1b: desyncs, newest first (network design §3.4).
SELECT code, tick, hash_a, hash_b, frame_count, datetime(created_at / 1000, 'unixepoch') AS at
FROM match_desync ORDER BY created_at DESC LIMIT 50;

-- Snapshot S3: snapshot uploads the two seats disagreed on, newest first (net sim snapshot design §5.2).
-- kind 'sha' = the seats' inflated bytes differ; 'digest' = same bytes, header digest differs from the agreed one.
SELECT code, tick, kind, sha_a, sha_b, digest, datetime(created_at / 1000, 'unixepoch') AS at
FROM match_snap_mismatch ORDER BY created_at DESC LIMIT 50;

-- GH-3004: whether /api/events is holding telemetry back because the database was at or past its line (DB_FULL_BYTES,
-- ingest.ts): the kept state (the value 'full') and when it was set, then the day rows of the last two days with the size
-- D1 reported, in bytes. A day row of 1 is a test of the size that read none, or failed; that day stayed closed.
-- /stats shows the same under its controls.
SELECT value, datetime(updated_at / 1000, 'unixepoch') AS since FROM flags WHERE name = 'telemetry';
SELECT date(day * 86400, 'unixepoch') AS on_day, n AS database_bytes FROM rate_day WHERE scope = 'ingest-full' ORDER BY day DESC;

-- GH-3004: what holds the room, when the state above is kept: stored telemetry by day, largest first. The daily purge
-- removes a day 180 days on. Until a day's test reads a size under the line, one flush a day is stored and tests it.
SELECT date(received_at / 1000, 'unixepoch') AS on_day, COUNT(*) AS requests, COUNT(DISTINCT player) AS players, SUM(LENGTH(events)) AS characters
FROM event_batch GROUP BY 1 ORDER BY characters DESC LIMIT 20;

-- GH-3004: reopen telemetry by hand, after room was made (or the line was raised): clear the kept state and the day rows.
-- Without these two, room made by hand is first seen by the next day's test. With them the next flush is stored as
-- usual, and if its write still reads a size at or past the line the state is set again.
-- DELETE FROM flags WHERE name = 'telemetry';
-- DELETE FROM rate_day WHERE scope = 'ingest-full';

-- GH-3004: today's day budgets for /api/events (an address and a player 600, everyone 5,000). A flush counts once for
-- each started 16 KiB it stores, so a count can stop short of its cap.
SELECT scope, COUNT(*) AS keys, MAX(n) AS highest, SUM(n) AS total FROM rate_day
WHERE scope IN ('ingest-ip', 'ingest-player', 'ingest-all') AND day = CAST(strftime('%s', 'now') AS INTEGER) / 86400 GROUP BY scope;
