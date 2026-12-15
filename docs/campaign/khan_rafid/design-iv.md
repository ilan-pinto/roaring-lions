# Mission Design Document: Act I · The Marj Strip · **Khan Rafid IV, *Second Floor***

**Date:** 2026-11-21 · **Author:** `campaign-designer` · **Status:** proposal, for the lead's review
before `narrative-designer` and any JSON. Nothing here is canon until the lead signs §9.
**Arc:** *The Long Ground*, row 6 of `the_long_ground/arc-outline.md` §2, approved by the lead on
15 Nov 2026 with L-1 to L-16 at their defaults. This is the arc's one new Khan Rafid mission. It
comes after the shipped `khan_rafid_3_clearance` and before `deir_amun_1_recon`.
**Written against:** branch `claude/long-ground-designs` on `origin/dev` at `d82c073e1`. I ran the
census and the code reads this session; the commands are in the appendix.
**Reads:** `docs/campaign/README.md` (the contract), `storyline.md` (D12, D18), `arc-outline.md`
(§2 row 6, §3 mission 6, §6, §7, §8, §9, §11), `transposition.md` (the R2 row, by ID only),
`bir_tarsha/design.md` and `qasr_liwan/design.md` (format and depth), `khan_rafid/design.md`
(D-KR1), the three shipped Khan Rafid missions and maps, `bir_tarsha_3_clearance.json` and
`qasr_liwan_1_recon.json` (the two shipped rescues), and the code cited below.
`dossier.md` was read only for the beat ID R2. Nothing in this document draws on it beyond the
outline's own sentence.
**Downstream:** `narrative-designer` (§2, §6.8), `level-scripter` (§3, §6, §8), `mission-author`
(all of it; §3 is the map spec), `playtest` (§6.9).

**Every distance, open-tile count and walk in §3 and §6 is a draft number.** I produced them with a
tile BFS (8-connected, with no corner-cutting) and a Python copy of `map_distinctness.ts`'s
`compare`, both run over the draft grid below. `FlowField` prices ground differently, so
`level-scripter` re-measures and pins each number before any JSON is authored. The map is flat, so
the two should agree closely. The visibility reading (README rule 10) was **not** taken: this
worktree has no `node_modules`, so `map_visibility.ts` could not run. It is a gate for
`mission-author` (§7).

---

## 0. Decisions of record, and where this document departs from the outline

| # | decision | source | consequence here |
|---|---|---|---|
| L-1 | Plot A, Act I extended | lead, 15 Nov 2026 | KR IV is the **fourth** Khan Rafid mission, the ninth new mission of Act I in campaign order. Its `world.json` entry is appended to the `khan_rafid` town's `missions` array (§7.3) |
| L-3 | Promotions at act boundaries; Captain through the extended Act I | lead | Shai is a **Captain** on entry and on exit. `commander.json` already reads `until_mission: "bir_tarsha_5_subterranean"`, so this mission needs no rank edit |
| L-5 | Adversaries are job titles only | lead | the guards are "the guards on the second floor", and their minder is "the man at the stair door". Nobody is named |
| L-16 | Who is freed stays unsaid | lead (QL I) | applied here too. The two people are "two of the people taken at First Light", with no role, rank or unit |
| D-KR1 | Nadir Sahim was taken at Beit Sahwan IV | `khan_rafid/design.md` | the front's villain is gone. This mission's adversary is present only through what he left: two people held over a souk |
| D12 | The taken are Act I's spine | `storyline.md` | the mission produces `civ.hostages_recovered` (H). The board's line, "N came back at <place>", moves by 2 |
| D18 | Civilians in danger: adults only; fell, taken, a number | lead, 18 Nov 2026 | `civilians.figures: "adults"`. **No placement sets `fires_on_civilians`** (D18: no harm to anyone already taken). The taken can be hurt only by ordnance, the player's included, and the abduction (§6.4) is D18's "led away on foot … where they leave play as taken" |
| GH-1440 | Real equipment names are allowed; real places, people, operations and faiths are not | lead, 15 Nov 2026 | units are used by their shipped ids. No proper noun is coined in this document. Its features are *the block*, *the yard*, *the lane*, *the souk corner* and *the north road* |

### Deviations from row 6, each for the lead to strike

| outline (row 6 / §3) | here | why |
|---|---|---|
| `evacuate_before` `kr4_extract` **count 3**, `hostages`, "because `evacuate_before` counts every civilian, so at least one of the two taken must come out" | **two taken, count 2**, scoped with `group: "kr4_taken"` (E3) and `counts_rescued: true` (E12) | The outline's reasoning predates E3. `evacuate_before` now takes a `group` and counts only those people (`mission.ts:240-245`, validated at `1329-1338`, counted by `evacuatedFor` at `5245-5251`). With two taken and no residents, count 3 cannot be met, so the mission would be **unwinnable**. Count 3 with residents unscoped would let a resident complete a hostage rescue: `civ.hostages_recovered` writes the objective's `count`, not who arrived (`mission.ts:5584`). That would put a false number on the board, as `qasr_liwan/design.md` §5.1 also found. Count 2 is the R2 shape, two people. `counts_rescued` means a taken person who **falls** to ordnance and is carried out alive still counts (§6.4). Options in L-KR4-2 |
| econ **n** | **y**: a purse, a camp, one held-ground income zone, and an Intel start | **The premise needs a `resources` block.** The app hands the support dock a runtime only when `mission.resources` is present (`packages/app/src/main.ts:5055`, `runtime && mission?.resources ? runtime : …`). The HUD's Logistics and Intel readouts are gated the same way (`main.ts:3653-3656`). With no block, the air strike the whole mission turns on cannot be called. GH-1396 also asks that the arc use the economy on most of its missions. §5 |
| secondary `capture · souk_corner` 15 | kept, **and** `souk_corner` is the income zone | It is the ground both sides want (README, held-ground income): the enemy's street group stands in it at t=0, the 150 s wave marches on it, and the walk out passes within 6 tiles of it. It holds no part of the starting force, so the passive controls earn 0 from it (`ZONE_PASSIVE_INCOME`) |
| produces R M C X H | **R M C X H I** | `deir_amun_1_recon` requires `intel.marked_positions` (`data/missions/deir_amun_1_recon.json`). Producing I here writes the union of what came in and what this mission saw (`mission.ts:5619-5624`), so the chain cannot break whatever the app does with an unproduced key. That app merge was **not read** this session. It also means the mortar and the house team found here are known to the next mission's tags |
| "a variant of `khan_rafid`" (§8) | **new ground**, `khan_rafid_4`: the souk's upper quarter | The distinctness gate (`tools/src/map_distinctness.ts:34`, `FEATURE_GATE = 0.35`) fails any two campaign missions whose maps share more than 35% of their non-open tiles in any of eight orientations. The three shipped Khan Rafid maps read 5.1%, 5.7% and 5.7% against each other. A true variant of any of them fails the gate unless the lead adds a `NAMED_EXCEPTIONS` entry (`map_distinctness.ts:205`, the Bir Tarsha precedent). The draft below reads **15.3% at most** against every 48×48 map in `data/maps/` (its nearest is `qasr_liwan_5`), and 3.7% against `khan_rafid` and `khan_rafid_3`. L-KR4-1 |
| "covering fire is the air strike" | the strike, **and** the three cheaper calls beside it | The dock sells four calls (`tuning.ts:445-451`; prices at `mission.ts:904-909`): smoke 100, barrage 120, sweep 150, strike 250. The decision is which one, and where (§6.6) |

---

## 1. Premise and plot options

### The premise

Khan Rafid I to III took the ward and the souk. Idit now has two of the people taken at First
Light, held in a three-storey block in the souk's upper quarter. They are on the second floor, with
guards at the windows above a walled yard and a man at the stair door. The block's neighbours are
lived in. The brigade goes in at night on foot. It has to take out the guards, bring the two people
down the lane to the vehicles on the south road, and do it before the guards move them.

The covering fire is the brigade's to call, and it costs Intel. **Where the player drops it is the
mission.** On the open north road, where the reaction arrives, it costs nothing. On the lane behind
the walkers it costs nothing unless they are within two tiles of it. On the house that a rocket team
fires from, it costs eleven of the twelve points the mission allows. On the block itself, it
endangers the two people the raid came for.

### Option A: *"The Strike Is Yours"* · **RECOMMENDED**

- **One primary decision:** where to spend the covering fire. The player chooses among the strike
  (250), smoke (100), the barrage (120) and the sweep (150), and decides whether to call any of them
  at all.
- **Two ordering decisions:** take the souk corner first, or go straight to the block; and walk
  the two out before the guards fall, or after.
- **What the purse is for:** the ride (`jeep_shoded`, 2 seats, 317), more hands (`inf_squad`,
  292), or the cheap temptation (`mortar_team`, 209, collateral 0.7). The mortar can be bought at
  t=0 and is the one thing that can lose the mission by itself (§5.3).
- **The villain's end:** none. The front's villain is already taken (D-KR1). The guards'
  `eliminate_hvt` is the mission's man-shaped objective.
- **Passive loss:** at 230 s the man at the stair door leads the two north. They are taken at about
  265 s, and `evacuate_before` fails at 300 s.

### Option B: *"Hold the Corner"* · the corner is a primary

- `hold_for · souk_corner` 120 s becomes a **primary**, and the strike's best use moves from the
  street behind to the corner.
- **What it changes mechanically:** the mission becomes a sequence, corner then block. The
  decision is whether to commit the purse to holding ground or to the ride. The walk out is safe
  once the corner is held, so the Conduct temptation shrinks to the house team alone.
- **The cost:** it is Khan Rafid II's shape again (a `hold_for` foothold inside a clearance). The
  R2 beat, a firefight on the way out, becomes optional. And the passive loss moves to the hold
  clock, which a passive player never starts, so it is still a loss, but a duller one.

### Option C: *"Moved at the First Shot"* · the stealth raid

- The abduction fires on `group_fired(minders)`, the stair-door man's first shot, not on a timer.
- **What it changes mechanically:** the first five seconds of contact decide the mission. Either the
  sniper kills the man at the door with the shots before he fires, or the two are led away and the
  mission becomes an **interception** on the move. The abduction lets a person go when the escort
  is dead, down or more than six tiles off, and frees him for good when a soldier comes within four
  tiles (`mission.schema.json`, `abduct`). The strike's dilemma becomes the escort's route, which
  runs between flagged houses.
- **The cost:** brittle. One bad seed on the sniper's opening shot turns the mission into a chase,
  and `playtest`'s scripted plan, which has perfect information, will not show how often that
  happens to a real player. Kept as a twist candidate (T-KR4c), not as the plot.

### Recommendation

**Option A.** It is the only one of the three that makes the outline's sentence ("where the player
drops it is the mission") the whole mission, and it gives both purses a real job. Option B gives the
strike away to the corner. Option C puts the mission's weight on one sniper roll.

### Killing my own favourite

My favourite is the strike decision. Suppose the lead strikes the economy (L-KR4-3 (c)). There is
then no dock, so no strike, smoke, barrage or sweep. What survives is the order of the raid: corner
or block first, and walk before or after the guards. The house team's temptation survives in a
weaker form, because only a bought mortar or the issued force's own weapons could reach the house,
and the issued force fields nothing at or above collateral 0.3. The mission is still decided by the
player, but the Conduct ceiling then guards against nothing the player can do. **It survives, and
it becomes thin.** That is the strongest argument for keeping the `resources` block, so the
favourite stays.

---

## 2. Place in the global storyline

| | |
|---|---|
| **Act** | I, The Marj Strip · Ashwar Front · *proximity*. Town 3 of 5 (Beit Sahwan, Qasr Liwan, **Khan Rafid**, Deir Amun, Bir Tarsha); the town's 4th mission |
| **Where it sits** | after `khan_rafid_3_clearance` (the souk taken, dusk) and before `deir_amun_1_recon`. Real phase 2 (outline §6, beat R2, by ID) |
| **Shai's rank** | **Captain** on entry and on exit. No promotion in a town (L-3) |
| **Idit's intel thread** | She has *where*: a block, a floor, a yard and a stair door. She does not have *who else*: the house team on the lane, and the mortar on the north lot, unless KR I and KR III found them (§6.7). Her line is about what knowing more costs: the sweep (150) leaves too little for the strike (250) |
| **The atrocity** | already played (First Light, D12). Nothing new is depicted. The two taken are already taken, and D18 forbids showing harm to anyone in that state |
| **The adversary's presence** | guards on the second floor, a man at the stair door with an order to move them at a fixed time, a rocket team in a neighbour's house, and a street group that comes up the lane at the first shot |
| **His end** | none here (D-KR1). The man-shaped objective is `eliminate_hvt · kr4_guard` |
| **Ledger in** | `roster.surviving_units` (KR III's survivors) and `intel.marked_positions` (the union across the campaign, which decides what spawns already identified: §6.7) |
| **Ledger out** | R M C X from the mission, **H** (`civ.hostages_recovered`: 2 on a win, `mission.ts:5584`), and **I** (deviation, §0) |
| **What Deir Amun inherits** | a roster that has done its first night raid; H raised by 2; and one fact for DA I's re-brief: the souk is quiet, and the routes run east |

---

## 3. Map overview

**One new map, `khan_rafid_4`, MISSING** (§7). It is 48×48, `terrain: "arid"`, with **no
`elevation` key** (flat). Khan Rafid's base map is flat too (`khan_rafid/design.md` §3), and the
fight here is decided by buildings and windows, not ground. The gates are `pnpm validate:data`,
`tools/src/map_visibility.test.ts` (84%) and `tools/src/map_distinctness.test.ts` (35%).

### 3.1 The grid (draft)

North is up; x runs east and y south. `r` road, `h` house (2×2), `a` apartment block (3×3), `s` shed
(1×1), `w` warehouse (3×2), `=` compound wall (per tile, low profile), `1` and `2` cover, `o` grove,
`n` knoll, `b` boulder field (foot only). Every symbol is in `data/structures.json` or the terrain
legend (`map.schema.json` `rows`). No `^`, `d` or `~` appears (`~` is wetland-only).

```
    000000000011111111112222222222333333333344444444
    012345678901234567890123456789012345678901234567
00  ................................................
01  ................................................
02  rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr
03  .........................................r......
04  .............hh..hh.hh...hh......2....2..r......
05  .............hh..hh.hh...hh..............r......
06  ...................................2.....r......
07  .........................................r......
08  ...www...........hh...aaa...aaa......hh..r......
09  ...www...........hh...aaa...aaa......hh..r......
10  ..............hh......aaa...aaa..........r.bbb..
11  ..............hh.....=...=...............r.bbb..
12  ..=======............=...=............nn.r.bbb..
13  ............s....hh..==.==..hh...........r.bbb..
14  ...www...........hh.........hh...........r......
15  ...www.......hh....................hh....r......
16  .............hh.......1........hh..hh....r......
17  .........s.........hh..........hh........r......
18  .......s...........hh....................r......
19  ...........s.............1..........hh...r......
20  ..oooooo......s.....................hh...r......
21  ..oooooo..........s.s.1..................r......
22  ..oooooo........2..........s..s..........r..2...
23  ..oooooo.........................s.hh....r......
24  ..oooooo....2................1.....hh....r......
25  ...................s......s....1.........r......
26  .........s.....s.................s..oooo.r......
27  .............................s......oooo.r......
28  ...======........s..................oooo.r......
29  ...=....=.............1.............oooo.r......
30  ...=.ww.=.rrrrrrrrrrrrrr..s..1...........r......
31  ...=.ww...r......................www.....r......
32  ...=....=.r...www........1.......www.....r...2..
33  ...=....=.r...www...........s............r......
34  ...======.r........www...................r......
35  ..........r........www.....1...s.........r......
36  ..........r.............s................r......
37  ..........r..............................r......
38  rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr
39  ................................................
40  ....................................ooo.........
41  ..........................111.......ooo.........
42  .....2........................2.................
43  ................................................
44  ......................................2.........
45  ................................................
46  ................................................
47  ................................................
```

**Structures (counted as the loader counts them: a 4-connected run of one symbol is one structure,
and a `per_tile` wall is one structure per tile):** 15 houses, 2 apartment blocks, 6 warehouses, 21
sheds, and 26 wall tiles. Building ROE costs, from `data/structures.json`, read this session: house
6, apartment 14, warehouse 3, shed 2, wall 0.

### 3.2 The shape, north to south

- **Rows 0 to 7, the north road.** The arrival road for the reaction (`north_road_e`, (47,2)) and the
  mortar's lot on the north-east, (34,5) among cover `2`. Three houses on rows 4 and 5 are the block's
  north neighbours (`houses_n`).
- **Rows 8 to 13, the block.** `a` at (22,8), 3×3, a three-storey apartment (`floors: 3`,
  `garrison_range_bonus: 2`). Its **yard** lies directly south: walls at x 21 and 25 on rows 11 and
  12, and the yard's south wall on row 13 with **one gate tile, (23,13)**. The yard's interior is
  six tiles. The east block `a` (28,8) and its houses are flagged (`houses_e`). The gap between the
  two blocks (x 25 to 27) is how the reaction reaches the yard from the north road.
- **Rows 14 to 22, the lane.** x 22 to 25, open with three cover tiles. Flagged houses stand on the
  west side (`houses_w`), and one of them is the **house team's**, `h` (19,17), 3.5 tiles from the
  lane's centre. The block is 3 floors, and the camera hides ground up-screen (north-west) of tall
  buildings (README rule 10). So the yard and the lane are both **south and south-east** of it, on
  the camera's side.
- **Rows 22 to 27, the souk corner.** A square of stalls, `souk_corner` [26,22,8,6], with six single
  sheds on its edges and two cover tiles inside. The enemy's street group stands here.
- **Rows 28 to 37, the lower souk.** Warehouses, sheds, a walled compound on the west (x 3 to 8,
  rows 28 to 34) and a track (row 30, x 10 to 23).
- **Row 38, the south road. Rows 39 to 47, the vehicles' ground.** The start, the camp, and the
  extraction (`kr4_extract`).
- **x 41, the east road**, from the north road to the south road. The missile team watches it from
  (40,30).

### 3.3 Markers and zones

Coordinates are tile (x, y). "Open" counts tiles that are neither blocked nor a building footprint,
which is what a zone test reads.

| marker | at | use |
|---|---|---|
| `kr4_start` | (8,44) | `map.player_start` |
| `extract_point` | (18,42) | `civilians.refuge`; inside `kr4_extract`, as `start()` requires |
| `wounded_evac` | (20,43) | side 0's evac point: the `counts_rescued` path for a fallen taken person (§6.4) |
| `yard_gate` | (23,14) | the commit target for the street group and the 'behind' wave |
| `lane_mid` | (23,19) | narrative aim point; twist T-KR4e |
| `corner_point` | (29,24) | the 150 s wave's destination; the street group's withdrawal point |
| `away_point` | (6,1) | the abduction's `to`, inside `kr4_away` |
| `north_road_e` | (47,2) | spawn: the reaction behind the extraction |
| `east_edge` | (47,38) | spawn: the 150 s motorcycles |
| `street_behind` | (32,2) | the free strike point named in the briefing (no structure within 2.3 tiles) |
| `mortar_lot` | (34,5) | the mortar crew's post (no structure within 2.3 tiles) |

| zone | rect [x,y,w,h] | open | use |
|---|---|---|---|
| `kr4_extract` | [14,40,10,5] | 50 | `evacuate_before` target |
| `souk_corner` | [26,22,8,6] | 42 | secondary `capture` 15 s; **income zone** 32/min |
| `houses_n` | [16,3,12,4] | 36 | **flagged** |
| `houses_w` | [12,7,9,13] | 96 | **flagged** (holds the house team's house) |
| `houses_e` | [27,7,7,12] | 67 | **flagged** (holds the east block) |
| `block_yard` | [21,11,5,3] | 7 | twist trigger zone only |
| `the_lane` | [22,14,4,9] | 36 | twist trigger zone only. **Not flagged**: a strike in the lane costs nothing unless a civilian is within 2 tiles |
| `kr4_away` | [3,0,8,2] | 16 | the abduction's zone, where a led-away person leaves play as taken |

**The block is in no flagged zone** (checked: none of its nine tiles is in `houses_n`, `houses_w` or
`houses_e`), as the outline asks. A round that lands on it costs no flagged-zone penalty. What it
costs instead is §5.3's: danger-close to the two people beside it, and 14 if it falls.

### 3.4 Walks (draft BFS, foot; wheeled identical on this grid)

| from → to | tiles | at what speed | seconds |
|---|---|---|---|
| `kr4_start` → `yard_gate` | 30 | `inf_squad` 0.9 t/s | 33 |
| the taken (23,11) → `extract_point` | 31 | `civilians` 0.8 t/s | 39 on foot; **11 aboard a `jeep_shoded`** (2.9 t/s) |
| `yard_gate` → `corner_point` | 10 | | |
| `corner_point` → `extract_point` | 18 | | |
| the taken → `away_point` | 22 | escorted, paced to the slowest (schema, `abduct`) | about 28, plus halts |
| `north_road_e` → `yard_gate` | 24 | `technical` 2.6 t/s | about 9 |
| `east_edge` → `corner_point` | 18 | `moto_rpg` 3.4 t/s | about 5 |
| camp exit (6,41) → `yard_gate` | 27 | | |

### 3.5 Reach, measured on the draft

- **Mortar** at (34.5,5.5), `mortar_82` range 16: the yard is 12.5 tiles away and `yard_gate` 14.2,
  so both are inside its reach. `lane_mid` is 17.8, the corner 19.6 and the extract 40.3, all
  outside. **The mortar covers the first eight tiles of the walk and nothing after.**
- **House team** in `h` (19,17), `rpg7` range 5, plus the 1-tile garrison bonus for a house
  (`tuning.ts:84`; a house authors no bonus of its own): the lane centre is 3.5 tiles off and the
  yard gate 4.9, so both are in range.
- **Missile team** at (40.5,30.5), `kornet` range 14: the corner is 12.5 tiles off and the south
  lane at (27,33) 13.3. A vehicle crossing the lower souk is in its reach.
- **The guards** fire from the window (`eyePoint`, lifted `floors - 1` = 2 levels), at rifles 7
  plus the apartment's `garrison_range_bonus` 2 = **9 tiles**. That covers the yard, the gap and the
  lane to about row 18. Whether that eye sees over a two-floor house is `level-scripter`'s to
  measure, not mine to claim.

### 3.6 What a strike touches (tile-centre distances, as `structDistSq` reads them, `sim.ts`)

A strike damages every structure within `STRIKE_SPLASH` (2.0 tiles; `tuning.ts:358`) of its impact,
measured to the nearest **tile centre** (`structDistSq`), by `STRIKE_DAMAGE × 2` = **1200**
(`sim.ts`, `stepStrikes`, the `damageStructure(st, fx.mul(p.damage, ONE + ONE), s.by)` line). Its
scatter is 0.3 tiles (`tuning.ts:362`). Footprint hit points are `hp_per_tile × tiles`
(`sim.ts:3244`): a house 1040 (it falls), a shed 120 (it falls), the block 4680 (it stands).

| impact | structures within 2.3 tiles | Conduct, with no civilian within 2 tiles |
|---|---|---|
| north road, `street_behind` (32,2) | none | **0** |
| `mortar_lot` (34,5) | none | **0** |
| the lane (23.5,16.5) or (23.5,18.5) | none | **0** |
| the corner's centre (29.5,24.5) | shed (30,22) at 2.24 | **0**, or **2** if the scatter carries it inside 2.0 |
| the house team's house (20,18) | that house, at 0.71 | **5** (impact in `houses_w`) **+ 6** (house falls) = **11**. Its garrison dies with it (`destroyStructure`) |
| the block's centroid (23.5,9.5) | the block, at 0 | **3** (danger-close to the two people beside it, `mission.ts:4505-4517`), and the two are inside the splash |
| the gap between blocks (26.5,9.5) | both blocks at 2.0, a wall at 2.24 | 0 if neither falls (1200 against 4680); the east block is flagged, so its fall would be 14 |

The shed beside the house team's house was moved from (20,20) to **(20,21)** while drafting. At
(20,20) it stood exactly 2.0 tiles from the house's centre, inside the splash. That would have made
a strike on the house cost 13, crossing the ceiling **with no way for the player to know it**. A
fail the player cannot read is a hidden model (GDD §5.8). `level-scripter` pins this distance.

---

## 4. The mission at a glance

| field | value |
|---|---|
| id · name | `khan_rafid_4_clearance` · *Second Floor* (`name`: "Khan Rafid IV — Second Floor", the house format) |
| town · phase | `khan_rafid` (already in the `town` enum) · **clearance**. The Khan Rafid ladder reads 2, 3, 5, 5 (recon, foothold, clearance, clearance), ascending |
| `target_minutes` · `time_limit_s` | **6 · 720** (§4.1) |
| `map.time_of_day` | `night` (presentation only: the app reads it and the sim never does; G-11) |
| `hostages_place` | a phrase for "the upper souk" (≤ 40 characters; `narrative-designer` words it) |
| primaries | `eliminate_hvt · kr4_guard`; **`evacuate_before · kr4_extract` (count 2, `hostages: true`, `group: "kr4_taken"`, `counts_rescued: true`, 300 s)**; **`no_collateral_above` 12** |
| secondary | `capture · souk_corner` 15 s (no `carries`: nothing later reads it, so the mission caps at two stars, README) |
| ROE | `enabled`, `flagged_zones: ["houses_n", "houses_w", "houses_e"]`, `structure_penalty_mult` 1, **no `fail_below`** (the ceiling binds at a score of 88, so any floor beneath it could never fire first) |
| ledger | requires **R I** · produces **R M C X H I** |
| economy | **y**: `logistics_start` 250, `logistics_rate_per_min` 80, `income_zones: [{ souk_corner, 32 }]`, `intel_start` 210, one side-0 `camp` (§5) |
| civilians | `refuge: "extract_point"`, `figures: "adults"`, one group `kr4_taken`, count 2. **No residents** (L-KR4-5) |

The failable primaries are in bold: `evacuate_before` fails at its deadline and the ceiling fails
the tick it is crossed. `eliminate_hvt` fails only if a guard is removed (`mission.ts:5362`), and
nothing in this mission removes one.

### 4.1 `time_limit_s`, with the arithmetic

- **The floor:** at least twice `target_minutes`: 2 × 6 × 60 = **720**.
- **Primary deadlines:** `evacuate_before` at 300 s. `validate_time_limit.mjs` wants 60 s of
  clearance over every primary deadline: 300 + 60 = 360 ≤ 720. ✓ The ceiling has no deadline, and
  neither does `eliminate_hvt`.
- **`pnpm playtest`'s margin:** 120 s and 20% over the slowest 30-seed win, W. The limit holds while
  W + max(120, 0.2 W) ≤ 720, so W ≤ **600 s**.
- **An estimate of the plan's win** (not a measurement; `playtest` decides): the approach takes
  about 33 s; the door and the entry 30 to 60 s; the walk out 39 s on foot or 11 s aboard; and the
  guards 30 to 90 s. That puts the win at about **180 to 260 s**, well inside the 300 s evacuation
  deadline and the 600 s bound.

---

## 5. The economy

### 5.1 The purse, and why each number

| field | value | why |
|---|---|---|
| `logistics_start` | 250 | **The only thing affordable at t=0 is the `mortar_team` (209).** The temptation is in the purse before it is in the street. An `inf_squad` (292) is affordable at about 32 s, and a `jeep_shoded` (317) at about 50 s |
| `logistics_rate_per_min` | 80 | The clearance anchor (`income-numbers.md` Step 2, and every shipped clearance: KR III, QH III, TM III, WH IV and V) |
| `income_zones` | `souk_corner` 32 | 40% of the clearance anchor (`income-numbers.md` Step 2: 80 × 0.4 = 32), the rate UZ III and BS III ship. It pays only while the player holds the corner uncontested |
| `intel_start` | 210 | **Enough for smoke, the barrage or the sweep at t=0, and not for the strike.** Intel is earned by doing: 8 for each enemy first identified by a real observer, 40 for each objective completed (`tuning.ts:458`, `474`). The strike is in reach after **five identifications** (210 + 40), the approach's own recon. The sweep (150) leaves 60, so **the sweep and the strike are, in practice, exclusive** in a six-minute mission |
| `structures[]` | one `camp` at [4,40], 2×2, side 0 | Production at a camp (`structures.json` `camp`, `produces_for: 0`). Without a camp the line falls back to `player_start` (production-numbers.md D2). A camp makes the exit explicit and puts it 6 tiles from the start, out of every enemy's reach (no contest pause, D1) |

The camp's menu is every KDF unit at its JSON cost, gated by `kdfUnlockGate`
(`main.ts:3468-3479`). Ungated today: `inf_squad`, `at_team`, `mortar_team`, `jeep_shoded`,
`apc_eitan` (`data/units/kdf/*.json`, `unlock` absent). The rest depend on the player's campaign.

### 5.2 What the player buys, and why it matters

| buy | price, build | what it does here | the cost of it |
|---|---|---|---|
| **`jeep_shoded`** | 317, 12 s | **The ride.** Civilians who break for the refuge board a ground transport with a free seat within 4 tiles rather than walk (`civilians.ts:237-259`). Its 2 seats (`transport_slots: 2`) take both people, and it cuts the walk from 39 s to about 11 s | Thin: "nothing at all that stops a rocket" (its own blurb). The house team and the street group's RPG reach the lane, and the missile team reaches the lower souk. Losing it with both aboard is a bailout among the taken |
| **`inf_squad`** | 292, 15 s | More hands: hold the corner (income, and the secondary), or screen the lane | Arrives at about 47 s at the earliest, and its walk to the corner is 20 tiles |
| **`mortar_team`** | 209, 18 s | Suppresses the corner from the lower souk (range 18) | **The trap.** Its `mortar_60` is collateral 0.7, which is heavy ordnance (≥ 0.5). Every shot aimed within 2 tiles of a civilian costs 3, **per shot, with no cooldown** (`mission.ts:4519-4553`). A mortar round near a flagged zone costs 5 per zone every 10 s (`mission.ts:4434-4449`, `ZONE_DEDUCT_COOLDOWN` 200 ticks). And a gunner engages a building holding an identified enemy unless its `roe_penalty` is ≥ 20 (`sim.ts:8373-8400`, `selectStructureTarget`). The block (14) and the house team's house (6) are both below 20, so **a mortar within 18 tiles of the block while the guards are upstairs shells it on its own initiative**, beside the two people. Four such shots cross the ceiling |
| `at_team` · `apc_eitan` | 236 · 520 | The APC is a slower, armoured ride (2 seats, 1.8 t/s) | The APC arrives at about 3.5 min at 80/min. That is too late to matter, and honest |

**Restraint is the mechanically superior play here, in numbers:** the jeep plus a squad (609 of
about 650 earned by 300 s) wins the walk out without a single Conduct point, while the mortar
(209), bought first because it is all the purse allows, can end the mission alone. The banking rule
(GDD, ≤ 30% unspent at a win) is met by that plan: about 40 of 650 left, 6%. **`playtest` measures
it**, as it does every economy mission (`income-numbers.md` Step 3).

### 5.3 Conduct arithmetic, for the ceiling of 12

Read in `mission.ts` `stepRoe` (`4352-4557`) and `data/structures.json`:

| act | cost | source |
|---|---|---|
| strike (or barrage, or any round of collateral ≥ 0.3) landing in a flagged zone | 5, once per zone per 10 s | `4434-4449`, `4492-4504`; `flagged_structure_penalty` default 5 |
| strike landing within 2 tiles of a civilian | 3 | `4505-4517`; `disproportionate_ordnance_penalty` default 3 |
| heavy round (≥ 0.5) **aimed** within 2 tiles of a civilian | 3 **per shot** | `4519-4553` |
| a house falls to the player | 6 | `4398-4410` (× `structure_penalty_mult` 1) |
| a shed falls | 2 | as above |
| **the block falls** | **14, over the ceiling on its own** | apartment `roe_penalty` 14 |
| a civilian killed by the player's fire | 8 (charged at the death, never the hit) | `4411-4417` |

So: **one strike on the house team's house (11) is forgiven, and nothing after it is.** Two strikes
into two different flagged zones (10) are forgiven. Any strike that also kills a shed (≥ 12) is at
the line, and anything more crosses it. The block must stand, and it is not flagged: it is kept up
by its own number.

---

## 6. The mission

### 6.1 Player starting state

`map.player_start [8,44]`. `start_layout: "assembly"`, as 38 of the 40 shipped mission files use. Foot only: a
night raid, and **the ride is bought** (§5.2).

| unit | count | from | gate today (`unlock`, read this session) | why |
|---|---|---|---|---|
| `inf_squad` | 2 | `from_ledger` | none | the raid's body |
| `breach_team` | 1 | on loan | `stars_min` 12 | the entry team: `entry_guns` range 5, sight 10, `smoke`, `mark_target` |
| `sniper_team` | 1 | on loan | Conduct 80 | the man at the stair door, the mortar, the guards' windows. Sight 16, range 15, collateral 0.05 |
| `inf_medic_squad` | 1 | on loan unless bought | price 4,250 | every campaign mission fields one (GH-707). It is also the `counts_rescued` path: a fallen taken person carried out alive counts |

No vehicle, no drone and no cannon are issued. **The issued force fields no weapon at or above
collateral 0.3** (rifles 0.1, entry guns 0.08, sniper 0.05, medic 0.08), so every Conduct point
this mission can lose is the player's purchase or the player's call.

### 6.2 Enemy

| tag / group | unit | at | stance | why there |
|---|---|---|---|---|
| tag **`kr4_guard`**, group `block` | `militia_cell` ×2 | spawn (23.5,11.5), moves in | `garrison` [22,8] | **The primary.** The second floor: they fire from the window at 9 tiles |
| group `minders` | `militia_cell` ×1 | (24.5,12.5), in the yard | `hold_position` | The man at the stair door, within the six tiles `abduct` requires of its captives. He is the abduction's escort (§6.4). Being outside the block, he is the guard "killed on entry" |
| group `street` | `militia_cell` ×2, `rpg_team` ×1 | (29,24), (31,25), (30,26) in `souk_corner` | `hold_position` | Holds the income zone at t=0. Comes up the lane at the guards' first shot |
| tag `kr_lane_west`, group `lane_house` | `rpg_team` ×1 | spawn (21.5,18.5), moves in | `garrison` [19,17] | **The temptation:** a rocket team in a lived-in house, 3.5 tiles off the lane. Infantry must dig it out against cover 3, or a strike takes it for 11 |
| tag `kr_lane_east` | `mortar_crew` ×1 | (34.5,5.5), `mortar_lot` | `hold_position` | Ranged on the yard and the first eight tiles of the lane. Its rounds aimed at soldiers can fall among the two people walking out (D18 allows this: "enemy fire aimed at soldiers may fall among civilians") |
| tag `kr_watch` | `atgm_cell` ×1 | (40.5,30.5) | `hold_position` | Covers the east road and the lower souk at 14: the threat to a bought ride. It is always pre-identified (§6.7), so no ambush stance is authored (a pre-marked placement does not spring one, `mission.ts:4297` and the comment above it) |
| group `east_block` | `militia_cell` ×1 | spawn (27.5,11.5), moves in | `garrison` [28,8] | covers the gap between the blocks. It is in a flagged apartment, so a cannon or a mortar the player brings shells it and pays for it |

**Waves.**

| when | units | from → to | group | what it is |
|---|---|---|---|---|
| `at_seconds` 150 | `moto_rpg` ×2 | `east_edge` → `corner_point` | `motos` | the souk wakes, and it marches on the corner (income ground both sides want) |
| on `take_out_the_guards` complete (`trigger`, `at_seconds` 0) | `technical` ×1, `militia_cell` ×1 | `north_road_e` → `yard_gate` | `behind` | **the street behind the extraction.** It arrives about 9 s after the guards fall, down the open north road and through the gap. A strike on the north road as it arrives costs 0 |

**Triggers** (three authorable, plus one row that shows a gap; inside the house budget of "a handful"; every non-`remove` trigger carries a
`label` of 48 characters or fewer with no full stop; the wording is `narrative-designer`'s):

| id | on | do | label (draft) |
|---|---|---|---|
| `kr4_street_wakes` | `group_fired`, group `block` | `commit` `street` → `yard_gate` | "The street is coming up the lane" |
| `kr4_they_are_moved` | `timer_s` 230 | `abduct`: group `minders`, captives `kr4_taken`, to `away_point`, zone `kr4_away` | "The taken are being moved" |
| `kr4_corner_holds` | `casualties_pct` 40 | `withdraw_to` `street` → `corner_point` | "They fall back on the corner" |
| `kr4_house_team_seen` | `zone_entered` `the_lane` | (none: a `say` only is not a trigger shape; see T-KR4e) | — |

The last row is **not** authorable as written. A trigger needs a `do`, and none of the seven kinds
is a no-op. It is kept in the table only to show the gap: a `say`-only cue needs E-n (§8, KR4-G7).
The fallback is to put the line on the 150 s wave's `say`.

`group_fired` (GH-1438 E7) fires on the first `fire` event whose shooter is a member of the group,
at any target (`mission.schema.json`). A commit **sweeps** once it arrives: it goes on to hunt what
its side remembers (`mission.ts`, the `commit` branch at about `4952`). So the street group does not
stand at the gate.

### 6.3 Objectives, in full

| id (draft) | type | primary | target / fields | completes | fails |
|---|---|---|---|---|---|
| `take_out_the_guards` | `eliminate_hvt` | ✓ | `kr4_guard` | both cells dead (`mission.ts:5348-5356`) | only if one is removed; nothing removes one |
| `bring_both_out` | `evacuate_before` | ✓ | `kr4_extract`, count 2, 300 s, `hostages`, `group: "kr4_taken"`, `counts_rescued` | both counted out, by walking or riding in, or by being carried out alive (`5398-5415`, `5232-5241`) | 300 s with fewer than 2 (`5419`) |
| `keep_the_neighbours` | `no_collateral_above` | ✓ | threshold 12 | with the other primaries (`5309-5320`) | the tick Conduct lost > 12 (`4364-4367`) |
| `take_the_corner` | `capture` | | `souk_corner`, 15 s | 15 s held uncontested, in one go (`5372-5386`) | never (it can only stay incomplete) |

### 6.4 The two people, and the abduction

- **Placement:** `civilians.groups: [{ unit: "civilians", count: 2, at: [23.5, 11.5], group:
  "kr4_taken" }]`, on the yard's north row, so both stand within 2 tiles of the block's centroid
  (23.5, 9.5). Multi-unit placements spread by 1.25 tiles (`SPREAD`, `mission.ts:875`), so
  `level-scripter` pins the spawned positions. **The fiction says second floor; the sim says yard.**
  A civilian cannot be held inside a structure (§8, KR4-G1). The yard is the stair door, and the
  briefing should say so in those words.
- **They are untargetable by rifles** (the `civilians` description in `mission.schema.json`):
  "Untargetable by either side; hurt only by ordnance". `civilians.json`: 200 hp, speed 0.8, and
  `wounds` with `wound_chance` 0.6, `in_place: true`. A person who falls lies still until the medic
  reaches him or he is lost (D18).
- **How they come out:** a KDF **ground** soldier within 4 tiles walks them out
  (`civilians.ts:33`, `219-233`; aircraft never). A soldier at the yard gate is 1.5 to 2.5 tiles from
  them, so **they can be walked out while the guards are still upstairs**. Suppression above 0.3
  also sends them (`civilians.ts:28`, `218`), so fire landing close makes them bolt down the lane on
  their own, into whatever is coming up it. A carried person is counted in the zone when his ride
  arrives. `collect` tests position and never `carriedBy` (`civilians.ts:276-300`). Whether that
  holds aboard a moving jeep was **not run**: `level-scripter` confirms it on a fixture.
- **The abduction (`kr4_they_are_moved`, 230 s):** if the man at the stair door is alive, he leads
  them north to `away_point`. They follow him, and a person still with him in `kr4_away` leaves play
  as taken (`mission.schema.json` `abduct`, GH-1438 E8; `mission.ts:4967-4981`). The schema lets a
  person go when the escort is dead, down or more than 6 tiles off, and frees him for good when he
  breaks for the refuge. So **killing the man at the door at any point before 230 s removes the
  threat**, and a soldier reaching the yard after 230 s can still free them on the walk north.
  `abduct` issues a `move` to its escort (`4975`). I gave the escort role to an **ungarrisoned**
  placement on purpose: whether a `move` lifts a garrisoned escort out of its building was not read.
- **Why not `fires_on_civilians`:** D18 forbids harm to anyone already taken.

### 6.5 The decision, in parts

1. **The corner or the block first?** The corner (42 open tiles, three defenders) pays 32 a minute
   and its capture is the secondary. Clearing it first removes the street group from the walk out,
   **but it is loud**: whoever fires first at the corner, the guards hear nothing until *they* fire
   (`group_fired`), and the 150 s motorcycles will contest it. The block first is quiet and fast,
   and the street group comes up the lane at the guards' first shot.
2. **The walk before the guards, or after?** The `behind` wave waits on `take_out_the_guards`.
   Walk the two out first and the walk meets only the street group and the house team, under the
   guards' windows for 8 tiles. Kill the guards first and the walk is chased by a technical down the
   north road.
3. **The covering fire, if any:**
   - **strike, 250:** on the north road as `behind` arrives (0), on the mortar (0), on the lane
     behind the walkers (0, or 3 if they are within 2 tiles), or on the house team (11);
   - **smoke, 100** (3 rounds, 1.5-tile scatter, `tuning.ts:425-437`): over the yard gate or the
     lane, to blind the windows and the house. **The restrained answer**: it costs no Conduct and
     kills nobody;
   - **barrage, 120** (6 rounds, 1.5-tile scatter, `tuning.ts:411-423`): wide. Near any flagged
     house it costs 5 a zone, and it is collateral by nature;
   - **sweep, 150:** it finds the house team and the mortar if earlier recon did not (§6.7), and
     leaves too little Intel for the strike.
4. **The purse:** the ride, the hands, or the mortar (§5.2).

**What each costs, in one line each.** The corner first costs about 60 s and some of the 300 s
clock. Walking first costs the escort's health under the windows. The strike costs 250 Intel and
whatever the impact touches. Smoke costs 100 and the fight itself. The sweep costs the strike. The
jeep costs 317 and risks both people in one thin hull. The mortar costs the mission.

### 6.6 How a passive player loses, and where

- The start (8,44) is 30 tiles from the yard and out of every enemy's sight. Nothing moves toward
  it: the street group holds the corner, the motorcycles go to the corner at 150 s, and the
  missile team is 33 tiles off.
- Nobody comes within 4 tiles of the two people, so nobody walks them out.
- At **230 s** the man at the stair door leads them north. They are taken in `kr4_away` at about
  **265 s**: 22 tiles at 0.8 t/s, paced, plus halts.
- `bring_both_out` **fails at 300 s**, and a failed primary ends the mission in defeat
  (`defeatCause: { objective }`). That is a loss, not a stall: the 720 s limit is never reached.
- **The two playtest controls:** `passiveAcrossSeeds` (no orders) and `'medic only'`
  (`tools/src/backtest/playtest.ts`, for example line 966) must both read `defeat`. The medic-only
  control's walk was **not read**. If its medic wanders within 4 tiles of the yard it would start
  the walk, so `playtest` confirms it.
- The window between known-lost and lost is about 35 s (265 to 300 s). That is a gap (KR4-G2).

### 6.7 Recon quality, carried

`intel.marked_positions` pre-identifies a placement whose tag is in the ledger. It spawns visible
and does not spring an ambush (`mission.ts:4291-4310`).

| tag | in KR IV | marked by | what a rushed recon costs |
|---|---|---|---|
| `kr_watch` | the missile team | KR I's **primary** `locate` (`khan_rafid_1_recon.json`), and KR III if it was seen | nothing: every player who won KR I knows it. It is the briefing's known threat |
| `kr_lane_east` | **the mortar** | KR I's carrying secondary `find_the_east_lane`, or KR III if that team was seen | an unmarked mortar is found only when it fires on the yard. The fix is the sweep, and the sweep costs the strike |
| `kr_lane_west` | **the house team** | KR I's carrying secondary `find_the_west_lane` only. KR II does not produce I | **the costliest miss.** An unmarked team in a house is found only when its rocket lands among the escort in the lane |

Whether a pre-identified unit still pays its 8 Intel on its first live sighting was **not read**
(`mission.ts:4297` onward pays no stripe; the intel payout path was not traced). That changes how
far a thorough campaign's Intel runs here, by at most 24. `level-scripter` confirms it.

### 6.8 Story hooks (for `narrative-designer`)

- **Idit's source** is not explained. She has a block, a floor and a stair door, and says nothing
  of how.
- **The two** are "two of the people taken at First Light" in every line (L-16), and never "the
  hostages" in a player-facing line. The register is D18's: fell, taken, a number.
- **Shai's beat:** the strike is the player's to drop, and he says what each impact costs, not what
  to do. The briefing should name three free strike points in plain words: *the north road*, *the
  mortar's lot*, *the lane behind them*. Restraint must be legible before it is tested.
- **The neighbours** are lived in (BT III's line, "the one that holds the taken holds the neighbours
  as well", is the precedent). No resident is placed (L-KR4-5).
- **`hostages_place`:** the upper souk.
- **`debrief.victory`:** the board's line moves by two. **`debrief.defeat`:** neutral, and says only
  that they were moved, never what happened to them.
- **Trigger labels** (≤ 48, no full stop): the three drafts in §6.2.

### 6.9 Twist candidates (for `level-scripter` to classify)

- **T-KR4a "The door was relieved."** Two `minders` placements, one at the door and one inside the
  yard's west corner, so the sniper's first kill is not the last. *Likely expressible today.*
- **T-KR4b "Upstairs heard."** `zone_entered(block_yard)` → `commit east_block` → `yard_gate`.
  *Expressible today.*
- **T-KR4c "Moved at the first shot."** `group_fired(minders)` → the abduction, in place of the
  timer (Option C). *Expressible today.*
- **T-KR4d "The street closes behind."** On `take_out_the_guards`, `spawn` one `charge_squad` at
  `corner_point`. *Expressible today.*
- **T-KR4e "The house team shows itself."** A `say` from Idit when the first soldier enters
  `the_lane`. *Needs a no-op `do` or a `say`-only trigger* (KR4-G7). Fallback: put the line on the
  150 s wave.
- **T-KR4f "One strike, two jobs."** The `behind` technical passes the mortar's lot on the north
  road, so a strike timed for the arrival can take both. *Expressible today* (timing only), and
  `playtest` should find out how often it works.

### 6.10 What `playtest` must measure, in order

1. **Every passive control loses** (§6.6), on all 30 seeds, by `bring_both_out` at 300 s.
2. **The plan wins** with both people out, Conduct lost ≤ 12, inside 600 s on the slowest of 30
   seeds (§4.1).
3. **The strike plan:** `rt.requestSupport('air_strike', …)` (the shipped plan call,
   `tools/src/backtest/playtest.ts:2566`) on `street_behind` as `behind` spawns. It must cost 0
   Conduct.
4. **The mortar control:** buy a `mortar_team` at t=0, attack-move it to the lower souk, and
   confirm that it crosses the ceiling. This is the falsification of §5.2's trap claim. If it does
   not cross, the trap is a story and not a rule, and §5.2 must say so.
5. **The house strike control:** one strike at (20,18). Conduct lost must be exactly 11, and the
   mission must not fail on it.
6. **Banking** at the win (`income-numbers.md` Step 3), and the corner's zone income on the plan.

---

## 7. Asset manifest

The census was run in this worktree on 2026-11-21 (appendix).

### 7.1 Units: all PRESENT

| unit | data | mesh |
|---|---|---|
| `inf_squad`, `breach_team`, `sniper_team`, `inf_medic_squad`, `mortar_team` (buyable), `at_team` (buyable) | `data/units/kdf/<id>.json` | `art/meshes/<id>.glb` (`mortar_team`, `breach_team`, `inf_squad`, `inf_medic_squad`, `sniper_team`, `at_team` listed) |
| `jeep_shoded`, `apc_eitan` (buyable) | `data/units/kdf/<id>.json` | `art/meshes/vehicles/<id>.glb` |
| `militia_cell`, `rpg_team`, `mortar_crew`, `atgm_cell` | `data/units/enemy/<id>.json` | `art/meshes/<id>.glb` |
| `moto_rpg`, `technical` | `data/units/enemy/<id>.json` | `art/meshes/moto_rpg.glb`, `art/meshes/vehicles/technical.glb` |
| `civilians` | `data/units/civilians.json` | `art/meshes/civilians/` (`civilian_woman.glb`, `farm_worker.glb`, `office_worker.glb`; `civilian_child.glb` is excluded by `figures: "adults"`) |

### 7.2 Structures: all PRESENT

`apartment`, `house`, `shanty`, `warehouse`, `wall`, `camp`: each in `data/structures.json` with
`art/meshes/buildings/<id>.glb` and `<id>_wreck.glb` (and `house_lod1.glb`, `wall_lod1.glb`).
Several are Meshy-origin and already shipped and credited (`TEXTURED_BUILDING_EXEMPT`,
`tools/validate_mesh_assets.py:218`; `art/ATTRIBUTION.md:43`). **This mission needs no new mesh, no
render and no Meshy call**, so it spends nothing against the lead's art budget.

### 7.3 MISSING

| row | gate | pipeline |
|---|---|---|
| map `khan_rafid_4` (§3) | `pnpm validate:data`; `map_visibility.test.ts` ≥ 84% (**not measured**: run `npx tsx tools/src/map_visibility.ts --draw=khan_rafid_4`); `map_distinctness.test.ts` ≤ 35% (measured 15.3% on the draft) | `mission-author`, from §3's grid |
| `data/missions/khan_rafid_4_clearance.json` | `pnpm validate:data` (schema, labels, the time limit, income zones); `pnpm playtest` | `mission-author` |
| `world.json`: `khan_rafid_4_clearance` appended to the `khan_rafid` town's `missions` | `validate:data` | `mission-author` |
| `map_visibility.test.ts`'s map count (`expect(maps.size).toBe(39)`) moves by one | `pnpm test` | `mission-author`, in the same commit |
| a playtest plan (`tools/src/backtest/plans/khan_rafid_4.ts`) and its passive controls | `pnpm playtest` | `playtest` |
| narrative lines, locale overlay `data/locales/*/missions.json` | `validate_narrative.mjs` | `narrative-designer` |
| briefing image | optional, ungated (`assets/ui/plates/`) | none needed |
| voice lines | not written | WP-AU1 (README, `bark`) |

No new unit, structure, VFX, audio or UI art is required.

---

## 8. Engine and schema gaps

### 8.1 Against the arc's G-list

| # | status here |
|---|---|
| **G-8** (`evacuate_before` cannot name a group) | **closed by E3** (`mission.ts:240-245`, `1329-1338`). This mission is designed on it, and so it can place zero residents and still score honestly |
| **G-11** (night is presentation only) | applies. The raid works by stance, windows and the abduction clock, never by darkness |
| G-5 (a buried civilian cannot surface) | not used: no tunnel here |
| G-16 (first shipped `no_collateral_above`) | no longer first: QL I and BT III ship one (`qasr_liwan_1_recon.json`, `bir_tarsha_3_clearance.json`) |

### 8.2 New gaps this mission surfaces

| id | gap | effect today | smallest proposal | owner | fallback that runs today |
|---|---|---|---|---|---|
| **KR4-G1** | A civilian cannot be **held inside** a structure. Civilian placements are units on open tiles | the "second floor" is fiction; the two stand in the yard | **needs E-n (new):** a `shelter` building on a civilian placement, so he stays inside until a ground soldier reaches the door, and leaves with the building's occupants if it falls | `sim-guard` | the walled yard with one gate tile (§3.2) |
| **KR4-G2** | `evacuate_before` fails only at its deadline, even once its count cannot be reached (the group's living plus evacuated < count) | after the abduction, about 35 s of known-lost play remain before the defeat | **needs E-n (new):** fail a group-scoped evacuation the tick `alive + evacuated < count` | `sim-guard` | the abduction is timed at 230 s, so it lands near the deadline |
| **KR4-G3** | The support dock needs a `resources` block (`main.ts:5055`) | a mission with no block cannot call smoke, a barrage, a sweep or a strike in play | none: a design rule. **Observation for the lead:** `qasr_liwan_1_recon.json` has no `resources` block, so QL I's Conduct temptation (its MDD §5.1: "the only way to lose Conduct is fire support … earned Intel") is **unreachable in play**. Read in code; not checked in a browser | `mission-author` | give KR IV the block (§5) |
| **KR4-G4** | Whether `abduct`'s `move` lifts a **garrisoned** escort out of its building was not read | a garrisoned escort might never leave | read `mission.ts:4967-4981` and the sim's `move` handling against a garrisoned unit | `level-scripter` | the escort is an ungarrisoned `minders` placement (§6.2) |
| **KR4-G5** | Whether a civilian aboard a moving carrier is collected on entering the zone was not run | the jeep's value rests on it | a fixture: two civilians board a jeep, the jeep drives into the zone, and `collect` counts 2 | `level-scripter` | the walk (39 s), well inside 300 s |
| **KR4-G6** | Whether a pre-identified placement pays its 8 Intel was not read (`mission.ts:4297` onward) | a thorough campaign's Intel here may differ by up to 24 | read the payout path | `level-scripter` | `intel_start` is set so that the strike needs five identifications either way |
| **KR4-G7** | There is no `say`-only trigger: every trigger needs a `do`, and none of the seven kinds is a no-op | a cue line with no action cannot be authored | **needs E-n (new)**, or the schema: `do` optional when `say` is present | `sim-guard` | put the line on a wave's `say` or an objective's `say` |
| **KR4-G8** | The distinctness gate refuses "a variant of `khan_rafid`" (§0) | a variant needs a lead exception | none: a rule, working as meant | the lead | new ground (§3) |

### 8.3 Content changes to shipped data

1. `data/campaign/world.json`: append `khan_rafid_4_clearance` to the `khan_rafid` town.
2. `tools/src/map_visibility.test.ts`: the map count moves by one.
3. Nothing in `commander.json`, the `town` enum or GDD §2 changes.

### 8.4 Risks

| risk | likelihood | what it does | mitigation |
|---|---|---|---|
| The second-floor guards (9 tiles, cover 3) cannot be killed by the issued rifles inside 600 s | medium | `eliminate_hvt` hangs, and the mission ends `withdrawn` at 720 s | BT III ships the same shape (militia garrisoned in apartments, `playtest` green). If KR IV is slower, add a second `inf_squad` before touching anything else; never tune `tuning.ts` (README rule 8) |
| The mortar trap (§5.2) is a story and not a rule | medium | the purse's temptation is empty | `playtest` measure 4; if it does not fire, say so in the briefing and drop the claim |
| The two bolt down the lane early under suppression | medium | they walk into the street group | intended drama, within D18. `counts_rescued` keeps a fallen person recoverable |
| `map_visibility` under 84% | medium | the gate fails | the block's north side is the only tall occluder over fight ground; move `houses_n` up a row before adding an exemption |
| The playtest "medic only" control starts the walk | low | the passive control wins | `playtest` checks it; if it does, move the yard gate one tile |
| The abduction frees them on the walk north when a soldier is near, and the player reads that as a bug | low | confusion | Idit's `say` on the trigger names the remedy: get a man to them |

---

## 9. Lead decisions

Each has a recommendation first.

**L-KR4-1. The ground.**
- **(a) RECOMMENDED: new ground**, `khan_rafid_4` as drafted in §3. It passes the distinctness gate
  by construction (15.3% at most, measured on the draft) and needs no exception.
- (b) A variant of `khan_rafid_3` (the souk), with a `NAMED_EXCEPTIONS` entry for KR III and KR IV,
  the Bir Tarsha precedent. It is cheaper to author and it is the outline's wording, but it plays
  KR IV on KR III's ground.
- (c) The same map file as KR III, with every difference in `structures[]`. It is the cheapest, it
  needs the same exception, and the map grid cannot then carry the yard walls.

**L-KR4-2. The count.**
- **(a) RECOMMENDED: two taken, count 2, `group`-scoped, `counts_rescued: true`.** It is the R2
  shape, and a fallen person carried out alive still counts.
- (b) Three taken, count 2: one may be left. It is more forgiving, and it reads "N came back" as 2
  of 3.
- (c) The outline's literal count 3, unscoped, with residents placed: **against**. A resident can
  complete a hostage rescue and the board would be wrong (§0).

**L-KR4-3. The economy.**
- **(a) RECOMMENDED: purse 250 and 80 a minute, a camp, `souk_corner` 32, `intel_start` 210** (§5).
- (b) An Intel-only block: `logistics_start` 0 and no rate, but `intel_start` 210, so the dock
  exists and nothing can be bought. The strike decision survives, and the mortar temptation and
  the ride are lost.
- (c) No `resources` block (the outline's "n"): **against**. No strike can be called (KR4-G3), and
  §1's "killing my favourite" shows how thin that leaves the mission.

**L-KR4-4. The abduction.**
- **(a) RECOMMENDED: at 230 s**, on a timer, escorted by the man at the stair door. It is the
  passive loss made visible.
- (b) At his first shot (Option C, T-KR4c). It is harsher, and it is a stealth mission.
- (c) None. The passive player still loses, on the 300 s clock alone, and nothing is shown.

**L-KR4-5. Residents.**
- **(a) RECOMMENDED: none placed.** The neighbours are flagged and protected by the ceiling, as in
  BT III and QL I.
- (b) Four adults in two flagged houses, in their own group, with a resident `evacuate_before`
  secondary. That raises the strike's stakes (danger-close, 8 a casualty) and adds a second refuge
  flow down the same lane.

**L-KR4-6. The ceiling.**
- **(a) RECOMMENDED: 12** (the outline's). One strike on the house team (11) is forgiven, and a
  shed besides it is not.
- (b) 11: the house strike is exactly at the line, and anything more fails.
- (c) 10: the house strike fails the mission. The house team must then be dug out by hand.

**L-KR4-7. Intel at the start.**
- **(a) RECOMMENDED: 210.** The strike is earned by five identifications, and it competes with the
  sweep.
- (b) 250: the strike is available at t=0, and the decision is only where.
- (c) 100: smoke only at the start, and the strike is a late-mission reward.

**L-KR4-8. Produce I** (§0)?
- **(a) RECOMMENDED: yes**, R M C X H I. The chain into DA I cannot break.
- (b) No, as the outline has it, relying on the app's ledger merge, which was not read this
  session.

---

## Appendix: the census and the reads this was written from

```bash
# the shipped Khan Rafid missions and maps
jq -c '{map,ledger,resources,roe,objectives:[.objectives[]|{id,type,target,seconds,count,carries}]}' data/missions/khan_rafid_*.json
jq -r '.rows[]' data/maps/khan_rafid{,_2,_3}.json
# structures: roe_penalty, hp_per_tile, floors, garrison_range_bonus
jq '.types.apartment, .types.house, .types.shanty, .types.warehouse, .types.wall, .types.camp' data/structures.json
# units, prices, gates, weapons (collateral_risk)
for f in data/units/kdf/*.json; do jq -c '{id,cost,unlock,weapons:[.weapons[]?|{id,range:.range_tiles,cr:.collateral_risk}]}' $f; done
for u in militia_cell rpg_team atgm_cell mortar_crew moto_rpg technical; do jq -c '{id,weapons}' data/units/enemy/$u.json; done
head -c 1500 data/units/civilians.json
# meshes
ls art/meshes art/meshes/buildings art/meshes/vehicles art/meshes/civilians
# the runtime: objectives, ROE, civilians, strikes, the dock
sed -n 230,293p packages/sim/src/mission.ts        # ObjectiveJson: group, counts_rescued, threshold
sed -n 1320,1400p packages/sim/src/mission.ts      # objective validation
sed -n 4352,4557p packages/sim/src/mission.ts      # stepRoe
sed -n 4940,4985p packages/sim/src/mission.ts      # commit, withdraw_to, abduct
sed -n 5225,5435p packages/sim/src/mission.ts      # evacuation tallies and the objective pass
sed -n 2040,2105p packages/sim/src/mission.ts      # canSupport / requestSupport
sed -n 1,304p packages/sim/src/civilians.ts
sed -n 354,474p packages/sim/src/tuning.ts         # fire-support profiles and intel
grep -n "private structDistSq\|private damageStructure\|private selectStructureTarget\|private stepStrikes" packages/sim/src/sim.ts
grep -n "mission?.resources\|mission.resources" packages/app/src/main.ts
# gates
sed -n 1,60p tools/src/map_distinctness.ts; sed -n 190,215p tools/src/map_distinctness.ts
sed -n 1,60p tools/src/map_visibility.test.ts
# the draft grid's numbers (a Python copy of compare(), and a tile BFS), in the authoring session's scratchpad
python3 -I kr4/grid.py && python3 -I kr4/measure.py <worktree>
```
