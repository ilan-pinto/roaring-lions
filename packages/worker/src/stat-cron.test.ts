/** GH-3004: the hourly line runs the /stats totals and nothing else, on a budget of its own; every other firing is the daily pass. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import type { Env } from './d1';
import { isTelemetryEvent } from '@lions/data/telemetry';
import { CAMPAIGN_ORDER } from './campaign-order';
import { GPU_FAMILIES, UNIT_IDS } from './known-names';
import { RUN_REQUESTS, totalRun } from './stat-day';
import { accountHarness } from './account/test-kit';
import { ROWS_NOW, storeRequests } from './stats-rows.test-helper';
import { metered, newMeter } from './test-d1-meter';
import { openRowD1 } from './test-d1-rows';

const HOURLY = { cron: '43 * * * *' };
const DAILY = { cron: '17 3 * * *' };
const HOUR = 3_600_000;
const at = (hour: number, day = 0) => vi.setSystemTime(ROWS_NOW + day * 24 * HOUR + hour * HOUR + 43 * 60_000);
afterEach(() => void vi.useRealTimers());

async function world() {
  const h = accountHarness({ now: ROWS_NOW });
  await storeRequests(h.env.DB, 3, 1, { type: 'heartbeat' });
  const meter = newMeter();
  const env: Env = { ...h.env, DB: metered(h.env.DB, meter, { limit: 50 }), ACCOUNTS: metered(h.db, meter, { limit: 50 }) };
  const cursor = async () => (await h.env.DB.prepare('SELECT batch_id FROM stat_cursor').first<{ batch_id: number }>())?.batch_id;
  return { env, meter, cursor, db: h.env.DB };
}

describe('which work a firing does', () => {
  it('the hourly line totals, and touches no other table and no account', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    at(5);
    const w = await world();
    await worker.scheduled(HOURLY, w.env);
    expect(await w.cursor()).toBe(3);
    expect(w.meter.log.join('\n')).not.toMatch(/DELETE FROM (?!stat_day)|feedback|players|member|rate_day/);
    expect(w.meter.n).toBe(6);
  });

  it.each([['the daily line', DAILY], ['no controller', undefined], ['a controller without a cron', {}], ['an unknown line', { cron: '43 1 * * *' }], ['a cron that is no string', { cron: 43 }]])('%s: the daily pass, on both day kinds, and no totals', async (_name, controller) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const day of [0, 1]) {
      at(3, day);
      const w = await world();
      await worker.scheduled(controller, w.env);
      expect(await w.cursor()).toBe(0);
      expect(w.meter.log.join('\n')).not.toMatch(/stat_(day|cursor)/);
      expect(w.meter.log.join('\n')).toMatch(/DELETE FROM rate_day/);
    }
  });

  it('every hour drops the totals past 180 days, whether there is something new or not', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const w = await world();
    const today = ROWS_NOW / (24 * HOUR);
    const put = () => w.db.prepare("INSERT OR IGNORE INTO stat_day (kind, name, day, totals) VALUES ('play', '', ?1, '{}'), ('play', '', ?2, '{}')").bind(today - 181, today - 180).run();
    const old = async () => (await w.db.prepare('SELECT day FROM stat_day WHERE day <= ?1').bind(today - 180).all<{ day: number }>()).results.map((r) => r.day - today);
    for (const hour of [1, 2, 17]) {
      await put();
      at(hour);
      await worker.scheduled(HOURLY, w.env);
      expect(await old()).toEqual([-180]);
    }
  });

  it('the retention delete does not wait on the totalling: a slice that fails leaves the old day deleted, and the run fails by name', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const w = await world();
    await w.db.prepare("INSERT INTO stat_day (kind, name, day, totals) VALUES ('play', '', 5, '{}')").run();
    await w.db.prepare("CREATE TRIGGER stuck BEFORE UPDATE ON stat_cursor BEGIN SELECT RAISE(ABORT, 'stuck on \"a stored value\"'); END").run();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    at(0);
    const err: unknown = await worker.scheduled(HOURLY, w.env).then(() => null, (e: unknown) => e);
    // As the daily pass does: the name of what failed, and nothing it may quote.
    expect((err as Error).message).toMatch(/^cron: totalRun: .*stuck on …$/);
    expect(logged.mock.calls.flat().join(' ')).not.toContain('a stored value');
    logged.mockRestore();
    expect((await w.db.prepare('SELECT COUNT(*) AS n FROM stat_day').first<{ n: number }>())?.n).toBe(0);
  });

  it('before migration 0009 the hourly run fails by name and the daily pass is whole', async () => {
    const w = await world();
    await w.db.prepare('DROP TABLE stat_cursor').run();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(worker.scheduled(HOURLY, w.env)).rejects.toThrow(/^cron: .*no such table: stat_cursor/);
    logged.mockRestore();
    await worker.scheduled(DAILY, w.env);
  });
});

describe('what an hour costs', () => {
  /** The ceiling of a run, literal: what its requests and their events give, and what a day's rows add. */
  const RUN_READ = 42_000; // 300 requests of 50 events, in six slices
  const REQUEST_READ = 20; // its row, its end, its crashes
  const EVENT_READ = 2; // read, and sorted by mission
  const SLICE_READ = 1_000; // the lists, the rows already there and the crashes the day holds
  const RUN_WRITTEN = 160; // onto a day whose rows are there
  const RUN_WRITTEN_NEW = 2_000; // six slices, each onto a day of its own that has no row yet: a new row is two writes, its own and its index's

  it('nothing new: two queries, nine rows read at most, none written', async () => {
    const d1 = await openRowD1();
    try {
      await storeRequests(d1.raw.db, 50, 2);
      const env = { DB: d1.db } as Env;
      vi.useFakeTimers({ toFake: ['Date'] });
      at(5);
      await worker.scheduled(HOURLY, env);
      const empty = await d1.measure(() => worker.scheduled(HOURLY, env));
      expect(empty.log).toHaveLength(2);
      expect(empty.read, empty.log.join('\n')).toBeLessThanOrEqual(9);
      expect(empty.written).toBe(0);
    } finally {
      await d1.close();
    }
  }, 60_000);

  const B = 'beit_sahwan_breach';
  let n = 0;
  const names = (many: number) => Object.fromEntries(Array.from({ length: many }, () => [`n${(n++).toString(36)}`, 1]));
  const every = (ids: readonly string[]) => Object.fromEntries(ids.map((id) => [id, 1]));
  const start = (mission: string, units: object): Record<string, unknown> => ({ type: 'mission_start', mission, replay: false, deployed: units, fromRoster: units });
  const missionAt = (i: number): string => CAMPAIGN_ORDER[i % CAMPAIGN_ORDER.length] as string;
  /** Requests of a run and more, on Miniflare's D1: each is of one kind, at the most events a request may hold or at a size of its own. */
  const INPUTS: Record<string, { requests: number; perRequest: number; event: (i: number) => Record<string, unknown> }> = {
    'one start of 110 names nobody sent before': { requests: 250, perRequest: 1, event: () => start(B, names(55)) },
    'full-size starts, every name new': { requests: 301, perRequest: 42, event: (i) => start(missionAt(i), names(64)) },
    'full-size starts, every unit': { requests: 301, perRequest: 35, event: (i) => start(missionAt(i), every(UNIT_IDS)) },
    'fifty small starts over every mission': { requests: 301, perRequest: 50, event: (i) => ({ type: 'mission_start', mission: missionAt(i), replay: false, deployed: {} }) },
    'fifty beats': { requests: 301, perRequest: 50, event: () => ({ type: 'heartbeat', mission: 'b', tick: 1 }) },
    'fifty crashes, every one new': { requests: 301, perRequest: 50, event: () => ({ type: 'client_error', name: 'E', message: '', hash: (n++).toString(16).padStart(8, '0') }) },
    'three crashes and forty-seven beats': { requests: 301, perRequest: 50, event: (i) => (i % 50 < 3 ? { type: 'client_error', name: 'E', message: '', hash: (n++).toString(16).padStart(8, '0') } : { type: 'heartbeat', mission: 'b', tick: 1 }) },
    'one ordinary start': { requests: 301, perRequest: 1, event: () => start(B, { inf_squad: 2, mbt_lavi: 1, at_team: 1 }) },
  };
  for (const [name, { requests, perRequest, event }] of Object.entries(INPUTS)) {
    it(`a run of ${name}: its rows follow from its requests and events, not from what they hold (Miniflare)`, async () => {
      const d1 = await openRowD1();
      try {
        const id = '00000000-0000-4000-8000-000000000001';
        const put = async (count: number, per: number, make: (i: number) => Record<string, unknown>) => {
          for (let at = 0; at < count; at += 50) {
            await d1.raw.db.batch(Array.from({ length: Math.min(50, count - at) }, (_, r) =>
              d1.raw.db.prepare('INSERT INTO event_batch (received_at, player, events) VALUES (?1, ?2, ?3)').bind(ROWS_NOW, id, JSON.stringify(Array.from({ length: per }, (_x, i) => ({ v: 1, player: id, session: id, build: '0.1.0', t: 1, ...make(((at + r) * per) + i) }))))));
          }
        };
        // The day's rows are there already, every mission and more crashes than it keeps.
        await put(3, 49, (i) => ({ type: 'mission_end', mission: missionAt(i), result: 'defeat', cause: 'withdrawn', tick: 1, roe: 1, orders: {} }));
        await put(12, 3, () => ({ type: 'client_error', name: 'E', message: '', hash: (n++).toString(16).padStart(8, '0') }));
        await totalRun(d1.raw.db);
        expect(isTelemetryEvent({ v: 1, player: id, session: id, build: '0.1.0', t: 1, ...event(0) }), 'as ingest takes it').toBe(true);
        await put(requests, perRequest, event);
        const run = await d1.measure(() => worker.scheduled(HOURLY, { DB: d1.db } as Env));
        const totalled = Math.min(requests, RUN_REQUESTS);
        expect((await d1.raw.db.prepare('SELECT batch_id FROM stat_cursor').first<{ batch_id: number }>())?.batch_id).toBe(15 + totalled);
        expect(run.read, run.log.join('\n')).toBeLessThanOrEqual(RUN_READ);
        expect(run.read, run.log.join('\n')).toBeLessThanOrEqual(totalled * (REQUEST_READ + EVENT_READ * perRequest) + SLICE_READ);
        expect(run.written, run.log.join('\n')).toBeLessThanOrEqual(RUN_WRITTEN);
        expect(run.log.length).toBeLessThanOrEqual(6);
      } finally {
        await d1.close();
      }
    }, 60_000);
  }

  /** The dearest run found: every request full, three crashes of its own and 47 events of four kinds over every mission and card family. */
  const mixed = (q: number): Record<string, unknown>[] => Array.from({ length: 50 }, (_, i) => {
    const k = q * 50 + i;
    const mission = missionAt(k);
    if (i < 3) return { type: 'client_error', name: 'E', message: 'm', hash: (k % 5000).toString(16).padStart(8, '0') };
    switch (i % 4) {
      case 0: return { type: 'mission_start', mission, replay: false, deployed: { inf_squad: 2, zz_unknown: 3 }, fromRoster: { inf_squad: 1 } };
      case 1: return { type: 'mission_end', mission, result: 'defeat', tick: 100, roe: 50, fielded: 5, lost: 1, objectivesDone: 1, objectivesTotal: 2, cause: 'force_destroyed', orders: { move: 3 }, bought: { mbt_lavi: 1 } };
      case 2: return { type: 'perf_sample', mission, units: 40, preset: 'high', backend: 'webgl2', frames: 600, p50: 8, p95: 14, p99: 20, gpu: GPU_FAMILIES[k % GPU_FAMILIES.length] };
      default: return { type: 'heartbeat', mission, tick: 1 };
    }
  });
  it.each([[1, 37_000], [6, 42_000]])('a run of 300 full requests of every kind, received over %i day(s): at most %i rows read, onto new days and onto stored ones (Miniflare)', async (days, ceiling) => {
    const d1 = await openRowD1();
    try {
      const id = '00000000-0000-4000-8000-000000000001';
      const DAY = 24 * HOUR;
      const put = async (first: number) => {
        for (let at = 0; at < 300; at += 50) {
          await d1.raw.db.batch(Array.from({ length: 50 }, (_, r) => {
            const q = first + at + r;
            const events = mixed(q).map((e) => ({ v: 1, player: id, session: id, build: '0.1.0', t: 1, ...e }));
            if (q === 0) for (const e of events) expect(isTelemetryEvent(e), JSON.stringify(e).slice(0, 120)).toBe(true);
            return d1.raw.db.prepare('INSERT INTO event_batch (received_at, player, events) VALUES (?1, ?2, ?3)').bind(ROWS_NOW + Math.floor(((at + r) * days) / 300) * DAY + q, id, JSON.stringify(events));
          }));
        }
      };
      const formula = RUN_REQUESTS * (REQUEST_READ + EVENT_READ * 50) + days * SLICE_READ;
      expect(formula).toBe(ceiling);
      expect(ceiling).toBeLessThanOrEqual(RUN_READ);
      for (const [first, written] of [[0, RUN_WRITTEN_NEW], [300, RUN_WRITTEN_NEW / 2]] as const) {
        await put(first);
        const run = await d1.measure(() => worker.scheduled(HOURLY, { DB: d1.db } as Env));
        expect((await d1.raw.db.prepare('SELECT batch_id FROM stat_cursor').first<{ batch_id: number }>())?.batch_id).toBe(first + 300);
        expect(run.read, run.log.join('\n')).toBeLessThanOrEqual(ceiling);
        expect(run.read).toBeGreaterThan(RUN_REQUESTS * EVENT_READ * 50); // not vacuous: every event was read and sorted
        expect(run.written, run.log.join('\n')).toBeLessThanOrEqual(days === 1 ? written / 6 + 10 : written);
        expect(run.log.length).toBeLessThanOrEqual(1 + 5 * days);
      }
    } finally {
      await d1.close();
    }
  }, 180_000);

});
