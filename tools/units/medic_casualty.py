"""The medic team's casualty gets bones of his own (GH-3158).

He was bound to `med_a_litter` with the stretcher under him, so no clip could
show the man without the stretcher, and he could not bend. This step rebinds
him, by whole loose pieces of the mesh, to

    med_a_casualty            hips, trunk, upper arms, neck, head, helmet, carrier
      med_a_casualty_legs     thighs, knees, calves, boots, about the hips
      med_a_casualty_fore_L   forearm, hand and glove, about the elbow
      med_a_casualty_fore_R

(`_L` is the -y side in Blender, `rig.py`'s own habit.) `med_a_casualty` starts
where the litter's bone starts and carries the litter's own scale keys (0 in
every clip rig.py writes); the other three are its children, so one key hides or
shows him whole. `tools/src/meshes/motion/rescue.ts` keys him in `carry` and
`drag`.

No vertex moves. The litter's own vertices are found by building `litter_parts`
again and matching positions, and the casualty's by the nearest part of
`kit.casualty`. Either step raises if a piece fits neither.

`import_meshy_medic_team.py` calls `split_casualty` on a fresh build. The Meshy
source model is not in the repository, so the shipped file was made by running
this step on the saved scene:

    Blender -b art/src/units/inf_medic_squad.blend -P tools/units/medic_casualty.py -- \
        --glb <raw.glb> [--save]

`--save` writes the scene back; a scene that is split already is only exported.
Then motion, gait and encode, as for the importer.
"""
import os
import sys

import bpy
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

import kit  # noqa: E402
import rig  # noqa: E402

LITTER = "med_a_litter"
CASUALTY = "med_a_casualty"
LEGS = f"{CASUALTY}_legs"
FORE = (f"{CASUALTY}_fore_L", f"{CASUALTY}_fore_R")
BONES = (CASUALTY, LEGS) + FORE
MATCH_M = 1e-4       # a litter vertex is the rebuilt one to within this
PIECE_M = 0.05       # a casualty piece's middle is this close to its part's


def bone_of_part(name):
    """Which bone a part of `kit.casualty` rides, by the part's own name."""
    if name.startswith(("thigh", "knee", "calf", "blouse", "boot")):
        return LEGS
    if name.startswith(("forearm", "hand", "glove")):
        return FORE[int(name[-1])]
    return CASUALTY


def _middle(points):
    lo = Vector([min(p[k] for p in points) for k in range(3)])
    hi = Vector([max(p[k] for p in points) for k in range(3)])
    return (lo + hi) / 2.0


def _reference(at, scale):
    """(litter vertices by role, [(role, middle, bone, part)]) built again from
    the importer's own functions, then removed from the scene."""
    import import_meshy_medic_team as medic
    litter, parts = {}, []
    for ob in medic.litter_parts("ref"):
        litter.setdefault(ob["rl_role"], []).extend(ob.matrix_world @ v.co for v in ob.data.vertices)
        bpy.data.objects.remove(ob, do_unlink=True)
    fit = Matrix.Translation(at) @ Matrix.Scale(scale, 4) @ Matrix.Translation(-at)
    for ob in kit.casualty("ref", at=tuple(at), headgear="helmet", loadout="regular"):
        name = ob.name[len("ref_"):].split(".")[0]
        parts.append((ob["rl_role"], _middle([fit @ (ob.matrix_world @ v.co) for v in ob.data.vertices]), bone_of_part(name), name))
        bpy.data.objects.remove(ob, do_unlink=True)
    return litter, parts


def _pieces(ob, group):
    """The loose pieces of `ob` made of vertices in `group`, welded by position
    (a textured part has a vertex to each face corner)."""
    mine = {v.index for v in ob.data.vertices if any(g.group == group and g.weight > 0.5 for g in v.groups)}
    parent = {i: i for i in mine}

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for e in ob.data.edges:
        a, b = e.vertices
        if (a in mine) != (b in mine):
            raise SystemExit(f"{ob.name}: an edge runs between {LITTER} and another bone")
        if a in mine:
            parent[find(a)] = find(b)
    seen = {}
    for i in mine:
        key = tuple(round(c / 1e-5) for c in ob.data.vertices[i].co)
        if key in seen:
            parent[find(i)] = find(seen[key])
        seen[key] = i
    out = {}
    for i in mine:
        out.setdefault(find(i), []).append(i)
    return list(out.values())


def split_casualty(arm_obj, meshes, at, scale):
    """Add the four bones, move the casualty's vertices onto them, and give the
    casualty the litter's scale keys. Returns {bone: vertex count}."""
    if CASUALTY in arm_obj.data.bones:
        raise SystemExit(f"{CASUALTY} is already in the file")
    at = Vector(at)
    litter_ref, casualty_ref = _reference(at, scale)
    counts, claimed, litter_seen = {b: 0 for b in BONES}, set(), {}
    plan = []
    for ob in meshes:
        vg = ob.vertex_groups.get(LITTER)
        if vg is None:
            continue
        role = ob["rl_role"]
        ref = litter_ref.get(role, [])
        tree = KDTree(len(ref))
        for i, p in enumerate(ref):
            tree.insert(p, i)
        tree.balance()
        near = [r for r in casualty_ref if r[0] == role]
        for piece in _pieces(ob, vg.index):
            pts = [ob.matrix_world @ ob.data.vertices[i].co for i in piece]
            on = sum(1 for p in pts if ref and tree.find(p)[2] < MATCH_M)
            if on == len(pts):
                litter_seen[role] = litter_seen.get(role, 0) + len(pts)
                continue
            if on:
                raise SystemExit(f"{role}: a piece of {len(pts)} vertices is {on} litter and the rest not")
            mid = _middle(pts)
            if not near:
                raise SystemExit(f"{role}: a piece at {tuple(round(c, 3) for c in mid)} is no litter part, and the casualty has no {role}")
            _, middle, bone, name = min(near, key=lambda r: (r[1] - mid).length)
            if (middle - mid).length > PIECE_M:
                raise SystemExit(f"{role}: a piece at {tuple(round(c, 3) for c in mid)} is {(middle - mid).length:.3f} m from the nearest casualty part, {name}")
            claimed.add(name)
            counts[bone] += len(piece)
            plan.append((ob, piece, bone))
    want = {r: len(v) for r, v in litter_ref.items()}
    if litter_seen != want:
        raise SystemExit(f"the litter should have {want} vertices, found {litter_seen}")
    for bone in BONES:
        if not counts[bone]:
            raise SystemExit(f"no vertex for {bone}")
    print(f"[casualty] litter {litter_seen}; casualty {counts}; parts with no piece of their own: "
          f"{sorted(r[3] for r in casualty_ref if r[3] not in claimed)}")

    def place(x, y, z):
        return at + scale * Vector((x, y, z))

    ey = kit.CASUALTY_POSE["regular"]["elbow_y"]
    src = arm_obj.data.bones[LITTER]
    up = Vector((0.0, 0.0, 0.30))
    table = [(CASUALTY, None, src.head_local.copy()), (LEGS, CASUALTY, place(-0.06, 0.0, 0.088)),
             (FORE[0], CASUALTY, place(0.30, -ey, 0.072)), (FORE[1], CASUALTY, place(0.30, ey, 0.072))]
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    for name, parent, head in table:
        b = arm_obj.data.edit_bones.new(name)
        b.head, b.tail = head, head + up
        if parent:
            b.parent = arm_obj.data.edit_bones[parent]
        b.align_roll(rig.AXIS_Y)
    bpy.ops.object.mode_set(mode="OBJECT")

    for ob, piece, bone in plan:
        ob.vertex_groups[LITTER].remove(piece)
        (ob.vertex_groups.get(bone) or ob.vertex_groups.new(name=bone)).add(piece, 1.0, "REPLACE")

    pb = arm_obj.pose.bones[CASUALTY]
    for action in bpy.data.actions:
        arm_obj.animation_data.action = action
        if action.slots:
            arm_obj.animation_data.action_slot = action.slots[0]
        rig._key_scale(pb, 0.0, rig._VIS_FRAMES)
    return counts


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    import import_meshy_kdf_team as base
    import import_meshy_medic_team as medic
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if CASUALTY in arm.data.bones:
        print(f"[casualty] {bpy.data.filepath} is split already: export only")
    else:
        split_casualty(arm, meshes, medic.CASUALTY_AT, medic.CASUALTY_FIT)
        if "--save" in argv:
            bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath, compress=True)
    # The saved scene holds the bake at its full size; the importer ships it at `TEXTURE_PX`.
    base._prepare_texture(next(m for o in meshes for m in o.data.materials if m))
    base.export_glb_textured(arm, os.path.abspath(argv[argv.index("--glb") + 1]))


if __name__ == "__main__":
    main()
