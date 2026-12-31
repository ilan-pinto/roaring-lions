# Resupply for ground missile teams (GH-3190): design

Part of GH-10. The lead ruled on 20 Dec 2026 (D11 of `2026-12-20-repair-resupply-design.md`) that resupply is its own piece of
work, limited to ground missile stocks. This note starts from section 5 of that design and from the magazine as it was merged
(GH-3016, epoch 11), read at commit 1676c8bc8. It is a document only: no code, data or tuning changes here.

## 1. The rule in plain words

1. **A missile team carries a small number of missiles.** Four, for the Spike team, the Kornet team and the Spike NLOS team.
   Today all three fire for ever.
2. **It gets more by standing next to a supply point.** For the player that is an armoured carrier that is standing still
   (Namer, Eitan, Kipod), the camp, the forward camp or the workshop. Riding inside one of those carriers counts too.
3. **One missile comes back every 15 seconds**, after 10 quiet seconds. Moving, firing or being hit stops the clock for the
   missile in hand. Missiles already handed over stay.
4. **The team saves its last two missiles for vehicles and aircraft.** On its own it will not spend them on men on foot or on
   buildings. An attack order from the player overrides this.
5. **An empty team goes quiet and stays where it is.** It is not lost: it can walk to a supply point or be picked up.
6. **The enemy plays by the same count.** A Kornet cell restocks only beside a militia weapons workshop. Away from one, four
   missiles are all it has.
7. **A team that will not shoot does not walk on.** On an attack-move, a team that is empty, or is saving its last two and sees only
   men, stops where it would have stopped to fire. It stays while that enemy is in range.
8. **Nothing is bought and no new order is needed.** The player moves the team to a carrier, or a carrier to the team.

Everything below says why, what it costs and how to build it. The questions for the lead are in section 11.

## 2. What the measurement says

**Method.** Every winning playtest plan was run at commit 1676c8bc8 on the project's own 30 seeds (424242 and 1 to 29): 48
missions, 1,440 runs. A read-only listener counted `fire` events per unit. It was a throwaway tool and is not committed; slice
S1 turns it into a proper one. The same runs were then repeated with trial stocks. Two checks on the tool: with its rules off it
gave the same shots, unit for unit, as the plain run, and with a stock no team ever fired more than that stock.

### 2.1 How many missiles are fired today

| Team | Teams seen | Never fired | Mean | Most by one team | Fired 3 or more | 4 or more | 5 or more | 7 or more |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Spike team (`at_team`, player) | 1,364 | 27% | 4.1 | 23 | 48% | 39% | 30% | 21% |
| Kornet cell (`atgm_cell`, enemy) | 1,260 | 32% | 1.4 | 15 | 18% | 8% | 5% | 0.6% |
| Anti-aircraft team (`manpad_team`, enemy) | 270 | 100% | 0 | 0 | | | | |
| Spike NLOS team (`at_nlos_team`, player) | 0 | see below | | | | | | |

- The Spike team is in 38 of the 48 missions as the plans play them, the Kornet cell in 26. In 18 missions the busiest Spike team
  fires four or more in at least half the seeds. For the Kornet cell that is 2 missions.
- **The Spike team is a player problem, the Kornet cell is hardly one.** But the Kornet number is a floor. The plans know where
  the cells are and kill them early. Cells that lived three minutes or more fired no more than the others (mean 0.9), so what
  holds the number down is having no target, not only an early death. In the 63 runs where the player gives few or
  no orders (one seed), the 50 cells fired 0.2 each and never more than three.
- **The anti-aircraft team's zero is not a finding about its stock.** In its eight missions the plans fly a small recon drone,
  one transport helicopter and one gunship, and none gave it a shot. These plans cannot tell us what a stock would do to it.
- **The Spike NLOS team is in no mission file.** It is a garage unit (price 5,500) that a player can field once bought. The playtest
  replays one mission with it bought (`umm_zeitoun_4_clearance`, one seed). It fired two missiles there. That is one sample, so its
  number is a judgement.

### 2.2 What the missiles are fired at

| | Men on foot | Vehicles | Buildings | Aircraft and drones |
|---|---:|---:|---:|---:|
| Spike team (5,535 missiles) | 48% | 28% | 22% | 2% |
| Kornet cell (1,703 missiles) | 25% | 60% | 15% | 0% |

This is the most important table here. **Seven of ten Spike missiles go at men or buildings.** (The count does not tell an
ordered shot from the team's own choice.) That costs nothing while missiles are free. With a stock, a team left alone would empty
itself on a militia cell and have nothing for the gun truck behind it, and the player would not have chosen that. Rule 4 exists for this reason.

### 2.3 What trial stocks do

Same plans, same seeds, paired with today's runs. The plans were not rewritten: nobody in them walks to a carrier on purpose.

| Trial | Lost runs of 1,440 | Units lost a run, change | Runs with fewer stars | Spike missiles at vehicles, a run | Spike teams ever empty |
|---|---:|---:|---:|---:|---:|
| Today, no limit | 1 | | | 1.07 | 0% |
| Stock 2, both sides | 1 | none | 1 | 0.26 | 59% |
| Stock 3, both sides | 2 | none | 1 | 0.37 | 48% |
| Stock 4, both sides | 1 | none | 0 | 0.47 | 39% |
| Stock 6, both sides | 1 | none | 0 | 0.64 | 25% |
| Stock 4, Spike only | 2 | +0.02 | 1 | 0.47 | 39% |
| Stock 6, Spike only | 2 | none | 1 | 0.64 | 25% |
| Stock 4, and supply points at 15 s a missile | 1 | none | 0 | 0.57 | 35% |
| The same at 30 s a missile | 1 | none | 0 | 0.50 | 36% |
| Stock 4, saving the last 2, no supply | 2 | none | 2 | 0.62 | 17% |
| **Stock 4, saving the last 2, supply at 15 s (the proposal)** | **2** | **none** | **2** | **0.71** | **14%** |

"None" is a change smaller than 0.01 units a run. The rows without a supply point show how many teams would have used their whole
stock, from section 2.4. The supply trials covered the player's side only; the trial enemy had no supply point.

What this says:

- **A stock does not decide missions, at any size tried.** Even two missiles a team loses no more than one extra run in 1,440. So a
  stock is safe for difficulty, and its worth is in the choice it gives the player, not in the win rate. These plans know everything and
  were written with free missiles, so a person will feel it more than they do. No real-player reading exists.
- **Saving the last two works.** Next to the same stock without it, the player's vehicle shots go from 0.57 to 0.71 a run, and
  the teams that ever stand empty from 35% to 14%. It is still a third below today's 1.07: a stock does take missiles away.
- **Supply points are close enough.** Without a single order for it, a Spike team got back 0.6 missiles on average. (54% spent some time
  by a supply point, but that includes standing next to a carrier at the start.) A player who means to will do better.
- **15 seconds or 30 hardly differs** in these plans (0.56 missiles back against 0.36), so take the real reload time.
- **One lost seed is still a red gate.** The proposal loses `wadi_halam_5_depot` on seed 18, which is won today. `pnpm playtest`
  refuses that, so the last slice has to re-script that plan or show why the seed turned.

### 2.4 When a team would run dry

| Stock | Spike teams that would use it all | At (median) | Mission left after that (median) | Missiles it still fired today |
|---:|---:|---:|---:|---:|
| 2 | 59% | 65 s | 185 s | 4.6 |
| 3 | 48% | 118 s | 170 s | 4.7 |
| **4** | **39%** | **136 s** | **158 s** | **4.8** |
| 6 | 25% | 150 s | 146 s | 5.4 |
| 8 | 20% | 192 s | 122 s | 4.5 |

With four missiles, the teams that run dry have about two and a half minutes left. A full restock takes 70 seconds (10 quiet, then
4 x 15) and a Spike team walks 0.7 tiles a second. So a full restock from a carrier 20 tiles back costs about two minutes, most of what
is left, and from one 5 tiles back about 85 seconds. That is the choice the rule should create: keep a carrier near the missile team.

## 3. Real-world numbers

Pages marked *read* were opened and hold the figure. The others were seen only as a search result, so treat them as weaker.

| Fact | Figure | Source |
|---|---|---|
| Spike LR: two people carry the launcher and **two missiles**, in two packs | 26 kg for the launcher ready to fire; 12.7 to 13.5 kg a missile in its tube | [missilery.info](https://en.missilery.info/node/1160) (read) |
| Spike LR: ready to fire, and reload | 30 s and 15 s | [missilery.info](https://en.missilery.info/node/1160) (read), [Wikipedia, Spike](https://en.wikipedia.org/wiki/Spike_(missile)) (read) |
| Kornet: one missile in its launch tube | 29 kg, a two-person crew | [Wikipedia, Kornet](https://en.wikipedia.org/wiki/9M133_Kornet) (read), [weaponsystems.net](https://weaponsystems.net/system/1062-BB06%20-%20AT-14%20Spriggan) (read) |
| Kornet: a vehicle carries the reloads | Kvartet turret: 4 ready and 5 more; the BMP-3 carrier reloads from 16 | [Wikipedia, Kornet](https://en.wikipedia.org/wiki/9M133_Kornet) (read) |
| Spike NLOS: one missile | about 70 kg | [FlightGlobal](https://flightglobal.com/rafael-unveils-new-long-range-spike-missile/90609.article) (read) |
| Spike NLOS: a light vehicle launcher | 8 missiles, 1,350 kg | [Janes](https://www.janes.com/defence-intelligence-insights/defence-news/rafael-launches-spike-nlos-from-tomcar-buggy) (read) |
| Stinger: missile, and with its launcher | 10.1 kg and 15.2 kg | [Wikipedia, Stinger](https://en.wikipedia.org/wiki/FIM-92_Stinger) (read) |
| Stinger: a team's basic load | 4 complete weapons and 2 spare missiles | [US Army FM 44-18](https://www.globalsecurity.org/military/library/policy/army/fm/44-18/Ch2.htm) (search result only) |

What this supports: a team on foot carries very few missiles, the spare ones ride in a vehicle, and a reload takes about 15 seconds.
Not found: how many spare Spikes a Namer or an Eitan stows, and a stated rate of fire for the Kornet. So "a carrier is a
supply point" is a fair reading of practice, and "it never runs out" is a game simplification (question 5).

## 4. Which teams, and how many

| Team | Stock | Why |
|---|---:|---|
| `at_team` (Spike) | **4** | Twice what two people really carry. Two in five teams would feel it. At 6, one in four; at 8 it is nearly decoration. Not below 3, because the section 5.7 standoff case scores three missiles a cell |
| `atgm_cell` (Kornet) | **4** | The same number, so the player has one rule to learn. One cell in twelve would use its fourth |
| `at_nlos_team` (Spike NLOS) | **4** | A judgement: one sample, two missiles fired. A 70 kg missile argues for fewer, its 2 shots a minute argue that 4 last long |
| `manpad_team` | **none for now** | Nothing measured can judge it (2.1). Decide it with the player's own foot anti-aircraft team, whose design (`2026-12-20-foot-aa-missile-team-design.md`) also sets no stock |

Out of scope, as ruled: helicopters and jets (GH-57 has its own rearm), guns, mortars, rockets and the Lavi's active protection, which
already rearms itself. Every mission starts every team full, carried-over veterans too.

## 5. What the player does and sees

**What the player does.** Moves the team beside a standing carrier, or boards it with the same right-click as today, or drives a
carrier up to the team. No new order, cursor or button.

**What the player sees.** All of it on the cards and in the feed, never a mark in the world (the lead's standing rule):

- **On the team's card**, a line like the Lavi's active-protection line: "Missiles 3 of 4". Amber at 2 or fewer ("saved for
  vehicles"), red at 0 ("No missiles. Stand by a carrier or the camp").
- **While restocking**, the same line counts down: "Missiles 1 of 4, next in 9 s". If it is blocked it says why: "moving", "under fire".
- **On a group's card**, the sum: "Missiles 5 of 12".
- **On a carrier's, camp's or workshop's card**, one line: "Restocks missile teams".
- **In the feed and by radio line**, once when a team fires its last missile and once when it is full again. No message a missile.
- **An attack order to an empty team** needs a new answer. As the code stands, the simulation refuses the order (`canFocus`) and the
  click falls through to an attack-move (`resolveFocus` in `packages/app/src/input/intents.ts`), so **an empty team would walk
  towards the enemy**. Instead the team should stay put and the panel should say "No missiles", the way a tank with a broken gun
  already answers. In a mixed group only the empty teams stay.

An enemy cell's count is not shown. The player learns it by watching it stop.

## 6. In a mission, in the sandbox and online

**In a mission.** 37 mission files name the Spike team, and each has a supply point: 36 name a Namer or an Eitan in the starting
force, and the other one (`jurf_nadi_2_foothold`) has a camp. A 38th, `jurf_nadi_3_clearance`, receives the team from the campaign roster and has a camp too. 14 of the 37 start with a camp. So no mission file has to change. No
time limit, objective or trigger reads missiles.

**In the sandbox (Free Play).** The same rule. The default force has a Spike team, two Namers and an Eitan, so it can be tried at once.
No new flag.

**Online.** Closed at first, the way ordered repair and the medic's tending were closed. The versus roster hands each room the
unit without its stock and the carrier without its supply (one function beside `withoutTend` and `withoutRepair` in
`packages/app/src/net/versus-roster.ts`). Every room then plays as it does today, to the byte. The reason is fairness: a placed Sarim force
has more than a dozen Kornet cells against two Spike teams, so a stock cuts one side far more than the other. Opening it needs three things:

1. its own versus probe on fresh seeds, with a Sarim supply point agreed (Sarim has none in a room);
2. three places that ask whether a unit's *type* is armed must ask whether *it* can still fire: `armedStanding` in `outcome.ts`,
   `armed` in the computer's `commander.ts` and `classOf` in `composition.ts`. Until then a side with only empty teams would not lose;
3. the lead's word. Balance probes are parked today, so none is proposed now.

## 7. What the enemy does

- **Same count, same clock, same saving of the last two.**
- **Supply point:** the `militia_weapons_workshop`, within 4 tiles. Seven missions place one, four of them with Kornet cells. A cell anywhere else has its four missiles and no more.
- **Empty, it holds its post and stays silent.** The merged magazine code already does this well: an empty unit takes no attack
  order it cannot carry out, does not sweep, does not spring its ambush, and a raider goes back underground.
- **It does not walk to resupply** in this version. It would leave its post for a reason the player cannot see, and it needs new
  behaviour for the one cell in twelve that fires four. It can be added later without changing the rule.
- An empty cell still counts for "clear the area", because it is still there. That is today's rule for any silenced unit.

## 8. How it is built, and what it reuses

| Need | Already there | New |
|---|---|---|
| A finite stock | `weapons[].magazine`, `storesLeft`, `spendRound`, `dry`, `allDry`, `outOfRoundsFor` (GH-3016) | Nothing |
| "Near a carrier or a building" | The aura effects (`aura.area[]`) that buildings and units project, with `stationary` and `passengers` (GH-277, GH-709) | One effect field, `restock_s`, on both schemas |
| Which side a plain camp serves | `aidSideOf` (GH-707): its owner, else the side it produces for | The aura pass skips structures without an owner, so `restock_s` asks `aidSideOf` instead. The camp stays unowned, so it does not become a target |
| Quiet for 10 s | `REGEN_DELAY_TICKS` (200), `lastFired`, `lastDamagedTick` | Nothing |
| Saving the last two | `selectTarget`, `selectStructureTarget`, the ordered-target rule (GH-420) | A weapon field, `hold_last`, read only on the unit's own choice |
| Not walking on (rule 7) | The halt an attack-mover makes when its target is in effective range (`engaging`) | A team holding its fire for stock reasons still counts such an enemy for the halt. Without this it finds no target and walks on, as the trial tool's teams did |
| The card line | `selection.chip.aps`, the repair countdown | New strings in `en.json` |
| Closing it online | `withoutTend`, `withoutRepair` | `withoutMissileStock` |

Details a builder will need:

- **No overlap bonus.** Two carriers do not double the rate: the shortest `restock_s` covering a team wins, as aura effects do today.
- **Reach:** 2 tiles from a carrier's centre and 4 from a building's, the aid station's own radius. Aura effects skip men inside a
  building; that stays, so a garrisoned team must step out.
- **Never above `magazine`.** The save check refuses more.
- **The `resupply` ability stays unread.** It is in the schema's list and no unit has it. The effect field says who supplies, so the
  ability would be a second switch for one thing.
- **Not `reload_s`.** The loader refuses `reload_s` beside a magazine and should go on doing so: that would refill anywhere.
- **Turning on an effect on the carriers** switches on the field-works fold of the hash (`fwLive`) and the unit-aura pass in any world that
  spawns one. All 48 missions field the medic, whose own effect already does both. It is new for the sandbox. The cost is one loop
  over units a carrier, every 10 ticks.

## 9. What changes in the rules, the saves and the numbers

| | Effect | What reads it |
|---|---|---|
| **State** | Two new columns: the restock rate covering a unit, and its clock. Both are saved | The snapshot schema and `pnpm snapshot:witness` |
| **Hash** | Both fold behind the existing `storesLive` switch, which is set only when a type with a magazine is registered. The engine slice moves no golden pin and adds one new pinned world that restocks. The data slice moves no golden pin either, because `determinism.test.ts` reads no shipped unit file. It moves the shipped-mission digests, on purpose | `pnpm test:determinism`, `runtime_digest_shipped.test.ts` |
| **Epoch** | New saved columns refuse older saves, so the epoch goes up by one (12, if 11 ships first). Bundle it with other epoch 12 work, so players lose a mission in progress once | `pnpm epoch:close` |
| **Saves** | A mission saved half way is refused with today's "older version" message. The campaign, coins and roster are untouched. After the change, a save keeps each team's count and clock | `old-mission-saves` fixtures |
| **Replays** | Old recordings are refused by the epoch, as at every rule change | The same |
| **Cost curve** | **Blind to this.** `validate_balance.py` prices the rate of fire and never reads a magazine, so the check stays green whatever the stock. The 20 Dec design expected a re-fit; the check cannot do one, so this version keeps today's prices (question 9); the curve should print a line for a finite stock so the blindness is visible | `pnpm validate:data`, by eye |
| **Section 5.7 targets** | None at four, or at three: run with each trial stock, all printed readings of the gate came out the same as today. The standoff case scores three missiles a cell, and the hit-chance case is per shot. The gate can see a stock: on 60 seeds of the standoff case, two missiles a cell cut the exchange from +376 to +87 and one fails it (-95). So three is the floor | `pnpm balance` |
| **Versus fairness** | None while closed. Large if opened (section 6) | `pnpm versus:probe`, only when the lead opens it |
| **Missions** | Small: 341 of 1,440 runs play out differently, one more is lost and two end with fewer stars (section 2.3) | `pnpm playtest`, 30 seeds |
| **Credits** | Paid only for improvement within a campaign; `LADDER_CREDITS` moves only if a plan's stars or losses move | `pnpm playtest` |

The four invariants hold. The clock counts simulation ticks, all numbers are whole, there is no new random draw, and the app only
reads. One caution: saving the last two changes *which* target is picked, so shots land differently from then on. That is the
intended change and it is why the data slice, not the engine slice, moves the shipped digests.

**As built (GH-3282, slice S2).** Three saved rows, not two: the two columns and a `restockLive` switch, set when a type with a
`restock_s` effect is registered. The columns fold behind `storesLive` and `restockLive` together. Behind `storesLive` alone they would
have moved `MAGAZINE_WORLD_PIN`, whose world has magazines and no supply point. Rule 7 is section 8's halt: the order is kept, so the
team walks on when that enemy leaves or dies, and a move order, a halt or an order to board takes it away at once.
The lead settled rule 7's last sentence on 30 Dec 2026: "Yes, only in range", to "Should an empty missile team wait only while that
enemy is in range?" (ruling on GH-3282). The accepted draft had said "It holds there until told otherwise".

## 10. Build slices

In this order, one PR each. Risk classes are the code factory's table (R1 app, R3 content, R4 simulation), not the labels the repair
design used.

| Slice | What | Class | Days | Must show |
|---|---|---|---:|---|
| **S1** Missile count | The throwaway counter of section 2 as a report-only tool: missiles by team, target and mission, with `--stock` | none of the classes (`tools/`); treat as R3 | 1 to 2 | It repeats section 2.1; a stock of 1 turns every count to 1 or less |
| **S2** Engine | `restock_s` on both aura schemas, `hold_last` on the weapon, the two columns, the clock, the events, validators. No shipped data uses them | R4 | 3 to 5 | sim-guard; no golden pin moves; a new pinned world; each rule in section 1 falsified by a one-line change; snapshot witness; epoch |
| **S3** Closed online | `withoutMissileStock` for the three teams and every supply point | R4 (net) | 1 | A room's roster equals today's once S5's data is in. Lands **before** S5 |
| **S4** Card and feed | Section 5, in every shipped language | R1 | 2 to 3 | `validate:ui`; app tests; `ui:routes` on CI; one look in the real game |
| **S5** Switch on | The stocks, the supply points, the GDD text, a tutorial line if the lead wants one | R3 | 2 to 4 | `pnpm playtest` 30 seeds with no lost mission; `pnpm balance`; S1's table again; digests moved with the reason |

About two weeks for one builder. Nothing changes for a player before S5, so S1 to S4 can land and wait.

Not in this work: the anti-aircraft team, enemy cells that walk to resupply, a purchased restock, a supply truck, garage upgrades that raise
the stock, and opening it online.

## 11. Questions for the lead

Each has a recommendation, which is also what gets built if the answer is "as recommended".

| # | Question | Recommendation and default | The other choice |
|---|---|---|---|
| Q1 | How many missiles does each team carry? | **Four each** for the Spike, Kornet and Spike NLOS teams | Six: gentler, one Spike team in four feels it. Three: harsher, the lowest the section 5.7 case allows |
| Q2 | Does the anti-aircraft team get a stock now? | **No.** Decide it with the player's own foot anti-aircraft team | Give it four now, unmeasured |
| Q3 | Should a team save its last two missiles for vehicles and aircraft? | **Yes.** Seven of ten Spike missiles go at men and buildings today | No: simpler, but teams empty themselves before the player notices |
| Q4 | Who hands out missiles? | **A standing Namer, Eitan or Kipod, the camp, the forward camp and the workshop.** No new unit | Buildings only: 23 of the 37 missions would then have nowhere to restock at the start, and 20 not even after building. Or a new supply truck: new art and a new thing to lose |
| Q5 | Is a restock free, and is a carrier's supply endless? | **Yes to both** in the first version. Time and standing still are the price, as with repair | About 20 logistics a missile, as the Iron Dome design charges |
| Q6 | How fast? | **One missile every 15 seconds after 10 quiet seconds**, the real Spike reload time | 30 seconds, the workshop's repair step |
| Q7 | Do enemy Kornet cells get the same limit? | **Yes**, restocking only by a militia weapons workshop, and holding their post when empty | Leave them endless: safer for difficulty, but one rule for each side |
| Q8 | Online rooms? | **Closed** until a fairness probe | Open with the rest: moves fairness hard against Sarim |
| Q9 | Do the teams get cheaper, now that they can run out? | **Not in the first version.** The price check cannot see a stock, and the trial moved almost no results. Look again after real play | Cut the price of all three by hand, about 10%: a guess, inside the check's 18% band |
