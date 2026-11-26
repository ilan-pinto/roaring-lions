# A. Ras Tawil, The Long Crest (ridge-dominated)

**Pitch.** One highland crest runs corner to corner between the seats, and only three notches cut it for wheels. Each side owns the shoulder above one of the outer notches, so each player has a door he can force and a door he has to hold.

**GH-1791 M1, part of GH-974.** This is a design note, with no JSON. The name is a working title: screen it under `docs/campaign/names.md` §3 before any player-facing string uses it. The proposed map id is `ras_tawil`.

| | |
|---|---|
| Theme | `highland`, with `grove: olive` (the Umm Zeitoun precedent; the highland bundle's cedar is wrong below about 1,200 m, levant-terrain gap G3) |
| Real region it stands for | Upper Galilee or the south Lebanon border hills (levant-terrain `regions.md` §3a and §3b). Karst limestone over terra rossa, dry-stone terraces and a village on the saddle |
| Size, seats | 96x96, seats on the main diagonal: `versus_0` (20,20) and `versus_1` (75,75), 77.8 tiles apart. Half-turn symmetry only, deliberately (see "home door" below) |
| Elevation | 1 to 5: a plain at 1, three terrace treads at 2, 3 and 4, and the crest band at 5 |
| Structures | **120 authored** (100 wall tiles, 12 sheds, 4 houses, 4 pump houses), within 200 |

## 1. The plan the map forces

1. **Which door to push.** Wheels cross the crest only at the **saddle** (centre, the shortest), the **NE notch** or the **SW notch**. Seat 0's shoulder overlooks the NE notch and seat 1's overlooks the SW one. So each player has a *home door*, which his own infantry on the shoulder covers, and an *away door*, which the enemy's shoulder covers. The doors are about 55 tiles apart along the crest. A side that pushes its home door has to leave something to hold its away door, and the lateral road below the terraces is the only fast way to shift armour between them.
2. **Whether to spend infantry on the crest.** Four crest benches are five-tile gaps in the crest rock, foot-only, with knoll cover. From a bench you see both foreslopes. They pay a little income and give vision, but each is a detachment that armour cannot support, because the crest band is closed to wheels.
3. **Commit to the saddle or bypass it.** The saddle village is the shortest wheeled route, worth 80 a minute. The crest rock runs through the middle of it, so the two halves of the village meet only at a nine-tile market gap. Taking the village is an infantry fight, and armour waiting outside it is in the open on the terraces.

In a **mirror room with no economy**, decisions 1 and 3 survive as pure terrain: the home door and the shoulder work without income. Decision 2 loses its income but keeps its vision. In points mode, the saddle, the notches and the benches pay points.

## 2. Topology

The sketch below is the scratch mock that was measured in §5. One character is 2x2 tiles, chosen by priority: building, wall `=`, rock `^`, ditch `d`, scree/boulder `b`, road `r`, knoll `n`, grove `o`, cover `1`, then open `.`. `S` marks a seat and `C` a camp (annotations, not legend symbols). Row labels are tile y; column c covers x = 2c and 2c+1.

```
  0 .1......................1......oo.b.1b11b11.1.^^
  2 ............11.............1...ooboob1.b1.111^^^
  4 .....................1.......11ob.ob11b111..^^^.
  6 .............................1ob..b11b..111^b^..
  8 ..........................r.11bo1b11b.11..^^^11.
 10 ...1....................1r..1b.1b1.b.11..^^^111.
 12 ........................r...b.1bbbb111.1^^^11.1.
 14 .......C........1......r11.b1.bbnnb..11n^^.11..b
 16 ......1.......1.......r.rrrrrbbbnnnb..nnn...1.b1
 18 ....1..1...rrrrrrrrrrrrrrb..br1bbnnnb^^n...11b1.
 20 ..1.1.....S.........r1oobo.b.1r.bbnn^^^111.1b1.b
 22 .........r.r1...1.1r.oob.1b..b.r.bb^^^1111.b.1b1
 24 .........r..r.....r.1obo.bo.b^^.r.b^^1....bo.b1.
 26 ..1..1...r...r..1r.11boobo1b.1^^1r.^^...1boob11b
 28 .........r....r.r...b1.b1.b..11^^.r1^^1.b.1b11bo
 30 .......===.1===r.1===1b..^11...^^^.r.^^b.1b.1b1.
 32 ......1=sr.1=ss1r.b.1b1..^^..1^^^^^1r.b1.b11b1..
 34 ...1...=hr..=pp11r..b...1.^^1n^^..^^.r11b.1b1.1.
 36 .........r..r.11borb1oo===.^^nn1...^b.rb1.b....1
 38 1......1.r1r.11boobr1s.ss=1^^^11...b..br.b.1....
 40 .........rr..1b===11s1.hh=^^^^^.1.b..b.rb1......
 42 ......1..r.1.bo.b1...r...^^^11^^.b..b.1roo.r....
 44 ........rr11boob1====1r.1^^=1p.^^..b1.broor.....
 46 .......r.r.b.1b1..s1=11r.1.=1p11..b..brr.r......
 48 ......r.rrb..b..11p1=.1.r11=1s..1b1.b.r.r.......
 50 .....roorb.1b..^^.p1=^^1.r1====1boob11rr........
 52 ....r.oor1.b..b.^^11^^^...r...1b.ob.1.r..1......
 54 ......1br.b..b.1.^^^^^=hh.1s11===b1..rr.........
 56 ....1.b.rb..b...11^^^1=ss.s1rboob11.r1r.1......1
 58 1....b.1br.b^...1nn^^.===oo1brob11.r..r.........
 60 .1.1b1.b11r.^^..^^n1^^.1...b..r11pp=..rh=...1...
 62 ..1b11b.1b.r1^^^^^1..^^..1b1.b.r1ss=1.rs=1......
 64 .1b1.b1.b^^.r.^^^...11^..b1===1.r===1.===.......
 66 ob11b1.b.1^^1r.^^11..b.1b.1b...r.r....r.........
 68 b11boob1...^^.r1^^1.b1oboob11.r1..r...r...1..1..
 70 .1b.ob....1^^b.r.^^b.ob.obo1.r.....r..r.........
 72 1b1.b.1111^^^bb.r.b..b1.boo.r1.1...1r.r.........
 74 b.1b1.111^^^nnbb.r1.b.oboo1r.........S.....1.1..
 76 .1b11...n^^bnnnbb1rb..brrrrrrrrrrrrrr...1..1....
 78 1b.1...nnn..bnnnbbbrrrrr.r.......1.......1......
 80 b..11.^^n11..bnnbb.1b.11r......1........C.......
 82 .1.11^^^1.111bbbb1.b...r........................
 84 .111^^^..11.b.1b1.b1..r1....................1...
 86 .11^^^..11.b11b1ob11.r..........................
 88 ..^b^111..b11b..bo1.............................
 90 .^^^..111b11bo.bo11.......1.....................
 92 ^^^111.1b.1booboo...1.............11............
 94 ^^.1.11b11b1.b.oo......1......................1.
```

Elevation, one digit per 4x4 tiles (rounded mean):

```
  0 111111111111111123345555      48 111123344444444433211111
  8 111111111111112334555555      56 112334555544443321111111
 16 111111111111233455555554      64 233454445554332111111111
 24 111111111123345444555433      72 345555544433211111111111
 32 111111112334455554443321      80 555555553321111111111111
 40 111111233444444554332111      88 555554332111111111111111
```

**Coordinates.** Let s = x + y - 95 (signed distance across the crest; seat 0's side is negative) and w = x - y (position along the crest).

| Feature | Where | What it does |
|---|---|---|
| Crest rock `^` | \|s\| <= 1, corner to corner | Impassable and sight-blocking. 310 `^` tiles in all |
| Crest band | \|s\| < 14, level 5 | Closed to wheels: its edge is a scree riser and the notch walls are rock. Foot-only ground with 14% scrub |
| Terraces | 14 <= \|s\| < 32, levels 4, 3 and 2 | One level a step. Each riser line (\|s\| = 26, 20, 14) is scree `b`: foot passes it, wheels only cross where a road cuts it. Treads carry scrub `1` and olive `o` |
| Plain | \|s\| >= 32, level 1 | The home quarters and the deploy pads |
| Saddle | \|w\| <= 18, \|s\| < 20, flat level 4 | The village. The crest rock stays at 7 <= \|w\| <= 18, so the gap is \|w\| <= 6 (about nine tiles). Rock walls at \|w\| = 19-20 close the crest band to it |
| NE notch, SW notch | w = +40 and w = -40, \|w - wp\| <= 4, level 4 | Six-tile wheeled notches, walled by rock at \|w - wp\| = 5-6 |
| Shoulder (seat 0) | w 47-53, s -17 to -2, level 5 | Knoll ground beside the NE notch, on seat 0's side only. Its notch-side wall is scree, so a man on it sees into the notch, and wheels cannot climb onto it. Seat 1's is the half-turn (beside the SW notch, on seat 1's side) |
| Benches | w = +-22 and +-62 on the crest, 7 values of w wide (about five tiles) | Foot crossings with knoll cover that see both foreslopes |
| Goat paths | w = +-82, 3 wide scree | Foot-only crossings near the far corners |
| Roads | Centre road on the diagonal; each notch track runs from the seat to (57,17) or (17,57), then straight up the notch axis; a lateral road on x + y = 61 below the terraces | Roads are cosmetic (no road speed). They matter only as the wheels' gaps through the risers |

**The town.** The saddle village has four walled yards, two on each side of the crest spine. Each is a 6x6 L of wall (11 tiles) holding a shed, plus a house in one yard of each pair and a pump house in the other. Two more two-tile sheds stand on each side of the market gap. The **home hamlet** (two yards, each an L of 9 wall tiles with a shed, plus a house or a pump house) stands on the plain where the away-door track leaves the home quarter, at x 14-30, y 29-37 for seat 0. It is the anchor that meets the enemy's push down that track. Two five-tile field walls on the treads near it give infantry cover off the tracks.

**Cover belts and ditches.** Cover is 12.5%: scrub on the treads and the crest band, and olive on the treads. It is cover 1 and 2 only, never 3, because cover 2 and cover 3 cannot be told apart in a duel (`COVER_HIT` 1 / 0.375 / 0.1375 / 0.09). The armour tracks stay bare. **No ditch at all:** a ditch tile is 38,240 triangles in the bill, and the terrace risers already do the ditch's job. The real terraces this copies are a staircase of 1-3 m risers that "stop vehicles off the tracks" (`regions.md` §3a, military terrain).

## 3. Seats, camps and income (the data/versus shape)

```json
{
  "id": "ras_tawil", "map": "ras_tawil", "capacity": 512, "cap_minutes": 35,
  "ends": {
    "friendly": { "camp": { "at": [14, 14], "size": [2, 2], "exit": [16, 16] } },
    "hostile":  { "camp": { "at": [80, 80], "size": [2, 2], "exit": [79, 79] } }
  },
  "income_zones": [
    { "zone": "saddle", "rate_per_min": 80 },
    { "zone": "notch_0", "rate_per_min": 40 }, { "zone": "notch_1", "rate_per_min": 40 },
    { "zone": "shoulder_0", "rate_per_min": 20 }, { "zone": "shoulder_1", "rate_per_min": 20 },
    { "zone": "bench_a_0", "rate_per_min": 15 }, { "zone": "bench_a_1", "rate_per_min": 15 },
    { "zone": "bench_b_0", "rate_per_min": 15 }, { "zone": "bench_b_1", "rate_per_min": 15 },
    { "zone": "farm_0", "rate_per_min": 20 }, { "zone": "farm_1", "rate_per_min": 20 }
  ]
}
```

That is eleven zones paying 300 a minute. The zones are `saddle` (44,44,8,8), `town` (34,34,28,28), `notch_0` (64,24,8,8), `shoulder_0` (65,14,6,6), `bench_a_0` (56,34,6,6), `bench_b_0` (76,14,6,6) and `farm_0` (13,29,18,9). Each `_1` zone is its half-turn, (96 - x - w, 96 - y - h). `notch_0` is seat 0's home door.

- **Markers:** `versus_0` and `versus_1`, `centre` (47,47, the one marker without a twin), and the cut-check plugs `saddle_gate` (radius 6) and `notch_0` (67,27) / `notch_1` (28,68), half-turn twins. The mock named them differently; M2 should use these names.
- **Tunnels:** none in the first build (`routesPerEnd` 0). The opening is mirror-only (D4), and a vent's place is a measured value (Wadi Tarfan (large), `VENT_CENTRE_SHARE`). Add tunnels only when the faction cells are read.
- **Deploy pad:** within 11 tiles (straight line) of each seat there is no `^`, `b`, `d` or map structure. The nearest is the home hamlet's wall at 11.2 tiles, 10 by Chebyshev distance. The placed force spans dx -4..+4 and dy -9..+9 (`VERSUS_KDF`, `VERSUS_SARIM`), and the camp is the one runtime structure inside the pad, as on Wadi Tarfan (large). `verifyLargeMap`'s spawn check passed on the mock in all three pairings.
- **Points mode** (`data/versus/modes/`): saddle 30, notches 15 each, shoulders 10 each, benches 5 each, plus 1 point a 100 of value destroyed, target 600. These are starting values to fit on the probe.

## 4. Structure count against 200

`parseMap` makes one structure per 4-connected run of one building symbol, and one per tile for wall, fence, HESCO, T-wall, sandbag wall and sandbag post. Read from the mock:

| Feature (both halves) | Wall tiles | Sheds | Houses | Pump houses | Structures |
|---|---|---|---|---|---|
| Saddle village, 4 yards | 44 | 4 + 4 on the market | 2 | 2 | 56 |
| Home hamlets, 2 x 2 yards | 36 | 4 | 2 | 2 | 44 |
| Tread field walls, 4 runs of 5 | 20 | | | | 20 |
| **Authored total** | **100** | **12** | **4** | **4** | **120** |
| Runtime: camps (economy or camp room) | | | | | +2 |
| Runtime: field works (KDF mirror works room; a 1,000 purse with no income, 200 the cheapest work, so at most 5 a side ever) | | | | | +10 |
| **Worst case in play** | | | | | **132 of 256** |

There are 80 slots of reserve under 200. **Spend them only after the Metal `perf:fx` read**, because walls are the frame cost (see §5). If flag mode is ever opened on this map, it would need to drop to about 184 structures (flag set-up can place 36 a side over a match). It is at 120, so it already would.

## 5. Readings against the caps (measured on the scratch mock)

The plan was rastered at tile level in a throwaway script (not committed) and measured with the repository's own instruments: `parseMap`, `measureVersus` (`VERSUS_CAPS`), `map_triangles.ts` and `verifyLargeMap`. These are figures for the plan as sketched; the M2 build will move them.

| Check | Cap | Mock |
|---|---|---|
| Whole map visible (passable tiles) | >= 95% | **99.6%** |
| Seat corridor visible (284 tiles, a three-wide foot path through the saddle) | >= 92% | **98.2%** |
| Town `town` visible / built share of the zone | >= 85% / <= 25% | **96.3% / 3.6%** |
| Scoring zones visible | >= 92% | 100% everywhere except `farm_0` and `farm_1`, **94.8%** each |
| Building tiles | <= 3% | **48 tiles, 0.52%** |
| Floors / apartments, warehouses | <= 2 / none | 2 (house) / none |
| Houses, share of building tiles | <= 40% | **33%** (16 of 48) |
| Cover share (verifier band) | 10-14% | 12.5% |
| Triangles a pass, whole / centre 48 / densest 48 (control `milh_flats` 694,926) | no window over the control | 581,024 / **433,112** / 452,186 |
| Wheels seat to seat (both ways equal) | equal | 836 through the saddle; 1,066 through a notch alone (1.28x); none with all three plugged |
| Foot seat to seat | equal | 836 |
| Fat stairs / symmetry | 0 / 0 | 0 / 0 tiles off |

**The camera.** `VIEW_DIRECTION` puts the camera to the south-east, so a building hides tiles on its north-west side. That is not half-turn symmetric, so one twin of a zone pair can read worse than the other. Here, every building stays out of the scoring zones except the hamlets, and their zones read equal (94.8%). The market sheds stand on the court's north-west side so that their hidden tiles fall outside it. The verifier's road census flagged two 2x2 road blocks where the centre road meets the lateral road at (30,30); M2 should bend one road away.

**Frame.** The structure bill is 38% under the control at the centre. The caution is that Rujm Sawda's redo was at the control's triangles and still read +1.30 ms, of which its 208 walls were about 2.3 ms. That was measured before the wall's LOD1 twin (310 triangles against 3,087, below zoom 2.0). With 100 walls this map is roughly half that wall load, and the LOD1 is margin no one has measured yet.

## 6. Risks and how each is tested

| Risk | Why it might happen | Test |
|---|---|---|
| A faction lean, either way | A ridge with passes made KDF beat Sarim 14 of 16 on the October 48x48 ridge candidate (Sarim must file through gaps). Foot shortcuts over scree made Sarim win 20 of 24 on the highland candidate (Kornets climbed in 20 tiles while armour went round in 40.8). This map has both: three wheeled doors and six foot crossings | B4 placed KDF v Sarim, both seat orders, as a report (the opening is mirror-only). **Lever:** the foot-to-wheel ratio over the crest. Close or open goat paths and benches, never unit stats |
| The saddle becomes the one all-in | The saddle is the shortest wheeled route (836 against 1,066), so attack-move blobs meet there | Lane probe (armour to one notch, infantry to the saddle, against the blob), gap at most 10 points from both seats. `commander:probe` read |
| Mirror lean from the home and away doors | The doors are half-turn twins, but the camera is not | B4 mirror (KDF v KDF), a 48-seed screen, then 192 held-out seeds inside 60/40 |
| Formations jam in the notches | A six-tile notch and a nine-tile market gap | S4 (`pnpm s4:gate` over `versus:probe --per-seed`), 0 trips, before it leaves `VERSUS_FORMATIONS_CLOSED_MAPS` |
| The shoulder is too strong (an unassailable ATGM perch) | Knoll cover 2 and no wheeled access, 6-13 tiles from the notch (Kornet effective range 8, range 14) | Lane probe with armour at the away door. **Lever:** shrink the knoll share or move the scree wall to rock |
| Namer wall pockets at the saddle | All 100 wall tiles touch ground a vehicle can reach (the census written for note B), because the village and hamlet yards stand on open level-4 and level-1 ground. On Wadi Tarfan (large)'s redo, yard walls near the contact point alone took KDF from 75 to 90-92% placed | Run the census and B4 KDF v Sarim (report). **Lever:** a scree kerb round the saddle yards, as in B's town |
| Hamlet zones near the 92% cap | 94.8% with one house each | Readability scorecard (`measureVersus` in `large_map_verify.ts`); the test pins the reading |
| The relief look | A 45-degree crest that scallops | `fatStairs` 0 on the mock; `crown-summit` and presentation-census pins re-read at M2 |

## 7. What makes it different from B and C

The whole map is **one barrier across the seat axis**, and the decision is **where to cross it**. It is the only note whose symmetry is deliberately *not* mirror-symmetric along the crest: the home door and away door exist only because the shoulders are half-turn twins and not reflections. B has no barrier at all; its decision is whether to commit to a hub. C's barriers run *along* the seat axis; its decision is how to split the force between lanes.
