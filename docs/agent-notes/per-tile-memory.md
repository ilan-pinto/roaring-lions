# Per-tile JS memory of large maps (GH-1819, a follow-up to GH-1816)

GH-1816 measured a mission's JS growing about 6 KiB a tile, ArrayBuffers 5.65 to 6.0 KiB of it, so the shipped 96x96
maps read 171 to 174 MiB against the darwin 153 MiB ceiling. This note is who owns those bytes, measured with no
browser, and the cuts ranked by what they save.

## The instrument

`packages/render/src/three/tile-bytes.test.ts` builds a shipped map into the real `ThreeRenderer` (`seedFromSim`, then
`rebuildTerrain`, with the WebGL renderer stood in for, as `ThreeRenderer.reseed.test.ts` does) and walks everything the
renderer and the sim hold with `array-census.ts`: every ArrayBuffer once, under the shortest path that reaches it.

```bash
TILE_BYTES=1 pnpm vitest run packages/render/src/three/tile-bytes.test.ts   # prints the table (TILE_BYTES_OUT=<file> writes it)
```

Byte counts are typed-array lengths: they do not move with load, GPU or machine, and one run takes about 5 s. The
test pins itself to the browser's own readings two ways: its ground and scatter chunk geometry equals
`debugMemoryInventory()`'s `ground` group on every chunked map (GH-1816 read 5.1, 13.7 and 20.2 MiB at 48, 80 and 96 in
the browser; this reads 5.12, 13.53 and 20.21 with the same inventory), and its per-tile slope of the total, 5.45 KiB,
sits inside the 5.65 to 6.0 KiB GH-1816 measured (the browser also holds a few things a headless build does not
build: the fog grids, a green map's grass field, the flow-field pool in play).

**It is not report-only.** It is an ordinary vitest file in the default `pnpm test`, and it FAILS CI by design: a ceiling
per owner at 96x96 (today's reading plus 2%, read after the first upload since cut B; each owner required to read above 0
as built so a regex that stopped matching cannot hide), a window of 4.5 to 6.5 KiB a tile on the total's slope, a 130 B a tile bound on what is not named, and a 40 B a
tile bound on the sim's arrays. A change that adds a per-tile array goes red, and a cut lowers its own line in the
commit that makes it. The ceilings are tight on purpose (2%), so a three.js bump or a layout change in a sim array can
turn it red too: that is the instrument asking for a look, not a flake. The ceilings are measured on 96x96 only; the
80x80 and the 48x48 are read for the table and the slope.

## Who owns the bytes (MiB of ArrayBuffer; B a tile is the 48x48 to 96x96 slope)

| owner | 48x48 | 80x80 | 96x96 | B a tile |
|---|---:|---:|---:|---:|
| ground, whole-map build kept for splices | 2.70 | 9.44 | 14.10 | 1,729 |
| ground, chunk geometry in the scene | 1.51 | 9.40 | 14.03 | 1,899 |
| scatter, whole-map build kept for splices | 0.92 | 2.92 | 4.47 | 538 |
| scatter, chunk geometry in the scene | 1.12 | 4.02 | 6.15 | 763 |
| control map (two RGBA8 layers) | 1.13 | 3.13 | 4.50 | 512 |
| terrain state, the rest | 0.05 | 0.15 | 0.21 | 24 |
| everything else the renderer holds (overlays, vfx, decals, fixed batches) | 14.09 | 14.62 | 14.84 | 114 |
| **renderer total** | **21.52** | **43.67** | **58.30** | **5,579** |
| sim arrays (capacity 512, no orders) | 0.37 | 0.45 | 0.51 | 22 |

- **A chunked map holds its ground and scatter twice.** `rebuildTerrain` keeps the whole-map `TiledMeshData`
  (`terrainState.ground`, `.scatter`) so a collapse can splice it, and `ChunkedMeshLayer` then CUTS that into chunk
  geometries (`sliceChunk` copies), which three keeps in the heap after the upload. At 96x96 those four lines are 38.8 of
  58.3 MiB and 4.4 of the 5.5 KiB a tile. The browser's inventory shows only the chunk half (it walks the scene), which
  is why GH-1816 saw "ground geometry about a third": the other copy is not in the scene.
- **A 48x48 map holds it once** (`toGeometry` wraps the build's arrays), so the census names those bytes under the
  build and the chunk line reads smaller; nothing is duplicated there.
- **The sim side is not where the memory is:** 22 B a tile (`sealQueue`, `sealStamp` and `structureOfTile` at 4 B,
  the 1 B masks). Its one per-tile cost that scales with play is the flow-field pool: 5 B a cell a field (a Uint8
  direction and an Int32 cost), 0.04 MiB a field at 96x96, 5.6 MiB at the 128-field floor, 292 fields at 150 a side
  (GH-1790's soak) is 12.8 MiB. A sim-side cut (the Int32 cost of a field kept after its build: whether the exact
  repair reads it is not checked here) is the R4 slice's to size; nothing on the sim side is cut here.

## The cuts, largest first (savings are ArrayBuffers; the GL buffers are separate and do not move)

| # | cut | 80x80 | 96x96 | moves a frame? |
|---|---|---:|---:|---|
| B (built, GH-1819) | free each chunk geometry's JS arrays once three has uploaded them (`BufferAttribute.onUpload`, `array-release.ts`), with the bounds computed first and the inventory told the size | -13.4 | -20.2 | no: the same buffers are drawn |
| C (built, GH-1819) | keep no CPU copy of the ground and scatter on a chunked map: a collapse re-emits the touched chunks from the inputs (a tile's output reads nothing a neighbour wrote) instead of splicing a retained build | -25.8 (with B: the other -12.4) | -38.8 (with B: the other -18.6) | no: `chunk-build.test.ts` holds every chunk float for float against a full build; costs main-thread time on a collapse (below) |
| D | the control map's two RGBA8 layers: shrink or free (0.5 KiB a tile) | -3.1 | -4.5 | only if the layout changes; a collapse rewrites it in place today |

B alone puts the shipped 96x96 maps at about 151.5 MiB of the 153 ceiling (GH-1816 read 171.7 and 172.4) and Rujm
Sawda at about 142. The three.js WebGPU build does not call `onUploadCallback` (it is commented out in 0.186.1), so B
frees nothing on that path and costs nothing there.

## Cut B, as built (GH-1819)

`array-release.ts` and one line in `ChunkedMeshLayer.place`: a CHUNK's geometry (a copy, `sliceChunk`) drops its arrays at
three's first upload; the one mesh of a map left whole keeps them, because it wraps the build's own arrays and a splice reads
them again. The bounding sphere and box are computed first (three computes them lazily from the position array), and
`attributeBytes` keeps the memory inventory's GPU reading by recording each attribute's size. `tile-bytes.test.ts` reads
both states: as built (before an upload), and after, by running the `onUploadCallback`s three would run.

| renderer ArrayBuffers (MiB) | 48x48 | 80x80 | 96x96 |
|---|---:|---:|---:|
| as built | 21.52 | 43.67 | 58.30 |
| after the first upload | 21.52 | 30.26 | 38.12 |
| saved | 0 | 13.41 | 20.18 |

Proved against three's own renderer, not a stand-in: `array-release.test.ts` renders a chunked Rujm Sawda through the real
`WebGLRenderer` on `fake-gl.ts`, and every chunk's arrays are gone after the first render, the triangles drawn are the same
on the second, a splice builds a fresh chunk that is released in its turn, and the inventory still reads the bytes. The
whole existing render suite (6,743 tests) and the chunk census in `terrain-chunk-budget.test.ts` pass unchanged. What no
test here can show is the browser's heap: the darwin walk is the measurement (`perf:memory`, the four maps, three walks).
On the three.js WebGPU build `onUploadCallback` is commented out, so a node-material boot keeps its arrays and saves
nothing; the WebGL boot, the default, saves.

**A lost graphics context that comes back (the review of cut B found this).** The first version said a lost context is
terminal. It is not: three calls `preventDefault` on `webglcontextlost` and, on `webglcontextrestored`, resets its state and
re-uploads every geometry on the next frame from `attribute.array`, which a released chunk no longer has (it throws). The
mission screen only holds the game and shows a card (`ui/boot-failure.ts`, `main.ts`); it does not stop the frame loop, so a
restored context used to recover and, with the arrays dropped, would have thrown on every chunk. So `ChunkedMeshLayer`
keeps a reference to the whole-map build it was cut from (`terrainState` already holds it) and `refresh()` cuts every chunk
again from it, as a splice that touched them all; `refreshOnContextRestore` calls it on `webglcontextrestored`, registered
after three's own listener so it runs before any frame. The cost of a recovery is one cut of every chunk (the cost of a
full ground update); the cost of not recovering would have been a throw a frame.

## Cut C, as built (GH-1819)

A chunked map (above 48x48) holds NO whole-map ground or scatter build. `composeTerrainFrom(..., retain: 'chunks')` builds
nothing whole-map; `state.groundSource` and `state.scatterSource` are `ChunkSource`s (`terrain/chunks.ts`) that cut a chunk
straight from the tile emitter (`buildTileRect`, `tiled-mesh.ts`) over this build's own inputs. A map of 48x48 or less keeps
`retain: 'whole'`: its one mesh IS the build.

- **A fresh build** cuts each chunk from the emitter: every float equals the slice of a whole-map build (the colour is mapped
  from the float32 the whole build would store, `Math.fround`, so the two agree to the bit).
- **A collapse** diffs the new inputs against the last build's frozen copies (unchanged: `changedTerrainTiles`), widens by
  `SPLICE_RADIUS_TILES`, and the layer re-emits only the chunks holding a marked tile, from the new source; the others keep the
  geometry they hold, which is a function of inputs that did not change.
- **A restored graphics context** (cut B's path) re-cuts every chunk from the layer's latest source. The source reads COPIES of
  the two arrays the world writes in place (`blocked`, `cover`), made when the build ran, so a restore draws what the last
  build saw and not the sim's live array (`chunk-build.test.ts` changes the world between the loss and the restore).
- `composed.ground` and `composed.scatter` of such a build are empty, and `state.ground` and `state.scatter` are null;
  `wholeBuilds(state)` is the specs' way to read a whole-map build and throws on this one.

| renderer ArrayBuffers (MiB) | 48x48 | 80x80 | 96x96 |
|---|---:|---:|---:|
| after cut B | 21.52 | 30.26 | 38.12 |
| after cut C | 21.52 | 17.89 | 19.55 |
| cut C saves | 0 | 12.37 | 18.57 |
| both cuts save, against the start | 0 | 25.78 | 38.75 |

**What it costs.** The whole-map build was also what made a collapse cheap: it copied every clean tile and re-emitted a few.
Without it a touched chunk is re-emitted whole, ground and scatter, in proportion to its tiles (about 58 us a tile). Measured
in Node, warm, one machine, per chunk (ms, ground and scatter together; the version of this cut that re-emitted every touched
chunk on the frame a structure fell, which the next section replaces):

| map | the chunks, in order (the last row and column of an 80x80 are 16 tiles wide) | the shipped collapse measured |
|---|---|---|
| rujm_sawda 80x80 | 58 58 31 62 57 30 33 28 12 | structure 155 touches chunk 7: 2.6 ms diff + 30.7 ms cut, 35.8 ms in all, against 9.2 before |
| milh_flats_l 96x96 | 59 60 60 57 56 59 57 60 62 | structure 31 touches chunk 4: 2.5 ms diff + 59.4 ms cut, 59.9 ms in all, against 9.0 before |

So a collapse costs about +27 to +51 ms on the frame it happens, for the one chunk it touches (the worst chunk is about 60 ms,
a full 32x32; a collapse in a partial chunk or a sparse one is cheaper). The earlier single-chunk figure of 62 ms was Rujm's
centre chunk, a full one; the collapse it was quoted beside happened to fall in a half-size chunk. A collapse that straddles a
2x2 corner touches four chunks and pays up to four times that: about 240 ms at 96x96. A full build costs the same or less
(633 to 538 ms at 96x96: nothing is sliced). The browser's frame time and the 4x-throttled case are not measured here: spread
the touched chunks' re-emit over frames (a chunk stays one frame stale) only if the collapse frame is over about 50 ms on
Metal, a behaviour change this cut does not make.

**The cut is about a fifth of that since GH-3100 (23 Dec 2026).** RL Old Mac's profile of a fight on Long Crest (96x96, 300
units, high, Metal) put a collapse frame at 50 to 72 ms, 26 to 30 of it this cut, and nearly all of the cut in `composite` and
`quantise` (`terrain/tones.ts`): the builders asked them the same hundred or so questions for every tile, and each answer
parsed its colour strings and searched the palette again (one full cut of milh_flats_l: 3.47 million parses and 56,020
searches). Both are pure, so `tones.ts` now remembers the parsed colour and, per palette, the nearest entry. Node, the least
of 12 runs a chunk, ground and scatter together: 58 to 70 ms before, 12 to 16 after (a full 32x32 chunk, long_crest,
milh_flats_l, wadi_tarfan_l). Every chunk of both layers of the four chunked maps has the same SHA-256 either way.
`chunk-build.test.ts` gates the count (a clock cannot be gated on a shared machine), read after a full build as a collapse
is in the game: every chunk of both layers of milh_flats_l under 2,000 parses and searches in all, and none when cut again.
The answers are kept per palette array, so a palette must not be changed after it has first been asked about (none is). What is left of a cut is the surface itself
(`pushSmoothTile`, `fieldAt`, `normalOfField`), spread flat. Not done, and why: taking the untouched tiles from the OLD chunk
needs that chunk's bytes, which cuts B and C freed (38.8 MiB at 96x96, against a ceiling the 96x96 maps sit 1.5 MiB under
with B alone). The browser's frame is not measured here.

### Pacing: one chunk a frame (review of PR 1862, measured on Metal)

RL Mac measured the unpaced cut on Metal (M5 Pro, 1080p, high; the collapse frame, median of 3), against dev:

| map, collapse | dev | unpaced cut C |
|---|---:|---:|
| milh_flats_l, a corner (4 chunks) | 47.7 ms | 126.5 ms |
| milh_flats_l, one chunk | 25.7 ms | 34.7 ms |
| rujm_sawda, a corner (4 chunks) | 44.6 ms | 104.4 ms |
| rujm_sawda, one chunk | 22.9 ms | 34.2 ms |

That is about 9 to 11 ms for one chunk and 15 to 20 ms for each further chunk. **The earlier claim that every shipped collapse touches
one chunk was wrong:** on Rujm Sawda four structures (ids 38, 41, 51 and 52, at x 64-65, y 30-32) touch four chunks and 22
touch two (a footprint reaches into a neighbour through the splice margin as well as across an edge); only milh_flats_l's
collapses all stay in one chunk on the game's 32-tile grid.

So a collapse now cuts **one chunk a frame** (`ChunkedMeshLayer.update(source, dirty, { priority, perFrame: 1 })`, then
`advance(1)` once a frame in which nothing was rebuilt; the ground and the scatter take the same chunk in the same frame):

- **What is on screen, and for how long (the choice).** The chunk that holds the collapsed footprint (a tile whose own inputs
  changed: `changedTiles`, before the margin widened it) is cut on the frame the sim says the structure fell; the chunks that
  hold only the margin, or a second part of a footprint that straddles an edge, wait their turn and keep their OLD mesh
  (already uploaded, never garbage), one chunk a frame. What the player can see of old ground is a disc at the footprint
  under the collapse shroud, and it lasts 2 frames (about 33 ms at 60 fps), not the 3 frames or about 50 ms an earlier draft of this note
  said (a chunk that holds only margin can wait `touched - 1` frames, three at a four-chunk corner, but what it still shows is
  the old ground a tile or two wide). Exact on the first frame for every touched chunk is not possible inside a 15 ms budget with
  four chunks to cut, and the chunk the player is looking at is the one with the rubble in it. A chunk that waits shows the old
  ground for those frames: a band a tile or two wide along the edge, or the second half of a footprint that straddles one.
- **The queue.** A second collapse while chunks wait merges its chunks into the queue; every chunk is cut from the LATEST
  source, so the final state is always a full build of the latest world. A photograph of the ground (the minimap, 4 Hz) does NOT drain
  the queue: it draws the meshes the scene has, waiting chunks included, and a cut invalidates the photo so the next capture shows
  it. (An earlier version drained the queue first; RL Mac measured that as the worst frame of the tail, a corner collapse's
  `captureGroundAlbedo` re-emitting every waiting chunk: 81 ms on milh_flats_l, 70 ms on rujm_sawda, against dev's 12.7 ms capture.)
  One chunk per layer per frame holds across every path: a rebuild or a photograph's settle counts as the frame's cut
  (`terrainChunkSpent`), and a node boot queues adoption for each cut chunk (`advanceTerrainChunks`). A restored graphics context cuts every chunk at once and forgets the queue (an old mesh whose arrays are gone
  cannot be uploaded again).
- **The gate is unchanged in what it compares:** after the queue has drained, every chunk equals the same chunk of a full
  build, float for float (`chunk-build.test.ts`); the paced tests add that a frame cuts at most one chunk, that the first chunk
  cut holds a changed tile, that the waiting ones still hold the previous build's bytes, and that a second collapse merges.
