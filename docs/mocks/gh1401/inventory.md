# Props and dressing: textured, flat and still open (GH-3287, part of GH-1401)

Checked 28 Dec 2026 against dev `1676c8bc8` and two changes that are not on it: GH-2648 (`claude/gh2648-prop-sheet` `d67205786`) and PR 2663 (`f53d5b170`). Read from the files, with no game run. Texture memory is width × height × 4 × 4/3 (RGBA8 with mipmaps), worked out from the image sizes and not measured.

| Class | On dev | After the two waiting changes | Texture memory, MiB |
|---|---|---|---|
| Street clutter: barrier, water tank, satellite dish, laundry line, tyre pile, rebar, wrecked car (7 GLBs) | flat colour | textured from one 1024 px sheet, five of them reshaped (triangles below) | 0 → 5.33 (ceiling 6) |
| Wet-map clutter: round bale, culvert pipe (2) | flat | flat | 0 |
| Tunnel pieces: mouth and vent, each also collapsed, spoil heap (5) | flat | flat | 0 |
| Rocks: boulder, rock, slab (9) | flat | flat, with a shader detail layer | 0 → 0 |
| Trees: olive, oak, willow, cedar, desert tree (16) | flat | no change | 0 |
| Bushes and ground plants: bush, shrub, grass, wet grass, reed, sand tuft (18) | flat | no change | 0 |
| Ditch (1 and its far copy) | textured, 2048 px | no change | 21.3 |
| Valley backdrop (`ein_qasab_3`, `jebel_matar`, `wadi_halam_4`) | textured, 2048 px | no change | 21.3 |
| Structures (16 textured, 16 flat) | flat: gates, wire, berm, barriers, walls, sandbags, field works | no change | not counted; the building class has its own budget |

- **Reshaped clutter:** barrier 101 → 400 triangles, dish 154 → 500, tank 220 → 695, tyre pile 260 → 775, car 353 → 1,100. All seven kinds together stay one batch, at most 150 pieces a map.
- **Draw calls:** neither waiting change adds one.
- **Frame time:** PR 2663 reads +0.0 / +0.7 / +0.1 ms on high (`beit_sahwan_outskirts` / `umm_zeitoun_4` / `wadi_halam_basin`, Metal). I found no figure posted for the reshaped clutter.
- **Memory room:** the last figure I have is 882 of 1,015 MiB on the heaviest mission (29 Nov). It was not measured again.

## Decided

- **5 Dec:** props take M1, rocks take M2, no M3 (GH-1998, `README.md` here). The same day, on GH-2049: raise props, trees and rocks to the vehicles' fidelity.
- **7 and 8 Dec:** real meshes accepted for five props, four rocks, the olive and the terebinth (GH-2049; sources in `art/src/terrain/real/`).
- **23 and 24 Dec:** the reshaped, textured clutter, approved from in-game pictures (GH-2648).

## Waiting to land

- **GH-2648**, textured clutter (also inside `claude/gh3104-props-on-walls`).
- **PR 2663**, rock detail: open since 17 Dec, **conflicts with dev**, and held for the lead's wording.

## Still open

1. **Real trees.** The olive (5,858 triangles) and terebinth (8,660) are finished but not shipped, and both are over the 3,000 target. I found no ticket that ships them.
2. **Real rocks.** Boulder, basalt rock, limestone rock and slab are also finished and not shipped. PR 2663 details today's rocks instead. **For the lead:** do the real meshes still replace them later?
3. **Bushes and ground plants.** No decision names them.
4. **Leftover clutter.** Bale, culvert and tunnel pieces stay flat beside textured neighbours.
5. **Two barriers.** The scattered Jersey barrier becomes textured; the one the player builds as a field work stays flat.

## Recommendation

Close GH-1401 once GH-2648 and PR 2663 are on dev, after cutting three small tickets: (a) ship the two trees, (b) real rocks, only if the lead says yes, (c) bale, culvert, tunnel pieces and the built barrier. Leave bushes and plants flat unless the lead asks.
