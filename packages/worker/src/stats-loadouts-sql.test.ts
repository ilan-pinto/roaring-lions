// GH-2480: /stats/api/loadouts folds at most a capped, newest-first set of mission_start/mission_end payloads of campaign
// missions, and says when it capped, the way field health does. Literal events, literal expected values.
import { describe, expect, it } from 'vitest';
import { loadouts, LOADOUT_ROW_CAP, type StatsFilter } from './stats';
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
  it('below the cap: the means of the runs that carry the fields, in campaign order, no forged mission, not capped', async () => {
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
      capped: false,
    });
  });

  it('at a cap of 4 of 5 rows: the NEWEST four are folded and the answer says it capped', async () => {
    const five: Ev[] = [
      start(T0, B, { deployed: { inf_squad: 1 } }), // the oldest: dropped
      end(T0 + 1, B, { orders: { move: 1 } }),
      start(T0 + 2, B, { deployed: { inf_squad: 3 } }),
      end(T0 + 3, B, { orders: { move: 3 } }),
      start(T0 + 4, B, { deployed: { inf_squad: 5 } }),
    ];
    // Kept: starts of 3 and 5 (deployed (3 + 5) / 2 = 4), ends of 1 and 3 (move (1 + 3) / 2 = 2).
    expect(await loadouts(seedEvents(five), all, 4)).toEqual({
      missions: [{ mission: B, runs: 2, loadoutRuns: 2, endedRuns: 2, units: [{ unit: 'inf_squad', deployed: 4, fromRoster: 0, bought: 0 }], orders: { move: 2 } }],
      capped: true,
    });
  });

  it('a forged mission never takes a place under the cap: at a cap of 1 the newest CAMPAIGN row is folded (recon\'s start)', async () => {
    expect(await loadouts(seedEvents(BELOW), all, 1)).toEqual({
      missions: [{ mission: R, runs: 1, loadoutRuns: 0, endedRuns: 0, units: [], orders: {} }],
      capped: true,
    });
  });

  it('one statement, returning at most the cap; the cap is field health\'s', async () => {
    expect(LOADOUT_ROW_CAP).toBe(20_000);
    const r = recorded(seedEvents(BELOW));
    await loadouts(r.db, all, 3);
    expect(r.reads.length).toBe(1);
    expect(r.reads[0]?.rows).toBe(3);
  });

  it('called without a cap, the read is limited at 20,000 rows', async () => {
    const bound: unknown[][] = [];
    const stub = {
      prepare: () => ({
        bind(...args: unknown[]) {
          bound.push(args);
          return { all: async () => ({ results: [] }) };
        },
      }),
    } as unknown as Parameters<typeof loadouts>[0];
    expect(await loadouts(stub, all)).toEqual({ missions: [], capped: false });
    expect(bound.length).toBe(1);
    expect(bound[0]?.at(-1)).toBe(20_000);
  });

  it('the page shows a muted note when the answer capped, naming the cap', () => {
    expect(STATS_HTML).toContain('<p class="muted" id="loadout-capped" hidden>Showing the newest 20,000 mission starts and ends.</p>');
    expect(STATS_HTML).toContain("$('loadout-capped').hidden=!loads.capped;");
    expect(STATS_HTML).toContain("getOr('loadouts',{missions:[],capped:false})");
    // Both tables read the list inside the answer, not the answer itself.
    expect(STATS_HTML).toContain('for(const m of loads.missions){');
    expect(STATS_HTML).toContain("table($('loadout-orders'),['Mission',...VERBS],loads.missions.map(");
  });
});
