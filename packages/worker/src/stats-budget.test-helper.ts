/**
 * The /stats/api query-budget world (GH-2273), for `stats-budget.test.ts`: every route `handleStats` serves under /stats/api
 * (the dashboard reads, the two blanks, the feedback API and the members admin API), one request metered as its own
 * invocation (`test-d1-meter.ts`, gated by `calls` against the platform's 50, the per-statement count reported). BOTH
 * databases share one meter: the limit is the invocation's, and the admin routes read the accounts database while the
 * dashboard reads the telemetry one.
 *
 * Each read is seeded at its read cap, so its pin is its worst case: more rows than every LIMIT a route reads under (the
 * accounts and feedback lists' 500, field health's `HEALTH_ROW_CAP` of each type, the feedback timeline's 300, the admin
 * find's `FIND_MAX` and journal's `JOURNAL_PAGE`), with the admin's game session on its first request of the day. The two
 * admin writes retry on a lost CAS (`CAS_TRIES`), so they run with 0 to 3 of their batches lost: `race` runs on the raw
 * database before each batch while fewer than `fails` have been lost, and `calm` before every later one (both the
 * caller's literals: a test file's).
 */
import type { DatabaseSync } from 'node:sqlite';
import { sessionCookieHeader } from './auth';
import { metered, newMeter, type Meter } from './test-d1-meter';
import { HEALTH_ROW_CAP } from './field-health';
import { handleStats } from './stats';
import { accountHarness } from './account/test-kit';
import { addMember, gameCookie, NOW, PASSWORD } from './admin/kit';
import { FIND_MAX, JOURNAL_PAGE } from './admin/config';

export { NOW };
/** The Free plan's queries per Worker invocation (a batch counts as one). */
export const LIMIT = 50;
const DAY = 86_400_000;
/** The member the admin routes read and correct, and the admin. */
export const TARGET = 'K7Q2ABCD';
const ADMIN = { id: 'adm', publicId: 'ADMQ0001', name: 'The Lead' };
/** The list LIMITs the feedback list and the accounts panel read under (`feedback-triage.ts`, `stats.ts`). */
const LIST_CAP = 500;
/** `feedback-triage.ts`'s TIMELINE_MAX. */
const TIMELINE_CAP = 300;
const SESSION = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const PLAYER = '0f8fad5b-d9cb-469f-a165-70867728950e';
/** The admin's game session refresh batch: not a route's own batch. */
const REFRESH = /^\d+\/\d+ batch\(\d+\) UPDATE session SET expires_at/;

export interface Run {
  status: number;
  calls: number;
  statements: number;
  opBatches: number;
  raced: number;
  over: number;
  log: string[];
  body: string;
}
export interface StatsRow {
  key: string;
  method: string;
  /** The path after `/stats/api/`, query included. */
  path: string;
  body?: (ctx: { n: number }) => Record<string, unknown>;
  /** Retries on a lost CAS: run with 0 to CAS_TRIES of its batches lost. */
  cas?: boolean;
  /** Sends the admin's game session and `x-rl-admin` (the members admin API). */
  admin?: boolean;
}
export interface StatsWorld {
  run: (row: StatsRow, fails: number, spent?: number) => Promise<Run>;
  raw: { telemetry: DatabaseSync; accounts: DatabaseSync };
}

const rawOf = (db: unknown): DatabaseSync => (db as { raw: DatabaseSync }).raw;

/** `full`: the read caps above (the dashboard's tens of thousands of rows); without it, only what the writes need. */
export async function statsWorld(o: { race: readonly string[]; calm?: readonly string[]; full: boolean; seed?: (db: { telemetry: DatabaseSync; accounts: DatabaseSync }) => void }): Promise<StatsWorld> {
  const meter: Meter = newMeter();
  let metering = false;
  let fails = 0;
  let raced = 0;
  let opBatches = 0;
  let accountsRaw: DatabaseSync | null = null;
  const opts = {
    limit: LIMIT,
    by: 'calls' as const,
    beforeBatch: () => {
      if (REFRESH.test(meter.log.at(-1) ?? '')) return;
      opBatches++;
      if (accountsRaw === null) return;
      if (raced < fails) {
        raced++;
        for (const sql of o.race) accountsRaw.prepare(sql).run();
      } else {
        for (const sql of o.calm ?? []) accountsRaw.prepare(sql).run();
      }
    },
  };
  const h = accountHarness({
    foreignKeys: true,
    now: NOW,
    handler: (req, env, now) =>
      handleStats(req, { ...env, STATS_PASSWORD: PASSWORD, QUEUE_LOCK_PEPPER: 'budget-pepper', ...(metering ? { DB: metered(env.DB, meter, opts), ACCOUNTS: metered(env.ACCOUNTS, meter, opts) } : {}) }, now),
  });
  const tel = rawOf(h.env.DB);
  const acc = rawOf(h.db);
  accountsRaw = acc;

  // The accounts database: the admin, the member it corrects (a credits row, a campaign mirroring it), the switches open.
  await addMember(h.db, ADMIN);
  const brigade = { version: 2, balance: 300, earned_total: 300, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, grants: [{ source: 'earned', amount: 300, missionId: 'beit_sahwan_1_recon', at: 1 }], coupons: [] };
  await addMember(h.db, { id: 'm1', publicId: TARGET, name: 'Sandstorm', free: 500, walletRevision: 4, brigade, campaignRevision: 9, identities: [['steam', '76561197960287930'], ['passkey', 'c1']] });
  acc.prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 300, 300, '{}', '{}', '[]', '{}', '{}', '{}', 4, 1)").run();
  acc.prepare("INSERT INTO admin_member VALUES ('adm', 1)").run();
  for (const name of ['admin', 'credits']) acc.prepare('INSERT INTO flags VALUES (?, ?, 1)').run(name, 'open');
  // More members matching the find than it returns.
  for (let i = 0; i < FIND_MAX + 5; i++) await addMember(h.db, { id: `s${i}`, publicId: `S${String(i).padStart(7, '0')}`, name: `Sand ${i}` });
  const admin = await gameCookie(h.db, 'adm', NOW);
  const stats = (await sessionCookieHeader(PASSWORD, NOW)).split(';')[0] ?? '';

  // The telemetry database: one note with a picture and a replay (id 1), and the flags its switch reads.
  tel.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('feedback', 'open', 1)").run();
  const note = tel.prepare(
    `INSERT INTO feedback (received_at, t, player, session, tester, build, source, category, text, mission, context, shot_bytes, replay_bytes, updated_at)
     VALUES (?, ?, ?, ?, 'dana', '0.122.0', 'pause', 'bug', 'Walked to the far wall.', 'beit_sahwan_breach', '{}', 32, 10, ?)`,
  );
  note.run(NOW - 60_000, NOW - 60_000, PLAYER, SESSION, NOW - 60_000);
  tel.prepare('INSERT INTO feedback_picture (feedback_id, bytes) VALUES (1, ?)').run(new Uint8Array(32));
  tel.prepare("INSERT INTO feedback_replay (feedback_id, json) VALUES (1, '{\"commands\":[1],\"tick\":1}')").run();
  if (o.full) {
    tel.exec('BEGIN');
    for (let i = 0; i < LIST_CAP + 10; i++) note.run(NOW - 120_000 - i, NOW - 120_000 - i, PLAYER, SESSION, NOW);
    const ev = tel.prepare("INSERT INTO events (type, player, session, tester, build, mission, t, received_at, dev, payload) VALUES (?, ?, ?, 'dana', '0.122.0', ?, ?, ?, 0, ?)");
    const at = NOW - DAY;
    for (const type of ['client_error', 'perf_sample', 'boot']) {
      for (let i = 0; i < HEALTH_ROW_CAP + 1; i++) ev.run(type, PLAYER, SESSION, null, at, at, '{}');
    }
    // The session's own timeline (the feedback detail's), past its cap.
    for (let i = 0; i < TIMELINE_CAP + 10; i++) ev.run('heartbeat', PLAYER, SESSION, 'beit_sahwan_breach', at + i, at + i, JSON.stringify({ tick: i }));
    for (const [type, payload] of [
      ['mission_start', { mission: 'beit_sahwan_breach', replay: false }],
      ['mission_end', { mission: 'beit_sahwan_breach', result: 'victory', tick: 6000, roe: 80, fielded: 5, lost: 1, objectivesDone: 1, objectivesTotal: 2 }],
      ['tutorial_step', { step: 0, steps: 14, prevMs: 0 }],
      ['campaign_progress', { mission: 'beit_sahwan_breach', missionsWon: 1 }],
      ['session_start', { screen: 'menu', renderer: 'three', viewport: [800, 600], returning: false }],
    ] as const) {
      ev.run(type, PLAYER, SESSION, 'mission' in payload ? payload.mission : null, at, at, JSON.stringify({ type, ...payload }));
    }
    const acct = tel.prepare("INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, tester, dev) VALUES (?, ?, 100, 100, '[]', '{}', 'dana', 0)");
    for (let i = 0; i < LIST_CAP + 10; i++) acct.run(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, at + i);
    const crash = tel.prepare("INSERT INTO crash_report (received_at, t, kind, launch, uptime_s, version, electron, platform, arch, gpu) VALUES (?, ?, 'renderer_gone', 'l1', 10, '0.122.0', '33', 'darwin', 'arm64', 'Metal')");
    for (let i = 0; i < 20; i++) crash.run(at + i, at + i);
    tel.exec('COMMIT');
  }
  o.seed?.({ telemetry: tel, accounts: acc });

  let n = 0;
  return {
    raw: { telemetry: tel, accounts: acc },
    run: async (row, f, spent = 0) => {
      // The admin's game session's first request of the day.
      acc.prepare('UPDATE session SET last_seen_day = last_seen_day - 1').run();
      Object.assign(meter, newMeter(), { calls: spent });
      fails = f;
      raced = 0;
      opBatches = 0;
      metering = true;
      try {
        const body = row.body?.({ n: ++n });
        const r = await h
          .call(row.method, `/stats/api/${row.path}`, {
            ...(body === undefined ? {} : { body }),
            cookie: row.admin === true ? `${stats}; ${admin}` : stats,
            headers: row.admin === true ? { 'x-rl-admin': '1' } : {},
          })
          .catch((e: unknown) => new Response(String(e), { status: 599 }));
        const out = { status: r.status, calls: meter.calls, statements: meter.n, opBatches, raced, over: meter.over, log: [...meter.log] };
        metering = false;
        return { ...out, body: await r.text() };
      } finally {
        metering = false;
      }
    },
  };
}

const OP = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The dashboard's reads and the two blanks: no admin session, the /stats password session only. */
export const DASHBOARD_ROWS: readonly StatsRow[] = [
  ...(['reach', 'summary', 'per-day', 'funnel', 'missions', 'testers', 'accounts', 'loadouts', 'health', 'crashes'] as const).map((p) => ({ key: `GET ${p}`, method: 'GET', path: p })),
  { key: 'GET timeline', method: 'GET', path: 'timeline?tester=dana' },
  { key: 'POST members/blank', method: 'POST', path: 'members/blank', body: () => ({ publicId: TARGET }) },
  { key: 'POST bots/blank', method: 'POST', path: 'bots/blank', body: () => ({ name: 'Rude Net' }) },
];
/** The feedback API (`handleFeedbackApi`), on note 1 (a picture and a replay). */
export const FEEDBACK_ROWS: readonly StatsRow[] = [
  { key: 'GET feedback', method: 'GET', path: 'feedback' },
  { key: 'GET feedback/count', method: 'GET', path: 'feedback/count' },
  { key: 'GET feedback/switch', method: 'GET', path: 'feedback/switch' },
  { key: 'POST feedback/switch', method: 'POST', path: 'feedback/switch', body: () => ({ open: false }) },
  { key: 'GET feedback/chat', method: 'GET', path: 'feedback/chat' },
  { key: 'POST feedback/chat', method: 'POST', path: 'feedback/chat', body: () => ({ open: false }) },
  { key: 'GET feedback/:id', method: 'GET', path: 'feedback/1' },
  { key: 'POST feedback/:id', method: 'POST', path: 'feedback/1', body: () => ({ action: 'file', issue: 512 }) },
  { key: 'POST feedback/:id delete', method: 'POST', path: 'feedback/1', body: () => ({ action: 'delete' }) },
  { key: 'GET feedback/:id/shot', method: 'GET', path: 'feedback/1/shot' },
  { key: 'GET feedback/:id/replay', method: 'GET', path: 'feedback/1/replay' },
];
/** The members admin API (`handleAdminApi`): the admin's game session, `x-rl-admin`, the switches open. */
export const ADMIN_ROWS: readonly StatsRow[] = [
  { key: 'GET members/whoami', method: 'GET', path: 'members/whoami', admin: true },
  { key: 'GET members/find', method: 'GET', path: 'members/find?q=Sand', admin: true },
  { key: 'GET members/:id', method: 'GET', path: `members/${TARGET}`, admin: true },
  { key: 'GET members/:id/journal', method: 'GET', path: `members/${TARGET}/journal`, admin: true },
  { key: 'POST members/:id/coins', method: 'POST', path: `members/${TARGET}/coins`, admin: true, cas: true, body: ({ n }) => ({ op_id: OP(n), mode: 'grant', amount: 100, reason: 'a lost match', revision: 4 }) },
  { key: 'POST members/:id/credits', method: 'POST', path: `members/${TARGET}/credits`, admin: true, cas: true, body: ({ n }) => ({ op_id: OP(n), mode: 'grant', amount: 100, reason: 'a lost campaign', revision: 4 }) },
  { key: 'POST members/switch', method: 'POST', path: 'members/switch', admin: true, body: () => ({ open: false }) },
  // GH-2877: the identity lock (two identities, the pepper bound) and the casual switch (a write that needs flags.admin open).
  { key: 'POST members/:id/lock', method: 'POST', path: `members/${TARGET}/lock`, admin: true, body: () => ({ action: 'lock', days: 30, reason: 'a map hack in a public match' }) },
  // GH-2892: the queue tester add (the member is not a tester yet, so the write changes something).
  { key: 'POST members/:id/tester', method: 'POST', path: `members/${TARGET}/tester`, admin: true, body: () => ({ action: 'add', reason: 'a friend of the lead' }) },
  { key: 'POST members/casual', method: 'POST', path: 'members/casual', admin: true, body: () => ({ value: 'testers' }) },
];
export { JOURNAL_PAGE };
