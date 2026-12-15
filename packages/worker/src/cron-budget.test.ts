/**
 * GH-1432: one `scheduled()` run stays under the Workers Free plan's 50 D1 queries per invocation, whatever the backlogs.
 *
 * GH-1417 (lead, 27 Nov): a run is one of TWO passes, by the parity of the UTC day (`cron.ts`). Every test below that is not about the retention
 * pass runs the MAIN pass (even days), the work `scheduled()` did daily before the split, so its pinned numbers did not move; the
 * retention pass (odd days: the privacy trim) is metered on its own in the last block, and each pass is held strictly under 50.
 *
 * COUNTED PER STATEMENT, ON PURPOSE: a stricter budget than the platform's. Cloudflare's D1 limits page
 * (https://developers.cloudflare.com/d1/platform/limits/, "Queries per Worker invocation") counts a `db.batch()` call as ONE query, not
 * one per statement (the PM's reading of the page, PR 1518). This meter nevertheless charges every statement of a batch as a query, and
 * every `run`/`all`/`first` as one, as a deliberate conservative policy of this repository: a run that fits 50 statements fits 50
 * queries with room to spare. `calls` (a batch as one) is the platform's own count, tallied alongside. Both databases are metered into
 * ONE count (the telemetry D1 and the accounts D1 share the invocation's 50), and the 51st statement THROWS, so a run past the policy
 * cannot pass quietly.
 *
 * The seeds are the worst case each sweep can face: more expired feedback than a run clears, more raw events and stale players than the
 * slices clear, idle members past the member cap, a KV listing of dead tombstones that costs a query a page and finds nothing, live
 * tombstones past the reconciler's room, and a sign-in race that makes the member delete cost its dearest path. A run that cannot clear
 * the backlog must still make progress: the same seeds are run again until nothing is left, every run under the limit, so "bounded"
 * cannot mean "stuck".
 */
import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import worker from './index';
import { passOf, runCronPass } from './cron';
import { PURGE_BATCH_SLICE, PURGE_BATCH_SLICES, PURGE_PLAYER_SLICE, PURGE_PLAYER_SLICES } from './ingest';
import { PURGE_EXPIRED_BATCHES, PURGE_EXPIRED_SLICE, PURGE_EXPIRED_STATEMENTS, PURGE_PRIVACY_BATCHES, PURGE_PRIVACY_STATEMENTS, PURGE_REPORT_LIMIT, PURGE_REPORT_STATEMENTS, RETENTION_MS } from './feedback-triage';
import { FEEDBACK_LIMITS } from './feedback-ingest';
import { ACCOUNT_CRON_STATEMENTS, MEMBER_IDLE_DAYS, SWEEP_MEMBERS_PER_RUN } from './account/sweep';
import { DUE_MEMBERS_MAX } from './account/delete';
import { accountHarness } from './account/test-kit';
import { dayOf } from './rate-day';
import type { Env } from './d1';
import { metered, type Meter } from './test-d1-meter';

const DAY = 86_400_000;
const NOW = 20_000 * DAY + 3_600_000;
const OLD = NOW - RETENTION_MS - DAY;
/** The Free plan's queries per Worker invocation (the platform counts a batch as one; this file charges it per statement, the stricter policy). */
const LIMIT = 50;
const CUTOFF = dayOf(NOW) - MEMBER_IDLE_DAYS - 1;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

interface Seeds { feedback: number; eventBatches: number; legacyEvents: number; players: number; idleMembers: number; deadTombstones: number; liveTombstones: number }
/** Past what one run clears, for every sweep. */
const WORST: Seeds = {
  feedback: PURGE_EXPIRED_BATCHES * PURGE_EXPIRED_SLICE * 4 + 50,
  eventBatches: PURGE_BATCH_SLICES * PURGE_BATCH_SLICE + 10,
  legacyEvents: 3100,
  players: PURGE_PLAYER_SLICES * PURGE_PLAYER_SLICE + 7,
  idleMembers: 60,
  deadTombstones: 1500,
  liveTombstones: 30,
};

async function world(seeds: Seeds, race = false) {
  const h = accountHarness({ now: NOW });
  const tel = (h.env.DB as unknown as { raw: DatabaseSync }).raw;
  const acc = (h.db as unknown as { raw: DatabaseSync }).raw;
  const many = (db: DatabaseSync, sql: string, count: number, row: (i: number) => unknown[]) => {
    db.exec('BEGIN');
    const ins = db.prepare(sql);
    for (let i = 0; i < count; i++) ins.run(...(row(i) as never[]));
    db.exec('COMMIT');
  };
  many(tel, `INSERT INTO feedback (id, received_at, t, player, build, source, category, text, context, shot_bytes, updated_at) VALUES (?1, ?2, 1, 'p', 'b', 'pause', 'bug', 'x', '{}', 1, 1)`, seeds.feedback, (i) => [i + 1, OLD]);
  many(tel, 'INSERT INTO feedback_picture (feedback_id, bytes) VALUES (?1, x\'00\')', seeds.feedback, (i) => [i + 1]);
  many(tel, "INSERT INTO event_batch (received_at, player, events) VALUES (?1, 'p', '[]')", seeds.eventBatches, () => [OLD]);
  many(tel, "INSERT INTO events (type, player, session, build, t, received_at, payload) VALUES ('x', 'p', 's', 'b', 1, ?1, '{}')", seeds.legacyEvents, () => [OLD]);
  many(tel, 'INSERT INTO players (player, first_seen, last_seen) VALUES (?1, 0, ?2)', seeds.players, (i) => [id(i), OLD - i]);
  many(tel, "INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, dev) VALUES (?1, ?2, 1, 1, '[]', '[]', 0)", seeds.players, (i) => [id(i), OLD]);
  tel.prepare("INSERT INTO match_desync (code, tick, hash_a, hash_b, config, frames, frame_count, created_at) VALUES ('c', 1, 1, 2, '{}', '[]', 0, ?1)").run(OLD);
  tel.prepare("INSERT INTO match_snap_mismatch (code, tick, kind, sha_a, sha_b, digest, created_at) VALUES ('c', 1, 'k', 'a', 'b', 1, ?1)").run(OLD);
  tel.prepare("INSERT INTO rate_day VALUES ('s', 'k', ?1, 1)").run(dayOf(NOW) - 9);
  acc.prepare("INSERT INTO rate_day VALUES ('s', 'k', ?1, 1)").run(dayOf(NOW) - 9);
  // Idle members: the sweep tombstones and deletes them, oldest first.
  many(acc, 'INSERT INTO member VALUES (?1, ?2, ?3, ?4, 1, ?5)', seeds.idleMembers, (i) => ['idle' + i, 'PI' + i, 'hidle' + i, 'uidle' + i, CUTOFF - 100 + i]);
  // Tombstones whose members are long gone sort BEFORE the live ones, so only a scan that resumes ever reaches them.
  const dead = (i: number) => 'tomb:a' + String(i).padStart(6, '0');
  for (let i = 0; i < seeds.deadTombstones; i++) await h.kv.put(dead(i), JSON.stringify({ deletedAt: 1, lastSeenDay: 5 }));
  many(acc, 'INSERT INTO member VALUES (?1, ?2, ?3, ?4, 1, ?5)', seeds.liveTombstones, (i) => ['live' + i, 'PL' + i, 'zlive' + i, 'ulive' + i, dayOf(NOW) - 10]);
  for (let i = 0; i < seeds.liveTombstones; i++) await h.kv.put('tomb:zlive' + i, JSON.stringify({ deletedAt: 1, lastSeenDay: dayOf(NOW) - 10 }));
  const meter: Meter = { n: 0, calls: 0, over: 0, log: [] };
  // The race: a sign-in lands just before the member delete batch (more than the sweep's five expiry statements), so every guard holds.
  const bump = (count: number) => { if (race && count > 5) acc.prepare('UPDATE member SET last_seen_day = ?1').run(dayOf(NOW)); };
  const env: Env = { ...h.env, DB: metered(h.env.DB, meter, { limit: LIMIT }), ACCOUNTS: metered(h.db, meter, { limit: LIMIT, beforeBatch: bump }) };
  const count = (db: DatabaseSync, table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const left = () => ({
    feedback: (tel.prepare('SELECT COUNT(*) AS n FROM feedback WHERE shot_bytes IS NOT NULL').get() as { n: number }).n,
    pictures: count(tel, 'feedback_picture'),
    eventBatches: count(tel, 'event_batch'),
    legacyEvents: count(tel, 'events'),
    players: count(tel, 'players'),
    members: count(acc, 'member'),
  });
  const tombs = async (prefix: string) => (await h.kv.list({ prefix })).keys.length;
  return { env, meter, left, kv: h.kv, tombs, acc, tel };
}

async function run(w: Awaited<ReturnType<typeof world>>): Promise<number> {
  w.meter.n = 0;
  w.meter.calls = 0;
  w.meter.log = [];
  await runCronPass(w.env, Date.now(), 'main');
  expect(w.meter.over, w.meter.log.join('\n')).toBe(0);
  return w.meter.n;
}

const memberDeletes = (log: string[]) => log.filter((s) => / batch\(19\) /.test(s)).length;

describe('one scheduled() run stays under 50 D1 queries with worst-case backlogs, metered per statement as a stricter policy than the platform\'s batch-as-one count (GH-1432)', () => {
  it('the static worst case of every sweep sums under the limit', () => {
    // expired (slices x 3) + events (3 slices + legacy) + players (heal 2 + slices x 2 + orphans) + desync + snap + rate_day (telemetry)
    // + admin views + the account cron (expiry 5 + idle select + 2 pages + ONE member delete of 19 + the survivor select).
    // GH-1680 C1, the lead's ruling of 22 Nov: the credits tables took the member delete from 17 to 19 statements, and RECONCILE_PAGES
    // went from 3 to 2 to pay for them, so the worst case is 49, one under the limit.
    const worst = PURGE_EXPIRED_BATCHES * PURGE_EXPIRED_STATEMENTS + (PURGE_BATCH_SLICES + 1) + (2 + 2 * PURGE_PLAYER_SLICES + 1) + 3 + 1 + ACCOUNT_CRON_STATEMENTS;
    expect(worst).toBe(49);
    expect(worst).toBeLessThan(LIMIT);
  });

  it('the meter is not blind: a run with the limit lowered under its cost throws, and the throw is recorded', async () => {
    const w = await world(WORST);
    w.meter.n = LIMIT - 5; // as if 45 queries were already spent in this invocation
    await expect(runCronPass(w.env, Date.now(), 'main')).rejects.toThrow(/past the 50 allowed/);
    expect(w.meter.over).toBeGreaterThan(0);
  });

  it('a run against every worst-case backlog at once, then the same backlogs run down: no run reaches 50, and none is stuck', async () => {
    const w = await world(WORST);
    const first = await run(w);
    // Not vacuous: the first run really did spend most of the budget, and left backlog behind for every sweep.
    expect(first, w.meter.log.join('\n')).toBeGreaterThanOrEqual(45);
    expect(memberDeletes(w.meter.log)).toBe(1);
    const after = w.left();
    expect(after.feedback).toBeGreaterThan(0);
    expect(after.eventBatches).toBeGreaterThan(0);
    expect(after.players).toBeGreaterThan(0);
    expect(after.members).toBe(WORST.idleMembers - SWEEP_MEMBERS_PER_RUN + WORST.liveTombstones);
    expect(first, w.meter.log.join('\n')).toBeLessThan(LIMIT);
    const counts = [first];
    for (let i = 0; i < 60 && Object.values(w.left()).some((v) => v > 0); i++) counts.push(await run(w));
    expect(w.left()).toEqual({ feedback: 0, pictures: 0, eventBatches: 0, legacyEvents: 0, players: 0, members: 0 });
    expect(Math.max(...counts), counts.join(',')).toBeLessThan(LIMIT);
    // `members: 0` is also the proof the cursor works: the 30 live members' tombstones sort after 1,500 dead ones, which no single run reads.
  });

  it('a backlog of live tombstones fills the delete batch to its 40 members, in one batch, and drains', async () => {
    const w = await world({ ...WORST, deadTombstones: 0, liveTombstones: 100 });
    const first = await run(w);
    expect(first, w.meter.log.join('\n')).toBeLessThan(LIMIT);
    expect(memberDeletes(w.meter.log)).toBe(1);
    expect(w.left().members).toBe(WORST.idleMembers + 100 - DUE_MEMBERS_MAX);
    const counts = [first];
    for (let i = 0; i < 20 && w.left().members > 0; i++) counts.push(await run(w));
    expect(w.left().members).toBe(0);
    expect(Math.max(...counts), counts.join(',')).toBeLessThan(LIMIT);
  });

  it('with a sign-in racing the member delete (the dearest path: the batch, then the survivor select), still under 50', async () => {
    // 200 dead tombstones first, so the scan reads both its pages before it finds the live ones: every share at its worst.
    const w = await world({ ...WORST, deadTombstones: 200 }, true);
    const first = await run(w);
    expect(first, w.meter.log.join('\n')).toBeLessThan(LIMIT);
    // Every guard held: one delete batch, one survivor select, nobody deleted, and the cancelled tombstones pruned.
    expect(memberDeletes(w.meter.log)).toBe(1);
    expect(w.meter.log.filter((s) => / SELECT id, last_seen_day FROM member WHERE id IN/.test(s)).length).toBe(1);
    expect(w.left().members).toBe(WORST.idleMembers + WORST.liveTombstones);
    expect(await w.tombs('tomb:hidle')).toBe(0);
    expect(first).toBe(49);
  });

  it('a realistic day (a day of ingest ageing out, a few members, 90 days of tombstones) costs well under the limit and clears it by the next run', async () => {
    const w = await world({ feedback: 300, eventBatches: 5000, legacyEvents: 0, players: 2000, idleMembers: 2, deadTombstones: 200, liveTombstones: 1 });
    const n = await run(w);
    expect(n, w.meter.log.join('\n')).toBeLessThan(LIMIT);
    // GH-1680 C1 (RECONCILE_PAGES 3 -> 2, the lead's ruling of 22 Nov): two pages of 90 reach 180 of the 203 tombstones, so the live
    // member, whose tombstone sorts last, waits one run. Everything else clears on the first.
    expect(w.left()).toEqual({ feedback: 0, pictures: 0, eventBatches: 0, legacyEvents: 0, players: 0, members: 1 });
    // Telemetry 14 (one partial feedback slice 3, events 2 + legacy 1, players 5, desync, snap, rate_day), admin views 1, accounts 27
    // (expiry 5, idle select 1, two pages over 180 of the 203 tombstones, one delete batch of 19 for the two idle members).
    expect(n).toBe(42);
    const next = await run(w);
    expect(w.left()).toEqual({ feedback: 0, pictures: 0, eventBatches: 0, legacyEvents: 0, players: 0, members: 0 });
    // A quiet day (20), the third page of the listing (1, the cursor resumes there), and one delete batch of 19 for the live member.
    expect(next, w.meter.log.join('\n')).toBe(40);
  });

  it('GH-1530: one member whose delete always fails, among 39 good ones: two runs delete nobody, the third records it alone, the fourth deletes the 39; every run under 50', async () => {
    // Every telemetry backlog at its worst as well, so the account fallback is metered against a full run, not an idle one.
    const w = await world({ ...WORST, idleMembers: 0, deadTombstones: 0, liveTombstones: DUE_MEMBERS_MAX });
    // 'zlive0' sorts first on the tombstone page and every day is the same, so live0 is the oldest queued: the first one tried alone.
    w.acc.exec("CREATE TRIGGER stuck BEFORE DELETE ON member WHEN OLD.id = 'live0' BEGIN SELECT RAISE(ABORT, 'stuck member'); END");
    const live = () => (w.acc.prepare("SELECT COUNT(*) AS n FROM member WHERE id LIKE 'live%'").get() as { n: number }).n;
    const shared = (log: string[]) => log.filter((s) => / batch\(19\) WITH due\(id, day\) AS \(VALUES \(\?1, \?2\), /.test(s)).length;
    const alone = (log: string[]) => log.filter((s) => / batch\(19\) WITH due\(id, day\) AS \(VALUES \(\?1, \?2\)\) /.test(s)).length;
    // PR 1540 review: with a record, the idle select also reads which recorded members exist. It must stay ONE statement.
    const union = (log: string[]) => log.filter((s) => / SELECT id, id_hash, last_seen_day, 1 AS idle FROM \(/.test(s)).length;
    const runs: { n: number; live: number; shared: number; alone: number; union: number; threw: boolean }[] = [];
    const once = async (): Promise<void> => {
      w.meter.n = 0;
      w.meter.calls = 0;
      w.meter.log = [];
      const threw = await runCronPass(w.env, Date.now(), 'main').then(() => false, () => true);
      expect(w.meter.over, w.meter.log.join('\n')).toBe(0);
      runs.push({ n: w.meter.n, live: live(), shared: shared(w.meter.log), alone: alone(w.meter.log), union: union(w.meter.log), threw });
    };
    for (let i = 0; i < 4; i++) await once();
    expect(runs.map((r) => [r.live, r.shared, r.alone, r.threw])).toEqual([
      [40, 1, 0, true], // the shared batch of 40 fails
      [40, 1, 0, true], // again: the threshold (2)
      [40, 0, 1, true], // live0 alone: it fails, and is recorded
      [1, 1, 0, true], // the 39 in one shared batch; live0 is left out, and the run still fails so it is seen
    ]);
    for (const r of runs) expect(r.n).toBeLessThan(LIMIT);
    // The alone run costs what a shared run does (one 19-statement batch): the fallback adds KV calls, never a D1 statement.
    expect(runs.map((r) => r.n)).toEqual([47, 43, 43, 43]);
    expect(runs.map((r) => r.union)).toEqual([0, 0, 0, 1]); // run 4 has a record: its existence check rode the idle select
    expect(w.acc.prepare("SELECT id FROM member WHERE id LIKE 'live%'").all()).toEqual([{ id: 'live0' }]);
    expect(await w.kv.get('tomb:zlive0')).not.toBeNull(); // its deletion is still on record
    expect(await w.tombs('tomb:zlive')).toBe(DUE_MEMBERS_MAX); // the 39 keep theirs too: dead ones, for `gone`
    // PR 1540 delta review, N1: a week on, the hold is over and live0 is retried alone FROM THE RECORD (its existence check rides the
    // idle select, so nothing is added): one 19-statement batch where a shared run has one. 40 = a quiet day (20), the alone batch (19)
    // and one page of the tombstone listing (1); the backlogs that made runs 1 to 4 dearer are drained by now.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 7 * DAY);
      await once();
    } finally {
      vi.useRealTimers();
    }
    expect(runs[4]).toMatchObject({ live: 1, shared: 0, alone: 1, union: 1, threw: true });
    expect(runs[4]?.n).toBe(40);
    // The way out, metered: live0's rows go by another path (the route), and the next run is green and drops the record.
    w.acc.exec('DROP TRIGGER stuck');
    w.acc.exec("DELETE FROM member WHERE id = 'live0'");
    await once();
    expect(runs[5]).toMatchObject({ live: 0, shared: 0, alone: 0, union: 1, threw: false });
    expect(runs[5]?.n).toBe(21); // the backlogs are drained by now: a quiet day (20) plus one page of the 40 dead tombstones
    expect(await w.kv.get('reconcile:failing')).toBeNull();
  });

  it('a quiet day costs exactly 20 statements in 12 calls: each sweep\'s fixed statements, and nothing a bound should have removed', async () => {
    const w = await world({ feedback: 0, eventBatches: 0, legacyEvents: 0, players: 0, idleMembers: 0, deadTombstones: 0, liveTombstones: 0 });
    // Telemetry: expired 3 (one empty slice), desync 1, snap 1, events 2, players 5 (heal 2, one slice 2, orphans 1), rate_day 1 = 13.
    // Accounts: expiry batch 5, idle select 1, admin views 1 = 7. A tombstone listing of nothing, and no one due, cost no D1 query.
    expect(await run(w), w.meter.log.join('\n')).toBe(20);
    expect(w.meter.calls).toBe(12);
  });
});

/** GH-2249 (review S2): the retention pass's cost against every worst backlog at once, as MEASURED (a literal, not a sum of constants). */
const MEASURED_RETENTION_WORST = 27;

describe('GH-1417: each pass is metered on its own and stays strictly under 50; every delete the privacy page promises daily runs on both', () => {
  const ODD = 20_001 * DAY + 3_600_000; // dayOf 20001: odd
  const EVEN = ODD + DAY;
  const NONE: Seeds = { feedback: 0, eventBatches: 0, legacyEvents: 0, players: 0, idleMembers: 0, deadTombstones: 0, liveTombstones: 0 };
  /** `count` expired privacy requests with no contact and a free-text first line: nothing for the main pass, all of it for the trim. */
  const seedPrivacy = (tel: DatabaseSync, count: number) => {
    const ins = tel.prepare(`INSERT INTO feedback (received_at, t, build, source, category, text, contact, note, context, updated_at) VALUES (?1, 1, 'b', 'privacy', 'privacy', 'free ' || ?2, NULL, 'n', '{}', 1)`);
    tel.exec('BEGIN');
    for (let i = 0; i < count; i++) ins.run(OLD, i);
    tel.exec('COMMIT');
  };
  const reset = (w: Awaited<ReturnType<typeof world>>, spent = 0) => {
    w.meter.n = spent;
    w.meter.calls = 0;
    w.meter.over = 0;
    w.meter.log = [];
  };
  /** What a pass costs against this world's backlogs, measured once on a throwaway copy (the seeds are the worst each pass can face). */
  const costOf = async (pass: 'main' | 'retention', seeds: Seeds, privacy = 0): Promise<number> => {
    const w = await world(seeds);
    seedPrivacy(w.tel, privacy);
    reset(w);
    await runCronPass(w.env, NOW, pass);
    expect(w.meter.over, w.meter.log.join('\n')).toBe(0);
    return w.meter.n;
  };

  it('the static worst case of each pass: the main pass is the old 49; the retention pass is the daily set, the trim and the report delete; both strictly under the limit', () => {
    // The daily set (run on both passes): feedback purge 6, events 4, players 7, rate_day 1, the accounts expiry batch 5, admin views 1.
    const daily = PURGE_EXPIRED_BATCHES * PURGE_EXPIRED_STATEMENTS + (PURGE_BATCH_SLICES + 1) + (2 + 2 * PURGE_PLAYER_SLICES + 1) + 1 + 5 + 1;
    const trim = PURGE_PRIVACY_BATCHES * PURGE_PRIVACY_STATEMENTS;
    const main = PURGE_EXPIRED_BATCHES * PURGE_EXPIRED_STATEMENTS + (PURGE_BATCH_SLICES + 1) + (2 + 2 * PURGE_PLAYER_SLICES + 1) + 3 + 1 + ACCOUNT_CRON_STATEMENTS;
    expect(daily).toBe(24);
    expect(trim).toBe(2);
    expect(main).toBe(49);
    // GH-2249: the report delete (`purgeReports`, GH-1417 S3) is the retention pass's alone, one statement a run: 26 + 1.
    expect(PURGE_REPORT_STATEMENTS).toBe(1);
    expect(daily + trim + PURGE_REPORT_STATEMENTS).toBe(27);
    expect(daily + trim + PURGE_REPORT_STATEMENTS).toBeLessThan(LIMIT);
    expect(main).toBeLessThan(LIMIT);
  });

  it('which pass a day runs: odd UTC days the retention pass, even days the main pass, the whole day long', () => {
    expect(passOf(ODD)).toBe('retention');
    expect(passOf(EVEN)).toBe('main');
    expect(passOf(ODD - 3_600_000)).toBe('retention'); // 00:00 UTC of the odd day
    expect(passOf(ODD + 20 * 3_600_000)).toBe('retention'); // 23:00 UTC of the same day
    expect(passOf(20_002 * DAY - 1)).toBe('retention'); // the last millisecond of the odd day 20001
    expect(passOf(20_002 * DAY)).toBe('main'); // the first of the even day 20002
    expect(passOf(EVEN)).toBe('main');
    expect(passOf(0)).toBe('main'); // day 0
  });

  it('a pass at 50 is allowed and a pass at 51 fails, for each pass: its own measured cost lands exactly on the limit, one more throws', async () => {
    for (const [pass, seeds, privacy] of [['main', WORST, 0], ['retention', NONE, 1200]] as const) {
      const cost = await costOf(pass, seeds, privacy);
      expect(cost, pass).toBeLessThan(LIMIT);
      const exact = await world(seeds);
      seedPrivacy(exact.tel, privacy);
      reset(exact, LIMIT - cost); // the pass's last statement is the 50th: allowed
      await runCronPass(exact.env, NOW, pass);
      expect(exact.meter.n, `${pass} at 50`).toBe(LIMIT);
      expect(exact.meter.over, `${pass} at 50`).toBe(0);
      const over = await world(seeds);
      seedPrivacy(over.tel, privacy);
      reset(over, LIMIT - cost + 1); // one statement more: the 51st throws
      await expect(runCronPass(over.env, NOW, pass), `${pass} at 51`).rejects.toThrow(/past the 50 allowed/);
      expect(over.meter.over, `${pass} at 51`).toBeGreaterThan(0);
    }
  });

  it('the retention pass against a backlog of 1,200 privacy requests: the trim is two statements, then one, and the backlog drains; the pass stays under 50', async () => {
    const w = await world(NONE);
    seedPrivacy(w.tel, 1200);
    const trims = () => w.meter.log.filter((l) => /UPDATE feedback SET contact = NULL, player = NULL/.test(l)).length;
    reset(w);
    await runCronPass(w.env, NOW, 'retention');
    expect(w.meter.over, w.meter.log.join('\n')).toBe(0);
    expect(trims(), w.meter.log.join('\n')).toBe(PURGE_PRIVACY_BATCHES); // 1,200 > 2 x 500: both batches run
    expect(w.meter.n).toBeLessThan(LIMIT);
    const left = () => (w.tel.prepare("SELECT COUNT(*) AS n FROM feedback WHERE text <> 'Request'").get() as { n: number }).n;
    expect(left()).toBe(200);
    reset(w);
    await runCronPass(w.env, NOW, 'retention');
    expect(left()).toBe(0);
    expect(trims()).toBe(1); // the 200 left: one statement, under a full slice, so the loop stops
    reset(w);
    await runCronPass(w.env, NOW, 'retention');
    expect(trims()).toBe(1); // a clean table: one statement that selects nothing
  });

  it('scheduled() runs the pass the clock picks: the trim only on an odd day, the desync and snapshot sweeps only on an even day', async () => {
    for (const day of [ODD, EVEN]) {
      const w = await world({ ...NONE, feedback: 3 });
      w.tel.prepare(`INSERT INTO feedback (received_at, t, build, source, category, text, contact, note, context, updated_at) VALUES (?1, 1, 'b', 'privacy', 'privacy', 'Request: deletion' || char(10) || 'name', 'c', 'n', '{}', 1)`).run(OLD);
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(day);
        reset(w);
        await worker.scheduled(undefined, w.env);
      } finally {
        vi.useRealTimers();
      }
      const privacy = w.tel.prepare("SELECT text, contact, note FROM feedback WHERE category = 'privacy'").get() as { text: string; contact: string | null; note: string | null };
      const count = (table: string) => (w.tel.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
      expect(count('feedback_picture'), `${day === ODD ? 'odd' : 'even'} day: the feedback purge is in the daily set`).toBe(0);
      if (day === ODD) {
        expect(privacy, 'odd day').toEqual({ text: 'Request: deletion', contact: null, note: null });
        expect(count('match_desync'), 'odd day: the desync sweep did not run').toBe(1);
        expect(count('match_snap_mismatch'), 'odd day: the snapshot sweep did not run').toBe(1);
      } else {
        expect(privacy.text, 'even day: the trim did not run').toBe('Request: deletion\nname');
        expect(count('match_desync'), 'even day: the desync sweep ran').toBe(0);
        expect(count('match_snap_mismatch'), 'even day: the snapshot sweep ran').toBe(0);
      }
      expect(w.meter.n).toBeLessThan(LIMIT);
    }
  });

  // GH-2249: a chat report is deleted WHOLE at 180 days by ONE statement on the retention pass, and never by the main pass, whose worst
  // case is already 49. The meter logs a statement's first 60 characters: the report delete reads as this.
  const REPORT_DELETE = /DELETE FROM feedback WHERE id IN \(SELECT id FROM feedback/;
  /** `count` expired chat reports, each with its session (the main pass's slice would strip it if it ever selected a report). */
  const seedReports = (tel: DatabaseSync, count: number) => {
    const ins = tel.prepare(`INSERT INTO feedback (received_at, t, build, source, category, text, session, context, updated_at) VALUES (?1, 1, 'b', 'match', 'report', '', 's' || ?2, '{"lines":["1: x"],"seat":0,"reported_seat":1,"reason":"abuse"}', 1)`);
    tel.exec('BEGIN');
    for (let i = 0; i < count; i++) ins.run(OLD, i);
    tel.exec('COMMIT');
  };
  const reportsLeft = (tel: DatabaseSync) => (tel.prepare("SELECT COUNT(*) AS n FROM feedback WHERE category = 'report'").get() as { n: number }).n;

  it('the report delete is the retention pass\'s ONE extra statement, whatever the backlog, and it drains a backlog past its limit on the next run', async () => {
    const backlog = PURGE_REPORT_LIMIT + 500;
    const w = await world(NONE);
    seedPrivacy(w.tel, 1200);
    seedReports(w.tel, backlog);
    reset(w);
    await runCronPass(w.env, NOW, 'retention');
    expect(w.meter.over, w.meter.log.join('\n')).toBe(0);
    expect(w.meter.log.filter((l) => REPORT_DELETE.test(l)), w.meter.log.join('\n')).toHaveLength(PURGE_REPORT_STATEMENTS);
    expect(w.meter.n).toBeLessThan(LIMIT);
    expect(reportsLeft(w.tel)).toBe(500);
    // The delete runs whether or not anything is due (one bounded DELETE that may select nothing), so the pass costs the same with no
    // report at all: the backlog never adds a statement. The next run drains the rest.
    const bare = await world(NONE);
    seedPrivacy(bare.tel, 1200);
    reset(bare);
    await runCronPass(bare.env, NOW, 'retention');
    expect(bare.meter.n).toBe(w.meter.n);
    reset(w);
    await runCronPass(w.env, NOW, 'retention');
    expect(reportsLeft(w.tel)).toBe(0);
  });

  // GH-2249 (review S2): the retention pass METERED at its worst, not only summed from constants. Every telemetry and account backlog
  // at its worst (WORST), 1,200 privacy requests (both trim batches) and a report backlog past one run's limit, all at once.
  it('the retention pass against every worst backlog at once costs exactly 27 statements, measured, and stays under 50', async () => {
    const w = await world(WORST);
    seedPrivacy(w.tel, 1200);
    seedReports(w.tel, PURGE_REPORT_LIMIT + 500);
    reset(w);
    await runCronPass(w.env, NOW, 'retention');
    expect(w.meter.over, w.meter.log.join('\n')).toBe(0);
    expect(w.meter.n, w.meter.log.join('\n')).toBe(MEASURED_RETENTION_WORST);
    expect(w.meter.n).toBeLessThan(LIMIT);
    // Each backlog was really there and really worked on: the trim ran both batches, and the report delete took a full limit.
    expect(w.meter.log.filter((l) => /UPDATE feedback SET contact = NULL, player = NULL/.test(l))).toHaveLength(PURGE_PRIVACY_BATCHES);
    expect(reportsLeft(w.tel)).toBe(500);
  });

  it('the main pass never selects a report: against the worst backlogs plus expired reports it costs exactly what it does without them, and every report stays whole', async () => {
    const plain = await costOf('main', WORST);
    const w = await world(WORST);
    seedReports(w.tel, 300);
    reset(w);
    await runCronPass(w.env, NOW, 'main');
    expect(w.meter.over, w.meter.log.join('\n')).toBe(0);
    expect(w.meter.n).toBe(plain);
    expect(w.meter.n).toBeLessThan(LIMIT);
    expect(w.meter.log.filter((l) => REPORT_DELETE.test(l))).toHaveLength(0);
    expect(reportsLeft(w.tel)).toBe(300);
    // ...and its slices did not spend themselves on them: no report lost its session.
    expect((w.tel.prepare("SELECT COUNT(*) AS n FROM feedback WHERE category = 'report' AND session IS NULL").get() as { n: number }).n).toBe(0);
  });

  it('scheduled() deletes an expired report on an odd day and keeps it on an even day', async () => {
    for (const day of [ODD, EVEN]) {
      const w = await world(NONE);
      seedReports(w.tel, 2);
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(day);
        reset(w);
        await worker.scheduled(undefined, w.env);
      } finally {
        vi.useRealTimers();
      }
      expect(reportsLeft(w.tel), day === ODD ? 'odd day: the retention pass deleted them' : 'even day: the main pass kept them').toBe(day === ODD ? 0 : 2);
      expect(w.meter.n).toBeLessThan(LIMIT);
    }
  });

  it('one run\'s report limit covers the two days between retention passes at the ingest ceiling, twice over, so a missed run is caught up', () => {
    // Reports ride the global feedback bucket (every category but `privacy`), so at most `global.max` arrive a day; the pass runs every
    // other day. Two days of the ceiling is the floor; the limit is twice that, so one missed or failed run drains on the next.
    expect(FEEDBACK_LIMITS.global.windowMs).toBe(DAY);
    expect(PURGE_REPORT_LIMIT).toBeGreaterThanOrEqual(2 * 2 * FEEDBACK_LIMITS.global.max);
  });

  // The public /privacy page (`privacy-page.ts`) promises these on a daily schedule. A pass that skipped one would let a row outlive its
  // promise by a day (a day counter or the daily IP hash, "deleted after two days", would live about three), so each runs on BOTH day kinds.
  // The meter logs a statement's first 60 characters, and a batch by its first statement only, so each pattern names what the log shows.
  const PROMISED: { promise: string; sql: RegExp; min: number }[] = [
    { promise: 'the daily IP hash: deleted after two days (rate_day, telemetry side)', sql: /DELETE FROM rate_day WHERE day < \? RETURNING scope/, min: 1 },
    { promise: 'sessions end 30 days after last use, 180 days at most, the 30-day request log, and "credits earned today": the accounts expiry batch', sql: /batch\(5\) DELETE FROM session WHERE expires_at/, min: 1 },
    { promise: 'the ID clean-up, daily: its raw events', sql: /DELETE FROM event_batch WHERE id IN/, min: 1 },
    { promise: 'the ID clean-up, daily: the summary kept for an ID, and its account', sql: /batch\(2\) DELETE FROM accounts WHERE player IN/, min: 1 },
    { promise: 'the ID clean-up, daily: an orphaned account summary', sql: /DELETE FROM accounts WHERE t < \?1 AND player NOT IN/, min: 1 },
    { promise: 'the log of views, 180 days', sql: /DELETE FROM admin_action WHERE action = 'view'/, min: 1 },
    { promise: 'feedback pictures, replays and contacts, 180 days', sql: /batch\(3\) DELETE FROM feedback_picture/, min: 1 },
  ];
  for (const { promise, sql, min } of PROMISED) {
    it(`runs on BOTH day kinds, red if either skips it: ${promise}`, async () => {
      for (const pass of ['main', 'retention'] as const) {
        const w = await world(NONE);
        reset(w);
        await runCronPass(w.env, NOW, pass);
        const hits = w.meter.log.filter((l) => sql.test(l)).length;
        expect(hits, `${pass} pass: ${w.meter.log.join('\n')}`).toBeGreaterThanOrEqual(min);
      }
    });
  }

  it('a day counter is gone the day after it is two days old, on BOTH day kinds, in BOTH databases (the IP hash and "credits earned today")', async () => {
    for (const pass of ['main', 'retention'] as const) {
      const w = await world(NONE);
      const today = dayOf(NOW);
      for (const db of [w.tel, w.acc]) {
        db.prepare("INSERT INTO rate_day VALUES ('s', 'young', ?1, 1)").run(today - 1);
        db.prepare("INSERT INTO rate_day VALUES ('s', 'old', ?1, 1)").run(today - 2);
      }
      reset(w);
      await runCronPass(w.env, NOW, pass);
      for (const [name, db] of [['telemetry', w.tel], ['accounts', w.acc]] as const) {
        const keys = (db.prepare('SELECT key FROM rate_day ORDER BY key').all() as { key: string }[]).map((r) => r.key);
        expect(keys, `${pass} pass, ${name}: the two-day-old counter goes, yesterday's stays`).toEqual(['young']);
      }
    }
  });
});
