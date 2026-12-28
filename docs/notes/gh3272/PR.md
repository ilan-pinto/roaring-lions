# PR text: the valley beyond the edge on Wadi Halam I, II, III and V, the green ground map and Ein Qasab

*Not opened: `dev` is frozen until the release is merged.*

## Summary

Six more maps end in hills, terraces and farmhouses instead of a flat brown skirt. They use the kit that already ships and the piece list `pnpm backdrop:layout` prints: the same 46 pieces as Wadi Halam IV. No new kit, no new art, no Meshy.

- **Added:** `wadi_halam_basin`, `wadi_halam_2`, `wadi_halam_3`, `wadi_halam_5`, `tile_green`, `ein_qasab`. None was left out.
- **Ein Qasab** uses the kit its two sister rain maps already use, which draws its floor in the wetland's own colours. The issue holds it for the new rain-map trees (GH-3059), so it is a commit of its own: drop that one commit to ship the other five first.
- **The proof** that the valley never covers playable ground passes on every map, near and far detail alike. The check that a piece pushed 2 tiles inward turns it red now runs on every map, not only Wadi Halam IV, and so does the 250,000-triangle limit.

Closes GH-3272

Part of GH-1402.

**Risk class:** R3 content

## For the lead: one picture a map

In this folder: each map fully zoomed out, at its west edge and at its south edge, before and after.

`wadi_halam_basin.jpg` · `wadi_halam_2.jpg` · `wadi_halam_3.jpg` · `wadi_halam_5.jpg` · `tile_green.jpg` · `ein_qasab.jpg`

**Captured on SwiftShader (software rendering, headless Chromium, Linux), not a real graphics card:** 1400x900 at 1x, zoom 0.35 and 1, day, `high`, music off. "Before" is the same frozen frame with the `backdrop` layer switched off. Compare them with each other, not with a Mac capture.

Worth a look:

- **All six maps have the same valley as Wadi Halam IV**, piece for piece. Someone playing the five Wadi Halam missions in a row sees the same hills and houses each time. Another `seed` or some hand edits would vary them.
- **The grass outside is a deeper green than the grass inside** on the green maps, most of all fully zoomed out.
- **Ein Qasab stands for a broad, flat valley floor**, and the kit puts steep terraced walls close to it, as on its two sister maps.

## Numbers

| | Result | Limit |
|---|---|---|
| Triangles placed, each map | 235,082 (111,118 below zoom 0.6) | 250,000 |

Graphics memory in MiB, from `pnpm perf:memory -- --late` on the production build, 1676c8bc8 against this branch. It counts what the page asks for, so it does not depend on the machine:

| Mission | Start, before | Start, after | Everything seen, before | Everything seen, after |
|---|---|---|---|---|
| Wadi Halam I | 577.5 | 606.4 | 786.5 | 815.4 |
| Wadi Halam II | 531.5 | 560.3 | not read | not read |
| Wadi Halam III | 457.5 | 525.2 | 670.4 | 699.2 |
| Wadi Halam V | 646.4 | 675.2 | 952.9 | **981.8** |
| Ein Qasab I | 371.3 | 400.1 | 630.9 | 659.8 |

- The limit is 1,015, so Wadi Halam V has 33 left.
- **The kit costs about 29 MiB a map, not the 22 the issue expected.** Wadi Halam III's start rose by 68 in the one run of each; its full reading rose by the usual 29.
- **Wadi Halam II's full reading fails on `dev` too:** the tool stops because the HESCO wall's textures never come into view. It is not caused by this change. The last full reading, 774 on 24 December (GH-3173), plus 29 would be about 803.
- `tile_green` has no mission, so its memory was not read.

## Not done here

- **The frame cost on a real graphics card.** The issue asks for at most 0.6 ms at zoom 1 and 2.5, before and after on one machine. This container has no graphics card, so it needs a Mac.

## Gates run locally

- [x] `pnpm typecheck`; eslint on the changed folders
- [x] the full test suite: 43,540 passed, 16 skipped, 1 failed (`apt-drop-microsoft.test.ts`, only because the container runs as root)
- [ ] `pnpm test:determinism`: no change under `packages/sim/`; the suite above includes it
- [x] `pnpm validate:data` and `pnpm factory:verify`, the playtest included: all passed

No gated picture shows any of these six maps. `halam-backdrop` shows Wadi Halam IV, which did not change.

## Domain skills consulted

`levant-terrain`: the region of each map from its game mapping (Yarmouk and south Golan pasture; the Hula valley in winter), which is also what the region table records.

## Falsification

- A west wall of `wadi_halam_3` pushed 2 tiles inward in the map file: the never-covers test goes red with 163 intrusions, first at (1.13, 16.00).
- Twelve pieces placed twice: the triangle limit goes red on all 9 maps ("expected 252180 to be less than or equal to 250000"). Four extra pieces do not reach it.
- `halam-backdrop` aimed at `tile_scrub`, a map with no valley: 3 tests go red. The old note used `wadi_halam_basin`, which now has one.

## Release notes

HOLD FOR LEAD: copy. Drafted in `data/release-notes/next.d/GH-3272.json`, under **Rules and features**: "The Wadi Halam and Ein Qasab maps now have hills, terraces and farmhouses beyond their edges." Without the Ein Qasab commit: "Every Wadi Halam map now has hills, terraces and farmhouses beyond its edges."

## Art and AI disclosure

None. No art was added or changed.

## Test plan

- [ ] CI
- [ ] The lead's look at the six pictures
- [ ] The frame cost on a Mac
