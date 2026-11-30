# Physics and motion realism review (design)

**Status:** design for the lead's ruling. Nothing here is built yet.
**Asked by:** the lead, 30 Nov 2026: "a physics review to confirm that the movement, explosion and unit physics and
motion are realistic; it should suggest steps to bring them close to reality."
**Parent:** the code factory design (`2026-11-24-code-factory-design.md`), §9.7 "Technical art: realism and the wow,
inside readability and the frame budget". Its §0 rulings win over this document.

---

## 0. What the lead rules on (the defaults are in bold)

| # | Question | Options | Default |
|---|---|---|---|
| P1 | Does the reviewer's verdict block a merge? | block / **advise** | **advise**: findings are comments and candidate slices, never a gate. A blocking gate needs calibrated floors first (the repo's floors-from-measured-runs rule), and realism has none yet |
| P2 | Which model runs the reviewer? | **Opus** / Sonnet | **Opus**: the work is judgement (is this real), and it runs only on the paths in §3, so it is rare |
| P3 | How often does the audit run? | **weekly** / daily / per promotion | **weekly, Monday 05:23 UTC**, plus once after each promotion, because the shipped numbers move only through merges |
| P4 | Who rules on a fix that changes gameplay? | **the lead, as a trade** | **the lead**, per §9.7: a faster pivot or a bigger blast changes balance, so the reviewer only proposes it |
| P5 | Build order | **audit first, then the PR review, then new realism rows** | **audit first**: it shows the gaps before any process changes |

---

## 1. What exists today

- **`pnpm realism`** (`tools/src/realism/`, PR 1772, factory step 12). It puts each shipped number beside the domain
  skill's sourced value. It is report only, never edits data, and its tolerance band (±25%) is its own uncalibrated
  choice. On `dev` today (30 Nov) it reads **44 rows: 23 in range, 14 out of range, 7 manual**:
  - **explosion-physics:** the fireball radius and the dense dust column per munition class (`data/vfx/munitions.json`).
    Most dust columns read 0.33x to 0.69x the sourced height. Fireballs vary: grenade 0.70x, mortar 1.37x, air strike
    0.64x; `direct_he` has no fireball in the data.
  - **vehicle-movement:** speed (compressed by design), acceleration, and the tracked pivot rate. Pivot rates read
    1.6x to 3.1x the sourced 15–40°/s (`ifv_namer` 75°/s, `mbt_lavi` 60°/s, `veh_ambulance` 85°/s). Turret traverse
    is manual: it has no data field.
  - **infantry-movement:** moving pace against march-to-sprint. Every team but one is in range; `charge_squad` reads
    1.84x. Gait, kneel and clip timing are manual: they live in the clips, not in data.
- **The three domain skills** carry the sourced numbers and a ranked list of the game's gaps:
  `explosion-physics/references/munitions-table.md` and `perception-and-vfx.md`;
  `vehicle-movement/references/vehicles-and-game.md` §8, "Gaps, ranked by visual and gameplay impact";
  `infantry-movement/references/game-and-animation.md` §6, "Gaps, ranked".
- **`tech-artist`** reviews how things LOOK: every R6 change and every R2 change that moves a frame, effects included.
- **`sim-guard`** reviews sim changes for the four invariants and the golden hash; **`balance-analyst`** owns combat
  tuning (`packages/sim/src/tuning.ts`) and `pnpm balance`.
- **Presentation physics** (Rapier, `packages/render/src/three/physics/**`) has its own bench (`ragdoll-bench`) and
  the `ragdoll` scenario. It never feeds the sim (invariant 4).

## 2. The gap

1. **Nobody owns how things MOVE, end to end.** `tech-artist` judges the picture, `sim-guard` the determinism and
   `balance-analyst` the outcome. None of them asks "does a tank pivot, accelerate and climb like a tank; does a squad
   bound, go prone and rush like a squad; is a 155 mm blast the size and duration of one?" across data, sim code and
   presentation together.
2. **Nobody runs `pnpm realism` on a schedule**, or turns its out-of-range rows and the skills' ranked gaps into work.
3. **The report says what is off, never what to do.** The lead asked for steps.

## 3. The design

### 3.1 A `physics-reviewer` agent (review only)

A new agent file, `.claude/agents/physics-reviewer.md` (P2: Opus). It opens the three domain skills and runs
`pnpm realism`. It never edits code or data, never tunes, and never blesses.

**Its scope, by path:**

| Area | Paths |
|---|---|
| Unit motion data | `data/units/**` (`mobility`: `speed_tiles_s`, `turn_rate_deg_s`, `terrain`, `wheeled`, `gear`, `halts_to_fire`, `flight`) |
| Sim movement | `packages/sim/src/sim.ts` (`stepMovement`), `flowfield.ts`, `formation-*.ts`, `packages/sim/src/tuning.ts` (movement constants only) |
| Blasts and munitions | `data/vfx/**`, `packages/render/src/three/blast-*.ts`, `packages/render/src/vfx/**` |
| Vehicle motion on screen | `packages/render/src/three/vehicle-tracks.ts`, `units/mesh-vehicle*.ts`, vehicle weight and running gear |
| Infantry motion on screen | `packages/render/src/three/units/infantry-*.ts`, `units/mesh-anim.ts`, the gait and clip passes under `tools/units/` |
| Presentation physics | `packages/render/src/three/physics/**` |

**What every finding states.** A finding with no source is not filed:

| Field | Example |
|---|---|
| Subject | `ifv_namer` pivot rate |
| Shipped | 75°/s (`data/units/ifv_namer.json`, `mobility.turn_rate_deg_s`) |
| Real | 15–40°/s, estimate (`vehicle-movement` SKILL.md, "Pivot rate") |
| Gap | 2.7x over |
| Steps to close it | 1. set 35°/s; 2. run `pnpm balance` for the IFV matchups; 3. re-run `pnpm realism` |
| Kind | **gameplay** (a sim value: the lead's trade, P4) or **presentation only** (looks only) |
| Owner and risk | `balance-analyst`, R3 content (data), with `sim-guard` if `tuning.ts` moves |
| Cost note | frame cost for presentation fixes (`perf-analyst`), balance effect for gameplay fixes |

**Presentation-only fixes** (a dust column, a fireball's size and timing, a clip's tempo, a track's slip) go through
`tech-artist` and `render-vfx` as normal, and never touch the sim. **Gameplay fixes** (speed, pivot, acceleration,
pace, blast radius in the sim) are proposals only: the lead rules on each as a trade (P4), and `balance-analyst` with
`sim-guard` builds it.

### 3.2 The weekly realism audit (P3)

A scheduled task, like the work-in-progress review, run as a fresh session each time. It is read only: it never
comments, labels, files issues or edits.

1. Run `pnpm realism` on `dev`'s tip, and diff it with last week's report (kept as an Actions artifact, or recomputed
   from the commit the last audit names).
2. Read the three skills' ranked-gap sections, and the PRs merged since the last audit that touched the §3.1 paths.
3. Write the report:
   - **what moved:** rows that went in or out of range, and the PR that moved each;
   - **the top 5 least realistic things now**, ranked by visible impact first (the skills' own ranking), each with the
     §3.1 fields and steps;
   - **which gaps need the lead** (every gameplay fix, P4), stated as one decision each.
4. Hand the candidate slices to the factory manager, as plan items for `plan-to-queue.mjs` (key, title, lane, risk,
   acceptance), so nothing reaches the queue without the manager. Notify the lead only for the P4 decisions.

### 3.3 The PR-time review (after the audit has run for two weeks)

When a PR touches a §3.1 path, the steward asks `physics-reviewer` for a review, beside the existing reviewer
(`tech-artist` for a frame change, `sim-guard` for a sim change). It is advice (P1). The routing lives in one place:
a `review` list per path in `tools/factory/gate-matrix.json`, next to its `skills` map. `verify.mjs` then prints
"physics review advised" for a touched path, and the steward reads that line. No new label and no new gate.

### 3.4 More realism rows (after the PR review)

Each new row is a check, so each arrives with its red-first falsification. These candidates are ranked by what the
skills say reads most:
1. Vehicle acceleration and braking for every vehicle, not only the 3 now.
2. Slope speed loss (`UPHILL_PER_LEVEL` against the skill's grade table).
3. Turret traverse, once it is a data field.
4. Infantry posture times (kneel, prone), read from the clips' durations.
5. Blast timing (fireball duration, dust hang time) per munition class, beside size.
6. Debris and ragdoll velocity bounds, from the `ragdoll` bench.

## 4. Rules that do not move

- **The four sim invariants.** A realism fix in the sim is Q16.16, seeded, on the 20 Hz tick, and moves the golden
  hash only deliberately, in the same commit, with the reason.
- **Presentation physics never feeds the sim** (invariant 4, the Rapier fence).
- **Every number cites its source** (§9.7). An unsourced "feels wrong" is a question for the lead's wow review, not a
  finding.
- **Gameplay beats realism until the lead rules** (P4). Speed is compressed by design, and the skills say so; the
  reviewer reads speed as "compressed", never as "wrong".
- **No threshold is widened to make a row pass.** A row is fixed in the data, or left out of range and reported.

## 5. Cost

- **The audit:** one session a week, plus one after each promotion. About 10 minutes, mostly `pnpm realism` and
  reading.
- **The PR review:** one Opus review per PR touching a §3.1 path, roughly 3 to 8 a week at the current rate.
- **No new CI job, gate or secret.**

## 6. Build order (P5)

| Step | What | Risk | Done when |
|---|---|---|---|
| 1 | The `physics-reviewer` agent file, and the weekly audit as a scheduled task | R0 (agent file) | the first audit names the top 5 gaps with steps, and the lead has the P4 decisions |
| 2 | The PR-time review: `review` routing in `gate-matrix.json`, `verify.mjs` prints it, a line in the factory-manager skill | R7 | a PR touching `data/units/` shows "physics review advised", tested red-first |
| 3 | The §3.4 rows, one slice each | R7 (tools) | each row reads in or out of range on `dev`, with its falsification |
