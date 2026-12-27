// GH-2480, GH-3004: /stats/api/loadouts adds up the mission_start/mission_end payloads of campaign missions in SQL. Literal events,
// literal expected values.
import { describe, expect, it } from 'vitest';
import { loadouts, type StatsFilter } from './stats';
import { STATS_HTML } from './stats-page';
import { recorded, seedEvents, type Ev } from './stats-reads.test-helper';

const T0 = Date.UTC(2026, 8, 20);
const all: StatsFilter = { since: 0, testersOnly: false, includeDev: false };
const B = 'beit_sahwan_breach';
const R = 'beit_sahwan_1_recon';
const start = (t: number, mission: string, payload: Record<string, unknown> = {}): Ev => ({ type: 'mission_start', player: 'p', mission, t, payload });
const end = (t: number, mission: string, payload: Record<string, unknown> = {}): Ev => ({ type: 'mission_end', player: 'p', mission, t, payload });

// Breach: three runs, two of a new client (deployed / fromRoster at the start, bought / orders at the end), one old.
// Recon: one old-client run. A forged mission id with a loadout: never folded.
const BELOW: Ev[] = [
  start(T0, B, { deployed: { inf_squad: 4, mbt_lavi: 1 }, fromRoster: { inf_squad: 2 } }),
  end(T0 + 1, B, { bought: { inf_squad: 1 }, orders: { move: 10, halt: 2 } }),
  start(T0 + 2, B, { deployed: { inf_squad: 2 } }),
  end(T0 + 3, B, { bought: { inf_squad: 1 }, orders: { move: 20 } }),
  start(T0 + 4, B),
  end(T0 + 5, B),
  start(T0 + 6, R),
  start(T0 + 7, 'zz_forged', { deployed: { inf_squad: 99 } }),
  end(T0 + 8, 'zz_forged', { orders: { move: 99 } }),
];

describe('loadouts (GH-2480)', () => {
  it('the means of the runs that carry the fields, in campaign order, no forged mission', async () => {
    expect(await loadouts(seedEvents(BELOW), all)).toEqual({
      missions: [
        {
          mission: B,
          runs: 3,
          loadoutRuns: 2,
          endedRuns: 2,
          units: [
            { unit: 'inf_squad', deployed: 3, fromRoster: 1, bought: 1 },
            { unit: 'mbt_lavi', deployed: 0.5, fromRoster: 0, bought: 0 },
          ],
          orders: { move: 15, halt: 1 },
        },
        { mission: R, runs: 1, loadoutRuns: 0, endedRuns: 0, units: [], orders: {} },
      ],
    });
  });

  it('one read of events, returning a row a mission a kind, after the check for stored daily totals (GH-3004)', async () => {
    const r = recorded(seedEvents(BELOW));
    await loadouts(r.db, all);
    expect(r.reads.length).toBe(2);
    expect(r.reads[0]?.sql).toContain('FROM stat_cursor');
    expect(r.reads[1]?.rows).toBe(3); // breach's starts and ends, recon's start
  });

  it('the page reads the list inside the answer', () => {
    expect(STATS_HTML).toContain("getOr('loadouts',{missions:[]})");
    expect(STATS_HTML).not.toContain('20,000');
    // Both tables read the list inside the answer, not the answer itself.
    expect(STATS_HTML).toContain('for(const m of loads.missions){');
    expect(STATS_HTML).toContain("table($('loadout-orders'),['Mission',...VERBS],loads.missions.map(");
  });
});
