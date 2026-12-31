# Shell, UI, i18n, telemetry and browser harnesses

Moved verbatim from `CLAUDE.md` (origin/main `f946bb16`, 2026-10-25) when that file was slimmed to its rules.
The rules distilled from these passages stay in `CLAUDE.md`; this file keeps the measurements, history,
reasoning and superseded statements behind them, unedited. Nothing here has been pruned yet.

<!-- CLAUDE.md lines 208-300, section "Dev instruments" -->

- **Hosting and telemetry (WP-T1).** The playable build deploys to Cloudflare Workers from
  `main` (`wrangler.jsonc`; GitHub Pages retired when the repo went private). The game sends
  anonymous events to `/api/events` ONLY from a production build on a real host, or with
  `?telemetry` -- never from `pnpm dev`, tests or CI, because `pnpm ui:routes` fails on any
  console error. `?tester=<name>` labels a tester, `?notrack` opts out (persisted). Results
  are read from the terminal with `packages/worker/QUERIES.sql` (`npx wrangler d1 execute roaring-lions-telemetry --remote --file ...`), still available as an alternative; `/stats` is behind a password set with `npx wrangler secret put STATS_PASSWORD` -- make it long and random (e.g. `openssl rand -base64 24`), not a memorised phrase, since a captured session cookie hands over the signing key too -- and answers 403 until that secret is set. Spec: `docs/superpowers/specs/2026-09-24-telemetry-design.md`.
- **When a report is sent (GH-3129).** Events queue in `telemetry/sender.ts` and leave in requests of at most 50. The page's 30 s
  interval sends only when something is DUE (`Sender.due`, through `flushWhenDue`): an event of any type but `heartbeat` and
  `perf_sample` (`WAITING_TYPES`), or a waiting one that has sat `HOLD_MS` (five minutes). Those two types carry no news, so they ride
  with the next send. Every other flush sends whatever is queued: a mission's end, a crash, `pagehide` (which also ends the mission),
  and `visibilitychange` to hidden (which does not: a phone that discards a background tab fires no `pagehide`). Play time is not
  touched: an event keeps its own `t`, and the Worker adds 60 s for every heartbeat in a request however many arrive together.
  `requests-per-mission.test.ts` pins the count for a scripted seven-minute win, 10 requests before and 5 after, on the same events.
  A page that dies with no signal (a browser crash) loses what waits: at most six heartbeats, where it was one. So does a request
  that is lost or refused: it now carries up to six. A browser with no `sendBeacon` sends its hidden and closing flushes by fetch.
- **When the server has enough for the day (GH-3129).** `POST /api/events` answers a request the address's day count or the count for
  all refused with the same 204 and no body, plus `retry-after`: the whole seconds to the next UTC day. Every other refusal (the
  player's own day count, the per-minute limiter, a bad origin, a malformed body, a database error) keeps the bare 204: the request
  names its player, so the answer must not differ by that player's day. The page reads that one header from every `fetch` answer
  (`browserTransport`'s `heed`) into `telemetry/send-rest.ts`: while the rest lasts, the gate in `reportLine` drops an event at `push`
  and a flush of any kind empties the queue and sends nothing. Nothing is shown and nothing is stored: the rest lives in memory, so a
  reload sends its first report and is told again. One to nine digits of whole seconds are heeded, cut to a day; `0` and anything else is no rest. An older
  page never reads the answer and an older server never sends the header, so both pairings behave as before. `reportLine` is the one
  wiring of queue, gate and interval, shared by `initTelemetry` and the tests; `Telemetry.ids()` does not read the rest.
- **Field signal (GH-1410): `client_error`, `perf_sample`, `boot`.** Three more event types on the SAME sender, schema
  (`data/schemas/telemetry_event.schema.json` and its twin `packages/data/src/telemetry.ts`, pinned by `telemetry.test.ts`)
  and switch, so they leave only where the others do and stop wherever the others stop (dev, tests, CI, GPC, DNT,
  `?notrack`). `telemetry/errors.ts` describes an error as its class name, a SCRUBBED one-line message (URLs, emails, quoted
  literals, query strings, IPv4/IPv6 addresses, paths with or without a drive letter, dotted and long tokens, phone-like and long numbers
  replaced; printable ASCII; 120 characters; heuristic, so crash text can still hold fragments of game data) and an FNV-1a hash of the stack's FUNCTION NAMES; the
  listeners are installed in `initTelemetry` only past the off switch, observe only, and are capped per session (10) and per
  crash (3). `perf_sample` closes every 120 s of a visible mission with at least 300 frames (`telemetry/perf.ts`: p50, p95, p99
  of the rAF interval, a stall over 1 s dropped) with the unit count, the preset, the backend and the GPU name
  (`feedback/gpu.ts`, read lazily) reduced to its FAMILY by `gpuFamily` (`@lions/data`) inside `createTelemetry`, so a raw renderer string, with its PCI id and driver build, never reaches an event. `boot` is the time from navigation start to the second animation frame after
  `initTelemetry`, once a page load. No event stores an IP, an email or a user agent. The Settings > Privacy checkbox
  (`reportsSwitch`) is the stored opt-out (`lions.telemetry.optout`, the key `?notrack` writes) inverted, and the sink
  (`gatedSink`) reads it before every push and flush and empties the queue when it is set: turning it off applies at once,
  turning it back on applies after a reload. The opt-out is also held in MEMORY for the page (`optedOutNow`), so with site data blocked, or a write that
  throws, "off" still holds; and `Telemetry.ids()` answers null once it is set, so a feedback note then carries no id. `/stats` shows the result as "Field health" (`/stats/api/health`,
  `worker/src/field-health.ts`): the crash-free session rate, the commonest crashes by hash, frame percentiles by GPU family
  (`gpuFamily`) and the median start-up. The privacy page's lines for these were approved by the lead on 15 Nov. **Retention (the lead's ruling):**
  everything held about an ID is deleted about 180 days after it was last SEEN. The daily cron (`scheduled` in `index.ts`) runs
  `purgeEvents` (raw `event_batch` rows by `received_at`: three slices of `INGEST_DAY.global` = 5,000, so a run clears more than a
  full day of ingest; the old 2,000 a day fell behind), `purgePlayers` (a `players` row by `last_seen`, with its `accounts` row in the
  same batch, plus any orphan `accounts` row by its own `t`; strict `<`, so a row at exactly 180 days is kept) and `purgeRateDays`.
  **GH-1417 (lead, 27 Nov): the cron is two passes on alternate UTC days (`cron.ts`, `passOf`).** ODD days run the retention pass: the privacy trim
  (`purgePrivacyRequests`, at most 2 statements) plus the DAILY SET. EVEN days run the main pass: the DAILY SET plus the
  sweeps nothing promises daily (desync and snapshot evidence, the idle-member sweep, the tombstone reconcile). The DAILY SET runs on BOTH, so every
  delete the public /privacy page promises daily still runs every day (the day counters and the daily IP hash, "deleted after two days"; "credits
  earned today"; sessions and the 30-day request log; the ID clean-up; the view log; the feedback purge): `cron-budget.test.ts` pins each as running on
  both day kinds, and `cron-trigger.test.ts` pins `wrangler.jsonc`'s trigger as exactly one daily cron. Same one trigger, no `wrangler.jsonc` change, no limit
  raised; each pass is metered alone, strictly under 50 (main 49, retention 27 with GH-2877's expired identity locks; a chat report's lines are cleared by the daily scrub and add nothing, GH-2249). What is halved is only the unbounded
  desync and snapshot deletes, the idle-member sweep (20 a run) and the tombstone reconcile (2 pages of 1,000 keys a run, at most 180 live tombstones acted on, GH-2310); `cron.ts`'s header has the numbers.
  A new promised-daily delete goes in `runCronPass`'s daily set and in `PROMISED` in `cron-budget.test.ts`.
  Each is a few big `DELETE ... LIMIT` statements, never a loop of small ones: the Free plan allows 50 D1 queries per invocation and
  `purge.test.ts` counts them. **The whole run is held under the 50 (GH-1432), counted PER STATEMENT, as a deliberate conservative
  POLICY, stricter than the platform:** D1's limits page counts a `db.batch()` call as ONE query, not one per statement (the PM's
  reading, PR 1518). `cron-budget.test.ts` nevertheless meters BOTH databases per statement on purpose (every statement of a batch is a query; the 51st throws; `calls`, a batch as one, is the platform's count), seeds a worst-case backlog for every sweep and
  runs `scheduled()` until nothing is left, none of the runs reaching 50 (the dearest, a sign-in racing the member delete, costs 49; a
  realistic day 42, its last live tombstone left for the next run's 40; a quiet day is pinned at exactly 20 statements in 12 calls). The shares: `purgeExpired` 6 (two slices of 500 notes,
  three statements each), events 4, players 7, desync, snapshot and rate-day 3, admin views 1, and the account cron (`accountCron`) 28:
  the expiry batch 5, the idle select 1, two tombstone pages (`RECONCILE_PAGES`: 3 until GH-1680 C1, when the credits tables took the
  member delete from 17 to 19 statements and the lead ruled, 22 Nov, that the third page pays for them), ONE guarded delete batch of 19 statements for every member the run
  deletes (up to 40: 20 idle, the rest from tombstones; `deleteDueStatements`, a `due` CTE, so a raced member is spared whole and
  nobody else), and one survivor select when a guard held = 49. The tombstone scan is resumable through a KV cursor
  (`RECONCILE_CURSOR_KEY`), which moves past a page only once every member queued from it is settled (in a batch that committed, or
  recorded as failing). **Add a sweep and you add its share to that sum, or the test reads red.** **The one-member fallback (GH-1530):**
  the one batch is one transaction, so a member whose rows make it fail would hold the other 39, run after run. `reconcile:batchfail`
  (KV, 7-day TTL, not under `tomb:`) counts consecutive failed shared batches and is deleted when one commits; at
  `BATCH_FAIL_THRESHOLD` (2) the runs BISECT the episode's SUSPECTS (`reconcile:suspects`: the shared batch whose failure opened the
  episode, written when the counter leaves 0, cleared with it; GH-2275): each tries the older half of the suspects still queued as one
  batch. A half that fails becomes the suspects; a half that commits is deleted and the rest stay suspects; a suspect tried alone that
  fails is recorded. Every bisection run re-puts the counter, whose 7-day TTL a bisection outlasts. A half costs the same 19 statements
  as the shared batch, so the account share and the 49 are unchanged (the fallback is KV calls only). A member whose own delete fails is recorded in `reconcile:failing` (`{ idHash: day }`), left out of every batch for
  `FAILING_HOLD_DAYS` (7) and then retried alone, never in the shared batch again; the counter clears, so the next run deletes everyone
  else. When every suspect has committed, the failure has passed: the counter drops to one under the threshold and the shared batch is
  tried again; with no suspect left queued (a transient episode passed, or the route deleted them), the queue becomes the suspects. The retry is queued FROM THE RECORD (the entry recorded longest ago whose hold is over, one a run, its guard day its tombstone's),
  so it comes every 7 days whether or not the scan finds the member again; recording settles its page, and on a listing that does not
  wrap within the hold the scan would not (PR 1540 delta review: at two pages of 90 a run, above about 5,400 tombstones a wrap takes more than 30 days; 8,100 at three). Entering the fallback by mistake costs little: every half commits, and the run after the last tries the shared batch again (a transient
  failure costs one run of one member). Every run throws while `reconcile:failing` holds ANY entry, whether or not that run found the
  member (a recorded tombstone-path member is settled, so the cursor moves past its page), so `scheduled()` stays red while a deletion
  is stuck; recording or re-recording a member also re-puts its tombstone with the same value and a fresh `TOMB_TTL_S`, so a deletion
  that keeps failing is not dropped when its tombstone would expire (an idle member's is skipped: the idle path wrote it that run). An
  entry leaves the record when its member's delete commits, when its member row is gone (the route deleted it) or signed in after its
  tombstone (a cancelled deletion, also when the scan prunes that tombstone in the same run). An entry whose member exists and whose
  tombstone is readable and not older than its last sign-in is confirmed OWED and never ages out, so a stuck deletion stays red until it
  is finished or no longer owed; a MISSING or unreadable tombstone keeps the entry red too, but for 30 days only, since nothing then says
  the deletion is still owed (a cancelled one's tombstone is pruned as well). A KV error reading it keeps the entry and ages nothing. The
  existence check rides the idle select (a `UNION ALL` over `id_hash IN (...)`, only when the record is not empty), so it adds no D1
  statement and the 49 stands; the retry it queues replaces that run's shared batch with one 19-statement batch, so it adds none either
  (metered: 40 in the week-later run of `cron-budget.test.ts`). The 40-entry cap (newest kept) applies when the record is read as well as
  written; past 40 stuck members the oldest entry leaves the record, its tombstone stays, and the scan finds it again. The re-put writes
  only the tombstone the member was queued by, so a newer one from the route is never overwritten; KV has no conditional put, so a
  route `dropCancelled` landing between the re-put's get and put can still bring back a cancelled tombstone until the next scan prunes
  it, the same class as GH-1534. A
  `db.batch` that resolved counts as committed even if the survivor tidy-up then throws (no counter rise, no record). A tombstone that
  does not parse to a numeric day is skipped, logged and counted by BOTH the scan and the survivor step; on the scan it also fails the
  run (its member is live, so the deletion is owed), without pinning the page. **Starvation (GH-1530's known limit, closed by GH-2275).** Oldest
  first over the whole queue let an idle member always sort first (its guard day is the cutoff, older than any tombstone-path day), so
  while idle members kept arriving a stuck tombstone-path member was never tried alone. Now only the episode's suspects are bisected,
  and later arrivals wait for the episode to end. **The bound, in days (the Opus review's S2 and its re-review).** The account cron runs on the MAIN pass
  only, every other UTC day, and a tombstone lives 90 days (`TOMB_TTL_S`). For ONE stuck member, `FALLBACK_BOUND_RUNS` is 11: two
  failed shared batches, each perhaps after a retry (4 runs), then 7 bisection runs for 40 suspects (40, 20, 10, 5, 3, 2, 1, 1: a
  3-member half goes 2 then 1, so the member at place 1 is tried alone after the one at place 0), which no retry interrupts while
  anyone else is queued. That is 22 days. `sweep.test.ts` tries the stuck member at all 40 places with a retry due every run; the worst
  is place 1, recorded on run 10 exactly, so the bound is tight. Compound cases, from the first failure, as runs and days:
  a transient failure that passes, then a stuck member: at most 10 runs for the transient episode (two failures, a retry before each, 6
  halvings that all commit), then 9 (a retry, the failed shared batch at the threshold, 7 halvings), so 19 runs, 38 days (13 runs
  measured, over the arrival points the probe tried); `k` stuck members in one batch: recording one leaves the counter at one under
  the threshold, so each further one costs at most 9 runs: 11 + 9(k - 1), so 20 runs (40 days) for 2, 29 (58) for 3, 38 (76) for 4, 47
  (94) for 5 (measured, a retry due every run: 34, 48 and 64 days for 2, 3 and 4; 40 stuck with no retry: 512 days). Before the
  re-review the counter fell to 0 on recording and retries took every other run, so with 3 or more stuck in one batch the last ones'
  tombstones expired at day 90 before they were tried alone and the deletion was dropped. **No bound in runs holds for every count**:
  each stuck member needs a run alone, so 40 need 80 days at the least. So every deletion still owed after a run (a queued member whose
  delete did not commit, a recorded member confirmed owed) has its tombstone re-put each run, fresh 90 days, read again just before
  the put and written back as read (a dropped one stays dropped, a newer one keeps its value); a healthy run writes none, and a degraded run
  at most 120 KV puts here (the queue, the overflow and the owed record, 40 each), no D1 statement. `sweep.test.ts` runs 2, 3, 4 and 40 stuck among 40 against a KV that expires keys and checks
  that no owed tombstone is missing on any run. **The scan's reach (the re-review's B1, GH-2310).** The cursor used to
  wait on a page while any member queued from it was unsettled, and suspects and the members waiting on an episode are unsettled for
  as long as it lasts: 8 stuck among 40 on page 1 held it there for 110 days, so a healthy owed member behind 300 dead tombstones was
  never queued and its tombstone expired on day 90. Now a member queued from the scan whose delete did not commit, and who is not
  recorded, is CARRIED (`reconcile:carry`, at most 40 hashes, 7-day TTL, loud if malformed) and re-queued next run through the idle
  select's existence check (the record's 40 and the carry's 40 beside its 2 binds: 82, under 100; still one statement), judged as the
  scan judges a tombstone (gone, cancelled and pruned, or owed); its page is passed. And a scan whose queue is full reads on: a member
  it has no room for has its tombstone re-put as read and its page passed, so the listing comes back to it at the next wrap (inside
  its 90 days up to the wrap limit below); a refresh whose put fails keeps the page, which is re-read next run; those
  refreshes do NOT count toward the run's 40 (the next review's B1a: counted, a page with more than 40 owed members behind a full queue
  had the same first 40 refreshed every run, and the rest expired on day 90). And every RECORDED member settles its page, held or past
  its hold, and so does every member the IDLE path found (B1b: the record queues its retry and refreshes its tombstone, the idle select
  finds it again and rewrites its tombstone, so neither needs the cursor; settling only the held ones left a recorded member past its
  hold pinning page 1, and a healthy member arriving later down the listing expired). So the cursor waits on a page only for a member
  queued from the scan whose delete did not commit and that the carry's 40 could not take, and those pages are re-read, their owed
  tombstones refreshed, every run. **The premise, stated once:** no owed tombstone expires while its member row remains, on a listing
  the scan wraps inside 90 days. That limit is the one every owed tombstone has always rested on (PR 1540). A tombstone the scan
  has not reached yet, and that no record, carry or idle find refreshes, lives only if the listing wraps inside its 90 days.
  **The wrap limit, in days (GH-2310).** A listing page is 1,000 keys (`LIST_PAGE`, KV's most for one `list`; it was 90), and its
  select binds them as ONE JSON array (`id_hash IN (SELECT value FROM json_each(?1))`), so a page is still one D1 statement and
  `ACCOUNT_CRON_STATEMENTS` (49 at worst) is unchanged. The run's KV work is held where two pages of 90 held it: the scan acts on at
  most 180 LIVE tombstones a run (`SCAN_LIVE_MAX`: member row present, not already queued; a get each and at most one put or delete),
  and dead ones cost it nothing but the list. A page it stops on (that cap, or 40 queued or pruned) is MARKED: the cursor saved is the
  page's own start with the name of the last key judged on it (`{"from", "after"}` in `reconcile:cursor`), and the next run lists that
  page again and skips every key up to that name (KV lists in byte order; `tomb:` keys are hex). So the cursor passes what was acted
  on, with no second `list` and no D1 statement, and a key deleted or expired meanwhile changes nothing. (The PR's security review: a
  first version cut the page by listing it again for the keys before the stop, and that listing came back short whenever the scan had
  just pruned a key before the stop, or a key had just expired, so the page stayed pinned behind a full queue and 217 owed tombstones
  past the first 180 expired; `sweep.test.ts` keeps that world.) So a run
  passes two pages of 1,000 keys, or at least 40 live tombstones. **Bound:** with the cursor never waiting on a page, a wrap takes at
  most `keys / 2,000 + live / 40` runs, and it is inside 90 days while that is at most 45 (the main pass, every other day); with no
  live tombstones, 90,000 tombstones (it was 8,100 at any mix). A cursor waiting on a page slows the wrap further. `sweep.test.ts`'s wrap-limit test pins
  both sides: a healthy member at the end of a listing of 90,000 is deleted on day 88, and at 90,001 its tombstone expires on day 90
  with its row still there. A census of the live tombstone count against it is the lead's (production). The scan also passes over a
  recorded member `settleRecords` confirmed owed (GH-2310): the record queues its retry and refreshes it, so queued by the scan it only
  took the room, and with wide pages a healthy member sharing a page with 40 recorded ones was never queued. One the record's cap of 40 then pushes off
  (a 41st recorded, on a tie for the oldest day) is refreshed with the owed record and carried, since the scan no longer queues it. The premise is no
  longer checked one world at a time: `sweep.test.ts` checks it directly over a grid of 252 worlds (each at pages of 1,000 keys and of 90, GH-2310; 0, 1, 2, 8, 40, 41 and 60 stuck; first,
  spread or last on a three-page listing; a healthy arrival on day 0, 80 or 150; with and without stuck idle members; 300 days each),
  by the KV's own expiry clock before and after every run; on abf940d36 it found 2,137 broken. With 41 or more stuck, healthy members
  wait (more than 600 days at 60) but none is lost. Measured: B1a's world (8 stuck among 40, 45 more owed on page 1) deletes zX on day
  128; B1b's (zX arriving on day 120, 160 or 200) deletes it the day it arrives; the 8-stuck world on day 114, the idle one on day 106.
  **A refused cursor, and a revert (GH-2592).** A saved cursor KV will not take (a mark reuses its page's start cursor two days
  on) is dropped: the run lists from the start and overwrites or deletes the key, so it re-reads pages and skips none, and it still
  ends RED (a cursor refused every run would hold the scan near the start, past the wrap limit). Before this every run threw on that
  cursor until the key's 7-day expiry and passed no page. A tombstone the scan cannot read, or cannot prune, holds its page,
  as a failed refresh does. **Reverting the scan to a build before GH-2310 (PR 2579) needs one production step: delete
  `reconcile:cursor` from `ACCOUNT_TOMBSTONES`.** That older code has neither the fallback nor the mark: it hands a saved
  `{"from", "after"}` to `kv.list` as a cursor, and KV refuses it on every run for 7 days.
  **KV operations an invocation.** Cloudflare's KV limits page: 1,000 operations a Worker invocation, Free and Paid; its Workers limits
  page counts KV and D1 calls as subrequests to internal services, 1,000 an invocation on Free (fetch subrequests are a separate 50).
  Uncounted refreshes raised the worst run: the world `sweep.test.ts` builds (40 recorded, the queue full when the scan starts, a page
  of dead tombstones and then owed members past `SCAN_LIVE_MAX` for it to refresh, so it reads both pages and stops on the second, 20 stuck
  idle arrivals a run) makes 632 KV operations, under a bound of 838 summed term by term from the code (837 before GH-2592's refused-cursor list); with the main pass's 49 D1
  statements that is 681 measured and 887 at the bound, under 1,000 (no longer under
  half, which needed a cap on refreshes, and a cap is B1a). **KV writes a day.** The Free plan allows 1,000 KV writes a day,
  account-wide. The account cron runs on the main pass only (even UTC days), so a run's puts are its day's: 284 measured, 328 at the
  bound (one put a key a run), a third of 1,000; the routes' own writes (delete requests, `dropCancelled`) share the rest.
  **One write a key a run** (KV allows one a second): every tombstone the idle path writes, the scan refreshes or the record re-puts is in one set that the refresh skips; the
  meter checks every world for a key written twice (0ce0dd78c wrote a recorded idle member's tombstone twice). One suspect alone a
  run, the first GH-2275 cut, needed about 80 runs, 160 days, for one stuck member. A value in the fallback's keys that parses but is not
  what the cron writes (a counter that is not a positive integer, suspects that are not an array of strings, a record that is not an
  object of numbers, a carry longer than 40) reads as no state for that key and fails the run, so it is seen; the error names the key,
  never the value, which holds id hashes. And a recorded retry used to
  PRE-EMPT the shared batch every run, so about seven staggered stuck members could take every run: now a retry may not follow a retry
  while anyone else is queued (`reconcile:retried`, 7-day TTL), so the shared batch runs at least every other run and a retry can come
  up to a run later than its 7 days. A recorded member never rejoins the shared batch, and a failed or committed retry no longer clears
  or lowers the counter another stuck member is building. Pinned in `sweep.test.ts` (GH-2275: both cases, each red on dev before the
  change). KV only: `cron-budget.test.ts`'s per-run costs did not move (its GH-1530 world now takes nine runs where it took four, each
  at the cost of one shared batch). If the lead rules that a batch counts as one query, a degraded run could try every queued member
  alone in one run; that is a change to `accountCron` and to the pinned cost, not a constant.
- **The Settings footer names the build's short commit** (`Build <version> · <sha>`, `settings.buildCommit`;
  `shortCommit` in `build-commit.ts`). The commit is `__APP_COMMIT__`, fixed at BUILD time by
  `packages/app/vite.config.ts`'s `appCommit()`: `WORKERS_CI_COMMIT_SHA` (set by Cloudflare Workers Builds, so the
  deployed build has it with no git), then `GITHUB_SHA` (GitHub Actions), then `git rev-parse HEAD`. With none of
  them (no git, a tarball) the footer reads `dev`. It is the first 7 digits of the same full commit that the room's
  build id carries (`${version}+${commit}`), so `pnpm bot` against a deployed room can be matched to a checkout.
  Display only; never in a URL.
- **In-game feedback (GH-464) is a PUBLIC write endpoint**, open to every player in v1 by the
  lead's ruling. `POST /api/feedback` (multipart: `meta` JSON against
  `data/schemas/feedback.schema.json`, whose Worker twin is `packages/worker/src/feedback-meta.ts`;
  optional `shot`, WebP only, 64 KB, kept in D1's `feedback_picture`; optional `replay` JSON, bugs only, in `feedback_replay`) answers
  201 with a `FB-0042` reference (plus `dropped` when a picture was over 64 KB or the D1
  attachment budget is spent: the note lands, the attachment does not), and is capped, origin-checked and rate-limited per IP, session,
  player and globally. **The kill switch needs no app deploy**: the "Close feedback" button on
  `/stats/feedback` (a D1 `flags` row), or `npx wrangler secret put FEEDBACK_CLOSED`; either
  makes POST answer 410 and `GET /api/feedback` answer `{"open":false}`. Triage, the session
  timeline and the prefilled GitHub issue URL (never a token, never the tester's name or
  contact) live at `/stats/feedback`. A daily cron purges pictures, replays and contacts after
  180 days. Spec: `docs/superpowers/specs/2026-10-08-in-game-feedback-design.md`, section
  "Server contract as built".

- **The shell is on a router, and the screens are PATHS**
  (`packages/app/src/shell/router.ts`, Phase 1): `/` the menu, `/campaign` the
  map, `/brigade` the roster, `/free-play` the picker, `/free-play/<map id>` a
  sandbox, `/mission/<id>` a mission. **Every query URL in this file still
  works** — `?campaign`, `?brigade`, `?sandboxes`, `?sandbox=<map>`,
  `?mission=<id>` redirect onto those paths on boot and on click
  (`legacyRedirect`), keeping every bookmark, doc line and tool URL (the golden
  gate's `capture-protocol.ts` builds `?sandbox=`/`?mission=`) working — so the
  forms written throughout this file are read as written and land on the path.
  Flags ride along unchanged: `?sandbox=tel_marum&tunnel&sur` becomes
  `/free-play/tel_marum?tunnel&sur`. Two consequences worth knowing. **No screen
  spells a path**: `packages/app/src/shell/links.ts`'s `routes` is the only
  place one is written, and a same-origin anchor click is a soft navigation
  rather than a page load. And **a mission is left SOFTLY, like every other
  screen** — the HUD's leave button and the pause menu's Quit both call
  `req.navigate`, and `pnpm ui:routes` is what proves the realm survives it.
  (This file said the opposite until 2026-09-18: written during Task 1, when
  `bootBattlefield`'s disposer really was a no-op, and left standing after
  Task 2 landed the real teardown.)
- **The disposer contract, which the whole shell now rests on.** Every `show*`
  returns a `Disposer`, and the router calls it and then empties the stage —
  so **the stage's own children are the only thing the router removes**.
  Anything a screen mounts on `document.body` (the HUD, the minimap, the end
  screen, the debrief, the tutorial panel), any `window` listener, any
  interval, any renderer: the screen that made it takes it down, in its own
  disposer. `bootBattlefield` states the three rules it follows — register the
  teardown where the thing is CREATED, make it idempotent and identity-scoped,
  and consult `disposed` in anything that can still complete afterwards — and
  `onWindow`/`onAbort` exist so the add and the remove cannot drift apart.
  One thing is deliberately NOT a screen's own: a **confirm dialog** mounts as
  a sibling (on the stage, or on `document.body`) and the screen has no handle
  on it, so `confirmDialog` returns `{ answer, close }`, `ui/confirm.ts` keeps
  the one open dialog, and `Router.unmount()` and `bootBattlefield`'s teardown
  both call `closeOpenDialog()`. Skipping that left an orphaned capture-phase
  `keydown` guard on `window` that swallowed every game key for the rest of the
  session — reachable in two clicks from the main menu, and invisible.
  `pnpm listeners:census` (GH-2410, `tools/src/app/listener-census.ts`) is the
  report-only reading: every listener on `window`, `document` and
  `document.body` in `packages/app/src` (and on a name the file types or
  initialises as a window or document), paired with a removal in the same file
  (a capture-phase add needs a capture-phase remove), a `signal`, `once: true`
  or `onWindow`, else listed unmatched with its line. One file at a time; it
  exits 0 whatever it finds.
- `pnpm ui:routes` (`tools/src/ui-review/routes-check.ts`) is the instrument
  for all of the above, and the only one: it boots its own dev server, plays
  two missions and a soft-booted third in ONE page, and asks four
  reference-free questions — does the boot counter stay at 1 (no reload), is
  `window.__lions` gone after leaving, is the body child count back to the
  menu's own, and does a LEFT mission's sim stay frozen while the next one
  ticks — plus a canvas count, which is what caught `Router.unmount`'s
  early return leaving an abandoned boot's canvas under the campaign board.
  **In CI since 2026-09-18**, in `ci.yml`'s `visual` job (which already has
  Playwright), at **60.5–73.5 s** wall clock — six runs, one machine,
  dev-server boot included, and in two clusters (73.1/73.2/73.5, then
  60.5/61.2/61.9) with nothing between them and no established cause.
- **Every chrome string goes through `t()`, and `en.json` is the catalogue**
  (`packages/app/src/i18n/`). `t('key', params)` formats ICU-style plurals and
  returns a MISSING key as itself, warning once per key per session;
  `__lionsI18n.missingKeys()` is what a test or a capture pass reads back rather
  than scraping the console. `?lang=<id>` picks a locale for the session only and
  is never written to settings; `?pseudo=1` swaps the catalogue for the
  bracketed, accented pseudo-locale, so **a plain unbracketed word in a pseudo
  capture is a string that never went through `t()`**. `?pseudo=rtl` (GH-1406 part 2) is
  the same transform forced right-to-left by a bidi override, with `dir="rtl"` and the
  mirrored pseudo tag `qps-plocm` on `<html>` (`locales.ts`'s `applyLocale`): it shows a screen
  what a right-to-left language would do, with no real script in it. It is never a `?lang=`
  value. Two things follow that are
  easy to get wrong. **A table resolved at MODULE LOAD freezes in whatever locale
  was active before `main.ts`'s boot calls `setCatalogue`** — which is never the
  player's — so a label table uses getters or accessor functions
  (`ui/role.ts`'s `ROLE_LABEL`, `ui/grade-copy.ts`'s `tierName`/`tierLine`), and
  this has been shipped wrong twice. And **`pnpm validate:ui` runs
  `validate_i18n.mjs` as well as the palette gate, but its regex is anchored on a
  sink assignment with an adjacent quote** — a string that reaches a sink through
  a VARIABLE is invisible to it, which is how a thrown error message and the
  garage's three upgrade-track headings both shipped in English. Its own header
  names the three defect classes it cannot see; a clean run is not proof that
  nothing was missed. The pseudo capture pass is the instrument that finds them.
  **Mission TEXT is data, not chrome**: `name`, `briefing` and its sections, `dispatch`, `aftermath`,
  `hostages_place`, the debrief lines, objective `text`, trigger `label` and every radio line are overlaid per locale from
  `data/locales/<lang>/missions.json` (`applyMissionLocale`), gated by
  `pnpm validate:data`, and deliberately do NOT go through the pseudo transform.
  `data/locales/en/missions.json` is the GENERATED translator's template (`pnpm
  locales:en -- --write`, checked by `validate:data`; never edited, never fetched).
  Unit names and blurbs are overlaid from `data/locales/<lang>/units.json`
  (`unit-text.ts`); roles are chrome. Translators' files are served by `packages/app/vite-plugin-locales.ts`
  (dev middleware and build assets, derived from `data/locales/`, never copied into `assets/`); a
  non-`en` file that does not arrive warns once with its URL (`i18n/overlay-fetch.ts`).
  Stale translations (GH-1406 part 5): every overlay entry carries `src`, the first 8 hex of the SHA-256 of the English each string was
  translated from, written into `en/missions.json` and `en/units.json` by `pnpm locales:en -- --write` and checked for every locale by
  `validate:data` (`sourceHashFailures`, `unitOverlayFailures`), because `wave_say` is keyed by wave INDEX and a reorder or an edit leaves
  every key valid. The runtime never reads it. Format and translator workflow: `data/locales/README.md`.
- **Which `en.json` keys does nothing name? (GH-2283)** `pnpm i18n:census` (`tools/src/i18n_census.ts`) is REPORT-ONLY:
  it deletes nothing, gates nothing and exits 0. It sorts every key into one class: named literally by `packages/app`,
  named only outside it (a `data/**` JSON value, `data/locales` excluded, or another package's literal: formations,
  cosmetics, hints, audio and units name catalogue keys), `dynamic` (a template string, a `+` chain or a dot-ended
  literal such as `'role.'`, each hole one key segment, a same-file string `const` read as its text), `suspect` (a
  template could build it but nothing in the tree names its hole value: a likely orphan), `broad` (a hole would have to
  span segments, or the template starts with a hole) or orphan. A template counts only if its fixed text has a dot and
  three letters, so `${x},${y}` cannot swallow the catalogue. It cannot see a key built from variables that are not
  same-file string consts with no fixed text, or by `.join('.')`, which it would list as an orphan: read the callers
  before deleting anything it lists. At GH-2283: 2,308 keys, 8 orphans (one named by an app test only) and 1 suspect
  (`weapon.rocket_pods`, the gunship's cut weapon).

<!-- CLAUDE.md lines 322-338, section "Dev instruments" -->

- **Versus chat goes through one inbox (GH-1417 S1; design `docs/superpowers/specs/2026-11-16-versus-chat-safety-design.md`).** A received
  line reaches the screen in two places, the lobby log (`ui/versus.ts`) and the match's HUD feed (`main.ts`), and BOTH call
  `ChatInbox.deliver` (`ui/chat-inbox.ts`), keyed by the room's transport (`inboxOf`) so a mute made in the lobby holds in the match.
  The inbox hides everything when `settings.chat.enabled` is false (Settings, Chat; read per line through the one settings reader) and
  a muted seat's lines (per room, never stored: a guest cannot be recognised next room by design). `NetChat` shows the "Mute <name>"
  toggle and, when chat is off, a line saying so instead of the input. `chat-inbox-guard.test.ts` reads the source and fails when a
  third place hooks `onChat` or a sink stops going through `.deliver(`. Quick chat (S1b, the lead's D12): a select of twelve
  preset phrases (`QUICK_CHAT_IDS` in `@lions/net`, words in `net.quick.<id>`). The wire carries the ID (`quick` messages, parsed against the
  list, relayed by the room under the chat rate limit), and each client draws the phrase in its OWN language, through the same inbox
  (`onQuick` is hooked in the same two places, guarded the same way). Not in this slice, waiting for the lead: word filter, persistent block,
  report, kill switch, and a room mode that allows quick chat only.
- **Settings wears the account page (GH-1510).** `ui/settings-panel.ts` draws each section as one of the profile's
  cards (`ui/page-card.ts`, which `ui/profile.ts` uses too). The shared classes were renamed to neutral ones in their
  own change (GH-1510 Q4): `rl-profile__card` -> `rl-page-card`, `__card-title` -> `rl-page-card__title`,
  `__card-body` -> `rl-page-card__body`, `__cols` -> `rl-page-cols`, `__col` -> `rl-page-cols__col`, `__col--main` /
  `--side` -> `rl-page-cols__col--main` / `--side`, one class for one class so no specificity moved. The screens'
  own modifiers stay theirs (`rl-profile__card--head`, the crest echo's hook; `rl-settings__card--video`). Wide column: Video, Audio; narrow: Accessibility, Privacy, Chat, Language;
  Controls full width under both. The pause menu's Settings tab mounts the same panel, so the drop to one column is a
  container query on `.rl-settings__content` (48rem), not a media query. A new row goes into its section's card body
  (`row(table, ...)` after that section's `table = section(...)`); a new section needs a `SectionKey` and a title strip
  in `theme.css` (`settings-css.test.ts` fails without one). Presentation only: no setting, field or default moved.
- **Two more `localStorage` keys, beside the ledger/account pair below.**
  `lions.settings` (`packages/app/src/settings.ts`, the only reader and writer)
  holds video/audio/controls/accessibility/language and is the only thing that
  writes `--ui-scale`, `--text-size`, `data-motion` and `data-cvd` onto the
  document. `lions.saves` (`packages/app/src/profile.ts`) holds named save slots,
  each a snapshot of all THREE campaign keys — ledger, brigade account, tutorial
  flag — because a slot carrying only the ledger would restore a campaign into
  the wrong brigade. Loading one writes the three back, in that order, with no
  transaction available to it: a storage refusal partway through is surfaced to
  the player rather than swallowed.
- **Escape opens the pause menu** (`ui/pause.ts`), and only opens it: the modal
  owns Escape from then on, and the game's own keydown handler defers
  (`isDialogOpen()`). **The sim stops and the frame loop does not** — the world
  keeps drawing under the modal while `shell/clock.ts` withholds ticks, which is
  why the pan keys are the one exemption from the modal's capture guard
  (`passesThroughModal`, `input/keymap.ts`: panning writes `renderer.camera` and
  nothing else). Objectives, a settings panel, restart and quit live in it.

<!-- CLAUDE.md lines 375-415, section "Dev instruments" -->

- **There are four team-colour sets, not one.** `reserved.team.variants` in
  `data/palette.json` carries a deuteranopia, protanopia and tritanopia variant
  beside the default, and the accessibility setting picks one.
  `variantAwareResolver(variant)` (`@lions/data`) is what the renderer resolves
  `team.*` keys through, and `paletteTeamColors(variant)` is the tuple — both
  read the same entry, so they cannot disagree. The HUD updates immediately; the
  map and minimap from the next mission. Before changing a team colour, read
  D-22 in `docs/superpowers/specs/2026-09-16-shell-upgrade-design.md`: the
  default colours were measured NOT to collapse under any simulated deficiency,
  and the one variant with a relational gate buys 1.5 ΔE, below the 2.3
  just-noticeable difference.
- `pnpm ui:shots -- [--pseudo[=rtl] | --lang=<id>[,<id>…] | --lang=all] [--res=…] [--out=…] [--port=…]` (`tools/src/ui-review/shoot.ts`) boots its own dev server and photographs every shell screen at three resolutions (one with `--res=`), and since Task 13 that walk covers settings, credits, saves, the pause menu (`Escape` in a running mission) and a scripted `debugKill`-forced defeat plus its debrief, with `--pseudo` swapping the catalogue for the bracketed pseudo-locale first. `--pseudo=rtl` is the mirrored pseudo-locale. `--lang=<id>` (GH-1406/GH-1407, the lead's ruling D9 on PR 1474) walks once per listed locale with `?lang=<id>` on every navigation, into `<out>/<id>/<WxH>/`, and prints the overflow probe's total per locale; `--lang=all` is every `LOCALES` id but `en`, and with none shipped it prints one line and exits 0 before a port, server or browser is touched. An id `LOCALES` does not list is refused (exit 2), because the app ignores it and would draw English under that name; so is `--pseudo` with `--lang`. CI's `visual` job runs `--lang=all` as a report-only step. Rules and tests: `tools/src/ui-review/shot-locales.ts`. **The contact sheet (GH-1409):** the same job then runs `tools/ci/ui-shots-index.mjs` over the capture directory (report-only): one self-contained `index.html` (embedded thumbnails, each linking to its full PNG by relative path) goes into the `ui-shots` zip, a count table goes into the run's step summary, and a copy is uploaded with `archive: false` as the `ui-shots-index.html` artifact, which GitHub opens in the browser straight from the run page (its full-size links are dead there; the zip holds the originals). Tests: `tools/src/ci/ui-shots-index.test.ts`. **On CI, 1400x900 only** (the lead's ruling of 8 Dec, GH-1409): the `visual-shots` job publishes every shell screen at 1400x900 on every push to `main` and every dispatch of ci.yml, the nightly's run on `dev` included (GH-2546 cut 2 took it off `dev` pushes, so a green `dev` push says nothing about it); the other two resolutions are captured locally on a Mac when needed, and there is no longer CI step for them.
  After each shot it also prints every element inside `.rl-menu`/`.rl-panel`/
  `.rl-garage` whose content is wider than its own box, by selector — a printed
  REPORT and deliberately not a gate, because a threshold on "how much overflow
  is acceptable" would be a fitted number and several of the hits are the design
  (an ellipsis is a decision). It prints its total even at zero, since a check
  that speaks only on a hit and a check that never ran read identically.
  **Both harnesses take their port the same way** (`tools/src/ui-review/port.ts`):
  `--port=<n>`, else `UI_SHOTS_PORT` / `UI_ROUTES_PORT`, else the default (5176 /
  5177), and a port something else already holds is REFUSED, exit 2, before any
  browser or server starts. They used to attach to whatever answered there, and
  `ui:routes`' default 5177 is also the lead's everyday dev server, so a local walk
  started while it was up walked that checkout and reported green.
  **`ui:shots` also chooses its GPU backend** (`tools/src/ui-review/gpu.ts`):
  `--gpu=metal|swiftshader`, defaulting to Metal on macOS and SwiftShader
  elsewhere, and it prints the renderer the browser actually gave it. The default
  moved on 2026-09-24 because under SwiftShader one screenshot of a live mission
  took 5.0–7.8 s, longer than the victory/defeat moment's 2.6 s hold, so
  `outcome-guard.ts` stopped every run at `25-outcome-defeat`; Metal takes
  115–164 ms. CI has no Metal, so on SwiftShader the moment is HELD while it is
  photographed (`tools/src/ui-review/outcome-hold.ts`, GH-1409): an init script
  parks the moment's own 2600 ms timer from just before the mission ends until the
  skip click, so `24-outcome-victory` and `25-outcome-defeat` are taken there too
  (before it, both were lost on every CI run read, 9 to 11 Dec). Only how long
  the moment stays up changes, never what it shows. **Captures from before that date are SwiftShader and are not
  pixel-comparable with later ones** (`golden-diff/browser.ts` records 230 px /
  0.032 between the two on `quiet`), so compare a capture with one from the same
  backend.
- **Test browsers start with music off, and the seed comes from ONE helper**
  (`tools/src/ui-review/music-off.ts`: `musicOffInitScript()` for
  `addInitScript`, `SILENT_AUDIO` for captures that want every channel quiet).
  Never write `lions.settings` by hand: `parseSettings` throws away any object
  whose `version` is not 1 and uses the defaults, so `{ audio: { music: 0 } }`
  left the music ON in three capture tools. `music-off.test.ts` runs the seed
  through the real parser and fails on any tool that writes the key itself.

<!-- CLAUDE.md lines 601-626, section "Dev instruments" -->

- The renderer is behind an interface (`packages/render/src/api.ts`), and `main.ts`
  holds it by that type, so the compiler — not a grep — is what keeps `app` off
  backend-only members. Projection is asked for (`renderer.worldToScreen`) rather
  than recomputed: the arithmetic lives in `project.ts`, pure and tested, and is
  **not** exported from the package. `TILE_W`/`TILE_H` are, as layout constants.
- ~~`touch packages/app/src/main.ts` after adding an asset~~ — **not needed any
  more, and nobody should be told it again** (GH-147, fixed 2026-09-01). Every
  agent on this branch was passed that workaround by word of mouth; it never
  appeared here. What it worked around: `main.ts` names meshes by template
  (`new URL(\`../../../art/meshes/${id}.glb\`, import.meta.url)`), Vite rewrites
  that at TRANSFORM time into an `import.meta.glob` and bakes the directory
  LISTING into the module. Vite invalidates that listing on a file add — but only
  from a watcher event, and its watcher covers `[root, configFileDependencies,
  env files, publicDir]`, which for this app is `packages/app` and `assets/`.
  `art/` is in neither, so a new GLB was invisible: the missing key gave
  `undefined`, `new URL(undefined, …)` resolved to `/src/undefined`, the SPA
  fallback answered with `index.html` at HTTP 200, and the app died on
  `SyntaxError: Unexpected token '<', "<!doctype "... is not valid JSON at
  GLTFLoader.parse` — a JSON error, in a mesh loader, naming a file nobody
  touched. `packages/app/vite-plugin-asset-watch.ts` now puts those directories
  under the watcher and Vite's own invalidation does the rest. It DERIVES them
  from the source rather than listing them, because a hand-kept list of asset
  locations is the retired `SPRITE_MAP`'s failure mode and would go stale the
  same silent way. Two consequences worth knowing: a running browser now reloads by itself
  when a GLB lands, and the six watched directories are printed at `pnpm dev`
  boot, so "is my new mesh's directory covered?" is answered by the banner.

## Coin rules live in @lions/economy (GH-1075 A0)

The pure coin and brigade rules (wallet, brigade account, sha256, the campaign
world and gate, campaign close, the earn table, the Stores model) moved from
`packages/app` into `packages/economy` (`@lions/economy`), which imports `sim`
and `data` only so the Worker can share them. The old app paths stay as thin
re-export modules, so no call site moved: `roar-wallet`, `brigade-account`,
`sha256`, `campaign`, `gate-sentence`, `campaign-close`, `roar-earn` and
`ui/stores-model`. The G-V2 fence (`ROAR_FENCE`, GH-317) now also covers
`@lions/economy` and `packages/worker/src/match/**`, so neither the sim, the
renderer, the net package nor the match code can import the wallet. The tests
stay in the app (the app is where the behaviour is driven); `parseWorld` lives
in `packages/economy/src/world.ts`.

## Stores: What it adds, and credit runs (GH-1076, GH-1077)

Plan: `docs/superpowers/plans/2026-11-07-store-garage.md` (its Conflicts and R0.x rulings win). Landed as
PR 1114 (`creditAsk`/`buyUpgradeRun`), 1115 (`unitAdds`), 1117 (threat table), 1118 (balance fit), 1119 (Garage
credit Buy), 1120 (the panel), 1122 (Stores tier-row credit Buy). PR 1123 (the nine tracks plus the 11 close-ups) was still open when this was written.

- **`unitAdds`** (`packages/app/src/ui/stores-adds.ts`, drawn by `stores-adds-view.ts`) is one pure model behind the
  Stores' "What it adds" panel. The versus line follows PR 1110: a bought-only unit with `specialRefusal(id) === null`
  shows `brigadeRoom`; `campaignOnly` shows whenever neither `brigadeRoom` nor a versus line applies (`!brigadeRoom && !versus` in `stores-adds.ts`), so a unit that gets `brigadeRoom` (bought-only and not refused, such as `spg_long_range`) never shows it, even if the versus room holds it out. What shows it is the refused three, and every other unit that is held out of versus without being bought-only (`heli_yanshuf` has an earned `roe_rating_min` gate). The refusal is injected
  (`AddsInput.refusal`), the app keeps no copy of the list.
- **The Hurt-by table is generated.** `pnpm store:threats` (`tools/src/store/threat-table.ts`) asks a headless
  `Sim`'s own `focusHurts` and writes `threat-table.json`. `tools/src/store_threat_table.test.ts` goes red on any
  roster or tuning change until it is regenerated: regenerate the JSON, never hand-edit it. The test's own literal
  assertions (R0.10, for example which enemy appears in which unit's list) are different: they are the maintainers' to
  update by hand when a roster change legitimately changes them. The generator throws if a type's `isAirborne` does not
  match its domain (R0.9); the side plate (facing 16384 reads `presentedArc` 1, facing 0 reads 0) is asserted by the
  test, not the generator, so run `store_threat_table.test.ts` after every regeneration. `wounded_sarim` is excluded by
  `role`, never by id.
- **R3 with R0.1.** `creditAsk(prices, earned, owned)` (`upgrade-pay.ts`) prices a credit run: credits fill the earned
  path below the tier they buy. It returns `null` when the single-player tier is already the top, whoever paid for it.
  There is no "Count online" run (R0.1, ruled by the lead). `owned` is `max(earned, coins)`; no caller reads the wallet
  to price a credit Buy. `buyUpgradeRun` writes only `balance` and `upgrades`, so `ACCOUNT_VERSION` stays 2.
  **`buyUpgradeRun` prices itself** (GH-1146): it takes the track's tier price table, never a total, and charges
  the sum for `from..to`. `credit-buy.ts` still recomputes `creditAsk` to refuse a STALE `to`/`price` from the button.
- **A2 requirement (stale cache).** `creditAsk` reads the coin tier through the cache. A coin spend still in the
  outbox can leave the cache one tier low, and a credit run would re-buy a tier coins already own (R4). When A2
  makes coin spends server-authoritative, DISABLE the credit Buy on a track with a pending coin spend for that
  track. GH-1142 is done (A2): `pendingSpends` on the account store disables it. `buyUpgradeRun` itself is GH-1146.
- **Known gaps left open** (each has an issue): `pnpm playtest` only exercises the medic's track, not the other eight (GH-1144); possible
  existing overflows at 1280 on the Garage cards and at 1920 on pseudo card text (GH-1145).

## Accounts A2: claim and sync (GH-1075)

On by default (13 Nov): `account/enabled.ts`'s `accountsEnabled(query, host)` is true on a production build on a real host (the telemetry rule, `telemetry/enabled.ts`'s `LOCAL`), false under `?fresh` everywhere, and false on `pnpm dev`, tests and CI unless `?accounts` opts in, so no dev or CI page ever calls the account routes. `?accounts` is accepted and a no-op on a real host. Sources: `packages/app/src/account/` (`account-store.ts`, `outbox.ts`, `sync.ts`, `claim.ts`,
`local-held.ts`); rulings in `docs/superpowers/plans/2026-11-09-accounts-a2.md` section 0. A2 adds no migration and no
binding.

- **Coins move only through the server routes.** The signed-in `accountLedgerStore` reads the wallet and never writes it:
  `writeRoar`, `restoreRoar` and `resetAccount` throw `ServerCoinsError`. A coin Buy, a coupon and the brigade reset are
  BARRIER ops (`sync.barrier`, section 0.18): never queued, sent only with an empty outbox, refused offline or while the
  outbox drains. The server's journal balances (A2-24, the double spend).
- **The outbox is per tab** (`lions.account.outbox.<tabId>`, section 0.38). A tab's writes append to its own key, so one
  tab can never overwrite another's. The flusher runs under `navigator.locks` (`lions.account.flush`); with no Web Locks
  a tab flushes alone and a 409 keeps the other tab's campaign as a conflict slot, losing nothing.
- **The send base** (R12, R17) is the campaign revision the queued campaign ops are sent on. It is pinned at QUEUE time
  (the revision the snapshot was built on), lives in this tab's own outbox value, and is advanced only by THIS tab's
  acks, never by another tab's write to the shared cache.
- **The conflict rule.** A 409 on a campaign op drops the campaign ops queued behind it; they are never re-based. The
  newest queued snapshot becomes the body of the conflict slot the 409 named, or, with every system slot full, goes to
  the held list. A queued victory behind it is sent coins-only (`campaign: null`). A victory's coin half is a fact and is
  paid; its campaign half follows this rule and the answer is 200 with `conflict` set.
- **The held list** is `lions.account.local` (`local-held.ts`): work this device holds that the server did not take,
  kept verbatim. Reasons: `cap` and `size` (a claim slot the server rejected), `invalid` (a damaged `lions.saves` entry,
  never sent), `held` (a campaign body displaced by a 409), `refused` (a wedged or refused op, kept whole). A held item is
  written BEFORE the cache changes or `lions.saves` goes, and leaves only on its own digest. A refused held write keeps
  every guest key (A2-19).
- **The claim.** `runClaim` mints or reuses the binding's `deviceId`, writes the `lions.account.claiming` marker
  (`{deviceId, digests, at}`) and the guest store refuses writes until it resolves. `finishClaim` writes in this order:
  the held items, the cache, the binding's `claimedAt`, then `removeGuestProgress`; a digest mismatch removes nothing and
  retries. The guest store refuses writes only with accounts on (not under `?fresh`, not in dev or CI): with accounts off the marker is
  inert. At boot `finishInterruptedClaim` removes leftover guest keys only when the marker is present with the binding's
  `deviceId` (`finishClaim` takes the marker last): guest keys beside a claimed binding and no marker are the player's own
  play and stay. A device with no guest progress sets `claimedAt` and makes no claim request.
- **Sign-out and deletion** (section 0.46) run in `account/sync.ts` over the account store, never as a bare
  `client.logout()`: `signOut` flushes (5 s), files what is left as `refused`, sends the logout (`logoutAll` for "Sign out
  everywhere", passed in), then clears the cache, every outbox and heartbeat key of that member, `claimedAt` and
  `deviceId` (A2-30). Deletion stops the loop and runs `wipeMember` (the same filing and clearing), then `clearBinding`.
  Both then HARD-reload through `shell/links.ts`'s `reloadMenuHref`, which keeps the sticky query keys (`?accounts`, `lang`,
  `pseudo`): on a dev server a reload without `?accounts` lands the device on the guest store. `main.ts` hands the profile these
  dependencies only when the sync handle and the account store exist; on an unclaimed binding the profile logs out and
  clears the device id itself.
- **A write refused for the day says when, and the queue rests (GH-3131).** Every route that goes through `budgetedOp`
  answers through `opJson` (`worker/account/budget.ts`): a refusal by a day's count is a 429 `limit` with `retry-after`,
  the whole seconds to the next UTC day, as a read's day limit answers. The per-minute limiter's 429 carries no such
  header, which is how the app tells the two apart (`isDayLimit`). The loop then sends nothing from its queue until that
  time is up (`rest` in `sync.ts`): it looks at the clock every `REST_LOOK_MS` (5 minutes), rests a day at most
  (`REST_MAX_MS`), and adds its own part of `REST_SPREAD_MS` so tabs told in the same second do not come back in the same
  second. The rest is in memory only, so a reload asks once and is told again. It is no strike: the write is never filed
  as refused. A barrier op (a Buy, a coupon) is not part of it; it answers `syncing` while the queue holds work, as before.
- **A mission start is sent again, and the win waits behind it (GH-3131).** The app makes the start's id
  (`requestMissionStart`'s `newId`) and keeps it. A start that could not be taken just then (no connection, 429, any 5xx, a
  200 that does not name the start) is asked again during the mission on the queue's backoff, after a 500 five times in all.
  One refused for the day, or answered 401, is not asked again, but still goes with the win.
  While the queue still holds a campaign the start is not asked at all (`ready`): an earlier win there may be what opens this
  mission, and the server decides the start's `scope` from the campaign it holds when it takes the start.
  - **The queue's order is load-bearing.** At the win the handle's `settle()` says what the win takes. A win that must wait is
    queued as three entries in one write: `mission.start` (only when unanswered), the win's `campaign`, then a `victory` with
    `campaign: null`. So what the player won reaches the server at once and only the pay waits. Never put the start at the head
    of the queue. A win that reaches the server before its start, or sooner than the mission's least time after it, is settled
    unpaid for good (the same win sent again gets the stored answer). A win with an answered start and no hold is one entry
    that carries its campaign, as before.
  - **The start time is the server's own clock at acceptance, always.** No request carries a time, a duration or a
    "refused at". A start taken late can only be later than the truth, which makes the least-time check harder, never easier.
  - **The hold.** `holdMs` on a win is a LENGTH of time, never sent to the server: the mission's least time (`floorMsOf`, from
    `data/accounts/min_win_seconds.json`) when the start was unanswered at the win, or what was left of it when the start was
    answered late. The loop sends the win no sooner than `holdMs + HOLD_MARGIN_MS` after it first met the win at the head of
    the queue, which is never before the start's answer. It is measured on `performance.now()` and kept in memory only, so
    setting the device's clock changes nothing and a reload or an adopted queue begins it again: it can run long and never
    short. A mission that ran less than its least time is not held; its win is unpaid either way, as before.
  - **Who is signed in is read again** (`GET me`) before a late start and before a held win: both go long after the last look,
    and a request names no member.
  - **Boot sends what this tab's queue holds** (`bootAccount` kicks the loop after its refresh). Only a write did before, so a
    queue left by a reload waited for the next one.
  - **Signing out waits for no hold** (`letGo`): the win goes unpaid, and what is queued behind it is sent. "New campaign"
    waits the hold out before it clears the server's credit record.
  - **What the player sees** is only what was there: the debrief line opens on "Counting", says "Saved on this device, will
    sync" while the win is queued or held, and is corrected to the server's figure. The briefing's "Offline: this mission will
    not pay Roar coins." is now raised only for a start refused for good (a 4xx other than 429), a signed-in device with no client, or
    a player who is not signed in (a 401, or a queue that knows it): that win stays queued and pays once the same member signs
    in, though the debrief says only that it will sync.
  - **Limits.** A start dropped as bad (400) or wedged (five counted answers, which 501 and 52x are) lets its win go, unpaid, as a win with no
    start always did. A tab running an OLDER build that adopts such a queue drops the start entry it does not know and
    sends the win early. A tab closed during the hold leaves the win to the next tab that adopts its queue, which happens on
    that tab's next write once the queue's heartbeat is 60 s old. A write queued behind a held win waits with it.
    A start is good for 7 days from its answer (`START_MAX_AGE_MS`), so a held win sent later than that is unpaid. The
    campaign-complete bonus of a held win is read from the campaign the server holds, so it waits for a later win when that
    campaign was refused. The session is not read again for a win that needed no hold.
    A sign-out that the server then refuses has already let the held win go, unpaid. "New campaign" waits for a hold only: with
    the queue in backoff or resting, or after a reload, the server's credit record is not cleared (as before GH-3131).
- **The sync loop starts unverified** (I1): one `GET me` must name the cache's member before the first refresh or send.
  Another member signed in (a Steam redirect) means no state applied, no op sent, `onForeignMember` called. A store adopts
  its tab's outbox key only when it is that member's (or the old unowned shape).
- **Privacy and telemetry.** The page at `/privacy` lists the A2 data (A2-32). Telemetry and the feedback context carry
  neither the public id nor the device id (`account/unlinked.test.ts`, A1-10 extended).
- **Audit gate B6 cannot be checked from this repository** (GH-2589). GH-205's "done means" asks that "gate B6 passes", and
  cites the audit of 15 Nov 2026 in `_coord/audit-2026-11-15/roadmap-80.md`. That file is not in this repository or in its
  git history (searched on 16 Dec 2026), so nobody here can say what B6 asks. No other `B6`
  here is that gate: the one at `docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md` is the replay viewer,
  and the rest are art batch labels. Do not cite B6 as passed or failed: ask the manager, who routes it to the lead, for
  the gate's text first.

## Accounts A1: bindings, the switch and the runbook (GH-1075)

Sources: `packages/worker/src/account/`, `packages/worker/migrations-accounts/`, `wrangler.jsonc`. Plan:
`docs/superpowers/plans/2026-11-08-accounts-a0-a1.md`, Task 1.11. The agent never runs `wrangler`; the lead does.

- **What is bound.** `ACCOUNTS` (D1 `roaring-lions-accounts`, a second database, never joined to `DB`), `ACCOUNT_TOMBSTONES`
  (KV), and the limiters `ACCOUNT_LIMIT` (1007, 10 a minute) and `ACCOUNT_OP_LIMIT` (1008, 60 a minute). `/privacy` is in
  `assets.run_worker_first`; `account/wrangler-pin.test.ts` fails if `ACCOUNTS` is bound without it or without both limiters.
  Without the `ACCOUNTS` binding every `/api/account/*` path answers 503. No account secret exists: the per-IP budgets use
  `TICKET_SECRET` (or `STATS_PASSWORD`) through `ipSecret`, and the per-IP counts are skipped when neither is set.
- **The switch** is the `flags` row `accounts` in the ACCOUNTS database. Anything but `'open'`, including no row, is CLOSED.
  Closed, a Steam ID that belongs to no member makes no account; existing members still sign in, and `delete`, `export`,
  `gone`, `logout` and `logout-all` work. `GET open` reports the switch to the app.
  - **Open** (lead only, after the PR is merged and deployed and `GET https://roaring-lions.pint12.workers.dev/privacy` answers 200):
    `npx wrangler d1 execute roaring-lions-accounts --remote --command "INSERT INTO flags (name, value, updated_at) VALUES ('accounts', 'open', unixepoch() * 1000) ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"`
  - **Close:** the same command with `'closed'` in place of `'open'`. No deploy is needed either way.
  - Players sign up from `/` (the menu chip); `?fresh` hides it. The page asks `GET open` once, after the lazy client loads (`account/menu-account.ts`'s `menuAccountSource`, shared by every menu mount; `main.ts` keeps the answer in `accountOpenOnPage` for the save prompt): closed or unreachable hides the menu chip and the privacy link (unless a member is signed in on the device, who still needs export and delete) and keeps the save prompt away. Closing needs no deploy. A guest menu (no binding) never calls `GET me`.
- **Before the first merge:** `npx wrangler d1 migrations apply roaring-lions-accounts --remote`. Merging deploys to
  production from `main`, and a Worker bound to an unmigrated database fails.
- **Tombstones** are KV keys `tomb:<sha256(public_id)>` in `ACCOUNT_TOMBSTONES`, value `{deletedAt, lastSeenDay}`, TTL 90 days
  (`TOMB_TTL_S`). They hold a hash only. A delete writes the tombstone FIRST, then one D1 batch; the daily cron
  (`sweepAccounts`, then `reconcileTombstones`) finishes any delete whose tombstone exists while its member still does.
- **After a D1 Time Travel restore** of the ACCOUNTS database, CLOSE the switch first. A restore can bring back members
  deleted since the restore point, and their tombstones in KV then say they are gone. Re-apply the deletions (the
  tombstone re-apply script, built in A4) and only then reopen. Until A4 builds it, do not restore without closing.
- **Day limits on the member's own heavy requests (GH-3004).** `GET state`, `GET coins` and `GET matches` share
  `ACCOUNT_READS_PER_DAY` (500), `GET export` has `ACCOUNT_EXPORTS_PER_DAY` (5) and `POST delete`
  `ACCOUNT_DELETES_PER_DAY` (3), all in `account/config.ts`. `overDayLimit` (`limits.ts`) takes the count before the
  route does its work; a refused request writes nothing and answers 429 `limit` with `retry-after` to midnight UTC. A new
  counter goes in `MEMBER_DAY_LIMITS` AND in `RATE_DAY_SQL` (`tables.ts`), so it goes with the member. `me`, `open`,
  `gone` and both sign-outs take no count: keep it so. The app tells this 429 from the per-minute one by the header
  (`isDayLimit`, `account/client.ts`; copy `account.limit.*`), and `account/rows-budget.test.ts` holds the rows.

## Accounts G: Google sign-in and the provider flags (GH-1075)

Sources: `packages/worker/src/account/google.ts` (start and return), `google-oidc.ts` (the ID-token verifier),
`member.ts` (`openProviders`, `steamOpen`), `routes.ts`, `steam.ts` (the gate), `packages/worker/migrations-accounts/0002_google.sql`,
`packages/app/src/account/client.ts`. Spec: `docs/superpowers/specs/2026-11-13-google-sign-in-design.md` (its section 6 is the lead's
setup). The agent never runs `wrangler` and never writes a secret value; the lead does. Slices G1 to G7 are merged (G6, the profile screen, PR 1336; G7, the privacy page, PR 1335; G8, this runbook, PR 1337). The profile screen
draws a provider's button from `providers`, and `/profile?google` adds Google to the list when `providers` does not have it yet (`ui/profile.ts`).

- **Providers.** `google` and `steam`, both in `member_identity.provider` (migration `0002_google.sql`; at most one Google identity per
  member, so a member can hold Google and Steam together). `GET /api/account/open` answers `{open, providers}`, and the app draws buttons
  from `providers` (`client.ts` `providers()`, which drops names outside `PROVIDERS`), never from a constant.
- **Flags** are `flags` rows in the ACCOUNTS database. Every one is CLOSED unless it reads `'open'`; a missing row is closed (`member.ts`
  `flagOpen`).
  - `accounts`: the switch described under "Accounts A1" above. It alone gates making a NEW member, for either provider (`accountsOpen`
    plus the new-account budget). Closed, an existing Google identity still signs in.
  - `google`: governs ONLY the `providers` list. `openProviders` lists `google` when `GOOGLE_CLIENT_ID` (non-blank) and
    `GOOGLE_CLIENT_SECRET` are both set AND `flags.google` is `'open'`. `google/start` and `google/return` check the secrets and nothing
    else (`google.ts`), so with the secrets set and the flag closed an existing Google identity can still sign in by a direct API call,
    and `/profile?google` (G6) can draw the buttons for the lead's test before the flag opens.
  - `steam`: lists `steam` in `providers`, and is stricter: `steamStart` answers 503 `{error: 'provider_off'}` while it is not open,
    before `perMinute`, the session read and `startBudget`, so a stale tab writes no challenge and spends no budget. `steam/return` is
    untouched.
- **Secrets** (`Env` in the Worker): `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Either missing or blank: `google/start` answers 503
  `{error: 'provider_off'}` before any limiter, row or fetch, `google/return` answers a 303 with `r=google` and makes no fetch, and
  `providers` omits Google. With no secret set (CI, tests, `pnpm dev`) nothing ever calls Google; tests inject `AccountDeps.fetch`.
- **Shape of the flow.** OpenID Connect code flow with PKCE (S256), `state`, `nonce`, scope `openid` only, `prompt=select_account`, a
  confidential client (`client_secret_post`). The only thing kept from Google is the ID token's `sub`; no token is stored. The PKCE
  verifier is the pre cookie's value and the nonce is `googleNonce(pre)`, so neither is stored. `redirect_uri` is
  `<origin>/api/account/google/return` with no query, built from an origin in `accountOrigins`. Return codes appended to the profile path:
  `r=<code>&p=google` (`RETURN_CODES` and `readReturnProvider` in `client.ts`, `google` and `already` are the new codes).
- **The lead's runbook.** Order matters; each flag command needs no deploy.
  1. **Migration, before the Google code merges** (merging deploys): `npx wrangler d1 migrations apply roaring-lions-accounts --remote`.
  2. **Google Cloud OAuth client** (spec section 6.1): type Web application, no JavaScript origins, no logo, authorized redirect URI exactly
     `https://roaring-lions.pint12.workers.dev/api/account/google/return`, authorized domain `pint12.workers.dev`. Copy the secret at
     creation; Google shows it once.
  3. **Set the secrets** (names only; the values come from step 2, and are typed at the prompt, never into a file or a command line):
     `npx wrangler secret put GOOGLE_CLIENT_ID` and `npx wrangler secret put GOOGLE_CLIENT_SECRET`.
  4. **Close the rows explicitly** (a missing row already means closed; the rows make the state readable). Run the command below with
     `'closed'` for `google`, and again for `steam`.
  5. **The live test** at `https://roaring-lions.pint12.workers.dev/profile?google` (G6; PR 1336 and PR 1335 are merged, so check that the
     privacy page answers 200): sign up with a Google account, check the consent screen asks only for basic sign-in, check the profile
     says "Signed in" and lists "Google", check Workers Logs show no `account: google ... failed` line, download the export and check
     `google_sub` is there with no email.
  6. **Open Google for players:** the command with `'google'` and `'open'`. **Close:** the same with `'closed'`.

     `npx wrangler d1 execute roaring-lions-accounts --remote --command "INSERT INTO flags (name, value, updated_at) VALUES ('google', 'open', unixepoch() * 1000) ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"`

     For Steam, replace `'google'` with `'steam'` in the same command. `accounts` must also be `'open'` for a new member to be made.
- **Why Steam is off.** Steam's `check_authentication` POST answers HTTP 403 to the Worker from Cloudflare's egress (and 200 to the same
  request from a home machine), and Steam's OpenID refuses associations, so the server round trip cannot be skipped: every Steam sign-in
  in production failed at `verifyOpenId`. The routes, the `steam` provider and the `steam-link` purpose stay, so a relay can turn Steam
  back on with `flags.steam` and no migration. Do not open `steam` until a sign-in has finished once in production.
- **Known limits.**
  - **S1 rarely fires (open lead decision F2).** On a Google login the return drops the device's previous session when it belongs to a
    different member, but the session cookie is `SameSite=Strict` (`session.ts`), so Google's cross-site redirect usually does not carry it
    and the previous session stays. Left as is until the lead rules on F2. A link never reads a session cookie: it rests on the challenge
    row's `member_id`.
  - **The JWKS Cache API layer is likely inert on `*.workers.dev`.** `cacheJwksStore` (`google.ts`) is wired to `caches.default` when it
    exists, but Cloudflare documents functional cache operations for custom domains only, so on `workers.dev` every read is probably a
    miss. Nothing depends on it: the verifier's own isolate cache (`google-oidc.ts`, max-age capped at 24 h, a key-miss refetch at most
    once a minute) still works. Treat a cold isolate as one extra JWKS fetch (8 s timeout, 64 KiB cap).
  - A failed JWKS or token fetch refuses with `r=google`; a bad token, nonce, audience, issuer or expiry refuses with `r=invalid`.
    The Worker logs one `account: google exchange failed` line (a status, a Location host, an error name, a duration, never a code,
    token or `sub`).
  - A deleted member's `google-link` challenge rows do not cascade (`auth_challenge.member_id` has no foreign key); account deletion
    clears them in `tables.ts`.

## Accounts A3: versus records (GH-1075)

A versus match a member plays is recorded on the member's account, but only a result the server can stand behind.
Sources: `packages/worker/src/match/` (`room-core.ts` `recordOf`, `record.ts`, `routes.ts`), `account/seat-member.ts`,
`account/matches.ts`, `packages/net/src/bot-model.ts`, `packages/app/src/net/seat-label.ts`; rulings in
`docs/superpowers/plans/2026-11-11-accounts-a3.md` section 0 and its "Lead rulings" (GH-1075, 11 Nov). **A3 adds no
migration and no binding**: `match_record` and `match_seat` are in `0001_members.sql` already, and A1 built their
export, delete and orphan sweep.

- **The member comes from the cookie, never the body** (section 0.13). Only `seatMemberOf` reads the session for a seat;
  `routes.ts` puts the result into the Worker-to-room request field by field, and the room keeps it in
  `RoomMeta.members`. The seat ticket is unchanged. With `ACCOUNTS` unbound, or a failing accounts database, the seat is
  a guest's and nothing errors.
- **Agreed results only** (`recordOf`, pure, in `room-core.ts`). `over` carries `result {winner: seat, by}` (a SEAT, not
  a side). Two reports that differ in tick or result void the record for good, whatever ending follows (section 0.23). A
  settled `over` beats a later `bye` (a winner who closes the tab still wins, section 0.7). A room-decided end
  (`surrender`, `forfeit`, a started `left`) with no settled report names the other seat the winner, agreed. A lone
  report is written `agreed = 0` and never counts. `void`, `expired`, a lobby `left` and a sandbox room write nothing.
- **The hash rule** (section 0.24). Agreement also needs a COMPARED hash pair within one cadence of the result tick:
  `lastHashTick >= 0 && lastHashTick >= overTick - hashEveryTicks`. **Changed since the plan (PR 1280):** the first
  version let an early over through, because `lastHashTick` starts at -1 and `-1 >= t - 20` held at tick 19 or earlier.
  So (a) matching reports with no compared hash record nothing (no record, not even unconfirmed), and (b) the room
  ignores an `over` whose tick is not a hash-window tick (`(tick + 1) % hashEveryTicks !== 0`): an honest sim decides
  only there. That closes a forged tick-0 `over` followed by a leave, which would have turned the room's agreed loss
  into an unconfirmed claim.
- **Labels are never in `MatchConfig`** (section 0.14). A member's public id and display name travel in the `lobby`
  message only (`SeatState.member`, built field by field in `lobbyFor`); the app keeps them and hands them to the match
  HUD (`seatLabel`, `nameFrom`). `config` goes to the desync log, replay files and feedback reports, so nothing a
  member is called may be in it. The internal member id, the token and the SteamID never leave the server. A1-10,
  extended, is the proof (`match-room.test.ts` `A1-10 (extended)` and `account/unlinked.test.ts`).
- **The declared bot model** (section 0.16, ruling 2). A bot client declares the model that drives it: a listed id from
  `BOT_MODELS` (`scripted`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-fable-5-2`; append-only,
  because rows name ids) or `other` plus a typed name, cleaned by `cleanCallsign` (24 code points) on the client and
  again on the Worker. It is a LABEL: it makes no seat a bot, moves no W-L, and is dropped for a member seat or a human
  seat. It is stored in `match_seat.bot_label` as `id:<id>` or `other:<name>`, on a bot row only. History and the lobby
  show a listed id through `t('bot.model.<id>')` and a typed name as a text node, never as HTML. The lead can blank a
  typed name from `/stats` (`POST /stats/api/bots/blank`), and a display name (`/stats/api/members/blank`, which resets
  it to the public id; no lock). **The column's SQL comment in `0001_members.sql` ("a bot preset's label, never text a
  person typed") is stale and is not edited** (no migration): the column now holds an operator-declared model.
- **W-L counts every agreed result** (ruling 1): guests and bots included. The two-tab risk (beating your own signed-out
  tab, or a client that claims to be a bot) is accepted; versus pays 0 coins and writes no wallet or journal row.
  `memberRecord` never reads the other seat's row, so no opponent filter can creep in. A member deleted mid-match
  leaves the other seat's history intact (the seat becomes `deleted`).
- **The profile** reads `GET /api/account/matches?before=<cursor>&limit=<n>`. **Changed since the plan (PR 1263
  review):** `next` and `before` are a STRING cursor `<started_at>.<code>`, the pair the query orders by, so two matches
  with one start time can straddle a page boundary without a skip. A malformed cursor is 400 `query`. The "Show my
  record" toggle rides `PATCH profile` `showRecord`.
- **The coin history** (GH-1370 C1) is `GET /api/account/coins?before=<journal id>&limit=<n>` (`account/coin-history.ts`):
  the caller's own `coin_journal` rows, newest first, `limit + 1` fetched so `next` is `null` on an exact multiple.
  The SELECT is an allow-list (`json_extract` of seven keys, behind `json_valid`) and never reads `detail` whole or
  touches `admin_action`/`member`, so an audit `reason` or an admin's id cannot reach the wire; the mapper drops any
  value over `COINS_NOTE_MAX` (80 code points) or its id/track bound, which is what keeps the body under
  `COINS_BODY_MAX` (32 KiB). Same session, header and `ACCOUNT_OP_LIMIT` as `matches`; writes nothing. Wording is the
  app's (C4). The leak sweep drives it twice: once with a bad query (400) and once with none (200), because a route
  that only ever 400s proves nothing, and the 200 call must run before `logout-all` ends the session.
- **The breaker** (section 0.21). Each record reads `acct-all` first and skips the write, logged, when the day is spent;
  a record bumps `acct-all` by `RECORD_ROWS` (4) and no member's `acct-ops`. The lead stops every record with no deploy:
  `npx wrangler d1 execute roaring-lions-accounts --remote --command "INSERT INTO flags (name, value, updated_at) VALUES ('records', 'closed', unixepoch() * 1000) ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"`.
  To reopen, set the value to `open` the same way, or `DELETE FROM flags WHERE name = 'records'` (a missing row means
  records are written). The agent never runs either.
- **Public matchmaking P0 (GH-687, `docs/superpowers/specs/2026-10-28-public-matchmaking-design.md` section 5): results and budget, no queue.** What A3 already satisfied: the agreed-result rule (a lone claim is an inert `agreed = 0` row). What P0 added: (a) the room budget breaker, `match/room-budget.ts`: a day's versus rooms are counted in `rate_day` (`rooms`/`all`, the existing atomic `bump`) and past `ROOM_DAY_CAP` (default 37 since GH-2154, under the 37.6 design bound; a `vars` value, a bad one is the default) a create is a 503 with `Retry-After`; a PUBLIC room (none until a matchmaker mints one) is refused from `ROOM_DAY_PUBLIC_CAP` (default 30) so friend rooms keep the last of the budget; it counts after every check that can refuse a request, counted no sandbox room at first (GH-3004 counts one exactly as a versus room, same kinds and caps: it costs the day's storage the same), gives its place back if the relay then fails to make the room, keeps one address to `ROOM_DAY_IP_CAP` (default 10) rooms a day (the address is hashed with the daily key, never stored; this is what stops one client spending the whole day's places), and FAILS OPEN with no accounts database, a failing one, or one slower than 800 ms. (b) `match/pid.ts`: `pidOf(RATING_PEPPER, uuid)`, the 16-byte HMAC the server may keep in place of the anonymous player UUID; no pepper, no pid, never a fallback to the raw id. Set the pepper as a long random secret (a player knows their own UUID, so a short pepper could be guessed offline if a pid were ever shown back), and rotating it breaks every stored rating link. Nothing stores a pid yet (no migration in P0). (c) `tools/src/net/queue-budget.ts`: the queue's cost as a MODEL of the designed core over `fake-do.ts`'s storage at 10, 100 and 1,000 queuers, pinning at most 2 rows and 1 alarm a pairing (`pnpm exec tsx tools/src/net/queue-budget.ts` prints the report). **The spec's alarm rule read literally (re-aim after every change) is over the row bound at small queues (2.6 rows a pairing at 10 queuers); the pinned design leaves a pending alarm that is not later than the wanted moment alone, so waking early costs a request and never a row. P1 must build that rule.**
- **Room limits (GH-3004).** A member opens at most `ROOM_DAY_MEMBER_CAP` (5, the lead's ruling of 22 Dec) friend rooms a day, counted in `rate_day` scope `rooms-member` keyed by the internal member id (the accounts delete removes it, `RATE_DAY_SQL`); joining a room and public matches never count. A refused create writes no row (the friend pre-read). The route answers a refusal by a member's own limit 503 `{refused: 'mine', limit}`, a guest's by the guests' share or the open places while the day's total has room and the `accounts` flag is open 503 `{refused: 'guests'}`, and any other refusal by the day's rooms 503 `{refused: 'day'}`, all with `Retry-After`; an address's count keeps the text body. The lobby words them (`versus.error.roomsMine`, `versus.error.roomsGuests` only where the client can sign in (`canSignIn`, `accountsEnabled`), else `versus.error.roomsFull`; anything else `versus.error.failed`). Each seat's command frames are paced by two buckets of its own (`room-core.ts`: `FRAME_BUDGET` 100 at 5 a second, `FRAME_SUSTAIN` 600 at one a second, read back from the log on a wake by `sustainOf`); a frame stamped once a seat is paced carries its whole waiting queue, so the pace never costs an order. The day's room count is sized on that refill: never raise it without re-deriving the count. A room ends `expired` at its cap plus `CAP_MARGIN_TICKS`. `ROOMS_CLOSED` (env) or the ACCOUNTS `flags` row `rooms` closes room creation (deploy step `gh3004-rooms-closed-switch`).
- **Members exempt from the guests' room places (GH-2879, the lead's 30 Nov ruling in the casual queue design's Q3 shape).** The budget is now one `rate_day` row a kind under scope `rooms`: `public` (the queue's mints), `guest` (a friend room with no session cookie) and `member` (a friend room whose cookie names a member, `seatMemberOf`; never a body field). ONE guarded statement admits a room (`ADMIT_SQL`): its row bumps only while its own cap, the day's total (the sum of every row, the old `all` row included so the ship day cannot hand out a second 37) and, for a guest or public room, the open places (`public` + `guest`, the design's `rooms/open`) all have room. Caps (`vars`, a bad value is the default): `ROOM_DAY_CAP` 37, `ROOM_DAY_OPEN_CAP` 30, `ROOM_DAY_PUBLIC_CAP` 22 (was 30), `ROOM_DAY_GUEST_CAP` 8; no sub-cap above the cap it sits under, and the open places never above 30/37 of the total (at least 1), so a lowered `ROOM_DAY_CAP` keeps members their share (20 leaves 16 open, 4 for members). A member's room is refused by the total alone; the per-address 10 still binds members. One statement a room keeps the queue's wake at its measured 34 D1 statements and 45 outside calls; three counters a room took it to 61. Tests: `match/room-cap-members.test.ts` (the split at the defaults with literal oracles, the cookie-only member through the create route, the metered D1 budget). **A guest's lower per-address cap (GH-2891):** a guest's friend room is refused once its address has `ROOM_DAY_GUEST_IP_CAP` rooms today (default 3, never above `ROOM_DAY_IP_CAP` and always under `ROOM_DAY_GUEST_CAP`: one less, at least 1), so one address takes at most 3 of the 8 guest places. It is the SAME `rooms-ip` row and the same one `bump`, at a lower cap for a guest: no statement added (a guest refused there is 1 D1 statement, metered), and a member's 10 is exactly what GH-2879 ruled, guest rooms from that address included. The consequence to know: the row counts every friend room the address made, so a guest behind an address (a shared NAT, a household) that already made 3 rooms that day, as a member or a guest, is refused, and everyone behind a carrier-grade NAT shares 3 guest rooms a day (10 before). **Every per-address day count keys an IPv6 address on its /64 (GH-2901):** `rate-day.ts`'s `ipKey` hashes `ipBudgetAddress(ip)` (moved there from `account/limits.ts`), so rooms, feedback, crash reports, event ingest and the account limits all count a client rotating addresses inside its /64 as one address; IPv4 keys are byte-identical to before (`rate-day.test.ts` pins them as literals). On the day it ships an IPv6 client's count starts afresh under its /64 key (an under-count for one day, the open direction). Limits to know: a holder of a /56 or a /48 (common for home ISPs and free tunnels) still has 256 to 65,536 keys; an address with a dotted IPv4 tail (`::ffff:a.b.c.d`) is hashed as it is, on purpose (reducing it would put every mapped client under one key); and if the zone's Pseudo IPv4 setting were ever "Overwrite headers", `cf-connecting-ip` would be a 240.x address hashed from the whole IPv6 address and this would silently undo itself. **Every per-minute rate-limit binding keys the same way (GH-2906):** `LOGIN_LIMIT` (the `/stats` login, which nothing else backs up), `FEEDBACK_LIMIT`, `CRASH_LIMIT`, `INGEST_LIMIT`, the match limiters (`ROOM_LIMIT`, `WS_LIMIT`, `SNAP_LIMIT`, through `limited`), the account limiters (through `perMinute`) and `QUEUE_LIMIT` all key `ipBudgetAddress(ip)`, so a /64 rotator gets one minute's allowance, not one per address; an IPv4 key is the address itself, as before (`limiter-keys.test.ts`, literal oracles). A new binding keys `ipBudgetAddress(ip)` too: `limiter-keys.test.ts` scans the Worker's sources and fails on any `.limit({ key: ... })` that does not (and on a count other than seven, so the scan cannot pass by matching nothing). The WS_LIMIT's 60 a minute is shared by everyone behind one address, now an IPv6 /64 as an IPv4 NAT always did. Public rooms are minted with no address and never reach the check.
- **Privacy.** `/privacy` has the versus item (A3-9, `names_the_a3_data`): the map, sides, result and time, the
  opponent's kind, the declared bot model, and that a guest opponent's name is never stored.
- **Gate still to come.** A3 deploys inert while `ACCOUNTS` is unbound (A1 Task 1.11). The lead's friend match, two
  members through Steam, is played after 1.11; A3 counts as done only then.

## Server-held credits: victory grants (GH-1680 C3)

The approved design is issue comment 7070351217 on GH-1680; the lead's rulings are 7073858486.

- **The switch.** `flags.credits` in the ACCOUNTS `flags` table (`creditsOpen`, `account/member.ts`). It is CLOSED unless it reads
  exactly `'open'`, and only the lead opens it (slice C8, after C6's migrate has landed). Closed, `POST victory` is byte-identical
  to before C3: it reads no credit, writes no credit row and its answer has no `credits` field (`credit-grant.test.ts` pins this).
- **The grant** (`account/credit-grant.ts`, `planCreditGrant`) is paid only when the nonce is plausible and consumed in the same
  batch, the body's `credit` facts are well formed (malformed means absent, never a 400), the mission has a bound, the stars those
  facts imply (`factStars`) equal the body's `stars` (Q7: when they differ, the coins are paid and the credits are not, and it is
  logged), and the member already has a `brigade_state` row. A member with no row is paid nothing, because a grant that CREATED the
  row would pre-empt C6's lazy seed, which seeds only a member with no row. **C6 must seed the row before it grants, in the victory
  batch.**
- **What is paid.** The facts are clamped to the mission's bound and priced (`creditValue`), less the best already paid on the
  record that the start's stored `scope` names: `campaign_paid` for `'campaign'`, `paid` for `'lifetime'`. This is the app's own
  `payVictory` rule. A start stored before C2 deployed has no scope and pays no credits (its coins as ever). The amount is capped by what is left of today's
  `CAMPAIGN_CREDITS` (Q2: `rate_day` scope `acct-credits`, keyed by member, per UTC day, and deleted with the member). A capped grant
  records only what it paid, so a later win pays the rest; `detail.capped` says how much was held back.
- **Races.** The grant writes `brigade_state` at the revision it read, and `budgetedOp`'s race check reads that revision, so a lost
  credit race retries. A replayed nonce that trips `credit_journal`'s UNIQUE is treated the same way: it retries if a revision moved,
  and answers 500 if nothing moved, because that is a bug. The day counter needs no guard of its own: the brigade guard serialises
  every grant to one member.

## Server-held credits: credit Buys (GH-1680 C4)

- **The route.** `POST /api/account/credits/spend` (`account/credit-spend.ts`) takes `{op_id, item: 'unit', unitId}` or
  `{op_id, item: 'tier', unitId, track, to, pick?}` and never a price: a `price` field is ignored. Closed (`flags.credits`), it
  answers the dispatcher's own 404 `not_found` before it reads a session, as before the route existed.
- **The decision is economy's** (`packages/economy/src/credit-spend.ts`): `creditAsk` moved there unchanged (the app's
  `upgrade-pay.ts` re-exports it), `creditRunBuy` is the run onto a tier (`buyUpgradeRun`, or `buyBranch` onto a branched
  tier) shared with the app's `buyTierWithCredits`, and `decideCreditSpend` prices from the unit JSON and sells only what the
  Garage offers: a unit not yet open, a tier of a unit that is (the campaign ledger, client-trusted, says which, unguarded).
  The result must pass `applyUpgrades`; on shipped data that check cannot fail (the schema already refuses an unknown path),
  and no account can make it: `applyUpgrades` ignores a track the unit lacks and throws only on the unit's own data. It is
  tested all the same (GH-2301): `credit-spend.test.ts` adds a fixture unit to its `@lions/data` whose tier patches a path
  outside the whitelist, and the Buy answers `closed` with the account and wallet untouched (a throw, without the guard).
- **Answers.** 200 `{credits}`; 409 `refused` with `credits` (short), `closed` (anything else, a stale `to` included) or
  `unmigrated` (no `brigade_state` row: nothing is sold until C6 seeds one). The 409s carry the row as it stands.
- **The coin `spend` while the flag is open** reads the earned half (tiers, picks, unlocks) from `brigade_state`, not the
  campaign's brigade, and adds `brigadeGuard`; the credit Buy adds `walletGuard`. Either Buy landing first moves the
  revision the other read, so a coin Buy and a credit Buy priced off one read can never both land. Closed, the coin spend is
  as before (it reads no `brigade_state`). `pick` is read only while `BRANCHES_OPEN` is true.
- **How the app learns the flag.** `GET state` carries `credits` only while the flag is open (the row, or null for none).
  It is cached with the rest, so an offline device knows too. `store.serverCredits()` is true for a row; then
  `readAccount` lays the row over the campaign brigade, and a credit Buy (`creditControls`, `account/garage-server.ts`, which
  main.ts uses) is a `credits/spend` barrier call that never writes the local account. Absent or null, every credit Buy is
  the local campaign op it was, online or off, and a guest's handlers are passed through by identity.
- **Offline (ruling Q6).** With server-held credits a credit Buy waits for the network like a coin Buy (`SpendGate.creditNet`),
  drawn disabled with `stores.offlineCredits` offline and `stores.syncing` while the outbox holds an op; the offline gate no
  longer exempts it. `pendingSpends` holds the key of a Buy in flight in either currency.
- **Not yet (C5).** `PUT campaign`, `victory`, coupons, the reset and a slot load still write the campaign's brigade, and
  `writeAccount` does not throw for a member. With the flag open the overlay hides that copy; the flag stays closed until C8.

## Server-held credits: the migrate (GH-1680 C6)

- **What seeds.** While `flags.credits` is open, a member with no `brigade_state` row is seeded once, inside the first route
  that needs the row (`readOrSeed`, `account/credit-migrate.ts`), with exactly one `migrate` journal row (nonce `'migrate'`).
  The source is the stored campaign's brigade (the lazy seed), or, for a claim when the server holds no campaign, the claim's
  own campaign (it becomes the active one). `migrateCredits` (economy) decides what is trusted and clamps the balance. Since
  GH-1680 C10 the claim's seed runs in the follow-up `credits/settle` (see "the claim split" below).
- **No source, no row (the C6 review's blocking finding).** A member with no row AND no stored campaign is not seeded:
  `readOrSeed` answers null and the route takes its pre-C6 unmigrated path (`credits/spend` and `credits/new-campaign` 409
  `refused` / `unmigrated` with `credits: null`; a victory pays its coins and no credits; a PUT, a coupon or a reset writes as
  before). A row seeded from nothing spent the member's one migrate on an empty account, and a device holding 310 credits that
  claimed afterwards found the row, stored its campaign as active under the EMPTY projection, wrote no claim slot and answered
  `stored`: the 310 were gone. The first source the member has is now the one the migrate reads.
- **The claim backstop (Q5).** A claim that finds a row predating it with no stored campaign beside it (no route makes that
  state now) sends the device's campaign to a `claim` slot when the device's brigade holds credits, unlocks or tiers the row
  lacks (`holdsBeyond`), never to the active campaign under the projection. With a stored campaign, a second device's
  campaign goes to the slot as before; its credits are kept there and not added.
- **The lazy seed ignores the PUT body, by design.** A `PUT campaign` that seeds reads the STORED campaign, never the body it
  carries. A credit Buy the device made offline before it was seeded (a tier or unlock bought locally, its price taken off the
  local balance) and queued in that PUT is dropped, and its price comes back: the row holds what the stored campaign held, and
  the answer's projection replaces the device's copy. No body writes a credit field (§3, hole 1). Pinned by "the lazy seed
  ignores the PUT body" in `credit-migrate.test.ts`.
- **The claim's query budget.** One `POST claim` must stay under the Free plan's 50 D1 queries per invocation (a batch counts
  as one). `claim-budget.test.ts` meters it with the cron's meter (`test-d1-meter.ts`) in its worst case: the flag open, a
  stored campaign and no row (the seed), the slot room counted, every entitlement asked, and the batch lost to a race twice
  before it lands on the third `CAS_TRIES` try, on a session's first request of the day (one refresh batch more). That was
  60 at the C6 head (53 with the flag closed: A2's claim was over too); five merged reads (`budgetedOp`'s post-race revisions
  read is the next try's; the device's result and count; the used coupons and the coupon coins; the slot counts handed to
  `conflictSlot`; `stateOf` given the request's flag read; the first four reached dev in PR 1728) bring it to `WORST` 49 of
  50, one spare (48 on a session already seen today), 143 statements. The flag-closed route keeps its own exact pin,
  `CLOSED` 42. Since C10 (the claim split, below) the claim seeds nothing and both pins are 41 (`WORST` 129 statements,
  `CLOSED` 126; 9 spare), and the seed's `credits/settle` has its own pins (`SETTLE_LANDS` 30, `SETTLE_WORST` 32). Per
  statement is reported, not gated: the cron's per-statement policy is not one a claim can meet. Any new query on the claim
  path moves the pin; weigh it against the 50.
- **The mirror's created campaign row.** `mirrorWrite` with no campaign row and credits in the mirror CREATES the row, with an
  EMPTY ledger and `tutorialDone: false`: the routes that call it hold no ledger or tutorial flag. That is acceptable for the
  mirror's one job, rollback (closing `flags.credits` reads the credits back from `campaign_state.brigade`); the device's next
  campaign write carries its own ledger and flag. Since the blocking fix above no route reaches it with credits on a member
  with no campaign, so it is a backstop; `credit-migrate.test.ts` pins both columns on a hand-made row.
- **The claim answer's `digest` is of the SENT text.** For a campaign stored as the active one, the claim answers the digest
  of the canonical text the device SENT, because the app's `finishClaim` checks it against what it sent, while the text
  stored is the row's projection: the two differ whenever the server holds the credits, on purpose (`GET state` answers the
  stored one). A claim slot stores the sent body verbatim, so there they agree. Pinned in `credit-migrate.test.ts`.

## Server-held credits: the claim split (GH-1680 C10)

- **Why.** C6's seed inside the claim left the claim's worst case at 49 of D1's 50 queries an invocation (a session's first
  request of the day, a stored campaign, two lost batches). C10 moves the credits work out of the claim.
- **The claim reads the credits in no query of its own.** The flag, the member's `brigade_state` row and the `migrate` mark are
  sub-selects of the claim's first read (`CREDITS_FACTS_SQL`, `credit.ts`), each gated on `flags.credits` inside the SQL, and
  the state answer reuses the row that read. It writes nothing of the credits but one guard (`revisionGuard`): the row it
  priced against, or, with no row, "no row appeared". Worst case 41 calls (40 on a session seen today), flag open or closed:
  the dev-alone claim's count (PR 1728). Closed, it answers and writes the same bytes whether or not the member holds a row.
- **The seed is `POST credits/settle`** (`credit-settle.ts`), its own invocation (worst case 32, a lost race on every try):
  `readOrSeed` from the stored campaign the claim leaves (the device's when the member had none, else the member's, so Q5
  holds: a second device's credits stay in its `claim` slot), journalled `via: 'settle'`, aligned with the wallet it reads and
  guards; and it persists a row's pending branch-open settle. With no row and no campaign it answers `credits: null` and
  writes nothing (the C6 wipe bug cannot return); migrated before with the row gone, `credits: null`, never 409.
- **The marker** is the claim answer's `state.credits: null` (open, no row). The app's sync loop queues ONE `credits.settle`
  outbox op per loop when a state it reads says `credits: null` beside a campaign (`sync.ts`, `queueSettle`); a 404 drops it
  and re-reads the state. A settle that never arrives loses nothing: every other credits route seeds lazily the same way.
- **Pricing without a seed.** The claim's coin Stores price against the row, or, with none, against what the seed WILL hold
  (`seedPreview`, pure, aligned with the wallet the claim read), so hole 3 holds across a claim: a device's branch-2 coin tier
  against a stored pick 1 is not carried (`credit-settle-branched.test.ts`).

## BRANCHES_OPEN is one-way (the lead's ruling, 22 Nov)

- **The ruling.** Once `BRANCHES_OPEN` (`packages/data/src/branches-open.ts`) has been opened in production, closing it is a
  ROLLBACK that needs its own design, never a flip back. Treat a close as that, and do not reopen after one.
- **Why.** While closed, `settleEntitlement` strips the coin wallet's branch while the `brigade_state` row keeps its pick. On
  reopen the wallet comes back as branch 1 with a legacy marker while the row can still hold pick 2: hole 3 (the account
  pick equals the wallet branch) breaks, and the marker offers a SECOND free Switch, never journalled (the `'branches'`
  nonce is spent once). It cannot mint credits: a Return refunds `fork.price` against a tier bought at that price.
- **The guard** (`branchesOneWay`, `account/credit.ts`; GH-1680 C10). It reads nothing: while `BRANCHES_OPEN` is false, a row
  holding any pick or legacy marker can only have been written while it was open (closed, the branched table is empty, so
  no route, migrate or settle writes one). Every write through the one writer (`creditWrite`) and every guard of such a row
  (`revisionGuard`, so `brigadeGuard`, the claim's guard and the coin Buy's too) refuses it with 503 `branches_closed` and a
  `console.error` naming the member. Reads (`GET state`, the admin card) still answer. So a close stops exactly the members it
  would misalign until the rollback is designed, and costs no query anywhere (the claim's pin does not move). Pinned in
  `branch-settle-closed.test.ts`.

## Admin members page (GH-695)

Spec: `docs/superpowers/specs/2026-11-14-admin-account-page-design.md`. The page is `/stats/members`; its routes sit under
`/stats/api/members/*` and are handled by `packages/worker/src/admin/api.ts`, reached from `stats.ts`.

- **What shipped (15 Nov 2026).** S1 to S5 and S7 of the spec (PRs 1348, 1353, 1356, 1354): the lookup, the member card, the
  merged journal, coin grant/deduct/set, the Close button, the privacy lines and the view sweep.
- **S6, the credits correction, is GH-1680 C7** (`admin/credits.ts`, `POST /stats/api/members/:publicId/credits`), built
  on the server-held credits rather than on D8's client-trusted design. It needs `flags.admin` open (503 `closed`) AND
  `flags.credits` open (503 `credits_closed`). While `flags.credits` is closed, the card keeps the old read-only reading from
  `campaign_state.brigade` and the form keeps its "Credits can be read here" line. While it is open, the card reads
  `brigade_state`. A member with no row reads as `seedPreview` (what the lazy seed WILL hold) at revision 0, and the
  correction seeds it first (`readOrSeed`, its `migrate` row) in the same batch. A member with no row AND no stored
  campaign has nothing to migrate: the card reads null, and a correction is a 409 `no_campaign` that seeds nothing (the C6
  review's rule: never spend a member's one migrate on an empty account). One batch: the seed, `creditWrite` with
  ONE `credit_journal` row of kind `admin` (nonce NULL, detail `{ mode, before, after, by: 'admin' }`, never the reason),
  the rollback mirror (`mirrorWrite`; a grant appends a `granted` Grant, or the mirror's own bound cuts it on a read), the
  `admin_action` row, the day counter and the `account_op` row. **The floor REFUSES** (409 `range`), as the coin route
  does: no clamp. The range is 0 to `CREDITS_BALANCE_MAX` (10,000,000, pinned to `0005_credits.sql`'s CHECK), at most
  100,000 credits a change, 50 admin writes a day across both currencies. There is no activity guard: a credit write
  never moves the campaign's revision.

- **Two locks.** The `/stats` password (`STATS_PASSWORD`) AND a game session whose member has a row in `admin_member`
  (`admin/gate.ts`). Rotating the password signs every admin out. The lead adds himself with one `wrangler d1 execute`;
  no agent runs it.
- **Writes are off until the flag opens.** The D1 `flags` row `admin` must be `open`; the page's Close button sets it to
  `closed`, and a stolen session cannot reopen it. A missing row means closed.
- **One batch per change** (`admin/coins.ts`): the wallet write, the `coin_journal` row (kind `admin`, coins only), the
  `admin_action` row and the `account_op` row commit together. The target-keyed op id makes a double click or reload
  return the stored answer. The admin's expected revision is checked before any retry.
- **Append-only audit.** Only `admin/admin-write.ts` contains `INSERT INTO admin_action`. Nothing updates one. The only
  deletes are the member tables list (`account/tables.ts`, a member's own deletion) and `admin/view-sweep.ts`, which is
  held to `WHERE action = 'view'`. `read.test.ts` ("the audit table is append-only") enforces all three.
- **View logging and its sweep.** Opening a card writes an `admin_action` row of action `view`, and so does the journal's FIRST
  page (`admin/api.ts`: `card` calls `logView`, and `journal` does when it has no cursor; later pages do not). The page loads the
  card and then that first page (`members-page.ts`: `openMember` then `loadJournal(true)`), so **opening one member card logs two
  `view` rows**. It is the current behaviour, left as built (a journal-only read must still leave a trace), not a bug fix. The daily cron
  (`scheduled` in `index.ts`, with both `ACCOUNTS` and `ACCOUNT_TOMBSTONES` bound, as the accounts chain needs) deletes view rows older than 180 days, the feedback retention.
  Change rows stay while the member does. `view-sweep.test.ts` pins the 180-day edge as a literal; one-line mutations
  (drop the `action = 'view'` guard, `<` to `<=`, unwire it from `scheduled`) each turn it red.
- **Minimum display.** No identity subject, no internal id, no session, no slot, no ledger. The member's export carries the
  admin changes with `by: "admin"` and no admin id.
- **Privacy.** `/privacy` has a "What the team can see" section (D14.1), pinned by `privacy-page.test.ts`. Change that
  text and `PRIVACY_UPDATED` together.
  The text already says the team "can correct your coin or credit balance" (D14.1, written for the finished page); until S6
  ships only coins can be corrected. It also says a log of views is kept for 180 days (the sweep) and a log of changes while
  the account is.
- **Casual queue slice 4 (GH-2877): the identity lock, the casual switch and reports.** Spec: `2026-12-14-casual-queue-design.md`, section 7 items 3 and 5.
  - **Lock** (`admin/queue-lock.ts`, `POST /stats/api/members/:publicId/lock`, body `{ action: 'lock' | 'unlock', days?, reason }`): behind the coin
    route's three gates, one batch of the `admin_action` row (action `lock`, mode `lock`/`unlock`, delta = days, after = until) and one `queue_lock` row per
    identity (google, steam, passkey; at most 4, `queue/lock-key.ts`). The key is `HMAC-SHA256(QUEUE_LOCK_PEPPER, "qlock:" + provider + ":" + subject)`, 16 bytes,
    base64url; no pepper means 503 `no_pepper` and nothing is written. `queue_lock` has NO member column, no foreign key and no trigger, and is not in
    `account/tables.ts`: a deletion leaves it until `until`. `journal_id` is the journal row's id and has no key on purpose. The card's lock line is read from the last
    `lock` journal row, never from the lock table. The retention pass of the cron drops an expired row (`queue/lock-sweep.ts`); the main pass is 49 of 50 and has no room.
  - **Casual switch** (`admin/casual.ts`, `POST /stats/api/members/casual`, `{ value: 'closed' | 'testers' | 'open' }`): `closed` is a brake (works with `flags.admin` closed, no day
    count); the others need `flags.admin` open and count one write; `open` is refused 409 `no_pepper` while `casualMode` would not honour it. Journalled as action `switch`, reason `casual:<value>`.
    `whoami` carries `casual: { value, effective, openOk }`. Nothing here deletes `queue_tester`.
  - **Reads.** The upgrade reads the member's identity rows (1 statement, only with a pepper), then the eligibility statement carries the lock keys as a JSON array (`queue_lock` read inside it): 6 statements worst case, design 7. The entry's `lockKeys` ride
    in its socket attachment, never the object's SQLite; the mint re-check (`MINT_RECHECK_SQL`) is still one statement and reads the lock and, only while the switch reads `testers`, the allow-list.
  - **Reports.** `category: 'report'`, source `match`, `report: { reported_public_id, reason }`, no other id, empty context (`feedback-meta.ts`, `feedback.schema.json`, pinned by `feedback-meta.test.ts`). Own daily bucket of 60,
    private on `/stats/feedback` (no issue link), reported id and note trimmed at 180 days.
    GH-2249 (the chat-safety design's §3.4, D6 v1) adds an optional `report.lines`: 1 to 10 items `{ by: 'reported' | 'reporter', text }`,
    each text 1 to 280 code points, not blank, with none of what the relay's `cleanChat` removes (`\p{Cc}`, `\p{Cf}`: bidi controls, LRM,
    RLM, zero-width; `\p{Co}`, `\p{Cs}`; U+2028/2029. GH-2263: they could garble who said what on the triage page), and the whole
    `report` part at most 9 KB serialised (the Worker's rule alone: the room relays ten lines of 280 three-byte characters, 8,743 bytes
    in a report, so 8 KB would let the reported player make their own lines unreportable). They are the
    reporter's own copy, shown on `/stats/feedback` apart from the table, one `<bdi>` a line, labelled unverified. They live inside the stored
    report part, so the daily 180-day scrub (`purgeExpired`) clears them with the id and the note: no cron or D1 budget change. PR 1502's
    `session`, `map`, seats, guest reports and whole-row `purgeReports` did not survive the reconcile onto this contract.
  - **The app's Report (GH-2911).** "Report player" in a PUBLIC match's pause menu and on its end panel (the chat-safety design's "pause and end
    menus"), opening `ui/report-dialog.ts` (a `.rl-confirm`-family modal, `trackOpenDialog`, Escape closes): a reason from the server's list
    and an optional note (2,000 code points). Public is the tab's stored seat (`ticket-store.ts`'s `public`, written only by the queue's
    hand-over); the other seat's public id rides on `SeatLabel.publicId` through the lobby's hand-over; `net/report-target.ts`'s
    `reportTargetOf` is the one predicate, and `Connected.reportTarget` is absent in a friend room, against the computer and in the campaign.
    The body is `feedback/report.ts`'s alone (`FeedbackSession.report`, never `send`): no player, session or tester id, no commit, no context,
    and `t` floored to the minute (`REPORT_T_STEP_MS`, the manager's privacy ruling; a form note's `t` stays exact),
    and `report.test.ts` pins the WHOLE meta. Same client and gate as feedback (`feedbackSends`), but sent with `credentials: 'omit'`, and a
    report's 403 is a refusal and its 410 never calls `markClosed()` (`ClientDeps.report`), so a report cannot hide the feedback form. A
    send outlives the dialog (the match's end closes it) and is aborted only by the screen's `req.signal`. `reportOfferOf` and
    `pauseOffersReport` (same file as `reportTargetOf`) are `main.ts`'s gates. **After a reload (GH-2919):** a reload of a RUNNING public
    match is told no lobby, so it knows no labels; so the other seat's public id is kept with the stored seat (`ticket-store.ts`'s
    `peer`, this tab's `sessionStorage`) wherever a public seat hears it: the face-off's first lobby (`awaitLobby`, so a reload as the
    room starts, which never runs a hand-over, still has it), a lobby a battlefield loaded before the start waits in (`awaitStart`,
    `keepPeer`), and the hand-over's labels. The reload names it through the same `reportTargetOf`. A seat that never heard a lobby
    naming a member (a guest opponent) has none and offers no Report, as before. A `peer` is kept
    only beside `public` and only as a well-formed public id, on the write AND the read (a friend room never carries one; a malformed
    one offers nothing); it is never this seat's own id, and it goes with the ticket (`forgetSeat`, or the tab closing). Tests:
    `report-target.test.ts`, "Report after a reload".

- **Casual queue slice 2, the rest (GH-2892): tester admin, the cap at the door, the fail-closed mint, refunds, daily limits.** Spec: `2026-12-14-casual-queue-design.md`, sections 3.3, 3.4, 6, 7 item 5 B.
  - **Tester admin** (`admin/queue-tester.ts`, `POST /stats/api/members/:publicId/tester`, `{ action: 'add' | 'remove', reason }`): the coin route's three gates (`flags.admin` closed is 503
    `closed`), one batch of the `admin_action` row (action `tester`, mode `add`/`remove`, before/after 0/1) and the `queue_tester` write (`added_by` = the admin). A change that changes nothing is 409 `no_change` and
    writes nothing; the journal row is `INSERT .. SELECT .. WHERE changes() = 1` after the write in the same batch (`onlyIfChanged`), so a race journals once. Tester (and lock) rows are journalled but NOT shown by the page's journal view, which lists coins and credits; the card shows the state. The card's `queueTester` is read from the table inside the member lookup (no extra statement); the page's "Casual queue tester" section sits under the lock. Pinned in `stats-budget.test.ts` (7 calls, 9 statements).
  - **The cap at the door.** The eligibility statement also returns the day's public places used (`rate_day`: the public row, the open places and the total, named in `queue/public-place.ts`); `upgrade.ts` answers `closed{cap, until}` after the switch, tester, age and lock reasons,
    with no object request and no extra statement (3 on a plain upgrade in the test, 6 with the pepper, at most 7). `QueueIo.refuse` takes `until`.
  - **The fail-closed mint.** `admitRoom(.., { failClosed: true })` (`match/room-budget.ts`) turns a missing database, a throw and a timeout into a refusal; `mintRoom` answers `why: 'count'`, no room is made, and the object requeues both players
    (`requeued`, wait kept). Friend rooms still fail open: they are a person's request behind `ROOM_LIMIT`.
  - **Refunds.** The check that finds a public room over WITHOUT starting (expired, a no-show, a face-off leave) queues one refund (`owed`, claimed once by `finishOffer`) and `refundOwed` gives the place back to the DAY IT WAS CHARGED to
    (`offer.day`) with one bounded statement; a room that started keeps its place. A room made and charged but never announced (a seat left during the mint, a token that would not sign, a row that would not write) is given back at once
    (the give-back slot `MINT_CALLS` already holds). A refund that fails is logged and is an over-count, never a lost room. A public count that timed out and lands later makes one more call (its give-back); `mintRoom` reserves that slot with `onCall` when the count fails, so a wake's real calls stay within 45. The poll guard needs room for a poll AND its refund (`calls + 2 <= WAKE_CALLS`).
    Bounds, measured in `queue/public-limits.test.ts`: 8 mints and 8 refunds in one wake is 25 statements; every create failing is 31 statements and exactly 45 outside calls (6 checks fit, the rest wait).
  - **Daily limit** (`QUEUE_LIMITS.publicPerDay`, 6 a MEMBER, `closed{daily, until}`): counted from the object's own `offer` rows (column `day`, the day minted, with the seats' member hashes `s0`/`s1` already on the row),
    so there is no row of its own and `queue-budget.test.ts` is unchanged. A room counts from its mint until the check finds it ended without starting (`outcome` 2). Read at the join and again at each mint. The rows are kept for their UTC day past the rematch hold and deleted by the first sweep after that (the alarm is armed for midnight while any exist, so a late room's row goes within about an hour after its `keep_until`, not at midnight sharp).
  - **No address key stored by the object** (the lead's ruling, 21 Dec 2026): nothing the object stores pairs an address key with a member hash. The entry's `netKey` lives only in memory while it waits, as before. `public-limits.test.ts` ("no stored row carries an address key") reads every table of the object's storage after a mint, a start, a refund and a refused mint.
  - **Per-address limit (GH-2910, the fold-in, ruled 21 Dec 2026):** `QUEUE_LIMITS.publicPerNetDay`, 6 public matches an address a day, counted in D1's `rate_day` (scope `queue-ip`, key the entry's `netKey`, the day's keyed hash of the address, the /64 for IPv6) IN the public charge's own statement (`match/room-budget.ts`, `PUBLIC_NET_ADMIT_SQL`: the public row and the two seats' address rows, all three or none, under every cap at once). It adds no statement, no object row and no cut to `mintsPerWake`; the give-back of a room that could not be made is one statement over the three rows (`PUBLIC_NET_GIVE_BACK_SQL`). Three facts a change will get wrong:
    - it counts matches MADE, not started (the lead accepted this): a room that never started gives back its place (`refundPublicPlace`) but NOT its address counts, because no key is kept past the mint. A room charged but never announced (`giveBackAbandoned`) keeps them too;
    - each seat's count is today's rows of its `netKey` AND its `netPrev` (the guard sums both, the bump goes to `netKey`), so mints after 00:00 under yesterday's key count against a fresh entry of the same address;
    - a refused charge does not say which cap refused it, so the mint reads why (`netsOver`, one statement, in the slot the creates would have used): an over seat is `closed{daily}` and the other is requeued; a full public row, open places or total is the day's `cap` for both; neither (the counts moved between the two statements, e.g. a late charge given back) requeues both and closes nobody. The door reads the same count first (`net_n` in `ELIGIBILITY_SQL`, summed over the entry's `netKey` AND `netPrev` for today) and refuses `closed{daily, until}` before the object is reached, at no statement;
    - the midnight edge that is left: an entry that joined before 00:00 UTC carries yesterday's key and never knows today's, so its mint after midnight cannot see rows written under today's key. One extra match at most per entry waiting across midnight. `public-limits.test.ts` pins it.
    The wake worst case where every mint is refused by an address is 33 statements (1 flag + 8 x 3 + 8 refunds), pinned there. The cost the ruling accepts: one address with 5 fresh accounts (`NEW_PER_IP`) at 6 a day each could take 30 public rooms, more than the 22-place public cap, until the per-address slice lands.
  - **Merged state (GH-2879, PR 2890, is in).** A public room is the `rooms/public` row, admitted by `ADMIT_SQL` only while that row is under 22, the open places (`public` + `guest`) under 30 and the day's total (the legacy `all` row too) under 37. The door reads those same three sums inside the eligibility statement (`publicCapReached`, `queue/public-place.ts`; still one statement), so the upgrade's `closed{cap}` comes after the 22nd public place or the 30th open place or the 37th room, whichever is first: it never admits a join the mint will certainly refuse. `admitRoom`'s `failClosed` (a public mint) refuses on a missing database, a throw in the address count or `ADMIT_SQL`, or a timeout, gives back what it took, and gives back a count that lands after its timeout; friend rooms still fail open. `PUBLIC_PLACE_KEY` is `ROOM_PUBLIC_KEY`, and `public-limits.test.ts` ("the cap read, the charge and the refund name ONE row") is the guard that the three agree.

- **The coin ceiling.** Accounts spec section 2.4's 925 now reads "plus coupons and plus admin grants, journaled".

## The slow-frames suggestion (GH-1413)

`ui/frame-probe.ts` measures, `ui/quality-hint.ts` asks, `settingsDeps.set` is the only write. After the no-graphics notice (`ui/no-gpu.ts`, which owns software renderers) `main.ts` mounts `watchQualityHint`. On a shell screen (menu, campaign, brigade, free-play) it drops 30 frames, measures 90 intervals, and calls frames slow when the **median** interval is at or over 33.4 ms (more than half the frames slow). It then shows one card, "Switch to Low quality" or "Keep my setting", and a preset applies at the NEXT mission's boot (`packages/render/src/quality.ts`), never to a running one.
- **Nothing automatic (lead, 10 Oct).** Showing the card changes no setting; declining, Escape and a disposed card do not either. `setQuality` is called from the accept button's handler and nowhere else. `quality-hint-wiring.test.ts` pins that `main.ts` hands the chunk `settings: settingsDeps` and that `quality-hint.ts` and `software-hint.ts` write only through its `set` (never the store or the key).
- **Why the median.** The declined auto step-down (PERFORMANCE.md) called an opening slow at 5% of intervals over 33.4 ms and would have fired on the reference M3 Pro Retina (11-18% at `high`). Half the frames over the line is above that reading and under the worst throttled cell (64.8%). The constants are those doc readings; no browser measured them for this change (the cloud has none), and the hardware sweep under GH-1413 is what confirms them. Retune in `frame-probe.ts`, with `frame-probe.test.ts`'s Retina and throttled series as the oracle.
- **Voided, never guessed.** A hidden tab, a 2 s stall, leaving the shell for a mission and 12 s without a full sample all void the sample; a short sample is never slow.
- **When it may show.** Production build on a real host or the desktop build (`shell/player-host.ts`'s `playerHost`, GH-1418; telemetry, accounts and feedback keep their own gates) or `?qualityhint`; never for a software renderer, a saved Low preset, a player who has answered (browser store key `lions.qualityHint.answered`, set by either button; asked once, ever) or over another dialog. The scrim class `rl-quality-hint` is in `isDialogOpen`'s list.
- **The software-rendering line (GH-1413 G1).** On a software renderer the same lazy chunk mounts ONE status line instead (`ui/software-hint.ts`, `.rl-software-hint`, not a dialog: no trap, no key swallowed, shown only while `inShell`), "Switch to Low" or "Dismiss". Same gate as the card; not on Low; answered once, ever, in `settings.hints.software` through `settingsDeps.set` (a blocked store keeps the answer for the page only). The renderer is `gpuName()`'s, re-read from a throwaway context through `gl.RENDERER` when that is null or empty (masked); `no-gpu.ts`'s `isSoftwareRenderer` is still the one classifier. **Captures never see it, twice over:** every tool serves on localhost, where the gate is shut, and `tools/src/ui-review/music-off.ts` seeds `hints.software: true` beside `intro.seen`; `music-off.test.ts` feeds that seed to `softwareHintWanted` with the gate forced open.

- **The computer seat (GH-1388).** `/versus` offers "Play a basic computer opponent": the arena's `rush` script as seat 1 of an OFFLINE versus match, no flag and no URL parameter typed by the player. The lobby arms the match in `net/offline-slot.ts` (module state, one realm) and navigates to `/free-play/<map>?net=OFFLINE`; `connectMatch` takes it, and a reload or stray link finds nothing armed (`OfflineMatchGone`, back to `/versus`) and asks no server. `OFFLINE` is seven characters, a real room code is six without `-`, so it cannot collide. **The script and its view moved, not copied:** `order-desk`, `view`, `economy-view`, `win-rule`, `fog-tracker` and the policies (`rush`, `passive`) now live in `packages/app/src/net/computer/`; the same names in `tools/src/net/` are one-line re-exports, so the arena plays the very same code (a test pins `players.rush === rush`). `@lions/render` exports `computeFog` for it. `ComputerSeat` reads only `sideView` (this seat's own fog, the harness's observation) and issues `Command`s through the arena's `OrderDesk` (<= 4 a flush, one flush per 20 ticks), first decision at tick 100 and then every 100 (the arena's realtime cadence). `OfflineMatchTransport` is a `LocalTransport` with a second seat (`local` is true, so pacing, pause and speed are single-player's), and a batch never crosses a decision tick. `main.ts` attaches the world to it and, in the local branch, ends a `versusRoom` match on the sim's own result. It builds nothing: `rush` has no build order, so the opponent fights with the force it starts with, and the lobby note says exactly that. **Mirror pairings only (stalemate sweep, 260 headless runs):** the lobby hides the seat on `kdf`/`sarim` and `offlineConfig` throws for them, because `outcomeOf` counts a side standing while `production.canField(side)`, the human's untouched purse keeps them standing, and the computer never builds, so every economy cell ran to the 25-35 minute cap (0 of 120 ended). Economy pairings wait for a computer that builds. **`ComputerSeat.sweepStragglers`:** `rush` orders only units idle AND within `RUSH_HOME_TILES` of home, so a unit that stopped away from home was never ordered again (32 of 70 passive mirror runs never ended). Each decision the seat attack-moves every own idle, armed, mobile, unrouted unit `rush` did not order, on the nearest contact in its OWN fog, else the enemy camp. `rush` is untouched (`players.rush === rush` and the arena/versus probes depend on it). Normal telemetry rules still apply to the page; the match itself makes no request (a fetch/WebSocket/XHR/beacon spy holds zero over a run to a result).
- **Computer levels (GH-1389).** `data/computer/levels.json` (`computer_levels.schema.json`): easy, medium, hard, each a STATED handicap on the computer's FORCE SIZE and nothing else: `withhold`, PER FACTION the computer plays (lead ruling, 19 Nov 2026), the units of that faction's placed force it leaves at home: `kdf` (`VERSUS_KDF`) easy both Lavis, medium one, hard none; `sarim` (`VERSUS_SARIM`, option A) easy 8 of the 14 Kornets (`atgm_cell`), medium 4, hard none, 27.9% and 14.0% of the Sarim force's 6,736 against KDF's 27.2% and 13.6%. `validate:data` checks each row against THAT faction's placed force (read from source, `placedForcesFromSource`; membership, never the unit's `faction`, since `gun_truck` is `rif`), at most the count it fields, easy ⊇ medium ⊇ hard, strictly ordered by value. `offlineConfig({ ..., level })` writes the row for the computer seat's faction (`withholdOf(level, faction)`) onto the COMPUTER seat's `SeatConfig.withhold` (`@lions/net`; `validateConfig` refuses it on a human seat or a sandbox config), only when it names something, so no level and `hard` mint the very config of before; `buildMatchWorld` hands it to `versusSpawns`, and `versusForceOf(faction, withhold)` drops the LAST placements of each named type. The sim only sees fewer spawns, and the config carries the handicap, so a replay or a restore rebuilds the same world. There is no purse lever (a mirror room has no purse or income) and no field for income or vision: the schema is closed, and `tools/validate_computer_levels.mjs` scans every key for the income and vision vocabulary as a second lock (`levelBoosts`, which the ladder prints). The lobby does not offer a level yet: `playComputer` arms no `level`, so the lobby plays today's computer, which is `hard`. `pnpm computer:ladder` (`tools/src/backtest/computer-ladder.ts`) plays every level against three fog-honest plans (`passive`, `rush`, `sensible`) on every open map, 30 seeds a cell, and gates the order: pooled over the maps each level must beat the one below by MORE than 5 points, and in one map a lower level may beat a higher one by at most 20 (`computer-ladder-gate.ts`). It takes minutes, not hours (a match is 0.2-1 s). `--cells=map:matchup[:winMode]` plays other cells (`wadi_tarfan:kdf:camp,wadi_tarfan_l:kdf:camp` seats a SARIM computer, the only cells that do) and gates each computer faction apart; a camp cell's `passive` plan loses its camp at every level, for either faction (the gate's passive rows fail there at a 100% ceiling: 19 Nov reading in GH-1389's Sarim-withholds PR). **Economy cells (GH-1391 row 7).** `--economy` plays every open cell whose pairing puts the seats on different factions in annihilation (`tel_marum`, `wadi_tarfan`, `wadi_tarfan_l`, each as `kdf` and `sarim`: the skirmish economy, a purse a side and the income zones; the mirror and the win modes hold neither). Each match asserts its world really stands them (`economyLive`) and records them in the run. The economy numbers are REPORT ONLY (their order is printed, never gated: nothing is tuned); what IS gated for every cell that is not the default one is COVERAGE (`shortfalls`): a cell short of `--seeds` games on any plan or level fails the run, so a run that saw nothing cannot pass. The default mirror run is unchanged byte for byte (36 games over two maps compared against dev).
- **Computer levels PLAY differently (GH-2059).** `packages/app/src/net/computer/level-behaviour.ts` is the one table: `easy` no scout, no retreat, the march walks at the enemy camp whatever it sees (`target: camp`); `medium` one scout, no retreat, the march goes where the contacts are (`contacts`, the commander as it was); `hard` scout, retreat, and the march takes the weakest contact in sight first (`weakest`: least `cost x hp`, ties by nearest the camp, then id). It is in the app and not in `levels.json` on purpose: the catalogue is a closed force handicap and its gate scans for vision vocabulary (`scout` is on the list), and a level never sees more, only decides differently. `commanderOptionsOf(undefined)` is `{}`: absent a level the commander is today's, byte for byte (`computer-seat.test.ts`). `CommanderOptions.target` and `PolicyResult.target` carry the choice into the seat's straggler sweep too (`aimOf`), so it holds for every order the seat gives. The sim is untouched (no SIM_EPOCH or golden move). `pnpm computer:levels` (`tools/src/backtest/computer-level-behaviour.ts`) taps the seat's orders per level against one fixed plan and reports scout orders, the march's camp share and retreat orders, and fails if two levels play the same in kind (`identicalLevels`; the colocated test watches it go red when medium is made hard). Win-rate order is still `computer:ladder`'s.
- **Every level marches as a group (GH-1626).** `LevelBehaviour.group` (true on all three; `commanderOptionsOf(undefined)` is still `{}`) becomes `CommanderOptions.group`: at the first decision with units to send, the commander takes the slowest `speedOf` among them as the pace and holds every faster unit (a "pacer") to a leg along its line to the march point, `pace x groupSlack x (elapsed + one decision)` tiles from where it stood, re-ordered at each 100-tick decision; a pacer is released when its leg reaches the target, or when it stood on its tile for two decisions running (blocked), and a pacer taken by a defence order or in `keep` is skipped, not released. Why: a Sarim `gun_truck` (2.0 tiles/s against the Kornet team's 0.7) razed the human camp alone at 35 s on Wadi Tarfan Large at every level. The levels differ by `groupSlack` (easy 1, medium 1.15, hard 1.5: the looser, the further the fast units lead) and Hard's `retreatRatio` (3: it walks home only from a foe worth more than three times it; at 1 it shuttled home and back under fire and lost to a rush more often than Medium). Measured on `pnpm computer:ladder` (30 seeds, four camp cells) the camp now lasts Easy > Medium > Hard and the computer's wins against a rusher rise Easy < Medium < Hard in both matchups; `levels.json`'s withhold numbers and the sim are untouched. Grouping alone (all three at slack 1, retreat ratio 1) left Medium beating Hard against a rush, because retreat is what costs Hard against a rusher. Witnesses: `group-march.test.ts` and the retreat test in `commander.test.ts` (colocated), and `tools/src/computer_group_march.test.ts` (the camp order on Wadi Tarfan Large as a MEAN over a block of seeds, as shipped and by behaviour alone; one seed cannot carry it: against the KDF computer a seed's Medium-over-Hard lead spreads by 8.5 s around a mean of 10.7, roughly half of it Hard's extra Lavi and half its `groupSlack`. Against a passive camp `groupSlack` is all that separates the KDF computer's Hard row from its Medium row (the same time on 200 of 200 seeds with the slack alone changed), and the Sarim computer's Hard row buys nothing over Medium's there: its 31 s lead is its four extra Kornet cells; the numbers are in that file's header).
- **The computer plays the flag (GH-3296).** In a flag room, and only there (the view carries `flags`, the public board `flag-view.ts` gives both players), the commander runs one more task before the others. A GUARD stands in the seat's own flag ground, because one unit inside stops a raider's count: by level (`LevelBehaviour.flagGuard`), Hard and the seat with no level post the cheapest `armoured` ground unit (front armour above `SOFT_PENETRATION_CEILING`, armed or not, so an armed jeep cannot shoot it off the flag), Easy and Medium the `cheapest` ground unit. A RAIDER, the fastest ground unit at home at the first decision, goes with a `move` to the enemy flag ground and is never replaced: by level (`flagRaid`, `flagRaidFromSeconds`), Hard goes `round` by the flank corner (its own camp's column, the enemy camp's row) at once, Medium goes round too but is kept at home until the room clock reads 255 s (75 s after a flag room's bell), Easy sends `none`; `straight` is left as a switch for a reading. The HOLD: a ground unit idle in the enemy flag ground is kept there. The ANSWER: an enemy on the seat's flag ground (count running or contested) sends every idle unit at home onto it, and the answer is never one unit alone: with fewer than two answering, the nearest ground units in the field are called back together to make two, and whoever answers is the flag task's until the board reads open again. The GOAL: the march and the seat's sweep (`sweepViewOf`, `PolicyResult.goal`) go to the enemy flag ground where they went to the enemy camp. Nothing is carried in this rule, so nothing is brought home. `CommanderOptions.flag: false` switches all of it off; `flagGuard: 'none'`, `flagRaid: 'none'` and `flagGoal: false` take one part out for a reading. A room with no board gets the same orders byte for byte (the probe's `orderDigest`, 336 games). Why each choice, with the readings (a raider sent round by every level beat both flag-blind ladder plans 240 games of 240; a soft guard lost the flag 7 to 15 times in 64, an armoured one 0 or 1) and what they do not show: `docs/net/computer-seat-cells.md`, "The flag rooms after GH-3296".

## The "What's new" panel (GH-1622 PR B)

`ui/whats-new.ts` (panel and wiring), `ui/whats-new-notes.ts` (the lazy loader), `whats-new-store.ts` (the seen version). `showMenu` hosts all of it; `main.ts` is not involved.
- **The version is `__APP_BUILD__`** (root `package.json`, `X.Y.Z`), the name the release step gives `data/release-notes/v<X.Y.Z>.json`. Not `__GAME_VERSION__` (major.minor).
- **The notes load lazily.** `import.meta.glob('../../../../data/release-notes/v*.json')` without `eager`, through `importWithRetry`: each file is its own chunk, and `next.json` never matches. A missing directory, a missing file, a bad shape, the wrong `version` or three empty lists all read as "no notes". `whats-new.test.ts` reads the source and fails on an eager glob; the bundle census does NOT see one (its FINDINGS stayed `none` with `{ eager: true }`, which put the note text in the entry chunk), so the source test is the guard.
- **Auto-open** needs all of: the gate (`playerHost`, a production build on a real host or the desktop build, or `?whatsnew`; never `pnpm dev`, tests, CI or a harness, so `ui:shots` and `ui:routes` never meet it), a version this browser has not been shown, notes with at least one line (so a first visit to a build without notes opens nothing), and no other dialog open when the notes land. The version is marked seen only when the panel opens WITH notes (by itself or from the button).
- **`lions.whatsNew.seen`** has one reader and writer, `whats-new-store.ts`, on `safeStorage` plus try/catch, and the page holds what it marked in memory, so a blocked store still opens the panel once per page load. It is not in `lions.settings` because that blob's one writer (`main.ts`'s `settingsDeps.set`) persists its in-memory copy, which would undo a field the menu wrote itself.
- The dialog is a `.rl-confirm`-family modal (`trackOpenDialog`, focus trap, Escape, capture-phase key guard), so `isDialogOpen()`, `closeOpenDialog()` and `Router.unmount()` treat it like a confirm. The menu's disposer closes it.

## The browser demo (GH-2047, premium P0e)

**HELD OFF (the lead, 12 Dec 2026, "Hold the cut"): `WEB_DEMO_OPEN` in `shell/demo-cut.ts` is `false`, so the deployed browser game plays the whole game, as v0.136.0 did, and nothing below reaches players.** `main.ts` turns the cut on through that one constant (`setWebDemo(WEB_DEMO_OPEN && isWebDemoHost(...))`); flipping it to `true` brings the six-mission cut back, with a release-notes line for it (the old one was removed with the hold). `shell/web-demo.test.ts` pins the off state on the deployed host and the on state through `setWebDemo(true)`.

The deployed web game plays the tutorial, First Light and Beit Sahwan I to IV (`WEB_DEMO_MISSIONS`, which `shell/web-demo.test.ts` pins to those six ids as literals, every one a mission on disk); `tools/desktop/demo.json`'s `missions` is null, pinned by the same test, so the desktop ships the whole game (GH-2079). The desktop build, `pnpm dev`, CI and every test play everything. The cut is switched at RUNTIME by `setWebDemo(isWebDemoHost(...))` in `main.ts`, before anything asks for the world, and `isWebDemoHost` is `feedbackSends`' rule (production build, not a local host) minus the desktop page. **CI never sees the cut**: `ui:routes` and the golden gate run on `localhost`, so the gate is proved by `shell/web-demo.test.ts` with an injected host, not by a browser walk. A route outside the cut mounts `ui/demo-gate.ts` (the "why" and the full-game row) in the browser demo; the desktop demo's baked cut keeps its silent leave (GH-1418). `FULL_GAME_URL` is null until a store page exists, and the screen draws no link while it is null. Known gaps: `/replay` of a mission file outside the cut is not gated (watch-only, and a file comes from the full game).

## Telemetry intake is limited by what it stores (GH-3004)

`POST /api/events` (`packages/worker/src/ingest.ts`) keeps its three day budgets (`INGEST_DAY`: an address 600, a player 600,
everyone 5,000) and its 64 KiB body cap. Three things are added, with no table and no migration.

- **A flush counts once for each started 16 KiB it stores** (`INGEST_UNIT_BYTES`), against all three budgets. What it stores is
  `JSON.stringify` of the events kept, in bytes, not what was sent. Measured with the app's own builders and shipped content,
  every field at its maximum: an ordinary 30 s window in a mission is 4,732 bytes, the flush a mission end triggers 5,973, a
  mission ended with the next begun and the page closed 13,039, and a typical flush 219 to 520. All of those count once, as
  before. Only a run of purchases between two flushes fills the game's own packing limit (`SENDER_MAX_BYTES`, 48 KiB), and
  that counts three. The body cap is NOT lowered: the game packs to 48 KiB by itself, so a lower cap would drop honest
  flushes, and cached older builds would go on sending them.
- **The whole telemetry database has a line, `DB_FULL_BYTES` (320,000,000 bytes).** D1 reports the database's size with every
  write (`meta.size_after`, on `run()` and on each statement of a `batch()`). A flush whose own write leaves it at or past the
  line is stored, writes today's `ingest-full` row in `rate_day`, holding the size read, and sets the KEPT STATE: the `flags`
  row `telemetry` with the value `full` and the time of the crossing. The one read every flush makes before any write reads
  the three counts, that row and that state in one statement, so a flush that makes its read after that is refused and
  writes nothing. Feedback, crash reports and everything else in that database keep the room above the line.
  `TELEMETRY_DB_FULL_BYTES` (a `vars` value of digits; anything else is the default) moves the line, for a plan with another
  limit.
- **While the state is kept, one flush a day tests the size.** The state does not lapse at midnight, nor over a day with no
  flush, and it does not wait for the daily clean-up of old counters. A day's first flush must win that day's `ingest-full`
  row (`claimTest`: one statement, so one request can take it, and only while the state is still kept; the flushes beside
  it lose it and write nothing), then it is stored and its write is the test. At or past the line the row takes the size
  and the day stays closed. Under the line the state and the row both go, in one write, and the flushes after it are
  stored again.

Things a change will get wrong:
- The response is 204 whatever happens, so the only trace of a refusal is in the database: a day budget at its cap or the
  `ingest-full` row (both in `rate_day`, kept two days), and the `flags` row while the state is kept. **/stats shows the
  state** (below). The reads, and the two statements that reopen telemetry by hand, are in `packages/worker/QUERIES.sql`.
- **Requests run side by side.** A test database that answers at once runs one request's steps before the next has begun,
  and cannot show what happens between a read and a write. `ingest-size.test.ts` has a `trip` switch that gives every
  database call a round trip, and a `gate` that holds every write until each request has made its read; a rule about "the
  first" or "only one" needs a test with them.
- **On the day the line is first crossed, flushes that had made their read before the first crossing write landed are
  stored too.** The day budgets bound that. A crossing at midnight draws on the budgets of both days, so the line is set
  with room for two days of them above it.
- The day's row means two things by its number: 1 is a test in flight, or one that read no size or whose write failed (the
  day stays closed and the next day tests again); anything else is the size read. The read treats any row as closed. It
  is never bumped as a budget: it must stay out of `bumpAll`'s list.
- The state is the VALUE `full`, not the row: a `telemetry` row holding anything else keeps nothing, and a crossing sets it
  to `full`. A flush that wins the test and whose write finds no room sets the state again, in case it was cleared by hand
  between its read and its write.
- A flush that wins the test and then loses a day budget to a flush beside it gives the row back (`DELETE ... AND n = 1`),
  or the day would close with nothing tested. A flush that read the state kept and reaches its claim after the day's test
  found room takes nothing and is dropped: one flush, in a window of a few database calls.
- **The intake's work is handed to the request's context** (`ctx.waitUntil`, from `index.ts`), which Cloudflare documents as
  running for up to 30 seconds after the client disconnects. Without it a sender that hung up between the claim and the
  store could leave the day closed with nothing tested.
- **Room is seen a day late.** The daily purge runs at 03:17 UTC and a day's test is its first flush after midnight, so room
  the purge makes is first seen by the next day's test. The same holds after a delete by hand, unless the two reopen
  statements in `QUERIES.sql` are run too.
- Checked on the local runtime (Miniflare): the size is in bytes, in 4,096-byte pages, and it FALLS when rows are deleted
  (2,000 rows of 10,000 bytes read 20,639,744, and 159,744 after their delete). Cloudflare's API reference gives the figure
  "in bytes" and does not say that it falls after a delete; nobody has checked that in production. If it did not, no test
  would ever find room, clearing the state by hand would only let one flush in before it is set again, and telemetry
  would stay at one flush a day until the line is raised.
- `db-size.ts` is the one reader of `size_after`. A figure under one 4,096-byte page, a missing one and one that is not a
  number are all NO READING: nothing is set and nothing is cleared, and it is never taken for a full database or an empty
  one. A runtime that stopped returning the figure would have no line, and nothing in the intake would say so;
  `db-size.test.ts` and `public-rows-budget.test.ts` read the local runtime's own figure, and fail then.
- **/stats shows the size and the line**, one line under the controls: "Telemetry database: 123 of 500 MB. Reports are held
  back from 320 MB." (megabytes of a million bytes; `DB_LIMIT_MB` in `stats-page.ts` is the Free plan's limit, a constant;
  the 320 is `lineBytes`, the line the Worker is running with). It rides the read the page already makes,
  `/stats/api/reach` (`dbBytes`), which is why that read ends in `.all()`: `first()` returns no size. No query is added.
  With no reading the line is hidden.
- **/stats says when telemetry is held back**, in a bold line under that one: since when (the `flags` row's time), the last
  size a write read with its day, and the last day whose test read none. Those two come from the day rows, which are kept
  two days, so after two days with no flush at all the line gives the time alone. It is `held` in the same read
  (subselects of that statement; null while nothing is held back), so the numbers standing still on the page have their
  reason beside them.
- A day budget refuses when the count and what the flush counts would pass the cap, so a counter can stop short of its cap
  (598 of 600 with a flush that counts three).
- `ingest-size.test.ts` holds the rules with literal numbers. Its fixture builds a valid flush of an exact stored size from
  account events (bulk) and error events (the remainder), because 50 error events alone store under 16 KiB.

## The `?fresh` landing asks on a player's host

`shell/new-campaign.ts`'s `freshLanding` runs once at boot, before the router exists. Off a player's host (`playerHost`
false: `pnpm dev`, tests, CI, every harness, `vite preview`) it is the silent form: the purge on any landing that is
not a mission, and nothing on the way into one, where `fresh` stays on the address and means "run this one against an
empty ledger".

On a player's host (the deployed site or the desktop build) the flag changes nothing unasked:

- With any of the three things a new campaign removes stored, it puts the menu's own "Start the campaign over?"
  question (`askNewCampaign`) and purges only on a yes, on the way into a mission too. "Stored" is the ledger key or
  the tutorial flag as stored, a per-campaign pay record in the account, or an account whose text is not JSON.
- After a no, boot stops and the page loads again without the flag (`withoutFresh`), so accounts and the store are
  chosen as they would have been with no flag.
- With nothing stored it neither asks nor purges, so no stored byte changes (the silent purge writes a stored
  account back as this build reads it).
- The flag never stays on a player's address (`freshStays`), a mission's included: every mission there runs on the
  store.
- A boot that asked sends no `boot` telemetry time: the wait is the player's.

The question is awaited before `new Router`, so no listener can navigate under it; do not move it below the router
without closing it from there (`closeOpenDialog`). To see it locally the page must read as a player's host: a
production build served under a host name that is not this machine's (tools and CI never do this).

## Rounds left, on the card and the chip (GH-3264)

A weapon may carry a `magazine` since GH-3016. The unit card and the group's chip say how many rounds are left, from the
sim's own stores: `state.storesLeft[id * 2 + slot]` beside `unitTypes[..].weapons[slot].magazine` (-1 is the unlimited
stock). The app keeps no count. `ui/rounds-card.ts` turns those into facts and lines, with no DOM and no `Sim`.

- **Three shipped teams have a magazine** since GH-3285 (`at_team`, `at_nlos_team`, `atgm_cell`), and only their cards and chips show a
  line. `rounds-hud.test.ts` reads the whole roster: those three say "Rounds 4 of 4", and every other unit says nothing.
- **The card** has one line a weapon with a magazine, in the condition line beside APS. A unit with one weapon says
  "Rounds 3 of 4". A unit with more names the weapon, also when only one of them can run out.
- **Empty is said in words** ("No rounds left (0 of 4)"), in the warning ink, with `data-rounds="empty"` on the line.
  Do not make it a colour alone.
- **The chip** sums its units a weapon slot ("Rounds 5 of 12", or two sums for a type with two magazines) and counts
  units with a weapon at zero beside the sum ("· 1 empty"), because a sum hides one empty unit among full ones. A chip
  that stands for one unit does not count it: "Rounds 0 of 4" already says so. It sits
  under every combat state and under "aboard", and over APS, a formation and "moving".
- **An enemy's count is never shown**, on its card or its chip.
- **Only a unit's first two weapons have stores** (`STORES_SLOTS`); the loader refuses a magazine on a later one.
- **A low stock (GH-3284)** is the same line in the warning ink, `data-rounds="low"`, once the count is at or under the
  weapon's `holdLast`, with a note after it ("last 2 kept for vehicles and aircraft"). A weapon that keeps none is never low.
- **The restock clock (GH-3284)** is a line of its own (`restockCardLine`), so the approved count line never changes. It says
  what `sim.restockState` and `sim.restockTicksLeft` answer and works nothing out: "next round in 9 s", or why it waits
  (moving, just fired, under fire). A team out of every supply point's reach is told how to restock only when it has nothing
  left, and one inside a building that the building is the reason (the sim restocks nobody indoors). The `RESTOCK_*` codes are COPIED, since `@lions/sim` does not export them; `rounds-card.test.ts` reads each against
  `sim.ts` and goes red on a seventh.
- **A carrier whose aura restocks** says so on its carry line, beside its seats. A camp or a workshop has no card, so it says
  nothing: the team beside it does.
- **The feed (GH-3284)** has two minor lines, `alert.roundsOut` and `alert.roundsFull`. A team in a fight beside a carrier
  fires each round as it gets it, and the sim raises `storesEmpty` every time, so `AlertState.roundsOut` remembers who was
  told, and a second run-out is news only once the team has held two rounds or more since. A unit with a weapon that never runs out is never "out". The state is not in a
  mission save, so after a load a team that was empty is not told "full again", and may be told "no rounds left" once more.
- **A click on an enemy with an empty team selected** carries a note (`intent.attack.noRounds`), unless the rest of the selection's order
  already has one.
- The lead approved the six GH-3264 strings (`hud.rounds.count`, `.count2`, `.empty`, `.named`, `.namedEmpty`, `.emptyUnits`)
  on 28 Dec 2026. The eleven GH-3284 strings (`hud.rounds.kept`, `.next`, `.waitMoving`, `.waitFired`, `.waitHit`, `.restockAt`, `.notInside`,
  `hud.card.restocks`, `alert.roundsOut`, `alert.roundsFull`, `intent.attack.noRounds`) were approved by the lead
  on 29 Dec 2026. `hud.rounds.next` holds a non-breaking space before its "s", so the seconds never break over two lines.

**Seen in the game, one run (28 Dec 2026, commit 554ef405d).** A production build, `?sandbox=beit_sahwan_outskirts`,
High, headless Chromium on ANGLE Metal (Apple M5 Pro), DPR 2, music off. No shipped unit had a magazine then, so the capture
script gave the Spike team one in the page (4 rounds) and the Lavi two (40 and 8), and wrote `storesLeft` for each
picture; nothing in the build was changed. At 1440x900 and at 1280x720 alike: the Spike team's line is one line and is
not cut at 4, 1 and 0 of 4; the cluster stays inside the window. The Lavi's two named lines beside its APS line wrap the
condition line onto a second line, and its chip ("Rounds 12 of 40 · 0 of 8 · 1 empty") wraps too; neither is cut. Not
seen: two units of one type summed on a chip (the sandbox fields one Spike team), any language but English, and
`?pseudo`. The two chips in that run each stood for one unit and still ended in "· 1 empty"; the next commit
took that off a chip of one.
