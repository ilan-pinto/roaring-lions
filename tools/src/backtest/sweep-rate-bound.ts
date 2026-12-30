// GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2): the plan sweep's "a winning plan wins on every seed" contract becomes a PINNED SET of lost seeds for the two missions whose plans lose a seed
// or two once the opening dress is one row deeper (the lead, "Accept it", on the diagnosis posted on GH-1360; the Bir Tarsha II spend oracle did the same for its purse bound).
//
// Why a rate and not a repair: each lost seed was traced (GH-1360, "root cause of every lost playtest seed"). The deeper dress seats the infantry of a mixed opening
// group one row further back, which moves the first engagement by a tile or a second, and the fight then diverges as combat does; no route, unit or rule changed.
// The plans were curated against the pinned seeds (424242 and 1 to 29), and off them they already lose seeds at the old gap.
//
// The pin is the SET OF SEEDS each plan may lose, not a count: the sweep is deterministic, so a different lost seed is a different fight and must go red.
//
//   mission                    pinned 30 seeds      seeds missed (defeat)
//   jurf_nadi_4_subterranean   29/30                {15}
//
// SAVE EPOCH 11, read once on the joined tree (the rehearsal of 25 Dec 2026): `jurf_nadi_3_clearance` wins all 30 seeds there (GH-3158 won seed 5, GH-3113 wins
// seed 8), so its entry came out as stale. `jurf_nadi_4_subterranean` loses seed 15 once GH-3158 stands on the other epoch-11 branches (it wins it on GH-3158 alone):
// in Jurf Nadi III the medic walks 10 tiles to a wounded man by himself, as GH-3158's rule says, and is killed carrying him past a standing cell; the workshop then
// falls two seconds earlier (249.6 s against 251.5 s), the plan's ten-second re-order catches a newly built rifle squad at the camp, and it walks into the same cell.
// Jurf Nadi IV starts one rifle squad short and its last two routes are never charged. No rule is broken and no join is at fault; the trace is in the landing recipe.
// What the player knew (read on the joined tree, seed 15, once a second): from the pick at 148 s to 181 s neither of the two cells on the medic's way, at (25, 24) and
// (19, 24), is known to the player at all. The medic himself is the first to see the nearer one, at 178 s; it is suspected at 182 s, he is hit from 183 s, and it is
// identified at 184 s. The other is suspected at 184 s and identified at 188 s. He dies at 195.1 s. So no order given at the pick could have steered him round them.
//
// GH-3158 (medics walk up, pull and then treat): jurf_nadi_3 now wins seed 5 and `mina_sahil_1_buildup` wins all 30, so seed 5 and the
// mina_sahil_1 entry came out as stale. The history below is as it was read.
//
// RE-READ ON 15 DEC 2026, on origin/dev with the dev changes since 30 Nov in (GH-1807, GH-1907, GH-1963, GH-2206 and the rest). The first reading, on the 30 Nov base, pinned four plans
// (bir_tarsha_2 {16}, bir_tarsha_4 {23}, jurf_nadi_3 {5, 8}, mina_sahil_3 {20}) and the `apc_kipod` gate late on {16}. On today's dev bir_tarsha_2, bir_tarsha_4 and mina_sahil_3 win all 30 seeds,
// jurf_nadi_3 still loses {5, 8}, `mina_sahil_1_buildup` loses seed 9, and `apc_kipod` opens on time on every seed, so the gate allowance is gone (every gate is held to every seed again, as on dev).
// The out-of-sample counts the first reading carried (seeds 30 to 89) are not re-measured here.
//
// It is a RATCHET both ways, so it cannot rot: a lost seed outside the pinned set is red (naming it), and a pinned seed that is now WON is a stale pin, also red, naming the
// entry to tighten or delete. A plan outside the table is held to every seed, as before. A sweep shallower than 30 seeds judges only the pinned seeds it played, and never
// calls a pin stale.
//
// Not covered here, and said so: the Harder-posture rows. `wadi_halam_1_fords [harder]` (7/8, missed seed 7) is recorded in its existing report-only entry in
// `posture-ladder.ts`. `jurf_nadi_2_foothold [harder]` has no entry: the playtest prints it 8/8 on every run since (an earlier 5/8 read on GH-1360 did not reproduce; filed as GH-1917).

import { BARRIER_LINE_LOSS_EXEMPT } from './plans/barrier_line';

/** Seeds the sweep must have played before a pinned miss that was won is judged stale (the pinned set is 30 deep). */
export const SWEEP_STALE_FROM_SEEDS = 30;

/** Label -> the pinned seeds the plan loses. Literals, read off the S5b head on origin/dev of 15 Dec 2026. GH-73 (B3): plus each barrier-line
 *  plan's named losses, from their one source (`BARRIER_LINE_LOSS_EXEMPT`, plans/barrier_line.ts: Jurf Nadi II's four-tile line loses seed 19,
 *  the manager's ruling of 21 Dec 2026), under the label the playtest gives the plan. */
export const SWEEP_PINNED_MISSES: Readonly<Record<string, readonly number[]>> = {
  jurf_nadi_4_subterranean: [15],
  ...Object.fromEntries(Object.entries(BARRIER_LINE_LOSS_EXEMPT).map(([id, seeds]) => [`${id} (barrier line)`, seeds])),
};

export interface SweepVerdict {
  readonly ok: boolean;
  /** The FAILED line when not ok. */
  readonly failure?: string;
}

const list = (xs: readonly number[]): string => `{${[...xs].sort((a, b) => a - b).join(', ')}}`;

/** The seeds in `got` that are not in `want`, and those in `want` that are not in `got`. */
function difference(got: readonly number[], want: readonly number[]): { extra: number[]; missing: number[] } {
  return { extra: got.filter((s) => !want.includes(s)), missing: want.filter((s) => !got.includes(s)) };
}

/** One winning plan's verdict: it lost `missed` of the sweep's `seeds`. */
export function sweepVerdict(
  label: string,
  missed: readonly number[],
  seeds: readonly number[],
  pinned: Readonly<Record<string, readonly number[]>> = SWEEP_PINNED_MISSES
): SweepVerdict {
  const entry = Object.hasOwn(pinned, label) ? pinned[label] : [];
  const expected = entry.filter((s) => seeds.includes(s));
  const { extra, missing } = difference(missed, expected);
  if (extra.length > 0) {
    return {
      ok: false,
      failure: entry.length === 0
        ? `${label}: FAILED — the plan does not win on every seed`
        : `${label}: FAILED — the plan loses seeds ${list(extra)} that are not in its pinned set ${list(entry)} (sweep-rate-bound.ts, GH-1360 S5b)`,
    };
  }
  if (missing.length > 0 && seeds.length >= SWEEP_STALE_FROM_SEEDS) {
    return { ok: false, failure: `${label}: FAILED — stale pin: it now wins seed(s) ${list(missing)} that SWEEP_PINNED_MISSES says it loses; tighten or delete its entry (sweep-rate-bound.ts)` };
  }
  return { ok: true };
}
