# Two sides in one building (GH-3032)

**Status: ruled and built.** The lead chose rule A on 22 Dec 2026 ("Yes, refuse entry"). It was built as GH-3057 and shares save epoch
11. This page is the design as it was ruled, corrected to what the sim does. The rule's tests are in
`packages/sim/src/shared-building.test.ts`.

Read with the breach design (`2026-12-22-player-breach-design.md`, GH-3019), whose first slice is GH-3031.

## 1. The rule

**A man may not walk into a building while a living man of the other side is seated in it.** `stepGarrison` enforces it, at the door
and nowhere earlier.

- **At the door.** The check runs before the full-house check, so a man at a full enemy house does not queue there either.
- **A live scan.** It looks for a seated enemy at that moment (`enemySeatedIn`) and not in the cached seat ledger, which is not updated
  when a man gets in. It costs one pass over the units, only for a man at a door whose house has somebody in it.
- **Two enemies at one empty door in the same tick.** The lower id gets in and the other is refused.
- **What the refused man does.** He drops the goal and any queued legs, and stands where he is. He does not queue, and he does not
  walk in when a seat frees.
- **A group order that spreads men over houses.** Its refused man goes to the nearest open house in reach. With none in reach, he
  stands.
- **The order itself is never refused**, and the game says nothing when it is given. A refusal there would tell the player that a house
  they have not seen into is held.
- **Unchanged:** an empty house, a house held by the man's own side, and a house the other side has left.

Nothing was added to the saved state, and the pinned replays did not move. A save from before epoch 11 with a man walking to an
enemy-held house would play on differently, which is why the change shares that epoch.

## 2. What the sim did before

**Two sides sat in one house and never fought.** Measured on a 2x2 house with two seats, five seeds: a squad of each side walked in and
stayed seated for 90 s.

- Every one of the 900 rounds they fired was aimed at the house and none at a man. A seated man is never an aimpoint, so the only thing
  either squad could shoot at was the building they were both in. Nobody lost a point of health.
- Small arms do 1% of their damage to a building. On seed 1 the house lost 121 of its 1,040 points in 90 s, so it would have fallen in
  about 13 minutes and killed everyone in it.
- They got in because the walk-in checked for a free seat and not for whose men were inside.

**How often it happened.** Not in any run we have. A probe read 211 runs over 48 missions and 96 versus games, and found no house
holding both sides. That is zero by construction and says nothing about people: no scripted plan orders men into a house. A player
could always do it with a right-click on a held house, and 30 of the 49 missions of 22 Dec placed enemy men in houses.

The probe is not in the repository. Its self-check builds a house holding both sides, which the sim now refuses. It is in PR 3052.

## 3. The rule that was not taken

**B. Let them fight inside.** Men seated in one house would see and shoot each other. That needs a new kind of aimpoint, a rule for hits
behind a shared wall and a balance pass of its own. It would turn every house into a coin toss about who walked in first, for a case no
scripted plan reaches. Storming a held house is the breach's job.

## 4. How it fits the breach

The two do not depend on each other. The breach puts the enemy out of the house and then gives its team the ordinary order to enter,
which is a normal entry into a house with no enemy in it. If a man could not be put out, the rule above stops the team at the door.

**One sentence of the breach design is out of date.** Its section on versus says that, where the breach is closed, a click on a held
house makes the Breach Team walk in. The team is now refused at the door of a house the enemy still holds.

## 5. Men who break inside a house

Still open, and nothing about it changed. A garrison that breaks under fire stays seated, because `startRout` sets where he wants to run
and never takes him out of the building. The test file keeps this as a description of today, not as a rule.

The lead ruled "Yes, test it first" on 22 Dec. The measurement is GH-3058, with its numbers in PR 3068, which waits for the lead.

## 6. The rulings

| Question | Answer | By |
|---|---|---|
| Refuse entry to a house the enemy holds? | "Yes, refuse entry" | the lead, 22 Dec 2026 |
| Should a man who breaks leave his house? | "Yes, test it first" (GH-3058) | the lead, 22 Dec 2026 |
| Is a mutual siege in one house ever wanted, as an exception? | No | the manager, 22 Dec 2026 |
| Where does a refused man of a spread order go? | The nearest open house in reach | the manager, 22 Dec 2026 |
