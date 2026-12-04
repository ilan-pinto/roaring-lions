# GH-1998: the art-register mock, M0 to M3 (part of GH-1401)

**HOLD FOR LEAD: the lead picks the register from these frames.** Nothing here ships. The frames come from a throwaway runtime branch (`mock/gh2049-2051`, never merged). No bake, no Meshy output and no new prop type is in this folder or behind these frames. The numbers and the capture list were approved by the lead on 4 Dec, in the design in PR 2000 (`docs/superpowers/specs/2026-12-02-art-register-mock-design.md` on `claude/gh1998-register-mock`).

## The question (GH-1401)

Units, vehicles and buildings are textured; props and decor (trees, rocks, scrub) are flat palette-ramp colour. Which surface register should props and decor take? The four sets:

| Set | Props | Decor | Flags on the mock branch |
|---|---|---|---|
| **M0** | today | today | `&look=0` |
| **M1** | a stand-in per role (concrete, metal, rust, rubber, cloth) | today | `&look=1&decor=0&props=role` |
| **M2** | as M1 | plus a shader detail layer: grain, edge wear, a dirt band at the foot, tint jitter between copies | `&look=1&decor=2&props=role` |
| **M3 (upper bound)** | as M1 | plus textured density on every tree and every rock | `&look=1&decor=3&props=role` |

Every M1 to M3 surface is **shader detail drawn in object space at runtime, not a texture**. It shows how much surface detail each register carries, not the pixels a Blender bake would give. **M3 is whole-role:** every tree and rock on the map takes it, not one family as the design asked, because the decor batches merge families per role and carry no family id.

## The frames

One sheet per map, two sites each. Per site: the zoom-1 frame (play zoom), a **1:1 crop** of the zoom-3 4K frame centred on a prop (where M1 shows), and a 1:1 crop on decor (where M2 and M3 show).

- `register_beit_sahwan_outskirts.jpg`: arid, the Gaza coastal plain. Sites: the north house block (yard) and the main road junction (roadside).
- `register_umm_zeitoun_4.jpg`: highland, Upper Galilee. Sites: the houses on the shelf (yard) and the summit's west face (slope).
- `register_wadi_halam_basin.jpg`: green, south Golan pasture. Sites: the civic hall and the grove's east edge.

JPEG at 56 to 64 quality to stay under 1 MB a sheet. The 48 full-size frames (3840x2160, PNG) and their manifests stay on RL Mac and can be sent on request.

## Capture conditions (on every frame)

- **GPU:** ANGLE Metal, `ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)` from `WEBGL_debug_renderer_info`.
- 1920x1080 CSS at DPR 2 (3840x2160 px), quality `high`.
- `?sandbox=<map>`, the map's own time of day (no `&tod=`), music off (`musicOffInitScript()`), one browser on our own port (5185).
- **Tick 30**, the frame loop frozen. Tick 30 is before first contact: on `umm_zeitoun_4` the sandbox force fires first at tick 34, and the other two maps fire nothing in 400 ticks.
- Hidden: the fog, overlays and `tunnel-xray` debug layers, and all DOM chrome. `tunnel-xray` is an identified tunnel's x-ray (GH-471); on `beit_sahwan_outskirts` the sandbox force identifies one at once.
- Build: `mock/gh2049-2051` at `f96dcdfb0`, on dev `2f1ec03b3`. All four sets come from that build and share one camera per site. The cameras are the same as the A2a sheet (GH-2049), so the two can be compared.

## What changes, measured

Mean absolute change per channel (out of 255) between consecutive sets, on the zoom-3 frames:

| Step | Range over the six sites | Note |
|---|---|---|
| M0 to M1 | 0.000 to 0.032 | props are small; 0 on the slope, which has no prop in view |
| M1 to M2 | 0.108 to 1.056 | the most on the slope and the grove (rock and foliage) |
| M2 to M3 | 0.008 to 2.207 | the most on the slope (rock) |

Every step moves every site that has its subject in view, so no flag was silently ignored.

## How it reads (RL Mac's read, for the lead to overrule)

- **M1:** the concrete barrier gains rain stains and speckle, and reads as a real cast block. The laundry line and the dark metal tank change little. At play zoom M1 is nearly invisible: props are 87 to 353 triangles and a few pixels tall.
- **M2:** rocks gain faint crack lines and a darker foot, and copies stop being identical in tint. It adds detail without changing the colour family, and it stays readable at play zoom.
- **M3:** every rock goes strongly banded and much darker. **To my eye the banding reads as stand-in striping rather than real strata**: regular horizontal stripes of one width across every rock, whatever its size. Trees gain only a little leaf contrast. Read M3 as an upper bound on surface density, not as a look.
- The textured buildings (Meshy bakes) stay as they are in every set, so the frames also show how far each register sits from them.

## Numbers for the lead

| Number | Value | Status |
|---|---|---|
| Real-route prop texture memory | one 1024 px atlas for the seven placed kinds, 5.33 MiB logical, a 6 MiB `prop` ceiling | derived in PR 2000 (N2, N3), approved 4 Dec |
| Texture memory per variant, measured per kind and per map, against `perf:memory`'s 1,015 MiB | | **pending, RL Old Mac** |
| Frame cost per variant (`perf:fx`, high, centre z1) against M0 on the same machine | | **pending, RL Old Mac** |

The mock's stand-ins are procedural, so they add no texture memory. Measuring the mock itself would not give the real route's figures, so these rows wait for that run.

## Not shot yet

- **The building beside a prop** (M0 and the chosen set, zoom 3): shot after the pick.
- **Turntables:** none; the design asks for none here.

## Reference photographs against the M steps (the lead's standing rule: links only, nothing downloaded or copied)

RL Mac opened each page in a browser on 4 Dec and looked at the photograph. Nothing was saved. The yardstick is the `levant-terrain` and `rts-art-direction` skills. Three of PR 2000's five links did not serve a photo, so each has a stand-in page on the same subject, named in the row.

| Photo (map it speaks to) | What it shows | Closest step, and why |
|---|---|---|
| **Weathered village reservoir**, south Lebanon (`umm_zeitoun_4`): https://thepublicsource.org/after-image/infrastructure-resistance-lebanon | A large concrete reservoir with peeling whitewash, grey rain streaks running down from the rim, and dark damp and dirt at the foot. Behind it, a rough concrete wall with grime at its base. | **Prop wear: M1, plus M2's foot.** M1's concrete stand-in has the rain streaks and speckle. M2 adds the dark band at the foot. This is a village reservoir, not a rooftop tank, so it rates the concrete role, not the tank prop. |
| **Concrete roadblock**, West Bank (`beit_sahwan_outskirts`). Stand-in: https://commons.wikimedia.org/wiki/File:Road_Block_Sarif_and_Al%27jab%27a.jpg | A yellow steel gate between stacked cube blocks, plus broken barrier pieces painted red and white. The blocks are chipped and dusty, not stained. Behind: pale, broken limestone ledges on terraced hills with sparse grey-olive scrub. | **Prop wear: M1** (speckle and chipping on the blocks). **Rock: M2.** The hill rock is pale and broken into ledges, with no regular bands. M2's faint cracks are nearer than M3's stripes. **Tree contrast:** the scrub is low and dusty, close to today's flat ramp, so M3's extra leaf contrast is not called for here. |
| **Basalt pavement and dry-stone wall**, Golan (`wadi_halam_basin`). Stand-in: https://commons.wikimedia.org/wiki/File:Basalt_flowing_at_Golan_1.jpg | Mid-grey basalt slabs, not black, with fine wavy flow lines that follow each slab's own shape. Red-brown soil in the joints, pale lichen, and a basalt boulder wall behind. | **Rock strata: between M2 and M3.** Real basalt is layered, so M2 alone under-reads it. But the real lines are thin, irregular and run with each rock. M3's bands are one width and horizontal on every rock, and they darken the stone towards black, which this photo does not support. If the lead wants strata, the target is M2 plus a finer, per-rock version of M3's layering, not M3 as shot. |
| **Rooftop water tanks**, Jenin. Stand-in: https://commons.wikimedia.org/wiki/File:Roof_water_cistern_in_Jenin,_West_Bank_019_-_Aug_2011.jpg | Black ribbed plastic tanks on a yellow-painted steel-angle stand, beside rebar stubs and a TV aerial on a whitewashed parapet with a patched crack. | **Prop wear: M1 for the tank, unchanged.** The tank is matte moulded plastic: dark, clean and unrusted. M1 barely touches our dark tank, and that is right. The wear here is on the stand and the parapet, not the tank. |
| **Solar water heaters**, Jerusalem roof: https://en.wikipedia.org/wiki/Solar_power_in_Israel (the photo in "Solar water heaters") | White enamel boilers on black steel stands, tilted glass collectors in aluminium frames, black hoses, a dusty flat roof. | **No step: a missing prop.** The kit has no heater, so no register shows one. When one is built, it is a light, clean M1 metal role, not rust. The section's text says over 90% of Israeli homes use solar hot water. |

**What the five say together.** Props: **M1** matches every photo; the wear is chips, dust and rain streaks, not heavy grime. Decor: the photos argue for **M2**. Real rock is layered in places, but not in M3's uniform stripes, and nothing photographed is as dark as M3 draws it. M3 stays an upper bound, as read above. **Tree contrast:** no photo shows trees close enough to judge, only dusty low scrub in the roadblock frame, so tree contrast does not separate M2 from M3 here.

Links that did not serve a photo, and were not opened again:
- **The Bethlehem roofscape page** (https://scalar.usc.edu/nehvectors/how-to-see-palestine/media/roofscape-detail) answered 503 twice.
- **The OCHA factsheet** (https://www.ochaopt.org/sites/default/files/Factsheet%20Booklet_Movement_and_Access.pdf) is a PDF. The browser offered it as a download, which was not accepted.
- **The Commons category** (https://commons.wikimedia.org/wiki/Category:Former_populated_places_in_the_Golan_Heights) does not exist (404).
