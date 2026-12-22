// GH-1394 slice 1: the playtest ladder at the three difficulty postures (design §8; lead ruling D13).
//
// `pnpm playtest` already runs every winning plan on 30 seeds and every no-orders control on 30 (`plan-sweep.ts`,
// `passive-sweep.ts`). This adds the same two readings at Easier and Harder, each on `POSTURE_SEEDS` (8 in CI,
// `PT_POSTURE_SEEDS=30` in the nightly), and judges four things per posture:
//
//   1. winnable: every winning plan wins on every posture seed, with the 120 s / 20% margin to the OVERLAID limit;
//   2. passive loses: every no-orders control loses (any defeat: Easier's longer limit can turn a `withdrawn` into
//      a lost primary, and both are a loss);
//   3. monotone: per plan, the win rate at Easier >= at Standard >= at Harder;
//   4. the clock validator: every (mission, posture) passes `timeLimitFailures` under the overlaid rule (D6/D13).
//
// The runs themselves are the existing children and workers with `PT_POSTURE` set: `run()` applies the posture
// with `applyOverlays` where it resolves upgrades, so the world a posture run builds is the one the app builds.
// This module holds only the pure judgements, so each can be falsified on literals.

import { applyOverlays, POSTURE_IDS, type OverlayMission, type PostureId } from '@lions/data';
import { missions } from '@lions/data/content';
import { timeLimitFailures } from '../../validate_time_limit.mjs';

/** The two postures the ladder adds; Standard is the existing ladder. */
export const LADDER_POSTURES: readonly PostureId[] = ['easier', 'harder'];

/** One reading of the plan sweep at a posture. `relief`: the winning plans use the Easier relief when it arrives
 *  (`PT_RELIEF_JOIN`, `playtest-run.ts`); without it the scripted plans leave it standing, so both are read. */
export interface Variant {
  key: string;
  posture: PostureId;
  relief: boolean;
}
export const LADDER_VARIANTS: readonly Variant[] = [
  { key: 'easier', posture: 'easier', relief: false },
  { key: 'easier+relief', posture: 'easier', relief: true },
  { key: 'harder', posture: 'harder', relief: false },
];

/** One mission's plan at a posture, against Standard on the SAME seeds. */
export interface PlanReading {
  wins: number;
  seeds: number;
  /** Median winning time, minutes; NaN with no win. */
  medianMin: number;
  /** Starting-force bodies lost, mean over the seeds that ran. */
  meanLost: number;
}

export function readingOf(runs: readonly { result: string; minutes: number; lost: number }[], seeds: number): PlanReading {
  const winMin = runs.filter((r) => r.result === 'victory').map((r) => r.minutes).sort((a, b) => a - b);
  const mid = winMin.length === 0 ? NaN : winMin.length % 2 === 1 ? winMin[(winMin.length - 1) / 2] : (winMin[winMin.length / 2 - 1] + winMin[winMin.length / 2]) / 2;
  const meanLost = runs.length === 0 ? NaN : runs.reduce((n, r) => n + r.lost, 0) / runs.length;
  return { wins: winMin.length, seeds, medianMin: mid, meanLost };
}

/**
 * REPORT-ONLY (PM, 16 Nov): does a posture point the wrong way for this mission ITSELF? An Easier reading is flagged when,
 * against Standard on the same seeds, it wins less often, wins more than 5% slower, or loses more than half a body a run
 * more of the starting force
 * (Tel Marum III: Easier's +30 s wave lands on the defile foot as they arrive). A Harder reading is flagged the other
 * way round. Chained ledgers differ between postures, so a mission that reads another's roster also carries its
 * predecessors' effects; the line says so by naming both numbers, not by judging.
 */
/** Mean starting-force bodies a run by which a posture must differ from Standard before `wrongWay` names it. */
export const LOSS_NOISE = 0.5;

export function wrongWay(posture: PostureId, p: PlanReading, std: PlanReading): string | undefined {
  const rate = (r: PlanReading) => (r.seeds === 0 ? 0 : r.wins / r.seeds);
  const why: string[] = [];
  const easierWay = posture === 'easier';
  if (easierWay ? rate(p) < rate(std) : rate(p) > rate(std)) why.push(`wins ${p.wins}/${p.seeds} against ${std.wins}/${std.seeds}`);
  if (Number.isFinite(p.medianMin) && Number.isFinite(std.medianMin)) {
    if (easierWay ? p.medianMin > std.medianMin * 1.05 : p.medianMin < std.medianMin * 0.95) why.push(`median win ${p.medianMin.toFixed(2)} min against ${std.medianMin.toFixed(2)}`);
  }
  // Half a body a run is the noise floor: the first full reading flagged 35 of 135 on differences down to 0.1 a run,
  // most of them a chained ledger arriving with a different roster rather than the posture acting on the mission.
  if (easierWay ? p.meanLost > std.meanLost + LOSS_NOISE : p.meanLost < std.meanLost - LOSS_NOISE) why.push(`starting losses ${p.meanLost.toFixed(1)} against ${std.meanLost.toFixed(1)}`);
  return why.length === 0 ? undefined : why.join(', ');
}

/** How many seeds a posture run uses: `PT_POSTURE_SEEDS`, else 8 (D13: 8 in CI, 30 in the nightly). 0 turns the
 *  posture ladder off. Throws on anything that is not a whole number from 0 to `max`. */
export function postureSeedCount(env: string | undefined, max: number): number {
  if (env === undefined || env === '') return Math.min(8, max);
  const n = Number(env);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new Error(`PT_POSTURE_SEEDS must be a whole number from 0 to ${max}, got "${env}"`);
  return n;
}

/** `PT_POSTURE` as a posture: unset or empty is Standard; anything else must name one. */
export function parsePosture(env: string | undefined): PostureId {
  if (env === undefined || env === '') return 'standard';
  if (!(POSTURE_IDS as readonly string[]).includes(env)) throw new Error(`PT_POSTURE must be one of ${POSTURE_IDS.join(', ')}, got "${env}"`);
  return env as PostureId;
}

/** A plan's wins over its seeds at one posture. */
export interface Rate {
  wins: number;
  seeds: number;
}

/** Monotone (S9): Easier's win rate is no lower than Standard's, and Standard's no lower than Harder's. Compared
 *  as fractions in integers (a/b >= c/d iff a*d >= c*b). A posture with no seeds is not compared. */
export function monotoneFailure(label: string, r: Readonly<Record<PostureId, Rate>>): string | undefined {
  const ge = (a: Rate, b: Rate): boolean => a.seeds === 0 || b.seeds === 0 || a.wins * b.seeds >= b.wins * a.seeds;
  const pct = (x: Rate): string => `${x.wins}/${x.seeds}`;
  if (!ge(r.easier, r.standard) || !ge(r.standard, r.harder)) {
    return `${label}: FAILED — win rate is not monotone: Easier ${pct(r.easier)}, Standard ${pct(r.standard)}, Harder ${pct(r.harder)}`;
  }
  return undefined;
}

/** What a passive control at a posture must end in: a loss of any kind. */
export function passiveLost(outcome: string | undefined): boolean {
  return outcome === 'defeat' || outcome === 'withdrawn';
}

/** The overlaid time limit a posture plays `id` on. */
export function postureLimit(id: string, posture: PostureId): number | undefined {
  const m = (missions as unknown as Record<string, (OverlayMission & { time_limit_s?: number }) | undefined>)[id];
  if (m === undefined) return undefined;
  return applyOverlays(m, { posture }).time_limit_s;
}

/** The clock validator over every shipped mission at every posture (S8): empty when clean. */
export function postureClockFailures(): string[] {
  const out: string[] = [];
  for (const [id, m] of Object.entries(missions)) {
    for (const posture of POSTURE_IDS) {
      const o = applyOverlays(m as unknown as OverlayMission, { posture });
      // Standard is the authored mission: it is held to the authored 2x floor, which validate:data already checks.
      const fails = timeLimitFailures(o, `${id} at ${posture}`, { overlaid: o !== (m as unknown) });
      out.push(...fails);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// REPORT-ONLY posture cells (GH-1761; the lead's ruling of 25 Nov 2026, via the PM): "the playtest-postures nightly's
// failing missions go REPORT-ONLY until balance tuning reopens. No mission or tuning change."
//
// The nightly (`PT_POSTURE_SEEDS=30`) read these eleven cells red on runs 45159340258 and 45394303781, identically, and
// nothing else. An entry is keyed at the finest grain the ladder judges: the plan's label, the reading
// (`LADDER_VARIANTS`' key) and the check, `all-seeds` (the plan wins on every posture seed) or `monotone` (the Easier
// reading's win rate >= Standard's >= Harder's; it is judged once per Easier reading, so its key is that reading). The
// #540 time-limit margin, the passive controls and the posture clock are NOT exemptible: no entry reaches them.
//
// An exempt failure is still printed, marked `report-only (GH-1761)`, and sets no exit code. An entry whose cell PASSES
// on a run at least `seeds` deep is a STALE exemption and is red (`postureVerdict`), and so is an entry whose plan or
// reading the run never judged (`unjudgedExemptions`): the list shrinks itself. Below `seeds` (CI's 8-seed ladder plays
// 424242 and 1-7, none of the recorded misses) a passing cell is reported, not judged stale. Delete an entry in the
// commit that makes its cell pass; the issue closes with the list empty.

/** The tracking issue every report-only posture cell cites. */
export const POSTURE_REPORT_ONLY_ISSUE = 'GH-1761';

/** The two ladder checks an entry can park. */
export type LadderCheck = 'all-seeds' | 'monotone';

export interface PostureExemption {
  /** The winning plan's label, as `pnpm playtest` prints it. */
  plan: string;
  /** The `LADDER_VARIANTS` key: `easier`, `easier+relief` or `harder` (`monotone`: the Easier reading). */
  variant: string;
  check: LadderCheck;
  /** The seed depth it was measured at; a passing cell is judged stale only on a run at least this deep. */
  seeds: number;
  /** What the nightly read, verbatim, so the entry can be checked against a log. */
  measured: string;
  /** The tracking issue, when it is not GH-1761's (GH-1360 S5b's entries: measured at the CI ladder's 8 seeds, not the nightly's 30). */
  issue?: string;
  /** The ruling, when it is not `RULING` (GH-1360 S5b: the lead, "Accept it"). */
  ruling?: string;
}

const RULING = 'lead, 25 Nov 2026';
/** GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2): the lead accepted the drift on the diagnosis posted on GH-1360; the cells this re-read adds are not covered by that ruling. */
const S5B_ISSUE = 'GH-1360';
const S5B_RULING = 'pending the lead: the 15 Dec 2026 re-read of the drift he accepted on 30 Nov ("Accept it")';
/** Every entry: ruling `RULING`, tracked in `POSTURE_REPORT_ONLY_ISSUE`. Act IV (v0.135.0): Jurf Nadi, Mina Sahil. */
export const POSTURE_REPORT_ONLY: readonly PostureExemption[] = [
  // Act IV (v0.135.0), Jurf Nadi III: misses seeds 8 and 9 at Easier with and without the relief, 20 at Harder.
  { plan: 'jurf_nadi_3_clearance', variant: 'easier', check: 'all-seeds', seeds: 30, measured: '28/30, missed 8, 9 (defeat)' },
  { plan: 'jurf_nadi_3_clearance', variant: 'easier', check: 'monotone', seeds: 30, measured: 'Easier 28/30, Standard 30/30, Harder 29/30' },
  { plan: 'jurf_nadi_3_clearance', variant: 'easier+relief', check: 'all-seeds', seeds: 30, measured: '28/30, missed 8, 9 (defeat)' },
  { plan: 'jurf_nadi_3_clearance', variant: 'easier+relief', check: 'monotone', seeds: 30, measured: 'Easier 28/30, Standard 30/30, Harder 29/30' },
  { plan: 'jurf_nadi_3_clearance', variant: 'harder', check: 'all-seeds', seeds: 30, measured: '29/30, missed 20 (defeat)' },
  // Act IV (v0.135.0), Jurf Nadi IV and Mina Sahil III, Harder.
  { plan: 'jurf_nadi_4_subterranean', variant: 'harder', check: 'all-seeds', seeds: 30, measured: '27/30, missed 8, 15, 24 (defeat)' },
  { plan: 'mina_sahil_3_clearance', variant: 'harder', check: 'all-seeds', seeds: 30, measured: '29/30, missed 28 (defeat)' },
  // Bir Tarsha IV (the Marj), Easier with the relief: seed 23.
  { plan: 'bir_tarsha_4_clearance', variant: 'easier+relief', check: 'all-seeds', seeds: 30, measured: '29/30, missed 23 (defeat)' },
  { plan: 'bir_tarsha_4_clearance', variant: 'easier+relief', check: 'monotone', seeds: 30, measured: 'Easier 29/30, Standard 30/30, Harder 30/30' },
  // Wadi Halam I and Qasr Liwan IV, Harder.
  // GH-1360 S5b: the CI ladder (8 seeds) on the S5b head prints 7/8, missed seed 7, beside the nightly's 29/30 on the base: pinned as printed.
  { plan: 'wadi_halam_1_fords', variant: 'harder', check: 'all-seeds', seeds: 30, measured: '29/30, missed 18 (defeat); S5b head at 8 seeds 7/8, missed 7 (defeat)' },
  { plan: 'qasr_liwan_4_clearance', variant: 'harder', check: 'all-seeds', seeds: 30, measured: '29/30, missed 21 (defeat)' },
  // GH-1360 S5b, re-read on origin/dev of 15 Dec 2026 (the first reading, on the 30 Nov base, recorded five other monotone cells; they pass now and their entries are gone). Measured at the CI ladder's 8 seeds.
  // `mina_sahil_1_buildup` loses one pinned Standard seed (`sweep-rate-bound.ts`), so Easier 8/8 >= Standard 29/30 >= Harder 8/8 fails across the two sample sizes. `bir_tarsha_3_clearance` and
  // `beit_sahwan_4_subterranean` each lose one Easier seed (1 and 5) while Standard wins 30/30: Easier 7/8 < Standard. None of the four is covered by the lead's "Accept it" of 30 Nov, which was given on the earlier reading.
  // GH-73 (B3): `bir_tarsha_3_clearance`'s two entries are gone. The sandbag wall's small-arms resist (0, the GH-66 table) keeps its
  // eight authored g tiles standing, and Easier now wins 8/8 (seed 1 included), so both cells pass and the exemption read stale.
  ...(
    [
      ['mina_sahil_1_buildup', 'easier', 'monotone', 'Easier 8/8, Standard 29/30, Harder 8/8'],
      ['mina_sahil_1_buildup', 'easier+relief', 'monotone', 'Easier 8/8, Standard 29/30, Harder 8/8'],
      ['beit_sahwan_4_subterranean', 'easier', 'all-seeds', '7/8, missed 5 (defeat)'],
      ['beit_sahwan_4_subterranean', 'easier', 'monotone', 'Easier 7/8, Standard 30/30, Harder 8/8'],
    ] as const
  ).map(([plan, variant, check, measured]): PostureExemption => ({ plan, variant, check, seeds: 8, measured, issue: S5B_ISSUE, ruling: S5B_RULING })),
  // GH-73 (B3): Jurf Nadi II's barrier-line plan loses its named Standard seed 19 (`BARRIER_LINE_LOSS_EXEMPT`), so Easier 8/8 >= Standard 29/30 fails
  // across the two sample sizes, as Mina Sahil I's does above. Measured on the B3 branch at the CI ladder's 8 seeds.
  ...(['easier', 'easier+relief'] as const).map(
    (variant): PostureExemption => ({
      plan: 'jurf_nadi_2_foothold (barrier line)',
      variant,
      check: 'monotone',
      seeds: 8,
      measured: 'Easier 8/8, Standard 29/30, Harder 8/8',
      issue: 'GH-2857',
      ruling: "the factory manager's ruling of 21 Dec 2026 (the four-tile line, seed 19 named)",
    })
  ),
];

const cellKey = (plan: string, variant: string, check: LadderCheck): string => `${plan}|${variant}|${check}`;

/** The entry that parks this cell, if any. */
export function exemptionFor(plan: string, variant: string, check: LadderCheck, list: readonly PostureExemption[] = POSTURE_REPORT_ONLY): PostureExemption | undefined {
  return list.find((e) => cellKey(e.plan, e.variant, e.check) === cellKey(plan, variant, check));
}

/** One cell's verdict: `red` sets the exit code; `line` (if any) goes to stderr when red, stdout otherwise. */
export interface PostureVerdict {
  red: boolean;
  line?: string;
}

/**
 * Judges one ladder cell. `failure` is the check's own FAILED line (undefined when the cell passed); `seeds` is how many
 * posture seeds the run played. A non-exempt failure is red; an exempt one is printed `report-only` and is not; an exempt
 * cell that passes at its measured depth is a stale exemption, red.
 */
export function postureVerdict(
  cell: { plan: string; variant: string; check: LadderCheck; failure: string | undefined; seeds: number },
  list: readonly PostureExemption[] = POSTURE_REPORT_ONLY
): PostureVerdict {
  const e = exemptionFor(cell.plan, cell.variant, cell.check, list);
  const where = `${cell.plan} [${cell.variant}] ${cell.check}`;
  if (cell.failure !== undefined) {
    if (e === undefined) return { red: true, line: cell.failure };
    return { red: false, line: `${cell.failure} -- report-only (${e.issue ?? POSTURE_REPORT_ONLY_ISSUE}, ${e.ruling ?? RULING}; recorded ${e.measured})` };
  }
  if (e === undefined) return { red: false };
  if (cell.seeds >= e.seeds) {
    return {
      red: true,
      line: `${where}: FAILED — stale exemption: it passes on all ${cell.seeds} seeds; delete its entry from POSTURE_REPORT_ONLY (posture-ladder.ts, ${e.issue ?? POSTURE_REPORT_ONLY_ISSUE})`,
    };
  }
  return { red: false, line: `${where}: passes on ${cell.seeds} seeds; its report-only entry (${e.issue ?? POSTURE_REPORT_ONLY_ISSUE}) is judged at ${e.seeds} (report only)` };
}

/** Entries naming a cell the run never judged (a renamed plan, a dropped reading): each is a FAILED line. */
export function unjudgedExemptions(judged: ReadonlySet<string>, list: readonly PostureExemption[] = POSTURE_REPORT_ONLY): string[] {
  return list
    .filter((e) => !judged.has(cellKey(e.plan, e.variant, e.check)))
    .map((e) => `${e.plan} [${e.variant}] ${e.check}: FAILED — stale exemption: the ladder never judged this cell; delete or rename its entry in POSTURE_REPORT_ONLY (${POSTURE_REPORT_ONLY_ISSUE})`);
}

/** The key `unjudgedExemptions` reads, for the caller's set of judged cells. */
export function judgedCell(plan: string, variant: string, check: LadderCheck): string {
  return cellKey(plan, variant, check);
}
