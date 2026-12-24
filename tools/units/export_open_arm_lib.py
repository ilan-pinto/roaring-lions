"""The surrender's arm library (GH-2817): the open hand (`hands.py`), the sleeves and the shoulder cap
(`arm_parts.py`), each in its own frame, UNSKINNED, on PATCH-LOCAL UVs.

    blender --background --factory-startup --python tools/units/export_open_arm_lib.py [-- OUT_DIR]

Writes `art/parts/hands/open_arm_lib.glb` and `open_arm_lib.blend`. It does not touch `hands_lib.*`. Written
with `export_yup=False`: the numbers in the file are the part-local numbers. The GLB is the same bytes on every
run; the .blend is Blender's own and is not.

Parts, by ANATOMICAL side (in the rigs the anatomical RIGHT arm is bone side `_L`, as in `hands-pass.ts`):
    inf_open_R/_L                  the open gloved hand, wrist crease at the origin
    inf_upperarm_R/_L              shoulder pivot at the origin, elbow at +Y
    inf_forearm_R/_L               elbow at the origin, wrist at +Y; the hand goes at (0, forearm_m, 0)
    inf_cap_<figure>_R/_L          the shoulder cap, figure rest axes, origin at the shoulder pivot (spine bone)

Scene extras `rl_open_arm_lib` (JSON): the lengths, and per team the atlas rectangles. UV is patch-local:
    atlas u = (x + 0.5 + u * (w - 1)) / W,  atlas v = (y + 0.5 + (down ? 1 - v : v) * (h - 1)) / H
Patch keys `L` / `R` are BONE sides, as in `HANDS_TEAMS.sleevePatch`.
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

#: Solid, single-cloth rectangles (x, y, width, height) of each team's own baked atlas. Another team adds a row
#: (and its own cap, in `arm_parts.CAPS`).
PATCHES = {
    "sarim_rifles": {
        "atlas": [2048, 1024],
        "sleevePatch": {"L": {"rect": [211, 532, 18, 36], "down": False}, "R": {"rect": [787, 507, 39, 26], "down": False}},
        "glovePatch": {"L": {"rect": [176, 204, 19, 28], "down": False}, "R": {"rect": [176, 204, 19, 28], "down": False}},
    },
}


def hand_part(side):
    h = H.build("open", side)
    V = h["verts"]
    lo, hi = V.min(axis=0), V.max(axis=0)
    # planar over the hand's own breadth and length, mirrored for the left so both sample alike
    u = (V[:, 0] - lo[0]) / (hi[0] - lo[0])
    uv = np.stack((1.0 - u if side == "L" else u, (V[:, 1] - lo[1]) / (hi[1] - lo[1])), axis=1)
    return dict(h, uvs=uv)


def parts():
    for side in "RL":
        yield f"inf_open_{side}", hand_part(side)
    for kind in ("upperarm", "forearm"):
        for side in "RL":
            yield f"inf_{kind}_{side}", A.part(kind, side)
    for figure in sorted(A.CAPS):
        for side in "RL":
            yield f"inf_cap_{figure}_{side}", A.part("cap", side, figure)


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
    for figure in sorted(A.CAPS):
        for side in "RL":
            arm = sum(tris[n] for n in (f"inf_upperarm_{side}", f"inf_forearm_{side}", f"inf_open_{side}", f"inf_cap_{figure}_{side}"))
            if arm > A.ARM_CAP:
                raise SystemExit(f"[open_arm] {figure} arm {side}: {arm} triangles, the cap is {A.ARM_CAP}")
    lib = {"version": 1, "ref_stature_m": H.REF_STATURE, "upper_m": A.UPPER_M, "forearm_m": A.FOREARM_M, "elbow_radius_m": list(A.ELBOW_R),
           "anatomical_to_bone": {"R": "_L", "L": "_R"}, "stature_m": A.STATURE, "triangles": tris, "patches": PATCHES}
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
