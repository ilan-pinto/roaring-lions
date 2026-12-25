"""The wounded, textured (GH-2998): one living man of the same side, lying on his front, on the wounded's own rig.
A Rifle Squad man for `wounded_kdf`, a Sarim Rifles man for `wounded_sarim`.

Geometry and bake come from one figure of a shipped textured team; the armature names, the four clips and the
ground seating stay `wounded.py`'s. The figure is posed here by plain linear-blend skinning from its own weights
(so no Blender bone orientation is trusted), baked, and re-bound to 13 bones: hand folds into forearm, foot into
shin, hip into pelvis. The weapon and the upgrade kit are left behind. 0 credits, no Meshy.

His arms are NOT the source figure's: they come off, and GH-2817's arm parts go on (`arm_parts.py`: a sleeved
upper arm whose head is the shoulder, a sleeved forearm, the open hand, but not its liner: the armholes are closed here), built at his own
size on his own atlas and never scaled, so his elbow and wrist sit where those parts put them. The parts were made
for the Sarim figure; the Rifle Squad man's row is added to their tables here (`_register_kdf_arm`).

usage: Blender -b --factory-startup -P tools/units/wounded_textured.py -- <wounded_kdf|wounded_sarim> [--out <path.glb>]
                [--tex <px>] [--tris <n>]
Without `--out` it writes the shipped source, `art/meshes/<id>.glb`, and `art/src/units/<id>.blend`; then run
`pnpm encode:meshes`.
No mathutils.noise anywhere (Blender 5.2 reseeds it per process).
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))

import arm_parts as ARM  # noqa: E402
import hands_blender as HB  # noqa: E402
import rig  # noqa: E402
import wounded  # noqa: E402
from export_open_arm_lib import hand_part  # noqa: E402

REPO = os.path.dirname(os.path.dirname(HERE))
OUT_DIR = os.path.join(REPO, "art", "meshes")

#: team id -> the figure it is made from. `team`/`prefix`: a team GLB under art/meshes and a figure in it.
#: `arm`     the row of `arm_parts.py`'s tables his arms are built from
#: `dirs`    his arms' own (upper, fore) directions, where `UPPER_DIR, FORE_DIR` do not suit. Both men's elbows
#:           lie open (the upper arm straight out, the forearm forward): folded to 30 degrees a sleeve reads as a
#:           bent rod.
#: `drape`   the role whose cloth below the chin lies on the chest, so it follows the spine and not the head
#: `tex`     bake width to ship (default 1024): the Sarim atlas at 1024 reads 229 px/m, under the 305 floor
SOURCES = {
    "wounded_kdf": {"team": "inf_squad", "prefix": "f1", "arm": "inf_squad", "dirs": ((-0.20, 0.98), (1.00, -0.08))},
    "wounded_sarim": {"team": "sarim_rifles", "prefix": "sar0", "arm": "sarim_rifles", "dirs": ((-0.20, 0.98), (0.99, 0.10)), "drape": "keffiyeh", "tex": 1536},
}
#: What is not the man: carried gear, and the arms his source figure only wears to surrender.
DROPPED = ("weapon", "sling", "surrender_arms")
#: The Rifle Squad man against the Sarim man the arm parts were drawn on: his height, and his fuller sleeve.
KDF_STATURE, KDF_GIRTH = 1.780, 1.10


def _register_kdf_arm():
    """Add the Rifle Squad man (`inf_squad` f1) to the arm parts' tables: the Sarim rings at his height and girth,
    and patches of HIS atlas (2048x2048), found by the colour of his own sleeves and hands."""
    base = ARM.SHAPES["sarim_rifles"]
    tall = KDF_STATURE / base["stature"]

    def ring(spec):
        y, a, b, off, inner, under, slant = spec
        return (y if isinstance(y, str) else y * tall, a * KDF_GIRTH, b * KDF_GIRTH, off * tall, inner, under, slant)

    ARM.SHAPES["inf_squad"] = {"stature": KDF_STATURE, "elbow_r": base["elbow_r"] * KDF_GIRTH,
                               "upper": [ring(r) for r in base["upper"]], "forearm": [ring(r) for r in base["forearm"]]}
    stains = ARM.SKINS["sarim_rifles"]
    ARM.SKINS["inf_squad"] = {
        "atlas": (2048, 2048),
        "upperarm": {"base": (1248, 1620, 37, 36), "stain": (90, 309, 24, 48), "stain_at": stains["upperarm"]["stain_at"]},
        "forearm": {"base": (1248, 1620, 37, 36), "stain": (993, 582, 20, 39), "stain_at": stains["forearm"]["stain_at"]},
        "crease": (861, 1956, 42, 30),
        "shadow": (6, 33, 26, 37),
        "cuff": (774, 638, 16, 28),      # sleeve cloth above, glove brown below
        "glove": (1950, 58, 19, 28),
    }


_register_kdf_arm()

#: Source joint -> wounded bone. `weapon` has no entry: nothing weighted to it is taken.
FOLD = {
    "root": "pelvis", "death_root": "pelvis", "pelvis": "pelvis", "hip_L": "pelvis", "hip_R": "pelvis",
    "spine": "spine", "neck": "neck", "head": "head",
    **{f"upperarm_{s}": f"upperarm_{s}" for s in "LR"},
    **{f"forearm_{s}": f"forearm_{s}" for s in "LR"},
    **{f"hand_{s}": f"forearm_{s}" for s in "LR"},
    **{f"thigh_{s}": f"thigh_{s}" for s in "LR"},
    **{f"shin_{s}": f"shin_{s}" for s in "LR"},
    **{f"foot_{s}": f"shin_{s}" for s in "LR"},
}

SHOULDER_PRONE_X = 0.52   # where the casualty rig has its shoulders (wounded.SHOULDER_X)
SPINE_PRONE_Z = 0.11      # height of the spine joint off the ground before seating
HEAD_TURN = math.radians(70.0)   # face to the side: a cheek on the ground, not a nose in it
FOOT_POINT = math.radians(75.0)  # toes pointed back along the ground
HAND_TAIL = 0.05          # the forearm bone ends this far past the wrist, mid-palm
#: The hand turns with the forearm, so its fastest vertex outruns the planted point; pull a little less.
PULL_SHARE = 0.97
#: Inside the roster's triangle register (248 to 1550 per m2 of surface, about 4,300 for this man), arms included.
TRI_TARGET = 4000
#: A red-hued texel (hue in turns, saturation above `RED_SAT`) is moved to `SKIN_HUE`.
RED_HUE_LO, RED_HUE_HI, RED_SAT, SKIN_HUE = -0.08, 0.045, 0.35, 0.07
#: His weight flattens the chest rig: depth in front of the spine past `SQUASH_FROM` m is kept at this share.
SQUASH_FROM, SQUASH_KEEP = 0.09, 0.2
#: A face with an edge this many times its rest length (and longer than `STRETCH_MIN` m) tore across a joint.
STRETCH_RATIO, STRETCH_MIN = 2.2, 0.06
KNEE_Z, ANKLE_Z = 0.085, 0.055   # knee and ankle joints off the ground before seating
#: Elbow and wrist off the ground before seating. The forearm lies nearly level: the open hand reaches 18 cm past
#: the wrist, and with any slope its fingertips go under and seating lifts the whole man to clear them.
ELBOW_Z, WRIST_Z = 0.07, 0.056
#: The casualty's arms, on the ground: upper arm out and back from the shoulder, forearm forward and in, so the
#: hand lies beside his head. (forward, out) for each.
UPPER_DIR, FORE_DIR = (-0.70, 0.71), (0.91, -0.41)
NECK_LIFT, HEAD_LIFT = 0.05, 0.095
#: His lowest head vertex before seating, metres: a dead man's head rests on the ground (GH-2998 review).
HEAD_GROUND = 0.004
#: The casualty's hand marks (`wounded.py`) and the head's lift in the crawl, radians.
IDLE_R, WRECK_R, CRAWL_HEAD_RAISE = (0.62, 0.45), (0.74, 0.50), 0.35


def _rot_about(pivot, quat):
    return Matrix.Translation(pivot) @ quat.to_matrix().to_4x4() @ Matrix.Translation(-pivot)


def _aim(pivot, now, want):
    return _rot_about(pivot, (now - pivot).rotation_difference(want - pivot))


def _load_source(team, prefix):
    """The armature, the figure's joints by short name, and its own (role, object) meshes."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(REPO, "art", "meshes", f"{team}.glb"))
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    joints = {b.name[len(prefix) + 1:]: arm.matrix_world @ b.head_local
              for b in arm.data.bones if b.name.startswith(prefix + "_")}
    meshes = []
    for ob in [o for o in bpy.data.objects if o.type == "MESH"]:
        name = ob.name.split(".")[0]
        if name.startswith("kit_") or name in DROPPED or not ob.vertex_groups:
            continue
        meshes.append((name, ob))
    return arm, joints, meshes


def _weighted_to(ob, group_name):
    """Vertices whose heaviest group is `group_name`."""
    index = ob.vertex_groups.find(group_name)
    return [v for v in ob.data.vertices if v.groups and max(v.groups, key=lambda g: g.weight).group == index]


def _regroup(ob, vertices, group_name):
    """Move `vertices` wholly onto one bone's group (the binding stays one bone a vertex)."""
    group = ob.vertex_groups.get(group_name) or ob.vertex_groups.new(name=group_name)
    ids = [v.index for v in vertices]
    for g in ob.vertex_groups:
        if g.name != group_name:
            g.remove(ids)
    group.add(ids, 1.0, "REPLACE")


def _mend(joints, meshes, prefix, spec):
    """Move the drape that lies on the chest off the head."""
    for role, ob in meshes:
        if role == spec.get("drape"):
            line = joints["neck"].z + 0.05
            # this man's own cloth only: the mesh holds every figure of the team
            own = _weighted_to(ob, f"{prefix}_head") + _weighted_to(ob, f"{prefix}_neck")
            _regroup(ob, [v for v in own if (ob.matrix_world @ v.co).z < line], f"{prefix}_spine")


def _solve(joints, arm, dirs):
    """Joint -> matrix taking the standing rest pose to the prone rest pose, and the posed joint positions.
    His own arms stay on the chest's matrix (they are cut off unbent); `arm` is the row their replacement is built
    from, and its lengths set the elbow and the wrist. `dirs` is (upper, fore), each (forward, out)."""
    upper_dir, fore_dir = dirs
    shoulder_z = 0.5 * (joints["upperarm_L"].z + joints["upperarm_R"].z)
    # standing (x forward, z up) -> prone (head toward +x, face down)
    lay = Matrix.Rotation(math.radians(90.0), 4, "Y")
    at = lay @ joints["spine"]
    move = Matrix.Translation((SHOULDER_PRONE_X - (lay @ Vector((0, 0, shoulder_z))).x, -at.y, SPINE_PRONE_Z - at.z))
    prone = move @ lay
    back = prone.inverted()

    M = {k: Matrix.Identity(4) for k in ("root", "death_root", "pelvis", "spine", "hip_L", "hip_R")}
    turn = _rot_about(joints["neck"], Matrix.Rotation(-HEAD_TURN, 4, "Z").to_quaternion())
    # standing -x is prone up
    M["neck"] = Matrix.Translation((-NECK_LIFT, 0.0, 0.0)) @ _rot_about(joints["neck"], Matrix.Rotation(-HEAD_TURN * 0.4, 4, "Z").to_quaternion())
    M["head"] = Matrix.Translation((-HEAD_LIFT, 0.0, 0.0)) @ turn

    posed = {}
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        sh = joints[f"upperarm_{side}"]
        upper, fore_len = ARM.upper_m(arm), ARM.forearm_m(arm)
        psh = prone @ sh
        dir1 = Vector((upper_dir[0], sgn * upper_dir[1], 0.0)).normalized()
        e = psh + dir1 * math.sqrt(max(upper * upper - (psh.z - ELBOW_Z) ** 2, 1e-4))
        e.z = ELBOW_Z
        e = psh + (e - psh).normalized() * upper
        dir2 = Vector((fore_dir[0], sgn * fore_dir[1], 0.0)).normalized()
        w = e + dir2 * math.sqrt(max(fore_len * fore_len - (e.z - WRIST_Z) ** 2, 1e-4))
        w.z = WRIST_Z
        along = (w - e).normalized()
        M[f"upperarm_{side}"] = M[f"forearm_{side}"] = M[f"hand_{side}"] = Matrix.Identity(4)
        posed[f"elbow_{side}"] = e
        posed[f"wrist_{side}"] = e + along * fore_len
        posed[f"tail_{side}"] = e + along * (fore_len + HAND_TAIL)

        hip, knee, ankle = (joints[f"{n}_{side}"] for n in ("thigh", "shin", "foot"))
        ky, ay = (0.115, 0.165) if side == "R" else (0.100, 0.115)
        low = lambda z: (back @ Vector((0.0, 0.0, z))).x     # the standing x that lands at height z once prone
        want_knee = Vector((low(KNEE_Z), hip.y - sgn * (ky - 0.10), knee.z))
        thigh = _aim(hip, knee, want_knee)
        now_knee = thigh @ knee
        want_ankle = Vector((low(ANKLE_Z), hip.y - sgn * (ay - 0.10), ankle.z))
        shin = _aim(now_knee, thigh @ ankle, want_ankle) @ thigh
        now_ankle = shin @ ankle
        foot = _rot_about(now_ankle, Matrix.Rotation(FOOT_POINT, 4, "Y").to_quaternion()) @ shin
        M[f"thigh_{side}"], M[f"shin_{side}"], M[f"foot_{side}"] = thigh, shin, foot
        posed[f"knee_{side}"], posed[f"ankle_{side}"] = prone @ now_knee, prone @ now_ankle

    M = {k: prone @ m for k, m in M.items()}
    M["prone"] = prone
    for k in ("pelvis", "spine", "neck", "head"):
        posed[k] = M[k] @ joints[k]
    for side in "LR":
        posed[f"shoulder_{side}"] = M[f"upperarm_{side}"] @ joints[f"upperarm_{side}"]
        posed[f"hip_{side}"] = M[f"thigh_{side}"] @ joints[f"thigh_{side}"]
    return M, posed


def _rest_on_ground(baked, posed):
    """Nothing of him hangs below the ground he is seated on, and his head lies on it. Seating (`wounded.py`) lifts the
    whole man until his lowest vertex clears the ground, so one stray scrap of collar or one raised head leaves him
    floating. A scrap below the ground is flattened onto it; the head, and half as far the neck, goes down to it."""
    low = min(v.co.z for _r, ob, (keep, weights, _h, _rest) in baked for v, k, w in zip(ob.data.vertices, keep, weights)
              if k and max(w, key=w.get) == "head")
    drop = HEAD_GROUND - low
    for _role, ob, (_keep, weights, _hand, _rest) in baked:
        for v, w in zip(ob.data.vertices, weights):
            v.co.z += drop * (w.get("head", 0.0) + 0.5 * w.get("neck", 0.0))
            v.co.z = max(v.co.z, 0.0)
    posed["head"] = posed["head"] + Vector((0.0, 0.0, drop))
    posed["neck"] = posed["neck"] + Vector((0.0, 0.0, 0.5 * drop))
    print(f"[wounded] head lowered {-drop * 1000:.0f} mm to rest on the ground")


def _squash(ob, prefix, spine_x):
    """Flatten what stands proud of his chest, in the standing rest pose (x forward), before he is laid on it."""
    names = [g.name for g in ob.vertex_groups]
    world, back = ob.matrix_world, ob.matrix_world.inverted()
    torso = {f"{prefix}_{b}" for b in ("pelvis", "spine", "neck", "hip_L", "hip_R")}
    for v in ob.data.vertices:
        if sum(g.weight for g in v.groups if names[g.group] in torso) < 0.5:
            continue
        p = world @ v.co
        d = p.x - spine_x
        if d > SQUASH_FROM:
            p.x = spine_x + SQUASH_FROM + (d - SQUASH_FROM) * SQUASH_KEEP
            v.co = back @ p


def _bake(ob, prefix, M):
    """Pose `ob`'s vertices and normals; return each vertex's {wounded bone: weight} and its hand weight."""
    me = ob.data
    world = ob.matrix_world.copy()
    names = [g.name for g in ob.vertex_groups]
    normals = [Vector(c.vector) for c in me.corner_normals]
    keep, rots, weights, hand = [], [], [], []
    rest = [world @ v.co for v in me.vertices]
    for v in me.vertices:
        blend = Matrix(((0,) * 4,) * 4)
        total, mine, w_hand = 0.0, {}, 0.0
        for g in v.groups:
            joint = names[g.group]
            if not joint.startswith(prefix + "_") or g.weight <= 0.0:
                continue
            joint = joint[len(prefix) + 1:]
            if joint not in FOLD:
                continue
            blend += M[joint] * g.weight
            total += g.weight
            mine[FOLD[joint]] = mine.get(FOLD[joint], 0.0) + g.weight
            if joint.startswith("hand_"):
                w_hand += g.weight
        keep.append(total > 0.0)
        if total > 0.0:
            blend = blend * (1.0 / total)
            v.co = blend @ (world @ v.co)
            mine = {k: w / total for k, w in mine.items()}
            rots.append(blend.to_3x3())
        else:
            rots.append(Matrix.Identity(3))
        weights.append(mine)
        hand.append(w_hand)
    posed_normals = [(rots[me.loops[i].vertex_index] @ (world.to_3x3() @ n)).normalized() for i, n in enumerate(normals)]
    ob.parent = None
    ob.matrix_world = Matrix.Identity(4)
    ob.modifiers.clear()
    ob.vertex_groups.clear()
    me.normals_split_custom_set(posed_normals)
    return keep, weights, hand, rest


def _cut_torn(ob, keep, rest):
    """Drop the faces the finished pose tore across a joint. Run after the head is down, so what is checked is what
    ships."""
    me = ob.data
    torn = []
    for poly in me.polygons:
        vs = list(poly.vertices)
        for a, b in zip(vs, vs[1:] + vs[:1]):
            now = (me.vertices[a].co - me.vertices[b].co).length
            if now > STRETCH_MIN and now > STRETCH_RATIO * (rest[a] - rest[b]).length:
                torn.append(poly.index)
                break
    for i in torn:
        for v in me.polygons[i].vertices:
            keep[v] = False
    print(f"[wounded] {ob.name}: {len(torn)} faces torn by the pose, cut")


def _no_red(img):
    """Turn red-hued texels to a skin-brown hue, brightness kept. Ruddy cheeks and lips read as blood on a man
    lying still, and the Blood setting (GH-3103) must be able to take all of it away."""
    px = np.empty(len(img.pixels), dtype=np.float32)
    img.pixels.foreach_get(px)
    rgb = px.reshape(-1, 4)[:, :3]
    hi, lo = rgb.max(axis=1), rgb.min(axis=1)
    span = hi - lo
    r, g, b = rgb[:, 0], rgb[:, 1], rgb[:, 2]
    with np.errstate(divide="ignore", invalid="ignore"):
        # hue in turns, for texels whose largest channel is red (the only ones that can be red-hued)
        hue = np.where(span > 0, (g - b) / span / 6.0, 0.0)
        red = (r >= hi) & (span > RED_SAT * hi) & (hue < RED_HUE_HI) & (hue > RED_HUE_LO)
    rgb[red, 1] = lo[red] + span[red] * (SKIN_HUE * 6.0)
    rgb[red, 2] = lo[red]
    img.pixels.foreach_set(px)
    img.update()
    return int(red.sum())


def _frame(y, towards, z_sign=1.0):
    """A part's frame: +Y along `y`, +Z the side of `towards` (or away from it) squared off `y`."""
    y = y.normalized()
    z = (towards - y * towards.dot(y)).normalized() * z_sign
    return Matrix((y.cross(z), y, z)).transposed()


def _part_object(part, name, at, basis, material, uv_name):
    """One arm part as a mesh object, placed: every vertex at `at` + `basis` * its own local position."""
    verts = np.array([at + basis @ Vector(v) for v in part["verts"]])
    normals = np.array([(basis @ Vector(n)).normalized() for n in part["normals"]])
    ob = HB.to_object(dict(part, verts=verts, normals=normals), name, material=material)
    ob.data.uv_layers[0].name = uv_name
    return ob


def _arm_meshes(posed, joints, prone, figure, material, uv_name):
    """His new arms: (role, object, bone) for each part. The rigs call the anatomical RIGHT arm bone side `_L`
    (-y once he is face down), so bone `_L` takes the library's right-hand part."""
    out = []
    for bone, lib in (("L", "R"), ("R", "L")):
        sh, el, wr = (posed[f"{n}_{bone}"] for n in ("shoulder", "elbow", "wrist"))
        along = wr - el
        # the elbow folds toward the upper arm's -Z; the back of the hand, the forearm's +Z, is up
        upper = _frame(el - sh, along, -1.0)
        fore = _frame(along, Vector((0.0, 0.0, 1.0)))
        out.append(("uniform", _part_object(ARM.part("upperarm", lib, figure), f"up_{bone}", sh, upper, material, uv_name),
                    f"upperarm_{bone}"))
        out.append(("uniform", _part_object(ARM.part("forearm", lib, figure), f"fore_{bone}", el, fore, material, uv_name),
                    f"forearm_{bone}"))
        out.append(("skin_shadow", _part_object(hand_part(lib, figure), f"hand_{bone}", el, fore, material, uv_name),
                    f"forearm_{bone}"))
    return out


#: The source figure's own flat shoulder ball lies within this of the shoulder, on zero-area UVs (the arm
#: library's note); it pokes out of the new sleeve head, so it leaves with the old arm.
BALL_M = 0.080


def _arm_bone(bone):
    return bone.startswith(("upperarm", "forearm"))


def _faces_to_drop(ob, weights, pivots):
    """Vertices that leave: every one an arm leads, and those of the shoulder ball."""
    world = ob.matrix_world
    gone = [_arm_bone(max(w, key=w.get)) if w else False for w in weights]
    uv = ob.data.uv_layers.active.data
    for poly in ob.data.polygons:
        a, b, c = (uv[i].uv for i in list(poly.loop_indices)[:3])
        if abs((b - a).cross(c - a)) < 1e-9 and all(min((world @ ob.data.vertices[v].co - p).length for p in pivots) < BALL_M
                                                     for v in poly.vertices):
            for v in poly.vertices:
                gone[v] = True
    return gone


def _armholes(baked, pivots, figure, material, uv_name):
    """One patch of sleeve cloth a shoulder, closing the hole the old arm leaves: a fan from the edge where its
    faces met the faces that stay. (The arm parts' liner is made for a standing man and sticks out of this one's
    chest.) `baked` is [(object, keep, weights, gone)] before the cut. Returns (object, weights) or None."""
    key = lambda p: tuple(round(x, 4) for x in p)
    stays, leaves, at = {}, set(), {}
    for ob, keep, weights, gone in baked:
        for poly in ob.data.polygons:
            vs = list(poly.vertices)
            if not all(keep[v] for v in vs):
                continue
            ks = [key(ob.matrix_world @ ob.data.vertices[v].co) for v in vs]
            out = any(gone[v] for v in vs)
            for i, v in enumerate(vs):
                a, b = ks[i], ks[(i + 1) % len(vs)]
                if a == b:
                    continue
                if out:
                    leaves.add(frozenset((a, b)))
                else:
                    stays[frozenset((a, b))] = (a, b)
                    own = {bone: share for bone, share in weights[v].items() if not _arm_bone(bone)}
                    at[a] = {bone: share / sum(own.values()) for bone, share in own.items()}
    rim = [stays[e] for e in stays if e in leaves]
    skin = ARM.SKINS[figure]
    (x, y, w, h), (aw, ah) = skin["upperarm"]["base"], skin["atlas"]
    patch = [((x + 2) / aw, (y + 2) / ah), ((x + w - 2) / aw, (y + 2) / ah), ((x + w / 2) / aw, (y + h - 2) / ah)]
    verts, uvs, out_weights = [], [], []
    for pivot in pivots:
        near = [(Vector(a), Vector(b)) for a, b in rim
                if min(pivots, key=lambda p: (Vector(a) - p).length) == pivot]
        if not near:
            continue
        middle = sum((a + b for a, b in near), Vector()) / (2 * len(near))
        apex = middle.lerp(pivot, 0.5)                       # half way into the new sleeve's head
        for a, b in near:
            # the face that stays runs a -> b, so the patch runs b -> a and faces the same way out
            verts += [tuple(b), tuple(a), tuple(apex)]
            uvs += patch
            out_weights += [at[key(b)], at[key(a)], {"spine": 1.0}]
    if not verts:
        return None
    V = np.array(verts)
    T = np.arange(len(V)).reshape(-1, 3)
    ob = HB.to_object(dict(verts=V, tris=T, uvs=np.array(uvs), normals=ARM._normals(V, T)), "armholes", material=material)
    ob.data.uv_layers[0].name = uv_name
    return ob, out_weights


#: The shoulder plug: how far it reaches in from the shoulder, and its half-sizes (along the body, up) at the chest
#: end and at the shoulder end, where the sleeve's head swallows it.
PLUG_IN_M, PLUG_CHEST, PLUG_HEAD, PLUG_SIDES = 0.15, (0.115, 0.062), (0.052, 0.052), 8


def _plug(pivot, spine_y, figure, material, uv_name):
    """A closed stub of shirt from inside the chest to the shoulder. The source vest is open at the side, so with the
    old arm gone the ground shows between vest and sleeve."""
    inward = Vector((0.0, 1.0 if pivot.y < spine_y else -1.0, 0.0))
    skin = ARM.SKINS[figure]
    (x, y, w, h), (aw, ah) = skin["upperarm"]["base"], skin["atlas"]
    patch = [((x + 2) / aw, (y + 2) / ah), ((x + w - 2) / aw, (y + 2) / ah), ((x + w / 2) / aw, (y + h - 2) / ah)]

    def ring(at, size):
        turn = lambda i: 2.0 * math.pi * i / PLUG_SIDES
        return [at + Vector((size[0] * math.cos(turn(i)), 0.0, size[1] * math.sin(turn(i)))) for i in range(PLUG_SIDES)]

    deep = pivot + inward * PLUG_IN_M
    a, b = ring(deep, PLUG_CHEST), ring(pivot, PLUG_HEAD)
    middle = (deep + pivot) / 2
    verts, uvs = [], []
    for i in range(PLUG_SIDES):
        j = (i + 1) % PLUG_SIDES
        for tri in ((a[i], a[j], b[j]), (a[i], b[j], b[i]), (deep, a[j], a[i]), (pivot, b[i], b[j])):
            # face out from the stub's middle, whichever side of the man this is
            n = (tri[1] - tri[0]).cross(tri[2] - tri[0])
            if n.dot(sum(tri, Vector()) / 3 - middle) < 0:
                tri = (tri[0], tri[2], tri[1])
            verts += [tuple(v) for v in tri]
            uvs += patch
    V = np.array(verts)
    T = np.arange(len(V)).reshape(-1, 3)
    ob = HB.to_object(dict(verts=V, tris=T, uvs=np.array(uvs), normals=ARM._normals(V, T)), "plug", material=material)
    ob.data.uv_layers[0].name = uv_name
    return ob


def _join(objects):
    """Join `objects` into the first: vertex groups merge by name."""
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objects:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    return objects[0]


def _cut(ob, keep_vertex):
    """Delete every vertex `keep_vertex` says no to (custom normals and UVs go with the rest)."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for i, v in enumerate(bm.verts) if not keep_vertex[i]], context="VERTS")
    bm.to_mesh(ob.data)
    bm.free()


def _bind(ob, arm_obj, weights):
    for bone in sorted({k for w in weights for k in w}):
        group = ob.vertex_groups.new(name=f"{wounded.PREFIX}_{bone}")
        for i, w in enumerate(weights):
            if bone in w:
                group.add([i], w[bone], "REPLACE")
    mod = ob.modifiers.new("Armature", "ARMATURE")
    mod.object = arm_obj
    ob.parent = arm_obj


def _thin(meshes, target):
    """Collapse the body to about `target` triangles in all. The source is unwelded flat triangles, so it is welded
    first (UVs are per corner and survive) or the collapse would tear it apart."""
    import bmesh
    body = [ob for _role, ob, _w in meshes]
    for ob in body:
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
        bm.to_mesh(ob.data)
        bm.free()
    ratio = target / sum(len(ob.data.polygons) for ob in body)
    for ob in body:
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        mod = ob.modifiers.new("thin", "DECIMATE")
        mod.ratio = min(1.0, ratio)
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        _flat(ob)


def _flat(ob):
    custom = ob.data.attributes.get("custom_normal")
    if custom:
        ob.data.attributes.remove(custom)
    ob.data.shade_flat()


def _bone_table(posed, crown_x):
    p = wounded.PREFIX
    v = lambda k: tuple(posed[k])
    t = [
        (f"{p}_root", None, (0.0, 0.0, 0.0), (0.0, 0.0, 0.15)),
        (f"{p}_pelvis", f"{p}_root", v("pelvis"), v("spine")),
        (f"{p}_spine", f"{p}_pelvis", v("spine"), v("neck")),
        (f"{p}_neck", f"{p}_spine", v("neck"), v("head")),
        (f"{p}_head", f"{p}_neck", v("head"), (crown_x, posed["head"].y, posed["head"].z)),
    ]
    for s in "LR":
        t += [
            (f"{p}_upperarm_{s}", f"{p}_spine", v(f"shoulder_{s}"), v(f"elbow_{s}")),
            (f"{p}_forearm_{s}", f"{p}_upperarm_{s}", v(f"elbow_{s}"), v(f"tail_{s}")),
            (f"{p}_thigh_{s}", f"{p}_pelvis", v(f"hip_{s}"), v(f"knee_{s}")),
            (f"{p}_shin_{s}", f"{p}_thigh_{s}", v(f"knee_{s}"), v(f"ankle_{s}")),
        ]
    return t


def build(team_id, out_path, tex, tris_target):
    spec = SOURCES[team_id]
    prefix = spec["prefix"]
    arm, joints, meshes = _load_source(spec["team"], prefix)
    _mend(joints, meshes, prefix, spec)
    M, posed = _solve(joints, spec["arm"], spec.get("dirs", (UPPER_DIR, FORE_DIR)))
    baked = []
    for role, ob in meshes:
        _squash(ob, prefix, joints["spine"].x)
        baked.append((role, ob, _bake(ob, prefix, M)))
    _rest_on_ground(baked, posed)
    for _role, ob, (keep, _weights, _hand, rest) in baked:
        _cut_torn(ob, keep, rest)
    baked = [(role, ob, got[:3]) for role, ob, got in baked]
    bpy.data.objects.remove(arm, do_unlink=True)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)

    # `wounded.py`'s two-link IK assumes the kit man's mirrored arms; give it this figure's own, side by side.
    def arm_geometry(sgn):
        side = "L" if sgn < 0 else "R"
        sh, el, wr = (posed[f"{n}_{side}"] for n in ("shoulder", "elbow", "tail"))
        return ((sh.x, sh.y), math.hypot(el.x - sh.x, el.y - sh.y), math.hypot(wr.x - el.x, wr.y - el.y),
                math.atan2(el.y - sh.y, el.x - sh.x), math.atan2(wr.y - el.y, wr.x - el.x))

    wounded._arm_geometry = arm_geometry
    wounded.CRAWL_PULL_M *= PULL_SHARE
    wounded.ARMS_REST = True
    wounded.IDLE_R, wounded.WRECK_R, wounded.CRAWL_HEAD_RAISE = IDLE_R, WRECK_R, CRAWL_HEAD_RAISE
    wounded.WRIST_Y = 0.5 * (posed["tail_R"].y - posed["tail_L"].y)   # the crawl's hand line

    crown_x = max(v.co.x for _r, ob, _b in baked for v in ob.data.vertices)
    arm_obj = rig.build_armature(_bone_table(posed, crown_x))

    # One mesh per role, this figure's vertices only, and none of his own arms: GH-2817's parts take their place.
    final = []
    pivots = [posed["shoulder_L"], posed["shoulder_R"]]
    cloth = next(ob for role, ob, _b in baked if role == "uniform")
    gone = [_faces_to_drop(ob, weights, pivots) for _r, ob, (_k, weights, _h) in baked]
    patch = _armholes([(ob, keep, weights, out) for (_r, ob, (keep, weights, _h)), out in zip(baked, gone)],
                      pivots, spec["arm"], cloth.data.materials[0], cloth.data.uv_layers.active.name)
    for (role, ob, (keep, weights, _hand)), out in zip(baked, gone):
        mask = [k and not g for k, g in zip(keep, out)]
        _cut(ob, mask)
        # what stays is chest and legs: no share of an arm, or the clips drag it out after the new arm in a spike
        own = [{bone: share for bone, share in w.items() if not _arm_bone(bone)} for w, m in zip(weights, mask) if m]
        final.append((role, ob, [{bone: share / sum(w.values()) for bone, share in w.items()} for w in own]))
    keep_obs = [f[1] for f in final] + ([patch[0]] if patch else [])
    for o in [o for o in bpy.data.objects if o.type != "ARMATURE" and o not in keep_obs]:
        bpy.data.objects.remove(o, do_unlink=True)
    for role, ob, weights in final:
        ob.name = ob.data.name = role
        ob["rl_role"] = role
        _bind(ob, arm_obj, weights)

    sleeve = next(ob for role, ob, _w in final if role == "uniform")
    if patch:
        ob, weights = patch
        ob.data.calc_loop_triangles()
        print(f"[{team_id}] armholes closed with {len(ob.data.loop_triangles)} triangles")
        _bind(ob, arm_obj, weights)
        _join([sleeve, ob])                                  # before thinning, so the two collapse as one skin
    arms = _arm_meshes(posed, joints, M["prone"], spec["arm"], sleeve.data.materials[0],
                       sleeve.data.uv_layers.active.name)
    for bone in ("L", "R"):
        plug = _plug(posed[f"shoulder_{bone}"], posed["spine"].y, spec["arm"], sleeve.data.materials[0],
                     sleeve.data.uv_layers.active.name)
        arms.append(("uniform", plug, "spine"))             # with the arms: not thinned
    for _role, ob, bone in arms:
        ob.data.calc_loop_triangles()
        _bind(ob, arm_obj, [{bone: 1.0}] * len(ob.data.vertices))
    if tris_target:
        _thin(final, tris_target - sum(len(ob.data.loop_triangles) for _r, ob, _b in arms))
    for _role, ob, _bone in arms:
        if _role == "uniform":
            _flat(ob)
    _join([sleeve] + [ob for role, ob, _b in arms if role == "uniform"])
    hands = _join([ob for role, ob, _b in arms if role == "skin_shadow"])
    hands.name = hands.data.name = hands["rl_role"] = "skin_shadow"
    final.append(("skin_shadow", hands, []))

    for img in bpy.data.images:
        if img.size[0] > tex:
            h = max(1, round(img.size[1] * tex / img.size[0]))
            img.scale(tex, h)
        if img.size[0]:
            print(f"[{team_id}] {img.name}: {_no_red(img)} red-hued texels turned to skin")
            img.pack()
            print(f"[{team_id}] image {img.name}: {img.size[0]}x{img.size[1]}, "
                  f"{img.size[0] * img.size[1] * 4 * 4 / 3 / 1048576:.2f} MiB logical")

    # The source team's own extras (gait, hold, hands, pins) describe a standing squad, not this man.
    for holder in [bpy.context.scene, arm_obj, arm_obj.data] + [ob for _r, ob, _w in final] + [ob.data for _r, ob, _w in final]:
        for key in [k for k in holder.keys() if k.startswith("rl_") and k != "rl_role"]:
            del holder[key]
    wounded.build_clips(arm_obj, team_id)
    wounded.crawl_probe(arm_obj, team_id)
    wounded.set_extras(team_id)
    rig.export_glb(arm_obj, out_path, materials=True, jpeg_quality=85)
    tris = {role: sum(len(p.vertices) - 2 for p in ob.data.polygons) for role, ob, _w in final}
    print(f"[{team_id}] triangles {tris} total {sum(tris.values())}; bones {len(arm_obj.data.bones)}")
    print(f"[{team_id}] wrote {out_path} ({os.path.getsize(out_path)} bytes)")
    print(f"[{team_id}] posed joints " + ", ".join(f"{k} ({v.x:+.2f},{v.y:+.2f},{v.z:+.2f})" for k, v in posed.items()))


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    team_id = argv[0]
    shipped = "--out" not in argv
    out = os.path.join(OUT_DIR, f"{team_id}.glb") if shipped else argv[argv.index("--out") + 1]
    tex = int(argv[argv.index("--tex") + 1]) if "--tex" in argv else SOURCES[team_id].get("tex", 1024)
    tris = int(argv[argv.index("--tris") + 1]) if "--tris" in argv else TRI_TARGET   # 0 keeps every triangle
    build(team_id, out, tex, tris)
    if shipped:
        wounded.save_source(team_id)


if __name__ == "__main__":
    main()
