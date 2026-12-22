/** The daily account cron (GH-1075 A1): expiries, 36-month idle deletion, and tombstone reconciliation. */
import type { D1Like } from '../d1';
import { RATE_DAY_PURGE_SQL, dayOf } from '../rate-day';
import { OP_TTL_MS, PENDING_TTL_MS, TOMB_TTL_S } from './config';
import { DUE_MEMBERS_MAX, deleteDueStatements, type DueMember } from './delete';
import type { KVLike } from './kv';
import { deleteStatements } from './tables';

/**
 * GH-1432: what one run may cost, counted PER STATEMENT. The Free plan allows 50 D1 queries per Worker invocation, and every sweep
 * `scheduled()` runs shares them (the sum is pinned by `cron-budget.test.ts`). The platform counts a `db.batch()` call as ONE query (D1's
 * limits page, the PM's reading, PR 1518); this code meters every statement of a batch on purpose, as a stricter budget than the
 * platform's, so a run that fits it fits the real limit with room to spare. Under that meter a member's delete is 19 statements, and the
 * cron therefore deletes every member of a run in ONE guarded batch (`deleteDueStatements`), whoever found it.
 *
 * The account share of a run, at worst: the expiry batch, the idle select, `RECONCILE_PAGES` page selects, the one delete batch, and one
 * survivor select when a guard held. What does not fit waits a day, oldest first: nothing is dropped, only deferred.
 *
 * GH-1530: the one batch is one transaction, so a member whose rows make it fail would hold every other member of it, run after run.
 * After `BATCH_FAIL_THRESHOLD` consecutive failed runs (`BATCH_FAIL_KEY`), the runs BISECT the batch that opened the failure
 * (`SUSPECTS_KEY`, GH-2275): each tries the older half of the suspects as one batch, and keeps whichever half holds the failure, so a
 * stuck member is tried alone within `FALLBACK_BOUND_RUNS`, and later arrivals, not being suspects, cannot starve it. A half costs the
 * same 19 statements as the shared batch, so it is all the delete share holds under this meter. A member whose own delete fails alone
 * is recorded (`FAILING_KEY`) and left out of the shared batch, so the next run deletes everyone else. Every deletion still owed
 * after a run has its tombstone re-put with a fresh 90 days, so none expires while the cron works through any number of stuck members.
 * The fallback adds KV reads and writes only, no D1 statement (the record's existence check rides the idle select as a `UNION ALL`), so
 * `ACCOUNT_CRON_STATEMENTS` is unchanged.
 */
const EXPIRY_STATEMENTS = 5;
/** A member with no sign-in for this many days is deleted (spec A4-4: "36 months"). */
export const MEMBER_IDLE_DAYS = 1095;
/** Idle members a run deletes at most; the rest of `DUE_MEMBERS_MAX` is the reconciler's. */
export const SWEEP_MEMBERS_PER_RUN = 20;
/** Tombstone listing pages a run reads, ONE D1 select each (a page holds `LIST_PAGE` keys, bound as ONE JSON array, GH-2310).
 *  2, not 3 (GH-1680 C1, the lead's ruling of 22 Nov): the credits tables took the member delete from 17 to 19 statements, and the third
 *  page paid for them, so the cron's worst case is 49, under 50. A run reaches 2,000 tombstones, fewer when it meets live ones
 *  (`SCAN_LIVE_MAX`); a longer listing resumes from the cursor. */
export const RECONCILE_PAGES = 2;
/** GH-2310: the keys a listing page asks for, Workers KV's most for one `list`. Was 90 (`IN_CHUNK`), one bound variable a key under
 *  D1's 100; the page's select now binds its keys as ONE JSON array (`json_each`), so a page costs the same one statement at any width.
 *  The scan's reach is what the 90-day tombstone rests on: a tombstone nothing else refreshes lives only if the listing wraps inside its
 *  90 days. At 90 keys a page that was 8,100 tombstones (45 runs, every other day, 180 keys each); at 1,000 it is 90,000. */
export const LIST_PAGE = 1000;
/** GH-2310: the LIVE tombstones (their member row still there, and not already queued this run) the scan acts on in a run at most:
 *  one get each, and at most one put or delete. Most tombstones are dead (kept for `gone`) and cost the scan no KV operation; a live
 *  one costs two. 180, the most a run's two pages of 90 could hold, so the run's KV bounds are the ones PR 2302 stated: the widening buys
 *  reach over dead tombstones, never more KV work a run. A page that meets this cap, or `RECONCILE_PER_RUN`, is MARKED where the
 *  scan stopped (`scanTombstones`), so the cursor still moves past what was acted on. */
export const SCAN_LIVE_MAX = 180;
/** Tombstones acted on (pruned or queued for deletion) per run at most. Pruning costs no D1 query, so this cap bounds it. */
export const RECONCILE_PER_RUN = 40;
export const RECONCILE_CURSOR_KEY = 'reconcile:cursor';
const RECONCILE_CURSOR_TTL_S = 7 * 86_400;
/** GH-1530: consecutive runs whose shared delete batch failed, as a decimal string. Not under `tomb:`, so the scan never lists it. */
export const BATCH_FAIL_KEY = 'reconcile:batchfail';
const BATCH_FAIL_TTL_S = 7 * 86_400;
/** GH-1530: after this many consecutive failed runs, the next run starts the fallback (the bisection, GH-2275). Two, not three: the first
 *  failure is retried as it was (a transient D1 error, the realistic cause, clears by the next run). Entering the fallback by mistake
 *  costs little: every half commits, and the run after the last tries the shared batch again. */
export const BATCH_FAIL_THRESHOLD = 2;
/** GH-2275 (the Opus review's S2, and its re-review): the most account-cron runs from a stuck member's first failed shared batch to the
 *  run that tries it alone and records it, when it is the ONE stuck member of its batch. Two failed shared batches, each perhaps after a
 *  retry (4 runs), then the bisection, which no retry interrupts (the re-review's (a)): 7 runs for 40 suspects, not ceil(log2 40) = 6,
 *  since a 3-member half splits 2 then 1, and the member at place 1 goes alone only after the member at place 0 (40, 20, 10, 5, 3, 2,
 *  1, 1). 11 runs; the account cron runs on the MAIN pass only, every other UTC day (`cron.ts`), so 22 days.
 *
 *  It is a bound on ONE stuck member, measured tight (place 1 of 40) in `sweep.test.ts`. No bound in runs holds for every number of
 *  stuck members in one batch (each needs a run alone, and 40 need 80 days of runs at the least), so the tombstone of every deletion
 *  still owed is re-put each run it stays owed (`accountCron`): the deletion is finished, or still on record, before any tombstone can
 *  expire, whatever the count. Compound cases, in days, are in `shell-and-ui.md`. */
export const FALLBACK_BOUND_RUNS = 11;
/** GH-2275: the members still suspected of holding the current episode's failure, a JSON array of id hashes: first the shared batch
 *  that opened it (the counter rising from 0), then whichever half of them the bisection keeps. Idle members arriving later are not
 *  suspects, so they wait for the episode to end instead of each taking a turn ahead of the stuck member. Cleared with the counter, and
 *  re-put by every bisection run. Not under `tomb:`. */
export const SUSPECTS_KEY = 'reconcile:suspects';
/** GH-2275 (the re-review's B1): every member the last run queued from the tombstone scan, or carried, whose delete did not commit
 *  and who is not recorded: a JSON array of at most `DUE_MEMBERS_MAX` id hashes, re-queued at the start of the next run through the
 *  idle select's existence check, so the scan's cursor need not wait on their pages. A suspect waiting for its half, or a member
 *  waiting for an episode to end, no longer holds the cursor on page 1 while every tombstone behind it runs out its 90 days. Rewritten
 *  every run it is not empty (7-day TTL). Not under `tomb:`. */
export const CARRY_KEY = 'reconcile:carry';
/** GH-2275: set while the last run that ran a batch spent it on a recorded member's retry. The next run with anyone else to delete runs
 *  the shared batch instead, so retries take at most every other run and staggered stuck members cannot take every run. */
export const RETRIED_KEY = 'reconcile:retried';
/** GH-1530: members whose own delete failed, `{ [idHash]: day recorded }`. Not under `tomb:`. */
export const FAILING_KEY = 'reconcile:failing';
/** A failing member is left out of every batch for this many days, then retried ALONE (one run's batch); it never rejoins the shared one.
 *  The retry is queued from the record itself (`settleRecords`), so it does not wait for the tombstone scan to find the member again. */
export const FAILING_HOLD_DAYS = 7;
/** An entry whose deletion cannot be confirmed as still owed (its tombstone is missing or unreadable) is dropped at this age. One that is
 *  confirmed owed (the member exists, its tombstone is readable and not older than the member's last sign-in) never ages out. */
const FAILING_KEEP_DAYS = 30;
const FAILING_TTL_S = FAILING_KEEP_DAYS * 86_400;
/** The account cron's worst case in D1 statements: what `cron-budget.test.ts` adds to the telemetry shares. */
export const ACCOUNT_CRON_STATEMENTS = EXPIRY_STATEMENTS + 1 + RECONCILE_PAGES + deleteStatements().length + 1;

/** `tombFresh`: this run wrote the member's tombstone (the idle path), so nothing needs to rewrite it again this run. */
interface Due extends DueMember { idHash: string; tombFresh: boolean }

/** What a run tallies for its log line: tombstones that do not parse to a numeric day (GH-1530: the scan and the survivor step skip them
 *  alike). */
interface Tally { unreadable: number }

/** A tombstone's `lastSeenDay`, or undefined when the value does not parse or the day is not a number. */
function tombDay(raw: string): number | undefined {
  try {
    const day = (JSON.parse(raw) as { lastSeenDay?: unknown } | null)?.lastSeenDay;
    return typeof day === 'number' ? day : undefined;
  } catch {
    return undefined;
  }
}

const IDLE_SQL = 'SELECT id, id_hash, last_seen_day FROM member WHERE last_seen_day <= ?1 ORDER BY last_seen_day LIMIT ?2';

/** What `expireAndFindIdle` found: the idle members queued, and, once the idle select has run, which of the `recorded` hashes (GH-1530's
 *  failing record) still have a member row, with its `id` and `last_seen_day` (`seen`). */
interface Idle { due: Due[]; present: Map<string, { id: string; seen: number }> }

/** The five expiry deletes as ONE batch: sessions, sign-in challenges, pending identities, the 30-day request log and the day counters
 *  (`rate_day`, which holds "credits earned today": the privacy page promises it is deleted after two days). Every statement is an
 *  idempotent DELETE of what is already past its time. GH-1417: `cron.ts` runs it on BOTH cron passes, so a promised delete never waits a
 *  second day. */
export async function accountExpiry(db: D1Like, now: number): Promise<void> {
  const expiry = [
    db.prepare('DELETE FROM session WHERE expires_at <= ?1 OR absolute_at <= ?1').bind(now),
    db.prepare('DELETE FROM auth_challenge WHERE expires_at <= ?1').bind(now),
    db.prepare("DELETE FROM member_identity WHERE state = 'pending' AND created_at < ?1").bind(now - PENDING_TTL_MS),
    db.prepare('DELETE FROM account_op WHERE at < ?1').bind(now - OP_TTL_MS),
    db.prepare(RATE_DAY_PURGE_SQL).bind(dayOf(now) - 1),
  ];
  if (expiry.length !== EXPIRY_STATEMENTS) throw new Error('EXPIRY_STATEMENTS is stale');
  await db.batch(expiry);
}

/** The five expiry deletes (ONE batch), then the idle members, oldest first, each tombstoned before it is queued (a restore re-applies
 *  the tombstone). A member whose tombstone could not be written is not queued: it waits for the next run.
 *
 *  GH-1530: when the failing record (or, GH-2275, the carry) is not empty, the SAME select also reads which of those members still
 *  exist (`UNION ALL` over `id_hash IN (...)`: at most 2 x `DUE_MEMBERS_MAX` hashes plus the two binds, 82, under D1's 100), so a
 *  record entry or a carried member whose member is gone can leave at no extra D1 statement. */
async function expireAndFindIdle(db: D1Like, now: number, kv: KVLike, fail: (err: unknown) => void, recorded: readonly string[] = []): Promise<Idle> {
  await accountExpiry(db, now);
  const cutoff = dayOf(now) - MEMBER_IDLE_DAYS - 1;
  const sql = recorded.length === 0
    ? IDLE_SQL
    : `SELECT id, id_hash, last_seen_day, 1 AS idle FROM (${IDLE_SQL}) UNION ALL SELECT id, id_hash, last_seen_day, 0 FROM member WHERE id_hash IN (${recorded.map((_, j) => `?${j + 3}`).join(',')})`;
  const rows = (await db.prepare(sql).bind(cutoff, SWEEP_MEMBERS_PER_RUN, ...recorded).all<{ id: string; id_hash: string; last_seen_day: number; idle?: number }>()).results;
  const present = new Map(rows.filter((m) => m.idle === 0).map((m) => [m.id_hash, { id: m.id, seen: m.last_seen_day }] as const));
  // A guard, not work done today: SQL does not promise that a `UNION ALL` keeps its parenthesised arm's `ORDER BY` (SQLite does, so on
  // D1 today this changes nothing), and the order decides which idle member a fallback run deletes alone. Pinned by a test that hands
  // the rows back reversed. `sort` is stable, so members on the same day keep the order the select returned them in.
  const idle = rows.filter((m) => m.idle !== 0).sort((a, b) => a.last_seen_day - b.last_seen_day);
  const due: Due[] = [];
  for (const m of idle) {
    try {
      await kv.put('tomb:' + m.id_hash, JSON.stringify({ deletedAt: now, lastSeenDay: cutoff }), { expirationTtl: TOMB_TTL_S });
      due.push({ id: m.id, idHash: m.id_hash, day: cutoff, tombFresh: true });
    } catch (err) {
      fail(err); // one member's failure must not keep the next one's deletion
    }
  }
  return { due, present };
}

/** `save(settled)` moves the cursor past each page read, in order, whose queued members are all in `settled`, and stops at the first one
 *  that is not. `pruned`: the hashes whose tombstone this scan deleted as a cancelled deletion. */
interface Scan { due: Due[]; pruned: string[]; refreshed: string[]; save: (settled: ReadonlySet<string>) => Promise<void> }

const FINISHED = Symbol('finished');

/** GH-2310: the saved cursor. A plain KV cursor (the start of the next page), or a MARK, `{"from": cursor or null, "after": key}`: the
 *  page that starts at `from` (null: the listing's start), whose keys up to `after` an earlier run judged. A plain cursor is never JSON
 *  that opens with `{"from"` (KV's cursors are opaque tokens; `memoryKV`'s are key names), and nothing else writes the key. */
function readMark(saved: string | null): { from?: string; after?: string } {
  if (saved?.startsWith('{"from"') === true) {
    try {
      const v = JSON.parse(saved) as { from?: unknown; after?: unknown };
      if (typeof v.after === 'string' && (v.from === null || typeof v.from === 'string')) return { from: v.from ?? undefined, after: v.after };
    } catch {
      // not a mark: read as a plain cursor, as before
    }
  }
  return { from: saved ?? undefined };
}

/** What to save for the page that starts at `from`, judged up to the key `after`: a mark, or with nothing judged on it, its start. */
function markOf(from: string | undefined, after: string | undefined): string | typeof FINISHED {
  if (after !== undefined) return JSON.stringify({ from: from ?? null, after });
  return from ?? FINISHED; // the listing's start: the same as a finished listing, read from the top
}

/** Reads up to `RECONCILE_PAGES` pages of tombstones from the saved cursor, prunes a tombstone whose deletion a later sign-in cancelled,
 *  and queues each member whose deletion a tombstone records (up to `room`, skipping ids in `known`). Most tombstones are DEAD ones, kept
 *  for `gone` after their member is deleted, so a page can find nothing: the scan is RESUMABLE through `RECONCILE_CURSOR_KEY` (not under
 *  `tomb:`), and a finished listing starts over. A tombstone that does not parse to a numeric day is skipped and tallied, as the survivor
 *  step does (GH-1530), and FAILS the run: it is a live member's unfinished deletion. The rest of its page is still acted on, and the
 *  page is not pinned by it.
 *
 *  GH-2310: a page is `LIST_PAGE` keys, and the scan stops at `SCAN_LIVE_MAX` live tombstones or `RECONCILE_PER_RUN` acted on. A page it
 *  stops on is MARKED: the cursor saved is the page's own start with the name of the last key judged on it (`{ from, after }`), and the
 *  next run lists that page again and skips every key up to that name (KV lists keys in byte order). So the cursor passes what was
 *  acted on, and the rest is read next run, with no second `list` and no D1 statement. A key deleted or expired meanwhile changes
 *  nothing (the security review of this PR: a second listing to cut the page, as first written, failed whenever the scan had pruned a key
 *  before the cut, or a key had just expired, and the page then stayed pinned behind a full queue).
 *
 *  GH-2310: a member in `recorded` (a recorded member confirmed owed this run, GH-1530) is passed over: the record queues its retry and
 *  refreshes its tombstone, it never joins the shared batch, and it settles its page (B1b). Queued from here it only took the queue's room, so on
 *  a page shared with 40 recorded members a healthy owed member behind them was refreshed every run and never queued (wide pages put
 *  them on one page far more often than pages of 90 did). */
async function scanTombstones(
  db: D1Like, kv: KVLike, room: number, known: ReadonlySet<string>, fail: (err: unknown) => void, tally: Tally, recorded: ReadonlySet<string> = new Set(),
): Promise<Scan> {
  const due: Due[] = [];
  const pruned: string[] = [];
  const refreshed: string[] = [];
  // Each page read to its end (or to where the scan stopped on it): the cursor after it, and every member queued from it (or found on it
  // already queued, in `known`).
  const pages: { next: string | typeof FINISHED; ids: string[] }[] = [];
  let acted = 0;
  let live = 0;
  // Workers KV is eventually consistent: a write can take up to about 60 s to be seen from another location. Runs are a day apart, so
  // this read sees yesterday's `save()`; an invocation within a minute of the last (a retry, a manual trigger) may read the cursor before
  // it, or the key it deleted. That only re-reads pages already read: their deletions are guarded and idempotent, and nothing is skipped.
  const saved = await kv.get(RECONCILE_CURSOR_KEY);
  const mark = readMark(saved);
  let cursor: string | undefined = mark.from;
  /** The last key judged on the first page by an earlier run (GH-2310): that page's keys up to it are skipped. */
  let after: string | undefined = mark.after;
  /** GH-2592: KV refused the saved cursor, so this run listed from the start instead, and `save` must not leave that cursor behind. */
  let refused = false;
  // GH-2275 (the re-review's B1): the scan reads on when the queue is full. A member it has no room to queue has its tombstone re-put
  // with a fresh `TOMB_TTL_S` and its page is passed: the listing comes back to it at its next wrap, inside those 90 days on a listing
  // the scan wraps in 45 runs or fewer (the wrap limit, `accountCron`). So a full queue (stuck members and the ones waiting on them) no
  // longer stops the scan reaching an owed tombstone further down the listing.
  for (let read = 0; read < RECONCILE_PAGES && acted < RECONCILE_PER_RUN; read++) {
    let page: Awaited<ReturnType<KVLike['list']>>;
    try {
      page = await kv.list({ prefix: 'tomb:', cursor, limit: LIST_PAGE });
    } catch (err) {
      // GH-2592: a SAVED cursor KV will not take (one past its life: a mark reuses a page's start cursor two days on, or one an older
      // build wrote) is dropped, and the run lists from the start: a re-read of pages, never a skipped one. Rethrown, every run threw
      // on the same cursor until its 7-day expiry. Any other failed list (a later page, or the listing's start) still fails the scan.
      // The run is still RED (the security review of this change): the pages read now are saved, but a cursor refused on EVERY run
      // would keep the scan near the listing's start, past the wrap limit, so it must not pass as a healthy run.
      if (read > 0 || cursor === undefined) throw err;
      fail(new Error(`account cron: KV refused the saved tombstone cursor (${err instanceof Error ? err.name : typeof err}); listed from the start (GH-2592)`));
      refused = true;
      cursor = undefined;
      after = undefined;
      page = await kv.list({ prefix: 'tomb:', cursor, limit: LIST_PAGE });
    }
    const skip = after;
    after = undefined;
    // `tomb:` keys are `'tomb:' + id_hash`, and `id_hash` is LOWERCASE HEX (`sha256Hex`, member.ts), so every key is ASCII. JavaScript
    // compares UTF-16 code units and KV orders keys by their UTF-8 bytes; the two orders agree on every ASCII string (they part only
    // past U+D7FF), so `k.name > skip` is KV's own order here. A key of another alphabet would need a byte comparison.
    const keys = skip === undefined ? page.keys : page.keys.filter((k) => k.name > skip);
    const hashes = keys.map((k) => k.name.slice('tomb:'.length));
    const ids: string[] = [];
    /** The live members on this page the scan did not act on, the first the one it stopped at: set when it stopped on this page. */
    let unacted: { id: string; id_hash: string }[] | undefined;
    const place = new Map(hashes.map((h, j) => [h, j] as const));
    if (hashes.length > 0) {
      // ONE bound variable whatever the page's width (D1 allows 100 a statement): the keys as a JSON array, read back by `json_each`.
      // `id_hash` is UNIQUE, so each key is one index probe.
      const found = await db
        .prepare('SELECT id, id_hash, last_seen_day FROM member WHERE id_hash IN (SELECT value FROM json_each(?1))')
        .bind(JSON.stringify(hashes))
        .all<{ id: string; id_hash: string; last_seen_day: number }>();
      // In LISTING order, which the select does not promise (GH-2592: it has no `ORDER BY`, as this sort makes one redundant): the mark
      // below is a place on the listing, so every member before it must be one the scan has judged.
      const rows = [...found.results].sort((a, b) => (place.get(a.id_hash) ?? 0) - (place.get(b.id_hash) ?? 0));
      for (const [i, m] of rows.entries()) {
        if (known.has(m.id)) {
          ids.push(m.id);
          continue;
        }
        if (recorded.has(m.id_hash)) continue;
        if (acted >= RECONCILE_PER_RUN || live >= SCAN_LIVE_MAX) {
          unacted = rows.slice(i);
          break;
        }
        acted++;
        live++;
        try {
          // An eventually consistent read (see the survivor step in `deleteDue`): a delete request written elsewhere in the last ~60 s
          // may not be seen yet, so this prune can drop a tombstone that has just been rewritten.
          const raw = await kv.get('tomb:' + m.id_hash);
          if (raw === null) continue;
          const day = tombDay(raw);
          if (day === undefined) {
            // Skipped, so the page is not pinned, but RED: the page select joins `member`, so this is a live member's deletion that
            // nothing will finish (spec 6.4 step 3). The survivor step's skip stays quiet: there the guard has just spared the member.
            tally.unreadable++;
            fail(new Error('account cron: a live member\'s tombstone does not parse to a day (GH-1530)'));
            continue;
          }
          if (m.last_seen_day > day) {
            await kv.delete('tomb:' + m.id_hash);
            pruned.push(m.id_hash);
          } else if (due.length < room) {
            due.push({ id: m.id, idHash: m.id_hash, day, tombFresh: false });
            ids.push(m.id);
          } else {
            // Not counted against `RECONCILE_PER_RUN` (the PR 2302 re-review, B1a): that cap is on what a run QUEUES. Counted, a page with
            // more than 40 owed members behind a full queue refreshed the same first 40 every run and stopped there, so the rest of it
            // expired on day 90. Uncounted, the scan refreshes the owed members it reaches, up to `SCAN_LIVE_MAX` (GH-2310), and passes
            // them; a page with more is marked after them, so the next run refreshes the next ones.
            acted--;
            try {
              await kv.put('tomb:' + m.id_hash, raw, { expirationTtl: TOMB_TTL_S }); // as read: no room, so kept alive to the next wrap
              refreshed.push(m.id_hash);
            } catch (err) {
              // Not refreshed, so its page is not passed: the id is never settled, and the cursor stays to re-read it (the fifth review).
              ids.push(m.id);
              fail(err);
            }
          }
        } catch (err) {
          // GH-2592: a tombstone the scan could not read (or prune) was not judged, so its page is not passed: the id is never settled,
          // and the cursor stays to read it again, as a refresh that failed does. Passed, an owed member waited for the next wrap.
          ids.push(m.id);
          fail(err);
        }
      }
    }
    if (unacted !== undefined) {
      // GH-2310: the mark. Every key before the member the scan stopped at was judged, dead or acted on (the rows are in listing order,
      // so a member already queued that sits before it is already in `ids`): this page from its start, skipping up to the last of them.
      // A stop at a page's first key (only on the second page: a run acts on the first live member it meets) marks nothing: that page's
      // start, which is where the first page's `next` already put the cursor.
      const stop = place.get(unacted[0]?.id_hash ?? '') ?? 0;
      pages.push({ next: markOf(cursor, keys[stop - 1]?.name), ids });
      break;
    }
    const last = page.list_complete || page.cursor === undefined;
    pages.push({ next: last || page.cursor === undefined ? FINISHED : page.cursor, ids });
    if (last) break;
    cursor = page.cursor;
  }
  // Written after the delete batch (`accountCron`), and only past pages whose every queued member is SETTLED: in a batch that committed
  // (deleted, or spared by its guard), recorded as failing (GH-1530), carried (GH-2275 B1), or found by the idle path. A member queued
  // from here whose delete did not commit and that the carry could not take keeps its page. The write is eventually consistent like the
  // read above; a stale view of it costs a re-read of pages, never a skipped one.
  const save = async (settled: ReadonlySet<string>): Promise<void> => {
    let target: string | typeof FINISHED | undefined;
    for (const p of pages) {
      if (!p.ids.every((id) => settled.has(id))) break;
      target = p.next;
    }
    // A refused cursor is never kept: with no page passed it is deleted (the next run starts from the top), not left to be refused again.
    if (target === FINISHED || (target === undefined && refused)) await kv.delete(RECONCILE_CURSOR_KEY);
    else if (target !== undefined && target !== saved) await kv.put(RECONCILE_CURSOR_KEY, target, { expirationTtl: RECONCILE_CURSOR_TTL_S });
  };
  return { due, pruned, refreshed, save };
}

/** Deletes every queued member in ONE guarded batch, then, only when a guard held someone back, ONE select for the survivors, whose
 *  tombstone is pruned when a sign-in came after it (so `gone` never calls a live account deleted). Returns the members deleted.
 *  `commit.committed` is set the moment the batch resolves, before the survivor tidy-up, so a caller can tell a batch that failed from
 *  one that committed and whose tidy-up then threw (GH-1530: only the first is a failed delete). */
async function deleteDue(db: D1Like, kv: KVLike, due: readonly Due[], tally: Tally, commit: { committed: boolean } = { committed: false }): Promise<number> {
  if (due.length === 0) return 0;
  const out = await db.batch(deleteDueStatements(db, due));
  commit.committed = true;
  // `member` is the last statement: its change count is the members deleted. D1's batch result carries `meta.changes`; the node:sqlite
  // test double's `run()` result carries `changes`.
  const last = out[out.length - 1] as { meta?: { changes?: number }; changes?: number | bigint } | undefined;
  if (Number(last?.meta?.changes ?? last?.changes ?? 0) === due.length) return due.length;
  const left = await db
    .prepare(`SELECT id, last_seen_day FROM member WHERE id IN (${due.map((_, j) => `?${j + 1}`).join(',')})`)
    .bind(...due.map((d) => d.id))
    .all<{ id: string; last_seen_day: number }>();
  for (const m of left.results) {
    const d = due.find((x) => x.id === m.id);
    if (d === undefined) continue;
    // Judge the tombstone as it is STORED now, not by the day this run queued: a delete request made since (`deleteAccount`) rewrites it
    // with a newer `lastSeenDay` (today, the member's own last sign-in), and that one must survive here whether its own batch failed or
    // committed meanwhile. A missing or unparsable tombstone is left alone. Two windows remain, as at the scan's prune: KV has no
    // conditional delete, so there is a gap between this get and the delete below; and KV is EVENTUALLY CONSISTENT, so a tombstone the
    // route wrote from another location in the last ~60 s may not be visible to this get yet, which can then still read this run's
    // older tombstone and delete it. That is seconds, not microseconds: it needs a delete request within a minute of the cron's batch
    // for a member the cron had already queued. The route closes it, not this step: GH-1534 (PR 1538) has `deleteAccount` write the same
    // tombstone again after its batch commits, so a prune that raced it is overwritten. Until that lands, the window above stands.
    const raw = await kv.get('tomb:' + d.idHash);
    if (raw === null) continue;
    const stored = tombDay(raw);
    if (stored === undefined) {
      tally.unreadable++; // skipped and tallied, as the scan does (GH-1530)
      continue;
    }
    if (stored < m.last_seen_day) await kv.delete('tomb:' + d.idHash);
  }
  return due.length - left.results.length;
}

/** GH-1530: the fallback's state, read once a run. The two keys are read and parsed apart: a KV failure or a corrupt value on one reads
 *  as no state for THAT key only (a zero counter, an empty record), and is reported. A corrupt record must not also zero the counter,
 *  or the fallback would stay off while the record waits out its TTL. */
async function readFallback(kv: KVLike, fail: (err: unknown) => void): Promise<{ fails: number; failing: Record<string, number>; suspects: Set<string>; carry: string[]; retried: boolean }> {
  // A value that parses but is not the shape this code writes reads as no state for its key too, and is reported the same way, so
  // the run is red rather than quietly running without its counter, record or suspects (the PR 2302 re-review). The error names the
  // key and never the value: these values hold members' id hashes, and the error reaches the logs.
  const wrong = (key: string): Error => new Error(`account cron: ${key} holds a value that is not what it writes`);
  let fails = 0;
  try {
    const raw = await kv.get(BATCH_FAIL_KEY);
    if (raw !== null) {
      if (/^[1-9][0-9]{0,8}$/.test(raw)) fails = Number(raw);
      else fail(wrong(BATCH_FAIL_KEY));
    }
  } catch (err) {
    fail(err);
  }
  const failing: Record<string, number> = {};
  try {
    const raw = await kv.get(FAILING_KEY);
    const parsed: unknown = raw === null ? {} : JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      for (const [h, day] of Object.entries(parsed)) {
        if (typeof day === 'number') failing[h] = day;
        else if (raw !== null) fail(wrong(FAILING_KEY));
      }
    } else if (raw !== null) {
      fail(wrong(FAILING_KEY));
    }
  } catch (err) {
    fail(err);
  }
  // GH-2275: each read apart, so one unreadable value cannot drop the other. Unreadable suspects read as none (the queue becomes the
  // suspects, as below); an unreadable flag reads as no retry last run.
  const suspects = new Set<string>();
  try {
    const raw = await kv.get(SUSPECTS_KEY);
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(parsed) && parsed.every((h) => typeof h === 'string')) for (const h of parsed) suspects.add(h);
    else if (raw !== null) fail(wrong(SUSPECTS_KEY));
  } catch (err) {
    fail(err);
  }
  const carry: string[] = [];
  try {
    const raw = await kv.get(CARRY_KEY);
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(parsed) && parsed.length <= DUE_MEMBERS_MAX && parsed.every((h) => typeof h === 'string')) carry.push(...new Set<string>(parsed));
    else if (raw !== null) fail(wrong(CARRY_KEY));
  } catch (err) {
    fail(err);
  }
  let retried = false;
  try {
    retried = (await kv.get(RETRIED_KEY)) !== null;
  } catch (err) {
    fail(err);
  }
  return { fails, failing, suspects, carry, retried };
}

/** The failing record as it may be kept: at most `DUE_MEMBERS_MAX` entries, newest first (the existence check binds one variable per
 *  entry, under D1's 100). Applied when the record is read as well as when it is written. Age is not trimmed here: an entry leaves by age
 *  only once `settleRecords` has looked and could not confirm its deletion as still owed. */
function capFailing(failing: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(failing).sort((a, b) => b[1] - a[1]).slice(0, DUE_MEMBERS_MAX));
}

/** Writes the failing record (already trimmed), or deletes the key when it is empty. */
async function writeFailing(kv: KVLike, failing: Record<string, number>): Promise<void> {
  if (Object.keys(failing).length === 0) await kv.delete(FAILING_KEY);
  else await kv.put(FAILING_KEY, JSON.stringify(failing), { expirationTtl: FAILING_TTL_S });
}

/** GH-1530: judges, in place, each record entry given which recorded members still exist (`present`). It drops one whose member row is
 *  gone (the route deleted it, or its rows went another way), and one whose tombstone is older than its member's last sign-in (the
 *  deletion was cancelled; the scan prunes that tombstone). An entry whose member exists and whose tombstone is readable and not older
 *  is CONFIRMED OWED: it is kept whatever its age, and returned in `owed` as a member the run can queue (its guard day the tombstone's),
 *  so a retry never waits on the scan. A missing or unreadable tombstone keeps the entry, so a deletion that lost its tombstone stays
 *  red, but only for `FAILING_KEEP_DAYS`: nothing then says the deletion is still owed (a cancelled one's tombstone is pruned too). A KV
 *  error keeps the entry and ages nothing: an entry leaves only on evidence. KV reads only, no D1 statement. */
async function settleRecords(
  kv: KVLike, failing: Record<string, number>, present: Idle['present'], today: number, fail: (err: unknown) => void,
): Promise<{ dropped: boolean; owed: Due[] }> {
  let dropped = false;
  const owed: Due[] = [];
  for (const [h, recordedDay] of Object.entries(failing)) {
    const m = present.get(h);
    if (m === undefined) {
      delete failing[h];
      dropped = true;
      continue;
    }
    let day: number | undefined;
    try {
      const raw = await kv.get('tomb:' + h);
      day = raw === null ? undefined : tombDay(raw);
    } catch (err) {
      fail(err); // kept, and not aged: an entry leaves only on evidence
      continue;
    }
    if (day !== undefined && day < m.seen) {
      delete failing[h];
      dropped = true;
    } else if (day !== undefined) {
      owed.push({ id: m.id, idHash: h, day, tombFresh: false });
    } else if (today - recordedDay >= FAILING_KEEP_DAYS) {
      delete failing[h];
      dropped = true;
    }
  }
  return { dropped, owed };
}

/** The whole account cron, as `scheduled()` runs it: expiries and idle members, then the tombstone scan (which runs even if the first
 *  part failed), then ONE delete batch for everyone either found. The scan's cursor moves past a page only once every member queued
 *  from it is settled, so a failed batch is retried from the same page tomorrow. The first failure is rethrown at the end. Returns the
 *  members deleted.
 *
 *  GH-1530, the fallback. A member recorded as failing is left out of every batch for `FAILING_HOLD_DAYS`, then retried ALONE, queued
 *  from the record (the one recorded longest ago first) whether or not the scan finds it again; not two runs in a row while anyone else
 *  is queued (`RETRIED_KEY`, GH-2275), nor while a bisection is under way and anyone else is queued, and a retry never touches the
 *  counter. A recorded member never rejoins the shared batch.
 *  Otherwise, after `BATCH_FAIL_THRESHOLD` consecutive failed shared batches, the runs bisect the episode's SUSPECTS (GH-2275): the
 *  older half as one batch, which on failure becomes the suspects and on commit leaves the rest as them. A suspect tried alone whose
 *  delete fails is recorded, the suspects clear and the counter drops to one under the threshold, so the next run's shared batch
 *  carries everyone else, and if another stuck member is among them, its failure restarts the bisection at once. When every
 *  suspect has committed, the failure has passed: the counter drops to one under the threshold and the next run tries the shared batch
 *  again. `FALLBACK_BOUND_RUNS` bounds the episode. Every run fails (rethrows) while the record holds any entry, whether or not this
 *  run found that member, so a deletion stuck in the fallback stays seen; and every deletion still owed after the run (a queued member
 *  whose delete did not commit, a recorded member confirmed owed) has its tombstone re-put with a fresh TTL, so no deletion is dropped
 *  when its tombstone would have expired, however many members are stuck. An entry leaves when its member's delete commits, when
 *  its member is gone or signed in after its tombstone (`settleRecords`, read through the idle select at no extra D1 statement, or the
 *  scan's prune), or after `FAILING_KEEP_DAYS` when its tombstone is missing or unreadable. An entry whose member exists and whose
 *  deletion is still owed never ages out.
 *
 *  GH-2275, the re-review's B1: a member queued from the scan whose delete did not commit (a suspect waiting for its half, or anyone
 *  waiting for an episode to end) is CARRIED (`CARRY_KEY`) and re-queued next run, so the cursor passes its page instead of waiting
 *  there; a scan with no room left in the queue re-puts each owed tombstone it reaches and reads on, and those refreshes do not count
 *  toward `RECONCILE_PER_RUN` (B1a); and every recorded member and every member the idle path found settles its page (B1b), because
 *  the record and the idle select bring them back. So the cursor waits on a page only for a scan-queued member whose delete did not
 *  commit and that the carry's 40 could not take, and that page's owed tombstones are refreshed every run it is re-read. THE PREMISE,
 *  checked directly over a grid of worlds in `sweep.test.ts`: no owed tombstone expires while its member row remains. It holds on a
 *  listing the scan wraps inside 90 days, the limit every owed tombstone has always rested on (PR 1540): a tombstone the scan has not
 *  reached yet, and that no record, carry or idle find refreshes, lives only if the listing wraps inside its 90 days. GH-2310, THE WRAP
 *  LIMIT IN DAYS: a run passes two pages of `LIST_PAGE` (1,000) keys, or at least 40 live tombstones (`SCAN_LIVE_MAX` and
 *  `RECONCILE_PER_RUN`, the page marked where it stopped), so with the cursor never waiting a wrap takes at most `keys / 2,000 + live / 40`
 *  runs, every other day: inside 90 days while that is 45 or fewer, 90,000 tombstones with no live ones (8,100 at pages of 90). A cursor
 *  waiting on a page slows the wrap further. The grid's listing is 270 keys; the wrap-limit test pins both sides of 90,000. The price is
 *  a run's KV work: at most 838 operations and 328 puts by construction (632 and 284 measured), under 1,000 with the main pass's D1
 *  statements, and a third of the Free plan's 1,000 KV writes a day. */
export async function accountCron(db: D1Like, now: number, kv: KVLike): Promise<number> {
  let failure: unknown;
  const fail = (err: unknown): void => { failure ??= err; };
  const tally: Tally = { unreadable: 0 };
  const today = dayOf(now);
  const state = await readFallback(kv, fail);
  const read = Object.keys(state.failing).length;
  state.failing = capFailing(state.failing);
  // The record differs from what is stored (an entry fell past the cap, or one is dropped below): written back after the batch.
  let dirty = Object.keys(state.failing).length !== read;
  const recorded = (d: Due): number | undefined => state.failing[d.idHash];
  const isHeld = (d: Due): boolean => { const day = recorded(d); return day !== undefined && today - day < FAILING_HOLD_DAYS; };
  /** The recorded member in `ds` recorded longest ago, the first on a tie, or undefined when none is recorded. */
  const longestRecorded = (ds: readonly Due[]): Due | undefined => ds.reduce<Due | undefined>((a, d) => {
    const r = recorded(d);
    return r !== undefined && (a === undefined || r < (recorded(a) ?? r)) ? d : a;
  }, undefined);
  let due: Due[] = [];
  /** The recorded members `settleRecords` confirmed still owed, held or not: their tombstones are refreshed after the batch. */
  let owedRecorded: Due[] = [];
  /** Carried members confirmed owed with no room left in the queue this run: kept in the carry, their tombstones refreshed. */
  const overflow: Due[] = [];
  /** Carried members this run could not judge (a KV error): carried on as they are. */
  const carryKept: string[] = [];
  /** Tombstones written this run, by the idle path or a refresh: one write a key a run (KV's limit is one write a second to a key). */
  const refreshed = new Set<string>();
  try {
    // One existence check for the record and the carry: at most 2 x `DUE_MEMBERS_MAX` hashes plus the select's two binds, 82, under 100.
    const idle = await expireAndFindIdle(db, now, kv, fail, [...new Set([...Object.keys(state.failing), ...state.carry])]);
    due = idle.due;
    // The idle path wrote these tombstones this run: no other step may write them again (a recorded idle member is also in the record).
    for (const d of idle.due) refreshed.add(d.idHash);
    const judged = await settleRecords(kv, state.failing, idle.present, today, fail);
    if (judged.dropped) dirty = true;
    owedRecorded = judged.owed;
    // N1 (PR 1540 delta review): the recorded member this run retries is queued from the record, not only when the scan finds it again.
    // Recording settles its page, so on a long listing the scan may not come back to it for weeks. One member, the one recorded longest
    // ago whose hold is over: a run retries one recorded member alone at most, so queueing more would only take the scan's room.
    const retry = longestRecorded(judged.owed.filter((d) => !isHeld(d)));
    if (retry !== undefined && !due.some((d) => d.id === retry.id)) due.push(retry);
    // B1: the carried members are queued from the carry, judged as the scan judges a tombstone (gone, cancelled and pruned, or owed),
    // so the scan's cursor need not have waited on their pages. A recorded one is the record's to queue.
    for (const h of state.carry) {
      if (state.failing[h] !== undefined) continue;
      const m = idle.present.get(h);
      if (m === undefined || due.some((d) => d.id === m.id)) continue; // deleted elsewhere, or already queued (idle)
      try {
        const raw = await kv.get('tomb:' + h);
        if (raw === null) continue; // dropped by the route: a cancelled deletion
        const day = tombDay(raw);
        if (day === undefined) {
          tally.unreadable++;
          fail(new Error('account cron: a live member\'s tombstone does not parse to a day (GH-1530)'));
          continue;
        }
        if (m.seen > day) {
          await kv.delete('tomb:' + h); // signed in since: the deletion was cancelled, as the scan prunes
          continue;
        }
        const d: Due = { id: m.id, idHash: h, day, tombFresh: false };
        if (due.length < DUE_MEMBERS_MAX) due.push(d);
        else overflow.push(d);
      } catch (err) {
        fail(err);
        carryKept.push(h); // judged next run; nothing is dropped on a KV error
      }
    }
  } catch (err) {
    fail(err);
  }
  let scan: Scan | undefined;
  try {
    // GH-2310: the recorded members `settleRecords` CONFIRMED owed this run (member present, tombstone read, not cancelled): their retry
    // and their refresh are the record's. One it could not judge (a KV error, a missing or unreadable tombstone) is still met by the scan
    // as before, so a prune of a cancelled one still drops its entry (N3).
    const onRecord = new Set(owedRecorded.map((d) => d.idHash));
    scan = await scanTombstones(db, kv, DUE_MEMBERS_MAX - due.length, new Set([...due, ...overflow].map((d) => d.id)), fail, tally, onRecord);
    due = due.concat(scan.due);
    for (const h of scan.refreshed) refreshed.add(h);
    // N3: a tombstone the scan pruned is a cancelled deletion, whether or not `settleRecords` could read it earlier this run.
    for (const h of scan.pruned) {
      if (state.failing[h] !== undefined) {
        delete state.failing[h];
        dirty = true;
      }
    }
  } catch (err) {
    fail(err);
  }
  const queue = due.filter((d) => !isHeld(d));
  // Settled for the cursor before the batch (the PR 2302 re-review, B1b): every RECORDED member, held or past its hold, because the
  // record queues its retry and refreshes its tombstone whether or not the scan finds it again; and every member the IDLE path found,
  // because the idle select finds it again next run and writes its tombstone each time (`tombFresh`). Settling only the held ones left
  // a recorded member past its hold, and an idle member whose delete did not commit, pinning their page for as long as they stayed
  // stuck, so an owed tombstone further down the listing expired.
  const settled = new Set(due.filter((d) => recorded(d) !== undefined || d.tombFresh).map((d) => d.id));
  // Oldest first: the smallest guard day, the first queued on a tie (idle members come in `last_seen_day` order, then the scan's).
  const byAge = (ds: readonly Due[]): Due[] => [...ds].sort((a, b) => a.day - b.day); // stable: the first queued on a tie
  // A recorded member never rejoins the shared batch.
  const shared = queue.filter((d) => recorded(d) === undefined);
  // A recorded member is retried alone, the one recorded longest ago, so recorded members take turns; but not two runs in a row while
  // anyone else waits (GH-2275), so the shared batch still runs; and not at all while a bisection is under way and anyone else waits
  // (the PR 2302 re-review, (a)): a retry is a member already found, and the bisection is looking for one that is not.
  const due0 = longestRecorded(queue);
  const bisecting = state.fails >= BATCH_FAIL_THRESHOLD;
  const retry = due0 !== undefined && !((state.retried || bisecting) && shared.length > 0) ? due0 : undefined;
  // GH-2275: the fallback BISECTS the episode's suspects still queued (oldest first): it tries the older half as one batch, the same
  // 19 statements as the shared one. A half that fails holds the stuck member, and becomes the suspects; a half that commits is
  // deleted, and the rest stay suspects; one suspect tried alone that fails is recorded. Later arrivals are not suspects, so they wait
  // for the episode to end instead of starving the stuck member. With no suspect queued (the route deleted them, the record took them,
  // or the episode was opened by a failure that has passed), this queue becomes the suspects.
  let half: Due[] | undefined;
  let rest: string[] = [];
  if (retry === undefined && state.fails >= BATCH_FAIL_THRESHOLD) {
    let suspects = byAge(shared.filter((d) => state.suspects.has(d.idHash)));
    if (suspects.length === 0) suspects = byAge(shared);
    if (suspects.length > 0) {
      const n = (suspects.length + 1) >> 1;
      half = suspects.slice(0, n);
      rest = suspects.slice(n).map((d) => d.idHash);
    }
  }
  /** The one member tried alone: a retry, or the last suspect. A member is recorded only when it fails alone. */
  const alone = retry ?? (half !== undefined && half.length === 1 ? half[0] : undefined);
  const batch = retry !== undefined ? [retry] : (half ?? shared);
  let done = 0;
  // Set when `db.batch` resolves, not when `deleteDue` returns: a throw in its survivor tidy-up comes after the deletes committed, and
  // must neither raise the counter nor record a member that is already gone.
  const commit = { committed: false };
  try {
    done = await deleteDue(db, kv, batch, tally, commit);
  } catch (err) {
    fail(err);
  }
  const committed = commit.committed;
  try {
    if (batch.length === 0) {
      // no batch ran: the counter neither rises nor clears
    } else if (committed) {
      for (const d of batch) settled.add(d.id);
      if (retry !== undefined) {
        // A retry is not a shared batch: it neither clears nor lowers the counter another stuck member is building (GH-2275).
        delete state.failing[retry.idHash];
        await writeFailing(kv, state.failing);
        dirty = false;
      } else if (half === undefined) {
        // The episode is over: the counter and its suspects go.
        if (state.fails > 0) await kv.delete(BATCH_FAIL_KEY);
        if (state.suspects.size > 0) await kv.delete(SUSPECTS_KEY);
      } else if (rest.length > 0) {
        // The stuck member is in the rest: bisect it next run. The counter is re-put with its count, so its 7-day TTL never runs out
        // mid-episode (a bisection outlasts it; fallback runs are at most four days apart, a retry between).
        await kv.put(SUSPECTS_KEY, JSON.stringify(rest), { expirationTtl: BATCH_FAIL_TTL_S });
        await kv.put(BATCH_FAIL_KEY, String(state.fails), { expirationTtl: BATCH_FAIL_TTL_S });
      } else {
        // Every suspect committed: the failure has passed. One under the threshold, so the next run tries the shared batch again.
        if (state.suspects.size > 0) await kv.delete(SUSPECTS_KEY);
        if (state.fails >= BATCH_FAIL_THRESHOLD) await kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD - 1), { expirationTtl: BATCH_FAIL_TTL_S });
      }
    } else if (half !== undefined && alone === undefined) {
      // A half that fails holds the stuck member: it becomes the suspects, and the next run bisects it (the counter re-put, as above).
      await kv.put(SUSPECTS_KEY, JSON.stringify(half.map((d) => d.idHash)), { expirationTtl: BATCH_FAIL_TTL_S });
      await kv.put(BATCH_FAIL_KEY, String(state.fails), { expirationTtl: BATCH_FAIL_TTL_S });
    } else if (alone === undefined) {
      await kv.put(BATCH_FAIL_KEY, String(state.fails + 1), { expirationTtl: BATCH_FAIL_TTL_S });
      // The episode opens: the members of this batch are its suspects, kept until it ends. Re-put with the counter on each later
      // failure, so they cannot expire before the bisection starts while the counter, just re-put, lives on.
      if (state.fails === 0) await kv.put(SUSPECTS_KEY, JSON.stringify(batch.map((d) => d.idHash)), { expirationTtl: BATCH_FAIL_TTL_S });
      else if (state.suspects.size > 0) await kv.put(SUSPECTS_KEY, JSON.stringify([...state.suspects]), { expirationTtl: BATCH_FAIL_TTL_S });
    } else {
      state.failing[alone.idHash] = today;
      state.failing = capFailing(state.failing);
      await writeFailing(kv, state.failing);
      dirty = false;
      settled.add(alone.id); // recorded as failing only once the record is written
      // The fallback found its member: its suspects go, and the counter drops to one under the threshold, not to zero (the PR 2302
      // re-review, (b)): if another stuck member was in the same batch, the next shared batch fails at the threshold and the bisection
      // starts again at once, rather than after two more failures. A failed RETRY leaves the counter to whoever is building it.
      if (alone !== retry) {
        await kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD - 1), { expirationTtl: BATCH_FAIL_TTL_S });
        if (state.suspects.size > 0) await kv.delete(SUSPECTS_KEY);
      }
      // Recorded, or re-recorded: its tombstone gets a fresh `TOMB_TTL_S` with the same value, so a deletion that keeps failing is not
      // dropped when the tombstone it was found by expires. The idle path wrote this member's tombstone this run already (`tombFresh`),
      // and a second write to one key within a second risks KV's per-key write limit.
      //
      // N2: only the tombstone this run queued the member by (its day is the guard day), so a newer one the route wrote since is never
      // overwritten with an older `lastSeenDay` (and needs no refresh: the route's put carried its own TTL). What remains is KV having no
      // conditional put: the route's `dropCancelled` can delete the key between this get and this put, and the put then brings back a
      // cancelled deletion's tombstone (`gone` answers 410 for a live account) until the next scan prunes it. That needs a delete request
      // within about a minute of the cron's re-put, for a member already recorded: the same class as GH-1534, and it closes the same way.
      if (!refreshed.has(alone.idHash)) {
        const raw = await kv.get('tomb:' + alone.idHash);
        if (raw !== null && tombDay(raw) === alone.day) {
          await kv.put('tomb:' + alone.idHash, raw, { expirationTtl: TOMB_TTL_S });
          refreshed.add(alone.idHash);
        }
      }
    }
  } catch (err) {
    fail(err);
  }
  // The PR 2302 re-review: an owed deletion is finished before its tombstone can expire, for ANY number of stuck members. No bound in
  // runs can promise that (each stuck member needs a run alone, and 40 of them need more than 90 days of runs), so every deletion still
  // owed after this run gets its tombstone re-put with a fresh `TOMB_TTL_S`, on every run it stays owed: each queued member whose delete
  // did not commit this run, each carried member with no room this run, and each recorded member `settleRecords` confirmed owed. A
  // healthy run commits its whole queue and writes nothing here. At most 3 x `DUE_MEMBERS_MAX` puts a run (the queue, the overflow and
  // the owed record, 40 each; the queue and the overflow together hold the carry's 40 at most beside the rest), KV only. One try a
  // tombstone, so one KV error does not leave every later tombstone unrefreshed.
  // Each tombstone is read again here, just before its put, and written back as read, never taken from an earlier read this run: a
  // deletion the route cancelled meanwhile (its tombstone dropped) stays cancelled (N2), and a newer tombstone from the route keeps its
  // own value. What remains is KV's lack of a conditional put, the GH-1534 class.
  const gone = committed ? new Set(batch.map((d) => d.idHash)) : new Set<string>();
  // Every recorded member `settleRecords` confirmed owed, still on the record or not (GH-2310): the scan passes over them now, so one
  // the cap pushed off the record this run is refreshed here, and carried below. One whose retry committed is in `gone`; one whose
  // deletion the scan found cancelled has no tombstone left to re-put.
  for (const d of [...queue, ...overflow, ...owedRecorded]) {
    if (gone.has(d.idHash) || refreshed.has(d.idHash)) continue;
    refreshed.add(d.idHash);
    try {
      const raw = await kv.get('tomb:' + d.idHash);
      if (raw !== null) await kv.put('tomb:' + d.idHash, raw, { expirationTtl: TOMB_TTL_S });
    } catch (err) {
      fail(err);
    }
  }
  // B1: the carry for the next run: every member queued from the scan or the carry (not idle: the idle select finds those again) whose
  // delete did not commit and who is not recorded. Each one carried is settled for the cursor: its page may be passed.
  try {
    const next = new Map<string, string>(); // id hash -> id
    // The carry's own members first (queued from it, past the queue, or not judged on a KV error): their pages were passed long ago, so
    // only the carry brings them back. They are at most the 40 it held. The scan's new ones last: past 40, the cut takes only those, and
    // a scan-queued member not carried is not settled, so its page is read again next run (the mutation review of PR 2302: cut first,
    // a carried member whose read failed was dropped behind 40 new ones, and nothing reached it until the listing wrapped).
    const fromScan = new Set(scan?.due.map((d) => d.idHash));
    const owedOn = (d: Due): boolean => !d.tombFresh && !gone.has(d.idHash) && state.failing[d.idHash] === undefined;
    for (const d of [...queue, ...overflow]) if (!fromScan.has(d.idHash) && owedOn(d)) next.set(d.idHash, d.id);
    for (const h of carryKept) if (!next.has(h)) next.set(h, '');
    // GH-2310 (the security review): a recorded member confirmed owed that the cap pushed off the record this run, after the carry's own
    // (the re-review: ahead of them, a carried member whose read failed could fall past 40) and before the scan's new ones. The scan passed
    // over it as recorded, so only the carry brings it back (before this PR the scan had queued it, and the carry took it from the queue).
    // Confirmed owed, it was passed over by the scan, so it cannot have been pruned this run.
    for (const d of owedRecorded) if (owedOn(d)) next.set(d.idHash, d.id);
    for (const d of queue) if (fromScan.has(d.idHash) && owedOn(d)) next.set(d.idHash, d.id);
    const carried = [...next].slice(0, DUE_MEMBERS_MAX);
    if (carried.length > 0) await kv.put(CARRY_KEY, JSON.stringify(carried.map(([h]) => h)), { expirationTtl: BATCH_FAIL_TTL_S });
    else if (state.carry.length > 0) await kv.delete(CARRY_KEY);
    for (const [, id] of carried) if (id !== '') settled.add(id);
  } catch (err) {
    fail(err);
  }
  // GH-2275: whether this run's batch was a retry, for the next run's turn. Only a run that ran a batch changes it.
  try {
    if (batch.length > 0 && alone !== undefined && alone === retry) {
      if (!state.retried) await kv.put(RETRIED_KEY, '1', { expirationTtl: BATCH_FAIL_TTL_S });
    } else if (batch.length > 0 && state.retried) {
      await kv.delete(RETRIED_KEY);
    }
  } catch (err) {
    fail(err);
  }
  if (dirty) await writeFailing(kv, state.failing).catch(fail);
  await scan?.save(settled).catch(fail); // a lost cursor only restarts the scan from the top tomorrow
  if (tally.unreadable > 0) console.warn('account cron: skipped tombstones that do not parse to a day', { count: tally.unreadable });
  // Red while the record holds ANY entry, not only one this run happened to queue: a recorded tombstone-path member is settled, so the
  // cursor moves past its page and later runs need not find it. An entry leaves when its delete commits, when its member is gone or its
  // deletion was cancelled (`settleRecords`, or the scan pruning its tombstone), or, when its tombstone is missing or unreadable so
  // nothing confirms the deletion is owed, after `FAILING_KEEP_DAYS`. A confirmed-owed entry never ages out.
  const stuck = Object.keys(state.failing).length;
  if (stuck > 0) fail(new Error(`account cron: ${stuck} member deletion(s) held back after failing alone (GH-1530)`));
  if (failure !== undefined) throw failure;
  return done;
}

/** Expiries and idle members only (one delete batch). No production caller since `accountCron` (GH-1432); kept for the unit tests. */
export async function sweepAccounts(db: D1Like, now: number, kv: KVLike): Promise<void> {
  let failure: unknown;
  const { due } = await expireAndFindIdle(db, now, kv, (err) => { failure ??= err; });
  await deleteDue(db, kv, due, { unreadable: 0 });
  if (failure !== undefined) throw failure;
}

/** Finishes every deletion a tombstone records, and prunes a tombstone whose deletion a later sign-in cancelled. Only a key whose member
 *  still exists is acted on. Returns how many members it deleted; a failure on one key does not stop the others and is rethrown.
 *  No production caller since `accountCron` (GH-1432); kept for the unit tests. It has no fallback: GH-1530's is `accountCron`'s. */
export async function reconcileTombstones(db: D1Like, kv: KVLike): Promise<number> {
  let failure: unknown;
  const scan = await scanTombstones(db, kv, DUE_MEMBERS_MAX, new Set(), (err) => { failure ??= err; }, { unreadable: 0 });
  const done = await deleteDue(db, kv, scan.due, { unreadable: 0 });
  await scan.save(new Set(scan.due.map((d) => d.id))).catch((err: unknown) => { failure ??= err; });
  if (failure !== undefined) throw failure;
  return done;
}
