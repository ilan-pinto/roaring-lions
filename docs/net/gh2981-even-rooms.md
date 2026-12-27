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

## Beit Sahwan points: the positions round the fair point, on the joint tree (tuning seeds; west %, fixed / varied)

300 games a cell (+-5.6). Rows are the top row of west_a, columns of west_b. Shipped (14, 28): 37.0 / 35.7.

|      | b 26 | b 27 | b 28 | b 29 |
|---|---|---|---|---|
| a 15 | 50.0 / 60.0 | 63.0 / 61.3 | 67.0 / 69.7 | 60.7 / 67.0 |
| a 16 | 57.7 / 59.0 | 56.0 / 53.3 | 48.7 / 55.7 | 49.0 / 49.7 |
| a 17 | 52.7 / 61.3 | 46.0 / 50.7 | 48.7 / 51.3 | 43.7 / 49.3 |

Three finalists at 1,000 games (+-3.1), joint tree:

| a, b | what moves | fixed | varied | decided by points (fixed) |
|---|---|---|---|---|
| 14, 28 (shipped) | | 38.8 | 39.5 | 84% |
| 16, 28 | west_a two rows south | 51.0 | 55.2 | 75% |
| **16, 29** | west_a two rows south, west_b one row south | **48.9** | **50.6** | **82%** |
| 17, 28 | west_a three rows south | 48.3 | 51.9 | 67% (under the 70% bar) |

Chosen: **a 16, b 29**. It is the level one on both kinds of start, its neighbours agree with it, and it leaves the most
games to the points. The one-ground move (16, 28) is smaller but leans west on varied starts and ends a quarter of its
games with the west wiped out.

## The judgement (once): joint tree, 2,400 fresh seeds (500000 to 502399), 95% range

| Room | start | before | after |
|---|---|---|---|
| Beit Sahwan points | fixed | west 39.0 (37.0-40.9) | west 46.0 (44.1-48.0) |
| Beit Sahwan points | varied by 0.05 tile | west 40.2 (38.2-42.1) | west 50.8 (48.8-52.8) |
| Beit Sahwan annihilation | fixed | west 60.4 (58.4-62.3) | west 60.4 (58.4-62.3), no game differs |
| Beit Sahwan annihilation | varied by 0.05 tile | west 61.0 (59.1-63.0) | west 61.0 (59.1-63.0), no game differs |

- The points room goes from east 61.0% to east 54.0% as the drift check plays it (the range reaches 55.9), and is level
  on varied starts. The tuning seeds had read 48.9: it gave back three points on fresh ones, as a fitted setting does.
- The map has two open rooms, both the KDF mirror, and no KDF-against-Sarim room. The annihilation room does not read the
  mode file: not one of its 2,400 games changed. Its own lean (west 60%) is a separate finding, with no cause measured yet.
- The room's own gates on the changed file (dev tree, 96 other seeds, `pnpm versus:probe -- --mode=points`): within the
  bar (54.2%), 83% decided by points, a passive seat loses 96 of 96 from either end.
- What it rests on: bot games. The bot stands each group on one tile of a ground, and one row of west_a moved the room
  28 points on the tuning seeds, so this is a setting fitted to the bot, as the room's two earlier fits were. If the bot's
  aim or its split changes, read the room again (`tools/src/validate_versus_modes.test.ts` pins the two positions and says so).

## Every open room, fixed against varied starts (dev a7046a608; stopped part way, 25 Dec)

Seeds 400000 on, 1,000 games a column unless said; west %, 95% range. Read with `--vary-start=0.05`.

| Room | fixed | varied |
|---|---|---|
| Beit Sahwan annihilation | 59.2 (56.1-62.2) | 60.6 (57.5-63.6) |
| Beit Sahwan points (as shipped) | 39.3 (36.3-42.4) | 40.9 (37.9-44.0) |
| Tel Marum annihilation | 47.1 (44.1-50.2) | 46.0 (42.9-49.1) |
| Tel Marum points | 48.8 (45.7-51.9) | 48.9 (45.8-52.0) |
| Wadi Tarfan annihilation | 47.4 (44.3-50.5) | 51.2 (48.1-54.3) |
| Wadi Tarfan camp | 49.9 (46.9-53.0) | 47.6 (44.6-50.7) |
| Wadi Tarfan points | 53.6 (50.5-56.7) | 50.2 (47.1-53.3) |
| Wadi Tarfan flag | 47.5 (44.4-50.6) | 47.7 (44.7-50.8) |
| Wadi Tarfan camp, KDF hosts against Sarim | 53.4 (50.3-56.5) | 54.9 (51.8-58.0) |
| Milh Flats camp (2,400, seeds 500000 on) | 61.5 (59.5-63.4) | 53.4 (51.4-55.4) |
| Wadi Tarfan camp, Sarim hosts (300 only) | 48.7 (43.1-54.3) | 46.7 (41.1-52.3) |
| Milh Flats annihilation (300 only) | 48.3 (42.7-54.0) | 55.3 (49.7-60.9) |
| Milh Flats points (300 only) | 40.3 (34.9-46.0) | 35.7 (30.5-41.2) |
| Rujm Sawda annihilation (300 only) | 52.0 (46.4-57.6) | 52.0 (46.4-57.6) |
| Rujm Sawda points (300 only) | 46.7 (41.1-52.3) | 50.3 (44.7-56.0) |
| Rujm Sawda flag (300 only) | 44.0 (38.5-49.7) | 47.7 (42.1-53.3) |

So far only Milh Flats camp changes its verdict with varied starts. Two rooms lean on both kinds of start, so their lean
is the ground's or the bot's and not one opening's: Beit Sahwan annihilation (west 60%) and Milh Flats points (east 60 to
64% on 300 games). Not read yet: the 16 slow rooms (economy rooms, the two large maps, Long Crest).

## Milh Flats points: the two tells moved off the crown (26 Dec; joint tree, 95% range)

The lead above, tested and true. The bot aims at a ground's middle tile. Each tell was 10 by 10, so each seat has its own
middle tile, and on both tells both seats' middle tiles are the blocked 2 by 2 crown. A group sent to a tell is moved to
the first open tile in reading order, which is not the same ground for the two seats.

The change is the two rectangles, in `data/maps/milh_flats.json`: tell_nw [6,6,10,10] -> [8,8,9,9] and tell_se
[32,32,10,10] -> [31,31,9,9]. An odd side has one middle tile, the same for both seats: (12,12) and (35,35), open knoll
ground, half-turn twins. No tile, marker, rate, target or other zone moves.

| Points room, west wins | before | after |
|---|---|---|
| Milh Flats, fixed starts, 520000 x 2,400 | 41.2% (39.3-43.2) | 47.6% (45.6-49.6) |
| Milh Flats, starts varied 0.05, same seeds | 43.5% (41.6-45.5) | 50.0% (48.0-52.0) |
| Milh Flats (large), fixed, 531000 x 1,200 | 43.9% (41.1-46.7) | 50.2% (47.3-53.0) |
| Milh Flats (large), varied 0.05, same seeds | 45.8% (43.0-48.7) | 48.5% (45.7-51.3) |

- **The large map follows.** It is generated from the small one (`tools/maps/milh_flats_l/build.mjs`, held by
  `milh_flats_l.test.ts`), with landmark zones at the small map's width and height. Its tells had the same blocked aim
  tiles, (21,22)/(22,21) and (73,74)/(74,73). Regenerated, only its two tell rectangles change: [17,17,10,10] ->
  [20,20,9,9] and [69,69,10,10] -> [67,67,9,9], middle tiles (24,24) and (71,71), open knoll. A first block of 300 seeds
  (530000) read 49.3% -> 53.3% fixed and 48.0% -> 48.0% varied, inside its own range of 5.6 either way; the 1,200 above is
  the reading.
- **Rooms that do not read a zone are untouched.** Milh Flats annihilation 56.0% and camp 53.0% (510000 x 200), the large
  map's annihilation and flag 55.5% (533000 x 200): the same number before and after in each.
- **A 10 by 10 on (8,8) and (30,30) was tried first** (510000 x 2,400: 43.1% -> 49.8% fixed, 42.0% -> 49.2% varied). Its
  aim tiles are open too, but it shares one corner tile with Bir Milh at each end, and a unit on a shared tile scores for
  both grounds (`zoneTileMask` keeps one bit a zone on a tile). Dropped for the 9 by 9, which shares none.
- **Not read, and not open to players:** a KDF against Sarim room on the large map, whose income rules pay on the same
  two tells (`data/versus/milh_flats_l.json`). Both Milh maps are mirror-only: `FACTION_MATCHUP_MAPS` in
  `packages/net/src/config.ts` lists Tel Marum and the two Wadi Tarfan maps, the lobby offers no other pairing and the
  room refuses one (`matchupAllowed`). So no player can sit in a room that reads those income rules, and the drift check
  rightly offers none. If the pairing is ever opened on this map, its income is judged then, on the tells as they are now.
- Seed blocks used for this: 510000-512399, 520000-522399, 530000-530299, 531000-532199, 533000-533199.

## Left
- Cause, no fix yet: Beit Sahwan annihilation.
- The table: six quick rooms from 300 to 1,000 games, then the 16 slow rooms at 300, going on only with those outside
  45 to 55.
- The chosen setting under other bot habits (sent to two grounds or one; starts varied by a quarter tile) and on today's
  dev at 1,000 games: started, not finished.
- The lead sees the top-down sheet before anything lands (`factory:verify` passes on this branch: all ten gates).
