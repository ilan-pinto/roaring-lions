"""The tracked Blender source of hmg_team (GH-2802): the finished art GLB opened in Blender and saved beside the other
team sources, so the file has a `.blend` to open.

    blender -b -P tools/units/save_hmg_team_blend.py

What it is. A session of `art/meshes/hmg_team.glb`: the rig, the role meshes, the clips as actions, the 3072 x 1024
atlas packed in. What it is not: the generator. The team comes from `tools/units/hmg_team_build.py` (the militia's two
men and the part in `art/parts/hmg_team/`), then `pnpm motion:meshes` and `pnpm gait:meshes`; the gun's own source is
`art/parts/hmg_team/dshk.blend`.
"""
import os

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
GLB = os.path.join(REPO, "art", "meshes", "hmg_team.glb")
OUT = os.path.join(REPO, "art", "src", "units", "hmg_team.blend")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=GLB, import_scene_extras=True)
    for img in bpy.data.images:
        if img.source == "FILE" or img.packed_file is None:
            try:
                img.pack()
            except RuntimeError:
                pass
        img.filepath_raw = ""  # no machine path in the tracked file
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=OUT, compress=True)
    print(f"[save_hmg_team_blend] {OUT} ({os.path.getsize(OUT)} bytes)")


main()
