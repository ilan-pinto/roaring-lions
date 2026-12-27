/**
 * The one way a page reads stored telemetry: the newest `READ_MAX` events, never the whole store. A date, a tester
 * or a session lives inside the stored JSON, so no filter narrows a scan of `events_all`. Here the LIMIT sits on the
 * scan itself: newest request first by id, the requests before the legacy per-event table (which is no longer written,
 * so every row in it is older), and the scan stops at the limit. Filters apply outside it, so the read stays the same
 * size as the store grows.
 */

/** The most stored events, `players` rows, `accounts` rows or crash reports one read takes: the newest. `stats-bounded.test.ts`
 *  holds what one open of the page reads in all (GH-3004). */
export const READ_MAX = 2_500;

/**
 * The newest `max` stored events as a derived table, for a FROM clause: `events_all`'s ten columns, then `src`, `seq` and
 * `pos`, which number an event in storage order (the legacy table, then the requests by id, each in the order it was
 * sent). Fewer than `max` stored: exactly the view's rows.
 *
 * The scan is bounded by `max` only while nothing sorts inside it: each ORDER BY is the table's own key, walked
 * backwards, and CROSS JOIN keeps the requests the outer loop. `UNION ALL` runs its arms in order, and the outer LIMIT
 * counts across both; each arm's own LIMIT is what makes its ORDER BY count.
 * Every stored request holds at least one event, so at most `max` requests are read.
 * An event's JSON is taken out of its request once, as `v`, and every column is read from that one text: SQLite then parses
 * it once, not once a column.
 */
export const recentEvents = (max: number = READ_MAX): string => `(
  SELECT * FROM (
    SELECT json_extract(v, '$.type') AS type, json_extract(v, '$.player') AS player,
           json_extract(v, '$.session') AS session, json_extract(v, '$.tester') AS tester,
           json_extract(v, '$.build') AS build, json_extract(v, '$.mission') AS mission,
           json_extract(v, '$.t') AS t, received_at,
           CASE WHEN json_extract(v, '$.dev') = 1 THEN 1 ELSE 0 END AS dev, v AS payload,
           1 AS src, seq, pos
    FROM (SELECT b.id AS seq, b.received_at AS received_at, j.key AS pos, j.value AS v
          FROM event_batch b CROSS JOIN json_each(b.events) j ORDER BY b.id DESC LIMIT ${max}))
  UNION ALL
  SELECT * FROM (
    SELECT type, player, session, tester, build, mission, t, received_at, dev, payload, 0 AS src, id AS seq, 0 AS pos
    FROM events ORDER BY id DESC LIMIT ${max})
  LIMIT ${max})`;
