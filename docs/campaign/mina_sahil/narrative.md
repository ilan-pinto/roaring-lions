# Mina Sahil: Narrative Trigger Sheet

**Act IV · the return · the Marj Strip · Ashwar Front · *The Long Ground*, town 4 of 4 new, the
second and last town of Act IV and the last town of the campaign. Shai Hammai is a Colonel in all
four missions and is not promoted here (L-3). The brigade has been his since Jurf Nadi I (L-6).
Mina Sahil IV, *The Line*, is the campaign's last mission, and its closing lines are the war's
last words.**

**Date:** 2026-11-21 · **Author:** `narrative-designer` · **Status:** authored text, written
against a Mission Design Document that is a **proposal**: `docs/campaign/mina_sahil/design.md`
(2026-11-21) has not been signed by the lead (its §8). The arc is approved (L-1 to L-16, 15 Nov
2026). Every line is written against the design's **recommended** option of each open decision
(LD-1 to LD-12), and every line that depends on one names it in its `depends` column. Where the
design rests a mechanic on something it did not read (G-MS4 to G-MS7), the line that leans on it
says so and §9 carries the fallback text.

**Nothing in this pass was applied to any data file.** None of the four
`data/missions/mina_sahil_*.json` files exists, no `mina_sahil` map exists, and the town is not in
`world.json` or in `mission.schema.json`'s `town` enum (MDD G-10, G-14). There is no `name`,
`briefing` or `objectives[].text` to edit, so `pnpm validate:data` has nothing of this sheet's to
check. `mission-author` pastes every string below when the files land. The re-briefs in §10 and
the GDD block in §11 are exact text, also unapplied, for the reasons given there.

**Upstream:** `docs/campaign/mina_sahil/design.md` (all of it: §0 and D-MS1, §2, §3.3, §4, §5.1 to
§5.6 and their story hooks, §7, §8, §9); `docs/campaign/the_long_ground/arc-outline.md` (§2 rows 16
to 19, §3 "Mina Sahil: the line", §10 PO-3, §11); `transposition.md` §1 (the Line has no colour and
no real name); `docs/campaign/jurf_nadi/design.md` §2 (what this town inherits: the pause came and
went). **Contract:** `docs/campaign/README.md`. **Canon:** `docs/campaign/storyline.md` §0 (D9, D11,
D12, D18), §2.1 to §2.4, §5; `docs/campaign/civilian-drama.md` §9.1 (the register) and §9.3 (the
templates); `docs/GDD.md` §2 and §11. **Format:** follows `docs/campaign/bir_tarsha/narrative.md`
and `docs/campaign/qasr_liwan/narrative.md`.

**Downstream:**
- `mission-author`: four `name`s, four briefings (and their `briefing_sections`), 20 objective
  texts, two `dispatch`es, one `aftermath`, eight `debrief` lines, every `say`, one
  `hostages_place`. The Wadi Halam V `aftermath` re-brief is the Jurf Nadi sheet's (§10.1).
- `level-scripter`: trigger ids, labels and bindings; the hour's collision (§12, D-MS-N1); the
  four UNREAD reads the lines lean on (G-MS4 to G-MS7); the twist lines in §8.
- `sim-guard`: G-MS3 (the board writes the objective's `count`, not the number who came, §12
  D-MS-N2); the say-only trigger the ambient lore and four trigger-table lines need.
- `app` (the catalogue): the closing exchange and the board's resting line (§5.3, §10.2).
- `render-vfx`: nothing new.

---

## 0. How to read this sheet

### 0.1 Status vocabulary

| status | means |
|---|---|
| `live` | the surface and the event the line hangs on both exist in shipped code. The text reaches a player the moment `mission-author` pastes it into the field named in the row |
| `engine` | nothing can fire the line today: a line on a `SimEvent`, on a structure falling, on a say-only trigger (a trigger needs a `do`), or on the supply corridor's state |
| `HOLD` | the surface is live, but the line waits on a decision that is not this sheet's: a twist `level-scripter` has not adopted, a trigger that still needs a `do` chosen, or a catalogue line owned by `app` |

**`schema` is 0 in this sheet.** Every row is `live`, `engine` or `HOLD`. The counts are §13.
**No `engine` line here can ride a tutorial step**: the step machine
(`data/schemas/tutorial.schema.json`) is gated to the tutorial mission.

**The `depends` column.** `LD-n` is a lead decision in `design.md` §8, written here at its
recommended option; if the lead rules the other way, §9 has the replacement. `G-MSn` is a mechanic
the design marks UNREAD; the line is true only if `level-scripter`'s read confirms it, and §9 has
the fallback. A dash means the line depends on nothing open.

Checked against this worktree, not recalled:
- `mission.schema.json` `$defs/say` is `{ speaker ∈ shai | idit | net | enemy, text ≤ 240 }`,
  carried by `objectives[].say`, `objectives[].say_on_fail`, `triggers[].say`,
  `enemy.waves[].say`, `debrief.victory` and `debrief.defeat`.
- `dispatch` and `aftermath` are strings of 240 or fewer. `hostages_place` is 40 or fewer, read by
  the board as `"{head} {count} came back at {place}."` (`en.json` `world.hostages.back`;
  `campaign.ts` `hostagesLine`), where `{head}` is "Nobody still out." or "{n} still out.".
- A trigger's `label` is 48 or fewer with no full stop, and it is what the feed prints. An
  unlabelled trigger prints nothing, a `remove` is silent (it may still carry a `say`: the shipped
  `beit_sahwan_4_subterranean` `the_streets_are_cleared` does), and `validate:data` refuses a
  shipped non-`remove` trigger without a label.
- The after-action report prints, in order, the mission's `debrief` line, its `aftermath`, and on
  the victory that finishes the campaign the four `debrief.closing.*` lines, Idit, Shai, Idit,
  Shai (`ui/debrief.ts` lines 223 to 246; `campaign-close.ts` `CLOSING_SPEAKERS`). So the war's
  very last words are `debrief.closing.4`, Shai's.
- Objective text has no code cap; the authoring ceiling is 72 (`civilian-drama.md` §9), and every
  text here is under it.

### 0.2 The two voices

The deploy screen and the commander bar show one speaker at a time, and `briefing` is one string.
So in the JSON each briefing reads as one voice end to end. In this sheet each briefing is a
two-hander with a speaker per beat, because it has to be written and read aloud that way: Idit's
picture, Shai's plan, alternating, closing on a cost.

- **Shai, Colonel.** He commands the brigade now and still speaks as he did with a company:
  second person, present tense, one tile-level fact, a cost at the end. He never says First Light
  aloud in an order.
- **Idit.** What is known, how well, and what knowing more costs. **She never gives an order**, in
  the briefing or on the radio. She is the one who says the number.
- **No `enemy` line in this town (D-MS1, LD-8 (a)).** Nadir Sahim was taken at Beit Sahwan IV; Act
  IV's adversaries are job titles (L-5): **the edge watch** (I), **the observer** (II), **the last
  cell** (III, IV). None of them speaks. No `enemy` speaker appears anywhere below.

### 0.3 The rules that bind every line here

- **Doctrine, never a people.** The Ashwar Front is tunnels, ambush and human terrain. The people
  of Mina Sahil are people who live in a harbour district two armies have fought over twice. No
  line gives a faction a population, a faith, an accent or an idiom.
- **The taken are never characterised (L-16, `civilian-drama.md` §9.1 rules 4 and 7).** The eight
  at the Line are "the people taken at First Light", "the first four", "the second group". No role,
  rank, age or sex, no pronoun beyond *they*. No line says what was done to them, why they were
  held or what the terms gave for them. Their verbs are *walk*, *come in*, *came back*, and a
  number.
- **Residents are lost or taken, never killed.** Adults only (`figures: "adults"` on every
  civilians block in this town). A resident hit by crossfire is *down*, said once, in an `engine`
  radio line only, never in a label or a toast. Those still north of the Cut at II's deadline are
  *taken*, after the fact, never shown.
- **No harm to anyone already taken (D18).** No line implies danger to the eight at the Line; the
  one line about their walk says nobody is walking with them, which the design's assertion A-IV-3
  makes true.
- **The Line has no colour, no real name and no real analogue** (GH-1440, transposition §1). It is
  *the Line*, a marked boundary with crossings. No line in this sheet names a colour for it, and
  none names or alludes to a real line, map, agreement or place. The word *ceasefire* appears once,
  in IV's `dispatch`; elsewhere it is *the terms* and *the hour*.
- **No victory language at the end (R-10).** No line in IV, its `aftermath` or the closing exchange
  uses *won*, *win*, *victory*, *peace* or *triumph*. The war ends on a stop.
- **Nothing in the sheet says "withdraw" or "withdrawal"** (`civilian-drama.md` §9.1, words not to
  use; `player-wording.test.ts` holds the catalogue to it). The forward force *comes back* and is
  *brought back behind the Line*.
- **Names.** No proper noun is coined. *Mina Sahil*, *the Cut* and *the Line* are L-2 canon; *Qasr
  Liwan* and *First Light* are shipped canon. Every other place is a feature from `design.md` §3:
  the east quarter, the south quarter, the staging ground, the band, the firing line, the city
  edge, the water tower, the ring road, the junction, the garden wall, the barricade, the customs
  house, the harbour square, the north quay, the south quay, the fish market, the harbour office,
  the harbour mouth, the crossings, the handover, the refuge.
- **Real equipment names are admitted** (storyline §2.4 rule 6): *D9*, *Lavi*, *Namer*. No new
  line uses the brigade's number (L-10); the brigade is *the brigade* or *the Ari'im*.
- **Conduct, never ROE.** Each `no_collateral_above` text states its number.
- **Static text must hold for every outcome (D9).** No `debrief`, `aftermath` or `say` assumes a
  secondary was done, that exactly the minimum came in, or that a unit survived. Each defeat line
  holds for every way its mission can be lost: its clock, its ceiling, an escort loss, or the time
  limit.
- **Restraint is consequence.** A line says what a round costs, never why it is wrong.
- **The Marj is arid, and Marj maps have no olives** (the 7 Sep ruling). No grove appears.

### 0.4 Decisions recorded before the text

1. **Two `dispatch`es: I and IV.**
   - I opens a new town (the house rule) and carries the end of the second pause (L-14, I-1). Jurf
     Nadi IV's `aftermath` tells the ceasefire and the buffer; this line tells only that it ended.
   - **IV's is a mid-town `dispatch`**, which has shipped precedent (`qasr_liwan_2_foothold`,
     `qasr_liwan_3_buildup`). It is the only place the word *ceasefire* is said, in the story
     voice, because Shai cannot say "it was agreed in the night" without narrating. Struck, its
     facts fall back on beat 1 of IV's briefing, which carries them all.
   - II and III have none.
2. **One `aftermath`: IV.** It is the war's end, said once (L-6, GDD §11). No mid-town `aftermath`
   is written: the four shipped Long Ground ones each close a town, a pause or an act, and this
   town's only close is the war's.
3. **No `briefing_video`** on any of the four. `validate_data.mjs` requires the file, and the lead
   cuts these himself.
4. **`hostages_place`: IV only**, `the Line` (8 characters). The board reads *"{head} Six came
   back at the Line."* No other mission here carries a `hostages: true` objective (MDD §2).
5. **`briefing_sections`** are given for all four, split at beat seams, so the sectioned deploy
   screen and the unsectioned beats read identically. Their texts joined with one space spell the
   briefing exactly (`validate_briefing.mjs`). No section `image` is proposed: `assets/ui/plates/`
   holds none for this town (MDD §6.3), and adding one is the lead's art call.
6. **The last words.** The report of IV's victory reads: Idit's debrief line (the count), the
   `aftermath` (the stop), then the closing exchange (§5.3), whose fourth line, Shai's, is the
   last thing the campaign says. Each is written to stand alone, because the closing exchange
   shows only on the victory that finishes the war, and the `aftermath` shows on every replay.

---

## 1. `mina_sahil_1_buildup`: Mina Sahil I · Held Ground

`buildup` · day · **Colonel** · requires **R I** · produces **R M C X I** · `target_minutes` 7 ·
`time_limit_s` 840 · **economy**: a camp, 500 + 150/min, supply corridor from `supply_entry`,
income `held_east` 40 and `held_south` 40, `intel_start` 150, field works (2 outposts, 1 medic
station) · **Decision:** who holds what, and whether the purse buys outposts or men while the D9
and the demo squad work the band the mortar watches.

### 1.1 `name`

`Mina Sahil I — Held Ground` (26 characters)

Town, numeral, name, as `Qasr Liwan I — One House` and `Bir Tarsha I — The Gate Road`. The
outline's own name, and the verb the player performs every second of the mission.

### 1.2 `dispatch`: 225 characters

> *The ceasefire ended the way the first pause did, all at once and without a word across the
> Cut. The brigade goes back into Qasr Liwan by its harbour district, Mina Sahil, and this time
> the order is to take ground and keep it.*

Narrator, story voice. Sentence one is I-1, told and not played (L-14). *The ceasefire* is the
word the Jurf Nadi IV `aftermath` leaves the player with (*"A ceasefire took hold that week …
for as long as it held"*, Jurf Nadi sheet §4.6), and *the first pause* is Qasr Liwan III's, which
ended from three sides at four minutes. It does not say who broke it. Sentence two names the town
and its premise (P5-a: held, not raided). It names no enemy and no atrocity. Status `live`.
Depends: D-JN5 (§9.4).

### 1.3 `briefing`: 6 beats

| beat | speaker | line | chars | depends |
|---|---|---|---|---|
| 1 | **Idit** | The approach to the harbour district is two quarters, east and south, with the staging ground between them. West of them is a cleared band the Front has dug into a firing line, and it faces both. | 195 | — |
| 2 | **Shai** | Hold each quarter for four minutes, and level everything in the band inside six and a half. The minutes add up, so a quarter you are pushed out of does not start again from nothing. | 181 | — |
| 3 | **Idit** | Their mortar is in the harbour square, out of sight, and it reaches the band and not the quarters. Its eyes are two cells in the houses of the city edge, and one drone sweep buys their picture. | 193 | G-MS6 |
| 4 | **Shai** | Berms are low, and each one is an order to the D9 or the demo squad. Work the band from its east edge: the west edge is two tiles from the houses, and a halted blade levels a house with nobody ordering it. | 205 | LD-11 |
| 5 | **Idit** | I expect pushes at two minutes, three and a half and five. The first crosses the convoy's road into the east quarter, and while it stands beside that road the camp is paid half. | 177 | — |
| 6 | **Shai** | The city edge is flagged: a heavy round in it is three Conduct, a house six, and more than twelve ends it. Logistics buys outposts or men, and every outpost is a squad the camp did not build. | 191 | — |

Read aloud: her ground, his clock, her mortar and its eyes, his blade, her pushes, his bill.

- **Beat 1** is the map in one breath: two quarters, a staging ground between them (`staging`,
  where the force starts, so neither hold is paid at t=0, R-6), and the band (x 25 to 32) with the
  firing line inside it.
- **Beat 2** gives three primaries: two `hold_for` 240 s and the `raze` at 390 s, said as *six and
  a half*. The second sentence is `hold_for`'s cumulative count (`holdTicks` does not reset on a
  contest, MDD §5.1), said as a cost the player can plan around.
- **Beat 3.** `mortar_lot` (16,24), range 16, reaches x 32: the band and not the quarters (R-3).
  *Its eyes* rests on G-MS6 (does the mortar fire on what another of its side has seen?); the
  fallback in §9.1 calls them *two cells that watch the band*. *One drone sweep* is `intel_start`
  150, exactly the sweep's price. It is the carrying secondary said as a gap she can close.
- **Beat 4.** The seven low-profile tiles (4 H, 3 g) fall only to an explicit `demolish` each
  (`by_order: true`). The second sentence is the bait (`stepDemolition`'s automatic branch): the
  band's west edge is within two tiles of the city edge houses at x 24 (A-I-1 keeps every home
  three tiles from `firing_line` itself, not from the band).
- **Beat 5** is the three waves (120, 210, 300 s) as a forecast (*I expect*), and the supply
  corridor: W1's route crosses the convoy's road, and an uncontested enemy within two tiles of it
  halves the base rate (README).
- **Beat 6** is the ceiling (12): a house is 6, two are at the line, a third is over. *A heavy
  round* is a mortar or tank round in `city_edge`, 3 under the per-zone cooldown; rifles cost
  nothing. The second sentence is the purse's decision: an outpost is 350, a squad 292. The
  outposts are raised by the D9 or the demo squad, so the line does not say the camp builds them.

**`briefing_sections`** (texts joined with one space spell the briefing):

| section | beats |
|---|---|
| `situation` | 1 |
| `mission` | 2 |
| `execution` | 3, 4, 5 |
| `notes` | 6 |

**The JSON string, to be pasted whole (1,147 characters, splits into 6 beats by a port of
`briefingBeats`):**

> The approach to the harbour district is two quarters, east and south, with the staging ground between them. West of them is a cleared band the Front has dug into a firing line, and it faces both. Hold each quarter for four minutes, and level everything in the band inside six and a half. The minutes add up, so a quarter you are pushed out of does not start again from nothing. Their mortar is in the harbour square, out of sight, and it reaches the band and not the quarters. Its eyes are two cells in the houses of the city edge, and one drone sweep buys their picture. Berms are low, and each one is an order to the D9 or the demo squad. Work the band from its east edge: the west edge is two tiles from the houses, and a halted blade levels a house with nobody ordering it. I expect pushes at two minutes, three and a half and five. The first crosses the convoy's road into the east quarter, and while it stands beside that road the camp is paid half. The city edge is flagged: a heavy round in it is three Conduct, a house six, and more than twelve ends it. Logistics buys outposts or men, and every outpost is a squad the camp did not build.

### 1.4 Objectives

Objective ids are the design's; `mission-author` and `level-scripter` own them. Each `text` is read
once as an order and once as a toast, `OBJECTIVE COMPLETE — <text>`.

| id | type · target | as an order | chars | as a toast | status | depends |
|---|---|---|---|---|---|---|
| `hold_east` | `hold_for` · `held_east`, 240 s · primary | `Hold the east quarter for four minutes` | 38 | OBJECTIVE COMPLETE — Hold the east quarter for four minutes | live | — |
| `hold_south` | `hold_for` · `held_south`, 240 s · primary | `Hold the south quarter for four minutes` | 39 | OBJECTIVE COMPLETE — Hold the south quarter for four minutes | live | — |
| `raze_line` | `raze` · `firing_line`, 390 s, `by_order` · **primary, failable** | `Level the firing line in six and a half minutes` | 47 | OBJECTIVE COMPLETE — Level the firing line in six and a half minutes | live | — |
| `keep_quarters` | `no_collateral_above` 12 · **primary, failable** | `Lose no more than 12 Conduct` | 28 | OBJECTIVE COMPLETE — Lose no more than 12 Conduct | live | — |
| `water_tower` | `capture` · `water_tower`, 15 s · secondary | `Hold the water tower for fifteen seconds` | 40 | OBJECTIVE COMPLETE — Hold the water tower for fifteen seconds | live | — |
| `edge_watch` | `locate` · `ms_edge_watch` · secondary, `carries` → II | `Identify the watch in the city edge houses` | 42 | OBJECTIVE COMPLETE — Identify the watch in the city edge houses | live | LD-6 |

- `hold_east` and `hold_south` read true as toasts because a `hold_for` completes only on its 240th
  held second.
- `raze_line` names its clock as a duration, as Bir Tarsha IV's `clear_works` does.
- `water_tower` follows `bir_tarsha_2_foothold`'s `take_the_roof`: a `capture` says its seconds.
- `edge_watch` calls the cells by their job, the watch, and by where they are. LD-6 (a) is what
  makes it a carrying secondary and gives the mission its third star.

### 1.5 `debrief`

> **victory** · Idit: *"Both quarters are held and the band is flat. The city edge has nothing
> left in front of it, and it knows what comes next."* (121)

> **defeat** · Shai: *"Not today. The firing line still faces the quarters, and nothing we
> stood on this morning is ours tonight."* (106)

A victory needs both holds, the raze and the ceiling, so every clause is true on every win; it does
not claim the watch was found. The defeat holds for the raze clock, the ceiling and the time limit:
the firing line is the one thing every loss leaves standing in the fiction, and a defeat writes
nothing to the ledger, so nothing was kept. Status `live`.

### 1.6 Trigger table

| event | channel | speaker | line | chars | overlay / audio | status | depends |
|---|---|---|---|---|---|---|---|
| mission start | `title` | system | `Mina Sahil I — Held Ground` · *4 primary objectives* | 26 | `hud.announce` | live | — |
| mission start | `dispatch` | narrator | §1.2 | 225 | title card | live | — |
| mission start | `brief` | Idit / Shai | §1.3, beats 1 to 6 | 1147 | deploy screen, then the commander bar | live | — |
| `zone_entered(held_east)` → `ms1_east_vent` (`spawn` 2 `militia_cell` at `vent_east`) | `toast` | system | `A shaft has opened in the east quarter` | 38 | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "A shaft has opened inside the east quarter, behind whoever is holding it. Two cells, and the hold stops counting while they stand in it." | 136 | `triggers[].say` | live | — |
| `zone_entered(held_south)` → `ms1_south_vent` (`spawn` 2 at `vent_south`) | `toast` | system | `A shaft has opened in the south quarter` | 39 | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "The south quarter too: a shaft under the houses, and two more cells. They were dug in long before we came back." | 111 | `triggers[].say`. *Too* is true either way round: whichever vent opens second, the player has already heard of shafts in the briefing's band | live | — |
| `zone_entered(firing_line)` → `ms1_line_wakes` (`commit works` by zone → (30,22)) | `toast` | system | `The firing line is turning onto the band` | 40 | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "The missile team and the rocket team are coming off the firing line into the band. They are walking at whatever of ours is in it." | 129 | `triggers[].say` | live | — |
| wave W1, 120 s (`west_n` → `east_rally`) | `toast` | system | `enemy reinforcements — 3 units inbound · <place>` | — | alert layer, hard-coded | live | — |
| same wave | `radio` | **Idit** | "Three coming down from the north end of the ring road for the east quarter, and the convoy's road is in their way." | 114 | `enemy.waves[].say` | live | — |
| wave W2, 210 s (`city_sw` → `south_rally`) | `radio` | **Idit** | "Three out of the city's south-west corner for the south quarter. One of them is a charge squad." | 95 | `enemy.waves[].say` | live | — |
| wave W3, 300 s (east and south, two waves) | `radio` | **Idit** | "Both quarters at once: three for the east, one of them on a bike, and two for the south. This is the push an outpost is for." | 124 | `enemy.waves[].say` on the east wave only; the south wave carries none, so one line reaches the bar | live | — |
| `objective(hold_east, complete)` | `radio` | **Shai** | "The east quarter is held. The convoy's road runs through it, so leave enough there to keep it that way." | 103 | `objectives[].say` | live | — |
| `objective(hold_south, complete)` | `radio` | **Shai** | "The south quarter is held. What is standing in it now is what keeps it." | 71 | `objectives[].say` | live | — |
| `objective(raze_line, complete)` | `radio` | **Shai** | "The band is level. Nothing between the quarters and the city edge faces east any more." | 86 | `objectives[].say` | live | — |
| `objective(raze_line, failed)` | `radio` | **Idit** | "Six and a half minutes, and the firing line is still facing the quarters. Nothing we hold in front of it stays held." | 116 | `objectives[].say_on_fail` | live | — |
| `objective(keep_quarters, failed)` | `radio` | **Shai** | "That is past twelve. The houses on the city edge are in the count, and they were never the work." | 96 | `objectives[].say_on_fail` | live | — |
| `objective(water_tower, complete)` | `radio` | **Idit** | "The tower is ours. That is forty Intel toward the next thing I can buy you." | 75 | `objectives[].say`. Every completed objective pays 40 (`INTEL_PER_OBJECTIVE`); the line does not say what 40 buys | live | — |
| `objective(edge_watch, complete)` | `radio` | **Idit** | "Marked: two cells in the city edge houses, the mortar's eyes. When we go over the ring road they will be on my board, and they will not get the first shot." | 155 | `objectives[].say`. The carry into II, said when it is bought | live | LD-6, G-MS6 |
| supply corridor cut | `radio` | **Idit** | "The convoy's road is cut beside the east quarter. The camp is on half pay until that road is clear." | 99 | no trigger reads the corridor (G-MS8) | engine | — |
| `SimEvent identified` on the mortar | `radio` | **Idit** | "That is their mortar, in the harbour square, laid on the band. It cannot reach the quarters, and it does not need to." | 117 | no trigger can watch a `SimEvent` | engine | — |
| an outpost completes | `radio` | **Shai** | "Outpost up. Three in it hold what a squad would." | 48 | a field work completing is not a trigger condition | engine | — |
| the D9 levels a house on the city edge with no order | `radio` | **Shai** | "That house was not the order. Keep the blade on the east edge of the band." | 74 | a structure falling is not a trigger condition | engine | LD-11 |
| `evacuated` | — | — | none: no civilians in this mission | — | — | — | — |
| `missionEnd(victory)` | `toast` | system | `MISSION ACCOMPLISHED — Conduct n, k units survive` | — | hard-coded | live | — |
| `missionEnd` | `debrief` | Idit (victory) / Shai (defeat) | §1.5 | 121 / 106 | end screen, portrait and plate | live | — |

**Trigger labels, for `validate:data`:**

| trigger id | on → do | label | chars |
|---|---|---|---|
| `ms1_east_vent` | `zone_entered(held_east)` → `spawn` | `A shaft has opened in the east quarter` | 38 |
| `ms1_south_vent` | `zone_entered(held_south)` → `spawn` | `A shaft has opened in the south quarter` | 39 |
| `ms1_line_wakes` | `zone_entered(firing_line)` → `commit works` | `The firing line is turning onto the band` | 40 |

The three labels are the design's own, checked here. The two vent labels differ because both
triggers fire in one mission.

---

## 2. `mina_sahil_2_clearance`: Mina Sahil II · The City Edge

`clearance` · day · **Colonel** · requires **R I** · produces **R M C X E** · `target_minutes` 7 ·
`time_limit_s` 840 · **economy** (LD-5 (a)): a camp, 400 + 100/min, income `ring_road` 20 and
`cut_crossing` 12, `intel_start` 100 · **Decision:** cut the barricade by hand or by gun, the
observer first or the junction first, and a medic or a squad from the camp.

### 2.1 `name`

`Mina Sahil II — The City Edge` (29 characters)

The outline's own name. The ring road is where the city edge begins (MDD §3.1).

### 2.2 `dispatch`

None. II has no hook the briefing does not carry: the Cut's history is beat 1.

### 2.3 `briefing`: 7 beats

| beat | speaker | line | chars | depends |
|---|---|---|---|---|
| 1 | **Idit** | Thirty residents of the city's south edge have been told to cross the Cut, by the road the first winter's residents took. They wait in three groups along the garden wall, and walk once one of ours is within four tiles. | 218 | — |
| 2 | **Shai** | Take the ring road junction, and get sixteen of them south of the Cut inside five and a half minutes. Twenty-four is the number I want. | 135 | — |
| 3 | **Idit** | A barricade held by two cells stands between the ring road group and the refuge. The way round is half a minute more in the open. | 129 | draft walk |
| 4 | **Shai** | The demo squad takes it down in four orders and costs nothing. The Lavi's gun takes it down fast, three tiles from the people behind it, and anything it puts among them is billed. | 179 | — |
| 5 | **Idit** | Their observer is two floors up in the customs house, and he sees the crossing. He calls the mortar onto any soldier there, and every soldier in a crowd gives it a reason to fire there. | 185 | G-MS6 |
| 6 | **Shai** | Walk them with as few of ours as the walk needs, and buy a medic before another squad. A house in the south of the city is six Conduct, and below fifty the mission is over. | 172 | LD-5 |
| 7 | **Idit** | When two in five of the cells here are down, the observer leaves by the harbour and I do not get him back. Whoever is still north of the Cut at five and a half minutes is taken. | 177 | — |

Read aloud: her crowd, his count, her barricade, his two ways through it, her observer, his
restraint, her clock.

- **Beat 1** is the design's hook: the same road as Qasr Liwan II's residents, *the first winter's*,
  without naming that mission. *Thirty* is the "M" tier of the crowd ladder. *Along the garden
  wall* is where the three musters are (`muster_mid`, `muster_ring`, `muster_west`, rows 36 and
  37, the wall on row 39). The shepherd rule is `civilians.ts` `SHEPHERD_RADIUS_SQ`.
- **Beat 2** gives both primaries (`capture ring_road` 20 s; `evacuate_before cut_refuge` count 16,
  330 s) and the higher bar of the secondary (24) in Shai's voice, as a want and not an order.
- **Beat 3** is T4, the blocked road. *Half a minute more* is the design's draft walk (29 tiles
  against 8, about 26 s at 0.8 tiles a second); `level-scripter` re-measures, and if the number
  moves the line becomes *The way round is the long way, and all of it in the open.*
- **Beat 4** is T4's two ways through. *Four orders* is the four `sandbag_wall` tiles, low-profile
  and `per_tile`. *Three tiles from the people behind it* is the design's measurement, which is
  outside `DANGER_CLOSE_SQ` (2 tiles): so the line does not say the shot is billed, only that
  whatever reaches the crowd is.
- **Beat 5** is crossfire, B form (`civilian-drama.md` §9.3 T1-B): the mortar fires on soldiers and
  the rounds fall among the crowd. *He calls the mortar* rests on G-MS6; the design itself says the
  line goes if the read fails, and §9.1 has its fallback.
- **Beat 6** is the restraint said as a method, the purchase the economy offers (LD-5), and the
  Conduct numbers: a house is 6; `fail_below` 50 is *below fifty the mission is over*. The design's
  per-resident Conduct cost is not said: no shipped briefing prices a person, and this one will not
  be the first.
- **Beat 7** is `ms2_observer_moves` (`casualties_pct` 40, of the enemy side anywhere on the map,
  so *two in five of the cells here*, as Bir Tarsha V's *a third of the cells on this strip*) and
  the silent `remove` at 332 s, said in the register's B form: *is taken*, after the fact, with no
  purpose and no method.

**`briefing_sections`:**

| section | beats |
|---|---|
| `situation` | 1 |
| `mission` | 2 |
| `execution` | 3, 4, 5, 6 |
| `notes` | 7 |

**The JSON string, to be pasted whole (1,201 characters, splits into 7 beats):**

> Thirty residents of the city's south edge have been told to cross the Cut, by the road the first winter's residents took. They wait in three groups along the garden wall, and walk once one of ours is within four tiles. Take the ring road junction, and get sixteen of them south of the Cut inside five and a half minutes. Twenty-four is the number I want. A barricade held by two cells stands between the ring road group and the refuge. The way round is half a minute more in the open. The demo squad takes it down in four orders and costs nothing. The Lavi's gun takes it down fast, three tiles from the people behind it, and anything it puts among them is billed. Their observer is two floors up in the customs house, and he sees the crossing. He calls the mortar onto any soldier there, and every soldier in a crowd gives it a reason to fire there. Walk them with as few of ours as the walk needs, and buy a medic before another squad. A house in the south of the city is six Conduct, and below fifty the mission is over. When two in five of the cells here are down, the observer leaves by the harbour and I do not get him back. Whoever is still north of the Cut at five and a half minutes is taken.

### 2.4 Objectives

| id | type · target | as an order | chars | as a toast | status | depends |
|---|---|---|---|---|---|---|
| `take_ring` | `capture` · `ring_road`, 20 s · primary | `Take the ring road junction` | 27 | OBJECTIVE COMPLETE — Take the ring road junction | live | — |
| `residents_south` | `evacuate_before` · `cut_refuge`, count 16, 330 s, `group` [`res_mid`, `res_ring`, `res_west`] · **primary, failable** | `Get sixteen residents south of the Cut in five and a half minutes` | 65 | OBJECTIVE COMPLETE — Get sixteen residents south of the Cut in five and a half minutes | live | — |
| `most_of_them` | `evacuate_before` · `cut_refuge`, count 24, 330 s, same groups · secondary | `Get twenty-four residents south of the Cut` | 42 | OBJECTIVE COMPLETE — Get twenty-four residents south of the Cut | live | — |
| `the_observer` | `eliminate_hvt` · `ms_observer` · secondary | `Kill the observer in the customs house` | 38 | OBJECTIVE COMPLETE — Kill the observer in the customs house | live | — |

- `residents_south` is the register's objective shape (`civilian-drama.md` §9.1: imperative, count
  in words, *residents*, place, deadline). `most_of_them` drops the clock, which the primary beside
  it already shows.
- `the_observer` uses the shipped verb for every observer and post HVT in the campaign (`Kill the
  observer on the boulder bench`, `qarn_hadid_2_foothold`). He is called by his job (L-5).

### 2.5 `debrief`

> **victory** · Shai: *"The ring road is ours, and the Cut is still a road people can cross. It
> is the second time this war it has had to be."* (117)

> **defeat** · Idit: *"Not today. The ring is open, and whatever crossed the Cut this morning
> crossed it without the junction behind it."* (113)

The victory needs the junction and sixteen across, and claims neither the observer nor the
twenty-four. *The second time* is Qasr Liwan II, told as a fact about the road. The defeat holds
for the residents' clock, the Conduct floor and the time limit, and claims no number. Status `live`.

### 2.6 Trigger table

| event | channel | speaker | line | chars | overlay / audio | status | depends |
|---|---|---|---|---|---|---|---|
| mission start | `title` | system | `Mina Sahil II — The City Edge` · *2 primary objectives* | 29 | `hud.announce` | live | — |
| mission start | `brief` | Idit / Shai | §2.3, beats 1 to 7 | 1201 | deploy screen, then the commander bar | live | — |
| `timer_s(2)` → `ms2_mid_gathers` (`withdraw_to res_mid` → `muster_mid`) | `toast` | system | `Residents gather by the east road gap` | 37 | trigger `label` (the shipped `beit_sahwan_4_subterranean` muster pattern) | live | — |
| `timer_s(2)` → `ms2_ring_gathers` (`withdraw_to res_ring` → `muster_ring`) | `toast` | system | `Residents gather behind the barricade` | 37 | trigger `label` | live | — |
| `timer_s(2)` → `ms2_west_gathers` (`withdraw_to res_west` → `muster_west`) | `toast` | system | `Residents gather by the coast road` | 34 | trigger `label` | live | — |
| `zone_entered(ring_road)` → `ms2_ring_reacts` (`commit ring` → (18,29)) | `toast` | system | `The ring is closing on the junction` | 35 | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "The ring's cells are coming off their posts for the junction. They know what it is worth." | 89 | `triggers[].say` | live | — |
| `casualties_pct(40)` → `ms2_observer_moves` (`withdraw_to observer` → `harbour_w`) | `toast` | system | `The observer is leaving the customs house` | 41 | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "The observer is out of the customs house and walking west for the harbour. If he gets there he is gone." | 103 | `triggers[].say` | live | — |
| `group_in_zone(observer, observer_out)` → `ms2_observer_gone` (`remove observer`) | — | — | none: silent; the objective's `say_on_fail` speaks for it | — | — | live | — |
| wave, 150 s (`harbour_w` → (18,29)) | `radio` | **Idit** | "Four from the harbour side for the junction, one of them a charge squad." | 72 | `enemy.waves[].say` | live | — |
| wave, 270 s (`coast_north` → (18,29)) | `radio` | **Idit** | "Three more down from the north end of the coast road, for the junction. That is the last I can see coming." | 106 | `enemy.waves[].say` | live | — |
| `objective(take_ring, complete)` | `radio` | **Shai** | "The junction is ours. Everything that goes round this city now goes past us." | 76 | `objectives[].say` | live | — |
| `evacuated` (a resident reaches `cut_refuge`) | `toast` | system | `clear (1)` | — | `notice.evacuated` | live | — |
| `objective(residents_south, complete)` | `radio` | **Idit** | "Sixteen south of the Cut. The rest are still north of it, and the clock has not stopped." | 88 | `objectives[].say`. States the threshold, not a remainder: two may arrive on one tick | live | — |
| `objective(residents_south, failed)` | `radio` | **Shai** | "Five and a half minutes, and fewer than sixteen crossed. Whoever is still north of the Cut is not ours to walk now." | 115 | `objectives[].say_on_fail` (the T2-B template) | live | — |
| `objective(most_of_them, complete)` | `radio` | **Idit** | "Twenty-four across. That is most of the city's south edge, and I will give brigade the number myself." | 101 | `objectives[].say`. Idit says the number | live | — |
| `objective(most_of_them, failed)` | `radio` | **Idit** | "Fewer than twenty-four crossed. I have the number, and it goes in the book with the rest." | 89 | `objectives[].say_on_fail`. It fires on the tick the primary completes or fails; on a primary fail the mission ends that tick and the bar shows whichever came last, so the two are written not to contradict | live | — |
| `objective(the_observer, complete)` | `radio` | **Idit** | "The customs house is quiet. Their mortar fires on what its own crew can see now, and that is not much." | 102 | `objectives[].say` | live | G-MS6 |
| `objective(the_observer, failed)` (he is removed at `observer_out`) | `radio` | **Idit** | "He is out by the harbour. Their mortar keeps its eyes, and I do not get him back." | 81 | `objectives[].say_on_fail` | live | G-MS6 |
| `timer_s(332)` → `ms2_taken_mid` (`remove res_mid`, `zone: north_of_cut`) | `radio` | **Idit** | "Five and a half minutes. Whoever was still north of the Cut has been taken, and I have the number." | 98 | `triggers[].say` on the first of three silent `remove`s; `ms2_taken_ring` and `ms2_taken_west` carry none. It is heard only on a run where sixteen crossed in time, because a failed primary ends the mission at 330 s | live | — |
| `group_in_zone(res_ring, ring_stall)` (the crowd stalls at the barricade) | `toast` | system | `Residents stopped at the barricade` | 34 | trigger `label` (T4) | HOLD | needs a `do` and a `ring_stall` zone from `level-scripter` |
| same trigger | `radio` | **Idit** | "They have stopped at the barricade and they are standing in the open. Nothing goes round it on that side." | 105 | `triggers[].say` | HOLD | as above |
| `group_in_zone(res_ring, ring_through)` (the crowd is through the gap) | `toast` | system | `The road at the ring road gap is open` | 37 | trigger `label` (T4) | HOLD | as above |
| same trigger | `radio` | **Shai** | "The road is open. Walk them through before anything else closes it." | 67 | `triggers[].say` | HOLD | as above |
| the mortar fires on soldiers beside a crowd | `radio` | **Idit** | "That is their mortar firing at our soldiers beside the crowd. Fewer of ours there, fewer rounds." | 96 | a line on a `SimEvent` (T1-B, `civilian-drama.md` §9.3) | engine | — |
| a resident is down (crossfire) | `radio` | **Idit** | "One of the residents is down by the crossing. The medic has a minute." | 69 | a line on a `SimEvent`; *a minute* is the 60 s before a downed civilian is lost (`civilian-drama.md` §0 ruling 1) | engine | — |
| the barricade falls | `radio` | **Shai** | "The barricade is down. The ring road group has eight tiles to walk now, not twenty-nine." | 88 | a structure falling is not a trigger condition | engine | draft walk |
| `missionEnd` | `debrief` | Shai (victory) / Idit (defeat) | §2.5 | 117 / 113 | end screen | live | — |

**Trigger labels, for `validate:data`:**

| trigger id | on → do | label | chars |
|---|---|---|---|
| `ms2_mid_gathers` | `timer_s(2)` → `withdraw_to res_mid` | `Residents gather by the east road gap` | 37 |
| `ms2_ring_gathers` | `timer_s(2)` → `withdraw_to res_ring` | `Residents gather behind the barricade` | 37 |
| `ms2_west_gathers` | `timer_s(2)` → `withdraw_to res_west` | `Residents gather by the coast road` | 34 |
| `ms2_ring_reacts` | `zone_entered(ring_road)` → `commit ring` | `The ring is closing on the junction` | 35 |
| `ms2_observer_moves` | `casualties_pct(40)` → `withdraw_to observer` | `The observer is leaving the customs house` | 41 |

`ms2_observer_gone` and the three `ms2_taken_*` triggers are `remove`s: silent, no label. Three
muster labels at 2 s fill three of the feed's four lines once, at the start, which is the shipped
Beit Sahwan IV shape.

---

## 3. `mina_sahil_3_clearance`: Mina Sahil III · The Harbour

`clearance` · day · **Colonel** · requires **R** · produces **R M C X I E** · `target_minutes` 7 ·
`time_limit_s` 840 · **economy**: a camp, 500 + 100/min, income `harbour_square` 20 and
`ring_junction` 12, `intel_start` 100, field works (1 intel centre, 1 outpost) · **Decision:** the
D9's road to the quay (the square and the sheds, or the coast road), who cuts the berms, and
whether anyone looks into the harbour mouth.

### 3.1 `name`

`Mina Sahil III — The Harbour` (28 characters)

### 3.2 `dispatch`

None.

### 3.3 `briefing`: 7 beats

| beat | speaker | line | chars | depends |
|---|---|---|---|---|
| 1 | **Idit** | I have the harbour mapped but one corner: the harbour mouth, beyond the north quay's warehouses. The works on the south quay are firing positions, posts, a workshop and berms, and I think the quay is hollow under them. | 218 | — |
| 2 | **Shai** | Take the harbour square, and level the works on the south quay inside six minutes. The D9 and the demo squad are yours again, and every berm is an order. | 153 | LD-11 |
| 3 | **Idit** | Twelve residents are still on the north quay. They walk east along the north road to the refuge once one of ours is within four tiles, and the square's mortar fires on soldiers wherever it sees them. | 199 | LD-7 |
| 4 | **Shai** | Eight at the refuge inside five and a half minutes is worth the detour, and missing it fails nothing. A heavy round on the north quay or in the fish market is three Conduct. | 173 | LD-7 |
| 5 | **Idit** | The D9's short road to the quay crosses the square past the fish-market sheds, and a blade stopped there by fire levels them. The coast road is four tiles longer and passes nothing. | 181 | LD-11 |
| 6 | **Shai** | The customs house stands four tiles east of the works, so park nothing beyond their east side. More than ten Conduct lost ends it. | 130 | LD-11 |
| 7 | **Idit** | The corner I cannot see is the one place here I would spend a look on. Whatever is in it chose it because nobody looks there. | 125 | — |

Read aloud: her map with one blank, his two objectives, her residents, his detour, her road, his
parking order, her corner.

- **Beat 1** is the design's hook: Idit's map with one corner blank (`last_cell_ground`, the
  harbour mouth, dead ground west and north of the north quay's warehouses). *I think the quay is
  hollow* hedges `ms3_cellar_opens`, which she cannot have seen.
- **Beat 2** gives the two non-ceiling primaries: `capture harbour_square` 20 s and `raze
  harbour_works` 360 s. *Every berm is an order* is the seven low-profile tiles.
- **Beats 3 and 4** are LD-7 (a), the quay families' secondary: 12 residents, the muster, the walk
  along the north road to `quay_refuge`, 8 of 12 in 330 s. *Missing it fails nothing* is the
  design's own sentence. T1-B only: the square's mortar fires on soldiers near them. There is no
  deadline taking, so no line threatens one. The flagged zones are `north_quay` and `fish_market`,
  `flagged_structure_penalty` 3.
- **Beats 5 and 6** are the two baits, said as geography (MDD §5.3 ROE): the sheds at the square's
  north-west corner (2 each, flagged) on the D9's short road, and the customs house (3) four tiles
  east of the works, which a D9 working the works' east side leaves alone and one parked beyond
  them does not. The ceiling is 10.
- **Beat 7** is the carrying secondary, said as the one place she would spend a look, which is a
  judgement and not an order. *Whatever is in it chose it* is the design's hook (the cell chose
  that corner).

**`briefing_sections`:**

| section | beats |
|---|---|
| `situation` | 1 |
| `mission` | 2 |
| `execution` | 3, 4, 5, 6 |
| `notes` | 7 |

**The JSON string, to be pasted whole (1,185 characters, splits into 7 beats):**

> I have the harbour mapped but one corner: the harbour mouth, beyond the north quay's warehouses. The works on the south quay are firing positions, posts, a workshop and berms, and I think the quay is hollow under them. Take the harbour square, and level the works on the south quay inside six minutes. The D9 and the demo squad are yours again, and every berm is an order. Twelve residents are still on the north quay. They walk east along the north road to the refuge once one of ours is within four tiles, and the square's mortar fires on soldiers wherever it sees them. Eight at the refuge inside five and a half minutes is worth the detour, and missing it fails nothing. A heavy round on the north quay or in the fish market is three Conduct. The D9's short road to the quay crosses the square past the fish-market sheds, and a blade stopped there by fire levels them. The coast road is four tiles longer and passes nothing. The customs house stands four tiles east of the works, so park nothing beyond their east side. More than ten Conduct lost ends it. The corner I cannot see is the one place here I would spend a look on. Whatever is in it chose it because nobody looks there.

### 3.4 Objectives

| id | type · target | as an order | chars | as a toast | status | depends |
|---|---|---|---|---|---|---|
| `take_square` | `capture` · `harbour_square`, 20 s · primary | `Take the harbour square` | 23 | OBJECTIVE COMPLETE — Take the harbour square | live | — |
| `clear_quay` | `raze` · `harbour_works`, 360 s, `by_order` · **primary, failable** | `Level the works on the south quay in six minutes` | 48 | OBJECTIVE COMPLETE — Level the works on the south quay in six minutes | live | — |
| `keep_the_harbour` | `no_collateral_above` 10 · **primary, failable** | `Lose no more than 10 Conduct` | 28 | OBJECTIVE COMPLETE — Lose no more than 10 Conduct | live | — |
| `last_cell` | `locate` · `ms_last_cell` · secondary, `carries` → IV | `Identify whoever holds the harbour mouth` | 40 | OBJECTIVE COMPLETE — Identify whoever holds the harbour mouth | live | — |
| `quay_families` | `evacuate_before` · `quay_refuge`, count 8, 330 s, `group` [`quay_a`, `quay_b`] · secondary | `Get eight residents off the north quay to the refuge` | 52 | OBJECTIVE COMPLETE — Get eight residents off the north quay to the refuge | live | LD-7 |

- `last_cell` names the ground, not the cell: the player does not know what is there until it is
  found, and *whoever holds* is true of any occupant.
- The objective id `quay_families` is the design's; the text says *residents*, because a counted
  person is a person (`civilian-drama.md` §9.1 rule 10).

### 3.5 `debrief`

> **victory** · Shai: *"The square is held and the south quay is level. That is the harbour, and
> there is no more of the city behind it to go into."* (123)

> **defeat** · Idit: *"Not today. The harbour is still theirs, and it has seen how we come into
> it."* (76)

The victory claims neither the cell nor the residents. *No more of the city behind it* is
geography: the sea is off-map to the west (G-15). The defeat holds for the raze clock, the ceiling
and the time limit. Status `live`.

### 3.6 Trigger table

| event | channel | speaker | line | chars | overlay / audio | status | depends |
|---|---|---|---|---|---|---|---|
| mission start | `title` | system | `Mina Sahil III — The Harbour` · *3 primary objectives* | 28 | `hud.announce` | live | — |
| mission start | `brief` | Idit / Shai | §3.3, beats 1 to 7 | 1185 | deploy screen, then the commander bar | live | — |
| `timer_s(2)` → `ms3_quay_a_gathers` (`withdraw_to quay_a` → `quay_muster`) | `toast` | system | `Quay residents gather by the harbour office` | 43 | trigger `label` | live | LD-7 |
| `timer_s(2)` → `ms3_quay_b_gathers` (`withdraw_to quay_b` → `quay_muster`) | `toast` | system | `Quay residents come down from the warehouses` | 44 | trigger `label` | live | LD-7 |
| `zone_entered(harbour_works)` → `ms3_cellar_opens` (`spawn` 2 `militia_cell` at `cellar`) | `toast` | system | `A cellar under the quay has opened` | 34 | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "The quay was hollow: a cellar at its south end, and two cells coming up behind the works." | 89 | `triggers[].say`. Pays off beat 1's hedge | live | — |
| `zone_entered(harbour_square)` → `ms3_square_reacts` (`commit square` → (10,22)) | `toast` | system | `The square's garrison is coming out` | 35 | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "The square's garrison is out of its firing position, and the mortar behind it has the square laid." | 98 | `triggers[].say` | live | — |
| wave, 180 s (`south_w` → (10,22)) | `radio` | **Idit** | "Four up the coast road from the south, for the square. One of them is a charge squad." | 85 | `enemy.waves[].say` | live | — |
| wave, 300 s (`south_w` → (8,34)) | `radio` | **Idit** | "Three more up the coast road, for the south quay this time. The blade is what they are walking at." | 98 | `enemy.waves[].say`. True whether or not the works still stand: the wave walks at the works' ground | live | LD-11 |
| `objective(take_square, complete)` | `radio` | **Shai** | "The square is ours. Everything on the quays can be reached from it now, and everything on them can see it." | 106 | `objectives[].say` | live | — |
| `objective(clear_quay, complete)` | `radio` | **Shai** | "The south quay is level. That was the blade's last job in this harbour." | 71 | `objectives[].say`. The design's hook (the dozer's last job of the war), said only as far as Shai can know it | live | LD-11 |
| `objective(clear_quay, failed)` | `radio` | **Idit** | "Six minutes, and the works on the south quay are still standing. The harbour stays theirs for as long as they do." | 113 | `objectives[].say_on_fail` | live | — |
| `objective(keep_the_harbour, failed)` | `radio` | **Shai** | "That is past ten. Something in the harbour came down that was not the order." | 76 | `objectives[].say_on_fail`. Holds for a shed, the customs house, a warehouse or a house | live | — |
| `objective(last_cell, complete)` | `radio` | **Idit** | "Two in the harbour mouth, a rifle cell and a missile team, sitting where nobody looks. They are on the board now, wherever they go next." | 136 | `objectives[].say`. The carry into IV, said when it is bought | live | — |
| `evacuated` (a resident reaches `quay_refuge`) | `toast` | system | `clear (1)` | — | `notice.evacuated` | live | LD-7 |
| `objective(quay_families, complete)` | `radio` | **Idit** | "Eight from the north quay are at the refuge. They had been on that quay through the whole of it." | 96 | `objectives[].say`. The design's hook (twelve families on the quay through all of it), said of the counted eight | live | LD-7 |
| `objective(quay_families, failed)` | `radio` | **Idit** | "Five and a half minutes. Whoever is still on the north quay is where they have always been, and I have the count." | 113 | `objectives[].say_on_fail`. Nobody is taken in this mission, so the line says only where they are | live | LD-7 |
| a structure's sensor completes (the intel centre) | `radio` | **Idit** | "The intel centre is up. Ten tiles of sight from the square, and the north quay is inside them." | 94 | a field work completing is not a trigger condition | engine | G-MS5 |
| the D9 levels a fish-market shed with no order | `radio` | **Shai** | "A fish-market shed is down, and nobody ordered it. Get the blade off the square." | 80 | a structure falling is not a trigger condition | engine | LD-11 |
| `SimEvent identified` on the square's mortar | `radio` | **Idit** | "That is the square's mortar, behind the firing position. Anything of ours near the quay families gives it a reason to fire there." | 129 | a line on a `SimEvent` (T1-B) | engine | LD-7 |
| `missionEnd` | `debrief` | Shai (victory) / Idit (defeat) | §3.5 | 123 / 76 | end screen | live | — |

**Trigger labels, for `validate:data`:**

| trigger id | on → do | label | chars |
|---|---|---|---|
| `ms3_quay_a_gathers` | `timer_s(2)` → `withdraw_to quay_a` | `Quay residents gather by the harbour office` | 43 |
| `ms3_quay_b_gathers` | `timer_s(2)` → `withdraw_to quay_b` | `Quay residents come down from the warehouses` | 44 |
| `ms3_cellar_opens` | `zone_entered(harbour_works)` → `spawn` | `A cellar under the quay has opened` | 34 |
| `ms3_square_reacts` | `zone_entered(harbour_square)` → `commit square` | `The square's garrison is coming out` | 35 |

The two muster triggers are the shipped pattern; the design lists the muster and not its triggers,
so the ids are proposals.

---

## 4. `mina_sahil_4_clearance`: Mina Sahil IV · The Line

`clearance` · day · **Colonel** · requires **R I** · produces **R M C X H** · `target_minutes` 6 ·
`time_limit_s` 720 · **no economy**: no camp, no Logistics, `intel_start` 200 (two smoke screens) ·
**the campaign's last mission** · **Decision:** who stands at the north crossing and when, the
order and the road by which four forward posts come back past the last cell, and whether to
answer fire out of a flagged city.

Every line in this section depends on **LD-1 (a)** (the withdrawal; Option B is §9.3) and **LD-12
(a)** (the hour at 330 s; §9.3). The `depends` column names only the further decisions.

### 4.1 `name`

`Mina Sahil IV — The Line` (24 characters)

The outline's own name. *The Line* is L-2 canon, and the name is the whole of what is said about
it: no colour, no adjective, no real analogue.

### 4.2 `dispatch`: 168 characters

> *A ceasefire was agreed in the night. It has an hour and a Line, and everything of the brigade's
> on the far side of the Line has until the hour to be on this side of it.*

Narrator, story voice. The outline's sentence (*a ceasefire is agreed, and it has an hour and a
Line*), told as a fact. It says nothing about who agreed it, what it gave, or whether it will
hold. It does not mention the taken: beat 3 of the briefing does, and saying it here first would
spend it. Status `live` (the mid-town precedent is §0.4 item 1; the lead can strike it).

### 4.3 `briefing`: 7 beats

| beat | speaker | line | chars | depends |
|---|---|---|---|---|
| 1 | **Idit** | The terms take effect in five and a half minutes, and from then nothing of ours stands west of the Line. It is marked down the west edge of the band, crossed by the north, harbour and south roads, with the Cut below. | 216 | LD-2 |
| 2 | **Shai** | Bring the two squads in the square, the Lavi at the ring junction and the Namer on the south quay back across it. Lose one of the four and it is over. | 150 | LD-3 |
| 3 | **Idit** | The terms name eight of the people taken at First Light, the last they name. Four walk to the north crossing at the start and four at three minutes, and they come in once one of ours is within four tiles. | 204 | LD-4 |
| 4 | **Shai** | So someone stands just over the north crossing, twice. Six at the refuge behind it by the hour is the order, and all eight is what I want. | 138 | LD-4 |
| 5 | **Idit** | Until the hour the cells probe the forward posts and the crossings, out of the city edge houses. The cell from the harbour mouth lies on the road from the square, and if it was not found it fires first. | 202 | — |
| 6 | **Shai** | West of the Line is flagged: a heavy round there is three Conduct, and more than ten ends it. You have the Intel for two smoke screens, and the crossings are where they go. | 172 | G-MS7 |
| 7 | **Shai** | The square you took is on the far side of the Line now. Bring everyone across, and answer nothing into the houses. | 114 | — |

Read aloud: her terms and her Line, his four, her eight, his crossing, her cells, his bill, his
close.

- **Beat 1** is the terms as fact: the hour (`survive_until` 330 s, *five and a half minutes*) and
  the Line (LD-2 (a): a continuous `t_wall` line on x = 25 with three two-tile crossings on the
  roads, and the Cut south of row 40 as the fourth way back). *Marked* is the design's word for it
  (LD-2: "the briefing can call it marked"). *The west edge of the band* is x 25, the band's first
  column, so the Line runs where the player first came in (MS I). No colour, no name, no analogue.
- **Beat 2** is the escort (`back_behind`, `forward_force` → `behind_line`) and its tolerance (LD-3
  (a), `fail_after_losses` 1). *Back across it* says the order without saying *by* a time the
  engine does not enforce (G-MS1): the escort completes only once the hour has come, and fails
  nothing that is late. The four are named by where they stand (MDD §5.4).
- **Beat 3** is the taken. *Eight of the people taken at First Light* is L-16's form. *The last
  they name* is a fact about the terms, not about the war: the board's own head ("{n} still out")
  decides what is still open, so the line never claims nobody else is. The two releases are
  `timer_s` 2 and 180. The shepherd rule is four tiles.
- **Beat 4** is the decision the design puts first: someone stands *just over* the north crossing,
  because the handover (21,4) is three tiles from (24,4) and five from (26,4), behind the Line, too
  far (MDD §5.4). *Twice* is the second release. *Six* is LD-4 (a), the primary; *all eight* is
  the secondary.
- **Beat 5** is the three probes (60, 150, 240 s) as a forecast, and where they fire from: the
  flagged houses of the city edge, which is their job (MDD §5.4). The second sentence is the carry
  from III: *if it was not found it fires first* is the marked-positions rule (pre-identified,
  ambush forfeit) said as a cost, true on either ledger.
- **Beat 6** is the ceiling (10): a heavy round in `beyond_line` is 3, so three are 9 and the fourth
  is the mission. Smoke is priced in Intel only, and **the line does not say smoke is free of
  Conduct**: whether a smoke round counts as ordnance in a flagged zone is G-MS7, unread. *The
  crossings are where they go* puts the smoke at x 25, outside `beyond_line` (x 3 to 24), which is
  the honest advice on either answer.
- **Beat 7** closes on the design's sentence, the ground taken is the ground given back, said as a
  fact about one square, and on restraint as an order. It does not say *nothing is won*: no line in
  this mission uses the word.

**`briefing_sections`:**

| section | beats |
|---|---|
| `situation` | 1 |
| `mission` | 2 |
| `execution` | 3, 4, 5, 6 |
| `notes` | 7 |

**The JSON string, to be pasted whole (1,202 characters, splits into 7 beats):**

> The terms take effect in five and a half minutes, and from then nothing of ours stands west of the Line. It is marked down the west edge of the band, crossed by the north, harbour and south roads, with the Cut below. Bring the two squads in the square, the Lavi at the ring junction and the Namer on the south quay back across it. Lose one of the four and it is over. The terms name eight of the people taken at First Light, the last they name. Four walk to the north crossing at the start and four at three minutes, and they come in once one of ours is within four tiles. So someone stands just over the north crossing, twice. Six at the refuge behind it by the hour is the order, and all eight is what I want. Until the hour the cells probe the forward posts and the crossings, out of the city edge houses. The cell from the harbour mouth lies on the road from the square, and if it was not found it fires first. West of the Line is flagged: a heavy round there is three Conduct, and more than ten ends it. You have the Intel for two smoke screens, and the crossings are where they go. The square you took is on the far side of the Line now. Bring everyone across, and answer nothing into the houses.

### 4.4 Objectives

| id | type · target | as an order | chars | as a toast | status | depends |
|---|---|---|---|---|---|---|
| `back_behind` | `escort` · `forward_force` → `behind_line`, `until` [`the_hour`, `bring_them_in`], `fail_after_losses` 1 · **primary, failable** | `Bring the forward force back behind the Line` | 44 | OBJECTIVE COMPLETE — Bring the forward force back behind the Line | live | LD-3 |
| `the_hour` | `survive_until` 330 s · primary | `Hold until the hour` | 19 | OBJECTIVE COMPLETE — Hold until the hour | live | LD-12 |
| `bring_them_in` | `evacuate_before` · `line_refuge`, count 6, 330 s, `group` [`taken_first`, `taken_second`], `hostages` · **primary, failable** | `Bring six of the eight to the refuge behind the Line` | 52 | OBJECTIVE COMPLETE — Bring six of the eight to the refuge behind the Line | live | LD-4 |
| `the_terms` | `no_collateral_above` 10 · **primary, failable** | `Lose no more than 10 Conduct` | 28 | OBJECTIVE COMPLETE — Lose no more than 10 Conduct | live | — |
| `every_one` | `evacuate_before` · `line_refuge`, count 8, 330 s, same groups, no `hostages` flag · secondary | `Bring all eight to the refuge` | 29 | OBJECTIVE COMPLETE — Bring all eight to the refuge | live | LD-4 |

- `back_behind` says *bring back*, never *withdraw*. As a toast it lands on the tick the mission
  ends, which is the tick everyone is behind the Line, so it is true.
- `the_hour` follows First Light's `Hold until the relief column arrives`. A `survive_until`
  completes whatever happens, and the toast reads as the hour arriving.
- `bring_them_in` is the register's shape with *bring*, the word Qasr Liwan III used for its four
  (`Bring all four of the taken south of the Cut`). It does not say *the taken*: the briefing has
  said who they are, and the toast is read on its own.
- `every_one` carries no `hostages` flag (MDD §5.4: a second flagged objective would add its count
  to the ledger, G-MS3), so the board's number is the primary's.

`hostages_place`: `the Line` (8 characters, `live`). The board reads *"Nobody still out. Six came back
at the Line."* or *"{n} still out. Six came back at the Line."*, whichever the account says. See
§12 D-MS-N2: the board writes *Six* even when all eight came in.

### 4.5 `debrief`

> **victory** · Idit: *"At least six came in at the north crossing, and everything we had
> forward is behind the Line. I have the count, and I will say it."* (130)

> **defeat** · Shai: *"Not today. The terms asked three things of us at the Line, and we did not
> bring all three."* (90)

- **Victory** holds on every win: `bring_them_in` needs six, so *at least six*; the escort needs
  every forward unit behind the Line. *I have the count, and I will say it* is Idit as the
  storyline writes her (§2.2 item 6, she says the number Shai will not), and it hands straight to
  the closing exchange, where she does.
- **Defeat** holds for all four ways to lose: a forward unit lost (the escort), fewer than six by
  the hour, a fourth heavy round (the ceiling), and the time limit with a unit still forward. The
  three things are the escort, the count and the ceiling. It names none of them and claims no
  number. Status `live`.

### 4.6 Trigger table

| event | channel | speaker | line | chars | overlay / audio | status | depends |
|---|---|---|---|---|---|---|---|
| mission start | `title` | system | `Mina Sahil IV — The Line` · *4 primary objectives* | 24 | `hud.announce` | live | — |
| mission start | `dispatch` | narrator | §4.2 | 168 | title card | live | — |
| mission start | `brief` | Idit / Shai | §4.3, beats 1 to 7 | 1202 | deploy screen, then the commander bar | live | — |
| `timer_s(2)` → `ms4_first_walk` (`withdraw_to taken_first` → `handover`) | `toast` | system | `The first group is walking to the crossing` | 42 | trigger `label` | live | — |
| same trigger | `radio` | **Idit** | "The first four are walking to the north crossing from the harbour mouth. Nobody is walking with them." | 101 | `triggers[].say`. *Nobody is walking with them* is A-IV-3, said: no enemy is placed or sent near their route | live | — |
| wave P1, 60 s (`probe_sw` → `quay_post`) | `radio` | **Idit** | "Three out of the south end of the coast road, for the Namer on the south quay. It is the nearest of ours to them." | 113 | `enemy.waves[].say` | live | — |
| wave P2, 150 s (`probe_w` → `line_mid`) | `radio` | **Idit** | "Four from the harbour side for the middle crossing, a charge squad with them. They want the crossing, not the square." | 117 | `enemy.waves[].say` | live | — |
| `timer_s(180)` → `ms4_second_walk` (`withdraw_to taken_second` → `handover`) | `toast` | system | `The second group is walking to the crossing` | 43 | trigger `label` | live | LD-4 |
| same trigger | `radio` | **Idit** | "Four more, walking to the north crossing. They come in the same way the first four did." | 87 | `triggers[].say` | live | LD-4 |
| wave P3, 240 s (`probe_s` → `line_s`) | `radio` | **Idit** | "Four up from the south for the south crossing, and a missile team with them. That is the last probe I expect before the hour." | 125 | `enemy.waves[].say` | live | — |
| each wave spawns | `toast` | system | `enemy reinforcements — n units inbound · <place>` | — | alert layer, hard-coded | live | — |
| `evacuated` (one of the eight reaches `line_refuge`) | `toast` | system | `clear (1)` | — | `notice.evacuated` | live | — |
| `objective(bring_them_in, complete)` | `radio` | **Idit** | "Six in from the north crossing. Whoever is still at the handover has until the hour, and it is the same walk." | 109 | `objectives[].say`. States the threshold; true whether 0, 1 or 2 remain | live | LD-4 |
| `objective(every_one, complete)` | `radio` | **Idit** | "All eight are in. That is every one the terms named." | 52 | `objectives[].say` | live | LD-4 |
| `objective(bring_them_in, failed)` (330 s) | `radio` | **Shai** | "The hour, and fewer than six came in. The rest are still at the crossing, on the far side of the Line." | 102 | `objectives[].say_on_fail`. Says where they are and nothing more (D18) | live | LD-4 |
| `objective(back_behind, failed)` (a forward unit lost) | `radio` | **Idit** | "We have lost one of the forward four. The terms were for everything of ours, and that one is not coming back across." | 116 | `objectives[].say_on_fail` | live | LD-3 |
| `objective(the_terms, failed)` | `radio` | **Shai** | "That is past ten. A round went into the houses on the far side of the Line, and the terms counted it." | 101 | `objectives[].say_on_fail` | live | — |
| `timer_s(330)` → `ms4_the_hour` (`withdraw_to p1` → `probe_sw`) | `toast` | system | `The hour: the cells are falling back` | 36 | trigger `label` (the design's) | live | — |
| same trigger | `radio` | **Shai** | "That is the hour. Hold your fire on everything west of the Line." | 64 | `triggers[].say`. **The one `say` on the 330 s tick** (§12 D-MS-N1). An order the engine does not enforce (G-6: there is no mission weapons hold), so it is true whatever the player does | live | — |
| `timer_s(330)` → `ms4_the_hour_mid` (`withdraw_to p2` → `probe_w`) | `toast` | system | `The cells leave the middle crossing` | 35 | trigger `label`, no `say` | live | — |
| `timer_s(330)` → `ms4_the_hour_south` (`withdraw_to p3` → `probe_s`) | `toast` | system | `The cells leave the south crossing` | 34 | trigger `label`, no `say` | live | — |
| `timer_s(330)` → `ms4_the_hour_road` (`withdraw_to last_cell` → its entry marker) | `toast` | system | `The cell on the road back is leaving it` | 39 | trigger `label`, no `say` | live | — |
| `objective(the_hour, complete)` (330 s) | — | — | no `say`, on purpose: the trigger above carries the hour | — | toast only | live | — |
| `objective(back_behind, complete)` | `radio` | **Shai** | "Everyone is behind the Line. Nothing of ours stands west of it." | 63 | `objectives[].say`. It fires on the tick the mission ends, so it may be the last line on the bar before the report | live | — |
| `group_fired(last_cell)` (the ambush opens) | `toast` | system | `The road back is under fire` | 27 | trigger `label` | engine | `group_fired` is live (GH-1438 E7) but a trigger needs a `do`, and every `do` on `last_cell` changes its stance; live if `level-scripter` finds one that does not |
| same trigger | `radio` | **Idit** | "That is the cell from the harbour mouth, on the road from the square. It was waiting for whoever came back that way." | 116 | `triggers[].say` | engine | as above |
| a unit stands over the north crossing | `radio` | **Shai** | "You are over the north crossing. Stay until they reach you, and then walk in behind them." | 89 | `zone_entered(north_crossing)` needs a `do`: a say-only trigger | engine | — |
| a smoke screen is called | `radio` | **Shai** | "Smoke on the crossing. Nothing over there can see through it, and nothing of ours needs to." | 91 | a fire-support call is not a trigger condition | engine | G-MS7 |
| a heavy round lands in `beyond_line` | `radio` | **Shai** | "That round went into the houses. Three Conduct, and the terms do not stop counting at the hour." | 95 | a Conduct deduction is not a trigger condition | engine | — |
| `missionEnd(victory)` | `debrief` | **Idit** | §4.5 | 130 | end screen | live | — |
| `missionEnd(victory)` | `aftermath` | narrator | §5.1 | 231 | after-action report, under the debrief line | live | — |
| `missionEnd(victory)`, the campaign's last open mission | closing exchange | Idit / Shai / Idit / Shai | §5.3 | — | `ui/debrief.ts` `rl-aar__closing`, from the catalogue | HOLD | `app` (catalogue) |
| `missionEnd(defeat)` | `debrief` | **Shai** | §4.5 | 90 | end screen | live | — |

**Trigger labels, for `validate:data`:**

| trigger id | on → do | label | chars |
|---|---|---|---|
| `ms4_first_walk` | `timer_s(2)` → `withdraw_to taken_first` | `The first group is walking to the crossing` | 42 |
| `ms4_second_walk` | `timer_s(180)` → `withdraw_to taken_second` | `The second group is walking to the crossing` | 43 |
| `ms4_the_hour` | `timer_s(330)` → `withdraw_to p1` | `The hour: the cells are falling back` | 36 |
| `ms4_the_hour_mid` | `timer_s(330)` → `withdraw_to p2` | `The cells leave the middle crossing` | 35 |
| `ms4_the_hour_south` | `timer_s(330)` → `withdraw_to p3` | `The cells leave the south crossing` | 34 |
| `ms4_the_hour_road` | `timer_s(330)` → `withdraw_to last_cell` | `The cell on the road back is leaving it` | 39 |

The two release labels say *group*, never a count: the register keeps a count of the taken out of
every label. The design's own release labels (*The first of them are walking to the crossing*) are
replaced because *them* has no referent in the feed.

---

## 5. The end of the war

### 5.1 `aftermath`: 231 characters, IV

> *At the hour the firing along the Line stopped, and by evening it had not started again. It was a
> stop, and nobody said it was more. The brigade stood on its side of the Line with the city on the
> other, and nobody knew for how long.*

Narrator, story voice. This is GDD §11's "the end of the war is said once", moved from Wadi Halam V
to the Line (L-6, PO-3 (a)).
- **A stop, not a peace** (PO-3 (a)): *it was a stop, and nobody said it was more* is the sentence
  the design asks for, without the word it rules out.
- **No victory language** (R-10): no *won*, *win*, *victory* or *peace*.
- **What remains open is said as a fact** (MDD §5.4 story hooks): *nobody knew for how long*. It
  does not say what anyone feared or hoped.
- It makes no claim about the count (the debrief and the board carry it), about what was signed, or
  about the people of the city.
- It shows on every victory of IV, including a replay after the war is over, so it stands without
  the closing exchange. Status `live`.

### 5.2 The order on the report

On the victory that finishes the campaign the report reads, top to bottom:

1. Idit (debrief): *At least six came in at the north crossing, and everything we had forward is
   behind the Line. I have the count, and I will say it.*
2. Narrator (aftermath): §5.1.
3. Idit, Shai, Idit, Shai (closing exchange): §5.3.

Read in that order it is the count, the stop, and then the two of them; the last word is Shai's
four-word order to take the board down, which is a stop as well.

### 5.3 The closing exchange (`debrief.closing.1` to `.4`), re-read for the Line

The design (§7.3 item 3) asks for the catalogue's closing lines, written for the ending on Wadi
Halam V, to be re-read for an ending at the Line. **Three of the four stand as shipped.** Only the
first names the shape of the war, and the war now has a fourth act that returns to the first front.

| key | speaker | shipped | proposed | chars | status |
|---|---|---|---|---|---|
| `debrief.closing.1` | Idit | That was the last question on the board. Three fronts, and nothing left on the wall to read. | "That was the last question on the board. Three fronts, one of them twice, and nothing left on the wall to read." | 111 | HOLD |
| `debrief.closing.2` | Shai | Leave it up one more morning. I want to look at what is still standing on it. | "Leave it up one more morning. I want to look at what is still standing on it." | 77 | live (unchanged) |
| `debrief.closing.3` | Idit | Nine did not come in at First Light. I have said it at every town since, because you would not. | "Nine did not come in at First Light. I have said it at every town since, because you would not." | 95 | live (unchanged) |
| `debrief.closing.4` | Shai | Say it once more. Then take it down. | "Say it once more. Then take it down." | 36 | live (unchanged) |

- **Why the other three stand.** After the Line, *what is still standing* is the city on the far
  side of it, and the board; *nine did not come in* is the number the whole campaign is built on,
  and after a mission whose last objective is people coming in it lands harder, not softer; *take
  it down* is a stop. None of them claims a peace or a victory.
- **`.1` is HOLD** because it is `app`'s catalogue (`packages/app/src/i18n/en.json`), not a mission
  field, and because it only becomes true when G-14 puts the return on the board. If the lead keeps
  *Three fronts* as shipped, nothing in it is false; *one of them twice* is the only addition.

### 5.4 The board's resting line (`world.complete`)

| key | shipped | proposed | chars | status |
|---|---|---|---|---|
| `world.complete` | Every front is closed, and nothing on this board is waiting to be opened. It stays up one more morning. | "The firing has stopped on every front, and nothing on this board is waiting to be opened. It stays up one more morning." | 119 | HOLD |

*Closed* reads as an outcome; *the firing has stopped* is the Line's word for the end. Optional:
the shipped line is not false, and the lead may keep it. Owner `app`.

---

## 6. Ambient lore: secondary locations

Each is a `radio` line on a say-only trigger (`zone_entered` of a zone the map does not yet
declare for this purpose). A trigger needs a `do`, and a say-only trigger does not exist, so all
six are `engine`. None is needed by a mission, and none is a `toast` because a label with no event
behind it would be the only unlabelled-in-spirit line in the feed.

| place | event | speaker | line | chars | status |
|---|---|---|---|---|---|
| the water tower (I) | `zone_entered(water_tower)` | **Idit** | "From the tower you can see both quarters and the band between. You cannot see the harbour square, which is where the mortar is." | 127 | engine |
| the Cut crossing (II) | `zone_entered(cut_crossing)` | **Shai** | "The Cut again. It was a checkpoint in the first winter, and it is still the only road south that everybody knows." | 113 | engine |
| the customs house (II) | `zone_entered` round the customs house | **Idit** | "The customs house is the tallest thing on the south quay. Whoever stands in it sees the crossing, and that is why it is lived in." | 129 | engine |
| the fish market (III) | `zone_entered(fish_market)` | **Shai** | "The fish market. The sheds are flagged, and nothing in them is the target." | 74 | engine |
| the harbour office (III) | `zone_entered(north_quay)` | **Idit** | "The harbour office has been shut since the first winter. Nobody has used the north quay for anything but living on it since." | 124 | engine |
| a crossing of the Line (IV) | `zone_entered` of a crossing | **Shai** | "This is where the firing line stood when we came in. Now it is the Line, and the far side of it is not ours to stand on." | 120 | engine |

The water-tower line's first clause is a claim about sight from the tower, which nobody has
measured: `level-scripter` reads it with `map_visibility.ts --draw` before it is bound. The
customs-house line's *lived in* means occupied by the observer, which is how a garrison is said
here; it never says a resident shelters him.

---

## 7. EVA announcements and barks

- **EVA.** No new caption. The five recorded announcements and the caption-only rest are
  hard-coded (`data/audio.json` `announcements`) and read the same in every town. In IV the
  `reinforcements` announcement plays on each probe; that is the enemy's arrival, and it is
  correct.
- **Barks.** None authored. Bark lines are keyed by unit role and owned by WP-AU1. **The rule
  heads any bark sheet before a line is written: doctrine, never a people; no faith, dialect,
  slogan, real call sign or real insignia on either side; KDF in Hebrew and the three doctrines in
  standard military Arabic, symmetrically (GDD §2 Voice), and a native speaker reviews every line
  before it is recorded.** This town fields no unit the earlier towns have not (MDD §6.1), so it
  adds no voice class.

---

## 8. Twist lines

Each twist is the design's (§5.1 to §5.4, "twist candidates"). The lines are written so
`level-scripter` can adopt a twist without coming back; until it does, each is `HOLD`.

| twist | mission | event | channel | speaker | line | chars | class (MDD) | status |
|---|---|---|---|---|---|---|---|---|
| T1, the edge watch moves | I | `timer_s(300)` → `commit edge_watch` → the band | `toast` | system | `The city edge watch is moving into the band` | 43 | expressible today | HOLD |
| | | same trigger | `radio` | **Idit** | "The two in the city edge houses have come out into the band. They want to see the blade for the mortar." | 103 | | HOLD (and G-MS6) |
| T1, fire on the residents' ground (A form, E6) | II | one cell of the 270 s wave carries `fires_on_civilians`; the line rides the wave | `radio` | **Idit** | "A rifle cell in that wave is firing on the residents' ground, not on us. Anything of ours in its reach is what it looks at instead." | 131 | expressible today, first shipped use | HOLD. Replaces §2.6's 270 s wave line if adopted |
| T1, the last cell moves | III | `timer_s(300)` → `withdraw_to last_cell` toward the Line's ground (never a `remove`) | `toast` | system | `Movement at the harbour mouth` | 29 | expressible today | HOLD |
| | | same trigger | `radio` | **Idit** | "The harbour mouth is emptying. Whatever was in it is moving, and if I had not seen it there I will not see it now." | 114 | | HOLD |
| T2, one probe does not fall back | IV | `ms4_the_hour_south` left out; a `group_fired(p3)` after 330 s would be the honest cue, and it needs a `do` | `toast` | system | `The south road cell has not gone back` | 37 | expressible today (the omission); the cue is `engine` | HOLD |
| | | same | `radio` | **Idit** | "The cell on the south road did not go back at the hour. It is firing across the Line, and the Line is still ours to keep." | 121 | | HOLD |

- **Not written: IV T1** (the forward posts must stand until the second group has crossed). It
  needs G-MS2, an objective that fails on leaving a zone, and its briefing line would contradict
  beat 2 until that objective exists.
- **Not written: IV T4** (a third release at 270 s). It changes the number the terms name, which is
  in beat 3, two objective texts, the debrief and the board. It is LD-4's sibling; if the lead
  wants it, the count lines are re-written as a set, not patched.
- **Not written: I T2, I T3** (the vent on a hold's progress; a late `reinforce` on a cut convoy).
  Both need G-MS8, and a line written for them would describe an event the mission cannot detect.
- **Not written: II T2, II T3.** T2 (the barricade group walks when the observer falls) can only be
  approximated on `casualties_pct`, which is `ms2_observer_moves`'s own condition: a line for it
  would say the same thing twice. T3 is `engine` (a per-unit shepherd filter) and its line would
  imply the medic has a conversation with the residents, which no surface can show.
- **Not written: III T2, III T3.** T2 is placement only, and the 180 s wave's line already holds.
  T3 adds a primary, which changes the briefing's beat 2 and is `level-scripter`'s and the lead's.

---

## 9. Lines for the other side of each open decision

The sheet is written to the recommended options. These are the exact replacements if the lead or
`level-scripter`'s reads go the other way. Each replacement beat is two sentences and at most 240
characters, so each briefing still splits into the same number of beats, inside the shipped range.

### 9.1 UNREAD mechanics (fallbacks, `level-scripter`'s reads)

| read | if it fails | replace | with | chars |
|---|---|---|---|---|
| G-MS6 (the mortar fires on what the observer or the watch sees) | I beat 3 | *Its eyes are two cells…* | "Their mortar is in the harbour square, out of sight, and it reaches the band and not the quarters. Two cells watch the band from the houses of the city edge, and one drone sweep buys their picture." | 197 |
| G-MS6 | I `edge_watch` say | *…the mortar's eyes…* | "Marked: two cells in the city edge houses, watching the band. When we go over the ring road they will be on my board, and they will not get the first shot." | 155 |
| G-MS6 | II beat 5 | *He calls the mortar…* | "Their observer is two floors up in the customs house, and he sees the crossing. Their mortar fires on any soldier it can see there, and every soldier in a crowd gives it a reason to fire there." | 193 |
| G-MS6 | II `the_observer` say | *Their mortar fires on what its own crew can see now…* | "The customs house is quiet. Nothing on the south quay is watching the crossing now." | 83 |
| G-MS6 | II `the_observer` say_on_fail | *Their mortar keeps its eyes…* | the line stands if *its eyes* is read as *the crossing's watcher*; if the lead wants it literal, strike the second clause: "He is out by the harbour, and I do not get him back." (52) | 52 |
| G-MS6 | I T1 say (§8) | — | strike the twist: without the spotting mechanic it has no purpose | — |
| G-MS7 (a smoke round counts as ordnance in a flagged zone) | IV beat 6 | nothing | beat 6 already prices smoke in Intel only and sends it to the crossings, outside `beyond_line`; the smoke `engine` line in §4.6 is struck | — |
| G-MS5 (a sensor aura identifies for `locate`) | III `engine` line | — | struck if the aura does not identify; no live line rests on it | — |
| G-MS4 (a carried civilian counts in the refuge) | — | — | no line offers the carrier as a plan, so nothing changes | — |
| II draft walk (29 against 8 tiles) | II beat 3, second sentence | *The way round is half a minute more in the open.* | "The way round is the long way, and all of it in the open." (57); the barricade `engine` line drops its numbers: "The barricade is down. The ring road group has the short way now." (65) | 57 |

### 9.2 Lead decisions with a recommended option this sheet wrote to

| decision | other option | replace | with | chars |
|---|---|---|---|---|
| LD-3 (b), 2 of 4 | `fail_after_losses` 2 | IV beat 2 | "Bring the two squads in the square, the Lavi at the ring junction and the Namer on the south quay back across it. Lose two of the four and it is over." | 150 |
| LD-3 (b) | | IV `back_behind` say_on_fail | "We have lost two of the forward four. The terms were for everything of ours, and two are not coming back across." (112) | 112 |
| LD-3 (c), tag three | the Namer untagged | IV beat 2 | name three: "Bring the two squads in the square and the Lavi at the ring junction back across it, and the Namer with them. Lose one of the three and it is over." (147) | 147 |
| LD-4 (b), 8 of 8 | count 8 on the flagged objective; `every_one` struck | IV beat 4 | "So someone stands just over the north crossing, twice. All eight at the refuge behind it by the hour is the order, and there is no second handover." | 147 |
| LD-4 (b) | | IV `bring_them_in` text | `Bring all eight to the refuge behind the Line` | 45 |
| LD-4 (b) | | IV victory debrief | "All eight came in at the north crossing, and everything we had forward is behind the Line. I have the count, and I will say it." (127) | 127 |
| LD-4 (c), 4 of 8 | count 4 | IV beat 4 | "So someone stands just over the north crossing, twice. Four at the refuge behind it by the hour is the order, and all eight is what I want." (139) | 139 |
| LD-5 (b) or (c) | no purse | II beat 6, first sentence | "Walk them with as few of ours as the walk needs, and keep the medic close behind." (81); the second sentence stands | 81 |
| LD-6 (b) | no carry | I `edge_watch` | the objective and its say are struck; beat 3's second sentence stands (the watch is still there) | — |
| LD-7 (b) | no quay families | III beats 3 and 4 | "The square's mortar fires on soldiers wherever it sees them, and the north quay is lived in. A heavy round on the north quay or in the fish market is three Conduct." (164), one beat; the briefing becomes 6 beats; every row marked LD-7 is struck | 164 |
| LD-8 (b) | a commander for the last cell (III secondary) | III, new objective | `Kill the cell commander at the harbour mouth` (44); say, Idit: "The cell commander is down at the harbour mouth. Whatever is left of that cell has nobody to tell it where to lie." (114). Status HOLD | 44 |
| LD-11 (b) | no D9 | I beat 4, III beats 2, 5, 6 | **not written here.** The bait goes with the blade, so the beats are re-written as a set with the demo squad's slower raze, not patched; `level-scripter` re-measures the raze first | — |
| LD-12 (b), the hour at 390 s | 7 minutes, 840 s | IV beat 1 | "The terms take effect in six and a half minutes, and from then nothing of ours stands west of the Line. It is marked down the west edge of the band, crossed by the north, harbour and south roads, with the Cut below." | 215 |

### 9.3 LD-1 (b), Option B *Hold the Line*: what changes in IV

Protect-in-place. The forward force starts behind the Line; nothing comes back.

| replace | with | chars |
|---|---|---|
| IV beat 2 | "Keep the two squads, the Lavi and the Namer behind the Line and on its crossings until the hour. Lose one of the four and it is over." | 133 |
| IV beat 7 | "The square you took is on the far side of the Line now, and it stays there. Hold the crossings, and answer nothing into the houses." | 131 |
| IV `back_behind` text | `Keep the forward force behind the Line until the hour` | 53 |
| IV beat 5, second sentence, and the `group_fired(last_cell)` lines | the last cell becomes a firing position across the Line (MDD §1 Option B); `level-scripter` places it, and this sheet writes its line then | — |

The `dispatch`, `aftermath`, the debriefs and the closing exchange stand under Option B: none of
them says the brigade walked out of the harbour. **Option C (II and III swapped, the Line on the
Cut) is not written**: it moves every briefing's geography and both crowds, and is a new sheet.

### 9.4 Not written because a decision is open

- **LD-8 (c), a named Act IV villain.** No name is coined: a personal name needs the screening in
  storyline §2.4 rule 3 and a native speaker's second screening (L-2), a portrait and a
  `commander.json` entry (G-17). An `enemy` line cannot be written for a man who has no name.
- **G-MS1, a strict escort deadline.** If `seconds` lands on `escort`, IV beat 2 can say *by the
  hour*; today it says *back across it*, because a late unit fails nothing.
- **The Jurf Nadi seam, resolved.** The Jurf Nadi sheet (§4.6, D-JN5) follows L-14: its IV
  `aftermath` tells the ceasefire and the brigade going back to a strip on the Kedem side, and ends
  *for as long as it held*. MS I's `dispatch` is the end, and it calls the thing *the ceasefire*,
  the word the player last read. If the lead rules D-JN5 the other way (both halves in JN IV), MS
  I's first sentence is struck and its second stands alone.

---

## 10. Re-briefs of landed text

**Not applied in this branch.** Both fields are outside this agent's three JSON fields, and the
catalogue is `app`'s. They land with this town's missions and G-14, because until then the old
lines are true: Wadi Halam V *is* the end of the war on today's board.

### 10.1 `wadi_halam_5_depot.json` `aftermath` (L-6, MDD §7.3 item 3): adopted from the Jurf Nadi sheet

**This sheet writes no re-brief of Wadi Halam V.** `docs/campaign/jurf_nadi/narrative.md` §9.1
(written the same day, in this worktree) owns it: it keeps the shipped first three sentences, the
brigade handed over, and drops *Ari Actual* and *Five stars*, because the callsign is now Jurf Nadi
I's `dispatch` and the promotion box speaks the stars. That line no longer ends the war, which is
all this town needs of it, so it is adopted as written, and the draft this sheet first carried is
withdrawn from it. One note for that sheet: its **Old** count reads 237, and Python `len()` over
the shipped `data/missions/wadi_halam_5_depot.json` `aftermath` gives **234**. Status of the row
here: `HOLD`, on the Jurf Nadi sheet.

### 10.2 The catalogue

`debrief.closing.1` and `world.complete`, §5.3 and §5.4. Owner `app`; status HOLD.

---

## 11. GDD amendments (exact text, unapplied)

Canon moved (L-1, L-5, L-6, approved 15 Nov 2026): the war ends at the Line, on Mina Sahil IV, and
not on Wadi Halam V. The Jurf Nadi sheet (§10) already proposes the Act IV half: version 1.2.5, the
towns line gaining *Jurf Nadi (the Marj again, Act IV)*, and a §11 paragraph that opens *"Act IV is
the return."* It leaves the end-of-war sentence to this sheet. **This block is written on top of
that one**, so it lands second and takes the next version number. **Unapplied**, because this
town's MDD is unsigned (LD-1, LD-8) and the town is not on the board until G-10 and G-14 land; the
number is the lead's (if `civilian-drama.md` §9.8's D18 reconciliation lands first, every number
moves up one). §5 and §7 are not touched.

```diff
--- docs/GDD.md (with the Jurf Nadi sheet's §10 applied)
+++ docs/GDD.md (proposed)
@@ the version line @@
-**Version:** 1.2.5 · **Status:** … ; §2 and §11 gain Act IV and Jurf Nadi, the return to the Marj (2026-11-21)
+**Version:** 1.2.6 · **Status:** … ; §2 and §11 gain Act IV and Jurf Nadi, the return to the Marj (2026-11-21); §2 and §11 gain Mina Sahil, and the end of the war moves to the Line (2026-11-21)
@@ §2, the towns line @@
-… · Wadi Halam, Ein Qasab (Naharin) · Jurf Nadi (the Marj again, Act IV).
+… · Wadi Halam, Ein Qasab (Naharin) · Jurf Nadi, Mina Sahil (the Marj again, Act IV).
@@ §11, the end of the Jurf Nadi sheet's "Act IV is the return." paragraph @@
 … The town opens with a cell leading residents away
 on foot, which the player can stop, and closes on a ceasefire that is told and not played.
+Mina Sahil, Qasr Liwan's harbour district, is the last town: the brigade takes and
+holds its approach, goes into the city a second time, and on the last day brings
+its forward force back behind a marked line, the Line. Its adversaries are job
+titles too, an observer and the last cell, and nobody is captured at the end.
@@ §11, the surface paragraph @@
-commander bar. The end of the war is said once: on the report of the victory that
-closes the last front, Idit and Shai exchange four lines, and the campaign
-board's resting line says every front is closed. **Approved and not yet built:** voice audio
+commander bar. The end of the war is said once, at the Line: Mina Sahil IV, the
+campaign's last mission, brings the forward force back behind a marked line
+while the last of the taken the terms name walk across it, and its `aftermath`
+says the firing stopped and calls it nothing more. On the report of that victory
+Idit and Shai exchange four lines, and the campaign board's resting line says the
+firing has stopped on every front. **Approved and not yet built:** voice audio
```

- *"One villain per front … ends with him captured or killed"* stays as written: it is true of the
  three fronts, and the Act IV paragraph says the return has none (LD-8 (a)). If the lead rules
  LD-8 (b), the added sentence's last clause becomes *and
  nobody is captured; the last cell's commander is killed or gets away*.
- *"…ends the war a Colonel with the brigade"* (the protagonist paragraph) stays: under L-3 he is a
  Colonel from the end of Wadi Halam V through the Line.
- The surface hunk's last clause assumes §5.4's `world.complete` re-brief. If the lead keeps the
  shipped line, it reads *says every front is closed*, as today.
- If the Jurf Nadi block is not applied first, the version line and the towns line fall back to the
  same edit made against 1.2.4, with the Jurf Nadi clause and this one appended together.

**`storyline.md`** (the character bible, edited when the lead decides): §5 *Endings* gains the
ruling as a third entry, *Option 3, "The Line" (lead, L-6, 15 Nov 2026), applied*, with §5.1's
`aftermath` as its line, and Option 1's paragraph notes that its promotion and callsign moved to
Jurf Nadi I. Not applied here: the lead edits the bible.

---

## 12. Defects and open points found while writing

| id | where | what | owner |
|---|---|---|---|
| D-MS-N1 | MDD §5.4, the hour | At 330 s, four `withdraw_to` triggers fire (each must carry a label: `validate:data` refuses a non-`remove` trigger without one), `the_hour` completes, and on a clean run `back_behind` and `the_terms` complete and the mission ends, all on one tick. That is up to seven feed lines against a four-line feed, and several `say`s where the bar shows only the last. **This sheet puts one `say` on that tick** (`ms4_the_hour`) and none on `the_hour`. `level-scripter` may stagger the three other hour triggers by a second each (331 to 333 s), at the cost of three seconds more fire from those groups; the labels hold either way | `level-scripter` |
| D-MS-N2 | MDD G-MS3 | The board writes the objective's `count` (6), not the number who came in. A player who walks all eight in reads *"Six came back at the Line."* That is the campaign's last number, and it understates. Every line in this sheet says *at least six* or states a threshold, so no line contradicts the board, but the board is wrong on its best run. Fix is G-MS3's (write `evacuatedFor(group)` at completion) | `sim-guard` |
| D-MS-N3 | MDD §5.4 | The design's release labels (*The first of them are walking to the crossing*) have no referent in the feed; replaced in §4.6 with *group* | closed |
| D-MS-N4 | MDD §5.2 | II's per-resident Conduct cost (8) is a design number no shipped briefing has ever priced aloud; the briefing states the house (6) and the floor (50) only | closed |
| D-MS-N5 | MDD §5.2 | The Lavi shot on the barricade is 3 tiles from the crowd, outside `DANGER_CLOSE_SQ` (2). The design calls it danger-close; the briefing says only that what reaches the crowd is billed. If `level-scripter` moves a muster closer, beat 4 still holds | `level-scripter` |
| D-MS-N6 | MDD §5.3, ROE | The design says a D9 working the works' east side is safe and one parked beyond them is not. III beat 6 says *park nothing beyond their east side*, which is the same rule; the earlier draft that said *work from the west side* was wrong and is not in the sheet | closed |
| D-MS-N7 | Jurf Nadi seam | MS I's `dispatch` and JN IV's `aftermath` both carry part of I-1 (L-14 lists both). The Jurf Nadi sheet stops at *for as long as it held* (its D-JN5), and MS I's `dispatch` now says *the ceasefire* to meet it (§9.4) | closed, unless the lead rules D-JN5 (b) |
| D-MS-N8 | catalogue | `debrief.closing.1` and `world.complete` are re-read in §5.3 and §5.4; both are `app`'s and wait on G-14 | `app` |

---

## 13. Verification

- **Every beat** is at most two sentences and 240 characters, and each briefing splits into
  exactly the beats written, checked with a port of `briefingBeats`
  (`packages/app/src/ui/loading.ts`) in a script, not by eye. Briefing lengths: **1,147, 1,201,
  1,185, 1,202** characters, all inside the shipped 385 to 1,225. Every replacement beat in §9 is
  also two sentences and at most 240, so each briefing keeps its beat count (LD-7 (b) is the one
  exception, and says so).
- **Every `briefing_sections` split** falls on a beat seam, so the sections' texts joined with one
  space spell the briefing (`validate_briefing.mjs`'s rule).
- **Every trigger `label`** is at most 48 characters with no full stop (script): the longest is 44.
- **Every `say`, `dispatch`, `aftermath`, `debrief` and catalogue line** is at most 240 characters
  and at most two sentences (script); every objective text is at most 72 (the longest is 65); the
  one `hostages_place` is 8. Every character count in this sheet was computed with Python `len()`
  and re-checked against the file by a second script.
- **Words checked by script** across every player-facing line: no *withdraw*, *withdrawal*,
  *withdrawn*, *won*, *victory*, *peace*, *hostage*, *captive*, *prisoner*, *kidnap*, *execute*,
  *killed*, *dead*, *body*, *blood*, *wound*, *child*, *children*, *innocent*, *hero*, any colour
  word, and no name from the deny-list of `dossier.md` §9 (the pattern is kept out of this file,
  because it is made of the names). *Kill* appears once, in II's `the_observer`, an enemy HVT, as
  every shipped observer objective has it.
- **Read aloud, in beat order:** Idit's picture, Shai's plan, alternating, in all four. IV closes
  on two Shai beats, as Qasr Liwan I does.
- **Status counts**, tallied by script over every table row that carries a status (§1 to §8):
  **113 `live`, 21 `engine`, 14 `HOLD`, 0 `schema`**, plus one `HOLD` in prose, the Wadi Halam V
  re-brief this sheet adopts from the Jurf Nadi sheet (§10.1), so **15 `HOLD`** in all. By section: I 28 live and 4 engine; II 26 live, 3
  engine, 4 HOLD (the T4 barricade pair); III 24 live, 3 engine; IV 32 live, 5 engine (the
  ambush's label and line, the crossing, the smoke, the heavy round), 1 HOLD (the closing exchange
  row); §5 3 live, 2 HOLD (`debrief.closing.1`, `world.complete`); §6 6 engine (every ambient
  line); §8 7 HOLD (every twist row). **The 21 `engine` rows** are the say-only triggers and the
  `SimEvent`, structure-falling, field-work and corridor lines; none can ride a tutorial step.
- **Not run:** `pnpm validate:data` and `pnpm test`, because no data file changed. A docs-only
  change.
