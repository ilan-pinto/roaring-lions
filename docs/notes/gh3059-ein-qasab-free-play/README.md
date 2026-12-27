# Ein Qasab in Free Play: a fight's frame times, and how troops stand out (GH-3059)

27 Dec 2026, on the rain-map trees' branch (`60184cd41`). Apple M3 Pro, ANGLE Metal, Chromium 159, music off. Free Play is a developer
tool since 18 Dec (GH-2751), so a player meets this map in `ein_qasab_1_recon`; the readings stand for that ground too.

## A fight, against a dry map of the same size

`/free-play/ein_qasab` against `/free-play/wadi_halam_basin` (both 48x48, both listed), with Free Play's own forces: 30 units a map, 25
alive on average while timed. 1440x900 at DPR 2, load 1.3 to 2.5. Both sides attack-move on the middle of the line between their start
points; from the first heavy exchange (tick 160 on both maps) 30 s of battle are played at three frames a tick, and every frame is timed
to a 1x1 readback. The two pages take turns of 20 ticks; three runs; the battle is the same one in every run. Median / 95th percentile, ms:

| Quality, zoom | Rain, fighting | Dry, fighting | Rain minus dry | Rain, before the fight | Dry, before the fight |
|---|---|---|---|---|---|
| High, 1 | 21.1 / 22.0 | 21.6 / 22.6 | -0.5 / -0.6 | 19.6 | 20.7 |
| High, 2.2 | 20.5 / 21.8 | 20.3 / 21.4 | +0.2 / +0.4 | 15.7 | 16.0 |
| Medium, 1 | 17.3 / 18.1 | 17.6 / 18.5 | -0.3 / -0.4 | 15.4 | 16.6 |
| Medium, 2.2 | 17.0 / 18.2 | 16.7 / 17.7 | +0.3 / +0.5 | 12.3 | 12.5 |
| Low, 1 | 14.6 / 15.5 | 14.3 / 15.1 | +0.3 / +0.4 | 12.7 | 13.3 |
| Low, 2.2 | 14.1 / 15.4 | 13.3 / 14.3 | +0.8 / +1.1 | 9.6 | 9.5 |

- The rain map is not much slower: 0.8 ms at the most (Low, close), and faster than the dry one at play zoom on High and Medium.
- It draws less: 287 draws and 3.9 M triangles against 358 and 5.2 M at zoom 1 on High.
- **The two battles are not equally hot.** The same forces fired 306 shots in the zoom-1 turns on the rain map and 517 on the dry one, so
  a part of the fighting's cost is missing on the rain side. Read the table as "about the same", not as a rain map that is cheaper.
- A frame timed this way is longer than one in play, because the readback makes the processor wait for the graphics card. The columns
  compare with each other; they are not a frame rate.
- Frames over 33 ms: 3 in 2,700 on the rain map at High zoom 1 (longest 34 ms), 11 on the dry one (longest 76 ms).

## How well troops stand out

`tools/src/perf/wet-readability.ts`'s own measure, High, DPR 1, four figures a cell, each on clean ground of its own and not behind a tree
(in the marsh the reeds stay: they hide 6 to 31% of a figure). The number is the share of the figure's pixels at CIEDE2000 15.6 or more
from the ground behind them. The side ring, the marker and the outline are hidden, so this is the figure alone. Zoom 1 / zoom 2.5:

| Figure | Wet road | Marsh | Wet grass | Dry road | Dry grass |
|---|---|---|---|---|---|
| KDF rifle squad | 71 / 68% | 64 / 66% | 58 / 49% | 75 / 71% | 70 / 72% |
| Sarim riflemen | 25 / 27% | 15 / 26% | 58 / 68% | 63 / 60% | 71 / 72% |
| Militia cell | 35 / 36% | 17 / 26% | 63 / 60% | 52 / 49% | 65 / 60% |
| Civilians | 68 / 55% | 59 / 57% | 88 / 84% (three figures) | 62 / 59% | 79 / 72% |

- Enemy infantry is the weak spot on wet road and in the marsh. The rain treatment (`rain-rim.ts`, the lead's ruling of 1 Nov) brightens
  KDF figures only.
- These are the first readings of Sarim, militia and civilian figures on wet ground.
- **Nothing here is called passed.** The lead names the bar (`docs/superpowers/specs/2026-12-17-wetland-free-play-gates.md`, section 2.2).

Not measured: Ein Qasab III and Jebel Matar in a fight, and vehicles against wet ground.
