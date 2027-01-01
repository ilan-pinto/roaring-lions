# GH-3508 slice 2: does a KDF medic team at the start change who wins against the computer?

Readings only. 7,200 games, computer against computer, level hard, seeds 350800 to 351087 (288 a cell and arm), at commit 036f42b27.
Machine: "old-mac" (M3 Pro, macOS 27.3, Node 25.9.0, CPU only). 1 January 2027, 48 minutes.

- `table.md`: the probe's own table, printed by its `--from` from the joined games. It exited 0, so the set is complete and every game fielded its arm.
- `ranges.md`: the same changes with their 95% ranges, and the medic's own numbers.
- `games.json.gz`: every game. `ranges.py` prints `ranges.md` from it (`gunzip -k games.json.gz; python3 ranges.py games.json`, needs numpy).
- `turned-on-time.jsonl`: a replay of 130 games, see "What decides the matches that turned".

## How it was run

The probe gives each map and goal to one process. To use the cores, the seeds were played as 18 parts of 16 (`--seeds=16 --seed-base=…`, `--jobs=1`), nine parts at a time, and joined.
The 100 games of a separate four-seed run are the same games in the joined set, 100 of 100.

The range is a bootstrap over seeds (10,000 draws): a seed is drawn with all its games, with and without the medic. The "plain formula" column is the usual paired one, as a cross-check.
Thirty-two rows are read at once and no correction is made for that, so one row just outside zero is weak evidence by itself.

## Answer, medic held back (as shipped)

| map | change in KDF's share, points | 95% range | more than the noise? |
|---|---|---|---|
| tel_marum | +2.4 | -1.4 to +6.2 | no |
| wadi_tarfan | +2.2 | +1.1 to +3.4 | yes, up |
| wadi_tarfan_l | +6.4 | +5.0 to +8.0 | yes, up |
| all | +3.9 | +2.9 to +5.0 | yes, up |

KDF starts below an even share on every map (33.9%, 29.1%, 11.7%), so each change is towards an even match.
The change is in the annihilation games. In the 1,152 camp games one game turned to KDF.

## Answer, the player's medic sent forward (player is KDF)

| map | change in KDF's share, points | 95% range | more than the noise? |
|---|---|---|---|
| tel_marum | +16.7 | +9.4 to +23.6 | yes, up |
| wadi_tarfan | -5.2 | -9.7 to -0.7 | yes, down |
| wadi_tarfan_l | +10.6 | +6.8 to +14.4 | yes, up |
| all | +5.5 | +2.6 to +8.3 | yes, up |

The medic treats almost nobody here (20 men in 1,440 games) and is alive at the end in 12 of them, so these changes do not come from treating men.

## What decides the matches that turned

On wadi_tarfan_l, 75 games turned to KDF with the medic held back, and in 66 of them no man was treated.
A match that runs out of time goes to the side with the higher surviving value, and a living medic team counts for its 295. To see whether that alone did it,
the 130 games (all maps, medic held back) that turned to KDF and ended on time were replayed (130 of 130 the same):

- 18 of 130 would not have been won without the medic team's own 295. On wadi_tarfan_l it is 5 of 74.
- So the medic's own value is a small part. What else the team does there is not known. It carries carbines and can also draw fire; neither was tested.
