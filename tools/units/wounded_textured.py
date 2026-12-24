"""The wounded, textured (GH-2998): one living man of the same side, lying on his front, on the wounded's own rig.
A Rifle Squad man for `wounded_kdf`, a Sarim Rifles man for `wounded_sarim`.

Geometry and bake come from one figure of a shipped textured team; the armature names, the four clips and the
ground seating stay `wounded.py`'s. The figure is posed here by plain linear-blend skinning from its own weights
(so no Blender bone orientation is trusted), baked, and re-bound to 13 bones: hand folds into forearm, foot into
shin, hip into pelvis. The weapon and the upgrade kit are left behind. 0 credits, no Meshy.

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

import rig  # noqa: E402
import wounded  # noqa: E402

REPO = os.path.dirname(os.path.dirname(HERE))
OUT_DIR = os.path.join(REPO, "art", "meshes")

#: team id -> the figure it is made from. `team`/`prefix`: a team GLB under art/meshes and a figure in it.
#: The rest mends what that figure's rig lacks:
#: `wrist_m`    no hand joints: the wrist is this far down the forearm; what lies past it is folded into a cuff
#: `drape`      the role whose cloth below the chin lies on the chest, so it follows the spine and not the head
#: `hand_line_m` the crawl's hands, this far from the midline: a short upper arm cannot fold onto a closer line
#: `tex`        bake width to ship (default 1024): the Sarim atlas at 1024 reads 229 px/m, under the 305 floor
#: `gain`       bake brightness: with no dark rifle on him his tan cloth averages 0.224 albedo, over the 0.176 ceiling
#: `glove_from` the role whose median texel colours the two clean hands (default: the torn source hands')
SOURCES = {
    "wounded_kdf": {"team": "inf_squad", "prefix": "f1"},
    "wounded_sarim": {"team": "sarim_rifles", "prefix": "sar0", "wrist_m": 0.26,
                      "drape": "keffiyeh", "glove_from": "boot", "hand_line_m": 0.35, "tex": 1536, "gain": 0.88},
}
#: A folded hand is no wider than this round the forearm, so the mitten covers it.
CUFF_M = 0.028
#: Carried gear that is not the man.
DROPPED = ("weapon", "sling")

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

#: The bones an upper arm's skin must not be stretched to.
TORSO = ("pelvis", "spine", "neck", "head")
SHOULDER_PRONE_X = 0.52   # where the casualty rig has its shoulders (wounded.SHOULDER_X)
SPINE_PRONE_Z = 0.11      # height of the spine joint off the ground before seating
HEAD_TURN = math.radians(70.0)   # face to the side: a cheek on the ground, not a nose in it
FOOT_POINT = math.radians(75.0)  # toes pointed back along the ground
HAND_TAIL = 0.05          # the forearm bone ends this far past the wrist, mid-fist
#: The glove turns with the forearm, so its fastest vertex outruns the planted point; pull a little less.
PULL_SHARE = 0.97
#: Inside the roster's triangle register (248 to 1550 per m2 of surface, about 4,300 for this man).
TRI_TARGET = 4000
#: A red-hued texel (hue in turns, saturation above `RED_SAT`) is moved to `SKIN_HUE`.
RED_HUE_LO, RED_HUE_HI, RED_SAT, SKIN_HUE = -0.08, 0.045, 0.35, 0.07
#: His weight flattens the chest rig: depth in front of the spine past `SQUASH_FROM` m is kept at this share.
SQUASH_FROM, SQUASH_KEEP = 0.09, 0.2
#: A face with an edge this many times its rest length (and longer than `STRETCH_MIN` m) tore across the armpit.
STRETCH_RATIO, STRETCH_MIN = 2.2, 0.06
KNEE_Z, ANKLE_Z = 0.085, 0.055   # knee and ankle joints off the ground before seating
#: Arms and head sit this high so his chest and thighs carry him, not his chin or an elbow.
ELBOW_Z, WRIST_Z = 0.115, 0.10
NECK_LIFT, HEAD_LIFT = 0.05, 0.095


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
    """Give a rig what `_solve` needs and it lacks: hand joints, and the drape moved onto the chest."""
    if "wrist_m" in spec:
        for s in "LR":
            el = joints[f"forearm_{s}"]
            points = [ob.matrix_world @ v.co for _r, ob in meshes for v in _weighted_to(ob, f"{prefix}_forearm_{s}")]
            far = sorted(points, key=lambda p: (p - el).length)[-max(1, len(points) // 10):]
            axis = (sum(far, Vector()) / len(far) - el).normalized()
            joints[f"hand_{s}"] = el + axis * spec["wrist_m"]
            for _role, ob in meshes:
                back = ob.matrix_world.inverted()
                for v in _weighted_to(ob, f"{prefix}_forearm_{s}"):
                    out = ob.matrix_world @ v.co - el
                    along = out.dot(axis)
                    if along <= spec["wrist_m"]:
                        continue
                    round_it = out - axis * along
                    if round_it.length > CUFF_M:
                        round_it *= CUFF_M / round_it.length
                    v.co = back @ (el + axis * spec["wrist_m"] + round_it)
    for role, ob in meshes:
        if role == spec.get("drape"):
            line = joints["neck"].z + 0.05
            # this man's own cloth only: the mesh holds every figure of the team
            own = _weighted_to(ob, f"{prefix}_head") + _weighted_to(ob, f"{prefix}_neck")
            _regroup(ob, [v for v in own if (ob.matrix_world @ v.co).z < line], f"{prefix}_spine")


def _solve(joints):
    """Joint -> matrix taking the standing rest pose to the prone rest pose, and the posed joint positions."""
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
        sh, el, wr = (joints[f"{n}_{side}"] for n in ("upperarm", "forearm", "hand"))
        l1 = (el - sh).length
        l2 = (wr - el).length + HAND_TAIL
        psh = prone @ sh
        # elbow out and back, hand forward beside the head
        dir1 = Vector((-0.22, sgn * 0.13, 0.0)).normalized()
        e = psh + dir1 * math.sqrt(max(l1 * l1 - (psh.z - ELBOW_Z) ** 2, 1e-4))
        e.z = ELBOW_Z
        e = psh + (e - psh).normalized() * l1
        dir2 = Vector((0.38, -sgn * 0.056, 0.0)).normalized()
        t = e + dir2 * math.sqrt(max(l2 * l2 - (e.z - WRIST_Z) ** 2, 1e-4))
        t.z = WRIST_Z
        t = e + (t - e).normalized() * l2
        up = _aim(sh, el, back @ e)
        now_el = up @ el
        now_tail = up @ (wr + (wr - el).normalized() * HAND_TAIL)
        fore = _aim(now_el, now_tail, back @ t) @ up
        M[f"upperarm_{side}"] = up
        M[f"forearm_{side}"] = M[f"hand_{side}"] = fore
        posed[f"elbow_{side}"], posed[f"tail_{side}"] = prone @ now_el, t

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
    for k in ("pelvis", "spine", "neck", "head"):
        posed[k] = M[k] @ joints[k]
    for side in "LR":
        posed[f"shoulder_{side}"] = M[f"upperarm_{side}"] @ joints[f"upperarm_{side}"]
        posed[f"hip_{side}"] = M[f"thigh_{side}"] @ joints[f"thigh_{side}"]
    return M, posed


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
    return keep, weights, hand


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


def _dim(img, gain):
    """Scale the bake's brightness."""
    px = np.empty(len(img.pixels), dtype=np.float32)
    img.pixels.foreach_get(px)
    px.reshape(-1, 4)[:, :3] *= gain
    img.pixels.foreach_set(px)
    img.update()


def _glove_uv(ob, hand):
    """The UV whose texel is nearest the median colour of the source hands: one flat glove colour from the bake."""
    me = ob.data
    img = next(n.image for n in me.materials[0].node_tree.nodes if n.type == "TEX_IMAGE")
    w, h = img.size
    px = img.pixels[:]
    uvs = me.uv_layers.active.data
    samples = []
    for poly in me.polygons:
        if not all(hand[v] > 0.5 for v in poly.vertices):
            continue
        u = sum((uvs[i].uv for i in poly.loop_indices), Vector((0.0, 0.0))) / poly.loop_total
        k = 4 * (min(h - 1, int((u.y % 1.0) * h)) * w + min(w - 1, int((u.x % 1.0) * w)))
        samples.append((tuple(px[k:k + 3]), u.copy()))
    mid = [sorted(c[i] for c, _u in samples)[len(samples) // 2] for i in range(3)]
    return min(samples, key=lambda s: sum((s[0][i] - mid[i]) ** 2 for i in range(3)))[1]


def _glove(wrist, along, uv, material, uv_name):
    """A closed glove, mitten and thumb, past the wrist along the forearm: low-poly, flat, on the bake."""
    import bmesh
    axis = along.normalized()
    side = axis.cross(Vector((0.0, 0.0, 1.0))).normalized()
    up = side.cross(axis).normalized()
    basis = Matrix((axis, side, up)).transposed()
    bm = bmesh.new()
    for centre, size in (((HAND_TAIL, 0.0, 0.0), (0.050, 0.044, 0.027)), ((0.038, 0.036, -0.004), (0.028, 0.017, 0.016))):
        made = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)["verts"]
        for v in made:
            v.co = wrist + basis @ Vector([centre[i] + v.co[i] * size[i] for i in range(3)])
    layer = bm.loops.layers.uv.new(uv_name)
    for f in bm.faces:
        f.smooth = False
        for loop in f.loops:
            loop[layer].uv = uv
    me = bpy.data.meshes.new("glove")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(material)
    ob = bpy.data.objects.new("glove", me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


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
    """Collapse the body to about `target` triangles in all, the gloves left alone. The source is unwelded flat
    triangles, so it is welded first (UVs are per corner and survive) or the collapse would tear it apart."""
    import bmesh
    body = [ob for role, ob, _w in meshes if role != "skin_shadow"]
    keep = sum(len(ob.data.polygons) for role, ob, _w in meshes if role == "skin_shadow")
    for ob in body:
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
        bm.to_mesh(ob.data)
        bm.free()
    ratio = (target - keep) / sum(len(ob.data.polygons) for ob in body)
    for ob in body:
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        mod = ob.modifiers.new("thin", "DECIMATE")
        mod.ratio = min(1.0, ratio)
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        custom = ob.data.attributes.get("custom_normal")
        if custom:
            ob.data.attributes.remove(custom)
        ob.data.shade_flat()


def _unweb(ob):
    """Cut the armpit web. The source skins smoothly from chest to upper arm, and with an arm thrown forward that
    skin draws out into a spike (48 cm on `wounded_kdf`). A vertex that shared arm and torso keeps its heavier
    bone, and a face that still spans both is dropped; `_shoulder_cap` fills the joint it leaves."""
    import bmesh
    names = [g.name.split("_", 1)[1] for g in ob.vertex_groups]
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    deform = bm.verts.layers.deform.verify()
    lead = lambda v: max(v[deform].items(), key=lambda g: g[1])[0]
    arm = lambda i: names[i].startswith(("upperarm", "forearm"))
    torso = lambda i: names[i] in TORSO
    for v in bm.verts:
        used = [i for i, w in v[deform].items() if w > 0.0]
        if any(map(arm, used)) and any(map(torso, used)):
            top = lead(v)
            v[deform].clear()
            v[deform][top] = 1.0
    web = [f for f in bm.faces if any(arm(lead(v)) for v in f.verts) and any(torso(lead(v)) for v in f.verts)]
    bmesh.ops.delete(bm, geom=web, context="FACES")
    bm.to_mesh(ob.data)
    bm.free()
    return len(web)


def _shoulder_cap(ob, shoulder, elbow, bone, uv):
    """A low-poly ball on the shoulder pivot, as thick as the sleeve there. It sits on the joint the upper arm
    turns about, so no clip can pull it off the chest or off the arm."""
    import bmesh
    axis = (elbow - shoulder).normalized()
    index = ob.vertex_groups.find(bone)
    near = []
    for v in ob.data.vertices:
        out = v.co - shoulder
        if 0.0 < out.dot(axis) < 0.14 and any(g.group == index and g.weight > 0.5 for g in v.groups):
            near.append((out - axis * out.dot(axis)).length)
    radius = sorted(near)[len(near) // 2]
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    deform = bm.verts.layers.deform.verify()
    layer = bm.loops.layers.uv.active
    made = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=radius)["verts"]
    for v in made:
        v.co += shoulder
        v[deform][index] = 1.0
    for face in {f for v in made for f in v.link_faces}:
        face.smooth = False
        for loop in face.loops:
            loop[layer].uv = uv
    bm.to_mesh(ob.data)
    bm.free()
    return radius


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
    M, posed = _solve(joints)
    baked = []
    for role, ob in meshes:
        _squash(ob, prefix, joints["spine"].x)
        baked.append((role, ob, _bake(ob, prefix, M)))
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
    wounded.WRIST_Y = spec.get("hand_line_m", 0.5 * (posed["tail_R"].y - posed["tail_L"].y))   # the crawl's hand line

    crown_x = max(v.co.x for _r, ob, _b in baked for v in ob.data.vertices)
    arm_obj = rig.build_armature(_bone_table(posed, crown_x))

    # One mesh per role, this figure's vertices only. The source fists are torn where the carbine was fused into
    # them, so they are dropped and two clean gloves take their place, as `skin_shadow`, the role the crawl is
    # measured on (`tools/src/mesh_wounded.test.ts`).
    if "glove_from" in spec:
        donor = next(ob for role, ob, _b in baked if role == spec["glove_from"])
        uv = _glove_uv(donor, [1.0] * len(donor.data.vertices))
    else:
        donor, source_hands = next((ob, b[2]) for _r, ob, b in baked if sum(h > 0.5 for h in b[2]) > 100)
        uv = _glove_uv(donor, source_hands)
    material, uv_name = donor.data.materials[0], donor.data.uv_layers.active.name
    gloves = []
    for side in "LR":
        along = posed[f"tail_{side}"] - posed[f"elbow_{side}"]
        glove = _glove(posed[f"tail_{side}"] - along.normalized() * HAND_TAIL, along, uv, material, uv_name)
        gloves.append((glove, [{f"forearm_{side}": 1.0}] * len(glove.data.vertices)))
    final = []
    for role, ob, (keep, weights, hand) in baked:
        mask = [k and h <= 0.5 for k, h in zip(keep, hand)]
        _cut(ob, mask)
        final.append((role, ob, [w for w, m in zip(weights, mask) if m]))
    bpy.ops.object.select_all(action="DESELECT")
    for glove, _w in gloves:
        glove.select_set(True)
    bpy.context.view_layer.objects.active = gloves[0][0]
    bpy.ops.object.join()
    final.append(("skin_shadow", gloves[0][0], gloves[0][1] + gloves[1][1]))
    for o in [o for o in bpy.data.objects if o.type != "ARMATURE" and o not in [f[1] for f in final]]:
        bpy.data.objects.remove(o, do_unlink=True)
    for role, ob, weights in final:
        ob.name = ob.data.name = role
        ob["rl_role"] = role
        _bind(ob, arm_obj, weights)

    if tris_target:
        _thin(final, tris_target)
    for role, ob, _w in final:
        cut = _unweb(ob)
        if not cut:
            continue
        print(f"[{team_id}] {role}: {cut} faces between arm and torso dropped")
        for side in "LR":
            bone = f"{wounded.PREFIX}_upperarm_{side}"
            index = ob.vertex_groups.find(bone)
            sleeve = [1.0 if any(g.group == index and g.weight > 0.5 for g in v.groups) else 0.0
                      for v in ob.data.vertices]
            radius = _shoulder_cap(ob, posed[f"shoulder_{side}"], posed[f"elbow_{side}"], bone, _glove_uv(ob, sleeve))
            print(f"[{team_id}] shoulder {side}: cap of radius {radius:.3f} m")

    for img in bpy.data.images:
        if img.size[0] > tex:
            h = max(1, round(img.size[1] * tex / img.size[0]))
            img.scale(tex, h)
        if img.size[0]:
            print(f"[{team_id}] {img.name}: {_no_red(img)} red-hued texels turned to skin")
            _dim(img, spec.get("gain", 1.0))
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
