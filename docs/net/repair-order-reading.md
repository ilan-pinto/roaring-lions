# The repair order in versus: a reading (GH-3191, part of GH-10)

Report only, 28 December 2026. **The order stays closed in every room.** No roster, data or tuning file changes.
The lead ruled it closed until a probe read it (D9, 20 December); this is that reading, on save epoch 11.

## Recommendation: keep it closed for now

Nothing measured speaks against opening it: no room went from inside the 60 to 40 bar to outside it, and no
shift in who wins is large enough to count as a finding. But the rooms that matter most were hardly read.
Against Sarim only the KDF gets the order, and there a repair finished in **19 of 1,920 games**. This says
little about a player who pulls a damaged tank back to the D9, which the rule below never does.

What would settle it: a probe whose rule pulls damaged vehicles back (in both arms, so that the pull-back is
not read as the repair), or play by hand. The decision is the lead's.

## The rule (the result is about this rule, not about a human player)

Once a second, each D9 with no job takes the nearest damaged vehicle of its own side that the sim accepts
(a part knocked out, or below the repair's 85% ceiling), however far, if no armed enemy is within 10 tiles of
it. The vehicle stops where it is, and it and the D9 take no other order until the job ends. An armed enemy
coming within 10 tiles ends the job, and both rejoin at the side's next order (every 20 s). The rule sees the
sim's truth, spotted or not, as the probe's march does.

The 10 tiles stayed; a reach limit and a damage threshold were dropped. That was chosen on how often the order
was used (19 games in 120 against 8), on seeds outside this report's, before any result was read.

## How it was read

- 32 rooms: every room the lobby offers in which a side fields a D9. All eight open maps, mirror and against
  Sarim, annihilation and each win mode. Field-works rooms are an option, not a win mode, and were not read.
- 192 seeds a room, closed and open on the same seeds: `seedOf(n)` for n from 90000 to 90191.
- Each room plays the probe's existing game for it: placed forces for a mirror annihilation, the skirmish
  economy for an annihilation against Sarim, the mode arm for a win mode.
- The D9 alone gets its block back. The demo squad stays stripped, and the passive field assist is in both arms.
- The closed arm is the probe's existing game with the room's own values (a test holds that nothing is added).
  The plain command reproduces it with `--cap=<the room's match cap in seconds>` and `--air-only` for a mirror
  annihilation, `--cap` and `--economy` against Sarim, and `--mode=<camp|points|flag>` for a win mode. Six rooms,
  one or more of each kind, 1,152 games, were compared with that command seed for seed: none differed. (The
  command's defaults are a 10 minute cap and no aircraft-only rule, so they are not this table.)
- The table builder refuses a seed that differs between the arms although no order was given.
- The open arm measures the **whole rule**: the vehicle standing still and the D9 leaving the march, as well as
  the repair itself.

## What it found

| | Games a side of the table | With an order | With a finished repair | Winner changed |
|---|---|---|---|---|
| All rooms | 6,144 | 1,197 | 593 | 278 |
| Mirror rooms | 4,224 | 1,124 | 574 | 267 |
| Against Sarim | 1,920 | 73 | 19 | 11 |

- **Two rooms are marked "moved"** by the table's paired sign test: Rujm Sawda annihilation mirror (west 40.1%
  to 50.0%, p = 0.001) and Milh Flats points mirror (west 43.8% to 52.1%, p = 0.020). **Do not count either as
  a finding.** Both had a closed arm well off even on these seeds. The test assumes a changed game is as likely
  to flip either way; if the room is really near even, a rule that only reshuffled games would already flip more
  of them toward the side that was behind, and the same test then gives about 0.03 and 0.12. Rujm Sawda read 52%
  west before (`gh2981-even-rooms.md`, 300 games), and Milh Flats points 47.6% (2,400 games). With 32 rooms, one
  or two pass p < 0.05 by luck.
- The test was tightened after the first table was read: a shortcut had also marked a 5 against 0 shift.
- **No sample (no repair finished) in 7 rooms**, three of them against Sarim. They are not called fair.
- An order with no finished repair can still change a game, because the vehicle stops and waits
  (Beit Sahwan annihilation: 15 orders, none finished, 8 winners changed).
- **Outside the bar with the order closed, and so not caused by it:** Beit Sahwan annihilation mirror (west
  64.6% here; `gh2981-even-rooms.md` already has it at 59 to 61% west) and Wadi Tarfan flag mirror (east 61.5%
  here; the same file read it at 47.5% west on 1,000 games, older data). Not looked into here.
- Why it is rare: a damaged vehicle is usually still near an armed enemy, the D9 moves at 0.6 tiles a second,
  a part takes 30 seconds, and many of these games end in two or three minutes.

## The tables

A mirror row is west / east by seat, both KDF. In a `kdf/sarim` row the KDF sits west, in a `sarim/kdf` row
east; the second table adds the two up by side. Length is the mean game in seconds. "Hull points" is what
vehicles gained while a D9 was working on them, the crew's own field recovery included. "Running" is a job
still open when the game was decided.

| Cell (west/east) | Closed west / east % | Bar | Open west / east % | Bar | Winner moved W→E / E→W / draw | p | Length s closed / open | Repairs ordered / started / finished / interrupted (called off, lost, other) / running | Parts | Hull points | Read |
|---|---|---|---|---|---|---|---|---|---|---|---|
| beit_sahwan_outskirts annihilation kdf/kdf | 64.6 / 35.4 | OUTSIDE | 65.6 / 34.4 | no sample | 3 / 5 / 0 | 0.727 | 135 / 136 | 15 / 15 / 0 / 15 (13, 0, 2) / 0 | 0 | 13 | no sample |
| beit_sahwan_outskirts points kdf/kdf | 47.4 / 52.6 | within | 47.9 / 52.1 | within | 4 / 5 / 0 | 1.000 | 165 / 165 | 35 / 35 / 9 / 25 (13, 6, 6) / 1 | 2 | 4194 | no move beyond chance |
| tel_marum annihilation kdf/kdf | 50.0 / 50.0 | within | 50.0 / 50.0 | within | 2 / 2 / 0 | 1.000 | 123 / 124 | 16 / 16 / 4 / 5 (4, 0, 1) / 7 | 1 | 2179 | no move beyond chance |
| tel_marum points kdf/kdf | 49.5 / 50.5 | within | 50.0 / 50.0 | within | 1 / 2 / 0 | 1.000 | 400 / 395 | 30 / 30 / 6 / 22 (18, 1, 3) / 2 | 7 | 7344 | no move beyond chance |
| tel_marum annihilation kdf/sarim | 42.2 / 57.8 | within | 42.2 / 57.8 | no sample | 0 / 0 / 0 | 1.000 | 372 / 372 | 0 / 0 / 0 / 0 (0, 0, 0) / 0 | 0 | 0 | no sample |
| tel_marum annihilation sarim/kdf | 54.2 / 45.8 | within | 54.2 / 45.8 | no sample | 0 / 0 / 0 | 1.000 | 401 / 401 | 0 / 0 / 0 / 0 (0, 0, 0) / 0 | 0 | 0 | no sample |
| wadi_tarfan annihilation kdf/kdf | 52.6 / 47.4 | within | 52.1 / 47.9 | no sample | 1 / 0 / 0 | 1.000 | 136 / 136 | 3 / 3 / 0 / 2 (2, 0, 0) / 1 | 0 | 380 | no sample |
| wadi_tarfan camp kdf/kdf | 47.4 / 52.6 | within | 47.4 / 52.6 | within | 0 / 0 / 0 | 1.000 | 178 / 179 | 13 / 13 / 3 / 3 (3, 0, 0) / 7 | 1 | 2273 | no move beyond chance |
| wadi_tarfan points kdf/kdf | 55.7 / 44.3 | within | 55.7 / 44.3 | within | 0 / 0 / 0 | 1.000 | 768 / 762 | 19 / 19 / 6 / 13 (3, 7, 3) / 0 | 10 | 10833 | no move beyond chance |
| wadi_tarfan flag kdf/kdf | 38.5 / 61.5 | OUTSIDE | 38.5 / 61.5 | no sample | 0 / 0 / 0 | 1.000 | 145 / 145 | 0 / 0 / 0 / 0 (0, 0, 0) / 0 | 0 | 0 | no sample |
| wadi_tarfan annihilation kdf/sarim | 50.0 / 50.0 | within | 50.0 / 50.0 | within | 0 / 0 / 0 | 1.000 | 471 / 470 | 6 / 6 / 3 / 2 (2, 0, 0) / 1 | 3 | 2405 | no move beyond chance |
| wadi_tarfan camp kdf/sarim | 49.0 / 51.0 | within | 49.0 / 51.0 | no sample | 0 / 0 / 0 | 1.000 | 168 / 168 | 0 / 0 / 0 / 0 (0, 0, 0) / 0 | 0 | 0 | no sample |
| wadi_tarfan annihilation sarim/kdf | 57.8 / 42.2 | within | 57.8 / 42.2 | within | 0 / 0 / 0 | 1.000 | 435 / 442 | 1 / 1 / 1 / 0 (0, 0, 0) / 0 | 1 | 1194 | no move beyond chance |
| wadi_tarfan camp sarim/kdf | 49.5 / 50.5 | within | 49.5 / 50.5 | within | 0 / 0 / 0 | 1.000 | 177 / 175 | 6 / 6 / 2 / 2 (2, 0, 0) / 2 | 1 | 1737 | no move beyond chance |
| milh_flats annihilation kdf/kdf | 47.9 / 52.1 | within | 47.9 / 52.1 | within | 6 / 6 / 0 | 1.000 | 167 / 175 | 52 / 52 / 8 / 36 (36, 0, 0) / 8 | 1 | 3008 | no move beyond chance |
| milh_flats camp kdf/kdf | 55.2 / 44.8 | within | 55.7 / 44.3 | within | 26 / 27 / 0 | 1.000 | 124 / 123 | 254 / 252 / 55 / 180 (106, 29, 45) / 17 | 14 | 21546 | no move beyond chance |
| milh_flats points kdf/kdf | 43.8 / 56.3 | within | 52.1 / 47.9 | within | 13 / 29 / 0 | 0.020 | 649 / 666 | 240 / 240 / 83 / 157 (136, 14, 7) / 0 | 27 | 38885 | moved |
| rujm_sawda annihilation kdf/kdf | 40.1 / 59.9 | within | 50.0 / 50.0 | within | 7 / 26 / 0 | 0.001 | 158 / 161 | 131 / 131 / 63 / 50 (50, 0, 0) / 18 | 4 | 14913 | moved |
| rujm_sawda points kdf/kdf | 55.7 / 44.3 | within | 54.2 / 45.8 | within | 9 / 6 / 0 | 0.607 | 189 / 186 | 180 / 180 / 41 / 82 (36, 15, 31) / 57 | 14 | 21887 | no move beyond chance |
| rujm_sawda flag kdf/kdf | 46.4 / 53.6 | within | 46.9 / 53.1 | no sample | 0 / 1 / 0 | 1.000 | 145 / 145 | 25 / 25 / 0 / 8 (8, 0, 0) / 17 | 0 | 1441 | no sample |
| wadi_tarfan_l annihilation kdf/kdf | 50.0 / 50.0 | within | 50.0 / 50.0 | within | 11 / 11 / 0 | 1.000 | 151 / 153 | 146 / 146 / 48 / 75 (73, 0, 2) / 23 | 7 | 11587 | no move beyond chance |
| wadi_tarfan_l camp kdf/kdf | 52.6 / 47.4 | within | 50.5 / 49.5 | within | 15 / 11 / 0 | 0.557 | 223 / 224 | 184 / 184 / 59 / 88 (70, 7, 11) / 37 | 26 | 30126 | no move beyond chance |
| wadi_tarfan_l points kdf/kdf | 52.6 / 47.4 | within | 53.1 / 46.9 | within | 4 / 5 / 0 | 1.000 | 457 / 456 | 267 / 267 / 137 / 129 (79, 29, 21) / 1 | 126 | 95738 | no move beyond chance |
| wadi_tarfan_l flag kdf/kdf | 51.6 / 48.4 | within | 52.1 / 47.9 | within | 0 / 1 / 0 | 1.000 | 150 / 151 | 22 / 22 / 3 / 12 (11, 1, 0) / 7 | 1 | 2233 | no move beyond chance |
| wadi_tarfan_l annihilation kdf/sarim | 47.4 / 52.6 | within | 47.4 / 52.6 | within | 1 / 1 / 0 | 1.000 | 326 / 327 | 24 / 24 / 7 / 14 (12, 2, 0) / 3 | 6 | 3220 | no move beyond chance |
| wadi_tarfan_l camp kdf/sarim | 57.3 / 42.7 | within | 57.3 / 42.7 | within | 1 / 1 / 0 | 1.000 | 215 / 217 | 22 / 22 / 3 / 15 (10, 5, 0) / 4 | 2 | 4641 | no move beyond chance |
| wadi_tarfan_l annihilation sarim/kdf | 57.3 / 42.7 | within | 59.9 / 40.1 | within | 0 / 5 / 0 | 0.063 | 341 / 328 | 27 / 27 / 7 / 17 (13, 3, 1) / 3 | 5 | 3733 | no move beyond chance |
| wadi_tarfan_l camp sarim/kdf | 52.1 / 47.9 | within | 51.0 / 49.0 | within | 2 / 0 / 0 | 0.500 | 224 / 225 | 18 / 18 / 2 / 10 (7, 3, 0) / 6 | 3 | 2756 | no move beyond chance |
| milh_flats_l annihilation kdf/kdf | 47.4 / 52.6 | within | 46.4 / 53.6 | within | 6 / 4 / 0 | 0.754 | 169 / 172 | 49 / 49 / 20 / 20 (19, 1, 0) / 9 | 15 | 17518 | no move beyond chance |
| milh_flats_l points kdf/kdf | 53.6 / 46.4 | within | 53.1 / 46.9 | within | 3 / 2 / 0 | 1.000 | 508 / 513 | 217 / 217 / 115 / 102 (93, 4, 5) / 0 | 69 | 50006 | no move beyond chance |
| milh_flats_l flag kdf/kdf | 48.4 / 51.6 | within | 49.0 / 51.0 | within | 0 / 1 / 0 | 1.000 | 181 / 180 | 11 / 11 / 6 / 3 (3, 0, 0) / 2 | 0 | 1892 | no move beyond chance |
| long_crest annihilation kdf/kdf | 50.0 / 50.0 | within | 47.9 / 52.1 | within | 8 / 4 / 0 | 0.388 | 171 / 170 | 52 / 52 / 21 / 21 (20, 1, 0) / 10 | 5 | 10943 | no move beyond chance |

| Both spawn orders together | Games | Closed KDF / Sarim % | Bar | Open KDF / Sarim % | Bar |
|---|---|---|---|---|---|
| tel_marum annihilation KDF v Sarim | 384 | 44.0 / 56.0 | within | 44.0 / 56.0 | no sample |
| wadi_tarfan annihilation KDF v Sarim | 384 | 46.1 / 53.9 | within | 46.1 / 53.9 | within |
| wadi_tarfan camp KDF v Sarim | 384 | 49.7 / 50.3 | within | 49.7 / 50.3 | within |
| wadi_tarfan_l annihilation KDF v Sarim | 384 | 45.1 / 54.9 | within | 43.8 / 56.3 | within |
| wadi_tarfan_l camp KDF v Sarim | 384 | 52.6 / 47.4 | within | 53.1 / 46.9 | within |

## To run it again

```bash
pnpm versus:probe -- --repair --list
pnpm versus:probe -- --repair --job=<room>:closed --seeds=192 --seed-from=90000 --out=<dir>
pnpm versus:probe -- --repair --job=<room>:open --seeds=192 --seed-from=90000 --out=<dir>
pnpm versus:probe -- --repair --report=<dir>
```

One job is one room and one arm, and a job whose file exists is skipped. All 64 take about an hour of core time on
an M-series Mac.
