/** GH-3004: the stored daily totals of /stats: what a slice stores, that nothing is counted twice or missed, and that every
 *  figure read through them is the figure the events themselves give. On node:sqlite, which counts no rows: the row ceilings are
 *  in `stats-bounded.test.ts` and `stat-cron.test.ts`, on Miniflare's D1. */
import { describe, expect, it } from 'vitest';
import { TELEMETRY_ORDER_VERBS } from '@lions/data/telemetry';
import { fieldHealth } from './field-health';
import { READ_MAX } from './recent-events';
import { RETENTION_MS } from './retention';
import { deleteTelemetryFor } from './account/delete';
import { CAMPAIGN_ORDER } from './campaign-order';
import { LIST_MAX } from './list-limits';
import { CRASHES_A_DAY, CRASHES_A_REQUEST, LEGACY_EACH, RUN_REQUESTS, RUN_SLICES, STAT_KEEP_MS, STAT_TOTALS_STATEMENTS, sweepStatDays, totalRun, totalSlice } from './stat-day';
import { funnel, loadouts, missions, perDay, reach, summary, testers, tutorialFunnel, type StatsFilter } from './stats';
import { openTestD1 } from './test-d1';
import { metered, newMeter } from './test-d1-meter';

const DAY = 86_400_000;
const D0 = Date.UTC(2026, 10, 1);
const DAY0 = D0 / DAY;
const B = 'beit_sahwan_breach';
const R = 'beit_sahwan_1_recon';
const all: StatsFilter = { since: 0, testersOnly: false, includeDev: false };
type Db = ReturnType<typeof openTestD1>;
type Ev = Record<string, unknown>;

const request = (db: Db, at: number, events: Ev[], player = 'p1') =>
  db.raw.prepare('INSERT INTO event_batch (received_at, player, events) VALUES (?, ?, ?)').run(at, player, JSON.stringify(events.map((e) => ({ v: 1, player, session: `s-${player}`, build: '1', t: at, ...e }))));
const legacy = (db: Db, at: number, { type, tester, mission, dev, ...payload }: Ev, player = 'p1') =>
  db.raw
    .prepare("INSERT INTO events (type, player, session, tester, build, mission, t, received_at, dev, payload) VALUES (?, ?, ?, ?, '1', ?, ?, ?, ?, ?)")
    .run(type as string, player, `s-${player}`, (tester as string | undefined) ?? null, (mission as string | undefined) ?? null, at, at, dev === true ? 1 : 0, JSON.stringify(payload));
const days = (db: Db) => (db.raw.prepare('SELECT kind, name, day, totals FROM stat_day ORDER BY day, kind, name').all() as { kind: string; name: string; day: number; totals: string }[]).map((r) => ({ ...r, day: r.day - DAY0, totals: JSON.parse(r.totals) as unknown }));
const kindOf = (db: Db, kind: string, name = '') => days(db).find((d) => d.kind === kind && d.name === name)?.totals as Record<string, never> | undefined;
const crash = (hash: string): Ev => ({ type: 'client_error', hash, name: 'E', message: 'm' });
const hex = (n: number): string => n.toString(16).padStart(8, '0');
const cursor = (db: Db) => ({ ...(db.raw.prepare('SELECT events_id, batch_id, through, rev FROM stat_cursor').get() as Record<string, number>) });
const drain = async (db: Db) => {
  let n = 0;
  while ((await totalSlice(db)).more) if (++n > 200) throw new Error('the totals never catch up');
};

describe('a slice', () => {
  it('adds up each receipt day, over everyone, and leaves dev traffic, forged missions and everything that names a sender out', async () => {
    const db = openTestD1();
    request(db, D0 + 5, [
      { type: 'heartbeat' },
      { type: 'heartbeat', tester: 'dani' },
      { type: 'heartbeat', dev: true },
      { type: 'boot', ttffMs: 900 },
      { type: 'mission_start', mission: B, deployed: { inf_squad: 3 }, fromRoster: { inf_squad: 1 } },
      ...['zz_forged', `${B}.at`, `${B}"`, '"', 'a b'].map((mission): Ev => ({ type: 'mission_start', mission })),
      { type: 'objective', mission: B, status: 'failed', objective: 'evac_settlements' },
      { type: 'objective', mission: B, status: 'done', objective: 'survive_relief' },
      { type: 'mission_end', mission: B, result: 'defeat', cause: 'force_destroyed', roe: 40, orders: { move: 7, forged: 9 }, bought: { inf_squad: 2 }, t: 77 },
      { type: 'client_error', hash: '0000000a', name: 'E', message: 'text' },
      { type: 'perf_sample', p50: 1, p95: 2, p99: 3 },
      ...['Apple M1|Apple M2', 'Qualcomm Adreno 999', 'Voodoo'].map((gpu): Ev => ({ type: 'perf_sample', p50: 1, p95: 2, p99: 3, gpu })),
    ]);
    expect((await missions(db, all)).map((m) => [m.mission, m.attempts])).toEqual([[B, 1]]); // the events alone, by the same rule
    request(db, D0 + DAY, [{ type: 'heartbeat', t: D0 }]); // sent on day 0, received on day 1
    request(db, D0 + DAY + 1, []);
    await drain(db);
    expect(days(db)).toEqual([
      { kind: 'crashes', name: '', day: 0, totals: { '0000000a': 1 } },
      { kind: 'ends', name: B, day: 0, totals: { endedRuns: 1, orders: { move: 7 }, bought: { inf_squad: 2 } } },
      { kind: 'health', name: '', day: 0, totals: { boots: 1, families: { 'Apple (other)': 1, 'Qualcomm Adreno (other)': 1, Unknown: 1, Other: 1 } } },
      { kind: 'missions', name: B, day: 0, totals: { starts: 1, ends: 1, roe: 40, causes: { force_destroyed: 1 }, failed: { 'objective:evac_settlements': 1 } } },
      { kind: 'play', name: '', day: 0, totals: { beats: 2 } },
      { kind: 'starts', name: B, day: 0, totals: { runs: 1, loadoutRuns: 1, deployed: { inf_squad: 3 }, fromRoster: { inf_squad: 1 } } },
      { kind: 'play', name: '', day: 1, totals: { beats: 1 } },
    ]);
    expect(cursor(db)).toEqual({ events_id: 0, batch_id: 3, through: D0 + DAY + 1, rev: 2 });
    const text = JSON.stringify(db.raw.prepare('SELECT * FROM stat_day').all());
    for (const word of ['p1', 's-p1', 'dani', 'tester', 'text']) expect(text).not.toContain(word);
  });

  it('a slice takes the requests it is given, of one receipt day, whatever their size, and the next goes on from there; a legacy row is a tenth of one', async () => {
    const beat = [{ type: 'heartbeat' }];
    const db = openTestD1();
    for (let i = 0; i < 3; i++) request(db, D0, i === 1 ? Array.from({ length: 50 }, () => ({ type: 'heartbeat', pad: 'x'.repeat(1_000) })) : beat);
    expect(await totalSlice(db, 2)).toEqual({ rows: 2, requests: 2, more: true });
    expect(await totalSlice(db, 2)).toEqual({ rows: 1, requests: 1, more: false });
    expect(kindOf(db, 'play')).toEqual({ beats: 52 });
    const spread = openTestD1();
    for (const d of [0, 0, 1, 0]) request(spread, D0 + d * DAY, beat); // ids in order, so day 0 comes twice
    expect([await totalSlice(spread), await totalSlice(spread), await totalSlice(spread)]).toMatchObject([{ rows: 2 }, { rows: 1 }, { rows: 1, more: false }]);
    expect(days(spread).map((d) => [d.day, d.totals])).toEqual([[0, { beats: 3 }], [1, { beats: 1 }]]);
    expect(LEGACY_EACH).toBe(10);
    const old = openTestD1();
    for (let i = 0; i < 21; i++) legacy(old, D0, { type: 'heartbeat' });
    expect([await totalSlice(old, 2), await totalSlice(old, 2)]).toEqual([{ rows: 20, requests: 2, more: true }, { rows: 1, requests: 1, more: false }]);
  });

  it('a name the game does not have is counted under one key a list: units by the different names a run holds, causes and objectives by the event', async () => {
    const db = openTestD1();
    request(db, D0, [
      { type: 'mission_start', mission: B, deployed: { inf_squad: 2, new_unit: 9, 'a:b': 1, militia_cell: 3 }, fromRoster: { new_unit: 9 } },
      { type: 'mission_start', mission: B, deployed: {} },
      { type: 'mission_end', mission: B, result: 'defeat', cause: 'objective:picture', orders: {}, bought: { x: 1, y: 1 } }, // another mission's
      { type: 'mission_end', mission: B, result: 'defeat', cause: 'withdrawn"' },
      { type: 'mission_end', mission: B, result: 'defeat', cause: '' }, // none
      { type: 'objective', mission: B, status: 'failed', objective: 'picture' },
      { type: 'objective', mission: B, status: 'failed', objective: 'survive_relief' },
    ]);
    const check = async () => {
      expect((await loadouts(db, all)).missions).toEqual([
        { mission: B, runs: 2, loadoutRuns: 2, endedRuns: 1, orders: {}, units: [{ unit: 'inf_squad', deployed: 1, fromRoster: 0, bought: 0 }, { unit: 'other', deployed: 2, fromRoster: 0.5, bought: 2 }] },
      ]);
      expect((await missions(db, all))[0]).toMatchObject({ topCause: null, otherCauses: 2, mostFailedObjective: 'survive_relief', otherObjectives: 1 });
    };
    await check();
    await totalSlice(db);
    expect(kindOf(db, 'starts', B)?.deployed).toEqual({ inf_squad: 2, '~other': 4 }); // `a:b` holds a colon more: no id the game sends does
    db.raw.exec("UPDATE stat_day SET totals = json_set(totals, '$.deployed.~other', 4)");
    await check();
  });

  it('a count is held to its ceiling an event, whatever the event claims', async () => {
    const db = openTestD1();
    const claim = 100_000;
    const units = { inf_squad: claim, mbt_lavi: 100 };
    request(db, D0, [
      { type: 'mission_start', mission: B, deployed: units, fromRoster: units },
      { type: 'mission_end', mission: B, result: 'defeat', roe: claim, orders: { move: claim }, bought: units },
      { type: 'mission_end', mission: B, result: 'defeat', roe: -5, orders: { move: -5 }, bought: { inf_squad: -5 } },
    ]);
    await totalSlice(db);
    expect(kindOf(db, 'starts', B)).toEqual({ runs: 1, loadoutRuns: 1, deployed: { inf_squad: 100, mbt_lavi: 100 }, fromRoster: { inf_squad: 100, mbt_lavi: 100 } });
    expect(kindOf(db, 'ends', B)).toEqual({ endedRuns: 2, orders: { move: 5_000 }, bought: { inf_squad: 100, mbt_lavi: 100 } });
    expect(kindOf(db, 'missions', B)).toMatchObject({ roe: 100 });
  });

  it('the names a run holds that the game does not have are held to the ceiling as well, and only an end is a win', async () => {
    const db = openTestD1();
    const many = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`n${i}`, 1]));
    request(db, D0, [{ type: 'mission_start', mission: B, result: 'victory', deployed: many, fromRoster: many }, { type: 'mission_end', mission: B, result: 'victory', orders: {}, bought: many }]);
    await totalSlice(db);
    expect(kindOf(db, 'starts', B)).toMatchObject({ deployed: { '~other': 100 }, fromRoster: { '~other': 100 } });
    expect(kindOf(db, 'ends', B)).toMatchObject({ bought: { '~other': 100 } });
    expect(kindOf(db, 'missions', B)).toMatchObject({ wins: 1 });
  });

  it('the most a run can add of one unit, in each of its three counts, is added up exactly', async () => {
    const db = openTestD1();
    const units = { inf_squad: 100_000, yahalom_squad: 100_000 };
    const half = (type: string): Ev[] => Array.from({ length: 50 }, () => (type === 'mission_start' ? { type, mission: B, deployed: units, fromRoster: units } : { type, mission: B, result: 'defeat', orders: {}, bought: units }));
    for (const type of ['mission_start', 'mission_end']) {
      for (let i = 0; i < 300; i++) request(db, D0, half(type));
      await totalRun(db);
    }
    const most = { inf_squad: 1_500_000, yahalom_squad: 1_500_000 };
    expect(kindOf(db, 'starts', B)).toEqual({ runs: 15_000, loadoutRuns: 15_000, deployed: most, fromRoster: most });
    expect(kindOf(db, 'ends', B)).toEqual({ endedRuns: 15_000, orders: {}, bought: most });
  }, 30_000);

  it("no name an event sends is stored: a player's id as every one of them is nowhere in the totals, and the sender's deletion leaves none", async () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const db = openTestD1();
    const units = { [id]: 1 };
    const events: Ev[] = [
      { type: 'mission_start', mission: B, deployed: units, fromRoster: units }, { type: 'mission_start', mission: id, deployed: units },
      { type: 'mission_end', mission: B, result: 'defeat', cause: `objective:${id}`, orders: units, bought: units }, { type: 'mission_end', mission: B, result: 'defeat', cause: id },
      { type: 'objective', mission: B, status: 'failed', objective: id }, { type: 'client_error', hash: id, name: id, message: id }, { type: 'client_error', hash: id.slice(0, 8), name: id, message: id },
      { type: 'perf_sample', p50: 1, p95: 1, p99: 1, gpu: id }, { type: 'perf_sample', p50: 1, p95: 1, p99: 1, gpu: `Apple ${id.slice(0, 30)}` }, { type: 'tutorial_step', id, step: 1, steps: 9 }, { type: id },
    ].map((e) => ({ ...e, player: id, session: id, tester: id, build: id }));
    for (const e of events) legacy(db, D0, e, id);
    request(db, D0, events, id);
    await drain(db);
    const text = JSON.stringify(db.raw.prepare('SELECT * FROM stat_day').all());
    expect(days(db).map((d) => d.kind)).toEqual(['crashes', 'ends', 'health', 'missions', 'starts']);
    // Eight hex digits are a crash's name, so the first eight of an id can stand as one: they name no one.
    expect(text.replaceAll(`"${id.slice(0, 8)}\\":`, '').replaceAll(id.slice(0, 8), '')).not.toMatch(/0f8fad5b|d9cb|469f|a165|70867728950e/);
    expect(text).not.toContain(id.slice(0, 9));
    await deleteTelemetryFor(db, id);
    expect(JSON.stringify(db.raw.prepare('SELECT * FROM stat_day').all())).toBe(text);
  });

  it('nothing stored tells tester traffic from the rest: its columns, its keys, and the same rows whoever sent the events', async () => {
    const [a, b] = [openTestD1(), openTestD1()];
    expect((a.raw.prepare("SELECT name FROM pragma_table_info('stat_day')").all() as { name: string }[]).map((c) => c.name)).toEqual(['kind', 'name', 'day', 'totals']);
    const events: Ev[] = [
      { type: 'heartbeat' }, { type: 'boot', ttffMs: 1 }, crash('0000000a'), { type: 'perf_sample', p50: 1, p95: 1, p99: 1, gpu: 'Apple M3' },
      { type: 'mission_start', mission: B, deployed: { inf_squad: 1 } }, { type: 'objective', mission: B, status: 'failed', objective: 'survive_relief' },
      { type: 'mission_end', mission: B, result: 'defeat', cause: 'withdrawn', roe: 5, orders: { move: 1 }, bought: { inf_squad: 1 } },
    ];
    for (const [db, label] of [[a, {}], [b, { tester: 'dani' }]] as const) {
      for (const e of events) legacy(db, D0, { ...e, ...label });
      request(db, D0, events.map((e) => ({ ...e, ...label })));
      await drain(db);
    }
    const rows = (db: Db) => db.raw.prepare('SELECT * FROM stat_day ORDER BY kind, name, day').all();
    expect(rows(b)).toEqual(rows(a));
    expect(rows(a)).toHaveLength(6);
    const keys = (x: unknown): string[] => (typeof x === 'object' && x !== null && !Array.isArray(x) ? Object.entries(x).flatMap(([k, v]) => [k, ...keys(v)]) : []);
    expect([...new Set(days(b).flatMap((d) => keys(d.totals)))].sort()).toEqual(
      ['0000000a', 'Apple M3', 'beats', 'boots', 'bought', 'causes', 'deployed', 'endedRuns', 'ends', 'failed', 'families', 'fromRoster', 'inf_squad', 'loadoutRuns', 'move', 'objective:survive_relief', 'orders', 'roe', 'runs', 'starts', 'withdrawn'].sort(),
    );
  });

  it('what the panels list of a store with little in it: the same from the events and from the totals', async () => {
    const db = openTestD1();
    request(db, D0, [
      { type: 'mission_end', mission: R, result: 'victory', roe: 5 }, // an old client's end alone: a run in neither count
      { type: 'mission_start', mission: B },
      { type: 'perf_sample', p95: 1, p99: 1 }, { type: 'perf_sample', p50: 1, p99: 1 }, { type: 'perf_sample', p50: 1, p95: 1 }, // no whole sample
      { type: 'boot' },
    ]);
    request(db, D0 + DAY, [{ type: 'heartbeat' }]);
    const check = async () => {
      expect((await loadouts(db, all)).missions).toEqual([
        { mission: B, runs: 1, loadoutRuns: 0, endedRuns: 0, units: [], orders: {} },
        { mission: R, runs: 0, loadoutRuns: 0, endedRuns: 0, units: [], orders: {} },
      ].sort((x, y) => CAMPAIGN_ORDER.indexOf(x.mission) - CAMPAIGN_ORDER.indexOf(y.mission)));
      expect((await missions(db, all)).map((m) => m.mission)).toEqual([B]); // a mission nobody started is not listed
      const h = await fieldHealth(db, all);
      expect([h.frames, h.boot]).toEqual([[], { n: 0, medianMs: null, p95Ms: null }]);
    };
    await check();
    await drain(db);
    await check();
    expect(days(db).map((d) => d.kind)).toEqual(['ends', 'missions', 'missions', 'starts', 'play']);
  });

  it('the panels of recent events alone: the days in order, and at most 100 tutorial steps, those of the most players', async () => {
    const db = openTestD1();
    for (const [d, p] of [[1, 'p1'], [0, 'p1'], [2, 'p2']] as const) {
      db.raw.prepare('INSERT OR IGNORE INTO players (player, first_seen, last_seen) VALUES (?, ?, ?)').run(p, D0, D0);
      request(db, D0 + d * DAY, [{ type: 'heartbeat' }], p);
    }
    expect((await perDay(db, all)).map((r) => r.day)).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);
    for (const p of ['a', 'b']) request(db, D0, [{ type: 'tutorial_step', step: 150, steps: 200, id: 'z' }], p);
    request(db, D0, Array.from({ length: 150 }, (_, i) => ({ type: 'tutorial_step', step: i, steps: 200, id: `s${i}` })));
    const { tutorial: steps, moreSteps } = await tutorialFunnel(db, all);
    expect([steps.length, moreSteps]).toEqual([100, true]);
    expect(steps.find((r) => r.id === 'z')?.players).toBe(2);
  });

  it('a count that is no count adds nothing, and a slice that holds one finishes', async () => {
    const db = openTestD1();
    db.raw.prepare("INSERT INTO event_batch (received_at, player, events) VALUES (?, 'p', ?)").run(D0, `[{"type":"mission_start","mission":"${B}","deployed":{"inf_squad":"x","at_team":null,"mbt_lavi":2,"breach_team":-1},"fromRoster":[1,2]},{"type":"mission_start","mission":"${B}","deployed":7},{"type":"mission_start","mission":""},{"type":"mission_start","mission":5},{"type":"mission_start"},{"mission":"${B}"},{"type":"mission_end","mission":"${B}","result":"defeat","roe":"x","orders":{"move":[1]}}]`);
    await totalSlice(db);
    expect(kindOf(db, 'starts', B)).toEqual({ runs: 2, loadoutRuns: 2, deployed: { mbt_lavi: 2 }, fromRoster: {} });
    expect(kindOf(db, 'missions', B)).toEqual({ starts: 2, ends: 1, causes: {}, failed: {} });
    expect((await loadouts(db, all)).missions).toHaveLength(1);
    db.raw.prepare("INSERT INTO event_batch (received_at, player, events) VALUES (?, 'p', ?)").run(D0, '[7,"x",null,{"type":"heartbeat"}]');
    await totalSlice(db);
    expect(kindOf(db, 'play')).toEqual({ beats: 1 });
  });

  it('a cause or an objective that no path can hold is another name: it counts under the shared key, the slice finishes and the panel answers', async () => {
    const db = openTestD1();
    const odd = ['objective:a\\', 'a"b', 'objective:a\\"', "a'b]$[", 'objective:a b', 'objective:é'];
    const events: Ev[] = [{ type: 'mission_start', mission: B }, ...odd.flatMap((cause): Ev[] => [
      { type: 'mission_end', mission: B, result: 'defeat', cause, tick: 1, roe: 1 },
      { type: 'objective', mission: B, objective: cause.replace('objective:', ''), status: 'failed' },
    ])];
    request(db, D0, events);
    for (const e of events) legacy(db, D0, e);
    const before = await missions(db, all);
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ mission: B, attempts: 2, topCause: null, otherCauses: 12, mostFailedObjective: null, otherObjectives: 12 });
    await drain(db);
    expect(cursor(db)).toMatchObject({ events_id: 13, batch_id: 1 });
    expect(kindOf(db, 'missions', B)).toEqual({ starts: 2, ends: 12, roe: 12, causes: { '~other': 12 }, failed: { '~other': 12 } });
    expect(await missions(db, all)).toEqual(before);
  });

  it('a NUL in a name ends no test of it early: such a cause is another name, such a mission counts nothing, such a hash is none, and the slice finishes', async () => {
    const db = openTestD1();
    const events: Ev[] = [
      { type: 'mission_start', mission: B },
      { type: 'mission_end', mission: B, result: 'defeat', cause: 'withdrawn\u0000x', tick: 1, roe: 1 },
      { type: 'objective', mission: B, objective: 'survive_relief\u0000x', status: 'failed' },
      { type: 'mission_start', mission: `${B}\u0000x`, deployed: { inf_squad: 1 } },
      { type: 'mission_end', mission: `${B}\u0000x`, result: 'victory', tick: 1, roe: 1 },
      { type: 'client_error', hash: 'deadbeef\u0000x', name: 'E', message: 'm' },
      { type: 'client_error', hash: 'deadbeef', name: 'E', message: 'm' },
    ];
    request(db, D0, events);
    for (const e of events) legacy(db, D0, e);
    const before = await missions(db, all);
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ mission: B, attempts: 2, wins: 0, topCause: null, otherCauses: 2, mostFailedObjective: null, otherObjectives: 2 });
    await drain(db);
    expect(cursor(db)).toMatchObject({ events_id: events.length, batch_id: 1 });
    expect(days(db).map((d) => [d.kind, d.name])).toEqual([['crashes', ''], ['ends', B], ['missions', B], ['starts', B]]);
    expect(kindOf(db, 'missions', B)).toEqual({ starts: 2, ends: 2, roe: 2, causes: { '~other': 2 }, failed: { '~other': 2 } });
    expect(kindOf(db, 'crashes')).toEqual({ deadbeef: 2 });
    expect(await missions(db, all)).toEqual(before);
  });

  it('nothing new: one statement, and nothing written; a request whose JSON does not parse is passed over, and of a legacy row its type counts, as in the panels', async () => {
    const db = openTestD1();
    db.raw.prepare("INSERT INTO event_batch (received_at, player, events) VALUES (?, 'p', 'not json')").run(D0);
    for (const type of ['mission_start', 'mission_end', 'boot']) db.raw.prepare("INSERT INTO events (type, player, session, build, mission, t, received_at, payload) VALUES (?, 'p', 's', '1', ?, 1, ?, 'not json')").run(type, B, D0);
    db.raw.prepare("INSERT INTO events (type, player, session, build, t, received_at, payload) VALUES ('client_error', 'p', 's', '1', 1, ?, 'not json')").run(D0);
    db.raw.prepare("INSERT INTO event_batch (received_at, player, events) VALUES (?, 'p', '[{\"hash\":')").run(D0);
    request(db, D0, [{ type: 'heartbeat' }]);
    await drain(db);
    const before = [days(db), cursor(db)];
    const meter = newMeter();
    expect(await totalSlice(metered(db, meter))).toEqual({ rows: 0, requests: 0, more: false });
    expect(meter.n).toBe(1);
    expect([days(db), cursor(db)]).toEqual(before);
    expect(days(db).map((d) => d.totals)).toEqual([{ starts: 1, ends: 1, causes: {}, failed: {} }, { beats: 1 }, { runs: 1, deployed: {}, fromRoster: {} }].flatMap((t, i) => (i === 0 ? [{ orders: {}, bought: {} }, t] : [t])));
  });

  it('five statements at most, in three calls', async () => {
    const db = openTestD1();
    for (let i = 0; i < 8; i++) request(db, D0 + i * DAY, [{ type: 'heartbeat' }]);
    const slice = newMeter();
    await totalSlice(metered(db, slice));
    expect([slice.n, slice.calls]).toEqual([5, 3]);
    expect(slice.log.join('\n')).toMatch(/batch\(3\)/);
  });
});

describe('the statements D1 takes', () => {
  it('at most 32 arguments a function, 100 kB a statement: node:sqlite holds neither, and Miniflare not the first', async () => {
    const sent: string[] = [];
    const db = openTestD1();
    const heard = { ...db, prepare: (sql: string) => (sent.push(sql), db.prepare(sql)) };
    request(db, D0, [{ type: 'heartbeat' }]);
    await totalRun(heard);
    for (const panel of [summary, missions, loadouts, fieldHealth, reach]) await panel(heard, all);
    expect(sent.length).toBeGreaterThan(10);
    let longest = 0;
    for (const sql of sent) {
      expect(sql.length).toBeLessThan(100_000);
      // The arguments of each call (a name right before its bracket), by the commas at its own depth, strings left out.
      const open: { call: boolean; args: number }[] = [];
      let most = 0;
      const bare = sql.replace(/'[^']*'/g, '0');
      for (let i = 0; i < bare.length; i++) {
        if (bare[i] === '(') open.push({ call: /\w/.test(bare[i - 1] ?? ''), args: 1 });
        else if (bare[i] === ',' && open.length > 0) open[open.length - 1].args++;
        else if (bare[i] === ')') {
          const done = open.pop();
          if (done?.call === true) most = Math.max(most, done.args);
        }
      }
      expect(most, sql.slice(0, 80)).toBeLessThanOrEqual(32);
      longest = Math.max(longest, most);
    }
    expect(longest).toBe(30); // the calls were seen
  });
});

describe('nothing is counted twice', () => {
  const seeded = () => {
    const db = openTestD1();
    for (let i = 0; i < 5; i++) request(db, D0 + i, [{ type: 'heartbeat' }, crash('0000000f')]);
    return db;
  };

  it('two runs that overlap: one of them writes', async () => {
    const db = seeded();
    await Promise.all([totalSlice(db), totalSlice(db)]);
    expect(days(db).map((d) => d.totals)).toEqual([{ '0000000f': 5 }, { beats: 5 }]);
    expect(cursor(db)).toMatchObject({ batch_id: 5, rev: 1 });
  });

  it('a run held up while others move on writes nothing over them', async () => {
    const db = seeded();
    const beat = () => request(db, D0 + 9, [{ type: 'heartbeat' }]);
    const slow = {
      ...db,
      batch: async (ss: Parameters<Db['batch']>[0]) => {
        await totalSlice(db);
        beat();
        await totalSlice(db);
        return db.batch(ss);
      },
    };
    await totalSlice(slow);
    expect(days(db).map((d) => d.totals)).toEqual([{ '0000000f': 5 }, { beats: 6 }]);
    expect(cursor(db)).toMatchObject({ batch_id: 6, rev: 2 });
  });

  it('a write that fails leaves both the days and the cursor; the next run counts the slice once', async () => {
    const db = seeded();
    db.raw.exec("CREATE TRIGGER stuck BEFORE UPDATE ON stat_cursor BEGIN SELECT RAISE(ABORT, 'stuck'); END");
    await expect(totalSlice(db)).rejects.toThrow(/stuck/);
    expect(days(db)).toEqual([]);
    expect(cursor(db)).toMatchObject({ batch_id: 0, rev: 0 });
    db.raw.exec('DROP TRIGGER stuck');
    await totalSlice(db);
    expect(days(db).map((d) => d.totals)).toEqual([{ '0000000f': 5 }, { beats: 5 }]);
  });

  // The newest requests of a removed sender, and SQLite gives their ids out again.
  it.each([[2, 7], [4, 9], [1, 6]])('5 totalled, the newest 2 deleted, then %i new: %i on the page before the next run and after it', async (added, want) => {
    const gone = '00000000-0000-4000-8000-00000000000a';
    const beat = [{ type: 'heartbeat' }];
    const db = openTestD1();
    for (let i = 0; i < 5; i++) request(db, D0 + i, beat, i < 3 ? 'p1' : gone);
    await totalSlice(db);
    await deleteTelemetryFor(db, gone);
    const idle = newMeter();
    expect((await totalSlice(metered(db, idle))).rows).toBe(0); // a run in between: nothing new, nothing written
    expect(idle.n).toBe(1);
    expect((await summary(db, all)).hoursPlayed).toBe(5 / 60);
    for (let i = 0; i < added; i++) request(db, D0 + 100 + i, beat);
    expect(db.raw.prepare('SELECT MIN(id) AS n FROM event_batch WHERE received_at >= ?').get(D0 + 100)).toEqual({ n: 4 });
    expect((await summary(db, all)).hoursPlayed).toBe(want / 60);
    for (let i = 0; i < 2; i++) {
      await drain(db);
      expect(days(db).map((d) => d.totals)).toEqual([{ beats: want }]);
      expect((await summary(db, all)).hoursPlayed).toBe(want / 60);
    }
  });

  it('a request deleted, and another given its id, between a slice reading and writing: the new one is left to the next slice', async () => {
    const db = seeded();
    const slow = {
      ...db,
      batch: async (ss: Parameters<Db['batch']>[0]) => {
        db.raw.exec('DELETE FROM event_batch WHERE id >= 4');
        for (let i = 0; i < 2; i++) request(db, D0 + 100, [{ type: 'heartbeat' }, crash('0000000a')]);
        return db.batch(ss);
      },
    };
    await totalSlice(slow);
    expect([kindOf(db, 'play'), kindOf(db, 'crashes')]).toEqual([{ beats: 3 }, { '0000000f': 3 }]);
    await drain(db);
    expect([kindOf(db, 'play'), kindOf(db, 'crashes')]).toEqual([{ beats: 5 }, { '0000000a': 2, '0000000f': 3 }]);
  });

  it('requests deleted, and others given their ids, between a slice reading the cursor and finding its end: the slice starts where the cursor is by then, and none is missed', async () => {
    const db = seeded();
    await drain(db); // five totalled
    request(db, D0 + 5, [{ type: 'heartbeat' }, crash('0000000f')]); // a sixth waits
    let prepared = 0;
    const slow = {
      ...db,
      prepare: (sql: string) => {
        if (++prepared === 2) {
          db.raw.exec('DELETE FROM event_batch WHERE id >= 5');
          for (let i = 0; i < 2; i++) request(db, D0 + 100, [{ type: 'heartbeat' }, crash('0000000a')]);
        }
        return db.prepare(sql);
      },
    };
    await totalSlice(slow);
    expect(prepared).toBe(5);
    // The five that were totalled, and the two new ones: the one given id 5 is not below the cursor.
    expect([kindOf(db, 'play'), kindOf(db, 'crashes')]).toEqual([{ beats: 7 }, { '0000000a': 2, '0000000f': 5 }]);
    expect(cursor(db)).toMatchObject({ batch_id: 6, through: D0 + 100 });
    await drain(db);
    expect(kindOf(db, 'play')).toEqual({ beats: 7 });
  });

  it('a legacy row received after the slice was read is left out of it as well', async () => {
    const db = openTestD1();
    legacy(db, D0, { type: 'heartbeat' });
    const slow = {
      ...db,
      batch: async (ss: Parameters<Db['batch']>[0]) => {
        db.raw.exec('DELETE FROM events');
        legacy(db, D0 + 100, { type: 'heartbeat' });
        db.raw.exec('UPDATE events SET id = 1');
        return db.batch(ss);
      },
    };
    await totalSlice(slow);
    expect(kindOf(db, 'play')).toBeUndefined();
  });

  it('a request received out of order and then deleted: `through` never goes back, so nothing before it is counted again', async () => {
    const beat = [{ type: 'heartbeat' }];
    const db = openTestD1();
    request(db, D0 + 100, beat);
    await totalSlice(db);
    request(db, D0 + 50, beat, 'gone');
    await totalSlice(db);
    expect(cursor(db)).toMatchObject({ batch_id: 2, through: D0 + 100 });
    db.raw.exec("DELETE FROM event_batch WHERE player = 'gone'");
    await drain(db);
    expect(days(db).map((d) => d.totals)).toEqual([{ beats: 2 }]);
  });

  it('every totalled request deleted: the new ones are counted from the first id; and older rows deleted from the front change nothing', async () => {
    const db = seeded();
    await totalSlice(db);
    db.raw.exec('DELETE FROM event_batch');
    request(db, D0 + 50, [{ type: 'heartbeat' }]);
    await drain(db);
    expect(days(db).map((d) => d.totals)).toEqual([{ '0000000f': 5 }, { beats: 6 }]);
    for (let i = 0; i < 3; i++) request(db, D0 + 60, [{ type: 'heartbeat' }]);
    await drain(db);
    db.raw.exec('DELETE FROM event_batch WHERE id <= 2');
    await drain(db);
    expect(days(db).map((d) => d.totals)).toEqual([{ '0000000f': 5 }, { beats: 9 }]);
  });
});

describe('a run', () => {
  const beat = [{ type: 'heartbeat' }];
  it('its bounds, literal: 300 requests over at most six receipt days, 31 statements with the retention delete; the size of a request is none of them', async () => {
    expect({ RUN_REQUESTS, RUN_SLICES, STAT_TOTALS_STATEMENTS }).toEqual({ RUN_REQUESTS: 300, RUN_SLICES: 6, STAT_TOTALS_STATEMENTS: 31 });
    const db = openTestD1();
    for (let i = 0; i < 301; i++) request(db, D0, i % 3 ? beat : [{ type: 'heartbeat', pad: 'x'.repeat(60_000) }]);
    expect(await totalRun(db)).toEqual({ slices: 1, rows: 300, requests: 300, more: true });
    expect(await totalRun(db)).toEqual({ slices: 1, rows: 1, requests: 1, more: false });
    const idle = newMeter();
    expect(await totalRun(metered(db, idle))).toEqual({ slices: 1, rows: 0, requests: 0, more: false });
    expect(idle.n).toBe(1);

    const spread = openTestD1();
    for (let d = 0; d < 7; d++) request(spread, D0 + d * DAY, beat);
    const meter = newMeter();
    expect(await totalRun(metered(spread, meter))).toMatchObject({ slices: 6, requests: 6, more: true });
    expect(meter.n).toBe(30);
    const two = openTestD1();
    for (let i = 0; i < 400; i++) request(two, D0 + (i < 200 ? 0 : DAY), beat); // the second slice takes what the first left of the run
    expect(await totalRun(two)).toMatchObject({ slices: 2, requests: 300, more: true });
  });

  it('1,000 ordinary requests and 600 full-size ones a day: each hour ends with nothing left, for two days', async () => {
    const db = openTestD1();
    const start = (unit: string): Ev => ({ type: 'mission_start', mission: B, deployed: { [unit]: 1 } });
    const ordinary = [start('inf_squad'), { type: 'heartbeat' }];
    const units = (k: number) => Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`n${k}_${i}`, 1]));
    const full = Array.from({ length: 30 }, (_, k): Ev => ({ type: 'mission_start', mission: R, deployed: units(k), fromRoster: units(k), dev: true }));
    let stored = 0;
    for (let hour = 0; hour < 48; hour++) {
      for (let i = 0; i < 67; i++) request(db, D0 + hour * 3_600_000, i < 25 ? full : ordinary);
      stored += 42;
      expect(await totalRun(db), `hour ${hour}`).toMatchObject({ requests: 67, more: false });
    }
    // The full-size ones are of dev traffic: they change nothing, and every ordinary run kept its units.
    expect(days(db).filter((d) => d.kind === 'starts').map((d) => d.totals)).toEqual([0, 1].map(() => ({ runs: stored / 2, loadoutRuns: stored / 2, deployed: { inf_squad: stored / 2 }, fromRoster: {} })));
  }, 60_000);
});

describe('the crashes a day keeps', () => {
  const kept = (db: Db) => kindOf(db, 'crashes') as Record<string, number> | undefined;

  it('one count a request however often it holds a crash, and its first three crashes; a hash of another shape is none', async () => {
    expect(CRASHES_A_REQUEST).toBe(3);
    const db = openTestD1();
    request(db, D0, Array.from({ length: 50 }, () => crash('0000000a')));
    request(db, D0, [crash('0000000B'), crash('000000b'), crash('0000000bc'), crash('0000000g'), { type: 'client_error' }, crash('0000000b')]);
    request(db, D0, [9, 9, 2, 9, 2, 1, 4, 1, 3].map((n) => crash(hex(n))));
    request(db, D0, [{ ...crash('0000000c'), dev: true }]);
    legacy(db, D0, crash('0000000a'));
    legacy(db, D0, { ...crash('0000000c'), dev: true });
    const want = [['00000001', 1], ['00000002', 1], ['00000009', 1], ['0000000a', 2], ['0000000b', 1]];
    const listed = async () => (await fieldHealth(db, all)).topErrors.map((e) => [e.hash, e.count]).sort();
    expect(await listed()).toEqual(want);
    await drain(db);
    expect(Object.entries(kept(db) ?? {}).sort()).toEqual(want);
    expect(await listed()).toEqual(want);
  });

  it("a crash's name and message are cut", async () => {
    const db = openTestD1();
    request(db, D0, [{ ...crash('0000000a'), name: 'N'.repeat(300), message: 'M'.repeat(300) }]);
    const [e] = (await fieldHealth(db, all)).topErrors;
    expect([e.name.length, e.message.length]).toEqual([80, 200]);
  });

  it('every one of the fifty places of a request is read', async () => {
    const db = openTestD1();
    for (let place = 0; place < 50; place++) request(db, D0, Array.from({ length: 50 }, (_, i): Ev => (i === place ? crash(hex(place % 25)) : { type: 'heartbeat' })));
    await drain(db);
    expect(kept(db)).toEqual(Object.fromEntries(Array.from({ length: 25 }, (_, i) => [hex(i), 2])));
  });

  it('30 a day: exactly 30 are kept and the day is not named; one more and the least seen goes under other, and the day is, with how many reports it had', async () => {
    expect(CRASHES_A_DAY).toBe(30);
    const db = openTestD1();
    for (let i = 0; i < 60; i++) request(db, D0, [crash(hex(i % 30))]);
    await drain(db);
    expect(Object.keys(kept(db) ?? {})).toHaveLength(30);
    expect((await reach(db, all)).totals?.crashes).toEqual([]);
    request(db, D0, [crash(hex(99))]);
    await drain(db);
    // It comes in over the least seen, the last of them in order, with that one's 2 on top of its own 1.
    expect([Object.keys(kept(db) ?? {}).length, kept(db)?.['~other'], kept(db)?.[hex(99)], kept(db)?.[hex(29)]]).toEqual([31, 0, 3, undefined]); // the 2 it took over are in its 3, not counted again
    expect((await reach(db, all)).totals).toMatchObject({ crashes: ['2026-11-01'], crashReports: 61 });
    expect((await reach(db, { ...all, since: D0 + DAY })).totals).toMatchObject({ crashes: [], crashReports: 0 });
    request(db, D0, [crash(hex(0))]); // the shared count stays, and is not listed as a crash
    await drain(db);
    expect([kept(db)?.['~other'], kept(db)?.[hex(0)]]).toEqual([0, 3]);
    expect((await fieldHealth(db, all)).topErrors.map((e) => e.hash)).not.toContain('~other');
    request(db, D0 + DAY, [crash(hex(5))]); // a day that is not full adds nothing to the reports of the full ones
    await drain(db);
    expect((await reach(db, all)).totals).toMatchObject({ crashes: ['2026-11-01'], crashReports: 62 });
  });

  it('the shared count takes no place of the 30, however large it is', async () => {
    const db = openTestD1();
    for (let i = 0; i < 90; i++) request(db, D0, [crash(hex(i % 45))]);
    await drain(db);
    expect(kept(db)?.['~other']).toBe(30);
    request(db, D0, [crash(hex(0))]);
    await drain(db);
    expect([Object.keys(kept(db) ?? {}).length, kept(db)?.['~other']]).toEqual([31, 30]);
  });

  it('a crash in 147 requests is kept and listed first, after a day full of others, each in one request', async () => {
    const db = openTestD1();
    for (let i = 0; i < 200; i++) request(db, D0, [crash(hex(1000 + i)), crash(hex(2000 + i)), crash(hex(3000 + i))]);
    await drain(db);
    for (let i = 0; i < 147; i++) request(db, D0 + i, [crash('feedbeef')], `q${i}`);
    await drain(db);
    expect(kept(db)?.feedbeef).toBe(148); // its own 147, and the 1 of the crash whose place it took
    expect((await fieldHealth(db, all)).topErrors[0]).toMatchObject({ hash: 'feedbeef', count: 148, sessions: 147 });
    expect((await fieldHealth(db, all)).topErrors).toHaveLength(LIST_MAX.errors + 1);
  });

  it('a day that is not full keeps the ones it holds among equals; into a full day a new crash comes over the least seen, with that count on top of its own', async () => {
    const db = openTestD1();
    for (let i = 0; i < 29; i++) request(db, D0, [crash(hex(100 + i))]);
    await drain(db);
    for (let i = 0; i < 5; i++) request(db, D0, [crash(hex(i))]);
    await drain(db);
    const names = () => Object.keys(kept(db) ?? {}).filter((k) => k !== '~other').sort();
    expect(names()).toEqual([hex(0), ...Array.from({ length: 29 }, (_, i) => hex(100 + i))]);
    expect([kept(db)?.[hex(0)], kept(db)?.['~other']]).toEqual([1, 4]);
    request(db, D0, [crash(hex(50))]);
    await drain(db);
    expect(names()).toEqual([hex(0), hex(50), ...Array.from({ length: 28 }, (_, i) => hex(100 + i))]);
    expect([kept(db)?.[hex(50)], kept(db)?.['~other']]).toEqual([2, 4]); // the 1 it came in over is in its 2: 35 reports, 31 kept and 4 shared
  });

  it('into a full day only as many new crashes come as outdo the ones kept; the others count what they had, under other', async () => {
    const db = openTestD1();
    for (let i = 0; i < 29; i++) for (let k = 0; k < 10; k++) request(db, D0, [crash(hex(100 + i))]);
    request(db, D0, [crash(hex(200))]);
    await drain(db);
    expect([Object.keys(kept(db) ?? {}).length, kept(db)?.[hex(200)]]).toEqual([30, 1]);
    request(db, D0, [crash(hex(1)), crash(hex(2)), crash(hex(3))]);
    await drain(db);
    // Each comes with the least kept count, 1, on top of its own 1: the first in order takes the one place a 2 wins.
    expect([kept(db)?.[hex(1)], kept(db)?.[hex(2)], kept(db)?.[hex(3)], kept(db)?.[hex(200)], kept(db)?.['~other']]).toEqual([2, undefined, undefined, undefined, 2]); // the other two newcomers; the 1 taken over is in the 2
    expect(Object.keys(kept(db) ?? {})).toHaveLength(31);
  });

  it('what a day holds adds up to its reports, however often the crashes it keeps change: a count taken over is not counted twice', async () => {
    const db = openTestD1();
    const sum = () => Object.values(kept(db) ?? {}).reduce((a, n) => a + n, 0);
    for (let i = 0; i < 30; i++) for (let k = 0; k < 2; k++) request(db, D0, [crash(hex(100 + i))]);
    await drain(db);
    expect([sum(), kept(db)?.['~other']]).toEqual([60, undefined]);
    for (let i = 0; i < 30; i++) request(db, D0, [crash(hex(200 + i))]); // each comes in with 2 on top of its 1, and thirty of 2 leave
    await drain(db);
    expect([sum(), kept(db)?.['~other'], kept(db)?.[hex(200)], kept(db)?.[hex(100)]]).toEqual([90, 0, 3, undefined]);
    for (let i = 0; i < 30; i++) request(db, D0, [crash(hex(300 + i))]);
    request(db, D0, [crash(hex(300))]);
    await drain(db);
    expect([sum(), kept(db)?.['~other'], kept(db)?.[hex(300)], kept(db)?.[hex(301)]]).toEqual([121, 0, 5, 4]);
    expect((await reach(db, all)).totals).toMatchObject({ crashes: ['2026-11-01'], crashReports: 121 });
    request(db, D0, [crash(hex(400))]);
    request(db, D0, [crash(hex(401))]);
    await drain(db); // each comes with the least kept, 4, on top of its 1, and two of 4 leave
    expect([sum(), kept(db)?.['~other'], kept(db)?.[hex(400)], kept(db)?.[hex(329)]]).toEqual([123, 0, 5, undefined]);
  });

  it('the least kept count is of the crashes kept: the shared count, however small, is not it', async () => {
    const db = openTestD1();
    for (let i = 0; i < 30; i++) for (let k = 0; k < 5; k++) request(db, D0, [crash(hex(100 + i))]);
    request(db, D0, [crash(hex(999))]);
    await drain(db); // one slice: thirty crashes of 5, and one of 1 that is not kept
    expect([Object.keys(kept(db) ?? {}).length, kept(db)?.['~other']]).toEqual([31, 1]);
    request(db, D0, [crash(hex(1))]);
    await drain(db);
    expect([kept(db)?.[hex(1)], kept(db)?.['~other']]).toEqual([6, 1]); // over a 5, not over the shared 1
  });

  // The day's first run finds thirty made-up crashes, three a request; the real one then comes a few an hour.
  it.each([[20, 1, 2], [70, 6, 7], [200, 6, 20]])('%i requests fill the day first: a crash in %i requests an hour is kept from its first run to the last, at most %i over its own count', async (first, anHour, least) => {
    const db = openTestD1();
    for (let i = 0; i < first; i++) request(db, D0, [0, 1, 2].map((k) => crash(hex(1000 + ((3 * i + k) % 30)))));
    await drain(db);
    expect(Math.min(...Object.values(kept(db) ?? {}))).toBe(least);
    for (let hour = 0; hour < 24; hour++) {
      for (let i = 0; i < anHour; i++) request(db, D0 + hour * 3_600_000 + i, [crash('feedbeef')], `q${hour}-${i}`);
      await drain(db);
      expect(kept(db)?.feedbeef, `hour ${hour}`).toBe(least + (hour + 1) * anHour);
    }
    expect(kept(db)?.['~other']).toBe(0); // the count of the crash it took the place of is in its own
    expect(Object.values(kept(db) ?? {}).reduce((a, n) => a + n, 0)).toBe(3 * first + 24 * anHour);
    const listed = (await fieldHealth(db, all)).topErrors.map((e) => e.hash);
    expect(listed.indexOf('feedbeef')).toBeGreaterThanOrEqual(0);
    expect(listed.indexOf('feedbeef')).toBeLessThan(LIST_MAX.errors);
  });

  it('every crash a day keeps can be listed', () => {
    expect(LIST_MAX.errors).toBe(30);
    expect(LIST_MAX.errors).toBe(CRASHES_A_DAY);
  });
});

describe('a slice without a crash', () => {
  it('writes no row of crashes', async () => {
    const db = openTestD1();
    request(db, D0, [crash('0000000a')]);
    await drain(db);
    db.raw.exec("CREATE TRIGGER still BEFORE UPDATE ON stat_day WHEN NEW.kind = 'crashes' BEGIN SELECT RAISE(ABORT, 'written'); END");
    request(db, D0, [{ type: 'heartbeat' }]);
    await drain(db);
    expect(kindOf(db, 'play')).toEqual({ beats: 1 });
  });
});

describe('the order of the crashes', () => {
  it('crashes are listed by the requests that held them once those are totals, and by recent sessions before that', async () => {
    const db = openTestD1();
    for (let i = 0; i < 3; i++) request(db, D0, [crash('0000000a')], 'p1');
    for (const p of ['p2', 'p3']) request(db, D0 + 1, [crash('0000000b')], p);
    const order = async () => (await fieldHealth(db, all)).topErrors.map((e) => [e.hash, e.count, e.sessions]);
    expect(await order()).toEqual([['0000000b', 2, 2], ['0000000a', 3, 1]]);
    await totalSlice(db);
    expect(await order()).toEqual([['0000000a', 3, 1], ['0000000b', 2, 2]]);
  });
});

describe('retention', () => {
  it('a day is kept as long as stored requests are, 180 days, in every kind', async () => {
    expect(STAT_KEEP_MS).toBe(180 * DAY);
    expect(STAT_KEEP_MS).toBe(RETENTION_MS);
    const db = openTestD1();
    const now = D0 + 200 * DAY + 5;
    for (const kind of ['play', 'missions', 'starts', 'crashes']) for (const d of [19, 20, 21]) db.raw.prepare("INSERT INTO stat_day (kind, name, day, totals) VALUES (?, '', ?, ?)").run(kind, DAY0 + d, '{}');
    await sweepStatDays(db, now);
    expect(days(db).map((r) => r.day)).toEqual([20, 20, 20, 20, 21, 21, 21, 21]);
  });
});

/** A mixed store, the same for the same seed: legacy rows, then requests over 12 days. */
function mixed(from: number, n: number, seed: number): { at: number; player: string; events: Ev[] }[] {
  let s = seed;
  const pick = (k: number): number => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return Math.floor((s / 2147483648) * k);
  };
  const missionsOf = [B, R, 'zz_forged'];
  const counts = () => ({ [['inf_squad', 'mbt_lavi', 'at_team', 'zz_new'][pick(4)] as string]: 1 + pick(5), [['breach_team', 'militia_cell', 'inf_squad'][pick(3)] as string]: pick(3) });
  const event = (): Ev => {
    const mission = missionsOf[pick(3)];
    const flags = { ...(pick(3) === 0 ? { tester: ['dani', 'dana'][pick(2)] } : {}), ...(pick(6) === 0 ? { dev: true } : {}) };
    const kinds: Ev[] = [
      { type: 'heartbeat' },
      { type: 'boot', ...(pick(4) === 0 ? {} : { ttffMs: pick(4000) }) },
      { type: 'mission_start', mission, ...(pick(3) === 0 ? {} : { deployed: counts(), fromRoster: counts() }) },
      { type: 'mission_end', mission, result: ['victory', 'defeat'][pick(2)], tick: 1200 * pick(20), roe: pick(101), ...(pick(3) === 0 ? {} : { cause: ['objective:survive_relief', 'objective:hvt_seen', 'roe_collapse', 'withdrawn', 'objective:new'][pick(5)] }), ...(pick(3) === 0 ? {} : { orders: { [TELEMETRY_ORDER_VERBS[pick(3)] as string]: pick(9) }, bought: counts() }) },
      { type: 'objective', mission, status: ['failed', 'done'][pick(2)], objective: ['survive_relief', 'picture', 'hvt_seen', 'new'][pick(4)] },
      crash(pick(8) === 0 ? 'no hash' : hex(pick(5))),
      crash(hex(pick(5))),
      crash(hex(pick(5))),
      { type: 'perf_sample', p50: pick(30), p95: pick(60), p99: pick(90), units: pick(300), ...(pick(4) === 0 ? {} : { gpu: ['Apple M3', 'Intel UHD', 'NVIDIA RTX 99-series', 'a card'][pick(4)] }) },
    ];
    return { ...kinds[pick(kinds.length)], ...flags };
  };
  return Array.from({ length: n }, (_, i) => ({ at: D0 + Math.floor(((from + i) * 12 * DAY) / 300), player: `p${pick(9)}`, events: Array.from({ length: 1 + pick(8) }, event) }));
}
const store = (db: Db, reqs: ReturnType<typeof mixed>, old = false) => {
  for (const r of reqs) {
    if (old) for (const e of r.events) legacy(db, r.at, e, r.player);
    else request(db, r.at, r.events, r.player);
  }
};
/** The crashes by name: their order changes once their times are totals. */
const byHash = <T extends { topErrors: { hash: string }[] }>(h: T): T => ({ ...h, topErrors: [...h.topErrors].sort((x, y) => (x.hash < y.hash ? -1 : 1)) });
const answers = async (db: Db, f: StatsFilter) => ({
  summary: await summary(db, f), perDay: await perDay(db, f), funnel: await funnel(db, f), missions: await missions(db, f),
  loadouts: await loadouts(db, f), health: byHash(await fieldHealth(db, f)), testers: await testers(db, f),
});

describe('every figure equals the one the events give', () => {
  const views: [string, StatsFilter][] = [['everyone', all], ['testers', { ...all, testersOnly: true }], ['one tester', { ...all, tester: 'dani' }], ['dev too', { ...all, includeDev: true }]];

  it.each([1, 2, 3])('mixed store %i: none totalled, some of the legacy table, all of it, some requests, all requests, and more after', async (seed) => {
    const parts = [mixed(0, 60, seed), mixed(60, 60, seed + 10), mixed(120, 120, seed + 20), mixed(240, 60, seed + 30)] as const;
    const db = openTestD1();
    const plain = openTestD1();
    plain.raw.exec('DROP TABLE stat_day; DROP TABLE stat_cursor;');
    const check = async (step: string) => {
      for (const [view, f] of views) expect(await answers(db, f), `${step}, ${view}`).toEqual(await answers(plain, f));
    };
    const both = (reqs: ReturnType<typeof mixed>, old = false) => {
      store(db, reqs, old);
      store(plain, reqs, old);
    };
    both(parts[0], true);
    await check('none totalled');
    await drain(db);
    await check('the legacy table totalled');
    both(parts[1], true);
    both(parts[2]);
    await check('both tables ahead of the cursor');
    let slices = 0;
    for (let more = true; more; slices++) {
      more = (await totalSlice(db, 15)).more;
      await check(`slice ${slices}`);
    }
    expect(slices).toBeGreaterThan(1);
    both(parts[3]);
    await check('more after');
    // Not vacuous: the figures that add up are there to compare.
    const got = await answers(db, all);
    expect(got.summary.hoursPlayed).toBeGreaterThan(0);
    expect(got.missions.map((m) => [m.topCause !== null, m.mostFailedObjective !== null, m.wins > 0])).toEqual([[true, true, true], [true, true, true]]);
    expect(got.loadouts.missions).toHaveLength(2);
    expect(got.health.topErrors).toHaveLength(5);
  }, 30_000);

  it('a tie for the top cause goes to the one the mission lists first, whichever side of the cursor it is on', async () => {
    const end = (cause: string): Ev => ({ type: 'mission_end', mission: B, result: 'defeat', cause, roe: 1 });
    const db = openTestD1();
    request(db, D0, [{ type: 'mission_start', mission: B }, end('objective:evac_settlements'), end('nothing known'), end('nothing known')]);
    request(db, D0 + 1, [end('objective:survive_relief')]);
    const top = async () => (await missions(db, all))[0]?.topCause;
    expect(await top()).toBe('objective:survive_relief');
    for (let i = 0; i < 2; i++) {
      await totalSlice(db, 1);
      expect(await top()).toBe('objective:survive_relief');
    }
    request(db, D0 + 2, [end('objective:evac_settlements')]);
    expect(await top()).toBe('objective:evac_settlements');
  });
});

describe('what changes once there are stored days', () => {
  it('a mission is read from the days of the range alone', async () => {
    const db = openTestD1();
    for (const day of [0, 5]) request(db, D0 + day * DAY, [{ type: 'mission_start', mission: B, deployed: { inf_squad: 1 } }, { type: 'mission_end', mission: B, result: 'defeat', cause: 'withdrawn', orders: { move: 2 }, bought: { at_team: 1 } }]);
    await drain(db);
    const of = async (since: number) => [(await missions(db, { ...all, since }))[0]?.attempts, (await loadouts(db, { ...all, since })).missions.map((m) => [m.runs, m.endedRuns])];
    expect(await of(0)).toEqual([2, [[2, 2]]]);
    expect(await of(D0 + DAY)).toEqual([1, [[1, 1]]]);
    expect(await of(D0 + 6 * DAY)).toEqual([undefined, []]);
  });

  it('a range counts whole days of receipt: the first day from midnight, and an event sent before the range but received in it', async () => {
    const db = openTestD1();
    const since = D0 + 12 * 3_600_000; // noon of day 0
    const beat = (t: number): Ev => ({ type: 'heartbeat', t });
    request(db, D0 - 1, [beat(D0 - 1)]); // the day before: never
    request(db, D0 + 3_600_000, [beat(D0 + 3_600_000)]); // the morning of the first day: a total, not in the recent figures
    request(db, since + 5, [beat(D0 - 3 * DAY)]); // sent three days before the range, received in it: a total
    request(db, since + 6, [beat(since + 6)]); // both
    const f = { ...all, since };
    expect((await summary(db, f)).hoursPlayed).toBe(1 / 60); // before the first run: by the player's clock, as it was
    await drain(db);
    expect((await summary(db, f)).hoursPlayed).toBe(3 / 60);
    request(db, since + 7, [beat(D0 - 3 * DAY)]); // after the cursor: the same rule
    expect((await summary(db, f)).hoursPlayed).toBe(4 / 60);
    request(db, D0 + 7_200_000, [beat(D0 + 7_200_000)]); // the morning of the first day, after the cursor: a total too
    expect((await summary(db, f)).hoursPlayed).toBe(5 / 60);
    request(db, D0 + 7_300_000, [beat(D0 + 7_300_000)], 'p2'); // of another player, in neither recent figure
    expect(await summary(db, f)).toMatchObject({ players: 1, sessions: 1, hoursPlayed: 6 / 60 });
  });

  it('field health: what is received on the first day before the range starts counts in the totals, never in the recent figures', async () => {
    const db = openTestD1();
    request(db, D0, [{ type: 'heartbeat' }]);
    await totalSlice(db);
    request(db, D0 + 1, [crash('0000000a'), { type: 'perf_sample', p50: 1, p95: 2, p99: 3, gpu: 'Apple M3' }, { type: 'boot', ttffMs: 5 }]);
    const h = await fieldHealth(db, { ...all, since: D0 + 12 * 3_600_000 });
    expect(h.topErrors).toEqual([{ hash: '0000000a', name: 'E', message: 'm', count: 1, sessions: null }]);
    expect(h.frames).toMatchObject([{ family: 'Apple M3', samples: 1, sessions: null, p50: null }]);
    expect(h.boot).toMatchObject({ n: 1, medianMs: null });
    request(db, D0 + DAY, [{ type: 'perf_sample', p50: 4, p95: 5, p99: 6, gpu: 'Apple M3' }, { type: 'boot', ttffMs: 9 }]); // in both: the medians are its alone
    const both = await fieldHealth(db, { ...all, since: D0 + 12 * 3_600_000 });
    expect(both.frames).toMatchObject([{ family: 'Apple M3', samples: 2, sessions: 1, p50: 4, p95: 5, p99: 6 }]);
    expect(both.boot).toEqual({ n: 2, medianMs: 9, p95Ms: 9 });
  });

  it('a range longer than the recent read reaches is whole; the gap says when it is not', async () => {
    const db = openTestD1();
    const beats = (at: number, n: number) => {
      for (let i = 0; i < n; i += 50) request(db, at, Array.from({ length: Math.min(50, n - i) }, () => ({ type: 'heartbeat' })));
    };
    beats(D0, READ_MAX + 500);
    expect((await summary(db, all)).hoursPlayed).toBeCloseTo(READ_MAX / 60, 9);
    expect((await reach(db, all)).totals).toBeUndefined();
    await drain(db);
    beats(D0 + DAY, READ_MAX);
    expect((await summary(db, all)).hoursPlayed).toBeCloseTo((2 * READ_MAX + 500) / 60, 9);
    expect((await reach(db, all)).totals).toEqual({ through: D0, gap: false, crashes: [], crashReports: 0 });
    beats(D0 + 2 * DAY, 50); // 50 events now lie between the cursor and the newest READ_MAX
    expect((await reach(db, all)).totals).toEqual({ through: D0, gap: true, crashes: [], crashReports: 0 });
    expect((await reach(db, { ...all, since: D0 + 2 * DAY })).totals?.gap).toBe(false); // none of them in this range
    expect((await reach(db, { ...all, since: D0 + DAY + 3_600_000 })).totals?.gap).toBe(true); // a range counts from the start of the day it begins in
    await drain(db);
    expect((await reach(db, all)).totals).toEqual({ through: D0 + 2 * DAY, gap: false, crashes: [], crashReports: 0 });
    expect((await summary(db, all)).hoursPlayed).toBeCloseTo((2 * READ_MAX + 550) / 60, 9);
  });

  it('a crash older than the recent read keeps its count; its name, message and sessions are not known', async () => {
    const db = openTestD1();
    request(db, D0, [crash('0000001d'), { type: 'perf_sample', p50: 1, p95: 2, p99: 3, gpu: 'Apple M3' }, { type: 'boot', ttffMs: 5 }]);
    await totalSlice(db);
    for (let i = 0; i < READ_MAX / 50; i++) request(db, D0 + DAY, Array.from({ length: 50 }, () => ({ type: 'heartbeat' })));
    const h = await fieldHealth(db, all);
    expect(h.topErrors).toEqual([{ hash: '0000001d', name: '', message: '', count: 1, sessions: null }]);
    expect(h.frames).toMatchObject([{ family: 'Apple M3', samples: 1, sessions: null, p50: null }]);
    expect(h.boot).toMatchObject({ n: 1, medianMs: null });
  });
});
