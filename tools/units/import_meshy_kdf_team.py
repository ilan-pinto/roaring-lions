"""Build a two-man KDF team GLB from ONE Meshy A-pose figure WITH ITS BAKE,
through rig.py.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        --python tools/units/import_meshy_kdf_team.py -- at_team
    ... -- demo_squad
    ... -- all

Writes `art/meshes/at_team.glb` and `art/meshes/demo_squad.glb` -- GH-286
batch B0b (`docs/art/meshy-prompts-units.md` sections 3-4, style bible
sections 4-7). Owner of both files in `rig.TEAM_MESH_OWNER`, so
`export_mesh_team.py -- all` skips them.

SOURCES (`art/meshy/<team>-20260930-<task>/model.glb`: Meshy text-to-3d
preview in `--pose a-pose`, refined with a 2k bake, then REMESHED at 2,000
tris -- the remesh keeps the refine's bake, measured on both figures):

  at_team     preview 01a0f2fa-3d74-7553-8559-fc36a338cd92
              refine  01a0f2fb-2e11-70ac-8034-d21b9b58d534
              remesh  01a0f2fd-1f66-779a-9a23-370974ee442a   (2,051 tris)
  demo_squad  preview 01a0f2fb-6ba7-7245-9bd0-22edca38a2a6
              refine  01a0f2fc-8731-76a4-af00-4d4805d08fb1
              remesh  01a0f302-184a-701e-a5c6-daa76f54f83f   (2,061 tris)

AI-generated (Meshy), disclosed per CONTRIBUTING.md.

## The path: cut into rig.py's parts, rigid-bound, rig.py's own clips

The shipped Meshy infantry (`meshy_soldier`, `sarim_rifles`, `rpg_team`)
were SUPPLIED as rigged bipeds with clips and their importers retarget those.
These two figures come from `pnpm meshy`, which has no `rig` command, and a
headless session cannot drive the Meshy web UI; the bible's step 5 (a bought
humanoid rig, 5 credits) is therefore NOT taken and not needed: the remesh
goes through `tools/units/rig.py` exactly as a `kit.py` figure does. It is
CUT into rigid parts at rig.py's own joints, each part is named
`{prefix}_{suffix}` with a suffix from `PART_BONE`, `rig.rig_parts` binds one
part to one bone, and every clip is rig.py's own keyframe table
(`build_idle_clip`, `build_move_clip`, `build_fire_clip`, `build_death_clip`).
No hand-posing, no weight painting. Where a rigid cut opens a seam a
`kit.blob` joint hides it -- and on a TEXTURED figure the blob is given the
bake too: its UVs are pinned to the centroid UV of the nearest face of the
part it covers, so it takes that part's own baked colour and the whole role
exports as ONE primitive with ONE material (a blob left bare would either
split the role into two primitives or sample texel (0,0)).

This is the B2 method (`tools/units/import_meshy_crew_team.py`, the Sarim
crews, on branch art/a31-b2 at the time of writing) with the texture carried
through; the two files are siblings and should fold into one once both are
on main. B5 (GH-179, 2026-10-01) took the third KDF team, `breach_team`,
through the crew importer rather than this one: that file carries the B3/B4
measured elbow cut, the posed corpse and the per-side arms-on-torso rule the
breach preview needed, and a KDF head is one `HEAD_ROLE` entry there. This
file still owns `at_team` and `demo_squad`.

## What ships as texture

The remesh arrives with a 2048 base colour, a 2048 normal and a 4096
metallic-roughness map. Only the base colour ships, downscaled to 1024 and
re-encoded as JPEG q85 -- the infantry numbers table's "ask 2048, ship 1024"
(a 25 px figure resolves none of the rest, and the vehicle rule "dont drop
resolution" was given for hulls a player zooms into). The kit weapons
(`kit.launcher`, `kit.binoculars`, `kit.demo_charge`, `kit.cable_spool`,
`rig._weapon_parts`) stay untextured and take the faction ramp at runtime:
`buildMeshUnitTemplate` decides per MESH, so a textured `uniform` beside a
palette `weapon` in one GLB is the designed shape, and the team must be in
`TEXTURED_INFANTRY_TYPES` / `TEXTURED_INFANTRY_EXEMPT` or the loader throws.

## The cut, measured on each remesh rather than assumed

The A-pose figure faces -Y in the source (probed on both: the toes' centroid
sits forward of the shins' along -Y), so it takes one +90 degree Z rotation
to face +X. Heights are fractions of the figure's own height `H`
(anthropometric): ankle 0.045, boot top 0.09, knee 0.285, crotch 0.47 (the
scan is logged beside it), belt = crotch + 0.08, neck base 0.83, chin 0.87.
The arm root is the torso half-width at the armpit, 0.105 H; the shoulder is
the centroid of the arm-root ring above the hip pouches; the elbow sits 0.42
of the way from that ring to the fingertips. The A-pose arms are hung at
`ARM_HANG_DEG` from vertical by one rigid rotation about the shoulder ring --
rest geometry, like kit's contrapposto, not a pose -- and a deltoid blob
covers the wedge. The kneeling figure is the same parts re-arranged rigidly
onto a kneel (see `_kneel`), every angle solved from the figure's own segment
lengths.

## Roles

`boot` below the boot top; `face` the forward strip of the head between 0.88
and 0.955 H; `uniform` everything else -- helmet, neck, carrier, trousers:
on a textured figure the role only has to be in the closed set, the bake
says what colour it is. `weapon`/`metal`/`charge` are the kit parts.

## What each team carries, from `tools/units/teams.py` and `rig.py`

  at_team     at_fire STANDING at (0.24, -0.30) (spike-walk, 6 Oct; he
              knelt in every clip until then, `move` included), the Spike on
              his forearm_L, seated ON his right (-y) shoulder beside the head
              (GH-1847; the left until then), its side CLU at his eye, with a
              pistol grip and support handle and both
              arms re-seated on them (`_shoulder_launcher`, at a drop of 0),
              NOT at `rig._at_extras`' centre-line anchor, which on this
              figure ran through his head. That seat is the AIM; the motion
              pass carries it on the shoulder in `idle`/`move` and kneels him on
              the sim's brace (`tools/src/meshes/motion/hold.ts`, kind
              'spike'). at_spot standing at (-0.32, 0.34) with
              `kit.binoculars` on his head at this figure's measured eye
              height. Neither figure needs a D6 walker: both stand.
  demo_squad  demo_a STANDING at (0.34, -0.16) (spike-walk, 6 Oct; he knelt in
              every clip until then), behind `kit.demo_charge` at
              (0.76, -0.16) on the team's `prop` bone, which is packed away
              while the team moves; he kneels at it on the sim's brace (the
              motion pass's kneel clips); demo_b standing at
              (-0.36, 0.28) with `rig._weapon_parts`'s rifle held LEVEL at
              his right hand (the kit anchors a rifle at chest height for a
              figure whose arms are built bent; a hung arm holds it at the
              hip) and `kit.cable_spool` worn on the BACK (the numbers
              table's "a disc on edge, on the upright man's back"; the kit
              draws it at shin height through the legs), on demo_b_spine.

Every figure carries a prone corpse for `down`/`wreck` -- the standing body
laid face-down and decimated to half, rigidly on `{prefix}_death_root`
(`rig._figure_death_parts`'s convention with the man's own body).

A3.1 stage 2 (GH-179, 2026-10-05): at_team's procedural tube and sight box
are replaced by the Meshy Spike (`spike_launcher`: preview
01a10c30-4ca3-74b9-befa-ba935597d8b7, refine 8k 01a10c5d-97ab-777d-98c9-1775e9c5348d,
remesh 01a10c61-808f-7626-9ebd-8abddc4e01b6; AI-generated, disclosed per
CONTRIBUTING.md), 1.2 m, through a 2048 x 1024 figure+part atlas (`_spike_part`,
`_seat_spike`). The preview came with its front bipod EXTENDED where the prompt
asked for it folded; at 25 px two splayed legs under the canister read as a
second barrel, so the bipod's faces are DELETED in Blender before it ships
(`import_meshy_crew_team._cut_spike_bipod`: 60 faces, 410 -> 350 tris).

After this: `pnpm motion:meshes -- --id=<team>`, `pnpm gait:meshes -- --id=<team>`,
`pnpm encode:meshes`, `pnpm validate:meshes`. No `mathutils.noise` anywhere in this file.
"""
import glob
import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, TOOLS)
sys.path.insert(0, HERE)

import kit  # noqa: E402
import rig  # noqa: E402
from mesh_ownership import assert_script_owns  # noqa: E402

REPO = os.path.dirname(TOOLS)
#: art/meshes/at_team.glb and art/meshes/demo_squad.glb
OUT_DIR = os.path.join(REPO, "art", "meshes")

#: team -> (Meshy remesh folder glob, figure height in metres -- the numbers
#: table's 1.78, the KDF rifleman reference).
SOURCES = {
    "at_team": (os.path.join(REPO, "art", "meshy", "at-team-*-01a0f2fd", "model.glb"), 1.78),
    "demo_squad": (os.path.join(REPO, "art", "meshy", "demo-squad-*-01a0f302", "model.glb"), 1.78),
}

#: The shipped base-colour bake: ask 2048, ship 1024 (numbers table).
TEXTURE_PX = 1024
JPEG_QUALITY = 85

# --- height fractions of the figure's own H --------------------------------
ANKLE_F, BOOT_TOP_F, KNEE_F, CROTCH_F = 0.045, 0.09, 0.285, 0.47
NECK_F, CHIN_F, FACE_LO_F, FACE_HI_F = 0.83, 0.87, 0.88, 0.955
FACE_HALF_W = 0.07
ARM_ROOT_F = 0.105             # torso half-width at the armpit
R_ARM_F = 0.05                 # an arm's reach from its own axis, incl. the hand
BLOB_R = {"deltoid": kit.R_UPPERARM * 1.35, "elbow": kit.R_FOREARM * 1.25,
          "knee": kit.R_KNEE * 1.2, "hip": kit.R_THIGH * 1.1}
ELBOW_FRAC = 0.42              # shoulder ring -> fingertips: the fallback when the measured elbow is refused
WRIST_FRAC = 0.82
# GH-1847: the elbow MEASURED on each arm (`_arm_elbow`). Centroids of overlapping |y| windows (ELBOW_WINDOW wide,
# every ELBOW_STEP) from the arm root to the hand, the hand's outer ELBOW_HAND_F * H left out; the path is split into two
# straight lines where the summed squared residual is least, the split searched only in ELBOW_SEARCH of the
# shoulder->tip length (an elbow is never at the shoulder or the hand: unconstrained, the deltoid's own turn won on
# arm1), and the elbow is the window centroid at the split. A 2,000-tri remesh's windows are noisy, so the fit runs
# from ELBOW_STARTS start offsets and the elbow is the per-axis MEDIAN. On at_team: arm0 0.34 L (bent 21.1 deg in the
# A-pose, spread 25 mm), arm1 0.37 L (bent 25.4 deg, spread 64 mm: its bend is shallower and less defined). A median outside ELBOW_FRAC_OK
# is refused for ELBOW_FRAC, logged.
ELBOW_WINDOW = 0.02
ELBOW_STEP = 0.005
ELBOW_HAND_F = 0.045
ELBOW_STARTS = tuple(0.002 * i for i in range(10))
ELBOW_SEARCH = (0.25, 0.60)
ELBOW_FRAC_OK = (0.30, 0.48)
HINGE_MIN_BEND_DEG = 5.0       # under this A-pose bend the hinge front is +X (the hung arm's forward), not measured
# The teams whose arms are cut at the MEASURED elbow and straightened (GH-1847). Opt-in: zikit's `_figure` and the
# officers' `cut_figure` call into this file and keep the fixed ELBOW_FRAC cut until someone means them to change.
MEASURED_ELBOW_TEAMS = frozenset({"at_team"})
ARM_HANG_DEG = 10.0            # from vertical, outward, once hung
REAR_THIGH_DEG = 25.0          # kneel: rear thigh back from vertical
REAR_BOOT_FLEX_DEG = 80.0      # kneel: rear boot plantar-flexed behind the shin
DEATH_DECIMATE = 0.5


def log(msg):
    print(f"[kdf] {msg}")


# ---------------------------------------------------------------------------
# geometry helpers
# ---------------------------------------------------------------------------

def _src(team_id):
    pattern, _h = SOURCES[team_id]
    hits = sorted(glob.glob(pattern))
    if len(hits) != 1:
        raise SystemExit(f"{team_id}: expected exactly one source at {pattern}, found {hits}")
    return hits[0]


def _coords(ob):
    co = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def _face_centroids(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.faces.ensure_lookup_table()
    cent = np.array([tuple(f.calc_center_median()) for f in bm.faces], dtype=np.float64)
    bm.free()
    return cent


def _load_figure(team_id):
    """The remesh as one mesh object: world transform applied, material
    KEPT, rotated to face +X, scaled to its target height, feet on z=0,
    ankles centred on the origin. Returns (object, height, material)."""
    _pattern, height = SOURCES[team_id]
    bpy.ops.import_scene.gltf(filepath=_src(team_id))
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if len(meshes) != 1:
        raise SystemExit(f"{team_id}: expected one mesh object, found {[o.name for o in meshes]}")
    ob = meshes[0]
    if len(ob.data.materials) != 1 or not ob.data.uv_layers:
        raise SystemExit(f"{team_id}: expected one material and a UV map on the remesh")
    mat = ob.data.materials[0]
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    co = _coords(ob)
    z = co[:, 2] - co[:, 2].min()
    h_src = z.max()
    zf = z / h_src
    feet, shin = zf < 0.04, (zf > 0.15) & (zf < 0.25)
    fwd_y = co[feet, 1].mean() - co[shin, 1].mean()
    if fwd_y >= 0:
        raise SystemExit(f"{team_id}: toes point +Y, not the -Y both B0b figures measured -- look before rotating")
    k = height / h_src
    rot = Matrix.Rotation(math.radians(90.0), 4, "Z")
    me = ob.data
    for v in me.vertices:
        v.co = (rot @ v.co) * k
    co = _coords(ob)
    ankle = co[(co[:, 2] - co[:, 2].min()) < ANKLE_F * height]
    shift = Vector((-ankle[:, 0].mean(), -ankle[:, 1].mean(), -co[:, 2].min()))
    for v in me.vertices:
        v.co = v.co + shift
    co = _coords(ob)
    feet, shin = co[:, 2] < 0.04 * height, (co[:, 2] > 0.15 * height) & (co[:, 2] < 0.25 * height)
    if co[feet, 0].mean() <= co[shin, 0].mean():
        raise SystemExit(f"{team_id}: after the turn the toes do not point +X")
    log(f"{team_id}: source height {h_src:.4f} -> {height} m; {len(me.polygons)} tris; faces +X; material {mat.name}")
    ob.name = "figure_src"
    return ob, height, mat


def _find_crotch(cent, height):
    """The top of the first band (scanning down from the belt) in which the
    left-of-midline and right-of-midline face centroids are separated by a
    real gap -- two legs rather than one body. Logged beside the fixed
    fraction, not used for the cut (B2 measured it swinging 0.44-0.52 H)."""
    z = cent[:, 2]
    band_h = 0.02 * height
    for lo in np.arange(0.58, 0.36, -0.02):
        band = (z >= lo * height) & (z < lo * height + band_h)
        ys = cent[band, 1]
        pos, neg = ys[ys > 0], ys[ys < 0]
        if len(pos) == 0 or len(neg) == 0:
            continue
        if pos.min() - neg.max() > 0.04 * height:
            return float(min(max(lo * height + band_h, 0.44 * height), 0.52 * height))
    return CROTCH_F * height


def _arm_axis(co, height, side):
    """The spread arm's own axis from two direct centroids: the root ring
    just outboard of the torso above the hip pouches, and the outermost
    5 cm of the hand. Returns (shoulder, tip, unit axis, arm-root |y|)."""
    sgn = -1.0 if side == 0 else 1.0
    y = co[:, 1] * sgn
    w_arm = ARM_ROOT_F * height
    ring = co[(y > w_arm) & (y < w_arm + 0.05) & (co[:, 2] > 0.62 * height)]
    outer = co[(y > 0.22 * height) & (co[:, 2] > 0.5 * height)]
    if len(ring) < 8 or len(outer) < 20:
        raise SystemExit(f"arm{side}: ring {len(ring)} / outer {len(outer)} points -- not an A-pose figure?")
    tipband = outer[outer[:, 1] * sgn > (outer[:, 1] * sgn).max() - 0.05]
    shoulder = Vector(ring.mean(axis=0))
    tip = Vector(tipband.mean(axis=0))
    axis = (tip - shoulder).normalized()
    return shoulder, tip, axis, w_arm


def _arm_elbow(co, height, side, shoulder, tip, axis):
    """The arm's own elbow (see ELBOW_WINDOW). Returns (elbow, fraction of shoulder->tip along the axis, A-pose bend in
    degrees, spread of the per-start elbows in m, measured?)."""
    sgn = -1.0 if side == 0 else 1.0
    y = co[:, 1] * sgn
    above = co[:, 2] > 0.5 * height
    ymax = float(y[above].max())
    sh, ax = np.array(shoulder), np.array(axis)
    length = (tip - shoulder).length

    def line(Q):
        c0 = Q.mean(axis=0)
        _u, _s, vt = np.linalg.svd(Q - c0)
        d = vt[0]
        r = (Q - c0) - np.outer((Q - c0) @ d, d)
        return float((r ** 2).sum())
    picks = []
    for off in ELBOW_STARTS:
        P = []
        for lo in np.arange(abs(shoulder.y) + off, ymax - ELBOW_HAND_F * height - ELBOW_WINDOW, ELBOW_STEP):
            band = above & (y >= lo) & (y < lo + ELBOW_WINDOW)
            if band.sum() >= 3:
                P.append(co[band].mean(axis=0))
        P = np.array(P)
        if len(P) < 6:
            continue
        frac = ((P - sh) @ ax) / length
        best = None
        for k in range(2, len(P) - 2):
            if not ELBOW_SEARCH[0] <= frac[k] <= ELBOW_SEARCH[1]:
                continue
            e = line(np.vstack([sh, P[:k + 1]])) + line(P[k:])
            if best is None or e < best[0]:
                best = (e, k)
        if best is not None:
            picks.append(P[best[1]])
    if not picks:
        log(f"arm{side}: no elbow split found: cutting at ELBOW_FRAC {ELBOW_FRAC}")
        return shoulder + axis * (length * ELBOW_FRAC), ELBOW_FRAC, 0.0, 0.0, False
    picks = np.array(picks)
    elbow = Vector(np.median(picks, axis=0))
    spread = float(np.ptp(picks, axis=0).max())
    frac = (elbow - shoulder).dot(axis) / length
    up, fore = (elbow - shoulder).normalized(), (tip - elbow).normalized()
    bend = math.degrees(math.acos(max(-1.0, min(1.0, up.dot(fore)))))
    if not ELBOW_FRAC_OK[0] <= frac <= ELBOW_FRAC_OK[1]:
        log(f"arm{side}: measured elbow at {frac:.2f} L is outside {ELBOW_FRAC_OK}: refused, cutting at ELBOW_FRAC {ELBOW_FRAC}")
        return shoulder + axis * (length * ELBOW_FRAC), ELBOW_FRAC, 0.0, spread, False
    return elbow, frac, bend, spread, True


def _keep_only(ob, keep_idx):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index not in keep_idx], context="FACES")
    bm.to_mesh(ob.data)
    bm.free()


def _piece(src, name, role, faces):
    """A duplicate of `src` keeping only `faces` -- UV loops and the material
    slot come with the duplicate, which is what carries the bake through."""
    bpy.ops.object.select_all(action="DESELECT")
    src.select_set(True)
    bpy.context.view_layer.objects.active = src
    bpy.ops.object.duplicate()
    ob = bpy.context.object
    ob.name = name
    ob.data.name = name
    _keep_only(ob, faces)
    for k in list(ob.keys()):
        if k != "_RNA_UI":
            del ob[k]
    ob["rl_role"] = role
    return ob


def _transform(ob, mat):
    for v in ob.data.vertices:
        v.co = mat @ v.co


def _rot_about(point, axis, deg):
    p = Vector(point)
    return Matrix.Translation(p) @ Matrix.Rotation(math.radians(deg), 4, axis) @ Matrix.Translation(-p)


def _face_uv_table(ob):
    """(face centroid, face UV centroid) per face -- the lookup a blob pins
    its UVs against."""
    me = ob.data
    uv = me.uv_layers.active.data
    cents, uvs = [], []
    for poly in me.polygons:
        cents.append(tuple(poly.center))
        u = np.mean([tuple(uv[li].uv) for li in poly.loop_indices], axis=0)
        uvs.append(tuple(u))
    return np.array(cents, dtype=np.float64), np.array(uvs, dtype=np.float64)


def _pin_uv(blob, ref, mat):
    """Give a bare kit blob the bake: one UV for every loop, the UV centroid
    of the `ref` part's face nearest the blob's own centre, and the figure's
    material. The blob then reads as the cloth it covers rather than as a
    palette sphere, and `join_by_role` yields one primitive per role."""
    cents, uvs = _face_uv_table(ref)
    c = _coords(blob).mean(axis=0)
    i = int(np.argmin(((cents - c) ** 2).sum(axis=1)))
    me = blob.data
    layer = me.uv_layers.new(name=ref.data.uv_layers.active.name)
    for loop in layer.data:
        loop.uv = (float(uvs[i][0]), float(uvs[i][1]))
    me.materials.append(mat)


# ---------------------------------------------------------------------------
# one figure: cut, hang the arms, measure the joints
# ---------------------------------------------------------------------------

def cut_figure(src, height, prefix, mat, measured_elbow=False):
    """Cut the standing source into rig.py parts at the origin. Returns
    (parts, joints) where joints is a dict of the measured points every later
    step (bones, kneel, corpse, weapons) reads. `measured_elbow` (GH-1847, the
    teams in MEASURED_ELBOW_TEAMS): cut each arm at its own measured elbow,
    straighten it there, and carry its hinge front in `joints`."""
    co = _coords(src)
    cent = _face_centroids(src)
    H = height
    zc = CROTCH_F * H
    log(f"{prefix}: crotch scan read {_find_crotch(cent, H) / H:.3f} H; cutting at {CROTCH_F} H")
    z_ankle, z_boot, z_knee = ANKLE_F * H, BOOT_TOP_F * H, KNEE_F * H
    z_belt, z_neck, z_chin = zc + 0.08, NECK_F * H, CHIN_F * H
    head = co[co[:, 2] > z_chin]
    x_head = head[:, 0].mean()
    axes = {side: _arm_axis(co, H, side) for side in (0, 1)}
    w_arm = axes[0][3]
    log(f"{prefix}: crotch {zc:.3f} arm-root |y| {w_arm:.3f} knee {z_knee:.3f} neck {z_neck:.3f} chin {z_chin:.3f}")

    def arm_side(p):
        for side in (0, 1):
            shoulder, _tip, axis, _w = axes[side]
            if abs(p[1]) <= w_arm or p[2] < 0.5 * H:
                continue
            d = Vector(p) - shoulder
            along = d.dot(axis)
            if along < -0.05:
                continue
            if (d - axis * along).length < R_ARM_F * H:
                return side
        return None

    classes = {}

    def put(i, name, role):
        classes.setdefault((name, role), set()).add(i)

    for i, (x, y, z) in enumerate(cent):
        side = arm_side((x, y, z))
        if side is not None:
            put(i, f"arm{side}", "uniform")
        elif z > z_chin:
            if x > x_head + 0.02 and FACE_LO_F * H < z < FACE_HI_F * H and abs(y) < FACE_HALF_W:
                put(i, "face", "face")
            else:
                put(i, "cranium", "uniform")
        elif z > z_neck:
            put(i, "neck", "uniform")
        elif z > z_belt:
            put(i, "torso", "uniform")
        elif z > zc - 0.02:
            put(i, "hips", "uniform")
        else:
            side = 0 if y < 0 else 1
            if z > z_knee:
                put(i, f"thigh{side}", "uniform")
            elif z > z_boot:
                put(i, f"calf{side}", "uniform")
            else:
                put(i, f"boot{side}", "boot")

    parts = {}
    for (name, role), faces in classes.items():
        parts[name] = _piece(src, f"{prefix}_{name}", role, faces)
    for need in ("face", "cranium", "neck", "torso", "hips", "thigh0", "thigh1", "calf0", "calf1",
                 "boot0", "boot1", "arm0", "arm1"):
        if need not in parts:
            raise SystemExit(f"{prefix}: the cut produced no {need!r} part")

    joints = {"H": H, "crotch": zc, "knee": z_knee, "ankle": z_ankle, "neck": z_neck, "chin": z_chin,
              "belt": z_belt, "leg": {}, "arm": {}}
    for side in (0, 1):
        pc = _coords(parts[f"calf{side}"])
        top = pc[pc[:, 2] > z_knee - 0.05]
        joints["leg"][side] = (float(top[:, 0].mean()), float(top[:, 1].mean()))

    k = H / kit.FIGURE_H
    for side in (0, 1):
        arm = parts.pop(f"arm{side}")
        shoulder, tip, axis, _w = axes[side]
        length = (tip - shoulder).length
        sgn = -1.0 if side == 0 else 1.0
        target = Vector((0.0, sgn * math.sin(math.radians(ARM_HANG_DEG)), -math.cos(math.radians(ARM_HANG_DEG))))
        acent = _face_centroids(arm)
        along = (acent - np.array(shoulder)) @ np.array(axis)
        front_h = None
        if not measured_elbow:
            # The cut every other caller keeps (zikit's `_figure`, the officers' `cut_figure`, a team not in
            # MEASURED_ELBOW_TEAMS): ELBOW_FRAC along the shoulder->tip axis, both pieces hung by ONE rotation of that
            # axis, so the A-pose's bend stays in the rest arm.
            elbow = shoulder + axis * (length * ELBOW_FRAC)
            wrist = shoulder + axis * (length * WRIST_FRAC)
            upper_faces = {i for i, t in enumerate(along) if t < length * ELBOW_FRAC}
            fore_faces = set(range(len(acent))) - upper_faces
            upper = _piece(arm, f"{prefix}_upperarm{side}", "uniform", upper_faces)
            fore = _piece(arm, f"{prefix}_forearm{side}", "uniform", fore_faces)
            bpy.data.objects.remove(arm, do_unlink=True)
            q = axis.rotation_difference(target)
            hang = Matrix.Translation(shoulder) @ q.to_matrix().to_4x4() @ Matrix.Translation(-shoulder)
            _transform(upper, hang)
            _transform(fore, hang)
            elbow_h, wrist_h = hang @ elbow, hang @ wrist
        else:
            # GH-1847 (MEASURED_ELBOW_TEAMS): cut at the arm's OWN elbow and straighten it there. One rigid rotation
            # hung both pieces, so the A-pose's 21-25 degree bend stayed inside them, the rest arm was bent in whatever
            # direction the A-pose had it, and rig.py's clips (written for a straight rest arm) bent it further from
            # there: the spotter's "backward elbow". Here the forearm piece is turned about the elbow onto the upper
            # arm's line (a hinge turn, the normal of the bend plane: no twist between the two pieces), then one hang
            # takes both to ARM_HANG_DEG.
            elbow, frac, bend, spread, measured = _arm_elbow(co, H, side, shoulder, tip, axis)
            wrist = tip - (tip - elbow).normalized() * (length * (1.0 - WRIST_FRAC))
            cut_at = (elbow - shoulder).dot(axis)
            upper_faces = {i for i, t in enumerate(along) if t < cut_at}
            fore_faces = set(range(len(acent))) - upper_faces
            upper = _piece(arm, f"{prefix}_upperarm{side}", "uniform", upper_faces)
            fore = _piece(arm, f"{prefix}_forearm{side}", "uniform", fore_faces)
            bpy.data.objects.remove(arm, do_unlink=True)
            upper_dir = (elbow - shoulder).normalized()
            q_unbend = (wrist - elbow).normalized().rotation_difference(upper_dir)
            unbend = Matrix.Translation(elbow) @ q_unbend.to_matrix().to_4x4() @ Matrix.Translation(-elbow)
            q = upper_dir.rotation_difference(target)
            hang = Matrix.Translation(shoulder) @ q.to_matrix().to_4x4() @ Matrix.Translation(-shoulder)
            _transform(upper, hang)
            _transform(fore, hang @ unbend)
            elbow_h, wrist_h = hang @ elbow, hang @ (unbend @ wrist)
            # The elbow's hinge, from this arm's own A-pose bend: an elbow flexes toward the biceps, so the side the
            # forearm was bent to IS the upper arm's front. Carried by the hang (and by the re-seat,
            # `_two_bone_hinged`), it is written into the file (`rl_elbow_hinge`) for the hold's IK and the gate to
            # read, never re-derived.
            fore_dir = (wrist - elbow).normalized()
            perp = fore_dir - upper_dir * fore_dir.dot(upper_dir)
            if measured and perp.length > math.sin(math.radians(HINGE_MIN_BEND_DEG)):
                front0, front_src = perp.normalized(), "the A-pose bend"
            else:
                front0 = (Vector((1.0, 0.0, 0.0)) - upper_dir * upper_dir.x).normalized()
                front_src = "+X (no measured bend)"
            front_h = q @ front0
            log(f"{prefix}: arm{side} elbow {'measured' if measured else 'FALLBACK'} at {frac:.2f} L "
                f"({tuple(round(c, 3) for c in elbow)}), upper {(elbow - shoulder).length:.3f} m, fore "
                f"{(wrist - elbow).length:.3f} m to the wrist; {bend:.1f} deg A-pose bend straightened (spread "
                f"{spread * 1000:.0f} mm over {len(ELBOW_STARTS)} starts)")
            log(f"{prefix}: arm{side} hinge front from {front_src}: {tuple(round(c, 3) for c in front_h)} once hung")
        parts[f"upperarm{side}"] = upper
        parts[f"forearm{side}"] = fore
        deltoid = kit.blob(f"{prefix}_deltoid{side}", tuple(shoulder), BLOB_R["deltoid"] * k, squash=(1.0, 1.0, 0.9))
        elbow_b = kit.blob(f"{prefix}_elbow{side}", tuple(elbow_h), BLOB_R["elbow"] * k)
        _pin_uv(deltoid, parts["torso"], mat)
        _pin_uv(elbow_b, upper, mat)
        parts[f"deltoid{side}"] = deltoid
        parts[f"elbow{side}"] = elbow_b
        joints["arm"][side] = {"shoulder": tuple(shoulder), "elbow": tuple(elbow_h), "wrist": tuple(wrist_h)}
        if front_h is not None:
            joints["arm"][side]["front"] = tuple(front_h)
        log(f"{prefix}: arm{side} A-pose {math.degrees(math.acos(abs(axis.z))):.1f} deg from vertical, "
            f"hung to {ARM_HANG_DEG}; shoulder z {shoulder.z:.3f} elbow z {elbow_h.z:.3f} wrist z {wrist_h.z:.3f}")

    for side in (0, 1):
        lx, ly = joints["leg"][side]
        knee = kit.blob(f"{prefix}_knee{side}", (lx, ly, z_knee), BLOB_R["knee"] * k)
        hip = kit.blob(f"{prefix}_hip{side}", (lx, ly, zc), BLOB_R["hip"] * k, squash=(1.05, 1.05, 1.05))
        _pin_uv(knee, parts[f"thigh{side}"], mat)
        _pin_uv(hip, parts[f"thigh{side}"], mat)
        parts[f"knee{side}"] = knee
        parts[f"hip{side}"] = hip
    return parts, joints


def _rename(parts, prefix, mapping):
    for old, new in mapping.items():
        if old in parts:
            ob = parts.pop(old)
            ob.name = f"{prefix}_{new}"
            ob.data.name = ob.name
            parts[new] = ob


def _move_all(parts, names, mat):
    for n in names:
        if n in parts:
            _transform(parts[n], mat)


def standing_table(joints):
    """rig.py's `_BASE_BONES` shape with THIS figure's measured joints, at the
    origin and unprefixed -- the table `_shoulder_launcher` re-seats the arms
    in, as it does `_kneel`'s."""
    H, zc, zk, za, zn, zh = (joints[k] for k in ("H", "crotch", "knee", "ankle", "neck", "chin"))
    z_sh = max(joints["arm"][s]["shoulder"][2] for s in (0, 1))
    table = [
        ("root", None, (0.0, 0.0, 0.0), (0.0, 0.0, 0.15)),
        ("pelvis", "root", (0.0, 0.0, zc - 0.05), (0.0, 0.0, joints["belt"])),
        ("spine", "pelvis", (0.0, 0.0, joints["belt"]), (0.0, 0.0, z_sh - 0.02)),
        ("neck", "spine", (0.0, 0.0, zn), (0.0, 0.0, zh)),
        ("head", "neck", (0.0, 0.0, zh), (0.0, 0.0, H)),
    ]
    for side, name in ((0, "L"), (1, "R")):
        a = joints["arm"][side]
        table.append((f"upperarm_{name}", "spine", a["shoulder"], a["elbow"]))
        table.append((f"forearm_{name}", f"upperarm_{name}", a["elbow"], a["wrist"]))
    for side, name in ((0, "L"), (1, "R")):
        lx, ly = joints["leg"][side]
        table.append((f"thigh_{name}", "pelvis", (lx, ly, zc), (lx, ly, zk)))
        table.append((f"shin_{name}", f"thigh_{name}", (lx, ly, zk), (lx, ly, za)))
    return table


def standing_bones(prefix, joints, dx, dy, table=None):
    """rig.py's `_BASE_BONES` shape (plus its two hip-fix bones) with THIS
    figure's measured joints -- `table` when the arms were re-seated on it."""
    zc, zk = joints["crotch"], joints["knee"]
    out = rig._translate(table if table is not None else standing_table(joints), dx, dy, prefix)
    for side, name in ((0, "L"), (1, "R")):
        lx, ly = joints["leg"][side]
        out.append((f"{prefix}_hip_{name}", f"{prefix}_pelvis",
                    (lx + dx, ly + dy, zc), (lx + dx, ly + dy, zc - 0.15 * (zc - zk))))
    return out


def _kneel(parts, joints, prefix):
    """Re-arrange standing parts (at the origin) into a kneel, rigidly, and
    return the kneel bone table (untranslated) and the kneeling eye height.
    Side 0 (-y) is the rear leg with its knee on the ground; side 1 (+y) the
    planted front leg. Every angle is solved from the figure's own segment
    lengths."""
    H, zc, zk, za = (joints[k] for k in ("H", "crotch", "knee", "ankle"))
    L_thigh = zc - zk
    rear = math.radians(REAR_THIGH_DEG)
    r_knee = 0.06
    z_hip = r_knee + L_thigh * math.cos(rear)
    drop = zc - z_hip
    s = (zk - z_hip) / L_thigh
    front = math.asin(max(-1.0, min(1.0, s)))
    log(f"{prefix}: kneel hip z {z_hip:.3f} (drop {drop:.3f}), rear thigh {REAR_THIGH_DEG} deg back, "
        f"front thigh {math.degrees(front):.1f} deg up")

    legs = {"thigh0", "thigh1", "calf0", "calf1", "boot0", "boot1", "knee0", "knee1", "hip0", "hip1"}
    _move_all(parts, [n for n in parts if n not in legs], Matrix.Translation((0.0, 0.0, -drop)))

    lx0, ly0 = joints["leg"][0]
    hip0 = Vector((lx0, ly0, zc))
    m_thigh0 = Matrix.Translation((0, 0, -drop)) @ _rot_about(hip0, "Y", REAR_THIGH_DEG)
    knee0 = m_thigh0 @ Vector((lx0, ly0, zk))
    m_shin0 = _rot_about(knee0, "Y", 90.0) @ m_thigh0
    ankle0 = m_shin0 @ Vector((lx0, ly0, za))
    m_boot0 = _rot_about(ankle0, "Y", REAR_BOOT_FLEX_DEG) @ m_shin0
    _transform(parts["thigh0"], m_thigh0)
    _transform(parts["hip0"], m_thigh0)
    _transform(parts["knee0"], m_thigh0)
    _transform(parts["calf0"], m_shin0)
    _transform(parts["boot0"], m_boot0)
    lx1, ly1 = joints["leg"][1]
    hip1 = Vector((lx1, ly1, zc))
    m_thigh1 = Matrix.Translation((0, 0, -drop)) @ _rot_about(hip1, "Y", -(90.0 + math.degrees(front)))
    knee1 = m_thigh1 @ Vector((lx1, ly1, zk))
    m_shin1 = Matrix.Translation(knee1 - Vector((lx1, ly1, zk)))
    _transform(parts["thigh1"], m_thigh1)
    _transform(parts["hip1"], m_thigh1)
    _transform(parts["knee1"], m_thigh1)
    _transform(parts["calf1"], m_shin1)
    _transform(parts["boot1"], m_shin1)
    ankle1 = m_shin1 @ Vector((lx1, ly1, za))
    _rename(parts, prefix, {"thigh0": "thigh_r", "calf0": "shin_r", "boot0": "boot_r",
                            "thigh1": "thigh_f", "calf1": "shin_f", "boot1": "boot_f",
                            "knee1": "knee_f", "knee0": "kneek_r", "hip0": "hipk_r", "hip1": "hipk_f"})
    hip0k = m_thigh0 @ hip0
    hip1k = m_thigh1 @ hip1
    bones = [
        ("root", None, (0.0, 0.0, 0.0), (0.0, 0.0, 0.15)),
        ("pelvis", "root", (0.0, 0.0, zc - 0.05 - drop), (0.0, 0.0, joints["belt"] - drop)),
        ("spine", "pelvis", (0.0, 0.0, joints["belt"] - drop),
         (0.0, 0.0, max(joints["arm"][s]["shoulder"][2] for s in (0, 1)) - drop - 0.02)),
        ("neck", "spine", (0.0, 0.0, joints["neck"] - drop), (0.0, 0.0, joints["chin"] - drop)),
        ("head", "neck", (0.0, 0.0, joints["chin"] - drop), (0.0, 0.0, H - drop)),
    ]
    for side, name in ((0, "L"), (1, "R")):
        a = joints["arm"][side]
        sh = (a["shoulder"][0], a["shoulder"][1], a["shoulder"][2] - drop)
        el = (a["elbow"][0], a["elbow"][1], a["elbow"][2] - drop)
        wr = (a["wrist"][0], a["wrist"][1], a["wrist"][2] - drop)
        bones.append((f"upperarm_{name}", "spine", sh, el))
        bones.append((f"forearm_{name}", f"upperarm_{name}", el, wr))
    bones.append(("thigh_r", "pelvis", tuple(hip0k), tuple(knee0)))
    bones.append(("shin_r", "thigh_r", tuple(knee0), tuple(ankle0)))
    bones.append(("thigh_f", "pelvis", tuple(hip1k), tuple(knee1)))
    bones.append(("shin_f", "thigh_f", tuple(knee1), tuple(ankle1)))
    eye_z = FACE_LO_F * H + 0.03 - drop
    return bones, eye_z, drop


# --- the shouldered Spike ----------------------------------------------------
#
# The first cut of this file put `kit.launcher` at the figure's own (x, y) --
# rig._at_extras' anchor, which is the KIT figure's centre line -- so on this
# figure the tube ran straight through the gunner's neck and head, rear cap
# out behind his back and muzzle out past his face (the lead's screenshot,
# 2026-10-01). It now rests ON the SPIKE_SIDE shoulder (since GH-1847 the -y,
# anatomical right one: side 0, `forearm_L`; before, +y, side 1), the side whose
# forearm the tube is bound to, BESIDE the head:
#
#   * axis at cheek height, `CHEEK_F` of the standing figure, dropped by the
#     kneel; raised only if the shoulder under it would otherwise cut it;
#   * laterally, the widest point of the head, neck or torso inside the
#     tube's own height band, plus the tube's radius, plus `TUBE_GAP`;
#   * the sight / command-launch unit: a block on the tube's inboard side,
#     in front of the face, its eyepiece face at `EYE_F` height and
#     `SIGHT_STANDOFF` ahead of the face, so the eye sits behind it;
#   * a pistol grip under the tube `GRIP_FWD` ahead of the shoulder, and the
#     firing arm (the tube's side) re-seated on it; a handle hanging from the sight
#     unit's inboard edge, and the other arm re-seated on that. The
#     handle is as long as it must be for that arm to reach its foot: this
#     remesh's arm is 0.45 m shoulder ring to fingertips, too short to reach
#     the tube itself across the chest.
#
# Both arms are moved RIGIDLY as rest geometry -- one rotation of the upper
# arm (and its elbow blob) about the shoulder, one of the forearm about the
# new elbow, solved by two-bone IK from the arm's own segment lengths -- the
# same kind of operation `_kneel` performs on the legs. No pose is keyed and
# nothing is weight-painted; the bone table is rebuilt from the moved joints.
# A target out of reach is approached along the same line and the shortfall
# logged, never stretched.
CHEEK_F = 0.905                # tube axis, fraction of standing H
EYE_F = 0.935                  # eye height, fraction of standing H
TUBE_RADIUS = 0.085            # kit.launcher's default, which this tube uses
TUBE_LENGTH = 1.16             # rig._at_extras / teams.at_team
TUBE_GAP = 0.02                # air between the tube and the head
# GH-1847 seat B (the lead, 29 Nov 2026: "the spike should be placed on the shoulder of the soldier"; approved from the
# mock sheets the same day): the tube moves SPIKE_OUTBOARD further out than the head clearance needs, onto the
# shoulder, and comes DOWN until its own underside rests on it. The bore is solved, not placed: on a SPIKE_REST_CELL grid
# over the upper body (head, neck, torso, deltoids), the lowest bore at which every cell under the Spike's real
# underside clears the body's top there by SPIKE_REST_GAP (`_rest_bore`). On this figure the canister lies on the
# plate carrier's shoulder 9 cm behind the joint and the bore comes out at chin height; before, the band formula
# (the widest head band plus the rear housing's full depth plus 2 cm of air) floated it 13 cm higher, 19 mm off him.
SPIKE_OUTBOARD = 0.04
SPIKE_REST_GAP = 0.005
SPIKE_REST_CELL = 0.01
GRIP_FWD = 0.20                # pistol grip, ahead of the shoulder along +x
TUBE_FWD = 0.20                # tube anchor ahead of the figure's centre, and
                               # a WINDOW, not a free number. Outboard on +y,
                               # the rear venturi meets at_spot's torso and
                               # hanging -y arm going back (samples inside him,
                               # worst clip: 6 at 0, 9 at 0.10, 3 at 0.18 -- a
                               # 0.4 mm graze in move -- 0 from 0.20); going
                               # forward its front ring enters the box behind
                               # at_fire's own head (60-69 samples in the head
                               # AABB at 0.22, still 2 cm off the head itself).
                               # 0.20 is 0 on both, every clip, measured on the
                               # exported GLB 2026-10-01.
SIGHT_SIZE = (0.14, 0.13, 0.10)  # x deep, y wide (tube to in front of the eye), z tall
SIGHT_STANDOFF = 0.06          # eyepiece face ahead of the face's front. GH-1847 seat B (the lead, 29 Nov): 0.04 put 4
                               # tube samples in his face in the kneel once the bore came down to the shoulder; 0.06, 0
GRIP_SIZE = (0.045, 0.035, 0.10)
HANDLE_W = (0.045, 0.035)      # support handle section; its length is solved
HANDLE_REACH_USE = 0.99        # GH-1847 seat B (29 Nov): 0.97 -> 0.99 with the bore lowered (idle arms 152 -> 142). GH-1847: the support handle's foot where the arm reaches at this fraction of its length.
                               # With the WRIST on the foot, 0.97 locked the right-shoulder seat's support (left) arm
                               # straight (flex 3-4 deg) and 0.90 bent it, but left the fist 5 cm off the handle. With the
                               # FIST on it (FIST_ITER below) the wrist stops short and the elbow bends at any of these;
                               # arms inside idle / fire / move / moveFire (ceilings 148 / 150 / 148 / 148): 0.90 152 / 127
                               # / 133 / 133, 0.93 149 / 128 / 113 / 113, 0.96 138 / 114 / 118 / 118, 0.97 129 / 109 / 118
                               # / 118 (support elbow 73-107 deg), 0.99 122 / 111 / 118 / 118, 1.00 125 / 111 / 112 / 112
FIST_ITER = 8                  # re-aims of the support wrist until its fist sits on the handle (converges in 3-4)
FIRE_POLE = (0.0, 0.5, -1.0)   # firing elbow: down and outboard
SUPPORT_POLE = (0.4, -0.6, -1.0)  # support elbow: down, outboard, forward


def _two_bone(S, E, W, T, pole):
    """Rigid transforms (upper, fore) taking the arm S-E-W so its wrist lands
    on T (or as near as the arm reaches), elbow bent toward `pole`. Returns
    (m_upper, m_fore, E2, W2, shortfall): the crew importer imports it and
    unpacks those five (`import_meshy_crew_team.py`); `tools/test_two_bone_arity.py`
    holds every call site to it."""
    return _two_bone_hinged(S, E, W, T, pole, None)[:5]


def _two_bone_hinged(S, E, W, T, pole, front):
    """`_two_bone`, and with `front` (GH-1847, the upper arm's hinge front from `cut_figure`) the upper arm ROLLS about
    its own line until the front lies in the bend plane on the side the forearm flexes to, so the forearm's turn is a
    turn about the elbow's own hinge; a shortest arc alone left the gunner's support elbow bending 50-65 degrees out of
    its plane. Returns (m_upper, m_fore, E2, W2, shortfall, front carried) -- the last None without a front."""
    a, b = (E - S).length, (W - E).length
    d_full = (T - S).length
    d = min(max(d_full, abs(a - b) + 1e-4), a + b - 1e-4)
    u = (T - S).normalized()
    p = Vector(pole)
    v = (p - u * p.dot(u)).normalized()
    cos_a = (a * a + d * d - b * b) / (2.0 * a * d)
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))
    E2 = S + (u * cos_a + v * sin_a) * a
    W2 = S + u * d
    q1 = (E - S).rotation_difference(E2 - S)
    front2 = None
    if front is not None:
        # The side the forearm flexes to, in the bend plane and square to the upper arm: defined even for a straight
        # arm (the elbow sits toward the pole, so the forearm flexes away from it).
        eu = (E2 - S).normalized()
        want = (u * sin_a - v * cos_a).normalized()
        have = q1 @ Vector(front)
        have = have - eu * have.dot(eu)
        if have.length > 1e-6:
            have.normalize()
            ang = math.atan2(eu.dot(have.cross(want)), have.dot(want))
            q1 = Quaternion(eu, ang) @ q1
        front2 = q1 @ Vector(front)
    m_upper = Matrix.Translation(S) @ q1.to_matrix().to_4x4() @ Matrix.Translation(-S)
    W1 = m_upper @ W
    q2 = (W1 - E2).rotation_difference(W2 - E2)
    m_fore = Matrix.Translation(E2) @ q2.to_matrix().to_4x4() @ Matrix.Translation(-E2) @ m_upper
    return m_upper, m_fore, E2, W2, d_full - d, front2


def _band_max(parts, names, axis, lo, hi, band_axis, pick):
    vals = []
    for n in names:
        co = _coords(parts[n])
        m = (co[:, band_axis] >= lo) & (co[:, band_axis] <= hi)
        if m.any():
            vals.append(pick(co[m, axis]))
    return pick(np.array(vals)) if vals else None


#: The Spike's surface samples in its own frame (rear face x 0, the bore on the X axis), set by `build_team` once the
#: part is loaded: `_shoulder_launcher` rests the tube on the shoulder by its real underside (GH-1847 seat B).
_SPIKE_REST = None


def _tri_samples(ob, n):
    """Points on every triangle of `ob` (barycentric, `n` steps a side), (k, 3)."""
    me = ob.data
    me.calc_loop_triangles()
    co = _coords(ob)
    tri = np.array([t.vertices[:] for t in me.loop_triangles], dtype=np.int64).reshape(-1, 3)
    a, b, c = co[tri[:, 0]], co[tri[:, 1]], co[tri[:, 2]]
    out = []
    for u in range(n + 1):
        for v in range(n + 1 - u):
            w = n - u - v
            out.append((a * u + b * v + c * w) / n)
    return np.vstack(out)


def _rest_bore(parts, names, spike, rear_x, tube_y):
    """GH-1847 seat B: the lowest bore z at which the Spike, its rear face at `rear_x` and its bore at `tube_y`, clears
    the top of `names` by SPIKE_REST_GAP in every SPIKE_REST_CELL grid cell they share. Returns (bore z, (x, y, body
    top) of the tightest cell)."""
    c = SPIKE_REST_CELL
    body = np.vstack([_tri_samples(parts[n], 6) for n in names])
    tube = spike + np.array((rear_x, tube_y, 0.0))

    def cells(P):
        return list(zip(np.floor(P[:, 0] / c).astype(np.int64).tolist(), np.floor(P[:, 1] / c).astype(np.int64).tolist()))
    kb, kt = cells(body), cells(tube)
    top = {}
    for k, z in zip(kb, body[:, 2].tolist()):
        if z > top.get(k, -9.0):
            top[k] = z
    under = {}
    for k, z in zip(kt, tube[:, 2].tolist()):
        if z < under.get(k, 9.0):
            under[k] = z
    best, at = None, None
    for k, u in under.items():
        if k in top:
            need = top[k] - u + SPIKE_REST_GAP
            if best is None or need > best:
                best, at = need, k
    if best is None:
        raise SystemExit("at_team: the Spike's footprint meets no body cell -- nothing to rest on")
    return best, ((at[0] + 0.5) * c, (at[1] + 0.5) * c, top[at])


def _shoulder_launcher(parts, joints, kbones, eye_z_unused, drop, prefix):
    """Seat the Spike on the gunner's SPIKE_SIDE shoulder beside his head and re-seat
    both hands on it (kneeling parts at the origin). Edits `kbones`' two arm
    pairs in place; returns the launcher's own placement (origin frame)."""
    H = joints["H"]
    tube_side, support_side = SPIKE_SIDE, 1 - SPIKE_SIDE
    out = 1.0 if tube_side == 1 else -1.0    # +y for side 1, -y for side 0: away from the head on the tube's side
    upper_body = ("cranium", "face", "neck", "torso", "deltoid0", "deltoid1")
    axis_z = CHEEK_F * H - drop
    eye_z = EYE_F * H - drop
    # Lateral: the widest point, on the tube's side, of anything above the shoulders in the tube's band.
    y_wide = _band_max(parts, ("cranium", "face", "neck", "torso"), 1,
                       axis_z - TUBE_RADIUS - TUBE_GAP, axis_z + TUBE_RADIUS + TUBE_GAP, 2,
                       np.max if out > 0 else np.min)
    tube_y = y_wide + out * (TUBE_RADIUS + TUBE_GAP + SPIKE_OUTBOARD)
    sh1 = Vector(joints["arm"][tube_side]["shoulder"]) - Vector((0, 0, drop))
    lifted, rest = 0.0, None
    if _SPIKE_REST is not None:
        # GH-1847 seat B: the Spike's own underside rests on the shoulder (`_rest_bore`).
        z0 = axis_z
        axis_z, rest = _rest_bore(parts, upper_body, _SPIKE_REST, sh1.x - SPIKE_REAR_BEHIND, tube_y)
        lifted = axis_z - z0
    else:
        # The procedural tube: whatever is under its own footprint must clear it.
        under = _band_max(parts, upper_body, 2, tube_y - TUBE_RADIUS, tube_y + TUBE_RADIUS, 1, np.max)
        if under is not None and under + TUBE_RADIUS + TUBE_GAP > axis_z:
            lifted = under + TUBE_RADIUS + TUBE_GAP - axis_z
            axis_z += lifted
    face_front = _band_max(parts, ("face", "cranium"), 0, eye_z - 0.06, eye_z + 0.06, 2, np.max)

    # The CLU keeps its inboard (eyepiece) face where it was, in front of the eye: SPIKE_OUTBOARD wider.
    sight_size = (SIGHT_SIZE[0], SIGHT_SIZE[1] + SPIKE_OUTBOARD, SIGHT_SIZE[2])
    sight_in = tube_y - out * (TUBE_RADIUS + SPIKE_OUTBOARD + SIGHT_SIZE[1] - 0.01)
    sight_c = Vector((face_front + SIGHT_STANDOFF + sight_size[0] / 2.0,
                      sight_in + out * sight_size[1] / 2.0,
                      eye_z))
    grip_c = Vector((sh1.x + GRIP_FWD, tube_y, axis_z - TUBE_RADIUS - GRIP_SIZE[2] / 2.0 + 0.01))
    # Support handle: under the sight unit's inboard edge, down to where the
    # support arm's wrist reaches at `HANDLE_REACH_USE` of its length.
    a0 = joints["arm"][support_side]
    S0 = Vector(a0["shoulder"]) - Vector((0, 0, drop))
    reach0 = (Vector(a0["elbow"]) - Vector(a0["shoulder"])).length + (Vector(a0["wrist"]) - Vector(a0["elbow"])).length
    hx = sight_c.x
    hy = sight_c.y - out * (sight_size[1] / 2.0 - HANDLE_W[1] / 2.0)
    top = sight_c.z - SIGHT_SIZE[2] / 2.0 + 0.01
    flat2 = (hx - S0.x) ** 2 + (hy - S0.y) ** 2
    foot = S0.z + math.sqrt(max(0.0, (HANDLE_REACH_USE * reach0) ** 2 - flat2)) + 0.02
    foot = min(foot, top - 0.08)
    handle_size = (HANDLE_W[0], HANDLE_W[1], top - foot)
    handle_c = Vector((hx, hy, (top + foot) / 2.0))

    names = {0: "L", 1: "R"}
    reseat = {}
    # the poles were authored for the +y shoulder: mirrored across the figure's midline for the other
    mirror = lambda v: (v[0], v[1] * out, v[2])
    for side, target, pole in ((tube_side, grip_c - Vector((0, 0, 0.02)), mirror(FIRE_POLE)),
                               (support_side, Vector((hx, hy, foot + 0.02)), mirror(SUPPORT_POLE))):
        a = joints["arm"][side]
        S = Vector(a["shoulder"]) - Vector((0, 0, drop))
        E = Vector(a["elbow"]) - Vector((0, 0, drop))
        W = Vector(a["wrist"]) - Vector((0, 0, drop))
        m_up, m_fore, E2, W2, short, front2 = _two_bone_hinged(S, E, W, target, pole, a.get("front"))
        if side == support_side:
            # GH-1847 (CI on 5c7115400): the FIST closes on the handle, not the wrist. Reaching across the chest, the
            # wrist on the handle's foot left the glove 5 cm past the handle toward the tube (centroid of the forearm's
            # outer tenth, as mesh_hold.test.ts reads it: 0.100-0.102 m to the nearest weapon vertex, limit 0.1). The
            # wrist is re-aimed until that centroid lands on the handle's axis at the target height.
            co = _coords(parts[f"forearm{side}"])
            dE = np.linalg.norm(co - np.array(tuple(E)), axis=1)
            fist0 = Vector(tuple(co[dE >= np.sort(dE)[int(len(dE) * 0.9)]].mean(axis=0)))
            aim = target.copy()
            for _ in range(FIST_ITER):
                miss = target - m_fore @ fist0
                if miss.length < 1e-4:
                    break
                aim = aim + miss
                m_up, m_fore, E2, W2, short, front2 = _two_bone_hinged(S, E, W, aim, pole, a.get("front"))
            short = (target - m_fore @ fist0).length
        if front2 is not None:
            a["front"] = tuple(front2)
        _transform(parts[f"upperarm{side}"], m_up)
        _transform(parts[f"elbow{side}"], m_up)
        _transform(parts[f"forearm{side}"], m_fore)
        for i, (bn, parent, head, tail) in enumerate(kbones):
            if bn == f"upperarm_{names[side]}":
                kbones[i] = (bn, parent, tuple(S), tuple(E2))
            elif bn == f"forearm_{names[side]}":
                kbones[i] = (bn, parent, tuple(E2), tuple(W2))
        reseat[side] = short
    if rest is not None:
        log(f"{prefix}: Spike rests on the shoulder: bore z {axis_z:.3f} ({lifted:+.3f} from cheek {CHEEK_F} H), "
            f"tightest cell x {rest[0] - sh1.x:+.3f} from the shoulder joint, y {rest[1]:+.3f}, body top {rest[2]:.3f}, "
            f"gap {SPIKE_REST_GAP}")
    log(f"{prefix}: Spike axis z {axis_z:.3f} (cheek {CHEEK_F} H, lifted {lifted:.3f} for the shoulder), "
        f"y {tube_y:+.3f} = widest head/neck/torso in band {y_wide:+.3f} + r {TUBE_RADIUS} + gap {TUBE_GAP} "
        f"+ outboard {SPIKE_OUTBOARD}; "
        f"sight eyepiece x {sight_c.x - sight_size[0] / 2.0:.3f} ahead of face {face_front:.3f} at eye z {eye_z:.3f}; "
        f"firing wrist (side {tube_side}) short of grip by {reseat[tube_side] * 100:.1f} cm, "
        f"support fist off the handle by {reseat[support_side] * 100:.1f} cm")
    return {"at": (TUBE_FWD, tube_y, axis_z), "shoulder": tuple(sh1),
            "boxes": (("sight", sight_size, tuple(sight_c)), ("grip", GRIP_SIZE, tuple(grip_c)),
                      ("handle", handle_size, tuple(handle_c)))}


def _death_parts(src, height, prefix, x, y):
    """The whole standing source laid face-down, decimated (UVs survive the
    collapse), as ONE assembly named for `{prefix}_death_root`."""
    ob = _piece(src, f"{prefix}_death_body", "uniform", set(range(len(src.data.polygons))))
    _transform(ob, Matrix.Rotation(math.radians(90.0), 4, "Y"))
    co = _coords(ob)
    shift = Vector((x - height / 2.0, y, -co[:, 2].min()))
    _transform(ob, Matrix.Translation(shift))
    mod = ob.modifiers.new("dec", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = DEATH_DECIMATE
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return [ob]


def _place(parts, dx, dy):
    for ob in parts.values():
        _transform(ob, Matrix.Translation((dx, dy, 0.0)))


# ---------------------------------------------------------------------------
# teams
# ---------------------------------------------------------------------------

def _figure(src, height, mat, spec, measured_elbow=False):
    """Parts + bones + forced binds for one TEAM_FIGURES spec, placed at its
    anchor, plus its corpse. Returns (parts, bones, forced, info) where info
    carries the standing eye height, the kneel drop and the hung wrists."""
    prefix, x, y = spec["prefix"], spec["x"], spec["y"]
    if spec.get("move_posture") == "standing":
        raise SystemExit(f"{prefix}: a D6 walker is not built here (neither B0b team has one)")
    forced = {}
    parts, joints = cut_figure(src, height, prefix, mat, measured_elbow)
    info = {"joints": joints, "drop": 0.0, "eye_z": FACE_LO_F * height + 0.03}
    if spec["posture"] == "kneeling":
        kbones, eye_z, drop = _kneel(parts, joints, prefix)
        if spec["weapon"] == "launcher":
            info["launcher"] = _shoulder_launcher(parts, joints, kbones, eye_z, drop, prefix)
        bones = rig._translate(kbones, x, y, prefix)
        info["eye_z"], info["drop"] = eye_z, drop
    elif spec["weapon"] == "launcher":
        # spike-walk (6 Oct): the gunner STANDS, so the Spike is seated on the
        # standing figure -- the same measured seat as the kneeling one, at a
        # drop of 0. This is the AIM (the rest pose, both hands on the grip
        # and the handle); the carry in `idle`/`move` and the aim in the
        # motion pass's kneel are the hold's (`motion/hold.ts`, kind 'spike').
        table = standing_table(joints)
        info["launcher"] = _shoulder_launcher(parts, joints, table, info["eye_z"], 0.0, prefix)
        bones = standing_bones(prefix, joints, x, y, table)
    else:
        bones = standing_bones(prefix, joints, x, y)
    _place(parts, x, y)
    info["parts"] = parts
    out = list(parts.values())
    death = _death_parts(src, height, prefix, x, y)
    death_bone = rig._death_root_bone(prefix, x, y)
    bones.append(death_bone)
    for ob in death:
        forced[ob] = death_bone[0]
    out += death
    return out, bones, forced, info


def _prepare_texture(mat, cap=(TEXTURE_PX, TEXTURE_PX)):
    """Keep the base-colour bake only, at `TEXTURE_PX` (or `cap`, an atlas's
    own size). The remesh's normal and metallic-roughness maps are unlinked
    and their images removed, so the exporter writes exactly one image."""
    tree = mat.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    base_link = next((l for l in tree.links if l.to_node == bsdf and l.to_socket.name == "Base Color"), None)
    if base_link is None or base_link.from_node.type != "TEX_IMAGE" or base_link.from_node.image is None:
        raise SystemExit(f"{mat.name}: Base Color is not fed by an image texture")
    base = base_link.from_node.image
    for node in list(tree.nodes):
        if node.type in ("NORMAL_MAP", "SEPARATE_COLOR") or (node.type == "TEX_IMAGE" and node.image is not base):
            tree.nodes.remove(node)
    for img in list(bpy.data.images):
        if img is not base:
            bpy.data.images.remove(img)
    before = tuple(base.size)
    if base.size[0] > cap[0] or base.size[1] > cap[1]:
        base.scale(min(base.size[0], cap[0]), min(base.size[1], cap[1]))
    log(f"texture: {base.name} {before} -> {tuple(base.size)}, JPEG q{JPEG_QUALITY}; other maps dropped")


def export_glb_textured(arm_obj, path):
    """`rig.export_glb`'s own call with the material carried through -- the
    same four arguments `tools/vehicles/textured.py::gltf_kwargs` changes."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=False,
        export_apply=False,
        export_yup=True,
        export_skins=True,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_force_sampling=True,
        export_extras=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_image_format="JPEG",
        export_jpeg_quality=JPEG_QUALITY,
        export_rest_position_armature=True,
    )


# --- A3.1 stage 2: the Meshy Spike --------------------------------------------
#
# `docs/art/meshy-prompts-a31-parts.md` #3: the procedural tube and its sight
# box give way to the refined+remeshed Meshy Spike (1.2 m, real metres),
# loaded, turned, measured and cut (its extended bipod) by
# `import_meshy_crew_team`'s part path (`PART_SPECS["spike_launcher"]`), and
# composed into this figure's atlas as B8 composes a part: the figure's bake
# in the left half, the part's in the right, ONE material. It sits where
# `_shoulder_launcher` seats the tube -- the bore on the measured axis beside
# the head, level, muzzle +X -- with its REAR face where the procedural sight's
# eyepiece face was (SIGHT_STANDOFF ahead of the face): the Spike's own
# command-launch unit and thermal sight ARE its rear, so the eye sits behind
# them as it sat behind the sight box. The pistol grip and the support handle
# stay `_shoulder_launcher`'s measured boxes (the hands are solved onto them),
# and borrow the part's own dark texel so `weapon` stays one material.
SPIKE_PART = {"at_team": "spike_launcher"}

# GH-1847: the Spike's Meshy remesh (task 01a10c61) is on no machine and Meshy no longer holds it (GH-1706, a 0-credit
# ledger row). The shipped GLB still carries it, exactly as `_spike_part` + `_seat_spike` left it: the 350-tri loose
# component of the `weapon` primitive (beside the two 12-tri kit boxes, the grip and the handle) in the seated frame,
# its u in the atlas's right half, its colour that half of the shipped atlas. `_recovered_spike` takes it back into the
# normaliser's frame (rear face x 0, the bore on the X axis from the `spike_launcher` spec's bore band), which
# `_seat_spike` only translates out of, so a re-import seats the same part where the shipped one was. The bipod cut,
# the sliver drop, the mirror and the length are already in it. The pin is a REVISION, never the working file: a
# re-import overwrites art/meshes/at_team.glb. The cost: the Spike's half of the atlas is re-encoded once more (it was
# JPEG q85 at 1024 px; it is decoded from that, and `_prepare_texture` encodes it again).
SPIKE_RECOVER = {"at_team": ("65526e65d8789b4bb7f6ee09552437ba36ded74f", "art/meshes/at_team.glb")}
SPIKE_RECOVER_TRIS = 350
SPIKE_BORE_BAND = (0.80, 0.95)   # import_meshy_crew_team.PART_SPECS["spike_launcher"]["bore_band"]


def _glb_tables(data):
    """(json, accessor reader, binary chunk offset) for a binary glTF's bytes."""
    import json
    import struct
    n = struct.unpack("<I", data[12:16])[0]
    j = json.loads(data[20:20 + n])
    bin0 = 20 + n + 8

    def acc(i):
        a = j["accessors"][i]
        bv = j["bufferViews"][a["bufferView"]]
        comp = {5126: "<f4", 5123: "<u2", 5125: "<u4", 5121: "u1"}[a["componentType"]]
        k = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
        size = np.dtype(comp).itemsize * k
        stride = bv.get("byteStride") or size
        base = bin0 + bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        if stride == size:
            return np.frombuffer(data, dtype=comp, count=a["count"] * k, offset=base).reshape(-1, k).astype(np.float64)
        return np.array([np.frombuffer(data, dtype=comp, count=k, offset=base + r * stride) for r in range(a["count"])],
                        dtype=np.float64)
    return j, acc, bin0


def _recovered_spike(team_id, name):
    """The Spike out of the shipped GLB at `SPIKE_RECOVER`'s revision, in the normaliser's frame. Returns (object,
    image) as `crew._load_hand_part` + `crew._normalise_part` would."""
    import subprocess
    import tempfile
    rev, rel = SPIKE_RECOVER[team_id]
    data = subprocess.run(["git", "-C", REPO, "show", f"{rev}:{rel}"], check=True, capture_output=True).stdout
    j, acc, bin0 = _glb_tables(data)
    weapon = [m for m in j["meshes"] if m["name"] == "weapon"]
    if len(weapon) != 1 or len(weapon[0]["primitives"]) != 1:
        raise SystemExit(f"{team_id}: {rel}@{rev[:9]}: expected one one-primitive weapon mesh")
    prim = weapon[0]["primitives"][0]
    P = acc(prim["attributes"]["POSITION"])
    UV = acc(prim["attributes"]["TEXCOORD_0"])
    tri = acc(prim["indices"]).astype(np.int64).reshape(-1, 3)
    # loose components, welded by position (an export splits vertices at UV and normal seams)
    rep = {}
    weld = np.array([rep.setdefault(tuple(np.round(p, 6)), i) for i, p in enumerate(P)])
    root = list(range(len(P)))

    def find(x):
        while root[x] != x:
            root[x] = root[root[x]]
            x = root[x]
        return x
    for t in tri:
        r0 = find(weld[t[0]])
        for v in t[1:]:
            root[find(weld[v])] = r0
    comp = np.array([find(weld[t[0]]) for t in tri])
    sizes = {c: int((comp == c).sum()) for c in np.unique(comp)}
    spike = [c for c, n in sizes.items() if n == SPIKE_RECOVER_TRIS]
    if len(spike) != 1 or sorted(sizes.values()) != [12, 12, SPIKE_RECOVER_TRIS]:
        raise SystemExit(f"{team_id}: {rel}@{rev[:9]}: weapon components {sorted(sizes.values())}, expected the Spike "
                         f"({SPIKE_RECOVER_TRIS}) and the two kit boxes (12, 12)")
    faces = tri[comp == spike[0]]
    used = np.unique(faces)
    remap = {int(v): i for i, v in enumerate(used)}
    # glTF (x, y up, z) -> Blender (x, -z, y); v flips
    co = np.stack([P[used, 0], -P[used, 2], P[used, 1]], axis=1)
    uv = np.stack([(UV[used, 0] - 0.5) * 2.0, 1.0 - UV[used, 1]], axis=1)
    if uv[:, 0].min() < -1e-6 or uv[:, 0].max() >= 1.0:
        raise SystemExit(f"{team_id}: recovered Spike u {uv[:, 0].min():.4f}..{uv[:, 0].max():.4f} is not the atlas's right half")
    L = float(np.ptp(co[:, 0]))
    co[:, 0] -= co[:, 0].min()
    b0, b1 = SPIKE_BORE_BAND
    band = co[(co[:, 0] > b0 * L) & (co[:, 0] < b1 * L)]
    co[:, 1] -= (band[:, 1].min() + band[:, 1].max()) / 2.0
    co[:, 2] -= (band[:, 2].min() + band[:, 2].max()) / 2.0

    me = bpy.data.meshes.new(f"part_{name}")
    me.from_pydata([tuple(c) for c in co], [], [tuple(remap[int(v)] for v in f) for f in faces])
    me.update()
    layer = me.uv_layers.new(name="UVMap")
    loop_uv = np.array([uv[me.loops[k].vertex_index] for k in range(len(me.loops))], dtype=np.float32)
    layer.data.foreach_set("uv", loop_uv.ravel())
    me.shade_smooth()
    # The shipped normals, as custom split normals: the file's vertices are split at every UV and normal seam, so
    # Blender's own smoothing over these 773 vertices averages nothing across a split and the Spike came out faceted
    # (the review of the first rebuild: 268 of 821 normals off by more than 8 degrees). These are the exported ones.
    NRM = acc(prim["attributes"]["NORMAL"])
    nrm = np.stack([NRM[used, 0], -NRM[used, 2], NRM[used, 1]], axis=1)
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
    me.normals_split_custom_set_from_vertices([tuple(n) for n in nrm])
    ob = bpy.data.objects.new(f"part_{name}", me)
    bpy.context.scene.collection.objects.link(ob)

    # the atlas's right half: the Spike's own bake as the importer composed it
    tex = j["materials"][prim["material"]]["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    im_def = j["images"][j["textures"][tex]["source"]]
    bv = j["bufferViews"][im_def["bufferView"]]
    start = bin0 + bv.get("byteOffset", 0)
    tmp = os.path.join(tempfile.mkdtemp(prefix="spike-recover-"), "atlas.jpg")
    with open(tmp, "wb") as fh:
        fh.write(data[start:start + bv["byteLength"]])
    atlas = bpy.data.images.load(tmp)
    w, h = atlas.size
    if (w, h) != (2 * TEXTURE_PX, TEXTURE_PX):
        raise SystemExit(f"{team_id}: shipped atlas {w}x{h}, expected {2 * TEXTURE_PX}x{TEXTURE_PX}")
    ch = atlas.channels
    px = np.array(atlas.pixels[:], dtype=np.float32).reshape(h, w, ch)[:, w // 2:, :]
    crop = bpy.data.images.new("spike_recover_crop", w // 2, h, alpha=(ch == 4))
    crop.pixels = np.ascontiguousarray(px).ravel().tolist()
    # Saved to a lossless PNG and loaded back as a FILE image: `_spike_part` resamples through `Image.copy()`, and a
    # copy of a GENERATED image is regenerated from its generator, black (the first build shipped a black Spike).
    half = os.path.join(os.path.dirname(tmp), "spike_half.png")
    crop.filepath_raw = half
    crop.file_format = "PNG"
    crop.save()
    bpy.data.images.remove(crop)
    bpy.data.images.remove(atlas)
    img = bpy.data.images.load(half)
    img.name = f"part_color_{name}"
    got = np.array(img.pixels[:], dtype=np.float32).reshape(h, w // 2, -1)[..., :3]
    if float(np.abs(got - px[..., :3]).max()) > 1.0 / 255.0 + 1e-6:
        raise SystemExit(f"{team_id}: the recovered Spike colour did not survive its PNG round trip")
    log(f"{team_id}: {name}: RECOVERED from {rel}@{rev[:9]} (the Meshy remesh is lost): {len(faces)} tris, "
        f"{len(used)} verts, length {L:.4f} m, bore band {b0}-{b1}; x {co[:, 0].min():+.3f}..{co[:, 0].max():+.3f} "
        f"y {co[:, 1].min():+.3f}..{co[:, 1].max():+.3f} z {co[:, 2].min():+.3f}..{co[:, 2].max():+.3f}; "
        f"colour {w // 2}x{h} from the atlas's right half")
    return ob, img


def _spike_source_present(name):
    import import_meshy_crew_team as crew
    try:
        crew._part_source(name)
    except SystemExit:
        return False
    return True


def _spike_part(team_id, src, mat, carbine=None):
    """The Spike, and the team's atlas: the figure's bake, the Spike's, and (GH-1847, the spotter's carbine, when
    `carbine` is its (object, image)) the carbine's, side by side, one 1024 px slot each, ONE material."""
    import import_meshy_crew_team as crew
    name = SPIKE_PART[team_id]
    if _spike_source_present(name):
        part, img = crew._load_hand_part(team_id, name)
        crew._normalise_part(team_id, name, part)
    else:
        part, img = _recovered_spike(team_id, name)
    fig_img = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE"
                   and any(l.to_socket.name == "Base Color" for l in n.outputs[0].links))
    slots = [fig_img, img] + ([carbine[1]] if carbine is not None else [])
    n = len(slots)
    W, H = n * TEXTURE_PX, TEXTURE_PX
    left = crew._scaled_pixels(fig_img, TEXTURE_PX, TEXTURE_PX)
    tiles = [left]
    for im in slots[1:]:
        tile = crew._scaled_pixels(im, TEXTURE_PX, TEXTURE_PX)
        if tile.shape[2] != left.shape[2]:
            pad = np.ones((TEXTURE_PX, TEXTURE_PX, left.shape[2]), dtype=np.float32)
            k = min(left.shape[2], tile.shape[2])
            pad[..., :k] = tile[..., :k]
            tile = pad
        tiles.append(tile)
    atlas = bpy.data.images.new("atlas_color", W, H, alpha=(left.shape[2] == 4))
    atlas.pixels = np.concatenate(tiles, axis=1).ravel().tolist()
    atlas.update()
    for node in mat.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image is fig_img:
            node.image = atlas
    old = fig_img.name
    fig_img.name = "figure_color"
    atlas.name = old
    global FIGURE_U_HI
    FIGURE_U_HI = 1.0 / n
    crew._remap_u(src, 0.0, 1.0 / n)
    crew._remap_u(part, 1.0 / n, 2.0 / n)
    part.data.materials.clear()
    part.data.materials.append(mat)
    stale = [fig_img, img]
    if carbine is not None:
        cob, cimg = carbine
        cmats = [m for m in cob.data.materials if m is not None]
        crew._remap_u(cob, 2.0 / n, 1.0)
        cob.data.materials.clear()
        cob.data.materials.append(mat)
        for m in cmats:
            if m.users == 0:
                bpy.data.materials.remove(m)
        stale.append(cimg)
    for im in stale:
        if im.users == 0:
            bpy.data.images.remove(im)
    log(f"{team_id}: atlas {W}x{H} -- figure bake, then {name}" + (", then kdf_carbine" if carbine is not None else ""))
    return part


# GH-1847 (the lead, 28 Nov: "spike rockets are being launched from the shoulder and not by holding in the hand"):
# the Spike's rear end sits SPIKE_REAR_BEHIND behind the gunner's tube-side shoulder joint, so the tube lies ON the
# shoulder and runs back past it. Before, its rear face was the sight's eyepiece face (4 cm ahead of his face): the
# whole tube 17 cm ahead of the shoulder joint, its underside clear of the shoulder top, held up by the hands. The
# command-launch unit is the procedural `sight` box `_shoulder_launcher` places beside the tube at the eye (on the real
# Spike the CLU rides the tube's side, its eyepiece at the gunner's eye); the pistol grip and the support handle were
# already keyed to the shoulder and to that box, so they do not move.
SPIKE_REAR_BEHIND = 0.60
# GH-1847 seat B (the lead, 29 Nov): 0.20 -> 0.60, the Spike slid back so its canister, not the rear housing (which
# hangs 0.15 m under the bore against the canister's 0.09), lies on the shoulder top; it runs 0.60 m behind the
# joint and 0.60 ahead of it.
# GH-1847 (the lead, 28 Nov): the RIGHT shoulder, as the rest of the roster -- the right hand on the pistol grip, the
# left across to the CLU's handle. rig.py names the -y side (the figure faces +x, so -y is his anatomical right) "L":
# side 0, `forearm_L`. Before, the Spike rode +y (side 1, `forearm_R`): his left shoulder, a left-handed launch.
SPIKE_SIDE = 0
SPIKE_FOREARM = {0: "L", 1: "R"}[SPIKE_SIDE]


def _olive_uv(part, mat):
    """The UV of the Spike face whose texel is the median luminance of its olive-hued faces (green at least red, above
    blue), read off the atlas: the CLU box takes the launcher's own paint, not a rim or a lens texel."""
    img = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE"
               and any(l.to_socket.name == "Base Color" for l in n.outputs[0].links))
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, img.channels)
    cents, uvs = _face_uv_table(part)
    rgb = np.array([px[min(h - 1, max(0, int(v * h))), min(w - 1, max(0, int(u * w))), :3] for u, v in uvs])
    olive = np.where((rgb[:, 1] >= rgb[:, 0] * 0.9) & (rgb[:, 1] > rgb[:, 2]))[0]
    if len(olive) == 0:
        raise SystemExit("at_team: no olive Spike face to colour the CLU from")
    lum = rgb[olive] @ np.array([0.2126, 0.7152, 0.0722])
    i = olive[np.argsort(lum)[len(lum) // 2]]
    return uvs[i], rgb[i]


def _seat_spike(part, seat, fx, fy, mat):
    import import_meshy_crew_team as crew
    boxes = {n: (size, c) for n, size, c in seat["boxes"]}
    ax, ay, az = seat["at"]
    rear_x = fx + seat["shoulder"][0] - SPIKE_REAR_BEHIND
    _transform(part, Matrix.Translation((rear_x, fy + ay, az)))
    part.name = part.data.name = "at_tube"
    part["rl_role"] = "weapon"
    co = _coords(part)
    out = [part]
    crew._TEX["material"] = mat
    clu_uv, clu_rgb = _olive_uv(part, mat)
    for n in ("sight", "grip", "handle"):
        size, c = boxes[n]
        ob = kit.box(f"at_tube_{n}", size, (fx + c[0], fy + c[1], c[2]), "weapon")
        if n == "sight":
            crew._borrow_uv(ob, part)
            for loop in ob.data.uv_layers.active.data:
                loop.uv = clu_uv
        else:
            crew._borrow_uv(ob, part, near=(fx + c[0], fy + c[1], c[2] + size[2] / 2.0))
        out.append(ob)
    sight_size, sight_c = boxes["sight"]
    log(f"at_team: CLU box {sight_size} at ({fx + sight_c[0]:.3f}, {fy + sight_c[1]:+.3f}, {sight_c[2]:.3f}), "
        f"eyepiece face x {fx + sight_c[0] - sight_size[0] / 2.0:.3f}, paint sRGB {np.round(np.array(clu_rgb) * 255).astype(int).tolist()}")
    log(f"at_team: Meshy Spike rear x {rear_x:.3f} ({SPIKE_REAR_BEHIND} behind the shoulder joint x "
        f"{fx + seat['shoulder'][0]:.3f}), bore "
        f"y {fy + ay:+.3f} z {az:.3f}; x {co[:, 0].min():+.3f}..{co[:, 0].max():+.3f} "
        f"y {co[:, 1].min():+.3f}..{co[:, 1].max():+.3f} z {co[:, 2].min():+.3f}..{co[:, 2].max():+.3f}, "
        f"{len(part.data.polygons)} tris")
    return out


# GH-1706 (lead approval 26 Nov 2026, placement A then option B): at_spot's binoculars HUNG ON THE CHEST on a neck
# strap, barrels down and leaning 25 degrees with the top toward him, on his spine bone -- the hands of a standing
# spotter hang, so optics at the eyes floated in front of his face (they were one 0.24 x 0.16 x 0.12 m box, about 1.3x
# the width and 1.7x the height of real 7x50 field glasses, untextured, so the runtime drew it on the palette's metal
# surface as a flat black slab in the garage). Real sizes: two 8-sided barrels, radius 0.034 m, 0.16 m long, centres
# 0.11 m apart, their sides shaded smooth, joined by a 0.05 (y) x 0.04 (z) x 0.03 (x) bridge at the eyepiece (top)
# end; the barrel centre 0.30 m below the eye. They REST on his body: slid back until their flat back face is 5 mm off
# the most forward point of his surface inside their own width (ray-cast, BVH), which on this figure is the top of
# the magazine-pouch row; a first build measured his widest point instead (a vertex 0.29 m to his side) and stood
# them 3-12 cm off his chest. Two flat bands, 0.02 x 0.004 m, run from a lug on each barrel's outer side just under
# its eyepiece to his collar at 1.45 m, 0.07 m either side of his centre line. Coloured by the bake: the glasses take
# a helmet texel (the darker end of its olive, see `_helmet_uv`), the strap the median dark plate-carrier texel, so
# everything joins the textured `uniform` primitive and the file ships no untextured mesh.
#
# GH-1706 shipped them as a graft onto the old GLB (tools/src/meshes/binoculars-graft.ts) because the Spike's Meshy
# remesh is lost; since GH-1847 this importer builds the file again (the Spike recovered from the shipped GLB,
# `_recovered_spike`), and these same numbers give the same glasses to 0.2 mm.
# GH-1847 (the lead, 29 Nov 2026, from the mock sheets: "the second soldier should hold a gun or a rifle and watch with
# the binoculars"): the spotter carries the KDF carbine (`art/parts/kdf_carbine`, 380 tris, its own bake in the team
# atlas's third slot) SLUNG muzzle-down across his front, its pistol grip by his right hip where his right fist closes on
# it in idle and move. It rides a bone of its own, `at_spot_sling`, whose head is the grip: the motion pass swings it
# about that point, as a sling lets a carbine swing, wherever a stride or the kneel's raised thigh would cut it
# (`motion/spotter.ts`). The frame is the approved mock's: butt to muzzle along CARBINE_AXIS (forward, his left, up),
# its top toward his chest; then moved straight forward until every vertex clears his torso, hips and thighs by
# CARBINE_GAP.
SPOT_CARBINE = {"at_team": "at_spot"}
CARBINE_GLB = os.path.join(REPO, "art", "parts", "kdf_carbine", "kdf_carbine.glb")
CARBINE_STATIONS = os.path.join(REPO, "art", "parts", "kdf_carbine", "stations.json")
CARBINE_AXIS = (0.12, 0.42, -0.9)
CARBINE_TOP = (-1.0, 0.0, 0.15)
CARBINE_GRIP_AT = (-0.11, 1.02)   # the pistol grip: across from his centre line (his right is -y), and its height
CARBINE_GAP = 0.015
# The part file's own bake is BLACK (a flat 1024 x 1024 JPEG: `export_kdf_carbine_part.py` exported a generated image,
# which the exporter regenerates black, the bug `_recovered_spike` names), so the carbine's colour is taken where that
# script cut it from: the right half of the Rifle Squad atlas at its BASE_REV, the revision the part's UVs index.
CARBINE_BAKE = ("13f667ff41bcea9c382e357a13afb96d6151b752", "art/meshes/inf_squad.glb")


def _carbine_part():
    """kdf_carbine as shipped, in its own frame (butt at -X, its top +Z), with its bake: (object, image)."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=CARBINE_GLB)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    if len(meshes) != 1:
        raise SystemExit(f"kdf_carbine: expected one mesh, got {[o.name for o in new]}")
    ob = meshes[0]
    for o in new:
        if o is not ob:
            bpy.data.objects.remove(o, do_unlink=True)
    ob.parent = None
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    mat = ob.data.materials[0]
    black = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    ob.name = ob.data.name = "at_carbine"
    ob["rl_role"] = "weapon"
    img = _carbine_bake()
    bpy.data.images.remove(black)
    log(f"kdf_carbine: {len(ob.data.polygons)} tris, bake {tuple(img.size)} from {CARBINE_BAKE[1]}@{CARBINE_BAKE[0][:9]} "
        f"(the part file's own is black)")
    return ob, img


def _carbine_bake():
    """The carbine's bake: the right half of CARBINE_BAKE's atlas, as a FILE image (through a lossless PNG, as the
    recovered Spike's: a copy of a GENERATED image comes back black)."""
    import subprocess
    import tempfile
    rev, rel = CARBINE_BAKE
    glb = subprocess.run(["git", "-C", REPO, "show", f"{rev}:{rel}"], check=True, capture_output=True).stdout
    n = int.from_bytes(glb[12:16], "little")
    j = json.loads(glb[20:20 + n])
    bin0 = 20 + n + 8
    if len(j["images"]) != 1:
        raise SystemExit(f"kdf_carbine: {rel}@{rev} carries {len(j['images'])} images, expected the one atlas")
    bv = j["bufferViews"][j["images"][0]["bufferView"]]
    tmpd = tempfile.mkdtemp(prefix="carbine-bake-")
    tmp = os.path.join(tmpd, "atlas.jpg")
    with open(tmp, "wb") as fh:
        fh.write(glb[bin0 + bv.get("byteOffset", 0):bin0 + bv.get("byteOffset", 0) + bv["byteLength"]])
    atlas = bpy.data.images.load(tmp)
    w, h = atlas.size
    if (w, h) != (2 * TEXTURE_PX, TEXTURE_PX):
        raise SystemExit(f"kdf_carbine: {rel}@{rev} atlas {w}x{h}, expected {2 * TEXTURE_PX}x{TEXTURE_PX}")
    ch = atlas.channels
    px = np.array(atlas.pixels[:], dtype=np.float32).reshape(h, w, ch)[:, w // 2:, :]
    if float(px[..., :3].std()) < 0.02:
        raise SystemExit(f"kdf_carbine: the right half of {rel}@{rev} is flat -- no bake to take")
    crop = bpy.data.images.new("carbine_crop", w // 2, h, alpha=(ch == 4))
    crop.pixels = np.ascontiguousarray(px).ravel().tolist()
    half = os.path.join(tmpd, "carbine_half.png")
    crop.filepath_raw = half
    crop.file_format = "PNG"
    crop.save()
    bpy.data.images.remove(crop)
    bpy.data.images.remove(atlas)
    img = bpy.data.images.load(half)
    img.name = "part_color_kdf_carbine"
    return img


def _sling_carbine(ob, parts, x, y):
    """Lay the carbine slung on the spotter (placed at x, y). Returns (object, sling pivot = the grip, axis)."""
    from mathutils.bvhtree import BVHTree
    with open(CARBINE_STATIONS) as fh:
        grip_part = Vector(json.load(fh)["stations"]["grip"]["point"])
    X = Vector(CARBINE_AXIS).normalized()
    top = Vector(CARBINE_TOP)
    Z = (top - X * top.dot(X)).normalized()
    Y = Z.cross(X)
    R = Matrix((X, Y, Z)).transposed()
    want = Vector((x, y + CARBINE_GRIP_AT[0], CARBINE_GRIP_AT[1]))
    M = Matrix.Translation(want - R @ grip_part) @ R.to_4x4()
    _transform(ob, M)
    body = [parts[n] for n in parts if not n.startswith(("upperarm", "forearm", "elbow", "deltoid", "calf", "knee"))]
    verts, polys = [], []
    for b in body:
        base = len(verts)
        verts += [tuple(v.co) for v in b.data.vertices]
        polys += [tuple(base + i for i in p.vertices) for p in b.data.polygons]
    bvh = BVHTree.FromPolygons(verts, polys)
    need = -9.0
    for v in ob.data.vertices:
        hit = bvh.ray_cast(Vector((x + 2.0, v.co.y, v.co.z)), Vector((-1.0, 0.0, 0.0)))
        if hit[0] is not None:
            need = max(need, hit[0].x + CARBINE_GAP - v.co.x)
    if need <= -9.0:
        raise SystemExit("at_spot: no body surface behind the carbine")
    _transform(ob, Matrix.Translation((need, 0.0, 0.0)))
    pivot = Vector(M @ grip_part) + Vector((need, 0.0, 0.0))
    co = _coords(ob)
    log(f"at_spot: carbine slung, grip at ({pivot.x:.3f}, {pivot.y:+.3f}, {pivot.z:.3f}) after {need:+.3f} forward "
        f"to clear {sorted(n for n in parts if parts[n] in body)} by {CARBINE_GAP}; "
        f"x {co[:, 0].min():+.3f}..{co[:, 0].max():+.3f} y {co[:, 1].min():+.3f}..{co[:, 1].max():+.3f} "
        f"z {co[:, 2].min():.3f}..{co[:, 2].max():.3f}")
    return ob, np.array(tuple(pivot)), np.array(tuple(X))


BINO_DROP = 0.30       # barrel centre below the eye, m
BINO_R = 0.034         # barrel radius, m (8-sided)
BINO_LEN = 0.16        # barrel length, m, along their axis: barrels hang down
BINO_SPACING = 0.11    # barrel centre to centre, m, across y
BINO_BRIDGE = (0.03, 0.05, 0.04)   # x (depth), y (width), z (height), m
BINO_GAP = 0.005       # back face to body surface where they rest, m
BINO_TILT_DEG = 25.0   # lean from vertical, top toward the chest
BINO_HALF_WIDTH = BINO_SPACING / 2.0 + BINO_R
STRAP_WIDTH = 0.02
STRAP_THICK = 0.004
COLLAR_HEIGHT = 1.45   # where each band meets the collar, m (absolute)
COLLAR_OFF = 0.07      # ... this far either side of his centre line, m
STRAP_LIFT = 0.001     # the band's back face off the collar surface, m
LUG_DOWN = 0.012       # the lug: this far below the barrel's top, on its outer side, m
STRAP_DARK_LUM = 0.12  # a plate-carrier texel is "black" below this luminance (sRGB-encoded)
ATLAS_MARGIN_PX = 32   # a strap texel keeps this far from every edge of the figure's slot of the atlas, px
#: The figure's slot of the atlas ends at this u (`_spike_part` sets it: 0.5 for figure + Spike, 1/3 with the carbine).
FIGURE_U_HI = 0.5
HELMET_CROWN = 0.08    # the helmet crown: cranium faces within this of the cranium top, m
HELMET_DARK_Q = 0.2    # the luminance quantile of the crown's olive texels the binoculars take (the darker olive)


def _helmet_uv(cranium, mat):
    """The UV of a helmet-crown face in the helmet's own olive (the approved colour source), read off the base-colour
    image the material uses now (the figure+Spike atlas on at_team), with the RGB it samples there. Of the crown faces
    whose texel is olive-hued (green at least red, above blue), the one at the `HELMET_DARK_Q` quantile of luminance.
    Measured on this bake: the crown is a mid olive (quantiles 0.25-1 about 0.41-0.45 R, 0.51-0.56 G, 0.28-0.34 B,
    sRGB-encoded) with ONE near-black mount texel (0.07) at quantile 0; that one put the glasses black on the black
    plate carrier, where they vanished in the garage (26 Nov, Metal), so the darker end of the olive is taken instead."""
    img = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE"
               and any(l.to_socket.name == "Base Color" for l in n.outputs[0].links))
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, img.channels)
    cents, uvs = _face_uv_table(cranium)
    top = cents[:, 2].max()
    crown = np.where(cents[:, 2] >= top - HELMET_CROWN)[0]
    if len(crown) == 0:
        raise SystemExit("at_spot: no helmet crown faces to colour the binoculars from")
    rgb = []
    for i in crown:
        u, v = uvs[i]
        rgb.append(px[min(h - 1, max(0, int(v * h))), min(w - 1, max(0, int(u * w))), :3])
    rgb = np.array(rgb)
    olive = np.where((rgb[:, 1] >= rgb[:, 0]) & (rgb[:, 1] > rgb[:, 2]))[0]
    if len(olive) == 0:
        raise SystemExit("at_spot: no olive-hued helmet crown texel to colour the binoculars from")
    lum = rgb[olive] @ np.array([0.2126, 0.7152, 0.0722])
    order = olive[np.argsort(lum)]
    k = int(order[int(HELMET_DARK_Q * (len(order) - 1))])
    q = [tuple(round(float(c), 3) for c in rgb[order[int(f * (len(order) - 1))]]) for f in (0.0, 0.25, 0.5, 0.75, 1.0)]
    log(f"at_spot: helmet crown olive texels {len(olive)} of {len(crown)}, sRGB-encoded at quantiles 0/.25/.5/.75/1 {q}")
    return tuple(float(c) for c in uvs[crown[k]]), tuple(round(float(c), 3) for c in rgb[k]), len(olive)


def _dark_uv(torso, mat, front_of):
    """The UV of the median dark plate-carrier face (luminance below `STRAP_DARK_LUM`) among the torso's faces in
    front of x `front_of`, with its RGB: the strap's black."""
    img = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE"
               and any(l.to_socket.name == "Base Color" for l in n.outputs[0].links))
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, img.channels)
    cents, uvs = _face_uv_table(torso)
    dark = []
    for i in np.where(cents[:, 0] > front_of)[0]:
        u, v = uvs[i]
        rgb = px[min(h - 1, max(0, int(v * h))), min(w - 1, max(0, int(u * w))), :3]
        lum = float(rgb @ np.array([0.2126, 0.7152, 0.0722]))
        mu, mv = ATLAS_MARGIN_PX / w, ATLAS_MARGIN_PX / h
        # The figure owns the atlas's first slot (u below FIGURE_U_HI); an edge texel bleeds into the next at distant mips.
        if lum < STRAP_DARK_LUM and mu <= u <= FIGURE_U_HI - mu and mv <= v <= 1 - mv:
            dark.append((lum, i, rgb))
    if not dark:
        raise SystemExit("at_spot: no dark plate-carrier texel for the strap")
    dark.sort(key=lambda d: d[0])
    _, i, rgb = dark[(len(dark) - 1) // 2]
    return tuple(float(c) for c in uvs[i]), tuple(round(float(c), 3) for c in rgb), len(dark)


def _band(name, a, b):
    """A flat band STRAP_WIDTH x STRAP_THICK from `a` to `b`, its width across the figure (y)."""
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    w = (Vector((0.0, 1.0, 0.0)) - d * d.y).normalized()
    t = d.cross(w)
    verts = [tuple(e + sw * STRAP_WIDTH / 2.0 * w + st * STRAP_THICK / 2.0 * t)
             for e in (a, b) for sw, st in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    return kit._mesh(name, verts, faces, "uniform")


def _chest_binoculars(name, parts, x, y, eye_z, mat):
    """at_spot's binoculars hung on his chest on a neck strap (GH-1706; header above): returns the glasses' and the
    strap's objects, every loop on one texel of the bake."""
    from mathutils.bvhtree import BVHTree
    zc = eye_z - BINO_DROP
    tilt = math.radians(BINO_TILT_DEG)
    verts, polys = [], []
    for ob in parts.values():
        base = len(verts)
        verts += [tuple(v.co) for v in ob.data.vertices]
        polys += [tuple(base + i for i in p.vertices) for p in ob.data.polygons]
    bvh = BVHTree.FromPolygons(verts, polys)

    def surface_x(py, pz):
        hit = bvh.ray_cast(Vector((x + 2.0, py, pz)), Vector((-1.0, 0.0, 0.0)))
        return hit[0].x if hit[0] is not None and hit[0].x > x else None

    back = BINO_R * math.cos(math.pi / 8) / math.cos(tilt)
    half = BINO_LEN / 2.0 * math.cos(tilt)
    best = None
    for kz in range(int(round((2 * half) / 0.005)) + 1):
        pz = zc - half + kz * 0.005
        for k in range(-2, 3):
            sx = surface_x(y + k / 2.0 * (BINO_HALF_WIDTH - 0.005), pz)
            if sx is None:
                continue
            need = sx + BINO_GAP + back + (pz - zc) * math.tan(tilt)
            if best is None or need > best[0]:
                best = (need, pz)
    if best is None:
        raise SystemExit(f"{name}: no body surface behind the glasses")
    axis_x, contact = best
    lean = Matrix.Translation((axis_x, 0.0, zc)) @ Matrix.Rotation(-tilt, 4, "Y") @ Matrix.Translation((0.0, 0.0, -zc))
    glasses = []
    for k, side in enumerate((-1.0, 1.0)):
        ob = kit.prism(f"{name}_barrel{k}", BINO_R, BINO_R, BINO_LEN,
                       (0.0, y + side * BINO_SPACING / 2.0, zc - BINO_LEN / 2.0), sides=8, role="uniform")
        # Smooth sides, flat caps: the side quads smooth, the two rings of cap edges sharp.
        for p in ob.data.polygons:
            p.use_smooth = len(p.vertices) == 4
        for e in ob.data.edges:
            a, b = (ob.data.vertices[i].co for i in e.vertices)
            e.use_edge_sharp = abs(a.z - b.z) < 1e-9
        glasses.append(ob)
    glasses.append(kit.box(f"{name}_bridge", BINO_BRIDGE, (0.0, y, zc + BINO_LEN / 2.0 - BINO_BRIDGE[2] / 2.0), "uniform"))
    for ob in glasses:
        _transform(ob, lean)
    lugs = [lean @ Vector((0.0, y + side * (BINO_SPACING / 2.0 + BINO_R), zc + BINO_LEN / 2.0 - LUG_DOWN))
            for side in (-1.0, 1.0)]
    collars = []
    for side in (-1.0, 1.0):
        cx = surface_x(y + side * COLLAR_OFF, COLLAR_HEIGHT)
        if cx is None:
            raise SystemExit(f"{name}: no collar surface at z {COLLAR_HEIGHT}")
        collars.append((cx + STRAP_THICK / 2.0 + STRAP_LIFT, y + side * COLLAR_OFF, COLLAR_HEIGHT))
    strap = [_band(f"{name}_strap{k}", lugs[k], collars[k]) for k in range(2)]
    for ob in glasses + strap:
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(ob.data)
        bm.free()
    uv, rgb, n = _helmet_uv(parts["cranium"], mat)
    suv, srgb, sn = _dark_uv(parts["torso"], mat, x)
    for obs, tex in ((glasses, uv), (strap, suv)):
        for ob in obs:
            me = ob.data
            layer = me.uv_layers.new(name=parts["cranium"].data.uv_layers.active.name)
            for loop in layer.data:
                loop.uv = tex
            me.materials.append(mat)
    tris = sum(sum(len(p.vertices) - 2 for p in ob.data.polygons) for ob in glasses + strap)
    co = np.concatenate([_coords(ob) for ob in glasses])
    log(f"{name}: hung on the chest, leaning {BINO_TILT_DEG} deg, barrel axis x {axis_x:.3f} at z {zc:.3f} "
        f"(eye {eye_z:.3f} - {BINO_DROP}), resting {BINO_GAP} m off the body at z {contact:.3f}; "
        f"x {co[:, 0].min():+.3f}..{co[:, 0].max():+.3f} y {co[:, 1].min():+.3f}..{co[:, 1].max():+.3f} "
        f"z {co[:, 2].min():.3f}..{co[:, 2].max():.3f}; {tris} tris; helmet uv {tuple(round(c, 4) for c in uv)} "
        f"rgb {rgb} (q{HELMET_DARK_Q} of {n} olive crown faces); strap lugs "
        f"{[tuple(round(c, 3) for c in l) for l in lugs]} -> collars {[tuple(round(c, 3) for c in c_) for c_ in collars]}, "
        f"black uv {tuple(round(c, 4) for c in suv)} rgb {srgb} (median of {sn} dark carrier faces)")
    return glasses + strap


def build_team(team_id):
    assert_script_owns(rig.TEAM_MESH_OWNER, team_id, "TEAM_MESH_OWNER", __file__, REPO)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    src, height, mat = _load_figure(team_id)
    carbine = _carbine_part() if team_id in SPOT_CARBINE else None
    spike = _spike_part(team_id, src, mat, carbine) if team_id in SPIKE_PART else None
    global _SPIKE_REST
    _SPIKE_REST = _tri_samples(spike, 12) if spike is not None else None
    figures = rig.TEAM_FIGURES[team_id]
    parts, bones, forced = [], [], {}
    infos = {}
    for spec in figures:
        p, b, f, info = _figure(src, height, mat, spec, measured_elbow=team_id in MEASURED_ELBOW_TEAMS)
        parts += p
        bones += b
        forced.update(f)
        infos[spec["prefix"]] = info
    bpy.data.objects.remove(src, do_unlink=True)
    # GH-1847: each upper arm's hinge front in the bind pose, glTF axes (x, z, -y), read by the motion pass's hold
    # (`motion/hold.ts`, `hingeFront`) and by the hinge gate.
    hinge = {
        f"{prefix}_upperarm_{name}": [round(f[0], 6), round(f[2], 6), round(-f[1], 6)]
        for prefix, info in infos.items()
        for side, name in ((0, "L"), (1, "R"))
        for f in (info["joints"]["arm"][side].get("front"),) if f is not None
    }
    if hinge:
        bpy.context.scene["rl_elbow_hinge"] = hinge

    # Crew weapons -- kit geometry, positions from teams.py / rig.py.
    if team_id == "at_team":
        # The Spike rests on at_fire's right (SPIKE_SIDE) shoulder beside his head, placed by
        # `_shoulder_launcher` from this figure's own measured head, neck and
        # shoulders (see the comment above it) -- not on his centre line,
        # where rig._at_extras' kit anchor ran it through his head. Level,
        # length 1.16, as teams.at_team. Sight, pistol grip and the support
        # handle are part of the launcher and ride the same forearm.
        fire_spec = next(s for s in figures if s["prefix"] == "at_fire")
        fx, fy = fire_spec["x"], fire_spec["y"]
        seat = infos["at_fire"]["launcher"]
        ax, ay, az = seat["at"]
        if spike is None:
            tube = kit.launcher("at_tube", (fx + ax, fy + ay, az), pitch=0.0, length=TUBE_LENGTH, radius=TUBE_RADIUS)
            for name, size, c in seat["boxes"]:
                tube += [kit.box(f"at_tube_{name}", size, (fx + c[0], fy + c[1], c[2]), "weapon")]
        else:
            tube = _seat_spike(spike, seat, fx, fy, mat)
        spot_spec = next(s for s in figures if s["prefix"] == "at_spot")
        spot = infos["at_spot"]
        binos = _chest_binoculars("at_binos", spot["parts"], spot_spec["x"], spot_spec["y"], spot["eye_z"], mat)
        forced.update({ob: f"at_fire_forearm_{SPIKE_FOREARM}" for ob in tube})
        # GH-1847 (the lead, 29 Nov): the glasses and their strap on bones of their own, so the motion pass can raise
        # the glasses to his eyes (`motion/spotter.ts`) and fold the strap away while they are up; at rest both are
        # exactly where they hung on the spine.
        glasses = [ob for ob in binos if "_strap" not in ob.name]
        strap = [ob for ob in binos if "_strap" in ob.name]
        if len(strap) != 2 or not glasses:
            raise SystemExit(f"at_team: expected the glasses and two strap bands, got {[ob.name for ob in binos]}")
        gc = np.concatenate([_coords(ob) for ob in glasses]).mean(axis=0)
        sc = np.concatenate([_coords(ob) for ob in strap])
        collar = sc[sc[:, 2] >= sc[:, 2].max() - 0.01].mean(axis=0)
        bones.append(("at_spot_binos", "at_spot_spine", tuple(gc), tuple(gc + np.array((0.0, 0.0, 0.1)))))
        bones.append(("at_spot_strap", "at_spot_spine", tuple(collar), tuple(collar + np.array((0.0, 0.0, 0.1)))))
        forced.update({ob: "at_spot_binos" for ob in glasses})
        forced.update({ob: "at_spot_strap" for ob in strap})
        sling, pivot, axis = _sling_carbine(carbine[0], spot["parts"], spot_spec["x"], spot_spec["y"])
        bones.append(("at_spot_sling", "at_spot_spine", tuple(pivot), tuple(pivot + axis * 0.1)))
        forced[sling] = "at_spot_sling"
        parts += tube + binos + [sling]
        log(f"at_team: tube axis ({fx + ax:.3f}, {fy + ay:.3f}, {az:.3f}) beside the standing gunner's head")
    elif team_id == "demo_squad":
        charge = kit.demo_charge("demo_charge", (0.76, -0.16, 0.0))
        # The reel worn on the back, not through the shins: kit.cable_spool
        # draws its disc 0.30 above `at`, so `at` is set 0.50 below the
        # mid-back and 0.16 behind the spine line.
        spool = kit.cable_spool("demo_spool", (-0.36 - 0.16, 0.28, 0.50))
        bones.append(rig._prop_bone((0.76, -0.16, 0.10)))
        forced.update({ob: "prop" for ob in charge})
        forced.update({ob: "demo_b_spine" for ob in spool})
        # The rifle at the hung right hand, level: build kit's own assembly
        # and slide it from kit's chest anchor to this figure's wrist.
        wrist = Vector(infos["demo_b"]["joints"]["arm"][1]["wrist"]) + Vector((-0.36, 0.28, 0.0))
        anchor_kit = Vector(rig._weapon_anchor((-0.36, 0.28, 0.0), 0.0, "standing", False))
        anchor_want = wrist + Vector((0.03, 0.0, 0.065))
        rifle = rig._weapon_parts("demo_b", (-0.36, 0.28, 0.0), posture="standing", aim=False)
        for ob in rifle:
            _transform(ob, Matrix.Translation(anchor_want - anchor_kit))
            forced[ob] = "demo_b_forearm_R"
        parts += charge + spool + rifle
        log(f"demo_squad: rifle anchor moved {tuple(round(c, 3) for c in (anchor_want - anchor_kit))} to the wrist "
            f"(z {wrist.z:.3f}); spool disc centre z 0.80 on the back")
    else:
        raise SystemExit(f"no crew weapon rule for {team_id}")

    want = {f"{s['prefix']}_forearm_{SPIKE_FOREARM}" for s in figures if s["weapon"] == "launcher"}
    if want - set(forced.values()):
        raise SystemExit(f"{team_id}: launcher declared but not bound: {want - set(forced.values())}")

    if os.environ.get("KDF_DEBUG"):
        for ob in sorted(parts, key=lambda o: o.name):
            c = _coords(ob)
            log(f"  part {ob.name:24s} role {ob.get('rl_role'):8s} mat {[m.name for m in ob.data.materials]} "
                f"x {c[:, 0].min():+.2f}..{c[:, 0].max():+.2f} y {c[:, 1].min():+.2f}..{c[:, 1].max():+.2f} "
                f"z {c[:, 2].min():+.2f}..{c[:, 2].max():+.2f} -> {forced.get(ob, '(table)')}")
    arm_obj = rig.build_armature(bones)
    prefixes = {s["prefix"] for s in figures}
    rig.rig_parts(parts, arm_obj, forced, prefixes)
    merged = rig.join_by_role(parts)
    for role, ob in merged.items():
        mats = [m.name for m in ob.data.materials if m is not None]
        if len(mats) > 1:
            raise SystemExit(f"{team_id}: role {role} joined with {len(mats)} materials -- a blob missed _pin_uv")
    rig.build_clips(arm_obj, team_id)
    stray = [o.name for o in bpy.data.objects if o is not arm_obj and o not in merged.values()]
    if stray:
        raise SystemExit(f"{team_id}: objects in the scene that are neither the rig nor a role mesh: {stray}")
    slots = (2 + (team_id in SPOT_CARBINE)) if spike is not None else 1
    _prepare_texture(mat, cap=(slots * TEXTURE_PX, TEXTURE_PX))
    path = os.path.join(OUT_DIR, f"{team_id}.glb")
    export_glb_textured(arm_obj, path)
    blend_out = os.environ.get("KDF_BLEND_OUT")
    if blend_out:
        # The scene this export was made from (armature, joined role meshes, every clip) as the .blend source of
        # record, as import_meshy_crew_team.py's CREW_BLEND_OUT does. Saved AFTER the export: packing an image
        # re-encodes it, and the GLB must not depend on whether a .blend was asked for.
        for im in bpy.data.images:
            if im.packed_file is None and im.size[0] and im.source in ("GENERATED", "FILE"):
                im.pack()
        os.makedirs(os.path.dirname(blend_out), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=blend_out, copy=True)
        log(f"{team_id}: scene saved to {blend_out}")
    tris = {role: len(ob.data.polygons) for role, ob in merged.items()}
    log(f"{team_id}: wrote {path} ({os.path.getsize(path)} bytes), roles {sorted(merged)}, "
        f"{sum(tris.values())} tris {tris}, clips {[a.name for a in bpy.data.actions]}")
    return path


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    # a bare run or `all` is the teams this script still owns (demo_squad's row stays as the rigid figure's provenance;
    # the team is import_meshy_skinned_team.py's since GH-826, and naming it here is refused by `build_team`)
    mine = os.path.relpath(os.path.abspath(__file__), REPO).replace(os.sep, "/")
    names = [n for n in SOURCES if rig.TEAM_MESH_OWNER.get(n) == mine] if argv in ([], ["all"]) else argv
    for name in names:
        if name not in SOURCES:
            raise SystemExit(f"unknown team {name!r}; have {sorted(SOURCES)}")
        build_team(name)


if __name__ == "__main__":
    main()
