// GH-10 S5: the report-only repair probe (the repair design, docs/superpowers/specs/2026-12-20-repair-resupply-design.md §7), beside
// `garrison-probes.ts`. NOT a gate: no row has a band, CI runs none of its rows (only its test, which asks whether the instrument
// sees what it claims), and `pnpm balance` stays blind to repair (no backtest scenario issues a `repair` order). Run: pnpm repair:probe   [--only=a0|a|b|c|b2|c2|d|e] [--seeds=N]
//
// Every row runs 60 seeds and prints the build it ran on.
//  a0. The bay with NO repairer: a stuck, gun-out Lavi at 30% left alone, the baseline the other rows read against (its crew's own
//      field fix and the hull's own regen are all that run).
//  a.  The same Lavi with a demo squad ordered onto it six tiles off: seconds from the order to sound (stuck and slowed both gone),
//      armed (gun back) and at the job's hp ceiling, and to the job's `done`. The design expects about 90 s for the three steps.
//  b.  The same with the Lavi hit every 8 s: no component step may complete.
//  c.  The same with the REPAIRER hit every 8 s instead: no component step may complete. The job's hp rate is held for 10 s after
//      each hit (`REGEN_DELAY_TICKS`), so it runs only in a gap longer than that: one missed round leaves 16 s, and the hull gains
//      a little over (a0)'s regen in it.
//  b2, c2. Rows (b) and (c) with the hull starting SLOWED and gun-out instead of stuck. A stuck hull never leaves STUCK under fire, so
//      (b) and (c) only ever run the crew field fix's clock; these two run the job's own GEAR and GUN clocks (`stepRepairJob`).
//  e.  What the hp CEILING is worth (the lead's D4), which (d) cannot read. Open ground: a Lavi at 40% is repaired for 120 s to the
//      arm's ceiling (none: the field regen's 0.70; the shipped 0.85; 1.00), then attack-moves onto four missile cells. Reported
//      beside each other: who won, how many rounds came through the Lavi, and how many where it died. Read on 28 Dec: 35, 37
//      and 37 won of 60, dying on 2.75, 3.23 and 3.64 rounds through: a step of the ceiling buys about half a penetration and
//      two fights in sixty, and 1.00 buys no fight over 0.85. One fight, one enemy type: a reading, not a law.
//  d.  The §5.7 urban town at 2:1 (`urbanAssault`, its seeds), with a hurt Lavi (slowed, gun-out, 40%) behind the line that goes in
//      with the second wave at 120 s, in two arms: no repair order, and a demo squad repairing it through the first wave. Reported,
//      never gated. A win is §5.7's: every defender dead and at least 3 of the 12 rifle squads standing (the Lavi and the demo squad
//      are not counted). Why not a Lavi hurt IN the town: its militia rifles cannot scratch a Lavi, and an RPG team added to the
//      defence never reached it (measured, 10 seeds: killed by the Lavi's gun at 30-106 s from beyond its 5 tiles, or by the
//      escorting rifles at 12-15 s from an ambush). So this row reads what the repaired COMPONENTS are worth in wave two, and it
//      CANNOT read D4 (the 0.85 ceiling): in a town that cannot hurt a Lavi, an 85% hull and a whole one fight the same. D4 needs a
//      threat to the hull, which the §5.7 town does not have.
//
// The hits in (b) and (c) come from a probe-only stand-in, `HARASSER`: a side-1 rifle whose round bounces off the Lavi (8 mm
// against 300) but still THREATENS it (`splash > 0`), so it restarts the hull's clock without costing hp, and costs the repairer
// 1 hp a hit. It fires 7.5 rounds a minute, one every 8 s, from 7 tiles: outside the demo squad's 6-tile carbines. Its effective
// range, 80 tiles, is ten times its 8-tile reach ON PURPOSE (the schema would refuse it; this type is never data): range falloff then
// never decides a shot, where an 8-tile effective range cost two hits in three. A reach of 80 is worse, not better: it read 2 hits in
// 300 s (measured; the test's premise check catches it). It stands on `hold` and shoots only the unit its `attack` order names. It is an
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

/** The demo squad as shipped, or with its `repair` block's ceiling replaced (the probe's own falsification; row (d)'s D4 arm is gone, see the header). */
export function demoWith(over: { hp_cap?: number; hp_per_s?: number; component_s?: number } = {}): UnitTypeJson {
  const d = units.demo_squad as unknown as UnitTypeJson & { repair: { component_s: number; hp_per_s: number; hp_cap: number } };
  return { ...d, repair: { ...d.repair, ...over } } as UnitTypeJson;
}

export type BayRow = 'a0' | 'a' | 'b' | 'c' | 'b2' | 'c2';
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
  /** The step that clock was on: 1 STUCK (the crew's field fix), 2 GEAR, 3 GUN (`tuning.ts`'s REPAIR_STEP_*); 0 when none ran. */
  bestStep: number;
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
  // Every row starts gun-out; (b2) and (c2) start slowed, the others stuck.
  if (row === 'b2' || row === 'c2') sim.state.mobilityDamaged[hull] = 1;
  else sim.state.mobilityKilled[hull] = 1;
  sim.debugDisableFirepower(hull);
  const startHp = sim.state.hp[hull];
  const repairer = row === 'a0' ? -1 : sim.spawn(demoT, 0, fx.from(12.5), fx.from(18.5));
  let target = -1;
  const onHull = row === 'b' || row === 'b2';
  if (onHull || row === 'c' || row === 'c2') {
    // (b) from the north, 7 tiles off the hull. (c) from the east, level with the repairer's south flank point (12.28, 13.32), 7.2 tiles
    // off: from the north the hull itself screens the repairer (measured: under 2 hits in 300 s). Both stay outside the 6-tile carbines.
    const h = onHull
      ? sim.spawn(harT, 1, fx.from(12.5), fx.from(5.5), fx.from(0.25))
      : sim.spawn(harT, 1, fx.from(19.5), fx.from(13.5), fx.from(0.5));
    target = onHull ? hull : repairer;
    sim.identifyTo(1, target);
    sim.queueCommand({ kind: 'setStance', ids: [h], stance: 'hold' });
    sim.queueCommand({ kind: 'attack', ids: [h], target });
  }
  if (repairer >= 0) sim.queueCommand({ kind: 'repair', ids: [repairer], target: hull });

  const ceiling = fx.mul(maxHp, fx.from(0.85));
  const out: BayOutcome = { soundS: null, armedS: null, ceilingS: null, doneS: null, steps: 0, bestClock: 0, bestStep: 0, hpGain: 0, hits: 0, maxGapS: 0 };
  let stuck = sim.state.mobilityKilled[hull] === 1;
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
    if (job !== null && job.need > 0 && job.step !== 0 && job.ticks / job.need > out.bestClock) {
      out.bestClock = job.ticks / job.need;
      out.bestStep = job.step;
    }
    const now = (t + 1) / TICKS_PER_SECOND;
    if (out.soundS === null && s.mobilityKilled[hull] === 0 && s.mobilityDamaged[hull] === 0) out.soundS = now;
    if (out.armedS === null && s.firepowerKilled[hull] === 0) out.armedS = now;
    if (out.ceilingS === null && s.hp[hull] >= ceiling) out.ceilingS = now;
    if (s.alive[hull] !== 1) break;
  }
  out.hpGain = (sim.state.hp[hull] - startHp) / maxHp;
  return out;
}

export type UrbanArm = 'none' | 'repair';
export interface UrbanRepairOutcome {
  /** §5.7's win: every defender dead and at least 3 of the 12 rifle squads standing (`urbanAssault` counts every side-0 unit). */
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
 * wave alone, as §5.7 has them. At 120 s, the assault's own first re-task, the Lavi goes in with the second wave (onto the re-task's
 * own objective, (36, 7)) in both arms. In `repair` the demo squad was ordered onto it at the start and has had those 120 s; in `none`
 * it stood idle. The arms differ only in what the Lavi brings to wave two. D4 is not readable here (see the header).
 */
/** Where the second wave goes: the first re-task's objective in `urbanAssault` (`objectives[0]`). */
const WAVE_TWO: [number, number] = [36, 7];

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
      const demoT = sim.addUnitType(demoWith());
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
      sim.queueCommand({ kind: 'attackMove', ids: [lavi], x: fx.fromInt(WAVE_TWO[0]), y: fx.fromInt(WAVE_TWO[1]), sweep: true });
    },
  });
  const w: Sim | null = world;
  if (w !== null) {
    const st = (w as Sim).state;
    out.laviAlive = st.alive[lavi] === 1;
    out.riflesLost = rifles.filter((id) => st.alive[id] !== 1).length;
  }
  // `urbanAssault`'s `won` already needs every side-1 unit dead; its attacker count would include the Lavi and the demo squad.
  out.won = r.won && rifles.length - out.riflesLost >= Math.ceil(rifles.length * 0.25);
  return out;
}

/** Row (e)'s arms: the hp ceiling the Lavi is repaired to before the fight. `none` is no repair order: the field regen's own 0.70. */
export type CeilingArm = 'none' | 'shipped' | 'full';
export const CEILING_OF: Record<CeilingArm, number> = { none: 0.7, shipped: 0.85, full: 1 };
export interface CeilingOutcome {
  /** The Lavi's hp fraction when it goes in, 120 s after the order. */
  hpIn: number;
  /** Every missile cell dead and the Lavi alive, inside the fight's four minutes. */
  won: boolean;
  laviAlive: boolean;
  /** Rounds that came through the Lavi: its `impact` events with `penetrated` (each costs a hard hull 34% of its bar or more, GH-560). */
  pens: number;
  /** Missile cells still alive at the end. */
  cellsLeft: number;
  /** The Lavi's hp fraction at the end (0 when dead). */
  hpOut: number;
}
/** How many missile cells hold the far end in row (e). Four, because that is where the fight is open: at 60 seeds the three arms
 *  read 35, 37 and 37 won. Two cells read 53 at every ceiling, three 45, six 9, 11 and 12 (all measured, 28 Dec). A property of the
 *  INSTRUMENT, chosen so the row can move; not a tuning, and not a claim about any mission. */
export const CEILING_CELLS = 4;
const CEILING_PREP = secs(120);
const CEILING_FIGHT = secs(240);

/**
 * Row (e). What the hp CEILING is worth (the lead's D4), which row (d) cannot read. Open ground, 48 x 24. A Lavi at 40% with nothing
 * else wrong is repaired for 120 s by a demo squad whose ceiling is the arm's (no order at all for `none`), then attack-moves 30
 * tiles east onto `CEILING_CELLS` missile cells (`atgm_cell`, as shipped) holding there in a line, four tiles apart. A missile that
 * comes through costs a hard hull at least 34% of its bar (GH-560), so the question is how many of those each ceiling buys, and
 * whether that changes who wins. `threat` swaps the cells' type and `order` drops the repair order: the test's two falsifications
 * (a rifle squad cannot hurt a Lavi; with no order every arm goes in at 0.70).
 */
export function ceilingFight(seed: number, arm: CeilingArm, threat: UnitTypeJson = units.atgm_cell as unknown as UnitTypeJson, order = true): CeilingOutcome {
  const sim = new Sim({ seed, width: 48, height: 24, capacity: 16 });
  const laviT = sim.addUnitType(units.mbt_lavi as unknown as UnitTypeJson);
  const demoT = sim.addUnitType(demoWith({ hp_cap: CEILING_OF[arm] }));
  const cellT = sim.addUnitType(threat);
  const lavi = sim.spawn(laviT, 0, fx.from(8.5), fx.from(12.5), 0);
  const maxHp = sim.state.hp[lavi];
  sim.state.hp[lavi] = fx.mul(maxHp, fx.from(0.4));
  const repairer = sim.spawn(demoT, 0, fx.from(8.5), fx.from(15.5));
  const cells: number[] = [];
  for (let k = 0; k < CEILING_CELLS; k++) cells.push(sim.spawn(cellT, 1, fx.from(38.5), fx.from(12.5 - 2 * (CEILING_CELLS - 1) + 4 * k), fx.from(0.5)));
  sim.queueCommand({ kind: 'setStance', ids: cells, stance: 'hold' });
  if (arm !== 'none' && order) sim.queueCommand({ kind: 'repair', ids: [repairer], target: lavi });
  const out: CeilingOutcome = { hpIn: NaN, won: false, laviAlive: true, pens: 0, cellsLeft: cells.length, hpOut: 0 };
  for (let t = 0; t < CEILING_PREP + CEILING_FIGHT; t++) {
    if (t === CEILING_PREP) {
      out.hpIn = sim.state.hp[lavi] / maxHp;
      sim.queueCommand({ kind: 'halt', ids: [repairer] });
      sim.queueCommand({ kind: 'attackMove', ids: [lavi], x: fx.from(38.5), y: fx.from(12.5) });
    }
    for (const e of sim.tick()) if (e.kind === 'impact' && e.target === lavi && e.penetrated) out.pens++;
    const st = sim.state;
    if (st.alive[lavi] !== 1) {
      out.laviAlive = false;
      break;
    }
    if (t >= CEILING_PREP && cells.every((c) => st.alive[c] !== 1)) {
      out.won = true;
      break;
    }
  }
  out.cellsLeft = cells.filter((c) => sim.state.alive[c] === 1).length;
  out.hpOut = out.laviAlive ? sim.state.hp[lavi] / maxHp : 0;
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
  const name = {
    a0: 'a0. no repairer', a: 'a. demo squad', b: 'b. hull hit every 8 s', c: 'c. repairer hit every 8 s',
    b2: 'b2. (b), slowed not stuck', c2: 'c2. (c), slowed not stuck',
  }[row];
  const parts = [
    `sound ${spread(rs.map((r) => r.soundS))}`,
    `armed ${spread(rs.map((r) => r.armedS))}`,
    `ceiling ${spread(rs.map((r) => r.ceilingS))}`,
    `done ${spread(rs.map((r) => r.doneS))}`,
    `steps max ${Math.max(...rs.map((r) => r.steps))}`,
    `best step clock ${(Math.max(...rs.map((r) => r.bestClock)) * 100).toFixed(0)}%`,
    `hp gain ${(mean(rs.map((r) => r.hpGain)) * 100).toFixed(1)}% of max`,
  ];
  if (row !== 'a0' && row !== 'a') parts.push(`hits ${mean(rs.map((r) => r.hits)).toFixed(1)}, longest gap ${Math.max(...rs.map((r) => r.maxGapS)).toFixed(1)} s`);
  return `${name.padEnd(28)} ${parts.join('; ')}`;
}

export function urbanLine(arm: UrbanArm, rs: readonly UrbanRepairOutcome[]): string {
  const name = { none: 'd. no repair order', repair: 'd. repaired before wave 2' }[arm];
  const went = rs.filter((r) => !Number.isNaN(r.hpAt120));
  return (
    `${name.padEnd(28)} won ${rs.filter((r) => r.won).length}/${rs.length}; rifle squads lost ${mean(rs.map((r) => r.riflesLost)).toFixed(2)}/12; ` +
    `the Lavi went in with wave 2 in ${went.length}/${rs.length}, at hp ${(mean(went.map((r) => r.hpAt120)) * 100).toFixed(1)}% ` +
    `with ${went.reduce((p, r) => p + r.outAt120, 0)} components still out in all; alive at the end ${rs.filter((r) => r.laviAlive).length}/${rs.length}`
  );
}

export function ceilingLine(arm: CeilingArm, rs: readonly CeilingOutcome[]): string {
  const name = { none: 'e. no repair (ceiling 0.70)', shipped: 'e. repaired to 0.85', full: 'e. repaired to 1.00' }[arm];
  const alive = rs.filter((r) => r.laviAlive);
  return (
    `${name.padEnd(28)} went in at hp ${(mean(rs.map((r) => r.hpIn)) * 100).toFixed(1)}%; won ${rs.filter((r) => r.won).length}/${rs.length}; ` +
    `the Lavi alive at the end ${alive.length}/${rs.length}, at hp ${(mean(alive.map((r) => r.hpOut)) * 100).toFixed(1)}%; ` +
    `penetrations taken ${mean(rs.map((r) => r.pens)).toFixed(2)} a run, ${mean(rs.filter((r) => !r.laviAlive).map((r) => r.pens)).toFixed(2)} where it died`
  );
}

if (isMain(import.meta.url, process.argv[1])) {
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
  const n = Number(process.argv.find((a) => a.startsWith('--seeds='))?.slice(8) ?? PROBE_SEEDS);
  console.log(`GH-10 repair probe, report only (not a gate; pnpm balance is blind to repair). Build ${buildStamp()}, ${n} seeds a row.`);
  console.log('Row (d) reads what the repaired components are worth in wave two; it cannot read D4 (the town cannot hurt a Lavi). Row (e) reads D4.');
  for (const row of ['a0', 'a', 'b', 'c', 'b2', 'c2'] as const) {
    if (only !== undefined && only !== row) continue;
    console.log(bayLine(row, Array.from({ length: n }, (_, k) => bay(1000 + k, row))));
  }
  if (only === undefined || only === 'd') {
    for (const arm of ['none', 'repair'] as const) console.log(urbanLine(arm, Array.from({ length: n }, (_, k) => urbanRepair(k, arm))));
  }
  if (only === undefined || only === 'e') {
    for (const arm of ['none', 'shipped', 'full'] as const) console.log(ceilingLine(arm, Array.from({ length: n }, (_, k) => ceilingFight(3000 + k, arm))));
  }
}
