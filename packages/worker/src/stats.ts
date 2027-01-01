import type { D1Like, Env } from './d1';
import { dbSizeOf } from './db-size';
import { FULL_FLAG, INGEST_FULL, dbFullBytes } from './ingest';
import { CAMPAIGN_ORDER, MISSION_TARGET_MINUTES } from './campaign-order';
import { labelTutorialRows } from './tutorial-funnel';
import { STATS_HTML } from './stats-page';
import { loginPageHtml } from './login-page';
import { FEEDBACK_HTML, FEEDBACK_PAGE_CSP } from './feedback-page';
import { MEMBERS_HTML } from './members-page';
import { fieldHealth } from './field-health';
import { crashSummary } from './crash-ingest';
import { onlinePlay } from './online-stats';
import { handleFeedbackApi } from './feedback-triage';
import { handleAdminApi } from './admin/api';
import { SESSION_COOKIE, readCookie, verifySession, sessionCookieHeader, clearedSessionCookieHeader, passwordsMatch } from './auth';
import { cleanCallsign } from '@lions/net';
import { readCapped } from './read-capped';
import { TELEMETRY_ORDER_VERBS, type TelemetryOrderVerb } from '@lions/data/telemetry';
import { causesOf, ofMission, OTHER } from './known-names';
import { errorSummary } from './match/error-summary';
import { ACCOUNT_TEXT, LIST_MAX } from './list-limits';
import { inOrder, middleOf } from './medians';
import { ipBudgetAddress } from './rate-day';
import { READ_MAX, recentEvents } from './recent-events';
import { afterCursor, cappedDays, CAUSES_JSON, eventSums, firstDay, hasTotals, STORED_EVENT, storedMissions, storedSums, type MissionKind, type StatCursor } from './stat-day';

export interface StatsFilter {
  since: number;
  tester?: string;
  testersOnly: boolean;
  includeDev: boolean;
}

const TICKS_PER_MINUTE = 20 * 60;
/** The campaign list bound as ONE value, a JSON array read by `IN_CAMPAIGN`, so a read keeps only campaign missions in
 *  SQL however long the campaign grows (one bound value, never near D1's 100 a statement). GH-2478. */
const CAMPAIGN_JSON = JSON.stringify(CAMPAIGN_ORDER);
/** Each campaign mission's place in the campaign, by its id. */
const PLACE_JSON = JSON.stringify(Object.fromEntries(CAMPAIGN_ORDER.map((m, i) => [m, i])));
const IN_CAMPAIGN = 'mission IN (SELECT value FROM json_each(?))';
const DAY_MS = 86_400_000;

export function parseFilter(url: URL, now: number): StatsFilter {
  const range = url.searchParams.get('range');
  const since = range === '7d' ? now - 7 * DAY_MS : range === '30d' ? now - 30 * DAY_MS : 0;
  const tester = url.searchParams.get('tester') ?? undefined;
  return { since, tester, testersOnly: url.searchParams.get('who') === 'testers', includeDev: url.searchParams.has('dev') };
}

/** The shared WHERE clause, with its bound values in order. `prefix` (e.g. "e.")
 *  qualifies the column names for a query that joins another table. */
function where(f: StatsFilter, prefix = ''): { sql: string; args: unknown[] } {
  const parts = [`${prefix}t >= ?`];
  const args: unknown[] = [f.since];
  if (!f.includeDev) parts.push(`${prefix}dev = 0`);
  if (f.tester !== undefined) {
    parts.push(`${prefix}tester = ?`);
    args.push(f.tester);
  } else if (f.testersOnly) parts.push(`${prefix}tester IS NOT NULL`);
  return { sql: parts.join(' AND '), args };
}


/** `hoursPlayed` is a total (GH-3004): the stored days and the beats after them. The rest are distinct counts and a median
 *  over the recent events. `r`: an event the recent figures count; `a`: one the totals have not. */
export async function summary(db: D1Like, f: StatsFilter) {
  const w = where(f);
  const totals = await hasTotals(db, f);
  const a = totals ? afterCursor(f) : w;
  const row = await db
    .prepare(
      `SELECT COUNT(DISTINCT CASE WHEN r THEN player END) AS players, COUNT(DISTINCT CASE WHEN r THEN session END) AS sessions,
              SUM(CASE WHEN a AND type = 'heartbeat' THEN 1 ELSE 0 END) AS beats,
              ${totals ? `COALESCE(${storedSums('play')} ->> '$.beats', 0)` : '0'} AS stored
       FROM (SELECT player, session, type, (${w.sql}) AS r, (${a.sql}) AS a FROM ${recentEvents()}) WHERE r OR a`
    )
    .bind(...(totals ? [firstDay(f)] : []), ...w.args, ...a.args)
    .first<{ players: number; sessions: number; beats: number | null; stored: number }>();
  // GH-2477: the per-player figures in SQL, ONE row back (it was one row per player in the window, folded here). Each
  // player's beats in order (`middleOf`).
  const perPlayer = await db
    .prepare(
      `SELECT returned, ${middleOf('beats')} AS median FROM (SELECT COALESCE(SUM(days >= 2), 0) AS returned, ${inOrder('beats')} AS beats
       FROM (SELECT SUM(CASE WHEN type = 'heartbeat' THEN 1 ELSE 0 END) AS beats,
                    COUNT(DISTINCT date(t / 1000, 'unixepoch')) AS days
             FROM ${recentEvents()} WHERE ${w.sql} GROUP BY player))`
    )
    .bind(...w.args)
    .first<{ returned: number; median: number | null }>();
  const players = row?.players ?? 0;
  const returnedDay2 = perPlayer?.returned ?? 0;
  return {
    players,
    sessions: row?.sessions ?? 0,
    hoursPlayed: (((row?.beats ?? 0) + (row?.stored ?? 0)) * 60) / 3600,
    medianMinutesPerPlayer: perPlayer?.median ?? 0,
    returnedDay2,
    returnRate: players > 0 ? returnedDay2 / players : 0,
  };
}

/** The newest days, the oldest of them first. */
export async function perDay(db: D1Like, f: StatsFilter) {
  const w = where(f, 'e.');
  const rows = await db
    .prepare(
      `SELECT date(e.t / 1000, 'unixepoch') AS day, COUNT(DISTINCT e.player) AS players,
              COUNT(DISTINCT CASE WHEN date(p.first_seen / 1000, 'unixepoch') = date(e.t / 1000, 'unixepoch') THEN e.player END) AS new
       FROM ${recentEvents()} e CROSS JOIN players p ON p.player = e.player
       WHERE ${w.sql}
       GROUP BY day ORDER BY day DESC LIMIT ${LIST_MAX.days + 1}`
    )
    .bind(...w.args)
    .all<{ day: string; players: number; new: number }>();
  return rows.results.reverse().map((r) => ({ day: r.day, new: r.new, returning: r.players - r.new }));
}

export async function funnel(db: D1Like, f: StatsFilter) {
  const w = where(f);
  const rows = await db
    .prepare(
      `SELECT mission,
              COUNT(DISTINCT CASE WHEN type = 'mission_start' THEN player END) AS started,
              COUNT(DISTINCT CASE WHEN type = 'mission_end' AND json_extract(payload, '$.result') = 'victory' THEN player END) AS won
       FROM ${recentEvents()} WHERE ${w.sql} AND ${IN_CAMPAIGN} GROUP BY mission`
    )
    .bind(...w.args, CAMPAIGN_JSON)
    .all<{ mission: string; started: number; won: number }>();
  const by = new Map(rows.results.map((r) => [r.mission, r]));
  return CAMPAIGN_ORDER.map((mission) => ({ mission, started: by.get(mission)?.started ?? 0, won: by.get(mission)?.won ?? 0 }));
}

/** The steps the most players reached. `moreSteps`: there are others. */
export async function tutorialFunnel(db: D1Like, f: StatsFilter) {
  const w = where(f);
  const rows = await db
    .prepare(
      `SELECT json_extract(payload, '$.id') AS beat, json_extract(payload, '$.step') AS step,
              json_extract(payload, '$.steps') AS steps, COUNT(DISTINCT player) AS players
       FROM ${recentEvents()} WHERE ${w.sql} AND type = 'tutorial_step' GROUP BY beat, step, steps ORDER BY players DESC, beat, step LIMIT ${LIST_MAX.steps + 1}`
    )
    .bind(...w.args)
    .all<{ beat: string | null; step: number; steps: number; players: number }>();
  const kept = rows.results.slice(0, LIST_MAX.steps); // cut here: the page gets them in step order
  return { tutorial: labelTutorialRows(kept.map((r) => ({ id: r.beat, step: r.step, steps: r.steps, players: r.players }))), moreSteps: rows.results.length > LIST_MAX.steps };
}

/** The median win of each mission, in minutes, over the recent events. */
async function medianWins(db: D1Like, w: { sql: string; args: unknown[] }): Promise<(mission: string) => number | null> {
  const wins = await db
    .prepare(
      `SELECT mission, ${middleOf('ticks')} AS tick FROM (
         SELECT mission, ${inOrder('tick')} AS ticks FROM (
           SELECT mission, json_extract(payload, '$.tick') AS tick FROM ${recentEvents()}
           WHERE ${w.sql} AND type = 'mission_end' AND json_extract(payload, '$.result') = 'victory' AND ${IN_CAMPAIGN}) GROUP BY mission)`
    )
    .bind(...w.args, CAMPAIGN_JSON)
    .all<{ mission: string; tick: number | null }>();
  const by = new Map(wins.results.map((r) => [r.mission, r.tick]));
  return (mission) => {
    const tick = by.get(mission) ?? null;
    return tick === null ? null : tick / TICKS_PER_MINUTE;
  };
}

type Counts = { [name: string]: number | Counts | undefined };
type Units = Record<string, number>;
/** What two readings of the totals hold, put together by name. */
function plus(a: Counts, b: Counts): Counts {
  const out = { ...a };
  for (const [k, y] of Object.entries(b)) {
    const x = out[k];
    if (typeof y === 'number') out[k] = (typeof x === 'number' ? x : 0) + y;
    else if (y !== undefined) out[k] = plus(typeof x === 'object' ? x : {}, y);
  }
  return out;
}

/** Each mission's counts of these kinds over a view (GH-3004): the stored days and the events after them, or, where there are no totals, the
 *  recent events. One statement, two rows a mission a kind at most, so both come from one moment. */
async function missionSums<T>(db: D1Like, f: StatsFilter, ...kinds: MissionKind[]): Promise<Map<string, Partial<T>>> {
  const totals = await hasTotals(db, f);
  const w = totals ? afterCursor(f) : where(f);
  // `?1` comes before any `?`, which SQLite numbers from the last one it met.
  const recent = `WITH sums AS MATERIALIZED (${eventSums(`SELECT ${STORED_EVENT} FROM ${recentEvents()} WHERE ${w.sql}`, '?1', kinds)}) ${kinds.map((kind) => `SELECT part AS mission, ${kind} AS totals FROM sums WHERE ${kind} IS NOT NULL`).join(' UNION ALL ')}`;
  const { results } = await db
    .prepare([recent, ...(totals ? kinds.map(storedMissions) : [])].join(' UNION ALL '))
    .bind(CAUSES_JSON, ...w.args, ...(totals ? kinds.map(() => firstDay(f)) : []))
    .all<{ mission: string; totals: string }>();
  const by = new Map<string, Counts>();
  for (const r of results) by.set(r.mission, plus(by.get(r.mission) ?? {}, JSON.parse(r.totals) as Counts));
  return by as Map<string, Partial<T>>;
}
/** The name with the most, the first of `order` among equals. */
const topOf = (counts: Record<string, number> | undefined, order: readonly string[]): string | null =>
  order.reduce<string | null>((top, name) => ((counts?.[name] ?? 0) > (top === null ? 0 : (counts?.[top] ?? 0)) ? name : top), null);

/** Attempts, wins, the top loss cause, the mean ROE and the most-failed objective add up; the median win is over the recent events.
 *  A tie goes to the one the mission lists first. `otherCauses` and `otherObjectives`, when there are some: how
 *  many had a name the game does not have. Those are never the top one. */
export async function missions(db: D1Like, f: StatsFilter) {
  const by = await missionSums<{ starts: number; ends: number; wins: number; roe: number; causes: Record<string, number>; failed: Record<string, number> }>(db, f, 'missions');
  const medianWin = await medianWins(db, where(f));
  return CAMPAIGN_ORDER.flatMap((mission) => {
    const { starts = 0, ends = 0, wins = 0, roe = 0, causes, failed } = by.get(mission) ?? {};
    if (starts === 0) return [];
    const [otherCauses, otherObjectives] = [causes?.[OTHER] ?? 0, failed?.[OTHER] ?? 0];
    return [
      {
        mission,
        attempts: starts,
        wins,
        winRate: ends ? wins / ends : null,
        medianWinMinutes: medianWin(mission),
        targetMinutes: MISSION_TARGET_MINUTES[mission] ?? null,
        topCause: topOf(causes, causesOf(mission)),
        meanRoe: ends ? roe / ends : null,
        mostFailedObjective: topOf(failed, causesOf(mission))?.replace('objective:', '') ?? null,
        ...(otherCauses > 0 ? { otherCauses } : {}),
        ...(otherObjectives > 0 ? { otherObjectives } : {}),
      },
    ];
  });
}

/** Testers are explicitly labelled people, not sandbox/dev traffic to be
 *  filtered out (F4) -- `players.dev` latches via MAX, so a tester who once
 *  opened free-play would otherwise vanish from this list entirely. The newest `READ_MAX` players by first visit are read
 *  (a `players` row keeps its rowid when it is updated), and the ones seen last are listed. */
export async function testers(db: D1Like, f: StatsFilter) {
  const rows = await db
    .prepare(
      `SELECT tester, MAX(missions_won) AS missionsWon,
              SUM(seconds_played) / 3600.0 AS hours, MAX(last_seen) AS lastSeen
       FROM (SELECT * FROM players ORDER BY rowid DESC LIMIT ${READ_MAX}) WHERE tester IS NOT NULL AND last_seen >= ?
       GROUP BY tester ORDER BY lastSeen DESC LIMIT ${LIST_MAX.testers + 1}`
    )
    .bind(f.since)
    .all<{ tester: string; missionsWon: number; hours: number; lastSeen: number }>();

  // F5: "furthest won" is the CAMPAIGN_ORDER-highest mission among a tester's
  // own campaign_progress events, not MAX(last_won) (alphabetical, and blind
  // to a later win followed by an earlier replay).
  // GH-2478: one row per tester, not one per progress event ever sent; the page's own testers only.
  const progress = await db
    .prepare(
      `SELECT tester, MAX(${ofMission('?1', 'mission')}) AS furthest FROM ${recentEvents()}
       WHERE type = 'campaign_progress' AND ${ofMission('?1', 'mission')} IS NOT NULL AND tester IN (SELECT value FROM json_each(?2)) GROUP BY tester`
    )
    .bind(PLACE_JSON, JSON.stringify(rows.results.map((r) => r.tester)))
    .all<{ tester: string; furthest: number }>();
  const furthestByTester = new Map(progress.results.map((r) => [r.tester, CAMPAIGN_ORDER[r.furthest]]));

  return rows.results.map((r) => ({ ...r, furthestWon: furthestByTester.get(r.tester) ?? null }));
}

/** The latest `accounts` snapshot per real player (D3/D4 -- rebuildable from
 *  events, truncated ids). `accounts.t/dev/tester` match `where()`'s columns
 *  directly, so no prefix or join is needed. The newest `READ_MAX` snapshots are read, whatever the filter.
 *  GH-3004: of each of an account's two lists the page is sent how many names it holds (`unlocked`, `upgrades`) and the first
 *  `ACCOUNT_TEXT` characters of the stored text, as they are: the page takes the whole names out. No stored list is read here. */
export async function accounts(db: D1Like, f: StatsFilter) {
  const w = where(f);
  // A row ingest could never have written (not JSON, or no list) counts nothing and names nothing: one bad row must not 500 the page.
  const cut = (list: 'unlocks' | 'tiers'): string => `CASE WHEN typeof(${list}) = 'text' THEN CASE WHEN json_valid(${list}) THEN CASE WHEN json_type(${list}) = 'array' THEN substr(${list}, 1, ${ACCOUNT_TEXT[list]}) END END END`;
  const count = (list: 'unlocks' | 'tiers'): string => `CASE WHEN typeof(${list}) = 'text' THEN CASE WHEN json_valid(${list}) THEN json_array_length(${list}) END END`;
  const rows = await db
    .prepare(`SELECT player, t, credits, earned, ${cut('unlocks')} AS unlocks, ${count('unlocks')} AS unlocked, ${cut('tiers')} AS tiers, ${count('tiers')} AS upgrades, tester
              FROM (SELECT * FROM accounts ORDER BY t DESC LIMIT ${READ_MAX}) WHERE ${w.sql} ORDER BY t DESC LIMIT ${LIST_MAX.accounts + 1}`)
    .bind(...w.args)
    .all<{ player: string; t: number; credits: number; earned: number; unlocks: string | null; unlocked: number | null; tiers: string | null; upgrades: number | null; tester: string | null }>();
  return rows.results.map((r) => ({
    player: r.player.slice(0, 8),
    tester: r.tester,
    lastSeen: r.t,
    credits: r.credits,
    earned: r.earned,
    unlocks: r.unlocks ?? '',
    unlocked: r.unlocked ?? 0,
    tiers: r.tiers ?? '',
    upgrades: r.upgrades ?? 0,
  }));
}

/** To a thousandth: the page shows a tenth. */
const mean = (sum: number, over: number): number => Math.round((1_000 * sum) / over) / 1_000;

/** Per-mission loadout and order means (spec S4, D3). An old client sends neither `deployed` nor `orders`; that run still
 *  counts in `runs`, but never contributes a zero to a mean -- `loadoutRuns`/`endedRuns` are the denominators, counted from
 *  the runs that actually carry the fields. Every figure adds up. `other` counts the different units a run named that the game
 *  does not have. */
export async function loadouts(db: D1Like, f: StatsFilter) {
  const by = await missionSums<{ runs: number; loadoutRuns: number; endedRuns: number; deployed: Units; fromRoster: Units; bought: Units; orders: Partial<Record<TelemetryOrderVerb, number>> }>(db, f, 'starts', 'ends');
  const missions = CAMPAIGN_ORDER.flatMap((mission) => {
    const m = by.get(mission);
    if (m === undefined) return [];
    const { runs = 0, loadoutRuns = 0, endedRuns = 0 } = m;
    const per = (counts: Units | undefined, unit: string, over: number): number | null => (over > 0 ? mean(counts?.[unit] ?? 0, over) : null);
    const units = [...new Set([m.deployed, m.fromRoster, m.bought].flatMap((counts) => Object.keys(counts ?? {})))].sort().map((unit) => ({
      unit: unit === OTHER ? 'other' : unit,
      deployed: per(m.deployed, unit, loadoutRuns),
      fromRoster: per(m.fromRoster, unit, loadoutRuns),
      bought: per(m.bought, unit, endedRuns),
    }));
    const orders: Partial<Record<TelemetryOrderVerb, number>> = {};
    for (const verb of TELEMETRY_ORDER_VERBS) if (m.orders?.[verb] !== undefined) orders[verb] = mean(m.orders[verb], endedRuns);
    return [{ mission, runs, loadoutRuns, endedRuns, units, orders }];
  });
  return { missions };
}

export async function timeline(db: D1Like, tester: string) {
  const rows = await db
    .prepare(
      `SELECT t, type, mission, json_extract(payload, '$.result') AS result, json_extract(payload, '$.tick') AS tick
       FROM ${recentEvents()} WHERE tester = ? AND type IN ('mission_start', 'mission_end', 'campaign_progress')
       ORDER BY t DESC LIMIT ${LIST_MAX.timeline + 1}`
    )
    .bind(tester)
    .all<{ t: number; type: string; mission: string | null; result: string | null; tick: number | null }>();
  return rows.results;
}

export interface Reach {
  events: { before: number | null; inRange: boolean };
  players: { before: number | null };
  accounts: { before: number | null };
  totals?: { through: number; gap: boolean; crashes: string[]; crashReports: number };
  /** The telemetry database's size in bytes, as D1 reported it with this read (`db-size.ts`); null when it reported none. */
  dbBytes: number | null;
  /** GH-3004: null unless /api/events is holding telemetry back (`ingest.ts`, the kept state). `since`: when the line was crossed. `size`: the last
   *  size a write read, with its day, and `failed`: the last day whose test read none, each from the day rows of the last two days (null: none). */
  held: { since: number; size: { day: number; bytes: number } | null; failed: number | null } | null;
}
/** Storage order as one number: the legacy table's ids, then the requests' from here up. */
const REQUESTS_FROM = 1_000_000_000_000;
const positionOf = (c: StatCursor): number => (c.batchId > 0 ? REQUESTS_FROM + c.batchId : c.eventsId);

/** GH-3004: what the reads above left out, so the page can say so beside the figures. `events.before` is when the newest event that
 *  was NOT read was received (null when every stored event was read): what was received after it is all counted.
 *  `events.inRange`: the chosen range reaches back past it. `players.before` and `accounts.before` are the first visit and
 *  the snapshot time of the newest row left out. One row more than the bound is read, to learn there is one.
 *  `totals` is there once there are stored days (GH-3004): they count what was received up to `through`; `gap`: events of the
 *  range lie after it and before the newest `READ_MAX`, so they are in neither; `crashes`: the days that had more different crashes than a day keeps,
 *  and `crashReports`: every crash report of those days, listed or not. */
export async function reach(db: D1Like, f: StatsFilter): Promise<Reach> {
  const stored = await cappedDays(db, f);
  const leftOut = (column: string, table: string, order: string): string => `(SELECT ${column} FROM ${table} ORDER BY ${order} DESC LIMIT 1 OFFSET ${READ_MAX})`;
  // GH-3004: the latest of the intake's day rows (two days are kept): `n > 1` holds a size a write read, 1 a test that read none.
  const fullDay = (column: string, which: string): string => `(SELECT ${column} FROM rate_day WHERE scope = '${INGEST_FULL}' AND key = '' AND ${which} ORDER BY day DESC LIMIT 1)`;
  const read = await db
    .prepare(
      `SELECT COUNT(*) AS events, MIN(received_at) AS before, MIN(src * ${REQUESTS_FROM} + seq) AS oldest, ${leftOut('first_seen', 'players', 'rowid')} AS players, ${leftOut('t', 'accounts', 't')} AS accounts,
         (SELECT updated_at FROM flags WHERE name = '${FULL_FLAG}' AND value = 'full') AS heldSince, ${fullDay('day', 'n > 1')} AS readDay, ${fullDay('n', 'n > 1')} AS readBytes, ${fullDay('day', 'n = 1')} AS failedDay
       FROM ${recentEvents(READ_MAX + 1)}`
    )
    .all<{ events: number; before: number | null; oldest: number | null; players: number | null; accounts: number | null; heldSince: number | null; readDay: number | null; readBytes: number | null; failedDay: number | null }>(); // not `first()`: the result carries the database's size
  const row = read.results[0] ?? null;
  const before = row !== null && row.events > READ_MAX ? row.before : null;
  return {
    dbBytes: dbSizeOf(read),
    held: row === null || row.heldSince === null ? null : { since: row.heldSince, size: row.readDay === null || row.readBytes === null ? null : { day: row.readDay, bytes: row.readBytes }, failed: row.failedDay },
    events: { before, inRange: before !== null && before >= f.since },
    players: { before: row?.players ?? null },
    accounts: { before: row?.accounts ?? null },
    ...(stored === null ? {} : { totals: { through: stored.cursor.through, gap: before !== null && (row?.oldest ?? 0) > positionOf(stored.cursor) && before >= Math.floor(f.since / DAY_MS) * DAY_MS, crashes: stored.crashes, crashReports: stored.reports } }),
  };
}

/** The crash panel over the newest `READ_MAX` reports: `crashSummary` reads from a receipt time on, so the time of the
 *  first report past the bound (a walk of the `received_at` index) moves its start. `before` as in `reach`. */
async function crashes(env: Env, since: number) {
  const past = await env.DB.prepare(`SELECT received_at AS at FROM crash_report ORDER BY received_at DESC LIMIT 1 OFFSET ${READ_MAX}`).first<{ at: number }>();
  const before = past !== null && past.at >= since ? past.at : null;
  return { ...(await crashSummary(env, before === null ? since : before + 1)), before };
}

const NO_STORE = { 'cache-control': 'no-store' } as const;
const json = (x: unknown, status = 200): Response =>
  new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json', ...NO_STORE } });
const html = (body: string, status = 200): Response =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...NO_STORE } });
const UNAUTHORIZED_JSON = { error: 'unauthorized' };
const MAX_LOGIN_BODY_BYTES = 4 * 1024;
const REDIRECT_TO_STATS = { status: 303, headers: { location: '/stats', ...NO_STORE } } as const;

async function handleLogin(req: Request, env: Env, secret: string, now: number): Promise<Response> {
  const origin = req.headers.get('origin');
  if (origin !== null && origin !== new URL(req.url).origin) {
    return new Response('Forbidden', { status: 403, headers: NO_STORE });
  }

  const ip = req.headers.get('cf-connecting-ip') ?? '';
  if (env.LOGIN_LIMIT) {
    // GH-2906: keyed on the /64 of an IPv6 address, so rotating addresses inside it buys no fresh minute of guesses.
    const { success } = await env.LOGIN_LIMIT.limit({ key: ipBudgetAddress(ip) });
    if (!success) return html(loginPageHtml('Too many attempts. Wait a minute and try again.'), 429);
  }

  const contentLength = req.headers.get('content-length');
  if (contentLength !== null && Number(contentLength) > MAX_LOGIN_BODY_BYTES) {
    return new Response('Payload too large', { status: 413, headers: NO_STORE });
  }
  // GH-2416: read under the cap, so a streamed body with no content-length is never buffered whole first. Measured in
  // bytes, not JS string length: a multi-byte character makes those diverge, and the 4 KB cap is a wire-size limit.
  const bytes = await readCapped(req, MAX_LOGIN_BODY_BYTES);
  if (bytes === null) {
    return new Response('Payload too large', { status: 413, headers: NO_STORE });
  }
  const text = new TextDecoder().decode(bytes);

  const password = new URLSearchParams(text).get('password') ?? '';
  if (!(await passwordsMatch(password, secret))) {
    return html(loginPageHtml('That password is not right.'), 401);
  }

  const cookie = await sessionCookieHeader(secret, now);
  return new Response(null, { status: 303, headers: { location: '/stats', 'set-cookie': cookie, ...NO_STORE } });
}

/** #559 L-4: POST only, from this origin. A GET (a link or an image on any
 *  page) used to sign the lead out; now it changes nothing. A form post from
 *  the dashboard carries this origin (the pages set Referrer-Policy
 *  same-origin, under which a browser still sends it). */
function handleLogout(req: Request): Response {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST', ...NO_STORE } });
  if (req.headers.get('origin') !== new URL(req.url).origin) return new Response('Forbidden', { status: 403, headers: NO_STORE });
  return new Response(null, { status: 303, headers: { location: '/stats', 'set-cookie': clearedSessionCookieHeader(), ...NO_STORE } });
}

const PUBLIC_ID = /^[0-9A-HJKMNP-TV-Z]{8}$/;
const MAX_BLANK_BODY_BYTES = 1024;

/** GH-1075 A3: a display name or a typed bot model name blanked from /stats. POST only, from this origin, on the
 *  accounts database alone (`env.DB` is never touched, and the two are never joined). Answers `{ changed }`. */
async function handleBlank(req: Request, env: Env, kind: 'member' | 'bot'): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST', ...NO_STORE } });
  if (req.headers.get('origin') !== new URL(req.url).origin) return new Response('Forbidden', { status: 403, headers: NO_STORE });
  const bytes = await readCapped(req, MAX_BLANK_BODY_BYTES); // GH-2416: under the cap, never buffered whole first
  if (bytes === null) return new Response('Payload too large', { status: 413, headers: NO_STORE });
  const text = new TextDecoder().decode(bytes);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const field = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[kind === 'member' ? 'publicId' : 'name'] : undefined;
  const value = kind === 'member' ? (typeof field === 'string' && PUBLIC_ID.test(field) ? field : '') : cleanCallsign(field);
  if (value === '') return json({ error: 'bad_request' }, 400);
  const db = env.ACCOUNTS;
  if (!db) return json({ error: 'unavailable' }, 503);
  const rows =
    kind === 'member'
      ? await db
          .prepare('UPDATE profile SET display_name = ?1, updated_at = ?2 WHERE member_id = (SELECT id FROM member WHERE public_id = ?1) RETURNING member_id')
          .bind(value, Date.now())
          .all<{ member_id: string }>()
      : await db
          .prepare("UPDATE match_seat SET bot_label = NULL WHERE kind = 'bot' AND bot_label = ?1 RETURNING seat")
          .bind('other:' + value)
          .all<{ seat: number }>();
  if (rows.results.length === 0) return json({ error: 'not_found' }, 404);
  return json({ changed: rows.results.length });
}

/** /stats and /stats/api/*, gated by a password (Worker secret STATS_PASSWORD)
 *  behind a signed, stateless session cookie -- see auth.ts. Fails closed until
 *  STATS_PASSWORD is set. */
export async function handleStats(req: Request, env: Env, now: number): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const isApi = path.startsWith('/stats/api/');
  const secret = env.STATS_PASSWORD;

  if (!secret) {
    return isApi
      ? json(UNAUTHORIZED_JSON, 403)
      : new Response('Stats password is not configured.', { status: 403, headers: NO_STORE });
  }

  if (path === '/stats/logout') return handleLogout(req);
  if (path === '/stats/login') {
    if (req.method === 'POST') return handleLogin(req, env, secret, now);
    return new Response(null, REDIRECT_TO_STATS); // GET: no form handling here, just send it to the login/dashboard gate
  }

  const authed = await verifySession(readCookie(req, SESSION_COOKIE), secret, now);

  if (isApi) {
    if (!authed) return json(UNAUTHORIZED_JSON, 401);
    if (path === '/stats/api/feedback' || path.startsWith('/stats/api/feedback/')) return handleFeedbackApi(req, env, url, now);
    if (path === '/stats/api/members/blank') return handleBlank(req, env, 'member');
    if (path === '/stats/api/members' || path.startsWith('/stats/api/members/')) return handleAdminApi(req, env, url, now); // GH-695
    if (path === '/stats/api/bots/blank') return handleBlank(req, env, 'bot');
    const f = parseFilter(url, now);
    // GH-2484: a panel whose read throws (a D1 error, a timeout, a missing table) answers a no-store JSON 503, not the
    // runtime's bare 500. The crashes panel keeps its own 'unavailable' answer; an unknown path is still 404. The switch
    // stays in handleStats: the route table test (GH-2273) reads its paths from this function's body.
    try {
      switch (path) {
        case '/stats/api/reach':
          return json({ ...(await reach(env.DB, f)), lineBytes: dbFullBytes(env) });
        case '/stats/api/summary':
          return json(await summary(env.DB, f));
        case '/stats/api/per-day':
          return json(await perDay(env.DB, f));
        case '/stats/api/funnel':
          return json({ campaign: await funnel(env.DB, f), ...(await tutorialFunnel(env.DB, f)) });
        case '/stats/api/missions':
          return json(await missions(env.DB, f));
        case '/stats/api/testers':
          return json(await testers(env.DB, f));
        case '/stats/api/timeline':
          return json(await timeline(env.DB, url.searchParams.get('tester') ?? ''));
        case '/stats/api/accounts':
          return json(await accounts(env.DB, f));
        case '/stats/api/loadouts':
          return json(await loadouts(env.DB, f));
        case '/stats/api/health':
          return json(await fieldHealth(env.DB, f)); // GH-1410
        case '/stats/api/crashes':
          // GH-1414. Before migration 0008 is applied there is no table: say so, and the page leaves the panel empty.
          try {
            return json(await crashes(env, f.since));
          } catch {
            return json({ error: 'unavailable' }, 503);
          }
        case '/stats/api/online':
          if (!env.ACCOUNTS) return json({ error: 'unavailable' }, 503);
          return json(await onlinePlay(env.DB, env.ACCOUNTS, f.since));
        default:
          return new Response('Not found', { status: 404, headers: NO_STORE });
      }
    } catch (e) {
      console.error(`stats: ${path} failed`, errorSummary(e));
      return json({ error: 'storage' }, 503);
    }
  }

  if (path === '/stats' || path === '/stats/') {
    return authed ? html(STATS_HTML) : html(loginPageHtml());
  }

  // GH-464: the triage view. The id rides in the path; the page reads it.
  if (path === '/stats/feedback' || /^\/stats\/feedback\/\d{1,9}$/.test(path)) {
    if (!authed) return html(loginPageHtml());
    const res = html(FEEDBACK_HTML);
    res.headers.set('content-security-policy', FEEDBACK_PAGE_CSP);
    return res;
  }

  // GH-695 S5: the members page. Seeing it needs the /stats session; its writes check the game session themselves.
  if (path === '/stats/members') {
    if (!authed) return html(loginPageHtml());
    const res = html(MEMBERS_HTML);
    res.headers.set('content-security-policy', FEEDBACK_PAGE_CSP);
    return res;
  }

  return new Response('Not found', { status: 404, headers: NO_STORE });
}
