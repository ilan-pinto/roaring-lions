# GH-2981: why two versus rooms lean, and what was tried (25 Dec 2026)

Measured on dev a7046a608. This file is the record; no data is changed by the commit that adds it.
Bot games, both seats attack-moving, as the drift check plays them. Tuning block: `seedOf(n)`, n from 400000. The judging block
is 500000 to 502399: Milh Flats camp has been read on it once (below); Beit Sahwan has not, and is not tuned on it.
Lab trees (copies, not this branch): `dev` = a7046a608; `joint` = a7046a608 with `claude/gh2962-gh2990-one` (fdd6b2e19) merged,
conflicts (credit ladder, epoch number) taken from dev. Both carry lab switches (start offsets, the old start layout, a fair open-tile rule, the bot's split), which do nothing unless asked.
The scripts are kept with the working notes, outside the repository.

## Readings today, 1,000 games a room (400000 to 400999), 95% range

| Room | dev | dev + joint driving fix |
|---|---|---|
| Milh Flats camp | west 61.5 (58.4-64.5) | west 52.4 (49.3-55.4) |
| Milh Flats annihilation | west 51.4 (48.3-54.5) | west 50.3 (47.2-53.4) |
| Milh Flats points | east 58.5 (55.4-61.5) | east 58.1 (55.0-61.1) |
| Beit Sahwan points | east 60.7 (57.6-63.7) | east 61.2 (58.1-64.2) |
| Beit Sahwan annihilation | west 59.2 (56.1-62.2) | west 58.1 (55.0-61.1) |

## Cause, Milh Flats camp (measured)

1. **Every game plays ONE opening.** 40 of 40 seeds have the same unit positions at ticks 40, 80 and 120; the first hit point is
   lost at tick 139 at the earliest. The seed only rolls the dice of the fight. So 61.5% is the odds of one fixed meeting, not
   an average over ways the room can open.
2. **The ground is near level.** The map, seats, camps and forces are half-turn twins. With every unit's start moved by a random
   0.02 / 0.05 / 0.1 tile the same room reads west 49.5 / 51.4 / 54.0 (600 games each; shipped on those 600: 65.2).
   On 2,400 fresh seeds with 0.05-tile varied starts: 53.4 (51.4-55.4).
   The old table start layout (no assembly layout): 52.3. The fair open-tile rule alone: 61.8 (no effect here).
3. **Where the one opening goes wrong:** by tick 60 the east's Namer, Eitan, Shoded and D9 are no longer twins of the west's,
   and by tick 130 three of them trail by a tile (vehicles filing round their own camp, which stands inside the start block).
   Both helicopters open fire in the same tick (139); from tick 142 the two ends stop being twins in the fight too.
4. **The shipped camp tile is the unlucky one.** 34 camp positions within 4 tiles (300 games each, dev): the shipped (13,37)
   reads west 65.7, the worst of all; the median position reads about 50; the four one-tile neighbours read 47.8 to 52.7.
5. **The joint driving fix moves the shipped room most of the way**, because it changes how the vehicles file out: 52.4 on
   the 999 tuning games, but 56.1 on 2,400 fresh ones (next section). The 52.4 was a kind draw.

## Milh Flats camp, confirmed once on 2,400 fresh seeds (500000 to 502399)

| Tree | fixed starts | starts varied by 0.05 tile |
|---|---|---|
| dev a7046a608 | west 61.5 (59.5-63.4) | west 53.4 (51.4-55.4) |
| dev + joint driving fix | west 56.1 (54.2-58.1) | west 52.3 (50.3-54.3) |

Ruling (manager, 25 Dec): **no data change.** The lean is one opening's, not the map's; moving the camp tile would fit
the map to that opening. With the joint fix the room is inside 60/40 as the drift check plays it, a point outside 55/45.
The varied readings come from the probe's report-only `--vary-start` (its own change, `tools/src/backtest/vary-start.ts`).

## Cause, Beit Sahwan points (measured)

1. One opening here too (first hit point lost at tick 188 at the earliest).
2. **The west loses the first fight every time.** In 200 games the west loses the first unit 193 times; in the 2 s after the
   first shot the east fires 17.7 shots a game and the west 5.8; alive after 60 s: west 5.4, east 9.9.
3. **Why:** the east's two grounds (clinic, tunnel mouth) touch and lie 9 tiles from its seat. The west's two (west_a, west_b)
   are 14 tiles apart and 12 to 14 from its seat. The bot splits each force in three: two of the east's three groups stand
   together at home, the west's three stand alone, and its third group (5 units) walks into the east's ten at the tunnel mouth.
   West units lost in the first 60 s: 4.9 near west_a, 2.9 near west_b, 2.2 at the tunnel mouth; east: 4.9 in all.
4. It is a room fitted to the bot once already (51.4% on 4 Nov; target 600 -> 300 on 12 Nov after the APS change).
   An earlier read (22 Dec): with the bot sent to two grounds instead of three the same data reads west 61.5.
5. The joint driving fix does not move it (61.2).
6. Starts varied by 0.05 tile do not move it either (38.7 against 40.3 on 300 games): this lean is the ground's.

## Beit Sahwan points: moving the grounds (dev, tuning seeds 400000 x 300, +-5.6; west %, fixed / varied starts)

The west's grounds are 6x6 at x 12; `a`, `b` are the top rows of west_a and west_b. Shipped: a 14, b 28.

| a, b | apart | fixed | varied | west / east by points; east by wipe (fixed) |
|---|---|---|---|---|
| 14, 28 (shipped) | 14 | 40.3 | 38.7 | 121 / 130; 49 |
| 14, 27 | 13 | 37.7 | 38.7 | 113 / 136; 51 |
| 15, 28 | 13 | 68.0 | 66.3 | 203 / 56; 40 |
| 15, 27 | 12 | 62.3 | 62.7 | 187 / 52; 61 |
| 15, 26 | 11 | 50.7 | 59.7 | 152 / 107; 41 |
| 16, 27 | 11 | 55.0 | 53.7 | 165 / 55; 80 |
| 16, 26 | 10 | 56.3 | 57.7 | 169 / 63; 68 |
| 17, 25 | 8 | 61.7 | 69.3 | 185 / 10; 105 |
| 16, 22 | touching | 78.3 | 74.3 | 235 / 10; 55 |
| 19, 25 | touching | 92.7 | 90.3 | 277 / 0; 22 |
| 14, 20 | touching | 91.3 | 90.3 | 274 / 4; 22 |
| 22, 28 | touching | 69.3 | 59.7 | 207 / 11; 81 |

The east's small ground (tunnel mouth, 3x3, 20 a minute) moved away from the clinic instead, the west as shipped:

| east's second ground | fixed | varied | west / east by points; east by wipe |
|---|---|---|---|
| [33,11] 3x3, 14 north of the clinic, 20 a minute | 77.7 | 80.3 | 233 / 58; 9 |
| the same paying 30 | 68.0 | 67.0 | 204 / 91; 5 |
| the same paying 40 | 30.3 | 31.3 | 91 / 206; 3 |
| [33,13] 3x3, 20 a minute | 72.7 | 73.3 | 218 / 73; 9 |
| [33,13] 3x3, 40 a minute | 16.0 | 27.0 | 48 / 246; 6 |
| [33,9] 3x3, 20 a minute | 85.3 | 85.7 | 256 / 40; 4 |
| [33,9] 6x6, 40 a minute | 16.7 | 19.0 | 50 / 246; 4 |
| [36,21] 3x3 beside the east seat, 20 a minute | 71.0 | 74.3 | 213 / 77; 10 |
| [33,38] 3x3, south, 20 a minute | 99.0 | 99.3 | 297 / 2; 1 |

What the two tables say:
- Both moves done in full overshoot to the west: grounds touching 69 to 93, the east's ground parted 73 to 99.
- **One tile matters more than the distance.** West_a one row down (14 to 15) moves the room 28 points; west_b one row up
  moves it none. The bot sends each group to one tile of a ground, so a ground's row decides where a group stands.
  Any setting near 50 is therefore partly a fit to the bot, and is chosen where its neighbours agree (a 16, b 26 or 27),
  not on a single good cell.
- Parting the east's grounds takes its wipes away (3 to 10 of 300 against 49) and makes the room a race on income:
  20 a minute gives it to the west, 40 to the east. The ruling is to move ground, not rates (players see a place).

## Left
- Beit Sahwan points: read the positions round (a 16, b 26-27) on the joint tree, pick one, judge once on 500000-502399 on
  the joint tree with fixed and varied starts, with the map's annihilation room beside it.
- Every open room, fixed against varied starts (the table), and a cause each for Milh Flats points and Beit Sahwan
  annihilation.
- The room's own gates (`pnpm versus:probe -- --mode=points`), validate:data, the map tests, factory:verify.
- A top-down before and after sheet for the lead.
