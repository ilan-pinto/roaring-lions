# B. Suq Ruwaish, The Market Town (town-dominated)

**Pitch.** A low market town fills the centre: thirty sheds, four quarters and a market court, closed to wheels except along four streets. Two contested villages sit on the open flanks. Either commit your infantry to the town, or take the flanks with armour and come at the town from the side.

**GH-1791 M1, part of GH-974.** This is a design note, with no JSON. The name is a working title: screen it under `docs/campaign/names.md` §3 before any player-facing string uses it. The proposed map id is `suq_ruwaish`.

| | |
|---|---|
| Theme | `arid` |
| Real region it stands for | A northern Negev loess-plain market town (levant-terrain `regions.md` §6a). The buildings are tin-and-block sheds and concrete-block yards (§6 human landscape), which the shipped shanty and pump-house meshes already are. The plain is open with very long lines of sight, and "little cover except gullies, wadi banks and boulder fields" (§6 military terrain). That is exactly the KDF-favoured ground this map has to break up with the town |
| Size, seats | 96x96, seats on the **anti-diagonal**: `versus_0` (20,75) and `versus_1` (75,20), 77.8 tiles apart, as on Milh Flats (large). The reason is in §5 ("the camera") |
| Elevation | Level 2 flat, with level 3 on the two rock spurs. The town needs no relief; its walls, sheds and boulder belt do the work |
| Structures | **170 authored** (124 wall tiles, 38 sheds, 4 houses, 4 pump houses), within 200 |

## 1. The plan the map forces

1. **Commit or bypass.** The town is the shortest foot route between the seats (836) and pays the most (the `suq` court, 100 a minute). Inside it the fight is infantry against infantry at 2-8 tiles, where Sarim's rifles and RPGs (sight 7-9) are not outranged. Wheels enter only by the four streets. The shortest wheeled route goes in at a near gate, along the street and out at a far gate (938). Going round by the ring road is about 11% longer (92 tiles against 83 by a plain step count). The ring road and the open glacis are the armour's ground.
2. **Which flank village.** The NW and SE villages are each **equidistant from both seats** (about 61 tiles), so neither is a home farm; both are contested. Each pays 50 and comes with a rock spur that overlooks the ring road (25). Taking a village with armour is fast, but it leaves the town to the enemy's infantry.
3. **Which gate.** Each side has two near gates (seat 0 has W and S, seat 1 has N and E) and two far ones. A street is four tiles wide, with a two-tile verge each side: an open lane, then a scree kerb that closes the quarters to wheels. So no town wall touches ground a vehicle can reach (see §6). A vehicle that takes a street is committed to it until the court or the far gate.

In a **mirror room with no economy**, decision 1 survives: through the town or round it. Decision 3 survives as terrain. Decision 2 shrinks to "a flank position" unless points mode or the economy pays for the villages. **This note depends on a goal the most of the three:** open it with points mode alongside annihilation.

## 2. Topology

The scratch mock measured in §5. One character is 2x2 tiles, chosen by priority: building, wall `=`, rock `^`, ditch `d`, boulder `b`, road `r`, knoll `n`, grove `o`, cover `1`, open `.`. `S` marks a seat and `C` a camp (annotations, not legend). Row labels are tile y; column c covers x = 2c and 2c+1.

```
  0 ................................................
  2 ......................111.....................1.
  4 ......1..1..n^n.....1......11.1.....1.1......1..
  6 ....1....1..1n^n....111..........1..............
  8 ....===1.1....n^n.......11..1..........1........
 10 ....=h1s.......n^n1......1.....1................
 12 ...11hss.......1n^n...........1...1.............
 14 .1.....r===......n^..1.1..1....1........C.1..11.
 16 .....1.1ss=.........1.......11...1.1...1..1..1..
 18 .....1..spp................1..................1.
 20 ..........r.11....................1.1S..........
 22 ...........r1.1......1.....1........r......1..1.
 24 ..........1.rrrrrrrrrrrrrrrrrrrrrrrr..11........
 26 ...1........r........1.r......11...r.1........1.
 28 ............r........11r..1...1....r............
 30 ....1.1..1..r..bbbbbbbbr.bbbbbbbb1.r....1.1.....
 32 ....1.......r..b======br.b======b1.r11....1.....
 34 ..11.1.....1r..bsss.ssbr.bsss.ssb.1r...p..1.1...
 36 .........1..r..b......br.b......b..r..===.......
 38 .....11....1r..b======br.b======b..r......1...1.
 40 .1..........r..bsss.shbr.bsss.ssb..r............
 42 ..1.........r.1bs...shbr.bs...s.b..r..1.........
 44 ..1........1r1.bbbbbbb.r..bbbbbbb1.r..11........
 46 ............rrrrrrrrrrrr...........r.1..1.....1.
 48 .1.....1..1.r...........rrrrrrrrrrrr............
 50 ........11..r.1bbbbbbb..r.bbbbbbb.1r1........1..
 52 .........1..r..b.s...sb.rbhs...sb1.r.........1..
 54 ............r..bss.sssb.rbhs.sssb..r..........1.
 56 .1...1......r..b======b.rb======b..r1....11.....
 58 .......===..r..b......b.rb......b..r..1.........
 60 ...1.1..p...r1.bss.sssb.rbss.sssb..r1.....1.11..
 62 .....1....11r.1b======b.rb======b..r.......1....
 64 .....1.1....r.1bbbbbbbb.rbbbbbbbb..r..1..1.1....
 66 ............r....1...1..r11........r............
 68 .1........1.r...11......r.1........r........1...
 70 ........11..rrrrrrrrrrrrrrrrrrrrrrrr.1..........
 72 .1..1......r........1.....1......1.1r...........
 74 ..........S1.1....................11.r..........
 76 .1..................1................pps..1.....
 78 ..1..1.C1...1.1...11.......1.........=ss1.1.....
 80 .11..1.1........1....1..1.1..^n......===r.....1.
 82 .............1...1...........n^n1.......ssh11...
 84 ................1.....1......1n^n.......s1h=....
 86 ........1..........1..11.......n^n....1.1===....
 88 ..............1..........111....n^n1..1....1....
 90 ..1......1.1.....1.11......1.....n^n..1..1......
 92 .1.....................111......................
 94 ................................................
```

| Feature | Where | What it does |
|---|---|---|
| The town | tiles 32-63 square (zone `town` 32,32,32,32) | Four 14x14 quarters, NW, NE, SE and SW. Each quarter is four 5x5 yards with foot alleys between them, behind a two-tile verge on its street sides: an open lane, then a scree kerb. Each yard has one five-tile wall on its north side, which faces the belt or an alley and never a street, and two two-tile sheds. The NW and SE quarters each swap one shed for a two-floor house. In all: 80 wall tiles, 30 sheds and 2 houses |
| The boulder belt | a ring two tiles thick at tiles 30-31 and 64-65 | Closed to wheels, open to foot and to sight (`b`: no cover, no sight-blocking). Gaps only at the four streets. Armour cannot hug a yard wall from outside |
| Streets | x 46-49 and y 46-49, four wide, plus the open verge lane each side | The only wheeled way in, kerbed off from the yards. Streets are plain ground with a one-tile road line, never 2x2 road (the verifier's census) |
| Suq court | `suq` 44,44,8,8, where the streets cross | The prize: 100 a minute, and no building inside or within three tiles south-east of it |
| Ring road | the square x, y = 24 and 71 | The armour lane round the town, bare of cover |
| Glacis | between the belt and the map edge | Scrub belts (16% of 2x2 cells) on the foot approaches, open elsewhere. Cover is 10.7% overall |
| Flank villages | NW at x 8-21, y 9-20 (zone `village_0` 6,6,18,16); SE is the half-turn | Two yards (16 wall tiles), a house, four sheds and a pump house, linked to the ring road's corner |
| Spurs | a rock spine with knoll skirts from (26,4) to (36,14), level 3; SE is the half-turn | A short highland-style ridgeline beside each village. It blocks sight along the north (south) arm of the ring road and gives the village's holder a covered post over it |
| Forward wells | `well_0` 12,56,10,8, on seat 0's approach; `well_1` is the half-turn | A pump house behind a six-tile wall: a home-side position on the way to the near gates |

**Ditches: none.** At 38,240 triangles a tile, even a short ditch stub beside a flank village puts the window that holds the village and most of the town over the control (estimated at 865k against 695k). The boulder belt is the town's vehicle wall, at about 340 triangles a boulder tile, which `map_triangles.ts` does not count.

## 3. Seats, camps and income (the data/versus shape)

```json
{
  "id": "suq_ruwaish", "map": "suq_ruwaish", "capacity": 512, "cap_minutes": 35,
  "ends": {
    "friendly": { "camp": { "at": [14, 79], "size": [2, 2], "exit": [16, 78] } },
    "hostile":  { "camp": { "at": [80, 15], "size": [2, 2], "exit": [79, 17] } }
  },
  "income_zones": [
    { "zone": "suq", "rate_per_min": 100 },
    { "zone": "village_0", "rate_per_min": 50 }, { "zone": "village_1", "rate_per_min": 50 },
    { "zone": "spur_0", "rate_per_min": 25 }, { "zone": "spur_1", "rate_per_min": 25 },
    { "zone": "well_0", "rate_per_min": 25 }, { "zone": "well_1", "rate_per_min": 25 }
  ]
}
```

That is seven zones paying 300 a minute. The `town` zone and the two village zones are also held as town zones by the visibility gate (85%, and 25% built); the villages, being income zones, must also meet 92%. `spur_0` is (24,4,14,12).

- **Markers:** `versus_0`, `versus_1` and `centre` (the one marker without a twin). The `antiDiagonal` seat rule applies, as on Milh Flats (large).
- **The cut check:** none. This map has no seal line by design: wheels can always go round. Its named chokes are the four streets, and the verifier's crossings list stays empty.
- **Tunnels:** none in the first build. If the faction cells are opened later, the natural routes are two a side into the near quarters, read on tunnel cells with vents placed as measured values.
- **Deploy pad:** within 11 tiles of each seat there is no `^`, `b`, `d` or structure. The spawn check passed on the mock in all three pairings.
- **Points mode:** suq 35, villages 15 each, spurs and wells 5 each, plus 1 point a 100 of value destroyed, target 600. These are starting values.

## 4. Structure count against 200

| Feature (both halves) | Wall tiles | Sheds | Houses | Pump houses | Structures |
|---|---|---|---|---|---|
| The town, 4 quarters x 4 yards | 80 | 30 | 2 | 0 | 112 |
| Flank villages, 2 | 32 | 8 | 2 | 2 | 44 |
| Forward wells, 2 | 12 | | | 2 | 14 |
| **Authored total (what parseMap reads)** | **124** | **38** | **4** | **4** | **170** |
| Runtime: camps (economy or camp room) | | | | | +2 |
| Runtime: field works (KDF mirror works room, at most 5 a side ever) | | | | | +10 |
| **Worst case in play** | | | | | **182 of 256** |

Same-symbol buildings that touch 4-connected merge into one structure. An earlier draw of this mock let six L-shaped shed pairs touch, and parseMap read 32 sheds where 38 were drawn. The build must place sheds on purpose, apart or merged; in this draw they are all apart. There are 30 slots of reserve under 200, which is the least of the three. If flag mode is ever opened on this map, it would need to drop to about 184 structures (flag set-up can place 36 a side over a match).

## 5. Readings against the caps (measured on the scratch mock)

The same throwaway raster as note A, measured with `parseMap`, `measureVersus`, `map_triangles.ts` and `verifyLargeMap`:

| Check | Cap | Mock |
|---|---|---|
| Whole map visible | >= 95% | **99.2%** |
| Seat corridor visible (275 tiles, through a near gate, the street verges and a far gate) | >= 92% | **97.1%** |
| Town `town` visible / built share of the zone | >= 85% / <= 25% | **94.5% / 6.6%** |
| Villages visible / built share (they are income zones too, so 92% binds) | >= 92% / <= 25% | **96.1% / 4.9%** each |
| Scoring zones visible | >= 92% | suq 100%, spurs 100%, wells 98.6% |
| Building tiles | <= 3% | **100 tiles, 1.09%** |
| Floors / apartments, warehouses | <= 2 / none | 2 / none |
| Houses, share of building tiles | <= 40% | **16%** |
| Cover share | 10-14% | 10.7% |
| Triangles a pass, whole / centre 48 / densest 48 (control 694,926) | no window over the control | 841,194 / **539,702** / 587,726 at (16,16) |
| Wheels / foot seat to seat (both ways equal) | equal | 938 (through the town) / 836 |
| Wall tiles 4-adjacent to ground a vehicle can reach (a census written for this note) | 0 in the town | **0 of the town's 80**; 44 of 44 in the villages and wells |
| Symmetry / fat stairs | 0 / 0 | 0 / 0 |

**The camera, and why the seats are on the anti-diagonal.** The camera sits to the south-east (`VIEW_DIRECTION`), so a building hides the tiles to its north-west. With seats on the main diagonal, that shadow would fall *toward* seat 0's home and *toward* the centre for seat 1: front and back, a role asymmetry. With seats on the anti-diagonal it falls across both attack axes, to seat 0's left and seat 1's right. The rule inside the town is a **two-tile verge (open lane, then scree kerb) on every street side**, so a shed's hidden tiles land on the kerb and not on the street. Both twins of a quarter then read alike, which half-turn symmetry alone cannot promise.

**Frame.** This is the densest note: 124 walls, about 60% of Rujm Sawda redo's 208, which read +1.30 ms before the wall LOD1. It is the most likely of the three to need the LOD1 margin. Measure it on Metal (M4) before spending a single reserve slot.

## 6. Risks and how each is tested

| Risk | Why it might happen | Test |
|---|---|---|
| Namers find wall pockets | On Wadi Tarfan (large)'s redo, the yard walls alone took KDF from 75 to 90-92% placed. 44% of the shots at a Namer met cover 2 from the parapet rule, because the Namers sat against a yard wall six tiles from the ford | **The geometry rule:** in the town no wall touches ground a vehicle can reach (kerbs, north-facing walls). The mock's census reads 0 of 80 there, but 44 of 44 in the flank villages and wells, which stand on open ground and are exactly where armour goes. **Lever:** kerb the village yards too, then re-run the census. Then B4 KDF v Sarim, both seat orders, as a report |
| The town is a Sarim fortress | Close ground suits the rifles and RPGs | B4 placed and economy cells (report). **Lever:** street width and the verge's cover, never unit stats |
| The open glacis is the bare-plain lean | A bare 96x96 plain reads KDF 75.0 / 70.8% placed | The lane probe: armour round the ring road, infantry into the town, against the blob. Gap at most 10 points. **Lever:** a 3x3 rock gate on the ring road beside each village (the Wadi Tarfan (large) fix that took a cell from 81 to 55%) |
| A passive seat wins | The town can be held from home | Points mode's passive probe: a seat that stays home must lose before the cap |
| Mirror lean | The camera is not half-turn symmetric | B4 mirror (KDF v KDF), a 48-seed screen, then 192 held-out seeds inside 60/40: the opening gate |
| Town or village near its visibility floor | 94.5% town (cap 85%), 96.1% villages (cap 92%) | The readability scorecard (`measureVersus` through `large_map_verify.ts`) on the built map; pin the readings |
| Formations jam in four-tile streets | 16 members in a street | S4, 0 trips |
| Wall-fall field recompute | 124 walls, each one `recomputeFields('opened')` when destroyed | The wall-fall tick probe (`tools/src/perf/wall-fall.ts`); Rujm's 222 read median 0.75 ms |
| `net:budget` at 170 structures | More than Milh Flats (large) offers today (32) | `pnpm net:budget` idle, heavy and rush at 42,000 ticks |
| Too close to the Milh redo | A town at the centre again | That is a decision for the lead (README) |

## 7. What makes it different from A and C

It is the only note with **no seal line**: wheels can always go round, at about 11% more distance. The decision is **commit to a hub or bypass it**, not where to cross. It is the only note where the town *is* the map: 66% of its structures (112 of 170) are in the town, and it carries the most built ground (1.09%, about twice A and C). It also differs from the staged Milh Flats (large) redo, which is another centre town. Bir Milh is a crossing of a seal: wheels must pass a ford or the town, and its flanks are each side's own wadi and tell. Here the town is optional for wheels, and the flanks are contested villages equidistant from both seats.
