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
- **On a building, nothing opens it without levelling it.** That is the gap.
- **The gap matters because infantry cannot clear a house today.** In a probe, no infantry attack cost a cell in a house one
  hit point (§1.3). The Tzinah Breach Team's own text promises exactly that job.
- **The proposal:** one timed, exposed order. The team blows a man-sized hole, and the enemy inside is thrown out of the far
  side, broken. The building stays up, stays usable, and costs less Conduct than levelling it.
- **The building does not become a road.** Paths and sight lines stay as they are. §3 says why, and Q1 asks.

---

## 1. Where things stand today

### 1.1 What GH-73 gives, and what it does not

| Piece | State |
|---|---|
| `demolish` on a `per_tile` structure (wall, fence, HESCO, T-wall, sandbags) opens that one tile and leaves the rest | **Shipped.** Each tile is its own structure, so `destroyStructure` (`sim.ts:14283`) frees one tile and leaves `rubble_cover` |
| The button reading "Breach" on a barrier | **Designed, not on `dev`.** GH-73 §6 and its slice B2. `en.json` has only `dock.tag.breach`, a label on the unit card |
| The enemy breaching a player's line | **Shipped** for walls and fences (`selectBreachTarget`, `sim.ts:9515`), for a side no person holds |
| Opening a building | **Nothing.** GH-73 is about barriers and does not touch buildings |
| A breach by a team that is not a demolisher | **Nothing.** The order is filtered on `canDemolish` (`sim.ts:7562`) |

### 1.2 Who can do what

| Unit | `demolish` | `breach` | What it does to a building today |
|---|---|---|---|
| `demo_squad` | yes | yes | levels it in 5 s from 2 tiles, on an order or by standing beside it |
| `breach_team` (Tzinah) | no | no | shoots at it, or walks in |
| `dozer_d9` | yes (blade) | no | levels it in 2 s |
| `demo_tzav` | yes (fused charge) | no | levels it 8 s after the charge is set |
| `yahalom_squad` | no | no | nothing: its charge is for tunnels |

The sim never reads `breach`. Its only reader is the card's label (`packages/app/src/ui/dock-model.ts:182`).

**The gap in one unit.** `breach_team` costs 850 credits and 12 stars. Its text reads "Empties a garrisoned house instead of
levelling it. No sustained fire costs Conduct less." It has no ability that does this.

### 1.3 What a held house does to infantry (measured)

A throwaway probe, not committed: shipped unit and structure JSON, one 2x2 `house` on open ground, cells confirmed inside
before the attack, 20 seeds an arm, 90 s cap. S1 commits the arms that matter as tests.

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
order is today's to the bit.

Why a mode:
- the walk, the stop at 2 tiles, the clock, the reset when displaced or pinned, and "one designation at a time" are the same;
- every order that cancels a demolition already clears `demolishOrder`, so none can be forgotten;
- ownership, telemetry, voice and the machine-player tools already know the verb.

**What the team does.**
1. It walks to the building and stops within 2 tiles (`DEMO_RANGE_SQ`).
2. It sets the charge for `breach_time_s`, a new unit field with a default of 5 s; 3 s for the Tzinah team. The clock resets if
   the team is pinned or moved, as today. This is the exposed moment, and it is the cost of the order.
3. The charge fires. On a `per_tile` structure the tile falls, as `demolish` does today. On any other structure §3 happens.

**It must survive the approach.** The probe's team died in 9.8 s at about 4 tiles. A lone breach on an alert cell should
fail. The team carries smoke, and a second squad can draw fire. That is the play this order is for. S1 measures it.

**Refused, and left as they are:**
- a building with one of the player's own men inside (`friendlyInside`, as `demolish` refuses);
- an unfinished work, a gate and the player's own structures: `demolish` still handles those;
- the set-up phase of a versus room ("weapons tight"), as for `demolish`.

---

## 3. What an opening is

### 3.1 Two models

**Model A, a lane.** The breach frees a straight line of tiles through the footprint. Men walk through.

**Model B, an entry (recommended).** The footprint stays whole. The breach is an event that puts the enemy out, plus one mark
on the building.

Why not a lane:
- **Scale.** A tile is 3 m. A man-sized breach is about 1.3 x 0.8 m (50 x 30 in, `physics.md` §7.6). One tile of opening is a
  quarter of most houses: 374 of the 502 shipped `house` structures are 2x2, and a lane through one takes half of it.
- **What would be left.** Counting over the 59 map files in `data/maps`, with the loader's own rule (same symbol, four
  neighbours), there are 1,157 garrisonable buildings. 1,006 could take a straight lane with open ground at both ends that
  uses half the footprint or less. For 684 of those the shortest lane is 2 tiles. So a lane is possible nearly everywhere,
  and it nearly always halves the building.
- **What it touches.** The footprint list (`stTiles`) feeds the reach test, the firing window, the collapse and the exits. Hit
  points are set per tile. Men are placed on the centroid, which could fall in the lane. The renderer raises a terrace
  wherever `blocked` is set, and every building mesh is one model fitted to its footprint. The income corridor re-checks only
  on `structureDestroyed`.
- **What it buys.** A shorter walk. Going round a 2x2 house costs a man a few tiles.

D13 described this work as "holes, partial footprints". Model B keeps the hole and drops the partial footprint. That is a
change to what was accepted, so Q1 asks it plainly.

### 3.2 The rules of an opening, under model B

| Question | On a wall, fence or barrier | On a building |
|---|---|---|
| **Path** | the tile opens to foot and vehicles, as today | unchanged: nobody walks through, and vehicles go round |
| **Sight** | the ray passes once the tile is gone, as today | unchanged: the building still blocks |
| **Cover** | the tile keeps `rubble_cover`, as today | whoever holds the building afterwards has one step less cover, never below 1: 3 becomes 2 |
| **Hit points** | the tile's structure is destroyed | it loses 10% of its maximum, never its last point, so a breach cannot level it |
| **Seats** | none | unchanged: either side may hold it afterwards |
| **Lasting mark** | none | `stBreached` = 1 until it falls |

**Cover is the lasting price.** It is read in two places only, detection (`sim.ts:8216`) and suppression (`sim.ts:12075`). A
house you opened to take is a slightly worse house to hold.

**A building may be breached again**, because the enemy may go back in. The men are put out again and Conduct is charged
again. Cover does not fall further.

---

## 4. The men inside

When the charge fires, for each living man of the other side in the building, in ascending id:
1. He is put out (`leaveStructure`), onto the open foot tile beside the footprint that is farthest from the breaching team;
   ties go to the lower tile index. Today's exit is the first open tile from the north-west corner, which can be the team's
   own feet.
2. His suppression goes to the cap, he is pinned and routed, and `startRout` gives him somewhere to run.
3. He takes no damage from the breach itself.

**Why no damage.** The debris of a breach flies inward (`physics.md` §7.3), so harm would be realistic. But the existing fight
settles it: a routed man in the open, with the team 3 tiles away, does not last. A second damage number would need balancing,
and balance work is parked.

**What the probe says about step 2.** Same set-up as §1.3, with the men put out by hand on the far side and the breachers
then ordered in:

| Breachers | Inside | Cells killed in 20 | Median | Breachers lost |
|---|---|---|---|---|
| 1 breach team | 1 `sarim_rifles` | 20 | 9.3 s | 0 |
| 1 breach team | 2 `sarim_rifles` | 20 | 17.7 s | 0 |
| 1 breach team | 2 `militia_cell` | 20 | 15.7 s | 0 |
| 1 demo squad | 1 `sarim_rifles` | 20 | 7.0 s | 0 |
| 1 demo squad | 2 `sarim_rifles` | 0 (rallied in 19) | - | 0 |

This starts at the moment of the breach, on empty ground, with no other enemy. It does not include the approach. It shows the
specialist doing better than the engineer with no extra rule.

**Others inside.**
- The team's own side: the order was refused (§2).
- No civilian unit has the `garrison` ability, so none can be inside.
- A crew in a sandbag post is on a `per_tile` structure: the post falls and the crew dies with it, as today. Q6 asks.

**Surrender.** The surrender design (`2026-12-20-surrender-and-prisoners-design.md`) reads routed men in the open. Men put out
by a breach become candidates with no extra rule.

---

## 5. Conduct

Today the player is billed for a building only when it falls (`structureDestroyed`, `mission.ts:4639`). A breach leaves it
standing, so without a rule it would be free.

**Proposal: a third of the building's `roe_penalty`, rounded half up**, times the mission's `structure_penalty_mult`, billed on a
new sim event, `structureBreached`.

| Building | Levelled | Breached |
|---|---|---|
| Shanty, pump house | 2 | 1 |
| Warehouse, concrete, relay | 3 | 1 |
| House, clinic | 6 | 2 |
| Apartment | 14 | 5 |
| Civic hall (protected) | 30 | 10 |
| Walls, fences, barriers | 0 | 0 |

- **Protected sites.** Nobody fires on a protected building on their own initiative (`PROTECTED_ROE`, 20), so a cell in a hall
  can only be answered today by paying 30. A breach gives a third way. It stays an explicit order, never automatic.
- **Raze targets** cost nothing to breach, as they cost nothing to level (`razeExempt`). A breach does not complete a `raze`.
- **Breaching and then levelling** pays both.

---

## 6. The other side, versus and saves

**The enemy.** No change. The AI rule keeps to structures with no seats, so it never breaches a house. No enemy unit declares
`breach`. An enemy that throws the player's men out of houses would change the difficulty of every garrison mission, so it is
not proposed.

**Versus.**
- `breach_team` and `demo_squad` are on the KDF urban pick's menu (`data/doctrines/picks/kdf_urban.json`). No Sarim unit has
  `breach`, so an open order would help one side only.
- **Closed in every versus room at first**, by the shape formations used: one constant, read by the sender, which strips the
  mode, and by the receiving gate. `cleanCommand` (`protocol.ts:246`) must carry `mode`, and refuse an unknown value.
- **A stripped `mode` must drop the whole order.** Otherwise a breach becomes a demolition and levels the house.
- Opening it is a later decision with a fairness reading. Balance work is parked.

**Saves and the hash.**
- New state: `demoMode` (one byte a unit), `stBreached` (one byte a structure) and `breachLive`.
- All of it folds into `hash()` only behind `breachLive`, set by the first accepted breach order. A world that never breaches
  keeps its hash.
- The new snapshot rows move the schema digest, so older mid-mission saves are refused. The epoch (10 today) is raised once
  per promotion, with its history line and the old-save fixtures re-made.
- No randomness is added, and everything is integer or Q16.16.

---

## 7. The app and the picture

**The click.**
- **Tzinah team, on a building with an identified enemy inside:** right-click means breach. Today it means "walk in".
- **Tzinah team, on an empty building:** it garrisons, as today. If the enemy inside has not been identified, the click also
  garrisons: the interface must not give away a hidden cell.
- **Demo squad, on a building:** right-click still demolishes. A "Breach" button on the dock arms the other mode for one click.
- **Either team, on a wall or barrier:** right-click breaches that tile, under GH-73's label.
- The hover text gives the Conduct price before the click.

**The picture: no new art.** Buildings already take drawn holes (`units/building-holes.ts`, up to 6 a building). The `demolition`
row of `data/vfx/munitions.json` already has a `cut` hole 0.26 x 0.42 tiles, which is 0.8 x 1.3 m: a man-sized breach, taller
than wide. The new event asks for that hole on the face nearest the team, at ground level, with dust thrown inward.

**Words.** "Breach" is the one new player word. Button, hover, voice line and refusals go to the lead as copy.

---

## 8. Traps a builder will meet

1. **A demo squad that breaches and stays will level the house.** The automatic branch of `stepDemolition` (`sim.ts:13847` on)
   demolishes whatever a demolisher stands beside. It must skip a structure with `stBreached` set, unless ordered.
2. **Do not give `breach_team` the `demolish` ability** to reach the order. The same automatic branch would make it level
   every house it halts near. It needs `canBreach`, tested only on an ordered breach.
3. **`demoMode` must be written on every `demolish` order,** or an old breach mode sticks to the next demolition.
4. **`leaveStructure` picks the north-west exit.** The far-side exit is a separate argument, so ordinary exits do not move.
5. **`damageStructure` can destroy.** The 10% must be clamped before it is called.

---

## 9. Slices

| Slice | Class | What | Depends on |
|---|---|---|---|
| **S1** | R4 | `mode: 'breach'`, `canBreach`, `breach_time_s`, putting the men out, `stBreached`, the cover step, the event, the Conduct charge, the snapshot rows | Q1 to Q8 |
| **S2** | R1 | the versus gate, the click rules, dock button, cursor, voice, telemetry, the machine-player tools, the words | S1, copy approval, GH-73 B2 for the barrier label |
| **S3** | R2 | the hole and dust from `structureBreached` | S1 |
| **S4** | R3 | `breach` and 3 s on `breach_team`; the pilot mission and its playtest plan | S1, S2, S3 |

S1 ships dark: `demo_squad` already declares `breach`, but nothing sends the mode until S2. **The versus gate must land no
later than the first sender,** which is why it opens S2.

**Gates.** S1: sim-guard, the lead's label, `pnpm test:determinism` with the golden pins unmoved, one new pin world with a
breach in it, the snapshot census. S2: `validate:ui`, one browser check. S3: one capture beside the demolition hole. S4:
`validate:data`, `pnpm playtest` for the pilot and every mission that fields a breach team, `pnpm balance`.

**S1's tests, each shown red by the mutation beside it, then restored:**

| Test | Mutation |
|---|---|
| a breached house stands, with the enemy outside | call `destroyStructure` instead |
| the men come out on the far side | use `exitTile` |
| they are routed, not only out | skip `startRout` |
| a pinned team's clock restarts | drop the pinned reset for the breach mode |
| a demo squad left beside a breached house does not level it | drop the `stBreached` skip |
| a house at 5% hp survives a breach | drop the clamp |
| two worlds that differ only in `stBreached` hash differently | leave it out of the fold |
| a world with no breach order keeps the golden hash | set `breachLive` at start |
| breaching a hall costs 10, and a raze target 0 | bill the full penalty; drop `razeExempt` |

**Measured in S1:** how often a breach succeeds from 10 tiles away, alone, with smoke, and with a rifle squad drawing fire.
The time and the 10% are starting numbers.

**The pilot:** `jurf_nadi_3_clearance`. It fields both teams and places enemies in buildings.

---

## 10. Out of scope

- **Two enemy squads sharing one house unharmed (§1.3)** is a gap of its own. A breach refuses while a friend is inside, so it
  does not solve it. It needs its own issue.
- **Routed men staying inside a building (§1.3)** may be intended or not. The breach does not depend on the answer.
- Shooting a hole on purpose with a tank or a rocket; vehicles driving through a house; filling a hole; breaching a tunnel
  mouth.

---

## 11. Questions for the lead

Each has a recommendation. It holds if the lead says nothing.

**Q1. What is an opening in a building?**
- **Recommendation:** an entry (model B). It puts the enemy out and marks the building; nobody walks through. D13 said "partial
  footprints", and this drops them, because one tile is a quarter of most houses.
- **The other choice:** a lane that men walk through. It is a larger sim and renderer change, and it halves most houses.

**Q2. Which teams breach?**
- **Recommendation:** the Tzinah Breach Team in 3 s and the demo squad in 5 s. Not the D9, the robot carrier or Yahalom.

**Q3. What happens to the enemy inside?**
- **Recommendation:** thrown out of the far side, broken, with no damage from the charge.
- **The other choice:** they also lose some hit points. That adds a number to balance.

**Q4. What does it cost in Conduct?**
- **Recommendation:** a third of the price of levelling: 2 for a house, 5 for an apartment, 10 for a civic hall.

**Q5. May a protected building be breached?**
- **Recommendation:** yes, on an explicit order, at that price. Today the only answer to a cell in a hall costs 30.

**Q6. What about a crew in a sandbag post?**
- **Recommendation:** leave it: the post falls and the crew with it, as today. It is one tile, with no building to keep.

**Q7. Does an opened building protect less afterwards?**
- **Recommendation:** yes, one step of cover, for whoever holds it. It gives the breach a lasting mark at almost no cost.

**Q8. Is it a mode of the demolish order, or a new order?**
- **Recommendation:** a mode. Every cancel rule already works.

**Q9. Does the team walk in by itself after the breach?**
- **Recommendation:** no. It holds its place and the player orders it in. The men it put out are still close.

**Q10. What does a right-click mean?**
- **Recommendation:** breach for the Tzinah team on a building with an identified enemy; demolish for the demo squad, with
  breach on a button.

**Q11. Is it open in versus?**
- **Recommendation:** closed at first. Only the KDF has teams for it.

**Q12. Which mission shows it first?**
- **Recommendation:** Jurf Nadi III.
