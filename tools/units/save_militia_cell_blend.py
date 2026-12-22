"""The tracked Blender source of militia_cell (GH-2799): the finished art GLB opened in Blender and saved beside the other team
sources, so the file has a `.blend` to open (today's body came from `art/meshy/militia-cell-*-01a0f30b` through
`import_meshy_crew_team.py`, which saved none).

    blender -b -P tools/units/save_militia_cell_blend.py

What it is. A session of `art/meshes/militia_cell.glb`: the rig, the five role meshes and the rifle's `sling`, the 10 clips as
actions, the 2048 x 1024 atlas packed in. What it is not: the generator. The sling, and the recoloured dust-brown carrier with its painted pockets and strap, come from
`tools/units/militia_cell_gear.py`, which builds them from the pre-motion file in git (`13f667ff`); this .blend is for looking at,
and for the next artist to start from.
"""
import os

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
GLB = os.path.join(REPO, "art", "meshes", "militia_cell.glb")
OUT = os.path.join(REPO, "art", "src", "units", "militia_cell.blend")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=GLB, import_scene_extras=True)
    for img in bpy.data.images:
        if img.source == "FILE" or img.packed_file is None:
            try:
                img.pack()
            except RuntimeError:
                pass
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=OUT, compress=True)
    print(f"[save_militia_cell_blend] {OUT} ({os.path.getsize(OUT)} bytes)")


main()
