# Mission Design Document: Act IV · The Marj Strip, the return · **Mina Sahil**

**Date:** 2026-11-21 · **Author:** `campaign-designer` · **Status:** proposal, for the lead's
review before `narrative-designer` and any JSON. Nothing here is canon until the lead signs §8.
**Arc:** *The Long Ground*, town 4 of 4 new, the campaign's last town. The lead approved the arc on
15 Nov 2026 with L-1 to L-16 at their defaults. This document hardens the outline's four Mina
Sahil rows (`arc-outline.md` §2, rows 16 to 19, and §3, "Mina Sahil: the line").
**Written against:** `origin/dev` at `d82c073e1`, in the worktree on branch
`claude/long-ground-designs`. I ran the census and the code reads in this session; the commands
are in the appendix. Every runtime claim cites a file and line read this session. Anything I did
not read is marked **UNREAD**.
**Reads:** `docs/campaign/README.md` (the contract), `storyline.md` (§0, D18, §2, §5),
`the_long_ground/arc-outline.md` (§2 to §11) and `transposition.md`; `dossier.md` for beat ids
only (P5-a, P5-b, P5-c, I-1, D-2); `docs/campaign/civilian-drama.md` §1 and §3 (the crowd, the
muster, E13); GDD §3 (economy anchors), §4, §6; `docs/campaign/economy/income-numbers.md` (the 40%
rule); the shipped `bir_tarsha/design.md`, `bir_tarsha_4_clearance.json` (the one shipped escort),
`beit_sahwan_4_subterranean.json` (the muster pattern) and `qasr_liwan_2_foothold.json` (income
zones); `packages/sim/src/mission.ts`, `civilians.ts`, `data/schemas/mission.schema.json` and
`map.schema.json`, `data/structures.json`; the validators `validate_muster.mjs`,
`validate_force_to_gate.mjs`, `validate_entity_budget.mjs`, `validate_civ_fire.mjs`; the
`levant-terrain` skill.
**Downstream:** `narrative-designer` (§2, the hooks in §5), `level-scripter` (§3's assertions,
§5's enemy and twists, §7), `mission-author` (all of it; §3 is the map spec), `playtest` (§5.6).

**Every distance, open-tile count and walk in §3 and §5 is a draft number.** A tile BFS
(8-connected, no corner-cutting, structures and `^` blocked, `b` blocked to wheels) over the grids
below produced them, in a scratch script outside the repository. `FlowField` prices ground
differently, so `level-scripter` re-measures and pins each one before any JSON is authored.

---

## 0. Decisions of record

| # | decision | source | consequence here |
|---|---|---|---|
| L-1 | Plot A, *The Long Ground*: a new Act IV, the return | lead, 15 Nov 2026 | Mina Sahil is the **second and last** Act IV town, after Jurf Nadi, and its fourth mission is the last mission of the campaign |
| L-2 | The names **Mina Sahil**, **the Cut**, **the Line** | lead | no other proper noun is coined here. Every other feature has a plain-English id (the harbour, the quay, the ring road, the city edge, the quarters, the customs house, the crossings) |
| L-3 | Promotions at act boundaries; Colonel through Act IV | lead | Shai is a **Colonel** (5 stars) in all four missions. No promotion at the end: the brigade was handed to him at Act IV's start (L-6) |
| L-5 | Adversaries are job titles only | lead | the city's **observer** (II) and **the last cell** (III, IV) are jobs, never people. D-MS1 below |
| L-6 | PO-3 (a), *The Line*: the ending moves to `mina_sahil_4_clearance`; "Ari Actual" moves to Act IV's start (Jurf Nadi I's `dispatch`) | lead | MS IV's `aftermath` is the war's end, said once: a stop, not a peace, with no victory language |
| L-13 | Engine order G-2 first | lead | **G-1 and G-2 have since landed** (GH-1439: `fail_after_losses` and `until` on `escort`, `mission.ts:1363-1386`, `:5321-5345`). MS IV is authored on them, today |
| L-14 | The second pause (I-1) is told, not played | lead | it is Jurf Nadi IV's `aftermath` and MS I's `dispatch`; nothing here plays it |
| L-15 | Authoring order: Qasr Liwan, Bir Tarsha, Khan Rafid IV, Jurf Nadi, **Mina Sahil** | lead | this town is authored last. It depends on Jurf Nadi IV's ledger (§2), and Jurf Nadi has no design document yet |
| D18 | Civilians in danger: fell, taken, a number; adults only; **no harm to anyone already taken**; every such mission gives the means and the time to prevent most of it | lead, 18 Nov 2026 | every civilian-bearing mission here carries a scored, achievable protection objective; no win needs civilian harm; the taken at the Line are never under any enemy weapon's reach (§5.4, assertion A-IV-3) |
| GH-1440 | Real equipment and unit names are admitted; real places, people, operations and faiths stay banned | lead, 15 Nov 2026 | `dozer_d9`, `ifv_namer`, `mbt_lavi` are used by their shipped names. **The Line has no colour in any line, label or asset** (transposition §1: never a real map line, colour or name) |
| D9 | Static continuity, authored text only | `storyline.md` §0.1 | no line branches on the ledger |
| D11 | Doctrine, never a people, a faith, a real place or a real insignia | GDD §2 | the town is defined by what the Ashwar Front does in it (a firing line, a barricade, quay works, probing cells), never by who lives there |

### D-MS1: the front has no man left to take

Nadir Sahim was taken at Beit Sahwan IV (`commander.json` `villains.marj.ends_at`), and L-5 makes
Act IV's adversaries job titles. GDD §11 says each front's adversary ends captured or killed. The
outline answers that the return has no new villain and that the war ends on a stop, not a kill. I
keep that, and say plainly what it costs:

> **The war's last adversary is a cell, not a man.** The city's observer (II) puts its guns on
> the crossing and walks if pressed; the last cell (III) is the one thing the harbour still hides,
> and at the Line (IV) it is the cell that lies on the road back. Nobody is captured at the end.
> What ends is the firing.

The alternative, a named Act IV villain (G-17), is LD-8.

### Deviations from the arc outline's four rows

The outline is approved; these changes stay inside its frame, and each is listed for the lead to
strike.

| row | outline | here | why |
|---|---|---|---|
| MS I | `capture water_tower` only secondary; produces R M C X | adds a **carrying** `locate ms_edge_watch` (→ MS II); produces **I** too, and MS II then requires I | GDD §4: recon quality must propagate. The buildup is where the city edge is watched before it is entered, and Intel bought here (a drone sweep) is spent on the coming assault, which is GDD §4's own sentence for this phase. It also gives MS I a third star |
| MS II | economy **n** | **y**: a purse and two income zones | GH-1396: the new arc uses the economy on most missions. Three of four missions now carry one (§4). The spend is a real choice between men for the ring road and a medic or carrier for the residents |
| MS III | ceiling only for civilians; produces R M C X I | adds a **secondary** resident evacuation of the quay families; produces **E** too | the harbour is inhabited. The ceiling is the protection objective; the evacuation gives the player a reason to go near people and a reward for doing it carefully. It fails nothing |
| MS IV | `escort` + `survive_until` + hostages + ceiling; target 6 | the same, with `until: ["the_hour", "bring_them_in"]` on the escort, a **non-hostages** secondary "every one of them", an **Intel-only** purse (smoke) and no logistics | `until` (GH-1439) makes "be behind the Line once the hour has come" expressible today. The hostages count is written as `count`, summed over every completed `hostages` objective (`mission.ts:5583-5585`), so only one objective may carry the flag |
| MS IV | "it fails if any of them is lost" | `fail_after_losses` 1 on four tagged, issued (never `from_ledger`) units | `validate:data` refuses `fail_after_losses` above 1 on a `from_ledger` tag (schema text, `fail_after_losses`); the issued four keep the escort countable. The count is LD-3 |

---

## 1. Premise and plot options

### The premise

**Mina Sahil** is Qasr Liwan's harbour district: the quays and warehouses against the sea on the
west, a ring road where the city edge begins, and two quarters on its eastern approach. The Cut,
held since the first winter, runs along its south. A year after Qasr Liwan, after Sur and Naharin
and the north again (Jurf Nadi), the brigade comes back for the city's last ground in three stages:
**take and hold** the approach (P5-a), **encircle and enter** the city (P5-b), and **stop on a
line** (P5-c).

Four missions, in ascending phase order, **buildup → clearance → clearance → clearance** (phases 4,
5, 5, 5): hold the two quarters and raze the firing line facing them; take the ring road while the
residents cross the Cut; take the harbour square and clear the quay works; and, on the last day,
bring the forward force back behind the Line while the last of the taken walk across it.

The three plots below differ in **what the last mission asks the player to do with ground**, in
**which mission spends the dozer**, and in **where the Line runs**. Their names differ least.

### Option A: *"Give It Back"* · the outline's shape · **RECOMMENDED**

- **Ladder:** I buildup (hold, raze) → II clearance (ring road, residents) → III clearance (harbour
  square, quay works) → IV clearance (withdraw, handover, the hour).
- **One base map, four variants.** The player crosses one district from east to west over three
  missions, and in the fourth the Line is drawn down the middle of it, along the ring road. **The
  forward force stands in the harbour square the player took in III and has to walk back out of
  it.** The ground taken is the ground given back.
- **The ending's mechanic:** `escort` of the forward force *out*, with `until` on the hour and the
  handover; the decision is who goes to the north crossing for the taken, how the four forward posts
  come back through three crossings past the last cell, and whether to answer fire into a flagged
  city.
- **Carries:** `ms_edge_watch` I → II; `ms_last_cell` III → IV.
- **The cost:** the withdrawal is the riskiest thing to script for `playtest` (four units, three
  crossings, one ambush); the escort is the second shipped use of the type.

### Option B: *"Hold the Line"* · same ladder, a protect-in-place ending

- **Ladder:** as A for I to III. IV's forward force **starts behind the Line**: the escort is
  protect-in-place (`until` with units starting inside the zone is legal, GH-1439 R7,
  `mission.ts:3156-3160`). Nothing withdraws.
- **The ending's mechanic:** endurance and restraint only. The cells probe the crossings and fire
  from the flagged city; the player holds three crossings, walks the taken in at the north one, and
  must not answer into the houses. Losing a tagged unit is the escort's failure.
- **What changes for the player:** no route decision, no ambush on the way back; the last cell (III
  → IV) becomes a sniper position across the Line instead of an ambush on a road.
- **The cost:** the ending no longer says "the ground you took goes back". It is quieter, and it is
  easier to make 30/30.

### Option C: *"The Harbour First"* · swap II and III, the Line on the Cut

- **Ladder:** I buildup → II clearance **The Harbour** (the dozer, the raze, the economy) → III
  clearance **The City Edge** (the residents across the Cut) → IV clearance **The Line**, drawn
  **east to west along the Cut**, so the forward force withdraws *south* across the same road the
  residents crossed one mission before.
- **What changes mechanically:** the dozer and the raze come one mission earlier, when the roster
  is fresh; the mass evacuation is the mission immediately before the handover, so the two crowds
  bracket the ending; the Line is the Cut itself, which has been the town's spine since Qasr Liwan II.
- **The cost:** the geography reads backwards (the harbour is the district's far side, entered
  before its edge is taken), and the Line on the Cut makes the "behind" side a strip six tiles deep,
  which is where every crowd and the refuge already live.

### Recommendation

**Option A.** It is the only plot whose last mission is about the ground the player won. The
record's P5-c is a withdrawal to a line, and A is the only one that plays a withdrawal. B is the
named fallback if `playtest` cannot make A's withdrawal 30/30 inside the clock: every mission design
below survives the switch, and §5.4 says what B removes.

### Killing my own favourite

My favourite is the withdrawal. Without it (Option B), the town still holds: I and III are untouched,
II is untouched, and IV becomes a hold under restraint with a handover in it. The arc keeps its
ending beat (the guns stop, the taken walk across), its board line ("N came back at the Line") and
its Conduct test. What it loses is the one sentence the ending is built on, that the brigade gives
back what it took. So the favourite stays, with B as the stated fallback.

---

## 2. Place in the global storyline

| | |
|---|---|
| **Act** | IV, the return · the Marj Strip · Ashwar Front. The **second** town of Act IV, after Jurf Nadi; the **last town of the campaign** |
| **Where it sits in the fiction** | after Jurf Nadi IV, whose `aftermath` tells the ceasefire and the withdrawal to a buffer; the pause ends (I-1), told in MS I's `dispatch`. The real phase 5 (`arc-outline.md` §3, "Mina Sahil: the line") |
| **Shai's rank on entry** | **Colonel**, 5 stars, the brigade his since Jurf Nadi I (L-6) |
| **Shai's rank on exit** | **Colonel.** No promotion: the war ends on a stop, and the ending is not a reward (PO-3 a) |
| **Idit's intel thread** | **I:** the city edge has eyes, and the brigade can buy the picture of them before it goes in (the drone sweep). **II:** the observer is one man in one block, and if the edge watch was marked she can say which houses are his. **III:** the harbour is mapped except one corner, and that corner is where the last cell will be when it matters. **IV:** the terms, the hour, the count of the taken, and where the last cell lies on the road back, if III found it |
| **The adversary's atrocity** | none is depicted in this town. The atrocity of the war is First Light (D12), and the taken who walk across the Line in IV are its last open account. In II the enemy's crossfire falls among residents (D18, enemy fire aimed at soldiers), and anyone still north of the Cut at the deadline is **taken** (the shipped `remove` pattern), never shown harmed |
| **The adversary's presence** | **I** a firing line and an edge watch spotting for a mortar; counterattacks into the quarters from the city. **II** a barricade on the crossing, an observer in the customs house calling a mortar onto it. **III** quay works, a square garrison, a cellar that opens. **IV** cells probing the crossings until the hour, firing from behind flagged houses; the last cell on the road back |
| **His end** | no man. D-MS1 above; LD-8 |
| **Ledger in** | `roster.surviving_units` (Jurf Nadi IV's survivors) and `intel.marked_positions` (a union across the campaign; JN IV produces it per the outline §2) |
| **Ledger out** | R M C X from all four. **I** from I and III. **E** (`civ.settlements_evacuated`) from II and III. **H** (`civ.hostages_recovered`) from IV. All seven keys are produced by shipped missions today (§4, census); this town declares none new |
| **What the campaign ends on** | the board's account of the taken gets its last entry, `hostages_place` "the Line" (`main.ts:6803`, read). `campaignComplete` is derived from `campaign.completed_missions` over every region with a mission (`packages/app/src/campaign-close.ts` header, read), so the end of the war needs no flag: it needs MS IV to be the last mission of the last region in `world.json` (G-14). The closing exchange `debrief.closing.*` is catalogue text written for the old ending and must be re-read for the Line (§7.3) |

### Ledger contract, per mission

Keys: R `roster.surviving_units`, M `roe.mission_ratings`, C `campaign.completed_missions`, X
`campaign.mission_results`, I `intel.marked_positions`, E `civ.settlements_evacuated`, H
`civ.hostages_recovered`.

| mission | requires | produces | what is read | what is written for later |
|---|---|---|---|---|
| MS I | R I | R M C X I | R: the brigade that came back from Jurf Nadi. I: nothing in MS I reads a tag; declared by the convention (outline §7: I wherever the previous mission produces it) | I: `ms_edge_watch`, if located |
| MS II | R I | R M C X E | I: `ms_edge_watch` reappears as two enemy placements; identified, they spawn pre-identified and forfeit their ambush (`storyline.md` §2.2, the marked-positions mechanic) | E: residents across the Cut |
| MS III | R | R M C X I E | R only (II produces no I; I is a union and persists anyway) | I: `ms_last_cell`, if located. E: the quay families |
| MS IV | R I | R M C X H | I: `ms_last_cell` reappears on the road back | H: the count at the Line, the campaign's last number. **This is the last write of the campaign.** R, M, C and X are still produced, because every mission's contract does and the board's derivation of "complete" reads C |

Missing or sparse values degrade into a harder mission, never a broken one (schema text,
`ledger.requires`): an absent `ms_edge_watch` or `ms_last_cell` mark only means those cells keep
their ambush.

---

## 3. Map overview

**One base map and three variants, all MISSING** (§6.3). Each is 48 × 48, `terrain: "arid"`, with
**no `elevation` key** (flat). The gate is `pnpm validate:data` plus
`tools/src/map_visibility.test.ts` (84% of fight tiles in view; README rule 10). `mission-author`
hand-authors the JSON from these grids; `level-scripter` re-measures.

| map id | mission | differs from the base by |
|---|---|---|
| `mina_sahil` | MS I | **is the base**: the firing line in the band (x 27 to 31), the water tower, the quarters |
| `mina_sahil_2` | MS II | the band razed (every `F`, `P`, `X`, `H`, `g` of rows 14 to 37 is `.`); two firing positions and a post at the ring road; the barricade on the crossing |
| `mina_sahil_3` | MS III | the band razed; the quay works on the south quay; a firing position in the harbour square |
| `mina_sahil_4` | MS IV | the band and the quay works razed; **the Line** down x = 25 |

### Why this ground, and what is legal on it

- **The sea is off-map, west.** There is no water tile on an arid map: `~` is marsh, legal on
  `wetland` only (`THEME_SYMBOLS`, `packages/data/src/map.ts:357`, enforced by `validate_data.mjs`),
  and `wetland` is a rain-flushed inland valley (`map.schema.json` `terrain`), the wrong look for a
  quay. This is the outline's G-15, and it matches the shipped Qasr Liwan maps, whose coast road is
  x = 2 with the shore beyond (`data/maps/qasr_liwan*.json`, read). The quay apron (x 0 to 1, rows 8
  to 37) is open ground; the shore either side of it is `b`, which reads as revetment riprap, is
  open on foot and a wall to wheels (CLAUDE.md, boulders).
- **Arid is right for a coastal plain in this game** (the `levant-terrain` skill: the Marj maps ≈ a
  coastal plain drawn with the `arid` bundle; its G2 notes the plain's true citrus and palm, which is
  the lead's call and not this town's). Buildings are flat-roofed concrete block: `h`, `s`, `w`,
  `#`, the skill's mistake 7 ("one stone for all buildings") avoided by mixing warehouse, house,
  shed and concrete. **No groves**: the 7 Sep no-olives ruling on Marj maps stands.
- **Flat** (Mina Sahil I carries one low ridge since GH-3021, 22 Dec 2026: the kurkar ridge at x 34-36, y 15-28, which changes what the line can see and no tile, cover or route; `docs/superpowers/specs/2026-12-17-flat-map-relief-design.md` section 5.1, `tools/src/mina_sahil_ridge.test.ts`; II to IV stay flat). The decisions here are restraint, ROE and routes between buildings, not relief
  (`map-variants-design.md` §2.2, as Bir Tarsha argues). The buildings supply the dead ground.
- **Low buildings near every objective.** A building hides ground up-screen of it (north-west), about
  1.2 tiles per world unit (README). The district has **no apartment block** (`a`, 3 floors): the two
  drafts that had one put it north-west of the ring-road junction and of the Line's north crossing,
  and both were moved. The tallest things are the warehouses (2 floors, `height_px` 22) on the north
  quay and the customs house (`#`, 2 floors) at (15,31).

### 3.1 The base, `mina_sahil` (MS I) (draft)

North is up; x runs east and y runs south. `r` road, `h` house (2 × 2), `s` shed (shanty), `w`
warehouse (4 × 3), `#` concrete (the harbour office at (4,10), the customs house at (15,31), the
water tower at (38,23), 1 × 1), `=` garden wall (per tile), `F` firing position, `P` observation
post, `X` weapons workshop, `H` hesco, `g` sandbag wall, `1` and `2` cover, `b` riprap (boulder
field).

```
    000000000011111111112222222222333333333344444444
    012345678901234567890123456789012345678901234567
00  bbr.............................................
01  bbr.............................................
02  bbr.............................................
03  bbrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr
04  bbr...............rr.............r..............
05  bbr.wwww..wwww....rrhh.hh.hh.hh..r..............
06  bbr.wwww..wwwwss..rrhh.hh.hh.hh..r..hh.hh.hh....
07  bbr.wwww..wwwwss..rr.............r..hh.hh.hh....
08  ..r...............rr.............r..............
09  ..r...............rrhh.hh........r..............
10  ..r.##.....wwww...rrhh.hh........r..hh....hh....
11  ..r.##.....wwww...rr.............r..hh.ss.hh....
12  ..r.....ss.wwww...rrhh.hh........r..............
13  ..r...............rrhh.hh........r..............
14  ..r...............rr.......FF....r...........2..
15  ..r...............rr.......FF....r..............
16  ..rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr
17  ..r...............rr..........P..r..............
18  ..r.ss............rrhh.hh........r..............
19  ..r.ss......1.....rrhh.hh..XX....r..............
20  ..r.....1.........rr.......XX....r.2............
21  ..r...............rrhh.hh....FF..r..............
22  ..r...............rrhh.hh....FF..r..............
23  ..r..........1....rr.............r....#.........
24  ..r......1........rrhh.hh..HHHH..r..............
25  ..r...1...........rrhh.hh...P....r..............
26  ..r...............rr.............r.2............
27  ..r...............rr.......FF....r..............
28  ..r...............rr.......FF....r..............
29  ..rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr
30  ..r...............rr.............r...........2..
31  ..r...1........##.rrhh.hh.....P..r..............
32  ..r............##.rrhh.hh........r..hh.hh.hh....
33  ..r...............rr.............r..hh.hh.hh....
34  ..r...............rr.........FF..r..............
35  ..r.........1.....rrhh.hh....FF..r..............
36  ..r...............rrhh.hh........r..hh.ss.hh....
37  ..r......1........rr.......ggg...r..hh....hh....
38  bbr...............rr.............r..............
39  bbr===============rr=============r..............
40  bbr...............rr.............r..............
41  rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr
42  bbr.............................................
43  bbr.............................................
44  bbr.ss....ss..............1...........1.........
45  bbr.ss....ss..................1.................
46  bbr.............................................
47  bbr.............................................
```

**The shape, west to east.**
- **x 0 to 2, the shore and the coast road.** The quay apron, riprap either side, the coast road the
  whole height of the map (the same x as Qasr Liwan's).
- **x 3 to 17, the harbour.** The north quay (rows 4 to 13): two warehouses, the harbour office, a
  third warehouse, sheds. The harbour square (rows 17 to 27): open, crates for cover, the fish-market
  sheds at its north-west corner. The south quay (rows 30 to 38): open apron, the customs house at its
  east end.
- **x 18 and 19, the ring road**, rows 3 to 41. Where the city edge begins.
- **x 20 to 24, the city edge.** Houses in pairs on a lane at x 22; the edge watch lives here.
- **x 25 to 32, the band** (MS I): a cleared strip the enemy has fortified, the firing line facing
  east. Every work is inside `firing_line` [27,13,5,25]; **no home is within 2 tiles of it** (the
  houses end at x 24, three tiles off; checked by script, assertion A-I-1).
- **x 33, the east road**; **x 34 to 46, the approach**: the **east quarter** (rows 5 to 12) and the
  **south quarter** (rows 31 to 37), and between them the staging ground (rows 17 to 26) where the
  brigade arrives, with the water tower at (38,23).
- **Rows 3, 16, 29, the three east-west roads**; **row 39, the garden wall** along the city's south
  edge, with gaps only at the coast road (x 2), the ring road (x 18 and 19) and the east road (x 33);
  **row 41, the Cut**, the full width; **rows 42 to 47**, held ground south of the Cut (sheds, the
  refuge ground).

### 3.2 The variants, as the rows that change from the base

**`mina_sahil_2` (MS II).** Every `F`, `P`, `X`, `H` and `g` of the band (rows 14 to 37, x 27 to 31)
becomes `.`. Then:
```
26  ..r.............P.rr.............r.2............      (16,26) a post at the ring road
27  ..r.........FF....rr...FF........r..............      (12,27) and (23,27): firing positions
28  ..r.........FF....rr...FF........r..............
39  bbr===============gg=============r..............      the barricade: sandbag_wall on (18,39) (19,39)
40  bbr...............gg.............r..............                      and (18,40) (19,40)
```
The barricade closes the only gap in the garden wall that the residents' short route uses. It is in
the variant grid, not `structures[]`, because per-tile placement through `structures[]` is UNREAD
(`civilian-drama.md` §1.2 T4, G-19).

**`mina_sahil_3` (MS III).** The band razed, as in `_2`. Then:
```
20  ..r.....1....FF...rr.............r.2............      (13,20): the square's firing position
21  ..r..........FF...rrhh.hh........r..............
31  ..r...1P.ggg...##.rrhh.hh........r..............      the quay works: P (7,31), g (9..11,31)
32  ..r.FF.........##.rrhh.hh........r..hh.hh.hh....      F (4,32)
33  ..r.FF...FF.......rr.............r..hh.hh.hh....      F (9,33)
34  ..r......FF.......rr.............r..............
35  ..r...XX....1.....rrhh.hh........r..............      X (6,35)
36  ..r...XX...P......rrhh.hh........r..hh.ss.hh....      P (11,36)
37  ..rHHHH..1........rr.............r..hh....hh....      H (3..6,37)
```

**`mina_sahil_4` (MS IV), the Line, option (b) (recommended, LD-2).** The band and the quay works
razed. A `t_wall` tile on x = 25 on every row 0 to 40, **except the three crossings**: rows 3 and 4
(the north road), 16 and 17 (the harbour road), 29 and 30 (the south road). The garden wall keeps
its tile at (25,39). 34 `T` tiles. South of row 40 the Cut runs under the Line's end: the Cut is held
ground and is the fourth way back.
```
    000000000011111111112222222222333333333344444444
    012345678901234567890123456789012345678901234567
00  bbr......................T......................
01  bbr......................T......................
02  bbr......................T......................
03  bbrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr      north crossing
04  bbr...............rr.............r..............
05  bbr.wwww..wwww....rrhh.hhThh.hh..r..............
 .. (x = 25 is T on every row from 5 to 15) ..
15  ..r...............rr.....T.......r..............
16  ..rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr      middle crossing
17  ..r...............rr.............r..............
18  ..r.ss............rrhh.hhT.......r..............
 .. (T on every row from 18 to 28) ..
28  ..r...............rr.....T.......r..............
29  ..rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr      south crossing
30  ..r...............rr.............r...........2..
31  ..r...1........##.rrhh.hhT.......r..............
 .. (T on every row from 31 to 38, 40; row 39 is the garden wall) ..
40  bbr...............rr.....T.......r..............
41  rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr      the Cut
```
`t_wall` is `per_tile`, not low-profile, 900 hp a tile (`data/structures.json`, read), so a dozer
halted beside the Line would cut it; MS IV fields no dozer. The alternatives (a dashed line of
blocks, or a zone with no structure) are LD-2.

### 3.3 Markers, zones and the routes that matter

All coordinates are tile (x, y). **Open** counts are tiles that are neither blocked nor a structure
footprint, which is what a `capture`, `hold_for` or flagged zone tests.

| map | zone | rect [x,y,w,h] | open | holds | used by |
|---|---|---|---|---|---|
| `mina_sahil` | `held_east` | [34,4,13,11] | 121 | 5 houses, 1 shed | I `hold_for` 240, income 40 |
| | `held_south` | [34,31,13,9] | 95 | 5 houses, 1 shed | I `hold_for` 240, income 40 |
| | `firing_line` | [27,13,5,25] | 95 | 4 F, 3 P, 1 X, 4 H, 3 g (15 structures) | I `raze` 390 |
| | `water_tower` | [36,21,5,5] | 24 | the tower | I secondary `capture` 15 |
| | `city_edge` | [19,4,6,35] | 146 | 16 houses | I flagged |
| | `staging` | [41,17,7,10] | 70 | nothing | I start (no objective, no income) |
| `mina_sahil_2` | `ring_road` | [16,27,6,5] | 27 | the junction of the ring and south roads | II `capture` 20, income 20 |
| | `cut_crossing` | [16,38,6,3] | 10 | the barricade, the wall gap | II income 12 |
| | `cut_refuge` | [14,43,10,4] | 40 | nothing | II `evacuate_before` (residents) |
| | `city_south` | [10,30,23,9] | 187 | 8 houses, the customs house | II flagged |
| | `north_of_cut` | [3,30,30,10] | 250 | | II the `remove` zone at the deadline |
| | `observer_out` | [0,17,4,6] | (open) | | II the observer's exit (`group_in_zone`) |
| `mina_sahil_3` | `harbour_square` | [5,18,10,9] | 84 | the square's F, the fish-market sheds | III `capture` 20, income 20 |
| | `harbour_works` | [3,31,9,7] | 42 | 2 F, 2 P, 1 X, 4 H, 3 g (12 structures) | III `raze` 360 |
| | `ring_junction` | [16,14,6,5] | 28 | | III income 12 |
| | `north_quay` | [3,4,14,10] | 94 | 3 warehouses, the harbour office, sheds | III flagged |
| | `fish_market` | [3,17,4,4] | 12 | 2 sheds | III flagged |
| | `quay_refuge` | [26,6,5,5] | 21 | | III secondary `evacuate_before` |
| | `last_cell_ground` | [0,0,8,4] | 32 | | III where `ms_last_cell` sits |
| `mina_sahil_4` | `behind_line` | [26,0,22,48] | 996 | | IV `escort` destination |
| | `beyond_line` | [3,4,22,35] | 652 | the harbour and the city edge | IV flagged |
| | `line_refuge` | [28,1,5,5] | 23 | | IV `evacuate_before` (the taken) |
| | `north_crossing` | [20,1,8,6] | 32 | | IV where the handover is |

**Markers (new).** Base: `ms_start` (44,22) · `camp_exit` (44,25) · `supply_entry` (47,3) ·
`west_n` (20,0) · `city_sw` (10,38) · `vent_east` (38,13) · `vent_south` (40,38) · `east_rally`
(40,9) · `south_rally` (40,34) · `mortar_lot` (16,24). `_2`: `refuge_point` (18,44) ·
`muster_ring` (21,37) · `muster_mid` (28,36) · `muster_west` (12,37) · `harbour_w` (3,20) ·
`coast_north` (2,0). `_3`: `ms_start` (28,22) · `camp_exit` (30,24) · `quay_muster` (8,9) ·
`refuge_point` (28,8) · `last_cell` (1,1) · `south_w` (2,46) · `cellar` (5,38). `_4`: `release_n`
(7,1) · `handover` (21,4) · `refuge_point` (30,3) · `probe_sw` (2,46) · `probe_w` (3,16) ·
`probe_s` (8,46) · `line_mid` (24,16) · `line_s` (24,29) · `quay_post` (10,33).

**Walks (BFS tiles, draft).**

| map | from → to | tiles | note |
|---|---|---|---|
| `_` | `ms_start` → `east_rally`, → `south_rally` | 13, 13 | the two holds are equidistant: a split force, not a sequence |
| `_` | `ms_start` → the band's east edge (32,22) | 12 | the dozer at 0.6 t/s: about 20 s |
| `_` | `supply_entry` → `camp_exit`, wheeled | 22 | the convoy runs down the east edge, past the east quarter |
| `_2` | `ms_start` → the ring junction (18,29) | 26 | |
| `_2` | `muster_ring` → `refuge_point`, barricade standing / cut | 29 / 8 | the barricade costs the ring crowd 21 tiles: about 26 s at 0.8 t/s, in the open |
| `_2` | `muster_mid` → refuge; `muster_west` → refuge | 22; 28 | through the east-road gap; through the coast road |
| `_3` | `ms_start` → the square (10,22); → the works (8,34) | 18; 23 | |
| `_3` | `quay_muster` → `refuge_point` | 20 | along the north road |
| `_4` | `release_n` → `handover`; `handover` → `refuge_point` | 14; 9 | the taken's walk: about 17 s and 11 s at 0.8 t/s |
| `_4` | square (10,22) → middle crossing (27,16) | 17 | the forward squads, on foot |
| `_4` | junction (16,15) → (27,16), wheeled; south quay (10,33) → (27,29), wheeled | 11; 17 | the Lavi and the Namer |

### 3.4 Chokepoints, dead ground, protected structures

- **The garden wall (row 39).** Three gaps: the coast road, the ring road, the east road. On `_2` the
  ring-road gap is the barricade. It is what makes the residents' route a decision.
- **The ring road (x 18 and 19).** The district's spine; every east-west road meets it.
- **The Line's crossings (MS IV, option b).** Two tiles each, on the three roads; the Cut below.
- **Dead ground.** West of the north-quay warehouses, at the harbour mouth (x 0 to 7, rows 0 to 3),
  is out of sight of the square and the ring road: it is where the last cell sits in III
  (`last_cell_ground`). The lee of the customs house hides the south quay's east end from the square.
- **Protected.** No `m` or `k` is placed. Homes are `h` and `s` (`roe_penalty` 6 and 2), the
  warehouses `w` (3), the customs house and harbour office `#` (3), all read from
  `data/structures.json` this session. The garden wall `=` is 0.
- **Assertions for a doctrine test** (`tools/src/mina_sahil_doctrine.test.ts`, to be written by
  `mission-author` in the style of `tel_marum_doctrine.test.ts`):
  - **A-I-1** on `mina_sahil`, no `h`, `s`, `a`, `w`, `k` or `#` is within 2 tiles of any tile of
    `firing_line`;
  - **A-III-1** on `mina_sahil_3`, none is within 2 tiles of `harbour_works` (the customs house is 4
    tiles off, the nearest shed 11);
  - **A-I-2** every structure in `firing_line` and `harbour_works` has `roe_penalty` < 20 and is
    either owner 1 by type or placed `owner: 1`;
  - **A-II-1** on `mina_sahil_2`, with the barricade standing, no foot path from `muster_ring` to
    `cut_refuge` is shorter than 25 tiles, and with it gone one of 10 or fewer exists;
  - **A-IV-1** on `mina_sahil_4`, every foot and wheeled path from the harbour to `behind_line` passes
    a crossing tile or the Cut;
  - **A-IV-2** no player unit starts within 4.5 tiles of `release_n`, `handover` or any body of the
    taken (E13 rule (b), `validate_force_to_gate.mjs`);
  - **A-IV-3** no enemy placement, wave or spawn of MS IV carries a weapon with splash, or any weapon
    whose range reaches a tile of the taken's route (`release_n` → `handover` → `line_refuge`), at any
    marker it is sent to (D18: no harm to anyone already taken).

---

## 4. Mission ladder

All four are `town: "mina_sahil"` (a schema edit, G-10), `faction: ashwar`, ROE on. Phases ascend
4, 5, 5, 5. `time_limit_s` is the floor, twice `target_minutes` (README rule 7); each clears every
primary deadline by far more than the 60 s `validate_time_limit.mjs` asks.

| # | id | name | phase | min | time_limit_s | primaries (type · target · numbers) | secondaries | requires | produces | econ |
|---|---|---|---|---|---|---|---|---|---|---|
| 16 | `mina_sahil_1_buildup` | Held Ground | buildup | 7 | 840 | `hold_for` · `held_east` 240 · `hold_for` · `held_south` 240 · **`raze` · `firing_line` 390** · **`no_collateral_above` 12** | `capture` · `water_tower` 15 · `locate` · `ms_edge_watch` (**carries**) | R I | R M C X I | **y**: purse, 2 income zones, supply corridor, field works |
| 17 | `mina_sahil_2_clearance` | The City Edge | clearance | 7 | 840 | `capture` · `ring_road` 20 · **`evacuate_before` · `cut_refuge` (residents, 16 of 30, 330 s)** | `evacuate_before` · `cut_refuge` (24 of 30) · `eliminate_hvt` · `ms_observer` | R I | R M C X E | **y**: purse, 2 income zones |
| 18 | `mina_sahil_3_clearance` | The Harbour | clearance | 7 | 840 | `capture` · `harbour_square` 20 · **`raze` · `harbour_works` 360** · **`no_collateral_above` 10** | `locate` · `ms_last_cell` (**carries**) · `evacuate_before` · `quay_refuge` (residents, 8 of 12, 330 s) | R | R M C X I E | **y**: purse, 2 income zones, field works |
| 19 | `mina_sahil_4_clearance` | The Line | clearance | 6 | 720 | **`escort` · `forward_force` → `behind_line`** (`until` the hour and the handover, `fail_after_losses` 1) · `survive_until` 330 · **`evacuate_before` · `line_refuge` (`hostages`, 6 of 8, 330 s)** · **`no_collateral_above` 10** | `evacuate_before` · `line_refuge` (8 of 8, no `hostages` flag) | R I | R M C X H | **n** (Intel only: 200 for smoke) |

Failable primaries are in bold: every mission has one, so a passive player loses on a clock and
never stalls (README rule 4). Economy: three of the four carry a logistics purse and two income
zones each (six zones in all); the shipped campaign has three missions with a camp and zones in this
arc's style (`qasr_liwan_2_foothold`, `qasr_liwan_3_buildup`, `bir_tarsha_2_foothold`, read with `jq`
this session).

**Objective types used:** `hold_for`, `raze`, `no_collateral_above`, `capture`, `locate`,
`evacuate_before`, `eliminate_hvt`, `escort`, `survive_until`, all in `SUPPORTED`
(`mission.ts:806-808`). None of `mark` (in the schema; the runtime throws).

---

## 5. Per mission

Unit counts are draft; `playtest` sets them. Every unit named resolves to `data/units/kdf/`,
`data/units/enemy/` or `data/units/civilians.json` (§6). "On loan" means a unit whose unlock gate a
campaign at this point may not have opened, fielded in `starting_force`, which ignores gates and
returns it afterwards (README; `dozer_d9` unlocks at Conduct 87, `mbt_lavi` 90, `ifv_namer` 85,
`sniper_team` 80, `demo_squad` 77, `recon_drone` 70, read from the unit JSON).

### 5.1 MS I, *Held Ground* (buildup, day, 7 min, economy)

**Premise.** The pause is over (I-1, told in the `dispatch`). The offensive's first stage is ground
held, not raided (P5-a). The brigade takes the two quarters of the harbour district's approach and
keeps them, and the firing line that faces them across the band has to come down. Control is what
the player earns tile by tile, never a share the fiction asserts (D-2).

**Player.** `starting_force` in `staging`, around `ms_start` (44,22):
3 `inf_squad` (`from_ledger`), 1 `inf_squad`, 1 `at_team` (`from_ledger`), 1 `mortar_team`,
1 `sniper_team` (on loan), 1 `mbt_lavi` (on loan), 1 `ifv_namer` (on loan), **1 `dozer_d9`** (on
loan: blade and `construct`), **1 `demo_squad`** (on loan: `construct`, demolition), 1
`inf_medic_squad`, 1 `recon_drone` (on loan). A `camp` for side 0 at (42,24) 2 × 2 in `structures[]`,
exit `camp_exit` (44,25). No civilians.

**Economy: what the player buys, and why it matters.**

| field | value | why |
|---|---|---|
| `logistics_start` | 500 | the shipped buildup purse (`umm_zeitoun_2_buildup`, `qasr_liwan_3_buildup`, read) |
| `logistics_rate_per_min` | 150 | the shipped buildup base rate |
| `supply_corridor`, `supply_entry` | true, `supply_entry` (47,3) | the convoy comes in on the north road and down the east edge, past the east quarter (wheeled BFS 22). An enemy within 2 tiles of the route cuts it and halves the base rate (README). **Holding the east quarter is holding the supply.** A passive player's line is cut by W1 at 120 s (§ enemy) |
| `income_zones` | `held_east` 40, `held_south` 40 | the 40% rule: buildup anchor ~200 a minute (GDD §3), full hold 80. **Neither zone holds the starting force** (`staging` is between them), so the passive control's zone income is 0 (`ZONE_PASSIVE_INCOME`) |
| `intel_start` | 150 | exactly one drone sweep (150): the buildup is where Intel is spent on the coming assault (GDD §4) |
| `field_works` | `kdf_outpost` 2, `kdf_medic_station` 1 | raised by the dozer or the demo squad (`construct`, `grep -l construct data/units/kdf/*.json`: those two) |

The purse over the mission, if nothing is cut: 500 + 150 × 7 = 1,550, plus up to 80 × about 4 min
held = 320, so about 1,870. The intended spend:
- **two outposts on the held ground** (350 each, 30 s; garrison 3 at cover 3, +2 sight:
  `data/structures.json` `kdf_outpost`): they are what makes a hold survive the 300 s wave without the
  whole force standing in it;
- **one or two `inf_squad`** (292) or an `at_team` (236) from the camp for the losses of the first
  counterattack;
- or a **medic station** (250) in the south quarter.

**The choice that matters:** every 350 spent on an outpost is a squad not bought, and the demo squad
that raises it is not cutting berms in the band. The sanity rule (GDD §3: more than 30% unspent at a
win means income too high) is a `playtest` check here.

**Intel.** 150 at start buys one drone sweep. Spent over the city edge, it identifies the edge watch
(`ms_edge_watch`, the carrying secondary) before anyone has to stand in the band to see them.

**Enemy.**
- **The firing line** (group `works`): one `militia_cell` garrisoned in each of the four `F`
  (`stance.kind: "garrison"`, `building` the F's top-left tile); 1 `atgm_cell` `hold_position` at
  (31.5,18.5); 1 `rpg_team` `ambush` 4 at (30.5,26.5).
- **The mortar:** 1 `mortar_crew` `hold_position` at `mortar_lot` (16,24), in the harbour square, out
  of the player's sight. `mortar_82` is range 16, min 4, splash 2 (`civilian-drama.md` V13): from
  (16,24) it reaches x 32, which is the band, **not the quarters**. It punishes a dozer, not a hold.
- **The edge watch:** 2 `militia_cell`, `garrison` in the houses (20,9) and (23,24), tag
  `ms_edge_watch`, group `edge_watch`. They are the mortar's eyes.
- **Waves** (`timer_s`, `commit` to a rally):
  - **W1, 120 s:** 2 `militia_cell` + 1 `rpg_team`, from `west_n` (20,0) to `east_rally` (40,9). Its
    route crosses the convoy's line: unchallenged, it cuts the supply;
  - **W2, 210 s:** 2 `militia_cell` + 1 `charge_squad`, from `city_sw` (10,38) to `south_rally`
    (40,34);
  - **W3, 300 s:** 2 `militia_cell` + 1 `moto_rpg` to `east_rally`, and 2 `militia_cell` to
    `south_rally`. The heaviest push lands when both holds should be near 240.
- **Triggers:**
  - `ms1_east_vent`: `zone_entered` `held_east` → `spawn` 2 `militia_cell` `hold_position` at
    `vent_east` (38,13), label "A shaft has opened in the east quarter" (the shipped `bt4_vent_opens`
    shape, a surface spawn; G-12 means no wave can come *from* a tunnel);
  - `ms1_south_vent`: `zone_entered` `held_south` → `spawn` 2 at `vent_south` (40,38), label "A
    shaft has opened in the south quarter";
  - `ms1_line_wakes`: `zone_entered` `firing_line` → `commit` `works` (the ATGM and RPG only by
    zone, `do.zone`) to (30,22), label "The firing line is turning onto the band".

**Objectives.**

| id | type | primary | target | numbers | note |
|---|---|---|---|---|---|
| `hold_east` | `hold_for` | y | `held_east` | 240 s | cumulative: `holdTicks` counts held ticks and does not reset on a contest (`mission.ts`, the `hold_for` branch, read) |
| `hold_south` | `hold_for` | y | `held_south` | 240 s | as above |
| `raze_line` | `raze` | y | `firing_line` | 390 s, `by_order: true` | 15 structures; the 7 low-profile tiles (4 H, 3 g) fall only to an explicit `demolish` each; `by_order` lifts the validator's refusal (schema text) |
| `keep_quarters` | `no_collateral_above` | y | | threshold 12 | two houses of slack (a house is 6); the third is the mission |
| `water_tower` | `capture` | n | `water_tower` | 15 s | 40 Intel on completion (`INTEL_PER_OBJECTIVE`, README): a second sweep, or a mortar barrage (120) |
| `edge_watch` | `locate` | n | `ms_edge_watch` | | **carries** → MS II |

**ROE.** `flagged_zones: ["city_edge"]`, `flagged_structure_penalty` 3, `fail_below` 55. A razed work
in `firing_line` costs nothing (`razeExempt`, `mission.ts:4398-4410`); a house the dozer levels
outside it costs 6; mortar or tank rounds that land in the city edge cost 3 each, under the per-zone
cooldown (`mission.ts:4441-4448`; only ordnance counts, rifles do not).

**The decision.** Three demands and one force. Hold two quarters thirteen tiles apart, each for four
cumulative minutes, while sending the dozer and the demo squad into a band the mortar watches. **Who
holds what, and what does the purse buy:** outposts (the holds survive the 300 s wave with fewer
men) or men (the band is cleared sooner). The bait: the dozer is fastest along the band's **west**
edge, and a dozer halted there stands within 2 tiles of the city edge's houses (x 24 to the band's
x 26), which it levels with no order (`stepDemolition`'s automatic branch, `arc-outline.md` §4.2;
Wadi Halam V's shipped bait). The band's **east** edge is two tiles slower and costs nothing.

**How a passive player loses.** Nothing moves. The holds never start; the convoy is cut at about
120 s by W1; the dozer, at x 42 and more, is more than 2 tiles from every work, and the seven
low-profile tiles need orders in any case. **`raze_line` fails at 390 s** and the mission is lost.

**Time arithmetic (an estimate; `playtest` decides).** Holds begin about 30 to 60 s in (13 tiles at
0.9 t/s plus the first fight), so both complete near 270 to 330 s if the waves are held off the
zones. The raze unopposed: 20 s to the band, 8 non-low structures at about 5 s each (2.0 s
`demolition_time_s` plus repositioning), 7 berm tiles by order at about 5 s each, so about 100 s;
the clock is spent clearing the four garrisons and keeping the mortar off the blade. A win lands
about 330 to 390 s. `time_limit_s` 840 clears the 390 s deadline by 450 s.

**Twist candidates (for `level-scripter`).**
- (T1) At W3 the edge watch moves from its houses to the band to spot for the mortar (a `commit` of
  `edge_watch` on `timer_s` 300).
- (T2) The south vent opens only once the east hold passes 120 s (no trigger reads an objective's
  progress: a schema field, or approximate on `timer_s`).
- (T3) If the convoy is cut for a minute, a `reinforce` arrives late (no trigger reads the corridor:
  engine).

**Story hooks (for `narrative-designer`).** The pause is over and it ended the way the first one did.
"Held" as a verb the player performs every second. The outposts as the first things the brigade
builds in the city rather than takes. Idit can buy the picture of the edge before anyone has to
look at it. The dozer back on the ground it last worked at the Fence Road (Bir Tarsha IV).

### 5.2 MS II, *The City Edge* (clearance, day, 7 min, economy)

**Premise.** The second stage encircles the city (P5-b). The residents of the city's southern edge
are ordered south across the Cut, the same road the first winter's residents crossed at Qasr Liwan
II, and the brigade takes the ring road while it keeps the crossing open.

**Player.** `starting_force` in the east quarter's lee, around `ms_start` (44,22): 3 `inf_squad`
(`from_ledger`), 1 `at_team` (`from_ledger`), 1 `mortar_team`, 1 `sniper_team` (on loan), 1
`mbt_lavi` (on loan), 1 `apc_eitan` (2 seats), 1 `demo_squad` (on loan), 1 `inf_medic_squad`, 1
`recon_drone` (on loan). A `camp` at (42,24), exit (44,25).

**Economy.**

| field | value | why |
|---|---|---|
| `logistics_start` | 400 | below the buildup's: clearance is a trickle phase (GDD §3) |
| `logistics_rate_per_min` | 100 | `umm_zeitoun_4_clearance`'s shipped clearance rate |
| `income_zones` | `ring_road` 20, `cut_crossing` 12 | 40% of the clearance anchor (~80) is 32. Both are ground both sides want: the ring road is the primary and the waves' destination; the crossing is the barricade group's ground until it is cut. Neither holds the start |
| `intel_start` | 100 | one smoke screen (100) for the crossing |

The purse: 400 + 100 × 7 = 1,100, plus up to 32 × about 3 min = about 100, so about 1,200. What the
player buys, and the choice it makes: **an `inf_medic_squad` (295)** to bring in residents downed by
the crossfire (a downed civilian bleeds out in 60 s unless rescued, `civilian-drama.md` §0 ruling 1),
or **an `inf_squad` (292) or `at_team` (236)** for the ring road. The `apc_eitan` in the start force
carries two residents at a time (civilians board a KDF carrier with free seats within 4 tiles,
`civilians.ts:237-259`); a second one costs 520 and is the expensive way round the barricade.
**Whether a carried civilian is counted when the carrier enters `cut_refuge` is UNREAD**
(`CivilianFlight.collect` reads `posX`/`posY`, `civilians.ts:276-301`; whether a passenger's position
follows the carrier is not in what I read): `level-scripter` reads it before the carrier is offered
as a plan (G-MS4).

**Civilians (residents, adults; `civilians.figures: "adults"`).** 30 in three groups, each running at
2 s to a **muster** outside the refuge and waiting there (the shipped pattern of
`beit_sahwan_4_subterranean`: four `withdraw_to` at `timer_s` 2; `civilian-drama.md` §1.1):

| group | count | at | muster (`withdraw_to` at 2 s) | muster → refuge |
|---|---|---|---|---|
| `res_mid` | 12 | (27.5,30.5) | `muster_mid` (28,36) | 22 tiles via the east-road gap |
| `res_ring` | 9 | (20.0,26.0) | `muster_ring` (21,37) | 29 with the barricade, 8 without |
| `res_west` | 9 | (8.5,30.5) | `muster_west` (12,37) | 28 via the coast road |

`civilians.refuge` is `refuge_point` (18,44), inside `cut_refuge`. **No muster is inside an
`evacuate_before` zone** (E13 rule (a), `validate_muster.mjs`), and **no ground player unit starts
within 4.5 tiles of a body or a muster** (E13 rule (b), `validate_force_to_gate.mjs`): the nearest is
`muster_mid`, about 21 tiles from `ms_start`. 30 is the "M" tier of the crowd ladder
(`civilian-drama.md` §3.1: 20 to 30, a crowd that still reads as one).

**Threats** (`civilian-drama.md` §1.2, B forms, which ship as data today):
- **T4, blocked road:** the barricade at (18 to 19, 39 to 40), held by group `barricade` (2
  `militia_cell` `hold_position` at (17.5,37.5)). The ring crowd stalls behind it. The demo squad cuts
  it by four `demolish` orders (low-profile and `per_tile`), or the Lavi's gun breaks it fast,
  danger-close to the crowd 3 tiles away (`DANGER_CLOSE_SQ` 2 tiles, `civilian-drama.md` §1.2).
- **T1-B, crossfire:** the observer calls the mortar on KDF units at the crossing; its splash falls
  among the crowd. Enemy-caused harm costs no Conduct (`mission.ts:4410-4416` charges only side 0's
  fire) but downs residents, which only a medic brings back. **No `fires_on_civilians` placement**:
  aimed fire at the crowd (T1-A, E6) is a twist candidate only, because no shipped mission uses it yet
  (`grep -l fires_on_civilians data/missions/*.json` is empty).
- **T2-B, deadline taking:** at 332 s a silent `remove` per group, `zone: north_of_cut`, takes anyone
  still north of the Cut (the shipped `beit_sahwan_4_subterranean` `remove` at 242 s). Those already
  in the refuge have left play and are untouched.

**Enemy.**
- **The ring** (group `ring`): one `militia_cell` garrisoned in each of the two `F` (12,27) and
  (23,27); 1 `atgm_cell` `hold_position` at (16.5,25.5) by the post; 1 `rpg_team` `ambush` 4 at
  (24.5,33.5).
- **The observer:** 1 `militia_cell`, tag **`ms_observer`**, group `observer`, `garrison` in the
  customs house (15,31). He sees the crossing at 8 tiles from a 2-floor window (`eyePoint` lifted
  `floors - 1`, CLAUDE.md, garrisons). **Whether the mortar fires on what he sees, rather than on what
  the mortar crew sees, is UNREAD** (side-level identification): the fiction says he is its eyes, and
  `level-scripter` confirms the mechanism or the line goes.
- **The mortar:** 1 `mortar_crew` `hold_position` at (8.5,24.5) in the square.
- **The edge watch, carried from I:** 2 `militia_cell`, tag `ms_edge_watch`, `ambush` 5, garrisoned
  in the houses (20,21) and (23,35). **Marked in I, they spawn pre-identified and forfeit the ambush.**
- **Waves:** 150 s: 3 `militia_cell` + 1 `charge_squad`, `harbour_w` (3,20) → (18,29), the ring
  junction; 270 s: 2 `militia_cell` + 1 `rpg_team`, `coast_north` (2,0) → (18,29).
- **Triggers:** `ms2_ring_reacts` (`zone_entered ring_road` → `commit ring` to (18,29), "The ring is
  closing on the junction"); `ms2_observer_moves` (`casualties_pct` 40 → `withdraw_to observer`
  `harbour_w`, "The observer is leaving the customs house"); `ms2_observer_gone` (`group_in_zone`
  `observer` `observer_out` → `remove observer`, silent): the `eliminate_hvt` fails the tick he is
  removed (`mission.ts`, the `eliminate_hvt` branch: a removed target fails it, GH-815). Killing him
  is a race, as Bir Tarsha V's commander is.

**Objectives.**

| id | type | primary | target | numbers | note |
|---|---|---|---|---|---|
| `take_ring` | `capture` | y | `ring_road` | 20 s | uninterrupted; a contest resets it |
| `residents_south` | `evacuate_before` | y | `cut_refuge` | count 16, 330 s, `group` [`res_mid`, `res_ring`, `res_west`] | 53% of 30 (the crowd ladder's ≤ 60% rule); E3 scopes it to the residents (`mission.ts:5398-5418`) |
| `most_of_them` | `evacuate_before` | n | `cut_refuge` | count 24, 330 s, same groups | the same tally, a higher bar (as `beit_sahwan_4`'s `most_of_them`) |
| `the_observer` | `eliminate_hvt` | n | `ms_observer` | | not carrying |

**ROE.** `flagged_zones: ["city_south"]`, `fail_below` 50. The customs house is in the flag and costs
3 if it falls; a house 6; a resident killed by the player 8. The protection objective is the
evacuation, which is failable.

**The decision.** Cut the barricade by hand (four orders, slow, in the observer's view) or by gun
(fast, danger-close); go for the observer first (the crossing goes quiet) or the ring road first (the
primary). Buy a medic or a squad. The crowd that most needs a shepherd is the one behind the
barricade, and the crowd that most needs the barricade gone is the one the mortar is aimed past.

**How a passive player loses.** No soldier comes within 4 tiles of a muster, the crowds wait, and
**`residents_south` fails at 330 s.** The flight rule sends a civilian to the refuge when fire lands
close (`civilians.ts`, `CIV_FLEE_AT`): with no KDF unit within the mortar's reach of the crowd, the
enemy has nothing to fire at near it, so the passive crowd should stay put. **That is exactly what the
passive probe must prove** (a crowd spooked across the Cut by enemy fire would hand a passive player
the count), and it is risk R-2.

**Time arithmetic.** About 30 s to the junction (26 tiles), 20 s to capture once it is cleared;
reaching a muster about 25 s; muster to refuge 10 to 36 s. A plan that cuts the barricade and walks
two crowds wins near 220 to 300 s. `time_limit_s` 840 clears the 330 s deadline by 510 s.

**Twist candidates.**
- (T1) `fires_on_civilians` on one cell of the 270 s wave (T1-A, E6; D18 allows it; first shipped use).
- (T2) The barricade group withdraws when the observer falls (`group_in_zone` cannot read a death:
  approximate with `casualties_pct`).
- (T3) One resident group refuses to move until the medic is near (no per-unit shepherd filter:
  engine).

**Story hooks.** The same road as the first winter's (QL II): the Cut has outlived everything said
about it. The observer as the city's eyes, not its gun. Thirty people, and the number Idit says that
Shai will not. Those still north of the Cut at the deadline are *taken*, in the register of §9.1 of
`civilian-drama.md`, never more.

### 5.3 MS III, *The Harbour* (clearance, day, 7 min, economy)

**Premise.** Into the harbour (P5-b). The works on the south quay come down on a clock; the square is
the district's last open ground; and somewhere in the harbour's one unmapped corner is the last cell.

**Player.** `starting_force` on the razed band, around `ms_start` (28,22): 3 `inf_squad`
(`from_ledger`), 1 `inf_squad`, 1 `at_team` (`from_ledger`), 1 `mortar_team`, 1 `sniper_team` (on
loan), 1 `mbt_lavi` (on loan), 1 `ifv_namer` (on loan), **1 `dozer_d9`** (on loan), **1
`demo_squad`** (on loan), 1 `inf_medic_squad`, 1 `recon_drone` (on loan). A `camp` at (31,24), exit
`camp_exit` (30,24).

**Economy.**

| field | value | why |
|---|---|---|
| `logistics_start` | 500 | a clearance with a raze needs replacements on hand |
| `logistics_rate_per_min` | 100 | the clearance base |
| `income_zones` | `harbour_square` 20, `ring_junction` 12 | 32, the 40% clearance rule. The square is the primary and the 180 s wave's destination; the junction is where the harbour road meets the ring, and the waves cross it |
| `intel_start` | 100 | a smoke screen, or most of a sweep with the 40 the square pays |
| `field_works` | `kdf_intel_centre` 1, `kdf_outpost` 1 | raised by the dozer or the demo squad |

The purse: about 500 + 700 + 100 = 1,300. What the player buys: **a second `demo_squad`** (300, if
the campaign's Conduct has opened the gate at 77) to cut the seven berm tiles while the dozer takes
the works; **an `inf_squad`** for the square; or **an intel centre** (400; `sensor` sight 10,
`tunnel_radius` 10, `data/structures.json`) on the square, whose sight would cover the north quay.
**Whether a structure's sensor aura identifies enemy units for `locate` is UNREAD** (G-MS5): if it
does, the intel centre is the honest way to find the last cell without walking into it; if not, the
drone or the sniper must.

**Civilians (residents, adults).** 12 quay families in two groups of 6 on the north quay,
`quay_a` (4.5,8.5) and `quay_b` (13.5,8.0), both running at 2 s to `quay_muster` (8,9), outside
`quay_refuge`. Muster to refuge: 20 tiles along the north road. No player unit starts within 4.5 tiles
(the nearest muster is about 23 tiles from `ms_start`). Threat: **T1-B** only (the square's mortar
fires on KDF near them). No deadline taking: the quay families are in no one's way, and a
secondary that also takes people would be a punishment without a decision.

**Enemy.**
- **The quay works** (group `quay`): one `militia_cell` garrisoned in each `F` (4,32) and (9,33); 1
  `atgm_cell` `hold_position` at (8.5,37.5); 1 `digger_crew` `hold_position` at (10.5,35.5).
- **The square** (group `square`): one `militia_cell` in the `F` (13,20); 1 `mortar_crew`
  `hold_position` at (9.5,21.5); 1 `rpg_team` `ambush` 4 at (6.5,23.5).
- **The last cell:** 1 `militia_cell` + 1 `atgm_cell`, tag **`ms_last_cell`**, group `last_cell`,
  `hold_position` at `last_cell` (1,1) and (3.5,1.5), in the dead ground of `last_cell_ground`. It
  does not fight unless found or reached; it is a thing to find.
- **Waves:** 180 s: 3 `militia_cell` + 1 `charge_squad`, `south_w` (2,46) → (10,22), the square;
  300 s: 2 `militia_cell` + 1 `rpg_team`, `south_w` → (8,34), the works.
- **Triggers:** `ms3_cellar_opens` (`zone_entered harbour_works` → `spawn` 2 `militia_cell` at
  `cellar` (5,38), "A cellar under the quay has opened"); `ms3_square_reacts` (`zone_entered
  harbour_square` → `commit square` to (10,22), "The square's garrison is coming out").

**Objectives.**

| id | type | primary | target | numbers | note |
|---|---|---|---|---|---|
| `take_square` | `capture` | y | `harbour_square` | 20 s | |
| `clear_quay` | `raze` | y | `harbour_works` | 360 s, `by_order: true` | 12 structures (2 F, 2 P, 1 X, 4 H, 3 g); 7 low-profile tiles by order |
| `keep_the_harbour` | `no_collateral_above` | y | | threshold 10 | a house (6) is inside it; a house and a warehouse (9) are inside it; a second house is over |
| `last_cell` | `locate` | n | `ms_last_cell` | | **carries** → MS IV |
| `quay_families` | `evacuate_before` | n | `quay_refuge` | count 8, 330 s, `group` [`quay_a`, `quay_b`] | 67% of 12; fails nothing |

**ROE.** `flagged_zones: ["north_quay", "fish_market"]`, `flagged_structure_penalty` 3, `fail_below`
55. The bait is twofold: the fish-market sheds (2 each, and flagged) stand at the square's north-west
corner, where a dozer crossing the square to the quay halts if it is stopped by fire; and the customs
house (3) is 4 tiles east of the works, so a dozer working the works' **east** side is safe and one
that parks beyond them is not.

**The decision.** The dozer's road to the quay goes through the square (fast, past the sheds, under
the mortar) or down the coast road (four tiles longer, past nothing). The berms want the demo squad,
and so does the outpost on the square. And the third star wants someone to look into the north-west
corner, which is the opposite way from everything else in the mission.

**How a passive player loses.** The works stand; the seven berm tiles need orders; **`clear_quay`
fails at 360 s.** The quay families wait at the muster, more than 4 tiles from any soldier, and the
secondary simply stays incomplete.

**Time arithmetic.** 18 tiles to the square (20 s), 23 to the works (about 38 s for the dozer);
unopposed raze about 80 s. A win lands near 300 to 360 s. `time_limit_s` 840 clears the 360 s
deadline by 480 s.

**Twist candidates.**
- (T1) The last cell moves to the Line's ground at 300 s, so a late look finds nothing (a
  `withdraw_to` on `timer_s`; it then must not leave via `remove`, or IV's carry dies).
- (T2) The 180 s wave lands among the quay families' route (T1-B by placement).
- (T3) The digger crew `digs` a route under the quay, so the works zone gains a mouth and a
  `collapse` (a route needs map `tunnels[]`; expressible today, but it would add a primary).

**Story hooks.** The harbour as the city's oldest ground and its last. Twelve families who have been
on the quay through all of it. Idit's map of the harbour with one corner blank, and what it means
that the cell chose that corner. The dozer's last job of the war.

### 5.4 MS IV, *The Line* (clearance, day, 6 min): the end of the war

**Premise.** A ceasefire is agreed, with an hour and a **Line** (P5-c). Everything forward of the Line
must be back behind it when the hour comes. At the north crossing the last of the taken are handed
over and the brigade walks them in. The cells probe the crossings until the hour. Nothing is won. The
guns stop.

**Player.** Two halves.
- **Forward of the Line**, tagged **`forward_force`**, issued (never `from_ledger`):
  1 `inf_squad` at (9.5,21.5) and 1 at (12.5,24.5), the harbour square; 1 `mbt_lavi` (on loan) at
  (16.5,14.5), the ring junction; 1 `ifv_namer` (on loan) at `quay_post` (10,33), the south quay.
  Four units, `fail_after_losses` 1.
- **Behind the Line:** 2 `inf_squad` (`from_ledger`) at (30.5,20.5); 1 `at_team` (`from_ledger`) at
  (30.5,28.5); 1 `sniper_team` (on loan) at (28.5,10.5); 1 `mortar_team` at (31.5,24.5); 1
  `inf_medic_squad` at (30.5,16.5).
- **E13:** the nearest player unit to `release_n` is the Lavi at about 16.6 tiles, to `handover` the
  Lavi at about 12.1, and the sniper behind the Line at about 9.9 (assertion A-IV-2).

**Economy: none, and why.** **No camp, no logistics.** This is the one mission of the four that
genuinely cannot carry an economy: (1) the terms *are* the mission, and a camp behind the Line that
produces men walking forward contradicts them; (2) a production purchase is a new entity on a
mission already near the crowd-plus-force budget's comfortable range (the 160-entity rule is on
authored entities; purchases eat the 96 of headroom, `validate_entity_budget.mjs` header); (3) an
income zone pays for held ground, and the mission is giving ground back, so any zone would pay the
wrong behaviour or a passive player (`ZONE_PASSIVE_INCOME`). **Intel only:** `intel_start` 200 buys
two smoke screens (100 each, README), which is the honest tool for withdrawing through a crossing
under fire without firing into the city. (Whether a smoke round counts as ordnance landing in a
flagged zone is a weapon's `collateralRisk` question, `mission.ts:4436-4440`; UNREAD for the smoke
call, and `level-scripter` checks it before the briefing recommends it.)

**The taken (`civilians.figures: "adults"`; `hostages_place: "the Line"`).**
- `taken_first`, 4, at (6.5,0.5): `withdraw_to handover` at `timer_s` 2 ("The first of them are
  walking to the crossing");
- `taken_second`, 4, at (11.5,0.5): `withdraw_to handover` at `timer_s` 180 ("The second group is
  walking to the crossing").
- `civilians.refuge` is `refuge_point` (30,3), inside `line_refuge`. `handover` (21,4) is outside it
  (E13 rule (a)). A shepherd within 4 tiles of the handover walks them the 9 tiles in (`civilians.ts:33`
  `SHEPHERD_RADIUS_SQ`): standing in the crossing at (24,4) does it, three tiles off; standing behind
  the Line at (26,4) is five tiles off and does not. **Someone has to stand in the crossing.**
- **D18: no harm to anyone already taken.** No enemy is sent anywhere near their route (assertion
  A-IV-3); there is no `remove` and no deadline taking on these groups; a taken person still at the
  handover at 330 s has simply not been walked in, and the objective fails. The player's own fire near
  them is judged by the ceiling.

**Enemy.**
- **The last cell, carried from III:** 1 `militia_cell` + 1 `atgm_cell`, tag `ms_last_cell`, `ambush`
  5 at (22.5,20.5), between the harbour square and the middle crossing, on the squads' shortest road
  back. **Marked in III, it spawns pre-identified and forfeits the ambush**; unmarked, it opens on the
  first unit that walks into it. This is what a rushed recon costs in the war's last minutes.
- **The probes** (waves, `timer_s`, to a marker forward of a crossing):
  - **P1, 60 s:** 2 `militia_cell` + 1 `rpg_team`, `probe_sw` (2,46) → `quay_post` (10,33), on the
    Namer;
  - **P2, 150 s:** 3 `militia_cell` + 1 `charge_squad`, `probe_w` (3,16) → `line_mid` (24,16);
  - **P3, 240 s:** 3 `militia_cell` + 1 `atgm_cell`, `probe_s` (8,46) → `line_s` (24,29).
  All three come from the west and the south. **None is sent north of row 14**, and the taken's route
  is rows 0 to 5 (A-IV-3); P2's RPG-free make-up is deliberate. They fire from among the flagged
  houses of the city edge, which is their job: to make the player answer into `beyond_line`.
- **The hour:** `ms4_the_hour` (`timer_s` 330 → `withdraw_to` each of `p1`, `p2`, `p3`, `last_cell`
  to its entry marker, label "The hour: the cells are falling back"; four triggers, one group each,
  because a trigger names one group). This is the today-form of the guns stopping (G-6: there is no
  mission-side weapons hold).

**Objectives.**

| id | type | primary | target | numbers | note |
|---|---|---|---|---|---|
| `back_behind` | `escort` | y | `forward_force` → `behind_line` | `until: ["the_hour", "bring_them_in"]`, `fail_after_losses` 1 | completes the first tick both are complete and every surviving forward unit stands in `behind_line`; fails the tick one is lost (`mission.ts:5321-5345`; never latched) |
| `the_hour` | `survive_until` | y | | 330 s | completes at 330 s whatever happens (`mission.ts:5370-5371`); the clock the HUD shows |
| `bring_them_in` | `evacuate_before` | y | `line_refuge` | count 6, 330 s, `group` [`taken_first`, `taken_second`], **`hostages: true`** | 6 of 8: the second group must come; **the board writes 6** (`count`, `mission.ts:5583-5585`) |
| `the_terms` | `no_collateral_above` | y | | threshold 10 | three tank or mortar impacts in the flagged city are 9; the fourth is the mission; a house destroyed is 6 |
| `every_one` | `evacuate_before` | n | `line_refuge` | count 8, 330 s, same groups, **no `hostages` flag** | a second `hostages` objective would add its count to the ledger (6 + 8): only one may carry it |

**ROE.** `flagged_zones: ["beyond_line"]` (the harbour and the city edge, x 3 to 24), `flagged_structure_penalty`
3, no `fail_below` (the ceiling is stricter). The forward force stands inside the flag: its rifles cost
nothing (rifle strays are not ordnance, `mission.ts:4436-4440`), and its tank gun costs 3 an impact.

**The decision.** Three, and the clock binds them.
1. **The north crossing.** Who goes there, and when: once at the start (the first four walk at 2 s),
   and again from about 195 s (the second four, 14 tiles at 0.8 t/s after 180 s). A unit that stands in
   the crossing for three minutes is a unit not covering the middle one.
2. **The road back.** Four forward posts, three crossings and the Cut, against three probes on a
   clock and a last cell on the shortest road. Come back early, and the probes reach the crossings
   with the whole force behind them: the forward units are safe and the crossings are where the fight
   is. Come back late, and the Lavi and the Namer cross a lane the probes are already in. The squads'
   shortest way passes the last cell.
3. **Restraint.** The cells shoot from behind flagged houses. The Lavi's gun answers in one shot and
   costs 3; smoke costs Intel and nothing else (UNREAD above). The ceiling is 10.

**What `until` does and does not enforce (read this before playtest).** The escort completes only
once the hour has come and the taken are in, and only when every surviving forward unit is behind the
Line at the same tick (never latched: a unit that walks back out un-completes nothing, but the escort is
only *complete* at a tick when all stand inside). It does **not** fail a forward unit that is still
forward after 330 s: nothing in the schema says "by". After the hour the cells withdraw, so a player
who keeps a unit forward wins later, up to the 720 s time limit, where an open primary is a defeat
(`withdrawn`). **The strict "behind the Line when the hour comes" is G-MS1** (a deadline on `escort`);
the today-form keeps the pressure before the hour, where the probes are.

**How a passive player loses.** No one goes to the crossing; the taken wait at the handover, 12 tiles
from the nearest soldier; **`bring_them_in` fails at 330 s**. Usually earlier: P1 reaches the Namer at
the south quay at about 90 s, and a forward unit lost fails `back_behind`.

**Time arithmetic.** The hour is 330 s, and the mission cannot end before it (`survive_until`). The
taken: first four in by about 40 s with a shepherd in place, the second four by about 225 s. The
forward force: 11 to 17 tiles back, 12 to 20 s each unopposed. A plan that has everything behind the
Line by the hour wins **at 330 s, 5.5 minutes**, against a target of 6. `time_limit_s` 720 (twice 6)
clears the 330 s deadline by 390 s; `pnpm playtest`'s rule (slowest 30-seed win plus 120 s and 20%)
holds for a slowest win up to about 480 s.

**Twist candidates.**
- (T1) The terms say the forward posts stand until the second group has crossed: an `until` cannot
  forbid leaving early, so this needs a "stay in zone until" objective (engine; G-MS1's sibling).
- (T2) At 300 s one probe does not fall back at the hour (a `withdraw_to` left out on purpose): the
  last shot of the war is the enemy's, and the ceiling decides whether it is answered.
- (T3) Option B's protect-in-place: the forward force starts behind the Line (GH-1439 R7, legal today).
- (T4) A third release of the taken at 270 s, too late to walk in without someone already standing in
  the crossing (`timer_s`; it raises the count's honesty and the ledger number).

**Story hooks (for `narrative-designer`).**
- The war's last mission is a withdrawal, and its last objective is people walking toward the brigade.
- The Line is a fact and a boundary, never a colour or a name (transposition §1); it is the ground the
  player took one mission ago, given back.
- The board's last entry: "6 came back at the Line" (the `count`, LD-4).
- `aftermath`: a stop and not a peace, neutral, no victory language (PO-3 a). What remains open is
  said as a fact, not a sermon.
- The closing exchange (`debrief.closing.*`, Idit then Shai, `campaign-close.ts`) is the war's last
  word and must be rewritten for this mission (§7.3).
- The register for the taken: *walked*, *came across*, *came back*, a number. Never a method, a
  condition or a scene (`civilian-drama.md` §9.1, D18).

### 5.5 Adversary table

| mission | who | stance | why they are there |
|---|---|---|---|
| I | 4 `militia_cell` in F, `atgm_cell`, `rpg_team` | garrison / hold / ambush | the firing line |
| I | `mortar_crew`; 2 `militia_cell` tag `ms_edge_watch` | hold / garrison | the band's guns and their eyes |
| I | W1 to W3 (9 `militia_cell`, `rpg_team`, `charge_squad`, `moto_rpg`); 2 vent spawns of 2 | commit | the counterattacks on held ground and the convoy |
| II | 2 `militia_cell` in F, `atgm_cell`, `rpg_team`, the barricade's 2 `militia_cell` | garrison / hold / ambush | the ring and the crossing |
| II | `militia_cell` tag `ms_observer`; `mortar_crew`; 2 `ms_edge_watch` | garrison / hold / ambush | the observer, his gun, the eyes from I |
| II | 2 waves (5 `militia_cell`, `charge_squad`, `rpg_team`) | commit | the ring junction |
| III | 3 `militia_cell` in F, `atgm_cell`, `digger_crew`, `mortar_crew`, `rpg_team` | garrison / hold / ambush | the quay and the square |
| III | `militia_cell` + `atgm_cell` tag `ms_last_cell` | hold | the unmapped corner |
| III | 2 waves (5 `militia_cell`, `charge_squad`, `rpg_team`), a cellar spawn of 2 | commit | the square, the works |
| IV | `militia_cell` + `atgm_cell` tag `ms_last_cell` | ambush 5 | the road back |
| IV | 3 probes (8 `militia_cell`, `rpg_team`, `charge_squad`, `atgm_cell`) | commit, then `withdraw_to` at the hour | the crossings and the forward posts |

**Entity budget** (authored bodies, `validate_entity_budget.mjs`: at most 160; `from_ledger` placements
count at their `count`). MS I about 14 player + 31 enemy = 45. MS II about 11 + 30 civilians + 21 =
62. MS III about 14 + 12 + 21 = 47. MS IV about 10 + 8 + 15 = 33. All far under 160.

### 5.6 Playtest measures

`pnpm playtest` proves winnable, not how long (CLAUDE.md, known debts). The escort is drivable by a
plan: `tools/src/backtest/plans/bir_tarsha_4.ts` and the `bir_tarsha_4_clearance` rows of
`tools/src/backtest/playtest.ts` (lines 595 to 596, read) are the precedent, so the outline's G-16 is
closed. What this town needs, in order:
1. **A passive control loses every mission on its named clock**: I `raze_line` at 390 s, II
   `residents_south` at 330 s, III `clear_quay` at 360 s, IV `bring_them_in` at 330 s (or earlier on
   an escort loss). Side 0's zone income in every passive control is 0 (`ZONE_PASSIVE_INCOME`).
2. **II's passive crowd stays at its musters** across 30 seeds: zero `evacuated` events without a
   KDF unit within 4 tiles (R-2).
3. **IV: zero civilians of `taken_first` or `taken_second` downed or removed**, by any side, across
   30 seeds of every plan and every control (A-IV-3, D18).
4. A naive attack-move in IV loses on `the_terms` (the tank answers into the city) or on a forward loss.
5. The plan wins 30 of 30 with the slowest seed leaving 120 s and 20% to `time_limit_s`; I's spend is
   checked against the 30%-unspent sanity rule.
6. The carries are read: I's `edge_watch` changes II's ambush (pre-identified), and III's `last_cell`
   changes IV's (the Beit Sahwan III lesson, README: never flag a carry on hope).

---

## 6. Asset manifest

The census was run in this worktree on 2026-11-21 (appendix).

### 6.1 Units: all PRESENT

| unit | data | mesh |
|---|---|---|
| `inf_squad`, `at_team`, `mortar_team`, `sniper_team`, `inf_medic_squad`, `demo_squad` | `data/units/kdf/<id>.json` | `art/meshes/<id>.glb` |
| `mbt_lavi`, `ifv_namer`, `apc_eitan`, `dozer_d9`, `recon_drone` | `data/units/kdf/<id>.json` | `art/meshes/vehicles/<id>.glb` |
| `militia_cell`, `rpg_team`, `atgm_cell`, `mortar_crew`, `charge_squad`, `digger_crew`, `moto_rpg` | `data/units/enemy/<id>.json` | `art/meshes/<id>.glb` |
| `civilians` (residents and the taken; `figures: "adults"`) | `data/units/civilians.json` | `art/meshes/civilians/` (`civilian_woman.glb`, `farm_worker.glb`, `office_worker.glb`; `civilian_child.glb` is left out by `figures: "adults"`) |

### 6.2 Structures: all PRESENT

`data/structures.json` carries every type used, each with an idle and a `_wreck` GLB in
`art/meshes/buildings/`: `house`, `shanty`, `warehouse`, `concrete`, `wall`, `t_wall`, `hesco`,
`sandbag_wall`, `militia_firing_position`, `militia_observation_post`, `militia_weapons_workshop`,
`camp`; field works `kdf_outpost`, `kdf_medic_station`, `kdf_intel_centre`, each with a
`_construction` GLB too.

### 6.3 Missing or optional

| row | status | gate | pipeline |
|---|---|---|---|
| maps `mina_sahil`, `mina_sahil_2`, `mina_sahil_3`, `mina_sahil_4` | MISSING | `pnpm validate:data`; `map_visibility.test.ts` ≥ 84%; the doctrine test (§3.4) | `mission-author`, hand-authored from §3 |
| `mina_sahil` in `mission.schema.json`'s `town` enum (today ten towns, no `jurf_nadi`, no `mina_sahil`) | MISSING | `pnpm validate:data` | G-10, `sim-guard` for the schema |
| a `world.json` town entry in an Act IV region that returns to the Marj | MISSING | `validate_world.mjs` | G-14 (`app`) |
| GDD §2 town list | MISSING | review | `narrative-designer` |
| the four mission files | MISSING | `validate:data`, `pnpm playtest` | `mission-author` |
| `mina_sahil_*` locale overlay and briefings | MISSING | `validate_narrative.mjs`, `validate_briefing.mjs` | `narrative-designer` |
| harbour decor: bollards, a crane, moored boats, nets | MISSING, optional | `pnpm validate:meshes` | `blender-art`, after the lead approves art numbers. The props census (`art/meshes/props`, `art/meshes/decor`) has no harbour item; the quay reads as a quay from warehouses, sheds and open apron without them |
| a sea beyond the west edge (a coastal backdrop) | MISSING, optional | the backdrop rules (`backdrop_lozenge.test.ts`) | `render-vfx`; G-15. Without it the west edge draws the plain skirt every non-backdrop map draws |
| a sea or harbour ambience | MISSING, optional | `validate:audio` | the audio pipeline; `assets/audio/ambience/` holds `amb_open`, `amb_ridge`, `amb_town` only |
| briefing plates | optional | ungated; generative art disclosed in the PR | `assets/ui/plates/` holds none today |
| supplied sources | none found | | the main checkout has no `art/blend/` |

**No new unit, no new structure, no new VFX is required.** The town's cost is four maps, four
missions and the Act IV plumbing it shares with Jurf Nadi.

---

## 7. Engine and schema gaps

Each gap is classified per README rule 5: **today** (expressible now) / **schema** / **engine**. The
arc's numbers are kept where they apply; new ones are G-MS*n*.

| id | gap | missions | class | status, or the smallest proposal | fallback that runs today | owner |
|---|---|---|---|---|---|---|
| G-1 | `escort` was all or nothing | IV | — | **landed** (GH-1439 `fail_after_losses`, `mission.ts:1363-1373`, `:3152-3155`) | — | — |
| G-2 | `escort` latched on arrival | IV | — | **landed** (`until`, `mission.ts:1374-1386`, `:5321-5345`) | — | — |
| G-6 | no mission-side weapons-held window | IV | engine | reuse the versus set-up (`Sim.beginSetup`, `setupActive`) as a mission `truce` block from the hour | `withdraw_to` every probe group at 330 s | `sim-guard` |
| G-8 | `evacuate_before` could not name a group | II, III, IV | — | **landed** (E3, `group`, `mission.ts:5398-5418`) | — | — |
| G-10 | `mina_sahil` is not a town | all | schema + data | enum, `world.json`, GDD §2 | none: blocks authoring | `sim-guard`, `mission-author` |
| G-12 | a wave cannot come `from` a tunnel | I, III | engine | as `mission-findings.md` proposes | surface `spawn` triggers at a vent marker (the shipped `bt4_vent_opens`) | `sim-guard` |
| G-14 | `world.json` cannot return to a region | all | schema + app | a `marj_return` region sharing the `marj` board outline | none: blocks the board | `app` |
| G-15 | no sea tile on an arid map | all | design note | the sea is off-map, west, as on Qasr Liwan | the coast road at x 2 and the quay apron | none |
| G-16 | the playtest harness could not drive an escort | IV | — | **closed** (`plans/bir_tarsha_4.ts`) | — | — |
| G-17 | villains are keyed by region | all | schema | a villain entry per region return, if LD-8 names one | job titles only (L-5) | `mission-author` |
| **G-MS1** | `escort` has no deadline: it cannot fail a unit still outside the zone at a given second | IV | schema + engine | `seconds` on `escort` with `until`: fail the tick `seconds` passes with the escort incomplete. Stateless, like the rest of the type | `until` on the hour and the handover, with the probes as the pressure before the hour and `time_limit_s` as the backstop (§5.4) | `sim-guard` |
| **G-MS2** | no objective "stay in a zone until", the dual of an escort | IV (T1) | engine | `hold_for` with a `side` already exists; what is missing is a *failure* on leaving, gated on another objective | told in the briefing only | `sim-guard` |
| **G-MS3** | a completed `hostages` objective writes its `count`, not the number who came, and every such objective's count is summed | IV | schema | write `evacuatedFor(group)` at completion, or forbid two `hostages` objectives in `validate:data` | one `hostages` objective; the "every one" secondary unflagged (§5.4) | `sim-guard`, `content-validator` |
| **G-MS4** | UNREAD: whether a civilian carried in a KDF carrier is counted when the carrier stands in the refuge zone | II | read first | `level-scripter` reads `Sim` passenger positions against `CivilianFlight.collect` | shepherding on foot, which is the plan | `level-scripter` |
| **G-MS5** | UNREAD: whether a structure's `sensor` aura (`kdf_intel_centre`) identifies enemy units for `locate` and Intel | III | read first | as G-MS4 | the drone, the sniper | `level-scripter` |
| **G-MS6** | UNREAD: whether the enemy mortar fires on a target only its own crew sees, or on anything its side has identified | II | read first | as G-MS4 | if crew-only, the briefing does not call the observer the mortar's eyes | `level-scripter` |
| **G-MS7** | UNREAD: whether the smoke call's munition counts as ordnance in a flagged zone (`collateralRisk` ≥ `STRUCTURAL_COLLATERAL`) | IV | read first | as G-MS4 | the briefing does not promise smoke is free | `level-scripter` |
| **G-MS8** | no trigger reads an objective's progress or the supply corridor's state | I (T2, T3) | schema | `on.kind: "objective_progress"` | `timer_s` | `sim-guard` |

**The two that matter before authoring:** G-10 and G-14, both shared with Jurf Nadi, and neither is
this town's to solve alone. G-MS1 is the one that would make IV the mission the outline describes; it
is not needed to author it.

### 7.3 Content changes to shipped data

1. `data/schemas/mission.schema.json`: `mina_sahil` in the `town` enum (with `jurf_nadi`, G-10).
2. `data/campaign/world.json`: the Mina Sahil town in the Act IV region, after Jurf Nadi; MS IV is the
   last mission of the last region, which is what makes `campaignComplete` true (G-14).
3. **The ending moves** (L-6): `wadi_halam_5_depot`'s `aftermath` is re-written so that it no longer
   ends the war; the catalogue's `debrief.closing.*` and `world.complete` lines are re-read for an
   ending at the Line (`campaign-close.ts`); GDD §11's "the end of the war is said once" beat moves to
   MS IV. These are `narrative-designer`'s, and the Wadi Halam V edit is a re-brief of a landed mission.
4. GDD §2: the town list.
5. `commander.json`: nothing, unless LD-8 adds a villain.

---

## 8. Lead decisions

Each with its options, the recommendation first.

1. **LD-1 · The plot.** (a) **Option A, *Give It Back*** (§1): IV withdraws the forward force from the
   harbour taken in III. (b) Option B, *Hold the Line*: IV is protect-in-place. (c) Option C, *The
   Harbour First*: II and III swap and the Line runs along the Cut. **Recommend (a)**, with (b) as the
   fallback if the withdrawal cannot be made 30/30.
2. **LD-2 · The Line's form.** (a) **A continuous `t_wall` line on x = 25 with three two-tile
   crossings on the roads** (34 tiles; the crossings are the decision). (b) A dashed line, one block
   every third tile (12 tiles; passable everywhere, reads as a marking, loses the chokepoints). (c) A
   zone only, no structure (nothing drawn: the player cannot see it). **Recommend (a).** The record's
   line was marked, not walled; (a) is a game boundary with crossings, and the briefing can call it
   marked.
3. **LD-3 · The escort's loss tolerance.** (a) **`fail_after_losses` 1 on four tagged units** (the
   outline: any loss fails). (b) 2 of 4. (c) Tag three (drop the Namer from the tag). **Recommend (a)**,
   and (b) if `playtest` finds it brittle.
4. **LD-4 · The count at the Line.** (a) **6 of 8**, hostages-flagged: the second group must come, two
   may be left at the crossing, and the board writes 6. (b) 8 of 8: all of them, and any one not walked
   in loses the war's last mission. (c) 4 of 8: the first group alone. **Recommend (a)**; (b) is the
   stronger ending and the harsher mission.
5. **LD-5 · An economy on MS II** (a deviation, for GH-1396). (a) **A purse and two income zones** (three
   of four missions carry one). (b) A purse only. (c) None, as the outline. **Recommend (a).**
6. **LD-6 · MS I's carrying locate.** (a) **`locate ms_edge_watch`, carried into MS II** (MS I produces
   I; three stars possible). (b) The outline as written: no carry, MS I caps at two stars. **Recommend
   (a).**
7. **LD-7 · The quay families in MS III.** (a) **A secondary resident evacuation (8 of 12), producing
   E.** (b) The ceiling only, as the outline. **Recommend (a).**
8. **LD-8 · The adversary's end.** (a) **No man at the end** (D-MS1): the observer is a race in II and
   the last cell is found, not killed; the war ends on a stop. (b) Make the last cell's commander an
   `eliminate_hvt` secondary in III ("the remnant's commander", a job title). (c) A named Act IV villain
   (G-17: a screened name, a portrait, a `commander.json` entry). **Recommend (a)**; (b) is the
   cheapest way to honour GDD §11's "captured or killed" if the lead wants it.
9. **LD-9 · Author IV before G-MS1?** (a) **Yes, on `until` and the time limit** (§5.4 says what it does
   not enforce). (b) Wait for an escort deadline. **Recommend (a).**
10. **LD-10 · One base map or two.** (a) **One base map, four variants** (the house pattern; the Line is
    drawn on ground the player has walked three times). (b) A separate harbour base for III and IV.
    **Recommend (a).**
11. **LD-11 · The dozer.** (a) **On loan in I and III** (Conduct 87 gate; it razes and raises works).
    (b) `demo_squad` only (slower raze; the bait goes). **Recommend (a).**
12. **LD-12 · The Line's length.** (a) **`target_minutes` 6, `time_limit_s` 720** (the hour at 330 s).
    (b) 7 and 840, the hour at 390 s and a fourth probe. **Recommend (a).**

---

## 9. Risks

| # | risk | where | mitigation |
|---|---|---|---|
| R-1 | The withdrawal is brittle: one forward unit lost to an unmarked last cell fails the war's last mission | IV | LD-3 (b); the plan marks the last cell in III; Option B is the fallback |
| R-2 | A passive crowd is spooked across the Cut by enemy fire and counts itself in | II | the passive probe (§5.6 item 2); keep the mortar's targets away from the musters; move a muster |
| R-3 | The mortar in I outranges the band and reaches the quarters | I | it stands at (16,24): range 16 reaches x 32. Do not move it east |
| R-4 | The dozer's automatic branch levels the customs house in III (3) or a city-edge house in I (6) | I, III | intended bait, inside the ceilings; A-I-1 and A-III-1 keep every home at least 3 tiles from a raze zone |
| R-5 | The taken come under fire (D18) | IV | A-IV-3 and §5.6 item 3: zero downed across every seed, or the mission does not ship |
| R-6 | Income pays a passive player | I, II, III | no zone holds a start; `ZONE_PASSIVE_INCOME` 0 in every control; the income census test holds each zone and convoy to a wheeled route |
| R-7 | `until` lets a player keep units forward past the hour and still win | IV | the probes are the pressure before 330 s; G-MS1 is the fix |
| R-8 | Jurf Nadi has no design; MS I's ledger reads JN IV's R and I | I | MS I degrades into a harder mission on a sparse roster; re-read when Jurf Nadi's MDD lands |
| R-9 | Map visibility under 84% around the quay warehouses | III | the north quay is a flagged zone, not a fight zone; run `map_visibility.ts --draw` before authoring |
| R-10 | The ending reads as victory | IV | `aftermath` and `debrief` in the neutral register (PO-3 a); no line uses "won", "victory" or "peace" |
| R-11 | A real-world analogy leaks in (the line's colour, a real map, a real place) | IV, text | GH-1440 and transposition §1: the Line has no colour, no real name; the deny-list check (`dossier.md` §9) is run over every line before it ships |

---

## Appendix: census and reads, this session

```bash
# objective types the runtime runs, escort fields, evaluations
sed -n 806,808p packages/sim/src/mission.ts                 # SUPPORTED
sed -n 1360,1386p packages/sim/src/mission.ts               # escort zone / fail_after_losses / until checks
sed -n 3137,3160p packages/sim/src/mission.ts               # escort setup; protect-in-place with until (R7)
sed -n 5279,5296p packages/sim/src/mission.ts               # raze, seconds
sed -n 5321,5345p packages/sim/src/mission.ts               # escort evaluation, never latched
sed -n 5370,5371p packages/sim/src/mission.ts               # survive_until
sed -n 5385,5418p packages/sim/src/mission.ts               # capture, hold_for (cumulative), evacuate_before + group
sed -n 5580,5600p packages/sim/src/mission.ts               # civ.hostages_recovered: sum of completed counts
sed -n 4395,4450p packages/sim/src/mission.ts               # Conduct: razeExempt, civilians, ordnance near-miss in flagged zones
sed -n 25,60p packages/sim/src/civilians.ts; sed -n 237,301p packages/sim/src/civilians.ts   # shepherd 4 tiles, boarding, collect
# schema
python3 -c "import json;s=json.load(open('data/schemas/mission.schema.json'));print(s['properties']['town']['enum'])"
python3 -c "import json;s=json.load(open('data/schemas/map.schema.json'));print(s['properties']['terrain'])"
grep -n THEME_SYMBOLS packages/data/src/map.ts              # '~' is wetland only
# content
jq -r '.ledger.produces[]' data/missions/*.json | sort | uniq -c
jq -r '.objectives[].type' data/missions/*.json | sort | uniq -c
jq -c '.resources' data/missions/{umm_zeitoun_2_buildup,umm_zeitoun_4_clearance,qasr_liwan_2_foothold,qasr_liwan_3_buildup,bir_tarsha_4_clearance}.json
python3 -c "import json;d=json.load(open('data/structures.json'))['types'];[print(k,v.get('roe_penalty'),v.get('low_profile'),v.get('per_tile'),v.get('floors')) for k,v in d.items()]"
for u in data/units/kdf/*.json; do jq -r '"\(.id) \(.cost|tostring) \(.unlock|tostring)"' $u; done
grep -l construct data/units/kdf/*.json                     # demo_squad, dozer_d9
ls art/meshes art/meshes/vehicles art/meshes/buildings art/meshes/decor art/meshes/props art/meshes/civilians
ls assets/audio/ambience assets/ui
jq -c '.regions[]|{id,unlock}' data/campaign/world.json    # marj, sur, naharin: no Act IV region (G-14)
grep -rln escort tools/src/backtest/                         # plans/bir_tarsha_4.ts: G-16 closed
```

The real-name check: before this file is committed, run the deny-list of `dossier.md` §9 over it with
`grep -n -i -E` (the pattern is kept out of this file, because it is made of the names).
