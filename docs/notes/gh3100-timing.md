# GH-3100: the frame a house falls, timed

Measured 24 Dec 2026, 10:04 to 10:19, for the change that keeps the terrain chunks and the minimap photograph out of the frame a house falls.

**Result.** At 6a5277665 a collapse frame costs about half of what it did on dev, and a run has 3 to 6 slow frames caused by a collapse instead of 15 to 19. The bar of 33 ms is not met everywhere: the first collapse of a run is still 49 to 59 ms, single later ones reach 38 ms, and one photograph frame is 61 to 64 ms.

## Versions

| Name | Commit | What it has |
|---|---|---|
| dev | 90c57af4e | the base |
| A | 0d466925b | the rebuild alone in the frame; the chunks and the photograph later |
| B | 6a5277665 | A, and the photograph's pixels read back later |

## Conditions

- The Long Crest sandbox (96 x 96), 300 living units on the march, both sides on attack-move with a new order every 50 ticks.
- MacBook Pro, M3 Pro, macOS 27.3; headless Chromium with ANGLE on Metal; 1280 x 720, device scale 1, `high` preset, the WebGL renderer, music off.
- The live loop, not a frozen one. Each number is the main thread's busy time in one frame, read from a CPU profile sampled every 0.25 ms. It is not GPU time.
- Three runs per cell, the versions in turns, load average 2 to 5. One run of A overlapped another session's browser; it was repeated and the first one dropped.
- The first round and one dev run of the second (10:05 to 10:11) shared the CPU with another session's art audits and short Blender runs. The third round had the Mac to itself and gives the same picture: with one house, the first collapse of the run is 88 / 79 / 86 ms on dev, 53 / 47 / 48 on A and 49 / 53 / 52 on B in rounds 1 / 2 / 3.
- The first four houses fall by script (`debugDestroyStructure`). After them three wall sections fall in the fight itself, at ticks 132, 160 and 197.

## The collapse frame and the three after it

Median ms, with the smallest and largest in brackets for the collapse frame.

### One house at a time

| Collapse | Version | Collapse frame | +1 | +2 | +3 |
|---|---|---|---|---|---|
| First of the run (n = 3) | dev | 86 (79-88) | 49 | 23 | 21 |
| | A | 48 (47-53) | 30 | 27 | 22 |
| | B | 52 (49-53) | 35 | 31 | 21 |
| Later, by script (n = 9) | dev | 64 (60-74) | 28 | 20 | 18 |
| | A | 35 (31-41) | 28 | 20 | 18 |
| | B | 33 (31-38) | 26 | 21 | 18 |
| Wall sections, in the fight (n = 9) | dev | 61 (57-116) | 49 | 22 | 19 |
| | A | 29 (28-33) | 25 | 27 | 18 |
| | B | 30 (28-34) | 26 | 29 | 19 |

### Two houses

| Collapse | Version | Collapse frame | +1 | +2 | +3 |
|---|---|---|---|---|---|
| Same tick, 14 tiles apart, first of the run (n = 3) | dev | 93 (82-105) | 23 | 19 | 22 |
| | A | 54 (53-59) | 31 | 20 | 20 |
| | B | 54 (52-59) | 30 | 19 | 21 |
| Three ticks apart, 70 tiles apart (n = 6) | dev | 62 (58-79) | 48 | 20 | 18 |
| | A | 32 (30-36) | 26 | 28 | 19 |
| | B | 32 (30-37) | 26 | 28 | 20 |

## Frames over 33 ms

Per run, ticks 41 to 205: seven collapses with one house at a time, six with two (the pair in one tick counted once).

| | Version | Caused by a collapse | All causes |
|---|---|---|---|
| One house | dev | 19, 19, 19 | 22, 22, 22 |
| | A | 13, 10, 11 | 16, 13, 14 |
| | B | 4, 6, 5 | 7, 9, 8 |
| Two houses | dev | 16, 16, 15 | 19, 19, 18 |
| | A | 8, 9, 7 | 11, 12, 10 |
| | B | 3, 4, 5 | 6, 7, 8 |

"Caused by a collapse" is the collapse frame itself, or a frame with more than 8 ms of terrain rebuild, chunk cutting or photograph. The rest are sim ticks of 80 to 100 ms in which a group gets a new move order (`FlowField` compute), and the ruin's texture (below).

The photograph's own frame is usually 35 to 40 ms on dev, 35 to 43 on A and 24 to 32 on B.

## `groundPhotoStats()`

- `taken`: up by 1 per collapse. The pair three ticks apart shares one photograph, in all three runs of A and B.
- `programsAdded`: flat after the first photograph, 23 in all. `forced`: 0.
- `readLater`, on B: up by 1 with every photograph.
- `held`: 0 or 1 per collapse, and no higher with two houses. It is 1 when the minimap happens to ask while the chunks wait: they are cut within about 2 ticks, and the minimap asks every 5.

## Watched frame by frame, on B

One house, zoom 1 and 2.5, every drawn frame copied, with a magenta background behind the ground. No hole in any frame; with the ground chunks hidden on purpose the same check counts 670,000 to 767,000 magenta pixels. In one of two rounds a single magenta pixel flickered in two frames, about 350 px from the house. The minimap shows the change 10 ticks after the fall. Its photograph keeps the dust and the flash in it, on dev as well: that has its own issue.

## What is still over 33 ms on B

### Two textures, each uploaded in the frame that first draws it

| When | Texture | Size | Upload | First drawn by |
|---|---|---|---|---|
| Tick 53 to 55, after the first house falls | base colour of `house_wreck.glb` (material `material`) | 2048 x 2048, with mipmaps | 28 to 30 ms | the game view (the shadow pass, in the runs with one house at a time) |
| Tick 165 or 166, after the wall section of tick 160 falls | base colour of `wall_wreck.glb` (material `BakedMaterial`) | 2048 x 2048, with mipmaps | 31 to 39 ms | the minimap photograph |

Both are ruins. `loadBuildingWreckMesh` loads them when a building of the type is first hit or destroyed (GH-2190) and `warmWreck` decodes them, but neither uploads them, so the upload lands in whichever frame draws the ruin first. The building loader has the call for it (`uploadTemplateTextures`), and uses it for the shanty only.

Two things to know before moving the upload, neither tried here:

- The upload is about 30 ms wherever it runs, on top of a frame of about 15 ms. Moving it to the end of `warmWreck` takes it out of the photograph, but one frame stays over 33 ms unless the texture is smaller or goes up in parts.
- Each such map takes about 21 MiB of GPU memory with its mipmaps, also for a building that is hit and never falls. The note at `UPLOAD_FULL_ART_AT_LOAD` says why the standing house was left out for that reason.

### The first rebuild

`rebuildTerrain` took 17 to 21 ms at the first collapse, 10 to 12 at the second and 7 to 10 from then on (one reading of 13). It is the first one that is slow, whichever house it is: with houses 15 and 32 swapped the first is still 17 to 21 ms.

It looks like JavaScript that has not been compiled to fast code yet, not something built once. Nearly every function inside the rebuild is slower the first time, the cost falls over two or three collapses, no garbage collection falls in it, and no single one-time step is larger than about 0.3 ms. This is a reading of the profile; it was not proved with a compiler trace.

With two houses in one tick the sim adds about 11 ms to the collapse frame (`destroyStructure`, mostly the path field repair).
