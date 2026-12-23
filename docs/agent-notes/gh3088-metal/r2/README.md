# GH-3088 on Metal, second round (23 Dec 2026)

`7c8cdd9e0` (PR 3090) against dev `586b5549c`. M3 Pro, ANGLE/Metal, 1280x720, DPR 1, quality high. The PR's own capture script on both sides.

**Pictures**
- `hit-rows-z1.jpg`, `hit-rows-z2.5.jpg`: rifle, 30 mm, Kornet and 120 mm, dev beside the PR, 150 and 2,500 ms after the shot.
- `rifle-close.jpg`: the rifle at zoom 2.5. A soft puff, no coin. It is orange against a grey-brown wall, and it comes with the shot, not with the round: at
  +150 ms it is on the wall while the tracer is still under way (`structFacePuff` runs on the `structureHit` event).
- `tank-vs-kornet-same-moment-z1.jpg`, `-z2.5.jpg`: the two candidates for the 120 mm beside the Kornet, each at the same time after its own hit (taken every
  250 ms; the shell lands about 1.25 s earlier than the missile, so the +2,500 ms pictures of the rows are not a fair pair).
- `collapse-before-after.jpg`: the house brought down with the pool full; dev on the left, the PR on the right. The dust still covers the rubble here, so
  the count in the table is the evidence, not the picture.

**Changed pixels 5 s after the hit, zoom 2.5** (against the picture before it, a rough size of what stays)

| | Kornet | 120 mm, 16 + 6 | 120 mm, 22 in front |
|---|---|---|---|
| Rubble before the wall (the box also holds the foot of the burn mark) | 2,015 | 3,906 | 3,832 |
| Burn mark on the wall | 1,384 | 13,927 | 14,180 |

**Four Lavis, no pause, houses kept alive** (`../zz-hits.ts.txt`), dev / PR / PR / dev:

| | dev | PR |
|---|---|---|
| Live at 100 s (pool 1,026 slots) | 574, 574 | 1,026, 1,026 |
| Dropped by the tanks' own hits | 0, 0 | 64, 64 |
| The falling house's 48 pieces | 48, 48 placed | **48, 48 placed** |
| `renderer.frame()` in the last 10 s, median / p95, ms | 3.3 / 3.7, 2.9 / 3.6 | 3.5 / 4.3, 2.9 / 3.4 |
| Whole frame, GPU drained, median, ms | 22.0, 21.8 | 21.4, 20.5 |
| Longest frame at the collapse, ms | 333, 150 | 167, 150 |

The first dev run shared its first half minute with a picture run of mine; the second one is clean. The drained frame was 8 to 9 ms on both sides in the first
round and is 21 to 22 ms on both sides here: the state of this Mac's graphics chip, not the change. Compare it only within a round.
