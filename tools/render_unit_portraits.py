"""Unit portraits (GH-153 / S3a): one three-quarter, garage-lit still per unit.

    blender -b -P tools/render_unit_portraits.py -- --only=inf_squad,mbt_lavi,recon_drone

Numbers: docs/superpowers/specs/2026-10-01-unit-portraits-numbers.md (approved
1 Oct). Every constant below carries its row number from that table.

Colour is read from the game, never copied: `tools/src/portrait-roles.ts`
dumps `liftTone(rampFor*Role(...))` (what `rampMaterial` paints) to JSON and
this script reads that file (`--roles`, regenerated on every run by
`pnpm`'s tsx when `--roles` is not given). A mesh whose GLB material carries a
base-colour image keeps its bake (spec row 6), per mesh, exactly as the
renderer does (`mesh-vehicle.ts`, `mesh-unit.ts`).

Forward is glTF +X, which the importer leaves as Blender +X (Y-up -> Z-up
touches only Y and Z), so the unit's forward vector is (cos t, sin t, 0).
The camera sits on Blender -Y; screen-right is +X. The unit is turned so its
forward points toward the camera, 35 degrees off the camera axis, to screen
LEFT (row 1).

Deterministic: no random source, no `mathutils.noise`; the fit loop is a fixed
number of rounds. Writes the 512 px master (art/portraits/masters/, not
shipped) and the 192 px shipped PNG (Lanczos on premultiplied alpha) under
assets/ui/portraits/units/, which `packages/app/src/ui/portrait.ts` globs.
No --only renders the full KDF + Sarim roster (34 types: every unit
but `civilians`, which has no GLB).

Two variants (`--variant=team|lead|both`, default both):

- `team`: the whole team as the GLB lays it out (spec row 3). Drawn in every
  slot larger than a chip: the HUD card, the dock tile, the brigade screen.
- `lead`: figure teams only. ONE figure, the team's front man, for the HUD
  selection chip (40 px; the lead's call, 2 Oct: "at <= 48 px, infantry teams
  show one figure"). Written to `units/lead/` and `masters/lead/`. Same angles,
  same lights, same 88% longer-axis fill, fitted to that figure alone.

  Which figure: the rig binds each figure rigidly to its own root bone
  (`<prefix>_root`, plus `<prefix>w_root` for a figure with a second pose
  root and `<prefix>_death_root`), and every role mesh is shared across the
  team, so a figure is the set of vertices whose bone descends from a root
  with its prefix. The FRONT figure is the one whose root stands furthest
  along the unit's own forward (+X) -- the point man, the gunner -- with a
  tie broken by which is nearer the camera. Everything else, the shared
  `prop` root included (a mortar tube, an ATGM tripod), is deleted before the
  fit, so the framing sees one man.
"""
import hashlib
import json
import math
import os
import subprocess
import sys

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)

# --- the approved numbers (spec rows) ------------------------------------
TURN_DEG = 35.0            # 1  forward turned off the camera axis, nose screen-left
FOV_DEG = 30.0             # 4  vertical
ELEV_FIGURE_DEG = 12.0     # 4
ELEV_VEHICLE_DEG = 18.0    # 4  vehicles and air
# 5  per-class fill rule: (axis, fraction). Figures: longer axis at 88%.
#    Vehicles and air (lead, 1 Oct): silhouette WIDTH at 92%, so a hull or a
#    drone reads at a 40 px chip; its height is whatever the width leaves.
FILL_RULE = {"figure": ("longer", 0.88), "vehicle": ("width", 0.92)}
KEY_ENERGY = 3.2           # 7
KEY_AZ_DEG, KEY_EL_DEG = 40.0, 50.0       # 7  screen-left, up
KEY_HEX = "#F2E8D5"        # limestone.0
SUN_ANGLE_DEG = 1.5        # 7  dimetric.SUN_ANGLE
FILL_ENERGY = 0.7          # 8
FILL_AZ_DEG, FILL_EL_DEG = 55.0, 20.0     # 8  screen-right, up
FILL_HEX = "#A9C4D1"       # water.0
SKY_HEX = "#A9C4D1"        # 9  water.0
BOUNCE_HEX = "#96703C"     # 9  dust.4
HEMI_INTENSITY = 0.7       # 9  three.js units
# three's Lambert is albedo/pi * irradiance; a Blender world of radiance L
# lights a diffuse surface albedo * L. The same light is therefore L = I / pi.
AMBIENT_STRENGTH = HEMI_INTENSITY / math.pi
EXPOSURE_EV = 0.14         # 12 (1.1 as EV: log2(1.1) = 0.1375)
SAMPLES = 64               # 13
FILTER_PX = 1.5            # 13
MASTER_PX = 512            # 14
SHIPPED_PX = 192           # 14
ROUGHNESS = 0.85           # 6  WORLD_ROUGHNESS
FIT_ROUNDS = 24

# Figure teams live in meshes/ itself, vehicles and air in meshes/vehicles/.
FIGURES = {"inf_squad", "inf_grenadier", "at_team", "mortar_team", "sniper_team", "demo_squad",
           "breach_team", "yahalom_squad", "recon_zikit", "at_nlos_team",
           "atgm_cell", "manpad_team", "recoilless_team", "sarim_rifles",
           # A3.3 step 1 (4 Oct): the six enemy rigs that fell back to a
           # sprite crop. `moto_rpg` is a rigged GLB (bike + riders on the
           # faction ramp, `mesh-catalogue.ts`), so it lives here, not in
           # vehicles/.
           "militia_cell", "rpg_team", "mortar_crew", "charge_squad",
           "moto_rpg", "digger_crew",
           # GH-707 P2 (22 Oct): the wounded pair, one man on his front each. No `idle`:
           # `pose_idle` falls back to `idleWounded`.
           "wounded_kdf", "wounded_sarim",
           # GH-707 P2 (22 Oct): the Nemala Medic Team. Two figures, so it has a `lead`
           # portrait; its litter and casualty are scale 0 in `idle`.
           "inf_medic_squad",
           # GH-709 Phase 8: the Chadaf recon robot is a rigged walker in
           # meshes/ itself, one figure on `dog_root`.
           "ugv_recon_dog",
           # GH-2841: the three officer teams (held art; not in ROSTER until
           # their unit types land, so name them with --only).
           "officer_infantry", "officer_fires", "officer_engineer"}
ENEMY_FIGURES = {"atgm_cell", "manpad_team", "recoilless_team", "sarim_rifles",
                 "militia_cell", "rpg_team", "mortar_crew", "charge_squad",
                 "moto_rpg", "digger_crew", "wounded_sarim"}
# Figure rigs with ONE figure root: the `lead` variant would duplicate the
# team picture (and `isolate_lead` refuses it), so they ship the team picture
# only and the chip falls back to it, as a vehicle's does. `moto_rpg` binds
# bike, rider and gunner to the single `m_root`; `digger_crew` is one man
# (`dig_root` plus its second pose root `digw_root`); `ugv_recon_dog` is one
# robot on `dog_root` (plus its `dog_death_root`).
NO_LEAD = {"moto_rpg", "digger_crew", "wounded_kdf", "wounded_sarim", "ugv_recon_dog"}
ROSTER = (
    # KDF (27)
    "inf_squad,inf_grenadier,at_team,mortar_team,sniper_team,demo_squad,breach_team,yahalom_squad,recon_zikit,inf_medic_squad,at_nlos_team,"
    "mbt_lavi,mbt_lavi_camo,ifv_namer,apc_eitan,apc_kipod,jeep_shoded,scout_shachaf,dozer_d9,spg_long_range,spg_cluster,aa_remetz,"
    "heli_peten,heli_peten_gunship,attack_drone,recon_drone,ugv_recon_dog,"
    # Sarim (16)
    "sarim_rifles,atgm_cell,manpad_team,recoilless_team,rocket_battery,loiter_drone,drone_swarm,"
    "militia_cell,rpg_team,mortar_crew,charge_squad,moto_rpg,digger_crew,"
    "technical,gun_truck,paramotor"
)
OUT_DIR = os.path.join(REPO, "art", "portraits")          # masters (not shipped)
SHIP_DIR = os.path.join(REPO, "assets", "ui", "portraits", "units")  # shipped 192 px
LEAD_SUBDIR = "lead"


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = {"only": ROSTER, "source": "assets",
            "roles": "", "out": OUT_DIR, "ship": SHIP_DIR, "variant": "both"}
    for a in argv:
        k, _, v = a.lstrip("-").partition("=")
        args[k] = v
    return args


def srgb_to_linear(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (1.0,)


def glb_path(unit, source):
    sub = "" if unit in FIGURES else "vehicles"
    return os.path.join(REPO, source, "meshes", sub, f"{unit}.glb")


def import_unit(unit, source):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    path = glb_path(unit, source)
    try:
        bpy.ops.import_scene.gltf(filepath=path, import_scene_extras=True)
        used = source
    except Exception as exc:  # Draco decoder missing, etc.
        if source == "art":
            raise
        print(f"WARN: {unit}: {source}/ import failed ({exc}); falling back to art/")
        bpy.ops.wm.read_factory_settings(use_empty=True)
        path = glb_path(unit, "art")
        bpy.ops.import_scene.gltf(filepath=path, import_scene_extras=True)
        used = "art"
    return path, used


def drop_dead_geometry(unit):
    """The wreck and death subtrees (`death_root`, `<prefix>_death_root`) are
    scaled to 0 by `idle`, which collapses their meshes to a point at the
    origin and wrecks the framing. Unlinked, as the mesh gate does; and so is
    any `kit_*` part."""
    for o in list(bpy.context.scene.objects):
        if o.type == "MESH" and o.get("rl_role") is None:
            bpy.data.objects.remove(o, do_unlink=True)  # importer's stray icosphere
    # A vehicle's upgrade kit (`kit_*`, contract v5) is not the portrait's
    # vehicle: the portrait is the tier-0 unit. Unlinked the same way.
    roots = [o for o in bpy.context.scene.objects
             if o.name.endswith("death_root") or o.name.startswith("kit_")]
    for root in roots:
        for o in [root] + list(root.children_recursive):
            for c in list(o.users_collection):
                c.objects.unlink(o)


def pose_idle():
    # The wounded have no `idle`; the lying pose the game draws a still casualty in is
    # `idleWounded` (`rescue-pose.ts`'s `woundedIdle`).
    action = bpy.data.actions.get("idle") or bpy.data.actions.get("idleWounded")
    armatures = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    if action is None:
        raise SystemExit("no `idle` clip -- spec row 2 poses every unit from it")
    for obj in armatures:
        if obj.animation_data is None:
            obj.animation_data_create()
        obj.animation_data.action = action
        obj.animation_data.action_slot = action.slots[0] if action.slots else None
    bpy.context.scene.frame_set(int(action.frame_range[0]))
    bpy.context.view_layer.update()


def has_bake(mat):
    return bool(mat and mat.use_nodes and any(n.type == "TEX_IMAGE" and n.image
                                              for n in mat.node_tree.nodes))


def flat_material(cache, hexv):
    if hexv not in cache:
        m = bpy.data.materials.new(f"portrait_{hexv}")
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        b = nt.nodes.new("ShaderNodeBsdfPrincipled")
        b.inputs["Base Color"].default_value = srgb_to_linear(hexv)
        b.inputs["Roughness"].default_value = ROUGHNESS
        b.inputs["Metallic"].default_value = 0.0
        o = nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(b.outputs["BSDF"], o.inputs["Surface"])
        cache[hexv] = m
    return cache[hexv]


def paint(unit, table):
    cache, report = {}, {"baked": 0, "flat": 0}
    roles = (table["figure_enemy" if unit in ENEMY_FIGURES else "figure"]
             if unit in FIGURES else table[unit])
    for ob in [o for o in bpy.context.scene.objects if o.type == "MESH"]:
        mats = [s.material for s in ob.material_slots]
        if mats and all(has_bake(m) for m in mats):
            for m in mats:
                bsdf = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
                if bsdf is not None:
                    if not bsdf.inputs["Roughness"].is_linked:
                        bsdf.inputs["Roughness"].default_value = ROUGHNESS
                    if not bsdf.inputs["Metallic"].is_linked:
                        bsdf.inputs["Metallic"].default_value = 0.0
            report["baked"] += 1
            continue
        role = ob.get("rl_role")
        hexv = roles.get(role)
        if hexv is None:
            raise SystemExit(f"{unit}: {ob.name}: no game colour for role {role!r}")
        ob.data.materials.clear()
        ob.data.materials.append(flat_material(cache, hexv))
        report["flat"] += 1
    return report


def mesh_objects():
    return [o for o in bpy.context.scene.objects if o.type == "MESH"]


def posed_points():
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in mesh_objects():
        eo = o.evaluated_get(dg)
        me = eo.to_mesh()
        mw = eo.matrix_world
        pts.extend(mw @ v.co for v in me.vertices)
        eo.to_mesh_clear()
    return pts


def dir_toward(az_deg, el_deg, screen_left):
    """Direction TOWARD a light. Azimuth is measured from the camera axis
    (toward the camera, Blender -Y); `screen_left` is -X."""
    az, el = math.radians(az_deg), math.radians(el_deg)
    sx = -1.0 if screen_left else 1.0
    return Vector((sx * math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))


def aim(obj, toward_light):
    """Sun lamps shine along their local -Z."""
    obj.rotation_euler = (-toward_light).to_track_quat("-Z", "Y").to_euler()


def build_scene(elev_deg):
    sc = bpy.context.scene
    coll = sc.collection
    sc.render.engine = "BLENDER_EEVEE"
    sc.eevee.taa_render_samples = SAMPLES
    sc.eevee.use_shadows = True
    sc.render.filter_size = FILTER_PX
    sc.render.resolution_x = sc.render.resolution_y = MASTER_PX
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    sc.view_settings.exposure = EXPOSURE_EV

    for name, energy, hexv, az, el, left in (
        ("KEY", KEY_ENERGY, KEY_HEX, KEY_AZ_DEG, KEY_EL_DEG, True),
        ("FILL", FILL_ENERGY, FILL_HEX, FILL_AZ_DEG, FILL_EL_DEG, False),
    ):
        ld = bpy.data.lights.new(name, "SUN")
        ld.energy = energy
        ld.color = srgb_to_linear(hexv)[:3]
        ld.angle = math.radians(SUN_ANGLE_DEG)
        lo = bpy.data.objects.new(name, ld)
        coll.objects.link(lo)
        aim(lo, dir_toward(az, el, left))

    # Row 9: a hemisphere -- sky above, bounce below -- as a world gradient.
    world = bpy.data.worlds.new("portrait_world")
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    rng = nt.nodes.new("ShaderNodeMapRange")
    rng.inputs["From Min"].default_value = -1.0
    rng.inputs["From Max"].default_value = 1.0
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["A"].default_value = srgb_to_linear(BOUNCE_HEX)
    mix.inputs["B"].default_value = srgb_to_linear(SKY_HEX)
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = AMBIENT_STRENGTH
    out = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(coord.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], rng.inputs["Value"])
    nt.links.new(rng.outputs["Result"], mix.inputs["Factor"])
    nt.links.new(mix.outputs["Result"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    sc.world = world

    cd = bpy.data.cameras.new("CAM")
    cd.type = "PERSP"
    cd.sensor_fit = "VERTICAL"
    cd.angle_y = math.radians(FOV_DEG)
    cd.clip_start, cd.clip_end = 0.05, 500.0
    cam = bpy.data.objects.new("CAM", cd)
    coll.objects.link(cam)
    sc.camera = cam
    el = math.radians(elev_deg)
    view_back = Vector((0.0, -math.cos(el), math.sin(el)))   # target -> camera
    cam.rotation_euler = view_back.to_track_quat("Z", "Y").to_euler()
    return cam, view_back


def turn_unit():
    """Spin every root about world Z so forward (+X) points at the camera,
    TURN_DEG off its axis, toward screen-left (-X)."""
    theta = math.atan2(-math.cos(math.radians(TURN_DEG)), -math.sin(math.radians(TURN_DEG)))
    roots = [o for o in bpy.context.scene.objects if o.parent is None and o.type in {"EMPTY", "ARMATURE", "MESH"}]
    # About the WORLD ORIGIN, not each root's own: a root that sits off the origin (a `turret_pivot` carrying
    # its turret, E6 chunk A2's 1.4 m aft of centre) would otherwise spin in place while the hull turns round
    # the origin, and its children would draw several metres off the vehicle. Roots at the origin (every other
    # mesh, every armature) come out as before.
    turn = Matrix.Rotation(theta, 4, "Z")
    for r in roots:
        r.rotation_mode = "XYZ"
        r.matrix_world = turn @ r.matrix_world
    bpy.context.view_layer.update()
    return math.degrees(theta)


def figure_roots(arm):
    """Candidate figure prefixes: top-level `<prefix>_root` bones, excluding
    death roots, the shared `prop`, and a `<prefix>w_root` second pose root
    whose `<prefix>` is already a candidate."""
    names = [b.name for b in arm.data.bones if b.parent is None]
    prefixes = [n[:-len("_root")] for n in names
                if n.endswith("_root") and "death" not in n]
    return [p for p in prefixes if not (p.endswith("w") and p[:-1] in prefixes)]


def root_of(bone):
    while bone.parent is not None:
        bone = bone.parent
    return bone.name


def isolate_lead(unit, view_back):
    """Delete every vertex that does not belong to the front figure. Returns
    the kept prefix. Raises if the rig has fewer than two figures, since a
    'lead' portrait of a one-man rig would silently duplicate the team one."""
    import bmesh
    arms = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    if len(arms) != 1:
        raise SystemExit(f"{unit}: lead variant expects one armature, found {len(arms)}")
    arm = arms[0]
    prefixes = figure_roots(arm)
    if len(prefixes) < 2:
        raise SystemExit(f"{unit}: lead variant needs >= 2 figures, found {prefixes}")
    fwd = arm.matrix_world.to_3x3() @ Vector((1.0, 0.0, 0.0))
    def key(p):
        head = arm.matrix_world @ arm.data.bones[f"{p}_root"].head_local
        return (round(head.dot(fwd), 4), round(head.dot(view_back), 4))
    lead = max(prefixes, key=key)
    others = [p for p in prefixes if p != lead]

    def keep(root_name):
        if not root_name.startswith(lead):
            return False
        # `f1` must not keep `f10`: what follows the prefix is `_` or `w_`.
        rest = root_name[len(lead):]
        return rest.startswith("_") or rest.startswith("w_")

    kept = 0
    for ob in mesh_objects():
        groups = {g.index: g.name for g in ob.vertex_groups}
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        deform = bm.verts.layers.deform.active
        doomed = []
        for v in bm.verts:
            w = v[deform] if deform is not None else {}
            if not w:
                doomed.append(v)
                continue
            gi = max(w.keys(), key=lambda k: w[k])
            name = groups.get(gi)
            bone = arm.data.bones.get(name) if name else None
            if bone is None or not keep(root_of(bone)):
                doomed.append(v)
        bmesh.ops.delete(bm, geom=doomed, context="VERTS")
        kept += len(bm.verts)
        bm.to_mesh(ob.data)
        bm.free()
        ob.data.update()
    bpy.context.view_layer.update()
    if kept == 0:
        raise SystemExit(f"{unit}: lead figure {lead!r} owns no vertices")
    print(f"LEAD: {unit}: kept {lead!r} ({kept} verts), dropped {others}")
    return lead


def fit(cam, view_back, rule):
    sc = bpy.context.scene
    pts = posed_points()
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    target = (lo + hi) * 0.5
    dist = (hi - lo).length * 2.0
    right = Vector((1.0, 0.0, 0.0))
    up = view_back.cross(right).normalized() * -1.0
    up = (Vector((0, 0, 1)) - view_back * view_back.z).normalized()
    half = math.tan(math.radians(FOV_DEG) / 2.0)
    box = None
    for _ in range(FIT_ROUNDS):
        cam.location = target + view_back * dist
        bpy.context.view_layer.update()
        ndc = [world_to_camera_view(sc, cam, p) for p in pts]
        x0, x1 = min(n.x for n in ndc), max(n.x for n in ndc)
        y0, y1 = min(n.y for n in ndc), max(n.y for n in ndc)
        box = (x0, x1, y0, y1)
        target = target + right * ((x0 + x1) / 2 - 0.5) * 2 * half * dist \
            + up * ((y0 + y1) / 2 - 0.5) * 2 * half * dist
        axis, frac = rule
        # "width" never crops: a vehicle taller than it is wide in the frame (GH-709's
        # spg_cluster, its gun laid at 50 degrees, read 1.086 of the frame high at
        # width 0.92) is fitted on its height instead. Every other shipped vehicle
        # reads at most 0.894 high at width 0.92, so none of them moves.
        extent = (x1 - x0) if axis == "width" and (y1 - y0) <= (x1 - x0) else max(x1 - x0, y1 - y0)
        dist *= extent / frac
    cam.location = target + view_back * dist
    bpy.context.view_layer.update()
    ndc = [world_to_camera_view(sc, cam, p) for p in pts]
    box = (min(n.x for n in ndc), max(n.x for n in ndc), min(n.y for n in ndc), max(n.y for n in ndc))
    return box


def downsample(master, shipped):
    code = (
        "from PIL import Image;import sys;"
        "im=Image.open(sys.argv[1]).convert('RGBa').resize((%d,%d),Image.LANCZOS).convert('RGBA');"
        "im.save(sys.argv[2],optimize=True)" % (SHIPPED_PX, SHIPPED_PX)
    )
    subprocess.run(["python3", "-c", code, master, shipped], check=True)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        h.update(f.read())
    return h.hexdigest()


def main():
    args = parse_args()
    units = [u for u in args["only"].split(",") if u]
    roles_path = args["roles"]
    if not roles_path:
        roles_path = os.path.join(REPO, "art", "portraits", ".roles.json")
        os.makedirs(os.path.dirname(roles_path), exist_ok=True)
        vehicles = [u for u in units if u not in FIGURES]
        subprocess.run(["npx", "tsx", "src/portrait-roles.ts", roles_path, *vehicles],
                       cwd=os.path.join(REPO, "tools"), check=True)
    table = json.load(open(roles_path))
    variants = {"team": ["team"], "lead": ["lead"], "both": ["team", "lead"]}[args["variant"]]
    for v in variants:
        sub = "" if v == "team" else LEAD_SUBDIR
        os.makedirs(os.path.join(args["out"], "masters", sub), exist_ok=True)
        os.makedirs(os.path.join(args["ship"], sub), exist_ok=True)

    for unit in units:
        for variant in variants:
            if variant == "lead" and (unit not in FIGURES or unit in NO_LEAD):
                continue
            render_one(unit, variant, args, table)
    if args["ship"] == SHIP_DIR:
        subprocess.run(["python3", os.path.join(HERE, "portrait_manifest.py")], check=True)


def render_one(unit, variant, args, table):
    sub = "" if variant == "team" else LEAD_SUBDIR
    masters = os.path.join(args["out"], "masters", sub)
    shipped = os.path.join(args["ship"], sub)
    path, used = import_unit(unit, args["source"])
    drop_dead_geometry(unit)
    pose_idle()
    report = paint(unit, table)
    elev = ELEV_FIGURE_DEG if unit in FIGURES else ELEV_VEHICLE_DEG
    cam, view_back = build_scene(elev)
    yaw = turn_unit()
    lead = isolate_lead(unit, view_back) if variant == "lead" else None
    rule = FILL_RULE["figure" if unit in FIGURES else "vehicle"]
    box = fit(cam, view_back, rule)
    m = os.path.join(masters, f"{unit}.png")
    bpy.context.scene.render.filepath = m
    bpy.ops.render.render(write_still=True)
    s = os.path.join(shipped, f"{unit}.png")
    downsample(m, s)
    meta = {"unit": unit, "variant": variant, "source": os.path.relpath(path, REPO),
            "source_sha256": sha256(path),
            "yaw_deg": round(yaw, 3), "elevation_deg": elev, "fov_deg": FOV_DEG,
            "fill": list(rule), "ndc_box": [round(v, 4) for v in box], "materials": report}
    if lead is not None:
        meta["lead_figure"] = lead
    json.dump(meta, open(os.path.join(masters, f"{unit}.json"), "w"), indent=2)
    print(f"PORTRAIT_OK: {unit} [{variant}] src={meta['source']} baked={report['baked']} "
          f"flat={report['flat']} box={meta['ndc_box']} -> {m}")


if __name__ == "__main__":
    main()
