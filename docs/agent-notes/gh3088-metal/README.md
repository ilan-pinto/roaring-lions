# GH-3088 on Metal: hits on a building by weapon (23 Dec 2026)

`0ed5d4483` (after) against dev `586b5549c` (before). M3 Pro, ANGLE/Metal, 1280x720, DPR 1, quality high, load 3 to 5.

**Pictures.** `hit-rows-z1.jpg`, `hit-rows-z2.5.jpg`: the script of the PR, each weapon in its own run (`--only=`) and with the `fog` layer hidden.
Taken in one run, rubble and smoke of the earlier rows stay on the ground and the house stands in the shroud.

**Four Lavis at four garrisoned houses, the real sim, no pause** (`zz-hits.ts.txt`; houses and crews are kept alive by the bench), one house brought down at the end:

| | before | after |
|---|---|---|
| Pieces live at 60 s / 90 s / 100 s (pool 1,026 slots) | 344 / 512 / 574 | 680 / 992 / 1,026 |
| Dropped by the tanks' own hits, 113 s | 0 | 64 |
| The falling house's 48 pieces | 48 placed | **0 placed, all 48 dropped** |
| `renderer.frame()` median / p95, ms | 3.4-3.8 / 4.2-4.6 | 3.4-3.7 / 4.1-4.6 |
| Whole frame, GPU drained, median / p95, ms | 8.5 / 9.0 | 8.2 / 9.0 |
| The debris layer's share of it (on - off) | 0.1 ms, 6 calls | 0.1 ms, 6 calls |
| Longest frame at the collapse | 133 ms | 133 ms |

`collapse-before-after.jpg`: before on the left, with the clinic's rubble; after on the right, without. The PR's own `--load --seconds=110`: peak 600 against
1,026 live, frame p50 4.7 and 4.7 ms, p95 5.3 and 5.2; its house falls at 55 s, before the pool is full, so it does not show the drop.

One run a side. Houses do not last this long in play: this is the upper bound.
