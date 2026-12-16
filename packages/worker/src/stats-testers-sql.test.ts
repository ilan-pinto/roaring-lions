// GH-2478: /stats/api/testers reads furthest-won from a query grouped by tester and mission and filtered to the campaign
// list in SQL, so the rows it returns are bounded by testers x campaign missions, not by every progress event ever sent.
// The answer is unchanged, on literal players and events with literal expected values.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { testers, type StatsFilter } from './stats';
import { recorded, seedEvents, type Ev } from './stats-reads.test-helper';
import type { D1Like } from './d1';

const T0 = Date.UTC(2026, 8, 20);
const all: StatsFilter = { since: 0, testersOnly: false, includeDev: false };
const progress = (tester: string, mission: string, t: number): Ev => ({ type: 'campaign_progress', player: `p-${tester}`, tester, mission, t });

// The campaign's order starts: beit_sahwan_0_tutorial, beit_sahwan_breach, beit_sahwan_1_recon, beit_sahwan_2_foothold.
const EVENTS: Ev[] = [
  // ari: wins recon, then foothold, then replays recon (later, and four times over): furthest is foothold.
  progress('ari', 'beit_sahwan_1_recon', T0),
  progress('ari', 'beit_sahwan_2_foothold', T0 + 1),
  ...[2, 3, 4, 5].map((i) => progress('ari', 'beit_sahwan_1_recon', T0 + i)),
  // bea: a mission id no campaign has (it sorts after every real one) and the tutorial: furthest is the tutorial.
  progress('bea', 'zz_forged_mission', T0 + 6),
  progress('bea', 'beit_sahwan_0_tutorial', T0 + 7),
  // cam: only the forged id: no furthest.
  progress('cam', 'zz_forged_mission', T0 + 8),
  // Not a tester: never read.
  { type: 'campaign_progress', player: 'p-anon', mission: 'beit_sahwan_2_foothold', t: T0 + 9 },
];

function seeded(): D1Like {
  const db = seedEvents(EVENTS) as D1Like & { raw: { prepare(sql: string): { run(...a: unknown[]): unknown } } };
  const ins = db.raw.prepare('INSERT INTO players (player, first_seen, last_seen, seconds_played, missions_won, tester) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run('p-ari', T0, T0 + 100, 3600, 2, 'ari');
  ins.run('p-bea', T0, T0 + 200, 1800, 1, 'bea');
  ins.run('p-cam', T0, T0 + 50, 0, 0, 'cam');
  return db;
}

describe('testers (GH-2478)', () => {
  it('furthest won: the campaign-highest mission, a later replay of an earlier one and a forged id changing nothing', async () => {
    expect(await testers(seeded(), all)).toEqual([
      { tester: 'bea', missionsWon: 1, hours: 0.5, lastSeen: T0 + 200, furthestWon: 'beit_sahwan_0_tutorial' },
      { tester: 'ari', missionsWon: 2, hours: 1, lastSeen: T0 + 100, furthestWon: 'beit_sahwan_2_foothold' },
      { tester: 'cam', missionsWon: 0, hours: 0, lastSeen: T0 + 50, furthestWon: null },
    ]);
  });

  it('two statements; the progress read returns one row per (tester, campaign mission): ari recon, ari foothold, bea tutorial', async () => {
    const r = recorded(seeded());
    await testers(r.db, all);
    expect(r.reads.length).toBe(2);
    const read = r.reads.find((x) => x.sql.includes('campaign_progress'));
    expect(read?.rows).toBe(3);
  });

  it('the SQL filter keeps every campaign mission: progress on each of the 49 returns 49 rows, the last of them furthest', async () => {
    // The list from the data file itself, read here, not from the code under test.
    const world = JSON.parse(readFileSync(new URL('../../../data/campaign/world.json', import.meta.url), 'utf8')) as {
      regions: { towns: { missions: string[] }[] }[];
    };
    const every = ['beit_sahwan_0_tutorial', ...world.regions.flatMap((r) => r.towns.flatMap((t) => t.missions))];
    expect(every.length).toBe(49);
    const db = seedEvents(every.map((m, i) => progress('dee', m, T0 + i))) as D1Like & {
      raw: { prepare(sql: string): { run(...a: unknown[]): unknown } };
    };
    db.raw.prepare('INSERT INTO players (player, first_seen, last_seen, seconds_played, missions_won, tester) VALUES (?, ?, ?, ?, ?, ?)').run('p-dee', T0, T0 + 1, 0, 49, 'dee');
    const r = recorded(db);
    const [dee] = await testers(r.db, all);
    expect(dee?.furthestWon).toBe('wadi_halam_5_depot');
    expect(r.reads.find((x) => x.sql.includes('campaign_progress'))?.rows).toBe(49);
  });
});
