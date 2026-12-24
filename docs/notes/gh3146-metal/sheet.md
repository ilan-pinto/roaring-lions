# Tiled upload probe (GH-3146)

- picture: assets/meshes/buildings/house_wreck.glb base colour, 2048x2048
- backend asked: metal; renderer reported: ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)
- canvas 1280x720, DPR 1, headless; 30 repetitions a scheme
- a step's cost is its frame less the median frame with no step at the same load; milliseconds
- "a later frame" draws the finished texture and does nothing else: read "first draw" and the one-frame schemes against it

## Load: none

A frame with no step: median 0.90, p95 1.00 before; median 1.10 after.

| scheme | step | frames | cost median | cost p95 | cost worst |
|---|---|---|---|---|---|
| as three does it, 2048 sRGB: allocate, upload, mipmaps and draw in one frame | all in one frame | 30 | 25.00 | 25.70 | 38.20 |
| as three does it, 2048 sRGB: allocate, upload, mipmaps and draw in one frame | a later frame | 30 | 0.00 | 0.20 | 0.20 |
| as three does it, 2048 sRGB: allocate, upload, mipmaps and draw in one frame | **worst step at p95** | | | **25.70** (all in one frame) | |
| the same, 2048 linear (RGBA8) | all in one frame | 30 | 4.20 | 4.90 | 12.20 |
| the same, 2048 linear (RGBA8) | a later frame | 30 | 0.10 | 0.30 | 0.30 |
| the same, 2048 linear (RGBA8) | **worst step at p95** | | | **4.90** (all in one frame) | |
| the same at 1024 sRGB (option 3) | all in one frame | 30 | 6.00 | 6.40 | 7.00 |
| the same at 1024 sRGB (option 3) | a later frame | 30 | 0.00 | 0.10 | 0.20 |
| the same at 1024 sRGB (option 3) | **worst step at p95** | | | **6.40** (all in one frame) | |
| 2048 sRGB in three frames: upload, mipmaps, draw | allocate and upload whole | 30 | 23.70 | 24.80 | 25.30 |
| 2048 sRGB in three frames: upload, mipmaps, draw | generateMipmap | 30 | 0.10 | 0.30 | 0.30 |
| 2048 sRGB in three frames: upload, mipmaps, draw | first draw | 30 | 0.00 | 0.10 | 0.30 |
| 2048 sRGB in three frames: upload, mipmaps, draw | a later frame | 30 | 0.00 | 0.10 | 0.30 |
| 2048 sRGB in three frames: upload, mipmaps, draw | **worst step at p95** | | | **24.80** (allocate and upload whole) | |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | allocate | 30 | 0.20 | 0.30 | 0.50 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | tile (first) | 30 | 7.20 | 7.50 | 7.60 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | tile | 90 | 6.00 | 6.20 | 6.40 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | generateMipmap | 30 | 0.30 | 0.40 | 0.40 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | first draw | 30 | 0.10 | 0.30 | 0.30 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | a later frame | 30 | 0.20 | 0.30 | 0.30 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | **worst step at p95** | | | **7.50** (tile (first)) | |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | allocate | 30 | 0.20 | 0.40 | 0.40 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | tile (first) | 30 | 3.10 | 3.20 | 3.20 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | tile | 450 | 1.70 | 1.90 | 2.10 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | generateMipmap | 30 | 0.40 | 0.50 | 0.60 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | first draw | 30 | 0.20 | 0.30 | 0.30 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | a later frame | 30 | 0.20 | 0.30 | 0.30 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | **worst step at p95** | | | **3.20** (tile (first)) | |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | allocate | 30 | 0.20 | 0.40 | 0.40 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | tile (first) | 30 | 2.00 | 2.40 | 2.40 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | tile | 1890 | 0.70 | 0.90 | 1.30 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | generateMipmap | 30 | 1.30 | 2.00 | 2.30 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | first draw | 30 | 0.20 | 0.40 | 0.40 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | a later frame | 30 | 0.20 | 0.40 | 0.50 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | **worst step at p95** | | | **2.40** (tile (first)) | |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | allocate | 30 | 0.20 | 0.30 | 0.40 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | tile (first) | 30 | 3.20 | 3.30 | 3.60 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | tile | 450 | 1.70 | 1.90 | 2.10 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | generateMipmap | 30 | 0.50 | 0.70 | 0.70 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | first draw | 30 | 0.20 | 0.30 | 0.80 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | a later frame | 30 | 0.20 | 0.40 | 0.40 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | **worst step at p95** | | | **3.30** (tile (first)) | |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | allocate | 30 | 0.30 | 0.40 | 0.50 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | tile (first) | 30 | 3.40 | 3.70 | 3.80 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | tile | 450 | 1.90 | 2.10 | 2.30 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | level 1 tile (first) | 30 | 2.50 | 2.80 | 3.00 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | level 1 tile | 90 | 1.80 | 2.10 | 2.20 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | level 2 | 30 | 1.80 | 2.00 | 2.00 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | levels 3 to last | 30 | 0.90 | 1.10 | 1.10 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | first draw | 30 | 0.30 | 0.50 | 0.60 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | a later frame | 30 | 0.30 | 0.40 | 0.40 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | **worst step at p95** | | | **3.70** (tile (first)) | |

## Load: about 12 ms a frame (48 quads)

A frame with no step: median 11.90, p95 12.30 before; median 16.30 after.

| scheme | step | frames | cost median | cost p95 | cost worst |
|---|---|---|---|---|---|
| as three does it, 2048 sRGB: allocate, upload, mipmaps and draw in one frame | all in one frame | 30 | 26.30 | 27.60 | 30.60 |
| as three does it, 2048 sRGB: allocate, upload, mipmaps and draw in one frame | a later frame | 30 | -0.90 | -0.70 | -0.50 |
| as three does it, 2048 sRGB: allocate, upload, mipmaps and draw in one frame | **worst step at p95** | | | **27.60** (all in one frame) | |
| the same, 2048 linear (RGBA8) | all in one frame | 30 | 4.20 | 4.60 | 4.60 |
| the same, 2048 linear (RGBA8) | a later frame | 30 | -0.90 | -0.80 | -0.80 |
| the same, 2048 linear (RGBA8) | **worst step at p95** | | | **4.60** (all in one frame) | |
| the same at 1024 sRGB (option 3) | all in one frame | 30 | 6.10 | 6.40 | 7.30 |
| the same at 1024 sRGB (option 3) | a later frame | 30 | -0.90 | -0.60 | -0.60 |
| the same at 1024 sRGB (option 3) | **worst step at p95** | | | **6.40** (all in one frame) | |
| 2048 sRGB in three frames: upload, mipmaps, draw | allocate and upload whole | 30 | 25.70 | 26.40 | 26.50 |
| 2048 sRGB in three frames: upload, mipmaps, draw | generateMipmap | 30 | -0.80 | -0.50 | -0.50 |
| 2048 sRGB in three frames: upload, mipmaps, draw | first draw | 30 | -0.90 | -0.70 | -0.60 |
| 2048 sRGB in three frames: upload, mipmaps, draw | a later frame | 30 | -0.70 | -0.60 | -0.60 |
| 2048 sRGB in three frames: upload, mipmaps, draw | **worst step at p95** | | | **26.40** (allocate and upload whole) | |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | allocate | 30 | -0.70 | -0.40 | 0.30 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | tile (first) | 30 | 7.20 | 7.60 | 7.60 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | tile | 90 | 5.90 | 6.20 | 6.40 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | generateMipmap | 30 | -0.80 | -0.60 | -0.60 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | first draw | 30 | -0.60 | -0.30 | -0.30 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | a later frame | 30 | -0.50 | -0.30 | -0.30 |
| 2048 sRGB, 4 tiles of 1024 from the one bitmap, then generateMipmap | **worst step at p95** | | | **7.60** (tile (first)) | |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | allocate | 30 | 4.60 | 5.90 | 6.10 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | tile (first) | 30 | 7.20 | 8.50 | 8.80 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | tile | 450 | 7.30 | 9.20 | 10.60 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | generateMipmap | 30 | 7.00 | 8.70 | 8.80 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | first draw | 30 | 6.20 | 7.90 | 8.00 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | a later frame | 30 | 6.10 | 7.20 | 7.20 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then generateMipmap | **worst step at p95** | | | **9.20** (tile) | |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | allocate | 30 | 3.80 | 4.30 | 5.60 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | tile (first) | 30 | 5.10 | 5.90 | 8.30 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | tile | 1890 | 4.30 | 4.70 | 6.50 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | generateMipmap | 30 | 5.10 | 6.00 | 8.00 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | first draw | 30 | 4.00 | 4.40 | 4.40 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | a later frame | 30 | 4.00 | 4.40 | 4.40 |
| 2048 sRGB, 64 tiles of 256 from the one bitmap, then generateMipmap | **worst step at p95** | | | **6.00** (generateMipmap) | |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | allocate | 30 | 4.00 | 4.60 | 4.60 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | tile (first) | 30 | 6.60 | 7.20 | 7.70 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | tile | 450 | 6.60 | 7.50 | 8.10 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | generateMipmap | 30 | 5.80 | 6.40 | 6.50 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | first draw | 30 | 5.50 | 6.20 | 6.30 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | a later frame | 30 | 5.10 | 5.60 | 5.80 |
| 2048 sRGB, 16 tiles of 512 from 16 bitmaps, then generateMipmap | **worst step at p95** | | | **7.50** (tile) | |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | allocate | 30 | 7.30 | 9.50 | 9.80 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | tile (first) | 30 | 10.10 | 11.70 | 11.80 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | tile | 450 | 10.70 | 13.90 | 14.40 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | level 1 tile (first) | 30 | 12.70 | 15.20 | 15.50 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | level 1 tile | 90 | 13.00 | 15.30 | 16.00 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | level 2 | 30 | 12.50 | 15.40 | 15.80 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | levels 3 to last | 30 | 11.70 | 14.00 | 14.90 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | first draw | 30 | 10.40 | 12.80 | 13.00 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | a later frame | 30 | 9.90 | 12.00 | 12.30 |
| 2048 sRGB, 16 tiles of 512 from the one bitmap, then the levels uploaded (no generateMipmap) | **worst step at p95** | | | **15.40** (level 2) | |
