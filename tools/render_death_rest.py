"""How the dead lie, photographed the way the game shows them (GH-2961).

    blender -b -P tools/render_death_rest.py -- --glb <file.glb> --out <dir> --name <tag> \\
        --shots wreck:0:close,fall:0.85:strip [--facing 0] [--kit]

One Blender run, many frames. Each shot is `<clip>:<seconds>:<close|strip>`:
  close  226.3 px a metre, 3 times the game at zoom 2.5 on a 2x screen (the sheet scales it down to zoom 1 and 2.5);
  strip   75.4 px a metre, zoom 2.5 on a 2x screen.
The scale is the game's (64 px a tile diagonal, 3 m a tile, so 15.08 CSS px a metre at zoom 1), the camera its dimetric one
and the sun its own `SUN_DIRECTION` (from the left of the screen). A flat ground plane at y = 0 takes the shadows: a man or a
rifle off the ground shows a gap. The kit parts are hidden (the squad as it starts) unless `--kit`.
"""
import math
import os
import sys

import bpy
from mathutils import Euler, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "units"))
from render_rig import DIMETRIC_ELEVATION, build_rig, wipe_scene  # noqa: E402
import render_mesh_gate as gate  # noqa: E402
import render_team  # noqa: E402

PX_PER_M_Z1 = 64 / math.sqrt(2) / 3.0
SCALE = {"close": PX_PER_M_Z1 * 2.5 * 2 * 3, "strip": PX_PER_M_Z1 * 2.5 * 2}
GROUND = "#C29455"  # ramps.dust[2]


def lin(h):
    return [((c / 12.92) if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4) for c in (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))]


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    opt = {argv[i][2:]: argv[i + 1] for i in range(len(argv) - 1) if argv[i].startswith("--") and not argv[i + 1].startswith("--")}
    kit = "--kit" in argv
    # `--box=x,y,w,h` in metres, on the ground, in the unit's own frame: the same framing for before and after.
    x, y, w, h = (float(v) for v in opt.get("box", "0,0,6,4.5").split(","))
    wipe_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(opt["glb"]), import_scene_extras=True)
    gate.cull_unroled_meshes()
    if not kit:
        for o in [o for o in bpy.context.scene.objects if o.type == "MESH" and o.name.startswith("kit_")]:
            bpy.data.objects.remove(o, do_unlink=True)
    arms = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    if len(arms) != 1:
        raise SystemExit(f"{opt['glb']}: {len(arms)} armatures")
    arm = arms[0]
    turn = math.radians(float(opt.get("facing", "0")))
    pivot = bpy.data.objects.new("TURN", None)
    bpy.context.collection.objects.link(pivot)
    for o in [o for o in bpy.context.scene.objects if o.parent is None and o is not pivot]:
        o.parent = pivot
    pivot.rotation_euler = Euler((0, 0, turn))

    cam = build_rig(64)
    sc = bpy.context.scene
    sc.cycles.samples = int(opt.get("samples", "32"))
    sc.render.film_transparent = False
    for o in [o for o in sc.objects if o.type == "LIGHT"]:
        bpy.data.objects.remove(o, do_unlink=True)
    sun = bpy.data.objects.new("SUN", bpy.data.lights.new("SUN", "SUN"))
    sun.data.energy = 3.0
    sun.data.angle = math.radians(1.5)
    sun.rotation_euler = Vector((-0.406, 0.406, 0.819)).to_track_quat("Z", "Y").to_euler()
    bpy.context.collection.objects.link(sun)
    bg = sc.world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = render_team.AMBIENT_COLOR
    bg.inputs[1].default_value = render_team.AMBIENT
    bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, 0))
    mat = bpy.data.materials.new("GROUND")
    mat.use_nodes = True
    b = mat.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*lin(GROUND), 1)
    b.inputs["Roughness"].default_value = 1.0
    bpy.context.object.data.materials.append(mat)

    az = math.radians(225.0)
    c = Euler((0, 0, turn)).to_matrix() @ Vector((x, y, 0.15))
    cam.location = c + 40 * Vector((math.cos(DIMETRIC_ELEVATION) * math.cos(az), math.cos(DIMETRIC_ELEVATION) * math.sin(az), math.sin(DIMETRIC_ELEVATION)))
    cam.rotation_euler = (math.pi / 2 - DIMETRIC_ELEVATION, 0.0, az + math.pi / 2)
    cam.data.clip_end = 200
    cam.data.ortho_scale = max(w, h)
    if arm.animation_data is None:
        arm.animation_data_create()
    os.makedirs(opt["out"], exist_ok=True)
    fps = sc.render.fps / sc.render.fps_base
    for shot in opt["shots"].split(","):
        clip, at, kind = shot.split(":")
        action = bpy.data.actions.get(clip)
        if action is None:
            raise SystemExit(f"{opt['glb']}: no clip {clip}; have {[a.name for a in bpy.data.actions]}")
        arm.animation_data.action = action
        arm.animation_data.action_slot = action.slots[0] if action.slots else None
        f = action.frame_range[0] + float(at) * fps
        sc.frame_set(int(f), subframe=f - int(f))
        sc.render.resolution_x = round(w * SCALE[kind])
        sc.render.resolution_y = round(h * SCALE[kind])
        sc.render.filepath = os.path.join(os.path.abspath(opt["out"]), f"{opt['name']}-{clip}-{at}-{kind}.png")
        bpy.ops.render.render(write_still=True)
        print("rendered", sc.render.filepath)


if __name__ == "__main__":
    main()
