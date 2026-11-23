# The Long Ground, remaining nine missions: design chain hand-off and lead decisions (GH-1396)

## LEAD RULING, 22 Nov 2026 (recorded)

Act IV is **APPROVED in full**: the designs for Khan Rafid IV, Jurf Nadi I to IV and Mina Sahil I to IV, each against its recommended options below.
- **(a)** The campaign-length bar is restated as **5.5 designed hours, with tester hours beside it** (decision 0, option 1).
- **(b)** `validate_world` rule (c) is relaxed for town gates (X-1, G-14): the narrowest change, tested and falsified (a town may name a mission of a later region unless that ground waits on the town, through any chain of town gates and region unlocks).
- **(c)** `NAMED_EXCEPTIONS` for Jurf Nadi I to III (X-5).
Next: the missions are built one town per PR into `dev`, by the mission-author and playtest agents, under the contract of `docs/campaign/README.md`. Any new unit or art need goes in a staged manifest for the lead first (no Meshy, no renders).

Docs only. No mission JSON, map JSON or code exists for any of these nine missions, and none is authored until the lead signs a town's design. Each town has a Mission Design Document, a Narrative Trigger Sheet and a Level Script, written in the lead's authoring order (L-15: Khan Rafid IV, Jurf Nadi, Mina Sahil). Every line in every sheet is written against the RECOMMENDED option of each open decision below and carries a "rests on" marker, so a decision other than the recommended one names the lines it rewrites.

| Town | Missions | Design | Narrative | Level script |
|---|---|---|---|---|
| Khan Rafid | IV *Second Floor* (6 min) | `khan_rafid/design-iv.md` | `khan_rafid/narrative-iv.md` | `khan_rafid/level-script-iv.md` |
| Jurf Nadi | I *Ground Taken Twice*, II *The Checkpoint*, III *Rigged Streets*, IV *The Complex* | `jurf_nadi/design.md` | `jurf_nadi/narrative.md` | `jurf_nadi/level-script.md` |
| Mina Sahil | I *Held Ground*, II *The City Edge*, III *The Harbour*, IV *The Line* | `mina_sahil/design.md` | `mina_sahil/narrative.md` | `mina_sahil/level-script.md` |

What the level scripters measured (headless, scratch copies, never in `data/`): every passive control loses on its stated clock with zero civilians evacuated (Khan Rafid IV at 300 s; Jurf Nadi I and II at 300 s, III at 330 s, IV at 360 s; Mina Sahil on its four clocks, 30 seeds each); the copy-ready fragments pass `mission.schema.json` and the repo's own validators run under bare Node; constructed faults turned each check red. **Not measured anywhere:** the 84% visibility gate and the cross-map distinctness gate (no `@gltf-transform` in the sandbox), the E13 laid-out re-lay for Jurf Nadi, `walk_placements`, and every 30-seed win ladder. Those belong to `mission-author` and `playtest` after sign-off.

## 0. The 6-hour bar (decision for the whole arc)

Designed time over 40 missions is 271 min. These nine add 60: 331 min = 5 h 31 min.

1. **(recommended)** Finish Plot A and restate the bar as 5.5 designed hours, with tester hours beside it (GH-302 has not reported).
2. Add five more seven-minute missions (cross 6 h 6 min by the sum).
3. Stop at the ten shipped.

## 1. Decisions that cross towns (the lead only)

| # | Decision | Recommendation |
|---|---|---|
| X-1 | **Act IV region (G-14).** The Jurf Nadi designer's "town in `marj` with a town-level unlock after `wadi_halam_5_depot`" does NOT pass `validate_world.mjs` rule (c) ("that region is not earlier"), measured by the level scripter. Mina Sahil needs the same. | Relax rule (c) for town-level gates, with a test that pins what stays refused. The alternative, a `marj_return` region with its own `countries.json` outline, is board-art work and can follow. |
| X-2 | **`town` enum, `world.json`, GDD §2** do not know `jurf_nadi` or `mina_sahil` (G-10). | A schema and world edit in the first authoring PR; GDD amendments are written unapplied in both narrative sheets (1.2.5 and 1.2.6). |
| X-3 | **Where the ceasefire's end is told (D-JN5, L-14).** The outline and Jurf Nadi's design put it in Jurf Nadi IV's `aftermath`; the Jurf Nadi sheet, following L-14, tells it in Mina Sahil I's `dispatch`. | Tell it in Mina Sahil I (L-14) and keep Jurf Nadi IV's aftermath to the ceasefire and the return. |
| X-4 | **The end of the war is said once**, at Mina Sahil IV's 330 s hour, with no colour on the Line and no word like won, victory or peace. Moving it off `wadi_halam_5_depot` (L-6) needs the GDD §11 and `wadi_halam_5` `aftermath` edits. | Approve the closing lines as written; apply the GDD diff and the Wadi Halam V re-brief in the authoring PR. |
| X-5 | **`NAMED_EXCEPTIONS` (shared ground)**: Jurf Nadi I to III share one map file `jurf_nadi` (the level scripter showed the three variants are identical once works are `structures[]`). | Grant the entry, as Bir Tarsha I to III has. |
| X-6 | **Engine items for `sim-guard`**, none blocking a mission, all with a fallback that runs today: say-only trigger (already ships as an empty `spawn`), `tag_identified`, `captives_released`, `route_found`, `group_down`, a trigger on a `SimEvent`, per-group `casualties_pct`, `ground_only` on `zone_entered` and `hold_for`, `corridor_cut`, `work_complete`, `structure_destroyed`, `civilian_down`, `support_called`, `conduct_lost`, a deadline on `escort` (G-MS1), and the board writing the larger flagged count (G-MS3: a run that brings all eight in still reads "six"). | Take the say-only trigger as an ordinary pattern now; schedule `group_down` and `tag_identified` first (they teach `counts_rescued` and make recon pay). |
| X-7 | **Belts are not mines.** `stepKamikaze` sends every `charge_squad` at any identified player unit from any distance, so "a seen belt cannot spring" is false. | Keep the carried tag as knowledge only; the briefings already word it to hold either way. |

## 2. Khan Rafid IV *Second Floor* (L-KR4-1 to 8, all recommended = (a))

1. **Ground:** new map `khan_rafid_4` (distinctness estimate at most 15.3% against the 35% gate, unmeasured).
2. **Count:** 2 scoped to the two taken, `counts_rescued: true` (closes the outline's G-8).
3. **Economy:** 250 logistics, 80/min, a camp, `souk_corner` zone 32/min, 210 Intel. Note: objective completion pays +40 Intel for primaries and secondaries alike, so the strike is cheaper to reach than "five identifications" (re-measure, M12).
4. **The 230 s move:** the minder walks the two north (`abduct`); evacuation fails at 300 s; `time_limit_s` 720.
5. **Residents** none; **Conduct ceiling** 12; **starting Intel** 210; **produce** `intel.marked_positions`.
6. **Corrections already made by the chain:** `east_edge` moved to (45,38) (the design's marker threw at `start()`); block guards moved off the captives' tile; wall-tile census is 36, not 26; the sheet's defeat debrief ("Not tonight...") replaces the design's "only that they were moved" because a defeat can leave the two unmoved.
7. **Side finding for a shipped mission:** `qasr_liwan_1_recon` has no `resources` block, so its fire-support Conduct temptation looks unreachable (code reading only).

## 3. Jurf Nadi (L-JN1 to 11, recommended first)

| # | Decision | Recommended |
|---|---|---|
| L-JN1 | Plot | A "Three Quarters" (recon, foothold, clearance, subterranean = phases 2, 3, 5, 6), then B, then C |
| L-JN2 | Economy in I | none (purse and zones on II, III, IV) |
| L-JN3 | The taking in I | play it with `abduct` at 120 s; stoppable by one cheap unit (measured; for `playtest`) |
| L-JN4 | IV secondary | `eliminate_hvt jn_complex_commander` in place of `survive_until` |
| L-JN5 | Hamlet protection in IV | add `no_collateral_above 10` |
| L-JN6 | Civilians in III | none, homes flagged |
| L-JN7 | III demolishers | two `demo_squad`; flags are `main_lane` and `south_blocks`, not `camp_quarter` (the charge near-misses spent the ceiling on 8 of 8 seeds) |
| L-JN8 | Shared ground I to III | one `NAMED_EXCEPTIONS` entry (see X-5) |
| L-JN9 | Act IV region | see X-1 |
| L-JN10 | Time limits | twice the target on all four (720/840/840/840); consider 900 on II after its playtest, as Bir Tarsha II got |
| L-JN11 | Charge chief | runs for the west exit at 40% losses and is removed |

Corrections by the chain: I has 11 enemy bodies, not 13; the crew trigger is `zone_entered(camp_square)` (`first_contact` fires on either side's first identification); IV's `commander` and `post_guard` are split groups; the design's grids used letters the validator refuses, so works go in `structures[]`.

## 4. Mina Sahil (LD-1 to 12, recommended first)

| # | Decision | Recommended |
|---|---|---|
| LD-1 | Plot | A "Give It Back"; B and C kept as alternates |
| LD-2 | The Line's form | an `escort` with `until: [the_hour, bring_them_in]`, `fail_after_losses` 1 |
| LD-3 | Escort loss tolerance | 1 |
| LD-4 | Count at the Line | at least six of eight; every line says "at least six" because of G-MS3 |
| LD-5 | MS II economy | purse and two income zones (as I and III) |
| LD-6 | Carrying `locate` | carry the tags; sensor identification counts for `locate` (expressible today) |
| LD-7 | Quay families | as designed |
| LD-8 | The adversary's end | no named Act IV villain (no name can be coined without screening) |
| LD-9 | Author IV before G-MS1 | yes, on the fallback (`until` plus the time limit) |
| LD-10 | Base map | one 48 by 48 arid base with three variants, all new |
| LD-11 | Dozer on loan | yes (III's D9 road); if declined, III's bait beats are rewritten as a set |
| LD-12 | IV length | 6 min / 720 s |

Mina Sahil IV's strict "by the hour" (a silent `remove` of the forward four at 330 s) prints "taken" for each: a tone decision, default off. There is no hold-fire verb for heavy units, so IV is a positioning puzzle. Corrections by the chain: P2 is four `militia_cell` (no splash, per A-IV-3); the convoy cut at (34,8); the last cell is an `ambush` at (22.0,26.5) and (21.0,27.5); the aftermath is 231 characters; the 330 s hour line is overwritten on a win, so a 300 s countdown is recommended.

## 5. What happens after sign-off

Per town: `mission-author` writes the maps and missions from the level script's fragments; `content-validator` runs the sweep; `playtest` runs the 30-seed ladders, the passive control (zero evacuated), the visibility gate and the posture monotone check; translators bring the four staged locales current (disclosed as machine translation, not proofread). Authoring order stays Khan Rafid IV, Jurf Nadi, Mina Sahil (L-15).
