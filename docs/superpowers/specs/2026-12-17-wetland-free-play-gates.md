# What the three wetland maps need before Free Play lists them (GH-2660)

Status: a DECISION FOR THE LEAD. Risk class R0: this note only. No code, data, art or baseline changes.
Issue: GH-2660. Date: 2026-12-17. Author: RL Old Mac (Claude).
Written against origin/dev `21b7f377a` (confirmed with `git ls-remote` on 17 Dec). The issue's own text was not
available (the GitHub CLI is signed out on this machine), so the five gates below are the ones the brief named, checked
against the repository, plus what the check turned up.

**Update, 1 Jan 2027 (GH-3059).** The three maps draw their own oak, willow and shrub, and `ein_qasab` is listed; `ein_qasab_3` and
`jebel_matar` stay off the list. Its fight has been timed against a dry map, and KDF, Sarim, militia and civilian figures have been read on
wet ground: `docs/notes/gh3059-ein-qasab-free-play/README.md` (all of it on 27 Dec, before the enemy got its own rain look in PR 3524, which
the lead approved on 28 Dec). Free Play itself left the main menu on 18 Dec (GH-2751), so a card is seen in a development build only. The
text below is as written on 17 Dec.

## 0. The answer in one table

The three maps are `ein_qasab` (Reed Spring), `jebel_matar` (The Hill Farm) and `ein_qasab_3` (The Lower Causeway). All
three are `terrain: "wetland"`. Every wet term keys on `RendererOptions.weather === 'rain'`, and `TERRAIN_WEATHER` turns
`wetland` into `rain`, so all three rain.

| Gate | State on dev `21b7f377a` | Closes when |
|---|---|---|
| 1. Real trees | **Open.** `oak`, `willow` and `shrub` still draw the P2 stand-ins: cedar, desert tree and bush. GH-2049 made no wetland tree. The register (untextured P3, or textured LOOK 1) is undecided. | The lead picks the register, and the wetland's own tree GLBs replace the three stand-in rows, with the triangle census re-run on them |
| 2. Troop readability on wet road and water | **Open, and no bar can be met as written.** The KDF treatment shipped on 1 Nov. The 15.6 floor was shown to be unreachable on road and water. Enemy and civilian figures were never scored. No gate exists; the one committed frame is a 16 Nov prototype sheet. | The lead names the bar it is judged by (section 2.2) and a read on all three maps meets it |
| 3. Frame cost at `high` | **Measured once, on one map, and stale.** `ein_qasab` was read on 30 Oct to 1 Nov on an M3 Pro, inside the wet budget at high. `jebel_matar` and `ein_qasab_3` have no reading. | One `perf:fx` read on dev for all three maps (section 2.3) |
| 4. The wetland visual scenario (PR 2262) | **Not on dev.** At its head it is REPORT-ONLY, has five PENDING checks with infinite floors, and no baseline in any environment. | PR 2262 merges, a follow-up sets floors from three CI readings and gates it, then a bless from CI after the lead looks |
| 5. The missions (GH-912) | **Shipped; green as far as I can infer.** The three missions have been in the campaign since PR 915 (1 Nov) and are in `pnpm playtest` in CI. Their recorded findings are closed. | Already met. This gate does not hold the listing |

**Recommendation:** route B (section 3). Land the trees first, then list each map once its own cost and readability
reads are on file, starting with `ein_qasab`.
**Default if the lead does not choose:** no change. All three stay in `UNLISTED_MAP_IDS`, which is the standing ruling
(spec §12.5, P2's second look, merged 30 Oct: "hold until P3's art lands"). Gates 2 to 4 carry on as their own issues.

## 1. Why the maps are held out, and what holding them out does

- **The mechanism** is `packages/app/src/ui/menu.ts`, line 51:
  `UNLISTED_MAP_IDS = new Set(['ein_qasab', 'ein_qasab_3', 'jebel_matar'])`.
  - It hides the CARD only. `/free-play/<id>` and `?sandbox=<id>` still boot each map.
  - The maps stay in `@lions/data` and in the Worker's `SHIPPED_MAP_IDS`.
  - `packages/app/src/ui/sandbox-menu.test.ts` pins the set to exactly these three ids.
  - The comment above the set says: "DELETE the entries when P3 ships".
- **The ruling.**
  - The lead made it at the P2 second look, rain-terrain spec `docs/superpowers/specs/2026-10-28-rain-terrain-design.md` §12.5: "Hold Ein Qasab out of the Free Play list until P3's art lands".
  - §13 (P3 as built, 30 Oct) narrows it. The Blender half of P3 shipped. "The Meshy half (oak, willow, lentisk, tractor) waits on the key limit: those four families still draw their P2 stand-ins, and **Ein Qasab stays out of the Free Play list** until they land."
  - The two GH-912 maps joined the set under MDD 0.1 point 9 (`docs/campaign/wadi_halam_rain/mdd.md`): "stays out of the Free Play picker ... until its art is complete".
  - History: `git log -S"UNLISTED_MAP_IDS"`. The set was born in 963cadd9b (P2, PR 898, 30 Oct). P4 followed in 424ec470f (PR 914, 31 Oct). The GH-912 maps were added in 0f7ac453b (PR 915, 1 Nov). Two large maps came and went in PR 949 and PR 959.
- **A second guard was released on 1 Nov, so it no longer holds anything.**
  - `tools/src/wetland-listing-guard.test.ts` failed if a wetland map was listed, or a mission played on one, while `CHEAP_WET_GROUND_LANDED` was false. That was PR 914's ruling 2: P4 missed its `medium` and `low` budgets.
  - PR 917 (fb0ae5d43) landed the cheaper `lite` and `minimal` wet programs and set `CHEAP_WET_GROUND_LANDED = true` (`packages/render/src/three/weather.ts:71`).
  - The test now only pins the tiers: high `full`, medium `lite`, low `minimal`. **No wetland-specific guard is left.** A listing is stopped only by the generic pins that every listing moves (section 2.6).
- **The maps already reach players, through the campaign.**
  - `data/campaign/world.json` lists the town `ein_qasab` in Naharin, with `ein_qasab_1_recon`, `ein_qasab_2_foothold` and `ein_qasab_3_buildup`.
  - The town is gated `unlock.after_mission: wadi_halam_3_counterraid`. It shipped in PR 915.
  - So a player who reaches Wadi Halam III already sees all three maps in rain, with stand-in trees.
  - The Free Play hold limits where the maps are offered. It does not keep the look away from players. Every route below is judged with that in mind.
- **A stale note to fix when this is decided.** `docs/agent-notes/terrain-rendering.md` (the P2 section, about line 416) still says the set is `['ein_qasab']` and that "35 of 36 maps are listed". On dev the set has three ids, and 56 of 59 maps are listed.

## 2. The gates

### 2.1 The real trees (GH-2049)

**State: open.**

- **What the wetland draws today.** The rows are in `packages/app/src/mesh-catalogue.ts`, lines 467 to 475.
  - `oak` draws `decor/cedar_{0,1,2}.glb`, marked "P2 stand-in (GH-871): P3 replaces with `decor/oak_<n>.glb`".
  - `willow` draws `decor/desert_tree_{0,1,2}.glb`.
  - `shrub` draws `decor/bush_{0,1,2}.glb`.
  - Only `reed` and `wet_grass` draw wetland art, the procedural P3 GLBs.
  - No `oak_*`, `willow_*` or `shrub_*` file exists under `art/meshes/decor/`.
  - The tractor wreck has no model, and its share is left out of `propMix` (`packages/app/src/terrain-themes.ts`, around line 296).
  - **No wetland Meshy task is committed.** `art/meshy/ledger.jsonl` has no oak, willow, lentisk or tractor task, on dev or on `origin/art/wetland-p3`. Its one text hit for those words is the `spg_long_range` prompt.
  - Two signs suggest some calls did run:
    - MDD gap G10 says the remaining work is "about 60 credits to finish" once the per-key limit is raised.
    - An out-of-repo wet-theme Meshy ledger exists in the coordination notes. I did not read it.

    So the credits still needed may be nearer 60 than the spec's 125.
- **Where each map uses those families.** All three maps take every one of them.
  - The theme names `oak` as `groveFamily` and as `openScatter.tree`.
  - It places `willow` within one tile of `~` (`waterside`, p 0.12).
  - It remaps `bush` to `shrub`.
  - Every one of the three maps has marsh: `ein_qasab` 311 `~` tiles, `ein_qasab_3` 370, `jebel_matar` 70.
  - So the tree gate cannot be passed one map at a time.
- **What GH-2049 made, and why it does not close this gate.**
  - GH-2049 (A2a, the look mock) landed eleven Meshy-then-Blender finishes as **unshipped `.blend` sources**: basalt boulder, basalt rock, limestone rock, slab, `olive_r3b`, `terebinth_r3`, jersey barrier, satellite dish, tyre pile, water tank and wrecked car.
  - Evidence: PR 2128, `docs/ASSET_PROVENANCE.md` line 338, `docs/superpowers/specs/2026-12-05-real-assets-round1.md`. They spent 550 of 560 approved credits.
  - Nothing loads them at runtime, and the only textured-decor path on dev is the ditch (`terrain/textured-decor.ts`).
  - Shipping them is the A2b build, GH-2050 ("look build (ruling)", `docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md`). It has no commits.
  - **None of the eleven is a wetland tree.** The wetland's `oak` is the Tabor oak (*Quercus ithaburensis*: broad, rounded, open crown). Its `willow` is the white willow, and its `shrub` is the lentisk (rain-terrain spec §2.2).
  - The nearest GH-2049 asset is the terebinth. It was made to replace the cedar on Sur's highland (`levant-terrain` gap G3), not to be an oak.
- **A budget trap if the terebinth is reused as the oak.**
  - The terebinth was re-cut at **9,000 triangles** (the lead's pick, 313200972). The wetland tree cap is **2,500** (spec §2.8).
  - `ein_qasab_3` already places **872,101 triangles, 96.9% of the 0.9 M decor ceiling**, with trees at their Meshy caps. Source: `tools/src/ein_qasab_3_marsh.test.ts`, "the placed-decor triangle census (MDD G7)". `ein_qasab` reads 809,940 (90%).
  - **Closed by GH-3195:** `tools/src/wetland-census.test.ts` now counts the GLBs the catalogue draws, on all three maps, and holds the caps on the shipped files. The next four lines are the state before it.
  - **That test would not catch a heavier tree.** It counts every tree at a LITERAL cap (`TRIS`, lines 108 to 140) and never reads a GLB.
  - I found no decor-tree triangle cap in `tools/validate_mesh_assets.py`, which caps props only (`PROP_TRI_CAPS`).
  - A 9,000-triangle oak would leave every check green while the real `ein_qasab_3` census rose past the 0.9 M ceiling. Whoever swaps the rows must re-run `tools/terrain/wetland_census.py` with the new GLBs' counts and update the literals.
- **Two registers, and the choice is the lead's** (decision 1 in section 4). The brief names this gate "the real trees (GH-2049)", which points at LOOK 1. The October spec points at the other register.
  - **P3 register** (rain-terrain spec §2.2 and §2.8):
    - untextured: zero materials, a palette tint by key;
    - a 2,500-triangle tree cap;
    - the look of every other decor family on dev today.
  - **LOOK 1 register** (GH-2049, the lead's pick for props, trees and rocks):
    - textured Meshy bakes, at the vehicles' fidelity;
    - trees at up to 9,000 triangles;
    - atlas packing at build time, about 21.3 MiB for the tree atlas (real-assets round 1, section 6).
    - The wetland would wait for GH-2050, and for an oak, willow and lentisk that GH-2049 never made.
  - Building to the P3 register now risks a second swap when GH-2050 lands. Building to LOOK 1 ties the wetland to GH-2050's ruling and to the decor ceiling.
- **What would close it** is either of two paths.
  1. **The P3 Meshy half as planned** (spec §2.6):
     - an oak with 2 bases, a willow, a lentisk and a tractor wreck;
     - **125 credits planned, 200 at most** (about $2.50 to $4.00; possibly about 60 left, see above);
     - an Opus agent at high effort writes the prompts (the lead's rule);
     - the lead approves the art numbers and a close-up before any call;
     - then Blender fit, `validate:meshes` and a re-run of the three triangle censuses.
     P3's Blender half took four approval rounds (R1 to R1d).
  2. **The GH-2050 build, extended to the wetland families.** This takes the A2b ruling first. It also needs textured decor beyond the ditch exemption, atlas packing, and an oak species the GH-2049 set does not have.
- **Readability side note.** The P2 stand-in tints pass the foliage floor (`foliage-figure-ground.test.ts`): oak and shrub 12.60, willow 15.82 (floor 12). New GLBs keep those tint keys, because P3 "changes rows, never names". The floor holds through a swap, but the silhouettes change, and the reed-versus-kneeling-figure read (P3: median 99%, minimum 70%) did not include trees.

### 2.2 Troop readability on wet road and water

**State: open.** A treatment has shipped. The bar it was meant to meet is shown unreachable, and no check or committed frame watches it.

- **What the renderer does today, under rain only.**
  - **Unit surfaces.** `WET_SURFACE_PARAMS` (`units/unit-surface.ts`) films every surface. Cloth roughness goes 0.92 to 0.80, armour 0.78 to 0.52, plate 0.70 to 0.48, and gunmetal 0.42 to 0.32.
  - **KDF figures** get the rain material (`units/rain-rim.ts`).
    - `RAIN_KDF_EXPOSURE` is **6**: the albedo times 6, capped at 1.
    - `RAIN_KDF_CONTRAST` is **1.5**, a gamma.
    - `RAIN_KDF_RIM_GAIN` is **0**: the rim is off, and the term stays as a knob.
    - These are the lead's ruling of 1 Nov (PR 917; `weather.ts` lines 89 to 113).
    - Vehicles, Sarim figures and civilians get none of it. `ugv_recon_dog`, catalogued `kdf`, does.
  - **Decals.** `tread` and `tyre` resolve to `mud.3`, and craters hold water (`DECAL_WET`).
  - **Vehicles** emit `vehicle_mud` while moving, with no ground gate.
  - **Outlines.** The occlusion silhouette is unchanged. Own units in smoke keep it, and enemies never do.
  - **Since 1 Nov** the treatment's constants are unchanged (read from `weather.ts` and `unit-surface.ts` on dev), but **the light the figures are judged in changed**.
    - L1 environment lighting shipped ON by default on 2 Nov (146cc528b, PR 948). It gives unit surfaces a sky environment.
    - The other commits touching `weather.ts`, `rain-rim.ts`, `unit-surface.ts` and `vehicle_mud.json` are GH-940 (wind and splashes), glint slice 1 (PR 1477), dusk team rings (PR 1649), the gun-metal glint line (PR 2163) and C2b role merging (PR 2160).
    - C2b carries a look oracle over "the rain table with a sky environment" (`units/role-merge-look.test.ts`, line 123). That pins materials, not a frame.
    - **So every readability number below predates dev's light.**
- **What was measured.** All of it is on `ein_qasab` only, ANGLE/Metal, with the sheets outside the repo.
  - **The floor.** The P2 floor is CIEDE2000 **15.6** against KDF `olive.1`.
  - **P4 look 2 (S-L2, 31 Oct)**, at zoom 2.5 under rain: road 8.2 / 9.0, water 4.0 / 6.4, grass 30.7 / 31.1 (spec §14.5).
  - **PR 917's figure-mask read (1 Nov)** compared the treatment as shipped with P4's rim 0.6, on road / water / grass.
    - The share of figure pixels at dE >= 15.6 went from 31 / 26 / 64% to **41 / 47 / 58%**.
    - The per-pixel median dE went from 11.2 / 8.8 / 22.7 to **13.2 / 14.6 / 19.7**.
    - The commit says plainly that three readings got worse: the darkest 15% (11.1 to 9.4, 6.6 to 5.7, 28.4 to 26.8) and the mean on water and grass.
    - Its finding: the floor "cannot be reached on the mean or the darkest 15% against the wet road (L* 19) or the marsh (L* 10) by anything short of a pale ghost" (`docs/agent-notes/renderer.md`, "The KDF exposure and contrast").
- **What was never measured, or never seen** (the spec §14.6 open items, still open on dev):
  - Sarim and civilian figures on wet road and in marsh water (item 5a).
  - The mud spray (item 3: "NOT SEEN"; no capture since).
  - `jebel_matar` and `ein_qasab_3`.
    - `jebel_matar` is frame 06 (`wetland-rain`) of the hero sheet (`docs/art/hero-sheet.md`; `tools/src/perf/hero-sheet-frames.ts`).
    - That sheet's status line still reads "the prep half ... The ten Metal captures ... have not happened".
- **Checks that exist, and what each sees.**
  - **Palette-level tests on literals:** `tools/src/wetland-readability.test.ts`, `wetland-water-readability.test.ts`, `foliage-figure-ground.test.ts` and `wet-unit-rim.test.ts`. They pin tones and a model. They read no frame.
    - One known debt is pinned: the `low` scatter tussock `fen.1` is 8.44 against a floor of 12.
  - **`pnpm value:census`** (GH-2048, report-only). It covers the `wetland` theme on open, cover 1 to 3 and road. It has **no marsh or water class**, and I found no committed wetland table.
  - **The frame instrument** is `pnpm ground:capture --stops=road,water,grass --read=...` with `tools/src/perf/wet-readability-report.ts`. It is manual, and its outputs live outside the repo.
  - **One committed frame of a wetland map**: `docs/superpowers/specs/2026-11-16-sun-glint-mock.png`.
    - It is a throwaway prototype, by its own title.
    - Conditions: Apple M3 Pro, ANGLE Metal, DPR 2, tick 140, 16 Nov, with L1 on.
    - It has six `RAIN (Ein Qasab)` rows. In the "today" column at zoom 2.5, KDF infantry on the wet road and on grass read as pale tan figures against the dark road. The sheet's own caption says "the rain-treated figures wash brighter".
    - The reed mat at zoom 0.6 and 1 reads as one dense red-brown mass.
    - No figure stands in marsh water in that sheet, and no Sarim or civilian figure appears.
    - The baselines under `tools/golden-baselines/` hold no wetland capture. The only other wetland images in git are the two ground tiles.
- **What closing it needs** is a lead decision before any work. The written bar (15.6 on road and water) is shown unreachable without a ghost, so the lead picks one:
  - **(a)** accept the 1 Nov treatment as the bar;
  - **(b)** adopt the figure-mask share as the measure, with a number;
  - **(c)** fund new work: a wider rim, or a rim plus a small lift (spec §14.6 item 7).

  Whichever is picked, one read on each of the three maps then scores KDF, Sarim and civilian figures. The work is one `ground:capture --read` run per map, which needs `--stops` that exist on that map.

### 2.3 Frame cost at `high`

**State: measured once on `ein_qasab`, not on dev's renderer. No reading for the other two maps.**

Every number below is from `docs/PERFORMANCE.md`: "Wetland P4: the wet layers" and "Wetland cheap wet". The conditions
are Apple M3 Pro, ANGLE Metal, 1440x900 at DPR 2, `ein_qasab` at marker `causeway_s`, 29 entities, parked, and music off.

| Read | Date and tip | `high` z1 / z1.6 / z2.5 | Budget |
|---|---|---|---|
| NET (total wet), P4 final, quiet (load 3-5) | 31 Oct, P4 tip | 0.20 / 0.50 / 0.20 ms | 1.0, **within** |
| NET (total wet), cheap-wet run A | 1 Nov, PR 917 | -0.1 / -0.1 / 0.1 ms | 1.0, within |
| Whole frame, `ein_qasab` vs `wadi_halam_basin` (different places, crude) | 31 Oct, P4 final | 17.80 vs 18.70 / 16.50 vs 15.80 / 15.40 vs 14.50 ms | reported, not gated |
| Whole frame on PR 2262's branch (not dev), glitter on | 15 Dec, 8fc0ec690, **M5 Pro**, load 6 to 11 | 9.8 / 9.8 / 9.1 ms; the glitter -0.1 / -0.1 / 0.0 | inside noise |

- **rAF cadence** was 16.70 ms median on every `ein_qasab` view and preset, vsync-bound (31 Oct). Bloom's quiet-frame maximum was 0.318 to 0.333, against a ceiling of 0.9.
- **Not measured, ever:**
  - `jebel_matar` and `ein_qasab_3`. These are the two maps with the `wadi_halam_kit` backdrop. `ein_qasab_3` also has the heaviest decor census (96.9%).
  - A live fight on a wet map.
  - The control-C bake, about 205 ms on `ein_qasab` at boot, possibly paid twice (spec §14.6 item 5b).
  - Program and texture counts.
  - These landed after the last dev-side read: L1 environment lighting (PR 948), the A8 ground wear (PR 2106), the GH-984 wind and bend, glint slice 1 and C2b.
  - Memory on a wetland mission. CI's `memory` job walks `DEFAULT_MISSIONS` (`tools/src/perf/memory.ts`, line 83): `qarn_hadid_3_clearance`, `umm_zeitoun_4_clearance` and `khan_rafid_3_clearance`. None is a wetland mission.
- **The read that would settle it** (not run here). It needs one Metal browser on the runner's own port, never 5177, with music off and on a quiet machine:
  - `pnpm perf:fx -- --breakdown --maps=ein_qasab,wadi_halam_basin --presets=high`
  - then the same with `--maps=ein_qasab_3,jebel_matar,wadi_halam_basin '--views=ein_qasab_3:causeway_head,1;ein_qasab_3:causeway_head,1.6;ein_qasab_3:causeway_head,2.5;jebel_matar:farm,1;jebel_matar:farm,1.6;jebel_matar:farm,2.5'`. The value is quoted because it contains semicolons.
  - `defaultViews` special-cases only `ein_qasab` (`tools/src/perf/fx-cost-plan.ts`, about line 160). Without `--views` the other two read their boot views. The marker names above exist in the map JSON.
  - It passes if NET (total wet) is at most 1.0 ms at `high` on every view, and the whole-frame line against the basin is stated with its load.

### 2.4 The wetland visual scenario (PR 2262)

**State: not merged.** At its head it is report-only, with no baseline.

- **Where it is.**
  - `git ls-remote origin 'refs/pull/2262/*'` gives head `f541327b4`. That is the tip of `origin/claude/gh2251-water-glitter`, two commits: 8fc0ec690 and f541327b4, both 15 Dec, GH-2251, part of GH-1361.
  - `git merge-base --is-ancestor f541327b4 21b7f377a` is false. **On dev, no scenario frames a wetland map** (`tools/src/golden-diff/capture-protocol.ts` names no wetland map).
  - The remote still carries `refs/pull/2262/merge`. GitHub keeps that ref for an open PR, but I could not confirm the PR's state without `gh`.
- **What it adds.**
  - `WETLAND_SCENARIO`: `ein_qasab` at (14, 42.5), the marsh's western edge by the sandbox force, zoom 1.6, absolute `targetTick` 200.
  - Five layer checks, all on the LEGACY arm: `glint` (asked with `units` held hidden), `wet`, `marsh`, `ripples` and `rain`.
  - `wetland.test.ts` holds the framing inside the force's sight, using the renderer's own `computeFog`.
  - The scenario goes into shard 2 of `tools/ci/visual-shards.json`.
- **Gated or report-only.**
  - The first commit's title says "a gated wetland scenario".
  - **The second commit made it REPORT-ONLY** (`gated: false` in `BASELINES.wetland`). All five checks are PENDING, with infinite floors.
  - The reason given: a gated scenario whose checks cannot pass would hold shard 2 red after the bless, and hide regressions in `open-ground`, `kitted`, `graded`, `aftermath` and `ragdoll`.
- **Blessed for which environment: none.** `tools/golden-baselines/` has `darwin-arm64-swiftshader/` and `linux-x64-swiftshader/`, and neither holds a wetland capture, on dev or on the PR branch.
- **The follow-up it names** (the sun-glint design's D9 and D10, `docs/superpowers/specs/2026-11-16-sun-glint-design.md`):
  1. Write three CI readings into `MEASURED`.
  2. Set each floor at a third of the smallest.
  3. Drop `gated: false`.
  4. Bless from CI after the lead has looked.
  5. Falsify by forcing the glitter's gain to 0 with the unit lobe still on.
- **Limits worth knowing.**
  - It frames `ein_qasab` only. The P5 plan's second scenario, `wet-downs` (spec §10), does not exist.
  - The node ground draws the dry graph on a wet map (`GROUND_WET_TERM`, `terrain/mesh.node.ts`), so this scenario has no node-arm check.
  - That is not a player path today. `main.ts` (about line 1997) says a mission always draws through the legacy WebGL2 renderer, and `&gpu=` is sandbox-only. It becomes a gate at the WebGPU cutover.

### 2.5 The missions (GH-912)

**State: shipped and green. This gate does not hold the listing.**

- **What shipped.**
  - `ein_qasab_1_recon` plays on `ein_qasab`, `ein_qasab_2_foothold` on `jebel_matar`, and `ein_qasab_3_buildup` on `ein_qasab_3`.
  - All three shipped in PR 915 (0f7ac453b, 1 Nov), with the town gate (G1) and the playtest plans (`tools/src/backtest/plans/ein_qasab.ts`, `eq_ladder.ts`).
  - `target_minutes` are 6 / 7 / 7, and `time_limit_s` 720 / 840 / 840.
- **Playtest.** `pnpm playtest` runs in CI (`gates-playtest`, `.github/workflows/ci.yml`) and walks them in play order.
  - I found no per-mission outcome line pinned in `tools/src/backtest` for these three. The command prints them, and CI holds the credit and star ladders.
  - The most recent recorded lines I found are in PR 1937's message (6f84111ff, 3 Dec), on seed 424242.
  - Ein Qasab II went from 6.7 min, ROE 95, 3 stars to 6.7 min, ROE 90, 3 stars.
  - Ein Qasab III went from 7.0 min, ROE 80, 2 stars to 6.9 min, ROE 70, 2 stars.
  - The plan-ladder numbers from PR 915 are in its commit message. For example, the optimal rung on EQ II won 30 of 30, slowest 428 s.
  - The general caveat in CLAUDE.md applies: no real-player duration has been measured for any mission.
- **Findings in `docs/agent-notes/mission-findings.md`.**
  - "A scripted beat must fire on a live group (GH-912, 1 Nov 2026)". Three beats fired over nothing. They were re-keyed, and `plans.test.ts` guards them. **Closed.**
  - "A side never cuts a structure it owns". This left the neutral-wall rule as "worth the lead's look" and named Ein Qasab I to III. **Closed** by GH-1907 (PR 1937): an idle unit never cuts a wall.
  - The briefing copy was fixed for the chat filter in PR 1601 (GH-1417).
  - The design docs `docs/campaign/ein_qasab/script.md` §7 and `narrative.md` §13 hold the lead questions from design time. **I did not read them.** Whether any is still open is unverified.
- **The Free Play boot is already covered.** `packages/app/src/sandbox-works-boot.test.ts` boots every map in `Object.keys(maps)`, the three included, with field works on and off and on both sides. That is the PR 1662 failure class.

### 2.6 Found on the way (not in the brief)

- **Free Play seats.** The hostile anchor on `ein_qasab` is still `causeway_n` (22, 12) (`packages/app/src/sandbox-anchors.pinned.json`). The P5 item "a named hostile seat for `ein_qasab`" (spec §12.6, MDD gap G11) was never done, and the map has no `SANDBOX_SEATS` row. It is a playability check for a Free Play card, not a look gate.
- **The backdrop.** `jebel_matar` and `ein_qasab_3` use `wadi_halam_kit`, which carries an olive batch and a house batch.
  - The lead did look at it under rain. He saw Ein Qasab II's backdrop dry, and GH-940 (PR 946) fixed that (`renderer.md`, the lattice bullet).
  - What I found no ruling on is whether an olive backdrop belongs beside a Tabor-oak and willow theme. That question belongs with gate 1.
- **What the listing edit itself moves.** The precedent cards (GH-913 L8, GH-920 B7, GH-2003) each moved these:
  - **Map count.** The 56-map count is in `README.md` line 145 (`tools/src/readme_claims.test.ts`) and in `data/store/{en,de,es-ES,fr}.md` (`tools/src/store_copy.test.ts`). It is also the card count in `sandbox-menu.test.ts`.
  - **The set pin** in `sandbox-menu.test.ts`.
  - **Empty-set assertions.** Emptying the set also breaks three assertions that assume it is not empty: `UNLISTED_MAP_IDS.size > 0` (`sandbox-menu.test.ts`), and `UNLISTED.length > 0` with `FREE_PLAY_MAPS < mapFiles.length` (`store_copy.test.ts`).
  - **Copy.** The card copy `freePlay.map.<id>` already exists for all three ids in all five UI locales.
  - **No card badge.** The picker has no label or badge mechanism. The honest precedent is the description line, as in "A large 96 by 96 map".

## 3. Routes to listing them

Common to all three routes: the listing edit itself is small. It means the set entries, the pins above and one card test
per map, about a day including review. The cost is in the gates.

### Route A: list all three now, with a plain label in the card's description line

- **Work.**
  - Empty or delete `UNLISTED_MAP_IDS`.
  - Rewrite the three `freePlay.map.*` lines in five locales so each says it is a rain map with early art. The wording is the lead's call.
  - Move 56 to 59 in the README, the four store files and the tests, and fix the three empty-set assertions.
  - One PR, R1 (app and copy). About a day.
- **Risk.**
  - It reverses the lead's standing ruling (spec §12.5).
  - It shows cedar crowns as oaks, a desert tree as a willow and a bush as a lentisk, on a card next to 56 finished maps.
  - The store copy would count the three maps.
  - Readability on water is below the written floor.
  - `high` cost is unmeasured on two of the three maps.
  - Against that: the campaign already shows the same frames to anyone past Wadi Halam III, so the new exposure is the Free Play card and its earlier reach. A Free Play player reaches the maps without playing Wadi Halam I to III first.
- **Leaves open:** gates 1 to 4, all of them.

### Route B: trees first, then each map as its own reads pass (recommended)

- **Work.**
  1. **Trees, shared by all three maps** (section 2.1):
     - in the register the lead picks (decision 1): the P3 Meshy half (125 credits planned, 200 at most, possibly about 60 left, after the lead approves numbers and a close-up), or the GH-2050 path;
     - then `validate:meshes` and the three triangle censuses, with `ein_qasab_3` the tight one at 96.9%.
     - About one art PR across two to four approval rounds.
  2. **The readability bar:** the lead picks (a), (b) or (c) in section 2.2.
  3. **Then per map:**
     - one `perf:fx` read at `high` (section 2.3), about an hour of one Metal browser;
     - one `ground:capture --read` run scored for KDF, Sarim and civilians;
     - a look by the lead;
     - the listing edit for that map, so the count moves 56 to 57 to 58 to 59.
  4. **Suggested order:**
     - `ein_qasab` first: it has the cost read, the readability history and PR 2262's scenario.
     - `jebel_matar` next: the least water, 70 marsh tiles.
     - `ein_qasab_3` last: the heaviest decor and 370 marsh tiles.
- **Risk.**
  - Low for the look: a card appears only with its own evidence.
  - The count pins move three times, which costs three small PRs.
  - The wetland is offered as one map for a while.
  - The campaign keeps showing stand-ins until step 1 lands, as it does today.
- **Leaves open:**
  - PR 2262's gating follow-up and the `wet-downs` scenario: a regression watch, not a listing bar.
  - The `ein_qasab` hostile seat.
  - The node-ground wet terms (a WebGPU cutover gate).

### Route C: hold until every gate closes, then list all three together

- **Work.**
  - Everything in route B.
  - Plus PR 2262 merged and its `wetland` scenario gated, with floors from three CI readings and a bless after the lead looks.
  - Plus a `wet-downs` scenario on `jebel_matar`.
  - Plus the `ein_qasab` hostile seat.
  - Plus the hero sheet's frame 06 captured on Metal and passed.
  - Then one listing PR.
- **Risk.**
  - The slowest route. The gating follow-up needs three CI runs after PR 2262 merges, and a bless PR.
  - The maps stay unlisted the longest while the campaign shows them anyway.
  - Gate 2 still needs the lead to set a bar, because the written one cannot be met. Without that decision, this route never closes.
- **Leaves open:** only the node-ground wet terms.

## 4. Recommendation and default

**Recommend route B.**

- The only gate that matches the lead's own ruling is the trees. They are shared by all three maps, and in the P3 register they are cheap in credits (about 60 to 200).
- Once they land, each map's evidence is one cost read and one readability read.
- Route C ties the listing to regression machinery (a gated scenario, a second scenario) that protects the look after it is listed. That work is worth doing, but it is not what decides whether a card is honest.
- Route A puts known stand-ins on a card, against a standing ruling.

**Decisions for the lead, recommendation first.**

1. **The trees' register** (section 2.1). This comes first, because it sets the cost of everything after it.
   - **P3 register** (untextured, 2,500 triangles):
     - oak, willow and lentisk at 100 of the spec's 125 credits, possibly about 60 left;
     - one art PR;
     - no dependency on GH-2050;
     - it matches every other decor family on dev today;
     - a second swap is likely if GH-2050 later re-bakes all trees.
   - **LOOK 1 register** (textured, up to 9,000 triangles):
     - waits for GH-2050's ruling and build;
     - needs three new species that GH-2049 never made;
     - must fit `ein_qasab_3` under the 0.9 M ceiling, already at 96.9% with 2,500-triangle trees. At 9,000 a tree, it would need fewer trees, LOD twins or a higher ceiling.
   - **Recommendation:** the P3 register, if the lead wants Free Play cards this cycle. LOOK 1, if the wetland should wait for the roster-wide look.
2. **Route.** Recommend B.
3. **The readability bar on wet road and water.** Recommend (b): the figure-mask share of pixels at dE >= 15.6.
   - Set the floor from the first read on dev, because L1 landed after the 1 Nov reading (road 41%, water 47%).
   - Take the same read for Sarim and civilian figures before any card.

**Default if the lead does not choose: no change.** The three ids stay in `UNLISTED_MAP_IDS` under the standing ruling (spec §12.5). The
maps stay reachable through the campaign and the dev paths, as today. Nothing in this note is built until a route is picked.
