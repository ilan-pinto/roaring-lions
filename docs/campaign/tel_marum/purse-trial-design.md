# Tel Marum III, the purse trial (GH-1387): Mission Design Document

**Step 1 of 5** (campaign-designer). Next: narrative-designer, then level-scripter, mission-author and playtest.
**Scope:** one mission, `tel_marum_3_clearance` on map `tel_marum_3`. The map grid, elevation, markers and zones do not
change. No other mission file changes.
**Base:** branch `claude/gh1387-tel-marum-3-purse` at `2f1ec03b3` (4 Dec 2026).
**Ruling it answers:** the lead, 3 Dec 2026. The player's logistics purse is what wins this mission. At the 30-seed
playtest, a plan that spends nothing must lose and a sensible spend plan must win.

Every number marked **(M)** below was measured this session, through the harness's own `run()`
(`tools/src/backtest/playtest-run.ts`), on the 30 sweep seeds (`SWEEP_SEEDS`: 424242, then 1 to 29), with ledger `{}`
(what `pnpm playtest` hands Tel Marum III). The mission was the candidate JSON in section 4, patched into
`@lions/data/content` in memory; the plans are in section 6.3. The probe was a scratch file outside the repository and
is not committed. playtest re-measures everything with its own plans. **(R)** marks a reasoned figure.

---

## 1. Premise and plot options

### The problem, as measured (the lead's probe and this session's)

The shipped mission wins in about 2.4 minutes whether the player spends or not. The garrison is nine bodies, there are
two one-man waves, and the loan is heavy: two Lavis, a Namer, two Eitans, four foot teams, a mortar, a drone, a medic and
the Yanshuf at 45 s. The lead found that thinning the loan alone does not bind: a bare loan still wins 9/10 without
spending. This session measured why. Whatever the loan, the opening is decided by **one dominant unit**:

| What the loan carries | Result | What decides it |
|---|---|---|
| one Lavi + foot, waves doubled (27 bodies) | no-spend 4/6, spend 4/6, **the same seeds** (M) | whether the Lavi survives. Bought foot changes nothing |
| foot only, no Eitan or armour | both arms lose the garrison fight in the exit column (M) | the Grad and the pass posts kill foot coming out of the column |
| foot + **two** loaned Eitans | no-spend 18/30, spend 30/30 (M) | the loaned Eitans are enough to win alone |
| foot + **one** loaned Eitan | no-spend 0/30, spend 30/30 (M, section 6) | **the purse** |

The design rule this gives: take the dominant unit out of the loan, leave the loan just enough to take the ground, and
make *keeping* the ground the thing the purse buys.

### Option A: *"The loan takes the pass, the purse holds it"* (RECOMMENDED, measured)

Phase ladder (inside one clearance mission): take the pass, then a counterattack, then a hold. A new `hold_for` primary on the
`pass` zone (150 s, cumulative, paused while contested) means no plan can finish before LANTERN's counterattack lands. The
counterattack is keyed to objectives, so it hits whoever takes the pass, however fast. **The player decides what to buy and
when.** One carrier lent for the families is not enough to hold the pass. A bought Eitan, mortars behind the rib and
infantry to screen them are. Villain's end: unchanged (his gun dies, he does not; Umm Zeitoun IV ends him).

### Option B: *"Buy the carrier"* (unmeasured, mechanically distinct)

The loan carries **no** vehicle that can lift people. The `evacuate_before` deadline is set so that families walked out by
infantry cannot make it, but a carrier can. Walking is ~54 tiles at 0.8 t/s, about 68 s after a shepherd reaches them; an
Eitan is ~30 s. The only carrier on offer is a bought `apc_eitan` (520, 28 s, ungated). Here the decision is a single
lump sum: a carrier now, or fighters now. **Killed for this trial.** It binds on one purchase, which is a lock and not an
economy. It also depends on civilians fleeing on their own: fire landing near the block sends them toward the refuge on
foot, and the Grad stands two tiles from the block. And the documented boarding hazard applies (a Yanshuf or Eitan parked
on their route takes them; `script-losable.md` §2 and §6.3 below), which makes the deadline fragile. Kept as an option in
case A's counterattack proves too noisy to tune.

### Option A′: *"The reserve in the town"* (measured, an open decision for the lead)

This is A with one difference. The two garrison posts that A removes (`tm_bay_lip`, `tm_picket_wide`) are moved back to
the town edge as a committed reserve. A `zone_entered(pass)` → `commit` trigger sends them on the pass. They keep their
tags, so Tel Marum I's `intel.marked_positions` still names them (section 8, D-2). Measured: no-spend 0/30, spend
**25/30** (M). Viable, but it needs tuning that A does not.

### Killing the favourite

Take A's `hold_for` away and keep only the waves. A plan then takes the pass (capture 20 s), kills the battery and
evacuates the block before the second and later waves arrive. That is today's mission with more enemies behind it: the
loan wins. The hold is the load-bearing part, not the waves. A survives only because the hold forces every plan to stand
in the pass through the counterattack. If the lead rejects a fourth primary, the fallback is Option B.

---

## 2. Place in the global storyline (unchanged in substance)

| | |
|---|---|
| Act | II, Sur, Sarim Brigades. Tel Marum's last mission (`storyline.md` §3.2) |
| Shai | **Major** on entry and exit. No promotion here (the Lt Col beat stays after Umm Zeitoun IV) |
| Idit | Her picture of the pass is good and her picture of the town is not. She can say a reserve exists and where it musters (`town_edge`, `sarim_west`), but not how many. This is the beat that sets up Umm Zeitoun I, where looking costs something |
| LANTERN (Karim Adhal) | His **bait** stays: the battery two tiles from `town_block`, `fail_below` 45. New: his **doctrine shows**. He does not hold the pass hard. He lets the brigade have it, then feeds his reserve into it, wave after wave, aimed by the relay. His gun dies, and he does not |
| Ledger in | `roster.surviving_units`, `intel.marked_positions` (unchanged `requires`) |
| Ledger out | unchanged `produces`: `roster.surviving_units`, `roe.mission_ratings`, `campaign.completed_missions`, `campaign.mission_results`. **New effect, same keys:** bought units that survive are not on loan, so they join `roster.surviving_units` and carry into Qarn Hadid and Umm Zeitoun (section 7, G-5) |

---

## 3. Map overview (no change to `data/maps/tel_marum_3.json`)

48×48, `terrain: "highland"`, elevation 2 to 8. The pieces this design leans on, all present in the file:

| Id | Kind | Tiles | Role here |
|---|---|---|---|
| `start_line` / `player_start` | marker | (24,44) | where the force starts, and **the production line** (D2 fallback: no camp, so side 0's one line is at `player_start`). Bought units appear here |
| second leg ("the stage") | road | rows 18 to 20, x19 to 34, elevation 3 | behind the rib, not seen from the plateau. Bought mortars park at x22 to 31, y19. From (30,19) the 18-tile `mortar_60` reaches row 1, which covers the whole wave approach across the plateau |
| exit column | road | x32 to 34, rows 13 to 17 | the only wheeled way up. A killing chute for foot while the Grad lives (M: the foot-only loan died at (32 to 33, 15 to 18)) |
| `pass` | zone + marker | zone [30,9,7,5] (x30 to 36, y9 to 13), marker (33,11) | `take_pass` (capture 20), **`hold_pass` (hold_for 150)**, income 20/min. Every counterattack wave's `to` |
| `overwatch_east` | zone | [35,11,3,3] | income 12/min (unchanged). Holds `tm_pocket_east` at start |
| `town_edge` | marker | (25,2), road, one row north of `town_block` | wave spawn. **At most 3 bodies per unit row**: a 5-body row spreads into the block at (25,3) and `start()` throws (M: `assertGroundClear`, "sarim_rifles body 4 of 5 spawns at (25,3), which is blocked") |
| `sarim_west` | marker | (8,4), open plateau | wave spawn (as shipped) |
| `battery_position` / `town_block` | marker / zone | (25,6) / [24,3,3,2] | the Grad and the protected block, two tiles apart (unchanged). `roe.flagged_zones: ["town_block"]` |
| families | `civilians.groups` | (27.5,5.5) | unchanged. Refuge `approach` (29,36), zone [26,35,8,4] |
| a station off the families' road | tile | (38,9) | where a sensible plan parks the Yanshuf (section 6.3) |

No chokepoint changes. Dead ground: the stage (second leg) is out of every plateau post's sight (`tel_marum_ground.test.ts`,
"III: the massif"). Protected structure: `town_block` (unchanged).

---

## 4. The mission (deliverables 2 to 4)

### 4.1 Ladder row

| # | name | phase | target_minutes | time_limit_s | primaries | secondaries | ledger | economy |
|---|---|---|---|---|---|---|---|---|
| III | Tel Marum III, The Pass | clearance | **7** | **840** | `capture` pass 20 · **`hold_for` pass 150** · `eliminate_hvt` `tm_hvt_battery` · `evacuate_before` approach, count 2, 300 s | `eliminate_hvt` `tm_relay` (carries) | requires R I · produces R M C mission_results (unchanged) | **y**: purse 1200 + 150/min + zones |

`time_limit_s` 840 = 2 × 7 × 60, and it is 540 s clear of the only primary deadline (300). Measured win times (spend plan,
29 winning seeds): median 6.4 min, slowest **7.1 min** (M). playtest's floor is max(slowest + 120 s, slowest × 1.2) = 9.1 min,
well inside 14.

### 4.2 The loaned force (deliverable 2)

| Placement | Shipped | Proposed | Why |
|---|---|---|---|
| `inf_squad` at (24,44), `from_ledger` | 3 | **2** | the loan's foot. With ledger `{}` it fields exactly 2 |
| `at_team` at (27,44), `from_ledger` | 1 | 1 | |
| `mbt_lavi` at (26,45) | 2 | **0** | the dominant unit. With one in the loan the outcome is its survival, not the purse (section 1) |
| `apc_eitan` at (22,45) | 2 | **1** | the families' carrier. A second loaned Eitan wins without spending (18/30, M) |
| `ifv_namer` at (20,45) | 1 | **0** | a second carrier and a second dominant hull. Also the documented family-boarding hazard |
| `mortar_team` at (24,46) | 1 | 1 | kills the Grad from the stage when the drone spots for it |
| `recon_drone` at (22,43) | 1 | 1 | spotter |
| `inf_medic_squad` at (23,43) | 1 | 1 | required: loaned in every campaign mission but the tutorial (GH-707) |
| trigger `the_yanshuf_comes_up` (timer 45, `heli_yanshuf` at `start_line`) | yes | **kept, byte-identical** | GH-698 (the lead's ruling of 12 Nov 2026) put the Yanshuf in this mission, and `tools/src/yanshuf_tel_marum_3.test.ts` pins the trigger. Measured: used well (stationed at (38,9)) it does not break the binding once the counterattack carries two `manpad_team`s (section 4.4). Without those, no-spend wins 12/30 (M) |

Every loaned type is already fielded by the shipped mission. `starting_force` now holds 7 bodies (shipped: 12).

### 4.3 Purse and income (deliverable 2)

```json
"resources": {
  "logistics_start": 1200,
  "logistics_rate_per_min": 150,
  "income_zones": [
    { "zone": "pass", "rate_per_min": 20 },
    { "zone": "overwatch_east", "rate_per_min": 12 }
  ]
}
```

- **Zones unchanged** (20 and 12, the GH-1386 batch 2 table, pinned by `tools/src/backtest/income-shipped.test.ts`). Both
  zones start enemy-held, so passive zone income stays 0 (`ZONE_PASSIVE_INCOME`).
- **What the purse buys** (ungated for a fresh ledger: `inf_squad` 292/15 s, `at_team` 236/18 s, `mortar_team` 209/18 s,
  `apc_eitan` 520/28 s, `jeep_shoded` 317/12 s; `data/units/kdf/*.json`). 1200 at t=0 buys an Eitan, a mortar and an
  infantry squad at once (1021), delivered by about t=61 on the one serial line. 150/min then pays for one more item
  about every two minutes. Over a 6.4-minute win the plan earns ~1,050 on top of the 1200 (M: `logisticsEarned` 909 to
  1,140 on winning seeds) and ends holding 6 to 283.
- **The dose curve** (spend plan, the same counterattack without the manpads and the Yanshuf, hold 150) (M):

| Purse (start / rate) | Spend plan wins |
|---|---|
| 0 spent (no-spend plan) | **0/30** |
| 600 / 120 | 20/30 |
| 900 / 150 | 23/30 |
| **1200 / 150** | **30/30** |

  That is the binding, in one table: the win rate climbs with the money spent.
- **What to buy matters** (1200/150, same variant) (M): infantry, mortar, Eitan in rotation **30/30**; Eitan, infantry
  26/30; mortar, infantry 18/30; infantry, infantry, AT 10/30. The bought Eitan's RWS is what the rifle-heavy waves cannot
  absorb, and the infantry and mortars keep the recoilless and Kornet teams off it. That makes "what to buy" a real
  decision, and the briefing should point at it (section 5).

### 4.4 The enemy: garrison and waves (deliverable 3)

**Garrison:** the shipped list **minus two placements**:

| Tag | Unit | Tile | Change |
|---|---|---|---|
| `tm_pocket_west` | atgm_cell | (31.5,12.5) | kept |
| `tm_pocket_east` | atgm_cell | (35.5,12.5) | kept |
| `tm_spotter_west` | sarim_rifles | (30.5,11.5) | kept |
| `tm_spotter_narrow` | sarim_rifles | (10.5,11.5) | kept |
| `tm_bay_lip` | recoilless_team, ambush 4 | (34.5,10.5) | **removed** (his weight goes into the counterattack; Option A′ keeps the tag) |
| `tm_picket_wide` | sarim_rifles | (33.5,8.5) | **removed** (same) |
| `tm_manpad` | manpad_team | (23.5,8.5) | kept |
| `tm_hvt_battery` | rocket_battery | (25.5,6.5) | kept (`kill_battery` target) |
| `tm_relay` | sarim_rifles | (4.5,23.5) | kept (`cut_the_relay` target) |

Measured with the full shipped garrison (no Yanshuf, no extra manpads): spend 26/30 against 30/30 with the two removed (M).

**Waves:** the shipped 40 s wave stays. The shipped 240 s single recoilless is replaced. Six counterattack waves, 23 bodies,
**every unit row at most 3 bodies** (the `town_edge` limit above):

| # | When | From | Units | To | Story |
|---|---|---|---|---|---|
| 0 | `at_seconds` 40 (shipped) | `sarim_west` | sarim_rifles 1 | `saddle_narrow` | the narrow mouth's second team (briefing already says so) |
| 1 | `trigger: "take_pass"` | `town_edge` | sarim_rifles 3, recoilless_team 1 | `pass` | he answers the pass from the town at once |
| 2 | `trigger: "take_pass"` | `sarim_west` | sarim_rifles 2, atgm_cell 1, manpad_team 1 | `pass` | and from the west, about 20 s later (26 tiles against 12) |
| 3 | `trigger: "kill_battery"` | `town_edge` | sarim_rifles 2, atgm_cell 1 | `pass` | the gun's crew and guard come for whoever killed it |
| 4 | `at_seconds` 240 | `town_edge` | sarim_rifles 3, recoilless_team 1, manpad_team 1 | `pass` | the reserve, on the clock |
| 5 | `at_seconds` 300 | `sarim_west` | sarim_rifles 2, recoilless_team 1, atgm_cell 1 | `pass` | |
| 6 | `at_seconds` 360 | `town_edge` | sarim_rifles 3 | `pass` | the last of it |

- Waves 1 to 3 carry `at_seconds: 0` (the schema requires it; the runtime ignores it when `trigger` is set, `mission.ts`
  `stepWaves`). Objective-keyed waves are shipped practice: `khan_rafid_4_clearance`, `qasr_liwan_5_subterranean`.
- Waves with `to` sweep after reaching the marker (`stepWaves` queues `attackMove … sweep: true`). They come down the exit
  column to the stage and hunt the mortars there. That is intended: a mortar park behind the rib needs a screen, and that is
  what the infantry purchase is for.
- The two `manpad_team`s are there for the Yanshuf (section 4.2). They are Sarim doctrine (`data/units/enemy/manpad_team.json`,
  `faction: sarim`).
- Every unit is Sarim (`sarim_rifles`, `recoilless_team`, `atgm_cell`, `manpad_team`). D7 holds: no enemy camp, no `enemy.production`.
- **Authored entity count:** 7 starting + 3 civilians + 7 garrison + 23 wave = **40**, against the 160 budget
  (`tools/validate_entity_budget.mjs`). Purchases add about 6 to 9 more at runtime.
- `tools/src/tel_marum_ground.test.ts` walks every wave's `from → to` on foot and on wheels. `town_edge → pass` and
  `sarim_west → pass` are the routes the shipped waves already use on this plateau (R: no new route).
- **Triggers:** `the_yanshuf_comes_up` unchanged. No other trigger in Option A. Option A′ adds one (section 1).

### 4.5 Objectives (deliverable 4)

| id | type | primary | target | seconds | change |
|---|---|---|---|---|---|
| `take_pass` | capture | yes | `pass` | 20 | unchanged. It is now also the key of waves 1 and 2 |
| **`hold_pass`** | **hold_for** | **yes** | `pass` | **150** | **new**: cumulative, paused while contested, never reset (`mission.ts`, the `hold_for` branch). It cannot fail; the time limit (840) is its end |
| `kill_battery` | eliminate_hvt | yes | `tm_hvt_battery` | | unchanged. Key of wave 3 |
| `get_the_block_out` | evacuate_before | yes | `approach`, count 2 | 300 | **kept as shipped**. It still fits: the families were out by t≈140 to 215 in winning runs (M) |
| `cut_the_relay` | eliminate_hvt | no, `carries: true` | `tm_relay` | | unchanged (the third star) |

`hold_pass` is new, so it needs new player text and a `say` (narrative-designer). Order in the array: insert it after
`take_pass`, so the strip reads take, hold, gun, families.

**Why the hold is 150 and not 240.** At 240 the spend plan's median win was ~7.1 min and the slowest 11.1 (M). At 150 the
median is 6.4 and the slowest 7.1, and no-spend still loses 0/30 (M).

### 4.6 The binding mechanism (deliverable 1)

*The loan is enough to take the pass, and not enough to keep it.* The loan is one Eitan for the families, two foot teams,
an AT team, a mortar, a drone and the Yanshuf, with no tank. With the mortar and drone it can kill the Grad, clear the two
Kornet pockets and stand in the pass. The moment it holds the pass for 20 s, LANTERN's counterattack starts (waves keyed to
`take_pass` and `kill_battery`), and his reserve keeps coming on the clock at 240, 300 and 360 s, 23 bodies in all with
recoilless, Kornet and MANPAD teams among them. **`hold_pass` (150 s, cumulative, paused while any enemy contests the
zone) cannot complete before those waves arrive, whoever the player is.** So every plan must stand in the pass and absorb
them. A no-spend player who commits everything he has still loses: the loaned foot are spent by the third wave. The pass
then goes contested and stays that way. The mission ends in a wipe (17/30), at the time limit with the hold unfinished
(11/30), or on the families' deadline when the lone carrier dies (2/30) (M). A buyer turns 1,200 plus about 150 a minute
into an Eitan, two or three mortars on the second leg and two or three rifle squads. They arrive between t≈15 and t≈300,
which is minutes 1 to 5. The mortars, spotted from the pass, break the waves on the open plateau; the bought Eitan's RWS
and the infantry finish them in the zone. He completes the hold at about 6.4 minutes. What makes it a purse mission and
not a lock is the dose curve: 0, then 20, 23 and 30 wins of 30 as the purse grows (section 4.3).

---

## 5. Story beat for narrative-designer (deliverable 5)

> The Lavis are not coming up this road. The brigade has lent them to the line, and what climbs to the pass this time is
> one carrier, two rifle teams and whatever the field line at the start can build and send after them. LANTERN knows it. He
> holds the pass thinly on purpose, and the moment the brigade is standing in it he empties the town into it, team after
> team, aimed by the relay in the rocks.

What has to change in the surface text (narrative-designer's lines, not this document's):

- **The briefing** now tells a story that is not true any more. "Will cost you vehicles", "armour goes through the pass or it
  does not go" and "the relay is worth the climb if you can pay for it in infantry" all assume the shipped loan. The new
  orders are three beats. Hold the pass after taking it (Shai). The reserve is in the town and the west, and its size is
  not known (Idit). Buy what you need from the start line: a carrier and guns behind the rib, with rifles to screen them
  (Shai). Keep "Idit's corridor line is measured and pinned … ten tiles longer" exactly as written
  (`tel_marum_doctrine.test.ts`, design §3.2). Keep the five-minute families clause.
- **`briefing_image`** is `ui/plates/units/mbt_lavi.jpg`, a plate of a unit no longer in the mission. Suggested
  replacements, both PRESENT: `assets/ui/plates/units/apc_eitan.jpg` or `assets/ui/plates/units/mortar_team.jpg`.
- **New lines:** `hold_pass.text` and `hold_pass.say`, plus optional `say` on waves 1 and 4 (`radio`, live). For example, Idit
  says the town is moving and she cannot count it. Wave and trigger `label`s obey the 48-character, no-full-stop rule.
- **Debriefs:** the defeat line ("Conduct went under forty-five…") was written for an ROE loss. The new losses are mostly
  a wipe or a lost hold. A defeat line about being held out of the pass fits the new mission better.
- Naming rules: no unit names in any line (`names.json` rule 9). LANTERN or Karim Adhal only as the file already allows.
  Never a people, a faith or a real place.

---

## 6. What the playtest must hit, and what to tune first (deliverable 6)

### 6.1 The bars

| Arm (30 seeds, ledger as the chain gives it) | Must read | Measured on the candidate (M) |
|---|---|---|
| **no-spend**: the sensible plan with every `requestBuild` refused, every loaned unit committed, Yanshuf used | **0/30 wins**, and the loss is a loss: record the cause per seed. Count a `withdrawn` loss only where the loaned combat units are dead or pinned out of the pass, never where they were never sent | **0/30**: 17 wipe, 11 withdrawn, 2 evacuation failed. Also 0/30 with the push started at t=100, 160 or 200, and with the families' run at 130 s (M) |
| **spend**: the same plan plus continuous buys (Eitan, mortar, infantry) | **30/30** | **29/30** (seed 27 withdrawn: a plan artefact. Its foot died and the plan kept buying mortars with no screen and never re-committed the Eitans; see 6.3) |
| passive control | defeat (families at 300 s) | unchanged by construction (R: nobody shepherds them) |
| time | slowest win + max(120 s, 20%) ≤ 840 | slowest 7.1 min, median 6.4 |
| Conduct | ★★ floor (`fail_below` 45 + 20) | 89 to 100 on spend wins (M) |
| `validate:data` | green | not run: this document edits no JSON |

### 6.2 What to tune first if it misses

1. **Spend arm short of 30/30**: raise `logistics_start` first (1200 → 1350; 900 → 1200 was +7 wins). Then check the plan
   re-commits the Eitans and keeps buying infantry, not only mortars. Do not add loaned bodies: that moves the no-spend arm.
2. **No-spend arm wins any seed**: first look at which loaned unit carried it. If it is the Yanshuf, add one more
   `manpad_team` to wave 1 (a separate row, so `town_edge` stays at 3 bodies a row). If it is the loaned Eitan,
   add a `recoilless_team` to wave 3 (it comes from `town_edge`, onto the families' road). Only then add a fourth clock wave at
   420 s. Measured: a 420 s wave with three rifles and a recoilless cut the spend arm to 13/30 with one loaned Eitan, so
   it is the last lever, not the first.
3. **Too slow**: lower `hold_pass` from 150 to 120 before touching the waves. Never shorten the evacuation deadline to
   make time: it is a primary deadline, and the time limit must stay 60 s clear of it.
4. **Seed flips that move about** (29/30 under several purses, on different seeds): these come from entity-id and RNG
   streams. Adding the Yanshuf trigger alone moved one seed. A plan change is the cure, not a data change (CLAUDE.md:
   a scripted plan has perfect information; do not tune against it).

### 6.3 The two plans, in words (what the probe ran)

- **t=2:** the column (`apc_eitan`) moves to the stage (28,19). Foot (`inf_squad`, `at_team`) move to (26,19), medic to
  (27,20), mortar to (30,19), drone to (33,16).
- **Every 15 s from t=20:** foot south of row 22 move to the stage. From t=130 the foot at the stage attack-move to the
  pass (33,12). Bought mortars park at (24 + 2k, 19). The Yanshuf attack-moves to **(38,9)**, which is off the families'
  road on purpose. Parked at (33,13), it boarded the families and seven spend seeds failed the evacuation at 5.0 min (M),
  the hazard `script-losable.md` §2 records for carriers. The medic follows to (33,15).
- **t=170:** every Eitan goes to (28,6) for the families. **t=188:** to the approach (29,36). After that, an Eitan south of
  row 30 attack-moves back to (33,13). (Seed 27's flaw: Eitans that stopped at the stage were never re-committed.)
- **Spend only:** every 2 s up to t=600, `requestBuild` the next item of infantry, mortar, Eitan.
- **No-spend:** identical, with no `requestBuild` at all.

---

## 7. Blockers and gaps (deliverable 7)

**No schema field or engine change is needed.** Every element is in the vocabulary today: `hold_for`, objective-keyed
`waves[].trigger`, clock waves, `resources` with `income_zones`, the D2 production line at `player_start`, and the shipped
Yanshuf trigger. No TypeScript mission logic. D7 respected.

Gaps and collateral, each with its owner:

| # | Item | Owner |
|---|---|---|
| G-1 | **The shipped plan dies with the Lavis.** `tools/src/backtest/plans/tel_marum.ts` (`telMarum3Plan`, `telMarum3ColumnPlan`, `telMarum3ArmourPlan`) orders `mbt_lavi` and `ifv_namer`, which no longer exist. `tools/src/backtest/saddle-price.ts` composes `telMarum3ArmourPlan`, and `plans/plans.test.ts` pins the import. playtest writes the spend plan and a no-spend arm; `saddle-price.ts` needs a decision (retire it, or re-base it on the new force) | playtest |
| G-2 | **The no-spend arm is not a gate today.** `pnpm playtest` asserts plan-wins and passive-loses. "A no-spend plan LOSES" needs a third assertion for this mission: the same plan with `requestBuild` refused, expected `defeat` on 30 seeds. A harness addition in `tools/`, not mission logic. Without it the acceptance has no instrument after this trial | playtest |
| G-3 | **Pinned data that moves:** `data/accounts/credit_bounds.json` (`tel_marum_3_clearance.force` 12 → 7, ceiling to re-derive); `data/accounts/min_win_seconds.json` (35 s stays a valid floor, since no win can come before 20 + 150 s, but regenerate it if its generator runs); `LADDER_CREDITS`, the star ladder and `ROSTER_MAX` in `tools/src/backtest/playtest.ts` | mission-author (data), playtest (pins) |
| G-4 | **Wave `trigger` ids are not validated.** A typo in `"trigger": "take_pass"` silently never fires (`stepWaves` compares ids, and `validate:data` does not check them; censused this session). Not a blocker; a one-rule addition | content-validator |
| G-5 | **Downstream ledger effect.** Bought units are not on loan (ungated types), so survivors join `roster.surviving_units` and carry into Qarn Hadid I to III and Umm Zeitoun I to IV. Their `from_ledger` placements will field differently. No other mission's JSON changes, but the whole chain must be re-run (mission-findings: "a regression is only attributable by taking missions out one at a time") | playtest |
| G-6 | **`town_edge` spawns at most 3 bodies a row** (`assertGroundClear` at `start()`, measured). Not a gap, a constraint every wave row here respects | level-scripter |
| G-7 | Tel Marum I's `intel.marked_positions` names `tm_bay_lip` and `tm_picket_wide`. Option A removes both placements, so those two marks point at nothing in III. Harmless at runtime, but a smaller recon payoff. Option A′ fixes it at a measured cost (25/30) | lead (D-2) |
| G-8 | Tests that read this mission and must still pass or be updated: `yanshuf_tel_marum_3.test.ts` (passes: trigger kept), `income-shipped.test.ts` (passes: zones kept), `tel_marum_ground.test.ts` (wave routes, should pass), `income_census.test.ts` (zones on a wheeled route, unchanged), `validate_time_limit.test.ts` (840 kept) | mission-author |

---

## 8. Open decisions for the lead

- **D-1.** A fourth primary (`hold_pass`) on a mission that already shows three. Fallback: Option B (a carrier you must buy).
- **D-2.** Option A (two garrison posts removed, measured 0/30 against 29/30) or Option A′ (they become the town reserve
  and keep their Tel Marum I marks, measured 0/30 against 25/30, needs tuning).
- **D-3.** The two Lavis leave Tel Marum III. The mission's fiction since GH-382 has been "two Lavis outrange both pockets";
  the briefing, its image and the debrief change with them (section 5).
- **D-4.** Whether "a no-spend plan loses" becomes a standing playtest assertion (G-2) or stays a one-off trial reading.

---

## 9. Asset manifest

Nothing new. Every unit, structure, marker, zone and plate this design names is shipped:

| Asset | Status |
|---|---|
| `inf_squad`, `at_team`, `mortar_team`, `inf_medic_squad`, `sarim_rifles`, `recoilless_team`, `atgm_cell`, `manpad_team` | PRESENT: `data/units/{kdf,enemy}/<id>.json`, `art/meshes/<id>.glb` |
| `apc_eitan`, `recon_drone`, `heli_yanshuf`, `rocket_battery` | PRESENT: `data/units/{kdf,enemy}/<id>.json`, `art/meshes/vehicles/<id>.glb` |
| `civilians` | PRESENT: `data/units/civilians.json`, already fielded by this mission |
| map `tel_marum_3`, markers `start_line pass saddle_narrow town_edge sarim_west approach battery_position`, zones `pass overwatch_east approach town_block` | PRESENT: `data/maps/tel_marum_3.json` |
| briefing plate (suggested) | PRESENT: `assets/ui/plates/units/apc_eitan.jpg`, `assets/ui/plates/units/mortar_team.jpg` |
| VFX, audio, UI art | nothing new |
