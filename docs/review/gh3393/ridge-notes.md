# GH-3393: one more try on the ridge (first look, not tested)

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
