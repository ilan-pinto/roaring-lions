# Adding content: the full text

Moved verbatim from `CLAUDE.md` (origin/main `f946bb16`, 2026-10-25) when that file was slimmed to its rules.
The rules distilled from these passages stay in `CLAUDE.md`; this file keeps the measurements, history,
reasoning and superseded statements behind them, unedited. Nothing here has been pruned yet.

<!-- CLAUDE.md lines 140-177, section "Adding content" -->

## Adding content

**Any change to sim content moves the epoch's fingerprint (GH-2208).** Units, structures, maps (not their `backdrop` or `land` block), missions (not their
name, briefing, objective text, labels or `say` text), formations, the versus files, postures, challenges, computer levels and start layouts are folded
into `SIM_EPOCH_RECORD.fingerprint` by `tools/src/sim_epoch.test.ts`. A PR that changes one turns that test red until it writes the new
fingerprint and a `// Epoch N, fingerprint F: why` history line in `packages/sim/src/sim-epoch.ts`, saying whether the epoch moves. Bump it
when the change alters play, because a mid-mission save made before it would otherwise resume into other rules. Keep it when it does not.
The failing assertion prints the new fingerprint.

**A unit:** JSON in `data/units/`, validated against `unit.schema.json`, must pass `pnpm balance` within the cost-curve tolerance band, and needs a GLB under `art/meshes/` (with its `.blend` source) that survives `pnpm validate:meshes` (including the silhouette IoU check), an entry in `packages/app/src/mesh-catalogue.ts`, and a Blender portrait from `tools/render_unit_portraits.py`. `tools/src/mesh_roster.test.ts` fails if any unit id has no GLB on disk, a vehicle lacks `idle`/`wreck`, or a team lacks `down`/`wreck`. (`pnpm validate:assets`, the sprite-sheet gate, was retired with the sheets in WP-A3.3: it walked only `assets/sprites/`.) A priced, art-less unit is staged in `docs/campaign/special_units/<wp>/`, is fitted on CI via `validate_balance.py --also`, and is guarded by `tools/src/e5_staged.test.ts` (schema-valid, not half-landed); it moves to `data/units/` in the same commit as its art.

**The `.blend` exception for Meshy-made skinned figures (the lead's ruling of 22 Nov 2026, GH-1438).** The rule above, a `.blend` beside every GLB, has one named exception: a Meshy-origin skinned figure keeps its source OUT of the repository. Today that is the civilians, `art/meshes/civilians/*.glb` (`civilian_child`, `civilian_woman`, `farm_worker`, `office_worker`), and the three added under GH-1438 (`civilian_elder`, `civilian_mother`, `civilian_labourer`). The source lives in `art/blend/civilian/`, which `.gitignore` excludes (`art/blend/`, line 78; `git check-ignore -v art/blend/civilian/x.blend` names it), so it exists only in the main checkout and in the lead's Drive backup (`ART_PIPELINE.md` section 8). What must exist instead: a row in `docs/ASSET_PROVENANCE.md`, the tracked `art/meshy/<task>/task.json` records for every Meshy call that made the figure (the four supplied civilians predate this and have none; their row records them as supplied exports), and the importer, `tools/import_meshy_civilians.py`. No test or validator checks that a `.blend` exists beside a GLB (`validate_mesh_assets.py`, `tools/src/mesh_roster.test.ts` and CI do not look), so nothing enforces the rule and nothing flags the exception: this paragraph is the record. The exception does not cover kit-built or Blender-authored art, nor a Meshy body that is cut or modified in Blender (`inf_squad`, `mortar_team` and the others keep a tracked `.blend` under `art/src/`).

**A mission:** JSON in `data/missions/`, validated against `mission.schema.json`. Must declare its ledger contract — `requires` and `produces`. Target 5–7 minutes of play, and **the schema enforces it now** — the 25 allowance for the old 12–20 Beit Sahwan missions is gone. `target_minutes` is 5–7, capped by an `if/then/else` at the schema root rather than by a plain `maximum`, because there is exactly one exemption and it is named in the schema: `beit_sahwan_0_tutorial` at 12. The tutorial is not a campaign mission (it produces no ledger keys), its length is 12 teaching steps in `data/tutorial/beit_sahwan_0.json` rather than a timer (nine since GH-345, plus the field camp's three since GH-184: queue two squads, set a rally, clear an enemy from the camp gate), and its `survive_until` 720s primary is a backstop that ejects a stalled player — so 12 declares the backstop, with `time_limit_s` 1440. `tools/src/tutorial_camp_world.test.ts` walks the three camp beats headlessly. No headless instrument can measure a step machine driven by player input, so cutting it to 7 would be fitting a number to a ceiling with nothing behind it. Nothing in the runtime reads `target_minutes` at all: it is a claim, and the schema is the only thing that checks it. **And it declares `time_limit_s` (#540), at least twice `target_minutes`.** When it runs out with a primary still open, `checkEnd` ends the mission as a defeat whose `defeatCause` is `withdrawn` (not a new `result`, and an internal id only: the player reads "Out of time — <objective> was not finished", and no string says "withdrawn", a guard in `player-wording.test.ts`); the last minute is announced once in the feed and counted down in the strip ("Time left 0:59"), never earlier. `validate:data` (`tools/validate_time_limit.mjs`) holds the floor and a 60 s clearance over every primary deadline, so a losing mission still loses on its own clock; `pnpm playtest` holds a 120 s and 20% margin over the slowest 30-seed win and prints one `time limit` line per mission with a winning plan (26 of 27; the tutorial has none). The tightest is Wadi Halam IV (840 s against a 689 s win, 151 s of headroom, 14 Oct). The limit counts sim ticks and lives in the runtime, so it moves no sim pin; two no-orders witnesses (Beit Sahwan I and III) lose by it on all 30 seeds.

**A VFX emitter:** JSON in `data/vfx/`, validated against `vfx_emitter.schema.json`. Palette keys only, never raw hex.

**UI:** colour comes from `data/palette.json` like everything else. A Vite
plugin publishes it as `--rl-*` custom properties; `packages/app/src/ui/theme.css`
is the only file allowed to name one, mapping them to semantic tokens (`--ink`,
`--bad`, `--band-mission`). Everything else uses the semantic names or the
`.rl-good`/`.rl-bad` classes. `pnpm validate:ui` rejects a hex or `rgba()`
literal anywhere in UI source, with no allowlist — use `color-mix()` for
translucency. Fonts are self-hosted in `assets/fonts/`; never a CDN.

**A map's versus rules:** `data/versus/<map>.json` (`versus_rules.schema.json`), each end's camp and the income zones for a KDF v Sarim room; one file per matchup map.

**A map's land block (GH-3187):** an optional `land` block in `data/maps/<id>.json` (`map.schema.json`) says how the map's land is DRAWN, one key a part: `cliffs: "blocks"` (the `^` cliff edges cut into stepped blocks), `plants: "clumps"`, `ground: "calm"`, `trees: "olive"` (the tree the map grows where its theme grows its own). Presentation only: `parseMap` hands it to the app as `ParsedMap.land` (null without one), the sim never reads it, and it is left out of the sim-epoch content pin like `backdrop`. A key left out draws that part as before. The data gate (`tools/validate_land.mjs`) allows a block on `highland` maps only, and `cliffs` only with `^` tiles and an `elevation` grid. The four Tel Marum maps (`tel_marum`, `_1`, `_2`, `_3`) carry one (`map.test.ts` pins the list): a map is given its block one at a time, after the lead has seen that map's own picture. All four parts draw (`terrain-rendering.md`: "Plants in clumps", "Cut cliffs", "A map's own tree", "Calm ground"). `ground: "calm"` is the land ground program on High and Medium and the calm tones on today's program on Low; it adds 10.6 MiB of ground textures on High and Medium (`pnpm perf:memory`).

**Turning a map's `plants: "clumps"` on:** write the key, then run `pnpm content:manifest -- --write`. The manifest then lists, on that map's line, the tiles the fight is written at in every mission and versus file that uses the map (`authored`: placed units, garrisons, structures, camps, tunnel routes, a versus mode's ground, and where a force sets out from). The app keeps the clumps' trees off those tiles, the map's markers, its zones of 100 tiles or fewer and its lanes (`packages/app/src/tree-clear.ts`). `validate:data` refuses a stale manifest, so a mission edited later cannot leave a tree on its new position. Three pins move with the first map: the empty list in `map.test.ts`, and the two "lists none yet" checks in `land-clumps.test.ts` and `content_manifest.test.ts`. Read "Plants in clumps" in `terrain-rendering.md` first.

**A map:** JSON in `data/maps/`, validated against `map.schema.json`. A character grid (`.` open, `1`–`3` cover, `#` building, `^` rock ridge, `b` boulder field) plus named markers and zones — authorable in a text editor. The loader is `parseMap` in `@lions/data`, and `applyTerrain(map, sim)` is the one way its mechanical layer reaches a `Sim` — use it rather than writing a fourth cover loop. `^` is the only blocked tile that is not a building: impassable, sight-blocking, and with no HP, garrison or ROE penalty. `b` is the only symbol whose passability depends on WHO is asking — open ground on foot, a wall to anything wheeled or tracked — and deliberately nothing else: no cover, no sight-blocking, no HP, not destructible. T1-C gave it a `boulder` decor family, and `tel_marum` is the first (and so far only) map to author any: the corridor at x=10-11, y=12-17 plus a scree apron at x=9-12, y=18. It is carried by a second blocked mask (`blocked | boulder`) rather than by `blocked`, since `FlowField.compute` already takes the mask as a parameter; `Sim.fieldFor` keys its cache by `(goal, domain)`, and on a map with no `b` the two masks are the SAME ARRAY, so no second field is ever allocated. What counts as a vehicle is `mobility.wheeled`, an authored boolean defaulting to `!FOOT_ROLES.has(role)` — **`FOOT_ROLES` alone is wrong here, both ways**: it contains `artillery`, so `rocket_battery` (a Grad on a 6x6 truck) sets `wheeled: true` in JSON; it contains `engineer`, so `dozer_d9` (a tracked bulldozer) sets `wheeled: true` too (GH-598); and it lacks `aa`, so `manpad_team` (two men and a launcher) sets `wheeled: false` (GH-247). `tools/src/boulders.test.ts` pins all three, the Grad against `mortar_team` and the D9 against `demo_squad`, each sharing its role and genuinely foot. An optional `elevation` grid gives each tile a height 0–9, one digit per tile, same dimensions as `rows`; absent means flat. It is orthogonal to the terrain symbol on purpose — a symbol table can express ridges but not valleys. E1 stores and draws it at 10 px per level; line of sight reads it — high ground sees over lower obstacles, and every blocking tile, rock or building, stands two levels above its own ground; a low-profile obstacle like a fence never blocks sight at all, but the ground it stands on still does. Since T1-A **pathing reads it too**: `FlowField.compute` takes the elevation grid and charges `UPHILL_PER_LEVEL` (tuning.ts, 10 — one level of climb costs one extra tile of ground) per level CLIMBED, while descending is free. That asymmetry is the design: high ground is expensive to attack and cheap to withdraw from. Sight RANGE still does not. Two things about slope are counter-intuitive and were measured rather than reasoned. First, **a climb telescopes**: every monotone route to a fixed height pays the same total wherever it crosses, so slope only reorders routes over ground that rises ABOVE its destination and comes back down — a rim, a spur, a hill. Second, **inverting the sign changes no route at all**; it shifts every cost by `UPHILL_PER_LEVEL * (h(tile) - h(goal))`, a term independent of the path, so the optimal-route set is untouched and only the cost NUMBER moves. The walk tests and the relief replay all pass with the sign flipped; the mirrored cost pair in `packages/sim/src/flowfield.test.ts` is the only guard on it, and that file's header carries the measurement. `costAt` is the sign's one behavioural reader, via `selectBreachTarget`'s detour test, where slope eats up to 50 of the 100-unit `BREACH_DETOUR_SLACK` on Tel Marum. Terrain needs two levels or more to obscure ground troops, since a one-level rise sits exactly at eye level, and nothing sees further for being higher — elevation affects what you can see over, never how far.

**Registering a map or a mission (B6-6).** A new file in `data/maps/` or `data/missions/` is registered in ONE place, the eager registry `packages/data/src/content.ts` (an import and a `maps` / `missions` entry; its order is the Free Play picker's and the versus list's), and then `pnpm content:manifest -- --write` regenerates `packages/data/src/content-manifest.ts`: the synchronous manifest the app's entry chunk reads (map names; per mission its name, map, objectives' type and primary, ledger contract and tagged placements) and one loader per file. `pnpm validate:data` regenerates it and fails on any difference, and `index.test.ts` pins the registry to the directories. No map or mission JSON is on the entry chunk any more (the ceiling `MAIN_CHUNK_MAX_BYTES` stays, the lead's ruling): `@lions/data` exports the manifest only; Node (tools, tests, the harnesses) and lazily loaded app chunks import `maps` / `missions` from `@lions/data/content`; the entry loads a file by id through `@lions/data/content-lazy` (`loadMap`, `loadMission`, wrapped in `importWithRetry`). `packages/app/src/content-wiring.test.ts` walks the entry's static import graph and goes red if it reaches a map or mission JSON again. A field the shell needs before a mission is chosen goes into the manifest (`tools/content_manifest.mjs`'s `missionSummary`), never back onto the entry as the whole JSON.

**A campaign or town arc:** design before JSON. Three design agents in
`.claude/agents/` run in order and hand to `mission-author` and `playtest`:
`campaign-designer` (premise → Mission Design Document: plot options, mission
ladder, asset manifest with every row PRESENT-with-path or MISSING-with-gate),
`narrative-designer` (the Shai/Idit two-voice briefing in beats, objective
labels, radio/EVA lines each carrying a `live | schema | engine` status, GDD
§11), and `level-scripter` (Event-Condition-Action rows in the schema's real
shapes, the AI director's cadence, in-level twists classified by what the
runtime can do, a gap report). The contract they write against is
`docs/campaign/README.md`; the story is `docs/campaign/storyline.md`; a dated
digest of what the runtime can express sits beside them. Two facts they exist to
stop anyone forgetting: the only text a mission can show is `name`, `briefing`,
`objectives[].text` and a trigger's `label` (≤ 48 characters, no full stop) --
what the player reads in the feed when it fires. An unlabelled trigger shows
nothing, `remove` triggers are silent, and `validate:data` refuses a shipped
non-`remove` trigger without one. The locale catalogue keys that text by id, so
`validate:data` also refuses a trigger with a label or a `say` line and no id, of any
kind (the feed shows a `remove` trigger's label too, when it has one), and an
objective or trigger id used twice in one mission (`narrativeIdFailures`, GH-2455).

---

## A cosmetic (GH-1416; the shelf that sold them is gone, GH-2043)

JSON in `data/cosmetics/<id>.json` against `cosmetic.schema.json`, registered in `@lions/data`'s `cosmetics` (`index.test.ts` pins the array to the
directory). There is no shelf item, store-item schema or lock to add; what a kind needs besides is in its own bullet below (a frame or a badge
is also an import in `packages/data/src/avatar.ts`). The game is sold once and has no store (the lead, 4 Dec 2026,
GH-2043), so `data/store/shelf.json`, `data/store/shipped.lock` and `data/schemas/store_item.schema.json` are gone, and
`tools/src/no_paid_surface.test.ts` fails if any of them, or any `.json` or `.lock` file at the top of `data/store/`, comes back. The cosmetics stay, because
the avatar resolution (`packages/data/src/avatar.ts`) and the account server's profile (`packages/worker/src/account/profile.ts`, which parses
a member's owned ids through `cosmetics.ts`) still read them. Nothing grants one today: no code writes `wallet.cosmetics`, so no member owns a
cosmetic and a new one is reachable by nobody until a grant is built. The design and its guards are
`docs/superpowers/specs/2026-11-15-cosmetics-shelf-design.md`; its shelf, prices and paid-coin rulings are history.
- `tools/validate_cosmetics.mjs` (run by `validate:data`) holds three cross-file rules, and `tools/src/validate_cosmetics.test.ts` turns each red:
  a cosmetic's id is its file's name, and no two files share one; `label` and `blurb` are keys in en.json, and exactly `shelf.item.<id>.name`
  and `shelf.item.<id>.blurb` for the cosmetic's own id; no two cosmetics of one KIND name the same `art` id (a banner and a badge may share one).
- The schema is closed (`additionalProperties: false`, `kind` one of crest, frame, badge, banner) and shares no property name with `unit.schema.json`
  beyond `id`, `label`, `blurb` and `art`; guard C1 in `tools/src/validate_cosmetics.test.ts` holds both, with the mutation that turns each red. There
  is no price and no grant field.
- A kind's art is checked by the slice that landed it, not by the validator: a crest's SVG and preset (C3), a badge SVG (C4). Banner art is
  checked by nothing and wired to nothing: C5 (a banner's diorama variant) never landed, and the two banners' art ids name no data file.
- No check holds a shipped id as permanent as such any more: the lock that did is gone (the PR 2088 review note). Crests, frames and badges are still
  pinned by literal ids (`packages/data/src/avatar.test.ts`, `tools/src/avatars/shelf_crests.test.ts`, `tools/src/badges/badges.test.ts`), so a
  rename or deletion of one goes red there; the two banners are held only by the counts (16, and per kind) in `tools/src/validate_cosmetics.test.ts`.
  A rename touches the file, its id, its en.json keys, its `@lions/data` import, and for a crest its `cosmetic:` in `data/avatars/presets.json` or
  for a frame or badge its import in `packages/data/src/avatar.ts`. Once a grant exists, a member's `wallet.cosmetics` may hold an old id (the server
  reads an id it does not know as owning nothing), so treat a shipped id as permanent by hand.
- **Crests and frames (C3a).** A shelf crest is a preset of `family: "shelf"` (`cosmetic: <id>`) in `data/avatars/presets.json`, its SVG generated by
  `tools/avatars/build_shelf_crests.mjs` into `assets/ui/avatars/shelf/` (NOT the pinned twelve's directory; `tools/src/avatars/shelf_crests.test.ts`
  holds files, presets and crest cosmetics both ways, the palette, the 96-unit charge radius and the 18-unit floor). `@lions/data`'s `avatarPresets` is the
  FREE catalogue only, so the picker and the Worker's set-avatar route cannot take a shelf crest; `resolveAvatar` takes an `owned` set and an unowned shelf
  crest or frame resolves as no choice (the default crest, no frame). A frame is the cosmetic's own `art` token drawn as `data-frame` on `.rl-avatar`
  (`theme.css`, `--frame-*` tokens). The three Ari'im crests carry the GH-1096 stencil scaled to 0.98, 0.5 and 0.42, so the stencil's own cutouts fall under
  18 units there, as `crest-lion`'s do (a named exemption in the test).
- **Unit badges (C4a).** The nine SVGs in `assets/ui/badges/` are generated by `tools/badges/build_badges.mjs` (`currentColor` only, 24-unit viewBox, no token or
  hex) and held by `tools/src/badges/badges.test.ts` against the badge cosmetics' `art` ids both ways. **Guard C8** is `tools/badges/badge_shapes.mjs`:
  `looksEarned(svg)` refuses a closed path that is a star (five or more points alternating outer and inner: the kit sign is a hexagram) or a chevron band (the
  veterancy mark). Its test feeds it the game's REAL kit sign (`starOfDavidPath`) and constructed shapes, so it is seen to go red; the reader throws on any path
  command but M, L and Z rather than pass a shape it cannot read. A reviewer still signs the look (ST8 T6). Drawing a badge on the four icon surfaces is C4b.

