# How often enemies surrender in the campaign (GH-3266)

Read on 28 Dec 2026 on `origin/dev` `1676c8bc8` (v0.142.0). Report only: no rule, number or mission changed.

## The answer

- **No enemy surrendered.** 48 missions' winning plans, 30 seeds, 1,440 mission runs: 0 surrenders, neither at 2 tiles
  nor at the rally, so 0 prisoners sent to the rear or lost, and no
  Conduct gained or lost for one. All 48 missions show a player no surrender at all.
- **Surrender on and off reads the same.** All 1,440 rows match between the two arms (routs, deaths, Conduct, stars,
  results). Stars differ on 0 rows; per seed both arms give 113 (111 to 113).
- **Why: nobody who could take him is there.** Of 1,316 rallies of fighting enemy teams, 1,253 (95%) were quiet with no man
  of ours within 4 tiles who could take a prisoner (one who is pinned, routed, carried or indoors cannot), and 63 came under fire. In none was every condition met, so the rule did what it says.
- **The plans never go after a routed unit.** This is a fact about scripted attack-move plans, not about players.
- **A plan that does go after him takes prisoners**: 218 of 903 chased teams surrendered, at a price in our own units.
  At the first mission the price is most of the force. See "A player who tries".
- **About half of the routs the design counted were casualties.** A `wounded_sarim` on the ground is side 1 and on
  foot, so the sim routs and rallies him. He can never surrender. He is 45.6% of all enemy foot routs.

## Against the design

The design (`docs/superpowers/specs/2026-12-20-surrender-and-prisoners-design.md`, section 4) read one winning plan a
mission on `4e2af4fed`, one seed. The same seed (424242) today:

| Read | Design | Today, counted the design's way | Today, fighting teams only |
|---|---|---|---|
| Enemy foot fielded | 936 | 931 | 556 |
| Foot routs | 146 | 139 | 72 |
| Rallied | 107 | 107 | 49 |
| Died while routed | 36 | not read | 21 |
| Still routed at the end | 3 | not read | 2 |
| Missions with 1 / 3 / 5 or more routs | 34 / 19 / 13 | not read | 26 / 7 / 5 |

"Our men within 2 tiles of 12%" used any soft ground unit of ours. Over 30 seeds, on fighting teams (2,173 routs):

| Came near during the rout | Within 2 tiles | Within 4 tiles |
|---|---|---|
| Any soft ground unit of ours (the design's measure) | 4.3% | 11.7% |
| A man who could take him (on foot, not pinned, routed, carried or indoors) | 1 rout | 3.8% |

172 routs had a soft unit of ours within 4 but never a man who could take him. In 108 of them one of those units was a
man pinned, routed or down; in 10 more, a carried man; in the other 54, only vehicles.

## Where the first surrender is likely to be seen

No winning plan shows one. The nearest thing this reading has: a rally that was quiet with no such man near, which a man sent
after the unit might have turned into a surrender. It happens first in campaign order at `beit_sahwan_breach` (the first
mission; median 8 of its 9 rallies, on all 30 seeds). 17 of 48 missions have one on at least half the seeds.

Whether a man sent after him arrives in time is the next section but two.

## The four closest to a star edge

Conduct and stars are the same with surrender on and off, on every seed.

| Mission | ★★ floor | Conduct | Seeds under the floor | Fighting-team routs | Surrenders |
|---|---|---|---|---|---|
| `mina_sahil_2_clearance` | 70 | 73 (70 to 100) | 0 of 30 | 0 (0 to 2) | 0 |
| `jurf_nadi_2_foothold` | 75 | 89.5 (70 to 100) | 1 of 30 (seed 20) | 2 (0 to 6) | 0 |
| `bir_tarsha_2_foothold` | 75 | 89 (79 to 94) | 0 of 30 | 2 (0 to 4) | 0 |
| `ein_qasab_3_buildup` | 60 | 80 (70 to 90) | 0 of 30 | 1 (0 to 5) | 0 |

On seed 424242 these four read the design's Conduct exactly (70, 80, 89, 75), and its rout counts once casualties are
counted in:

| Mission | Routs in the design | Fighting teams today | Casualties today |
|---|---|---|---|
| `mina_sahil_2_clearance` | 4 | 1 | 3 |
| `jurf_nadi_2_foothold` | 1 | 1 | 0 |
| `bir_tarsha_2_foothold` | 6 | 0 | 6 |
| `ein_qasab_3_buildup` | 0 | 0 | 0 |

So the design's "four routs, taken prisoner, would add +8" at Mina Sahil II is one rout, +2, on that seed.

## Every mission

Median over 30 seeds, with the lowest and highest. Fighting teams only, except the casualty column. No mission had a
prisoner sent to the rear, killed or held. "Nobody near" is a rally that was quiet with no man of
ours within 4 tiles who could take him.

| Mission | Routs | Rallied | Died routed | Surrenders | Nobody near | Seeds with one | Casualty routs | Conduct on | Conduct off | Stars on / off |
|---|---|---|---|---|---|---|---|---|---|---|
| beit_sahwan_breach | 14 (10 to 18) | 9 (5 to 14) | 4.5 (1 to 9) | 0 (0 to 0) | 8 (5 to 14) | 30 | 6.5 (3 to 12) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| beit_sahwan_1_recon | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 0) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| beit_sahwan_2_foothold | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 0) | 0 | 3 (1 to 7) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| beit_sahwan_3_clearance | 1 (0 to 1) | 0 (0 to 1) | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 1) | 14 | 0 (0 to 1) | 95 (85 to 95) | 95 (85 to 95) | 3 / 3 |
| beit_sahwan_4_subterranean | 2 (1 to 5) | 2 (0 to 3) | 0 (0 to 2) | 0 (0 to 0) | 2 (0 to 3) | 28 | 1 (0 to 3) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| qasr_liwan_1_recon | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 1) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| qasr_liwan_2_foothold | 0 (0 to 2) | 0 (0 to 2) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 2) | 13 | 4 (1 to 6) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| qasr_liwan_3_buildup | 9 (6 to 11) | 8.5 (5 to 10) | 1 (0 to 3) | 0 (0 to 0) | 8 (5 to 10) | 30 | 2 (0 to 6) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| qasr_liwan_4_clearance | 5 (3 to 6) | 3 (0 to 4) | 1 (0 to 5) | 0 (0 to 0) | 3 (0 to 4) | 29 | 3 (0 to 7) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| qasr_liwan_5_subterranean | 2 (1 to 3) | 1 (1 to 2) | 1 (0 to 2) | 0 (0 to 0) | 1 (1 to 2) | 30 | 2 (1 to 4) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| khan_rafid_1_recon | 2 (0 to 2) | 1 (0 to 1) | 1 (0 to 1) | 0 (0 to 0) | 1 (0 to 1) | 22 | 0 (0 to 1) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| khan_rafid_2_foothold | 2 (0 to 3) | 1 (0 to 3) | 0 (0 to 1) | 0 (0 to 0) | 1 (0 to 3) | 21 | 1 (0 to 3) | 95 (90 to 100) | 95 (90 to 100) | 2 / 2 |
| khan_rafid_3_clearance | 1 (0 to 3) | 1 (0 to 3) | 0 (0 to 1) | 0 (0 to 0) | 1 (0 to 3) | 20 | 1 (0 to 3) | 95 (92 to 100) | 95 (92 to 100) | 2 / 2 |
| khan_rafid_4_clearance | 1.5 (0 to 3) | 1 (0 to 3) | 0 (0 to 1) | 0 (0 to 0) | 1 (0 to 3) | 23 | 0 (0 to 3) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| deir_amun_1_recon | 1 (0 to 1) | 0 (0 to 1) | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 1) | 1 | 0 (0 to 0) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| deir_amun_2_foothold | 2 (0 to 5) | 0.5 (0 to 3) | 2 (0 to 3) | 0 (0 to 0) | 0.5 (0 to 3) | 15 | 1.5 (0 to 5) | 97 (97 to 97) | 97 (97 to 97) | 2 / 2 |
| deir_amun_3_subterranean | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 0) | 0 | 1 (0 to 3) | 85 (85 to 90) | 85 (85 to 90) | 2 / 2 |
| bir_tarsha_1_recon | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 0) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| bir_tarsha_2_foothold | 2 (0 to 4) | 1 (0 to 3) | 1 (0 to 3) | 0 (0 to 0) | 1 (0 to 3) | 21 | 2 (0 to 6) | 89 (79 to 94) | 89 (79 to 94) | 2 / 2 |
| bir_tarsha_3_clearance | 1 (0 to 4) | 0.5 (0 to 3) | 1 (0 to 2) | 0 (0 to 0) | 0 (0 to 3) | 13 | 0 (0 to 2) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| bir_tarsha_4_clearance | 0.5 (0 to 2) | 0 (0 to 0) | 0.5 (0 to 2) | 0 (0 to 0) | 0 (0 to 0) | 0 | 1.5 (0 to 4) | 100 (97 to 100) | 100 (97 to 100) | 2 / 2 |
| bir_tarsha_5_subterranean | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 1) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| jurf_nadi_1_recon | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 0) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| jurf_nadi_2_foothold | 2 (0 to 6) | 1 (0 to 5) | 0 (0 to 2) | 0 (0 to 0) | 1 (0 to 5) | 21 | 1 (0 to 5) | 89.5 (70 to 100) | 89.5 (70 to 100) | 2 / 2 |
| jurf_nadi_3_clearance | 1 (0 to 3) | 0 (0 to 2) | 0 (0 to 2) | 0 (0 to 0) | 0 (0 to 2) | 5 | 1 (0 to 3) | 97.5 (90 to 100) | 97.5 (90 to 100) | 2 / 2 |
| jurf_nadi_4_subterranean | 3.5 (1 to 6) | 0 (0 to 3) | 3 (1 to 5) | 0 (0 to 0) | 0 (0 to 3) | 13 | 3 (1 to 8) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| mina_sahil_1_buildup | 3 (1 to 8) | 2 (0 to 4) | 1 (0 to 4) | 0 (0 to 0) | 2 (0 to 4) | 29 | 2 (0 to 5) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| mina_sahil_2_clearance | 0 (0 to 2) | 0 (0 to 2) | 0 (0 to 2) | 0 (0 to 0) | 0 (0 to 2) | 4 | 1 (0 to 3) | 73 (70 to 100) | 73 (70 to 100) | 2 / 2 |
| mina_sahil_3_clearance | 1 (0 to 3) | 0 (0 to 3) | 1 (0 to 3) | 0 (0 to 0) | 0 (0 to 2) | 8 | 3 (0 to 5) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| mina_sahil_4_clearance | 5 (0 to 9) | 2.5 (0 to 7) | 1 (0 to 6) | 0 (0 to 0) | 2 (0 to 7) | 27 | 1 (0 to 5) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| tel_marum_1_recon | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 0) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| tel_marum_2_foothold | 1 (0 to 3) | 0 (0 to 2) | 0 (0 to 3) | 0 (0 to 0) | 0 (0 to 2) | 11 | 2 (0 to 5) | 98 (98 to 98) | 98 (98 to 98) | 2 / 2 |
| tel_marum_3_clearance | 0 (0 to 2) | 0 (0 to 1) | 0 (0 to 2) | 0 (0 to 0) | 0 (0 to 1) | 1 | 1 (0 to 5) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| qarn_hadid_1_recon | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 0) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| qarn_hadid_2_foothold | 1 (0 to 3) | 0 (0 to 2) | 0 (0 to 2) | 0 (0 to 0) | 0 (0 to 2) | 5 | 1 (0 to 5) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| qarn_hadid_3_clearance | 1 (0 to 2) | 0 (0 to 2) | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 2) | 14 | 1 (0 to 3) | 94 (88 to 100) | 94 (88 to 100) | 2 / 2 |
| umm_zeitoun_1_recon | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 1) | 98 (98 to 100) | 98 (98 to 100) | 3 / 3 |
| umm_zeitoun_2_buildup | 1 (0 to 3) | 0.5 (0 to 2) | 0 (0 to 2) | 0 (0 to 0) | 0 (0 to 2) | 13 | 1 (0 to 3) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| umm_zeitoun_3_clearance | 1 (0 to 3) | 1 (0 to 2) | 0 (0 to 2) | 0 (0 to 0) | 1 (0 to 2) | 16 | 2 (0 to 5) | 90 (80 to 95) | 90 (80 to 95) | 3 / 3 |
| umm_zeitoun_4_clearance | 2 (0 to 5) | 1 (0 to 3) | 0 (0 to 2) | 0 (0 to 0) | 1 (0 to 2) | 22 | 4 (0 to 9) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| ein_qasab_1_recon | 0 (0 to 1) | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 0) | 100 (100 to 100) | 100 (100 to 100) | 3 / 3 |
| ein_qasab_2_foothold | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 0) | 95 (85 to 95) | 95 (85 to 95) | 3 / 3 |
| ein_qasab_3_buildup | 1 (0 to 5) | 0 (0 to 4) | 0.5 (0 to 4) | 0 (0 to 0) | 0 (0 to 4) | 5 | 1 (0 to 6) | 80 (70 to 90) | 80 (70 to 90) | 2 / 2 |
| wadi_halam_1_fords | 1 (0 to 1) | 0.5 (0 to 1) | 0 (0 to 1) | 0 (0 to 0) | 0.5 (0 to 1) | 15 | 0 (0 to 1) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| wadi_halam_2_laager | 1 (0 to 3) | 0 (0 to 2) | 0 (0 to 3) | 0 (0 to 0) | 0 (0 to 2) | 7 | 2 (0 to 4) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| wadi_halam_3_counterraid | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 1) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 0) | 100 (100 to 100) | 100 (100 to 100) | 2 / 2 |
| wadi_halam_4_village | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 | 0 (0 to 0) | 94 (88 to 94) | 94 (88 to 94) | 2 / 2 |
| wadi_halam_5_depot | 1 (0 to 1) | 0 (0 to 1) | 1 (0 to 1) | 0 (0 to 0) | 0 (0 to 1) | 6 | 0 (0 to 1) | 100 (94 to 100) | 100 (94 to 100) | 2 / 2 |

## A player who tries

A second reading, asked for after the first: the same winning plans with one change. When an enemy fighting team breaks,
the nearest of our free foot teams within 10 tiles is sent after it with a plain move (which holds fire), and sent again
as it flees. Everything else in the plan stays. An order the plan gives that man waits; when the rout ends he gets it, or
goes back to what he was doing. 30 seeds, the four missions named for it and one with few broken teams
(`bir_tarsha_2_foothold`), one mission chased at a time.

**Yes, he can.** 1,000 fighting teams broke, 903 were chased (97 had no free man within 10, 77 of them at
`beit_sahwan_breach`), and 218 of those surrendered, 142 of them to the man sent.

| Mission | Broke | Chased | Surrendered: at 2 tiles / at the rally | Seeds with a surrender, of 30 | Our losses, plain (mean) | Extra losses chasing (mean; seeds with more) | Units carried out, plain / chasing (median) | Won, plain / chasing |
|---|---|---|---|---|---|---|---|---|
| beit_sahwan_breach | 435 | 358 | 29 / 27 | 26 | 3.2 | +3.6 (29) | 5 / 1 | 30 / 30 |
| qasr_liwan_3_buildup | 262 | 260 | 28 / 32 | 28 | 1.3 | +2.5 (27) | 20 / 18 | 30 / 30 |
| qasr_liwan_4_clearance | 144 | 141 | 27 / 11 | 20 | 0.5 | +1.5 (25) | 24 / 22 | 30 / 30 |
| mina_sahil_1_buildup | 98 | 97 | 56 / 5 | 28 | 1.6 | +0.5 (11) | 10 / 9 | 30 / 29 |
| bir_tarsha_2_foothold | 61 | 47 | 2 / 1 | 2 | 0.5 | +0.8 (15) | 8 / 7 | 30 / 30 |

"Extra losses" is chasing minus plain on the same seed: teams and vehicles destroyed. "Carried out" is the playtest's
`roster out`. `chase-report` prints the counts, and the losses as medians. The means, the paired extra losses, "carried
out", the "eight in 16 of 30" and the "stars fell in 2 of 150" below are one-off readings that the tool does not print.

**At `beit_sahwan_breach` chasing all but wipes the force out.** The mission fields nine units and no relief joins in
these plans. The chasing runs lose eight of them in 16 of 30. They are still won, because what is left to do is hold
for five minutes and get two families in: that is a clock running out, not a force still fighting.

**The one lost run** is `mina_sahil_1_buildup`, seed 17, won by the plain plan and lost when chasing: the firing line was
not levelled inside its six and a half minutes (`raze_line`).

**What became of the 903 chased:**

| Fate | Teams | Share |
|---|---|---|
| Surrendered | 218 | 24% |
| Rallied: the man sent was pinned, routed or down | 225 | 25% |
| Died before he could give up | 197 | 22% |
| Rallied: the man sent was on his feet and still too far | 193 | 21% |
| Rallied: the man sent had been killed | 39 | 4% |
| Rallied: he had been fired on in the last 2 seconds | 23 | 3% |
| Still routed when the mission ended | 8 | 1% |

**What the prisoners paid.** Nothing on four of the five: Conduct was already 100 and cannot pass it. On
`bir_tarsha_2_foothold` three surrenders paid 6 and one prisoner killed cost 5. Stars fell in 2 of 150 runs and rose in
none. Of 221 prisoners (chased or not) 30 were sent to the rear, 5 were killed and 186 were still held at the end: going
to the rear needs a guard within 2 tiles for 10 seconds in all, and this rule walks the man back to his post.

**The one number.** The question was what to change if hardly anyone surrendered. A quarter did, so that case did not
arise, and the two largest failures (the man pinned, the enemy dying first) are none of the three numbers. What can be
said about the three:

- **The 2 seconds** hardly matter: 23 of 903.
- **The distance** is the only change that could be estimated. At the moment of the rally, 29 of the 193 late men were
  within 6 tiles, 85 within 8 and 163 within 10, so a rally reach of 6 tiles in place of 4 would add about 29 surrenders
  (218 to 247) and 8 tiles about 85 (to 303). This is from where the men stood, not from a run with the number changed.
  It counts only the man sent, and assumes he still had the enemy identified.
- **Speed cannot be ranked against it.** The late men walked at their top speed (a median 0.9 tiles a second; only 9 of
  193 walked less than half what that allows), 61 of the 193 could not have reached 4 tiles in the time even in a
  straight line, and 97 ended further off than they started. How far the enemy moved was not recorded. In one traced
  chase the man set off 4 tiles away, walked 11 round an obstacle and ended 10 away.

Nothing was changed.

**What this rule is not.** It takes the nearest man in a straight line, sends him alone, does not suppress first or stop
him under fire, and does not leave him to guard. A careful player may lose fewer men and take more prisoners; a careless
one, the reverse. The run ends with the chased mission, so what the extra losses cost later missions was not measured. By
the first table two other missions break more often than `mina_sahil_1_buildup`; the four named for this were run.

## Questions for the lead

1. No scripted plan meets a surrender, and in 95% of fighting-team rallies no man of ours who could take him is within 4 tiles. Is that
   what you intended: a reward only for a player who goes after a broken unit?
2. Should a casualty rout and rally at all? On seed 424242, 51 of 101 casualty routs ended more than 0.1 tile from where
   they began (at most 0.58), counting every run of that seed. That is a one-off reading, not produced by the tool here.
   Changing it is a sim change.
3. Chasing costs 0.5 to 3.6 more of our units a mission and, where Conduct is already 100, pays nothing. At
   `beit_sahwan_breach` that leaves a median of one unit of nine. Is that the trade you want?

## Method

`tools/src/backtest/surrender-count.ts` counts from the sim's own events and asks the sim's own captor test.
`surrender-read.ts` plays `playtest.ts` as the plan sweep's child does, once per seed and arm. "Off" stubs
`Sim.prototype.enableSurrender`, so plans and seeds are the same. A run is paired with the `runLog` line it left, as
`flowfield-peak.ts` pairs them. A row is a mission's own winning plan.

```bash
cd tools
mkdir -p /tmp/sr
for s in 424242 $(seq 1 29); do echo "on $s"; echo "off $s"; done | xargs -P 4 -n 2 sh -c 'PT_SEED=$2 pnpm -s exec tsx src/backtest/surrender-read.ts run $1 /tmp/sr/$1-$2.json >/dev/null 2>&1' sr
pnpm -s exec tsx src/backtest/surrender-read.ts report /tmp/sr
```

The chase reading uses `chase.ts` (the rule) with the same counter; `chase:<mission>` stops after that mission.

```bash
cd tools
mkdir -p /tmp/cr
for s in 424242 $(seq 1 29); do for a in on chase:beit_sahwan_breach chase:qasr_liwan_3_buildup chase:qasr_liwan_4_clearance chase:mina_sahil_1_buildup chase:bir_tarsha_2_foothold; do echo "$a $s"; done; done | xargs -P 2 -n 2 sh -c 'PT_SEED=$2 pnpm -s exec tsx src/backtest/surrender-read.ts run "$1" "/tmp/cr/$(echo "$1" | tr : -)-$2.json" >/dev/null 2>&1' sr
pnpm -s exec tsx src/backtest/surrender-read.ts chase-report /tmp/cr
```

The plain runs of this second pass match the first reading's rows on all 1,440 (the added loss count aside).

In this mode `playtest.ts` prints many FAILED lines of its own (controls a seed child skips, pins written for seed
424242); they are not part of the reading. A plan that is lost shows in the report.

Conditions: Apple M3 Pro, 12 cores, Node 25.9.0, other work running (load about 7 to 9). The run is deterministic; load
changes only its length (60 campaigns, 439 s on two processes; the chase pass, 180 campaigns, 543 s on two at nice 10,
load about 6 to 8).

Limits: one winning plan a mission; chained ledgers as `playtest.ts` carries them; no real player. With surrender off the
sim writes down no hostile fire, so the off arm cannot say why a rally was not a surrender. The test world covers the
counter's "cannot surrender" and "unidentified" answers, but not its "carried" and "indoors" splits.

The rule's check is `chase.test.ts`: six enemy cells whose chases are fixed by the set-up (taken; too far off to send;
taken only by following him; the man too slow, pinned, killed).

The counter's check is `surrender-count.test.ts`: nine enemy cells and a casualty, each with a fate fixed by the set-up.
