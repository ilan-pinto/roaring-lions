# Asset provenance

Where every shipped asset came from, and which ones cannot ship as-is.

Written 2026-08-30, when the project lead stated an intent to **close-source the
game and release it on Steam**. That changes what matters: redistribution of
*source* stops being the question, and **commercial use** plus **attribution
obligations that survive into a credits screen** become the question.

The credit to Meshy (CC BY 4.0, kept as a courtesy: the output is owned, as the
account was on a paid plan throughout, item 1 closed 15 Nov 2026) is in
[`art/ATTRIBUTION.md`](../art/ATTRIBUTION.md) (GH-933); this file stays the
per-file register.

This file is a snapshot with a date on it. It is not a gate. See
"The gap" below for why that is the most important line in it.

The in-game credits screen (`ui/credits.ts`, `/credits`) is the player-facing
surface of this file: `credits-data.ts` carries forward only the entries
whose licence requires a credit — the Namer's, below — plus the AI-generated
disclosure this file's own header already anticipated.

---

## Status, 2026-10-06 -- the A3.2 licensing pass (GH-185)

Every tracked file under `assets/` and `art/` now has a row in the register
below: **995 files, 138 rows**. `python3 tools/check_provenance_register.py`
re-checks that against `git ls-files` (how it was falsified is at the foot of
the register). It proves a row *exists*. It does not prove the row is true:
each cell is as good as the commit, docstring or task id it cites, and where
nothing is cited the cell says **Unrecorded** rather than guessing.

What the pass found, most important first:

1. **A Tiger-derived tank set was still tracked**, in a place the earlier
   retirements never looked: `packages/app/public/assets/sprites/TNK/`, 16
   frames, `test.png` and a manifest reading `"unit": "tiger_tank"`, committed
   2026-08-03. Beside it sat `INF/`, 16 frames rendered from BlendSwap's
   "Human Male Soldier" by contmike (CC BY 3.0, #40767), an attribution the
   credits screen has never carried. Nothing has served either
   directory since `bf909d0b` (2026-08-03) pointed `publicDir` at `assets/`,
   and nothing references them, but both were in a public repository. **Deleted in this PR**; they
   stay in history like the rest ("History is kept").
2. **Thirty-three shipped files carry a question the repository cannot
   answer.** Thirteen are audio: the main theme, its two re-cut mission beds
   (two formats each, AU-7) and the four voice lines (in two formats each) are
   AI-generated or cut from AI-generated audio, and the plan or tool is not
   recorded (items 2 and 3). The lead's ElevenLabs Sound Effects (GH-782: the
   barrage, bomb, jet and whistle sets and the Peten rotor loop, 26 files) were
   in this count until 25 Oct 2026, when the lead confirmed they were generated
   on a paid ElevenLabs plan (tier not named): they are **cleared** (item 2).
   Twenty have no recorded origin at all: the four
   favicon files and the sixteen ground-tile files (items 5 and 7). The two
   briefing videos that used to be counted here were removed on 2026-10-11
   (item 4).
3. **130 of the 131 shipped meshes derive from Meshy output** (the exception
   is `spoil_heap.glb`, built from primitives). *This is the 6 Oct 2026 count,
   not re-derived: 172 GLBs ship under `assets/meshes/` on 15 Nov 2026, and
   the register rows are the authority.* The Meshy plan question (item 1) gated
   the most files. **Closed 15 Nov 2026** (paid plan throughout; "Meshy terms
   of 19 Sep 2026" below).
4. The ground props' ledger lines were never committed, and this file said
   they were (item 9).

### Audio, after polish pass F (AU-10, 9 Oct 2026)

Every audio file that ships has a row in the register below. By class:

| Class | Files | Made by | AI | Commercial build |
|---|---|---|---|---|
| Battle effects and garage cues, other than the recorded sets in the next three rows | `assets/audio/{impact_bounce,...,ui_kit_fitted}/` | `tools/gen_audio.py`, procedural synthesis | No | Ships (CC0-1.0) |
| Small-arms fire (GH-1904, 30 Nov 2026) | `assets/audio/small_arms/` (6 files) | Three CC0 Freesound recordings found through Openverse; `tools/gen_audio.py` skips a set that holds recorded clips | No | Ships (CC0-1.0) |
| Heavy machine gun, autocannon, tank gun, unit destroyed and near miss (GH-1904, the lead's pick by ear, 24 Dec 2026) | `assets/audio/{hmg,autocannon,tank_gun,destroyed,near_miss}/` (28 files) | Seven CC0 Freesound recordings by qubodup and one by Nox_Sound, cut by `tools/prepare_recorded_sounds.py`; `tools/gen_audio.py` skips them | No | Ships (CC0-1.0) |
| Missile launch, mortar launch, hit that goes through and active protection (GH-1904, the lead's pick by ear, 29 Dec 2026) | `assets/audio/{atgm_launch,mortar_thump,impact_pen,aps_intercept}/` (24 files) | CC0 Freesound recordings by qubodup, Mozfoo, Rudmer_Rotteveel and loganzsound, cut and in part mixed by `tools/prepare_recorded_sounds.py`; `tools/gen_audio.py` skips them | No | Ships (CC0-1.0) |
| The polish-pass-F cue set: confirm, deny, three alert tiers, objective new/complete/failed, mission start, victory, defeat | `assets/audio/{ui_confirm,...,defeat}/` | `tools/gen_audio.py` (ported from `docs/polish/audio/cue_candidates.py`), procedural synthesis | No | Ships (CC0-1.0) |
| The main theme | `music/holding_the_perimeter.mp3` | a Google generative-AI service (named by the file's own C2PA record; the product is not), from `docs/audio/main-theme-prompt.md` | **Yes** | Open: item 3 (the product and its terms) |
| The mission's calm and battle beds (AU-7, #493) | `music/holding_the_perimeter_{calm,battle}.{ogg,m4a}` | `tools/recut_music.py`: slices of the theme, nothing generated or added | **Yes, by inheritance** | Open: item 3, inherited |
| Four Hebrew unit voice takes on three keys (`he.infantry.{move,attack,death}`) | `voice/he/**` (8 files) | ElevenLabs, supplied by the lead (placeholders) | **Yes** | **Left out** (D5, A3): see below |
| The fire-support sound effects (GH-782): a mortar round landing (3 takes), the 500 kg bomb (3), the fighter-jet pass (4), the incoming whistle (2), and the Peten's rotor loop | `barrage_impact/`, `strike_impact/`, `jet_flyby/`, `incoming_whistle/`, `support/` (26 files) | ElevenLabs Sound Effects, supplied by the lead (14 takes, cut and levelled by `tools/prepare_support_audio.py`) | **Yes** | **Ships** (paid ElevenLabs plan, confirmed by the lead 25 Oct 2026, tier unnamed; item 2): see "Fire-support sound effects" below |
| Seven Hebrew lines in the lead's own voice: six announcer lines (`he.common.announce_{defeat,medic,mission_start,objective_active,objective_complete,reinforcements}`) and a second `he.infantry.attack` take | `voice/he/common/announce_*_01a`, `voice/he/infantry/attack_02a` (14 files) | Recorded by the lead, 2026-10-09 (the medic call 2026-10-26, GH-753); trimmed and normalised by `tools/voice_prep.py` | No | Ships (`LicenseRef-owned`, his own voice): see "Voice lines recorded by the lead" below |
| Eight more Hebrew takes in the lead's own voice on five keys (`he.common.ack`, `he.crew.{attack,jeep}`, `he.engineer.move`, `he.air.missile`; GH-1904) | `voice/he/common/ack_0{2,3}a`, `voice/he/crew/*`, `voice/he/engineer/move_01a`, `voice/he/air/*` (16 files) | Recorded by the lead, 2026-12-29 and 2026-12-30; cut and levelled with ffmpeg | No | Ships (`LicenseRef-owned`, his own voice): see "Unit lines recorded by the lead" below |
| Three ambience beds (open, town, ridge) | `ambience/amb_{open,town,ridge}.{ogg,m4a}` | `tools/gen_audio.py`, procedural synthesis | No | **Switched off** since 9 Oct 2026 (`AMBIENCE_ENABLED = false`, the lead's ruling): declared and validated, fetched by no build. Ships nothing audible; CC0-1.0 if it ever does |

**How the four placeholder keys are kept out of a commercial build.**
`python3 tools/validate_audio.py --commercial` fails on every variant whose
`source` records an unconfirmed licence: today the four ElevenLabs voice takes
(the lead's own recordings beside the voices are not touched, and
`he.infantry.attack` keeps his take in a commercial build). The lead's
ElevenLabs sound effects (the barrage, bomb, jet and whistle variants and the
`support_air.rotor` loop, GH-782) were in the same list until 25 Oct 2026; each
`source` now records the paid plan, so the gate no longer sees them.
`python3 tools/validate_audio.py --commercial-manifest OUT` writes the
manifest a commercial build ships (those variants removed, every key still
declared, its take list empty, so it plays nothing), proves it clean against
that same gate, and prints the 10 files the bundle must leave out (the ten
voice files; the 26 sound-effect files are in the manifest and ship).
`tools/test_validate_audio_mix.py`, inside `pnpm validate:audio`, pins both
halves against the shipped `data/audio.json`. What does not exist yet is the
commercial build itself: its packaging step must use that manifest and delete
the printed files from the output, because Vite copies the whole of `assets/`
(the `publicDir`) into every build. **The gate covers the music since GH-2156**: the
theme and its two beds carry `source` "licence unconfirmed (item 3)", which the
gate reads, so a commercial build leaves them out as it does the voices and the
free browser build keeps them. The open question (item 3) is still the lead's to
settle (audit L6); settling it means editing those three `source` fields.

**The commercial asset cut, report only (GH-1415, 17 Nov 2026).** `pnpm
commercial:cut` (`tools/commercial_asset_cut.py`) lists every file under
`assets/` that a commercial build would leave out, from three records: a
register row whose Rights cell records an uncleared licence ("not confirmed",
"unrecorded", "pending", "open question"; a `Same as its source row` twin takes
its `art/meshes` row), a shipped file no row covers, `validate_audio.py`'s
`commercial_manifest`, and a `data/video.json` entry not `confirmed`. It also
lists the audio files on which the register and `data/audio.json` disagree (none since GH-2156, which marked the theme and its beds in
both). `--dist DIR` says which of them a built app
holds. It removes nothing and exits 0: the shipped build is unchanged until the
strip step lands, which is the lead's call. On 31 Dec 2026 it lists 24 shipped
files: the theme and its four bed files (item 3, both records since GH-2156), the eight voice
files (item 2, both records), the eight ground tiles (item 7) and the three
favicons (item 5). `tools/test_commercial_asset_cut.py` (CI, `gates`) is its
unit test.

**The credits screen** names all of it (`credits-data.ts`, `credits.ai.*` in
`en.json`): the generated theme and the music cut from it, the ElevenLabs
placeholders and their exclusion from a commercial release, the AI-generated
fire-support effects (which ship), and the synthesised cues and other effects (item 10).

### Retired, and confirmed gone

| What | Where it was | Now | Evidence |
|---|---|---|---|
| `TNK_HULL`, `TNK_TURR` (Tiger-derived; re-rendered from `mbt_lavi.glb` on 2026-09-25) | `assets/sprites/` | **Gone.** All 3,814 sprite files were deleted in A3.3 (#374, commit `5a08b70f`, 2026-10-04) | `git ls-files assets/sprites` is empty; `tools/sprites_retired.py` refuses to recreate it |
| The older Tiger set: 16 frames, `test.png`, manifest `tiger_tank`, written by `tools/render_tiger.py` | `packages/app/public/assets/sprites/TNK/` | **Was still tracked at `origin/main` (`b44df7aa`, this pass's base); deleted by this PR.** It escaped the 2026-09-25 re-render and A3.3 because neither looked outside `assets/sprites/` | `git grep` finds no reference to it; the script and the frames arrived together in `339d1ada` |
| 16 frames of "Human Male Soldier" by contmike, CC BY 3.0 | `packages/app/public/assets/sprites/INF/` | **Deleted by this PR** | `tools/render_soldier.py` as of `810776469` wrote them and named the credit |
| `JEEP_HULL` (downloaded model, no licence) | `assets/sprites/JEEP_HULL/` | **Gone** with the sheets (#374); `art/src/jeep_shoded.blend` and `render_jeep.py` went on 2026-09-25 | HANDOVER G0 #2 recorded closed by deletion |
| `NAMER_HULL`, `NAMER_TURR` (Mutte, CC BY 3.0) | `assets/sprites/` | **Gone** (#374). The on-screen credit was removed on the lead's ruling (PA-29, 9 Oct 2026): item 6 | `git ls-files` finds no `NAMER_` path |
| The first `INF` sheet (KolosStudios soldier FBX, "LICENCE UNVERIFIED") | `assets/sprites/INF/` | Deleted 2026-08-10 (`ff2abe08`) | |
| `art/src/soldier_kolos.fbx` (embedded a Synty POLYGON texture path) | `art/src/` | Deleted 2026-09-25 (`38ea4a20`, `30b069c0`); it never shipped | `git ls-files` lists no `.fbx` at all |
| Unit icon crops, `assets/ui/icons/units/` (cropped from the sheets) | `assets/ui/icons/` | Deleted in #374 | |

How the search was done. No tracked path contains `synty`, `tiger`, `kolos`,
`TNK_`, `JEEP_HULL`, `NAMER_` or ends in `.fbx`. A byte scan of the 2,198
tracked files outside `docs/` and the lockfile (after the deletion; before it,
the 2,232 included the `tiger_tank` manifest) for `synty`, `polygon military`, `kolos`,
`tiger tank`, `contmike` and `mutte` finds only prose and one data entry:
the paid-pack warnings in `CLAUDE.md`, `CONTRIBUTING.md` and the blender-art
agent; `tools/units/kit.py`, `tools/render_vehicle_glb.py` and `.gitignore`
explaining why those models left; and the Mutte history (`credits-data.ts`'s comment, its
test's guard, `tools/render_namer.py`, `art/src/ifv_dmm08_LICENSE.html`: item 6). The
two `.glb` "hits" a looser search shows are digit runs inside float data.

### Open items for the lead

| # | Item | What is missing | What would close it |
|---|---|---|---|
| 1 | **Meshy plan tier for commercial use.** **Closed 15 Nov 2026 (GH-933).** | Nothing for ownership: the lead confirmed on 15 Nov 2026 that the Meshy account was on a **paid plan for every generation, from about 29 Aug 2026 to now**. Under Meshy's Terms of Service (Last Updated 19 Sep 2026) §3.2, customers on a paid plan own their Customer Output, so commercial use and redistribution in a shipped binary are covered on the reading of §3.2 (not legal advice). The repository still holds the lead's word, not a plan name or receipts; `tools/src/meshy/pricing.ts` prices on the Pro rate and is a cost constant, not a record. The §2.4 AI-identifier check is recorded in "Meshy terms of 19 Sep 2026, and the §2.4 AI-identifier census" below | Closed. The `asset.generator` follow-up (below) is still open: the tooling and gate landed in GH-1422, and none of the 151 files is stamped yet |
| 2 | **ElevenLabs commercial licence (D5).** | **Split on 25 Oct 2026.** *The sound effects are cleared:* the lead confirmed in chat that the ElevenLabs Sound Effects he supplied for GH-782 (26 files: the barrage, bomb, jet and whistle sets and the Peten rotor loop) were generated on a **paid** ElevenLabs plan. He did not name the tier, so the repository holds his word and no plan name or terms; each `source` in `data/audio.json` says so, and they are in the commercial manifest. *Four Hebrew voice lines (8 files) are still open (a fifth was removed on 31 Dec 2026, the lead's word, GH-1904):* declared `LicenseRef-owned`, but the plan and date of generation are unrecorded and the licence was never confirmed. The lead's confirmation covered the sound effects only and is not extended to the voices. `CONTRIBUTING.md` says a free-tier TTS output cannot be committed. Already on HANDOVER's "open for the lead" line | For the voices: plan name and date, with the same two answers as item 1 (commercial use of outputs; redistribution in a shipped binary); or delete the four variants (an empty `variants` list plays nothing). Until then a commercial build ships `validate_audio.py --commercial-manifest`'s output, which leaves the voices out (AU-10, "Audio, after polish pass F" above; 8 files now). For both: the tier, if the lead wants it on record |
| 3 | **The main theme's generator.** **Narrowed (GH-2071): the vendor is on record, the product, plan and terms are not.** | `holding_the_perimeter.mp3` is AI-generated from `docs/audio/main-theme-prompt.md` and declared CC-BY-4.0 with the credit "Ilan Pinto". Its two re-cuts, the mission's calm and battle beds (`holding_the_perimeter_{calm,battle}.{ogg,m4a}`, AU-7), are slices of it and carry the same question. **What the file itself records** ("The main theme's embedded record", below): a signed C2PA manifest saying "Created by Google Generative AI", with a SynthID watermark applied, time-stamped 5 Sep 2026, the prompt's date. **What is still not recorded:** which Google product made it, on what plan, and the terms that product's output falls under. A CC-BY grant covers only what the grantor owns, which depends on those terms. This session could not read Google's published terms (the host is outside its network allowlist), so **no clause is quoted here and none is assumed** | The product's name (the app or API it was generated in), the plan, and the terms' public URL with the clauses on commercial use, attribution and redistribution, read by the lead or by a session that can reach it; a screenshot of the generation page would also do. Until then the theme is not cleared for a commercial build |
| 4 | **The two briefing videos.** | **REMOVED 2026-10-11 (the lead's request, to be replaced by videos he makes himself).** `assets/video/tel_marum_{2,3}_briefing.mp4` were deleted, with their `data/video.json` entries and the two `briefing_video` lines in `tel_marum_2_foothold.json` and `tel_marum_3_clearance.json`. They had no recorded origin (the commit said only that the lead cut them; the container's encoder tag read `Google`; each carried an AAC audio track). They stay in git history (commits b0177497 and 22f97611) | Nothing remains to establish for the files themselves. When the lead supplies his own videos, each needs its `data/video.json` entry recorded honestly (`docs/cinematics/README.md`); `pnpm validate:data -- --commercial` fails any entry not confirmed. `assets/video/` is empty and `data/video.json` has an empty `files` object |
| 5 | **The lion emblem.** | `art/favicon/favicon.png` and its three favicon sizes: "the lead supplied" it (commit `a76d4652`). By inspection it has the look of generative-model output; the repository records no tool | The tool and its terms, or a statement that it was drawn |
| 6 | **The Mutte credit after A3.3.** | **Closed 9 Oct 2026 (PA-29, the lead's ruling: remove it).** The Namer sprites it was for are deleted and nothing now shipped derives from that model, and the Namer is a Meshy model. `CREDITS.assets` is empty, the entry and its `en.json` line are gone, and `credits-data.test.ts` fails if a Mutte/BlendSwap credit or a sprite-sheet wording returns. `art/src/ifv_dmm08_LICENSE.html` stays tracked as the record of what was once credited | None. A future work that needs a credit goes in `CREDITS.assets` and renders without other changes |
| 7 | **The images behind the Meshy image-to-3D assets, the ground tiles and the character portraits.** | The lead supplied source images (the image fed to Meshy for each supplied building, vehicle, civilian and tile; concept images for the five characters). How those images were made is not recorded. The eight ground tiles (16 files) are the cleanest case: the image *is* the shipped asset | The tool that made each image, or "drawn" |
| 8 | **Draco decoder notice** (minor). | `assets/draco/` ships the Apache-2.0 decoder with a README that links the licence. Apache-2.0 section 4 asks that recipients get a copy of the licence text, and the credits screen lists only `three` | Add `LICENSE` text beside the decoder and one credits line |
| 9 | **Meshy record gaps.** | (a) The seven ground props (2026-09-27) are in this file by task id, but `art/meshy/ledger.jsonl` starts on 2026-09-30, so their ledger lines were never committed, the prompts here are truncated, and the earlier text "full prompts are in the ledger" was false. `tools/terrain/export_meshy_props.py` resolves its sources through the ledger and cannot find them. (b) The olive and desert-tree sources have no task ids. (c) Four ledger tasks are cited nowhere in this file and ship nothing: first previews of `atgm_post` (`01a10c31`) and `recoilless_rifle` (`01a10c3f`), and two `loiter_drone` previews of 5 Oct (`01a10c42`, `01a10c4d`), 80 credits | The early ledger lines if they survive in the main checkout's untracked file (not looked at: this pass never touched it); otherwise the doc stays as the record |
| 10 | **The credits screen's AI disclosure.** | **The audio half is closed (AU-10, 9 Oct 2026):** the disclosure is three `en.json` paragraphs now (`credits.ai.*`), naming the generated theme and the mission music cut from it, the ElevenLabs placeholder voices and their exclusion from a commercial release, the AI-generated fire-support effects (GH-782, ElevenLabs Sound Effects; they ship, being cleared on 25 Oct 2026), and the synthesised cues and other effects, and the stale "four art gates" line is gone (`credits-data.test.ts` pins all of it). Still omitted: the videos and the images (items 4, 5 and 7). Before AU-10, `CREDITS.aiDisclosure` said "Some models were generated with Meshy ... passes the same four art gates", and the "four art gates" had been retired with `validate:assets` in #374. Separately, 1,848 of the 2,416 commits on `main` (at `c626848f`) carry a Claude co-author trailer, so every Blender script, the audio synthesiser and the SVG paths were written with Claude Code; this register files that under "No" (procedural, no generative art tool). Whether a Steam disclosure should count it is the lead's reading | For the videos and images: a wording decision once items 4, 5 and 7 are answered, then a line in `credits.ai.*` |

### The main theme's embedded record (GH-2071)

`assets/audio/music/holding_the_perimeter.mp3` carries a C2PA manifest in an ID3 `GEOB` frame
(MIME type `application/c2pa`). It was read from the file's bytes; nothing was fetched. What it says:

| Field | Value |
|---|---|
| Signer | Google LLC: certificate chain "Google C2PA Media Services 1P ICA G3", under "Google C2PA Root CA G3" |
| Claim generator | "Google C2PA Core Generator Library" (this names the signing library, not the music product) |
| Action 1, `c2pa.created` | description "Created by Google Generative AI."; digital source type `trainedAlgorithmicMedia` (IPTC) |
| Action 2, `c2pa.edited` | description "Applied imperceptible SynthID watermark."; digital source type `trainedAlgorithmicMedia` |
| Time-stamp | 2026-09-05 19:43:51 UTC, from "Google Core Time Stamping Authority"; the prompt file is dated 2026-09-05 |

What this settles: the generator is a Google generative-AI service, and the file is watermarked
with SynthID, so it will read as AI-generated to anyone who checks. What it does **not** settle:

- which Google product (the manifest names the signing library, not the product);
- the plan or account type, and so which terms apply: Google publishes different terms for its
  consumer apps and its developer and cloud services, and picking one would be a guess;
- whether those terms give the project ownership of the output, or only a licence to use it.
  The project's CC-BY-4.0 declaration and the credit "Ilan Pinto" assume ownership.

The recut beds (`holding_the_perimeter_{calm,battle}.*`) are re-encoded by ffmpeg and carry no
manifest, but they are slices of this audio, so the same watermark and the same question apply.

**Open question for the lead (HOLD FOR LEAD):** which Google product and plan generated the theme on
5 Sep 2026, and do its terms allow commercial use of the output and its redistribution in a
shipped game, with or without attribution? The answer, the terms' URL and the clauses that
matter close item 3. If the answer is no, or cannot be established, the theme and the two beds
leave a commercial build, as the voices do (item 2).

### The register

<!-- register:start -->
One row per asset. A standing mesh and its wreck share a row, and so does a
family such as `boulder_{0,1,2}`. The first column is read by the checker:
every path in backticks is a file or a glob (`{a,b}` expands, `*` stays inside
one directory, `**` crosses directories).

- **Made from.** "Ledger `x`" is the entry named `x` in `art/meshy/ledger.jsonl`;
  its preview, refine and remesh task ids are in the section the Record column
  names. "Supplied Meshy export" is a web-UI export the lead put in the
  gitignored `art/blend/`, named here by the stamp in its filename (no task id
  was kept); the exporter's docstring is the record.
- **Tool.** *Meshy CLI* is `pnpm meshy` (text-to-3D preview, refine, remesh).
  *Meshy web export* is image-to-3D, texture or part-segmentation through
  Meshy's web UI. Every Blender step is headless 5.2 running the named script.
- **AI-generated.** *Yes: X* means the file contains or derives from output of
  tool X. *No* means hand-built or built by code, with no generative art tool;
  code written with Claude Code is counted there (item 10). *Derived from Meshy
  meshes* is a render or photograph of a Meshy-derived GLB. *Unrecorded* means
  the repository does not say.
- **Rights.** *ARR* is "all rights reserved" (`data/LICENSE.md`), the
  claim the project makes over its own output; for Meshy-derived files it can
  hold only as far as Meshy's terms allow, which is item 1 (closed 15 Nov 2026: paid plan, Meshy terms §3.2). *CC BY-SA 4.0
  window (n of m)* means n of the row's m files have had no commit since
  2026-08-30 or earlier: the repository was public under CC BY-SA 4.0 from
  2026-08-04 to 2026-08-30, a grant is irrevocable for copies taken then, so
  those bytes carry it as well as ARR.

#### Infantry and crew teams (`art/meshes/*.glb`)

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `art/meshes/at_team.glb`<br>`art/src/units/at_team.blend` | Spike AT Team (KDF) | Ledger `at_team` (text-to-3D a-pose, refine 2k, remesh); Meshy part `spike_launcher`; the spotter's binoculars (GH-1706) are procedural glasses and a neck strap on his chest, coloured from the figure's own bake. Since GH-1847 (27 Nov 2026) the file is re-imported again: the Spike's Meshy remesh `01a10c61` is no longer held by Meshy, so `import_meshy_kdf_team.py` recovers the Spike (its geometry and its half of the atlas) from this file at a pinned revision (`65526e65d`; no Meshy call), cuts each arm at its own measured elbow and straightens it there, and writes each elbow's hinge (`rl_elbow_hinge`) for the motion pass's hold; since the lead's ruling of 28 Nov 2026 the Spike lies ON the gunner's right shoulder with a procedural command-launch-unit box at his eye (12 tris, painted with a texel of the Spike's own bake; no Meshy call); since the lead's approval of 29 Nov 2026 (seat B) the Spike rests on that shoulder by its own underside, slid back 0.60 m, and the spotter carries the KDF carbine (`art/parts/kdf_carbine`, 380 tris, Meshy task 01a10c6f as cut for the Rifle Squad; no new Meshy call) slung on his chest and raises the binoculars to his eyes in fire, moveFire and the kneel; the carbine's bake is taken from the right half of `inf_squad.glb`@`13f667ff` (the part file's own bake is black) into a third slot of the atlas, now 3072 x 1024; since the lead's ruling of 30 Nov 2026 ("Fix it first") each arm is cut as its two measured segments, the shoulder joint at the humeral head (0.80 H; it was the middle of the upper arm, 0.71 H), the same remesh and bake, no Meshy call; and since the lead's ruling of 30 Nov 2026 at play zoom ("B, further forward") the Spike sits 0.15 m further forward, its rear housing on the shoulder, and both men kneel in `fire`; the `.blend` is the final file imported into Blender 5.2 (armature, role meshes, clips, the bake packed) | Meshy CLI; Blender, `import_meshy_kdf_team.py`; motion, gait, encode | Yes: Meshy bodies and parts (the carbine included); kit, binoculars, strap, CLU box, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-286 batch B0b; WP-A3.1 stage 2, the hand weapons; GH-1706; GH-1847 |
| `art/meshes/inf_medic_squad.glb`<br>`art/src/units/inf_medic_squad.blend` | Nemala Medic Team (KDF, GH-707 P2) | Ledger `inf-medic-squad` (text-to-3D a-pose, refine 2k, remesh 1,800): ONE figure cut into two bodies (a taller slim one, a shorter heavy one) and rigged by `rig.py`; the held weapon cut off its hand, kit carbines, the trauma pack, the folded-stretcher bundle, the white helmet band, the litter and the casualty on it (`kit.casualty`) are code, palette parts with no map | Meshy CLI; Blender, `import_meshy_medic_team.py`; motion pass (`rescue.ts`), gait pass | Yes: Meshy bodies (the figure only); parts, rig, clips and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The wounded-rescue art spec, section 2 |
| `art/meshes/inf_grenadier.glb`<br>`art/src/infantry/inf_grenadier.blend` | Chomet Grenadier Squad (KDF, GH-709 P3) | Ledger `inf_grenadier` (text-to-3D a-pose, refine 2k, remesh 1,500; 35 credits): one figure cut by the `inf_squad` importer; the two grenadiers' revolving 40 mm launcher is authored in Blender (`art/parts/grenade_launcher/`, not generated); the leader's carbine is the shipped `kdf_carbine` part; idle, move and the deaths are `inf_squad`'s captures | Meshy CLI; Blender, `import_meshy_crew_team.py`, then motion, gait and encode passes. Re-imported 30 Nov 2026 (GH-1905): the weapons' atlas tiles were flat black (both part exporters lost their image); the leader now holds the GH-826 reshaped carbine grip. No Meshy call | Yes: Meshy bodies and the carbine; launchers, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | The `inf_grenadier` row of the GH-698 section below (GH-709 Phase 3) |
| `art/meshes/wounded_{kdf,sarim}.glb`<br>`art/src/units/wounded_{kdf,sarim}.blend` | The wounded, one prone man in each side's kit (GH-707 P2) | `kit.casualty` in `tools/units/kit.py`; armature and the `down`, `idleWounded`, `crawl` and `wreck` clips authored as tables in `tools/units/wounded.py`; no model imported, no Meshy call (the art spec lists them at 0 credits) | Blender, code (`tools/units/wounded.py`) | No: built by code, no generative art tool | ARR, project original | The `wounded.py` docstring; the wounded-rescue art spec (`docs/superpowers/specs/2026-10-22-wounded-rescue-art.md`) |
| `art/meshes/demo_squad.glb`<br>`art/src/units/demo_squad.blend` | Combat Engineers (KDF); since GH-826 infantry upgrade unit 1 (13 Nov 2026) one skinned Meshy body in two scalings (`import_meshy_skinned_team.py`, its output scene the `.blend`), both men armed | Ledger `demo_squad_body` (text-to-3D posed at the low ready, refine 8k, remesh 10k: the section "GH-826 unit 1" below); Meshy's own carbine with a collapsed stock grafted on in the importer (code); kit charge; since GH-2694 (20 Dec 2026, 0 credits, no Meshy) a firing-cable reel on demo_a's back (the lead's ruling of 20 Dec), a real CTS 100/200 m reel built in code (`tools/units/demo_squad_reel.py`, role `webbing`, 284 triangles, pinned texels of the body's own atlas) in place of the 40-triangle spool, and the Yahalom capture's forward fall for `fall` and `wreck`, both on the saved `.blend`; motion from `art/mocap/meshy_soldier.json` (the forward fall from `yahalom_engineer.json`); the upgrade kit of `art/parts/inf_kit/demo_squad.glb`, grafted as the packed `kit_uniform` and `kit_weapon` nodes (live accessors byte-identical) | Meshy CLI; Blender, `import_meshy_skinned_team.py`; `pnpm motion:meshes`; `pnpm gait:meshes`; `pnpm kit:meshes -- --teams`; encode | Yes: the Meshy body and its bake; the stock, kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-286 batch B0b; GH-826 unit 1 |
| `art/meshes/militia_cell.glb`<br>`art/src/units/militia_cell.blend` | Militia Cell (enemy) | Ledger `militia_cell` (B3); Meshy part `sarim_rifle`; kit keffiyeh. GH-2799, 21 Dec 2026, Route B, 0 Meshy credits for the shipped file: base gear on today's body, in code: a `sling` mesh, and the body's own plate carrier RECOLOURED to a faded dust-brown (`ramps.dust[5]`) with four magazine pockets and two shoulder harness straps PAINTED onto its atlas (`tools/units/militia_cell_gear.py`, from the pre-motion file at `13f667ff`); the `.blend` is the finished file opened and saved by `tools/units/save_militia_cell_blend.py`. Route A (a new Meshy body) was tried and abandoned: 41 credits sunk, task ids `01a29759` (pose image), `01a29763` (image-to-3d), `01a297ad` (remesh), none of it ships | Meshy CLI; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes; the gear script and the `.blend` save, AI-assisted | Yes: Meshy bodies and parts; kit, rig, clips and gear are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B3; WP-A3.1 stage 2, the hand weapons; GH-2799 (21 Dec 2026) |
| `art/meshes/rpg_team.glb` | RPG Team (enemy) | Ledger `rpg_team` (B3); `art/parts/rpg7.glb` (supplied Meshy image-to-3D); part `sarim_rifle` | Meshy CLI + Meshy web export; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B3; WP-A3.1 stage 2, the hand weapons |
| `art/meshes/atgm_cell.glb` | ATGM Cell (enemy) | Ledger `atgm_cell` (B3); Meshy part `atgm_post` | Meshy CLI; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B3; WP-A3.1 stage 2, the hand weapons |
| `art/meshes/mortar_crew.glb` | Mortar Crew (enemy) | Ledger `mortar_crew` (B4); since unit polish (14 Oct) `art/parts/mortar_crew/mortar.glb`, from the B8 `mortar_team_mortar` remesh | Meshy CLI; Blender, `import_meshy_crew_team.py` (B4); then `mortar-graft.ts` (no re-export), motion, gait and encode passes | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B4; unit polish |
| `art/meshes/charge_squad.glb` | Charge Squad (enemy; "Suicide Squad" until the naming review, GH-1594) | Ledger `charge_squad` (B4) | Meshy CLI; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B4 |
| `art/meshes/digger_crew.glb` | Digger Crew (enemy) | Ledger `digger_crew` (B4) | Meshy CLI; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B4 |
| `art/meshes/breach_team.glb` | Tzinah Breach Team (KDF) | Ledger `breach_team` (B5); Meshy part `kdf_carbine` | Meshy CLI; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B5; WP-A3.1 stage 2, the hand weapons |
| `art/meshes/moto_rpg.glb` | Armed Motorcycle (enemy) | Bike: ledger `moto_rpg` (stage 2); riders: the B3 `rpg_team` figure; part `rpg7` | Meshy CLI; Blender, `import_meshy_moto_rpg.py` | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B6; stage 2, the drones and the bike |
| `art/meshes/manpad_team.glb` | MANPAD Team (enemy) | Figure: the B3 `militia_cell` remesh; Meshy part `manpad_tube`; the team's own B2/B7 generations are unused | Meshy CLI; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B7 (ruling of 2 Oct); WP-A3.1 stage 2, the hand weapons |
| `art/meshes/recoilless_team.glb` | Recoilless Team (enemy) | Ledger `recoilless_team` (B2 preview, B7 refine and remesh); Meshy part `recoilless_rifle` | Meshy CLI; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B2 and B7; WP-A3.1 stage 2, the hand weapons |
| `art/meshes/inf_squad.glb`<br>`art/src/units/inf_squad.blend` | Rifle Squad (KDF); since GH-746 the skinned Meshy figure (`import_meshy_skinned_team.py`, its output scene the `.blend`) | Ledger `inf_squad` (re-roll of 5 Oct, try 2); since GH-826 step 2 the Meshy claws are replaced by the procedural hands of `art/parts/hands/hands_lib.glb` and the Meshy rifles by the reshaped `kdf_carbine` part (pass: `pnpm hands:meshes`); motion from `art/mocap/meshy_soldier.json` (the living clips); since GH-2883 (21 Dec 2026, 0 credits, no Meshy) the men die forward only: `fall` and `wreck` are the Sarim capture's forward `fallAlt` from `art/mocap/sarim_rifles.json` (`mocap.py` `death_from`, `drop_alt`; `tools/units/inf_squad_forward_fall.py`, on the saved `.blend`), and the file carries no `fallAlt`/`wreckAlt`; since GH-826 the upgrade kit of `art/parts/inf_kit/inf_squad.glb`, grafted as the packed `kit_uniform` and `kit_weapon` nodes (live accessors byte-identical) | Meshy CLI; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes; `pnpm hands:meshes` (GH-826 step 2, before the motion pass); `pnpm motion:meshes`; `pnpm kit:meshes -- --teams`; GH-2883: `inf_squad_forward_fall.py`, then motion, gait, kit and encode | Yes: Meshy bodies and parts; hands, kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B7; The rifleman, re-rolled; GH-826 step 2; GH-2883 (21 Dec 2026) |
| `art/meshes/sarim_rifles.glb`<br>`art/src/units/sarim_rifles.blend` | Sarim Rifles (enemy) | Figure: the B3 `militia_cell` remesh (GH-2690, 20 Dec 2026: base gear on it, in code, no Meshy call: a `sling` mesh, and the body's own plate carrier RECOLOURED to olive with a chest rig and two harness straps PAINTED onto its atlas (`tools/units/sarim_rifles_gear.py`, from the pre-motion file at `13f667ff`); the `.blend` is the finished file opened and saved by `tools/units/save_sarim_rifles_blend.py`); Meshy part `sarim_rifle`; motion from `art/mocap/sarim_rifles.json` | Meshy CLI; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B7 (ruling of 2 Oct); WP-A3.1 stage 2, the hand weapons |
| `art/meshes/mortar_team.glb`<br>`art/src/units/mortar_team.blend` | 60mm Mortar Team (KDF); since the Mortar + Spike uplift (stage 0, the lead's approval of 20 Nov 2026) three measured scalings of the Rifle Squad's skinned Meshy body (`import_meshy_skinned_team.py`, its output scene the `.blend`): the gunner 1.75 m / +8 %, the assistant gunner 1.83 m / -2 %, the ammunition bearer 1.78 m with his shoulders and chest 7 % broader (4 % in the plan; 7 % on the lead's L1 ruling of 21 Nov 2026, so the crew meets `crew_builds`' 3 % bar); every man armed with that body's carbine; the B7 crew it replaces is frozen as `tools/src/fixtures/mortar_team_crew_7dae29e2f.glb` | Ledger `inf_squad_f1` (the GH-746 pilot body: preview `01a19787-765a-76f3-bdd4-0d668a3d1f23`, refine `01a1979f-ddee-74c0-bd28-518e149fff14`, remesh `01a197a3-c729-7075-a09d-0b4f0949c88b`, registered for `inf_squad`; 0 further credits); the raised 60 mm mortar of `art/parts/mortar_team/` (ledger `mortar_team_mortar`, remesh `01a0fae4`); the two 60 mm rounds and the round bag built in code (`tools/units/mortar_team_gear.py`, no Meshy call, painted with five texel blocks from `data/palette.json`); motion from `art/mocap/meshy_soldier.json` and `sarim_rifles.json`, the crew-served clips `tools/src/meshes/motion/mortar-crew.ts` | Meshy CLI (no call for this unit); Blender, `mortar_team_part.py` then `import_meshy_skinned_team.py -- mortar_team`; `pnpm motion:meshes`; `pnpm gait:meshes`; encode | Yes: the Meshy body, its bake, and the Meshy mortar and its bake; the rounds, the bag, the edits to the mortar, the rig and the clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B7 and B8; the Mortar + Spike uplift, stage 0 (20 Nov 2026) |
| `art/meshes/sniper_team.glb` | Sniper Team (KDF) | Ledger `sniper_team` (B7) and `sniper_team_rifle` (B8, rifle and scope) | Meshy CLI; Blender, `import_meshy_crew_team.py`, then gait, motion and encode passes | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B7 and B8 |
| `art/meshes/yahalom_squad.glb`<br>`art/src/units/yahalom_squad.blend` | Yahalom Engineers (KDF); since GH-826 infantry upgrade unit "Yahalom" (17 Nov 2026) the Combat Engineers' skinned Meshy body in two scalings of its own (`import_meshy_skinned_team.py`, its output scene the `.blend`), both men armed; the rigid B7 figure it replaces is frozen as `tools/src/fixtures/yahalom_squad_rigid_7dae29e2f.glb` | Ledger `demo_squad_body` (the remesh `01a1d151`, registered for `demo_squad`: the lead's ruling of 15 Nov 2026, the approved fallback, 0 further credits); Meshy's own carbine with the collapsed stock grafted on in the importer (code); the assault packs (0.40 x 0.30 x 0.20 m since round 2, 17 Nov 2026, seated over the bare back and the kit's back plate, whose rear face is read from `tools/units/yahalom_back_plate.json`), their conforming backs and straps, and the stowed mine detector built in code (`tools/units/yahalom_gear.py`, no Meshy call, painted with five pinned texels of the same atlas); the kit charge; since GH-2800 (21 Dec 2026, 0 credits, no Meshy) the men die forward only: `fall` and `wreck` are the engineer capture's forward fall (`mocap.py` `death_from`, `drop_alt`; `tools/units/yahalom_forward_fall.py`, on the saved `.blend`) and the `fallAlt`/`wreckAlt` pair is gone; motion from `art/mocap/yahalom_engineer.json` (the run from `meshy_soldier.json`); the upgrade kit of `art/parts/inf_kit/yahalom_squad.glb`, grafted as the packed `kit_uniform` and `kit_weapon` nodes (live accessors byte-identical). The unit's own two posed previews (ledger `yahalom_squad_body`, `01a1e05f` and `01a1e06b`, 40 credits) failed their pose gate and are NOT in the file: section "GH-826 unit Yahalom" below | Meshy CLI; Blender, `import_meshy_skinned_team.py`; `pnpm motion:meshes`; `pnpm gait:meshes`; `pnpm kit:meshes -- --teams`; encode | Yes: the Meshy body and its bake; the stock, the base gear, the kit's fit, the rig and the clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B7; GH-826 unit "Yahalom" |
| `art/meshes/recon_zikit.glb` | Shmamit Deep Recon Team (KDF, held) | Ledger `recon_zikit` (E5) | Meshy CLI; Blender, `import_meshy_zikit_team.py` | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | E5 part 2 |
| `art/meshes/at_nlos_team.glb` | Zaron Missile Team (KDF) | Figure: the B7 `mortar_team` remesh `01a0f89f` (its `model.glb` committed with this unit); Meshy part `at_nlos_team_launcher` (GH-709), re-posed into `art/parts/at_nlos_team/` | Meshy CLI; Blender, `nlos_launcher_part.py` then `import_meshy_crew_team.py`; motion, gait and encode passes | Yes: Meshy body and launcher; the fire-control case, cable and the leader's rifle are kit; rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-709 Phase 7 section below |
| `art/meshes/officer_infantry.glb` | Capt. Maya Pereg (held) | Ledger `officer_infantry`; the signaller is cut from the `at_team` remesh | Meshy CLI; Blender, `import_meshy_officers.py` | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-298, the officers |
| `art/meshes/officer_fires.glb` | Capt. Sagi Sharav (held) | Ledger `officer_fires`; the radio operator is the `at_team` remesh | Meshy CLI; Blender, `import_meshy_officers.py` | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-298, the officers |
| `art/meshes/officer_engineer.glb` | Capt. Dalia Charsit (held) | Ledger `officer_engineer`; the sapper is cut from the `demo_squad` remesh | Meshy CLI; Blender, `import_meshy_officers.py` | Yes: Meshy bodies and parts; kit, rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-298, the officers |
| `art/meshes/ugv_recon_dog.glb` | Chadaf Recon Robot (KDF) | Ledger `ugv_recon_dog` (GH-709: text-to-3D preview, refine 2k, remesh at 4,000), own bake | Meshy CLI; Blender, `import_meshy_dog.py` (rig.py's dog topology), then motion, gait and encode passes | Yes: Meshy body and legs; rig and clips are code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-709 Phase 8 section below |

#### Vehicles (`art/meshes/vehicles/*.glb`)

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `art/meshes/vehicles/apc_eitan.glb` | Eitan 8x8 APC | Ledger `apc_eitan` (text-to-3D, refine 2k, remesh), own bake re-toned to the fleet olive and given the metal texel (A3.2 phase 2, section below); kit RWS on the roof ring | Meshy CLI; Blender, `export_meshy_apc.py`; wreck pass; kit_* nodes grafted by `pnpm kit:meshes` (GH-238); **GH-943 L3 (3 Nov): `peel-host.ts` then `pnpm mark:meshes` (the team mark's boxes in the material extras, the flat metal-roughness map dropped and the normal map kept byte-identical; code only, 0 credits, no generative model), kit, wreck and damage re-run; source session `art/src/vehicles/apc_eitan_host.blend`, `save_carrier_blend.py`** | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | Batch B0a units (GH-286); kit_* nodes: GH-238 plan 3, section "Kitted vehicles"; unit polish (14 Oct): the Meshy RWS `art/parts/rws/` replaces the kit box on `turret_pivot` (`rws-swap.ts`, no hull re-export) |
| `art/meshes/vehicles/apc_kipod.glb` | Kipod 6x6 screen carrier | Ledger `apc_kipod` (text-to-3D, refine 2k, remesh), own bake, the fleet's reference tone, given the metal texel (A3.2 phase 2); kit RWS on the roof ring | Meshy CLI; Blender, `export_meshy_apc.py`; wreck pass; kit_* nodes grafted by `pnpm kit:meshes` (GH-238); **GH-943 L3 (3 Nov): `peel-host.ts` then `pnpm mark:meshes` (the team mark's boxes in the material extras, the flat metal-roughness map dropped and the normal map kept byte-identical; code only, 0 credits, no generative model), kit, wreck and damage re-run; source session `art/src/vehicles/apc_kipod_host.blend`, `save_carrier_blend.py`** | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | Batch B0a units (GH-286); kit_* nodes: GH-238 plan 3, section "Kitted vehicles"; unit polish (14 Oct): the Meshy RWS `art/parts/rws/` replaces the kit box on `turret_pivot` (`rws-swap.ts`, no hull re-export); 15 Oct: the station rescaled 0.76 -> 1.0, the Eitan's own size (`rws-swap.ts --rescale`), and the firepower kit re-fitted as the Eitan's |
| `art/meshes/vehicles/attack_drone.glb` | KDF loitering munition | Ledger `attack_drone` (stage 2: preview, refine 8k, remesh) | Meshy CLI; Blender, `export_meshy_drones.py`; wreck pass | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 stage 2, the drones and the bike |
| `art/meshes/vehicles/recon_drone.glb` | KDF recon drone | Ledger `recon_drone` (stage 2: preview, refine 8k, remesh); guard rings added in Blender | Meshy CLI; Blender, `export_meshy_drones.py`; wreck pass | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 stage 2, the drones and the bike |
| `art/meshes/vehicles/loiter_drone.glb` | Sarim loitering munition | Ledger `loiter_drone` (B2: preview, remesh 800) | Meshy CLI; Blender, `export_meshy_loiter_drone.py`; wreck pass | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B2 |
| `art/meshes/vehicles/drone_swarm.glb` | Sarim swarm drone (one member; E6, GH-274 chunk A1) | Ledger `drone_swarm` (preview `01a16f7d-6a46-7561-ba91-482ca61d1ac3`, 20 credits; remesh `01a16f80-7473-7028-ac14-f102d8baafb1`, 5 credits, NOT used) | Meshy CLI; Blender, `export_meshy_swarm_drone.py`; wreck and damage passes | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | E6 section below |
| `art/meshes/vehicles/aa_remetz.glb` | Remetz Laser Carrier (KDF beam carrier; E6, GH-274 chunk A2) | Ledger `aa_gachelet` (the CLI's record name; preview `01a16f82-1c48-7713-a22e-3654d3d95cb0` 20 credits, refine 8k `01a16f83-4a7f-75ed-be37-ee4bbbfc6553` 15, remesh at 8,000 `01a16f86-73a3-77a7-be4b-bdc749446789` 5), own bake; **the beam turret, its column and the exhaust stack are Blender parts**, not Meshy | Meshy CLI; Blender, `export_meshy_remetz.py`; running-gear, wreck and damage passes | Yes: Meshy hull and tyres; the turret, column and stack are code | ARR; Meshy output owned, paid plan (item 1 closed) | E6 chunk A2 section below |
| `art/meshes/vehicles/demo_tzav.glb` | Shiryonan Demolition Carrier (held) | Ledger `demo_tzav` (text-to-3D, refine 2k, remesh), own bake; kit RWS | Meshy CLI; Blender, `export_meshy_tzav.py`; wreck pass | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | E5 part 2 |
| `art/meshes/vehicles/heli_yanshuf.glb` | UH-60 Yanshuf transport (held) | Ledger `heli_yanshuf` (GH-698: text-to-3D, refine 2k, remesh at 40,000), own bake | Meshy CLI; Blender, `export_meshy_yanshuf.py`; wreck and damage passes | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | GH-698 section below |
| `art/meshes/vehicles/spg_long_range.glb` | Te'o Howitzer 155 mm SPG | Ledger `spg_long_range` (GH-709: text-to-3D, refine 2k, remesh at 40,000), own bake with three painted markings scrubbed | Meshy CLI; Blender, `export_meshy_spg_long_range.py`; running-gear, wreck and damage passes | Yes: Meshy hull, turret and gun; the spades and the trunnion boss are Blender geometry pinned to the same bake | ARR; Meshy output owned, paid plan (item 1 closed) | GH-709 section below |
| `art/meshes/vehicles/mbt_lavi_camo.glb` | Lavi Ambush Tank | The shipped `mbt_lavi.glb` re-exported with a camouflage net, scrim and foliage; 0 credits | Blender, `export_lavi_camo.py`; rescale, running-gear, **`pnpm mark:meshes` (GH-943 L3: the team mark's boxes in the material extras; code only, 0 credits, no generative model)**, wreck and damage passes | Yes: Meshy hull and bake; the net, scrim and tufts are Blender geometry UV-pinned to that bake | ARR; Meshy output owned, paid plan (item 1 closed) | GH-709 section below |
| `art/meshes/vehicles/spg_cluster.glb` | Te'o Cluster Howitzer | The shipped `spg_long_range.glb` re-exported with its gun re-laid to 50 degrees, a box muzzle brake and a rear-deck shell rack; 0 credits | Blender, `export_spg_cluster.py`; running-gear, wreck and damage passes | Yes: Meshy hull, turret, gun and bake (via `spg_long_range.glb`); the brake and the rack are Blender geometry UV-pinned to that bake | ARR; Meshy output owned, paid plan (item 1 closed) | GH-709 section below |
| `art/meshes/vehicles/dozer_d9.glb` | D9 dozer | Ledger `dozer_d9` (ramp set), own bake with the refine's white star painted out, saturation x0.85 and the metal texel (A3.2 phase 2) | Meshy CLI; Blender, `export_meshy_ramp.py`; wreck pass; kit_* nodes grafted by `pnpm kit:meshes` (GH-238) | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The A3.2 ramp set and the tunnel props; kit_* nodes: GH-238 plan 3, section "Kitted vehicles" |
| `art/meshes/vehicles/scout_shachaf.glb` | Shachaf scout car | Ledger `scout_shachaf` (ramp set), own bake, given the metal texel (A3.2 phase 2); kit RWS | Meshy CLI; Blender, `export_meshy_ramp.py`; wreck pass; kit_* nodes grafted by `pnpm kit:meshes` (GH-238) | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The A3.2 ramp set and the tunnel props; kit_* nodes: GH-238 plan 3, section "Kitted vehicles"; unit polish (14 Oct): the Meshy RWS `art/parts/rws/` replaces the kit box on `turret_pivot` (`rws-swap.ts`, no hull re-export) |
| `art/meshes/vehicles/gun_truck.glb` | AA gun truck (enemy) | Ledger `gun_truck` (B2: text-to-3D, refine 2k, remesh), own bake | Meshy CLI; Blender, `export_meshy_gun_truck.py`; wreck pass | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B2 |
| `art/meshes/vehicles/ifv_namer.glb` | Namer IFV (v2) | Ledger `ifv_namer` (B8 v2: `01a0fb1d` preview, 8k refine, remesh), given the metal texel in its shipped images (A3.2 phase 2, section below); kit RWS | Meshy CLI; Blender, `export_meshy_ramp.py`; wreck pass; kit_* nodes grafted by `pnpm kit:meshes` (GH-238); **GH-943 L3 (3 Nov): `peel-host.ts` then `pnpm mark:meshes` (the team mark's boxes in the material extras, the flat metal-roughness map dropped and the normal map kept byte-identical; code only, 0 credits, no generative model), kit, wreck and damage re-run; source session `art/src/vehicles/ifv_namer_host.blend`, `save_carrier_blend.py`** | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 batch B8 v2; kit_* nodes: GH-238 plan 3, section "Kitted vehicles"; unit polish (14 Oct): the Meshy RWS `art/parts/rws/` replaces the kit box on `turret_pivot` (`rws-swap.ts`, no hull re-export) |
| `art/meshes/vehicles/mbt_lavi.glb` | Lavi MBT | Supplied Meshy export `Meshy_AI_A_3D_low_poly_futuris_0829201559_texture.blend` (no task id kept) | Meshy web export; Blender, `export_meshy_tank.py` (now reading the tracked `art/src/vehicles/mbt_lavi.blend`); rescale; running gear; **`pnpm mark:meshes` (GH-943 L3): writes the team mark's boxes into the material extras and drops the export's flat Meshy maps; no texture added, code only, 0 Meshy credits, no generative model**; wreck pass; kit_* nodes grafted by `pnpm kit:meshes` (GH-238) | Yes: Meshy (the base colour) | ARR; Meshy output owned, paid plan (item 1 closed) | The supplied Meshy assets; kit_* nodes: GH-238 plan 3, section "Kitted vehicles"; the mark: GH-943 |
| `art/meshes/vehicles/technical.glb` | Armed technical (enemy) | Supplied Meshy exports `Technical_Truck_Body_0829203857` and `Pintle_Mount_Machine__0829203951` | Meshy web export; Blender, `export_meshy_truck.py`; wreck pass | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The supplied Meshy assets |
| `art/meshes/vehicles/jeep_shoded.glb` | Shoded jeep | Supplied Meshy exports `military_utility_vehi_0907064115` (image-to-3D) and `military_vehicle_spli_0830115629` (part-segmentation) | Meshy web export; Blender, `export_meshy_jeep.py`; wreck pass; kit_* nodes grafted by `pnpm kit:meshes` (GH-238) | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The supplied Meshy assets; kit_* nodes: GH-238 plan 3, section "Kitted vehicles" |
| `art/meshes/vehicles/heli_peten.glb` | Peten attack helicopter | Supplied Meshy export `attack_helicopter_spl_0830150207` (part-segmentation) | Meshy web export; Blender, `export_meshy_apache.py`; wreck pass; kit_* nodes grafted by `pnpm kit:meshes` (GH-238) | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The supplied Meshy assets; kit_* nodes: GH-238 plan 3, section "Kitted vehicles"; K5 read (15 Oct): a 32 px #C3C7C4 patch painted off every island (`patch_metal_glb.py --hex`, its three images re-encoded JPEG q85 once) that the kit's metal tone is pinned to (`TONE_DEVIATIONS`), and the camera-facing kit parts enlarged |
| `art/meshes/vehicles/heli_peten_gunship.glb` | Peten Gunship (held) | The shipped `heli_peten.glb` re-opened, plus kit stores, pods and sensor parts; 0 credits | Blender, `export_meshy_apache_gunship.py`; wreck pass | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | E5 part 2 |
| `art/meshes/vehicles/veh_ambulance.glb` | Pered Armoured Ambulance (GH-709 / GH-707 P2) | The shipped `ifv_namer.glb` re-opened (its Meshy text-to-3D remesh and own 2560 x 2048 bake, kept as shipped), RWS and `kit_*` nodes removed; a roof box (+0.9 m, 4.4 x 3.2 m), hatch, two folded-stretcher racks, two lamps and a `limestone.1` band built from primitives, palette parts with no material; 0 credits. 9,110 triangles. IoU 0.8033 vs `ifv_namer` at the 0.9 m rise | Blender, `export_veh_ambulance.py`; running-gear, wreck and damage passes | Yes: Meshy hull and bake; the box and its parts and the passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The wounded-rescue art spec, section 5 |
| `art/meshes/vehicles/air_medevac_heli.glb` | Nachlieli Medevac (GH-709 / GH-707 P2) | The shipped `heli_yanshuf.glb` re-opened (its Meshy text-to-3D remesh and bake), `kit_*` nodes removed; a rescue hoist over the right cabin door, stub wings with two external tanks, a litter pannier on each cabin side and a `limestone.1` tail-boom band built from primitives, palette parts with no material; 0 credits. 41,593 triangles. IoU vs `heli_yanshuf`: 0.9003 at scale 1.0 (over the 0.88 limit), 0.8429 at the 1.3 that ships | Blender, `export_air_medevac_heli.py`; wreck and damage passes | Yes: Meshy hull and bake; the added parts and the passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The wounded-rescue art spec, section 6 |
| `art/meshes/vehicles/officer_armour.glb` | Command Lavi (held) | The shipped `mbt_lavi.glb` re-exported with kit cupola and masts; 0 credits | Blender, `export_officer_armour.py` (now also saving the tracked `art/src/vehicles/officer_armour.blend`); rescale, running-gear, **`pnpm mark:meshes` (GH-943 L3: the team mark's boxes in the material extras; code only)**, wreck and damage passes | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-298, the officers |
| `art/meshes/vehicles/paramotor.glb` | Paramotor (enemy) | Supplied Meshy exports `paramotor_canopy_3d_0831095518` and `paramotor_trike_3d_0831095609` (image-to-3D) | Meshy web export; Blender, `export_meshy_paramotor.py`; wreck pass | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/vehicles/rocket_battery.glb` | Grad rocket truck (enemy) | Supplied Meshy exports `grad_rocket_truck_3d_0831111455` (image-to-3D) and `grad_rocket_truck_par_0831111722` (part-segmentation) | Meshy web export; Blender, `export_meshy_rocket_battery.py`; wreck pass | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |

#### Buildings (`art/meshes/buildings/*.glb`)

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `art/meshes/buildings/apartment.glb`<br>`art/meshes/buildings/apartment_wreck.glb` | Apartment block, standing and wreck | Supplied Meshy exports `levantine_house_4stor_0830170357` and `_0830172141` (image-to-3D), own bake | Meshy web export; Blender, `export_meshy_apartment.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/buildings/house.glb`<br>`art/meshes/buildings/house_wreck.glb` | House, standing and wreck | Supplied Meshy exports `levantine_house_intac_0830152052` and `_destr_0830152122` (image-to-3D), own bake | Meshy web export; Blender, `export_meshy_house.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The supplied Meshy assets |
| `art/meshes/buildings/warehouse.glb`<br>`art/meshes/buildings/warehouse_wreck.glb` | Warehouse, standing and wreck | Supplied Meshy exports `warehouse_intact_0901053151` and `_destroyed_0901053104` (image-to-3D), own bake | Meshy web export; Blender, `export_meshy_warehouse.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/buildings/clinic.glb`<br>`art/meshes/buildings/clinic_wreck.glb` | Clinic, standing and wreck | Supplied Meshy exports `clinic_intact_3d_0906092201` and `clinic_destroyed_3d_0906100207` (image-to-3D), own bake | Meshy web export; Blender, `export_meshy_clinic.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/buildings/hall.glb`<br>`art/meshes/buildings/hall_wreck.glb` | Civic hall (replaced the mosque), standing and wreck | Supplied Meshy exports `civic_hall_intact_3d_0906112753` and `civic_hall_destroyed__0906113210` (image-to-3D), own bake | Meshy web export; Blender, `export_meshy_hall.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool); The A3.2 remainder (the hall wreck) |
| `art/meshes/buildings/fence.glb`<br>`art/meshes/buildings/fence_wreck.glb` | Security fence, standing and wreck | Supplied Meshy export `fence_segment_v1_3d_0901144739` (image-to-3D, one of three candidates); the wreck is derived in Blender | Meshy web export; Blender, `export_meshy_fence.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/buildings/concrete.glb`<br>`art/meshes/buildings/concrete_wreck.glb` | Concrete strongpoint, standing and wreck | Ledger `concrete_strongpoint` (15 Oct, D2 seam audit finding 5): Meshy text-to-3D preview `01a14049` (the lead's pick of two; re-roll `01a1404e` not used), refine `01a14051` at 8k, remesh `01a14054` at 8,000 -- 60 credits; a one-storey block filling its plot with a slim roof tower, replacing the 30 Sep tower (`01a0f2ec`/`01a0f2f0`, which drew 24% of a 3x3 plot). Own bake, desaturated toward the house set (`image_shift` sat x0.42, val x0.95); wreck is the kit's collapse on the textured mesh | Meshy CLI; Blender, `export_meshy_ramp.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The A3.2 ramp set; the concrete strongpoint (15 Oct) |
| `art/meshes/buildings/shanty.glb`<br>`art/meshes/buildings/shanty_wreck.glb` | Shanty, standing and wreck | Ledger `shanty` v2 (A3.2 phase 2: text-to-3D, refine 8k, remesh -- the corrugated lean-to), own bake with the roof band shifted in Blender | Meshy CLI; Blender, `export_meshy_ramp.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The A3.2 ramp set and the tunnel props |
| `art/meshes/buildings/wall.glb`<br>`art/meshes/buildings/wall_wreck.glb` | Compound wall, standing and wreck | Ledger `wall` (ramp set), own bake with the A3.2 phase 2 warm pass | Meshy CLI; Blender, `export_meshy_ramp.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The A3.2 ramp set and the tunnel props |
| `art/meshes/buildings/wall_lod1.glb`<br>`art/src/buildings/wall_lod1.blend` | Compound wall LOD1 twin (310 triangles, drawn below zoom 2.0), zero materials, UV0 projected onto the full wall's own bake | Code: `tools/buildings/author_wall_lod1.py`, measured off `wall.glb`, one projected texel per face; 0 credits, no Meshy call | Blender, code | No (the colour it samples is the existing Meshy bake of `wall.glb`, reused, not regenerated) | ARR, project original | GH-974 |
| `art/meshes/buildings/house_lod1.glb`<br>`art/src/buildings/house_lod1.blend`<br>`art/src/buildings/house_lod1_base_color.jpg` | House LOD1 twin (516 triangles against 39,016, drawn below zoom 2.0), one 512 px base-colour bake of the full house | Code: `tools/buildings/author_house_lod1.py`, geometry measured off `house.glb`, texture baked by Cycles selected-to-active (diffuse colour only) from `house.glb`; 0 credits, no Meshy call | Blender, code | No (the colour is the existing Meshy bake of `house.glb`, re-projected onto the twin's own UVs, not regenerated) | ARR, project original | GH-974 |
| `art/meshes/buildings/shanty_lod1.glb`<br>`art/src/buildings/shanty_lod1.blend`<br>`art/src/buildings/shanty_lod1_base_color.jpg` | Shanty LOD1 twin (2,878 triangles against 7,157, one node, drawn below zoom 2.0), one 512 px base-colour copy of the full shed's bake on the same UVs | Code: `tools/buildings/author_shanty_lod1.py`, a collapse decimate of `shanty.glb` (unwelded, 40% per role, glass kept, clamped to the full bounds), roles joined; the shed's 2048 base colour box-filtered 4:1 in linear light (normal and metallic-roughness maps dropped); 0 credits, no Meshy call, no re-bake | Blender, code | Yes: derived from Meshy output (`shanty.glb`'s geometry and bake, decimated and downsampled, not regenerated) | ARR; Meshy output owned, paid plan (item 1 closed) | GH-2017 |
| `art/meshes/decor/ditch_lod1.glb`<br>`art/src/decor/ditch_lod1.blend` | Ditch LOD1 twin (1,770 triangles against 38,240, drawn below zoom 2.0), zero materials, UV0 projected onto the full ditch's own bake | Code: `tools/buildings/author_ditch_lod1.py`, a heightfield re-sampled off `ditch_0.glb`; 0 credits, no Meshy call | Blender, code | No (the colour it samples is the existing Meshy bake of `ditch_0.glb`, reused, not regenerated) | ARR, project original | GH-974 |
| `art/meshes/buildings/hesco.glb`<br>`art/meshes/buildings/hesco_wreck.glb` | HESCO bastion run (per tile), standing and wreck | Ledger `hesco` (GH-66 field works, the re-rolled preview), own bake desaturated in Blender, plus a synthesised palette wire cage (code) | Meshy CLI; Blender, `export_meshy_ramp.py` | Yes: Meshy; the cage is code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-66 field works |
| `art/meshes/buildings/{t_wall,t_wall_wreck}.glb`<br>`art/src/buildings/t_wall.blend` | Precast T-wall run (per tile), standing and wreck | Code: `tools/buildings/export_barriers.py` over `kit.py`; 0 credits | Blender, code | No | ARR, project original | GH-66 field works |
| `art/meshes/buildings/{sandbag_wall,sandbag_wall_wreck,sandbag_post,sandbag_post_wreck}.glb`<br>`art/src/buildings/{sandbag_wall,sandbag_post}.blend` | Sandbag wall run (per tile) and one-man sandbag post, standing and wreck | Code: `kit.sandbag` pillow bags laid by `tools/buildings/export_barriers.py`; 0 credits | Blender, code | No | ARR, project original | GH-66 field works; 15 Oct: the bags take role `wall` and the type's own `color` (`limestone.2`, drawing #C8B494) in place of the shared `wood` role (D2 seam audit, finding 3) |
| `art/meshes/buildings/{concertina_wire,earth_berm,rubble_barricade,jersey_barrier}{,_wreck}.glb`<br>`art/src/buildings/{concertina_wire,earth_berm,rubble_barricade,jersey_barrier}.blend` | Concertina wire (triple coil; reworked for GH-2854, its ribbon strand about 3.7 times real tape), earth berm, rubble barricade and Jersey barrier runs (per tile), standing and wreck | Code: `tools/buildings/export_barriers.py` over `kit.py`, to the triangle and size numbers the lead approved on GH-66 (28 Nov, barriers.md section 5; the concertina wire to the GH-2854 ruling of 22 Dec); 0 credits | Blender, code | No | ARR, project original | GH-66 S2, GH-73 B0. The Jersey barrier is built to the New Jersey profile, not from the 1.8 m Meshy prop: a structure needs two 1.47 m sections a 3 m tile |
| `art/meshes/buildings/{compound_gate,compound_gate_wreck,compound_gate_ns,compound_gate_ns_wreck}.glb`<br>`art/src/buildings/{compound_gate,compound_gate_ns}.blend` | Compound gate, two orientations (across x, across z), standing (shut) and wreck (leaves twisted, one down, open) | Code: `tools/buildings/export_gate.py` over `kit.py`; 0 credits | Blender, code | No | ARR, project original | GH-1438 E2; lead-approved numbers (22 Nov): 2,872 live / 2,388 wreck triangles, zero materials, roles `wall` (signal paint, `wall_tone` signal.1), `metal`, `rust`, `dome` (posts); the live GLBs carry the `leaf_l`/`leaf_r` swing nodes (PR 1722 contract) |
| `art/meshes/buildings/camp.glb`<br>`art/meshes/buildings/camp_wreck.glb` | KDF field camp, standing and wreck | Ledger `camp` (ramp set), own bake | Meshy CLI; Blender, `export_meshy_ramp.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The A3.2 ramp set and the tunnel props |
| `art/meshes/buildings/relay.glb`<br>`art/meshes/buildings/relay_wreck.glb` | Relay hut, standing and wreck | Ledger `relay` (text-to-3D, refine 8k, remesh), own bake | Meshy CLI; Blender, `export_meshy_ramp.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The A3.2 remainder |
| `art/meshes/buildings/pump_house.glb`<br>`art/meshes/buildings/pump_house_wreck.glb` | Pump house, standing and wreck | Ledger `pump_house` (text-to-3D, refine 8k, remesh), own bake | Meshy CLI; Blender, `export_meshy_ramp.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The A3.2 remainder |
| `art/meshes/buildings/kdf_medic_station{,_construction,_wreck}.glb` | KDF medic station (held): standing, construction, wreck | Ledger `kdf_medic_station` and `_remesh` (preview, remesh; palette-painted); construction and wreck states and kit pieces made in Blender | Meshy CLI; Blender, `export_fw_works.py` | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The GH-277 field works |
| `art/meshes/buildings/kdf_outpost{,_construction,_wreck}.glb` | KDF outpost (held): standing, construction, wreck | Ledger `kdf_outpost` and `_remesh` (preview, remesh; palette-painted); construction and wreck states and kit pieces made in Blender | Meshy CLI; Blender, `export_fw_works.py` | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The GH-277 field works |
| `art/meshes/buildings/kdf_intel_centre{,_construction,_wreck}.glb` | KDF intel centre (held): standing, construction, wreck | Ledger `kdf_intel_centre` and `_remesh` (preview, remesh; palette-painted); construction and wreck states and kit pieces made in Blender | Meshy CLI; Blender, `export_fw_works.py` | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The GH-277 field works |
| `art/meshes/buildings/kdf_aid_post{,_construction,_wreck}.glb` | KDF aid post (GH-707 P2): standing, construction, wreck | Ledger `kdf_aid_post` (two previews; `01a16328` chosen) and `kdf_aid_post_remesh` (6,000; palette-painted); plan stretched to 2x3, door posts, glass pane, `dome` gable band, crates, stretcher, stakes and ropes, wreck hoop bay and construction state made in Blender (a tent that draws as a long olive ridge tent with a pale band over its door) | Meshy CLI; Blender, `export_fw_works.py` | Yes: Meshy tent shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-707 P2 wounded rescue (22 Oct 2026) |
| `art/meshes/buildings/kdf_forward_camp{,_construction,_wreck}.glb`<br>`art/src/buildings/kdf_forward_camp.blend` | KDF forward camp (GH-277 follow-on, held until the structure type lands): standing, construction, wreck | Ledger `kdf_forward_camp` (three previews, two Meshy-6 and one Meshy-7; `01a1a640` chosen) and `kdf_forward_camp_remesh` (6,000; palette-painted, 65 credits in all); the Meshy tent shell and net lid are carved apart, re-fitted to the 6 x 6 m plot and re-roled; the four steel poles, the door pane and pale `dome` band, the low steel ramp, the sandbag L, the mast, crates, tool chest and wheels, the construction state, the wreck and the `.blend` source are authored in Blender, 0 credits (a tent and a net-roofed open bay with a leaning pole surviving the wreck) | Meshy CLI; Blender, `export_fw_works.py` (`kdf_forward_camp`) | Yes: Meshy tent shell and net lid; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | GH-277 forward camp art (4 Nov 2026) |
| `art/meshes/buildings/kdf_workshop{,_construction,_wreck}.glb` | KDF workshop (held): standing, construction, wreck | Ledger `kdf_workshop` and `_remesh` (preview, remesh; palette-painted); construction and wreck states and kit pieces made in Blender | Meshy CLI; Blender, `export_fw_works.py` | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The GH-277 field works |
| `art/meshes/buildings/militia_observation_post{,_wreck}.glb` | Militia observation post (held), standing and wreck | Ledger `militia_observation_post` and `_remesh` (preview, refine, remesh), own bake | Meshy CLI; Blender, `export_fw_works.py` | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The GH-277 field works |
| `art/meshes/buildings/militia_weapons_workshop{,_wreck}.glb` | Militia weapons workshop (held), standing and wreck | Ledger `militia_weapons_workshop` and `_remesh` (preview, refine, remesh), own bake | Meshy CLI; Blender, `export_fw_works.py` | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The GH-277 field works |
| `art/meshes/buildings/militia_field_clinic{,_wreck}.glb` | Militia field clinic (held), standing and wreck | A crop of the shipped `clinic.glb` (Meshy) plus `kit.py` sandbags, annex and tank (code); 0 credits | Blender, `export_fw_works.py` | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The GH-277 field works |
| `art/meshes/buildings/militia_firing_position{,_wreck}.glb` | Militia firing position (held), standing and wreck | The shipped palette `shanty.glb` (Meshy) shed to 0.62 plus `kit.py` sandbag parapets (code); 0 credits | Blender, `export_fw_works.py` | Yes: Meshy hull or shell; kit parts and passes are code | ARR; Meshy output owned, paid plan (item 1 closed) | The GH-277 field works |

#### Props and terrain decor (`art/meshes/props`, `art/meshes/decor`)

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `art/meshes/props/{jersey_barrier,water_tank,satellite_dish,laundry_line,tyre_pile,rebar,wrecked_car}.glb` | The seven ground props | Meshy text-to-3D preview and remesh of 2026-09-27 (task ids in the doc; the ledger does not hold them, see item 9); palette roles | Meshy CLI; Blender, `export_meshy_props.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The seven ground props |
| `art/meshes/props/tunnel_mouth.glb`<br>`art/meshes/props/tunnel_mouth_collapsed.glb` | Tunnel mouth, standing and collapsed twin | Ledger `tunnel_mouth` (preview, remesh 400); the collapsed twin is the same mesh slumped in Blender | Meshy CLI; Blender, `export_meshy_tunnel.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The A3.2 ramp set and the tunnel props |
| `art/meshes/props/tunnel_vent.glb`<br>`art/meshes/props/tunnel_vent_collapsed.glb` | Tunnel vent, standing and collapsed twin | Ledger `tunnel_vent` (preview, remesh 200); the collapsed twin is slumped in Blender | Meshy CLI; Blender, `export_meshy_tunnel.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The A3.2 ramp set and the tunnel props |
| `art/meshes/props/spoil_heap.glb` | Spoil heap | A hash-jittered hemisphere built from primitives; no Meshy call | Blender, `export_meshy_tunnel.py` | No | ARR, project original | The A3.2 ramp set and the tunnel props |
| `art/meshes/decor/{reed,wet_grass}_{0,1,2}.glb`<br>`art/src/terrain/wetland/{reed,wet_grass}_{0,1,2}.blend` | Wetland reeds (two common reed, one bulrush) and winter-sward tufts (GH-871 P3) | Code: `tools/terrain/build_reeds.py` and `build_wet_grass.py` over `wetland_kit.py` (cones and double-sided ribbons from a hand-rolled integer hash; no `mathutils.noise`); 0 credits; no downloaded or paid-pack source; no generative tool | Blender, code (`export_wetland_p3.py`) | No | ARR, project original | The wetland P3 art (GH-871) |
| `art/meshes/props/{round_bale,culvert_pipe}.glb`<br>`art/src/terrain/wetland/{round_bale,culvert_pipe}.blend` | Wrapped silage bale and culvert mouth (GH-871 P3) | Code: `tools/terrain/build_wetland_props.py` (a lathe and boxes); 0 credits; no downloaded or paid-pack source; no generative tool | Blender, code (`export_wetland_p3.py`) | No | ARR, project original | The wetland P3 art (GH-871) |
| `art/meshes/decor/boulder_{0,1,2}.glb` | Boulder field (`b` tiles) | Supplied Meshy exports `rock_boulder_var1..3` | Meshy web export; Blender, `export_meshy_decor.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/decor/bush_{0,1,2}.glb` | Desert shrub | Supplied Meshy exports `shrub_desert_var1..3` and their part-segmentation companions | Meshy web export; Blender, `export_meshy_decor.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/decor/grass_{0,1,2}.glb` | Grass tuft | Supplied Meshy exports `foliage_grass_tuft_va..` (three of four) | Meshy web export; Blender, `export_meshy_decor.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/decor/rock_{0,1,2}.glb` | Rock cluster | Supplied Meshy exports `rock_cluster_var1..3` | Meshy web export; Blender, `export_meshy_decor.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/decor/slab_{0,1,2}.glb` | Rock outcrop | Supplied Meshy exports `rock_outcrop_var1..3` | Meshy web export; Blender, `export_meshy_decor.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/decor/sand_{0,1,2}.glb` | Sand and gravel patch | Supplied Meshy exports `sand_gravel_patch_var..` | Meshy web export; Blender, `export_meshy_decor.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/src/terrain/real/{boulder_basalt,jersey_barrier,olive_r3b,rock_basalt,rock_limestone,satellite_dish,slab,terebinth_r3,tyre_pile,water_tank,wrecked_car}.blend` | GH-2049 real-asset finishes, NOT shipped: the eleven assets the lead picked for the A2a look (basalt boulder and rocks, limestone rock and slab, olive, terebinth, jersey barrier, satellite dish, tyre pile, water tank, wrecked car), kept as `.blend` sources only (each packs its 2048 base colour); the build slice re-exports the GLBs from them and packs them into atlases; nothing loads them at runtime | Meshy image-to-image, image-to-3D and remesh tasks under the ledger budgets `gh2049`, `gh2049-r1`, `gh2049-r2` and `gh2049-r3` (`art/meshy/ledger.jsonl`, `budget` field; one `art/meshy/<slug>-<date>-<id>/task.json` per task); rounds 1 to 3 spent 550 credits of the 560 the lead approved (PR 2095); the pilot (`gh2049`, 62 credits) is counted separately | Global meshy-cli 0.8.9; Blender, `tools/terrain/finish_meshy_real.py` (fit, role split, de-light, retint, dust, pad) | Yes: Meshy | ARR; Meshy output; plan tier not recorded in the CLI (`plan: "unknown"`), see the PR | `tools/terrain/finish_meshy_real.py`'s docstring; the round sheets in GH-2049 |
| `art/meshes/decor/tree_{0,1,2}.glb` | Olive tree (`tree_1` and `tree_2` are byte-identical) | Supplied Meshy image-to-3D exports in `terrain object/olive tree/` (task ids not recorded) | Meshy web export; Blender, `export_meshy_decor.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The decor trees |
| `art/meshes/decor/desert_tree_{0,1,2}.glb` | Desert tree | Trunks from the desert-shrub `var1` and `var3` part-segmentation sources (Meshy); the crown is generated in Blender code | Meshy web export; Blender, `export_meshy_decor.py` | Yes: Meshy trunks; the crown is code | ARR; Meshy output owned, paid plan (item 1 closed) | The decor trees |
| `art/meshes/decor/cedar_{0,1,2}.glb` | Lebanon cedar (Sur highland) | Ledger `cedar-libani` (`01a0f636` preview, `01a0f63b` remesh at 1,500), three scales of one base | Meshy CLI; Blender, `fit_meshy_cedar.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The Sur highland biome |
| `art/meshes/decor/oak_{0,2}.glb`<br>`art/src/terrain/wetland/oak_{0,2}.blend` | Tabor oak, the lone tree and its small variant (rain maps, GH-3059) | Ledger `wet-oak-a` (`01a183b9-28d1-76be-849f-fd923668f816` preview) | Meshy CLI; Blender, `fit_meshy_wet_trees.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The rain maps' trees |
| `art/meshes/decor/oak_1.glb`<br>`art/src/terrain/wetland/oak_1.blend` | Tabor oak, the grove tree (rain maps, GH-3059) | Ledger `wet-oak-b` (`01a183bb-dcd2-729f-a13a-4624af6b2281` preview) | Meshy CLI; Blender, `fit_meshy_wet_trees.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The rain maps' trees |
| `art/meshes/decor/shrub_{0,1,2}.glb`<br>`art/src/terrain/wetland/shrub_{0,1,2}.blend` | Lentisk shrub (rain maps, GH-3059) | Ledger `wet-lentisk` (`01a183c0-404a-7532-9301-e23b3f740993` preview) | Meshy CLI; Blender, `fit_meshy_wet_trees.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The rain maps' trees |
| `art/meshes/decor/willow_{0,1,2}.glb`<br>`art/src/terrain/wetland/willow_{0,1,2}.blend` | White willow (rain maps, GH-3059): built by our script, only the rough outline of its leaf lobes from Meshy | Ledger `wet-lentisk` (`01a183c0-404a-7532-9301-e23b3f740993` preview) | Meshy CLI; Blender, `fit_meshy_wet_trees.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The rain maps' trees |
| `art/meshes/decor/ditch_0.glb` | Anti-tank ditch segment | Supplied Meshy export `antitank_ditch_segmen_0902112836` (image-to-3D), own bake | Meshy web export; Blender, `export_meshy_ditch.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/decor/olive_0.glb`<br>`art/src/terrain/highland/olive_0.blend` | Olive, the old one for Tel Marum (GH-3187): 5.0 m tall, a wide low crown 5.0 m across in four leaf masses with gaps between them, on a short, massive, twisted trunk; drawn by no map yet. Not today's olive (`tree_*.glb`), which is untouched | None: no model imported, no Meshy call, 0 credits | Blender, code (`tools/terrain/build_olive.py`) | No: built by code, no generative art tool | ARR, project original | The Tel Marum olive |

#### Civilians, campaign board and effects

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `art/meshes/civilians/{civilian_child,civilian_woman,farm_worker,office_worker}.glb` | The four civilian figures | Four supplied Meshy `rig_biped` exports (`art/blend/civilian/`, image-to-3D) with Meshy's own animation clips, bake kept | Meshy web export; Blender, `import_meshy_civilians.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool); WP-A3.1 batch B7 |
| `art/meshes/campaign/sahar_basin.glb` | Campaign board diorama | Supplied Meshy exports `multi_biome_hex_diora_0902115508` (image-to-3D) and `_0902123927` (part-segmentation) | Meshy web export; Blender, `export_meshy_world.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | the exporter's docstring (the script under Tool) |
| `art/meshes/backdrop/wadi_halam_kit.glb`<br>`art/src/backdrop/wadi_halam_kit.blend` | The Wadi Halam valley backdrop kit (GH-161): 18 landform pieces (walls, corner, head wall, taper, outer corner, crests, near slopes, terraces, scree), a 62-triangle olive, a 14-triangle placeholder house (flat swatches in the atlas) and ONE 2048 baked atlas (base colour and ambient occlusion, no directional light), under the named exemption `TEXTURED_BACKDROP_EXEMPT`. The `.blend` is the game-res kit (LOD0 and LOD1, the atlas packed); the 1-4 M triangle masters are regenerated, not committed | Code: heightfield masters in numpy (a port of the renderer's own value noise; no `mathutils.noise`), game meshes cut from them, the atlas baked from `data/palette.json` keys only (a test greps `tools/backdrop/` for a hex literal). No reference photo is an input: the study photos kept outside the repository were looked at, never baked or fed to any tool. 0 Meshy credits | Blender 5.2 (headless), `tools/backdrop/build_kit.py` and `export_kit.py` | No: procedural code, no generative tool | ARR, project original | The `tools/backdrop/` docstrings; GH-161 |
| `art/meshes/backdrop/limestone_hills_kit.glb`<br>`art/src/backdrop/limestone_hills_kit.blend`<br>`tools/backdrop/olive_tree.json` | The limestone hills backdrop kit (GH-3308), for the hill maps: five of the Wadi Halam kit's own landform pieces (two near slopes, their corner, two terraces) in other colours, a 300-triangle olive, a hip-roofed and a flat-roofed house of 14 triangles each, and ONE 1024 baked atlas (base colour and ambient occlusion, no directional light), under the same named exemption. The `.blend` is the game-res kit (LOD0 and LOD1, the atlas packed) | Code: the same masters and bake as the row above, then `tools/backdrop/hills.py` turns the painting's greens into limestone, terra rossa and dry scrub from `data/palette.json` keys only. The olive is the project's own code-built `art/meshes/decor/olive_0.glb`, decimated once by `tools/backdrop/make_olive_tree.py` into the committed vertex table. No photo is an input. 0 Meshy credits | Blender 5.2 (headless), `tools/backdrop/build_kit.py` and `export_kit.py` with `--kit limestone_hills_kit` | No: procedural code, no generative tool | ARR, project original | The `tools/backdrop/` docstrings; GH-3308 |
| `art/meshes/vfx/strike_jet.glb`<br>`art/src/aircraft/strike_jet.blend` | The air strike's fly-over jet (presentation only, no unit; GH-748) | Ledger `strike_jet` (text-to-3D preview, refine 2k, remesh 15,000; 35 credits); painted markings scrubbed, landing gear and outboard stores cut in Blender | Meshy CLI; Blender, `export_meshy_strike_jet.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The GH-748 section below |
| `art/meshes/vfx/muzzle_flash.glb` | Tank muzzle flash | Supplied Meshy export `tank_muzzle_flash_low_0830151349` (texture) | Meshy web export; Blender, `export_mesh_vfx.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed); CC BY-SA 4.0 window (1 of 1) | The supplied Meshy assets |
| `art/meshes/vfx/explosion_burst.glb` | Explosion fireball | Supplied Meshy export `explosion_fireball_lo_0830152530` (texture) | Meshy web export; Blender, `export_mesh_vfx.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed); CC BY-SA 4.0 window (1 of 1) | The supplied Meshy assets |
| `art/meshes/vfx/smoke_plume.glb` | Smoke plume | Supplied Meshy export `smoke_plume_0830172426` (image-to-3D) | Meshy web export; Blender, `export_mesh_vfx.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed); CC BY-SA 4.0 window (1 of 1) | the exporter's docstring (the script under Tool) |

#### The Draco twin (`assets/meshes`)

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `assets/meshes/**/*.glb` | What ships: a Draco-compressed twin of each `art/meshes/**/*.glb` (157 files at 26 Oct 2026, one to one) | `pnpm encode:meshes` over the matching `art/meshes` file | `tools/src/meshes/encode-meshes.ts` (glTF-Transform, Draco) | Same as its source row | Same as its source row | the `art/meshes` rows above, one to one |
| `assets/meshes/manifest.json` | Encoder manifest | Written by `pnpm encode:meshes` | `tools/src/meshes/encode-meshes.ts` | No | ARR, project original | `tools/src/meshes/encode-meshes.ts` docstring |
| `assets/meshes-half/**/*.glb` | What a mission loads for a unit (GH-3179): the Draco twin with every picture but the metal-roughness one halved each way, everything else byte for byte (57 files at 26 Dec 2026, one for each foot team, civilian, wounded figure and vehicle in `art/meshes`) | `pnpm encode:meshes` over the matching `assets/meshes` file | `tools/vehicles/half_set.py` (Pillow, numpy), run by `tools/src/meshes/half-set.ts` | Same as its source row | Same as its source row | the `art/meshes` rows above, one to one |

#### Meshy working record (`art/meshy`) and other sources under `art/`

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `art/ATTRIBUTION.md` | The credit to Meshy (CC BY 4.0) and the list of Meshy-origin asset groups (GH-933, 5 Nov 2026) | Written by hand | None | No (a credit, not an asset) | ARR, project original | GH-933, the lead's ruling of 5 Nov 2026 |
| `art/meshy/ledger.jsonl` | Spend ledger: one line per submitted task (176 lines, 2026-09-30 to 2026-10-05) | Written by the CLI; holds the prompt of every text task | `pnpm meshy` (`tools/src/meshy/ledger.ts`) | Record of AI generation | ARR, project original | this is the prompt record; it starts on 2026-09-30 (item 9) |
| `art/meshy/source-generators.json` | GH-1422 manifest: per Meshy-origin `art/meshes` GLB, its Meshy source tasks and each one's raw glTF `asset.generator` (151 entries, all pending on 30 Nov 2026) | The register rows below and the raw downloads | `tools/meshy_identifier.py` (proposes), a person (sets `verified`) | No (a record about AI output) | ARR, project original | `tools/src/meshy_identifier.test.ts` |
| `art/meshy/**/task.json` | Meshy API task record: request, response, credits (176, one per ledger line) | Meshy's API response | Meshy CLI | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | `art/meshy/ledger.jsonl` |
| `art/meshy/**/thumbnail.png` | Meshy preview thumbnail (176) | Downloaded with each task | Meshy CLI | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | `art/meshy/ledger.jsonl` |
| `art/meshy/**/model.glb` | Meshy remesh sources the importers read (27) and the coin relief preview (1) | Downloaded remesh or preview output | Meshy CLI | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | each batch's section; the preview and refine downloads are not committed |
| `art/mocap/{meshy_soldier,sarim_rifles,yahalom_engineer}.json` | Bone rotations of the supplied Meshy bipeds' own clips | `git show e31ebdf3:art/meshes/<name>.glb`, rotations only, by `tools/units/extract_mocap.py`; no geometry | Python (`extract_mocap.py`) | Yes: Meshy animation library | ARR; Meshy output owned, paid plan (item 1 closed) | The captured clips, restored |
| `art/parts/mortar_crew/{mortar.glb,mortar.blend,atlas.jpg,points.json}` | mortar_crew's 82 mm mortar | Ledger `mortar_team_mortar` remesh `01a0fae4` (B8, text-to-3D, 8k refine), source of record `~/dev/roaring-lions-art-backup/` (gitignored here) | Blender, `tools/units/mortar_crew_part.py`: tube raised 13 -> 60 deg about its breech, seated in the baseplate socket, struts deleted, bipod legs re-reached; bake faded (saturation x0.55) and dusted with `dust.3` by a hand-rolled fbm mask; 0 credits | Yes: Meshy part, edited in Blender | ARR; Meshy output owned, paid plan (item 1 closed) | Unit polish (14 Oct), the lead's ruling 2 |
| `art/parts/mortar_team/mortar.glb`<br>`art/parts/mortar_team/mortar.blend`<br>`art/parts/mortar_team/mortar.jpg`<br>`art/parts/mortar_team/points.json` | mortar_team's 60 mm mortar: the deployed set, the carried tube with its bipod folded, the carried baseplate | Ledger `mortar_team_mortar` remesh `01a0fae4` (B8, text-to-3D, 8k refine), source of record `~/dev/roaring-lions-art-backup/` (gitignored here) | Blender, `tools/units/mortar_team_part.py` (imports `mortar_crew_part.py`, which it does not edit): the tube raised 13 -> 70 deg about its breech and seated in the socket, the struts deleted (`raise_tube`'s raise), the bipod's feet re-planted under the raised collar, the baseplate scaled in plan to 0.45 m (the plan's working band), uniformly scaled to the 1.02 m tube; the carried tube's legs folded rigidly along it; the bake scaled to 1024, not weathered; 0 credits. Round 2 of the Opus review (20 Nov 2026, F3 and B7): the tube REBUILT in code on the Meshy tube's own axis (its sections' centroids; the raise's line ran 43-53 mm off it): 16 sides at the measured 83 mm, a slim finned breech (four 100 mm fins), an open bore; the carry re-seated on that axis; the baseplate and its socket rebuilt in code (0.45 m, four ribs, a 72 mm ball); every new face takes the bake by barycentric UV; 2,817 triangles for the three parts | Yes: Meshy part, edited in Blender; the tube, the baseplate and the socket are code | ARR; Meshy output owned, paid plan (item 1 closed) | The Mortar + Spike uplift, stage 0 (20 Nov 2026), plan section 5 |
| `art/parts/at_nlos_team/{launcher.glb,launcher.blend,points.json}` | at_nlos_team's four-cell launcher | Ledger `at_nlos_team_launcher` remesh `01a16328` (GH-709, text-to-3D, 2k refine), its `model.glb` tracked | Blender, `tools/units/nlos_launcher_part.py`: the canister pack turned 87.1 -> 75.0 deg (fitted axis) about its cradle hinge, the legs following by height so the feet stay planted; scaled so the pack is 1.90 m; bake checked for painted markings (none: 127 clustered bright texels, all steel fittings) and shipped as is; 0 credits | Yes: Meshy part, edited in Blender | ARR; Meshy output owned, paid plan (item 1 closed) | GH-709 Phase 7 section below |
| `art/parts/rws/{rws_50.glb,rws_30.glb,rws.blend,slot_*.png,points.json}` | the KDF remote weapon station on apc_eitan, apc_kipod, ifv_namer (30 mm barrel) and scout_shachaf | Ledger `rws_50`: preview `01a13a79` (the second of two previews; `01a13a76` was a miss), refine `01a13a7d` at 8k, remesh `01a13a83` at 1,200 -- 60 credits; the refine and remesh sources are gitignored, copies of record in `~/dev/roaring-lions-art-backup/` | Meshy CLI (text-to-3D); Blender, `tools/vehicles/rws_part.py`: the domed base disc cut to a thin turntable ring, the housing box shrunk to 0.22 m, the Namer's barrel lengthened to 1.2 m and thickened; `rws_atlas.py` + `rws-swap.ts` onto each hull's atlas, no hull re-export | Yes: Meshy part, edited in Blender | ARR; Meshy output owned, paid plan (item 1 closed) | Unit polish (14 Oct), the lead's rulings 3 and 5 |
| `art/parts/grenade_launcher/{grenade_launcher.glb,grenade_launcher.blend}` | inf_grenadier's revolving six-round 40 mm launcher (a hand-weapon part, drawn by nothing on its own) | Authored procedurally from primitives, no noise (the lead's ruling, 22 Oct) | Blender, `tools/units/export_grenade_launcher.py` (re-exported 30 Nov 2026, GH-1905: its swatch image had shipped flat black; geometry unchanged) | No: NOT Meshy, not AI-generated | ARR, project original | The exporter's docstring; the `inf_grenadier` row of the GH-698 section below |
| `art/parts/kdf_carbine/{kdf_carbine.glb,kdf_carbine.blend}` | The shipped KDF carbine as a hand part for inf_grenadier's leader | Ledger `kdf_carbine` (remesh `01a10c6f`, 5 Oct 2026, 315 triangles), re-cut from `inf_squad.glb`'s own pre-motion-pass bytes because its 8k source is on no reachable disk; since GH-826 step 2 the grip is reshaped (a raked pistol grip, a guard bar and a trigger blade, 380 triangles, `tools/units/kdf_carbine_grip.py`); nothing new is generated | Blender, `tools/units/export_kdf_carbine_part.py` (re-exported 30 Nov 2026, GH-1905: its image had shipped flat black; geometry and stations unchanged) | Yes: Meshy part, edited in Blender | ARR; Meshy output owned, paid plan (item 1 closed) | The exporter's docstring; the `kdf_carbine` task in the Meshy part table below |
| `art/parts/kdf_carbine/pre_gh826/{kdf_carbine.glb,kdf_carbine.blend}` | The `kdf_carbine` part as it was before GH-826 step 2 (the unreshaped 315-triangle Meshy grip block): the committed FAILING INPUT of `tools/src/kdf_carbine_part.test.ts`, which holds the reshaped part against it | Ledger `kdf_carbine` (remesh `01a10c6f`, 5 Oct 2026, 315 triangles), the same part as the row above before its grip was reshaped; nothing new is generated | Blender, `tools/units/export_kdf_carbine_part.py --no-reshape` (re-exported 30 Nov 2026, GH-1905: image only) | Yes: Meshy part, edited in Blender | ARR; Meshy output owned, paid plan (item 1 closed) | The exporter's docstring; the `kdf_carbine` task in the Meshy part table below |
| `art/parts/kdf_carbine/stations.json` | The reshaped `kdf_carbine`'s measured grip and handguard stations and its grip report (length of pull, rake, handguard section), read by the hands pass and `tools/units/hands_fit.py` | Measured off `art/parts/kdf_carbine/kdf_carbine.glb` by the exporter; not generated, no third-party content | Blender, `tools/units/export_kdf_carbine_part.py` | No: measurements of the part above, written by code | ARR | The exporter's docstring |
| `art/parts/hands/{hands_lib.glb,hands_lib.blend,hands_probe.glb,hands_probe.blend}` | The infantry hand library (GH-826 step 2): a living hand of 397 triangles for each side, the firing hand's index finger as its own part, a 64-triangle corpse fist for each side, with the stations on the reshaped carbine that put each hand on the grip and the handguard | Authored procedurally by `tools/units/hands.py` (code, deterministic, no `mathutils.noise`): an ANSUR-proportioned palm, four fingers, a thumb with a thenar mound and a lipped cuff, closed about the carbine's own grip and handguard sections by `tools/units/hands_fit.py`; no import, no Meshy credit; the glove's colour is a pinned UV texel (`limestone.7`) of `inf_squad.glb`'s own Meshy atlas | Blender, `tools/units/export_hands_lib.py`, `export_hands_probe.py` | No generative image or mesh model: the geometry is code written with an AI coding assistant (disclose in the PR). The atlas texel it points at derives from the Meshy bake already registered for `inf_squad` | ARR, project original (the atlas texel: Meshy output owned, paid plan (item 1 closed), as for `inf_squad`) | `tools/units/hands.py` docstring; `_coord/inf-hands/spec.md` (rulings on GH-826, 31 Oct 2026) |
| `art/parts/rpg7.glb` | RPG-7 launcher part | Supplied Meshy export `RPG_7_launcher_0903143528` (image-to-3D, 3 Sep), decimated to 559 tris | Meshy web export; Blender, `export_meshy_rpg.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | WP-A3.1 stage 2, the hand weapons |
| `art/parts/kit/*.glb` | Kit parts for the eight KDF vehicles (GH-238 plan 3): `kit_<track>_<tier>_<host>` nodes, the SOURCE the graft reads | Modelled in Blender at real metres by `tools/vehicles/kit_parts.py` and `kit_vehicles.py` to the numbers of `kit_blockout.py`'s approved mock; no import, no Meshy credit (K12) | Blender, `tools/vehicles/export_vehicle_kit.py` (UVs pinned to texels of each vehicle's existing Meshy bake; clash-checked by `kit_clash.py`) | No: hand-built by code, no generative art tool | ARR, project original | GH-238 plan 3, section "Kitted vehicles" |
| `art/parts/inf_kit/inf_squad.glb`<br>`art/parts/inf_kit/inf_squad.blend` | The Rifle Squad's upgrade kit, REDESIGNED "real gear, fitted" (GH-826, 29 Oct 2026; replaces the 26-28 Oct kit of PR 885): 84 skinned part nodes (27 on each rifleman, 30 on the leader; sided parts as left/right pairs, the radio panel, pack and whips on the leader only), the SOURCE `pnpm kit:meshes -- --teams` grafts | Authored in Blender by `tools/units/inf_kit.py`, `inf_kit_geo.py` and `inf_kit_fit.py` from the manifest `tools/units/inf_kit_parts.py` (code, deterministic, no `mathutils.noise`): real-world sizes, soft goods shrink-wrapped to the shipped figure's own surface, devices as lathes and rounded boxes at catalogue size; fitted per figure to the shipped `art/meshes/inf_squad.glb`; no import and no Meshy credit; colours are pinned UV texels (coyote `dust.5`/`dust.6`, olive `olive.2`/`olive.3`, glass `shadow.0`) of that file's own Meshy atlas, no new texture or material | Blender, `tools/units/export_infantry_kit.py` | No generative image or mesh model: the geometry is code written with an AI coding assistant (disclose in the PR). The atlas texels it points at, and the body it is fitted to, derive from the Meshy bake already registered for `inf_squad` (AI-generated, Meshy) | ARR, project original (the atlas and body: Meshy output owned, paid plan (item 1 closed), as for `inf_squad`) | GH-826 redesign spec `_coord/inf-kit/redesign-spec.md` (rulings on GH-826, 28-29 Oct); `tools/units/export_infantry_kit.py` docstring |
| `art/parts/inf_kit/demo_squad.glb`<br>`art/parts/inf_kit/demo_squad.blend` | The Combat Engineers' upgrade kit, RE-FITTED on 13 Nov 2026 to the skinned Meshy body (GH-826 unit 1; replaces the procedural kit of 30 Oct): 45 skinned part nodes, 14,750 triangles since GH-2694 (20 Dec 2026: the groin apron cut to a shield with binding, flap, slots and tie loops, and the plate bag with a binding up its sides and hem, a lower flap, PALS rows, a loop panel and a drag handle, built in code by `tools/units/inf_kit_demo_detail.py` on the fitted v7 shells; 13,804 before) (6,574 drawn on `demo_a` and 6,670 on `demo_b` at max kit, 6,102 and 6,196 before; firepower on both men now that both are armed; the radio panel, pack and whips on the leader; no shoulder or sleeve armour, no NVG mount (baked), no EUD), the SOURCE `pnpm kit:meshes -- --teams` grafts | The approved v7 part set of `art/parts/inf_kit/v7/` (registered below: Meshy parts and Blender-built parts), fitted per figure by `tools/units/inf_kit_v7.py` exactly as on the Rifle Squad; the helmet cover, yoke, foregrip and whips authored by `tools/units/inf_kit.py` (code, deterministic, no `mathutils.noise`); no new Meshy credit; colours are pinned 5 x 5 UV texels (`tools/inf_kit_texels.py`: coyote `dust.5`/`dust.6`, olive `olive.2`/`olive.3`, glass `shadow.0`, within dE76 2.97) of the team's own Meshy atlas, no new texture or material | Blender, `tools/units/export_infantry_kit.py` | Yes where a v7 part is a Meshy part (see the v7 table); the fit is code written with an AI coding assistant (disclose in the PR). The atlas texels it points at, and the body it is fitted to, derive from the Meshy bake registered for `demo_squad` (AI-generated, Meshy) | ARR, project original (the atlas, body and Meshy parts: Meshy output owned, paid plan (item 1 closed)) | The lead's approval of 12 Nov 2026 on GH-826 (number 5: the v7 re-fit, 0 credits); `tools/units/export_infantry_kit.py` docstring |
| `art/parts/inf_kit/yahalom_squad.glb`<br>`art/parts/inf_kit/yahalom_squad.blend` | The Yahalom Engineers' upgrade kit, new on 17 Nov 2026 (GH-826 unit "Yahalom"; the team had none): 50 skinned part nodes, 14,685 triangles (6,655 drawn on `yah_a` and 6,910 on `yah_b` at max kit; round 2, 17 Nov 2026: the respirator carrier 85 mm under the belt with a flap proud of it, the gas detector on the LEFT carrier strap, the mast sensor a camera cylinder, by the lead's ruling of that day; firepower on both men; the radio pouch and the whips on `yah_b`, on his pack; no back radio panel or pack (the assault pack holds the slot), no shoulder or sleeve armour, no NVG mount (baked), no EUD), the SOURCE `pnpm kit:meshes -- --teams` grafts | The approved v7 part set of `art/parts/inf_kit/v7/` (registered below), fitted per figure by `tools/units/inf_kit_v7.py` with the Combat Engineers' row; the four specialist items the lead approved on 30 Oct 2026 (respirator carrier, headlamp, gas detector, mast sensor) and the places of the radio pouch and whips on the pack authored by `tools/units/inf_kit_yahalom.py`; the helmet cover, yoke, foregrip and whips by `tools/units/inf_kit.py` (code, deterministic, no `mathutils.noise`); no Meshy credit; colours are the same pinned 5 x 5 UV texels of the body's own Meshy atlas (within dE76 2.97), no new texture or material | Blender, `tools/units/export_infantry_kit.py` | Yes where a v7 part is a Meshy part (see the v7 table); the fit and the four specialist parts are code written with an AI coding assistant (disclose in the PR). The atlas texels it points at, and the body it is fitted to, derive from the Meshy bake registered for `demo_squad` (AI-generated, Meshy) | ARR, project original (the atlas, body and Meshy parts: Meshy output owned, paid plan (item 1 closed)) | The lead's approval of 15 Nov 2026 on GH-826 (decision 5); `tools/units/export_infantry_kit.py` docstring |
| `art/parts/inf_kit/v7/*` | The approved v7 kit parts the Meshy Rifle Squad's upgrade kit is fitted from (GH-746, the lead's ruling of 9 Nov 2026): 21 parts, each a `.glb` in the kit frame with its `.blend` source, plus `carrier_src` (the approved 2,474-tri carrier; the shipped `carrier` is it decimated to 2,299) and `kit_parts_report.json` | Six parts derive from Meshy kit sheets (`art/meshy/inf-squad-kit-*` tasks, remeshed: carrier, mag_pouch, radio_pouch, radio_panel, nvg_mono's tube, the K2/K3 pouches); the rest are built in Blender by code. Per-part detail: the "v7 kit parts" section below | Meshy web export; Blender | **Yes** for the six Meshy-derived parts (disclosed in PR 1174); the built parts are code written with an AI coding assistant | ARR; Meshy output owned, paid plan (item 1 closed) for the Meshy-derived parts | The v7 section below; `_coord/inf-meshy-pilot/kit-parts/v7/kit_parts_report.json` |
| `art/spike/inf_squad_rigged.glb` | R0 rigging spike (throwaway; used only by `tools/src/perf/three-units.ts`) | `kit.figure()` rigged in code; no model imported | Blender, `tools/spike_rig_infantry.py` | No | ARR, project original; CC BY-SA 4.0 window (1 of 1) | `tools/spike_rig_infantry.py` docstring |
| `art/showcase/README.md`<br>`art/showcase/apc_detail.blend`<br>`art/showcase/apc_showcase.blend` | APC hero asset for marketing (feeds no build) | Built from primitives by `tools/showcase/apc_detail.py`, then refined by hand in a live Blender session | Blender | No | ARR, project original; CC BY-SA 4.0 window (3 of 3) | `art/showcase/README.md` |
| `art/src/buildings/{apartment,concrete,house,shanty,wall,warehouse}.blend`<br>`art/src/buildings/README.md` | Kit-built building sources (superseded by the Meshy GLBs above) | `tools/buildings/author_<name>.py` over `kit.py` | Blender, code | No | ARR, project original; CC BY-SA 4.0 window (7 of 7) | the `author_*.py` docstrings |
| `art/src/vehicles/{apc_kipod,d9,eitan_apc,gun_truck,rocket_battery,scout_shachaf,technical}.blend`<br>`art/src/aircraft/apache.blend` | Kit-built vehicle sources (superseded by the Meshy GLBs above) | `tools/vehicles/author_<name>.py`; `eitan_apc` flattened from `art/showcase/apc_detail.blend`; `gun_truck` authored from primitives in a live session | Blender, code | No | ARR, project original; CC BY-SA 4.0 window (6 of 8) | the `author_*.py` docstrings |
| `art/src/aircraft/heli_yanshuf.blend` | The Yanshuf export session (remesh cut, scaled, rotor graph built, bake packed) | Saved by `export_meshy_yanshuf.py` from the Meshy remesh | Blender, code | Yes: Meshy geometry and bake | ARR; Meshy output owned, paid plan (item 1 closed) | GH-698 section below |
| `art/src/aircraft/air_medevac_heli.blend` | The medevac export session (the Yanshuf re-opened, hoist, tanks, panniers and band added) | Saved by `export_air_medevac_heli.py` from `heli_yanshuf.glb` | Blender, code | Yes: Meshy geometry and bake | ARR; Meshy output owned, paid plan (item 1 closed) | The wounded-rescue art spec, section 6 |
| `art/src/vehicles/veh_ambulance.blend` | The ambulance export session (the Namer re-opened, RWS removed, roof box and parts added) | Saved by `export_veh_ambulance.py` from `ifv_namer.glb` | Blender, code | Yes: Meshy geometry and bake | ARR; Meshy output owned, paid plan (item 1 closed) | The wounded-rescue art spec, section 5 |
| `art/src/vehicles/spg_long_range.blend` | The Te'o Howitzer export session (remesh cut into hull, track band, turret and gun, scaled, spades built, bake packed) | Saved by `export_meshy_spg_long_range.py` from the Meshy remesh | Blender, code | Yes: Meshy geometry and bake | ARR; Meshy output owned, paid plan (item 1 closed) | GH-709 section below |
| `art/src/vehicles/mbt_lavi.blend` | The supplied Meshy tank (`Meshy_AI_A_3D_low_poly_futuris_0829201559_texture.blend`, no task id kept), copied byte for byte from the untracked `art/blend/KDF/tank/` so `mbt_lavi.glb` has a tracked source (GH-943 L3) | The supplied Meshy export | Blender, `export_meshy_tank.py` | Yes: Meshy | ARR; Meshy output owned, paid plan (item 1 closed) | The supplied Meshy assets |
| `art/src/vehicles/mbt_lavi_camo.blend` | The Lavi Ambush Tank export session (the Lavi divided back to its 6.32 m frame, kit stripped, net built) | Saved by `export_lavi_camo.py` from `mbt_lavi.glb` | Blender, code | Yes: Meshy hull and bake (via `mbt_lavi.glb`) | ARR; Meshy output owned, paid plan (item 1 closed) | GH-709 section below |
| `art/src/vehicles/officer_armour.blend` | The command Lavi export session (the Lavi divided back to its 6.32 m frame, kit stripped, cupola, mast and whips joined; GH-298, tracked for GH-943 L3) | Saved by `export_officer_armour.py` from `mbt_lavi.glb` | Blender, code | Yes: Meshy hull and bake (via `mbt_lavi.glb`) | ARR; Meshy output owned, paid plan (item 1 closed) | GH-298, the officers |
| `art/src/vehicles/ifv_namer_host.blend` | A SNAPSHOT of the shipped `ifv_namer.glb` (Namer IFV; GH-943 L3 batch 3): the GLB imported with its `kit_*` and wreck nodes removed, so the live hull, tyres or tracks and the remote weapon station remain. It is not the GLB's generator: the GLB is rebuilt by `peel-host.ts` then `pnpm mark:meshes` and the later passes | Saved by `save_carrier_blend.py` from `art/meshes/vehicles/ifv_namer.glb`; 0 credits | Blender, code | Yes: Meshy hull and bake (the existing `ifv_namer` generation, ids in this register) | ARR; Meshy output owned, paid plan (item 1 closed) | GH-943 L3 batch 3 |
| `art/src/vehicles/apc_eitan_host.blend` | A SNAPSHOT of the shipped `apc_eitan.glb` (Eitan 8x8 APC; GH-943 L3 batch 3): the GLB imported with its `kit_*` and wreck nodes removed, so the live hull, tyres or tracks and the remote weapon station remain. It is not the GLB's generator: the GLB is rebuilt by `peel-host.ts` then `pnpm mark:meshes` and the later passes | Saved by `save_carrier_blend.py` from `art/meshes/vehicles/apc_eitan.glb`; 0 credits | Blender, code | Yes: Meshy hull and bake (the existing `apc_eitan` generation, ids in this register) | ARR; Meshy output owned, paid plan (item 1 closed) | GH-943 L3 batch 3 |
| `art/src/vehicles/apc_kipod_host.blend` | A SNAPSHOT of the shipped `apc_kipod.glb` (Kipod 6x6 screen carrier; GH-943 L3 batch 3): the GLB imported with its `kit_*` and wreck nodes removed, so the live hull, tyres or tracks and the remote weapon station remain. It is not the GLB's generator: the GLB is rebuilt by `peel-host.ts` then `pnpm mark:meshes` and the later passes | Saved by `save_carrier_blend.py` from `art/meshes/vehicles/apc_kipod.glb`; 0 credits | Blender, code | Yes: Meshy hull and bake (the existing `apc_kipod` generation, ids in this register) | ARR; Meshy output owned, paid plan (item 1 closed) | GH-943 L3 batch 3 |
| `art/src/vehicles/spg_cluster.blend` | The Te'o Cluster Howitzer export session (the Te'o's passes stripped, gun re-laid, brake and rack built, bake packed) | Saved by `export_spg_cluster.py` from `spg_long_range.glb` | Blender, code | Yes: Meshy geometry and bake (via `spg_long_range.glb`) | ARR; Meshy output owned, paid plan (item 1 closed) | GH-709 section below |
| `art/src/vehicles/drone_swarm.blend` | The swarm drone export session (preview cut, booms and plate refit, bomb decimated, rotors built) | Saved by `export_meshy_swarm_drone.py` from the Meshy preview | Blender, code | Yes: Meshy geometry (the bomb; the rest is refit to its measurements) | ARR; Meshy output owned, paid plan (item 1 closed) | E6 section below |
| `art/src/vehicles/aa_remetz.blend` | The Remetz Laser Carrier export session (hull cut, tyres split, hatch box flattened, antenna needle clipped, turret and stack built, bake packed at 2048) | Saved by `export_meshy_remetz.py` from the Meshy remesh | Blender, code | Yes: Meshy hull and bake; the turret is built in code | ARR; Meshy output owned, paid plan (item 1 closed) | E6 chunk A2 section below |
| `art/src/drones/{attack_drone,loitering_munition,paramotor,recon_drone}.blend` | Kit-built drone sources (superseded by the Meshy GLBs above) | `author_attack_drone.py`, and primitives authored in a live Blender session for the other three | Blender | No | ARR, project original; CC BY-SA 4.0 window (4 of 4) | docstrings of the `render_*` scripts (`render_drone.py`, `render_loiter.py`, `render_paramotor.py`) |
| `art/src/campaign/brigade_flag.blend`<br>`art/src/campaign/kedem_world.blend`<br>`art/src/campaign/sahar_basin.blend` | Campaign board sources | Generated by `render_brigade_flag.py`, `render_campaign_world.py`, `render_campaign_map.py` (procedural terrain and heraldry) | Blender, code | No | ARR, project original; CC BY-SA 4.0 window (3 of 3) | docstrings of the three scripts |
| `art/src/ui/roar_coin.blend` | Roar coin scene | `tools/roar_coin.py`; the lion relief is the Meshy ledger entry `roar-lion-relief` | Blender, code; Meshy CLI | Yes: Meshy (relief only) | ARR; Meshy output owned, paid plan (item 1 closed) | The Roar coin's lion relief |
| `art/src/ifv_dmm08_LICENSE.html` | CC BY 3.0 licence page for 'VEHICLE IFV DMM08' by Mutte (BlendSwap #75225), kept for the credit | Saved from BlendSwap on 2026-08-05 | None (third-party licence text) | No | CC BY 3.0 (the page itself) | Mutte credit (item 6) |

#### Ground textures

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `art/textures/desert_sand_tile.png`<br>`assets/textures/desert_sand_tile.jpg` | Ground albedo tile: open ground, arid maps | The tile image the lead supplied (the image fed to Meshy); how that image was made is not recorded (item 7) | `encode_ground_tiles.py` (PNG to JPEG q90) | Unrecorded | ARR as claimed; image origin pending (item 7) | git history: commits 7636696a, b70a51df, b3963686 |
| `art/textures/green_basin_tile.png`<br>`assets/textures/green_basin_tile.jpg` | Ground albedo tile: open ground, green maps | The tile image the lead supplied (the image fed to Meshy); how that image was made is not recorded (item 7) | `encode_ground_tiles.py` (PNG to JPEG q90) | Unrecorded | ARR as claimed; image origin pending (item 7) | git history: commits 7636696a, b70a51df, b3963686 |
| `art/textures/rock_ground_tile.png`<br>`assets/textures/rock_ground_tile.jpg` | Ground albedo tile: `^` ridges | The tile image the lead supplied (the image fed to Meshy); how that image was made is not recorded (item 7) | `encode_ground_tiles.py` (PNG to JPEG q90) | Unrecorded | ARR as claimed; image origin pending (item 7) | git history: commits 7636696a, b70a51df, b3963686 |
| `art/textures/rough_scrub_tile.png`<br>`assets/textures/rough_scrub_tile.jpg` | Ground albedo tile: cover tiles | The tile image the lead supplied (the image fed to Meshy); how that image was made is not recorded (item 7) | `encode_ground_tiles.py` (PNG to JPEG q90) | Unrecorded | ARR as claimed; image origin pending (item 7) | git history: commits 7636696a, b70a51df, b3963686 |
| `art/textures/orchard_floor_tile.png`<br>`assets/textures/orchard_floor_tile.jpg` | Ground albedo tile: `o` grove floor | The tile image the lead supplied (the image fed to Meshy); how that image was made is not recorded (item 7) | `encode_ground_tiles.py` (PNG to JPEG q90) | Unrecorded | ARR as claimed; image origin pending (item 7) | git history: commits 7636696a, b70a51df, b3963686 |
| `art/textures/road_track_tile.png`<br>`assets/textures/road_track_tile.jpg` | Ground albedo tile: retired from drawing, still on disk | The tile image the lead supplied (the image fed to Meshy); how that image was made is not recorded (item 7) | `encode_ground_tiles.py` (PNG to JPEG q90) | Unrecorded | ARR as claimed; image origin pending (item 7) | git history: commits 7636696a, b70a51df, b3963686 |
| `art/textures/knoll_scree_tile.png`<br>`assets/textures/knoll_scree_tile.jpg` | Ground albedo tile: `n` knolls | The tile image the lead supplied (the image fed to Meshy); how that image was made is not recorded (item 7) | `encode_ground_tiles.py` (PNG to JPEG q90) | Unrecorded | ARR as claimed; image origin pending (item 7) | git history: commits 7636696a, b70a51df, b3963686 |
| `art/textures/highland_v2_tile.png`<br>`assets/textures/highland_v2_tile.jpg` | Ground albedo tile: Sur highland | Authored from the supplied `Meshy_AI_image_rock.png` (the image the lead fed to Meshy; origin not recorded) by `author_highland_tile.py` | Python (`author_highland_tile.py`, `encode_ground_tiles.py`) | Unrecorded | ARR as claimed; image origin pending (item 7) | The Sur highland biome |
| `art/textures/{wetland_open_tile,basalt_rock_tile,wet_scrub_tile,oak_litter_tile,basalt_scree_tile}.png`<br>`assets/textures/{wetland_open_tile,basalt_rock_tile,wet_scrub_tile,oak_litter_tile,basalt_scree_tile}.jpg` | Ground albedo tiles for the wetland theme: sward (18 m, no mud), wet basalt, rush litter, oak litter, basalt scree (GH-871 P3) | Code: `tools/textures/author_wetland_tiles.py` (numpy, periodic hand-rolled hash noise, deterministic; a 4096 master box-filtered to 1024); no source image, no photograph, no generative tool | Python (`author_wetland_tiles.py`, `encode_ground_tiles.py`) | No | ARR, project original | The wetland P3 art (GH-871) |
| `assets/textures/t2/{aerial_sand,dry_ground_rocks,rock_face_03,gravelly_sand,dry_ground_01}.png` | SPIKE `&terrain2` (sandbox only, PR 1723): five ground tiles, 1024 px RGBA, RGB the diffuse and A the height, for the open sand, scrub, rock, gravel and dry-soil slots | Poly Haven CC0 texture sets, the 1k diffuse JPG and 1k displacement PNG of each, downloaded 2026-11-22 08:34 UTC with the lead's approval (22 Nov) from the API's own URLs (`https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/<id>/<id>_diff_1k.jpg`, `.../png/1k/<id>/<id>_disp_1k.png`); size and md5 matched the API for all ten files. Authors per the API: aerial_sand, dry_ground_rocks, dry_ground_01 Rob Tuytel; rock_face_03 Dario Barresi and Rico Cilliers; gravelly_sand Dario Barresi. Source md5s (diffuse / displacement): aerial_sand 717c892f… / a7393dc1…; dry_ground_rocks 7cc10e3e… / 41cb0dd8…; rock_face_03 e4c34abb… / 5eb2e547…; gravelly_sand 16b7593a… / 592e4c98…; dry_ground_01 f928726e… / e97d5cd9… (full values in the message of commit 9722b4874; the ten source files kept outside the repo at `roaring-lions-ep/_coord/spike-terrain/cc0-sources/`) | Python (`tools/textures/encode_cc0_tiles.py`: numpy, Pillow; deterministic) | No: photographs and scans by Poly Haven | CC0 1.0: each asset page's licence field reads `https://creativecommons.org/publicdomain/zero/1.0/` ("CC0 1.0 Universal - public domain dedication, no attribution required"), checked 2026-11-22; no credit required | https://polyhaven.com/a/aerial_sand, /a/dry_ground_rocks, /a/rock_face_03, /a/gravelly_sand, /a/dry_ground_01 |
| `assets/textures/vfx/flipbook_{fire,smoke}.png` | 8x8 fire and smoke flipbook atlases, 1024 px RGBA (Defilade T4) | Ray-marched hand-rolled integer-hash value noise, baked headlessly; no `mathutils.noise`, no random, no clock | Blender, `tools/vfx/bake_flipbook_atlases.py` | No: procedural, no generative model | ARR, project original | commit 97bc1712 (22 Oct 2026); `tools/src/vfx-atlases.test.ts` |
| `art/src/insignia/roaring_lion.svg`<br>`assets/textures/insignia/roaring_lion_sdf.png` | The Roaring Lion insignia of the KDF (GH-1096 S0): a front-facing roaring lion's head and mane in a roundel, as a one-colour stencil in two layers (silhouette and cut-outs), and its 256 x 256 two-channel signed-distance texture (R the silhouette, G the cut-outs) | Control points chosen by hand by the coding agent (Claude), checked by eye at 5 to 512 px. `tools/insignia/author_svg.py` writes them into the SVG: Catmull-Rom and quadratic curves sampled to straight segments, circles written out as polygons, right halves that the bake mirrors. The SVG is the source of record. Drawn, not traced: not from the Meshy relief `roar-lion-relief-20261001-01a0f804`, not from the favicon, not from any image. The texture is baked from the SVG by code, deterministically. 0 credits, no Meshy call, no render | Python: `tools/insignia/author_svg.py` (standard library) writes the SVG; `tools/insignia/bake_sdf.py` (numpy and the standard library) bakes it | No: hand-chosen control points and code, no generative art tool | ARR, project original | The GH-1096 design spec, section 3; `tools/src/insignia_bake.test.ts` |

#### Portraits, plates, icons, coin and favicon

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `art/portraits/masters/*.{png,json}` | 512 px unit portrait masters (not shipped) | Rendered from the unit's own GLB | `tools/render_unit_portraits.py` (Blender) | Derived from Meshy meshes | ARR; derived from Meshy output (item 1) | `tools/render_unit_portraits.py` docstring |
| `art/portraits/masters/lead/*.{png,json}` | 512 px lead-figure masters for the 40 px chips (not shipped) | Rendered from one figure of the team GLB | `tools/render_unit_portraits.py` (Blender) | Derived from Meshy meshes | ARR; derived from Meshy output (item 1) | `tools/render_unit_portraits.py` docstring |
| `assets/ui/portraits/units/*.png`<br>`assets/ui/portraits/units/manifest.json` | 192 px unit portraits (HUD card, dock, brigade, garage) | Downsampled from the masters | `tools/render_unit_portraits.py` | Derived from Meshy meshes | ARR; derived from Meshy output (item 1) | `tools/render_unit_portraits.py` docstring |
| `assets/ui/portraits/units/lead/*.png` | 192 px lead-figure chips | Downsampled from `masters/lead` | `tools/render_unit_portraits.py` | Derived from Meshy meshes | ARR; derived from Meshy output (item 1) | `tools/render_unit_portraits.py` docstring |
| `assets/ui/portraits/{shai_hammai,idit_zohar,nadir_sahim,karim_adhal,jubran_hallaq}.png` | Named-character portraits | Rendered from the lead's Meshy image-to-3D figures (untracked, `art/blend/KDF/...`); the concept images behind them are not recorded (item 7) | `tools/render_portrait.py` (Blender) | Yes: Meshy (figures); concept images unrecorded | ARR; Meshy output owned, paid plan (item 1 closed) | `docs/art/meshy-prompts-characters.md` |
| `assets/ui/plates/units/*.jpg`<br>`assets/ui/plates/units/manifest.json` | Garage plates, one per KDF type | Photographed from the running game with the unit's mesh on the ground texture | `pnpm plates:units` (Playwright over the game) | Derived from Meshy meshes | ARR; derived from Meshy output (item 1) | `tools/src/perf/unit-plates.ts` and CLAUDE.md, `pnpm plates:units` |
| `assets/ui/plates/units/kit/*.jpg`<br>`assets/ui/plates/units/kit/manifest.json` | Kitted garage plates: the eight KDF vehicles at L3 (every track at tier 3), read only by the bay's no-WebGL2 fallback (GH-238 plan 3) | Photographed in game from the kitted GLBs (the Meshy-derived hull plus the Blender-built `kit_*` parts) | `pnpm plates:units --kit` (Playwright over the game) | No: a photograph of the game's own scene; derived from the vehicles' existing disclosed Meshy bakes | ARR; derived from Meshy output (item 1) | Kitted vehicles (GH-238 plan 3); `tools/src/perf/unit-plates.ts` |
| `assets/ui/garage/closeups/*.jpg`<br>`assets/ui/garage/closeups/manifest.json` | 36 garage track close-ups, 480x320, one per KDF vehicle or aircraft type and track (GH-238 K11); the 23 infantry-team close-ups were removed in WP-SC0 (GH-746) | Rendered from the garage turntable's own camera (its FOV and elevation), framed on the track's kit (the eight vehicles) or on the region the track concerns (every other KDF type) | `pnpm closeups:garage` (Playwright over the game) | No: renders of the game's own scene; derived from the existing disclosed Meshy bakes (vehicles) and the existing infantry art | ARR; derived from Meshy output (item 1) | Kitted vehicles (GH-238 plan 3); `tools/src/perf/garage-closeups.ts` |
| `assets/ui/art-freshness-adopted.json` | Data, not art: the GLB sha256 each not-yet-re-rendered garage picture (plate, kit plate, close-up, portrait) was checked against, read by `packages/app/src/ui/art-freshness.test.ts` (GH-1079) | Written by hand from `tools/src/perf/glb-hash.ts` | Hand-edited JSON | No | ARR, project original | GH-1079, `docs/agent-notes/pose-and-plate-tools.md` |
| `assets/ui/menu_host_plate.jpg` | Menu background plate | Photographed from the scene host (`menu_diorama.json`) | `pnpm plate:host` (Playwright over the game) | Derived from Meshy meshes | ARR; derived from Meshy output (item 1) | `tools/src/perf/host-plate-capture.ts`, CLAUDE.md `pnpm plate:host` |
| `assets/ui/badges/*.svg` | Nine first-shelf unit badges (GH-1416 C4a): three company tabs (a pennant with a one, two or three bar tally), three crew nameplates and three front tapes; 24-unit viewBox, `currentColor` only, no token or hex; fictional Kedem insignia, placeholder names; drawn on no icon yet | Geometry authored as code by an agent (Claude) | `node tools/badges/build_badges.mjs` | Yes: AI-generated geometry (Claude, authored as code) | ARR, project original | GH-1416; `tools/src/badges/badges.test.ts` |
| `assets/ui/kit/*.svg` | Twelve garage upgrade emblems (3 track heads, 9 tiers) | Drawn as SVG paths, `currentColor` only | Hand-written SVG with Claude Code assistance | No | ARR, project original | GH-238 |
| `assets/ui/roar_coin/*.{png,svg}` | Roar coin at 16, 24, 48, 96, 512 px, flat variants and spin strip | `tools/roar_coin.py` over the Meshy lion relief (ledger `roar-lion-relief`, preview `01a0f804`) | Blender, code; Meshy CLI | Yes: Meshy (relief only) | ARR; Meshy output owned, paid plan (item 1 closed) | The Roar coin's lion relief |
| `assets/ui/avatars/crests/*.svg` | Twelve avatar crests (GH-1075 P2): flat emblems in a 256-unit roundel, ground, rim and charge all palette ramp colours; `crest-lion` is the GH-1096 insignia stencil, mirrored and scaled, never redrawn | Geometry authored as code by an agent (Claude); the lion's polygons are read from `art/src/insignia/roaring_lion.svg` | `node tools/avatars/build_crests.mjs` (`tools/avatars/crest_geometry.mjs`) | Yes: AI-generated geometry (Claude, authored as code); the lion derives from the hand-chosen GH-1096 stencil | ARR, project original | GH-1075; `tools/src/avatars/crests.test.ts` |
| `assets/ui/avatars/shelf/*.svg` | Six shelf crests (GH-1416 C3a): three Ari'im (the lion stencil scaled in a roundel, a shield and a tab) and three front marks (Marj, Sur, Naharin), 256-unit roundels, ground, rim and charge all palette ramp colours; fictional Kedem insignia, placeholder names; not drawn for anyone until they own the cosmetic (`data/avatars/presets.json`, family `shelf`) | Geometry authored as code by an agent (Claude); the lion's polygons are read from `art/src/insignia/roaring_lion.svg` | `node tools/avatars/build_shelf_crests.mjs` (`tools/avatars/crest_geometry.mjs`) | Yes: AI-generated geometry (Claude, authored as code); the lion derives from the hand-chosen GH-1096 stencil | ARR, project original | GH-1416; `tools/src/avatars/shelf_crests.test.ts` |
| `art/favicon/favicon.png`<br>`assets/ui/favicon-{32,64,180}.png` | The lion emblem and its three favicon sizes | 'The lead supplied' the 1254 px source (commit a76d4652); the tool and terms are not recorded. By inspection it has the look of generative-model output | Resized with `sips` | Unrecorded | Unrecorded (item 5) | commit a76d4652 |

#### Campaign map and video

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `assets/campaign/layer_{base,marj,naharin,sur}.png` | Campaign map layers (sea, Kedem, regions) | Rendered from `sahar_basin.svg` geometry | `tools/render_campaign_map.py` (Blender) | No | ARR, project original; CC BY-SA 4.0 window (4 of 4) | docstrings of the `render_campaign_*` and `render_brigade_flag` scripts |
| `assets/campaign/world_map.png` | One-mesh world map | Procedural terrain, flags and monuments | `tools/render_campaign_world.py` (Blender) | No | ARR, project original; CC BY-SA 4.0 window (1 of 1) | docstrings of the `render_campaign_*` and `render_brigade_flag` scripts |
| `assets/campaign/flag_brigade.png` | 401st Ari'im Brigade lion banner | Heraldry from axis-aligned rectangles | `tools/render_brigade_flag.py` (Blender) | No | ARR, project original; CC BY-SA 4.0 window (1 of 1) | docstrings of the `render_campaign_*` and `render_brigade_flag` scripts |
| `assets/campaign/sahar_basin.svg` | Basin outline the map and data gate use | Hand-authored with the Sahar Basin data | Hand-written SVG | No | ARR, project original; CC BY-SA 4.0 window (1 of 1) | docstrings of the `render_campaign_*` and `render_brigade_flag` scripts |
| (nothing tracked: the assets/video directory is empty; formerly the Tel Marum 2 and 3 briefing MP4s) | (removed 2026-10-11) Ten-second briefing cinematics | Removed at the lead's request; he will supply his own. Previously: 'the lead cut' them (commit b0177497), no source, tool or terms recorded | n/a | n/a | n/a (item 4) | commit b0177497 (history only) |

#### Audio (`assets/audio`)

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `assets/audio/small_arms/small_arms_0{1,2,3}.{ogg,m4a}` | small arms: 3 variants, ogg and m4a, real recordings (GH-1904, the lead's pick of 29-30 Nov 2026) | Freesound recordings found through Openverse, the Freesound preview MP3 of each: Rijam 385785 (an M1 Garand), Franki-01234 201669 (an AKM firing blanks on a film set, recorded by the uploader), michorvath 427597 (an AR15 at 50 yards). Trimmed to 1.2 s, mono 44.1 kHz, levelled to -24 LUFS momentary max, the heard level of the synthesised clips they replaced, so `pnpm audio:mix` keeps every voice line 6 LU clear (ffmpeg, float throughout), Vorbis q3 by oggenc and AAC 96k | ffmpeg, oggenc | No: recordings | CC0-1.0 on each Freesound page (checked 30 Nov 2026), declared per file in `data/audio.json` with its page URL; gated by `pnpm validate:audio` | `data/audio.json`, `sets.small_arms`; the source pages |
| `assets/audio/hmg/hmg_0{1,2,3}.{ogg,m4a}` | heavy machine gun: 3 variants, ogg and m4a, real recordings (GH-1904, the lead's pick by ear of 24 Dec 2026) | The Freesound preview MP3 of qubodup's 239138, a .50 cal machine gun, the last shot of three bursts. Cut, faded and levelled to the synthesised clips they replaced by `tools/prepare_recorded_sounds.py`; mono 44.1 kHz, Vorbis q4 by oggenc and AAC 128k | ffmpeg, oggenc | No: recordings | CC0-1.0 on each Freesound page (checked 24 Dec 2026), declared per file in `data/audio.json` with its page URL; gated by `pnpm validate:audio` | `data/audio.json`, `sets.hmg`; the source pages |
| `assets/audio/autocannon/autocannon_0{1,2,3}.{ogg,m4a}` | autocannon: 3 variants, ogg and m4a, real recordings (GH-1904, the lead's pick by ear of 24 Dec 2026) | The Freesound preview MP3 of qubodup's 162262, a 25 mm gun (variants 1 and 2), and 162259, a 30 mm gun (variant 3). Cut, faded and levelled to the synthesised clips they replaced by `tools/prepare_recorded_sounds.py`; mono 44.1 kHz, Vorbis q4 by oggenc and AAC 128k | ffmpeg, oggenc | No: recordings | CC0-1.0 on each Freesound page (checked 24 Dec 2026), declared per file in `data/audio.json` with its page URL; gated by `pnpm validate:audio` | `data/audio.json`, `sets.autocannon`; the source pages |
| `assets/audio/tank_gun/tank_gun_0{1,2}.{ogg,m4a}` | tank gun: 2 variants, ogg and m4a, real recordings (GH-1904, the lead's pick by ear of 24 Dec 2026) | The Freesound preview MP3 of qubodup's 189344, tanks on a training range. Cut, faded and levelled to the synthesised clips they replaced by `tools/prepare_recorded_sounds.py`; mono 44.1 kHz, Vorbis q4 by oggenc and AAC 128k | ffmpeg, oggenc | No: recordings | CC0-1.0 on each Freesound page (checked 24 Dec 2026), declared per file in `data/audio.json` with its page URL; gated by `pnpm validate:audio` | `data/audio.json`, `sets.tank_gun`; the source pages |
| `assets/audio/atgm_launch/atgm_launch_0{1,2,3}.{ogg,m4a}` | atgm launch: 3 variants, ogg and m4a, real recordings (GH-1904, the lead's pick by ear, 29 Dec 2026) | The Freesound preview MP3s of qubodup's 184274, anti-tank weapons on a training range; variant 3 has qubodup's 67541, a TOW missile's roar, mixed under variant 2's bang. Cut, faded and levelled to the synthesised clips they replaced by `tools/prepare_recorded_sounds.py`; mono 44.1 kHz, Vorbis q4 by oggenc and AAC 128k | ffmpeg, oggenc | No: recordings | CC0-1.0 on each Freesound page (checked 24 Dec 2026), declared per file in `data/audio.json` with its page URL; gated by `pnpm validate:audio` | `data/audio.json`, `sets.atgm_launch`; the source pages |
| `assets/audio/mortar_thump/mortar_thump_0{1,2}.{ogg,m4a}` | mortar thump: 2 variants, ogg and m4a, real recordings (GH-1904, the lead's pick by ear, 29 Dec 2026) | The Freesound preview MP3s of Mozfoo's 529239, a training mortar with an echo its maker added; variant 2 is the same shot cut short. Cut, faded and levelled to the synthesised clips they replaced by `tools/prepare_recorded_sounds.py`; mono 44.1 kHz, Vorbis q4 by oggenc and AAC 128k | ffmpeg, oggenc | No: recordings | CC0-1.0 on each Freesound page (checked 24 Dec 2026), declared per file in `data/audio.json` with its page URL; gated by `pnpm validate:audio` | `data/audio.json`, `sets.mortar_thump`; the source pages |
| `assets/audio/impact_pen/impact_pen_0{1,2,3}.{ogg,m4a}` | impact pen: 3 variants, ogg and m4a, real recordings (GH-1904, the lead's pick by ear, 29 Dec 2026) | The Freesound preview MP3s of Rudmer_Rotteveel's 336006 and 336005, firework blasts, each mixed with a slowed hammer hit on steel plate by loganzsound (784157, 784155, 784156). Not a recording of a shell going through armour: none was found. Cut, faded and levelled to the synthesised clips they replaced by `tools/prepare_recorded_sounds.py`; mono 44.1 kHz, Vorbis q4 by oggenc and AAC 128k | ffmpeg, oggenc | No: recordings | CC0-1.0 on each Freesound page (checked 24 Dec 2026), declared per file in `data/audio.json` with its page URL; gated by `pnpm validate:audio` | `data/audio.json`, `sets.impact_pen`; the source pages |
| `assets/audio/impact_bounce/impact_bounce_0{1,2,3}.{ogg,m4a}` | impact bounce: 3 variants, ogg and m4a | `tools/gen_audio.py`: noise, envelopes and a reverb tail synthesised in numpy (fixed seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` | `data/audio.json`, `sets` |
| `assets/audio/near_miss/near_miss_0{1,2,3}.{ogg,m4a}` | near miss: 3 variants, ogg and m4a, real recordings (GH-1904, the lead's pick by ear of 24 Dec 2026) | The Freesound preview MP3 of Nox_Sound's 550342, stones and debris falling (Foley, not bullets); variant 3 is variant 1's cut slowed to 0.55 speed. Cut, faded and levelled to the synthesised clips they replaced by `tools/prepare_recorded_sounds.py`; mono 44.1 kHz, Vorbis q4 by oggenc and AAC 128k | ffmpeg, oggenc | No: recordings | CC0-1.0 on the Freesound page (checked 24 Dec 2026), declared per file in `data/audio.json` with its page URL; gated by `pnpm validate:audio` | `data/audio.json`, `sets.near_miss`; the source page |
| `assets/audio/aps_intercept/aps_intercept_0{1,2,3,4}.{ogg,m4a}` | aps intercept: 4 variants, ogg and m4a, real recordings (GH-1904, the lead's pick by ear, 29 Dec 2026) | The Freesound preview MP3s of Rudmer_Rotteveel's 336011, 336004 and 336010, firework blasts; variant 4 is variant 1's blast mixed with loganzsound's steel plate hit 784157, and variant 1 is 3 dB under the clips it replaced. Cut, faded and levelled to the synthesised clips they replaced by `tools/prepare_recorded_sounds.py`; mono 44.1 kHz, Vorbis q4 by oggenc and AAC 128k | ffmpeg, oggenc | No: recordings | CC0-1.0 on each Freesound page (checked 24 Dec 2026), declared per file in `data/audio.json` with its page URL; gated by `pnpm validate:audio` | `data/audio.json`, `sets.aps_intercept`; the source pages |
| `assets/audio/destroyed/destroyed_0{1,2,3}.{ogg,m4a}` | unit destroyed: 3 variants, ogg and m4a, real recordings (GH-1904, the lead's pick by ear of 24 Dec 2026) | The Freesound preview MP3 of qubodup's 182429, an explosion; 67472, an M67 grenade; 162261, a mine-clearing line charge. Cut, faded and levelled to the synthesised clips they replaced (variant 1 is 0.8 dB under and variant 3 is 2 dB under, so a death call stays 6 LU clear in `pnpm audio:mix`) by `tools/prepare_recorded_sounds.py`; mono 44.1 kHz, Vorbis q4 by oggenc and AAC 128k | ffmpeg, oggenc | No: recordings | CC0-1.0 on each Freesound page (checked 24 Dec 2026), declared per file in `data/audio.json` with its page URL; gated by `pnpm validate:audio` | `data/audio.json`, `sets.destroyed`; the source pages |
| `assets/audio/ui_purchase/ui_purchase_01.{ogg,m4a}` | ui purchase cue: ogg and m4a | `tools/gen_audio.py`: noise, envelopes and a reverb tail synthesised in numpy (fixed seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` | `data/audio.json`, `sets` |
| `assets/audio/ui_upgrade/ui_upgrade_01.{ogg,m4a}` | ui upgrade cue: ogg and m4a | `tools/gen_audio.py`: noise, envelopes and a reverb tail synthesised in numpy (fixed seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` | `data/audio.json`, `sets` |
| `assets/audio/ui_kit_fitted/ui_kit_fitted_01.{ogg,m4a}` | ui kit fitted cue (the bolt-on: a pawl rattle, then a plate clank; GH-238 K10): ogg and m4a | `tools/gen_audio.py`: square-wave clicks, sine strikes and envelopes synthesised in numpy (RNG-free), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` (mono, <= 250 ms, peak under -5 dBFS) | `data/audio.json`, `sets` |
| `assets/audio/ui_confirm/ui_confirm_01.{ogg,m4a}` | ui confirm cue (a 1.3 kHz tick; primary buttons only, A8), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): sine strikes and a breath of filtered noise synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/ui_deny/ui_deny_01.{ogg,m4a}` | ui deny cue (two dull D3 square pulses; a refused order), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): low-passed square pulses synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/alert_minor/alert_minor_01.{ogg,m4a}` | minor alert cue (one woodblock knock; under fire, pinned), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): sine strikes and a breath of filtered noise synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/alert_important/alert_important_01.{ogg,m4a}` | important alert cue (two falling square tones G5 -> D5), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): low-passed square tones synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/alert_major/alert_major_01.{ogg,m4a}` | major alert cue (three falling square pulses over a low thud), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): low-passed square pulses and a sine drum over filtered noise synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/objective_new/objective_new_01.{ogg,m4a}` | objective new cue (radio squelch, two level G5 bell pips), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): inharmonic sine bells, filtered-noise squelch synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/objective_complete/objective_complete_01.{ogg,m4a}` | objective complete cue (a rising D-major bell triad), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): inharmonic sine bells synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/objective_failed/objective_failed_01.{ogg,m4a}` | objective failed cue (a darker bell falling a tritone), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): inharmonic sine bells, low-passed synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/mission_start/mission_start_01.{ogg,m4a}` | mission start cue (squelch, D5 -> A5 call tones, a drum over a low D), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): sine bells, a sine drum over filtered noise, filtered-noise squelch synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/victory/victory_01.{ogg,m4a}` | victory stinger (frame drum, low brass D-minor fifth landing on a D-major third), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): harmonic sine stacks, a sine drum over filtered noise, a noise-convolution room tail synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/defeat/defeat_01.{ogg,m4a}` | defeat stinger (dull drum, D-minor brass whose top voice sinks; no cadence), polish pass F: ogg and m4a | `tools/gen_audio.py` (ported unchanged from `docs/polish/audio/cue_candidates.py`, candidate A, the lead's pick 2026-10-06): harmonic sine stacks, a sine drum over filtered noise, a noise-convolution room tail synthesised in numpy (fixed per-cue seed), encoded by ffmpeg | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` and `gen_audio.py`'s tier ceilings | `data/audio.json`, `sets` |
| `assets/audio/ambience/amb_open.{ogg,m4a}` | open-ground ambience bed, **switched off since 2026-10-09** (`AMBIENCE_ENABLED = false`, the lead's ruling: declared, validated, fetched by no build) (dry wind that breathes and gusts, sand hiss, a far whistle; desert and open maps): ogg and m4a | `tools/gen_audio.py` (`AMBIENCE_SETS`, polish pass F, A11): filtered noise under periodic swells and gusts, folded into a seamless 40.008 s mono loop, synthesised in numpy (fixed per-bed seed), encoded by ffmpeg (Vorbis q1, AAC 64 kb/s); the audition WAV of the same samples is `docs/polish/audio/ambience/amb_open.wav` | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` (decoded loop length, channels, true peak, loudness as heard, seam) | `data/audio.json`, `ambience.beds` |
| `assets/audio/ambience/amb_town.{ogg,m4a}` | village and town ambience bed, **switched off since 2026-10-09** (`AMBIENCE_ENABLED = false`, the lead's ruling: declared, validated, fetched by no build) (soft wind, a low murmur, a distant diesel generator, a vehicle crossing, dogs, a metal clank, sparrows): ogg and m4a | `tools/gen_audio.py` (`AMBIENCE_SETS`, polish pass F, A11): filtered noise under periodic swells and gusts, folded into a seamless 40.008 s mono loop, synthesised in numpy, plus harmonic engine and generator stacks, struck-partial clanks and sine-sweep barks and chirps (fixed per-bed seed), encoded by ffmpeg (Vorbis q1, AAC 64 kb/s); the audition WAV of the same samples is `docs/polish/audio/ambience/amb_town.wav` | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` (decoded loop length, channels, true peak, loudness as heard, seam) | `data/audio.json`, `ambience.beds` |
| `assets/audio/ambience/amb_ridge.{ogg,m4a}` | highland ridge ambience bed, **switched off since 2026-10-09** (`AMBIENCE_ENABLED = false`, the lead's ruling: declared, validated, fetched by no build) (a harder wind with a low moan over the rock, thin air, crickets in the lulls, a buzzard): ogg and m4a | `tools/gen_audio.py` (`AMBIENCE_SETS`, polish pass F, A11): filtered noise under periodic swells and gusts, folded into a seamless 40.008 s mono loop, synthesised in numpy, plus narrow noise bands on periodic carriers, pulsed cricket carriers and a sine-sweep raptor call (fixed per-bed seed), encoded by ffmpeg (Vorbis q1, AAC 64 kb/s); the audition WAV of the same samples is `docs/polish/audio/ambience/amb_ridge.wav` | Python (numpy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` (decoded loop length, channels, true peak, loudness as heard, seam) | `data/audio.json`, `ambience.beds` |
| `assets/audio/music/holding_the_perimeter.mp3` | Main theme 'Holding the Perimeter', 2:41 | Generated from the prompt in `docs/audio/main-theme-prompt.md`, supplied by the lead on 2026-09-05; the file's embedded C2PA record names Google Generative AI and a SynthID watermark, and the product and plan are not recorded ("The main theme's embedded record") | Google generative AI (product unrecorded) | Yes: Google generative AI, product unrecorded | Licence unconfirmed (item 3): declared CC-BY-4.0, credit Ilan Pinto, but the product's terms are unrecorded; a commercial build leaves it out | `docs/audio/main-theme-prompt.md` |
| `assets/audio/music/holding_the_perimeter_calm.{ogg,m4a}` | The mission's calm music bed (AU-7): the theme's own sparse intro, bars 2-8, an 18.251 s stereo loop | Cut from `holding_the_perimeter.mp3` by `tools/recut_music.py` (the lead's ruling and by-ear pick, 2026-10-09): a slice of the theme with its last 40 ms crossfaded into the theme's own preceding 40 ms, resampled by under 0.03% to whole AAC frames, gain to -17.0 LUFS, encoded by ffmpeg (Vorbis q5, AAC 160 kb/s). Nothing generated or added | Python (numpy, scipy), ffmpeg | Yes, by inheritance: a cut of the AI-generated theme; the generator is unrecorded | Licence unconfirmed (item 3), as the theme: declared CC-BY-4.0, credit Ilan Pinto; **inherits the theme's open question (item 3)** and adds none; a commercial build leaves it out | `data/audio.json`, `music.beds` |
| `assets/audio/music/holding_the_perimeter_battle.{ogg,m4a}` | The mission's battle music loop (AU-7): the theme's heaviest section, 16 bars at 92 BPM ending on its own fill, a 41.749 s stereo loop | Cut from `holding_the_perimeter.mp3` by `tools/recut_music.py` (the lead's ruling and by-ear pick, 2026-10-09): a slice of the theme with its last 40 ms crossfaded into the theme's own preceding 40 ms, resampled by under 0.03% to whole AAC frames, gain to -15.0 LUFS, encoded by ffmpeg (Vorbis q5, AAC 160 kb/s). Nothing generated or added | Python (numpy, scipy), ffmpeg | Yes, by inheritance: a cut of the AI-generated theme; the generator is unrecorded | Licence unconfirmed (item 3), as the theme: declared CC-BY-4.0, credit Ilan Pinto; **inherits the theme's open question (item 3)** and adds none; a commercial build leaves it out | `data/audio.json`, `music.beds` |
| `assets/audio/voice/he/infantry/{move_01a,attack_01a,death_01a,death_02a}.{ogg,m4a}` | Four Hebrew unit voice lines, ogg and m4a | ElevenLabs speech the lead generated and supplied on 2026-09-29, trimmed by `tools/voice_prep.py`; the plan and the generation date are not recorded | ElevenLabs; ffmpeg | Yes: ElevenLabs | Declared `LicenseRef-owned`; ElevenLabs commercial licence NOT confirmed (D5, item 2) | Unit voices (ElevenLabs) |
| `assets/audio/voice/he/common/announce_{defeat,mission_start,objective_active,objective_complete,reinforcements}_01a.{ogg,m4a}`<br>`assets/audio/voice/he/infantry/attack_02a.{ogg,m4a}` | Six Hebrew voice lines in the lead's own voice (five announcer lines, one unit order), ogg and m4a | Recorded by the project lead on 2026-10-09 and supplied as MP3 (the raw files stay untracked in the main checkout); trimmed, mono 44.1 kHz, -18 LUFS by `tools/voice_prep.py` | ffmpeg | No: a human voice | `LicenseRef-owned`, credit Ilan Pinto: his own voice, commercial-safe | Voice lines recorded by the lead |
| `assets/audio/voice/he/common/announce_medic_01a.{ogg,m4a}` | The "Medic!" call (GH-753): 1 Hebrew take(s) in the lead's own voice, ogg and m4a | Recorded by the project lead in his own voice on 2026-10-26 and supplied as MP3 (the raw file stays untracked in `assets/audio/voice/he/raw/`; its sha256 is in the variant's `source` in `data/audio.json`); trimmed, mono 44.1 kHz, -18 LUFS by `tools/voice_prep.py`, checked and written by `tools/prepare_medic_voice.py --own-recording` | ffmpeg | No: a human voice | `LicenseRef-owned`, credit Ilan Pinto: the lead's own recording, all rights reserved, cleared for commercial use (stated by the lead when he ran the prepare step with `--own-recording` on 2026-10-26) | `data/audio.json` `voices.lines["he.common.announce_medic"]`, `voices.announcements.events.medic` |
| `assets/audio/voice/he/common/{ack_02a,ack_03a}.{ogg,m4a}`<br>`assets/audio/voice/he/crew/{jeep_01a,attack_01a,attack_02a}.{ogg,m4a}`<br>`assets/audio/voice/he/engineer/move_01a.{ogg,m4a}`<br>`assets/audio/voice/he/air/{missile_01a,missile_02a}.{ogg,m4a}` | Eight Hebrew unit takes in the lead's own voice (GH-1904), ogg and m4a | Recorded by the project lead on 2026-12-29 and 2026-12-30 and supplied as MP3 (the raw files stay untracked; each sha256 is in the variant's `source` in `data/audio.json`); cut, four of them lowered in pitch, mono 44.1 kHz, -18 LUFS | ffmpeg, oggenc | No: a human voice | `LicenseRef-owned`, credit Ilan Pinto: his own voice, all rights reserved | Unit lines recorded by the lead |
| `assets/audio/barrage_impact/barrage_impact_0{1,2,3}.{ogg,m4a}` | A 120 mm mortar round landing (GH-782): 3 takes, ogg and m4a | ElevenLabs Sound Effects, supplied by the lead (his `A_single_120mm_morta_#1..#3` WAVs): mono (L+R)/2, 44.1 kHz, hit trimmed to 2.5 s, levelled by `tools/prepare_support_audio.py` | ElevenLabs Sound Effects; ffmpeg | **Yes**: ElevenLabs Sound Effects | Declared `LicenseRef-owned`, credit Ilan Pinto; commercial use cleared: paid ElevenLabs plan, tier not named, confirmed by the lead 25 Oct 2026 (item 2) | `tools/support_audio_sources.json` (sha256 of every input), `data/audio.json` `sets.barrage_impact` |
| `assets/audio/strike_impact/strike_impact_0{1,2,3}.{ogg,m4a}` | The 500 kg bomb of an air strike (GH-782): 3 takes, ogg and m4a | ElevenLabs Sound Effects, supplied by the lead (`A_500_kg_aircraft_bo_#2..#4`): mono, 44.1 kHz, hit trimmed to 5.0 s, levelled by `tools/prepare_support_audio.py` | ElevenLabs Sound Effects; ffmpeg | **Yes**: ElevenLabs Sound Effects | Declared `LicenseRef-owned`, credit Ilan Pinto; commercial use cleared: paid ElevenLabs plan, tier not named, confirmed by the lead 25 Oct 2026 (item 2) | `tools/support_audio_sources.json`, `data/audio.json` `sets.strike_impact` |
| `assets/audio/jet_flyby/jet_flyby_0{1,2,3,4}.{ogg,m4a}` | The strike jet's pass (GH-782): 4 takes aligned on one loudness peak (`crest_s` 1.8 s), ogg and m4a | ElevenLabs Sound Effects, supplied by the lead (`A_single_fighter_jet_#1..#4`): mono, 44.1 kHz, cut so each take's loudest 400 ms window centres at 1.8 s, 5.0 s long, by `tools/prepare_support_audio.py` | ElevenLabs Sound Effects; ffmpeg | **Yes**: ElevenLabs Sound Effects | Declared `LicenseRef-owned`, credit Ilan Pinto; commercial use cleared: paid ElevenLabs plan, tier not named, confirmed by the lead 25 Oct 2026 (item 2) | `tools/support_audio_sources.json`, `data/audio.json` `sets.jet_flyby` |
| `assets/audio/incoming_whistle/incoming_whistle_0{1,2}.{ogg,m4a}` | The whistle before each mortar-barrage round (GH-782): 2 takes, ogg and m4a | ElevenLabs Sound Effects, supplied by the lead (`The_descending_whist_#3`, `#4`): mono, 44.1 kHz, trimmed from both ends so it ends where its descent ends, by `tools/prepare_support_audio.py` | ElevenLabs Sound Effects; ffmpeg | **Yes**: ElevenLabs Sound Effects | Declared `LicenseRef-owned`, credit Ilan Pinto; commercial use cleared: paid ElevenLabs plan, tier not named, confirmed by the lead 25 Oct 2026 (item 2) | `tools/support_audio_sources.json`, `data/audio.json` `sets.incoming_whistle` |
| `assets/audio/support/rotor_loop.{ogg,m4a}` | The Peten gunship's rotor over a mortar barrage (GH-782): one 5.805 s seamless loop, ogg and m4a | ElevenLabs Sound Effects, supplied by the lead (`An_attack_helicopter_#1`): the steadiest stretch, cut at zero crossings a whole number of AAC frames and blade periods apart with a 256-sample crossfade, by `tools/prepare_support_audio.py` | ElevenLabs Sound Effects; ffmpeg | **Yes**: ElevenLabs Sound Effects | Declared `LicenseRef-owned`, credit Ilan Pinto; commercial use cleared: paid ElevenLabs plan, tier not named, confirmed by the lead 25 Oct 2026 (item 2) | `tools/support_audio_sources.json`, `data/audio.json` `support_air.rotor` |
| `assets/audio/engines/{tracked_idle,tracked_move,track_clank,wheeled_idle,wheeled_move,rotor}_{a,b}.{ogg,m4a}` | Vehicle engine loops (GH-35): A and B candidates of six layers, 24 files, ogg and m4a. Both variants ship; the pick is `data/audio.json` `engines.loops` | `docs/polish/audio/engines/engine_candidates.py` (PR 597): noise, envelopes and sines synthesised in numpy and scipy, a fixed seed per candidate, no sample; encoded by `tools/encode_engine_loops.py` (ogg q3, m4a 160k) in commit ca5573792 | Python (numpy, scipy), ffmpeg | No: procedural synthesis, no generative model | CC0-1.0, declared in `data/audio.json`; gated by `pnpm validate:audio` (the `engines` section) | `data/audio.json`, `engines`; the candidate script's docstring |
| `assets/audio/README.md` | Audio rules | Project text | None | No | ARR, project original | none needed |

#### Fonts, decoder and service worker

| Files | What it is | Made from | Tool | AI-generated | Rights | Record |
|---|---|---|---|---|---|---|
| `assets/fonts/barlow-latin-{400,600}.woff2`<br>`assets/fonts/OFL-Barlow.txt` | Barlow, latin subset, and its licence | The Barlow Project Authors (github.com/jpt/barlow); latin subset self-hosted on 2026-08-06, download source not recorded; its outlines and advances match Google Fonts' build (`google/fonts` `ofl/barlow`, version 1.408) on every code point it maps (checked 2026-11-16, GH-1407) | woff2 subset | No | SIL OFL 1.1; text beside the file; on the credits screen | `packages/app/src/credits-data.ts` |
| `assets/fonts/big-shoulders-display-latin.woff2`<br>`assets/fonts/OFL-BigShouldersDisplay.txt` | Big Shoulders Display, latin subset, and its licence | The Big Shoulders Project Authors (github.com/xotypeco/big_shoulders); latin subset self-hosted on 2026-08-06, download source not recorded; its outlines and advances match Google Fonts' build (`google/fonts` `ofl/bigshouldersdisplay`, version 2.002) on every code point it maps (checked 2026-11-16, GH-1407) | woff2 subset | No | SIL OFL 1.1; text beside the file; on the credits screen | `packages/app/src/credits-data.ts` |
| `assets/fonts/ibm-plex-mono-latin-{400,600}.woff2`<br>`assets/fonts/OFL-IBMPlexMono.txt` | IBM Plex Mono, latin subset, and its licence | IBM Corp. (Reserved Font Name 'Plex'); latin subset self-hosted on 2026-08-06, download source not recorded; its outlines and advances match Google Fonts' build (`google/fonts` `ofl/ibmplexmono`, version 2.3) on every code point it maps (checked 2026-11-16, GH-1407) | woff2 subset | No | SIL OFL 1.1; text beside the file; on the credits screen | `packages/app/src/credits-data.ts` |
| `assets/fonts/ibm-plex-mono-cyrillic-{400,600}.woff2` | IBM Plex Mono, Cyrillic subset (U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116), loaded by `unicode-range` beside the latin files; licence is `OFL-IBMPlexMono.txt` above | IBM Corp. (Reserved Font Name 'Plex'); subset on 2026-11-16 (GH-1407, ruling D6) from `IBMPlexMono-{Regular,SemiBold}.ttf` version 2.3, https://raw.githubusercontent.com/google/fonts/main/ofl/ibmplexmono/ (sha256 recorded in the tool, which refuses any other build or one whose Latin outlines differ from the shipped latin files) | `tools/fonts/build_cyrillic.py` (fontTools 4.68.0 pyftsubset, woff2) | No | SIL OFL 1.1, the same terms and the same subsetting as the latin files above (the Reserved Font Name question, if any, is theirs too); text beside the file; on the credits screen | `packages/app/src/credits-data.ts` |
| `assets/fonts/fira-sans-cyrillic-{400,600}.woff2`<br>`assets/fonts/OFL-FiraSans.txt` | Fira Sans, Cyrillic subset (U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116), served under the family name **Barlow** with the same `unicode-range` (the Cyrillic companion Barlow lacks) | Copyright 2012-2015 The Mozilla Foundation and Telefonica S.A.; subset on 2026-11-17 (GH-1407, the lead's ruling of 17 Nov, option B) from `FiraSans-{Regular,SemiBold}.ttf` version 4.203, https://raw.githubusercontent.com/google/fonts/main/ofl/firasans/ (sha256 pinned in the tool, which refuses any other build) | `tools/fonts/build_cyrillic.py` (fontTools 4.68.0 pyftsubset, woff2, unhinted); a companion maps nothing outside the Cyrillic range | No | SIL OFL 1.1; text beside the file (no Reserved Font Name is declared in it); on the credits screen | `packages/app/src/credits-data.ts` |
| `assets/fonts/oswald-cyrillic.woff2`<br>`assets/fonts/OFL-Oswald.txt` | Oswald (variable, wght 200-700), Cyrillic subset (same range), served under the family name **Big Shoulders Display** with the same `unicode-range` (the Cyrillic companion Big Shoulders lacks) | Copyright 2016 The Oswald Project Authors (https://github.com/googlefonts/OswaldFont); subset on 2026-11-17 (GH-1407, option B) from `Oswald[wght].ttf` version 4.103, https://raw.githubusercontent.com/google/fonts/main/ofl/oswald/ (sha256 pinned in the tool) | `tools/fonts/build_cyrillic.py` (fontTools 4.68.0 pyftsubset, woff2, unhinted); the variable axis is kept | No | SIL OFL 1.1; text beside the file (no Reserved Font Name is declared in it); on the credits screen | `packages/app/src/credits-data.ts` |
| `assets/draco/draco_decoder.wasm`<br>`assets/draco/draco_wasm_wrapper.js`<br>`assets/draco/README.md` | Draco mesh decoder (three.js bundle) | Vendored Google Draco decoder (wasm and wrapper), self-hosted on 2026-09-08; the README is three.js's own `examples/jsm/libs/draco` README | None (third-party binary) | No | Apache-2.0; the README links the licence and no copy of the text ships (item 8) | `assets/draco/README.md` |
| `assets/_headers` | Cloudflare static-asset headers (Content-Security-Policy and the rest) | Written for the project in the server-side security review (commit d78d900e, 13 Oct 2026) | Hand-written text | No | ARR, project original | the file's own header comment |
| `assets/sw.js` | Service worker | Written for the project | Hand-written JavaScript | No | ARR, project original | none needed |
| `assets/licenses/rapier-Apache-2.0.txt` | Licence text of Rapier (`@dimforge/rapier3d-deterministic-compat` 0.21.0, the ragdoll physics engine, GH-1223) | Apache License 2.0 text as distributed by Dimforge (github.com/dimforge/rapier.js, https://www.apache.org/licenses/LICENSE-2.0) | None (third-party licence text) | No | Apache-2.0; text kept beside the dependency it covers | `packages/render/package.json` |
| `assets/brand/google-g.svg` | Google's multicolour "G" mark for the Sign in / Sign up with Google buttons on the profile screen (GH-1075 G6) | Drawn from Google's published sign-in branding guidelines (the standard four-colour G), kept unaltered and drawn by an `<img>` so its fixed colours are not ours; the lead should compare it with Google's own download | Hand-copied SVG | No | Google's brand terms (https://developers.google.com/identity/branding-guidelines), NOT the project licence; named in `BRAND_MARKS` (`tools/validate_ui_palette.mjs`), the only file allowed in `assets/brand/` | `tools/validate_ui_palette.mjs` |

<!-- register:end -->

### How the register is checked

`python3 tools/check_provenance_register.py` (read-only; exit 1 on a problem)
reads the first cell of every register row and compares it with
`git ls-files art assets`. It reports a file with no row, a file with two
rows, a pattern that covers nothing, a Meshy task that the ledger and the
committed `task.json` files disagree about (in either direction), and an
`art/meshes` GLB with no Draco twin under `assets/meshes` or the reverse, and
the same between `art/meshes`' units (the root, `civilians/`, `vehicles/`) and
`assets/meshes-half` (GH-3179). On
26 Oct 2026: 1434 files, 466 patterns, 197 rows, no problems. (On 6 Oct it was
1091 files, 335 patterns, 153 rows; the 52 problems that had built up in
between are classified under "Drift found on 26 Oct 2026" below.)

It checks that a row exists. It cannot check that the row is true; that is
what the Record column is for.

It runs in CI as a step of the `gates` job (26 Oct 2026, GH-185 follow-up), so
every art PR adds its row. Nothing ran it between 6 and 26 Oct and 52 problems
accumulated: the cost of the policy is one table row per asset, and the cost of
not having it was this drift. Write the first cell with full paths -- a bare
file name in backticks is read as nothing.

Drift found on 26 Oct 2026, and what was done (coverage only; no licence cell
was changed):

| Class | Count | Files | Fix |
|---|---|---|---|
| Missing row, asset added after 6 Oct | 39 | the grenadier GLB and blend (GH-709 P3), the strike-jet GLB and blend (GH-748), the two wounded GLBs and blends (GH-707 P2), the grenade-launcher and `kdf_carbine` parts (4 files), `assets/_headers`, the two flipbook atlases, the 24 engine-loop files (GH-35) | A row each, with the origin from the commit, the exporter's docstring or the prose section further down |
| Row names bare file names, so the checker saw nothing | 11 | the `mortar_crew`, `at_nlos_team` and `rws` part rows (the `.blend`, `.json`, `.jpg`, `rws_30.glb` and `slot_*.png` beside the GLB) | The first cell now gives each file as a full path |
| Row for a deleted file | 2 | the two Tel Marum briefing videos, removed 11 Oct (item 4) | The row stays as the record, its first cell no longer names a path |
| Origin that could not be established | 0 | | none; no new open item |

The E6 swarm drone and Remetz GLBs, the Shiryonan Tzav and the GH-782 sound
effects already had rows (and the sound effects their 25 Oct clearance); this
pass did not touch them.

Falsified before being trusted (2026-10-06, each time by building the failing
input and running it, then putting it back):

| Input | Result |
|---|---|
| the `fence` row deleted | `NO ROW` for `fence.glb` and `fence_wreck.glb`, exit 1 |
| `assets/audio/zz_throwaway.ogg` added to the index | `NO ROW`, exit 1 |
| a second row given `art/meshes/props/*.glb` | `TWO ROWS` for seven files, exit 1 |
| a row given `art/meshes/buildings/mosque.glb` | `COVERS NOTHING`, exit 1 |
| one ledger line deleted, its `task.json` kept | `LEDGER`, exit 1 |
| one ledger line added with no `task.json` | `LEDGER`, exit 1 |
| `art/meshes/props/rebar.glb`, then its `assets/meshes` twin, dropped from the index | `MIRROR` both ways, exit 1 |
| the start marker removed, or the register emptied | refuses with a message, exit 1 |
| every file cell moved to the second column | hundreds of `NO ROW`, exit 1 |

And eight one-line mutations of the script, each run against an input that
tells it apart from the original: `*` crossing directories (`TWO ROWS` appears on the
unmutated register), uncovered files never reported, doubled rows never
reported, dead patterns not counted, ledger and mirror problems not counted,
`**/` required to match a directory (the twenty-one top-level meshes lose their
`assets/meshes` rows), brace expansion switched off. Seven are caught. The
eighth survives: dropping only the line that *prints* a dead pattern leaves
the count, so the gate still fails and only its message is lost.

---

## The three mechanisms, one of which does not exist

| Assets | Provenance record | Enforced by |
|---|---|---|
| **Audio** (`assets/audio/`) | `license` + `source` per clip in `data/audio.json` | `tools/validate_audio.py` — rejects any clip whose licence does not permit redistribution, any missing `source`, any undeclared file |
| **Sprites** (`assets/sprites/`) | `credit` in each set's `manifest.json`, written by its `render_*.py` | nothing — the field is conventional, not checked |
| **Meshes** (`art/meshes/`) | **none** | **nothing** |

> **2026-10-06:** the Sprites row is history (the sheets were deleted in A3.3, #374), and
> the Meshes row is half out of date. Every mesh now has a row in the register above and
> every Meshy task since 2026-09-30 is in `art/meshy/ledger.jsonl`; what is still missing is
> a per-GLB `credit` field that `validate_mesh_assets.py` could gate on.

`tools/validate_mesh_assets.py` checks palette, silhouette and completeness. It
does not look at provenance, because there is no provenance to look at.

**38 mesh GLBs ship with no recorded origin**, ten of them AI-generated.
*[2026-10-06: 131 GLBs ship, all in the register, 130 of them Meshy-derived. This count is the
state of 2026-08-30.]*

---

## Sprites: 41 sets, all with recorded rights

*[2026-10-06: historical. `assets/sprites/` was deleted in A3.3 (#374); this section stays
because it records how the rights questions were closed. The Status section above has the
current state.]*

**Resolved 2026-09-25, the day the repository went public.** Until then five
sets carried no usable rights record. Four were replaced and one now carries its
full credit:

| Set | Was | Now |
|---|---|---|
| `TNK_HULL`, `TNK_TURR` | rendered from a 2013 BlendSwap Tiger tank (`tiger_tank_rigged.blend`); **no credit recorded anywhere**, source never in git | **re-rendered** from `art/meshes/vehicles/mbt_lavi.glb` by `tools/render_vehicle_glb.py` |
| `JEEP_HULL` | rendered from `art/src/jeep_shoded.blend`, a model downloaded with no licence, readme or attribution; its manifest credit said as much; source never in git | **re-rendered** from `art/meshes/vehicles/jeep_shoded.glb` by `tools/render_vehicle_glb.py` |
| `NAMER_HULL`, `NAMER_TURR` | "VEHICLE IFV DMM08" by Mutte, CC BY 3.0 (BlendSwap #75225), credited on screen by author and id only | **kept**, with the full CC BY 3.0 credit on the credits screen (below) |

The two re-rendered sets come from the unit's **own shipped mesh**, whose
rights are recorded under "The supplied Meshy assets" below (AI-generated,
Meshy commercial plan, disclosed). Their GLB sources are committed, so unlike
the sheets they replace they can be re-rendered from a fresh clone. The sheet
FORMAT was reproduced exactly -- file names and layout (TNK_* are legacy
`f{NN}_000.png` with no clips and no wreck, JEEP_HULL is `idle_`/`wreck_`), 16
facings, 256 px cells, the median-vertex pivot, each sheet's `facingOffset`, and
`realMetres` (6.32, 4.8) -- so `main.ts`, the Pixi backend, `&nomesh`, the unit
icons and the tests needed no change. `scale` is re-derived by
`dimetric.unit_scale` (TNK 1.9643 -> 1.8421, JEEP 1.3977 -> 1.2749): the new
models fit tighter frames, and the vehicles still draw at their declared
length. The numbers were approved by the project lead before rendering. The
cropped unit icons `assets/ui/icons/units/TNK_HULL.png` and `JEEP_HULL.png`,
derived from the old frames, were rebuilt from the new ones.

The old TNK sheet turned out to be **one facing (22.5 deg) off** its own
`facingOffset`. Matched frame by frame by silhouette, old frame `f` lines up
with new frame `f+1`, while the jeep lines up at `f`. The hull's principal axis,
measured against each frame's projected heading, fits the old sheet best at
offset 4 (mean 10.0 deg, against 17.9 deg at the declared 5). The new sheet
follows the rig's measured convention instead (`dimetric.facing_offset`: +X
forward draws at offset 12), and it fits best at its declared 5. So a
`?renderer=pixi` or `&nomesh` Lavi is now drawn a facing closer to where it
drives. The jeep fits 0 both before and after.

Every sprite set now carries a `credit` in its manifest. The one attribution
the game owes is the Namer's, and `ui/credits.ts` carries it in the form CC BY
3.0 section 4 asks for: title, author, the licensor's URI for the work
(`http://www.blendswap.com/blends/view/75225`), the licence URI, and a line
saying the work was modified (rendered to sprites, recoloured to the palette).
`credits-data.test.ts` pins that credit against the licensor's own page,
`art/src/ifv_dmm08_LICENSE.html`.

### `art/src/soldier_kolos.fbx` -- removed 2026-09-25

A KolosStudios rigged soldier with no licence on record. The 2026-08-29 phase-D
audit also found that it **embeds a Synty POLYGON Military texture path**, which
makes it paid-pack material and not merely unknown. **It never shipped in the
game**: no sprite, mesh or build step read it (`tools/units/kit.py` only named
it as the dependency the code-authored kit had dropped, and every infantry
proportion is a constant in that file). It is gone from HEAD.

### History is kept

Every file replaced or removed above -- the old TNK_*/JEEP_HULL frames and
icons, `soldier_kolos.fbx`, and the render scripts that pointed at the
unrecorded sources (`render_tank.py`, `render_tiger.py`, `render_jeep.py`) --
**remains in git history from before 2026-09-25.** Rewriting history to purge
them was considered and declined: the project lead accepted keeping history
(25 Sep). This section records the fact. It is not an oversight.

The same holds for the two sets deleted from `packages/app/public/assets/sprites/` on
2026-10-06 (the Tiger tank frames and the contmike soldier frames, see Status above): they
remain in history from `339d1ada` and `810776469` (2026-08-03).

## The supplied Meshy assets

*[2026-10-06: this is the first ten. Many more were supplied the same way (buildings, civilians,
decor, the campaign board) and many were later replaced by `pnpm meshy` generations; the
register above has the complete current list. This table is kept as the record of the
first batch.]*

Ten, all AI-generated with Meshy, all disclosed per `CONTRIBUTING.md`:

| File | Draws as | Source `.blend` |
|---|---|---|
| `art/meshes/meshy_soldier.glb` | `inf_squad` (KDF infantry) | `art/blend/soldier/` |
| `art/meshes/sarim_rifles.glb` | `sarim_rifles` (enemy infantry) | `art/blend/Sarim irregular/` |
| `art/meshes/vehicles/mbt_lavi.glb` | `mbt_lavi` | `art/blend/tank/` |
| `art/meshes/vehicles/technical.glb` | `technical` | `art/blend/truck/` |
| `art/meshes/vehicles/ifv_namer.glb` | `ifv_namer` | `art/blend/namer/` |
| `art/meshes/vehicles/jeep_shoded.glb` | `jeep_shoded` | `art/blend/Shodeed jeep/` |
| `art/meshes/vehicles/heli_peten.glb` | `heli_peten` | `art/blend/AH-64 attack helicopter/` |
| `art/meshes/buildings/house.glb` + `_wreck` | the `house` structure | `art/blend/enemy building 1/` |
| `art/meshes/vfx/muzzle_flash.glb` | `fire_apfsds` hot core | `art/blend/Muzzle flush/` |
| `art/meshes/vfx/explosion_burst.glb` | `structure_collapse` | `art/blend/explosion burst /` |

`art/blend/` is **gitignored** (4.8 GB as of 2026-09-01, not the 465 MB this
line recorded until then — it grew roughly tenfold as assets were supplied;
**10.43 GB on 2026-10-14**, see outstanding item 4), so
none of their sources are in version
control. `ART_PIPELINE.md` §8 requires source alongside rendered output — "no
binary-only art" — for the practical reason that an asset without source cannot
be re-rendered when the rig or palette version bumps. Both
`tools/import_meshy_soldier.py` and the `export_meshy_*.py` scripts read those
sources, so a fresh clone can run none of them.

That rule is project policy rather than law, and a private repo can relax it
deliberately. It should be a decision, not an omission.

### Commercial rights

**Confirmed by the project lead on 2026-08-30: the Meshy plan used permits
commercial use.**

Recorded as his confirmation rather than as a verified fact — the terms live in
his Meshy account and nothing in this repository can check them. That is the
normal shape of a provenance record (the same way `data/audio.json` records a
`license` string it cannot independently prove), but it is worth one direct read
of the plan's own terms before a paid release, since "commercial use" and
"redistribution as part of a shipped binary" are occasionally separated.

With that settled, the four Meshy assets are clear to ship in a closed-source
commercial build, and the retirements below are unblocked.

> **2026-10-06: not settled for the record.** The lead's 2026-08-30 word was then the only
> evidence, and the plan name had not been supplied.
>
> **15 Nov 2026: settled (GH-933).** The lead confirmed the account was on a paid plan for
> every generation (about 29 Aug 2026 to now). Meshy's Terms of Service, Last Updated
> 19 Sep 2026, §3.2: customers on a paid plan own their Customer Output. "Clear to ship"
> above stands, with the §2.4 caveat in the next section.

### Meshy terms of 19 Sep 2026, and the §2.4 AI-identifier census (GH-933, 15 Nov 2026)

What the terms say about the shipped meshes (a reading of the text, not legal advice):

- **§3.2, paid plan:** the customer owns the Customer Output. With the lead's word of 15 Nov
  2026 (paid plan for every generation) this covers every shipped Meshy-derived model.
  The CC BY 4.0 credit in `art/ATTRIBUTION.md` stays as a courtesy.
- **§3.2, free plan** (not our case): Meshy owns the output and offers CC BY 4.0 with credit.
- **§2.4:** do not remove, alter, disable or tamper with machine-readable metadata, digital
  watermarks or other identifiers the Service includes to mark output as AI-generated.
- **§2.6(xi)** (no training of competing models): not our use. **§2.9:** Meshy may train on
  non-Enterprise inputs and outputs unless the user opts out via support@meshy.ai (optional,
  the lead's call). **§3.3:** anything posted to Meshy's Community page becomes CC0; do not
  post game assets there. **§3.6:** Meshy may name a customer in marketing unless told in
  writing.

**The census (read-only; nothing in the pipeline was changed).** Raw downloads were read from
the main checkout's `art/meshy/` and the backup `roaring-lions-art-backup/` (254 raw GLB
copies in all, one FBX/OBJ/USDZ/STL/MTL set per task, 237 PNGs, 231 `task.json`). For every raw GLB
the glTF JSON `asset`, node, mesh, material, image and scene `extras`, `extensionsUsed`, and
raw bytes (for `meshy`, `watermark`, `AI-generated`, `c2pa`, `xmpmeta`) were inspected; embedded
PNG/JPEG images were walked chunk by chunk (tEXt/iTXt/zTXt/eXIf, XMP, EXIF, COM); the 231
`task.json` were searched for `watermark`, `ai-generated`, `c2pa`, `synthid`, `provenance`.
Shipped counterparts: all 172 `assets/meshes/**/*.glb` and their 172 `art/meshes/**/*.glb`
sources on origin/main at the time of writing.

| Where | Identifier | Raw download | In `art/meshes/` (source GLB) | In `assets/meshes/` (shipped) |
|---|---|---|---|---|
| glTF `asset.generator` | `meshy-scene` | **Yes: 90 of the 254 raw GLB copies checked** (the text-to-3D previews, remeshes and parts: `drone-swarm`, `rws-50`, `roar-lion-relief`, `sandbag-post`, `inf-medic-squad`, `demo-squad-body`, ...) | **No** | **No** |
| glTF `asset.generator` | `libmeshy` | **Yes: 7** (the 27 Sep ground props: `satellite-dish`, `water-tank`, `rebar`, ...) | **No** | **No** |
| glTF `asset.generator` | `xpostprocessing` | Yes: 2 (a Meshy post-processing product; ambiguous as a Meshy mark) | No | No |
| glTF `asset.generator` | `Khronos glTF Blender I/O 4.3.47 / 4.4.55` (92), `pygltflib@v1.16.5` (50), `trimesh` (13) | Yes, on the refine, image-to-3D and part downloads; these name the exporter Meshy used, not Meshy or AI | Replaced by `Khronos glTF Blender I/O v5.2.39` | Replaced by `glTF-Transform v4.5.0 / v4.5.1` |
| `asset.copyright`, `asset.extras`, node/mesh/material/image/scene `extras`, `extensionsUsed` | none | **None in any raw GLB** | Ours only: `asset.copyright` "AI-generated (Meshy), disclosed per CONTRIBUTING.md" written by our exporters (`tools/export_mesh_building.py`, `export_mesh_vehicle.py`, ...), plus our `rl_*` extras | Same: our copyright string and extras survive the encode pass |
| Embedded texture metadata | PNG tEXt/iTXt/zTXt/eXIf, JPEG XMP/EXIF/COM, C2PA/JUMBF | **None** in the GLB textures, in 8 standalone PNG textures/thumbnails sampled across the batches, or in the OBJ/FBX/USDZ/STL/MTL exports | n/a | n/a |
| Visible watermark text/logo | | Thumbnails and textures were not inspected visually, only by metadata; pixel-domain (invisible) watermarks cannot be ruled out by a metadata read and were not tested | n/a | n/a |
| `task.json` fields | none beyond the API's request/response fields (`texture_urls`, `model_urls`, `remove_lighting`, `consumed_credits`, ...); no watermark or AI flag | None | n/a | n/a |

**Reading.** The one Meshy-specific, machine-readable identifier in the downloads is the glTF
`asset.generator` string `meshy-scene` (90 files; `libmeshy` in 7 more). It does not survive. Every
shipped mesh is re-exported through Blender (`bpy.ops.import_scene.gltf` then
`export_scene.gltf`, which writes its own `asset.generator`, in the `tools/units/import_meshy_*.py`,
`tools/export_mesh_*.py`, `tools/buildings/export_*.py`, `tools/terrain/export_meshy_*.py` and
`tools/drones/export_meshy_drones.py` scripts) and then through `pnpm encode:meshes`
(`tools/src/meshes/encode-meshes.ts`, gltf-transform with Draco), which stamps
`glTF-Transform v4.5.x`. The Blender importer discards the source generator string; the
encode pass overwrites it. Meshes that also go through the graft passes (`kit:meshes`, `hands:meshes`, `motion:meshes`)
are written by gltf-transform as well. No other Meshy identifier was found to strip: the downloads carry no
watermark, XMP, EXIF, C2PA or `extras`. What does ship is our own disclosure (`asset.copyright`
on 140 of the 172 shipped GLBs, the credits screen's `credits.ai.*` and `art/ATTRIBUTION.md`).

Whether a lost `asset.generator` string is a §2.4 breach is a reading of the clause, which says
"machine-readable metadata ... identifiers ... to identify that the Customer Output was
generated by AI". `meshy-scene` is a tool name that happens to say so, and Blender or glTF-Transform
re-exports a mesh into a new file; the clause is also written for the output as the Service
delivered it. **Still open (GH-1422): the tooling landed on 30 Nov 2026, no shipped file carries it yet.** The raw value is to be carried as
`asset.extras.rl_source_generator` (a list, one per distinct raw generator of the file's Meshy
sources) beside `asset.extras.rl_meshy_tasks`. `art/meshy/source-generators.json` records, per
Meshy-origin GLB (this register's answer: the AI cell says Yes and names Meshy, 151 files), its source
tasks and each one's raw `asset.generator`; `tools/meshy_identifier.py --update` proposes the entries
and reads the generators from the raw downloads, and a person sets `"verified": true`. `pnpm
identify:meshes` writes a verified entry into the JSON chunk of both twins (`art/meshes/` and
`assets/meshes/`) and touches no other byte, so no Blender re-export is needed; gltf-transform keeps
`asset.extras`, so encode and the graft passes carry it, and a Blender re-export drops it (re-run the
stamp after one). `tools/src/meshy_identifier.test.ts` is the gate: a verified file without the value
fails, a pending one may carry none, and the pending count is a ratchet. On 30 Nov 2026 all 151 are
pending: the raw downloads are on the Mac and the art backup, and 71 rows name their sources only in
prose. The lead should still decide whether to ask `support@meshy.ai` whether `asset.generator` is
what §2.4 means.

---

## The seven ground props (Meshy text-to-3D, remeshed)

Ground plan 2, Task 3b (2026-09-27, lead: "Use all 7"), replacing Task 3's
code-authored kit (`fcde4da0`). Generated as Meshy **text-to-3D, preview
mode** (geometry only — no refine/texture pass was run or needed, since the
prop mesh contract strips materials at export anyway), disclosed per
`CONTRIBUTING.md`. Task 3c (2026-09-27, same day, lead: "Use these")
replaced every one of the seven previews with a Meshy **remesh** of the
same source, after Task 3b's own `export_meshy_props.py` run (commit
`93bafd30`) shipped collapsed, over-decimated geometry:

| File | Preview task id | Remesh task id (shipped) | Prompt |
|---|---|---|---|
| `art/meshes/props/jersey_barrier.glb` | `01a0e3ad-5d4d-77ad-a85b-1d26511355ef` | `01a0e41c-3760-77eb-bd64-aa4ca9ae775c` | "a single low-poly game-ready concrete jersey road barrier..." |
| `art/meshes/props/water_tank.glb` | `01a0e3ae-8a5d-773f-8487-63b99507ed54` | `01a0e41d-3485-7710-a11d-dfd7290a9482` | "a single low-poly game-ready cylindrical rooftop water storage tank on a short metal stand..." |
| `art/meshes/props/satellite_dish.glb` | `01a0e3b0-b3bb-745d-92fb-28012a542500` | `01a0e41e-06df-77ce-ba7e-454fffe588fd` | "a single low-poly game-ready small satellite dish antenna mounted on a thin pole..." |
| `art/meshes/props/laundry_line.glb` | `01a0e3b2-8328-70f0-86d1-6cc8c278367e` | `01a0e41f-1be9-7430-b412-d1ee116821e0` | "a single low-poly game-ready laundry line: two wooden poles holding up a horizontal clothesline with a few hanging cloth garments..." |
| `art/meshes/props/tyre_pile.glb` | `01a0e3b8-7ac9-7304-b72f-6f82e3e7d547` | `01a0e41f-ed58-76f8-978b-075a35e5470f` | "a single low-poly game-ready small stack of old car tyres piled on top of each other..." |
| `art/meshes/props/rebar.glb` | `01a0e3ba-f609-76f5-9ce6-6002a21054f9` | `01a0e420-bc80-718a-b1c0-dba2ca8d88a5` | "a single low-poly game-ready broken concrete stub with several bent rusty rebar rods sticking up out of it..." |
| `art/meshes/props/wrecked_car.glb` | `01a0e3bc-885e-708d-b7ec-a15893a71e66` | `01a0e421-75ac-703e-9055-e1a401c5f92e` | "a single low-poly game-ready burnt-out wrecked small sedan car..." |

Both generated 2026-09-27, both approved by the project lead the same day;
the remesh is what is shipped. Every remesh arrived as one mesh with zero
materials/images/textures in the GLB itself (a `texture_0_normal.png` sits
alongside `model.glb` from the remesh job but is not referenced by it —
verified before the export script was updated) and, unlike the previews,
six of the seven arrive already at or under the prop contract's own
per-kind triangle cap (101-353 tris against caps of 120-400); only
`water_tank` (226 vs 220) and `tyre_pile` (272 vs 260) needed trimming.
`tools/terrain/export_meshy_props.py` then, per prop: aligned the
horizontal footprint to +X where the shape has a real long axis, decimated
only where over cap (a single direct `DECIMATE`/`COLLAPSE` pass at
`ratio = cap / before`, not `export_meshy_decor.py`'s heavier merge-by-
distance escalation, which is built for raw scans two to three orders of
magnitude denser than these remesh sources), re-scaled to a judged
real-world size, and stripped to zero materials with one `rl_role` per prop
from the closed `PROP_ROLES` vocabulary. Full prompts are in
`art/meshy/ledger.jsonl`.
*[2026-10-06: they are not. That ledger starts on 2026-09-30 and holds none of these fourteen
tasks; the ids above and the truncated prompts in this table are the whole record. Status item 9.]*

Full ledger entries and the fourteen downloaded `model.glb` sources (seven
previews, seven remeshes) live under `art/meshy/<name>-20260927-<task-id>/`,
**not committed** — same convention `export_meshy_decor.py`'s own `SRC_DIR`
and `export_meshy_camp.py`'s follow for every other Meshy source in this
tree (an untracked working directory; see "The supplied Meshy assets" above
for why sources generally are not kept in git here). The ledger and task
ids above are the provenance record.

---

## The A3.2 ramp set and the tunnel props (Meshy text-to-3D) -- GH-185, GH-227

Run 2026-09-30 on the lead's go (GH-185: "A3.2 ramp set approved for Meshy
now"), numbers table first (`docs/art/meshy-prompts-ramp.md`, commit
`004919c2`, before any spend). All eight generations are **AI-generated with
Meshy**, disclosed per `CONTRIBUTING.md`; every prompt is in the committed
`art/meshy/ledger.jsonl`, keyed by the ids below. **260 credits planned, 260
consumed** as Meshy reported them (`pnpm meshy -- spent`), against the
lead's cap of 295; every asset landed on its first preview, no re-roll.
`apc_kipod` and `apc_eitan` were not generated -- both already landed on
`art/b0a-meshy` (`67395cf0`, `123996c2`).

| File | Draws as | Preview task id | Refine task id (2k) | Remesh task id (shipped) | Size / tris |
|---|---|---|---|---|---|
| `art/meshes/buildings/concrete.glb` + `_wreck` | `concrete` | `01a0f2ec-7896-7074-8d8a-72b2f9aecb84` | `01a0f2ed-9020-7387-81b4-548a56793d07` | `01a0f2f0-8294-768e-abfa-826e41790eaa` (8,000) | 3.6 x 5.3 m plan, 9.0 m tall; 7,650 / 7,961 tris |
| `art/meshes/buildings/concrete.glb` + `_wreck` (strongpoint, 15 Oct) | `concrete` | `01a14049-9dab-75ef-a553-ef6bafcc6b36` (re-roll `01a1404e-4526-749b-b39d-b3cbf8815851`, not used) | `01a14051-66f3-7361-897c-edeccef04806` (8k) | `01a14054-1a3b-73c2-a80a-dfc2ab169ba8` (8,000) | 7.2 x 8.5 m plan, 8.1 m to the roof tower; 7,155 / 8,455 tris; prompt drafted by a Fable agent at high effort, `_coord/concrete-mock/meshy-prompt.md` |
| `art/meshes/buildings/shanty.glb` + `_wreck` | `shanty` | `01a0f2ec-809b-73f7-9bff-ea4c54fbd962` | `01a0f2ee-b802-70bf-8ca3-b0429bda18ff` | `01a0f2f1-e83f-73bc-8a3e-63f57aa2cc7b` (8,000) | 5.2 x 5.5 m, 4.2 m tall; 7,415 / 8,881 tris |
| `art/meshes/buildings/wall.glb` + `_wreck` | `wall` (per tile) | `01a0f2ec-88ce-71c7-9760-eb48f7666e8e` | `01a0f2ed-a3ea-7635-b5ea-b74f7908558a` | `01a0f2f0-8aad-7226-853f-a303523907c1` (3,000) | 3.0 x 0.6 m, 1.4 m tall; 3,087 / 2,479 tris |
| `art/meshes/buildings/camp.glb` + `_wreck` | `camp` | `01a0f2ec-90f9-77bc-a6ff-b94c581afd55` | `01a0f2ee-02f1-7003-b5fb-a42b51d2a546` | `01a0f2f0-ed6c-70a5-8006-0dfdf43fbb3e` (10,000) | 7.5 x 7.5 m, 3.9 m tall; 9,543 / 8,628 tris |
| `art/meshes/vehicles/dozer_d9.glb` | `dozer_d9` | `01a0f2f5-f6d6-736c-99cd-18b3ce9c8941` | `01a0f2f7-5b78-7680-8858-58c0c6811915` | `01a0f2fc-483b-7240-aaf6-83a2e652230b` (8,000) | 6.832 m (`D9_HULL` manifest) x 4.39 x 3.62 m; 7,901 tris |
| `art/meshes/vehicles/scout_shachaf.glb` | `scout_shachaf` | `01a0f2f5-fe36-7782-a377-67246cc7f8c5` | `01a0f2f7-193a-7547-9a83-e916293d9e51` | `01a0f2fc-508c-716d-b370-820ecd3229e6` (5,000) | 4.6 m (`SHACHAF_HULL` manifest) x 2.54 x 3.06 m; 5,076 tris incl. the kit RWS |
| `art/meshes/props/tunnel_mouth.glb` (+ `_collapsed`) | tunnel mouth (GH-227) | `01a0f30a-7298-75be-a4ae-64a250efc379` | -- (palette) | `01a0f314-6b95-741e-8848-5d5097c6e607` (400) | 2.4 x 1.47 x 1.46 m; 402 tris |
| `art/meshes/props/tunnel_vent.glb` (+ `_collapsed`) | tunnel vent (GH-227) | `01a0f30a-80b8-7402-aa3b-0ffa9b1dbd86` | -- (palette) | `01a0f314-73ed-70e4-9112-dd9692dc493b` (200) | 0.82 x 0.64 x 0.80 m; 207 tris |
| `art/meshes/props/spoil_heap.glb` | spoil heap (GH-227) | -- (built from primitives in Blender) | -- | -- | 1.6 x 1.6 x 0.5 m; 108 tris |

What Blender did to each (`tools/buildings/export_meshy_ramp.py`,
`tools/vehicles/export_meshy_ramp.py`, `tools/terrain/export_meshy_tunnel.py`):

- **The four buildings** ship their own 2k bake (`TEXTURED_BUILDING_TYPES` /
  `TEXTURED_BUILDING_EXEMPT`, pinned). Each remesh was turned so the openings
  face the camera half (the yaw chosen by dark-face area on Blender `+X`/`-Y`,
  printed for all four candidates), scaled on ONE declared axis, grounded and
  centred, and split into `wall` / `roof` / `glass` -- the openings on the
  camera half, so `building_facing.py` can judge the front: `concrete` reads
  directional 171 / 11 px (15.6x), `shanty` 840 / 0; `wall` and `camp` model
  no glass and are named unchecked, like `warehouse`. The **wreck** of each is
  `render_building.collapse()` on the textured mesh (the kit's own seed-free
  dice / punch / crush / spill), so the rubble carries the photograph -- no
  second generation. Three things the previews did not deliver as asked and
  Blender settled: the wall came back **1.5 m thick** and is thinned in Y
  alone to 0.6 m (every course on its long faces untouched); the shanty came
  back **6.9 m tall** at its 9 m plan and is scaled by HEIGHT to 4.2 m
  (5.2 x 5.5 m plan inside its 3-tile block) rather than by plan; the camp
  is cut to **7.5 m** across, the 2x2 every one of the six missions places it
  at plus a quarter-tile apron, where the shipped GLB it replaces was 15 m
  (`export_meshy_camp.py` assumed 5x5). The remesh dropped the camp's thin
  mast tip; the concrete's tank and the shanty's tank and crates survived.
- **`dozer_d9`** -- blade at the `-x` end of the remesh (vertical plate area
  1.02 against 0.59), turned to `+X`; tracks split as `hull_rubber` by the low
  outboard band (|y| > 0.36, z under 0.375 above the belly line, x within
  the track span -- the blade and push arms lie beyond it); scaled to the
  sprite manifest's 6.832 m. **The refine put a white five-point star on
  each hull flank** although the prompt asked for no markings; the exporter's
  `scrub_white` paints every near-white texel over from its olive
  neighbours (17,052 texels, 0.4 % of the bake, dilated 6 texels so the
  anti-aliased rim goes too) and flattens the same footprint in the normal
  and metallic-roughness bakes, which carried the star's relief -- a
  one-texel fill left a ghost star on the hull, measured before the
  dilation was added. No pivot, no weapon; `wreck-recipes.ts` keeps `tracked`.
- **`scout_shachaf`** -- nose measured at `-x` (roof profile low there, the
  raised cab at `+x`), turned to `+X`; two axles found from the contact
  patches at turned x +0.565 / -0.589; tyres `hull_rubber` (radius 0.255);
  scaled to 4.6 m. The remesh KEPT the sensor mast, rising from the centre of
  the roof ring; `turret_pivot` sits on that ring at (-0.99, 0.00, 2.21) m
  carrying `kit.rws` at (0.55, 0.45, 0.30) m with a 0.7 m barrel (the
  `cupola_mg`), the mast through it; `wreck-recipes.ts` gains `turretPivot`.
  Its bake came back a **saturated grass green** beside the D9's olive;
  `olive_shift` pulls the green band (56 % of the texels) toward olive in HSV
  (hue -22 deg, saturation x0.62, value x0.80). Both vehicles ship their bake
  (`TEXTURED_VEHICLE_TYPES` / `TEXTURED_VEHICLE_EXEMPT`, pinned); the
  Shachaf's RWS parts carry no material (`plate` added to its palette on
  both sides). `tools/vehicles/kit.py`'s `rws` barrel fix is B0a's hunk,
  applied verbatim so the two branches merge clean.
- **The tunnel pieces** are palette props under the prop contract, new kinds
  in `PROP_KINDS` / `PROP_TRI_CAPS` (both sides, pinned) and `PROP_MESHES`.
  The mouth came back as a timber-framed adit in a rock face rather than a
  sandbagged shaft head; it opens toward `+X` (the recessed back wall's
  faces point there) and is scaled to 2.4 m across, one role `rust`. The
  vent is scaled to 0.8 m tall and split by height into `metal` (pipe) over
  `rust` (earth ring). The two `_collapsed` twins are the same meshes
  slumped in Blender (height x0.45, hash-jittered slump); the spoil heap is
  a hash-jittered hemisphere from nothing. **Nothing in the renderer read a
  tunnel mesh before this**: `packages/render/src/three/tunnel-props.ts`
  stands them on the route's own points (`tunnelPointAt`, `tunnelVent`,
  `tnProgress`) under the trail's identification rule
  (`collapsedRouteLevel`), and `tunnel-props.test.ts` pins that rule --
  an unidentified route shows at most the spoil heap where anyone can see
  the dig head; the mouth and vent draw only at level 2; the collapsed twins
  only for a route that was identified when it died.

**Gates** (2026-09-30): `pnpm validate:meshes` passes -- 53 mesh units against
38 sprite units, 12 prop meshes contract-checked; `pnpm validate:assets`,
`pnpm test` (7,504), `pnpm typecheck`, `pnpm lint` all green. The mesh gate
prints no per-pair IoU on a pass; the nearest pairs were not measured
separately here.

**Sources.** `art/meshy/ledger.jsonl`, each task's `task.json`, the eight
shipped remesh `model.glb` files (six textured, 9-11 MB each; the two tunnel
remeshes under 40 KB) are committed with this set, as B0a's were; the
previews and refine folders (10-23 MB and 200+ MB per asset) stay untracked;
their task ids above are the record.

## Batch B0a units (Meshy text-to-3D, remeshed) -- GH-286

Style bible batch B0a (`docs/art/style-bible.md` section 6), run 2026-09-30 on
the lead's go (PR #290 rulings). All three are **AI-generated with Meshy**,
disclosed per `CONTRIBUTING.md`. Each prompt is the section 5 template filled
exactly as written in `docs/art/meshy-prompts-units.md` and sent verbatim; the
prompt text of every task is in the committed `art/meshy/ledger.jsonl`, keyed
by the ids below. 85 credits planned, 85 consumed as reported by Meshy
(`pnpm meshy -- spent`) for the three as planned; the lead's two same-day rulings
(the recon re-roll, 25, and the Kipod, 35) took the run to **145 spent, 145
consumed**. The remesh is what ships; each preview's only role was to be judged
and remeshed.

| File | Draws as | Preview task id | Refine task id | Remesh task id (shipped) | Real / drawn size |
|---|---|---|---|---|---|
| `art/meshes/vehicles/recon_drone.glb` | `recon_drone` (KDF recon quadcopter, **v2 -- the accepted re-roll**) | `01a0f292-52ff-715e-b359-57a5af7c3347` | -- (palette-painted) | `01a0f2aa-d9cc-7210-8289-3256750c1dec` (800 target, 785 + 96 guard-ring tris = 881 shipped) | 0.9 m across; **drawn 1.35 m**, `SIZE_CLASS["air"]` x1.5 baked into the GLB (lead, PR #290) |
| *(retired 2026-09-30, same day)* `recon_drone` v1 | -- | `01a0f268-0a89-7526-8e24-baaf0187f64b` | -- | `01a0f26b-176a-75a8-a73c-2b5cffb3a701` (797) | the first, consumer-style quadcopter; superseded by v2 above |
| `art/meshes/vehicles/apc_kipod.glb` | `apc_kipod` (KDF 6x6 screen carrier), replacing the kit hull -- the lead's follow-up after seeing the Eitan beside it | `01a0f2ac-f465-7172-aef7-0fcdb64f3f7a` | `01a0f2ae-970b-779d-9b4d-e55d2802ad95` (2k); **GH-943 L3 (3 Nov): `peel-host.ts` then `pnpm mark:meshes` (the team mark's boxes in the material extras, the flat metal-roughness map dropped and the normal map kept byte-identical; code only, 0 credits, no generative model), kit, wreck and damage re-run; source session `art/src/vehicles/apc_kipod_host.blend`, `save_carrier_blend.py`** | `01a0f2b4-c107-72f6-9e22-87fd1836afcf` (8,000 target, 8,052 shipped incl. the kit RWS) | 7.2 m long (`KIPOD_HULL` manifest), x1.0 |
| `art/meshes/vehicles/attack_drone.glb` | `attack_drone` (KDF loitering munition) | `01a0f26b-85b1-77c6-8b52-db4616992ff2` | -- (palette-painted) | `01a0f26d-a93b-758f-87a0-631462cd6617` (800 target, 706 shipped after the wing cut) | 1.05 m long; **drawn 1.575 m**, same x1.5 |
| `art/meshes/vehicles/apc_eitan.glb` | `apc_eitan` (KDF 8x8 APC), replacing the kit hull | `01a0f26e-3308-73bd-96b5-3cc85edcadfd` | `01a0f26f-63b4-77e3-88b8-cfc19c47b0d5` (2k); **GH-943 L3 (3 Nov): `peel-host.ts` then `pnpm mark:meshes` (the team mark's boxes in the material extras, the flat metal-roughness map dropped and the normal map kept byte-identical; code only, 0 credits, no generative model), kit, wreck and damage re-run; source session `art/src/vehicles/apc_eitan_host.blend`, `save_carrier_blend.py`** | `01a0f272-a1ff-72dd-b418-2d1f4c099595` (8,000 target, 7,961 shipped incl. the kit RWS) | 7.129 m long (`EITAN_HULL` manifest), x1.0 |

What Blender did to each, so the shipped file can be read against its source
(`tools/drones/export_meshy_drones.py`, `tools/vehicles/export_meshy_eitan.py`):

- **`recon_drone`** -- welded the remesh's UV-seam vertices (1,727 -> 424), turned
  the nose from -Y to +X, split by face-centroid geometry into `hull_hull`
  (body, arms, legs), `hull_metal` (rotors, motor tops, prop guards) and
  `hull_glass` (the camera ball). Zero materials. Nearest silhouettes at 64 px:
  `technical` mesh 0.384, `DRONE_LOITER` sprite 0.325, `attack_drone` 0.273.
  **The lead judged this v1 preview short on combat look and approved one
  re-roll (a military hexacopter, +25).** That preview came back as a
  four-arm quadcopter with no rotor guards (angular body, mast, gimballed
  ball, side rails and legs all present); the work stopped, and the lead
  then **accepted it as the quadcopter**: remeshed (5), fitted with the same
  numbers (x1.5, Rz as measured -- the preview's mast at y +0.36 and ball at
  y -0.19 put the nose at -Y), and given the guards Meshy left out as four
  flat 12-segment `metal` rings just outside the blade tips
  (`_recon_guards`, 24 tris each, keeping the file at 881 under the
  1,000 cap). The remesh dropped the mast, as it drops every whip. v2
  ships; v1's ids above are retired. v2 IoU: `attack_drone` 0.267,
  `DRONE_LOITER` sprite 0.331, `DRONE_ATTACK` sprite 0.201; nearest anything
  `yahalom_engineer` 0.308.
- **`apc_kipod`** -- same process as the Eitan, through the shared
  `tools/vehicles/export_meshy_apc.py` (the Eitan re-exported through it
  byte-identically when the code moved). Prompt and numbers table:
  `docs/art/meshy-prompts-units.md` section 6. The preview delivered six
  wheels on three evenly spaced axles, a tall boxy full-length compartment
  and a large empty roof ring (1.25 m across -- "small" did not land); its
  front-roof gun and whip antenna were dropped by the remesh itself, but two
  thin flank-mounted barrels survive in the bake on the left side and are
  left as they are (thin, hull-side, not a roof weapon). Blender: nose -X ->
  +X, scaled to `KIPOD_HULL`'s 7.2 m, tyres split as `hull_rubber` (axles at
  source x -0.614 / -0.027 / +0.506, radius 0.215), `turret_pivot` on the
  ring at (-1.24, 0.00, 3.45) m with `kit.rws` at `author_apc_kipod.py`'s
  own mount size. Footprint 7.2 x 3.72 m, 3.87 m tall with RWS. Nearest
  silhouettes: **`apc_eitan` 0.819** (the pair the lead asked about),
  `ifv_namer` 0.782, `rocket_battery` 0.725, `dozer_d9` 0.724.
- **`attack_drone`** -- the preview delivered the prompt's cylinder, nose pod and
  cross tail AND an unasked-for swept delta wing (the Sarim `loiter_drone`'s
  plan). Per the bible ("a wrong preview is fixed in Blender") the 35 wing
  faces were cut on the 734-tri remesh and the fuselage slit closed; nose
  turned from -X to +X; `hull_hull` (fuselage), `hull_metal` (nose pod, cross
  tail, propeller, skids), `hull_glass` (nose lens). Zero materials. Nearest
  silhouettes: `technical` mesh 0.437, `DRONE_RECON` sprite 0.343,
  `DRONE_LOITER` sprite 0.266.
- **`apc_eitan`** -- the first textured vehicle from the CLI pipeline, and the
  measurement the bible's section 4 was waiting on: **a remesh of a refined task
  keeps its texture** (the remesh arrived with one `BakedMaterial`, base colour
  2048 / normal 2048 / metallic-roughness 4096, re-baked onto fresh UVs), so no
  `retexture` fallback was needed. Blender collapsed a small cannon the preview
  put on the front deck (the prompt asked for no weapon), scaled to the sprite
  manifest's 7.129 m, turned the nose from -X to +X, split the eight tyres out
  as `hull_rubber` by axle-disc geometry, and placed `turret_pivot` on the
  measured roof ring at (-0.63, +0.40, 2.84) m carrying `tools/vehicles/kit.py`'s
  `rws` (whose barrel now runs along +x as its docstring says; it was built
  with `wheel()` and pointed sideways). Textures ship at 2048 through
  `textured.prepare_vehicle_textures`; the two RWS meshes carry no material.
  Nearest silhouettes: `ifv_namer` mesh 0.837, `apc_kipod` mesh 0.786,
  `rocket_battery` 0.764, `KIPOD_HULL` sprite 0.717. The bake carries a small
  stencil-like squiggle on the rear flank that reads as lettering at close
  zoom; it names nothing and is not a real marking, but it is there.

**Sources.** `art/meshy/ledger.jsonl`, each task's `task.json` and the three
shipped remesh `model.glb` files are committed with this batch (the 60 KB
drones and the 10.4 MB textured Eitan remesh). The previews (7-14 MB each) and
the Eitan refine directory (207 MB across five formats) stay untracked, like
every other Meshy download in this tree; their task ids above are the record.

---

## The decor trees (Meshy re-exports, `tools/terrain/export_meshy_decor.py`)

`art/meshes/decor/tree_{0,1,2}.glb` and `desert_tree_{0,1,2}.glb`, disclosed
per `CONTRIBUTING.md`. Both are re-exports of an **EARLIER** Meshy source than
the seven props above — generated before `art/meshy/ledger.jsonl` existed, so
neither carries a Meshy task id; this table records what the ledger and git
history do carry rather than inventing one.

| File | Draws as | Source | Notes |
|---|---|---|---|
| `art/meshes/decor/tree_0.glb` | olive grove (green-terrain maps) | `art/blend/terrain object/olive tree/` (source 1, `image-to-3d-texture` mode) | Decimated by triangle count (D8, `TREE_TARGET_TRIS` = 3000, was `TREE_TARGET_VERTS` = 3500); trunk/foliage split on raw Z height (`TREE_TRUNK_Z`), split BEFORE decimation so no vertex can cross the seam. Task id not recorded. |
| `art/meshes/decor/tree_1.glb` | olive grove | `art/blend/terrain object/olive tree/` (source 2, `0831112418`) | Same pipeline as `tree_0`. Task id not recorded. |
| `art/meshes/decor/tree_2.glb` | olive grove | `art/blend/terrain object/olive tree/` (source 2, same as `tree_1`) | A second export of `tree_1`'s own source — `TREE_SRC[1] is TREE_SRC[2]` literally, deterministic pipeline — so `tree_1.glb` and `tree_2.glb` are byte-identical (md5 `c9b22c2165d69da590c42f9cdab0e708`, both 826,504 bytes, verified 2026-09-07). Recorded rather than fixed: closing the gap is an olive-art judgement, out of scope here. Task id not recorded. |
| `art/meshes/decor/desert_tree_0.glb` | desert-terrain maps (non-`green`) | `art/blend/terrain object/` `Meshy_AI_shrub_desert_var1_..._spl_..._part-segmentation.blend` | Trunk half of the bush source that also supplies `bush_0` (hue-classified, `HUE_TRUNK_MAX` = 30deg), calibrated to `DESERT_TREE_TARGET_HEIGHT` (2.90). Foliage is a procedural **crown** (R-10), not Meshy geometry — generated in Blender from a hand-rolled hash, never `mathutils.noise` (nondeterministic per process in Blender 5.2), so two exports of the same crown are byte-identical. Task id not recorded. |
| `art/meshes/decor/desert_tree_1.glb` | desert-terrain maps | `art/blend/terrain object/` `Meshy_AI_shrub_desert_var3_..._spl_..._part-segmentation.blend` | Trunk half of the same `var3` source as `desert_tree_2` (`DESERT_TREE_SRC[1] is DESERT_TREE_SRC[2]`), same hue classification as `bush_2` (8 trunk objects vs `var1`'s 1); differs from `desert_tree_2` only by crown (8 clumps, 1.15-1.5 m band vs 5 clumps, 1.0-1.3 m). Task id not recorded. |
| `art/meshes/decor/desert_tree_2.glb` | desert-terrain maps | `art/blend/terrain object/` `Meshy_AI_shrub_desert_var3_..._spl_..._part-segmentation.blend` | Same source `.blend` as `desert_tree_1` (`var3`, untouched); not a byte-identical repeat because the crown's clump count/footprint band differs per variant. Task id not recorded. |

`var2` of the same bush source family is excluded from `desert_tree` on
purpose — it is a low, spreading ground shrub rather than a tree silhouette,
and stays distinct as `bush_1` instead (script docstring "DESERT TREE").
`art/blend/` is gitignored, as for every other Meshy source in this tree; see
"The supplied Meshy assets" above.

---

## The rain maps' trees -- oak, willow and lentisk (GH-3059), 2026-12-27

AI-generated, disclosed per `CONTRIBUTING.md`. Meshy **text-to-3D** previews through `pnpm meshy` on 28 Oct 2026 (GH-871's run: 85
credits, all five calls in `art/meshy/ledger.jsonl` with their prompts; no reference image, no texture). Two of the five are not in
any shipped file: the first willow (it came out weeping) and Meshy's own 600-triangle remesh of the lentisk (it fell apart). A second
willow preview on 27 Dec 2026 (`01a2b5aa-3cad-761d-a845-ed8d85039cdc`, 20 credits) gave two bare poles and is not used either.

`tools/terrain/fit_meshy_wet_trees.py` (Blender headless, 0 credits, the same bytes on every run) fits them. The crowns are not
Meshy's own leaves cut down. Leaf cards go to shreds at these counts. The crown is the Meshy model's leaf mass as one closed surface,
with leaf sprays, limbs and twigs added by our script. The oak trunks are Meshy's. A shrub is two or three such masses side by side.

The willow is built by our script; only the rough outline of its leaf lobes comes from the Meshy lentisk. A Meshy willow was tried
twice and not used.

| File(s) (`art/meshes/decor/`) | Preview task id (source) | heights | tris shipped |
|---|---|---|---|
| `oak_0` / `oak_2` | `01a183b9-28d1-76be-849f-fd923668f816` (meshy-6, 1,384,286 tris) | 5.0 / 3.4 m | 2,496 each |
| `oak_1` | `01a183bb-dcd2-729f-a13a-4624af6b2281` (meshy-6, 1,911,616 tris) | 4.2 m | 2,496 |
| `willow_0` / `willow_1` / `willow_2` | `01a183c0-404a-7532-9301-e23b3f740993` (the lobes' outline only) | 4.6 / 3.8 / 3.0 m | 2,496 / 2,496 / 2,402 |
| `shrub_0` / `shrub_1` / `shrub_2` | `01a183c0-404a-7532-9301-e23b3f740993` (meshy-6, 1,392,190 tris) | 1.0 / 0.9 / 0.8 m | 596 each |

Committed under `art/meshy/`: every task's `task.json` and `thumbnail.png`. The previews' `model.glb` files (23 to 33 MB each) are
not; they are kept in the art backup. The reference photographs were looked at only, never given to Meshy, traced or committed.

## The Sur highland biome -- the Lebanon cedar and the V2 ground (GH-322), 2026-10-01

Two assets for the `highland` terrain theme the eight Sur maps declare, both
approved by the lead on 1 Oct ("ground V2", "the Meshy cedar"). AI-generated,
disclosed per `CONTRIBUTING.md`.

**The cedar** -- Meshy **text-to-3D** through `pnpm meshy`, a preview plus one
remesh, **25 credits** (~$0.50), both tasks in `art/meshy/ledger.jsonl`, which
also records the prompt. No texture was requested: decor is a palette ramp
slice, zero materials by contract. `tools/terrain/fit_meshy_cedar.py` (Blender
5.2 headless, 0 credits, deterministic) splits the remesh into `trunk` /
`foliage` roles by geometry alone and writes three uniform scales of the one
base.

| File(s) (`art/meshes/decor/`) | Preview task id | Remesh task id (shipped source) | heights | tris shipped |
|---|---|---|---|---|
| `cedar_0` / `cedar_1` / `cedar_2` | `01a0f636-1df3-70c1-b014-5cd62fc58c7e` (meshy-6, lowpoly, 20,963 tris) | `01a0f63b-65fb-74f9-a672-098b61015362` (`--polycount 1500`) | 5.4 / 4.4 / 3.3 m | 1,523 each (250 trunk / 1,273 foliage faces) |

Committed under `art/meshy/`: the remesh folder's `model.glb` (the fit
script's only input) and both tasks' `task.json` and `thumbnail.png`. The
preview `model.glb` and the remesh's loose `texture_0_normal.png` are not, the
same convention as every batch above.

**The ground** -- `art/textures/highland_v2_tile.png` (shipped as
`assets/textures/highland_v2_tile.jpg` by `tools/textures/encode_ground_tiles.py`)
is authored by `tools/textures/author_highland_tile.py` from the SUPPLIED
`art/blend/terrain tiles /Meshy_AI_image_rock.png` (the image the lead fed to
Meshy; md5 `ccd28b05894a57bb5c9f8483981372ad`, gitignored with the rest of
`art/blend/`), never used before this. No Meshy call, 0 credits: a blurred-
luminance mask separates the limestone chips from the earth between them, the
chips are pulled to a warm neutral grey and the earth to terra rossa. Mean rgb
162.3 / 135.1 / 116.8, declared in `GROUND_ALBEDOS` and measured by
`tools/src/ground-albedo.test.ts`.

## The light terebinth (GH-3187), 2026-12-27

**Not shipped.** The lead chose the olive for Tel Marum, and the light terebinth left the repository with its value in the land
block: `art/meshes/decor/terebinth_0.glb`, its encoded copy and `art/src/terrain/highland/terebinth_0.blend`. This section stays
as the record of how it was made. Its script, `tools/terrain/fit_light_terebinth.py`, stays too: the olive's builder imports its
helpers, and it makes the tree again from December's source, which is still here.

AI-generated, disclosed per `CONTRIBUTING.md`. No Meshy call and no download for this file: 0 credits. Its source is December's
terebinth (`art/src/terrain/real/terebinth_r3.blend`, GH-2049 round 3, never shipped): Meshy image-to-3D
`01a25222-8573-7749-8ec3-cc4ddf93a0fb` from the Meshy image `01a25222-34cf-70bc-85c9-ecd4d2c06706`, 30 credits in December, both in
`art/meshy/ledger.jsonl` with their prompts. The raw download names itself `pygltflib@v1.16.5`; the shipped file carries that string.

`tools/terrain/fit_light_terebinth.py` (Blender headless, the same bytes on every run) makes the light tree. The trunk and limbs are
Meshy's, cut from 666 triangles to 278. The crown is not Meshy's leaves cut down: leaf cards go to shreds at this count. It is 24
closed clumps and one closed core, each placed and sized by our script from where December's leaves are, with 198 leaf sprays on top.
The three lowest clumps hang half a metre below the rest, so the fork and limbs show under the crown.
No texture: two roles, `trunk` and `foliage`, coloured by the theme.

| File (`art/meshes/decor/`) | Source task | height, crown | tris shipped |
|---|---|---|---|
| `terebinth_0` | `01a25222-8573-7749-8ec3-cc4ddf93a0fb` (meshy-6, 22,240 tris raw; 8,660 in the December finish) | 6.0 m, 3.46 x 3.72 m | 1,522 |

No decor family names it now, and no map draws it. The reference photographs for the species were
looked at only (GH-2049), never given to this script, traced or committed.

## The Tel Marum olive (GH-3187), 2026-12-27

Not AI-generated. `tools/terrain/build_olive.py` (Blender headless, the same bytes on every run) builds the whole tree from numbers in the
script: no model is imported, no Meshy call is made, nothing is downloaded. 0 credits.

The lead asked for it on GH-3187 in place of the light terebinth, which read as round, dense and too green on the map, and because today's
olive is torn up close. So: a trunk 1.23 m across at its flared, ribbed foot and 0.79 m below the fork, with four flutes that turn half
a circle as it climbs; it parts at 1.2 m into three thick limbs, with one short branch; four rounded leaf masses, three in an uneven ring
and one inside it to one side, their tops within 0.65 m of each other, from 2.3 m up; 40 leaf sprays (small closed eight-sided solids sunk
into the masses) step their outlines. Every piece is a closed surface, every limb and branch starts inside other wood, and every leaf lump
has wood ending inside it or grows into one that has (`tools/src/olive_art.test.ts` checks all three from the file). Four builds in the
day: flat pads on thin limbs (an acacia), one closed dome, three separate clusters (balls on sticks), and this one, the dome opened; the
manager's photographs (below) and rulings set the shape.
No texture: two roles, `trunk` and `foliage`, coloured by the theme.

| File (`art/meshes/decor/`) | Source | height, crown | tris shipped |
|---|---|---|---|
| `olive_0` | the script alone | 5.0 m, 5.00 x 4.81 m, leaves from 2.31 m up | 1,522 |

The decor family `old_olive` names it, and a map's `land.trees: "olive"` draws it; `tel_marum` carries the key. Today's olive
(`tree_{0,1,2}.glb`) and the terebinth files are unchanged. Reference photographs, links only (the manager
looked at them; nothing was downloaded, traced, given to the script or committed):
https://commons.wikimedia.org/wiki/File:An_ancient_Roman_olive_tree_in_Tel_Rumeida_in_the_city_of_Hebron,_Palestine.jpg ,
https://commons.wikimedia.org/wiki/File:An_olive_tree_on_the_Jericho_Mountains_in_Palestine.jpg ,
https://commons.wikimedia.org/w/index.php?search=old+olive+tree&title=Special%3AMediaSearch&type=image and
https://www.kkl-jnf.org/our_work/ecotourism/touring-holy-land/trees/olive/ .

---

## The Roar coin's lion relief (Meshy text-to-3D, GH-317), 2026-10-01

The lion on the Roar coin (`tools/roar_coin.py`, PR #331). The first build
extruded the shop mock's own SVG profile and read as a dinosaur; the lead chose
a sculpted relief on 1 Oct ("Option 2", budget about 30 credits, cap 60).
AI-generated with Meshy, disclosed per `CONTRIBUTING.md`. **One preview,
20 credits** (~$0.40), no refine, no remesh, no re-roll; the task and its
prompt are in `art/meshy/ledger.jsonl`.

| File | Draws as | Preview task id | Refine / remesh | Size / tris |
|---|---|---|---|---|
| `art/meshy/roar-lion-relief-20261001-01a0f804/model.glb` | the relief on `assets/ui/roar_coin/roar_coin_*.png` and `.svg` | `01a0f804-bc39-778e-acc9-2861fb68fa5e` (meshy-6, standard, 508,666 tris) | -- (palette; Blender decimates) | 33 mm across, 2.0 mm deep on the coin; 16,000 tris |

What Blender did (`tools/roar_coin.py`, headless 5.2, 0 credits,
deterministic): clipped the lion off its round plaque at the measured plane
(y 0.31, inside the plaque's ring), turned it face-up, scaled it to 33 mm on
its longer axis and 2.0 mm deep (the sculpt's 0.80-unit depth over a
1.9-unit plaque would have stood 14 mm off a 4 mm coin), seated it 0.12 mm
under the face, decimated it with the collapse modifier to 16,000 triangles,
and coloured it per face from height and radius alone: the high relief and
the inner disc `limestone.1`, the mane `terracotta.1`, the mouth and the
mane's deepest grooves `shadow.1`. The groove ink is what makes the mane read
at 24 and 48 px, where `terracotta.1` on the `terracotta.0` face is
tone-on-tone. The 16/24/48 SVGs are traced from an unlit ID render of the
same scene, not drawn by hand. The coin body, rim and sizes are unchanged.
The preview `model.glb` (9.1 MB) is committed because it is the script's
only input; there is no remesh to commit instead.

---

## Unit voices (ElevenLabs, supplied by the lead, 2026-09-29)

Four Hebrew voice lines in `assets/audio/voice/he/`, wired to `data/audio.json`
`voices.lines` (WP-AU1, engine in #253). Lead decision 29 Sep 2026: *"Add them
now."* There were five until 31 Dec 2026, when `he/common/ack_01a` was removed on the
lead's word (GH-1904): his own two recordings hold that slot now.

**The ElevenLabs commercial licence is NOT confirmed.** Decision D5 was
deferred by the lead on 29 Sep 2026 and he will settle it later. CLAUDE.md
requires explicit redistribution rights for audio "exactly as it does to art";
these files were added **knowingly without that confirmation**. Until D5 is
settled they must not ship in a commercial build, and if the plan turns out to
forbid commercial use or redistribution they are to be deleted (the manifest
entries are one block per key, and an empty `variants` list plays nothing).
The manifest records `source` as "commercial licence NOT yet confirmed" on every
variant so the fact travels with the data. AI-generated speech: disclosed in the
PR per CONTRIBUTING.md. The generating plan and date are not recorded.

**25 Oct 2026:** the lead's confirmation that his ElevenLabs plan is paid covered the fire-support sound effects (GH-782) only. These voice takes are unchanged: still unconfirmed, still left out of a commercial build.

**The commercial-build gate (polish pass F, the lead's ruling A3, 6 Oct 2026).**
Voices for the shipped game are recorded by the lead (Hebrew) and one native
Arabic actor; ElevenLabs is used only after a written licence yes. Until then
these takes stay in the repository and in the development build, and stay
OUT of any commercial build. They are not deleted. What enforces it:
`python3 tools/validate_audio.py --commercial` fails on every variant whose
`source` records an unconfirmed licence, and today it fails on exactly these
four (`tools/test_validate_audio_mix.py` pins the check). Since AU-10,
`python3 tools/validate_audio.py --commercial-manifest OUT` writes the
manifest the commercial build ships, with these four variants removed and
every key still declared (an empty `variants` list plays nothing), proves it
green against that gate, and prints the eight files the bundle must leave out;
the same test pins that on the shipped manifest. The commercial release step,
when there is one, ships that manifest and deletes those files from its
output. A written D5 yes replaces the `source` text with the plan and date,
and the gate goes green with no other change.

| File (`assets/audio/voice/`) | Slot | Source | Generated by | Commercial licence |
|---|---|---|---|---|
| `he/infantry/move_01a` | `he.infantry.move` | ElevenLabs, from `on my way kdf infentry.mp3` | the lead | NOT yet confirmed (D5 deferred 29 Sep) |
| `he/infantry/attack_01a` | `he.infantry.attack` | ElevenLabs, from `attack.mp3` | the lead | NOT yet confirmed (D5 deferred 29 Sep) |
| `he/infantry/death_01a` | `he.infantry.death` | ElevenLabs, from `inshouts2. .mp3` | the lead | NOT yet confirmed (D5 deferred 29 Sep) |
| `he/infantry/death_02a` | `he.infantry.death` | ElevenLabs, from `inshouts3 .mp3` | the lead | NOT yet confirmed (D5 deferred 29 Sep) |

Each is an `.ogg` plus an `.m4a` `alt`, made by `tools/voice_prep.py`: trimmed,
mono 44.1 kHz, -18 LUFS, true peak under -3 dBFS. Sources are git-ignored
(`.superpowers/voice-src/`).

**Excluded under D2 (military calls only):** `alláhuwakbar! .mp3`, a religious
exclamation, is not committed anywhere. **Also left out:** `אוחתי מועלימה .mp3`,
Arabic (*ukhti mu'allima*, "my sister is a teacher") in Hebrew letters, a
phrasebook sentence and not a military call.

The `text`, `translit` and `en` fields are placeholders
taken from the filenames: nobody has transcribed the audio. The mapping of the
`inshouts` pair and `attack` is inferred from filenames and needs
the lead's ear.

---


## Fire-support sound effects (ElevenLabs Sound Effects, supplied by the lead, 2026-10-24) -- GH-782

Twenty-six files in `assets/audio/{barrage_impact,strike_impact,jet_flyby,incoming_whistle,support}/`,
declared in `data/audio.json` (`sets.barrage_impact`, `sets.strike_impact`,
`sets.jet_flyby`, `sets.incoming_whistle`, `support_air.rotor`) and voiced by
`packages/render/src/support-voices.ts` and `audio.ts`.

**Where they came from.** The lead generated 14 takes with **ElevenLabs Sound
Effects** (48 kHz, 16-bit, stereo WAV, 29 MB): three mortar-round impacts, three
500 kg bomb impacts, four fighter-jet passes, two attack-helicopter loops and
two descending whistles. The WAVs are not committed.
`tools/support_audio_sources.json` records every input's filename, sha256 and role,
and `tools/prepare_support_audio.py --src=<dir>` refuses a file whose hash
differs, so the shipped clips regenerate byte for byte from the lead's files. A
backup of the inputs is kept outside the repository by the lead
(`~/dev/roaring-lions-art-backup/audio/support-gh782/`). Nothing is downloaded and
nothing is taken from a library.

**What was done to them**: downmix to mono as (L+R)/2, resample to 44.1 kHz,
trim, fade, level to the lead's approved heard targets, encode (OGG Vorbis q3
and AAC at 160 kb/s). One take was not used: `An_attack_helicopter_#4` carries a
sample at 0 dBFS. Every other take ships. No sound was added to them and none is
layered over them.

**Rights.** AI-generated: **Yes**, ElevenLabs Sound Effects. Declared
`LicenseRef-owned`, credit Ilan Pinto (the repository's precedent for ElevenLabs
output, the Hebrew voice lines). The lead's account is that his ElevenLabs plan
carries a commercial-use licence; the plan name and the date it was read are not
recorded, so each `source` also carried "commercial licence NOT yet confirmed" and
a commercial build left these files out exactly as it leaves out the voices.

**Cleared, 25 Oct 2026.** The lead confirmed in chat that these effects were
generated on a **paid** ElevenLabs plan. He did not name the tier, so what the
repository holds is his word, not a plan name or the terms. Each `source` in
`data/audio.json` (and `PROVENANCE` in `tools/prepare_support_audio.py`, which
writes it) now says "paid ElevenLabs plan (tier not named), confirmed by the
lead on 25 Oct 2026", and the unconfirmed wording is gone, so
`validate_audio.py --commercial` passes them and `--commercial-manifest` keeps
all 26 files. This covers the sound effects only; the older Hebrew voice takes
(`voice/he/**`) are a separate question, still unconfirmed and still left out.
`LicenseRef-owned` is allowed for these sets and the rotor block only: an
ordinary battle set that declares it is refused (`test_validate_audio_support.py`).
The credits screen says the fire-support effects are AI-generated
(`credits.ai.audio`, pinned by `credits-data.test.ts`), and no longer says they
are left out of a commercial release.

## Voice lines recorded by the lead (2026-10-09)

The lead recorded six Hebrew lines himself and supplied them as MP3 files in
the main checkout's `assets/audio/voice/he/raw/` (left untracked there; only
the encoded takes are committed). His own voice, so `LicenseRef-owned` with
`generator` "none (human voice)": no generative model and no licence question,
and they stay in a commercial build. Each was trimmed and normalised by
`tools/voice_prep.py` (mono 44.1 kHz, -18 LUFS, true peak under -3 dBFS, OGG
plus an M4A `alt`). The text was transcribed by the local Whisper (`medium` and
`large-v3-turbo`, Hebrew) and read against the filenames; every recorded line
plays unplaced, so it goes out through the walkie-talkie chain
(`packages/render/src/radio.ts`) like every other radio line.

| File (`assets/audio/voice/`) | Slot | From | Text | Meaning |
|---|---|---|---|---|
| `he/common/announce_mission_start_01a` | `mission_start` | `to the battle.mp3` (cut at 2.4 s, before a click) | הלאה, לקרב | "Onward, into battle." Words confirmed by the lead |
| `he/common/announce_objective_active_01a` | `objective_active` | `new mission.mp3` | משימה חדשה | "New mission." |
| `he/common/announce_objective_complete_01a` | `objective_complete` | `mission completed.mp3` | קודקוד, המשימה הושלמה בהצלחה | "Kodkod, mission accomplished." |
| `he/common/announce_reinforcements_01a` | `reinforcements` | `reinforcment.mp3` | קודקוד, אנחנו חייבים תגבורת | "Kodkod, we need reinforcements." A request, and a proword; the lead's ruling: use it as recorded |
| `he/common/announce_defeat_01a` | `defeat` (the outcome line) | `retreat.mp3` | לסגת | "Fall back." Shai's verdict at defeat, after the stinger's head |
| `he/infantry/attack_02a` | `he.infantry.attack` | `attack2.mp3` | אל האויב, בדילוגים | "To the enemy, by bounds." |

---

## The "Medic!" call (the lead's own voice, GH-753)

The wounded-and-rescue work (GH-707) shows a "Medic!" caption when one of the
viewer's own men goes down wounded, at most once per 8 s (`voices.announcements.events.medic`,
raised by `medicCallInputs` in `packages/app/src/voice/announce.ts`). GH-753 asks for the
voice. The lead first planned to generate it in ElevenLabs from the prompt sheet
`_coord/medic-voice/prompts.md` (three Hebrew takes `medic_he_01..03`, one English `medic_en_01`,
held, not wired: no faction speaks English); on **26 Oct 2026** he recorded the call himself instead.
One take shipped: `medic_he_01`, "חובש!" (chovesh), one shout, from `assets/audio/voice/he/raw/medic.mp3`
(1.49 s, mono, 44.1 kHz; the raw file stays untracked, its sha256 is in the variant's `source`).
**It is not AI-generated**: the project lead's own voice, all rights reserved (`LicenseRef-owned`,
credit Ilan Pinto), cleared for commercial use, so the commercial gate keeps it
(`validate_audio.py --commercial-manifest` strips only a source that says the licence is not
confirmed). `credits.ai.audio` needs no change: it already says some radio lines are recorded by him.

`voices.lines["he.common.announce_medic"]` holds the take and the announcement's `audio` names it
(the audio gate refuses a name with no take, and a take its event does not name).
`python3 tools/prepare_medic_voice.py --src=<dir> --own-recording` (or `--paid-plan` for ElevenLabs
takes; exactly one of the two, the lead's statement, else the script refuses and writes nothing)
checks the takes (not clipped, 0.25 to 2.0 s once trimmed), cuts and levels them with
`tools/voice_prep.py`, measures both shipped encodings, writes
`assets/audio/voice/he/common/announce_medic_0Na.{ogg,m4a}`, fills the variants and the
announcement's `audio`, records each input's sha256, and rewrites the register row and the status
line below. The recording date is `--generated=YYYY-MM-DD` or the input files' date. The older
ElevenLabs voice takes (item 2) are unaffected: still unconfirmed.

Status: **filled 2026-10-26**: 1 take(s), recorded 2026-10-26 by the project lead in his own voice (his word, `--own-recording`); not AI-generated, all rights reserved, cleared for a commercial build.

---

## Unit lines recorded by the lead (2026-12-29 and 2026-12-30, GH-1904)

Eight takes in the lead's own voice, so `LicenseRef-owned` with `generator` "none (human voice)": no
generative model, and they stay in a commercial build. Supplied as MP3; the raw files stay untracked and each
one's sha256 is in the variant's `source`. Every take was cut with ffmpeg, faded in 8 ms and out 60 ms, brought
to -18 LUFS and written as mono 44.1 kHz OGG with an M4A `alt`. The vehicle and engineer takes were lowered in
pitch at the same length, so that one voice reads as several men. The files hold the clean voice: the
walkie-talkie sound is added at playback (`packages/render/src/radio.ts`).

The lead picked the takes and approved the English captions word for word on 30 Dec 2026.

| File (`assets/audio/voice/he/`) | Slot | Text | Caption | Cut from the raw take | Pitch |
|---|---|---|---|---|---|
| `common/ack_02a` | `he.common.ack` | קיבלתי | "Got it." | 0.30 to 1.78 s | as spoken |
| `common/ack_03a` | `he.common.ack` | קיבלתי | "Got it." | 0.30 to 1.78 s | as spoken |
| `crew/jeep_01a` | `he.crew.jeep` | תן גז | "Step on it." | 0 to 2.12 s | x0.92 |
| `crew/attack_01a` | `he.crew.attack` | תותחן, מזהה מטרה | "Gunner, target identified." | 0.06 to 2.15 s | x0.92 |
| `crew/attack_02a` | `he.crew.attack` | רשאי אש | "Cleared to fire." | 0.42 to 1.64 s | x0.92 |
| `engineer/move_01a` | `he.engineer.move` | חבלנים בדרך | "Engineers on the way." | 0.38 to 1.77 s | x0.94 |
| `air/missile_01a` | `he.air.missile` | על המטרה, אש! | "On the target, fire!" | from 0.38 s, 1.75 s kept, 0.7 s of its pause removed | as spoken |
| `air/missile_02a` | `he.air.missile` | 2, 3, שגר | "Two, three, launch." | 0.08 to 2.42 s | as spoken |

`he.air.missile` is asked for as a helicopter's missile leaves the rail, on about one launch in three.
`he.crew.jeep` is asked for when jeeps alone are ordered to move; every other vehicle keeps `he.crew.move`, which
has no take yet. Both slots are declared for Arabic and are empty there.

---

## E5 part 2 -- the bought-only special forces (GH-181, 2026-09-30)

All three staged units have art; every file is **held** (`HELD_MESH_FILES`,
`packages/app/src/mesh-catalogue.ts`) until E5 Task 9 lands their unit JSON. Numbers
tables, prompts and the credit plan: `docs/art/meshy-prompts-e5.md`. Every spend is a
line in `art/meshy/ledger.jsonl`: **70 credits consumed** (Zikit preview 20 + refine 10
+ remesh 5 on 2026-09-30; Tzav preview 20 + refine 10 + remesh 5 on 2026-10-01, once the
key's limit was raised) against 70 planned and the 140 cap. AI-generated (Meshy) where it says so,
disclosed per `CONTRIBUTING.md`.

| File | Draws as (once landed) | Source | Notes |
|---|---|---|---|
| `art/meshes/vehicles/heli_peten_gunship.glb` | `heli_peten_gunship` (Peten Gunship, KDF air) | `art/meshes/vehicles/heli_peten.glb` re-opened by `tools/vehicles/export_meshy_apache_gunship.py` -- the supplied Meshy Peten's own export, so the same AI-generated source as `heli_peten` above, **0 credits** | Adds `stores_hull` (stub wings, pylons, two drop tanks), `stores_metal` (four rocket pods, mast and dome) and `sensor_glass` (nose ball), every one UV-pinned to the Peten's `base_color` bake (one material; `TEXTURED_VEHICLE_TYPES`). Rotor graph unchanged; wreck re-made by `pnpm wreck:meshes` (recipe `air` + `rotor_pivot`). **41,771 tris** live (Peten 41,031), 4.684 m drawn size as the Peten. IoU against `heli_peten` **0.653** at 64 px (limit 0.88), against the `APACHE_HULL` sprite 0.408. |
| `art/meshes/recon_zikit.glb` | `recon_zikit` (Shmamit Deep Recon Team, KDF) | Meshy text-to-3D preview `01a0f343-6390-741c-adee-20c9a3ec409e` (`--pose a-pose`), refine `01a0f344-3a27-7653-9d91-9e0db0ddef5b` (2k), remesh `01a0f346-7ff9-772a-aa3c-f0cae827210c` at 1,500 (arrived 1,541 with the bake); `art/meshy/recon-zikit-20260930-01a0f34{3,6}/` | **Textured** (`TEXTURED_INFANTRY_TYPES`): the remesh's base colour at 1024 JPEG q85 on `uniform`/`boot`/`face`. ONE figure cut into `rig.py` parts three times by `tools/units/import_meshy_zikit_team.py`: `zk_rifle` standing with the kit rifle level at the hand, `zk_radio` standing with a 0.9 m kit whip at 80 degrees over the pack, `zk_spot` kneeling behind a kit tripod scope on the `prop` bone. Corpses at 0.5, seam blobs at 6x2 (the two levers that hold three figures under the cap). **7,997 tris**, clips `idle, move, fire, down, wreck`, all `rig.py`'s own. Highest IoU: `mortar_team` 0.598 (mesh), `DRONE_RECON` 0.386 (sprite). No `rl_gait` yet: `pnpm gait:meshes` is scoped to `RIGGED_UNIT_MESHES`, so it runs at landing. |
| `art/meshes/vehicles/demo_tzav.glb` | `demo_tzav` (Shiryonan Demolition Carrier, KDF tracked engineering vehicle) | Meshy text-to-3D preview `01a0f5f2-08a8-734f-8348-a80f63b20b30`, refine `01a0f5f3-3cdf-71c8-9061-cd8698e04795` (2k), remesh `01a0f5f6-8e92-7148-834f-9bd3e136c31e` at 5,000 (arrived 4,888 faces with the bake); `art/meshy/demo-tzav-20261001-01a0f5f{2,6}/`; **35 credits** on 2026-10-01 (the 2026-09-30 attempt's two 402s charged nothing) | **Textured** (`TEXTURED_VEHICLE_TYPES`): the remesh's own `base_color` at 2048, normal and metallic-roughness kept at 2048, no bake fix (hue 86 / sat 0.41 / val 0.29 in the linear buffer, between the D9's 70/0.51/0.29 and the Eitan's 102/0.29/0.33). `tools/vehicles/export_meshy_tzav.py`: crate end measured at +X (no turn), tracks split as `hull_rubber` (2,088 faces, the outboard band |y| 0.27..0.41 below 0.375 of the belly), **8.5 m declared** over arm and crate (no sprite manifest yet; E6's `TZAV_HULL` must render from this GLB), x 4.15 x 4.02 m; `turret_pivot` with the Eitan-sized `kit.rws` on the measured cab roof at (-2.49, 0, 3.57) m. **4,940 tris** live; wreck by `pnpm wreck:meshes` (recipe `tracked` + `turret_pivot`, live-vs-wreck IoU 0.739). Highest IoU at 64 px: `apc_eitan` 0.838, `apc_kipod` 0.799, `ifv_namer` 0.792, `dozer_d9` 0.765 (mesh); `KIPOD_HULL` 0.749 (sprite); fill 22.3%. The remesh kept the two roof whips the prompt did not ask for; they are a few pixels at any zoom and were left. Held until E6. |

Measured on the way: the Zikit figure came back with its A-pose arms BENT, hands forward
(chord 78-81 degrees from vertical, tip x +0.32 against the shoulder's -0.07), which the
B0b importer's "within 0.05 H of the shoulder-to-hand chord" arm test does not see -- the
elbows stayed in the torso and only the hands hung. `import_meshy_zikit_team.py` widens
the chord radius so the test becomes "outboard of the arm-root ring", which is safe on
this figure because no pack face reaches that far out. The whip and the slung carbine
were left out of the prompt on purpose (B0a measured that a remesh drops every thin whip;
a slung gun on the base figure would arm all three men) and are kit geometry instead.

## Kitted vehicles (GH-238 plan 3, 2026-10-07)

An upgraded vehicle looks different: eight KDF vehicles (`mbt_lavi`, `ifv_namer`,
`apc_eitan`, `apc_kipod`, `jeep_shoded`, `scout_shachaf`, `dozer_d9`,
`heli_peten`) carry their kit as `kit_*` nodes in their one GLB.

- **`art/parts/kit/<id>.glb` (eight files).** Blender-built by
  `tools/vehicles/export_vehicle_kit.py` from `tools/vehicles/kit_parts.py` and
  `kit_vehicles.py`: bmesh primitives at real metres, to the positions and sizes
  of the lead-approved mock (`tools/vehicles/kit_blockout.py`). **Not
  AI-generated, 0 Meshy credits (K12).** Each part's UVs are pinned to a texel
  of the vehicle's own existing `base_color` bake, so the kit's colour is a
  texel of an already-disclosed Meshy asset (the rows above); no texture was
  added or changed.
- **The `kit_*` nodes in `art/meshes/vehicles/<id>.glb`** (the eight) **and their
  `assets/meshes/vehicles/<id>.glb` Draco mirrors.** Grafted from the sources by
  `pnpm kit:meshes` (gltf-transform), then `pnpm wreck:meshes` and
  `pnpm encode:meshes`. Each file's hull is unchanged: it is still the
  Meshy-derived asset of its register row, with the kit's parts added beside it,
  so the AI-generated column of those rows is unchanged. The eight rows carry a
  pointer here instead of a second row (the register check refuses two rows for
  one file).
- **`ui_kit_fitted`** is the bolt-on cue for a kit purchase; its row is in the
  audio register above (procedural, CC0).
- **`assets/ui/plates/units/kit/*.jpg` (eight) and its manifest.** Photographed
  in game by `pnpm plates:units --kit`, from the kitted GLBs: each vehicle at L3,
  every track at tier 3. The bay's no-WebGL2 fallback is their only reader.
- **`assets/ui/garage/closeups/*.jpg` (36) and its manifest.** Rendered by
  `pnpm closeups:garage` from the garage turntable's own camera, one per KDF
  vehicle or aircraft type and track. The 23 infantry-team close-ups (8 teams)
  were removed in WP-SC0 (GH-746, 1 Nov 2026): they showed the 8 Oct orange claws,
  and a team's track head draws the plain frame until its 2D card is approved.
- **Neither set is AI-generated.** Both photograph the game's own scene: the
  vehicles' existing, disclosed Meshy bakes (the rows above) with the
  Blender-built kit, and the existing infantry art. Their register rows sit
  beside the unit plates.

## A3.2 phase 2 -- the fleet olive, the shanty v2, the warm pass and the metal texel (GH-185), 2026-10-11

The lead's rulings on `docs/art/a32-phase1-plan.md` (approved 11 Oct), built on
`art/a32-consistency`; before/after sheets and their capture conditions in
`docs/art/a32-phase2/`. **40 credits planned, 40 consumed** (`pnpm meshy --
spent`): one preview + 8k refine (35) and one remesh (5), no re-roll.

| File | What changed | How | AI-generated | Credits |
|---|---|---|---|---|
| `art/meshes/buildings/shanty.glb` + `_wreck` (and `assets/meshes/` mirrors) | **Regenerated** as the corrugated lean-to the ramp prompt asked for (v1 shipped a hipped clay-tile roof): preview `01a12a27-6834-778e-9397-f320b1fb83f2` (meshy-6, negative prompt "clay tiles, terracotta, hipped roof, pitched roof, cottage, villa"), refine **8k** `01a12a29-049d-71fe-9546-11baf80073f4`, remesh `01a12a2d-4791-71e9-b554-252c1dcc3778` at 8,000 (arrived 7,157 faces); `art/meshy/shanty-20261011-01a12a27/` (+ `refine/`) and `-01a12a2d/` (task.json and thumbnails tracked; the 22 MB preview, the 8k refine and the 80 MB remesh source gitignored by path). `tools/buildings/export_meshy_ramp.py`: yaw 0 by the dark-opening rule (camera half 0.127 / hidden 0.105), scaled on HEIGHT to 4.0 m (5.80 x 4.71 m plan), `glass` 7 openings / 26 faces, wreck by `collapse()` (9,672 tris). **The refine painted the corrugated sheets terracotta** despite the prompt and the negative, and the remesh kept a shallow gable rather than a single pitch; per the bible neither is re-rolled: `RampSpec.roof_shift` pulls every texel under the top-band faces (4,016 faces above 0.6 of the height, 20.2 % of the bake) in hue 0-45 / sat > 0.25 to sat x0.30, value x0.70 -- a rust-brown sheet -- and the gable stays. Bake shipped at 2048 (base colour, normal, metallic-roughness), JPEG q85. 7,157 tris | Meshy CLI; Blender, `export_meshy_ramp.py` | Yes: Meshy | **40** |
| `art/meshes/vehicles/apc_eitan.glb` (+ mirror, `art/parts/kit/apc_eitan.glb`) | **Fleet olive**: `ApcSpec.band_shift` (`tools/vehicles/bake_fix.py`) moved every paint texel (sat > 0.22, hue 85-165; 53.5 % of the bake) by -31 deg, sat x1.43, value x1.06 -- measured over the paint band, Eitan hue 101.5 / sat 0.299 / val 0.341 -> **70.2 / 0.427 / 0.357** against the Kipod's 70.2 / 0.427 / 0.361 (`docs/art/a32-phase2/bake_probe.py`). Plus the metal texel (below). Re-exported from the committed remesh `01a0f272` through `export_meshy_apc.py`, then `export_vehicle_kit.py`, `pnpm kit:meshes`, `wreck:meshes`, `encode:meshes`. Geometry, UVs, 7,961 live tris unchanged | Blender, numpy | the bake is the B0a Meshy asset, re-toned; no new generation | 0 |
| `art/meshes/vehicles/dozer_d9.glb` (+ mirror, kit) | `band_shift` sat x0.85 over the olive band (72.1 % of the bake): paint sat 0.520 -> 0.444. Plus the metal texel | same | the ramp-set Meshy asset, re-toned | 0 |
| `art/meshes/vehicles/apc_kipod.glb`, `scout_shachaf.glb` (+ mirrors, kit) | **tone unchanged** (the Kipod is the fleet reference; the Shachaf's `olive_shift` stands); the metal texel only | same | unchanged Meshy assets | 0 |
| `art/meshes/vehicles/ifv_namer.glb` (+ mirror, kit) | the metal texel only, painted into the SHIPPED GLB's own three images by `tools/vehicles/patch_metal_glb.py` (byte-level, geometry accessors copied verbatim, images re-encoded JPEG q85 optimised: +97 KB) because its B8 v2 remesh source is not on disk in any checkout and is past Meshy's retention | numpy, PIL | unchanged Meshy asset | 0 |
| the five bakes above -- **the metal texel** | `bake_fix.paint_metal_patch`: a 32 x 32 `gunmetal.2` (#5C625F, the tone `rampForVehicleRole('metal')` lifts to) square with a 4-texel guard in the first 8-aligned hole of the UV atlas that no face maps to, neutral normal, metallic 1.0 / roughness 0.6 (Eitan at texel 1052,92; Kipod 956,60; D9 956,260; Shachaf 1692,188; Namer 180,84). `export_vehicle_kit.choose_tones` now pins SENSORS and FIREPOWER faces to it (`TONE metal source: the exporter's metal patch`, off target 0.0009-0.0028) where it printed the "third rule" DEVIATION (greyest paint) before; `dark` keeps the islands' 5th-percentile rule. 0 bytes of geometry, image dimensions unchanged, so **0 MiB on the GPU** | Blender, numpy | -- | 0 |
| `art/meshes/buildings/concrete.glb` + `_wreck`, `wall.glb` + `_wreck` (+ mirrors) | **Warm pass**: `RampSpec.colour_balance` multiplies every base-colour texel -- concrete (1.10, 1.00, 0.86): rendered hue 60 -> 42, sat 0.10 -> 0.27 beside the house's 35 / 0.22; wall (0.94, 0.92, 0.88): L 0.405 -> 0.372. Applied after the yaw choice, so the facing read is unchanged (concrete still directional). Re-exported from the committed remeshes | Blender, numpy | the ramp-set Meshy assets, re-toned | 0 |
| `assets/ui/portraits/units/{apc_eitan,apc_kipod,dozer_d9,scout_shachaf,ifv_namer}.png` (+ masters), `assets/ui/plates/units/` entries, `docs/art/sheets/kitted-vehicles/final/cells/` for the five | re-rendered / re-photographed from the files above | `render_unit_portraits.py`, `plates:units`, `kit:capture` | photographs of the assets above | 0 |
| `art/meshes/vfx/strike_jet.glb` (+ mirror), 24 Dec 2026 (GH-3173) | the base colour and the normal map at half size each way (2048 -> 1024, JPEG q95 4:4:4; the colour averaged in linear light). Metallic-roughness and geometry byte-identical; the `.blend` keeps the 2048 bake | `tools/vehicles/patch_metal_glb.py --half` | the asset above | 0 |
| `art/meshes/vehicles/{dozer_d9,scout_shachaf,veh_ambulance,spg_cluster,spg_long_range}.glb` (+ mirrors), 24 Dec 2026 (GH-3173) | the metallic-roughness picture only, a quarter of its size each way (2048 -> 512, 2560x2048 -> 640x512, PNG): it says two values, one all over and one in the metal patch. Base colour, normal map and geometry byte-identical | `tools/vehicles/patch_metal_glb.py --shrink-metallic` | the assets above | 0 |

Two exporter facts recorded with the pass. **Both Meshy vehicle exporters
read their real length from `export_mesh_vehicle.SPECS`' literal
`real_metres` now** (the Namer's 7.3 on its own `RampVehicleSpec`), because
the `assets/sprites/<SHEET>/manifest.json` they read went with the sheets in
WP-A3.3 and both were broken on `main` until this pass. And **the kit
pinning follows the bake**: a kit part's UVs point into the same image, so
the Eitan's armour panels took the new olive with the hull at graft time;
the kit was still re-exported for the metal texel.

## GH-66 field works -- the HESCO run, and two stops (Meshy text-to-3D), 2026-10-15

The lead approved 120 credits for three barriers (`t_wall`, `hesco`,
`sandbag_post`), with a ceiling of 180 and one preview re-roll per asset for a
real miss on the checklist. Prompts, negative prompts and the checklist were
drafted by a Fable agent at high effort; the T-wall was lowered to 3.0 m by the
lead before any spend. Every preview was judged on a four-yaw sheet before any
refine (`docs/art/sheets/gh66-field-works/previews-v1.jpg`, `-v2.jpg`). **140
credits consumed** (`pnpm meshy -- spent`): six previews (120), one 8k refine
(15), one remesh (5). All AI-generated with Meshy, disclosed per
`CONTRIBUTING.md`; every prompt is in `art/meshy/ledger.jsonl`.

| Asset | Preview v1 | Verdict | Preview v2 (re-roll) | Verdict | Refine (8k) | Remesh (shipped) |
|---|---|---|---|---|---|---|
| `hesco` | `01a13e6d-3d01-76e5-9db3-b3c79451bdc3` | fail: two rounded cells under a tall empty cage (items 3, 11) | `01a13e72-f5e5-7552-89c3-8028bfabf87f` | pass, with Blender fixes | `01a13e76-d0d1-7303-a8fb-41b4905df884` | `01a13e79-f297-7634-b07d-9204f8356612` (4,000) |
| `t_wall` | `01a13e6b-bee8-7089-b99c-abd72c124b6f` | fail: two thick square blocks, offset (items 3, 8) | `01a13e72-2d12-74c2-af26-def8857ef58f` | fail: a low bench-shaped slab, 0.32 height to length (item 3) | -- | -- |
| `sandbag_post` | `01a13e6f-4170-708b-bd53-92df41a85ba1` | fail: a roofed arch of bags (item 19) | `01a13e74-f2c3-7096-8749-3fc3e5716cf8` | fail: a closed O ring, 0.55 m tall (items 3, 18) | -- | -- |

The checklist's rule is that a second re-roll is a stop and a report, so the
T-wall and the sandbag post stopped there; neither ships, and the sandbag wall,
which was to be re-laid from the post's bags, did not start.

What Blender did to `hesco` (`tools/buildings/export_meshy_ramp.py`, spec
`hesco`), each step measured:

- **Scaled on length alone** to the tile's 3.0 m: 3.0 x 1.07 x **1.10 m**. The
  design asked 1.37 m tall; the preview's own proportion is a real 1 m-cell
  gabion, and stretching Z by 1.25 would have turned every square of the
  bake's grid into a rectangle.
- **The seams pinched** (`RampSpec.seams`): the remesh smoothed three cells into
  one straight box, and `pnpm validate:meshes` read it **0.882 IoU against
  `wall`** (limit 0.88). Pulling both long faces in 0.10 m and the top down
  0.12 m on a Gaussian at x = +-0.5 m makes three bulging cells, and the gate
  passes.
- **A wire cage synthesised** (`RampSpec.wire_cage`, 0.25 m spacing, 0.035 m
  wire, 1,248 tris, palette `metal`): the refine had its cage (see its
  thumbnail), the 4,000-tri remesh cannot keep a wire, and in game the run
  read as a dry-stone wall. The spacing is a read at zoom 1, not the real
  75 mm, which would be under a pixel and moire.
- **The bake desaturated** (`RampSpec.image_shift`, sat x 0.72 over hue
  0-70): the refine's orange-tan fill went terracotta under the scene sun
  beside the limestone wall.
- Shipped: 4,352 / 3,089 tris, 2048 base colour. The wreck is `collapse()`.

**The two stops, built in Blender instead (art/field-works-2).** The
coordinator's ruling under the lead's delegation: the T-wall and the sandbag
post from code at 0 credits, palette colour, maximum detail, and the sandbag
wall laid from the post's own bags. No AI-generated art in any of the three.

| File | Draws as | How | Tris (standing / wreck) |
|---|---|---|---|
| `t_wall.glb` + `_wreck` | `t_wall` (`T`) | two inverted-T precast sections per tile, 3.0 m, tapering stem, haunch and chamfers, four lifting loops, rust bleed, form-tie dimples; the wreck leaves one section leaning and the other snapped, its top lying face-down toward the camera | 840 / 996 |
| `sandbag_wall.glb` + `_wreck` | `sandbag_wall` (`g`) | seven courses of `kit.sandbag` pillows, stretcher and header, two deep below and one above, half bags at the butt; the wreck is two courses and a spill | 6,720 / 4,080 |
| `sandbag_post.glb` + `_wreck` | `sandbag_post` (`q`) | a horseshoe of the same bags turned so the closed front faces the camera corner, a firing aperture with a `glass` pane the facing gate judges, three loose bags; the wreck is the front breached and a spill | 8,402 / 4,440 |

Silhouette IoU on the gate's own renders (limit 0.88), highest pair each:
`sandbag_wall` vs `wall` 0.781 and vs `hesco` 0.701; `sandbag_post` vs
`militia_firing_position` 0.615; `t_wall` vs `sandbag_post` 0.596. Shape sheet
and in-game captures: `docs/art/sheets/gh66-field-works/`.

## GH-698 -- the UH-60 Yanshuf air-assault transport (Meshy text-to-3D), 2026-10-18

One unit, one preview, no re-roll: **35 credits consumed** against the 55 the lead
approved (preview 20, refine 2k 10, remesh 5). The art landed ahead of the unit: the GLB
is **held** (`HELD_MESH_FILES`) with no unit JSON, no catalogue entry and no place in the
sandbox force until Lane C's land/lift sim work (#698). Prompt and numbers:
`docs/art/meshy-prompts-units.md` section 27. AI-generated (Meshy), disclosed per
`CONTRIBUTING.md`.

| File | Draws as (once landed) | Source | Notes |
|---|---|---|---|
| `art/meshes/vehicles/heli_yanshuf.glb` | `heli_yanshuf` (UH-60 Yanshuf, KDF air transport) | Meshy text-to-3D preview `01a14f12-8290-75bd-8d7f-b1b29921a663` (meshy-6, 40,000 tri budget, with a negative prompt), refine `01a14f16-fd01-704f-a24e-d77d81573ca5` (2k), remesh `01a14f19-0f09-750b-a385-60fa13e3d301` at 40,000 (arrived 40,669 faces with the bake); `art/meshy/heli-yanshuf-20261018-01a14f1{2,6,9}/`, the remesh's `model.glb` tracked, the preview's and the refine's downloads and the loose textures not | **Textured** (`TEXTURED_VEHICLE_TYPES`): base colour, normal and metallic-roughness at 2048. `tools/vehicles/export_meshy_yanshuf.py`: nose read at -X from the end widths (1.224 against 0.727) and turned to +X; the rotor cut as the connected component (by vertex position: the remesh's UV seams split its vertices) above the blade-tip cut, 7,202 faces, hub at (+0.595, 0, +1.554) m, disc tilt 0.06 degrees, **4 blades**; `rotor_tilt -> rotor_pivot -> rotor_metal` as the Peten. **5.3 m declared** (the Peten's shipped 4.769 m x 1.114, the real UH-60/AH-64 ratio), 4.32 m of disc, 1.725 m tall. Bake left at hue 73.8 / sat 0.345 / val 0.288; `scrub_white` over the refine's painted stars (0.284% of texels). **40,669 tris** live; wreck by `pnpm wreck:meshes` (`air` + `rotor_pivot`), damage by `pnpm damage:meshes` (`snapRotor`, 2,108 faces copied). **Preview IoU against `heli_peten` 0.481** at 64 px through the gate's rig, measured before the refine was bought (limit 0.88). Portrait rendered (`assets/ui/portraits/units/heli_yanshuf.png`); no garage plate yet, since `plates:units` needs the unit to boot. |
| `art/meshes/inf_grenadier.glb` | `inf_grenadier` (Chomet Grenadier Squad, KDF; GH-709 phase 3, 22 Oct 2026) | Meshy text-to-3D preview `01a1631c-a103-7465-aaa9-5adcceb5a214` (meshy-6, `--pose a-pose`, the Opus prompt writer's grenadier prompt in `art/meshy/ledger.jsonl`), refine `01a1632a-5d0c-707e-80c0-3dd1ef6f3658` (2k), remesh `01a16330-5f76-71b5-981a-0f290d42aa57` at 1,500 (1,521 faces with the bake); `art/meshy/inf-grenadier-20261022-01a16330/model.glb` (the preview and refine keep only `task.json` and thumbnail, as the Yanshuf's did). **35 credits** (20 + 10 + 5; the 75 ceiling was not approached). | Meshy CLI; Blender, `tools/units/import_meshy_crew_team.py` (the inf_squad cut, with `R_ARM_BY_TEAM`/`ARM_REACH_Z_F` re-measured for this vest and the belt plane bisected), then the motion, gait and encode passes. The two grenadiers hold a revolving six-round 40 mm launcher, **authored in Blender, not generated** (`tools/units/export_grenade_launcher.py`, source `art/parts/grenade_launcher/grenade_launcher.blend`); the leader holds the shipped KDF carbine (Meshy, kdf_carbine remesh `01a10c6f`, task already disclosed on the Rifle Squad's row), re-cut from `inf_squad.glb`'s own bytes by `tools/units/export_kdf_carbine_part.py` because its 8k source is on no reachable disk. Idle, move and the deaths are `inf_squad`'s captures (`art/mocap/`), retargeted. **Disclosure required:** the body is AI-generated (Meshy) and must be disclosed in the PR description; the launcher is a project original. |

## GH-709 -- the Te'o Howitzer 155 mm SPG (Meshy text-to-3D) and the Lavi Ambush Tank (Blender, 0 credits), 2026-10-22

The Te'o: one preview, no re-roll, **35 credits consumed** (preview 20, refine 2k 10, remesh 5).
AI-generated (Meshy), disclosed per `CONTRIBUTING.md`. Prompt, settings and the silhouette
rationale: `docs/art/meshy-prompts-units.md` section 28.

| File | Draws as | Source | Notes |
|---|---|---|---|
| `art/meshes/vehicles/spg_long_range.glb` (and its Draco mirror `assets/meshes/vehicles/spg_long_range.glb`) | `spg_long_range` (Te'o Howitzer, KDF tracked SPG) | Meshy text-to-3D preview `01a162a9-b238-737a-9ecc-965b769b2e8d` (meshy-6, 40,000 tri budget, with a negative prompt), refine `01a162ad-12da-708a-9e88-56bb767049db` (2k), remesh `01a162af-5c10-744a-b6a1-03b9b61b85cd` at 40,000 (arrived 39,753 faces with the bake); `art/meshy/spg-long-range-20261022-01a162{a9,ad,af}/`, the remesh's `model.glb` tracked, the preview's and the refine's downloads and the loose textures not | **Textured** (`TEXTURED_VEHICLE_TYPES`): base colour, normal and metallic-roughness at 2048. `tools/vehicles/export_meshy_spg_long_range.py`: bow turned to +X, whip antenna collapsed; the barrel cut as every face within 0.125 source units of the fitted bore and forward of the trunnion, raised from 9.9 to **35.0 degrees**, the plain tube lengthened x2.0, a UV-pinned trunnion boss over the seam; the turret cut as a flood from its roof that stops at the deck; `hull_rubber` the track band; hull scaled to **6.8 m** declared (3.407 m wide, overall 8.6 m with gun and spades); two lowered rear spades built at full detail and joined into `hull_hull`. Cap faces and spades are UV-pinned to a flat gunmetal patch and a black well texel of the bake. Three painted markings scrubbed from the bake (428 ink texels, 1,405 painted over, 0.0335% of the atlas). **42,974 tris**; running gear by `pnpm running-gear:meshes` (12 spinning road wheels, 2 scrolling tracks), wreck by `pnpm wreck:meshes` (`tracked` + `turret_pivot`), damage by `pnpm damage:meshes` (thrown track, drooped gun; rubber copy simplified to ratio 0.21, 64,478 Draco / 350,302 raw bytes of the 65,536 / 524,288 cap). **IoU worst `mbt_lavi` 0.704** at 64 px (limit 0.88). |
| `art/meshes/vehicles/mbt_lavi_camo.glb` (and its Draco mirror `assets/meshes/vehicles/mbt_lavi_camo.glb`) | `mbt_lavi_camo` (Lavi Ambush Tank, KDF) | none (0 credits): the shipped `mbt_lavi.glb` (itself Meshy) | **Textured** (`TEXTURED_VEHICLE_TYPES`): `tools/vehicles/export_lavi_camo.py` imports the rescaled Lavi, divides it back to the 6.32 m frame, strips the kit (and with it the APS) and joins into the Lavi's four live nodes a lumpy draped net (hand-rolled fbm), 16 scrim loops and 59 foliage tufts, each face UV-pinned to one of three texels of the Lavi's own bake (sand, brown shade, gunmetal); then `pnpm rescale:meshes` x1.18, running gear (tracks), wreck (`tracked` + `turret_pivot`), damage (thrown track, drooped barrel; 135,955 raw / 18,780 Draco). **17,972 tris** (the Lavi's 8,346 plus 9,626). **IoU vs `mbt_lavi` 0.788** at 64 px (the lead's target <= 0.80; limit 0.88), `officer_armour` 0.525. |
| `art/meshes/vehicles/spg_cluster.glb` (and its Draco mirror `assets/meshes/vehicles/spg_cluster.glb`) | `spg_cluster` (Te'o Cluster Howitzer, KDF tracked SPG; GH-709 Phase 7) | none (0 credits): the shipped `spg_long_range.glb` (itself Meshy, above) | **Textured** (`TEXTURED_VEHICLE_TYPES`): `tools/vehicles/export_spg_cluster.py` imports the Te'o, strips its wreck, clips and running-gear tags, and re-lays `turret_metal` rigidly about the trunnion (read off the boss) from **35.00 to 50.00 degrees**, asserted before and after and re-measured on the exported bytes; the tube's last 0.25 m is replaced by a double-baffle box brake (0.62 x 0.40 x 0.30 m, 452 tris) UV-pinned to the tube's own bake; a rear-deck rack (x -2.62..-2.02, y +-1.00, z 2.39..2.79: twelve 0.80 m carrier cases in two banks, tube frame, two straps; 1,356 tris; no stencils or text) joined into `hull_hull`, frame on the Te'o's gunmetal patch and cases on its hull paint texel. **44,747 tris** (cap 46,000). Running gear by the Te'o's own recipe (shared constant), wreck `tracked` + `turret_pivot`, damage the Te'o's thrown track and broken gun (`breakX` 2.1 at 50 degrees; rubber copy simplified to ratio 0.18, 62,890 Draco / 341,054 raw bytes of the 65,536 / 524,288 cap). **IoU vs `spg_long_range` 0.711** at 64 px (the lead's target <= 0.80; limit 0.88), next `officer_armour` 0.695, `mbt_lavi` 0.560; wreck vs its own live 0.542. |

## GH-709 Phase 8 -- the Chadaf Recon Robot (Meshy text-to-3D), 2026-10-22

One preview, no re-roll, **35 credits consumed** (preview 20, refine 2k 10, remesh 5), of the
75 the lead approved. AI-generated (Meshy), disclosed per `CONTRIBUTING.md`. The prompt (by an
Opus agent at high effort) is in the ledger line for `01a16330`; the numbers and the build
method are `docs/superpowers/specs/2026-10-22-robot-dog-art.md` (approved). Like every
Meshy-imported rigged team, it has no `.blend` of record: the source is the tracked remesh plus
the importer, which rebuilds the GLB from it.

| File | Draws as | Source | Notes |
|---|---|---|---|
| `art/meshes/ugv_recon_dog.glb` (and its Draco mirror `assets/meshes/ugv_recon_dog.glb`) | `ugv_recon_dog` (Chadaf Recon Robot, KDF, a four-legged walker) | Meshy text-to-3D preview `01a16330-1af3-7501-bdc1-d514585c2a00`, refine `01a16331-cfd0-764f-98ee-8dd90b5c0baa` (2k), remesh `01a16333-952a-7477-99b8-47005fd32fbf` at 4,000; `art/meshy/ugv-recon-dog-20261022-01a1633{0,1,3}/`, the remesh's `model.glb` tracked, the preview's and the refine's downloads and the loose textures not | **Textured** (`textured-infantry.ts`). `tools/units/import_meshy_dog.py` orients and scales the remesh, finds hips, knees and feet by measurement, cuts it into rigid parts and binds each to `rig.py`'s dog topology (17 bones: `dog_root`, `dog_head`, four three-link legs, `dog_death_root` and its thrown leg). Clips `idle` (head pan), `move` (a trot on IK-planted foot paths, cycle 0.40 s), `down`, `wreck`, plus the motion pass's `pinned`. **4,985 tris** (3,923 living). Scaled 1.2x on 22 Oct (the lead; `rig.DOG_SCALE`): body 1.14 m long, body top 0.744 m, antenna tip 1.02 m. `rl_gait.move` stride 1.4960 m / 0.40 s, multiplier 1.043 at 3.9 m/s. Silhouette IoU worst 0.555 (`sandbag_wall`), fill 15.0% at 64 px. Portrait by `render_unit_portraits.py`; no garage plate yet. |
## GH-709 Phase 7 -- the Zaron Missile Team (Meshy launcher, reused KDF body), 2026-10-22

The lead approved the art spec on 22 Oct (Q1: Meshy makes ONLY the launcher; Q2: refine at
2k; Q3: three figures on the shipped KDF mortar crewman's body). **55 credits consumed**: a
first preview that was rejected (20), a second preview (20), the 2k refine (10) and the remesh
at 800 (5). AI-generated (Meshy), disclosed per `CONTRIBUTING.md`. Prompts and numbers:
`docs/art/meshy-prompts-units.md` section 29.

| File | Draws as | Source | Notes |
|---|---|---|---|
| `art/meshes/at_nlos_team.glb` (and its Draco mirror `assets/meshes/at_nlos_team.glb`) | `at_nlos_team` (Zaron Missile Team, KDF) | Body: Meshy text-to-3D preview `01a0f897-130a-7292-904b-e1c69d00549f`, refine `01a0f898-1301-72be-b851-7fa06623fb66`, remesh `01a0f89f-ca03-719d-b2c1-1439abe166d3` (B7, `mortar_team`'s), `art/meshy/mortar-team-20261001-01a0f89f/model.glb` now tracked (recovered from the `a31-b7` worktree, the only copy; its loose textures are not). Launcher: preview `01a16320-590e-7155-aa3b-23eb213b4f01` (meshy-6, with a negative prompt; `01a1631b-6516-76f9-87c1-737cd1309f63` was the rejected first preview, task and thumbnail kept as the record), refine `01a16323-2df0-726a-86d7-2b0d602f7dd4` (2k), remesh `01a16328-e0a2-75ea-a603-768a2ef5522a` at 800 (arrived 774) | **Textured** (`TEXTURED_INFANTRY_TYPES`): one 2048x1024 atlas, the crewman's bake left and the launcher's right. The crewman's two painted sleeve patches (a black disc with a yellow emblem on each upper arm) are painted the sleeve's olive (`PATCH_SCRUB`, 1,420 emblem texels, 8,892 patch texels plus a 2-texel edge). Three figures of a crew of four: the gunner and the loader kneel on D6 walkers, the leader stands with kit's rifle (the `kdf_carbine` Meshy part's remesh `01a10c6f` is on no disk any more, so the B7 No.3 method). Kit fire-control case (lid display at 100 degrees, grooved hand grips) and cable on `prop` with the launcher. The motion pass seats the gunner at the case (`crew-fire.ts`, seat `console`) and writes `fire` and `pinned`. **12,804 glTF tris**. Worst silhouette IoU **0.498** (`manpad_team`) at 64 px (limit 0.88, spec target 0.70). |

## GH-748 -- the air strike's fly-over jet (Meshy text-to-3D), 2026-10-22

Presentation only, **not a unit**: a fictional single-seat strike jet that crosses the map
when the player calls an air strike, moved by code (no clips, no `idle`, no `wreck`). One
preview, no re-roll: **35 credits consumed** against the 55 the lead approved on GH-748
(preview 20, refine 2k 10, remesh 5). Prompt, negative prompt and numbers:
`docs/art/meshy-prompts-strike-jet.md`. **Disclosure required: AI-generated (Meshy)**, to be
disclosed in the PR description per `CONTRIBUTING.md`. The GLB is held in
`HELD_MESH_FILES` until the barrage-fx runtime draws it.

| File | Draws as | Source | Notes |
|---|---|---|---|
| `art/meshes/vfx/strike_jet.glb` (and its Draco mirror `assets/meshes/vfx/strike_jet.glb`) | the air strike's fly-over jet (GH-748, barrage-fx); no unit id | Meshy text-to-3D preview `01a16471-cc98-7661-9529-ef31a1dbf1b4` (meshy-6, 30,000 tri budget, with a negative prompt forbidding markings and landing gear), refine `01a16474-014f-7769-8751-cadeadc5fcaf` (2k), remesh `01a16476-0ba2-7098-81b1-297eb7ac21b9` at 15,000 (arrived 14,830 faces with the bake); `art/meshy/strike-jet-20261022-01a1647{1,4,6}/`, the remesh's `model.glb` tracked, the preview's and the refine's downloads and the loose textures not | **Textured**: base colour, normal and metallic-roughness at 2048 (JPEG); metallic is 0 over the whole bake (measured), so nothing draws black without an environment map. `tools/vehicles/export_meshy_strike_jet.py`: **15 painted markings scrubbed** although both prompts forbade them (a grey roundel-like disc and a white stencil panel on the left flank, a "01" on the right flank, stencils and text on the nose and spine): 14,616 texels, 0.348% of the bake, each repainted from the nearest sample in a ring around it, normal and metallic-roughness with it. **Cut**: the landing gear Meshy put down (nose 524 faces, mains 1,186) and the three outboard stores and tip rail on each wing (3,054 faces); the inboard pair stays as the two bombs; 21 small open edges remain on the underside where pylons and gear legs met the skin. Nose read at -X (fins at the +X end, top z 0.284 against 0.059) and turned to +X. **Measured: 10.500 long x 7.500 span x 2.400 high GLB units** (3.5 x 2.5 x 0.8 tiles), origin at the plan centre, y = 0 at the lowest point (the bombs); scaled per axis to the lead's box, span at 0.853 and height at 0.930 of the length factor. **10,154 tris** (cap 15,000; no decimation). One node `hull_hull` (`rl_role` `hull`), no animations. Not gated: `art/meshes/vfx/` is skipped by `pnpm validate:meshes` (no palette, framing or silhouette check runs on it). |
| `art/src/aircraft/strike_jet.blend` | source of record for the GLB above | the export session of `export_meshy_strike_jet.py`, saved with the scrubbed bake packed | Regenerated by re-running the exporter from the tracked remesh. Same disclosure. |

## E6 chunk A1 -- the swarm drone (Meshy text-to-3D preview, refit in Blender), 2026-10-24

The Sarim `drone_swarm` (GH-274, WP-G-E6): ONE entity standing for twelve drones, enemy only.
This is a single member's mesh; until chunk B builds the instanced swarm an entity draws as
one drone. **Disclosure required: AI-generated (Meshy)**, to be disclosed in the PR description
per `CONTRIBUTING.md`. 25 credits consumed (preview 20, remesh 5) against the approved spend;
the CLI's ledger lines are in `art/meshy/ledger.jsonl`.

| File | Draws as | Source | Notes |
|---|---|---|---|
| `art/meshes/vehicles/drone_swarm.glb` (and its Draco mirror `assets/meshes/vehicles/drone_swarm.glb`) | `drone_swarm` (Drone Swarm, Sarim) | Meshy text-to-3D PREVIEW `01a16f7d-6a46-7561-ba91-482ca61d1ac3` (meshy-6, 30,000 requested, 699,224 faces arrived, one object in four loose parts), `art/meshy/drone-swarm-20261024-01a16f7d/model.glb`, **tracked** (12 MB) as the source. The remesh `01a16f80-7473-7028-ac14-f102d8baafb1` at 600 **collapsed** (the booms came back as shards, the bible §3 failure) and is **not used**: only its `task.json` and thumbnail are tracked, its `model.glb` and normal map are not | Palette-painted, zero materials. `tools/vehicles/export_meshy_swarm_drone.py`: skids dropped; leg cages, blades and ball-topped mast cut; the plate, knobs, battery clamp, claw, four booms and four motors refit as primitives at dimensions measured off the preview's faces (two decimation routes, planar plus collapse and a voxel solid cut by booleans, were built and rejected on renders); the bomb alone decimated from Meshy's faces (32,678 -> 200 tris); four procedural two-blade rotors at the measured hubs and radius; a six-sided whip a third of the mast. Real span **0.50 m**, shipped at x1.5 = **0.75 m** rotor tip to tip. Scene extras `rl_rotors` and `rl_bomb`. Wreck `air`; damage = the rotors droop and one is torn off and laid flat (`snapRotor`); the boom snap the brief asked for is not expressible without new pass code and is not done. |
| `art/src/vehicles/drone_swarm.blend` | source of record for the GLB above | the export session of `export_meshy_swarm_drone.py` | Regenerated by re-running the exporter from the tracked preview. Same disclosure. |

## E6 chunk A2 -- the Remetz Laser Carrier (Meshy 8k hull, beam turret built in Blender), 2026-10-25

The KDF `aa_remetz` (display name "Remetz Laser Carrier"; GH-274, WP-G-E6): a wheeled `aa` truck
carrying the game's first `directed_energy` beam. **Disclosure required: AI-generated (Meshy)**, to
be disclosed in the PR description per `CONTRIBUTING.md`. 40 credits consumed for the carrier
(preview 20, refine at 8k 15, remesh 5) against the approved spend; the CLI's ledger lines are in
`art/meshy/ledger.jsonl` under the name `aa_gachelet`, and the three download folders keep their
`aa-gachelet-*` names, because those are the CLI's own records. The id and every player-facing
string say "Remetz"; the earlier working name failed the rule-3 name screen and appears only in
those records.

**The turret is a Blender part on the textured Meshy hull.** The Meshy turret failed (the prompt's
squat octagonal beam turret with one round aperture came back as a small roof hatch box), so the
hatch box is cut away and the turret is built in code in `tools/vehicles/export_meshy_remetz.py`:
no Meshy call, no extra credit, palette-painted and carrying no material, drawn through
`VEHICLE_ROLE_PALETTE["aa_remetz"]` the way the Eitan's remote weapon station is.

| File | Draws as | Source | Notes |
|---|---|---|---|
| `art/meshes/vehicles/aa_remetz.glb` (and its Draco mirror `assets/meshes/vehicles/aa_remetz.glb`) | `aa_remetz` (Remetz Laser Carrier, KDF) | Meshy text-to-3D preview `01a16f82-1c48-7713-a22e-3654d3d95cb0` (meshy-6), refine `01a16f83-4a7f-75ed-be37-ee4bbbfc6553` (8k base colour), remesh `01a16f86-73a3-77a7-be4b-bdc749446789` at 8,000 (arrived 7,693 faces with the 8k bake kept); `art/meshy/aa-gachelet-20261024-01a16f86/model.glb` (65 MB) is the exporter's source and is **gitignored**, as the other 8k sources are: only the three `task.json` files and thumbnails are tracked | **Hull and tyres textured**: the remesh's own base colour, normal and metallic-roughness, shipped at 2048 (JPEG). Rotated 180 degrees (the source's nose is -X), scaled to 7.0 m long (7.6 m until the lead's GH-807 ruling, so the hull roof, 3.50 m, sits at the Eitan's height), ground at y = 0. The roof hatch box (an octagonal box with two handle ears) is flattened onto its flange (247 vertices dropped to 3.50 m), the remesh's one collapsed roof-antenna whip (a three-triangle needle, one vertex at 4.30 m) is dropped onto its mount at 3.87 m, the six tyres are split out as `hull_rubber` (2,457 faces), the windows are painted into the bake and are not split. **Turret, column and stack are generated geometry with no material** (`hull_metal`: an octagonal column on a bolted flange and a bent-able exhaust stack; `turret_hull`: the octagonal head 1.55 x 1.45 x 1.15 m with a stepped skirt, bevelled roof, two flank access panels, a rear hatch and a roof hatch; `turret_metal`: the thick armoured ring round the 0.45 m aperture, a roof sensor box and lens, flank cooling fins, panel bolts; `turret_glass`: the aperture disc), 1,924 triangles of the 9,617. `turret_pivot` carries `extras.rl_pivot = "turret"`; scene extras `rl_fire.muzzle` is the aperture centre, **turret-local**. Six wheels spin and the front axle steers; wreck `wheeled` with the turret thrown and the rear +Z tyre lost; damage = the aperture glass blown out, one left rear access panel swung 70 degrees, the exhaust stack bent 40 degrees aft (a new `bendMast` verb), the lost tyre. |
| `art/src/vehicles/aa_remetz.blend` | source of record for the GLB above | the export session of `export_meshy_remetz.py`, saved with the three 2048 images packed | Regenerated by re-running the exporter from the (gitignored) remesh. Same disclosure. |

## GH-238 kit leftovers -- slat LOD, the Peten's kit, dielectric metal patch, 2026-10-12

No generation, **0 credits**. Everything here is code over the existing, already-disclosed
Meshy bakes and Blender-built kit parts.

| File | What changed | How | AI-generated | Credits |
|---|---|---|---|---|
| `art/meshes/vehicles/{apc_eitan,apc_kipod,dozer_d9,scout_shachaf,ifv_namer}.glb` (+ `assets/meshes/` mirrors) | The A3.2 metal patch's 32x32 block in `metallic_roughness` repainted to metallic 0 / roughness 0.6 (it was metallic 1.0 and drew near-black in game, which has no environment map). `base_color` and `normal` copied byte for byte; `metallic_roughness` re-encoded JPEG q85 once more | `python3 tools/vehicles/patch_metal_glb.py --metallic-only <glb>` (the block found by its gunmetal.2 colour off every live face), then `pnpm kit:meshes`, `wreck:meshes`, `encode:meshes` | the bakes are the existing Meshy assets; no new generation | 0 |
| `art/parts/kit/*.glb` (all eight) and the `kit_*` nodes grafted from them | Every slat panel's bars split into `_near` (the real 30 mm bars at 120 mm, unchanged) and `_far` (every other bar, 2.58x as tall) LOD nodes; the Peten's camera-facing parts enlarged (cockpit plates, sponsons, nose turret, warning heads, pods, boom ball) and its metal pinned to its bake's flat texel nearest gunmetal.2; the five patch bakes' metal re-pinned (same patch) | Blender, `tools/vehicles/export_vehicle_kit.py` (`kit_parts.slat_panel`, `kit_vehicles.parts_heli_peten`) | no: Blender-built parts, pinned to the existing disclosed bakes | 0 |

## What closing the source changes

- **Code (MIT until 2026-09-18, then PolyForm Noncommercial 1.0.0 with `CLA.md`; effectively sole-authored)** — 747 of ~753 commits are the
  project lead's, the rest a bot. No contributor's permission is needed. MIT is
  an offer made to others; copyright is retained. Closing it is straightforward.
- **Art currently declared CC BY-SA 4.0** (`ART_PIPELINE.md` §8) — the repo has
  been **public since 2026-08-04**, and Creative Commons licences are
  irrevocable for copies already obtained. Going forward the declaration can
  change; what has already been distributed under it stays licensed. At a few
  weeks on an unreleased project the practical exposure is minimal, but the
  declaration should be changed **before** the repo goes private, not after.
- **Steam** requires disclosure of AI-generated content at submission, plus
  confirmation of rights to everything shipped. *[2026-10-06: not four. 130 of 131 meshes,
  the music, the voices and the portraits are AI-generated, and 22 files have no recorded
  origin: Status items 4, 5 and 7.]* Four assets are AI-generated, so
  that is a form field to complete rather than a judgement call — which is
  itself a reason to have this written down rather than reconstructed later.

---

## The gap, and the fix

Audio has a CI gate that rejects an unlicensed clip. Sprites have a convention
with no gate. Meshes have neither.

That asymmetry is why `JEEP_HULL` shipped for weeks with a credit string that
declared its own licence unknown, and nothing objected (resolved 2026-09-25, above), and why 33 meshes have no origin recorded at
all. A human noticed; no check did.

**Recommended:** give `art/meshes/**` the same `credit` record sprites already
carry, written by the export script the way `render_*.py` writes a sprite
manifest, and extend `tools/validate_mesh_assets.py` to reject a mesh without
one — matching what `validate_audio.py` already does for clips. Provenance that
depends on someone remembering is provenance that eventually fails.

---

## Outstanding, in order

1. **Record credits for the 33 meshes and gate on them** (above). Now that the
   Meshy terms are settled, every mesh has an answer to record — which is the
   cheapest moment to start requiring one.
   *[2026-10-06: the recording is done, as register rows rather than a per-GLB field, and
   `tools/check_provenance_register.py` reports a file with no row. The gate is not done: it is
   not in CI, and the Meshy terms are not in fact settled (Status item 1).
   Update, 26 Oct 2026: it is in CI now, as a step of the `gates` job.]*
2. ~~**Retire the three superseded sprite sets**~~ -- **resolved 2026-09-25**,
   by a different route than the one this item proposed. Retiring the sets would
   have blanked `mbt_lavi`, `ifv_namer` and `jeep_shoded` on `?renderer=pixi` and
   `&nomesh`, so the tank and jeep sets were instead **re-rendered from their own
   Meshy GLBs** in the same format, and the Namer set was kept with its full CC BY
   credit on screen (see "Sprites" above). The Namer is therefore still the
   project's one permanent attribution obligation; `render_namer.py` and
   `art/src/ifv_dmm08_LICENSE.html` stay. The legacy manifests that
   `export_meshy_tank.py` / `export_meshy_jeep.py` read `realMetres` from still
   exist and still declare 6.32 and 4.8.
3. ~~**Change the art licence declaration**~~ — **done 2026-08-30**, in
   `ART_PIPELINE.md` §8, ahead of merging this work to `main`. Art and data are
   now all rights reserved. Everything published under CC BY-SA 4.0 between
   2026-08-04 and that date remains licensed under it to whoever took a copy;
   the change stops adding to that set and cannot undo it.
4. **Decide the `art/blend/` question deliberately** ([#137](https://github.com/ilan-pinto/roaring-lions/issues/137))
   -- **decided 12 Nov 2026 (the lead): a documented exception in `ART_PIPELINE.md` §8 plus an off-repo backup; no Git LFS.**
   The backup lives in the lead's personal Google Drive, `Roaring Lions/art-blend-backup/art-blend/` (12 Nov 2026, 153 files, 10.4 GB; see §8 of `ART_PIPELINE.md`). The census below was the input.
   `art/blend/` is gitignored and exists only in the main checkout
   (`git ls-files art/blend` is empty; no worktree carries it, bar a stale
   325 MB `civilian/` fragment). It is a **single copy**: the off-repo art
   backup (`roaring-lions-art-backup`, 1.33 GB) holds the untracked Meshy-CLI
   sources and contains no `art/blend` and no `.blend` file. Currently it is an
   omission rather than a decision.

   **Census, 2026-10-14, against `origin/main` `e4d0af67`: 10.43 GB (9.71 GiB)
   in 153 files -- 6.12 GB live, 4.30 GB dead.** (GB here is 10^9 bytes, from
   `stat`, not `du`; it was 5.16 GB on 2026-09-01 and 465 MB before that.)
   **51 files are over GitHub's 100 MiB hard limit** (32 live, 19 dead), the
   largest being 198 MB; a 52nd, the 96 MiB `KDF/Shai Hammi` zip, is over
   100 MB decimal and under the limit.

   *Live* means a current exporter or tool on `main` opens the file by name
   and the shipped output it feeds is still produced by it (the register above,
   the credit string embedded in the shipped GLB, and `TEAM_MESH_OWNER` in
   `tools/units/rig.py`). It is a reading of the code, not of CI: no exporter
   runs in CI, they are run by hand, so "live" means "would be read by the next
   re-export". *Dead* is everything else. Sizes are rounded to 0.01 GB, so the
   rows do not add exactly.

   | Folder under `art/blend/` | Live GB | Dead GB | Live: what reads it. Dead: why |
   |---|---:|---:|---|
   | **`KDF/`** | **0.97** | **1.71** | |
   | `KDF/AH-64 attack helicopter` | 0.27 | 0 | `export_meshy_apache.py` (both blends) |
   | `KDF/Shodeed jeep` | 0.33 | 0 | `export_meshy_jeep.py` (both blends) |
   | `KDF/tank` | <0.01 | 0 | `export_meshy_tank.py` (`officer_armour` is cut from its GLB) |
   | `KDF/Shai Hammi` | 0.01 | 0.10 | `render_portrait.py` (remesh blend and concept PNG). Dead: a 4-clip rig `.zip`, the delivery behind `enemy/Suicide Squad` (2 of its 4 clips are identical to that folder's, 2 exist nowhere else) |
   | `KDF/idit zohar` | 0.34 | 0 | `render_portrait.py` (two image-to-3D blends and the concept PNG; which one was rendered is not recorded) |
   | `KDF/Namer IFV` | 0 | 0.19 | `ifv_namer` is a Meshy-CLI generation (B8 v2); nothing reads this |
   | `KDF/soldier`, `KDF/sniper`, `KDF/mortor team`, `KDF/Yaalom` | 0 | 1.41 | 0.30 + 0.38 + 0.38 + 0.35. The four teams are Meshy-CLI generations driven by `import_meshy_crew_team.py` (`TEAM_MESH_OWNER`); their old importers write files that no longer ship; the mocap clips come from git history (`e31ebdf3`), not from here. Includes the `soldier` and `Yaalom` delivery zips |
   | `KDF/KDF camp`, `KDF/d9` | 0 | <0.01 | `camp` and `dozer_d9` are Meshy-CLI generations; their old exporters refuse to overwrite them |
   | **`enemy/`** | **3.72** | **1.73** | |
   | `enemy/enemy building 1` (house) | 0.38 | 0 | `export_meshy_house.py` |
   | `enemy/enemy building 2` (apartment) | 0.39 | 0.20 | `export_meshy_apartment.py`. Dead: an interrupted Chrome download (`Unconfirmed 986157.crdownload`, a `.blend` header, not a prefix of either sibling) |
   | `enemy/building 3` (warehouse) | 0.36 | 0 | `export_meshy_warehouse.py` |
   | `enemy/clinic` | 0.38 | 0.14 | `export_meshy_clinic.py`. Dead: the part-segmentation blend, its "third source, rejected" |
   | `enemy/civic hall` | 0.39 | 0.14 | `export_meshy_hall.py`. Dead: the part-segmentation blend, never opened |
   | `enemy/paramotor` | 0.38 | 0 | `export_meshy_paramotor.py` (both) |
   | `enemy/truck` | 0.38 | 0 | `export_meshy_truck.py` (both) |
   | `enemy/truck mortor` | 0.33 | 0 | `export_meshy_rocket_battery.py` (both) |
   | `enemy/wepons` | 0.19 | 0.15 | `export_meshy_rpg.py` -> `art/parts/rpg7.glb`. Dead: the part-segmentation blend ("used in September; not now") |
   | `enemy/Nadir Sahim`, `enemy/Karim Adhal`, `enemy/Jubran Hallaq` | 0.54 | 0 | `render_portrait.py` (a remesh and a standing blend each; `docs/art/meshy-prompts-characters.md` names one per character, and both are counted live) |
   | `enemy/RPG team`, `enemy/Sarim irregular`, `enemy/Suicide Squad` | 0 | 1.10 | 0.61 + 0.39 + 0.10. `rpg_team`, `sarim_rifles` and `charge_squad` are Meshy-CLI generations; `import_meshy_rpg_team.py` is a work in progress whose output never shipped. Includes three delivery zips |
   | **`terrain object/`** | **0.75** | **0.58** | |
   | `terrain object/` (23 flat decor files) | 0.01 | <0.01 | `export_meshy_decor.py`. Dead: four sources it does not use and one byte-identical `(1)` copy |
   | `terrain object/olive tree` | 0.38 | 0 | `export_meshy_decor.py` (both) |
   | `terrain object/ditch` | 0.17 | 0 | `export_meshy_ditch.py` |
   | `terrain object/fences` | 0.19 | 0.38 | `export_meshy_fence.py` reads `v1` only. Dead: candidates `v2` and `v3` |
   | `terrain object/stone` | <0.01 | 0.20 | Live: the concept PNG. Dead: the blend, which "supplies nothing this script uses" |
   | **`civilian/`** | **0.24** | **0.10** | `import_meshy_civilians.py` (Idle, Running, Crawl; the child's Running). Dead: the four `Walking` clips, "read by nothing" since 2026-09-16 |
   | **`map/`** | **0.34** | 0 | `export_meshy_world.py` (both blends) |
   | **`effects/`** | **0.07** | 0 | `export_mesh_vfx.py` (muzzle flash, explosion burst, smoke plume) |
   | **`desert tile/`** | <0.01 | 0.19 | Live: the tile PNG, the image fed to Meshy. Dead: the 180 MB blend, which bakes a scrambled atlas and has no reader |
   | **`terrain tiles/`**, **`rock tile/`** | 0.02 | 0 | six and one PNGs; `author_highland_tile.py` reads `image_rock.png` by md5 |
   | **Total** | **6.12** | **4.30** | 153 files; 32 live and 19 dead over 100 MiB |

   Where the 4.30 GB of dead goes: 2.51 GB is the seven superseded rigged-figure
   folders (of which five delivery `.zip`s, 0.65 GB, are CRC-identical copies of
   the unzipped folder beside them -- the 462 MB this item once recorded for three
   families); 0.19 GB `Namer IFV`; 0.10 GB the `Shai Hammi` zip; 0.38 GB fence
   candidates `v2`/`v3`; 0.43 GB three unread part-segmentation blends (`clinic`,
   `civic hall`, `wepons`); 0.20 GB the `stone` blend; 0.19 GB the `desert tile`
   blend; 0.20 GB the partial download; 0.10 GB the `Walking` clips. Nothing
   here is deleted, moved or compressed: this is the only copy, and a "dead"
   source is still the only record of Meshy credits already spent. Dead means no
   current exporter reads it, not that it is worthless.

   **Material stripping is ruled out for the live set -- the 2026-09-01 premise
   was overtaken.** That test (kept below) found vehicles, buildings, terrain
   and effects to be geometry-only and strippable to about half. Since then the
   lead's "used as is" ruling has the exporters ship the source's own
   `base_color` bake (vehicles named 2026-09-07 in `tools/vehicles/textured.py`,
   the three buildings before that; 2026-09-14 added the metallic-roughness and
   normal maps), so those exporters now read the texture. Checked in the code on `e4d0af67`:
   `export_meshy_tank.py` ships the bake through `vehicles/textured.py`;
   `export_meshy_house.py` ships it through `buildings/textured.py` and samples
   `base_color` pixels to find the glass; `import_meshy_civilians.py` samples
   base-colour pixels per vertex to find the roles and keeps the 4096 bake; the
   same `textured` path is imported by the apartment, warehouse, clinic, hall,
   fence, ditch, jeep, truck, paramotor, rocket-battery, Apache and
   campaign-world exporters; and `render_portrait.py` renders the Meshy material
   untouched. A material-stripped copy of any of them would not rebuild the
   shipped GLB (and the 2026-09-01 test had already shown the rigged-figure
   class needs its texture: `classify_vertex_roles` crashed on a stripped Sarim
   source). The exception is `export_meshy_decor.py`, which
   strips materials itself (olive trees split by geometry, shrubs by per-object
   `Color` attributes), so the two olive-tree blends (0.38 GB) could be stripped;
   it would save well under 0.2 GB. [#137](https://github.com/ilan-pinto/roaring-lions/issues/137)'s
   own premise, "every export script strips materials", is out of date for the
   same reason.

   **What is left to decide, and it is the lead's call.** Plain git is out:
   32 live files exceed the 100 MiB limit. The two candidates are *Git LFS for
   the live subset only* (6.12 GB, 5.70 GiB: inside the 10 GiB of LFS storage
   GitHub gives a Free or Pro account, but every full `git lfs pull` is 5.7 GiB against
   10 GiB of bandwidth a month, downloads by CI, forks and archives all count
   against the owner, overage is metered per GiB with no data packs, and with the
   repository public it publishes the Meshy sources, which waits on the
   redistribution terms in Status item 1) or *a documented exception to
   `ART_PIPELINE.md` §8 plus an off-repo backup* (an external drive or a private
   bucket; nothing public, nothing to bill, but a contributor still cannot re-run
   an exporter from a clone). The 2026-09-01 record follows; its method and
   per-file numbers are in `.superpowers/queue/blend-size-report.md`.

   *Record, 2026-09-01 (5.16 GB then; stale).* The stripping hypothesis was
   tested rather than assumed, and split by asset class: it held for vehicles,
   buildings, terrain and effects (3.46 GB of the 5.16 GB), proven on
   `ifv_namer` (a materials-stripped copy kept 50% of the bytes and rebuilt the
   shipped GLB's bounding box and vertex counts within 0.3%; pre-decimating
   compounds with the exporter's own decimate, so stripping and not decimating
   is the safe operation); it did not hold for the rigged-figure class
   (1.70 GB: four of five importers read a base-colour pixel array to classify
   vertices before clearing materials). The extrapolated best case was about
   2.6 GB retained, "well past what plain git carries gracefully".

---


## GH-286 batch B0b — the first Meshy-textured rigged figure teams

Two units, 2026-09-30, both Meshy **text-to-3D** through the CLI (`pnpm meshy`),
AI-generated and disclosed per `CONTRIBUTING.md`; every spend is a line in
`art/meshy/ledger.jsonl` (**70 credits consumed** against the 80 the lead
approved: preview 20 + refine 10 + remesh 5 per unit; the 5-credit Meshy rig
was not bought — the CLI has no `rig` command, a headless session cannot drive
the web UI, and a figure cut into `rig.py`'s parts does not need one). Prompts
and numbers tables are in `docs/art/meshy-prompts-units.md` §3–4, used verbatim.
Under `art/meshy/<slug>-20260930-<task>/`: each task's `task.json` and
thumbnail, the ledger, and the two REMESH `model.glb` files (the importer's
actual input, ~10.5 MB each with their 2048/4096 maps) are committed; the
preview and refine downloads (six formats, ~100 MB per refine) are not.

| File | Draws as | Preview task id | Refine / remesh task id (shipped) | Notes |
|---|---|---|---|---|
| `art/meshes/at_team.glb` | `at_team` (Spike AT Team, KDF) | `01a0f2fa-3d74-7553-8559-fc36a338cd92` (`--pose a-pose`) | refine `01a0f2fb-2e11-70ac-8034-d21b9b58d534` (2k), remesh `01a0f2fd-1f66-779a-9a23-370974ee442a` at 2,000 | **Textured** (`TEXTURED_INFANTRY_TYPES`): ships the remesh's base-colour bake at 1024, JPEG q85, on `uniform`/`boot`/`face`; the normal and metallic-roughness maps are dropped. ONE figure, 1.78 m, cut into `rig.py` parts for both men (`tools/units/import_meshy_kdf_team.py`): `at_fire` kneeling (2,051 tris) with `kit.launcher` level on the shoulder, `at_spot` standing (2,051) with `kit.binoculars`; two prone corpses at half. **6,754 tris**, 1014928 bytes after the gait pass (321540 encoded). Clips `idle, move, fire, down, wreck`, all `rig.py`'s own. |
| `art/meshes/demo_squad.glb` | `demo_squad` (Combat Engineers, KDF) | `01a0f2fb-6ba7-7245-9bd0-22edca38a2a6` (`--pose a-pose`) | refine `01a0f2fc-8731-76a4-af00-4d4805d08fb1` (2k), remesh `01a0f302-184a-701e-a5c6-daa76f54f83f` at 2,000 | As `at_team`: `demo_a` kneeling (2,061 tris) beside `kit.demo_charge` on the `prop` bone, `demo_b` standing (2,061) with the kit rifle held level at his hung right hand and `kit.cable_spool` worn on the back (the kit drew it through the shins). **6,828 tris**, 1048200 bytes after the gait pass (323484 encoded). Same five clips. |

Measured in this batch: a remesh of a refined task keeps its bake (both
figures arrived with base colour + normal + metallic-roughness); Meshy honoured
the A-pose, helmet, carrier, boots, goggles and knee pads, and returned bent
elbows with upturned palms rather than a straight A-pose — the importer hangs
each arm as one rigid unit about its shoulder ring, so the hands flare
slightly at the wrist. `pnpm validate:meshes` passes with both on the
`NOT palette-checked` line (silhouette IoU still runs and clears 0.88).

## WP-A3.1 batch B2 — the first units generated through `pnpm meshy` (GH-179)

Four units, 2026-09-30, all Meshy **text-to-3D** through the CLI (`pnpm meshy`),
AI-generated and disclosed per `CONTRIBUTING.md`; every spend is a line in
`art/meshy/ledger.jsonl` (110 credits consumed against the 140 the lead
approved). Prompts, numbers tables and the per-unit decisions are in
`docs/art/meshy-prompts-units.md` §6–9. The downloaded `model.glb` sources sit
under `art/meshy/<slug>-20260930-<task>/` and are **not committed** (the gun
truck's refine folder alone is 359 MB across six formats); the ledger, each
folder's `task.json` and thumbnail are. The task ids below are the provenance.

| File | Draws as | Preview task id | Refine / remesh task id (shipped) | Notes |
|---|---|---|---|---|
| `art/meshes/vehicles/gun_truck.glb` | `gun_truck` (AA Gun Truck, enemy) | `01a0f2a6-bc37-7461-9b4f-4919d0ff1606` | refine `01a0f2a8-35a9-701b-b1a0-ccdeca412e1b` (2k), remesh `01a0f2ac-4384-735a-b5e1-0350426f017c` at 5,000 | **Textured** (`TEXTURED_VEHICLE_TYPES`): ships the remesh's own 2048 base-colour, normal and metallic-roughness bake. Measured here: a remesh of a refined task keeps its bake. 4,857 tris; 5.4 m long × 2.82 m wide × 2.79 m tall (barrels raised 20° in Blender to the bible's ~28°, the preview came back at 7.6°); `turret_pivot` at the pedestal foot; hull/turret cut by geometry, glass by the bake's luminance. `tools/vehicles/export_meshy_gun_truck.py`, then `pnpm wreck:meshes`. |
| `art/meshes/vehicles/loiter_drone.glb` | `loiter_drone` (Loitering Munition, Sarim) | `01a0f2ac-f4ba-76b2-b111-f2e797ce49d4` | remesh `01a0f2af-af1e-7008-8287-3bd290e63791` at 800 | Palette-painted, zero materials. Real span **1.62 m**, shipped at ×1.5 = 2.43 m (bible §7 q10; the mesh path has no `SIZE_CLASS` air multiplier). 630 tris after cutting the preview's uninvited tricycle landing gear; the preview's nose prop and single tail fin were kept. `tools/vehicles/export_meshy_loiter_drone.py`. |
| `art/meshes/manpad_team.glb` | `manpad_team` (MANPAD Team, Sarim) | `01a0f2ac-f4e5-7632-8b48-d8813d50890c` (`--pose a-pose`) | remesh `01a0f2af-b00a-715f-9b29-424e409d471a` at 1,500 | Palette-painted (PR #307's `TEXTURED_INFANTRY_TYPES` was open; no refine bought). ONE figure, 1.74 m, used for both men: cut into `rig.py` parts and driven by `rig.py`'s own clips (`idle`, `move`, `fire`, `down`, `wreck`) — `tools/units/import_meshy_crew_team.py`. The preview ignored the head wrap, so the man wears `kit.keffiyeh`. Tube and binoculars are kit geometry. 7,368 tris (kneel + walker + corpse per kneeling figure). |
| `art/meshes/recoilless_team.glb` | `recoilless_team` (Recoilless Team, Sarim) | `01a0f2ac-f5b1-7146-b3e3-73be95e86ff2` (`--pose a-pose`) | remesh `01a0f2af-b122-75c8-bbe1-9c9da39e1aa2` at 1,500 | As `manpad_team`: one hooded figure, 1.72 m, both crew kneeling, tube and rounds kit geometry. 8,936 tris. |

No Meshy rig was bought for either team: the CLI has no `rig` command and a
headless session cannot drive the web UI, so the figures are rigid-bound to
`rig.py`'s bone tables exactly as `kit.py` figures are (no hand-posing, no
weight painting; `kit.blob` joints hide the cut seams).

---

## WP-A3.1 batch B3 — the first textured infantry (GH-179)

Three teams, 2026-09-30, Meshy **text-to-3D** through the CLI (`pnpm meshy`):
one A-pose preview, one refine (2k), one remesh each — **105 credits** against
the 120 the lead approved (35 a unit; the 5 the plan held for a Meshy rig call
was not spent — the figures are rigged through `rig.py`, as B2's were).
AI-generated and disclosed per `CONTRIBUTING.md`; every spend is a line in
`art/meshy/ledger.jsonl`. Prompts, numbers tables and the per-unit decisions are
in `docs/art/meshy-prompts-units.md` §10–12. The downloaded `model.glb` and
texture sources sit under `art/meshy/<slug>-20260930-<task>/` and are **not
committed** (each refine folder is ~130 MB across six formats); the ledger,
each folder's `task.json` and thumbnail are. The task ids below are the
provenance. All three are the first entries in `TEXTURED_INFANTRY_TYPES` /
`TEXTURED_INFANTRY_EXEMPT` (#307): the palette, framing and fill checks skip
them and silhouette IoU still runs.

| File | Draws as | Preview task id (`--pose a-pose`) | Refine task id (2k) | Remesh task id (shipped) | Notes |
|---|---|---|---|---|---|
| `art/meshes/militia_cell.glb` | `militia_cell` (Militia Cell, enemy) | `01a0f307-59d9-75fd-bd39-76311d703bed` | `01a0f308-4984-7657-9dcf-9132e3fafb6a` | `01a0f30b-c1ee-748b-9915-6aaabecbe861` at 2,000 | ONE figure, 1.70 m, both men. The preview ignored the head wrap AND the open jacket (a clean bare-headed tan soldier came back), so both men wear `kit.keffiyeh`, coloured from their own shirt's bake. Base colour 2048 → 1024 JPEG; normal and metallic-roughness dropped. **7,746 glTF tris**, 1.10 MB source / 355 KB shipped. |
| `art/meshes/rpg_team.glb` | `rpg_team` (RPG Team, enemy) | `01a0f30b-c2bc-7569-bdce-13ec56567f8f` | `01a0f30c-e042-7315-85b2-bf36b9f01a5a` | `01a0f313-bf75-727d-8573-8fb7f04c2453` at 2,000 | One figure, 1.76 m. The head wrap came back but painted **rose pink**; its texels (head and collar faces, red-magenta hue, saturation > 0.16) are remapped to dusty tan at their own luminance in the importer. The spare-rounds pack came as a small backpack. `rpg_fire` walks with his tube now (`animates=True`). **7,082 tris**, 1.02 MB / 333 KB. |
| `art/meshes/atgm_cell.glb` | `atgm_cell` (ATGM Cell, enemy) | `01a0f30b-c390-7426-a0f8-e745b1d7589b` | `01a0f30c-c781-701e-a0c7-50e45ee6552f` | `01a0f313-c015-77e4-8b32-fd22a37957f9` at 1,100 | One figure, 1.72 m, both crew kneeling (B2's `_kneel`) on D6 walkers; the quilted jacket came as asked. Its pink-white cap is remapped to limestone the same way. Tripod is `kit.atgm_tripod` on `prop`. **7,228 tris**, 1.11 MB / 369 KB. |

All three through `tools/units/import_meshy_crew_team.py` (B2's importer,
extended): rigid one-part-to-one-bone on `rig.py`'s tables, `rig.py`'s own
clips, no hand-posing, no weights. The corpse is no longer the A-pose body laid
flat: the same cut parts are re-arranged rigidly in code (left arm overhead,
right arm out, right knee bent, head turned, body rolled 12°), welded, and
decimated once at 0.5. Kit weapons (`rifle`, `launcher`, `atgm_tripod`) stay
palette-painted beside the textured figure — the loader decides per mesh.
---

## WP-A3.1 batch B4 — the last three enemy teams (GH-179)

Three teams, 2026-10-01, Meshy **text-to-3D** through the CLI (`pnpm meshy`):
one A-pose preview, one refine (2k), one remesh each — **105 credits** against
the 120 the lead approved (35 a unit, no Meshy rig call; the 30 Sep attempt
answered HTTP 402 before any spend and is recorded in
`docs/art/meshy-prompts-units.md`). AI-generated and disclosed per
`CONTRIBUTING.md`; every spend is a line in `art/meshy/ledger.jsonl`. Prompts,
numbers tables and the per-unit decisions are in `meshy-prompts-units.md`
§13–15; what each preview honoured and what the importer fixed in
`style-bible.md` §11. The downloaded `model.glb` and texture sources sit under
`art/meshy/<slug>-20261001-<task>/` and are **not committed**; the ledger, each
folder's `task.json` and thumbnail are. All three join `TEXTURED_INFANTRY_TYPES`
/ `TEXTURED_INFANTRY_EXEMPT`: palette, framing and fill skip them, silhouette
IoU still runs.

| File | Draws as | Preview task id (`--pose a-pose`) | Refine task id (2k) | Remesh task id (shipped) | Notes |
|---|---|---|---|---|---|
| `art/meshes/mortar_crew.glb` | `mortar_crew` (Mortar Crew, enemy) | `01a0f5ef-c4df-71f9-833b-cf974437337b` | `01a0f5f0-87b4-7418-84d9-e40f53dcb913` | `01a0f5f3-5e48-70e5-9aa6-f249c78e1dd7` at 1,100 | Two kneelers (B2's `_kneel`, D6 walkers) round `kit.mortar` on `prop`; 7,995 tris, 1.22 MB source / 0.41 MB shipped. Preview came in a helmet with goggles and a slung gun: kit keffiyeh over the crown; the refine's red-and-white check on helmet, collar and bandolier remapped to dusty tan. Worst IoU neighbour `recoilless_team` 0.549 |
| `art/meshes/charge_squad.glb` | `charge_squad` (Charge Squad, enemy; "Suicide Squad" until the naming review, GH-1594) | `01a0f5f0-7b09-76f5-8452-315d719f0236` | `01a0f5f1-63b0-77dc-a0b2-30e2aeaf247f` | `01a0f5f3-5e8b-7032-93bb-1a9bdae9af32` at 2,000 | Two standing men, 20° rest lean through `teams._lean_forward`, `chg1`'s kit satchel (`charge`), no weapon; 7,478 tris. Preview came helmeted: kit keffiyeh. Corpses offset ±0.30 m so the single-file pair does not fall in one heap. Worst IoU neighbour `wall` 0.502 |
| `art/meshes/digger_crew.glb` | `digger_crew` (Digger Crew, enemy) | `01a0f5f0-995a-76d1-8158-3585f4847011` | `01a0f5f1-8793-7094-80ee-b3535f37513b` | `01a0f5f3-5ee3-739e-a016-4ea1ce94669d` at 2,000 | One kneeler at `rig._digger_extras`' heap on `ground`, kit entrenching tool (`wood` + `metal`) in his hands; 6,214 tris. Preview came bald with both arms reaching FORWARD, not an A-pose: arms kept on the torso (`ARMS_FORWARD`), corpse on its side, head away from the heap; the rose check on the crown remapped to grey. Four clips (no `work` anywhere). Worst IoU neighbour `moto_rpg` 0.557 |

All three through `tools/units/import_meshy_crew_team.py` (B3's importer): rigid
one-part-to-one-bone on `rig.py`'s tables, `rig.py`'s own clips, no hand-posing,
no weights; `pnpm gait:meshes` stamped each `rl_gait`. Gates on 2026-10-01:
`validate:meshes` (83 mesh units), `validate:assets`, `test` (7,653), `typecheck`,
`lint` all green; the boot-vertex, swing-lift and charge-squad cadence pins in
`tools/src/mesh_gait.test.ts` moved with the bytes.

---

## WP-A3.1 batch B5 — `breach_team`, the last KDF team (GH-179)

One team, 2026-10-01, Meshy **text-to-3D** through the CLI (`pnpm meshy`):
one A-pose preview, one refine (2k), one remesh — **35 credits** against the
65 the lead approved for B5 + B6 together (no Meshy rig call, as B0b–B4).
AI-generated and disclosed per `CONTRIBUTING.md`; every spend is a line in
`art/meshy/ledger.jsonl`. Numbers table and prompt in `meshy-prompts-units.md`
§16; what the preview honoured and what the importer fixed in `style-bible.md`
§12. The downloaded `model.glb` and texture sources sit under
`art/meshy/breach-team-20261001-<task>/` and are **not committed**; the ledger,
each folder's `task.json` and thumbnail are. Joins `TEXTURED_INFANTRY_TYPES` /
`TEXTURED_INFANTRY_EXEMPT`: palette, framing and fill skip it, silhouette IoU
still runs.

| File | Draws as | Preview task id (`--pose a-pose`) | Refine task id (2k) | Remesh task id (shipped) | Notes |
|---|---|---|---|---|---|
| `art/meshes/breach_team.glb` | `breach_team` (Tzinah Breach Team, KDF) | `01a0f621-408f-76f7-b088-42053e79a5b9` | `01a0f622-31d0-74c7-bf96-fb238e1f232e` | `01a0f624-9323-75cf-af68-5d597c4b0af6` at 2,000 | ONE figure, 1.78 m, both men standing; kit `ballistic_shield` (`metal`) on `brc_point_spine`, kit `breach_pole` (`charge`) on `brc_cover_spine` — the tells, unchanged. The preview came holding a compact carbine across the chest in the LEFT hand (not the A-pose asked for) with the right arm out: the left arm stays on the torso (`ARMS_ON_TORSO`), the carbine is cut off as a `weapon` piece on `spine` and IS the rifle (no kit rifle, `TEAM_FIGURES` `weapon=None`, `fire` is a `FIRE_ROOT_LEAN` brace); the refine's small name tape on the carrier flattened to the carrier's black (`LABEL_FLATTEN`). Corpses on their side, pushed ±0.22 m apart. **6,552 tris** (6,864 glTF), 0.99 MB source / 0.29 MB shipped. Worst IoU neighbour `apartment` 0.578 (worst unit `demo_squad` 0.524) |

Through `tools/units/import_meshy_crew_team.py` — not the B0b KDF importer the
batch plan named, because this one carries B3/B4's measured elbow cut and the
posed corpse; the only KDF-specific thing it needed was a head-role override
(`HEAD_ROLE`: helmet and neck `uniform`, no kit keffiyeh). `rig.TEAM_MESH_OWNER`
moves with it. Gates on 2026-10-01: `validate:meshes` (85 mesh units),
`validate:assets`, `test` (7,668), `typecheck`, `lint`, `validate:ui` all green;
the boot-vertex pin and the weapon pins in `tools/src/mesh_gait.test.ts` moved
with the bytes (`breach_team.glb` is in `WEAPON_EXEMPT` now, with the reason).

---

## WP-A3.1 batch B6 — `moto_rpg`, a Meshy bike under B3's riders (GH-179)

One unit, 2026-10-01, Meshy **text-to-3D** through the CLI (`pnpm meshy`): one
preview (no pose, no refine — a palette part) and one remesh — **25 credits**;
B5 + B6 together **60 against the 65 the lead approved**. The riders cost
nothing: they are B3's `rpg_team` figure (its remesh and bake, already on disk)
re-posed seated in code. AI-generated and disclosed per `CONTRIBUTING.md`;
every spend is a line in `art/meshy/ledger.jsonl`. Numbers table and prompt in
`meshy-prompts-units.md` §17; what the preview honoured and what the importer
did in `style-bible.md` §13. The downloaded `model.glb` sources sit under
`art/meshy/moto-rpg-20261001-<task>/` and are **not committed**; the ledger,
each folder's `task.json` and thumbnail are. Joins `TEXTURED_INFANTRY_TYPES` /
`TEXTURED_INFANTRY_EXEMPT` for the riders' bake; the bike's own meshes carry no
UV and take the enemy ramp (the loader decides per mesh).

| File | Draws as | Preview task id | Remesh task id (shipped) | Riders | Notes |
|---|---|---|---|---|---|
| `art/meshes/moto_rpg.glb` | `moto_rpg` (Armed Motorcycle, enemy) | `01a0f62f-c542-709f-a687-4c7c07808be6` | `01a0f631-e3c6-7076-8eae-cf95ec4d032a` at 1,500 | `rpg_team` remesh `01a0f313-bf75-727d-8573-8fb7f04c2453` (B3), 1.76 m, rose scarf remapped to tan | The bike scaled to 2.2 m (`teams._motorcycle`), front found by the wider end (bars) and turned to `+X`; its hoop wheels (1,500 tris keep no spokes) cut out and `kit.tube` cylinders stood on axles read from the ground-contact points (`weapon`, as kit's tyres); saddle and rear bag `webbing`, the rest `metal`. Riders seated rigidly from `cut_figure`'s parts (thighs 75° forward, shins back to the pegs, the rider leaned 12° with hands on the bars, the pillion upright with hands on his knees), one unit per seat bone; kit launcher on `m_launcher` at the pillion's measured shoulder; `rig._moto_bone_table`'s shape with measured heads, `rig.build_moto_clips` unchanged (`idle`, `move`, `fire`, `wreck` — no `down`). Wreck: the same bike through `teams._tip_over`, decimated 0.45, plus two posed corpses at `teams.moto_rpg`'s own anchors. **7,348 tris**, 1.05 MB source / 0.37 MB shipped. Worst IoU neighbour `digger_crew` 0.650 |

Through `tools/units/import_meshy_moto_rpg.py` (new; owner in
`rig.TEAM_MESH_OWNER`), which borrows `import_meshy_crew_team.py`'s loader, cut
and posed corpse for the riders. The preview honoured the knobbly tyres, the
long saddle and "no rider"; the "two panniers and a rolled bedroll" came as one
roll bag on the rear rack. Gates on 2026-10-01: `validate:meshes` (85 mesh
units), `validate:assets`, `test`, `typecheck`, `lint`, `validate:ui` all green;
`mesh_gait.test.ts`'s `moto_rpg` pins (a non-walker whose boots do not move,
no arm bones) held unchanged.

---

## WP-A3.1 batch B7 — the eight teams without a bake (GH-179)

Eight unit types, 2026-10-01, on the lead's "Run all 8" (160–240 credits,
ceiling 300): **205 credits spent, no re-roll.** AI-generated (Meshy) and
disclosed per `CONTRIBUTING.md`; every spend is a line in
`art/meshy/ledger.jsonl`. Numbers tables and prompts in
`meshy-prompts-units.md` §18–23; what each preview honoured and what the
importer fixed in `style-bible.md` §14. The downloaded `model.glb` and texture
sources sit under `art/meshy/<slug>-20261001-<task>/` and are **not
committed**; the ledger, each folder's `task.json` and thumbnail are. All
eight join `TEXTURED_INFANTRY_TYPES` / `TEXTURED_INFANTRY_EXEMPT`: palette,
framing and fill skip them, silhouette IoU still runs. Three things this
batch did differently from B3–B6:

- **Two bakes were bought on previews that already existed.** The CLI gained
  `pnpm meshy -- refine <preview-task-id>` (the `--refine` half of `text` on
  its own), so `manpad_team` and `recoilless_team` -- B2's figures, the ones
  the lead judged and #327 seated -- cost 15 each (refine 10 + remesh 5 at
  B2's 1,500), not a new 35-credit figure. The re-remesh is a fresh shell of
  the same preview, so the cut, the kneel and `_seat_launcher` re-ran on it;
  `launcher_clearance.test.ts` reads 0 inside on both.
- **The four civilians keep their supplied figures and ship the bake those
  sources always carried -- 0 credits.** `tools/import_meshy_civilians.py`
  keeps one material (the B3 rule, `_keep_base_color`, shared) and exports it
  at 1024 JPEG; same geometry, same supplied clips, same `rl_gait` to the
  fourth decimal. `validate_mesh_assets.py` maps the four file basenames to
  the one type id (`TEXTURED_FILE_TYPE`) so the two pinned lists stay equal.
- **The five supplied teams are REPLACED** (`meshy_soldier.glb`,
  `meshy_mortar_team.glb`, `yahalom_engineer.glb` deleted; `sarim_rifles.glb`
  and `sniper_team.glb` overwritten) by A-pose figures through
  `tools/units/import_meshy_crew_team.py`, each under its team id's own
  name. What went with them: the supplied `moveFire`, `fall`, `fallAlt` and
  `wreckAlt` clips (rig.py topples per figure), the mortar's limbered march
  (the crew walk on D6 walkers now) and the sniper sculpt's ghillie drape.
  `yahalom_squad`'s `work` did NOT go: rig.py builds it now (`build_work_clip`,
  a kneeler body on `yah_ak_root` shown in `work` alone, its own mast pitched
  into the ground), so the tunnel charge still plays a man at the mast.

| File | Draws as | Preview task id (`--pose a-pose`) | Refine task id (2k) | Remesh task id (shipped) | Notes |
|---|---|---|---|---|---|
| `art/meshes/manpad_team.glb` | `manpad_team` (MANPAD Team, enemy) | **B3's militia_cell figure** (`01a0f307…`, remesh `01a0f30b…`, 1.70 m) since the lead's 2026-10-02 ruling; B2's `01a0f2ac-f4e5-7632-8b48-d8813d50890c` and its refine `01a0f88a-c202-7630-85cf-d6fc9ec596ac` / remesh `01a0f88f-07fa-7056-820b-4a231e864cff` are UNUSED (15 credits, ledger lines kept) | — | — | The refine painted the scarf and collar red-and-white check: `RECOLOUR` to dusty tan (B4's window). The tube found no seat inside `SEAT_OUT_MAX` 0.10 -- the nearest candidate failed by 3 samples within 2 cm and 1 vertex in the bore -- so the search's outboard limit is 0.12 (measured, then widened) and the tube rests over the deltoid at out 0.105. The support hand reads 17 cm short of the stock (B2's gripstock, no handle). **9,503 polys / 10,843 glTF tris**, 0.40 MB shipped |
| `art/meshes/recoilless_team.glb` | `recoilless_team` (Recoilless Team, enemy) | B2's `01a0f2ac-f5b1-7146-b3e3-73be95e86ff2` | `01a0f88c-8d6f-74b8-8c45-bffaf4ce1e90` | `01a0f890-4780-708b-8c6d-dae7e73166ea` at 1,500 | A grey hood and tan rig, no recolour. Seat found at the old limits (pushed 0.200, rest 0.33). **11,140 polys / 12,432 glTF tris** |
| `art/meshes/inf_squad.glb` | `inf_squad` (Rifle Squad, KDF) | `01a0f891-8aa4-76c1-97ca-260bac7383b5` | `01a0f892-61d1-703e-b0bd-226ab87adaff` | `01a0f89c-f6c6-7272-a46c-bc4a5a02abb7` at 1,500 | The preview came holding its carbine across the chest in BOTH hands (not the A-pose): both arms stay on the torso (`ARMS_ON_TORSO`), the carbine ships as `weapon` on each man's `spine` (`WEAPON_ON_SPINE`), no kit rifle, `fire` is a 3-degree `FIRE_ROOT_LEAN` brace -- breach_team's shape on both sides. Three men at kit's line. **8,193 polys / 8,664 glTF tris**, 0.40 MB shipped. This file is the bible's 1.78 m KDF reference now |
| `art/meshes/sarim_rifles.glb` | `sarim_rifles` (Sarim Rifles, enemy) | **B3's militia_cell figure** (remesh `01a0f30b…`, 1.70 m) since the 2026-10-02 ruling; the B7 preview `01a0f894-4a4e-7291-b64d-a9d96dc8c408`, refine `01a0f895-4da3-7456-8dd7-c70a75566455` and remesh `01a0f89e-7b37-7588-8fae-85a8979448c6` are UNUSED (35 credits, ledger lines kept) | — | — | A-pose honoured; the head wrap ignored (bare head, a saturated green headband): kit's keffiyeh over the crown, and the band's green remapped to tan (`RECOLOUR`, a non-wrapping hue window, new). Three riflemen in `teams.py`'s wedge, kit rifles at the bent hand. Joins `rig.SUPPORTED_TEAMS`. **10,684 polys / 12,168 glTF tris** |
| `art/meshes/mortar_team.glb` | `mortar_team` (60mm Mortar Team, KDF) | `01a0f897-130a-7292-904b-e1c69d00549f` | `01a0f898-1301-72be-b851-7fa06623fb66` | `01a0f89f-ca03-719d-b2c1-1439abe166d3` at 1,000 | A-pose honoured, helmet and pouches. Two kneelers on D6 walkers (new for this team -- the kit's crew had none), the No.3 standing with a kit rifle, `rig._mortar_team_extras` on `prop`. **10,182 polys / 11,766 glTF tris** at 1,000 tris a figure (three men, two of them three times, plus the bisection rings) |
| `art/meshes/sniper_team.glb` | `sniper_team` (Sniper Team, KDF) | `01a0f89a-112b-76f6-be96-e757cf292ba7` | `01a0f89a-d374-7120-acea-40834aa11577` | `01a0f8a1-15c0-75ee-8fc3-40b12f5bdcb3` at 1,500 | The preview came AIMING its carbine, arms up on the gun, no ghillie hood. Kept: `rig._sniper_rest`'s two bodies with Meshy geometry -- the standing walker (carbine on `spine`) for `move`, and the same cut laid on its chest on `death_root` (`_prone_parts`: head lifted 38 deg, legs splayed, arms under it) for every other clip, with kit's long rifle and bipod lying beside the head and a small kit glasses box at the spotter's face. The carbine turned along the body ran through the lying man's head and was dropped from the prone copy. **7,470 polys / 7,938 glTF tris** |
| `art/meshes/yahalom_squad.glb` | `yahalom_squad` (Yahalom Engineers, KDF) | `01a0f8a2-8570-74fb-812e-bf374a02e002` | `01a0f8a3-5e19-7267-95d0-e80a06084f24` | `01a0f8ab-7294-7338-b207-1ed04b57ec44` at 2,000 | A-pose honoured, knee pads and goggles, no cord coil, a small green shoulder patch left as painted. Kit packs on both spines, the 1.45 m mast level at yah_a's hung hand (`metal`, not `weapon` -- a sensor mast is not a barrel), yah_b's rifle at his hand, and the `work` kneeler. **11,360 polys / 12,410 glTF tris** -- the third body is the cap's cost. The review found the kit packs (`teams._yah_pack`, 0.18 m behind a KIT figure's axis) running through both Meshy torsos, 86-89 surface samples inside on every clip and 79 on the work kneeler: `_pack_behind` seats each pack 1 cm behind the figure's own measured back, 0 inside, and `launcher_clearance.test.ts` now gates mounted parts (the packs, and the mortar against its crew) the way it gates held launchers |
| `art/meshes/inf_medic_squad.glb` (22 Oct, GH-707 P2) | `inf_medic_squad` (Nemala Medic Team, KDF) | `01a16317-4729-731b-b705-53cf6b889afc` (`--pose a-pose`; the first preview `01a16314` came bare-headed and was rejected) | `01a16321-119e-7364-bd76-5a0a0759ef6c` (2k) | `01a16325-0a6b-7516-aba4-d76b3ca580a1` at 1,800 | Both previews dropped the trauma pack and the stretcher bundle and put a weapon in the hands, so the importer CUTS THE WEAPON OFF (59 of 1,849 faces) and builds the pack, the bundle and the helmet band as palette kit parts; the bent right arm is cut as a two-segment chain. One figure, two bodies (1.83 m slim, 1.75 m heavy: non-uniform scale before the cut). Bake: olive, one white arm band, no red, no emblem. 120 Meshy credits spent over the whole wounded-rescue set (medic 75: two previews, a refine, a remesh). 7,688 tris |
| `art/meshes/civilians/*.glb` (4) | `civilians` | supplied (see "The supplied Meshy assets") | — | — | Bake kept at 1024 JPEG; 0.27–0.32 MB shipped each |

**The review's second defect, and the fix every team got.** The 1400 px
renders showed shards on the mortar team's torso, shoulders and legs: a
1,000-tri remesh has triangles up to ~10 cm across, and `cut_figure`
classified each one whole by its centroid, so a triangle straddling the knee
or the arm root stayed with one side and was torn into a spike when the kneel
or the arm hang turned its neighbours. `_bisect_source` now cuts the source
shell along the hinge planes (ankle, knee, crotch, both arm roots -- only the
faces near each plane, and with the arm axes measured BEFORE the cut and
cached) before any classification; every B7 team was rebuilt on it (+14-30%
tris, the counts above). The mortar itself was measured clear of all three
crewmen before and after (0 samples inside).

**The lead's ruling of 2026-10-02 (option 1).** In the live captures the new
`sarim_rifles` and `manpad_team` figures read as KDF soldiers at game zoom --
dark olive, helmets -- and the militia side must stay tan with keffiyehs. Both
teams are built on the EXISTING Sarim body, B3's `militia_cell` remesh with its
tan bake and kit keffiyeh, at 0 credits and no new Meshy call: the importer's
source mapping alone changed. The rifles and the MANPAD tube are unchanged
(seat re-searched on the new body; `launcher_clearance` 0 inside). The two
figures generated for them -- B2's MANPAD man (refined in B7) and the B7 Sarim
rifleman -- are unused: 50 of the batch's 205 credits bought nothing that
ships, and their ledger lines stay. Counts now: manpad 11,440 glTF tris,
sarim 12,898.

Gates on 2026-10-01: `validate:meshes`, `encode:meshes --check`, `test`
(`mesh_gait.test.ts` re-pinned: the control is the rig.py mortar_team, the
fall/moveFire/marker/two-posture tests that measured the deleted files are
gone with them, `sniper_team` stays the one multiplier under 1.0 at 0.972),
`launcher_clearance.test.ts` (0 inside on all four), `typecheck`, `lint`.

---

## The GH-277 field works (Meshy text-to-3D, remeshed; two textured), 2026-09-30

Eight buildings for the field-works design (`docs/superpowers/specs/2026-09-29-
field-works-design.md` §8), generated 2026-09-30 through `pnpm meshy` against
the lead's approved 210-credit plan and landing at **170 credits consumed**
(`pnpm meshy -- spent`: 14 tasks, 170 estimated, 170 consumed as reported by
Meshy, ~$3.40): the four KDF works skipped the refine step because Q11 paints
them from the palette, so 25 each rather than 35; the two textured militia
works cost the planned 35. No re-roll was spent. AI-generated, disclosed per
`CONTRIBUTING.md`; the exporter is `tools/buildings/export_fw_works.py`, the
prompts and numbers table are in `docs/art/meshy-prompts-buildings.md`
("Field works"). **The meshes are held, not wired**: `mesh-catalogue.ts`'s
`HELD_MESH_FILES` names each with the structure type that will claim it in
Stage 5; `data/structures.json` is unchanged.

| File(s) (`art/meshes/buildings/`) | Preview task id | Refine (2k) | Remesh task id (shipped source) | tris shipped |
|---|---|---|---|---|
| `kdf_medic_station` + `_construction` + `_wreck` | `01a0f2a6-d11f-7400-aaa0-8332e0d33f6f` | — | `01a0f2aa-c38d-76b2-92c7-f2ae8f63fe20` (3,000) | 3,107 / 3,039 / 5,291 |
| `kdf_outpost` + `_construction` + `_wreck` | `01a0f2a6-e8f5-712f-a695-bfee06ba9da2` | — | `01a0f2ac-4b22-7178-91f4-1fb9f3dd434b` (4,000) | 3,967 / 4,171 / 3,884 |
| `kdf_intel_centre` + `_construction` + `_wreck` | `01a0f2a7-0059-75c2-94ff-16a2387ffa05` | — | `01a0f2aa-d7bb-751a-99fa-12b022e98529` (4,000) | 3,388 / 3,103 / 3,496 |
| `kdf_workshop` + `_construction` + `_wreck` | `01a0f2a7-1873-7421-be8f-8f9612b2515c` | — | `01a0f2aa-eb15-77de-af5c-dfbfa615acd3` (4,000) | 3,425 / 2,185 / 3,587 |
| `kdf_aid_post` + `_construction` + `_wreck` (22 Oct, GH-707 P2) | `01a16328-6e95-75b1-a4a9-a852f74ae347` (re-roll; first preview `01a16326-7f8b-7555-85f1-b45f145b2249` rejected) | — | `01a1632a-7cdf-70e3-a6b3-dcecb439b411` (6,000) | 5,883 / 4,632 / 6,978 |
| `kdf_forward_camp` + `_construction` + `_wreck` (4 Nov, GH-277 forward camp) | `01a1a640-7f7a-7778-9511-117cb545fbff` (Meshy-7, the first preview with two separate parts; rejected: `01a1a636-84a3-76db-9c3d-a7a8b53f713f` and `01a1a63a-e28d-768c-8bd5-48c52cf2de5d`, Meshy-6, each one fused object) | — | `01a1a645-f68b-7057-8a9e-1b8a03157cb0` (6,000) | 3,189 / 1,283 / 5,171 |
| `militia_observation_post` + `_wreck` | `01a0f2a7-305e-75ba-a3fe-43f8db8dc055` | `01a0f2a8-518e-702d-a6f5-037dbdb18aa6` | `01a0f2ac-5d56-70ea-987f-e88c72ad6fa5` (6,000) | 5,508 / 5,568 |
| `militia_weapons_workshop` + `_wreck` | `01a0f2a7-4873-74cd-b0a8-743234a46f47` | `01a0f2a9-b6b8-74e8-82af-9bdac1ebd1e9` | `01a0f2ae-51f1-70d4-96be-bcb810eb9337` (8,000) | 7,538 / 12,939 |
| `militia_field_clinic` + `_wreck` | — kit-bashed, 0 credits: a 6 x 3.4 m crop of the shipped `clinic.glb` (itself Meshy, see above) plus `kit.py` sandbags, a canvas annex and a tank | | | 5,784 / 4,599 |
| `militia_firing_position` + `_wreck` | — kit-bashed, 0 credits: the shipped palette `shanty.glb` shed at 0.62 plus `kit.py` sandbag parapets and a corner stack | | | 2,512 / 3,312 |

Every remesh arrived as one unroled `output_unwrapped` mesh; the exporter
orients, fits, grounds, splits it into `rl_role` meshes by height band and adds
the kit pieces (see the script's docstring). **The remesh of a refined task keeps
its bake** -- measured here for the first time on this pipeline (the OP and
weapons-workshop remesh GLBs carry `texture_0` base colour plus normal and
metallic-roughness), which answers `style-bible.md` §4's "unverified until B0".
The OP arrived with a small flag on its cabin roof despite the prompt; the
exporter deletes that geometry (`OP_FLAG_FRAC`).

What is committed under `art/meshy/`: each REMESH folder's `model.glb`
(the exporter's only input), and every task's `task.json` and `thumbnail.png`
(the provenance record), plus `ledger.jsonl`. The preview and refine
`model.glb` files (8-50 MB each of 30k-tri geometry the export never reads) and
the loose texture PNGs a remesh writes beside its GLB (duplicates of what the
GLB embeds) are not committed -- the same "the ledger and task ids are the
record" convention the seven ground props follow above.

---

## GH-286 batch B0b — the first Meshy-textured rigged figure teams

Two units, 2026-09-30, both Meshy **text-to-3D** through the CLI (`pnpm meshy`),
AI-generated and disclosed per `CONTRIBUTING.md`; every spend is a line in
`art/meshy/ledger.jsonl` (**70 credits consumed** against the 80 the lead
approved: preview 20 + refine 10 + remesh 5 per unit; the 5-credit Meshy rig
was not bought — the CLI has no `rig` command, a headless session cannot drive
the web UI, and a figure cut into `rig.py`'s parts does not need one). Prompts
and numbers tables are in `docs/art/meshy-prompts-units.md` §3–4, used verbatim.
Under `art/meshy/<slug>-20260930-<task>/`: each task's `task.json` and
thumbnail, the ledger, and the two REMESH `model.glb` files (the importer's
actual input, ~10.5 MB each with their 2048/4096 maps) are committed; the
preview and refine downloads (six formats, ~100 MB per refine) are not.

| File | Draws as | Preview task id | Refine / remesh task id (shipped) | Notes |
|---|---|---|---|---|
| `art/meshes/at_team.glb` | `at_team` (Spike AT Team, KDF) | `01a0f2fa-3d74-7553-8559-fc36a338cd92` (`--pose a-pose`) | refine `01a0f2fb-2e11-70ac-8034-d21b9b58d534` (2k), remesh `01a0f2fd-1f66-779a-9a23-370974ee442a` at 2,000 | **Textured** (`TEXTURED_INFANTRY_TYPES`): ships the remesh's base-colour bake at 1024, JPEG q85, on `uniform`/`boot`/`face`; the normal and metallic-roughness maps are dropped. ONE figure, 1.78 m, cut into `rig.py` parts for both men (`tools/units/import_meshy_kdf_team.py`): `at_fire` kneeling (2,051 tris) with `kit.launcher` level on the shoulder, `at_spot` standing (2,051) with `kit.binoculars`; two prone corpses at half. **6,754 tris**, 1014928 bytes after the gait pass (321540 encoded). Clips `idle, move, fire, down, wreck`, all `rig.py`'s own. |
| `art/meshes/demo_squad.glb` | `demo_squad` (Combat Engineers, KDF) | `01a0f2fb-6ba7-7245-9bd0-22edca38a2a6` (`--pose a-pose`) | refine `01a0f2fc-8731-76a4-af00-4d4805d08fb1` (2k), remesh `01a0f302-184a-701e-a5c6-daa76f54f83f` at 2,000 | As `at_team`: `demo_a` kneeling (2,061 tris) beside `kit.demo_charge` on the `prop` bone, `demo_b` standing (2,061) with the kit rifle held level at his hung right hand and `kit.cable_spool` worn on the back (the kit drew it through the shins). **6,828 tris**, 1048200 bytes after the gait pass (323484 encoded). Same five clips. |

Measured in this batch: a remesh of a refined task keeps its bake (both
figures arrived with base colour + normal + metallic-roughness); Meshy honoured
the A-pose, helmet, carrier, boots, goggles and knee pads, and returned bent
elbows with upturned palms rather than a straight A-pose — the importer hangs
each arm as one rigid unit about its shoulder ring, so the hands flare
slightly at the wrist. `pnpm validate:meshes` passes with both on the
`NOT palette-checked` line (silhouette IoU still runs and clears 0.88).

---

## GH-298 — the officers (held art, Stage 5 wires it)

Four units, 2026-09-30, three of them Meshy **text-to-3D** through the CLI
(`pnpm meshy`), AI-generated and disclosed per `CONTRIBUTING.md`; every spend is
a line in `art/meshy/ledger.jsonl` (**105 credits consumed** against the 155 the
lead planned and the 310 cap: preview 20 + refine 10 + remesh 5 per figure team,
0 for the command tank, which is a Blender variant of the shipped Lavi). Numbers,
prompts and the credit plan are `docs/art/meshy-prompts-officers.md`, used
verbatim. No unit JSON exists yet, so all four files sit in `HELD_MESH_FILES`
(`packages/app/src/mesh-catalogue.ts`) and draw nothing until Stage 5 of the
field-commanders spec claims them. Under `art/meshy/<slug>-20260930-<task>/`:
each task's `task.json` and thumbnail and the three REMESH `model.glb` files
(the importer's input, ~11 MB each with their 2048 maps) are committed; the
preview and refine downloads are not.

| File | Draws as (Stage 5) | Preview task id | Refine / remesh task id (shipped) | Notes |
|---|---|---|---|---|
| `art/meshes/officer_infantry.glb` | `officer_infantry` (Capt. Maya Pereg, infantry company commander) | `01a0f33e-aa5b-71e4-bd3c-ee5f17fbc82e` (`--pose a-pose`) | refine `01a0f33f-9c56-72af-a11d-009f1def0ced` (2k), remesh `01a0f342-783f-748a-a4ce-88fc2d808a21` at 2,000 (2,041 tris) | **Textured** (`TEXTURED_INFANTRY_TYPES`). Two figures, two people: `maya` standing (1.68 m, patrol cap, the new figure) and `sig`, the signaller, cut from B0b's `at_team` remesh (`01a0f2fd-…`, 0 credits) with a kit whip antenna on his rucksack and the kit rifle. Both bakes in ONE 2048x1024 atlas (1024 a figure, JPEG q85). `tools/units/import_meshy_officers.py`. **7,429 tris** in the shipped bytes (incl. the two half-decimated corpses), 1205456 bytes, 498184 encoded. Clips `idle, move, fire, down, wreck`, `rig.py`'s own; stride sized from `inf_squad.json` until the officer JSON lands. |
| `art/meshes/officer_fires.glb` | `officer_fires` (Capt. Sagi Sharav, forward observer) | `01a0f341-6d50-72a9-b8e8-747cb13c7e5a` (`--pose a-pose`) | refine `01a0f342-41c0-719d-ab81-af6a4e515af0` (2k), remesh `01a0f344-2e47-74ac-bdd3-b050b4075658` at 2,000 (2,075 tris) | As above. Meshy returned Sagi with a helmet and both hands on a rifle across his chest rather than the A-pose asked for; the importer keeps his upper body as one rigid part (no arm cut) and kneels him at a kit laser designator on a tripod (`prop` bone); `rto`, the radio operator, is the `at_team` remesh again with whip and rifle. **7,292 tris**, 1188220 bytes, 488816 encoded. |
| `art/meshes/officer_engineer.glb` | `officer_engineer` (Capt. Dalia Charsit, engineer commander) | `01a0f341-6e1f-7447-afce-b8e055b07548` (`--pose a-pose`) | refine `01a0f342-49ef-747e-b7b2-f3b33c0a0824` (2k), remesh `01a0f344-2e90-70f4-b19f-05fbb19e842f` at 2,000 (2,071 tris) | As above. `dalia` standing (1.70 m, helmet) with a kit mine probe held in the right hand; `sap`, the sapper, cut from B0b's `demo_squad` remesh (`01a0f302-…`, 0 credits) with whip, rifle and a slung kit satchel (`charge`). **7,521 tris**, 1237456 bytes, 495992 encoded. |
| `art/meshes/vehicles/officer_armour.glb` | `officer_armour` (Capt. Ronen Heled, command Lavi) | none (0 credits) | none | **Textured** (`TEXTURED_VEHICLE_TYPES`): the shipped `mbt_lavi.glb` (itself Meshy, above) re-exported by `tools/vehicles/export_officer_armour.py` with a kit commander's cupola, a three-section telescoping mast to z 4.8 m and two whip antennas, each UV-pinned to the paint it sits on and JOINED into the Lavi's own four nodes, so the file keeps the Lavi's bake, material and `turret_pivot`. **8,610 tris** (the Lavi's 8,346 plus the kit parts), 2849668 bytes. Wreck by `pnpm wreck:meshes` (recipe `tracked` + `turret_pivot`). IoU vs `mbt_lavi` **0.525** (limit 0.88): the mast changes the frame the gate fits, which is the whole of R8's answer. |

Measured in this batch: Meshy paints a small sleeve badge on every KDF figure
whatever the prompt says, so the importer scrubs chroma/brightness outliers
under each officer's upper-arm faces before the atlas is built (1,285 / 186 /
262 texels replaced); a GENERATED Blender image is silently skipped by the glTF
exporter, and comparing two `bpy` node wrappers with `is` removed the texture
node itself — the first exports shipped `images: None` and were caught by
reading the GLB's JSON chunk, not by the export succeeding; and a 1.35 m whip
put `officer_fires` under the gate's 6% fill floor (5.2%), because the gate
frames each unit to its own bounds — 0.85 m clears it at 9.1%.

## The A3.2 remainder — the relay hut, the pump house, damage states, the hall wreck and the licensing pass (GH-185, GH-31, GH-157), 2026-10-03

The plan is PR #353 (`docs/art/a32-remainder-plan.md`), approved by the lead on
3 Oct with its recommended defaults: a map symbol for the relay (decision 1A),
both prompts as written (2), the material route for damage states first (3A),
the island cut for the hall wreck (4b), the Meshy tier left as the lead's word
(5). **80 credits planned, 80 consumed, cap 160, no re-roll** — `pnpm meshy --
spent` 1,605 → 1,685 as Meshy reports it. Both buildings are **AI-generated
with Meshy** (text-to-3D preview, 8k refine, remesh at 8,000), disclosed per
`CONTRIBUTING.md`; every prompt is in the committed `art/meshy/ledger.jsonl`.
The remesh `model.glb`, `task.json` and thumbnail are committed as the ramp
set's were; the preview and 8k refine folders (6 MB and ~200 MB each) are not,
and their task ids below are the record.

| File | Draws as | Preview task id | Refine task id (8k) | Remesh task id (shipped) | Size / tris |
|---|---|---|---|---|---|
| `art/meshes/buildings/relay.glb` + `_wreck` | `relay` (Adhal's relay hut, the `y` symbol on all three Umm Zeitoun maps) | `01a10299-4609-75ff-a2b2-9ac0d2fc3b07` | `01a1029a-7e70-7384-abbc-7de44ced7cea` | `01a1029d-7e8c-70cd-9284-f1c9c6822706` (8,000, arrived 7,270) | 4.65 × 4.65 m plan, 10.0 m to the mast tip, parapet at 6.9 m; 7,270 / 12,043 tris; 1.26 / 1.28 MiB Draco |
| `art/meshes/buildings/pump_house.glb` + `_wreck` | `pump_house` (the Rif forward store, `wadi_halam_2_laager`'s `structures[]`) | `01a10299-dca5-7022-93ef-8c3b564692b9` | `01a1029b-39d5-76b8-9c33-77901bb018d8` | `01a1029d-efc7-7546-9ffa-e1ff1d2c774b` (8,000, arrived 7,594) | 3.9 × 5.6 m plan, 3.8 m tall; 7,594 / 6,909 tris; 1.28 / 1.28 MiB Draco |

What Blender did to each (`tools/buildings/export_meshy_ramp.py`, two new
`RampSpec` rows, the same exporter as the ramp set):

- **The relay** came back a square two-storey blockhouse with the lattice mast
  INTACT through the remesh (3,726 vertices above 0.8 of the height — the camp
  lost its mast tip at 10,000 and this one did not at 8,000, which is what a
  lattice buys over a whip), one dish on the mast and one on the roof, the
  ladder, the door with its step. Scaled on HEIGHT, not plan: the roof slab
  sits at 0.69 of the total, so 10 m to the tip puts the parapet at 6.9 m and
  the plan at 4.65 m over its 6 × 3 m footprint — the numbers table's two
  storeys; scaling the plan to 6 m would have made a 12.9 m tower. **The
  dark-opening yaw rule could not read this bake** (board-form concrete is
  dark on every face: the four candidates scored 0.73 / 0.72 / 0.89 / 0.91 and
  the rule picked 270°, which turns the door onto the hidden `-X` face), so
  the exporter gained a MEASURED `yaw` override and the number comes from the
  geometry: the step block makes the ground band of the `-Y` side reach 0.433
  against 0.337 at mid height while the other three sides are flush within
  0.015, and the mast centroid is (−0.277, −0.100), the `-X/-Y` corner. One
  quarter turn puts the door on `+X` and the mast on the camera's near corner,
  where the numbers table asked for it; the auto choice is still printed
  beside the override. `building_facing.py` judges it **directional** (it is
  not in the gate's "not facing-checked" list).
- **The pump house** came back as asked — a one-room shed, single-pitch
  roof, plank door and one window on the front, the tank on its stand beside
  it — and the dark-opening rule reads it cleanly (0.154 on the camera half
  against 0.022 hidden). It keeps yaw 0 by that rule, which puts the tank at
  the far end under this camera, behind the roof line; yaw 90 scores within
  5% and puts the door on `+X` and the tank on the near side, so the measured
  override takes that one too. Scaled on height to 3.8 m (the shanty's own
  lesson), 3.9 × 5.6 m inside the 2 × 2 tiles it replaces. The facing gate
  names it on its passing path as "only 8 glazed px on the larger half — too
  little frontage to judge": its two openings are small, and the rule that
  judges the concrete at 171 px has nothing to measure here.
- Both wrecks are `render_building.collapse()` on the textured pieces, as the
  ramp set's are; no second generation.

**Wiring.** `relay` is a new catalogue entry with symbol `y` and `concrete`'s
numbers to the digit (700 hp/tile, garrison 2, rubble 2, `roe_penalty` 3,
`height_px` 20, `limestone.4`), authored on the two `#` tiles at (15,7)–(16,7)
of `umm_zeitoun.json`, `umm_zeitoun_3.json` and `umm_zeitoun_4.json` (the plan
named two maps; the third, UZ III's own variant, carries the same two tiles
and `umm_zeitoun_variants.test.ts` is what caught it), so all four Umm
Zeitoun missions stand the hut and `umm_zeitoun_4_clearance`'s `raze(crest_top)`
snapshots it unchanged. `pump_house` copies `shanty`'s (120 / 1 / 1 / 2 / 11 /
`dust.1`) with symbol `p` that no map authors — the camp's shape — and
`wadi_halam_2_laager.json`'s `structures[]` names it in place of the shanty.
No loader or sim code moved: `STRUCTURE_SYMBOLS` is derived from the
catalogue. One gate line did: `validate_data.mjs`'s garrison-stance check was
the literal `'#hawsm'` and now reads every catalogue type with a slot. `pnpm
playtest` is byte-identical before and after (every line of the table; the
diff is the `time` line). `tools/src/umm_zeitoun_doctrine.test.ts` pins the
relay's numbers against the concrete's.

**Damage states (GH-31), the material route — 0 credits.** A mesh building
drew pixel-identical at 1 hp and at full until this; it now steps through
`units/building-damage.ts`'s bands on every `structureHit`: 8–6 clean, 5–3
scarred (the wreck charring at `(1 − band/8) × 0.6`, one memoised clone per
template material per band), 2–1 burning (`data/vfx/structure_burning.json`
on the renderer's own timer, the smoke plume at the template's measured roof
height), 0 the existing wreck, which keeps a dying fire for 20 s only if the
building was burning when it fell. `Sim.debugDamageStructure(id, eighths)`
beside `debugDestroyStructure` is what the capture sheet drives, through the
same path a hit takes. The sheet is `tools/src/perf/building-captures.ts`
(`--only=sheet`: `house` and `hall` on `beit_sahwan_outskirts` at every band,
zoom 2.5 and 1.0); the lead judges it. Measured on the hall at zoom 2.5
through the live renderer: the sunlit facade's mean RGB reads 132.8 clean and
117.9 at band 3.

**The hall wreck (decision 4b) — measured, nothing to cut.** The destroyed
source is ONE loose part (`separate(type='LOOSE')` on the raw 1,922,562 faces
yields one object; an edge-connected walk over the decimated 47,861 faces
finds one island), and deleting the UV layer leaves the same decimation floor.
The "thousands of debris islands" in `export_meshy_hall.py`'s own note was a
reading of the GLB's per-face vertex split, not of the mesh; the note now says
so. The wreck ships as it did (47,860 tris, 945 KB Draco), `hall.glb` and
`hall_wreck.glb` byte-identical to `main`.

### The A3.2 licensing pass — repository facts, 2026-10-03

| asset | status | what replaces it |
|---|---|---|
| `TNK_HULL`, `TNK_TURR` (Tiger-derived) | retired 2026-09-25 (`30050389`): every frame re-rendered from `art/meshes/vehicles/mbt_lavi.glb`; the old frames stay in history ("History is kept"). **Correction, 2026-10-06:** an older Tiger set was still tracked at `packages/app/public/assets/sprites/TNK/` and is deleted by the licensing pass (Status above) | nothing — done |
| `JEEP_HULL` (downloaded model, no licence) | re-rendered the same day from `jeep_shoded.glb`, a supplied Meshy asset | nothing — verified |
| `art/src/soldier_kolos.fbx` (Synty) | deleted (`38ea4a20` / `30b069c0`); never shipped | nothing — done |
| `NAMER_HULL`, `NAMER_TURR` (Mutte, CC BY 3.0) | kept, the one permanent attribution (`credits-data.ts`, pinned); still live because the sprite sheet is rendered from the Mutte model while `ifv_namer.glb` is a Meshy Namer | optional: re-render from `ifv_namer.glb` (the TNK route), retiring the credit with the sheet |
| the Meshy commercial tier | **Closed 15 Nov 2026 (GH-933):** "Commercial rights" above. The lead's word that the account was on a paid plan for every generation, read with Meshy's terms of 19 Sep 2026, §3.2. The repository holds that word, not a plan name or receipts | None for ownership. The §2.4 `asset.generator` follow-up: tooling and gate landed in GH-1422; stamping waits on the verified manifest |
| mesh provenance (outstanding item 1) | every Meshy mesh since September has its task ids here and its prompt in the ledger; the per-GLB `credit` gate is still open | recorded, not done here |

## WP-A3.1 batch B8 v2 — `ifv_namer` (GH-179), 2026-10-02

The lead's ruling on the first B8 Namer (`art/namer-props`, PR #339: it read as a
WWII tank destroyer — sloped, low, an old-style turret, too light an olive — and
is not shipped there): re-do it on this branch at about 40 credits, cap 80.
**40 credits spent, no re-roll.** AI-generated (Meshy) and disclosed per
`CONTRIBUTING.md`; numbers and the prompt in `meshy-prompts-units.md` ("Batch B8
v2"). The downloads (54–74 MB at 8k) are not committed; the ledger, `task.json`
and thumbnails are. The CLI gained `--negative` (the API's `negative_prompt`) for
this preview.

| File | Draws as | Preview task id | Refine task id (8k) | Remesh task id (shipped) | Notes |
|---|---|---|---|---|---|
| `art/meshes/vehicles/ifv_namer.glb` | `ifv_namer` (Namer IFV, KDF) | `01a0fb1d-984a-75ee-a4e2-1576a4c39a12` (negative: "tank destroyer, sloped casemate, gun turret, cannon barrel, WWII, vintage, low hull, rivets") | `01a0fb1f-8375-72f5-92f7-eb196c89d804`; **GH-943 L3 (3 Nov): `peel-host.ts` then `pnpm mark:meshes` (the team mark's boxes in the material extras, the flat metal-roughness map dropped and the normal map kept byte-identical; code only, 0 credits, no generative model), kit, wreck and damage re-run; source session `art/src/vehicles/ifv_namer_host.blend`, `save_carrier_blend.py`** | `01a0fb22-2611-760e-934f-b77197039b9a` at 8,000 (arrived 8,048) | **Textured** (`TEXTURED_VEHICLE_TYPES`, already listed): the remesh's 8k base colour, normal and metallic-roughness at 2048 JPEG q85. The preview honoured the hull — tall slab-sided box, bonnet at the front with headlights, flat high roof, skirts over six large road wheels, vertical rear ramp — and STILL grew a gun turret with a barrel over the bonnet, negative prompt or not; `export_meshy_ramp.py` collapses it onto the roof (`turret`, 532 verts) with the whip the remesh kept (13 verts), and seats `kit.rws` (1.0×0.8×0.5, 1.2 m) where it stood (`rws.at`, +0.92 m, roof 3.24 m). Rz 180 (end-plate area +x 0.74 vs −x 0.51: the ramp is the vertical end), 7.3 m from `NAMER_HULL`, tracked split at the measured band. The bake came back desert tan; `sand_olive` pulls its tan band (58% of texels) 22° toward yellow-green at 0.85 sat / 0.82 value, into the Eitan's register. `pnpm wreck:meshes` after; `export_meshy_namer.py` deleted. **7,810 tris** (hull 2,354 / tracks 5,404 / RWS 22), 7.3 × 4.12 × 3.74 m with the RWS. Ring rows re-pasted from `unit-footprints.ts` (1.61, ellipse 1.61 × 1.05). |

**Portrait re-rendered** (`tools/render_unit_portraits.py --only=ifv_namer`).

## WP-A3.1 batch B8 — the lead's 2 Oct follow-ups: the Namer, the mortar, the sniper rifle (GH-179)

Three items, 2026-10-02, approved by the lead after the portrait sheet (about 90
planned, cap 150): **120 credits spent, no re-roll; the Namer's 40 did not ship (see its row)** — preview 20 + refine 15 +
remesh 5 per item, the refine at **8k**, the lead's standing rule since 2 Oct
("every model at MAXIMUM DETAIL"; `style-bible.md` §4). AI-generated (Meshy) and
disclosed per `CONTRIBUTING.md`; every spend is a line in `art/meshy/ledger.jsonl`.
Numbers tables and prompts in `meshy-prompts-units.md` §24–26; what arrived and
what Blender did in `style-bible.md` §15. The downloaded `model.glb` and texture
sources (54–74 MB each at 8k) sit under `art/meshy/<slug>-20261002-<task>/` and
are **not committed**, as B7's were not; the ledger, each folder's `task.json`
and thumbnail are. The two B7 figure remeshes the importer rebuilds on
(`mortar-team-*-01a0f89f`, `sniper-team-*-01a0f8a1`) were re-downloaded from
Meshy for 0 credits inside its three-day window; the same rule applies to them.

| File | Draws as | Preview task id | Refine task id (8k) | Remesh task id (shipped) | Notes |
|---|---|---|---|---|---|
| *(not shipped)* | `ifv_namer` (Namer IFV, KDF) | `01a0fae0-8b20-71c2-bfbb-0a8f4b1c6b27` | `01a0fae2-4538-758c-9314-297369eeeff9` | `01a0fae4-ce58-77b8-bf8a-90a0876f2fef` at 8,000 | **UNUSED — the lead's 2 Oct ruling: the preview read as a WWII tank destroyer (sloped, low, an old-style turret, too light an olive), so the shipped `ifv_namer.glb` stays the 2026-08 image-to-3D hull and a v2 is generated on its own branch (`art/namer-v2`). 40 credits, ledger lines kept.** What this attempt measured, for v2: the remesh's tracked split read 5,202 of 7,790 faces in the track band; the preview put a gun on the glacis (collapsed, 52 verts); the roof ring measured 1.28 m across at (−0.117, 0) in the 7.3 m frame. |
| `art/meshes/mortar_team.glb` (the mortar) | `mortar_team`'s `weapon` on `prop` | `01a0fae0-8f0b-70aa-bc3e-0f4c44e2ec5a` | `01a0fae2-4563-723f-a67a-aa4a8ecc3a8d` | `01a0fae4-ced0-703c-885c-de5d8b3228f7` at 600 (arrived 589) | One mesh — tube, bipod with hand wheels, round baseplate, sight — scaled to 1.40 m on its longest axis, baseplate centre on kit's (0.26, 0) anchor, muzzle +X. **Elevated ~35°, not the prompted 70°**: kept (no re-roll budget at 8k; a tilt of the whole assembly would lift the plate). Textured through the figure's atlas (`import_meshy_crew_team.py`, "B8"): one 2048×1024 `base_color`, figure left / part right, one material. The No.3's kit rifle borrows a uv from the mortar's bake. 0 samples inside any crewman (`launcher_clearance`). Team file 11,766 → **10,743 glTF tris** (the kit plate and bipods go). |
| `art/meshes/sniper_team.glb` (the rifle and the spotting scope) | `sniper_team`'s `weapon` on `snp_a_death_root`, `metal` on `snp_b_death_root` | `01a0fae0-89ab-7725-9fbf-5cfb7ff3af18` | `01a0fae2-45b3-715c-8cc1-eae6c688ccf5` | `01a0fae4-cecf-7493-ac81-22d91d8c5dac` at 600 (arrived 564) | ONE preview carried both, as asked: split by connectivity after welding the remesh's UV-split vertices (before the weld it fell into 361 "islands"), rifle 501 tris / scope 63. The rifle turned muzzle +X (the thinner end), scaled to 1.24 m on its long axis, lying on its own bipod beside the prone head (B7's place); the scope on its tripod 0.30 m ahead of the spotter's lifted face. The standing spotter's kit glasses borrow a uv from the scope's bake so `metal` stays one material; the standing walker keeps its baked carbine. 7,938 → **8,012 glTF tris**; the gait pins (0.972) did not move. |

**Portraits re-rendered** for `mortar_team` and `sniper_team` (`tools/render_unit_portraits.py --only`).


---

## WP-A3.1 stage 2 — the drones and the bike, textured (GH-179), 2026-10-05

Three units re-made through `pnpm meshy` (text-to-3D preview, refine at **8k**,
remesh at the bible's target), shipping each remesh's own bake instead of the
palette: 20 credits a unit for the refine and remesh (60), on top of the stage-1
previews. **AI-generated (Meshy)** and disclosed per `CONTRIBUTING.md`; every
spend and prompt is a line in `art/meshy/ledger.jsonl`. Committed for each: the
refine and remesh `task.json` and `thumbnail.png`, and the remesh `model.glb`
(never a preview's). Every model at maximum detail, simplified only to the
measured triangle caps (the lead's rule, 2 Oct).

| File | Draws as | Preview task id | Refine task id (8k) | Remesh task id (shipped) | Notes |
|---|---|---|---|---|---|
| `art/meshes/vehicles/recon_drone.glb` | `recon_drone` (KDF recon drone) | `01a10c2f-177b-768e-aeb2-690b70446bb2` | `01a10c57-cf0b-75ce-92c0-9574434b8631` | `01a10c59-eede-7009-82ba-125e709bbe8e` at 800 (801 arrived) | Arrived a HEXACOPTER (six arms); six flat rotor-guard rings added in Blender (uv into the motor-cap texel), **945 tris** of the 1,000 cap. 0.9 m real, **drawn 1.35 m** (`SIZE_CLASS["air"]` x1.5). Bake kept at 2,048 (base colour, metallic-roughness, normal). Replaces B0a's palette v2 (`01a0f2aa`). |
| `art/meshes/vehicles/attack_drone.glb` | `attack_drone` (KDF loitering munition) | `01a10c43-ae9f-7219-b923-62eb52ac13fb` | `01a10c79-b7bf-7749-aaa8-1be09178f0f5` | `01a10c7c-2354-70e0-be0e-d47776620bb6` at 800 (789 arrived) | Arrived with a STRAIGHT WING the prompt forbade; cut in Blender (309 faces) on the lead's ruling, slit closed, the four stray store pieces (16 faces) dropped: **474 tris**. Re-measured after the cut: 1.575 m long (1.05 m real x1.5), 0.85 m across the propeller disc, 0.62 m tall. The teal bake (hue ~190) turned onto olive in code (`_teal_to_olive`, 66% of texels). Replaces B0a's palette remesh (`01a0f26d`). |
| `art/meshes/moto_rpg.glb` (the bike) | `moto_rpg` (Armed Motorcycle, enemy) | `01a10c31-ea45-70f1-bef0-b06f3d51d4e2` | `01a10c65-0225-775d-8dfd-e5f11040b216` | `01a10c69-8fc1-740c-acb1-1e25cd415d57` at 1,500 (1,440 arrived) | The bike body rebuilt from the remesh with its OWN material and bake (`bike_material` / `bike_color`, 2,048), not a share of the riders' atlas (see the importer's "THE BIKE'S BAKE"). A stray second front wheel (155 faces), the rear-wheel island and a bedroll on the saddle (45 faces) deleted; both wheels are kit tubes textured from the bike's tyre texel (the remesh's hoops are poor and the front one is welded to a yawed fork). Riders unchanged: B3's `rpg_team` figure. **7,903 tris** of the 8,000 cap. Replaces B6's palette bike (`01a0f631`). |

Through `tools/drones/export_meshy_drones.py` (now the textured path, after
`export_meshy_ramp.py`) and `tools/units/import_meshy_moto_rpg.py`; both drones
join `TEXTURED_VEHICLE_TYPES` / `TEXTURED_VEHICLE_EXEMPT`. Idle stills at 1,400 px
in `docs/art/sheets/a31-parts/<id>-idle.png` (`tools/render_baked_pose.py`, the
bake-keeping twin of `render_clip_pose.py`). **Portraits re-rendered** for all
three (`tools/render_unit_portraits.py --only`).

## WP-A3.1 stage 2 — the hand weapons and crew-weapon parts (GH-179), 2026-10-05

Every kit rifle and procedural launcher left on a Meshy infantry body is replaced
by a Meshy PART: refined at **8k**, remeshed at the bible's crew-weapon number
(400, cap 600; the ATGM post and the recoilless 600), loaded from the ledger's
LAST `kind: remesh` per name, scaled to real metres (Meshy normalises every model
to 1.90 m on its longest axis) and composed into the team's ONE `base_color`
atlas exactly as B8's mortar was — one 1024 slot per part beside the figure's
1024, one material, role `weapon` (`import_meshy_crew_team.py`, "A3.1 stage 2";
the Spike through `import_meshy_kdf_team.py`). **AI-generated (Meshy)**, disclosed
per `CONTRIBUTING.md`; every spend and prompt is a line in
`art/meshy/ledger.jsonl` (numbers and rulings in `docs/art/meshy-prompts-a31-parts.md`).
Committed per task: `task.json` and `thumbnail.png`; the 8k remesh `model.glb`
sources (32–62 MB) are not, as B8's were not. Stills at 1,400 px through
`tools/render_clip_pose.py` (palette-repainted silhouettes) in
`docs/art/sheets/a31-parts/<team>-<clip>.png`.

| Part | Replaces, on | Preview task id | Refine task id (8k) | Remesh task id (shipped) | Notes |
|---|---|---|---|---|---|
| `art/parts/rpg7.glb` (RPG-7) | the procedural RPG on `rpg_team`'s `rpg_fire` (38°) and the kit tube on `moto_rpg`'s pillion | — | — | *on-disk source* `art/blend/enemy/wepons/Meshy_AI_RPG_7_launcher_0903143528_image-to-3d-texture.blend` (Meshy image-to-3D, supplied 3 Sep, 0 credits) | The TEXTURED file by the lead's ruling (every infantry team ships a bake now); `tools/units/export_meshy_rpg.py` decimates 1,954,697 → **559 tris**, 1.27 m overall, muzzle +X, base colour 4096 → 1024. Seated by `_seat_launcher` on the measured shoulder with the hands on its own pistol grip and a solved handle off its forward grip (the figures' arms cannot reach the real forward grip). Optic mirrored to the outboard side: inboard it put 106 → 173 firing-arm vertices in the chest. |
| `sarim_rifle` | every `kit.rifle` (`rig._weapon_parts`) on `militia_cell` ×2, `sarim_rifles` ×3, `rpg_team`'s loader | `01a10c2d-a7b5-750e-a603-6e4030a645a3` | `01a10c51-668c-7167-989e-f821fbb74854` | `01a10c53-aa02-7283-933d-a36bb3e1103a` at 400 (351 arrived) | 0.88 m, **339 tris** (12 sliver faces dropped). Same anchor and yaw as the kit rifle, its length centred on the kit span. Its grip came FORWARD of the magazine (Meshy's, unfixed). |
| `kdf_carbine` | the kit rifle on `mortar_team` No.3 and `yahalom_squad` yah_b; on `breach_team` the figures' BAKED carbines (both men), laid along each baked one's own axis | `01a10c40-aa15-7125-9c3b-2fc18e0a0224` | `01a10c6d-dee5-73ab-bab3-2246e541f8c1` | `01a10c6f-fd2f-71bb-9da3-6955d73f2a16` at 400 (350 arrived) | 0.85 m, **315 tris**: the slack sling, baked safety ORANGE, cut off (35 faces). Not `inf_squad`. |
| `spike_launcher` | the procedural Spike on `at_team`'s `at_fire_forearm_R`, pitch 0 | `01a10c30-4ca3-74b9-befa-ba935597d8b7` | `01a10c5d-97ab-777d-98c9-1775e9c5348d` | `01a10c61-808f-7626-9ebd-8abddc4e01b6` at 400 (410 arrived) | 1.2 m, **350 tris**: the EXTENDED bipod deleted (60 faces; at 25 px it read as a second barrel). Rear face where the procedural sight's eyepiece was; the measured grip and support handle kept, textured from the part. |
| `manpad_tube` | the procedural MANPAD on `manpad_team`'s `mpd_fire`, 78° | `01a10c41-a7cc-7653-a8d8-d549bec79b17` | `01a10c73-d0c2-7786-9026-53fc1dd45155` | `01a10c75-f46e-7277-b9bb-03d72a1f13da` at 400 (355 arrived) | The pointed missile nose cut at the tube's own end and capped flat (the lead's ruling), the hanging orange strap cut (13 faces); then 1.4 m, **354 tris** (the cap triangulated). Fatter than the procedural tube (r 0.089 vs 0.065): it seats only after sliding 0.36 of its length up its own bore, so both hands sit higher than the kit's gripstock did; the support hand on the tube 2 cm ahead of the grip, no handle (launcher_arms 170/175/186 under 196/196/207). |
| `atgm_post` (v2) | `kit.atgm_tripod` on `atgm_cell`'s `prop` | `01a10c4f-a611-776f-9bca-d720f1b947b2` | `01a10c80-1c2d-72be-9217-621d55e07b6a` | `01a10c82-1470-7159-8a6a-d25809fb6c95` at 600 (618 arrived) | Tube 1.2 m (with its rounded front, then cut back to a flat cap), axis 0.74 m up, **633 tris** (611 + the cap triangulated). Its four splayed legs reach further than kit's three: at kit's anchor 8 samples sat inside a kneeling crewman, so the mount slides forward to the first clear anchor (+0.08) plus a 0.08 sway margin: x 0.40. |
| `recoilless_rifle` (v2) | `kit.launcher("rcl_tube")` and the two `kit.tube` rounds on `recoilless_team` | `01a10c4c-319f-710d-9d1d-12d43c8955ce` | `01a10c86-56c3-7145-b9a0-dea4f527b0d8` | `01a10c88-87de-7586-8a66-47c0c2997c3a` at 600 (599 arrived) | Stood on a dirt patch the remesh welded to it: the patch cut (158 faces), the tube, the two rounds (one island, 65 tris) and three grass tufts then separate by connectivity; tufts dropped, the folding front leg cut. 1.1 m, **359 tris** tube + 65 rounds, shouldered from the kneel as before; the rounds by the loader. |

Team files after (glTF tris, before -> after this change): rpg_team 8,724 -> 9,350;
militia_cell 7,746 -> 9,510; sarim_rifles 14,448 -> 15,141; mortar_team 12,291 -> 12,498;
yahalom_squad 12,410 -> 12,617; breach_team 6,864 -> 8,118; at_team 7,408 -> 7,690;
manpad_team 12,806 -> 13,052; atgm_cell 7,228 -> 9,725; recoilless_team 12,432 -> 12,708;
moto_rpg 7,872 -> 8,926. Part of militia_cell's and breach_team's rise is not the part:
the importer at HEAD, rebuilt untouched, already reads militia's boot/uniform counts
the new file does (see `mesh_gait.test.ts`'s note). The atlases: 2048x1024 (figure +
one part) on militia_cell, sarim_rifles, yahalom_squad, breach_team, at_team,
manpad_team, atgm_cell, recoilless_team, moto_rpg's riders; 3072x1024 (figure, RPG,
rifle) on rpg_team and (figure, mortar, carbine) on mortar_team.

## The captured clips, restored (the B7 motion regression), 2026-10-05

`art/mocap/meshy_soldier.json`, `art/mocap/sarim_rifles.json` and
`art/mocap/yahalom_engineer.json` are the bone rotations (and hip path) of the
supplied Meshy bipeds' own animation clips -- `idle`, `move`, `fire`,
`moveFire`, `fall`, `fallAlt`, `down`, `wreck`, `wreckAlt` where each file had
them -- read by `tools/units/extract_mocap.py` straight out of git at
`e31ebdf3` (`git show e31ebdf3:art/meshes/<name>.glb`, blobs `e496063a`,
`ea16d2f8`, `bcdd9106`), the last commit before B7 (#335/#337) deleted or
replaced those GLBs. No geometry, no texture: rotations only. They come from
the same supplied Meshy rig and animation library as those files (see the
`meshy_soldier.glb` row above), AI-generated and disclosed per
CONTRIBUTING.md, and `tools/units/mocap.py` retargets them onto the B7
textured figures of `inf_squad`, `sarim_rifles` and `yahalom_squad`. No new
Meshy task, 0 credits.

## The rifleman, re-rolled for the motion pass (inf_squad), 2026-10-05

B7's `inf_squad` preview came holding its carbine across the chest in both
hands, so its arms and weapon were one piece with the torso and nothing could
ever hold a rifle properly (motion checkpoint, 5 Oct). The lead approved a new
A-pose rifleman (two tries, about 80 credits, 60 spent). AI-generated
(Meshy), disclosed per CONTRIBUTING.md.

| File | Draws as | Preview task id (`--pose a-pose`) | Refine task id (8k) | Remesh task id (shipped) | Notes |
|---|---|---|---|---|---|
| `art/meshes/inf_squad.glb` | `inf_squad` (Rifle Squad, KDF) | `01a10dc6-457d-7034-9be1-0158b4db62c4` (try 2; try 1 `01a10dc6-3a54-761a-96fa-cee22a9d3025` came with its arms raised and a carbine fused on the chest, rejected) | `01a10dd8-a248-766a-8158-85f30a9793ec` | `01a10ddb-d286-7771-8082-7a814ef2076e` at 1,500 | An empty-handed rifleman in a straight-armed A-pose: plate carrier with magazine pouches, knee pads, camouflaged helmet (the bake reads as a cover, so no kit cover was added). Each man carries the `kdf_carbine` part through the B8 atlas path (`HAND_PARTS`). Two importer overrides for his straight, low-hanging arms (`ARM_REACH_Z_F`, `ARM_FLOOR_Z_F`/`R_ARM_BY_TEAM`) and one general guard on the elbow search; the motion pass (`pnpm motion:meshes`) then gives him his hold, kneel and gait. The 8k sources are on disk and git-ignored by path, as B7/B8's were. Prompt in `art/meshy/ledger.jsonl`. |

## GH-746 -- the Rifle Squad as a posed, skinned Meshy figure (the Meshy pilot, f1), 2026-11-01 to 11-09

The lead's 1 Nov rulings: Meshy figures generated POSED with both hands closed on the weapon, skinned to our skeleton,
our code-authored clips kept. **60 credits consumed** of the pilot's 300: preview 20 (`01a19787`), a re-rolled preview
20 (`01a1978a`, not used), refine 8k 15, remesh 5. AI-generated (Meshy), disclosed per `CONTRIBUTING.md`. Prompts, the
preview gate and the spend log: `_coord/inf-meshy-pilot/` in the coordination folder; the ledger lines in
`art/meshy/ledger.jsonl`.

| File | Draws as | Source | Notes |
|---|---|---|---|
| `art/meshes/inf_squad.glb` (and its Draco mirror `assets/meshes/inf_squad.glb`) | `inf_squad` (Rifle Squad, KDF) | Meshy text-to-3D preview `01a19787-765a-76f3-bdd4-0d668a3d1f23`, refine `01a1979f-ddee-74c0-bd28-518e149fff14` (8k), remesh `01a197a3-c729-7075-a09d-0b4f0949c88b` at 10,000 (10,405 tris); `art/meshy/inf-squad-f1-20261101-01a197a3/`, its task.json and thumbnail tracked, the 86 MB `model.glb` (8k bake embedded) git-ignored and backed up off-repo | **Textured**, **skinned** (the one importer that does not bind rigidly): `tools/units/import_meshy_skinned_team.py` normalises the remesh to 1.78 m, measures the joints on the shell, weights it to `rig.py`'s bones by bone heat plus coded corrections (the gun rigid, the fists rigid on `hand_*`, no arm weight on the torso), keeps Meshy's own 0.79 m carbine, and retints the 2048 atlas (olive uniform, dark-brown gloves, tan boots, the cuff to sleeve olive). f0 and f2 are measured scalings of the same body (1.84 m x0.98, 1.72 m x1.08). Clips: `rig.build_clips` (the mocap retarget), `pnpm motion:meshes`, `pnpm gait:meshes`; the upgrade kit re-fitted by the skinned fitter (`export_infantry_kit.py --team inf_squad`, `pnpm kit:meshes -- --teams`). Source beside the GLB: `art/src/units/inf_squad.blend`, the importer's own output scene. Shipped Draco 1.89 MiB (the rigid figure: 1.60). |

## GH-826 unit Yahalom -- the Yahalom Engineers on the Combat Engineers' body, 2026-11-15 to 11-17

Infantry upgrade unit "Yahalom" (the lead's approval of 15 Nov 2026 on GH-826: one body on `meshy-6`, 75 credits
planned, hard cap 140). **40 credits consumed, nothing of them shipped**: preview 20 (`01a1e05f`) and a re-rolled
preview 20 (`01a1e06b`) both carried the carbine level across the chest with no stock at the shoulder, the same gate
check twice: the plan's systematic stop. No refine, no remesh and no part reference was bought. The lead's ruling of
15 Nov: the approved fallback, the `demo_squad` body (`01a1d151`, registered in the section below) at 0 further
credits, scaled to `yah_a` 1.76 m (+6 % girth) and `yah_b` 1.86 m (-2 %). AI-generated (Meshy), disclosed per
`CONTRIBUTING.md`. Prompts, the preview gates and the spend log: `_coord/infantry-upgrade/yahalom/` in the
coordination folder; the two ledger lines (`yahalom_squad_body`) in `art/meshy/ledger.jsonl`; the previews' `task.json`
and thumbnails under `art/meshy/yahalom-squad-body-20261115-*`.

## GH-826 unit 1 -- the Combat Engineers as a posed, skinned Meshy figure, 2026-11-12 to 11-13

Infantry upgrade unit 1 (the lead's approval of 12 Nov 2026 on GH-826: one body on `meshy-6`, cap 100 credits).
**60 credits consumed**: preview 20 (`01a1d147`, failed its gate: mid-stride, the gun across the chest), a re-rolled
preview 20 (`01a1d14c`), refine 8k 15 (`01a1d14f`), remesh 5 (`01a1d151`). AI-generated (Meshy), disclosed per
`CONTRIBUTING.md`. Prompts, the preview gates and the spend log: `_coord/infantry-upgrade/demo-squad/` in the
coordination folder; the ledger lines (`demo_squad_body`) in `art/meshy/ledger.jsonl`.

| File | Draws as | Source | Notes |
|---|---|---|---|
| `art/meshes/demo_squad.glb` (and its Draco mirror `assets/meshes/demo_squad.glb`) | `demo_squad` (Combat Engineers, KDF) | Meshy text-to-3D preview `01a1d14c-7e15-76f3-a5fd-974ddd514a3b` (re-roll 1; the first preview `01a1d147-8c11-735d-aaf3-bef50367f997` was rejected), refine `01a1d14f-f163-70cd-ad35-63974b6f0f65` (8k), remesh `01a1d151-ef1e-7367-8496-de718e0a7907` at 10,000 (10,403 tris); `art/meshy/demo-squad-body-20261112-01a1d151/`, each run folder's task.json and thumbnail tracked, the `model.glb` files (8k bake embedded) git-ignored and backed up off-repo | **Textured**, **skinned**: `tools/units/import_meshy_skinned_team.py`, the `demo_squad` row, as the Rifle Squad's. `demo_a` (1.84 m, x0.98) and the leader `demo_b` (1.74 m, x1.08) are measured scalings of the one body (1.79 m). What is NOT Meshy's, all of it code in that row (the lead's rulings of 13 Nov 2026): a collapsed stock grafted onto the carbine's bare buffer tube (76 triangles a man; the carbine 0.625 -> 0.680 m on the base body, the team's own gun-length band); the baked sight unit and front sight folded flat onto the rail (so the kit's optics seat on it); the sleeve insignia Meshy baked against the prompt (a dark patch with a round emblem, a chevron patch, shards on the shoulders) retinted to the sleeve's olive and the carrier's coyote. The 2048 atlas is retinted as the Rifle Squad's (olive uniform, dark-brown gloves, tan boots, coyote carrier). Kit props: the satchel charge and the leader's cable spool (`kit.py`, code). Clips: `rig.build_clips` (the mocap retarget), `pnpm motion:meshes` (`work`: the worker kneels over the charge with the carbine in both fists), `pnpm gait:meshes`; the v7 kit re-fitted (`export_infantry_kit.py --team demo_squad`, `pnpm kit:meshes -- --teams`). Source beside the GLB: `art/src/units/demo_squad.blend`, the importer's own output scene. |

## Rifle Squad kit parts, v7 set (GH-746 / GH-826, 9 Nov 2026)

The 21 approved parts the Meshy Rifle Squad's upgrade kit is fitted from: `art/parts/inf_kit/v7/<part>.glb` with the
`.blend` that made it (`kit_parts_report.json` beside them carries each part's mount, size and triangles). Raw Meshy
outputs for provenance: `meshy-models/art/meshy/inf-squad-kit-*` (task folders dated 20261109). Each part was
remeshed/cut/sealed headless in Blender 5.2; "built" parts are modelled in Blender from primitives. Licence: as the
supplied Meshy assets above (item 1 of the open list applies to the Meshy-derived rows).

| Part | Made from | Tool | AI | Licence |
|---|---|---|---|---|
| `carrier` (`art/parts/inf_kit/v7/carrier.glb`, 2,299 tris) and `carrier_src` (the 2,474-tri approved part, kept beside it) | Meshy K1 (`inf-squad-kit-k1-m71-20261109-01a1c08b`, remeshed); the shipped `carrier` is `carrier_src` through a Blender Decimate (collapse, ratio 0.9301) to hold 7,200 per figure | Meshy web export, Blender | **Yes** | As the Meshy assets |
| `mag_pouch`, `radio_pouch`, `grenade_pouch` | Meshy K2 (`inf-squad-kit-k2-20261109-01a1c032`) | Meshy web export, Blender | **Yes** | As the Meshy assets |
| `radio_panel`, `radio_pack` | Meshy K3 (`inf-squad-kit-k3-20261109-01a1c033`) | Meshy web export, Blender | **Yes** | As the Meshy assets |
| `red_dot` | Meshy K6a (`inf-squad-kit-k6a-20261109-01a1c005`) | Meshy web export, Blender | **Yes** | As the Meshy assets |
| `scope` | Meshy K6b (`inf-squad-kit-k6b-20261109-01a1c005`) | Meshy web export, Blender | **Yes** | As the Meshy assets |
| `nvg_mono` | Meshy tube (`inf-squad-kit-nvg-mono-20261109-01a1c042`) + a built J-arm | Meshy web export, Blender | **Yes** | As the Meshy assets |
| `throat_protector`, `groin_apron`, `battle_belt`, `phone_case`, `laser`, `suppressor`, `weapon_light`, `nvg_bino`, `headset_l_built`, `headset_r_built`, `counterweight`, `ir_strobe` | built from primitives | Blender 5.2, headless | No | Ships (project licence) |
