import { describe, it, expect } from 'vitest';
import { openTestD1 } from './test-d1';
import { handleIngest } from './ingest';
import * as stats from './stats';
import type { Env } from './d1';
import { sessionCookieHeader } from './auth';
import { units } from '@lions/data';
import { isTelemetryEvent } from '@lions/data/telemetry';
import { ACCOUNT_TEXT, LIST_MAX } from './list-limits';

const T0 = Date.UTC(2026, 8, 27);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = (p: number, t: number, extra: Record<string, unknown>) => ({ v: 1, player: id(p), session: id(100 + p), build: '0.80.0', t, ...extra });
const end = (p: number, t: number, extra: Record<string, unknown> = {}) =>
  base(p, t, { type: 'mission_end', mission: 'beit_sahwan_breach', result: 'victory', tick: 6000, roe: 90, fielded: 5, lost: 0, objectivesDone: 1, objectivesTotal: 1, ...extra });
const all: stats.StatsFilter = { since: 0, testersOnly: false, includeDev: false };

async function seeded() {
  const db = openTestD1();
  const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
  const send = (events: unknown[]) => handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body: JSON.stringify({ events }) }), env, T0 + 1000); // received just after the client stamped them (ingest caps client time at receipt)
  // Player 1 (dani): two breach runs with the new fields.
  await send([
    base(1, T0, { tester: 'dani', type: 'account', reason: 'mission_start', mission: 'beit_sahwan_breach', credits: 300, earned: 300, unlocks: [], tiers: [] }),
    base(1, T0 + 1, { tester: 'dani', type: 'mission_start', mission: 'beit_sahwan_breach', replay: false, deployed: { inf_squad: 3, mbt_lavi: 1 }, fromRoster: {} }),
    end(1, T0 + 2, { tester: 'dani', bought: { inf_squad: 2 }, orders: { move: 10, halt: 2 } }),
    base(1, T0 + 3, { tester: 'dani', type: 'mission_start', mission: 'beit_sahwan_breach', replay: true, deployed: { inf_squad: 3 }, fromRoster: { inf_squad: 2 } }),
    end(1, T0 + 4, { tester: 'dani', bought: {}, orders: { move: 20 } }),
    base(1, T0 + 5, { tester: 'dani', type: 'account', reason: 'purchase', credits: 185, earned: 300, unlocks: [], tiers: ['inf_squad.armour.1'], item: 'inf_squad.armour.1', price: 115 }),
  ]);
  // Player 2: an OLD client -- no loadout, no counts. It counts as a run, never as a zero.
  await send([
    base(2, T0, { type: 'mission_start', mission: 'beit_sahwan_breach', replay: false }),
    end(2, T0 + 1),
  ]);
  // Player 3: sandbox/dev traffic with an account -- excluded by default.
  await send([base(3, T0, { dev: true, type: 'account', reason: 'reset', credits: 0, earned: 0, unlocks: [], tiers: [] })]);
  return { db, env };
}

describe('accounts (GH-254)', () => {
  it('lists the latest snapshot per real player, with a truncated id', async () => {
    const { db } = await seeded();
    expect(await stats.accounts(db, all)).toEqual([
      { player: '00000000', tester: 'dani', lastSeen: T0 + 5, credits: 185, earned: 300, unlocks: '[]', unlocked: 0, tiers: '["inf_squad.armour.1"]', upgrades: 1 },
    ]);
  });

  it('keeps a branch letter on a branched tier through ingest and the read (GH-1384), and refuses a letter that is not a or b', async () => {
    const db = openTestD1();
    const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
    const send = (events: unknown[]) => handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body: JSON.stringify({ events }) }), env, T0 + 1000);
    await send([base(7, T0, { tester: 'dani', type: 'account', reason: 'purchase', credits: 5, earned: 9, unlocks: [], tiers: ['mbt_lavi.armour.2', 'mbt_lavi.firepower.3b'], item: 'mbt_lavi.firepower.3b', price: 950 })]);
    expect((await stats.accounts(db, all))[0]?.tiers).toBe('["mbt_lavi.armour.2","mbt_lavi.firepower.3b"]');
    const before = (await db.prepare('SELECT COUNT(*) AS n FROM accounts').first<{ n: number }>())?.n;
    await send([base(8, T0, { type: 'account', reason: 'purchase', credits: 5, earned: 9, unlocks: [], tiers: ['mbt_lavi.firepower.3c'], item: 'mbt_lavi.firepower.3c', price: 950 })]);
    expect((await db.prepare('SELECT COUNT(*) AS n FROM accounts').first<{ n: number }>())?.n).toBe(before);
  });

  it('honours the tester filter and the dev switch', async () => {
    const { db } = await seeded();
    expect(await stats.accounts(db, { ...all, tester: 'nobody' })).toEqual([]);
    expect(await stats.accounts(db, { ...all, includeDev: true })).toHaveLength(2);
  });
});

describe('loadouts (GH-254)', () => {
  it('means per run over the runs that carry the fields; old-client runs are counted but never as zeros', async () => {
    const { db } = await seeded();
    const [breach] = (await stats.loadouts(db, all)).missions;
    expect(breach).toMatchObject({ mission: 'beit_sahwan_breach', runs: 3, loadoutRuns: 2, endedRuns: 2 });
    expect(breach.units).toEqual([
      { unit: 'inf_squad', deployed: 3, fromRoster: 1, bought: 1 },
      { unit: 'mbt_lavi', deployed: 0.5, fromRoster: 0, bought: 0 },
    ]);
    expect(breach.orders).toEqual({ move: 15, halt: 1 });
  });

  it('lists missions in campaign order and skips missions nobody started', async () => {
    const { db } = await seeded();
    expect((await stats.loadouts(db, all)).missions.map((r) => r.mission)).toEqual(['beit_sahwan_breach']);
  });

  it('a mission whose runs are all old-client yields units [], orders {}, and no NaN/Infinity anywhere', async () => {
    const db = openTestD1();
    const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
    const send = (events: unknown[]) => handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body: JSON.stringify({ events }) }), env, T0 + 1000); // received just after the client stamped them (ingest caps client time at receipt)
    // Two old-client runs of a different mission: no `deployed`, no `orders`. One request per player (#559 M-3).
    await send([
      base(9, T0, { type: 'mission_start', mission: 'wadi_halam_1_fords', replay: false }),
      end(9, T0 + 1, { mission: 'wadi_halam_1_fords' }),
    ]);
    await send([
      base(10, T0, { type: 'mission_start', mission: 'wadi_halam_1_fords', replay: false }),
      end(10, T0 + 1, { mission: 'wadi_halam_1_fords' }),
    ]);
    const [row] = (await stats.loadouts(db, all)).missions;
    expect(row).toMatchObject({ mission: 'wadi_halam_1_fords', runs: 2, loadoutRuns: 0, endedRuns: 0 });
    expect(row.units).toEqual([]);
    expect(row.orders).toEqual({});
    const flat = JSON.stringify(row);
    expect(flat).not.toContain('null'); // NaN/Infinity both serialise to null in JSON.stringify
  });
});

describe('accounts (GH-254 fix): a malformed row must not 500 the whole page', () => {
  it('sends no text and counts nothing for unlocks/tiers on just the bad row, and still returns every other row', async () => {
    const { db } = await seeded();
    // Hand-insert a second row whose JSON columns are not JSON at all.
    await db.raw.exec(
      `INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, tester, dev) VALUES ('badplayer', ${T0 + 10}, 5, 5, 'not json', 'also not json', NULL, 0)`
    );
    const rows = await stats.accounts(db, all);
    expect(rows).toEqual([
      { player: 'badplaye', tester: null, lastSeen: T0 + 10, credits: 5, earned: 5, unlocks: '', unlocked: 0, tiers: '', upgrades: 0 },
      { player: '00000000', tester: 'dani', lastSeen: T0 + 5, credits: 185, earned: 300, unlocks: '[]', unlocked: 0, tiers: '["inf_squad.armour.1"]', upgrades: 1 },
    ]);
  });
});

describe('accounts (GH-3004): what one account sends the page is bounded', () => {
  const open = () => {
    const db = openTestD1();
    const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
    const send = (events: unknown[]) => handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body: JSON.stringify({ events }) }), env, T0 + 1000);
    return { db, send };
  };
  // The longest lists a stored row can hold: 64 unit names of 32 characters, 256 upgrade names of 68. Intake took any name of
  // those shapes until it knew the game's own (`known-only.ts`), and rows are kept 180 days, so such a row is put as it was stored.
  const stored = (db: ReturnType<typeof openTestD1>) => db.raw.prepare('INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, tester, dev) VALUES (?, ?, 1, 1, ?, ?, NULL, 0)');
  const longUnits = Array.from({ length: 64 }, (_, i) => `u${String(i).padStart(31, '0')}`);
  const longTiers = Array.from({ length: 256 }, (_, i) => `${'t'.repeat(32)}.k${String(i).padStart(31, '0')}.9b`);

  it('its limits, literal', () => {
    expect(ACCOUNT_TEXT).toEqual({ unlocks: 600, tiers: 2_500 });
    expect(LIST_MAX.accounts).toBe(500);
  });

  it('the largest account a stored row holds: both counts are whole, and the first 600 and 2,500 characters of its lists are sent', async () => {
    const { db, send } = open();
    const event = base(1, T0, { type: 'account', reason: 'purchase', credits: 1, earned: 1, unlocks: longUnits, tiers: longTiers });
    expect(isTelemetryEvent(event)).toBe(true); // the shapes intake takes
    stored(db).run(id(1), T0, JSON.stringify(longUnits), JSON.stringify(longTiers));
    const rows = await stats.accounts(db, all);
    expect(rows).toHaveLength(1);
    expect([rows[0]?.unlocked, rows[0]?.upgrades]).toEqual([64, 256]);
    expect(rows[0]?.unlocks).toBe(JSON.stringify(longUnits).slice(0, 600));
    expect(rows[0]?.tiers).toBe(JSON.stringify(longTiers).slice(0, 2_500));
    expect([rows[0]?.unlocks.length, rows[0]?.tiers.length]).toEqual([600, 2_500]);
    // The same account sent today: none of these is a name the game has, so each is stored as an other. The counts are the same.
    await send([{ ...event, player: id(2), t: T0 + 1 }]);
    const [today] = await stats.accounts(db, all);
    const others = (n: number) => JSON.stringify(Array.from({ length: n }, () => '~other'));
    expect([today?.player, today?.unlocked, today?.upgrades]).toEqual(['00000000', 64, 256]);
    expect([today?.unlocks, today?.tiers]).toEqual([others(64), others(256)]);
    expect([others(64).length, others(256).length]).toEqual([577, 2_305]); // eight characters a name, a comma between: whole inside each cut
  });

  // The answer is largest when the text sent holds the most quotes, since each is two bytes in it: all 64 and all 256 names inside
  // the cuts, filling them exactly. 23 names of seven characters and 41 of six make 600; 195 of seven and 61 of six make 2,500.
  it('501 accounts whose lists fill the cuts with whole names, the most there can be: the answer is under 2 MB', async () => {
    const { db } = open();
    const units67 = Array.from({ length: 64 }, (_, i) => `u${String(i).padStart(i < 23 ? 6 : 5, '0')}`);
    const tiers67 = Array.from({ length: 256 }, (_, i) => (i < 195 ? `t.k${i.toString(36).padStart(2, '0')}.1` : `t.${i.toString(36).padStart(2, '0')}.1`));
    expect([JSON.stringify(units67).length, JSON.stringify(tiers67).length]).toEqual([600, 2_500]);
    const tester = 't'.repeat(32);
    expect(isTelemetryEvent(base(0, T0, { type: 'account', reason: 'purchase', credits: 100_000, earned: 100_000, unlocks: units67, tiers: tiers67, tester }))).toBe(true);
    const put = db.raw.prepare('INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, tester, dev) VALUES (?, ?, 100000, 100000, ?, ?, ?, 0)');
    for (let p = 0; p < 501; p++) put.run(id(p), T0 + p, JSON.stringify(units67), JSON.stringify(tiers67), tester);
    const rows = await stats.accounts(db, all);
    expect(rows).toHaveLength(501);
    expect([rows[0]?.unlocks, rows[500]?.tiers]).toEqual([JSON.stringify(units67), JSON.stringify(tiers67)]);
    expect([rows[0]?.unlocks.split('"').length, rows[0]?.tiers.split('"').length]).toEqual([129, 513]); // 128 and 512 quotes: every name whole
    const bytes = JSON.stringify(rows).length;
    expect(bytes).toBeLessThan(2_000_000);
    expect(bytes).toBeGreaterThan(1_960_000); // not vacuous: the text that fits is there
  });

  it('a list stored as bytes and not as text is no list: nothing of it is sent', async () => {
    const { db } = open();
    const put = db.raw.prepare('INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, tester, dev) VALUES (?, ?, 1, 1, ?, ?, NULL, 0)');
    put.run(id(1), T0, Buffer.from('["inf_squad"]'), Buffer.from('["inf_squad.armour.1"]'));
    put.run(id(2), T0 + 1, '["inf_squad"]', '["inf_squad.armour.1"]');
    const rows = await stats.accounts(db, all);
    expect(rows.map((r) => [r.unlocks, r.unlocked, r.tiers, r.upgrades])).toEqual([['["inf_squad"]', 1, '["inf_squad.armour.1"]', 1], ['', 0, '', 0]]);
  });

  it('every unit and every upgrade the game has fits whole: an account that holds them all is listed in full', async () => {
    const { db, send } = open();
    const unlocks = Object.values(units).filter((u) => u.faction === 'kdf').map((u) => u.id).sort();
    const tiers = Object.values(units).flatMap((u: { id: string; upgrades?: Record<string, unknown> }) => Object.keys(u.upgrades ?? {}).map((track) => `${u.id}.${track}.3b`)).sort();
    expect(unlocks.length).toBeGreaterThanOrEqual(32);
    expect(tiers.length).toBeGreaterThanOrEqual(80);
    const event = base(1, T0, { type: 'account', reason: 'purchase', credits: 1, earned: 1, unlocks, tiers });
    expect(isTelemetryEvent(event)).toBe(true);
    await send([event]);
    const [row] = await stats.accounts(db, all);
    expect(JSON.parse(row?.unlocks ?? '')).toEqual(unlocks); // the whole stored text: nothing was cut
    expect(JSON.parse(row?.tiers ?? '')).toEqual(tiers);
    expect([row?.unlocked, row?.upgrades]).toEqual([unlocks.length, tiers.length]);
  });

  it('text that is JSON but no list is not sent and counts nothing; a list is sent as it is, whatever it holds', async () => {
    const { db } = open();
    db.raw.exec(`INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, tester, dev) VALUES ('p1', ${T0}, 1, 1, '{"a":"b"}', '["a b",7,"ok.one.1"]', NULL, 0)`);
    const [row] = await stats.accounts(db, all);
    expect([row?.unlocks, row?.unlocked, row?.tiers, row?.upgrades]).toEqual(['', 0, '["a b",7,"ok.one.1"]', 3]);
  });
});

describe('routes', () => {
  it('both new routes are behind the login and answer JSON when signed in', async () => {
    const { env } = await seeded();
    const withPw: Env = { ...env, STATS_PASSWORD: 'correct horse battery staple' };
    for (const path of ['/stats/api/accounts', '/stats/api/loadouts']) {
      const anon = await stats.handleStats(new Request(`https://g.dev${path}`), withPw, T0);
      expect(anon.status).toBe(401);
      const cookie = (await sessionCookieHeader('correct horse battery staple', T0)).split(';')[0];
      const res = await stats.handleStats(new Request(`https://g.dev${path}`, { headers: { cookie } }), withPw, T0);
      expect(res.status).toBe(200);
      const body = (await res.json()) as unknown;
      // GH-2480: loadouts answers { missions }; accounts is still a list.
      expect(Array.isArray(path.endsWith('loadouts') ? (body as { missions: unknown }).missions : body)).toBe(true);
    }
  });
});
