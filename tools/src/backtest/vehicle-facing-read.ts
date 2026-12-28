// GH-3311 (REPORT-ONLY): which runs the vehicle facing report reads, and the page it prints. Pure.
import { facingTable, sumRows, type FacingRow } from './vehicle-facing';

/** One `run()` of `playtest-run.ts`, as the tap saw it. */
export interface WatchedRun {
  id: string;
  label: string;
  expect: 'victory' | 'defeat' | 'ongoing';
  result: 'ongoing' | 'victory' | 'defeat';
  minutes: number;
  rows: FacingRow[];
}

/** One world the tap watched. `index` is `runLog`'s length when it began: the place its run takes there, unless the ladder drops that
 *  run again (its report-only runs are taken out of the log), when the next run's world has the same index. */
export interface WatchedWorld {
  index: number;
  ticks: number;
  rows: FacingRow[];
}

/** Each logged run with its own world: the last one begun at its place, which must have ended on the run's own last tick. */
export function watchedRuns(log: readonly (Omit<WatchedRun, 'rows'> & { endTick: number })[], worlds: readonly WatchedWorld[]): WatchedRun[] {
  const at = new Map(worlds.map((w) => [w.index, w])); // a later world of the same index takes the place
  return log.map(({ id, label, expect, result, minutes, endTick }, i) => {
    const w = at.get(i);
    if (w === undefined || w.ticks !== endTick) throw new Error(`run ${i} (${label}) ended on tick ${endTick}, and its world on ${w?.ticks ?? 'none'}`);
    return { id, label, expect, result, minutes, rows: w.rows };
  });
}

/** One seed: the winning plans it played, how many of them won, and their rows added up. */
export interface SeedSummary {
  seed: number;
  missions: string[];
  won: number;
  minutes: number;
  rows: FacingRow[];
}

/** A mission's own winning plan: the run whose label is the mission's id. A control, a probe or a replay has another label. */
export function isWinningPlan(r: WatchedRun): boolean {
  return r.expect === 'victory' && r.label === r.id;
}

export function summaryOf(seed: number, runs: readonly WatchedRun[]): SeedSummary {
  const mine = runs.filter(isWinningPlan);
  const missions = mine.map((r) => r.id).sort();
  const twice = missions.find((m, i) => m === missions[i + 1]);
  if (twice !== undefined) throw new Error(`the ladder plays the winning plan of ${twice} more than once: which one should count?`);
  return {
    seed,
    missions,
    won: mine.filter((r) => r.result === 'victory').length,
    minutes: mine.reduce((n, r) => n + r.minutes, 0),
    rows: sumRows(mine.flatMap((r) => r.rows)),
  };
}

/** The page. `failed` names the seeds that gave no reading; the figures then stand on the rest, and the page says so. */
export function facingReport(seeds: readonly SeedSummary[], failed: readonly number[]): string {
  const missions = new Set(seeds.flatMap((s) => s.missions));
  const plays = seeds.reduce((n, s) => n + s.missions.length, 0);
  const won = seeds.reduce((n, s) => n + s.won, 0);
  const short = seeds.filter((s) => s.missions.length < missions.size);
  const rows = sumRows(seeds.flatMap((s) => s.rows));
  const theirs = rows.filter((r) => r.side === 1);
  const most = theirs.reduce<FacingRow | undefined>((a, r) => (a === undefined || r.legs > a.legs ? r : a), undefined);
  const fled = (side: number): number => rows.filter((r) => r.side === side).reduce((n, r) => n + r.fled, 0);
  const minutes = seeds.reduce((n, s) => n + s.minutes, 0);
  return [
    `Vehicle facing over the winning plans: ${missions.size} missions, seeds ${seeds.map((s) => s.seed).join(', ') || 'none'}; ${plays} plays, ${won} won, ${minutes.toFixed(0)} minutes of play.`,
    ...(failed.length > 0 ? [`NO READING from seed ${failed.join(', ')}: the figures leave ${failed.length === 1 ? 'it' : 'them'} out.`] : []),
    ...short.map((s) => `Seed ${s.seed} played ${s.missions.length} of the ${missions.size} missions: the figures are short by the rest.`),
    '',
    facingTable(rows),
    '',
    'These are scripted plans, not players: they give few orders, rarely pull a vehicle back, and know where the enemy is. The figures say how often this happens in them, not how often a player sees it.',
    '',
    ...(most !== undefined && most.legs > 0
      ? [`Read the enemy's legs with care: ${most.legs} of ${theirs.reduce((n, r) => n + r.legs, 0)} are ${most.type}'s. A patrol turns back at each end of its beat, and a beat can be a few tiles, so every turn-back counts as a leg with its goal behind.`, '']
      : []),
    'Over 45° and over 90°: the share of the time moving in which the hull pointed that far off the way it went. Goal behind: the order\'s goal was 120° or more off the nose. Enemy ahead: an identified enemy that can still fight, inside 60° of the nose and within the vehicle\'s own sight, when the order came. Rear shown: the rear arc then did come round to one of them; an attack-move that halts to fight, or a new order, can end the turn before that. A unit that arrives already driving has that first leg left out of the legs.',
    '',
    `Left out: ${fled(0)} of the player's and ${fled(1)} of the enemy's legs that began while the vehicle had broken and was running. Nobody ordered those; the sim sends it straight away from the enemy.`,
    '',
    'Hits: rounds that met armour, and in brackets how many went through; the rest bounced and did no damage to the hull. The turn ends when the hull is within 45° of its way, which can be before the rear has come round to the enemy, so read the two rear columns together. The sim raises no such event for a soft vehicle, so its hits are not measured and the totals leave it out. The definitions are in the header of `tools/src/backtest/vehicle-facing.ts`.',
  ].join('\n');
}
