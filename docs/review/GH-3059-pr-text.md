# Title

art(GH-3059): the rain maps' own trees: Tabor oak, white willow and lentisk shrub

# Body

## Summary

The three rain maps (Ein Qasab, Ein Qasab III, Jebel Matar) drew borrowed trees: cedars for the oaks, small desert trees for the
willows and desert bushes for the shrubs. They now draw their own, three sizes each:

| Plant | Heights | Crown width | Triangles | Looks like |
|---|---|---|---|---|
| Tabor oak | 5.0 / 4.2 / 3.4 m | 4.5 / 3.9 / 3.3 m | 2,496 each | low, broad, dark crown on a bare trunk; a man under it stays in sight |
| White willow | 4.6 / 3.8 / 3.0 m | 2.4 / 2.0 / 1.7 m | 2,496 / 2,496 / 2,402 | slim and pale, several stems, by the reeds |
| Lentisk shrub | 1.0 / 0.9 / 0.8 m | 1.6 / 1.4 / 1.2 m | 596 each | loose mound of two or three lobes |

- The two smaller willows lean 5.4 and 5.8 degrees (the sheet asks for 5 to 8).
- Sizes, crown widths, bare trunk and triangle caps are the approved sheet's. Where the plants stand and their colours do not change,
  and there is no extra draw call.
- `tools/terrain/fit_meshy_wet_trees.py` builds all nine files, the same bytes on every run.
- Ein Qasab III, the fullest of the three, now places 869,989 triangles of plants and rocks, 96.7% of its 900,000 limit. The triangle
  table in its test is now read against the shipped files.
- The terrain skill's map notes no longer describe the borrowed trees.
- Players see this in the three Ein Qasab campaign missions, which are played on these maps. The maps stay off the free-play list; listing
  them is the next PR, one map at a time.

Part of GH-3059.
Closes: none (the maps are listed in a second PR)

**Risk class:** R6 art (with one row group in the app's mesh table and two comments in the renderer)

**Pictures:** today beside new, in rain, a grove, the reeds and open ground at zoom 1 and 2.5:
`gh3059-today-beside-new.jpg` on branch `claude/gh3059-rain-trees-pictures`. The lead approved the look from that sheet on 27 December 2026.

## Frame cost on Ein Qasab

The old files against the new ones in the same build, three alternating runs, Apple M3 Pro, ANGLE Metal, 1440x900 at double density, load 1.8
to 3.5, commit `5f9fc4d5e`. 150 frames a view after 40 to warm up. Milliseconds for one frame including the wait for the graphics chip; the middle of three runs.

| View | High: old | High: new | Medium: old | Medium: new |
|---|---|---|---|---|
| Southern causeway, zoom 1 | 18.6 | 19.0 | 14.3 | 14.7 |
| Southern causeway, zoom 1.6 | 16.8 | 17.1 | 13.2 | 13.4 |
| Southern causeway, zoom 2.5 | 15.5 | 15.7 | 12.0 | 12.2 |
| Oak grove, zoom 1 | 18.9 | 19.4 | 14.7 | 15.2 |
| Oak grove, zoom 2.5 | 14.7 | 15.0 | 11.2 | 11.5 |

- The new trees cost 0.2 to 0.5 ms a frame. The largest difference in any single pair of runs was 0.7 ms (grove, High).
- Draw calls are the same in every view. Triangles in the frame rise by 7 to 17%.
- On High at zoom 1 this map was already over 16.7 ms in this measure before the change, and at zoom 1.6 it was just over. The new trees add
  to that; they do not cause it. This measure waits for the graphics chip after every frame, so it reads higher than a player's frame rate.

## Frame cost on Ein Qasab III, the fullest rain map

Today's dev (`27e579e74`) against this branch with that dev merged in (`969b264fc`), side by side on 27 December, in the campaign mission
played there. Same machine, resolution and measure as above, three runs, 720 frames a cell, load 2.2 to 5.4. "Dev again" is a second plain
dev page: it shows the noise. The views are the mill on the causeway, and the two views where the new files add the most triangles.
Median / 95th percentile, in milliseconds.

| View | Preset | Dev | Dev again | New trees | Difference |
|---|---|---|---|---|---|
| Mill, zoom 1 | High | 19.9 / 20.7 | 19.9 / 20.5 | 20.3 / 21.2 | +0.36 |
| Most new triangles, zoom 1 | High | 19.8 / 20.5 | 19.7 / 20.5 | 20.1 / 20.7 | +0.33 |
| Most new triangles, zoom 2.2 | High | 16.3 / 16.9 | 16.3 / 16.9 | 16.5 / 17.0 | +0.16 |
| Mill, zoom 1 | Medium | 15.8 / 16.7 | 15.8 / 16.9 | 16.1 / 17.1 | +0.26 |
| Most new triangles, zoom 1 | Medium | 15.8 / 19.4 | 15.7 / 32.4 | 16.0 / 25.3 | +0.28 |
| Most new triangles, zoom 2.2 | Medium | 13.2 / 14.2 | 13.2 / 14.9 | 13.3 / 14.1 | about +0.1 |

- The new trees cost 0.3 to 0.4 ms a frame at play zoom, inside the 0.2 to 0.5 ms read on Ein Qasab. The largest difference in any single run was 0.4 ms.
- The difference is the mean over 24 rounds against both dev pages (standard error 0.02 to 0.04 ms). The last row is too noisy for
  that and uses the medians of the three runs.
- Draw calls are the same in every view: 111, 111 and 70 on High, 69, 69 and 42 on Medium. Triangles in the frame rise by 6 to 9%.
- The high 95th percentiles in the fifth row come from one disturbed run; the plain dev page shows them too.
- Like Ein Qasab, this map was already over 16.7 ms on High at zoom 1 before the change, by this measure.
- Not measured: Jebel Matar, the Low preset and a live fight.

## Gates run locally

`factory:verify` on `60184cd41`, with dev `69e8e4e64` merged in, 27 December: all passed in 633 s.

- [x] `pnpm lint` and `pnpm typecheck`
- [x] the colocated tests of every touched file, and the tests that read the touched files
- [x] `pnpm validate:data`, for the release note
- [x] `pnpm validate:meshes`
- [x] the release-notes and falsification checks
- [x] `terrain-defaults.test.ts`, run on its own: its fixture did not need a new recording
- [ ] `pnpm test:determinism`: not needed, nothing under `packages/sim/` changes

## Domain skills consulted

- levant-terrain: Tabor oak, lentisk and willow belong to these maps' region; cedars do not grow on hills this low, so the borrowed trees
  were wrong there.
- rts-art-direction: silhouette and brightness first at play zoom, colours from the palette only, no materials in the files. A greyer green
  (`olive.0`) was tried on the willow and rejected: it turned the tree tan, too close to our vehicles and uniforms.

## Against the reference photos

- Oak: low, broad and dark on a bare trunk, as in the photos of single Tabor oaks. The real crown is looser, with more sky showing through.
- Willow: slim, pale and several stems, but its lobes stand upright. A real white willow's outer branches hang more, and its leaves are more
  silver than our green. Up close it is a generic slim streamside tree.
- Shrub: a low dark mound. A real lentisk is often taller and wider; ours stays low so that it hides no man.

## Falsification

`tools/src/wetland_trees_art.test.ts` is new. Every check was also run on a spoiled tree and refused it:

- an oak flattened, stretched, narrowed, lowered, shifted off its foot, given one triangle too many, without a trunk, or with a material:
  `plan`, `height 5.50`, `not broad`, `leaves from 1.00`, `foot at 0.10 ... off its foot`, `2501 triangles`, `a role is missing`, `materials`;
- an oak's crown judged as a willow: `not narrow`; the upright willow where the sheet asks for a lean: `leans` under 5 degrees;
- the largest oak leaves 85% of a standing man in sight at worst; with its crown 1.2 m lower the 50% check fails.

`tools/src/ein_qasab_3_marsh.test.ts`: the triangle table now has to equal the shipped files (red while the willow files were missing), and
no shrub may be drawn above 1.4 m in the open or 1.2 m on a cover tile (red at scales 1.3 / 1.1 / 0.9).

## Release notes

`data/release-notes/next.d/GH-3059.json`, under rules. The lead approved the look and this line on 27 December 2026.

> The rainy Ein Qasab missions have their own trees now: broad oaks, slim willows by the reeds, and low shrubs.

## Art and AI disclosure

AI-generated with Meshy, text prompts only: no reference picture was given to it, and no texture was made. Entries in `art/ATTRIBUTION.md`
and `docs/ASSET_PROVENANCE.md`; every shipped file carries Meshy's source mark.

- **Oak and shrub.** The crowns are not Meshy's own leaves cut down. Leaf cards go to shreds at these counts. The crown is the Meshy
  model's leaf mass as one closed surface, with leaf sprays, limbs and twigs added by our script. The oak trunks are Meshy's.
- **Willow.** The willow is built by our script; only the rough outline of its leaf lobes comes from the Meshy lentisk. A Meshy willow was
  tried twice and not used.
- **Credits.** 105 in all: 85 in October and 20 for the second willow on 27 December. The approved limit was 200.

## Test plan

- [ ] CI
- [x] The lead looked at the sheet and approved it
- [x] One picture of each rain map from the merged build looked at: Ein Qasab, Ein Qasab III and Jebel Matar, no page errors

🤖 Generated with [Claude Code](https://claude.com/claude-code)
