/** For tests only: telemetry stored the way ingest stores it (one `event_batch` row a request, a `players` row a sender),
 *  in bulk, and one open of the /stats page through the real dispatcher, counted by the row meter (`test-d1-rows.ts`). */
import { sessionCookieHeader } from './auth';
import type { D1Like, Env } from './d1';
import { handleStats } from './stats';
import type { RowCount, RowD1 } from './test-d1-rows';

export const ROWS_NOW = Date.UTC(2026, 11, 20);
const PASSWORD = 'p'.repeat(24);
export const MINUTE = 60_000;
/** `i` from `first`, `n` of them. The cast: D1 binds a JavaScript number as a REAL, and `'p' || 1.0` is `p1.0`. */
export const COUNT = (first: string, n: string) => `WITH RECURSIVE c(i) AS (SELECT CAST(${first} AS INTEGER) UNION ALL SELECT i + 1 FROM c WHERE i < ${first} + ${n} - 1)`;

/** Adds `n` requests of `perBatch` events, one a minute after the ones already stored, each from a sender of its own (`p1`,
 *  `p2`, ...) labelled tester dana, in session `s-<sender>`. `event`: its fields, `@` standing for the sender. */
export async function storeRequests(raw: D1Like, n: number, perBatch: number, event: Record<string, unknown> = { type: 'mission_start', mission: 'beit_sahwan_breach', replay: false }): Promise<void> {
  const had = (await raw.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM event_batch').first<{ n: number }>())?.n ?? 0;
  const t0 = ROWS_NOW - 60 * 86_400_000;
  const events = JSON.stringify(
    Array.from({ length: perBatch }, () => ({ v: 1, player: '@', session: 's-@', tester: 'dana', build: '0.1.0', t: 0, ...event })),
  );
  for (let done = 0; done < n; done += 1000) {
    const k = Math.min(1000, n - done);
    await raw
      .prepare(
        `${COUNT('?1', '?2')} INSERT INTO event_batch (id, received_at, player, events)
         SELECT i, CAST(?3 AS INTEGER) + i * ${MINUTE}, 'p' || i, replace(replace(?4, '@', 'p' || i), '"t":0', '"t":' || (CAST(?3 AS INTEGER) + i * ${MINUTE})) FROM c`,
      )
      .bind(had + done + 1, k, t0, events)
      .run();
    await raw
      .prepare(`${COUNT('?1', '?2')} INSERT INTO players (player, first_seen, last_seen, tester) SELECT 'p' || i, CAST(?3 AS INTEGER) + i * ${MINUTE}, CAST(?3 AS INTEGER) + i * ${MINUTE}, 'dana' FROM c`)
      .bind(had + done + 1, k, t0)
      .run();
  }
}

/** Adds `n` rows to each of the page's other tables: `accounts`, `crash_report`, `feedback` (new notes), and the legacy per-event table. */
export async function storeOtherRows(raw: D1Like, n: number): Promise<void> {
  const had = (await raw.prepare('SELECT COUNT(*) AS n FROM events').first<{ n: number }>())?.n ?? 0;
  const c = COUNT(`${had + 1}`, '?1');
  const t0 = ROWS_NOW - 60 * 86_400_000;
  for (const sql of [
    `${c} INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, tester, dev) SELECT 'p' || i, ?2 + i, 1, 1, '[]', '[]', 'dana', 0 FROM c`,
    `${c} INSERT INTO crash_report (received_at, t, kind, launch, uptime_s, version, electron, platform, arch, gpu) SELECT ?2 + i, ?2 + i, 'renderer_gone', 'l' || i, 1, '0.1.' || i, '33', 'darwin', 'arm64', 'g' || i FROM c`,
    `${c} INSERT INTO feedback (received_at, t, build, source, category, text, context, updated_at) SELECT ?2 + i, ?2 + i, '0.1.0', 'pause', 'bug', 'x', '{}', ?2 + i FROM c`,
    `${c} INSERT INTO events (type, player, session, tester, build, mission, t, received_at, dev, payload) SELECT 'mission_start', 'p' || i, 's-p' || i, 'dana', '0.1.0', 'beit_sahwan_breach', ?2 + i, ?2 + i, 0, '{}' FROM c`,
  ]) await raw.prepare(sql).bind(n, t0).run();
}

/** One GET of a /stats/api path, signed in. */
export async function statsGet(db: D1Like, path: string, accounts?: D1Like): Promise<Response> {
  const cookie = (await sessionCookieHeader(PASSWORD, ROWS_NOW)).split(';')[0] ?? '';
  return handleStats(new Request(`https://g.dev/stats/api/${path}`, { headers: { cookie } }), { DB: db, ...(accounts === undefined ? {} : { ACCOUNTS: accounts }), STATS_PASSWORD: PASSWORD, ASSETS: { fetch: async () => new Response('') } } as Env, ROWS_NOW);
}

/** Every panel in `paths` read once, as one page open does; throws unless each answers 200. */
export async function rowsOf(d1: RowD1, paths: readonly string[], query = 'range=all&who=all'): Promise<RowCount & { by: Record<string, number> }> {
  const by: Record<string, number> = {};
  const total: RowCount = { read: 0, written: 0, log: [] };
  for (const p of paths) {
    const got = await d1.measure(async () => {
      const r = await statsGet(d1.db, `${p}?${query}`, d1.accounts);
      if (r.status !== 200) throw new Error(`${p}: ${r.status} ${await r.text()}`);
    });
    by[p] = got.read;
    total.read += got.read;
    total.written += got.written;
    total.log.push(...got.log.map((l) => `${p}: ${l}`));
  }
  return { ...total, by };
}
