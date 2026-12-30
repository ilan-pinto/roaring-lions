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
  if (env === undefined || env === '') return Math.min(CI_POSTURE_SEEDS, max);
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
// GH-3091: the ladder runs at two depths, CI's 8 seeds (424242 and 1-7) and the nightly's 30 (those and 8-29), and a cell
// may fail at one of them only. Each entry names the `depth` it holds for: `ci`, `nightly` or `both`. At a depth it holds
// for, a failure is still printed, marked `report-only`, and sets no exit code unless it reads worse than accepted (GH-3220, below), and a PASS is a STALE exemption, red
// (`postureVerdict`). At the other depth it holds for nothing: a failure is red, a pass is reported. A run at any other
// depth (a hand run with `PT_POSTURE_SEEDS`) judges no entry stale. An entry whose plan or reading the run never judged,
// or whose depth word nobody runs, is red too (`unjudgedExemptions`): the list shrinks itself. Delete an entry, or narrow
// its depth, in the commit that makes its cell pass; the issue closes with the list empty.
//
// GH-3220: a cell is accepted AT its recorded figure, not at any. Each entry carries `accepted`, the games won for every depth it holds at, and a failing
// cell that reads worse is red with both figures. All-seeds: fewer games won. Monotone records three counts (Easier and Harder on the depth's seeds,
// Standard on all 30): worse is any of them lower, or either inversion (Easier under Standard, Standard under Harder) larger. A reading that differs,
// is no worse and still fails is reported, so the entry can be raised or taken out. A hand run at another depth has no figure to compare.

/** The seeds CI's ladder plays a posture on (`postureSeedCount`'s default). */
export const CI_POSTURE_SEEDS = 8;
/** The seeds the `playtest-postures-nightly` workflow plays a posture on. */
export const NIGHTLY_POSTURE_SEEDS = 30;
const EXEMPTION_DEPTHS = ['ci', 'nightly', 'both'] as const;
export type ExemptionDepth = (typeof EXEMPTION_DEPTHS)[number];

/** The tracking issue every report-only posture cell cites. */
export const POSTURE_REPORT_ONLY_ISSUE = 'GH-1761';

/** The two ladder checks an entry can park. */
export type LadderCheck = 'all-seeds' | 'monotone';

/** A monotone cell's games won: Easier and Harder of the depth's seeds, Standard of all 30. */
export type MonotoneWins = Readonly<Record<PostureId, number>>;
/** What an entry is accepted at: games won (`all-seeds`), or the three counts (`monotone`). */
export type AcceptedFigure = number | MonotoneWins;

export interface PostureExemption {
  /** The winning plan's label, as `pnpm playtest` prints it. */
  plan: string;
  /** The `LADDER_VARIANTS` key: `easier`, `easier+relief` or `harder` (`monotone`: the Easier reading). */
  variant: string;
  check: LadderCheck;
  /** The ladder depth the cell fails at, so the one the entry holds for. */
  depth: ExemptionDepth;
  /** The accepted figure for each depth the entry holds at; a cell that reads worse is red (GH-3220). */
  accepted: Readonly<Partial<Record<'ci' | 'nightly', AcceptedFigure>>>;
  /** What the ladder read, verbatim, so the entry can be checked against a log. */
  measured: string;
  /** The tracking issue, when it is not GH-1761's (GH-3091's twelve, the barrier line's GH-2857, save epoch 11's GH-3158). */
  issue?: string;
  /** The ruling, when it is not `RULING` (GH-3091: the lead, "Accept them"; the other two: the factory manager). */
  ruling?: string;
}

const RULING = 'lead, 25 Nov 2026';
const LADDER_ISSUE = 'GH-3091';
/**
 * The lead's ruling of 27 Dec 2026 on the nine cells read on dev of 26 Dec (GH-3091). It covers those nine only. Four of them
 * still fail on the save-epoch-11 tree and keep their entries; the other five pass there and are gone (below).
 */
const LADDER_RULING = 'lead, 27 Dec 2026 ("Accept them")';
/**
 * The lead's second ruling of 27 Dec 2026 (GH-3091), on four plans that win every seed on dev and each lose one game in 30
 * on the save-epoch-11 tree. It covers those eight cells only.
 */
const EPOCH_11_RULING = 'lead, 27 Dec 2026 ("Accept them"), on the four plans read on the save-epoch-11 tree';
/**
 * Every reading below was taken on the save-epoch-11 tree on 27 Dec 2026, at both depths: CI's 8 seeds and the nightly's 30
 * (the rules, the fog and the player's breach read the same, line for line). `nightly` entries miss seeds CI does not play. A
 * monotone cell can fail at CI's depth while each posture wins its 8: the ladder holds CI's 8 Easier and Harder seeds against
 * all 30 Standard ones.
 *
 * Against dev of 26 Dec 2026 (GH-3091) the epoch-11 rules took ten entries out, each because its cell now passes at the depth
 * it held for: Qasr Liwan IV at Harder (30/30); GH-1360 S5b's four (`mina_sahil_1_buildup` monotone at both Easier readings,
 * `bir_tarsha_3_clearance` at Easier, both checks); and five of the nine of GH-3091 (`mina_sahil_3_clearance` at both Easier
 * readings, both checks, and `ein_qasab_3_buildup` at Harder). Jurf Nadi III's two monotone entries hold for the nightly only
 * now: Standard wins all 30 seeds there, so CI's 8 against 30 is monotone.
 *
 * The epoch-11 rules also turned four plans red at the nightly's depth that dev wins on every seed. The lead accepted them on
 * 27 Dec 2026 (`EPOCH_11_RULING`); their eight entries are below.
 *
 * A cell is parked AT its recorded figure (`accepted`, GH-3220), not at any: one that reads worse is red.
 */
export const POSTURE_REPORT_ONLY: readonly PostureExemption[] = [
  // Act IV (v0.135.0), Jurf Nadi III and IV.
  { plan: 'jurf_nadi_3_clearance', variant: 'easier', check: 'all-seeds', depth: 'nightly', accepted: { nightly: 28 }, measured: '28/30, missed 8, 9 (defeat)' },
  { plan: 'jurf_nadi_3_clearance', variant: 'easier', check: 'monotone', depth: 'nightly', accepted: { nightly: { easier: 28, standard: 30, harder: 29 } }, measured: 'Easier 28/30, Standard 30/30, Harder 29/30' },
  { plan: 'jurf_nadi_3_clearance', variant: 'easier+relief', check: 'all-seeds', depth: 'nightly', accepted: { nightly: 29 }, measured: '29/30, missed 9 (defeat)' },
  { plan: 'jurf_nadi_3_clearance', variant: 'easier+relief', check: 'monotone', depth: 'nightly', accepted: { nightly: { easier: 29, standard: 30, harder: 29 } }, measured: 'Easier 29/30, Standard 30/30, Harder 29/30' },
  { plan: 'jurf_nadi_3_clearance', variant: 'harder', check: 'all-seeds', depth: 'nightly', accepted: { nightly: 29 }, measured: '29/30, missed 27 (defeat)' },
  { plan: 'jurf_nadi_4_subterranean', variant: 'harder', check: 'all-seeds', depth: 'nightly', accepted: { nightly: 29 }, measured: '29/30, missed 9 (defeat)' },
  // Wadi Halam I, Harder: it misses seed 7, one CI plays.
  { plan: 'wadi_halam_1_fords', variant: 'harder', check: 'all-seeds', depth: 'both', accepted: { ci: 7, nightly: 29 }, measured: '29/30, missed 7 (defeat)' },
  // GH-3091: the four of the nine cells the lead accepted on 27 Dec 2026 that still fail. All pass CI's eight seeds.
  ...(
    [
      ['bir_tarsha_2_foothold', 'easier', 'all-seeds', 29, '29/30, missed 16 (defeat)'],
      ['bir_tarsha_2_foothold', 'easier', 'monotone', { easier: 29, standard: 30, harder: 29 }, 'Easier 29/30, Standard 30/30, Harder 29/30'],
      ['bir_tarsha_2_foothold', 'harder', 'all-seeds', 29, '29/30, missed 18 (defeat)'],
      ['khan_rafid_4_clearance', 'harder', 'all-seeds', 28, '28/30, missed 14, 16 (defeat)'],
    ] as const
  ).map(([plan, variant, check, nightly, measured]): PostureExemption => ({ plan, variant, check, depth: 'nightly', accepted: { nightly }, measured, issue: LADDER_ISSUE, ruling: LADDER_RULING })),
  // GH-3091, save epoch 11: four plans that win all 30 seeds on dev of 26 Dec 2026 and lose one game in 30 on this tree, each in one posture and none
  // on Standard: Umm Zeitoun III at Easier (seed 25), Bir Tarsha III and Jurf Nadi II at Easier with the relief (13, 20), Wadi Halam V at Harder (18, with
  // the issued force and the bought one). Three of them then read Easier below Standard. All pass CI's eight seeds. Which joined rule cost each seed was
  // not read: the tree joins 25 slices, and a 30-seed run of one is ten minutes.
  ...(
    [
      ['umm_zeitoun_3_clearance', 'easier', 'all-seeds', 29, '29/30, missed 25 (defeat)'],
      ['umm_zeitoun_3_clearance', 'easier', 'monotone', { easier: 29, standard: 30, harder: 30 }, 'Easier 29/30, Standard 30/30, Harder 30/30'],
      ['bir_tarsha_3_clearance', 'easier+relief', 'all-seeds', 29, '29/30, missed 13 (defeat)'],
      ['bir_tarsha_3_clearance', 'easier+relief', 'monotone', { easier: 29, standard: 30, harder: 30 }, 'Easier 29/30, Standard 30/30, Harder 30/30'],
      ['jurf_nadi_2_foothold', 'easier+relief', 'all-seeds', 29, '29/30, missed 20 (defeat)'],
      ['jurf_nadi_2_foothold', 'easier+relief', 'monotone', { easier: 29, standard: 30, harder: 30 }, 'Easier 29/30, Standard 30/30, Harder 30/30'],
      ['wadi_halam_5_depot', 'harder', 'all-seeds', 29, '29/30, missed 18 (defeat)'],
      ['wadi_halam_5_depot (bought)', 'harder', 'all-seeds', 29, '29/30, missed 18 (defeat)'],
    ] as const
  ).map(([plan, variant, check, nightly, measured]): PostureExemption => ({ plan, variant, check, depth: 'nightly', accepted: { nightly }, measured, issue: LADDER_ISSUE, ruling: EPOCH_11_RULING })),
  // GH-73 (B3): Jurf Nadi II's barrier-line plan loses its named Standard seed 19 (`BARRIER_LINE_LOSS_EXEMPT`), so Standard 29/30 is under
  // Harder's rate at either depth (8/8 at CI's, 30/30 at the nightly's).
  ...(['easier', 'easier+relief'] as const).map(
    (variant): PostureExemption => ({
      plan: 'jurf_nadi_2_foothold (barrier line)',
      variant,
      check: 'monotone',
      depth: 'both',
      accepted: { ci: { easier: 8, standard: 29, harder: 8 }, nightly: { easier: 30, standard: 29, harder: 30 } },
      measured: 'CI: Easier 8/8, Standard 29/30, Harder 8/8; nightly: Easier 30/30, Standard 29/30, Harder 30/30',
      issue: 'GH-2857',
      ruling: "the factory manager's ruling of 21 Dec 2026 (the four-tile line, seed 19 named)",
    })
  ),
  // Save epoch 11: Jurf Nadi IV loses its pinned Standard seed 15 (`SWEEP_PINNED_MISSES`, with the cause), so Standard 29/30 is under Harder's 8/8
  // at CI's depth. At the nightly's Harder wins 29/30 and the cell is monotone, so the entry holds for CI only.
  ...(['easier', 'easier+relief'] as const).map(
    (variant): PostureExemption => ({
      plan: 'jurf_nadi_4_subterranean',
      variant,
      check: 'monotone',
      depth: 'ci',
      accepted: { ci: { easier: 8, standard: 29, harder: 8 } },
      measured: 'Easier 8/8, Standard 29/30, Harder 8/8',
      issue: 'GH-3158',
      ruling: "the factory manager, 25 Dec 2026 (seed 15 named: an approved rule working as meant)",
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

/** Which of the two ladders a run of `seeds` posture seeds is; undefined for a hand run at another depth. */
function depthOf(seeds: number): 'ci' | 'nightly' | undefined {
  return seeds === CI_POSTURE_SEEDS ? 'ci' : seeds === NIGHTLY_POSTURE_SEEDS ? 'nightly' : undefined;
}

/** One judged ladder cell: what the check said, and the games it counted. */
export type LadderCell = { plan: string; variant: string; failure: string | undefined; seeds: number } & (
  | { check: 'all-seeds'; won: number }
  | { check: 'monotone'; won: Readonly<Record<PostureId, Rate>> }
);

/** The all-seeds cell of a plan at one reading, from its wins over the posture seeds. */
export function allSeedsCell(plan: string, variant: string, r: Rate): LadderCell {
  const failure = r.wins < r.seeds ? `${plan} [${variant}]: FAILED — the plan does not win on every ${variant} seed` : undefined;
  return { plan, variant, check: 'all-seeds', seeds: r.seeds, won: r.wins, failure };
}

/** The monotone cell of a plan at an Easier reading; `seeds` is the posture's, Standard's own is inside its rate. */
export function monotoneCell(plan: string, variant: string, rates: Readonly<Record<PostureId, Rate>>): LadderCell {
  return { plan, variant, check: 'monotone', seeds: rates.easier.seeds, won: rates, failure: monotoneFailure(`${plan} [${variant}]`, rates) };
}

/** The read figure against the accepted one (GH-3220): `worse` is red, `differs` is reported. Undefined when `accepted` is not this cell's kind of figure. */
function againstAccepted(cell: LadderCell, accepted: AcceptedFigure): { how: 'same' | 'differs' | 'worse'; reads: string; was: string } | undefined {
  if (cell.check === 'all-seeds') {
    if (typeof accepted !== 'number') return undefined;
    const how = cell.won < accepted ? 'worse' : cell.won > accepted ? 'differs' : 'same';
    return { how, reads: `${cell.won}/${cell.seeds}`, was: `${accepted}/${cell.seeds}` };
  }
  if (typeof accepted === 'number') return undefined;
  const read = cell.won;
  const was: Readonly<Record<PostureId, Rate>> = {
    easier: { wins: accepted.easier, seeds: cell.seeds },
    standard: { wins: accepted.standard, seeds: NIGHTLY_POSTURE_SEEDS },
    harder: { wins: accepted.harder, seeds: cell.seeds },
  };
  // How far the second rate is above the first: the size of an inversion, 0 when there is none.
  const gap = (a: Rate, b: Rate): number => Math.max(0, b.wins * a.seeds - a.wins * b.seeds) / (a.seeds * b.seeds);
  const lower = POSTURE_IDS.some((p) => read[p].wins < was[p].wins);
  const wider = gap(read.easier, read.standard) > gap(was.easier, was.standard) || gap(read.standard, read.harder) > gap(was.standard, was.harder);
  const same = POSTURE_IDS.every((p) => read[p].wins === was[p].wins);
  const text = (r: Readonly<Record<PostureId, Rate>>): string =>
    `Easier ${r.easier.wins}/${r.easier.seeds}, Standard ${r.standard.wins}/${r.standard.seeds}, Harder ${r.harder.wins}/${r.harder.seeds}`;
  return { how: lower || wider ? 'worse' : same ? 'same' : 'differs', reads: text(read), was: text(was) };
}

/**
 * Judges one ladder cell. `failure` is the check's own FAILED line (undefined when the cell passed); `seeds` is how many
 * posture seeds the run played. A failure with no entry for this run's depth is red; with one it is printed `report-only`
 * and is not, unless it reads worse than the entry's accepted figure (GH-3220); a cell that passes at a depth its entry
 * holds for is a stale exemption, red.
 */
export function postureVerdict(
  cell: LadderCell,
  list: readonly PostureExemption[] = POSTURE_REPORT_ONLY
): PostureVerdict {
  const e = exemptionFor(cell.plan, cell.variant, cell.check, list);
  const where = `${cell.plan} [${cell.variant}] ${cell.check}`;
  const depth = depthOf(cell.seeds);
  // A hand run (no depth) is parked by any entry with a depth anybody runs.
  const holds = e !== undefined && EXEMPTION_DEPTHS.includes(e.depth) && (depth === undefined || e.depth === 'both' || e.depth === depth);
  if (cell.failure !== undefined) {
    if (e === undefined) return { red: true, line: cell.failure };
    if (!holds) return { red: true, line: `${cell.failure} -- its entry in POSTURE_REPORT_ONLY holds for ${e.depth} only, and this run is ${depth ?? `at ${cell.seeds} seeds`}` };
    const cited = `${e.issue ?? POSTURE_REPORT_ONLY_ISSUE}, ${e.ruling ?? RULING}; recorded ${e.measured}`;
    const parked = `${cell.failure} -- report-only (${cited})`;
    if (depth === undefined) return { red: false, line: parked };
    const accepted = e.accepted[depth];
    const c = accepted === undefined ? undefined : againstAccepted(cell, accepted);
    if (c === undefined) return { red: true, line: `${cell.failure} -- its entry in POSTURE_REPORT_ONLY records no accepted figure for ${depth}` };
    if (c.how === 'worse') return { red: true, line: `${cell.failure} -- worse than accepted: reads ${c.reads}, accepted ${c.was} (${cited})` };
    if (c.how === 'same') return { red: false, line: parked };
    return { red: false, line: `${parked} -- now reads ${c.reads}, not the accepted ${c.was}, and no worse: update the figure or remove the entry` };
  }
  if (e === undefined) return { red: false };
  if (depth !== undefined && holds) {
    return {
      red: true,
      line: `${where}: FAILED — stale exemption: it passes on all ${cell.seeds} seeds; delete its entry from POSTURE_REPORT_ONLY (posture-ladder.ts, ${e.issue ?? POSTURE_REPORT_ONLY_ISSUE})`,
    };
  }
  return { red: false, line: `${where}: passes on ${cell.seeds} seeds; its report-only entry (${e.issue ?? POSTURE_REPORT_ONLY_ISSUE}) holds for ${e.depth} only (report only)` };
}

/** Entries no run can judge: a cell the ladder never played (a renamed plan, a dropped reading), or a depth word nobody
 *  runs. Each is a FAILED line. */
export function unjudgedExemptions(judged: ReadonlySet<string>, list: readonly PostureExemption[] = POSTURE_REPORT_ONLY): string[] {
  return list.flatMap((e) => {
    const where = `${e.plan} [${e.variant}] ${e.check}`;
    if (!EXEMPTION_DEPTHS.includes(e.depth)) return [`${where}: FAILED — unknown depth "${e.depth}" in POSTURE_REPORT_ONLY; it must be one of ${EXEMPTION_DEPTHS.join(', ')}`];
    if (judged.has(cellKey(e.plan, e.variant, e.check))) return [];
    return [`${where}: FAILED — stale exemption: the ladder never judged this cell; delete or rename its entry in POSTURE_REPORT_ONLY (${POSTURE_REPORT_ONLY_ISSUE})`];
  });
}

/** The key `unjudgedExemptions` reads, for the caller's set of judged cells. */
export function judgedCell(plan: string, variant: string, check: LadderCheck): string {
  return cellKey(plan, variant, check);
}
