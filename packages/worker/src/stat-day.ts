/**
 * GH-3004: stored daily totals for /stats, so long ranges read small stored totals.
 *
 * `statTotals` is one run of the hourly job (`STAT_TOTALS_CRON`, `cron.ts`): it totals the next slices of stored requests. A
 * slice (`totalSlice`) counts what lies after the cursor on one UTC day of RECEIPT, adds the counts to `stat_day`, and moves
 * the cursor in the same batch; every write names the revision the run read, so a retry or an overlapping run writes nothing.
 * The legacy per-event table is read to its end first, then the requests: storage order.
 *
 * Two rules hold what is stored and what is read, whatever the events hold:
 *  - no string an event sends is a key or a value here, or is grouped by: a name is one the Worker knows (`known-names.ts`), any other
 *    counts under one key a list, and a crash's hash has its shape;
 *  - no statement walks a collection an event sends: each known name is read by its own path. So the rows a slice reads follow
 *    from how many requests and events it takes, and a panel's from how many days and missions are stored.
 *
 * Only counts that add up are kept, over everyone. Nothing here names a player, a session or a tester, or tells tester traffic
 * from the rest, and dev traffic is left out. `stats.ts` adds a range's stored days to the events after the cursor
 * (`hasTotals`, `afterCursor`, `STORED`), read by the same expressions (`eventSums`).
 */
import { TELEMETRY_ORDER_VERBS } from '@lions/data/telemetry';
import { CAMPAIGN_ORDER } from './campaign-order';
import type { D1Like } from './d1';
import { CAUSES_MAX, causesOf, crashHash, GPU_FAMILIES, gpuFamilySql, ofMission, onlyOf, ORDERS_MAX, OTHER, UNIT_IDS, UNIT_MAX, unknownUnits } from './known-names';
import { RETENTION_MS } from './retention';
import type { StatsFilter } from './stats';

const DAY_MS = 86_400_000;
const dayOf = (t: number): number => Math.floor(t / DAY_MS);

/** How long a day's totals are kept: as long as the stored requests are. */
export const STAT_KEEP_MS = RETENTION_MS;
/** A run: at most this many stored requests, whatever their size (ingest takes at most 50 events in one), in at most this many
 *  slices, a slice being of one receipt day. */
export const RUN_REQUESTS = 300;
export const RUN_SLICES = 6;
/** Rows of the legacy table, one event each, that stand for one request. */
export const LEGACY_EACH = 10;
/** One run at its longest, in D1 statements: five a slice, and the retention delete. */
export const STAT_TOTALS_STATEMENTS = 5 * RUN_SLICES + 1;

/** The crashes one day keeps. The rest are counted under `OTHER`. A crash that is new to a day already full comes in over the least
 *  seen, with that one's count on top of its own: so one in more than a thirtieth of the day's reports is kept whatever filled the day
 *  first, and a count of such a day is the most the crash can have had, not what it had. What a newcomer brings on top is taken off
 *  the shared count, so a day's counts, the shared one with them, add up to its reports. */
export const CRASHES_A_DAY = 30;
/** The different crashes one request adds, the first it holds. The game sends a request of its own for each. */
export const CRASHES_A_REQUEST = 3;

/** What `stat_day` keeps. A `MissionKind` holds a row a mission a day: how its runs went, what its starts took in, and what its ends
 *  bought and ordered. The others hold one a day, its `name` empty. */
export type MissionKind = 'missions' | 'starts' | 'ends';
export type StatKind = MissionKind | 'play' | 'health' | 'crashes';

const MAX_ID = (table: 'events' | 'event_batch'): string => `(SELECT COALESCE(MAX(id), 0) FROM ${table})`;

/** The newest id the totals have read and that is still the row they read. SQLite gives the newest id out again once its row is
 *  deleted, so a row at or below the cursor that was received after `through` is a new one: the totals go on from the row before
 *  it. A new row received in the same millisecond as `through`, or before it by another machine's clock, is taken for the old one. */
const READ_TO = '(SELECT COALESCE(MAX(id), 0) FROM (SELECT id FROM event_batch WHERE id <= c.batch_id AND received_at <= c.through ORDER BY id DESC LIMIT 1))';

/** Where the next slice of a table starts and ends: the id the cursor is at as this statement finds it, and of at most ?1 rows after
 *  it, those of the first one's receipt day: the last, how many, and when the last was received. The start is read here and not
 *  taken from an earlier read: rows deleted since then, and others given their ids, are after it. */
function endSql(table: 'events' | 'event_batch'): string {
  const start = table === 'events' ? '(SELECT events_id FROM stat_cursor)' : `(SELECT ${READ_TO} FROM stat_cursor c)`;
  return `WITH f AS MATERIALIZED (SELECT ${start} AS id),
          r AS MATERIALIZED (SELECT id, received_at, received_at / ${DAY_MS} AS day FROM ${table} WHERE id > (SELECT id FROM f) ORDER BY id LIMIT ?1)
          SELECT (SELECT id FROM f) AS start, MAX(id) AS last, COUNT(*) AS rows, MAX(received_at) AS through, MIN(day) AS day FROM r
          WHERE id < COALESCE((SELECT MIN(id) FROM r WHERE day <> (SELECT day FROM r ORDER BY id LIMIT 1)), 9e18)`;
}

type Pair = readonly [key: string, value: string];
const CHUNK = 15;
/** SQL: a JSON object of these keys (each SQL too), without those whose value is null. D1 takes 32 arguments a call. */
function object(pairs: readonly Pair[]): string {
  const parts: string[] = [];
  for (let i = 0; i < pairs.length; i += CHUNK) parts.push(`json_object(${pairs.slice(i, i + CHUNK).map(([k, v]) => `${k}, ${v}`).join(', ')})`);
  return parts.reduce((all, part) => `json_patch(${all}, ${part})`, `'{}'`);
}
const text = (s: string): string => `'${s}'`;
const some = (sum: string): string => `NULLIF(${sum}, 0)`;

/** Each mission's id and causes, for a statement: `{ mission: { id: mission, is: { cause: place }, at: [cause, ...] } }`. */
export const CAUSES_JSON = JSON.stringify(Object.fromEntries(CAMPAIGN_ORDER.map((m) => [m, { id: m, is: Object.fromEntries(causesOf(m).map((c, i) => [c, i])), at: causesOf(m) }])));
/** The units a row holds, and the others: for those the count is of different names, not of units. */
const COUNTED_UNITS: readonly string[] = [...UNIT_IDS, OTHER];
const UNIT_BITS = 21;
const PLACES = Array.from({ length: CAUSES_MAX }, (_, i) => i);
/** SQL: the cause at a place of a mission's list, or a key of its own where the list has ended. */
const causeAt = (causes: string, mission: string, i: number): string => `COALESCE(${causes} ->> ('$.' || ${mission} || '.at[${i}]'), '~${i}')`;

/**
 * What an event adds to the totals: the one place that says so. A SELECT that gives a row a `part` of the events `from`: a campaign
 * mission's id, as `causes` holds it and not as the event spells it; `#` and a graphics-card family; or the empty text for the rest. Each of `kinds` is what a mission's row of that kind
 * adds, null when nothing does; `beats`, `boots` and `samples` count.
 *
 * `from` gives `type`, `mission` and `p`, the payload; its LIMIT here has SQLite work each out once an event. `causes` is SQL for
 * `CAUSES_JSON`. An event read costs two rows, one read and one sorted by its part. D1 takes 100 sums a SELECT, so a unit's three are
 * one, `UNIT_BITS` each: enough for `UNIT_MAX` in each of 20,000 events, and a run takes at most 15,000.
 */
export function eventSums(from: string, causes: string, kinds: readonly MissionKind[]): string {
  const count = (type: string): string => `COALESCE(SUM(type = '${type}'), 0)`;
  // A cause is put into a path only when it is of the characters an id is made of: a quote, a backslash or a NUL in one is an error, not a miss.
  const place = (cause: string): string => `CASE WHEN ${cause} <> '' THEN COALESCE(CASE WHEN ${onlyOf(cause, 'A-Za-z0-9_.:-')} THEN ${causes} ->> ('$.' || mission || '.is."' || ${cause} || '"') END, -1) END`;
  const lost = (field: string): string => object([...PLACES.map((i): Pair => [causeAt(causes, 'part', i), some(`${field}${i + 1}`)]), [text(OTHER), some(`${field}0`)]]);
  const least = (path: string, max: number): string => `MAX(0, MIN(${max}, CAST(p ->> '${path}' AS INTEGER)))`;
  const unit = (id: string): string => {
    const [deployed, fromRoster, bought] = ['deployed', 'fromRoster', 'bought'].map((list) =>
      id === OTHER ? `MIN(${UNIT_MAX}, ${unknownUnits('p', list)})` : least(`$.${list}.${id}`, UNIT_MAX));
    return `SUM(CASE WHEN started THEN COALESCE(${deployed}, 0) + (COALESCE(${fromRoster}, 0) << ${UNIT_BITS}) WHEN ended THEN ${bought} << ${2 * UNIT_BITS} END)`;
  };
  const units = (field: string, i: number): Pair => [text(field), object(COUNTED_UNITS.map((id, u): Pair => [text(id), some(`(u${u} >> ${i * UNIT_BITS}) & ${2 ** UNIT_BITS - 1}`)]))];
  const of: Record<MissionKind, () => string> = {
    missions: () => `CASE WHEN starts + ends + losses > 0 THEN ${object([
      [text('starts'), some('starts')],
      [text('ends'), some('ends')],
      [text('wins'), some('wins')],
      [text('roe'), some('roe')],
      [text('causes'), lost('c')],
      [text('failed'), lost('f')],
    ])} END`,
    starts: () => `CASE WHEN starts > 0 THEN ${object([[text('runs'), 'starts'], [text('loadoutRuns'), some('started')], units('deployed', 0), units('fromRoster', 1)])} END`,
    ends: () => `CASE WHEN ends > 0 THEN ${object([[text('endedRuns'), some('ended')], [text('orders'), object(TELEMETRY_ORDER_VERBS.map((v, i): Pair => [text(v), some(`o${i}`)]))], units('bought', 2)])} END`,
  };
  /** What each kind adds up of a part's events, by the names `of` reads. */
  const [byUnit, byVerb] = [COUNTED_UNITS.map((id, u) => `${unit(id)} AS u${u}`), TELEMETRY_ORDER_VERBS.map((v, i) => `SUM(CASE WHEN ended THEN ${least(`$.orders.${v}`, ORDERS_MAX)} END) AS o${i}`)];
  const sums: Record<MissionKind, readonly string[]> = {
    missions: [
      'COUNT(lost) AS losses',
      `SUM(type = 'mission_end' AND p ->> '$.result' = 'victory') AS wins`,
      `SUM(CASE WHEN type = 'mission_end' THEN ${least('$.roe', 100)} END) AS roe`,
      ...[-1, ...PLACES].flatMap((i) => [`SUM(type = 'mission_end' AND lost = ${i}) AS c${i + 1}`, `SUM(type = 'objective' AND lost = ${i}) AS f${i + 1}`]),
    ],
    starts: ['SUM(started) AS started', ...byUnit],
    ends: ['SUM(ended) AS ended', ...byVerb, ...byUnit],
  };
  return `SELECT part, beats, boots, samples, ${kinds.map((kind) => `${of[kind]()} AS ${kind}`).join(', ')}
          FROM (SELECT part, ${count('heartbeat')} AS beats, ${count('boot')} AS boots, ${count('perf_sample')} AS samples, ${count('mission_start')} AS starts, ${count('mission_end')} AS ends,
                       ${[...new Set(kinds.flatMap((kind) => sums[kind]))].join(',\n                       ')}
          FROM (SELECT type, CASE WHEN type IN ('mission_start', 'mission_end', 'objective') THEN ${ofMission(causes, 'mission', '.id')} WHEN type = 'perf_sample' THEN '#' || ${gpuFamilySql("(p ->> '$.gpu')")} ELSE '' END AS part, p,
                       CASE type WHEN 'mission_end' THEN ${place("(p ->> '$.cause')")} WHEN 'objective' THEN ${place("('objective:' || (p ->> '$.objective'))")} END AS lost,
                       type = 'mission_start' AND json_type(p, '$.deployed') IS NOT NULL AS started, type = 'mission_end' AND json_type(p, '$.orders') IS NOT NULL AS ended
                FROM (${from} LIMIT -1) WHERE type = 'heartbeat' OR (type = 'boot' AND ${isNumber('p', 'ttffMs')}) OR (type = 'perf_sample' AND ${['p50', 'p95', 'p99'].map((x) => isNumber('p', x)).join(' AND ')}) OR (type IN ('mission_start', 'mission_end') AND ${isCampaign(causes)})
                  OR (type = 'objective' AND p ->> '$.status' = 'failed' AND ${isCampaign(causes)}))
          GROUP BY part)`;
}
/** SQL: what `eventSums` takes, of a row of `events_all`; one whose payload does not parse is still a start or an end, with nothing in it. */
export const STORED_EVENT = 'type, mission, CASE WHEN json_valid(payload) THEN payload END AS p';
/** SQL: a payload's field is a number. */
export const isNumber = (payload: string, field: string): string => `json_type(${payload}, '$.${field}') IN ('integer', 'real')`;
const isCampaign = (causes: string): string => `${ofMission(causes, 'mission')} IS NOT NULL`;

/** What a stored row of each kind holds: its paths, put together again by `add` from what each holds. */
function shapeOf(kind: Exclude<StatKind, 'crashes'>, causes: (i: number) => string, add: (path: string) => string): string {
  const at = (path: string): string => some(add(`'${path}'`));
  const known = (field: string, names: readonly string[]): Pair => [text(field), object(names.map((n): Pair => [text(n), at(`$.${field}."${n}"`)]))];
  const lost = (field: string): Pair => [text(field), object(PLACES.map((i): Pair => [causes(i), some(add(`('$.${field}."' || ${causes(i)} || '"')`))])
    .concat([[text(OTHER), at(`$.${field}."${OTHER}"`)]]))];
  switch (kind) {
    case 'play':
      return object([[text('beats'), at('$.beats')]]);
    case 'health':
      return object([[text('boots'), at('$.boots')], known('families', GPU_FAMILIES)]);
    case 'missions':
      return object([...['starts', 'ends', 'wins', 'roe'].map((n): Pair => [text(n), at(`$.${n}`)]), lost('causes'), lost('failed')]);
    case 'starts':
      return object([[text('runs'), at('$.runs')], [text('loadoutRuns'), at('$.loadoutRuns')], known('deployed', COUNTED_UNITS), known('fromRoster', COUNTED_UNITS)]);
    case 'ends':
      return object([[text('endedRuns'), at('$.endedRuns')], known('orders', TELEMETRY_ORDER_VERBS), known('bought', COUNTED_UNITS)]);
  }
}

/** The events with ids ?1 (left out) to ?2 of a table, received no later than ?4: a new request given a removed one's id after the
 *  slice's end was read is left to the next slice. Dev traffic is left out, and a request whose JSON does not parse. */
const sliceOf = (table: 'events' | 'event_batch'): string =>
  table === 'events'
    ? `SELECT ${STORED_EVENT} FROM events WHERE id > ?1 AND id <= ?2 AND received_at <= ?4 AND dev = 0`
    : `SELECT p ->> '$.type' AS type, p ->> '$.mission' AS mission, p FROM (
         SELECT e.value AS p, e.type AS kind FROM event_batch b CROSS JOIN json_each(CASE WHEN json_valid(b.events) THEN b.events ELSE '[]' END) e
         WHERE b.id > ?1 AND b.id <= ?2 AND b.received_at <= ?4 LIMIT -1) WHERE kind = 'object' AND p ->> '$.dev' IS NULL`;

/** Adds a slice (`sliceOf`) to the rows of day ?3, if the cursor is still at revision ?5. ?6 is `CAUSES_JSON`. */
function addSql(table: 'events' | 'event_batch'): string {
  const both = (path: string): string => `(COALESCE(stat_day.totals ->> ${path}, 0) + COALESCE(excluded.totals ->> ${path}, 0))`;
  const kinds = (['play', 'missions', 'starts', 'ends', 'health'] as const).map((kind) => `WHEN '${kind}' THEN ${shapeOf(kind, (i) => causeAt('?6', 'stat_day.name', i), both)}`);
  return `INSERT INTO stat_day (kind, name, day, totals)
          WITH sums AS MATERIALIZED (${eventSums(sliceOf(table), '?6', ['missions', 'starts', 'ends'])})
          SELECT kind, name, ?3, totals FROM (
            SELECT 'play' AS kind, '' AS name, json_object('beats', beats) AS totals FROM sums WHERE beats > 0
            UNION ALL SELECT 'missions', part, missions FROM sums WHERE missions IS NOT NULL
            UNION ALL SELECT 'starts', part, starts FROM sums WHERE starts IS NOT NULL
            UNION ALL SELECT 'ends', part, ends FROM sums WHERE ends IS NOT NULL
            UNION ALL SELECT 'health', '', json_patch('{}', json_object('boots', NULLIF(SUM(boots), 0), 'families', json_group_object(substr(part, 2), samples) FILTER (WHERE samples > 0))) FROM sums HAVING SUM(boots + samples) > 0)
          WHERE (SELECT rev FROM stat_cursor) = ?5
          ON CONFLICT (kind, name, day) DO UPDATE SET totals = CASE stat_day.kind ${kinds.join(' ')} END`;
}

/** The most events of a request ingest takes (`ingest.ts`). */
const EVENTS_A_REQUEST = 50;
/** SQL: a request's crashes in the order it holds them, each a space and its hash; dev traffic left out. */
const crashesOf = (events: string): string => {
  const at = (i: number): string => `COALESCE(' ' || ${crashHash(`(${events} ->> '$[${i}].hash')`)}, '')`;
  const tens = Array.from({ length: EVENTS_A_REQUEST / 10 }, (_, t) => `(${Array.from({ length: 10 }, (_x, i) => `CASE WHEN ${events} ->> '$[${10 * t + i}].dev' IS NULL THEN ${at(10 * t + i)} ELSE '' END`).join(' || ')})`);
  return `CASE WHEN instr(${events}, '"hash"') = 0 OR NOT json_valid(${events}) THEN '' ELSE ${tens.join(' || ')} END`;
};

/** Adds a slice's crashes to day ?3, a crash once a request, under the same conditions as `addSql`. A request is read by the fifty
 *  places it has, so its events are not walked. */
function crashSql(table: 'events' | 'event_batch'): string {
  const of = table === 'events' ? `CASE WHEN type = 'client_error' AND dev = 0 AND json_valid(payload) THEN COALESCE(' ' || ${crashHash("(payload ->> '$.hash')")}, '') ELSE '' END` : crashesOf('events');
  const each = Array.from({ length: CRASHES_A_REQUEST }, (_, i) => i + 1);
  const slice = `SELECT ${of} AS rest0 FROM ${table} WHERE id > ?1 AND id <= ?2 AND received_at <= ?4`;
  // One crash is taken off the front, with every repeat of it, for each a request may add.
  const taken = each.reduce((from, i) => `SELECT *, substr(rest${i - 1}, 2, 8) AS h${i}, replace(rest${i - 1}, substr(rest${i - 1}, 1, 9), '') AS rest${i} FROM (${from})`, slice);
  return `INSERT INTO stat_day (kind, name, day, totals)
          WITH met AS MATERIALIZED (SELECT ${each.map((i) => `h${i}`).join(', ')} FROM (${taken}) WHERE rest0 <> ''),
          named AS (
            SELECT hash, SUM(n) AS n, MAX(old) AS old FROM (
              SELECT u.key AS hash, u.value AS n, 1 AS old FROM stat_day s CROSS JOIN json_each(s.totals) u WHERE s.kind = 'crashes' AND s.name = '' AND s.day = ?3
              ${each.map((i) => `UNION ALL SELECT h${i}, 1, 0 FROM met WHERE h${i} <> ''`).join(' ')})
            GROUP BY hash),
          least AS (SELECT CASE WHEN COUNT(*) >= ${CRASHES_A_DAY} THEN MIN(u.value) ELSE 0 END AS n FROM stat_day s CROSS JOIN json_each(s.totals) u WHERE s.kind = 'crashes' AND s.name = '' AND s.day = ?3 AND u.key <> '${OTHER}'),
          ranked AS (SELECT hash, n, old, n + CASE old WHEN 0 THEN (SELECT n FROM least) ELSE 0 END AS most FROM named),
          placed AS (SELECT hash, n, old, most, hash = '${OTHER}' OR ROW_NUMBER() OVER (PARTITION BY hash = '${OTHER}' ORDER BY most DESC, old DESC, hash) > ${CRASHES_A_DAY} AS folded FROM ranked)
          SELECT 'crashes', '', ?3, json_patch(json_group_object(hash, most) FILTER (WHERE NOT folded), json_object('${OTHER}', SUM(n) FILTER (WHERE folded) - (SELECT n FROM least) * COUNT(*) FILTER (WHERE NOT folded AND old = 0))) FROM placed
          WHERE EXISTS (SELECT 1 FROM met) AND (SELECT rev FROM stat_cursor) = ?5 HAVING COUNT(*) > 0
          ON CONFLICT (kind, name, day) DO UPDATE SET totals = excluded.totals`;
}

/** What a slice did: the stored rows it totalled and the requests they stand for, and whether some are left. */
export interface Slice {
  rows: number;
  requests: number;
  more: boolean;
}
/** Totals the next slice, of at most `most` requests: five statements in three calls, and one when nothing is new. */
export async function totalSlice(db: D1Like, most = RUN_REQUESTS): Promise<Slice> {
  const at = await db
    .prepare(`SELECT c.events_id, ${READ_TO} AS batch_id, c.through, c.rev, ${MAX_ID('events')} AS events_max, ${MAX_ID('event_batch')} AS batch_max FROM stat_cursor c`)
    .first<{ events_id: number; batch_id: number; through: number; rev: number; events_max: number; batch_max: number }>();
  if (at === null) throw new Error('stat_cursor has no row');
  const table = at.events_id < at.events_max ? 'events' : 'event_batch'; // the legacy table is no longer written, so its ids are not reused
  const from = table === 'events' ? at.events_id : at.batch_id;
  const nothing: Slice = { rows: 0, requests: 0, more: false };
  if (table === 'event_batch' && from === at.batch_max) return nothing;
  const each = table === 'events' ? LEGACY_EACH : 1;
  const end = await db.prepare(endSql(table)).bind(most * each).first<{ start: number; last: number | null; rows: number; through: number; day: number }>();
  if (end === null || end.last === null) return nothing; // the rows went between the two reads

  const [eventsId, batchId] = table === 'events' ? [end.last, at.batch_id] : [at.events_id, end.last];
  const slice = [end.start, end.last, end.day, end.through, at.rev];
  await db.batch([
    db.prepare(addSql(table)).bind(...slice, CAUSES_JSON),
    db.prepare(crashSql(table)).bind(...slice),
    db.prepare('UPDATE stat_cursor SET events_id = ?1, batch_id = ?2, through = ?3, rev = rev + 1 WHERE rev = ?4').bind(eventsId, batchId, Math.max(at.through, end.through), at.rev),
  ]);
  return { rows: end.rows, requests: Math.ceil(end.rows / each), more: eventsId < at.events_max || batchId < at.batch_max };
}

/** The retention delete, one statement: the days past `STAT_KEEP_MS`. */
export const sweepStatDays = (db: D1Like, now: number): Promise<unknown> => db.prepare('DELETE FROM stat_day WHERE day < ?1').bind(dayOf(now - STAT_KEEP_MS)).run();

/** The totalling of one run: slices while there is more, to a run's bounds. */
export async function totalRun(db: D1Like): Promise<Slice & { slices: number }> {
  const run = { rows: 0, requests: 0, more: true, slices: 0 };
  while (run.more && run.slices < RUN_SLICES && run.requests < RUN_REQUESTS) {
    const s = await totalSlice(db, RUN_REQUESTS - run.requests);
    run.slices++;
    run.rows += s.rows;
    run.requests += s.requests;
    run.more = s.more;
  }
  return run;
}

/** One run of the hourly job, as sweeps that do not wait on each other: the retention delete, and the totalling. At most
 *  `STAT_TOTALS_STATEMENTS`. */
export function statTotals(db: D1Like, now: number): [name: string, run: Promise<unknown>][] {
  return [['sweepStatDays', sweepStatDays(db, now)], ['totalRun', totalRun(db)]];
}

/** How far the totals have read, as one read saw it. */
export interface StatCursor {
  eventsId: number;
  batchId: number;
  through: number;
}
/** A read of the totals; null before migration 0009, before the first slice, and for a view they do not split out (testers, one
 *  tester, or dev traffic): that view reads the recent events alone. */
async function statRead<R extends { rev: number }>(db: D1Like, f: StatsFilter, sql: string, args: unknown[] = []): Promise<R[] | null> {
  if (f.tester !== undefined || f.testersOnly || f.includeDev) return null;
  try {
    const { results } = await db.prepare(sql).bind(...args).all<R>();
    return (results[0]?.rev ?? 0) === 0 ? null : results;
  } catch (err) {
    if (/no such table: stat_cursor/.test(String(err))) return null;
    throw err;
  }
}

/** Whether a panel adds the stored days to its recent events. */
export const hasTotals = async (db: D1Like, f: StatsFilter): Promise<boolean> => (await statRead(db, f, 'SELECT rev FROM stat_cursor')) !== null;

/** The stored days of a range: whole receipt days, from the day the range starts in. WHERE text over `stat_day s`, one value: `firstDay`. */
export const STORED = 's.day >= ?';
export const firstDay = (f: StatsFilter): number => dayOf(f.since);

/** SQL: one stored row's worth of the days of a range (`STORED`, one value) put together, or null when none is stored. */
export function storedSums(kind: 'play' | 'health'): string {
  return `(SELECT CASE WHEN COUNT(*) > 0 THEN ${shapeOf(kind, () => "''", (path) => `COALESCE(SUM(s.totals ->> ${path}), 0)`)} END FROM stat_day s WHERE s.kind = '${kind}' AND s.name = '' AND ${STORED})`;
}
/** A SELECT: each mission the days of a range hold (`STORED`, one value), with its days put together. ?1 is
 *  `CAUSES_JSON`. Its rows read are the days stored. */
export function storedMissions(kind: MissionKind): string {
  const paths = kind === 'missions' ? PLACES.map((i) => `COALESCE(m.value ->> '$.at[${i}]', '~${i}') AS c${i}`) : [];
  return `SELECT mission, totals FROM (
            SELECT k.mission, (SELECT CASE WHEN COUNT(*) > 0 THEN ${shapeOf(kind, (i) => `k.c${i}`, (path) => `COALESCE(SUM(s.totals ->> ${path}), 0)`)} END
                               FROM stat_day s WHERE s.kind = '${kind}' AND s.name = k.mission AND ${STORED}) AS totals
            FROM (SELECT ${['m.key AS mission', ...paths].join(', ')} FROM json_each(?1) m LIMIT -1) k LIMIT -1) WHERE totals IS NOT NULL`;
}

/** `recentEvents` rows the totals have not counted, in the same range: WHERE text over its columns, with its values. The cursor is
 *  read by the statement this goes into, so a statement that also reads `STORED` days sees both at one moment. */
export function afterCursor(f: StatsFilter): { sql: string; args: unknown[] } {
  return {
    sql: `dev = 0 AND received_at >= ? AND ((src = 1 AND seq > (SELECT ${READ_TO} FROM stat_cursor c)) OR (src = 0 AND seq > (SELECT events_id FROM stat_cursor)))`,
    args: [dayOf(f.since) * DAY_MS],
  };
}

/** The days of the range that hold more different crashes than a day keeps and the reports of the crashes they do not list, with the cursor. */
export async function cappedDays(db: D1Like, f: StatsFilter): Promise<{ cursor: StatCursor; crashes: string[]; reports: number } | null> {
  const rows = await statRead<{ events_id: number; batch_id: number; through: number; rev: number; days: string | null; reports: number | null }>(
    db,
    f,
    `SELECT c.events_id, ${READ_TO} AS batch_id, c.through, c.rev,
            (SELECT json_group_array(s.day) FROM stat_day s WHERE s.kind = 'crashes' AND s.name = '' AND ${STORED} AND s.totals ->> '$."${OTHER}"' IS NOT NULL) AS days,
            (SELECT SUM(u.value) FROM stat_day s CROSS JOIN json_each(s.totals) u WHERE s.kind = 'crashes' AND s.name = '' AND ${STORED} AND s.totals ->> '$."${OTHER}"' IS NOT NULL) AS reports FROM stat_cursor c`,
    [firstDay(f), firstDay(f)]
  );
  const c = rows?.[0];
  if (c === undefined) return null;
  const crashes = (JSON.parse(c.days ?? '[]') as number[]).map((day) => new Date(day * DAY_MS).toISOString().slice(0, 10));
  return { cursor: { eventsId: c.events_id, batchId: c.batch_id, through: c.through }, crashes, reports: c.reports ?? 0 };
}
