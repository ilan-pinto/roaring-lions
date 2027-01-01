/**
 * Test harness for the casual queue (GH-687 slice 1). Tests only: nothing the Worker ships imports it.
 *
 * `SqliteStorage` is a Durable Object storage over node:sqlite, so the object's REAL SQL runs unchanged (the match room's
 * `FakeStorage` knows only that room's statements). It meters what Workers Free bills: a row written per changed row of an
 * INSERT/UPDATE/DELETE, and one per `setAlarm()`, as `FakeStorage` does. Sockets are `match/fake-do.ts`'s.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { DurableStateLike, DurableStorageLike, HibernatingSocket, SqlRows } from '../do-types';
import type { D1Like, DurableObjectNamespaceLike, Env } from '../d1';
import { FakeSocket } from '../match/fake-do';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { openTestD1 } from '../test-d1';
import { SESSION_COOKIE } from '../account/config';
import { createSession } from '../account/session';
import { Matchmaker, type MatchmakerOptions } from './matchmaker';
import { encodeHead, type QueueHead } from './entry';
import { memberHash } from './keys';
import type { CasualMap, CreatePublicBody } from './contract';
import type { Side } from './protocol';

export class SqliteStorage implements DurableStorageLike {
  private readonly db = new DatabaseSync(':memory:');
  readonly kv = new Map<string, unknown>();
  rowsWritten = 0;
  alarmAt: number | null = null;
  alarmsSet = 0;
  /** Every table and its rows, for "nothing about an entry is stored". */
  dump(): Record<string, Record<string, unknown>[]> {
    const out: Record<string, Record<string, unknown>[]> = {};
    for (const t of this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) out[t.name] = this.db.prepare(`SELECT * FROM ${t.name}`).all() as Record<string, unknown>[];
    return out;
  }
  async get<T>(key: string): Promise<T | undefined> { return this.kv.get(key) as T | undefined; }
  async put<T>(key: string, value: T): Promise<void> { this.rowsWritten++; this.kv.set(key, structuredClone(value)); }
  async setAlarm(t: number): Promise<void> { this.rowsWritten++; this.alarmsSet++; this.alarmAt = t; }
  async getAlarm(): Promise<number | null> { return this.alarmAt; }
  async deleteAlarm(): Promise<void> { this.alarmAt = null; }
  async deleteAll(): Promise<void> { this.kv.clear(); }
  readonly sql = {
    exec: (query: string, ...b: unknown[]): SqlRows => {
      const st = this.db.prepare(query);
      if (/^\s*(SELECT|WITH)/i.test(query) || /\bRETURNING\b/i.test(query)) {
        const rows = st.all(...(b as SQLInputValue[])) as Record<string, unknown>[];
        if (/\bRETURNING\b/i.test(query)) this.rowsWritten += rows.length;
        return { toArray: () => rows };
      }
      const r = st.run(...(b as SQLInputValue[]));
      if (!/^\s*CREATE/i.test(query)) this.rowsWritten += Number(r.changes);
      return { toArray: () => [] };
    },
  };
}

export class QueueState implements DurableStateLike {
  readonly storage = new SqliteStorage();
  readonly sockets: FakeSocket[] = [];
  acceptWebSocket(ws: WebSocket): void { this.sockets.push(ws as unknown as FakeSocket); }
  getWebSockets(): WebSocket[] { return this.sockets.filter((s) => !s.disconnected) as unknown as WebSocket[]; }
}

/** A deterministic [0, 1) stream (a 32-bit LCG), so a draw is the same every run. */
export const lcg = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
};

/** The relay's side of `create-public`, as the contract describes it. `lose` makes the answer to the Nth create vanish AFTER the room is made. */
export function fakeRooms(opts: { hangConflictJson?: boolean; loseFirstAnswer?: boolean; foreignFirst?: boolean; badRequest?: boolean; serverError?: number } = {}) {
  const made = new Map<string, CreatePublicBody>();
  const requests: { code: string; body: CreatePublicBody }[] = [];
  let lost = false;
  let unreachable = false;
  let hangState = false;
  let hangCreate = false;
  let createCalls = 0;
  let beforeCreate: (() => Promise<void>) | null = null;
  let beforeState: (() => Promise<void>) | null = null;
  let everyRoom: Partial<{ started: boolean; over: boolean }> = {};
  const stateCalls: string[] = [];
  /** Resolved at the next `/state` call, in the same synchronous step as the push (GH-2635: a signal, not a count of turns). */
  const stateWaiters: (() => void)[] = [];
  const pub = new Map<string, Partial<{ started: boolean; over: boolean; missing: (0 | 1)[]; left: (0 | 1)[]; offerId: string }>>();
  let foreign = opts.foreignFirst === true;
  let errors = opts.serverError ?? 0;
  const ns: DurableObjectNamespaceLike = {
    idFromName: (name) => name,
    get: (id) => ({
      async fetch(req: Request): Promise<Response> {
        if (new URL(req.url).pathname === '/state') {
          stateCalls.push(id as string);
          for (const w of stateWaiters.splice(0)) w();
          if (unreachable) throw new Error('network: room unreachable');
          if (hangState) return new Promise<Response>(() => undefined);
          if (beforeState !== null) await beforeState();
          const room = made.get(id as string);
          if (room === undefined) return new Response('no room', { status: 404 });
          return Response.json({ status: 'waiting', seats: 2, public: { offerId: room.offerId, started: false, over: false, missing: [], left: [], ...everyRoom, ...pub.get(id as string) } });
        }
        createCalls++;
        if (hangCreate) return new Promise<Response>(() => undefined);
        if (beforeCreate !== null) await beforeCreate();
        const body = (await req.json()) as CreatePublicBody;
        requests.push({ code: id as string, body });
        if (opts.hangConflictJson === true) return new Response(new ReadableStream({ start() { /* never closes */ } }), { status: 409 });   // headers now, body never
        if (opts.badRequest === true) return new Response('bad', { status: 400 });
        if (errors > 0) { errors--; return new Response('boom', { status: 503 }); }
        if (foreign) { foreign = false; return Response.json({ offerId: 'someone-elses' }, { status: 409 }); }
        const have = made.get(body.code);
        if (have !== undefined) return Response.json({ offerId: have.offerId }, { status: 409 });
        made.set(body.code, body);
        if (opts.loseFirstAnswer === true && !lost) { lost = true; throw new Error('network: the answer was lost'); }
        return new Response('{}', { status: 201 });
      },
    }),
  };
  return { ns, made, requests, stateCalls, createCalls: (): number => createCalls, nextState: (): Promise<void> => new Promise<void>((r) => { stateWaiters.push(r); }), setPublic: (code: string, patch: Partial<{ started: boolean; over: boolean; missing: (0 | 1)[]; left: (0 | 1)[]; offerId: string }>): void => { pub.set(code, { ...pub.get(code), ...patch }); }, setEvery: (patch: Partial<{ started: boolean; over: boolean }>): void => { everyRoom = patch; }, setUnreachable: (v: boolean): void => { unreachable = v; }, setHangState: (v: boolean): void => { hangState = v; }, setHangCreate: (v: boolean): void => { hangCreate = v; }, setBeforeCreate: (fn: (() => Promise<void>) | null): void => { beforeCreate = fn; }, setBeforeState: (fn: (() => Promise<void>) | null): void => { beforeState = fn; } };
}

const realSetImmediate = globalThis.setImmediate;
const realNow = process.hrtime.bigint;

/** GH-2692: a wait for an EVENT, bounded by wall time, never a count of event-loop turns (200 turns ran out first on a slow CI
 *  shard, and the fake clock then fired before the event). It polls between macrotasks with the real `setImmediate` and
 *  measures with the real `process.hrtime.bigint`, both captured when this module loads, before any test can call
 *  `vi.useFakeTimers()` (whose defaults fake both, `node:timers` included), so it works inside any fake-timer block and
 *  never moves the fake clock.
 *  Throws, naming `what`, once `ms` of wall time pass without the event; the 4 s default is under vitest's 5 s test timeout,
 *  so the named error, not a bare timeout, is what a red run shows. */
export async function within<T>(p: Promise<T>, what: string, ms = 4_000): Promise<T> {
  let settled: { ok: true; value: T } | { ok: false; error: unknown } | null = null;
  p.then((value) => { settled = { ok: true, value }; }, (error: unknown) => { settled = { ok: false, error }; });
  await until(() => settled !== null, what, ms);
  const s = settled as unknown as { ok: true; value: T } | { ok: false; error: unknown };
  if (!s.ok) throw s.error;
  return s.value;
}

/** `within` for a condition rather than a promise: resolves once `cond()` holds, polled between real macrotasks. */
export async function until(cond: () => boolean, what: string, ms = 4_000): Promise<void> {
  const end = realNow() + BigInt(ms) * 1_000_000n;
  while (!cond()) {
    if (realNow() > end) throw new Error(`${what}: not within ${ms} ms of wall time`);
    await new Promise((r) => realSetImmediate(r));
  }
}

export const T0 = Date.UTC(2026, 11, 20, 12, 0, 0);
export const OLD = T0 - 10 * 86_400_000;

/** Seeds a member (and optionally the tester row, a profile and agreed records) into ACCOUNTS. */
export async function seedMember(db: D1Like, n: number, o: { tester?: boolean; createdAt?: number; lastSeenDay?: number; wins?: number; lossesAgreed?: number; winsDisagreed?: number } = {}): Promise<string> {
  const id = `member-${n}`;
  await db.prepare('INSERT INTO member (id, public_id, id_hash, user_handle, created_at, last_seen_day) VALUES (?1, ?2, ?3, ?4, ?5, 1)').bind(id, `PUB${String(n).padStart(5, '0')}`, `hash-${n}`, `handle-${n}`, o.createdAt ?? OLD).run();
  if (o.lastSeenDay !== undefined) await db.prepare('UPDATE member SET last_seen_day = ?1 WHERE id = ?2').bind(o.lastSeenDay, id).run();
  await db.prepare('INSERT INTO profile (member_id, display_name, show_record, updated_at) VALUES (?1, ?2, 1, 1)').bind(id, `Name ${n}`).run();
  if (o.tester !== false) await db.prepare('INSERT INTO queue_tester (member_id, added_at) VALUES (?1, 1)').bind(id).run();
  const rec = async (k: number, seat: number, winner: number | null, agreed: number): Promise<void> => {
    const code = `R${n}-${k}`;
    await db.prepare(`INSERT INTO match_record (code, started_at, ended_at, map, matchup, kit, reason, winner_seat, ticks, build, agreed) VALUES (?1, 1, 2, 'tel_marum', 'mirror', 'matched', 'x', ?2, 10, 'b', ?3)`).bind(code, winner, agreed).run();
    await db.prepare(`INSERT INTO match_seat (code, started_at, seat, member_id, kind, side) VALUES (?1, 1, ?2, ?3, 'member', 'kdf')`).bind(code, seat, id).run();
  };
  let k = 0;
  for (let i = 0; i < (o.wins ?? 0); i++) await rec(k++, 0, 0, 1);
  for (let i = 0; i < (o.lossesAgreed ?? 0); i++) await rec(k++, 0, 1, 1);
  for (let i = 0; i < (o.winsDisagreed ?? 0); i++) await rec(k++, 0, 0, 0);
  return id;
}

/** A sign-in identity of a member (GH-2877): the rows the lock keys are made from. */
export async function seedIdentity(db: D1Like, memberId: string, provider: string, subject: string): Promise<void> {
  await db.prepare("INSERT INTO member_identity (id, member_id, provider, subject, state, created_at) VALUES (?1, ?2, ?3, ?4, 'active', 1)").bind(`${memberId}-${provider}-${subject}`, memberId, provider, subject).run();
}

export async function setFlag(db: D1Like, value: string): Promise<void> {
  await db.prepare(`INSERT INTO flags (name, value, updated_at) VALUES ('casual', ?1, 1) ON CONFLICT (name) DO UPDATE SET value = ?1`).bind(value).run();
}

/** A live session cookie for a member. */
export async function cookieFor(db: D1Like, memberId: string, now: number): Promise<string> {
  const s = await createSession(db, memberId, now);
  await db.batch(s.statements);
  return `${SESSION_COOKIE}=${s.token}`;
}

export interface JoinOpts { old?: boolean; lockKeys?: string[]; sides?: Side[]; maps?: CasualMap[]; build?: string; requeue?: string; net?: string; netPrev?: string; newcomer?: boolean; band?: number; tester?: boolean; wins?: number }

/** One whole object under test: a real `Matchmaker` over a SQLite storage, a real ACCOUNTS schema, a fake relay and a hand-driven clock. */
export async function makeQueue(o: { wall?: () => number; signRequeue?: MatchmakerOptions['signRequeue']; db?: D1Like; rooms?: ReturnType<typeof fakeRooms>; seed?: number; ticketSecret?: string; flag?: string; env?: Partial<Env> } = {}) {
  const db = o.db ?? openTestD1({ dir: ACCOUNTS_MIGRATIONS });
  const rooms = o.rooms ?? fakeRooms();
  const state = new QueueState();
  const clock = { t: T0 };
  const timers: { fn: () => void; at: number }[] = [];
  const secret = o.ticketSecret ?? 'test-ticket-secret';
  const env = { ACCOUNTS: db, TICKET_SECRET: secret, ROOMS: rooms.ns, ...o.env } as unknown as Env;
  const opts: MatchmakerOptions = {
    now: () => clock.t, random: lcg(o.seed ?? 7), ...(o.wall === undefined ? {} : { wall: o.wall }), ...(o.signRequeue === undefined ? {} : { signRequeue: o.signRequeue }),
    setTimer: (fn, ms) => { const t = { fn, at: clock.t + ms }; timers.push(t); return t; },
    clearTimer: (h) => { const i = timers.indexOf(h as { fn: () => void; at: number }); if (i >= 0) timers.splice(i, 1); },
  };
  await setFlag(db, o.flag ?? 'testers');
  const mm = new Matchmaker(state, env, opts);
  let n = 0;
  const sockets = new Map<string, FakeSocket>();
  const connect = async (who: number, j: JoinOpts = {}): Promise<{ ws: FakeSocket; id: string; h: string }> => {
    if ((await db.prepare('SELECT 1 AS x FROM member WHERE id = ?1').bind(`member-${who}`).first()) === null) await seedMember(db, who, { tester: j.tester !== false, ...(j.wins === undefined ? {} : { wins: j.wins }) });
    const id = `member-${who}`;
    const head: QueueHead = {
      memberId: id, netKey: j.net ?? `net-${who}`, ...(j.netPrev === undefined ? {} : { netPrev: j.netPrev }), band: j.band ?? 0, newcomer: j.newcomer ?? false,
      member: { memberId: id, publicId: `PUB${String(who).padStart(5, '0')}`, name: `Name ${who}`, showRecord: true, record: { won: 0, lost: 0, drawn: 0 } },
      ...(j.lockKeys === undefined ? {} : { lockKeys: j.lockKeys }),
    };
    const ws = new FakeSocket();
    const h = await memberHash(secret, id);
    mm.acceptSocket(ws.asSocket() as HibernatingSocket, head, h);
    sockets.set(id, ws);
    n++;
    return { ws, id, h };
  };
  const send = async (ws: FakeSocket, msg: unknown): Promise<void> => { await mm.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(msg)); };
  const join = async (who: number, j: JoinOpts = {}) => {
    const c = await connect(who, j);
    await send(c.ws, { t: 'join', build: j.build ?? 'b1', sides: j.sides ?? ['kdf'], maps: j.maps ?? ['beit_sahwan_outskirts'], ...(j.old === true ? {} : { missed: true }), ...(j.requeue === undefined ? {} : { requeue: j.requeue }) });
    return c;
  };
  /** Advances the clock, fires the due in-memory timers and, if the alarm is due, the alarm. */
  const advance = async (ms: number): Promise<void> => {
    clock.t += ms;
    for (const t of [...timers].filter((x) => x.at <= clock.t)) { timers.splice(timers.indexOf(t), 1); t.fn(); }
    if (state.storage.alarmAt !== null && state.storage.alarmAt <= clock.t) { state.storage.alarmAt = null; await mm.alarm(); }
    await settled();
  };
  const settled = async (): Promise<void> => { await mm.idle(); };
  /** Runs SQL on the test ACCOUNTS database directly (a DDL the Worker never issues: dropping a table to make a read fail). */
  const exec = (sql: string): void => { (db as unknown as { raw: DatabaseSync }).raw.exec(sql); };
  return { db, exec, rooms, state, mm, clock, timers, env, secret, connect, join, send, advance, sockets, count: () => n };
}

/** Makes every ACCOUNTS statement whose SQL contains `text` never answer (a hung D1 read). */
export function hangOn(q: { env: Env; db: D1Like }, text: string): void {
  const hang = (): Promise<never> => new Promise<never>(() => undefined);
  const stuck = { bind: () => stuck, first: hang, all: hang, run: hang };
  const real = q.db;
  (q.env as { ACCOUNTS?: unknown }).ACCOUNTS = { ...real, prepare: (sql: string) => (sql.includes(text) ? stuck : real.prepare(sql)), batch: real.batch.bind(real) };
}

export type Queue = Awaited<ReturnType<typeof makeQueue>>;

/** What a socket was sent, parsed. */
export const said = (ws: FakeSocket): { t: string; [k: string]: unknown }[] => ws.messages() as { t: string; [k: string]: unknown }[];
/** The `matched` a socket was sent, or a failure. */
export function matchedOf(ws: FakeSocket): { code: string; seat: 0 | 1; ticket: string; requeue: string } {
  const m = lastOf(ws, 'matched');
  if (m === undefined) throw new Error('no matched was sent');
  return m as unknown as { code: string; seat: 0 | 1; ticket: string; requeue: string };
}
export const lastOf = (ws: FakeSocket, t: string): { t: string; [k: string]: unknown } | undefined => said(ws).filter((m) => m.t === t).at(-1);

export { encodeHead };
