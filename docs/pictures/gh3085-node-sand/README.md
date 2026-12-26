# Desert ground on the WebGPU path: the joined branch against dev and the normal path (GH-3085, GH-3114)

Not for merge. Pictures for a decision.

**Answer: no, the joined branch does not yet look like the normal path on a slope.** It draws the same dry-soil patches, but the
slope rock layer then replaces part of them with grey rock. With both height layers off, the patches match the normal path.

WebGPU works in the browser used here (`node-webgpu`, `apple / metal-3`), so no fallback was needed.

## What was compared

| Column | Build | Path |
|---|---|---|
| dev today, WebGPU | `a7046a608` | `?sandbox=deir_amun_2&gpu=webgpu` |
| joined branch, WebGPU | `f1683a7d0` (`claude/gh3085-on-gh3114`) | the same |
| normal WebGL path | `f1683a7d0` | `?sandbox=deir_amun_2` (dev's normal path draws this map the same, 0.000% of pixels differ in the first capture run) |

Headless Chromium, ANGLE Metal, M3 Pro, 1440x900 at DPR 2, `high`, sim at tick 0, fog layer off, music off. WebGPU frames are
canvas copies and normal frames are screenshots; one normal frame taken both ways differs in 0 pixels.

## Pictures

- `zoom1.jpg`: zoom 1, the start view and a hollow.
- `close.jpg`: zoom 2.5, the hollow at tile (9, 3) and a slope at tile (9, 44).
- `hollow-layers.jpg`: the hollow with the joined branch's layers switched off one at a time.
- `left-over.jpg`, `left-over-close.jpg`: what still differs with both height layers off.

## Differences from the normal path, joined branch

1. **Slope rock cuts into the dry-soil patches.** The largest difference. At the hollow (9, 3) most of the red soil is gone:
   replaced by grey rock on the slopes and washed pale above them. It stays gone with the hollow layer off. Over the whole map
   the joined branch keeps 86.0% of the normal path's dry-soil pixels, 86.3% with the hollow layer off and 100.1% with both
   height layers off: the slope rock accounts for nearly all of the loss, the approved hollow fill for very little.
2. **Grey rock and pale bands on sand slopes and crests.** Dev draws these too, and the 4 December ruling covers them.
3. **Weak red soil in hollows** (the approved difference). Small on this map: at the hollow the hollow layer moves 3.4% of the
   frame, against 18.6% for the slope rock.
4. **Cliff faces and the map edge are darker**, by about 10 to 14 levels of 255. Dev draws 95% and 100% of those pixels the same.
5. **Shadows beside rocks, walls, houses and units are lighter**, by about 10 levels. Dev draws 84% of those pixels the same.
6. **Some open slopes are darker** with both layers off (about 10 levels). Cause not found, and I could not tell whether these
   two branches add to it: dev's ground differs from the normal path over the same areas.
7. Tree crowns and fine speckle differ at a few pixels.

Share of the frame that differs from the normal path by more than 24 (summed RGB):

| View | dev | joined | joined, height layers off |
|---|---|---|---|
| zoom 1, start view | 24.0% | 12.0% | 3.5% |
| zoom 1, hollow | 14.6% | 9.9% | 2.2% |
| zoom 2.5, hollow | 36.6% | 29.3% | 10.3% |
| zoom 2.5, slope | 50.8% | 12.6% | 5.4% |

## What the records say was approved

- GH-1226, 4 December: "yes to the height-blend tuning. Greyer, buff rock; weaker red soil in the hollows; a wider slope band
  on the arid maps."
- `docs/agent-notes/terrain-rendering.md` on the joined branch: where a patch meets the blend, "the blend lies ON TOP, at the
  amplitudes the lead approved on 4 Dec 2026", and on slopes and crests a patch gives rock the same share as sand does.

So item 1 follows the written rule. But the sheets the lead answered were shot on 2 December, and this path drew no dry-soil
patch until GH-3085 and GH-3114 (23 and 24 December). I found no record that the lead has seen rock cutting through a patch.

## How the layers were separated

"Hollow layer off" sets its two strengths to 0 at run time. "Both off" is the `height-blend` debug layer. Setting every strength
to 0 is not the same as the layer off: the slope term also moves ground weight into the rock texture, and only the layer's own
amplitude gates that. The control used is amplitude 0 against the debug layer off: 0.000% on every view, and a repeat of the
first frame after all the switching also differs by 0.000%.

## Frame time

**The joined branch is faster than dev on this path:** about 3.2 ms a frame at the start view and 1.2 ms close up.

| View | Build | Run 1 | Run 2 | Run 3 | Median |
|---|---|---|---|---|---|
| zoom 1, start view | dev | 18.24 | 17.55 | 18.41 | 18.24 |
| zoom 1, start view | joined | 15.06 | 15.09 | 14.97 | 15.06 |
| zoom 2.5, hollow | dev | 12.77 | 12.67 | 12.58 | 12.67 |
| zoom 2.5, hollow | joined | 11.49 | 11.44 | 11.23 | 11.44 |

Milliseconds for one frame, from the draw call until the GPU reports the work done, so not a frames-per-second figure. Each run
is the middle half of 120 frames, averaged; the builds take turns, and the order swaps between runs. Conditions: the same
browser, map, size and preset as the pictures, one quiet slot on 27 December (01:41 to 01:42), 1-minute load 2.4 to 2.7, mains
power, no thermal warning, no other session's probes running.

The normal path is left out: the same wait returns at once there, so its figure would not compare. I did not separate how much
of the gain comes from each of the two branches.
