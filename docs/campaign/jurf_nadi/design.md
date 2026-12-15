# Mission Design Document: Act IV · The Return · **Jurf Nadi**

**Date:** 2026-11-21 · **Author:** `campaign-designer` · **Status:** proposal, for the lead's
review before `narrative-designer` and any JSON. Nothing here is canon until the lead signs §9.
**Arc:** *The Long Ground*, town 3 of 4 new, the **first town of Act IV**. The lead approved the
arc on 15 Nov 2026 with L-1 to L-16 at their defaults. Qasr Liwan and Bir Tarsha are designed,
scripted and shipped (`data/missions/qasr_liwan_*.json`, `bir_tarsha_*.json`). This document
hardens the outline's four Jurf Nadi rows (`the_long_ground/arc-outline.md` §2 rows 12 to 15, §3
"Jurf Nadi").
**Written against:** branch `claude/long-ground-designs` on `origin/dev` at `d82c073e1`. I ran
the census and the code reads in this session; the commands are in the appendix.
**Reads:** `docs/campaign/README.md` (the contract), `storyline.md` (§0.1 including D18, §2.1,
§5), `the_long_ground/arc-outline.md`, `transposition.md`, `dossier.md` (beats cited by ID only:
P4-a to P4-e, I-1, D-1), `civilian-drama.md` (§1, §3, the E-list in §10.2), `GDD.md` §2, §4, §6,
§11, `economy/income-numbers.md`, the shipped Bir Tarsha and Qasr Liwan design documents for
layout and rigour, and the ten shipped Long Ground missions plus `beit_sahwan_4_subterranean`
(the musters) as data precedent.
**Downstream:** `narrative-designer` (§2 and every "story hooks" block), `level-scripter` (§3's
assertions, §5's enemy, triggers and twists, §7), `mission-author` (all of it; §3 is the map
spec), `playtest` (§5.8).

**Every distance, open-tile count and walk in §3 and §5 is a draft number.** A tile BFS
(8-connected, no corner-cutting, structures and `^` blocked, `b` closed to wheels) over the grids
below produced them, in a scratch script whose rules are restated in the appendix. `FlowField`
prices ground differently, so `level-scripter` re-measures and pins each one before any JSON.
**Every claim about the runtime was read this session** and is cited by file and line; anything
I did not read is marked UNREAD.

---

## 0. Decisions of record

| # | decision | source | consequence here |
|---|---|---|---|
| L-1 | Plot A, *The Long Ground*: Act IV is the return to the Marj, after Naharin | lead, 15 Nov 2026 | Jurf Nadi opens Act IV. Its first mission follows `wadi_halam_5_depot` |
| L-2 | The name **Jurf Nadi**; the town is "the camp quarter north of Beit Sahwan" | lead | no other proper noun is coined. Features have plain ids: the order road, the camp square, the main lane, the north lane, the orchard edge, the checkpoint, the fence hamlet, the complex |
| L-3 | Promotions at act boundaries; **Colonel through Act IV** | lead | Shai is a Colonel (5 stars) on entry and on exit. `commander.json` already makes him one after `wadi_halam_5_depot` (`ranks[2].until_mission`), so **no rank edit is this town's** |
| L-5 | Adversaries are job titles only | lead | two job titles: **the charge chief** (the town's thread, ends in III) and **the complex commander** (the remnant's commander at the last northern works, ends in IV). Neither speaks |
| L-6 | The ending is *The Line* (Mina Sahil IV); "Ari Actual" moves to Act IV's start | lead | JN I's `dispatch` carries the callsign (narrative work, §2). Wadi Halam V's `aftermath` is re-written by `narrative-designer`, not by this document |
| L-14 | The second pause (I-1) is told, not played | lead | JN IV's `aftermath` carries the ceasefire and the withdrawal; Mina Sahil I's `dispatch` carries its end |
| L-15 | Authoring order: QL, BT, KR IV, **JN**, MS | lead | this town is fourth to be authored |
| GH-1440 | Real equipment names allowed; real places, people, operations and faiths banned | lead, 15 Nov 2026 | `dozer_d9`, `mbt_lavi`, `yahalom_squad` by their shipped names |
| D9 | Static continuity: no line branches on the ledger | `storyline.md` §0.1 | the carries change who is visible, never what is said |
| D18 | Civilians in danger, adults only; three ways and no others; taken, fell, a number | lead, 18 Nov 2026 | this town uses **two** of the three: an enemy group leads civilians away on foot (JN I, `abduct`), and enemy fire aimed at soldiers may fall among civilians (JN II). **No placement in this town carries `fires_on_civilians`.** Every civilian placement is drawn `figures: "adults"` |
| D-1 (dossier) | the siege is not caused by the southern commander's death | outline §8 | the return is adjacent to Bir Tarsha V's hinge, never its consequence. No line says "because" |

### D-JN1: who the enemy is in Act IV

The front's villain (Nadir Sahim) was taken at Beit Sahwan IV; Bir Tarsha's block commander
walked north. GDD §11: *the front's adversary is present only through what he leaves, and he does
not speak.* Here, what he leaves is a doctrine come back to ground already taken once:

> **The camp quarter filled again.** A year after the brigade first held it, Jurf Nadi has the
> same belts on the same roads, houses rigged where families slept, cells that know every lane,
> and a workshop that makes the charges. The man who runs the charges is a **charge chief**
> nobody names. The last northern works, in the fence hamlet, are held by a **complex
> commander**. The atrocity that opens the town is a taking: in the first mission a cell leads a
> group of residents away down the north lane, and the player sees it happen and can stop it.

The cost, plainly: like Qasr Liwan and Bir Tarsha, this town has no named man. Its end is a
command block in a works yard and a commander who either falls there or walks to the fence.

### Deviations from the outline's four rows

The outline is approved; each change below stays inside its frame and is listed for the lead to
strike.

| row | outline | here | why |
|---|---|---|---|
| JN I | `locate jn_cells (count 4)` | `locate jn_cells` over **four single-unit placements sharing one tag**, no `count` | with a `target`, `locate` completes when **every** tagged unit is identified and ignores `count` (`packages/sim/src/mission.ts:5363-5366`). Four placements under one tag is the outline's "count 4" made true |
| JN I | residents walk out on one road | **plus** a taking: a cell leads six residents away at 120 s (`abduct`, GH-1438 E8) | GDD §11 and the agent contract want the adversary introduced by an atrocity in the opening mission; D18 permits exactly this form; the player can prevent it |
| JN II | economy y | economy y, **plus field works** (`kdf_outpost` 1, `kdf_aid_post` 1) | the foothold is about building a post under fire; an aid post lets the crossfire's wounded count (`counts_rescued`, E12) |
| JN III | economy n | **economy y** (purse and two income zones) | GH-1396's done-means asks the arc to use the economy on most missions; in a rigged-street clearance the purse is the honest alternative to the tank (§5.3) |
| JN IV | secondary `survive_until 300` | secondary **`eliminate_hvt jn_complex_commander`**; the clock is dropped | a bare `survive_until` is completed by the passive control and teaches nothing (README, the third-star paragraph); the act's adversary needs an end in the town's last mission (L-JN4) |
| JN IV | no civilian objective | **`no_collateral_above 10`** added as a primary | the fence hamlet is an inhabited, flagged zone, and the outline's own rule (§2, "civilians are always scored") requires a scored protection objective wherever one is flagged (L-JN5) |
| JN I | economy n | economy n, kept, with the reason stated (§5.6) | the arc gets economy on **three of four** missions (II, III, IV); the recon is the one that cannot honestly carry one |

---

## 1. Premise and plot options

### The premise

Naharin is closed. The brigade, now Shai's, is sent back to the Marj, to the ground it took in
the first month. North of Beit Sahwan the **camp quarter of Jurf Nadi** has filled again: a
dense block of low houses between the **order road** (the one road south, by which residents
leave under an evacuation order) and the **orchard edge** to the south-west, with a **camp
square** in its middle and, a short way north-east against the Kedem fence, the **fence hamlet**,
where the last northern routes run under a works yard the brigade calls the **complex**.

Four missions take it in ascending phase order, **recon → foothold → clearance →
subterranean** (phases 2, 3, 5, 6): find out how wrong a year-old picture is while the residents
walk out and a cell takes six of them; hold the checkpoint on the road south while the residents
come through it and some of the cells come with them; enter the square through rigged streets and
bring down the workshop that rigs them; and bring down the last routes and their command yard at
the fence, before a ceasefire takes the brigade back to a buffer.

The three plots below differ in **phase ladder**, **what the player decides**, and **how the
adversary ends**. Their names differ least.

### Option A: *"Three Quarters"* · recon → foothold → clearance → subterranean · **RECOMMENDED**

- **The outline's ladder.** Two base maps: `jurf_nadi` (the camp quarter, the order road, the
  orchard edge) carries I, II and III; `jurf_nadi_4` (the fence hamlet and the complex) carries
  IV. The transposition's "three quarters" are the camp, the orchard edge and the fence routes.
- **The town's decision is the same question asked four ways: where may force go?** I: what to
  look at, with residents walking and six being taken. II: hold the checkpoint or fetch the
  residents from inside the lanes. III: the short road through the rigged lane, which levels
  houses, or the long road round by the north lane. IV: routes at the fence or works in the
  yard, with the commander walking for the fence.
- **The adversary ends in two parts:** the charge chief in III (a race: he walks for the west
  exit when his crew breaks) and the complex commander in IV (the same race to the fence).
- **Recon carries five tags** forward from I (§5.7), into all three later missions.

### Option B: *"The Order Road"* · recon → foothold → **build-up** → subterranean

- **No clearance.** III becomes a build-up (*The Road Held*): the player holds the order road as
  an income zone while residents still in the quarter walk out, buys the force for IV, and the
  workshop raze moves into IV's yard. Phases ascend 2, 3, 4, 6.
- **The decision changes:** restraint by distance, not by entry. The player never walks the
  rigged lane; the bait is a field of belts along the road that a careless convoy sets off.
- **The adversary ends once**, in IV, with the workshop and the complex in one yard.
- **The cost:** P4-c, the rigged streets, is told and not played, and IV carries three
  failable works primaries. The outline's `jn_workshop` row is gone.

### Option C: *"The Chief's Town"* · the same ladder, the adversary is a primary

- The charge chief is located in I (a carrying secondary instead of the crew), present in II (he
  rigs the checkpoint road; a `group_fired` trigger on his belt team cues him), and in III
  **`eliminate_hvt jn_charge_chief` is a primary** that fails if he reaches the west exit
  (`eliminate_hvt` fails on a `remove`d target, `mission.ts:5348-5361`).
- **The decision changes:** III is a chase through inhabited ground on a clock the player does
  not see, and the workshop becomes a secondary.
- **The cost:** a hunt for a man through homes is the exact pressure to break Conduct the
  villain rule asks for, and the hardest to keep honest; a failed chase loses the mission on a
  fact the player may not have seen coming.

### Recommendation

**Option A.** It is the outline's shape, it keeps every beat P4-a to P4-e played, and it gives the
four missions four different decisions on one theme. Option B is the fallback if `playtest`
cannot make a rigged-lane clearance both winnable and honest (the risk in §8, R-3). Option C is
listed for the lead because it is the strongest villain line; I recommend against it.

### Killing my own favourite

My favourite is the taking in JN I. Without it the town still works: JN I becomes the
deadline-taking B form (whoever has not reached the road by 300 s is taken by a silent `remove`,
the shipped Beit Sahwan IV pattern), the adversary is introduced by the belts alone, and the
first shipped `abduct` waits for another mission. What the town loses is a player who *saw* the
enemy do something and could stop it, which is the reason the restraint that follows means
anything. So it stays, with the B form as its stated fallback (L-JN3).

---

## 2. Place in the global storyline

| | |
|---|---|
| **Act** | IV, the return · the Marj Strip · Ashwar Front · *proximity, again*. Town 1 of 2 (Jurf Nadi, then Mina Sahil) |
| **Where it sits** | after `wadi_halam_5_depot`. The outline's real phase 4 (P4-a to P4-e), with I-1 told in IV's `aftermath` |
| **Shai's rank on entry** | **Colonel**, 5 stars (`data/campaign/commander.json`, the fourth `ranks` entry has no `until_mission`) |
| **Shai's rank on exit** | **Colonel.** Nothing moves in the town (L-3) |
| **The callsign** | "Ari Actual" is given at the start of the act: JN I's `dispatch` (PO-3 a, L-6). Shai is not promoted here; he is handed the brigade, and the callsign says so |
| **Idit's intel thread** | **I:** her picture of the quarter is a year old; the mission is to learn how wrong it is, and every cell she finds is one she can name later. **II:** she warns that cells will come through the checkpoint with the residents, and they do. **III:** the crew she found in I is the crew at the workshop; the belts she saw are the belts at the doors. **IV:** the watch post she saw from the north edge in I is the one over the yard road; the routes are the last of the northern ones, and she cannot map them from outside |
| **The adversary's atrocity** | **JN I:** a cell leads six residents away down the north lane toward the west exit, at 120 s, unless the player reaches them (D18, "led away on foot"). Told after only as "taken" and a number |
| **The adversary's presence** | **I** belts on the roads, four cells, a crew in the square, a taking. **II** the orchard edge's harassment, a belt at the checkpoint's mouth, and cells walking out among the residents. **III** the rigged lane, the workshop, the charge chief. **IV** the complex, the routes that vent behind the escort, the lee of the hamlet, the commander |
| **His end** | the charge chief: `eliminate_hvt jn_charge_chief`, III secondary (he walks for the west exit at 40% losses). The complex commander: `eliminate_hvt jn_complex_commander`, IV secondary (he walks for the fence at 40% losses). The primaries end the town: the workshop razed (III), the routes and the yard down (IV) |
| **Ledger in** | `roster.surviving_units` (Wadi Halam V's survivors: the roster is cumulative and capped at 150, CLAUDE.md "Known scaling debts") and `intel.marked_positions` (a union over the whole campaign, `mission.ts:5619-5624`) |
| **Ledger out** | R M C X from all four. **I** from I and IV. **E** (`civ.settlements_evacuated`) from I and II. **No H**: nobody in this town is one of the taken of First Light, so no `hostages: true` objective and no `hostages_place` |
| **What Mina Sahil inherits** | a roster that has fought a rigged town; Conduct across four inhabited missions; one story fact: the ceasefire came and went (I-1, told) |

---

## 3. Map overview

**Two base maps and two variants, all MISSING** (§6.3). Each is 48 × 48, `terrain: "arid"`,
with **no `elevation` key** (flat). The gates are `pnpm validate:data`, `map_visibility.test.ts`
(the 84% floor, README "Maps keep the fight visible") and `map_distinctness.test.ts`.

| map id | mission | base | differs from its base by |
|---|---|---|---|
| `jurf_nadi` | JN I | is the camp-quarter base | nothing: the base as drawn in §3.1 |
| `jurf_nadi_2` | JN II | camp quarter | the orchard edge gets two `F` firing positions (rows 38 to 39 and 41 to 42) |
| `jurf_nadi_3` | JN III | camp quarter | the square's north half becomes the workshop: two `X`, one `F`, one `P` (rows 7 to 10); sandbags by `structures[]` |
| `jurf_nadi_4` | JN IV | is the fence-hamlet base | §3.4 |

**Distinctness.** I, II and III share one ground on purpose, so the three need a
`NAMED_EXCEPTIONS` entry in `tools/src/map_distinctness.ts` (the lead's ruling of 17 Nov 2026 on
PR 1569 made that list; Bir Tarsha I to III is its first entry). That is a lead decision
(L-JN8). The cross-town gate (35% feature identity against every other town) is unmeasured for a
regular block grid like this one; `mission-author` measures it before JSON (R-6).

**Biome.** The Marj maps are the coastal plain on the `arid` bundle (`levant-terrain` skill,
`references/game-mapping.md`, which matches the Marj theme to a coastal-plain profile). The town is grey
concrete-block, flat-roofed and low, as the skill's mistakes list asks ("most new building is
grey concrete block"). The orchard edge uses the `o` symbol (olive grove, cover 1), which the
shipped Bir Tarsha maps already draw; it is not the `grove: olive` theme field that the lead's
7 Sep no-olives ruling governs. No palette change, no new scatter.

### Why flat

The decisions in this town are Conduct, a lane and a road, not ground (the Bir Tarsha argument,
`bir_tarsha/design.md` §3). The houses are the dead ground. `b` appears only on `jurf_nadi_4`, as
two small boulder fields that keep the dozer off two short-cuts.

### 3.1 The camp-quarter base, `jurf_nadi` (draft)

North is up; x runs east, y south. `r` road, `h` house (2 × 2), `s` shanty (1 × 1), `o` grove,
`n` knoll, `1` and `2` cover.

```
    000000000011111111112222222222333333333344444444
    012345678901234567890123456789012345678901234567
00  ...hh..hh..hh..hh..hh..hh.....rr................
01  ...hh..hh..hh..hh..hh..hh.....rr................
02  ..............................rr................
03  ..............................rr................
04  ..............................rr................
05  rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr................
06  ..............................rr..1.............
07  ..............................rr................
08  ..hh.hh..................hh...rr....hh..hh......
09  ..hh.hh..................hh...rr....hh..hh......
10  ..............................rr............nn..
11  ..hh.hh..................hh...rr............n...
12  ..hh.hh..................hh...rr....1...........
13  ..............................rr................
14  ..hh.hh.......1.....1....hh...rr................
15  ..hh.hh..................hh...rr................
16  .................2............rr................
17  ..............................rr................
18  ..............................rr........2.......
19  ...hh....hh....hh....hh...hh..rr................
20  ...hh....hh....hh....hh...hh..rr................
21  ..rrrrrrrrrrrrrrrrrrrrrrrrrrrrrr................
22  ..rrrrrrrrrrrrrrrrrrrrrrrrrrrrrr................
23  ......hh....hh....hh....hh....rr................
24  ......hh....hh....hh....hh....rr................
25  ..............................rr.....1..........
26  ..hh.hh.hh.hh.hh.hh.hh...hh...rr................
27  ..hh.hh.hh.hh.hh.hh.hhs..hh...rr................
28  ..............................rr................
29  ..hh.hh.hh.hh.hh.hh.hh...hh...rr................
30  ..hh.hh.hh.hh.hh.hh.hhs..hh...rr..........1.....
31  ..............................rr................
32  ..hh.hh.hh.hh.hh.hh.hh........rr................
33  ..hh.hh.hh.hh.hh.hh.hh........rr................
34  ..............................rr................
35  rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr
36  rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr
37  ..............................rr................
38  .....oo.oo.o..oo.oo.o.........rr................
39  ....oo.oo.oo..o.oo.oo.........rr................
40  ....o.oo.oo.oo.oo.oo..........rr...2............
41  .....oo.oo.oo.oo..o.o.........rr................
42  ....oo.oo.oo.oo....oo.........rr................
43  ....o.oo.oo.oo.oo.oo..........rr................
44  .....oo.oo.oo.oo.oo.o.........rr........1.......
45  ..............................rr................
46  ..............................rr................
47  ..............................rr................
```

49 houses, 2 shanties, 2,094 foot-reachable tiles (all of them wheel-reachable: no `b` on the
base).

### 3.2 The shape

- **The order road (x 30 to 31, the full height).** The one road south. Residents leave by it;
  the checkpoint sits where it crosses the ring. No house stands within 2 tiles of its east lane
  (x 31) anywhere; the west lane (x 30) passes within 2 tiles of nothing either after the draft's
  two roadside shanties were cut (BFS script, appendix).
- **The north lane (row 5).** One tile wide, from the order road west to the map edge. The
  houses north of it stand on rows 0 to 1, so the lane's centre line is 3.5 tiles from every
  house: **the safe road**, long.
- **The camp square (x 11 to 24, rows 6 to 18).** Open, three cover tiles. Its north half is
  where the workshop stands in III.
- **The main lane (rows 21 to 22, x 2 to 29).** Two tiles wide and fronted on both sides by
  **lane-front houses** (row 19 to 20 north, row 23 to 24 south). Every tile of row 21 and 27
  of the 28 tiles of row 22 lie within 2 tiles of a house (BFS script): **the short road**, and in
  III the rigged one.
- **The blocks.** A west block (x 2 to 6, rows 8 to 15), an east block (x 25 to 26, rows 8 to
  15), and the south blocks (rows 26 to 33), all on one-tile lanes.
- **The ring road (rows 35 to 36).** The ring around the quarter, from the west edge to the east.
  Waves enter along it from `ring_west`.
- **The orchard edge (x 4 to 20, rows 38 to 44).** Groves, the enemy's harassment ground in II.
- **The east ground (x 32 to 47).** Open, two houses at (36,8) and (40,8), a knoll at (44,10).
  The brigade's side.

### 3.3 The variants, as the rows that change

**`jurf_nadi_2` (JN II): rows 38 to 42.**
```
38-39  (12,38) becomes a 2x2 `F` (the west firing position; the tiles are `.` on the base)
41-42  (16,41) becomes a 2x2 `F` (the south firing position)
```
`F` is `militia_firing_position`, owner 1 by type (`data/structures.json`), so the grid is the
right home. The camp and the field-work sites come through `structures[]` and `field_works`.

**`jurf_nadi_3` (JN III): rows 7 to 10, the workshop.**
```
07-08  (13,7) becomes a 2x2 `X`; (19,7) becomes a 2x2 `X`   (militia_weapons_workshop, owner 1 by type)
08-09  (16,8) becomes a 2x2 `F`                              (the crew's firing position)
10     (21,10) becomes `P`                                    (militia_observation_post)
```
Four `sandbag_wall` tiles at (13,10), (14,10), (19,10), (20,10) are placed in III's
`structures[]` with `owner: 1`: `sandbag_wall` is neutral by type, and the arc rule (outline
§4.2) is that every work in a raze zone reads as the enemy's.

### 3.4 The fence-hamlet base, `jurf_nadi_4` (draft)

North is up. The Kedem fence (`f`) is column 46, with Kedem's side beyond; the fence track (`r`)
runs x 43 to 44 down the whole map; the **hamlet** is rows 4 to 13, x 4 to 17, flagged; the
**complex** is rows 14 to 23, x 25 to 36; the routes' **mouths** lie on x 40 between the complex
and the track. The yard road (x 23 to 24) brings the brigade up from the south edge.

```
    000000000011111111112222222222333333333344444444
    012345678901234567890123456789012345678901234567
00  ...........................................rr.f.
01  ...........................................rr.f.
02  ...........................................rr.f.
03  ...........................................rr.f.
04  ....hh..hh..hh..hh.........................rr.f.
05  ....hh..hh..hh..hh.........................rr.f.
06  ...........................................rr.f.
07  ...........................................rr.f.
08  ....hh..hh..hh..hh............2............rr.f.
09  ....hh..hh..hh..hh.........................rr.f.
10  ....................................1......rr.f.
11  ...........................................rr.f.
12  ......hh..s.hh.............................rr.f.
13  ......hh....hh.s...........................rr.f.
14  ..............................###..........rr.f.
15  .........................FF...###FF........rr.f.
16  .........................FF......FF........rr.f.
17  ............................XX.............rr.f.
18  ............................XX......P......rr.f.
19  ...o...o...o....................XX.........rr.f.
20  ....................1.....P.....XX.........rr.f.
21  .....o...o...................FF............rr.f.
22  .............................FF............rr.f.
23  ...o...o...o.............HHHH....HHHH......rr.f.
24  ...........................................rr.f.
25  ...........................................rr.f.
26  .......................rr..................rr.f.
27  .......................rr..................rr.f.
28  .......................rr.............2....rr.f.
29  .....................1.rr..................rr.f.
30  ........bbbbb..........rr.2................rr.f.
31  ........bbbbb..........rr..................rr.f.
32  ........bbbbb..........rr...1..............rr.f.
33  .......................rr..................rr.f.
34  .......................rr.........1........rr.f.
35  .......................rr..................rr.f.
36  .......................rr..................rr.f.
37  .......................rr..................rr.f.
38  .......................rr..................rr.f.
39  .......................rr..................rr.f.
40  .......................rr...........bbbb...rr.f.
41  .......................rr...........bbbb...rr.f.
42  .......................rr..................rr.f.
43  .......................rr..................rr.f.
44  .......................rr..................rr.f.
45  .......................rr..................rr.f.
46  rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrf.
47  ...........................................rr.f.
```

**The `#` and `H` tiles are drawn for reading and are authored in IV's `structures[]`, not the
grid** (the grid keeps `.` there): `concrete` and `hesco` are neutral by type, so the command
block (3 × 2 at (30,14)) and the eight hesco tiles (row 23, x 25 to 28 and x 33 to 36) are placed
with `owner: 1`, as Bir Tarsha IV placed its berms. `F`, `X` and `P` are owner 1 by type and stay in
the grid.

**What is in `complex_yard`** ([24,14,14,10], 104 open tiles, **16 structures**):

| symbol | what | count | at | note |
|---|---|---|---|---|
| `F` | `militia_firing_position` | 3 | (25,15) (33,15) (29,21) | garrison 3, owner 1 |
| `X` | `militia_weapons_workshop` | 2 | (28,17) (32,19) | owner 1 |
| `P` | `militia_observation_post` | 2 | (26,20) (36,18) | owner 1 |
| `#` | `concrete`, the command block | 1 | (30,14), 3 × 2 | `structures[]`, `owner: 1`; garrison 2 (the commander) |
| `H` | `hesco` | 8 tiles | row 23 | `structures[]`, `owner: 1`; `low_profile`, `per_tile`: one `demolish` order each |

**What is not in it.** No `h` or `s` within 2 tiles of the zone (BFS script: 0). The nearest home
is the shanty at (15,13), ten tiles west of the zone's edge.

### 3.5 Zones and markers, per map

Open counts are tiles neither blocked nor a structure footprint, on the drafts above.

| map | zone | rect [x,y,w,h] | open | used by |
|---|---|---|---|---|
| `jurf_nadi` | `camp_quarter` | [2,6,28,28] | 618 | I flagged |
| | `order_route` | [26,42,10,6] | 60 | I `evacuate_before` (the refuge) |
| | `west_exit` | [0,2,2,6] | 12 | I the takers' exit (`abduct` zone) |
| | `north_fringe` | [32,0,16,8] | 128 | I where `jn_fence_watch` stands |
| `jurf_nadi_2` | `checkpoint` | [27,32,8,7] | 56 | II `hold_for`, income 28 |
| | `south_refuge` | [26,42,10,6] | 60 | II `evacuate_before` |
| | `orchard_edge` | [10,37,11,8] | 80 (88 less the two `F`) | II secondary `capture`, income 20 |
| | `muster_yard` | [14,17,10,4] | 32 | II the infiltrators' trigger |
| | `camp_quarter` | [2,6,28,28] | 618 | II flagged |
| `jurf_nadi_3` | `camp_square` | [13,12,9,5] | 45 | III `capture`, income 20 |
| | `jn_workshop` | [13,7,9,4] | 19 (36 less 17 tiles of works) | III `raze` |
| | `north_lane` | [11,3,12,4] | 48 | III income 12 |
| | `main_lane` | [2,19,28,7] | 160 | III flagged (the lane-front houses) |
| | `west_exit` | [0,2,2,6] | 12 | III the charge chief's exit |
| | `camp_quarter` | [2,6,28,28] | 618 | III flagged |
| `jurf_nadi_4` | `complex_yard` | [24,14,14,10] | 104 | IV `raze` |
| | `fence_routes` | [38,4,5,36] | 180 | IV `collapse` (five mouths) |
| | `hamlet` | [2,2,18,14] | 210 | IV flagged |
| | `spoil_field` | [19,27,10,6] | 60 | IV income 20 |
| | `fence_track_s` | [42,36,4,6] | 24 | IV income 12 |
| | `fence_north` | [40,0,6,3] | 18 | IV the commander's exit |

**Markers.**
- `jurf_nadi` (I): `start` (44,44) · `muster_north` (33,12) · `muster_south` (33,26) · `order_point`
  (31,45) (the refuge, inside `order_route`) · `west_exit_point` (0,4) · `ring_west` (0,35).
- `jurf_nadi_2` (II): `start` (42,40) · `lane_muster` (19,18) · `south_point` (31,45) ·
  `checkpoint_point` (31,34) · `ring_west` (0,35) · `orchard_point` (15,40) · `orchard_rear` (2,41)
  · `lane_houses` (23,28).
- `jurf_nadi_3` (III): `start` (42,40) · `square_point` (17,14) · `ring_west` (0,35) ·
  `north_entry` (10,3) · `west_exit_point` (0,4).
- `jurf_nadi_4` (IV): `start` (24,44) · `complex_point` (30,24) · `spoil_point` (26,30) ·
  `fence_north_point` (44,1) · `wounded_evac` (21,45) (side 0's evac point, the shipped marker name,
  CLAUDE.md "Wounds and rescue").

### 3.6 Tunnels (IV only, drafts)

All five are `pre_dug` (the route starts excavated and vented; `map.schema.json` `tunnels`), so no
`digs` placement is needed and none is left half-dug when the `collapse` snapshot is taken (whether
`collapse` counts an unfinished route is UNREAD, so the design avoids the question). A route counts
for `collapse` by its **mouth** (`mission.schema.json`, `objectives.type`): every mouth is in
`fence_routes`.

| route | mouth | waypoint | vent | vent's nearest home | stock (`in_tunnel`) |
|---|---|---|---|---|---|
| `jn4_a` | (40,6) | (30,6) | (20,6) | 3.2 tiles (the hamlet's east houses) | `militia_cell` 1, `rpg_team` 1 |
| `jn4_b` | (40,13) | (30,12) | (21,12) | 5.0 | `militia_cell` 1 |
| `jn4_c` | (40,21) | (38,25) | (30,26) | 19.8 | `militia_cell` 1 |
| `jn4_d` | (40,29) | (32,31) | (26,33) | 22.8 | `militia_cell` 1 |
| `jn4_e` | (40,36) | (37,38) | (33,40) | 32.4 | none (the decoy: an empty route still counts) |

Two vents open in the hamlet's dead ground, three and five tiles from its houses: a crew that
surfaces there is the Conduct pressure (§5.4). Nothing in the ledger can pre-reveal a route
(CLAUDE.md "Known scaling debts": `intel.marked_positions` cannot pre-reveal a tunnel route), so
JN I's recon cannot map IV's routes; it can only see the watch post over IV's road (§5.7).

### 3.7 Chokepoints, dead ground, protected structures

- **The checkpoint (x 27 to 34, rows 32 to 38).** The order road crossing the ring. Everything in
  II is decided here.
- **The main lane (rows 21 to 22).** Two tiles wide between house fronts. Any demolisher that
  halts on it is within 2 tiles of a house (§5.3).
- **The north lane (row 5).** One tile wide, 3.5 tiles from the houses at its centre. The long
  way round in III.
- **The gaps between the lane-front houses** (x 5 to 8, 11 to 14, 17 to 20, 23 to 25 on rows 19
  to 20). The square's only southern doors; each lies within 2 tiles of two houses.
- **Dead ground.** The houses of the blocks hide their own lanes; the hamlet's lee (rows 14 to 16,
  x 18 to 22 on `jurf_nadi_4`) is out of sight of the yard road.
- **Protected.** No `m`, `k` or `C` on any of the four maps. Homes are `h` (`roe_penalty` 6) and
  `s` (2) (`data/structures.json`, read this session).

### 3.8 Assertions for a new `tools/src/jurf_nadi_doctrine.test.ts`

For `mission-author`, in the style of `bir_tarsha_doctrine.test.ts`:
1. On `jurf_nadi_3`, no `h` or `s` tile within 2 tiles of any tile of `jn_workshop`; on
   `jurf_nadi_4`, the same for `complex_yard`.
2. Every structure in `jn_workshop` and `complex_yard` (grid and `structures[]`) has `roe_penalty`
   below `PROTECTED_ROE` and owner 1, and every `low_profile` one is covered by `by_order: true`.
3. No house tile within 2 tiles of the centre line of row 5 (the north lane) from x 0 to 29.
4. Every muster marker lies outside every `evacuate_before` zone of its mission (E13 rule a,
   `tools/validate_muster.mjs`), and no starting placement lies within 4.5 tiles of a civilian body
   or a muster after the start layout (rule b, `tools/validate_force_to_gate.mjs`).
5. On `jurf_nadi`, no `jn_cells` placement, no belt and no crew within 17 tiles of `start` (so the
   sniper's 16-tile sight cannot complete the `locate` from the start line; `sniper_team.json`
   `sight_tiles` 16).
6. Every mouth of IV's five routes lies in `fence_routes`.
7. Every zone in §3.5 has at least its open count.

---

## 4. Mission ladder

All four are `town: "jurf_nadi"` (a schema edit, G-10), `faction: ashwar`, ROE on, `start_layout:
"assembly"` with a `start_front` (validate:data requires both on every shipped mission,
`mission.schema.json` `start_layout`). Phases ascend 2, 3, 5, 6.

| # | id · name | phase | target_min | time_limit_s | primaries (type · target) | secondaries | requires | produces | economy |
|---|---|---|---|---|---|---|---|---|---|
| 12 | `jurf_nadi_1_recon` · *Ground Taken Twice* | recon | 6 | 720 | `locate` · `jn_cells` (four placements); **`evacuate_before` · `order_route` (14 of 30, 300 s)** | `locate` · `jn_rigging_crew` (**carries** → III); `evacuate_before` · `order_route`, group `north_families`, 4, 300 s | R | R M C X I E | **n** (§5.6) |
| 13 | `jurf_nadi_2_foothold` · *The Checkpoint* | foothold | 7 | 840 | `hold_for` · `checkpoint` 240; **`evacuate_before` · `south_refuge` (14 of 24, 300 s, `counts_rescued`)** | `capture` · `orchard_edge` 15 | R I | R M C X E | **y**: 400 + 120/min; zones 28 + 20; field works |
| 14 | `jurf_nadi_3_clearance` · *Rigged Streets* | clearance | 7 | 840 | `capture` · `camp_square` 20; **`raze` · `jn_workshop` 330 (`by_order`)**; **`no_collateral_above` 10** | `eliminate_hvt` · `jn_charge_chief` | R I | R M C X | **y**: 400 + 80/min; zones 20 + 12 |
| 15 | `jurf_nadi_4_subterranean` · *The Complex* | subterranean | 7 | 840 | **`collapse` · `fence_routes` 360**; **`raze` · `complex_yard` 360 (`by_order`)**; **`no_collateral_above` 10** | `eliminate_hvt` · `jn_complex_commander` | R I | R M C X I | **y**: 500 + 90/min; zones 20 + 12 |

The **failable primary** is in bold. Every passive control loses on one of them (§5).
`time_limit_s` is exactly twice `target_minutes` on all four (the floor, README rule 7). Deadline
clearance (validate:data, `tools/validate_time_limit.mjs`, 60 s over every primary deadline): I 720
− 300 = **420 s**; II 840 − 300 = **540 s**; III 840 − 330 = **510 s**; IV 840 − 360 = **480 s**.
`playtest` adds its own bar: 120 s and 20% over the slowest of 30 winning seeds; a slowest win of
600 s on a 7-minute mission still clears 840 (600 × 1.2 = 720; 600 + 120 = 720). Bir Tarsha II went to
900 s after its playtest (`bir_tarsha_2_foothold.json`, GH-1438); the same may happen to II here,
and the design does not pre-empt it (L-JN10).

Keys: R `roster.surviving_units`, M `roe.mission_ratings`, C `campaign.completed_missions`, X
`campaign.mission_results`, I `intel.marked_positions`, E `civ.settlements_evacuated`. All six are
produced by shipped missions today (`jq -r '.ledger.produces[]' data/missions/*.json | sort -u`, run
this session); this town declares none new and produces no H. A mission that does not produce I
leaves the campaign's I as it was: Bir Tarsha III produces none and Bir Tarsha IV reads Bir Tarsha I's
`bt_works_crew` through it (shipped). That is what lets III and IV here read I's tags through II and
III.

---

## 5. Per mission

Unit counts are drafts; `playtest` sets them. Every unit named resolves to `data/units/kdf/` or
`data/units/enemy/` (§6.1). "Tag" is a placement's `tag`; "group" its `group`. Unlock gates are read
from each unit's JSON this session; `starting_force` ignores them and fields a gated unit **on loan**
(README; CLAUDE.md L-1).

### 5.1 JN I: `jurf_nadi_1_recon` · *Ground Taken Twice* · recon · 6 min · dawn

**Premise.** The brigade comes back to a quarter it held a year ago. Idit's picture is old. The
order is in force and residents are leaving by the order road. The mission is to find four cells,
get the residents out, and, while doing it, watch a cell take six people away down the north lane
unless someone reaches them first.

**Player starting state.** `map.player_start` (44,44), `start_front: "N"`. No `resources` block
(§5.6); Intel accrues as it always does (8 per enemy first identified, 40 per objective, README) and
buys fire support at the shipped prices (smoke 100, mortar 120, sweep 150, strike 250).

| unit | count | from | gate | note |
|---|---|---|---|---|
| `recon_zikit` | 1 | issued | price (credits) | `mark_target`, sight 14, thermal |
| `sniper_team` | 1 | issued | Conduct 80 | sight 16, `amr` 15 tiles: the interception weapon |
| `ugv_recon_dog` | 1 | issued | price | sight 12; a ground unit, so by `civilians.ts:37-39` ("a GROUND player unit") it can walk families out; whether its `drone` role is excluded anywhere is UNREAD |
| `inf_squad` | 2 | `from_ledger` | open | the shepherds |
| `inf_medic_squad` | 1 | issued | price | the crossfire's wounded |
| `jeep_shoded` | 1 | issued | open | 2.9 t/s: the only way to reach the north lane before 120 s with a shepherd aboard |

No drone is issued, deliberately: a `recon_drone` (sight 16, airborne) answers the `locate` for the
player and cannot walk anyone out. The decision is what six ground teams look at.

**Civilians.** 30, `figures: "adults"`, `civilians.refuge: "order_point"` (31,45), inside
`order_route`.

| group | count | placed at | t=2 trigger | note |
|---|---|---|---|---|
| `lane_families` | 12 | (27.5,10.5), 3 × 4 | `withdraw_to muster_north` (33,12) | 32 tiles' walk from the start; 33 from the muster to the refuge |
| `south_families` | 12 | (27.5,24.5), 3 × 4 | `withdraw_to muster_south` (33,26) | 18 tiles from the start; 19 from the muster to the refuge |
| `north_families` | 6 | (24.5,2.5), 3 × 2 | none: they shelter by the takers | the taking at 120 s |

E13 clearances (draft): nearest civilian body to the start, `south_families`, about 22 tiles; nearest
muster, `muster_south`, 21.8. The assembly layout moves a body up to 11 tiles
(`tools/validate_force_to_gate.mjs` header), so the force must not be laid toward the muster by more
than 17 tiles: `start_front: "N"` keeps the front rank on x 44.

**Enemy.**

| tag / group | unit | at | stance | note |
|---|---|---|---|---|
| `jn_cells` | `militia_cell` ×1 | (7.5,13.5) | `hold_position` | west block; 40 tiles' walk |
| `jn_cells` | `militia_cell` ×1 | (17.5,12.5) | `hold_position` | the square |
| `jn_cells` | `militia_cell` ×1 | (13.5,28.5) | `hold_position` | south block |
| `jn_cells` | `militia_cell` ×1 | (23.5,31.5) | `patrol` [(23.5,31.5),(23.5,28.5)] | the nearest, 21 tiles' walk, 24.7 straight: outside the sniper's 16 from the start |
| `jn_rigging_crew`, group `crew` | `militia_cell` ×1, `charge_squad` ×1 | (16.5,9.5), (19.5,9.5) | `hold_position` | the square's north half, the future workshop; **the carrying secondary** |
| `jn_belt_road` | `charge_squad` ×1 | (31.5,19.5) | `ambush(3)` | on the order road between the two musters |
| `jn_belt_lane` | `charge_squad` ×1 | (20.5,21.5) | `ambush(3)` | on the main lane |
| `jn_fence_watch` | `atgm_cell` ×1 | (41.5,2.5) | `hold_position` | in `north_fringe`, the road to the fence hamlet; read by IV |
| group `jn_takers` | `militia_cell` ×2 | (22.5,3.5) | `hold_position` | within 6 tiles of every `north_families` body (the `abduct` start-gap rule, `tools/validate_abduct.mjs` rule 4) |

13 enemy bodies. No waves: a recon is the enemy at rest.

**Triggers.**
- `timer_s(2)` × 2 → `withdraw_to` for `lane_families` and `south_families` (the musters; labels in
  the Beit Sahwan IV register, "Families are gathering on the road").
- `timer_s(120)` → **`abduct`** `{ group: "jn_takers", captives: "north_families", to:
  "west_exit_point", zone: "west_exit" }`, label "They are taking people down the north lane". The walk
  is 24 tiles (BFS); the escort paces to its slowest captive (`validate_abduct.mjs` rule 4,
  `abduct-pace.test.ts`), so about 30 to 40 s. A captive is let go when the escort is dead, down or
  more than six tiles off, and freed for good when a KDF ground soldier comes within four tiles
  (`mission.schema.json` `triggers.do.captives`). A captive standing in `west_exit` with a living
  escort is taken.
- `first_contact` → `commit crew` → `muster_north`. A rushed recon that starts a fight in the
  square pulls the crew onto the road the residents walk (and out of the square, so it may not be
  identified in place; it still counts if seen anywhere).

**Objectives.**

| id | type | target | numbers | primary | note |
|---|---|---|---|---|---|
| `find_the_cells` | `locate` | `jn_cells` | all four bodies | yes | cannot fail; a passive force identifies none of them |
| `residents_out` | `evacuate_before` | `order_route` | 14, 300 s | **yes, failable** | unscoped: any resident counts, the freed six included. Share 14 / 30 = 47% (civilian-drama §3.2 rule 3: ≤ 60%) |
| `the_north_families` | `evacuate_before` | `order_route` | group `north_families`, 4, 300 s | no | the taking's score; a secondary, so a lost interception costs a star, not the mission |
| `find_the_crew` | `locate` | `jn_rigging_crew` | both bodies | no, **`carries: true`** | read by III (§5.7) |

**Conduct.** `roe.flagged_zones: ["camp_quarter"]`, `fail_below` 55, default penalties
(`mission.schema.json` `roe`: civilian 8, flagged impact 5). No ceiling: the recon has a failable
civilian primary already, and the outline gives it none.

**The decision.** Six teams, three demands, one clock.
- **The look.** Four cells spread over 600 tiles of houses, one of them 40 tiles away. The sniper and
  the Zikit find them; each identification is also 8 Intel.
- **The road.** The residents will not move until a soldier is within 4 tiles of their muster, and
  the north muster is 32 tiles up the road past `jn_belt_road`. A belt seen first is a belt that does
  not spring.
- **The taking.** At 120 s the takers walk six people west. The jeep can put a squad on the north
  lane by about 60 s if it leaves at once. The sniper can drop the escort from 15 tiles, but a round
  that misses lands among the six (Conduct 8 a person; enemy-caused harm costs no Conduct,
  `mission.ts:4050-4056` per `civilian-drama.md` §1.2). Reaching them on foot is slower and safe.

**What each choice costs.** Going north first costs the south muster's walk (and the clock); going
south first costs the six; looking first costs both, and is the only way the belts and the crew carry.

**Passive-player loss.** Nobody reaches a muster, so `residents_out` **fails at 300 s**. The six are
taken at about 160 s. No `jn_cells` body is within 17 tiles of the start (assertion 5), so the
`locate` never completes. No enemy fires on a passive force (none is within its weapons' reach of
the start), so no resident is frightened into walking by fire landing close (`civilians.ts:140-145`).
`playtest`'s passive probe checks that.

**Time arithmetic (estimate).** Start to `muster_south` 18 tiles, about 20 s on foot; the families
walk 19 tiles, about 24 s at 0.8 t/s. Start to `muster_north` 32 tiles (35 s), then 33 tiles out (41 s).
One squad can open both musters by about 90 s; 24 residents are home by about 150 s unopposed, and the
belt is the risk. The 300 s clock leaves 150 s for the look.

**Twist candidates.**
- **T-JN1a "They come back for the north muster."** At `casualties_pct(25)`, a `spawn` of one
  `militia_cell` at the north lane commits on `muster_north`. *Expressible today.*
- **T-JN1b "The patrol walks into the taking."** The fourth cell's patrol is moved to the north lane,
  so the interception meets it. *Expressible today.*
- **T-JN1c "The six are walked to the orchard instead."** The `abduct` zone is the orchard's west
  edge: a longer walk that crosses the ring road where the player's force stands. *Expressible today*;
  validate the walk against `order_route` (rule 5's warning).

**Story hooks.** "Ari Actual" in the `dispatch` (L-6). Idit's year-old picture: she names four cells
and does not know where they are. Shai's beat: the order is in force, and the brigade's job is the road
before the cells. The taking is told afterward only as a number taken or a number brought back (D18,
`storyline.md` §2.4 rule 7).

**Playtest plan sketch.** Jeep and one squad to the north lane by 60 s, sniper to (30,8) on the east
side of the road (sees the square), second squad to `muster_south` at once, Zikit down the main lane's
east end, the UGV west along row 28. Win: the six held, 22 or more residents home, the four cells seen.

### 5.2 JN II: `jurf_nadi_2_foothold` · *The Checkpoint* · foothold · 7 min · day · **economy**

**Premise.** The ring closes. The checkpoint on the road south is the brigade's, and the residents
still in the quarter come through it. So, Idit warns, might the cells. The orchard edge harasses it
the whole time.

**Player starting state.** `map.player_start` (42,40), `start_front: "W"`.
- `structures[]`: one `camp` at (42,43), 2 × 2.
- `resources`: `logistics_start` 400, `logistics_rate_per_min` 120, `income_zones`:
  `checkpoint` 28, `orchard_edge` 20 (a full hold 48: 40% of the foothold anchor of 120,
  `GDD.md` §3 "Economy anchors", `income-numbers.md`).
- `field_works`: `kdf_outpost` 1 (350), `kdf_aid_post` 1 (200). The construct carrier is the
  `demo_squad` (`validate_works.mjs` requires one; `data/structures.json` `buildable`).

| unit | count | from | gate |
|---|---|---|---|
| `inf_squad` | 3 | `from_ledger` | open |
| `at_team` | 1 | `from_ledger` | open |
| `mortar_team` | 1 | `from_ledger` | open |
| `mbt_lavi` | 1 | issued | Conduct 90 (on loan) |
| `demo_squad` | 1 | issued | Conduct 77 (on loan) |
| `inf_medic_squad` | 1 | issued | price |
| `sniper_team` | 1 | issued | Conduct 80 |

**What to spend Logistics on (the briefing says it).**
- **The post.** A `kdf_outpost` on the checkpoint's **east** side (garrison 3): the hold is held by
  three men under cover instead of a squad in the open. 350, 30 s to raise. Not on the north-west
  corner: a demolisher that halts within 2 tiles of the house at (25,29) levels it on its own
  initiative (`sim.ts:12316-12352`, the automatic branch skips protected, low-profile, own-camp and
  own-works structures only).
- **The aid post.** A `kdf_aid_post` (200, 25 s) south of the checkpoint. With `counts_rescued:
  true` on the evacuation, a resident who falls in the crossfire, is carried in and discharged
  counts as brought out (`mission.schema.json` `counts_rescued`, E12). That is the one purchase that
  turns a mistake back into the count.
- **The second force.** The ungated menu: `inf_squad` 292, `at_team` 236, `mortar_team` 209,
  `jeep_shoded` 317, `apc_eitan` 520 (unit JSON `cost.logistics`). The waves along the ring are a
  `technical` and two `moto_rpg`: an `at_team` and a jeep answer them. The lanes want squads.
- **The arithmetic.** 400 to start and 120 a minute is 640 by 120 s and 880 by 240 s before income:
  the post and one squad, or the aid post and two squads, not all three.

**Civilians.** 24, `figures: "adults"`, `civilians.refuge: "south_point"` (31,45) in
`south_refuge`. Four groups of 6 (3 × 2) on the main lane at (4.5,21.25), (10.5,21.25),
(16.5,21.25) and (22.5,21.25), each with a `timer_s(2)` `withdraw_to lane_muster` (19,18). The muster
is 16 tiles from the checkpoint, so holding the checkpoint walks nobody out: **the player must send
men into the quarter.** Walk muster → refuge 27 tiles (about 34 s). E13: nearest body to the start
about 24 tiles; the muster 26 tiles' walk.

**Enemy.**

| tag / group | unit | at | stance | note |
|---|---|---|---|---|
| group `orchard` | `militia_cell` ×1 | garrison `F` (12,38) | `garrison` | |
| group `orchard` | `militia_cell` ×1 | garrison `F` (16,41) | `garrison` | |
| `jn_orchard_atgm`, group `orchard` | `atgm_cell` ×1 | (18.5,38.5) | `ambush(10)` | 13.6 tiles from `checkpoint_point`: the Lavi's problem |
| `jn_orchard_mortar` | `mortar_crew` ×1 | (19.5,40.5) | `hold_position` | 13.4 tiles from the checkpoint (`mortar_82` 16) |
| `jn_belt_road` | `charge_squad` ×1 | (31.5,30.5) | `ambush(3)` | the checkpoint's north mouth, on the residents' road. **Pre-identified if seen in I** |
| group `lanes` | `militia_cell` ×2 | (24.5,28.5), (26.5,28.5) | `hold_position` | commits on the checkpoint |

**Waves** (all to `checkpoint_point`, from `ring_west`, each with a `group`):

| at | units | group |
|---|---|---|
| 120 s | `militia_cell` ×2, `rpg_team` ×1 | `push_1` |
| 210 s | `technical` ×1 | `push_2` |
| 330 s | `moto_rpg` ×2 | `push_3` |

**Triggers.**
- `zone_entered(checkpoint)` → `commit lanes` → `checkpoint_point`. Label "The lanes are moving on the
  checkpoint".
- `zone_entered(muster_yard)` → `spawn` `militia_cell` ×2, tag `jn_cells`, group `infiltrators`, at
  `lane_houses` (23,28), stance `patrol` [(23.5,28.5),(29.5,31.5)]. Label "Men are coming out with the
  residents". They walk the residents' road toward the checkpoint as the residents walk it. **They are
  pre-identified on every won JN I** (`jn_cells` is that mission's primary), which is Idit's warning
  made mechanical; the player sees them coming, among people.
- `zone_entered(orchard_edge)` → `commit orchard` → `orchard_point`; `casualties_pct(50)` →
  `withdraw_to orchard` → `orchard_rear`.

**Objectives.**

| id | type | target | numbers | primary |
|---|---|---|---|---|
| `hold_the_checkpoint` | `hold_for` | `checkpoint` | 240 s (cumulative: `hold_for` never resets, `mission.ts:5394-5401`) | yes |
| `residents_through` | `evacuate_before` | `south_refuge` | 14 of 24, 300 s, `counts_rescued: true` | **yes, failable** |
| `take_the_orchard_edge` | `capture` | `orchard_edge` | 15 s (resets when broken, `mission.ts:5379-5393`) | no |

**Conduct.** `flagged_zones: ["camp_quarter"]`, `fail_below` 55. The crossfire is the B form (D18):
the mortar on the orchard edge shells the soldiers at the checkpoint and the residents walk through
it. The temptation is the brigade's own mortar and the Lavi's gun on the infiltrators while they
walk among the residents: every resident hit by player fire is 8, and a 120 mm round in the quarter is
also 5 for the flagged zone. Restraint is mechanically superior: rifles at short range after the
crowd has passed, and the aid post for anyone who falls.

**The decision.** Hold the checkpoint, or go into the lanes for the residents; and spend on the post
or on the people. The two are 16 tiles apart and the clock on the residents runs out at 300 s while
the hold needs 240 s of uncontested presence.

**What each choice costs.** All-in on the hold: the residents never move and the mission fails at
300 s. All-in on the residents: the hold pauses every time a wave arrives, the `technical` reaches the
camp, and the income zone pays nobody. The post buys the split.

**Passive-player loss.** No soldier within 4 tiles of the muster, so `residents_through` **fails at
300 s**. The hold never starts (no unit in `checkpoint`). No income zone holds a starting placement,
so zone income in the passive control is 0 (`ZONE_PASSIVE_INCOME`, README). The waves march on
`checkpoint_point`, 11 tiles from the start: the passive force fights them from where it stands, which
must not move a resident (the residents are 16+ tiles from any of it).

**Twist candidates.**
- **T-JN2a "The belt is on the other road."** If `jn_belt_road` is pre-identified, a second
  `charge_squad` spawns on the ring road east at 180 s. *Expressible today* only as an unconditional
  spawn (no trigger reads the ledger: D9), so the twist is "a second belt" for everyone.
- **T-JN2b "The infiltrators fire first."** A `group_fired(infiltrators)` trigger commits `lanes` at
  once (GH-1438 E7). *Expressible today.*
- **T-JN2c "The orchard falls back to the camp quarter."** The orchard's withdraw marker is in the
  south blocks, so the next fight is among houses. *Expressible today*; costs Conduct risk in II.

**Story hooks.** The checkpoint is the road south the residents have been told to take. Idit's warning
in the brief, and her line when the infiltrators appear (a `say` on the trigger). Shai's beat: the post
or the people.

**Playtest plan sketch.** Demo squad raises the outpost at (33,33) from t=10; two squads and the medic
to `lane_muster` by 50 s (26 tiles); the Lavi and the AT team at the checkpoint facing west; buy an
`inf_squad` at 30 s and an `at_team` at 150 s; the sniper on the outpost's roof line covers the
infiltrators' patrol.

### 5.3 JN III: `jurf_nadi_3_clearance` · *Rigged Streets* · clearance · 7 min · day · **economy**

**Premise.** Into the camp square. The houses on the main lane are rigged, and the workshop that
rigs them stands in the square's north half. Its crew was found in I. Bring the workshop down on a
clock and take the square, without levelling the lane.

**Player starting state.** `map.player_start` (42,40), `start_front: "W"`.
- `structures[]`: one `camp` at (40,42); four `sandbag_wall` at (13,10), (14,10), (19,10), (20,10),
  `owner: 1`.
- `resources`: `logistics_start` 400, `logistics_rate_per_min` 80, `income_zones`: `camp_square` 20,
  `north_lane` 12 (a full hold 32: 40% of the clearance anchor of 80).

| unit | count | from | gate |
|---|---|---|---|
| `inf_squad` | 4 | `from_ledger` | open |
| `breach_team` | 1 | issued | stars 12 |
| `demo_squad` | 2 | issued | Conduct 77 (on loan) |
| `mbt_lavi` | 1 | issued | Conduct 90 (on loan) |
| `sniper_team` | 1 | issued | Conduct 80 |
| `ugv_recon_dog` | 1 | issued | price |
| `inf_medic_squad` | 1 | issued | price |

**What to spend Logistics on.** The street is infantry ground. A belt at a door costs a squad; a
replacement `inf_squad` is 292 and 15 s at the camp. **The purse is the honest alternative to the
tank**: the Lavi clears a garrisoned house in seconds and costs 6 Conduct a house (a ceiling of 10
allows one), while a squad bought at the camp clears it slowly and costs Logistics. A `demo_squad`
replacement can be bought only if the campaign has opened its Conduct 77 gate (gates govern what is
built, README), so losing both loaned demolishers can still fail the raze. 400 + 80 a minute is about
four squads over the mission.

**Civilians.** None placed. The lane's residents left under the order (I and II); their homes are
the protected thing, flagged (`main_lane`, `camp_quarter`) and held by the ceiling. L-JN6 offers a
small holdout group instead.

**The rigged lane.** Four lane-front houses are garrisoned and their doors belted.

| tag / group | unit | at | stance |
|---|---|---|---|
| `jn_cells`, group `lane` | `militia_cell` ×1 each | houses (9,19), (15,19), (18,23), (24,23) | `garrison` |
| `jn_belt_lane` | `charge_squad` ×1 each, three placements | (10.5,21.5), (16.5,22.5), (24.5,21.5) | `ambush(2)` |

`jn_cells` is pre-identified on every won JN I, so the four garrisons are **visible from the start**.
That is deliberate and it is the bait: the Lavi engages an identified garrisoned house on its own
initiative when it is in reach (`sim.ts:8373-8412`, `selectStructureTarget`: a building holding
identified enemies that the weapon can reach and hurt). The player must keep the Lavi out of 12 tiles
of the lane, or put it on the `ambush` stance (`setStance`, `sim.ts:1229`; whether the HUD offers
it on a tank is UNREAD). `jn_belt_lane` is pre-identified only if I saw the lane belt: three visible
belts that cannot spring, or three hidden ones that can.

**The workshop and its crew.**

| tag / group | unit | at | stance |
|---|---|---|---|
| `jn_rigging_crew`, group `crew` | `militia_cell` ×2 | garrison `F` (16,8) | `garrison` |
| `jn_rigging_crew`, group `crew` | `charge_squad` ×1 | (18.5,11.5) | `ambush(3)` |
| `jn_charge_chief`, group `chief` | `militia_cell` ×1 | (12.5,6.5) | `hold_position` |

`jn_rigging_crew` is pre-identified if I's carrying secondary completed: visible, and its charge squad
cannot spring its ambush (`mission.ts:4293-4313`).

**Waves.**

| at | units | from | to |
|---|---|---|---|
| 180 s | `militia_cell` ×2, `rpg_team` ×1 | `ring_west` | `square_point` |
| 270 s | `charge_squad` ×2 | `north_entry` (10,3) | `square_point` |

**Triggers.**
- `zone_entered(camp_square)` → `commit crew` → `square_point`. Label "The workshop crew is coming
  out".
- `casualties_pct(40)` → `withdraw_to chief` → `west_exit_point`. Label "The charge chief is going west".
- `group_in_zone(chief, west_exit)` → `remove chief` (silent). He got away: `jn_charge_chief`
  **fails** (`mission.ts:5348-5361`); it is a secondary, so it costs a star and nothing else.

**Objectives.**

| id | type | target | numbers | primary |
|---|---|---|---|---|
| `take_the_square` | `capture` | `camp_square` | 20 s | yes |
| `bring_the_workshop_down` | `raze` | `jn_workshop` | 330 s, `by_order: true` (8 structures, 4 of them sandbag tiles razed by order) | **yes, failable** |
| `keep_the_lane` | `no_collateral_above` | — | threshold 10 | **yes, failable** |
| `the_charge_chief` | `eliminate_hvt` | `jn_charge_chief` | — | no |

**Conduct.** `flagged_zones: ["main_lane", "camp_quarter"]`, `fail_below` 55, `structure_penalty_mult`
1: a house is 6, a shanty 2. **One house is under the ceiling; the second fails the mission.**

**The decision: the short road or the long road.**
- **The short road** runs up the order road and west along the main lane: 30 tiles to the workshop
  (BFS). Every tile of row 21 lies within 2 tiles of a house, so **a `demo_squad` that halts on the
  lane, even to wait for its escort, sets a charge in the nearest house and levels it** (the
  automatic branch, `sim.ts:12316-12352`; `demo_squad.json` declares no `demolition_method`, so it is
  not `placed` and has initiative). The belts are there too.
- **The long road** runs up the order road to row 5 and west along the north lane: about 60 tiles,
  about 70 s at 0.85 t/s, and no house within 2 tiles of its centre (assertion 3). The second wave
  comes down it at 270 s.
- **The square.** The `capture` needs 20 uncontested seconds, and the crew commits into it.

**What each choice costs.** The short road costs Conduct and squads, and saves about 40 s of a 330 s
clock. The long road costs time and meets the charge squads at 270 s on the lane the demolishers use.
The tank costs a house per use.

**Time arithmetic (estimate).** Long road 70 s; seven structures with a demolisher's charge (the
default demolition time is UNREAD; `dozer_d9` takes 2.0 s and `demo_tzav` 3.0 s per their JSON)
plus about 3 s to reposition each: about 40 s; four sandbag orders: about 20 s. **About 130 s
unopposed** against a 330 s clock: the clock is spent on the crew, the waves and keeping the
demolishers moving.

**Passive-player loss.** Nobody demolishes anything, so `bring_the_workshop_down` **fails at 330 s**.
The Lavi at the start is 25+ tiles from the lane and engages nothing (assertion: no garrisoned house
within 12 tiles of any starting placement after the layout). The ceiling cannot fail for a passive
player, and does not need to.

**Twist candidates.**
- **T-JN3a "A belt in the square."** One `jn_belt_lane` placement moves to the square's south door.
  *Expressible today.*
- **T-JN3b "The chief rigs the north lane."** At `zone_entered(north_lane)`, `spawn` one
  `charge_squad` at (20,5). *Expressible today*; it punishes the safe road by a little.
- **T-JN3c "A demolisher that will not act alone."** Issue one `demo_tzav` (`demolition_method:
  "placed"`: no initiative, it sets a charge only on an order, `sim.ts:12316-12319`) in place of a
  `demo_squad`. *Expressible today*; it removes the lane bait for that one machine and is wheeled (it
  needs the lanes clear). L-JN7.

**Story hooks.** The crew from I. The workshop is where the belts come from. Idit's beat: she can say
which doors are belted only if she saw them a mission ago. Shai's beat: the short road is shorter.

**Playtest plan sketch.** Lavi parked at (36,30) (16 tiles from the nearest lane house), both demo
squads with two rifle squads by the long road from t=0; the breach team and two squads clear (24,23)
and (18,23) from the road side; buy an `inf_squad` at 20 s and at 120 s; the sniper on the east block's
corner covers the crew's `F`.

### 5.4 JN IV: `jurf_nadi_4_subterranean` · *The Complex* · subterranean · 7 min · dusk · **economy**

**Premise.** The last of the northern routes run from the fence hamlet to the Kedem fence, and their
command yard is the complex. Bring down the routes and the yard. The `aftermath` is the ceasefire and
the withdrawal to a buffer along the Kedem side (P4-e), then, in the story voice, the end of the
pause (I-1).

**Player starting state.** `map.player_start` (24,44), `start_front: "N"`.
- `structures[]`: one `camp` at (19,42); the command block (`concrete`, 3 × 2 at (30,14), `owner: 1`);
  eight `hesco` tiles on row 23 (x 25 to 28, x 33 to 36), `owner: 1`.
- `resources`: `logistics_start` 500, `logistics_rate_per_min` 90 (the shipped subterranean pattern:
  `qasr_liwan_5_subterranean`, `beit_sahwan_4_subterranean`), `income_zones`: `spoil_field` 20,
  `fence_track_s` 12 (32 in all, the shipped `deir_amun_3_subterranean` total).

| unit | count | from | gate | job |
|---|---|---|---|---|
| `yahalom_squad` | 2 | issued | Conduct 75 | the charges (`tunnel_charge` is on this unit only, outline G-3) |
| `ugv_recon_dog` | 1 | issued | price | `mark_tunnel`: a route counts while watched |
| `recon_drone` | 1 | issued | Conduct 70 | `mark_tunnel` from the air (no `hold_for` here to abuse) |
| `dozer_d9` | 1 | issued | Conduct 87 (on loan) | the yard (blade, 2.0 s a structure) |
| `demo_squad` | 1 | issued | Conduct 77 (on loan) | the hesco orders and the second hand |
| `inf_squad` | 3 | `from_ledger` | open | |
| `mbt_lavi` | 1 | issued | Conduct 90 (on loan) | |
| `sniper_team` | 1 | issued | Conduct 80 | |
| `inf_medic_squad` | 1 | issued | price | |

**What to spend Logistics on.** The `collapse` is the failable primary, and it fails if both Yahalom
squads are lost with mouths still open. A `yahalom_squad` is 260 at the camp **if** the campaign has
opened its Conduct 75 gate; otherwise the purse buys rifle squads (292) to keep the engineers alive.
A second `ugv_recon_dog` (190) can be bought only if it has been bought with credits. The purse is what
makes "lose an engineer" a cost and not a defeat.

**Civilians.** None placed. The fence hamlet is inhabited and flagged; the ceiling protects it.

**Enemy.**

| tag / group | unit | at | stance | note |
|---|---|---|---|---|
| group `complex` | `militia_cell` ×1 each | garrison `F` (25,15), (33,15), (29,21) | `garrison` | |
| `jn_complex_commander`, group `post` | `militia_cell` ×1 | garrison `#` (30,14) | `garrison` | the secondary |
| group `post` | `militia_cell` ×1 | garrison `#` (30,14) | `garrison` | |
| `jn_fence_watch` | `atgm_cell` ×1 | (36.5,24.5) | `hold_position` | over the yard road. **Pre-identified if seen in I** |
| group `complex` | `mortar_crew` ×1 | (34.5,21.5) | `hold_position` | |
| group `lee` | `militia_cell` ×2 | (19.5,15.5), (20.5,16.5) | `hold_position` | on the hamlet flag's edge (`hamlet` ends at x 19, row 15) |
| (buried) | §3.6 stock | `in_tunnel` | — | five routes, four stocked |

**Waves** (from `fence_north_point`, down the fence track, to `spoil_point`): 150 s `militia_cell` ×2,
`rpg_team` ×1; 270 s `technical` ×1. Both cross `fence_track_s` and `spoil_field`, which is why those
are the income zones (ground both sides want, `income-numbers.md` step 1).

**Triggers.**
- `zone_entered(complex_yard)` → `commit lee` → `complex_point`. Label "The hamlet's lee is firing on
  the yard". The bait (Bir Tarsha IV's, shipped): the fire comes from the edge of a flagged zone, and
  ordnance answered into it costs 5 an impact and 6 a house.
- `casualties_pct(40)` → `withdraw_to post` → `fence_north_point`. Label "The complex commander is
  making for the fence".
- `group_in_zone(post, fence_north)` → `remove post` (silent). `jn_complex_commander` fails (secondary).

**Objectives.**

| id | type | target | numbers | primary |
|---|---|---|---|---|
| `the_last_routes` | `collapse` | `fence_routes` | 5 routes, 360 s | **yes, failable** |
| `the_complex` | `raze` | `complex_yard` | 16 structures (8 by order), 360 s, `by_order: true` | **yes, failable** |
| `keep_the_hamlet` | `no_collateral_above` | — | 10 | **yes, failable** |
| `the_complex_commander` | `eliminate_hvt` | `jn_complex_commander` | — | no |

**Conduct.** `flagged_zones: ["hamlet"]`, `fail_below` 55, `flagged_structure_penalty` default 5. One
house (6) is under the ceiling; a house and two flagged impacts are over it.

**The decision: routes or yard first, and who covers whom.** The mouths are on x 40, 16 to 38 tiles
from the start; the yard is 20 tiles away and holds the mortar, the commander and the atgm over the
road. The engineers at the mouths are in the open between the yard and the fence track, where the
waves come down. The dozer in the yard is the atgm's target; if I did not see `jn_fence_watch`, the
first the player knows of it is the dozer's hull taking a missile.

**What each choice costs.** Routes first: the yard's mortar and atgm fire on the engineers' flank, and
the commander is still in his block when the clock is short. Yard first: the vents at (20,6) and
(21,12) open behind the force, three to five tiles from the hamlet, and fighting them is the Conduct
risk. The commander's walk to the fence is the race: hit the block hard enough to start it (40% losses)
and the secondary is a chase up the track.

**Time arithmetic (estimate).** Collapse: 16 tiles to (40,36), then four legs north of 7 to 8 tiles
each: about 55 s of walking for one squad, plus the charge time per mouth (UNREAD in `tuning.ts`; the
shipped Bir Tarsha V gives two squads five mouths in 390 s), plus finding each route. Raze: dozer to
the yard 20 tiles at 0.6 t/s (about 33 s), eight blade structures at about 5 s each (40 s), eight
hesco orders at about 4 s (32 s): **about 105 s**. Both well inside 360 s unopposed; the clock is spent
on the yard's fire and the waves.

**Passive-player loss.** Nothing charges a mouth and nothing demolishes, so both **fail at 360 s**.
Vent crews surfacing near the start (vent `jn4_e` at (33,40), 9 tiles' walk, is unstocked; `jn4_d` at
(26,33) is 11) fight the passive force where it stands, 25+ tiles from the hamlet, so no passive Conduct
loss.

**Twist candidates.**
- **T-JN4a "The empty route."** `jn4_e` holds nobody; the briefing implies it is the main one.
  *Expressible today* (as drafted).
- **T-JN4b "A route still being dug."** One route is not `pre_dug` and has a `digs` placement; its
  digger lengthens it while the player works. *Schema today*; whether `collapse` counts a route that
  is not yet dug through is UNREAD: `level-scripter` checks before using it.
- **T-JN4c "They come out of the fence track."** A wave `from` a tunnel (outline G-12) would be the
  honest form. *Engine work* (G-12); the fallback is the wave from `fence_north_point` above.

**Story hooks.** The last of the northern routes. The ceasefire in the `aftermath`: the brigade goes
back to a buffer along the Kedem side and residents begin to return (P4-e), then the pause ends (I-1),
told and never played (L-14). Neutral register, no victory language (outline PO-3 a).

**Playtest plan sketch.** UGV and drone up x 38 from t=0 to find the routes; both Yahalom squads with
two rifle squads to (40,36) then north; the Lavi at (30,34) on the atgm (if visible) and the mortar;
the dozer and demo squad into the yard after the Lavi has fired; buy rifle squads at 30 s and 150 s;
the sniper on the commander's block door.

### 5.5 The adversary across the town

| mission | who | stance | why they are there |
|---|---|---|---|
| I | 4 `militia_cell` (`jn_cells`), crew (`jn_rigging_crew`), two belts, the fence watch, the takers | hold / patrol / ambush / abduct | the quarter at rest; the taking |
| II | orchard garrisons, atgm, mortar, the belt, `lanes`, three waves, the infiltrators | garrison / ambush / hold / commit / spawn | the ring's harassment, and cells among the residents |
| III | lane garrisons (`jn_cells`), three belts, the crew, the charge chief, two waves | garrison / ambush / withdraw | the rigged lane and the workshop |
| IV | complex garrisons, the commander, the fence watch, the mortar, the lee, five routes, two waves | garrison / hold / commit / withdraw | the last northern works |

### 5.6 The economy across the town

GH-1396's done-means asks the new arc to use the economy on most of its missions. Of the ten shipped
Long Ground missions, five declare a purse (QL II, III, V; BT II, IV) and three an income zone (QL II,
QL III, BT II) (`data/missions/qasr_liwan_*.json`, `bir_tarsha_*.json`, read this session). Jurf Nadi
puts a purse **and** an income zone on three of four.

| mission | purse | base rate | income zones (full hold) | what it buys | why it matters |
|---|---|---|---|---|---|
| I | none | — | — | — | below |
| II | 400 | 120 | `checkpoint` 28, `orchard_edge` 20 (48) | the outpost or the aid post, then squads, AT, a jeep | the split between the hold and the residents is bought, not given |
| III | 400 | 80 | `camp_square` 20, `north_lane` 12 (32) | rifle squads, a medic | the purse is the alternative to the tank: pay in Logistics, not in houses |
| IV | 500 | 90 | `spoil_field` 20, `fence_track_s` 12 (32) | Yahalom squads (if gated open), rifle squads | losing an engineer becomes a cost, not the defeat |

**Why JN I carries none.**
1. A recon's force is the decision: six ground teams and what they look at. A purse buys the answer
   (a `recon_drone` at 210 sees 16 tiles from the air and is gated only at Conduct 70) and turns the
   mission into "buy a drone".
2. No shipped recon declares a purse (the census of `resources` across `data/missions/*.json`, this
   session: no `*_recon` mission has one), so this keeps the house pattern.
3. Intel still pays: identifications buy smoke (100) for the road or a sweep (150) over the blocks. That
   is the recon's spending, and it is the right currency for it.

**Playtest-ability.** Every plan buys only ungated units (`inf_squad`, `at_team`, `mortar_team`,
`jeep_shoded`, `apc_eitan`; `unlock: null` in their JSON) through `rt.requestBuild` (the shipped plans
call it 18 times, `tools/src/backtest/plans/*.ts`), and field works through `rt.requestConstruct`. No
plan depends on a gate a fresh ladder may not have opened. Every income zone is clear of every starting
placement (§3.5 rects against §5 starts), so `ZONE_PASSIVE_INCOME` holds at 0 and the passive controls
earn nothing they could bank.

### 5.7 Recon quality, carried

A tag joins `intel.marked_positions` the moment **any** body of it is identified, with or without an
objective (`mission.ts:3306-3314`); a later placement with that tag spawns identified and cannot spring
an ambush (`mission.ts:4293-4313`); a buried placement is never pre-marked. The ledger is a union over
the campaign, so every tag here is prefixed `jn_` to keep it unique.

| tag | seen in I by | reappears | if seen | if rushed |
|---|---|---|---|---|
| `jn_cells` | the primary (all four) | II infiltrators; III lane garrisons | visible: the player sees who is walking with the residents, and which houses hold men | (cannot be missed on a win) |
| `jn_belt_road` | anyone within sight of (31,19) | II, the checkpoint's north mouth | visible, cannot spring on the shepherds | a vest springs at 3 tiles among the residents' road |
| `jn_belt_lane` | anyone on the main lane's east end | III, three doors | three visible belts | three hidden ones at the doors of the short road |
| `jn_rigging_crew` | the carrying secondary | III, the workshop's `F` and its charge squad | visible; the charge squad holds | a hidden squad and a hidden vest in the square |
| `jn_fence_watch` | anyone into `north_fringe` | IV, the atgm over the yard road | the Lavi can kill it first | the dozer finds it |

The third star: I has one carrying secondary (`find_the_crew`); II, III and IV have none and cap at two
stars, as every shipped foothold but Ein Qasab II, clearance outside Tel Marum III and subterranean does
(README, the third-star paragraph).

### 5.8 What `playtest` must measure, in this order

1. **Every passive control loses**: I and II on the evacuation at 300 s, III on the raze at 330 s, IV on
   the collapse and raze at 360 s. None stalls to the time limit.
2. **No resident moves in I's or II's passive control** (no fire lands near them; nobody is within 4
   tiles).
3. **The `abduct` takes the six in I's passive control** and is broken by the plan (first shipped use of
   E8; the harness must print `removed` side 2).
4. **The plan wins 30 of 30** on each, with the third star on I.
5. **III: a plan that takes the short road with the demolishers loses on the ceiling** (the bait is
   real), and the long-road plan wins with it intact.
6. **The slowest of 30 wins leaves 120 s and 20%** to `time_limit_s` on all four.
7. **Zone income** in each plan, against the 40% anchor, and 0 in each passive control.
8. **Entity budget**: authored bodies I 7 + 30 + 13 = about 50; II about 9+24+10+7+2 = 52; III about 12+16+5
   = 33; IV about 12+18+5 = 35, all under 160 (`tools/validate_entity_budget.mjs`).

---

## 6. Asset manifest

The census was run in this worktree on 2026-11-21 (appendix).

### 6.1 Units: all PRESENT

| unit | data | mesh |
|---|---|---|
| `inf_squad`, `recon_zikit`, `sniper_team`, `ugv_recon_dog`, `inf_medic_squad`, `at_team`, `mortar_team`, `demo_squad`, `breach_team`, `yahalom_squad` | `data/units/kdf/<id>.json` | `art/meshes/<id>.glb` |
| `mbt_lavi`, `dozer_d9`, `recon_drone`, `jeep_shoded`, `apc_eitan`, `demo_tzav` (twist only) | `data/units/kdf/<id>.json` | `art/meshes/vehicles/<id>.glb` |
| `militia_cell`, `charge_squad`, `rpg_team`, `atgm_cell`, `mortar_crew`, `moto_rpg`, `digger_crew` (twist only) | `data/units/enemy/<id>.json` | `art/meshes/<id>.glb` |
| `technical` | `data/units/enemy/technical.json` | `art/meshes/vehicles/technical.glb` |
| `civilians` | `data/units/civilians.json` | `art/meshes/civilians/{civilian_woman,farm_worker,office_worker}.glb` (`civilian_child.glb` is present and not drawn: `figures: "adults"`) |

### 6.2 Structures: all PRESENT

`data/structures.json` `types`, each with an idle and a wreck GLB in `art/meshes/buildings/`: `house`,
`shanty`, `camp`, `concrete`, `hesco`, `sandbag_wall`, `fence`, `militia_firing_position`,
`militia_observation_post`, `militia_weapons_workshop`, `kdf_outpost` and `kdf_aid_post` (each with a
`_construction` GLB as well).

### 6.3 Missing

| row | status | gate | pipeline / owner |
|---|---|---|---|
| maps `jurf_nadi`, `jurf_nadi_2`, `jurf_nadi_3`, `jurf_nadi_4` | MISSING | `validate:data`; `map_visibility.test.ts` ≥ 84%; `map_distinctness.test.ts` (plus the named exception, L-JN8); the doctrine test §3.8 | `mission-author` from the §3 grids, with IV's `tunnels` |
| missions `jurf_nadi_1_recon` … `jurf_nadi_4_subterranean` | MISSING | `validate:data` (time limit, muster, force-to-gate, abduct, entity budget, works, income, garrison validators) | `mission-author` |
| `jurf_nadi` in `mission.schema.json` `town` enum (today ten towns, no Act IV town) | MISSING | `validate:data` | G-10, `sim-guard` |
| the town in `data/campaign/world.json`, with a board pin (`at`) inside the `marj` outline, north of Beit Sahwan's (42.6, 467.6): a draft of (48, 420) | MISSING | `validate:data`, `campaign.test.ts` | G-14 fallback (§7), `mission-author` |
| GDD §2's town list | MISSING | review | `narrative-designer` |
| playtest plans `tools/src/backtest/plans/jurf_nadi*.ts` and `playtest.ts` registration | MISSING | `pnpm playtest` | `playtest` |
| `tools/src/jurf_nadi_doctrine.test.ts` | MISSING | `pnpm test` | `mission-author` |
| a `NAMED_EXCEPTIONS` entry for JN I to III | MISSING | `map_distinctness.test.ts` | the lead (L-JN8) |
| locale overlay `data/locales/<lang>/missions.json` rows | MISSING | `validate_narrative.mjs` | `narrative-designer` |
| briefing images | optional | `validate_briefing.mjs` (paths under `assets/ui/portraits/` or `assets/ui/plates/`; today `assets/ui/plates/` holds `units` only) | `narrative-designer`, art pipeline with the lead's approval |
| voice lines | not written | WP-AU1 | native-speaker review (storyline §2.4 rule 5) |

**No new unit, structure, VFX, decor or audio is required.** `art/blend/` in the main checkout was
listed and holds nothing this town needs that is not already exported.

---

## 7. Engine, schema and content gaps

### 7.1 Against the arc's G-list

| # | gap | here | class | fallback that runs today | owner |
|---|---|---|---|---|---|
| G-5 | player units cannot go below ground | IV | engine | raids stay at the mouths | `sim-guard` |
| G-9 | `locate` targets units, never routes | IV | schema | `collapse` already needs each route found | `sim-guard` |
| G-10 | `jurf_nadi` is not a town | all | schema + data | none: the enum edit is required | `sim-guard`, `mission-author` |
| G-12 | a wave cannot come `from` a tunnel | IV (T-JN4c) | engine | waves from `fence_north_point` | `sim-guard` |
| **G-14** | `world.json` cannot list a region twice, so Act IV has no region | all | schema + app | **today:** a `jurf_nadi` town in the `marj` region with a **town-level** `unlock: { "after_mission": "wadi_halam_5_depot" }` (GH-912 G1: `world.schema.json` `towns[].unlock`; shipped on `bir_tarsha` and `ein_qasab`; `nextMissionOf` reads it, `campaign.test.ts:682-700`). Completion is derived (`campaign-close.ts`), so the war ends when the last Act IV mission does, as L-6 wants. Cost: the Marj reads unfinished on the board through Acts II and III; how the 3D board shows a locked town in an open region is UNREAD | `app` |
| G-17 | villains are keyed by region | all | schema | under the fallback the Marj card stays Sahim's, ended; L-5 needs no new entry | `mission-author` |

### 7.2 New gaps this town surfaces

| # | gap | missions | class | fallback | proposal and owner |
|---|---|---|---|---|---|
| G-JN1 | `locate` with a `target` ignores `count` (`mission.ts:5363-5366`); the outline's "count 4" cannot mean "any four of six" | I | schema | four placements share the tag; all four are required | none needed. If "N of M" is wanted, needs **E-JN1**: `count` honoured beside `target` (`sim-guard`) |
| G-JN2 | the ledger cannot pre-reveal a tunnel route (CLAUDE.md debts), so recon cannot map IV's routes | IV | engine | the fence watch carries instead | needs **E-JN2**: a route id in `intel.marked_positions` (`sim-guard`) |
| G-JN3 | a rigged house has no verb: no structure explodes on entry | III | engine | a garrison plus `charge_squad` in `ambush(2)` at the door | needs **E-JN3**: a `rigged` placement that detonates a structure when a side-0 unit enters within N tiles, charged to side 1 (`sim-guard`; lead review of the content line first) |
| G-JN4 | first shipped `abduct` (E8) | I | test | the B-form `remove` at 302 s (L-JN3) | `playtest` prints `removed` side 2 per seed; `validate_abduct.mjs` rules 1 to 5 |
| G-JN5 | first shipped `counts_rescued` (E12) and `kdf_aid_post` in a campaign mission | II | test | drop the flag and the aid post | `playtest` |
| G-JN6 | a spawned group cannot be told to walk somewhere except by a stance or a separate `commit` trigger | II | design | the infiltrators spawn on a `patrol` | none |
| G-JN7 | whether the player can hold a tank's fire from the HUD (the sim has `setStance` `ambush`, `sim.ts:1229`) | III | UNREAD | the plan parks the Lavi out of reach | `level-scripter` reads `packages/app` |
| G-JN8 | the demolisher initiative in a two-tile lane (`demo_squad` levels a house it halts beside) | III | design, not a bug | the long road; or T-JN3c | none; documented in the briefing |

### 7.3 Content changes to shipped data

1. `data/schemas/mission.schema.json`: `jurf_nadi` in the `town` enum.
2. `data/campaign/world.json`: the `jurf_nadi` town (four missions) in the `marj` region, with
   `unlock.after_mission: "wadi_halam_5_depot"` (G-14 fallback), and a pin.
3. `tools/src/map_distinctness.ts`: a named exception for `jurf_nadi_1_recon`, `jurf_nadi_2_foothold`,
   `jurf_nadi_3_clearance` (lead).
4. GDD §2: Jurf Nadi in the town list (and Mina Sahil when it lands).
5. `wadi_halam_5_depot`'s `aftermath` and JN I's `dispatch`: "Ari Actual" moves (L-6; `narrative-designer`).
6. **No** `commander.json` edit: the Colonel entry already runs to the end.

---

## 8. Risks

| # | risk | sign | mitigation |
|---|---|---|---|
| R-1 | the camp-quarter grid fails the 84% visibility floor: 49 two-tile houses on one-tile lanes hide the lanes north-west of them | `map_visibility.ts --draw=jurf_nadi` under 84% | thin the south blocks to every other column first (the decisions do not live there), then the west block |
| R-2 | the `abduct` in I is too fast or too slow | the plan breaks it on 30 of 30 with the infantry alone, or the jeep cannot reach it | move `timer_s` 120 → 90 or 150; lengthen the walk (T-JN1c) |
| R-3 | III's lane bait makes the clearance unwinnable for any plan that uses the main lane at all | 30-seed plan wins only by the north lane, and a human never finds it | the briefing names the long road; T-JN3c; or Option B |
| R-4 | the Lavi in III levels a lane house from the start line because `jn_cells` is visible | Conduct loss at t < 30 s in the passive control | assert no garrisoned house within 12 tiles after the layout (§5.3); move the start |
| R-5 | II's infiltrators walk among residents and the plan's own mortar hits residents | Conduct under 55, civilians downed by side 0 | the plan holds the mortar; the aid post; T-JN2b timing |
| R-6 | the camp-quarter base reads alike to another Marj town's map (a regular block grid) | `map_distinctness` cross-town above 35% | stagger the blocks; vary the house sizes with 3 × 2 houses |
| R-7 | `hold_for` counts any living side-0 unit, aircraft included (QL design G-QL5) | a drone holds the checkpoint | II issues no drone; a bought one is not on the ungated menu |
| R-8 | IV's two clocks share 360 s and the plan cannot do both | slowest win near 600 s | stagger the deadlines (collapse 390) inside the 480 s clearance |
| R-9 | the G-14 fallback confuses the board (a finished front with a locked town) | `ui:routes` or a board capture after Wadi Halam V | the town's `aria-live` lock line says why (CLAUDE.md, the campaign board); the real fix is G-14 |
| R-10 | a `withdraw_to` on a garrisoned group does not lift the garrison | the chief or commander never walks | `level-scripter` reads `mission.ts` `withdraw_to` before relying on it; the fallback is an ungarrisoned commander on `hold_position` beside the block |

---

## 9. Lead decisions

Each has options, the recommendation first.

1. **L-JN1, the plot.** (a) **Option A, *Three Quarters*** (recommended): the outline's ladder, two
   base maps, five carried tags. (b) Option B, *The Order Road*: a build-up for III, the rigged lane
   told. (c) Option C, *The Chief's Town*: the charge chief a failable primary in III.
2. **L-JN2, JN I's economy.** (a) **None** (recommended, §5.6). (b) A purse of 300 and no rate, so the
   player can buy one drone or one squad, with the plan proving the drone does not trivialise the
   `locate`. (c) A purse and an income zone on the order road.
3. **L-JN3, the taking in JN I.** (a) **Play it with `abduct`** (recommended; first shipped E8, D18's
   "led away on foot"). (b) The B form only: a silent `remove` of whoever is still outside at 302 s,
   the Beit Sahwan IV pattern. (c) No taking: the adversary is introduced by the belts alone.
4. **L-JN4, JN IV's secondary.** (a) **`eliminate_hvt jn_complex_commander`, dropping `survive_until
   300`** (recommended: the act's adversary gets an end, and a passive-completed clock teaches nothing).
   (b) Keep the outline's `survive_until 300`. (c) Both.
5. **L-JN5, the hamlet's protection in JN IV.** (a) **Add `no_collateral_above 10`** (recommended: the
   outline's own rule for a flagged inhabited zone). (b) Place twelve residents with a resident
   `evacuate_before` instead (a second failable civilian primary in a subterranean, at dusk). (c) Flag
   only, with no scored objective (against the outline's rule).
6. **L-JN6, civilians in JN III.** (a) **None placed; the homes are flagged and held by the ceiling**
   (recommended: the residents left in I and II). (b) Eight holdouts in the south blocks with a secondary
   `evacuate_before` (counts 5 of 8, 300 s), which produces E and adds a third demand.
7. **L-JN7, III's demolishers.** (a) **Two `demo_squad`, initiative and all** (recommended: the lane is
   the Conduct decision, and Wadi Halam V shipped the same bait). (b) One `demo_squad` and one `demo_tzav`
   (`placed`, no initiative, wheeled). (c) A `dozer_d9`, which also has initiative and is blocked by
   nothing in the lanes but houses.
8. **L-JN8, one ground for three missions.** (a) **A `NAMED_EXCEPTIONS` entry for JN I to III**
   (recommended; the Bir Tarsha I to III precedent). (b) Three distinct maps of the same quarter from
   three sides (three times the authoring and visibility work).
9. **L-JN9, Act IV's region (G-14).** (a) **Author today as a town in `marj` with a town-level unlock
   after `wadi_halam_5_depot`** (recommended: it runs today, and Mina Sahil can use the same). (b) Wait
   for a `marj_return` region that shares the `marj` outline (`app`). (c) A new region with its own board
   outline in `countries.json`.
10. **L-JN10, time limits.** (a) **Twice the target on all four** (recommended: the floor, and every
    deadline clears it by 420 s or more). (b) Pre-emptively 900 s on II, as Bir Tarsha II landed after its
    playtest.
11. **L-JN11, the charge chief's escape.** (a) **He walks for the west exit at 40% losses and a `remove`
    takes him** (recommended: a race, as Bir Tarsha V's block commander). (b) He holds to the end and dies
    where he stands. (c) He is IV's secondary instead and III has none.

---

## Appendix: the census and the reads this was written from

```bash
cd <worktree>
git log --oneline -1                                   # d82c073e1
ls data/missions/ data/maps/                           # no jurf_nadi_* of either
sed -n 56,70p data/schemas/mission.schema.json         # the town enum: ten towns
python3 -c "import json;w=json.load(open('data/campaign/world.json'));print([(r['id'],[t['id'] for t in r['towns']]) for r in w['regions']])"
grep -n "const SUPPORTED" -A3 packages/sim/src/mission.ts          # 806-809: the live objective types (mark throws, 1323-1328)
sed -n 5276,5420p packages/sim/src/mission.ts          # raze, collapse, eliminate_hvt (fails on remove), locate (target ignores count), capture resets, hold_for accumulates, evacuate_before
sed -n 4205,4225p packages/sim/src/mission.ts          # from_ledger draws; a gutted roster fields one fresh remnant
sed -n 4290,4315p packages/sim/src/mission.ts          # a pre-marked placement spawns identified and loses its ambush; buried ones exempt
sed -n 3306,3314p packages/sim/src/mission.ts          # a tag is marked when any body is identified
sed -n 5615,5625p packages/sim/src/mission.ts          # intel.marked_positions is a union
sed -n 130,215p packages/sim/src/civilians.ts          # shepherding and the fled latch
sed -n 12253,12360p packages/sim/src/sim.ts            # stepDemolition: the automatic branch and its skips; `placed` has no initiative
sed -n 8366,8412p packages/sim/src/sim.ts              # selectStructureTarget: buildings with identified enemies inside
head -30 tools/validate_force_to_gate.mjs tools/validate_muster.mjs tools/validate_abduct.mjs tools/validate_entity_budget.mjs tools/validate_civ_fire.mjs
python3 -c "import json;d=json.load(open('data/structures.json'))['types'];[print(k,v.get('symbol'),v.get('roe_penalty'),v.get('low_profile'),v.get('per_tile'),v.get('owner'),v.get('buildable')) for k,v in d.items()]"
for f in data/units/kdf/*.json data/units/enemy/*.json; do jq -c '{id:.id,cost:.cost.logistics,unlock:.unlock,sight:.sensors.sight_tiles,demo:.demolition_method}' $f; done
ls art/meshes art/meshes/vehicles art/meshes/buildings art/meshes/civilians assets/ui/plates
grep -n "NAMED_EXCEPTIONS" -A12 tools/src/map_distinctness.ts
sed -n 682,700p packages/app/src/campaign.test.ts      # GH-912 G1, the town-level unlock
jq -r '.ledger.produces[]' data/missions/*.json | sort | uniq -c
```

**The grid script** (scratch, not committed): 48 × 48 character grids; a tile is blocked if it is a
structure symbol or `^`, and `b` is blocked to wheels; BFS is 8-connected with no corner-cutting (a
diagonal needs both orthogonal neighbours open), the rule `validate_muster.mjs` states the flow field
follows; "within 2 tiles of a house" is the Euclidean distance from a point to the nearest house
footprint tile's edge, the shape of `structDistSq` against `DEMO_RANGE_SQ` (2 tiles). `level-scripter`
re-measures every number with the real loader.

The real-name check: this file names no real place, person, army, unit, operation or faith, and no
real-world analogy; beats are cited by dossier ID only.
