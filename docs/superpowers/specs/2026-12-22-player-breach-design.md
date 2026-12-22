# A player's breach: open a wall, leave the building standing (GH-3019, part of GH-7)

**Status:** design only (R0). No code, data, tuning or art change comes with this note. The build is R4 (sim) in its first
slice. It needs sim-guard, the lead's `sim-guard:approved`, and `pnpm test:determinism`.

**Written against:** `dev` at 80d45b60f. Line numbers are as of that commit.

**Builds on:**
- GH-73, player-sited fortification (`docs/superpowers/specs/2026-12-20-sited-fortification-design.md`);
- GH-66, barriers (`docs/design/barriers.md`), and the lead's answer to its Q6: on a barrier, `demolish` reads "Breach", and a
  true breach verb is left to GH-7;
- GH-7, whose open box reads "`breach`: open a wall/obstacle without levelling the whole building", and D13 of the EOD design
  (`2026-12-20-eod-defuse-and-ieds-design.md`), which the lead accepted on 20 Dec as a separate issue: this one.

**Domain skill read:** `explosion-physics` (`references/physics.md` §7.3 and §7.6), from the repository's files.

---

## 0. The short version

- **On a wall or a fence, the player can already breach.** `demolish` opens one tile. What is missing is the word (GH-73 slice
  B2) and the right team.
- **On a building, nothing gets the enemy out without levelling it.** That is the gap. In a probe, no infantry attack cost a cell
  in a house one hit point (§1.3), and the Tzinah Breach Team's own text promises that job.
- **The proposal:** one timed order. The team blows a man-sized hole, the enemy inside is thrown out of the far side, broken, and
  the team goes in. The building stays up and costs less Conduct than levelling it.
- **The building does not become a road.** Paths and sight lines stay as they are (Q1).
- **The order needs one extra rule to work at all.** Under today's fire rules the team dies while it sets the charge (§2.2).
  Q2 asks for that rule, and it decides whether this is worth building.

---

## 1. Where things stand today

### 1.1 What GH-73 gives, and what it does not

| Piece | State |
|---|---|
| `demolish` on a `per_tile` structure (wall, fence, HESCO, T-wall, sandbags) opens that one tile and leaves the rest | **Shipped.** Each tile is its own structure, so `destroyStructure` (`sim.ts:14283`) frees one tile and leaves `rubble_cover` |
| The button reading "Breach" on a barrier | **Designed, not on `dev`.** GH-73 §6 and its slice B2. `en.json` has only `dock.tag.breach`, a label on the unit card |
| The enemy breaching a player's line | **Shipped** for structures with no seats that are not protected, walls and fences above all (`selectBreachTarget`, `sim.ts:9515`), for a side no person holds |
| Opening a building | **Nothing.** GH-73 is about barriers and does not touch buildings |
| A breach by a team that is not a demolisher | **Nothing.** The order is filtered on `canDemolish` (`sim.ts:7562`) |

### 1.2 Who can do what

| Unit | `demolish` | `breach` | What it does to a building today |
|---|---|---|---|
| `demo_squad` | yes | yes | levels it in 5 s from 2 tiles, on an order or by standing beside it |
| `breach_team` (Tzinah) | no | no | shoots at it, or walks in |
| `dozer_d9` | yes (blade) | no | levels it in 2 s |
| `demo_tzav` | yes (fused charge) | no | levels it 8 s after the charge is set |
| `yahalom_squad` | no | no | shoots at it, or walks in; its charge is for tunnels |

The sim never reads `breach`. Its only reader is the card's label (`packages/app/src/ui/dock-model.ts:182`).

**The gap in one unit.** `breach_team` costs 850 credits and 12 stars. Its text reads "Empties a garrisoned house instead of
levelling it. No sustained fire costs Conduct less." It has no ability that does this.

### 1.3 What a held house does to infantry (measured)

A throwaway probe, not committed: shipped unit and structure JSON, one 2x2 `house` on open ground, cells confirmed inside
before the attack, 20 seeds an arm, 90 s cap. The tables in §2.2 and §4 come from the same set-up, with a 60 s cap. S1 commits the
arms that matter as tests.

| Arm | Cell's hp lost | Result in 20 |
|---|---|---|
| 1 breach team attack-moves on 1 `sarim_rifles`, from about 4 tiles | 0 | team dead 20, median 9.8 s |
| 2 breach teams on 1 `sarim_rifles`, from about 4 tiles | 0 | both dead 20, median 20 s |
| 3 rifle squads on 1 `sarim_rifles`, from about 8 tiles | 0 | nobody finished in 90 s |
| 1 breach team ordered to `garrison` the house the cell is in | 0 | both sides sit inside together, 20 of 20, for the full 90 s |

Three facts in the code explain it:
- **Rounds aimed at a man in a building hit the building**, and small arms do 1% of their damage to it (`STRUCT_DAMAGE`,
  `structures.ts:646`). Cover 3 cuts suppression to 9% (`COVER_SUPP`, `tuning.ts:177`).
- **Nothing stops two sides sharing a building.** `enterStructure` checks seats, not sides.
- **Breaking the men does not move them.** I held cells at full suppression until they routed: 0 of 20 left the house, in
  every arm where they routed. `startRout` (`sim.ts:9681`) never calls `leaveStructure`. The men stand routed inside, then
  rally.

So the only way to remove a cell today is to bring the building down on it. A breach cannot rely on suppression or rout. It has
to put the men out itself.

---

## 2. The order

**`breach` is a mode of `demolish`, not a new verb:** `{ kind: 'demolish', ids, structure, mode?: 'breach' }`. Absent, the
order is today's to the bit. The walk, the stop at 2 tiles and the clock are the same, and ownership, telemetry and voice already
know the verb.

### 2.1 What the team does

1. It walks to the building and stops within 2 tiles (`DEMO_RANGE_SQ`).
2. It sets the charge for `breach_time_s`, a new unit field with a default of 5 s; 3 s for the Tzinah team. The clock resets if
   the team is pinned or moved, as today. An engineer officer shortens it, as with a demolition.
3. The charge fires. On a `per_tile` structure the tile falls, as `demolish` does today. On a building with seats, §3 and §4
   happen.
4. **The order ends.** Every other breach order of that side on that building ends too, so two teams make one breach and pay once.
5. On a building, the team walks in: the sim gives it today's `garrison` order.

**What ends a breach early.** Today `move`, `attack` and a new demolition clear `demolishOrder`. These do not: `garrison`
(`sim.ts:13495`), `load` (`13686`), `halt` (left on purpose, `6274`), `setStance`, and rout (`startRout`, `9681`). A breach must end on
all five. Otherwise a halted team still blows the charge and bills Conduct, and a rallied one starts again unordered. Plain
`demolish` keeps today's behaviour.

**When there is nothing to do:**
- a building with no seats: the order is refused;
- a building with no enemy inside when the clock would start: the order ends with no charge and no cost;
- one of the player's own men inside: the clock waits, as `demolish` does;
- a gate, an unfinished work, or the player's own structure: the order is refused, and `demolish` still handles those;
- the set-up phase of a versus room: no charge, as for `demolish`.

### 2.2 The team has to live long enough

I measured the approach: one team, one held house, 20 seeds an arm, the clock run as §2.1 says. "Reached" is within 2 tiles, and
"set" is the charge going off. "Support" attacks for 5 s before the team moves and keeps firing. I counted its shots, because an arm
whose support never fires proves nothing.

| Approach, Tzinah team at 3 s | 1 `militia_cell` | 1 `sarim_rifles` | 2 `sarim_rifles` |
|---|---|---|---|
| Open ground, 8 tiles, no smoke | reached 0 | reached 0 | reached 0 |
| Open ground, own smoke | reached 20, set 10 | reached 20, set 0 | reached 20, set 0 |
| Open ground, own smoke, two rifle squads in support | reached 20, set 10 | reached 20, set 1 | reached 20, set 0 |
| Open ground, own smoke, a Lavi in support | reached 20, set 15 | reached 20, set 1 | reached 20, set 0 |
| From behind the next house, 3 tiles, no smoke | reached 18, set 0 | reached 0 | reached 0 |
| From behind the next house, own smoke | reached 20, **set 20** | reached 20, set 5 | reached 20, set 0 |
| From behind the next house, own smoke, a Lavi in support | reached 20, set 18 | reached 20, set 4 | reached 20, set 0 |

With a 5 s clock, the demo squad's and today's demolition time, no arm set a charge once (measured without support and with a halted
Lavi).

**Smoke gets the team to the wall every time. The men inside then kill it there.** Support hardly changes that: a man in a house
takes so little suppression (§1.3) that the cell keeps firing.

**Proposed rule: the foot of the wall is dead ground.** While a team is setting a breach charge, the men inside that building
cannot fire at it. Every other enemy can.
- It is true to life: a man flat against a wall is below the window's arc.
- It changes nothing before the team reaches the wall.
- With no other enemy near, "reached" becomes the ceiling on success. So the rule makes smoke the price of a breach: a lone team with its
  own smoke should then manage it over open ground too. What still stops it is a second enemy who can see that wall.
- It applies to `breach` only. Demolishing a held house with infantry is as deadly as it is today.

The rule itself has not been measured. **S1's pass bar:** from behind the next house with smoke, the Tzinah team sets the charge in
at least 16 of 20 against one `sarim_rifles`; over open ground without smoke, in no more than 4 of 20; and with a second cell in view of
that wall, in no more than 10 of 20. If S1 misses it, S2 does not start.

---

## 3. What an opening is

### 3.1 The models

**Model A, a lane.** The breach frees a straight line of tiles through the footprint. Men walk through.

**Model A2, a notch.** It frees one tile on the near side, for men and not vehicles.

**Model B, an entry (recommended).** The footprint stays whole. The breach is an event that puts the enemy out and lets the team in.

**What model B does not do, plainly.** No path and no sight line opens. On an empty house it does nothing. The enemy can walk back
in later. GH-7 asked to "open a wall" and D13 spoke of "holes, partial footprints"; B gives the hole as a picture and an effect,
not as ground. It also has costs of its own: a rule for putting men out, a rule for where, and §2.2's dead ground.

**Why B all the same:**
- **It fixes the problem that was measured.** A lane or a notch does not move the men inside. Either would still need §4.
- **Scale.** A tile is 3 m, and a man-sized breach is about 1.3 x 0.8 m (50 x 30 in, `physics.md` §7.6). Of the 502 shipped
  `house` structures, 374 are 2x2, so a lane takes half the house and a notch a quarter. (On a wall the same charge opens a whole
  tile. That is already so today.)
- **How often a lane fits.** Counted over the 59 map files in `data/maps` with the loader's own rule (same symbol, four
  neighbours), there are 1,157 buildings with seats. 1,006 could take a straight lane, open at both ends, that uses half the
  footprint or less. 731 of those lose exactly half, and 275 a third or less.
- **What A or A2 touches.** The footprint list (`stTiles`) feeds the reach test, the firing window and the collapse. Hit points are
  set per tile. Men are placed on the centroid, which can fall in the gap. The renderer raises a terrace wherever `blocked` is set,
  and each building mesh is one model fitted to its footprint.

**What A buys that B cannot:** a covered way past a watched street, and a new line of fire. I have not measured its worth. If the
lead wants it, B is still the first step, because the men inside must come out either way.

### 3.2 The rules of an opening, under model B

| Question | On a wall, fence or barrier | On a building |
|---|---|---|
| **Path** | the tile opens to foot and vehicles, as today | unchanged |
| **Sight** | a T-wall stops blocking; the low types never blocked | unchanged |
| **Cover** | the tile keeps `rubble_cover`, as today | unchanged |
| **Hit points** | the tile's structure is destroyed | unchanged |
| **Seats** | none | unchanged: either side may hold it afterwards |

An earlier draft took one step of cover and a tenth of the hit points from a breached building. Both are dropped. Cover 2 instead of
3 lets through 13.75% of suppression instead of 9%, which no fight in the probe would have noticed, and each needs saved state.

---

## 4. The men inside

When the charge fires, for each living man of the other side in the building, in ascending id:
1. He is put out (`leaveStructure`), onto the open foot tile touching the footprint, corners included, that is farthest from the
   breaching team. Ties go to the lower tile index. All of them come out on that tile and scatter as they run.
2. His suppression goes to the cap with the team as its source, so `startRout` always has a direction to send him. He is pinned and
   routed, and the `routed` event is sent, which `startRout` does not do itself.
3. He takes no damage from the breach.

Men of the other side who are walking to that building, or waiting at its door, lose that order. Otherwise they step in on the next
tick.

**If no open tile touches the building,** he stays inside, pinned, and the team does not walk in. No shipped building with seats is
closed in like this on the map alone, but a player's barriers could do it.

**Why the team walks in by itself.** Measured from the moment of the breach, on empty ground, men out on the far side:

| The Tzinah team | 1 `sarim_rifles` | 2 `sarim_rifles` |
|---|---|---|
| walks in at once | 20 of 20 killed, median 9.4 s | 20 of 20, 18.6 s |
| is ordered in 3 s later | 20 of 20, 12.6 s | 20 of 20, 21.8 s |
| is ordered in 5 s later | 20 of 20, 14.6 s | 20 of 20, 23.8 s; the men had rallied in 11 |
| is never ordered in | **0 of 20; all rallied** | **0 of 20; all rallied** |

The house still blocks sight, so a team left outside sees nobody. No team was lost in any of these arms.

**Why the far side.** Today's exit is the first open tile from the north-west corner, whichever way the team came. In the probe it lay in
the team's view, and there the kills came with no walk-in at all. But that is luck of the compass: the same breach from the
south-east would behave like the far side. The far side is the same from every direction, and it costs something. A demo squad against
two `sarim_rifles` killed both in 17 of 20 from the north-west exit and in 0 of 20 from the far side, where they rallied in 19.
Q4 asks.

**Why no damage.** The debris of a breach flies inward (`physics.md` §7.3), so harm would be realistic. The table shows it is not
needed, and a second damage number would need balancing, which is parked.

**Others inside.**
- No civilian unit has the `garrison` ability, so none can be inside.
- A crew in a sandbag post is on a `per_tile` structure: the post falls and the crew dies with it, as today.

**Surrender.** The surrender design (`2026-12-20-surrender-and-prisoners-design.md`) reads routed men in the open. Men put out by a
breach become candidates with no extra rule.

---

## 5. Conduct

Today the player is billed for a building only when it falls (`structureDestroyed`, `mission.ts:4639`). A breach leaves it
standing, so without a rule it would be free.

**Proposal: a third of what levelling costs, rounded half up**, after the mission's `structure_penalty_mult`, billed on a new sim
event, `structureBreached`.

| Building | Levelled | Breached |
|---|---|---|
| Shanty, pump house | 2 | 1 |
| Warehouse, concrete, relay | 3 | 1 |
| House, clinic | 6 | 2 |
| Apartment | 14 | 5 |
| Civic hall (protected) | 30 | 10 |
| Walls, barriers, camps, outposts, firing positions | 0 | 0 |

- **The multiplier matters.** Khan Rafid III is the one mission that fields the Tzinah team and has a cell in a civic hall. Its
  multiplier is 2, so there the choice is 60 against 20.
- **Each breach is billed.** Three breaches of one hall cost as much as levelling it. A breach needs an enemy inside, so this
  happens only if the enemy goes back in.
- **Protected sites.** Nobody fires on a protected building on their own initiative (`PROTECTED_ROE`, 20), so the only answer today
  to a cell in a hall is to pay the full price. A breach is a third way, and always an explicit order.
- **Raze targets** cost nothing to breach, as they cost nothing to level (`razeExempt`). A breach does not complete a `raze`.
- **Breaching and then levelling** pays both.

---

## 6. The other side, versus and saves

**The enemy.** No change. The AI rule keeps to structures with no seats, so it never breaches a house. No enemy unit declares
`breach`. An enemy that throws the player's men out of houses would change the difficulty of every garrison mission, so it is
not proposed.

**Versus.**
- Only the KDF has breachers. `breach_team` and `demo_squad` are on the menu of the KDF urban pick
  (`data/doctrines/picks/kdf_urban.json`), which is still marked `proposed`, so no live room offers either team today.
- **Closed at first**, in every room and in the offline skirmish, which runs the same path. One constant is read by the click, the
  sender and the receiving gate, as formations did.
- **With the gate closed, a click means what it means today.** The resolver reads the gate first, so the Tzinah team walks in and
  the engineers still cut walls.
- **A breach that reaches a closed gate is dropped whole.** Dropping only `mode` would turn it into a demolition. `cleanCommand`
  (`protocol.ts:246`) must carry `mode` and refuse an unknown value, and the machine-player tool that rebuilds a `demolish`
  from its fields (`tools/src/net/mcp-tools.ts`) must refuse `mode`.
- Opening it is a later decision with a fairness reading. Balance work is parked.

**Saves and the hash.**
- New state: `demoMode`, one byte a unit (none, breaching, or "breached, no demolition until the next order", §8), and `breachLive`.
- Both fold into `hash()` only behind `breachLive`, set by the first accepted breach order. A world that never breaches keeps its
  hash.
- The new snapshot rows move the schema digest, so older mid-mission saves are refused. The epoch (10 today) is raised once
  per promotion, with its history line and the old-save fixtures re-made.
- No randomness is added, and everything is integer or Q16.16.

---

## 7. The app and the picture

**The click.**
- **Tzinah team, on a building shown as held by the enemy:** right-click means breach. Today it means "walk in". The test is the
  one the held-building banner uses (`heldShown`, `packages/render/src/three/units/held-building.ts:117`), so the click agrees with
  what the player sees.
- **Tzinah team, on any other building:** it garrisons, as today.
- **Demo squad, on a building:** right-click still demolishes. A "Breach" button on the dock arms the other mode for one click.
- **On a wall or barrier:** a demo squad sends today's plain `demolish`, under GH-73's label. The Tzinah team sends a breach.
- **On a protected building, only a selection made up wholly of breachers breaches.** That is the rule that already guards demolition
  there (`sortStructureOrder`, `packages/app/src/input/intents.ts:230`): a mixed force clicking past a hall must not order it.
- The hover text gives the Conduct price before the click. The progress bar must divide by `breach_time_s`
  (`demolitionProgress` divides by the demolition time).

**The picture: no new art.** Buildings already take drawn holes (`units/building-holes.ts`, up to 6 a building). The `demolition`
row of `data/vfx/munitions.json` already has a `cut` hole 0.26 x 0.42 tiles, which is 0.8 x 1.3 m: a man-sized breach, taller
than wide. The new event asks for that hole on the face nearest the team, at ground level, with dust thrown inward.

**Words.** "Breach" is the one new player word. Button, hover, voice line and refusals go to the lead as copy.

---

## 8. Traps a builder will meet

1. **The order does not end by itself.** A demolition ends because the building dies. After a breach it stands, so an order left in
   place fires again every 3 or 5 s and bills each time.
2. **A demo squad levels whatever it stands beside.** The automatic branch of `stepDemolition` (`sim.ts:13900`) would take the breached
   house, or the one next door, 5 s later while the squad waits at the door. After a breach a squad takes no automatic
   demolition until its next order from the player.
3. **Do not give `breach_team` the `demolish` ability** to reach the order. The same branch would make it level every house it halts
   near. It needs `canBreach`, tested only on an ordered breach.
4. **`demoMode` must be written on every `demolish` order,** or an old mode sticks to the next one.
5. **`leaveStructure` picks the north-west exit.** The far-side exit is a separate argument, so ordinary exits do not move.
6. **Mission scripts skip routed men.** `commit` and `withdraw_to` queue one order and are done (`mission.ts:5187`), and the sim
   drops routed ids. Breach first, and a crew scripted to come out never does. S4 checks every group in a building in its
   missions.

---

## 9. Slices

| Slice | Class | What | Depends on |
|---|---|---|---|
| **S1** | R4 | the mode, `canBreach`, `breach_time_s`, the dead ground, putting the men out, the walk-in, the cancels, the event, the Conduct charge, the snapshot rows | Q1 to Q8 |
| **S2** | R1 | the closed gate for rooms and offline skirmish, `cleanCommand`, telemetry, the machine-player refusal | S1 passes its bar |
| **S3** | R2 | the hole and dust from `structureBreached` | S1 |
| **S4** | R3 | `breach` and 3 s on `breach_team`, the click rules, dock button, cursor, voice, the words, the pilot and its playtest plan | S2, S3, copy approval, GH-73 B2 for the barrier label |

Nothing sends the mode until S4, so no player meets a breach without its picture or its gate.

**Gates.**
- S1: sim-guard, the lead's label, `pnpm test:determinism` with the golden pins unmoved, one new pin world with a breach in it, the
  snapshot census.
- S2: a test that a breach sent into a closed room is dropped whole, shown red by dropping only `mode`.
- S3: one capture beside the demolition hole.
- S4: `validate:ui`, `validate:data`, one browser check, and `pnpm playtest` for the pilot and every mission that fields a breach team.
  `pnpm balance` cannot see a breach; it runs only because the unit file changes.

**S1's tests, each shown red by the mutation beside it, then restored:**

| Test | Mutation |
|---|---|
| a breached house stands, the enemy is outside and routed, and the team goes in | call `destroyStructure`; skip `startRout`; skip the walk-in |
| the men come out on the far side, from each of four directions | use `exitTile` |
| with no open tile the man stays inside | place him on the centroid outside |
| an enemy waiting at the door does not step in | keep his `garrisonGoal` |
| one breach, one bill, after 30 s of standing there | leave the order in place |
| two teams ordered together breach once and pay once | end only the first team's order |
| `garrison`, `load`, `halt`, `setStance` and rout each end it | drop each clear in turn |
| the men inside cannot fire at the team while it works, and another cell can | drop the rule; widen it to every enemy |
| a pinned team's clock restarts | drop the pinned reset |
| a demo squad left at a breached house levels neither it nor its neighbour | drop the "no demolition until the next order" state |
| a hall costs 10, 20 at a multiplier of 2, and a raze target 0; the raze stays open | bill the full price; skip the multiplier; drop `razeExempt` |
| a save made mid-charge resumes to the same hash | drop `demoMode` from the snapshot |
| two worlds that differ only in `demoMode` hash differently | leave it out of the fold |
| a world with no breach order keeps the golden hash | set `breachLive` at start |

**The pilot: `deir_amun_2_foothold`.** It fields both teams, holds three buildings with one `militia_cell` each, and has a multiplier
of 1. It has no `no_collateral_above` limit; the mission fails only below 40 Conduct. One thing to settle there: all three cells are in
scripted groups (`hamlet` commits, `yard` withdraws), so trap 6 applies. A cell that is routed when its script fires never gets the order.
S4 either accepts that as the reward for breaching or changes the script.

`jurf_nadi_3_clearance` also fields both, but it fails the player who loses more than 10 Conduct: four houses cost 8, and one second
breach leaves nothing spare. Bir Tarsha III (15) and Khan Rafid IV (12) have such ceilings too.

---

## 10. Out of scope

- **Two enemy squads sharing one house unharmed (§1.3)** is a gap of its own. A breach waits while a friend is inside, so it
  does not solve it. It needs its own issue.
- **Routed men staying inside a building (§1.3)** may be intended or not. The breach does not depend on the answer.
- Shooting a hole on purpose with a tank or a rocket; vehicles driving through a house; filling a hole; breaching a tunnel
  mouth.

---

## 11. Questions for the lead

Each has a recommendation. It holds if the lead says nothing.

**Q1. What is an opening in a building?**
- **Recommendation:** an entry (model B). The enemy is thrown out and the team goes in. No path and no sight line opens, which drops
  D13's "partial footprints".
- **The other choices:** a lane or a one-tile notch that men walk through. Each takes a quarter to a half of most houses, and each
  still needs the men inside put out, so B would come first anyway.

**Q2. May the men inside shoot the team while it sets the charge?**
- **Recommendation:** no. The foot of the wall is dead ground for that building's own men, and every other enemy may fire. Without this,
  the team failed against one rifle cell in at least 15 of 20 tries in every arm I measured, with and without support.
- **What it means in play:** smoke becomes the price of a breach, and a house covered by a second one stays dangerous.
- **The other choice:** leave it. Then breaching works on militia and rarely on rifles.

**Q3. Which teams breach?**
- **Recommendation:** the Tzinah Breach Team in 3 s and the demo squad in 5 s. Not the D9, the robot carrier or Yahalom.

**Q4. What happens to the enemy inside?**
- **Recommendation:** thrown out of the far side, broken, with no damage from the charge.
- **The other choices:** today's north-west exit, which is easier on the attacker from some directions and not from others; or some hit
  points lost, a number to balance.

**Q5. Does the team walk in by itself?**
- **Recommendation:** yes. Left outside, it killed nobody in 20 tries, because the house hides the men it put out.

**Q6. What does it cost in Conduct?**
- **Recommendation:** a third of the price of levelling, times the mission's multiplier, for each breach: 2 for a house, 5 for an
  apartment, 10 for a civic hall.

**Q7. May a protected building be breached?**
- **Recommendation:** yes, on an explicit order, at that price. The only other answer to a cell in a hall costs 30, or 60 in Khan
  Rafid III.

**Q8. Is it a mode of the demolish order, or a new order?**
- **Recommendation:** a mode. It shares the walk and the clock. Five cancels have to be added either way.

**Q9. What does a right-click mean?**
- **Recommendation:** breach for the Tzinah team on a building shown as held by the enemy; demolish for the demo squad, with breach on a
  button.

**Q10. Is it open in versus and in the offline skirmish?**
- **Recommendation:** closed in both at first. Only the KDF has teams for it.

**Q11. Which mission shows it first?**
- **Recommendation:** Deir Amun II. It fields both teams, its houses are held by militia, and it has no collateral limit to trip over.
