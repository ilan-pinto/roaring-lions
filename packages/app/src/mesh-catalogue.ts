/**
 * Every GLB the app can load, and the arithmetic that decides which of them a
 * given mission or sandbox actually needs.
 *
 * WHY THIS FILE EXISTS. `main.ts` used to load the whole mesh library at boot,
 * unconditionally, before the loading screen was even on screen. Measured
 * against a production build served from disk (`vite build`, `packages/app/
 * dist`, byte-counted server-side because the browser's resource-timing buffer
 * caps at 250 entries and this page passes 3,700 requests): **65 GLB fetches,
 * 40.04 MiB, identical for every mission and every sandbox**. `tel_marum_1_
 * recon` fields nine unit types and downloaded all thirty.
 *
 * THE FAILURE MODE THIS FILE MUST NOT REPRODUCE. `SPRITE_MAP` in `main.ts` was
 * a hand-kept list of which sheets to load (retired with the sheets, WP-A3.3),
 * and art shipped complete,
 * gate-passing and drawing NOTHING six times on this branch because someone
 * added the asset and never the list entry. No gate catches it. A per-roster
 * mesh loader is the same shape of hazard twice over -- a file nothing claims,
 * and a claimed type no roster asks for -- so both directions are gated:
 *
 *   1. A GLB on disk that no entry below claims fails `mesh-catalogue.test.ts`
 *      by name. `RETIRED_MESH_FILES` is the only way to be unclaimed, and each
 *      entry there carries the reason it is not loaded.
 *   2. A catalogue entry whose file is gone throws at boot from `meshUrl`,
 *      naming the asset -- rather than resolving to `<base>/undefined`, which
 *      the SPA fallback answers with index.html at HTTP 200 and GLTFLoader
 *      reports as a JSON parse error naming a file nobody touched (see
 *      `vite-plugin-asset-watch.ts`'s header for that mechanism in full).
 *   3. A type that reaches the field with a catalogue entry and no loaded
 *      template is picked up by `main.ts`'s per-second sweep, which loads it
 *      and warns by name. A roster miss is therefore loud and self-healing,
 *      never a silently-missing unit.
 *
 * PATHS ARE DATA, URLS ARE A FUNCTION. Every table here holds a plain relative
 * path (`'demo_squad.glb'`, `'vehicles/apc_eitan.glb'`). `meshUrl` is the only
 * place `new URL(..., import.meta.url)` appears, and it dispatches on the
 * directory because Vite's rewrite globs `art/meshes/*.glb` -- one `*`, which
 * does not cross a `/`. Keeping the tables URL-free is what lets
 * `mesh-catalogue.test.ts` compare them against `fs.readdirSync` without
 * asking Vite to resolve an asset under `environment: 'node'`.
 */

import { DECOR, type ParsedMap } from '@lions/data';
import { terrainTonesFor } from './terrain-themes';

/** Which ramp pair a rigged mesh is shaded through. Mirrors
 *  `three/units/mesh-role.ts`'s own `MeshFaction`, restated as a string union
 *  for the same reason `main.ts` used `as const` before: eslint forbids any
 *  static import from `@lions/render/three` in this package, type-only
 *  included, and `loadMeshUnit`'s own parameter type still rejects a wrong
 *  faction at the call site. */
export type MeshFactionName = 'kdf' | 'enemy' | 'civilian';

/** Decor families, mirroring `three/terrain/decor-place.ts`'s `DecorFamily`
 *  for the same reason and with the same guard: `mesh-catalogue.test.ts` runs
 *  the real `decorPlacements` over every shipped map and fails if this file's
 *  derivation misses a family that actually gets placed. */
export type DecorFamilyName =
  | 'grass'
  | 'sand'
  | 'bush'
  | 'wet_grass'
  | 'shrub'
  | 'reed'
  | 'tree'
  | 'desert_tree'
  | 'cedar'
  | 'old_olive'
  | 'oak'
  | 'willow'
  | 'rock'
  | 'slab'
  | 'boulder'
  | 'ditch';

/** The seven prop kinds, mirroring `three/terrain/prop-role.ts`'s
 *  `PropKind` for the same reason and with the same guard as
 *  `DecorFamilyName` above: this package may not import `@lions/render/
 *  terrain` from production code (the standing bundle rule), so the closed
 *  set is restated here and `mesh-catalogue.test.ts` pins the two lists
 *  against each other. */
export type PropKindName =
  | 'jersey_barrier'
  | 'water_tank'
  | 'satellite_dish'
  | 'laundry_line'
  | 'tyre_pile'
  | 'rebar'
  | 'wrecked_car'
  // The wetland's two (GH-871 P3) -- see `WET_PROP_KIND_NAMES`.
  | 'round_bale'
  | 'culvert_pipe'
  // The tunnel pieces (GH-227, 2026-09-30) -- see `TUNNEL_PROP_KIND_NAMES`.
  | 'tunnel_mouth'
  | 'tunnel_mouth_collapsed'
  | 'tunnel_vent'
  | 'tunnel_vent_collapsed'
  | 'spoil_heap';

/** The tunnel pieces, restated from `prop-role.ts`'s `TUNNEL_PROP_KINDS` for
 *  the same bundle-rule reason `PropKindName` is. NOT in `PROP_KIND_NAMES`:
 *  `propKindsFor` answers "which ground props can this map scatter", and
 *  `prop-place.ts` never scatters these -- `three/tunnel-props.ts` stands
 *  them on a route's own points. `meshPlanFor` adds them to every plan. */
export const TUNNEL_PROP_KIND_NAMES: readonly PropKindName[] = [
  'tunnel_mouth',
  'tunnel_mouth_collapsed',
  'tunnel_vent',
  'tunnel_vent_collapsed',
  'spoil_heap',
];

/** The wetland's two props, restated from `prop-role.ts`'s `PROP_KINDS` for the same
 *  bundle-rule reason. NOT in `PROP_KIND_NAMES`: only a theme whose `propMix` names them
 *  places them, so `propKindsFor` adds them for exactly those maps and a shipped map never
 *  fetches the two files. */
export const WET_PROP_KIND_NAMES: readonly PropKindName[] = ['round_bale', 'culvert_pipe'];

/** `PropKindName`'s own members, in the same order `prop-role.ts`'s
 *  `PROP_KINDS` declares them -- used wherever this file needs "every prop
 *  kind" as a value rather than a type (`propKindsFor`'s full-map answer,
 *  and `PROP_MESHES`'s own key set below). */
const PROP_KIND_NAMES: readonly PropKindName[] = [
  'jersey_barrier',
  'water_tank',
  'satellite_dish',
  'laundry_line',
  'tyre_pile',
  'rebar',
  'wrecked_car',
];

/** A rigged unit mesh: one GLB per VARIANT of one unit type (`civilians` is
 *  four figures; everything else is one), plus the side it fights for. */
export interface RiggedMeshEntry {
  readonly files: readonly string[];
  readonly faction: MeshFactionName;
}

/**
 * Unit types drawing a rigged mesh through `ThreeRenderer.loadMeshUnit`.
 *
 * The faction is NOT decorative: `mesh-role.ts` shades `uniform` and `webbing`
 * through INVERTED ramps per side (KDF grey-over-olive, the militia
 * olive-over-tan), so getting it wrong reads as the wrong ARMY, not a wrong
 * tint. Kept in step with `tools/units/teams.py`'s own `TEAMS` table, which is
 * where the faction is actually decided.
 *
 * The key is the unit type id and is what a roster is matched against. The
 * file is named separately because the "team id == unit type id == file
 * basename" convention holds for the `kit.py` teams and NOT for the five
 * Meshy-supplied assets (`meshy_soldier.glb` draws `inf_squad`), which is
 * exactly why `main.ts` had to carry those as five hand-written calls beside
 * the list rather than inside it.
 */
export const RIGGED_UNIT_MESHES: Readonly<Record<string, RiggedMeshEntry>> = {
  demo_squad: { files: ['demo_squad.glb'], faction: 'kdf' },
  at_team: { files: ['at_team.glb'], faction: 'kdf' },
  sniper_team: { files: ['sniper_team.glb'], faction: 'kdf' },
  militia_cell: { files: ['militia_cell.glb'], faction: 'enemy' },
  rpg_team: { files: ['rpg_team.glb'], faction: 'enemy' },
  atgm_cell: { files: ['atgm_cell.glb'], faction: 'enemy' },
  mortar_crew: { files: ['mortar_crew.glb'], faction: 'enemy' },
  charge_squad: { files: ['charge_squad.glb'], faction: 'enemy' },
  // Despite being a motorcycle, `moto_rpg` is built by the same
  // `kit.py`/`teams.py` pipeline as every team above (composed primitives,
  // zero materials, faction-ramp colour at runtime), so it takes the rigged
  // path and a faction here, not the vehicle table's faction-baked one --
  // see `tools/units/teams.py`'s own `TEAMS['moto_rpg']`.
  moto_rpg: { files: ['moto_rpg.glb'], faction: 'enemy' },
  digger_crew: { files: ['digger_crew.glb'], faction: 'enemy' },

  // The Meshy-generated (AI, disclosed) rigged bipeds. `inf_squad` was first
  // wired to the enemy side on the reasoning that a Middle-Eastern rifleman
  // was a thematic fit KDF was not; the project lead corrected it -- the asset
  // was supplied as OUR infantry. Which side an asset fights for is a design
  // call, not one a naming heuristic gets to infer, which is why every faction
  // here is written down rather than derived.
  // B7 (GH-179, 2026-10-01): all four are Meshy A-pose figures with their
  // bake through tools/units/import_meshy_crew_team.py now, and each file
  // carries its team id's own name -- `meshy_soldier.glb`,
  // `meshy_mortar_team.glb` and `yahalom_engineer.glb` (the supplied,
  // palette-painted assets) are deleted, not retired.
  inf_squad: { files: ['inf_squad.glb'], faction: 'kdf' },
  sarim_rifles: { files: ['sarim_rifles.glb'], faction: 'enemy' },
  mortar_team: { files: ['mortar_team.glb'], faction: 'kdf' },
  yahalom_squad: { files: ['yahalom_squad.glb'], faction: 'kdf' },

  // GH-709 phase 3 (22 Oct 2026): the Chomet grenadier squad. One Meshy figure
  // (preview 01a1631c, refine 01a1632a, remesh 01a16330) with its bake, cut like
  // inf_squad's and carrying a Blender revolving launcher part
  // (`tools/units/import_meshy_crew_team.py`, `tools/units/export_grenade_launcher.py`).
  inf_grenadier: { files: ['inf_grenadier.glb'], faction: 'kdf' },

  // The star-gated Tzinah (docs/campaign/special_units/design.md §3), built by
  // the same kit.py/teams.py pipeline as the rest of this table.
  breach_team: { files: ['breach_team.glb'], faction: 'kdf' },

  // E5 (GH-181, 2026-10-01): the bought-only Shmamit deep recon team, a Meshy
  // figure cut into rig.py's parts (`tools/units/import_meshy_zikit_team.py`).
  recon_zikit: { files: ['recon_zikit.glb'], faction: 'kdf' },

  // GH-709 unit 10 (2026-10-22): the Chadaf recon robot, a four-legged walker --
  // a Meshy remesh cut into rigid parts on rig.py's dog topology
  // (`tools/units/import_meshy_dog.py`). Textured, so no faction ramp reaches it.
  ugv_recon_dog: { files: ['ugv_recon_dog.glb'], faction: 'kdf' },
  // GH-709 Phase 7 (2026-10-22): the bought-only Zaron Missile Team -- the KDF
  // mortar crewman's Meshy body three times beside a Meshy four-cell launcher
  // (`tools/units/nlos_launcher_part.py`, then `import_meshy_crew_team.py`).
  at_nlos_team: { files: ['at_nlos_team.glb'], faction: 'kdf' },

  // WP-A3.1 batch B2 (GH-179, 2026-09-30): Meshy A-pose figures cut into
  // rig.py's parts and driven by rig.py's own clips
  // (`tools/units/import_meshy_crew_team.py`). Palette-painted -- GH-307's
  // `TEXTURED_INFANTRY_TYPES` was still open when they shipped.
  manpad_team: { files: ['manpad_team.glb'], faction: 'enemy' },
  recoilless_team: { files: ['recoilless_team.glb'], faction: 'enemy' },

  // GH-149. Four figures for ONE unit type -- `data/units/civilians.json` is a
  // single type, so these are VARIANTS, and `three/units/mesh-variant.ts`
  // decides which entity draws which. THE ORDER OF THIS LIST IS THE VARIANT
  // ORDER (entity id `n` draws variant `n % 4`), so it is readable here rather
  // than being a property of whichever fetch finished first.
  //
  // `civilian` is a third faction added for these, and it is the load-bearing
  // part: through `kdf` a civilian wears rifle-squad olive and reads as
  // friendly infantry; through `enemy` it wears militia tan and reads as a
  // target, which is precisely what `roe.civilian_casualty_penalty` deducts
  // for.
  //
  // `civilians` was the first type with no billboard to fall back to (every
  // type is in that position since WP-A3.3): a civilian with no loaded mesh
  // draws literally nothing, which is what eleven of them did before GH-149. It is therefore the one type that must never be deferred, and
  // `missionUnitTypes` finds it the ordinary way -- `mission.schema.json`
  // makes `civilians.groups` required and every group a `placement`, so a
  // mission with civilians always names the type in a `unit` field.
  civilians: {
    files: [
      'civilians/civilian_woman.glb',
      'civilians/office_worker.glb',
      'civilians/farm_worker.glb',
      'civilians/civilian_child.glb',
    ],
    faction: 'civilian',
  },

  // GH-707 P2 (22 Oct 2026): the wounded, one man on his front each, built from
  // `kit.casualty` and driven by `tools/units/wounded.py` (clips down,
  // idleWounded, crawl, wreck; no weapon, no `move`). Role `wounded`: a casualty
  // the sim makes (`hull.wounds.type`), not a type a mission JSON names, so
  // `missionUnitTypes` does not find them; `withWoundedTypes` (P3) adds the
  // `hull.wounds.type` of every fielded type to the boot roster instead.
  wounded_kdf: { files: ['wounded_kdf.glb'], faction: 'kdf' },
  wounded_sarim: { files: ['wounded_sarim.glb'], faction: 'enemy' },

  // GH-707 P2 (22 Oct 2026): the Nemala Medic Team, two Meshy-cut bodies with their
  // bake, a kit trauma pack, an upright folded stretcher, a litter and the casualty
  // on it (scale 0 outside `carry`), built by `tools/units/import_meshy_medic_team.py`;
  // clips idle, move, moveFire, fire, kneel*, pinned, down, wreck, treat and carry
  // (`packages/render/src/three/units/rescue-pose.ts`'s RESCUE_CLIPS).
  inf_medic_squad: { files: ['inf_medic_squad.glb'], faction: 'kdf' },
};

/**
 * Unit types drawing a rigid vehicle mesh through
 * `ThreeRenderer.loadVehicleMesh` -- no faction parameter, because a vehicle
 * GLB is faction-specific by construction and the ramp choice already lives at
 * "which vehicle" rather than "which side" (`vehicle-mesh-role.ts`'s own top
 * comment has the argument).
 */
export const VEHICLE_UNIT_MESHES: Readonly<Record<string, string>> = {
  apc_eitan: 'vehicles/apc_eitan.glb',
  dozer_d9: 'vehicles/dozer_d9.glb',
  mbt_lavi: 'vehicles/mbt_lavi.glb',
  // GH-709: the Lavi Ambush Tank -- mbt_lavi.glb's bake plus a Blender-authored
  // net (`tools/vehicles/export_lavi_camo.py`), textured (`TEXTURED_VEHICLE_TYPES`).
  mbt_lavi_camo: 'vehicles/mbt_lavi_camo.glb',
  // GH-709: the Te'o Howitzer, a tracked 155 mm SPG -- a Meshy text-to-3D export
  // (`tools/vehicles/export_meshy_spg_long_range.py`), textured
  // (`TEXTURED_VEHICLE_TYPES`), its turret and raised gun under `turret_pivot`.
  spg_long_range: 'vehicles/spg_long_range.glb',
  // GH-709 Phase 7: the Te'o Cluster Howitzer -- spg_long_range.glb's own bake with the
  // gun re-laid to 50 degrees, a box brake and a rear-deck rack
  // (`tools/vehicles/export_spg_cluster.py`), textured (`TEXTURED_VEHICLE_TYPES`).
  spg_cluster: 'vehicles/spg_cluster.glb',
  technical: 'vehicles/technical.glb',
  ifv_namer: 'vehicles/ifv_namer.glb',
  jeep_shoded: 'vehicles/jeep_shoded.glb',
  heli_peten: 'vehicles/heli_peten.glb',
  paramotor: 'vehicles/paramotor.glb',
  rocket_battery: 'vehicles/rocket_battery.glb',

  // The star-gated Shachaf and Kipod (docs/campaign/special_units/design.md
  // §4-5). The separate render-side ramp table in
  // `packages/render/src/three/units/vehicle-mesh-role.ts`
  // (`VEHICLE_ROLE_PALETTE`) carries an entry for both -- `scout_shachaf` and
  // `apc_kipod` (landed in 2f93129) -- so both build a mesh at runtime.
  scout_shachaf: 'vehicles/scout_shachaf.glb',
  apc_kipod: 'vehicles/apc_kipod.glb',

  // E5 (GH-181, 2026-10-01): the bought-only Peten Gunship, a Meshy export
  // (`tools/vehicles/export_meshy_apache_gunship.py`); an air unit on this path.
  heli_peten_gunship: 'vehicles/heli_peten_gunship.glb',

  // GH-274 (closes GH-156): the bought-only Shiryonan Demolition Carrier, a Meshy
  // text-to-3D export (`tools/vehicles/export_meshy_tzav.py`), textured
  // (`TEXTURED_VEHICLE_TYPES`), tracks scroll (`running-gear-recipes.ts`), its
  // kit RWS under `turret_pivot`. It was held until its placed charge
  // (E6, PR 778) and its probes landed.
  demo_tzav: 'vehicles/demo_tzav.glb',

  // GH-698 (2026-10-21): the UH-60 Yanshuf, an air carrier. Its art landed
  // first (PR 701, held here until the land/lift sim, PR 713); a Meshy export
  // (`tools/vehicles/export_meshy_yanshuf.py`), textured
  // (`TEXTURED_VEHICLE_TYPES`), an air unit on this path like the Peten.
  heli_yanshuf: 'vehicles/heli_yanshuf.glb',

  // GH-709 / GH-707 P2 (2026-10-22): the two wounded carriers, both variants of
  // a shipped Meshy vehicle (zero credits) with palette parts on top.
  // `veh_ambulance` is the Namer's hull under a roof box
  // (`tools/vehicles/export_veh_ambulance.py`); `air_medevac_heli` is the
  // Yanshuf with a hoist, tanks and a tail band
  // (`tools/vehicles/export_air_medevac_heli.py`, an air unit on this path).
  // Both textured (`TEXTURED_VEHICLE_TYPES`).
  veh_ambulance: 'vehicles/veh_ambulance.glb',
  air_medevac_heli: 'vehicles/air_medevac_heli.glb',

  // WP-A3.1 batch B2 (GH-179, 2026-09-30): the first units generated through
  // `pnpm meshy` end to end (`docs/art/meshy-prompts-units.md` sections 6-7).
  // Both enemy; `gun_truck` is textured (`TEXTURED_VEHICLE_TYPES`), the drone
  // palette-painted through `VEHICLE_ROLE_PALETTE`.
  gun_truck: 'vehicles/gun_truck.glb',
  loiter_drone: 'vehicles/loiter_drone.glb',

  // E6 (GH-274) chunk A1 (2026-10-24): the Sarim swarm drone, ONE member's mesh from a Meshy
  // preview (palette-painted, `tools/vehicles/export_meshy_swarm_drone.py`). Until chunk B
  // builds the instanced swarm, a `drone_swarm` entity draws as this one drone. Enemy only.
  drone_swarm: 'vehicles/drone_swarm.glb',

  // E6 (GH-274) chunk A2 (2026-10-25): the Remetz Laser Carrier, a Meshy 8k hull (textured, `TEXTURED_VEHICLE_TYPES`)
  // under a beam turret built in Blender (`tools/vehicles/export_meshy_remetz.py`). A ground hull with a
  // `turret_pivot`, steered front axle and six spinning wheels. KDF, bought; held from versus.
  aa_remetz: 'vehicles/aa_remetz.glb',

  // The two KDF drones (GH-286, batch B0a, 2026-09-30): Meshy text-to-3D
  // previews remeshed at 800 tris and role-split in
  // `tools/drones/export_meshy_drones.py`. Air units on the vehicle path, so
  // they take `heli_peten`'s `AIR_LIFT_PX` lift and no ground conform. The
  // sprite sheets' x1.5 `SIZE_CLASS["air"]` is baked into the GLBs (the
  // lead's ruling on GH-290), so they draw at the size the billboards did.
  recon_drone: 'vehicles/recon_drone.glb',
  attack_drone: 'vehicles/attack_drone.glb',
};

/** Structure types drawing a building mesh: standing plus its wreck sibling. */
export const BUILDING_MESHES: Readonly<
  Record<
    string,
    {
      readonly idle: string;
      readonly wreck: string;
      readonly construction?: string;
      /** GH-974: a lower-detail twin of `idle`, drawn below `STRUCTURE_LOD1_BELOW_ZOOM` by the instanced
       *  per-tile path. NOT a structure or a unit id: it is a file of its own type's entry. It ships zero
       *  materials and a UV0 into `idle`'s bake, and the renderer draws it with `idle`'s own material. */
      readonly lod1?: string;
    }
  >
> = {
  shanty: { idle: 'buildings/shanty.glb', wreck: 'buildings/shanty_wreck.glb', lod1: 'buildings/shanty_lod1.glb' },
  house: { idle: 'buildings/house.glb', wreck: 'buildings/house_wreck.glb', lod1: 'buildings/house_lod1.glb' },
  warehouse: { idle: 'buildings/warehouse.glb', wreck: 'buildings/warehouse_wreck.glb' },
  apartment: { idle: 'buildings/apartment.glb', wreck: 'buildings/apartment_wreck.glb' },
  clinic: { idle: 'buildings/clinic.glb', wreck: 'buildings/clinic_wreck.glb' },
  fence: { idle: 'buildings/fence.glb', wreck: 'buildings/fence_wreck.glb' },
  concrete: { idle: 'buildings/concrete.glb', wreck: 'buildings/concrete_wreck.glb' },
  hall: { idle: 'buildings/hall.glb', wreck: 'buildings/hall_wreck.glb' },
  wall: { idle: 'buildings/wall.glb', wreck: 'buildings/wall_wreck.glb', lod1: 'buildings/wall_lod1.glb' },
  // The KDF field camp a mission places (`structures[]` in
  // mission.schema.json) and produces from -- the one building type that
  // reaches the map from mission JSON rather than from a map symbol.
  camp: { idle: 'buildings/camp.glb', wreck: 'buildings/camp_wreck.glb' },
  // The A3.2 remainder (GH-185, 2026-10-03). `relay` is a map symbol (`y`,
  // the two crest tiles on all three Umm Zeitoun maps); `pump_house` is the
  // camp's shape again -- one mission's `structures[]`, no symbol authored
  // on any map.
  relay: { idle: 'buildings/relay.glb', wreck: 'buildings/relay_wreck.glb' },
  pump_house: { idle: 'buildings/pump_house.glb', wreck: 'buildings/pump_house_wreck.glb' },
  // GH-66 field works (2026-10-15): the HESCO bastion run, a `per_tile`
  // barrier (`H`) beside `wall` and `fence`. No map authors it yet -- placing
  // it is a mission change, and missions are the lead's.
  hesco: { idle: 'buildings/hesco.glb', wreck: 'buildings/hesco_wreck.glb' },
  // GH-66 field works (2026-10-15), built in Blender from code
  // (`tools/buildings/export_barriers.py`), all `per_tile`. No map authors
  // them yet: placing a barrier is a mission change, and missions are the
  // lead's. The T-wall stays off every map until own-side sappers stop
  // levelling it (SW-1: their exemption is keyed on `low_profile`, and the
  // T-wall is the first per-tile type that is not).
  t_wall: { idle: 'buildings/t_wall.glb', wreck: 'buildings/t_wall_wreck.glb' },
  sandbag_wall: { idle: 'buildings/sandbag_wall.glb', wreck: 'buildings/sandbag_wall_wreck.glb' },
  sandbag_post: { idle: 'buildings/sandbag_post.glb', wreck: 'buildings/sandbag_post_wreck.glb' },
  // GH-66 S2 (GH-73 B0): wire, the berm, the rubble barricade and the Jersey barrier.
  concertina_wire: { idle: 'buildings/concertina_wire.glb', wreck: 'buildings/concertina_wire_wreck.glb' },
  earth_berm: { idle: 'buildings/earth_berm.glb', wreck: 'buildings/earth_berm_wreck.glb' },
  rubble_barricade: { idle: 'buildings/rubble_barricade.glb', wreck: 'buildings/rubble_barricade_wreck.glb' },
  jersey_barrier: { idle: 'buildings/jersey_barrier.glb', wreck: 'buildings/jersey_barrier_wreck.glb' },
  // GH-277 field works (Task 13): the four KDF works carry a `construction`
  // sibling -- the lower half plus a scaffold kit, drawn under a clip plane
  // while `structures.progress < ONE`. The militia works are never built (they
  // are authored placements), so they have none.
  kdf_medic_station: {
    idle: 'buildings/kdf_medic_station.glb',
    wreck: 'buildings/kdf_medic_station_wreck.glb',
    construction: 'buildings/kdf_medic_station_construction.glb',
  },
  kdf_outpost: {
    idle: 'buildings/kdf_outpost.glb',
    wreck: 'buildings/kdf_outpost_wreck.glb',
    construction: 'buildings/kdf_outpost_construction.glb',
  },
  kdf_intel_centre: {
    idle: 'buildings/kdf_intel_centre.glb',
    wreck: 'buildings/kdf_intel_centre_wreck.glb',
    construction: 'buildings/kdf_intel_centre_construction.glb',
  },
  kdf_workshop: {
    idle: 'buildings/kdf_workshop.glb',
    wreck: 'buildings/kdf_workshop_wreck.glb',
    construction: 'buildings/kdf_workshop_construction.glb',
  },
  // GH-707 P2 (2026-10-22): the 2x3 aid post, the fifth KDF work.
  kdf_aid_post: {
    idle: 'buildings/kdf_aid_post.glb',
    wreck: 'buildings/kdf_aid_post_wreck.glb',
    construction: 'buildings/kdf_aid_post_construction.glb',
  },
  // GH-277 forward camp (4 Nov 2026): its own Meshy-7 base finished in Blender (zero materials, role split), lead-approved.
  kdf_forward_camp: {
    idle: 'buildings/kdf_forward_camp.glb',
    wreck: 'buildings/kdf_forward_camp_wreck.glb',
    construction: 'buildings/kdf_forward_camp_construction.glb',
  },
  militia_field_clinic: { idle: 'buildings/militia_field_clinic.glb', wreck: 'buildings/militia_field_clinic_wreck.glb' },
  militia_firing_position: { idle: 'buildings/militia_firing_position.glb', wreck: 'buildings/militia_firing_position_wreck.glb' },
  militia_observation_post: { idle: 'buildings/militia_observation_post.glb', wreck: 'buildings/militia_observation_post_wreck.glb' },
  militia_weapons_workshop: { idle: 'buildings/militia_weapons_workshop.glb', wreck: 'buildings/militia_weapons_workshop_wreck.glb' },
  // GH-1438 E2: the compound gate, one GLB per orientation (buildings never rotate at runtime; the lead's Q8 ruling, two
  // types). Built from code by `tools/buildings/export_gate.py` to the swing contract: `leaf_l` / `leaf_r` nodes
  // hinged at the footprint edge, swung by the renderer; the wreck is static.
  compound_gate: { idle: 'buildings/compound_gate.glb', wreck: 'buildings/compound_gate_wreck.glb' },
  compound_gate_ns: { idle: 'buildings/compound_gate_ns.glb', wreck: 'buildings/compound_gate_ns_wreck.glb' },
};

/** Decor: seven families, three variants each, keyed `<family>_<variant>` --
 *  not by a unit type id, because nothing in the sim has a "bush". `boulder`
 *  is the exception: it draws `Sim.boulder` (the `b` map symbol), a real
 *  mechanic rather than scatter. */
export const DECOR_MESHES: Readonly<Record<DecorFamilyName, readonly string[]>> = {
  grass: ['decor/grass_0.glb', 'decor/grass_1.glb', 'decor/grass_2.glb'],
  sand: ['decor/sand_0.glb', 'decor/sand_1.glb', 'decor/sand_2.glb'],
  bush: ['decor/bush_0.glb', 'decor/bush_1.glb', 'decor/bush_2.glb'],
  tree: ['decor/tree_0.glb', 'decor/tree_1.glb', 'decor/tree_2.glb'],
  // The arid grove -- `TerrainTones.groveFamily`. An arid map fetches these
  // three and NOT the olive's, which is also 2.5 MiB it no longer pays for.
  desert_tree: [
    'decor/desert_tree_0.glb',
    'decor/desert_tree_1.glb',
    'decor/desert_tree_2.glb',
  ],
  // GH-322: the Sur highland's Cedrus libani -- one Meshy base fitted to the
  // decor contract at 5.4 / 4.4 / 3.3 m (`tools/terrain/fit_meshy_cedar.py`).
  cedar: ['decor/cedar_0.glb', 'decor/cedar_1.glb', 'decor/cedar_2.glb'],
  // GH-3187: the old olive of the Sur hills, the tree the lead chose for Tel Marum (`land.trees: "olive"`). One model
  // built by code (`tools/terrain/build_olive.py`): 5.0 m tall, a crown 5.0 by 4.8 m in separate leaf masses from 2.3 m
  // up, 1,522 triangles, no texture. A map's `land.trees` draws it where its theme draws the cedar. The placer rolls one
  // of three variants for every tree, so the one file stands for all three (no extra draw call); trees differ by turn
  // and by the placer's own size roll (0.8 to 1.2). The family
  // is not `olive`, which is the grove species that names today's small tree (`GROVE_SPECIES_FAMILY`).
  old_olive: ['decor/olive_0.glb', 'decor/olive_0.glb', 'decor/olive_0.glb'],
  // The rain maps' trees (GH-3059, `tools/terrain/fit_meshy_wet_trees.py`): the Tabor oak at 5.0 / 4.2 / 3.4 m.
  oak: ['decor/oak_0.glb', 'decor/oak_1.glb', 'decor/oak_2.glb'],
  // The white willow, 4.6 / 3.8 / 3.0 m.
  willow: ['decor/willow_0.glb', 'decor/willow_1.glb', 'decor/willow_2.glb'],
  // The lentisk, 1.0 / 0.9 / 0.8 m.
  shrub: ['decor/shrub_0.glb', 'decor/shrub_1.glb', 'decor/shrub_2.glb'],
  // GH-871 P3: procedural Blender, `tools/terrain/build_reeds.py` / `build_wet_grass.py`.
  reed: ['decor/reed_0.glb', 'decor/reed_1.glb', 'decor/reed_2.glb'],
  wet_grass: ['decor/wet_grass_0.glb', 'decor/wet_grass_1.glb', 'decor/wet_grass_2.glb'],
  rock: ['decor/rock_0.glb', 'decor/rock_1.glb', 'decor/rock_2.glb'],
  slab: ['decor/slab_0.glb', 'decor/slab_1.glb', 'decor/slab_2.glb'],
  boulder: ['decor/boulder_0.glb', 'decor/boulder_1.glb', 'decor/boulder_2.glb'],
  // ONE variant, not three. The ditch has a single source and
  // `decor-place.ts` pins every placement to variant 0 for it; listing
  // `ditch_1`/`ditch_2` here would 404 on every boot of a map with a ditch.
  ditch: ['decor/ditch_0.glb'],
};

/**
 * GH-974: a decor family's lower-detail TWIN, drawn instead of `<family>_0` below `STRUCTURE_LOD1_BELOW_ZOOM`
 * (`terrain/decor-textured-mesh.ts`, `stepTexturedDecorLod`). Keyed `<family>_lod1`, never a variant: it ships zero
 * materials and a UV0 into `<family>_0`'s bake, and the loader gives it that map. Only a TEXTURED family may have one.
 */
export const DECOR_LOD1: Readonly<Partial<Record<DecorFamilyName, string>>> = {
  ditch: 'decor/ditch_lod1.glb',
};

/** The three shared VFX meshes (mesh-unit-contract's VFX asset class). Not
 *  keyed by anything: one asset each, wanted by any mission where a shot is
 *  fired or a building falls, which is all of them. 0.46 MiB for the set. */
export const VFX_MESHES = {
  muzzleFlash: 'vfx/muzzle_flash.glb',
  explosionBurst: 'vfx/explosion_burst.glb',
  smokePlume: 'vfx/smoke_plume.glb',
  // GH-748: the air strike's fly-over jet. Not a unit; loaded after the
  // first frame with the barrage's helicopter (`loadSupportAircraftMeshes`).
  strikeJet: 'vfx/strike_jet.glb',
} as const;

/**
 * The campaign world boards (mesh-unit-contract's `campaign` asset class).
 *
 * Keyed by `data/campaign/world.json`'s own `id`, which is also the GLB's
 * basename -- `art/meshes/campaign/sahar_basin.glb`. Not part of any
 * mission's roster: a world is the BOARD a mission is chosen from, wanted by
 * the campaign screen and by nothing that happens during a mission.
 *
 * 3.78 MiB for the one, which is why the campaign screen should fetch it when
 * it opens rather than at boot -- the whole point of this file's per-roster
 * split. Listed here so `mesh-catalogue.test.ts` sees it claimed; nothing
 * loads it yet.
 */
export const CAMPAIGN_MESHES: Readonly<Record<string, string>> = {
  sahar_basin: 'campaign/sahar_basin.glb',
};

/**
 * The valley backdrop kits (GH-161), keyed by the kit id a map's
 * `backdrop.kit` names. One GLB per kit: 19 pieces, one baked atlas, under the
 * `TEXTURED_BACKDROP_KITS` exemption (`terrain/textured-backdrop.ts`). Fetched
 * only on a map whose JSON carries a `backdrop` block -- every other map loads
 * nothing here.
 */
export const BACKDROP_MESHES: Readonly<Record<string, string>> = {
  wadi_halam_kit: 'backdrop/wadi_halam_kit.glb',
};

/**
 * The Meshy-sourced props (ground plan 2, Task 3 -- ART_PIPELINE §6). Keyed by
 * `PropKindName` (mirroring `PropKind`,
 * `packages/render/src/three/terrain/prop-role.ts`), the same way
 * `DECOR_MESHES` is keyed by family rather than by unit type: nothing in the
 * sim has a "jersey barrier".
 *
 * Task 4 wires the fetch: `propKindsFor` below decides whether a map wants
 * the set at all, and `meshPlanFor`/`meshManifestFor` carry it through the
 * same per-roster plumbing every other asset class uses.
 */
export const PROP_MESHES: Readonly<Record<PropKindName, string>> = {
  jersey_barrier: 'props/jersey_barrier.glb',
  water_tank: 'props/water_tank.glb',
  satellite_dish: 'props/satellite_dish.glb',
  laundry_line: 'props/laundry_line.glb',
  tyre_pile: 'props/tyre_pile.glb',
  rebar: 'props/rebar.glb',
  wrecked_car: 'props/wrecked_car.glb',
  // The wetland's two (GH-871 P3): procedural Blender, `tools/terrain/build_wetland_props.py`.
  round_bale: 'props/round_bale.glb',
  culvert_pipe: 'props/culvert_pipe.glb',
  // The tunnel pieces (GH-227, 2026-09-30): loaded for every map (a sandbox
  // `&tunnel` synthesises a route on a map that declares none), placed by
  // `three/tunnel-props.ts` from the sim, never by `prop-place.ts`.
  tunnel_mouth: 'props/tunnel_mouth.glb',
  tunnel_mouth_collapsed: 'props/tunnel_mouth_collapsed.glb',
  tunnel_vent: 'props/tunnel_vent.glb',
  tunnel_vent_collapsed: 'props/tunnel_vent_collapsed.glb',
  spoil_heap: 'props/spoil_heap.glb',
};

/**
 * Shipped GLBs that are deliberately never loaded, each with the reason.
 *
 * This is the ONLY way a file under `art/meshes/**` may go unclaimed:
 * `mesh-catalogue.test.ts` fails by name on anything else. The list is the
 * difference between "we decided not to draw this" and the six-times-repeated
 * bug where art shipped, passed every gate, and drew nothing.
 *
 * All three are `tools/units/kit.py` builds superseded by a Meshy asset. They
 * stay on disk because `export_mesh_team.py <id>` keeps regenerating them and
 * because `mesh_gait.test.ts` measures `mortar_team.glb` as the scale
 * reference for the asset that replaced it -- so each swap stays one line to
 * revert.
 */
export const RETIRED_MESH_FILES: Readonly<Record<string, string>> = {
  // Empty since B7 (GH-179, 2026-10-01): the three kit builds it held
  // (`inf_squad.glb`, `mortar_team.glb`, `yahalom_squad.glb`) are live again
  // under the same names, as Meshy figures through the crew importer.
};

/**
 * Files the catalogue CLAIMS whose art is not on disk yet, each naming the change that lands it. A named exemption from
 * "claims nothing that is not on disk", never a blanket skip: `mesh-catalogue.test.ts` fails the day one of these files
 * appears (delete its entry then, and the claim is held to the disk like every other), and fails on an entry the
 * catalogue does not claim. The renderer survives a missing one: the type draws a proxy and says so.
 *
 * Empty since the compound gate's art landed (GH-1438 E2): `compound_gate`, `compound_gate_ns` and their wrecks.
 */
export const STAGED_MESH_FILES: Readonly<Record<string, string>> = {};

/**
 * Art that has landed AHEAD of the type that will draw it -- the opposite
 * of retirement. Two batches hold files here today (the GH-277 field works
 * and the forward camp now live in `BUILDING_MESHES`): GH-298's four officers
 * (spec `2026-09-30-field-commanders-design.md` §7, §8.2 E1), whose unit
 * types arrive at Stage 5 (which moves each file into `RIGGED_UNIT_MESHES`
 * / `VEHICLE_UNIT_MESHES`, runs `pnpm gait:meshes` on the teams -- it is
 * scoped to the catalogue -- and deletes it here); and the E5 special forces
 * (GH-181), whose unit JSON is staged under `docs/campaign/special_units/e5/`
 * until E5 Task 9 wires the catalogue. Each entry names the type that will
 * claim it, so "not drawn yet" and "decided not to draw"
 * (`RETIRED_MESH_FILES`) stay distinguishable.
 */
export const HELD_MESH_FILES: Readonly<Record<string, string>> = {
  'officer_infantry.glb': 'officer_infantry (GH-298 Stage 5)',
  'officer_fires.glb': 'officer_fires (GH-298 Stage 5)',
  'officer_engineer.glb': 'officer_engineer (GH-298 Stage 5)',
  'vehicles/officer_armour.glb': 'officer_armour (GH-298 Stage 5)',
};

/**
 * The served URL for one catalogue path -- `assets/meshes/<file>`, through
 * Vite's `publicDir`.
 *
 * **This used to be seven `new URL(..., import.meta.url)` forms globbing
 * `art/meshes/`, and the change is the whole of level load time step 4.**
 * `art/meshes/` is the uncompressed SOURCE of record now -- what
 * `pnpm validate:meshes` renders, what `tools/building_facing.py`
 * rasterises, what the mesh contract is checked against -- and
 * `assets/meshes/` is the Draco-compressed copy that ships, written from it
 * by `pnpm encode:meshes` (75.47 MiB -> 25.98). The same split the ground
 * tiles have used since step 2, for the same reason: the gates should judge
 * the geometry the artist exported, not a quantised copy of it.
 *
 * Three consequences of moving to `publicDir`, none of them incidental:
 *
 *  - **No Vite glob, so no baked directory listing** -- which retires the
 *    GH-147 failure mode for meshes entirely rather than working around it.
 *    A file under `publicDir` is served by path and watched by Vite's own
 *    watcher, so there is no snapshot to go stale. `vite-plugin-asset-watch.ts`
 *    stays for `art/blend/soldier/`, the one glob left.
 *  - **No content hash in the filename.** Every other large binary this game
 *    ships already comes from `publicDir` unhashed -- sprite sheets, ground
 *    textures, fonts, audio, video -- so meshes were the odd ones out, and
 *    Pages' `max-age=600` is what governs all of them alike.
 *  - **A missing file 404s as `index.html` again**, which is the trap GH-147
 *    documented: the SPA fallback answers 200 and `GLTFLoader` reports
 *    `SyntaxError: Unexpected token '<'` naming a file nobody touched. It is
 *    caught earlier now and by construction -- `encode-meshes.ts --check`
 *    fails CI when `art/meshes` and `assets/meshes` disagree in either
 *    direction, and `mesh-catalogue.test.ts` pins the catalogue against
 *    what is on disk.
 */
export function meshUrl(file: string): string {
  return `${import.meta.env.BASE_URL}meshes/${file}`;
}

/**
 * Where the Draco decoder is fetched from -- `${BASE}draco/`, self-hosted
 * beside the meshes it decodes.
 *
 * A function here rather than a `${BASE}draco/` literal at each call site,
 * and the reason is a regression rather than tidiness. Every shipped GLB is
 * Draco-compressed (level load time, step 4), so EVERY entry point that
 * loads one has to supply this -- and there are two, not one:
 * `main.ts` builds a `ThreeRenderer`, and `ui/menu.ts` mounts the campaign
 * board, which constructs no renderer at all. The board was missed, fetched
 * its diorama, threw `No DRACOLoader instance provided`, and fell back to
 * the flat PNG. One spelling, in the file that already owns every other
 * asset URL, is what keeps a third entry point from inventing its own.
 */
export function dracoDecoderPath(): string {
  return `${import.meta.env.BASE_URL}draco/`;
}

/** Every file path any table above claims. The completeness gate compares
 *  this against what `art/meshes/**` actually holds, in both directions. */
export function claimedMeshFiles(): Set<string> {
  const out = new Set<string>();
  for (const entry of Object.values(RIGGED_UNIT_MESHES)) for (const f of entry.files) out.add(f);
  for (const f of Object.values(VEHICLE_UNIT_MESHES)) out.add(f);
  for (const b of Object.values(BUILDING_MESHES)) {
    out.add(b.idle);
    out.add(b.wreck);
    if (b.construction !== undefined) out.add(b.construction);
    if (b.lod1 !== undefined) out.add(b.lod1);
  }
  for (const files of Object.values(DECOR_MESHES)) for (const f of files) out.add(f);
  for (const f of Object.values(DECOR_LOD1)) out.add(f);
  for (const f of Object.values(VFX_MESHES)) out.add(f);
  for (const f of Object.values(CAMPAIGN_MESHES)) out.add(f);
  for (const f of Object.values(BACKDROP_MESHES)) out.add(f);
  for (const f of Object.values(PROP_MESHES)) out.add(f);
  return out;
}

/** Whether this unit type has a mesh at all. A type with none keeps its
 *  billboard, which is what makes the mesh path additive. */
export function hasUnitMesh(typeId: string): boolean {
  return typeId in RIGGED_UNIT_MESHES || typeId in VEHICLE_UNIT_MESHES;
}

/**
 * Which meshes one map and one roster actually need -- extracted out of
 * `bootBattlefield` (Task 2 of the scene-host plan) as the shape both a
 * mission boot and, later, the menu's own diorama can ask for. The unit split
 * is roster-driven (a type with no mesh drops out rather than falling back to
 * anything here -- `hasUnitMesh` is the billboard-fallback question, answered
 * by the caller); the building split is stand-driven, PLUS whatever the
 * caller names in `extraStructures` -- `camp` is the one building type that
 * arrives from mission JSON rather than a map symbol, so a map's own
 * `structures` list alone would miss it. Decor is never a second rule: it is
 * `decorFamiliesFor(map)`, verbatim. Props are the same shape again:
 * `propKindsFor(map)`, verbatim.
 */
export interface MeshPlan {
  readonly rigged: ReadonlySet<string>;
  /** GH-1438 E14: the mission's `civilians.figures`. `adults` leaves `CHILD_FIGURE_FILES` out of every rigged type's
   *  variant list (today the `civilians` type's child), so the rotation `pickMeshVariant` draws runs over adults alone. */
  readonly civilianFigures: CivilianFigures;
  readonly vehicles: ReadonlySet<string>;
  readonly buildings: ReadonlySet<string>;
  readonly decor: ReadonlySet<DecorFamilyName>;
  readonly props: ReadonlySet<PropKindName>;
  /** The map's backdrop kit id, or null (almost every map). */
  readonly backdrop: string | null;
}

export function meshPlanFor(
  map: ParsedMap,
  roster: ReadonlySet<string>,
  extraStructures: readonly string[] = [],
  civilianFigures: CivilianFigures = 'all'
): MeshPlan {
  const structureTypes = new Set(map.structures.map((b) => b.type));
  for (const id of extraStructures) structureTypes.add(id);
  return {
    rigged: new Set([...roster].filter((id) => id in RIGGED_UNIT_MESHES)),
    civilianFigures,
    vehicles: new Set([...roster].filter((id) => id in VEHICLE_UNIT_MESHES)),
    buildings: new Set([...structureTypes].filter((id) => id in BUILDING_MESHES)),
    decor: decorFamiliesFor(map),
    // The tunnel pieces ride along on every map: a route can be synthesised
    // by the sandbox on a map that declares none, and the five GLBs are
    // ~115 KB together.
    props: new Set([...propKindsFor(map), ...TUNNEL_PROP_KIND_NAMES]),
    backdrop: map.backdrop?.kit ?? null,
  };
}

/**
 * Every planned id resolved to a served URL, in catalogue order -- the id ->
 * URL mapping `bootBattlefield` used to spell inline for each of its four
 * loader calls, now the one place that arithmetic happens. Building entries
 * carry only the STANDING url: the wreck half is fetched later, after the
 * first frame (`bootBattlefield`'s own `wreckMeshLoader`), which is why this
 * type has no `wreck` field to forget to fill in.
 */
export interface MeshManifest {
  readonly rigged: readonly { id: string; urls: readonly string[]; faction: MeshFactionName }[];
  readonly vehicles: readonly { id: string; url: string }[];
  readonly buildings: readonly { id: string; url: string; construction?: string; lod1?: string }[];
  readonly decor: ReadonlyMap<string, string>;
  readonly props: ReadonlyMap<PropKindName, string>;
  /** The backdrop kit's served URL, or null. A kit id with no entry in `BACKDROP_MESHES` is null too: the
   *  renderer then has nothing to fetch and the map keeps its skirt. */
  readonly backdrop: string | null;
}

/** GH-1438 E14: which civilian figures a mission draws (`civilians.figures` in mission.schema.json). */
export type CivilianFigures = 'all' | 'adults';

/** GH-1438 E14: a mission's `civilians.figures`, read in ONE place (`main.ts` hands the result to `meshPlanFor` and to
 *  the late load). Absent mission, absent block or absent field: `all`. Structural, so this module stays off `@lions/sim`. */
export function civilianFiguresOf(
  mission: { readonly civilians?: { readonly figures?: CivilianFigures } } | undefined
): CivilianFigures {
  return mission?.civilians?.figures ?? 'all';
}

/** GH-1438 E14 (D18, Option A, adopted: "no child figure among people under aimed fire"; proposal N8, not adopted,
 *  would extend it to people led away or carried off): the child figures. A file here that is in no rigged entry
 *  would make `adults` a silent no-op, which `mesh-catalogue.test.ts` refuses. */
export const CHILD_FIGURE_FILES: ReadonlySet<string> = new Set(['civilians/civilian_child.glb']);

/** A rigged type's GLB files, in variant order, under a mission's `civilians.figures`: every file, or with
 *  `adults` every file but the child figures. The ONE place the filter is applied, so the boot load and a late load
 *  (`main.ts`'s `ensureUnitMesh`) cannot disagree on which figures a civilian draws. */
export function riggedUnitFiles(id: string, figures: CivilianFigures): readonly string[] {
  const files = RIGGED_UNIT_MESHES[id].files;
  return figures === 'adults' ? files.filter((f) => !CHILD_FIGURE_FILES.has(f)) : files;
}

export function meshManifestFor(plan: MeshPlan): MeshManifest {
  return {
    rigged: [...plan.rigged].map((id) => ({
      id,
      urls: riggedUnitFiles(id, plan.civilianFigures).map(meshUrl),
      faction: RIGGED_UNIT_MESHES[id].faction,
    })),
    vehicles: [...plan.vehicles].map((id) => ({ id, url: meshUrl(VEHICLE_UNIT_MESHES[id]) })),
    buildings: [...plan.buildings].map((id) => {
      const { idle, construction, lod1 } = BUILDING_MESHES[id];
      return {
        id,
        url: meshUrl(idle),
        ...(construction === undefined ? {} : { construction: meshUrl(construction) }),
        ...(lod1 === undefined ? {} : { lod1: meshUrl(lod1) }),
      };
    }),
    decor: new Map(
      [...plan.decor].flatMap((fam) =>
        [
          ...DECOR_MESHES[fam].map((file, v): [string, string] => [`${fam}_${v}`, meshUrl(file)]),
          ...(DECOR_LOD1[fam] === undefined ? [] : [[`${fam}_lod1`, meshUrl(DECOR_LOD1[fam] as string)] as [string, string]]),
        ]
      )
    ),
    props: new Map([...plan.props].map((kind): [PropKindName, string] => [kind, meshUrl(PROP_MESHES[kind])])),
    backdrop: plan.backdrop !== null && plan.backdrop in BACKDROP_MESHES ? meshUrl(BACKDROP_MESHES[plan.backdrop]) : null,
  };
}

/**
 * Every unit type id a mission can put on the field.
 *
 * A RECURSIVE WALK of the mission JSON rather than a list of the fields that
 * name a unit (`starting_force[].unit`, `enemy.waves[].units[].type`,
 * `civilians`, a trigger's spawn, ...). That is deliberate, and it is the same
 * argument `vite-plugin-asset-watch.ts` makes for deriving its directories: a
 * hand-kept field list goes stale the first time `mission.schema.json` grows a
 * new place to name a unit, and it goes stale SILENTLY -- the mission would
 * simply field a unit whose mesh was never queued. A walk cannot go stale.
 *
 * Only string VALUES are matched, not dictionary keys. A key walk was written
 * first, on the theory that `civilians` reaches a mission only as the key of
 * its own block -- measured across all fourteen shipped missions, it adds
 * nothing any of them do not already name in a `unit` field, and
 * `mission.schema.json` requires `civilians.groups` to be a list of
 * `placement`s, so it cannot. It was deleted rather than kept as insurance:
 * an unfalsifiable branch reads as a safety check and is not one.
 *
 * Over-collection is the safe direction and is accepted: a mission whose
 * briefing text happened to be exactly `"technical"` would download one mesh
 * it does not need, where a miss would leave a unit drawing a billboard (or,
 * for `civilians`, nothing at all) until the sweep in `main.ts` caught it.
 */
export function missionUnitTypes(mission: unknown, unitIds: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      if (unitIds.has(node)) out.add(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const v of node) walk(v);
      return;
    }
    if (node !== null && typeof node === 'object') {
      for (const [, v] of Object.entries(node as Record<string, unknown>)) {
        walk(v);
      }
    }
  };
  walk(mission);
  return out;
}

/**
 * GH-3167: the unit types a mission names, in the order it brings them (`RendererOptions.vehicleOrder`): everything placed at the start, then the enemy
 * waves and the timed reinforcements by their second, then what a zone or an event calls, whose moment nobody knows. Each group keeps
 * the mission file's own order. Built on `missionUnitTypes`, so a place to name a unit that this function does not know still counts, last.
 */
export function vehicleArrivalOrder(mission: MissionArrivals, unitIds: ReadonlySet<string>): string[] {
  const timed: { at: number; what: unknown }[] = [];
  const called: unknown[] = [];
  for (const w of mission.enemy?.waves ?? []) {
    if (w.at_seconds !== undefined) timed.push({ at: w.at_seconds, what: w });
    else called.push(w);
  }
  for (const t of mission.triggers ?? []) {
    if (t.on.kind === 'timer_s' && t.on.value !== undefined) timed.push({ at: t.on.value, what: t.do });
    else called.push(t.do);
  }
  timed.sort((a, b) => a.at - b.at);
  const parts = [mission.starting_force, mission.enemy?.garrison, ...timed.map((t) => t.what), ...called, mission];
  return [...new Set(parts.flatMap((p) => [...missionUnitTypes(p, unitIds)]))];
}

/** The parts of a mission `vehicleArrivalOrder` reads by name. */
interface MissionArrivals {
  readonly starting_force?: unknown;
  readonly enemy?: { readonly garrison?: unknown; readonly waves?: readonly { readonly at_seconds?: number }[] };
  readonly triggers?: readonly { readonly on: { readonly kind: string; readonly value?: number }; readonly do: unknown }[];
}

/** One unit as `deferredBuildables` reads it: only the two fields it filters on. */
interface DeferrableUnit {
  readonly id: string;
  readonly faction: string;
}

/**
 * The unit types a `resources` mission fetches AFTER it is running, cold: every
 * KDF type with a mesh that the roster did not already queue AND that the
 * player's campaign has opened.
 *
 * `isOpen` is the campaign gate (`unlockReason(...) === null` against the
 * ledger and the bought set the mission was booted with). A gate-closed type
 * cannot be built this mission -- `MissionRuntime.canBuild` refuses it first --
 * and the gate cannot open mid-mission, because its inputs (stars, Conduct,
 * cleared missions, bought units) are the INCOMING ledger and account. Fetching
 * and parsing its GLB buys a mesh nothing can draw, and the geometry stays in
 * ArrayBuffers for the whole mission (the textures are cold, the vertices are
 * not). 26 of the 31 KDF units are gated, and every credit-only special unit
 * that landed on 22-25 Oct raised `umm_zeitoun_4_clearance`'s JS reading on a
 * fresh account (CI `perf:memory`, 123.7 -> 154.1 MiB) until the 154 MiB
 * ceiling failed. A type that slips through anyway (a roster miss) is still
 * caught, loudly, by the 1 Hz sweep in `main.ts`.
 */
export function deferredBuildables(
  units: Iterable<DeferrableUnit>,
  roster: ReadonlySet<string>,
  isOpen: (id: string) => boolean
): Set<string> {
  const out = new Set<string>();
  for (const u of units) {
    if (u.faction === 'kdf' && hasUnitMesh(u.id) && !roster.has(u.id) && isOpen(u.id)) out.add(u.id);
  }
  return out;
}

/** One unit type as `withWoundedTypes` reads it: only `hull.wounds.type`. */
interface WoundsTypeOf {
  readonly hull?: { readonly wounds?: { readonly type: string } };
}

/**
 * The boot rule for the wounded (GH-707 P3): `roster` plus the `hull.wounds.type`
 * of every type in it, so the man a squad sheds has his mesh queued at boot with
 * the squad that sheds him. No mission JSON names a `wounded_*` type -- the sim
 * makes them -- so neither `missionUnitTypes` nor a placement table can find
 * them, and without this the first man down would reach the field with no mesh
 * and be caught (loudly, by name) by `main.ts`'s 1 Hz sweep. Every roster the
 * battlefield builds (mission, sandbox, versus room) goes through this once.
 *
 * One step deep on purpose: a `wounded_*` type carries no `hull.wounds` of its
 * own. An in-place type (the civilians) names ITSELF, already in the roster. An
 * id with no catalogue entry is dropped later by `meshPlanFor`, so it costs
 * nothing here (and `mesh_roster.test.ts` refuses one in the data).
 */
export function withWoundedTypes(
  roster: ReadonlySet<string>,
  unitsById: Readonly<Record<string, WoundsTypeOf | undefined>>
): Set<string> {
  const out = new Set(roster);
  for (const id of roster) {
    const w = unitsById[id]?.hull?.wounds;
    if (w !== undefined) out.add(w.type);
  }
  return out;
}

/**
 * Which decor families a map can place.
 *
 * Mirrors `three/terrain/decor-place.ts`'s `familyFor` and its blocked-tile
 * skip, one branch at a time, as a whole-map question rather than a per-tile
 * one. That IS a second copy of a rule, which this repository has been bitten
 * by before -- so it is pinned rather than trusted:
 * `mesh-catalogue.test.ts` runs the real `decorPlacements` over every shipped
 * map and fails if a family actually placed is missing from this set.
 *
 * The density roll can leave a family with zero placements on a map that
 * offers it, so this is a superset. One decor GLB downloaded and never drawn
 * costs 130 kB; one missing leaves bare ground.
 */
export function decorFamiliesFor(map: ParsedMap): Set<DecorFamilyName> {
  const out = new Set<DecorFamilyName>();
  const { width, height, blocked, cover, decor, boulder } = map;
  // The species `decor-place.ts` reads, through the same function the
  // renderer's tones come from -- NOT a literal per theme, which is the trap
  // the old `terrain === 'green'` ternary was: a third species broke it.
  const tones = terrainTonesFor(map);
  const extra = tones.openScatter;
  // The theme's grass/bush remap (`TerrainTones.familyRemap`), applied wherever
  // `decor-place.ts` pushes a placement: the catalogue fetches the family that
  // will be drawn, and a theme that renames `grass` never draws `grass`.
  const remap = tones.familyRemap;
  const drawn = (f: 'grass' | 'bush'): DecorFamilyName => (f === 'grass' ? remap?.grass : remap?.bush) ?? f;
  let sawOpen = false;
  let sawMarsh = false;
  for (let t = 0; t < width * height; t++) {
    const d = decor[t];
    // A ridge is the one blocked tile that draws decor; every other blocked
    // tile is a building or fence whose box owns that ground entirely.
    if (blocked[t] !== 0 && d !== DECOR.ridge) continue;
    // Before the boulder branch, mirroring `familyFor`'s own order: a `d`
    // tile sets the boulder mask too, so testing that first would fetch
    // boulder GLBs for a map whose only vehicle obstacle is a ditch and
    // never fetch the ditch at all.
    if (d === DECOR.ditch) {
      out.add('ditch');
      continue;
    }
    // Before the boulder branch for the same reason: a `~` tile sets the
    // boulder mask too, and `familyFor` answers `reed` first.
    if (d === DECOR.marsh) {
      out.add('reed');
      sawMarsh = true;
      continue;
    }
    if (boulder[t] !== 0) {
      out.add('boulder');
      continue;
    }
    if (d === DECOR.road) continue;
    // Must agree with `decor-place.ts`'s `familyFor` and with
    // `TERRAIN_THEMES[map.terrain].groveFamily`: fetching the family the
    // renderer will not place leaves a grove drawing nothing at all.
    if (d === DECOR.grove) out.add(tones.groveFamily);
    else if (d === DECOR.knoll) out.add('rock');
    else if (d === DECOR.ridge) out.add('slab');
    else if (cover[t] > 0) out.add(drawn('bush'));
    else {
      // The fallback branch rolls between the two per tile, so a map with any
      // plain open ground can produce either -- unless the theme keeps no sand.
      out.add(drawn('grass'));
      if (!extra || extra.sandKeep > 0) out.add('sand');
      sawOpen = true;
    }
  }
  // GH-322's open-ground pass places these four on plain open ground.
  if (extra && sawOpen) {
    out.add(extra.tree);
    out.add('boulder');
    out.add(drawn('bush'));
    out.add('rock');
  }
  // The waterside pass (GH-871 R-8) stands a tree on plain open ground within
  // `reach` tiles of a `~` tile. A superset: it asks for plain ground, not for
  // the road clearance the placer also demands.
  const water = tones.waterside;
  if (water && sawMarsh && openBesideMarsh(map, water.reach)) out.add(water.tree);
  return out;
}

/** Whether a plain open tile (no building, boulder mask, cover or decor) lies
 *  within Chebyshev `reach` of a marsh tile. */
function openBesideMarsh(map: ParsedMap, reach: number): boolean {
  const { width, height, blocked, cover, decor, boulder } = map;
  for (let t = 0; t < width * height; t++) {
    if (decor[t] !== DECOR.none || blocked[t] !== 0 || cover[t] !== 0 || boulder[t] !== 0) continue;
    const x = t % width;
    const y = (t - x) / width;
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        if (decor[ny * width + nx] === DECOR.marsh) return true;
      }
    }
  }
  return false;
}

/**
 * Which prop kinds a map can place -- ground plan 2, Task 4, R-8. Mirrors
 * `three/terrain/prop-place.ts`'s own gate for whether `propPlacements` can
 * ever produce a candidate at all: a road tile or a building tile somewhere
 * on the map (`isBuildingTile`'s own "blocked and not a ridge" rule, restated
 * here for the same eslint reason `decorFamiliesFor` restates `familyFor`).
 *
 * A SUPERSET, exactly like `decorFamiliesFor` is one: it answers "could this
 * map ever want kind K", not "does it". `propPlacements`'s own YARD_P/
 * ROADSIDE_P rolls can leave a kind with zero placements on a map that offers
 * it (a single small building might roll no yard object at all), and the
 * cost of fetching one prop GLB that draws nothing is a few kB against a 404
 * on one that does.
 *
 * Unlike `decorFamiliesFor`, this is an all-or-nothing answer -- every kind
 * or none -- because N-9's yard/roadside split is a POSITION rule, not a
 * per-kind availability rule: nothing about a map says "this map can place a
 * water tank but never a satellite dish". `mesh-catalogue.test.ts` pins this
 * against the real `propPlacements` the same way its decor block pins
 * `decorFamiliesFor` against `decorPlacements`.
 */
export function propKindsFor(map: ParsedMap): ReadonlySet<PropKindName> {
  const { width, height, blocked, decor } = map;
  // A theme's own prop mix (the wetland's, GH-871 P3) adds the kinds it names to the shared seven.
  const mixed = terrainTonesFor(map).propMix;
  const named = new Set<PropKindName>(PROP_KIND_NAMES);
  for (const [kind] of [...(mixed?.yard ?? []), ...(mixed?.roadside ?? [])]) named.add(kind);
  for (let t = 0; t < width * height; t++) {
    if (decor[t] === DECOR.road) return named;
    // "Building tile" mirrors `isBuildingTile`: blocked and not a ridge --
    // the ridge is the one blocked tile that is not a structure.
    if (blocked[t] !== 0 && decor[t] !== DECOR.ridge) return named;
  }
  return new Set();
}
