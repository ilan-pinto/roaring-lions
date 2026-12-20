# The probe's points aim was a tile off its mirror image (GH-2778, 20 Dec 2026)

GH-2765 read the offered `points` room on Milh Flats (large) at west 68.2%. GH-2773 (`milh-points-bisect-gh2773.md`, PR 2775)
bisected the move to 9b5702152 (PR 1893, the assembly start layout) and found that play from a mirrored start was not mirrored.
This note finds why, and fixes it.

**The asymmetry was in the probe, not the sim or the room.** `pointsOrder` sent each group to a zone's exact centre
(`centreOf`, `r[0] + r[2] / 2`). Every points zone on Milh Flats (large) and Rujm Sawda is an even number of tiles across, so that
centre is a tile EDGE, and the sim's goal is the tile above it (`fx.toInt` in `applyMove`). West aimed at the tells' centres 22.0 and
48.0 and went to tiles 22 and 48; east aimed at 74.0 and 48.0 and went to 74 and 48. A half turn carries tile t to 95 - t, so 22's
image is 73, not 74, and 48's is 47. Every group of one seat went a tile off the image of the other's. It is the bug GH-976 fixed
in the rally tile (`rallyAxis`). The old symmetry test compared POINTS (96 - x), where a tile edge is its own image, so it could
never see it.

The probe now aims at the CENTRE of a zone's middle tile, and of an even span's two middle tiles the one nearer the seat
(`zoneAim`, `middleTile`). The test compares the TILES the two seats are sent to on four maps, and requires a tile-centre aim.

**The readings**, `points`, active seats, 192 seeds each, west's share:

| `milh_flats_l` | Old aim | Fixed aim |
|---|---|---|
| n 0..191 | 69.3% (dev 89584730d) | 45.8% |
| n 4000..4191 | 67.7% (dev 89584730d) | 46.9% |
| n 9000..9191, never read before | **75.0%** | **49.0%** |
| GH-2765 set A, n 27650.. | 66.7% | 48.4% |
| GH-2765 set B, n 27200.. | 69.8% | 45.3% |

- **Controls.** The OTHER middle tile (farther from the seat), which a half turn also carries correctly, reads 51.0% (n 0..) and
  49.0% (n 9000..). With the seats swapped (`versusSpawns`), the fixed aim reads 45.3% and 53.6%; the old aim at n 9000.. 50.5%.
  So any aim that maps onto its image is in band, and the one that does not is out.
- **Residual.** Pooled over the five fixed ranges, west is 452 of 960, 47.1% (z about -1.8): inside the band, not shown to be
  zero. Sim order effects (the formation walk's fixed N, E, S, W order; the group's integer centroid) remain candidates for it.
  No sim change was needed to bring the room in.
- **Why PR 1893 mattered (GH-2773).** Its assembly start moved both forces onto axis fronts, from where the tile of difference decided which
  zones each seat reached first. At the parent the same tile was there and happened to cost nothing.

**Every other points room the probe reads moved too**, n 27650..27841, west's share (old aim on dev b9d8703d8, then fixed):

| Map | Old aim | Fixed aim |
|---|---|---|
| `rujm_sawda` (offered) | 56.8% (GH-2765 A) | 54.2%; set B 45.8%; pooled 50.0% |
| `milh_flats` | **68.8%, outside** | 40.6% (east 59.4%), inside |
| `beit_sahwan_outskirts` | **65.6%, outside** | 40.1% (east 59.9%), inside, at the edge |
| `wadi_tarfan` | 48.4% | 55.7% |
| `wadi_tarfan_l` | 49.0% | 49.5% |
| `tel_marum` | 52.1% (goal share LOW) | 46.9% (goal share LOW) |

**The staged redos** (map, rules and mode file copied over `data/` in a scratch tree), n 0..191 and n 9000..9191:

| Staged redo | Old aim | Fixed aim |
|---|---|---|
| `milh_flats_l_redo` (farms and fords) | 53.6%, 57.3% | 47.9%, 51.0% |
| `rujm_sawda_redo` | 55.2%, 54.7% | 53.6%, 44.8% |

**So the 25 Nov to 20 Dec drift was the probe's.** Every `points` reading that GH-2765 and the 25 Nov note recorded was taken with
the old aim; those notes now carry the fixed readings. The lead keeps the Milh points room open (GH-2777, closed).

**Run conditions.** From `tools/`, headless, no browser, self-check passed on every run:
`tsx src/backtest/versus-probe.ts --maps=<map> --mode=points --seeds=192 --seed-from=<n>`. Old-aim readings are dev b9d8703d8, except
n 0.. and n 4000.. (dev 89584730d, GH-2773) and GH-2765's sets. The controls (the farther tile, the seat swap, the old aim on the
fixed branch) were scratch edits behind environment switches, removed before the commit.

**The test.** Two checks, each red on the old aim (all nine cases, run before the commit): the two seats' aims are image TILES of
each other, on four maps; and with the seats swapped (the same sides on the other seats, through `endsBySide`), each side is sent to
the image tiles of its own orders. A literal table pins `middleTile` and `zoneAim`.
