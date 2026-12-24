import type { D1Like, Env } from './d1';
import { CAMPAIGN_ORDER, MISSION_TARGET_MINUTES } from './campaign-order';
import { labelTutorialRows } from './tutorial-funnel';
import { STATS_HTML } from './stats-page';
import { loginPageHtml } from './login-page';
import { FEEDBACK_HTML, FEEDBACK_PAGE_CSP } from './feedback-page';
import { MEMBERS_HTML } from './members-page';
import { fieldHealth, HEALTH_ROW_CAP } from './field-health';
import { crashSummary } from './crash-ingest';
import { handleFeedbackApi } from './feedback-triage';
import { handleAdminApi } from './admin/api';
import { SESSION_COOKIE, readCookie, verifySession, sessionCookieHeader, clearedSessionCookieHeader, passwordsMatch } from './auth';
import { cleanCallsign } from '@lions/net';
import { readCapped } from './read-capped';
import type { TelemetryOrderVerb } from '@lions/data/telemetry';
import { errorSummary } from './match/error-summary';
import { ipBudgetAddress } from './rate-day';
import { READ_MAX, recentEvents } from './recent-events';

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

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export async function summary(db: D1Like, f: StatsFilter) {
  const w = where(f);
  const row = await db
    .prepare(
      `SELECT COUNT(DISTINCT player) AS players, COUNT(DISTINCT session) AS sessions,
              SUM(CASE WHEN type = 'heartbeat' THEN 1 ELSE 0 END) AS beats
       FROM ${recentEvents()} WHERE ${w.sql}`
    )
    .bind(...w.args)
    .first<{ players: number; sessions: number; beats: number | null }>();
  // GH-2477: the per-player figures in SQL, ONE row back (it was one row per player in the window, folded here). Each
  // player's beats ranked in one pass: the median is the middle row for an odd count, the mean of the two middle rows for
  // an even one (rows (n + 1) / 2 and (n + 2) / 2, integer division: the same rule as `median`).
  const perPlayer = await db
    .prepare(
      `SELECT COALESCE(SUM(days >= 2), 0) AS returned,
              AVG(CASE WHEN rn IN ((n + 1) / 2, (n + 2) / 2) THEN beats END) AS median
       FROM (SELECT beats, days, ROW_NUMBER() OVER (ORDER BY beats) AS rn, COUNT(*) OVER () AS n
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
    hoursPlayed: ((row?.beats ?? 0) * 60) / 3600,
    medianMinutesPerPlayer: perPlayer?.median ?? 0,
    returnedDay2,
    returnRate: players > 0 ? returnedDay2 / players : 0,
  };
}

export async function perDay(db: D1Like, f: StatsFilter) {
  const w = where(f, 'e.');
  const rows = await db
    .prepare(
      `SELECT date(e.t / 1000, 'unixepoch') AS day, COUNT(DISTINCT e.player) AS players,
              COUNT(DISTINCT CASE WHEN date(p.first_seen / 1000, 'unixepoch') = date(e.t / 1000, 'unixepoch') THEN e.player END) AS new
       FROM ${recentEvents()} e CROSS JOIN players p ON p.player = e.player
       WHERE ${w.sql}
       GROUP BY day ORDER BY day`
    )
    .bind(...w.args)
    .all<{ day: string; players: number; new: number }>();
  return rows.results.map((r) => ({ day: r.day, new: r.new, returning: r.players - r.new }));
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

export async function tutorialFunnel(db: D1Like, f: StatsFilter) {
  const w = where(f);
  const rows = await db
    .prepare(
      `SELECT json_extract(payload, '$.id') AS beat, json_extract(payload, '$.step') AS step,
              json_extract(payload, '$.steps') AS steps, COUNT(DISTINCT player) AS players
       FROM ${recentEvents()} WHERE ${w.sql} AND type = 'tutorial_step' GROUP BY beat, step, steps`
    )
    .bind(...w.args)
    .all<{ beat: string | null; step: number; steps: number; players: number }>();
  return labelTutorialRows(rows.results.map((r) => ({ id: r.beat, step: r.step, steps: r.steps, players: r.players })));
}

/** GH-2479: every read is grouped per campaign mission (the list filtered in SQL), none a row per event. Three statements,
 *  as before: the per-mission counts and the top loss cause from one scan; the median win from a window that keeps at most
 *  the two middle wins of each mission; the most failed objective. A tie between causes goes to the cause seen first (the
 *  earliest event), then the name: the fold this replaced kept the first one its unordered scan met. */
export async function missions(db: D1Like, f: StatsFilter) {
  const w = where(f);
  const counts = await db
    .prepare(
      `WITH e AS MATERIALIZED (
         -- A start's payload is never read: a legacy row with a malformed one must not fail the panel (the Opus read).
         SELECT mission, type, t,
                CASE WHEN type = 'mission_end' THEN json_extract(payload, '$.result') END AS result,
                CASE WHEN type = 'mission_end' THEN json_extract(payload, '$.cause') END AS cause,
                CASE WHEN type = 'mission_end' THEN json_extract(payload, '$.roe') END AS roe
         FROM ${recentEvents()} WHERE ${w.sql} AND type IN ('mission_start', 'mission_end') AND ${IN_CAMPAIGN}
       ),
       causes AS (
         SELECT mission, cause, ROW_NUMBER() OVER (PARTITION BY mission ORDER BY COUNT(*) DESC, MIN(t), cause) AS rank
         FROM e WHERE type = 'mission_end' AND cause IS NOT NULL AND cause <> '' GROUP BY mission, cause
       )
       SELECT a.mission, a.attempts, a.ends, a.wins, a.roe, c.cause AS topCause
       FROM (SELECT mission, SUM(type = 'mission_start') AS attempts, SUM(type = 'mission_end') AS ends,
                    SUM(type = 'mission_end' AND result = 'victory') AS wins,
                    TOTAL(CASE WHEN type = 'mission_end' THEN roe END) AS roe
             FROM e GROUP BY mission) a
       LEFT JOIN causes c ON c.mission = a.mission AND c.rank = 1`
    )
    .bind(...w.args, CAMPAIGN_JSON)
    .all<{ mission: string; attempts: number; ends: number; wins: number; roe: number; topCause: string | null }>();
  const middle = await db
    .prepare(
      `SELECT mission, tick FROM (
         SELECT mission, json_extract(payload, '$.tick') AS tick,
                ROW_NUMBER() OVER (PARTITION BY mission ORDER BY json_extract(payload, '$.tick')) AS rn,
                COUNT(*) OVER (PARTITION BY mission) AS n
         FROM ${recentEvents()}
         WHERE ${w.sql} AND type = 'mission_end' AND json_extract(payload, '$.result') = 'victory' AND ${IN_CAMPAIGN}
       ) WHERE rn IN ((n + 1) / 2, (n + 2) / 2)`
    )
    .bind(...w.args, CAMPAIGN_JSON)
    .all<{ mission: string; tick: number }>();
  const failedObj = await db
    .prepare(
      `SELECT mission, json_extract(payload, '$.objective') AS objective, COUNT(*) AS n
       FROM ${recentEvents()} WHERE ${w.sql} AND type = 'objective' AND json_extract(payload, '$.status') = 'failed' AND ${IN_CAMPAIGN}
       GROUP BY mission, objective ORDER BY n DESC`
    )
    .bind(...w.args, CAMPAIGN_JSON)
    .all<{ mission: string; objective: string; n: number }>();
  const byMission = new Map(counts.results.map((r) => [r.mission, r]));
  return CAMPAIGN_ORDER.filter((m) => (byMission.get(m)?.attempts ?? 0) > 0).map((mission) => {
    const c = byMission.get(mission);
    const ends = c?.ends ?? 0;
    const wins = c?.wins ?? 0;
    return {
      mission,
      attempts: c?.attempts ?? 0,
      wins,
      winRate: ends ? wins / ends : null,
      // The two middle wins (one for an odd count): the median of the wins' minutes, as it was computed before.
      medianWinMinutes: median(middle.results.filter((r) => r.mission === mission).map((r) => r.tick / TICKS_PER_MINUTE)),
      targetMinutes: MISSION_TARGET_MINUTES[mission] ?? null,
      topCause: c?.topCause ?? null,
      meanRoe: ends ? (c?.roe ?? 0) / ends : null,
      mostFailedObjective: failedObj.results.find((r) => r.mission === mission)?.objective ?? null,
    };
  });
}

/** Testers are explicitly labelled people, not sandbox/dev traffic to be
 *  filtered out (F4) -- `players.dev` latches via MAX, so a tester who once
 *  opened free-play would otherwise vanish from this list entirely. The newest `READ_MAX` players by first visit are read
 *  (a `players` row keeps its rowid when it is updated). */
export async function testers(db: D1Like, f: StatsFilter) {
  const rows = await db
    .prepare(
      `SELECT tester, MAX(missions_won) AS missionsWon,
              SUM(seconds_played) / 3600.0 AS hours, MAX(last_seen) AS lastSeen
       FROM (SELECT * FROM players ORDER BY rowid DESC LIMIT ${READ_MAX}) WHERE tester IS NOT NULL AND last_seen >= ?
       GROUP BY tester ORDER BY lastSeen DESC`
    )
    .bind(f.since)
    .all<{ tester: string; missionsWon: number; hours: number; lastSeen: number }>();

  // F5: "furthest won" is the CAMPAIGN_ORDER-highest mission among a tester's
  // own campaign_progress events, not MAX(last_won) (alphabetical, and blind
  // to a later win followed by an earlier replay).
  // GH-2478: one row per (tester, campaign mission), not one per progress event ever sent.
  const progress = await db
    .prepare(`SELECT tester, mission FROM ${recentEvents()} WHERE type = 'campaign_progress' AND tester IS NOT NULL AND ${IN_CAMPAIGN} GROUP BY tester, mission`)
    .bind(CAMPAIGN_JSON)
    .all<{ tester: string; mission: string }>();
  const order = new Map(CAMPAIGN_ORDER.map((m, i) => [m, i]));
  const furthestByTester = new Map<string, string>();
  for (const { tester, mission } of progress.results) {
    const idx = order.get(mission);
    if (idx === undefined) continue;
    const cur = furthestByTester.get(tester);
    if (cur === undefined || idx > (order.get(cur) ?? -1)) furthestByTester.set(tester, mission);
  }

  return rows.results.map((r) => ({ ...r, furthestWon: furthestByTester.get(r.tester) ?? null }));
}

/** The latest `accounts` snapshot per real player (D3/D4 -- rebuildable from
 *  events, truncated ids). `accounts.t/dev/tester` match `where()`'s columns
 *  directly, so no prefix or join is needed. The newest `READ_MAX` snapshots are read, whatever the filter. */
export async function accounts(db: D1Like, f: StatsFilter) {
  const w = where(f);
  const rows = await db
    .prepare(`SELECT player, t, credits, earned, unlocks, tiers, tester
              FROM (SELECT * FROM accounts ORDER BY t DESC LIMIT ${READ_MAX}) WHERE ${w.sql} ORDER BY t DESC LIMIT 500`)
    .bind(...w.args)
    .all<{ player: string; t: number; credits: number; earned: number; unlocks: string; tiers: string; tester: string | null }>();
  const parseArray = (s: string): string[] => {
    try {
      return JSON.parse(s) as string[];
    } catch {
      return []; // a row ingest could never have written, but one bad row must not 500 the whole page
    }
  };
  return rows.results.map((r) => ({
    player: r.player.slice(0, 8),
    tester: r.tester,
    lastSeen: r.t,
    credits: r.credits,
    earned: r.earned,
    unlocks: parseArray(r.unlocks),
    tiers: parseArray(r.tiers),
  }));
}

interface LoadoutUnitAcc {
  deployed: number;
  fromRoster: number;
  bought: number;
}

interface LoadoutMissionAcc {
  runs: number;
  loadoutRuns: number;
  endedRuns: number;
  units: Map<string, LoadoutUnitAcc>;
  orders: Map<TelemetryOrderVerb, number>;
}

/** The most mission_start/mission_end rows the loadouts fold reads: field health's cap (GH-2480). */
export const LOADOUT_ROW_CAP = HEALTH_ROW_CAP;

/** Per-mission loadout and order means, folded in TypeScript from raw
 *  `mission_start`/`mission_end` payloads (spec S4, D3). An old client sends
 *  neither `deployed` nor `orders`; that run still counts in `runs`, but never
 *  contributes a zero to a mean -- `loadoutRuns`/`endedRuns` are the
 *  denominators, counted from the runs that actually carry the fields.
 *  GH-2480: the fold reads at most `cap` rows of campaign missions, the newest first, and `capped` says it stopped there
 *  (a full read, exactly `cap` rows, counts as capped, as field health's does). */
export async function loadouts(db: D1Like, f: StatsFilter, cap = LOADOUT_ROW_CAP) {
  const w = where(f);
  const rows = await db
    .prepare(
      `SELECT mission, type, payload FROM ${recentEvents()} WHERE ${w.sql} AND type IN ('mission_start','mission_end') AND ${IN_CAMPAIGN}
       ORDER BY t DESC LIMIT ?`
    )
    .bind(...w.args, CAMPAIGN_JSON, cap)
    .all<{ mission: string; type: string; payload: string }>();

  const byMission = new Map<string, LoadoutMissionAcc>();
  const missionAcc = (mission: string): LoadoutMissionAcc => {
    let a = byMission.get(mission);
    if (!a) {
      a = { runs: 0, loadoutRuns: 0, endedRuns: 0, units: new Map(), orders: new Map() };
      byMission.set(mission, a);
    }
    return a;
  };
  const unitAcc = (a: LoadoutMissionAcc, id: string): LoadoutUnitAcc => {
    let u = a.units.get(id);
    if (!u) {
      u = { deployed: 0, fromRoster: 0, bought: 0 };
      a.units.set(id, u);
    }
    return u;
  };

  for (const row of rows.results) {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(row.payload) as Record<string, unknown>;
    } catch {
      continue; // a row ingest could never have written, but the fold must not 500 the page over it
    }
    const a = missionAcc(row.mission);
    if (row.type === 'mission_start') {
      a.runs++;
      const deployed = payload.deployed as Record<string, number> | undefined;
      if (deployed !== undefined) {
        a.loadoutRuns++;
        const fromRoster = (payload.fromRoster as Record<string, number> | undefined) ?? {};
        for (const [id, n] of Object.entries(deployed)) unitAcc(a, id).deployed += n;
        for (const [id, n] of Object.entries(fromRoster)) unitAcc(a, id).fromRoster += n;
      }
    } else {
      const orders = payload.orders as Partial<Record<TelemetryOrderVerb, number>> | undefined;
      if (orders !== undefined) {
        a.endedRuns++;
        const bought = (payload.bought as Record<string, number> | undefined) ?? {};
        for (const [id, n] of Object.entries(bought)) unitAcc(a, id).bought += n;
        for (const [verb, n] of Object.entries(orders) as [TelemetryOrderVerb, number][]) {
          a.orders.set(verb, (a.orders.get(verb) ?? 0) + n);
        }
      }
    }
  }

  const missions = CAMPAIGN_ORDER.filter((m) => byMission.has(m)).map((mission) => {
    const a = byMission.get(mission)!;
    const units = [...a.units.entries()]
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
      .map(([id, u]) => ({
        unit: id,
        deployed: a.loadoutRuns > 0 ? u.deployed / a.loadoutRuns : null,
        fromRoster: a.loadoutRuns > 0 ? u.fromRoster / a.loadoutRuns : null,
        bought: a.endedRuns > 0 ? u.bought / a.endedRuns : null,
      }));
    const orders: Partial<Record<TelemetryOrderVerb, number>> = {};
    for (const [verb, sum] of a.orders) orders[verb] = sum / a.endedRuns;
    return { mission, runs: a.runs, loadoutRuns: a.loadoutRuns, endedRuns: a.endedRuns, units, orders };
  });
  return { missions, capped: rows.results.length >= cap };
}

export async function timeline(db: D1Like, tester: string) {
  const rows = await db
    .prepare(
      `SELECT t, type, mission, json_extract(payload, '$.result') AS result, json_extract(payload, '$.tick') AS tick
       FROM ${recentEvents()} WHERE tester = ? AND type IN ('mission_start', 'mission_end', 'campaign_progress')
       ORDER BY t DESC LIMIT 200`
    )
    .bind(tester)
    .all<{ t: number; type: string; mission: string | null; result: string | null; tick: number | null }>();
  return rows.results;
}

/** GH-3004: what the reads above left out, so the page can say so beside the figures. `events.before` is when the newest event that
 *  was NOT read was received (null when every stored event was read): what was received after it is all counted.
 *  `events.inRange`: the chosen range reaches back past it. `players.before` and `accounts.before` are the first visit and
 *  the snapshot time of the newest row left out. One row more than the bound is read, to learn there is one. */
export async function reach(db: D1Like, f: StatsFilter) {
  const leftOut = (column: string, table: string, order: string): string => `(SELECT ${column} FROM ${table} ORDER BY ${order} DESC LIMIT 1 OFFSET ${READ_MAX})`;
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS events, MIN(received_at) AS before, ${leftOut('first_seen', 'players', 'rowid')} AS players, ${leftOut('t', 'accounts', 't')} AS accounts
       FROM ${recentEvents(READ_MAX + 1)}`
    )
    .first<{ events: number; before: number | null; players: number | null; accounts: number | null }>();
  const before = row !== null && row.events > READ_MAX ? row.before : null;
  return {
    events: { before, inRange: before !== null && before >= f.since },
    players: { before: row?.players ?? null },
    accounts: { before: row?.accounts ?? null },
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
          return json(await reach(env.DB, f));
        case '/stats/api/summary':
          return json(await summary(env.DB, f));
        case '/stats/api/per-day':
          return json(await perDay(env.DB, f));
        case '/stats/api/funnel':
          return json({ campaign: await funnel(env.DB, f), tutorial: await tutorialFunnel(env.DB, f) });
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
