"""The man a medic team pulls, treats and carries (GH-3152, on GH-3158's bones).

He is GH-2998's wounded Rifle Squad man, made again from the same figure of the
same team file, on the same picture, at a lighter count and lying on his BACK.
`wounded_textured.py`'s own man cannot be turned over: his chest rig is pressed
flat and his head turned, because he lies on them. This one keeps his front. Its
rest pose is the one he has on the stretcher; every other pose is a clip's
(`tools/src/meshes/motion/rescue.ts`). 0 credits, no Meshy.

    med_a_casualty             hips (parentless; scale 0 hides or shows him whole)
      _trunk                   trunk, carrier
        _rig                   what the carrier has on its front: it goes in when he lies on it
        _nape  _skull          neck, head and helmet
        _arm_L/_R  _fore_L/_R  (the hand is part of the forearm)
      _leg_L/_R  _calf_L/_R  _boot_L/_R   (on his front his toes point back)

They are not named like a soldier's bones: the motion and gait passes take whatever
has a `_shin_` for a man who walks. `_L` is his anatomical right, as on `wounded.py`'s rig, so a pose carries over side for side. One bone a vertex, on a welded skin: the joints crease and stay shut.

His meshes carry NO material and no picture. Each says whose it wears
(`rl_wears`), and the renderer draws him with that type's own material, so the
picture is on the graphics card once. Where that type is not loaded he takes the
palette's ramp for the role, like any part without a bake.

    Blender -b art/src/units/inf_medic_squad.blend -P tools/units/medic_casualty.py -- \
        --glb <raw.glb> [--save]

The Meshy source of the two medics is not in the repository, so the shipped file
is made by running this on the saved scene: whatever casualty it holds comes out
(told from the stretcher by `litter_parts` built again) and this one goes in.
Then motion, gait and encode, as for the importer. No mathutils.noise.
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

import arm_parts as ARM  # noqa: E402
import rig  # noqa: E402
import wounded_textured as man  # noqa: E402
from export_open_arm_lib import hand_part  # noqa: E402

LITTER = "med_a_litter"
CASUALTY = "med_a_casualty"
#: The type whose material and picture he wears, and `wounded_textured.SOURCES`' row for it.
WEARS = "wounded_kdf"
MATCH_M = 1e-4       # a litter vertex is the rebuilt one to within this

#: Triangles: the whole man, then what is held back from the even thinning. The hands are 680 of the full man's
#: 4,000; his face keeps nearly every triangle (`_thin_whole`): on his back it is what the camera sees.
TRI_TOTAL, TRI_HANDS, TRI_SLEEVES = 2060, 200, 330
TRI_MAX = 2100
#: Metres in front of his spine past which the chest rig is pressed in, and the share kept (his own man: 0.09, 0.2):
#: enough that he does not lie on his front 14 cm higher than the man he takes over from.
FRONT_FROM, FRONT_KEEP = 0.12, 0.5
#: ... and his belt and thigh pouches, which have no bone to go in with: as flat as his own man's.
LOW_FROM, LOW_KEEP = 0.095, 0.2
#: What stands this far in front of his spine once he is made is his chest rig, on a bone of its own.
RIG_FROM = 0.10
#: The front of his vest. The Rifle Squad figure holds his rifle to his chest, so its bake has no surface there: his own man never
#: shows it (he lies on it). The BACK of the same vest is whole, so a mirror image of it, this share as deep, is the front.
#: Metres from the spine joint: where the vest starts and ends toward the head, how far out the torn front goes, and how
#: far under the joint the back half ends and the front half starts.
VEST_X, VEST_OUT, VEST_SEAM, VEST_DEEP = (-0.16, 0.50), 0.135, 0.0, 0.7
#: Loose on his front: a scrap of skin smaller than this, square metres (the rifle's sling and grip left some behind) ...
SCRAP_M2 = 0.006
#: ... and what stands this far over the spine joint at his belt: the tangle of strap ends his rifle hung from.
BELT_X, BELT_PROUD = (-0.16, 0.02), 0.13
#: His shirt beside the vest bulges where a forearm lay on it: from this far toward the head and this far over the spine
#: joint it is pressed down, this share kept.
SHIRT_X, SHIRT_FROM, SHIRT_KEEP = 0.18, 0.06, 0.2
#: The mirrored back is the vest out to here; past it, it is the shirt under his arms, and is pressed the same.
VEST_WIDE = 0.18
#: The torn front is taken out up to here, metres toward the head; the cloth at his collar stays.
TORN_X = 0.40
#: `open_front`: where it looks, metres from the spine joint, how finely, and from which leans off the vertical ...
OPEN_X, OPEN_OUT, OPEN_STEP, OPEN_LEANS = (-0.10, 0.44), 0.14, 0.01, (0.0, math.radians(50.0), math.radians(-50.0))
#: ... and the most of it that may be open.
OPEN_MAX = 0.005
#: The same behind it: his weight on the pouch on his back.
BACK_FROM, BACK_KEEP = 0.16, 0.4
SPINE_X = 0.13                       # where along the stretcher the spine joint lies
KNEE_DROP, ANKLE_DROP = 0.035, 0.060   # knee and ankle joints below the spine's height
FOOT_OUT, FOOT_POINT = math.radians(22.0), math.radians(22.0)   # the feet fall outward, toes a little down
NECK_BACK, HEAD_BACK = (0.035, math.radians(6.0)), (0.075, math.radians(14.0))   # (down, tipped back)
HEAD_TURN = math.radians(10.0)
#: His arms at his sides, hands by his hips: (toward the feet, out, up) for the upper arm and the forearm.
UPPER_DIR, FORE_DIR = (0.955, 0.22, -0.10), (0.97, -0.05, 0.10)


def _tris(ob):
    ob.data.calc_loop_triangles()
    return len(ob.data.loop_triangles)


def _press(ob, prefix, spine_x):
    """Press in what stands proud of his chest and back, in the standing pose (x forward)."""
    names = [g.name for g in ob.vertex_groups]
    world, back = ob.matrix_world, ob.matrix_world.inverted()
    low = {f"{prefix}_{b}" for b in ("pelvis", "hip_L", "hip_R", "thigh_L", "thigh_R")}
    torso = {f"{prefix}_{b}" for b in ("pelvis", "spine", "neck", "hip_L", "hip_R", "thigh_L", "thigh_R")}
    for v in ob.data.vertices:
        if sum(g.weight for g in v.groups if names[g.group] in torso) < 0.5:
            continue
        p = world @ v.co
        d = p.x - spine_x
        below = sum(g.weight for g in v.groups if names[g.group] in low) >= 0.5
        start, keep = (LOW_FROM, LOW_KEEP) if below else (FRONT_FROM, FRONT_KEEP)
        if d > start:
            p.x = spine_x + start + (d - start) * keep
        elif d < -BACK_FROM:
            p.x = spine_x - BACK_FROM + (d + BACK_FROM) * BACK_KEEP
        else:
            continue
        v.co = back @ p


def _solve(J, figure):
    """Joint -> matrix from the standing rest pose to lying on his back, head toward +x, spine at z 0; and the joints."""
    lay = Matrix.Rotation(math.radians(90.0), 4, "Y") @ Matrix.Rotation(math.pi, 4, "Z")
    at = lay @ J["spine"]
    supine = Matrix.Translation((SPINE_X - at.x, -at.y, -at.z)) @ lay
    back = supine.inverted()
    fall = lambda z: (back @ Vector((0.0, 0.0, z))).x      # the standing x that lands at height z

    M = {k: Matrix.Identity(4) for k in ("root", "death_root", "pelvis", "spine", "hip_L", "hip_R")}
    tip = lambda k, by: man._rot_about(J[k], Matrix.Rotation(-by, 4, "Y").to_quaternion())
    M["neck"] = Matrix.Translation((-NECK_BACK[0], 0.0, 0.0)) @ tip("neck", NECK_BACK[1])
    M["head"] = (Matrix.Translation((-HEAD_BACK[0], 0.0, 0.0)) @ tip("head", HEAD_BACK[1])
                 @ man._rot_about(J["head"], Matrix.Rotation(HEAD_TURN, 4, "Z").to_quaternion()))
    posed = {}
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        hip, knee, ankle = (J[f"{n}_{side}"] for n in ("thigh", "shin", "foot"))
        thigh = man._aim(hip, knee, Vector((fall(-KNEE_DROP), hip.y + sgn * 0.02, knee.z)))
        now = thigh @ knee
        shin = man._aim(now, thigh @ ankle, Vector((fall(-ANKLE_DROP), hip.y + sgn * 0.05, ankle.z))) @ thigh
        heel = shin @ ankle
        turn = Matrix.Rotation(sgn * FOOT_OUT, 4, "Z") @ Matrix.Rotation(FOOT_POINT, 4, "Y")
        M[f"thigh_{side}"], M[f"shin_{side}"] = thigh, shin
        M[f"foot_{side}"] = man._rot_about(heel, turn.to_quaternion()) @ shin
        for n in ("upperarm", "forearm", "hand"):
            M[f"{n}_{side}"] = Matrix.Identity(4)        # his own arms come off on the chest's matrix
        posed[f"shin_{side}"], posed[f"foot_{side}"] = supine @ now, supine @ heel

    M = {k: supine @ m for k, m in M.items()}
    for k in ("pelvis", "spine", "neck", "head", "thigh_L", "thigh_R"):
        posed[k] = M[k] @ J[k]
    for side in "LR":
        shoulder = supine @ J[f"upperarm_{side}"]
        out = 1.0 if shoulder.y > posed["spine"].y else -1.0
        along = lambda d: Vector((-d[0], out * d[1], d[2])).normalized()
        elbow = shoulder + along(UPPER_DIR) * ARM.upper_m(figure)
        posed[f"upperarm_{side}"], posed[f"forearm_{side}"] = shoulder, elbow
        posed[f"wrist_{side}"] = elbow + along(FORE_DIR) * ARM.forearm_m(figure)
    return M, posed


def _load(team, prefix):
    """`wounded_textured._load_source` into a scene that is in use: (armature, joints, meshes, what came in)."""
    was, acts, scene = set(bpy.data.objects), set(bpy.data.actions), set(bpy.context.scene.keys())
    bpy.ops.import_scene.gltf(filepath=os.path.join(man.REPO, "art", "meshes", f"{team}.glb"))
    came = [o for o in bpy.data.objects if o not in was]
    for action in [a for a in bpy.data.actions if a not in acts]:
        bpy.data.actions.remove(action)
    for key in [k for k in bpy.context.scene.keys() if k not in scene]:
        del bpy.context.scene[key]                       # that team's own marks (its motion pass, its gait)
    arm = next(o for o in came if o.type == "ARMATURE")
    joints = {b.name[len(prefix) + 1:]: arm.matrix_world @ b.head_local
              for b in arm.data.bones if b.name.startswith(prefix + "_")}
    meshes = [(o.name.split(".")[0], o) for o in came
              if o.type == "MESH" and o.vertex_groups and not o.name.startswith("kit_") and o.name.split(".")[0] not in man.DROPPED]
    return arm, joints, meshes, came


#: Source joint -> bone, as `wounded_textured.FOLD`, but his feet are his own: on his front his toes point back.
FOLD = {**man.FOLD, "foot_L": "foot_L", "foot_R": "foot_R"}
#: ... and what each is called here.
BONE = {"pelvis": "", "spine": "_trunk", "rig": "_rig", "neck": "_nape", "head": "_skull",
        **{f"{was}_{s}": f"_{now}_{s}" for s in "LR" for was, now in
           (("upperarm", "arm"), ("forearm", "fore"), ("thigh", "leg"), ("shin", "calf"), ("foot", "boot"))}}


def _press_shirt(ob, spine, past=VEST_OUT):
    """Press down his shirt beside the vest (`SHIRT_X`), from `past` outward."""
    trunk = {g.index for g in ob.vertex_groups if g.name in (CASUALTY + BONE["spine"], CASUALTY + BONE["rig"])}
    for v in ob.data.vertices:
        up = v.co.z - spine.z - SHIRT_FROM
        if up > 0.0 and v.co.x - spine.x > SHIRT_X and abs(v.co.y - spine.y) > past and any(g.group in trunk for g in v.groups):
            v.co.z -= up * (1.0 - SHIRT_KEEP)


def _vest_front(ob, spine):
    """Give him his front from belt to collar: the torn one goes, and the whole back comes round, mirrored through the seam."""
    trunk = ob.vertex_groups[CASUALTY + BONE["spine"]].index
    hips = ob.vertex_groups[CASUALTY + BONE["pelvis"]].index
    rig_group = ob.vertex_groups.get(CASUALTY + BONE["rig"]) or ob.vertex_groups.new(name=CASUALTY + BONE["rig"])
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    deform = bm.verts.layers.deform.verify()
    seam = spine.z + VEST_SEAM
    on_trunk = lambda f: all({trunk, rig_group.index, hips} & set(v[deform].keys()) for v in f.verts)
    along = lambda f: all(VEST_X[0] <= v.co.x - spine.x <= VEST_X[1] for v in f.verts)
    torn = [f for f in bm.faces if on_trunk(f) and all(0.0 < v.co.x - spine.x < TORN_X and hips not in v[deform] and v.co.z > seam and abs(v.co.y - spine.y) < VEST_OUT for v in f.verts)]
    torn += [f for f in bm.faces if all(BELT_X[0] <= v.co.x - spine.x <= BELT_X[1] and v.co.z - spine.z > BELT_PROUD for v in f.verts)]
    back = [f for f in bm.faces if on_trunk(f) and along(f) and all(v.co.z <= seam for v in f.verts)]
    new = bmesh.ops.duplicate(bm, geom=back)["geom"]
    faces = [g for g in new if isinstance(g, bmesh.types.BMFace)]
    for v in (g for g in new if isinstance(g, bmesh.types.BMVert)):
        v.co.z = seam + (seam - v.co.z) * VEST_DEEP
        if hips in v[deform]:
            continue
        v[deform].clear()
        v[deform][rig_group.index if v.co.z - spine.z > RIG_FROM else trunk] = 1.0
    bmesh.ops.reverse_faces(bm, faces=faces)
    bmesh.ops.delete(bm, geom=list(set(torn)), context="FACES")
    bm.to_mesh(ob.data)
    bm.free()
    print(f"[casualty] vest: {len(set(torn))} torn faces out, {len(faces)} faces of its back mirrored to its front")


def _drop_scraps(ob, spine):
    """Weld the skin, and take away what hangs on nothing on his front."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    todo, gone = set(bm.faces), []
    while todo:
        piece, edge = [], [todo.pop()]
        while edge:
            f = edge.pop()
            piece.append(f)
            for g in {g for v in f.verts for g in v.link_faces} & todo:
                todo.discard(g)
                edge.append(g)
        if sum(f.calc_area() for f in piece) < SCRAP_M2 and min(v.co.z for f in piece for v in f.verts) > spine.z:
            gone += piece
    bmesh.ops.delete(bm, geom=gone, context="FACES")
    bm.to_mesh(ob.data)
    bm.free()
    print(f"[casualty] {len(gone)} loose faces off his front")


def _thin_whole(body, target):
    """Thin his roles as ONE skin and part them again, so that no crack opens where two of them meet. His face is kept."""
    slots = {}
    for role, ob in body.items():
        ob.data.materials.clear()
        slots[role] = bpy.data.materials.new(f"part_{role}")
        ob.data.materials.append(slots[role])
        for poly in ob.data.polygons:
            poly.material_index = 0
        ob.vertex_groups.new(name="THIN").add(range(len(ob.data.vertices)), 0.02 if role == "face" else 1.0, "REPLACE")
    one = man._join(list(body.values()))
    bm = bmesh.new()
    bm.from_mesh(one.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bm.to_mesh(one.data)
    bm.free()
    mod = one.modifiers.new("thin", "DECIMATE")
    mod.ratio = target / _tris(one)
    mod.use_collapse_triangulate = True
    mod.vertex_group = "THIN"
    bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    one.vertex_groups.remove(one.vertex_groups["THIN"])
    man._flat(one)
    before = set(bpy.data.objects)
    bpy.ops.mesh.separate(type="MATERIAL")
    parts = [one] + [o for o in bpy.data.objects if o not in before]
    named = {m.name: role for role, m in slots.items()}
    out = {named[o.data.materials[o.data.polygons[0].material_index].name]: o for o in parts}
    if set(out) != set(body):
        raise SystemExit(f"thinned as one, {set(body) - set(out)} went missing")
    return out


def open_front(obs, spine):
    """How much of his front is open, belt to collar: of the lines of sight that meet him there from above and from
    each side, the share that finds the outer face of no cloth: he is seen through, or into. (share, the open spots from the spine joint)."""
    verts, faces = [], []
    for ob in obs:
        base = len(verts)
        verts += [v.co.copy() for v in ob.data.vertices]
        faces += [[base + i for i in p.vertices] for p in ob.data.polygons]
    tree = BVHTree.FromPolygons(verts, faces)
    seen, spots = 0, []
    for lean in OPEN_LEANS:
        ray = Vector((0.0, math.sin(lean), -math.cos(lean)))
        for i in range(int((OPEN_X[1] - OPEN_X[0]) / OPEN_STEP) + 1):
            for j in range(-int(OPEN_OUT / OPEN_STEP), int(OPEN_OUT / OPEN_STEP) + 1):
                at = spine + Vector((OPEN_X[0] + i * OPEN_STEP, j * OPEN_STEP, 0.0))
                seen += 1
                hit = tree.ray_cast(at - ray, ray)
                while hit[0] is not None and hit[1].dot(ray) > 0.0:       # a loose flap's underside
                    hit = tree.ray_cast(hit[0] + ray * 1e-4, ray)
                if hit[0] is None:
                    spots.append((round(math.degrees(lean)), *(round(c, 2) for c in (at - spine)[:2])))
    return len(spots) / seen, spots


def build_man(at):
    """The man, in the scene: ([mesh, one a role], {bone suffix: joint}), lying with his lowest point at `at`'s height."""
    spec = man.SOURCES[WEARS]
    prefix, figure = spec["prefix"], spec["arm"]
    arm, J, meshes, came = _load(spec["team"], prefix)
    M, posed = _solve(J, figure)
    man.FOLD = FOLD
    baked = []
    for role, ob in meshes:
        _press(ob, prefix, J["spine"].x)
        keep, weights, _hand, rest = man._bake(ob, prefix, M)
        man._cut_torn(ob, keep, rest)
        baked.append((role, ob, keep, weights))
    posed["rig"] = posed["spine"] + Vector((0.18, 0.0, RIG_FROM))
    pivots = [posed["upperarm_L"], posed["upperarm_R"]]
    cloth = next(ob for role, ob, _k, _w in baked if role == "uniform")
    mat, uv = cloth.data.materials[0], cloth.data.uv_layers.active.name
    gone = [man._faces_to_drop(ob, weights, pivots) for _r, ob, _k, weights in baked]
    patch = man._armholes([(ob, keep, weights, out) for (_r, ob, keep, weights), out in zip(baked, gone)], pivots, figure, mat, uv)

    def bind(ob, weights):
        """One bone a vertex: the heaviest."""
        for i, w in enumerate(weights):
            bone = max(w, key=w.get)
            if bone == "spine" and ob.data.vertices[i].co.z - posed["spine"].z > RIG_FROM:
                bone = "rig"
            name = CASUALTY + BONE[bone]
            (ob.vertex_groups.get(name) or ob.vertex_groups.new(name=name)).add([i], 1.0, "REPLACE")

    body = {}
    for (role, ob, keep, weights), out in zip(baked, gone):
        mask = [k and not g for k, g in zip(keep, out)]
        man._cut(ob, mask)
        bind(ob, [{b: s for b, s in w.items() if not man._arm_bone(b)} for w, m in zip(weights, mask) if m])
        body[role] = ob
    _press_shirt(body["uniform"], posed["spine"])
    _vest_front(body["uniform"], posed["spine"])
    _press_shirt(body["uniform"], posed["spine"], VEST_WIDE)      # the shirt under his arms came round with the vest
    if patch:
        bind(patch[0], patch[1])
        _press_shirt(patch[0], posed["spine"])
        man._join([body["uniform"], patch[0]])           # before thinning, so the two collapse as one skin
    sleeves, hands = [], []
    for bone, lib in (("L", "R"), ("R", "L")):
        sh, el, wr = (posed[f"{n}_{bone}"] for n in ("upperarm", "forearm", "wrist"))
        out = 1.0 if sh.y > posed["spine"].y else -1.0
        upper = man._frame(el - sh, wr - el, -1.0)
        fore = man._frame(wr - el, Vector((0.0, out * 0.8, 0.6)))        # the back of the hand out and up
        for ob, on, to in (
            (man._part_object(ARM.part("upperarm", lib, figure), f"cas_up_{bone}", sh, upper, mat, uv), f"upperarm_{bone}", sleeves),
            (man._part_object(ARM.part("forearm", lib, figure), f"cas_fore_{bone}", el, fore, mat, uv), f"forearm_{bone}", sleeves),
            (man._plug(sh, posed["spine"].y, figure, mat, uv), "spine", sleeves),
            (man._part_object(hand_part(lib, figure), f"cas_hand_{bone}", el, fore, mat, uv), f"forearm_{bone}", hands),
        ):
            bind(ob, [{on: 1.0}] * len(ob.data.vertices))
            to.append(ob)

    for obs, target in ((hands, TRI_HANDS), (sleeves, TRI_SLEEVES)):
        man._thin([(None, ob, None) for ob in obs], target)
    for ob in hands:
        ob.data.shade_smooth()
    for ob in [o for o in came if o not in list(body.values())]:
        bpy.data.objects.remove(ob, do_unlink=True)      # his armature, his gear and his team mates
    _drop_scraps(body["uniform"], posed["spine"])
    body = _thin_whole(body, TRI_TOTAL - sum(_tris(o) for o in hands + sleeves))
    man._join([body["uniform"]] + sleeves)
    body["skin_shadow"] = man._join(([body["skin_shadow"]] if "skin_shadow" in body else []) + hands)

    drop = Vector((at[0], at[1], at[2] - min(v.co.z for ob in body.values() for v in ob.data.vertices)))
    for role, ob in body.items():
        for v in ob.data.vertices:
            v.co += drop
        for holder in (ob, ob.data):
            for key in [k for k in holder.keys() if k.startswith("rl_")]:
                del holder[key]
        ob.name = ob.data.name = f"casualty_{role}"
        ob["rl_role"], ob["rl_wears"] = role, WEARS
        ob.data.materials.clear()
        ob.data.validate(clean_customdata=False)         # the thinning can leave a face on two corners
    counts = {role: _tris(ob) for role, ob in body.items()}
    total = sum(counts.values())
    print(f"[casualty] {total} triangles {counts}")
    share, spots = open_front(body.values(), posed["spine"] + drop)
    print(f"[casualty] {share:.1%} of his front is open {spots[:40]}")
    if share > OPEN_MAX:
        raise SystemExit(f"{share:.1%} of his front is open, over {OPEN_MAX:.0%}")
    if total > TRI_MAX:
        raise SystemExit(f"the casualty has {total} triangles, over {TRI_MAX}")
    bpy.data.orphans_purge(do_recursive=True)
    return list(body.values()), {k: v + drop for k, v in posed.items()}


def take_out_casualty(arm_obj, meshes):
    """Remove whatever casualty the scene holds: the pieces on his own bones, or, in a scene from before he had any, what
    rides the stretcher's bone and is no part of the stretcher. The stretcher must be whole afterwards."""
    import import_meshy_medic_team as medic
    old = [b.name for b in arm_obj.data.bones if b.name == CASUALTY or b.name.startswith(CASUALTY + "_")]
    ref = {}
    for ob in medic.litter_parts("ref"):
        ref.setdefault(ob["rl_role"], []).extend(ob.matrix_world @ v.co for v in ob.data.vertices)
        bpy.data.objects.remove(ob, do_unlink=True)
    left, out = {}, 0
    for ob in list(meshes):
        if "rl_wears" in ob:
            out += len(ob.data.vertices)
            meshes.remove(ob)
            bpy.data.meshes.remove(ob.data)              # the object goes with it, and its name is free
            continue
        names = {g.index: g.name for g in ob.vertex_groups}
        points = ref.get(ob["rl_role"], [])
        tree = KDTree(len(points))
        for i, p in enumerate(points):
            tree.insert(p, i)
        tree.balance()
        keep = []
        for v in ob.data.vertices:
            bone = names[max(v.groups, key=lambda g: g.weight).group]
            litter = bone == LITTER and points and tree.find(ob.matrix_world @ v.co)[2] < MATCH_M
            keep.append(bool(litter) or bone not in (LITTER, *old))
            if litter:
                left[ob["rl_role"]] = left.get(ob["rl_role"], 0) + 1
        if not all(keep):
            out += keep.count(False)
            man._cut(ob, keep)
        if not ob.data.vertices:                         # a role only the old casualty had
            meshes.remove(ob)
            bpy.data.meshes.remove(ob.data)              # the object goes with it, and its name is free
            continue
        for name in old:
            if name in ob.vertex_groups:
                ob.vertex_groups.remove(ob.vertex_groups[name])
    want = {r: len(v) for r, v in ref.items()}
    if left != want:
        raise SystemExit(f"the stretcher should have {want} vertices, found {left}")
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    for name in old:
        arm_obj.data.edit_bones.remove(arm_obj.data.edit_bones[name])
    bpy.ops.object.mode_set(mode="OBJECT")
    print(f"[casualty] stretcher {left}; {out} vertices and {len(old)} bones of the old casualty taken out")


def put_in_casualty(arm_obj, at):
    """Build the man on the stretcher, give him his bones, and hide him (scale 0) in every clip. Returns his meshes."""
    meshes, J = build_man(at)
    table = [("pelvis", None), ("spine", "pelvis"), ("rig", "spine"), ("neck", "spine"), ("head", "neck")]
    for s in "LR":
        table += [(f"upperarm_{s}", "spine"), (f"forearm_{s}", f"upperarm_{s}"),
                  (f"thigh_{s}", "pelvis"), (f"shin_{s}", f"thigh_{s}"), (f"foot_{s}", f"shin_{s}")]
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    for joint, parent in table:
        b = arm_obj.data.edit_bones.new(CASUALTY + BONE[joint])
        b.head, b.tail = J[joint], J[joint] + Vector((0.0, 0.0, 0.30))
        if parent is not None:
            b.parent = arm_obj.data.edit_bones[CASUALTY + BONE[parent]]
        b.align_roll(rig.AXIS_Y)
    bpy.ops.object.mode_set(mode="OBJECT")
    for ob in meshes:
        mod = ob.modifiers.new("Armature", "ARMATURE")
        mod.object = arm_obj
        ob.parent = arm_obj
    pb = arm_obj.pose.bones[CASUALTY]
    for action in bpy.data.actions:
        arm_obj.animation_data.action = action
        if action.slots:
            arm_obj.animation_data.action_slot = action.slots[0]
        rig._key_scale(pb, 0.0, rig._VIS_FRAMES)
    return meshes


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    import import_meshy_kdf_team as base
    import import_meshy_medic_team as medic
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    bake = next(m for o in meshes for m in o.data.materials if m)
    take_out_casualty(arm, meshes)
    put_in_casualty(arm, medic.CASUALTY_AT)
    if "--save" in argv:
        bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath, compress=True)
    # The saved scene holds the bake at its full size; the importer ships it at `TEXTURE_PX`.
    base._prepare_texture(bake)
    base.export_glb_textured(arm, os.path.abspath(argv[argv.index("--glb") + 1]))


if __name__ == "__main__":
    main()
