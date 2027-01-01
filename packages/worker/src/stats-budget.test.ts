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
  // GH-3004: reach, summary, missions, loadouts and health each read the stored daily totals in one more.
  'GET reach': ONE(200, 2, 2),
  'GET summary': ONE(200, 3, 3),
  'GET per-day': ONE(200, 1, 1),
  'GET funnel': ONE(200, 2, 2),
  'GET missions': ONE(200, 3, 3),
  'GET testers': ONE(200, 2, 2),
  'GET accounts': ONE(200, 1, 1),
  'GET loadouts': ONE(200, 2, 2),
  'GET health': ONE(200, 5, 5),
  'GET crashes': ONE(200, 3, 3), // the two reads, and where the newest reports end
  'GET timeline': ONE(200, 1, 1),
  'GET online': ONE(200, 3, 3), // the match records, their count when none is in the range (as here), then the desyncs
  'POST members/blank': ONE(200, 1, 1),
  'POST bots/blank': ONE(404, 1, 1), // the same one UPDATE ... RETURNING whether or not a seat matches
  'GET feedback': ONE(200, 5, 5),
  'GET feedback/count': ONE(200, 1, 1),
  'GET feedback/switch': ONE(200, 1, 1),
  'POST feedback/switch': ONE(200, 2, 2),
  // GH-2718: the chat switch, feedback's twin: one read, and a write then a read.
  'GET feedback/chat': ONE(200, 1, 1),
  'POST feedback/chat': ONE(200, 2, 2),
  'GET feedback/:id': ONE(200, 4, 4),
  'POST feedback/:id': ONE(200, 2, 2),
  'POST feedback/:id delete': ONE(200, 2, 4),
  'GET feedback/:id/shot': ONE(200, 1, 1),
  'GET feedback/:id/replay': ONE(200, 1, 1),
  'GET members/whoami': ONE(200, 6, 7), // GH-2877: +1, the casual flag
  'GET members/find': ONE(200, 3, 3),
  'GET members/:id': ONE(200, 14, 15), // GH-2877: +1, the last lock's journal row
  'GET members/:id/journal': ONE(200, 7, 8),
  'POST members/switch': ONE(200, 4, 6),
  'POST members/:id/lock': ONE(200, 8, 11), // GH-2877: gate reads, the member and identity reads, one batch (3 statements for two identities)
  'POST members/:id/tester': ONE(200, 7, 9), // GH-2892: gate reads (session, admin, flags.admin, the day count), the member and tester read, one batch of 2
  'POST members/casual': ONE(200, 6, 8), // GH-2877: the gate, then the flag and the journal row in one batch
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
    expect(acc).toHaveLength(501); // the page's 500, and the one that says there are more
    const find = JSON.parse((await full.run(ADMIN_ROWS.find((r) => r.key === 'GET members/find') as StatsRow, 0)).body) as { members: unknown[] };
    expect(find.members).toHaveLength(20);
  }, 30_000);

  it('the meter is not blind: the costliest route past the limit is caught', async () => {
    const row = ADMIN_ROWS.find((r) => r.key === 'POST members/:id/credits') as StatsRow;
    const r = await (await fresh(TRIP)).run(row, CAS_TRIES, LIMIT - 5);
    expect(r.over).toBeGreaterThan(0);
  });
});

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
type Method = (typeof METHODS)[number];
/** Every method reaches the one pin (a handler that does not look at the method). */
const ANY = (pin: string): Partial<Record<Method, string>> => Object.fromEntries(METHODS.map((m) => [m, pin]));
/** POST to its own pin, every other method to the GET one (a handler that reads unless it is posted to). */
const POSTS = (get: string, post: string): Partial<Record<Method, string>> => ({ ...ANY(get), POST: post });

/**
 * What every method on every path the dispatchers name reaches, as a pin, literal (PR 2290 review). A method a path does not list must
 * answer 404 or 405 at no D1 cost. Driven, not read: each method is sent to the real dispatcher, so a new method on an existing path
 * goes red as surely as a new path does.
 */
const ROUTE_TABLE: Record<string, Partial<Record<Method, string>>> = {
  ...Object.fromEntries(['reach', 'summary', 'per-day', 'funnel', 'missions', 'testers', 'timeline', 'accounts', 'loadouts', 'health', 'crashes', 'online'].map((p) => [p, ANY(`GET ${p}`)])), // the dashboard's switch ignores the method
  'members/blank': { POST: 'POST members/blank' },
  'bots/blank': { POST: 'POST bots/blank' },
  members: {},
  feedback: { GET: 'GET feedback' },
  'feedback/': { GET: 'GET feedback' },
  'feedback/count': ANY('GET feedback/count'),
  'feedback/switch': POSTS('GET feedback/switch', 'POST feedback/switch'),
  'feedback/chat': POSTS('GET feedback/chat', 'POST feedback/chat'),
  'feedback/:id': POSTS('GET feedback/:id', 'POST feedback/:id'),
  'feedback/:id/shot': ANY('GET feedback/:id/shot'),
  'feedback/:id/replay': ANY('GET feedback/:id/replay'),
  'members/whoami': { GET: 'GET members/whoami' },
  'members/find': { GET: 'GET members/find' },
  'members/:id': { GET: 'GET members/:id' },
  'members/:id/journal': { GET: 'GET members/:id/journal' },
  'members/switch': { POST: 'POST members/switch' },
  'members/:id/coins': { POST: 'POST members/:id/coins' },
  'members/:id/credits': { POST: 'POST members/:id/credits' },
  'members/:id/lock': { POST: 'POST members/:id/lock' },
  'members/:id/tester': { POST: 'POST members/:id/tester' },
  'members/casual': { POST: 'POST members/casual' },
};

/**
 * The path templates the three dispatchers name, read from their source in every form: any '/stats/api/...' literal in `handleStats`
 * (a `case`, an `===`, a `startsWith`), any literal `rest` is compared with or tested against in the feedback and admin dispatchers,
 * and the alternatives of their path regexes.
 */
function namedPaths(): string[] {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const body = (src: string, fn: string): string => {
    const at = src.indexOf(`export async function ${fn}(`);
    if (at < 0) throw new Error(`no ${fn}`);
    const end = src.indexOf('\n}\n', at);
    return src.slice(at, end);
  };
  const out = new Set<string>();
  const stats = body(read('./stats.ts'), 'handleStats');
  for (const m of stats.matchAll(/'\/stats\/api\/([^']*)'/g)) out.add((m[1] as string).replace(/\/$/, ''));
  out.delete(''); // the `isApi` prefix itself
  const fb = body(read('./feedback-triage.ts'), 'handleFeedbackApi');
  for (const m of fb.matchAll(/rest(?: === |\.startsWith\()'([^']*)'/g)) out.add(`feedback${m[1] as string}`);
  for (const m of fb.matchAll(/\/\^\\\/\(\\d\{1,9\}\)\(([^)]*)\)\?\$\//g)) {
    out.add('feedback/:id');
    for (const w of (m[1] as string).split('|')) out.add(`feedback/:id/${w.replace(/^\\\//, '')}`);
  }
  const admin = body(read('./admin/api.ts'), 'handleAdminApi');
  for (const m of admin.matchAll(/rest(?: === |\.startsWith\()'([^']*)'/g)) out.add(`members/${m[1] as string}`);
  for (const m of admin.matchAll(/\/\^\(\[\^\/\]\+\)\(([^)]*)\)\?\$\//g)) {
    out.add('members/:id');
    for (const w of (m[1] as string).split('|')) out.add(`members/:id/${w.replace(/^\\\//, '')}`);
  }
  return [...out].sort();
}

describe('every /stats/api route has a pin, for every method (GH-2273, PR 2290 review)', () => {
  it('the paths the dispatchers name are exactly the route table\'s, and every pin is in it', () => {
    const named = namedPaths();
    expect(named.length).toBeGreaterThan(20); // the parse found the dispatchers
    expect(named).toEqual(Object.keys(ROUTE_TABLE).sort());
    const reached = new Set(Object.values(ROUTE_TABLE).flatMap((t) => Object.values(t)));
    expect([...reached].sort()).toEqual(Object.keys(PINS).filter((k) => !k.endsWith(' delete')).sort()); // the delete is POST feedback/:id with another body
  });

  it('every method on every path is driven: what it reaches costs its pin, and what the table does not list is refused at no cost', async () => {
    const full = await statsWorld({ race: [], full: true });
    const rowsOf = (tpl: string) => ROWS.filter((r) => r.key.split(' ')[1] === tpl && !r.key.endsWith(' delete'));
    const got: string[] = [];
    const want: string[] = [];
    for (const [tpl, table] of Object.entries(ROUTE_TABLE)) {
      const rows = rowsOf(tpl);
      const path = rows[0]?.path ?? tpl; // a template no pin names (`members`, `feedback/`) is sent as written
      if (path.includes(':')) throw new Error(`no concrete path for ${tpl}`);
      for (const method of METHODS) {
        const own = rows.find((r) => r.method === method) ?? rows.find((r) => r.body !== undefined) ?? rows[0];
        const probe: StatsRow = { key: `${method} ${tpl}`, method, path, ...(method === 'GET' || own?.body === undefined ? {} : { body: own.body }), ...(own?.admin === true ? { admin: true } : {}) };
        const r = await (method === 'GET' ? full : await fresh()).run(probe, 0);
        const refused = (r.status === 404 || r.status === 405) && r.calls === 0;
        got.push(`${method} ${tpl} -> ${refused ? 'refused' : `${r.status} in ${r.calls}`}`);
        const pin = table[method];
        const p = pin === undefined ? undefined : PINS[pin];
        want.push(`${method} ${tpl} -> ${p === undefined ? 'refused' : `${p.status[0]} in ${p.calls[0]}`}`);
      }
    }
    expect(got).toEqual(want);
  }, 120_000);
});
