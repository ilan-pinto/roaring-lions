"""The surrender's arm library (GH-2817): the open hand (`hands.py`), the sleeves and the armhole liner
(`arm_parts.py`), READY TO PLACE: at the figure's own size, on the figure's own atlas UVs.

    blender --background --factory-startup --python tools/units/export_open_arm_lib.py [-- OUT_DIR]

Writes `art/parts/hands/open_arm_lib.glb` and `open_arm_lib.blend`. It does not touch `hands_lib.*`. Written
with `export_yup=False`: the numbers in the file are the part-local numbers. The GLB is the same bytes on every
run; the .blend is Blender's own and is not.

TO USE: add each vertex at `joint origin + R * position`, R being the part's frame in the pose. No scale, no
offset, no UV mapping. By ANATOMICAL side (in the rigs the anatomical RIGHT arm is bone side `_L`):
    inf_upperarm_<figure>_R/_L   frame at the shoulder pivot, +Y to the elbow
    inf_forearm_<figure>_R/_L    frame at the elbow, +Y to the wrist
    inf_hand_<figure>_R/_L       the SAME frame as the forearm: already at the wrist (extras `wrist_m`)
    inf_liner_<figure>_R/_L      the figure's rest axes at the shoulder pivot, on the spine bone
The frames are spelled out in `arm_parts.py`.

The figure's own flat shoulder ball (spine-bound, zero-UV-area, within 0.080 m of the pivot, 72 triangles a
side) is 72 mm in radius and pokes out of the sleeve head: bind those vertices to the OLD upper-arm joint, whose
head is the ball's centre. It then looks the same in every other clip and leaves with the old arm in this one.
"""
import json
import os
import sys

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import arm_parts as A  # noqa: E402
import hands as H  # noqa: E402
import hands_blender as HB  # noqa: E402

REPO = os.path.dirname(os.path.dirname(HERE))
DEFAULT_OUT = os.path.join(REPO, "art", "parts", "hands")

def hand_part(side, figure):
    """The open hand at the figure's size, in the FOREARM's frame, on the figure's glove rectangle."""
    h = H.build("open", side)
    V = h["verts"]
    lo, hi = V.min(axis=0), V.max(axis=0)
    # planar over the hand's own breadth and length, mirrored for the left so both sample alike
    u = (V[:, 0] - lo[0]) / (hi[0] - lo[0])
    if side == "L":
        u = 1.0 - u
    skin = A.SKINS[figure]
    glove = skin["glove"][side] if isinstance(skin["glove"], dict) else skin["glove"]
    (x, y, w, ht), (aw, ah) = glove, skin["atlas"]
    uv = np.stack(((x + 0.5 + u * (w - 1)) / aw, (y + 0.5 + (V[:, 1] - lo[1]) / (hi[1] - lo[1]) * (ht - 1)) / ah), axis=1)
    return dict(h, verts=V * A.scale_of(figure) + (0.0, A.forearm_m(figure), 0.0), uvs=uv)


def parts():
    for figure in sorted(A.SHAPES):
        for side in "RL":
            yield f"inf_hand_{figure}_{side}", hand_part(side, figure)
            for kind in ("upperarm", "forearm", "liner"):
                yield f"inf_{kind}_{figure}_{side}", A.part(kind, side, figure)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out_dir = argv[0] if argv else DEFAULT_OUT
    os.makedirs(out_dir, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    tris = {}
    for name, part in parts():
        ob = HB.to_object(part, name)
        tris[name] = len(ob.data.polygons)
        if tris[name] != len(part["tris"]):
            raise SystemExit(f"[open_arm] {name}: {tris[name]} triangles in Blender, {len(part['tris'])} built")
    figures = {}
    for figure in sorted(A.SHAPES):
        for side in "RL":
            arm = sum(tris[f"inf_{k}_{figure}_{side}"] for k in ("upperarm", "forearm", "hand", "liner"))
            if arm > A.ARM_CAP:
                raise SystemExit(f"[open_arm] {figure} arm {side}: {arm} triangles, the cap is {A.ARM_CAP}")
        figures[figure] = {"stature_m": A.SHAPES[figure]["stature"], "upper_m": A.upper_m(figure), "forearm_m": A.forearm_m(figure),
                           "wrist_m": [0.0, A.forearm_m(figure), 0.0], "elbow_radius_m": A.SHAPES[figure]["elbow_r"],
                           "skin": A.SKINS[figure]}
    lib = {"version": 2, "scaled": True, "anatomical_to_bone": {"R": "_L", "L": "_R"}, "triangles": tris, "figures": figures}
    bpy.context.scene["rl_open_arm_lib"] = json.dumps(lib, sort_keys=True)
    blend = os.path.join(out_dir, "open_arm_lib.blend")
    bpy.context.preferences.filepaths.save_version = 0        # no .blend1 beside the source
    bpy.ops.wm.save_as_mainfile(filepath=blend, compress=True)
    bpy.ops.object.select_all(action="SELECT")
    glb = os.path.join(out_dir, "open_arm_lib.glb")
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_selection=True, export_yup=False, export_materials="NONE",
                              export_extras=True, export_animations=False, export_skins=False)
    print(f"[open_arm] wrote {glb} ({os.path.getsize(glb)} bytes) and {blend}; triangles {tris}")


if __name__ == "__main__":
    main()
