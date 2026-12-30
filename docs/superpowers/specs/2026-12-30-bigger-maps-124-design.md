# Every map at 124x124 tiles: the plan (GH-3348, part of GH-161)

**Status, 30 Dec 2026:** sections 1 to 4 (the map table, the hard limits, the effect on a mission, the pilot
choice) and, since the manager's answer, sections 5 to 8: the pilot as built and its seeds, the two alternatives,
the 112 or 120 row, and what must come first. Still to come: the measured cost on High, Medium and Low, the
pilot's pictures, and the order of the maps. Nothing shipped changes: the pilot lives on its own branch.

**Wanted (the lead, 29 Dec):** all maps bigger, 124x124 tiles.

**Domain skills consulted:** levant-terrain, vehicle-movement (and infantry-movement for the walking pace).

How to read the confidence marks: **read** means I read the code or data at this revision (dev fc8a1ea16);
**measured** means a run made for this note, with its conditions beside it; **inferred** means arithmetic on a read
value, not a run; **not measured** means nobody has run it.

---

## 0. The size in numbers

| | 48x48 (today) | 96x96 | 124x124 | 128x128 |
|---|---|---|---|---|
| Side, metres (3 m a tile) | 144 | 288 | 372 | 384 |
| Tiles | 2,304 | 9,216 | 15,376 | 16,384 |
| Area against today | 1 | 4.0 | 6.67 | 7.11 |
| Side against today | 1 | 2.0 | 2.58 | 2.67 |
| A Rifle Squad walks one side (0.9 tiles/s) | 53 s | 107 s | 138 s | 142 s |
| A Lavi drives one side (1.1 tiles/s) | 44 s | 87 s | 113 s | 116 s |
| The Lavi's gun (12 tiles) as a share of the side | 25% | 12.5% | 9.7% | 9.4% |
| A squad's sight (8 tiles) as a share of the side | 17% | 8% | 6.5% | 6.3% |

Speeds, sight and ranges are not in scope to change, so every one of them shrinks against the map by 2.58.
That is the real content of the request: at 124 a gun no longer covers a quarter of the ground, a unit sees a
fifteenth of the side, and a walk that took half a minute takes more than two.

Neither 124 nor 128 is a whole multiple of 48 (2.58 and 2.67). The generator library's upscale stage only
doubles (48 to 96). So **no shipped map can be stretched to either size; every one is a redraw** on the new grid,
as the 96x96 redos were (`docs/agent-notes/maps-and-terrain-design.md`, "Large maps").

---

## 1. Every map: who uses it, and what 124x124 would be for

59 map files. 55 are 48x48; `rujm_sawda` is 80x80; `long_crest`, `milh_flats_l` and `wadi_tarfan_l` are 96x96.
49 missions play on 47 of them (`jurf_nadi` carries three). **read**

What the extra room can be for, by code: **W** another way round, **D** more depth to defend, **V** room for
vehicles to move in bounds (a bound is 8 tiles, a tank gun 12), **T** more town. "Fill" is my proposal from the
map's name, its mission, its force and its tile counts. I have not walked each map, so the three design agents
confirm each row before any JSON, as the campaign rule asks. Force is the issued force; "veh" is how many of
them are vehicles.

### 1.1 Maps that gain nothing: leave them at their size (14)

| Map | Size | Used by | Why nothing |
|---|---|---|---|
| `tutorial_ground` | 48 | `beit_sahwan_0_tutorial` (2 units, 12 min backstop); a visual-gate scene | A training ground teaches clicks. More ground is more walking between lessons. |
| `tile_green`, `tile_knoll`, `tile_orchard`, `tile_road`, `tile_scrub` | 48 | Free Play cards only (tile studies) | They exist to show one ground type. Nothing is fought on them. |
| `marj_perimeter` | 48 | `beit_sahwan_breach` (5 min, six waves, hold a compound) | The compound is the map. A wider field only delays the waves. |
| `wadi_tarfan` | 48 | Online: mirror, KDF v Sarim, camp and points rooms, the quick-match list | Its large form already exists (`wadi_tarfan_l`). The small one is the short room. |
| `milh_flats` | 48 | Online: mirror, camp and points rooms, the quick-match list | Same: `milh_flats_l` exists. |
| `tel_marum` | 48 | Online: mirror, KDF v Sarim, points rooms, the quick-match list; two visual-gate scenes | Its fairness was measured at this size (the saddle doctrine test). A resize is a new fairness study, not a redraw. |
| `rujm_sawda`, `long_crest`, `milh_flats_l`, `wadi_tarfan_l` | 80, 96 | Online only | Out of scope by the issue. |

### 1.2 Maps that gain little (7)

| Map | Mission | Force (veh) | Why little |
|---|---|---|---|
| `beit_sahwan_4` | subterranean | 9 (2) | The fight is at the tunnel mouths of one quarter. More ground lengthens the walk between vents and adds nothing below. |
| `bir_tarsha_5` | subterranean | 9 (1) | Same. |
| `jurf_nadi_4` | subterranean | 12 (2) | Same. |
| `qasr_liwan_5` | subterranean | 10 (2) | Same. |
| `deir_amun_3` | subterranean, with a survive clock | 14 (4) | Tunnels as above; only the four vehicles on the lip would use the room (V). |
| `khan_rafid_4` | clearance, night | 5 (0) | Five teams on foot in a souk. A close fight wants close ground. |
| `bir_tarsha` | recon | 6 (0) | Six teams on foot. A longer search with no vehicle to carry them is only a longer walk. |

### 1.3 Maps with a real use for the room (38)

| Map | Mission | Force (veh) | For | What would fill it |
|---|---|---|---|---|
| `beit_sahwan_outskirts` | recon; ALSO online (mirror, points, quick match), the menu's map, five gated visual scenes | 10 (3) | W | Fields, a second lane and an orchard belt between the start and the town edge (coastal plain). **Costliest map to touch: see 2.5.** It would need a new id for the mission, so the online room keeps the 48. |
| `beit_sahwan_2` (Western Terraces) | foothold, hold | 9 (2) | D | More terrace steps behind the foothold, so a line lost is not the mission lost. 177 structures today: see the 256 cap (2.1). |
| `beit_sahwan_3` (Old Town) | clearance | 12 (4) | T, V | More blocks and a second street for the four vehicles. |
| `bir_tarsha_2` | foothold, hold | 6 (1) | D | Depth behind the well. Its clock is the tightest of all (3.3). |
| `bir_tarsha_3` | clearance, two targets | 8 (1) | T | A second quarter, so the two targets are not in one street. |
| `bir_tarsha_4` | clearance with an escort | 18 (8) | V, W | The most vehicles of any mission. A real road for the escort and a second route beside it. |
| `deir_amun` | recon | 7 (1) | W | A second approach to the bend. |
| `deir_amun_2` (The Bend) | foothold, hold | 14 (3) | D, V | Ground on both banks of the bend to fall back on. |
| `ein_qasab` | recon | 8 (2) | W | A second causeway through the marsh (marsh stops wheels, so V does not apply). |
| `jebel_matar` (Hill Farm) | foothold, seven waves | 8 (2) | D | Farm terraces below the hill for the waves to cross in view. Has a valley backdrop block (2.3). |
| `ein_qasab_3` (Lower Causeway) | buildup | 8 (3) | W, D | A longer causeway and a second dyke. Has a backdrop block. |
| `jurf_nadi` | recon, foothold, clearance (three missions) | 7 to 11 (1) | W, D | A flat village ground (196 house tiles, no ridge, no boulders, 10 cover tiles): it needs relief and cover before it needs room. One redraw serves three missions and costs three plans. |
| `khan_rafid` | recon | 7 (2) | W | Town outskirts with two ways in. |
| `khan_rafid_2` (Ward on the Tell) | foothold, hold | 12 (4) | D, V | The tell's slopes and a lower ward to hold in depth. |
| `khan_rafid_3` (Garden Souk) | clearance | 15 (5) | T, V | More souk. **219 structures today against a cap of 256**, so it cannot grow at all until the cap does (2.1). |
| `mina_sahil`, `mina_sahil_2`, `_3`, `_4` | buildup, three clearances (the last an escort) | 10 to 13 (2 to 3) | D, V | Four close variants of one ground (not the same grid). A quay road and yards behind the harbour. One design, four redraws. |
| `qarn_hadid` (Two Gates) | recon; the sandbox map of four visual-gate scenes | 7 (2) | W | A third way over the wall. |
| `qarn_hadid_2` (Shoulder and Notch) | foothold: raze a gate, hold two | 12 (4) | W, D, V | The two gates far enough apart that neither supports the other, a real approach in bounds, depth north of the wall. **My pilot choice (4).** |
| `qarn_hadid_3` (Village Fields) | clearance | 14 (5) | V, T | Fields wide enough for five vehicles to work around the village. |
| `qasr_liwan`, `_2`, `_3`, `_4` | recon (night), foothold, buildup, clearance | 7 to 10 (2 to 4) | D, V | Flat desert round a fort (no ridge, no boulders): outer works, a wadi approach, a second gate. |
| `tel_marum_1` (Long Valley) | recon | 8 (2) | W | A valley is length. The lead approved its look as it stands, so it goes late. |
| `tel_marum_2` (Terraces) | foothold | 10 (3) | D | More terraces. Its ground is in flight on GH-3187. |
| `tel_marum_3` (Massif) | clearance | 12 (5) | V, W | A way round the massif for the five vehicles. In flight on GH-3187. |
| `umm_zeitoun` (Basin) | recon | 8 (2) | W | Olive terraces on both rims. |
| `umm_zeitoun_2` (South Rim) | buildup | 11 (3) | D | The rim held in depth. |
| `umm_zeitoun_3` (Between the Horns) | clearance | 13 (5) | V, W | Round either horn. |
| `umm_zeitoun_4` (Shelf and Summit) | clearance | 15 (5) | V, D | A wider shelf under the summit. |
| `wadi_halam_basin` | recon with a hold, six waves | 7 (2) | W | A third ford. |
| `wadi_halam_2` (Bunded Pasture) | laager | 7 (2) | D | A laager wants ground to see across. |
| `wadi_halam_3` (Cattle Track) | buildup, seven waves | 7 (3) | W | The track and a parallel one. |
| `wadi_halam_4` (Terraced Village) | clearance; one visual-gate scene; a backdrop block | 8 (3) | T | More village. |
| `wadi_halam_5` (Depot on the Embankment) | clearance | 9 (4) | D, V | The embankment's length. |

So the honest count is **38 maps with a use for the room, 7 with little, 14 with none**. "All maps" as written
would spend the most on the maps that gain least: the tutorial, the five tile studies and the short online
rooms. The two words that keep coming up are D and V; T is blocked today by the structure cap (2.1).

One caution from the 96x96 work: a bare large plain is not neutral. It read KDF 75 and 71% in placed rooms
before anything was built on it. Room has to be filled, and what fills it changes who wins.

---

## 2. Every hard limit a 124x124 map meets

### 2.1 The sim

| Limit | Where | At 124 | At 128 |
|---|---|---|---|
| Map side, schema | `map.schema.json` width and height, maximum 128 | fits | fits, at the cap |
| Squared distance wraps when w² + h² reaches 32,768 | `distSqFx` in `sim.ts` (it squares 256ths of a tile in 32 bits); `gridFits` in `detection-grid.ts` | 30,752: **fits, 6% under** | 32,768: **the first size that fails.** The detection grid switches itself off (every observer scans every target again, about 1.0 ms against 0.45 at 300 units), and two units in opposite corners can read as point-blank everywhere else `distSqFx` is used. |
| The same sum in Q16.16 tiles² (`fx.mul(dx, dx) + fx.mul(dy, dy)`) | nine sites; I read three long-range ones, all clamped to 3 tiles or to a short scan | fits (inferred for the other six) | 32,768 overflows the type |
| Anything standing outside the map | targets off the map go on the detection overflow list today | A unit more than about 5.6 tiles outside one corner is 181 tiles from the far corner, which wraps. **Not established here whether anything flies that far out.** The pilot must check it. | worse |
| Structures a world | `MAX_STRUCTURES = 256` in `sim.ts` ("too many structures" throws) | **`khan_rafid_3` has 219, `beit_sahwan_2` 177, `deir_amun_2` 136, `wadi_halam_5` 114** at 48x48 (**measured**, parsed from the shipped files). Built as densely as today over 6.67 times the ground, any map with 39 or more passes 256: that is 34 of the 55. Built only 2.58 times as much (by the side), 7 still pass it. Raising the cap changes the snapshot format and the sim epoch. | same |
| A path field | 5 bytes a tile | 76,880 bytes a field (11,520 today, 46,080 at 96). The pool at its floor of 128 fields is 9.4 MiB (1.4 MiB today), and one big order takes it past the floor for good. | 81,920 bytes |
| Building one path field | `FlowField.compute` | **526 µs** mean (87 today, 327 at 96): **6.0 times today's** (measured, below) | 544 µs |
| A big order's tick, as dev stands | GH-2766 counted 211 builds for a 240-unit box order, 244 for a scatter | 211 x 0.53 ms is about **110 ms in one 50 ms tick** (inferred from the two measurements; not measured as a tick) | about 115 ms |
| The same with PR 2784 | 262,144 cells a tick, half to each side | 8 fields a side a tick, so the order tick builds about 9 (5 ms) and the last of 211 members waits about 27 ticks (1.3 s) for its own field, walking the order's anchor field meanwhile (inferred). A scatter order (a separate command for each unit) is **not** spread by that PR: about 128 ms. | 8 a side |
| Unit capacity, detection cells, per-tile masks | sized from the map or the capacity at construction | fit | fit |

The field-build measurement: nearest-neighbour stretches of four shipped maps, 200 goals each, median of 7
repeats, the live `FlowField`. Apple M5 Pro, Node 26.13.1, CPU only, load average 9 to 10 (so the absolute
figures are high; GH-2766 read 62 to 65 µs at 48x48 when quiet). The ratios are the finding.

| Map (stretched) | 48 | 64 | 96 | 124 | 128 |
|---|---|---|---|---|---|
| `beit_sahwan_outskirts` | 80 | 144 | 312 | 520 | 553 |
| `qarn_hadid` | 101 | 170 | 369 | 580 | 622 |
| `tel_marum` (wheels) | 61 | 109 | 248 | 392 | 414 |
| `wadi_tarfan` | 108 | 178 | 377 | 613 | 586 |
| mean, µs | 87 | 150 | 327 | 526 | 544 |

**So PR 2784 is not optional at 124.** At 64x64 the big order was 87% of a tick; at 124 it is twice a tick.
And PR 2784 alone leaves the scatter case over the budget.

### 2.2 The drawing side (read by a search of `packages/render`; I spot-checked the starred rows)

Nothing refuses a 124 or a 128 map. Everything costs more, and three things get visibly coarser.

| Item | Where | At 124 |
|---|---|---|
| Ground chunks of 32 tiles ★ | `terrain/chunks.ts` | 4 x 4 chunks, the last 28 wide (clipped to the map, safe). 128 is 4 x 4 exactly. Every resized map leaves the one-mesh path that keeps today's golden pictures still. |
| Ditch chunks of 8 tiles | same | 16 x 16, the last 4 wide. A ditch is about 38k triangles a segment, so a longer ditch is the dearest thing to draw. |
| Control map, 8 texels a tile | `terrain/control-map.ts` | 992² (1024² at 128), about 4 MB a texture, two or three of them; the CPU build is about 6.7 times today's. The GH-3187 limits were 200 ms at load and 11 ms for a splice at 48x48: **not measured** at 124. |
| Land and macro fields, fixed at 256² | `land-field.ts`, `control-map.ts` | 5.3 texels a tile today, **2.1 at 124**: the land look of GH-3187 and GH-3325 goes soft. It was drawn for today's edges. |
| Backdrop floor, one map of margin each way | `terrain/backdrop.ts` | about 277k triangles against 41k, and a 1488² floor texture. |
| Scenery props, capped at 150 a map ★ | `terrain/prop-place.ts` | The same 150 over 6.7 times the ground: thin, and the cap has a north-west bias when it binds. |
| Shadow box in map mode | `lighting.ts` | 2.5 times coarser a texel; play uses the camera fit, so this shows in the minimap photograph. |
| Zoom floor 0.35 | `ui/camera-input.ts` | The whole map is 2,778 x 1,389 px at the floor: it never fits a 1920 x 1080 screen. Edge pan is 18 tiles a second: 7 s to cross. |
| Minimap, 280 px above 48 tiles | `ui/minimap.ts` | 2.26 px a tile (4.4 today on its 210 px box); a unit dot sits at its 3 px floor. |
| Briefing photograph, 960 px | `main.ts` | 7.7 px a tile against the 13 it was tuned for. |
| Draw-call ceilings | `perf:census`, `terrain-chunk-budget.test.ts` | Today's pins are for 48x48 (145 empty-scene calls) and Rujm at 80. Nothing gates 124. |
| Decal, smoke and wear pools | absolute caps | Unchanged; a longer fight over more ground reaches them sooner. |

Indices are 32-bit and no texture passes 4096, so there is no overflow to fear. Frame time, memory and loading
time are **not measured**: they are RL Old Mac's run once the pilot map exists (the commands are in the
slice's note).

### 2.3 The data checks and tools

| Check | At 124 | At 128 |
|---|---|---|
| `pnpm backdrop:layout` (`tools/backdrop/layout.py`): both sides a multiple of 16 ★ | **refused** (124 = 7 x 16 + 12). Three maps carry a backdrop block today: `jebel_matar`, `ein_qasab_3`, `wadi_halam_4`. | accepted, 8 slots a side |
| The generator library (`tools/maps/lib/upscale.mjs`) | doubles only: a new stage or hand-drawn sketches at the new grid | same |
| `tools/src/large_map_verify.ts` | each spec names its size (80 or 96); a 124 spec is new | same |
| `mission.schema.json`: `target_minutes` 5 to 7; `validate_time_limit.mjs` | see part 3 | same |
| `tools/src/sim_epoch.test.ts` ★ | folds all of `data/maps` and `data/missions`: every redraw is a sim-epoch history line, and the epoch moves once a promotion | same |
| `validate_versus_modes.mjs`: above 48 a map is "large" (set-up band exactly 12, flag path at least 80) | only if an online 48 map is resized | same |

### 2.4 The app, the saves and the online rooms

- **Positions written in code** (read): `SANDBOX_SEATS` and `VERSUS_SEATS` (four maps each), `FORMED_UP` tile
  lists for `tel_marum` and `tel_marum_1`, `sandbox-anchors.pinned.json`, the generated content manifest.
- **Map lists** have no size check beside them: `VERSUS_FAIR_MAPS`, `WIN_MODE_FAIR_MAPS`,
  `FACTION_MATCHUP_MAPS`, `FLAG_SETUP_MAPS`, `CASUAL_MAPS`, the Worker's map ids, `UNLISTED_MAP_IDS`. Every
  fairness entry rests on a measurement at today's size.
- **Online rooms:** a world snapshot grows about 12 bytes a tile, so about 180 KiB of tiles at 124 before any
  unit, against a 1 MiB raw cap and 64 KiB compressed (inferred; the 96x96 world measured 389 KiB raw and 6.6
  KiB compressed at capacity 512). It fits on paper and is not measured. It only matters if an online map is
  resized, which I advise against (1.1).
- **Download:** the 59 map files are 460 KB today. A 124 map is about 6.7 times a 48 one (`long_crest` at 96 is
  20.7 KB against 5.9 KB for `qarn_hadid_2`), so 38 redraws add roughly 1.3 MB of map data before compression
  (inferred).

### 2.5 The pinned tests

A search found 323 test files outside the sim that name a shipped map and about 165 that also hold tile pairs
(an upper bound; many pairs are unrelated). The ones that matter most:

- `sim_epoch.test.ts` (any map or mission edit), `theme-identity.test.ts`, `map_triangles.test.ts`;
- the visual gate: twelve scenes whose cameras are fixed tiles on `beit_sahwan_outskirts` (two), `tel_marum`
  (two), `qarn_hadid` (four), `wadi_halam_4`, `tutorial_ground` and the mission `beit_sahwan_3_clearance`;
- each arc's ground and doctrine tests (`beit_sahwan_ground`, `tel_marum_ground`, `qarn_hadid_doctrine`, ...);
- `sandbox-anchors.test.ts`, `terrain-chunks.test.ts`, the playtest plans and `win_times.json`.

`beit_sahwan_outskirts` is the worst single map to resize: a mission, an online room in three lists, the
menu's picture, five gated scenes, the draw-call census and the sim-scaling baseline all stand on it.

### 2.6 124 or 128?

**124 is the right side of a real line, and 128 is the wrong side of it.**

- The drawing side would rather have 128: four ground chunks exactly, eight backdrop slots, power-of-two
  textures.
- The sim cannot take 128 as it stands. 128x128 is the first square map on which a squared distance wraps.
  Curing that is a sim change to `distSqFx` and its users (risk R4, the golden hash, the epoch, sim-guard).
- 124 fits the sim with 6% to spare and costs the drawing side only a short last chunk. Its one real refusal is
  the backdrop layout tool, which wants a multiple of 16.

If a round number matters more than the lead's figure, the round sizes that leave the sim alone are **112**
(7 x 16: the backdrop tool accepts it; 3.5 chunks) and **120** (2.5 x 48, so two sketch cells become five
tiles). My recommendation is to keep 124 and teach the backdrop tool a part slot, a tools change, sooner than
touch the sim for 128.

---

## 3. What it does to a mission

### 3.1 Walking

| Unit | Tiles a second | One side at 48 | One side at 124 |
|---|---|---|---|
| Sniper team | 0.45 | 107 s | 276 s |
| Mortar team | 0.65 | 74 s | 191 s |
| Rifle Squad, Sarim rifles | 0.9 | 53 s | 138 s |
| Lavi | 1.1 | 44 s | 113 s |
| Namer | 1.3 | 37 s | 95 s |
| Eitan | 1.8 | 27 s | 69 s |
| Jeep | 2.9 | 17 s | 43 s |

A mission is 5 to 7 minutes by schema. On a 124 map a squad on foot spends 2.3 minutes crossing one side, a
mortar team more than 3. The carriers become what moves infantry, which is true to the ground (doctrine has
the dismounts ride to a dismount point), but it changes how every mission is played. A redraw that simply
scales today's distances by 2.58 makes each mission mostly a walk.

Three ways to spend the room, for the lead to choose between. They can differ by map.

1. **Keep 5 to 7 minutes: the fight stays about today's size and the rest is ground to use.** The objective sits
   within today's walk of the start; the new ground is the second way round, the depth behind, the room for
   vehicles. No schema change. This is what the table in 1.3 assumes.
2. **Longer missions on big maps.** `target_minutes` up to about 12 and `time_limit_s` with it. A schema change
   and a lead ruling (the 5 to 7 band is his), and the campaign's rhythm changes.
3. **Mounted starts.** The force starts in its carriers at the edge and rides in. Keeps the clock, uses the
   room, and needs every such mission to issue enough seats.

### 3.2 The clock, the waves and the markers

- **`target_minutes` and `time_limit_s`:** nothing in the runtime reads the first; the second is a defeat.
  `validate:data` wants the limit at least twice the target and 60 s clear of every primary deadline; `pnpm
  playtest` wants 120 s and 20% over the slowest of 30 seeds.
- **Where the clock is already tight** (the scripted plan's slowest win against the limit, from
  `win_times.json`): `bir_tarsha_2_foothold` 672 of 900 s, `jurf_nadi_2_foothold` 527 of 840,
  `wadi_halam_2_laager` 480 of 840, `khan_rafid_4_clearance` 426 of 720. The median slowest win is 269 s. How
  much of a win is walking is **not measured**, so I will not quote a new time; the pilot measures it.
- **Objective deadlines.** Example, the pilot candidate: "raze the revetment inside five minutes". The demolition
  team walks about 30 tiles to the gate today (35 s at 0.85 tiles a second); scaled by 2.58 that is 91 s of the
  300.
- **Waves** are timed in seconds and walk from a marker to a marker. Every wave arrives later by its longer
  walk, so each `at_seconds` and each hold window is re-timed by hand. 128 wave entries across the 49 missions
  is the size of that job (counted from the mission files; **read**).
- **Sight does not grow,** so `locate` objectives (in 21 missions) mean searching 6.7 times the ground with
  the same eyes. That is the recon phase most changed.
- **Positions to re-author:** 1,284 number pairs in the 49 mission files (placements, starts, waypoints), 664
  markers, 335 zones and 42 tunnels in the map files, and 27 plan files for the playtest. Scaling them by a
  factor is not enough: a placement must land on open ground of the redrawn map.
- **The winning plan's 30 of 30 seeds** is re-proved for every redrawn mission, and `win_times.json` is measured again.

### 3.3 Save games

- **A player's campaign survives.** A save slot holds the ledger, the brigade account and the tutorial flag. None
  of them holds a tile, a map id or a map size; marked intel is kept by tag name, not by position (read:
  `ledger-shape.ts`, `mission.ts`). Keep every placement `tag` a mission's ledger contract names, and the next
  mission still finds its intel.
- **A mission suspended in the middle does not resume** on a resized map. The snapshot reader refuses a width or
  height that differs, and the sim epoch moves with any map change, so the player sees the older-version
  refusal. The record is kept, not deleted. This is what already happens to a suspended mission at every
  promotion that moves the epoch, so it is not new, but 38 maps at once means every suspended mission in the
  game.
- **Scores.** Brigade credits pay for improvement within the campaign. Whether a best score made on the 48 map
  should stand against a new attempt on the 124 one is a question for the lead; I have not traced what the
  code does with it.
- **Replays** of online games store the map id, not its size. Not touched if the online maps keep their size.

---

## 4. The pilot I would choose: `qarn_hadid_2` (The Shoulder and the Notch)

- **It uses the room for three of the four reasons at once.** A rock wall with two gates, the shoulder and the
  notch. Today they are 20 tiles apart. At 124 they would be about 50: "hold both gates, knowing that neither
  can support the other" becomes a fact of the ground. South of the wall four vehicles have room to bound
  (V); the notch against the shoulder is the second way round (W); north of the wall there is depth for the
  three-minute hold (D).
- **It exercises every clock in part 3:** a five-minute raze deadline, a three-minute hold, three timed waves
  from two markers, a secondary objective, nine markers and three zones.
- **It is cheap to isolate.** One mission, no online room, no Free Play pin beyond its card, not a visual-gate
  scene (those use `qarn_hadid`, not `_2`), no backdrop block, and not in flight on GH-3187 or GH-3325.
- **It is relief-led,** with 8 structures (a small village north of the wall), so it is far from the structure
  cap, and it is the highland ground the last two land slices were drawn for.

Second choice: `bir_tarsha_4_clearance` (18 units, 8 vehicles, an escort): the clearest case for vehicles and
the heaviest load on path fields, but its escort makes the clock the whole question. Third:
`wadi_halam_basin` (a third ford), which would also bring the green theme's grass cost into the pilot.

---

## 5. The pilot as built (branch `claude/gh3348-pilot-qarn-hadid-2`, on that branch only)

**Ruled by the manager, 30 Dec:** the pilot is `qarn_hadid_2`; it keeps 5 to 7 minutes and the fight about today's
size, and spends the new ground on the flank, the depth and the vehicles; 124x124 is the lead's number and stays.

### 5.1 What was drawn

`tools/maps/qarn_hadid_2/build.mjs` writes the map (`--check`, `--print`), as the 96x96 generators do. It reads
nothing from the 48x48 file. It uses the 48x48 map's own symbols and no new kind of content, so that the frame-time
reading measures the size.

- **The fight keeps its distances.** The switchback, its gate and the road up from the start line are drawn from
  the same sketch, moved by (+21, +50).
- **The flank.** The notch is 51 tiles east of the shoulder gate (20 before). A rock spur north of the wall stands
  between the two gate fields; the lateral road goes round its tip.
- **Depth.** 62 rows north of the wall (12 before), in three steps: the gate fields at level 1, a terrace at 2,
  the village plateau at 3. The village has 19 buildings (8 before).
- **Room for vehicles.** A south plain of 46 rows by 124 columns, a track of 41 tiles from the start line to the
  notch mouth past the hollow and under the boulder bench, and cover clumps on a nine-tile grid outside the
  fight's own ground.

| Walked with the game's own path field, in steps | 48x48 | 124x124 |
|---|---|---|
| Start line to the shoulder gate, on wheels | 38 | 38 |
| North junction to the shoulder gate, on foot | 12 | 12 |
| Start line to the north junction with the shoulder shut (round by the notch), on foot | 40 | 99 |
| Start line to the hollow, on foot | 15 | 27 |
| Village square to the notch, on foot | 19 | 57 |

The mission: every position moved with the ground it stood on. The two waves from the village start 55 s and
50 s earlier (185 s and 280 s), because their walk is 47 tiles longer and they should arrive when they did.
Nothing else in the mission changed: the same objectives, clocks, force and enemy.

### 5.2 The seeds and the length of a win (measured)

The campaign's winning plans on the 30 sweep seeds, three seed processes at a time, against
`tools/src/backtest/win_times.json` (CPU only, Apple M5 Pro, Node 26.13.1):

| Line | wins | middle, s | fastest, s | slowest, s |
|---|---|---|---|---|
| `qarn_hadid_2_foothold`, 48x48 (on file) | 30 of 30 | 210.4 | 210.4 | 210.4 |
| `qarn_hadid_2_foothold`, 124x124 | 30 of 30 | 213.15 | 210.8 | 215.35 |
| `qarn_hadid_3_clearance`, played on the ledger II hands it | 30 of 30 | 208.05 (unchanged) | 196.7 to 204.95 | 257.55 to 262.65 |

5 of the 79 lines moved, all of them Qarn Hadid II or III; every line still wins 30 of 30.

**A win takes the same time: +1%.** That is what "keep the fight today's size" buys, and it is also a limit on
what this reading can say: this mission's win is its 180-second hold plus about half a minute, so the clock
never measured the walk. A mission won by reaching something would move with the distance. Why the time now
varies by up to 5 s between seeds, where it did not vary at all, is **not established**.

The marker-based ladder (`qh_ladder.ts`, 6 seeds): no orders 0 of 6, one attack-move 0 of 6, the sensible plan 6 of
6 in 3.5 minutes. I did not run the same ladder on the 48x48 map.

**What a person would notice, which no seed measures:** the enemy cell that walks from the shoulder to the road
by the notch now has about 70 tiles further to go (32 + 28 tiles before, 72 + 60 now, by my own distance
script). It was the main danger to the demolition party. The mission is easier there, by the map alone.

### 5.3 What the redraw cost in the repository

Measured by running the whole suite on the pilot branch (three workers; 43,793 tests). One redrawn map and
its mission moved **eleven files**:

| File | Why it moved |
|---|---|
| `tools/maps/qarn_hadid_2/build.mjs` and `build.d.mts` | New: the generator. |
| `data/maps/qarn_hadid_2.json` | Written by the generator (33 kB against 6 kB). |
| `data/missions/qarn_hadid_2_foothold.json` | Positions; two wave times. |
| `tools/src/backtest/playtest.ts` | The winning plan's tiles. |
| `tools/src/qarn_hadid_ground.test.ts` | The map's own ground facts. |
| `tools/src/high_ground_maps.test.ts` | Rises: 17 to 1. The three steps north of the wall lift the middle open level, so less ground counts as high. |
| `packages/sim/src/sim-epoch.ts` | The fingerprint folds every map and mission file. |
| `packages/app/src/sandbox-anchors.pinned.json` | The sandbox's two anchors. |
| `packages/app/src/terrain-defaults.fixture.json` | The recorded terrain digest. |
| `packages/app/src/height-blend-field.test.ts` | Rock 16.2 to 4.3 and hollow 7.7 to 2.2 (share of the ground). |

Nine tests in four files were red before the pins moved, and none after. `tools/src/backtest/win_times.json`
is a report, not a gate, and is not rewritten on the pilot branch.

**Three things the pins showed, each a cost for every later map:**

- **The intel rule reads the map's middle level.** A redraw that adds ground at a new level changes how many
  "rises" the map has (17 to 1 here), and the intel earn rule reads them (`intel-earn.ts`). The pilot's
  mission still wins; whether a redraw changes a mission's intel income is **not measured**.
- **The sandbox starts its two forces out of contact.** Its rule puts the opposition at the marker nearest
  60% of the map's side from the start: 29 tiles away on the 48x48 map, 78 on this one. The free-play
  walk of a 124 map needs measured seats, and the frame-time command below photographs two forces that
  cannot see each other unless it is given them.
- **The sim-epoch fingerprint moves with every map.** The epoch itself need not: a save suspended on the old
  size is refused by its size. Each landing slice must say so in the history, and the promotion decides.

A redraw of this kind is one slice a map: one generator, one mission, one plan, about ten pins. Maps of one
arc share a ledger and a plan chain (Qarn Hadid III moved when II did), so an arc should land together or in
order.

### 5.4 Still to do in the pilot

- **Frame time, memory and loading time** on High, Medium and Low, against the 48x48 map and `long_crest`: RL
  Old Mac, with the commands in the slice's note. Not run.
- **The three play-zoom pictures** beside today's: one Metal run, on the manager's word.
- **The 300-unit order at 124:** the tool takes `--side=124` now (`map64-spike.ts`); the run itself goes with
  the Old Mac numbers, and again on PR 2784's branch.
- **How far outside the map a unit can stand** (2.1, the distance wrap): not looked at yet.
- **What a player finds in the new ground.** In this mission, nothing calls him there: every enemy, wave and
  objective stands where it did, on the shoulder, at the notch and in the hollow. North of the wall there are
  the two gate fields, the terrace, a scree field, one rock horn and the village; south of the start there
  are cover clumps, the road and one more step down. The top-down sheet shows it as mostly empty, and it is.
  Whether that land needs content of its own (a second objective, a patrol, a reason to drive the track) is
  the first question for the pictures, and it is the same question as section 6.

---

## 6. The two alternatives to "keep the fight today's size", and what each would cost

The pilot took the first of the three ways in 3.1. The other two, for the lead:

| | Longer missions on big maps | Mounted starts |
|---|---|---|
| What changes for the player | A mission of 10 to 12 minutes. 49 missions at five more minutes each is about four more hours of campaign. | The force starts in its carriers at the map edge and rides to a dismount point. |
| Rule changes | `target_minutes` is 5 to 7 in the mission schema, by the lead's ruling; `time_limit_s` is at least twice it. Both move, and the one named exemption (the tutorial) stops being one. | None in the schema. A mission needs seats for its teams. |
| What the data has today | The scripted plan's slowest win is 228 s inside the limit on the tightest mission (`bir_tarsha_2`). | By two rough counts, between 28 and 31 of the 49 missions issue seats for every team on foot; 8 issue no ground carrier at all. |
| Work a mission | Every wave, deadline and hold re-timed; the plan re-proved on 30 seeds; `win_times.json`; the time-limit table in `validate_time_limit.test.ts`. | A new start layout and a plan that begins with a dismount; more carriers issued where seats are short, which changes the force and so the balance. |
| Hidden costs | The mid-mission save and an online replay both grow with minutes (the command log is capped at 2,000,000 characters). The playtest and its 30-seed sweep take longer in CI in proportion. | A dismount is instant today, half a tile from the hull (the infantry-movement skill's gap 4), so a mounted start would show that at the start of every mission. |
| Sim change | None. | None needed; the ramp dismount would be one. |

My reading: longer missions are the lead's call on the campaign's rhythm and nothing else stands in their way.
Mounted starts fit the ground best and cost the most design work a mission.

## 7. If the size were 112 or 120 (information only; the plan's size is the lead's 124)

| | 112x112 | 120x120 | 124x124 |
|---|---|---|---|
| Tiles, against today | 12,544 (5.4) | 14,400 (6.25) | 15,376 (6.7) |
| The sim's distance limit (32,768) | 25,088: fits | 28,800: fits | 30,752: fits |
| `pnpm backdrop:layout` (multiples of 16) | accepted | refused | refused |
| Ground chunks of 32 | 3.5 a side | 3.75 a side | 3.875 a side |
| A whole multiple of 48 | no (2.33) | no (2.5: two sketch cells make five tiles) | no (2.58) |
| One path field, by tiles | about 0.8 of 124's | about 0.94 | 1 |

112 removes one blocker (the valley tool) and saves about a fifth of every cost. 120 removes none. Neither
changes anything else in this plan.

## 8. What must come first, before the other maps

Stated plainly. None of these is needed for the pilot; each is needed before the maps it names.

1. **PR 2784** (a group order's path fields spread over ticks). Without it one order to 240 units is about 110 ms
   in a 50 ms tick at 124. Needed before **any** 124 map ships.
2. **The scatter order.** A separate command for each unit is not spread by PR 2784: about 128 ms at 124. It needs
   its own budget in the sim. Needed before any 124 map ships, because a player can do it on any map.
3. **The 256-structure cap.** `khan_rafid_3` has 219 at 48x48. Raising the cap is a sim change, a snapshot format
   change and a sim-epoch change. Needed before any town map grows: the Khan Rafid arc, `beit_sahwan_2` and
   `_3`, `deir_amun_2`, `wadi_halam_5`.
4. **The valley tool.** `pnpm backdrop:layout` refuses a side that is not a multiple of 16, and the valley kit and
   the land look of GH-3187 and GH-3325 were drawn for today's edges (the land field falls from 5.3 to 2.1 texels a
   tile). Needed before the three maps with a valley (`jebel_matar`, `ein_qasab_3`, `wadi_halam_4`), and before the
   lead judges the look of any 124 map as final.

Also before the first map ships, though smaller: a frame-cost gate that reads a 124 map (nothing gates one
today), and the lead's choice among the three ways to spend the room (3.1 and 6).

The order of the maps and the size of a slice wait for the Old Mac numbers and the pictures. What the pilot
already says about a slice is in 5.3.
