# GH-1226 height-blend tuning (the lead's ruling, 4 Dec 2026): the numbers and the re-shoot spec

Refs: GH-1226; the design `2026-11-12-gh1226-height-blend-design.md` (section 2.2 is the table this edits); RL Old Mac's S8 look sheets (2 Dec, on GH-1226).
Status: the numbers for the build. Presentation only, node path only. Legacy WebGL2 keeps today's look and its goldens do not move.
Author: tech art (no image access here; the photo reading below is RL Old Mac's, from the S8 sheets, and the colours are from `data/palette.json`).

## What the lead asked for, and what the sheets said

| Ask (4 Dec) | S8 reading against the reference photos (RL Old Mac, 2 Dec) |
|---|---|
| Greyer, buff rock | Highland: exposed rock reads pale cream, the Galilee karst photos are mid-grey weathered slabs, so ours is lighter and warmer. Arid: exposed rock is chalky near-white, the Negev loess photo shows pale buff flats with grey-buff ledges |
| Weaker red soil in the hollows | Highland: the terra rossa fill makes continuous red-orange bands along the slope foot where the photos show pockets between slabs; hollow amplitude 0.45 looks high |
| A wider slope band on the arid maps | Arid: on `milh_flats` the rock patches follow terrace contours as continuous bands and the patch noise does not break them at z1; the design's fallback is the wider 8 to 26 degree ramp |

## The numbers (every colour a `data/palette.json` key; composites are linear mixes, listed as sRGB for reading)

Composite = the theme's base tone mixed toward the key at the amplitude. Highland base `dust.5` (#806032), arid base `limestone.3` (#C8B494). Luminance Y is linear; "x olive" is Y over the KDF uniform `olive.1` (#6E7449, Y 0.163); C* is Lab chroma (lower is greyer).

| Item | Before | After | Before composite (Y, x olive, C*) | After composite (Y, x olive, C*) |
|---|---|---|---|---|
| **Highland rock**: key, amplitude `aR` | `karst.1`, 0.75 | `karst.1`, **0.90** | #A29887 (0.319, 1.96, 10.3) | #A7A192 (0.358, 2.20, 8.6) |
| **Highland hollow**: key, amplitude `aH` | `terracotta.1`, 0.45 | `terracotta.1`, **0.25** | #8F5931 (0.132, 0.81, 36.8) | #885C32 (0.131, 0.81, 33.8) |
| **Arid rock**: key, amplitude `aR` | `karst.0`, 0.70 | **`karst.1`**, 0.70 | #CDC4B3 (0.557, 3.42, 9.7) | #B4AA97 (0.407, 2.50, 11.1) |
| **Arid slope band** (exposure 0 to 1) | 10 to 22 degrees | **8 to 26 degrees** | smoothstep at 12/16/19/22: 0.074 / 0.500 / 0.844 / 1.000 | 0.126 / 0.417 / 0.664 / 0.874 (1.000 at 26) |
| Unchanged | highland joints `terracotta.1` 0.6, highland `kH` 0.4, highland slope band 10 to 22, arid hollow `limestone.4` 0.6 (#BFA98A), arid `kH` 0.5, the crest, the patch noise, the hollow slope cut 8 to 16 | | | |

Reading the changes:
- **Highland rock is greyer (C* 10.3 to 8.6) but 12% paler (Y 0.319 to 0.358), not darker.** The design's readability rule needs every composite at 1.3x olive or more, and the joint composite is `mix(rock key, joint key, 0.6)`: with `karst.2` (Y 0.236) as the key the joint falls to Y 0.173 (1.06x olive) and the rule fails; `karst.1` (Y 0.382) is the darkest key that holds it (joint Y 0.231, 1.41x). So the rock cannot go darker without the lead relaxing that rule. A mid-grey slab as in the photos would need that ruling; I am not asking for it.
- **Highland hollow is weaker:** the tint over the ground is 55% of today's (a Lab distance of 6.0 from the base, from 10.9), browner (hue 67 degrees, from 60). Its luminance stays at the ground's (0.131 against 0.132), so it is no darker than the ground it replaces.
- **Arid rock is greyer and 27% less bright** (Y 0.557 to 0.407, C* roughly the same at 11.1 against 9.7, hue the same 88 degrees): a grey-buff ledge, no longer chalk. Cost, stated: the colour distance between rock and open ground falls (10.8 to 8.3 in Lab) and between rock and the loess hollow (13.3 to 7.7), so on a flat colour the patches separate by hue more than by brightness; the slope light carries the rest. The S8 frames must show the patches still read.
- **The arid slope band is wider and softer, not just wider:** exposure starts earlier (a trace at 10 degrees) and tops out later (0.874 at 22), so a 19 degree bank, which was 84% rock, is now 66%. Milh's slopes sit at p90 16 degrees and p99 19 degrees (design 1.4), so its rock share falls and the contour bands break up; it does not disappear. Arid only.

## Readability (the design's rule, section 2.3)
Every composite stays at least 15.6 in Delta-E 2000 from `olive.1`, and at least 1.3x olive in luminance unless it replaces ground already below that, in which case it is no darker than that ground. The new composites: highland rock 20.9 and 2.20x; highland hollow 20.0 and 0.81x (the ground it replaces is 0.81x); arid rock 23.3 and 2.50x. The joint composite is unchanged (the joint mixes over the rock KEY, not over the amplitude).

## What to build (render-vfx), and the checks
1. `HEIGHT_BLEND_THEMES` (`height-blend.ts`) and the app's `terrain-themes.ts` carry the three new values, with the arid rock key `karst.1`. A per-theme slope band (`slope: { loDeg, hiDeg }`, default 10 and 22, arid 8 and 26) is read where the stage builds its literals, for the ground twin AND the decal twin (a crater lip must keep the colour). It is a compile-time literal like the joints flag, so the arid graph compiles differently from the highland one, which is already true.
2. Pins that move for a stated reason and no other: `height-blend-tones.test.ts` and `height-blend.test.ts` (the approved keys and amplitudes, as literals), the node program digests in `height-blend-pins.test.ts` (the arid ground and decal twins; highland's must not move except for the amplitudes it reads as uniforms, if they are uniforms). Each re-pin says why in the commit.
3. New checks, each watched red: the arid ramp at 6, 8, 12, 16, 19, 22 and 26 degrees against the literals in the table; the highland ramp unchanged at the same angles; the readability rule on the three new composites with literal hexes (and a one-line mutation to `karst.2` as the highland key must go red on the joint clause); a decal-twin check that the arid decal reads the same band as the ground.
4. `pnpm factory:verify` green. Frames: the node scenes that carry a blend move; the scoped bless comes from CI numbers, never from the branch, after the lead has seen the S8 re-shoot. No threshold widened.

## Re-shoot spec for RL Old Mac (the lead compares like for like)
**Two arms in one session, because dev has moved since 2 Dec** (the ground normals, GH-2007, and the building instancing, GH-2030, are both in dev; reusing the 2 Dec sheets as "before" would mix those in): **before = dev at this branch's base commit**, **after = this branch**.

- **Maps (the same six):** `qarn_hadid`, `umm_zeitoun`, `tel_marum_1`, `milh_flats`, `wadi_tarfan`, `deir_amun_2`.
- **Rows, per arm:** the node page at dawn, day and dusk, at z2.5 on the slope, z2.5 in the hollow, z1 and z0.5, plus the legacy day row (which must be byte-identical between the arms: it is the proof that legacy did not move).
- **Conditions, as the S8 sheets:** ANGLE Metal on the M3 Pro, 1440x900 at DPR 2, `high`, music off, an own port (not 5177); node pages `node-webgpu` with the field baked, legacy pages `legacy-gl` with no field; HUD, overlays and fog hidden, the loop frozen at the same tick on both arms; zero console errors; a repaint control per page.
- **What to hand back:** the PNGs in the S8 naming, a before and after pair per cell side by side, a |after - before| heat map per node cell, and the page's GPU string. Name anything not shot.
- **What the lead should look for (so the sheet answers it):** (1) highland: is the rock greyer and the red bands along the slope foot weaker, with the joints still thin seams; (2) arid: is the rock a grey-buff ledge, not chalk, and do the patches still read against the flats; (3) `milh_flats` at z1: do the contour bands break up; (4) a KDF squad in a highland hollow and on an arid slope still separates from the ground; (5) the legacy day row identical.
- **Reference photos:** the ones RL Old Mac read on 2 Dec (the Galilee karst slabs and the Negev loess flats) stay the references. If a page is added, links and one line only, none downloaded.
