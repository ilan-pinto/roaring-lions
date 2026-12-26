# GH-3152: the walk-up cases where the two medics still overlap

An outside read of `95027e2e8`. Not part of any pull request; kept for the fix and the record.

## Scope
The diff from the merge of `82608ea9e` with `62f07ccf8` (merges cleanly) to `95027e2e8`: 34 files. GH-2817, GH-2998 and GH-3158
content was NOT reviewed; this is GH-3152's own work on top of them. The renderer was read; the tools and Python only in part
(`mesh_rescue.test.ts` read, `medic_casualty.py` and the importer not). No browser: the look is not judged.

## Green at this head
22 test files, 2,017 tests (rescue, gait, take-hold, rescue-pose, anim, role merge, sun glint, surrender arms, manifest readers).
The medic model's hashes match both records (source in the mesh manifest, shipped in art freshness). With the model of
`f37c2a6be` put back, exactly one check is red: the working backs.

## How the probe ran

A temporary test in `ThreeRenderer.take-hold.test.ts`, not committed: for facing in 0, 0x1500, 0x4000, 0x9000; tiles in 1.2, 1.8,
2.6, 4, 6; deg in steps of 7.5, `play({ medic: [9.5 + tiles cos, 5.5 + tiles sin], facing, ticks: 9, walk: 3 })`, then the smallest
`gap(medics[0], medics[1])` over the frames before the take-hold, and the larger `offPlace` in the last `reach` frame.

## Limit: the two medics can still go through each other
`stepAside` helps, but does not finish. Probe: 960 walk-ups (the man lying 4 ways
x 1.2, 1.8, 2.6, 4, 6 tiles x 48 directions). 38 bring the medics under 0.5 m, the worst 0.03 m; none is late to take hold.
The committed test lays him one way only (`facing: 0`, at 2.6 and 4 tiles). There the only bad ones are at 6 tiles.

| man's facing | tiles | from, deg | nearest, m | frames under 0.5 m | short of his place, m | without the step aside: nearest, m | frames under 0.5 m |
|---|---|---|---|---|---|---|---|
| 0 | 6 | 37.5 | 0.03 | 17 | 0.01 | 0.05 | 31 |
| 0 | 6 | 45 | 0.49 | 5 | 0.04 | 0.07 | 33 |
| 5376 | 2.6 | 30 | 0.43 | 17 | 0.01 | 0.37 | 24 |
| 5376 | 2.6 | 97.5 | 0.21 | 17 | 0.01 | 0.04 | 37 |
| 5376 | 2.6 | 105 | 0.28 | 16 | 0.01 | 0.04 | 38 |
| 5376 | 6 | 112.5 | 0.38 | 12 | 0.02 | 0.06 | 37 |
| 16384 | 1.2 | 7.5 | 0.43 | 5 | 0.10 | 0.23 | 17 |
| 16384 | 1.2 | 15 | 0.18 | 7 | 0.10 | 0.07 | 18 |
| 16384 | 1.2 | 22.5 | 0.25 | 7 | 0.11 | 0.10 | 18 |
| 16384 | 1.2 | 30 | 0.46 | 4 | 0.11 | 0.25 | 17 |
| 16384 | 1.2 | 112.5 | 0.35 | 11 | 0.03 | 0.25 | 13 |
| 16384 | 1.2 | 120 | 0.42 | 12 | 0.09 | 0.09 | 14 |
| 16384 | 1.2 | 127.5 | 0.30 | 13 | 0.08 | 0.07 | 15 |
| 16384 | 1.2 | 135 | 0.44 | 9 | 0.07 | 0.14 | 15 |
| 16384 | 1.2 | 172.5 | 0.34 | 7 | 0.10 | 0.15 | 23 |
| 16384 | 1.2 | 180 | 0.11 | 7 | 0.10 | 0.02 | 20 |
| 16384 | 1.2 | 187.5 | 0.34 | 6 | 0.11 | 0.16 | 16 |
| 16384 | 1.2 | 195 | 0.49 | 2 | 0.10 | 0.30 | 10 |
| 16384 | 1.2 | 330 | 0.38 | 14 | 0.17 | 0.06 | 20 |
| 16384 | 1.8 | 0 | 0.19 | 13 | 0.04 | 0.03 | 42 |
| 16384 | 1.8 | 7.5 | 0.34 | 11 | 0.04 | 0.05 | 43 |
| 16384 | 1.8 | 112.5 | 0.32 | 19 | 0.01 | 0.29 | 21 |
| 16384 | 1.8 | 165 | 0.45 | 8 | 0.02 | 0.09 | 34 |
| 16384 | 1.8 | 172.5 | 0.44 | 8 | 0.03 | 0.09 | 38 |
| 16384 | 1.8 | 300 | 0.45 | 12 | 0.02 | 0.45 | 12 |
| 16384 | 6 | 127.5 | 0.03 | 17 | 0.01 | 0.05 | 32 |
| 16384 | 6 | 135 | 0.49 | 6 | 0.04 | 0.07 | 33 |
| 36864 | 1.2 | 300 | 0.44 | 5 | 0.10 | 0.15 | 23 |
| 36864 | 1.2 | 307.5 | 0.44 | 7 | 0.10 | 0.07 | 26 |
| 36864 | 2.6 | 202.5 | 0.49 | 6 | 0.01 | 0.34 | 25 |
| 36864 | 4 | 210 | 0.49 | 7 | 0.01 | 0.36 | 24 |
| 36864 | 4 | 247.5 | 0.29 | 15 | 0.03 | 0.04 | 40 |
| 36864 | 4 | 255 | 0.23 | 17 | 0.04 | 0.04 | 39 |
| 36864 | 4 | 262.5 | 0.16 | 17 | 0.03 | 0.04 | 40 |
| 36864 | 4 | 277.5 | 0.36 | 12 | 0.02 | 0.00 | 50 |
| 36864 | 4 | 285 | 0.37 | 12 | 0.03 | 0.01 | 50 |
| 36864 | 4 | 292.5 | 0.39 | 12 | 0.03 | 0.01 | 50 |
| 36864 | 6 | 217.5 | 0.31 | 20 | 0.01 | 0.22 | 29 |

All 38 cases. With the step aside 35 come less near and 1 comes the same as without it; none comes nearer.
`facing` is the sim's, turns / 65536. Frames are at 60 a second. No case is 0.2 m or more short of his place when the hold is
taken. The commit's "never under 0.59 m over 72 walk-ups" holds only for the heading it tried.

## Unpinned lines: 15 one-line breaks, 6 red, 9 survived
Red: context restore keeps the light bodies; a dead man keeps his; afar ignored; no watch; side not held; old pose kept aboard.
Survived, a player could see it if it broke: a crawler stays on his back; no outline and no far shadow on the man on the ground;
medics already on screen are not dressed when the wounded type comes in second; the wounded type is not warmed; put down off a
stretcher he eases from the drag pose. Survived, housekeeping: teardown and type reload keep the light bodies; skeleton not freed.

## Not run
factory:verify, validate:meshes and perf:census at this head; sim-epoch stays red until GH-3158's record moves.
