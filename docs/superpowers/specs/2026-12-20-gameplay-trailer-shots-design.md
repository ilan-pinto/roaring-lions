# The gameplay trailer: shot list, capture plan and cut (GH-2798)

Part of GH-1419. **Design only (R0).** This document makes no capture, render, Meshy or video-generation call, and changes no
code, data or art. It is the shot list, the capture conditions and tools, the cut order, and the decisions for the lead.

GH-1419 asks for "a trailer of 60 to 90 seconds of gameplay capture", taken on Metal with no selection and no hover, with
nothing shown that is switched off in the shipping presets. The five store screenshots are already picked (the lead, 21 Nov):

| Store frame | Subject |
|---|---|
| 03 | missile |
| 07 | Qasr Liwan, urban |
| 10 | rain |
| 15 | garage, the Lavi |
| 05 | dusk hit |

The trailer reuses those five subjects as anchors, so the page, the screenshots and the trailer tell one story. The two
defects that set showed are fixed (GH-1705 smoke at 4K, GH-1706 the garage face), which unblocks 4K capture.

Skills consulted: `rts-art-direction` (readability at play zoom, effects reserved for brightness, the lead judges at close
zoom, no status marks in the world) and `levant-terrain` (each shot's land reads as the region its theme stands for; no real
place is named on screen).

---

## 1. What may be shown: the shipping-preset rule

A shot shows only what a player gets with the default settings: preset `high` (the default, `DEFAULT_SETTINGS.video.quality`),
the legacy WebGL2 path, and the light and weather a mission authors. Every shot runs on a **mission route**
(`/mission/<id>`) or the shipped garage and menu screens, never on `?sandbox=`. A mission never reads `&tod=`
(`timeOfDayOf`) or `&gpu=`, so the light and the backend are the mission's own. But a mission route does read a few
presentation A/B flags (below), so the real guard is the capture tool: it refuses **any** query string on a shot's URL.

Every shot is captured on a **fresh capture profile**: a new browser context, with an empty campaign ledger, nothing bought
in the brigade and no upgrade tiers. A bought unit or a tier changes stats and kit, and `lions.brigade.account` survives
`?fresh`, so only a new context guarantees the default. What a shot shows is therefore what a new player's mission fields.

| Feature | Shipping state | In the trailer |
|---|---|---|
| Missions' own time of day (dawn, day, dusk, night) and the wetland rain | On (`time_of_day` per mission; rain keys on `RendererOptions.weather`, the wetland theme) | Yes |
| Bloom, AO, SMAA, the colour grade | On at `high` | Yes |
| Trophy APS, ATGMs, rockets, mortars, blasts, collapses, wrecks | On | Yes |
| The drone swarm | Fielded by `ein_qasab_2_foothold`, `umm_zeitoun_2_buildup`, `wadi_halam_3_counterraid` | Yes |
| The valley backdrop | On for the maps that author one (`wadi_halam_4` among them) | Yes |
| Tunnels and the tunnel x-ray | On in the subterranean missions | Yes |
| The garage turntable | The shipped brigade screen | Yes |
| Ragdolls (Rapier) | **Dark**: 0 on every preset until the lead has seen them (`quality.ts`, L4) | **No** |
| The node path (WebGPU/TSL), and its 3D grass | Sandbox-only (`&gpu=`) until the GH-943 cutover | **No** |
| The Remetz laser (`aa_remetz`) | Fielded by no mission; buyable in the brigade, then buildable at a camp | **No**, by choice: a fresh profile has not bought it (Q12) |
| Sandbox-only flags (`&tod`, `&gpu`, `&grade`, `&decals`, `&civ`, `&kit`, ...) | Sandbox-only | **No**: a mission route does not read them, and the tool refuses any query string |
| Presentation A/B flags a mission does read (`&envlight`, `&duskring`, `&duskread`, `&terrain2`, `&fitbuildings`) | Dev switches; their defaults are the shipping look | **No**: the tool refuses any query string, so the defaults hold |
| Debug layers, the debug overlay, `__lions` toggles | Dev instruments | **No** |
| `medium` and `low` presets | Player options, not the default | No: every shot is `high` |

The capture tool (§3) checks this rather than trusting a reader: it refuses any query string on a shot's URL, refuses a
preset other than `high`, and writes the resolved `RendererOptions` beside every shot's frames.

---

## 2. The shot list and the cut

Fifteen shots in cut order, about 77 s. Times are cut times; each shot is captured with a second of handle at each end.
Zoom is the game's own camera zoom (the player's range is 0.35 to 2.5, `camera-input.ts`), and the trailer never leaves that
range or rotates the camera (the game's camera does not rotate). Moves are pans and zooms a player could make, eased.

| # | Cut in | Length | Mission (map) | Light | What is on screen | Zoom and move | What it sells |
|---|---|---|---|---|---|---|---|
| 1 | 0:00 | 4.0 s | `tel_marum_3_clearance` | dawn | A Sarim rocket battery's salvo arcs over the ridge and lands on the KDF approach | 1.0, static | The hook: indirect fire you can read in the sky |
| 2 | 0:04 | 6.0 s | `wadi_halam_4_village` (backdrop map) | dusk | The village and the valley walls, the KDF force forming up below | 0.6, slow pan | The land: a whole valley, not a board |
| 3 | 0:10 | 5.0 s | `tel_marum_3_clearance` | dawn | The starting force (two Lavis, a Namer, two Eitans) moving off in the Attack formation, dust off the tracks; an earlier window than shots 1 and 14, at the start line | 1.2, tracking the column | Weight and movement |
| 4 | 0:15 | 4.0 s | `bir_tarsha_2_foothold` | day | An ATGM cell fires on the mission's Lavi; the Trophy launcher fires and the missile dies short (the subject of store frame 03) | 2.0, static | The combat model: active protection, rolled per shot |
| 5 | 0:19 | 4.0 s | `deir_amun_2_foothold` | dusk | A KDF carrier is hit at dusk and burns (the subject of store frame 05) | 1.8, static | Damage you can read; the dusk light |
| 6 | 0:23 | 6.0 s | `qasr_liwan_2_foothold` | day | Infantry clear a street; a KDF fireteam, put into a house by a garrison order in the shot's script (the mission authors no garrisoned enemy), fires from its windows (the subject of store frame 07) | 1.4, slow push | Urban combat and garrisons |
| 7 | 0:29 | 4.0 s | `mina_sahil_3_clearance` | day | The D9 razes a house (the mission's raze objective): collapse, dust, rubble | 1.2, static | Destruction that changes the ground |
| 8 | 0:33 | 5.0 s | `ein_qasab_2_foothold` | day, rain | The drone swarm over the marsh in the rain, after its wave arrives at about 215 s (the subject of store frame 10) | 1.4, slow pan | Weather and a modern threat |
| 9 | 0:38 | 4.0 s | `deir_amun_3_subterranean` | day | Fighters surface from a tunnel behind the KDF line | 1.6, static | The underground war |
| 10 | 0:42 | 4.0 s | `khan_rafid_2_foothold` | day | A Sarim mortar barrage walks onto a KDF position | 1.2, static | Indirect fire from the receiving end |
| 11 | 0:46 | 3.0 s | `khan_rafid_4_clearance` | night | Muzzle flashes and tracers in a night street fight | 1.4, static | Night (conditional on Q6) |
| 12 | 0:49 | 4.0 s | The garage (brigade screen) | the bay's own light | The Lavi on the turntable (the subject of store frame 15) | The bay's own camera | Your brigade, kept between missions |
| 13 | 0:53 | 4.0 s | `qarn_hadid_2_foothold` | dusk | A called fire-support strike lands on a Sarim strongpoint; the mission starts with no intel, so the pre-roll runs until the strike's 250 intel is banked | 1.0, static | Combined arms |
| 14 | 0:57 | 14.0 s | `tel_marum_3_clearance` | dawn | The final push in three beats of about 5, 5 and 4 s: armour up the pass, the helicopter (arriving by the mission's reinforcement at 45 s) over the ridge, the objective taken | 0.6 rising to 1.2 over the shot | The scale of a full battle |
| 15 | 1:11 | 6.0 s | The menu screen | its own light | The title over the menu diorama; the end card (Q2, Q9) | Static | The name, and what to do next |

**Captions (draft, for the lead's copy pass, Q2).** Four short lines, overlaid, never a separate card except the end. Every
line stays inside the fiction: the Kedem Defense Forces, the Sahar Basin, Sarim, the town names. No real people, place,
faith, unit insignia or operation name appears. The brigade's number is admitted by naming rule N6
(`docs/campaign/audits/2026-12-naming-audit.md`).

| Over shot | Draft line |
|---|---|
| 2 | The Sahar Basin. Three fronts. |
| 3 | Kedem Defense Forces. 401st Brigade. |
| 4 to 5 | Every shot is rolled. Every plate of armour counts. |
| 15 | Roaring Lions |

**Sound.** The cut runs on the game's own sound: the effects of the shots on screen, laid from each shot's own event log
(§3.4). Engine loops (keyed to speed) and ambience are not events, so they come from a bed recorded per shot (§3.4). The
music bed is Q1.

**The store subjects.** Shots 4, 5, 6, 8 and 12 carry the same subjects as store frames 03, 05, 07, 10 and 15. They are new
frames on missions this plan chose (GH-1419 records the subjects, not where they were taken), so they are judged at the first
gate (§4) like every other shot.

---

## 3. Capture: conditions and tools

### 3.1 Conditions (every shot)

| Condition | Value | How it is held |
|---|---|---|
| GPU | Metal (ANGLE/Metal on Apple silicon), as the store shots were | `ui-review/gpu.ts` picks Metal on macOS; the backend string from `WEBGL_debug_renderer_info` is recorded with the frames, and a SwiftShader backend refuses the run |
| Resolution | 1920x1080 viewport at DPR 2 (a 3840x2160 drawing buffer), downscaled for the 1080p delivery (Q4) | Fixed viewport and DPR in the browser context |
| Preset | `high` | Init script through `musicOffInitScript(..., { quality: 'high' })`, read back from `RendererOptions` |
| Selection and hover | None | `renderer.selection = []`, `hoverEntity = -1`, the pointer parked (`PARK_POINTER_STATEMENTS`); asserted before every frame, as the visual gate asserts it |
| HUD | Hidden: every DOM element but the canvas (Q5) | The `hideHudExceptCanvas` step `ground-captures.ts` already uses |
| Music | Off during capture (`musicOffInitScript`); all sound is rebuilt offline (§3.4) | |
| Port | Its own (default 5241), refused if busy (`claimPort`); never 5177 | |
| Browsers | One browser at a time, sequential pages, its own dev server, process group stopped on exit (`stopDevServer`) | |
| Machine | The lead's Apple M3 Pro, as the store set, or the station the lead names (Q8) | Never CI: no new CI job, no CI browser run |

### 3.2 How a shot is driven

A shot is **data**: `docs/trailer/shots.json`, beside `docs/cinematics/shots.json`. Each entry names:
- the route (`/mission/<id>`, the garage or the menu), with no query string;
- no seed: a mission route runs on the sim's constant seed, which the tool records beside the frames rather than chooses;
- a command script: `Command`s at given ticks, sent through `sim.queueCommand`, the door `input/intents.ts` ends in;
- the tick window;
- a camera path: keyframes of `{ tick, x, y, zoom }`, eased;
- the entity types that must be in frame.

The capture tool first takes the mission past its briefing and deploy screen, exactly as a player's Start does; `__lions`
exists only once the battlefield has booted. It then plays from tick 0 to the window with the frame loop frozen and the sim
stepped, and records.
- Nothing writes sim state (invariant 4).
- The runtime refuses a command it cannot run silently, only returning a count (`applyQueued`). So before queueing a
  runtime command (a build or a fire-support call) the tool asks the runtime's own `canBuild` or `canSupport`, and fails the
  shot loudly on a no. A shot can only show what the mission really allows.
- The tool also refuses a shot whose named entity types are not in frame at the peak tick.
- The camera is presentation state (`renderer.camera`), written per frame.
- A shot replays the same frames from the same file, bar the GPU backend, which is recorded.

### 3.3 The two tools (slice T1, R7, with a small R1 hook)

**`pnpm trailer:frames`** makes the first gate's stills. For each shot it writes three frames: head, peak and tail, at 3840x2160.
- It follows the shape of `stills:cinematics` (`tools/src/perf/cinematic-stills.ts`): Metal, music off, its own port, the loop
  frozen, a fixed tick per frame.
- Unlike `stills:cinematics`, it keeps the units: it hides only the HUD, and asserts no selection or hover.

**`pnpm trailer:capture -- --shot=<id>`** makes the motion masters, **frame-stepped**, not recorded in real time.
- It does not use Playwright's `recordVideo`, the route `ground:capture --clip` takes for a check. That route encodes lossy
  VP8 in real time and drops frames under load: fine for seeing rain move, not a master.
- Instead, for each sim tick it runs the tick **without** painting, then paints three frames itself: `frame(1/3, 16.67)`,
  `frame(2/3, 16.67)` and `frame(1, 16.67)`. That is 60 fps of interpolated presentation on the sim clock. After each paint it
  screenshots the canvas rect to a PNG.
- An encoder pass turns the PNG sequence into the masters: a lossless or ProRes master for the edit, and H.264 deliveries.
  It runs through the ffmpeg the audio tools already call (`tools/src/audio/`).
- The masters stay out of git, as the store shots do. Q10 asks where they live.

**The hook it needs (R1).**
- `__lions.step(n)` today ticks n times and then paints once at `alpha` 1. The capture needs to tick without the paint, then
  paint at a chosen `alpha` and `dtMs`.
- The proposal is `__lions.step(n, { paint: false })` plus `__lions.paint(alpha, dtMs)`, a thin wrapper over
  `renderer.frame`. Both are presentation-only and touch no sim state.
- `REPAINT_SCRIPT` already calls `renderer.frame(1, 0)` directly. The hook only names the call with a non-zero `dtMs`, so
  particles, animation mixers and the smoke clock advance one frame's worth per paint, identically every run.

**The garage and the menu.**
- **Garage:** shot 12 is the bay as the brigade screen shows it, captured through `mountGarageView` mounted the way
  `closeups:garage` mounts it (a stub page on the dev server, no app boot): the same bay, camera, lights and sand. The tool
  sets the turntable angle per frame (`draw(yawDeg)`) from the shot's own path, rather than letting it spin on the wall
  clock.
- **Menu:** shot 15 is the menu plate `pnpm plate:host` already makes (the image the menu shows under reduced motion). The
  title and end card are laid over it in the edit.

**Cost (estimate, to be measured by T1's first run).**
- 77 s of cut plus handles is about 6,500 frames at 60 fps.
- At an estimated 0.4-0.6 s per 4K frame on the M3 Pro (paint plus PNG encode), that is about 45-65 minutes of capture for
  the whole trailer, run shot by shot.
- Pre-roll to each window is sim stepping with no paint, seconds per shot.
- Each shot is one sequential browser run. No two run at once.

### 3.4 Sound (slice T2, R7, optional)

- During capture, the tool writes each shot's sim events (tick, kind, position) next to its frames.
- These cover one-shot cues only. Engine loops (GH-35, keyed to each vehicle's speed) and ambience are not events, so the
  tool also writes the engine mixer's state per tick (`audio.engineState()`: which vehicles are audible, how loud, at what
  speed), and `trailer:audio` drives the engine loops from that and lays the map's ambience loop (`data/audio.json`
  `ambience`) under the whole shot.
- `pnpm trailer:audio` lays the game's own effect files (`assets/audio/`, the cues `audio.ts` maps each event to) on that
  timeline at 60 fps frame time, through the same ffmpeg. The result is one stem per shot that matches its picture to the
  frame.
- The music bed is added in the edit (Q1).
- No sound is captured from the browser, so "music off" during capture costs nothing.

**As built (T2, GH-2952).** `pnpm trailer:audio -- --dir=<capture out>` does not lay files itself, and does not read
`audio.engineState()`:
- **Why not `engineState()`:** in a capture it lists nothing until a gesture starts the AudioContext and the loops decode, on
  the wall clock.
- **What the capture logs instead:** `trailer:capture` writes `sound-log.json` beside each motion capture. Per tick, from 2 s
  before the window, it holds the events the renderer was handed, the board the mixer reads (positions, alive, type, side,
  carried and tunnel state, the fog over each unit) and the camera.
- **How the stem is made:** `trailer:audio` hands that log, tick by tick, to the shipped `BattleAudio` (`onEvents`,
  `updateEngines`) in an `OfflineAudioContext`, the `pnpm audio:mix` technique (`tools/src/audio/mixer-page.ts` is shared by
  both). So the stem carries the game's own cue map, placement and engine mix. The mixer's randomness is a seeded xorshift,
  so one log always renders one stem.
- **What a stem is:** 48 kHz stereo float, exactly frames x 800 samples. Each tick starts on the first frame painted after it.
- **What it refuses:** a render that slips a frame from its plan (`renderPlan`, from `tickSample`), a stem not its frame run long, a missing cue file (named), and a silent stem whose
  window holds cues (`trailer-sound.ts`, tested).
- **Two limits:** ambience follows `ambienceBedToPlay`, so no bed is laid while `AMBIENCE_ENABLED` is false (the lead,
  9 Oct). The fire-support jet flyby and incoming whistles come from a renderer-built plan, not events, so no stem carries
  them.

### 3.5 What is checked, and shown failing

Each of T1's checks arrives with an input that makes it fail, run once, as the repository requires:
- a preset that is not `high`;
- a selection left on;
- a SwiftShader backend;
- a query string on a shot's URL;
- a command the runtime's `canBuild` or `canSupport` refuses;
- a missing entity type in frame.

`shots.json` gets a colocated schema test.

---

## 4. Gates, in order

1. **G1, frames (the first gate, before any motion capture or cut).**
   - Every shot's head, peak and tail frame goes to the lead at 4K, plus a 1:1 crop of each peak frame, because the lead
     judges at close zoom.
   - The lead approves, replaces or drops each shot.
   - Nothing moves to G2 for a shot until its frames pass.
   - The rts-art-direction squint test and the busiest-frame test are run on the peak frames and reported with them.
2. **G2, motion masters.** `trailer:capture` runs only for the approved shots.
3. **G3, silent rough cut** at the §2 timings, with the drafted captions, for timing only.
4. **G4, sound:** the effects stems and the music decision (Q1).
5. **G5, final and disclosure.**
   - The credits and the store page disclose any generated asset the cut contains. The music theme is generated, and its
     licence is open (`docs/ASSET_PROVENANCE.md`, item 3). The trailer contains no generated footage unless Q7 says otherwise.
   - The lead approves the final before it reaches the store page (GH-203).

---

## 5. Generated footage and its licence question

The trailer is gameplay capture only. The cinematics route (`pnpm video`, the paid Gemini API, GH-135) makes the intro and the
briefing backdrops, and none of that footage is in the cut. If the lead wants one generated shot (for instance the intro's
first seconds before shot 1), GH-135's licence question applies to it, and the cut and the store page must say which shot was
generated. That is Q7, with a default of none.

The music is the one generated asset the trailer may carry. Q1 covers it.

---

## 6. Build slices

| Slice | Risk | What | Gates |
|---|---|---|---|
| **T1 tools** | R7 + R1 hook | `docs/trailer/shots.json` and its schema test; `pnpm trailer:frames`; `pnpm trailer:capture` (frame-stepped) and its encoder pass; the `__lions.step(n, { paint: false })` and `__lions.paint(alpha, dtMs)` hook; the §3.5 refusals, each shown failing | Colocated tests; `pnpm lint`; one Metal run on its own port with music off, sent to the manager to schedule; never in CI |
| **T2 sound** | R7 | The event log in `trailer:capture`; `pnpm trailer:audio` | Colocated tests |
| **T3 G1 run** | none (a run, not a change) | The frames for the first gate, on the machine the lead names | The lead's G1 verdicts |
| **T4 masters and cut** | none in the repo | The approved shots' masters, the rough cut, then the final | G2 to G5 |

---

## 7. Decisions for the lead

One at a time. Each has a recommendation and the default the work takes if the question is not answered.

**Q1. Music.** The only music the game has is the generated theme, "Holding the Perimeter", and its licence is open
(`ASSET_PROVENANCE.md` item 3: a commercial build leaves it out).
*Recommendation: cut to the game's own effects now; add the theme as the bed only once item 3 closes; otherwise commission or
license a track with written redistribution rights.* Default: effects only, no music.

**Q2. Captions.** The four drafted lines in §2, all inside the Kedem fiction.
*Recommendation: keep them to four, overlaid, none longer than six words.* Default: the four drafted lines.

**Q3. Length.** GH-1419 allows 60 to 90 s.
*Recommendation: about 77 s as listed. Cut shot 11 (night) and shorten shot 14 if it runs long.* Default: the §2 cut.

**Q4. Resolution.** Capture at a 3840x2160 drawing buffer, delivered at 4K and 1080p.
*Recommendation: as stated. The 4K smoke defect (GH-1705) is closed.* Default: 4K master, both deliveries.

**Q5. The HUD.** Every shot hides it, as the store screenshots do.
*Recommendation: no HUD anywhere, which keeps GH-1419's "no selection and no hover" literal.* Default: no HUD.

**Q6. The night shot.** Night is the hardest light to read.
*Recommendation: keep its 3 s only if its G1 peak frame passes the squint test; otherwise cut it and give the time to shot 14.*
Default: cut unless G1 passes it.

**Q7. Generated footage.** The cinematics route could supply an opening.
*Recommendation: none. A gameplay trailer is the claim the store page makes.* Default: none.

**Q8. The capture machine.** The store set was taken on the lead's M3 Pro.
*Recommendation: the same machine, so the trailer and the screenshots match.* Default: the M3 Pro, one shot at a time.

**Q9. The end card.** The title over the menu diorama, plus a call to action.
*Recommendation: the title and "Wishlist now", with the store name added once GH-203 settles the page.* Default: the title
alone.

**Q10. Where the masters live.** They are too large for git and stay out of it, as the store shots do.
*Recommendation: beside the store set on the lead's machine, with each shot's `shots.json` entry and backend record
committed, so any frame can be re-made.* Default: as recommended.

**Q11. Equipment names on screen.** The roster names real equipment (the Lavi, the Namer, the D9, the UH-60 Yanshuf), which
naming rule N6 admits, so this is a style choice, not a fiction-rule requirement.
*Recommendation: no equipment name in any caption, so the captions carry only the world.* Default: no equipment names.

**Q12. Bought units.** Every shot uses a fresh profile, so nothing bought in the brigade appears (the Remetz laser among them).
*Recommendation: keep the fresh profile, so the trailer shows what a new player gets.* Default: fresh profile.

The summary of these twelve questions is posted on GH-1419 with this document's PR.
