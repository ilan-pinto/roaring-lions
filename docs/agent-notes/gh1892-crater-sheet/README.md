# GH-1892 crater audit sheet

`crater-sheet.png` is a CPU raster of the decal pool's own maths (`decalAlpha`, `craterHeight`, `ejectaAlpha`), not a GPU
capture. It shows play zoom (zoom 1 at DPR 2) on flat open ground (`#C8B494`), with no terrain texture, AO or shadow, and
the rim relief lit by one Lambert sun. The sheet was drawn with the bowl at 0.5; it ships at the approved 0.4 (the CI `props` witness), so the shipped bowl is a little lighter than drawn. Regenerate it with `tsx tools/src/crater-sheet.ts --out=<dir>`, run from `tools/`.
That writes the panels and `panels.json`; the composite and its labels were assembled with PIL.

## Sizes per class

Radii are in tiles (1 tile = 3 m). The real diameter is `0.8 W^(1/3)` (explosion-physics skill, §5.1). The
exaggeration is the drawn mean diameter over the real one.

| Class (weapons) | W, kg TNT | Real D, m | Real r, tiles | Today r | Proposed mean r, spread [min, max] | Exaggeration |
|---|---|---|---|---|---|---|
| grenade (`gl_40`, bomblets) | 0.24 | 0.50 | 0.08 | 0.30 (`gl_40`), 0.25 (bomblet) | 0.30, ±20% [0.24, 0.36] | 3.6x |
| mortar (60, 82 mm, the barrage) | 0.40 (82 mm) | 0.59 | 0.10 | 0.45, barrage 0.60 | 0.50, ±20% [0.40, 0.60] | 5.1x |
| direct_he (RPG, Hellfire; a miss only) | 1.17 (RPG-7) | 0.84 | 0.14 | none | 0.55, ±15% [0.46, 0.63] | 3.9x |
| heavy_artillery (155 mm, Grad) | 6.86 (155) | 1.52 (DIRT 1.44-1.73) | 0.25 | 0.96 (155), 1.20 (Grad) | 0.96, ±25% [0.72, 1.20] | 3.8x |
| air_strike (bomb) | 91 (Mk 82) | 3.6 surface, ~9 penetrating | 0.6 / ~1.5 | 1.40 | 1.80, ±20% [1.44, 2.16] | 3.0x surface, ~1.2x penetrating |

- **Order.** The means and both bounds rise with the charge. Every bomb is bigger than every shell: the bomb's
  smallest, 1.44, is above the 155's largest, 1.20.
- **One size per class.** The Grad and the 155 now share one size (6.4 against 6.86 kg, about 2% apart by cube
  root). Before, the Grad drew 1.2 from its larger splash.
- **Cap.** The largest crater is 2.16 tiles in radius, stretched by at most 1.06 for a steep bomb. Its earth blanket
  reaches twice that. The blanket is a ground decal at opacity 0.5 or less, thinning outward, drawn under units in the
  same render order as every decal. It never hides a unit.
- **Shape.** The outline has four harmonics, seeded per impact. The decal stretches along the line of fire up to 1.75:1
  at a grazing hit and is round above about 55°. The blanket is a downrange fan below about 50° and a ring above. Both
  are a stated stylisation (skill §5.5): an HE bowl is nearly round, pear-shaped and wider than long at low angle, and
  the line of fire shows in its furrow and spray.
- **Seed.** The seed is the impact's own position, class and a salt from the event: the tick for a sim-clock event,
  the fire point for a round landing on the frame clock.
