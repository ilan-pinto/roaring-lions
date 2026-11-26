# C. Thalath Widyan, The Three Valleys (split: ridges and villages)

**Pitch.** Two long ridgelines split the ground between the seats into three valleys. The middle one is a bare armour plain with a tell at its centre. Each outer valley is an infantry lane: a scree wadi bed, scrub, and a walled village at its midpoint. Wheels can change valley only at the midpoint passes, so where your armour starts is where it fights.

**GH-1791 M1, part of GH-974.** This is a design note, with no JSON. The name is a working title: screen it under `docs/campaign/names.md` §3 before any player-facing string uses it. The proposed map id is `thalath_widyan`. A green-farmland variant is in §8: the one note that offers it, as a variant only (D9).

| | |
|---|---|
| Theme | `arid` (the variant is `green`) |
| Real region it stands for | The Negev Highlands (levant-terrain `regions.md` §6a): "stepped limestone plateaus, mesas, cuestas". In military terms, "the Highlands' stepped cliffs ... restrict vehicles to a few passes". The wadis carry acacia and tamarisk on braided gravel floors, and perennial cover is 10-30% on rocky upper slopes but under 10% on the lower colluvium. That is the bare centre lane against the scrubby valley floors |
| Size, seats | 96x96, seats on the main diagonal: `versus_0` (20,20) and `versus_1` (75,75), 77.8 tiles apart. The map is drawn with **full mirror symmetry** (D2): the half-turn the verifier requires, plus reflection across both diagonals. So both seats see the same three lanes, the same way round |
| Elevation | 0 to 5: the plain and valley floors at 2, the ridges at 3-4, the wadi beds at 0 (two-level banks), the massif at 4, and the tell crown at 5 |
| Structures | **140 authored** (112 wall tiles, 16 sheds, 4 houses, 8 pump houses), within 200 |

## 1. The plan the map forces

1. **Where the armour goes at the start.** In the home ground behind each seat (u = (x + y) / 2 below 28) all three lanes are open. After that, a vehicle in a lane stays in it until the midpoint pass beside the village, about 27 tiles along. The centre lane is the shortest wheeled route (814). An outer valley is 1.57 times as far for wheels (1,276), but it is where the cover is.
2. **How much of the force goes to the villages.** Each village pays 70 a minute (the tell pays 60), and the two are 70 tiles apart, so no blob holds both. A side that sends everything down the centre gives both villages to whoever split.
3. **Foot saddles near home.** Two scree saddles cross each ridge near each end. Infantry can switch valleys there and wheels cannot, so a side can feint one valley with infantry and reinforce another.

In a **mirror room with no economy**, decisions 1 and 3 survive as pure terrain. The villages keep their garrison value but lose their income. Points mode pays the tell, the courts and the crests.

## 2. Topology

The scratch mock measured in §5. One character is 2x2 tiles, chosen by priority: building, wall `=`, rock `^`, ditch `d`, scree/boulder `b`, road `r`, knoll `n`, grove `o`, cover `1`, open `.`. `S` marks a seat and `C` a camp (annotations, not legend). Row labels are tile y; column c covers x = 2c and 2c+1.

```
  0 ...............1..1........bdb.bbboo.^^^^^^^^^^^
  2 ........1..................db...bbboo.^^^^^^^^^^
  4 ...=p=........1.........rrr11....bbboo.^^^^^^^^^
  6 ..=ss............11.1.rrrb.r......bbboo.^^^^^^^^
  8 ..ps...........111..rrrbbb..r1.11.1bbb..o^^^^^^^
 10 ..=...........1...rrr..bb11..r.11...bb===o^^^^^^
 12 ..............11rrr..11^^11...r1.===.bbbo.o^^^^^
 14 .......C......rrr.1....1^b11...r1sh=.1bbbo=o^^^^
 16 .1..........rrr...11....1^^1111.r.h=1..bbb=..^^^
 18 ..........rrr.....1.....11^^11===r1.1...bb=.o.^^
 20 .........rS..............11^^1ss=.rp.1..1bbboo.^
 22 .........r.r..............1.^^ss=..r..11..bbboo.
 24 ........rr..r................^^1^.1rrp.===.bbboo
 26 ........r....r................^^^1r1.r1hh=.1bbbo
 28 ..1..11rr.....r..............1^^.r1...r.s=...bbb
 30 1...1.1r.......r..^^..........^.r.^^===r1.11..bb
 32 ....1.rr........r.^^.............^^1ss=.r111...b
 34 ...11.r..........r..............^^^^ss=1.r......
 36 1..1.rr111.....^^.r..............1.^^111..r1...b
 38 .....r..1......^^..r................^^11...r.1bd
 40 ...1rr..............r................^^11...r1db
 42 ....r.1..............r..............11^^111..r..
 44 ...rr.1...............r..............11^b11bbr..
 46 ...rbb^1...............^^.............11^^bbrr..
 48 ..rrbb^^11.............^^...............1^bbr...
 50 ..rbb11b^11..............r...............1.rr...
 52 ..r..111^^11..............r..............1.r....
 54 bd1r...11^^................r..............rr1...
 56 db1.r...11^^................r..^^......1..r.....
 58 b...1r..111^^.1..............r.^^.....111rr.1..1
 60 ......r.1=ss^^^^..............r..........r.11...
 62 b...111r.=ss1^^.............^^.r........rr.1....
 64 bb..11.1r===^^.r.^..........^^..r.......r1.1...1
 66 bbb...=s.r...1r.^^1..............r.....rr11..1..
 68 obbb1.=hh1r.1r1^^^................r....r........
 70 oobbb.===.prr1.^1^^................r..rr........
 72 .oobbb..11..r..=ss^^.1..............r.r.........
 74 ^.oobbb1..1.pr.=ss1^^11..............Sr.........
 76 ^^.o.=bb...1.1r===11^^11.....1.....rrr..........
 78 ^^^..=bbb..1=h.r.1111^^1....11...rrr..........1.
 80 ^^^^o=obbb1.=hs1r...11b^1....1.rrr......C.......
 82 ^^^^^o.obbb.===.1r...11^^11..rrr11..............
 84 ^^^^^^o===bb...11.r..11bb..rrr...1...........=..
 86 ^^^^^^^o..bbb1.11.1r..bbbrrr..111...........sp..
 88 ^^^^^^^^.oobbb......r.brrr.1.11............ss=..
 90 ^^^^^^^^^.oobbb....11rrr.........1........=p=...
 92 ^^^^^^^^^^.oobbb...bd..................1........
 94 ^^^^^^^^^^^.oobbb.bdb........1..1...............
```

Let u = (x + y) / 2 (along the seat axis, seats at u 20 and 75) and v = x - y (across it). The map is symmetric under u -> 95 - u and under v -> -v.

| Feature | Where | What it does |
|---|---|---|
| Home ground | u < 28 | Open level 2, scrub on the flanks, and the deploy pad (11 tiles round the seat clear of `^ b d` and structures). A home hamlet stands in the corner behind the seat |
| Ridges | \|v\| 30-39 for u >= 28, rock spine at \|v\| 34-35 | Two one-level slopes to a level-4 crest with a sealing rock chain (a diagonal chain of `^` seals). 698 `^` tiles with the massif |
| Centre lane | \|v\| < 30 | Bare armour ground at level 2. The **tell** at the centre is a 2x2 rock crown at 5 in a ring of 12 knoll, then bare slopes at 4 and 3 (the Rujm tell recipe). The **rock gates** are four 3x3 outcrops either side of the centre road, about 18 tiles short of the tell at each end, which narrow the road to a pass about three tiles wide |
| Midpoint passes | u = 47.5, \|v\| 30-39, level 2 | The only wheeled link between lanes, walled by rock at the pass edges and opening straight into each village |
| Foot saddles | u = 33 and u = 62 on each ridge, 3-tile scree | Infantry crossings near each home, with the `crest_*` zones beside them |
| Outer valleys | \|v\| 40-69 | Floor at 2 with 38% scrub cover on 2x2 cells. The **wadi bed** at \|v\| 62-65 is level-0 scree with two-level banks, so infantry in the bed are hidden and wheels cannot enter it. Acacia `o` runs along the far bank |
| Valley mouths | u 28-29 at each end of each valley | A boulder fan across the whole valley, with a three-tile road ford at v +-48 and a **three-tile ditch stub** beside it (12 ditch tiles in all). Wheels enter or leave an outer valley only at a ford |
| Massif | \|v\| >= 70 | Level 4 rock in the NE and SW corners. It closes the valleys' outer sides |
| Villages | at u = 47.5, v = +-51, centred (73,22) and (22,73) | Four yards each (an L of 9 wall tiles each), two houses, six sheds and two pump houses. Each sits beside its midpoint pass, mirror-symmetric about x + y = 95 |
| Wadi-lip walls | four runs of 6 on the valleys' lips near the villages | Infantry cover over the bed |
| Roads | the centre road on the diagonal; valley roads from each home fan's ford along v = +-48; the pass roads on x + y = 95 | Cosmetic. They mark the fords and passes |

## 3. Seats, camps and income (the data/versus shape)

```json
{
  "id": "thalath_widyan", "map": "thalath_widyan", "capacity": 512, "cap_minutes": 35,
  "ends": {
    "friendly": { "camp": { "at": [14, 14], "size": [2, 2], "exit": [16, 16] } },
    "hostile":  { "camp": { "at": [80, 80], "size": [2, 2], "exit": [79, 79] } }
  },
  "income_zones": [
    { "zone": "tell", "rate_per_min": 60 },
    { "zone": "court_0", "rate_per_min": 70 }, { "zone": "court_1", "rate_per_min": 70 },
    { "zone": "crest_a_0", "rate_per_min": 15 }, { "zone": "crest_a_1", "rate_per_min": 15 },
    { "zone": "crest_b_0", "rate_per_min": 15 }, { "zone": "crest_b_1", "rate_per_min": 15 },
    { "zone": "home_0", "rate_per_min": 20 }, { "zone": "home_1", "rate_per_min": 20 }
  ]
}
```

That is nine zones paying 300 a minute. The zones are `tell` (44,44,8,8), `court_0` (70,18,8,8), the town zone `village_0` (63,11,20,20), `crest_a_0` (47,13,6,6), `crest_b_0` (13,47,6,6), `home_0` (2,2,12,10) and the cut-check zone `centre_lane` (28,28,40,40). Each `_1` zone is the half-turn. The four crests are one mirror orbit; `crest_a_0` and `crest_b_0` are both near seat 0.

- **Markers:** the seats; `centre` (47,44, off the crown rock: the mock first put it on `^`, and the verifier refused it); `pass_ne` and `pass_sw`; and the cut-check plugs `mouth_ne_0` (52,4) and `mouth_sw_0` (4,52).
- **The cut:** three crossings, `centre_lane`, `valley_ne` and `valley_sw`. With all three plugged no vehicle crosses, and each alone carries one at equal cost both ways.
- **Tunnels:** none in the first build. Later, one route a side under each ridge would be the natural Sarim lever, read on tunnel cells.
- **Points mode:** tell 25, courts 20 each, crests 5 each, plus 1 point a 100 of value destroyed, target 600.

## 4. Structure count against 200

| Feature (all four mirror images) | Wall tiles | Sheds | Houses | Pump houses | Structures |
|---|---|---|---|---|---|
| Villages, 2 x 4 yards | 72 | 12 | 4 | 4 | 92 |
| Wadi-lip walls, 4 runs of 6 | 24 | | | | 24 |
| Home hamlets, 2 | 16 | 4 | | 4 | 24 |
| **Authored total (what parseMap reads)** | **112** | **16** | **4** | **8** | **140** |
| Runtime: camps (economy or camp room) | | | | | +2 |
| Runtime: field works (KDF mirror works room, at most 5 a side ever) | | | | | +10 |
| **Worst case in play** | | | | | **152 of 256** |

There are 60 slots of reserve under 200. If flag mode is ever opened on this map, it would need to drop to about 184 structures (flag set-up can place 36 a side over a match).

## 5. Readings against the caps (measured on the scratch mock)

| Check | Cap | Mock |
|---|---|---|
| Whole map visible | >= 95% | **99.6%** |
| Seat corridor visible (285 tiles, down the centre lane) | >= 92% | **100%** |
| Villages visible / built share | >= 85% / <= 25% | **98.1% and 97.8% / 4.5%** |
| Scoring zones visible | >= 92% | tell and crests 100%; `court_0` **95.0%**, `court_1` **96.7%**; `home_0` and `home_1` 94.2% |
| Building tiles | <= 3% | **64 tiles, 0.69%** |
| Floors / apartments, warehouses | <= 2 / none | 2 / none |
| Houses, share of building tiles | <= 40% | **25%** |
| Cover share | 10-14% | 10.3% (the variant raises it) |
| Triangles a pass, whole / centre 48 / densest 48 (control 694,926) | no window over the control | 1,135,952 / **0** / 513,778 at (47,0) |
| Wheels seat to seat | equal | 814 through the centre lane; 1,276 through a valley alone; none with all plugged |
| Foot seat to seat | equal | 814 |
| Symmetry / fat stairs | 0 / 0 | 0 / 0 |

**The camera breaks the mirror.** The courts read 95.0% and 96.7%. The two villages are the same plan mirrored, but the camera sits to the south-east (`VIEW_DIRECTION`), so a building throws its hidden tiles north-west, and that lands inside one court and outside the other. This is the one measured twin gap in the three mocks. The build should keep the houses on each court's north-west side, or out of the zone.

**Frame.** The centre window draws **no structures at all**, because the centre lane is bare rock and plain. The densest window is a valley mouth with its ditch stubs and part of a village, 26% under the control. Ditch is 459k of the whole bill (12 tiles), so the stubs stay at three tiles a mouth.

## 6. Risks and how each is tested

| Risk | Why it might happen | Test |
|---|---|---|
| **The centre lane is the bare-plain lean** | A bare 96x96 plain reads KDF 75.0 / 70.8% placed, and the centre lane is the shortest wheeled route, so attack-move blobs take it | B4 KDF v Sarim, both seat orders (report). **The lever is already in the plan:** the four 3x3 rock gates, the measured Wadi Tarfan (large) fix (a 3x3 outcrop either side of the road took a placed cell from 81% to 55%). Their distance from the tell is a measured value: re-read it, do not copy 11 tiles |
| Two-level banks blind the Kornets | On Wadi Tarfan (large)'s redo, the two-level banks alone moved KDF from 75 to 83-85%: a unit in a bed sees little past the lip | The beds lie along the massif side, away from the armour fords, and the villages sit on the floor above. Count Kornet shots that meet cover per game, as the fix round did |
| The valleys are ignored | The blob goes centre, and nobody fights at the villages | The lane probe (armour centre, infantry to a village, against the blob), gap at most 10 points. Points mode's passive probe. `commander:probe` read |
| Mirror lean from the camera | The court gap is 1.7 points | B4 mirror, a 48-seed screen, then 192 held-out seeds inside 60/40 |
| Formations at the gates and fords | Three-tile gaps | S4, 0 trips |
| Namer wall pockets in the villages | 88 of the 112 wall tiles touch ground a vehicle can reach (the census written for note B). The villages sit on the valley floor beside the pass, where armour arrives | The census, then B4 KDF v Sarim (report). **Lever:** kerb the yards with scree, as in B's town |
| Readability on the built map | The courts read 95.0 / 96.7%, home 94.2% (cap 92%). The mock's `village_0` zone (63,11,20,20) leaves three of the village's six sheds outside it, so the town reading covers only part of the village. One mock shed, at (61,21-22), straddles levels 2 and 3, which the build must not repeat | The readability scorecard (`measureVersus` through `large_map_verify.ts`) on the built map, with the town zone drawn round the whole village; pin the readings |
| A ditch-heavy frame | 12 ditch tiles; the ditch LOD1 (1,770 triangles below zoom 2) is unmeasured margin | `map_triangles.ts` window rule; Metal `perf:fx` at a valley mouth and at the centre |

## 7. What makes it different from A and B

It is the only note whose barriers run **along** the seat axis, so the decision is **force allocation across lanes** made at deployment, not where to cross (A) or whether to commit (B). It is the only one with full mirror symmetry, so neither player has a strong side: compare A's home and away doors. And it has the cheapest centre for the frame and the most rock (698 `^` tiles). It overlaps the staged Milh Flats (large) redo's three-lane idea (armour, town, wadi), but there the lanes are not separated by ridges, and each flank is "your strong lane".

## 8. Variant: green farmland (the D9 stretch)

The same grid with `terrain: green`, read as a winter valley in Lower Galilee rather than the Negev (`regions.md` §3b: wheat and pasture valleys with a winter green flush). What changes:

- The outer-valley scrub becomes hedgerow belts (`1`, and `2` along the field edges) in a field grid, and the acacia `o` becomes an orchard block beside each village. Cover rises to about 13%, and stays off the centre lane.
- The wadi bed stays a stony stream bed (`b`). Marsh `~` is illegal outside `wetland` (`THEME_SYMBOLS`).
- No new structure type and no field walls by default. If the lead wants field walls, they come out of the 60-slot reserve, after the Metal read.
- Look work, not mechanics: the green bundle's lawn-green grass should move to `fen.0` (levant-terrain gap G6), and the lead approves the colours before any render.

The structure count (140), the cut, the seats and the income are unchanged. Re-read visibility, because cover is not occlusion but the orchard trees are decor.
