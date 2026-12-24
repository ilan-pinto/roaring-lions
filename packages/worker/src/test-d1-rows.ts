/**
 * The D1 ROW meter, for tests only (GH-3004). `test-d1-meter.ts` counts queries, the per-invocation limit; this counts rows
 * read and written (Cloudflare's D1 pricing page: rows read are rows scanned, not rows returned). It sums D1's own
 * `meta.rows_read` and `meta.rows_written` over what one request ran, on Miniflare's D1, which reports both. The
 * node:sqlite double (`test-d1.ts`) has no such count, so a row budget can only be asserted here.
 *
 *   const d1 = await openRowD1();                  // both databases, every migration applied
 *   const got = await d1.measure(() => worker.fetch(req, { DB: d1.db, ACCOUNTS: d1.accounts, ... }));
 *   expect(got.written, got.log.join('\n')).toBe(0);
 *   await d1.close();
 *
 * Seed through `d1.raw.db` / `d1.raw.accounts`, which the meter never sees. One `measure` at a time.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import type { D1Like, D1Stmt } from './d1';

const dirOf = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

/** The part of a D1 result the meter reads. D1 returns it from `run`, `all` and each statement of a `batch`. */
interface RowResult {
  results: unknown[];
  meta: { rows_read: number; rows_written: number };
}

export interface RowCount {
  read: number;
  written: number;
  /** One line a statement: its rows read, rows written and the head of its SQL. */
  log: string[];
}

export interface RowD1 {
  /** The telemetry database (`migrations/`), metered. */
  db: D1Like;
  /** The accounts database (`migrations-accounts/`), metered. */
  accounts: D1Like;
  /** The same two databases, not metered: for seeding and for reading back. */
  raw: { db: D1Like; accounts: D1Like };
  /** Runs `fn` and returns its value with the rows it read and wrote, over both databases. */
  measure<T>(fn: () => Promise<T>): Promise<RowCount & { value: T }>;
  close(): Promise<void>;
}

/** A migration file as its statements: D1 takes one statement a prepare, and a trigger's body holds semicolons of its own. */
function statementsOf(sql: string): string[] {
  const text = sql.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n');
  const out: string[] = [];
  let cur = '';
  for (const part of text.split(';')) {
    cur += (cur === '' ? '' : ';') + part;
    if (/\bCREATE\s+TRIGGER\b/i.test(cur) && !/\bEND\s*$/i.test(cur)) continue;
    if (cur.trim() !== '') out.push(cur);
    cur = '';
  }
  if (cur.trim() !== '') throw new Error(`a migration ends inside a statement: ${cur.trim().slice(0, 80)}`);
  return out;
}

async function migrate(db: D1Like, dir: string): Promise<void> {
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    await db.batch(statementsOf(readFileSync(dir + f, 'utf8')).map((s) => db.prepare(s)));
  }
}

function rowMetered(db: D1Like, count: RowCount): D1Like {
  type W = D1Stmt & { inner: D1Stmt; sql: string };
  const add = (r: unknown, sql: string): RowResult => {
    const got = r as RowResult;
    const { rows_read: read, rows_written: written } = got.meta ?? {};
    // A driver that reports no count must fail the test, never read as zero rows.
    if (typeof read !== 'number' || typeof written !== 'number') throw new Error(`no row count for: ${sql}`);
    count.read += read;
    count.written += written;
    count.log.push(`${read} read, ${written} written: ${sql.replace(/\s+/g, ' ').trim().slice(0, 100)}`);
    return got;
  };
  const wrap = (inner: D1Stmt, sql: string): W => ({
    inner,
    sql,
    bind: (...v) => wrap(inner.bind(...v), sql),
    run: async () => add(await inner.run(), sql),
    all: async <T>() => add(await inner.all<T>(), sql) as unknown as { results: T[] },
    // D1's own `first` drops the meta; it runs the whole statement and returns row one, as this does.
    first: async <T>() => (add(await inner.all<T>(), sql).results[0] as T | undefined) ?? null,
  });
  return {
    prepare: (sql) => wrap(db.prepare(sql), sql),
    batch: async (ss) => {
      const out = await db.batch(ss.map((s) => (s as W).inner));
      out.forEach((r, i) => add(r, (ss[i] as W).sql));
      return out;
    },
  };
}

export async function openRowD1(): Promise<RowD1> {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response(""); } }',
      compatibilityDate: '2026-09-01',
      d1Databases: ['DB', 'ACCOUNTS'],
    }),
  );
  try {
    const raw = {
      db: (await mf.getD1Database('DB')) as unknown as D1Like,
      accounts: (await mf.getD1Database('ACCOUNTS')) as unknown as D1Like,
    };
    await migrate(raw.db, dirOf('../migrations/'));
    await migrate(raw.accounts, dirOf('../migrations-accounts/'));
    const count: RowCount = { read: 0, written: 0, log: [] };
    return {
      db: rowMetered(raw.db, count),
      accounts: rowMetered(raw.accounts, count),
      raw,
      measure: async (fn) => {
        Object.assign(count, { read: 0, written: 0, log: [] });
        const value = await fn();
        return { value, read: count.read, written: count.written, log: [...count.log] };
      },
      close: () => mf.dispose(),
    };
  } catch (err) {
    await mf.dispose();
    throw err;
  }
}
