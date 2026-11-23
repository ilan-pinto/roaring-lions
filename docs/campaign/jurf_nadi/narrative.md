# Jurf Nadi: Narrative Trigger Sheet

**Act IV · The Return · the Marj Strip · Ashwar Front · *The Long Ground*, town 3 of 4 new and the first town of Act IV. Shai Hammai is a Colonel (5 stars) in all four missions and is not promoted here (L-3). He is handed the brigade, and the callsign Ari Actual comes with it at the act's start (L-6).**

**Date:** 2026-11-21 · **Author:** `narrative-designer` · **Status:** authored text, written against a **proposal**. The town's Mission Design Document (`docs/campaign/jurf_nadi/design.md`) is waiting for the lead to sign its §9 (L-JN1 to L-JN11). Every line here is written against the **recommended** option of each decision. A line that rests on a decision names it in its *rests on* column. §8 holds the alternate lines for the options that are not recommended, where an alternate can be written.

**Nothing in this pass was applied to any data file.** None of the four `data/missions/jurf_nadi_*.json` files exists, no `jurf_nadi` map exists, and the town is not in `world.json` or `mission.schema.json`'s `town` enum (MDD G-10). There is no `name`, `briefing` or `objectives[].text` to edit, so `pnpm validate:data` has nothing in this sheet to check. `mission-author` pastes every string below when the files land. The re-brief in §9 and the GDD block in §10 are exact text, also unapplied, for the reasons given there.

**Upstream:** `docs/campaign/jurf_nadi/design.md` (all of it, including §9). `docs/campaign/the_long_ground/arc-outline.md` §2 rows 12 to 15, §3 "Jurf Nadi", §10 PO-3. **Contract:** `docs/campaign/README.md`. **Canon:** `docs/campaign/storyline.md` §0.1 (D9, D12, D18), §2.1 to §2.4, and `docs/GDD.md` §2 and §11. **Register:** `docs/campaign/civilian-drama.md` §9.1 and the T2 template (§9.3). **Format:** the Bir Tarsha and Qasr Liwan sheets.

**Downstream:**
- `mission-author`: four `name`s, four briefings with their `briefing_sections`, 15 objective texts, one `dispatch`, one `aftermath`, eight `debrief` lines and every `say`; the Wadi Halam V `aftermath` re-brief (§9.1).
- `level-scripter`: the trigger ids, labels and bindings, and the defects found while writing (§11, D-JN1 to D-JN9).
- `sim-guard`: the say-only trigger that the ambient lore needs (G-N1, carried from the Qasr Liwan sheet), and a trigger on a released captive (§11).
- `render-vfx`: nothing new.

---

## 0. How to read this sheet

### 0.1 Status vocabulary

| status | means |
|---|---|
| `live` | the surface exists in shipped code. The text reaches a player the moment `mission-author` pastes it into the named field |
| `engine` | nothing can fire the line today: a line on a `SimEvent`, on a captive's release, on a route opening, or on a say-only trigger |
| `HOLD` | written and held for the lead: a line for an option that is not recommended (§8), or a deviation from house practice the lead can strike |

The task's three words are `live`, *needs engine* and `HOLD`. The sheet writes `engine` for *needs engine*, the word the earlier sheets use. **`schema` is 0 in this sheet.** Every `say` field, `group`-scoped `evacuate_before` (E3), `counts_rescued` (E12) and the `abduct` action (E8) is in `mission.schema.json` and `mission.ts` on this tree.

**The *rests on* column.** Every line rests on **L-JN1 (a)**, *Three Quarters*, and the column does not repeat it. It names any other open decision a line depends on. A dash means no other decision. If the lead picks a non-recommended option, §8 says which lines change.

Checked against this tree, not recalled:
- `mission.schema.json` `$defs/say` is `{ speaker ∈ shai | idit | net | enemy, text ≤ 240 }`. It is carried by `objectives[].say`, `objectives[].say_on_fail`, `triggers[].say` (on the trigger, not under `do`), `enemy.waves[].say`, and `debrief.victory` / `debrief.defeat`.
- `dispatch` and `aftermath` are strings of 240 or fewer. `hostages_place` is 40 or fewer.
- A trigger `label` is 48 or fewer with no full stop. An unlabelled trigger prints nothing. A `remove` trigger is silent, but it may carry a `say`: four shipped `remove` triggers do (`beit_sahwan_breach`, `beit_sahwan_4_subterranean`, `khan_rafid_1_recon`, `qarn_hadid_1_recon`).
- The feed's own words are engine-owned: `taken (n)` (`notice.removed.civilian`) when a captive leaves play, `clear (n)` (`notice.evacuated`), and `enemy reinforcements — n units inbound` (`alert.wave`).
- `briefing_sections` (GH-119): ids `situation`, `mission`, `execution`, `notes`, in that order, and their texts joined by one space must spell `briefing` exactly (`briefing-sections.ts`). Each section's beats are `briefingBeats(section.text)`.
- A trigger needs a `do`, and `do.group` names **one** group.

**No `engine` line here can ride a tutorial step.** The step machine is gated to the tutorial mission.

**Voice audio.** Every `brief`, `radio` and `debrief` line is live as text. Its voice audio is an approved target and is not built (WP-AU1). No row's status counts audio.

### 0.2 The two voices

The deploy screen and the commander bar show one speaker at a time, and `briefing` is one string. In the JSON each briefing reads as Shai's orders end to end. In this sheet each briefing is a two-hander with one speaker per beat: Idit's picture, Shai's plan, alternating, closing on a cost.

- **Shai, Colonel.** Second person, present tense, one tile-level fact, a cost at the end. He has the brigade now. He does not mention it, and the rank changes nothing in the voice.
- **Idit.** What is known, how well, and what knowing more costs. **She never gives an order**, in a briefing or on the radio. Her thread across the town is one sentence: *the picture is a year old, and the mission is to learn how wrong it is* (MDD §2).
- **No `enemy` line in this town.** Nadir Sahim was taken at Beit Sahwan IV. GDD §11: the front's adversary is present only through what he leaves, and he does not speak. The two adversaries on the ground are job titles, **the charge chief** and **the complex commander** (L-5). Neither speaks, and neither is named.

### 0.3 The rules that bind every line here

- **Doctrine, never a people.** The Ashwar Front is tunnels, IEDs, ambush and human terrain. The people of Jurf Nadi are residents of a quarter under an evacuation order, and nothing more. No line gives a faction a population, a faith, an accent or an idiom.
- **The camp quarter is L-2 canon and nothing else.** No line adds a word that would tie it to a real kind of place. The town's features are the design's plain ids: the order road, the camp square, the main lane, the north lane, the ring, the checkpoint, the orchard edge, the fence hamlet, the fence track, the complex, the yard road, the spoil field.
- **D18, as this town uses it.** Two forms of the three: a cell leads people away on foot (JN I, `abduct`), and enemy fire aimed at soldiers reaches ground where residents walk (JN II). Every civilian is an adult (`figures: "adults"`). **Taken** and **a number** in the story voice, never a method. No label or toast carries a count of the taken or a harm word. The walk is *walking*, *west toward the edge*, *across the west edge*.
- **The banned words** of `civilian-drama.md` §9.1 are absent from every string here, checked by script (§12). Also absent: *withdrawn* and *withdrawal* (`player-wording.test.ts`), so JN IV's `aftermath` says *went back to a strip*, and never *withdrew*.
- **No real place, person, army, unit, operation or faith, and no real-world analogy named.** Real equipment names are admitted (GH-1440): *Lavi*, *D9*. `yahalom_squad` is *the engineers* (L-10).
- **Conduct, never ROE.** Each `no_collateral_above` text states its number, and a `fail_below` is said as *Conduct under fifty-five*.
- **Static text must hold for every outcome (D9).** No `debrief`, `aftermath` or `say` assumes a secondary was done, that exactly the minimum came out, or that a carried tag was seen. Each defeat line holds for every way the mission can be lost. A carried tag is said as a condition (*if it was seen the first day back*). The one exception is `jn_cells`, which is JN I's primary, so the cells are named on every campaign path into II and III.
- **Restraint is consequence.** A line says what a round costs, never why it is wrong.

### 0.4 Decisions recorded before the text

1. **One `dispatch`: I.** It opens the town and the act, and it carries the callsign (L-6, PO-3 a). II to IV have none, the house rule.
2. **One `aftermath`: IV.** It carries the ceasefire and the brigade going back to the Kedem side, P4-e. **It does not tell the ceasefire's end.** L-14, the decision of record, gives the end to Mina Sahil I's `dispatch`. MDD §5.4 and the outline's paragraph 15 say IV's `aftermath` tells both. The line ends *for as long as it held*, which leaves the end to Mina Sahil I (D-JN5).
3. **No `hostages_place` on any of the four.** No objective here is `hostages: true`: the people in this town are residents, not the taken of First Light (MDD §2, "No H"). The six led away in I are a count on the feed and in a `say`, and the board's *came back at* line is not theirs.
4. **No `briefing_video`.** The lead cuts these himself.
5. **`briefing_sections` on all four, in one shape:** `situation` is beat 1 (Idit), `mission` is beat 2 (Shai), `execution` is beats 3 to 5, and `notes` is beat 6 (Shai's cost). Section seams fall on beat seams, so the deploy screen and the commander bar split each briefing the same way (§12). The optional section images are the two shipped portraits, `ui/portraits/idit_zohar.png` on `situation` and `ui/portraits/shai_hammai.png` on `mission`, as `beit_sahwan_1_recon` does.
6. **The Wadi Halam V `aftermath` loses the callsign** (§9.1), because the callsign is now I's.

---

## 1. `jurf_nadi_1_recon`: Jurf Nadi I · Ground Taken Twice

`recon` · dawn · **Colonel** · requires **R** · produces **R M C X I E** · `target_minutes` 6 · `time_limit_s` 720 · economy: **none** (L-JN2 a) · **Decision:** what six ground teams look at while thirty residents walk out and a cell walks six of them away.

### 1.1 `name`

`Jurf Nadi I — Ground Taken Twice` (32)

The outline's name. *Twice* is the act's premise: the brigade took this ground in the first month.

### 1.2 `dispatch`: 213 characters

> *Naharin is closed, the brigade is yours, and on the net you are Ari Actual now. It goes back to the Marj, to the camp quarter north of Beit Sahwan that it took in the first month, and the quarter has filled again.*

Narrator, story voice, second person as the shipped Wadi Halam V `aftermath` is. Sentence one hands over the brigade and the callsign together (L-6). It does not mention the fifth star: the promotion box and Shai's Colonel `promotion_line` in `commander.json` already said it on Wadi Halam V's report. Sentence two is the premise. It names no enemy and no atrocity, so the taking is first heard in the briefing, as a fact with a clock. Status `live`.

### 1.3 `briefing`: 6 beats

| beat | section | speaker | line | chars |
|---|---|---|---|---|
| 1 | `situation` | **Idit** | My picture of this quarter is a year old, from when the brigade last held it. I can name four cells in it and place none of them, and every house between the order road and the west edge has had a year to change. | 212 |
| 2 | `mission` | **Shai** | Identify the four cells. The evacuation order is in force and the residents leave by the order road: fourteen of them at its south end inside five minutes. | 155 |
| 3 | `execution` | **Idit** | Two crowds are gathering on the road, one level with the square and one with the south blocks, and each walks once one of ours is within four tiles. A belt sits on the road between them, and a belt is cheaper found than walked into. | 232 |
| 4 | `execution` | **Shai** | Six more are by the north lane, and at two minutes a cell walks them west toward the edge. Get within four tiles and they break for the road; a rifle round that misses the escort lands among them, at eight Conduct a person. | 223 |
| 5 | `execution` | **Idit** | A crew is at work in the north of the square, and I cannot say on what. Whatever you see of it this morning, and of the road north to the fence, is what I will have when we go back in. | 184 |
| 6 | `notes` | **Shai** | The quarter is flagged, and Conduct under fifty-five ends it. The road comes before the cells: a cell is still there tomorrow, and the people on that road are not. | 163 |

Read aloud: her old picture, his order, her two crowds and the belt, his clock on the six, her crew, his cost.

- **Beat 1** is the town's thread: she names four cells and places none (MDD §5.1 story hooks).
- **Beat 2** gives both primaries: `locate jn_cells`, and `evacuate_before order_route`, 14, 300 s. *Its south end* is the refuge, `order_point` (31,45), inside `order_route`.
- **Beat 3** is the shepherd rule (a ground unit within four tiles) and `jn_belt_road` on the road between the two musters. The design says a belt seen first does not spring. Whether identification inside the mission disables an ambush is not read on this tree; the carried form is (`mission.ts:4293-4313`). So the line says *cheaper found than walked into*, which is true either way (D-JN7).
- **Beat 4** is the taking, said as a tile fact and a cost (civilian-drama T2 A). *At two minutes* is the `timer_s(120)` `abduct`. *Within four tiles* is the release for good. *A rifle round that misses the escort* is the sniper's `amr`, and *eight Conduct a person* is the default civilian penalty. It says what the round costs and nothing about what it does.
- **Beat 5** is the carrying secondary (`jn_rigging_crew`) and the silent carry of `jn_fence_watch` (*the road north to the fence*), said as gaps in her picture and never as an order.
- **Beat 6** is `fail_below 55` on the flagged `camp_quarter`, and Shai's beat from the design: the road before the cells.

**The JSON string, to be pasted whole (1174 characters, splits into 6 beats by a port of `briefingBeats`):**

> My picture of this quarter is a year old, from when the brigade last held it. I can name four cells in it and place none of them, and every house between the order road and the west edge has had a year to change. Identify the four cells. The evacuation order is in force and the residents leave by the order road: fourteen of them at its south end inside five minutes. Two crowds are gathering on the road, one level with the square and one with the south blocks, and each walks once one of ours is within four tiles. A belt sits on the road between them, and a belt is cheaper found than walked into. Six more are by the north lane, and at two minutes a cell walks them west toward the edge. Get within four tiles and they break for the road; a rifle round that misses the escort lands among them, at eight Conduct a person. A crew is at work in the north of the square, and I cannot say on what. Whatever you see of it this morning, and of the road north to the fence, is what I will have when we go back in. The quarter is flagged, and Conduct under fifty-five ends it. The road comes before the cells: a cell is still there tomorrow, and the people on that road are not.

**`briefing_sections`:**

| id | text | image | status |
|---|---|---|---|
| `situation` | beat 1 | `ui/portraits/idit_zohar.png` | live |
| `mission` | beat 2 | `ui/portraits/shai_hammai.png` | live |
| `execution` | beats 3 to 5, joined by one space | — | live |
| `notes` | beat 6 | — | live |

### 1.4 Objectives

Objective ids are the design's; `mission-author` and `level-scripter` own them. Each `text` is read once as an order and once as a toast, `OBJECTIVE COMPLETE — <text>`.

| id | type · target | as an order | as a toast | chars | status | rests on |
|---|---|---|---|---|---|---|
| `find_the_cells` | `locate` · `jn_cells` (four placements) · primary | Identify the four cells in the camp quarter | OBJECTIVE COMPLETE — Identify the four cells in the camp quarter | 43 | live | — |
| `residents_out` | `evacuate_before` · `order_route`, 14, 300 s · **primary, failable** | Get fourteen residents down the order road inside five minutes | OBJECTIVE COMPLETE — Get fourteen residents down the order road inside five minutes | 62 | live | — |
| `the_north_families` | `evacuate_before` · `order_route`, `group: north_families`, 4, 300 s · secondary | Bring four of the six from the north lane down the order road | OBJECTIVE COMPLETE — Bring four of the six from the north lane down the order road | 61 | live | L-JN3 a |
| `find_the_crew` | `locate` · `jn_rigging_crew` · secondary, `carries` → III | Identify the crew in the north of the camp square | OBJECTIVE COMPLETE — Identify the crew in the north of the camp square | 49 | live | — |

- `residents_out` says *down the order road* because the refuge is the road's south end. It counts any resident, the freed six included (MDD §5.1).
- `the_north_families` keeps the design's id, but its text says *the six*, never *families*: a counted person is a person (civilian-drama §9.1 rule 10). It is the taking's score, and the only line about the taking the engine can fire after the fact (D-JN3).
- `find_the_crew` names the crew by place. In I it has not yet built anything the player can see.

### 1.5 `debrief`

> **victory** · Idit: *"Four cells, and the road walked. My picture of the quarter is a morning old now instead of a year, and it is worse than the old one."* (132)

> **defeat** · Shai: *"Not this morning. The quarter knows we are back, and the people in it are still at the wrong end of the road."* (109)

The victory holds whether the six came back or not, and whether the crew was seen. *Worse than the old one* is her inference from four cells in four new houses, which every win makes true. The defeat holds for the residents' clock, a Conduct collapse and the time limit. Status `live`.

### 1.6 Trigger table

| event | channel | speaker | line | overlay / audio | status | rests on |
|---|---|---|---|---|---|---|
| mission start | `title` | system | `Jurf Nadi I — Ground Taken Twice` · *2 primary objectives* | `hud.announce` | live | — |
| mission start | `dispatch` | narrator | §1.2 | title card | live | — |
| mission start | `brief` | Idit / Shai | §1.3, beats 1 to 6 | deploy screen (sections), then the commander bar | live | — |
| `timer_s(2)` → `jn1_gather_north` (`withdraw_to` `lane_families` → `muster_north`) | `toast` | system | `Residents are gathering on the order road` | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "Two crowds on the order road, and neither moves until one of ours is within four tiles of it. The belt between them is on the road they will walk." | `triggers[].say`. One line for both musters, on the first trigger | live | — |
| `timer_s(2)` → `jn1_gather_south` (`withdraw_to` `south_families` → `muster_south`) | `toast` | system | `More residents are gathering further south` | trigger `label`, no `say` | live | — |
| `timer_s(120)` → `jn1_the_taking` (`abduct` `jn_takers` with `north_families` → `west_exit_point`, zone `west_exit`) | `toast` | system | `A cell is walking people down the north lane` | trigger `label` | live | L-JN3 a |
| same trigger | `radio` | **Idit** | "The cell by the north lane is walking six people west toward the edge. They are not hurrying, and they stop when the people do." | `triggers[].say`. *They stop when the people do* is the escort's pacing rule (`abduct-pace.test.ts`) | live | L-JN3 a |
| a captive is let go or freed (escort down, or a KDF ground soldier within four tiles) | `radio` | **Shai** | "They are loose and running for the road. Keep the heavy guns off the escort while it is this close to them." | no trigger fires on a release (D-JN9) | engine | L-JN3 a |
| a captive standing in `west_exit` with a living escort leaves play | `toast` | system | `taken (n)` | `notice.removed.civilian`, engine-owned | live | L-JN3 a |
| `first_contact` → `jn1_crew_moves` (`commit crew` → `muster_north`) | `toast` | system | `The crew in the square is moving on the road` | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "The crew has left the square for the road, toward the people gathering by it. Seen on the road counts the same as seen in the square." | `triggers[].say`. True: a tag counts wherever its body is identified (`mission.ts:3306-3314`) | live | — |
| `objective(find_the_cells, complete)` | `radio` | **Idit** | "All four. The quarter has the same number of cells it had a year ago, and none of them in the same houses." | `objectives[].say` | live | — |
| `objective(find_the_crew, complete)` | `radio` | **Idit** | "Marked: a rifle cell and a charge squad in the north of the square. When we go into the square, I will know which of the positions there are theirs." | `objectives[].say`. The carry into III, said when it is bought | live | — |
| `evacuated` (a resident reaches the refuge) | `toast` | system | `clear (1)` | `notice.evacuated` | live | — |
| `objective(residents_out, complete)` | `radio` | **Shai** | "Fourteen at the end of the road. Keep it open; the rest are still walking it." | `objectives[].say` | live | — |
| `objective(residents_out, failed)` | `radio` | **Idit** | "Five minutes, and fewer than fourteen reached the end of the order road. Everybody else is still in the quarter." | `objectives[].say_on_fail` | live | — |
| `objective(the_north_families, complete)` | `radio` | **Idit** | "Four from the north lane are at the end of the road. That walk ended with us, not at the west edge." | `objectives[].say` | live | L-JN3 a |
| `objective(the_north_families, failed)` | `radio` | **Idit** | "Fewer than four from the north lane reached the road. The rest are across the west edge or still out, and they go in the book by number." | `objectives[].say_on_fail`. Holds whether it fails when four can no longer reach the road or at 300 s with some freed and still walking | live | L-JN3 a |
| `SimEvent identified` on `jn_belt_road` | `radio` | **Idit** | "That is a belt on the order road, between the two crowds. Now we know where it is, and so does everyone we send down that road." | no trigger can watch a `SimEvent`, and the belt has no objective | engine | — |
| `SimEvent identified` on `jn_fence_watch` | `radio` | **Idit** | "A missile team on the road north to the fence. It is not one of the four, and it will still be there when we go north." | same gap. The silent carry into IV, said when it is bought | engine | — |
| `missionEnd(victory)` | `toast` | system | `MISSION ACCOMPLISHED — Conduct n, k units survive` | hard-coded | live | — |
| `missionEnd` | `debrief` | Idit (victory) / Shai (defeat) | §1.5 | end screen | live | — |

**Trigger labels, for `validate:data`:**

| trigger id | on → do | label | chars |
|---|---|---|---|
| `jn1_gather_north` | `timer_s(2)` → `withdraw_to lane_families` | `Residents are gathering on the order road` | 41 |
| `jn1_gather_south` | `timer_s(2)` → `withdraw_to south_families` | `More residents are gathering further south` | 42 |
| `jn1_the_taking` | `timer_s(120)` → `abduct` | `A cell is walking people down the north lane` | 44 |
| `jn1_crew_moves` | `first_contact` → `commit crew` | `The crew in the square is moving on the road` | 44 |

The design's draft label for the taking, *They are taking people down the north lane*, is replaced. The register's label shape is *who, a present-tense verb, where*, and its verb for a taking is *walking* (civilian-drama §9.1, the T2 *Movement in* and *walked toward* shapes). The replacement says who walks and where, and gives no count (D-JN2).

---

## 2. `jurf_nadi_2_foothold`: Jurf Nadi II · The Checkpoint

`foothold` · day · **Colonel** · requires **R I** · produces **R M C X E** · `target_minutes` 7 · `time_limit_s` 840 (L-JN10 a) · economy: **yes**: a camp, 400 + 120/min, income `checkpoint` 28 and `orchard_edge` 20; field works `kdf_outpost` 1 and `kdf_aid_post` 1 · **Decision:** hold the checkpoint or go into the lanes for the residents; spend on the post or on the people.

### 2.1 `name`

`Jurf Nadi II — The Checkpoint` (29)

The place is the objective, as `Bir Tarsha II — The Gate`.

### 2.2 `dispatch`

None. A mid-town `dispatch` is a deviation the lead has not asked for, and the briefing carries the hook.

### 2.3 `briefing`: 6 beats

| beat | section | speaker | line | chars |
|---|---|---|---|---|
| 1 | `situation` | **Idit** | Everyone still in the quarter comes out through the checkpoint, where the order road crosses the ring. So, I expect, do some of the cells, walking out with the residents on the same road. | 187 |
| 2 | `mission` | **Shai** | Hold the checkpoint for four minutes, and get fourteen of the twenty-four residents through it inside five. They gather at the south end of the square, sixteen tiles up the road, so holding the crossing walks nobody out. | 220 |
| 3 | `execution` | **Idit** | The orchard edge west of the crossing holds two firing positions, a missile team and a mortar laid on the checkpoint. Pushes come along the ring from the west, and a belt waits at the crossing's north mouth on the residents' road. | 230 |
| 4 | `execution` | **Shai** | The camp has four hundred Logistics and earns while the checkpoint and the orchard edge are ours. Buy one first: the post puts three rifles under cover on the crossing, and the aid post counts a resident treated there as through. | 229 |
| 5 | `execution` | **Idit** | The demolition squad raises the post, and it also levels any house it halts beside. The north-west corner of the crossing has a house; the east side has none. | 158 |
| 6 | `notes` | **Shai** | When the cells come down among the residents, use rifles once the people are past. The Lavi's gun and the mortar are billed for every resident they reach, and five more for the quarter. | 185 |

- **Beat 1** is Idit's warning, the design's story hook, said as *I expect*, so it is a forecast and not a promise.
- **Beat 2** gives both primaries (`hold_for checkpoint` 240, `evacuate_before south_refuge` 14 of 24, 300 s) and the design's geometry: `lane_muster` is 16 tiles from the checkpoint, so the hold walks nobody out.
- **Beat 3** is the orchard group, `jn_orchard_mortar`, the three waves from `ring_west`, and `jn_belt_road`. It is not hedged on I's carry: the belt is there whether or not it is marked.
- **Beat 4** is the economy order the design asks the briefing to give: 400 to start, the two income zones, and the choice of one field work first (*the post or the aid post, not all three*, MDD §5.2). *A resident treated there as through* is `counts_rescued` (E12).
- **Beat 5** is the demolisher's initiative beside the house at (25,29), said as a fact of the machine. It is Idit's, so it carries no order. Shai's half of it is in beat 4's *on the crossing*.
- **Beat 6** is the restraint (MDD §5.2 Conduct): rifles at short range after the crowd has passed. The billing is the civilian penalty and the flagged-impact 5.

**The JSON string, to be pasted whole (1214 characters, splits into 6 beats):**

> Everyone still in the quarter comes out through the checkpoint, where the order road crosses the ring. So, I expect, do some of the cells, walking out with the residents on the same road. Hold the checkpoint for four minutes, and get fourteen of the twenty-four residents through it inside five. They gather at the south end of the square, sixteen tiles up the road, so holding the crossing walks nobody out. The orchard edge west of the crossing holds two firing positions, a missile team and a mortar laid on the checkpoint. Pushes come along the ring from the west, and a belt waits at the crossing's north mouth on the residents' road. The camp has four hundred Logistics and earns while the checkpoint and the orchard edge are ours. Buy one first: the post puts three rifles under cover on the crossing, and the aid post counts a resident treated there as through. The demolition squad raises the post, and it also levels any house it halts beside. The north-west corner of the crossing has a house; the east side has none. When the cells come down among the residents, use rifles once the people are past. The Lavi's gun and the mortar are billed for every resident they reach, and five more for the quarter.

**`briefing_sections`:** as I: `situation` beat 1 (Idit portrait), `mission` beat 2 (Shai portrait), `execution` beats 3 to 5, `notes` beat 6. All `live`.

### 2.4 Objectives

| id | type · target | as an order | as a toast | chars | status | rests on |
|---|---|---|---|---|---|---|
| `hold_the_checkpoint` | `hold_for` · `checkpoint`, 240 s · primary | Hold the checkpoint for four minutes | OBJECTIVE COMPLETE — Hold the checkpoint for four minutes | 36 | live | — |
| `residents_through` | `evacuate_before` · `south_refuge`, 14 of 24, 300 s, `counts_rescued` · **primary, failable** | Get fourteen residents through the checkpoint inside five minutes | OBJECTIVE COMPLETE — Get fourteen residents through the checkpoint inside five minutes | 65 | live | — |
| `take_the_orchard_edge` | `capture` · `orchard_edge`, 15 s · secondary | Hold the orchard edge for fifteen seconds | OBJECTIVE COMPLETE — Hold the orchard edge for fifteen seconds | 41 | live | — |

- `hold_the_checkpoint` says *for four minutes*, which is true of a cumulative `hold_for` (`mission.ts:5394-5401`).
- `residents_through` names the checkpoint, the ground the player holds. The refuge is just past it.

### 2.5 `debrief`

> **victory** · Idit: *"The checkpoint holds and the road through it is ours. Whatever walked out of the quarter today walked out past us."* (114)

> **defeat** · Shai: *"Not today. The crossing is open to anyone, and the people still in the quarter have no road out of it."* (102)

The victory claims neither the orchard nor how many came through beyond the order. It does not say the infiltrators were stopped, only that the road ran past the brigade, which every win makes true. The defeat holds for the residents' clock, a hold never finished before the time limit, and a Conduct collapse. Status `live`.

### 2.6 Trigger table

| event | channel | speaker | line | overlay / audio | status | rests on |
|---|---|---|---|---|---|---|
| mission start | `title` | system | `Jurf Nadi II — The Checkpoint` · *2 primary objectives* | `hud.announce` | live | — |
| mission start | `brief` | Idit / Shai | §2.3, beats 1 to 6 | deploy screen (sections), then the commander bar | live | — |
| `timer_s(2)` → `jn2_residents_gather` (`withdraw_to` the lane residents → `lane_muster`) | `toast` | system | `Residents are gathering in the square` | trigger `label`. **One trigger, not four** (D-JN1) | live | — |
| `zone_entered(checkpoint)` → `jn2_lanes_move` (`commit lanes` → `checkpoint_point`) | `toast` | system | `The lanes are moving on the checkpoint` | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "The two cells in the lane houses north of the crossing are coming down on it. They were waiting for somebody to stand there." | `triggers[].say` | live | — |
| `zone_entered(muster_yard)` → `jn2_cells_with_residents` (`spawn` 2 `militia_cell`, tag `jn_cells`, group `infiltrators`, at `lane_houses`) | `toast` | system | `Two cells are walking out with the residents` | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "Two cells out of the lane houses, on the residents' road toward the checkpoint, with the people on it between them and us. They are cells I named in the quarter." | `triggers[].say`. Her warning made mechanical: the tag is I's primary, so they arrive marked | live | — |
| `zone_entered(orchard_edge)` → `jn2_orchard_meets` (`commit orchard` → `orchard_point`) | `toast` | system | `The orchard edge is coming out to meet you` | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "The orchard edge is coming out of the trees at you, the missile team with it. The mortar stays where it is." | `triggers[].say`. True: `jn_orchard_mortar` is in no group | live | — |
| `casualties_pct(50)` → `jn2_orchard_falls_back` (`withdraw_to orchard` → `orchard_rear`) | `toast` | system | `The orchard edge is falling back west` | trigger `label`, no `say` | live | — |
| wave 120 s (`militia_cell` ×2, `rpg_team`, group `push_1`) | `radio` | **Idit** | "First push, along the ring from the west: rifles and a rocket team. It wants the checkpoint, not the road." | `enemy.waves[].say` | live | — |
| wave 210 s (`technical`, `push_2`) | `radio` | **Idit** | "A technical on the ring from the west. Whatever holds the crossing has to answer it, and the camp is behind the crossing." | `enemy.waves[].say` | live | — |
| wave 330 s (`moto_rpg` ×2, `push_3`) | `radio` | **Idit** | "Two riders with rockets, fast along the ring. They are the last push I can see." | `enemy.waves[].say` | live | — |
| each wave spawns | `toast` | system | `enemy reinforcements — n units inbound · <place>` | alert layer, hard-coded | live | — |
| `objective(hold_the_checkpoint, complete)` | `radio` | **Shai** | "The checkpoint is ours. Everything that leaves the quarter now leaves through us." | `objectives[].say` | live | — |
| `evacuated` | `toast` | system | `clear (1)` | `notice.evacuated` | live | — |
| `objective(residents_through, complete)` | `radio` | **Shai** | "Fourteen through. Keep the crossing open; the rest are still on the road." | `objectives[].say` | live | — |
| `objective(residents_through, failed)` | `radio` | **Idit** | "Five minutes, and fewer than fourteen came through. Everybody else is still in the quarter, and the checkpoint is holding a road nobody is on." | `objectives[].say_on_fail` | live | — |
| `objective(take_the_orchard_edge, complete)` | `radio` | **Shai** | "The orchard edge is ours for now, and it pays while we stand in it." | `objectives[].say`. *For now*: a `capture` holds only while held | live | — |
| a resident is discharged from the aid post and counted | `radio` | **Idit** | "One more through by way of the aid post. It counts." | a line on a `SimEvent` | engine | — |
| the `kdf_outpost` finishes building | `radio` | **Shai** | "The post is up. Three rifles under cover on the crossing, and the squad that built it is free." | a line on a `SimEvent` | engine | — |
| the orchard mortar's first round lands on the checkpoint | `radio` | **Idit** | "The tube on the orchard edge is on the crossing. The gaps between its rounds are the time to move people through." | a line on a `SimEvent` | engine | — |
| `missionEnd` | `debrief` | Idit (victory) / Shai (defeat) | §2.5 | end screen | live | — |

**Trigger labels, for `validate:data`:**

| trigger id | on → do | label | chars |
|---|---|---|---|
| `jn2_residents_gather` | `timer_s(2)` → `withdraw_to` | `Residents are gathering in the square` | 37 |
| `jn2_lanes_move` | `zone_entered(checkpoint)` → `commit lanes` | `The lanes are moving on the checkpoint` | 38 |
| `jn2_cells_with_residents` | `zone_entered(muster_yard)` → `spawn` | `Two cells are walking out with the residents` | 44 |
| `jn2_orchard_meets` | `zone_entered(orchard_edge)` → `commit orchard` | `The orchard edge is coming out to meet you` | 42 |
| `jn2_orchard_falls_back` | `casualties_pct(50)` → `withdraw_to orchard` | `The orchard edge is falling back west` | 37 |

The design's draft label *Men are coming out with the residents* becomes *Two cells*: the register's enemy nouns are *cell, escort, crew* (civilian-drama §9.1 rule 6).

---

## 3. `jurf_nadi_3_clearance`: Jurf Nadi III · Rigged Streets

`clearance` · day · **Colonel** · requires **R I** · produces **R M C X** · `target_minutes` 7 · `time_limit_s` 840 · economy: **yes**: a camp, 400 + 80/min, income `camp_square` 20 and `north_lane` 12 · **Decision:** the short road through the rigged lane, which levels houses, or the long road round by the north lane.

### 3.1 `name`

`Jurf Nadi III — Rigged Streets` (30)

The outline's name. The streets are rigged by the workshop the mission brings down.

### 3.2 `dispatch`

None.

### 3.3 `briefing`: 6 beats

| beat | section | speaker | line | chars |
|---|---|---|---|---|
| 1 | `situation` | **Idit** | Four houses on the main lane hold the cells I named in the quarter, and I can show you every one. Their doors are belted, and how many of those belts I can show you depends on what was seen on that lane the first day back. | 222 |
| 2 | `mission` | **Shai** | Level the workshop in the north of the square inside five and a half minutes, and hold the square for twenty seconds. The sandbags round the workshop are low, so each one is its own order. | 188 |
| 3 | `execution` | **Idit** | The short road is the main lane, and every tile of it is within two tiles of a house. A demolition squad that halts there sets a charge in the nearest one, and the Lavi fires on any house it can see men inside. | 210 |
| 4 | `execution` | **Shai** | So the demolishers go the long way, up the order road and west along the north lane, and the Lavi stays out of reach of the lane. One house is six Conduct, and a second is past ten and ends it. | 193 |
| 5 | `execution` | **Idit** | The workshop has a crew and a man who runs it, the charge chief. Once four in ten of theirs are down he makes for the west end of the north lane, and later two charge squads come in along that lane from the west. | 212 |
| 6 | `notes` | **Shai** | The camp buys a rifle squad for two hundred and ninety-two, and that is the price of a house cleared without the gun. Pay it in Logistics, not in the lane. | 155 |

- **Beat 1** is the design's Idit beat. The garrisons are `jn_cells`, marked on every campaign path, so *I can show you every one* is true. The belts are `jn_belt_lane`, marked only if I saw them, so that sentence is a condition. *The first day back* is how this sheet names JN I in every later mission.
- **Beat 2** gives the two non-ceiling primaries: `raze jn_workshop` 330 s with `by_order` (the four sandbag tiles), and `capture camp_square` 20 s.
- **Beat 3** is the lane bait in both of its forms: the `demo_squad`'s initiative (`sim.ts:12316-12352`) and the Lavi's own engagement of an identified garrisoned house in reach (`sim.ts:8373-8412`). Stated as facts, so it is Idit's.
- **Beat 4** is Shai's plan, the design's long road, and the ceiling as a count: one house (6) is under 10, and the second is over it.
- **Beat 5** is the charge chief and the 270 s wave. *Four in ten of theirs* is `casualties_pct(40)`, which counts the whole enemy side, not only his crew, so the line does not say *if he is pressed*. *Later* keeps the wave's time out of a static line. It is the long road's cost, given as a forecast.
- **Beat 6** is the design's *the purse is the honest alternative to the tank*: an `inf_squad` is 292.

**The JSON string, to be pasted whole (1185 characters, splits into 6 beats):**

> Four houses on the main lane hold the cells I named in the quarter, and I can show you every one. Their doors are belted, and how many of those belts I can show you depends on what was seen on that lane the first day back. Level the workshop in the north of the square inside five and a half minutes, and hold the square for twenty seconds. The sandbags round the workshop are low, so each one is its own order. The short road is the main lane, and every tile of it is within two tiles of a house. A demolition squad that halts there sets a charge in the nearest one, and the Lavi fires on any house it can see men inside. So the demolishers go the long way, up the order road and west along the north lane, and the Lavi stays out of reach of the lane. One house is six Conduct, and a second is past ten and ends it. The workshop has a crew and a man who runs it, the charge chief. Once four in ten of theirs are down he makes for the west end of the north lane, and later two charge squads come in along that lane from the west. The camp buys a rifle squad for two hundred and ninety-two, and that is the price of a house cleared without the gun. Pay it in Logistics, not in the lane.

**`briefing_sections`:** as I. All `live`.

### 3.4 Objectives

| id | type · target | as an order | as a toast | chars | status | rests on |
|---|---|---|---|---|---|---|
| `take_the_square` | `capture` · `camp_square`, 20 s · primary | Hold the camp square for twenty seconds | OBJECTIVE COMPLETE — Hold the camp square for twenty seconds | 39 | live | — |
| `bring_the_workshop_down` | `raze` · `jn_workshop`, 330 s, `by_order` · **primary, failable** | Level the workshop in the square inside five and a half minutes | OBJECTIVE COMPLETE — Level the workshop in the square inside five and a half minutes | 63 | live | L-JN7 a |
| `keep_the_lane` | `no_collateral_above` 10 · **primary, failable** | Lose no more than 10 Conduct | OBJECTIVE COMPLETE — Lose no more than 10 Conduct | 28 | live | L-JN6 a |
| `the_charge_chief` | `eliminate_hvt` · `jn_charge_chief` · secondary | Take the charge chief | OBJECTIVE COMPLETE — Take the charge chief | 21 | live | L-JN11 a |

- `bring_the_workshop_down` says *level*, as Bir Tarsha IV's works do, and names the clock as a duration, as `deir_amun_3_subterranean` does.
- `the_charge_chief` calls him by his job, as `Take the block commander` does (L-5).

### 3.5 `debrief`

> **victory** · Shai: *"The workshop is down and the square is ours. The main lane is still a street, and the people who left it can come back to one."* (126)

> **defeat** · Idit: *"Not today. The workshop is still making what it makes, and the lane has learned where we walk."* (94)

A win allows one house, so *still a street* is true on every win. Neither line claims the chief. The defeat holds for the raze clock, the ceiling and the time limit. Status `live`.

### 3.6 Trigger table

| event | channel | speaker | line | overlay / audio | status | rests on |
|---|---|---|---|---|---|---|
| mission start | `title` | system | `Jurf Nadi III — Rigged Streets` · *3 primary objectives* | `hud.announce` | live | — |
| mission start | `brief` | Idit / Shai | §3.3, beats 1 to 6 | deploy screen (sections), then the commander bar | live | — |
| `zone_entered(camp_square)` → `jn3_crew_out` (`commit crew` → `square_point`) | `toast` | system | `The workshop crew is coming out` | trigger `label` (the design's own) | live | — |
| same trigger | `radio` | **Idit** | "The workshop crew is leaving its firing position for the square. Its charge squad is the one to see first." | `triggers[].say`. Holds whether the crew is marked or not | live | — |
| `casualties_pct(40)` → `jn3_chief_runs` (`withdraw_to chief` → `west_exit_point`) | `toast` | system | `The charge chief is making for the west edge` | trigger `label` | live | L-JN11 a |
| same trigger | `radio` | **Idit** | "The charge chief is out of the workshop and walking west along the north lane, toward the edge. It is not a long walk." | `triggers[].say`. From (12.5,6.5) to (0,4) is about twelve tiles | live | L-JN11 a |
| `group_in_zone(chief, west_exit)` → `jn3_chief_gone` (`remove chief`) | — | — | silent, no `label`, **no `say`**: the objective's `say_on_fail` speaks the same tick (D-JN4) | — | live | L-JN11 a |
| wave 180 s (`militia_cell` ×2, `rpg_team`, `ring_west` → `square_point`) | `radio` | **Idit** | "Rifles and a rocket team along the ring from the west, walking at the square." | `enemy.waves[].say` | live | — |
| wave 270 s (`charge_squad` ×2, `north_entry` → `square_point`) | `radio` | **Idit** | "Two charge squads in from the west end of the north lane. That is the long road, and anything of ours on it is in their way." | `enemy.waves[].say` | live | — |
| each wave spawns | `toast` | system | `enemy reinforcements — n units inbound · <place>` | alert layer | live | — |
| `objective(take_the_square, complete)` | `radio` | **Shai** | "The square is ours. Hold it while the workshop comes down." | `objectives[].say` | live | — |
| `objective(bring_the_workshop_down, complete)` | `radio` | **Idit** | "The workshop is down, and whatever it was making is down with it. The belts in this quarter came out of that yard." | `objectives[].say` | live | — |
| `objective(bring_the_workshop_down, failed)` | `radio` | **Shai** | "Five and a half minutes, and the workshop is standing. Every door in the quarter stays as it is." | `objectives[].say_on_fail` | live | — |
| `objective(keep_the_lane, failed)` | `radio` | **Shai** | "That is past ten. There is a second house in the count, and the lane is what we were sent to keep." | `objectives[].say_on_fail`. A second house is the usual way past ten; the line holds for any way, since a single house is under it | live | L-JN6 a |
| `objective(the_charge_chief, complete)` | `radio` | **Shai** | "That is the charge chief. Whoever lays belts in this quarter now has to learn it from somebody else." | `objectives[].say` | live | L-JN11 a |
| `objective(the_charge_chief, failed)` (he reached `west_exit` and was removed) | `radio` | **Idit** | "He is off the north lane and out of the quarter. A charge chief who walks out of one town works in the next." | `objectives[].say_on_fail` (`eliminate_hvt` fails on a removed target, `mission.ts:5348-5361`) | live | L-JN11 a |
| a lane house is destroyed by a side-0 charge | `radio` | **Shai** | "That house came down on our own charge. The lane has room for one." | a line on a `SimEvent` | engine | — |
| `SimEvent identified` on a `jn_belt_lane` body | `radio` | **Idit** | "A belt at a lane door, marked. It holds as long as nobody walks into it." | a line on a `SimEvent` | engine | — |
| `missionEnd` | `debrief` | Shai (victory) / Idit (defeat) | §3.5 | end screen | live | — |

**Trigger labels, for `validate:data`:**

| trigger id | on → do | label | chars |
|---|---|---|---|
| `jn3_crew_out` | `zone_entered(camp_square)` → `commit crew` | `The workshop crew is coming out` | 31 |
| `jn3_chief_runs` | `casualties_pct(40)` → `withdraw_to chief` | `The charge chief is making for the west edge` | 44 |
| `jn3_chief_gone` | `group_in_zone` → `remove chief` | (none: `remove` is silent) | — |

The design's draft *The charge chief is going west* becomes *making for the west edge*, so the feed says where the race ends.

---

## 4. `jurf_nadi_4_subterranean`: Jurf Nadi IV · The Complex

`subterranean` · dusk · **Colonel** · requires **R I** · produces **R M C X I** · `target_minutes` 7 · `time_limit_s` 840 · economy: **yes**: a camp, 500 + 90/min, income `spoil_field` 20 and `fence_track_s` 12 · **Decision:** routes at the fence or works in the yard first, who covers whom, and whether to start the commander's walk.

### 4.1 `name`

`Jurf Nadi IV — The Complex` (26)

The outline's name, and the design's word for the command yard.

### 4.2 `dispatch`

None. IV carries the town's `aftermath` instead.

### 4.3 `briefing`: 6 beats

| beat | section | speaker | line | chars |
|---|---|---|---|---|
| 1 | `situation` | **Idit** | Five routes run from the fence hamlet's side to the Kedem fence, the last of the northern ones, and their mouths lie in a line west of the fence track. I can tell you there are five, and I cannot map one of them from outside. | 225 |
| 2 | `mission` | **Shai** | Bring all five down inside six minutes, and level the complex yard inside the same six. The engineers take the charges and the D9 takes the yard; the hesco on its south side is low, so each tile is an order. | 207 |
| 3 | `execution` | **Idit** | The yard holds a mortar, three firing positions and a command block with its commander inside. A missile team watches the yard road, and if it was seen the first day back it is marked; if not, the first we hear of it is the D9. | 227 |
| 4 | `execution` | **Shai** | Once four in ten of theirs are down the commander makes for the north end of the fence track. Take him before he reaches it if the charges allow; the charges come first. | 169 |
| 5 | `execution` | **Idit** | Two of the routes vent behind you on the hamlet's side, three and five tiles from its houses. Fire will come out of the hamlet's lee as soon as anything of ours is in the yard, and the hamlet is lived in. | 204 |
| 6 | `notes` | **Shai** | Answer it with rifles. A house is six Conduct, more than ten ends it, and the dusk makes neither number smaller. | 112 |

- **Beat 1** is the design's Idit beat: *the last of the northern ones*, and *she cannot map them from outside*, which is G-JN2 (no ledger key can pre-reveal a route), said in the fiction.
- **Beat 2** gives both work primaries on their shared 360 s and the division of labour: the engineers (`yahalom_squad`, L-10), the D9, and the `low_profile` hesco that needs an order a tile (`by_order`).
- **Beat 3** is the yard's contents and `jn_fence_watch`, the one carried tag. It is hedged, because the tag is carried only if I saw it.
- **Beat 4** is L-JN4 (a) and L-JN11's pattern: the commander walks for `fence_north` at `casualties_pct(40)`. *The charges come first* is the design's priority, since the secondary costs a star and a primary costs the mission.
- **Beat 5** is the two near vents (`jn4_a` and `jn4_b`, 3.2 and 5.0 tiles from homes) and the lee trigger, the Conduct pressure of MDD §5.4. *Lived in* says what the hamlet is and nothing about who.
- **Beat 6** is L-JN5 (a), the ceiling: one house (6) is under 10. *The dusk* is the mission's `time_of_day`.

**The JSON string, to be pasted whole (1149 characters, splits into 6 beats):**

> Five routes run from the fence hamlet's side to the Kedem fence, the last of the northern ones, and their mouths lie in a line west of the fence track. I can tell you there are five, and I cannot map one of them from outside. Bring all five down inside six minutes, and level the complex yard inside the same six. The engineers take the charges and the D9 takes the yard; the hesco on its south side is low, so each tile is an order. The yard holds a mortar, three firing positions and a command block with its commander inside. A missile team watches the yard road, and if it was seen the first day back it is marked; if not, the first we hear of it is the D9. Once four in ten of theirs are down the commander makes for the north end of the fence track. Take him before he reaches it if the charges allow; the charges come first. Two of the routes vent behind you on the hamlet's side, three and five tiles from its houses. Fire will come out of the hamlet's lee as soon as anything of ours is in the yard, and the hamlet is lived in. Answer it with rifles. A house is six Conduct, more than ten ends it, and the dusk makes neither number smaller.

**`briefing_sections`:** as I. All `live`.

### 4.4 Objectives

| id | type · target | as an order | as a toast | chars | status | rests on |
|---|---|---|---|---|---|---|
| `the_last_routes` | `collapse` · `fence_routes`, 5 routes, 360 s · **primary, failable** | Bring down the five routes to the fence inside six minutes | OBJECTIVE COMPLETE — Bring down the five routes to the fence inside six minutes | 58 | live | — |
| `the_complex` | `raze` · `complex_yard`, 16 structures, 360 s, `by_order` · **primary, failable** | Level the complex yard inside six minutes | OBJECTIVE COMPLETE — Level the complex yard inside six minutes | 41 | live | — |
| `keep_the_hamlet` | `no_collateral_above` 10 · **primary, failable** | Lose no more than 10 Conduct | OBJECTIVE COMPLETE — Lose no more than 10 Conduct | 28 | live | L-JN5 a |
| `the_complex_commander` | `eliminate_hvt` · `jn_complex_commander` · secondary | Take the complex commander | OBJECTIVE COMPLETE — Take the complex commander | 26 | live | L-JN4 a |

If R-8 staggers the deadlines (collapse 390 s), `the_last_routes` becomes *Bring down the five routes to the fence in six and a half minutes* (65), and beat 2's first sentence becomes *Bring all five down inside six and a half minutes, and level the complex yard inside six.* (89; the briefing becomes 1151 characters and keeps its six beats). Both changes are `level-scripter`'s to call.

### 4.5 `debrief`

> **victory** · Idit: *"The last northern routes are down and the yard with them. Nothing runs under the north of the Marj to the fence tonight."* (120)

> **defeat** · Shai: *"Not tonight. What we came to bring down at the fence is still standing, and the dark is theirs now."* (99)

The victory claims neither the commander nor the hamlet's count beyond the ceiling. *The last northern routes* is the design's own claim (MDD §2), and a win needs all five down. The defeat holds for either work clock, the ceiling and the time limit, because *what we came to bring down* names neither work. Status `live`.

### 4.6 `aftermath`: 160 characters

> *A ceasefire took hold that week. The brigade went back to a strip along the Kedem side, and the residents came home to the camp quarter, for as long as it held.*

Narrator. P4-e as fact: a ceasefire, the brigade back on a strip along the Kedem side, the residents home. No victory language (PO-3 a). It never says *withdrew* (§0.3). *For as long as it held* tells the player it ended without telling how or when, which L-14 leaves to Mina Sahil I's `dispatch` (D-JN5). It does not name *the Line*, which belongs to Mina Sahil IV. Status `live`.

### 4.7 Trigger table

| event | channel | speaker | line | overlay / audio | status | rests on |
|---|---|---|---|---|---|---|
| mission start | `title` | system | `Jurf Nadi IV — The Complex` · *3 primary objectives* | `hud.announce` | live | — |
| mission start | `brief` | Idit / Shai | §4.3, beats 1 to 6 | deploy screen (sections), then the commander bar | live | — |
| `zone_entered(complex_yard)` → `jn4_lee_fires` (`commit lee` → `complex_point`) | `toast` | system | `The hamlet's lee is firing on the yard` | trigger `label` (the design's own) | live | L-JN5 a |
| same trigger | `radio` | **Idit** | "Rifles out of the hamlet's lee, on the yard's west side. The houses stand behind them, and that is where they want the answer to go." | `triggers[].say`. The bait, said as what they want and not as what to do | live | L-JN5 a |
| `casualties_pct(40)` → `jn4_commander_runs` (`withdraw_to post` → `fence_north_point`) | `toast` | system | `The complex commander is making for the fence` | trigger `label` | live | L-JN4 a |
| same trigger | `radio` | **Idit** | "The command block is emptying north toward the fence track. He has the track to walk and nothing to cover him on it." | `triggers[].say` | live | L-JN4 a |
| `group_in_zone(post, fence_north)` → `jn4_commander_gone` (`remove post`) | — | — | silent, no `label`, no `say` (D-JN4) | — | live | L-JN4 a |
| wave 150 s (`militia_cell` ×2, `rpg_team`, `fence_north_point` → `spoil_point`) | `radio` | **Idit** | "Rifles and a rocket team down the fence track from the north, toward the spoil field." | `enemy.waves[].say` | live | — |
| wave 270 s (`technical`) | `radio` | **Idit** | "A technical down the fence track. The engineers at the mouths are the nearest thing of ours to it." | `enemy.waves[].say` | live | — |
| each wave spawns | `toast` | system | `enemy reinforcements — n units inbound · <place>` | alert layer | live | — |
| a route is found | `toast` | system | `tunnel found — route and shafts marked` | `alert.tunnelFound`, engine-owned | live | — |
| `objective(the_last_routes, complete)` | `radio` | **Idit** | "Five down. Nothing runs under this ground to the fence now." | `objectives[].say` | live | — |
| `objective(the_last_routes, failed)` | `radio` | **Shai** | "Six minutes, and routes to the fence are still open. Everything we brought here was for those." | `objectives[].say_on_fail` | live | — |
| `objective(the_complex, complete)` | `radio` | **Shai** | "The yard is level. Nothing stands in it that the fence can see." | `objectives[].say` | live | — |
| `objective(the_complex, failed)` | `radio` | **Idit** | "Six minutes, and the yard is still standing. The routes ran out of it, and it can dig more." | `objectives[].say_on_fail` | live | — |
| `objective(keep_the_hamlet, failed)` | `radio` | **Shai** | "That is past ten. The hamlet is in the count, and it was the one thing here not to be." | `objectives[].say_on_fail` | live | L-JN5 a |
| `objective(the_complex_commander, complete)` | `radio` | **Shai** | "That is the complex commander. The last of the northern works had one man running them, and he did not reach the end of the track." | `objectives[].say` | live | L-JN4 a |
| `objective(the_complex_commander, failed)` | `radio` | **Idit** | "He made the north end of the fence track and he is gone. Whatever he ran here, he runs somewhere else now." | `objectives[].say_on_fail`. He leaves by the track's north end, not across the fence | live | L-JN4 a |
| a vent opens on the hamlet's side (`jn4_a`, `jn4_b`) | `radio` | **Idit** | "A route vented behind you, on the hamlet's side. Its houses are three tiles from it." | no trigger can watch a vent opening | engine | — |
| a route is first identified | `radio` | **Idit** | "That is a route, and its mouth is on the line. Keep something on it until the engineers arrive." | no trigger can watch an identification | engine | — |
| `missionEnd` | `debrief` | Idit (victory) / Shai (defeat) | §4.5 | end screen | live | — |
| `missionEnd(victory)` | `aftermath` | narrator | §4.6 | victory banner on the after-action report | live | — |

**Trigger labels, for `validate:data`:**

| trigger id | on → do | label | chars |
|---|---|---|---|
| `jn4_lee_fires` | `zone_entered(complex_yard)` → `commit lee` | `The hamlet's lee is firing on the yard` | 38 |
| `jn4_commander_runs` | `casualties_pct(40)` → `withdraw_to post` | `The complex commander is making for the fence` | 45 |
| `jn4_commander_gone` | `group_in_zone` → `remove post` | (none: `remove` is silent) | — |

---

## 5. Ambient lore: secondary locations

The ground the player crosses that no objective names. **Every row is `engine`**: a line needs a trigger, a trigger needs a `do`, no `do` is a no-op, and the town's `zone_entered` triggers are already spent on the design's mechanics. The smallest fix is a say-only trigger (G-N1, filed by the Qasr Liwan sheet). Each line fires once and stops nothing.

| location | mission · zone / feature | channel | speaker | line | chars | status |
|---|---|---|---|---|---|---|
| the order road | I to III · `r` x 30 to 31 | `radio` | Shai | "The order road is the one road south out of the quarter. Everything that leaves by order leaves by it." | 102 | engine |
| the camp square | I, II · x 11 to 24, rows 6 to 18 | `radio` | Idit | "Open ground in the middle of the quarter, three cover tiles in all. Anything that crosses it is seen from every roof round it." | 126 | engine |
| the main lane | I, III · rows 21 to 22 | `radio` | Idit | "Two tiles wide, with house fronts on both sides the whole way. Every tile of it is within two of a door." | 104 | engine |
| the north lane | III · row 5, zone `north_lane` | `radio` | Shai | "One tile wide and three and a half from every house. The long road costs nothing but time." | 90 | engine |
| the ring | II · rows 35 to 36 | `radio` | Shai | "The ring goes all the way round the quarter. Whatever pushes on the checkpoint comes along it from the west." | 108 | engine |
| the east ground | I to III · x 32 to 47 | `radio` | Idit | "Open ground east of the order road, two houses and nothing else. It is ours, and it is where every push looks first." | 116 | engine |
| the orchard edge | II · zone `orchard_edge` | `radio` | Idit | "Groves in rows south of the ring, and two firing positions in them. The trees hide a man and stop nothing." | 106 | engine |
| the fence hamlet | IV · zone `hamlet` | `radio` | Shai | "Houses and shanties west of the yard, and people live in them. The yard is the order, and they are no part of it." | 113 | engine |
| the fence track | IV · `r` x 43 to 44 | `radio` | Idit | "The fence track runs the whole length of the ground beside the Kedem fence. Everything that comes to the yard from the north comes down it." | 139 | engine |
| the spoil field | IV · zone `spoil_field` | `radio` | Idit | "Spoil from the routes, dumped beside the yard road. It is the one piece of open ground here that both sides want." | 113 | engine |

The orchard line says *groves* and *trees* and names no species. The `o` symbol is cover 1 (MDD §3, Biome).

---

## 6. EVA announcements and barks

**EVA: no delta.** The campaign's announcement set is written once (`beit_sahwan/narrative.md` §8, then the Act II and Khan Rafid additions). Checked event by event against these four missions, every event is already covered by an engine-owned line: `taken (n)` (first shipped through `abduct`, which emits the same `removed` event as `remove`), `clear (n)`, a wave, a tunnel found, a route collapsing. No caption is added.

**Barks: none written, and the rule comes first.**

> **Barks are keyed by unit role, never per unit (GH-110), and the doctrine-not-people rule heads that sheet before a single line is on it.** No real place, faith, ethnicity, nationality, accent, idiom or insignia, on either side. Language is admitted only symmetrically (GDD §2 Voice): KDF in Hebrew, the doctrines in standard military Arabic, with no dialect, slogan, religious phrase or real call sign, and a native speaker reviews every line before it is recorded. Retrofitting the rule means throwing recorded audio away.

This town fields no unit role that has no voice class, and **adds none**. Civilians have no bark, and none is proposed: a line in a led-away person's mouth would characterise the taken.

---

## 7. Twist lines

The design classifies every twist **expressible today**, apart from T-JN4b (schema field) and T-JN4c (engine work, G-12). The voice is live wherever the twist's binding is. Each row is `HOLD` until `level-scripter` adopts its twist, and its status says what the line becomes then. A row with no line reads `n/a`.

| twist | binding | speaker | line or label | chars | status |
|---|---|---|---|---|---|
| **T-JN1a** "They come back for the north muster" | `casualties_pct(25)` → `spawn` → label | — | `A cell is coming back for the north crowd` | 41 | HOLD (live if adopted) |
| | same trigger, `say` | Idit | "One cell back out of the north lane, walking at the north crowd. It came back for the road, not for us." | 103 | HOLD (live if adopted) |
| **T-JN1b** "The patrol walks into the taking" | a marker change | — | no new line: §1.6's labels and `find_the_cells`'s `say` still read true | — | HOLD (live if adopted) |
| **T-JN1c** "The six are walked to the orchard" | `jn1_the_taking`'s label, replacing §1.6's | — | `A cell is walking people toward the orchard` | 43 | HOLD (live if adopted) |
| | same trigger's `say`, replacing §1.6's | Idit | "The cell by the north lane is walking six people south toward the orchard. They have the ring road to cross, and we are on it." | 126 | HOLD (live if adopted) |
| | briefing beat 4, replacing §1.3's (the briefing stays six beats, 1178 characters) | Shai | Six more are by the north lane, and at two minutes a cell walks them south toward the orchard. Get within four tiles and they break for the road; a rifle round that misses the escort lands among them, at eight Conduct a person. | 227 | HOLD (live if adopted) |
| | `the_north_families`'s `say_on_fail` | Idit | "Fewer than four from the north lane reached the road. The rest are past the orchard or still out, and they go in the book by number." | 132 | HOLD (live if adopted) |
| **T-JN2a** "The belt is on the other road" | `timer_s(180)` → `spawn` → label | — | `A second belt is on the ring road east` | 38 | HOLD (live if adopted) |
| | same trigger, `say` | Idit | "Another belt, on the ring road east of the crossing. The first one was not the only one." | 88 | HOLD (live if adopted) |
| **T-JN2b** "The infiltrators fire first" | `group_fired(infiltrators)` → `commit lanes` → label | — | `The lanes are moving on the shots` | 33 | HOLD (live if adopted) |
| | same trigger, `say` | Idit | "Shots from the residents' road, and the lane houses heard them. Both cells north of the crossing are coming down." | 113 | HOLD (live if adopted) |
| **T-JN2c** "The orchard falls back to the camp quarter" | `jn2_orchard_falls_back`'s label, replacing §2.6's | — | `The orchard edge is falling back into the blocks` | 48 | HOLD (live if adopted) |
| | same trigger, `say` | Shai | "They have gone into the south blocks. Rifles follow them in; nothing heavier does." | 82 | HOLD (live if adopted) |
| **T-JN3a** "A belt in the square" | a placement change | — | no new line: §3.6's engine row on a belt covers it | — | HOLD (live if adopted) |
| **T-JN3b** "The chief rigs the north lane" | `zone_entered(north_lane)` → `spawn` → label | — | `A belt is on the north lane` | 27 | HOLD (live if adopted) |
| | same trigger, `say` | Idit | "A charge squad on the north lane, ahead of you. The chief has heard which road we chose." | 88 | HOLD (live if adopted) |
| **T-JN3c** "A demolisher that will not act alone" | L-JN7 (b) | — | §8, L-JN7 | — | n/a |
| **T-JN4a** "The empty route" | a line when the empty route is found | Idit | "This route is empty, start to end. Whoever dug it wanted it looked at." | 70 | HOLD (engine if adopted) |
| **T-JN4b** "A route still being dug" | a line on the dig advancing | Idit | "One route is still being dug, and it is longer each time we look at it." | 71 | HOLD (engine if adopted) |
| **T-JN4c** "They come out of the fence track" | a wave `from` a tunnel (G-12) | — | no line: IV's wave lines already say *down the fence track* | — | HOLD (engine if adopted, G-12) |

**T-JN4a, not written into the briefing.** The design wants the briefing to imply the empty route is the main one. Nothing in the sim makes one route the main one (no spoil, no width), so any such claim in Idit's picture is false for every player. Her picture may be wrong, but it must be wrong about the world, and here it would be wrong about the rules. The twist keeps its only honest line, the engine row above, said when the route is found empty.

---

## 8. Lines that rest on an open decision

Each decision of the design's §9 that changes text, its recommended option (written above), and the alternate where one can be written. Every alternate is `HOLD`.

| decision | recommended (written above) | alternate | what changes | lines | status |
|---|---|---|---|---|---|
| **L-JN1** plot | (a) *Three Quarters* | (b) *The Order Road*: III becomes a build-up, *The Road Held* | **Not written.** III's name, briefing, four objectives, debrief and trigger table are replaced by a mission the design does not specify (no zones, groups or clocks for (b)). IV's beat 2 would also gain the workshop | — | n/a |
| | | (c) *The Chief's Town*: the charge chief a failable primary in III | `the_charge_chief` becomes primary. Its text stands; its `say_on_fail` becomes a defeat line: *"He is off the north lane and out of the quarter, and he was the order."* (70). Beat 5 of III gains the chase. **Beat 5 not written**: the design gives (c) no clock and no exit rule to state | 1 | HOLD |
| **L-JN2** I's economy | (a) none | (b) a purse of 300, no rate | I's beat 5 becomes the line below (I stays six beats, 1163 characters). The fence-watch clause goes, and its carry stays silent | A crew is at work in the north of the square, and I cannot say on what. The camp has three hundred to spend on one more pair of eyes or one more squad, and nothing after it. (173) | HOLD |
| | | (c) a purse and an income zone on the order road | **Not written**: an income zone on the residents' road needs the design to say how the player holds it without standing among them | — | n/a |
| **L-JN3** the taking | (a) `abduct` | (b) the B form: a silent `remove` at 302 s | §1.6's `jn1_the_taking` and release rows go. Beat 4 becomes the first line below (I stays six beats, 1123 characters). The `remove` carries the second line as its `say` (civilian-drama T2 B) | Six more are by the north lane, and they wait for one of ours within four tiles. At five minutes somebody else moves them, so they reach the road before then or not at all. (172) · "Nobody is left by the north lane. There was no fight for it; whoever we had not reached was moved while we looked elsewhere." (124) | HOLD |
| | | (c) no taking | Beat 4 and `the_north_families` go; the six are not placed. **Beat 4 not rewritten**: the briefing then runs five beats, and Shai's clock beat would need a new cost | — | n/a |
| **L-JN4** IV's secondary | (a) `eliminate_hvt` | (b) `survive_until 300` | `the_complex_commander`, its two lines, `jn4_commander_runs` and beat 4 go. The clock's text is the shipped one, below. Beat 4 needs a new Shai line; **not written**, because the design would leave nothing in IV for it to state | Stay in the field for the first five minutes (44) | HOLD |
| **L-JN5** the hamlet's protection | (a) `no_collateral_above 10` | (b) twelve residents with an `evacuate_before` | **Not written**: the design gives (b) no refuge, muster or count | — | n/a |
| | | (c) the flag only | `keep_the_hamlet` and its `say_on_fail` go. Beat 6 becomes the line below (IV stays six beats, 1178 characters) | Answer it with rifles. A house is six Conduct and the hamlet is flagged; under fifty-five ends it, and the dusk makes neither number smaller. (141) | HOLD |
| **L-JN6** civilians in III | (a) none | (b) eight holdouts in the south blocks, secondary 5 of 8, 300 s | Adds an objective, a gathering label and two lines. **III's briefing is not rewritten for (b)**: it is at 1185 characters, and a seventh beat would push it past the shipped 1,225 | objective: Get five of the eight from the south blocks out inside five minutes (67) · label: `Residents are coming out of the south blocks` (44) · `say`: "Five out of the south blocks and on the road. The blocks are emptier than the lane, and the lane is the one we have to walk." (124) · `say_on_fail`: "Five minutes, and fewer than five came out of the south blocks. The rest are still in there, between us and the square." (119) | HOLD |
| **L-JN7** III's demolishers | (a) two `demo_squad` | (b) one `demo_squad` and one `demo_tzav` | **No text change**: beat 3 speaks of *a demolition squad*, which stays true of the one that remains | — | n/a |
| | | (c) a `dozer_d9` | Beat 3 becomes the line below (III stays six beats, 1161 characters). Beat 4's *the demolishers* stays | The short road is the main lane, and every tile of it is within two tiles of a house. A D9 that halts there levels the nearest one, and the Lavi fires on any house it can see men inside. (186) | HOLD |
| **L-JN8** one ground for three | (a) a named exception | (b) three maps | No text change at the level of these lines. Under (b) every place name would need re-reading against three new grids | — | n/a |
| **L-JN9** Act IV's region | (a) a town in `marj` | (b), (c) | No mission text. The board's lock line for a locked town in an open region is engine-owned chrome | — | n/a |
| **L-JN10** time limits | (a) twice the target | (b) 900 s on II | No text change: no line states `time_limit_s` | — | n/a |
| **L-JN11** the chief's escape | (a) he walks for the west exit | (b) he holds and dies where he stands | `jn3_chief_runs` and its `say`, and the chief's `say_on_fail`, go. Beat 5 becomes the line below (III stays six beats, 1131 characters) | The workshop has a crew and a man who runs it, the charge chief, and he does not leave it. Later two charge squads come in along the north lane from the west. (158) | HOLD |
| | | (c) he is IV's secondary | **Not written**: IV would have two job-title adversaries in one yard, and the design gives the chief no placement there | — | n/a |

---

## 9. Re-briefs of landed text

**Not applied in this branch.** The `aftermath` field is outside this agent's three JSON fields, so its owner is `mission-author`. It lands **with JN I**, because until then the old line is true: with no Act IV, the callsign has nowhere else to be given.

### 9.1 `wadi_halam_5_depot.json` `aftermath` (L-6)

**Old** (237):

> *The corridor is cut. Brigade signed the file at first light, the same hour of the same day it started. They are giving you the Ari'im — all of it, not a company in a yard. Idit brings the callsign down herself: Ari Actual. Five stars.*

**New** (171):

> *The corridor is cut. Brigade signed the file at first light, the same hour of the same day it started. They are giving you the Ari'im — all of it, not a company in a yard.*

- The first three sentences are kept as shipped. The callsign moves to JN I's `dispatch` (L-6, PO-3 a).
- *Five stars* is dropped because the promotion box on the same report prints the rank and the stars, and Shai's Colonel `promotion_line` (*"Five. They are giving me the brigade …"*, `commander.json`) speaks the same moment. Nothing is lost.
- The new line no longer closes the war. That is right under L-6, which moves the end to Mina Sahil IV.
- **Also required, not text:** the five locale overlays carry the old line (`data/locales/{en,de,es-ES,fr,ru}/missions.json`, the `wadi_halam_5_depot` row). The English row takes the new text. The four translations go to the translators: an overlay that keeps *Ari Actual* would give the callsign twice. Owner: `mission-author`.
- `storyline.md` §5 Option 1's quoted aftermath stays as written. It is the record of what O9 chose at the time. L-6 supersedes its placement, and the lead's Act IV storyline pass should say so there (D-JN6).

---

## 10. GDD amendments (exact text, unapplied)

Canon moved when the lead approved the arc (15 Nov 2026): there is an Act IV, it opens at Jurf Nadi, and the callsign comes at its start. This text lands **with the town's content**, as Qasr Liwan's and Bir Tarsha's did, so the GDD never lists a town the board cannot show. It touches §2 and §11 only.

**Version line:** `1.2.4` → **`1.2.5`**, appending to the status clause:

> ; §2 and §11 gain Act IV and Jurf Nadi, the return to the Marj (2026-11-21)

(The towns line already lists Qasr Liwan and Bir Tarsha with no bump to the version. If the lead wants that recorded, the clause becomes *; §2 and §11 gain Qasr Liwan and Bir Tarsha (2026-11-15) and Act IV's Jurf Nadi (2026-11-21)*.)

**§2, the towns line. Old:**

> **Towns:** Beit Sahwan, Qasr Liwan, Khan Rafid, Deir Amun, Bir Tarsha (Marj) · Tel Marum, Qarn Hadid, Umm Zeitoun (Sur) · Wadi Halam, Ein Qasab (Naharin).

**New:**

> **Towns:** Beit Sahwan, Qasr Liwan, Khan Rafid, Deir Amun, Bir Tarsha (Marj) · Tel Marum, Qarn Hadid, Umm Zeitoun (Sur) · Wadi Halam, Ein Qasab (Naharin) · Jurf Nadi (the Marj again, Act IV).

**§11, a new paragraph after the one that opens "Not every town opens a front or closes one.":**

> **Act IV is the return.** After Naharin the brigade is Shai's, and on the net he is Ari
> Actual. It is sent back to the Marj. Jurf Nadi, the camp quarter north of Beit Sahwan that
> it took in the first month, has filled again with the same doctrine. The front's villain
> was taken at Beit Sahwan IV, so the adversaries here are job titles, a charge chief and a
> complex commander, and neither speaks. The town opens with a cell leading residents away
> on foot, which the player can stop, and closes on a ceasefire that is told and not played.

**Not written here, flagged:** §11's sentence *"The end of the war is said once: on the report of the victory that closes the last front …"* stays true in its words under L-6, but which victory that is moves to Mina Sahil IV. That is Mina Sahil's block.

---

## 11. Defects and gaps found while writing

| # | finding | owner | class |
|---|---|---|---|
| **D-JN1** | II's four `timer_s(2)` `withdraw_to` triggers (one per resident group, MDD §5.2) would print four labels in the same second on a four-line feed. Give the four placements one group (the design already shares a group across placements: III's `lane`), and use one trigger with one label (§2.6) | `level-scripter` | today |
| **D-JN2** | MDD §5.1's draft label *They are taking people down the north lane* and §5.2's *Men are coming out with the residents* are outside the register's label shape and nouns. Replaced in §1.6 and §2.6 | `level-scripter` | today |
| **D-JN3** | Nothing fires on a captive being **taken**: `abduct`'s removal is not a trigger condition. The feed's `taken (n)` is engine-owned and live; the only authored line after the fact is `the_north_families`'s `say_on_fail`. Do not bind a `remove` of `jn_takers` to their reaching `west_exit`: the escort's leader arrives first, and removing the escort lets go every captive still trailing it | `level-scripter` | today |
| **D-JN4** | III's chief and IV's commander leave by a `remove`, and their `eliminate_hvt` fails on the same tick. One line, on the objective's `say_on_fail`; the `remove` carries none | `level-scripter` | today |
| **D-JN5** | MDD §5.4 and the outline's paragraph 15 put the ceasefire's end in IV's `aftermath`; L-14 (the decision of record, MDD §0) puts it in Mina Sahil I's `dispatch`. This sheet follows L-14. If the lead wants both in IV, a second sentence fits: the line is 160 of 240 | the lead | decision |
| **D-JN6** | The Wadi Halam V `aftermath` re-brief (§9.1) also touches five locale overlays and leaves `storyline.md` §5's quotation as history | `mission-author`, translators | today |
| **D-JN7** | MDD §5.1: *a belt seen first is a belt that does not spring*. The read the design cites (`mission.ts:4293-4313`) is the carried form at spawn. Whether an identification **inside** the mission disables an `ambush` is not read here. The briefing is worded to hold either way; if it is true, `playtest` can say so and beat 3 can be sharper | `level-scripter` | read |
| **D-JN8** | The four locale overlays need rows for four new missions (`tools/validate_narrative.mjs`), MDD §6.3 | `mission-author` | today |
| **D-JN9** | A captive's **release** (the escort down, or a soldier within four tiles) has no trigger condition, and whether `group_in_zone` accepts a civilian group is not read. The release line is `engine`. Smallest proposal: an `on.kind: captives_released` naming the `abduct` trigger | `sim-guard` | engine |
| **G-N1** | a say-only trigger (`do` optional, or a `do.kind` that does nothing). §5's ten rows wait on it | `sim-guard` | engine |
| — | a trigger that watches a `SimEvent` (`identified`, `fire`, construction complete, aid-post discharge, `ventOpened`, structure destroyed). Nine rows wait on it, and T-JN4a/b | `sim-guard` | engine |

**Lines the design left too open to write** (each is in §8): L-JN1 (b) the whole of III; L-JN1 (c) III's beat 5; L-JN2 (c); L-JN3 (c) beat 4; L-JN4 (b) beat 4; L-JN5 (b); L-JN6 (b) the briefing; L-JN11 (c).

---

## 12. Verification

Run on the finished file by script, never by eye. The script lives in the session scratchpad and is not committed.

- **Briefings.** Each JSON string was split by a Python port of `packages/app/src/ui/loading.ts` `briefingBeats` (split on `(?<=[.!?])\s+`, pack at most two sentences and 240 characters). The beats it returns equal the beat tables, row for row, in all four. Each `briefing_sections` split (beat 1 · beat 2 · beats 3 to 5 · beat 6) joins with one space to the `briefing` exactly, and each section's own `briefingBeats` returns its beats, so the deploy screen and the commander bar agree.
  - JN I: 1174 characters in 6 beats.
  - JN II: 1214 in 6.
  - JN III: 1185 in 6.
  - JN IV: 1149 in 6.
  - All four are inside the shipped 385 to 1,225 band. Every §8 alternate beat was spliced into its briefing and re-split: each stays six beats and inside the band.
- **Limits.** Every `say`, `dispatch`, `aftermath` and `debrief` line is 240 or fewer and at most two sentences. Every trigger label is 48 or fewer with no full stop. Every objective text is 72 or fewer (civilian-drama §9's authoring ceiling) with no full stop. Every character count in this sheet was computed with Python `len()` and written in by the script.
- **Words.** No string contains a word from civilian-drama §9.1's *words not to use*, nor *withdrawn* or *withdrawal*.
- **Status.** Every row that carries a line, in every table that has a status column, carries `live`, `engine` or `HOLD`; a row with no line reads `n/a`. Counted over §1 to §8 by the script: **`engine`: 20 rows**, each a distinct line (10 in the mission tables, 10 in §5). **`HOLD`: 27 rows**, of which 3 would be `engine` if their twist were adopted (§7). `schema`: 0.
- **Read aloud, in beat order**: Idit's picture, Shai's plan, alternating, closing on a cost, in all four.
- **Not run:** `pnpm validate:data` and `pnpm test`. No JSON and no code changed, so neither has anything of this sheet's to check.
