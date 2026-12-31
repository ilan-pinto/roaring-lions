"""Write `olive_tree.json`, the limestone hills' 300-triangle olive (GH-3308), from the highland map's own olive.

    blender -b -P tools/backdrop/make_olive_tree.py -- art/meshes/decor/olive_0.glb tools/backdrop/olive_tree.json

The source is built by code (`tools/terrain/build_olive.py`). It is welded and decimated once, HERE, and the vertex table is
committed: a decimator is Blender's own and may change between versions, a kit build must not. 82% of the triangles go to the crown.
The trunk keeps flat faces, the crown its smooth normals. Roles, not colours: `build_kit.py` gives each a palette swatch.
"""
import json
import sys

TRIS = 300
CROWN_SHARE = 0.82


def main():
    import bpy
    src, out = sys.argv[sys.argv.index("--") + 1:][:2]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src)
    parts = []
    for o in [o for o in bpy.data.objects if o.type == "MESH"]:
        bpy.context.view_layer.objects.active = o
        for x in bpy.data.objects:
            x.select_set(x is o)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.remove_doubles(threshold=0.01)
        bpy.ops.object.mode_set(mode="OBJECT")
        role = "foliage" if "foli" in (o.name + o.data.name).lower() else "trunk"
        have = sum(len(p.vertices) - 2 for p in o.data.polygons)
        want = TRIS * (CROWN_SHARE if role == "foliage" else 1.0 - CROWN_SHARE)
        o.modifiers.new("d", "DECIMATE").ratio = min(1.0, want / have)
        me = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        me.calc_loop_triangles()
        seen, tri = {}, []
        for t in me.loop_triangles:
            for vi in t.vertices:
                c = me.vertices[vi].co
                n = t.normal if role == "trunk" else me.vertices[vi].normal
                key = ((round(c.x, 3), round(c.z, 3), round(-c.y, 3)), (round(n.x, 2), round(n.z, 2), round(-n.y, 2)))
                tri.append(seen.setdefault(key, len(seen)))
        # A thin clump decimates to one sheet seen from both sides: the back face takes corners of its own, because a mesh may not
        # name the same three twice (Blender drops the second on export, and the clump is a hole from behind).
        keys, faces, used = list(seen), [], set()
        for t in (tri[i:i + 3] for i in range(0, len(tri), 3)):
            if tuple(sorted(t)) in used:
                keys += [keys[i] for i in t]
                t = [len(keys) - 3, len(keys) - 2, len(keys) - 1]
            used.add(tuple(sorted(t)))
            faces.append(t)
        parts.append({"role": role, "v": [list(k[0]) for k in keys], "n": [list(k[1]) for k in keys], "tri": faces})
        print("%s: %d -> %d triangles" % (role, have, len(tri) // 3))
    with open(out) as fh:
        note = json.load(fh)["$comment"]
    with open(out, "w") as fh:
        json.dump({"$comment": note, "parts": parts}, fh, separators=(",", ":"))
        fh.write("\n")


if __name__ == "__main__":
    main()
