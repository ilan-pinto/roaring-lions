// GH-10 S5: the report-only repair probe (the repair design, docs/superpowers/specs/2026-12-20-repair-resupply-design.md §7), beside
// `garrison-probes.ts`. NOT a gate: no row has a band, nothing in CI runs it, and `pnpm balance` stays blind to repair (no backtest
// scenario issues a `repair` order). Run: pnpm repair:probe   [--only=a|a0|b|c|d] [--seeds=N]
//
// Every row runs 60 seeds and prints the build it ran on.
//  a0. The bay with NO repairer: a stuck, gun-out Lavi at 30% left alone, the baseline the other rows read against (its crew's own
//      field fix and the hull's own regen are all that run).
//  a.  The same Lavi with a demo squad ordered onto it six tiles off: seconds from the order to sound (stuck and slowed both gone),
//      armed (gun back) and at the job's hp ceiling, and to the job's `done`. The design expects about 90 s for the three steps.
//  b.  The same with the Lavi hit every 8 s: no component step may complete.
//  c.  The same with the REPAIRER hit every 8 s instead: neither a component step nor the job's hp rate may run.
//  d.  The §5.7 urban town at 2:1 (`urbanAssault`, its seeds), with a hurt Lavi (slowed, gun-out, 40%) behind the line that goes in
//      with the second wave at 120 s, in three arms: no repair order, a demo squad repairing it through the first wave, and the same
//      squad with its ceiling raised to 1.0 (D4: does the 0.85 ceiling hold). Reported, never gated. Why not a Lavi hurt IN the
//      town: its militia rifles cannot scratch a Lavi, and an RPG team added to the defence never reached it (measured, 10 seeds:
//      killed by the Lavi's gun at 30-106 s from beyond its 5 tiles, or by the escorting rifles at 12-15 s from an ambush).
//
// The hits in (b) and (c) come from a probe-only stand-in, `HARASSER`: a side-1 rifle whose round bounces off the Lavi (8 mm
// against 300) but still THREATENS it (`splash > 0`), so it restarts the hull's clock without costing hp, and costs the repairer
// 1 hp a hit. It fires 7.5 rounds a minute, one every 8 s, from 7 tiles: outside the demo squad's 6-tile carbines. It is an
// in-memory type, not data. The start damage is written through `sim.state` and `debugDisableFirepower`, as the sim's own tests do.
import { Sim, fx, TICKS_PER_SECOND, type SimEvent, type UnitTypeJson } from '@lions/sim';
import { units } from './harness';
import { urbanAssault } from './targets';
import { buildStamp } from './build-stamp';
import { isMain } from '../../is-main.mjs';

export const PROBE_SEEDS = 60;
const secs = (n: number): number => n * TICKS_PER_SECOND;
/** The bay rows run five minutes from the order. */
const BAY_TICKS = secs(300);
const HULL_START_FRAC = 0.3;

/** The 8-second harasser (see the header). Probe-only: never registered by the game. */
export const HARASSER: UnitTypeJson = {
  id: 'probe_harasser',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 9, signature: 0.45 },
  weapons: [
    {
      id: 'probe_round', type: 'small_arms', range_tiles: 8, effective_range_tiles: 80, accuracy: 1, penetration: 8, damage: 1,
      suppression: 0, rof_per_min: 7.5, splash_tiles: 0.2, can_target: ['ground'],
    },
  ],
} as unknown as UnitTypeJson;

/** The demo squad as shipped, or with its `repair` block's ceiling replaced (the (d) D4 arm, and the probe's own falsification). */
export function demoWith(over: { hp_cap?: number; hp_per_s?: number; component_s?: number } = {}): UnitTypeJson {
  const d = units.demo_squad as unknown as UnitTypeJson & { repair: { component_s: number; hp_per_s: number; hp_cap: number } };
  return { ...d, repair: { ...d.repair, ...over } } as UnitTypeJson;
}

export type BayRow = 'a0' | 'a' | 'b' | 'c';
export interface BayOutcome {
  /** Seconds from the order to the state, or null if it never came inside five minutes. */
  soundS: number | null;
  armedS: number | null;
  ceilingS: number | null;
  doneS: number | null;
  /** Component steps completed: the stuck fix (stuck -> slowed) plus every `repaired` gear or gun. */
  steps: number;
  /** The furthest any component step's clock got (STUCK's field fix, GEAR or GUN), as a fraction of its need (0 when none ran). */
  bestClock: number;
  /** Hull hp gained over the run, as a fraction of max hp. */
  hpGain: number;
  /** Threatening hits the harassed unit took, and the longest gap between two of them in seconds (0 with fewer than two). */
  hits: number;
  maxGapS: number;
}

/** One run of a bay row. `demo` is the repairer's type (the shipped demo squad unless a test swaps it). */
export function bay(seed: number, row: BayRow, demo: UnitTypeJson = units.demo_squad as unknown as UnitTypeJson): BayOutcome {
  const sim = new Sim({ seed, width: 32, height: 24, capacity: 16 });
  const laviT = sim.addUnitType(units.mbt_lavi as unknown as UnitTypeJson);
  const demoT = sim.addUnitType(demo);
  const harT = sim.addUnitType(HARASSER);
  const hull = sim.spawn(laviT, 0, fx.from(12.5), fx.from(12.5), 0);
  const maxHp = sim.state.hp[hull];
  sim.state.hp[hull] = fx.mul(maxHp, fx.from(HULL_START_FRAC));
  sim.state.mobilityKilled[hull] = 1;
  sim.debugDisableFirepower(hull);
  const startHp = sim.state.hp[hull];
  const repairer = row === 'a0' ? -1 : sim.spawn(demoT, 0, fx.from(12.5), fx.from(18.5));
  let target = -1;
  if (row === 'b' || row === 'c') {
    // (b) from the north, 7 tiles off the hull. (c) from the east, level with the repairer's south flank point (12.28, 13.32), 7.2 tiles
    // off: from the north the hull itself screens the repairer (measured: under 2 hits in 300 s). Both stay outside the 6-tile carbines.
    const h = row === 'b'
      ? sim.spawn(harT, 1, fx.from(12.5), fx.from(5.5), fx.from(0.25))
      : sim.spawn(harT, 1, fx.from(19.5), fx.from(13.5), fx.from(0.5));
    target = row === 'b' ? hull : repairer;
    sim.identifyTo(1, target);
    sim.queueCommand({ kind: 'setStance', ids: [h], stance: 'hold' });
    sim.queueCommand({ kind: 'attack', ids: [h], target });
  }
  if (repairer >= 0) sim.queueCommand({ kind: 'repair', ids: [repairer], target: hull });

  const ceiling = fx.mul(maxHp, fx.from(0.85));
  const out: BayOutcome = { soundS: null, armedS: null, ceilingS: null, doneS: null, steps: 0, bestClock: 0, hpGain: 0, hits: 0, maxGapS: 0 };
  let stuck = true;
  let lastHit = -1;
  for (let t = 0; t < BAY_TICKS; t++) {
    const before = target >= 0 ? sim.ticksSinceDamaged(target) : 0;
    const events: SimEvent[] = sim.tick();
    if (target >= 0 && sim.ticksSinceDamaged(target) <= before) {
      out.hits++;
      if (lastHit >= 0) out.maxGapS = Math.max(out.maxGapS, (t - lastHit) / TICKS_PER_SECOND);
      lastHit = t;
    }
    for (const e of events) {
      if (e.kind !== 'repaired' || e.entity !== hull) continue;
      if (e.step === 'done') out.doneS ??= (t + 1) / TICKS_PER_SECOND;
      else out.steps++;
    }
    const s = sim.state;
    if (stuck && s.mobilityKilled[hull] === 0) {
      stuck = false;
      out.steps++;
    }
    const job = sim.repairJobOf(hull);
    if (job !== null && job.need > 0 && job.step !== 0) out.bestClock = Math.max(out.bestClock, job.ticks / job.need);
    const now = (t + 1) / TICKS_PER_SECOND;
    if (out.soundS === null && s.mobilityKilled[hull] === 0 && s.mobilityDamaged[hull] === 0) out.soundS = now;
    if (out.armedS === null && s.firepowerKilled[hull] === 0) out.armedS = now;
    if (out.ceilingS === null && s.hp[hull] >= ceiling) out.ceilingS = now;
    if (s.alive[hull] !== 1) break;
  }
  out.hpGain = (sim.state.hp[hull] - startHp) / maxHp;
  return out;
}

export type UrbanArm = 'none' | 'repair' | 'cap1';
export interface UrbanRepairOutcome {
  won: boolean;
  /** Rifle squads of the twelve lost by the end. */
  riflesLost: number;
  /** The Lavi's hp fraction, and its components still out (slowed, gun), when it goes in with the second wave at 120 s. */
  hpAt120: number;
  outAt120: number;
  laviAlive: boolean;
}
/** Where the Lavi starts the row: a hull out of an earlier fight, slowed and gun-out at 40% (no stuck: it must be able to go in). */
export const URBAN_LAVI_START = { hpFrac: 0.4, slowed: true, gunOut: true };

/**
 * Row (d). The §5.7 urban town at 2:1, as `urbanRatio` plays it (`urbanAssault`, twelve rifle squads, the same seeds), with one Lavi
 * waiting behind the start line in the state `URBAN_LAVI_START` names and one demo squad beside it. The rifle squads fight the first
 * wave alone, as §5.7 has them. At 120 s, the assault's own first re-task, the Lavi goes in with the second wave in every arm. In
 * `repair` the demo squad was ordered onto it at the start and has had those 120 s; in `cap1` the same squad's ceiling is 1.0 (D4);
 * in `none` it stood idle. The town's militia rifles cannot hurt a Lavi, so the arms differ only in what the Lavi brings to wave two.
 */
export function urbanRepair(seed: number, arm: UrbanArm): UrbanRepairOutcome {
  const out: UrbanRepairOutcome = { won: false, riflesLost: 0, hpAt120: NaN, outAt120: 0, laviAlive: false };
  let lavi = -1;
  let maxHp = 0;
  let repairer = -1;
  let rifles: number[] = [];
  let world: Sim | null = null;
  const r = urbanAssault(12, 62000 + seed, false, undefined, {
    setup: (sim, groups) => {
      world = sim;
      rifles = groups.flat();
      const laviT = sim.addUnitType(units.mbt_lavi as unknown as UnitTypeJson);
      const demoT = sim.addUnitType(arm === 'cap1' ? demoWith({ hp_cap: 1 }) : demoWith());
      lavi = sim.spawn(laviT, 0, fx.from(9.5), fx.from(14.5), 0);
      maxHp = sim.state.hp[lavi];
      sim.state.hp[lavi] = fx.mul(maxHp, fx.from(URBAN_LAVI_START.hpFrac));
      if (URBAN_LAVI_START.slowed) sim.state.mobilityDamaged[lavi] = 1;
      if (URBAN_LAVI_START.gunOut) sim.debugDisableFirepower(lavi);
      repairer = sim.spawn(demoT, 0, fx.from(9.5), fx.from(17.5), 0);
      if (arm !== 'none') sim.queueCommand({ kind: 'repair', ids: [repairer], target: lavi });
    },
    tick: (sim, t) => {
      if (t !== secs(120) || lavi < 0 || sim.state.alive[lavi] !== 1) return;
      out.hpAt120 = sim.state.hp[lavi] / maxHp;
      out.outAt120 = sim.state.mobilityKilled[lavi] + sim.state.mobilityDamaged[lavi] + sim.state.firepowerKilled[lavi];
      if (sim.state.alive[repairer] === 1) sim.queueCommand({ kind: 'halt', ids: [repairer] });
      sim.queueCommand({ kind: 'attackMove', ids: [lavi], x: fx.fromInt(36), y: fx.fromInt(15), sweep: true });
    },
  });
  out.won = r.won;
  const w: Sim | null = world;
  if (w !== null) {
    const st = (w as Sim).state;
    out.laviAlive = st.alive[lavi] === 1;
    out.riflesLost = rifles.filter((id) => st.alive[id] !== 1).length;
  }
  return out;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((p, q) => p - q);
  return s.length === 0 ? NaN : s[(s.length - 1) >> 1];
};
const spread = (xs: (number | null)[]): string => {
  const got = xs.filter((x): x is number => x !== null);
  if (got.length === 0) return `never (0/${xs.length})`;
  const lo = Math.min(...got);
  const hi = Math.max(...got);
  return `${median(got).toFixed(1)} s (${lo.toFixed(1)}-${hi.toFixed(1)}, ${got.length}/${xs.length})`;
};
const mean = (xs: number[]): number => (xs.length === 0 ? NaN : xs.reduce((p, q) => p + q, 0) / xs.length);

export function bayLine(row: BayRow, rs: readonly BayOutcome[]): string {
  const name = { a0: 'a0. no repairer', a: 'a. demo squad', b: 'b. hull hit every 8 s', c: 'c. repairer hit every 8 s' }[row];
  const parts = [
    `sound ${spread(rs.map((r) => r.soundS))}`,
    `armed ${spread(rs.map((r) => r.armedS))}`,
    `ceiling ${spread(rs.map((r) => r.ceilingS))}`,
    `done ${spread(rs.map((r) => r.doneS))}`,
    `steps max ${Math.max(...rs.map((r) => r.steps))}`,
    `best step clock ${(Math.max(...rs.map((r) => r.bestClock)) * 100).toFixed(0)}%`,
    `hp gain ${(mean(rs.map((r) => r.hpGain)) * 100).toFixed(1)}% of max`,
  ];
  if (row === 'b' || row === 'c') parts.push(`hits ${mean(rs.map((r) => r.hits)).toFixed(1)}, longest gap ${Math.max(...rs.map((r) => r.maxGapS)).toFixed(1)} s`);
  return `${name.padEnd(28)} ${parts.join('; ')}`;
}

export function urbanLine(arm: UrbanArm, rs: readonly UrbanRepairOutcome[]): string {
  const name = { none: 'd. no repair order', repair: 'd. repaired before wave 2', cap1: 'd. the same at ceiling 1.0' }[arm];
  const went = rs.filter((r) => !Number.isNaN(r.hpAt120));
  return (
    `${name.padEnd(28)} won ${rs.filter((r) => r.won).length}/${rs.length}; rifle squads lost ${mean(rs.map((r) => r.riflesLost)).toFixed(2)}/12; ` +
    `the Lavi went in with wave 2 in ${went.length}/${rs.length}, at hp ${(mean(went.map((r) => r.hpAt120)) * 100).toFixed(1)}% ` +
    `with ${went.reduce((p, r) => p + r.outAt120, 0)} components still out in all; alive at the end ${rs.filter((r) => r.laviAlive).length}/${rs.length}`
  );
}

if (isMain(import.meta.url, process.argv[1])) {
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
  const n = Number(process.argv.find((a) => a.startsWith('--seeds='))?.slice(8) ?? PROBE_SEEDS);
  console.log(`GH-10 repair probe, report only (not a gate; pnpm balance is blind to repair). Build ${buildStamp()}, ${n} seeds a row.`);
  for (const row of ['a0', 'a', 'b', 'c'] as const) {
    if (only !== undefined && only !== row) continue;
    console.log(bayLine(row, Array.from({ length: n }, (_, k) => bay(1000 + k, row))));
  }
  if (only === undefined || only === 'd') {
    for (const arm of ['none', 'repair', 'cap1'] as const) console.log(urbanLine(arm, Array.from({ length: n }, (_, k) => urbanRepair(k, arm))));
  }
}
