/** Test harness for the accounts routes (GH-1075). Tests only: nothing in the Worker imports this file. */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { D1Like, D1Stmt, Env, RateLimiter } from '../d1';
import { openTestD1 } from '../test-d1';
import { memoryKV } from './kv';
import { handleAccount, type AccountCtx, type AccountDeps } from './routes';
import { createSession } from './session';
import { SESSION_COOKIE } from './config';
import { sha256Hex } from './crypto';
import { sha256Hex as couponHash } from '@lions/economy';

export const ACCOUNTS_MIGRATIONS = fileURLToPath(new URL('../../migrations-accounts/', import.meta.url));

/** The Worker's own origin, which `call` sends by default. */
export const TEST_ORIGIN = 'https://roaring-lions.pint12.workers.dev';

/** `Env` with the accounts bindings the harness always supplies. */
export type AccountTestEnv = Env & Required<Pick<Env, 'ACCOUNTS' | 'ACCOUNT_TOMBSTONES' | 'ACCOUNT_LIMIT' | 'ACCOUNT_OP_LIMIT'>>;

export interface CallInit {
  body?: unknown;
  /** Sent as is, instead of `body` (a malformed-JSON case). */
  rawBody?: string;
  cookie?: string;
  headers?: Record<string, string>;
  /** Default: the Worker's own origin. `null` sends none. */
  origin?: string | null;
}

export interface AccountHarnessOpts {
  foreignKeys?: boolean;
  failPut?: boolean;
  /** A limiter that rejects every call, by binding name. */
  denyLimiter?: ('ACCOUNT_LIMIT' | 'ACCOUNT_OP_LIMIT')[];
  /** The dispatcher under test; default `handleAccount`. */
  handler?: (req: Request, env: AccountTestEnv, now: number) => Promise<Response>;
  now?: number;
  /** The outbound calls the handler may make; default the real fetch. `sleep` defaults to `instantSleep` either way. */
  deps?: AccountDeps;
}

const limiter = (ok: boolean): RateLimiter => ({ limit: async () => ({ success: ok }) });

/** A `sleep` that returns at once, so the delete route's tombstone rewrite (GH-1534) costs a test no wall time. */
export const instantSleep = async (): Promise<void> => undefined;

export function accountHarness(opts: AccountHarnessOpts = {}) {
  const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS, foreignKeys: opts.foreignKeys });
  const kv = memoryKV({ failPut: opts.failPut });
  const deny = new Set(opts.denyLimiter ?? []);
  const env: AccountTestEnv = {
    DB: openTestD1(),
    ASSETS: { fetch: async () => new Response('not found', { status: 404 }) },
    ACCOUNTS: db,
    ACCOUNT_TOMBSTONES: kv,
    ACCOUNT_LIMIT: limiter(!deny.has('ACCOUNT_LIMIT')),
    ACCOUNT_OP_LIMIT: limiter(!deny.has('ACCOUNT_OP_LIMIT')),
  };
  const deps: AccountDeps = { fetch: (url, init) => globalThis.fetch(url, init), sleep: instantSleep, ...opts.deps };
  const handler = opts.handler ?? ((req, e, now) => handleAccount(req, e, now, deps));
  const call = (method: string, path: string, init: CallInit = {}): Promise<Response> => {
    const headers = new Headers({ 'x-rl-account': '1', 'content-type': 'application/json' });
    const origin = init.origin === undefined ? TEST_ORIGIN : init.origin;
    if (origin !== null) headers.set('origin', origin);
    if (init.cookie !== undefined) headers.set('cookie', init.cookie);
    for (const [k, v] of Object.entries(init.headers ?? {})) headers.set(k, v);
    const hasBody = init.body !== undefined && method !== 'GET' && method !== 'HEAD';
    const req = new Request(TEST_ORIGIN + path, {
      method,
      headers,
      body: init.rawBody ?? (hasBody ? JSON.stringify(init.body) : undefined),
    });
    return handler(req, env, opts.now ?? Date.now());
  };
  return { db, kv, env, call };
}

/** A stand-in for Steam's OpenID endpoint: records every call, answers `check_authentication`. */
export function steamStub(opts: { valid?: boolean; down?: boolean; status?: number } = {}): AccountDeps & { calls: { url: string; body: string }[] } {
  const calls: { url: string; body: string }[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, body: String(init.body ?? '') });
      if (opts.down === true) throw new Error('steam is down');
      return new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${opts.valid === false ? 'false' : 'true'}\n`, { status: opts.status ?? 200 });
    },
  };
}

/** A D1 whose `batch()` that carries an `account_op` insert waits until `n` reads matching `match` (default
 *  `/FROM account_op/`) have run, so `n` requests all read before any of them writes. `opened()` says the gate opened:
 *  a race test asserts it, so a build that stops reading does not make the race pass vacuously. With `arrivals`, the
 *  gate opens instead when `n` such batches are WAITING at it: every request has built from its own read and none has
 *  written, however many reads each build takes. Tests only. */
export function racingD1<T extends D1Like>(db: T, n: number, opts: { match?: RegExp; arrivals?: boolean } = {}): T & { opened(): boolean } {
  const match = opts.match ?? /FROM account_op/;
  let reads = 0;
  let waiting = 0;
  let open = false;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => { release = r; });
  const sqlOf = new WeakMap<D1Stmt, string>();
  const wrap = (s: D1Stmt, sql: string): D1Stmt => {
    const seen = () => {
      if (match.test(sql)) {
        reads++;
        if (opts.arrivals !== true && reads >= n) {
          open = true;
          release();
        }
      }
    };
    const out: D1Stmt = {
      bind: (...v) => wrap(s.bind(...v), sql),
      run: () => s.run(),
      all: async <R>() => {
        const rows = await s.all<R>();
        seen();
        return rows;
      },
      first: async <R>() => {
        const row = await s.first<R>();
        seen();
        return row;
      },
    };
    sqlOf.set(out, sql);
    return out;
  };
  return {
    ...db,
    prepare: (sql: string) => wrap(db.prepare(sql), sql),
    batch: async (ss: D1Stmt[]) => {
      if (ss.some((s) => /INSERT INTO account_op/.test(sqlOf.get(s) ?? ''))) {
        waiting++;
        if (opts.arrivals === true && waiting >= n) {
          open = true;
          release();
        }
        await gate;
      }
      return db.batch(ss);
    },
    opened: () => open,
  };
}

/** A D1 whose `batch()` throws, from inside the batch, when its first statement matching `match` is reached: the
 *  statements before it have run, so the real database's rollback is what the test then checks. Tests only. */
export function failingD1<T extends D1Like>(db: T, match: RegExp): T {
  const sqlOf = new WeakMap<D1Stmt, string>();
  const wrap = (s: D1Stmt, sql: string): D1Stmt => {
    const out: D1Stmt = { ...s, bind: (...v) => wrap(s.bind(...v), sql) };
    sqlOf.set(out, sql);
    return out;
  };
  return {
    ...db,
    prepare: (sql: string) => wrap(db.prepare(sql), sql),
    batch: (ss: D1Stmt[]) => {
      let hit = false;
      const mapped = ss.map((s): D1Stmt => {
        const sql = sqlOf.get(s) ?? '';
        if (hit || !match.test(sql)) return s;
        hit = true;
        return { ...s, run: () => Promise.reject(new Error(`injected failure at: ${sql.slice(0, 60)}`)) };
      });
      return db.batch(mapped);
    },
  };
}

/** Every table whose CREATE body declares a member_id column, plus `member`, read from the migration itself
 *  (an oracle that does not import MEMBER_TABLES). */
/** Member tables cleared by a TRIGGER on `DELETE FROM member` (in the migration that makes them), not by a statement of their own in
 *  `MEMBER_TABLES`: the cron deletes up to 40 members in one batch and its budget test pins 49 of the 50 statements an invocation
 *  allows (cron-budget.test.ts), so one more table statement would make 50. `queue/tester-delete.test.ts` proves the trigger. */
export const TRIGGER_CLEARED: ReadonlySet<string> = new Set(['queue_tester']);

export function memberTablesInMigration(withTriggerCleared = false): Set<string> {
  const out = new Set<string>(['member']);
  // Every migration, so a table a later one adds (admin_*) is seen. A rebuild's `<name>_new` is skipped: it is renamed to a
  // table an earlier migration already names.
  for (const f of readdirSync(ACCOUNTS_MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) {
    // A statement runs to its semicolon; comments are stripped first so a `;` in prose cannot cut one short.
    const bare = readFileSync(ACCOUNTS_MIGRATIONS + f, 'utf8').replace(/--.*$/gm, '');
    for (const m of bare.matchAll(/CREATE TABLE (\w+)\s*\(([^;]*);/g)) {
      const name = m[1] ?? '';
      if (/(^|[(,])\s*member_id\s+\w/.test(m[2] ?? '') && !name.endsWith('_new') && (withTriggerCleared || !TRIGGER_CLEARED.has(name))) out.add(name);
    }
  }
  return out;
}

export const SEED_PUBLIC_ID = 'K7Q2ABCD';
export const SEED_EARN = 'fixture-earn-string';

/** Member `m1` with a row in EVERY member table, a second member `n1`, a match shared with `n1` and one of M's alone.
 *  Returns M's session cookie (fresh at `now`). */
export async function seedFullMember(db: D1Like, now: number): Promise<{ memberId: string; idHash: string; cookie: string }> {
  const idHash = await sha256Hex(SEED_PUBLIC_ID);
  const run = (sql: string, ...v: unknown[]) => db.prepare(sql).bind(...v).run();
  await run('INSERT INTO member VALUES (?1, ?2, ?3, ?4, ?5, ?6)', 'm1', SEED_PUBLIC_ID, idHash, 'uh1', now, 0);
  await run('INSERT INTO member VALUES (?1, ?2, ?3, ?4, ?5, ?6)', 'n1', 'NNNN2222', await sha256Hex('NNNN2222'), 'uh2', now, 0);
  await run("INSERT INTO member_identity (id, member_id, provider, subject, created_at) VALUES ('i1','m1','steam','76561197960287930',?1)", now);
  await run("INSERT INTO member_identity (id, member_id, provider, subject, created_at, public_key, sign_count) VALUES ('i2','m1','passkey','cred-1',?1, x'0A0B0C0D', 3)", now);
  await run("INSERT INTO member_identity (id, member_id, provider, subject, state, created_at) VALUES ('i3','m1','recovery','code-hash','pending',?1)", now);
  await run("INSERT INTO member_identity (id, member_id, provider, subject, created_at) VALUES ('i4','n1','steam','76561197960287931',?1)", now);
  await run("INSERT INTO profile (member_id, display_name, show_record, updated_at, avatar, avatar_rev) VALUES ('m1','Callsign One',1,?1,'p:crest-claw',2)", now);
  await run("INSERT INTO profile (member_id, display_name, show_record, updated_at) VALUES ('n1','Callsign Two',0,?1)", now);
  await run("INSERT INTO wallet (member_id, free, earn, earn_lifetime, entitlements, updated_at) VALUES ('m1', 5, ?1, '{}', '{}', ?2)", SEED_EARN, now);
  await run("INSERT INTO coin_journal (member_id, at, kind, free_delta, detail, op_id) VALUES ('m1', ?1, 'earn', 5, '{}', 'o1')", now);
  // GH-1680 C1: raw inserts, as the coin rows above are (a fixture, not a writer: C-2 skips this file).
  await run(
    "INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, updated_at) VALUES ('m1', 40, 40, '{\"m\":40}', '{}', '[]', '{}', '{}', '{}', ?1)",
    now,
  );
  await run("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', ?1, 'grant', 40, '{}', 'o3', 'start-1')", now);
  await run("INSERT INTO admin_member VALUES ('m1', ?1)", now);
  await run("INSERT INTO queue_tester (member_id, added_at) VALUES ('m1', ?1)", now);
  await run("INSERT INTO admin_action (at, admin_id, member_id, action, mode, delta, before, after, reason, op_id) VALUES (?1, 'n1', 'm1', 'coins', 'grant', 5, 0, 5, 'seeded for the table map', 'o2')", now);
  await run("INSERT INTO coupon_use VALUES ('m1','c1',?1)", now);
  await run("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, updated_at) VALUES ('m1','{}','{}',4,?1)", now);
  await run("INSERT INTO save_slot (member_id, slot_id, name, saved_at, build, body, bytes) VALUES ('m1','s1','Slot',?1,'b','{}',2)", now);
  await run("INSERT INTO device_claim VALUES ('m1','dev1',?1,'{}')", now);
  await run("INSERT INTO rate_day VALUES ('acct-ops', 'm1', 1, 3)");
  await run("INSERT INTO rate_day VALUES ('acct-ops', 'n1', 1, 3)");
  await run("INSERT INTO rate_day VALUES ('acct-claim', 'm1', 1, 2)");
  await run("INSERT INTO rate_day VALUES ('acct-claim', 'n1', 1, 2)");
  for (const m of ['m1', 'n1']) {
    await run("INSERT INTO rate_day VALUES ('acct-reads', ?1, 1, 7)", m); // the heavy reads, exports and delete attempts of that day
    await run("INSERT INTO rate_day VALUES ('acct-export', ?1, 1, 2)", m);
    await run("INSERT INTO rate_day VALUES ('acct-delete', ?1, 1, 1)", m);
    await run("INSERT INTO rate_day VALUES ('rooms-member', ?1, 1, 4)", m); // the versus rooms that member made that day
  }
  await run("INSERT INTO rate_day VALUES ('acct-credits', 'm1', 1, 40)"); // GH-1680 C3: the credits granted that day
  await run("INSERT INTO account_op VALUES ('m1','op1','profile.patch',?1,'{}')", now);
  await run("INSERT INTO auth_challenge VALUES ('chal1','steam-link','m1','pre1',?1)", now + 300_000);
  for (const code of ['SHARED', 'SOLO']) {
    await run("INSERT INTO match_record VALUES (?1, 1000, 2000, 'm', 'x', NULL, 'k', 'ended', 0, 10, 'b', 1)", code);
  }
  await run("INSERT INTO match_seat VALUES ('SHARED',1000,0,'m1','member','kdf',NULL)");
  await run("INSERT INTO match_seat VALUES ('SHARED',1000,1,'n1','member','sarim',NULL)");
  await run("INSERT INTO match_seat VALUES ('SOLO',1000,0,'m1','member','kdf',NULL)");
  await run("INSERT INTO match_seat VALUES ('SOLO',1000,1,NULL,'bot','sarim','easy')");
  const s = await createSession(db, 'm1', now);
  await db.batch(s.statements);
  return { memberId: 'm1', idHash, cookie: `${SESSION_COOKIE}=${s.token}` };
}

/** A member `id` with a profile, an empty wallet (valid JSON) and a fresh session; returns its cookie. */
export async function seedWalletMember(db: D1Like, id: string, now: number, opts: { free?: number } = {}): Promise<{ memberId: string; cookie: string }> {
  const run = (sql: string, ...v: unknown[]) => db.prepare(sql).bind(...v).run();
  await run('INSERT INTO member (id, public_id, id_hash, user_handle, created_at, last_seen_day) VALUES (?1, ?2, ?3, ?4, ?5, 0)', id, `PUB-${id}`, `hash-${id}`, `uh-${id}`, now);
  await run('INSERT INTO profile (member_id, display_name, show_record, updated_at) VALUES (?1, ?2, 0, ?3)', id, 'Callsign', now);
  const empty = '{"welcomed":false,"campaignDone":false,"backfilled":false,"missions":{}}';
  await run(
    "INSERT INTO wallet (member_id, free, earn, earn_lifetime, entitlements, updated_at) VALUES (?1, ?2, ?3, ?3, '{\"units\":{},\"upgrades\":{}}', ?4)",
    id, opts.free ?? 0, empty, now,
  );
  if ((opts.free ?? 0) > 0) {
    await run("INSERT INTO coin_journal (member_id, at, kind, free_delta, detail, op_id) VALUES (?1, ?2, 'claim', ?3, '{}', 'seed')", id, now, opts.free);
  }
  const s = await createSession(db, id, now);
  await db.batch(s.statements);
  return { memberId: id, cookie: `${SESSION_COOKIE}=${s.token}` };
}

/** A seeded member's wallet entitlements, written as given (raw JSON: `readWallet`'s `migrateRoar` settles them on read). */
export async function setWalletEntitlements(db: D1Like, id: string, entitlements: unknown): Promise<void> {
  await db.prepare('UPDATE wallet SET entitlements = ?1 WHERE member_id = ?2').bind(JSON.stringify(entitlements), id).run();
}

/** The coupon table the coupon and claim tests inject (GH-1415). The shipped `data/coupons.json` is EMPTY: a hash of a
 *  code in a public repository is a public grant. One code, two grants under its hash, as the routes' "one code, several
 *  entries" rule needs: credits only, and coins far above `CLAIM_COUPON_COINS_CAP`. */
export const TEST_COUPON_CREDIT_ID = 'fx_credits_10k';
export const TEST_COUPON_COIN_ID = 'fx_coins_100k';
export function testCouponTable(code: string): { id: string; sha256: string; credits?: number; coins?: number }[] {
  return [
    { id: TEST_COUPON_CREDIT_ID, sha256: couponHash(code), credits: 10_000 },
    { id: TEST_COUPON_COIN_ID, sha256: couponHash(code), coins: 100_000 },
  ];
}

/** A `claim` journal row carrying `detail.coupons` (Task 2.7 writes this shape), with the wallet raised to match so
 *  the journal still balances. Tests only: no production path writes the journal outside coin.ts. */
export async function seedClaimCoupons(db: D1Like, memberId: string, now: number, coupons: { id: string; credited: number; capped: boolean }[], kind: 'claim' | 'backfill' = 'claim'): Promise<void> {
  const total = coupons.reduce((n, c) => n + c.credited, 0);
  await db.batch([
    db.prepare("UPDATE wallet SET free = free + ?2, revision = revision + 1 WHERE member_id = ?1").bind(memberId, total),
    db.prepare("INSERT INTO coin_journal (member_id, at, kind, free_delta, detail, op_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(memberId, now, kind, total, JSON.stringify({ coupons }), `seed-${kind}-${now}-${coupons.length}`),
  ]);
}

/** A handler context for calling `budgetedOp` and the writers directly, with no route in between. */
export function ctxFor(env: Env, now: number): AccountCtx {
  return {
    req: new Request(TEST_ORIGIN + '/api/account/test'),
    env,
    now,
    deps: { fetch: async () => new Response('no', { status: 500 }) },
    path: 'test',
    params: {},
  };
}

/** A harness whose handler can be pointed at a wrapped database (failing or racing) after construction. With a
 *  `clock`, a non-zero `clock.t` replaces the harness's `now` (a test moves time by writing it). Tests only. */
export function swappableHarness(now: number, clock?: { t: number }) {
  let over: D1Like | null = null;
  const h = accountHarness({
    now,
    handler: (req, env, at) => handleAccount(req, over === null ? env : { ...env, ACCOUNTS: over }, (clock?.t ?? 0) || at, undefined),
  });
  return { h, use: (d: D1Like | null) => { over = d; } };
}

/** A D1Like that remembers every value bound to any statement, in order (tests only: the privacy tests search it). */
export function recordingD1(inner: D1Like): { db: D1Like; bound: unknown[] } {
  const bound: unknown[] = [];
  const wrap = (sql: string): ReturnType<D1Like['prepare']> => {
    const mk = (args: unknown[]): ReturnType<D1Like['prepare']> => {
      const real = inner.prepare(sql).bind(...args);
      return { bind: (...v) => { bound.push(...v); return mk(v); }, run: () => real.run(), all: <T>() => real.all<T>(), first: <T>() => real.first<T>() };
    };
    return mk([]);
  };
  return { db: { prepare: wrap, batch: (ss) => inner.batch(ss) }, bound };
}
