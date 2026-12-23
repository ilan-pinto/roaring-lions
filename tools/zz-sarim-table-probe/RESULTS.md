# Versus with the joint change: the rooms players get, and Sarim starting tables (measured, nothing changed on the branch)

Builder-f, 23 Dec. Joint head: claude/gh2962-gh2990-one (sim 7972c216c). "Dev" is the branch's base. Every number is
the KDF's share of the games, in percent. Two seed blocks of 192 games a cell: the SEARCH block (probe seeds 240 to
431, the block of the big table) and a FRESH block (12000 to 12191) nothing was chosen on. "Pooled" is both, 384 games.
One standard error of a 192-game share is 3.6 points, of a 384-game share 2.6, and of the difference between two
384-game shares 3.6.

## 1. Which rooms a player gets

- KDF against KDF (mirror): the two starting forces, to annihilation. This is the probe's default arm, and the eight
  mirror cells of the big table are these rooms.
- KDF against Sarim, to annihilation: an ECONOMY room on tel_marum, wadi_tarfan and wadi_tarfan_l: the starting forces
  plus camps, purses, production and income. The probe's `--economy` arm.
- KDF against Sarim, camp mode: on wadi_tarfan and wadi_tarfan_l, the starting forces and a camp to raze. The probe's
  `--mode=camp --arr=kdf/sarim,sarim/kdf` arm.
- The faction cells of the big table (37.0%, 64.6%, 60.9%) were the two starting forces fought to annihilation with
  no camp. No player gets that room for KDF against Sarim. They stay below as a diagnostic only.

## 2. Dev against the joint head, in those rooms

"K" is the KDF at the friendly (west) end or hosting, "S" is Sarim there.

| Room | dev, search | joint, search | dev, fresh | joint, fresh | dev, pooled | joint, pooled |
|---|---|---|---|---|---|---|
| tel_marum economy K / S | 42.2 / 44.8 | 42.2 / 45.3 | not read | not read | | |
| wadi_tarfan economy K / S | 45.8 / 46.4 | 42.7 / 39.1 | 50.0 / 48.4 | 41.7 / 43.8 | 47.9 / 47.4 | 42.2 / 41.4 |
| wadi_tarfan camp mode K / S | 51.0 / 53.6 | 47.9 / 50.5 | 53.1 / 57.8 | 53.1 / 52.6 | 52.1 / 55.7 | 50.5 / 51.6 |
| wadi_tarfan_l economy K / S | 44.8 / 45.8 | 54.7 / 53.1 | 50.0 / 49.0 | 58.9 / 59.4 | 47.4 / 47.4 | 56.8 / 56.2 |
| wadi_tarfan_l camp mode K / S | 53.1 / 60.4 | 51.0 / 63.0 | 59.9 / 64.1 | 60.4 / 60.9 | 56.5 / 62.2 | 55.7 / 62.0 |

- wadi_tarfan's economy room moves about 6 points toward Sarim; wadi_tarfan_l's about 9 points toward the KDF.
- Pooled, no economy cell is outside 60/40 with the change (the worst is 41.4%). One block read 39.1%.
- wadi_tarfan_l's camp-mode room with Sarim hosting is outside 60/40 TODAY (60.4% and 64.1%) and the change does not
  move it (62.2% to 62.0% pooled).
- The camp-mode mirrors (search block): wadi_tarfan east 55.7% to 50.5%, wadi_tarfan_l east 53.1% to 51.6%.

## 3. Sarim starting tables

Method: the candidate table replaces Sarim's on the map being played, in a scratch tree, through the same function a
room reads (`versusForceOf`). The unchanged table fed in this way reproduces the joint head's reading to the game.
Six tables a map were read on the search block: one unit fewer (wadi_tarfan) or more (wadi_tarfan_l) of each of the
five types, and the whole force one tile back or forward. Three a map went to the fresh block. A unit "fewer" is the
last of its type in the table, as a computer level's handicap takes it; a unit "more" is appended.

### wadi_tarfan (economy K / S, then camp mode K / S)

| Sarim starts with | search | fresh | pooled |
|---|---|---|---|
| the table as it is | 42.7 / 39.1, 47.9 / 50.5 | 41.7 / 43.8, 53.1 / 52.6 | 42.2 / 41.4, 50.5 / 51.6 |
| **one Rocket Battery fewer (1, not 2)** | 45.8 / 43.2, 52.1 / 52.1 | 45.8 / 49.5, 58.3 / 55.2 | 45.8 / 46.4, 55.2 / 53.6 |
| one MANPAD Team fewer (1, not 2) | 43.8 / 42.2, 49.0 / 50.5 | 47.4 / 49.0, 54.2 / 59.9 | 45.6 / 45.6, 51.6 / 55.2 |
| one ATGM Cell fewer (13, not 14) | 51.0 / 52.1, 55.7 / 56.8 | 52.1 / 56.8, 59.9 / 63.5 | 51.6 / 54.4, 57.8 / 60.2 |
| one AA Gun Truck fewer | 54.2 / 67.2, 69.3 / 65.1 | not judged | |
| one Sarim Rifles section fewer | 38.5 / 40.6, 55.7 / 47.4 | not judged | |
| the whole force one tile back | 54.7 / 41.7, 56.8 / 54.2 | not judged | |

- Best: one Rocket Battery fewer. On the fresh block the economy room reads 45.8% / 49.5%, inside 45 to 55; camp mode
  58.3% / 55.2%, inside 60/40 but not inside 45 to 55. Pooled, all four are between 45.8% and 55.2%.
- It is a small step: about 4 to 5 points on the economy room, which is little more than one standard error.
- The economy room and the camp-mode room pull opposite ways on this map: the economy leans to Sarim and camp mode is
  level, so anything that lifts the economy by 10 points (one ATGM Cell fewer) pushes camp mode to 60%.
- Sarim's starting value goes from 6,736 to 6,535 (the KDF's is 6,664).

### wadi_tarfan_l

| Sarim starts with | search | fresh | pooled |
|---|---|---|---|
| the table as it is | 54.7 / 53.1, 51.0 / 63.0 | 58.9 / 59.4, 60.4 / 60.9 | 56.8 / 56.2, 55.7 / 62.0 |
| **one ATGM Cell more (15, not 14)** | 41.7 / 44.8, 48.4 / 49.0 | 52.1 / 52.6, 54.7 / 53.1 | 46.9 / 48.7, 51.6 / 51.0 |
| one Rocket Battery more (3, not 2) | 52.1 / 50.0, 48.4 / 52.6 | 51.0 / 55.7, 57.8 / 57.8 | 51.6 / 52.9, 53.1 / 55.2 |
| one AA Gun Truck more | 45.8 / 53.1, 49.5 / 41.7 | 54.7 / 58.3, 51.6 / 50.5 | 50.3 / 55.7, 50.5 / 46.1 |
| one Sarim Rifles section more | 45.8 / 47.4, 54.7 / 60.4 | not judged | |
| one MANPAD Team more | 56.2 / 50.5, 56.2 / 61.5 | not judged | |
| the whole force one tile forward | 59.9 / 60.9, 59.9 / 59.4 | not judged | |

- Best, by the fresh block: one ATGM Cell more. All four cells read inside 45 to 55 there (52.1, 52.6, 54.7, 53.1), and
  pooled (46.9, 48.7, 51.6, 51.0). It also brings in the camp-mode cell that is outside 60/40 today. Its economy cells
  read 41.7% / 44.8% on the search block, so it swings 10 points between blocks.
- Second: one Rocket Battery more. Never outside 60/40 on either block; pooled 51.6 to 55.2.
- Sarim's starting value goes from 6,736 to 6,971 (one ATGM Cell) or 6,937 (one Rocket Battery).

### What a table change carries with it

- All six judged tables pass the starting-layout spec's checks on both maps (no overlapping bodies, rows in order,
  no body on an income zone, the move bound). The check was shown to fail on a deliberately bad table.
- tel_marum's own table changed positions only, same units. These change the number of units, which is new.
- The tables are keyed by a map's seat entry; wadi_tarfan_l has none today, so it needs one (its own markers) or
  another key. Small.
- A table moves only that map's KDF-against-Sarim rooms. Mirrors do not field Sarim.
- The probe's computer buys toward the mix of the starting force, so a unit more or fewer also shifts what it buys.
- Not read: tel_marum on the fresh block; the tunnel arm; win modes other than camp; any table on dev.

## 4. Diagnostic only: the starting forces alone, to annihilation (not a room)

wadi_tarfan K / S: dev fresh 59.4 / 56.8; joint 41.7 / 37.0 (search), 53.6 / 41.1 (fresh); one Rocket Battery fewer
47.4 / 47.7 pooled. wadi_tarfan_l: dev fresh 64.6 / 58.3; joint 64.6 / 60.9 (search), 67.7 / 65.1 (fresh); one ATGM
Cell more 62.0 / 53.4 pooled.


## 5. A third block, tel_marum's fresh block, and the tunnel arm

Read after sections 1 to 4, on the same branch. "Third" is seeds 13000 to 13383 (384 games a cell, two parts of 192,
from 13000 and from 13192; each part is its own file in `results/`, so `tab.py` reads only the half it is asked for).
Nothing was chosen on it. "All three" sums the games of blocks 240, 12000 and 13000 (768 a cell). `none` is the joint
head's shipped table, read with no hook ("joint" below; section 1 to 3's files call the same reading `generic`).
The first check (`wadi_tarfan generic econ 240 192`) reproduced the committed file.

Every number is the KDF's share in percent, K / S.

| Room | table | 240 | 12000 | third | all three |
|---|---|---|---|---|---|
| wadi_tarfan economy | dev | 45.8 / 46.4 | 50.0 / 48.4 | 48.4 / 47.4 | 48.2 / 47.4 |
| | joint | 42.7 / 39.1 | 41.7 / 43.8 | 43.5 / 39.1 | 42.8 / 40.2 |
| | one Rocket Battery fewer | 45.8 / 43.2 | 45.8 / 49.5 | 45.1 / 44.0 | 45.4 / 45.2 |
| wadi_tarfan camp mode | dev | 51.0 / 53.6 | 53.1 / 57.8 | 53.9 / 47.1 | 53.0 / 51.4 |
| | joint | 47.9 / 50.5 | 53.1 / 52.6 | 49.7 / 42.7 | 50.1 / 47.1 |
| | one Rocket Battery fewer | 52.1 / 52.1 | 58.3 / 55.2 | 52.9 / 54.2 | 54.0 / 53.9 |
| wadi_tarfan_l economy | dev | 44.8 / 45.8 | 50.0 / 49.0 | 49.0 / 44.3 | 48.2 / 45.8 |
| | joint | 54.7 / 53.1 | 58.9 / 59.4 | 51.6 / 52.1 | 54.2 / 54.2 |
| | one ATGM Cell more | 41.7 / 44.8 | 52.1 / 52.6 | 44.8 / 46.6 | 45.8 / 47.7 |
| | one Rocket Battery more | 52.1 / 50.0 | 51.0 / 55.7 | 49.7 / 52.3 | 50.7 / 52.6 |
| wadi_tarfan_l camp mode | dev | 53.1 / 60.4 | 59.9 / 64.1 | 55.5 / 57.6 | 56.0 / 59.9 |
| | joint | 51.0 / 63.0 | 60.4 / 60.9 | 56.8 / 57.0 | 56.2 / 59.5 |
| | one ATGM Cell more | 48.4 / 49.0 | 54.7 / 53.1 | 54.2 / 54.4 | 52.9 / 52.7 |
| | one Rocket Battery more | 48.4 / 52.6 | 57.8 / 57.8 | 56.0 / 56.2 | 54.6 / 55.7 |

tel_marum economy (block 12000 was the one not read), K / S: dev 42.2 / 44.8 on 240, 49.0 / 42.7 on 12000, 45.6 / 43.8
both; joint 42.2 / 45.3, 50.0 / 53.1, 46.1 / 49.2.

- wadi_tarfan: one Rocket Battery fewer is still the best read. Its four cells are 45.2 to 54.0 over three blocks
  (the shipped table: 40.2 to 50.1).
- wadi_tarfan_l: one ATGM Cell more has all four inside 45 to 55 (45.8 to 52.9); one Rocket Battery more reads 50.7
  to 55.7. These blocks do not separate the two.
- A correction to section 2: over three blocks, wadi_tarfan_l's camp-mode room with Sarim hosting is 59.5 (joint) and
  59.9 (dev). That is just inside 60/40, not outside it.
- The joint change moves wadi_tarfan_l's economy room by 6 and 8 points toward the KDF over three blocks (section 2
  said about 9), and wadi_tarfan's by 5 and 7 toward Sarim.

### The tunnel arm (block 240, 192 games a cell)

K / S in each cell. The "off" column is the economy game again, and matches it. Dev (586b5549c) was read on
wadi_tarfan_l only.

| Map | table | off | Sarim tunnels, no answer | Sarim tunnels, answered | turtle, answered |
|---|---|---|---|---|---|
| wadi_tarfan | joint | 42.7 / 39.1 | 53.6 / 47.4 | 50.0 / 49.0 | 84.4 / 85.9 |
| wadi_tarfan | one Rocket Battery fewer | 45.8 / 43.2 | 58.3 / 53.6 | 57.8 / 51.6 | 85.9 / 90.6 |
| wadi_tarfan_l | dev | 44.8 / 45.8 | 56.8 / 50.5 | 54.2 / 57.8 | 94.3 / 95.8 |
| wadi_tarfan_l | joint | 54.7 / 53.1 | 62.5 / 64.1 | 65.6 / 69.8 | 96.9 / 95.3 |
| wadi_tarfan_l | one ATGM Cell more | 41.7 / 44.8 | 51.0 / 52.6 | 52.6 / 58.3 | 94.3 / 95.8 |

- wadi_tarfan_l with Sarim tunnels: the shipped table is outside 60/40 (62.5 to 69.8, against 53.1 to 54.7 with tunnels
  off). With one ATGM Cell more the same four cells are 51.0 to 58.3.
- wadi_tarfan with tunnels: the shipped table is level (47.4 to 53.6); with one Rocket Battery fewer it leans KDF
  (51.6 to 58.3), inside 60/40.
- The turtle column is 84 to 97 KDF on every table: the probe's own bar, "the turtle does not win", holds.
- The 62.5 to 69.8 is not there today: dev reads 50.5 to 57.8 in the same two columns on the same seeds. The joint
  change brings it, by 6 to 14 points a cell. With one ATGM Cell more the joint head is back near dev's figures.
- The turtle column barely moves: 94.3 / 95.8 on dev, 96.9 / 95.3 on the joint head's shipped table.
- One block, 192 games a cell.
