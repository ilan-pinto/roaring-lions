# Rocks and trees at the far zoom (GH-3403): what they cost, and three options

30 December 2026, RL Old Mac. Design and measurements; option 1 was then built (section 7), options 2 and 3 were not. Part of GH-3348 and GH-974.

**In short.** On a map larger than 48x48, zoomed right out, the decor batches (rocks, bushes, trees) are 7.6 to 9.5 ms of an
18 to 23 ms frame. Most of that is the number of draws, not the triangles. Drawing the same models with true instancing at
the far zoom gives back 3.6 to 4.0 ms with the camera still and 4.8 to 5.9 ms with it moving, and the picture is the same.
**Recommended: option 1, switched on at zoom 0.50 and further out, on maps above 48x48, with its
shaders warmed at load.** Options 2 and 3 change the look a
little and go to the lead with the picture first.

**Conditions of every number.** Apple M3 Pro, macOS 27.3, headless Chromium 159.0.8154.6, ANGLE Metal, WebGL2 (the default
`legacy-gl` backend), canvas 2880x1800, sandbox at tick 0, fog of war on, frame loop frozen, a 1x1 `readPixels` ends each
frame. One page a map and preset; a variant is read between two readings of the untouched page, 5 rounds of 20 frames,
medians. Load average 1.1 to 2.9. `long_crest` is dev `6f887fff4`; the pilot is `b6fa20202`, `qarn_hadid_2` at 124x124.
"Far" is zoom 0.35, the furthest out; the view centre is [48,48] and [62,62]. The pilot's zoom 1 row was read at its start, [45,92].

## 1. Where the time goes, far zoom

ms a frame saved when the part is taken away:

| | `long_crest` High | Medium | Low | Pilot High | Medium | Low |
|---|---|---|---|---|---|---|
| Whole frame | 21.60 | 20.60 | 18.00 | 23.30 | 22.50 | 19.90 |
| **All decor hidden** | **8.43** | **7.83** | **7.63** | **9.50** | **9.30** | **9.07** |
| Triangles: every model cut to one triangle, same draws | 3.45 | 3.00 | 2.70 | 3.50 | 3.20 | 3.05 |
| Draws: what is left of the decor after that | 4.98 | 4.83 | 4.93 | 6.00 | 6.10 | 6.02 |
| Shadow pass (part of both rows above) | 1.02 | 1.15 | 1.13 | 1.65 | 1.67 | 1.78 |
| Shading pre-pass (AO) | 0 | 0 | 0 | 0 | 0 | 0 |
| Per-instance culling, CPU, moving camera only | 2.4 | 2.1 | 2.0 | 3.2 | 2.8 | 2.6 |

- **Draws.** `long_crest` places 7,053 decor instances and 6,010 are in view; the pilot 11,975. A `BatchedMesh` submits one
  multi-draw entry an instance, and ANGLE on Metal turns each into a draw of its own: 12,500 entries a frame on `long_crest`
  and 16,000 on the pilot, over the shadow and main passes.
- **The pre-pass is free here** because `zoom-fade.ts` already skips it at zoom 0.7 and below. Zoomed in on High, it
  is 0.40 ms of `long_crest`'s frame and 0.10 of the pilot's.
- **Culling** is cached for a still camera (`batch-cull.ts`), so it only shows while the camera moves. The whole frame
  is then 1.2 ms longer on `long_crest` and 1.9 on the pilot (High): less than the culling itself, likely because
  part of that CPU work overlaps the GPU's.
- The presets hardly matter: Low draws the same decor.

## 2. What is different from "chunking the decor gained nothing"

That experiment (`docs/agent-notes/terrain-rendering.md`, "Chunks") still holds. It was read at zoom 1 and above, where about
760 of 4,387 instances were in view, and every version of it still sent one entry an instance. Its own finding was that the
entries are what cost. At the far zoom nearly everything is in view, so culling can't shorten the list. Instancing removes
the list: one draw for each model and pass, 221 draws a frame in all against 179 plus 12,500 entries.

The other side of it: an instanced mesh is not culled per instance, so zoomed in it draws the whole map's plants. That
is why it has to be a far-zoom switch.

## 3. The options

ms a frame saved at the far zoom, camera still:

| | `long_crest` High | Medium | Low | Pilot High | Medium | Low |
|---|---|---|---|---|---|---|
| **1. Instanced, same models** | 3.62 | 3.78 | 3.85 | 3.65 | 3.82 | 4.00 |
| **2.** Option 1, and nothing under 1 m casts a shadow | 4.05 | 4.43 | 4.55 | 4.67 | 4.90 | 4.90 |
| **3.** Option 1, and nothing under 0.6 m is drawn | 5.17 | 5.10 | 5.00 | 5.85 | 5.77 | 5.75 |
| Ceiling for simpler far models: option 1 with a quarter of the triangles | 6.85 | 6.62 | 6.45 | 7.60 | 7.65 | 7.50 |

With the camera moving, option 1 takes High from 22.8 to 18.0 ms on `long_crest` and from 25.2 to 19.6 on the pilot.

**What a player sees** (`docs/mocks/gh3403/options.jpg`; High, far zoom, 5.18 M pixels):

1. The same picture. 17 pixels differ on `long_crest` and 7 on the pilot, one on each by more than 8 of 255.
2. The smallest bushes and stones lose their shadow. 2,391 and 1,144 pixels change by more than 8. If the shadows go only at
   the far zoom, they go in one step at the switch, unless they are faded; if they go at every zoom there is no step, but the
   close view loses them too. That choice is the lead's.
3. The smallest stones and tufts go: 6,168 of the pilot's 11,975 instances. 9,528 and 10,507 pixels change by more than 8.
   They would vanish as the camera pulls back, so this one needs a fade as well. The picture and the pixel counts show the
   missing models without option 1 underneath; the timings are both together.
4. The ceiling is a timing only. Simpler far models would have to be made, and the lead shown them.

On High, only option 3 on `long_crest` gets under a 60-a-second frame (16.7 ms), at 16.4; option 1 leaves it at 18.0. The
pilot ends at 19.7 with option 1 and 17.5 with option 3. The rest of the far frame (13 to 14 ms without any decor) is its own question.

## 4. From which zoom

Option 1, ms a frame against today (minus is faster), camera still:

| Zoom | `long_crest` High | Low | Pilot High | Low |
|---|---|---|---|---|
| 0.35 | -3.62 | -3.85 | -3.65 | -4.00 |
| 0.35, off centre | -1.15 | -1.77 | -2.55 | -2.90 |
| 0.45 | -1.90 | -2.40 | -1.30 | -1.65 |
| 0.55 | -0.95 | -1.23 | -0.02 | -0.40 |
| 0.65 | -0.30 | -0.85 | **+0.75** | **+0.45** |
| 0.80 | -0.18 | -0.30 | **+1.75** | **+1.25** |
| 1.00 | **+0.35** | +0.10 | **+2.45** | **+1.90** |

So: on at 0.50 and below, off again above 0.55, so that it can't flicker at the edge. At 0.55 the pilot on High only breaks even, and
at 0.65 it loses. The picture is the same on both sides, so there is nothing to fade. Off centre is [20,76] and [45,92].

## 5. How it would be built (option 1)

- `buildDecorMesh` stays as it is. For a map above 48x48 (`chunkGridFor`'s own rule) a second set is made from the batches: one
  `InstancedMesh` a model, sharing the batch's vertex and index buffers and its material. Only the matrices are new,
  64 bytes an instance: about 0.8 MiB on the pilot (worked out, not measured).
- Per frame, one test on the zoom decides which of the two sets is visible.
- **Warm the shaders at load.** The instanced set needs 4 programs of its own, compiled at the first switch. On `long_crest`,
  High, that one frame took 47 to 53 ms, against 22 before it and 18 to 19 after (3 fresh pages, load average 2.9 to 3.3, other
  jobs running, so a rough figure). Later switches cost nothing, and building the set took 2 ms. Without the warm-up a player gets
  one stutter the first time the camera pulls back.
- The wind and the disturbance (`wind.ts`, `disturb.ts`) read `batchingMatrix`; they get an `instanceMatrix` branch. No other
  shader changes.
- A collapse rebuilds the decor whole today, so the second set is rebuilt with it.
- The small batches (`-small`: no shadow, no pre-pass) keep their flags on their instanced twins.
- **Tests, each watched going red first:** a 48x48 map builds no second set and the same scene as today (`theme-identity`
  counts it); on a larger map every live instance is in both sets with the same matrix; exactly one set is visible at any
  zoom; the switch has its gap; the first switch compiles nothing.
- **Maps it touches today:** `long_crest`, `milh_flats_l`, `wadi_tarfan_l` (96x96), `rujm_sawda` (80x80).

## 6. Not measured

- The WebGPU backend. Its wind twin (`decor-mesh.node.ts`) reads the batch's matrix texture and needs the same branch.
- The other three large maps, other GPUs, any frame after tick 0, dusk and rain.
- Options 2 and 3 together. The first switch on the pilot, and whether the warm-up removes it. The second set's cost on a collapse.

## 7. As built: option 1 (30 December)

`terrain/decor-far.ts`, wired in `ThreeRenderer` (`stepFarDecor`, `warmFarDecorPrograms`). Same machine, backend, resolution and tick as
above, on dev `01984436f`; 4 rounds of 20 frames, load average 1.9 to 4.3. ms a frame, batches then far set:

| | zoom 0.35 | saved | zoom 0.50 | saved |
|---|---|---|---|---|
| `long_crest` High | 21.45, 17.95 | 3.3 to 3.6 | 18.48, 17.30 | 0.9 to 1.8 |
| `long_crest` Medium | 20.55, 16.80 | 3.7 to 4.3 | 17.70, 16.10 | 1.5 to 1.9 |
| `long_crest` Low | 18.15, 14.10 | 3.6 to 4.2 | 15.15, 13.40 | 1.7 to 2.1 |
| `milh_flats_l` High | 22.30, 18.15 | 4.2 to 4.4 | 18.15, 15.50 | 2.3 to 2.8 |
| `wadi_tarfan_l` High | 22.10, 18.30 | 3.5 to 3.9 | 18.75, 17.10 | 1.4 to 1.9 |
| `rujm_sawda` High | 19.38, 16.40 | 2.9 to 3.1 | 18.20, 16.17 | 1.7 to 2.1 |

- **Picture against dev** (High, 5.18 M pixels): 0 to 17 pixels differ on the large maps, at most one of them by more than 8 of 255.
  `beit_sahwan_outskirts` (48x48) is the same to the pixel at zoom 1 and 0.35, and has no far set.
- **First switch.** `long_crest`: no program compiled and 33 ms, against 5 programs and 53 ms with the warm-up off. The rest of that frame
  is mostly the wider view: `beit_sahwan_outskirts`, with no far set, takes 24 ms there against 13 after. The warm-up takes 3 to 4 ms, in the frame that builds the set.
- **Found on the way, not from this change.** On `milh_flats_l` the first zoom right out compiles 11 programs in about 160 ms, on dev and
  here alike: soldiers and buildings that come into view for the first time.
- **Left out: the WebGPU path.** A node boot builds no far set and draws the batches at every zoom, as today.
- **Off centre**, High, where fewer plants are in view (a corner, the far corner, the middle of an edge; saved, ms): zoom 0.50 on
  `long_crest` 0.25 to 0.60, 1.00 to 1.10, 0.55 to 0.70, on `rujm_sawda` 0.55 to 1.55, 1.20 to 2.10, 0.60 to 1.10; zoom 0.35 1.20 to 2.75 on both.
  So the zoom alone is a good enough rule: no view measured on these maps loses.
- **A collapse.** Each rebuild makes new materials, so the programs of BOTH sets are warmed after every one (section 5 did not say so).
  A house that fell while far out, then a zoom in: 0 programs compiled, against 3 when only the far set was warmed.
