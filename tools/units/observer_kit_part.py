"""The Observer Team's kit (GH-2803): 7x50 binoculars and their neck strap, a 305 x 180 x 410 mm radio set with its
harness, handset and fittings, and a 1.20 m whip. Built in code, 0 Meshy credits, this team's alone.

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
        --python-exit-code 1 --python tools/units/observer_kit_part.py

Writes, under `art/parts/observer_team/`:

  kit.jpg            the 512 x 1024 base-colour tile both files embed (`observer_kit_part_tile.py`).
  binoculars.glb     `binos__charge` in its own frame, `strap__charge` in the observer's.
  radio.glb          the set, harness, handset, fittings and whip in the radio man's frame.
  *.blend            the sources the two GLBs are exported from.
  points.json        glTF metres: +X forward, +Y up, +Z anatomical right.

`-- --out=<dir> --whip-thicken=4.4` writes a copy with a 70 mm whip for the comparison picture, never for the game.
The geometry and every size are in `observer_kit_part_geo.py`. Gate: `tools/src/observer_part.test.ts`.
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
import hmg_part as shared  # noqa: E402  (its flat-projection UVs and mesh writer, with this tile's layout)
import observer_kit_part_geo as geo  # noqa: E402

OUT = os.path.join(REPO, "art", "parts", "observer_team")


def log(msg):
    print(f"[observer_kit_part] {msg}", flush=True)


def material(tile):
    with open(tile, "rb") as fh:
        raw = fh.read()
    # never `images.load`: that leaves this machine's full path in the .blend's string buffer
    img = bpy.data.images.new("kit", geo.TILE_W, geo.TILE_H)
    img.pack(data=raw, data_len=len(raw))
    img.source = "FILE"
    img.file_format = "JPEG"
    img.filepath_raw = "//kit.jpg"
    if tuple(img.size) != (geo.TILE_W, geo.TILE_H):
        raise SystemExit(f"the packed tile reads {tuple(img.size)}")
    mat = bpy.data.materials.new("observer_tile")
    mat.use_nodes = True
    tree = mat.node_tree
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = img
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def write(out, stem, pieces):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat = material(os.path.join(out, "kit.jpg"))
    for name, tris in pieces.items():
        shared.add_piece(name, tris, mat, shared.piece_uvs(tris, geo.REGIONS, (geo.TILE_W, geo.TILE_H)))
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, f"{stem}.blend"), compress=True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(out, f"{stem}.glb"), export_format="GLB", use_selection=False,
        export_extras=True, export_yup=True, export_apply=True, export_image_format="AUTO",
        export_animations=False, export_skins=False, export_materials="EXPORT",
    )
    log(f"wrote {stem}.glb and {stem}.blend: " + ", ".join(f"{n} {len(t)}" for n, t in pieces.items()))


def points():
    gl = shared.gl
    barrels = []
    for side in (1, -1):
        corners = sorted({tuple(round(x, 6) for x in p) for tri in geo.barrel(side) for p in tri[:3]})
        barrels.append({"from": gl((0.0, side * geo.BARREL_Y, 0.0)), "to": gl((geo.BINO_L, side * geo.BARREL_Y, 0.0)),
                        "points": [gl(p) for p in corners]})
    return {
        "frame": "glTF metres, +X forward, +Y up, +Z anatomical right",
        "binoculars": {"about": "their own frame: the origin between the eyepieces",
                       "eyepieces": [b["from"] for b in barrels], "barrels": barrels},
        "strap": {"about": "the observer's frame: where the loop lies at the back of his neck",
                  "collar": gl((geo.STRAP_PATH[0][0], geo.NECK_Y, geo.STRAP_PATH[0][2]))},
        "radio": {"about": "the radio man's frame: the set's face against his back, the whip's foot and tip",
                  "backPlaneX": geo.SET_FRONT, "socket": gl(geo.SOCKET), "tip": gl(geo.whip_at(geo.WHIP_L))},
    }


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = dict(a.lstrip("-").split("=", 1) for a in argv)
    out = os.path.abspath(opts.get("out", OUT))
    thicken = float(opts.get("whip-thicken", 1.0))
    if thicken != 1.0 and out == OUT:
        raise SystemExit("a thickened whip is for a picture: give --out outside art/parts")
    os.makedirs(out, exist_ok=True)
    python = shutil.which("python3")
    if not python:
        raise SystemExit("python3 is not on PATH: the tile needs numpy and Pillow")
    subprocess.run([python, "-B", os.path.join(HERE, "observer_kit_part_tile.py")], check=True)
    if out != OUT:
        shutil.copy(os.path.join(OUT, "kit.jpg"), os.path.join(out, "kit.jpg"))
    write(out, "binoculars", geo.binocular_pieces())
    write(out, "radio", geo.radio_pieces(thicken))
    with open(os.path.join(out, "points.json"), "w") as fh:
        json.dump(points(), fh, indent=2)
        fh.write("\n")
    log("wrote points.json")


if __name__ == "__main__":
    main()
