import { isTelemetryEvent, type TelemetryEvent } from '@lions/data/telemetry';
import { knownOnly } from './known-only';
import type { D1Like, D1Stmt, Env } from './d1';
import { dbSizeAfter } from './db-size';
import { countsToday, dayOf, firstFull, ipBudgetAddress, ipKey, ipSecret, secondsToNextDay, spentFlags, type DayBudget } from './rate-day';
import { readCapped } from './read-capped';
import { errorSummary } from './match/error-summary';

const MAX_BODY = 64 * 1024;
const MAX_EVENTS = 50;
const HEARTBEAT_SECONDS = 60;
const NO_CONTENT = (): Response => new Response(null, { status: 204 });
/**
 * GH-3129: the answer to a request the ADDRESS's day count or the count FOR ALL refused. It is the same 204 with no body, so a page
 * that reads no answer (every build before this one, and every beacon) is told nothing new; `retry-after` carries the whole seconds
 * to the next UTC day, when the counts start again, and a page that reads it sends no more reports until then.
 *
 * A request only the PLAYER's count refused keeps the bare 204, like the per-minute limiter, a bad origin, a malformed body and a
 * database error. The request names its player, so an answer that differed there would tell whoever sent it about that player's
 * day; the address is the sender's own, and the count for all is nobody's. A page past its own count keeps sending and is not kept.
 *
 * It adds no statement: a request the look refuses has written nothing, and one refused by a `bump` that lost a race has written
 * what it always did (the counts taken before the full one). `no-store` so that no cache ever hands one page's answer to another.
 */
const ENOUGH_FOR_TODAY = (now: number): Response =>
  new Response(null, { status: 204, headers: { 'retry-after': String(secondsToNextDay(now)), 'cache-control': 'no-store' } });
/**
 * #559 M-3: what may be written in a day, counted once for each started
 * `INGEST_UNIT_BYTES` a request stores (GH-3004), so once a request for all
 * but the largest. The game sends when it has news, and a heartbeat waits for
 * that or for a few minutes (GH-3129), so a player in a mission sends under
 * one a minute: 600 is more than ten hours of play from one browser or one
 * address. The global ceiling is for all addresses together. A refused
 * request writes nothing (GH-3004, `public-rows-budget.test.ts`).
 */
export const INGEST_DAY = { ip: 600, player: 600, global: 5000 } as const;
/** #559 M-3: how long raw events are kept (the feedback tables' own 180 days). */
export const EVENTS_RETENTION_MS = 180 * 86_400_000;
/**
 * GH-3004: a flush counts once against each of `INGEST_DAY`'s budgets for each started 16 KiB it stores, so the budgets bound what a
 * day stores as well as how often it is asked. Every flush the game sends in play stores less than this and counts once, as before:
 * the largest measured, with every field at its maximum, is 13,039 bytes (a mission ended, the next begun, the page closed), and an
 * ordinary one is a few hundred. Only a run of purchases between two flushes fills the game's own 48 KiB packing, and counts three.
 */
export const INGEST_UNIT_BYTES = 16 * 1024;
/**
 * GH-3004: the line on the WHOLE telemetry database, in bytes as D1 reports its size with every write (`meta.size_after`).
 *
 * A flush whose own write leaves the database at or past it writes today's `INGEST_FULL` row in `rate_day`, holding the size
 * read, and sets the kept state: the `flags` row `FULL_FLAG` with the value `full` and the time. The one read that precedes any
 * write reads both, so a flush that makes its read after that is refused and writes nothing. Flushes that had made their read
 * before it are stored. The day budgets bound those: one day's, or two days' when the crossing falls at midnight, and the line
 * leaves room for two.
 *
 * The state is kept until a day's test finds room, over midnight and over a day with no flush. While it is kept, a day's first
 * flush must win that day's `INGEST_FULL` row (`claimTest`: one request can, and only while the state is still kept), which
 * closes the day to the flushes beside it; then it is stored, and its write is the test: at or past the line the row takes the
 * size, and under it the state and the row both go and the flushes after it are stored again. A test with no size reading, or
 * whose write fails, leaves the row as the claim left it: the day stays closed and the next day tests again.
 *
 * Feedback, crash reports and the rest of this database keep the room above the line, less those two days. `TELEMETRY_DB_FULL_BYTES`
 * (a `vars` value; a bad one is this default) moves it, for a plan with another limit. A write that reports no size
 * (`db-size.ts`) is no reading: it sets nothing and clears nothing.
 */
export const DB_FULL_BYTES = 320_000_000;
export const INGEST_FULL = 'ingest-full';
export const FULL_FLAG = 'telemetry';
export function dbFullBytes(env: Pick<Env, 'TELEMETRY_DB_FULL_BYTES'>): number {
  const v = env.TELEMETRY_DB_FULL_BYTES;
  if (v === undefined || !/^[0-9]{1,15}$/.test(v)) return DB_FULL_BYTES;
  const n = Number(v);
  return n >= 1 ? n : DB_FULL_BYTES;
}

function originAllowed(req: Request, env: Env): boolean {
  const origin = req.headers.get('origin');
  if (origin === null) return true; // sendBeacon may omit it; the rate limit still applies
  const own = new URL(req.url).origin;
  const extra = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return origin === own || extra.includes(origin);
}

/** POST /api/events. Always 204: the game never waits on this and never retries. A day's count that is spent adds `retry-after` (GH-3129).
 *  The work is handed to the request's context (GH-3004), so a sender that hangs up does not stop it between two of its writes;
 *  with no `ctx` (a test) it is only awaited. */
export function handleIngest(req: Request, env: Env, now: number, ctx?: { waitUntil(work: Promise<unknown>): void }): Promise<Response> {
  const work = ingest(req, env, now);
  ctx?.waitUntil(work);
  return work;
}

async function ingest(req: Request, env: Env, now: number): Promise<Response> {
  let events: TelemetryEvent[] = [];
  try {
    if (req.method !== 'POST' || !originAllowed(req, env)) return NO_CONTENT();
    const ip = req.headers.get('cf-connecting-ip');
    if (env.INGEST_LIMIT && ip) {
      const { success } = await env.INGEST_LIMIT.limit({ key: ipBudgetAddress(ip) }); // the /64 of an IPv6 address (GH-2906); held in memory by the binding, never stored
      if (!success) return NO_CONTENT();
    }
    // M5: reject on the declared size before reading the body at all, so an
    // oversized request never gets buffered into memory just to be dropped.
    // The header can be absent (a chunked upload) or lie, so the read itself
    // stops at the cap: `req.text()` would buffer the whole body first.
    const contentLength = req.headers.get('content-length');
    if (contentLength !== null && Number(contentLength) > MAX_BODY) return NO_CONTENT();
    const bytes = await readCapped(req, MAX_BODY);
    if (bytes === null) return NO_CONTENT();
    const text = new TextDecoder().decode(bytes);
    const body = JSON.parse(text) as { events?: unknown };
    if (!Array.isArray(body.events) || body.events.length > MAX_EVENTS) return NO_CONTENT();
    // One request speaks for one player (#559 M-3): the game only ever sends
    // its own, and a request naming fifty players cost fifty summary upserts.
    const valid = body.events.filter(isTelemetryEvent).map(knownOnly); // GH-3004: a name the game does not have is stored as one other
    const player = valid[0]?.player;
    events = valid.filter((e) => e.player === player);
    if (player === undefined || events.length === 0) return NO_CONTENT();
    const stored = JSON.stringify(events);
    const admitted = await withinBudget(env, req, player, new TextEncoder().encode(stored).byteLength, now);
    if (admitted === 'enough') return ENOUGH_FOR_TODAY(now);
    if (admitted === 'refused') return NO_CONTENT();

    // One row for the whole request: the events as a JSON array (`events_all` expands it).
    const stmts: D1Stmt[] = [
      env.DB.prepare('INSERT INTO event_batch (received_at, player, events) VALUES (?, ?, ?)').bind(now, player, stored),
      upsertPlayer(env, player, events, now),
    ];
    const size = dbSizeAfter(await env.DB.batch(stmts));
    const full = size !== null && size >= dbFullBytes(env);
    if (admitted === 'test') {
      // This flush holds today's row. No reading: the row stays as the claim left it, and the state with it.
      if (full) {
        await env.DB.batch([
          env.DB.prepare(`UPDATE rate_day SET n = ?3 WHERE scope = ?1 AND key = '' AND day = ?2`).bind(INGEST_FULL, dayOf(now), size),
          keepFull(env, now), // already kept, unless it was cleared by hand since this flush's read
        ]);
      } else if (size !== null) {
        // Room: the state goes, and today's row with it, in one write.
        await env.DB.batch([
          env.DB.prepare('DELETE FROM flags WHERE name = ?1').bind(FULL_FLAG),
          env.DB.prepare(`DELETE FROM rate_day WHERE scope = ?1 AND key = '' AND day = ?2`).bind(INGEST_FULL, dayOf(now)),
        ]);
      }
    } else if (full) {
      // The first row of the day stays: a flush that crossed the line with this one read the size no later.
      await env.DB.batch([
        env.DB.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?1, \'\', ?2, ?3) ON CONFLICT (scope, key, day) DO NOTHING').bind(INGEST_FULL, dayOf(now), size),
        keepFull(env, now),
      ]);
    }
  } catch {
    /* malformed JSON or a D1 hiccup: dropped, as the client expects */
  }
  // R-6: its own batch and its own try. A missing `accounts` table (the
  // migration not yet applied) loses this summary and nothing else -- the
  // events above have already committed, and QUERIES.sql rebuilds it.
  try {
    const latest = latestAccountByPlayer(events);
    if (latest.length > 0) await env.DB.batch(latest.map((e) => upsertAccount(env, e, now)));
  } catch {
    /* summary only */
  }
  return NO_CONTENT();
}

/** Sets the kept state. One already kept stays as it is, with the time it was first set. */
const keepFull = (env: Env, now: number): D1Stmt =>
  env.DB.prepare(
    `INSERT INTO flags (name, value, updated_at) VALUES (?1, 'full', ?2)
     ON CONFLICT (name) DO UPDATE SET value = 'full', updated_at = excluded.updated_at WHERE flags.value <> 'full'`
  ).bind(FULL_FLAG, now);

/** Takes today's test: the day's `INGEST_FULL` row with a 1 in it. One statement, so one request can take it, and only while
 *  the state is still kept: a flush that read it kept, and arrives after the day's test found room, takes nothing. */
async function claimTest(env: Env, now: number): Promise<boolean> {
  const row = await env.DB.prepare(
    `INSERT INTO rate_day (scope, key, day, n) SELECT ?1, '', ?2, 1 WHERE EXISTS (SELECT 1 FROM flags WHERE name = ?3 AND value = 'full')
     ON CONFLICT (scope, key, day) DO NOTHING RETURNING n`
  )
    .bind(INGEST_FULL, dayOf(now), FULL_FLAG)
    .first<{ n: number }>();
  return row !== null;
}

/** The day's budgets, per address (keyed hash), per player and for all
 *  (#559 M-3). The flush counts once for each started `INGEST_UNIT_BYTES` of
 *  its `bytes` (GH-3004). All three counts are read first, in one statement,
 *  and with them today's `INGEST_FULL` row and the kept state, so a request
 *  any of them refuses writes nothing. With the state kept and no row today,
 *  the flush must first win the row, the day's test: the ones beside it lose
 *  it without a write. The bumps that follow hold the caps when requests
 *  race; the address first, so one address spending its own does not spend
 *  anyone else's. `yes`: stored as usual; `test`: this flush holds the day's
 *  test; `enough`: the address's count or the count for all has no room
 *  (GH-3129: the answer then says so); `refused`: only the player's count has
 *  no room, or the database is past its line (the bare 204, as before). */
async function withinBudget(env: Env, req: Request, player: string, bytes: number, now: number): Promise<'yes' | 'test' | 'enough' | 'refused'> {
  const ip = req.headers.get('cf-connecting-ip');
  const secret = ipSecret(env);
  const amount = Math.max(1, Math.ceil(bytes / INGEST_UNIT_BYTES));
  const budgets: DayBudget[] = [
    { scope: 'ingest-player', key: player, cap: INGEST_DAY.player, amount },
    { scope: 'ingest-all', key: '', cap: INGEST_DAY.global, amount },
  ];
  if (ip && secret) budgets.unshift({ scope: 'ingest-ip', key: await ipKey(secret, ip, now), cap: INGEST_DAY.ip, amount });
  const tells = (i: number): boolean => budgets[i]?.scope !== 'ingest-player';
  const read = await countsToday(env.DB, budgets, now, [
    `(SELECT n FROM rate_day WHERE scope = '${INGEST_FULL}' AND key = '' AND day = ?1) AS today`,
    `(SELECT value FROM flags WHERE name = '${FULL_FLAG}') AS kept`,
  ]);
  const spent = spentFlags(budgets, read);
  if (spent.some(Boolean)) return spent.some((s, i) => s && tells(i)) ? 'enough' : 'refused';
  // Today's row, whatever it holds, closes the day: a size past the line, or a test that is in flight.
  if ((read.today ?? null) !== null) return 'refused';
  const test = read.kept === 'full';
  if (test && !(await claimTest(env, now))) return 'refused';
  const full = await firstFull(env.DB, budgets, now);
  if (full === -1) return test ? 'test' : 'yes';
  // A flush beside this one took the last of a budget: the test goes back to the next flush.
  if (test) await env.DB.prepare(`DELETE FROM rate_day WHERE scope = ?1 AND key = '' AND day = ?2 AND n = 1`).bind(INGEST_FULL, dayOf(now)).run();
  return tells(full) ? 'enough' : 'refused';
}

/**
 * How many rows one daily run may delete, and in how many D1 statements. Ingest can write `INGEST_DAY.global` batch rows a day, so a run that
 * deleted fewer than that (it was 2,000 against 5,000) fell further behind every busy day and raw events outlived their 180 days. A run now
 * clears up to three slices of that size: it catches up on a backlog three times faster than ingest grows, and stops at the cap so no run can
 * spend the day's D1 writes. The Free plan allows 50 D1 queries per invocation, shared by every purge the cron runs, so each pass is a FEW BIG
 * statements (a slice is one `DELETE ... LIMIT`), never a loop over small ones; `purge.test.ts` counts them.
 */
export const PURGE_BATCH_SLICE = INGEST_DAY.global;
export const PURGE_BATCH_SLICES = 3;
/** The legacy per-event table is no longer written (M-3); each row carries four index entries, so its slice is smaller. */
export const PURGE_LEGACY_ROWS = 3000;
/** Summary rows (players, accounts) per slice, and slices per run. */
export const PURGE_PLAYER_SLICE = 5000;
export const PURGE_PLAYER_SLICES = 2;

/**
 * GH-2487: a purge's steps, each run whatever the one before it did. A failed step's error is kept and the next step runs; at the end the
 * purge rejects, so the cron pass still records the failure (`cron.ts`). Before, one failed step skipped every delete after it, so a failed
 * heal or batch purge kept the day's 180-day deletes back too. A step that throws partway (a slice loop) skips only its own remaining
 * statements; on the success path no statement is added, moved or removed.
 *
 * One failed step rejects with its own error. Two or more reject with an AggregateError of every one, in step order, whose message names
 * each step with its error's message, so a second failure in the same purge is never lost behind the first (as GH-2486 does for sweeps).
 */
class Steps {
  private readonly failed: { name: string; err: unknown }[] = [];
  constructor(private readonly purge: string) {}
  async run(name: string, step: () => Promise<void>): Promise<void> {
    try {
      await step();
    } catch (err) {
      this.failed.push({ name, err });
    }
  }
  settle(): void {
    const [first] = this.failed;
    if (first === undefined) return;
    if (this.failed.length === 1) throw first.err;
    const named = this.failed.map(({ name, err }) => `${name}: ${errorSummary(err)}`);
    throw new AggregateError(
      this.failed.map(({ err }) => err),
      `${this.purge}: ${this.failed.length} steps failed -- ${named.join('; ')}`,
    );
  }
}

/** #559 M-3: the daily cron ages raw events out after `EVENTS_RETENTION_MS`, oldest first, in bounded slices (see above). Returns the rows
 *  deleted. The legacy delete runs even when the batch slices fail (GH-2487). */
export async function purgeEvents(db: D1Like, now: number): Promise<number> {
  const cutoff = now - EVENTS_RETENTION_MS;
  const steps = new Steps('purgeEvents');
  let deleted = 0;
  await steps.run('batch slices', async () => {
    for (let i = 0; i < PURGE_BATCH_SLICES; i++) {
      // The slice is the OLDEST ids (a prefix, since ids grow with time), so a slice that is not full means the old rows are gone.
      const a = await db
        .prepare('DELETE FROM event_batch WHERE id IN (SELECT id FROM event_batch ORDER BY id LIMIT ?1) AND received_at < ?2 RETURNING id')
        .bind(PURGE_BATCH_SLICE, cutoff)
        .all<{ id: number }>();
      deleted += a.results.length;
      if (a.results.length < PURGE_BATCH_SLICE) break;
    }
  });
  await steps.run('legacy delete', async () => {
    const b = await db
      .prepare('DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY id LIMIT ?1) AND received_at < ?2 RETURNING id')
      .bind(PURGE_LEGACY_ROWS, cutoff)
      .all<{ id: number }>();
    deleted += b.results.length;
  });
  steps.settle();
  return deleted;
}

/**
 * GH-1410, the lead's ruling of 15 Nov: each ID's summary (`players`) and its brigade snapshot (`accounts`) are deleted `EVENTS_RETENTION_MS`
 * (180 days) after that ID was LAST SEEN, so everything held about an ID is gone after about 180 days without play. At exactly 180 days a row
 * is kept (`last_seen < cutoff` is strict). An `accounts` row with no `players` row is an orphan: it goes when its own `t` is that old.
 * Returns the `players` rows deleted. The heal, the retention slices and the orphan delete each run even when an earlier one fails (GH-2487).
 */
export async function purgePlayers(db: D1Like, now: number): Promise<number> {
  const cutoff = now - EVENTS_RETENTION_MS;
  const steps = new Steps('purgePlayers');
  // Heal rows written before ingest capped client time: a `last_seen` or `t` in the future would never age out. One batch is one D1 query.
  await steps.run('heal', async () => {
    await db.batch([
      db.prepare('UPDATE players SET last_seen = ?1 WHERE last_seen > ?1').bind(now),
      db.prepare('UPDATE accounts SET t = ?1 WHERE t > ?1').bind(now),
    ]);
  });
  let deleted = 0;
  await steps.run('retention slices', async () => {
    for (let i = 0; i < PURGE_PLAYER_SLICES; i++) {
      // Both deletes name the same oldest-first slice of stale players; one batch is one transaction, so the account row never outlives its player.
      const stale = 'SELECT player FROM players WHERE last_seen < ?1 ORDER BY last_seen, player LIMIT ?2';
      const out = await db.batch([
        db.prepare(`DELETE FROM accounts WHERE player IN (${stale})`).bind(cutoff, PURGE_PLAYER_SLICE),
        db.prepare(`DELETE FROM players WHERE player IN (${stale})`).bind(cutoff, PURGE_PLAYER_SLICE),
      ]);
      // D1's batch result carries `meta.changes`; the node:sqlite test double's `run()` result carries `changes`.
      const second = out[1] as { meta?: { changes?: number }; changes?: number | bigint } | undefined;
      const n = Number(second?.meta?.changes ?? second?.changes ?? 0);
      deleted += n;
      if (n < PURGE_PLAYER_SLICE) break;
    }
  });
  await steps.run('orphan delete', async () => {
    await db.prepare('DELETE FROM accounts WHERE t < ?1 AND player NOT IN (SELECT player FROM players)').bind(cutoff).run();
  });
  steps.settle();
  return deleted;
}

type AccountEvent = Extract<TelemetryEvent, { type: 'account' }>;

/** The `account` event with the greatest `t` per player, in this request. */
function latestAccountByPlayer(events: TelemetryEvent[]): AccountEvent[] {
  const byPlayer = new Map<string, AccountEvent>();
  for (const e of events) {
    if (e.type !== 'account') continue;
    const cur = byPlayer.get(e.player);
    if (!cur || e.t > cur.t) byPlayer.set(e.player, e);
  }
  return [...byPlayer.values()];
}

/** `t` is the client's clock; the server's `now` caps it, so a clock set years ahead cannot keep a row past its retention. */
function upsertAccount(env: Env, e: AccountEvent, now: number): D1Stmt {
  return env.DB.prepare(
    `INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, tester, dev)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
     ON CONFLICT (player) DO UPDATE SET
       t = excluded.t, credits = excluded.credits, earned = excluded.earned,
       unlocks = excluded.unlocks, tiers = excluded.tiers,
       tester = COALESCE(excluded.tester, accounts.tester),
       dev = MAX(accounts.dev, excluded.dev)
     WHERE excluded.t >= accounts.t`
  ).bind(e.player, Math.min(e.t, now), e.credits, e.earned, JSON.stringify(e.unlocks), JSON.stringify(e.tiers), e.tester ?? null, e.dev ? 1 : 0);
}

/** `first_seen` and `last_seen` come from the client's clock, capped at the server's receive time `now`: retention is judged on `last_seen`, and a clock set years ahead would otherwise keep an ID forever (`MAX(last_seen, …)` makes a future value stick). */
function upsertPlayer(env: Env, player: string, events: TelemetryEvent[], now: number): D1Stmt {
  const first = Math.min(now, ...events.map((e) => e.t));
  const last = Math.min(now, Math.max(...events.map((e) => e.t)));
  const seconds = HEARTBEAT_SECONDS * events.filter((e) => e.type === 'heartbeat').length;
  const progress = events.filter((e) => e.type === 'campaign_progress').at(-1);
  const won = progress?.type === 'campaign_progress' ? progress.missionsWon : null;
  const lastWon = progress?.type === 'campaign_progress' ? progress.mission : null;
  const tester = events.find((e) => e.tester !== undefined)?.tester ?? null;
  const dev = events.some((e) => e.dev) ? 1 : 0;
  return env.DB.prepare(
    `INSERT INTO players (player, first_seen, last_seen, seconds_played, missions_won, last_won, tester, dev)
     VALUES (?1, ?2, ?3, ?4, COALESCE(?5, 0), ?6, ?7, ?8)
     ON CONFLICT (player) DO UPDATE SET
       first_seen = MIN(first_seen, excluded.first_seen),
       last_seen = MAX(last_seen, excluded.last_seen),
       seconds_played = seconds_played + excluded.seconds_played,
       missions_won = MAX(missions_won, COALESCE(?5, missions_won)),
       last_won = COALESCE(?6, last_won),
       tester = COALESCE(excluded.tester, tester),
       dev = MAX(dev, excluded.dev)`
  ).bind(player, first, last, seconds, won, lastWon, tester, dev);
}
