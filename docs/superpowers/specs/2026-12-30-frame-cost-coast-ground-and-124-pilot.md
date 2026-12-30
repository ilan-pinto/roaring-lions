# Frame cost of the Beit Sahwan ground (GH-3325) and of the 124x124 pilot (GH-3348)

30 December 2026. Measured on RL Old Mac; report only, no gate reads this file.

**Conditions of every frame time here.** Apple M3 Pro, macOS 27.3, headless Chromium 159.0.8154.6, ANGLE Metal
(WebGL2, the default `legacy-gl` backend), canvas 2880x1800 (1440x900 at 2x), sandbox at tick 0, fog of war on, music
off, frame loop frozen. A 1x1 `readPixels` ends each frame, so a number is the whole frame, CPU and GPU. Each run is 10
rounds of 30 frames a page, in turns, order reversed every round; the figure is the median. A second page of the base
checkout is the control and should read 0. GPU clock 1372 to 1376 MHz throughout; load average 1.3 to 4.4.
"In" is zoom 1, "out" is zoom 0.35, the furthest a player can go.

## 1. GH-3325: `8a6da90a7` against dev `6f887fff4`

Limit: +0.85 ms on High. **One view is over it: `tel_marum_2` zoomed out, +0.90 ms** (four runs: 0.90, 0.90, 0.92, 0.86).
Every other view is inside it, and the four Beit Sahwan maps are a little faster than dev.

New minus dev, ms a frame (dev's own frame in brackets):

| Map | High, in | High, out | Medium, in | Medium, out | Runs, High / Medium |
|---|---|---|---|---|---|
| `beit_sahwan_outskirts` | -0.25 (15.90) | -0.20 (13.30) | -0.28 (12.50) | -0.20 (12.65) | 2 / 2 |
| `beit_sahwan_2` | -0.42 (15.95) | -0.33 (14.57) | -0.45 (12.40) | -0.35 (13.90) | 2 / 2 |
| `beit_sahwan_3` | -0.30 (15.90) | -0.25 (13.30) | -0.30 (12.57) | -0.25 (12.70) | 2 / 2 |
| `beit_sahwan_4` | -0.40 (17.80) | -0.29 (14.00) | -0.38 (14.70) | -0.30 (13.40) | 2 / 2 |
| `tel_marum_2` | +0.75 (15.90) | **+0.90** (13.20) | +0.52 (12.80) | +0.60 (12.60) | 4 / 2 |
| `tel_marum_3` | +0.65 (16.10) | +0.51 (12.90) | +0.53 (12.98) | +0.44 (12.30) | 4 / 2 |

- Control: -0.03 to +0.05 ms in every row.
- View centres, zoomed in: outskirts [31,22], II [38,22], III [28,21], IV [28,22], Tel Marum II [32,38], III [18,30].
  Zoomed out: [24,24].
- `tel_marum_2` draws about 0.16 M more triangles than dev on High in both views (1.70 to 1.86 M zoomed out).
  Which part of the look costs the time was **not measured**.
- A first High run of the four Beit Sahwan maps overlapped another job's tests on this Mac. It is left out of the
  table and was run again; it differed from the repeats by 0.3 ms at most.
- **Not measured:** Low, dusk, and any frame after tick 0.

## 2. GH-3348: the 124x124 pilot `b6fa20202` against today's 48x48 `qarn_hadid_2` (dev `6f887fff4`)

### Frame time

| View | High | Medium | Low |
|---|---|---|---|
| Start of the mission, in | 15.40, +1.35 | 12.40, +1.40 | 9.90, +1.40 |
| The shoulder gate, in | 14.70, +0.35 | 11.55, +0.35 | 9.10, +0.40 |
| Whole view, out | 12.90, **+10.56** | 12.40, **+10.26** | 10.00, **+10.14** |

Today's frame, then what the pilot adds; ms, 3 runs. Control 0.00 to +0.05. Centres, today and pilot: start [24,42]
and [45,92]; gate [14,15] and [35,65]; out [24,24] and [62,62].

- **Zoomed in, the size costs little.** Part of the start's +1.4 ms is the view: today's start stands at the map's
  edge, with empty ground behind it, and the pilot's has land on all sides.
- **Zoomed out, the frame is about 23.5 ms on High (43 frames a second)** and about 20 ms on Low. The setting hardly
  matters. The view holds 5.02 M triangles against 1.63 M.
- **It is the rocks and trees.** Hiding one layer at a time in that view on High (one page, 4 readings each):
  decor (rocks and trees) **9.55 ms**, units 1.04, ground scatter 0.49, buildings 0.20, overlays 0.15, props 0.10, all
  others under 0.1. Rocks are 0.81 M triangles and foliage 0.74 M in one pass.
- **The shipped 96x96 map already has this cost.** `long_crest` zoomed out at [48,48] reads 21.45 ms on High and
  17.95 on Low (1 run of 6 rounds).
- The decor is not cut into chunks, on purpose (`docs/agent-notes/terrain-rendering.md`, "Chunks"): that was measured
  at zoom 1 and above, not zoomed out. A cheaper rock and tree for the far zoom is the obvious thing to try; **not tried**.
- The pilot's branch starts from `fc8a1ea16`, a little before `6f887fff4`. The one render change between them
  is how the tunnel spoil marks are listed (GH-3329); this map's cost from it was not measured apart.

### Loading time

`perf:load`, `qarn_hadid_2_foothold`, production build, served from this Mac, no throttling, empty cache, 1400x900 at 1x,
ANGLE Metal, 3 loads each, in turns:

| | Deploy screen | Ready to deploy | First frame |
|---|---|---|---|
| Today, 48x48 | 0.16 s | 1.31 to 1.35 s | 1.99 to 2.05 s |
| Pilot, 124x124 | 0.16 s | 1.72 to 1.77 s | 2.70 to 2.74 s |

About 0.4 s later to "ready" and 0.7 s later to the first frame. The download is the same, 237 requests and 43.69 MiB.

### Graphics memory

`perf:memory`, `qarn_hadid_2_foothold`, production build, 1400x900 at 1x, ANGLE Metal, read after 5 s of play (tick 127
on the pilot). Two walks of each build gave the same graphics figure. The gate's limit is 1015 MiB.

| | Graphics memory | JS heap and buffers |
|---|---|---|
| Today, 48x48 | 675.2 MiB | 94.5 MiB |
| Pilot, 124x124 | 712.3 MiB (+37.1) | 108.2 MiB (+13.7) |

**No late reading for either build.** The tool refuses it on this mission: four `hesco` pictures never came into view.
That is so on dev too, so it is not the pilot's doing.

Most of the growth is the ground itself: 26.2 MiB of geometry and textures today, 55.3 on the pilot. Decals add 4.2 MiB.
