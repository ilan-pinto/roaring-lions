# Where the lobby seats the computer (GH-1390)

**Status (20 Nov 2026):** the lobby offers "Play a basic computer opponent" on **all 31** cells a versus room can play (it was 7, then 25: the lead ruled on 20 Nov that a
guard held at home is not a stall, which opened the last six; see "The 20 Nov re-read"). Until that ruling six were closed, and the table below keeps the 18 Nov reading. The table is `packages/app/src/net/computer/open-cells.ts`; the evidence is `pnpm commander:probe` (method and the earlier matrix:
`commander-coverage.md`). No `tuning.ts`, no unit data, no sim change.

## The rule

A **cell** is a ground, the human's pairing (`mirror`, `kdf` or `sarim`; the computer plays the other faction) and a win mode (annihilation or a mode read fair there).
The lobby seats the computer at **seat 1** (the human is the host end), so only the probe's games with the commander at seat 1 decide a cell. A cell is **open** when
every one of those games was played, the seat gave an order, and **no game had the away-from-home stall** (60 s with no order while an able, idle unit stood by BEYOND the home radius, `RUSH_HOME_TILES`, of the camp; units standing in an income zone the seat holds are not idle). Before 20 Nov any idle unit counted, at home or away. A cell the
table does not list is closed, so a new ground or mode stays closed until the probe has read it (`open-cells.test.ts` fails on a cell that is in neither list).

Two judgements, for the lead to overrule:

1. **"No order for 60 s" is read as the idle-unit stall, not the literal one.** The literal reading fires in about 83% of games (845 of 992 in the first matrix) including every mirror cell (a seat in a firefight is
   silent by design), so under it nothing could open. The idle-unit reading is the one that means the seat stopped playing. The literal count is in the table.
2. **One stalled game closes a cell.** Tel Marum KDF and Sarim annihilation each had 1 of 48 and are closed on that; they are also the cells where the clock decides most
   games (`time` 38 and 31 of 48). The other four economy cells stalled in 28 to 39 of 48.

## The table (commander at seat 1, slice 1, vs `passive` and `rush`; 8 seeds a baseline on the four mirror-only grounds, 24 on Tel Marum, Wadi Tarfan and Wadi Tarfan (large))

| map | human plays | win mode | games | stopped playing (idle) | literal 60 s | decided by | verdict |
|---|---|---|---|---|---|---|---|
| beit_sahwan_outskirts | mirror | annihilation | 16 | 0 | 11 | annihilation 16 | open |
| beit_sahwan_outskirts | mirror | points | 16 | 0 | 14 | objective/points 9, annihilation 7 | open |
| milh_flats_l | mirror | annihilation | 16 | 0 | 16 | annihilation 15, time 1 | open |
| milh_flats_l | mirror | flag | 16 | 0 | 16 | annihilation 16 | open |
| milh_flats_l | mirror | points | 16 | 0 | 15 | objective/points 13, annihilation 3 | open |
| milh_flats | mirror | annihilation | 16 | 0 | 14 | annihilation 16 | open |
| milh_flats | mirror | camp | 16 | 0 | 15 | objective/camp 15, time 1 | open |
| milh_flats | mirror | points | 16 | 0 | 16 | objective/points 10, annihilation 6 | open |
| rujm_sawda | mirror | annihilation | 16 | 0 | 15 | annihilation 16 | open |
| rujm_sawda | mirror | flag | 16 | 0 | 16 | annihilation 15, time 1 | open |
| rujm_sawda | mirror | points | 16 | 0 | 8 | objective/points 16 | open |
| tel_marum | kdf | annihilation | 48 | 1 | 23 | time 38, annihilation 10 | was CLOSED on the 18 Nov reading (1 of 48 games with an idle unit); open since 20 Nov |
| tel_marum | mirror | annihilation | 48 | 0 | 37 | annihilation 47, time 1 | open |
| tel_marum | mirror | points | 48 | 0 | 44 | objective/points 25, annihilation 23 | open |
| tel_marum | sarim | annihilation | 48 | 1 | 33 | time 31, annihilation 17 | was CLOSED on the 18 Nov reading (1 of 48 games with an idle unit); open since 20 Nov |
| wadi_tarfan_l | kdf | annihilation | 48 | 39 | 45 | time 48 | was CLOSED on the 18 Nov reading (39 of 48 games with an idle unit); open since 20 Nov |
| wadi_tarfan_l | kdf | camp | 48 | 0 | 22 | objective/camp 47, time 1 | open |
| wadi_tarfan_l | mirror | annihilation | 48 | 0 | 48 | annihilation 48 | open |
| wadi_tarfan_l | mirror | camp | 48 | 0 | 47 | objective/camp 48 | open |
| wadi_tarfan_l | mirror | flag | 48 | 0 | 48 | annihilation 47, time 1 | open |
| wadi_tarfan_l | mirror | points | 48 | 0 | 48 | objective/points 46, annihilation 2 | open |
| wadi_tarfan_l | sarim | annihilation | 48 | 29 | 48 | time 48 | was CLOSED on the 18 Nov reading (29 of 48 games with an idle unit); open since 20 Nov |
| wadi_tarfan_l | sarim | camp | 48 | 0 | 44 | objective/camp 47, time 1 | open |
| wadi_tarfan | kdf | annihilation | 48 | 28 | 29 | time 46, annihilation 2 | was CLOSED on the 18 Nov reading (28 of 48 games with an idle unit); open since 20 Nov |
| wadi_tarfan | kdf | camp | 48 | 0 | 16 | objective/camp 48 | open |
| wadi_tarfan | mirror | annihilation | 48 | 0 | 39 | annihilation 48 | open |
| wadi_tarfan | mirror | camp | 48 | 0 | 35 | objective/camp 48 | open |
| wadi_tarfan | mirror | flag | 48 | 0 | 48 | annihilation 47, time 1 | open |
| wadi_tarfan | mirror | points | 48 | 0 | 48 | objective/points 39, annihilation 4, time 5 | open |
| wadi_tarfan | sarim | annihilation | 48 | 36 | 44 | time 42, annihilation 6 | was CLOSED on the 18 Nov reading (36 of 48 games with an idle unit); open since 20 Nov |
| wadi_tarfan | sarim | camp | 48 | 0 | 34 | objective/camp 48 | open |

## What it means

- **Open: every mirror cell, and the camp race on both Wadi Tarfans for either human side.** What the data supports is narrower than "both commanders play": in these cells the seat never sat idle while able to act. The forces are placed (a mode on a faction pairing is the placed forces), so there is no purse and the seat plays as the shipped script does: it attack-moves once and fights, a median of 1 order a game against `rush`, and loses to `rush` in most Wadi Tarfan camp games as Sarim (17 of 24 and 20 of 24). And the verdict is partly structural: 58 of the 1136 seat-1 games in the open cells end before a 60 s stall is possible (24 of 48 in each KDF camp race). What the lobby changes is that the cells can be reached; how well the seat plays them is the commander's, not this table's.
- **Was closed until 20 Nov: the skirmish-economy pairings in annihilation (KDF and Sarim humans, on Tel Marum, Wadi Tarfan and Wadi Tarfan (large)).** (Open since the lead's ruling, below.) The idle units were at home (the away-from-home reading is 0 in every game), so they may be the commander's own guard and zone holders and not a seat that gave up; the probe cannot tell the two apart. That is the guard question (slice 1, HOLD FOR LEAD), not something this change can settle without a number.
- **Offered but unmeasured: nothing.** All 31 cells are in the table; points and flag on the faction pairings are not offered by `winModesOffered` today.
- The seat the lobby arms is now `createCommander()` (slice 1) rather than the bare `rush` script. In a mirror room the two are move-for-move identical (measured in the GH-1389 ladder: 1890 of 1890 games, tick for tick; the comment is on GH-1389), so the mirror annihilation plays exactly as before.

## Falsification

`commander-open-cells.test.ts` (the rule): five one-line mutations, four red (idle stall not counted, seat 0 games counted, the literal stall closing a cell, a game with no order not counted); the fifth (dropping a `games > 0` guard) was an equivalent mutant, because a row exists only with a game, and the guard was removed instead. `open-cells.test.ts`, `computer-seat.test.ts` and `versus.test.ts` (the wiring): seven mutations, all red (rush seat instead of the commander, win mode dropped from the config, win mode dropped from the lobby call, the predicate always true, the lobby never hiding the seat, the click guard removed, a cell closed in the table).

## Lead rulings (18 Nov 2026, relayed by the PM): APPROVED

The computer seat on 25 of 31 cells, the six stalled cells staying closed, the 1-in-48 stall rule, and the `versus.cpu.note` / `versus.cpu.start` copy (unchanged text) are approved. The three items once held here, for the record:

- The lobby copy. `versus.cpu.note` still says the opponent "builds nothing", and `versus.cpu.start` still says "basic"; both are unchanged here. No string says why a cell has no computer seat (the section is hidden, as it was on an economy pairing).
- Reopening the six closed cells: the guard (what slice 1 leaves at home) and whether a held unit at home is a stall.
- Whether one stalled game of 48 should close a cell.


## Lead ruling (20 Nov 2026, relayed by the PM): a held guard AT HOME is not a stall

The stall rule now counts an idle, able unit only when it stands beyond the commander's home radius (`RUSH_HOME_TILES`, which is also `DEFEND_TILES`, the guard radius) of its camp; units holding an income zone were already excluded. No behaviour of the commander changed: only the stall definition and the cell list. The probe still reports the broader any-idle count, in its own column. The 18 Nov items (the lobby copy, the one-game-in-48 rule) are unchanged, except that the `versus.cpu.note` copy was reworded the same day (it no longer says the computer builds nothing).

### The 20 Nov re-read

`pnpm commander:probe -- --commander=slice1 --seeds=24 --seats=1 --maps=tel_marum,wadi_tarfan,wadi_tarfan_l --modes=annihilation --open-cells`: the commander the lobby arms (`createCommander()`), at seat 1, 24 seeds against each of the two baselines, **432 games, 432 played, 0 errors.** The idle column reproduces the 18 Nov table to the game (1, 1, 39, 29, 28, 36 for the six cells); the away-from-home column, which is the rule now, is **0 in every game of every cell**, so all six open. The other 22 cells cannot change: an away-from-home stall is a subset of an any-idle stall, and none of them had either, so they stay open without a re-run.

| map | human plays | win mode | games | stopped playing (idle, away from home) | idle at home or away | literal 60 s | decided by | verdict |
|---|---|---|---|---|---|---|---|---|
| tel_marum | kdf | annihilation | 48 | 0 | 1 | 23 | time 38, annihilation 10 | open |
| tel_marum | mirror | annihilation | 48 | 0 | 0 | 37 | annihilation 47, time 1 | open |
| tel_marum | sarim | annihilation | 48 | 0 | 1 | 33 | time 31, annihilation 17 | open |
| wadi_tarfan_l | kdf | annihilation | 48 | 0 | 39 | 45 | time 48 | open |
| wadi_tarfan_l | mirror | annihilation | 48 | 0 | 0 | 48 | annihilation 48 | open |
| wadi_tarfan_l | sarim | annihilation | 48 | 0 | 29 | 48 | time 48 | open |
| wadi_tarfan | kdf | annihilation | 48 | 0 | 28 | 29 | time 46, annihilation 2 | open |
| wadi_tarfan | mirror | annihilation | 48 | 0 | 0 | 39 | annihilation 48 | open |
| wadi_tarfan | sarim | annihilation | 48 | 0 | 36 | 44 | time 42, annihilation 6 | open |

What the table does not say, and the 18 Nov doc already did: in all six newly opened cells the match mostly runs to the clock (`time` decided 38 of 48 on Tel Marum KDF, 48 of 48 on Wadi Tarfan (large) KDF and Sarim, 46 and 42 on Wadi Tarfan). The seat does not stall there; it also does not win the economy on its own. The table opens the cells, it does not say the seat plays them well.

Falsification of the rule (`commander-open-cells.test.ts`): the old any-idle rule restored (1 red), away stalls not counted (2), seat 0 games counted (1), games not played ignored (1). Of the table (`open-cells.test.ts`): a cell dropped (2), a mode removed (2), a bogus mode listed (2), a closed cell listed (3).

## The flag rooms after GH-3296 (28 Dec 2026)

The table above is the reading before the commander knew the flag: 128 flag games, none decided by the flag. This is the same reading after it (same four rooms, same seeds, the commander at seat 1 with no level, against `passive` and `rush`; 8 seeds a baseline on Milh Flats (large) and Rujm Sawda, 24 on the two Wadi Tarfans; `--commander=slice1 --modes=flag --seats=1`).

| | before | after |
|---|---|---|
| decided by the flag | 0 | 55 |
| decided by annihilation | 121 | 51 |
| decided on time (the 30 minute cap) | 5, and 2 draws | 22 |
| the commander wins | 46 | 75 |
| of them against `rush` (64 games) | 34 | 64 (55 by the flag, 9 by annihilation) |
| of them against `passive` (64 games) | 12 | 11 |
| stopped playing (idle, away from home) | 0 | 0 |
| idle at home or away | 0 | 128 |

What the table does not say:

- **Every flag win is against `rush`, which marches out and leaves its flag.** `passive` stands on its own flag, so no count can run and the room is still decided by the fight. Nothing here measures a player who plays the flag.
- **The idle column reads 128 of 128 because the guard stands on the seat's own flag for the whole game.** That is the held guard at home of the 20 Nov ruling, not a stall; the rule's own column is 0.
- **A raider that holds the enemy flag stands idle away from home for the 45 s of the hold** (the longest stretch read was 940 ticks; the stall line is 1,200). A flag room with a longer hold, or a hold that is contested for a minute, would read as the away stall. The probe does not exempt a flag ground as it exempts a held income zone; that is left as it is, and said here.
- **More games run to the cap against `passive`** (22, was 5): the guard is an armed unit at home, so losing the field force no longer ends the room by annihilation.
- In every room that is not a flag room the seat's orders did not change by a byte: the probe now records a digest of every order with its tick (`orderDigest`), and 336 games (224 with the probe's commander at both seats in annihilation, points and camp on every map, 112 with Hard's options) give the same digest, length and winner before and after.

### Read again on dev (GH-3399, dev 6f887fff4)

The same rooms and seeds, after GH-3296 was joined with a later dev. Flag matches still read as above, within the noise of these counts:

- the 128 games: 57 decided by the flag (55), 53 by annihilation (51), 18 on time (22); the commander wins 79 (75), 64 of 64 against `rush` (64); 0 stalls away from home;
- by level, computer wins Easy / Medium / Hard: passive 2.5 / 5 / 22.5% (0 / 5 / 22.5), rush 0 / 67.5 / 100% (2.5 / 72.5 / 100), sensible 0 / 82.5 / 100% (0 / 85 / 100). The order gate fails on the same line as before;
- flags lost of 64 against the commander with its raid, armoured guard / cheapest / none: 0 / 7 / 18 (0 / 3 / 17);
- Medium against Medium: seat 1 wins 77 of 128 (68 of 127), 86 decided by the flag (81). Medium itself has changed on dev since (it remembers, and its march leads less).

Dev's simulation moves the scripted games, so five of `commander-scenarios.test.ts`'s flag tests were re-read, with new seeds where the old ones no longer showed their scenario.

### By level (`pnpm computer:ladder -- --cells=<map>:mirror:flag`, the four rooms, 10 seeds, 40 games a figure)

The ladder's default run does not play flag rooms, and its orders there are unchanged. On the flag rooms, computer wins:

| plan | Easy before / after | Medium before / after | Hard before / after |
|---|---|---|---|
| passive | 0% / 0% | 10% / 5% | 20% / 22.5% |
| rush | 0% / 2.5% | 10% / 72.5% | 30% / 100% |
| sensible | 0% / 0% | 10% / 85% | 50% / 100% |

- The three plans do not know the flag exists. Sent round the fight at once by every level, the raider beat `rush` and `sensible` in 240 games of 240, Easy's included, so the raid is the level's: Easy sends none, Hard sends one round at once, Medium sends one round from 255 s on the room clock.
- Medium was tried three ways (the manager's ruling of 28 Dec 2026 chose the third). A raider sent straight at the flag met the enemy force and arrived in none of 128 probe games, and Medium read 2.5% / 2.5% / 7.5%: a unit spent for nothing. A raider round at once is Hard's, and won every game. A raider round that leaves at 255 s (75 s after the bell: half the 148 s the median room played after it, from the 128 games before the task) reads 5% / 72.5% / 85%: between Easy and Hard against `rush` and `sensible`. One delay was tried, not a sweep.
- The ladder's order gate, run on these four cells, still fails on one line: against `passive` Medium's 5% is not more than 5 points above Easy's 0%. `passive` stands on its own flag, so no level's raid decides anything there.
- Medium against Medium (128 games, the seat table below) is decided by the flag in 81 games, 39 to seat 0 and 42 to seat 1: two late raiders, each arriving at a flag guarded by the cheapest unit.
- The guard is the level's too. 64 games a reading, the commander against the commander with its raid, read before the answer below was by two: flags lost with an 8x8 on guard 0, the D9 1, a mortar team 7, a rifle squad 14, an AT team 15. Against `rush`, Medium's options won 29 with the mortar team held back (29 with no flag task), 19 with the 8x8, 12 with the D9. Hard posts the cheapest armoured unit; Easy and Medium the cheapest unit.

### A contest is answered by two (the manager's ruling, 28 Dec 2026)

An enemy on the seat's flag ground was answered by every idle unit at home or, with nobody home and the count running, by one unit called back. One unit fed in alone is what the ruling refuses: with fewer than two answering, the nearest ground units in the field are called back together to make two, on a contested ground as on a running count.

- Against `passive` and `rush` this changes no order: neither ever stands on the seat's flag. The 128-game table above reads the same to the digest.
- Against the commander with its raid (64 games a reading, the seat sending no raider of its own), flags lost: armoured guard 0, cheapest guard 3 (it was 7 with one unit called), no guard at all 17.
- The ladder's flag-cell table, read on this change alone (before Medium's raid was moved), was the same to the game.

### By seat

The measure asked for: that neither end gains more than a few points from its seat.

Against the two scripted plans, the commander with no level, 128 games a seat: it wins 75 at seat 0 (58 by the flag) and 75 at seat 1 (55 by the flag). Before the task: 45 and 46.

The commander against itself, both ends on the same options (`--opponent`), the four rooms on twice the seeds (16 on Milh Flats (large) and Rujm Sawda, 48 on the two Wadi Tarfans), 128 games a figure. Seat 1's wins of the games decided:

| | task off | task on | decided by the flag, task on |
|---|---|---|---|
| no level | 69 of 127 (54.3%) | 68 of 128 (53.1%) | 0 |
| Easy | 48 of 128 (37.5%) | 73 of 128 (57.0%) | 0 |
| Medium | 59 of 128 (46.1%) | 68 of 127 (53.5%) | 81 (39 to seat 0, 42 to seat 1) |
| Hard | 62 of 128 (48.4%) | 69 of 128 (53.9%) | 15 (9 to seat 0, 6 to seat 1) |
| all four | 238 of 511 (46.6%) | 278 of 511 (54.4%) | 96 of 512 |

- Pooled, seat 1 stood 3.4 points under even before the task and stands 4.4 over with it. 512 games tell a share to about 2.2 points (one standard error), so the first is not separable from even and the second is two standard errors from it. The move between them, 7.8 points, is about 2.5 standard errors, and most of it is Easy's: without Easy the two read 49.6% and 53.5%.
- One level's 128 games tell a share to about 4.4 points. Easy's 37.5% before the task is the one figure well outside that; with the task it reads 57.0%. Nothing in the task names a seat: the flank corner, the flag grounds and every tie-break are the same under the map's half-turn.
- By map the lean is larger and was there before (Wadi Tarfan, no level, task off: 28 to 20 for seat 0; Wadi Tarfan (large): 16 to 31). GH-976 carries the fairness work; this does not touch it.
- **Between two seats that both play the flag, what the flag decides is the level's**: nothing with no level or on Easy (256 games: an armoured guard, or no raider), 15 of 128 on Hard (each armoured guard mostly stops the other's raider), 81 of 128 on Medium (a late raider against the cheapest guard). The 55 of 128 above is against a plan that leaves its flag.
