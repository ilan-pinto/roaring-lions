# The Market Town read again for fairness (GH-3192, 28 Dec 2026)

**Report only.** Nothing here opens or changes a map, a rules file or a tuning value. It re-reads the staged
`market_town` (part of GH-974) with the cells and bars of the November reading (GH-1806, posted on GH-974), with The Long
Crest as the control.

## Verdict

| Bar | Town, November | Town, now | Long Crest (control), now, same seeds |
|---|---|---|---|
| KDF mirror (leading side at most 60%) | pass, east 54.7% | **pass**, east 51.6% (54.6% over four reads, 768) | pass, west 50.5% (east 51.8% over four reads) |
| Formations, both ends and one end (S4 gate) | **fail**, 2 TRIP | **pass**, 3 of 3, 0 TRIP | pass, 3 of 3, 0 TRIP |
| Lane pair, ring corners (seat gap at most 10) | **fail**, +19.8 | **pass**, +2.3 | no such pair |
| Lane pair, street mouths | pass | **pass**, +1.8 | no such pair |
| Lane pair, villages, armour right | pass, -6.2 | **pass**, -3.1 | no such pair |
| Lane pair, villages, armour left | **fail**, +32.0 | **on the bar**: +10.4 | its notch pair, armour left: **-13.3** |
| Seat shifts, KDF (report only) | all 8 inside 60/40 | all 8 inside 60/40 | all 8 inside |
| Seat shifts, Sarim (report only, never fitted) | 3 of 8 outside | 4 of 8 outside, worst 12.5% west | all 8 inside |

**The village cell reads no worse than the control does on the same seeds.** Both lane cells, on the same basis:

| Armour left, seat gap | Seed sets 152000 and 153000 (384) | With 154000 (576) |
|---|---|---|
| Town, villages | +10.4 | +9.5 (third set added after seeing the result) |
| Long Crest, notches | -13.3 | -8.3 (third set planned, as in November) |

So on two sets both miss the 10 point bar, the control by more, and on three both come inside. The control is
November's Long Crest file, so this says nothing about the lanes of the map shipped today.

## Read this before comparing the columns

**The control moved.** The Long Crest is the same map file in both readings, and it did not read the same:

- its armour-left lane shares went from 67.2 / 72.4 to 50.5 / 58.9, and armour right from 36.5 / 31.8 to 55.0 / 52.4;
- its Sarim seat shifts went from 4 of 8 outside 60/40 to none;
- its mirror and formation verdicts did not change.

So a month of sim changes moved both maps. **The difference between the columns is not the GH-1807 fix alone**: it also
holds the assembly start layout (GH-1360 S4, 30 Nov, which changes how both probes begin), epoch 11 and everything else
since 25 November. The new column stands on its own against the bars. It does not measure what any one change did.

## KDF and Sarim mirrors (192 seeds)

West wins / east wins, and the leading share.

| Cell | November | Now |
|---|---|---|
| Town, KDF v KDF | 87 / 105, east 54.7% | 92 / 99 / 1 draw, east 51.6% |
| Town, Sarim v Sarim (report) | 90 / 102, east 53.1% | 100 / 92, west 52.1% |
| Long Crest, KDF v KDF | 91 / 101, east 52.6% | 97 / 95, west 50.5% |
| Long Crest, Sarim v Sarim (report) | 93 / 99, east 51.6% | 88 / 104, east 54.2% |

The table holds the planned set (150000). There are four unshifted KDF v KDF reads on each map (that set, the two S4
bases and the unshifted seat-shift run), 768 games:

- **Town:** west 348, east 419, 1 draw: **east 54.6%**, the same lean as November. One set (151192) reads east 59.4%.
- **Long Crest:** west 370, east 398: east 51.8%.

## Formations (S4 gate, KDF v KDF)

Share of the leading end (both ends formed) or of the formed end (one end), against the same end's share with no
formation on the same seeds. Bars: 55 for both ends, 60 for one end, on set A; 60 and 65 pooled.

| Arm | November | Now, set A (192) | Now, set B (192) | Now, A and B (384) |
|---|---|---|---|---|
| Town, both ends | 52.6 (base 55.7) | east 51.6 (52.1) | west **58.3** (40.6) | west 53.4 (44.3) |
| Town, west end formed | **68.5 (51.3), 384: TRIP** | 50.0 (47.9) | 50.0 (40.6) | 50.0 (44.3) |
| Town, east end formed | **66.9 (48.7), 384: TRIP** | 52.6 (52.1) | 60.9 (59.4) | 56.8 (55.7) |
| Long Crest, both ends | 51.0 (53.1) | east 50.5 (50.5) | east 50.5 (53.1) | east 50.5 (51.8) |
| Long Crest, west end formed | 56.3 (53.1) | 43.8 (49.5) | 49.5 (46.9) | 46.6 (48.2) |
| Long Crest, east end formed | 51.0 (46.9) | 50.5 (50.5) | 46.4 (53.1) | 48.4 (51.8) |

Every arm passed on set A, so the gate asks for no set B; B was played anyway to match November's pooled town figures.
Every pooled figure is under its bar. The end that marches formed no longer wins two games in three.

**Watch: the town with both ends formed, set B.** It reads 58.3% west where the same seeds read 40.6% with no formation
(69 seeds flip toward the west, 35 away, p 0.0011). Set A shows nothing (46 / 47), and pooled it is 116 / 81 (p 0.015).
The gate's PASS is right by its rule, because set A decides; had set B been played first it would have asked for a rerun
and passed on the pooled 53.4%. So formations still move this cell on some seeds.

## Lane probe (seat gap, bar 10 points)

Markers at November's tiles: villages (15,14) / (80,81), ring corners (24,24) / (71,71), street mouths (28,47) / (67,48),
Long Crest notches as authored. Each cell is the splitter's win share, west seat / east seat, then west minus east.

| Pair, armour side | November | Now | Now, single seed sets |
|---|---|---|---|
| Villages, left | 76.8 / 44.8, **+32.0** | 60.2 / 49.7, **+10.4** | +10.4, +10.4 |
| Villages, right | 39.6 / 45.8, -6.2 | 69.8 / 72.9, -3.1 | -3.1, -3.1 |
| Ring corners, left | 58.1 / 38.3, **+19.8** | 64.1 / 61.7, +2.3 | +0.5, +4.2 |
| Ring corners, right | 38.8 / 40.4, -1.6 | 69.3 / 68.0, +1.3 | +0.5, +2.1 |
| Street mouths, left | 82.8 / 82.6, +0.3 | 63.3 / 61.5, +1.8 | +5.2, -1.6 |
| Street mouths, right | 56.6 / 62.8, -6.2 | 33.6 / 29.9, +3.6 | +3.1, +4.2 |
| Long Crest notch, left (576) | 67.2 / 72.4, -5.2 | 50.5 / 58.9, -8.3 | -14.6, -12.0, +1.6 |
| Long Crest notch, right (576) | 36.5 / 31.8, +4.6 | 55.0 / 52.4, +2.6 | +2.1, +4.7, +1.0 |

Town pairs are 384 seeds a cell. November gave the street mouths per seed set only; they are pooled here.

### The village pair, armour left: on the bar

+10.4 on the two planned sets (z 2.9) is 0.4 points over, far less than the standard error of a gap at this size (about
3.6). Extra reads were run after seeing it, and are reported apart from the planned figure:

| Village pair, armour left | Seed sets | Gap |
|---|---|---|
| Planned (the verdict) | 2, 384 a cell | +10.4 |
| Planned and a third set | 3, 576 a cell | +9.5 (the third alone +7.8) |
| Spawn order swapped, same three seed ranges | 3, 576 a cell | +13.0 (+14.1, +17.7, +7.3) |
| All six reads (three seed ranges, each in both spawn orders, so not six independent sets) | 1,152 a cell | +11.3 |

So there is a west lean of about 10 to 11 points on this one cell. **It does not come from which side is spawned
first**: swapping the spawn order leaves it with the west seat. It does not come from a drawn difference either, since
the map's rows and elevation are exactly half-turn symmetric (0 mismatched tiles).

## What still fails, and what each fix would change on the map

One town cell is over on the planned sets: the village pair with armour left. The control's notch pair is further over on
the same two sets, so on this evidence alone there is no case for redrawing the town. None of the changes below was
applied or measured.

| Option | Change on the map | What is known |
|---|---|---|
| Leave it | Nothing | The cell sits on the bar; a third set brings the pooled figure just inside. The lead's call. |
| Measure first (advised before any redraw) | Nothing shipped: a scratch copy with every structure in the two village and two well zones removed (76 tiles) | November ran this and the gap barely moved, but that was before GH-1807 was fixed, so it says nothing about today's lean. If the gap stays near 10 with them gone, no redraw of the villages will move it. |
| Rock gate on the ring road beside each village | A 3x3 block of `^` at each, half-turn copies, 18 tiles | November's suggestion, untested, offered then without much expectation. |

- **Formations: nothing fails, so no change is proposed.** November's levers (fewer closed yards, a wider street, or
  closing formations on this map) answered a fault the gate no longer reads. The set B shift above is the thing to watch.
- **Sarim seat shifts** are report-only and not a bar, but the town is fragile for that pairing: the shipped seats read
  45.8% west, one tile north (0,-1) 14.6%, one tile west (-1,0) 12.5%, one tile east (1,0) 76.6%. It would matter if a
  Sarim mirror were ever offered. No cause was looked for.
- **Frame cost and memory are not read here.** November read both over their bars (M4 on GH-974); that waits for the
  lighter building twins (GH-3043) and still stands between this map and opening.

## Seat shifts (west share of 192; seat 0 moved, seat 1 moved by its half-turn)

| Shift | Town KDF, Nov / now | Town Sarim, Nov / now | Crest KDF, Nov / now | Crest Sarim, Nov / now |
|---|---|---|---|---|
| none | 50.5 / 44.8 | 53.6 / 45.8 | 46.9 / 45.8 | 45.8 / 48.4 |
| (-1,-1) | 52.1 / 44.8 | 37.5 / 46.4 | 47.4 / 47.9 | 43.2 / 52.1 |
| (0,-1) | 57.8 / 49.5 | 47.4 / 14.6 | 51.0 / 53.1 | 64.1 / 50.5 |
| (1,-1) | 55.7 / 47.9 | 53.6 / 44.3 | 45.3 / 53.1 | 53.6 / 53.1 |
| (-1,0) | 57.3 / 49.5 | 51.0 / 12.5 | 46.9 / 54.7 | 52.6 / 55.2 |
| (1,0) | 52.6 / 51.0 | 58.9 / 76.6 | 45.3 / 48.4 | 55.7 / 48.4 |
| (-1,1) | 44.3 / 55.7 | 48.4 / 50.0 | 49.0 / 55.2 | 39.1 / 51.6 |
| (0,1) | 49.5 / 46.9 | 62.0 / 33.3 | 55.2 / 45.8 | 38.0 / 55.7 |
| (1,1) | 57.8 / 51.6 | 63.0 / 55.2 | 52.1 / 43.8 | 33.3 / 47.4 |

## Conditions

- **Tree.** `origin/dev` at d59526ded (epoch 11 in), in a scratch copy outside the repository. Headless, no browser.
- **Files.** `market_town` map `bb14cc81d049`, rules `18d9624b0d14`: November's bytes. The control is November's Long
  Crest, map `5e267ed8f39d`, rules `ff29271cfbc9`. The Long Crest shipped today is another file (`5abc8184f563`, 264
  tiles differ) and was **not** read.
- **Registered in the scratch copy only:** `market_town` in `@lions/data`'s maps and `versusRules`, `VERSUS_FAIR_MAPS`,
  `MAP_CAP_MINUTES` (35) and `MIRROR_RULES_MAPS`; the six lane markers in the map copy (the mirror probe prints the same
  table with and without them). Cap 2100 s, the room seat table, `PROBE_BUILD` set since the copy has no git folder.
- **Seeds** (`--seed-from` values, none used by an earlier reading found in the repository or on the issues):
  mirrors 150000-150191; S4 A 151000-151191, B 151192-151383; lanes 152000-152191 and 153000-153191; third Long Crest and
  village sets 154000-154191; seat shifts 155000-155191. Smoke runs, in no table: 156000-156047 (the control at 48 seeds,
  east 54.2%) and 219000-219007.
- **Runs.** 69 cells, all exit 0. All 56 versus-probe runs passed their self-check (the lane probe has none).
- **Commands.** `versus-probe.ts --maps=<id> --arr=kdf/kdf --seeds=192 --cap=2100 --seed-from=<n>` with
  `--formation=attack`, `--formation-end=friendly|hostile` and `--per-seed=<file>`, judged by `s4-gate.ts`;
  `lane-probe.ts --maps=<id> --lanes=<a>,<b> --seeds=192 --cap=2100 --seed-from=<n>`, with `--spawn-order=swapped` for the
  swapped reads. The seat shifts moved the `versus_0` marker by the offset and `versus_1` by its opposite, in memory,
  then ran the versus probe; the (0,0) offset reproduces the unshifted output.
- **Not run, as not in this reading's cells:** the 48-seed town screen, faction cells, the saddle instrument,
  `commander:probe`, `wall-fall` and `net:budget`.
