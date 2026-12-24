# GH-3105 and GH-3112: the hole count (24 Dec 2026, on da1e62424)

Zoom 2.5 on a 2x screen (75.4 px a metre), 8 facings; side = the play camera (30 degrees), above = 89 degrees. Clips idle, move, fire, kneel; the fallen: the last frame of fall, fallAlt, down. "inner" = share of a man's pixels that show the inside of an open surface. "thr" = ground seen through his trunk, pixels a view. A part built inside out but closed is turned round first and not counted.

Not holes, though counted under thr: the loops of the Yahalom cable reel, and the room round the sniper's rifle.  Also not a hole: the rim of the Breach Team's shield, still marked in the picture.

```
wounded_kdf no living clip read: ['down']
wounded_sarim no living clip read: ['down']
team              men | side: inner% thr mean/max | above: inner% thr | biggest patch px            | fallen: inner% thr mean/max
recon_zikit         3 |       7.0    19.1    91 |       7.0    2.5 |  347 zk_radio idle 45/30          |     16.2    0.0    0
yahalom_squad       2 |       0.2    14.6    94 |       0.2    4.6 |   32 yah_b move 270/30            |      0.3    6.9   76
inf_grenadier       3 |       6.9    13.8    75 |       4.7    7.4 |  192 gre2 fire 180/30             |      6.9    6.5   71
inf_medic_squad     2 |       7.3    12.9    41 |       9.1    7.7 |  208 med_b move 45/30             |      0.0    0.0    0
sniper_team         2 |       2.0     9.8   113 |       1.7   21.9 |  312 snp_b move 90/89             |      0.9    0.0    0
breach_team         2 |       4.7     5.7    34 |      10.9    8.1 |  238 brc_point move 0/30          |      3.1    0.0    0
rpg_team            2 |       6.5     5.5    59 |       6.0    3.7 |  298 rpg_fire kneel 270/30        |      4.6    0.0    0
sarim_rifles        3 |       4.5     3.1    27 |       3.6    1.1 |  125 sar1 move 270/30             |      4.4    1.2   15
militia_cell        2 |       4.2     3.0    29 |       5.1    1.8 |  133 mil0 kneel 180/30            |      5.5    0.0    0
at_nlos_team        5 |       7.4     2.9    28 |      12.1    2.6 |  339 nl_gunw move 45/30           |      2.5    0.0    0
atgm_cell           4 |      11.0     2.4    28 |      15.6    0.3 |  250 atgm_crew0 idle 135/30       |      4.4    0.0    0
mortar_crew         4 |      10.7     2.2    29 |      11.9    1.0 |  871 emtr_crew1w move 0/30        |      9.2    0.0    0
officer_fires       2 |       1.6     2.2    25 |       4.5    1.2 |   73 rto idle 45/30               |      8.2    0.0    0
charge_squad        2 |       8.3     1.7    14 |      13.4    0.2 |  207 chg1 move 45/89              |      8.1    0.0    0
officer_engineer    2 |       3.2     1.6    17 |       8.3    2.5 |  157 sap move 0/30                |     12.7    0.0    0
officer_infantry    2 |       2.4     1.3    18 |       8.8    0.5 |   87 maya fire 0/89               |      9.1    0.0    0
manpad_team         3 |       3.7     0.6    20 |       4.0    0.4 |  388 mpd_spotw move 45/30         |      5.2    0.0    0
digger_crew         2 |       5.4     0.6     6 |       2.5    0.4 |  457 digw move 0/30               |      6.1    0.0    0
mortar_team         3 |       2.9     0.4    11 |       2.5    0.1 |   94 mtr_crew0 fire 45/30         |      7.2    0.8    5
inf_squad           3 |       3.5     0.4     5 |       2.5    0.4 |  209 f0 fire 270/30               |      2.3    0.5    6
at_team             2 |       2.3     0.2     6 |       1.2    0.0 |  131 at_fire fire 45/30           |      3.8    0.4   16
recoilless_team     4 |       4.6     0.2     5 |       6.6    0.0 |   94 rcl_fire idle 180/30         |      2.2    0.0    0
demo_squad          2 |       0.3     0.0     1 |       0.3    0.0 |   15 demo_b kneel 135/30          |      0.6    0.1    2
```


Pictures: pink = the inside of an open surface, cyan = ground seen through him.
