/**
 * The D1 query meter, for tests only (moved here from `cron-budget.test.ts`, GH-1432, so the claim route's budget test,
 * `account/claim-budget.test.ts`, meters the same way). It wraps a `D1Like` and counts, per invocation:
 *   - `n`: a query per `run`/`all`/`first` and one per STATEMENT of a `batch` (the batch's statements are unwrapped so they
 *     are not counted twice). This repository's conservative policy for the cron (`cron-budget.test.ts`).
 *   - `calls`: a batch as ONE query, the platform's own count (Cloudflare's D1 limits page, "Queries per Worker invocation").
 * The query that takes the gated count (`by`, `n` unless a test says `calls`) past `limit` THROWS, and `over` records it even
 * where the caller swallows the error, so a run past the limit cannot pass quietly. `beforeBatch` runs ahead of a batch's
 * statements, with the batch's length (a race a test stages).
 */
import type { D1Like, D1Stmt } from './d1';

export interface Meter {
  n: number;
  calls: number;
  over: number;
  log: string[];
}

export const newMeter = (): Meter => ({ n: 0, calls: 0, over: 0, log: [] });

export interface MeterOpts {
  /** The count past which a query throws (the Free plan's 50 per invocation, by default). */
  limit?: number;
  /** Which count the limit gates: `n` (per statement, the cron's policy) or `calls` (a batch as one, the platform's). */
  by?: 'n' | 'calls';
  beforeBatch?: (count: number) => void | Promise<void>;
}

export function metered(db: D1Like, meter: Meter, opts: MeterOpts = {}): D1Like {
  const limit = opts.limit ?? 50;
  const by = opts.by ?? 'n';
  type W = D1Stmt & { inner: D1Stmt; sql: string };
  const spend = (k: number, what: string): void => {
    meter.calls++;
    meter.n += k;
    meter.log.push(`${meter.n}/${meter.calls} ${what}`);
    if (meter[by] > limit) {
      meter.over++;
      throw new Error(`D1 query ${meter[by]} in one invocation, past the ${limit} allowed: ${what}`);
    }
  };
  const wrap = (inner: D1Stmt, sql: string): W => ({
    inner,
    sql,
    bind: (...v) => wrap(inner.bind(...v), sql),
    run: async () => {
      spend(1, sql.slice(0, 60));
      return inner.run();
    },
    all: async <T>() => {
      spend(1, sql.slice(0, 60));
      return inner.all<T>();
    },
    first: async <T>() => {
      spend(1, sql.slice(0, 60));
      return inner.first<T>();
    },
  });
  return {
    prepare: (sql) => wrap(db.prepare(sql), sql),
    batch: async (ss) => {
      spend(ss.length, `batch(${ss.length}) ${(ss[0] as W).sql.slice(0, 40)}`);
      await opts.beforeBatch?.(ss.length);
      return db.batch(ss.map((s) => (s as W).inner));
    },
  };
}
