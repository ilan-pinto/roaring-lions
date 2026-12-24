#!/usr/bin/env python3
"""
Roaring Lions -- Phase G headless mesh render, for the CI mesh art gate.

Renders every mesh unit under `art/meshes/` at the locked dimetric angle so
`validate_mesh_assets.py` can run the same palette/silhouette checks
`validate_assets.py` already runs on sprites -- see that script's own
docstring for what it checks and why.

Usage (headless):
    blender -b -P tools/render_mesh_gate.py -- --out <dir> [--vehicles-dir <dir>] [glb paths...]

`--vehicles-dir` stands a directory in for `art/meshes/vehicles/` -- for a
falsification run on scratch COPIES of the vehicle GLBs; see `VEHICLES_DIR`.

## Kitted vehicles (plan 3, GH-238)

A vehicle GLB carrying `kit_*` nodes gets, beside its shipped (kit-hidden)
render and its wreck, one painted maximum-kit render and the twelve mask
variants the spec measured (each track alone at tiers 1-3, then every track
at L1-L3; nine for a two-track vehicle), each framed to its own bounds. See
`render_vehicle_kit`; `validate_mesh_assets.py` judges them.

With no glb paths, every `art/meshes/**/*.glb` is discovered and rendered --
deliberately, since other streams are actively adding new team and vehicle
GLBs under `art/meshes/` and this gate must see them without an edit here.

## What is rendered, and why it needs materials at all

The mesh unit contract (`docs/superpowers/specs/2026-08-28-mesh-unit-contract.md`)
is explicit that a shipped GLB carries **zero materials** -- colour is applied
at runtime from `data/palette.json`, keyed by each part's `rl_role` (or
`rl_role`/`rl_part` for a vehicle). Importing the bare GLB and rendering it
would produce Blender's default grey material on every part, which is neither
on-palette nor informative. So this script re-derives the SAME role -> colour
mapping the runtime uses, and colours the parts before rendering -- not to
byte-reproduce three.js's real-time toon-ramp shader (that guarantee is
structural and tested elsewhere: `palette-material.ts`'s ramp lookup can only
ever emit a palette entry, and `mesh-material.test.ts` covers it under
skinning), but so the rendered silhouette and its on-palette-ness are
meaningful to check at all.

`art/meshes/` ships seven different kinds of mesh, told apart by which
subdirectory they live in (`art/meshes/vehicles/`, `art/meshes/buildings/`,
`art/meshes/vfx/`, `art/meshes/decor/`, `art/meshes/props/`,
`art/meshes/campaign/`, everything else is an infantry team) -- discovered
from the path, not from a hardcoded per-file list, because other streams are
actively adding new GLBs under all seven and this script must see them
without an edit here. Each of the first three kinds has its own closed
`rl_role` vocabulary and its own role->colour table:

  * **Infantry teams** reuse `tools/render_team.py`'s `ROLE_PALETTE` /
    `BODY_PALETTE` / `SHARED_PALETTE` directly, by importing that module and
    calling its own `apply_materials` -- not copied, so there is exactly one
    table to keep in sync with the sprite pipeline a mesh is compared
    against.
  * **Vehicles** (`hull`, `plate`, `rubber`, `metal`, `glass`, `recess`) get
    a PER-VEHICLE table, because the sprite pipeline itself tunes vehicle
    tones per unit (`render_eitan.py`'s olive.0 hull is not `render_d9.py`'s
    olive.1). `VEHICLE_ROLE_PALETTES` below is hand-copied from both of
    those modules' own `ROLE_PALETTE` dicts, keyed by unit id, with a generic
    fallback for a vehicle mesh neither one covers yet.
  * **Buildings** (`wall`, `roof`, `trim`, `dome`, `wood`, `glass`, `metal`,
    `rust`) get `tools/render_building.py`'s own `ROLE_PALETTE`, hand-copied
    for the same reason as the vehicle tables below -- except `wall`, which
    that module deliberately leaves out of its own table because it is
    per-building (brick or flat stone, from that building's own colour). This
    script resolves it the same way the sprite pipeline's data ultimately
    does: `data/structures.json`'s `types.<id>.color`, read directly (it is
    leaf data, not code) rather than duplicated as a fourth hand-kept table.
  * **VFX** (`art/meshes/vfx/`, e.g. `muzzle_flash.glb`) is SKIPPED by this
    gate entirely -- `render_one` returns before importing anything, once
    `mesh_kind` reads `vfx`. Not an oversight: a modelled VFX asset is not a
    UNIT, and this gate's whole apparatus (one representative POSE, a
    silhouette compared for collision against every OTHER unit's own
    silhouette) answers a question that has no meaning for it -- a muzzle
    flash reading similar in outline to a rifleman is not the "these read as
    the same unit in a fight" failure this gate exists to catch. Its own
    palette discipline is enforced a different, STRONGER way instead
    (`packages/render/src/three/units/muzzle-flash.ts`'s own top comment:
    each zone's fragment shader can only ever emit one already-resolved
    `reserved.vfx` entry, the identical structural guarantee
    `toonRampMaterial` gives lit geometry) -- there is no rendered PNG this
    gate could check that would tell you anything the shader does not
    already guarantee by construction.
  * **Decor** (`art/meshes/decor/`, e.g. `rock_0.glb`) is SKIPPED the same
    way and for the same reason: not a unit, no faction, no roster entry to
    read a "same as its own retired sprite" exclusion from, and no per-object
    palette table (`decor-role.ts`'s own top comment: "a rock is the same
    grey whichever family placed it"). `tools/validate_mesh_assets.py` checks
    its contract (zero materials, closed `{foliage, trunk, rock, sand}` role
    set) directly against the raw GLB bytes instead, in its own decor branch.
  * **Props** (`art/meshes/props/`, e.g. `wrecked_car.glb`, ground plan 2
    Task 3) is SKIPPED the same way and for the same reason: a jersey
    barrier or a tyre pile is not a unit, has no faction, and no roster entry
    to read a "same as its own retired sprite" exclusion from.
    `tools/validate_mesh_assets.py` checks its own contract (zero materials,
    closed `{concrete, metal, rust, rubber, cloth}` role set, a per-kind
    triangle cap) directly against the raw GLB bytes instead, in its own
    props branch.
  * **Campaign maps** (`art/meshes/campaign/`, e.g. `sahar_basin.glb`) are
    SKIPPED for the same reason again, and one more that is specific to
    them. Not a unit: a campaign world is the BOARD the player picks a
    mission from, it has no faction, no roster entry and no retired sprite,
    and "does this read as a different unit" is meaningless for a landmass.
    The extra reason is that this gate's palette check could not be applied
    even in principle -- the whole subject of the asset is BIOME (forest,
    desert, snow, water, cultivation), which is colour at a constant normal,
    and `toonRampMaterial` indexes its ramp BY NORMAL. Repainting it from the
    palette the way `_repaint_buildings` does would render one flat colour
    per slope angle and the gate would be measuring a stand-in with none of
    the asset's content in it. `tools/validate_mesh_assets.py` checks the
    campaign contract (one material/image/texture, `extras.rl_map_role` in a
    closed set, `rl_region` ids joining `data/campaign/world.json`, one
    marker per declared town) against the raw GLB bytes in its own branch.

  * **Backdrop kits** (`art/meshes/backdrop/`, e.g. `wadi_halam_kit.glb`,
    GH-161) are SKIPPED for the campaign map's reasons: a landform is not a
    unit (no faction, no roster entry, no retired sprite), and its subject is
    colour at a constant normal -- pale scree streaks down one scrub-green
    face -- so the palette repaint this gate applies would be a stand-in with
    none of the asset's content in it, and the unit-vs-unit silhouette check
    has nothing to say about a valley wall. `tools/validate_mesh_assets.py`'s
    `check_backdrop_meshes` checks the kit's own contract (one
    material/image/texture and a 2048 atlas, every node `rl_textured` and a
    named piece of the closed list, a triangle cap per piece) against the raw
    GLB bytes in its own branch.

None of `render_eitan.py`, `render_d9.py`, or `render_building.py` is
imported for its table: each performs real work at module scope from a
plain import -- `render_eitan.py` and `render_d9.py` both build a `VehicleSpec`
that opens a `.blend` via `bpy.ops.wm.open_mainfile` to resolve turret mesh
names or similar, and `dimetric.py`'s own docstring already warns that
"importing render_building runs a full building render at import time". Any
one of those would silently wipe or hijack this script's own scene.

## Camera and lighting

Reuses `tools/render_rig.py`'s own `build_rig`, `world_bounds` and
`frame_camera` directly -- the exact rig the sprite pipeline renders through,
not a re-derived approximation of it. `world_bounds()`'s raw `obj.bound_box`
was checked against a depsgraph-evaluated (posed) bounds computation for a
skinned, posed figure and the two agreed to the metre; see the report this
task produced for the numbers. Infantry gets `tools/render_team.py`'s tuned
ambient world on top (`AMBIENT`/`AMBIENT_COLOR`) for the same reason that
module added it: a standing figure is mostly vertical surface and renders
near-black under the bare key+fill rig alone. Vehicles keep the bare rig,
matching `render_vehicle.py`.

## One representative pose, not a full facing turntable

Every unit is rendered at exactly one orientation -- however its root object
imported, with no extra rotation applied -- and, for a skinned mesh, at frame
0 of its `idle` clip if one exists (its bind/rest pose otherwise). This
mirrors `validate_assets.representative()`'s own canonical choice of "the
idle pose at facing 00, frame 000" for the silhouette/IoU comparison, and
keeps CI cost to one Cycles render per mesh rather than sixteen. Palette and
framing are therefore checked on this one pose only, not across every facing
a unit could turn to -- a documented scope limit, not an oversight; see the
report.
"""
import glob
import json
import os
import struct
import sys

import bmesh
import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
# Read-only reuse of tools/units/teams.py's team -> faction registry (TEAMS),
# and of tools/render_team.py's role -> palette tables via apply_materials.
# Neither is written to; the exclusion in this task's brief is about edits.
sys.path.insert(0, os.path.join(HERE, "units"))

from dimetric import palette_linear  # noqa: E402
from render_rig import build_rig, frame_camera, wipe_scene, world_bounds  # noqa: E402
import render_team  # noqa: E402 -- side-effect-free at import; see module docstring.

REPO = os.path.dirname(HERE)
MESHES_DIR = os.path.join(REPO, "art", "meshes")
STRUCTURES_PATH = os.path.join(REPO, "data", "structures.json")

SIZE = 256
SAMPLES = 64

# The wreck contract's death-root node name -- `DEATH_ROOT` in
# `tools/src/meshes/wreck-pass.ts`, and `DEATH_ROOT_NODE` in
# `tools/validate_mesh_assets.py`, which checks the contract from the bytes.
# Restated rather than imported for the same reason every table in this file
# is: this module runs inside Blender and can import neither. See
# `hide_death_root` below for what it is used for and why hiding is not
# enough on its own.
DEATH_ROOT_NAME = "death_root"

# Contract v5 (vehicles), plan 3 of the garage uplift: a vehicle GLB may carry
# its upgrade kit as `kit_*` nodes beside their hosts (`pnpm kit:meshes`). The
# shipped render is the vehicle a fresh account fields -- tier 0, no kit -- so
# `hide_kit_parts` takes every one out before framing. `render_vehicle_kit`
# (Task 6 of that plan) re-links from the stash it returns, variant by variant.
KIT_PREFIX = "kit_"

# The kit variants Task 6 of plan 3 renders beside the shipped pose -- the
# ones the spec measured (§4): each track alone at tiers 1-3, then every track
# at level L for L = 1-3, plus one painted maximum-kit render. Restated in
# `tools/validate_mesh_assets.py` (`KIT_TRACK_LETTER`, `kit_variant_names`),
# which derives the SAME list from the bytes for its census; this module runs
# inside Blender and cannot share code with that plain-python3 one.
KIT_TRACK_LETTER = {"armour": "A", "sensors": "S", "firepower": "F"}
KIT_LEVELS = (1, 2, 3)
KIT_MAX_VARIANT = "max"
# Samples for the kit MASK variants (`render_vehicle_kit`). Cycles, CPU, the
# shipped render's own film, filter and camera; only the alpha is read
# (downsampled to 64 px and thresholded, `validate_assets.silhouette`).
KIT_MASK_SAMPLES = SAMPLES

# The directory this gate treats as `art/meshes/vehicles/`. `--vehicles-dir`
# replaces it (discovery AND classification), which is the falsification hook:
# a scratch copy of the vehicle GLBs, mutated, is rendered in place of the
# shipped ones without touching the tree. `validate_mesh_assets.py` passes it
# through from its own `--vehicles-dir`.
VEHICLES_DIR = os.path.join(MESHES_DIR, "vehicles")

# unit id -> rl_role -> palette key, for the vehicle kit's closed role
# vocabulary (tools/vehicles/kit.py's ROLES). Hand-copied from each vehicle's
# own render_*.py ROLE_PALETTE rather than imported -- see this file's module
# docstring for why importing those modules is unsafe to do here. A vehicle
# mesh with no entry here falls back to VEHICLE_ROLE_PALETTE_FALLBACK, a
# generic KDF-toned guess, with a loud warning rather than a silent one --
# extend this table when a new vehicle mesh ships.
VEHICLE_ROLE_PALETTES = {
    "apc_eitan": {
        "hull": "olive.0", "plate": "olive.0", "metal": "gunmetal.2",
        "rubber": "shadow.0", "glass": "gunmetal.3",
    },
    "dozer_d9": {
        "hull": "olive.1", "plate": "olive.2", "metal": "gunmetal.1",
        "rubber": "shadow.0", "glass": "gunmetal.3", "recess": "shadow.1",
    },
    # tools/render_paramotor.py's own ROLE_PALETTE, hand-copied like the rest.
    # An enemy vehicle mesh, so the generic KDF fallback is wrong for it
    # rather than merely approximate -- and wrong in an unusually visible way
    # here: this unit's `hull` is the FABRIC CANOPY (that script's own comment
    # on the entry is "# canopy"), a sun-bleached dust tone, not olive armour,
    # and the canopy is ~90% of what this unit's silhouette is.
    # tools/render_technical.py's own ROLE_PALETTE, hand-copied like the rest.
    # Added 2026-09-01 with the repaint: `technical` was the one shipped vehicle
    # mesh absent from this table, so the drift guard in
    # vehicle-mesh-role.test.ts -- which only checks vehicles the gate knows --
    # could not have caught a one-sided colour change to it. Repainting it was
    # exactly such a change, so the hole is closed in the same commit.
    "technical": {
        "hull": "limestone.4", "plate": "limestone.6", "metal": "gunmetal.2",
        "rubber": "shadow.0", "glass": "gunmetal.3", "recess": "shadow.1",
    },
    "paramotor": {
        "hull": "dust.0", "plate": "dust.1", "metal": "gunmetal.2",
        "rubber": "shadow.0", "glass": "gunmetal.3", "recess": "shadow.1",
    },
    # tools/render_rocket_battery.py's own ROLE_PALETTE, hand-copied like the
    # two above. The one enemy vehicle mesh in the tree, and the reason the
    # generic KDF fallback is wrong for it rather than merely approximate:
    # that script's own comment is "dust hull for a truck the Grad drives --
    # sun-rotted ochre, not the KDF's olive".
    "rocket_battery": {
        "hull": "dust.1", "plate": "dust.2", "metal": "gunmetal.2",
        "rubber": "shadow.0", "glass": "gunmetal.3", "recess": "shadow.1",
    },
    # tools/vehicles/author_scout_shachaf.py's own KDF olive tones -- same
    # ramp as apc_eitan (both KDF), added rather than left to the generic
    # fallback per this table's own instruction ("extend this table when a
    # new vehicle mesh ships"). No `plate`/`recess` role: this hull has
    # neither part.
    "scout_shachaf": {
        "hull": "olive.0", "metal": "gunmetal.2",
        "rubber": "shadow.0", "glass": "gunmetal.3",
        # `plate` since 2026-09-30 (GH-185): the Meshy Shachaf carries a kit
        # RWS on its roof ring, whose shield is `turret_plate` (as the
        # Eitan's / Kipod's). The hull and tyres ship their own bake.
        "plate": "olive.1",
    },
    # tools/vehicles/author_apc_kipod.py's own KDF olive tones. `plate` is
    # this unit's slab side-screens (its own reactive-plate read); `recess`
    # is the rear stowage box.
    "apc_kipod": {
        "hull": "olive.0", "plate": "olive.1", "metal": "gunmetal.2",
        "rubber": "shadow.0", "glass": "gunmetal.3", "recess": "shadow.1",
    },
    # B2 (GH-179, 2026-09-30). tools/render_gun_truck.py's own ROLE_PALETTE --
    # "faded ochre body", the enemy truck tone -- hand-copied like the rest.
    # The shipped GLB is textured (TEXTURED_VEHICLE_EXEMPT), so this row only
    # paints the silhouette render and the wreck's stand-in.
    "gun_truck": {
        "hull": "dust.1", "plate": "dust.2", "metal": "gunmetal.2",
        "rubber": "shadow.0", "glass": "gunmetal.3", "recess": "shadow.1",
    },
    # tools/render_loiter.py's own ROLE_PALETTE: dust wing and fuselage,
    # gunmetal warhead and seeker -- the Sarim munition, not the KDF's olive.
    "loiter_drone": {
        "hull": "dust.1", "plate": "dust.2", "metal": "gunmetal.2",
        "rubber": "shadow.0", "glass": "gunmetal.3", "recess": "shadow.1",
    },
    # E6 (GH-274) chunk A1: the swarm drone, `loiter_drone`'s tones (hull dust.1, plate
    # dust.2, metal gunmetal.2, the rotors shadow.0); it carries hull, metal and rubber.
    "drone_swarm": {
        "hull": "dust.1", "plate": "dust.2", "metal": "gunmetal.2",
        "rubber": "shadow.0", "glass": "gunmetal.3", "recess": "shadow.1",
    },
    # E6 (GH-274) chunk A2: the Remetz Laser Carrier ships its remesh's own bake on hull_hull and hull_rubber, so
    # this row only names the repaint this gate makes -- KDF olive like apc_eitan -- for the four roles the file
    # carries: the beam turret (`turret_hull`, `turret_metal`, `turret_glass`) and the column and stack
    # (`hull_metal`) are palette parts, built in Blender (tools/vehicles/export_meshy_remetz.py).
    "aa_remetz": {
        "hull": "olive.0", "metal": "gunmetal.2", "rubber": "shadow.0", "glass": "gunmetal.3",
    },
    # The two KDF drones (GH-286 B0a, tools/drones/export_meshy_drones.py):
    # KDF olive like apc_eitan; `metal` the rotors/guards (recon) and nose
    # pod, tail and skids (attack); `glass` the camera ball / nose lens.
    # Exactly the three roles each GLB carries.
    "recon_drone": {
        "hull": "olive.0", "metal": "gunmetal.2", "glass": "gunmetal.3",
    },
    "attack_drone": {
        "hull": "olive.0", "metal": "gunmetal.2", "glass": "gunmetal.3",
    },
    # E5 part 2 (GH-181): the Peten Gunship ships the Peten's bake, so this
    # row only names the repaint this gate makes -- KDF olive like the
    # drones -- for exactly the three roles the file carries. The Peten
    # itself has no row and takes the fallback; giving the variant one keeps
    # its render off the warning channel while it is held.
    "heli_peten_gunship": {
        "hull": "olive.0", "metal": "gunmetal.2", "glass": "gunmetal.3",
    },
    # E5 part 2 (GH-181, 2026-10-01): the Shiryonan Demolition Carrier ships
    # its own bake, so this row only names the repaint this gate makes -- KDF
    # olive like apc_eitan -- for the four roles the file carries: the hull
    # and the tracks (`rubber`) from the remesh, `metal`/`plate` from the kit
    # RWS. Held until E6 wires the unit.
    "demo_tzav": {
        "hull": "olive.0", "plate": "olive.0", "metal": "gunmetal.2",
        "rubber": "shadow.0",
    },
    # GH-698 (2026-10-18): the UH-60 Yanshuf transport ships its own bake, so
    # this row only names the repaint this gate makes -- KDF olive like the
    # drones -- for exactly the two roles the file carries: `hull_hull` and
    # the main rotor (`rotor_metal`). Held until Lane C lands the unit.
    "heli_yanshuf": {
        "hull": "olive.0", "metal": "gunmetal.2",
    },
    # GH-709 (2026-10-22): the Pered armoured ambulance. The Namer's hull and
    # tracks ship their own bake; the four palette parts are the roof box
    # (`hull`), the band and canvas (`plate`: the repaint is the slice's own index 0,
    # `limestone.0`, which vehicle-mesh-role.test.ts pins; the RUNTIME lit tone is
    # `limestone.1`, the palest a vehicle takes, as vehicle-mesh-role.ts), the rails and lamps (`metal`)
    # and the lenses (`glass`).
    "veh_ambulance": {
        "hull": "olive.0", "plate": "limestone.0", "metal": "gunmetal.2",
        "rubber": "shadow.0", "glass": "gunmetal.3", "recess": "shadow.1",
    },
    # GH-709 (2026-10-22): the Nachlieli medevac, the Yanshuf's bake under three
    # palette parts: wings, tanks and panniers (`hull`), the hoist (`metal`) and
    # the tail-boom band (`plate`: slice index 0, `limestone.0`; lit `limestone.1`).
    "air_medevac_heli": {
        "hull": "olive.0", "plate": "limestone.0", "metal": "gunmetal.2",
    },
    # GH-709 (2026-10-22): the Te'o Howitzer ships its remesh's own bake on all four
    # of its meshes (`hull_hull`, `hull_rubber`, `turret_hull`, `turret_metal`), so this row
    # only names the repaint the gate makes: KDF olive hull and turret, the track band on
    # the shadow ramp, the gun on gunmetal -- the Namer's tones.
    "spg_long_range": {
        "hull": "olive.0", "metal": "gunmetal.2", "rubber": "shadow.0",
    },
    # GH-709 Phase 7: the Te'o Cluster Howitzer, the Te'o's own bake and nodes
    # (tools/vehicles/export_spg_cluster.py): the Te'o's repaint.
    "spg_cluster": {
        "hull": "olive.0", "metal": "gunmetal.2", "rubber": "shadow.0",
    },
}
VEHICLE_ROLE_PALETTE_FALLBACK = {
    "hull": "olive.0", "plate": "olive.0", "metal": "gunmetal.2",
    "rubber": "shadow.0", "glass": "gunmetal.3", "recess": "shadow.1",
}

# rl_role -> palette key for the building kit's closed role vocabulary
# (tools/buildings/kit.py's ROLES), hand-copied from render_building.py's own
# ROLE_PALETTE. `wall` is deliberately absent, exactly as it is in that
# module's own table -- see WALL_FALLBACK_KEY and building_wall_key() below.
BUILDING_ROLE_PALETTE = {
    "roof": "dust.6",
    "trim": "terracotta.1",
    "dome": "limestone.1",
    "wood": "dust.4",
    "glass": "shadow.0",
    "metal": "gunmetal.2",
    "rust": "terracotta.2",
}
WALL_FALLBACK_KEY = "limestone.4"


def _shipped_vehicles_dir():
    return os.path.abspath(os.path.join(MESHES_DIR, "vehicles"))


def discover_glbs():
    paths = glob.glob(os.path.join(MESHES_DIR, "**", "*.glb"), recursive=True)
    if os.path.abspath(VEHICLES_DIR) != _shipped_vehicles_dir():
        # `--vehicles-dir`: the scratch directory REPLACES the shipped one.
        shipped = _shipped_vehicles_dir() + os.sep
        paths = [p for p in paths if not os.path.abspath(p).startswith(shipped)]
        paths += glob.glob(os.path.join(VEHICLES_DIR, "*.glb"))
    return sorted(paths)


def read_glb_json(path):
    """The glTF JSON chunk, parsed without touching bpy or Blender's own
    scene state -- used only to classify a file (skinned team vs rigid
    vehicle) before deciding how to colour it."""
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


def is_skinned(glb_json):
    return bool(glb_json.get("skins"))


def mesh_kind(glb_path):
    """'vehicle' / 'building' / 'vfx' / 'decor' / 'props' / 'campaign' /
    'backdrop' / 'infantry', from which subdirectory of art/meshes/ the file lives in --
    see this file's module docstring for why path, not content, is the
    discovery signal."""
    if os.path.dirname(os.path.abspath(glb_path)) == os.path.abspath(VEHICLES_DIR):
        return "vehicle"
    rel = os.path.relpath(os.path.abspath(glb_path), MESHES_DIR)
    top = rel.split(os.sep)[0]
    if top == "vehicles":
        return "vehicle"
    if top == "buildings":
        return "building"
    if top == "vfx":
        return "vfx"
    if top == "decor":
        return "decor"
    if top == "props":
        return "props"
    if top == "campaign":
        return "campaign"
    if top == "backdrop":
        return "backdrop"
    return "infantry"


_STRUCTURES = None


def structures_registry():
    global _STRUCTURES
    if _STRUCTURES is None:
        with open(STRUCTURES_PATH) as fh:
            _STRUCTURES = json.load(fh)["types"]
    return _STRUCTURES


def building_wall_key(unit_id):
    """The palette entry `data/structures.json` assigns this building's own
    colour -- the same source `render_building.py`'s per-building
    `colour_key` ultimately traces to. `_wreck` variants share their living
    building's id and colour."""
    base_id = unit_id[:-len("_wreck")] if unit_id.endswith("_wreck") else unit_id
    entry = structures_registry().get(base_id)
    if entry is None:
        print(f"MESH_GATE_WARN: {unit_id}: no data/structures.json entry for "
              f"{base_id!r} -- 'wall' role defaulted to {WALL_FALLBACK_KEY}")
        return WALL_FALLBACK_KEY
    return entry["color"]


def team_registry_entry(team_id):
    """(faction, sheet) for an infantry team id, from tools/units/teams.py's
    own TEAMS registry -- read, never reimplemented, so a correction there is
    picked up here for free. Returns (None, None) if the id is unknown to
    that registry (a new team a parallel stream added ahead of it).

    `teams.py` imports `tools/units/kit.py`, which imports `bpy` at module
    scope -- so this lookup only works INSIDE Blender, which is exactly where
    this function runs. `validate_mesh_assets.py` (the plain-Python wrapper
    that needs the same `sheet` value, to know a mesh's own retired sprite
    directory for the IoU exclusion) cannot import `teams` itself for that
    reason; `render_one` below prints it out as `MESH_GATE_SHEET` for that
    script to read back instead.
    """
    try:
        import teams  # tools/units/teams.py
    except ImportError:
        return None, None
    entry = teams.TEAMS.get(team_id)
    return (entry[1], entry[2]) if entry else (None, None)


def cull_unroled_meshes():
    """Remove any MESH object the importer produced with no `rl_role`.

    Observed once, on this machine, for every file: a stray 42-vertex
    "Icosphere" mesh appears after `bpy.ops.import_scene.gltf`, parented to
    nothing, absent from the glTF's own JSON node list entirely (checked by
    hand -- see the report). It is not team or vehicle content; nothing in
    the mesh unit contract produces an unroled mesh, and the contract itself
    says a part with no role is a bug to raise on, not guess at (that rule
    covers a part carrying an UNRECOGNISED role, which still raises below --
    this only strips parts carrying NO role marker at all, which is import
    noise rather than authored content). Left in, it would render as
    Blender's default grey material and corrupt every check downstream:
    off-palette by construction, and inflating the framed bounds and the
    silhouette mask with geometry no player ever sees.
    """
    stray = []
    for obj in list(bpy.context.scene.objects):
        if obj.type == "MESH" and obj.get("rl_role") is None:
            stray.append(obj.name)
            bpy.data.objects.remove(obj, do_unlink=True)
    return stray


def apply_idle_pose():
    """Set every armature in the scene to frame 0 of its `idle` action, if
    one exists. A no-op for a vehicle (no armature) or a team file that
    happens to ship no `idle` clip (renders its bind pose instead)."""
    action = bpy.data.actions.get("idle")
    found_armature = False
    for obj in bpy.context.scene.objects:
        if obj.type != "ARMATURE":
            continue
        found_armature = True
        if action is None:
            continue
        if obj.animation_data is None:
            obj.animation_data_create()
        obj.animation_data.action = action
        bpy.context.scene.frame_set(int(action.frame_range[0]))
    if found_armature:
        bpy.context.view_layer.update()


def hide_death_root(objs, glb_path):
    """Take `death_root` and everything under it out of the LIVE render --
    the vehicle analogue of `apply_idle_pose` above, which is a no-op for a
    model with no armature and so never did anything for a vehicle at all.

    Every `art/meshes/vehicles/*.glb` carries a wreck since 2026-09-15
    (`pnpm wreck:meshes`; spec 4.1): a `death_root` node whose `WRECK_*`
    children reference the SAME meshes as the live parts, displaced into a
    slumped pose. In the game it is invisible because the `idle` clip scales
    it to zero at frame 0 -- and **Blender's importer evaluates that clip
    too**, which is the opposite of what this docstring claimed when it was
    written and matters to anyone reading it. Measured on all eleven
    (Blender 5.2, slotted actions): `import_scene.gltf` builds an `idle`
    action with one slot per animated node, assigns it, and the scene's
    frame 1 drives `death_root` to scale **(0, 0, 0)**. A bare import does
    NOT put the wreck on screen -- a render with the subtree re-linked and
    nothing else changed comes back fully transparent.

    What it DOES corrupt is the framing, and that is the whole reason this
    function exists. `render_rig.world_bounds()` walks
    `bpy.context.scene.objects` and transforms each `obj.bound_box` by
    `matrix_world` with no visibility test at all. The clip keys the scale of
    the death root -- an EMPTY, which has no geometry and is not what
    `world_bounds` reads -- but every `WRECK_*` MESH under it INHERITS that
    zero through its own `matrix_world`, and a zero matrix maps all eight of
    that child's `bound_box` corners onto the death root's origin. So it is
    the children, one collapsed point each, that stretch the framed bounds to
    include `(0, 0, 0)` while rendering nothing.
    Measured: three of the eleven have live bounds that do not already
    contain the origin (`apc_eitan` z 0.03, `apc_kipod` z 0.11,
    `scout_shachaf` z 0.09, all pulled to 0.00) and those are exactly the
    three whose silhouette mask moved when this was added; the other eight
    sit on z = 0 already and were byte-identical.

    `hide_render` alone is therefore not enough, because it is not a
    visibility problem: `world_bounds` would read the collapsed box either
    way. So the subtree is UNLINKED from every collection. Unlinked, not
    deleted: the objects stay in `bpy.data`, so `render_vehicle_wreck` below
    re-links them for the wreck-only render rather than re-importing the file
    -- which is also what makes the two renders share one camera.

    `objs` is the scene's mesh objects, passed in only so the caller's own
    `mesh_objs` list can be filtered in step -- the death root itself is an
    EMPTY and is not in it, but its children are, and leaving them in that
    list would send `apply_vehicle_materials` at geometry that is no longer
    in the scene.

    Returns (kept_objs, stashed), where `stashed` is a list of
    `(object, [collections it was unlinked from])` -- the collections are
    recorded rather than assumed so the restore is exact, and the OBJECTS
    rather than their names because `render_vehicle_wreck` has to re-link and
    repaint them.

    **An empty result is a failure, not a quiet pass.** Every shipped vehicle
    carries a death root since 2026-09-15, and this function running over a
    file with none would have meant one of two things, both of which need to
    be loud: the wreck pass was skipped for that file (which
    `check_vehicle_wrecks` catches from the bytes, but only for the two
    directories it walks), or the node was renamed on the export side and
    every wreck check downstream is silently measuring nothing.
    """
    roots = [o for o in bpy.context.scene.objects if o.name == DEATH_ROOT_NAME]
    stashed = []
    for root in roots:
        for obj in [root] + list(root.children_recursive):
            obj.hide_render = True
            obj.hide_viewport = True
            colls = list(obj.users_collection)
            for coll in colls:
                coll.objects.unlink(obj)
            stashed.append((obj, colls))
    if not stashed:
        # A path outside the repo (a throwaway copy under a falsification's
        # temp directory) keeps its absolute form rather than a wall of `../`.
        shown = os.path.relpath(glb_path, REPO)
        if shown.startswith(os.pardir):
            shown = glb_path
        raise SystemExit(
            f"{shown}: no {DEATH_ROOT_NAME!r} node -- every "
            f"vehicle must carry a wreck (`pnpm wreck:meshes`; spec 4.1). Without one "
            f"there is nothing for the wreck render or its distinctness floor to judge, "
            f"and a vehicle that dies in the game simply vanishes"
        )
    hidden = {obj for obj, _ in stashed}
    live = [o for o in objs if o not in hidden]
    return live, stashed


RG_ATTRS = ("_RL_WHEEL", "_RL_TRACK")


def check_running_gear_import(glb_json, unit_id):
    """Every live `hull_*` node whose primitive carries the running-gear pair
    (`_RL_WHEEL`, `_RL_TRACK`; mesh-unit contract v7) must come out of
    `import_scene.gltf` with BOTH as mesh attributes, and a vehicle that
    declares wheels must import at least one vertex tagged with a wheel. The
    design doc's second unverified item (2026-10-12, section 2.4): the
    custom attributes are new to every GLB this gate imports, and an importer
    that dropped or mangled them would still render a perfect silhouette.
    Raises (the caller reports MESH_GATE_FAIL) and prints the count it saw on
    the passing path, so a run that checked nothing reads differently from
    one that checked eleven vehicles."""
    nodes = glb_json.get("nodes", [])
    meshes = glb_json.get("meshes", [])
    scene = (glb_json.get("scenes") or [{}])[glb_json.get("scene", 0)]
    gear = (scene.get("extras") or {}).get("rl_running_gear")
    wants_wheel = bool((gear or {}).get("wheels"))
    expected = []
    for i in scene.get("nodes", []):
        node = nodes[i]
        name = node.get("name", "")
        if not name.startswith("hull_") or "mesh" not in node:
            continue
        attrs = meshes[node["mesh"]]["primitives"][0].get("attributes", {})
        if all(a in attrs for a in RG_ATTRS):
            expected.append(name)
    if not expected:
        if gear is not None:
            raise SystemExit(f"{unit_id}: declares rl_running_gear and no hull primitive carries "
                             f"{' and '.join(RG_ATTRS)}")
        return
    by_name = {o.name: o for o in bpy.context.scene.objects if o.type == "MESH"}
    tagged_wheel = 0
    for name in expected:
        obj = by_name.get(name)
        if obj is None:
            raise SystemExit(f"{unit_id}: {name} carries the running-gear pair and did not import")
        for a in RG_ATTRS:
            if a not in obj.data.attributes:
                raise SystemExit(f"{unit_id}: {name} carries {a} and Blender's importer dropped it")
        tagged_wheel += sum(1 for d in obj.data.attributes["_RL_WHEEL"].data if d.value > 0)
    if wants_wheel and tagged_wheel == 0:
        raise SystemExit(f"{unit_id}: declares wheels and imported no vertex tagged with one")
    print(f"MESH_GATE_WARN: {unit_id}: running gear imported on {'+'.join(expected)} "
          f"({tagged_wheel} wheel-tagged vertices)")


def hide_kit_parts(objs):
    """Take every `kit_*` object (and anything under one) out of the scene --
    UNLINKED from its collections exactly as `hide_death_root` does it, and
    for the same reason: `render_rig.world_bounds()` reads every object in the
    scene with no visibility test, so a hidden part would still stretch the
    framing. A file with no kit returns `(objs, [])` and changes nothing,
    which is every shipped vehicle until plan 3's Task 4.

    Returns `(kept_objs, stashed)` in `hide_death_root`'s shape, so the wreck
    render (which hides every object still in the scene) never sees the kit
    either: its wreck is the host's twin, and the runtime merges the kit into
    the host's geometry at template build, not here.
    """
    stashed = []
    for root in [o for o in bpy.context.scene.objects if o.name.startswith(KIT_PREFIX)]:
        for obj in [root] + list(root.children_recursive):
            if any(obj is s for s, _ in stashed):
                continue
            colls = list(obj.users_collection)
            for coll in colls:
                coll.objects.unlink(obj)
            stashed.append((obj, colls))
    hidden = {obj for obj, _ in stashed}
    return [o for o in objs if o not in hidden], stashed


def _kit_key(obj):
    """(track, tier) of a `kit_*` root object, from its `rl_kit` extras (the
    importer's `import_scene_extras` turns the dict into an ID property
    group). Raises rather than guessing: a kit node the gate cannot place in a
    variant would silently never be rendered."""
    info = obj.get("rl_kit")
    if info is None:
        raise SystemExit(f"{obj.name}: a {KIT_PREFIX}* node with no extras.rl_kit")
    return str(info["track"]), int(info["tier"])


def kit_tracks(groups):
    """The tracks present in this file's kit, canonical order first. The
    validator derives the same list from the bytes (`kit_variant_names`), so
    its census and this render loop cannot disagree about what was owed."""
    present = {g["track"] for g in groups}
    known = [t for t in KIT_TRACK_LETTER if t in present]
    return known + sorted(present - set(known))


def kit_variants(tracks):
    """[(name, {track: tier})] -- each track alone at 1-3, then every track at
    L. Cumulative within a track: tier t shows every kit node of tier <= t."""
    out = []
    for track in tracks:
        letter = KIT_TRACK_LETTER.get(track, track)
        for tier in KIT_LEVELS:
            out.append((f"{letter}{tier}", {track: tier}))
    for level in KIT_LEVELS:
        out.append((f"L{level}", {t: level for t in tracks}))
    return out


def show_kit(groups, tiers):
    """Link exactly the kit groups `tiers` owns and unlink the rest; return
    the MESH objects now in the scene from the kit. Linking, not
    `hide_render`, for `hide_kit_parts`' reason: `world_bounds` reads every
    object in the scene with no visibility test, and each variant is framed
    to its own bounds."""
    shown = []
    for g in groups:
        on = g["tier"] <= tiers.get(g["track"], 0)
        for obj, colls in g["members"]:
            linked = bool(obj.users_collection)
            if on and not linked:
                for coll in colls:
                    coll.objects.link(obj)
            elif not on and linked:
                for coll in list(obj.users_collection):
                    coll.objects.unlink(obj)
            if on:
                obj.hide_render = False
                obj.hide_viewport = False
                if obj.type == "MESH":
                    shown.append(obj)
    bpy.context.view_layer.update()
    return shown


def render_vehicle_kit(unit_id, kit_stashed, cam, out_dir):
    """The kitted renders (plan 3, Task 6), each framed to its OWN bounds by
    `render_rig.world_bounds` + `frame_camera`, exactly as the shipped pose
    is -- not one camera held across them, because the question is the one
    the shipped render answers: does this vehicle, as a player sees it, read
    as some other unit. A kit grows the bounds, and the reframing is part of
    what moves the IoU (spec §4, point 6: a 0.24 m box on the Eitan's
    station moved it 0.045).

      * `kit_max_f00_000.png` -- every kit node, painted from the vehicle's
        palette row, through Cycles like the shipped render, so it can take
        `check_image` where the unit is not a textured exemption.
      * `kit_<V>_f00_000.png` for every `kit_variants` entry -- masks, of
        which only the alpha is read, through the SAME Cycles engine, film
        and pixel filter as the shipped render they are compared against
        (`KIT_MASK_SAMPLES`, below). They were Workbench until review: an
        engine this gate had never run on CI's headless ubuntu Blender, and a
        different rasteriser from the one that made every mask it is held
        against.

    Leaves the scene as it found it: every kit node unlinked, the sample
    count and denoiser restored and the camera re-fitted to the live bounds,
    so the wreck render that follows is the one it was before this existed.
    """
    groups = []
    # The far level of a kit LOD (`rl_kit.lod == "far"`, GH-238 leftovers) is
    # never rendered here: these renders are the near view the garage draws,
    # and the far bars stand inside the same cage frame (posts and rails are
    # the main node, drawn at every zoom), so the silhouette is that frame's.
    roots = [o for o, _ in kit_stashed if o.name.startswith(KIT_PREFIX)
             and (o.get("rl_kit") or {}).get("lod") != "far"]
    by_obj = dict(kit_stashed)
    for root in roots:
        track, tier = _kit_key(root)
        members = [(o, by_obj[o]) for o in [root] + list(root.children_recursive) if o in by_obj]
        groups.append({"track": track, "tier": tier, "members": members})
    tracks = kit_tracks(groups)
    scene = bpy.context.scene
    written = []

    top = {t: max(g["tier"] for g in groups if g["track"] == t) for t in tracks}
    shown = show_kit(groups, top)
    apply_vehicle_materials(shown, unit_id)
    lo, hi = world_bounds()
    frame_camera(cam, lo, hi)
    path = os.path.join(out_dir, f"kit_{KIT_MAX_VARIANT}_f00_000.png")
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    written.append((KIT_MAX_VARIANT, path))

    if scene.render.engine != "CYCLES" or not scene.render.film_transparent:
        raise SystemExit(f"{unit_id}: kit masks expect the shipped render's Cycles + transparent "
                         f"film, found {scene.render.engine} film_transparent="
                         f"{scene.render.film_transparent}")
    samples, denoise = scene.cycles.samples, scene.cycles.use_denoising
    scene.cycles.samples = KIT_MASK_SAMPLES
    scene.cycles.use_denoising = KIT_MASK_SAMPLES == samples and denoise
    try:
        for name, tiers in kit_variants(tracks):
            show_kit(groups, tiers)
            lo, hi = world_bounds()
            frame_camera(cam, lo, hi)
            path = os.path.join(out_dir, f"kit_{name}_f00_000.png")
            scene.render.filepath = path
            bpy.ops.render.render(write_still=True)
            written.append((name, path))
    finally:
        scene.cycles.samples, scene.cycles.use_denoising = samples, denoise
        show_kit(groups, {})
        lo, hi = world_bounds()
        frame_camera(cam, lo, hi)
    return written


# ---------------------------------------------------------------------------
# The infantry kit (GH-826): packed skinned nodes, `kit_uniform` / `kit_weapon`
# ---------------------------------------------------------------------------
#
# A team's kit is two nodes, each a skinned mesh whose vertices carry `_RL_KIT`,
# the id of the part they belong to (an index into `rl_kit.parts`). The shipped
# render is the squad a fresh account fields, tier 0, so the kit is stashed
# BEFORE `cull_unroled_meshes` (which would delete it as import noise: a kit
# node has no `rl_role`). `render_infantry_kit` then re-links it variant by
# variant with only the faces of the parts that variant buys:
#
#   teamkit_max   every track at tier 3 (the painted maximum)
#   teamkit_A3 / S3 / F3   each track alone at tier 3
#
# The selection is `units/infantry-kit.ts` `keptPartIds` restated (this module
# runs inside Blender and can import neither), and the validator derives the
# same variant list from the bytes (`infantry_kit_variant_names`).
TEAM_KIT_PREFIX = "teamkit_"
TEAM_KIT_TAG = "_RL_KIT"


def stash_team_kit():
    """Unlink every `kit_*` mesh from the scene, remembering its collections.
    Unlinked, not hidden, for `hide_kit_parts`' reason: `world_bounds` reads
    every object in the scene with no visibility test."""
    stashed = []
    for obj in [o for o in bpy.context.scene.objects if o.type == "MESH" and o.name.startswith(KIT_PREFIX)]:
        colls = list(obj.users_collection)
        for coll in colls:
            coll.objects.unlink(obj)
        stashed.append((obj, colls))
    return stashed


def team_kept_part_ids(parts, tiers):
    """`keptPartIds` (infantry-kit.ts): parts with tier <= the track's tier, and
    of those only the highest tier in each (track, figure, slot, side)."""
    eligible = [(i, p) for i, p in enumerate(parts) if int(p["tier"]) <= tiers.get(str(p["track"]), 0)]

    def key(p):
        return (str(p["track"]), str(p["figure"]), str(p.get("slot", "")), str(p.get("side", "")))
    best = {}
    for _i, p in eligible:
        if p.get("slot") is not None:
            best[key(p)] = max(best.get(key(p), 0), int(p["tier"]))
    return {i for i, p in eligible if p.get("slot") is None or int(p["tier"]) == best[key(p)]}


def cut_kit_object(ob, pristine, keep):
    """Rebuild `ob.data` (in place, so its vertex-group names and armature
    binding stay) from `pristine` with only the faces of parts in `keep`."""
    bm = bmesh.new()
    bm.from_mesh(pristine)
    layer = bm.verts.layers.int.get(TEAM_KIT_TAG)
    if layer is None:
        bm.free()
        raise SystemExit(f"{ob.name}: no {TEAM_KIT_TAG} attribute -- the importer dropped the part ids")
    dead = [f for f in bm.faces if f.verts[0][layer] not in keep]
    if dead:
        bmesh.ops.delete(bm, geom=dead, context="FACES")
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def render_infantry_kit(unit_id, faction, kit_stashed, cam, out_dir):
    """The kitted renders of a team: the painted maximum and each track alone
    at tier 3, each framed to its OWN bounds as `render_vehicle_kit` does
    (the kit grows the bounds, and the reframing is part of what moves the
    IoU). Cycles, the shipped render's samples and film; the scene is left as
    it was found (kit unlinked, meshes restored, camera re-fitted)."""
    scene = bpy.context.scene
    objs = [o for o, _ in kit_stashed]
    pristine = {}
    parts = {}
    for ob in objs:
        info = ob.get("rl_kit")
        if info is None:
            raise SystemExit(f"{ob.name}: a {KIT_PREFIX}* node with no extras.rl_kit")
        parts[ob] = [dict(p) for p in info["parts"]]
        ob["rl_role"] = str(info["host"])
        pristine[ob] = ob.data.copy()
    tracks = sorted({str(p["track"]) for ps in parts.values() for p in ps},
                    key=lambda t: (list(KIT_TRACK_LETTER).index(t) if t in KIT_TRACK_LETTER else 99, t))
    top = {t: max(int(p["tier"]) for ps in parts.values() for p in ps if p["track"] == t) for t in tracks}
    variants = [(KIT_MAX_VARIANT, dict(top))] + [(f"{KIT_TRACK_LETTER.get(t, t)}{top[t]}", {t: top[t]}) for t in tracks]
    written = []
    try:
        for name, tiers in variants:
            shown = []
            for ob, colls in kit_stashed:
                keep = team_kept_part_ids(parts[ob], tiers)
                if not keep:
                    continue
                cut_kit_object(ob, pristine[ob], keep)
                for coll in colls:
                    if ob.name not in coll.objects:
                        coll.objects.link(ob)
                shown.append(ob)
            bpy.context.view_layer.update()
            render_team.apply_materials(shown, faction, casualty=False)
            lo, hi = world_bounds()
            frame_camera(cam, lo, hi)
            path = os.path.join(out_dir, f"{TEAM_KIT_PREFIX}{name}_f00_000.png")
            scene.render.filepath = path
            bpy.ops.render.render(write_still=True)
            written.append((name, path))
            for ob, _colls in kit_stashed:
                for coll in list(ob.users_collection):
                    coll.objects.unlink(ob)
    finally:
        for ob, _colls in kit_stashed:
            for coll in list(ob.users_collection):
                coll.objects.unlink(ob)
        lo, hi = world_bounds()
        frame_camera(cam, lo, hi)
    return written


def render_vehicle_wreck(unit_id, stashed, out_dir):
    """Render the wreck ALONE, through the camera the live render was already
    framed with, to `<out_dir>/wreck_f00_000.png`.

    The camera is the point. `validate_mesh_assets.py` compares this mask
    against the live one and requires them to differ by a measured floor
    (`WRECK_MIN_DISTINCT`), so the two photographs have to be of the same
    scene from the same place -- reframing on the wreck's own bounds would
    rescale a slumped hull back up to fill the square and the comparison
    would be between two croppings rather than between two poses. So
    `frame_camera` is NOT called again here: the caller has already fitted
    the rig to the LIVE bounds and nothing below touches it.

    The swap is the mirror image of `hide_death_root`'s. There, the wreck had
    to leave the scene entirely because `render_rig.world_bounds()` reads
    `obj.bound_box` with no visibility test and would have framed the
    collapsed box. Here there is no framing left to inflate, so the live half
    only needs `hide_render`.

    **The death root arrives at scale zero and has to be put back.** The
    importer assigns the `idle` action and the scene's own frame drives
    `death_root` to (0, 0, 0) -- see `hide_death_root`'s docstring for the
    measurement. Re-linking a zero-scaled empty renders nothing at all, and
    an EMPTY wreck mask would sail through a check that only asks "does the
    wreck differ from the live pose", so this is a silent-pass hazard rather
    than a visible one. It is undone by clearing the animation and writing
    scale 1 back, on the objects that actually carry animation data -- the
    death root, and nothing else. Deliberately not by switching the action
    to `wreck`: that would make this render depend on the very clip
    `validate_mesh_assets.check_vehicle_wrecks` is separately pinning from
    the bytes, and a gate should not read its subject through its subject.
    The wreck CHILDREN are left alone, because their scale is authored by
    the pass (`setMatrix`) and no clip keys them.

    Palette: the wreck children carry their live twins' `rl_role` (the pass
    copies each node's extras and adds `rl_wreck`), so
    `apply_vehicle_materials` paints them from exactly the same
    `VEHICLE_ROLE_PALETTES` row. **The runtime's charring is therefore
    invisible to this gate** -- it is a material treatment the renderer
    applies to anything marked `rl_wreck` (spec 4.3), and nothing here reads
    that flag. What this render is for is the wreck's SHAPE; the colour is a
    stand-in, the same way a repainted textured building is, and
    `validate_mesh_assets.py` says so on its passing path.
    """
    for obj in bpy.context.scene.objects:
        if obj.type in ("MESH", "EMPTY"):
            obj.hide_render = True

    wreck_meshes = []
    for obj, colls in stashed:
        for coll in colls:
            coll.objects.link(obj)
        obj.hide_render = False
        obj.hide_viewport = False
        if obj.animation_data is not None:
            obj.animation_data_clear()
            obj.scale = (1.0, 1.0, 1.0)
        if obj.type == "MESH":
            wreck_meshes.append(obj)
    bpy.context.view_layer.update()

    if not wreck_meshes:
        raise SystemExit(
            f"{unit_id}: {DEATH_ROOT_NAME!r} carries no mesh geometry -- an empty death "
            f"root draws nothing at all when the vehicle dies"
        )

    apply_vehicle_materials(wreck_meshes, unit_id)
    out_path = os.path.join(out_dir, "wreck_f00_000.png")
    bpy.context.scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    return out_path


def _material_cache_shader(cache, key):
    if key not in cache:
        cache[key] = render_team._shader(  # noqa: SLF001 -- intentional reuse, see module docstring.
            f"Mesh_{key.replace('.', '_')}", palette_linear(key)
        )
    return cache[key]


def apply_vehicle_materials(mesh_objs, unit_id):
    table = VEHICLE_ROLE_PALETTES.get(unit_id)
    if table is None:
        table = VEHICLE_ROLE_PALETTE_FALLBACK
        print(f"MESH_GATE_WARN: {unit_id}: not in VEHICLE_ROLE_PALETTES -- "
              f"coloured from the generic fallback table instead of its own tones")
    cache = {}
    for ob in mesh_objs:
        role = ob.get("rl_role")
        key = table.get(role)
        if key is None:
            raise SystemExit(
                f"{ob.name}: no vehicle palette key for rl_role {role!r} (unit "
                f"{unit_id!r}) -- VEHICLE_ROLE_PALETTES in tools/render_mesh_gate.py "
                f"must cover every role tools/vehicles/kit.py's ROLES can produce"
            )
        ob.data.materials.clear()
        ob.data.materials.append(_material_cache_shader(cache, key))


def apply_building_materials(mesh_objs, unit_id):
    wall_key = building_wall_key(unit_id)
    cache = {}
    for ob in mesh_objs:
        role = ob.get("rl_role")
        key = wall_key if role == "wall" else BUILDING_ROLE_PALETTE.get(role)
        if key is None:
            raise SystemExit(
                f"{ob.name}: no building palette key for rl_role {role!r} (unit "
                f"{unit_id!r}) -- BUILDING_ROLE_PALETTE in tools/render_mesh_gate.py "
                f"must cover every role tools/buildings/kit.py's ROLES can produce"
            )
        ob.data.materials.clear()
        ob.data.materials.append(_material_cache_shader(cache, key))


def render_one(glb_path, out_root):
    unit_id = os.path.splitext(os.path.basename(glb_path))[0]
    kind = mesh_kind(glb_path)
    if kind == "vfx":
        # Not a unit -- see this module's own docstring, "VFX is SKIPPED by
        # this gate entirely", for why no representative pose or silhouette
        # comparison applies. Prints through the existing MESH_GATE_WARN
        # channel (validate_mesh_assets.py already parses and surfaces it as
        # `[warn]`) rather than a new prefix that script would not read --
        # and, deliberately, neither MESH_GATE_OK nor MESH_GATE_FAIL: no PNG
        # is produced, so this id never enters the palette/framing/
        # silhouette checks either, which is the whole point of the skip.
        print(f"MESH_GATE_WARN: {unit_id}: vfx-class mesh -- skipped by this "
              f"gate (not a unit; see tools/render_mesh_gate.py's own docstring)")
        return
    if kind == "decor":
        # Also not a unit, same reasoning as vfx above: `decor-place.ts`
        # scatters these across open ground with no faction, no per-object
        # palette table, and nothing for this gate's "does this read as a
        # DIFFERENT unit" silhouette-collision check to mean anything against
        # -- a rock is not on anyone's roster. Rendering one through this
        # gate's infantry/vehicle/building path would also be actively wrong,
        # not merely pointless: `mesh_kind` used to fall through decor to
        # 'infantry' (the function's own default for an unrecognised
        # subdirectory) before this branch existed, which sent every decor
        # GLB into `apply_materials(mesh_objs, faction, casualty=False)` --
        # a table keyed by the INFANTRY role vocabulary (helmet/vest/skin/...)
        # that has no entry for `foliage`/`trunk`/`rock`/`sand` and raises.
        # `tools/validate_mesh_assets.py` runs the decor contract check
        # (zero materials, closed role set) directly against the raw GLB
        # bytes instead -- see that script's own decor branch.
        print(f"MESH_GATE_WARN: {unit_id}: decor-class mesh -- skipped by this "
              f"gate (not a unit; see tools/render_mesh_gate.py's own docstring)")
        return
    if kind == "props":
        # Same early return as decor, same reasoning: a jersey barrier or a
        # wrecked car has no faction and nothing for this gate's
        # unit-vs-unit silhouette collision check to mean anything against.
        # `apply_materials`'s role table is keyed by the infantry vocabulary
        # too, so rendering a prop through it would raise the same way a
        # decor mesh once did. `tools/validate_mesh_assets.py`'s
        # `check_prop_meshes` runs the prop contract (zero materials, closed
        # `PROP_ROLES` set, per-kind triangle cap) directly against the raw
        # GLB bytes instead -- see that script's own props branch.
        print(f"MESH_GATE_WARN: {unit_id}: props-class mesh -- skipped by this "
              f"gate (not a unit; see tools/render_mesh_gate.py's own docstring)")
        return
    if kind == "campaign":
        # Also not a unit, and additionally the one kind whose palette check
        # could not be applied even in principle: the asset's subject is
        # biome, which is colour at a constant normal, and the ramp this gate
        # would repaint it with is indexed BY normal. See the module
        # docstring's "Campaign maps" bullet. Contract-checked from the raw
        # GLB bytes by tools/validate_mesh_assets.py instead.
        print(f"MESH_GATE_WARN: {unit_id}: campaign-class mesh -- skipped by this "
              f"gate (not a unit; see tools/render_mesh_gate.py's own docstring)")
        return
    if kind == "backdrop":
        # A landform, not a unit, and colour at a constant normal: see the
        # module docstring's "Backdrop kits" bullet. Contract-checked from
        # the raw GLB bytes by tools/validate_mesh_assets.py instead.
        print(f"MESH_GATE_WARN: {unit_id}: backdrop-class mesh -- skipped by this "
              f"gate (not a unit; see tools/render_mesh_gate.py's own docstring)")
        return
    glb_json = read_glb_json(glb_path)
    skinned = is_skinned(glb_json)
    if skinned != (kind == "infantry"):
        print(f"MESH_GATE_WARN: {unit_id}: kind={kind!r} (from its path) but "
              f"skins={skinned!r} (from its content) -- these normally agree")

    wipe_scene()
    # Blender's glTF importer gives every bone a display shape, a mesh object named 'Icosphere'. It is not in the file
    # (no GLB here has such a node), has no `rl_role`, and was culled below with a warning on all 31 rigged files, which
    # hid what that warning is for: a real stray mesh in an export. The importer is told not to make it (GH-2955 round 3).
    gltf_opts = {"disable_bone_shape": True} if "disable_bone_shape" in bpy.ops.import_scene.gltf.get_rna_type().properties.keys() else {}
    bpy.ops.import_scene.gltf(filepath=glb_path, import_scene_extras=True, **gltf_opts)

    # A team's kit (GH-826) is stashed BEFORE the cull below, which would
    # delete it as import noise (a kit node has no `rl_role`), and the shipped
    # render is the squad at tier 0.
    team_kit_stashed = stash_team_kit() if kind == "infantry" else []

    stray = cull_unroled_meshes()
    if stray:
        print(f"MESH_GATE_WARN: {unit_id}: dropped {len(stray)} unroled mesh "
              f"object(s) before rendering: {stray}")

    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not mesh_objs:
        raise SystemExit(f"{unit_id}: no mesh geometry after import -- nothing to render")

    stashed = []
    kit_stashed = []
    if kind == "infantry":
        faction, sheet = team_registry_entry(unit_id)
        if faction is None:
            faction = "kdf"
            print(f"MESH_GATE_WARN: {unit_id}: not found in tools/units/teams.py "
                  f"TEAMS -- faction defaulted to 'kdf' rather than guessed correctly")
        if sheet:
            print(f"MESH_GATE_SHEET: {unit_id} {sheet}")
        render_team.apply_materials(mesh_objs, faction, casualty=False)
        apply_idle_pose()
    elif kind == "vehicle":
        # BEFORE materials and before framing, both of which would otherwise
        # take the wreck into account -- see `hide_death_root`'s own docstring
        # for why `hide_render` alone does not do it.
        # Contract v7 (running gear): BEFORE anything is hidden or repainted,
        # the importer must have read the two custom attributes the file
        # carries. A GLB Blender cannot read stops this vehicle's renders
        # here, by name, rather than rendering a stand-in that looks right.
        check_running_gear_import(glb_json, unit_id)
        mesh_objs, kit_stashed = hide_kit_parts(mesh_objs)
        if kit_stashed:
            print(f"MESH_GATE_WARN: {unit_id}: hid {len(kit_stashed)} kit_* "
                  f"object(s) from the shipped and wreck renders")
        mesh_objs, stashed = hide_death_root(mesh_objs, glb_path)
        print(f"MESH_GATE_WARN: {unit_id}: hid {len(stashed)} death-root "
              f"object(s) for the live render: {[o.name for o, _ in stashed]}")
        if not mesh_objs:
            raise SystemExit(
                f"{unit_id}: every mesh object is under {DEATH_ROOT_NAME!r} -- "
                f"nothing live left to render")
        apply_vehicle_materials(mesh_objs, unit_id)
    else:
        apply_building_materials(mesh_objs, unit_id)

    cam = build_rig(SIZE)
    bpy.context.scene.cycles.samples = SAMPLES
    if kind == "infantry":
        # Standing/kneeling figures are mostly vertical surface and render
        # near-black under the bare key+fill rig alone -- the same finding
        # tools/render_team.py's own AMBIENT comment records. Reuse its
        # tuned values rather than re-deriving them.
        bg = bpy.context.scene.world.node_tree.nodes["Background"]
        bg.inputs[0].default_value = render_team.AMBIENT_COLOR
        bg.inputs[1].default_value = render_team.AMBIENT

    lo, hi = world_bounds()
    frame_camera(cam, lo, hi)

    out_dir = os.path.join(out_root, unit_id)
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "idle_f00_000.png")
    bpy.context.scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    print(f"MESH_GATE_OK: {unit_id} ({kind}) -> {out_path}")

    if team_kit_stashed:
        for name, path in render_infantry_kit(unit_id, faction, team_kit_stashed, cam, out_dir):
            print(f"MESH_GATE_OK: {unit_id} (infantry-kit {name}) -> {path}")

    if kit_stashed:
        # Between the shipped render and the wreck, and it hands the scene
        # back with the kit unlinked and the camera re-fitted to the live
        # bounds -- see `render_vehicle_kit`'s docstring.
        for name, path in render_vehicle_kit(unit_id, kit_stashed, cam, out_dir):
            print(f"MESH_GATE_OK: {unit_id} ({kind}-kit {name}) -> {path}")

    if stashed:
        # SECOND render, same camera, same rig, same palette table: the wreck
        # with the live half hidden. Deliberately after the live one and
        # after `frame_camera`, so the only thing that differs between the
        # two photographs is which half of the file is visible -- which is
        # what makes `IoU(live, wreck)` a measurement of the recipe rather
        # than of two croppings.
        wreck_path = render_vehicle_wreck(unit_id, stashed, out_dir)
        print(f"MESH_GATE_OK: {unit_id} ({kind}-wreck) -> {wreck_path}")


def main():
    global VEHICLES_DIR
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if "--vehicles-dir" in argv:
        vi = argv.index("--vehicles-dir")
        VEHICLES_DIR = os.path.abspath(argv[vi + 1])
        if not os.path.isdir(VEHICLES_DIR):
            raise SystemExit(f"--vehicles-dir {VEHICLES_DIR}: not a directory")
        argv = argv[:vi] + argv[vi + 2:]
    if "--out" not in argv:
        raise SystemExit("usage: blender -b -P tools/render_mesh_gate.py -- --out <dir> "
                         "[--vehicles-dir <dir>] [glb ...]")
    out_idx = argv.index("--out")
    out_root = argv[out_idx + 1]
    paths = argv[:out_idx] + argv[out_idx + 2:]
    paths = [p for p in paths if p]
    if not paths:
        paths = discover_glbs()
    if not paths:
        print("no glb files found under art/meshes -- nothing to render")
        return

    failures = []
    for path in paths:
        try:
            render_one(path, out_root)
        except (Exception, SystemExit) as exc:  # noqa: BLE001 -- one bad mesh must not sink the batch.
            unit_id = os.path.splitext(os.path.basename(path))[0]
            print(f"MESH_GATE_FAIL: {unit_id}: {exc}")
            failures.append(unit_id)

    if failures:
        print(f"MESH_GATE_SUMMARY: {len(paths) - len(failures)}/{len(paths)} rendered, "
              f"failed: {failures}")
    else:
        print(f"MESH_GATE_SUMMARY: {len(paths)}/{len(paths)} rendered")


if __name__ == "__main__":
    main()
