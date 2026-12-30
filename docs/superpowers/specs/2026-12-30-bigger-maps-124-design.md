# Every map at 124x124 tiles: the plan (GH-3348, part of GH-161)

**Status, 30 Dec 2026:** parts 1 to 3 below (the map table, the hard limits, the effect on a mission). Still to
come, after the manager's answer on the pilot: the measured cost on High, Medium and Low, the pilot map and its
pictures, and the recommendation with the order of the maps. Nothing shipped changes in this slice.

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
