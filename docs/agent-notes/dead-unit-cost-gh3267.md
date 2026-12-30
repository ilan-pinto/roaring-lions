# What dead units cost the sim, late in a mission (GH-3267)

Report only: nothing under `packages/sim` changed.

## Answer

**Leave it.** A dead row does cost time, and at the end of the five missions with the most dead units it is 23% to 35%
of the tick. The tick itself is 11 to 31 µs there, so the dead cost 4 to 8 µs of a 50,000 µs budget. On a constructed
field with 150 living, 150 dead add about 120 µs a tick (0.24% of the budget) and 300 dead about 230 µs (0.46%).

If a slice is ever wanted: give `selectTarget` (59% of what the dead add) and `stepDetection` (12%) a list of the living
rows instead of a walk to the lifetime count. It can save at most the shares below. Its proof would be equal state hashes
on every tick: determinism, the snapshot witnesses, and a world with deaths in it.

## How it was measured

- Tool: `tools/src/backtest/dead-cost.ts` (`validate`, `run`, `report`), helpers in `dead-slots.ts`.
- Counts: each mission's first winning playtest run at seed 424242, sampled once a minute and at the end.
- Time: the five missions with the most dead at the end. From that end state the bare sim (no mission runtime) runs 500
  warm ticks, then 4000 timed ticks.
- A dead unit cannot be removed from a live world without renumbering every unit, so the cost is measured the other way:
  the same world with more dead rows (`padDead`). The living are identical in every padding (compared unit by unit).
  "Without the dead" is today's time less the cost per row times the dead. It is derived, not run; half and full padding
  give about the same cost per row, so it is close to linear.
- The method against a world where the dead can really be left out is the first table: padded rows cost what real dead
  rows cost, within about 1%.
- Conditions: Apple M3 Pro, 12 cores, Node 25.9.0, 28 Dec 2026. Three runs a case, three processes at once, not niced,
  load 2.6 to 5.0. One other node process held one core throughout, possibly another builder's test run.
- The counter was seen failing: four one-line mutations of `dead-slots.ts` (the dead counted as alive, the padding not
  taken off, later rows unread, side and type left behind) each turn `dead-slots.test.ts` red.
- Limits: scripted winning plans, not people's play, so a person's dead counts will differ. One seed. Sim time only:
  nothing here measures drawing wrecks.

## The method against a world with known deaths

load 2.6; 2000 ticks, three runs a case
| Case | µs a tick | Alive after | Living as in "left out" |
|---|---|---|---|
| left out: 150 living, no dead | 220.4 (219.0 to 226.2) | 150 | yes |
| 150 real dead, after the living | 341.6 (333.7 to 343.8) | 150 | yes |
| 150 padded rows | 338.2 (335.6 to 346.0) | 150 | yes |
| 150 real dead, mixed among the living | 335.6 (335.0 to 345.3) | 150 | ids differ |
| 300 real dead, after the living | 450.3 (450.3 to 452.2) | 150 | yes |
| 300 padded rows | 445.2 (445.2 to 451.1) | 150 | yes |

runs 3 a padding; cores 12; load at each run's end 2.9 to 5.0; every unit the same across all paddings; spawned during the window: beit_sahwan_breach 4, ein_qasab_3_buildup 0, wadi_halam_2_laager 0, umm_zeitoun_4_clearance 0, jurf_nadi_2_foothold 3

## Units spawned / alive, at each minute and at the end

| Mission | Each minute | End | Dead at end | Minutes |
|---|---|---|---|---|
| beit_sahwan_breach | 40/35 48/34 55/34 66/35 71/25 | 71/25 | 46 | 5.0 |
| beit_sahwan_1_recon |  | 26/26 | 0 | 0.5 |
| beit_sahwan_2_foothold | 19/19 22/17 28/20 30/18 34/18 | 34/18 | 16 | 5.6 |
| beit_sahwan_3_clearance | 34/25 | 36/23 | 13 | 1.7 |
| wadi_halam_1_fords | 18/11 20/8 22/9 26/10 | 28/8 | 20 | 4.9 |
| wadi_halam_2_laager | 13/11 20/12 28/17 38/17 43/13 51/15 54/13 | 54/11 | 43 | 7.4 |
| wadi_halam_3_counterraid | 21/13 21/11 27/14 30/13 31/11 | 32/11 | 21 | 5.6 |
| wadi_halam_4_village | 22/17 22/17 23/18 | 23/16 | 7 | 3.9 |
| wadi_halam_5_depot | 21/13 31/14 35/8 38/7 42/9 | 43/8 | 35 | 6.0 |
| ein_qasab_1_recon | 19/18 | 19/14 | 5 | 1.3 |
| ein_qasab_2_foothold | 18/18 20/14 26/15 31/14 33/12 33/12 | 33/12 | 21 | 6.8 |
| ein_qasab_3_buildup | 32/27 39/20 46/16 52/16 56/15 59/16 | 59/16 | 43 | 6.3 |
| qasr_liwan_1_recon | 19/17 | 19/16 | 3 | 1.2 |
| qasr_liwan_2_foothold | 42/28 45/22 51/25 56/23 57/20 | 57/20 | 37 | 5.0 |
| qasr_liwan_3_buildup | 26/26 26/22 27/23 33/29 47/32 52/28 | 52/27 | 25 | 6.1 |
| qasr_liwan_4_clearance | 32/27 32/22 35/24 40/21 | 40/20 | 20 | 4.1 |
| qasr_liwan_5_subterranean | 24/23 25/24 29/22 32/16 33/14 | 33/14 | 19 | 6.0 |
| bir_tarsha_1_recon | 22/17 | 22/16 | 6 | 1.1 |
| bir_tarsha_2_foothold | 22/15 25/16 36/20 36/14 47/17 48/12 49/12 49/11 49/11 | 49/11 | 38 | 9.1 |
| bir_tarsha_3_clearance | 20/17 25/17 27/12 27/11 | 28/11 | 17 | 4.1 |
| bir_tarsha_4_clearance | 37/30 39/24 42/23 | 42/21 | 21 | 3.4 |
| bir_tarsha_5_subterranean | 22/16 | 22/12 | 10 | 1.7 |
| jurf_nadi_1_recon | 48/41 49/29 | 51/30 | 21 | 2.7 |
| jurf_nadi_2_foothold | 43/41 46/40 53/29 56/25 58/23 | 62/23 | 39 | 5.8 |
| jurf_nadi_3_clearance | 23/19 25/19 28/17 30/16 | 35/15 | 20 | 4.9 |
| jurf_nadi_4_subterranean | 33/27 39/24 48/22 | 50/18 | 32 | 3.4 |
| mina_sahil_1_buildup | 34/27 37/21 41/22 45/20 | 47/21 | 26 | 4.7 |
| mina_sahil_2_clearance | 57/44 59/32 | 63/33 | 30 | 2.5 |
| mina_sahil_3_clearance | 36/35 39/26 49/29 56/26 | 56/26 | 30 | 4.0 |
| mina_sahil_4_clearance | 23/20 23/20 28/25 42/21 43/14 | 44/12 | 32 | 5.5 |
| beit_sahwan_4_subterranean | 43/32 51/27 | 61/25 | 36 | 2.8 |
| khan_rafid_1_recon |  | 23/18 | 5 | 0.6 |
| khan_rafid_2_foothold | 34/25 37/20 40/20 44/20 | 45/19 | 26 | 4.4 |
| khan_rafid_3_clearance |  | 37/25 | 12 | 1.0 |
| khan_rafid_4_clearance | 18/17 19/14 | 22/13 | 9 | 2.4 |
| deir_amun_1_recon |  | 23/20 | 3 | 0.9 |
| deir_amun_2_foothold | 29/24 40/29 44/22 47/23 48/20 51/23 | 52/24 | 28 | 6.4 |
| deir_amun_3_subterranean | 50/31 | 50/23 | 27 | 1.5 |
| tel_marum_1_recon | 18/15 | 18/15 | 3 | 1.1 |
| tel_marum_2_foothold | 23/20 28/16 36/18 39/13 | 39/13 | 26 | 4.2 |
| tel_marum_3_clearance | 32/28 41/22 | 41/14 | 27 | 2.4 |
| qarn_hadid_1_recon | 21/16 | 21/14 | 7 | 1.3 |
| qarn_hadid_2_foothold | 24/22 32/24 35/18 | 37/19 | 18 | 3.5 |
| qarn_hadid_3_clearance | 30/28 39/30 51/25 | 51/19 | 32 | 3.3 |
| umm_zeitoun_1_recon | 20/18 20/18 21/18 | 23/17 | 6 | 3.3 |
| umm_zeitoun_2_buildup | 19/15 23/18 25/17 28/18 | 28/16 | 12 | 4.5 |
| umm_zeitoun_3_clearance | 47/30 | 48/28 | 20 | 1.2 |
| umm_zeitoun_4_clearance | 36/31 42/29 50/25 52/19 61/22 | 62/20 | 42 | 5.4 |

## Time per tick at the end of the five with the most dead (µs, median of runs, lowest to highest)

| Mission | Dead | Alive over the window | As it is | Padded half (rows) | Padded full (rows) | Per dead row, ns: half / full | Dead cost, µs | Without the dead, µs | Share |
|---|---|---|---|---|---|---|---|---|---|
| beit_sahwan_breach | 47 | 24 to 21 | 30.9 (30.6 to 31.0) | 43.6 (43.3 to 43.9) (76) | 56.5 (55.2 to 56.7) (153) | 166.8 / 167.1 | 7.9 | 23.0 | 25.4% |
| ein_qasab_3_buildup | 45 | 14 to 14 | 11.3 (11.1 to 11.7) | 18.7 (18.5 to 19.3) (82) | 26.0 (26.0 to 27.1) (165) | 89.5 / 89.0 | 4.0 | 7.3 | 35.3% |
| wadi_halam_2_laager | 43 | 11 to 11 | 13.8 (13.6 to 13.9) | 22.8 (22.8 to 23.2) (85) | 31.9 (31.4 to 33.1) (170) | 106.2 / 106.4 | 4.6 | 9.2 | 33.1% |
| umm_zeitoun_4_clearance | 50 | 15 to 12 | 19.5 (19.4 to 19.9) | 28.6 (28.5 to 28.7) (79) | 38.2 (37.8 to 38.4) (159) | 114.7 / 117.4 | 5.9 | 13.7 | 30.0% |
| jurf_nadi_2_foothold | 39 | 23 to 23 | 23.5 (23.3 to 23.8) | 35.3 (35.1 to 35.3) (81) | 45.6 (45.4 to 46.4) (162) | 146.2 / 136.8 | 5.3 | 18.1 | 22.7% |

## Where the padded rows are paid for (profile, self time, summed over the five)

| Step | Added by the padding, µs | Share of what was added | Its time as it is, µs |
|---|---|---|---|
| selectTarget | 57.8 | 59.3% | 28.4 |
| stepDetection | 11.9 | 12.3% | 20.7 |
| stepCombat | 5.1 | 5.2% | 23.5 |
| stepMovement | 2.8 | 2.9% | 2.1 |
| stepDemolition | 1.8 | 1.9% | 4.0 |
| stepSweep | 1.8 | 1.8% | 0.7 |
| stepBrace | 1.8 | 1.8% | 1.0 |
| stepGarrison | 1.7 | 1.8% | 0.7 |
