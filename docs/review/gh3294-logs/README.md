# GH-3294: four long runs, and a replay of Jurf Nadi IV on Harder

Commit e0d07ef3e, clean checkout. Machine "old-mac" (M3 Pro, macOS 27.3), Node 25.9.0 (not 22), Python 3.10.14 with numpy 1.26.4, 1 January 2027.
The logs are whole. Only the home folder (`~`) and the system's temp folder are replaced, and each has a header with the commit and the Node version.

| log | command | exit | result |
|---|---|---|---|
| `gh3294-playtest.log` | `pnpm playtest` | 1 | three credit lines (11151 against 11131); Jurf Nadi III on Harder 7 of 8 |
| `gh3294-nightly.log` | `PT_POSTURE_SEEDS=30 pnpm playtest` | 1 | the same three lines; Jurf Nadi III 28 of 30, Wadi Halam I and Khan Rafid IV 29 of 30, and **Jurf Nadi IV 28 of 30 on Harder, where 29 is accepted** |
| `gh3294-balance.log` | `pnpm balance` | 0 | all targets met, base and max tier |
| `gh3294-suite.log` | `pnpm exec vitest run` | 0 | 2,227 files and 46,400 tests passed, 5 files and 62 tests skipped, none failed, none ran out of time |

The playtest and the suite ran alone; the 30-seed playtest and the balance run ran side by side.

## Jurf Nadi IV on Harder: seed 8 is not lost by GH-3294

The four Jurf Nadi plans were replayed down their own ledgers, as the playtest plays them (`jurf-nadi-replay.ts.txt`). On the branch the replay loses the very seeds the 30-seed playtest loses.

| commit | the sweep's 30 seeds | 301 seeds (424242 and 1 to 300) |
|---|---|---|
| 5d0601842, dev just before PR 3501 | 29 (24 lost) | 287 won |
| 4d7eb9c7c, dev | 28 (8 and 24 lost) | 286 won |
| e0d07ef3e, this branch | 28 (8 and 24 lost) | 288 won |

- Seed 8 plays the same on dev and on this branch: same routes, same losses, same second. Dev first loses it at 93ac06582 (GH-3494, PR 3501).
- Over 301 seeds the three commits win the same share, 95 to 96%. PR 3501 turned two seeds to a loss (8 and 215) and one to a win (220); that is no sign of a weaker plan.

### How seed 8 is lost (the same on dev and on the branch)

- The objective is `the_last_routes`: five routes down inside 360 s. Four are down by 160.7 s. The last, route a, is never charged.
- Two rifle cells that come in from the north shoot all three engineer teams on the way to route a, at 184.5, 184.6 and 192.6 s. No engineer is built after that, and the clock ends the mission at 360 s.
- Just before PR 3501 the same engineers live, and route a is down at 223.8 s.
- Seed 24 is lost on `the_complex`: one work of sixteen still stands at 360 s. That is also the same on dev and on the branch.

### The camp, branch against dev

In seeds 8 and 24 the camp's three units come out in the same second, on the same spot, and have walked 3 tiles at the same time: the mortar team at 19 s, the engineers at 39 s, the rifle squad at 172 s.
Over the 301 seeds, 889 of 896 units come out in the same second and all on the same spot. The time to walk the first 3 tiles is the same for 879 of 894, and differs by 0.8 s at most.

`jurf-nadi-head.jsonl.gz`, `jurf-nadi-dev.jsonl.gz` and `jurf-nadi-before3494.jsonl.gz` hold every replayed game.
