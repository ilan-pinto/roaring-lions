# Khan Rafid IV: Narrative Trigger Sheet

**Act I · The Marj Strip · Ashwar Front · *The Long Ground*, row 6. Town 3 of 5, the town's fourth mission. Shai Hammai is a Captain on entry and on exit (L-3). This town has no promotion.**

**Date:** 2026-11-21 · **Author:** `narrative-designer` · **Status:** authored text, written against a **proposal**. The Mission Design Document (`docs/campaign/khan_rafid/design-iv.md`) is not canon until the lead signs its §9. Every line below is written against its RECOMMENDED options (L-KR4-1 to L-KR4-8, all (a)). Each line that would change under another option says which decision it rests on, in the **rests on** column. §9 gives the variant text where I could write one.

**Nothing in this pass was applied to any data file.** `data/missions/khan_rafid_4_clearance.json` and `data/maps/khan_rafid_4.json` do not exist (MDD §7.3). So there is no `name`, `briefing` or `objectives[].text` for this agent to edit, and `pnpm validate:data` has nothing of this sheet's to check. `mission-author` pastes every string below when the files land. That covers the mission JSON and its overlay in `data/locales/en/missions.json`, which carries `name` and `briefing` for every shipped mission.

**Upstream:** `design-iv.md` (all of it, including §6.8 story hooks and §9 Lead decisions); `the_long_ground/arc-outline.md` §2 row 6 and §3 ("Khan Rafid IV: the south"); the three shipped Khan Rafid missions (`data/missions/khan_rafid_{1_recon,2_foothold,3_clearance}.json`), read for register and continuity; `bir_tarsha_3_clearance.json` and `qasr_liwan_1_recon.json`, the two shipped rescues. **Contract:** `docs/campaign/README.md`. **Canon:** `storyline.md` §2.1 to §2.4 (rules 6 and 7), D12 and D18; `civilian-drama.md` §9.1 (the register). **Format:** `bir_tarsha/narrative.md`, `qasr_liwan/narrative.md`.

**Downstream:**
- `mission-author`: `name`; the briefing as four `briefing_sections` plus the joined `briefing`; four objective texts; five objective `say`/`say_on_fail`; three trigger labels and three trigger `say`s; two wave `say`s; `hostages_place`; two `debrief` lines. The HOLD `dispatch` and `aftermath` are pasted only if the lead keeps them.
- `level-scripter`: the trigger labels and their bindings; the five defects in §10 (D-KR4N-1 to -5), each of which binds a line to a real condition.
- `sim-guard`: the say-only trigger (KR4-G7). Seven of this sheet's fourteen `engine` lines need it, six of them nothing else. The other seven need a `SimEvent` binding.
- `render-vfx`: nothing new.

---

## 0. How to read this sheet

### 0.1 Status vocabulary

| status | means |
|---|---|
| `live` | the surface and the event the line hangs on both exist in shipped code. The text reaches a player when `mission-author` pastes it into the field the row names |
| `engine` | nothing can fire the line today. It hangs on a `SimEvent` (an identification, a boarding, a fall, a release), or it needs a say-only trigger (KR4-G7: every trigger needs a `do`, and none of the seven kinds is a no-op) |
| `HOLD` | the surface is live and the line is written, but it ships only if the lead opts in. That covers a deviation from house practice (a mid-town `dispatch` or `aftermath`), a twist candidate the recommended plan does not adopt (§7), or a variant for a non-recommended option (§9) |

`schema` is **0** in this sheet. **No `engine` line here can ride a tutorial step.** The step machine (`data/schemas/tutorial.schema.json`) is gated to the tutorial mission.

Checked against this tree, not recalled:
- `mission.schema.json` `$defs/say` is `{ speaker ∈ shai | idit | net | enemy, text ≤ 240 }`. It is carried by `objectives[].say`, `objectives[].say_on_fail`, `triggers[].say`, `enemy.waves[].say`, `debrief.victory` and `debrief.defeat`.
- `dispatch` and `aftermath` are capped at 240. `hostages_place` is capped at 40, and the board reads it through `world.hostages.back`: *"{head} {count} came back at {place}."* (`packages/app/src/i18n/en.json`).
- A trigger `label` is ≤ 48 with no full stop, and it is what the feed prints. Waves carry a `say` and no `label`, and the feed prints the hard-coded alert line for them.
- `briefing_sections` ids are `situation | mission | execution | notes`, in that order. Their texts joined with one space must equal `briefing` (`tools/validate_briefing.mjs`). The deploy screen splits **each section** with `briefingBeats`. The in-mission commander bar splits the **whole string**. I wrote every beat as exactly two sentences, so the two splits fall at the same seams. A script checks this (§12).
- Objective text has no code limit. I hold it to the authoring ceiling of **72** (`civilian-drama.md` §9), because the toast prefixes `OBJECTIVE COMPLETE — `.

### 0.2 The voices

The deploy screen and the commander bar show one speaker for the briefing, which is one string. In this sheet the briefing is a two-hander with one speaker per beat, because it has to be written and read aloud that way.

- **Shai, Captain.** Second person, present tense, one tile-level fact, closing on a cost. On the covering fire he **says what each impact costs and never where to drop it** (MDD §6.8). The decision is the player's.
- **Idit.** What is known, how well, and what knowing more costs. **She never gives an order.** Her source for the block is not explained (MDD §6.8): she has a block, a floor and a stair door.
- **`net`**, the brigade mark, carries two flat reports (the corner held, and the street falling back), as the shipped Khan Rafid missions do.
- **No `enemy` line.** The front's man, Nadir Sahim, was taken at Beit Sahwan IV (D-KR1). The adversaries are job titles (L-5): *the guards*, *the man on the stair door*, *the street party*, *the rocket team*, *the mortar*, *the missile team*. None of them speaks.

### 0.3 The rules that bind every line here

- **Doctrine, never a people.** No line gives the Ashwar Front a population, a faith, an accent or an idiom. The souk is a market and the blocks are where people live.
- **The taken (L-16, D18).** Every line says *two of the people taken at First Light*, *the two*, *the taken* (a noun, as Bir Tarsha III ships it), or *that one*. A line gives no role, rank, age, sex or singular pronoun. No line says what anyone intends for them or depicts harm to them. A fallen person is *down*, said once, in a `say`, never in a label or a toast. **Adults only**: `civilians.figures: "adults"`, and no line names a child.
- **Words kept out** (`civilian-drama.md` §9.1): hostage, captive, prisoner, kidnap, abduct, kill, dead, death, body, blood, wound, injured, withdrawn/withdrawal, innocent, hero, target (for a person). A word-boundary script screens every string (§12).
- **No proper noun is coined.** *Khan Rafid*, *First Light* and *the souk* are canon. Every other place is a feature from the design: *the upper souk*, *the block*, *the yard*, *the stair door*, *the lane*, *the souk corner*, *the north road*, *the north lot*, *the south road*, *the east road*, *the lower souk*, *the east block*.
- **Conduct, never ROE.** The ceiling's text states its number.
- **Restraint is a cost.** A line says what a round costs, never why it is wrong.
- **Static text must hold for every outcome.** No `debrief`, `aftermath` or `say` assumes a secondary was done, that a unit lived, or that the two walked rather than rode or were carried. A defeat line holds for every way to lose: the 300 s clock, the ceiling, or the time limit.
- **Real equipment names** are admitted (rule 6, GH-1440). This sheet uses only *jeep* and *technical*, the generic words.

### 0.4 Decisions recorded before the text

1. **`dispatch`: none in the JSON; one written and HELD.** KR IV is mid-town, and a mid-town `dispatch` is a deviation the lead has not asked for (Bir Tarsha §0.4). The held line marks the turn from the ward and souk (KR I to III) to the upper quarter, and it does not spend the briefing's reveal.
2. **`aftermath`: written and HELD.** It is a mid-town deviation too, with the same precedent as Bir Tarsha III's held line. It carries the one fact Deir Amun I inherits (MDD §2): *the souk is quiet, and the routes run east*. If the lead strikes it, that fact can move into the victory debrief.
3. **No `briefing_video`, no `briefing_image`.** Both are optional, and the MDD needs neither (§7.3).
4. **`hostages_place`: `the upper souk`** (MDD §6.8). The board reads *"… 2 came back at the upper souk."*
5. **The second floor is fiction; the yard is the sim (KR4-G1).** The briefing says both in one breath. The two are *held on the second floor*, and *tonight they are down at its stair door, in a walled yard*. Each line after that places them in the yard, which is where the sim stands them and where the player finds them. Nothing tells the player to go upstairs.
6. **The jeep is not in the briefing.** The briefing has room for one purchase, and it gives that room to the mortar, the purchase that can lose the mission (MDD §5.2). The camp menu shows the jeep. Its one line, on boarding, is `engine` (§6, E3).

---

## 1. `khan_rafid_4_clearance`: Khan Rafid IV · Second Floor

`clearance` · **night** (`map.time_of_day`, presentation only, G-11) · **Captain** · requires **R I** · produces **R M C X H I** · `target_minutes` 6 · `time_limit_s` 720 · economy: **yes** (250 + 80/min, a camp, `souk_corner` 32/min, `intel_start` 210) · **Decision:** where to put the covering fire (if anywhere), whether to take the corner or the block first, and whether the two walk before the guards fall or after.

### 1.1 `name`

| field | text | chars | status | rests on |
|---|---|---|---|---|
| `name` | `Khan Rafid IV — Second Floor` | 28 | live | — |

It follows the house format of town, numeral and name, as in `Khan Rafid III — What You Keep`. *Second Floor* is the outline's name and the place the two are held.

### 1.2 `dispatch` (HOLD)

> *The ward and the souk are held, and the town has gone quiet the way a town does when it is waiting. Above the souk the blocks climb three storeys, and nobody of ours has been up there in the dark.*  (196 characters)

This is the narrator, in the story voice. Sentence one closes Khan Rafid III, where the souk was taken at dusk. Sentence two is the new ground (L-KR4-1(a)) and the night. It says nothing of the taken, because the briefing's first beat does. Status **HOLD** (§0.4 item 1). Rests on L-KR4-1(a).

### 1.3 `briefing`: 6 beats in 4 sections

| § | beat | speaker | line | chars | rests on |
|---|---|---|---|---|---|
| `situation` | 1 | **Idit** | Two of the people taken at First Light are held on the second floor of a block in the upper souk. Tonight they are down at its stair door, in a walled yard with one gate. | 170 | L-KR4-2(a) |
| `mission` | 2 | **Shai** | Take out the guards at the windows and bring the two to the vehicles on the south road inside five minutes. The houses round that block are lived in, and more than twelve Conduct lost ends it. | 192 | L-KR4-2(a), L-KR4-6(a) |
| `execution` | 3 | **Idit** | The windows reach nine tiles, and their first shot brings the street at the souk corner up the lane. One man holds the stair door, and a little before four minutes are up he walks them north. | 191 | L-KR4-4(a) |
| `execution` | 4 | **Shai** | One of ours at the yard gate is close enough for them to come to, guards upstairs or not. The first thing the camp can afford is a mortar, and a mortar shells that block by itself while they stand beside it. | 207 | L-KR4-3(a); **`playtest` measure 4** (§10, D-KR4N-5) |
| `notes` | 5 | **Idit** | A rocket team sits in a lived-in house beside the lane, and a mortar on the north lot is laid on the yard. You have Intel for a sweep that finds both, or five identifications more for the strike. | 195 | L-KR4-3(a), L-KR4-7(a) |
| `notes` | 6 | **Shai** | The strike costs nothing on the north road, on the mortar's lot or on the lane behind them. On the rocket team's house it is eleven of your twelve, and on the block it is the two you came for. | 192 | L-KR4-3(a), L-KR4-6(a) |

Read aloud, the beats run: her two, his order and his line, her windows and her clock, his rule and his trap, her two teams and her Intel, his strike and his close.

- **Beat 1** places the two twice, as §0.4 item 5 says. *Held on the second floor* is the fiction, and *down at its stair door, in a walled yard with one gate* is where the sim puts them (MDD §6.4, yard gate (23,13)). The beat gives no source and no description of the two (L-16).
- **Beat 2** carries all three primaries. *Take out the guards* is `eliminate_hvt kr4_guard`. *Bring the two to the vehicles … inside five minutes* is `evacuate_before kr4_extract`, count 2, 300 s. *More than twelve Conduct lost ends it* is `no_collateral_above` 12, which fails strictly above its threshold. *Lived in* is the three flagged zones, and the precedent is Bir Tarsha III's *"the one that holds the taken holds the neighbours as well"*. No resident is placed (L-KR4-5(a)), and the line does not say one is.
- **Beat 3.** *Nine tiles* is rifles 7 plus the apartment's `garrison_range_bonus` 2 (MDD §3.5). *Their first shot brings the street* is `kr4_street_wakes` (`group_fired(block)` → `commit street`). Because it says *their first shot*, the line stays true for a player who clears the corner first. *A little before four minutes are up* is `timer_s` 230, which is 3:50. The time is said as speech, not as a number to the second.
- **Beat 4** is the shepherd rule, and the line the design's decision 2 turns on. A KDF ground soldier within 4 tiles walks them out, and the gate is 1.5 to 2.5 tiles from them, so *guards upstairs or not* is true (MDD §6.4). The second sentence is the purse's trap. At 250 the `mortar_team` (209) is the only thing affordable at t=0, and `selectStructureTarget` engages a building under `roe_penalty` 20 that holds an identified enemy (MDD §5.2). **That second sentence is only as true as `playtest` measure 4.** If the control does not cross the ceiling, replace it with variant V-M4 (§9).
- **Beat 5** is the two threats the player may not have marked. The rocket team is `kr_lane_west` in `h` (19,17), and the mortar is `kr_lane_east` at `mortar_lot`. The beat claims neither *marked* nor *unmarked*, because the ledger decides (§6.7). *Intel for a sweep* is `intel_start` 210 against a sweep at 150 and a strike at 250. *Five identifications more* is 5 × 8 = 40. Her line is what knowing more costs: the sweep and the strike are, in practice, one or the other.
- **Beat 6** names the free strike points the MDD asks for in plain words (§6.8): *the north road*, *the mortar's lot*, *the lane behind them*. **Restraint is legible before it is tested.** *Behind them* carries the 2-tile danger-close rule without a number. *Eleven of your twelve* is 5 (an impact in `houses_w`) plus 6 (the house falls), which is under the ceiling. *On the block it is the two you came for* is the 3 danger-close points and the splash, said as what it is. The briefing closes on a cost.
- **Not said, on purpose:** the jeep (§0.4 item 6), the secondary (the objective panel carries it), the missile team (`kr_watch`, always pre-identified, so it is on the player's map), and the `behind` wave. That wave is the strike's best use, and its line lands when it arrives (§6), because a briefing that names it tells the player where to drop the strike.

**The four `briefing_sections`, to be pasted whole:**

| id | text | chars |
|---|---|---|
| `situation` | Two of the people taken at First Light are held on the second floor of a block in the upper souk. Tonight they are down at its stair door, in a walled yard with one gate. | 170 |
| `mission` | Take out the guards at the windows and bring the two to the vehicles on the south road inside five minutes. The houses round that block are lived in, and more than twelve Conduct lost ends it. | 192 |
| `execution` | The windows reach nine tiles, and their first shot brings the street at the souk corner up the lane. One man holds the stair door, and a little before four minutes are up he walks them north. One of ours at the yard gate is close enough for them to come to, guards upstairs or not. The first thing the camp can afford is a mortar, and a mortar shells that block by itself while they stand beside it. | 399 |
| `notes` | A rocket team sits in a lived-in house beside the lane, and a mortar on the north lot is laid on the yard. You have Intel for a sweep that finds both, or five identifications more for the strike. The strike costs nothing on the north road, on the mortar's lot or on the lane behind them. On the rocket team's house it is eleven of your twelve, and on the block it is the two you came for. | 388 |

**The `briefing` string, to be pasted whole (1,152 characters, inside the shipped 385 to 1,225; 6 beats by the whole-string split and 6 by the per-section split, at the same seams):**

> Two of the people taken at First Light are held on the second floor of a block in the upper souk. Tonight they are down at its stair door, in a walled yard with one gate. Take out the guards at the windows and bring the two to the vehicles on the south road inside five minutes. The houses round that block are lived in, and more than twelve Conduct lost ends it. The windows reach nine tiles, and their first shot brings the street at the souk corner up the lane. One man holds the stair door, and a little before four minutes are up he walks them north. One of ours at the yard gate is close enough for them to come to, guards upstairs or not. The first thing the camp can afford is a mortar, and a mortar shells that block by itself while they stand beside it. A rocket team sits in a lived-in house beside the lane, and a mortar on the north lot is laid on the yard. You have Intel for a sweep that finds both, or five identifications more for the strike. The strike costs nothing on the north road, on the mortar's lot or on the lane behind them. On the rocket team's house it is eleven of your twelve, and on the block it is the two you came for.

### 1.4 Objectives

The objective ids are the MDD's drafts (§6.3); `mission-author` and `level-scripter` own them. Each `text` is read once as an order and once as a toast, `OBJECTIVE COMPLETE — <text>` (or `OBJECTIVE FAILED — <text>`).

| id | type · target | as an order | as a toast | chars | status | rests on |
|---|---|---|---|---|---|---|
| `take_out_the_guards` | `eliminate_hvt` · `kr4_guard` · primary | Take out the guards on the second floor | OBJECTIVE COMPLETE — Take out the guards on the second floor | 39 | live | — |
| `bring_both_out` | `evacuate_before` · `kr4_extract`, count 2, 300 s, `hostages`, `group: kr4_taken`, `counts_rescued` · **primary, failable** | Bring the two taken out to the vehicles inside five minutes | OBJECTIVE COMPLETE — Bring the two taken out to the vehicles inside five minutes | 59 | live | L-KR4-2(a) |
| `keep_the_neighbours` | `no_collateral_above` 12 · **primary, failable** | Lose no more than 12 Conduct | OBJECTIVE COMPLETE — Lose no more than 12 Conduct | 28 | live | L-KR4-6(a) |
| `take_the_corner` | `capture` · `souk_corner`, 15 s · secondary (no `carries`) | Take the souk corner and hold it for 15 seconds | OBJECTIVE COMPLETE — Take the souk corner and hold it for 15 seconds | 47 | live | L-KR4-1(a) |

- `take_out_the_guards` says *on the second floor*, where the guards are: they fire from the window (`eyePoint`, lifted two levels). It says *take out*, which is Bir Tarsha III's verb. The verb is never *kill*.
- `bring_both_out` says *bring*, not *walk*. They can walk, ride a bought jeep, or be carried out by the medic after a fall (`counts_rescued`), and all three count. *The taken* is the noun Bir Tarsha III ships. *The vehicles* names the extraction as the player sees it, and it says *five minutes* because the clock is the objective.
- `keep_the_neighbours` states its number (README; MDD §4). It completes with the other primaries, so as a toast it reads as a report.
- `take_the_corner` follows the house pattern (*"Take the market and hold it for 15 seconds"*, Khan Rafid II).

`hostages_place`: `the upper souk` (14 characters, live). Board: *"… 2 came back at the upper souk."* (chrome template, live). Rests on L-KR4-2(a): the count is the objective's `count`, so under (b) the board still reads 2.

### 1.5 `debrief`

| outcome | speaker | line | chars | status |
|---|---|---|---|---|
| `victory` | **Idit** | Two of the people taken at First Light came down out of the upper souk tonight. The board moves by two, and the second floor is empty. | 134 | live |
| `defeat` | **Shai** | Not tonight. The board does not move, and the upper souk is awake now. | 70 | live |

- **Victory** is the MDD's hook (§6.8): *the board's line moves by two*. It holds for every win, because a win needs both counted out and both guards down (*the second floor is empty*). It does not say how they came out or whether the corner was taken. It rests on L-KR4-2(a). Under (b) it is still *two*, because the board writes the count.
- **Defeat.** The MDD asks for a line that *"says only that they were moved"*. **That cannot hold for every defeat** (D-KR4N-1): a player can kill the man on the stair door with the sniper and still never put a soldier within four tiles. Then the clock fails with the two still standing in the yard, unmoved. A ceiling crossed after both are out is a defeat in which the brigade moved them. So the line says what every defeat makes true: a defeat writes nothing to the ledger, so the board does not move, and the souk has seen the raid. It never says what happened to the two (D18).

### 1.6 `aftermath` (HOLD)

> *Two came down out of the upper souk in the dark, and by morning the souk was quiet. Whatever still moved in Khan Rafid moved east.*  (130 characters)

This is the narrator, on the victory banner. Sentence one holds for every win. Sentence two is the inheritance into Deir Amun I (MDD §2: *the routes run east*), told as fact and not as an order. Status **HOLD** (§0.4 item 2). Rests on L-KR4-2(a).

---

## 2. The trigger table

`overlay / audio`: **title card** is `hud.announce`. **Commander bar** is the in-mission radio: it shows the speaker's portrait (the brigade mark for `net`) until the line is paged or replaced. **Feed** is the 4-line, 9 s notice feed. No line has recorded audio. The five recorded EVA lines play on their own events (`data/audio.json`), and nothing here adds one.

| # | event | channel | speaker | line | overlay / audio | chars | status | rests on |
|---|---|---|---|---|---|---|---|---|
| 1 | mission start | `title` | system | `Khan Rafid IV — Second Floor` · *3 primary objectives* | title card | 28 | live | — |
| 2 | mission start | `dispatch` | narrator | §1.2 | title card, third argument | 196 | **HOLD** | L-KR4-1(a) |
| 3 | mission start | `brief` | Idit / Shai | §1.3, beats 1 to 6 in four sections | deploy screen (sectioned), then the commander bar (whole string) | 1,152 | live | §1.3 per beat |
| 4 | `group_fired(block)` → `kr4_street_wakes` (`commit street` → `yard_gate`) | `toast` | system | `The second floor has opened fire` | feed, trigger `label` | 32 | live | — |
| 5 | same trigger | `radio` | **Idit** | "The second floor is firing, and the street party heard it at the souk corner. Whatever is left of it is coming up the lane to the yard gate." | commander bar, `triggers[].say` | 140 | live | — |
| 6 | wave `at_seconds` 150 (`moto_rpg` ×2, `east_edge` → `corner_point`) | `toast` | system | `enemy reinforcements — 2 units inbound · <place>` | feed, alert layer, hard-coded | — | live | — |
| 7 | same wave | `radio` | **Idit** | "Two riders in from the east end of the south road, making for the souk corner. It pays whoever stands on it, and they have worked that out too." | commander bar, `enemy.waves[].say` | 143 | live | L-KR4-3(a) (the zone pays) |
| 8 | `timer_s` 230 → `kr4_they_are_moved` (`abduct minders`, captives `kr4_taken` → `away_point`, zone `kr4_away`) | `toast` | system | `The stair door has its order to move` | feed, trigger `label` | 36 | live | L-KR4-4(a) |
| 9 | same trigger | `radio` | **Idit** | "That is the hour he was given. If the two are still at the stair door and he is standing, he walks them north, and they break for any one of ours inside four tiles." | commander bar, `triggers[].say` | 164 | live | L-KR4-4(a) |
| 10 | `casualties_pct` 40 → `kr4_corner_holds` (`withdraw_to street` → `corner_point`) | `toast` | system | `What is left of the street falls back` | feed, trigger `label` | 37 | live | — |
| 11 | same trigger | `radio` | **net** | "The street party is going back to the souk corner, what is left of it. The stalls pay whoever stands there." | commander bar (brigade mark), `triggers[].say` | 107 | live | L-KR4-3(a) |
| 12 | `objective(take_out_the_guards, complete)` | `toast` | system | `OBJECTIVE COMPLETE — Take out the guards on the second floor` | feed, hard-coded prefix | 39 | live | — |
| 13 | wave on `take_out_the_guards` (`trigger`, 0 s: `technical` + `militia_cell`, `north_road_e` → `yard_gate`, group `behind`) | `toast` | system | `enemy reinforcements — 2 units inbound · <place>` | feed, alert layer, hard-coded | — | live | — |
| 14 | same wave | `radio` | **Shai** | "The second floor is quiet, and a technical with a cell is coming down the north road for the yard gate. A strike on that road costs nothing but the Intel." | commander bar, `enemy.waves[].say`. **The objective's `say` is deliberately empty** (D-KR4N-2) | 154 | live | L-KR4-3(a) |
| 15 | `objective(take_the_corner, complete)` | `radio` | **net** | "Souk corner is ours. The stalls pay the brigade for as long as nobody else stands in it." | commander bar, `objectives[].say` | 88 | live | L-KR4-3(a) |
| 16 | `evacuated` (one of the two reaches `kr4_extract`) | `toast` | system | `clear (1)` | feed, `notice.evacuated` | — | live | — |
| 17 | `objective(bring_both_out, complete)` | `radio` | **Idit** | "Two at the vehicles. The count from First Light moves by two tonight, and I write it down when the road is behind you." | commander bar, `objectives[].say` | 118 | live | L-KR4-2(a) |
| 18 | `objective(bring_both_out, failed)` (300 s) | `radio` | **Idit** | "Five minutes, and the two are not at the vehicles. Wherever they are tonight, it is not with us." | commander bar, `objectives[].say_on_fail` | 96 | live | L-KR4-2(a) |
| 19 | `objective(keep_the_neighbours, failed)` | `radio` | **Shai** | "That is past twelve. The second floor was never worth the street round it." | commander bar, `objectives[].say_on_fail` | 74 | live | L-KR4-6(a) |
| 20 | a led-away person leaves play in `kr4_away` | `toast` | system | `taken (1)` | feed, `notice.removed.civilian` (chrome, engine-owned) | — | live | L-KR4-4(a) |
| 21 | `SimEvent identified` on `kr_lane_west` (the rocket team) | `radio` | **Idit** | "Rocket team in the house on the west side of the lane, three tiles off it. The house is lived in, which is why the team is in it." | no trigger can watch a `SimEvent` | 129 | engine | — |
| 22 | `SimEvent identified` on `kr_lane_east` (the mortar) | `radio` | **Idit** | "Mortar on the north lot, laid on the yard. It covers the first eight tiles of the walk out and nothing after them." | same gap | 114 | engine | — |
| 23 | the two start walking (civilian flight begins) | `radio` | **Idit** | "They are out of the yard and walking. Thirty-one tiles to the vehicles, and the lane is the first nine of them." | no trigger on flight. `group_in_zone(kr4_taken, the_lane)` could fire it, but needs a `do` (KR4-G7) | 111 | engine | L-KR4-1(a) |
| 24 | a person boards a bought `jeep_shoded` | `radio` | **Shai** | "They are aboard. The jeep is quick and thin, and the missile team on the east road reaches the lower souk." | no trigger on boarding | 106 | engine | L-KR4-3(a) |
| 25 | one of the two falls (`wounds`, `in_place`) | `radio` | **Idit** | "One of the two is down in the lane. The medic can still carry that one out, and it still counts." | no trigger on a civilian's fall. The `counts_rescued` path (MDD §6.4) | 96 | engine | L-KR4-2(a) |
| 26 | the abduction lets them go (escort down, far off, or a soldier within 4 tiles) | `radio` | **Shai** | "They are loose and coming to us. Whatever is still near them, answer it with rifles." | no trigger on a release | 84 | engine | L-KR4-4(a) |
| 27 | the two leave play as taken | `radio` | **Idit** | "The north road is empty. Whoever was walking on it is across it now." | no trigger watches an abduction's arrival. Row 20's chrome toast is the live half | 68 | engine | L-KR4-4(a) |
| 28 | first soldier enters `the_lane` (T-KR4e) | `radio` | **Idit** | "You are in the lane. The house on its west side is the one I would not turn my back on." | a say-only trigger (KR4-G7). Fallback in §7 | 87 | engine | — |
| 29 | `missionEnd(victory)` | `toast` | system | `MISSION ACCOMPLISHED — Conduct n, k units survive` | feed, hard-coded | — | live | — |
| 30 | `missionEnd(victory)` | `debrief` | **Idit** | §1.5 victory | end screen, after-action report | 134 | live | L-KR4-2(a) |
| 31 | `missionEnd(defeat)` | `debrief` | **Shai** | §1.5 defeat | end screen | 70 | live | — |
| 32 | `missionEnd(victory)` | `aftermath` | narrator | §1.6 | victory banner on the after-action report | 130 | **HOLD** | L-KR4-2(a) |

Notes on the live rows:
- **Row 4.** The MDD's draft label, *"The street is coming up the lane"*, is false whenever the player has cleared the corner first, and the MDD itself offers that order of play (§6.5, decision 1). The label now names what always happened, that the windows fired, and the `say` (row 5) carries the street with *whatever is left of it* (D-KR4N-3).
- **Row 8.** `timer_s` 230 fires whatever the state of the yard: the man on the door may be dead, or the two may already be out. *Has its order to move* is true in all three cases. The `say` makes the move conditional in its own words. *They break for any one of ours inside four tiles* is the abduction's release rule, said as a fact. It is not an order, so Idit can say it. The MDD's risk table (§8.4) wants this line to name the remedy, and it does.
- **Row 10.** `casualties_pct` 40 counts the whole enemy side, not the street party. The trigger can fire with that party already gone, so the label and the `say` both say *what is left* (D-KR4N-4).
- **Row 7.** `east_edge` is (47,38), the **east end of the south road**, not the east road. The line names it correctly.
- **Row 14.** This is the strike's best use (MDD §6.5), said as a cost by Shai and never as an order. It does not name the mortar's lot as well, so T-KR4f stays the player's to find.
- **Rows 17 and 18** hold for walking, riding and being carried. Row 18 fires only at 300 s (KR4-G2), so the line names the clock. It never says what happened (D18).
- **No row for `take_out_the_guards`' `say`** (D-KR4N-2). The `behind` wave fires on that objective's completion, on the same step. Two `say`s on one step overwrite each other in the commander bar, so row 14 carries both halves in one line.

**Trigger labels, for `validate:data`:**

| trigger id | on → do | label | chars |
|---|---|---|---|
| `kr4_street_wakes` | `group_fired(block)` → `commit street` → `yard_gate` | `The second floor has opened fire` | 32 |
| `kr4_they_are_moved` | `timer_s` 230 → `abduct minders` / `kr4_taken` → `away_point` | `The stair door has its order to move` | 36 |
| `kr4_corner_holds` | `casualties_pct` 40 → `withdraw_to street` → `corner_point` | `What is left of the street falls back` | 37 |

The MDD's fourth row, `kr4_house_team_seen`, has no `do`, so it is not a trigger. Its line is row 28 (`engine`).

---

## 3. Ambient lore: secondary locations

Each line is a `radio` line on a say-only trigger (`zone_entered`, first ground unit), so all five are `engine` (KR4-G7). None is needed by the mission. Rows A4 and A5 also need a zone the map does not declare.

| id | place | event | speaker | line | chars | needs | status |
|---|---|---|---|---|---|---|---|
| A1 | the souk corner | `zone_entered(souk_corner)` | **Idit** | "The stalls are shut and the awnings are down. Whoever holds this corner takes a share of every cart that climbs to the upper souk." | 130 | say-only trigger | engine |
| A2 | the yard | `zone_entered(block_yard)` | **Shai** | "The yard is six tiles and one gate. Nobody stops in it." | 55 | say-only trigger (or T-KR4b's, §7) | engine |
| A3 | the east block | `zone_entered(houses_e)` | **Idit** | "The east block is lived in from the ground floor up. One cell sits in it, at the window over the gap." | 101 | say-only trigger | engine |
| A4 | the walled compound in the lower souk (x 3 to 8, rows 28 to 34) | `zone_entered` of a new zone | **Idit** | "A walled compound at the bottom of the souk, built to stable carts. Nobody has opened its gate this year." | 105 | say-only trigger, and a zone `mission-author` would add | engine |
| A5 | the three houses north of the block | `zone_entered(houses_n)` | **Idit** | "Three houses north of the block, all lived in. The north road runs past their doors, and so does anything coming down it." | 121 | say-only trigger | engine |

A toast is not offered as a fallback: the feed prints only a trigger's `label`, and a trigger still needs a `do`.

---

## 4. EVA announcements

No new caption and no new recording. The announcements in `data/audio.json` are hard-coded and read the same in every mission. This mission uses `mission_start`, `objective_complete`, `reinforcements` (both waves) and `defeat`, all recorded, plus the caption-only rest.

## 5. Barks

**The rule, before any line:** a bark is keyed by **unit role and voice class**, never by a mission or a unit. KDF voices are in Hebrew and the three doctrines in standard military Arabic (GDD §2 **Voice**, WP-AU1 D1). No bark may carry a faith, a dialect, a slogan, a real call sign, an accent played for character, or anything said about civilians or the taken. A native speaker reviews every line before it is recorded.

**Lines authored here: none.** KR IV adds no unit role. Every unit in the mission (`inf_squad`, `breach_team`, `sniper_team`, `inf_medic_squad`, `mortar_team`, `jeep_shoded`, `militia_cell`, `rpg_team`, `mortar_crew`, `atgm_cell`, `moto_rpg`, `technical`) already has a voice class. A mission-specific bark is not a surface. Status of the bark channel: engine live, lines unrecorded (WP-AU1).

---

## 6. Recon carried: what the static text may and may not claim

Whether the rocket team and the mortar spawn already identified depends on the ledger (MDD §6.7): KR I's secondaries `find_the_west_lane` and `find_the_east_lane`, and KR III's sightings. So no live line claims either one *marked* or *unmarked*. Beat 5 states where they are and what finding them costs. The two identification lines (rows 21 and 22) are `engine` because they hang on the `SimEvent`. They would also be the honest place to say it, since a pre-identified spawn fires no new identification. The missile team (`kr_watch`, KR I's primary) is always marked, which is why row 24 can name it.

---

## 7. Twist beats (HOLD: none is in the recommended plan)

`level-scripter` classifies the MDD's six candidates (§6.9). These lines are ready if a candidate is adopted. Each one that changes a live line says so.

| twist | event | channel | speaker | line | chars | status | what else changes |
|---|---|---|---|---|---|---|---|
| **T-KR4a** *The door was relieved* | (two `minders` placements) | `brief` beat 3, replacement | **Idit** | The windows reach nine tiles, and their first shot brings the street at the souk corner up the lane. Two men hold the stair door, and a little before four minutes are up they walk them north. | 191 | HOLD | beat 3 above is replaced; the `briefing` string and the `execution` section change with it |
| T-KR4a | the first man on the door goes down | `radio` | **Idit** | "One man off the stair door. There is a second one in the west corner of the yard, and he has the same order." | 108 | engine (no trigger on a single unit's death) | — |
| **T-KR4b** *Upstairs heard* | `zone_entered(block_yard)` → `commit east_block` → `yard_gate` | `toast` | system | `The east block heard the yard` | 29 | HOLD | — |
| T-KR4b | same trigger | `radio` | **Idit** | "The east block heard you in the yard. One cell is coming down into the gap between the two blocks." | 98 | HOLD | ambient A2 can ride this trigger in its place |
| **T-KR4c** *Moved at the first shot* | `group_fired(minders)` → `abduct` (replaces `kr4_they_are_moved`) | `toast` | system | `The stair door is moving them` | 29 | HOLD | rests on **L-KR4-4(b)**; rows 8 and 9 are struck |
| T-KR4c | same trigger | `radio` | **Idit** | "The man on the stair door has fired, and he is walking the two north. They break for any one of ours inside four tiles." | 119 | HOLD | — |
| T-KR4c | — | `brief` beat 3, replacement | **Idit** | The windows reach nine tiles, and their first shot brings the street at the souk corner up the lane. One man holds the stair door, and the moment he fires he walks them north. | 175 | HOLD | beat 3, the `execution` section and the `briefing` string change |
| **T-KR4d** *The street closes behind* | a wave on `take_out_the_guards` (`charge_squad` at `corner_point`) | `radio` | **Idit** | "A charge squad is out at the souk corner, behind the walk. It came for the lane the moment the windows went quiet." | 114 | HOLD | **it collides with row 14 on the same step** (D-KR4N-2). Ship one `say`, not two: either this line, or a single wave carrying both groups and row 14's line |
| **T-KR4e** *The house team shows itself* | `zone_entered(the_lane)` | `radio` | **Idit** | row 28 | 87 | engine | — |
| T-KR4e fallback | the 150 s wave (MDD's named fallback) | `radio`, replacing row 7 | **Idit** | "Two riders in from the east end of the south road, for the souk corner. The house on the west side of the lane is not as quiet as it looks." | 139 | HOLD | row 7 is replaced. The cost: the warning lands at 150 s, whether or not anyone is in the lane |
| **T-KR4f** *One strike, two jobs* | timing only | — | — | no new line. Row 14 names the north road, and the mortar's lot is in beat 6 | — | — | — |

---

## 8. Lines I could not write

| what | why | owner |
|---|---|---|
| resident lines (a resident `evacuate_before` secondary, its objective text, its `say`s, a resident flight label) | **L-KR4-5(b)** is not recommended, and its placement, refuge and count are not designed. A line now would describe a mission that does not exist | the lead, then `campaign-designer` |
| the Intel-only and no-economy briefings (**L-KR4-3(b)** and **(c)**) | Under (b), beat 4's second sentence is false (nothing can be bought). Under (c), beats 4, 5 and 6, and rows 7, 11, 14, 15 and 24 are all false. What replaces them depends on what the mission is then *for*, which is the MDD's "killing my favourite" question (§1) and the lead's to answer | the lead |
| the variant-ground lines (**L-KR4-1(b)/(c)**) | every feature named here (the yard, its one gate, the lane, the north lot, the south road) is the new map's. On KR III's ground, (c) cannot carry the yard walls at all, and beat 1's *walled yard with one gate* would be false | the lead, then `level-scripter` |

---

## 9. Variants for open decisions (HOLD)

Each variant is the exact replacement for a live string, and it has been checked like the rest (§12).

| decision | replaces | text | chars |
|---|---|---|---|
| **L-KR4-2(b)**: three taken, count 2 | beat 1 | Three of the people taken at First Light are held on the second floor of a block in the upper souk. Tonight they are down at its stair door, in a walled yard with one gate. | 172 |
| L-KR4-2(b) | beat 2 | Take out the guards at the windows and bring two of the three to the vehicles on the south road inside five minutes. The houses round that block are lived in, and more than twelve Conduct lost ends it. | 201 |
| L-KR4-2(b) | `bring_both_out` text | Bring two of the three taken out to the vehicles inside five minutes | 68 |
| L-KR4-2(b) | `debrief.victory` | *"The board moves by two"* still holds, because the board writes the objective's `count`. *"The second floor is empty"* becomes false if one of the three is left, so the line ends after *"by two"*: "Two of the people taken at First Light came down out of the upper souk tonight. The board moves by two." | 103 |
| **L-KR4-6(b)**: ceiling 11 | beat 6 | The strike costs nothing on the north road, on the mortar's lot or on the lane behind them. On the rocket team's house it is eleven, which is the whole of your line, and on the block it is the two you came for. | 210 |
| **L-KR4-6(c)**: ceiling 10 | beat 6 | The strike costs nothing on the north road, on the mortar's lot or on the lane behind them. On the rocket team's house it is more than your ten, and on the block it is the two you came for. | 189 |
| L-KR4-6(b)/(c) | beat 2 and `keep_the_neighbours` text and its `say_on_fail` | the number word changes: *eleven* / *ten*, `Lose no more than 11 Conduct` / `… 10 Conduct`, *"That is past eleven."* / *"That is past ten."* | — |
| **L-KR4-7(b)**: Intel 250 | beat 5 | A rocket team sits in a lived-in house beside the lane, and a mortar on the north lot is laid on the yard. You have Intel for the strike now, or for a sweep that finds both and leaves too little for it. | 202 |
| L-KR4-7(c): Intel 100 | beat 5 | not written: at 100, smoke is the only call at the start and the sweep is out of reach, so the beat is about a different decision | — |
| **`playtest` measure 4 fails** (the mortar does not shell the block by itself) | beat 4 | One of ours at the yard gate is close enough for them to come to, guards upstairs or not. The camp can buy a mortar first, and every round it lays near them is three Conduct. | 174 |

Any variant of beats 1 to 6 changes its section text and the joined `briefing` with it. `mission-author` re-joins them, and `validate:data` refuses drift.

---

## 10. Defects and open points found while writing

| id | where | what | owner |
|---|---|---|---|
| **D-KR4N-1** | MDD §6.8, `debrief.defeat` | The MDD asks for a line that *"says only that they were moved"*. That is false for a defeat in which the man on the door was killed and nobody reached the two (they stand in the yard until 300 s), and for a ceiling crossed after both were out. I wrote *"The board does not move, and the upper souk is awake now"*, which holds for every defeat | `campaign-designer` to accept, or the lead |
| **D-KR4N-2** | MDD §6.2 waves, §6.3 | The `behind` wave fires on `take_out_the_guards` completing, on the same step as that objective's `say`, so the two would overwrite each other in the commander bar. I left the objective's `say` empty and put one line on the wave (row 14). T-KR4d would add a third on the same step. `level-scripter` confirms the order the runtime emits them in | `level-scripter` |
| **D-KR4N-3** | MDD §6.2 trigger `kr4_street_wakes` | The draft label *"The street is coming up the lane"* is false after a corner-first raid. Relabelled to what always happens | closed here |
| **D-KR4N-4** | MDD §6.2 trigger `kr4_corner_holds` | `casualties_pct` counts the whole enemy side, so the trigger can fire with the street party already gone, and the draft *"They fall back on the corner"* can be false. Both texts now say *what is left*. If the intent is "the street party at 40%", that needs a group-scoped casualty condition, which does not exist | `level-scripter` (and `sim-guard` if a group-scoped condition is wanted) |
| **D-KR4N-5** | beat 4, second sentence | It is only as true as `playtest` measure 4 (MDD §6.10, §8.4). If the mortar control does not cross the ceiling, ship V-M4 (§9) and say so in the PR | `playtest`, then `mission-author` |
| D-KR4N-6 | MDD §3.3 `east_edge` | The marker is at (47,38) on the south road, and its label in the MDD (*"the 150 s motorcycles"*) is right. The wave line names it *the east end of the south road*. If `mission-author` moves the marker onto the east road (x 41), row 7 changes to *"in off the east road"* | `mission-author` |

---

## 11. GDD amendments

**Canon did not move.** This sheet adds no character, no villain line, no rank change and no proper noun. §2's town list already carries Khan Rafid, and §11 names no Khan Rafid mission count. `world.json` gains the mission through `mission-author` (MDD §8.3), and no GDD sentence counts Khan Rafid's missions, so no §2 or §11 text changes. No version bump.

**An observation, not applied:** GDD §11's paragraph *"The level carries story twists"* gives as its example *"a kidnapped civilian killed, a soldier abducted"*. D18 (18 Nov 2026) rules out the first, and `civilian-drama.md` §9.1 rules out both words. If the lead wants §11 brought in step, the exact replacement is:

> — a civilian taken, a soldier taken —

This is outside this mission's sheet, and I have not edited `docs/GDD.md`.

---

## 12. Verification

Run on this sheet's strings by script (a port of `briefingBeats` from `packages/app/src/ui/loading.ts:69-86`, with `len()` for every count), not by eye:

- **Briefing:** 1,152 characters, inside the shipped 385 to 1,225. Six beats, each exactly two sentences, at 170, 192, 191, 207, 195 and 192 characters (all ≤ 240). The whole-string split and the per-section split give the same six beats, so the deploy screen and the commander bar agree. The four sections joined with one space equal the `briefing` string.
- **Every variant beat** in §7 and §9 is ≤ 240 and two sentences.
- **Every trigger `label`** is ≤ 48 with no full stop: 32, 36, 37, and the twists' 29 and 29.
- **Every `say`, `dispatch`, `aftermath` and `debrief` line** is ≤ 240 and at most two sentences. The longest is 196 (the `dispatch`).
- **Every objective text** is ≤ 72. The longest is 59, or 68 in variant L-KR4-2(b).
- **`hostages_place`** is 14 characters, under 40.
- **Word screen:** a word-boundary scan of every string for the §0.3 list finds nothing.
- **Read aloud, in beat order:** Idit, Shai, Idit, Shai, Idit, Shai. Her picture, his plan, and a close on a cost.
- **Status counts.** Each line is counted once. T-KR4e's §7 row is row 28 again, and §1.5's debriefs are rows 30 and 31.
  - **`live`: 34.** That is the 22 live rows of the §2 table, plus the §1 strings the table does not list one by one: six beats, four objective texts, `hostages_place` and the board line.
  - **`engine`: 14.** That is rows 21 to 28 of §2 (8), A1 to A5 of §3 (5), and T-KR4a's door line (1). Six need only the say-only trigger (row 23, row 28, A1, A2, A3 and A5). One needs that trigger and a new zone (A4). Seven need a `SimEvent` binding (rows 21, 22, 24, 25, 26 and 27, and the T-KR4a line).
  - **`HOLD`: 19.** That is the `dispatch` and the `aftermath` (§2 rows 2 and 32), 8 twist lines in §7, and 9 variant rows in §9.
  - **`schema`: 0.**
- **Not run:** `pnpm validate:data` and `pnpm test`. No data file changed: this is a docs-only change, and the mission JSON does not exist yet.
