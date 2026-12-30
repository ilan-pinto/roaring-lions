# Surrender and prisoners: the half of Breaking that is not built (GH-2794, part of GH-18)

Status: **PROPOSED, design only.** No code, data, tuning, copy or art is changed by this document.
Issue: GH-2794. Parent: GH-18 (GDD §5.5a). Builds on: the wounded-and-rescue design
(`2026-10-22-wounded-rescue-design.md`, GH-707), whose §6 names prisoners as "a follow-up on the same
admission path".
Date: 2026-12-20. Read against `origin/dev` at `4e2af4fed`. Domain skill: `infantry-movement`.
Tags: **read** means read from the code or data today, with its file and line. **measured** means run
through the real `pnpm playtest` harness (section 4). **proposed** means a number or rule this document
suggests and the lead has not ruled on.

---

## 0. The answer in brief

- **What exists (read).** A soft unit pinned for 200 ticks routs. A routed unit runs 6 tiles at half
  speed. It is still pinned, so it does not fire. It rallies the tick its suppression falls below 0.45,
  which is 2.9 s (from the pin level) to 9.9 s (from the 2.0 cap) after the fire stops. Nothing in the
  sim, data or app knows the word surrender or prisoner.
- **What happens today (measured).** The 48 campaign missions' winning plans saw **146 enemy foot routs**:
  - 107 (73%) rallied and came back into the fight;
  - 36 (25%) died while routed;
  - the player's ground units came within 2 tiles of only 18 of them (12%), and within 4 tiles of 39 (27%).
- **The rule (proposed).** A routed enemy foot unit surrenders when a KDF foot unit reaches it while no
  hostile fire has landed on it for 2 s:
  - it surrenders at once within **2 tiles**;
  - within **4 tiles**, it surrenders instead of rallying.
  Hold fire and close in: a plain move does both, because infantry on a plain move withholds its trigger.
- **A prisoner (proposed)** is the same entity, with a new `prisoner` column set. It is out of the fight:
  - it never fires, is never picked by an automatic target scan, takes no orders and never rallies;
  - it holds no ground, contests no zone or camp, and pays or blocks no income.
  - A KDF foot unit that stays within 2 tiles of it for 10 s sends it to the rear: the entity leaves the
    board under the new flag `rearSent`, which is distinct from `removed` and from a death.
- **Conduct (proposed).**
  - **+2 per prisoner**, sharing the existing +10-a-mission cap with wounded rescues.
  - **−5 for killing a prisoner with aimed player fire.** Splash stays free, as the lead ruled for the
    wounded.
  - Killing a routed man stays at 0, so nothing changes for a player who keeps shooting.
- **Why restraint wins mechanically**, not just on Conduct (section 5): a prisoner is out of the fight
  for good, while three routed men in four rally today. The Conduct line adds up to +10, a star on a tight
  mission. Taking a prisoner and then shooting him costs 5 points against simply taking him, enough to
  cost Mina Sahil II's scripted plan its ★★.
- **Ledger (proposed).** A new key, `prisoners.taken`, per mission and best-of, in the shape of
  `civ.hostages_recovered`. Every campaign mission lists it in `ledger.produces`.
- **Switch and versus (proposed).** A `MissionContext.surrender` flag that only the campaign's mission
  start and its harnesses set. Every versus room (Skirmish included) builds its runtime without it, so
  nothing folds and every versus pin stays still.
- **The build is four slices** (section 9):
  1. the R4 engine, off; it moves only the snapshot format pin;
  2. the R4 switch-on in the campaign, with Conduct, objectives and ledger;
  3. the R1 words and UI, with its R2 renderer half;
  4. optionally, an R6 clip.
- **The lead decides eight questions** (section 11), each with a recommendation and a default.

---

## 1. What the sim does today (read)

### 1.1 Rout and rally

| Fact | Where |
|---|---|
| `ROUT_AFTER_TICKS = 200` (10 s): soft units pinned continuously this long rout (GDD 5.5a) | `packages/sim/src/tuning.ts:299` |
| `ROUT_SPEED_SHIFT = 1` (half speed) and `ROUT_DISTANCE` 6 tiles from the nearest known threat | `tuning.ts:301-302` |
| "Soft" is front armour under 30 mm (`SOFT_ARMOR_LIMIT`), so **soft vehicles rout too** (a technical is soft) | `sim.ts:1081`, `tuning.ts:106` |
| The rout fires in `stepUpkeep` when `pinnedTicks` reaches 200 on a soft unit that is not mobility-killed. It sets `routed`, calls `fmForget` and `startRout`, and emits `routed` | `sim.ts:14577-14591` |
| `startRout` drops the focus and the fire order, then flees away from the nearest suspected enemy, else from the last hostile suppression source (`suppFrom*`), else holds | `sim.ts:8923` |
| **Rally:** on the tick `pinned` clears (suppression < `UNPIN_AT`), a routed unit rallies where it stands, with `moving` 0 and no order back, and emits `rallied` | `sim.ts:14563-14573` |
| **Why a routed unit does not fire:** it is still pinned, and `stepCombat` skips a pinned unit outright. Separately, `canFocus` refuses a routed SHOOTER | `sim.ts:9052-9057`, `13604` |
| Suppression decays at λ = 0.15/s (`SUPP_DECAY` 0.99253 a tick). It pins at 0.70, unpins at 0.45, and is capped at 2.0 (`SUPP_CAP`). So with no fire a routed unit rallies between **2.9 s** (ln(0.70/0.45)/0.15) and **9.9 s** (ln(2.0/0.45)/0.15) | `tuning.ts:164-167` |
| A routed unit runs upright (`brace`) at half speed. It is refused by the garrison, board, air-load and tunnel orders, the medic's rescue and tend gates, and construct-taking | `sim.ts:9262-9270`, `13770`, `12395`, `12577`, `12116`, `7808`, `10799`, `10921`, `4088` |
| Hostile suppression records its SOURCE in `applySuppression`. Nothing records WHEN hostile fire last landed. `lastDamagedTick` records damage from any source and misses a round that only suppresses | `sim.ts:11217-11245`, `9585` |

The player's words for this are already in `en.json`: "broken" (`alert.broken`, line 2119, which names
OWN units only, `alerts.ts:858`) and the HUD strip "{n} broken" with its tip "Broken: routed, and taking
no orders ... They rally once the fire lifts" (lines 1507 and 1514).

### 1.2 Conduct (the ROE score) and the grade

| Fact | Where |
|---|---|
| Conduct starts at 100. `stepRoe`'s `deduct` subtracts, floors at 0, emits `roe`, and latches a defeat below `roe.fail_below` | `packages/sim/src/mission.ts:4352-4368` |
| `credit` adds, capped at `CONDUCT_GAIN_CAP` (10) a mission and at 100 in total, and emits `roeGain` | `mission.ts:4369-4380`, `tuning.ts:597` |
| **The GH-707 precedent.** A player round aimed at an enemy who is already down is remembered (`aimedAtWounded`). A man who went down in the same tick is excluded. If he then dies by player fire, not by bleeding, it costs `CONDUCT_KILL_WOUNDED_ENEMY` (3). Splash that kills a wounded man is collateral and costs nothing (the lead, 22 Oct) | `mission.ts:4387-4397`, `4418-4427`, `tuning.ts:599` |
| Rescuing an enemy wounded gives +2 (`CONDUCT_GAIN_ENEMY`); a civilian gives +3. Once per man (`roeGainJudged`) | `mission.ts:4428-4434`, `tuning.ts:593-595` |
| **The grade.** ★ is a victory. ★★ also needs Conduct at or above `fail_below + 20`, or 70 where the mission declares no floor. ★★★ also needs every `carries` secondary. Conduct is a threshold, never summed into a score | `packages/sim/src/grade.ts:1-43` |
| Shipped floors: `fail_below` 40 on 7 missions, 45 on 6, 50 on 2, 55 on 11; none on the other 23 | `data/missions/*.json` (read) |
| The app reads reasons by their exact strings: `classifyReason` for the debrief invoice and `conductGainKey` for the feed | `packages/app/src/ui/conduct-invoice.ts:53-69`, `ui/alerts.ts:250-254` |
| Versus: Conduct is the KDF seat's, report-only, and never shown to Sarim (LD7, `showsConduct`) | `packages/app/src/net/room-economy.ts:85-88` |

### 1.3 Who counts a living enemy today (read)

- **`destroy_all`**: every `enemyIds` entry `alive` 0 (`mission.ts:5277`).
- **`eliminate_hvt`**: "eliminated means KILLED": `alive` 0 and not `removed`. An escape fails it
  (`mission.ts:5348-5362`). The storyline's villains are "captured or killed at its end"
  (`docs/campaign/README.md`, the narrative surface contract), and the engine has no capture.
- **`casualties_pct`** (24 shipped triggers): counts `alive` 0 and not `removed` (`mission.ts:4896-4908`).
- **Hold and capture contest**: `contestedIn` and `enemyNear`. Both skip a wounded man through
  `Sim.isDown` (`mission.ts:4613-4645`; `isDown`, `sim.ts:3851`).
- **Income zones and production lines**: `zoneState` and `lineContested`, through the runtime's `HoldView`,
  whose `isDown` hook is `sim.isDown` (`income.ts:43-61` and `:135`, `production.ts:87`, `mission.ts:1492`).
- **Abductions**: the leader pick and `escortIds` skip `isDown` (`mission.ts:5076`, `:5151`). The abduct
  trigger already owns the word `captives`, for civilians (`mission.ts:451-454`), so this design's column
  is named `prisoner`.
- **Zone entry triggers**: `livingIn` and `groupIn` (`zone_entered`, `group_in_zone`,
  `mission.ts:4910-4919`).
- **The ledger**: a key is written only if the mission lists it in `ledger.produces`
  (`mission.ts:5598-5611`). `@lions/economy`'s `ledger-shape.ts` holds a rule per key (`RULES`, line 87).
- **Every versus room builds a `MissionRuntime`**: the economy, works-only and goals-only builders
  (`packages/app/src/net/match-world.ts:324`, `:379`, `:418`). So does Skirmish, and so does free
  play's field works (`main.ts:5157-5164`, through `startMission`). "The runtime is on" therefore cannot
  be the switch.

---

## 2. The rule: when a routed unit surrenders (proposed)

### 2.1 Who can surrender

A unit `i` can surrender iff **all** of these hold:

- `side[i] === 1`: the enemy. KDF never surrenders (Q1).
- `routed[i] === 1`.
- It is a foot unit: `!wheeled && !isAir`. Soft vehicles rout, but surrender is the GDD's infantry
  equivalent of the vehicle component table.
- It is not a swarm (one already cannot be pinned), not role `wounded` (the wounded have their own
  path), not garrisoned, not carried, not in a tunnel, not already a `prisoner`, and not exempt (Q4's
  default).

Census (measured, section 4): of the 767 routs in all 211 playtest runs, 732 were foot. So the foot
filter leaves almost every rout in.

### 2.2 The trigger: "approached rather than fired on"

Two new per-entity facts are needed:

- **`lastHostileTick[i]`**: the tick hostile fire last LANDED on `i`.
  - It is written in `applySuppression`'s hostile branch (`srcSide >= 0 && srcSide !== side[target]`)
    and in `applyDamage` when the shooter is hostile. Splash counts: a round that lands close is fire.
  - It is written **only while `surrenderLive`** (3.1), so a world with surrender off keeps today's
    bytes.
  - `enableSurrender()` fills it with the sentinel `-SURRENDER_QUIET_TICKS`, so a unit nobody has shot
    at reads as quiet.
  - `lastDamagedTick` is not reused: it counts damage from any side, and misses fire that only
    suppresses.
- **A captor scan**: the nearest side-0 unit `j` that is foot (`!wheeled && !isAir`), alive, not routed,
  not pinned, not a prisoner, not carried, not garrisoned and not in a tunnel, **with side 0 holding `i`
  IDENTIFIED** (`contact >= IDENTIFIED_AT`). Ties go to the lower id. A tank cannot take a prisoner;
  a man on foot can.

The quiet condition is `tick - lastHostileTick[i] >= SURRENDER_QUIET_TICKS` (40, 2 s). With quiet true,
there are two ways in:

| Rule | Condition | Effect |
|---|---|---|
| **Close** | `j` within `SURRENDER_REACH` (2 tiles) | surrender this tick |
| **Rally pre-empt** | the rally branch at `sim.ts:14567` is about to run, and `j` is within `SURRENDER_RALLY_REACH` (4 tiles) | surrender instead of rally |

**Why two rules, not one: the race.**
- A fleeing rifle team runs at about 0.45 tiles/s (half speed) and a KDF squad at about 0.9, so the
  squad gains 0.45 tiles/s. Closing from 4 tiles to 2 takes about **4.4 s**.
- The broken unit rallies 2.9 to 9.9 s after the last round lands (1.1).
- Without the pre-empt, hold fire and approach would often lose to the rally, and the rule would teach
  the opposite lesson. With it, getting within 4 tiles by the rally tick is enough.

**One honest edge.** A unit broken by LIGHT fire sits just above 0.45 and can rally less than 2 s after
the last round, before the quiet clock matures. That unit rallies as today. Fire too light to hold a
man down did not break him for long, and the rule does not pretend otherwise.

**Scale (infantry-movement skill).** 2 tiles is 6 m, inside the urban 3-5 m man-to-man spacing band
and well inside voice range. 4 tiles (12 m) is within the 35 m of most urban engagements. Real
doctrine has no surrender distance; these numbers are chosen so the act reads at play zoom.

**No dice.** Surrender is a rule, not a roll. A per-entity draw would be legal (invariant 3), but a
player learning restraint must see the same cause give the same result.

**How a player does it.** Nothing new is needed in the input.
- Infantry that halts to fire withholds the trigger while it is not kneeling (`holdFire`,
  `sim.ts:9090`), and a plain move stays upright ("a plain move runs through, holding its fire",
  `sim.ts:9282`).
- Attack-move keeps firing at the broken unit and keeps it from surrendering.
- A squad that ARRIVES short of the broken men kneels and fires again at anything it sees. So the move
  is sent onto the broken men themselves, and the surrender lands during it.

The decision is real: stop every unit that can see the broken men from firing, including a tank's
machine gun at range, and send men forward on foot.

### 2.3 What surrender does in the sim (proposed)

On surrender, in `stepUpkeep`, ahead of the rally branch, so the pre-empt reads the same tick:

- `prisoner[i] = 1`, `routed[i] = 0`, `pinnedTicks[i] = 0`;
- `moving` 0, `fieldRef` -1, `attackMove` 0, `sweepOrder` 0, `engaging` 0, `focusTarget` -1, `stance` 0;
- `fmForget(i)` if `fmLive`;
- `prisonerBy[i] = j`, `prisonerGuard[i] = 0`;
- emit `{ kind: 'surrendered', tick, entity: i, by: j }`.

`pinned` and `suppression` are left to decay as today. `applySuppression` returns early for a prisoner,
so they never rise again, and every reader in 3.2 tests `prisoner` itself, so nothing depends on the
unit staying pinned.

---

## 3. What a prisoner is in sim state (proposed)

### 3.1 New columns (struct-of-arrays, sized like `routed`)

| Column | Type | Meaning | Hashed |
|---|---|---|---|
| `prisoner` | `Uint8Array` | 0 none, 1 a prisoner on the board | behind `surrenderLive` |
| `rearSent` | `Uint8Array` | 1 once sent to the rear: `alive` 0, distinct from `removed` and from a death | behind `surrenderLive` |
| `prisonerBy` | `Int32Array` | the KDF unit that took him, -1 none (for the event's `by`) | behind `surrenderLive` |
| `prisonerGuard` | `Int32Array` | ticks a guard has stood within reach | behind `surrenderLive` |
| `lastHostileTick` | `Int32Array` | 2.2's quiet clock | behind `surrenderLive` |
| `surrenderExempt` | `Uint8Array` | 1 for a unit that never surrenders (Q4's default) | behind `surrenderLive` |

**The deferred fold** follows the `woundLive` / `fmLive` / `airLive` pattern (`sim.ts:2031`, `2149`,
`1985`).
- `surrenderLive` is set only by `Sim.enableSurrender()`. On the first `hash()` after it, a marker and
  the columns fold in, as the wound fold does (`sim.ts:14921-14930`).
- That is UNCONDITIONAL: any world that calls `enableSurrender()` changes its `sim.hash()` from then on,
  whether or not anyone surrenders.
- A plain `Sim` never sets the flag: every golden replay, the §5.7 backtest, and every versus room
  (section 7). So its bytes and its hash are today's.

**The snapshot.** Every column goes into `snapshot-schema.ts`, so a save taken with a prisoner on the
board restores him. Its rows are unconditional, so **B1 moves the snapshot format pin**
(`snapshot-witness.test.ts:417`: "moves ONLY in a commit that changes the format or the set of `state`
rows"). That is deliberate and stated in B1's commit. It is the only pin B1 moves.

### 3.2 Every reader that must learn `prisoner` (named, so none is missed)

**One predicate.** A new public `Sim.outOfFight(i)` returns `isDown(i) || prisoner[i] === 1`. It
replaces `isDown` wherever the question is "does this man hold or contest anything". `isDown` itself
keeps its meaning, so the wounded Conduct path (`mission.ts:3277`, `4394`) is unchanged.

| Reader | Rule for a prisoner | Where today |
|---|---|---|
| `stepCombat` | **skip, explicitly**: the pinned skip is not enough, because a prisoner's suppression decays and he unpins | `sim.ts:9052-9057` |
| `selectTarget`'s automatic scan, both sides | skip, **in the scan loop only**. Not in `engageable` or `focusStillTargetable`, where the wounded skip lives: that would block aimed fire too, and section 5 prices aimed fire rather than forbidding it | `sim.ts:8550`, `13625` |
| `canFocus` (an explicit attack order) | **allowed** for side 0: the act stays possible, and section 5 prices it | `sim.ts:13602`, `7062` |
| Kamikaze and loitering-munition target scan | skip: no drone dives on prisoners | `sim.ts:12290-12310` |
| `gateNear` (a gate opens for a unit near it) | skip, beside its `horsDeCombat` skip | `sim.ts:3507-3516` |
| `applySuppression` | return early: a prisoner cannot be pinned or routed again | `sim.ts:11217` |
| Rally branch | not reached (`routed` is 0 after surrender) | `sim.ts:14567` |
| Every site that refuses a ROUTED unit (`routed[i] === 1`) | also refuses a prisoner | `applyMove` `5798` and `6017`, `stepPatrolStance` `4881`, `stepTunnelEntry` `7884`, `applyEnterTunnel` `7808`, `airLoadOrder` `12116`, `canGarrisonOrder` `12395`, `canBoardOrder` `12577`, `rescueGate` `10799`, `tendGate` `10921`, `canTakeConstruct` `4088`, `stepFocus` `13301`, `stepSweep` `13470`, `sepMoves` `14104` |
| `applyCommands`, side 1 (trigger `commit`, waves, production rally, formation calls) | refused through the `applyMove` gates above | `sim.ts:5798`, `6017` |
| Detection | a prisoner spots nothing for side 1 | the detection grid |
| Splash and strays | **still hit him**: collateral, as for the wounded | `applyDamage` |
| Hold and capture contest (`contestedIn`, `enemyNear`) | via `outOfFight` | `mission.ts:4613-4645` |
| Income zones and production lines (`HoldView.isDown`) | the hook becomes `sim.outOfFight` | `mission.ts:1492`, `income.ts:55`, `:135`, `production.ts:87` |
| Abduction leader pick and `escortIds` | via `outOfFight`: a prisoner never leads or escorts, so an abduction never freezes on him | `mission.ts:5076`, `5151` |
| `livingIn`, `groupIn` (zone entry triggers) | skip a prisoner | `mission.ts:4910-4919` |

B1 is built by reading every `routed[` site in `sim.ts` and deciding each one against this table. A site
found that the table lacks is added in the PR, with its reason.

### 3.3 Sent to the rear

- Each tick a prisoner has a side-0 guard within `PRISONER_GUARD_REACH` (2 tiles), `prisonerGuard`
  increments. The guard's eligibility is the captor scan's (2.2).
- With no guard in reach the count holds; it does not reset, so a guard who steps away to fight loses
  nothing.
- At `PRISONER_PROCESS_TICKS` (200, 10 s), the prisoner leaves the board through the same cleanup
  `removeFromPlay` runs (`sim.ts:4733`): seat, slot and tunnel released, `forgetWounded`, `fmForget`.
  That cleanup is factored into one private method both callers share. The flag set is `rearSent` 1
  instead of `removed` 1, then `prisoner` 0, and the event `{ kind: 'prisonerTaken', tick, entity, by: guard }`
  is emitted.

This is the wounded design's "walks back abstractly": no escort entity and no path.

A prisoner nobody guards stays kneeling where he gave up until the mission ends, out of the fight. He
never re-arms and is never freed in this build; freeing by his own side is a possible later slice, not
proposed.

### 3.4 Determinism and cost

- Integer and Q16.16 only: `distSqFx` against Q16.16 squared reaches. No `Math.*`.
- No RNG draw anywhere.
- The captor scan runs only for units with `routed` 1, and the guard scan only for units with `prisoner`
  1: O((routed + prisoners) × N) a tick. The census's busiest winning plan had 24 routs over a whole
  mission, so the per-tick count is a handful.
- If a later census shows otherwise, the scan reads the detection bucket grid (`detection-grid.ts`).
  That is a perf-analyst follow-up, not B1.

---

## 4. How the numbers were measured

**The instrument (measured).** A scratch tap on `pnpm playtest`. It used `tapMissionEvents` from
`tools/src/backtest/playtest-run.ts`, was never committed, and ran on `origin/dev` `4e2af4fed` on
2026-12-20. On every tick of every run it read `sim.state.routed`, `alive`, `side` and the positions,
and counted for each side-1 unit:
- a rout;
- a rally;
- a death while routed (the killer is not separated);
- whether any side-0 soft ground unit came within 2 and within 4 tiles during the rout.

Foot means `!wheeled && !isAir`. The "within reach" counts use any KDF soft ground unit, which is a
little wider than the rule's foot-only captor. The tap only reads state; all 211 runs ran to their end.

**What it cannot tell.** The plans are scripted, with perfect information, and they attack-move. A real
player's Conduct and approach distances are not measured, as CLAUDE.md says of durations.

| Read (one winning plan per mission, the first victory the harness logs) | Value |
|---|---|
| Missions | 48 (all won by their plan) |
| Enemy foot units fielded | 936 |
| Enemy foot routs | **146** |
| ... rallied | **107 (73%)** |
| ... died while routed | 36 (25%) |
| ... still routed at the end | 3 |
| ... a KDF soft ground unit within 2 tiles at some point | 18 (12%) |
| ... within 4 tiles | 39 (27%) |
| Routs per mission, sorted | fourteen 0s, nine 1s, six 2s, four 3s, two 4s, five 5s, three 6s, one each of 7, 8, 11, 12 and 24 (median 2) |
| Missions with ≥1 / ≥3 / ≥5 routs | 34 / 19 / 13 |
| All 211 runs (every variant and probe) | 732 foot routs, 492 rallied, 184 died routed. KDF units routed 467 times |

**Tightest ★★ margins among the winning plans (measured; Conduct minus `fail_below + 20`):**

| Mission | Conduct | ★★ floor | Margin | Foot routs |
|---|---|---|---|---|
| `mina_sahil_2_clearance` | 70 | 70 | **0** | 4 |
| `jurf_nadi_2_foothold` | 80 | 75 | 5 | 1 |
| `bir_tarsha_2_foothold` | 89 | 75 | 14 | 6 |
| `ein_qasab_3_buildup` | 75 | 60 | 15 | 0 |

Every other plan's margin is 20 or more.

---

## 5. Why restraint is the mechanically better play (proposed numbers against the bands)

### 5.1 One broken enemy unit, four choices

| Choice | Out of the fight? | Conduct | What it costs the player |
|---|---|---|---|
| Keep shooting it | yes, if it dies (25% today) | 0 | ammunition, and fire not spent elsewhere |
| Leave it | **no: 73% rally today**, with no order and back in the fight | 0 | it fights again |
| **Hold fire and close to 2 tiles (4 at the rally)** | **yes, permanently** | **+2** (within the shared +10 cap) | 2 s of held fire and a foot unit moved up. A routed unit does not shoot, so the exposure is to its friends, not to it |
| Take it, then shoot it with aimed fire | yes | +2 − 5 = **−3** | 5 points against taking it cleanly; 3 against never having taken it |

So the prisoner path **dominates on the tactical axis alone**: it turns the 73% that would come back
into a permanent removal, and it costs no ammunition. The Conduct line is the second reward, not the
only one, which is what GDD §5.5a asks for ("mechanically superior, not sentimental").

### 5.2 Against the Conduct bands (the grade)

- **The ceiling of the reward.** At +2 each, five prisoners reach the +10 mission cap. 13 of 48 winning
  plans route five or more enemy foot units, so they could fill it; 34 of 48 have at least one (+2).
  The median plan has two routs (+4).
- **The star a prisoner can buy.**
  - Mina Sahil II's plan ends at exactly its ★★ floor (70, margin 0). Any single deduction on a real
    player's run costs the star.
  - Its four routs, taken prisoner, would add +8 (78): a mistake like one stray civilian casualty (−8)
    is then absorbed.
  - Jurf Nadi II's one rout taken adds +2 (82, margin 7).
- **The star a shot prisoner costs.**
  - At Mina Sahil II, taking one prisoner and then killing him with aimed fire takes the plan from 70 to
    67 (+2 − 5). That is ★ instead of ★★.
  - Doing the same at Jurf Nadi II takes it from 80 to 77, which keeps ★★ by 2.
  - The penalty grades restraint; it is not a trap. On every mission it takes several prisoners killed
    before Conduct nears a `fail_below` defeat line. On a 55-floor mission starting at 100 with
    nothing else lost, it takes twelve (the credit capped at +10, then 12 × −5 = −60, ending at 50) to
    fall below it.
- **Why −5 and not −3** (the wounded number). A prisoner was taken by the player's own men and stood
  unarmed in front of them; a wounded man might have been shot in the confusion of a firefight. The
  act is more deliberate, so it is priced above the wounded and below a civilian casualty (8). (Q3)
- **Why the cap is shared.** The grade comment says it plainly: "summing [Conduct] into a score would
  turn restraint into points". One +10 restraint budget a mission, for rescues and prisoners alike,
  keeps Conduct a threshold. (Q3)
- **Why killing a routed (not yet surrendered) man stays free.** He is still a combatant running for
  cover, and charging it would punish ordinary fire superiority. The incentive is the prisoner credit
  and the rally he never gets.

### 5.3 What does not change

- A player who never holds fire plays exactly as today: no new penalty reaches him.
- Kills still score nothing.
- No brigade credit is paid for prisoners: `creditsFor` is untouched, and credits pay only for
  improvement within the campaign.

---

## 6. Mission, ledger and data changes (proposed)

### 6.1 The switch, and `MissionRuntime` (`packages/sim/src/mission.ts`)

**The switch.** `MissionContext` gains `surrender?: true`. The runtime calls `sim.enableSurrender()` at
construction **iff** it is set.

| Sets it | Never sets it |
|---|---|
| The app's campaign mission start (`packages/app/src/mission-start.ts`), for every campaign mission, the tutorial included | `buildMatchWorld`'s three builders (`match-world.ts:324`, `:379`, `:418`): every versus room and Skirmish |
| The playtest run path (`tools/src/backtest/playtest-run.ts`) | free play's field-works runtime (`sandbox-works.ts`, `main.ts:5157-5164`) |
| `tools/src/mission-harness.ts` | `deploy-select.ts`, `walk_world.ts`, the perf tools (`income-cost.ts`, `crowd-tick-budget.ts`) |

- **Free play** fights the computer but has no Conduct. Its boot calls `sim.enableSurrender()` directly
  (B2), so the rule plays the same wherever the player meets the computer outside versus. There is no
  credit there.
- **No mission JSON field** (Q2).

**`stepRoe`:**
- `surrendered` with a side-0 `by` → `credit(CONDUCT_GAIN_PRISONER, 'prisoner taken')`, once per entity,
  through the same `roeGainJudged` set.
- A side-0 `fire` event whose target is a prisoner → add to a new `aimedAtPrisoner` set (the
  `aimedAtWounded` pattern, `mission.ts:4387-4397`).
  - It excludes a target whose `surrendered` event is in the SAME tick's events, as `woundedDown` is
    excluded there.
  - A round fired before the surrender and landing after it was aimed at a combatant, and is not in
    the set.
- `destroyed` of an entity in that set, with a side-0 `by` → `deduct(CONDUCT_KILL_PRISONER, 'prisoner killed')`.
  Splash deaths are not in the set and cost nothing.

**Objectives and triggers:**
- **`destroy_all`**: a prisoner or a `rearSent` enemy counts as done (`mission.ts:5277`).
- **`eliminate_hvt`**: per Q4. The recommendation: `rearSent` completes it, and `removed` still fails it
  (`mission.ts:5348`).
  - Under Q4's default, the runtime calls `sim.exemptFromSurrender(id)` for every id an `eliminate_hvt`
    names at spawn (the `surrenderExempt` column). The sim knows no tags; the runtime does.
- **`casualties_pct`**: a prisoner or a `rearSent` enemy counts as a casualty. A prisoner is a loss to
  the enemy; that is how armies count (`mission.ts:4896`).
- **Hold, capture, income, production, abduction, zone entry**: through `outOfFight` and the skips in
  3.2.

**Ledger:**
- At mission end, next to `roe.mission_ratings`, the runtime writes
  `'prisoners.taken'?: Record<string, number>`. It counts prisoners plus `rearSent` enemies and is
  best-of (max) by mission id, so a replay never double-counts, exactly like `civ.hostages_recovered`
  (`mission.ts:221`).
- The write happens only for a mission whose `ledger.produces` lists the key (`mission.ts:5598-5611`),
  so B2 adds `prisoners.taken` to every campaign mission's `produces` (section 6.2).
- It is read by the debrief, and by the campaign board only if a later design wants it. A later mission
  may `require` it like any ledger key; nothing does yet.

**Untouched:** credits, roster and unlocks.

### 6.2 Data

**Tuning** (`packages/sim/src/tuning.ts`, a new "surrender and prisoners" block next to the wounded
one), all proposed:

| Constant | Value | Real-world anchor | Game anchor |
|---|---|---|---|
| `SURRENDER_REACH_SQ` | 262144 (2 tiles) | 6 m: voice range, inside urban spacing | `MEDIC_TREAT_REACH_SQ`, the same reach |
| `SURRENDER_RALLY_REACH_SQ` | 1048576 (4 tiles) | 12 m | closes the rally race (2.2) |
| `SURRENDER_QUIET_TICKS` | 40 (2 s) | a check-fire order carried down a squad | `BOUND_FIRE_TICKS` scale |
| `PRISONER_GUARD_REACH_SQ` | 262144 (2 tiles) | | as above |
| `PRISONER_PROCESS_TICKS` | 200 (10 s) | searching and binding a few men | `ROUT_AFTER_TICKS`, `REGEN_DELAY_TICKS` |
| `CONDUCT_GAIN_PRISONER` | 2 | | `CONDUCT_GAIN_ENEMY` |
| `CONDUCT_KILL_PRISONER` | 5 | | between 3 (wounded) and 8 (civilian) |

**Mission JSON:** `prisoners.taken` appended to `ledger.produces` on every campaign mission. That is a
data change across `data/missions/*.json`; `validate:data` checks it.

**`@lions/economy`:** a `RULES` entry for the key in `packages/economy/src/ledger-shape.ts` (line 87):
a record of non-negative integers, by mission id.

**Unit JSON and schemas:** no new field. Every enemy foot unit can surrender; section 11 offers an
opt-out only if the lead wants one (Q1). The ledger type is open (`[key: string]: unknown`) and gains
the documented property.

---

## 7. Versus rooms

- **Off in every versus room, Skirmish included** (Q6).
  - All three of `buildMatchWorld`'s builders construct a `MissionRuntime`, but none sets
    `MissionContext.surrender` (6.1). So `enableSurrender()` is never called, `surrenderLive` stays
    false, nothing folds, and the versus pins, room hashes and the S4 gate do not move.
  - B2 carries a test that proves this for each builder (M5).
- **Why off.**
  - In versus a surrender takes a HUMAN's unit off the board without a kill, which is a balance change
    judged by the S4 gate, not by this design.
  - Conduct there is report-only and the KDF seat's alone (LD7). So the incentive half of the rule would
    reach one seat and not the other.
  - A Sarim seat's men surrendering to a KDF seat, with nothing in return for Sarim, is a fairness
    question for the lead.
- **Later**, if the lead wants it: a room flag `surrender?: true`, admitted by `validateConfig` in the
  pattern of `fieldWorks` (`packages/net/src/config.ts:273-290`) and passed into the builders' context.
  It would be judged by `pnpm s4:gate` on unused seeds for every map it opens, and would be its own
  design.

---

## 8. Presentation and words (no world status marks)

The lead's standing rule is "no status marks in the world". So a prisoner reads through **pose, card,
feed and debrief**, never a floating icon.

### 8.1 Pose (`packages/render`, B3b)

- **Proposed:** a new `surrender` clip: kneeling, weapon on the ground, hands on the head. It is a
  presentation-class (P) change in `infantry-movement` terms.
  - It is authored in `rig.py` tables and runs the motion, gait and ground passes like every clip.
  - It goes on every Sarim foot team (`atgm_cell`, `charge_squad`, `digger_crew`, `manpad_team`,
    `militia_cell`, `mortar_crew`, `recoilless_team`, `rpg_team`, `sarim_rifles`).
  - The lead approves the motion numbers and a close-up before any render.
- **Until the clip exists** (Q7 default): the prisoner holds the existing kneeling `pinned` huddle, whose
  pose the lead ruled on 7 Oct.
  - The renderer chooses it from `state.prisoner`, not from `pinned`, so the pose stays after the
    prisoner's suppression decays and he unpins.
- When he is sent to the rear (`prisonerTaken`), the figures fade out, not the death topple: he did not die.
  - As built (B3b, GH-2816): the renderer reads the persistent columns, `state.prisoner` and `state.rearSent`,
    not the events, as it reads `removed`. So no event latch is needed and a fogged frame cannot miss it.
  - The fade is the evacuation fade (`beginMeshEvac`, 0.8 s to nothing), not a `remove` trigger's instant
    vanish. The send-to-rear happens beside the player's own guard, where a vanish would read as a bug.
  - A squad's figure players keep running through the fade, so every man stays in the huddle. Stopping them, as
    a death does, restores the rig's standing rest pose.

### 8.2 UI (`packages/app`, B3a)

- **The enemy unit card / hover card:** state "Prisoner". The HUD strip is the player's own selection,
  so it never shows a prisoner and gains no row.
- **The feed:** a "surrendered" line and a Conduct gain line.
- **The debrief:**
  - a "prisoners taken" count;
  - the invoice's new cause, "Prisoner killed" (`classifyReason` and the `ConductCause` union).
- **The minimap:** a prisoner is drawn in the neutral style, not as an enemy dot. The minimap is UI,
  not the world.
- **No voice line** in this build. Audio is the lead's budget.

### 8.3 Strings through `t()` (proposed copy, HOLD FOR LEAD)

Each key is new unless marked:

| Key | English |
|---|---|
| `alert.surrendered` | `<b>surrendered</b> — {unit}{more, plural, =0 {} other { and # more}}{where, select, yes { · {place}} other {}}`. `{unit}` is the enemy unit type's catalogue label (enemies have no names); the line groups one tick's surrenders like `alert.broken` |
| `alert.conductGain.prisoner` | `<b>Prisoner taken +{gain}</b> · Conduct {score}` |
| `conduct.cause.prisonerKilled` | `Prisoner killed` |
| `unit.state.prisoner` | `Prisoner` |
| `unit.state.prisoner.tip` | `Gave up when your men reached them with their fire held. Out of the fight. Shooting one costs Conduct.` |
| `hud.strip.broken.tip` (**changed**) | `Broken — routed, and taking no orders. They run from the fire, or hold where they stand when they cannot tell where it comes from. They rally once the fire lifts, unless your men reach them first with their fire held: then they give up.` |
| `debrief.prisonersTaken` | `{count, plural, one {# prisoner taken} other {# prisoners taken}}` |

**Wording rules held:**
- "broken", "surrendered" and "prisoner" are the player's words. "routed" already appears in the
  shipped "Broken" tip and stays there. The column and flag names (`prisoner` as a column, `rearSent`,
  `surrenderExempt`) and the word "ledger" stay out of every string: `player-wording.test.ts` bans
  `ledger`, and its snake-case guard catches ids.
- Nothing names a people, a faith, a real place or a real legal instrument: Conduct is the fiction's
  word for it (`docs/campaign/README.md`, rule 2).
- Restraint is mechanical: the strings state consequences, not sermons (rule 3).
- `alerts.ts` and `conduct-invoice.ts` match the sim's new reason strings (`'prisoner taken'`,
  `'prisoner killed'`) exactly, as they do today.
- `de`, `fr`, `es-ES` and `ru` get the keys through the usual catalogue step; `LOCALES` ships `en`.

The tutorial's "broken" teaching line (`tutorial.beit_sahwan_0.use_the_ground.teach`) is lead-approved
copy. Teaching surrender in the tutorial is a follow-up for the lead, not part of this build.

---

## 9. The build: four slices

### B1, R4-sim: the engine, off

- **Scope:**
  - the columns (3.1), `enableSurrender()` / `surrenderLive`, `outOfFight`, `exemptFromSurrender`;
  - the rule (2.1-2.3) and the processing (3.3), with the shared cleanup factored out of
    `removeFromPlay`;
  - every sim reader in 3.2;
  - the two `SimEvent` kinds, added to the kind list at `sim.ts:1627`;
  - `snapshot-schema.ts`, and the tuning constants.
- **Moves:** the snapshot format pin only, deliberately, stated in the commit. The golden hash, the
  versus pins, the playtest and §5.7 stay still, because nothing calls `enableSurrender()` and
  `lastHostileTick` is written only while it is live.
- **Gates:**
  - sim-guard review and the lead's sim-guard label;
  - `pnpm test:determinism` passing with the golden hash unchanged;
  - `factory:verify`;
  - the sim tests T1-T11 below.

### B2, R4-sim: switch-on in the campaign, Conduct, objectives, ledger

- **Scope:**
  - `MissionContext.surrender` and its three setters (6.1), the mission readers, and the Conduct pair;
  - the free-play boot's `enableSurrender()` call;
  - `prisoners.taken` in every campaign mission's `produces` and in `ledger-shape.ts`.
- **Moves (each measured and stated in the PR):**
  - **every `sim.hash()` pin of a world whose context sets `surrender`**: the fold's marker is
    unconditional (3.1);
  - the playtest's Conduct, stars and timings, wherever a plan's foot units pass within 4 tiles of a
    quiet rout. 18 to 39 routs in the census are candidates, most under attack-move fire, so the
    expected movement is small but not zero;
  - and, if any shipped-mission replay pins `sim.hash()` through `mission-start`, that pin, with the
    golden-hash rule: moved in the same commit, the reason stated.
- **Unchanged, and B2 must show it:**
  - the plain-`Sim` golden replays;
  - the `MissionRuntime` pins in `determinism.test.ts` that build their context without `surrender`
    (the economy replay `:811`, `FORWARD_LINE_PIN` `:1743`, `VERSUS_WORKS_WORLD_PIN` `:1915`);
  - the §5.7 balance, every versus pin and room hash, and `LADDER_CREDITS`.
- **Gates:** as B1, plus `pnpm playtest` re-pinned with each reason and `validate:data`.
- **Report only:** `pnpm balance` with surrender forced on, to show the size of the effect on the urban
  ratio.

### B3, the words and the screen: B3a R1-app, B3b R2-render

- **B3a:** section 8.2 and 8.3. That is `alerts.ts`, `conduct-invoice.ts`, the unit card, the debrief,
  the minimap, and a release-notes fragment. Copy goes in as "HOLD FOR LEAD: copy" until the lead
  approves 8.3.
- **B3b:** section 8.1's renderer half: the pose choice from `state.prisoner`, and the fade on
  `prisonerTaken`.
- **Ships with B2:** a rule the player cannot read is worse than no rule. The promotion that carries B2
  carries B3a and B3b.

### B4, R6-art (only if Q7 says so)

- **Scope:** the `surrender` clip on the nine Sarim foot teams.
- **Gates:** the lead's motion numbers and a close-up first, then the infantry review,
  `validate:meshes` and `mesh_gait.test.ts`.

### The sim and mission tests

They go in `packages/sim/src/surrender.test.ts`, and the mission ones in `surrender-mission.test.ts`.
Every one is written red first and carries its falsifying one-line mutation in the commit:

| Test | What it pins | The mutation that turns it red |
|---|---|---|
| T1 close surrender | a routed side-1 rifle cell, a side-0 squad on a plain move onto it, no fire for 2 s → `surrendered` within 2 tiles, `prisoner` 1, `by` = the squad | `SURRENDER_REACH_SQ` → 0 |
| T2 fired on | the same, but a side-0 unit keeps firing on it → no surrender, it stays routed or dies | drop the quiet check |
| T3 rally pre-empt | suppression crosses `UNPIN_AT` with a quiet side-0 foot unit at 3 tiles → `surrendered`, no `rallied` | swap the order: rally first |
| T4 not eligible | a technical (wheeled, soft), a swarm, a `wounded`, a garrisoned or carried unit, an exempt id, and a side-0 unit → never surrenders | delete the `wheeled` clause |
| T5 tank cannot take | only a side-0 tank within 2 tiles → no surrender | drop the captor's foot clause |
| T6 hors de combat | the automatic scans of both sides skip a prisoner (the kamikaze scan included); he refuses side-1 commands; side-0 `canFocus` still accepts him | delete the `selectTarget` scan skip |
| T7 never fires | a prisoner whose suppression decays below `UNPIN_AT` (so `pinned` clears) still never fires | delete the `stepCombat` prisoner skip |
| T8 sent to the rear | a guard within 2 tiles for 200 ticks, split across two visits → `prisonerTaken`, `alive` 0, `rearSent` 1, `removed` 0, seat and slot released | reset `prisonerGuard` on leaving |
| T9 off is invisible | a world without `enableSurrender()` that routs units next to quiet KDF infantry → the hash is byte-identical to today's, and no `surrendered` event | fold the columns unconditionally |
| T10 determinism | the T1 world run twice → equal hashes; a snapshot taken with a prisoner restores him | omit `prisoner` from the snapshot |
| T11 quiet sentinel | a unit never shot at reads quiet from tick 0 of `enableSurrender()` | leave `lastHostileTick` at 0 |
| M1 credit | `surrendered` → `roeGain` +2; the cap is shared with rescues (five rescues and one prisoner → +10 total) | a separate counter for prisoners |
| M2 penalty | aimed side-0 fire kills a prisoner → `roe` −5 `'prisoner killed'`; a splash death, and a round fired in the tick he surrendered → nothing | drop the same-tick exclusion |
| M3 objectives and ground | `destroy_all` completes with a prisoner left; `contestedIn` ignores a prisoner in a hold zone; an income zone and a production line are not contested by one; `casualties_pct` counts one; `eliminate_hvt` follows Q4 | make `outOfFight` return `isDown` alone |
| M4 ledger | `prisoners.taken[mission]` is the count, best-of across two runs, written only where `produces` lists it | write the sum, not the max |
| M5 versus off | each of `buildMatchWorld`'s three builders → no `surrenderLive`, room hash equal to its pin | set `surrender: true` in `buildMatchWorld`'s context |

---

## 10. Not in this design

- KDF surrender, and the enemy taking KDF prisoners (Q1).
- The enemy freeing its prisoners, or a prisoner re-arming.
- Intel from prisoners (an interrogation yield). It is a natural later reward, but it needs a design of
  what intel a man can know, and the tactical case (5.1) already holds without it.
- Teaching surrender in the tutorial (8.3).
- Voice lines.
- Versus (section 7).

---

## 11. Decisions for the lead

The recommendation is what this design proposes. The default is what the build does if the question
has no answer when its slice starts.

**Q1. Who surrenders?**
- **Recommendation:** enemy foot units only: side 1, foot, routed. KDF never surrenders. Soft vehicles
  (technicals) rout but never surrender. No per-unit opt-out.
- **Why:** surrender is the GDD's infantry equivalent of the vehicle component table. KDF units broke
  467 times across the 211 playtest runs; turning a breaking KDF squad into lost men is a different
  feature, with a hostages-and-taken story attached, for its own design.
- **Default:** the recommendation.

**Q2. The trigger: 2 tiles, or 4 tiles at the rally, after 2 s with no hostile fire landing, from a KDF
foot unit that has the enemy identified. On in every campaign mission and in free play, never in versus,
with no mission field.**
- **Recommendation:** yes, as written.
- **Why:** it is reached by a plain move, which already holds fire, so it needs no new order. Without the
  rally pre-empt the approach often loses the 2.9-9.9 s rally race. Every mission, like the wounded
  ruling's "all infantry, everywhere".
- **Default:** the recommendation.

**Q3. Conduct: +2 a prisoner within the shared +10 cap; −5 for killing a prisoner with aimed fire;
splash free; killing a routed man stays free.**
- **Recommendation:** yes.
- **Default:** +2 and −3, which reuses the wounded numbers exactly, so no new Conduct value ships without
  the lead.

**Q4. Does a captured HVT complete `eliminate_hvt`?**
- **Recommendation:** yes. The storyline's villains are "captured or killed". Escape (`removed`) still
  fails the objective. The player-facing objective text is mission data and unchanged.
- **Default:** no. The runtime marks every `eliminate_hvt` target exempt (`exemptFromSurrender`, 6.1),
  so no objective's meaning changes unasked.

**Q5. What happens to a prisoner after he gives up?**
- **Recommendation:** a KDF foot unit within 2 tiles for 10 s (cumulative) sends him to the rear and he
  leaves the board. Unguarded, he kneels where he is until the mission ends, counted all the same.
- **Why not have him walk to the rear:** that is a path through the fight and a new movement case, for
  no read the player needs.
- **Default:** the recommendation.

**Q6. Versus and Skirmish?**
- **Recommendation:** off in every room in this build. Opening it later is a room flag judged by the S4
  gate and its own design.
- **Default:** off.

**Q7. The pose: a new `surrender` clip (kneeling, weapon down, hands on head) on the nine Sarim foot
teams?**
- **Recommendation:** yes, as B4, with motion numbers and a close-up to the lead first.
- **Default:** no new art. The prisoner holds the existing kneeling `pinned` huddle, chosen from
  `state.prisoner`.

**Q8. The copy in 8.3, including the changed "Broken" tip.**
- **Recommendation:** approve as drafted.
- **Default:** B3a is held as "HOLD FOR LEAD: copy" and does not merge, and B2 does not promote without
  it.
