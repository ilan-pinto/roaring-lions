# GH-3173: every mission under 1015 MiB of graphics memory

Read 24 Dec 2026 on an Apple M3 Pro, Metal, headless Chromium, 1400x900 at 1x, preset `high`, the production build, music off.
All 49 shipped missions, seven to a page: menu, mission, menu, and so on, as `pnpm perf:memory` walks them. The number is what the
page asks the graphics card for, so it doesn't depend on the machine or its load.

- **start**: the mission as it opens.
- **late**: every unit type the mission loads, vehicles and infantry, has been in view, and one building of every type has been seen
  close up and has fallen. A real player rarely sees all of it, so this is the most a mission can ask for, not what it usually asks for.

## What changed

| step | saves | look |
|---|---|---|
| Seven vehicles' (and the strike jet's) metal-roughness picture is one value all over: now two numbers | 21.3 MiB a type | the same to the pixel |
| The shadow map's colour picture, which nothing reads, is one byte a texel and not four | 48 MiB a mission, 12 on the menu | the same to the pixel |
| Five vehicles' metal-roughness picture is one value and one 32 x 32 patch: a quarter of its size each way | 20.0 MiB (D9, launchers), 25.0 (Shachaf, ambulance) | the same to the pixel |
| Normal maps at two bytes a texel, not four: the shader rebuilds the third value | 10.7 MiB a picture of 2048 x 2048, 13.3 of 2560 x 2048; about 110 a mission | up to 3% of the pixels, by 1 to 2 of 255 on average |

"The same to the pixel" was read, not assumed:

- Steps 1 and 2, and the pool of shared pictures before them (GH-3146): Ein Qasab 1 and Jurf Nadi 4, frozen at tick 424 with whole,
  damaged and dead vehicles and damaged and fallen buildings, 11 views, `90c57af4e` against `2e478411e`: 0 pixels differ. Tel Marum 3,
  and the two vehicle views of Beit Sahwan 3, also differ between two runs of one version, so they say nothing.
- Step 3: one frozen frame of three kitted D9s, the old and the new picture swapped in place, zoom 1.6, 2.4 and 3.5: 0 pixels. With a
  deliberately wrong patch, 1221 to 4023. The other four carry the same two values (`vehicle_flat_pictures.test.ts`), not photographed.
- Step 4 is not the same to the pixel. The shipped normal maps are JPEGs, whose blue disagrees with their red and green by about a
  degree on average (over 10 on the busiest 1%), and a mipmap's rebuilt blue is the unit one. Same frozen views, in those where two
  runs of one version are the same or within one step of 255: 244 to 18515 of 921600 pixels change, 1 to 2 of 255 on average, at most
  181 pixels by more than 8. No pixel went from dark to near white, and brighter and darker are few on both sides. A mirrored part
  is lit as before: its tangent frame is the same code, and only the third value, which always points out of the surface, is rebuilt.
  Up to 0.12% of a picture's texels had a blue that pointed INTO the surface, which is compression noise; those now point out.
  It is a commit of its own, so it can come out alone. The CI picture baselines may need a bless for it, from CI only.
- Step 4 on the WebGPU renderer (sandbox, Beit Sahwan, tick 64, five normal-mapped vehicles whole, damaged and dead): the maps arrive as
  two bytes there too, and the change is as small: 309 to 38301 pixels (up to 4%), 1.7 of 255 on average, at most 3 pixels by more than
  32, none from dark to near white. The normal renderer on the same scene: 1648 to 27802 (up to 3%). Two runs of one version differ by up
  to 16796 and 921 there, so part of both is the scene's own.

**The memory comes back.** The menu after a mission read 220.2 MiB after every one of the 49, seven missions to a page.

## A correction

The first late readings here put vehicles and buildings in view and not the infantry, so a type that stayed off camera was not counted.
They said every mission fitted after step 3, the most at 1006. With every infantry type in view, after step 3: mina_sahil_3 1092,
mina_sahil_1 1059, beit_sahwan_3 1049, khan_rafid_3 1046, qarn_hadid_3 1025, umm_zeitoun_4 1025, khan_rafid_2 1003. Step 4 is what brings
those six under. Take it out, and they are over again.

## The worst four, late, in MiB

| what | beit_sahwan_3_clearance | khan_rafid_3_clearance | mina_sahil_3_clearance | qarn_hadid_3_clearance |
|---|---|---|---|---|
| pictures: buildings and ruins | 281 | 292 | 313 | 313 |
| pictures: vehicles | 229 | 197 | 188 | 155 |
| pictures: infantry | 160 | 171 | 171 | 160 |
| shadow map | 80 | 80 | 80 | 80 |
| canvas with its own smoothing (estimate) | 48 | 48 | 48 | 48 |
| pictures: ground | 33 | 33 | 28 | 27 |
| post chain | 19 | 19 | 19 | 19 |
| all geometry | 75 | 71 | 69 | 77 |
| the rest | 54 | 65 | 54 | 76 |
| **total** | **980** | **976** | **970** | **956** |

The last row is what the renderer's own list doesn't name: the lighting passes' other screen-size targets (about 37 MiB at 1400x900),
the smoke pictures (11), the ditch's picture on a map that has one (21), other effects.

## What is left to take, if a heavier mission comes

| step | saves | look | who decides |
|---|---|---|---|
| `antialias: false` on the canvas: only the last full-screen pass is drawn to it, and SMAA has smoothed that already | about 34 MiB at 1x, 140 at 2x (estimate) | none expected, not photographed | the lead: PERFORMANCE.md has it as kept, 9 Oct |
| Shadow map 4096 to 2048 at `high` | 60 MiB | softer shadow edges | the lead, with pictures |
| Pictures at half size, or KTX2 | the most by far | visible close up, or a new pipeline | the lead |

## The check

`pnpm perf:memory -- --gate` now walks `beit_sahwan_3_clearance` too, the highest of the 49, and reads the card at the start, after the two minutes and late.
The limit is still 1015. The other limits (JS, process, decoded pictures) judge the two-minute reading, as before.

## All 49

| mission | start, before | start, now | late, now |
|---|---|---|---|
| beit_sahwan_3_clearance | 769 | 635 | 980 |
| khan_rafid_3_clearance | 821 | 677 | 976 |
| mina_sahil_3_clearance | 935 | 737 | 970 |
| qarn_hadid_3_clearance | 843 | 699 | 956 |
| mina_sahil_1_buildup | 907 | 711 | 947 |
| jurf_nadi_4_subterranean | 846 | 666 | 946 |
| umm_zeitoun_4_clearance | 864 | 699 | 934 |
| khan_rafid_2_foothold | 873 | 672 | 922 |
| wadi_halam_5_depot | 800 | 646 | 921 |
| deir_amun_2_foothold | 797 | 643 | 891 |
| qarn_hadid_2_foothold | 837 | 683 | 882 |
| bir_tarsha_4_clearance | 841 | 664 | 861 |
| beit_sahwan_1_recon | 676 | 554 | 857 |
| khan_rafid_1_recon | 700 | 571 | 851 |
| beit_sahwan_2_foothold | 696 | 584 | 845 |
| mina_sahil_2_clearance | 784 | 632 | 823 |
| khan_rafid_4_clearance | 522 | 442 | 812 |
| qasr_liwan_5_subterranean | 713 | 590 | 798 |
| umm_zeitoun_3_clearance | 766 | 622 | 796 |
| ein_qasab_3_buildup | 586 | 510 | 793 |
| beit_sahwan_4_subterranean | 696 | 543 | 782 |
| qasr_liwan_2_foothold | 657 | 545 | 778 |
| wadi_halam_4_village | 670 | 545 | 776 |
| qasr_liwan_3_buildup | 667 | 541 | 768 |
| beit_sahwan_breach | 621 | 523 | 768 |
| bir_tarsha_2_foothold | 630 | 534 | 766 |
| qasr_liwan_4_clearance | 652 | 551 | 760 |
| qarn_hadid_1_recon | 718 | 588 | 756 |
| wadi_halam_1_fords | 703 | 572 | 755 |
| deir_amun_3_subterranean | 683 | 550 | 754 |
| wadi_halam_2_laager | 649 | 526 | 742 |
| tel_marum_3_clearance | 650 | 517 | 741 |
| jurf_nadi_2_foothold | 521 | 446 | 734 |
| mina_sahil_4_clearance | 553 | 468 | 720 |
| jurf_nadi_3_clearance | 593 | 497 | 712 |
| umm_zeitoun_1_recon | 710 | 580 | 698 |
| ein_qasab_2_foothold | 507 | 457 | 695 |
| umm_zeitoun_2_buildup | 667 | 542 | 690 |
| deir_amun_1_recon | 647 | 517 | 654 |
| qasr_liwan_1_recon | 598 | 479 | 653 |
| bir_tarsha_3_clearance | 616 | 528 | 641 |
| wadi_halam_3_counterraid | 592 | 457 | 639 |
| beit_sahwan_0_tutorial | 425 | 355 | 613 |
| bir_tarsha_1_recon | 539 | 454 | 613 |
| ein_qasab_1_recon | 443 | 371 | 599 |
| bir_tarsha_5_subterranean | 561 | 462 | 568 |
| tel_marum_2_foothold | 505 | 427 | 533 |
| tel_marum_1_recon | 480 | 382 | 532 |
| jurf_nadi_1_recon | 432 | 369 | 481 |
