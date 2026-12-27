/** GH-3004: what intake stores of the names an event sends. */
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { gpuFamily, isTelemetryEvent, type TelemetryEvent } from '@lions/data/telemetry';
import { CAMPAIGN_OBJECTIVES } from './campaign-objectives';
import { CAMPAIGN_ORDER } from './campaign-order';
import type { Env } from './d1';
import { handleIngest } from './ingest';
import { gpuFamilyOf, knownOnly } from './known-only';
import { causesOf, GPU_FAMILIES, gpuFamilySql, UNIT_IDS } from './known-names';
import { totalRun } from './stat-day';
import { accounts, loadouts, missions, type StatsFilter } from './stats';
import { openTestD1 } from './test-d1';

const T0 = Date.UTC(2026, 11, 20);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const M = 'beit_sahwan_breach'; // its objectives: survive_relief, evac_settlements
const ev = (extra: Record<string, unknown>): TelemetryEvent => {
  const e = { v: 1, player: id(1), session: id(2), build: '0.80.0', t: T0, ...extra };
  if (!isTelemetryEvent(e)) throw new Error(`intake would refuse ${JSON.stringify(e).slice(0, 200)}`);
  return e;
};
const start = (extra: Record<string, unknown> = {}) => ev({ type: 'mission_start', mission: M, replay: false, ...extra });
const end = (extra: Record<string, unknown> = {}) => ev({ type: 'mission_end', mission: M, result: 'defeat', tick: 100, roe: 50, fielded: 5, lost: 1, objectivesDone: 1, objectivesTotal: 2, ...extra });
const objective = (mission: string, name: string) => ev({ type: 'objective', mission, objective: name, objectiveType: 'hold', primary: true, status: 'failed', tick: 5 });
const account = (extra: Record<string, unknown>) => ev({ type: 'account', reason: 'purchase', credits: 1, earned: 1, unlocks: [], tiers: [], ...extra });
const all: StatsFilter = { since: 0, testersOnly: false, includeDev: false };

describe('a name the game does not have is stored as one other', () => {
  it('units: the counts of the ones the game has stay; the rest are one count, added up', () => {
    expect(knownOnly(start({ deployed: { inf_squad: 2, zz_a: 3, zz_b: 4 }, fromRoster: { zz_a: 1, mbt_lavi: 1 } }))).toEqual({ ...start(), deployed: { inf_squad: 2, '~other': 7 }, fromRoster: { mbt_lavi: 1, '~other': 1 } });
    expect(knownOnly(end({ bought: { zz_a: 100_000, zz_b: 100_000, ifv_namer: 1 } }))).toEqual({ ...end(), bought: { ifv_namer: 1, '~other': 100_000 } }); // held to the most intake takes of one
    expect(knownOnly(start({ deployed: { zz_a: 0 } }))).toEqual({ ...start(), deployed: { '~other': 0 } });
    expect(knownOnly(start({ deployed: { inf_squad: 2 } }))).toEqual(start({ deployed: { inf_squad: 2 } }));
    expect('fromRoster' in knownOnly(start({ deployed: { zz_a: 1 } }))).toBe(false);
  });

  it('a unit is any the game has, of either side', () => {
    const others = Object.values(units).filter((u) => u.faction !== 'kdf').map((u) => u.id);
    expect(others).toEqual(expect.arrayContaining(['sarim_rifles', 'civilians']));
    expect(others.length).toBe(Object.keys(units).length - 32);
    const sent = start({ deployed: Object.fromEntries(others.map((u, i) => [u, i])) });
    expect(knownOnly(sent)).toBe(sent);
    expect(knownOnly(account({ unlocks: ['sarim_rifles'], item: 'sarim_rifles' }))).toEqual(account({ unlocks: ['sarim_rifles'], item: 'sarim_rifles' }));
  });

  it('a loss cause: a plain one, or an objective of that mission; another is other', () => {
    for (const cause of ['force_destroyed', 'roe_collapse', 'withdrawn', 'objective:survive_relief', 'objective:evac_settlements']) expect(knownOnly(end({ cause }))).toEqual(end({ cause }));
    expect(knownOnly(end({ cause: 'objective:nope' }))).toEqual({ ...end(), cause: '~other' });
    expect(knownOnly(end({ cause: 'objective:work_up' }))).toEqual({ ...end(), cause: '~other' }); // the tutorial's, not this mission's
    expect(knownOnly(end({ mission: 'zz_none', cause: 'objective:survive_relief' }))).toEqual({ ...end({ mission: 'zz_none' }), cause: '~other' });
    expect(knownOnly(end())).toEqual(end());
    expect('cause' in knownOnly(end({ bought: { zz_a: 1 } }))).toBe(false);
    expect(knownOnly(end({ mission: 'zz_none', cause: 'withdrawn' }))).toEqual(end({ mission: 'zz_none', cause: 'withdrawn' }));
  });

  it('an objective: one of that mission; another is other', () => {
    expect(knownOnly(objective(M, 'survive_relief'))).toEqual(objective(M, 'survive_relief'));
    expect(knownOnly(objective(M, 'nope'))).toMatchObject({ mission: M, objective: '~other' });
    expect(knownOnly(objective(M, 'work_up'))).toMatchObject({ objective: '~other' });
    expect(knownOnly(objective('zz_none', 'survive_relief'))).toMatchObject({ mission: 'zz_none', objective: '~other' });
  });

  it('a mission named as something every object has is a mission the game does not have, and nothing fails', () => {
    for (const mission of ['constructor', 'tostring', '__proto__', 'hasownproperty', 'valueof']) {
      expect(knownOnly(objective(mission, 'length'))).toMatchObject({ mission, objective: '~other' });
      expect(knownOnly(end({ mission, cause: 'objective:length' }))).toMatchObject({ mission, cause: '~other' });
      expect(knownOnly(end({ mission, cause: 'roe_collapse' }))).toMatchObject({ mission, cause: 'roe_collapse' });
    }
    expect(knownOnly(start({ deployed: { constructor: 1, tostring: 2 } }))).toEqual({ ...start(), deployed: { '~other': 3 } });
  });

  const sample = (gpu?: string) => ev({ type: 'perf_sample', mission: M, units: 40, preset: 'high', backend: 'webgl2', frames: 600, p50: 8, p95: 14, p99: 20, ...(gpu === undefined ? {} : { gpu }) });
  // What a browser reports, and the family the game makes of it (`gpuFamily`), written out.
  const CARDS: readonly (readonly [reported: string, family: string])[] = [
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)', 'Apple M3'],
    ['Apple M12', 'Apple M12'],
    ['Apple A11 GPU', 'Apple A11'],
    ['Apple A8 GPU', 'Apple A8'],
    ['Apple GPU', 'Apple (other)'],
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'NVIDIA RTX 30-series'],
    ['NVIDIA GeForce RTX 9090', 'NVIDIA RTX 90-series'],
    ['GeForce GTX 1080 Ti', 'NVIDIA GTX 10-series'],
    ['Quadro P400', 'NVIDIA (other)'],
    ['AMD Radeon RX 580', 'AMD Radeon RX 5000-series'],
    ['AMD Radeon RX 3 series', 'AMD Radeon RX 3000-series'],
    ['AMD Radeon Pro 5500M', 'AMD (other)'],
    ['Intel(R) Arc(TM) A770', 'Intel Arc'],
    ['Intel(R) Iris(R) Xe Graphics', 'Intel Iris Xe'],
    ['Intel Iris Plus Graphics 640', 'Intel Iris'],
    ['Intel(R) UHD Graphics 630', 'Intel UHD'],
    ['Intel(R) HD Graphics 4000', 'Intel HD'],
    ['Intel GMA 950', 'Intel (other)'],
    ['Adreno (TM) 740', 'Qualcomm Adreno 7xx'],
    ['Adreno (TM) 330', 'Qualcomm Adreno 3xx'],
    ['Adreno', 'Qualcomm Adreno (other)'],
    ['Mali-G78', 'ARM Mali'],
    ['Google SwiftShader', 'Software (no GPU)'],
    ['PowerVR Rogue GE8320', 'Other'],
    ['', 'Unknown'],
  ];

  it('a graphics card: every family the game makes of what a browser reports is stored as it was sent', () => {
    for (const [reported, family] of CARDS) {
      expect(gpuFamily(reported), reported).toBe(family);
      const sent = sample(family);
      expect(knownOnly(sent), family).toBe(sent);
    }
    expect(knownOnly(sample())).toEqual(sample());
    expect('gpu' in knownOnly(sample())).toBe(false);
  });

  it('a graphics card is the same in each event that names one: a start-up report as a performance sample', () => {
    const boot = (gpu?: string) => ev({ type: 'boot', ttffMs: 900, backend: 'webgl2', preset: 'high', ...(gpu === undefined ? {} : { gpu }) });
    for (const [, family] of CARDS) {
      const sent = boot(family);
      expect(knownOnly(sent), family).toBe(sent);
    }
    expect(knownOnly(boot('Zz free text of 31 characters..'))).toEqual(boot('Other'));
    expect(knownOnly(boot('NVIDIA Quadro 9'))).toEqual(boot('NVIDIA (other)'));
    expect(knownOnly(boot())).toEqual(boot());
    expect('gpu' in knownOnly(boot())).toBe(false);
  });

  it('a graphics card: a name the game makes of no card is its maker\'s other, else Other', () => {
    for (const [sent, stored] of [
      ['Apple M100', 'Apple (other)'], ['Apple M3 Pro', 'Apple (other)'], ['Apple B3', 'Apple (other)'], ['Apple M', 'Apple (other)'], ['AppleX', 'Apple (other)'],
      ['NVIDIA Quadro 9', 'NVIDIA (other)'], ['NVIDIA RTX 30-series 2', 'NVIDIA (other)'], ['NVIDIA RTX 3-series', 'NVIDIA (other)'], ['NVIDIA GTX 100-series', 'NVIDIA (other)'],
      ['AMD Radeon RX 50000-series', 'AMD (other)'], ['AMD Radeon', 'AMD (other)'], ['Intel Arc 2', 'Intel (other)'], ['Intel', 'Intel (other)'],
      ['Qualcomm Adreno 99x', 'Qualcomm Adreno (other)'], ['Qualcomm Adreno', 'Qualcomm Adreno (other)'], ['Qualcomm', 'Other'],
      ['apple m3', 'Other'], ['Zz 9000', 'Other'], ['ARM Mali 2', 'Other'], ['Unknown 2', 'Other'], ['My NVIDIA card', 'Other'], ['A', 'Other'],
    ] as const) {
      expect(knownOnly(sample(sent)), sent).toEqual(sample(stored));
    }
  });

  it('the page reads the family intake stores as it read what was sent, and what is stored is stored the same again', () => {
    const db = openTestD1();
    const page = (gpu: string) => (db.raw.prepare(`SELECT ${gpuFamilySql('?1')} AS family`).get(gpu) as { family: string }).family;
    const sent = [...GPU_FAMILIES, ...CARDS.map(([, family]) => family), 'Apple M100', 'Apple', 'AppleX', 'NVIDIA', 'NVIDIA GTX 9-series', 'AMD Radeon', 'Intel Arc 2', 'Qualcomm Adreno', 'Qualcomm Adreno 99x', 'Qualcomm', 'ARM Mali 2', 'Zz', 'other', 'Other 2', 'apple m3', 'A', 'Unknown 2', 'My NVIDIA card', 'Zz Apple M3', 'Intel'];
    expect(sent.length).toBeGreaterThan(80);
    for (const gpu of sent) {
      const stored = gpuFamilyOf(gpu);
      expect(page(stored), gpu).toBe(page(gpu));
      expect(gpuFamilyOf(stored), gpu).toBe(stored);
    }
    for (const family of GPU_FAMILIES) expect(gpuFamilyOf(family)).toBe(family); // every family the page lists is one intake keeps
  });

  it('an account: the units and upgrades the game has stay; each of the rest is an other in its place, so a list keeps its count; the item bought likewise', () => {
    expect(knownOnly(account({ unlocks: ['inf_squad', 'zz_a', 'mbt_lavi', 'zz_b'], tiers: ['inf_squad.armour.1', 'zz_a.armour.1', 'inf_squad.zz.2', 'mbt_lavi.firepower.3b'] }))).toEqual({ ...account({}), unlocks: ['inf_squad', '~other', 'mbt_lavi', '~other'], tiers: ['inf_squad.armour.1', '~other', '~other', 'mbt_lavi.firepower.3b'] });
    expect(knownOnly(account({ item: 'inf_squad.armour.1', price: 5 }))).toEqual(account({ item: 'inf_squad.armour.1', price: 5 }));
    expect(knownOnly(account({ item: 'mbt_lavi', price: 5 }))).toEqual(account({ item: 'mbt_lavi', price: 5 }));
    expect(knownOnly(account({ item: 'zz_a', price: 5 }))).toEqual({ ...account({ price: 5 }), item: '~other' });
    expect(knownOnly(account({ item: 'inf_squad.zz.1', price: 5 }))).toEqual({ ...account({ price: 5 }), item: '~other' });
    expect('item' in knownOnly(account({}))).toBe(false);
  });
});

describe('what the game sends is stored as it was sent', () => {
  it('every unit, every cause and objective of every mission, every family, every upgrade: nothing is changed, and the event is the same one', () => {
    const everyUnit = Object.fromEntries(Object.keys(units).sort().map((u, i) => [u, i]));
    expect(Object.keys(everyUnit)).toEqual(expect.arrayContaining([...UNIT_IDS]));
    const pairs = Object.values(units).flatMap((u: { id: string; upgrades?: Record<string, unknown> }) => Object.keys(u.upgrades ?? {}).map((track) => `${u.id}.${track}`));
    expect([UNIT_IDS.length >= 32, pairs.length >= 80, CAMPAIGN_ORDER.length >= 49]).toEqual([true, true, true]);
    const sent: TelemetryEvent[] = [
      start({ deployed: everyUnit, fromRoster: everyUnit }),
      end({ bought: everyUnit }),
      ...CAMPAIGN_ORDER.flatMap((mission) => [...causesOf(mission).map((cause) => end({ mission, cause })), ...(CAMPAIGN_OBJECTIVES[mission] ?? []).map((o) => objective(mission, o))]),
      ...GPU_FAMILIES.map((gpu) => ev({ type: 'perf_sample', mission: M, units: 40, preset: 'high', backend: 'webgl2', frames: 600, p50: 8, p95: 14, p99: 20, gpu })),
      account({ unlocks: [...UNIT_IDS].sort(), tiers: pairs.flatMap((p) => [`${p}.1`, `${p}.9b`]).sort().slice(0, 256) }),
      ...pairs.map((p) => account({ item: `${p}.3a`, price: 1 })),
      ev({ type: 'heartbeat', mission: 'zz_any_map', tick: 1 }), // a mission is left as it is: free play and versus have their own
      ev({ type: 'client_error', name: 'E', message: 'm', hash: '0000000a' }),
    ];
    expect(sent.length).toBeGreaterThan(500);
    for (const e of sent) {
      const stored = knownOnly(e);
      expect(stored).toBe(e);
    }
  });

  it('an other is intake\'s own word: no sender can send one, in any of the places intake writes it', () => {
    const tilde = { v: 1, player: id(1), session: id(2), build: '0.80.0', t: T0 };
    for (const sent of [
      { ...tilde, type: 'mission_start', mission: M, replay: false, deployed: { '~other': 1 } },
      { ...tilde, type: 'mission_end', mission: M, result: 'defeat', tick: 100, roe: 50, fielded: 5, lost: 1, objectivesDone: 1, objectivesTotal: 2, cause: '~other' },
      { ...tilde, type: 'mission_end', mission: M, result: 'defeat', tick: 100, roe: 50, fielded: 5, lost: 1, objectivesDone: 1, objectivesTotal: 2, bought: { '~other': 1 } },
      { ...tilde, type: 'objective', mission: M, objective: '~other', objectiveType: 'hold', primary: true, status: 'failed', tick: 5 },
      { ...tilde, type: 'account', reason: 'purchase', credits: 1, earned: 1, unlocks: ['~other'], tiers: [] },
      { ...tilde, type: 'account', reason: 'purchase', credits: 1, earned: 1, unlocks: [], tiers: ['~other'] },
      { ...tilde, type: 'account', reason: 'purchase', credits: 1, earned: 1, unlocks: [], tiers: [], item: '~other', price: 1 },
    ]) {
      expect(isTelemetryEvent(sent), JSON.stringify(sent).slice(90, 200)).toBe(false);
    }
  });

  it('what is stored is stored the same again', () => {
    for (const e of [start({ deployed: { inf_squad: 2, zz_a: 3 } }), end({ cause: 'objective:nope', bought: { zz_a: 1 } }), objective(M, 'nope'), account({ unlocks: ['zz_a'], tiers: ['zz_a.b.1'], item: 'zz_a' })]) {
      expect(knownOnly(knownOnly(e))).toEqual(knownOnly(e));
    }
  });
});

describe('through intake', () => {
  const open = () => {
    const db = openTestD1();
    const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
    const send = (events: unknown[]) => handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body: JSON.stringify({ events }) }), env, T0 + 1000);
    return { db, send };
  };
  const forged = [
    start({ deployed: { inf_squad: 2, sarim_rifles: 4, zz_forged_unit: 5, zz_forged_too: 1 } }),
    end({ cause: 'objective:zz_forged_cause', bought: { zz_forged_unit: 1 }, orders: { move: 3 } }),
    objective(M, 'zz_forged_objective'),
    ev({ type: 'perf_sample', mission: M, units: 40, preset: 'high', backend: 'webgl2', frames: 600, p50: 8, p95: 14, p99: 20, gpu: 'Zz forged card' }),
    account({ unlocks: ['zz_forged_unit'], tiers: ['zz_forged_unit.zz_forged_track.1'], item: 'zz_forged_unit' }),
    ev({ type: 'heartbeat', mission: M, tick: 1 }),
    ev({ type: 'boot', ttffMs: 900, backend: 'webgl2', preset: 'high', gpu: 'Zz forged card' }),
  ];

  it('no event and no request is lost over a name: all seven are stored, and none of the names', async () => {
    const { db, send } = open();
    await send(forged);
    const rows = db.raw.prepare('SELECT events FROM event_batch').all() as { events: string }[];
    expect(rows).toHaveLength(1);
    const stored = JSON.parse(rows[0]?.events ?? '[]') as { type: string }[];
    expect(stored.map((e) => e.type)).toEqual(['mission_start', 'mission_end', 'objective', 'perf_sample', 'account', 'heartbeat', 'boot']);
    expect(rows[0]?.events).not.toContain('forged');
    expect(stored).toEqual(forged.map(knownOnly));
    const kept = db.raw.prepare('SELECT unlocks, tiers FROM accounts').all() as { unlocks: string; tiers: string }[];
    expect(kept).toEqual([{ unlocks: '["~other"]', tiers: '["~other"]' }]);
  });

  it('the page counts them as it did: one other cause, one other objective, and other units', async () => {
    const { db, send } = open();
    await send(forged);
    expect((await missions(db, all)).find((m) => m.mission === M)).toMatchObject({ attempts: 1, topCause: null, otherCauses: 1, mostFailedObjective: null, otherObjectives: 1 });
    const units = async () => (await loadouts(db, all)).missions.find((m) => m.mission === M)?.units;
    const counted = [
      { unit: 'inf_squad', deployed: 2, fromRoster: 0, bought: 0 },
      { unit: 'other', deployed: 2, fromRoster: 0, bought: 1 }, // the other side's unit, and one name for the two the game does not have
    ];
    expect(await units()).toEqual(counted);
    // And the same once the hourly pass has put them in the day's totals.
    expect(await totalRun(db)).toMatchObject({ requests: 1, more: false });
    expect(db.raw.prepare("SELECT COUNT(*) AS n FROM stat_day WHERE totals LIKE '%~other%'").get()).toEqual({ n: 3 });
    expect((await missions(db, all)).find((m) => m.mission === M)).toMatchObject({ attempts: 1, topCause: null, otherCauses: 1, mostFailedObjective: null, otherObjectives: 1 });
    expect(await units()).toEqual(counted);
  });

  it('a unit named as what every object has, written as JSON: counted with the others, and the event is stored', async () => {
    const { db } = open();
    const body = JSON.stringify({ events: [start({ deployed: { inf_squad: 2, zz_a: 1 } })] }).replace('"zz_a":1', '"__proto__":4,"constructor":3');
    expect(body).toContain('"deployed":{"inf_squad":2,"__proto__":4,"constructor":3}');
    await handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body }), { DB: db, ASSETS: { fetch: async () => new Response('') } }, T0 + 1000);
    const rows = db.raw.prepare('SELECT events FROM event_batch').all() as { events: string }[];
    expect(rows.map((r) => r.events)).toHaveLength(1);
    expect(rows[0]?.events).toContain('"deployed":{"inf_squad":2,"~other":7}');
  });

  it('the accounts list is sent the others in their places: the count of a list is the count that was sent', async () => {
    const { db, send } = open();
    await send([account({ unlocks: ['inf_squad', 'zz_a', 'zz_b'], tiers: ['zz_a.b.1'] })]);
    expect(await accounts(db, all)).toMatchObject([{ unlocks: '["inf_squad","~other","~other"]', unlocked: 3, tiers: '["~other"]', upgrades: 1 }]);
  });
});
