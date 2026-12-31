# GH-3393: the ridge, with crags (second picture, not tested)

Picture: `gh3393-ridge-crags.jpg`. The first look and its notes are below. Code: not pushed; one spec is red (it pins the old
rock colours).

## Verdict

It reads as rock, as broken dark stone and rubble. It does not read as a ridge that stands up: at play zoom it has no
silhouette, unlike the `b` boulders beside the Lavi, so a player could take it for stony ground that can be crossed.

**Enemy soldiers are not as easy to see as today.** Same unit pixels on both sides; mean / darkest 15% / share of pixels over
15.6 (CIEDE2000).

| unit | view | today | with crags |
|---|---|---|---|
| Sarim squad east of the ridge, rock behind it | play | 8.9 / 24.3 / 0.57 | 9.7 / 23.8 / 0.52 |
| Sarim squad east of the ridge, rock behind it | closer | 8.5 / 24.9 / 0.55 | 9.4 / 24.4 / 0.51 |
| Sarim squad west of the ridge, on grass | play | 12.2 / 27.4 / 0.61 | 11.1 / 25.4 / 0.54 |
| Sarim squad west of the ridge, on grass | closer | 10.7 / 27.9 / 0.51 | 9.7 / 25.7 / 0.45 |
| KDF squad at the foot | play | 11.9 / 14.8 / 0.51 | 12.0 / 12.5 / 0.51 |
| KDF squad at the foot | closer | 8.1 / 15.5 / 0.40 | 8.5 / 13.6 / 0.40 |
| Lavi | play | 15.9 / 25.8 / 0.76 | 15.4 / 25.4 / 0.76 |
| Lavi | closer | 16.4 / 26.3 / 0.76 | 16.2 / 26.1 / 0.76 |

One staging, one spot. Hardly anything is hidden behind the crags (the west squad shows 2% fewer pixels).

**The west squad's loss is from the first round, and the pushed head has it.** The stone layer at a rock's foot (reach 1.2
tiles) greys the grass there: the median ground colour 0.6 to 1 tile west of the ridge is (65, 96, 44) today and
(69, 84, 57) now, and 2 to 3.5 tiles out it is (66, 96, 44) on both. The first round's sheet never stood a unit at the ridge
foot, so its "reads as today" does not cover this.

## What it would take

- Visibility: cut that stone layer back to a rim, as the silt was. Small, and worth doing whatever happens to the ridge.
- A standing ridge: taller crags in a tone lighter than the top, or a drawn rise (not in this try). Full-size boulders on the
  ridge risk looking like a `b` field, which men can walk.

## Cost

Triangles 2.85M to 3.09M in this frame (the crags), draw calls 192 to 195. Frame time was NOT measured for this version.

---

## GH-3393: one more try on the ridge (first look, not tested)

Picture: `gh3393-ridge-first-look.jpg`. Code: not pushed, no tests run yet.

## Verdict

It no longer reads as a road. It does not yet read as rock: it reads as dark, churned wet earth.

- The top is flat. Ein Qasab's elevation keeps the ridge level with the ground on both sides for long runs, so only the two
  elevation steps show a face. The sim counts the ridge as standing above its ground; the picture shows none of that.
- The moss reads as camouflage: flat, hard-edged patches, and the lighter tone is the open ground's own.
- The foot blocks and edge plants hardly show at play zoom, and the blocks are greyer than the rock.
- Beside the photos: the black waterfall and Nahal Saar show basalt as standing, broken faces and blocks, near black when
  wet, with tufts between them. The colour is now near; the broken form is missing.
  - https://commons.wikimedia.org/wiki/File:138232_the_black_waterfall_PikiWiki_Israel.jpg
  - https://commons.wikimedia.org/wiki/File:105652_the_views_of_nahal_saar_waterfalls_PikiWiki_Israel.jpg
- Not measured: enemy visibility against the brown. In the first round brown tones at the water cost a Sarim squad, so this
  has to be measured before anything is built on it.

## What it would take

1. Rock models we already have standing on the ridge as crags, a greyer brown, and smaller, softer moss. Ground and decor
   code only, no cliff file. One more picture.
2. If that is still not rock: draw a rise for a ridge that stands on level ground. Drawing only, no tile, cover, height or
   path value changes, but the ridge would look taller than today, and it needs the ridge drawing code that the Tel Marum
   work is in. That is the lead's or the manager's call.

## What this try changed

Brown `mud` tones on the rock, `knoll_scree_tile` in place of the evenly cut `basalt_rock_tile`, moss patches and joints,
grass and low bushes over the edges, small dark blocks at the foot. No new model, no tile, cover, height or path change.
