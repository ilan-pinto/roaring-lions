// GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2): the plan sweep's "a winning plan wins on every seed" contract becomes a PINNED SET of lost seeds for the four
// missions whose plans lose a seed or two once the opening dress is one row deeper, and the `apc_kipod` gate's "opens on time on every seed" with it (the lead,
// "Accept it", on the diagnosis posted on GH-1360; the Bir Tarsha II spend oracle did the same for its purse bound).
//
// Why a rate and not a repair: each lost seed was traced (GH-1360, "root cause of every lost playtest seed"). The deeper dress seats the infantry of a mixed opening
// group one row further back, which moves the first engagement by a tile or a second, and the fight then diverges as combat does; no route, unit or rule changed.
// The plans were curated against the pinned seeds (424242 and 1 to 29), and off them they already lose seeds at the old gap: over seeds 30 to 89 (60 seeds each) the
// four plans won 230 of 240 on origin/dev and 224 of 240 on the S5b head.
//
// The pin is the SET OF SEEDS each plan may lose, not a count: the sweep is deterministic, so a different lost seed is a different fight and must go red.
//
//   mission                    pinned 30 seeds      seeds missed (defeat)   seeds 30-89 (60): base -> head
//   bir_tarsha_2_foothold      29/30 (was 30/30)    {16}                    54/60 -> 52/60
//   bir_tarsha_4_clearance     29/30 (was 30/30)    {23}                    59/60 -> 58/60
//   jurf_nadi_3_clearance      28/30 (was 30/30)    {5, 8}                  57/60 -> 55/60
//   mina_sahil_3_clearance     29/30 (was 30/30)    {20}                    60/60 -> 59/60
//   gate apc_kipod             opens on time 29/30  late on {16} (bir_tarsha_2's miss: one mission's stars fewer, so the 44-star gate opens one late)
//
// It is a RATCHET both ways, so it cannot rot: a lost seed outside the pinned set is red (naming it), and a pinned seed that is now WON is a stale pin, also red, naming the
// entry to tighten or delete. A plan outside the table is held to every seed, as before. A sweep shallower than 30 seeds judges only the pinned seeds it played, and never
// calls a pin stale.
//
// Not covered here, and said so: the Harder-posture rows. `wadi_halam_1_fords [harder]` (7/8, missed seed 7) is recorded in its existing report-only entry in
// `posture-ladder.ts`. `jurf_nadi_2_foothold [harder]` has no entry: the playtest prints it 8/8 on every run since (an earlier 5/8 read on GH-1360 did not reproduce; filed as GH-1917).

/** Seeds the sweep must have played before a pinned miss that was won is judged stale (the pinned set is 30 deep). */
export const SWEEP_STALE_FROM_SEEDS = 30;

/** Label -> the pinned seeds the plan loses. Literals, read off the S5b head. */
export const SWEEP_PINNED_MISSES: Readonly<Record<string, readonly number[]>> = {
  bir_tarsha_2_foothold: [16],
  bir_tarsha_4_clearance: [23],
  jurf_nadi_3_clearance: [5, 8],
  mina_sahil_3_clearance: [20],
};

/** Gate -> the seeds on which it opens one mission late. */
export const GATE_PINNED_LATE: Readonly<Record<string, readonly number[]>> = {
  apc_kipod: [16],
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

/** One unlock gate's verdict: `late` are the seeds it did not open on time, `closed` how many seeds it stayed closed one mission earlier, of `seeds`. */
export function gateVerdict(
  gate: string,
  late: readonly number[],
  closed: number,
  seeds: readonly number[],
  pinned: Readonly<Record<string, readonly number[]>> = GATE_PINNED_LATE
): SweepVerdict {
  const entry = Object.hasOwn(pinned, gate) ? pinned[gate] : [];
  const expected = entry.filter((s) => seeds.includes(s));
  const { extra, missing } = difference(late, expected);
  if (closed !== seeds.length) return { ok: false, failure: `gate ${gate}: FAILED — does not stay closed one mission earlier on every seed (${closed}/${seeds.length})` };
  if (extra.length > 0) {
    return {
      ok: false,
      failure: entry.length === 0
        ? `gate ${gate}: FAILED — does not open where it is pinned on every seed`
        : `gate ${gate}: FAILED — does not open on time on seeds ${list(extra)}, outside its pinned late set ${list(entry)}`,
    };
  }
  if (missing.length > 0 && seeds.length >= SWEEP_STALE_FROM_SEEDS) {
    return { ok: false, failure: `gate ${gate}: FAILED — stale pin: it now opens on time on seed(s) ${list(missing)} that GATE_PINNED_LATE says are late; tighten or delete its entry (sweep-rate-bound.ts)` };
  }
  return { ok: true };
}
