/**
 * GH-2273 (part of GH-559): every /stats/api route, the feedback API and the members admin API, pinned to an exact count of
 * D1 calls in its worst case, against the platform's 50 queries an invocation (a batch is one). Both databases are metered
 * on one meter (`stats-budget.test-helper.ts`). A table test fails when a route in the dispatchers has no pin.
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { CAS_TRIES } from './account/config';
import { ADMIN_ROWS, DASHBOARD_ROWS, FEEDBACK_ROWS, LIMIT, statsWorld, type Run, type StatsRow, type StatsWorld } from './stats-budget.test-helper';

/**
 * The admin writes' two races, literals here (the single-writer guards scan helpers). MOVED is a real concurrent write: it
 * moves the revision the admin sent, so one loss answers 409 `moved`. TRIP is a lost batch whose re-read still sees the
 * admin's revision (any CHECK failure is a CAS failure to the loop), so the route retries to its bound and answers
 * 409 `busy`: the loop's worst case, which no revision race can reach.
 */
const MOVED = [
  "UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'",
  "UPDATE brigade_state SET revision = revision + 1 WHERE member_id = 'm1'",
];
const TRIP_SETUP = [
  'CREATE TABLE race_arm (x INTEGER)',
  "CREATE TRIGGER race_trip BEFORE INSERT ON admin_action WHEN EXISTS (SELECT 1 FROM race_arm) BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: race'); END",
];
const TRIP = { race: ['INSERT INTO race_arm VALUES (1)'], calm: ['DELETE FROM race_arm'] };

/** status and calls with 0, 1, 2, 3 batches lost; `st` the per-statement count of the worst. */
interface Pin {
  status: readonly number[];
  calls: readonly number[];
  st: number;
}
const ONE = (status: number, calls: number, st: number): Pin => ({ status: [status], calls: [calls], st });

/** Each read is run once on the world at its read caps; each write on a fresh world. */
const PINS: Record<string, Pin> = {
  'GET summary': ONE(200, 2, 2),
  'GET per-day': ONE(200, 1, 1),
  'GET funnel': ONE(200, 2, 2),
  'GET missions': ONE(200, 3, 3),
  'GET testers': ONE(200, 2, 2),
  'GET accounts': ONE(200, 1, 1),
  'GET loadouts': ONE(200, 1, 1),
  'GET health': ONE(200, 4, 4),
  'GET crashes': ONE(200, 2, 2),
  'GET timeline': ONE(200, 1, 1),
  'POST members/blank': ONE(200, 1, 1),
  'POST bots/blank': ONE(404, 1, 1), // the same one UPDATE ... RETURNING whether or not a seat matches
  'GET feedback': ONE(200, 5, 5),
  'GET feedback/count': ONE(200, 1, 1),
  'GET feedback/switch': ONE(200, 1, 1),
  'POST feedback/switch': ONE(200, 2, 2),
  'GET feedback/:id': ONE(200, 4, 4),
  'POST feedback/:id': ONE(200, 2, 2),
  'POST feedback/:id delete': ONE(200, 2, 4),
  'GET feedback/:id/shot': ONE(200, 1, 1),
  'GET feedback/:id/replay': ONE(200, 1, 1),
  'GET members/whoami': ONE(200, 5, 6),
  'GET members/find': ONE(200, 3, 3),
  'GET members/:id': ONE(200, 13, 14),
  'GET members/:id/journal': ONE(200, 7, 8),
  'POST members/switch': ONE(200, 4, 6),
  'POST members/:id/coins': { status: [200, 200, 200, 409], calls: [10, 16, 22, 23], st: 42 },
  'POST members/:id/credits': { status: [200, 200, 200, 409], calls: [11, 17, 23, 24], st: 43 },
};
/** A real revision race on the two admin writes: one loss answers `moved`. */
const MOVED_PINS: Record<string, Pin> = {
  'POST members/:id/coins': { status: [200, 409], calls: [10, 13], st: 20 },
  'POST members/:id/credits': { status: [200, 409], calls: [11, 15], st: 22 },
};
const WORST = Math.max(...Object.values(PINS).flatMap((p) => p.calls));

const ROWS: readonly StatsRow[] = [...DASHBOARD_ROWS, ...FEEDBACK_ROWS, ...ADMIN_ROWS];
const isWrite = (r: StatsRow) => r.method !== 'GET';
const fresh = (race: { race: readonly string[]; calm?: readonly string[] } = { race: [] }) =>
  statsWorld({ ...race, full: false, seed: ({ accounts }) => TRIP_SETUP.forEach((sql) => accounts.prepare(sql).run()) });

async function measure(row: StatsRow, race: { race: readonly string[]; calm?: readonly string[] }, losses: number, shared: StatsWorld | null): Promise<Run[]> {
  const out: Run[] = [];
  for (let f = 0; f <= losses; f++) out.push(await (shared ?? (await fresh(race))).run(row, f));
  return out;
}

function expectPin(row: StatsRow, runs: Run[], pin: Pin) {
  for (const r of runs) {
    expect(r.over, `${row.key}: over the limit\n${r.log.join('\n')}`).toBe(0);
    expect(r.calls, `${row.key}: past ${LIMIT}`).toBeLessThan(LIMIT);
  }
  expect({ status: runs.map((r) => r.status), calls: runs.map((r) => r.calls), st: Math.max(...runs.map((r) => r.statements)) }, `${row.key}\n${runs.at(-1)?.log.join('\n')}`).toEqual(pin);
}

describe('the /stats/api query budget (GH-2273)', () => {
  let full: StatsWorld;
  beforeAll(async () => {
    full = await statsWorld({ race: [], full: true });
  }, 60_000);

  it(`every route's worst case is pinned exactly, the worst ${WORST} of ${LIMIT}`, () => {
    expect(WORST).toBe(24);
    expect(Object.keys(PINS).sort()).toEqual(ROWS.map((r) => r.key).sort());
  });

  for (const row of ROWS) {
    it(row.key, async () => {
      const pin = PINS[row.key];
      if (pin === undefined) throw new Error(`no pin for ${row.key}`);
      const runs = isWrite(row) ? await measure(row, TRIP, row.cas === true ? CAS_TRIES : 0, null) : await measure(row, { race: [] }, 0, full);
      if (row.cas === true) expect(runs.map((r) => r.raced)).toEqual([0, 1, 2, 3]);
      expectPin(row, runs, pin);
    }, 30_000);
  }

  for (const [key, pin] of Object.entries(MOVED_PINS)) {
    it(`${key}: a revision race answers moved after one loss`, async () => {
      const row = ROWS.find((r) => r.key === key);
      if (row === undefined) throw new Error(key);
      const runs = await measure(row, { race: MOVED }, 1, null);
      expectPin(row, runs, pin);
      expect(runs[1]?.body).toContain('"moved"');
    });
  }

  it('the reads ran at their caps: full pages, and the timeline at its 300 events and 50 notes', async () => {
    const list = JSON.parse((await full.run(FEEDBACK_ROWS[0] as StatsRow, 0)).body) as { rows: unknown[] };
    expect(list.rows).toHaveLength(500);
    const detail = JSON.parse((await full.run(FEEDBACK_ROWS.find((r) => r.key === 'GET feedback/:id') as StatsRow, 0)).body) as { timeline: unknown[] };
    expect(detail.timeline).toHaveLength(350);
    const acc = JSON.parse((await full.run(DASHBOARD_ROWS.find((r) => r.key === 'GET accounts') as StatsRow, 0)).body) as unknown[];
    expect(acc).toHaveLength(500);
    const find = JSON.parse((await full.run(ADMIN_ROWS.find((r) => r.key === 'GET members/find') as StatsRow, 0)).body) as { members: unknown[] };
    expect(find.members).toHaveLength(20);
  }, 30_000);

  it('the meter is not blind: the costliest route past the limit is caught', async () => {
    const row = ADMIN_ROWS.find((r) => r.key === 'POST members/:id/credits') as StatsRow;
    const r = await (await fresh(TRIP)).run(row, CAS_TRIES, LIMIT - 5);
    expect(r.over).toBeGreaterThan(0);
  });
});

/** The route templates the three dispatchers serve, read from their source. */
function servedRoutes(): string[] {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const stats = read('./stats.ts');
  const out = new Set<string>(['feedback/:id', 'members/:id']);
  for (const m of stats.matchAll(/case '\/stats\/api\/([\w-]+)'/g)) out.add(m[1] as string);
  for (const m of stats.matchAll(/path === '\/stats\/api\/([\w-]+\/blank)'/g)) out.add(m[1] as string);
  if (stats.includes("path === '/stats/api/feedback'")) out.add('feedback');
  const fb = read('./feedback-triage.ts').split('export async function handleFeedbackApi')[1] ?? '';
  for (const m of fb.matchAll(/rest === '\/(\w+)'/g)) out.add(`feedback/${m[1]}`);
  for (const m of fb.matchAll(/\\\/(\w+)\|\\\/(\w+)\)\?\$/g)) for (const w of [m[1], m[2]]) out.add(`feedback/:id/${w}`);
  const admin = read('./admin/api.ts').split('export async function handleAdminApi')[1] ?? '';
  for (const m of admin.matchAll(/rest === '(\w+)'/g)) out.add(`members/${m[1]}`);
  for (const m of admin.matchAll(/\((\\\/\w+(?:\|\\\/\w+)*)\)\?\$/g)) for (const w of (m[1] as string).split('|')) out.add(`members/:id/${w.slice(2)}`);
  return [...out].sort();
}

describe('every /stats/api route has a pin (GH-2273)', () => {
  it('the routes the dispatchers serve are exactly the routes pinned', () => {
    const served = servedRoutes();
    expect(served.length).toBeGreaterThan(20); // the parse found the dispatchers
    const pinned = [...new Set(Object.keys(PINS).map((k) => k.split(' ')[1] as string))].sort();
    expect(pinned).toEqual(served);
  });
});
