# GH-3393: the ridge's foot, with the stone layer cut to a rim

Picture: `gh3393-ridge-foot.jpg`. Today on the left, new on the right. Ein Qasab, High, Metal, 1440x900 at DPR 2, tick 1010,
fog off, HUD hidden. Code head: `eddee233e` (pushed; dev merged in). The ridge itself is as in the first round; the ridge try is
dropped (kept locally on `claude/gh3393-ridge-try`).

## Numbers

Same unit pixels on both sides; mean / darkest 15% / share of pixels over 15.6 (CIEDE2000).

| unit | view | today | new |
|---|---|---|---|
| Sarim squad west of the ridge | play | 12.2 / 27.4 / 0.612 | 11.8 / 27.0 / 0.610 |
| Sarim squad west of the ridge | closer | 10.7 / 27.9 / 0.509 | 10.5 / 27.7 / 0.508 |
| KDF squad by the ridge (1.2 tiles off) | play | 10.5 / 14.9 / 0.472 | 10.2 / 14.8 / 0.471 |
| KDF squad by the ridge (1.2 tiles off) | closer | 7.6 / 15.2 / 0.382 | 7.4 / 14.9 / 0.381 |
| KDF AT team against the rock (0.5 tiles) | play | 8.6 / 17.5 / 0.434 | 8.4 / 17.3 / 0.434 |
| KDF AT team against the rock (0.5 tiles) | closer | 7.3 / 14.7 / 0.354 | 7.3 / 14.6 / 0.354 |
| Sarim squad east of the ridge | play | 8.8 / 24.2 / 0.574 | 9.6 / 24.6 / 0.556 |
| Sarim squad east of the ridge | closer | 8.5 / 24.9 / 0.548 | 9.3 / 25.4 / 0.533 |
| Lavi | play | 15.9 / 25.8 / 0.761 | 15.9 / 25.8 / 0.761 |

- **West squad:** its share is back to today's (the first-round stone layer took it to about 0.54 at play zoom).
- **KDF squads:** shares unchanged; darkest parts 0.1 to 0.3 lower. The darkest floor (15.6) is missed today too.
- **East Sarim squad:** still about 0.015 to 0.018 lower in share, though its mean is higher. Not from the rim: the grass
  there reads as today (median 66, 96, 45 against 65, 96, 44). The ridge top behind it on screen is lighter than today's
  (36, 43, 43 against 24, 29, 34), which is the likely cause; not isolated.
- **Ground west of the rock** (median colour, units hidden): 0.6 to 1 tile out (65, 95, 45) against (65, 96, 44) today;
  0.45 to 0.6 tiles out (67, 90, 51) against (64, 96, 44).

## Gates

`pnpm factory:verify` passed on `eddee233e`. One spec was re-aimed: it averaged the whole map and leaned on the wide layer;
it now measures the ground beside the water.

## Draw calls and frame time

192 today, 212 new in this frame (it was 195 new before dev was merged in). Triangles about the same. The 20 extra are three
groups of small objects (`decor-foliage-small`, `decor-rock-small`, `decor-trunk-small`). Only the new side has them, because
this map's block turns on the cut cliffs, and these are the cliffs' rim stones, rubble and small shrubs. Dev's round-cliffs
change (PR 3462) batches objects that small apart: they now cast no shadow and take no ambient occlusion, so their look on
this head differs slightly from the first round's sheet.

Frame time (High, Metal on an M3 Pro, synced, mean of three alternating rounds, the Mac quiet): 18.32 ms today, 18.33 ms
new. Under the +0.85 ms limit.
