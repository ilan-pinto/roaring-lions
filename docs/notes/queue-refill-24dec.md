# Queue refill, 24 Dec 2026: slices ready to file

Drafted by builder B, read-only, from the seven umbrella issues and every comment on them: GH-826, GH-3018, GH-1382, GH-1401, GH-1226, GH-1408, GH-161. Read against `origin/dev` at `a7046a608` (v0.140.0 and after) and the 85 open PRs of 24 Dec. Nothing here is filed, built or labelled; the manager files them.

**The honest headline: these umbrellas are already mostly sliced.** The slices that were ready have issues or PRs (the table in section 3). What is left that is truly ready is the infantry kit family under GH-826 (three plans approved on 22 Dec, builds not yet filed) and three small pieces that those builds need first. That is **seven slices**, below, not eight. Nothing was padded in: the rest of the umbrellas wait on a ruling, on another issue or on a waiting branch, and section 4 says which.

Every slice below lands as a PR **PARKED until after Friday's release**, as every ruling on these plans says ("The build starts after Friday's release, and the lead sees pictures before it merges").

## 1. The seven slices

Lane B and prio p2 for all of them (the plans and issues they come from are lane B, p2). Locks: there is no label for the infantry kit's shared lists, so the three kit builds (K1, K3, K4) take them **one at a time**: each adds one team to `INFANTRY_KIT_TEAMS` (`tools/src/meshes/kit-contract.ts:77`), one `Team` entry to `tools/units/inf_kit_parts.py`, per-part rows to `kit-contract.test.ts` and `infantry-kit-shipped.test.ts`, and a row to `docs/ASSET_PROVENANCE.md`. No label lock applies (`lock:release-notes` is not needed: fragments go in `data/release-notes/next.d/`).

### K0. The kit graft: does it accept the part bones the three plans need? (probe, no art)

- **Title:** tools(GH-826): can the infantry kit graft put a part on `prop`, a gear bone and `death_root`? A test says which, and says no.
- **Lane / prio / risk:** B / p2 / R7-ci (tools and tests only).
- **Why now:** all three plans list this as "not established" and each says a "no" is a contract extension to be named to the lead, not worked around: the Mortar plan (section 7: "Whether the kit pass accepts `prop` and a gear bone as a part's bone is **not established**"), the Recon plan (a part on `prop`), the Sniper plan (the prone body's `death_root`).
- **Acceptance:**
  - A test in `tools/src/meshes/` builds a tiny skinned fixture and a part table that binds a part to `prop`, to a gear bone (the Mortar's `mtr_crew0_tube`) and to a prone twin's `death_root`, and runs the graft's own checks (`infantry-kit-pass.ts`) on each; the test names what the pass does for each (accepts, or refuses with the message).
  - Run red on a constructed failing input: the part table with a bone name the file does not carry must be refused by name, and a one-line mutation of the bone check (skip it) turns that test red. Put in the commit message.
  - If any of the three is refused, the PR writes the extension it would need as a short paragraph for the lead and **changes no contract**.
  - No GLB, no render, no Meshy. `pnpm validate:meshes` untouched.
- **Domain skills:** infantry-movement, rts-art-direction.
- **Locks / files:** `tools/src/meshes/infantry-kit-pass*.ts` and a new test file. No open PR touches `tools/src/meshes/kit-contract.ts` or `infantry-kit-pass.ts`.
- **Stands on:** the three plans on dev (PR 3026, 3027, 3028; `docs/superpowers/plans/2026-12-22-{mortar,recon,sniper}-team-kit-plan.md`), approved by "Approve all three" ([GH-3020](https://github.com/ilan-pinto/roaring-lions/issues/3020#issuecomment-7963567069), [GH-3017](https://github.com/ilan-pinto/roaring-lions/issues/3017#issuecomment-7963566978), [GH-3018](https://github.com/ilan-pinto/roaring-lions/issues/3018#issuecomment-7963567054)).
- **Lead still approves:** nothing for a "yes". A "no" is a contract change and goes to the lead before it is made.

### K1. The Mortar Team's upgrade kit (GH-3020 plan)

- **Title:** art(GH-826): the Mortar Team's upgrade kit on today's body, three tracks.
- **Lane / prio / risk:** B / p2 / R6-art.
- **Acceptance** (from the plan, section 10 and section 7):
  - Body unchanged (three scalings of the Rifle Squad's skinned body); kit from the approved v7 library plus the three Mortar-only items (sight unit, aiming posts, spotting scope); firepower on `weapons[0]` (`mortar_60`), sensors tier 3 draws both branch items.
  - Order: a `Team` entry in `inf_kit_parts.py`, then `export_infantry_kit.py --team mortar_team`, `pnpm kit:meshes -- --teams --id=mortar_team`, `pnpm encode:meshes`, `art/src/units/mortar_team.blend`, portraits, the frozen fixture `tools/src/fixtures/mortar_team_unkitted_<sha>.glb`, `docs/ASSET_PROVENANCE.md` row 246. `mortar_team` joins `INFANTRY_KIT_TEAMS` with its per-part rows.
  - Worst case 4,891 / 4,771 / 4,471 kit triangles a man, 14,753 in the file [estimate]; whole file 51,380, under the Rifle Squad's 55,412.
  - **0 Meshy credits, hard cap 0.** Nothing on the back (the fall is still the backward capture); no new line under the ground (the carbines' -257/-286/-276 mm stay recorded debt, GH-2680).
  - Gates verbatim in the PR: `pnpm validate:meshes`, `npx vitest run tools/src/mesh_roster.test.ts tools/src/mesh_gait.test.ts tools/src/meshes`. At most 4 Opus high-effort review rounds, one Metal check (a second asks the manager first). Garage close-ups at four turntable angles.
  - The `kitted` golden frame is re-blessed from CI in its own PR, never from the branch.
- **Domain skills:** rts-art-direction, infantry-movement.
- **Locks / files:** the shared kit lists above; `art/meshes/mortar_team.glb`, `assets/meshes/` (the encode also rewrites `assets/meshes/manifest.json`).
- **Stands on:** "[Approve all three]... The Mortar Team plan (PR 3026) is approved with its three defaults, 0 Meshy credits. The build starts after Friday's release, and the lead sees pictures before it merges." ([GH-3020](https://github.com/ilan-pinto/roaring-lions/issues/3020#issuecomment-7963567069)); the order "Mortar, Recon, Sniper" ([GH-826, 30 Oct](https://github.com/ilan-pinto/roaring-lions/issues/826#issuecomment-6512332069)); the gear look "real-world sizes, shaped to the body" ([GH-826, 28 Oct](https://github.com/ilan-pinto/roaring-lions/issues/826#issuecomment-6481396960)).
- **Lead still approves:** the pictures before merge (R1 close-ups, then the in-game and garage sheets). The sourced real-world sizes (K2) and the Mortar's death choice (K6) are theirs to see. No art numbers beyond the plan's.
- **Depends on:** K0 for the part bones, K2 for the sizes. Runs on a station with Blender (this cloud session has none).

### K2. Real sizes for the new kit items, sourced (docs, no art)

- **Title:** docs(GH-826): the real-world size of every new kit item in the Mortar, Recon and Sniper plans, with a source each.
- **Lane / prio / risk:** B / p2 / R0-docs.
- **Why now:** the three plans mark every size of a new item as an estimate and say sourcing each is "build step 1" (Mortar section 5.2: "none sourced yet"). Carving it out lets the three builds start on numbers and gives the tech-artist and physics reviewers something to read.
- **Acceptance:**
  - One table in `docs/art/` (or `docs/agent-notes/mesh-units.md`) per plan item: the item, the plan's size, the sourced real size, the link, and a verdict (keep, change by how much). Items: hand radio, spotting scope, binoculars, sight unit, aiming posts, tablet (Mortar); thermal sight, rangefinder, satellite antenna, drone case, whip (Recon); match optic, tungsten-core item, spotter's radio pack and whip (Sniper). Links only, no image copied (the repository holds nothing it cannot redistribute).
  - A size that differs from the plan by more than 10% is listed at the top, because it moves the plan's triangle estimate.
  - No render, no GLB, no Meshy.
- **Domain skills:** infantry-movement, rts-art-direction (its references on gear sizes).
- **Locks / files:** a new doc only.
- **Stands on:** the three plans (above) and the 28 Oct ruling "real-world sizes, shaped to the body" ([GH-826](https://github.com/ilan-pinto/roaring-lions/issues/826#issuecomment-6481396960)).
- **Lead still approves:** nothing; any change to a size that moves a triangle budget goes with that build's art numbers.

### K3. The Recon Team's body: the Rifle Squad's pilot body in three scalings (plan route B)

- **Title:** art(GH-826): the Recon Team on the Rifle Squad's pilot body in three scalings, armed, 0 credits.
- **Lane / prio / risk:** B / p2 / R6-art.
- **Acceptance** (Recon plan section 10, "Route B order"):
  - A `recon_zikit` row in `SOURCES` of `import_meshy_skinned_team.py` with the team extras (whip, tripod, scope in code), then `pnpm motion:meshes`, `pnpm gait:meshes`, `pnpm encode:meshes`; builds 1.84 / 1.78 / 1.72 m; all three men armed (answers the 26 Oct "wait for GH-746" ruling for this team); `art/src/units/recon_zikit.blend` (closes the missing-source gap); portraits; the frozen fixture; `ASSET_PROVENANCE.md` and `art/ATTRIBUTION.md`.
  - The death: the forward capture `inf_squad` got in GH-2883, which brings three new `WEAPON_UNDER` lines, named in the PR, not silent. `mesh_gait.test.ts` nothing under the ground in a living clip.
  - **0 Meshy credits, hard cap 0** for this slice (route C is not chosen).
  - No kit in this PR (K4 follows), so `recon_zikit` is not yet in `INFANTRY_KIT_TEAMS`.
- **Domain skills:** infantry-movement, rts-art-direction.
- **Locks / files:** `art/meshes/recon_zikit.glb`, `tools/units/import_meshy_skinned_team.py`, `tools/src/mesh_gait.test.ts` (rows for the new file; open PRs 2943 and 3056 also edit this test file, in other rows).
- **Stands on:** "The Recon Team plan (PR 3027) is approved with route B, the Rifle Squad's pilot body, and its other defaults, 0 Meshy credits. The build starts after Friday's release, and the lead sees pictures before it merges." ([GH-3017](https://github.com/ilan-pinto/roaring-lions/issues/3017#issuecomment-7963566978)).
- **Lead still approves:** the pictures (the new body is a visible change to a shipped team), and the three `WEAPON_UNDER` lines are named to them in the PR.
- **Depends on:** K0.

### K4. The Recon Team's upgrade kit

- **Title:** art(GH-826): the Recon Team's upgrade kit, sensors and armour.
- **Lane / prio / risk:** B / p2 / R6-art.
- **Acceptance** (Recon plan sections 5 and 10): the two tracks only (sensors, armour; the unit has no firepower track); the 30 Oct specialists placed (thermal sight and rangefinder, satellite antenna, drone case); worst case 5,431 / 4,561 / 4,471 kit triangles a man, 14,893 in the file [estimate]; `recon_zikit` joins `INFANTRY_KIT_TEAMS` with its per-part rows; `pnpm kit:meshes -- --teams --id=recon_zikit`, `pnpm encode:meshes`, portraits, `ASSET_PROVENANCE.md`; gates verbatim; at most 4 review rounds, one Metal check. 0 credits.
- **Domain skills:** rts-art-direction, infantry-movement.
- **Locks / files:** the shared kit lists; `art/meshes/recon_zikit.glb` (after K3).
- **Stands on:** the same Recon ruling ([GH-3017](https://github.com/ilan-pinto/roaring-lions/issues/3017#issuecomment-7963566978)) and the specialists "Recon: a thermal sight and rangefinder, a satellite antenna and a drone case" ([GH-826, 30 Oct](https://github.com/ilan-pinto/roaring-lions/issues/826#issuecomment-6512332069)).
- **Lead still approves:** the pictures before merge.
- **Depends on:** K3 (the body), K0, K2. One kit PR at a time with K1 and K5.

### K5. The Sniper Team's upgrade kit

- **Title:** art(GH-826): the Sniper Team's upgrade kit on today's two bodies, 1,600 triangles a body.
- **Lane / prio / risk:** B / p2 / R6-art.
- **Acceptance** (Sniper plan, as ruled on 22 Dec):
  - Today's bodies; rigid kit parts on bones that already exist (a prone body is one bone, so nothing can clash); **up to 1,600 triangles of gear a body and 4,700 in the file** (this replaces the 30 Oct 1,200 cap for this team); **no plate carrier on the prone bodies** (armour reads as helmet cover, throat, deltoids, sleeves, yoke); **both tier-3 branches drawn** at tier 3; sensors on the scope and the spotter, the whip laid back at 0.85 m, firepower on the prone `amr` only; gear already baked is not added twice; every part on the prone rifle reads at or above y = 0.
  - `sniper_team` joins `INFANTRY_KIT_TEAMS`; portraits; the frozen fixture; `ASSET_PROVENANCE.md` rows 247 and 1962; gates verbatim; at most 3 review rounds, one Metal check. **0 credits, hard cap 0.**
- **Domain skills:** rts-art-direction, infantry-movement.
- **Locks / files:** the shared kit lists; `art/meshes/sniper_team.glb`.
- **Stands on:** "Approve all three... today's bodies, up to 1,600 triangles of gear a body and 4,700 in the file (this replaces the 1,200 cap of 30 Oct for this team), no plate carrier on the prone bodies, both tier-3 branches drawn, 0 Meshy credits. The build starts after Friday's release, and the lead sees pictures before it merges." ([GH-3018](https://github.com/ilan-pinto/roaring-lions/issues/3018#issuecomment-7963567054)).
- **Lead still approves:** the pictures; the one thing the plan did not establish is the walker's clash census with a back pack, which the builder reports.
- **Depends on:** K0 (`death_root` as a part bone), K2. One kit PR at a time with K1 and K4.

### K6. The Mortar Team's forward fall: measure it, change nothing

- **Title:** art(GH-826): what a forward fall would cost the Mortar Team, measured, for the lead.
- **Lane / prio / risk:** B / p2 / R0-docs (a measurement; it ships no change to a death).
- **Why now:** the Mortar plan (section 9) says the forward fall is "a separate issue, with `inf_squad`'s measured trade in front of the lead", and notes that by `inf_squad`'s own result it would make the carbines deeper (-362..-402 mm there), not shallower. The plan's kit puts nothing on the back precisely because the fall is backward, so the answer decides whether a later back item is possible.
- **Acceptance:** run `tools/units/inf_squad_forward_fall.py` as a pattern on a scratch copy of `mortar_team`; report per man the below-ground reading of the body, carbine and bag in `fall` and `wreck`, before and after, beside `inf_squad`'s; and the three options of GH-2680 (release, pitch, hide) measured on this file if cheap. The numbers go on GH-826 for the lead. **No committed GLB, no change to a clip.**
- **Domain skills:** infantry-movement.
- **Locks / files:** none (a report in `docs/agent-notes/` or a comment).
- **Stands on:** the Mortar plan section 7 and 9, approved by [GH-3020](https://github.com/ilan-pinto/roaring-lions/issues/3020#issuecomment-7963567069); the measuring instruments exist on dev. The plan asks for it, so no further ruling.
- **Lead still approves:** whether to change the death at all (the report is for that ruling).
- **Depends on:** a station with Blender.

## 2. Suggested order

K0, K2 and K6 can start together (no shared files). K1 (Mortar) needs K0 and K2. K3 (Recon body) needs K0. K4 (Recon kit) needs K3. K5 (Sniper) needs K0 and K2. The three kit PRs (K1, K4, K5) are serial because they edit the same lists and the same `ASSET_PROVENANCE.md` and `assets/meshes/manifest.json`; the order the lead gave is Mortar, Recon, Sniper.

## 3. What the seven umbrellas already have (so none of it is re-filed)

| Umbrella | Already sliced or built | Where it stands |
|---|---|---|
| GH-826 | Rifle Squad, Demolition, Yahalom kits shipped; Sarim figure (GH-2690) and Militia Cell (GH-2799) shipped; Breach plan GH-2931 (blocked, PR 2989 open), AT plan GH-2955 (building); Mortar, Recon, Sniper plans merged (K1 to K6 above are their builds) | Back gear in death clips GH-1572 and the hold station GH-1573 are open and filed |
| GH-3018 | the Sniper plan, merged in PR 3028 | K5 |
| GH-1382 | Six Sarim types built; GH-2801 carrier (ready-to-build), GH-2802 HMG team (building), GH-2803 observer team (awaiting ruling; PR 3084 open); GH-3051 the 12 units on the versus camp menu (blocked) | The menu waits on Friday's release and GH-2981, per the 22 Dec ruling ([GH-1382](https://github.com/ilan-pinto/roaring-lions/issues/1382#issuecomment-7964277373)) |
| GH-1401 | The lead picked "props M1, rocks M2, no M3" on 5 Dec; GH-2647 rocks (PR 2663 open), GH-2648 props (building; the lead approved the look on 24 Dec) | Trees take no layer by the pick; real trees come from GH-2049 |
| GH-1226 | S1 to S8 and the 4 Dec tuning shipped (PR 1943, 2042); GH-3085 dry-soil patches and GH-3114 sand on the node path, both building | S9, see below |
| GH-1408 | Beat 5 and 6 (PR 2041), beat 12 (GH-2683, GH-2650) shipped; the beat-12 clinic fix is built on another branch and "follows after Friday"; `prefers-contrast` merged | See below |
| GH-161 | Wadi Halam crest and backdrop shipped; the report-only golden scenario for the backdrop shipped (GH-2656, GH-2667), so the 10 Nov "LEFT" list on the issue is stale; GH-3021 Mina Sahil ridge (PR 3040 on hold), GH-3055 look 3 and GH-3054 fog (building) | See below |

## 4. Checked and not ready (so the manager does not have to ask)

- **GH-1226 S9, `green` in the height blend** (five Wadi Halam maps, with the GH-1167 grass skipping exposed rock): the ruling exists ([decision 1, 12 Nov](https://github.com/ilan-pinto/roaring-lions/issues/1226#issuecomment-6817161487): "green follows in S9") and GH-1167 is closed. But the green keys exist only "for the record" in the design (section 2.2) and were never put to the lead as art numbers, and it edits the node ground files that the building issues GH-3085 and GH-3114 and PR 2262 hold. File it after those land, with the green numbers as a table for the lead first.
- **GH-1408 KS-09 and KS-11:** left as ruled by the 9 Oct and the second-pass notes; the fix options (a) to (c) on the issue need a ruling that has not been given. The tester items wait on GH-302 wave 1, which has not reported.
- **GH-161 hills on the other campaign maps, and the 64 x 64 map spike:** the lead ruled "one map first" on 22 Dec, so more hills follow the Mina Sahil result (PR 3040 on hold for pictures). The spike was gated "only after the Fords crest has been played": nothing on the issue says it was played.
- **GH-1401 anything beyond props and rocks** (bushes, reeds, grass, trees): the lead's pick names rocks; trees are GH-2049.
- **GH-1382 menu and the three staged units:** blocked or already filed (table above).
- **Kit follow-ups that need the lead first:** Mortar forward fall (K6 measures it); the three buried carbines' options (release, pitch, hide, GH-2680).

## 5. Branches and PRs checked for collisions

All 85 open PRs of 24 Dec (their changed files), plus the pushed branches with no PR: `claude/gh3055-look-3`, `claude/gh3054-fog-height`, `claude/gh3055-hill-looks`, `claude/gh3021-picture-sheet`, `claude/gh2887-preview`, `claude/gh2887-small-billows`. Overlaps with the kit slices:

| Shared file | Open PRs that edit it |
|---|---|
| `docs/ASSET_PROVENANCE.md` | 2135, 2874, 2921, 2927, 2974, 2988, 3056 (appends rows; a rebase, no semantic clash) |
| `assets/meshes/manifest.json` | 2309, 2874, 2921, 2927, 2974, 2988, 3056 (the encode rewrites it) |
| `tools/src/mesh_gait.test.ts` | 2943, 3056 (K3 only) |
| `tools/units/rig.py`, `docs/agent-notes/mesh-units.md` | 3056 (officer art); 2147, 2309 also edit the notes |
| `packages/app/src/mesh-catalogue.ts` | 2874, 2921, 2927, 2974, 2988 (none of K0 to K6 edit it: kit teams are already in the catalogue) |
| `tools/src/meshes/kit-contract.ts`, `infantry-kit-pass.ts`, `inf_kit_parts.py`, `export_infantry_kit.py` | none |
| `art/meshes/{mortar_team,recon_zikit,sniper_team}.glb` | none |

PR 3056 (officers S8 art) is the one to watch: it edits `rig.py` and `mesh_gait.test.ts` and the manifest. K3 should wait for it to merge or rebase on it.

## 6. What I did not check

- Whether this cloud session or a Mac station will run the Blender steps: this session has no Blender on PATH.
- The numbers in the three plans are the plans' own estimates; the builds measure them.
- I did not open the lead's picture sheets (they are on branches that are not for merge), only the issue comments about them.
