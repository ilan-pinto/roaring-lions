# GH-3179: vehicle pictures at half size, for the lead to judge

[sheet.png](sheet.png), 3480 x 16157. View it at 100%: every game picture on it is at its own screen pixels.
Left is today, then half size, then the difference multiplied by 8. The zoom 2.5 on a 2x screen section has a
three-quarter column too. The magnified spots are at the bottom. This page is the step before the build (25 Dec): nothing was built when it
was written, and its mission figures are arithmetic. The built readings are in the pull request text, and `types/` has the other vehicle types.
[wheels-and-hatches.png](wheels-and-hatches.png) shows nine of those details side by side, 3x.

## What I see

- **At 1:1 I see no difference** in any pair, at zoom 1 or 2.5, on a normal or a 2x screen.
- **Magnified, zoom 2.5 on a 2x screen:** the Namer's brush grain is a little softer at half size. On the Sarim
  technical one short dark line on the cab roof is gone at half size; three-quarter size loses it too.
- Lavi, Eitan, long-range SPG, helicopter: none found.
- **Wheels and hatches:** none found, at 1:1 or at 3x.
- **Numbers:** I saw no painted numbers on these six from this side. The helicopter's one small orange mark on the
  tail is the same in both.
- The blue team panels and the white discs come out the same. Neither is part of the vehicle's picture. The discs are
  the Roaring Lion roundel, which the game draws as a plain disc at these sizes (the lion's face fades in from 15 CSS px).

## Graphics memory

| | these six, read | ten heaviest missions with the dearest orders (arithmetic) |
|---|---|---|
| today | 837.1 MiB at 1x, 1156.4 at 2x | 1066 to 1314: all ten over 1015 |
| half size | 681.1 / 1000.4 (156.0 less) | all ten under with vehicle orders (worst 961); with infantry ordered too, Mina Sahil I at 14 minutes is 11 over |
| three-quarter size | 746.1 / 1065.4 (91.0 less) | not enough: 1 of 10 over at 7 minutes, 6 of 10 at 14 (worst 1107) |

The mission figures are step one's (issue GH-3179): a mission's own logistics, one of each new vehicle type.

## Download

The six files are 12,997 KiB today, 6,793 at half size and 12,713 at three-quarter, with the pictures saved as
JPEG quality 95, 4:4:4. So a smaller picture is not a much smaller download for every file: the long-range SPG goes
from 1,494 to 1,359 KiB and the helicopter from 1,232 to 1,201. An encode step would choose its own quality.

## Differences, half size against today

Each cell: share of the crop's pixels that differ at all / pixels differing by more than 8 of 255 / the largest.
Today's files loaded twice, on fresh pages, differ by **0 pixels** in every one of the 24 pairs.

Three-quarter size changes more pixels than half on most rows of the sheet. That does not make it worse to look at.
The likely reason (not measured) is that half size is the picture's own next smaller level, which the card already
draws when zoomed out, while three-quarter size is resampled at every level. That reason does not cover zoom 2.5 on a 2x screen, where today's
picture is drawn at about one texel a pixel or more, and which is where the differences are largest.

| vehicle | zoom 1, 1x | zoom 1, 2x | zoom 2.5, 1x | zoom 2.5, 2x |
|---|---|---|---|---|
| Lavi | 10.6% / 7 / 19 | 11.1% / 17 / 38 | 11.4% / 19 / 38 | 13.0% / 26 / 26 |
| Namer | 12.5% / 9 / 27 | 15.3% / 28 / 48 | 16.6% / 66 / 87 | 20.2% / 1983 / 142 |
| Eitan | 5.5% / 6 / 33 | 6.2% / 4 / 22 | 6.5% / 18 / 28 | 8.3% / 75 / 121 |
| Long-range SPG | 6.2% / 1 / 9 | 7.8% / 7 / 26 | 8.4% / 13 / 68 | 10.6% / 149 / 137 |
| Medevac helicopter | 0.6% / 1 / 9 | 0.6% / 3 / 25 | 0.7% / 3 / 30 | 0.8% / 14 / 130 |
| Sarim technical | 2.2% / 4 / 17 | 2.9% / 15 / 31 | 3.1% / 12 / 30 | 4.3% / 192 / 84 |

## Conditions

- Tree: `claude/gh3173-vehicle-flat-picture` at 7f9ab240a, production build.
- `beit_sahwan_3_clearance`, preset `high`, headless Chromium 159.0.8154.6, ANGLE/Metal on an Apple M3 Pro,
  1400 x 900 CSS at device pixel ratio 1 and 2, sim frozen at tick 10, music off.
- Six vehicles spawned alone on open ground. The Lavi is fully kitted.
- Half size: each new texel is the mean of four, colour averaged in linear light, JPEG q95 4:4:4, normal maps
  included. This is the step that halved the strike jet (`patch_metal_glb.py --half`). Three-quarter is an area mean.
  Metal-roughness pictures (flat values) are untouched.
- The files were swapped as the page fetched them, with the service worker off. That the smaller pictures were on the
  card is the graphics ledger's saving, which is the arithmetic for these files' sizes to 0.1 MiB.
- The helicopter's frames are from the first run: in the second it stood behind a building.

## Not judged

Still frames only, so not shimmer in motion. Live vehicles only, not damaged or wrecked. One mission's light.
The legacy renderer only, on Metal only. Six of the vehicle types, not all.
