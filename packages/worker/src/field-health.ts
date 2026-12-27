/**
 * GH-1410: the `/stats` field-health panels, read from `client_error`, `perf_sample` and `boot` events.
 *
 *  - crash-free session rate: of the sessions that sent anything in the window, the share that sent no `client_error`;
 *  - the commonest crashes, by stack hash;
 *  - frame-time percentiles by GPU family: the median of the samples' own p50 / p95 / p99, grouped by the family the client sent;
 *  - the median time to first frame.
 *
 * Each figure is worked out in SQL, so what comes back is a bounded number of rows of bounded names.
 * Reads the newest stored events (`recent-events.ts`) through the same filter every other panel uses (`StatsFilter`: the window, the tester, dev traffic out). It stores
 * nothing and joins nothing: an event carries no IP, email or user agent to begin with.
 */
import type { D1Like } from './d1';
import type { StatsFilter } from './stats';
import { crashHash, gpuFamilySql, OTHER } from './known-names';
import { LIST_MAX } from './list-limits';
import { inOrder, middleOf, placeOf } from './medians';
import { recentEvents } from './recent-events';
import { afterCursor, CRASHES_A_REQUEST, firstDay, hasTotals, isNumber, STORED, storedSums } from './stat-day';

const tenth = (n: number | null): number | null => (n === null ? null : Math.round(n * 10) / 10);

function where(f: StatsFilter): { sql: string; args: unknown[] } {
  const parts = ['t >= ?'];
  const args: unknown[] = [f.since];
  if (!f.includeDev) parts.push('dev = 0');
  if (f.tester !== undefined) {
    parts.push('tester = ?');
    args.push(f.tester);
  } else if (f.testersOnly) parts.push('tester IS NOT NULL');
  return { sql: parts.join(' AND '), args };
}

/** An error's class name and message are cut to these lengths. No one the game sends is longer. */
const ERROR_NAME_MAX = 80;
const MESSAGE_MAX = 200;

/** GH-3004: the requests that hold a crash, a family's samples and the boots add up, so once there are stored days they are the
 *  stored days and the events after them. The crashes are then listed by those requests, which cover the range. Sessions,
 *  percentiles, medians and a crash's name and message are over the recent events. A crash counts once a request, however often
 *  the request holds it, and a request counts for the first `CRASHES_A_REQUEST` it holds; a hash of another shape than the client's is not listed, and a graphics card is one of `GPU_FAMILIES`. */
export async function fieldHealth(db: D1Like, f: StatsFilter) {
  const w = where(f);
  const totals = await hasTotals(db, f);
  const a = totals ? afterCursor(f) : w;
  const both = [...w.args, ...a.args];
  const day = totals ? [firstDay(f)] : [];
  /** The recent events of a type that count for either: `r`, the recent figures count it; `a`, the totals have not
   *  (a crash, a sample or a boot adds it to the stored days). `p` is null when the payload does not parse. `o` is storage
   *  order as one number (the legacy table first, then the requests by id, at most 50 events in each); field-health-newest.test.ts pins it. */
  const read = (type: string): string => `e AS MATERIALIZED (
         SELECT session, CASE WHEN json_valid(payload) THEN payload END AS p, r, a, src * 1000000000000 + seq AS request, (src * 1000000000000 + seq) * 100 + pos AS o
         FROM (SELECT *, (${w.sql}) AS r, (${a.sql}) AS a FROM ${recentEvents()}) WHERE (r OR a) AND type = '${type}')`;
  const NONE = 'SELECT NULL AS name, 0 AS n WHERE 0';
  const number = (field: string): string => isNumber('p', field);
  const sorted = (x: string): string => `${inOrder(x)} AS ${x}`;
  const middle = (x: string): string => `${middleOf(x)} AS ${x}`;

  const counts = await db
    .prepare(
      `SELECT COUNT(DISTINCT session) AS sessions,
              COUNT(DISTINCT CASE WHEN type = 'client_error' THEN session END) AS crashed
       FROM ${recentEvents()} WHERE ${w.sql}`
    )
    .bind(...w.args)
    .first<{ sessions: number; crashed: number }>();
  const sessions = counts?.sessions ?? 0;
  const crashedSessions = counts?.crashed ?? 0;

  // A crash shows the name and message of the first of its rows in storage order (the hash is of the stack alone, so one
  // hash can carry several messages): with one MIN in a grouped read, SQLite gives the other columns from that row.
  const errors = await db
    .prepare(
      `WITH ${read('client_error')},
       met AS (SELECT hash AS name, COUNT(DISTINCT CASE WHEN a THEN request END) AS n, COUNT(DISTINCT CASE WHEN r THEN session END) AS sessions, error, message, MIN(o) AS o
               FROM (SELECT *, DENSE_RANK() OVER (PARTITION BY request ORDER BY first) AS place
                     FROM (SELECT *, MIN(o) OVER (PARTITION BY request, hash) AS first
                           FROM (SELECT ${crashHash("(p ->> '$.hash')")} AS hash, substr(json_extract(p, '$.name'), 1, ${ERROR_NAME_MAX}) AS error, substr(json_extract(p, '$.message'), 1, ${MESSAGE_MAX}) AS message, session, r, a, request, o FROM e)
                           WHERE hash IS NOT NULL))
               WHERE place <= ${CRASHES_A_REQUEST} GROUP BY hash),
       listed AS (SELECT name, SUM(n) AS n, MAX(sessions) AS sessions, MAX(error) AS error, MAX(message) AS message
                  FROM (SELECT name, n, sessions, error, message FROM met UNION ALL SELECT name, n, NULL, NULL, NULL FROM (${totals ? `SELECT u.key AS name, u.value AS n FROM stat_day s CROSS JOIN json_each(s.totals) u WHERE s.kind = 'crashes' AND s.name = '' AND ${STORED}` : NONE})) WHERE name <> '${OTHER}' GROUP BY name)
       SELECT * FROM listed ORDER BY ${totals ? 'n DESC, sessions DESC' : 'sessions DESC, n DESC'}, name LIMIT ${LIST_MAX.errors + 1}`
    )
    .bind(...both, ...day)
    .all<{ name: string; n: number; sessions: number | null; error: string | null; message: string | null }>();
  const topErrors = errors.results.map((e) => ({ hash: e.name, name: e.error ?? '', message: e.message ?? '', count: e.n, sessions: e.sessions === null || e.sessions === 0 ? null : e.sessions }));

  const perf = await db
    .prepare(
      `WITH ${read('perf_sample')},
       x AS (SELECT ${gpuFamilySql("(p ->> '$.gpu')")} AS name, a, CASE WHEN r THEN session END AS session, CASE WHEN r THEN json_extract(p, '$.p50') END AS p50,
                    CASE WHEN r THEN json_extract(p, '$.p95') END AS p95, CASE WHEN r THEN json_extract(p, '$.p99') END AS p99,
                    CASE WHEN r AND ${number('units')} THEN json_extract(p, '$.units') END AS units
             FROM e WHERE ${number('p50')} AND ${number('p95')} AND ${number('p99')}),
       met AS (SELECT name, n, sessions, ${['p50', 'p95', 'p99', 'units'].map(middle).join(', ')}
               FROM (SELECT name, SUM(a) AS n, COUNT(DISTINCT session) AS sessions, ${['p50', 'p95', 'p99', 'units'].map(sorted).join(', ')} FROM x GROUP BY name)),
       stored AS (${totals ? `SELECT u.key AS name, u.value AS n FROM json_each(${storedSums('health')}, '$.families') u` : NONE})
       SELECT name AS family, SUM(n) AS n, MAX(sessions) AS sessions, MAX(p50) AS p50, MAX(p95) AS p95, MAX(p99) AS p99, MAX(units) AS units
       FROM (SELECT * FROM met UNION ALL SELECT name, n, NULL, NULL, NULL, NULL, NULL FROM stored) GROUP BY name`
    )
    .bind(...both, ...day)
    .all<{ family: string; n: number; sessions: number | null; p50: number | null; p95: number | null; p99: number | null; units: number | null }>();
  const frames = perf.results
    .map((x) => ({ family: x.family, samples: x.n, sessions: x.sessions === 0 ? null : x.sessions, p50: tenth(x.p50), p95: tenth(x.p95), p99: tenth(x.p99), medianUnits: x.units }))
    .sort((x, y) => y.samples - x.samples || x.family.localeCompare(y.family));

  const boot = await db
    .prepare(
      `WITH ${read('boot')}
       SELECT TOTAL(a) + ${totals ? `COALESCE(${storedSums('health')} ->> '$.boots', 0)` : '0'} AS n,
              ${middle('ms')}, ${placeOf('ms', 'MAX(0, (95 * json_array_length(ms) + 99) / 100 - 1)')} AS p95
       FROM (SELECT TOTAL(a) AS a, ${sorted('ms')} FROM (SELECT a, CASE WHEN r THEN json_extract(p, '$.ttffMs') END AS ms FROM e WHERE ${number('ttffMs')}))`
    )
    .bind(...both, ...day)
    .first<{ n: number; ms: number | null; p95: number | null }>();

  return {
    sessions,
    crashedSessions,
    crashFreeRate: sessions === 0 ? null : (sessions - crashedSessions) / sessions,
    topErrors,
    frames,
    boot: { n: boot?.n ?? 0, medianMs: boot?.ms ?? null, p95Ms: boot?.p95 ?? null },
  };
}
