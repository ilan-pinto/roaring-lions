# Points on Milh Flats (large): where the west lean came from (GH-2773, 19 Dec 2026)

**Report only.** No data, tuning or code changes. A fix, or closing the room, is the lead's ruling.

GH-2765 (`versus-fairness-reread-gh2765.md`) found the offered `points` room on `milh_flats_l` at **west 68.2%** on unseen seeds. The
25 Nov note (`maps-and-terrain-design.md`, "Opening it", PR 1803) records the same room at 53.6%.

## The answer

**PR 1893, commit 9b5702152: "spacing: versus and free play start in the assembly layout (GH-1360 S4)", merged 30 Nov 2026.**

It is the first commit on dev that takes west out of band. Shown on its own, on the same seeds as its parent:

| `points`, active seats, `milh_flats_l`, 192 seeds | n 0..191 | n 4000..4191 |
|---|---|---|
| parent e41fde2c1 (a CI-only commit, GH-1883) | west 96 / east 96, **50.0%**, inside | west 91 / east 101, **47.4%**, inside |
| **9b5702152** | west 137 / east 55, **71.4%**, OUTSIDE | west 137 / east 55, **71.4%**, OUTSIDE |
| dev 89584730d (19 Dec) | west 133 / east 59, 69.3%, OUTSIDE | west 130 / east 62, 67.7%, OUTSIDE |

On both ranges, every game is decided by the goal, and each passive seat loses every game.

## How it was found

- **Seeds.** The 25 Nov note does not say which seeds gave 53.6% (103 of 192). Neither range reproduces it exactly at the note's
  own commit (2c7e6818d): n 0..191 reads 50.0% and n 4000..4191 reads 47.4%, so the figure came from another range or an earlier
  tree. Both ranges are in band at 2c7e6818d and out at dev, which makes either a sound good/bad pair. The bisect used n 0..191.
- **The bisect.** `git bisect start --first-parent 89584730d 2c7e6818d` stepped only the merges dev took, 467 commits, with
  `git bisect run`. In a scratch worktree, each step ran `pnpm install --frozen-lockfile --prefer-offline`, then:
  ```
  tsx src/backtest/versus-probe.ts --maps=milh_flats_l --mode=points --seeds=192
  ```
  A step was bad when west won more than 60% of the 192 games. Nine steps, none skipped:

| Step | Date | Commit | West / east | |
|---|---|---|---|---|
| 1 | 15 Dec | ab0fb0bfb render: warm the first blast's programs (GH-2217) | 133 / 59 | bad |
| 2 | 3 Dec | 5af18f76a maps: open The Long Crest (GH-2003) | 135 / 57 | bad |
| 3 | 30 Nov | f2101a01a worker: public matchmaking P0 | 137 / 55 | bad |
| 4 | 27 Nov | 2520d5391 app: the desktop build's slow-graphics dialog (GH-1750) | 96 / 96 | good |
| 5 | 28 Nov | bab5948ab design: the F-35 strike aircraft (GH-57) | 96 / 96 | good |
| 6 | 29 Nov | 4a6d4b128 ladder: arm a level in an economy pairing (GH-1391) | 96 / 96 | good |
| 7 | 30 Nov | cea8feb8b audio: small arms fire from three CC0 recordings | 96 / 96 | good |
| 8 | 30 Nov | e41fde2c1 ci: the version job dispatches ci (GH-1883) | 96 / 96 | good |
| 9 | 30 Nov | **9b5702152 spacing: the assembly layout (GH-1360 S4)** | **137 / 55** | **bad** |

- **Run conditions.** A detached worktree, Node 26, the versus-probe points arm with its own room and self-check (passed every time),
  headless, no browser.

## Why: what the commit changed, and what it did not

The commit moves each versus force, before tick 0, from the spawn table's offsets into the assembly layout, facing the other end
(`start-force-layout.ts`, `layOutForce`). Two measurements bound what that means.

- **The start is still a perfect half-turn twin.** In a scratch script, the points room for seed n 0 was built through
  `buildMatchWorld`, and each side-0 body was compared with its side-1 twin's half-turned position, (96 - x, 96 - y).
  - All 15 pairs match to 0.00 tiles at the parent AND at 9b5702152, facings included.
  - The facings change from diagonal, 57344 and 24576 (each force facing the other along the anti-diagonal), to the axis fronts
    E and W, 0 and 32768. With the seats on the anti-diagonal, `frontToward` breaks the 45-degree tie "to x".
  - So the commit gave neither end a better start; it gave both a different one.
- **The play is not half-turn symmetric, and was not before the commit either.** Swapping the two seats inside `versusSpawns`
  puts side 0, which is spawned first, on seat 1. That start is the exact half-turn image of the normal one, so a symmetric game
  would read the same:

| `points`, n 0..191 | Normal (side 0 on seat 0) | Seats swapped (side 0 on seat 1) |
|---|---|---|
| parent e41fde2c1 | side 0 wins 96 / 96, 50.0% | **side 0 wins 132 / 60, 68.8%** |
| 9b5702152 | **side 0 wins 137 / 55, 71.4%** | side 0 wins 105 / 87, 54.7% |

Before the commit, the swapped start already read 68.8%. The asymmetry that favours west today was in the play all along: a start
that is twinned in tiles is not twinned in outcome. **The commit moved the room's real start onto that asymmetry's bad side; it did
not create it.** PR 1893 read every annihilation cell at 48 seeds per spawn order (`milh_flats_l` KDF v KDF 26 / 22, inside), but
no win mode, so the points room's move went unseen.

**What the asymmetry is: not chased.** Two candidates, neither tested here:
- **The probe's attack-move targets.** `centreOf` in `versus-modes.ts` aims each group at a zone rect's centre as a fixed-point
  number. For even-sized zones that centre lies on a tile boundary: the tells at 22.0 and 74.0, Bir Milh at 48.0 and 48.0. Where the
  sim takes the target's tile, the two sides head for tiles that are not half-turn twins: tile 22's twin is 73, not 74.
- **Order inside the sim.** Ties broken in row-major or entity-id order are not carried by a half-turn. The next section shows the
  order mattering.

Either would also bias a real room's play, not only the probe's; that is for whoever takes the fix.

## The end-order effect (GH-2765), partly explained

GH-2765 found that on `milh_flats_l`, with the same sides on the same seats, which end is "friendly" moves the faction cells. The
friendly end is the one spawned first and given its orders first. The same comparison at the two commits, placed forces,
n 27650..27841. The seats are swapped in the probe's `play()` as in GH-2765, and the numbers are Sarim's share:

| Pair: same sides on the same seats | Parent e41fde2c1 | 9b5702152 |
|---|---|---|
| Sarim on seat 0: normal Sarim-friendly against swapped KDF-friendly | 64.6% against 68.8% (4.2 points) | **69.3% against 50.5% (18.8 points)** |
| Sarim on seat 1: normal KDF-friendly against swapped Sarim-friendly | 72.4% against 65.1% (7.3 points) | 55.7% against 47.4% (8.3 points) |

- The large end-order gap (about 19 points, z about 3.8) arrives with this commit, in the pair with Sarim on seat 0.
- The other pair's smaller gap was there before it.
- Before the commit, Sarim led every faction cell on this map. That is the old reading that keeps `milh_flats_l` mirror-only
  (`FACTION_MATCHUP_MAPS`).
- So the end-order effect is the same kind of finding as the points drift: the play is not equivariant under a swap the map's
  symmetry says should change nothing, and the assembly start changes which way that shows.

## Also reported

- **The field-works arm cannot read unseen seeds.** `versus-works.ts` has no `--seed-from` and always plays seeds 0..n-1. Its
  readings can only be repeated, never held out. Not filed.
- **Nothing in this bisect touched `data/versus/modes/milh_flats_l.json` or the map.** The mode file and the map bytes are the
  25 Nov ones (sha256 a4a67539... for the map).
