// GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2): the plan sweep's "a winning plan wins on every seed" contract becomes a RATE for the four
// missions whose plans lose a seed or two once the opening dress is one row deeper, and the `apc_kipod` gate's "opens on time on every seed"
// with it (the lead, "Accept it", on the diagnosis posted on GH-1360; the Bir Tarsha II spend oracle did the same for its purse bound).
//
// Why a rate and not a repair: each lost seed was traced (GH-1360, "root cause of every lost playtest seed"). The deeper dress seats the
// infantry of a mixed opening group one row further back, which moves the first engagement by a tile or a second, and the fight then diverges
// as combat does; no route, unit or rule changed. The plans were curated against the pinned seeds (424242 and 1 to 29), and off them they
// already lose seeds at the old gap: over seeds 30 to 89 (60 seeds each) the four plans won 230 of 240 on origin/dev and 224 of 240 on the S5b head.
//
// The bound is the number of sweep seeds a plan may MISS, a literal per mission, read off the pinned-seed sweep on the S5b head:
//
//   mission                    pinned 30 seeds      seeds missed (defeat)   allowance   seeds 30-89 (60): base -> head
//   bir_tarsha_2_foothold      29/30 (was 30/30)    16                      1           54/60 -> 52/60
//   bir_tarsha_4_clearance     29/30 (was 30/30)    23                      1           59/60 -> 58/60
//   jurf_nadi_3_clearance      28/30 (was 30/30)    5, 8                    2           57/60 -> 55/60
//   mina_sahil_3_clearance     29/30 (was 30/30)    20                      1           60/60 -> 59/60
//   gate apc_kipod             opens on time 29/30  16 (bir_tarsha_2's miss: one mission's stars fewer, so the 44-star gate opens one late)
//
// It is a RATCHET both ways, so it cannot rot: more misses than the allowance is red, and FEWER (down to a clean sweep) is a stale allowance, also red,
// naming the line to delete or tighten. A plan outside the table is held to every seed, as before.
//
// Not covered here, and said so: the Harder-posture rows. `jurf_nadi_2_foothold [harder]` (5/8 in the playtest) and `wadi_halam_1_fords [harder]`
// (7/8) did not reproduce in the tracer (40/40 and 38/40 on its 40 seeds); they are pinned in `posture-ladder.ts` as the playtest prints them.

/** Seeds the sweep must have played before an allowance larger than the misses is judged stale (the pinned set is 30 deep). */
export const SWEEP_STALE_FROM_SEEDS = 30;

/** Label -> the most pinned seeds the plan may lose. Literals, read off the S5b head. */
export const SWEEP_MISS_ALLOWANCE: Readonly<Record<string, number>> = {
  bir_tarsha_2_foothold: 1,
  bir_tarsha_4_clearance: 1,
  jurf_nadi_3_clearance: 2,
  mina_sahil_3_clearance: 1,
};

/** Gate -> the most seeds it may open one mission late. */
export const GATE_LATE_ALLOWANCE: Readonly<Record<string, number>> = {
  apc_kipod: 1,
};

export interface SweepVerdict {
  readonly ok: boolean;
  /** The FAILED line when not ok. */
  readonly failure?: string;
}

/** One winning plan's verdict: `misses` seeds of `seeds` were not victories. */
export function sweepVerdict(
  label: string,
  misses: number,
  seeds: number,
  allowance: Readonly<Record<string, number>> = SWEEP_MISS_ALLOWANCE
): SweepVerdict {
  const allowed = Object.hasOwn(allowance, label) ? allowance[label] : 0;
  if (misses > allowed) {
    return {
      ok: false,
      failure: allowed === 0
        ? `${label}: FAILED — the plan does not win on every seed`
        : `${label}: FAILED — the plan misses ${misses} of ${seeds} seeds; its allowance is ${allowed} (sweep-rate-bound.ts, GH-1360 S5b)`,
    };
  }
  if (misses < allowed && seeds >= SWEEP_STALE_FROM_SEEDS) {
    return { ok: false, failure: `${label}: FAILED — stale allowance: it misses ${misses} of ${seeds} seeds and may miss ${allowed}; tighten or delete its entry in SWEEP_MISS_ALLOWANCE (sweep-rate-bound.ts)` };
  }
  return { ok: true };
}

/** One unlock gate's verdict: it must open on time on at least `seeds - allowance` seeds and stay closed one mission earlier on every seed. */
export function gateVerdict(
  gate: string,
  open: number,
  closed: number,
  seeds: number,
  allowance: Readonly<Record<string, number>> = GATE_LATE_ALLOWANCE
): SweepVerdict {
  const allowed = Object.hasOwn(allowance, gate) ? allowance[gate] : 0;
  if (closed !== seeds || open < seeds - allowed) {
    return { ok: false, failure: `gate ${gate}: FAILED — does not open where it is pinned on every seed${allowed > 0 ? ` but at most ${allowed}` : ''}` };
  }
  if (open > seeds - allowed && allowed > 0 && seeds >= SWEEP_STALE_FROM_SEEDS) {
    return { ok: false, failure: `gate ${gate}: FAILED — stale allowance: it opens on time on ${open}/${seeds} and may open late on ${allowed}; tighten or delete its entry in GATE_LATE_ALLOWANCE (sweep-rate-bound.ts)` };
  }
  return { ok: true };
}
