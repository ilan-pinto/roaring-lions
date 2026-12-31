# Special units in more skirmish matches (GH-3345)

**Status:** design only (R0). No rule, code, data or text changes with this note. `offlineSpecialsAllowed` is as it is on `dev`.

**Written against:** `dev` at ed4ac7fb3 (v0.142.1).

**Builds on:** GH-2362 (the lead's ruling of 15 December, option B: owned specials on the camp menu, KDF against the computer's
Sarim, annihilation only), GH-2045 (rooms keep the standard kit), GH-2058 (the Skirmish screen), GH-3296 (the computer's levels)
and GH-3051 (the Sarim camp menu, ruled 22 December).

**Measured with:** 18,612 headless matches on seeds nobody has used (section 5 and the appendix). No browser.

---

## 0. The short version

1. **Thirteen kinds of match start from the Skirmish screen. Three are open to special units, ten are closed.** The screen only
   starts matches won by annihilation. Eighteen more kinds, won by points, flag or camp, start from the versus screen's "Play a
   computer commander" button. All eighteen are closed.
2. **Only one kind of match has a camp to build from: KDF against Sarim, to annihilation.** That is the open kind. In every
   other kind both sides start with a placed force and there is no menu and no purse. So "opening" them cannot mean the camp
   menu. The units have to be in the starting force.
3. **Adding the units to the starting force for free is too strong.** Against Hard, in KDF against KDF, the stand-in player's
   wins go from 59% to 93%.
4. **A one-for-one swap is mild.** Each special takes the place of the standard unit it resembles. Against Hard the wins go
   from 59% to 73%. If the computer makes the same swaps, they stay where they were: 57%.
5. **On the camp menu, where they are allowed today, owning them changes little** for a player who buys the way the computer
   does: 22% to 25% against Hard. The medic team is on every KDF camp menu already, so eleven of the twelve add something
   there, not twelve.
6. **The computer cannot use half of them.** Its commander only moves, attack-moves and builds. It never marks a target,
   demolishes, lays smoke or rescues, and it never saves up for a dear unit.
7. **A skirmish result feeds no ranking, no recorded result and no coins.** Checked again in the code (section 8).

**Recommendation (one):** open every match without a camp to a **one-for-one swap**, for a player on KDF, against the computer
only. In KDF against KDF **the computer makes the same swaps**, so "the same force on both sides" stays true and the levels
keep their meaning. Leave the open kind as it is. Nothing for Sarim and nothing on the computer's camp menu this round, and
say so plainly on the screen. Three slices, sections 10 and 11. Six questions for the lead, section 13.

---

## 1. Today's rule

One function decides: `offlineSpecialsAllowed` in `packages/net/src/config.ts`. All of these must hold:

| Clause | In plain words |
|---|---|
| the match is offline | it carries the offline match code, so no room and no friend match |
| the seat is a human on KDF | every special in the Stores is a KDF unit |
| the other seat is the computer | |
| `economyRoom` | the two sides are different factions **and** the match is won by annihilation; only then is there a camp, a purse and a menu |
| no field works | a works room prices its own menu |

Three walls enforce it. The app writes owned specials onto the seat only where the rule allows (`offlineConfig`).
`validateConfig` refuses them anywhere else, which is what keeps a room clean. And `buildMatchWorld` adds them to the camp menu
only for the seat the rule names.

The **camp menu is the only way in today.** The starting force is a fixed table (`versus-force.ts`); the only thing a match
can do to it is leave units at home, which is how Easy and Medium work.

## 2. Every match a player can start against the computer

There are two doors. Both end in the same function (`playComputer`), which passes the player's owned specials along.

**Door 1, the Skirmish screen:** map, side and level (Easy, Medium, Hard). It has no "how it is won" choice, so every match it
starts is won by annihilation.

| Map | Sides | Won by | Specials today | What stops them |
|---|---|---|---|---|
| Tel Marum, Wadi Tarfan, Wadi Tarfan (large) | KDF against Sarim | annihilation | **allowed**, on the camp menu | nothing |
| the same three | Sarim against KDF | annihilation | no | the player is Sarim; there is a camp and a menu, but no Sarim special exists |
| those three, and Beit Sahwan Outskirts, Milh Flats, Milh Flats (large), Rujm Sawda | KDF against KDF | annihilation | no | same faction, so no camp, no purse and no menu; both sides start with the same placed force |

That is 13 kinds: 3 open, 10 closed. The Long Crest shows on the screen as closed to the computer altogether, with its reason.

**Door 2, the versus screen's "Play a computer commander" button.** It can start the 13 above and 18 more, won another way. It
has no level: the computer plays its whole force.

| Maps | Sides | Won by | Specials today | What stops them |
|---|---|---|---|---|
| all seven | KDF against KDF | points | no | no camp (same faction, and a goal match never has one) |
| Milh Flats (large), Rujm Sawda, Wadi Tarfan, Wadi Tarfan (large) | KDF against KDF | flag | no | no camp |
| Milh Flats, Wadi Tarfan, Wadi Tarfan (large) | KDF against KDF | camp | no | no camp |
| Wadi Tarfan, Wadi Tarfan (large) | KDF against Sarim | camp | no | a goal match has no camp, even with two factions |
| Wadi Tarfan, Wadi Tarfan (large) | Sarim against KDF | camp | no | no camp, and the player is Sarim |

In all 31 kinds: 3 open, 28 closed. Of the 28, **23 have the player on KDF with no camp**, 3 have a camp with the player on
Sarim, and 2 have neither.

## 3. The twelve units

These are the units whose only gate is a price in the Stores.

| Unit | Logistics | What it is worth for | Stands in for (section 4) |
|---|---|---|---|
| Lavi Ambush Tank | 960 | a tank, fights on its own | Lavi MBT, 906 |
| Peten Gunship | 450 | a gunship, fights on its own | AH-64 Peten, 402 |
| Chomet Grenadier Squad | 320 | infantry, fights on its own | Rifle Squad, 292 |
| Zaron Missile Team | 265 | long reach (24 tiles), weak up close | Spike AT Team, 236 |
| Te'o Howitzer | 400 | long reach (28 tiles) | 60mm Mortar Team, 209 |
| Te'o Cluster Howitzer | 400 | long reach (24 tiles), area | none: the force has one mortar team |
| Shmamit Deep Recon Team | 290 | marks targets and tunnels; light carbines | Shoded Jeep, 317 |
| Chadaf Recon Robot | 190 | marks targets and tunnels; unarmed | Recon Drone, 210 |
| Shiryonan Demolition Carrier | 680 | demolishes; a light gun | D9 Dov, 586 |
| Nemala Medic Team | 295 | rescues the wounded | none |
| Pered Armoured Ambulance | 540 | carries the wounded; unarmed | none |
| Nachlieli Medevac | 330 | carries the wounded; unarmed | none |

Three facts that shape the rest:

- **The medic team is on the KDF camp menu in every match with a camp** (the lead, 3 November). Owning it adds nothing there.
- **Six of the twelve are worth their price only through an order** (mark, demolish, rescue, load). The other six fight on an
  attack-move alone.
- The nine non-medical units cost 3,955 logistics together. The standard KDF starting force is 15 units worth 6,664. Adding all nine
  for free makes the force 59% bigger.

## 4. What opening each closed kind takes

### 4.1 A match with no camp, player on KDF (23 kinds)

The units must be in the starting force. Three ways were measured.

| Way | What it means | Verdict |
|---|---|---|
| **Add** | every owned special joins the force for free | too strong (section 5.1): 59% to 93% against Hard |
| **Swap** | a special takes the place of the standard unit it resembles; eight pairs, the force grows by 397 logistics, 6% | mild: 59% to 73% against Hard |
| **Swap, both sides** | the same, and in KDF against KDF the computer makes the same swaps | level: 59% to 57% |

The swap is the idea the campaign already uses ("Replaces the {base} in {mission}"), so the Stores can say it in words the
player has met. Four units have no partner: the cluster howitzer and the three medical units. They stay menu-only.

What the build needs: a new field on a seat for the swaps, since `unlocks` means "on the camp menu"; a small data table of the
eight pairs; `validateConfig` refusing the field anywhere but an offline match against the computer; and `versus-force.ts`
placing the special in its partner's slot. A level leaves its units at home first and the swap applies to what is left, so
an Easy computer, which has no Lavi, fields no ambush tank.

**Won another way than by annihilation** needs nothing more than this: those kinds are closed only because they have no camp.
The swap was measured in all three goal modes (section 5.2).

**KDF against KDF** needs one decision more: whether the computer swaps too. Section 5.1 has both numbers.

### 4.2 A match with a camp, player on Sarim (3 kinds)

Nothing can open these today, because there is nothing to put on the menu. Section 7.

### 4.3 The open kind

It stays as it is. Section 5.3 measures how much it gives.

## 5. The measurements

**How.** Each match is the real offline skirmish, built by the same code the lobby uses, played headless. The computer is
armed as the lobby arms it at each level. **The player is a stand-in: the shipped commander playing the human seat**, once
with Hard's brain and once with Easy's. The scripted players of the ladder (GH-3296) never build, so they could not show a
camp menu at all. Seeds are 334500 upward, used by no earlier run. A "win" is the player's. Twelve seeds a cell unless said.

**How far to trust a number.** With 168 games in a cell, two cells differ for real when they are more than about 8 points
apart. With 96 games, 10 points; with 48, 14; with 24, 20.

**What the stand-in cannot show.** It never uses an ability, so the two recon units, the demolition carrier and the medical
three are under-read: a person gets more from them. It also buys like the computer, not like a person.

### 5.1 KDF against KDF, annihilation (seven maps; the Skirmish screen)

168 games a cell: 7 maps, 12 seeds, both stand-ins.

| The player's force | vs Easy | vs Medium | vs Hard |
|---|---|---|---|
| standard kit (today) | 99% | 84% | 59% |
| swap eight for eight | 98% | 92% | 73% |
| **swap, and the computer makes the same swaps** | **96%** | **88%** | **57%** |
| add two for free (ambush tank and howitzer) | 100% | 96% | 86% |
| add all nine for free | 99% | 98% | 93% |
| both sides add all nine | 82% | 72% | 54% |
| only the computer adds all nine | 35% | 15% | 4% |

Read: the swap on both sides leaves all three levels where they are. The swap for the player alone makes Hard 14 points
easier and Medium 8. Adding for free breaks Hard. When both sides add nine, Easy and Medium get **harder** (99% to 82%, 84% to
72%), because the units a level leaves at home become a smaller share of the computer's force.

One unit added for free, against Hard (59% with none): ambush tank 84%, demolition carrier 71%, recon robot 68%, missile team
68%, gunship 67%, howitzer 63%, recon team 62%, cluster howitzer 62%, grenadiers 61%. The ambush tank stands out: it is a
third tank. The last four are inside what the game count can tell apart from no change.

### 5.2 The goal modes (the versus screen's button)

These kinds have no level at their door today. They were played at all three levels anyway, so the table shows what a level
picker there would give.

| Kind | Games a cell | Standard kit | Swap (player only) | Add nine | Only the computer adds nine |
|---|---|---|---|---|---|
| KDF against KDF, points (7 maps) | 168 | 98 / 88 / 62 | 98 / 93 / 67 | 99 / 100 / 97 | 38 / 21 / 10 |
| KDF against KDF, flag (4 maps) | 96 | 100 / 94 / 50 | 100 / 90 / 51 | 100 / 100 / 98 | 39 / 12 / 3 |
| KDF against KDF, camp (3 maps) | 72 | 100 / 78 / 72 | 99 / 92 / 62 | 100 / 100 / 93 | 24 / 14 / 7 |
| KDF against Sarim, camp (2 maps) | 48 | 77 / 46 / 44 | 85 / 67 / 67 | 100 / 100 / 100 | not played |

Each cell is the player's wins in percent against Easy / Medium / Hard.

Read: in KDF against KDF the swap moves a goal match by 5 points up to 10 points down against Hard, inside what the game
count can tell apart. **KDF against Sarim, camp, is the one kind that gets clearly easier: about 20 points against Medium and
Hard.** There the computer is Sarim and has nothing to swap back.

### 5.3 KDF against Sarim, annihilation (the kind that is open today)

40 games a cell: 16 seeds on Tel Marum and on Wadi Tarfan, 8 on Wadi Tarfan (large); the Hard stand-in.

| What the player may buy | vs Easy | vs Medium | vs Hard |
|---|---|---|---|
| the standard menu (owns nothing) | 78% | 70% | 22% |
| all twelve on the menu, buying as the computer buys | 80% | 70% | 25% |
| all twelve, saving only for the Te'o Howitzer | 75% | 62% | 38% |
| all twelve, saving only for the cluster howitzer | 72% | 62% | 30% |
| all twelve, saving only for one of the other six | 72 to 80% | 62 to 72% | 22 to 28% |
| for comparison: saving only for one standard unit (five tried) | 72 to 78% | 68 to 72% | 22 to 28% |

Read: the open kind gives a player who buys like the computer almost nothing. With all twelve on the menu the stand-in bought,
a game, 1.0 recon team, 0.3 gunship, 0.3 missile team and almost no howitzer, because the commander never saves. Saving for
the long-range howitzer is the only thing that may be a real gain (Tel Marum against Hard: 5 wins of 16 became 10), and on
the large map the same habit lost games (10 wins of 24 became 2), because nothing else got bought.

Two cautions. 95 of the 120 standard-menu games ran to the 25-minute cap and were decided on the value still standing; the
stand-in rarely finishes the job, and a person would. And a person can mark targets for the howitzers, which the stand-in
cannot.

### 5.4 The three medical units

They do not fight, so the measure is men, not wins: of the player's men who fall, how many bleed out, how many a medic
stabilises, how many reach the aid post and how many return to the fight. Each unit was added to the starting force and kept
five tiles behind the troops. Averages a game, the Hard stand-in.

| Match | Added | Fall | Bleed out | Stabilised | Reach the aid post | Return |
|---|---|---|---|---|---|---|
| with a camp (2 maps, 72 games) | nothing | 8.7 | 7.4 | 0 | 0 | 0 |
| | medic team | 9.3 | 7.0 | 0.3 | 0.3 | 0.04 |
| | ambulance | 8.8 | 7.3 | 0 | 0 | 0 |
| | medevac | 8.7 | 7.2 | 0 | 0 | 0 |
| | all three | 8.8 | 6.7 | 0.7 | 0 | 0 |
| no camp (3 maps, 108 games) | nothing | 7.2 | 2.7 | 0 | 0 | 0 |
| | medic team | 7.4 | 2.0 | 0.4 | 0 | 0 |
| | ambulance | 7.3 | 2.6 | 0 | 0 | 0 |
| | medevac | 7.3 | 2.5 | 0 | 0 | 0 |
| | all three | 7.2 | 1.8 | 0.6 | 0 | 0 |

Read:

- **Where there is no camp there is no aid post, so nobody is ever admitted or returns.** A medic team still stops men
  bleeding. The two vehicles have nowhere to take anyone.
- **The ambulance and the medevac do nothing without an order.** The stand-in gives them none, so their rows are a floor, not a
  verdict. With all three present nobody reached the aid post, against 0.3 a game with the medic team alone. My reading, not
  checked: the men were handed to a vehicle that the stand-in never sent home.
- The medic team saves about half a man a game in the stand-in's hands. A person who steers it does better; the versus
  probe's rescue arm (production numbers, section 6) is the existing read of that.
- The win rates in these runs moved too (60% to 75% with the ambulance added). The units were added for free, and a match that
  runs to the cap is decided on the value still standing, so that is not the ambulance winning fights.

So the medical three stay where they work: on the camp menu of a match that has a camp. They take no part in the swap.

## 6. May the computer field special units?

Three cases, all measured.

| Case | Result | Verdict |
|---|---|---|
| The twelve on a KDF computer's camp menu (the player is Sarim; 48 games a cell) | the player's wins: 100 / 90 / 65 became 100 / 90 / 69. The computer bought, a game, 0.7 recon team, 0.2 gunship, 0.1 howitzer | no effect: it cannot use the menu |
| Nine added to its starting force for free | the player's wins fall to 35 / 15 / 4 (KDF against KDF) and 25 / 17 / 0 (the player on Sarim, camp) | far too strong |
| The same swaps as the player, in KDF against KDF | 96 / 88 / 57 against 99 / 84 / 59 | fair, and needs nothing new from the commander |

**What the commander would need to use them sensibly on a camp menu:**

1. **A buying rule that saves.** Today it buys, for each free line, the armed unit it is shortest of among those it can
   afford now. It never waits, so it buys the cheap recon team and almost never a howitzer or the ambush tank.
2. **Orders it does not have.** It gives only move, attack-move and build. Marking (both recon units), demolition (the
   carrier), smoke, rescue and loading (the medical three) are all beyond it. Six of the twelve are bodies in its hands.
3. **A place for units that must not lead.** The howitzers and the missile team want to stand off; an unarmed robot or
   ambulance wants to stay behind the group. Today everything walks with the group.

Each of those is commander work with its own gate (the commander probe and the ladder of GH-3296). None of it is needed for
the recommendation: a swapped unit is placed, not bought, and the measurement says the commander holds its level with them.

## 7. Playing as Sarim

Every special in the Stores is KDF. No Sarim unit carries a price. The Sarim camp menu has six units today and twelve once
GH-3051 lands.

| Path | What it needs | Size |
|---|---|---|
| **Say it plainly and do nothing** | one sentence on the Skirmish screen | none |
| A Sarim shelf from units that already ship | Sarim ships 16 fighting units and 12 will be on the camp menu after GH-3051. The few left over are off it by ruling (the Charge Squad on 19 November; the Drone Swarm is held). So there is no ready-made shelf: it would take a new ruling on those units, coin prices, a Sarim section in the Stores and a fairness read | medium, and a pricing and Stores ruling before it is a build |
| New Sarim specials | new units, new art (the lead's numbers first), prices, balance | large |
| Let a Sarim player field KDF specials | nothing new | not offered: it breaks the fiction and the mirror |

Recommended now: the first row. A Sarim shelf is worth its own design once GH-3051 has landed.

## 8. No ranking, no recorded result, no coins

Read again in the code at ed4ac7fb3:

| Claim | Where it holds |
|---|---|
| An offline match never reports a result | `main.ts` builds the reporting room only from a network transport, so offline it is `null`; `reportOver` in `packages/app/src/net/outcome.ts` returns at once on a `null` room |
| It makes no network call at all | `computer-seat.test.ts` asserts zero fetch, socket, request and beacon calls through a whole computer match |
| No coins and no credits | every payment sits under the `missionEnd` branch in `main.ts` and needs a mission with a ledger; a match against the computer never has a mission (`main.ts` refuses a mission id beside a match) |
| The end screen writes nothing | `net-end.ts`, pinned by `net-end.test.ts`: no ledger, no account, no credits, no save |
| Even online, a human-and-computer room records nothing | `room-core.ts` returns no record when the seats are one computer and one human |
| No ranking exists to feed | `ranked-fence.test.ts` proves the rating code is imported by nothing |
| The Stores already say so | "Replays, Conduct points and versus matches pay no coins." |

**One gap:** no test plays an offline skirmish to its end through the app and then asserts the wallet, the account and the
ledger are byte for byte what they were. Each guard is tested on its own. Slice S3 adds the missing test.

So "easier" here costs nobody anything. It only decides whether Easy, Medium and Hard still mean what the screen says.

## 9. Options, and the one recommended

| Option | For | Against |
|---|---|---|
| A. Leave it | no work | the request stands unanswered; 28 of 31 kinds stay closed |
| B. Add owned specials to the force for free | simplest to build and to explain | Hard stops being hard (59% to 93%) |
| C. Swap, player only | mild; the player feels the purchase | KDF against KDF is no longer "the same force on both sides"; Hard is 14 points easier |
| **D. Swap; in KDF against KDF the computer swaps too** | levels unchanged (57% against 59%); the mirror stays a mirror; the player fights with and against the units they bought | KDF against Sarim, camp, still gets about 20 points easier, since Sarim has nothing to swap |
| E. Give the computer the camp menu too | symmetric on paper | measured: no effect until the commander is taught to buy and to use them |

**Recommended: D.**

- Where the match has a camp (KDF against Sarim, annihilation): the camp menu, as today.
- Where it has none and the player is on KDF: each owned special the player ticks takes its partner's place. Eight can swap.
- In KDF against KDF the computer makes the same swaps, after its level has left its units at home.
- The cluster howitzer and the three medical units stay menu-only.
- Playing as Sarim fields the standard kit, and the screen says so.
- Rooms and matches with a friend are untouched (GH-2362, GH-2045). The design found no reason to touch them.

## 10. The build slices

| Slice | Class | Size | What | Depends on |
|---|---|---|---|---|
| **S1** | R1 (app and `packages/net`) | medium: about 6 files and their tests | the swap field on a seat, the data table of eight pairs with its schema, `validateConfig`, placing the special in its partner's slot, the computer's matching swaps in KDF against KDF | the ruling on Q1 to Q3 |
| **S2** | R1 (app, UI) | small to medium: the Skirmish screen, the Stores line, five locale files | a tick list on the Skirmish setup ("Field from the Stores": each owned special and what it replaces, all ticked at first), the two texts of section 12, the Stores line per unit | S1, copy approval |
| **S3** | R1 (tools) | small to medium | the trial of this note as a report-only command (`pnpm skirmish:probe`), playing through the real field so it needs no patch; and the missing end-to-end test of section 8 | S1 |

Nothing reaches a player until S2, so S1 can land and be measured first.

**Gates.**

- S1: a test that a room config carrying the swap field is refused, shown red by dropping the offline clause; a test that a
  swap naming a unit with no partner, or a partner the level left at home, is refused; a test that the standard force is
  byte for byte today's when the field is absent. S1 touches no sim code, so the determinism pins must not move.
- S2: `validate:ui`, the missing-keys read, one browser check on its own port.
- S3: the probe prints the tables of section 5 from fresh seeds; S1 passes if "swap, both sides" stays within 8 points of
  "standard kit" at every level over the seven maps.

**S1 as built (GH-3349).**

- The field is `SeatConfig.swaps`: the specials a seat fields, absent for the standard force. An empty list is refused, so
  "none" has one spelling.
- The room guard has two halves. `packages/net` knows where a swap may ride (`offlineSwapsAllowed`: the offline code, no
  camp, a KDF seat facing the computer, and a computer's seat naming nothing the player's seat does not). The app knows the
  pairs and the force (`swapsRefusal` in `packages/app/src/net/offline-swaps.ts`): a unit with no partner, a partner the
  seat's level left at home, and a computer that makes fewer swaps than it can. `buildMatchWorld` throws on a refused
  config, so a swap is never quietly dropped.
- The pairs are `data/computer/swaps.json`. `validate:data` holds each special to a Store special and each base to a
  placement of the KDF placed force.
- `versusForceOf` puts the special on the FIRST placement of its partner that the level left, on that placement's own
  offsets. Entity ids and every other placement stay where they were; the assembly layout then seats the body by its own
  class (`tools/src/skirmish_swaps_layout.test.ts`: no overlap on the nine kinds, at every level).
- `offlineConfig` takes the player's picks as `OfflineRequest.swaps`. **Absent means no swap**, although the shell already
  hands over what the player owns: S2's tick list is what passes it, so nothing reaches a player before S2.
- A replay of a match with swaps keeps the offline word, like one with camp-menu specials, so its config still validates.

**S2 as built (GH-3350).**

- One tick list behind both doors (`packages/app/src/ui/skirmish-specials.ts`): step 4 of the Skirmish screen, and the
  versus screen's computer section, above its button. Each row is a native checkbox inside its label, so a mouse, a finger
  and the keyboard all tick it. Every row starts ticked, and a tick is kept while the screen is up.
- What the list offers is plain data (`skirmish-specials-model.ts`): a camp match lists every owned special ("Joins your
  camp menu"); a match with no camp lists the owned ones with a partner ("Replaces the ...") and names the rest as staying
  home; as Sarim there is no list, and one line says the standard kit is fielded. It decides nothing: a test builds the real
  config for each of the 31 kinds and holds what the screen says to what that config carries.
- The screens send the ticked ids (`specials`). The shell turns them into the request with the account's own list
  (`fieldedRequest`): a screen cannot grant a unit. The ticks go on as both `owned` and `swaps`; which one a match reads is
  still `offlineConfig`'s rule. So in a camp match an unticked special now stays off the camp menu.
- The Stores line for the eight with a partner is a second key, `stores.adds.where.skirmishSwap`.
- The lead approved the screen, every text and the release line on 30 Dec ("Approve all", on GH-3350). "Easier" is said
  only against Sarim, where the probe measured it.
  The paragraph under the title is now two short sentences, not section 12's draft: the list says the rest.
- Not built: a tick remembered between visits, and "How it is won" on the Skirmish screen.

**Not in these slices, each its own later piece:**

| Piece | Size | Why later |
|---|---|---|
| "How it is won" on the Skirmish screen, so the 18 goal kinds get a level | medium | a screen change of its own; the swap already reaches them through the versus screen's button |
| The commander buys and uses specials from a camp menu | large | three separate skills (section 6), each with a probe gate |
| A Sarim shelf | medium to large | a pricing ruling first (section 7) |

## 11. What changes for the player

Today, of 13 kinds on the Skirmish screen, 3 field what the player bought. After S1 and S2, 10 do: every kind where the
player is on KDF. The three Sarim kinds say why not. Through the versus screen's button the count goes from 3 of 31 to 26.

## 12. Text drafts

These are the design's first drafts, kept for the record. The texts that ship are the eleven the lead approved on 30 Dec
(his comment on GH-3350); `packages/app/src/i18n/en.json` holds them, and section 10's as-built notes say what changed.

`skirmish.specials`, today:

> Special forces you own from the Stores join your camp menu only when you play as KDF against Sarim, to annihilation. Every
> other match fields the standard kit.

Draft:

> Special forces you own from the Stores fight when you play as KDF. Against Sarim, to annihilation, they join your camp menu.
> In a match with no camp, each one you tick takes the place of a standard unit, and against KDF the computer makes the same
> swaps. As Sarim you field the standard kit.

`stores.adds.where.skirmish`, today:

> Also on your camp menu when you play KDF against the computer in skirmish, to annihilation, never in a room

Draft, for the eight units with a partner:

> Also in skirmish when you play KDF against the computer: on your camp menu, or in place of the {base} where there is no
> camp. Never in a room

The four units with no partner keep today's line unchanged, so the build needs a second key beside this one.

`skirmish.setup.mirror.blurb` ("KDF against KDF: the same force on both sides") stays true under the recommendation and does
not change. Under option C it would have to.

## 13. Questions for the lead

| | Question | Recommended |
|---|---|---|
| Q1 | In a match with no camp: swap, or add for free? | swap |
| Q2 | In KDF against KDF, does the computer make the same swaps? | yes. Without it Hard is 14 points easier and the mirror blurb is no longer true |
| Q3 | KDF against Sarim, camp (two maps, the versus screen's button only): accept about 20 points easier against Medium and Hard, or keep it closed? | open it: one rule for every KDF match, and it pays and records nothing |
| Q4 | Does the versus screen's "Play a computer commander" button field the same ticked swaps, or the standard kit? | the same: one rule behind both doors, as today |
| Q5 | The cluster howitzer and the three medical units have no partner. Menu-only? | yes |
| Q6 | Sarim: say plainly that it fields the standard kit, and take a Sarim shelf as its own design after GH-3051? | yes |

## 14. What was not measured

- A person. Every number is one commander against another. The stand-in uses no ability and buys like the computer.
- "Swap, both sides" in the three goal modes. It was played to annihilation only, on all seven maps. (Measured since, by
  the probe: section 15.)
- The Long Crest, which is closed to the computer.
- KDF against Sarim to annihilation on Wadi Tarfan (large) has 8 seeds a cell, not 16: a match there takes about ten seconds.
- Anything in a browser. No screen was opened.

---

## 15. The probe's reading (GH-3351, S3)

`pnpm skirmish:probe` plays the tables of section 5 that the game itself can play, through the real swap field and the real
camp menu, with no patch. It is report only. Each match is the shipped offline skirmish with the computer's seat armed by
`offlineMatch`; the player is the same stand-in as in section 5.

The run: `pnpm skirmish:probe -- --jobs=2 --out=<json>`, 3,528 games, seeds 335100 to 335111 (12 a cell; used by no earlier
run), 1,244 seconds on two jobs. `pnpm skirmish:probe -- --from=<json>` prints the tables again from the saved games.

Each cell is the player's wins against Easy / Medium / Hard, and the swap row less the standard row in points.

| Table | Games a cell | Standard kit | Swap | Difference |
|---|---|---|---|---|
| KDF against KDF, annihilation (7 maps) | 168 | 99 / 83 / 61 | 93 / 83 / 59 | -6.0 / 0.0 / -2.4 |
| KDF against KDF, points (7 maps) | 168 | 96 / 84 / 65 | 94 / 78 / 60 | -2.4 / -6.0 / -6.0 |
| KDF against KDF, flag (4 maps) | 96 | 100 / 94 / 48 | 100 / 83 / 57 | 0.0 / -10.4 / +9.4 |
| KDF against KDF, camp (3 maps) | 72 | 99 / 83 / 65 | 93 / 86 / 57 | -5.6 / +2.8 / -8.3 |
| KDF against Sarim, camp (2 maps) | 48 | 71 / 42 / 46 | 92 / 58 / 69 | +20.8 / +16.7 / +22.9 |
| KDF against Sarim, annihilation: the camp menu (3 maps) | 36 | 86 / 53 / 25 | 86 / 56 / 25 | 0.0 / +2.8 / 0.0 |

In KDF against KDF the swap is on both sides, by the rule. In the last row "swap" is all twelve on the camp menu.

Read:

- **The S3 gate holds.** Over the seven maps, with the swap on both sides, every level is within 8 points of the standard
  force. So does the points race.
- **Flag and camp are outside 8 points at some levels and inside what their games can tell apart.** Flag has 96 games a
  cell (about 11 points) and reads -10.4 against Medium and +9.4 against Hard, in opposite directions. Camp has 72 (about
  12 points) and reads -8.3 against Hard. Neither is a finding at this count; more seeds would settle them.
- **Easy gets a little harder for the player, not easier** (99% to 93% to annihilation and to the camp). The Easy computer
  keeps its level's handicap and gains seven specials.
- KDF against Sarim to the camp is about 20 points easier at every level, as section 5.2 found and the lead accepted.
- The camp menu changes nothing in the stand-in's hands, as section 5.3 found.

Not played, because the game has no input for them: the "add for free" rows, the one-unit rows, the "save for one unit" rows
and the medical table. Those came from the trial patch of the appendix.

**No reward, end to end.** `packages/app/src/net/offline-no-reward.test.ts` closes the gap of section 8: it plays an offline
match with swaps to a win and then walks the shell's end-of-match steps, with a wallet, an account, a ledger, the saves and
the settings in a counting storage and every network door counted. Nothing is written and nothing is called. The guard that
an offline match has no room to report to is now a function of its own (`reportingRoom`), so the test can drop it.

## Appendix: the trial, so it can be run again

**Switches.** A local patch, never committed, gave `buildMatchWorld` three optional inputs, each by side: units on a side's
camp menu; units added to a side's placed force (placed in a rear row after both standard tables, so no standard unit's id
moved); and units a side leaves at home beside its level's. A swap is one of the second and one of the third. With no input
the world is today's. The script played one offline match a call with the shipped commander on the human seat, and wrote one
line a game: map, sides, mode, level, arm, seed, who won and how, ticks, what each side built, the value standing at the end,
and the wound events on the player's side. Both are kept outside the repository; S3 replaces them.

**Seeds.** Base 334500. Seed `n` of a cell is 334500 + n. 12 a cell (334500 to 334511) everywhere except: KDF against Sarim to
annihilation and Sarim against KDF to annihilation, 16 (to 334515) on Tel Marum and Wadi Tarfan; Wadi Tarfan (large) to
annihilation as KDF, 8 (to 334507). Earlier runs used 4000 to 4287, 9000 to 9287, 89000 upward and 1000 + 7919n; none of
those was used here.

**The swap arm.** In: Lavi Ambush Tank, Peten Gunship, Chomet Grenadier Squad, Zaron Missile Team, Te'o Howitzer, Shmamit Deep
Recon Team, Chadaf Recon Robot, Shiryonan Demolition Carrier. Out, one each: Lavi MBT, AH-64 Peten, Rifle Squad, Spike AT
Team, 60mm Mortar Team, Shoded Jeep, Recon Drone, D9 Dov. For the computer on Medium the level's one Lavi and the swap's one
both stay home; on Easy both Lavis are home already, so it makes seven swaps and fields no ambush tank.

**Games.**

| Run | Cells | Arms | Games |
|---|---|---|---|
| KDF against KDF, annihilation | 7 maps, 3 levels, 2 stand-ins | standard, add nine, swap, both add nine, computer adds nine | 2,520 |
| the same, later arms | the same | swap both sides, add two | 1,008 |
| KDF against KDF, points, flag, camp | 14 map and mode pairs, 3 levels, 2 stand-ins | the first five arms | 5,040 |
| KDF against Sarim, camp | 2 maps, 3 levels, 2 stand-ins | standard, add nine, swap | 432 |
| one special added | the 7 annihilation maps and the 2 camp maps, 3 levels, 2 stand-ins | standard and nine single units | 6,480 |
| KDF against Sarim, annihilation | 3 maps, 3 levels, Hard stand-in | standard, the menu, eight "save for one special", five "save for one standard unit" | 1,800 |
| Sarim against KDF, annihilation | 3 maps, 3 levels | standard, the twelve on the computer's menu | 288 |
| Sarim against KDF, camp | 2 maps, 3 levels | standard, computer adds nine | 144 |
| medical, with a camp | 2 maps, 3 levels | nothing, medic team, ambulance, medevac, all three | 360 |
| medical, no camp | 3 maps, 3 levels | the same five | 540 |
| | | **all** | **18,612** |

No game failed. Two runs were stopped early for being too slow and were thrown away whole and run again from the first seed;
no table joins two halves.
