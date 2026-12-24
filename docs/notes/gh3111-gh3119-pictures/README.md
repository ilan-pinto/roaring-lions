# Pictures: uniforms in rain (GH-3111) and the tan discs (GH-3119)

24 Dec 2026. Taken from the running game with its own textures and light. Nothing is retouched; the close crops are only enlarged.

## The sheets, all in `docs/art/sheets/`

| Sheet | What it shows |
|---|---|
| `GH-3111-before-now-z1.png` | Medics, a wounded man, enemy riflemen and a breach team in rain, on road and grass, zoom 1 |
| `GH-3111-before-now-z25.png` | The same place at zoom 2.5 |
| `GH-3111-before-now-close.png` | Close crops of the same four |
| `GH-3111-before-now-rifles-z1.png` | Rifles and metal parts from two sides, cut from a zoom 1 picture |
| `GH-3111-before-now-rifles-z25.png` | The same at zoom 2.5 |
| `GH-3119-before-now-z1.png`, `-z25.png` | Jurf Nadi IV with the discs and without them |

## Are the rifles and metal parts near-white in rain?

**At zoom 1, no.** No rifle reads as white. In the new version a squad has at most 5 pixels where every channel is 170 or more; before, it had
at most 3. What one can see at zoom 1 is that the medics' packs turn from mid grey to pale grey.

| Pale grey pixels on the figure, zoom 1 | Before | Now | Of the figure's pixels |
|---|---|---|---|
| Medics | 5 to 10 | 33 to 34 | about 310 |
| Wounded man (his vest) | 0 to 2 | 21 to 36 | about 128 |
| Breach team | 1 to 3 | 11 to 18 | about 308 |

**At zoom 2.5, in one place.** A medic's rifle, seen from one side, shines pure white. It does so before the change too. New is a wider glow around
it, which spreads over the soldier's arm and the ground beside him. The Rifle Squad's rifles stay dark. On the breach team only the shield's
edge and a few points are pale, as before.

## Other things one sees

- The uniforms go from yellow-green to light khaki. The enemy riflemen do not change by a single pixel value over 6, so the two sides are easier
  to tell apart.
- The Rifle Squad's boots turn from yellow to salmon pink, and the medics' boots from red to pink. The rolled stretcher turns from yellow to orange.
- The breach team's shield is lighter.
- GH-3119: the discs are gone, and the stones, tufts, soil patches and buildings are where they were. The open sand reads calmer and emptier.

## How they were taken

Apple M3 Pro (`ANGLE Metal Renderer`), headless Chromium, old renderer, high quality, 1440x900 at pixel ratio 1, tick 200, music off. HUD, fog of war,
selection and hover are off. Before and now have the same map, places, facing, camera and tick.

| | Before | Now | Map |
|---|---|---|---|
| GH-3111 | `a7046a608` | `4bf76021e` | `ein_qasab`, units at x 28 to 35, y 34 and 37 |
| GH-3119 | `c033c18fc` | `81d0f5e7e` | `jurf_nadi_4`, centre (24, 15), no units |

The units were placed three ticks before the picture, so nobody had fired yet. "Pale grey" means every channel at 125 or more and the channels less
than 45 apart, counted only on pixels that differ between the two versions, so rain streaks do not count. The counts of 170 and more do include streaks.
One place and one moment each: a glint depends on the facing, and only the facings in the sheets were looked at.

The script is `zz-pics.ts.txt` (copy it to `tools/src/perf/zz-pics.ts`, run from `tools/`: `npx tsx src/perf/zz-pics.ts <port> <out dir> <label> <rain|rifle|disc>`).
