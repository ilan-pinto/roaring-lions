# The tone mapper and the team colours (GH-3317, part of GH-943)

A report, first read at dev `1676c8bc8` and re-read with the GH-3326 palette. The report itself changes no palette, grade,
exposure, tone mapping or renderer.

## Verdict

**The mapper pales the warning yellow toward the other colours. One reading it pushed under the floor is fixed and gated (GH-3326).**

- **Friend against enemy is safe.** In every set, level and grade, as that set's player sees it, the pair stays at 52 or more,
  twice the floor of 25.
- **At the gate's three levels the mapper more often pushes pairs apart than together:** by day 29 of 36 readings gain
  difference and 4 lose more than a tenth. The weakest reading before the mapper, deuteranopia, hostile against neutral at 0.5
  (20.3, under the floor), comes out at 28.2.
- **The 4 that lose are all at full brightness and all involve neutral** (yellow in the default, deuteranopia and protanopia
  sets). The largest loss is protanopia, hostile against neutral: 49.8 before, 33.7 after ACES, 31.7 with the dusk grade (-36%).
- **What GH-3326 changed.** Deuteranopia, hostile against neutral, full brightness, dawn grade read **23.6** with the Okabe–Ito
  yellow `#F0E442` (33.6 before the mapper), under the floor. The grade gate (`grade_team_colours.test.ts`) read 32.7 there and
  passed, because it never applies the mapper. The deuteranopia set's neutral is now `#F5EB6E` (30.5 there), protanopia keeps
  `#F0E442`, and `tone_map_team_colours.test.ts` holds the floor on screen: own, enemy, civilian and warning colours, every
  pair, by day and under each grade at strengths 1 and 1.5.
- **Above 1 (the dusk ring's 1.8 gain)** 10 of 12 readings lose more than a tenth at dusk, but the lowest is still 34.8.

Day is ACES with no grade; dusk is ACES with `data/grades/dusk.json`; dawn is listed too. These are figures computed from the
swatches, not read off a captured frame: the light's colour, the ring's blend over the ground, haze, vignette and bloom are not
in them. A change that would move them (a swatch, a grade or the mapper) is the lead's call.

Re-read with `tools/node_modules/.bin/tsx tools/src/tone_map_team_colours.ts --write`, which rewrites everything under the
marker and keeps this head. The floor is gated; the figures on this page are not, so it goes stale when a swatch or a grade
changes.

<!-- numbers: generated below -->

Floor 25 (CIE76 ΔE). `!` is under it; `(-N%)` is more than a tenth lost against "before". Levels 0.5, 0.75 and 1 are the
gate's (the sRGB swatch times the level); `1.8 linear` is the dusk team ring's gain.

### As each player sees it (the default plainly, each colour-vision set under its own simulation)

| levels | stage | readings | pushed under the floor | under it before and after | lost over a tenth | gained |
|---|---|---|---|---|---|---|
| 0.5, 0.75, 1 | ACES (day) | 36 | 0 | 0 | 4 | 29 |
| 0.5, 0.75, 1 | ACES + dawn | 36 | 0 | 0 | 4 | 29 |
| 0.5, 0.75, 1 | ACES + dusk | 36 | 0 | 0 | 4 | 28 |
| 1.8 linear | ACES (day) | 12 | 0 | 0 | 7 | 2 |
| 1.8 linear | ACES + dawn | 12 | 0 | 0 | 9 | 1 |
| 1.8 linear | ACES + dusk | 12 | 0 | 0 | 10 | 1 |

### Listed: under the floor, or more than a tenth lost (29 of 84 rows)

| set | level | pair | seen as | before | ACES | ACES + dawn | ACES + dusk |
|---|---|---|---|---|---|---|---|
| default | 1 | kedem/neutral | plain | 134.3 | 115.9 (-14%) | 121.3 | 113.9 (-15%) |
| default | 1.8 linear | kedem/hostile | plain | 123.0 | 105.7 (-14%) | 105.4 (-14%) | 101.4 (-18%) |
| default | 1.8 linear | kedem/neutral | plain | 148.3 | 89.0 (-40%) | 92.9 (-37%) | 87.8 (-41%) |
| default | 1.8 linear | hostile/neutral | plain | 97.3 | 68.4 (-30%) | 65.2 (-33%) | 61.1 (-37%) |
| deuteranopia | 1 | kedem/neutral | plain | 112.3 | 86.5 (-23%) | 95.2 (-15%) | 88.4 (-21%) |
| deuteranopia | 1 | hostile/neutral | plain | 66.9 | 64.7 | 62.6 | 58.8 (-12%) |
| deuteranopia | 1 | kedem/neutral | deuteranopia | 114.9 | 90.6 (-21%) | 99.4 (-14%) | 93.1 (-19%) |
| deuteranopia | 1 | hostile/neutral | deuteranopia | 34.5 | 39.7 | 30.5 (-12%) | 35.4 |
| deuteranopia | 1.8 linear | kedem/hostile | plain | 132.9 | 113.6 (-15%) | 114.4 (-14%) | 112.7 (-15%) |
| deuteranopia | 1.8 linear | kedem/neutral | plain | 110.3 | 66.0 (-40%) | 74.0 (-33%) | 69.5 (-37%) |
| deuteranopia | 1.8 linear | hostile/neutral | plain | 70.9 | 61.8 (-13%) | 54.9 (-23%) | 55.8 (-21%) |
| deuteranopia | 1.8 linear | kedem/hostile | deuteranopia | 128.0 | 109.4 (-15%) | 104.5 (-18%) | 105.5 (-18%) |
| deuteranopia | 1.8 linear | kedem/neutral | deuteranopia | 112.7 | 69.9 (-38%) | 76.1 (-32%) | 72.1 (-36%) |
| protanopia | 1 | kedem/neutral | plain | 125.0 | 101.3 (-19%) | 108.6 (-13%) | 101.1 (-19%) |
| protanopia | 1 | hostile/neutral | plain | 67.6 | 61.6 | 60.9 | 55.6 (-18%) |
| protanopia | 1 | kedem/neutral | protanopia | 127.3 | 99.6 (-22%) | 107.4 (-16%) | 98.5 (-23%) |
| protanopia | 1 | hostile/neutral | protanopia | 49.8 | 33.7 (-32%) | 33.6 (-32%) | 31.7 (-36%) |
| protanopia | 1.8 linear | kedem/hostile | plain | 132.9 | 113.6 (-15%) | 114.4 (-14%) | 112.7 (-15%) |
| protanopia | 1.8 linear | kedem/neutral | plain | 132.7 | 77.9 (-41%) | 85.0 (-36%) | 80.0 (-40%) |
| protanopia | 1.8 linear | hostile/neutral | plain | 71.3 | 54.0 (-24%) | 48.8 (-32%) | 48.6 (-32%) |
| protanopia | 1.8 linear | kedem/hostile | protanopia | 109.7 | 100.1 | 91.4 (-17%) | 94.7 (-14%) |
| protanopia | 1.8 linear | kedem/neutral | protanopia | 133.1 | 74.1 (-44%) | 79.6 (-40%) | 73.7 (-45%) |
| protanopia | 1.8 linear | hostile/neutral | protanopia | 41.3 | 39.2 | 29.5 (-28%) | 34.8 (-16%) |
| tritanopia | 1.8 linear | kedem/hostile | plain | 123.0 | 105.7 (-14%) | 105.4 (-14%) | 101.4 (-18%) |
| tritanopia | 1.8 linear | kedem/neutral | plain | 58.9 | 43.7 (-26%) | 54.7 | 50.0 (-15%) |
| tritanopia | 1.8 linear | hostile/neutral | plain | 69.7 | 66.5 | 56.2 (-19%) | 56.9 (-18%) |
| tritanopia | 1.8 linear | kedem/hostile | tritanopia | 124.6 | 113.4 | 113.4 | 110.2 (-12%) |
| tritanopia | 1.8 linear | kedem/neutral | tritanopia | 73.8 | 62.2 (-16%) | 69.4 | 67.7 |
| tritanopia | 1.8 linear | hostile/neutral | tritanopia | 56.7 | 56.8 | 50.0 (-12%) | 48.7 (-14%) |

### Every row

| set | level | pair | seen as | before | ACES | ACES + dawn | ACES + dusk |
|---|---|---|---|---|---|---|---|
| default | 0.5 | kedem/hostile | plain | 64.6 | 73.3 | 71.8 | 68.8 |
| default | 0.5 | kedem/neutral | plain | 76.9 | 93.0 | 94.8 | 91.5 |
| default | 0.5 | hostile/neutral | plain | 42.6 | 49.4 | 50.5 | 49.6 |
| default | 0.75 | kedem/hostile | plain | 90.6 | 105.8 | 107.9 | 101.6 |
| default | 0.75 | kedem/neutral | plain | 106.6 | 120.9 | 124.0 | 119.2 |
| default | 0.75 | hostile/neutral | plain | 57.1 | 69.6 | 68.5 | 67.0 |
| default | 1 | kedem/hostile | plain | 114.1 | 115.7 | 123.7 | 114.2 |
| default | 1 | kedem/neutral | plain | 134.3 | 115.9 (-14%) | 121.3 | 113.9 (-15%) |
| default | 1 | hostile/neutral | plain | 72.0 | 76.8 | 75.6 | 70.9 |
| default | 1.8 linear | kedem/hostile | plain | 123.0 | 105.7 (-14%) | 105.4 (-14%) | 101.4 (-18%) |
| default | 1.8 linear | kedem/neutral | plain | 148.3 | 89.0 (-40%) | 92.9 (-37%) | 87.8 (-41%) |
| default | 1.8 linear | hostile/neutral | plain | 97.3 | 68.4 (-30%) | 65.2 (-33%) | 61.1 (-37%) |
| deuteranopia | 0.5 | kedem/hostile | plain | 67.8 | 67.8 | 67.0 | 64.2 |
| deuteranopia | 0.5 | kedem/neutral | plain | 64.5 | 80.0 | 84.8 | 79.5 |
| deuteranopia | 0.5 | hostile/neutral | plain | 38.3 | 50.1 | 51.1 | 47.7 |
| deuteranopia | 0.5 | kedem/hostile | deuteranopia | 64.8 | 66.1 | 66.4 | 64.5 |
| deuteranopia | 0.5 | kedem/neutral | deuteranopia | 66.4 | 80.7 | 85.6 | 80.8 |
| deuteranopia | 0.5 | hostile/neutral | deuteranopia | 20.3 ! | 28.1 | 29.8 | 29.1 |
| deuteranopia | 0.75 | kedem/hostile | plain | 92.0 | 100.9 | 104.3 | 99.3 |
| deuteranopia | 0.75 | kedem/neutral | plain | 88.2 | 95.5 | 103.2 | 96.3 |
| deuteranopia | 0.75 | hostile/neutral | plain | 52.5 | 63.3 | 60.9 | 57.3 |
| deuteranopia | 0.75 | kedem/hostile | deuteranopia | 86.9 | 96.5 | 97.1 | 96.6 |
| deuteranopia | 0.75 | kedem/neutral | deuteranopia | 90.7 | 97.6 | 106.3 | 99.8 |
| deuteranopia | 0.75 | hostile/neutral | deuteranopia | 27.5 | 31.5 | 28.9 | 30.6 |
| deuteranopia | 1 | kedem/hostile | plain | 114.6 | 115.3 | 121.3 | 115.4 |
| deuteranopia | 1 | kedem/neutral | plain | 112.3 | 86.5 (-23%) | 95.2 (-15%) | 88.4 (-21%) |
| deuteranopia | 1 | hostile/neutral | plain | 66.9 | 64.7 | 62.6 | 58.8 (-12%) |
| deuteranopia | 1 | kedem/hostile | deuteranopia | 108.4 | 111.6 | 110.6 | 109.6 |
| deuteranopia | 1 | kedem/neutral | deuteranopia | 114.9 | 90.6 (-21%) | 99.4 (-14%) | 93.1 (-19%) |
| deuteranopia | 1 | hostile/neutral | deuteranopia | 34.5 | 39.7 | 30.5 (-12%) | 35.4 |
| deuteranopia | 1.8 linear | kedem/hostile | plain | 132.9 | 113.6 (-15%) | 114.4 (-14%) | 112.7 (-15%) |
| deuteranopia | 1.8 linear | kedem/neutral | plain | 110.3 | 66.0 (-40%) | 74.0 (-33%) | 69.5 (-37%) |
| deuteranopia | 1.8 linear | hostile/neutral | plain | 70.9 | 61.8 (-13%) | 54.9 (-23%) | 55.8 (-21%) |
| deuteranopia | 1.8 linear | kedem/hostile | deuteranopia | 128.0 | 109.4 (-15%) | 104.5 (-18%) | 105.5 (-18%) |
| deuteranopia | 1.8 linear | kedem/neutral | deuteranopia | 112.7 | 69.9 (-38%) | 76.1 (-32%) | 72.1 (-36%) |
| deuteranopia | 1.8 linear | hostile/neutral | deuteranopia | 36.1 | 50.4 | 40.1 | 44.6 |
| protanopia | 0.5 | kedem/hostile | plain | 67.8 | 67.8 | 67.0 | 64.2 |
| protanopia | 0.5 | kedem/neutral | plain | 71.8 | 86.5 | 89.4 | 85.9 |
| protanopia | 0.5 | hostile/neutral | plain | 38.3 | 51.3 | 52.1 | 49.4 |
| protanopia | 0.5 | kedem/hostile | protanopia | 54.1 | 52.8 | 53.0 | 52.1 |
| protanopia | 0.5 | kedem/neutral | protanopia | 72.8 | 87.9 | 89.3 | 86.6 |
| protanopia | 0.5 | hostile/neutral | protanopia | 27.6 | 43.1 | 44.1 | 42.8 |
| protanopia | 0.75 | kedem/hostile | plain | 92.0 | 100.9 | 104.3 | 99.3 |
| protanopia | 0.75 | kedem/neutral | plain | 98.6 | 108.2 | 113.1 | 107.6 |
| protanopia | 0.75 | hostile/neutral | plain | 53.1 | 63.5 | 62.2 | 58.2 |
| protanopia | 0.75 | kedem/hostile | protanopia | 73.7 | 81.1 | 80.5 | 81.3 |
| protanopia | 0.75 | kedem/neutral | protanopia | 100.2 | 108.3 | 114.5 | 107.5 |
| protanopia | 0.75 | hostile/neutral | protanopia | 38.5 | 42.6 | 45.6 | 41.2 |
| protanopia | 1 | kedem/hostile | plain | 114.6 | 115.3 | 121.3 | 115.4 |
| protanopia | 1 | kedem/neutral | plain | 125.0 | 101.3 (-19%) | 108.6 (-13%) | 101.1 (-19%) |
| protanopia | 1 | hostile/neutral | plain | 67.6 | 61.6 | 60.9 | 55.6 (-18%) |
| protanopia | 1 | kedem/hostile | protanopia | 91.9 | 95.6 | 91.9 | 93.6 |
| protanopia | 1 | kedem/neutral | protanopia | 127.3 | 99.6 (-22%) | 107.4 (-16%) | 98.5 (-23%) |
| protanopia | 1 | hostile/neutral | protanopia | 49.8 | 33.7 (-32%) | 33.6 (-32%) | 31.7 (-36%) |
| protanopia | 1.8 linear | kedem/hostile | plain | 132.9 | 113.6 (-15%) | 114.4 (-14%) | 112.7 (-15%) |
| protanopia | 1.8 linear | kedem/neutral | plain | 132.7 | 77.9 (-41%) | 85.0 (-36%) | 80.0 (-40%) |
| protanopia | 1.8 linear | hostile/neutral | plain | 71.3 | 54.0 (-24%) | 48.8 (-32%) | 48.6 (-32%) |
| protanopia | 1.8 linear | kedem/hostile | protanopia | 109.7 | 100.1 | 91.4 (-17%) | 94.7 (-14%) |
| protanopia | 1.8 linear | kedem/neutral | protanopia | 133.1 | 74.1 (-44%) | 79.6 (-40%) | 73.7 (-45%) |
| protanopia | 1.8 linear | hostile/neutral | protanopia | 41.3 | 39.2 | 29.5 (-28%) | 34.8 (-16%) |
| tritanopia | 0.5 | kedem/hostile | plain | 64.6 | 73.3 | 71.8 | 68.8 |
| tritanopia | 0.5 | kedem/neutral | plain | 31.7 | 38.0 | 38.2 | 35.6 |
| tritanopia | 0.5 | hostile/neutral | plain | 34.5 | 37.2 | 35.4 | 35.5 |
| tritanopia | 0.5 | kedem/hostile | tritanopia | 69.7 | 71.1 | 72.4 | 69.3 |
| tritanopia | 0.5 | kedem/neutral | tritanopia | 40.1 | 44.2 | 44.3 | 40.8 |
| tritanopia | 0.5 | hostile/neutral | tritanopia | 31.5 | 31.0 | 31.6 | 31.9 |
| tritanopia | 0.75 | kedem/hostile | plain | 90.6 | 105.8 | 107.9 | 101.6 |
| tritanopia | 0.75 | kedem/neutral | plain | 44.3 | 51.1 | 58.0 | 53.2 |
| tritanopia | 0.75 | hostile/neutral | plain | 48.5 | 57.9 | 52.7 | 52.0 |
| tritanopia | 0.75 | kedem/hostile | tritanopia | 94.3 | 104.4 | 110.1 | 104.2 |
| tritanopia | 0.75 | kedem/neutral | tritanopia | 54.8 | 60.3 | 69.4 | 63.4 |
| tritanopia | 0.75 | hostile/neutral | tritanopia | 42.2 | 49.6 | 46.6 | 46.4 |
| tritanopia | 1 | kedem/hostile | plain | 114.1 | 115.7 | 123.7 | 114.2 |
| tritanopia | 1 | kedem/neutral | plain | 55.3 | 52.0 | 64.9 | 57.9 |
| tritanopia | 1 | hostile/neutral | plain | 61.4 | 67.9 | 62.4 | 60.8 |
| tritanopia | 1 | kedem/hostile | tritanopia | 117.3 | 122.0 | 124.3 | 123.2 |
| tritanopia | 1 | kedem/neutral | tritanopia | 68.5 | 64.8 | 80.0 | 73.1 |
| tritanopia | 1 | hostile/neutral | tritanopia | 52.4 | 62.0 | 50.4 | 55.4 |
| tritanopia | 1.8 linear | kedem/hostile | plain | 123.0 | 105.7 (-14%) | 105.4 (-14%) | 101.4 (-18%) |
| tritanopia | 1.8 linear | kedem/neutral | plain | 58.9 | 43.7 (-26%) | 54.7 | 50.0 (-15%) |
| tritanopia | 1.8 linear | hostile/neutral | plain | 69.7 | 66.5 | 56.2 (-19%) | 56.9 (-18%) |
| tritanopia | 1.8 linear | kedem/hostile | tritanopia | 124.6 | 113.4 | 113.4 | 110.2 (-12%) |
| tritanopia | 1.8 linear | kedem/neutral | tritanopia | 73.8 | 62.2 (-16%) | 69.4 | 67.7 |
| tritanopia | 1.8 linear | hostile/neutral | tritanopia | 56.7 | 56.8 | 50.0 (-12%) | 48.7 (-14%) |
