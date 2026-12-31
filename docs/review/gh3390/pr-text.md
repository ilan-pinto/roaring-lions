## Summary

The other nine maps of the coastal plain stand on the sandy ground the lead approved for Beit Sahwan and Mina Sahil. Each town has its own mix, in its map file alone. No map id is in the code. This waits for the lead's yes on the sheet.

- **Khan Rafid I to IV:** pale sand, grey dust round the houses.
- **Marj Perimeter:** open red-brown fields.
- **Deir Amun I to III:** the wadi's worn banks with the round outline Tel Marum has. The rock tops are two steps darker than the coast's own, so ground nobody can walk on does not read as sand.
- **The training ground:** the calmest mix, because new players learn to see units there. It is the last commit and can be left out by itself.
- **Rock turned away from the sun:** in the darker stone of Deir Amun those sides came out nearly black (lightness 5 of 100 on III, against 24 today). They take a lighter brown now, `dust.0` by day and `dust.3` at dawn and dusk, and read 17 and 20 on III under a top of 47. Only maps with `rock_step` get it. The light is not changed.
- **The edge of a worn bank's sandy floor** is drawn as sand. In the bank's dark stone it showed as thin dotted lines on open sand beside the banks of all three Deir Amun maps. Only `cliffs: "worn"` is touched, which only those maps have.
- No tile, cover, height or path changes: each of the nine map files differs from `dev` in its `land` block alone.

Closes GH-3390

**Risk class:** R2 render (and R3: one `land` block in each of nine maps)

## The picture and the numbers

`docs/review/gh3390/gh3390-sheet.jpg` on `claude/gh3390-coast-pictures`: today beside new for each map. `gh3390-deir-amun-rock-sides.jpg` shows the dark rock sides today, before the fix and now, and `gh3390-deir-amun-lines.jpg` the dotted lines. `photos.md` lists the seven reference photos, as links only, and where the game departs from them.

M3 Pro, Metal, High. "Today" is the same build with the maps' `land` blocks taken out.

**Frame time** (2880x1800, 8 paired rounds, today to new, in ms; the limit is +0.85) **and the most graphics memory each map's mission reached** (1400x900; the limit is 1,015 MiB):

| Map | Play zoom | Closer | Far out | MiB |
|---|---|---|---|---|
| Khan Rafid I | 17.00 to 16.67 (-0.31) | 14.91 to 14.58 (-0.35) | 14.35 to 13.85 (-0.51) | 664 |
| Khan Rafid II | 17.20 to 16.54 (-0.66) | 15.85 to 15.19 (-0.67) | 14.60 to 14.00 (-0.60) | 690 |
| Khan Rafid III | 17.41 to 17.06 (-0.31) | 16.14 to 15.80 (-0.34) | 15.20 to 14.80 (-0.40) | 691 |
| Khan Rafid IV | 16.19 to 15.77 (-0.39) | 15.89 to 15.58 (-0.27) | 14.15 to 13.85 (-0.30) | 597 |
| Marj Perimeter | 16.46 to 16.15 (-0.34) | 15.13 to 14.85 (-0.25) | 13.55 to 13.24 (-0.32) | 593 |
| Deir Amun I | 15.57 to 14.90 (-0.67) | 14.69 to 14.56 (-0.10) | 14.65 to 13.86 (-0.79) | 520 |
| Deir Amun II | 15.27 to 14.90 (-0.35) | 15.60 to 15.02 (-0.61) | 14.40 to 13.85 (-0.55) | 658 |
| Deir Amun III | 16.56 to 16.08 (-0.49) | 14.66 to 14.34 (-0.31) | 14.04 to 13.63 (-0.40) | 503 |
| Training ground | 15.93 to 15.72 (-0.20) | 13.61 to 13.28 (-0.34) | 13.05 to 12.71 (-0.33) | 478 |

The number in brackets is the median of the paired differences. Deir Amun was measured on `6b3bc28bb`; the change of a small edge from stone to sand came after it and moves no triangle (48, 54 and 154 of them change colour). The other six were measured before both rock changes, which leave their ground the same to the byte.

**How far units stand out from the ground** (lightness gap, today to new):

| Map | Lavi | KDF squad | Sarim squad |
|---|---|---|---|
| Khan Rafid I | 32.7 to 34.4 | 34.7 to 35.0 | 23.2 to 23.0 |
| Khan Rafid II | 41.1 to 39.6 | 47.2 to 45.4 | 39.2 to 42.1 |
| Khan Rafid III | 18.8 to 17.2 | 20.5 to 21.7 | 14.0 to 14.4 |
| Khan Rafid IV | 18.9 to 21.9 | 19.3 to 21.8 | 3.2 to 4.9 |
| Marj Perimeter | 32.2 to 28.5 | 36.2 to 30.1 | 30.4 to 34.7 |
| Deir Amun I | 34.4 to 33.0 | 38.4 to 41.5 | 26.1 to 30.0 |
| Deir Amun II | 18.6 to 19.0 | 15.7 to 16.1 | 11.2 to 10.8 |
| Deir Amun III | 48.4 to 48.4 | 62.5 to 58.8 | 38.5 to 40.3 |
| Training ground | 41.7 to 41.8 | 54.0 to 57.7 | 38.1 to 39.6 |

Known limits:

- On Marj Perimeter the Lavi and the KDF squad stood on plain sand and now stand on red soil. With red ground under it in both pictures the Lavi goes from 16.9 to 21.5.
- On Khan Rafid II and III some units beside the houses stand in grey dust and lose up to 2. On Deir Amun III the KDF squad stands on soil and loses 3.7, from a gap of 62.5.
- Tel Marum, on `dev` today, shows the same kind of edge near tile (18, 16), faintly, along a hollow with a dark earth floor. It is not changed here.
- On Deir Amun II the one-tile spur of rock at tile (14, 6) keeps a pointed end; there is no room for the round outline to turn.
- The date palm, citrus and prickly-pear hedge are missing. They are named, not built.

## Gates run locally

On `edad6db54` unless said:

- [x] `pnpm lint` and `pnpm typecheck`
- [x] the colocated tests of every touched file
- [x] the whole `packages/app` suite in four parts, 11,300 tests, on `72c4229ee`: 11,297 passed, and the 3 records of the Deir Amun maps in `terrain-defaults` were out of date. They are recorded again in the commit that changes those maps; nothing else differs between that commit and the head, and the file passes
- [x] `pnpm validate:data`
- `pnpm test:determinism` was not run: nothing under `packages/sim/` changes.

## Domain skills consulted

- levant-terrain: the southern coastal plain, pale sand, red-brown hamra soil and low, buff, wind-worn kurkar banks, checked against seven reference photos.
- rts-art-direction: units must read first at play zoom, so the dust stays at 0.7 or under and the training ground is the calmest.

## Falsification

Each new check was seen red on a one-line change:

- the tone for shaded rock given to every map: 2 red
- no tone on the rock at the map's border, the tone laid on another stone, or on the rock's top: 3, 3 and 4 red
- the sun turned round: 7 red
- the tone fading too slowly (a pale patch) or too fast (a dark band): red both times
- the edge of the sandy floor back in stone: red on all three maps; the riser on its other side: red on II and III
- one map's soil changed, or worn banks turned back to cut blocks: 2 red; Deir Amun I without the round outline: 4 red

Outside the tests, the ground of all 59 shipped maps was built with each of the two rock changes and without, in three settings each. Both times only nine of the 177 results differ, those of the three Deir Amun maps.

## Release notes

No entry is in this PR yet: the line waits for the lead. Proposed: "Khan Rafid, Marj Perimeter, Deir Amun and the training ground now stand on the sandy ground of the coastal plain."

## Art and AI disclosure

None: no new model, texture or sound. Reference photos were looked at, and none is in the repository.

## Test plan

- [ ] CI
- [ ] The gated picture `open-ground` is taken on the training ground. It moves with the last commit and needs a new one from CI, after a look. By my own reading every layer check on it stays above its floor.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
