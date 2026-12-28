# Ground beyond every map's edge: slicing and decisions (GH-1402)

Status: **RULED 1 Dec 2026: the lead accepted D1 to D6 as recommended** (section 7). Design only: no code, no art, no render, no Meshy call here. Author: tech art.
Issue: GH-1402 (epic, D7, "zoomed out, most maps end in a slab edge"). Depends on the backdrop kit work in GH-161.
Skills read: `levant-terrain`, `rts-art-direction`. Notes read: `docs/agent-notes/terrain-rendering.md` ("The valley backdrop").
Numbers are tagged **measured** (read from the repo today), **derived** (arithmetic on measured values) or **estimate** (not measured; a Mac run settles it).

## 1. Where we are (measured)

- **Three maps carry a `backdrop` block today, not one**: `wadi_halam_4`, `ein_qasab_3` and `jebel_matar`, each 46 pieces of the one kit, `wadi_halam_kit`. The other 55 end in the flat skirt.
- **The 58 shipped maps:** 55 are 48x48, `rujm_sawda` is 80x80, `milh_flats_l` and `wadi_tarfan_l` are 96x96. By `terrain` theme: arid 38 (31 named and 7 with no `terrain` key, which defaults to arid: `beit_sahwan_outskirts`, `marj_perimeter`, `tutorial_ground`, `tile_knoll`, `tile_orchard`, `tile_road`, `tile_scrub`), highland 11, green 6 (`wadi_halam_2/3/4/5/basin`, `tile_green`), wetland 3.
- **The kit** (`art/meshes/backdrop/wadi_halam_kit.glb`, built in Blender by `tools/backdrop/build_kit.py`, no Meshy): 19 pieces, each with a LOD1 twin (38 meshes, 112,892 triangles in the file), one 2048x2048 JPEG atlas. Its logical texture memory is 2048 x 2048 x 4 x 4/3 = **22.4 MiB** (derived, by `validate:meshes`'s own header formula). The placed kit is pinned between 100k and 250k triangles by `backdrop_lozenge.test.ts` (the kit-spec budget).
- **The look is a green limestone valley**: olive terraces, white houses, pasture floor. The floor's tones are palette keys hard-coded in `backdrop.ts`. `levant-terrain` ("Desert maps need desert foliage", the mistakes list: sand everywhere, wrong trees, one stone for all) makes that look **wrong for a desert map**. So one kit cannot cover the arid group.
- **Placement is a slot grammar for an `ns` valley only** (`tools/backdrop/layout.py`: 16-tile slots; far sides west and north, near sides east and south, because the camera is fixed). `backdrop:layout` (`layout_cli.py`) takes `--map` and `--write`, hard-codes `KIT_ID = "wadi_halam_kit"`, and a second `--write` overwrites a hand-edited block.
- **The lozenge test already runs on every map that has a block** (`backdrop_lozenge.test.ts` iterates the maps), but it loads one kit fixture (`readKitFixture`, the Wadi Halam GLB) and its non-vacuity and red-first checks name `wadi_halam_4`.
- **Four places name the one kit by hand:** `layout_cli.py` (`KIT_ID`), `textured-backdrop.ts` (`TEXTURED_BACKDROP_KITS`, `KIT_PIECES`), `validate_mesh_assets.py` (`TEXTURED_BACKDROP_EXEMPT`, `BACKDROP_PIECES`) and the app's `BACKDROP_MESHES` (`mesh-catalogue.ts`). A second kit touches all four.

## 2. Which kit per theme (recommendation)

| Theme (maps) | Region, or terrain class for the Marj (`levant-terrain`) | Kit | Why |
|---|---|---|---|
| green (6: 1 done) | south Golan / Yarmouk pasture, winter | `wadi_halam_kit`, as is | It was built for it |
| wetland (3: 2 done) | Hula valley | `wadi_halam_kit`, already shipped on two | One map left |
| highland (11) | Upper Galilee / south Lebanon: grey limestone over terra rossa, terraces, oak and pine | `wadi_halam_kit` for the first pass, floor tone from the theme (terra rossa), judged on a mock | The kit is already limestone terraces and olives, which are Galilean. A dedicated kit only if the mock reads wrong |
| arid, coastal plain (Marj maps: `beit_sahwan_*`, `khan_rafid_*`, `deir_amun_*`; plus the maps whose region slice S0 names the same) | sandy coastal plain: citrus, eucalyptus rows, sabra hedges, greenhouses, a low kurkar and dune line | **new kit K2, "plain"**: low horizon, low-relief pieces, instanced rows and houses | Must not draw valley walls over a flat plain |
| arid, desert wadi (`wadi_tarfan`, `wadi_tarfan_l`) | Negev / Arava wadi | **new kit K3, "escarpment"**: bare rock walls and fans | Real desert is mostly stone, not sand |
| arid, other (`milh_flats*` loess or salt flat, `rujm_sawda` basalt "Black Desert", `bir_tarsha*`, `jurf_nadi*`, `mina_sahil*`, `qasr_liwan*`) | `milh_flats` and `rujm_sawda` mapped in the skill; the rest NOT mapped to a region anywhere I can read | S0 names a region per map; K2 or K3 with a basalt palette for `rujm_sawda` (G1 in the skill's gap list) | Do not guess a region from a map's name |

A kit is **geometry plus an atlas, and the atlas is the expensive part**. A recoloured palette (basalt instead of limestone) is a floor-tone and vertex-colour change, not a new atlas.

## 3. What `backdrop:layout` needs to work beyond Wadi Halam

1. **A kit registry, one table.** Kit id, grammar, piece list with triangle caps, textured or not, GLB path. Today four files each carry a copy; a pinning test fails when one disagrees (red-first: remove one entry, watch it go red).
2. **`--kit=<id>`** (default: the map's own block, else the kit its row in the S0 region table names; as built in S1, section 10: the table already names a kit per map, and a theme default would be wrong for the arid maps split between K2 and K3) in place of the constant, and **`--check`**, which prints whether a map's committed block equals a fresh layout. **`--write` refuses a map that already has a block** unless `--force`, so a hand edit is never silently lost (today's behaviour is the opposite).
3. **A grammar per kit.** `ns` stays. The schema allows `ew` and there is no grammar; add none until a map needs it (the lozenge test shows when). K2 needs its own slot grammar (low pieces; a far horizon, not walls).
4. **Sizes other than 48.** The grammar cuts each side into 16-tile slots, which divides 80 and 96, but the head wall (32 tiles) and the corner pieces are written for 48. S1 runs the grammar on `rujm_sawda` and the two 96x96 maps and reads the result before anything is blessed.
5. **A theme-keyed floor tone.** The floor is "plain pasture" from palette keys fixed in `backdrop.ts`. Highland needs a terra rossa floor and the arid kits a dust one: a per-theme ramp table next to `TERRAIN_THEMES`, never keyed on a map id. Presentation only.
6. **A census gate** (`tools/src/backdrop_census.test.ts`): every shipped map has a `backdrop` block **or** an entry in a named-reason list, and every reason is one line. Red-first: add a map with neither.

## 4. The lozenge test, per map

The check is geometric, so zoom does not matter: a point that hides no map ground hides none at any zoom (orthographic camera). It already runs per map with a block. Changes:
- **A fixture per kit** (`readKitFixture(kit)`), loaded from the map's own `backdrop.kit`.
- **Per-kit red-first mutation**: each kit's first map pins "a shipped piece pushed 2 tiles inward goes red" (as `wadi_halam_4` does).
- **Per-map non-vacuity**: a map's placed kit must have more than a floor of pieces and triangles, and stay at or under the 250k cap. Today the 250k cap is asserted for `wadi_halam_4` alone.
- Both full meshes and LOD1 twins are checked, as today. Maps with relief at the rim (`ELEV`) read their real rim, as today.

## 5. Budget on the largest map (96x96)

- **Placed triangles (estimate; the main risk).** Pieces scale with the perimeter: 96x96 has twice the edge of 48x48, so about twice the pieces. If `wadi_halam_4`'s placed total is near the middle of its 100k to 250k pin, a 96x96 map lands at or over the 250k cap. Cost at minimum zoom is about 7 ns a triangle (measured, in the notes): 250k is about 1.75 ms of tiler time (derived). Mitigation, chosen per map in S7: thin the crests and terraces on far sides, and let LOD1 rule below zoom 0.6 (`LOD1_BELOW_ZOOM`).
- **Floor (derived).** The floor runs to a 48-tile margin: a 192x192-tile square on a 96 map (1.78x the 144x144 of a 48 map). Its bake is 4 texels a tile: 192 x 192 x 16 x 4 B = 2.25 MiB, 3.0 MiB with mips, against 1.7 MiB on a 48 map. Its ring is about 27.6k tiles against 18.4k (1.5x).
- **Texture memory.** A textured kit costs its atlas once per mission that names it (22.4 MiB for K1). `perf:memory`'s heaviest roster holds 882 of 1,015 MiB (measured, `validate_mesh_assets.py` comment), about 133 MiB of headroom shared by everything; the roster census counts unit textures only and is report-only. **S2 adds the kit atlas and floor bake to the census figure, and S7 reads `perf:memory` and the frame bench on the three large maps on the Mac.** No threshold changes.
- **For new kits** I recommend a **1024 px atlas, 5.3 MiB** (derived), not 2048: backdrop pieces are far from the camera. K1 keeps its 2048.

## 6. Slices (each 1 to 5 days; every check ships red first; every frame-moving slice goes to the bless path from CI numbers, after the lead has seen the picture)

Stations: **cloud** is a cloud builder (code, tests, data, docs); **Old Mac** is RL Old Mac (Blender kit work, the D6 mock frames and the Metal measurements, which need a GPU).

| # | Slice | Days | Station | Needs |
|---|---|---|---|---|
| S0 | Region table: one line per map (region, kit, valley axis, or a named reason). Docs plus the census test | 1 | cloud | none (D4 ruled) |
| S1 | `backdrop:layout`: registry, `--kit`, `--check`, safe `--write`, 80 and 96 grammar, theme floor tones | 3 to 4 | cloud | none |
| S2 | Lozenge test per kit and per map; census adds atlas and floor to the memory figure | 2 | cloud | S1 |
| S3 | **Batch A, kit K1:** `ein_qasab`, `wadi_halam_2/3/5/basin`, `tile_green` (cloud writes the blocks; Old Mac takes the D6 mock frames) | 2 | cloud, then Old Mac for the frames | S1, S2 |
| S4 | **Batch B, kit K1:** the 11 highland maps (includes `umm_zeitoun_4`, the store frame, and `tel_marum`, a gated map). Mock first (Old Mac), then the block per map (cloud) | 3 to 4 | Old Mac (mock), then cloud | S3 |
| S5 | **Kit K2 "plain"**: spec, Blender build, export, `validate:meshes`, registry entry. Code-built like K1, 1024 px atlas, no Meshy | 8 to 10 (estimate) | Old Mac (Blender); the registry entry is cloud | S1 |
| S6 | **Batch C, kit K2:** the coastal arid maps, after the K2 mock | 3 | Old Mac (mock), then cloud | S5 |
| S7 | **Large maps** (`rujm_sawda`, `milh_flats_l`, `wadi_tarfan_l`): thin far-side pieces to hold the placed cap (D5), then `perf:memory` and the frame bench | 3 | cloud (blocks, thinning), Old Mac (the Metal runs) | S4 or S6 |
| S8 | **Kit K3 "escarpment"** (desert wadi, basalt recolour), then its maps. Built only after K2's batch has been seen by the lead (D2) | 8 to 10 + 2 | Old Mac (Blender), then cloud | S6 seen |
| S9 | Close-out: the named-reason list, release note, the done check from the issue | 1 | cloud | all |

Order of maps, by value per day: **K1 batches first** (16 maps for about 9 days, no new art, and the highland batch holds the store frame), then K2 for the Marj group (the most numerous arid cluster), then the large maps, then K3.

## 7. Decisions for the lead (each with my recommendation and a default that applies if no answer comes)

**Ruling, 1 Dec 2026: the lead accepted D1 to D6 as recommended.** Where a recommendation and a default differ below, the recommendation applies: D2 builds K2 now (K3 only after K2's batch is seen), D4 gives blocks to every map and a named reason only for a map the lead later says is not shown, and D6's mock frames are taken before each batch.

- **D1. Is a kit per region right, or one valley kit everywhere?** *Recommend:* per region. One green valley over a desert breaks `levant-terrain`'s rules and reads as a second art register (GH-1401). *Default:* K1 for green, wetland and highland; K2 and K3 stay unbuilt until D2 is answered, and arid maps keep the skirt.
- **D2. Art for new kits: two kits, K2 "plain" and K3 "escarpment".** Numbers per kit (estimate): about 19 pieces with LOD1 twins, 60k to 120k triangles in the file (the placed cap of 250k stays), one 1024 px atlas of 5.3 MiB, 8 to 10 days of Blender work, no Meshy. *Recommend:* build K2 now and K3 after K2's batch is seen. *Default:* **no Meshy, no spend**; K2 only, code-built in Blender like K1.
- **D3. Atlas or ramp colour for new kits?** An atlas matches K1 and the register work in GH-1401. Ramp colours cost 0 MiB and read flatter. *Recommend:* a 1024 px atlas, with the theme's floor tone doing the regional colour. *Default:* the atlas.
- **D4. Which maps get a named reason instead of a block?** Candidates: `tutorial_ground` and `tile_knoll`, `tile_orchard`, `tile_road`, `tile_scrub` (ground-texture tile maps; I cannot tell from the repo whether a tester ever screenshots them). *Recommend:* give them blocks last, and name a reason only for a map the lead says is not shown. *Default:* blocks for all 58, tile maps last; a map with no block by the end gets a one-line reason in S9.
- **D5. Large maps (80x80 and 96x96): thin the kit to hold the cap?** *Recommend:* yes, thin far-side crests and terraces before touching a threshold. *Default:* thin; the 250k placed cap and the memory budget are not raised.
- **D6. Looks.** One mock frame per kit and theme, before any batch is written: K1 on a highland map (`umm_zeitoun_4`), K2 on a Marj map. Taken by the Mac. *Default:* yes, and each batch is its own HOLD FOR LEAD PR.

## 8. Not in scope

Anything the sim reads; new prop types (GH-1401); changes to the base wall, the AO ring or the fade constants (`FADE_FROM`, `FADE_TO`); any threshold; any Meshy call. The lead approves art numbers and any Meshy budget before a render or a call.

## 9. S0: the region table (2 Dec 2026)

One line per shipped map, the source of record being `tools/backdrop/regions.json`. `tools/src/backdrop_census.test.ts` gates it: every map has a block or a one-line `pending` reason, and one row. Regions come from `levant-terrain`'s `game-mapping.md` section 3, or, for the four Long Ground towns the skill does not map, from `data/campaign/world.json`, which puts all four in the Marj, the enclave between the sea and the coastal plain, so none is guessed from a name. A Marj map's region is a terrain class, never a named real place: the naming rule covers the repo (GH-2153, finding A-29). The re-key changed the region and source text only; every kit, valley and pending cell is as it was. No photo was studied for this table; `photo-references.md` still lists the pages a session with image access must open.

`milh_flats` and `milh_flats_l` take K3 on a proposal, not a source: both of the skill's analogues (the Arad basin's loess plain and an Arava sabkha) sit under a scarp. The lead may move them to K2. The versus maps `wadi_tarfan*`, `milh_flats*` and `rujm_sawda` run their ground on the diagonal, so they have no `ns` or `ew` valley; K3's grammar decides.

**28 Dec 2026, GH-3308:** the lead chose a second look for the eleven highland maps after seeing the first kit on `umm_zeitoun_4` (GH-3273): low limestone hills, not a green valley. Their kit is now `limestone_hills_kit`; `umm_zeitoun_4` carried its block first, then the three Qarn Hadid maps and the other three Umm Zeitoun maps; the four Tel Marum maps wait for GH-3187. The rows below are the table of 2 Dec and are not rewritten; `tools/backdrop/regions.json` is the record.

| map | region | kit | valley | pending |
|---|---|---|---|---|
| `beit_sahwan_2` | sandy coastal plain, kurkar ridges and hamra fields | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `beit_sahwan_3` | dense low-rise old town on a sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `beit_sahwan_4` | dense low-rise quarter on a sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `beit_sahwan_outskirts` | sandy coastal plain, kurkar ridges and hamra fields, a town's edge | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `bir_tarsha` | the Marj's southern end at the border: sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `bir_tarsha_2` | the Marj's southern end at the border: sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `bir_tarsha_3` | the Marj's southern end at the border: sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `bir_tarsha_4` | the Marj's southern end at the border: sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `bir_tarsha_5` | the Marj's southern end at the border: sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `deir_amun` | sandy coastal plain at an incised wadi's bend, date-palm groves | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `deir_amun_2` | an incised wadi's banks and kurkar bluffs on the coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `deir_amun_3` | an incised wadi's banks and kurkar bluffs on the coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `ein_qasab` | Hula valley and Agamon, winter | `wadi_halam_kit` | ns | S3, batch A (kit K1) |
| `ein_qasab_3` | Hula valley and Agamon, winter | `wadi_halam_kit` | ns | shipped |
| `jebel_matar` | Naftali ridge or western Golan hill farm, winter rain | `wadi_halam_kit` | ns | shipped |
| `jurf_nadi` | the camp quarter north of Beit Sahwan: dense low-rise quarter on a sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `jurf_nadi_4` | the camp quarter north of Beit Sahwan: dense low-rise quarter on a sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `khan_rafid` | southern sandy coastal plain: a tell town, a dune belt, greenhouses and citrus | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `khan_rafid_2` | southern sandy coastal plain: a tell town, a dune belt, greenhouses and citrus | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `khan_rafid_3` | southern sandy coastal plain: a tell town, a dune belt, greenhouses and citrus | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `khan_rafid_4` | southern sandy coastal plain: a tell town, a dune belt, greenhouses and citrus | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `marj_perimeter` | open coastal-plain farmland: field rows, eucalyptus windbreaks, a fenced farm compound | `coastal_plain_kit` | - | S6, batch C (kit K2 'plain', not built yet: S5) |
| `milh_flats` | Tel Malhata / Arad basin loess plain, or an Arava and Dead Sea sabkha: both under a scarp | `escarpment_kit` | - | S8 (kit K3, sabkha floor tone) |
| `milh_flats_l` | Tel Malhata / Arad basin loess plain, or an Arava and Dead Sea sabkha: both under a scarp | `escarpment_kit` | - | S7 then S8 (96x96: kit K3, thinned, D5) |
| `mina_sahil` | Qasr Liwan's harbour district: sandy coast | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `mina_sahil_2` | Qasr Liwan's harbour district: sandy coast | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `mina_sahil_3` | Qasr Liwan's harbour district: sandy coast | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `mina_sahil_4` | Qasr Liwan's harbour district: sandy coast | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `qarn_hadid` | the Litani gorge and the Beaufort ridge | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `qarn_hadid_2` | the Litani gorge and the Beaufort ridge | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `qarn_hadid_3` | a Jabal Amel terraced village | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `qasr_liwan` | the Marj's city on the coast road north of Beit Sahwan: sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `qasr_liwan_2` | the Marj's city on the coast road north of Beit Sahwan: sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `qasr_liwan_3` | the Marj's city on the coast road north of Beit Sahwan: sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `qasr_liwan_4` | the Marj's city on the coast road north of Beit Sahwan: sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `qasr_liwan_5` | the Marj's city on the coast road north of Beit Sahwan: sandy coastal plain | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5) |
| `rujm_sawda` | Harrat al-Sham, the Jordanian Black Desert (basalt) | `escarpment_kit` | - | S7 then S8 (80x80: kit K3 with a basalt recolour, thinned, D5) |
| `tel_marum` | Upper Galilee and the south Lebanon border massif | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `tel_marum_1` | Upper Galilee and the south Lebanon border massif | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `tel_marum_2` | Upper Galilee and the south Lebanon border massif | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `tel_marum_3` | Hermon foothills (the high massif) | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `tile_green` | none: a ground-texture study (green theme) | `wadi_halam_kit` | ns | S3, batch A (kit K1), tile maps last (D4) |
| `tile_knoll` | none: a ground-texture study (arid theme) | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5), tile maps last (D4) |
| `tile_orchard` | none: a ground-texture study (arid theme) | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5), tile maps last (D4) |
| `tile_road` | none: a ground-texture study (arid theme) | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5), tile maps last (D4) |
| `tile_scrub` | none: a ground-texture study (arid theme) | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5), tile maps last (D4) |
| `tutorial_ground` | the Marj coastal plain (the tutorial is a Beit Sahwan mission) | `coastal_plain_kit` | - | S6, batch C (kit K2, not built yet: S5), tile maps last (D4) |
| `umm_zeitoun` | olive-terrace basins of Upper Galilee and south Lebanon | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `umm_zeitoun_2` | olive-terrace basins of Upper Galilee and south Lebanon | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `umm_zeitoun_3` | olive-terrace basins of Upper Galilee and south Lebanon | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `umm_zeitoun_4` | olive-terrace basins of Upper Galilee and south Lebanon | `wadi_halam_kit` | ns | S4, batch B (kit K1 with a terra rossa floor), after the umm_zeitoun_4 mock (D6) |
| `wadi_halam_2` | Yarmouk and south Golan pasture, winter-spring | `wadi_halam_kit` | ns | S3, batch A (kit K1) |
| `wadi_halam_3` | Yarmouk and south Golan pasture, winter-spring | `wadi_halam_kit` | ns | S3, batch A (kit K1) |
| `wadi_halam_4` | Yarmouk and south Golan pasture, winter-spring | `wadi_halam_kit` | ns | shipped |
| `wadi_halam_5` | Yarmouk and south Golan pasture, winter-spring | `wadi_halam_kit` | ns | S3, batch A (kit K1) |
| `wadi_halam_basin` | Yarmouk and south Golan pasture, winter-spring | `wadi_halam_kit` | ns | S3, batch A (kit K1) |
| `wadi_tarfan` | a Negev or Arava desert wadi; the fords run diagonally, so no ns or ew valley | `escarpment_kit` | - | S8 (kit K3 'escarpment', built after K2's batch is seen, D2) |
| `wadi_tarfan_l` | a Negev or Arava desert wadi; the fords run diagonally, so no ns or ew valley | `escarpment_kit` | - | S7 then S8 (96x96: kit K3, thinned to hold the placed cap, D5) |

## 10. S1: the layout tool and the registry (2 Dec 2026)

As built (GH-1402 S1):

- **The registry** is `tools/backdrop/kits.json`: per kit its label, `built`, grammar axes, GLB and shipped paths, `textured`, atlas edge and the piece list with caps. K1 is built; K2 and K3 are rows with `built: false` and no paths. `tools/src/backdrop_kits.test.ts` pins every other copy against it (`TEXTURED_BACKDROP_KITS`, `KIT_PIECES`, `TEXTURED_BACKDROP_EXEMPT`, `BACKDROP_PIECES`, `BACKDROP_ATLAS_PX`, `BACKDROP_MESHES`, the GLB on disk), and the S0 census takes its kit names from it.
- **`pnpm backdrop:layout`**: `--kit` (default: the block's kit, else the map's region-table row; the S0 table, not the theme, because the table already names a kit per map), `--valley`, `--check` (every committed block, or one map: the grammar's output, or HAND-EDITED and what differs; exit 1 if any differs), `--write` that refuses an existing block unless `--force`, and `--file` (the tests' copies). It refuses an unknown kit, a kit not built yet, a valley the kit has no grammar for, and a map side that is not a multiple of 16 tiles. `--check` today: `wadi_halam_4` is the grammar's output; `ein_qasab_3` (2 rows) and `jebel_matar` (1 row) are hand-edited.
- **Sizes past 48.** The north side now carries one far wall per 16-tile slot past the head wall, terraces run on at the 8-tile pitch to the corner, scree sits at a 22-tile pitch, and crests follow every 16 tiles. On a 48 map the output is byte-identical (seeds 3, 7 and 11 compared; `wadi_halam_4`'s committed block still equals a fresh layout).
- **Theme floor tones** (their own PR, held for a lead ruling on the twin rule). `TerrainTones.backdropFloor` holds palette keys: a ground ladder, a patch ladder and its share, set next to `TERRAIN_THEMES`. Highland is grey limestone and maquis with terra rossa patches; arid is loess and reg with dust. Green and wetland name none and draw the approved pasture byte for byte (pinned by hash), so no map with a block changes a pixel. The bake is CPU-side in `terrain/backdrop.ts`, outside its GLSL, and the node path draws the same texture, so `twin-check.ts` needs the verified `outside-shader` exemption for it.

**The grammar on the large maps** (K1 `ns` grammar forced with `--kit=wadi_halam_kit --valley=ns`, in memory, nothing written; lozenge and triangles from `placeKit` and `lozengeIntrusions`, the lozenge test's own calls):

| Map | Size | Pieces | Placed triangles (full / LOD1) | Lozenge intrusions (full / LOD1) |
|---|---|---|---|---|
| `wadi_halam_4` (reference) | 48 | 46 | 170,056 / 60,166 | 0 / 0 |
| `rujm_sawda` | 80 | 68 | 248,812 / 88,190 | 47 / 10, worst 0.25 tile, all on the near sides (east 39, south 8) |
| `milh_flats_l` | 96 | 80 | 289,172 / 102,554 | 0 / 0 |
| `wadi_tarfan_l` | 96 | 80 | 289,144 / 102,526 | 0 / 0 |

Readings: the 96 maps are 16% over the 250k placed cap, as section 5 predicted, and need the D5 thinning (S7). Rujm Sawda sits 0.5% under the cap, and its near slopes cross the lozenge by up to a quarter tile where its rim stands high (the east and south edges run at levels 1 to 4, mean 2.5, against a map mean of 1.9). Nothing here is blessed or written: all three maps are K3 escarpment maps in the region table (S7, then S8), and their blocks come from K3's own grammar.

## 11. S2, the gate half: per-kit `validate:meshes` from the registry (2 Dec 2026)

As built (GH-1402 S2, the registry side; the runtime's generic `rl_props` reader is RL Mac's, branch `claude/gh1402-rl-props`):

- `check_backdrop_meshes` (`tools/validate_mesh_assets.py`) reads every **built** row of `tools/backdrop/kits.json`: the kit's own closed piece list and caps, its `no_lod1` pieces and its `atlas_px`. `TEXTURED_BACKDROP_EXEMPT` is now the built textured kits, so the literal tables `BACKDROP_PIECES`, `BACKDROP_NO_LOD1` and `BACKDROP_ATLAS_PX` are gone. A piece is checked against **its** kit's list, never the union. An unbuilt row is not read, so a GLB arriving before its row says `built: true` fails as unlisted.
- **Adding K2 is a registry edit:** set `built: true`, the GLB and shipped paths, `atlas_px` 1024, the 19 `bp_*` pieces with caps and `no_lod1`, then add the id to the runtime's `TEXTURED_BACKDROP_KITS` and `KIT_PIECES` and to the app's `BACKDROP_MESHES`. `backdrop_kits.test.ts` names any copy that is missed.
- K2's id is `coastal_plain_kit`, the name of RL Old Mac's GLB (renamed from `plain_kit` in the registry, the region table and the census on the S1 branch, 2 Dec 2026).

