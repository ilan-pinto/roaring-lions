# GH-2981: why two versus rooms lean, and what was tried (25 Dec 2026)

Measured on dev a7046a608. This file is the record; no data is changed by the commit that adds it.
Bot games, both seats attack-moving, as the drift check plays them. Tuning block: `seedOf(n)`, n from 400000. The judging block
(500000 to 502399) is untouched and stays so until one final change per room is chosen.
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
2. **The ground is level.** The map, seats, camps and forces are half-turn twins. With every unit's start moved by a random
   0.02 / 0.05 / 0.1 tile the same room reads west 49.5 / 51.4 / 54.0 (600 games each; shipped on those 600: 65.2).
   The old table start layout (no assembly layout): 52.3. The fair open-tile rule alone: 61.8 (no effect here).
3. **Where the one opening goes wrong:** by tick 60 the east's Namer, Eitan, Shoded and D9 are no longer twins of the west's,
   and by tick 130 three of them trail by a tile (vehicles filing round their own camp, which stands inside the start block).
   Both helicopters open fire in the same tick (139); from tick 142 the two ends stop being twins in the fight too.
4. **The shipped camp tile is the unlucky one.** 34 camp positions within 4 tiles (300 games each, dev): the shipped (13,37)
   reads west 65.7, the worst of all; the median position reads about 50; the four one-tile neighbours read 47.8 to 52.7.
5. **The joint driving fix alone brings the shipped room to 52.4** (999 games), because it changes how the vehicles file out.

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

## Tried / in hand
- Milh Flats camp: 8 exits and 34 camp positions screened on dev (300 games). Shortlist being read on dev and joint.
- Beit Sahwan points: income, distance between the west grounds, kill points and the bot's split are being screened (300 games).

## Left
- Choose one smallest data change per room; read it on dev and joint; judge once on 500000-502399, every room of both maps.
- The room's own gates (`pnpm versus:probe -- --mode=...`), validate:data, the map tests, factory:verify.
- Top-down before and after sheets.
