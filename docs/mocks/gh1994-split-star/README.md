# GH-1994 mock: the split corner star on unit icons (shipped OFF)

A picture for the lead, built from the REAL `kit-sign.ts` markup and the real `theme.css`, DOM only (no WebGL), forcing the branch switch open (the build keeps
`BRANCHES_OPEN` false). Nothing here ships.

- `frames@1x.png`, `frames@2x.png`: the four surfaces (dock tile, selection chip, unit card, garage rail) at kit levels 1 to 3, today's star beside branch 1 (left half solid) and branch 2 (right half solid).
- `magnified_level1_*` and `magnified_level3_*`: each sign cropped from the page at 1x and at 2x device scale and enlarged with nearest-neighbour (14x and 7x), so the pixels a player sees are visible. Rows are the surfaces; the dock tile, card and rail draw the star 8 px tall (`KIT_ICON_SIGN.small`), the chip 10 px (`.chip`).

## How it reads (the one risk, design R2)
- **2x (a high-DPI screen):** it reads. One half is solid and the other is a clear outline; left versus right is plain at all four surfaces.
- **1x, 10 px (the chip):** it reads as a half-lit star with an outlined half; branch 1 and branch 2 are told apart by which side is solid.
- **1x, 8 px (dock tile, card, rail):** the outline is about one pixel and comes out as grey bands. It reads as "a star with one dimmer half", and left versus right is only weakly distinguishable without today's star beside it. I judge it does **not** reliably read at 8 px on a 1x screen; that goes back to the lead (design 3.3, R2), and no fallback is built.
