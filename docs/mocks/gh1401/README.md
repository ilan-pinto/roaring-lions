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

## Reference photographs (the lead's standing rule: links and one line, nothing downloaded or copied)

**Status: not studied by this station either.** The lines are from page captions and text, as in PR 2000 section 5. Open each page before the pick.

| Region (map) | Page | What the caption or text says |
|---|---|---|
| Rooftop dressing, Bethlehem | https://scalar.usc.edu/nehvectors/how-to-see-palestine/media/roofscape-detail | a typical roofscape: water tanks and satellite dishes |
| Weathered tank, south Lebanon village (`umm_zeitoun_4`) | https://thepublicsource.org/after-image/infrastructure-resistance-lebanon | a large cylindrical water tank with peeling paint behind a rough concrete wall |
| Concrete road blocks (`beit_sahwan_outskirts`) | https://www.ochaopt.org/sites/default/files/Factsheet%20Booklet_Movement_and_Access.pdf | a roadblock is usually a series of one-cubic-metre concrete blocks |
| Basalt houses, south Golan (`wadi_halam_basin`) | https://commons.wikimedia.org/wiki/Category:Former_populated_places_in_the_Golan_Heights | former Golan villages, built mostly of basalt |
| Solar water heaters on roofs | https://en.wikipedia.org/wiki/Solar_power_in_Israel | rooftop heaters on about 90% of Israeli homes; none in the prop kit today |
