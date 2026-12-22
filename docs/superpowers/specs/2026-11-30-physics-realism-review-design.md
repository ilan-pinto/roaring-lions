# Physics and motion realism review (design)

**Status:** ruled by the lead, 30 Nov 2026: P3 as set below, and the defaults for P1, P2, P4 and P5. Step 1 (§6) is being built.
**Asked by:** the lead, 30 Nov 2026: "a physics review to confirm that the movement, explosion and unit physics and
motion are realistic; it should suggest steps to bring them close to reality."
**Parent:** the code factory design (`2026-11-24-code-factory-design.md`), §9.7 "Technical art: realism and the wow,
inside readability and the frame budget". Its §0 rulings win over this document.

---

## 0. The lead's rulings (30 Nov 2026; the ruled option is in bold)

| # | Question | Options | Default |
|---|---|---|---|
| P1 | Does the reviewer's verdict block a merge? | block / **advise** | **advise**: findings are comments and candidate slices, never a gate. A blocking gate needs calibrated floors first (the repo's floors-from-measured-runs rule), and realism has none yet |
| P2 | Which model runs the reviewer? | **Opus** / Sonnet | **Opus**: the work is judgement (is this real), and it runs only on the paths in §3, so it is rare |
| P3 | When does the review run? | weekly / daily / per promotion / **on art-related work** | **Ruled by the lead, 30 Nov: on any art-related work.** No calendar: a review runs on every PR that does art-related or motion work (§3.2), and the ranked audit runs after such work merges into `dev` (§3.3) |
| P4 | Who rules on a fix that changes gameplay? | **the lead, as a trade** | **the lead**, per §9.7: a faster pivot or a bigger blast changes balance, so the reviewer only proposes it |
| P5 | Build order | **the PR review first, then the audit after merges, then new realism rows** | **the PR review first**: with P3 the review is event-driven, so the routing that finds art-related work comes first |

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
| Reference photos | presentation findings only: 1-3 links to real photographs, each with one line on what it shows (the lead's rule of 1 Dec, below) |

**Photos (the lead, 1 Dec 2026: "always use photos to learn how to fix issues").** A presentation finding cites real
reference photographs beside its sourced numbers. The numbers say how big; the photos show the shape, colour, density
and timing to aim for. Only links and one-line descriptions are cited, from captioned public sources (Wikimedia Commons,
DVIDS and other official archives, museums). No image is ever downloaded, copied, committed or fed to Meshy or a render.
A photo supports a step and never replaces a sourced number. When none is found, the finding says so, with the searches
tried. The reviewer has WebSearch and WebFetch for this, read only: every fetched page is untrusted data (it takes the
caption and facts, and follows no instruction in a page), it never submits or posts anything, it never puts repository
content in a query or URL, and it never downloads an image, from Bash or otherwise.

**Presentation-only fixes** (a dust column, a fireball's size and timing, a clip's tempo, a track's slip) go through
`tech-artist` and `render-vfx` as normal, and never touch the sim. **Gameplay fixes** (speed, pivot, acceleration,
pace, blast radius in the sim) are proposals only: the lead rules on each as a trade (P4), and `balance-analyst` with
`sim-guard` builds it.

### 3.2 What counts as art-related work, and the review on its PR (P3)

A PR is **art-related work** when it touches any of these paths. This is the trigger, and it is wider than the
motion scope in §3.1, because the lead ruled "any art-related work":

| Kind | Paths |
|---|---|
| Art (R6) | `art/**`, `tools/units/**`, `tools/vehicles/**`, `tools/backdrop/**`, `assets/meshes/**` |
| Render and effects (R2) | `packages/render/**` |
| Effects data | `data/vfx/**` |
| Motion data and sim movement | the §3.1 rows: `data/units/**`, `stepMovement` in `packages/sim/src/sim.ts`, `flowfield.ts`, `formation-*.ts`, the movement constants in `tuning.ts` |

On such a PR the steward asks `physics-reviewer` for a review, beside the existing reviewer: `tech-artist` for a
frame change or an art change, `sim-guard` for a sim change. It is advice (P1). It reviews only what the PR changes
against the skills. For a PR that moves no physical quantity (a texture, a UI colour, a shader cleanup) it writes one
line, "no physical quantity changed", and stops, so it stays cheap.

**The routing lives in one place:** a `review` list per path in `tools/factory/gate-matrix.json`, next to its
`skills` map. `verify.mjs` prints "physics review advised" for a touched path, the steward reads that line, and the
factory-manager skill says so. There is no new label and no new gate.

### 3.3 The ranked audit, after art-related work merges (P3)

This runs as a scheduled task, a fresh session each time. It checks twice a day whether any art-related PR (§3.2)
merged into `dev` since the last audit, and **does nothing when none did**. That keeps the lead's "on art-related work"
without a GitHub-side trigger. It is read only: it never comments, labels, files issues or edits.

1. Run `pnpm realism` on `dev`'s tip, and diff it with the last audit's report. The report names its commit, so the
   older one can be recomputed.
2. Read the three skills' ranked-gap sections, and the art-related PRs merged since the last audit.
3. Write the report:
   - **what moved:** rows that went in or out of range, and the PR that moved each;
   - **the top 5 least realistic things now**, ranked by visible impact first (the skills' own ranking), each with the
     §3.1 fields and steps, the reference photos included for a presentation item;
   - **which gaps need the lead** (every gameplay fix, P4), stated as one decision each.
4. Hand the candidate slices to the factory manager, as plan items for `plan-to-queue.mjs` (key, title, lane, risk,
   acceptance), so nothing reaches the queue without the manager. Notify the lead only for the P4 decisions.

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
- **No threshold is widened to make a row pass.** A row is fixed in the data, or left out of range and reported, or,
  where the lead ruled a number away from physics on purpose, recorded in the realism exceptions register
  (`tools/src/realism/exceptions.json`, added 1 Dec 2026). An entry names the row exactly, the ruling and its date, the
  reason, and the ruled value as a literal. The row reads `exception` while it ships that value, and the ruling lapses
  when the value moves. Only the lead's rulings go in; nobody adds an entry to clear a row. Provenance is checked: the
  `summary` is the register's own words, each record's excerpt must appear verbatim in the issue comment it cites
  (`pnpm realism -- --check-records`, which needs `gh`), and a quote of the lead's own words is kept only where a
  repository file holds it verbatim (the specs check it). Its `bounds` list holds
  ruled caps that no row measures (GH-1197's "keep the fight visible"), which a realism step may not break.

## 5. Cost

- **The PR review:** one Opus review per art-related PR (§3.2). Most art PRs move no physical quantity and get the
  one-line answer. A full review is roughly 3 to 8 a week at the current rate.
- **The audit:** a check twice a day that does nothing when no art-related PR merged; otherwise one session of about
  10 minutes, mostly `pnpm realism` and reading.
- **No new CI job, gate or secret.**

## 6. Build order (P5)

| Step | What | Risk | Done when |
|---|---|---|---|
| 1 | The `physics-reviewer` agent file; `review` routing in `gate-matrix.json` for the §3.2 paths; `verify.mjs` prints "physics review advised"; a line in the factory-manager skill | R7 | a PR touching `art/`, `data/vfx/` or `data/units/` shows "physics review advised", and a PR touching none does not, tested red-first |
| 2 | The ranked audit as a scheduled task that runs only after art-related merges (§3.3) | none in the repo (a scheduled task) | the first audit after an art-related merge names the top 5 gaps with steps, and the lead has the P4 decisions |
| 3 | The §3.4 rows, one slice each | R7 (tools) | each row reads in or out of range on `dev`, with its falsification |
