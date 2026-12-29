# GH-3155: frames almost three times slower late in a timing run

24 Dec 2026. dev `90c57af4e`, one MacBook M3 Pro on mains power.

**Cause: the GPU lowers its clock, from about 1375 to 338 MHz.** It is not memory, a leaking pool or garbage collection, and it is not one
renderer: the old (legacy) and the new (node) one both do it.

**Can players meet it? Yes, but it costs them about a second.** In a visible window on an unlocked Mac the clock also falls in a quiet
minute (3 of 4 runs), but when a fight starts it is back at full speed after 1 to 3 seconds, and from then on the fight runs like one
without a quiet minute before it. The long recovery in section 3, 4 to more than 20 seconds, belongs to the headless browser. **No fix is needed.**
It does matter for anybody who times frames headless (section 7).

## 1. The timing run

Green map (`wadi_halam_basin`, zoom 1), high, 2880x1800, one frame at a time: draw, wait for the GPU, repeat. The GPU clock was read four
times a second beside the frames.

| Renderer | First 18 s | After the drop | Clock | Drop at |
|---|---|---|---|---|
| New, two pages open | 18 ms | 50 ms | 1374 to 342 MHz | 20 s |
| New, one page | 18 ms | 50 ms | 1374 to 338 MHz | 20 s |
| Old | 21 ms | 40 ms | 1376 to 338 MHz | 20 s |
| New, screen awake | 18 ms | 55 ms | 1372 to 338 MHz | 20 s |
| Old, screen awake | 20 ms | no drop in 34 s | 1376 MHz | - |

- The frame time and the clock change in the same two seconds, and both pages slow down together. The CPU time of a frame does not change.
- One page drops like two, so it does not depend on how much memory the pages hold.
- A loop that hardly lets the GPU rest (six calls, then wait) held 1375 MHz for 38 s on the new
  renderer and for the whole 40 s on the old one. On the new renderer that loop draws only one real frame in six.
- Why macOS decides this is not known. It is random: the same run drops one time and not the next.

## 2. The game's own loop, old renderer

Two minutes on the same green view, 2880x1800:

| Quality | Clock | Frame, median |
|---|---|---|
| High | 1380 MHz throughout | 16.7 ms, about 18 in the second minute |
| Medium | 1375 MHz throughout | 16.7 ms |
| Low | falls to about 600 MHz after 16 s | 16.7 to 17 ms |

While the view stays calm the drop costs nothing: the slow clock is still fast enough.

## 3. A quiet minute, then a fight, headless

`long_crest`, 300 units around the middle of the map. The fight is looked at first, so nothing is drawn or compiled for the first time
later. Then 60 s at an empty corner at zoom 5, then the camera jumps to the middle and everybody attacks. The control is the same with
3 quiet seconds. High is 1440x900, medium and low 2880x1800.

| Run | Clock before the fight | Frames over 33 ms, first 5 s | Share of those 5 s | Slow until | Clock back at |
|---|---|---|---|---|---|
| High, 60 s | **338** | 61 of 109 | 73% | 7.3 s | not in 20 s |
| High, 60 s, screen awake | **338** | 51 of 98 | 72% | 7.0 s | not in 20 s |
| High, 60 s | 1066 | 18 of 150 | 28% | - | 1.2 s |
| High, control, twice | 688, 582 | 16 of 154, 13 of 153 | 27%, 24% | - | 1.2, 1.3 s |
| Medium, 60 s | **419** | 48 of 113 | 70% | 4.3 s | 5.7 s |
| Medium, 60 s, screen awake | 1368 | 35 of 141 | 44% | 3.8 s | 0.9 s |
| Medium, control | 1369 | 26 of 161 | 36% | - | 1.3 s |
| Low, 60 s | **338** | 41 of 127 | 62% | 3.5 s | 5.9 s |
| Low, 60 s | **338** | 48 of 123 | 68% | 3.8 s | 6.0 s |
| Low, 60 s, screen awake | **353** | 44 of 142 | 57% | 3.0 s | 4.1 s |
| Low, control | 989 | 16 of 187 | 25% | - | 1.3 s |

"Slow until" is the end of the last full second whose frames average over 33 ms, not counting the first second of the fight, which is slow in
every run. "Clock back" is the first time it stays at 1300 MHz or more.

- **Headless, with the clock down, the fight is slow for 3 to 4 s at low and medium and about 7 s at high.** In the controls it is slow
  for the first second only, though their clock was not always at full speed either (582 to 1369 MHz before the fight).
- The clock was down at the end of 6 of the 8 quiet minutes.
- At high it had not come back after 20 s, though the GPU was over 90% busy. It crept from 338 to between 890 and 990 MHz.
- One medium run was slow for 3.8 s with the clock up, so not all of the slowness in a fight is the clock.

## 4. The same in a visible window

The lead unlocked the Mac for this; the window was in front and nobody touched the Mac. Same script, `HEADED=1`.

| Run | Clock before the fight | Clock back at | Frames over 33 ms, first 5 s | Mean frame at 1-3 / 3-5 / 5-10 / 10-20 s |
|---|---|---|---|---|
| Low, 60 s (first run of the browser) | **441** | 2.9 s | 26 of 67 | 457 / 34 / 33 / 29 ms |
| Low, 60 s | **502** | 1.0 s | 41 of 136 | 32 / 30 / 28 / 26 ms |
| Low, control, 3 s | 1375 | 0.2 s | 48 of 133 | 33 / 32 / 30 / 27 ms |
| High, 60 s | **338** | 1.3 s | 41 of 118 | 41 / 33 / 31 / 32 ms |
| High, control, 3 s | 825 | 0.5 s | 40 of 132 | 34 / 32 / 30 / 29 ms |
| Medium, 60 s | 1373 | 1.1 s (a short dip) | 53 of 127 | 35 / 34 / 31 / 29 ms |

- After the first seconds the runs with and without a quiet minute differ by 0 to 3 ms, no more than one run from the next.
- The first run, in a fresh browser, had a stop of 1.1 s and one of 0.7 s in the first three seconds of the fight; its repeat had neither. First
  use of something, not looked into.
- The fight itself is slow in a window, about 30 ms a frame with 300 units, whatever the clock did before. That is the known cost of 300 units.

## 5. What it is not

- **The sleeping screen.** This Mac's screen was asleep and locked in all the first runs. With the screen awake, still locked, 2 of 3 quiet
  minutes dropped, and so did the new renderer's timing run.
- **A missing request for power.** The game does not set `powerPreference`. With `high-performance` set by the test page, 1 of 3 quiet
  minutes still dropped to 338 MHz. That is no reliable fix; three runs are too few to say whether it helps at all.

## 6. Decision

No fix; it is a matter for the timing tools, and `docs/PERFORMANCE.md` ("Capture conditions") now has a line on it. A lower render scale for
slow moments, which an earlier version of this note proposed, is not worth building for one second. A page cannot set the GPU clock, and
keeping the GPU busy on purpose would cost battery.

## 7. What it means for timing frames

- Keep a run under 15 s, alternate the arms, read the clock beside the frames, and drop any block whose clock moved.
- On the node renderer (WebGPU and its WebGL2 fallback) a second `frame()` in the same animation frame does not draw the scene: 21 render passes,
  then 1. A loop that calls it several times in a row times mostly empty frames.

## How to repeat it

`gpufreq.c.txt` reads the clock without admin rights, through a private macOS library (`clang gpufreq.c -framework CoreFoundation
-framework IOKit`). The two scripts run from `tools/`, copied to `tools/src/perf/`, with `GPUFREQ` set to that program:

- Section 1: `npx tsx src/perf/zz-slow.ts <port> out.json 34 webgpu:green:high:sync:2,webgpu:green:high:sync,legacy:green:high:sync` (`:2` is two pages)
- Section 2: `npx tsx src/perf/zz-slow.ts <port> out.json 120 legacy:green:high:game,legacy:green:medium:game,legacy:green:low:game`
- Sections 3 and 4 (`HEADED=1` for 4): `npx tsx src/perf/zz-calm.ts <port> out.json legacy:low:1440:900:2:60,legacy:low:1440:900:2:3`;
  medium is `legacy:medium:1440:900:2:60`, high is `legacy:high:1440:900:1:60`, each with its `:3` control

## Conditions and limits

macOS 27.3, Chromium through Playwright, headless except in section 4, old renderer on ANGLE Metal, new one on WebGPU (`apple / metal-3`), music off, dev server
build. Section 1 is the frozen simulation at tick 210, sections 2 and 3 the running game. Other builders worked on the Mac (load 3 to 11),
with no second browser. One Blender run by another builder was active at the start of the first section 3 round. One Mac, few runs per row,
and the drop is random: read the table as "it happens and costs seconds", not as exact rates.
