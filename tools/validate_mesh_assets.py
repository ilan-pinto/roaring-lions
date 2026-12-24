#!/usr/bin/env python3
"""
Roaring Lions -- Phase G mesh art gate.

`validate_assets.py` defines four checks -- PALETTE, RESERVED, ALPHA and
SILHOUETTE -- written for the billboard sprite sheets, which are retired
(WP-A3.3); its sprite CLI is retired with them, and it survives as the
library this gate imports. This script renders every mesh headlessly at the
locked dimetric angle (`tools/render_mesh_gate.py`, run inside Blender, which
see for how and why), then runs those SAME checks against the result by
importing `validate_assets.py` and calling its own functions -- not a second
implementation of palette or IoU maths.

    python3 tools/validate_mesh_assets.py
    python3 tools/validate_mesh_assets.py --out /tmp/mesh-renders   # keep the renders
    python3 tools/validate_mesh_assets.py --blender /path/to/blender
    python3 tools/validate_mesh_assets.py --vehicles-dir <scratch>  # falsify on GLB copies

`--vehicles-dir` stands a directory in for `art/meshes/vehicles/` everywhere
this gate reads vehicles: the renders (passed through to
`render_mesh_gate.py`), the kit checks, the wreck census and the wreck byte
checks on the source side (the Draco mirror is still `assets/meshes/vehicles/`).
It exists so a check can be watched going red on mutated scratch COPIES of the
vehicle GLBs without touching the tree.

## Kitted vehicles: checked from the bytes AND rendered (plan 3, GH-238)

`check_vehicle_kits` holds every `kit_*` node to contract v5 from the JSON
chunk (host, parent, TRS, material, attributes, one primitive, tier, a track
the unit's JSON declares, <= 5,000 kit triangles a vehicle).
`render_mesh_gate.render_vehicle_kit` renders a painted maximum-kit pose and
the twelve variants spec §4 measured (nine for the D9), each framed to its own
bounds; `check_kit_census` requires every one of them, and
`check_kit_collisions` holds each against every other unit's shipped mask at
`IOU_LIMIT`, the vehicle's own base excluded.

## What is compared against what, and why

Two comparisons, run separately, because they answer different questions:

1. **Palette / reserved-band / alpha-binary / framing**, per rendered mesh,
   exactly as `validate_assets.check_image` and `check_framing` already
   define them. A raw Cycles render is continuous, not quantized -- every
   other Blender output in this pipeline
   (`render_team.py`, `render_eitan.py`, `render_vehicle.py`) goes through
   `quantize_sprites.py` before the art gate ever sees it, and this script
   does the same rather than inventing a looser rule for meshes.

2. **Silhouette IoU**, at gameplay zoom, comparing every mesh's
   representative pose against every OTHER mesh's -- mesh against mesh only.
   Until WP-A3.3 it also compared each mesh against every other unit's
   billboard sprite (`assets/sprites/`), excluding the unit's OWN retired
   sprite (`own_sprite_dirs`, `VEHICLE_OWN_SPRITES`); every unit draws a mesh
   now, so mesh-vs-mesh covers every pair a player can see, and the sprite
   half and its exclusion table are deleted.

Never adjusts `IOU_LIMIT` or `MIN_FILL` to make a result pass -- both are
imported from `validate_assets.py`, not redeclared, so there is nowhere here
to move them even by accident.

## Decor is checked a THIRD way, and never rendered by this gate at all

## Buildings are checked a FOURTH way, also against the raw bytes

`tools/building_facing.py` (GH-142) answers a question no render this gate
makes could: of a building's four elevations, is the one carrying its
facade among the two the game's fixed dimetric camera can SEE. The rendered
PNG above is one locked pose, and a building's whole orientation problem is
which side that pose is of. A building never turns at runtime
(`mesh-building.ts`: "leaves rotation at identity"), so the answer is baked
at export and, until this, was checked by nothing at all -- house and
apartment were correct because two export scripts measured it by hand and
said so in prose. That was harmless while buildings were palette-painted
boxes with no picture on any face, and stopped being harmless at `d63cd36`,
when three of them started shipping a photographed facade. See that
module's docstring for what it measures, what it deliberately does not, and
why the shipped `warehouse` is allowed to have no front.

## Vehicles are checked a FIFTH way, also against the raw bytes

Every `art/meshes/vehicles/*.glb` carries a WRECK -- a `death_root` node of
static `WRECK_*` children sharing their live twins' meshes, plus the two
clips `idle` and `wreck` that scale one half to zero and the other to one
(`docs/superpowers/specs/2026-09-14-vehicle-wreck-design.md` §4.1, written
by `pnpm wreck:meshes`). `check_vehicle_wrecks` below reads that contract
straight out of the glTF JSON, for the same reason the decor and facing
checks read bytes: the render this gate makes cannot see it. The live render
deliberately HIDES the death root (`render_mesh_gate.py`'s
`hide_death_root`, so the palette/framing/silhouette checks keep judging the
live vehicle), so a file that lost its wreck would render identically and
pass every pixel check here while a destroyed vehicle drew nothing in the
game.

The failure this exists to catch is quiet in both directions. A re-export
that skips the pass produces a GLB that LOADS fine -- `buildVehicleMeshTemplate`
is happy with zero animations, `instantiateVehicleMesh` allocates no mixer,
and the only symptom is a vehicle that vanishes at t=0, which is exactly the
bug the wreck was built to fix. And a half-applied pass (a death root whose
children reference their own COPIES of the geometry rather than the live
meshes) costs 1.6-3.4 MiB per file with nothing on screen to show for it.
Both are invisible to a picture; both are one `!=` away in the JSON.

Both trees are read, not one: `art/meshes/vehicles/` and the Draco mirror
`assets/meshes/vehicles/`. The mirror is the artefact a browser downloads,
no other gate parses its node graph, and `pnpm encode:meshes -- --check`
compares hashes -- it proves the mirror matches the source it was made from,
which is not the same as proving the encoder carried the contract across.

## And a SIXTH way: the wreck is rendered and judged, not only parsed

`render_mesh_gate.render_vehicle_wreck` takes a second photograph of every
vehicle -- the death root alone, through the camera the LIVE pose was framed
with -- and `load_mesh_masks` reads it back beside the live mask. Two checks
run on it, `check_wreck_distinct` and `check_wreck_collisions`, and they
answer the one question the bytes cannot: the contract above is entirely
satisfied by a recipe that displaced NOTHING, which ships a vehicle that
explodes into an identical copy of itself. Holding the two masks to one
camera is what makes that measurable, and the floor (`WRECK_MIN_DISTINCT`)
is taken from the eleven shipped results rather than guessed -- the
derivation and all eleven numbers are written beside the constant, and it is
RE-DERIVED whenever the recipe is tuned, because a floor calibrated against
poses that no longer ship is measuring nothing in particular.

A third check runs first and is easy to miss the point of:
`check_wreck_census` compares the wreck renders that EXIST against the
vehicle directory. Both checks above iterate `wreck_masks`, so a vehicle
whose wreck render never happened is checked zero times by either of them
and the only trace is a smaller count on the passing line.

Charring is NOT checked by any of it and cannot be: it is a runtime
treatment of anything marked `rl_wreck` (spec §4.3), applied by the
renderer's material path, and this gate repaints every vehicle from the
palette tables before rendering -- the wreck children carry their live
twins' `rl_role`, so they come out in the LIVING colours. What is judged is
the wreck's SHAPE. The passing path says both halves out loud, the way the
`NOT palette-checked` lines do for textured buildings.

`art/meshes/decor/*.glb` (scattered terrain props -- `docs/superpowers/plans/
2026-09-01-terrain-c-mesh-decor.md`, Task 4) skips `render_mesh_gate.py`
entirely: that script's own `render_one` returns early for `mesh_kind() ==
'decor'`, the same early-return `vfx` already gets, and for the same reason
given there -- a rock or a grass tuft is not a unit, has no faction, and the
"does this collide in silhouette with some OTHER unit" question this gate's
whole IoU apparatus exists to answer has no meaning for it. So there is no
rendered PNG to run `check_image`/`silhouette` against, and `check_decor_meshes`
below checks the one thing that DOES apply to decor -- the mesh contract
itself (zero materials, zero images, zero textures, every mesh node's
`extras.rl_role` inside the closed `{foliage, trunk, rock, sand}` set from
`packages/render/src/three/terrain/decor-role.ts`) -- directly against the
raw GLB bytes, the same minimal JSON-chunk parse `render_mesh_gate.py`'s own
`read_glb_json` uses, copied rather than imported because that module opens
with `import bpy` and cannot load in this plain-`python3` process. An empty
`art/meshes/decor/` (the state before Task 4 lands any asset) is not a
failure -- `glob` returning nothing means zero iterations, zero failures.

`art/meshes/props/*.glb` (ground plan 2, Task 3 -- jersey barrier, water tank,
satellite dish, laundry line, tyre pile, rebar, wrecked car) are checked a
THIRD way, props, the same way: `mesh_kind() == 'props'` returns early in
`render_mesh_gate.py` for the identical reason decor does (a wrecked car on
the roadside is not a unit and has no faction to collide with), and
`check_prop_meshes` below reads the raw GLB bytes for the mesh contract only
-- zero materials/images/textures, every mesh node's `rl_role` inside the
closed `PROP_ROLES` set from `packages/render/src/three/terrain/prop-role.ts`,
every triangle count under that kind's own `PROP_TRI_CAPS` entry.

`art/meshes/backdrop/*.glb` (the Wadi Halam valley kit, GH-161) is checked a
SIXTH way, raw bytes again: `render_mesh_gate.py` returns early for
`mesh_kind() == 'backdrop'` (a landform is not a unit, and its subject is
colour at a constant normal), and `check_backdrop_meshes` below checks the
kit's own contract -- the atlas, the closed piece list, the caps -- against
the GLB. It is the only directory whose files ship a texture AND are not
palette-checked by a render; the passing path says so.
"""
import argparse
from collections import Counter
import glob
import itertools
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)

# Building types that ship their OWN baked material instead of being
# repainted from the palette -- the project lead's explicit override of the
# mesh contract's "a GLB carries zero materials" rule:
#
#     "i have provided a very detailed blender files and i want them to be
#      used as is unless ill provide other instruction."
#
# Must stay in step with `TEXTURED_BUILDING_TYPES` in
# `packages/render/src/three/units/textured-building.ts`. The two are pinned
# against each other by `textured-building.test.ts`, which parses THIS set
# out of THIS file -- so adding a type on one side and not the other fails
# `pnpm test` rather than silently un-gating a check.
#
# WHY AN EXEMPTION IS NEEDED AT ALL, given the gate passes without one. It
# passes for the wrong reason: `render_mesh_gate.py`'s `apply_building_
# materials` REPAINTS every building mesh from the palette before rendering
# it, so a textured GLB is checked as a palette-painted stand-in for itself
# and `check_image` can only ever agree. Left alone, this gate would go on
# reporting these three as palette-conformant while the game draws a
# photograph -- a green check on a thing it is not looking at. Skipping the
# check and SAYING SO is the honest state; weakening the check for every
# building to accommodate three would be the dishonest one.
#
# What is skipped: the palette-conformance, framing and minimum-fill checks
# (`check_image`, `check_framing`, `MIN_FILL`). What still runs: the
# silhouette IoU comparison against every other mesh and sprite -- a textured
# building must still not read as some other building.
TEXTURED_BUILDING_EXEMPT = {
    "house", "apartment", "warehouse", "clinic", "hall", "fence",
    # GH-277 field works, militia (Q11: textured); see textured-building.ts.
    "militia_observation_post", "militia_weapons_workshop", "militia_field_clinic",
    # The A3.2 ramp set (GH-185, 2026-09-30): the four kit/palette buildings
    # replaced by Meshy text-to-3D remeshes shipping their own 2k bakes
    # (tools/buildings/export_meshy_ramp.py). Silhouette IoU still runs.
    "concrete", "shanty", "wall", "camp",
    # The A3.2 remainder (GH-185, 2026-10-03): the relay hut and the pump
    # house, the same exporter and the same bake.
    "relay", "pump_house",
    # GH-66 field works (2026-10-15): the HESCO bastion run, the same
    # exporter and the same kind of bake (8k refine shipped at 2048).
    "hesco",
    # GH-974: the house's LOD1 twin ships its OWN 512 px bake (baked from house.glb by Cycles selected-to-active,
    # tools/buildings/author_house_lod1.py), so it is a textured building. A FILE id, not a structure type: it is
    # let off the palette check exactly like the full house, and the silhouette IoU (LOD_TWINS) still runs on it.
    "house_lod1",
    # GH-2017: the shed's LOD1 twin, a collapse decimate of shanty.glb shipping its own 512 px copy of the shed's
    # base colour (tools/buildings/author_shanty_lod1.py). A FILE id; the silhouette IoU (LOD_TWINS) still runs on it.
    "shanty_lod1",
}

# 2026-09-07: the identical override, extended by the project lead to six
# supplied Meshy VEHICLES -- `mbt_lavi`, `ifv_namer`, `technical`,
# `rocket_battery`, `paramotor`, `heli_peten`. Kept as its OWN set, pinned
# against `TEXTURED_VEHICLE_TYPES` in
# `packages/render/src/three/units/textured-vehicle.ts` by
# `textured-vehicle.test.ts`, exactly as `TEXTURED_BUILDING_EXEMPT` is pinned
# against `TEXTURED_BUILDING_TYPES` by `textured-building.test.ts` -- kept
# SEPARATE from that set (rather than one shared list) so neither pinning
# test has to filter the other asset class's names out of its own exact-match
# assertion. `jeep_shoded` joined on 2026-09-07 (evening) when its textured
# pass was supplied. Two vehicle sources ship no base_color bake at all
# (`dozer_d9`, the `KDF camp` prop) and are deliberately absent here -- there
# is no photograph to ship for those, and they still take
# `apply_vehicle_materials`'s/`rampForVehicleRole`'s palette path unchanged.
TEXTURED_VEHICLE_EXEMPT = {
    "mbt_lavi", "ifv_namer", "technical", "rocket_battery", "paramotor", "heli_peten",
    "jeep_shoded",
    # B2 (GH-179, 2026-09-30): generated through `pnpm meshy`, ships its own
    # remesh bake -- `tools/vehicles/export_meshy_gun_truck.py`.
    "gun_truck",
    # `apc_eitan` joined on 2026-09-30 (GH-286 B0a): the kit hull was replaced
    # by a Meshy remesh shipping its own base_color bake
    # (tools/vehicles/export_meshy_eitan.py). Its kit RWS parts carry no
    # material and still take the palette, as the gate's repaint does anyway.
    "apc_eitan",
    # `apc_kipod` followed the same day, on the lead's ruling after seeing
    # the two side by side (tools/vehicles/export_meshy_kipod.py).
    "apc_kipod",
    # The A3.2 ramp set (GH-185, 2026-09-30): both replaced by Meshy
    # text-to-3D remeshes shipping their own base_color bake
    # (tools/vehicles/export_meshy_ramp.py). The Shachaf's kit RWS parts
    # carry no material and still take the palette, as the gate repaints.
    "dozer_d9", "scout_shachaf",
    # GH-298 (2026-09-30): the command Lavi, mbt_lavi.glb's own bake with a
    # kit mast and cupola joined in (tools/vehicles/export_officer_armour.py).
    "officer_armour",
    # GH-709: the Lavi Ambush Tank, the same bake with a Blender net joined in
    # (tools/vehicles/export_lavi_camo.py).
    "mbt_lavi_camo",
    # E5 part 2 (GH-181, 2026-09-30): the Peten Gunship ships the Peten's own
    # bake (tools/vehicles/export_meshy_apache_gunship.py); held until Task 9.
    "heli_peten_gunship",
    # E5 part 2 (GH-181, 2026-10-01): the Shiryonan Demolition Carrier ships
    # its remesh's own bake (tools/vehicles/export_meshy_tzav.py); its kit
    # RWS parts carry no material and take the palette, as the gate repaints.
    # Held until E6 wires the unit.
    "demo_tzav",
    # A3.1 stage 2 (GH-179, 2026-10-05): the KDF drones ship their remesh's own
    # bake (tools/drones/export_meshy_drones.py); their rotor guards and fill
    # faces carry a uv into it, so nothing in the file is palette-painted.
    "attack_drone",
    "recon_drone",
    # GH-698 (2026-10-18): the UH-60 Yanshuf transport ships its remesh's own
    # 2k bake on hull_hull and rotor_metal (tools/vehicles/export_meshy_yanshuf.py).
    # Held until Lane C lands the land/lift sim work and the unit JSON.
    "heli_yanshuf",
    # GH-709 (2026-10-22): the Pered armoured ambulance, ifv_namer.glb's own bake
    # under a palette roof box (tools/vehicles/export_veh_ambulance.py).
    "veh_ambulance",
    # GH-709: the Nachlieli medevac, heli_yanshuf.glb's own bake under palette parts
    # (tools/vehicles/export_air_medevac_heli.py).
    "air_medevac_heli",
    # GH-709 (2026-10-22): the Te'o Howitzer ships its remesh's own 2k bake on hull_hull,
    # hull_rubber, turret_hull and turret_metal (tools/vehicles/export_meshy_spg_long_range.py);
    # its cap faces and rear spades are UV-pinned into that bake.
    "spg_long_range",
    # GH-709 Phase 7: the Te'o Cluster Howitzer, the Te'o's own bake with a re-laid gun,
    # a brake and a rack UV-pinned into it (tools/vehicles/export_spg_cluster.py).
    "spg_cluster",
    # E6 (GH-274) chunk A2 (2026-10-25): the Remetz Laser Carrier ships its remesh's own 8k bake (2048 after export)
    # on hull_hull and hull_rubber; its turret, column and stack are palette parts with no material
    # (tools/vehicles/export_meshy_remetz.py).
    "aa_remetz",
}

# Rigged INFANTRY teams that ship their own Meshy `base_color` bake (GH-286,
# batch B0b). EMPTY BY DESIGN: the list exists so the first textured team GLB
# has somewhere named to be exempt, and is filled one team at a time as each
# one lands -- never in bulk ahead of the asset. Pinned against
# `TEXTURED_INFANTRY_TYPES` in
# `packages/render/src/three/units/textured-infantry.ts` by
# `textured-infantry.test.ts`, the same way the building and vehicle sets are
# pinned; kept as its OWN set so neither of those pinning tests has to filter
# this class out of its exact-match assertion. The entries are GLB basenames
# (what this gate calls `unit_id`), which for a kit.py-convention team is also
# the unit type id the runtime list is keyed by.
TEXTURED_INFANTRY_EXEMPT = {
    # GH-286 batch B0b (2026-09-30): tools/units/import_meshy_kdf_team.py.
    "at_team", "demo_squad",
    # B3 (GH-179, 2026-09-30): generated through `pnpm meshy`, each ships its
    # remesh's own bake -- `tools/units/import_meshy_crew_team.py`.
    "militia_cell", "rpg_team", "atgm_cell",
    # B4 (GH-179, 2026-10-01): the three remaining enemy teams, same importer.
    "mortar_crew", "charge_squad", "digger_crew",
    # B5 (GH-179, 2026-10-01): the last KDF team, same importer.
    "breach_team",
    # B6 (GH-179, 2026-10-01): rpg_team's textured figure seated on a palette
    # Meshy bike, tools/units/import_meshy_moto_rpg.py.
    "moto_rpg",
    # GH-298 (2026-09-30): the officer teams, tools/units/import_meshy_officers.py.
    "officer_infantry", "officer_fires", "officer_engineer",
    # E5 part 2 (GH-181, 2026-09-30): tools/units/import_meshy_zikit_team.py.
    "recon_zikit",
    # GH-709 unit 10 (2026-10-22): the Chadaf recon robot, tools/units/import_meshy_dog.py.
    "ugv_recon_dog",
    # B7 (GH-179, 2026-10-01): the B2 teams' bakes bought on their own
    # previews, and the supplied civilians' own bakes kept
    # (tools/import_meshy_civilians.py) -- see TEXTURED_FILE_TYPE.
    "manpad_team", "recoilless_team", "civilians",
    # B7: the five supplied teams replaced on the crew importer's path.
    "inf_squad", "sarim_rifles", "mortar_team", "sniper_team", "yahalom_squad",
    # GH-707 P2 (22 Oct 2026): the Nemala Medic Team, tools/units/import_meshy_medic_team.py.
    "inf_medic_squad",
    # GH-709 Phase 7 (2026-10-22): the Zaron Missile Team -- mortar_team's
    # crewman bake and the Meshy launcher's, in one 2048x1024 atlas.
    "at_nlos_team",
    # GH-709 phase 3 (22 Oct 2026): the Chomet grenadier squad, same importer.
    "inf_grenadier",
}

# A unit TYPE that draws several files: this gate names a mesh by its file
# basename (`civilian_woman`), the runtime list by the type id (`civilians`,
# `mesh-catalogue.ts`'s RIGGED_UNIT_MESHES), and textured-infantry.test.ts
# pins the two lists equal -- so the basenames resolve to their type here
# rather than being listed four times on one side.
TEXTURED_FILE_TYPE = {
    "civilian_woman": "civilians", "office_worker": "civilians",
    "farm_worker": "civilians", "civilian_child": "civilians",
}

# The union `textured_exempt` below actually checks against -- a mesh's
# palette exemption does not care which asset class it is.
TEXTURED_MESH_EXEMPT = (
    TEXTURED_BUILDING_EXEMPT | TEXTURED_VEHICLE_EXEMPT | TEXTURED_INFANTRY_EXEMPT
)


def textured_exempt(unit_id):
    """True if `unit_id` (or its living form, for a `_wreck` variant) ships
    its own material."""
    base = unit_id[:-len("_wreck")] if unit_id.endswith("_wreck") else unit_id
    return TEXTURED_FILE_TYPE.get(base, base) in TEXTURED_MESH_EXEMPT
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "units"))

import validate_assets as va  # noqa: E402
import quantize_sprites as qs  # noqa: E402
import building_facing as bf  # noqa: E402

DEFAULT_BLENDER_CANDIDATES = (
    os.environ.get("BLENDER_BIN", ""),
    "blender",
    "/Applications/Blender.app/Contents/MacOS/Blender",
)

def find_blender(explicit):
    candidates = (explicit,) + DEFAULT_BLENDER_CANDIDATES if explicit else DEFAULT_BLENDER_CANDIDATES
    for candidate in candidates:
        if not candidate:
            continue
        path = shutil.which(candidate) or (candidate if os.path.exists(candidate) else None)
        if path:
            return path
    return None


def render_meshes(blender_bin, out_dir, vehicles_dir=None):
    script = os.path.join(HERE, "render_mesh_gate.py")
    cmd = [blender_bin, "-b", "-P", script, "--", "--out", out_dir]
    if vehicles_dir:
        cmd += ["--vehicles-dir", vehicles_dir]
    proc = subprocess.run(cmd, cwd=REPO, capture_output=True, text=True, check=False)
    # `MESH_GATE_SHEET` lines (a team's own retired sprite sheet) are still
    # parsed, but nothing reads them since the sprite comparison went
    # (WP-A3.3); `render_mesh_gate.py` may stop printing them.
    ok, warn, fail, sheets = [], [], [], {}
    for line in proc.stdout.splitlines():
        if line.startswith("MESH_GATE_OK: "):
            ok.append(line[len("MESH_GATE_OK: "):])
        elif line.startswith("MESH_GATE_WARN: "):
            warn.append(line[len("MESH_GATE_WARN: "):])
        elif line.startswith("MESH_GATE_FAIL: "):
            fail.append(line[len("MESH_GATE_FAIL: "):])
        elif line.startswith("MESH_GATE_SHEET: "):
            unit_id, sheet = line[len("MESH_GATE_SHEET: "):].rsplit(" ", 1)
            sheets[unit_id] = sheet
    return proc, ok, warn, fail, sheets


def load_mesh_masks(out_dir, palette_path):
    """Quantize each render onto the palette (mirroring every other Blender
    output in this pipeline -- see module docstring), then run the same
    per-image checks `validate_assets.py` runs on a sprite.

    Returns (failures, masks, exempt, wreck_masks).

    `wreck_masks` is the second render `render_mesh_gate.render_vehicle_wreck`
    makes for every vehicle: the death root alone, through the camera the
    LIVE pose was framed with. It is loaded here so both masks come off the
    same `va.silhouette` at the same gameplay zoom, but it deliberately
    takes NEITHER `check_image` NOR `check_framing`, and the reasons are
    different for each:

      * `check_image` would be a tautology. The gate paints the wreck from
        the same `VEHICLE_ROLE_PALETTES` row as its live twin -- the wreck
        children carry their twins' `rl_role` -- so a wreck render is
        on-palette by construction exactly when the live render is, and the
        live render is already checked. The charring that WOULD make the two
        differ is a runtime material treatment this gate cannot see at all.

      * `check_framing` would be wrong, not merely redundant. It fails an
        image whose opaque pixels touch the frame edge, on the reasoning
        that the render camera cropped the subject -- true for a pose framed
        on its own bounds, false here by design. The camera is fitted to the
        LIVE vehicle and held, which is the only way `IoU(live, wreck)`
        means anything; a turret thrown ACROSS the hull (`TURRET_SHIFT`
        0.45 of its length, at right angles to the axis it runs along) or a
        collapsed canopy (`CANOPY_SHIFT` 0.6) is SUPPOSED to be able to
        leave that square. Cropping is what makes the two masks
        comparable here, so a check that forbids it would be reporting the
        method as a defect.

    What the wreck mask IS held to is the three checks below --
    `check_wreck_census`, `check_wreck_distinct` and
    `check_wreck_collisions` -- plus the `WRECK_MIN_FILL_RATIO` floor inside
    the second of them, which is a fraction of the unit's OWN live mask
    rather than of the frame. See that function for why an unfilled wreck is
    the one failure the distinctness check cannot see on its own, and
    `WRECK_MIN_FILL_RATIO` itself for why an absolute share of the frame was
    measuring the unit instead of the wreck.
    """
    failures = []
    masks = {}
    wreck_masks = {}
    exempt = []
    targets, _ = qs.load_targets(palette_path)
    allowed, reserved = va.load_palette(palette_path)

    paths = sorted(glob.glob(os.path.join(out_dir, "*", "idle_f00_000.png")))
    for path in paths:
        unit_id = os.path.basename(os.path.dirname(path))
        qs.quantize(path, targets, check_only=False)

        # See TEXTURED_MESH_EXEMPT above. The silhouette below still runs --
        # only the colour-facing checks are skipped, and they are skipped
        # rather than silently satisfied by the gate's own repaint.
        if textured_exempt(unit_id):
            exempt.append(unit_id)
        else:
            for e in va.check_image(path, allowed, reserved):
                failures.append(f"{unit_id}: {e}")
            for e in va.check_framing(path):
                failures.append(f"{unit_id}: {e}")

            mask = va.silhouette(path)
            fill = mask.sum() / float(mask.size)
            if fill < va.MIN_FILL:
                failures.append(
                    f"{unit_id}: silhouette fills {fill:.1%} of frame "
                    f"(min {va.MIN_FILL:.0%}) -- unreadable at gameplay zoom"
                )
            masks[unit_id] = mask
            continue

        masks[unit_id] = va.silhouette(path)

    for path in sorted(glob.glob(os.path.join(out_dir, "*", "wreck_f00_000.png"))):
        unit_id = os.path.basename(os.path.dirname(path))
        qs.quantize(path, targets, check_only=False)
        wreck_masks[unit_id] = va.silhouette(path)

    return failures, masks, exempt, wreck_masks


# GH-974: LOD twins. A twin is a lower-detail copy of a standing building mesh that the renderer
# draws INSTEAD of it below a zoom (`STRUCTURE_LOD1_BELOW_ZOOM`, units/structure-instances.ts),
# so by construction it has the same silhouette as the mesh it stands in for: wall vs wall_lod1 is
# IoU 0.946 against the 0.88 limit, and that collision is the point of the asset. Each twin names
# the one mesh it may collide with. The exemption is NOT a threshold change: the twin is still held
# to IOU_LIMIT against every other mesh, and the exemption exists only while BOTH of these hold,
# each checked here (and with a constructed failing input in tools/test_lod_twin_gate.py):
#   1. it is wired: `mesh-catalogue.ts` names it as the `lod1` of the full mesh's own entry, so it
#      is really swapped in and not a stray file hiding behind an exemption;
#   2. it is a twin: its silhouette still matches the full mesh's at or above LOD_TWIN_MIN_IOU, so
#      an asset that drifted into a different shape cannot ride on the exemption.
LOD_TWINS = {"wall_lod1": "wall", "house_lod1": "house", "shanty_lod1": "shanty"}
LOD_TWIN_MIN_IOU = 0.90
MESH_CATALOGUE_TS = os.path.join(REPO, "packages", "app", "src", "mesh-catalogue.ts")


def lod_twin_wired(full_id, twin_id, catalogue_text):
    """True when the catalogue's `full_id` entry carries `lod1: 'buildings/<twin_id>.glb'`."""
    pat = r"\b%s:\s*\{[^}]*?\blod1:\s*'buildings/%s\.glb'" % (re.escape(full_id), re.escape(twin_id))
    return re.search(pat, catalogue_text) is not None


def check_lod_twins(mesh_masks, catalogue_text, twins=None):
    """Failures for every named twin that is not wired, not rendered, or no longer a twin."""
    failures = []
    for twin_id, full_id in sorted((LOD_TWINS if twins is None else twins).items()):
        if twin_id not in mesh_masks or full_id not in mesh_masks:
            failures.append(f"lod twin: {twin_id} (twin of {full_id}) has no render -- a named twin must be on disk")
            continue
        if not lod_twin_wired(full_id, twin_id, catalogue_text):
            failures.append(
                f"lod twin: {twin_id} is exempt from the silhouette collision with {full_id} but "
                f"mesh-catalogue.ts does not name it as {full_id}'s `lod1` -- an unwired twin has no excuse to collide"
            )
        score = va.iou(mesh_masks[twin_id], mesh_masks[full_id])
        if score < LOD_TWIN_MIN_IOU:
            failures.append(
                f"lod twin: {twin_id} vs {full_id} IoU={score:.3f} (floor {LOD_TWIN_MIN_IOU:.2f}) -- "
                f"it no longer reads as the same mesh, so it is not a twin and has no exemption"
            )
    return failures


def check_collisions(mesh_masks, twins=None):
    failures = []
    exempt = {frozenset((t, f)) for t, f in (LOD_TWINS if twins is None else twins).items()}
    for (ua, ma), (ub, mb) in itertools.combinations(mesh_masks.items(), 2):
        if frozenset((ua, ub)) in exempt:
            continue  # a LOD twin and its full mesh: see LOD_TWINS, held by check_lod_twins
        score = va.iou(ma, mb)
        if score > va.IOU_LIMIT:
            failures.append(
                f"silhouette collision: {ua} (mesh) vs {ub} (mesh) IoU={score:.3f} "
                f"(limit {va.IOU_LIMIT:.2f}) -- these read as the same unit"
            )
    return failures


# How far a wreck's silhouette must move away from its own live pose, as a
# fraction: the check is `IoU(live, wreck) <= 1 - WRECK_MIN_DISTINCT`, so
# this is the floor on 1 - IoU. A recipe that displaced nothing scores an IoU
# of 1.000 and fails; the question this answers is where between there and
# the shipped results the line goes.
#
# MEASURED, not guessed, from the eleven shipped wrecks (this gate's own
# renders at GAMEPLAY_ZOOM, live and wreck through one camera). RE-DERIVED
# 2026-09-15 after the recipe was tuned against the screenshot sheet, by the
# same rule as the first derivation -- the numbers all moved, so re-using the
# old floor would have been keeping a threshold calibrated against poses that
# no longer ship:
#
#     rocket_battery 0.7710      scout_shachaf  0.6983
#     ifv_namer      0.7613      dozer_d9       0.6955
#     apc_kipod      0.7583      technical      0.6874
#     apc_eitan      0.7149      mbt_lavi       0.6479
#     jeep_shoded    0.7126      heli_peten     0.6010
#                                paramotor      0.0737
#
# (Before tuning: ifv_namer 0.8601, apc_kipod 0.8040, jeep_shoded 0.7777,
# apc_eitan 0.7775, dozer_d9 0.7580, technical 0.7528, rocket_battery 0.7407,
# mbt_lavi 0.7354, scout_shachaf 0.7276, heli_peten 0.5083, paramotor 0.0169.)
#
# The LARGEST is what the floor has to clear, because it is the least-changed
# wreck in the tree and therefore the one that decides whether anything
# shipped is too close to call: `rocket_battery` at 0.7710, whose distance
# from a no-op is 1 - 0.7710 = 0.2290. Allowing it a third of that as margin
# puts the threshold at 0.7710 + 0.2290/3 = 0.8473, so the floor is
# 1 - 0.8473 = 0.1527, rounded DOWN to 0.152 (threshold 0.848, margin 0.0770
# against the 0.0763 the rule asks for).
#
# Two things the spread is worth reading for before anyone retunes it again.
# Which vehicle is tightest CHANGED with the tuning, from `ifv_namer` to
# `rocket_battery`, so "measure the tightest one first" means re-measuring
# which one that is rather than reaching for the name written down last time.
# And the two outliers are not better wrecks, they are different ones:
# `heli_peten` leans and cannot do more (`BODY_ROLL_DEG`'s own comment has the
# geometry) and `paramotor` throws its canopy 0.6 of the vehicle's length
# clear, which is why its wreck barely overlaps its live pose at all.
WRECK_MIN_DISTINCT = 0.152

# The wreck's own minimum fill, as a fraction of its LIVE twin's -- not an
# absolute share of the frame.
#
# The failure this exists to catch is a wreck render that came back (almost)
# empty, which `check_wreck_distinct` cannot see on its own: that check gets
# EASIER as the render empties and an empty mask scores a perfect IoU of
# 0.000. It is not hypothetical -- it is exactly what this gate produced on
# its first run, before `render_vehicle_wreck` learned to undo the scale-zero
# the importer's `idle` clip leaves on the death root.
#
# It was `va.MIN_FILL` (6% of the frame, absolute) until 2026-09-15, and that
# was the wrong shape for two reasons. The wreck is framed on its LIVE twin's
# bounds, so how much of the square it fills is mostly a fact about the unit,
# not about the wreck: `paramotor` sat at 7.7% against a live pose of 8.4%,
# 1.7 points clear of the floor, so a canopy retune that pushed the wing
# further out of frame would have failed on FILL and reported "a wreck that
# renders almost nothing" when the real cause was "a wreck that left the
# square". Measured against its own twin it is a ratio, and the ratio is
# stable across the whole fleet where the absolute fill is not.
#
# MEASURED, the eleven tuned wrecks' fill as a fraction of their own live
# fill: 0.944 (rocket_battery), 0.986 (paramotor), 1.002, 1.017, 1.043,
# 1.045, 1.092, 1.128, 1.159, 1.191, 1.197 (mbt_lavi). Nine of the eleven
# come out ABOVE 1.0, which is the tuning working -- a canted hull with its
# turret thrown clear covers more of the frame than the parade pose did.
# The smallest is 0.944; a margin of a third of its distance from the 0.000
# an empty render scores puts the floor at 0.944 - 0.315 = 0.629, rounded
# DOWN to 0.60. That leaves a re-tuned canopy 37% of its mask to lose before
# it trips, and still fails an empty render by the whole width of the band.
WRECK_MIN_FILL_RATIO = 0.60


def check_wreck_census(wreck_masks, vehicles_root):
    """Every shipped vehicle must have PRODUCED a wreck render, not merely
    have passed the checks on the renders that exist.

    `load_mesh_masks` builds `wreck_masks` by globbing
    `<out>/<unit>/wreck_f00_000.png`, and both wreck checks iterate that
    dictionary -- so a vehicle whose wreck render never happened is checked
    ZERO times and the gate says nothing at all about it. Every way that can
    happen is a real failure that this file is otherwise blind to: the
    Blender side raised and its FAIL line named a different stage, the vehicle
    branch never ran because `mesh_kind` classified the file somewhere else,
    or `render_vehicle_wreck` returned early. The count printed on the passing
    path would simply have been smaller, and a smaller number reads like a
    smaller fleet.

    The census is the directory itself -- every `art/meshes/vehicles/*.glb` --
    rather than `WRECK_RECIPES`, which is TypeScript this script cannot read,
    or a list here, which would be the `SPRITE_MAP` hazard a third time.
    """
    census = {
        os.path.splitext(os.path.basename(p))[0]
        for p in glob.glob(os.path.join(vehicles_root, "*.glb"))
    }
    missing = sorted(census - set(wreck_masks))
    if not missing:
        return []
    return [
        f"{unit_id}: no wreck render was produced, so neither wreck check looked at this "
        f"vehicle at all -- {os.path.relpath(vehicles_root, REPO)}/{unit_id}.glb is in the "
        f"tree and `wreck_f00_000.png` is not; see render_mesh_gate.render_vehicle_wreck"
        for unit_id in missing
    ]


def check_wreck_distinct(mesh_masks, wreck_masks):
    """A wreck must not read as its own live vehicle.

    This is the check that makes the whole wreck pass falsifiable. The recipe
    (`tools/src/meshes/wreck-recipes.ts`) is a table of fractions, and a
    fraction set to zero -- by a bad merge, by a retune that went the wrong
    way, by a vehicle whose bounds measured wrong so every fraction of them
    is ~0 -- produces a `death_root` full of parts sitting exactly where the
    live ones are. That file still carries the death root, still carries both
    clips, still shares every mesh, and passes `check_vehicle_wrecks` clause
    for clause. What the player gets is a vehicle that explodes into an
    identical copy of itself.

    Both masks come from ONE camera (`render_vehicle_wreck` does not reframe),
    so `IoU` here is comparing two poses and not two croppings, and a no-op
    recipe scores exactly 1.000.

    The fill clause is the other half and it is not decoration: this check's
    own comparison gets EASIER as the wreck render gets emptier, and a wreck
    that rendered nothing at all scores IoU 0.000 -- a perfect pass for the
    worst possible defect. That is not hypothetical; it is exactly what this
    gate produced on its first run, before `render_vehicle_wreck` learned to
    undo the scale-zero the importer's `idle` clip leaves on the death root.
    The floor is `WRECK_MIN_FILL_RATIO` of the unit's OWN live mask rather
    than an absolute share of the frame -- see that constant for why the
    absolute form was measuring the unit and not the wreck.
    """
    failures = []
    limit = 1.0 - WRECK_MIN_DISTINCT
    for unit_id, wreck in sorted(wreck_masks.items()):
        live = mesh_masks.get(unit_id)
        if live is None:
            failures.append(
                f"{unit_id}: a wreck render exists with no live render beside it -- there is "
                f"nothing to compare it against"
            )
            continue
        live_fill = live.sum()
        ratio = (wreck.sum() / float(live_fill)) if live_fill else 0.0
        if ratio < WRECK_MIN_FILL_RATIO:
            failures.append(
                f"{unit_id}: wreck silhouette covers {ratio:.0%} of its own live mask "
                f"(min {WRECK_MIN_FILL_RATIO:.0%}; {wreck.sum():,} px against {live_fill:,}) -- a "
                f"wreck that renders (almost) nothing scores a perfect distinctness IoU, so this "
                f"floor is what stops the check below passing for the worst reason there is"
            )
        score = va.iou(live, wreck)
        if score > limit:
            failures.append(
                f"{unit_id}: wreck reads as its own live pose, IoU={score:.4f} "
                f"(limit {limit:.3f}, i.e. it must differ by at least "
                f"{WRECK_MIN_DISTINCT:.3f}) -- the recipe in "
                f"tools/src/meshes/wreck-recipes.ts displaced (almost) nothing, so a "
                f"destroyed vehicle would look exactly like a live one"
            )
    return failures


def check_wreck_collisions(wreck_masks, mesh_masks):
    """A wreck must not read as some OTHER unit, against the same
    `IOU_LIMIT` every live silhouette is held to.

    The same question `check_collisions` asks, asked of the second pose the
    wreck pass added to the roster -- a wreck is on the battlefield for the
    rest of the mission (`MAX_MESH_WRECKS`, fog-gated, evicted oldest first),
    so "is that a burnt-out Namer or a live Kipod" is a real thing for a
    player to get wrong.

    One exclusion (a second, its own retired sprite, went with the sprite
    sheets in WP-A3.3):

      * its OWN live mesh, because a wreck is supposed to resemble the
        vehicle it used to be -- that pairing is judged by
        `check_wreck_distinct` above, which puts a FLOOR under the same
        number this function puts a ceiling on, and having both read the
        pair would mean two checks disagreeing about one measurement.

    Wreck-vs-wreck is deliberately NOT compared. Eleven slumped hulls at one
    fixed camera angle are a population this gate has no opinion about --
    burnt-out vehicles resembling each other is what burnt-out vehicles do,
    and the "these read as the same unit in a fight" failure is about telling
    a live threat from another live threat. Measured rather than assumed
    before leaving it out: the closest shipped wreck pair is `apc_kipod` vs
    `ifv_namer` at **0.8143** (then `apc_kipod` vs `jeep_shoded` 0.7722),
    both inside 0.88 -- so this is a scope decision and not a suppressed red,
    and adding the comparison later would cost nothing today.

    The headroom on what IS compared is worth knowing before retuning any
    recipe. Re-measured 2026-09-15 after the recipe was tuned: the tightest
    shipped pair is `scout_shachaf`'s wreck against `rocket_battery`'s LIVE
    mesh at **0.8242**, 0.056 under the limit, then the SAME wreck against
    `apc_kipod`'s live mesh at 0.8104, then `ifv_namer`'s wreck against the
    `KIPOD_HULL` sprite at 0.8044. That `scout_shachaf` owns the two tightest
    pairs is the reading, not a coincidence: it is the smallest, plainest hull
    in the fleet, its wreck is one of the three with nothing thrown off it,
    and a canted featureless box resembles every other canted box. The tuning IMPROVED this --
    before it the tightest was `ifv_namer` vs `apc_kipod` at 0.8488, with
    0.031 of headroom -- because every wreck moved further from its own
    parade pose and therefore from everything else's. The general warning
    survives the numbers changing: a recipe change that moved LESS would walk
    this check and `check_wreck_distinct` toward their thresholds at once,
    and which vehicle is tightest is not stable across a retune (it was
    `ifv_namer` on both counts before, and is now `rocket_battery` on one and
    `scout_shachaf` on the other), so measure rather than reach for the name
    written down last time.
    """
    failures = []
    for wreck_id, wreck in sorted(wreck_masks.items()):
        for mesh_id, mask in sorted(mesh_masks.items()):
            if mesh_id == wreck_id:
                continue  # see the docstring: the distinctness floor owns this pair
            score = va.iou(wreck, mask)
            if score > va.IOU_LIMIT:
                failures.append(
                    f"silhouette collision: {wreck_id} (wreck) vs {mesh_id} (mesh) "
                    f"IoU={score:.3f} (limit {va.IOU_LIMIT:.2f}) -- a destroyed "
                    f"{wreck_id} reads as a live {mesh_id}"
                )
    return failures




# The closed decor role vocabulary, mirroring
# packages/render/src/three/terrain/decor-role.ts's own `DECOR_MESH_ROLES`.
# Not imported (that file is TypeScript); kept in sync by hand the same way
# `VEHICLE_ROLE_PALETTES` above tracks its own TypeScript-side counterparts.
DECOR_ROLES = {"foliage", "trunk", "rock", "sand"}

# The decor families allowed to ship their own baked material instead of being
# repainted from the palette -- the decor counterpart of TEXTURED_MESH_EXEMPT
# above, and kept in step with TEXTURED_DECOR_FAMILIES in
# packages/render/src/three/terrain/textured-decor.ts (pinned by
# textured-decor.test.ts, which parses this set).
#
# ONE family, and the reason is not preference. The anti-tank ditch's job is to
# REPLACE a patch of ground -- the terrain is an extruded heightfield with no
# way to cut a hole in it -- and the ground it brings is a flat apron: one
# normal, and therefore ONE FLAT COLOUR under a ramp indexed by normal, by
# construction. On terrain carrying its own grain that reads as a plaque with a
# ditch printed on it rather than as ground with a ditch in it. The palette
# path cannot express this asset; it is not merely worse at it.
#
# Everything else in art/meshes/decor/ still fails on a single material, image
# or texture. The gate is not weakened for all of decor to admit one family.
TEXTURED_DECOR_EXEMPT = {"ditch"}

# GH-974: a textured decor family's LOD1 twin. It is the ONE kind of file in an exempt family that ships NO texture:
# zero materials, zero images, zero textures, and a UV0 into its full mesh's bake (the renderer pairs it with
# `<family>_0`'s map, `loadDecorMeshes`). The exemption is a table of named files, not a rule about "_lod1": a file
# is let off the one-texture contract only while (1) the table names it, (2) its full mesh is on disk beside it,
# (3) `mesh-catalogue.ts`'s DECOR_LOD1 wires it (a stray file does not hide behind the table), and (4) it still
# declares `rl_textured`, the flag the runtime reads. Every other family's decor still fails on any texture.
DECOR_LOD1_TWINS = {"ditch_lod1.glb": "ditch_0.glb"}


def decor_lod1_wired(twin_name, catalogue_text):
    """True when the catalogue's DECOR_LOD1 table names `decor/<twin_name>`."""
    block = re.search(r"DECOR_LOD1[^=]*=\s*\{([^}]*)\}", catalogue_text)
    return block is not None and ("'decor/%s'" % twin_name) in block.group(1)


# The closed campaign-map node vocabulary. `region` is ground a campaign
# region is played over and the runtime may tint; `scenery` is everything the
# diorama needs to look like a world and nothing may tint. Mirrors
# CAMPAIGN_MAP_ROLES in packages/render/src/three/campaign/textured-world.ts
# (pinned by textured-world.test.ts, which parses this set).
CAMPAIGN_MAP_ROLES = {"region", "scenery"}

# The campaign worlds allowed to ship their own baked material -- the campaign
# counterpart of TEXTURED_MESH_EXEMPT and TEXTURED_DECOR_EXEMPT above, kept in
# step with TEXTURED_CAMPAIGN_MAPS in
# packages/render/src/three/campaign/textured-world.ts.
#
# ONE world, and as with the ditch the reason is structural rather than
# preference. The palette path indexes a ramp BY NORMAL, and this asset's
# entire subject is BIOME -- forest, desert, snow, water, cultivation -- which
# is colour at a constant normal. A normal-indexed ramp cannot express any of
# it: the map would come out one flat colour per slope angle, and the two
# regions a player has to tell apart would be identical wherever the ground is
# flat, which is most of it. The palette path cannot express this asset.
#
# Everything else that lands in art/meshes/campaign/ still fails on a material,
# image or texture it is not listed for.
TEXTURED_CAMPAIGN_EXEMPT = {"sahar_basin"}


def decor_family_of(name):
    """`ditch_0.glb` -> `ditch`. Mirrors `decorFamilyOf` in
    textured-decor.ts: split on the LAST underscore so a future two-word
    family name survives."""
    base = os.path.splitext(os.path.basename(name))[0]
    cut = base.rfind("_")
    return base if cut == -1 else base[:cut]


def _read_glb_json(path):
    """The glTF JSON chunk, parsed without any dependency on `bpy` -- this
    script runs as plain `python3`, unlike `render_mesh_gate.py`'s own
    identical parse, which can only load inside Blender. See this module's
    own docstring, "Decor is checked a THIRD way"."""
    with open(path, "rb") as fh:
        data = fh.read()
    _magic, _version, length = struct.unpack("<III", data[0:12])
    offset = 12
    while offset < length:
        chunk_len, chunk_type = struct.unpack("<II", data[offset:offset + 8])
        chunk_data = data[offset + 8:offset + 8 + chunk_len]
        if chunk_type == 0x4E4F534A:  # 'JSON'
            return json.loads(chunk_data)
        offset += 8 + chunk_len
    raise ValueError(f"{path}: no JSON chunk found -- not a valid glb")


def check_decor_meshes(decor_root, twins=None, catalogue_text=None):
    """Every `art/meshes/decor/*.glb` carries zero materials/images/textures
    and every mesh-bearing node's `extras.rl_role` is inside the closed decor
    set -- checked directly against the raw GLB bytes, never rendered (see
    module docstring). An empty directory is zero iterations, not a failure.

    A family in TEXTURED_DECOR_EXEMPT takes the other contract instead: it
    SHIPS exactly one material/image/texture, and its mesh nodes carry
    `extras.rl_textured = true` rather than an `rl_role` (they draw their own
    bake, so there is no palette ramp for a role to name). Both locks are
    checked, the same pair the runtime checks -- the flag says a mesh is
    textured, the list says whether its family is allowed to be -- so a GLB
    that sets the flag from an unlisted family fails here rather than being
    silently upgraded, and a listed family that quietly lost its texture fails
    too instead of drawing an untextured slab.

    Returns (failures, textured_names) so the caller can name the exempt
    files on the PASSING path.
    """
    failures = []
    textured_names = []
    twins = DECOR_LOD1_TWINS if twins is None else twins
    if catalogue_text is None:
        with open(MESH_CATALOGUE_TS, encoding="utf-8") as fh:
            catalogue_text = fh.read()
    for path in sorted(glob.glob(os.path.join(decor_root, "*.glb"))):
        name = os.path.basename(path)
        family = decor_family_of(name)
        exempt = family in TEXTURED_DECOR_EXEMPT
        glb_json = _read_glb_json(path)
        n_mat = len(glb_json.get("materials", []))
        n_img = len(glb_json.get("images", []))
        n_tex = len(glb_json.get("textures", []))
        if exempt and name in twins:
            if (n_mat, n_img, n_tex) != (0, 0, 0):
                failures.append(f"{name}: a LOD1 twin ships zero materials/images/textures (it is drawn with {twins[name]}'s bake), "
                                f"but carries {n_mat}/{n_img}/{n_tex}")
            if not os.path.exists(os.path.join(decor_root, twins[name])):
                failures.append(f"{name}: its full mesh {twins[name]} is not beside it -- a twin of nothing")
            if not decor_lod1_wired(name, catalogue_text):
                failures.append(f"{name}: named in DECOR_LOD1_TWINS but mesh-catalogue.ts's DECOR_LOD1 does not wire it -- "
                                f"an unwired twin has no excuse to ship without a texture")
        elif exempt:
            if (n_mat, n_img, n_tex) != (1, 1, 1):
                failures.append(
                    f"{name}: family {family!r} is in TEXTURED_DECOR_EXEMPT and must ship "
                    f"exactly one material/image/texture, but carries {n_mat}/{n_img}/{n_tex} "
                    f"-- an exempt family with no texture draws an untextured slab, and more "
                    f"than one image means metallic_roughness or normal survived an export "
                    f"that should have dropped them"
                )
            else:
                textured_names.append(name)
        elif n_mat or n_img or n_tex:
            failures.append(
                f"{name}: carries {n_mat} material(s), {n_img} image(s), "
                f"{n_tex} texture(s) -- the decor contract is zero of each. If this is "
                f"deliberate, add {family!r} to TEXTURED_DECOR_EXEMPT (and to "
                f"TEXTURED_DECOR_FAMILIES in "
                f"packages/render/src/three/terrain/textured-decor.ts)"
            )
        nodes = glb_json.get("nodes", [])
        gltf_meshes = glb_json.get("meshes", [])
        for node in nodes:
            if "mesh" not in node:
                continue  # a camera/empty node, not a mesh-bearing one
            extras = node.get("extras") or {}
            role = extras.get("rl_role")
            node_name = node.get("name") or gltf_meshes[node["mesh"]].get("name", "?")
            if extras.get("rl_textured") is True:
                if not exempt:
                    failures.append(
                        f"{name}: mesh node {node_name!r} declares rl_textured but family "
                        f"{family!r} is not in TEXTURED_DECOR_EXEMPT {sorted(TEXTURED_DECOR_EXEMPT)}"
                    )
                continue
            if exempt:
                failures.append(
                    f"{name}: family {family!r} is in TEXTURED_DECOR_EXEMPT but mesh node "
                    f"{node_name!r} does not declare rl_textured -- the runtime reads that "
                    f"flag, so this mesh would be dropped and never drawn"
                )
            elif role is None:
                failures.append(f"{name}: mesh node {node_name!r} carries no rl_role")
            elif role not in DECOR_ROLES:
                failures.append(
                    f"{name}: mesh node {node_name!r} has rl_role {role!r}, outside "
                    f"the closed decor vocabulary {sorted(DECOR_ROLES)}"
                )
    return failures, textured_names


# The closed prop role vocabulary, mirroring
# packages/render/src/three/terrain/prop-role.ts's own `PROP_MESH_ROLES`.
# Not imported (that file is TypeScript); kept in sync by hand the same way
# DECOR_ROLES above tracks decor-role.ts, and pinned against it by
# prop-role.test.ts, which parses this exact line.
PROP_ROLES = {"concrete", "metal", "rust", "rubber", "cloth"}

# Per-kind triangle cap (R-5), mirroring `PROP_TRI_CAPS` in prop-role.ts and
# pinned against it the same way, by regex, in prop-role.test.ts.
PROP_TRI_CAPS = {
    "jersey_barrier": 420,
    "water_tank": 750,
    "satellite_dish": 520,
    "laundry_line": 160,
    "tyre_pile": 800,
    "rebar": 140,
    "wrecked_car": 1150,
    # The wetland's two Blender props (GH-871 P3).
    "round_bale": 160,
    "culvert_pipe": 140,
    # The tunnel pieces (GH-227, 2026-09-30, tools/terrain/export_meshy_tunnel.py).
    "tunnel_mouth": 420,
    "tunnel_mouth_collapsed": 420,
    "tunnel_vent": 220,
    "tunnel_vent_collapsed": 220,
    "spoil_heap": 150,
}

#: GH-2648: the one texture the placed props are coloured by, beside the prop GLBs in both trees.
PROP_SHEET = "prop_sheet.jpg"


def _glb_triangle_count(glb_json):
    """Total triangles across every primitive in every mesh -- a POSITION or
    indices accessor's `count` is verts, not tris, so this divides by 3 the
    same way `tools/src/decor-heights.test.ts`'s own `glbTris` does on the
    TypeScript side (kept in step by construction, both dividing indices when
    present and POSITION otherwise, and both by exactly 3)."""
    accessors = glb_json.get("accessors", [])
    n = 0
    for mesh in glb_json.get("meshes", []):
        for prim in mesh.get("primitives", []):
            idx = prim.get("indices")
            count = accessors[idx]["count"] if idx is not None else accessors[prim["attributes"]["POSITION"]]["count"]
            n += count / 3
    return n


def check_prop_meshes(props_root):
    """Every `art/meshes/props/*.glb` carries zero materials/images/textures,
    every mesh-bearing node's `extras.rl_role` is inside the closed `PROP_ROLES`
    set, and every file's total triangle count is at or under its own
    `PROP_TRI_CAPS[kind]` entry -- checked directly against the raw GLB bytes,
    never rendered (see module docstring, "props, the same way"). An empty
    directory is zero iterations, not a failure. A file whose name (minus
    `.glb`) is not one of `PROP_TRI_CAPS`'s keys (seven ground props plus the
    five tunnel pieces) fails loudly rather than being silently skipped.
    """
    failures = []
    for path in sorted(glob.glob(os.path.join(props_root, "*.glb"))):
        name = os.path.basename(path)
        kind = os.path.splitext(name)[0]
        if kind not in PROP_TRI_CAPS:
            failures.append(
                f"{name}: {kind!r} is not one of the prop kinds "
                f"{sorted(PROP_TRI_CAPS)} -- PROP_TRI_CAPS has no cap for it"
            )
            continue
        glb_json = _read_glb_json(path)
        n_mat = len(glb_json.get("materials", []))
        n_img = len(glb_json.get("images", []))
        n_tex = len(glb_json.get("textures", []))
        if n_mat or n_img or n_tex:
            failures.append(
                f"{name}: carries {n_mat} material(s), {n_img} image(s), "
                f"{n_tex} texture(s) -- the prop contract is zero of each"
            )
        nodes = glb_json.get("nodes", [])
        gltf_meshes = glb_json.get("meshes", [])
        for node in nodes:
            if "mesh" not in node:
                continue  # a camera/empty node, not a mesh-bearing one
            extras = node.get("extras") or {}
            role = extras.get("rl_role")
            node_name = node.get("name") or gltf_meshes[node["mesh"]].get("name", "?")
            if role is None:
                failures.append(f"{name}: mesh node {node_name!r} carries no rl_role")
            elif role not in PROP_ROLES:
                failures.append(
                    f"{name}: mesh node {node_name!r} has rl_role {role!r}, outside "
                    f"the closed prop vocabulary {sorted(PROP_ROLES)}"
                )
        tris = _glb_triangle_count(glb_json)
        cap = PROP_TRI_CAPS[kind]
        if tris > cap:
            failures.append(
                f"{name}: {tris:.0f} triangles exceeds its PROP_TRI_CAPS cap of {cap} (R-5)"
            )
    return failures


def check_prop_sheet(props_root, shipped_root, budget=None):
    """(failures, row). GH-2648: the one sheet the placed props are coloured by. It must exist, sit inside the `prop`
    class's ceiling and edge limit, carry no colour profile (GH-3007), and ship byte for byte. No prop GLB may carry an
    image of its own (`check_prop_meshes`), so this file is the whole of the class's texture memory. `row` is
    `(width, height, MiB)`, or None when there is no readable sheet."""
    max_mib, max_edge = (TEXTURE_BUDGET if budget is None else budget)["prop"]
    path = os.path.join(props_root, PROP_SHEET)
    if not os.path.isfile(path):
        return [f"prop sheet: {path} is missing (tools/terrain/build_prop_sheet.py writes it)"], None
    with open(path, "rb") as f:
        data = f.read()
    try:
        w, h, size = _image_size(data)
        profile = image_profile(data)
    except ValueError as e:
        return [f"prop sheet: {PROP_SHEET}: {e}"], None
    failures = []
    mib = size / MIB
    if mib > max_mib + 1e-9:
        failures.append(f"prop sheet: {w}x{h} holds {mib:.2f} MiB, over the prop ceiling of {max_mib:g} MiB")
    if max(w, h) > max_edge:
        failures.append(f"prop sheet: {max(w, h)} px, over the prop limit of {max_edge} px")
    if profile:
        failures.append(f"prop sheet: carries a colour profile ({profile}); some Chromium builds refuse to decode it")
    twin = os.path.join(shipped_root, PROP_SHEET)
    if not os.path.isfile(twin):
        failures.append(f"prop sheet: {twin} is missing, so the game would load nothing")
    else:
        with open(twin, "rb") as f:
            if f.read() != data:
                failures.append(f"prop sheet: {twin} is not the file under art/meshes/props")
    return failures, (w, h, mib)


def check_campaign_meshes(campaign_root, world_path):
    """Every `art/meshes/campaign/*.glb` against the campaign-map contract,
    read straight out of the raw GLB bytes -- never rendered, for the reason
    `render_mesh_gate.py`'s own docstring gives (a normal-indexed ramp cannot
    express a biome map, so a repainted render would be a stand-in with none
    of the asset's content in it).

    Four things are checked, and each one is a defect that has a silent
    failure mode on the other side of it:

      1. A listed world ships exactly one material/image/texture. Zero images
         means the bake was lost and the map draws untextured; more than one
         means `metallic_roughness` or `normal` survived an export that must
         drop them (there are no lights here to consume either).
      2. Every mesh node declares `rl_textured` and an `rl_map_role` inside
         CAMPAIGN_MAP_ROLES. The runtime reads that role to decide what may
         be tinted as a region; a node with none would be drawn as neither.
      3. The set of `rl_region` ids on the `region` nodes EQUALS the set of
         region ids in data/campaign/world.json. This is the join the whole
         design rests on -- rename a region in the JSON and the mesh the
         campaign screen looks up by that name simply stops being found, with
         no error anywhere.
      4. Every town in world.json has its own marker node. A missing marker
         is a town the 3D board cannot place, and it would read as a campaign
         bug rather than a missing node.

    Returns (failures, textured_names) so the caller can name the exempt
    files on the PASSING path, the same shape `check_decor_meshes` returns.
    """
    failures = []
    textured_names = []
    paths = sorted(glob.glob(os.path.join(campaign_root, "*.glb")))
    if not paths:
        return failures, textured_names
    with open(world_path) as fh:
        world = json.load(fh)
    want_regions = {r["id"] for r in world["regions"]}
    want_towns = {t["id"] for r in world["regions"] for t in r["towns"]}

    for path in paths:
        name = os.path.basename(path)
        world_id = os.path.splitext(name)[0]
        exempt = world_id in TEXTURED_CAMPAIGN_EXEMPT
        glb_json = _read_glb_json(path)
        n_mat = len(glb_json.get("materials", []))
        n_img = len(glb_json.get("images", []))
        n_tex = len(glb_json.get("textures", []))
        if exempt:
            if (n_mat, n_img, n_tex) != (1, 1, 1):
                failures.append(
                    f"{name}: {world_id!r} is in TEXTURED_CAMPAIGN_EXEMPT and must ship "
                    f"exactly one material/image/texture, but carries {n_mat}/{n_img}/{n_tex} "
                    f"-- none means the bake was lost and the world draws untextured; more "
                    f"than one means metallic_roughness or normal survived an export that "
                    f"should have dropped them"
                )
            else:
                textured_names.append(name)
        elif n_mat or n_img or n_tex:
            failures.append(
                f"{name}: carries {n_mat} material(s), {n_img} image(s), {n_tex} texture(s) "
                f"but {world_id!r} is not in TEXTURED_CAMPAIGN_EXEMPT "
                f"{sorted(TEXTURED_CAMPAIGN_EXEMPT)}. If this is deliberate, add it there "
                f"(and to TEXTURED_CAMPAIGN_MAPS in "
                f"packages/render/src/three/campaign/textured-world.ts)"
            )

        gltf_meshes = glb_json.get("meshes", [])
        got_regions = set()
        got_towns = set()
        for node in glb_json.get("nodes", []):
            node_name = node.get("name") or "?"
            extras = node.get("extras") or {}
            if "mesh" not in node:
                town = extras.get("rl_town")
                if town is not None:
                    got_towns.add(town)
                continue
            node_name = node.get("name") or gltf_meshes[node["mesh"]].get("name", "?")
            if extras.get("rl_textured") is not True:
                failures.append(
                    f"{name}: mesh node {node_name!r} does not declare rl_textured -- the "
                    f"runtime reads that flag to take the baked-material path, so this mesh "
                    f"would fall through to a palette ramp it has no role for"
                )
            elif not exempt:
                failures.append(
                    f"{name}: mesh node {node_name!r} declares rl_textured but {world_id!r} "
                    f"is not in TEXTURED_CAMPAIGN_EXEMPT "
                    f"{sorted(TEXTURED_CAMPAIGN_EXEMPT)}"
                )
            role = extras.get("rl_map_role")
            if role not in CAMPAIGN_MAP_ROLES:
                failures.append(
                    f"{name}: mesh node {node_name!r} has rl_map_role {role!r}, outside the "
                    f"closed campaign vocabulary {sorted(CAMPAIGN_MAP_ROLES)}"
                )
            elif role == "region":
                region = extras.get("rl_region")
                if region is None:
                    failures.append(
                        f"{name}: mesh node {node_name!r} is rl_map_role 'region' but names "
                        f"no rl_region -- nothing could look it up")
                else:
                    got_regions.add(region)

        if got_regions != want_regions:
            failures.append(
                f"{name}: region nodes name {sorted(got_regions)} but "
                f"{os.path.relpath(world_path, REPO)} declares {sorted(want_regions)} -- "
                f"the campaign screen finds a region's ground BY NAME, so a mismatch is a "
                f"region that silently has no mesh"
            )
        if not want_towns <= got_towns:
            failures.append(
                f"{name}: no marker node for town(s) {sorted(want_towns - got_towns)} -- "
                f"every town in {os.path.relpath(world_path, REPO)} needs one "
                f"(an empty node named <town_id>_town carrying extras.rl_town)"
            )
        extra_towns = got_towns - want_towns
        if extra_towns:
            failures.append(
                f"{name}: marker node(s) for {sorted(extra_towns)}, which "
                f"{os.path.relpath(world_path, REPO)} does not declare"
            )
    return failures, textured_names


# The backdrop kits allowed to ship their own baked atlas -- the backdrop
# counterpart of TEXTURED_MESH_EXEMPT, TEXTURED_DECOR_EXEMPT and
# TEXTURED_CAMPAIGN_EXEMPT above. Since GH-1402 S2 every per-kit fact comes from
# ONE table, the kit registry `tools/backdrop/kits.json`: a kit's closed piece
# list with each piece's triangle cap, the pieces that ship no LOD1 twin, and its
# atlas edge (K1 2048, kit-spec section 1b; K2 1024, D2). Only a row with
# `built: true` is read: a ruled kit with no GLB yet is not checked, and its file
# arriving under an unbuilt row fails as unlisted. The registry is pinned against
# the runtime's TEXTURED_BACKDROP_KITS and KIT_PIECES
# (packages/render/src/three/terrain/textured-backdrop.ts) by
# tools/src/backdrop_kits.test.ts, and against PIECE_CAPS (tools/backdrop/
# export_kit.py, from pieces.py) by textured-backdrop.test.ts.
#
# Why a kit ships an atlas at all, the reason the ditch and the Sahar Basin have:
# the palette path indexes one flat albedo by ROLE and SLOPE, and a valley wall's
# subject is colour that varies at a constant normal -- pale scree streaks down
# one scrub-green face, strata banding a cliff, olive rows on a flat tread. The
# atlas is baked from `data/palette.json` keys only (base colour and ambient
# occlusion, no directional light), so the palette stays the source of every
# authored colour; what this gate cannot do is check the rendered texels against
# it, and it says so on the passing path.
#
# Everything else that lands in art/meshes/backdrop/ still fails on a material,
# image or texture it is not listed for.
BACKDROP_REGISTRY = os.path.join(REPO, "tools", "backdrop", "kits.json")


def load_backdrop_kits(path=BACKDROP_REGISTRY):
    """The built kits of the registry: {kit: {"pieces": {name: cap}, "no_lod1": set, "atlas_px": int, "textured": bool}}."""
    with open(path) as fh:
        rows = json.load(fh)["kits"]
    return {
        kit: {"pieces": dict(row["pieces"]), "no_lod1": set(row["no_lod1"]), "atlas_px": int(row["atlas_px"]), "textured": bool(row["textured"])}
        for kit, row in rows.items() if row.get("built") is True
    }


BACKDROP_KITS = load_backdrop_kits()
TEXTURED_BACKDROP_EXEMPT = {kit for kit, row in BACKDROP_KITS.items() if row["textured"]}

# An LOD1 twin may carry at most this share of its LOD0's triangles (kit-spec section 3).
BACKDROP_LOD1_MAX = 0.40


def _read_glb_chunks(path):
    """(JSON, BIN bytes) of a .glb, stdlib only."""
    with open(path, "rb") as fh:
        data = fh.read()
    _magic, _version, length = struct.unpack("<III", data[0:12])
    offset = 12
    js, bin_ = None, b""
    while offset < length:
        chunk_len, chunk_type = struct.unpack("<II", data[offset:offset + 8])
        chunk = data[offset + 8:offset + 8 + chunk_len]
        if chunk_type == 0x4E4F534A:
            js = json.loads(chunk)
        elif chunk_type == 0x004E4942:
            bin_ = chunk
        offset += 8 + chunk_len
    if js is None:
        raise ValueError(f"{path}: no JSON chunk found -- not a valid glb")
    return js, bin_


def _jpeg_size(data):
    """(width, height) of a baseline/progressive JPEG, or None -- the SOF marker, stdlib only."""
    if data[:2] != b"\xff\xd8":
        return None
    i = 2
    while i + 9 < len(data):
        if data[i] != 0xFF:
            i += 1
            continue
        marker = data[i + 1]
        if marker in (0xC0, 0xC1, 0xC2):
            h, w = struct.unpack(">HH", data[i + 5:i + 9])
            return w, h
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
            i += 2
            continue
        i += 2 + struct.unpack(">H", data[i + 2:i + 4])[0]
    return None


# ---------------------------------------------------------------------------
# L3 (GH-943): the TEXTURE BUDGET per asset class, and the roster census.
#
# Unit textures are the memory that scales with the roster: the heaviest mission
# holds 882 of 1,015 MiB (`perf:memory`). Until L3 the only thing between a
# 2048 map and a 4096 one was the contributor's care, and the first L3 cut
# of the Lavi (normal and ORM maps) added 42.7 MiB on its own before the lead dropped it. So each class has a ceiling, set at TODAY'S MAXIMUM as a
# RATCHET: it may be lowered, never raised to let an asset in. Raising one is a
# lead decision, like `IOU_LIMIT`.
#
# What counts: LOGICAL bytes read from the image HEADERS (never decoded): width
# x height x 4 bytes x the mip-chain factor, summed over every `images[]` entry
# of one GLB. An image two texture slots share is ONE image and counts
# once, which is what the GPU uploads. A KTX2 image counts the bytes of its
# stored levels, which is what its transcoded form costs.
MIB = 1024 * 1024
#: A full mip chain adds a third (1 + 1/4 + 1/16 + ...). A literal-pinned oracle
#: (`texture-budget.test.ts`) fails if this constant moves.
MIP_CHAIN_FACTOR = 4.0 / 3.0
TEXEL_BYTES = 4

#: class -> (max logical MiB per GLB, max edge in texels). Today's maxima.
#: The infantry edge is 3072, not the 2048 the L3 proposal wrote: `inf_grenadier`, `mortar_team` and
#: `rpg_team` ship a 3072x1024 figure atlas (16 MiB), so 3072 is today's maximum edge. The MiB ceilings
#: (80 / 64 / 32) are exactly the proposal's, and are reached by `apc_eitan`, `camp` and `moto_rpg`.
TEXTURE_BUDGET = {
    "vehicle": (80.0, 2560),
    "building": (64.0, 2048),
    "infantry": (32.0, 3072),
    # GH-2648: the one sheet every placed prop is coloured by (`check_prop_sheet`, not a GLB image).
    "prop": (6.0, 1024),
}

#: The roster census compares unit textures per mission with this ceiling. REPORT-ONLY:
#: `pnpm perf:memory` is the real gate; this prints where a mission stands against it.
MISSION_MEMORY_CEILING_MIB = 1015.0


def _image_size(data):
    """(width, height, logical bytes) of an embedded PNG / JPEG / KTX2, from its header alone."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack(">II", data[16:24])
        return w, h, int(w * h * TEXEL_BYTES * MIP_CHAIN_FACTOR)
    jpg = _jpeg_size(data)
    if jpg is not None:
        return jpg[0], jpg[1], int(jpg[0] * jpg[1] * TEXEL_BYTES * MIP_CHAIN_FACTOR)
    if data[:12] == b"\xabKTX 20\xbb\r\n\x1a\n":
        w, h = struct.unpack("<II", data[20:28])
        levels = max(1, struct.unpack("<I", data[40:44])[0])
        stored = sum(struct.unpack("<Q", data[80 + 24 * i + 8:80 + 24 * i + 16])[0] for i in range(levels))
        return w, h, stored
    raise ValueError("an image that is neither PNG, JPEG nor KTX2")


def glb_images(path):
    """`[(name, width, height, logical bytes)]` for every `images[]` entry of a GLB (stdlib only)."""
    js, bin_ = _read_glb_chunks(path)
    out = []
    for i, im in enumerate(js.get("images", [])):
        if "bufferView" not in im:
            raise ValueError(f"{path}: image {i} is not embedded; the texture budget reads embedded images")
        bv = js["bufferViews"][im["bufferView"]]
        off = bv.get("byteOffset", 0)
        w, h, size = _image_size(bin_[off:off + bv["byteLength"]])
        out.append((im.get("name") or f"image{i}", w, h, size))
    return out


def image_profile(data):
    """What colour profile an embedded image carries ('ICC profile, N bytes'), or None. Stdlib only.

    GH-3007: a JPEG holds one in APP2 segments that start `ICC_PROFILE\\0`, a PNG in an `iCCP` chunk. Chrome for Testing
    159.0.8154.6, started plainly, refuses to decode a JPEG with the sRGB profile three squads shipped on 21-22 Dec
    2026 (`InvalidStateError`), and the unit then draws with no texture; Playwright's headless Chromium, which CI
    uses, decodes it, so no capture sees the fault. The game never reads a profile: the loader asks for
    `colorSpaceConversion: 'none'`."""
    if data[:2] == b"\xff\xd8":
        i, size = 2, 0
        while i + 4 <= len(data) and data[i] == 0xFF and data[i + 1] != 0xDA:
            n = struct.unpack(">H", data[i + 2:i + 4])[0]
            if data[i + 1] == 0xE2 and data[i + 4:i + 16] == b"ICC_PROFILE\0":
                size += n - 16
            i += 2 + n
        if size:
            return f"ICC profile, {size} bytes"
        if data[i:i + 2] != b"\xff\xda":
            raise ValueError("a JPEG whose headers do not lead to its scan, so its profile cannot be read")
        return None
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        i = 8
        while i + 8 <= len(data):
            n = struct.unpack(">I", data[i:i + 4])[0]
            if data[i + 4:i + 8] == b"iCCP":
                return f"iCCP chunk, {n} bytes"
            i += 12 + n
        return None
    if data[:12] == b"\xabKTX 20\xbb\r\n\x1a\n":
        return None  # GPU blocks, never a browser image decode
    raise ValueError("an image that is neither PNG, JPEG nor KTX2")


def check_image_profiles(roots):
    """(failures, images read). No image embedded in a GLB under `roots` (walked) carries a colour profile. Every root
    must exist and hold an image, or the check has read nothing and says so."""
    failures, total = [], 0
    for root in roots:
        seen = 0
        for path in sorted(glob.glob(os.path.join(root, "**", "*.glb"), recursive=True)):
            js, bin_ = _read_glb_chunks(path)
            for i, im in enumerate(js.get("images", [])):
                if "bufferView" not in im:
                    continue
                bv = js["bufferViews"][im["bufferView"]]
                off = bv.get("byteOffset", 0)
                seen += 1
                try:
                    found = image_profile(bin_[off:off + bv["byteLength"]])
                except ValueError as e:
                    failures.append(f"{os.path.relpath(path, REPO)}: image {i}: {e}")
                    continue
                if found:
                    failures.append(
                        f"{os.path.relpath(path, REPO)}: image {i} ({im.get('name') or 'unnamed'}) carries a colour profile "
                        f"({found}); some Chromium builds refuse to decode it and the unit draws untextured (GH-3007). "
                        "Run `pnpm encode:meshes`, which removes it")
        if seen == 0:
            failures.append(f"colour profiles: no embedded image under {root}, so nothing was checked")
        total += seen
    return failures, total


def glb_texture_bytes(path):
    """The logical GPU bytes of one GLB's images."""
    return sum(size for _n, _w, _h, size in glb_images(path))


def texture_class_roots(meshes_root, vehicles_dir=None):
    """class -> the directory it lives in. Infantry is the top level of `art/meshes/`
    (a team), so its glob is `*.glb` there and nowhere deeper."""
    return {
        "vehicle": vehicles_dir or os.path.join(meshes_root, "vehicles"),
        "building": os.path.join(meshes_root, "buildings"),
        "infantry": meshes_root,
    }


def check_texture_budget(roots, budget=None):
    """(failures, rows). A GLB over its class's MiB ceiling, or with an image wider than its class's
    edge, is a failure. `rows` is `(class, id, MiB, max edge)` for every file, for the report."""
    budget = TEXTURE_BUDGET if budget is None else budget
    failures, rows = [], []
    for cls, root in sorted(roots.items()):
        if cls not in budget:
            failures.append(f"texture budget: class {cls!r} has no budget entry")
            continue
        max_mib, max_edge = budget[cls]
        for path in sorted(glob.glob(os.path.join(root, "*.glb"))):
            name = os.path.basename(path)[:-4]
            try:
                images = glb_images(path)
            except ValueError as e:
                failures.append(f"texture budget: {name}: {e}")
                continue
            mib = sum(size for *_x, size in images) / MIB
            edge = max([max(w, h) for _n, w, h, _s in images], default=0)
            rows.append((cls, name, mib, edge))
            if mib > max_mib + 1e-9:
                failures.append(
                    f"texture budget: {cls} {name} holds {mib:.1f} MiB of textures "
                    f"({', '.join(f'{n} {w}x{h}' for n, w, h, _s in images)}), over the {cls} ceiling of {max_mib:g} MiB"
                )
            if edge > max_edge:
                failures.append(
                    f"texture budget: {cls} {name} has a {edge}-px image, over the {cls} limit of {max_edge} px"
                )
    return failures, rows


def texture_census(meshes_root, missions_dir, vehicles_dir=None):
    """REPORT ONLY: per mission, the unit-texture MiB of every mesh type its JSON names (by id string),
    worst first. A type's cost is its GLB's logical bytes, paid once however many units of it stand."""
    cost = {}
    for cls, root in texture_class_roots(meshes_root, vehicles_dir).items():
        for path in glob.glob(os.path.join(root, "*.glb")):
            cost[os.path.basename(path)[:-4]] = glb_texture_bytes(path) / MIB
    rows = []
    for mpath in sorted(glob.glob(os.path.join(missions_dir, "*.json"))):
        text = open(mpath, encoding="utf-8").read()
        ids = sorted(k for k in cost if cost[k] > 0 and f'"{k}"' in text)
        rows.append((sum(cost[k] for k in ids), os.path.basename(mpath)[:-5], ids))
    rows.sort(reverse=True)
    return rows, cost


# ---------------------------------------------------------------------------
# L3 (GH-943): the TEAM MARK. A vehicle's hull and turret may declare `material.extras.rl_team_mark`: two boxes
# in the mesh-local frame (a roof recognition panel and a flank band) the fragment shader tests. Not a texture.
# The kit is merged INTO the host geometry at runtime and its parts have no UVs of their own (the kit pass pins
# every one onto one of three bake texels), so the shader excludes a fragment whose UV is within
# `exclude_radius` of a pin: every kit UV in the file must lie inside one.
MARK_FRACTION_BAND = (0.01, 0.025)  # TEAM_FRACTION_BAND's twin (mark-contract.ts); floor 1.0% by the lead's ruling of 8 Dec (GH-2113)
#: The vehicles that MUST carry a mark: the Lavi (the pilot) and the two variants cut from its hull (the lead, 2 Nov:
#: the camo Lavi and the officer tank; 3 Nov: the Namer, Eitan and Kipod). Pinned against `MARK_RECIPES` (mark-contract.ts) by `mark-pass.test.ts`.
MARK_REQUIRED = ("mbt_lavi", "mbt_lavi_camo", "officer_armour", "ifv_namer", "apc_eitan", "apc_kipod")
#: The marked vehicles that KEEP their shipped normal map (the carriers': real baked detail, GLTFLoader binds it). The rest
#: of the marked fleet ships base colour alone. Pinned against `MARK_RECIPES[id].keepNormal` (mark-contract.ts) by
#: `mark-pass.test.ts`. The metal-roughness map is dropped everywhere: it was flat.
MARK_KEEPS_NORMAL = ("ifv_namer", "apc_eitan", "apc_kipod")


def check_team_marks(vehicles_root, required=MARK_REQUIRED):
    """(failures, lines) over every uncompressed vehicle GLB whose material declares `rl_team_mark`, and over every
    id in `required`, which fails if its GLB is missing or carries no mark (a vehicle silently losing its mark
    would otherwise just stop being checked)."""
    failures, lines = [], []
    for name in required:
        path = os.path.join(vehicles_root, f"{name}.glb")
        if not os.path.exists(path):
            failures.append(f"mark: {name}: no GLB at {path}, but it must carry a team mark")
            continue
        js, _ = _read_glb_chunks(path)
        if not any("rl_team_mark" in (m.get("extras") or {}) for m in js.get("materials", [])):
            failures.append(f"mark: {name} carries no rl_team_mark, but it must (MARK_REQUIRED)")
    for path in sorted(glob.glob(os.path.join(vehicles_root, "*.glb"))):
        name = os.path.basename(path)[:-4]
        js, bin_ = _read_glb_chunks(path)
        marked = [m for m in js.get("materials", []) if "rl_team_mark" in (m.get("extras") or {})]
        if not marked:
            continue
        if len(marked) != 1:
            failures.append(f"mark: {name} must have exactly one material with rl_team_mark, has {len(marked)}")
            continue
        mark = marked[0]["extras"]["rl_team_mark"]
        try:
            fraction = mark["team_fraction"]
            for key in ("roof", "band"):
                if mark[key]["x"][0] >= mark[key]["x"][1] or mark[key]["y"][0] >= mark[key]["y"][1]:
                    failures.append(f"mark: {name}: the {key} box is empty or inside out")
            if not mark["luma"] > 0:
                failures.append(f"mark: {name}: rl_team_mark.luma must be positive")
            pins = [tuple(uv) for uv in mark["exclude_uv"]]
            radius = mark["exclude_radius"]
        except (KeyError, IndexError, TypeError) as e:
            failures.append(f"mark: {name}: rl_team_mark is malformed ({e!r})")
            continue
        if not (MARK_FRACTION_BAND[0] <= fraction <= MARK_FRACTION_BAND[1]):
            failures.append(f"mark: {name}: the mark covers {fraction * 100:.2f}% of the surface, outside "
                            f"{MARK_FRACTION_BAND[0] * 100:g}-{MARK_FRACTION_BAND[1] * 100:g}%")
        stray = [uv for uv in sorted(_kit_uvs(js, bin_))
                 if min(((uv[0] - p[0]) ** 2 + (uv[1] - p[1]) ** 2) ** 0.5 for p in pins) >= radius]
        for uv in stray:
            failures.append(f"mark: {name}: a kit part is pinned at uv {uv}, which no exclusion pin covers: the mark would paint it")
        extra = [t.get("name") for t in js.get("images", []) if t.get("name") in ("normal", "orm", "metallic_roughness")]
        keeps = name in MARK_KEEPS_NORMAL
        if keeps and not any(t.get("name") == "normal" for t in js.get("images", [])):
            failures.append(f"mark: {name} has lost its normal map, which it must keep (MARK_KEEPS_NORMAL: real baked detail)")
        extra = [n for n in extra if not (keeps and n == "normal")]
        if extra:
            failures.append(f"mark: {name} carries {extra}: it ships {'its normal map and ' if keeps else ''}base colour alone (the other maps were dropped)")
        real = [p for p in pins if all(0.0 <= c <= 1.0 for c in p)]  # a kit-less vehicle's pins are NO_PIN (UV -1,-1)
        basis = mark.get("team_fraction_basis", "texel")
        lines.append(f"{name}: team mark {fraction * 100:.2f}% of the {basis}-measured surface, {len(real)} kit pin(s) excluded, no texture of its own"
                     f"{', normal map kept' if keeps else ''}")
    return failures, lines


# ---------------------------------------------------------------------------
# GH-1096: the ROARING LION insignia. Not in any GLB: a planar frame per vehicle TYPE in the GENERATED table
# `packages/render/src/three/units/insignia-frames.ts` (`tools/vehicles/insignia.py --write`), which records the sha256 of the
# host hull POSITION accessors it was measured on. A re-exported or re-shaped hull changes that hash, and this refuses the table
# until the frame is re-measured, so an emblem cannot silently float off a changed hull. The hash is computed HERE, with struct
# and hashlib only, independently of the generator (whose numpy reader wrote it) and of `tools/src/insignia.test.ts`'s TS one.
INSIGNIA_TABLE = os.path.join(REPO, "packages", "render", "src", "three", "units", "insignia-frames.ts")
#: The vehicles that MUST carry an insignia frame (GH-1096 S1: the Lavi pilot; S2: the rest of the ground fleet). Pinned against
#: the table's keys by `tools/src/insignia.test.ts`; S3 (the aircraft) grows both together.
INSIGNIA_REQUIRED = (
    "aa_remetz",
    "apc_eitan",
    "apc_kipod",
    "demo_tzav",
    "dozer_d9",
    "ifv_namer",
    "jeep_shoded",
    "mbt_lavi",
    "officer_armour",
    "scout_shachaf",
    "spg_cluster",
    "spg_long_range",
)
_INSIGNIA_BEGIN = "// BEGIN rl-insignia-frames"
_INSIGNIA_END = "// END rl-insignia-frames"


def insignia_frames(table_path=INSIGNIA_TABLE):
    """The generated table's frames, parsed from the strict-JSON block between its markers."""
    text = open(table_path, encoding="utf-8").read()
    a, b = text.find(_INSIGNIA_BEGIN), text.find(_INSIGNIA_END)
    if a < 0 or b < a:
        raise ValueError(f"{table_path}: no {_INSIGNIA_BEGIN!r} ... {_INSIGNIA_END!r} block")
    block = text[a:b]
    body = block[block.index("=") + 1:block.rindex(";")]
    return json.loads(body)


def insignia_host_sha256(js, bin_):
    """sha256 over each host hull mesh's POSITION (`rl_role: hull`, no `rl_kit`, no `rl_wreck`; by node name), as tightly
    packed little-endian float32 x, y, z. Uncompressed GLBs only."""
    import hashlib

    h = hashlib.sha256()
    hosts = sorted(
        (nd["name"], nd) for nd in js["nodes"]
        if "mesh" in nd and (nd.get("extras") or {}).get("rl_role") == "hull"
        and "rl_kit" not in (nd.get("extras") or {}) and not (nd.get("extras") or {}).get("rl_wreck")
    )
    for _name, nd in hosts:
        acc = js["accessors"][js["meshes"][nd["mesh"]]["primitives"][0]["attributes"]["POSITION"]]
        if acc["componentType"] != 5126 or acc["type"] != "VEC3":
            raise ValueError(f"{nd['name']}: POSITION is not float32 VEC3")
        bv = js["bufferViews"][acc["bufferView"]]
        off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        stride = bv.get("byteStride") or 12
        for i in range(acc["count"]):
            h.update(bin_[off + i * stride:off + i * stride + 12])
    return h.hexdigest()


def check_insignia_frames(vehicles_root, required=INSIGNIA_REQUIRED, table_path=INSIGNIA_TABLE):
    """(failures, lines): every `required` id has a frame, and every frame's `host_sha256` matches its GLB's host hull."""
    failures, lines = [], []
    try:
        frames = insignia_frames(table_path)
    except (OSError, ValueError) as e:
        return [f"insignia: cannot read the frame table: {e}"], lines
    for name in required:
        if name not in frames:
            failures.append(f"insignia: {name} has no frame in {os.path.relpath(table_path, REPO)}, but it must (INSIGNIA_REQUIRED)")
    for name in sorted(frames):
        path = os.path.join(vehicles_root, f"{name}.glb")
        if not os.path.exists(path):
            failures.append(f"insignia: {name} has a frame but no GLB at {path}")
            continue
        js, bin_ = _read_glb_chunks(path)
        try:
            have = insignia_host_sha256(js, bin_)
        except (KeyError, IndexError, ValueError) as e:
            failures.append(f"insignia: {name}: cannot hash its host hull ({e!r})")
            continue
        want = frames[name].get("host_sha256")
        if have != want:
            failures.append(f"insignia: {name}: the host hull changed since its frame was measured (sha256 {have[:12]}..., the table "
                            f"records {str(want)[:12]}...): re-measure with python3 tools/vehicles/insignia.py --write")
            continue
        f = frames[name]
        lines.append(f"{name}: insignia {f['d']:.2f} m at ({f['centre'][0]:.2f}, {f['centre'][1]:.2f}), |z| {f['slab'][0]:.2f}..{f['slab'][1]:.2f}, "
                     f"host hull unchanged since measured")
    return failures, lines


def _kit_uvs(js, bin_):
    """The distinct TEXCOORD_0 values (rounded to 5 places) of every `kit_*` node of an UNCOMPRESSED GLB."""
    import numpy as np

    ctype = {5126: "<f4", 5123: "<u2", 5125: "<u4"}
    ncomp = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
    seen = set()
    for node in js["nodes"]:
        if not node.get("name", "").startswith(KIT_NODE_PREFIX) or "mesh" not in node:
            continue
        for prim in js["meshes"][node["mesh"]]["primitives"]:
            acc = js["accessors"][prim["attributes"]["TEXCOORD_0"]]
            bv = js["bufferViews"][acc["bufferView"]]
            off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
            n = ncomp[acc["type"]]
            stride = bv.get("byteStride") or 4 * n
            if stride == 4 * n:
                arr = np.frombuffer(bin_, dtype=ctype[acc["componentType"]], count=acc["count"] * n, offset=off).reshape(-1, n)
            else:
                arr = np.stack([np.frombuffer(bin_, dtype="<f4", count=n, offset=off + i * stride) for i in range(acc["count"])])
            for uv in np.unique(np.round(arr.astype(float), 5), axis=0):
                seen.add((float(uv[0]), float(uv[1])))
    return seen


def check_backdrop_meshes(backdrop_root, kits=None):
    """Every `art/meshes/backdrop/*.glb` against the backdrop-kit contract, read
    straight out of the raw GLB bytes -- never rendered (see
    `render_mesh_gate.py`'s docstring, "Backdrop kits").

    Checked, and each one has a silent failure on the other side of it:

      1. A kit in TEXTURED_BACKDROP_EXEMPT ships EXACTLY one
         material/image/texture, and the image is a square JPEG of ITS
         registry row's `atlas_px` (K1 2048, K2 1024). None means
         the atlas was lost and the valley draws untextured white; two means a
         roughness or normal map survived an export that must drop them; any
         other size changes the texel density every piece was packed for.
         A kit NOT in the list that ships any material, image or texture fails:
         the exemption is a list, not a free pass.
      2. Every mesh node declares `rl_textured` and an `rl_piece` inside ITS
         kit's closed piece list (never another kit's), once each, and the file carries every piece: the
         renderer places pieces BY NAME from a map's list, so a missing piece
         is a map that cannot be drawn, and an unlisted one is dead weight.
      3. Every piece is at or under its own triangle cap, and has a position,
         a normal and a UV set (the atlas is addressed by the UVs).
         Every piece but its kit's `no_lod1` ones ships ONE LOD1 twin (`extras.rl_lod` 1,
         the minimum-zoom mesh) at no more than BACKDROP_LOD1_MAX of its
         LOD0's triangles: an LOD1 that is not smaller is a swap that costs
         the minimum-zoom frame what it was added to save.
      4. The `rl_anchors` / `rl_olives` / `rl_props` extras parse as JSON of the
         shape the loader reads, and every `rl_props` key is a piece of the kit.

    `kits` is the registry's built kits (`load_backdrop_kits`); the tests pass their own table.

    Returns (failures, textured_names) so the caller can name the exempt files
    on the PASSING path, the same shape `check_campaign_meshes` returns.
    """
    kits = BACKDROP_KITS if kits is None else kits
    textured_kits = {kit for kit, row in kits.items() if row["textured"]}
    failures = []
    textured_names = []
    on_disk = {os.path.splitext(os.path.basename(p))[0] for p in glob.glob(os.path.join(backdrop_root, "*.glb"))}
    # A listed kit with no file is a map whose backdrop silently falls back to the skirt: not a pass.
    for kit_id in sorted(set(kits) - on_disk):
        if kit_id in textured_kits:
            failures.append(f"{kit_id}.glb: {kit_id!r} is in TEXTURED_BACKDROP_EXEMPT but art/meshes/backdrop/ has no such file")
        else:
            failures.append(f"{kit_id}.glb: {kit_id!r} is a built kit in tools/backdrop/kits.json but art/meshes/backdrop/ has no such file")
    for path in sorted(glob.glob(os.path.join(backdrop_root, "*.glb"))):
        name = os.path.basename(path)
        kit_id = os.path.splitext(name)[0]
        exempt = kit_id in textured_kits
        atlas_px = kits[kit_id]["atlas_px"] if kit_id in kits else 0
        glb_json, binary = _read_glb_chunks(path)
        n_mat = len(glb_json.get("materials", []))
        n_img = len(glb_json.get("images", []))
        n_tex = len(glb_json.get("textures", []))
        if exempt:
            if (n_mat, n_img, n_tex) != (1, 1, 1):
                failures.append(
                    f"{name}: {kit_id!r} is in TEXTURED_BACKDROP_EXEMPT and must ship exactly one "
                    f"material/image/texture, but carries {n_mat}/{n_img}/{n_tex} -- none means the "
                    f"atlas was lost and the valley draws untextured; more than one means a roughness "
                    f"or normal map survived an export that should have dropped them"
                )
            else:
                textured_names.append(name)
                img = glb_json["images"][0]
                view = glb_json["bufferViews"][img["bufferView"]] if "bufferView" in img else None
                size = None
                if view is not None and img.get("mimeType") == "image/jpeg":
                    off = view.get("byteOffset", 0)
                    size = _jpeg_size(binary[off:off + view["byteLength"]])
                if size != (atlas_px, atlas_px):
                    failures.append(
                        f"{name}: the atlas is {size or 'not an embedded JPEG'}, expected a "
                        f"{atlas_px}x{atlas_px} JPEG (its row in tools/backdrop/kits.json)"
                    )
        elif n_mat or n_img or n_tex:
            failures.append(
                f"{name}: carries {n_mat} material(s), {n_img} image(s), {n_tex} texture(s) but "
                f"{kit_id!r} is not in TEXTURED_BACKDROP_EXEMPT {sorted(textured_kits)}. "
                f"If this is deliberate, give it a built row in tools/backdrop/kits.json (and add it to "
                f"TEXTURED_BACKDROP_KITS in packages/render/src/three/terrain/textured-backdrop.ts)"
            )
        if kit_id not in kits:
            # PR 1983 review: an id with no built row used to fall back to an empty piece list, so a stray GLB with no
            # material and no mesh node passed. A backdrop GLB ships only under a built registry row.
            failures.append(
                f"{name}: {kit_id!r} is not a built kit in tools/backdrop/kits.json -- a backdrop GLB ships only under a built registry row"
            )
            continue
        row = kits[kit_id]
        pieces_cap, no_lod1 = row["pieces"], row["no_lod1"]

        accessors = glb_json.get("accessors", [])
        gltf_meshes = glb_json.get("meshes", [])
        seen = {}
        seen_lod1 = {}
        tris_of = {}
        for node in glb_json.get("nodes", []):
            if "mesh" not in node:
                continue
            node_name = node.get("name") or gltf_meshes[node["mesh"]].get("name", "?")
            extras = node.get("extras") or {}
            if extras.get("rl_textured") is not True:
                failures.append(
                    f"{name}: mesh node {node_name!r} does not declare rl_textured -- the runtime "
                    f"reads that flag to take the baked-atlas path"
                )
            elif not exempt:
                failures.append(
                    f"{name}: mesh node {node_name!r} declares rl_textured but {kit_id!r} is not in "
                    f"TEXTURED_BACKDROP_EXEMPT {sorted(textured_kits)}"
                )
            piece = extras.get("rl_piece")
            if piece not in pieces_cap:
                failures.append(
                    f"{name}: mesh node {node_name!r} has rl_piece {piece!r}, outside the closed "
                    f"piece list of {kit_id!r} {sorted(pieces_cap)}"
                )
                continue
            lod = extras.get("rl_lod")
            if lod not in (None, 1):
                failures.append(f"{name}: mesh node {node_name!r} has rl_lod {lod!r}; only LOD1 exists beside the main mesh")
                continue
            book = seen_lod1 if lod == 1 else seen
            book[piece] = book.get(piece, 0) + 1
            tris = 0
            if len(gltf_meshes[node["mesh"]].get("primitives", [])) != 1:
                failures.append(f"{name}: piece {piece!r} has {len(gltf_meshes[node['mesh']].get('primitives', []))} primitives; the loader reads exactly one mesh per node")
            for prim in gltf_meshes[node["mesh"]].get("primitives", []):
                attrs = prim.get("attributes", {})
                for a in ("POSITION", "NORMAL", "TEXCOORD_0"):
                    if a not in attrs:
                        failures.append(f"{name}: piece {piece!r} has no {a} -- the atlas is addressed by the UVs and lit by the normals")
                idx = prim.get("indices")
                count = accessors[idx]["count"] if idx is not None else accessors[attrs["POSITION"]]["count"]
                tris += count // 3
            tris_of[(piece, lod)] = tris
            if lod is None and tris > pieces_cap[piece]:
                failures.append(f"{name}: piece {piece!r} has {tris} triangles, over its cap of {pieces_cap[piece]}")
            for key in ("rl_anchors", "rl_olives"):
                if key in extras:
                    try:
                        val = json.loads(extras[key])
                        ok = isinstance(val, list) and all(
                            (isinstance(v, dict) and isinstance(v.get("name"), str) and len(v.get("p", [])) == 3) if key == "rl_anchors"
                            else (isinstance(v, list) and len(v) == 3)
                            for v in val)
                    except (TypeError, ValueError):
                        ok = False
                    if not ok:
                        failures.append(f"{name}: piece {piece!r} has a malformed {key}")
            if "rl_props" in extras:
                # GH-1402 (K2): instanced props, {"<prop piece>": [[x, up, z], ...]} in GLB-local metres, the shape the
                # runtime loader reads (packages/render/src/three/terrain/backdrop-load.ts). A key must be a piece of
                # THIS kit: the loader throws on one the kit does not carry, so the gate names it first.
                try:
                    val = json.loads(extras["rl_props"])
                    # non-empty object, non-empty point lists, three FINITE numbers a point (json.loads takes NaN and Infinity)
                    ok = isinstance(val, dict) and len(val) > 0 and all(
                        isinstance(k, str) and isinstance(pts, list) and len(pts) > 0 and all(
                            isinstance(q, list) and len(q) == 3 and all(
                                isinstance(c, (int, float)) and not isinstance(c, bool) and math.isfinite(c) for c in q)
                            for q in pts)
                        for k, pts in val.items())
                except (TypeError, ValueError):
                    ok = False
                if not ok:
                    failures.append(f"{name}: piece {piece!r} has a malformed rl_props")
                else:
                    for k in sorted(val):
                        if k not in pieces_cap:
                            failures.append(f"{name}: piece {piece!r} has rl_props {k!r}, which is not a piece of {kit_id!r}")
        for piece in sorted(set(pieces_cap) - set(seen)):
            failures.append(f"{name}: no mesh node for piece {piece!r} -- a map's piece list can name it")
        for piece, n in sorted(seen.items()):
            if n > 1:
                failures.append(f"{name}: piece {piece!r} appears {n} times")
        for piece in sorted(p for p in pieces_cap if p not in no_lod1 and p in seen and p not in seen_lod1):
            failures.append(f"{name}: piece {piece!r} has no LOD1 twin (rl_lod 1) -- the minimum-zoom mesh the renderer swaps in")
        for piece, n in sorted(seen_lod1.items()):
            if n > 1:
                failures.append(f"{name}: piece {piece!r} has {n} LOD1 twins")
            if piece in no_lod1:
                failures.append(f"{name}: the {piece[3:]} has no LOD1 ({pieces_cap[piece]} triangles)")
            elif piece not in seen:
                failures.append(f"{name}: an LOD1 twin of {piece!r} with no main mesh")
            elif tris_of.get((piece, 1), 0) > BACKDROP_LOD1_MAX * tris_of.get((piece, None), 0):
                failures.append(
                    f"{name}: piece {piece!r}: LOD1 has {tris_of[(piece, 1)]} triangles, over "
                    f"{round(BACKDROP_LOD1_MAX * 100)}% of its main mesh's {tris_of[(piece, None)]}")
    return failures, textured_names


# The wreck contract's own names, restated from `tools/src/meshes/wreck-pass.ts`
# (`DEATH_ROOT`, `WRECK_PREFIX`) and `mesh-anim.ts`'s clip vocabulary rather
# than imported -- this is a plain-`python3` process and the TypeScript side
# is not reachable from it. Written down on three sides now (the pass, this
# gate, `mesh-vehicle-shipped.test.ts`), which is what makes a rename on any
# one of them a red gate rather than a silent miss.
DEATH_ROOT_NODE = "death_root"
WRECK_NODE_PREFIX = "WRECK_"
WRECK_CLIP_NAMES = ("idle", "wreck")
# Contract v5 (vehicles), plan 3 of the garage uplift: `pnpm kit:meshes`
# grafts upgrade parts as `kit_*` nodes beside their hosts. A kit node is not
# live geometry for the wreck contract -- no `WRECK_` twin (its wreck is its
# host's twin, which shares the merged geometry at runtime), no clip channel
# (the renderer deletes every kit node before a mixer exists) -- so the census
# below looks past it. `KIT_PREFIX` in tools/src/meshes/kit-contract.ts.
KIT_NODE_PREFIX = "kit_"
# A kit part's LOD levels (`rl_kit.lod`; None is the main node). The runtime
# draws main + near or main + far (`vehicle-kit.ts`, `KIT_LOD_SWITCH`).
KIT_LODS = (None, "near", "far")


# Plan 3 (GH-238), Task 6: the kit is checked twice, from the bytes and from
# renders. The track letters and the variant list are restated from
# `render_mesh_gate.py` (`KIT_TRACK_LETTER`, `kit_variants`), which runs inside
# Blender and cannot be imported here; `check_kit_census` is what notices the
# two drifting, because a variant the renderer stopped producing is one this
# file would otherwise check zero times.
KIT_TRACK_LETTER = {"armour": "A", "sensors": "S", "firepower": "F"}
KIT_TIERS = (1, 2, 3)
KIT_MAX_VARIANT = "max"
# Spec §3 / plan 3 "Budgets": every vehicle at maximum kit, all parts summed.
KIT_TRI_LIMIT = 5000
# The vehicles that OWE a kit. Parsed out of `tools/src/meshes/kit-contract.ts`'s
# `KIT_VEHICLES` (the list the kit pass and the draw-call harness read) rather
# than restated, so the three cannot drift. `check_vehicle_kits` iterates the
# kit nodes that EXIST; without a list of what is OWED, a vehicle whose kit
# was never grafted, or that lost one tier of one track, is checked zero
# times and passes. `check_kit_owed` closes that.
KIT_CONTRACT_TS = os.path.join(REPO, "tools", "src", "meshes", "kit-contract.ts")
_TRS_DEFAULTS = {"translation": [0.0, 0.0, 0.0], "rotation": [0.0, 0.0, 0.0, 1.0],
                 "scale": [1.0, 1.0, 1.0]}


def _ordered_tracks(tracks):
    """Canonical order (`render_mesh_gate.kit_tracks`): known tracks first."""
    known = [t for t in KIT_TRACK_LETTER if t in tracks]
    return known + sorted(set(tracks) - set(known))


def kit_variant_names(tracks):
    """The render names `render_mesh_gate.render_vehicle_kit` owes a vehicle
    whose kit spans `tracks`: the painted maximum, each track alone at 1-3,
    then L1-L3. Twelve and a max for three tracks, nine and a max for two."""
    names = [KIT_MAX_VARIANT]
    for track in _ordered_tracks(tracks):
        names += [f"{KIT_TRACK_LETTER.get(track, track)}{k}" for k in KIT_TIERS]
    names += [f"L{k}" for k in KIT_TIERS]
    return names


def _unit_upgrades(unit_id, units_root):
    """`upgrades` from the unit's own JSON, or None with a reason."""
    found = sorted(glob.glob(os.path.join(units_root, "*", f"{unit_id}.json")))
    if len(found) != 1:
        return None, (f"{len(found)} unit JSON file(s) named {unit_id}.json under "
                      f"{os.path.relpath(units_root, REPO)}/*/ (expected exactly one)")
    with open(found[0]) as fh:
        return (json.load(fh).get("upgrades") or {}), None


def _trs(node):
    """A node's local transform as glTF defaults it, or its matrix."""
    if "matrix" in node:
        return ("matrix", [float(x) for x in node["matrix"]])
    return tuple((k, [float(x) for x in node.get(k, d)]) for k, d in _TRS_DEFAULTS.items())


def _same_trs(a, b, tol=1e-6):
    ta, tb = _trs(a), _trs(b)
    if ta[0] == "matrix" or tb[0] == "matrix":
        return ta[0] == tb[0] and all(abs(x - y) <= tol for x, y in zip(ta[1], tb[1]))
    return all(abs(x - y) <= tol for (_, va_), (_, vb_) in zip(ta, tb) for x, y in zip(va_, vb_))


def _prim_tris(gltf, prim):
    acc = gltf.get("accessors", [])
    idx = prim.get("indices")
    count = acc[idx]["count"] if idx is not None else acc[prim["attributes"]["POSITION"]]["count"]
    return count // 3


def check_vehicle_kits(vehicles_root, units_root):
    """Every `kit_*` node in every vehicle GLB against contract v5, read from
    the JSON chunk with no Blender -- the half of the kit a render cannot see.
    A kit node that breaks one of these still RENDERS: the gate's Blender
    importer does not care which host a node names, and the runtime's merge
    (`vehicle-kit.ts`) concatenates whatever it is handed.

      * the name is `kit_<track>_<tier>_<host>` of its own `extras.rl_kit`;
      * the host is a live mesh node of the same file (not a kit node, not a
        wreck twin) with the same parent, the same local TRS, the same
        material (or none), the same attribute set and the same `rl_role` --
        the merge is a concatenation with no matrix, so any of those
        differing puts the part in the wrong place or the wrong colour;
      * the part is ONE triangle primitive;
      * the tier is 1-3 and within the tiers the unit's JSON declares on that
        track, with no duplicate (track, tier, host, lod);
      * an LOD level (`rl_kit.lod` near/far, named `..._near` / `..._far`,
        GH-238 leftovers) comes with its partner and its part's main node --
        the runtime swaps one level for the other over the main node;
      * the track is one the unit's own `data/units/<faction>/<id>.json`
        declares under `upgrades` -- no firepower part on the D9;
      * all kit triangles together are at most `KIT_TRI_LIMIT`.

    Returns (failures, summaries, tracks_by_unit), one summary line per
    kitted vehicle, and the tracks each one's kit spans for the census.
    """
    failures = []
    summaries = []
    tracks_by_unit = {}
    for path in sorted(glob.glob(os.path.join(vehicles_root, "*.glb"))):
        unit_id = os.path.splitext(os.path.basename(path))[0]
        gltf = _read_glb_json(path)
        nodes = gltf.get("nodes", [])
        kit = [i for i, n in enumerate(nodes) if (n.get("name") or "").startswith(KIT_NODE_PREFIX)]
        if not kit:
            continue
        name = os.path.relpath(path, REPO)
        if name.startswith(os.pardir):
            name = path
        meshes = gltf.get("meshes", [])
        parent = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}
        death = {i for i, n in enumerate(nodes) if n.get("name") == DEATH_ROOT_NODE}
        under_death = set()
        for d in death:
            under_death |= set(_wreck_subtree(nodes, d)) | {d}
        live = {}
        for i, n in enumerate(nodes):
            if i in under_death or i in kit or "mesh" not in n:
                continue
            live.setdefault(n.get("name"), []).append(i)
        upgrades, why = _unit_upgrades(unit_id, units_root)
        if upgrades is None:
            failures.append(f"{name}: carries {len(kit)} kit node(s) but {why} -- there is no "
                            f"declared upgrade track to hold its kit against")
        seen = set()
        tris = 0
        tracks = {}
        for i in kit:
            node = nodes[i]
            nname = node.get("name")
            info = (node.get("extras") or {}).get("rl_kit")
            if not isinstance(info, dict):
                failures.append(f"{name}: {nname!r} carries no extras.rl_kit -- the runtime cannot "
                                f"tell which tier owns it")
                continue
            track, tier, host = info.get("track"), info.get("tier"), info.get("host")
            lod = info.get("lod")
            if lod not in KIT_LODS:
                failures.append(f"{name}: {nname!r} has rl_kit.lod {lod!r}, not one of {KIT_LODS}")
            want_name = f"{KIT_NODE_PREFIX}{track}_{tier}_{host}" + (f"_{lod}" if lod else "")
            if nname != want_name:
                failures.append(f"{name}: node {nname!r} does not match its rl_kit "
                                f"({track!r}, {tier!r}, {host!r}, lod {lod!r}); the contract name is "
                                f"{want_name!r}")
            if not isinstance(tier, int) or isinstance(tier, bool) or tier not in KIT_TIERS:
                failures.append(f"{name}: {nname!r} has tier {tier!r}, outside {list(KIT_TIERS)}")
            if upgrades is not None:
                if track not in upgrades:
                    failures.append(
                        f"{name}: {nname!r} is a {track!r} part but data/units/.../{unit_id}.json "
                        f"declares only {sorted(upgrades)} -- no tier the player can buy would "
                        f"ever draw it"
                    )
                elif isinstance(tier, int):
                    n_tiers = len((upgrades[track] or {}).get("tiers", []))
                    if tier > n_tiers:
                        failures.append(f"{name}: {nname!r} is tier {tier} of {track!r}, which "
                                        f"declares {n_tiers} tier(s)")
            key = (track, tier, host, lod)
            if key in seen:
                failures.append(f"{name}: duplicate kit node for (track, tier, host, lod) {key!r} -- "
                                f"one node per (track, tier, host, lod)")
            seen.add(key)
            tracks.setdefault(track, set()).add(tier)

            hosts = live.get(host, [])
            if len(hosts) != 1:
                failures.append(
                    f"{name}: {nname!r} names host {host!r}, which is "
                    f"{'not a live mesh node of this file' if not hosts else 'ambiguous (%d live nodes)' % len(hosts)}"
                    f" -- the merge has nothing to concatenate it into"
                )
                hnode = None
            else:
                hnode = nodes[hosts[0]]
                if parent.get(i) != parent.get(hosts[0]):
                    pn = lambda j: nodes[j].get("name") if j is not None else "<scene root>"  # noqa: E731
                    failures.append(f"{name}: {nname!r} is under {pn(parent.get(i))!r} but its "
                                    f"host {host!r} is under {pn(parent.get(hosts[0]))!r}")
                if not _same_trs(node, hnode):
                    failures.append(f"{name}: {nname!r}'s local transform differs from its host "
                                    f"{host!r}'s -- the merge applies no matrix")
                if (node.get("extras") or {}).get("rl_role") != (hnode.get("extras") or {}).get("rl_role"):
                    failures.append(f"{name}: {nname!r} has rl_role "
                                    f"{(node.get('extras') or {}).get('rl_role')!r}, its host "
                                    f"{(hnode.get('extras') or {}).get('rl_role')!r}")
            if "mesh" not in node:
                failures.append(f"{name}: {nname!r} carries no mesh")
                continue
            prims = meshes[node["mesh"]].get("primitives", [])
            if len(prims) != 1:
                failures.append(f"{name}: {nname!r} has {len(prims)} primitive(s), expected one")
            for prim in prims:
                if prim.get("mode", 4) != 4:
                    failures.append(f"{name}: {nname!r} primitive mode {prim.get('mode')}, "
                                    f"not TRIANGLES")
                tris += _prim_tris(gltf, prim)
            if hnode is not None and "mesh" in hnode and prims:
                hprims = meshes[hnode["mesh"]].get("primitives", [])
                hmats = {p.get("material") for p in hprims}
                hattrs = {frozenset(p.get("attributes", {})) for p in hprims}
                kmats = {p.get("material") for p in prims}
                kattrs = {frozenset(p.get("attributes", {})) for p in prims}
                if kmats != hmats or len(hmats) != 1:
                    failures.append(f"{name}: {nname!r} uses material(s) {sorted(kmats, key=str)}, "
                                    f"its host {host!r} {sorted(hmats, key=str)}")
                if kattrs != hattrs or len(hattrs) != 1:
                    failures.append(f"{name}: {nname!r} carries attributes "
                                    f"{sorted(sorted(a) for a in kattrs)}, its host {host!r} "
                                    f"{sorted(sorted(a) for a in hattrs)}")
        for (track, tier, host, lod) in sorted(k for k in seen if k[3]):
            for need in ({"near": "far", "far": "near"}[lod], None):
                if (track, tier, host, need) not in seen:
                    failures.append(f"{name}: kit LOD level {lod!r} of ({track!r}, {tier!r}, {host!r}) has no "
                                    f"{'main node' if need is None else repr(need) + ' partner'} -- the runtime "
                                    f"swaps one level for the other over the main node")
        if tris > KIT_TRI_LIMIT:
            failures.append(f"{name}: kit totals {tris:,} triangles, over the {KIT_TRI_LIMIT:,} "
                            f"a vehicle may carry at maximum kit (plan 3, Budgets)")
        tracks_by_unit[unit_id] = sorted(tracks)
        summaries.append(
            f"{unit_id}: {len(kit)} kit node(s), {tris:,} tris (limit {KIT_TRI_LIMIT:,}), tracks "
            + ", ".join(f"{t} {sorted(tracks[t])}" for t in _ordered_tracks(tracks))
        )
    return failures, summaries, tracks_by_unit


def kit_vehicles(path=KIT_CONTRACT_TS):
    """`KIT_VEHICLES` parsed out of the TypeScript contract. Raises rather than
    returning an empty list: an empty list owes nothing and would pass."""
    import re
    with open(path) as fh:
        src = fh.read()
    m = re.search(r"export const KIT_VEHICLES\b[^=]*=\s*\[(.*?)\]", src, re.S)
    if not m:
        raise SystemExit(f"{path}: no `export const KIT_VEHICLES = [...]` to read")
    ids = [a or b for a, b in re.findall(r"'([a-z0-9_]+)'|\"([a-z0-9_]+)\"", m.group(1))]
    if not ids:
        raise SystemExit(f"{path}: KIT_VEHICLES parsed as empty")
    return ids


def check_kit_owed(vehicles_root, units_root, owed):
    """Every vehicle in `owed` (`KIT_VEHICLES`) carries a kit, and at least one
    `kit_*` node for EVERY (track, tier) its unit JSON declares under
    `upgrades` -- the converse of `check_vehicle_kits`, which holds the nodes
    that exist to the contract and so cannot see one that is missing. A tier
    the player can buy with no node behind it draws nothing on purchase, and
    every render this gate makes would still pass: the variant that owes it
    just shows one tier less.

    Read straight from the JSON chunk; a node counts toward its (track, tier)
    if its name starts `kit_`, it carries an `extras.rl_kit` dict, and it is
    not under `death_root` -- whether it is otherwise well-formed is
    `check_vehicle_kits`' job, which runs beside this one.

    Returns (failures, lines), one line per owed vehicle."""
    failures = []
    lines = []
    for unit_id in owed:
        path = os.path.join(vehicles_root, f"{unit_id}.glb")
        name = os.path.relpath(path, REPO)
        if name.startswith(os.pardir):
            name = path
        if not os.path.isfile(path):
            failures.append(f"{name}: missing -- {unit_id} is in KIT_VEHICLES "
                            f"(tools/src/meshes/kit-contract.ts) and owes a kit")
            continue
        upgrades, why = _unit_upgrades(unit_id, units_root)
        if upgrades is None:
            failures.append(f"{name}: {unit_id} is in KIT_VEHICLES but {why}")
            continue
        declared = {(track, tier) for track, spec in upgrades.items()
                    for tier in range(1, len((spec or {}).get("tiers", [])) + 1)}
        if not declared:
            failures.append(f"{name}: {unit_id} is in KIT_VEHICLES but its unit JSON declares no "
                            f"upgrade tier -- nothing to owe a kit for")
            continue
        gltf = _read_glb_json(path)
        nodes = gltf.get("nodes", [])
        under_death = set()
        for d, n in enumerate(nodes):
            if n.get("name") == DEATH_ROOT_NODE:
                under_death |= set(_wreck_subtree(nodes, d)) | {d}
        have = {}
        for i, n in enumerate(nodes):
            info = (n.get("extras") or {}).get("rl_kit")
            if (i in under_death or not (n.get("name") or "").startswith(KIT_NODE_PREFIX)
                    or not isinstance(info, dict)):
                continue
            key = (info.get("track"), info.get("tier"))
            have[key] = have.get(key, 0) + 1
        if not have:
            failures.append(f"{name}: carries no kit at all -- {unit_id} is in KIT_VEHICLES and "
                            f"declares {len(declared)} (track, tier) upgrade(s); run "
                            f"`pnpm kit:meshes`")
            continue
        missing = sorted(declared - set(have))
        if missing:
            failures.append(
                f"{name}: no kit node for {', '.join(f'{t} {k}' for t, k in missing)} -- the unit "
                f"JSON declares the tier, so buying it would draw nothing")
        lines.append(f"{unit_id}: {len(declared)} declared (track, tier), "
                     f"{len(declared) - len(missing)} with kit node(s)")
    return failures, lines


def load_kit_masks(out_dir, palette_path):
    """The kitted renders, `<out>/<unit>/kit_<variant>_f00_000.png`, quantized
    and masked exactly as the shipped renders are (`load_mesh_masks`). Every
    variant takes `check_framing`: each is framed to its own bounds, so a
    variant touching an edge was cropped, and an EMPTY one -- which would
    pass every IoU ceiling by scoring 0 -- is "fully transparent" there. The
    painted maximum also takes `check_image` unless the unit is a textured
    exemption (the same rule as its shipped render).

    Returns (failures, {unit: {variant: mask}}, [units whose painted maximum
    skipped `check_image` as a textured exemption]) -- the last for the
    passing path's `NOT palette-checked` line."""
    failures = []
    kit_masks = {}
    not_palette_checked = []
    targets, _ = qs.load_targets(palette_path)
    allowed, reserved = va.load_palette(palette_path)
    for path in sorted(glob.glob(os.path.join(out_dir, "*", "kit_*_f00_000.png"))):
        unit_id = os.path.basename(os.path.dirname(path))
        variant = os.path.basename(path)[len("kit_"):-len("_f00_000.png")]
        qs.quantize(path, targets, check_only=False)
        for e in va.check_framing(path):
            failures.append(f"{unit_id} kit {variant}: {e}")
        if variant == KIT_MAX_VARIANT:
            if textured_exempt(unit_id):
                not_palette_checked.append(unit_id)
            else:
                for e in va.check_image(path, allowed, reserved):
                    failures.append(f"{unit_id} kit {variant}: {e}")
        kit_masks.setdefault(unit_id, {})[variant] = va.silhouette(path)
    return failures, kit_masks, not_palette_checked


def check_kit_census(kit_masks, tracks_by_unit):
    """Every kitted vehicle produced every render it owes, and nothing else
    did. Both `check_kit_collisions` and the framing checks iterate the
    renders that EXIST, so a variant the renderer skipped -- or a vehicle
    whose kit renders never ran -- is checked zero times and the only trace
    would be a smaller count (`check_wreck_census`' lesson)."""
    failures = []
    for unit_id in sorted(set(tracks_by_unit) | set(kit_masks)):
        want = set(kit_variant_names(tracks_by_unit.get(unit_id, [])))
        if unit_id not in tracks_by_unit:
            want = set()
        got = set(kit_masks.get(unit_id, {}))
        if got != want:
            failures.append(
                f"{unit_id}: kit renders {sorted(got)} but its kit nodes owe {sorted(want)} "
                f"(missing {sorted(want - got)}, unexpected {sorted(got - want)}) -- see "
                f"render_mesh_gate.render_vehicle_kit"
            )
    return failures


def check_kit_collisions(kit_masks, mesh_masks):
    """Every kit variant against every OTHER unit's shipped mask, at the same
    `IOU_LIMIT`. Excluded: the vehicle's own base and its own other variants,
    since a variant is meant to look like its base (the spec measured it the
    same way, §4). Variant-vs-other-variant is not compared: two kitted
    vehicles on screen are two bought upgrades, and the roster question is
    whether a kitted unit reads as a DIFFERENT unit as it ships.

    Returns (failures, worst) where `worst[unit] = (iou, variant, other)`."""
    failures = []
    worst = {}
    for unit_id, variants in sorted(kit_masks.items()):
        for variant, mask in sorted(variants.items()):
            for other, base in sorted(mesh_masks.items()):
                if other == unit_id:
                    continue
                score = va.iou(mask, base)
                if unit_id not in worst or score > worst[unit_id][0]:
                    worst[unit_id] = (score, variant, other)
                if score > va.IOU_LIMIT:
                    failures.append(
                        f"silhouette collision: {unit_id} kit {variant} vs {other} (mesh) "
                        f"IoU={score:.3f} (limit {va.IOU_LIMIT:.2f}) -- with this kit {unit_id} "
                        f"reads as {other}; give the part a distinguishing profile rather than "
                        f"moving the limit"
                    )
    return failures, worst


# ---------------------------------------------------------------------------
# The infantry kit (GH-826): a team's skinned kit, packed one node per host
# ---------------------------------------------------------------------------
#
# `pnpm kit:meshes -- --teams` (tools/src/meshes/infantry-kit-pass.ts) packs a
# team's kit into `kit_uniform` / `kit_weapon`: one skinned mesh per role
# primitive it joins at load (`units/infantry-kit.ts`), `_RL_KIT` on each vertex
# naming its part, `extras.rl_kit = {host, parts: [{track, tier, part, figure,
# bone, slot?, side?, name, tris}]}`. Checked from the bytes here (the half a
# render cannot see: every part still RENDERS whatever it names), and rendered
# by `render_mesh_gate.render_infantry_kit` -- the painted maximum and each
# track alone at tier 3 -- then held against every OTHER unit at `IOU_LIMIT`,
# `inf_grenadier` included.
INFANTRY_KIT_HOSTS = ("uniform", "weapon")
INFANTRY_KIT_FIGURE_TRIS = 7200   # the lead, 9 Nov 2026 (GH-746): the v7 set, 7,200 per kitted body worst case (was 2,700, and 1,200)
INFANTRY_KIT_FILE_TRIS = 23200    # the measured Rifle Squad file total (23,177: every tier, superseded ones too) rounded up to 100 (was 8,100)
INFANTRY_KIT_TAG_ATTR = "_RL_KIT"
TEAM_KIT_PREFIX = "teamkit_"


def infantry_kit_teams(path=KIT_CONTRACT_TS):
    """`INFANTRY_KIT_TEAMS` parsed out of the TypeScript contract."""
    return _ts_list(path, "INFANTRY_KIT_TEAMS")


def infantry_kit_variant_names(tracks):
    """What `render_mesh_gate.render_infantry_kit` owes a team whose kit spans
    `tracks`: the painted maximum, then each track alone at tier 3."""
    return [KIT_MAX_VARIANT] + [f"{KIT_TRACK_LETTER.get(t, t)}{KIT_TIERS[-1]}" for t in _ordered_tracks(tracks)]


def drawn_figure_tris(parts):
    """Triangles each figure DRAWS at maximum kit: the highest tier in every
    (track, figure, slot, side), everything with no slot. `drawnFigureTris`
    (infantry-kit-pass.ts) restated."""
    best = {}
    for p in parts:
        if p.get("slot") is not None:
            k = (p["track"], p["figure"], p["slot"], p.get("side"))
            best[k] = max(best.get(k, 0), p["tier"])
    out = {}
    for p in parts:
        if p.get("slot") is not None and p["tier"] != best[(p["track"], p["figure"], p["slot"], p.get("side"))]:
            continue
        out[p["figure"]] = out.get(p["figure"], 0) + p["tris"]
    return out


# ---------------------------------------------------------------------------------------------------------------------
# The glove's contrast (GH-826 step 2). A hand that reads as a hand reads against the sleeve, the vest and the carbine:
# the review found Meshy's claw the sleeve's own colour on one figure and orange on another. The atlas is sampled at
# every hand-bone vertex's UV and at the three things the hand is seen against. Read from the GLB bytes alone.
# ---------------------------------------------------------------------------------------------------------------------

GLOVE_MIN_DE = 15.0
GLOVE_L_BAND = (30.0, 48.0)
GLOVE_MAX_CHROMA = 30.0
#: The sleeve is the forearm vertices within this many metres proximal of the wrist.
GLOVE_SLEEVE_REACH_M = 0.06
#: (Round 4's relaxed glove-to-sleeve floor for the Rifle Squad, GLOVE_SLEEVE_FLOOR_BAKED 10, is retired in round 5: read
#: inside the faces, the dark-brown glove sits 16+ dE from its sleeve on every hand, so the 15 floor holds for every team.)
#: The glove's L* floor and hue band for a BAKED figure, by team (the lead, 9 Nov 2026, GH-746, B1): the Rifle Squad's
#: glove is DARK BROWN, sRGB (70, 48, 32), Lab about (22, 8, 14). Its L* floor is 20 (every other team keeps 30), and its
#: hue (atan2(b*, a*), degrees) must sit in 40-75: round 4's (34, 12, 3) read hue 5 and rendered mauve-pink, and a black
#: glove is held by the floor. Like the sleeve floor, only for a file whose `rl_hands.source` is "meshy".
#: GH-826 unit 1 (13 Nov 2026): the Combat Engineers are the same kind of figure through the same importer, and their gloves
#: are retinted to the SAME dark brown (`RETINT["glove"]`, one target for every skinned team): read L* 21.7-22.6, hue 61,
#: 19.0 dE from the nearest neighbour. The same row, for the same colour; every other team keeps 30.
#: GH-826 unit "Yahalom" (17 Nov 2026): the Yahalom Engineers ARE the Combat Engineers' body and bake (the lead's ruling of
#: 15 Nov: the fallback), retinted by the same row: the same glove, so the same row.
GLOVE_BAKED_TONE = {"inf_squad": {"L_floor": 20.0, "hue": (40.0, 75.0)}, "demo_squad": {"L_floor": 20.0, "hue": (40.0, 75.0)},
                    "yahalom_squad": {"L_floor": 20.0, "hue": (40.0, 75.0)},
                    # the Mortar + Spike uplift (20 Nov 2026): the Rifle Squad's body and glove, so its ruling
                    "mortar_team": {"L_floor": 20.0, "hue": (40.0, 75.0)},
                    # lead, 23 Dec 2026, GH-2955: the Anti-Tank Team's dark gloves are ACCEPTED as built (the Rifle
                    # Squad's saved man, the same dark brown). Its own floor, AT the build's lowest reading and not the
                    # others' 20: the four hands read L* 21.9939 (at_fire R), 22.0279, 22.4461, 22.4733. A ratchet.
                    # Falsified, run: at 22.0 the row is red (at_fire R).
                    "at_team": {"L_floor": 21.99, "hue": (40.0, 75.0)}}
#: B3 (the review of 9 Nov): no glove-coloured sample where the hand weight, interpolated across the face, is under
#: GLOVE_SPILL_HW and which lies more than GLOVE_SPILL_M proximal of the wrist (up the sleeve). Round 4 painted whole cuff triangles by their hand vertices and ran glove-coloured wedges 8-10 cm up the
#: support sleeve; the gate, sampling vertex UVs only, could not see a triangle's inside. Read inside every face with any
#: weight on the hand (FACE_SAMPLE_BARY); a sample is glove-coloured within GLOVE_LIKE_DE of the glove's mean AND nearer
#: it than the sleeve's by GLOVE_LIKE_MARGIN. Measured on round 4's bytes (d31bdc16d): 3-4 such samples per hand, the
#: pink wedges (Lab ~39, 14, 7); a bake midtone (31, 4, 12) sits 10.7 / 10.8 from glove and sleeve and is neither.
GLOVE_SPILL_HW = 0.35
GLOVE_SPILL_M = 0.02
GLOVE_LIKE_DE = 12.0
GLOVE_LIKE_MARGIN = 3.0
GLOVE_SPILL_MAX = 0


def _lab_of_rgb(rgb):
    """CIE L*a*b* (D65) of an sRGB triple in 0-255."""
    c = [v / 255.0 for v in rgb]
    lin = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c]
    x = (0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047
    y = (0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2])
    z = (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883

    def f(t):
        return t ** (1.0 / 3.0) if t > 0.008856 else 7.787 * t + 16.0 / 116.0
    fx, fy, fz = f(x), f(y), f(z)
    return (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))


def _delta_e76(a, b):
    return sum((u - v) ** 2 for u, v in zip(a, b)) ** 0.5


def _lab_of_rgb_arr(rgb):
    """`_lab_of_rgb` over an (n, 3) array of sRGB 0-255."""
    import numpy as np
    c = np.asarray(rgb, float) / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    x = (lin @ np.array([0.4124, 0.3576, 0.1805])) / 0.95047
    y = lin @ np.array([0.2126, 0.7152, 0.0722])
    z = (lin @ np.array([0.0193, 0.1192, 0.9505])) / 1.08883
    f = lambda t: np.where(t > 0.008856, np.cbrt(t), 7.787 * t + 16.0 / 116.0)  # noqa: E731
    fx, fy, fz = f(x), f(y), f(z)
    return np.stack([116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)], 1)


#: The barycentric points every face is sampled at (B3, the review of 9 Nov): the centroid, three toward the corners and
#: three toward the edges' middles, all strictly inside the face. A vertex's own UV lands on the bake's padding as often
#: as inside the face, and a triangle that spans the cuff is never read at its corners alone.
FACE_SAMPLE_BARY = ((1 / 3, 1 / 3, 1 / 3), (0.7, 0.15, 0.15), (0.15, 0.7, 0.15), (0.15, 0.15, 0.7),
                    (0.45, 0.45, 0.1), (0.1, 0.45, 0.45), (0.45, 0.1, 0.45))


def _face_samples(faces, uv, pos):
    """(sample uv (n, 2), sample position (n, 3)) at FACE_SAMPLE_BARY inside each of `faces` (an (m, 3) index array)."""
    import numpy as np
    B = np.array(FACE_SAMPLE_BARY)
    suv = np.einsum("kj,mjc->mkc", B, uv[faces]).reshape(-1, 2)
    spos = np.einsum("kj,mjc->mkc", B, pos[faces]).reshape(-1, 3)
    return suv, spos


def _glb_accessor(js, bin_, index):
    """(numpy array shaped (count, components)) of one accessor, FLOAT / UNSIGNED_* only."""
    import numpy as np
    acc = js["accessors"][index]
    bv = js["bufferViews"][acc["bufferView"]]
    dt = {5126: "<f4", 5125: "<u4", 5123: "<u2", 5121: "u1"}[acc["componentType"]]
    n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc["type"]]
    size = np.dtype(dt).itemsize
    off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = bv.get("byteStride") or size * n
    if stride == size * n:
        return np.frombuffer(bin_, dtype=dt, count=acc["count"] * n, offset=off).reshape(acc["count"], n)
    out = np.zeros((acc["count"], n), dtype=dt)
    for i in range(acc["count"]):
        out[i] = np.frombuffer(bin_, dtype=dt, count=n, offset=off + i * stride)
    return out


def glove_contrast_reading(path, js=None, bin_=None, atlas=None):
    """Per figure and hand side, the glove's Lab mean against the sleeve, the vest and the weapon, from the bytes:
    `{figure_side: {"glove": Lab, "L": .., "C": .., "de": {"sleeve": .., "vest": .., "weapon": ..}}}`, or None for a file
    that carries no `rl_hands`. The atlas is the file's own first image."""
    import io
    import numpy as np
    from PIL import Image
    if js is None:
        js, bin_ = _read_glb_chunks(path)
    scene_extras = (js.get("scenes") or [{}])[0].get("extras") or {}
    if "rl_hands" not in scene_extras:
        return None
    if atlas is None:
        img = js["images"][0]
        bv = js["bufferViews"][img["bufferView"]]
        raw = bin_[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]]
        atlas = np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"))
    ah, aw = atlas.shape[0], atlas.shape[1]

    def texel_lab(uv):
        px = np.clip((uv[:, 0] * aw).astype(int), 0, aw - 1)
        py = np.clip((uv[:, 1] * ah).astype(int), 0, ah - 1)
        rgb = atlas[py, px].astype(float).mean(0)
        return _lab_of_rgb(rgb)

    nodes = js["nodes"]
    reading = {}
    skins = js["skins"]
    per_role = {}
    for n in nodes:
        if "mesh" not in n or "skin" not in n or (n.get("name") or "").startswith(KIT_NODE_PREFIX):
            continue
        skin = skins[n["skin"]]
        joints = [nodes[j].get("name", "") for j in skin["joints"]]
        ibm = _glb_accessor(js, bin_, skin["inverseBindMatrices"]).reshape(-1, 16)
        prim = js["meshes"][n["mesh"]]["primitives"][0]
        attrs = prim["attributes"]
        if "TEXCOORD_0" not in attrs:
            continue
        pos = _glb_accessor(js, bin_, attrs["POSITION"]).astype(float)
        uv = _glb_accessor(js, bin_, attrs["TEXCOORD_0"]).astype(float)
        jj = _glb_accessor(js, bin_, attrs["JOINTS_0"]).astype(int)
        ww = _glb_accessor(js, bin_, attrs["WEIGHTS_0"]).astype(float)
        dom = jj[np.arange(len(jj)), ww.argmax(1)]
        names = np.array([joints[k] for k in dom])
        role = (n.get("extras") or {}).get("rl_role") or js["meshes"][n["mesh"]].get("name") or n.get("name")
        idx = (_glb_accessor(js, bin_, prim["indices"]).reshape(-1, 3).astype(int) if "indices" in prim
               else np.arange(len(pos)).reshape(-1, 3))
        per_role[role] = (pos, uv, names, joints, ibm, idx, jj, ww)
    if "uniform" not in per_role:
        return {}
    pos, uv, names, joints, ibm, idx, jj_u, ww_u = per_role["uniform"]

    def sample_lab(suv):
        px = np.clip((suv[:, 0] * aw).astype(int), 0, aw - 1)
        py = np.clip((suv[:, 1] * ah).astype(int), 0, ah - 1)
        return _lab_of_rgb_arr(atlas[py, px])

    def head(joint):
        m = ibm[joints.index(joint)].reshape(4, 4).T          # glTF is column-major
        return -(m[:3, :3].T @ m[:3, 3])
    figures = sorted({nm[:-len("_hand_L")] for nm in joints if nm.endswith("_hand_L")})
    wpos, wuv, wnames = per_role.get("weapon", (None,) * 8)[:3]
    fpos, fuv, fnames = per_role.get("face", (None,) * 8)[:3]
    for fig in figures:
        for side in ("L", "R"):
            hand_j, fore_j = f"{fig}_hand_{side}", f"{fig}_forearm_{side}"
            gmask = (names == hand_j) | (names == f"{fig}_finger_{side}")
            if not gmask.any():
                continue
            # B3 (round 5): the glove and the sleeve are read INSIDE their faces (FACE_SAMPLE_BARY), not at vertex UVs
            gfaces = idx[gmask[idx].all(1)]
            glove_s = sample_lab(_face_samples(gfaces, uv, pos)[0]) if len(gfaces) else sample_lab(uv[gmask])
            glove = tuple(glove_s.mean(0))
            wrist, elbow = head(hand_j), head(fore_j)
            axis = (wrist - elbow) / np.linalg.norm(wrist - elbow)
            fmask = names == fore_j
            sfaces = idx[fmask[idx].all(1)]
            suv, spos = _face_samples(sfaces, uv, pos)
            st = (spos - wrist) @ axis
            ssel = (st > -GLOVE_SLEEVE_REACH_M) & (st <= 0.0)
            # the spill (B3): every face with any weight on this hand, sampled inside; a sample whose hand weight,
            # interpolated across the face as the importer paints it, is under GLOVE_SPILL_HW is sleeve, and must not
            # read as the glove: within GLOVE_LIKE_DE of the glove AND nearer it than the sleeve by GLOVE_LIKE_MARGIN
            # (a bake midtone halfway between the two is neither)
            hw_ = (ww_u * np.isin(jj_u, [joints.index(j_) for j_ in (hand_j, f"{fig}_finger_{side}") if j_ in joints])).sum(1)
            afaces = idx[(hw_[idx] > 0).any(1)]
            auv, apos = _face_samples(afaces, uv, pos)
            ahw = np.einsum("kj,mj->mk", np.array(FACE_SAMPLE_BARY), hw_[afaces]).reshape(-1)
            # ...and lies up the sleeve, more than GLOVE_SPILL_M proximal of the wrist (a palm vertex the GUN's bone
            # carries has no hand weight, and its fist faces are glove by design)
            far = (ahw < GLOVE_SPILL_HW) & (((apos - wrist) @ axis) < -GLOVE_SPILL_M)
            spill = 0
            if far.any() and ssel.any():
                lab_s = sample_lab(auv[far])
                sleeve_lab = sample_lab(suv[ssel]).mean(0)
                dg = np.linalg.norm(lab_s - np.array(glove), axis=1)
                ds = np.linalg.norm(lab_s - sleeve_lab, axis=1)
                spill = int(((dg < GLOVE_LIKE_DE) & (dg + GLOVE_LIKE_MARGIN < ds)).sum())
            vmask = names == f"{fig}_spine"        # the vest, as the review read it: the spine bone's own surface
            de = {}
            if ssel.any():
                de["sleeve"] = _delta_e76(glove, tuple(sample_lab(suv[ssel]).mean(0)))
            if vmask.any():
                de["vest"] = _delta_e76(glove, texel_lab(uv[vmask]))
            if wpos is not None and (wnames == f"{fig}_weapon").any():
                de["weapon"] = _delta_e76(glove, texel_lab(wuv[wnames == f"{fig}_weapon"]))
            # the skin (the lead, 9 Nov 2026: "dark brown", and a glove that reads as the face's colour reads as a bare hand):
            # the figure's own `face` primitive, where the file has one
            if fpos is not None and (fnames == f"{fig}_head").any():
                de["skin"] = _delta_e76(glove, texel_lab(fuv[fnames == f"{fig}_head"]))
            hue = math.degrees(math.atan2(glove[2], glove[1])) % 360.0
            reading[f"{fig}_{side}"] = {"glove": glove, "L": glove[0], "C": (glove[1] ** 2 + glove[2] ** 2) ** 0.5,
                                        "hue": hue, "spill": spill, "spill_samples": int(far.sum()), "de": de}
    return reading


def glove_contrast_failures(reading, name, sleeve_floor=GLOVE_MIN_DE, tone=None):
    """The gate's rule, on a reading (see `glove_contrast_reading`): every hand differs from each of the sleeve, the
    vest and the weapon by at least GLOVE_MIN_DE (the sleeve by `sleeve_floor`), sits inside the L* band and under the
    chroma ceiling; for a baked figure in GLOVE_BAKED_TONE (`tone`), its L* floor and hue band are that entry's; and no
    glove paint runs up the sleeve (GLOVE_SPILL_*)."""
    failures = []
    for key, r in sorted(reading.items()):
        for what in ("sleeve", "vest", "weapon") + (("skin",) if "skin" in r["de"] else ()):
            floor = sleeve_floor if what == "sleeve" else GLOVE_MIN_DE
            if what not in r["de"]:
                failures.append(f"{name} {key}: no {what} sample to read the glove against")
            elif r["de"][what] < floor:
                failures.append(f"{name} {key}: glove dE76 {r['de'][what]:.1f} against the {what}, under {floor:g}")
        lo = tone["L_floor"] if tone else GLOVE_L_BAND[0]
        if not (lo <= r["L"] <= GLOVE_L_BAND[1]):
            failures.append(f"{name} {key}: glove L* {r['L']:.1f} outside {lo:.0f} to {GLOVE_L_BAND[1]:.0f}")
        if r["C"] > GLOVE_MAX_CHROMA:
            failures.append(f"{name} {key}: glove C* {r['C']:.1f} over {GLOVE_MAX_CHROMA:.0f}")
        if tone and not (tone["hue"][0] <= r["hue"] <= tone["hue"][1]):
            failures.append(f"{name} {key}: glove hue {r['hue']:.0f} deg outside {tone['hue'][0]:.0f} to {tone['hue'][1]:.0f} "
                            f"(dark brown, the lead's 9 Nov ruling)")
        if r.get("spill", 0) > GLOVE_SPILL_MAX:
            failures.append(f"{name} {key}: {r['spill']} glove-coloured samples where the hand weight is under "
                            f"{GLOVE_SPILL_HW:g}, {GLOVE_SPILL_M * 100:g}+ cm up the sleeve (of {r.get('spill_samples', 0)}): "
                            f"glove paint on the sleeve")
    return failures


#: GH-1905: a texel whose sRGB R + G + B is under this is near-black. The darkest authored swatch on a shipped part, the
#: launcher's bore black, is (8, 8, 9) = 25; the inf_grenadier weapon that shipped black read 0 on every vertex.
BLACK_TEXEL_SUM = 6
#: GH-1905: a textured part with this share of its vertices or more on near-black texels drew as a flat black
#: cut-out (inf_grenadier's carbine and launchers, 22 Oct to 30 Nov 2026): its bake was lost, not authored dark.
BLACK_PART_SHARE = 0.90


def black_texel_reading(path, js=None, bin_=None):
    """[(part, vertices, share of them on near-black texels)] for every primitive whose material carries a
    `baseColorTexture`, sampled at each vertex's own UV in THAT material's image (not `images[0]`), with the
    validator's UV convention (no v flip, clipped). A skinned primitive is read whole AND once per weapon bone its
    vertices are dominated by (`<mesh>[k]@<prefix>_weapon`), so each hand weapon of a merged `weapon` mesh is a part. A textured primitive that cannot be read (no TEXCOORD set, Draco)
    reads share None, which the check refuses: nothing here may pass by being skipped."""
    import io
    import numpy as np
    from PIL import Image
    if js is None:
        js, bin_ = _read_glb_chunks(path)
    decoded = {}

    def image(i):
        if i not in decoded:
            bv = js["bufferViews"][js["images"][i]["bufferView"]]
            raw = bin_[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]]
            decoded[i] = np.asarray(Image.open(io.BytesIO(raw)).convert("RGB")).astype(np.int32)
        return decoded[i]
    out = []
    mats = js.get("materials") or []
    nodes = js.get("nodes") or []
    # the joint names of each skinned mesh's skin (its first skinned node's), so a primitive's vertices can be grouped by
    # their WEAPON bone: the importers merge every hand weapon of a team into one `weapon` primitive, and one black
    # weapon of three read as that one part is a third of it, far under the share (GH-1905, the review, 30 Nov)
    skin_names = {}
    for n in nodes:
        if "mesh" in n and "skin" in n and n["mesh"] not in skin_names:
            skin_names[n["mesh"]] = [nodes[j].get("name", "") for j in js["skins"][n["skin"]]["joints"]]
    for mi, mesh in enumerate(js.get("meshes") or []):
        for k, prim in enumerate(mesh.get("primitives") or []):
            if "material" not in prim:
                continue
            tex = (mats[prim["material"]].get("pbrMetallicRoughness") or {}).get("baseColorTexture")
            if tex is None:
                continue
            name = f"{mesh.get('name') or '?'}[{k}]"
            attr = f"TEXCOORD_{tex.get('texCoord', 0)}"
            if attr not in prim["attributes"] or "KHR_draco_mesh_compression" in (prim.get("extensions") or {}):
                out.append((name, 0, None))
                continue
            img = image(js["textures"][tex["index"]]["source"])
            h, w = img.shape[0], img.shape[1]
            uv = _glb_accessor(js, bin_, prim["attributes"][attr]).astype(float)
            px = np.clip((uv[:, 0] * w).astype(int), 0, w - 1)
            py = np.clip((uv[:, 1] * h).astype(int), 0, h - 1)
            black = img[py, px].sum(1) < BLACK_TEXEL_SUM
            groups = [(name, np.ones(len(uv), dtype=bool))]
            attrs = prim["attributes"]
            if mi in skin_names and "JOINTS_0" in attrs and "WEIGHTS_0" in attrs:
                jj = _glb_accessor(js, bin_, attrs["JOINTS_0"]).astype(int)
                ww = _glb_accessor(js, bin_, attrs["WEIGHTS_0"]).astype(float)
                dom = np.array(skin_names[mi], dtype=object)[jj[np.arange(len(jj)), ww.argmax(1)]]
                weapon = np.array([str(d).endswith("_weapon") for d in dom], dtype=bool)
                for bone in sorted({str(d) for d in dom[weapon]}):
                    groups.append((f"{name}@{bone}", dom == bone))
            for gname, mask in groups:
                n = int(mask.sum())
                out.append((gname, n, float(black[mask].mean()) if n else None))
    return out


def check_black_texels(roots):
    """GH-1905: refuse a textured part whose vertices sit on near-black texels (>= BLACK_PART_SHARE of them on
    R + G + B < BLACK_TEXEL_SUM), every GLB under `roots`, recursively. Returns (failures, lines); a run that reads
    no textured part at all is itself a failure."""
    failures, files, parts, worst = [], 0, 0, (0.0, None)
    for root in roots:
        for path in sorted(glob.glob(os.path.join(root, "**", "*.glb"), recursive=True)):
            reading = black_texel_reading(path)
            if not reading:
                continue
            files += 1
            name = os.path.relpath(path, REPO)
            for part, n, share in reading:
                parts += 1
                if share is None:
                    failures.append(f"{name}: textured part {part} could not be read for black texels (no UV set "
                                    f"or Draco): GH-1905's check reads the source GLBs")
                    continue
                if share > worst[0]:
                    worst = (share, f"{name} {part}")
                if share >= BLACK_PART_SHARE:
                    failures.append(f"{name}: part {part} has {share:.0%} of its {n} vertices on near-black texels "
                                    f"(R+G+B < {BLACK_TEXEL_SUM}; refused at {BLACK_PART_SHARE:.0%}): its bake was "
                                    f"lost and it draws as a flat black cut-out (GH-1905)")
    if parts == 0:
        failures.append(f"black texels: no textured part read under {', '.join(roots)} -- the check saw nothing")
    lines = [f"{parts} textured part(s) in {files} GLB(s); worst {worst[0]:.0%} on near-black texels"
             + (f" ({worst[1]})" if worst[1] else "")]
    return failures, lines


def check_glove_contrast(teams_root):
    """Every rigged team GLB that carries `rl_hands` (the hands pass has been through it) holds the glove's contrast.
    Returns (failures, lines). A team the pass has not reached is not read: it has no glove of its own to read."""
    failures, lines = [], []
    for path in sorted(glob.glob(os.path.join(teams_root, "*.glb"))):
        name = os.path.relpath(path, REPO)
        reading = glove_contrast_reading(path)
        if reading is None:
            continue
        if not reading:
            failures.append(f"{name}: carries rl_hands but no hand-bone vertex could be read")
            continue
        team = os.path.splitext(os.path.basename(path))[0]
        floor, tone = GLOVE_MIN_DE, None
        if team in GLOVE_BAKED_TONE:
            js, _bin = _read_glb_chunks(path)
            source = (((js.get("scenes") or [{}])[0].get("extras") or {}).get("rl_hands") or {}).get("source")
            if source != "meshy":
                failures.append(f"{name}: GLOVE_BAKED_TONE relaxes the glove's L* floor for a baked Meshy figure, and this "
                                f"file's rl_hands.source is {source!r}: delete the entry")
            else:
                tone = GLOVE_BAKED_TONE[team]
        failures.extend(glove_contrast_failures(reading, name, floor, tone))
        worst = min(min(r["de"].values()) for r in reading.values() if r["de"])
        lines.append(f"{os.path.basename(path)}: {len(reading)} hand(s), glove L* {min(r['L'] for r in reading.values()):.1f}"
                     f"-{max(r['L'] for r in reading.values()):.1f}, C* {max(r['C'] for r in reading.values()):.1f}, "
                     f"hue {min(r['hue'] for r in reading.values()):.0f}-{max(r['hue'] for r in reading.values()):.0f}, "
                     f"spill {max(r['spill'] for r in reading.values())}, "
                     f"worst dE76 {worst:.1f} (floor {GLOVE_MIN_DE:.0f}" + (f"; L* floor {tone['L_floor']:g}, hue {tone['hue'][0]:g}-{tone['hue'][1]:g}: "
                                                                             f"baked dark brown, the lead's 9 Nov ruling)" if tone else ")"))
    return failures, lines


def check_review_builds(teams_root):
    """No team GLB is a REVIEW build. `tools/units/import_meshy_skinned_team.py` refuses a Meshy body whose gun reads
    outside its length band (0.72 to 0.98 m); `SKINNED_GUN_LEN_REVIEW=<team>` builds it anyway, so the lead can see the
    figure in motion before he rules on it, and stamps the file `extras.rl_skinned.gun_len_review`. Such a file is not
    for shipping: it fails here until the body is re-rolled or the lead's ruling is written into the importer's row.
    Returns failures."""
    failures = []
    for path in sorted(glob.glob(os.path.join(teams_root, "*.glb"))):
        js, _bin = _read_glb_chunks(path)
        review = (((js.get("scenes") or [{}])[0].get("extras") or {}).get("rl_skinned") or {}).get("gun_len_review")
        if review:
            failures.append(f"{os.path.relpath(path, REPO)}: a REVIEW build -- its Meshy gun measures {review.get('length')} m, "
                            f"outside {tuple(review.get('band') or ())}; the importer refuses that length without "
                            f"SKINNED_GUN_LEN_REVIEW, and the lead rules on it before the file ships")
    return failures


def check_infantry_kits(teams_root, units_root, owed):
    """Every team in `owed` (`INFANTRY_KIT_TEAMS`) carries a kit that keeps the
    contract AND owes nothing: a part for every (track, tier) its unit JSON
    declares. Read from the JSON chunk, no Blender. Also: no team outside
    `owed` carries a `kit_*` node (an unregistered kit would never be checked
    against its unit JSON, never rendered, and never counted).

    Returns (failures, lines, tracks_by_team)."""
    failures = []
    lines = []
    tracks_by_team = {}
    for path in sorted(glob.glob(os.path.join(teams_root, "*.glb"))):
        team = os.path.splitext(os.path.basename(path))[0]
        if team in owed:
            continue
        for n in _read_glb_json(path).get("nodes", []):
            if (n.get("name") or "").startswith(KIT_NODE_PREFIX):
                failures.append(f"{os.path.relpath(path, REPO)}: carries kit node {n['name']!r} but {team} is not in "
                                f"INFANTRY_KIT_TEAMS (tools/src/meshes/kit-contract.ts)")
                break
    for team in owed:
        path = os.path.join(teams_root, f"{team}.glb")
        name = os.path.relpath(path, REPO)
        if name.startswith(os.pardir):
            name = path
        if not os.path.isfile(path):
            failures.append(f"{name}: missing -- {team} is in INFANTRY_KIT_TEAMS and owes a kit")
            continue
        upgrades, why = _unit_upgrades(team, units_root)
        if upgrades is None:
            failures.append(f"{name}: {team} is in INFANTRY_KIT_TEAMS but {why}")
            continue
        declared = {(track, tier) for track, spec in upgrades.items()
                    for tier in range(1, len((spec or {}).get("tiers", [])) + 1)}
        if not declared:
            failures.append(f"{name}: {team} is in INFANTRY_KIT_TEAMS but its unit JSON declares no upgrade tier")
            continue
        gltf = _read_glb_json(path)
        nodes = gltf.get("nodes", [])
        meshes = gltf.get("meshes", [])
        live = {n.get("name"): n for n in nodes if "mesh" in n and not (n.get("name") or "").startswith(KIT_NODE_PREFIX)}
        kit_nodes = [n for n in nodes if (n.get("name") or "").startswith(KIT_NODE_PREFIX)]
        if not kit_nodes:
            failures.append(f"{name}: carries no kit at all -- {team} is in INFANTRY_KIT_TEAMS and declares "
                            f"{len(declared)} (track, tier) upgrade(s); run `pnpm kit:meshes -- --teams`")
            continue
        parts = []
        seen_hosts = set()
        for n in kit_nodes:
            nname = n.get("name")
            info = (n.get("extras") or {}).get("rl_kit")
            if not isinstance(info, dict) or not isinstance(info.get("parts"), list) or not info["parts"]:
                failures.append(f"{name}: {nname!r} carries no extras.rl_kit.parts table")
                continue
            host = info.get("host")
            if host not in INFANTRY_KIT_HOSTS or nname != f"{KIT_NODE_PREFIX}{host}":
                failures.append(f"{name}: {nname!r} names host {host!r}; a kit node is `kit_<host>` with host one of "
                                f"{list(INFANTRY_KIT_HOSTS)} (any other role would be +1 draw call)")
                continue
            if host in seen_hosts:
                failures.append(f"{name}: two kit nodes for host {host!r}")
            seen_hosts.add(host)
            h = live.get(host)
            if h is None:
                failures.append(f"{name}: {nname!r} names host {host!r}, which is not a live mesh node of the file")
                continue
            if "mesh" not in n or len(meshes[n["mesh"]].get("primitives", [])) != 1:
                failures.append(f"{name}: {nname!r} must be exactly one primitive, merged into its host's one")
                continue
            kp_ = meshes[n["mesh"]]["primitives"][0]
            hp = meshes[h["mesh"]]["primitives"][0]
            if kp_.get("mode", 4) != 4:
                failures.append(f"{name}: {nname!r} is not TRIANGLES")
            if kp_.get("material") != hp.get("material"):
                failures.append(f"{name}: {nname!r} must use its host's material (+0 draw calls)")
            want = sorted(list(hp["attributes"]) + [INFANTRY_KIT_TAG_ATTR])
            if sorted(kp_["attributes"]) != want:
                failures.append(f"{name}: {nname!r} carries {sorted(kp_['attributes'])}, its host {host!r} "
                                f"{sorted(hp['attributes'])} plus {INFANTRY_KIT_TAG_ATTR}; the merge is a concatenation")
            if (kp_.get("indices") is None) != (hp.get("indices") is None):
                failures.append(f"{name}: {nname!r} and its host {host!r} must both be indexed or neither")
            tag = kp_["attributes"].get(INFANTRY_KIT_TAG_ATTR)
            if tag is not None and gltf["accessors"][tag].get("componentType") != 5121:
                failures.append(f"{name}: {nname!r}'s {INFANTRY_KIT_TAG_ATTR} must be UNSIGNED_BYTE")
            if n.get("skin") != h.get("skin") or n.get("skin") is None:
                failures.append(f"{name}: {nname!r} must share its host's skin (one skeleton, one set of clips)")
            if not _same_trs(n, h):
                failures.append(f"{name}: {nname!r} must share its host's local transform")
            if len(info["parts"]) > 255:
                failures.append(f"{name}: {nname!r} lists {len(info['parts'])} parts; _RL_KIT is one byte")
            tris = _prim_tris(gltf, kp_)
            if tris != sum(int(p.get("tris", 0)) for p in info["parts"]):
                failures.append(f"{name}: {nname!r} has {tris} triangles but its parts table sums to "
                                f"{sum(int(p.get('tris', 0)) for p in info['parts'])}")
            keys = set()
            for p in info["parts"]:
                if p.get("track") not in upgrades:
                    failures.append(f"{name}: part {p.get('name')!r} is on track {p.get('track')!r}, which the unit "
                                    f"JSON does not declare under upgrades ({sorted(upgrades)})")
                if not isinstance(p.get("tier"), int) or isinstance(p.get("tier"), bool) or p["tier"] not in KIT_TIERS:
                    failures.append(f"{name}: part {p.get('name')!r} has tier {p.get('tier')!r}, outside {list(KIT_TIERS)}")
                k = (p.get("track"), p.get("tier"), p.get("part"), p.get("side"), p.get("figure"))
                if k in keys:
                    failures.append(f"{name}: duplicate kit part {k!r}")
                keys.add(k)
                parts.append(p)
        have = {(p.get("track"), p.get("tier")) for p in parts}
        missing = sorted(declared - have)
        if missing:
            failures.append(f"{name}: no kit part for {', '.join(f'{t} {k}' for t, k in missing)} -- the unit JSON "
                            f"declares the tier, so buying it would draw nothing")
        total = sum(int(p.get("tris", 0)) for p in parts)
        if total > INFANTRY_KIT_FILE_TRIS:
            failures.append(f"{name}: kit totals {total:,} triangles, over the {INFANTRY_KIT_FILE_TRIS:,} a team file may carry")
        drawn = drawn_figure_tris([p for p in parts if isinstance(p.get("tier"), int)])
        for fig, count in sorted(drawn.items()):
            if count > INFANTRY_KIT_FIGURE_TRIS:
                failures.append(f"{name}: figure {fig} draws {count} kit triangles at maximum kit, over the "
                                f"{INFANTRY_KIT_FIGURE_TRIS} a figure may")
        tracks_by_team[team] = sorted({p.get("track") for p in parts if p.get("track")})
        lines.append(f"{team}: {len(parts)} part(s), {total:,} tris in the file (limit {INFANTRY_KIT_FILE_TRIS:,}); "
                     f"drawn at max kit per figure {', '.join(f'{f} {n}' for f, n in sorted(drawn.items()))} "
                     f"(limit {INFANTRY_KIT_FIGURE_TRIS}); {len(declared) - len(missing)} of {len(declared)} "
                     f"declared (track, tier) covered")
    return failures, lines, tracks_by_team


def load_team_kit_masks(out_dir, palette_path):
    """`<out>/<team>/teamkit_<variant>_f00_000.png`, quantized and masked as
    the shipped renders are. Each is framed to its own bounds, so `check_framing`
    applies (it also fails an EMPTY render, which would pass every IoU ceiling
    by scoring 0). The painted maximum takes `check_image` unless the team is a
    textured exemption, as its shipped render does.

    Returns (failures, {team: {variant: mask}}, [teams whose maximum skipped
    `check_image`])."""
    failures = []
    masks = {}
    not_palette_checked = []
    targets, _ = qs.load_targets(palette_path)
    allowed, reserved = va.load_palette(palette_path)
    for path in sorted(glob.glob(os.path.join(out_dir, "*", f"{TEAM_KIT_PREFIX}*_f00_000.png"))):
        team = os.path.basename(os.path.dirname(path))
        variant = os.path.basename(path)[len(TEAM_KIT_PREFIX):-len("_f00_000.png")]
        qs.quantize(path, targets, check_only=False)
        for e in va.check_framing(path):
            failures.append(f"{team} infantry kit {variant}: {e}")
        if variant == KIT_MAX_VARIANT:
            if textured_exempt(team):
                not_palette_checked.append(team)
            else:
                for e in va.check_image(path, allowed, reserved):
                    failures.append(f"{team} infantry kit {variant}: {e}")
        masks.setdefault(team, {})[variant] = va.silhouette(path)
    return failures, masks, not_palette_checked


def check_team_kit_census(team_kit_masks, tracks_by_team):
    """Every kitted team produced every render it owes and nothing else did --
    `check_kit_census`' lesson: the framing and collision checks iterate the
    renders that EXIST, so a variant that never rendered is checked zero times."""
    failures = []
    for team in sorted(set(tracks_by_team) | set(team_kit_masks)):
        want = set(infantry_kit_variant_names(tracks_by_team.get(team, []))) if team in tracks_by_team else set()
        got = set(team_kit_masks.get(team, {}))
        if got != want:
            failures.append(f"{team}: infantry kit renders {sorted(got)} but its kit owes {sorted(want)} "
                            f"(missing {sorted(want - got)}, unexpected {sorted(got - want)}) -- see "
                            f"render_mesh_gate.render_infantry_kit")
    return failures


RUNNING_GEAR_CONTRACT_TS = os.path.join(REPO, "tools", "src", "meshes", "running-gear-contract.ts")
RG_WHEEL_ATTR = "_RL_WHEEL"
RG_TRACK_ATTR = "_RL_TRACK"
RG_EXTRAS_KEY = "rl_running_gear"
#: How far outside its declared cut radius a tagged vertex may sit (float32
#: round-off on a metre-scale coordinate, nothing more).
RG_RADIUS_TOL = 1e-4


def _ts_list(path, name):
    """One `export const NAME ... = [...]` string list out of a TypeScript
    file. Raises rather than returning an empty list, `kit_vehicles`' rule."""
    import re
    with open(path) as fh:
        src = fh.read()
    m = re.search(r"export const " + name + r"\b[^=]*=\s*\[(.*?)\]", src, re.S)
    if not m:
        raise SystemExit(f"{path}: no `export const {name} = [...]` to read")
    ids = [a or b for a, b in re.findall(r"'([a-z0-9_]+)'|\"([a-z0-9_]+)\"", m.group(1))]
    if not ids:
        raise SystemExit(f"{path}: {name} parsed as empty")
    return ids


def running_gear_lists(path=RUNNING_GEAR_CONTRACT_TS):
    """(spin, track, steer) vehicle ids, the approved A1/A2/A9 lists."""
    return (_ts_list(path, "RG_SPIN_VEHICLES"), _ts_list(path, "RG_TRACK_VEHICLES"),
            _ts_list(path, "RG_STEER_VEHICLES"))


def check_running_gear(vehicles_root, shipped_root, lists=None):
    """Contract v7 (running gear), from the bytes of both trees.

    The SOURCE (`art/meshes/vehicles/`), read in full:
      * every approved vehicle carries scene `extras.rl_running_gear` (version
        1), with wheels where A1 says it spins, a track on BOTH sides where A2
        says it scrolls, and a steering front axle where A9 says it steers --
        and every OTHER vehicle carries neither the extras nor the attributes
        (no air unit grows wheels by accident);
      * on every live `hull_*` primitive the pair `_RL_WHEEL` (UNSIGNED_BYTE)
        and `_RL_TRACK` (FLOAT) comes together or not at all;
      * every wheel id names a declared wheel, every tagged vertex lies within
        that wheel's `cutRadius` of its axle in side view and on its side, and
        no vertex index is shared by two faces that disagree about their
        wheel -- the split the pass exists to make, without which a turning
        tyre drags its arch round with it;
      * every track vertex lies on the side its coordinate belongs to, inside
        `[0, 2 * loopLength)` (the seam lift adds one loop).
    The DRACO MIRROR (`assets/meshes/vehicles/`), whose geometry this plain
    `python3` cannot decode: the extras survive verbatim and every tagged
    primitive still names both attributes in its `KHR_draco_mesh_compression`
    attribute map. The values are compared face by face in
    `tools/src/meshes/running-gear-shipped.test.ts`, which can decode."""
    failures, summaries = [], []
    spin, track, steer = lists or running_gear_lists()
    approved = set(spin) | set(track)
    for path in sorted(glob.glob(os.path.join(vehicles_root, "*.glb"))):
        vid = os.path.splitext(os.path.basename(path))[0]
        gltf, binary = bf.read_glb(path)
        scene = (gltf.get("scenes") or [{}])[gltf.get("scene", 0)]
        extras = (scene.get("extras") or {}).get(RG_EXTRAS_KEY)
        nodes = gltf.get("nodes", [])
        meshes = gltf.get("meshes", [])
        tagged = []
        for i in scene.get("nodes", []):
            node = nodes[i]
            name = node.get("name", "")
            if not name.startswith("hull_") or "mesh" not in node:
                continue
            for prim in meshes[node["mesh"]]["primitives"]:
                attrs = prim.get("attributes", {})
                has_w, has_t = RG_WHEEL_ATTR in attrs, RG_TRACK_ATTR in attrs
                if has_w != has_t:
                    failures.append(f"running gear: {vid}/{name} carries one of {RG_WHEEL_ATTR}/"
                                    f"{RG_TRACK_ATTR} without the other")
                if has_w and has_t:
                    tagged.append((name, prim))
        if vid not in approved:
            if extras is not None or tagged:
                failures.append(f"running gear: {vid} is not in RG_SPIN_VEHICLES or "
                                f"RG_TRACK_VEHICLES and carries running gear anyway")
            continue
        if not isinstance(extras, dict) or extras.get("version") != 1:
            failures.append(f"running gear: {vid} has no scene extras.{RG_EXTRAS_KEY} (version 1) -- "
                            f"run `pnpm running-gear:meshes -- --id={vid}`")
            continue
        wheels = extras.get("wheels") or []
        tracks = extras.get("tracks") or []
        if vid in spin and not wheels:
            failures.append(f"running gear: {vid} is in RG_SPIN_VEHICLES and declares no wheel")
        if vid not in spin and wheels:
            failures.append(f"running gear: {vid} declares {len(wheels)} wheel(s) and is not in "
                            f"RG_SPIN_VEHICLES (A3/A4: the Lavi's and the D9's road wheels do not spin)")
        if vid in track and sorted(t.get("side") for t in tracks) != ["l", "r"]:
            failures.append(f"running gear: {vid} is in RG_TRACK_VEHICLES and declares tracks "
                            f"{sorted(t.get('side') for t in tracks)}, not both sides")
        if vid not in track and tracks:
            failures.append(f"running gear: {vid} declares a track and is not in RG_TRACK_VEHICLES")
        steered = [w for w in wheels if w.get("steer")]
        if (vid in steer) != bool(steered):
            failures.append(f"running gear: {vid} steers {len(steered)} wheel(s); A9 says "
                            f"{'its front axle steers' if vid in steer else 'none'}")
        if not tagged:
            failures.append(f"running gear: {vid} declares running gear and no hull mesh is tagged")
            continue
        loop_len = {t.get("side"): float(t.get("loopLength", 0)) for t in tracks}
        n_wheel_v = n_track_v = 0
        for name, prim in tagged:
            acc = gltf["accessors"]
            if acc[prim["attributes"][RG_WHEEL_ATTR]]["componentType"] != 5121:
                failures.append(f"running gear: {vid}/{name} {RG_WHEEL_ATTR} is not UNSIGNED_BYTE")
                continue
            if acc[prim["attributes"][RG_TRACK_ATTR]]["componentType"] != 5126:
                failures.append(f"running gear: {vid}/{name} {RG_TRACK_ATTR} is not FLOAT")
                continue
            pos = bf._accessor(gltf, binary, prim["attributes"]["POSITION"])
            wid = bf._accessor(gltf, binary, prim["attributes"][RG_WHEEL_ATTR])[:, 0].astype(int)
            tu = bf._accessor(gltf, binary, prim["attributes"][RG_TRACK_ATTR])[:, 0]
            idx = bf._accessor(gltf, binary, prim["indices"])[:, 0].astype(int)
            if wid.max(initial=0) > len(wheels):
                failures.append(f"running gear: {vid}/{name} names wheel {wid.max()} of {len(wheels)}")
                continue
            for k, w in enumerate(wheels, start=1):
                sel = wid == k
                if not sel.any():
                    continue
                n_wheel_v += int(sel.sum())
                cx, cy, cz = w["centre"]
                d = ((pos[sel, 0] - cx) ** 2 + (pos[sel, 1] - cy) ** 2) ** 0.5
                if d.max() > w["cutRadius"] + RG_RADIUS_TOL:
                    failures.append(f"running gear: {vid}/{name} wheel {k} ({w['side']}{w['index']}) tags a "
                                    f"vertex {d.max():.3f} m from its axle, past its cut radius "
                                    f"{w['cutRadius']:.3f}")
                if ((pos[sel, 2] > 0) != (cz > 0)).any():
                    failures.append(f"running gear: {vid}/{name} wheel {k} tags a vertex on the far side")
            faces = wid[idx].reshape(-1, 3)
            if (faces != faces[:, :1]).any():
                failures.append(f"running gear: {vid}/{name} has a face whose corners disagree about "
                                f"their wheel")
            seen = {}
            for f in range(faces.shape[0]):
                for c in range(3):
                    v = idx[f * 3 + c]
                    if seen.setdefault(v, faces[f, 0]) != faces[f, 0]:
                        failures.append(f"running gear: {vid}/{name} vertex {v} is shared by a "
                                        f"wheel {faces[f, 0]} face and a wheel {seen[v]} face -- "
                                        f"the split is missing")
                        break
                else:
                    continue
                break
            on = tu >= 0
            n_track_v += int(on.sum())
            for side, sign in (("r", 1), ("l", -1)):
                sel = on & (pos[:, 2] * sign > 0)
                if not sel.any():
                    continue
                L = loop_len.get(side, 0.0)
                if L <= 0 or tu[sel].max() >= 2 * L + 1e-3:
                    failures.append(f"running gear: {vid}/{name} track coordinate on side {side} "
                                    f"runs to {tu[sel].max():.3f}, outside [0, 2 x {L:.3f})")
        summaries.append(f"{vid}: {len(wheels)} wheel(s){' (steered)' if steered else ''}, "
                         f"{len(tracks)} track side(s); {n_wheel_v} wheel and {n_track_v} track "
                         f"vertices on {'+'.join(n for n, _ in tagged)}")

        shipped = os.path.join(shipped_root, os.path.basename(path))
        if not os.path.exists(shipped):
            failures.append(f"running gear: {vid} has no Draco mirror at {shipped}")
            continue
        sg = _read_glb_json(shipped)
        sscene = (sg.get("scenes") or [{}])[sg.get("scene", 0)]
        if (sscene.get("extras") or {}).get(RG_EXTRAS_KEY) != extras:
            failures.append(f"running gear: {vid}'s Draco mirror lost or changed extras.{RG_EXTRAS_KEY} "
                            f"-- run `pnpm encode:meshes`")
        snodes = sg.get("nodes", [])
        for name, _prim in tagged:
            hit = [n for n in snodes if n.get("name") == name and "mesh" in n]
            if not hit:
                failures.append(f"running gear: {vid}'s Draco mirror has no {name}")
                continue
            sprim = sg["meshes"][hit[0]["mesh"]]["primitives"][0]
            dattrs = ((sprim.get("extensions") or {}).get("KHR_draco_mesh_compression") or {}).get(
                "attributes", {})
            for a in (RG_WHEEL_ATTR, RG_TRACK_ATTR):
                if a not in sprim.get("attributes", {}) or a not in dattrs:
                    failures.append(f"running gear: {vid}'s Draco mirror {name} does not carry {a} "
                                    f"in its compressed attributes")
    return failures, summaries


def _wreck_subtree(nodes, root_index):
    """Every node index under `root_index`, the root itself excluded. A flat
    list today -- the pass writes one child per live mesh node and no deeper
    -- but walked rather than assumed, because the spec's later structural
    pass "replaces a vehicle's `WRECK_` children with real damaged geometry"
    and that geometry may well arrive nested."""
    out = []
    stack = list(nodes[root_index].get("children", []))
    while stack:
        i = stack.pop()
        out.append(i)
        stack.extend(nodes[i].get("children", []))
    return out


DAMAGE_RECIPES_TS = os.path.join(REPO, "tools", "src", "meshes", "damage-recipes.ts")
DAMAGE_EXTRAS_KEY = "rl_damage"
_GLTF_COMPONENT_BYTES = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
_GLTF_TYPE_SIZE = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def _ts_int(path, name):
    """One `export const NAME = <integer>;` out of a TypeScript file, so the
    damage pass and this gate cannot disagree about the cap. Raises rather
    than defaulting, `_ts_list`'s rule."""
    import re
    with open(path) as fh:
        src = fh.read()
    m = re.search(r"export const " + name + r"\b[^=]*=\s*([0-9_]+)\s*;", src)
    if not m:
        raise SystemExit(f"{path}: no `export const {name} = <integer>;` to read")
    return int(m.group(1).replace("_", ""))


def damage_caps(path=DAMAGE_RECIPES_TS):
    """(Draco cap, raw cap) in bytes, read out of `damage-recipes.ts`."""
    return _ts_int(path, "DAMAGE_CAP_DRACO_BYTES"), _ts_int(path, "DAMAGE_CAP_RAW_BYTES")


def _primitive_bytes(gltf, prim):
    """(bytes, is_draco) one primitive costs in its file: the Draco
    `bufferView` when it is compressed, else every attribute and index
    accessor's own payload. What the DAMAGE cap is measured in."""
    draco = (prim.get("extensions") or {}).get("KHR_draco_mesh_compression")
    if draco is not None:
        return gltf["bufferViews"][draco["bufferView"]]["byteLength"], True
    total = 0
    refs = list(prim.get("attributes", {}).values())
    if "indices" in prim:
        refs.append(prim["indices"])
    for a in refs:
        acc = gltf["accessors"][a]
        total += acc["count"] * _GLTF_COMPONENT_BYTES[acc["componentType"]] * _GLTF_TYPE_SIZE[acc["type"]]
    return total, False


def _attribute_shape(gltf, prim):
    """{semantic: (componentType, type, normalized)} -- what a damaged copy
    must match on its source. Read off the ACCESSORS, which Draco keeps in
    the JSON (it compresses the data, not the declaration)."""
    out = {}
    for sem, a in prim.get("attributes", {}).items():
        acc = gltf["accessors"][a]
        out[sem] = (acc["componentType"], acc["type"], bool(acc.get("normalized", False)))
    return out


def _check_damaged_twin(name, gltf, nodes, node, node_name, live_by_name, wreck_mesh_users, failures):
    """Clause 3's other branch (2026-10-14, the damage pass): a wreck node
    that does NOT share a live mesh is legal only as a DECLARED damaged copy.
    Returns the bytes its mesh costs, for the cap, or 0 when it is refused."""
    dmg = (node.get("extras") or {}).get(DAMAGE_EXTRAS_KEY)
    source = dmg.get("source") if isinstance(dmg, dict) else None
    if not isinstance(source, str) or not source:
        failures.append(
            f"{name}: node {node_name!r} references mesh {node['mesh']}, which no live "
            f"node references, and declares no extras.{DAMAGE_EXTRAS_KEY}.source -- a wreck "
            f"either SHARES its twin's mesh or is a damaged copy that names its source "
            f"(`pnpm damage:meshes`); an undeclared copy is the duplication the contract "
            f"exists to avoid"
        )
        return 0
    if node_name != f"{WRECK_NODE_PREFIX}{source}":
        failures.append(
            f"{name}: node {node_name!r} declares {DAMAGE_EXTRAS_KEY}.source {source!r}, but a "
            f"twin's source is the live node its own name twins ({node_name[len(WRECK_NODE_PREFIX):]!r})"
        )
        return 0
    src_mesh_i = live_by_name.get(source)
    if src_mesh_i is None:
        failures.append(
            f"{name}: node {node_name!r} declares {DAMAGE_EXTRAS_KEY}.source {source!r}, which "
            f"is no live mesh node in this file"
        )
        return 0
    meshes = gltf.get("meshes", [])
    copy, src = meshes[node["mesh"]], meshes[src_mesh_i]
    mesh_dmg = (copy.get("extras") or {}).get(DAMAGE_EXTRAS_KEY)
    if not isinstance(mesh_dmg, dict) or mesh_dmg.get("source") != source:
        failures.append(
            f"{name}: {node_name!r}'s mesh does not itself carry extras.{DAMAGE_EXTRAS_KEY}.source "
            f"= {source!r} -- the pass marks the MESH too, and stripping (wreck or damage pass) "
            f"finds the copy by it; an unmarked copy survives a re-wreck as dead weight"
        )
    if wreck_mesh_users.get(node["mesh"], 0) != 1:
        failures.append(
            f"{name}: {node_name!r}'s damaged mesh is referenced by "
            f"{wreck_mesh_users.get(node['mesh'], 0)} nodes -- a damaged copy belongs to its one twin"
        )
    cp, sp = copy.get("primitives", []), src.get("primitives", [])
    if len(cp) != 1 or len(sp) != 1:
        failures.append(
            f"{name}: {node_name!r} has {len(cp)} primitive(s) over a source of {len(sp)} -- the "
            f"contract is one primitive a part, and one more would be a draw call per wreck"
        )
        return 0
    if cp[0].get("material") != sp[0].get("material"):
        failures.append(
            f"{name}: {node_name!r}'s damaged copy uses material {cp[0].get('material')}, its "
            f"source {source!r} uses {sp[0].get('material')} -- a copy wears its twin's bake"
        )
    got, want = _attribute_shape(gltf, cp[0]), _attribute_shape(gltf, sp[0])
    if got != want:
        failures.append(
            f"{name}: {node_name!r}'s damaged copy has attributes {sorted(got.items())}, its "
            f"source {source!r} has {sorted(want.items())} -- exactly the same set, component "
            f"types and normalisation, so the runtime treats the two alike"
        )
    return _primitive_bytes(gltf, cp[0])


def check_vehicle_wrecks(vehicle_roots, damage_report=None):
    """Every vehicle GLB against the wreck contract, read straight out of the
    raw GLB bytes -- see this module's docstring, "Vehicles are checked a
    FIFTH way", for why no render can see this.

    `vehicle_roots` is a SEQUENCE of directories and the shipped call passes
    two: `art/meshes/vehicles/` (the uncompressed source of record, which
    every other check in this file walks) and `assets/meshes/vehicles/` (the
    Draco mirror `pnpm encode:meshes` writes, which is what a browser
    actually downloads). Until 2026-09-15 only the first was read, and the
    hole that leaves is specific rather than theoretical: the mirror is the
    shipped artefact, no other gate parses its node graph at all, and
    `pnpm encode:meshes -- --check` compares HASHES -- it proves the mirror
    matches the source it was made from, which is silence rather than
    agreement if the encoder ever drops a node, a clip or an extras flag on
    the way through. Draco compresses mesh PRIMITIVES and leaves the node
    graph and the animation accessors alone, so every clause below reads the
    same on both sides, and the two counts are reported separately on the
    passing path so "11 and 11" is visible rather than assumed.

    Six clauses, each of which has a silent failure mode behind it:

      1. A node named `death_root` among the scene's ROOT nodes. Not merely
         somewhere in the file: it is a SIBLING of the live geometry, and one
         that had drifted under a hull would inherit that hull's transform
         twice while still being "present".
      2. Every node under it is named `WRECK_*` and carries
         `extras.rl_wreck = true`. The flag is what the runtime's charring
         reads (spec §4.3); the name is what a human reads in Blender.
      3. Every wreck node's `mesh` index is one a LIVE node also references
         -- the sharing that keeps this whole feature a couple of KB per
         file instead of a second copy of a 3.4 MiB buffer -- OR (since
         2026-10-14, `pnpm damage:meshes`) the node is a DECLARED damaged
         copy: `extras.rl_damage.source` names the live node its own name
         twins, the mesh carries the same mark, it has one primitive with
         its source's material and exactly its source's attribute
         declarations, and no other node uses it. A shared mesh carrying
         the mark is a stale flag and fails too.
      3c. The damaged copies together stay under the per-file cap the lead
         set (64 KiB Draco / 512 KiB raw, read from `damage-recipes.ts`),
         measured in the form each root ships: Draco `bufferView`s in the
         mirror, accessor payloads in the source.
      3b. ONE wreck child per live mesh node, matched BY NAME
         (`WRECK_<live name>`, which is what `wreck-pass.ts` writes). Clause
         3 is a containment test and it passes a death root that is MISSING
         a part -- the pass's own `applyWreckPass` walks every live mesh node
         and any future re-export, filter or hand-edit that drops one leaves
         a wreck with, say, no wheels, and clauses 1-3 have nothing to say
         about it. Added 2026-09-15 after a review falsified the gap: a
         repacked `scout_shachaf` with one `WRECK_` child deleted read
         `checked=1 failures=0`. Matching by name rather than by count alone
         is what lets the failure NAME the missing twin, which is the whole
         difference between "one part is gone" and "which part is gone".
      4. Exactly the two animations `idle` and `wreck`, each keying `scale`
         on exactly the set {every top-level live node} + {death_root}. A
         clip that missed one live node leaves that part of the vehicle
         standing inside its own wreck.
      5. Every sampler is `STEP` with two keyframes, and its output is all
         ones or all zeros the right way round: `idle` shows the live half
         and hides the wreck, `wreck` is the reverse. `death_root` is
         authored at scale 1 in the file, so clause 5 on `idle` is the ONLY
         thing standing between the shipped bytes and a wreck drawn inside
         its own live vehicle.

    `bf.read_glb` and `bf._accessor` are reused, not reimplemented -- the
    same "read, never reimplemented" the module docstring argues for the
    palette and IoU maths. This is the second reader of a GLB's BIN chunk in
    this process and there is no reason for it to be a second parse.

    Returns (failures, counts), `counts` being one `(relative directory,
    n_checked)` pair per root so the caller can name BOTH on the passing
    path. An empty directory is zero iterations, not a failure.
    """
    failures = []
    counts = []
    for vehicles_root in vehicle_roots:
        counts.append((os.path.relpath(vehicles_root, REPO),
                       _check_vehicle_wreck_dir(vehicles_root, failures, damage_report)))
    return failures, counts


def _check_vehicle_wreck_dir(vehicles_root, failures, damage_report=None):
    """One directory's worth of `check_vehicle_wrecks`, appending to
    `failures` and returning how many files were checked. Split out only so
    the loop over the two roots reads as a loop; every clause and every
    message lives here."""
    n_checked = 0
    draco_cap, raw_cap = damage_caps()
    if damage_report is None:
        damage_report = []
    for path in sorted(glob.glob(os.path.join(vehicles_root, "*.glb"))):
        # The RELATIVE path, not the basename: two directories are walked now
        # and `mbt_lavi.glb` alone would not say which of them failed. A root
        # outside the repo (a throwaway copy under a falsification's temp
        # directory) keeps its absolute path rather than a wall of `../`.
        name = os.path.relpath(path, REPO)
        if name.startswith(os.pardir):
            name = path
        gltf, binary = bf.read_glb(path)
        nodes = gltf.get("nodes", [])
        scene = (gltf.get("scenes") or [{}])[gltf.get("scene", 0)]
        roots = list(scene.get("nodes", []))

        death = [i for i in roots if nodes[i].get("name") == DEATH_ROOT_NODE]
        if len(death) != 1:
            failures.append(
                f"{name}: {len(death)} root node(s) named {DEATH_ROOT_NODE!r}, expected exactly "
                f"one -- run `pnpm wreck:meshes`. A re-export that skipped the pass LOADS fine "
                f"and simply has no death state: the vehicle vanishes the frame it dies, which "
                f"is the bug the wreck exists to fix"
            )
            continue
        death = death[0]
        n_checked += 1
        live_roots = [i for i in roots if i != death
                      and not (nodes[i].get("name") or "").startswith(KIT_NODE_PREFIX)]

        wreck_nodes = _wreck_subtree(nodes, death)
        if not wreck_nodes:
            failures.append(
                f"{name}: {DEATH_ROOT_NODE!r} has no children -- an empty death root passes "
                f"every clip check below and draws nothing at all when the vehicle dies"
            )
        wreck_set = set(wreck_nodes)
        # Kit nodes are left out of both sides: a wreck child sharing a kit
        # mesh is a kit part twinned, which the contract forbids.
        kit_set = {i for i, node in enumerate(nodes)
                   if (node.get("name") or "").startswith(KIT_NODE_PREFIX)}
        live_meshes = {
            node["mesh"] for i, node in enumerate(nodes)
            if "mesh" in node and i not in wreck_set and i not in kit_set
        }
        live_by_name = {
            node.get("name"): node["mesh"] for i, node in enumerate(nodes)
            if "mesh" in node and i not in wreck_set and i not in kit_set
        }
        wreck_mesh_users = Counter(node["mesh"] for node in nodes if "mesh" in node)
        damage_bytes = {True: 0, False: 0}
        damaged = []
        for i in wreck_nodes:
            node = nodes[i]
            node_name = node.get("name") or f"<node {i}>"
            if not node_name.startswith(WRECK_NODE_PREFIX):
                failures.append(
                    f"{name}: node {node_name!r} under {DEATH_ROOT_NODE!r} is not named "
                    f"{WRECK_NODE_PREFIX}*"
                )
            if (node.get("extras") or {}).get("rl_wreck") is not True:
                failures.append(
                    f"{name}: node {node_name!r} under {DEATH_ROOT_NODE!r} does not carry "
                    f"extras.rl_wreck = true -- the runtime's charring reads that flag, so this "
                    f"part would draw in its LIVING colours on a burnt-out hull"
                )
            if "mesh" not in node:
                continue  # a grouping empty is legitimate; it just draws nothing
            if node["mesh"] in live_meshes:
                if DAMAGE_EXTRAS_KEY in (node.get("extras") or {}):
                    failures.append(
                        f"{name}: node {node_name!r} declares extras.{DAMAGE_EXTRAS_KEY} but "
                        f"SHARES a live mesh -- a stale flag; `stripDamage` removes both together"
                    )
                continue
            cost = _check_damaged_twin(name, gltf, nodes, node, node_name, live_by_name,
                                       wreck_mesh_users, failures)
            if cost:
                damage_bytes[cost[1]] += cost[0]
                damaged.append(node_name)

        # Clause 3c, the cap (the lead's ruling, 2026-10-14): what the
        # damaged copies add, measured in the form this root ships them.
        for is_draco, total in damage_bytes.items():
            cap = draco_cap if is_draco else raw_cap
            if total > cap:
                failures.append(
                    f"{name}: the damaged wreck copies ({', '.join(sorted(damaged))}) cost "
                    f"{total:,} {'Draco' if is_draco else 'raw'} bytes against a cap of {cap:,} "
                    f"(DAMAGE_CAP_{'DRACO' if is_draco else 'RAW'}_BYTES, damage-recipes.ts) -- "
                    f"cut fewer meshes, or simplify the damaged copy to the budget"
                )
        if damaged:
            damage_report.append((name, sorted(damaged), dict(damage_bytes)))

        # Clause 3b. The loop above is a CONTAINMENT test -- every wreck node
        # it sees must point at a shared mesh -- and a death root that is
        # missing a child has nothing for it to look at, so it says nothing.
        # The pass writes `WRECK_<live node name>` for every live mesh node,
        # so the two sets are comparable by name and a difference names the
        # part rather than only counting it.
        # MULTISETS, not sets, and the difference is a real hole rather than
        # a nicety: compared as sets, `len(got) != len(want)` could never
        # fire once `got != want` had been checked, so a death root carrying
        # `WRECK_hull_hull` TWICE and `WRECK_hull_metal` not at all was the
        # one shape this clause could not see -- the names present are equal
        # as sets and the counts are equal too. `Counter` makes the duplicate
        # expressible, and the subtraction still names the part.
        want_twins = Counter(
            f"{WRECK_NODE_PREFIX}{node.get('name')}" for i, node in enumerate(nodes)
            if "mesh" in node and i not in wreck_set and i not in kit_set
        )
        got_twins = Counter(
            nodes[i].get("name") for i in wreck_nodes if "mesh" in nodes[i]
        )
        if got_twins != want_twins:
            missing = sorted((want_twins - got_twins).elements())
            extra = sorted((got_twins - want_twins).elements())
            failures.append(
                f"{name}: {DEATH_ROOT_NODE!r} carries {sum(got_twins.values())} mesh-bearing "
                f"child(ren) for {sum(want_twins.values())} live mesh node(s); missing "
                f"{missing}, unexpected {extra} -- one {WRECK_NODE_PREFIX}* twin per live mesh "
                f"node, exactly once each, and a wreck short of one is a vehicle that dies "
                f"leaving that part standing"
            )

        animations = gltf.get("animations", [])
        got_clips = sorted(a.get("name") for a in animations)
        if got_clips != sorted(WRECK_CLIP_NAMES):
            failures.append(
                f"{name}: animations are {got_clips}, expected exactly {sorted(WRECK_CLIP_NAMES)}"
            )
        want_targets = set(live_roots) | {death}
        for anim in animations:
            clip = anim.get("name")
            if clip not in WRECK_CLIP_NAMES:
                continue  # already reported by the set comparison above
            samplers = anim.get("samplers", [])
            got_targets = []
            for channel in anim.get("channels", []):
                target = channel.get("target") or {}
                node_i = target.get("node")
                got_targets.append(node_i)
                node_name = nodes[node_i].get("name") if node_i is not None else "<none>"
                if target.get("path") != "scale":
                    failures.append(
                        f"{name}: clip {clip!r} keys {target.get('path')!r} on {node_name!r} -- "
                        f"the contract is scale, and only scale"
                    )
                    continue
                sampler = samplers[channel["sampler"]]
                if sampler.get("interpolation") != "STEP":
                    failures.append(
                        f"{name}: clip {clip!r}'s sampler for {node_name!r} interpolates "
                        f"{sampler.get('interpolation')!r}, not STEP -- a LINEAR ramp between "
                        f"1 and 0 makes the swap a half-second dissolve instead of a swap"
                    )
                times = bf._accessor(gltf, binary, sampler["input"])  # noqa: SLF001 -- see the docstring.
                values = bf._accessor(gltf, binary, sampler["output"])  # noqa: SLF001
                if len(times) != 2 or values.shape != (2, 3):
                    failures.append(
                        f"{name}: clip {clip!r}'s sampler for {node_name!r} has {len(times)} "
                        f"keyframe(s) of {values.shape[1] if values.ndim > 1 else '?'} "
                        f"component(s), expected 2 x VEC3"
                    )
                    continue
                # `idle` shows the live half, `wreck` shows the death root.
                shown = (node_i != death) == (clip == "idle")
                want = 1.0 if shown else 0.0
                if not (values == want).all():
                    failures.append(
                        f"{name}: clip {clip!r} scales {node_name!r} to "
                        f"{values.tolist()}, expected every component {want} -- "
                        f"{DEATH_ROOT_NODE!r} is authored at scale 1 in the file, so `idle`'s "
                        f"zero is the only thing that keeps the wreck out of the live frame"
                    )
            if set(got_targets) != want_targets or len(got_targets) != len(want_targets):
                missing = sorted(nodes[i].get("name") for i in want_targets - set(got_targets))
                extra = sorted(
                    (nodes[i].get("name") if i is not None else "<none>")
                    for i in set(got_targets) - want_targets
                )
                failures.append(
                    f"{name}: clip {clip!r} keys {len(got_targets)} channel(s) over "
                    f"{len(set(got_targets))} node(s); missing {missing}, unexpected {extra} -- "
                    f"every top-level live node plus {DEATH_ROOT_NODE!r}, exactly once each"
                )
    return n_checked


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--palette", default=os.path.join(REPO, "data", "palette.json"))
    ap.add_argument("--blender", default="")
    ap.add_argument("--out", default="", help="keep renders here instead of a throwaway temp dir")
    ap.add_argument(
        "--vehicles-dir", default="",
        help="stand this directory in for art/meshes/vehicles/ (renders, kit, wreck census and "
             "wreck bytes) -- the falsification hook: point it at mutated scratch COPIES",
    )
    ap.add_argument(
        "--teams-dir", default="",
        help="stand this directory in for art/meshes/ in the infantry kit's byte checks only "
             "(the renders still read art/meshes) -- the falsification hook",
    )
    args = ap.parse_args()
    vehicles_dir = (os.path.abspath(args.vehicles_dir) if args.vehicles_dir
                    else os.path.join(REPO, "art", "meshes", "vehicles"))
    if not os.path.isdir(vehicles_dir):
        print(f"MESH GATE FAILED -- --vehicles-dir {vehicles_dir} is not a directory")
        return 1

    blender_bin = find_blender(args.blender)
    if not blender_bin:
        print(
            "MESH GATE FAILED -- no Blender binary found. Set BLENDER_BIN or pass "
            "--blender; tried: " + ", ".join(c for c in DEFAULT_BLENDER_CANDIDATES if c)
        )
        return 1

    keep = bool(args.out)
    out_dir = args.out or tempfile.mkdtemp(prefix="rl-mesh-gate-")
    try:
        proc, ok, warn, fail, _sheets = render_meshes(
            blender_bin, out_dir, vehicles_dir if args.vehicles_dir else None)
        for line in warn:
            print(f"  [warn] {line}")
        for line in fail:
            print(f"  [render failed] {line}")
        if not ok and not fail:
            print("MESH GATE FAILED -- Blender produced no MESH_GATE_OK/FAIL lines at all.")
            print("--- blender stdout (tail) ---")
            print("\n".join(proc.stdout.splitlines()[-40:]))
            print("--- blender stderr (tail) ---")
            print("\n".join(proc.stderr.splitlines()[-40:]))
            return 1

        failures = [f"render: {u}" for u in fail]

        image_failures, mesh_masks, textured, wreck_masks = load_mesh_masks(out_dir, args.palette)
        failures.extend(image_failures)

        failures.extend(check_collisions(mesh_masks))
        with open(MESH_CATALOGUE_TS, encoding="utf-8") as fh:
            failures.extend(check_lod_twins(mesh_masks, fh.read()))

        # The wreck's own two checks, on the SECOND render every vehicle now
        # produces. Both use the masks above, so they cost no extra Blender
        # work beyond that render: a floor under how far the wreck moved from
        # its own live pose, and the existing 0.88 ceiling against every
        # other unit on the roster.
        # Before either wreck check, because both of them iterate the renders
        # that EXIST and neither can notice one that does not.
        failures.extend(check_wreck_census(wreck_masks, vehicles_dir))
        failures.extend(check_wreck_distinct(mesh_masks, wreck_masks))
        failures.extend(check_wreck_collisions(wreck_masks, mesh_masks))

        # The kit (plan 3, Task 6): from the bytes first, then the renders --
        # the census before the two render checks, for the wreck census's
        # reason. One line per kitted vehicle on BOTH paths, so a red run
        # still says what the kit was.
        kit_failures, kit_summaries, kit_tracks = check_vehicle_kits(
            vehicles_dir, os.path.join(REPO, "data", "units"))
        failures.extend(kit_failures)
        owed_failures, owed_lines = check_kit_owed(
            vehicles_dir, os.path.join(REPO, "data", "units"), kit_vehicles())
        failures.extend(owed_failures)
        kit_render_failures, kit_masks, textured_kit = load_kit_masks(out_dir, args.palette)
        failures.extend(kit_render_failures)
        failures.extend(check_kit_census(kit_masks, kit_tracks))
        kit_collisions, kit_worst = check_kit_collisions(kit_masks, mesh_masks)
        failures.extend(kit_collisions)
        print(f"  kit: {len(owed_lines)} of {len(kit_vehicles())} KIT_VEHICLES carry a node for "
              f"every declared (track, tier) --")
        for line in owed_lines:
            print(f"    {line}")
        if kit_summaries:
            print(f"  kit: {len(kit_summaries)} kitted vehicle(s), from the GLB bytes --")
            for line in kit_summaries:
                print(f"    {line}")
            print(f"  kit: {sum(len(v) for v in kit_masks.values())} kitted render(s), each "
                  f"framed to its own bounds; worst IoU per vehicle against every other unit "
                  f"(limit {va.IOU_LIMIT:.2f}; own base excluded) --")
            for unit_id, (score, variant, other) in sorted(kit_worst.items()):
                base = max((va.iou(mesh_masks[unit_id], m), o) for o, m in mesh_masks.items()
                           if o != unit_id) if unit_id in mesh_masks else (0.0, "?")
                print(f"    {unit_id}: shipped {base[1]} {base[0]:.3f} -> "
                      f"{variant} vs {other} {score:.3f}")

        # The infantry kit (GH-826): from the bytes, then the renders, census first.
        teams_root = os.path.abspath(args.teams_dir) if args.teams_dir else os.path.join(REPO, "art", "meshes")
        team_kit_failures, team_kit_lines, team_kit_tracks = check_infantry_kits(
            teams_root, os.path.join(REPO, "data", "units"), infantry_kit_teams())
        failures.extend(team_kit_failures)
        team_render_failures, team_kit_masks, textured_team_kit = load_team_kit_masks(out_dir, args.palette)
        failures.extend(team_render_failures)
        failures.extend(check_team_kit_census(team_kit_masks, team_kit_tracks))
        team_kit_collisions, team_kit_worst = check_kit_collisions(team_kit_masks, mesh_masks)
        failures.extend(team_kit_collisions)
        print(f"  infantry kit: {len(team_kit_lines)} of {len(infantry_kit_teams())} INFANTRY_KIT_TEAMS, "
              f"from the GLB bytes --")
        for line in team_kit_lines:
            print(f"    {line}")
        if team_kit_masks:
            print(f"  infantry kit: {sum(len(v) for v in team_kit_masks.values())} kitted render(s), each framed "
                  f"to its own bounds; worst IoU per team against every other unit "
                  f"(limit {va.IOU_LIMIT:.2f}; own base excluded) --")
            for unit_id, (score, variant, other) in sorted(team_kit_worst.items()):
                base = max((va.iou(mesh_masks[unit_id], m), o) for o, m in mesh_masks.items()
                           if o != unit_id) if unit_id in mesh_masks else (0.0, "?")
                print(f"    {unit_id}: shipped {base[1]} {base[0]:.3f} -> {variant} vs {other} {score:.3f}")

        failures.extend(check_review_builds(teams_root))
        glove_failures, glove_lines = check_glove_contrast(teams_root)
        failures.extend(glove_failures)
        print(f"  glove contrast: {len(glove_lines)} team(s) carrying rl_hands, from the GLB bytes --")
        for line in glove_lines:
            print(f"    {line}")
        black_failures, black_lines = check_black_texels(
            [os.path.join(REPO, "art", "meshes"), os.path.join(REPO, "art", "parts")])
        failures.extend(black_failures)
        print(f"  black texels (GH-1905): {black_lines[0]}")

        decor_root = os.path.join(REPO, "art", "meshes", "decor")
        decor_failures, textured_decor = check_decor_meshes(decor_root)
        failures.extend(decor_failures)

        props_root = os.path.join(REPO, "art", "meshes", "props")
        prop_failures = check_prop_meshes(props_root)
        failures.extend(prop_failures)
        sheet_failures, sheet_row = check_prop_sheet(props_root, os.path.join(REPO, "assets", "meshes", "props"))
        failures.extend(sheet_failures)
        if sheet_row:
            print(f"  prop sheet (GH-2648): {sheet_row[0]}x{sheet_row[1]}, {sheet_row[2]:.2f} MiB "
                  f"(ceiling {TEXTURE_BUDGET['prop'][0]:g})")

        campaign_root = os.path.join(REPO, "art", "meshes", "campaign")
        campaign_failures, textured_campaign = check_campaign_meshes(
            campaign_root, os.path.join(REPO, "data", "campaign", "world.json"))
        failures.extend(campaign_failures)

        # A FOURTH way of checking, and like decor's it runs against the raw
        # GLB bytes rather than against a render this gate made: the rendered
        # PNG is one locked pose and says nothing about which of a building's
        # four elevations the fixed dimetric camera can see. See
        # tools/building_facing.py's own docstring for what it measures.
        backdrop_root = os.path.join(REPO, "art", "meshes", "backdrop")
        backdrop_failures, textured_backdrop = check_backdrop_meshes(backdrop_root)
        failures.extend(backdrop_failures)

        buildings_root = os.path.join(REPO, "art", "meshes", "buildings")
        facing_failures, facing_notes = bf.check_building_facing(buildings_root)
        failures.extend(facing_failures)

        # A FIFTH way, raw bytes again, and the one whose defect is INVISIBLE
        # to every render above by construction: `render_mesh_gate.py` hides
        # `death_root` for the live pose, so a vehicle that lost its wreck
        # photographs identically to one that has it. See this module's
        # docstring, "Vehicles are checked a FIFTH way".
        # BOTH trees: the uncompressed source of record and the Draco mirror
        # a browser actually downloads. See `check_vehicle_wrecks`' docstring
        # for why `pnpm encode:meshes -- --check` is not a substitute.
        # A SIXTH way, raw bytes (contract v7, the running gear): the tags the
        # renderer spins and scrolls, in both trees. No render can see them --
        # every frame this gate makes is a parked pose.
        rg_failures, rg_lines = check_running_gear(
            vehicles_dir, os.path.join(REPO, "assets", "meshes", "vehicles"))
        failures.extend(rg_failures)
        print(f"  running gear: {len(rg_lines)} vehicle(s), from the GLB bytes --")
        for line in rg_lines:
            print(f"    {line}")

        # L3 (GH-943): the texture budget per class, the team mark, and the roster census.
        meshes_root = os.path.join(REPO, "art", "meshes")
        tex_failures, tex_rows = check_texture_budget(
            texture_class_roots(meshes_root, vehicles_dir if args.vehicles_dir else None))
        failures.extend(tex_failures)
        print("  texture budget (logical MiB per GLB, from image headers; a ratchet at today's maxima) --")
        for cls in sorted(TEXTURE_BUDGET):
            mine = [r for r in tex_rows if r[0] == cls]
            if mine:
                top = max(mine, key=lambda r: r[2])
                print(f"    {cls}: heaviest {top[1]} {top[2]:.1f} MiB (ceiling {TEXTURE_BUDGET[cls][0]:g}), "
                      f"widest image {max(r[3] for r in mine)} px (limit {TEXTURE_BUDGET[cls][1]})")
        profile_failures, n_images = check_image_profiles(
            (meshes_root, os.path.join(REPO, "assets", "meshes")))
        failures.extend(profile_failures)
        print(f"  colour profiles (GH-3007): {n_images} embedded image(s) read in both trees, {len(profile_failures)} refused")
        mark_failures, mark_lines = check_team_marks(vehicles_dir)
        failures.extend(mark_failures)
        print(f"  team mark: {len(mark_lines)} vehicle(s) carry one --")
        for line in mark_lines:
            print(f"    {line}")
        ins_failures, ins_lines = check_insignia_frames(vehicles_dir)
        failures.extend(ins_failures)
        print(f"  insignia (GH-1096): {len(ins_lines)} vehicle(s) carry a frame --")
        for line in ins_lines:
            print(f"    {line}")
        census, _cost = texture_census(meshes_root, os.path.join(REPO, "data", "missions"),
                                       vehicles_dir if args.vehicles_dir else None)
        if census:
            print(f"  roster census (REPORT ONLY; `pnpm perf:memory` is the gate; whole-mission ceiling "
                  f"{MISSION_MEMORY_CEILING_MIB:g} MiB) -- unit textures of the five heaviest rosters:")
            for total, mission, ids in census[:5]:
                print(f"    {mission}: {total:.1f} MiB over {len(ids)} mesh type(s)")

        damage_report = []
        wreck_failures, wreck_counts = check_vehicle_wrecks((
            vehicles_dir,
            os.path.join(REPO, "assets", "meshes", "vehicles"),
        ), damage_report)
        failures.extend(wreck_failures)
        # The damage pass's copies, one line per file per root, on BOTH paths:
        # a cap that only speaks when exceeded reads the same as one that
        # never ran.
        draco_cap, raw_cap = damage_caps()
        print(f"  wreck damage: {len(damage_report)} file(s) carry damaged wreck copies "
              f"(cap {draco_cap:,} Draco / {raw_cap:,} raw bytes) --")
        for dname, parts, costs in damage_report:
            spent = ", ".join(
                f"{v:,} {'Draco' if k else 'raw'} ({100 * v / (draco_cap if k else raw_cap):.0f}%)"
                for k, v in sorted(costs.items()) if v)
            print(f"    {dname}: {', '.join(parts)} -- {spent}")

        if failures:
            print(f"\nMESH GATE FAILED -- {len(failures)} issue(s):\n")
            for f in failures:
                print(f"  - {f}")
            return 1

        n_decor = len(glob.glob(os.path.join(decor_root, "*.glb")))
        n_props = len(glob.glob(os.path.join(props_root, "*.glb")))
        n_campaign = len(glob.glob(os.path.join(campaign_root, "*.glb")))
        n_backdrop = len(glob.glob(os.path.join(backdrop_root, "*.glb")))
        print(f"mesh gate passed: {len(mesh_masks)} mesh unit(s) rendered and checked "
              f"against each other; {n_decor} decor mesh(es), "
              f"{n_props} prop mesh(es), {n_campaign} campaign world(s) and {n_backdrop} backdrop kit(s) checked "
              f"against the mesh contract directly")
        # The drawn ground's palette exemption, said on the passing path of a
        # palette gate -- `validate_assets.py` printed it until its sprite gate
        # was retired (WP-A3.3); `terrain/surface.test.ts` pins its text.
        for line in va.TERRAIN_PALETTE_EXEMPTION:
            print(f"  {line}")
        if textured:
            # Deliberately loud, and deliberately on the PASSING path: the
            # thing worth catching is a future reader assuming these are
            # palette-checked because the gate went green. See
            # TEXTURED_MESH_EXEMPT.
            print(f"  NOT palette-checked -- {len(textured)} textured mesh(es) ship their own "
                  f"baked material by the project lead's instruction: {', '.join(sorted(textured))}")
            print("  (silhouette IoU still applied to them; see TEXTURED_MESH_EXEMPT)")
        if textured_kit:
            # The kit's own line, for the building line's reason: the painted
            # maximum-kit render skips `check_image` exactly as its shipped
            # render does, and a green gate must not read as "the kit's
            # colours were checked". They are the host's own bake texels,
            # pinned by the kit exporter; nothing here looks at them.
            print(f"  NOT palette-checked -- {len(textured_kit)} kitted vehicle(s)' maximum-kit "
                  f"render(s) ship their host's baked material: {', '.join(sorted(textured_kit))}")
            print("  (every kit variant is still framing- and silhouette-IoU-checked; see "
                  "load_kit_masks)")
        if textured_team_kit:
            print(f"  NOT palette-checked -- {len(textured_team_kit)} kitted team(s)' maximum-kit render(s) ship "
                  f"the team's baked material: {', '.join(sorted(textured_team_kit))}")
            print("  (every infantry kit variant is still framing- and silhouette-IoU-checked)")
        if textured_decor:
            # Same reasoning as the building line above, and deliberately on
            # the PASSING path: the thing worth catching is a reader assuming
            # every decor GLB is palette-clean because the gate went green.
            # Decor is never rendered by this gate at all, so these are not
            # silhouette-checked either -- say so rather than let the
            # building line's "silhouette IoU still applies" be read across.
            print(f"  NOT palette-checked -- {len(textured_decor)} textured decor mesh(es) ship "
                  f"their own baked material: {', '.join(sorted(textured_decor))}")
            print("  (decor is contract-checked from the GLB bytes, never rendered, so no "
                  "silhouette IoU applies to it either; see TEXTURED_DECOR_EXEMPT)")
        if textured_campaign:
            # Third of the same kind of line, and on the PASSING path for the
            # same reason. This one carries an extra clause the other two do
            # not: a campaign world could not be palette-checked even if
            # somebody wanted to, because its subject is biome and the ramp
            # is indexed by normal. Saying only "not palette-checked" would
            # read as a gap somebody could close.
            print(f"  NOT palette-checked -- {len(textured_campaign)} campaign world(s) ship "
                  f"their own baked material: {', '.join(sorted(textured_campaign))}")
            print("  (a campaign world's subject is BIOME, which is colour at a constant "
                  "normal, and the palette ramp is indexed BY normal -- there is no palette "
                  "check to apply here, not merely one that was skipped. It is never "
                  "rendered by this gate, so no silhouette IoU applies either; its region "
                  "and town nodes ARE checked against data/campaign/world.json. See "
                  "TEXTURED_CAMPAIGN_EXEMPT)")
        if textured_backdrop:
            # Fourth of the same kind of line, on the PASSING path for the same
            # reason: a green tick must not read as "the valley's colours were
            # checked". The atlas is baked from palette keys by tools/backdrop/,
            # and nothing here looks at its texels.
            print(f"  NOT palette-checked -- {len(textured_backdrop)} backdrop kit(s) ship their own "
                  f"baked atlas: {', '.join(sorted(textured_backdrop))}")
            print("  (a landform's subject is colour at a constant normal -- scree streaks down one "
                  "scrub face -- which the normal-indexed palette ramp cannot say. It is never "
                  "rendered by this gate, so no silhouette IoU applies; its atlas size, piece list "
                  "and triangle caps ARE checked from the GLB bytes. See TEXTURED_BACKDROP_EXEMPT)")
        if any(n for _, n in wreck_counts):
            # On the PASSING path, and the last clause is the point: a green
            # tick here must not read as "the wreck looks right". The SHAPE
            # is judged -- it has to differ from the live pose by
            # WRECK_MIN_DISTINCT and must not collide with any other unit --
            # but the COLOUR is not, and cannot be: charring is a runtime
            # treatment of anything marked `rl_wreck` (spec 4.3), the wreck
            # children carry their live twins' `rl_role`, and this gate
            # repaints from the palette tables before rendering. So it is
            # measuring a stand-in for the colour, exactly as it does for a
            # textured building, and says so rather than letting the two
            # checks below be read as covering it.
            print("  vehicle wrecks: "
                  + ", ".join(f"{n} GLB(s) in {root}" for root, n in wreck_counts)
                  + " carry the death_root contract")
            print(f"  {len(wreck_masks)} wreck(s) rendered alone through the live camera and "
                  f"judged two ways: distinct from their own live silhouette (IoU <= "
                  f"{1.0 - WRECK_MIN_DISTINCT:.3f}) and colliding with no other unit (IoU <= "
                  f"{va.IOU_LIMIT:.2f})")
            print("  (the wreck's CHARRING is a runtime material treatment and is NOT "
                  "gate-checked -- the gate repaints every vehicle from the palette tables, so "
                  "it is judging the wreck's shape against a stand-in for its colour)")
        if facing_notes:
            # Deliberately loud, and deliberately on the PASSING path, for the
            # same reason as the line above: a green tick must not read as
            # "every building's facing is guaranteed". Half of these are
            # buildings with no facade to get wrong; the other half are ones
            # this gate cannot see a facade on at all.
            print(f"  facing: {len(facing_notes)} building mesh(es) NOT facing-checked or with "
                  f"no front to get wrong --")
            for note in facing_notes:
                print(f"    {note}")
        return 0
    finally:
        if not keep:
            shutil.rmtree(out_dir, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
