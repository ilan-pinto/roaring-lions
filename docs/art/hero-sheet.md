# The hero sheet and the 3-second test (GH-2057, Visual A9)

Status: the **prep half**. This document, `tools/src/perf/hero-sheet-frames.ts` (the ten frames as data) and
`tools/src/perf/hero-sheet-captures.ts` (the instrument) are done. The ten Metal captures, the lead's pass or fail
and the five testers are **not** part of this slice and have not happened.

The plan's four bars for this item:

| Bar | Statement | Served by |
|---|---|---|
| (a) | The lead passes a 10-frame hero sheet captured on Metal at play zoom. | the ten frames below, the instrument |
| (b) | Five people who have not seen the game look at 3 frames for 3 seconds each, and none says "AI" or "asset flip" unprompted. | the 3-second test below |
| (c) | A value gate. | frames 07 and 09 are the lowest-key frames; the gate itself is separate work |
| (d) | One look: no frame mixes photo-baked and flat-palette assets. | frames 02 and 09 put textured vehicles beside untextured infantry; every frame's "fails if" |

## The ten frames

Every frame is **zoom 1** (the zoom a player boots with), `high` quality, 1920x1080 CSS pixels at DPR 2, the map's own
time of day (a frame names `tod=dusk` only where the row says so), on an absolute sim tick with the frame loop frozen.
The sandbox frames boot free play with the gate's opt-outs (`works=0&layout=table`), so the force stands where the spawn
table puts it, with no production dock. Frame 08 is a real mission with an attack-move queued at tick 20.

| # | Id | Map and framing | Tick | What it proves | It fails if |
|---|---|---|---|---|---|
| 01 | `arid-town` | `bir_tarsha`, camera tile (27, 24): houses, sheds and an apartment block either side of a cross road; interface hidden | 200 | The base look: arid ground, building fabric, roads and groves in one value range. | A building reads as a flat-colour box beside baked-photo ground, or the ground reads as a repeating tile. |
| 02 | `kdf-column` | `beit_sahwan_outskirts`, camera tile (20, 26); interface hidden | 140 | Textured vehicles (Lavi, Eitan, Namer) beside rigged infantry on the same ground. | A vehicle is lit or saturated differently from the infantry beside it, or its team mark is louder than its hull. |
| 03 | `infantry-open-ground` | `tutorial_ground`, camera tile (20, 24): the squad at the left of an open field | 60 | A squad on bare ground: silhouette, team colour, ground contact. | A figure floats, sinks, or loses its team colour against the ground. |
| 04 | `green-pasture` | `wadi_halam_basin`, camera tile (22, 24): the force at the left edge, pasture filling the frame | 60 | The green theme: grass, field edges, trees. | The pasture reads as a different palette family from 01, or the grass is the busiest thing in the frame. |
| 05 | `highland-crest` | `long_crest` (The Long Crest), camera tile (22, 22) | 60 | The highland theme: terracotta ground, roads, rock rows, stone-walled farms. | Units lose their outline against the terracotta, or the rock rows and walls read as noise. |
| 06 | `wetland-rain` | `jebel_matar` (rain is automatic on a wetland map), camera tile (24, 26): the force at the foot of the frame | 60 | The wet look: rain, reeds, darker ground, wet response of units. | The rain reads as a screen overlay and not weather, or units stay dry on wet ground. |
| 07 | `village-dusk` | `wadi_halam_4`, flag `tod=dusk`, camera tile (22, 24): the force at the left edge, the valley backdrop beyond | 60 | Time-of-day grading with the valley backdrop kit in frame. | Units fall below the ground in value, or the backdrop has a different grade from the playable ground. |
| 08 | `firefight-day` | mission `beit_sahwan_3_clearance`, attack-move for ids 0 to 7 to (20, 20) queued at tick 20, camera tile (21, 21); the advance to tick 283 is run frame by frame so the flash lights age as they do in play; tick 283 is inside the exchange (36 fire events within +-10 ticks) | 283 | Real combat: tracers, impacts, smoke, wrecks. The frame with the most effects. | An effect is brighter than the unit it is on, a flash hides the squad that caused it, or smoke flattens the whole frame's value. |
| 09 | `column-dusk` | frame 02's framing with `tod=dusk`; interface hidden | 140 | Frame 02 under the dusk grade: only the light changes. | A textured and an untextured vehicle grade differently, or a team mark outshines the dusk sky. |
| 10 | `rubble-aftermath` | `beit_sahwan_outskirts`, camera tile (27, 28): a scripted demolition at tick 100 (`sim.debugDestroyStructure` on every building centred in tiles 20 to 40 by 24 to 40: the clinic, the shanty, an apartment block and a house), shot 11 s later; the force in the top-left corner | 320 | What a fight leaves: collapsed houses, dust, debris. | Rubble is a flat grey patch, or debris is a different material family from the standing buildings. |

Frames 02, 03 and 08 reuse the visual gate's own scenario literals (`vehicle`, `open-ground`, `combat`) at play zoom 1; the gate's frames are at zoom 1.5 to 3 and carry the HUD, so these are new photographs and not
the gate's baselines. Every number above is a literal pinned by `tools/src/perf/hero-sheet-frames.test.ts`.

### Known from the dry run (SwiftShader, DPR 1, so not evidence, but the framing is real)

Seen on the author's own dry run; the lead should expect them on Metal too.

- **The interface is off on ALL TEN frames, as a property of the sheet** (`frameScript` in `hero-sheet-frames.ts` is the one place a frame's page script is built, and `hero-sheet-frames.test.ts` asserts that every frame's script carries the chrome hide AND `HIDE_OVERLAYS_STATEMENT`). The `overlays` layer (team rings, selection, zone outlines, chevrons, numerals) and `tunnel-xray` (the recon drone's blue tunnel-route tube, which `overlays` alone does not remove) are hidden. Round 2 had it on 01, 02 and 09 only, and the Metal run found objective lines and team rings on 08 and bright and red rings on 07. This is the one thing the sheet does to the shipped look; say so when showing it.
- **Off-map void.** The first Metal run measured about 40% of frames 02, 09 and 10 as off-map black. Every frame now
  records `mapCoverage` (the playable map's share of the frame: the map's four corners projected with
  `renderer.worldToScreen`, sampled on a 96 x 54 grid), and ALL TEN frames are REFUSED by name if more than 15% of them
  is void (`MAX_VOID_FRACTION`), so the lead judges one consistent sheet. The sandbox force stands at a map edge, so the
  frames put the camera inward and the force at the left edge of the frame. Dry-run coverage (SwiftShader, DPR 1; the
  geometry is the same on Metal): 01 87%, 02 86%, 03 86%, 04 87%, 05 90%, 06 87%, 07 87%, 08 86%, 09 86%, 10 85%.
- **Frame 10** is a collapse the sheet makes itself. Round 2's frame (the `rubble` showcase on `long_crest`) read as a duplicate of 05: the same force on the same ground, and at zoom 1 the showcase's decals are too small to see. Now it is `beit_sahwan_outskirts` with the camera at (27, 28), the force in the top-left corner, a demolition at tick 100 (`debugDestroyStructure` on every building centred in tiles 20 to 40 by 24 to 40) and the shot 11 s later at tick 320: real rubble fields where buildings stood, the ground scar, no dust in the air, standing buildings beside them. **The instrument refuses this frame (round 4, Metal round 3 drew no rubble and nothing said so)** unless the page reports that structures alive inside the box dropped and that no dead structure in it still draws as its standing mesh; the counts are in the frame's JSON (`demolition`: `inBox`, `aliveBefore`, `aliveAfter`, `standingAfterSettle`, `waitedMs`, and the type and centre of every building that fell and of those standing within 10 tiles). Round 3's box held two buildings (a clinic and a shanty), so the demolition was real and small; round 4's box is wider. The script also waits on the WALL clock (up to 20 s) for the wreck swap: a wreck whose textures are still encoded keeps the standing building until they decode (GH-469), and a decode is a promise, which no number of frames run inside one script task can resolve.
  **Instrument finding that made it possible:** `__lions.step(n)` runs n sim ticks and renders ONE frame, and the collapse shroud and the building's wreck swap both run on the FRAME clock (`COLLAPSE_SHROUD_DURATION_MS` 2400, swap hold 420 ms). A capture that only `step`s therefore shows the standing building with debris frozen in the air, however late the tick (frames at tick 180 and 320 were identical). The frame's own order runs 100 frames of 50 ms after the demolition (5 s of frame clock) before the final step. The void guard is met: 85% of the frame is map in the dry run.
- **Frame 09** (dusk) is dark: on the Metal run its mean luma was 44.5 against 102 for the same framing by day, and its
  playable half about 41% of day. That is the dusk grade working as authored and is the value gate's subject. Nothing in
  the lighting was changed for the sheet.
- **Frame 08's blast lights are a capture artifact, and are fixed in the instrument without changing a gain.** Round 2 showed about six white discs, each bigger than a tank, over the top-left of the frame, and they were IDENTICAL at ticks 300, 420 and 600. The cause is the same one as frame 10's: `step(n)` renders one frame, so every flash the fight spawned (`FlashLights.spawn`, decaying in `frame()` by the FRAME clock's `dtMs`) is still at age 0 when photographed, and the pool of eight lights then admits no later on-screen flash (GH-2002's eviction rule). The discs were the first eight flashes of the whole fight at full strength, never the look of the game, which renders a frame every tick. The frame's order now runs the advance itself: 5 ticks then 250 ms of frames, and the last 10 ticks one by one at 50 ms, so the lights age as they do in play. With that the discs are gone. Round 3 then shot tick 520, where the Metal run found a column halted under NO fire: the mission fires in two bursts only (ticks 263 to 327 and 410 to 424, from a survey of the sim's `fire` events, run to tick 1400), and tick 520 has no fire event within 10 ticks of it. Round 4 shoots tick 283: 36 fire events within +-10 ticks (15 in the ten ticks to it, 21 in the ten after), inside the heaviest stretch. The page tallies the fire events as the renderer receives them; after the photograph it runs ten more ticks and the instrument writes `fire: { before, after, within10 }` into the frame's JSON, and REFUSES the frame under 20 within +-10 ticks. The dry run at tick 283 shows muzzle flashes, tracers and an impact on the push. No gain, light or effect was changed. The gate's own report-only `combat` scenario takes its capture the same `step(n)` way and has the same artifact; it is not touched here.
- **Frame 08's mission clock** is a DOM element mounted after boot, so the sibling walk alone missed it; a stylesheet rule
  (`.rl-feed, .rl-clock`) now hides it whenever it appears.
- **Frame 08 deploy gate.** The instrument now waits for the Deploy button to be enabled, clicks it once, and waits for the
  loading overlay to go (`dismissDeployGateByState`), where the old guard clicked on a retry count and lost three clicks
  of four before the handler attached.
- **Frames 01 and 02 are different subjects.** They were near-twins in round 2 (the same town and force, cameras 4 tiles apart). 01 is now `bir_tarsha`, a second arid town (two-storey houses, sheds with tiled roofs, apartment blocks, a cross road), and `hero-sheet-frames.test.ts` refuses any two frames on one map by day with cameras under 7 tiles apart (02 and 09 are the deliberate day and dusk pair). Frame 05 first used `umm_zeitoun_4` and moved to The Long Crest, where the hostile is 55 tiles off, because the force was already firing there at tick 60.
- Frame 08 shows the mission's own objective zone outline (green). It is world geometry, so it stays; the mission clock
  and every other DOM element are hidden.

### What the frames deliberately leave out

- **The HUD, minimap, alert feed and every selection and hover.** The sheet is the world.
- **The fog-of-war veil.** The sandbox force sees about ten tiles, so with the veil on most of each frame is shroud.
  The `fog` debug layer lifts the shader veil only (a unit the sim does not show the viewer is still not drawn). The veil
  has its own witness (`fog-floor`).
- **The faint team rings** under own units stay. They are the shipped unit overlay, not a selection.
- **Motion.** Each frame is one frozen tick. The 3-second test shows stills.

## Running it (Old Mac, Metal)

One Chromium, one page at a time, music off, its own port (never 5177). Do not run it in a cloud container: the cloud
renderer is SwiftShader, which the instrument refuses for a Metal run.

```bash
git fetch origin claude/gh2057-hero-sheet && git checkout claude/gh2057-hero-sheet
```

```bash
pnpm install
```

```bash
pnpm exec tsx tools/src/perf/hero-sheet-captures.ts --out=.superpowers/hero-sheet --port=5241
```

Options: `--only=01,06,rubble-aftermath` (slots or ids, sheet order), `--dpr=2` (the only value that counts as evidence),
`--gpu=metal` (default). The script starts its own dev server on the port if none answers there, and stops only the one
it started. It refuses to write anything when the port is busy, unless `--attach` is passed on purpose.

**Metal is read off the page, not assumed.** Before the first frame the instrument reads `WEBGL_debug_renderer_info`
and prints it. A `--gpu=metal` run whose renderer is a software rasteriser, or does not name Metal, exits 2 and writes no
frame. Expected on the Mac: a string like `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, ...)`.

Each frame is refused by name if it was photographed at a tick or a zoom other than the table's.

### What it writes

Under `--out`:

- `NN-<id>.png`, and `NN-<id>.json` beside it: the conditions of that frame (map or mission, flags, camera, tick, zoom,
  viewport, DPR, quality, the GPU string, the backend, the URL, a SHA-256 of the PNG, and `evidence: true`).
- `manifest.json`: the tree commit and branch, the time, the conditions, every record, and what was not shot.
- `sheet.html`: the contact sheet the lead opens (the ten frames at full width, each with its conditions and its "fails if").
- `what-was-not-shot.txt`.

Send the lead the whole directory. A run on SwiftShader (`--gpu=swiftshader`) writes `DRY-RUN-NOT-EVIDENCE.txt` and sets
`evidence: false`; the sheet carries a red banner. It is the author's own check and the lead does not judge it.

If a frame fails, the run continues with the others and exits 1; re-run only that frame with `--only=<slot>`.

## The 3-second test

**Goal:** bar (b). Five people who have not seen the game look at three frames for three seconds each. None says "AI" or
"asset flip" **unprompted**.

### Who

Five adults who have not seen Roaring Lions, not been shown a build or a screenshot of it, and do not work on it. Mix of
people who play strategy games and people who do not (at least two of each). No friends of the lead who have heard about
the art discussion. One tester per sitting, never in a group: a second person's reaction is a prompt.

### The three frames and their order

Shown from the Metal sheet, full screen, as the PNG at 1920x1080 (not the contact sheet, which carries captions).

| Position | Frame | Why this one |
|---|---|---|
| 1 | 01 `arid-town` | The neutral world. No effects, no units to look at, nothing to excuse. |
| 2 | 08 `firefight-day` | The busiest frame. Effects are what people call "AI" when they are wrong, so it comes second. |
| 3 | 09 `column-dusk` | Textured vehicles and rigged infantry together, graded: the likeliest place for a seam. |

Testers 1, 3 and 5 see the order above. Testers 2 and 4 see it reversed (09, 08, 01), so one order effect cannot decide
the result. Record which order each tester saw.

### The exact words

Say nothing about the game, the art, how it was made, or what you are testing. Before the first frame, say only:

> I'm going to show you three pictures, a few seconds each. Just look.

Show each frame for exactly **3 seconds** (a timer, not counting aloud), then replace it with a mid-grey screen. Say
nothing between frames. After the third frame, say only:

> What do you notice?

Write down the answer word for word, and stop. Do not nod, do not say "interesting", do not ask them to explain.
Only if the answer names no genre, no origin and nothing about how the pictures look (for example "they were
brown", "tanks"), ask once:

> Anything else?

Nothing else is said. If they ask a question ("is this a real game?"), answer "I'll tell you after", and write the
question down (it is data). After the test is over and recorded, you may tell them what it is.

What these words avoid: neither prompt names a genre, an origin, a tool, or a quality word ("art", "graphics", "style",
"real", "fake", "good", "AI"). `hero-sheet-frames.test.ts` pins both prompts and fails if either contains one of them.

### What counts

- **Unprompted** means the tester said it in answer to "What do you notice?" or "Anything else?", without being asked
  about origin or quality: "AI", "AI-generated", "generated", "asset flip", "stock assets", "Unity assets" or the like
  (`FAIL_WORDS` in `hero-sheet-frames.ts` is a guide for whoever reads the notes, not a regex; judge the meaning). Words said
  **after** the tester has been told what the test is for do not count either way.
- A tester who says "this looks like a real RTS" or names a game is a pass. A tester who says "the tank looks different
  from the soldiers" has found the seam bar (d) is about: record it verbatim and mark **seam named**, though it is not
  a (b) failure.
- Pass for the item: **five testers, none with `AI / asset flip said unprompted = yes`.** One yes fails (b). Do not
  recruit a sixth to outvote it; record it and the lead decides.

### The result form

One row per tester. Copy it into the PR or issue as the record.

| Tester | Plays strategy games (y/n) | Order seen (A or reversed) | First answer to "What do you notice?" (verbatim) | Answer to "Anything else?" (verbatim, or "not asked") | **AI / asset flip said unprompted (yes / no)** | Seam named (frame and words, or none) | Questions they asked |
|---|---|---|---|---|---|---|---|
| 1 | | A | | | | | |
| 2 | | reversed | | | | | |
| 3 | | A | | | | | |
| 4 | | reversed | | | | | |
| 5 | | A | | | | | |

Also record, once: the date, who ran it, the display used (size, and that it was the Metal PNGs at 1920x1080), the commit
in `manifest.json`, and the directory the frames came from.

### Not in this slice

The ten captures, the lead's pass or fail on the sheet, and running the five testers. This document is the protocol
they run to.
