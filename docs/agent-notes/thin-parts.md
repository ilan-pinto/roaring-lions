# Thin parts at play zoom (GH-3318, part of GH-943)

A report, read at dev `1676c8bc8`. No model, gate or threshold changes.

## Verdict

**Yes: rifle barrels, and the thinnest antennas and wires, draw under one pixel wide at the default zoom.** The line used here is 1.5 px, which is
`rts-art-direction`'s estimate of where a part starts to shimmer or vanish. It has not been measured.

- **Infantry weapons:** 20 of the 22 files with a weapon mesh have a thin stretch. A rifle barrel is about 5 cm across, which is
  0.8 px. The two without are the launcher teams `atgm_cell` and `manpad_team`.
- **Vehicles:** antennas, bars and small mounts. The thinnest long ones are a 1.4 m wire on `technical` (about 1 cm, under
  0.1 px), an antenna on `officer_armour` (2.7 cm, 0.4 px) and four 2.65 m bars on `veh_ambulance` (5.5 cm, 0.8 px). The Lavi's
  main barrel is about 20 cm across (3 px) and is not flagged.
- **Buildings:** the largest group by count (355 of 574), half of them under 4.8 cm (0.7 px). The longest are rails about 8 cm
  across (1.2 px), just under the line.
- **Zooming in helps but does not clear it:** at the closest zoom (2.5) the line is 4 cm, and 232 of the 574 stretches are still
  under it.

## How to read it

- Zoom 1, one device pixel to a CSS pixel. A display with two device pixels to a CSS pixel (the game's cap) draws every width
  twice as large, which puts the line at 5 cm.
- Widths come from the geometry, not from a captured frame. Anti-aliasing, lighting and contrast against what is behind are not
  in them, so this says what is narrow, not what a player loses.
- A part's thin stretch is its longest run under the line, so a rifle is listed for its barrel. A ring, a U or a sight beside a
  barrel reads as the distance between the two, so some thin parts are missed.
- A shell lying against a hull or a wall is listed though the surface behind it hides the gap. The building list is the most
  affected.

Re-read with `tools/node_modules/.bin/tsx tools/src/thin_parts.ts --write`, which rewrites everything under the marker and keeps
this head. Nothing gates the figures, so this page goes stale when a model changes.

<!-- numbers: generated below -->

194 shipped GLBs read (the campaign board left out), 102 with a weapon or metal mesh, 1770 shells.
**574** carry a thin stretch under 1.5 px (334 rows once identical ones are grouped); another
873 are under it somewhere but the stretch is too short or too stubby to count (under 3 px long, or under 4 times its width).
At zoom 1, 1.5 px is 9.9 cm; at the closest zoom, 2.5, it is 4.0 cm.

### By file

| file | shells | thin parts | longest thin stretch, px | narrowest, px | small details |
|---|---|---|---|---|---|
| buildings/hesco.glb | 60 | 60 | 35.8 | 0.37 | 0 |
| buildings/hesco_wreck.glb | 57 | 54 | 35.8 | 0.04 | 3 |
| buildings/apartment.glb | 49 | 41 | 48.4 | 0.25 | 7 |
| props/tunnel_vent_collapsed.glb | 82 | 36 | 7.0 | 0.05 | 46 |
| buildings/house.glb | 60 | 28 | 18.1 | 0.08 | 29 |
| buildings/kdf_aid_post_construction.glb | 41 | 27 | 37.1 | 0.71 | 0 |
| at_nlos_team.glb | 52 | 20 | 6.7 | 0.30 | 29 |
| buildings/kdf_intel_centre_construction.glb | 24 | 18 | 37.1 | 1.11 | 1 |
| buildings/kdf_forward_camp_construction.glb | 30 | 17 | 37.1 | 1.18 | 4 |
| buildings/kdf_medic_station_construction.glb | 24 | 17 | 37.1 | 1.18 | 0 |
| buildings/kdf_outpost_construction.glb | 21 | 17 | 37.1 | 1.18 | 0 |
| buildings/kdf_workshop_construction.glb | 26 | 17 | 37.1 | 1.18 | 4 |
| inf_medic_squad.glb | 45 | 14 | 26.2 | 0.38 | 31 |
| vehicles/aa_remetz.glb | 49 | 14 | 8.8 | 0.75 | 26 |
| vehicles/veh_ambulance.glb | 46 | 13 | 31.6 | 0.83 | 24 |
| buildings/kdf_aid_post.glb | 21 | 10 | 26.2 | 0.71 | 0 |
| buildings/house_lod1.glb | 11 | 9 | 45.9 | 1.18 | 0 |
| ugv_recon_dog.glb | 18 | 9 | 5.2 | 0.09 | 9 |
| mortar_team.glb | 32 | 8 | 14.1 | 0.50 | 24 |
| officer_fires.glb | 14 | 7 | 14.8 | 0.35 | 6 |
| recon_zikit.glb | 12 | 7 | 15.3 | 0.34 | 4 |
| vehicles/recon_drone.glb | 13 | 7 | 5.0 | 0.23 | 6 |
| buildings/clinic_wreck.glb | 28 | 5 | 31.1 | 0.38 | 22 |
| buildings/compound_gate_ns_wreck.glb | 54 | 5 | 11.2 | 0.60 | 40 |
| buildings/compound_gate_wreck.glb | 54 | 5 | 11.2 | 0.60 | 40 |
| inf_grenadier.glb | 62 | 5 | 4.0 | 0.41 | 53 |
| officer_engineer.glb | 10 | 5 | 17.9 | 0.35 | 5 |
| sniper_team.glb | 9 | 5 | 5.2 | 0.56 | 3 |
| vehicles/air_medevac_heli.glb | 15 | 5 | 10.6 | 0.29 | 8 |
| vehicles/heli_peten.glb | 13 | 5 | 20.7 | 0.36 | 6 |
| vehicles/mbt_lavi.glb | 27 | 5 | 12.1 | 0.56 | 11 |
| vehicles/officer_armour.glb | 14 | 5 | 24.7 | 0.41 | 2 |
| officer_infantry.glb | 9 | 4 | 11.1 | 0.35 | 5 |
| buildings/clinic.glb | 36 | 3 | 9.6 | 0.18 | 32 |
| buildings/hall.glb | 14 | 3 | 21.9 | 0.18 | 5 |
| buildings/militia_field_clinic_wreck.glb | 7 | 3 | 13.6 | 0.02 | 4 |
| inf_squad.glb | 5 | 3 | 5.6 | 0.71 | 2 |
| rpg_team.glb | 3 | 3 | 7.9 | 0.65 | 0 |
| sarim_rifles.glb | 3 | 3 | 3.3 | 0.85 | 0 |
| vehicles/apc_eitan.glb | 21 | 3 | 7.8 | 0.62 | 8 |
| vehicles/apc_kipod.glb | 21 | 3 | 7.8 | 0.62 | 8 |
| vehicles/heli_peten_gunship.glb | 11 | 3 | 3.5 | 0.36 | 3 |
| vehicles/technical.glb | 10 | 3 | 16.6 | 0.07 | 4 |
| breach_team.glb | 3 | 2 | 4.7 | 0.96 | 0 |
| buildings/concertina_wire_wreck.glb | 2 | 2 | 20.9 | 1.35 | 0 |
| buildings/concertina_wire.glb | 2 | 2 | 19.6 | 1.38 | 0 |
| buildings/hall_wreck.glb | 15 | 2 | 10.4 | 0.48 | 13 |
| buildings/kdf_intel_centre_wreck.glb | 3 | 2 | 23.8 | 1.08 | 0 |
| buildings/kdf_intel_centre.glb | 3 | 2 | 26.9 | 1.10 | 0 |
| buildings/militia_field_clinic.glb | 7 | 2 | 9.6 | 0.37 | 5 |
| demo_squad.glb | 8 | 2 | 4.0 | 0.90 | 6 |
| militia_cell.glb | 2 | 2 | 3.3 | 0.85 | 0 |
| moto_rpg.glb | 8 | 2 | 7.2 | 0.35 | 2 |
| recoilless_team.glb | 3 | 2 | 7.0 | 0.66 | 1 |
| vehicles/jeep_shoded.glb | 28 | 2 | 14.2 | 0.71 | 15 |
| vehicles/mbt_lavi_camo.glb | 5 | 2 | 9.2 | 0.59 | 2 |
| yahalom_squad.glb | 8 | 2 | 3.9 | 0.91 | 6 |
| at_team.glb | 8 | 1 | 4.5 | 0.98 | 5 |
| buildings/compound_gate_ns.glb | 79 | 1 | 15.0 | 0.70 | 62 |
| buildings/compound_gate.glb | 79 | 1 | 15.0 | 0.70 | 62 |
| buildings/kdf_forward_camp_wreck.glb | 16 | 1 | 13.2 | 1.04 | 5 |
| buildings/kdf_forward_camp.glb | 14 | 1 | 14.4 | 0.99 | 5 |
| mortar_crew.glb | 3 | 1 | 3.8 | 0.92 | 2 |
| props/satellite_dish.glb | 2 | 1 | 6.2 | 0.32 | 1 |
| vehicles/attack_drone.glb | 2 | 1 | 4.4 | 1.16 | 1 |
| vehicles/ifv_namer.glb | 20 | 1 | 3.6 | 1.00 | 11 |
| vehicles/paramotor.glb | 2 | 1 | 6.8 | 0.75 | 1 |
| vehicles/rocket_battery.glb | 20 | 1 | 5.7 | 0.37 | 18 |
| vehicles/scout_shachaf.glb | 18 | 1 | 6.6 | 0.99 | 10 |
| atgm_cell.glb | 2 | 0 | - | - | 2 |
| buildings/kdf_aid_post_wreck.glb | 29 | 0 | - | - | 0 |
| buildings/kdf_medic_station_wreck.glb | 3 | 0 | - | - | 0 |
| buildings/kdf_medic_station.glb | 3 | 0 | - | - | 0 |
| buildings/kdf_outpost_wreck.glb | 2 | 0 | - | - | 2 |
| buildings/kdf_outpost.glb | 2 | 0 | - | - | 2 |
| buildings/kdf_workshop_wreck.glb | 7 | 0 | - | - | 4 |
| buildings/kdf_workshop.glb | 4 | 0 | - | - | 4 |
| buildings/militia_firing_position_wreck.glb | 9 | 0 | - | - | 3 |
| buildings/militia_firing_position.glb | 8 | 0 | - | - | 0 |
| buildings/militia_observation_post_wreck.glb | 2 | 0 | - | - | 2 |
| buildings/militia_observation_post.glb | 2 | 0 | - | - | 2 |
| buildings/rubble_barricade_wreck.glb | 1 | 0 | - | - | 0 |
| buildings/rubble_barricade.glb | 2 | 0 | - | - | 0 |
| buildings/t_wall_wreck.glb | 20 | 0 | - | - | 20 |
| buildings/t_wall.glb | 28 | 0 | - | - | 28 |
| buildings/warehouse_wreck.glb | 15 | 0 | - | - | 15 |
| buildings/warehouse.glb | 1 | 0 | - | - | 0 |
| civilians/farm_worker.glb | 1 | 0 | - | - | 1 |
| civilians/office_worker.glb | 6 | 0 | - | - | 6 |
| digger_crew.glb | 1 | 0 | - | - | 1 |
| manpad_team.glb | 2 | 0 | - | - | 0 |
| props/tunnel_vent.glb | 1 | 0 | - | - | 1 |
| props/water_tank.glb | 1 | 0 | - | - | 0 |
| props/wrecked_car.glb | 2 | 0 | - | - | 2 |
| vehicles/demo_tzav.glb | 2 | 0 | - | - | 0 |
| vehicles/drone_swarm.glb | 14 | 0 | - | - | 14 |
| vehicles/gun_truck.glb | 10 | 0 | - | - | 9 |
| vehicles/heli_yanshuf.glb | 1 | 0 | - | - | 1 |
| vehicles/loiter_drone.glb | 1 | 0 | - | - | 1 |
| vehicles/spg_cluster.glb | 10 | 0 | - | - | 2 |
| vehicles/spg_long_range.glb | 2 | 0 | - | - | 1 |
| wounded_kdf.glb | 3 | 0 | - | - | 3 |

### Every thin part, longest thin stretch first

| rank | file | part (node) | count | shell m | height m | thin m | thin px | width cm | width px | width px at 2.5 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | buildings/apartment.glb | metal | 1 | 3.70 | 21.38 | 3.70 | 48.4 | 7.3 | 1.10 | 2.75 |
| 2 | buildings/apartment.glb | metal | 1 | 3.66 | 21.36 | 3.66 | 47.9 | 7.6 | 1.14 | 2.85 |
| 3 | buildings/apartment.glb | metal | 1 | 3.62 | 21.34 | 3.62 | 47.2 | 4.9 | 0.74 | 1.86 |
| 4 | buildings/apartment.glb | metal | 1 | 3.59 | 20.04 | 3.59 | 46.9 | 6.5 | 0.99 | 2.47 |
| 5 | buildings/apartment.glb | metal | 1 | 3.58 | 21.33 | 3.58 | 46.8 | 7.0 | 1.06 | 2.65 |
| 6 | buildings/apartment.glb | metal | 1 | 3.57 | 20.04 | 3.57 | 46.6 | 7.5 | 1.13 | 2.82 |
| 7 | buildings/house_lod1.glb | metal | 1 | 3.51 | 10.96 | 3.51 | 45.9 | 9.2 | 1.38 | 3.46 |
| 8 | buildings/apartment.glb | metal | 1 | 3.47 | 21.50 | 3.47 | 45.4 | 5.1 | 0.76 | 1.91 |
| 9 | buildings/apartment.glb | metal | 1 | 3.45 | 21.48 | 3.45 | 45.1 | 7.2 | 1.09 | 2.73 |
| 10 | buildings/apartment.glb | metal | 1 | 3.39 | 21.46 | 3.39 | 44.3 | 6.6 | 1.00 | 2.49 |
| 11 | buildings/apartment.glb | metal | 1 | 3.38 | 21.44 | 3.38 | 44.2 | 7.4 | 1.11 | 2.77 |
| 12 | buildings/kdf_workshop_construction.glb | metal | 1 | 2.60 | 1.60 | 2.60 | 37.1 | 7.8 | 1.18 | 2.94 |
| 13 | buildings/kdf_aid_post_construction.glb | metal | 1 | 2.60 | 1.60 | 2.60 | 37.1 | 7.8 | 1.17 | 2.93 |
| 14 | buildings/kdf_forward_camp_construction.glb | metal | 1 | 2.60 | 1.60 | 2.60 | 37.1 | 7.8 | 1.18 | 2.94 |
| 15 | buildings/kdf_intel_centre_construction.glb | metal | 1 | 2.60 | 1.60 | 2.60 | 37.1 | 7.8 | 1.18 | 2.94 |
| 16 | buildings/kdf_outpost_construction.glb | metal | 1 | 2.60 | 1.60 | 2.60 | 37.1 | 7.8 | 1.18 | 2.94 |
| 17 | buildings/kdf_medic_station_construction.glb | metal | 1 | 2.60 | 1.60 | 2.60 | 37.1 | 7.8 | 1.18 | 2.94 |
| 18 | buildings/hesco.glb | metal | 12 | 3.00 | 1.03 | 3.00 | 35.8 | 2.7 | 0.41 | 1.02 |
| 19 | buildings/hesco_wreck.glb | metal.001 | 2 | 3.00 | 0.05 | 3.00 | 35.8 | 2.6 | 0.39 | 0.97 |
| 20 | vehicles/veh_ambulance.glb | medical_metal | 4 | 2.65 | 4.42 | 2.65 | 31.6 | 5.5 | 0.83 | 2.07 |
| 21 | buildings/clinic_wreck.glb | metal | 1 | 2.82 | 1.22 | 2.58 | 31.1 | 5.0 | 0.75 | 1.89 |
| 22 | buildings/hesco_wreck.glb | metal.001 | 5 | 2.58 | 0.35 | 2.58 | 30.8 | 0.3 | 0.04 | 0.10 |
| 23 | buildings/apartment.glb | metal | 1 | 2.14 | 20.78 | 2.14 | 27.9 | 7.7 | 1.16 | 2.90 |
| 24 | buildings/apartment.glb | metal | 1 | 2.09 | 20.80 | 2.09 | 27.2 | 7.1 | 1.07 | 2.68 |
| 25 | buildings/apartment.glb | metal | 1 | 2.06 | 20.80 | 2.06 | 26.9 | 7.8 | 1.17 | 2.92 |
| 26 | buildings/kdf_intel_centre.glb | metal | 1 | 6.18 | 6.06 | 2.05 | 26.9 | 7.3 | 1.10 | 2.74 |
| 27 | buildings/apartment.glb | metal | 1 | 2.04 | 20.59 | 2.04 | 26.6 | 7.0 | 1.06 | 2.64 |
| 28 | buildings/apartment.glb | metal | 1 | 2.02 | 20.57 | 2.02 | 26.4 | 7.7 | 1.16 | 2.91 |
| 29 | buildings/kdf_aid_post_construction.glb | metal | 2 | 2.20 | 0.10 | 2.20 | 26.2 | 6.9 | 1.05 | 2.62 |
| 30 | buildings/kdf_aid_post.glb | metal | 2 | 2.20 | 0.10 | 2.20 | 26.2 | 6.9 | 1.05 | 2.62 |
| 31 | inf_medic_squad.glb | metal | 2 | 2.20 | 0.98 | 2.20 | 26.2 | 3.9 | 0.59 | 1.48 |
| 32 | buildings/apartment.glb | metal | 1 | 2.00 | 20.66 | 2.00 | 26.1 | 8.3 | 1.25 | 3.12 |
| 33 | buildings/apartment.glb | metal | 1 | 1.92 | 20.73 | 1.92 | 25.1 | 7.6 | 1.15 | 2.87 |
| 34 | buildings/apartment.glb | metal | 1 | 1.91 | 20.68 | 1.91 | 24.9 | 7.7 | 1.16 | 2.89 |
| 35 | buildings/apartment.glb | metal | 1 | 1.90 | 20.64 | 1.90 | 24.8 | 7.1 | 1.07 | 2.67 |
| 36 | vehicles/officer_armour.glb | turret_metal | 2 | 1.89 | 3.24 | 1.89 | 24.7 | 2.7 | 0.41 | 1.03 |
| 37 | buildings/apartment.glb | metal | 1 | 1.87 | 20.50 | 1.87 | 24.4 | 7.7 | 1.16 | 2.91 |
| 38 | buildings/apartment.glb | metal | 1 | 1.86 | 20.51 | 1.86 | 24.2 | 7.2 | 1.09 | 2.72 |
| 39 | buildings/apartment.glb | metal | 1 | 1.85 | 20.69 | 1.85 | 24.2 | 7.0 | 1.05 | 2.63 |
| 40 | buildings/apartment.glb | metal | 1 | 1.85 | 20.67 | 1.85 | 24.1 | 7.1 | 1.06 | 2.66 |
| 41 | buildings/apartment.glb | metal | 1 | 1.84 | 20.68 | 1.84 | 24.0 | 7.0 | 1.06 | 2.65 |
| 42 | buildings/kdf_intel_centre_wreck.glb | metal | 1 | 6.18 | 4.30 | 1.97 | 23.8 | 7.2 | 1.08 | 2.70 |
| 43 | buildings/kdf_outpost_construction.glb | metal | 16 | 1.95 | 4.30 | 1.95 | 23.3 | 9.7 | 1.46 | 3.65 |
| 44 | buildings/kdf_medic_station_construction.glb | metal | 16 | 1.95 | 4.30 | 1.95 | 23.3 | 9.7 | 1.46 | 3.66 |
| 45 | buildings/kdf_intel_centre_construction.glb | metal | 16 | 1.95 | 4.30 | 1.95 | 23.3 | 9.7 | 1.46 | 3.64 |
| 46 | buildings/kdf_workshop_construction.glb | metal | 16 | 1.95 | 4.30 | 1.95 | 23.3 | 9.7 | 1.46 | 3.65 |
| 47 | buildings/kdf_forward_camp_construction.glb | metal | 16 | 1.95 | 4.30 | 1.95 | 23.3 | 9.7 | 1.46 | 3.65 |
| 48 | buildings/kdf_aid_post_construction.glb | metal | 16 | 1.95 | 4.30 | 1.95 | 23.3 | 9.7 | 1.46 | 3.65 |
| 49 | buildings/apartment.glb | metal | 1 | 1.70 | 20.41 | 1.70 | 22.2 | 7.5 | 1.13 | 2.84 |
| 50 | buildings/apartment.glb | metal | 1 | 1.69 | 20.61 | 1.69 | 22.1 | 8.2 | 1.24 | 3.11 |
| 51 | buildings/hall.glb | metal | 1 | 2.18 | 3.26 | 1.82 | 21.9 | 1.2 | 0.18 | 0.46 |
| 52 | buildings/apartment.glb | metal | 1 | 1.61 | 20.36 | 1.61 | 21.1 | 7.5 | 1.13 | 2.82 |
| 53 | buildings/concertina_wire_wreck.glb | metal | 1 | 1.50 | 0.59 | 1.50 | 20.9 | 9.0 | 1.35 | 3.39 |
| 54 | vehicles/heli_peten.glb | kit_firepower_2_hull_metal | 1 | 1.81 | 0.12 | 1.73 | 20.7 | 8.3 | 1.25 | 3.13 |
| 55 | buildings/hall.glb | metal | 1 | 1.67 | 3.14 | 1.67 | 19.9 | 1.8 | 0.27 | 0.67 |
| 56 | buildings/concertina_wire_wreck.glb | metal | 1 | 1.50 | 0.75 | 1.50 | 19.6 | 9.1 | 1.38 | 3.45 |
| 57 | buildings/concertina_wire.glb | metal | 2 | 1.50 | 0.75 | 1.50 | 19.6 | 9.1 | 1.38 | 3.45 |
| 58 | buildings/apartment.glb | metal | 1 | 1.50 | 20.46 | 1.50 | 19.6 | 7.8 | 1.18 | 2.95 |
| 59 | buildings/apartment.glb | metal | 1 | 1.48 | 20.30 | 1.48 | 19.3 | 7.3 | 1.10 | 2.75 |
| 60 | buildings/apartment.glb | metal | 1 | 1.45 | 20.43 | 1.45 | 19.0 | 7.3 | 1.09 | 2.73 |
| 61 | buildings/house.glb | metal | 1 | 1.39 | 10.42 | 1.39 | 18.1 | 3.6 | 0.55 | 1.37 |
| 62 | officer_engineer.glb | metal | 1 | 1.30 | 0.75 | 1.30 | 17.9 | 4.3 | 0.65 | 1.62 |
| 63 | buildings/apartment.glb | metal | 1 | 1.36 | 20.25 | 1.36 | 17.8 | 6.9 | 1.04 | 2.60 |
| 64 | buildings/house.glb | metal | 1 | 1.36 | 10.42 | 1.36 | 17.8 | 3.7 | 0.55 | 1.38 |
| 65 | buildings/house.glb | metal | 1 | 1.36 | 10.42 | 1.36 | 17.7 | 3.2 | 0.49 | 1.22 |
| 66 | buildings/house.glb | metal | 1 | 1.35 | 10.42 | 1.35 | 17.7 | 3.5 | 0.53 | 1.33 |
| 67 | buildings/house_lod1.glb | metal | 4 | 1.35 | 9.87 | 1.35 | 17.6 | 9.1 | 1.37 | 3.43 |
| 68 | buildings/house.glb | metal | 1 | 1.32 | 10.38 | 1.32 | 17.3 | 3.7 | 0.56 | 1.41 |
| 69 | buildings/house.glb | metal | 1 | 4.80 | 9.46 | 1.41 | 16.9 | 0.5 | 0.08 | 0.20 |
| 70 | buildings/apartment.glb | metal | 2 | 1.27 | 20.20 | 1.27 | 16.6 | 7.1 | 1.07 | 2.67 |
| 71 | vehicles/technical.glb | hull_metal | 1 | 1.39 | 0.63 | 1.39 | 16.6 | 0.5 | 0.07 | 0.18 |
| 72 | buildings/apartment.glb | metal | 1 | 1.26 | 20.19 | 1.26 | 16.5 | 6.6 | 0.99 | 2.48 |
| 73 | buildings/apartment.glb | metal | 1 | 1.25 | 20.36 | 1.25 | 16.3 | 7.0 | 1.05 | 2.63 |
| 74 | buildings/apartment.glb | metal | 1 | 1.25 | 21.00 | 1.25 | 16.3 | 5.2 | 0.78 | 1.95 |
| 75 | buildings/house.glb | metal | 1 | 1.23 | 10.36 | 1.23 | 16.0 | 3.4 | 0.51 | 1.26 |
| 76 | buildings/kdf_aid_post_construction.glb | metal | 6 | 1.21 | 0.86 | 1.21 | 16.0 | 4.7 | 0.71 | 1.78 |
| 77 | buildings/kdf_aid_post.glb | metal | 6 | 1.21 | 0.86 | 1.21 | 16.0 | 4.7 | 0.71 | 1.78 |
| 78 | buildings/kdf_aid_post_construction.glb | metal | 2 | 1.21 | 0.86 | 1.21 | 16.0 | 4.8 | 0.72 | 1.80 |
| 79 | buildings/kdf_aid_post.glb | metal | 2 | 1.21 | 0.86 | 1.21 | 16.0 | 4.8 | 0.72 | 1.80 |
| 80 | buildings/house.glb | metal | 1 | 1.22 | 10.35 | 1.22 | 16.0 | 3.8 | 0.57 | 1.43 |
| 81 | buildings/house.glb | metal | 1 | 1.22 | 10.35 | 1.22 | 16.0 | 3.7 | 0.55 | 1.38 |
| 82 | buildings/apartment.glb | metal | 1 | 4.68 | 19.89 | 1.34 | 16.0 | 8.9 | 1.34 | 3.35 |
| 83 | buildings/house.glb | metal | 1 | 1.18 | 10.32 | 1.18 | 15.4 | 3.8 | 0.58 | 1.44 |
| 84 | vehicles/technical.glb | hull_metal | 1 | 1.53 | 0.60 | 1.29 | 15.4 | 7.5 | 1.12 | 2.81 |
| 85 | recon_zikit.glb | metal | 3 | 1.16 | 0.56 | 1.16 | 15.3 | 2.3 | 0.34 | 0.86 |
| 86 | buildings/house.glb | metal | 2 | 1.17 | 10.33 | 1.17 | 15.3 | 4.1 | 0.62 | 1.56 |
| 87 | buildings/compound_gate.glb | leaf_l_metal | 1 | 1.15 | 0.62 | 1.15 | 15.0 | 4.6 | 0.70 | 1.74 |
| 88 | buildings/compound_gate_ns.glb | leaf_l_metal | 1 | 1.15 | 0.62 | 1.15 | 15.0 | 4.6 | 0.70 | 1.74 |
| 89 | officer_fires.glb | metal | 1 | 1.11 | 0.51 | 1.11 | 14.8 | 3.4 | 0.51 | 1.29 |
| 90 | officer_fires.glb | metal | 2 | 1.11 | 0.51 | 1.11 | 14.8 | 3.5 | 0.53 | 1.32 |
| 91 | buildings/house.glb | metal | 1 | 1.19 | 9.70 | 1.05 | 14.7 | 5.1 | 0.77 | 1.92 |
| 92 | buildings/hesco.glb | metal | 32 | 1.10 | 0.55 | 1.10 | 14.4 | 2.5 | 0.37 | 0.93 |
| 93 | buildings/kdf_forward_camp.glb | metal | 1 | 1.10 | 4.45 | 1.10 | 14.4 | 6.5 | 0.99 | 2.46 |
| 94 | buildings/house.glb | metal | 1 | 1.10 | 10.29 | 1.10 | 14.3 | 3.8 | 0.57 | 1.42 |
| 95 | vehicles/jeep_shoded.glb | kit_firepower_3_hull_metal | 1 | 1.35 | 2.39 | 1.19 | 14.2 | 9.8 | 1.48 | 3.70 |
| 96 | mortar_team.glb | weapon | 1 | 1.06 | 0.63 | 1.06 | 14.1 | 8.2 | 1.24 | 3.09 |
| 97 | buildings/apartment.glb | metal | 1 | 1.08 | 20.27 | 1.08 | 14.1 | 6.4 | 0.96 | 2.40 |
| 98 | inf_medic_squad.glb | metal | 4 | 1.08 | 1.51 | 1.08 | 14.1 | 2.8 | 0.42 | 1.06 |
| 99 | buildings/house.glb | metal | 1 | 1.06 | 10.27 | 1.06 | 13.8 | 4.4 | 0.66 | 1.64 |
| 100 | buildings/house.glb | metal | 1 | 1.06 | 10.27 | 1.06 | 13.8 | 3.9 | 0.58 | 1.45 |
| 101 | buildings/militia_field_clinic_wreck.glb | metal | 1 | 0.95 | 2.15 | 0.95 | 13.6 | 1.4 | 0.22 | 0.54 |
| 102 | buildings/house.glb | metal | 1 | 1.03 | 10.26 | 1.03 | 13.4 | 3.9 | 0.59 | 1.47 |
| 103 | buildings/house.glb | metal | 1 | 1.01 | 10.25 | 1.01 | 13.2 | 3.6 | 0.54 | 1.35 |
| 104 | buildings/kdf_forward_camp_wreck.glb | metal | 1 | 1.10 | 0.94 | 1.10 | 13.2 | 6.9 | 1.04 | 2.60 |
| 105 | buildings/house_lod1.glb | metal | 2 | 1.00 | 10.20 | 1.00 | 13.1 | 7.8 | 1.18 | 2.95 |
| 106 | buildings/house_lod1.glb | metal | 2 | 1.00 | 10.20 | 1.00 | 13.1 | 7.9 | 1.19 | 2.96 |
| 107 | buildings/house.glb | metal | 1 | 1.00 | 10.24 | 1.00 | 13.0 | 3.7 | 0.56 | 1.40 |
| 108 | buildings/apartment.glb | metal | 1 | 0.91 | 15.70 | 0.91 | 12.9 | 9.3 | 1.40 | 3.49 |
| 109 | buildings/house.glb | metal | 1 | 0.99 | 10.24 | 0.99 | 12.9 | 3.9 | 0.58 | 1.46 |
| 110 | buildings/hesco_wreck.glb | metal.001 | 2 | 1.08 | 0.06 | 1.08 | 12.9 | 2.6 | 0.39 | 0.97 |
| 111 | buildings/hesco.glb | metal | 12 | 1.08 | 1.08 | 1.08 | 12.8 | 2.7 | 0.41 | 1.02 |
| 112 | buildings/hesco.glb | metal | 4 | 0.98 | 0.49 | 0.98 | 12.8 | 2.5 | 0.37 | 0.93 |
| 113 | buildings/hesco_wreck.glb | metal.001 | 1 | 1.06 | 0.29 | 1.06 | 12.6 | 1.1 | 0.17 | 0.42 |
| 114 | buildings/house.glb | metal | 1 | 0.95 | 10.22 | 0.95 | 12.4 | 4.3 | 0.64 | 1.61 |
| 115 | buildings/house.glb | metal | 1 | 0.94 | 10.21 | 0.94 | 12.3 | 3.9 | 0.59 | 1.47 |
| 116 | vehicles/mbt_lavi.glb | kit_firepower_2_turret_metal | 1 | 1.05 | 2.63 | 0.93 | 12.1 | 5.7 | 0.86 | 2.14 |
| 117 | buildings/clinic_wreck.glb | metal | 1 | 2.48 | 0.70 | 1.01 | 12.1 | 2.8 | 0.42 | 1.05 |
| 118 | recon_zikit.glb | metal | 1 | 0.90 | 1.60 | 0.90 | 11.8 | 2.3 | 0.35 | 0.87 |
| 119 | buildings/hesco_wreck.glb | metal.001 | 4 | 0.97 | 0.41 | 0.97 | 11.7 | 0.3 | 0.04 | 0.11 |
| 120 | buildings/compound_gate_wreck.glb | metal | 1 | 0.81 | 0.57 | 0.81 | 11.2 | 4.0 | 0.61 | 1.52 |
| 121 | buildings/compound_gate_ns_wreck.glb | metal | 1 | 0.81 | 0.57 | 0.81 | 11.2 | 4.1 | 0.61 | 1.53 |
| 122 | officer_engineer.glb | metal | 1 | 0.85 | 1.84 | 0.85 | 11.1 | 2.3 | 0.35 | 0.87 |
| 123 | officer_infantry.glb | metal | 1 | 0.85 | 1.86 | 0.85 | 11.1 | 2.3 | 0.35 | 0.88 |
| 124 | officer_fires.glb | metal | 1 | 0.85 | 1.86 | 0.85 | 11.1 | 2.3 | 0.35 | 0.87 |
| 125 | mortar_team.glb | weapon | 1 | 1.02 | 1.59 | 0.80 | 10.8 | 8.2 | 1.24 | 3.11 |
| 126 | vehicles/officer_armour.glb | turret_metal | 1 | 0.83 | 5.25 | 0.83 | 10.8 | 6.8 | 1.03 | 2.57 |
| 127 | vehicles/air_medevac_heli.glb | medevac_metal | 1 | 0.89 | 1.24 | 0.89 | 10.6 | 5.1 | 0.77 | 1.93 |
| 128 | buildings/hall_wreck.glb | metal | 1 | 1.81 | 0.06 | 0.87 | 10.4 | 3.2 | 0.48 | 1.20 |
| 129 | buildings/apartment.glb | metal | 1 | 0.79 | 20.72 | 0.79 | 10.4 | 7.0 | 1.05 | 2.63 |
| 130 | buildings/house.glb | metal | 1 | 0.79 | 10.14 | 0.79 | 10.3 | 4.0 | 0.61 | 1.52 |
| 131 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.86 | 0.28 | 0.86 | 10.3 | 2.6 | 0.39 | 0.97 |
| 132 | buildings/hall_wreck.glb | metal | 1 | 1.17 | 0.04 | 0.84 | 10.0 | 5.0 | 0.75 | 1.88 |
| 133 | buildings/militia_field_clinic.glb | metal | 1 | 0.67 | 4.71 | 0.67 | 9.6 | 2.4 | 0.37 | 0.92 |
| 134 | buildings/clinic.glb | metal | 1 | 0.67 | 4.71 | 0.67 | 9.6 | 2.4 | 0.37 | 0.92 |
| 135 | buildings/house.glb | metal | 1 | 0.73 | 10.11 | 0.73 | 9.5 | 3.6 | 0.54 | 1.36 |
| 136 | vehicles/mbt_lavi_camo.glb | turret_metal | 1 | 0.69 | 2.55 | 0.69 | 9.2 | 4.5 | 0.68 | 1.70 |
| 137 | vehicles/mbt_lavi.glb | turret_metal | 1 | 0.69 | 2.55 | 0.69 | 9.2 | 4.5 | 0.68 | 1.70 |
| 138 | vehicles/officer_armour.glb | turret_metal | 1 | 0.69 | 2.55 | 0.69 | 9.2 | 4.5 | 0.68 | 1.70 |
| 139 | vehicles/aa_remetz.glb | turret_metal | 4 | 0.74 | 4.05 | 0.74 | 8.8 | 5.0 | 0.75 | 1.88 |
| 140 | buildings/clinic_wreck.glb | metal | 1 | 3.35 | 3.72 | 0.68 | 8.1 | 4.8 | 0.72 | 1.79 |
| 141 | buildings/house.glb | metal | 1 | 0.79 | 10.46 | 0.67 | 8.1 | 4.7 | 0.72 | 1.79 |
| 142 | vehicles/air_medevac_heli.glb | medevac_metal | 2 | 0.57 | 0.64 | 0.57 | 8.0 | 3.6 | 0.54 | 1.34 |
| 143 | rpg_team.glb | weapon | 1 | 1.27 | 1.39 | 0.56 | 7.9 | 6.6 | 1.00 | 2.49 |
| 144 | vehicles/apc_kipod.glb | turret_metal | 1 | 1.65 | 3.78 | 0.64 | 7.8 | 9.3 | 1.40 | 3.50 |
| 145 | vehicles/apc_eitan.glb | turret_metal | 1 | 1.65 | 3.16 | 0.64 | 7.8 | 9.3 | 1.40 | 3.50 |
| 146 | moto_rpg.glb | weapon | 1 | 1.27 | 1.33 | 0.56 | 7.2 | 6.6 | 1.00 | 2.50 |
| 147 | buildings/hesco_wreck.glb | metal.001 | 2 | 0.54 | 0.26 | 0.54 | 7.2 | 2.6 | 0.39 | 0.97 |
| 148 | recoilless_team.glb | weapon | 1 | 1.10 | 1.01 | 0.59 | 7.0 | 6.5 | 0.98 | 2.44 |
| 149 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.59 | 0.27 | 0.59 | 7.0 | 1.2 | 0.18 | 0.44 |
| 150 | inf_medic_squad.glb | metal | 2 | 0.59 | 0.95 | 0.59 | 7.0 | 2.6 | 0.39 | 0.97 |
| 151 | buildings/hesco_wreck.glb | metal.001 | 2 | 0.53 | 0.25 | 0.53 | 7.0 | 2.4 | 0.37 | 0.91 |
| 152 | vehicles/paramotor.glb | rigging_cut | 1 | 1.62 | 1.07 | 0.57 | 6.8 | 5.0 | 0.75 | 1.87 |
| 153 | vehicles/aa_remetz.glb | turret_metal | 10 | 0.52 | 4.34 | 0.52 | 6.8 | 7.6 | 1.14 | 2.85 |
| 154 | buildings/clinic.glb | metal | 1 | 0.56 | 4.88 | 0.56 | 6.8 | 1.5 | 0.23 | 0.56 |
| 155 | at_nlos_team.glb | metal | 1 | 0.57 | 0.01 | 0.57 | 6.7 | 2.0 | 0.30 | 0.76 |
| 156 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.56 | 0.32 | 0.56 | 6.7 | 3.8 | 0.57 | 1.42 |
| 157 | vehicles/scout_shachaf.glb | turret_metal | 1 | 1.16 | 2.44 | 0.54 | 6.6 | 6.5 | 0.99 | 2.47 |
| 158 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.50 | 0.24 | 0.50 | 6.6 | 2.4 | 0.37 | 0.92 |
| 159 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.49 | 0.24 | 0.49 | 6.5 | 2.4 | 0.37 | 0.92 |
| 160 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.54 | 0.24 | 0.54 | 6.5 | 5.0 | 0.75 | 1.87 |
| 161 | vehicles/heli_peten.glb | kit_firepower_1_hull_metal | 1 | 0.54 | 0.22 | 0.54 | 6.4 | 8.8 | 1.33 | 3.33 |
| 162 | vehicles/air_medevac_heli.glb | medevac_metal | 1 | 0.54 | 1.17 | 0.54 | 6.4 | 2.9 | 0.43 | 1.08 |
| 163 | buildings/house.glb | metal | 1 | 0.49 | 7.60 | 0.49 | 6.4 | 6.1 | 0.93 | 2.31 |
| 164 | at_nlos_team.glb | metal | 1 | 0.47 | 0.25 | 0.47 | 6.2 | 2.2 | 0.33 | 0.84 |
| 165 | props/satellite_dish.glb | metal | 1 | 0.99 | 0.51 | 0.47 | 6.2 | 2.1 | 0.32 | 0.80 |
| 166 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.52 | 0.30 | 0.52 | 6.2 | 3.3 | 0.50 | 1.26 |
| 167 | vehicles/mbt_lavi.glb | kit_firepower_2_turret_metal | 1 | 0.52 | 2.87 | 0.52 | 6.2 | 9.8 | 1.47 | 3.69 |
| 168 | vehicles/jeep_shoded.glb | hull_metal | 1 | 1.49 | 2.05 | 0.52 | 6.2 | 4.7 | 0.71 | 1.78 |
| 169 | buildings/kdf_intel_centre_construction.glb | metal | 1 | 0.72 | 3.77 | 0.47 | 6.2 | 7.3 | 1.11 | 2.76 |
| 170 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.52 | 0.31 | 0.52 | 6.2 | 0.3 | 0.05 | 0.13 |
| 171 | mortar_team.glb | weapon | 1 | 0.62 | 1.45 | 0.44 | 6.1 | 6.0 | 0.91 | 2.27 |
| 172 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.46 | 0.22 | 0.46 | 6.0 | 2.5 | 0.37 | 0.93 |
| 173 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.50 | 0.29 | 0.50 | 5.9 | 2.6 | 0.39 | 0.97 |
| 174 | buildings/militia_field_clinic.glb | metal | 1 | 1.01 | 5.05 | 0.49 | 5.9 | 6.3 | 0.95 | 2.37 |
| 175 | vehicles/rocket_battery.glb | hull_metal | 1 | 0.48 | 1.15 | 0.48 | 5.7 | 2.4 | 0.37 | 0.92 |
| 176 | buildings/clinic_wreck.glb | metal | 1 | 3.44 | 2.87 | 0.48 | 5.7 | 4.7 | 0.72 | 1.79 |
| 177 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.43 | 0.21 | 0.43 | 5.6 | 2.5 | 0.37 | 0.93 |
| 178 | mortar_team.glb | weapon | 1 | 0.84 | 1.09 | 0.39 | 5.6 | 4.8 | 0.73 | 1.82 |
| 179 | inf_squad.glb | weapon | 1 | 0.82 | 1.15 | 0.39 | 5.6 | 4.9 | 0.75 | 1.87 |
| 180 | mortar_team.glb | weapon | 1 | 0.82 | 1.14 | 0.39 | 5.5 | 4.9 | 0.75 | 1.87 |
| 181 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.42 | 0.21 | 0.42 | 5.5 | 1.9 | 0.28 | 0.70 |
| 182 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.46 | 0.31 | 0.46 | 5.5 | 2.6 | 0.39 | 0.98 |
| 183 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.45 | 0.25 | 0.45 | 5.4 | 2.4 | 0.36 | 0.91 |
| 184 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.41 | 0.20 | 0.41 | 5.4 | 1.2 | 0.18 | 0.46 |
| 185 | at_nlos_team.glb | metal | 1 | 0.45 | 0.30 | 0.45 | 5.4 | 3.0 | 0.45 | 1.13 |
| 186 | inf_squad.glb | weapon | 1 | 0.84 | 1.07 | 0.38 | 5.4 | 4.9 | 0.73 | 1.83 |
| 187 | buildings/kdf_intel_centre.glb | metal | 1 | 1.44 | 4.14 | 0.40 | 5.3 | 7.9 | 1.19 | 2.98 |
| 188 | buildings/hesco_wreck.glb | metal.001 | 4 | 0.45 | 0.49 | 0.45 | 5.3 | 0.3 | 0.04 | 0.10 |
| 189 | mortar_team.glb | weapon | 1 | 0.82 | 1.11 | 0.37 | 5.3 | 4.9 | 0.73 | 1.84 |
| 190 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.44 | 0.31 | 0.44 | 5.3 | 4.3 | 0.65 | 1.63 |
| 191 | buildings/compound_gate_wreck.glb | metal | 1 | 0.44 | 0.24 | 0.44 | 5.3 | 4.0 | 0.60 | 1.51 |
| 192 | buildings/compound_gate_ns_wreck.glb | metal | 1 | 0.44 | 0.24 | 0.44 | 5.3 | 4.0 | 0.60 | 1.51 |
| 193 | vehicles/officer_armour.glb | turret_metal | 1 | 0.40 | 3.51 | 0.40 | 5.3 | 3.9 | 0.59 | 1.48 |
| 194 | vehicles/mbt_lavi_camo.glb | turret_metal | 1 | 0.40 | 3.51 | 0.40 | 5.3 | 3.9 | 0.59 | 1.47 |
| 195 | vehicles/mbt_lavi.glb | turret_metal | 1 | 0.40 | 3.51 | 0.40 | 5.3 | 3.9 | 0.59 | 1.47 |
| 196 | buildings/compound_gate_ns_wreck.glb | metal | 1 | 0.44 | 0.37 | 0.44 | 5.3 | 4.6 | 0.69 | 1.74 |
| 197 | buildings/compound_gate_wreck.glb | metal | 1 | 0.44 | 0.37 | 0.44 | 5.3 | 4.6 | 0.70 | 1.74 |
| 198 | buildings/compound_gate_wreck.glb | metal | 1 | 0.44 | 0.33 | 0.44 | 5.2 | 4.8 | 0.72 | 1.81 |
| 199 | buildings/compound_gate_ns_wreck.glb | metal | 1 | 0.44 | 0.33 | 0.44 | 5.2 | 4.8 | 0.72 | 1.81 |
| 200 | ugv_recon_dog.glb | metal | 1 | 0.39 | 0.12 | 0.39 | 5.2 | 5.5 | 0.84 | 2.09 |
| 201 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.43 | 0.25 | 0.43 | 5.2 | 2.8 | 0.42 | 1.04 |
| 202 | sniper_team.glb | weapon | 1 | 1.26 | 0.26 | 0.43 | 5.2 | 3.7 | 0.56 | 1.41 |
| 203 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.42 | 0.20 | 0.42 | 5.1 | 1.1 | 0.16 | 0.40 |
| 204 | ugv_recon_dog.glb | metal | 1 | 0.39 | 0.30 | 0.39 | 5.1 | 5.1 | 0.76 | 1.91 |
| 205 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.43 | 0.31 | 0.43 | 5.1 | 1.0 | 0.15 | 0.37 |
| 206 | inf_squad.glb | weapon | 1 | 0.82 | 1.11 | 0.36 | 5.1 | 4.7 | 0.71 | 1.78 |
| 207 | vehicles/air_medevac_heli.glb | medevac_metal | 1 | 0.39 | 0.97 | 0.39 | 5.1 | 1.9 | 0.29 | 0.73 |
| 208 | ugv_recon_dog.glb | metal | 1 | 0.38 | 0.30 | 0.38 | 5.1 | 5.4 | 0.82 | 2.04 |
| 209 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.42 | 0.19 | 0.42 | 5.1 | 4.3 | 0.65 | 1.62 |
| 210 | ugv_recon_dog.glb | metal | 1 | 0.40 | 0.21 | 0.36 | 5.0 | 6.2 | 0.94 | 2.35 |
| 211 | vehicles/recon_drone.glb | hull_metal | 1 | 0.42 | 0.35 | 0.42 | 5.0 | 2.0 | 0.30 | 0.74 |
| 212 | vehicles/recon_drone.glb | hull_metal | 1 | 0.42 | 0.35 | 0.42 | 5.0 | 1.5 | 0.23 | 0.57 |
| 213 | buildings/apartment.glb | metal | 1 | 2.57 | 21.22 | 0.38 | 5.0 | 1.6 | 0.25 | 0.61 |
| 214 | vehicles/veh_ambulance.glb | medical_metal | 6 | 0.42 | 4.16 | 0.42 | 5.0 | 9.9 | 1.49 | 3.74 |
| 215 | buildings/hesco_wreck.glb | metal.001 | 2 | 0.38 | 0.19 | 0.38 | 5.0 | 2.5 | 0.37 | 0.93 |
| 216 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.38 | 0.19 | 0.38 | 5.0 | 5.0 | 0.76 | 1.89 |
| 217 | ugv_recon_dog.glb | metal | 1 | 0.40 | 0.20 | 0.36 | 4.9 | 6.1 | 0.91 | 2.28 |
| 218 | buildings/hall.glb | metal | 1 | 0.41 | 3.31 | 0.41 | 4.9 | 6.4 | 0.96 | 2.41 |
| 219 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.37 | 0.19 | 0.37 | 4.9 | 1.3 | 0.20 | 0.49 |
| 220 | ugv_recon_dog.glb | metal | 1 | 0.39 | 0.21 | 0.35 | 4.9 | 6.1 | 0.92 | 2.30 |
| 221 | buildings/hesco_wreck.glb | metal.001 | 4 | 0.41 | 0.44 | 0.41 | 4.9 | 0.3 | 0.04 | 0.10 |
| 222 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.37 | 0.18 | 0.37 | 4.9 | 2.5 | 0.37 | 0.93 |
| 223 | buildings/kdf_intel_centre_wreck.glb | metal | 1 | 1.44 | 2.90 | 0.40 | 4.8 | 7.8 | 1.18 | 2.94 |
| 224 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.37 | 0.17 | 0.37 | 4.8 | 4.5 | 0.67 | 1.68 |
| 225 | vehicles/recon_drone.glb | hull_metal | 1 | 0.41 | 0.35 | 0.41 | 4.8 | 1.8 | 0.27 | 0.69 |
| 226 | mortar_team.glb | weapon | 2 | 0.37 | 1.16 | 0.37 | 4.8 | 3.3 | 0.50 | 1.24 |
| 227 | vehicles/recon_drone.glb | hull_metal | 1 | 0.40 | 0.35 | 0.40 | 4.8 | 2.0 | 0.31 | 0.77 |
| 228 | ugv_recon_dog.glb | metal | 1 | 0.38 | 0.20 | 0.35 | 4.8 | 6.0 | 0.91 | 2.26 |
| 229 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.54 | 0.22 | 0.40 | 4.8 | 4.9 | 0.73 | 1.83 |
| 230 | buildings/house.glb | metal | 1 | 1.94 | 8.82 | 0.40 | 4.8 | 2.3 | 0.35 | 0.88 |
| 231 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.40 | 0.17 | 0.40 | 4.8 | 3.0 | 0.45 | 1.13 |
| 232 | at_nlos_team.glb | weapon | 2 | 0.34 | 1.22 | 0.34 | 4.7 | 6.2 | 0.93 | 2.32 |
| 233 | at_nlos_team.glb | weapon | 2 | 0.34 | 1.22 | 0.34 | 4.7 | 6.1 | 0.93 | 2.32 |
| 234 | buildings/hesco_wreck.glb | metal.001 | 3 | 0.36 | 0.18 | 0.36 | 4.7 | 2.5 | 0.37 | 0.92 |
| 235 | breach_team.glb | weapon | 2 | 0.85 | 1.17 | 0.34 | 4.7 | 6.4 | 0.96 | 2.41 |
| 236 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.39 | 0.30 | 0.39 | 4.7 | 5.9 | 0.90 | 2.24 |
| 237 | buildings/hesco_wreck.glb | metal.001 | 4 | 0.74 | 0.44 | 0.37 | 4.7 | 0.3 | 0.04 | 0.11 |
| 238 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.35 | 0.17 | 0.35 | 4.7 | 2.5 | 0.37 | 0.93 |
| 239 | sniper_team.glb | weapon | 2 | 0.33 | 1.26 | 0.33 | 4.6 | 5.1 | 0.77 | 1.93 |
| 240 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.38 | 0.30 | 0.38 | 4.6 | 2.0 | 0.30 | 0.76 |
| 241 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.38 | 0.35 | 0.38 | 4.6 | 3.7 | 0.55 | 1.38 |
| 242 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.34 | 0.16 | 0.34 | 4.5 | 2.4 | 0.37 | 0.92 |
| 243 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.34 | 0.16 | 0.34 | 4.5 | 2.5 | 0.37 | 0.93 |
| 244 | at_team.glb | weapon | 1 | 0.85 | 0.87 | 0.34 | 4.5 | 6.5 | 0.98 | 2.46 |
| 245 | buildings/clinic.glb | metal | 1 | 0.34 | 5.08 | 0.34 | 4.5 | 1.2 | 0.18 | 0.46 |
| 246 | vehicles/recon_drone.glb | hull_metal | 1 | 0.38 | 0.35 | 0.38 | 4.5 | 2.1 | 0.32 | 0.81 |
| 247 | buildings/clinic_wreck.glb | metal | 1 | 14.01 | 2.56 | 0.37 | 4.5 | 2.5 | 0.38 | 0.96 |
| 248 | vehicles/attack_drone.glb | hull_metal | 1 | 0.64 | 0.02 | 0.37 | 4.4 | 7.7 | 1.16 | 2.90 |
| 249 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.33 | 0.16 | 0.33 | 4.4 | 4.8 | 0.72 | 1.81 |
| 250 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.36 | 0.32 | 0.36 | 4.3 | 1.7 | 0.26 | 0.64 |
| 251 | vehicles/recon_drone.glb | hull_metal | 1 | 0.36 | 0.35 | 0.36 | 4.3 | 2.0 | 0.30 | 0.75 |
| 252 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.30 | 0.22 | 0.30 | 4.3 | 1.9 | 0.29 | 0.72 |
| 253 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.36 | 0.19 | 0.36 | 4.3 | 3.5 | 0.53 | 1.32 |
| 254 | buildings/militia_field_clinic_wreck.glb | metal | 1 | 0.36 | 1.90 | 0.36 | 4.3 | 2.8 | 0.43 | 1.06 |
| 255 | ugv_recon_dog.glb | metal | 1 | 0.40 | 0.21 | 0.36 | 4.3 | 5.8 | 0.88 | 2.19 |
| 256 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.35 | 0.18 | 0.35 | 4.2 | 2.2 | 0.33 | 0.83 |
| 257 | at_nlos_team.glb | weapon | 4 | 0.30 | 1.46 | 0.30 | 4.2 | 2.6 | 0.39 | 0.97 |
| 258 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.30 | 0.22 | 0.30 | 4.2 | 2.1 | 0.32 | 0.80 |
| 259 | moto_rpg.glb | metal | 1 | 0.31 | 0.79 | 0.31 | 4.1 | 2.3 | 0.35 | 0.88 |
| 260 | at_nlos_team.glb | metal | 1 | 0.34 | 0.02 | 0.34 | 4.1 | 6.1 | 0.93 | 2.32 |
| 261 | at_nlos_team.glb | metal | 1 | 0.34 | 0.02 | 0.34 | 4.1 | 6.2 | 0.93 | 2.32 |
| 262 | rpg_team.glb | weapon | 1 | 0.30 | 1.34 | 0.30 | 4.1 | 4.3 | 0.65 | 1.63 |
| 263 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.33 | 0.26 | 0.33 | 4.1 | 1.9 | 0.28 | 0.71 |
| 264 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.33 | 0.18 | 0.33 | 4.1 | 7.1 | 1.06 | 2.66 |
| 265 | at_nlos_team.glb | weapon | 1 | 0.34 | 1.06 | 0.34 | 4.1 | 6.6 | 1.00 | 2.51 |
| 266 | vehicles/veh_ambulance.glb | medical_metal | 1 | 0.34 | 4.31 | 0.34 | 4.1 | 6.9 | 1.05 | 2.61 |
| 267 | recon_zikit.glb | weapon | 1 | 0.34 | 0.73 | 0.34 | 4.1 | 6.7 | 1.00 | 2.51 |
| 268 | officer_engineer.glb | weapon | 1 | 0.34 | 1.00 | 0.34 | 4.1 | 6.7 | 1.00 | 2.51 |
| 269 | officer_fires.glb | weapon | 1 | 0.34 | 0.96 | 0.34 | 4.1 | 6.7 | 1.00 | 2.51 |
| 270 | officer_infantry.glb | weapon | 1 | 0.34 | 0.96 | 0.34 | 4.1 | 6.7 | 1.00 | 2.51 |
| 271 | inf_medic_squad.glb | weapon | 1 | 0.34 | 0.72 | 0.34 | 4.1 | 6.7 | 1.00 | 2.51 |
| 272 | inf_medic_squad.glb | weapon | 1 | 0.34 | 0.85 | 0.34 | 4.1 | 6.6 | 1.00 | 2.51 |
| 273 | inf_grenadier.glb | weapon | 2 | 0.34 | 0.96 | 0.34 | 4.0 | 5.3 | 0.80 | 1.99 |
| 274 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.31 | 0.22 | 0.31 | 4.0 | 0.9 | 0.13 | 0.34 |
| 275 | inf_grenadier.glb | weapon | 1 | 0.85 | 1.02 | 0.34 | 4.0 | 6.6 | 1.00 | 2.49 |
| 276 | demo_squad.glb | weapon | 1 | 0.67 | 1.23 | 0.34 | 4.0 | 6.1 | 0.92 | 2.29 |
| 277 | sniper_team.glb | weapon | 2 | 0.43 | 1.33 | 0.29 | 4.0 | 6.4 | 0.96 | 2.41 |
| 278 | yahalom_squad.glb | weapon | 1 | 0.66 | 1.25 | 0.33 | 3.9 | 6.1 | 0.92 | 2.30 |
| 279 | vehicles/veh_ambulance.glb | medical_metal | 2 | 0.30 | 3.16 | 0.30 | 3.9 | 6.5 | 0.98 | 2.46 |
| 280 | recoilless_team.glb | weapon | 1 | 0.30 | 0.77 | 0.30 | 3.9 | 4.4 | 0.66 | 1.65 |
| 281 | at_nlos_team.glb | weapon | 4 | 0.28 | 0.96 | 0.28 | 3.9 | 5.1 | 0.77 | 1.93 |
| 282 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.32 | 0.24 | 0.32 | 3.9 | 5.0 | 0.75 | 1.87 |
| 283 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.28 | 0.26 | 0.28 | 3.8 | 3.5 | 0.53 | 1.33 |
| 284 | ugv_recon_dog.glb | metal | 1 | 0.28 | 0.58 | 0.28 | 3.8 | 0.6 | 0.09 | 0.23 |
| 285 | mortar_crew.glb | weapon | 1 | 0.99 | 0.12 | 0.32 | 3.8 | 6.1 | 0.92 | 2.29 |
| 286 | vehicles/mbt_lavi.glb | kit_firepower_2_turret_metal | 1 | 0.31 | 3.16 | 0.31 | 3.7 | 3.7 | 0.56 | 1.40 |
| 287 | buildings/compound_gate_wreck.glb | metal | 1 | 0.28 | 0.86 | 0.28 | 3.7 | 6.4 | 0.97 | 2.43 |
| 288 | buildings/compound_gate_ns_wreck.glb | metal | 1 | 0.28 | 0.86 | 0.28 | 3.7 | 6.4 | 0.97 | 2.43 |
| 289 | vehicles/apc_kipod.glb | kit_firepower_1_turret_metal | 1 | 0.30 | 4.08 | 0.30 | 3.6 | 4.1 | 0.62 | 1.56 |
| 290 | vehicles/apc_eitan.glb | kit_firepower_1_turret_metal | 1 | 0.30 | 3.46 | 0.30 | 3.6 | 4.1 | 0.62 | 1.56 |
| 291 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.28 | 0.14 | 0.28 | 3.6 | 2.3 | 0.34 | 0.86 |
| 292 | buildings/house.glb | metal | 1 | 1.32 | 9.47 | 0.30 | 3.6 | 4.8 | 0.73 | 1.83 |
| 293 | inf_medic_squad.glb | weapon | 2 | 0.30 | 0.73 | 0.30 | 3.6 | 2.5 | 0.38 | 0.96 |
| 294 | vehicles/ifv_namer.glb | kit_firepower_1_turret_metal | 1 | 0.30 | 3.98 | 0.30 | 3.6 | 6.6 | 1.00 | 2.50 |
| 295 | recon_zikit.glb | weapon | 1 | 0.30 | 0.74 | 0.30 | 3.6 | 2.5 | 0.38 | 0.96 |
| 296 | officer_engineer.glb | weapon | 1 | 0.30 | 1.01 | 0.30 | 3.6 | 2.5 | 0.38 | 0.96 |
| 297 | officer_fires.glb | weapon | 1 | 0.30 | 0.97 | 0.30 | 3.6 | 2.5 | 0.38 | 0.96 |
| 298 | officer_infantry.glb | weapon | 1 | 0.30 | 0.97 | 0.30 | 3.6 | 2.5 | 0.38 | 0.96 |
| 299 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.29 | 0.16 | 0.29 | 3.6 | 2.2 | 0.33 | 0.83 |
| 300 | at_nlos_team.glb | weapon | 1 | 0.30 | 1.07 | 0.30 | 3.6 | 2.5 | 0.38 | 0.96 |
| 301 | buildings/hesco_wreck.glb | metal.001 | 1 | 0.49 | 0.24 | 0.27 | 3.6 | 5.0 | 0.75 | 1.89 |
| 302 | yahalom_squad.glb | weapon | 1 | 0.61 | 1.32 | 0.30 | 3.5 | 6.0 | 0.91 | 2.28 |
| 303 | demo_squad.glb | weapon | 1 | 0.61 | 1.31 | 0.30 | 3.5 | 6.0 | 0.90 | 2.26 |
| 304 | vehicles/heli_peten_gunship.glb | hull_metal | 1 | 0.55 | 0.23 | 0.30 | 3.5 | 5.1 | 0.77 | 1.93 |
| 305 | vehicles/heli_peten.glb | hull_metal | 1 | 0.55 | 0.23 | 0.30 | 3.5 | 5.1 | 0.77 | 1.93 |
| 306 | inf_grenadier.glb | weapon | 1 | 0.30 | 1.07 | 0.30 | 3.5 | 2.7 | 0.41 | 1.02 |
| 307 | inf_grenadier.glb | weapon | 1 | 0.29 | 1.01 | 0.29 | 3.5 | 2.7 | 0.41 | 1.02 |
| 308 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.47 | 0.25 | 0.29 | 3.5 | 5.0 | 0.75 | 1.88 |
| 309 | vehicles/recon_drone.glb | hull_metal | 1 | 0.29 | 0.35 | 0.29 | 3.5 | 6.9 | 1.03 | 2.58 |
| 310 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.46 | 0.25 | 0.29 | 3.5 | 5.1 | 0.77 | 1.91 |
| 311 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.25 | 0.23 | 0.25 | 3.4 | 1.5 | 0.23 | 0.58 |
| 312 | at_nlos_team.glb | weapon | 1 | 0.28 | 1.05 | 0.28 | 3.3 | 5.4 | 0.82 | 2.04 |
| 313 | officer_engineer.glb | weapon | 1 | 0.28 | 0.99 | 0.28 | 3.3 | 5.4 | 0.82 | 2.04 |
| 314 | recon_zikit.glb | weapon | 1 | 0.28 | 0.72 | 0.28 | 3.3 | 5.4 | 0.82 | 2.04 |
| 315 | officer_fires.glb | weapon | 1 | 0.28 | 0.95 | 0.28 | 3.3 | 5.4 | 0.82 | 2.04 |
| 316 | officer_infantry.glb | weapon | 1 | 0.28 | 0.95 | 0.28 | 3.3 | 5.4 | 0.82 | 2.04 |
| 317 | inf_medic_squad.glb | weapon | 2 | 0.28 | 0.71 | 0.28 | 3.3 | 5.4 | 0.82 | 2.04 |
| 318 | vehicles/technical.glb | turret_metal | 1 | 0.25 | 1.59 | 0.25 | 3.3 | 2.0 | 0.30 | 0.74 |
| 319 | vehicles/heli_peten_gunship.glb | hull_metal | 1 | 0.28 | 0.46 | 0.28 | 3.3 | 2.8 | 0.42 | 1.04 |
| 320 | vehicles/heli_peten.glb | hull_metal | 1 | 0.28 | 0.46 | 0.28 | 3.3 | 2.8 | 0.42 | 1.04 |
| 321 | militia_cell.glb | weapon | 2 | 0.89 | 0.93 | 0.28 | 3.3 | 5.6 | 0.85 | 2.12 |
| 322 | sarim_rifles.glb | weapon | 3 | 0.89 | 0.93 | 0.28 | 3.3 | 5.6 | 0.85 | 2.12 |
| 323 | rpg_team.glb | weapon | 1 | 0.89 | 0.93 | 0.28 | 3.3 | 5.6 | 0.85 | 2.12 |
| 324 | vehicles/heli_peten_gunship.glb | hull_metal | 1 | 0.27 | 0.46 | 0.27 | 3.2 | 2.4 | 0.36 | 0.90 |
| 325 | vehicles/heli_peten.glb | hull_metal | 1 | 0.27 | 0.46 | 0.27 | 3.2 | 2.4 | 0.36 | 0.90 |
| 326 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.26 | 0.29 | 0.26 | 3.1 | 1.7 | 0.26 | 0.65 |
| 327 | vehicles/apc_kipod.glb | kit_firepower_1_turret_metal | 1 | 0.26 | 4.02 | 0.26 | 3.1 | 5.6 | 0.85 | 2.11 |
| 328 | vehicles/apc_eitan.glb | kit_firepower_1_turret_metal | 1 | 0.26 | 3.41 | 0.26 | 3.1 | 5.6 | 0.85 | 2.11 |
| 329 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.25 | 0.25 | 0.25 | 3.1 | 3.8 | 0.57 | 1.44 |
| 330 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.25 | 0.27 | 0.25 | 3.1 | 3.4 | 0.52 | 1.30 |
| 331 | buildings/militia_field_clinic_wreck.glb | metal | 1 | 0.25 | 1.80 | 0.25 | 3.1 | 0.1 | 0.02 | 0.04 |
| 332 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.22 | 0.15 | 0.22 | 3.0 | 3.5 | 0.53 | 1.33 |
| 333 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.22 | 0.26 | 0.22 | 3.0 | 1.9 | 0.29 | 0.72 |
| 334 | props/tunnel_vent_collapsed.glb | metal | 1 | 0.22 | 0.24 | 0.22 | 3.0 | 1.5 | 0.22 | 0.56 |
