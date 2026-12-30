/** For tests only (GH-2477): literal telemetry seeded straight into the legacy `events` table (which `events_all` reads,
 *  so no ingest rule decides what lands), and a recorder that counts the statements a /stats read runs and the rows each
 *  one RETURNS. The rows a statement returns are what the Worker holds in memory; the statement count is the D1 budget. */
import type { D1Like, D1Stmt } from './d1';
import { openTestD1 } from './test-d1';

export interface Ev {
  type: string;
  player: string;
  /** Defaults to `s-<player>`. */
  session?: string;
  tester?: string | null;
  mission?: string | null;
  t: number;
  dev?: 0 | 1;
  /** The event's own fields; `type` is added. */
  payload?: Record<string, unknown>;
}

export function seedEvents(events: readonly Ev[]): D1Like {
  const db = openTestD1();
  const ins = db.raw.prepare(
    'INSERT INTO events (type, player, session, tester, build, mission, t, received_at, dev, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const e of events) {
    ins.run(e.type, e.player, e.session ?? `s-${e.player}`, e.tester ?? null, '0.0.0', e.mission ?? null, e.t, e.t, e.dev ?? 0, JSON.stringify({ type: e.type, ...e.payload }));
  }
  return db;
}

export interface StatementRead {
  sql: string;
  /** The rows the statement returned: `all`'s results, 1 for a `first` that found a row, 0 otherwise. */
  rows: number;
}

/** Wraps `db`: every `all`, `first` and `run` is one statement, recorded with the rows it returned. */
export function recorded(db: D1Like): { db: D1Like; reads: StatementRead[] } {
  const reads: StatementRead[] = [];
  const wrap = (inner: D1Stmt, sql: string): D1Stmt => ({
    bind: (...v) => wrap(inner.bind(...v), sql),
    run: async () => {
      reads.push({ sql, rows: 0 });
      return inner.run();
    },
    all: async <T>() => {
      const r = await inner.all<T>();
      reads.push({ sql, rows: r.results.length });
      return r;
    },
    first: async <T>() => {
      const r = await inner.first<T>();
      reads.push({ sql, rows: r === null ? 0 : 1 });
      return r;
    },
  });
  return { db: { prepare: (sql) => wrap(db.prepare(sql), sql), batch: (ss) => db.batch(ss) }, reads };
}
