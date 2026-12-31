# GH-3393 step 1: Ein Qasab as a wet valley

A picture for the lead. No PR. Sheet: `gh3393-sheet.jpg`, today beside new.

## Read this first

The change is modest. At the water it is hard to see; what changes most is the ridge. Two wetter versions were tried and
dropped because enemy soldiers became harder to see:

| tried | what it did to a Sarim squad |
|---|---|
| dark silt out to 2.2 tiles from the water (clumps on) | 0.9 tiles out: separating pixels 0.50 to 0.42 |
| plant clumps gathering at the water | on the edge: darkest parts 17.4 to 13.9, under the 15.6 floor |

The sheet shows the first of these, so the lead can weigh a wetter floor against it. That picture also has the plant clumps.
The silt is what cost that squad: with the clumps still on and only the silt narrowed, it read as today again.

## Reference photos (links only, nothing kept)

- https://commons.wikimedia.org/wiki/File:Hula_Valley_after_rain.jpg : flooded fields and a puddled track under cloud, the ground near black.
- https://commons.wikimedia.org/wiki/File:2036_%D7%94%D7%A9%D7%AA%D7%A7%D7%A4%D7%95%D7%AA_%D7%A7%D7%A0%D7%99_%D7%A1%D7%95%D7%A3.jpg : dry tan reeds and bare trees on a dark bank over still water.
- https://commons.wikimedia.org/wiki/File:1988_%D7%9E%D7%91%D7%98_%D7%A6%D7%A4%D7%95%D7%A0%D7%94_%D7%9E%D7%90%D7%92%D7%9E%D7%95%D7%9F_%D7%94%D7%97%D7%95%D7%9C%D7%94.jpg : water, a green grass strip, brown winter trees and a grey rock slope behind.
- https://commons.wikimedia.org/wiki/File:Agamon_HaHula_in_Hula_Valley.jpg : grey water with thick reed and grass clumps along the edge.
- https://commons.wikimedia.org/wiki/File:124765_agmon_hula_PikiWiki_Israel.jpg : reed islands and a raised track through dark water, from above.
- https://commons.wikimedia.org/wiki/File:PikiWiki_Israel_28871_Zavitan_stream_Upper_Galilee.jpg : a brown winter flood round dark boulders and pale trunks.
- https://commons.wikimedia.org/wiki/File:105652_the_views_of_nahal_saar_waterfalls_PikiWiki_Israel.jpg : silty water between broken dark basalt with green tufts.
- https://commons.wikimedia.org/wiki/File:138232_the_black_waterfall_PikiWiki_Israel.jpg : a basalt gorge, its wet faces near black.
- https://commons.wikimedia.org/wiki/File:Salix_acmophilla.jpg : the willow of these banks, leaning over water.

## What changed

- `data/maps/ein_qasab.json` names `"land": { "cliffs": "blocks", "ground": "valley" }`. No tile, cover, height or path change.
- `valley` is a wetland ground, drawn only in the rain, chosen by the block and by no map id.
- It adds cut stone faces on the ridge, other rock tones, wet stones at the water and the rock's foot, and a narrow rim of
  dark silt at the water.
- No shader, texture, model or library. Palette keys only; the colours are on the sheet. No new plant or rock model is asked for.

## Readability (CIEDE2000: mean / darkest 15% / share of pixels over 15.6; same unit pixels both sides)

| unit | view | today | new |
|---|---|---|---|
| Sarim squad | play | 8.3 / 24.9 / 0.48 | 8.2 / 24.8 / 0.47 |
| Sarim squad | closer | 9.5 / 28.2 / 0.43 | 9.4 / 28.0 / 0.43 |
| Sarim squad on the water's edge | play | 4.0 / 17.5 / 0.42 | 5.0 / 16.6 / 0.38 |
| Sarim squad on the water's edge | closer | 3.8 / 17.2 / 0.38 | 4.7 / 16.2 / 0.36 |
| KDF squad | play | 7.4 / 16.1 / 0.35 | 7.4 / 16.1 / 0.35 |
| KDF squad | closer | 6.0 / 17.9 / 0.32 | 6.0 / 17.9 / 0.32 |
| Lavi | play | 12.9 / 21.6 / 0.43 | 12.9 / 21.6 / 0.43 |
| Lavi | closer | 12.3 / 21.5 / 0.43 | 12.3 / 21.5 / 0.43 |

The squad on the very edge is the one that is not as good as today: its darkest parts and its share are a little lower
(its mean is higher). One staging, one spot.

## Cost (High, ANGLE/Metal on an M3 Pro, play view)

Frame time 18.13 ms today and 18.13 ms new (mean of 3 rounds; limit +0.85 ms). Triangles 2,789,873 and 2,789,884, draw
calls 192 and 195, textures 109 and 118, geometry 31.4 and 32.1 MiB.

## Not done

`ein_qasab_3` and `jebel_matar` (step 2). Low and Medium were not photographed or timed. No visual-gate run.
