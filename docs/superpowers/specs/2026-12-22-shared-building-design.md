# Two sides in one building (GH-3032)

**HOLD FOR LEAD.** A proposal. No rule changes in this PR: it holds a characterisation test, a report-only probe and this page. The lead decides which rule, if any, lands.

Read with the breach design (GH-3019, `2026-12-22-player-breach-design.md`), which is being built as GH-3031.

## 1. What dev does today

`packages/sim/src/shared-building.test.ts` pins both cases, five seeds each, on a 2x2 house with two seats.

**Two sides sit in one house and never fight.** A side-0 squad and a side-1 squad are each ordered into the same house. Both walk in, and both stay seated for 90 s.
- All 900 rounds fired in the 90 s were aimed at the house, none at a man. Nobody died and nobody lost a point of hit points: `applyDamage` returns at once for a garrisoned man.
- A man inside is never an aimpoint (`selectTarget` and the other aimpoint paths skip `garrisonedIn >= 0`). The only thing a shooter can aim at is the building, and `selectStructureTarget` does that whenever an identified enemy is inside. So **both squads shoot the house they are sitting in.**
- Small arms do 1% of their damage to a building. On seed 1 the house lost 121 of its 1,040 hit points in 90 s (806 hits), so it falls in about 13 minutes. A collapse kills everyone seated in it (`destroyStructure`, cause `collapse`).
- Why they get in: the walk-in loop and `enterStructure` (its one caller) check seats, not sides. A `garrison` command never checks occupancy at all: `sendToGarrison` walks the man to a full house and he waits at the door. The one place a side is checked is `spreadRoom`, for the redirect of a group order, and `garrisonSpread` still falls back to the named house when nothing else is in reach, so a `spread` order (what the app sends for two or more men) is a second way in.

**Routed men stay inside.** A garrison held at full suppression with an enemy in sight breaks (`routed`), then stands routed in the house for as long as the test looks (10 s past the rout), still seated. `startRout` sets a flee goal but never calls `leaveStructure`, and a routed man seated in a house is not walking anywhere. 

Both tests go red when the cause is removed. Falsified by two one-line mutations of `sim.ts`, each reverted: a walk-in that refuses a house with an enemy seated turns the five shared-house tests red; `leaveStructure` at the top of `startRout` turns the five routed tests red.

## 2. How often

Report-only probe: `tools/src/backtest/shared-building-probe.ts`. It samples the garrison table once a second of sim time and counts the seconds a house held both sides, and the seconds a routed man was still seated. Its self-check builds both cases and exits 2 if the sampler cannot read them; a mutation of either reading turned the self-check red.

**Shipped missions.** Every run `pnpm playtest` makes that the probe could label by mission: 211 runs over 48 missions (the scripted plans, the passive controls and the 44-run Umm Zeitoun IV ladder; 3 to 6 runs for the others). Result: **0 runs had two sides in one house, and 0 runs had a routed man seated.** A further 4,860 sampled sims carry no mission label (the probe cannot attribute them) and are not in the count.
- The mixed figure is **zero by construction**: no scripted plan or playtest file issues a `garrison` command, and no player placement has that stance. It is not evidence the case is rare in human play.
- The routed figure is a measurement: in 211 scripted runs no garrisoned man was ever routed and still seated. It is a lower bound on human play, not a rate: a scripted plan does not hold a house under fire long enough to break its men, as the five-second hold in the unit test does (it holds a man at the suppression cap until he breaks).

**Versus.** VERSUS_FAIR_MAPS (8 maps), three arrangements, 4 seeds each, 10-minute cap: **0 of 96 games** had a mixed house or a routed man inside. That is zero by construction, not a finding about the maps: the probe's attack-moving blobs never issue `garrison`, and no versus unit is placed seated. The case needs a human to send men into a house the enemy holds.

**Reach in play.** The order is open to a player today: a right-click on any building with a garrison-capable unit selected becomes a `garrison` intent (`intents.ts`, `sortStructureOrder`), with no check of who holds the house, and the command validator checks only that the structure exists (`ownership.ts`). Thirty of the 49 shipped missions place enemy men with a `garrison` stance, and none places the player's (counted by the `stance.kind` field in the mission JSON). No enemy script in the data orders men into a house the player holds. So a shared house is something only a player can make, by ordering men into a house the enemy is known to hold.

## 3. The two rules

### A. Refuse entry to a held house (recommended)

A man may not walk into a structure while a living man of the other side is seated in it. The sim enforces it at the door and nowhere earlier.
- **Where.** In `stepGarrison`, before the full-house branch (which `continue`s first today, so a check beside `enterStructure` would leave a man queueing at a FULL enemy house), gated on the man being at the door. Cost: a scan of the units for a seated enemy, only for a man at a door whose house has `stOccupants > 0`. A man waiting at a full friendly house pays it each tick, so this is not "nothing per tick"; cache it per house per tick if the probe says it matters.
- **Not the cached ledger.** `spreadRoom` reads `ledHeld`, which `stepGarrison` builds at most once per pass and `enterStructure` never updates. Two enemies arriving at the door on the same tick would both get in (sim-guard built it: 3 of 60 spawn offsets). So the check is a live scan (`friendlyInside`-style) with a tie rule: the lower id enters first, the other is refused that tick.
- **What the refused man does.** His goal is dropped (`garrisonGoal = -1`, `moving = 0`) and he stands and fights in the open. He does not queue. A refused man of a `spread` order does the same: it does not fall back to the named house, and whether it should first redirect to another open house is Q4.
- **No refusal at order time.** The command is not refused and the app does not grey it: that would tell a player an unseen house is occupied (`hover-garrison.ts`, `garrisonRoomShown`, exists to prevent exactly that). The app may note a refusal only for what it already shows the viewer (`heldShown`).
- Empty houses and own-side houses are unchanged. A house both sides left stays open to both.

| | Effect |
|---|---|
| Missions | The shared-house case is not exercised by any shipped plan, so nothing moves in a scripted run: this is zero by construction, not evidence (section 2). A player who did it by hand now cannot. |
| Balance | `pnpm balance` is blind to garrisons. `garrison-probes.ts` is the instrument, and it has no arm for this. Nothing expected: no scripted side does it. |
| Versus | Closes a door a human could use. No one is measured using it. |
| Saves and replays | No schema digest change and no new column. **It still needs an epoch bump** (`sim-epoch.ts`, once per promotion, with a history line): an old save with a man walking to an enemy-held house resumes into different play, as in epochs 7 and 8. If the lead thinks no shipped save can reach it, that is a question for them, not an assumption. The golden hash moves only if a scenario orders the walk-in. Run `pnpm test:determinism` before landing. |
| Invariants | An integer scan and a lowest-id tie. No float, no randomness, no new state. |

**Gap it does not close:** routed men stay seated (section 1), so a broken garrison can still be cleared only by rubble.

### B. Fight inside

Let men seated in the same house see and shoot each other. That needs a new aimpoint class (a man behind the same wall as the shooter), a hit rule for it (the building's cover, 3, is what small arms meet today), and a close-quarters balance pass.
- Missions: only a player who enters a held house changes anything, but then the outcome is a coin toss decided by who walks in first, and the 30 missions with enemy garrisons all offer it. That is a new way to take a house, so each of them needs a playtest line.
- Balance: it turns the garrison into a trap for whoever is outnumbered inside, which cuts against the stated reason a house is strong (rounds aimed at a man hit the building). `pnpm balance` cannot read it.
- Versus: opens an all-in a human can try on any house. Needs a fairness reading.
- Saves: new target state in the hit path. Digest change and an epoch bump if it adds a column.
- Cost: the garrison skip in `selectTarget` becomes a same-house test on every candidate pair.

B is a bigger change for a case no shipped plan reaches. It is the right rule only if the lead wants infantry to storm a house on foot, and that is the breach's job.

## 4. How it fits the breach

The breach design (GH-3019) says the shared house is "a gap of its own" that it "does not solve" and that "needs its own issue" (its section 10). This page is that issue. What the two share and where they differ:
- **Same predicate, different job.** The breach puts the enemy out by hand (`leaveStructure` for each man, to the FAR side, routed) and then gives the team today's `garrison` order. Under A that walk-in is a normal entry into a house with no enemy seated, so it needs nothing new. If a man cannot be put out (no open tile touches the building), he stays seated and A refuses the team at the door: the sentence in the breach's section 4 ("the team does not walk in") becomes enforced by the sim and not by the breach's own code.
- **Men at the door.** The breach strips the order of enemies walking to or waiting at the house. Under A that stays correct, and the enemy also cannot step in beside the team once it is seated.
- **A conflict the breach design must absorb.** Its section 7 says that with its gate closed a click on a held house "means what it means today", so a Tzinah team "walks in". Under A it would be refused at the door of a house the enemy holds. That is the intended outcome, but the sentence in the breach design changes.
- **Its "own men inside: the clock waits" case** (breach section 2.1) mostly cannot arise under A, since the player's men cannot be seated beside the enemy. It stays for a house the team entered while it was empty.
- **Rout is separate, not the same piece.** The breach does not depend on the rout answer (its section 10). A rout fix would use `leaveStructure`, whose exit is `exitTile`: the first open tile from the north-west corner, which may face the shooter. The breach puts men on the far side. Two exits, two rules.

So A and the breach do not depend on each other. A makes the breach's walk-in safe against a man it could not remove, and the breach does not need A to ship.

## 5. Recommendation

1. **Rule A, now.** It is a refusal on a path no shipped plan or probe walks, it adds no state, and it makes the breach's walk-in safe. S1: the live scan at the door with the lowest-id tie, the epoch bump, an optional note for what the viewer already sees. Tests: the five shared-house tests here turn from "both seated" to "the second man stands at the door with no goal"; a same-tick arrival of two enemies seats only the lower id; a full enemy house leaves no queue; a `spread` order refused at the door does not fall back to the named house; an own-side and an empty house stay open.
2. **Rout leaves the house: a separate ruling.** It is the larger change. It needs `leaveStructure` in `startRout` AND `garrisonGoal = -1` (a routed man waiting at a full door otherwise walks in, still routed, when a seat frees; `stepGarrison` does not read `routed`). A broken garrison would come out into the open, which makes suppression far stronger against every enemy house in 30 missions. It needs a `garrison-probes.ts` arm and a `pnpm playtest` read before the lead decides, and it is the only part that can move a mission.
3. **Not B**, unless the lead wants foot assault on a house as a feature.

## 6. Questions for the lead

- **Q1.** Rule A: refuse entry to a house the enemy holds, yes or no?
- **Q2.** Should a man who breaks leave his house (`leaveStructure` in `startRout`)? If yes, after a playtest read, or with the breach?
- **Q4.** A man refused at the door of a `spread` order: redirect to another open house in reach, or stand?
- **Q3.** Is "both seated, both shooting the house, it falls in 13 minutes" ever wanted (a deliberate mutual siege)? If so A needs an exception, and none is known.
