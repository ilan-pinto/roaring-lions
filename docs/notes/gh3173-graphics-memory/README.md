# GH-3173: every mission under 1015 MiB of graphics memory

Read 24 Dec 2026 on an Apple M3 Pro, Metal, headless Chromium, 1400x900 at 1x, preset `high`, the production build, music off.
All 49 shipped missions, seven to a page: menu, mission, menu, and so on, as `pnpm perf:memory` walks them. The number is what the
page asks the graphics card for, so it doesn't depend on the machine or its load.

- **start**: the mission as it opens.
- **late**: every unit type the mission loads, vehicles and infantry, has been in view, the fire-support helicopter and jet have flown,
  and one building of every type has been seen close up and has fallen. A real player rarely sees all of it, so this is the most a
  mission asks for with what IT loads, not what it usually asks for. **Units a player has bought are not counted**: see below.

**`beit_sahwan_3_clearance` has no room left**: 1012 of 1015. The next model or picture it loads breaks the limit, and the CI gate reads
exactly that mission.

## What changed

| step | saves | look |
|---|---|---|
| Seven vehicles' (and the strike jet's) metal-roughness picture is one value all over: now two numbers | 21.3 MiB a type | the same to the pixel |
| The shadow map's colour picture, which nothing reads, is one byte a texel and not four | 48 MiB a mission, 12 on the menu | the same to the pixel |
| Five vehicles' metal-roughness picture is one value and one 32 x 32 patch: a quarter of its size each way | 20.0 MiB (D9, launchers), 25.0 (Shachaf, ambulance) | the same to the pixel |
| Normal maps at two bytes a texel, not four: the shader rebuilds the third value | 10.7 MiB a picture of 2048 x 2048, 13.3 of 2560 x 2048; about 110 a mission | up to 3% of the pixels, by 1 to 2 of 255 on average |
| The strike jet's colour and normal map at half size each way | 24 MiB, once a strike has been called | up to 1.5% of the pixels, by 1 of 255 on average |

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
- The same maps through the piece-by-piece upload of GH-3146, in the running game: a 2048 normal map sent in 17 steps equals the whole
  upload byte for byte at mip levels 0, 3 and 11, with no graphics error. Its time was not measured.
- Step 5, frozen over an air strike: at 1x and zoom 1, 1.6 and 2.5, 1500, 4150 and 11408 of 921600 pixels change, 6, 17 and 28 of them by
  more than 8 of 255; at 2x and zoom 2.5, 55807 of 3686400, 402 by more than 8. Two runs of one file: 0. Side by side at the closest zoom
  there is no visible difference. The `.blend` keeps the 2048 bake.

**With the vehicle warm-up and the ordered vehicles joined in** (GH-3167, `95ce08b6e`), the same reading of the three heaviest: at the start
720, 724 and 733, because the vehicles are on the card from the first frame; late 1013 (`beit_sahwan_3_clearance`), 1009
(`khan_rafid_3_clearance`) and 1003 (`mina_sahil_3_clearance`), one or two more than without them. Two MiB are left.

**The memory comes back.** The menu after a mission read 220.2 MiB after every one of the 49, seven missions to a page.

## A correction

The first late readings here put vehicles and buildings in view and not the infantry, so a type that stayed off camera was not counted.
They said every mission fitted after step 3, the most at 1006. With every infantry type in view, after step 3: mina_sahil_3 1092,
mina_sahil_1 1059, beit_sahwan_3 1049, khan_rafid_3 1046, qarn_hadid_3 1025, umm_zeitoun_4 1025, khan_rafid_2 1003. Step 4 is what brings
those six under: take it out, and they are over again. That reading still lacked the fire-support helicopter and jet, 56 MiB: with
them beit_sahwan_3 read 1036, khan_rafid_3 1032 and mina_sahil_3 1026. Step 5 brings those three under. The reading now refuses a model
that is loaded and was never put on the card.

## What is not counted: bought units

A brigade that has bought more unit types can order them in a mission, and each brings its own pictures: 21 to 42 MiB a vehicle, 5 to 21
an infantry type. With every type bought and one of each on the field, before step 5: beit_sahwan_3 1618 (22 vehicle types instead of
8), mina_sahil_3 1561 (19 instead of 6). Logistics allow a few orders a mission, so that is the extreme, but two or three new vehicle
types on top of a heavy mission's late reading are over 1015. What a mission's own logistics can pay for is the first question of the
issue that takes this on. The other gap is small: the field works a player raises ship no pictures, and their geometry is not read.

## The worst four, late, in MiB

| what | beit_sahwan_3_clearance | khan_rafid_3_clearance | mina_sahil_3_clearance | qarn_hadid_3_clearance |
|---|---|---|---|---|
| pictures: buildings and ruins | 280 | 291 | 312 | 312 |
| pictures: vehicles | 229 | 197 | 188 | 155 |
| pictures: infantry | 160 | 171 | 171 | 160 |
| shadow map | 80 | 80 | 80 | 80 |
| canvas with its own smoothing (estimate) | 48 | 48 | 48 | 48 |
| pictures: ground | 33 | 33 | 28 | 27 |
| post chain | 19 | 19 | 19 | 19 |
| fire-support helicopter and jet | 31 | 31 | 31 | 31 |
| all geometry | 77 | 73 | 71 | 79 |
| the rest | 54 | 65 | 54 | 76 |
| **total** | **1012** | **1008** | **1002** | **987** |

The last row is what the renderer's own list doesn't name: the lighting passes' other screen-size targets (about 37 MiB at 1400x900),
the smoke pictures (11), the ditch's picture on a map that has one (21), other effects.

## What is left to take, if a heavier mission comes

| step | saves | look | who decides |
|---|---|---|---|
| `antialias: false` on the canvas: only the last full-screen pass is drawn to it, and SMAA has smoothed that already | about 34 MiB at 1x, 140 at 2x (estimate) | none expected, not photographed | the lead: PERFORMANCE.md has it as kept, 9 Oct |
| Shadow map 4096 to 2048 at `high` | 60 MiB | softer shadow edges | the lead, with pictures |
| Pictures at half size, or KTX2 | the most by far | visible close up, or a new pipeline | the lead |

## The check

`pnpm perf:memory -- --gate` walks its three missions as before, then opens a page of its own and reads `beit_sahwan_3_clearance` at the
start and late, for the graphics card alone. The limit is still 1015. It is not a fourth mission of the walk: the browser's total grows
by about 100 MiB with every mission played in one tab, with these readings or without, and that ceiling was measured over three.
`pnpm perf:memory -- --late --missions=a,b --play-s=5` reads any mission so. Judged by the CI budget, the readings before step 4 and
before step 5 fail on the graphics card and those after it pass. The gate has not run on a CI runner yet.

## All 49

| mission | start, before | start, now | late, now |
|---|---|---|---|
| beit_sahwan_3_clearance | 769 | 641 | 1012 |
| khan_rafid_3_clearance | 821 | 677 | 1008 |
| mina_sahil_3_clearance | 935 | 731 | 1002 |
| qarn_hadid_3_clearance | 843 | 699 | 987 |
| mina_sahil_1_buildup | 907 | 711 | 979 |
| jurf_nadi_4_subterranean | 846 | 666 | 977 |
| umm_zeitoun_4_clearance | 864 | 699 | 966 |
| khan_rafid_2_foothold | 873 | 723 | 955 |
| wadi_halam_5_depot | 800 | 646 | 953 |
| deir_amun_2_foothold | 797 | 643 | 922 |
| qarn_hadid_2_foothold | 837 | 683 | 914 |
| bir_tarsha_4_clearance | 841 | 664 | 893 |
| beit_sahwan_1_recon | 676 | 554 | 889 |
| khan_rafid_1_recon | 700 | 571 | 882 |
| beit_sahwan_2_foothold | 696 | 584 | 876 |
| mina_sahil_2_clearance | 784 | 632 | 854 |
| khan_rafid_4_clearance | 522 | 442 | 843 |
| qasr_liwan_5_subterranean | 713 | 590 | 829 |
| umm_zeitoun_3_clearance | 766 | 622 | 828 |
| ein_qasab_3_buildup | 586 | 510 | 825 |
| beit_sahwan_4_subterranean | 696 | 543 | 814 |
| qasr_liwan_2_foothold | 657 | 545 | 809 |
| wadi_halam_4_village | 670 | 545 | 807 |
| qasr_liwan_3_buildup | 667 | 541 | 800 |
| beit_sahwan_breach | 621 | 523 | 799 |
| bir_tarsha_2_foothold | 630 | 539 | 798 |
| qasr_liwan_4_clearance | 652 | 551 | 792 |
| qarn_hadid_1_recon | 718 | 588 | 788 |
| wadi_halam_1_fords | 703 | 572 | 786 |
| deir_amun_3_subterranean | 683 | 550 | 785 |
| wadi_halam_2_laager | 649 | 526 | 774 |
| tel_marum_3_clearance | 650 | 517 | 773 |
| jurf_nadi_2_foothold | 521 | 446 | 765 |
| mina_sahil_4_clearance | 553 | 468 | 751 |
| jurf_nadi_3_clearance | 593 | 497 | 744 |
| umm_zeitoun_1_recon | 710 | 580 | 730 |
| ein_qasab_2_foothold | 507 | 452 | 727 |
| umm_zeitoun_2_buildup | 667 | 542 | 721 |
| deir_amun_1_recon | 647 | 517 | 685 |
| qasr_liwan_1_recon | 598 | 479 | 685 |
| bir_tarsha_3_clearance | 616 | 506 | 672 |
| wadi_halam_3_counterraid | 592 | 457 | 670 |
| beit_sahwan_0_tutorial | 425 | 355 | 645 |
| bir_tarsha_1_recon | 539 | 454 | 644 |
| ein_qasab_1_recon | 443 | 375 | 630 |
| bir_tarsha_5_subterranean | 561 | 462 | 600 |
| tel_marum_2_foothold | 505 | 427 | 565 |
| tel_marum_1_recon | 480 | 382 | 563 |
| jurf_nadi_1_recon | 432 | 369 | 513 |
