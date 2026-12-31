// The scripted plans in `plans/` are shared, not copied (GH-830).
//
// `wh_pacing.ts` once held a hand copy of the Wadi Halam plans. It drifted behind `playtest.ts` (it missed
// GH-421's 140 s screen order) and read Wadi Halam IV as a DEFEAT where `pnpm playtest` wins it, with
// nothing to say so but a banner. Neither `playtest.ts` nor `wh_pacing.ts` can be imported (each runs its
// whole script at import), so the guard has two halves, and a copy that drifts breaks at least one:
//
//   1. SOURCE. Each consumer takes its plan from `plans/` by name, and none keeps a local keyed table of
//      plan closures. This is what stops a copy being pasted back in.
//   2. BEHAVIOUR. `wh_pacing.ts` is run in a child process and its seed-424242 "xcheck" lines are held
//      against the same chain run through `playtest-run.ts`'s `run()`, the instrument `pnpm playtest`
//      uses: same plans, so the result, minutes, ROE, stars and credits must agree. This is what catches a
//      harness that has drifted, or a plan wrapped on the way in.
//
// Falsification (run when this was written, see the commit message): a one-line divergence in
// `wh_pacing.ts` turns the source half red, and a one-line change to its xcheck seed turns the behaviour
// half red with the source half still green.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fx, type LedgerData, type MissionRuntime, type Sim } from '@lions/sim';
import type { Plan } from '../playtest-run';
import { ROOT } from '../../map_visibility';
import { missionCredits, run, runLog, tapMissionEvents } from '../playtest-run';
import { firstLightPlan } from './beit_sahwan';
import { EIN_QASAB_CHAIN, EIN_QASAB_PLANS, eq1Plan, eq2Plan, eq3Plan, eqSensible } from './ein_qasab';
import { telMarum3ArmourPlan, telMarum3FootPlan, telMarum3NoSpendPlan, telMarum3Plan } from './tel_marum';
import {
  WADI_HALAM_CHAIN,
  WADI_HALAM_PLANS,
  wadiHalam1Plan,
  wadiHalam2Plan,
  wadiHalam3Plan,
  wadiHalam4Plan,
  wadiHalam5Plan,
} from './wadi_halam';

const BACKTEST = join(ROOT, 'tools/src/backtest');
const source = (rel: string): string => readFileSync(join(BACKTEST, rel), 'utf8');

describe('the shared plans: source', () => {
  it('the Wadi Halam table is the five exports, in chain order', () => {
    const named = [wadiHalam1Plan, wadiHalam2Plan, wadiHalam3Plan, wadiHalam4Plan, wadiHalam5Plan];
    expect(WADI_HALAM_CHAIN.map((id) => WADI_HALAM_PLANS[id])).toEqual(named);
    WADI_HALAM_CHAIN.forEach((id, k) => expect(WADI_HALAM_PLANS[id], id).toBe(named[k]));
  });

  it('playtest.ts runs every shared plan by name', () => {
    const src = source('playtest.ts');
    WADI_HALAM_CHAIN.forEach((id, k) => {
      expect(src, id).toMatch(new RegExp(`run\\(\\s*'${id}',\\s*wadiHalam${k + 1}Plan\\b`));
    });
    expect(src).toMatch(/run\(\s*'beit_sahwan_breach',\s*firstLightPlan\b/);
    expect(src).toMatch(/run\(\s*'tel_marum_3_clearance',\s*telMarum3Plan\b/);
    // GH-1387 D-4: the standing no-spend check, on every sweep seed, expecting a loss.
    expect(src).toMatch(/passiveAcrossSeeds\('tel_marum_3_clearance', '[^']*no-spend[^']*', 'lost', \{\}, SWEEP_SEEDS, 'nospend_tel_marum_3'\)/);
    expect(src).toMatch(/from '\.\/plans\/wadi_halam'/);
  });

  it('wh_pacing.ts runs the Wadi Halam plans from plans/ and keeps no table of its own', () => {
    const src = source('wh_pacing.ts');
    expect(src).toMatch(/from '\.\/plans\/wadi_halam'/);
    expect(src).toMatch(/const OPTIMAL[^=]*= WADI_HALAM_PLANS;/);
    expect(src).toMatch(/const CHAIN = WADI_HALAM_CHAIN;/);
    // A pasted copy is a table keyed by mission id whose values are plan closures.
    expect(src).not.toMatch(/wadi_halam_\d_[a-z]+:\s*\(sim/);
  });

  it('fl_ladder.ts and enemy-production-probe.ts run the shared First Light and Tel Marum III plans', () => {
    expect(source('fl_ladder.ts')).toMatch(/firstLightPlan\(sim, rt, ids, at\)/);
    expect(source('fl_ladder.ts')).toMatch(/from '\.\/plans\/beit_sahwan'/);
    expect(source('enemy-production-probe.ts')).toMatch(/telMarum3Plan\(sim, rt, ids,/);
    expect(source('enemy-production-probe.ts')).toMatch(/from '\.\/plans\/tel_marum'/);
    expect(readFileSync(join(ROOT, 'tools/src/first_light_clock.test.ts'), 'utf8')).toMatch(/firstLightPlan\(sim, runtime, ids,/);
  });

  it('saddle-price.ts composes the shared armour and mortar half and keeps no copy of it', () => {
    const src = source('saddle-price.ts');
    expect(src).toMatch(/from '\.\/plans\/tel_marum'/);
    expect(src).toMatch(/telMarum3ArmourPlan\(sim, rt, ids, at\)/);
    // A pasted copy names the armour and mortar units, or carries the half's waypoints. The foot's
    // own variants (units 'inf_squad'/'at_team', waypoints (27,19), (33,17), (33,11), (10,14)) stay.
    for (const unit of ['mbt_lavi', 'ifv_namer', 'apc_eitan', 'mortar_team']) expect(src, unit).not.toContain(`'${unit}'`);
    for (const wp of ['M(28, 19)', 'M(26, 19)', 'M(33, 16)', 'M(33, 14)', 'M(28, 6)', 'M(29, 36)']) expect(src, wp).not.toContain(wp);
  });

  it('the plans are plain functions (a plan that is not callable would be a stub)', () => {
    for (const p of [firstLightPlan, telMarum3Plan, ...Object.values(WADI_HALAM_PLANS)]) expect(typeof p).toBe('function');
  });
});

/** What a plan orders up to `until` seconds: every `queueCommand`, in the order the runner would issue it (by tick, then registration). */
function commandsOf(until: number, ...plans: Plan[]): { orders: string[]; builds: string[] } {
  const ID: Record<string, number[]> = {
    apc_eitan: [4, 5], inf_squad: [6, 7], at_team: [8], mortar_team: [9], recon_drone: [10], inf_medic_squad: [11], heli_yanshuf: [12],
  };
  const timed = new Map<number, (() => void)[]>();
  const orders: string[] = [];
  const builds: string[] = [];
  let now = -1;
  const sim = {
    state: { posY: new Array<number>(32).fill(44 * 65536) },
    queueCommand: (c: { kind: string; ids: number[]; x: number; y: number }) =>
      orders.push(`${now} ${c.kind} [${c.ids.join(',')}] ${fx.toNumber(c.x)},${fx.toNumber(c.y)}`),
  } as unknown as Sim;
  const rt = {
    requestBuild: (u: string) => (builds.push(`${now} ${u}`), true),
    requestSupport: () => true,
    requestConstruct: () => true,
  } as unknown as MissionRuntime;
  const ids = (t: string): number[] => ID[t] ?? [];
  const at = (t: number, fn: () => void): void => void (timed.get(t)?.push(fn) ?? timed.set(t, [fn]));
  for (const p of plans) p(sim, rt, ids, at);
  for (const t of [...timed.keys()].filter((k) => k <= until).sort((a, b) => a - b)) {
    now = t;
    for (const fn of timed.get(t) ?? []) fn();
  }
  return { orders, builds };
}

describe('the shared plans: Tel Marum III (the purse trial, GH-1387)', () => {
  // Literals, not read back from the plans (an oracle that imported its answer could not fail).
  const ARMOUR_2 = ['2 move [4,5] 28,19', '2 move [9] 30,19', '2 move [10] 33,16'];
  const FOOT_2 = ['2 move [6,7,8] 26,19', '2 move [11] 27,20'];

  it('the spend plan stages the column, then the foot, at tick 2, and buys infantry, a mortar, an Eitan in rotation', () => {
    const { orders, builds } = commandsOf(6, telMarum3Plan);
    expect(orders).toEqual([...ARMOUR_2, ...FOOT_2]);
    // One purchase a 2 s tick, each taken when the build is accepted.
    expect(builds).toEqual(['2 inf_squad', '4 mortar_team', '6 apc_eitan']);
  });

  it('the armour half is what saddle-price composes: the column and the mortar, no foot and no purchase', () => {
    const { orders, builds } = commandsOf(2, telMarum3ArmourPlan);
    expect(orders).toEqual(ARMOUR_2);
    expect(builds).toEqual([]);
    expect(commandsOf(2, telMarum3FootPlan).orders).toEqual(FOOT_2);
  });

  it('the no-spend arm gives the spend plan\'s orders, to the order, and every purchase is refused', () => {
    const spend = commandsOf(840, telMarum3Plan);
    // `requestBuild` on the stand-in is replaced by the refusal on the runtime INSTANCE: the same plan asks, and is told no.
    const noSpend = commandsOf(29, telMarum3NoSpendPlan);
    expect(noSpend.orders).toEqual(spend.orders.filter((o) => Number(o.split(' ')[0]) <= 29));
    expect(noSpend.builds).toEqual([]);
    expect(spend.builds.length).toBeGreaterThan(0);
  });

  it('the no-spend arm checks at 30 s that its refusal refused something, and throws if it did not', () => {
    const arm = (): ((() => void)[]) => {
      const timed = new Map<number, (() => void)[]>();
      const rt = { requestBuild: () => true, requestSupport: () => true, requestConstruct: () => true } as unknown as MissionRuntime;
      telMarum3NoSpendPlan({ state: { posY: [] }, queueCommand: () => {} } as unknown as Sim, rt, () => [], (t, fn) => void (timed.get(t)?.push(fn) ?? timed.set(t, [fn])));
      return timed.get(30) ?? [];
    };
    // Whole tick 30 (the buy asked for at 30 s, then the guard): the buy was refused, so the guard is quiet.
    expect(() => arm().forEach((fn) => fn())).not.toThrow();
    // The guard alone, with nothing asked and so nothing refused: it fires. (A refusal that refused nothing is the mutation it catches.)
    const only = arm();
    expect(() => only[only.length - 1]()).toThrow(/refused no spend/);
  });
});

describe('the shared plans: behaviour', () => {
  it("wh_pacing.ts's optimal rung reads what playtest-run reads at seed 424242, mission for mission", { timeout: 180_000 }, () => {
    // The instrument `pnpm playtest` uses, down the same chain: each mission on the ledger the last produced.
    // Not the seed-424242 default by accident: `PT_SEED` unset is 424242.
    expect(process.env.PT_SEED).toBeUndefined();
    const expected: string[] = [];
    let ledger: LedgerData = {};
    for (const id of WADI_HALAM_CHAIN) {
      ledger = run(id, WADI_HALAM_PLANS[id], ledger);
      const r = runLog[runLog.length - 1];
      expect(r.result, `${id} (a Wadi Halam plan lost: the comparison below would be of two defeats)`).toBe('victory');
      expected.push(`xcheck ${id}: ${r.result.toUpperCase()} in ${r.minutes.toFixed(1)} min, ROE ${r.roe}, stars ${r.stars}, credits ${missionCredits.get(id)}`);
    }
    expect(expected).toHaveLength(5);

    // wh_pacing.ts in a child (it runs its whole ladder at import), one seed: its xcheck lines come first.
    const tsx = join(ROOT, 'tools/node_modules/.bin/tsx');
    const child = spawnSync(tsx, [join(BACKTEST, 'wh_pacing.ts'), '1'], { cwd: join(ROOT, 'tools'), encoding: 'utf8', timeout: 150_000 });
    expect(child.status, child.stderr).toBe(0);
    const got = child.stdout
      .split('\n')
      .filter((l) => l.startsWith('xcheck '))
      .map((l) => l.replace(/, objectives .*$/, ''));
    expect(got).toEqual(expected);
  });
});

describe('the shared plans: Ein Qasab', () => {
  it('the table is the three exports, in chain order, and plain functions', () => {
    expect([...EIN_QASAB_CHAIN]).toEqual(['ein_qasab_1_recon', 'ein_qasab_2_foothold', 'ein_qasab_3_buildup']);
    EIN_QASAB_CHAIN.forEach((id, k) => expect(EIN_QASAB_PLANS[id], id).toBe([eq1Plan, eq2Plan, eq3Plan][k]));
    for (const p of Object.values(EIN_QASAB_PLANS)) expect(typeof p).toBe('function');
  });

  it('playtest.ts runs each by name, on the ledger the last produced, and eq_ladder.ts keeps no copy', () => {
    const src = source('playtest.ts');
    expect(src).toMatch(/run\('ein_qasab_1_recon', EIN_QASAB_PLANS\.ein_qasab_1_recon, wh3,/);
    expect(src).toMatch(/run\('ein_qasab_2_foothold', EIN_QASAB_PLANS\.ein_qasab_2_foothold, eq1,/);
    expect(src).toMatch(/run\('ein_qasab_3_buildup', EIN_QASAB_PLANS\.ein_qasab_3_buildup, eq2,/);
    expect(src).toMatch(/from '\.\/plans\/ein_qasab'/);
    const ladder = source('eq_ladder.ts');
    expect(ladder).toMatch(/from '\.\/plans\/ein_qasab'/);
    expect(ladder).not.toMatch(/ein_qasab_\d_[a-z]+:\s*\(sim/);
  });

  it('seed 424242, down the chain: the lines pnpm playtest prints, and the marks the carries leave', { timeout: 120_000 }, () => {
    // Literals, read off `pnpm playtest` (GH-912 re-key, 2026-11-01: II and III moved with their beats). Re-read 2026-11-03 for GH-982 (the Spike reloads in 12 s and engages aircraft): was II 7.0 min and III 6.0 min, now 6.8 and 5.7; credits, ROE and stars did not move. Re-read 2026-11-15 for GH-1360 S3b (every shipped mission starts in the assembly layout): was II 6.8 min, III 5.7 min, ROE 85, credits 195; now II 6.7, III 7.0, ROE 80, credits 160 (stars unchanged). The ledger is built the way the harness
    // builds it: Wadi Halam I..III first, then each Ein Qasab mission on the ledger the one before produced.
    expect(process.env.PT_SEED).toBeUndefined();
    const lines: string[] = [];
    let ledger: LedgerData = {};
    for (const id of WADI_HALAM_CHAIN.slice(0, 3)) ledger = run(id, WADI_HALAM_PLANS[id], ledger);
    const ledgers: LedgerData[] = [];
    for (const id of EIN_QASAB_CHAIN) {
      ledger = run(id, EIN_QASAB_PLANS[id], ledger, 'victory', id, id === 'ein_qasab_3_buildup' ? 2 : 3);
      ledgers.push(ledger);
      const r = runLog[runLog.length - 1];
      lines.push(`${id}: ${r.result.toUpperCase()} in ${r.minutes.toFixed(1)} min, ROE ${r.roe}, stars ${r.stars}, credits ${missionCredits.get(id)}`);
    }
    expect(lines).toEqual([
      'ein_qasab_1_recon: VICTORY in 1.3 min, ROE 100, stars 3, credits 250',
      // GH-1907: an enemy that was never ordered no longer cuts the neutral walls beside it, so the fights through them cost a little more (ROE 95 -> 90 and 80 -> 70)
      // and Ein Qasab III's win comes a little sooner (7.0 -> 6.9 min); credits 255 -> 250 and 160 -> 150.
      // GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2: the plan's mixed group orders dress one row deeper): Ein Qasab II 6.7 -> 6.8 min, ROE 90 -> 95, credits 250 -> 255; Ein Qasab III 6.9 -> 6.3 min,
      // ROE 70 -> 75, credits 150 -> 155. Stars are unchanged.
      // GH-3293 (teams on foot have bodies): Ein Qasab II 6.8 -> 6.7 min; Ein Qasab III 6.3 -> 6.5 min, ROE 75 -> 65, credits 155 -> 145. Stars are unchanged.
      'ein_qasab_2_foothold: VICTORY in 6.7 min, ROE 95, stars 3, credits 255',
      'ein_qasab_3_buildup: VICTORY in 6.5 min, ROE 65, stars 2, credits 145',
    ]);
    // What Ein Qasab III reads: I leaves the reed cell (its carrying secondary) and the causeway RPG team (the drone's
    // mark); II adds the saddle truck (its carrying secondary).
    const marks = (l: LedgerData): string[] => (l['intel.marked_positions'] as string[] | undefined) ?? [];
    expect(marks(ledgers[0])).toEqual(expect.arrayContaining(['eq_reed_cell', 'eq_causeway_rpg']));
    expect(marks(ledgers[0])).not.toContain('eq_saddle_truck');
    expect(marks(ledgers[1])).toEqual(expect.arrayContaining(['eq_reed_cell', 'eq_causeway_rpg', 'eq_saddle_truck']));
  });
  // GH-912, the lead's ruling: three scripted beats played over nothing on every winning plan (the group they act on
  // already dead, or not yet spawned, when they fired). Each was re-keyed, and each must now fire in the SENSIBLE
  // plan's world with its group alive. Literals are the lowest acceptable bar, not a measurement: fired, and >= 1 alive.
  // Falsification (run when this was written, see the commit message): with each mission's old trigger or placement
  // put back, its row goes red: I never fires (the old casualties_pct 50 is not reached before the 156 s win), II
  // fires at 90 s on a dead rider, III fires at 27 s on a dead truck.
  it('seed 424242, sensible: each re-keyed beat fires, and with its group alive', { timeout: 120_000 }, () => {
    const BEATS = {
      ein_qasab_1_recon: ['the_riders_pull_back_along_the_south_causeway', 'south_road'],
      ein_qasab_2_foothold: ['riders_come_through_the_dyke_gap', 'gap'],
      ein_qasab_3_buildup: ['hallaqs_man_runs_for_the_north_road', 'ferry'],
    } as const;
    let ledger: LedgerData = {};
    for (const id of WADI_HALAM_CHAIN.slice(0, 3)) ledger = run(id, WADI_HALAM_PLANS[id], ledger);
    const seen: Record<string, [number, number] | null> = {};
    const code = process.exitCode;
    try {
      for (const id of EIN_QASAB_CHAIN) {
        const [beat, group] = BEATS[id];
        seen[id] = null;
        tapMissionEvents((evs, rt, sim) => {
          for (const e of evs) {
            if (e.kind !== 'trigger' || e.id !== beat) continue;
            const members = (rt as unknown as { groups: Map<string, number[]> }).groups.get(group) ?? [];
            seen[id] = [e.tick, members.filter((i) => sim.state.alive[i] === 1).length];
          }
        });
        run(id, eqSensible(id), ledger, 'victory', `${id} (sensible)`, 0);
        tapMissionEvents(undefined);
        // The next mission is entered on the ledger the OPTIMAL plan produces, as eq_ladder.ts builds its rungs.
        ledger = run(id, EIN_QASAB_PLANS[id], ledger, 'victory', `${id} (chain)`, 0);
      }
    } finally {
      tapMissionEvents(undefined);
      process.exitCode = code;
    }
    for (const id of EIN_QASAB_CHAIN) {
      expect(seen[id], `${BEATS[id][0]} fired in the sensible plan`).not.toBeNull();
      expect((seen[id] as [number, number])[1], `${BEATS[id][0]}: living members of ${BEATS[id][1]} at the fire`).toBeGreaterThanOrEqual(1);
    }
  });
});
