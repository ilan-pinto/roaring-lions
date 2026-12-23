# The water glitter in motion, and its cost (GH-1361 slice 2)

Read at 921a559a6. M3 Pro, ANGLE/Metal, quality high, 1440x900 at DPR 2, music off.

## The clip

`ein_qasab-in-motion.mp4`: 16 s, 1920x1080, 60 frames a second. Left without, right with. First 8 s: camera (17, 39), zoom 1. Then 8 s:
camera (16, 42), zoom 2.5. From tick 100 on.

Made with `tools/src/perf/glint-clip.ts` (its header has the command; `--l1=460 --t1=180 --l2=280 --t2=230`), then encoded with ffmpeg to
14 MB (libx264, two passes, 7,000 kbit/s). The script stops at the lossless takes, `raw-z1.mkv` and `raw-z2.5.mkv`.

Every frame is stepped on the sim clock, so the speed is the game's own. Each moment is drawn twice with zero elapsed time between: once with
the water glitter's gain at 0, once with it. Nothing else differs; the glint on metal is on in both. One pixel of the clip is one pixel of a
2x screen: watch it at full size, because a smaller picture loses dots.

## Measured in the frames (the 480x540 CSS px of the clip, before encoding, 9 s)

| | zoom 1 | zoom 2.5 |
|---|---|---|
| dots in a frame, median (range) | 52 (36 to 72) | 27 (15 to 43) |
| flashes in 9 s | 1,125 | 571 |
| one flash can be seen for, median | 0.43 s | 0.43 s |
| its width, median | 6 px | 10 px |
| its peak, median, of 255 | 223 | 221 |
| rain on the same water: median / 95th percentile | 100 / 128 | 111 / 127 |

A dot counts where the brightest channel differs by more than 24 of 255.

## Frame time

`pnpm perf:fx`, the command in `docs/agent-notes/renderer.md`, 8 rounds, 96 paired blocks, load 1.4 to 3.6, no build, test or Blender beside it.
What the glitter costs is the sign-flipped `paired` value of `probe:no-glitter`; in brackets the quartiles.

| | zoom 1 | zoom 2.5 |
|---|---|---|
| whole frame, median | 19.0 ms | 16.5 ms |
| the glitter | 0.00 ms (-0.10 to 0.10) | 0.10 ms (0.00 to 0.20) |
| control `probe:full` | 0.00 ms (-0.10 to 0.20) | 0.00 ms (-0.10 to 0.10) |

The budget is 0.3 ms.
