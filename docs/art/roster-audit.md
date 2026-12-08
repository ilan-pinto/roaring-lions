# Roster audit: the baseline as of v0.136.0 (GH-2083)

Measured headless from the shipped files at revision b59444c34: no GPU, no browser, no Meshy, no asset edited. Every number is in `docs/art/roster-ledger.json`; regenerate both with `pnpm art:audit`.

**Status: PROPOSED, HOLD FOR LEAD.** The reference set below is the inspector's proposal; the lead passes it (or names another). The bands are tolerances around that set's values and move only by the lead's ruling. Until then every verdict here reads "against the proposed bands".

## What was measured

356 rows: 176 GLBs and 180 images (ground tiles, portraits, plates, garage close-ups). 319 are live assets; the rest are wreck, LOD and construction variants.

## The two families, measured

Class by class: how many live assets carry a Meshy bake and how many are flat palette parts, and the median texel density of the baked ones. This is the "photo-baked vehicles beside flat trees and rocks" finding, as numbers.

| Class | Live assets | Meshy bake | Mixed | Flat palette | Median texel density (px/m) | Median albedo luma | Median 95th-pct saturation |
|---|---|---|---|---|---|---|---|
| infantry | 30 | 16 (53%) | 12 | 2 (7%) | 486 | 0.108 | 0.68 |
| tracked_vehicle | 6 | 6 (100%) | 0 | 0 (0%) | 121 | 0.0802 | 0.457 |
| wheeled_vehicle | 12 | 9 (75%) | 3 | 0 (0%) | 137 | 0.0587 | 0.406 |
| aircraft | 4 | 3 (75%) | 1 | 0 (0%) | 299 | 0.0607 | 0.311 |
| drone | 5 | 3 (60%) | 0 | 2 (40%) | 843 | 0.103 | 0.342 |
| building | 20 | 10 (50%) | 3 | 7 (35%) | 85.2 | 0.263 | 0.322 |
| barrier | 8 | 2 (25%) | 1 | 5 (63%) | 410 | 0.488 | 0.49 |
| tree | 9 | 0 (0%) | 0 | 9 (100%) | n/a | n/a | n/a |
| rock | 9 | 0 (0%) | 0 | 9 (100%) | n/a | n/a | n/a |
| ground_cover | 15 | 0 (0%) | 0 | 15 (100%) | n/a | n/a | n/a |
| prop | 14 | 0 (0%) | 0 | 14 (100%) | n/a | n/a | n/a |

## The proposed reference set

One live asset per banded class: the **medoid**, the member that sits closest to the rest of its class across the checks (each axis standardised by the class's median absolute deviation). It is a measurement, not a taste: the band lands where the roster already lives. Where a class has fewer than three live members the sole or first member stands in ("sole"). **The lead passes this list or replaces it; a different reference moves every band of its class.**

| Class | Proposed reference | Basis | Live members |
|---|---|---|---|
| infantry | `meshes/inf_grenadier` | medoid | 30 |
| tracked_vehicle | `meshes/vehicles/officer_armour` | medoid | 6 |
| wheeled_vehicle | `meshes/vehicles/jeep_shoded` | medoid | 12 |
| aircraft | `meshes/vehicles/heli_peten_gunship` | medoid | 4 |
| drone | `meshes/vehicles/recon_drone` | medoid | 5 |
| building | `meshes/buildings/warehouse` | medoid | 20 |
| barrier | `meshes/buildings/compound_gate` | medoid | 8 |
| tree | `meshes/decor/tree_0` | medoid | 9 |
| rock | `meshes/decor/rock_0` | medoid | 9 |
| ground_cover | `meshes/decor/bush_1` | medoid | 15 |
| prop | `meshes/props/tyre_pile` | medoid | 14 |
| ground_tile | `textures/t2/gravelly_sand` | medoid | 18 |
| portrait_character | `ui/portraits/idit_zohar` | medoid | 5 |
| portrait_unit | `ui/portraits/units/demo_squad` | medoid | 68 |
| plate | `ui/plates/units/kit/heli_peten` | medoid | 39 |
| garage_closeup | `ui/garage/closeups/heli_peten_armour` | medoid | 47 |

## Proposed bands per check per class

Band = the reference's value with the tolerance of the check (the reason for each tolerance is in `tools/src/art-inspector/checks.ts`). `x` bands are multiplicative (x1.5 = from ref/1.5 to ref x1.5); the rest are absolute; "upper" bands only fail a value above. A blank cell means the check does not apply to the class or the reference has no value for it.

| Class | family | texel_density | albedo_luma | albedo_sat | near_black | bake_tell | detail_hf | detail_edge | mirror | seam_step | tris_per_m2 | hard_edge | footprint | figure_height | team_fraction | runtime_metalness |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| infantry | 0.45 to 1.55 | 301 to 678 | 0.065 to 0.167 | any to 0.864 | any to 0.328 | 0.0447 to 0.285 | 0.00907 to 0.0232 | 0.0606 to 0.181 | <= 0.5 | any to 0.0575 | 273 to 1710 | 0.164 to 0.564 |  | 1.5 to 2.34 |  | <= 0.7 |
| tracked_vehicle | 0.45 to 1.55 | 89.7 to 202 | 0.0565 to 0.145 | any to 0.532 | any to 0.192 | -0.108 to 0.132 | 0.0136 to 0.0347 | 0.0729 to 0.193 | <= 0.5 | any to 0.0724 | 24.1 to 151 | 0.135 to 0.535 | 1.38 to 4.47 |  | 0.00715 to 0.0272 | <= 0.7 |
| wheeled_vehicle | 0.45 to 1.55 | 95.8 to 215 | 0.0296 to 0.0758 | any to 0.332 | any to 0.306 | -0.0388 to 0.201 | 0.00804 to 0.0206 | 0.0136 to 0.134 | <= 0.5 | any to 0.0543 | 186 to 1160 | 0.21 to 0.61 | 0.889 to 2.88 |  | -0.01 to 0.01 | <= 0.7 |
| aircraft | 0.45 to 1.55 | 207 to 466 | 0.0422 to 0.108 | any to 0.289 | any to 0.102 | -0.126 to 0.114 | 0.00806 to 0.0206 | 0.0206 to 0.141 | <= 0.5 | any to 0.0515 | 652 to 4080 | -0.0364 to 0.364 | 0.883 to 2.86 |  |  | <= 0.7 |
| drone | 0.45 to 1.55 | 837 to 1880 | 0.053 to 0.136 | any to 0.442 | any to 0.41 | 0.0787 to 0.319 | 0.00807 to 0.0207 | -0.00447 to 0.116 | <= 0.5 | any to 0.0551 | 229 to 1430 | 0.261 to 0.661 | 0.25 to 0.81 |  |  | <= 0.7 |
| building | -0.05 to 1.05 | 31.9 to 71.7 | 0.164 to 0.421 | any to 0.313 | any to 0.101 | -0.314 to -0.0736 | 0.0147 to 0.0375 | 0.185 to 0.305 | <= 0.5 | any to 0.0606 | 6.53 to 40.8 | 0.121 to 0.521 |  |  |  |  |
| barrier | -0.55 to 0.55 |  |  |  |  |  |  |  | <= 0.5 |  | 18.1 to 113 | 0.254 to 0.654 |  |  |  |  |
| tree | -0.55 to 0.55 |  |  |  |  |  |  |  | <= 0.5 |  | 75.4 to 471 | 0.448 to 0.848 |  |  |  |  |
| rock | -0.55 to 0.55 |  |  |  |  |  |  |  | <= 0.5 |  | 36.4 to 228 | 0.171 to 0.571 |  |  |  |  |
| ground_cover | -0.55 to 0.55 |  |  |  |  |  |  |  | <= 0.5 |  | 64.2 to 402 | 0.431 to 0.831 |  |  |  |  |
| prop | -0.55 to 0.55 |  |  |  |  |  |  |  | <= 0.5 |  | 14.9 to 92.8 | 0.202 to 0.602 |  |  |  |  |
| ground_tile |  |  | 0.114 to 0.293 | any to 0.676 | any to 0.1 |  | 0.024 to 0.0615 | 0.6 to 0.72 | <= 0.5 |  |  |  |  |  |  |  |
| portrait_character |  |  | 0.105 to 0.269 | any to 0.516 | any to 0.237 |  | 0.014 to 0.0357 | 0.297 to 0.417 | <= 0.5 |  |  |  |  |  |  |  |
| portrait_unit |  |  | 0.0454 to 0.116 | any to 0.672 | any to 0.321 |  | 0.0184 to 0.0472 | 0.41 to 0.53 | <= 0.5 |  |  |  |  |  |  |  |
| plate |  |  | 0.237 to 0.606 | any to 0.434 | any to 0.111 |  | 0.01 to 0.0256 | -0.0107 to 0.109 | <= 0.5 |  |  |  |  |  |  |  |
| garage_closeup |  |  | 0.0584 to 0.149 | any to 0.465 | any to 0.594 |  | 0.00899 to 0.023 | 0.0605 to 0.181 | <= 0.5 |  |  |  |  |  |  |  |

## Classes split between the two families: the register is the lead's to choose

In these classes a quarter to three quarters of the live assets carry a Meshy bake and the rest are flat palette parts. The medoid above is simply the majority's middle; **whichever family the lead picks for the class decides which half is out of register.** Both choices, so the lead can read the cost of each:

| Class | Baked or mixed | Flat | Median texel density of the baked (px/m) |
|---|---|---|---|
| drone | 3: `attack_drone`, `paramotor`, `recon_drone` | 2: `drone_swarm`, `loiter_drone` | 843 |
| building | 13: `apartment`, `camp`, `clinic`, `concrete`, `hall`, `house`, `militia_field_clinic`, `militia_observation_post`, `militia_weapons_workshop`, `pump_house`, `relay`, `shanty`, `warehouse` | 7: `kdf_aid_post`, `kdf_forward_camp`, `kdf_intel_centre`, `kdf_medic_station`, `kdf_outpost`, `kdf_workshop`, `militia_firing_position` | 85.2 |
| barrier | 3: `fence`, `hesco`, `wall` | 5: `compound_gate`, `compound_gate_ns`, `sandbag_post`, `sandbag_wall`, `t_wall` | 410 |

## Verdicts against the proposed bands

| Class | In register | Out of register | Cannot judge |
|---|---|---|---|
| infantry | 6 | 24 | 0 |
| tracked_vehicle | 2 | 4 | 0 |
| wheeled_vehicle | 1 | 11 | 0 |
| aircraft | 2 | 2 | 0 |
| drone | 1 | 4 | 0 |
| building | 9 | 11 | 0 |
| barrier | 3 | 5 | 0 |
| tree | 3 | 6 | 0 |
| rock | 5 | 4 | 0 |
| ground_cover | 1 | 14 | 0 |
| prop | 7 | 7 | 0 |
| ground_tile | 1 | 17 | 0 |
| portrait_character | 1 | 4 | 0 |
| portrait_unit | 14 | 54 | 0 |
| plate | 18 | 21 | 0 |
| garage_closeup | 1 | 46 | 0 |

## The worst twenty: distance from the class reference x exposure

Distance is the RMS of the deviations across the checks that apply, each in band half-widths (0 on the reference, 1 on a band edge; one check capped at 6). Exposure is how often a player sees it (0..1; the model is in `classify.ts` and its numbers are in the ledger; wreck, LOD and construction variants are weighted down). This list feeds GH-2049 and GH-2052.

| # | Asset | Class | Distance | Exposure | Score | Worst checks |
|---|---|---|---|---|---|---|
| 1 | `meshes/buildings/fence` | barrier | 2.35 | 0.5 | 1.17 | Triangle register; Texture family (baked / mixed / flat) |
| 2 | `meshes/buildings/relay` | building | 1.95 | 0.5 | 0.974 | Baked light (ln top / underside, like colours); Albedo saturation (95th percentile HSV) |
| 3 | `meshes/buildings/camp` | building | 1.8 | 0.5 | 0.899 | Edge density (gradient > 0.03); Albedo saturation (95th percentile HSV) |
| 4 | `meshes/buildings/militia_observation_post` | building | 1.72 | 0.5 | 0.859 | Albedo saturation (95th percentile HSV); Texel density |
| 5 | `meshes/buildings/pump_house` | building | 1.59 | 0.5 | 0.793 | Albedo saturation (95th percentile HSV); Texel density |
| 6 | `meshes/buildings/shanty` | building | 1.51 | 0.5 | 0.757 | Albedo saturation (95th percentile HSV); Baked light (ln top / underside, like colours) |
| 7 | `meshes/buildings/concrete` | building | 1.5 | 0.5 | 0.751 | Edge density (gradient > 0.03); Baked light (ln top / underside, like colours) |
| 8 | `meshes/moto_rpg` | wheeled_vehicle | 1.31 | 0.551 | 0.722 | Texel density; Baked light (ln top / underside, like colours) |
| 9 | `meshes/buildings/sandbag_post` | barrier | 1.38 | 0.5 | 0.692 | Triangle register; Faceting (share of edges over 40 degrees) |
| 10 | `meshes/buildings/wall` | barrier | 1.38 | 0.5 | 0.692 | Texture family (baked / mixed / flat); Triangle register |
| 11 | `meshes/buildings/sandbag_wall` | barrier | 1.37 | 0.5 | 0.683 | Triangle register; Faceting (share of edges over 40 degrees) |
| 12 | `meshes/vehicles/technical` | wheeled_vehicle | 1.21 | 0.554 | 0.673 | Texel density; Edge density (gradient > 0.03) |
| 13 | `meshes/buildings/militia_weapons_workshop` | building | 1.25 | 0.5 | 0.623 | Albedo saturation (95th percentile HSV); Texel density |
| 14 | `ui/portraits/units/militia_cell` | portrait_unit | 1.33 | 0.463 | 0.618 | Edge density (gradient > 0.03); Albedo value (mean linear luminance) |
| 15 | `ui/portraits/units/sarim_rifles` | portrait_unit | 1.72 | 0.355 | 0.61 | Edge density (gradient > 0.03); Albedo value (mean linear luminance) |
| 16 | `textures/basalt_rock_tile` | ground_tile | 2.7 | 0.225 | 0.608 | Edge density (gradient > 0.03); Albedo value (mean linear luminance) |
| 17 | `textures/basalt_scree_tile` | ground_tile | 2.7 | 0.225 | 0.607 | Edge density (gradient > 0.03); Albedo value (mean linear luminance) |
| 18 | `meshes/rpg_team` | infantry | 0.943 | 0.639 | 0.602 | Baked light (ln top / underside, like colours); Edge density (gradient > 0.03) |
| 19 | `meshes/militia_cell` | infantry | 0.756 | 0.772 | 0.584 | Albedo saturation (95th percentile HSV); Edge density (gradient > 0.03) |
| 20 | `ui/portraits/units/lead/militia_cell` | portrait_unit | 1.25 | 0.463 | 0.577 | Edge density (gradient > 0.03); Albedo value (mean linear luminance) |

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

