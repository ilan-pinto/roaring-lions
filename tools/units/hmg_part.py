"""The Heavy MG Team's gun, tripod and ammunition box (GH-2802): a DShKM-pattern 12.7 mm built in code, 0 Meshy credits,
this team's alone.

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
        --python-exit-code 1 --python tools/units/hmg_part.py

Writes, under `art/parts/hmg_team/`:

  dshk.jpg       the 1024 x 1024 base-colour tile both files embed (`hmg_part_tile.py`, run here with the system
                 python3, which has numpy and Pillow).
  dshk.glb       the gun: one mesh a piece and role (`<piece>__<role>`), no skin, no animation, no node transform.
  tripod.glb     the tripod spread and folded, and the spare box.
  dshk.blend,    the sources the two GLBs are exported from.
  tripod.blend
  points.json    the plan's points (section 5.2), glTF metres: +X muzzle, +Y up, +Z the gun's right.

The geometry and every size are in `hmg_part_geo.py`. Gate: `tools/src/hmg_part.test.ts`.
"""
import json
import os
import shutil
import subprocess
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import hmg_part_geo as geo  # noqa: E402

OUT = os.path.join(REPO, "art", "parts", "hmg_team")
TILE = os.path.join(OUT, "dshk.jpg")
PX_PER_M = 300.0       # texel density of a face, until it is too big for its region
INSET = 8              # pixels kept clear inside a region, so no face samples a neighbour's colour


def log(msg):
    print(f"[hmg_part] {msg}", flush=True)


def paint_tile():
    python = shutil.which("python3")
    if not python:
        raise SystemExit("python3 is not on PATH: the tile needs numpy and Pillow")
    subprocess.run([python, "-B", os.path.join(HERE, "hmg_part_tile.py")], check=True)


def _fraction(index, salt):
    return ((index * 2654435761 + salt * 40503) % 4294967296) / 4294967296.0


def piece_uvs(tris, regions=geo.REGIONS, size=(geo.TILE_PX, geo.TILE_PX)):
    """Blender UVs of every triangle. Triangles of one material in one plane share a flat projection, so a face made
    of two triangles has no seam; each such group lands wholly inside its material's region. `regions` and `size` are
    the tile's layout: the Observer Team's part (GH-2803) passes its own."""
    groups = {}
    for index, tri in enumerate(tris):
        a, b, c, mat = tri[0], tri[1], tri[2], tri[3]
        u = [b[k] - a[k] for k in range(3)]
        v = [c[k] - a[k] for k in range(3)]
        n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
        length = sum(x * x for x in n) ** 0.5
        n = [x / length for x in n]
        key = (mat, tuple(round(x, 3) + 0.0 for x in n), round(sum(n[k] * a[k] for k in range(3)), 4) + 0.0)
        groups.setdefault(key, []).append(index)
    out = [None] * len(tris)
    for number, ((mat, n, _), members) in enumerate(groups.items()):
        drop = max(range(3), key=lambda k: abs(n[k]))
        i, j = [k for k in range(3) if k != drop]
        flat = [(p[i], p[j]) for m in members for p in tris[m][:3]]
        lo = (min(p[0] for p in flat), min(p[1] for p in flat))
        ext = (max(p[0] for p in flat) - lo[0], max(p[1] for p in flat) - lo[1])
        x0, y0, x1, y1 = regions[mat]
        w, h = x1 - x0 - 2 * INSET, y1 - y0 - 2 * INSET
        s = min(PX_PER_M, w / max(ext[0], 1e-6), h / max(ext[1], 1e-6))
        ox = x0 + INSET + _fraction(number, 1) * max(0.0, w - ext[0] * s)
        oy = y0 + INSET + _fraction(number, 2) * max(0.0, h - ext[1] * s)
        for m in members:
            out[m] = [((ox + (p[i] - lo[0]) * s) / size[0], 1.0 - (oy + (p[j] - lo[1]) * s) / size[1])
                      for p in tris[m][:3]]
    return out


def material():
    with open(TILE, "rb") as fh:
        raw = fh.read()
    # never `images.load`: that leaves this machine's full path in the .blend's string buffer, past the terminator
    img = bpy.data.images.new("dshk", geo.TILE_PX, geo.TILE_PX)
    img.pack(data=raw, data_len=len(raw))
    img.source = "FILE"
    img.file_format = "JPEG"
    img.filepath_raw = "//dshk.jpg"
    if tuple(img.size) != (geo.TILE_PX, geo.TILE_PX):
        raise SystemExit(f"the packed tile reads {tuple(img.size)}")
    mat = bpy.data.materials.new("hmg_tile")
    mat.use_nodes = True
    tree = mat.node_tree
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = img
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def add_piece(name, tris, mat, uvs=None):
    index, verts, faces = {}, [], []
    for tri in tris:
        face = []
        for p in tri[:3]:
            key = tuple(round(x, 6) for x in p)
            # only a smooth surface shares its corners: two flat boxes that touch would otherwise become one face twice
            at = index.get(key) if tri[4] else None
            if at is None:
                at = len(verts)
                verts.append(key)
                if tri[4]:
                    index[key] = at
            face.append(at)
        faces.append(face)
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    if len(me.polygons) != len(tris):
        raise SystemExit(f"{name}: {len(me.polygons)} faces from {len(tris)} triangles")
    layer = me.uv_layers.new(name="UVMap")
    for poly, tri, corners in zip(me.polygons, tris, uvs if uvs is not None else piece_uvs(tris)):
        poly.use_smooth = tri[4]
        for loop, uv in zip(poly.loop_indices, corners):
            layer.data[loop].uv = uv
    me.materials.append(mat)
    me.update()
    if me.validate(verbose=False):
        raise SystemExit(f"{name}: Blender had to repair the mesh (duplicate or degenerate faces)")
    ob = bpy.data.objects.new(name, me)
    ob["rl_role"] = name.split("__")[1]
    bpy.context.scene.collection.objects.link(ob)
    return ob


def write(stem, pieces):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat = material()
    for name, tris in pieces.items():
        add_piece(name, tris, mat)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, f"{stem}.blend"), compress=True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT, f"{stem}.glb"), export_format="GLB", use_selection=False,
        export_extras=True, export_yup=True, export_apply=True, export_image_format="AUTO",
        export_animations=False, export_skins=False, export_materials="EXPORT",
    )
    log(f"wrote {stem}.glb and {stem}.blend: " + ", ".join(f"{n} {len(t)}" for n, t in pieces.items()))


def gl(p):
    return [round(p[0], 4) + 0.0, round(p[2], 4) + 0.0, round(-p[1], 4) + 0.0]


def points():
    half = geo.GRIP_HALF_SPAN
    return {
        "frame": "glTF metres, +X the muzzle, +Y up, +Z the gun's right",
        "gun": {
            "about": "the gun's own frame: the origin is the foot of the cradle's pin",
            "socket": gl((0, 0, 0)), "trunnion": gl((0, 0, geo.TRUNNION_Z)),
            "muzzle": gl((geo.MUZZLE_X, 0, geo.BORE_Z)), "rear": gl((geo.REAR_X, 0, geo.BORE_Z)),
            "grip_l": gl((geo.GRIP_X, half, geo.BORE_Z)), "grip_r": gl((geo.GRIP_X, -half, geo.BORE_Z)),
            "feed": gl(geo.FEED), "barrel_hold": gl(geo.BARREL_HOLD),
            "grip_meshes": {"grip_l": "grip_l__wood", "grip_r": "grip_r__wood"},
        },
        "tripod": {
            "about": "the spread tripod's frame: the origin is the ground under the socket",
            "socket": gl((0, 0, geo.SOCKET_Z)),
            "feet": [gl(geo._bearing(b, geo.FOOT_R, 0.0)) for b in geo.LEG_BEARINGS],
        },
        "folded": {
            "about": "the folded tripod's frame: the head toward -X, the feet toward +X",
            "shoulder": gl((0.30, 0.0, -0.066)),
            "leg_hold": gl((0.55, geo.FOLD_OFFSETS[1][0], geo.FOLD_OFFSETS[1][1])),
        },
        "box": {"about": "the spare box's frame: on the ground, long side along X", "handle": gl((0, 0, geo.BOX_H + 0.015))},
        "belt": {
            "about": "in the spread tripod's frame: where the spare box stands under it, and the belt's two ends",
            "box": gl((geo.BOX_FROM_SOCKET[0], geo.BOX_FROM_SOCKET[1], 0.0)),
            "from": gl(geo.BELT_FROM), "to": gl(geo.BELT_TO), "hold": gl(geo.belt_at(geo.BELT_HOLD_AT)),
        },
    }


def main():
    os.makedirs(OUT, exist_ok=True)
    paint_tile()
    write("dshk", geo.gun_pieces())
    write("tripod", geo.tripod_pieces())
    with open(os.path.join(OUT, "points.json"), "w") as fh:
        json.dump(points(), fh, indent=2)
        fh.write("\n")
    log("wrote points.json")


if __name__ == "__main__":
    main()
