# PR text: the valley beyond the edge on Wadi Halam I, II, III and V, the green ground map and Ein Qasab

*Not opened: `dev` is frozen until the release is merged.*

## Summary

Six more maps end in hills, terraces and farmhouses instead of a flat brown skirt, from the kit that already ships. No new kit, no new art, no Meshy.

- **Each map has its own skyline.** The side valley cuts in at a different place, the walls stand at a different height, and the crests, houses and trees sit elsewhere. No two of the Wadi Halam missions or Ein Qasab share a side valley's place or a crest, and a test holds that. The arrangements are one table, `tools/backdrop/plans.json`, which `pnpm backdrop:layout` reads.
- **The grass outside meets the grass inside.** A map's block may now carry an `edge`: the palette colour the outside grass has at the map's rim, and how many tiles out it is the kit's own green again. Only green ground is tinted, not rock, earth, roofs or trees. The kit file and the maps' own ground are untouched.
- **Wadi Halam IV has no `edge` and keeps its piece list.** Five views of it, before and after, differ by 0 pixels.
- **No black slabs on the ridge.** Wall piece b has a dark rock gully up its middle that read as a slab standing on the ridge when zoomed out: one for each wall b. Wall a or c stands in its place now on Wadi Halam I, III and V, the green ground map and Jebel Matar. Wadi Halam IV keeps its one, as approved. No model changed.
- **Ein Qasab** is in commits of its own, because the issue holds that map for the new rain-map trees (GH-3059). Drop those (the two whose title ends "on Ein Qasab") to ship the other five first.
- **Ein Qasab III and Jebel Matar** already had hills on `dev`, but they were Wadi Halam IV's: 44 and 45 of 46 pieces the same. Each now has its own, with no edge colour. This is one commit of its own, "Ein Qasab III and Jebel Matar get their own skyline"; drop it, and the two maps from the test, to leave them as shipped.

Closes GH-3272

Part of GH-1402.

**Risk class:** R2 render (was R3 content: the `edge` tint is a shader change, on both graphics paths)

## Skylines

| Map | Side valley | Wall height | Crests |
|---|---|---|---|
| Wadi Halam I | north, tile 32 | 0.9 | 5 |
| Wadi Halam II | west, tile 16 | 1.0 | 5 |
| Wadi Halam III | none | 1.15 | 5 |
| Wadi Halam IV (approved, unchanged) | north, tile 16 | 1.0 | 8 |
| Wadi Halam V | west, tile 32 | 0.8 | 6 |
| Green ground map | west 32 and north 16 | 1.0 | 4 |
| Ein Qasab | west 16 and north 32 | 0.75 | 4 |
| Ein Qasab III (shipped, rearranged) | west 32 and north 16 (the green ground map's places, at another height and with other crests) | 0.85 | 4 |
| Jebel Matar (shipped, rearranged) | west 32 and north 32 | 1.1 | 4 |

## Colour at the rim

Median screen colour with the fog lifted on both sides, so both are in the same light. Read on SwiftShader as a measurement; no picture from it is in this PR.

| | Inside | Outside at the rim, before | Outside at the rim, after |
|---|---|---|---|
| Wadi Halam I, north | 157, 171, 91 | 137, 161, 69 | 158, 170, 91 |
| Wadi Halam I, south | 157, 171, 91 | 125, 158, 60 | 156, 170, 91 |
| Ein Qasab, west | 65, 96, 43 | 65, 96, 41 | 64, 95, 42 |

- **A little further out it is still darker**, above all on the south and east, where the hills' own shading is painted into the kit: on Wadi Halam I's south side, half a tile to 2 tiles out reads 124, 130, 86 (was 84, 102, 47).
- **In play the outside is also dimmed on purpose**, as ground you have explored but cannot see. So beside ground your units can see, the outside still looks darker. That rule is the approved one from Wadi Halam IV, and is unchanged.

## For the lead: pictures

RL Old Mac takes them, from `CAMERAS.md` in this folder.

## Numbers

- **Triangles:** 219,032 to 231,008 a map (limit 250,000), fewer than Wadi Halam IV's 235,082. That is everything drawn. The test counts the hill pieces alone, 154,116 to 170,056; Ein Qasab III draws 219,460 in all and Jebel Matar 218,260.
- **Graphics memory:** the highest is Wadi Halam V, 981.6 of 1,015 MiB with everything seen; I 815.2, III 699.0, Ein Qasab 659.3 (SwiftShader, 30 Dec). The kit costs about 29 MiB a map, not the 22 the issue expected. Ein Qasab III and Jebel Matar were not read: same kit, fewer pieces than they shipped with.
- **Wadi Halam II's full memory reading fails on `dev` too**: the tool never sees the HESCO wall's textures.

## Not done here

- The frame cost (at most 0.6 ms) and the pictures: both need a Mac.

## Gates run locally

- [x] `pnpm typecheck`, `pnpm lint`, `pnpm validate:data`
- [x] the full test suite: 43,551 passed, 16 skipped, 1 failed (`apt-drop-microsoft.test.ts`, only because the container runs as root)
- [x] the kit tools' own tests (`python3 tools/backdrop/test_build_kit.py`)
- [x] `pnpm factory:verify`

No gated picture shows any of these maps. `halam-backdrop` shows Wadi Halam IV.

## Domain skills consulted

`levant-terrain`: each map's region (Yarmouk and south Golan pasture; the Hula valley in winter). Ein Qasab stands for a broad valley floor, so it has the lowest walls the kit allows.

## Falsification

- A west wall pushed 2 tiles inward turns the never-covers proof red on every map.
- Wadi Halam II's side valley moved to IV's place: "the side valley: expected 'gorge 90 16,0' not to be 'gorge 90 16,0'". The crest half caught a real clash while this was being built (Wadi Halam V had one of IV's).
- Tint without the green mask, without its define, on the olives, or left out of the WebGPU twin: 1 or 2 tests red each.
- The gain without its mean: 2 red. The near slopes' light not eased in at the rim: 0.909 where 0.99 is asked.
- Twelve pieces placed twice: the triangle limit goes red on every map.

## Release notes

HOLD FOR LEAD: copy. Drafted in `data/release-notes/next.d/GH-3272.json`, under **Rules and features**: "The Wadi Halam and Ein Qasab maps now have hills, terraces and farmhouses beyond their edges." Without the Ein Qasab commits: "Every Wadi Halam map now has hills, terraces and farmhouses beyond its edges."

## Art and AI disclosure

None. No art was added or changed.

## Test plan

- [ ] CI
- [ ] The lead's look at the Mac's pictures
- [ ] The frame cost on a Mac
