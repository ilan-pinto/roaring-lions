# GH-3114: the WebGPU ground port, read on a Mac's GPU

24 Dec 2026. Branch `claude/gh3114-node-sand` at `24becb3d3`, against the old renderer at the same commit and against the new
renderer on dev `90c57af4e`.

**Verdict: it passes.** The new renderer's ground now matches the old one, the slopes still read as rock, the walls neither shimmer
nor smear, and it is faster than dev, not slower. It costs 10.7 MiB more texture memory on an arid map and 5.3 MiB on a green one.

## 1. Pictures

Mean difference from the old renderer, 0 to 255. The issue's own number for sand at zoom 5 was 7.3; dev gives 7.32 here.

| Place | Zoom | dev | this branch |
|---|---|---|---|
| Sand, `beit_sahwan_outskirts` (40.5, 39.5) | 1 / 2.5 / 5 | 3.58 / 5.88 / 7.32 | **0.58 / 0.23 / 0.18** |
| Road, `khan_rafid` | 1 / 2.5 / 5 | 3.95 / 3.53 / 5.55 | **1.85 / 0.87 / 0.17** |
| Green, `wadi_halam_basin` | 1 / 2.5 / 5 | 8.06 / 11.70 / 14.75 | 5.75 / 7.72 / 6.90 |
| The same, grass and decor hidden | 1 / 2.5 / 5 | 3.69 / 5.09 / 9.40 | **0.43 / 0.26 / 0.46** |
| The same, on a soil patch | 5 | 18.47 | **0.52** |

- Sand: the fine cross ripples, the large soft patches and the soil are back. Brightness spread at zoom 5: 9.5 old, 9.6 here, 6.8 dev.
- Green: soil is back, and there is no mottle, as intended. What is left of the difference is the new renderer's own grass, which the
  old one does not have; with the grass hidden the two agree.
- `sand.jpg`, `road.jpg`, `green.jpg`, `green-bare.jpg`. The numbers are the middle 640x450 pixels, except the grass-hidden rows (whole frame).

## 2. Slopes

`deir_amun_2`: the slopes are the same grey rock as on dev, not near white. Mean color of a slope at zoom 2.5: dev (159, 149, 123), here
(159, 148, 123). A second slope: dev (157, 143, 115), here (158, 143, 115). `slopes.jpg`.

Expected, but worth knowing: on slopes the two renderers still differ (3.4 to 7.8), because the grey rock (GH-1226) exists only in the
new one. Soil that the old renderer draws on a slope is mostly covered by rock in the new one.

## 3. Walls

No smear and no added shimmer. The four `^` tiles on `wadi_tarfan` have almost no wall, so the tall walls on `deir_amun_2` were read too.
The camera moved one pixel in eight steps at zoom 5; the change per step is set against the picture's own detail.

| Arm | Walls: change / detail | Jumps over 30, per 100k pixels | `wadi_tarfan`: change / detail | Jumps |
|---|---|---|---|---|
| Old renderer | 0.149 | 66 | 0.159 | 98 |
| New, dev | 0.145 | 55 | 0.160 | 74 |
| **New, this branch** | **0.145** | **50** | **0.160** | **75** |
| Spoiled on purpose (no mipmaps, nearest texel) | 0.301 | 339 | 0.274 | 415 |

The last row shows that the check can fail. `walls.jpg`, `cliff.jpg`.

## 4. Cost: new renderer, dev against this branch

**Corrected 24 Dec, afternoon.** The first version of this table was wrong: it drew six frames in one go and divided by six, but the new
renderer draws the scene only once per animation frame (counted: 21 render passes for the first of the six, 1 for each of the others). Its
"milliseconds a frame" were not that. Everything below was measured again with one real frame per animation frame, and the script stops if
any frame makes a different number of passes.

Milliseconds between two frames finishing on the GPU, mean / 95th percentile. The canvas is 6400x4000, so that the GPU and not the screen
refresh is the limit: these are for comparing, not the game's frame time.

| View | Quality | dev | this branch | Change |
|---|---|---|---|---|
| **Mixed ground, `deir_amun_2` (decides)** | high | 42.7 / 43.8 | **38.0 / 39.2** | **-4.6 (-11%)** |
| | medium | 27.3 / 28.9 | **23.2 / 37.5** | **-4.1 (-15%)** |
| Sand, `beit_sahwan_outskirts` | high | 38.3 / 39.2 | 34.3 / 35.3 | -4.0 (-10%) |
| | medium | 26.6 / 43.2 | 22.9 / 42.1 | -3.6 (-14%) |
| Green, `wadi_halam_basin` | high | 41.0 / 42.3 | 37.6 / 39.1 | -3.4 (-8%) |
| | medium | 26.6 / 40.4 | 24.8 / 28.3 | -1.7 (-7%) |
| Green, at a soil patch | high | 49.5 / 53.9 | 43.8 / 48.0 | -5.7 (-12%) |
| | medium | 35.1 / 36.8 | 29.6 / 45.7 | -5.4 (-15%) |

- 200 frames per arm and row in blocks of 25, order A B B A twice, both page orders. All 16 page pairs point the same way.
- Control, this branch against itself on the deciding view: 38.8 against 38.8 (high), 24.2 against 24.2 (medium).
- The GPU clock was read beside the frames and stayed at about 1380 MHz in every block of the table. A page pair takes 6 to 12 s. The first
  medium run of the deciding view had blocks where the clock fell to 1196 MHz; it was dropped and repeated (it read 32.2 against 26.8).
- At medium the 95th percentile says little: frames land on screen refreshes, so single ones wait for the next.
- `cost-views.jpg` shows the views. The sand view is mostly, not only, open sand: two buildings and a soil patch are in it.

At normal size (2880x1800, one frame per screen refresh, frame start to GPU idle) the deciding view at high gave 13.0 to 13.3 ms on dev and
11.6 to 12.7 here (block medians, two page pairs), better in every block. **At medium this way of measuring does not work:** the GPU changes
its clock and whole blocks jump between about 8 and 14 ms.

**Texture memory** (every live GPU texture counted): arid +10.7 MiB (two more 1024 images, soil and mottle), green +5.3 MiB (soil).
Nothing else changed. dev already downloaded both images without drawing them, so there is no extra download.

## 5. Low quality, and images that arrive late

- Low: sand and green at three zooms are identical to dev, to the pixel.
- Soil and mottle held back until after boot: plain sand first, no error, then the same picture as a normal boot, to the pixel.

## Seen on the way, not caused by this branch

- **The WebGL2 fallback is about 5% darker at zoom 1** (mean brightness 104.4 against 110.2 for the old renderer, the same place; dev 105.3).
  At zoom 5 it agrees. The cause was not looked for.
- On the green map at high, frames became almost three times slower late in one kind of timing run, in both arms alike (about 17 to 46 ms).
  It is the GPU lowering its clock in a timing loop that waits after every frame. See GH-3155.

## Conditions and limits

MacBook M3 Pro on mains power, headless Chromium through Playwright, WebGPU on Metal (`apple / metal-3`), old renderer on ANGLE Metal.
Pictures: 1280x720 at DPR 1, high, day, tick 210, sim frozen from boot, HUD, fog and overlays hidden, music off. Cost: DPR 2, tick 210, one
browser with both pages open. Dev server builds, not a release build.

- Load on the machine during the corrected cost runs: 4 to 9 (other work ran beside them, no other browser and no Blender).
- One Mac only. No other GPU was read.
- `zz-ground.ts.txt` and `zz-cost.ts.txt` (the corrected one) are the scripts, scratch quality; they run from `tools/src/perf/`.
