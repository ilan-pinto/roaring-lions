// The same-round wound probe (GH-2946): over every shipped mission, how many men a round wounded did that SAME round then kill?
//
//   pnpm splash-wound:probe [-- --missions=<id,...>] [--seeds=8] [--plans=none,naive] [--per-mission]
//
// REPORT-ONLY: it prints a table and exits 0 whatever it says. It exists to put two numbers beside each other, before and after the
// rule "men a round wounds survive that same round" (the lead, 22 Dec): of the men that went down wounded (`woundedDown`), how many
// were destroyed by a SPLASH of the same shooter on the very tick they fell (`sameRound`), how many by another shooter's splash on
// that tick (`otherRound`, a later round in the same tick: the rule leaves it alone), and how many by a splash on a later tick
// (`later`). On the code before the rule `sameRound` is the men the rule now spares; after it, it reads 0. A `naive` plan (every side-0
// ground unit attack-moves on the enemy's centroid at tick 0) makes battles happen on every mission; `none` is the control.
//
// What it cannot see: a salvo of bomblets. No shipped mission fields a weapon with `submunitions` (`spg_cluster`, the one unit that
// carries one, is in no mission file), so the cluster path is read from `same-round-wounded.test.ts` and the golden world, not from this table.
// The world is `run()`'s own (`playtest-run.ts`), seeded per run by `setSweep`, on an EMPTY ledger, as `passive-probe.ts` builds it.
// "Same round" is read as same shooter, same tick: a salvo of bomblets is one round (GH-2946), and two rifle squads' splashes on one
// tick are different shooters. A shooter that fires two rounds in one tick has no such weapon in the shipped roster (rof is per minute).
import { TICKS_PER_SECOND, type SimEvent } from '@lions/sim';
import { missions } from '@lions/data/content';
import { run, setSweep, tapMissionEvents, type Plan } from './playtest-run';
import { naivePlan } from './passive-probe';
import { seedsOf } from './passive-probe-read';
import { isMain } from '../../is-main.mjs';

type MissionId = keyof typeof missions;

export interface WoundRounds {
  /** Men that went down wounded. */
  readonly down: number;
  /** Destroyed by a splash of the shooter that dropped them, on the tick they fell: what the rule spares. */
  readonly sameRound: number;
  /** Destroyed by a splash of ANOTHER shooter on the tick they fell. */
  readonly otherRound: number;
  /** Destroyed by a splash on a later tick. */
  readonly later: number;
}

/** Reads `woundedDown` and `destroyed` events (in tick order, as `tick()` returns them) into `WoundRounds`. */
export function readWoundRounds(events: readonly Pick<SimEvent, 'kind'>[]): WoundRounds {
  const born = new Map<number, { tick: number; by: number }>();
  let down = 0;
  let sameRound = 0;
  let otherRound = 0;
  let later = 0;
  for (const raw of events) {
    const e = raw as SimEvent;
    if (e.kind === 'woundedDown') {
      down++;
      born.set(e.entity, { tick: e.tick, by: e.by });
    } else if (e.kind === 'destroyed' && e.cause === 'splash') {
      const b = born.get(e.entity);
      if (b === undefined) continue;
      if (b.tick === e.tick) {
        if (b.by === e.by) sameRound++;
        else otherRound++;
      } else later++;
      born.delete(e.entity);
    }
  }
  return { down, sameRound, otherRound, later };
}

const add = (a: WoundRounds, b: WoundRounds): WoundRounds => ({
  down: a.down + b.down,
  sameRound: a.sameRound + b.sameRound,
  otherRound: a.otherRound + b.otherRound,
  later: a.later + b.later,
});
const ZERO: WoundRounds = { down: 0, sameRound: 0, otherRound: 0, later: 0 };

/** One seed of one mission under one plan, on `run()`'s world. */
export function probeSeed(id: MissionId, plan: Plan, seed: number): WoundRounds {
  const seen: SimEvent[] = [];
  const onEvents = (evs: readonly SimEvent[]): void => {
    for (const e of evs) if (e.kind === 'woundedDown' || e.kind === 'destroyed') seen.push(e);
  };
  const m = { result: 'ongoing', stars: 0, roeScore: 0, credits: 0 } as NonNullable<Parameters<typeof run>[10]>;
  const { log, error } = console;
  const code = process.exitCode;
  console.log = () => {};
  console.error = () => {};
  try {
    setSweep(seed, true);
    run(id, plan, {}, 'defeat', `${id} (splash-wound probe, seed ${seed})`, 0, undefined, new Set(), undefined, undefined, m, [], onEvents);
  } finally {
    console.log = log;
    console.error = error;
    process.exitCode = code;
    setSweep(undefined, false);
    tapMissionEvents(undefined);
  }
  return readWoundRounds(seen);
}

function argOf(argv: readonly string[], name: string): string | undefined {
  const p = `--${name}=`;
  return argv.find((a) => a.startsWith(p))?.slice(p.length);
}

export function main(argv: readonly string[], out: (line: string) => void): 0 {
  const seeds = seedsOf(Number(argOf(argv, 'seeds') ?? 8));
  const only = argOf(argv, 'missions');
  const ids = (only === undefined ? (Object.keys(missions) as MissionId[]) : (only.split(',') as MissionId[])).sort();
  for (const id of ids) if (!(id in missions)) throw new Error(`no shipped mission "${id}"`);
  const plans = (argOf(argv, 'plans') ?? 'none,naive').split(',');
  for (const p of plans) if (p !== 'none' && p !== 'naive') throw new Error(`unknown plan "${p}" (none, naive)`);
  const perMission = argv.includes('--per-mission');
  out(`splash-wound probe: ${ids.length} mission(s), plans ${plans.join(',')}, ${seeds.length} seeds, empty ledger, report-only (${TICKS_PER_SECOND} Hz)`);
  for (const p of plans) {
    const plan: Plan = p === 'naive' ? naivePlan : () => {};
    let total = ZERO;
    let missionsWithWounds = 0;
    for (const id of ids) {
      let t = ZERO;
      for (const seed of seeds) t = add(t, probeSeed(id, plan, seed));
      total = add(total, t);
      if (t.down > 0) missionsWithWounds++;
      if (perMission && t.down > 0) out(`  ${id} [${p}]: down ${t.down}, sameRound ${t.sameRound}, otherRound ${t.otherRound}, later ${t.later}`);
    }
    out(`${p}: down ${total.down}, killed by the same round ${total.sameRound}, by another shooter's round that tick ${total.otherRound}, later ${total.later}; survive their own round ${total.down - total.sameRound} of ${total.down}; ${missionsWithWounds}/${ids.length} missions saw a man wounded`);
  }
  return 0;
}

if (isMain(import.meta.url, process.argv[1])) {
  process.exitCode = main(process.argv.slice(2), (line) => console.log(line));
}
