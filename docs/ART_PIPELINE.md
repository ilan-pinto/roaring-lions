# Roaring Lions — Art Pipeline Specification

**Status:** draft v1 · feeds `CLAUDE.md` · scope: visual production only

---

## 0. The governing idea

A source-available RTS has two art problems that look unrelated but share one solution:

1. Claude Code cannot draw.
2. Contributed art from many hands drifts into visual mush.

The solution to both is that **nobody hand-authors a sprite.** Contributors submit a `.blend`; CI renders it against a rig nobody can modify and quantizes it to a palette nobody can extend. Consistency stops being a matter of talent or taste and becomes a build step. This is how the original Command & Conquer and Red Alert were made, and it is the only approach that survives contact with strangers on the internet.

**That is the SPRITE path, and since 2026-09-14 it is not the only one.** A mesh asset — every `art/meshes/**/*.glb`, which is what the three.js backend actually draws — is not baked at all. It ships geometry plus either a palette ramp colour or a supplied `base_color` texture, and it is **lit at runtime by one sun**: a single `DirectionalLight` on the render rig's own azimuth and altitude, a hemisphere bounce, a map-wide shadow map and screen-space ambient occlusion (`packages/render/src/three/lighting.ts`, `post-chain.ts`, and the spec at `docs/superpowers/specs/2026-09-14-lit-renderer-design.md`). So consistency for a mesh comes from sharing the scene's light rather than from sharing a bake — which is the same idea, moved from build time to frame time, and it is why the rig's sun angle is a number both halves of the pipeline read.

The corollary, which is the single most important thing in this document: **at 40–80 px on screen, model quality is nearly irrelevant.** What players read as "good art" is lighting, palette, VFX, animation, and terrain density. Four of those five are code or data. Budget accordingly — the money goes to hero assets and the effort goes to effects.

---

## 1. Visual identity

**Projection:** 2:1 dimetric, orthographic, camera elevation **30°** (`asin(0.5)`).

It is 30°, and it is derived rather than chosen. For an orthographic camera at azimuth 225°, a ground square projects with `height / width = sin(elevation)`. The renderer draws `isoX = (x − y) · TILE_W / 2` and `isoY = (x + y) · TILE_H / 2`, so the grid needs `TILE_H / TILE_W = 32 / 64 = 0.5`, and therefore `sin(elevation) = 0.5`.

**Not `atan(0.5)` = 26.565°.** This document argued the opposite for months and six render scripts implemented it, each with its own `DIMETRIC_ELEVATION` constant and one with a comment calling it "the exact" 2:1 elevation. Its sine is 0.4472, so every sprite sat on a ground plane 10% too shallow for the tiles it was drawn on. Measured, by rendering a unit ground square at both angles:

```
atan(0.5) = 26.565 deg   ground square 360x162 px   height/width = 0.4500
            30.000 deg   ground square 360x180 px   height/width = 0.5000
```

Nearly invisible on a unit, which is small and not grid-aligned. Not invisible on a building, whose base *is* a tile diamond. The constant now lives once, in `tools/dimetric.py`, and `tools/test_dimetric.py` fails if a render script grows its own copy.

**Scale:** one tile is **3 world units** (`UNITS_PER_TILE`), and a unit's manifest `scale` is derived from its declared real size, never typed. Literal scale is not available at both ends of the roster — a 7.6 m tank would cover 2.5 tiles and a 0.5 m quadcopter fifteen pixels — so each unit declares a **size class**, and the compression lives in one table in `dimetric.py` rather than in a hand-tuned constant per sheet.

**Light:** hard near-noon sun, azimuth 135° / altitude 55°, defined once in `tools/dimetric.py` and built by `build_lights()`. Long enough shadows to read volume, short enough that adjacent units don't shadow each other on the grid.

**Mood:** sun-bleached limestone, dust ochre, olive drab. Deliberately desaturated — the desaturation is what makes VFX pop, so it is a mechanical decision, not only an aesthetic one.

**Alternate palettes:** thermal and night-vision variants for night missions. Applied as a runtime remap over the same sprites, so they cost no extra art. They are also mechanically meaningful, since they change what the player can detect — which ties the game's best-looking moments to its best systems.

---

## 2. Palette — `data/palette.json`

The palette is the authored-colour source for UI, team colours, VFX keys, ramp albedos and terrain tones. **It is not a per-pixel guarantee on the three.js backend, and has not been since 2026-09-14.** Adding a colour is still a version bump and a project-lead decision, not a PR.

What changed and why, because the rule this replaces was load-bearing for a year. §0's per-pixel guarantee forbade antialiasing ("a blended edge pixel is by definition not a palette colour"), blending, real lights, shadow maps and tone mapping. Measured on `main` the day it was retired, a real frame was **24.5%** exact palette colours at a force close-up and **11.3%** in a town fight, across 29,705 and 52,227 distinct colours — so the rule was protecting a tenth to a quarter of the frame and costing the rest everything a lit renderer needs. The full argument, the nine captures it was made from and the five-phase plan are in `docs/superpowers/specs/2026-09-14-lit-renderer-design.md`.

What did NOT change:

- **The art gate still holds authored colour to this file.** `pnpm validate:meshes` palette-checks every kit-built GLB's render, reserved bands included. (Until WP-A3.3 the sprite gate, `tools/validate_assets.py`, did the same for every sheet in `assets/sprites/`; the sheets are retired, and its checks survive as the library the mesh gate imports.)
- **`pnpm validate:ui` is untouched.** No colour literal in UI source, no allowlist.
- The named exemptions (`TEXTURED_BUILDING_TYPES`, `TEXTURED_DECOR_FAMILIES`, the campaign board, and terrain's albedo half) are all still named, and still say what they cover.

What DID change, in what a hex means:

- **Authored colour still comes from here, as the INPUT to lighting — not as the output.** A palette hex is decoded to linear, lit, ACES-compressed and re-encoded to sRGB before it reaches the screen, and ACES at exposure 1.0 is not the identity: measured, `#14150F` (`shadow.1`, the clear colour) photographs as `#050503`, 15/255 darker than `main` drew it (spec deviation 7). A saturated key is pulled further than a desaturated one, and a lit surface can land above its authored value as easily as below. The old pass-through pipeline made "authored hex equals screen hex" true by refusing to light anything; the lit pipeline gives that up on purpose, and the palette's job is now to say what a surface *is*, not what a pixel *reads*.
- **One consequence worth naming: the overlay tier is tone-mapped and the DOM HUD is not.** HP bars, selection rings, badge numerals and zone outlines are world geometry, so they go through ACES with everything else; `pnpm validate:ui`'s CSS colours are painted by the browser straight from `--rl-*`. An HTML swatch and an in-world overlay authored from the same palette key therefore no longer match exactly. See the spec's Phase 4 note for the two options.

42 colors. Locked.

| Band | Slots | Role |
|---|---|---|
| limestone | 5 | terrain, masonry, concrete |
| dust | 4 | sand, roads, rubble, particulate |
| olive | 4 | KDF hulls, uniforms |
| gunmetal | 4 | weapons, tracks, industrial |
| shadow | 3 | cast shadow, occlusion, night base |
| scrub | 2 | sparse vegetation |
| water | 2 | sky, sea, cisterns |
| **vfx (reserved)** | 5 | **runtime only** |
| **team (reserved)** | 3 | **runtime only** |

The two reserved bands are the load-bearing part. Saturated color appears **only** in explosions, tracers, interceptor trails, and team markers. A contributor who bakes fire-orange into a hull has quietly destroyed the contrast rule for the whole game, so CI rejects it by name.

Team-color regions are authored as pure magenta `#FF00FF` in the source material and remapped at runtime.

---

## 3. Render rig — `tools/render_rig.py`

Headless Blender. Builds camera, sun, fill, and world **in code**, so the rig cannot drift between contributions.

The rig is what `render_mesh_gate.py` (the mesh gate), `render_unit_portraits.py`
(the HUD portraits) and `render_clip_pose.py` render through. It also produced
the 16-facing sprite sheets under `assets/sprites/` until those were retired in
WP-A3.3; the sprite renderers built on it now refuse to write there
(`tools/sprites_retired.py`).

Invariants worth stating explicitly because breaking them is subtle:

- **The object rotates; the camera and sun do not.** Rotating the camera instead is the most common sprite-pipeline mistake and it makes cast shadows swing around as a unit turns. The roster looks broken and it is hard to see why.
- **View transform is `Standard`, not Filmic.** Quantizing to a locked palette needs a linear response or the ramps smear across bands.
- **Scale is declared, not tuned.** A unit declares its real size in metres and a size class; `dimetric.unit_scale` derives the manifest `scale`. A hand-typed scale is how the roster lost any relationship between a soldier and a tank.
- **Film transparent, RGBA, binary alpha.** Soft edges fight quantization and buy nothing at gameplay zoom.
- 16 facings at 22.5° increments. Output plus `manifest.json` per unit.

---

## 4. CI gate — `pnpm validate:meshes` (checks from `tools/validate_assets.py`)

Every GLB under `art/meshes/` is rendered headlessly through the rig and held to
these four checks; any failure fails the build. (They ran on the sprite sheets
as `pnpm validate:assets` until WP-A3.3 retired the sheets and that gate.)

| Check | Rule | Why |
|---|---|---|
| Palette | every opaque pixel is exactly a palette entry | cohesion is mechanical |
| Reserved | no vfx/team band in static art | protects VFX contrast + team remap |
| Alpha | binary only (0 or 255) | quantization + fill rate |
| **Silhouette** | pairwise IoU < 0.88 at 64 px, black | **readability in a busy fight** |

The silhouette check is the one that matters most and the one no other project bothers with. Every unit must be identifiable as a pure black shape at gameplay zoom. If two units collide above the threshold, one of them needs a distinguishing profile — a different turret, a radar mast, a raised cab. It is the check that keeps the game readable when forty units are on screen and everything is on fire.

---

## 5. VFX — `data/schemas/vfx_emitter.schema.json`

**This is where the game will actually be won visually, and it is pure data.** A mediocre sprite with muzzle flash, tracer travel, impact dust, scorch decals, and a burning wreck reads better than a beautiful sprite with none of it.

Emitters are JSON, triggered by sim events, driven by a seeded **presentation** PRNG that is entirely separate from the sim PRNG. VFX must never feed back into the simulation — determinism and replays depend on it.

Priority list, roughly in order of payoff:

1. Muzzle flash + transient light + tracers with real travel time
2. Impact dust, spall, penetration spark
3. **Persistent ground decals** — scorch, craters, rubble, wrecks that last the whole mission. This single feature is the difference between "a map" and "a battlefield."
4. Tracked-vehicle dust trails, rotor wash
5. Iron Dome interceptor arcs — the game's signature silhouette against the sky
6. Tunnel collapse dust column
7. Screen shake, hit-stop on penetration, heat shimmer on burning wrecks
8. Damage-state sprite swaps: clean → scarred → burning

See `data/vfx/catastrophic_kill.json` for the canonical ramp: `white_hot → fire → ember → dust`, stepped rather than interpolated so intermediate frames stay on-palette.

---

## 5a. Lighting and look — the runtime frame

The sections above describe how an asset is authored. What the player sees is decided at runtime by the three.js renderer, and from a top-down RTS camera that frame, not the engine, is what separates this game from a commercial one.

**As it ships** (`packages/render/src/three/`, record in `docs/agent-notes/renderer.md`): every world material is a `MeshStandardMaterial`; a side sun (`SUN_DIRECTION`) with a camera-fitted 4096² shadow map plus one hemisphere bounce (`lighting.ts`); dawn, day and dusk presets (`time-of-day.ts`); the post chain `RenderPass → FogOfWarPass → GTAO → bloom → OutputPass (ACES, exposure 1.0) → vignette → SMAA` (`post-chain.ts`); ground decals on the sim clock; per-role roughness and metal on units (`units/unit-surface.ts`). Quality presets `high`/`medium`/`low` drop AO, bloom and shadow resolution (`quality.ts`).

**Shipped since, then still missing in the order it will be built** (spec: `docs/superpowers/specs/2026-11-01-look-uplift-design.md`):

1. **L1, environment lighting. SHIPPED 2 Nov 2026 (GH-943), on by default.** A sky environment built from the time-of-day palette keys (sky key overhead, sun key at the horizon, `dust.4` below, no sun disc) is run through PMREM and handed to material CLASSES (`three/environment-classes.ts`): unit metal 0.6, unit dielectric 0.3, buildings 0.2, glass 0.6, props and scenery 0.3. The ground, decals, smoke, FX, the backdrop and ground litter (`decor-sand`) get no `envMap` at all (an exact zero), because in three 0.186.1 a global `scene.environment` would give every material one intensity. The hemisphere is per preset and census-solved to hold quiet-frame brightness (0.70 dawn, 0.82 day, 0.65 dusk; shipped 0.75 / 0.9 / 0.7), and the unit metal cap is 0.7 (was 0.45). The lead judged the mock on 2 Nov and shipped the middle column of it; the approved starting hemisphere (0.5 / 0.6 / 0.47) would have darkened the frame 3-10%. `&envlight=0` draws the pre-L1 frame for an A/B. The `environment` debug layer has gated checks on `quiet`, `open-ground`, `vehicle`, `kitted`, `relief`, `aftermath` and the new `fogged` scenario. Known gaps: the garage view, campaign board and menu-only materials, tunnel props, garrison banners and proxy boxes are untagged and get no environment; support aircraft take the unit dielectric class throughout. Record: `docs/agent-notes/renderer.md`, "Look uplift L1".
2. **L2, colour grading.** A grade per map and per time of day, stored as data in `data/grades/` (registered in the data index) and baked to a 3D LUT at boot. Day is the identity grade and builds no pass; dawn and dusk are graded.
3. **L3, normal and ORM maps and a team-colour mask on unit textures.** Unit GLBs are no longer "zero materials": `TEXTURED_BUILDING_EXEMPT`, `TEXTURED_VEHICLE_EXEMPT` and `TEXTURED_INFANTRY_EXEMPT` (`tools/validate_mesh_assets.py`) already waive it for every vehicle and infantry team, with base-colour bakes. L3 adds normal and occlusion-roughness-metal maps, a team mask and a texture budget per class, needs a lead ruling on scope and budget, and pilots on `inf_squad` (f1, GH-746) and one vehicle. The approved Meshy recipe has no `--pbr`, so normals are baked in Blender. (CLAUDE.md's "zero materials" bullet is stale and is amended with the first pilot.)
4. **L4, vertex animation textures.** Infantry clips baked to textures and drawn instanced, to lift the draw-call ceiling. With the GH-746 figure (skinned, textured, about 10k triangles) the bake target is a decimated battle-zoom LOD, with the skinned figure kept for close-ups; the outline, shadow-depth and GTAO passes need the same displacement. The ~1,150-figure ceiling was measured on a stand-in GLB, so `three-units.ts` is repointed at the shipped figure first. A new pipeline pass after `gait:meshes` and before `encode:meshes`.
5. **L5, a WebGPU spike.** A measured decision sheet, not a migration.

**Rules that hold for every look change:**

- The palette is the source of every authored colour, including an environment and a grade. Never a raw hex.
- Numbers are approved on a mock sheet before any render or Meshy call. (L1 did: the lead judged `_coord/look-l1/mock/sheet.png` and shipped its middle column.)
- A new effect gets a debug layer and a visible-toggle floor in the visual gate, and its falsification (the layer hidden, the check watched red) goes in the commit message.
- The golden baseline moves once per phase and is blessed from CI numbers, never from a branch.
- Presentation only. Nothing in this section may read back into the sim.

---

## 6. Terrain — the 60% nobody budgets for

Most projects polish units and ship ugly ground, then wonder why it looks amateur. Ground is the majority of every screenshot.

- Multi-material tilesets with **edge blending**, not hard tile boundaries
- Heavy scatter props: jersey barriers, water tanks, satellite dishes, laundry lines, rebar, tire piles, wrecked civilian cars, olive trees
- Scatter density is the whole difference between "a place" and "a grid"
- Decal layer for tire tracks, oil stains, patched asphalt

Scatter props are the ideal first contribution — small, low-risk, high visual return, and they exercise the full pipeline.

---

## 7. Asset sourcing

**Licensing trap, stated plainly:** Synty POLYGON packs are visually ideal for this game and **cannot be used.** Their license forbids redistributing source assets in a public repo, as do most paid packs. Anything entering this repository needs explicit redistribution rights. Check before, not after.

Safe: **Kenney.nl** (CC0), Quaternius, Poly Pizza, OpenGameArt filtered to CC0.

**Recommended path — hero assets plus kitbash.** Commission 6–10 source models from a single artist (~$600–1,500) together with a written style bible. Then kitbash the rest from those parts in Blender: one tank chassis yields six variants, one building shell yields a district. Consistency comes free because everything descends from the same hand. This is by a wide margin the best quality-per-dollar available to a project this size.

**AI-generated art:** permitted, with disclosure — see `CONTRIBUTING.md`. Worth knowing what it is good at: strong for concept art, terrain textures, and UI backgrounds; still weak for unit sprites, where 16 consistent facings of the same vehicle is the hard part and identity tends to drift between views. Whatever the source, the output faces the same four CI checks, so a sprite that survives the palette and silhouette gates is a sprite that works.

### Meshy API — generating a base model

`pnpm meshy -- <command>` (`tools/src/meshy/`) is a token-disciplined CLI over
[Meshy](https://www.meshy.ai)'s text-to-3D and image-to-3D APIs, for the same
`art/meshes/**` pipeline the ten supplied Meshy assets in
`docs/ASSET_PROVENANCE.md` already came from. It is a generation tool, not a
finishing tool — the project lead's own words on how the two fit together:

> Always optimize the cost by using Blender. Use Meshy to create the initial
> robust model and then Blender to enhance or modify it. If there are new
> parts to create for an existing model, you can use Meshy.

In practice: reach for Meshy to get a rough base mesh onto disk quickly —
especially a new part an existing kit doesn't have — then take it into
Blender for the retopology, rigging and palette-matching the rest of this
document describes. Meshy is a shortcut to a starting point, not a
replacement for `tools/units/kit.py`, `render_rig.py`, or the mesh pipeline
in `CLAUDE.md`'s "Mesh units" section.

**Announce the plan before you spend.** Every generate command
(`text`/`image`/`remesh`) prints its credit and USD estimate before doing
anything chargeable, and `estimate text|image|remesh` prints the same numbers
with no API call at all — run that first, tell the project lead the plan and
the estimate, and only then run the real command. `--yes` skips the
interactive `[y/N]` confirmation for scripted use; with no `--yes` and no TTY
to prompt on, the CLI refuses outright rather than risk a silent spend.

**The model pair is checked, and it sets the price** (pricing and text-to-3d pages re-read 2026-11-09, GH-746).
`--model-type` is `standard` (default) or `smart-topology`; `lowpoly` was retired by Meshy on 2026-10-30 and is refused.
`--ai-model` must belong to its type:
- **`standard`:** `meshy-6` (this CLI's default), `meshy-6-lite`, `meshy-7.1`, `meshy-7` or `latest`.
- **`smart-topology`:** `meshy-t2.5` (the default under that type) or `meshy-t2`.

A mismatched pair is refused before anything is sent, as is `--topology quad` under Smart Topology. The polycount
ranges are:
- standard 100–300,000;
- `meshy-t2` 100–15,000;
- `meshy-t2.5` 100–30,000.

A mesh-only preview costs **5** credits on `meshy-6-lite`, `meshy-t2` and `meshy-t2.5`, and **20** on the rest. The
estimate keys on the `ai_model` sent.

Image-to-3D on those three models is:
- 5 mesh only;
- 15 textured at 2K/4K;
- 20 at 8K.

That compares with 20, 30 and 35 on the others. `meshy-6-lite` textures at 2K only, so `--tex 4k|8k` on it is refused.
`--ultra` is refused except on `meshy-7.1`, `meshy-7` and `latest`, the only models the API documents it for.

**`remesh` retopologizes a model already on Meshy's side** — a flat 5
credits, regardless of target polycount or topology, per
[the pricing page](https://docs.meshy.ai/en/api/pricing). It takes the
*task id* of a finished text-to-3d or image-to-3d task, not a local file:

```
pnpm meshy -- remesh <input-task-id> --polycount 180 [--topology triangle|quad] [--kind text|image] [--yes]
```

`--kind` is purely cosmetic here (it only labels the source in the printed
plan line) — `input_task_id` resolves the same way on Meshy's side no matter
which endpoint produced it. `status`/`download`/`list` all accept `--kind
remesh` to address a remesh task by id the same way they already do for
`text`/`image`.

**The key lives outside the repository.** `~/.config/roaring-lions/meshy.env`
(mode 600), read by the CLI or via a `MESHY_API_KEY` environment variable —
never committed, never printed, never logged. `MESHY_USD_PER_CREDIT` in the
same file overrides the CLI's built-in USD-per-credit estimate (the API does
not publish one; the default is the Pro plan's advertised $20/1,000 credits).
`MESHY_DRY_RUN=1` prints the exact request body and stops before the POST —
use it to check a command before it can possibly spend anything.

**Files are retained by Meshy for three days.** A generate command downloads
every format, thumbnail and texture map immediately into
`art/meshy/<slug>-<yyyymmdd>-<task id prefix>/`, with a `task.json` (request,
final response, `consumed_credits`, timestamps, the USD estimate) beside them
— don't let a finished task sit unfetched. Unlike `art/blend/`, **these
downloads are meant to be committed**: they are the base model, i.e. the same
kind of source `art/meshes/**` already needs.

**Every spend is logged.** `art/meshy/ledger.jsonl` gets one line per
submitted preview/refine/image/remesh task — `pnpm meshy -- spent` sums it, so
"how much have we spent" never depends on anyone's memory or the Meshy
dashboard.

**The `plan` field (GH-933, from 1 Nov 2026).** Every new ledger row records the
Meshy plan tier the spend ran under, as `"plan": "<tier>"` (lower-case, Meshy's
tier name). The CLI reads it from `MESHY_PLAN` (env, else the key file's
non-secret `MESHY_PLAN` line) and writes `"unknown"` when none is named; the
image commands also take `--plan <tier>` (below). Rows written before 1 Nov 2026
have no `plan` key and are never rewritten: read a missing field as "not
recorded". The Meshy credit that applies to these assets is in
[art/ATTRIBUTION.md](../art/ATTRIBUTION.md).

**Disclosure is still required, and so is the credit.** Meshy output is credited
in [art/ATTRIBUTION.md](../art/ATTRIBUTION.md); add a new Meshy-origin asset to
its groups. A model built via this CLI is AI-generated
art exactly like the ten Meshy assets already shipped, and CONTRIBUTING.md's
AI policy — disclosure in the PR description, the same four CI gates as
anything else — applies unchanged. Each generate command prints a line
formatted to paste straight into `docs/ASSET_PROVENANCE.md`'s Meshy table;
fill in "Draws as" once the model has a role.

**Image generation: `t2i` and `i2i` (store cards, GH-746).** `pnpm meshy -- t2i "<prompt>"`
(text-to-image, no reference) and `pnpm meshy -- i2i --prompt "<text>" <ref>...` (image-to-image,
1-5 reference images, or `--from-task <id>`, never both: Meshy drops the references when it is given a
task id). `image` is taken (it is image-to-3D), hence the short names. Models are `nano-banana`,
`nano-banana-2` (the default), `nano-banana-2-lite`, `nano-banana-pro` (Pro plan and up), and the GPT
Image models; `3:2` exists on the GPT models only. Prices are per request and quoted 1 Nov 2026 in
`pricing.ts` (`IMAGE_PRICING`): `pnpm meshy -- estimate t2i|i2i --model <m> --count <n>`. Three
differences from the 3D commands: the image endpoints have no `negative_prompt` field, so
`--negative` is appended to the prompt as "Avoid: ..."; the paid plan tier the spend ran under is
recorded in the ledger line (`--plan <tier>` or `MESHY_PLAN`; `--plan free` and a spend with no plan
are refused, because free-plan output is Meshy-owned); and every local reference's sha256 and the
prompt's sha256 are recorded, with the provenance row printed for `ASSET_PROVENANCE.md`.
`--yes` is required off a terminal, as everywhere here, and `MESHY_DRY_RUN=1` needs no key.

### Gemini video API (cinematics)

The briefing backdrops, the intro and the two Tel Marum replacements are made
with `pnpm video` (`tools/src/video/`), which is built on the same lines as
the Meshy CLI. The key lives outside the repo
(`~/.config/roaring-lions/gemini.env`). Every request dry-runs by default, with
its price. Sending needs both `--spend` and the key. A hard $150 cap in code
is checked against `art/video/ledger.jsonl` before every take. Every file
under `assets/video/` needs a provenance entry in `data/video.json`, which
`pnpm validate:data` checks, together with a size budget. The workflow, the
delivery spec and the lead's billing setup are in
[docs/cinematics/README.md](cinematics/README.md). The shots are in
[docs/cinematics/storyboard.md](cinematics/storyboard.md).

---

## 7a. Audio

Sound follows the same logic as sprites: mechanical gates, not taste. Emitters are triggered by sim events and must never feed back into the simulation — audio, like VFX, runs on a presentation PRNG (see §5).

- **Manifest:** `data/audio.json` maps sim events to sound sets, with gain, pitch jitter, and per-file `license` + `source`. Clips live in `assets/audio/<set>/`.
- **CI gate:** `tools/validate_audio.py` rejects any clip whose license does not permit redistribution in a public repo, any missing `source` URL, any undeclared file on disk, and anything over the size ceiling. **CC0 is the safe bar**; CC-BY is allowed but the manifest entry then requires a `credit` line.
- **The licensing trap, stated plainly:** most commercial SFX libraries (and several "free" ones) permit *use* in a game but forbid redistributing the source files — which is exactly what committing them does. Check before, not after. Safe: Freesound filtered to CC0, Kenney.nl, OpenGameArt filtered to CC0.
- **Format:** `.ogg` for everything plus `.m4a`/`.mp3` for Safari, mono, short, ≤512 KB. Three to four variants per set so sustained fire does not sound like a loop.
- **Fallback:** every set with no clips falls back to a procedural synth, so the game is never silent and the library can be filled one file at a time.

---

## 8. Licensing

- Code: **PolyForm Noncommercial 1.0.0** since 2026-09-18 (MIT before; copies
  obtained under MIT stay MIT); contributions under `CLA.md`.
- Art and data: **all rights reserved.** Changed 2026-08-30, ahead of a planned
  commercial release. It was CC BY-SA 4.0, and that matters in one direction
  only: a Creative Commons grant is **irrevocable for copies already obtained**,
  so everything published under it up to this date stays licensed under it to
  whoever took a copy. The change stops adding to that set; it cannot undo it.
  Practically the exposure is small — the repository went public on 2026-08-04
  and the game has never been released — but the reasoning is worth keeping,
  because the instinct to "just relicense it" is exactly the one that does not
  work.
- All contributions under **DCO sign-off**
- Source `.blend` files required alongside rendered output — no binary-only art. Without source, the asset cannot be re-rendered when the rig or palette version bumps, and it becomes dead weight.
  **Documented exception for the supplied Meshy assets** (the lead's ruling of 12 Nov 2026,
  GH-137; no Git LFS): their `.blend` sources are too large for GitHub and stay
  **outside git**, in the gitignored `art/blend/`, which exists only in the main
  checkout: **10.43 GB in 153 files** (9.71 GiB), censused 2026-10-14. Of the
  total, **6.12 GB is live** (a current exporter, or `render_portrait.py`, on
  `main` still opens those files) and **4.30 GB is dead** (superseded rigged
  figures, unread alternates, duplicate delivery zips, a partial download).
  51 files are over GitHub's 100 MiB hard limit (32 live, 19 dead), so plain git
  is not an option, and stripping materials was ruled out for the live set. The
  per-folder numbers are in `docs/ASSET_PROVENANCE.md` (outstanding item 4).
  What the exception is, and is not:
  - It covers **only** a source that cannot be committed (over 100 MiB). Every
    other `.blend` is committed beside its output (`art/src/`), as above.
  - The shipped output is still reproducible: the exporters read `art/blend/`
    by name, so a contributor with a clone but without that folder **cannot
    re-run an exporter** for those assets. That is accepted, not an accident.
  - An off-repo backup of `art/blend/` is required, because it is otherwise a
    single copy. **It lives in the lead's personal Google Drive, in the folder
    `Roaring Lions/art-blend-backup/art-blend/`** (copied 12 Nov 2026: 153 files,
    10.4 GB; Drive for desktop syncs it, and Drive keeps earlier versions of a
    changed file). Re-copy after a `.blend` changes. The existing off-repo art backup (`~/dev/roaring-lions-art-backup/`,
    1.33 GB) holds the untracked Meshy-CLI sources and contains no `art/blend/`
    and no `.blend` file, so it is not this backup.
- Audio clips must be redistribution-safe (CC0 or equivalent) and declared in `data/audio.json` with their source.

---

## 9. Repository layout

```
art/src/            *.blend sources (required, never optional)
assets/audio/       battle SFX, declared in data/audio.json
data/audio.json     audio manifest + per-clip licensing
art/meshes/         unit, vehicle, building, decor and prop GLBs (the source of record)
assets/meshes/      the Draco-compressed copies that ship (`pnpm encode:meshes`)
assets/meshes-half/ units and vehicles again, pictures halved, for missions (written by the same command; GH-3179)
data/palette.json   locked 36-colour palette
data/vfx/           emitter definitions
data/schemas/       JSON Schema for all data-driven content
tools/render_rig.py
tools/validate_assets.py
docs/ART_PIPELINE.md
```

---

## 10. Definition of done for a unit contribution

1. `.blend` in `art/src/`, single object named `UNIT`, team regions in `#FF00FF`
2. Renders cleanly through `render_rig.py` at 16 facings
3. Passes all four CI checks, silhouette included
4. Damage states authored: clean / scarred / burning
5. Stats JSON passes the cost-curve validator (see balance spec)
6. DCO sign-off present
