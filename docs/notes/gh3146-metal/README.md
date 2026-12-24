# GH-3146: a 2048 texture upload in parts, read on a Mac's GPU

24 Dec 2026. builder-i's `tools/src/perf/tiled-upload-probe.ts` at `ed47914fb`, unchanged. MacBook M3 Pro on mains power, macOS 27.3, headless
Chromium; the sheet's renderer line reads `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)`. No scheme was refused.

**Answer: yes, spreading it works.** Uploaded whole, the picture costs 24 to 28 ms in one frame. In 16 tiles of 512 the worst step costs about
3 ms, and in 64 tiles of 256 about 1.5 ms. With the 12 ms load that is a frame of about 15 ms instead of about 40.

`sheet.md` is the tool's own sheet, as it came out. **Do not use the lower half of its 12 ms part.** From "16 tiles of 512" on, the GPU had
lowered its clock (1370 to about 930 MHz, later 630; GH-3155), so even "a later frame", which does nothing, reads 4 to 10 ms there.

The 12 ms part was therefore repeated in short runs (`--reps=3 --base=12`, a new browser each time, 12 s of work, clock logged). Eight runs; one
is left out because its clock was down from the start. Each step below has 21 frames or more.

Cost of the worst step, ms on top of a frame without a step:

| Scheme | Frames | No load, p95 | 12 ms load, median | 12 ms load, p95 | 12 ms load, worst |
|---|---|---|---|---|---|
| Whole, as three does it | 1 | 25.7 | 24.3 | **27.4** (all in one frame) | 28.1 |
| Whole, linear (RGBA8) | 1 | 4.9 | 4.2 | **11.2** (all in one frame) | 11.5 |
| Whole at 1024 (option 3) | 1 | 6.4 | 5.9 | **6.5** (all in one frame) | 6.5 |
| Upload, mipmaps, draw in 3 frames | 3 | 24.8 | 23.6 | **24.2** (allocate and upload whole) | 24.3 |
| 4 tiles of 1024 | 7 | 7.5 | 6.8 | **7.5** (tile (first)) | 7.8 |
| 16 tiles of 512 | 19 | 3.2 | 2.3 | **2.7** (tile (first)) | 2.8 |
| 64 tiles of 256 | 67 | 2.4 | 1.2 | **1.4** (tile (first)) | 2.3 |
| 16 tiles of 512, 16 bitmaps | 19 | 3.3 | 2.1 | **2.5** (tile (first)) | 2.6 |
| 16 tiles of 512, levels uploaded | 24 | 3.7 | 2.3 | **2.6** (tile (first)) | 2.9 |

- **The cost is in the upload, not in the mipmaps or the first draw.** Splitting only those into frames of their own saves nothing.
- **sRGB is what makes it dear:** the same picture as linear RGBA8 costs about 4 ms whole (its 11 ms at p95 is single slow
  frames in runs of only three). Probably the browser converts sRGB on the CPU; not checked.
- **One bitmap is enough.** Sixteen separate bitmaps are not faster, and uploading the mipmap levels by hand is not either.
- **Against GH-3100:** it read 28 to 30 ms for this same picture (`house_wreck.glb`; the 31 to 39 ms was `wall_wreck.glb`), and the whole
  upload reads 24 to 28 here, a little lower. That note read it inside the running game, from a CPU profile, with other work beside it. The page stands for the game roughly, not exactly: allow a tile the same margin.
- Under 33 ms holds for a tile as long as the game's own frame is under about 30 ms. It does not rescue a frame that is already too slow.

Limits: one Mac, a bare page without the game, one texture. With no load the GPU idles at 338 MHz, yet the costs match the loaded ones.
