"""at_team's base gear on the skinned Rifle Squad body (GH-2955; the lead's rulings of 22 Dec 2026 in
docs/superpowers/plans/2026-12-22-at-team-kit-plan.md): the Spike rebuilt in code at its sourced size -- the canister,
the command-and-launch unit (CLU) with its eyepiece, day lens, carry handle and two side grips, and the tripod, each leg
on a bone of its own -- and the observer's binoculars and their neck strap; and the team's one 2048 x 2048 atlas.
Called by `import_meshy_skinned_team.py` (the `blend` source path). Every part is rigidly bound to one bone
(`rig.rig_parts`); none is posed here: the motion pass places every one in every clip
(`tools/src/meshes/motion/at-team.ts`).

  part            bone                       rest (the bind pose: the march carry)
  spike           at_fire_spike (his spine)  the canister on the gunner's right shoulder, the CLU ahead of his chest
  tripod leg a-c  at_fire_leg_{a,b,c}        folded forward along the canister (children of at_fire_spike); 0.75 m, FIXED
  held members    at_fire_grip_{r,l}         each side grip and its two struts: children of at_fire_spike, at rest where
                                             they belong. The body's fists are closed SOLIDS (the importer capped them),
                                             0.19 m long along whatever they hold, so a grip and the ends of its struts are
                                             inside the fist that holds it: the motion pass scales a grip out while a fist
                                             is on it (the fist stands in its place, at the CLU's side) and draws it when
                                             the hand is elsewhere. Nothing is then drawn inside a hand.
  binoculars      at_spot_binos (his spine)  hanging on the observer's chest
  strap           at_spot_strap (his spine)  the two bands from the glasses to his collar

Sizes. SOURCED (the plan's section 1, Wikipedia's Spike infobox citing EuroSpike): the missile round 1,200 mm long and
130 mm across. ESTIMATES from the plan's photos 5-7 and 9 (no published dimensions exist): the canister 150 mm across
with 166 mm end caps; the CLU 0.30 m long, 0.20 m across and 0.22 m tall (the plan's sketch was 0.30 x 0.25 x 0.20: it is
5 cm narrower so that the kneeling gunner's helmet, 0.11 m to the side of his eye, clears the canister's cap beside it
with the eyepiece 0.215 m from the bore, and 2 cm taller for the lens and the eyepiece one above the other); the tripod's
legs 0.75 m, the plan's number, in one piece. The legs do NOT telescope (round 1 of this build drew a lower tube out of
each, 332 of 450 mm, to reach the ground under a gunner kneeling upright with his eye 1.19 m up; that was unsourced and is
gone). The gunner sits back on his heel instead (photos 1 and 2 show him low behind the sight), his eye about 0.98 m up,
and the motion pass spreads the fixed legs until their feet are on the ground (`motion/at-team.ts`). The pan head's column
is `HEAD_DROP_M` under the CLU: an ESTIMATE, set so that those legs stand about 22 degrees out. Binoculars: GH-1706's own (barrels
68 mm across and 0.16 m long, 0.11 m apart; `tools/src/meshes/binoculars-graft.ts`, retired with this build: its history has it). Nothing is enlarged.

The launcher's own frame ("L", Blender axes, metres): origin the canister's rear end on the bore, +X the bore, +Y the
gunner's left, +Z up. In it the eyepiece is on the gunner's side of the canister: left of it and below, so the canister
passes beside his head on the right when his eye is on the sight (photos 1, 2 and 4).

Colour: the recovered Spike's own bake (`art/parts/at_team/spike.jpg`, `at_team_part.py`), 512 x 512 at the left of the
atlas's bottom strip, as the mortar's is. Each face of the canister, the CLU and the tripod takes the bake by barycentric
uv off the nearest face of the recovered Spike of its own tone class (the light olive panels for the canister and the
CLU's body and the tripod's tubes; the dark panels for caps, lenses, the eyepiece, grips, handle and the tripod's
collars and feet). The binoculars and the strap are
texel blocks painted right of it, from the body bake's own texels (the helmet's darker olive; the carbine's dark).
Faces are told apart through the join by an integer face attribute, `rl_atlas` (0 body, 1 Spike bake, 2 texel).
No mathutils.noise.
"""
import json
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
PART_DIR = os.path.join(REPO, "art", "parts", "at_team")

# ---- the canister (SOURCED length and missile diameter; ESTIMATED canister and caps)
CAN_LEN_M = 1.20
MISSILE_D_M = 0.130
CAN_R_M = 0.075
CAP_R_M = 0.083
CAP_LEN_M = 0.055
BAND_R_M = 0.079
CAN_SIDES = 20
# ---- the CLU (ESTIMATED from photos 5-7): centre and size in L
CLU_C = (0.62, 0.17, -0.18)
CLU_SIZE = (0.30, 0.20, 0.22)
CLU_CHAMFER_M = 0.018
EYEPIECE_R_M, EYEPIECE_LEN_M, CUP_R_M, CUP_LEN_M = 0.022, 0.055, 0.031, 0.022
#: The eyepiece's axis in L (y, z), parallel to the bore. 0.215 m left of it: the kneeling gunner's helmet (0.11 m to its
#: side) then clears the canister's caps (0.083 m) beside it.
EYEPIECE_YZ = (0.215, -0.16)
#: The gunner's eye point stands this far behind the eyecup's rim. The eye point is `EYE_BEHIND_FACE_M` behind his
#: face's foremost vertex (the tip of his nose), so at 0.03 the rim stands on the plane of his nose, nothing of his face
#: ahead of it (at 0.012 the cup stood 18 mm into his nose and brow); the plan's bound is "within 30 mm".
EYE_RELIEF_M = 0.03
EYE_BEHIND_FACE_M = 0.03
#: He sights with his right eye: this far to the right of his face's centre line (half a 64 mm pupil distance).
EYE_RIGHT_M = 0.032
LENS_R_M, LENS_LEN_M = 0.046, 0.045
LENS_YZ = (0.20, -0.15)
#: The carry handle over the CLU's top: a bar along the bore, its centre line in L, and its square section.
HANDLE_X = (0.50, 0.68)
HANDLE_YZ = (0.17, -0.02)
HANDLE_SECTION_M = 0.024
#: The two side grips: vertical, this far outboard of the CLU's side faces (room for a gloved fist round each), their
#: centres' x and z in L, their length and radius (a pistol grip's: the fists were sculpted on one). They hang at the
#: body's lower edge, level with its middle along the bore (photo 6: the grips low at the unit's sides; photo 7: his
#: gloved hand on one, under the sight line): 0.12 m under the eyepiece's axis and 0.26 m ahead of his eye, so that his
#: fists are under his eye line and his elbows under his shoulders (at 0.52 and -0.215, 5.5 cm under the eye and 16 cm
#: ahead of it, his hands were at his chin and both elbows stood out level with his shoulders).
GRIP_OUT_M = 0.062
GRIP_X, GRIP_Z = 0.62, -0.28
GRIP_LEN_M, GRIP_R_M = 0.125, 0.017
GRIP_SIDES = 10
# ---- the tripod (ESTIMATED; 2.8 kg, SOURCED)
#: The pan head under the CLU, ahead of its middle: the tripod then stands ahead of the kneeling gunner's front knee
#: (under the CLU's rear third, 0.52, its legs came down through his knee and boot).
HEAD_X = 0.64
HEAD_R_M, HEAD_DROP_M = 0.034, 0.17   # the pan joint's radius, and how far the hub's centre hangs under the CLU's bottom
HUB_R_M, HUB_H_M = 0.046, 0.05
LEG_LEN_M = 0.75                     # hinge to foot: fixed (the plan's section 5.1)
LEG_UPPER_M = 0.70                   # the tube, from the hinge
LEG_LOWER_M = 0.07                   # the thinner end it stands on, to the foot
LEG_R_M = (0.015, 0.011)             # the tube, its end
LEG_SIDES = 6
FOOT_R_M, FOOT_H_M = 0.026, 0.012
HINGE_R_M = 0.04                     # each leg's hinge this far out from the hub's axis
#: Deployed: each leg's azimuth about the vertical (degrees from the bore, + to the gunner's left). One leg forward, two
#: back and out, clear of the kneeling gunner's knees (the motion pass measures the clearance).
LEG_AZIMUTH_DEG = {"a": 0.0, "b": 100.0, "c": -100.0}
#: Folded for the march: every leg forward along the canister, its foot drawn up to this far under the bore and this far
#: apart across it (three legs side by side).
FOLD_TIP_UNDER_M = 0.125
FOLD_TIP_Y = {"a": 0.075, "b": 0.11, "c": 0.04}
# ---- the march carry (the bind pose): the canister on the gunner's right shoulder
#: The bore's elevation on the shoulder, degrees (`SPIKE_CARRY_DEG`, lead-accepted 6 Oct: the carry angle stays).
CARRY_PITCH_DEG = 1.41
#: The canister's rear end at least this far behind the gunner's centre (the rigid figure's seat), and at most this far:
#: it slides back while what hangs from it stays `CARRY_HUNG_GAP_M` clear of his chest and his carbine.
CARRY_REAR_BEHIND_M = 0.19
CARRY_REAR_BEHIND_MAX_M = 0.70
CARRY_HUNG_GAP_M = 0.02
#: The canister clears the helmet's side by this much, and rests this far over the shoulder's top.
CARRY_HEAD_GAP_M = 0.02
CARRY_ON_M = 0.006
# ---- the binoculars (GH-1706's numbers)
BINO_R_M, BINO_LEN_M, BINO_SPACING_M, BINO_SIDES = 0.034, 0.16, 0.11, 8
BINO_BRIDGE = (0.03, 0.05, 0.04)
BINO_TILT_DEG = 25.0
BINO_GAP_M = 0.005
BINO_DROP_M = 0.30                   # their centre under the eye; raised by 1 cm steps while they stand in the carbine
STRAP_W_M, STRAP_T_M = 0.02, 0.004
COLLAR_OFF_M = 0.07
LUG_DOWN_M = 0.012
# ---- the atlas
BODY_V = 0.75
BLOCK_PX = 16
TEXEL_BLOCKS = {"binos": (0, 0), "strap": (1, 0), "grips": (2, 0)}
#: No texel block is darker than this, linear luminance: the darkest real dielectrics are charcoal 0.02 and rubber 0.023
#: (rts-art-direction, references/materials-and-lighting.md section 2). Read off the bake, the glasses came to 0.008, the
#: strap to 0.006 and the grips (then on the Spike bake's dark panels) to 0.009 at the median: darker than anything real.
#: A darker tone is scaled up to SWATCH_LUMA, its hue kept.
SWATCH_LUMA_FLOOR = 0.02
SWATCH_LUMA = 0.03


def log(msg):
    print(f"[at_team_gear] {msg}", flush=True)


# ---------------------------------------------------------------------------
# small builders (bmesh; every face tagged with its tone class: 0 the light olive, 1 the dark)
# ---------------------------------------------------------------------------

def _hull(bm, pts, cls, tone):
    vs = [bm.verts.new(p) for p in pts]
    out = bmesh.ops.convex_hull(bm, input=vs)
    for f in out["geom"]:
        if isinstance(f, bmesh.types.BMFace):
            f[cls] = tone
    for v in out.get("geom_interior", []) + out.get("geom_unused", []):
        if isinstance(v, bmesh.types.BMVert) and v.is_valid and not v.link_faces:
            bm.verts.remove(v)


def _chamfer_box(bm, c, size, ch, cls, tone):
    """A box with every edge chamfered by `ch`: the hull of its 24 corner points."""
    hx, hy, hz = (s / 2 for s in size)
    pts = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            for sz in (-1, 1):
                pts.append((c[0] + sx * (hx - ch), c[1] + sy * hy, c[2] + sz * (hz - ch)))
                pts.append((c[0] + sx * hx, c[1] + sy * (hy - ch), c[2] + sz * (hz - ch)))
                pts.append((c[0] + sx * (hx - ch), c[1] + sy * (hy - ch), c[2] + sz * hz))
    _hull(bm, pts, cls, tone)


def _frame(a, b):
    """Two unit vectors square to a -> b."""
    d = (Vector(b) - Vector(a)).normalized()
    u = d.orthogonal().normalized()
    return d, u, d.cross(u)


def _lathe(bm, a, b, profile, sides, cls, tones, caps=(True, True)):
    """A surface of revolution about a -> b. `profile`: (fraction along, radius); `tones`: one per profile span."""
    a = Vector(a); b = Vector(b)
    d, u, v = _frame(a, b)
    L = (b - a).length
    rings = []
    for t, r in profile:
        rings.append([bm.verts.new(a + d * (t * L) + (u * math.cos(2 * math.pi * k / sides) + v * math.sin(2 * math.pi * k / sides)) * r)
                      for k in range(sides)])
    for i in range(len(rings) - 1):
        for k in range(sides):
            f = bm.faces.new((rings[i][k], rings[i][(k + 1) % sides], rings[i + 1][(k + 1) % sides], rings[i + 1][k]))
            f[cls] = tones[i]
    if caps[0]:
        f = bm.faces.new(list(reversed(rings[0]))); f[cls] = tones[0]
    if caps[1]:
        f = bm.faces.new(rings[-1]); f[cls] = tones[-1]


def _bar(bm, pts, half, cls, tone):
    """A square-section bar along a polyline (each span the hull of its two end sections)."""
    for p, q in zip(pts[:-1], pts[1:]):
        d, u, v = _frame(p, q)
        hull = []
        for end in (Vector(p), Vector(q)):
            for su in (-1, 1):
                for sv in (-1, 1):
                    hull.append(end + u * (su * half) + v * (sv * half))
        _hull(bm, hull, cls, tone)


#: The role of the Spike, its sight, its tripod and its grips (GH-2955, 24 Dec 2026): a painted tube is not gunmetal, and
#: in `weapon` it took the renderer's sun glint along its whole length. The carbines, the glasses and their strap stay
#: `weapon`.
LAUNCHER_ROLE = "launcher"


def _finish(name, bm, cls, mat, role, atlas_kind, smooth_deg=None):
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    tone = [int(f[cls]) for f in bm.faces]
    bm.loops.layers.uv.verify()
    bm.faces.layers.int.remove(cls)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for p in me.polygons:
        p.use_smooth = False
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    me.materials.append(mat)
    ob["rl_role"] = role
    attr = me.attributes.new("rl_atlas", "INT", "FACE")
    attr.data.foreach_set("value", [atlas_kind] * len(me.polygons))
    t_attr = me.attributes.new("rl_tone", "INT", "FACE")
    t_attr.data.foreach_set("value", tone)
    return ob


def _new_bm():
    bm = bmesh.new()
    return bm, bm.faces.layers.int.new("tone")


# ---------------------------------------------------------------------------
# the launcher, in L
# ---------------------------------------------------------------------------

def tripod_head():
    """(pan joint's top, hub's centre) in L."""
    bottom = CLU_C[2] - CLU_SIZE[2] / 2
    return Vector((HEAD_X, CLU_C[1], bottom)), Vector((HEAD_X, CLU_C[1], bottom - HEAD_DROP_M))


def leg_hinge(key):
    _top, hub = tripod_head()
    az = math.radians(LEG_AZIMUTH_DEG[key])
    return hub + Vector((math.cos(az), math.sin(az), 0.0)) * HINGE_R_M


def leg_folded_dir(key):
    """The folded leg's direction in L: from its hinge to a foot drawn up under the bore near the muzzle."""
    h = leg_hinge(key)
    y, z = FOLD_TIP_Y[key], -FOLD_TIP_UNDER_M
    dy, dz = y - h.y, z - h.z
    dx = math.sqrt(max(LEG_LEN_M ** 2 - dy * dy - dz * dz, 0.0))
    return Vector((dx, dy, dz)).normalized()


def leg_deployed_dir(key, spread_deg):
    """The deployed leg's direction in L (the launcher level): `spread_deg` out from straight down, at its azimuth."""
    az = math.radians(LEG_AZIMUTH_DEG[key]); s = math.radians(spread_deg)
    return Vector((math.sin(s) * math.cos(az), math.sin(s) * math.sin(az), -math.cos(s)))


def grip_axis(side):
    """A side grip's (bottom, top) in L. `side`: 'R' the gunner's right (under the canister's flank), 'L' his left."""
    y = CLU_C[1] + (-1 if side == "R" else 1) * (CLU_SIZE[1] / 2 + GRIP_OUT_M)
    return Vector((GRIP_X, y, GRIP_Z - GRIP_LEN_M / 2)), Vector((GRIP_X, y, GRIP_Z + GRIP_LEN_M / 2))


def eye_point():
    """Where the gunner's eye is when he is on the sight, in L."""
    rear = CLU_C[0] - CLU_SIZE[0] / 2 - EYEPIECE_LEN_M - CUP_LEN_M
    return Vector((rear - EYE_RELIEF_M, EYEPIECE_YZ[0], EYEPIECE_YZ[1]))


def build_spike(mat):
    """(the launcher less its legs, {key: leg}) as objects in L, the legs FOLDED."""
    bm, cls = _new_bm()
    # the canister: rear cap, tube, a band at the CLU's mount, tube, front cap; open-looking ends (a recessed disc)
    L = CAN_LEN_M
    f = lambda x: x / L                                       # noqa: E731
    prof = [(0.0, CAP_R_M - 0.012), (f(0.004), CAP_R_M), (f(CAP_LEN_M), CAP_R_M), (f(CAP_LEN_M + 0.006), CAN_R_M),
            (f(0.30), CAN_R_M), (f(0.585), CAN_R_M), (f(0.59), BAND_R_M), (f(0.65), BAND_R_M), (f(0.655), CAN_R_M),
            (f(0.90), CAN_R_M), (f(L - CAP_LEN_M - 0.006), CAN_R_M), (f(L - CAP_LEN_M), CAP_R_M), (f(L - 0.004), CAP_R_M),
            (1.0, CAP_R_M - 0.012)]
    tones = [1, 1, 1, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1]
    _lathe(bm, (0, 0, 0), (L, 0, 0), prof, CAN_SIDES, cls, tones)
    # the missile's nose cover inside the front cap and the rear blow-out disc: the cap faces already close both ends
    # the CLU's body
    _chamfer_box(bm, CLU_C, CLU_SIZE, CLU_CHAMFER_M, cls, 0)
    # ...its mount to the canister: a saddle block between the body's top and the tube's flank
    top = CLU_C[2] + CLU_SIZE[2] / 2
    _chamfer_box(bm, (CLU_C[0], CLU_C[1] / 2 - 0.005, top - 0.012), (0.12, 0.10, 0.05), 0.008, cls, 1)
    # the eyepiece and its rubber cup, out of the rear face
    rear = CLU_C[0] - CLU_SIZE[0] / 2
    ey, ez = EYEPIECE_YZ
    _lathe(bm, (rear + 0.004, ey, ez), (rear - EYEPIECE_LEN_M - CUP_LEN_M, ey, ez),
           [(0.0, EYEPIECE_R_M + 0.006), (0.12, EYEPIECE_R_M), (EYEPIECE_LEN_M / (EYEPIECE_LEN_M + CUP_LEN_M), EYEPIECE_R_M),
            (EYEPIECE_LEN_M / (EYEPIECE_LEN_M + CUP_LEN_M) + 0.04, CUP_R_M - 0.004), (1.0, CUP_R_M)], 12, cls, [1, 1, 1, 1],
           caps=(False, True))
    # the day lens housing, out of the front face
    front = CLU_C[0] + CLU_SIZE[0] / 2
    ly, lz = LENS_YZ
    _lathe(bm, (front - 0.004, ly, lz), (front + LENS_LEN_M, ly, lz),
           [(0.0, LENS_R_M), (0.85, LENS_R_M), (1.0, LENS_R_M - 0.004), (0.80, LENS_R_M - 0.010)], 14, cls, [0, 1, 1],
           caps=(False, True))
    # the carry handle: two posts and the bar
    hy, hz = HANDLE_YZ
    h = HANDLE_SECTION_M / 2
    hm = (HANDLE_X[0] + HANDLE_X[1]) / 2
    _bar(bm, [(HANDLE_X[0] - 0.025, hy, top - 0.006), (HANDLE_X[0], hy, hz), (HANDLE_X[1], hy, hz), (HANDLE_X[1] + 0.025, hy, top - 0.006)], h, cls, 1)
    # the tripod's head: the pan joint under the CLU and the hub the legs hinge on
    pan_top, hub = tripod_head()
    _lathe(bm, pan_top + Vector((0, 0, 0.004)), hub + Vector((0, 0, HUB_H_M / 2)),
           [(0.0, HEAD_R_M + 0.008), (0.25, HEAD_R_M + 0.008), (0.3, HEAD_R_M), (1.0, HEAD_R_M)], 12, cls, [1, 1, 1], caps=(False, False))
    _lathe(bm, hub + Vector((0, 0, HUB_H_M / 2)), hub - Vector((0, 0, HUB_H_M / 2)),
           [(0.0, HEAD_R_M), (0.08, HUB_R_M), (0.92, HUB_R_M), (1.0, HUB_R_M - 0.01)], 12, cls, [1, 1, 1])
    body = _finish("at_fire_spike_body", bm, cls, mat, LAUNCHER_ROLE, 1)
    legs = {}
    for key in LEG_AZIMUTH_DEG:
        a = leg_hinge(key); d = leg_folded_dir(key)
        bm, cls = _new_bm()
        U = LEG_UPPER_M
        _lathe(bm, a, a + d * U, [(0.0, LEG_R_M[0] + 0.004), (0.03 / U, LEG_R_M[0] + 0.004), (0.035 / U, LEG_R_M[0]), (1.0 - 0.03 / U, LEG_R_M[0]),
                                  (1.0 - 0.028 / U, LEG_R_M[0] + 0.004), (1.0, LEG_R_M[0] + 0.004)], LEG_SIDES, cls, [1, 1, 0, 1, 1])
        lo = LEG_LEN_M - LEG_LOWER_M
        _lathe(bm, a + d * lo, a + d * LEG_LEN_M, [(0.0, LEG_R_M[1]), (1.0 - FOOT_H_M / LEG_LOWER_M, LEG_R_M[1]),
                                                (1.0 - FOOT_H_M / LEG_LOWER_M, FOOT_R_M), (1.0, FOOT_R_M - 0.004)], LEG_SIDES, cls, [0, 1, 1])
        # the two tubes of a leg are the light olive (round 5, G: the tripod read as a black bar); collars and foot dark
        legs[key] = _finish(f"at_fire_leg_{key}", bm, cls, mat, LAUNCHER_ROLE, 1)
    held = {}
    for side in ("R", "L"):
        bm, cls = _new_bm()
        g0, g1 = grip_axis(side)
        _lathe(bm, g0, g1, [(0.0, GRIP_R_M - 0.003), (0.06, GRIP_R_M), (0.94, GRIP_R_M), (1.0, GRIP_R_M - 0.003)], GRIP_SIDES, cls, [1, 1, 1])
        # ...and a strut to the body at each end of it (they end inside the fist that holds it, so they go with it)
        face_y = CLU_C[1] + (-1 if side == "R" else 1) * (CLU_SIZE[1] / 2 - 0.004)
        # (the lower one rises to the body's lower edge: the grip hangs below it)
        low = CLU_C[2] - CLU_SIZE[2] / 2 + 0.02
        for end, dz, fz in ((g0, -0.004, max(g0.z - 0.004, low)), (g1, 0.004, g1.z + 0.004)):
            _bar(bm, [(GRIP_X, end.y, end.z + dz), (GRIP_X, face_y, fz)], 0.010, cls, 1)
        held[f"grip_{side.lower()}"] = (_finish(f"at_fire_grip_{side.lower()}", bm, cls, mat, LAUNCHER_ROLE, 1), (g0 + g1) / 2)
    return body, legs, held


def paint_from_bake(ob, strip_frac):
    """Each face's uv off the recovered Spike's nearest face of its tone class (module docstring), then into the strip's
    left square. The object is in L, where the recovered Spike's reference is too."""
    with open(os.path.join(PART_DIR, "spike_ref.json")) as fh:
        ref = json.load(fh)
    V = np.array(ref["vertices"]); UV = np.array(ref["uv"]); T = np.array(ref["triangles"])
    # the reference faces' own tone: the bake's texel under each face's centroid, light or dark by its luminance
    img = bpy.data.images.load(os.path.join(PART_DIR, "spike.jpg"))
    W, H = img.size
    px = np.empty(W * H * 4, np.float32); img.pixels.foreach_get(px); px = px.reshape(H, W, 4)
    bpy.data.images.remove(img)
    cuv = UV[T].mean(1)
    xs = np.clip((cuv[:, 0] * W).astype(int), 0, W - 1); ys = np.clip((cuv[:, 1] * H).astype(int), 0, H - 1)
    lum = px[ys, xs, :3] @ np.array([0.2126, 0.7152, 0.0722])
    cut = float(np.median(lum))
    area = 0.5 * np.linalg.norm(np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]), axis=1)
    big = area > np.percentile(area, 25)        # a sliver's uv footprint is a line of texels
    trees = {}
    for tone, sel in ((0, (lum >= cut) & big), (1, (lum < cut) & big)):
        idx = np.nonzero(sel)[0]
        trees[tone] = (BVHTree.FromPolygons([Vector(v) for v in V], [tuple(int(i) for i in T[i]) for i in idx]), idx)
    me = ob.data
    tone = np.zeros(len(me.polygons), np.int32); me.attributes["rl_tone"].data.foreach_get("value", tone)
    uvl = me.uv_layers.active.data if me.uv_layers else me.uv_layers.new(name="UVMap").data

    def bary(p, a, b, c):
        v0, v1, v2 = b - a, c - a, p - a
        d00, d01, d11, d20, d21 = v0 @ v0, v0 @ v1, v1 @ v1, v2 @ v0, v2 @ v1
        den = d00 * d11 - d01 * d01
        if abs(den) < 1e-18:
            return np.array([1.0, 0.0, 0.0])
        v = (d11 * d20 - d01 * d21) / den; w = (d00 * d21 - d01 * d20) / den
        out = np.clip(np.array([1.0 - v - w, v, w]), 0.0, 1.0)
        return out / out.sum()
    used = {0: set(), 1: set()}
    for poly in me.polygons:
        tree, idx = trees[int(tone[poly.index])]
        c = Vector(poly.center)
        _loc, _n, fi, _d = tree.find_nearest(c)
        t = T[idx[fi]]; used[int(tone[poly.index])].add(int(idx[fi]))
        a, b, cc = V[t[0]], V[t[1]], V[t[2]]
        # the new face laid INSIDE the reference face's uv triangle: each corner the nearest point of that triangle
        for li in poly.loop_indices:
            p = np.array(me.vertices[me.loops[li].vertex_index].co)
            n = np.cross(b - a, cc - a); n = n / max(np.linalg.norm(n), 1e-12)
            w = bary(p - n * ((p - a) @ n), a, b, cc)
            # ...drawn 15 % toward its centroid, off the island's edge (a 512 bake's padding is thin)
            w = 0.85 * w + 0.15 / 3.0
            u, v = w @ UV[t]
            uvl[li].uv = (strip_frac * u, strip_frac * v)
    me.attributes.remove(me.attributes["rl_tone"])
    return {k: len(v) for k, v in used.items()}


# ---------------------------------------------------------------------------
# the binoculars and their strap (GH-1706's shapes, rebuilt for this chest)
# ---------------------------------------------------------------------------

def texel_uv(name, atlas_px):
    cx, cy = TEXEL_BLOCKS[name]
    strip = round(atlas_px * (1.0 - BODY_V))
    px = strip + (cx + 0.5) * BLOCK_PX
    py = atlas_px - strip + (cy + 0.5) * BLOCK_PX          # pixels from the TOP of the image
    return px / atlas_px, 1.0 - py / atlas_px


def _pin(ob, name, atlas_px):
    me = ob.data
    uvl = me.uv_layers.active.data if me.uv_layers else me.uv_layers.new(name="UVMap").data
    u, v = texel_uv(name, atlas_px)
    for l in uvl:
        l.uv = (u, v)
    me.attributes.remove(me.attributes["rl_tone"])


def build_binoculars(mat, atlas_px):
    """The glasses in their own frame: origin their centre, +Z the barrels' axis toward the eyepieces, +Y across."""
    bm, cls = _new_bm()
    for sy in (-1, 1):
        y = sy * BINO_SPACING_M / 2
        _lathe(bm, (0, y, -BINO_LEN_M / 2), (0, y, BINO_LEN_M / 2), [(0.0, BINO_R_M), (1.0, BINO_R_M)], BINO_SIDES, cls, [1])
    bx, by, bz = BINO_BRIDGE
    c = Vector((0, 0, BINO_LEN_M / 2 - bz / 2))
    pts = [c + Vector((sx * bx / 2, sy * by / 2, sz * bz / 2)) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
    _hull(bm, pts, cls, 1)
    ob = _finish("at_spot_binos", bm, cls, mat, "weapon", 2)
    _pin(ob, "binos", atlas_px)
    return ob


def build_strap(mat, atlas_px, lugs, collars):
    """Two flat bands, each from a barrel's lug to the collar (team frame)."""
    bm, cls = _new_bm()
    for a, b in zip(lugs, collars):
        d, u, v = _frame(a, b)
        # the band lies flat to the chest: its width across the figure where it can be
        across = Vector((0, 1, 0)); across = (across - d * across.dot(d)).normalized()
        thick = d.cross(across)
        pts = [Vector(e) + across * (su * STRAP_W_M / 2) + thick * (sv * STRAP_T_M / 2) for e in (a, b) for su in (-1, 1) for sv in (-1, 1)]
        _hull(bm, pts, cls, 1)
    ob = _finish("at_spot_strap", bm, cls, mat, "weapon", 2)
    _pin(ob, "strap", atlas_px)
    return ob


# ---------------------------------------------------------------------------
# seats on the bodies (team frame, Blender)
# ---------------------------------------------------------------------------

def _tree(obs):
    V, F = [], []
    for ob in obs:
        n = len(V)
        V += [Vector(v.co) for v in ob.data.vertices]
        F += [tuple(i + n for i in p.vertices) for p in ob.data.polygons]
    return BVHTree.FromPolygons(V, F), V


def _clear(tree, pts):
    """The least distance from any of `pts` to the surface."""
    return min(tree.find_nearest(p)[3] for p in pts)


def _gl(p):
    return [round(float(p[0]), 5), round(float(p[2]), 5), round(float(-p[1]), 5)]


_C = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))


def _gl_xf(M):
    """A Blender 4x4 as a glTF (translation, quaternion xyzw) placement."""
    R = _C @ M.to_3x3() @ _C.inverted()
    q = R.to_quaternion()
    t = M.to_translation()
    return {"t": _gl(t), "r": [round(q.x, 8), round(q.y, 8), round(q.z, 8), round(q.w, 8)]}


def extras(figures, Js, shells, body_mat, atlas_px):
    """(parts, bones, forced bone per part, points) for the team. `shells`: prefix -> {role: object}, each man's role
    meshes at his slot. `points` is what the motion pass needs that only this script knows (`extras.rl_at_team`)."""
    by = {s["prefix"]: s for s in figures}
    for p in ("at_fire", "at_spot"):
        if p not in by:
            raise SystemExit(f"at_team: no figure {p} in rig.TEAM_FIGURES")
    parts, bones, forced = [], [], {}
    strip_frac = 1.0 - BODY_V
    # ---- the gunner's Spike on his right shoulder -------------------------------------------------
    g = by["at_fire"]; Jg = Js["at_fire"]
    slot = Vector((g["x"], g["y"], 0.0))
    body_tree, _bv = _tree([o for r, o in shells["at_fire"].items() if r != "weapon"])
    gun_tree, _gv = _tree([shells["at_fire"]["weapon"]])
    spike, legs, held = build_spike(body_mat)
    n_ref = paint_from_bake(spike, strip_frac)
    for o in legs.values():
        paint_from_bake(o, strip_frac)
    for h in held.values():
        # the grips are one texel block (polymer; the carbine's dark, lifted to SWATCH_LUMA), not the bake's dark panels
        me_ = h[0].data
        me_.attributes["rl_atlas"].data.foreach_set("value", [2] * len(me_.polygons))
        _pin(h[0], "grips", atlas_px)
    tris = {"spike": len(spike.data.polygons) + sum(len(h[0].data.polygons) for h in held.values()), **{f"leg_{k}": len(o.data.polygons) for k, o in legs.items()}}
    sh = Vector(Jg["shoulder"]["R"]) + slot           # anatomical right: Blender -Y of his slot
    head = [o for r, o in shells["at_fire"].items() if r != "weapon"]
    # the helmet's right edge over the shoulder's height band, and the shoulder's top under the canister
    hx, hy = Jg["head_xy"]
    # (the helmet and the face: over the jaw, within the head's own reach of its centre line -- the shoulder straps stand
    # as high as the chin, 0.17-0.24 m out)
    head_pts = [v for o in head for v in (Vector(w.co) for w in o.data.vertices)
                if v.z > Jg["chin"] + 0.05 and math.hypot(v.x - slot.x - hx, v.y - slot.y - hy) < 0.16]
    head_right = min(v.y for v in head_pts)
    y_c = min(sh.y - 0.01, head_right - CARRY_HEAD_GAP_M - CAP_R_M)
    pitch = math.radians(CARRY_PITCH_DEG)

    def carry_at(z, behind):
        rear = Vector((slot.x - behind, y_c, z))
        return Matrix.Translation(rear) @ Matrix.Rotation(-pitch, 4, "Y")
    can_pts = [Vector(v.co) for v in spike.data.vertices if (v.co.y ** 2 + v.co.z ** 2) <= (CAP_R_M + 1e-4) ** 2]
    all_pts = [Vector(v.co) for o in [spike, *legs.values(), *(h[0] for h in held.values())] for v in o.data.vertices]
    hung_pts = [p for p in all_pts if (p.y ** 2 + p.z ** 2) > (CAP_R_M + 1e-4) ** 2]

    def seat(behind):
        # down from clear of everything until the canister rests CARRY_ON_M over the shoulder
        z = Jg["S"] + 0.2
        while z > sh.z:
            M = carry_at(z - 0.001, behind)
            if _clear(body_tree, [M @ p for p in can_pts]) < CARRY_ON_M:
                break
            z -= 0.001
        return z, carry_at(z, behind)
    # as far back on the shoulder as the CLU lets it go: the canister slides back by centimetres while everything that
    # hangs from it (the CLU, its eyepiece and grips, the tripod) stays CARRY_HUNG_GAP_M clear of his body and his carbine
    behind = CARRY_REAR_BEHIND_M
    z, Mc = seat(behind)
    while behind + 0.01 <= CARRY_REAR_BEHIND_MAX_M + 1e-9:
        z2, M2 = seat(behind + 0.01)
        hung = [M2 @ p for p in hung_pts]
        if min(_clear(body_tree, hung), _clear(gun_tree, hung)) < CARRY_HUNG_GAP_M:
            break
        behind, z, Mc = behind + 0.01, z2, M2
    along = ((sh - Mc @ Vector((0, 0, 0))).x) / math.cos(pitch)
    log(f"carry: the canister's rear end {behind:.2f} m behind his centre; his shoulder joint {along:.3f} m along the tube, "
        f"{CAN_LEN_M - along:.3f} m of it ahead of the shoulder")
    clear_body = _clear(body_tree, [Mc @ p for p in all_pts])
    clear_gun = _clear(gun_tree, [Mc @ p for p in all_pts])
    log(f"carry: canister axis at y {y_c - slot.y:+.3f} of his slot (helmet's right edge {head_right - slot.y:+.3f}), rear end z {z:.3f}, "
        f"pitch {CARRY_PITCH_DEG} deg; the whole launcher's least distance to his body {clear_body * 1000:.1f} mm, to his own carbine {clear_gun * 1000:.1f} mm")
    if clear_body < CARRY_ON_M - 1e-4:
        raise SystemExit(f"at_team: the carried launcher comes within {clear_body * 1000:.1f} mm of the gunner's body (the CLU or a folded leg): move it")
    for o in [spike, *legs.values(), *(h[0] for h in held.values())]:
        o.data.transform(Mc)
    rear = Mc @ Vector((0, 0, 0))
    bones.append(("at_fire_spike", "at_fire_spine", tuple(rear), tuple(rear + Vector((0.0, 0.0, 0.25)))))
    forced[spike] = "at_fire_spike"
    parts.append(spike)
    for name, (o, at) in held.items():
        c = Mc @ at
        bones.append((f"at_fire_{name}", "at_fire_spike", tuple(c), tuple(c + Vector((0.0, 0.0, 0.1)))))
        forced[o] = f"at_fire_{name}"
        parts.append(o)
    leg_pts = {}
    for key, o in legs.items():
        h = Mc @ leg_hinge(key)
        bones.append((f"at_fire_leg_{key}", "at_fire_spike", tuple(h), tuple(h + Vector((0.0, 0.0, 0.2)))))
        forced[o] = f"at_fire_leg_{key}"
        parts.append(o)
        leg_pts[key] = {"hinge": _gl(leg_hinge(key)), "folded": _gl(leg_folded_dir(key)), "azimuth_deg": LEG_AZIMUTH_DEG[key]}
    # the gunner's eye: the middle of his face across, a brow's height under the face's top, at the face's front less the
    # nose (the face role's own vertices; ESTIMATE: the bake has no modelled eye)
    face = [Vector(v.co) for v in shells["at_fire"]["face"].data.vertices]
    fz = max(v.z for v in face); fx = max(v.x for v in face)
    fy = float(np.mean([v.y for v in face if v.z > fz - 0.10]))
    eye_g = Vector((fx - EYE_BEHIND_FACE_M, fy - EYE_RIGHT_M, fz - 0.045 * Jg["sz"]))
    # ---- the observer's binoculars on his chest -----------------------------------------------------
    s_ = by["at_spot"]; Jsp = Js["at_spot"]
    sslot = Vector((s_["x"], s_["y"], 0.0))
    sbody = [o for r, o in shells["at_spot"].items() if r != "weapon"]
    sbody_tree, _sv = _tree(sbody)
    sgun_tree, _sg = _tree([shells["at_spot"]["weapon"]])
    sface = [Vector(v.co) for v in shells["at_spot"]["face"].data.vertices]
    sz_ = max(v.z for v in sface); sx_ = max(v.x for v in sface)
    sy_ = float(np.mean([v.y for v in sface if v.z > sz_ - 0.10]))
    eye_s = Vector((sx_ - EYE_BEHIND_FACE_M, sy_, sz_ - 0.045 * Jsp["sz"]))
    binos = build_binoculars(body_mat, atlas_px)
    bpts = [Vector(v.co) for v in binos.data.vertices]
    tilt = Matrix.Rotation(math.radians(-BINO_TILT_DEG), 4, "Y")     # the eyepiece end (top) toward the chest
    # resting BINO_GAP_M off the most forward surface inside their own width -- the chest, or the carbine slung across it
    # (the welded shell is open under its carbine, so the two are one surface here): forward from inside the chest until
    # clear. Of the drops from BINO_DROP_M up to 0.20 m, the one that sits closest to the chest (the lowest on a tie).
    both_tree, _bb = _tree(sbody + [shells["at_spot"]["weapon"]])
    placed = None
    drop = BINO_DROP_M
    while drop >= 0.20 - 1e-9:
        zc = eye_s.z - drop
        x = sslot.x + float((Jsp["leg"]["R"][0] + Jsp["leg"]["L"][0]) / 2)
        M = None
        while x < sslot.x + 0.6:
            M = Matrix.Translation((x, eye_s.y, zc)) @ tilt
            pts = [M @ p for p in bpts]
            if _clear(both_tree, pts) >= BINO_GAP_M and all(both_tree.ray_cast(q, Vector((1, 0, 0)))[0] is None for q in pts[::6]):
                break
            x += 0.002
        if placed is None or x < placed[3] - 1e-6:
            placed = (M, drop, _clear(sgun_tree, [M @ p for p in bpts]), x)
        drop -= 0.01
    Mb, drop, gun_gap, _x = placed
    binos.data.transform(Mb)
    bc = Mb @ Vector((0, 0, 0))
    log(f"binoculars: centre {drop:.2f} m under the eye at ({bc.x - sslot.x:+.3f}, {bc.y - sslot.y:+.3f}, {bc.z:.3f}) of his slot, "
        f"{BINO_GAP_M * 1000:.0f} mm off his chest, {gun_gap * 1000:.1f} mm from his carbine")
    bones.append(("at_spot_binos", "at_spot_spine", tuple(bc), tuple(bc + Vector((0.0, 0.0, 0.2)))))
    forced[binos] = "at_spot_binos"
    lugs, collars = [], []
    zcol = Jsp["neck"] + 0.03
    for sy in (-1, 1):
        lug = Mb @ Vector((0.0, sy * (BINO_SPACING_M / 2 + BINO_R_M), BINO_LEN_M / 2 - LUG_DOWN_M))
        # the collar: the body's front at the neck's base, COLLAR_OFF_M either side of his centre line
        o = Vector((sslot.x + 0.6, eye_s.y + sy * COLLAR_OFF_M, zcol))
        hit = sbody_tree.ray_cast(o, Vector((-1, 0, 0)))[0]
        if hit is None:
            raise SystemExit("at_team: no collar under the strap")
        lugs.append(lug); collars.append(hit + Vector((STRAP_T_M / 2 + 0.001, 0, 0)))
    strap = build_strap(body_mat, atlas_px, lugs, collars)
    top = (collars[0] + collars[1]) / 2
    bones.append(("at_spot_strap", "at_spot_spine", tuple(top), tuple(top + Vector((0.0, 0.0, 0.2)))))
    forced[strap] = "at_spot_strap"
    parts += [binos, strap]
    tris.update(binos=len(binos.data.polygons), strap=len(strap.data.polygons))
    g0, g1 = {s: grip_axis(s)[0] for s in "RL"}, {s: grip_axis(s)[1] for s in "RL"}
    pan_top, hub = tripod_head()
    points = {
        "version": 2,
        # the launcher's frame L at the bind pose (L -> the team frame, glTF), on `at_fire_spike`
        "rest": {"spike": _gl_xf(Mc), "binos": _gl_xf(Mb)},
        "bones": {"spike": "at_fire_spike", "legs": {k: f"at_fire_leg_{k}" for k in LEG_AZIMUTH_DEG},
                  "held": {"R": "at_fire_grip_r", "L": "at_fire_grip_l"},
                  "binos": "at_spot_binos", "strap": "at_spot_strap"},
        # every point below is in L, glTF axes (x the bore, y up, z the gunner's right), metres
        "spike": {
            "length": CAN_LEN_M, "radius": CAN_R_M, "cap_radius": CAP_R_M,
            "muzzle": _gl((CAN_LEN_M, 0, 0)), "rear": _gl((0, 0, 0)),
            "eye": _gl(eye_point()),
            "grips": {s: {"bottom": _gl(g0[s]), "top": _gl(g1[s]), "radius": GRIP_R_M} for s in "RL"},
            "handle": {"a": _gl((HANDLE_X[0], *HANDLE_YZ)), "b": _gl((HANDLE_X[1], *HANDLE_YZ)), "half": HANDLE_SECTION_M / 2},
            "hub": _gl(hub), "leg_length": LEG_LEN_M, "carry_x": along, "leg_radius": list(LEG_R_M), "legs": leg_pts,
        },
        "binos": {"length": BINO_LEN_M, "radius": BINO_R_M, "spacing": BINO_SPACING_M,
                  "strap_top": _gl(top), "strap_lugs": [_gl(l) for l in lugs]},
        # each man's eye at the bind pose (team frame, glTF): ESTIMATE off the face's own vertices
        "eyes": {"at_fire": _gl(eye_g), "at_spot": _gl(eye_s)},
        "triangles": tris,
    }
    log(f"triangles: " + ", ".join(f"{k} {v}" for k, v in tris.items()) +
        f"; the Spike, its sight and stand {tris['spike'] + sum(v for k, v in tris.items() if k.startswith('leg_'))}; "
        f"reference faces used: light {n_ref[0]}, dark {n_ref[1]}")
    return parts, bones, forced, points


def compose_atlas(image, merged, atlas_px, tones):
    """The team's one atlas: the finished body bake over the full width and the top BODY_V of the height (as
    mortar_team's); the Spike's bake in a square at the left of the strip under it; the texel blocks right of that.
    `tones`: name -> sRGB (0-1) for each texel block, read off the body bake by the caller."""
    strip = round(atlas_px * (1.0 - BODY_V))
    body_h = atlas_px - strip
    W, H = image.size
    body = np.empty(W * H * 4, np.float32); image.pixels.foreach_get(body); body = body.reshape(H, W, 4)
    tmp = bpy.data.images.new("rl_body_atlas", W, H, alpha=True)
    tmp.pixels.foreach_set(body.ravel()); tmp.scale(atlas_px, body_h)
    bh = np.empty(atlas_px * body_h * 4, np.float32); tmp.pixels.foreach_get(bh); bh = bh.reshape(body_h, atlas_px, 4)
    bpy.data.images.remove(tmp)
    simg = bpy.data.images.load(os.path.join(PART_DIR, "spike.jpg"))
    if tuple(simg.size) != (strip, strip):
        simg.scale(strip, strip)
    sp = np.empty(strip * strip * 4, np.float32); simg.pixels.foreach_get(sp); sp = sp.reshape(strip, strip, 4)
    bpy.data.images.remove(simg)
    with open(os.path.join(PART_DIR, "spike_ref.json")) as fh:
        olive = json.load(fh)["tones"]["olive"]
    out = np.zeros((atlas_px, atlas_px, 4), np.float32); out[..., 3] = 1.0
    out[strip:, :] = bh                                   # Blender's rows run from the BOTTOM
    out[:strip, :] = np.array(olive + [1.0], np.float32)
    out[:strip, :strip] = sp
    tones = dict(tones); tones.setdefault("grips", tones["strap"])
    for name, (cx, cy) in TEXEL_BLOCKS.items():
        c = np.array(tones[name], np.float64)
        lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
        Y = float(lin @ np.array([0.2126, 0.7152, 0.0722]))
        if Y < SWATCH_LUMA_FLOOR:
            lin = lin * (SWATCH_LUMA / max(Y, 1e-6))
            lifted = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
            print(f"[at_team_gear] texel block {name}: sRGB {np.round(c * 255).astype(int).tolist()} (Y {Y:.4f}) lifted to {np.round(lifted * 255).astype(int).tolist()} (Y {SWATCH_LUMA})")
            c = lifted
        rgb = np.array(list(c) + [1.0], np.float32)
        top = body_h + cy * BLOCK_PX
        r0 = atlas_px - (top + BLOCK_PX); r1 = atlas_px - top
        out[r0:r1, strip + cx * BLOCK_PX:strip + (cx + 1) * BLOCK_PX] = rgb
    image.scale(atlas_px, atlas_px)
    image.pixels.foreach_set(out.ravel())
    image.update()
    n = {0: 0, 1: 0, 2: 0}
    for role, ob in merged.items():
        me = ob.data
        if not me.uv_layers:
            continue
        kind = np.zeros(len(me.polygons), np.int32)
        if "rl_atlas" in me.attributes:
            me.attributes["rl_atlas"].data.foreach_get("value", kind)
        uvd = np.empty(len(me.loops) * 2); me.uv_layers.active.data.foreach_get("uv", uvd); uvd = uvd.reshape(-1, 2)
        for poly in me.polygons:
            k = int(kind[poly.index]); n[k] += 1
            if k == 0:
                for li in poly.loop_indices:
                    u, v = uvd[li]
                    uvd[li] = (u, (1.0 - BODY_V) + BODY_V * v)
        me.uv_layers.active.data.foreach_set("uv", uvd.ravel())
        for a in ("rl_atlas", "rl_tone"):
            if a in me.attributes:
                me.attributes.remove(me.attributes[a])
    log(f"atlas {atlas_px} x {atlas_px}: body bake {W}x{H} -> {atlas_px}x{body_h} (top), the Spike's bake {strip}x{strip} (bottom left), "
        f"{len(TEXEL_BLOCKS)} texel blocks; faces: body {n[0]}, Spike bake {n[1]} (laid in the strip at build), texel {n[2]} (pinned)")
    return n
