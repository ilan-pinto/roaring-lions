# Roster audit: the baseline as of v0.136.0 (GH-2083)

Measured headless from the shipped files at revision f3c984b66: no GPU, no browser, no Meshy, no asset edited. Every number is in `docs/art/roster-ledger.json`; regenerate both with `pnpm art:audit`.

**Status: REPORT-ONLY. Nothing gates on a band.** Two kinds of band, labelled everywhere below. **STANDING** bands are adopted (by the lead's delegation, 8 Dec): the six anchored or fixed ones, which do not depend on any reference asset. **PROPOSED** bands are the reference-relative ones and are **not adopted**: the reference set they hang on is **provisional**. A class of six or fewer live members carries no proposed band at all, and the texture family of a class split between the two families is **left open for the lead**.

**What a band means.** A **standing** band is tied to something outside the roster: baked light to 0 +/- 0.15 (a de-lit albedo), the team mark to 1.0 to 2.5% of the surface (`TEAM_FRACTION_BAND`; centred 1.75%), authored metalness to the runtime's environment cap of 0.7, soldier height to 1.46 to 2.1 m (1.75 x/ 1.2), albedo of the military classes to 0.069 to 0.176 (the skill's olive drab, about 0.11 linear, x/ 1.6), and mirroring to a fixed 0.35 read off the data. A **proposed** band is a tolerance around the provisional reference asset's own value, so it measures **consistency with today's roster, not realism**, and it fails the leave-one-out test on most of the roster in the larger classes (the leave-one-out columns of the verdict table below), which is why it is not adopted and the reference set is provisional. The **leave-one-out** verdict judges an asset against proposed bands built without it, so a reference is not graded against itself.

## What was measured

356 rows: 176 GLBs and 180 images (ground tiles, portraits, plates, garage close-ups). 319 are live assets; the rest are wreck, LOD and construction variants.

## The two families, measured

Class by class: how many live assets carry a Meshy bake and how many are flat palette parts, and the median texel density of the baked ones. This is the "photo-baked vehicles beside flat trees and rocks" finding, as numbers.

| Class | Live assets | Meshy bake | Mixed | Flat palette | Median texel density (px/m) | Median albedo luma | Median 95th-pct saturation |
|---|---|---|---|---|---|---|---|
| infantry | 30 | 16 (53%) | 12 | 2 (7%) | 486 | 0.122 | 0.688 |
| tracked_vehicle | 6 | 6 (100%) | 0 | 0 (0%) | 121 | 0.0802 | 0.457 |
| wheeled_vehicle | 12 | 9 (75%) | 3 | 0 (0%) | 137 | 0.0593 | 0.406 |
| aircraft | 4 | 3 (75%) | 1 | 0 (0%) | 299 | 0.0675 | 0.311 |
| drone | 5 | 3 (60%) | 0 | 2 (40%) | 843 | 0.122 | 0.495 |
| building | 20 | 10 (50%) | 3 | 7 (35%) | 85.2 | 0.224 | 0.502 |
| barrier | 8 | 2 (25%) | 1 | 5 (63%) | 410 | 0.38 | 0.375 |
| tree | 9 | 0 (0%) | 0 | 9 (100%) | n/a | 0.167 | 0.6 |
| rock | 9 | 0 (0%) | 0 | 9 (100%) | n/a | 0.13 | 0.367 |
| ground_cover | 15 | 0 (0%) | 0 | 15 (100%) | n/a | 0.165 | 0.371 |
| prop | 14 | 0 (0%) | 0 | 14 (100%) | n/a | 0.129 | 0.26 |

## The provisional reference set

One live asset per banded class: the **medoid**, the member that sits closest to the rest of its class across the checks (each axis standardised by the class's median absolute deviation). It is a measurement, not a taste, and it is **provisional**: it feeds only the proposed bands, which are not adopted. A class with six or fewer live members (**low sample**) is given no proposed band, so its reference is recorded but used for nothing. Where a class has fewer than three live members the sole or first member stands in ("sole"). **The lead passes this list or replaces it; a different reference moves every proposed band of its class and no standing band.**

| Class | Provisional reference | Basis | Live members | Sample | Proposed bands | Family check |
|---|---|---|---|---|---|---|
| infantry | `meshes/officer_engineer` | medoid | 30 | ok | drawn (not adopted) | judged (proposed) |
| tracked_vehicle | `meshes/vehicles/mbt_lavi` | medoid | 6 | LOW SAMPLE (6 or fewer) | none: standing bands only | none (low sample) |
| wheeled_vehicle | `meshes/vehicles/aa_remetz` | medoid | 12 | ok | drawn (not adopted) | not judged: the reference is a mixed asset |
| aircraft | `meshes/vehicles/heli_peten_gunship` | medoid | 4 | LOW SAMPLE (6 or fewer) | none: standing bands only | none (low sample) |
| drone | `meshes/vehicles/attack_drone` | medoid | 5 | LOW SAMPLE (6 or fewer) | none: standing bands only | open: split between the two families, the lead's call |
| building | `meshes/buildings/militia_weapons_workshop` | medoid | 20 | ok | drawn (not adopted) | open: split between the two families, the lead's call |
| barrier | `meshes/buildings/sandbag_wall` | medoid | 8 | ok | drawn (not adopted) | open: split between the two families, the lead's call |
| tree | `meshes/decor/tree_0` | medoid | 9 | ok | drawn (not adopted) | judged (proposed) |
| rock | `meshes/decor/rock_0` | medoid | 9 | ok | drawn (not adopted) | judged (proposed) |
| ground_cover | `meshes/decor/reed_2` | medoid | 15 | ok | drawn (not adopted) | judged (proposed) |
| prop | `meshes/props/tunnel_mouth_collapsed` | medoid | 14 | ok | drawn (not adopted) | judged (proposed) |
| ground_tile | `textures/t2/gravelly_sand` | medoid | 18 | ok | drawn (not adopted) | judged (proposed) |
| portrait_character | `ui/portraits/idit_zohar` | medoid | 5 | LOW SAMPLE (6 or fewer) | none: standing bands only | none (low sample) |
| portrait_unit | `ui/portraits/units/demo_squad` | medoid | 68 | ok | drawn (not adopted) | judged (proposed) |
| plate | `ui/plates/units/kit/heli_peten` | medoid | 39 | ok | drawn (not adopted) | judged (proposed) |
| garage_closeup | `ui/garage/closeups/heli_peten_armour` | medoid | 47 | ok | drawn (not adopted) | judged (proposed) |

## Bands per check per class: standing and proposed

Band = a value range per check. **STANDING** cells (bold, anchored or fixed: they do not move with the reference) are adopted and report-only. **proposed** cells are the reference's value with the tolerance of the check (the reason for each tolerance is in `tools/src/art-inspector/checks.ts`) and are **not adopted**. `x` bands are multiplicative; the rest are absolute; "upper" bands only fail a value above. A blank cell means the check does not apply, the reference has no value for it, or the class is a low sample (no proposed band).

| Class | family | texel_density | albedo_luma | albedo_sat | near_black | bake_tell | detail_hf | detail_edge | mirror | seam_step | tris_per_m2 | hard_edge | footprint | figure_height | team_fraction | authored_metalness |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| infantry | proposed 0.626 to 1.33 | proposed 305 to 687 | **standing** 0.0687 to 0.176 | proposed any to 0.871 | proposed any to 0.232 | **standing** -0.15 to 0.15 | proposed 0.0109 to 0.0278 | proposed 0.0837 to 0.204 | **standing** <= 0.35 | proposed any to 0.0629 | proposed 248 to 1550 | proposed 0.201 to 0.601 |  | **standing** 1.46 to 2.1 |  | **standing** <= 0.7 |
| tracked_vehicle |  |  | **standing** 0.0687 to 0.176 |  |  | **standing** -0.15 to 0.15 |  |  | **standing** <= 0.35 |  |  |  |  |  | **standing** 0.01 to 0.025 | **standing** <= 0.7 |
| wheeled_vehicle |  | proposed 87.7 to 197 | **standing** 0.0687 to 0.176 | proposed any to 0.61 | proposed any to 0.506 | **standing** -0.15 to 0.15 | proposed 0.0074 to 0.0189 | proposed 0.045 to 0.165 | **standing** <= 0.35 | proposed any to 0.0505 | proposed 23.8 to 149 | proposed 0.23 to 0.63 | proposed 1.3 to 4.2 |  | **standing** 0.01 to 0.025 | **standing** <= 0.7 |
| aircraft |  |  | **standing** 0.0687 to 0.176 |  |  | **standing** -0.15 to 0.15 |  |  | **standing** <= 0.35 |  |  |  |  |  |  | **standing** <= 0.7 |
| drone |  |  |  |  |  | **standing** -0.15 to 0.15 |  |  | **standing** <= 0.35 |  |  |  |  |  |  | **standing** <= 0.7 |
| building |  | proposed 66.1 to 149 | proposed 0.134 to 0.342 | proposed any to 0.641 | proposed any to 0.13 | **standing** -0.15 to 0.15 | proposed 0.0105 to 0.0268 | proposed 0.101 to 0.221 | **standing** <= 0.35 | proposed any to 0.0602 | proposed 13 to 81.5 | proposed 0.228 to 0.628 |  |  |  |  |
| barrier |  |  | proposed 0.294 to 0.753 | proposed any to 0.36 | proposed any to 0.1 | **standing** -0.15 to 0.15 |  |  | **standing** <= 0.35 |  | proposed 109 to 679 | proposed -0.0126 to 0.387 |  |  |  |  |
| tree | proposed -0.35 to 0.35 |  | proposed 0.105 to 0.268 | proposed any to 0.7 | proposed any to 0.1 | **standing** -0.15 to 0.15 |  |  | **standing** <= 0.35 |  | proposed 75.4 to 471 | proposed 0.448 to 0.848 |  |  |  |  |
| rock | proposed -0.35 to 0.35 |  | proposed 0.0813 to 0.208 | proposed any to 0.468 | proposed any to 0.1 | **standing** -0.15 to 0.15 |  |  | **standing** <= 0.35 |  | proposed 36.4 to 228 | proposed 0.171 to 0.571 |  |  |  |  |
| ground_cover | proposed -0.35 to 0.35 |  | proposed 0.102 to 0.262 | proposed any to 0.471 | proposed any to 0.1 | **standing** -0.15 to 0.15 |  |  | **standing** <= 0.35 |  | proposed 30.1 to 188 | proposed 0.699 to 1.1 |  |  |  |  |
| prop | proposed -0.35 to 0.35 |  | proposed 0.0824 to 0.211 | proposed any to 0.709 | proposed any to 0.1 | **standing** -0.15 to 0.15 |  |  | **standing** <= 0.35 |  | proposed 9.82 to 61.4 | proposed 0.131 to 0.531 |  |  |  |  |
| ground_tile |  |  | proposed 0.114 to 0.293 | proposed any to 0.676 | proposed any to 0.1 |  | proposed 0.024 to 0.0615 | proposed 0.6 to 0.72 | **standing** <= 0.35 |  |  |  |  |  |  |  |
| portrait_character |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| portrait_unit |  |  | proposed 0.0454 to 0.116 | proposed any to 0.672 | proposed any to 0.321 |  | proposed 0.0184 to 0.0472 | proposed 0.41 to 0.53 |  |  |  |  |  |  |  |  |
| plate |  |  | proposed 0.237 to 0.606 | proposed any to 0.434 | proposed any to 0.111 |  | proposed 0.01 to 0.0256 | proposed -0.0107 to 0.109 |  |  |  |  |  |  |  |  |
| garage_closeup |  |  | proposed 0.0584 to 0.149 | proposed any to 0.465 | proposed any to 0.594 |  | proposed 0.00899 to 0.023 | proposed 0.0605 to 0.181 |  |  |  |  |  |  |  |  |

## Classes split between the two families: the register is the lead's to choose

In these classes a quarter to three quarters of the live assets carry a Meshy bake and the rest are flat palette parts. **No family band is drawn for them: this audit does not choose.** Whichever family the lead picks for the class decides which half is out of register, and a choice implies re-bakes, which are spend. Both choices, so the lead can read the cost of each:

| Class | Baked or mixed | Flat | Median texel density of the baked (px/m) |
|---|---|---|---|
| drone | 3: `attack_drone`, `paramotor`, `recon_drone` | 2: `drone_swarm`, `loiter_drone` | 843 |
| building | 13: `apartment`, `camp`, `clinic`, `concrete`, `hall`, `house`, `militia_field_clinic`, `militia_observation_post`, `militia_weapons_workshop`, `pump_house`, `relay`, `shanty`, `warehouse` | 7: `kdf_aid_post`, `kdf_forward_camp`, `kdf_intel_centre`, `kdf_medic_station`, `kdf_outpost`, `kdf_workshop`, `militia_firing_position` | 85.2 |
| barrier | 3: `fence`, `hesco`, `wall` | 5: `compound_gate`, `compound_gate_ns`, `sandbag_post`, `sandbag_wall`, `t_wall` | 410 |

## Verdicts: against the standing bands, and against the proposed ones

Report-only. **Out, standing** judges each asset against the adopted bands alone (the six anchored or fixed checks): the reading that stands. The next three columns judge each asset against every band the class carries, standing and proposed (a reference reads in register on its own proposed bands by construction). The last two judge each LIVE asset against proposed bands built **without it** (leave-one-out): the honest reading of "does it belong". A low-sample class carries no proposed band, so its two readings agree.

| Class | Out, standing | In register | Out of register | Cannot judge | Out, leave-one-out | In, leave-one-out | Sample |
|---|---|---|---|---|---|---|---|
| infantry | 18 of 30 | 4 | 26 | 0 | 26 | 4 | ok |
| tracked_vehicle | 2 of 6 | 4 | 2 | 0 | 2 | 4 | LOW |
| wheeled_vehicle | 9 of 12 | 1 | 11 | 0 | 11 | 1 | ok |
| aircraft | 3 of 4 | 1 | 3 | 0 | 3 | 1 | LOW |
| drone | 1 of 5 | 4 | 1 | 0 | 1 | 4 | LOW |
| building | 3 of 13 | 2 | 18 | 0 | 18 | 2 | ok |
| barrier | 0 of 3 | 2 | 6 | 0 | 8 | 0 | ok |
| tree | 0 of 0 | 3 | 6 | 0 | 9 | 0 | ok |
| rock | 0 of 0 | 5 | 4 | 0 | 4 | 5 | ok |
| ground_cover | 0 of 0 | 3 | 12 | 0 | 15 | 0 | ok |
| prop | 0 of 0 | 4 | 10 | 0 | 12 | 2 | ok |
| ground_tile | 0 of 18 | 1 | 17 | 0 | 18 | 0 | ok |
| portrait_character | 0 of 0 | 0 | 0 | 5 | 0 | 0 | LOW |
| portrait_unit | 0 of 0 | 14 | 54 | 0 | 54 | 14 | ok |
| plate | 0 of 0 | 30 | 9 | 0 | 9 | 30 | ok |
| garage_closeup | 0 of 0 | 5 | 42 | 0 | 43 | 4 | ok |

## The worst twenty: distance from the class reference x exposure

Distance is the RMS of the deviations across the checks that apply, each in band half-widths (0 on the reference, 1 on a band edge; one check capped at 6). Exposure is how often a player sees it (0..1; the model is in `classify.ts` and its numbers are in the ledger; wreck, LOD and construction variants are weighted down). This list feeds GH-2049 and GH-2052.

| # | Asset | Class | Distance | Exposure | Score | Worst checks |
|---|---|---|---|---|---|---|
| 1 | `meshes/buildings/compound_gate` | barrier | 2.87 | 0.5 | 1.44 | Albedo saturation (95th percentile HSV); Triangle register |
| 2 | `meshes/buildings/compound_gate_ns` | barrier | 2.87 | 0.5 | 1.44 | Albedo saturation (95th percentile HSV); Triangle register |
| 3 | `meshes/vehicles/technical` | wheeled_vehicle | 1.32 | 0.554 | 0.73 | Texel density; Triangle register |
| 4 | `meshes/buildings/fence` | barrier | 1.39 | 0.5 | 0.695 | Triangle register; Faceting (share of edges over 40 degrees) |
| 5 | `meshes/moto_rpg` | wheeled_vehicle | 1.26 | 0.551 | 0.694 | Texel density; Triangle register |
| 6 | `ui/portraits/units/militia_cell` | portrait_unit | 1.46 | 0.463 | 0.677 | Edge density (gradient > 0.03); Albedo value (mean linear luminance) |
| 7 | `ui/portraits/units/sarim_rifles` | portrait_unit | 1.88 | 0.355 | 0.668 | Edge density (gradient > 0.03); Albedo value (mean linear luminance) |
| 8 | `meshes/buildings/pump_house` | building | 1.3 | 0.5 | 0.651 | Edge density (gradient > 0.03); Baked light (slope of ln luma on the normal, like colours) |
| 9 | `meshes/buildings/t_wall` | barrier | 1.23 | 0.5 | 0.616 | Triangle register; Albedo value (mean linear luminance) |
| 10 | `textures/basalt_rock_tile` | ground_tile | 2.7 | 0.225 | 0.608 | Edge density (gradient > 0.03); Albedo value (mean linear luminance) |
| 11 | `textures/basalt_scree_tile` | ground_tile | 2.7 | 0.225 | 0.607 | Edge density (gradient > 0.03); Albedo value (mean linear luminance) |
| 12 | `meshes/decor/bush_2` | ground_cover | 2 | 0.3 | 0.6 | Triangle register; Faceting (share of edges over 40 degrees) |
| 13 | `ui/portraits/units/lead/militia_cell` | portrait_unit | 1.28 | 0.463 | 0.593 | Edge density (gradient > 0.03); Albedo value (mean linear luminance) |
| 14 | `textures/wetland_open_tile` | ground_tile | 2.55 | 0.225 | 0.575 | Edge density (gradient > 0.03); Detail frequency (high-pass RMS per texel) |
| 15 | `meshes/buildings/militia_observation_post` | building | 1.11 | 0.5 | 0.557 | Edge density (gradient > 0.03); Texel density |
| 16 | `meshes/buildings/apartment` | building | 1.11 | 0.5 | 0.556 | Texel density; Edge density (gradient > 0.03) |
| 17 | `ui/portraits/units/apc_eitan` | portrait_unit | 1.81 | 0.306 | 0.555 | Edge density (gradient > 0.03) |
| 18 | `meshes/buildings/hesco` | barrier | 1.08 | 0.5 | 0.542 | Albedo saturation (95th percentile HSV) |
| 19 | `meshes/decor/bush_0` | ground_cover | 1.79 | 0.3 | 0.538 | Triangle register; Albedo saturation (95th percentile HSV) |
| 20 | `meshes/decor/grass_2` | ground_cover | 1.77 | 0.3 | 0.532 | Triangle register; Faceting (share of edges over 40 degrees) |

## Contact sheets: the hand-off to RL Old Mac

A contact sheet needs renders, which this headless audit does not make. One sheet per class, every live member in one neutral rig: same light (`SUN_DIRECTION`), same ground (the theme's default tile at zero relief), same scale, same camera; outliers show in one look. Cameras:

- **play**: zoom 1, azimuths 0: the game's own dimetric camera (ELEVATION = asin(TILE_H / TILE_W), fixed 45 degree azimuth) at play zoom: the way a player sees it.
- **close**: zoom 0.6, azimuths 0: the same camera at close zoom (where the kit LOD swaps).
- **turntable**: zoom 1, azimuths 0, 90, 180, 270: four azimuths of the asset about its own vertical axis at play zoom: the generator-tell inspection (seams, mirroring, fused parts).

State backend, resolution, preset and tick with every capture; compare only like with like. One browser, own port, music off, never port 5177.

| Sheet | Assets (live variants) | Cameras |
|---|---|---|
| infantry (30) | `at_nlos_team`, `at_team`, `atgm_cell`, `breach_team`, `charge_squad`, `civilians/civilian_child`, `civilians/civilian_woman`, `civilians/farm_worker`, `civilians/office_worker`, `demo_squad`, `digger_crew`, `inf_grenadier`, `inf_medic_squad`, `inf_squad`, `manpad_team`, `militia_cell`, `mortar_crew`, `mortar_team`, `officer_engineer`, `officer_fires`, `officer_infantry`, `recoilless_team`, `recon_zikit`, `rpg_team`, `sarim_rifles`, `sniper_team`, `ugv_recon_dog`, `wounded_kdf`, `wounded_sarim`, `yahalom_squad` | play, close, turntable |
| tracked_vehicle (6) | `vehicles/apc_kipod`, `vehicles/dozer_d9`, `vehicles/ifv_namer`, `vehicles/mbt_lavi`, `vehicles/mbt_lavi_camo`, `vehicles/officer_armour` | play, close, turntable |
| wheeled_vehicle (12) | `moto_rpg`, `vehicles/aa_remetz`, `vehicles/apc_eitan`, `vehicles/demo_tzav`, `vehicles/gun_truck`, `vehicles/jeep_shoded`, `vehicles/rocket_battery`, `vehicles/scout_shachaf`, `vehicles/spg_cluster`, `vehicles/spg_long_range`, `vehicles/technical`, `vehicles/veh_ambulance` | play, close, turntable |
| aircraft (4) | `vehicles/air_medevac_heli`, `vehicles/heli_peten`, `vehicles/heli_peten_gunship`, `vehicles/heli_yanshuf` | play, close, turntable |
| drone (5) | `vehicles/attack_drone`, `vehicles/drone_swarm`, `vehicles/loiter_drone`, `vehicles/paramotor`, `vehicles/recon_drone` | play, close, turntable |
| building (20) | `buildings/apartment`, `buildings/camp`, `buildings/clinic`, `buildings/concrete`, `buildings/hall`, `buildings/house`, `buildings/kdf_aid_post`, `buildings/kdf_forward_camp`, `buildings/kdf_intel_centre`, `buildings/kdf_medic_station`, `buildings/kdf_outpost`, `buildings/kdf_workshop`, `buildings/militia_field_clinic`, `buildings/militia_firing_position`, `buildings/militia_observation_post`, `buildings/militia_weapons_workshop`, `buildings/pump_house`, `buildings/relay`, `buildings/shanty`, `buildings/warehouse` | play, close, turntable |
| barrier (8) | `buildings/compound_gate`, `buildings/compound_gate_ns`, `buildings/fence`, `buildings/hesco`, `buildings/sandbag_post`, `buildings/sandbag_wall`, `buildings/t_wall`, `buildings/wall` | play, close, turntable |
| tree (9) | `decor/cedar_0`, `decor/cedar_1`, `decor/cedar_2`, `decor/desert_tree_0`, `decor/desert_tree_1`, `decor/desert_tree_2`, `decor/tree_0`, `decor/tree_1`, `decor/tree_2` | play, close, turntable |
| rock (9) | `decor/boulder_0`, `decor/boulder_1`, `decor/boulder_2`, `decor/rock_0`, `decor/rock_1`, `decor/rock_2`, `decor/slab_0`, `decor/slab_1`, `decor/slab_2` | play, close, turntable |
| ground_cover (15) | `decor/bush_0`, `decor/bush_1`, `decor/bush_2`, `decor/grass_0`, `decor/grass_1`, `decor/grass_2`, `decor/reed_0`, `decor/reed_1`, `decor/reed_2`, `decor/sand_0`, `decor/sand_1`, `decor/sand_2`, `decor/wet_grass_0`, `decor/wet_grass_1`, `decor/wet_grass_2` | play, close, turntable |
| prop (14) | `props/culvert_pipe`, `props/jersey_barrier`, `props/laundry_line`, `props/rebar`, `props/round_bale`, `props/satellite_dish`, `props/spoil_heap`, `props/tunnel_mouth`, `props/tunnel_mouth_collapsed`, `props/tunnel_vent`, `props/tunnel_vent_collapsed`, `props/tyre_pile`, `props/water_tank`, `props/wrecked_car` | play, close, turntable |

The image classes (ground tiles, portraits, plates, close-ups) need no render: a grid of the files themselves, at one scale, is the sheet.

## What this audit cannot see

Waxy skin, mushy cloth or webbing, fused faces or hands, smeared lettering or insignia, melted small parts (straps, antennas, hands, wheels, barrels), value against each theme's ground, and whether a team mark reads at play zoom. Those need a capture and an eye (the tech-artist's and the inspector's first-sight pass); the headless tells it does compute are baked light, mirroring and texture seams. A row with no applicable check reads "cannot judge", never "in register".

