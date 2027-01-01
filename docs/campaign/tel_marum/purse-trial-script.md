# Tel Marum III, the purse trial (GH-1387): Level Script

**Step 3 of 5** (level-scripter). Upstream: `purse-trial-design.md` (Option A, measured) and `purse-trial-narrative.md`.
Next: mission-author (assemble, `validate:data`, world-walk), then playtest.
**Decisions taken:** D-1 `hold_pass` primary in. D-2 `tm_bay_lip` and `tm_picket_wide` removed. D-3 no Lavi or Namer in the
loan. D-4 a standing no-spend playtest check will be added.
**Scope:** `data/missions/tel_marum_3_clearance.json` only. The map file does not change. This sheet writes no JSON into
`data/missions/`. Every number is the design's, unchanged: **the schema forced no change** (section 6).

Fields verified against `data/schemas/mission.schema.json`: `objectives[].type` has `hold_for`; a wave takes `at_seconds`
(required), `trigger`, `to`, `units[]` (`unit`, `count`, `from`, `group`, `tag`) and `say`; `resources`
takes `logistics_start`, `logistics_rate_per_min`, `income_zones`; `starting_force` placements take `unit count at
from_ledger`. No field below is new.

---

## 1. Flags

There are no variables. Objective ids stand in for flags, and two waves read them.

| Flag | Kind | Fiction |
|---|---|---|
| `take_pass` | objective (capture, 20 s) | the brigade stands in the pass. LANTERN lets it, then answers: waves 1 and 2 fire on this completion |
| `hold_pass` | objective (hold_for, 150 s) | the brigade has kept the pass through the counterattack. Nothing keys on it. Primary |
| `kill_battery` | objective (eliminate_hvt) | his gun is dead. Wave 3, the gun crew's revenge, fires on this completion |
| `get_the_block_out` | objective (evacuate_before, 300 s) | the only objective that can fail. Nothing keys on it |
| `cut_the_relay` | objective (secondary, carries) | the third star. Nothing keys on it |
| `the_yanshuf_comes_up` | trigger (timer 45 s) | the helicopter arrives at `start_line`. Kept byte-identical |

## 2. ECA rows

| Event | IF | THEN | Narrative cue | Status |
|---|---|---|---|---|
| `n40_narrow_mouth` | wave clock `at_seconds` 40 | spawn 1 `sarim_rifles` at `sarim_west`, attack-move to `saddle_narrow` | none | live (shipped) |
| `answer_from_town` | wave, `trigger: take_pass` | spawn 3 `sarim_rifles` + 1 `recoilless_team` at `town_edge`, to `pass` | none (collision with `take_pass.say`) | live |
| `answer_from_west` | wave, `trigger: take_pass` | spawn 2 `sarim_rifles`, 1 `atgm_cell`, 1 `manpad_team` at `sarim_west`, to `pass` | none | live |
| `gun_crew_comes` | wave, `trigger: kill_battery` | spawn 2 `sarim_rifles` + 1 `atgm_cell` at `town_edge`, to `pass` | none (would overwrite LANTERN's line) | live |
| `reserve_240` | wave clock 240 | spawn 3 `sarim_rifles`, 1 `recoilless_team`, 1 `manpad_team` at `town_edge`, to `pass` | wave `say`, Idit | live |
| `reserve_300` | wave clock 300 | spawn 2 `sarim_rifles`, 1 `recoilless_team`, 1 `atgm_cell` at `sarim_west`, to `pass` | none (collision with `say_on_fail` at 300 s) | live |
| `reserve_360` | wave clock 360 | spawn 3 `sarim_rifles` at `town_edge`, to `pass` | wave `say`, Idit | live |
| `the_yanshuf_comes_up` | `timer_s` 45 | `reinforce` `heli_yanshuf` at `start_line` | label unchanged | live (shipped) |
| `take_pass` complete | objective | `say` Idit (replaces Net) | narrative section 6, row 1 | live |
| `hold_pass` complete | objective | `say` Shai | narrative section 6, row 2 | live |
| Conduct deduction inside `town_block` | a `SimEvent`, not a trigger kind | Shai radio line | narrative section 7 | **engine** (carried over, unbuildable) |

The six counterattack waves are rows, not triggers. A wave has no `label`; its feed line is the hard-coded
"enemy reinforcements" toast. No trigger is added or changed.

## 3. AI director

| t (s) | Wave index | Size | `from` | `to` | Group | Keyed on |
|---|---|---|---|---|---|---|
| 40 | 0 | 1 | `sarim_west` | `saddle_narrow` | none | clock |
| take_pass + 0 | 1 | 4 (3 rifles, 1 recoilless) | `town_edge` | `pass` | none | `take_pass` |
| take_pass + 0 | 2 | 4 (2 rifles, 1 atgm, 1 manpad) | `sarim_west` | `pass` | none | `take_pass` |
| kill_battery + 0 | 3 | 3 (2 rifles, 1 atgm) | `town_edge` | `pass` | none | `kill_battery` |
| 240 | 4 | 5 (3 rifles, 1 recoilless, 1 manpad) | `town_edge` | `pass` | none | clock |
| 300 | 5 | 4 (2 rifles, 1 recoilless, 1 atgm) | `sarim_west` | `pass` | none | clock |
| 360 | 6 | 3 rifles | `town_edge` | `pass` | none | clock |

Totals: 24 bodies including wave 0, 23 in the counterattack. No row exceeds 3 bodies, which respects the `town_edge`
spawn limit (a 5-body row spreads into the block at (25,3) and `start()` throws). No wave carries a `group`: no trigger
addresses a wave, so none is needed.

**Stances.** Waves take no stance (the schema allows none on a wave unit). They attack-move to `pass` and sweep after
arriving, so they come down the exit column to the stage and hunt the mortars there, as the design intends. Garrison
stances are as shipped: `tm_pocket_*`, `tm_spotter_*`, `tm_manpad`, `tm_hvt_battery`, `tm_relay` carry none. The one
stance, `ambush` tiles 4 on `tm_bay_lip`, goes with it.

**Pressure curve.** The mission is quiet for the first 20 s of the capture, then breaks open at `take_pass`: eight bodies
leave the town and the west at once, and the first one reaches the pass in about 12 tiles. A second pulse follows when the
gun dies. From 240 s the reserve arrives on the clock every 60 s. The hold clock only runs while no enemy stands in the
zone, so the player cannot finish before 20 + 150 s of uncontested time, which the waves guarantee will not come early.
Pressure is highest between 240 and 420 s, and a buyer's mortars, bought Eitan and screening rifles arrive in minutes 1 to
5 to meet it.

## 4. Map requirements

No marker or zone is added. Every name below exists in `data/maps/tel_marum_3.json` (checked).

| Name | Kind | Tile | Purpose | On the map |
|---|---|---|---|---|
| `start_line` | marker | (24,44) | Yanshuf reinforce point | yes |
| `pass` | marker + zone [30,9,7,5] | (33,11) | `take_pass`, `hold_pass`, every wave's `to` | yes |
| `saddle_narrow` | marker | (10,14) | wave 0 `to` | yes |
| `town_edge` | marker | (25,2) | waves 1, 3, 4, 6 `from` | yes |
| `sarim_west` | marker | (8,4) | waves 0, 2, 5 `from` | yes |
| `approach` | marker + zone | (29,36) | families' refuge, evacuate target | yes |
| `town_block` | zone [24,3,3,2] | | ROE flagged zone | yes |
| `overwatch_east` | zone [35,11,3,3] | | income zone | yes |

## 5. Twists

| # | Twist | Class |
|---|---|---|
| T-1 | **He lets you in.** The counterattack is keyed to the capture, not the clock, so the faster the player takes the pass the sooner it lands. This is in the design (waves 1 and 2) | expressible today, live |
| T-2 | **The launchers are for the helicopter.** Two `manpad_team`s ride waves 2 and 4, so a Yanshuf parked in the pass dies. Idit says so on wave 4 | expressible today, live |
| T-3 | **The gun's crew comes for whoever killed it** (wave 3). Already in the design | expressible today, live |

No twist beyond the design is proposed. Any more would add difficulty the design measured as the last lever (a fourth
clock wave cut the spend arm to 13/30).

## 6. Gap report

| # | Gap | Smallest proposal | Owner |
|---|---|---|---|
| **N-1** | **A player with the unlock can buy `mbt_lavi` (906 logistics; unlock Conduct 90, 720 credits) or `ifv_namer` (520 credits, Conduct 85) from the start line.** | The player's purchasable list cannot be restricted in data today. The only menu field in the mission schema is `enemy.production.menu`, which is side 1's, needs an enemy camp and is refused by D7. `resources` has no deny list. The only gate on the player's menu is the unit file's own `unlock` (`kdfUnlockGate`), and `roomMenu` applies in versus rooms only. **This needs a new schema field**, which I do not invent here. Smallest shape for sim-guard or mission-author to consider: an optional `resources.menu_excludes: string[]` (unit ids the player's dock may not offer in this mission), read where `main.ts` builds the dock and the runtime's `canBuild`. Alternative with no schema change: leave it, let playtest measure it. A Lavi at 906 of 1,200 logistics leaves no money for the mortars and infantry the 30/30 rotation needs, so it is likely self-limiting, but the design measured ledger `{}` only and the Lavi is the unit section 1 of the design took out because it decides the opening on its own. Playtest should run a "buy a Lavi first" arm with a ledger that has the unlock | lead (ruling) then sim-guard if a field is wanted; playtest to measure first |
| G-2 | **No validation of wave `trigger` ids.** A typo never fires and nothing complains. See the table below | a one-rule addition to `validate:data` | content-validator |
| G-3 | **A `hold_for` has no failure and no deadline.** `hold_pass` cannot fail, so the only end for a lost hold is the 840 s limit or a wipe. This is as the design says. Check that `tools/validate_time_limit.mjs` does not treat a primary `hold_for` `seconds` as a deadline that needs 60 s clearance: 150 + 20 is well inside 840 either way | none | mission-author (run it) |
| G-4 | **A wave has no `label`.** The feed line is hard-coded. Not a loss: the narrative sheet needs none | none | |
| G-5 | **Conduct-deduction radio line** cannot be triggered (`SimEvent`, not an `on.kind`) | an `on.kind` over the ROE event, engine work in `stepTriggers` | sim-guard (not requested) |
| G-6 | **No-spend assertion (D-4)** is a playtest harness addition, design G-2 | | playtest |
| G-7 | **Wave `say` is keyed by index** in the locale overlay. Put the waves in this order before running `pnpm locales:en -- --write` | | mission-author |

The design asks for nothing else that data cannot express. **No schema-forced change to any measured number.**

### Wave `trigger` ids to check by eye

Nothing validates these. Each must equal an objective `id` in the same file, spelled exactly.

| Wave index | `trigger` | Must match the objective with `id` |
|---|---|---|
| 1 | `take_pass` | `objectives[0].id` = `take_pass` |
| 2 | `take_pass` | `objectives[0].id` = `take_pass` |
| 3 | `kill_battery` | `objectives[2].id` = `kill_battery` |

Waves 0, 4, 5 and 6 carry no `trigger`. Waves 1 to 3 carry `at_seconds: 0` because the schema requires the field; the
runtime ignores it when `trigger` is set.

## 7. Copy-ready fragments

Replace the named top-level key in `data/missions/tel_marum_3_clearance.json`. Keys not listed (`id`, `name`, `town`,
`phase`, `start_layout`, `start_front`, `map`, `ledger`, `civilians`, `roe`, `enemy.faction`, `enemy.doctrine_profile`,
`triggers`) are unchanged. `name` is unchanged.

### 7.1 Header: `target_minutes`, `time_limit_s`, `briefing_image`

```json
"target_minutes": 7,
"time_limit_s": 840,
"briefing_image": "ui/plates/units/apc_eitan.jpg"
```

Both numbers are as shipped. 840 = 2 x 7 x 60, and 540 s clear of the 300 s primary deadline.

### 7.2 `briefing` and `briefing_sections`

The text is the narrative sheet's section 2.2 and 2.3, pasted verbatim. Do not re-type it here: use the two blocks in
`docs/campaign/tel_marum/purse-trial-narrative.md` (1,214 characters; four sections `situation`, `mission`, `execution`,
`notes`, joined with one space). After pasting, run `validate:data` (it checks that the sections spell `briefing`).

### 7.3 `debrief`

```json
"debrief": {
  "victory": {
    "speaker": "shai",
    "text": "The pass is a road now. The block behind it is still standing, which is the only part of this I will be asked about."
  },
  "defeat": {
    "speaker": "idit",
    "text": "He let us come up the road so he could count what we brought to hold it. He counted better than we did."
  }
}
```

### 7.4 `starting_force`

Seven bodies with ledger `{}`. `mbt_lavi` and `ifv_namer` are gone, `apc_eitan` is 1, `inf_squad` is 2.

```json
"starting_force": [
  { "unit": "inf_squad", "count": 2, "at": [24, 44], "from_ledger": true },
  { "unit": "at_team", "count": 1, "at": [27, 44], "from_ledger": true },
  { "unit": "apc_eitan", "count": 1, "at": [22, 45] },
  { "unit": "mortar_team", "count": 1, "at": [24, 46] },
  { "unit": "recon_drone", "count": 1, "at": [22, 43] },
  { "unit": "inf_medic_squad", "count": 1, "at": [23, 43] }
]
```

### 7.5 `resources`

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

### 7.6 `objectives`

Order: take, hold, gun, families, relay. `take_pass.say` changes speaker and text. `hold_pass` is new.

```json
"objectives": [
  {
    "id": "take_pass",
    "type": "capture",
    "primary": true,
    "target": "pass",
    "seconds": 20,
    "text": "Take the pass and hold it for 20 seconds",
    "say": {
      "speaker": "idit",
      "text": "The pass is yours and the town is emptying toward it, rifles off the north edge and the west plateau. Nobody has counted what is behind them."
    }
  },
  {
    "id": "hold_pass",
    "type": "hold_for",
    "primary": true,
    "target": "pass",
    "seconds": 150,
    "text": "Keep the pass for two and a half minutes through the counterattack",
    "say": {
      "speaker": "shai",
      "text": "The pass is ours. What he sends up the plateau now, he sends into us."
    }
  },
  {
    "id": "kill_battery",
    "type": "eliminate_hvt",
    "primary": true,
    "target": "tm_hvt_battery",
    "text": "Destroy the Grad section",
    "say": {
      "speaker": "idit",
      "text": "The tube is down and the north can sleep tonight. Whoever was telling it where to fire has not been on this ground once — the file calls him LANTERN."
    }
  },
  {
    "id": "get_the_block_out",
    "type": "evacuate_before",
    "primary": true,
    "target": "approach",
    "count": 2,
    "seconds": 300,
    "text": "Get three families out of the town block before the fighting reaches it",
    "say": {
      "speaker": "net",
      "text": "Block is clear. Three families in the approach and out of the line of it."
    },
    "say_on_fail": {
      "speaker": "idit",
      "text": "The block came down around people who were still inside it. LANTERN's gun was never the only thing we were fighting there."
    }
  },
  {
    "id": "cut_the_relay",
    "type": "eliminate_hvt",
    "primary": false,
    "carries": true,
    "target": "tm_relay",
    "text": "Cut the battery's relay in the narrow saddle",
    "say": {
      "speaker": "idit",
      "text": "The relay in the rocks is off the air. Whoever was spotting for this wall from somewhere else is talking to nobody on it now."
    }
  }
]
```

### 7.7 `enemy.garrison` (the removed tags)

The shipped list minus `tm_bay_lip` and `tm_picket_wide`. Seven placements, all stance-free.

```json
"garrison": [
  { "unit": "atgm_cell", "count": 1, "at": [31.5, 12.5], "facing_deg": 180, "tag": "tm_pocket_west" },
  { "unit": "atgm_cell", "count": 1, "at": [35.5, 12.5], "facing_deg": 180, "tag": "tm_pocket_east" },
  { "unit": "sarim_rifles", "count": 1, "at": [30.5, 11.5], "facing_deg": 180, "tag": "tm_spotter_west" },
  { "unit": "sarim_rifles", "count": 1, "at": [10.5, 11.5], "facing_deg": 180, "tag": "tm_spotter_narrow" },
  { "unit": "manpad_team", "count": 1, "at": [23.5, 8.5], "facing_deg": 180, "tag": "tm_manpad" },
  { "unit": "rocket_battery", "count": 1, "at": [25.5, 6.5], "facing_deg": 180, "tag": "tm_hvt_battery" },
  { "unit": "sarim_rifles", "count": 1, "at": [4.5, 23.5], "facing_deg": 180, "tag": "tm_relay" }
]
```

### 7.8 `enemy.waves`

Seven rows, in this order (index 4 and 6 carry the `say`; the locale overlay keys on the index). Waves 1, 2, 3 and 5
carry no `say`, by the collision rule in the narrative sheet.

```json
"waves": [
  {
    "at_seconds": 40,
    "to": "saddle_narrow",
    "units": [{ "unit": "sarim_rifles", "count": 1, "from": "sarim_west" }]
  },
  {
    "at_seconds": 0,
    "trigger": "take_pass",
    "to": "pass",
    "units": [
      { "unit": "sarim_rifles", "count": 3, "from": "town_edge" },
      { "unit": "recoilless_team", "count": 1, "from": "town_edge" }
    ]
  },
  {
    "at_seconds": 0,
    "trigger": "take_pass",
    "to": "pass",
    "units": [
      { "unit": "sarim_rifles", "count": 2, "from": "sarim_west" },
      { "unit": "atgm_cell", "count": 1, "from": "sarim_west" },
      { "unit": "manpad_team", "count": 1, "from": "sarim_west" }
    ]
  },
  {
    "at_seconds": 0,
    "trigger": "kill_battery",
    "to": "pass",
    "units": [
      { "unit": "sarim_rifles", "count": 2, "from": "town_edge" },
      { "unit": "atgm_cell", "count": 1, "from": "town_edge" }
    ]
  },
  {
    "at_seconds": 240,
    "to": "pass",
    "say": { "speaker": "idit", "text": "More out of the town edge, and a launcher among them for anything in the air." },
    "units": [
      { "unit": "sarim_rifles", "count": 3, "from": "town_edge" },
      { "unit": "recoilless_team", "count": 1, "from": "town_edge" },
      { "unit": "manpad_team", "count": 1, "from": "town_edge" }
    ]
  },
  {
    "at_seconds": 300,
    "to": "pass",
    "units": [
      { "unit": "sarim_rifles", "count": 2, "from": "sarim_west" },
      { "unit": "recoilless_team", "count": 1, "from": "sarim_west" },
      { "unit": "atgm_cell", "count": 1, "from": "sarim_west" }
    ]
  },
  {
    "at_seconds": 360,
    "to": "pass",
    "say": { "speaker": "idit", "text": "Three more out of the town. I would like to tell you that is the last of it." },
    "units": [{ "unit": "sarim_rifles", "count": 3, "from": "town_edge" }]
  }
]
```

Wave rows with `count` 1 from one marker are separate unit rows, so no row exceeds 3 bodies. Wave 4 totals 5 bodies from `town_edge` across three rows, and wave 1 totals 4 across two. The design measured
this, and the spawn limit is per unit row.

### 7.9 `triggers`

Unchanged. Pinned by `tools/src/yanshuf_tel_marum_3.test.ts`.

```json
"triggers": [
  {
    "id": "the_yanshuf_comes_up",
    "label": "Yanshuf comes up to the start line",
    "on": { "kind": "timer_s", "value": 45 },
    "do": { "kind": "reinforce", "units": [{ "unit": "heli_yanshuf", "count": 1, "marker": "start_line" }] }
  }
]
```

### 7.10 `civilians`, `structures`

`civilians` unchanged. No `structures` block.

## 8. Verification done and left to do

Done: every field name in section 7 checked against the schema; every `from` and `to` is a marker on the map; every unit id
is one the shipped mission or the design already fields; entity count 7 + 3 + 7 + 23 = 40, plus wave 0's 1 = 41, under the 160
budget.

One correction to the design for mission-author to be aware of: the design counts 23 wave bodies *excluding* wave 0, and
waves 1 to 6 sum to 23 (4+4+3+5+4+3). Wave 0 adds 1, so 24 in `enemy.waves`. The authored
count is therefore 41, not 40. Still far inside the budget. No number changes.

To do (mission-author): assemble in a scratch file, run `pnpm validate:data`, `pnpm locales:en -- --write` (after the
waves are in final order), `walk_placements.ts`, `walk_mission.ts`; update `data/accounts/credit_bounds.json` (force 12 to
7). playtest: both arms, plus the N-1 "buy a Lavi" arm.
