"""yahalom_forward_fall.py -- the Yahalom engineers die forward only (GH-2800, part of GH-1572, risk R6; 0 credits, no Meshy).

Blender-only, on the importer's own scene `art/src/units/yahalom_squad.blend` (the Meshy source is gone; the scene holds the
skinned body, the armature and the clips, as `demo_squad.blend` does for `demo_squad_reel.py`):

    blender -b art/src/units/yahalom_squad.blend --python tools/units/yahalom_forward_fall.py -- <out.glb> --shipped <art/meshes/yahalom_squad.glb> [--save]
    pnpm motion:meshes -- --id=yahalom_squad --base="working tree"   # the file this wrote, with the Nov-18 motion tooling (docs/agent-notes/mesh-units.md, GH-2800)
    pnpm gait:meshes -- --id=yahalom_squad
    blender -b -P tools/units/export_infantry_kit.py -- --team yahalom_squad ; pnpm kit:meshes -- --teams ; pnpm encode:meshes

What it does: `fall`/`wreck` are rebuilt on the engineer capture's forward fall (`mocap.CAPTURED["yahalom_squad"]["death_from"]`) and
`fallAlt`/`wreckAlt` are removed (`drop_alt`), so a man always lies on his front and his back gear stays above the ground. Nothing else
changes. `rl_hands`, `rl_gear` and `rl_skinned` are stamped on the scene from the shipped file, once. No mathutils.noise.
"""
import json
import os
import struct
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))
import inf_kit_parts as kp  # noqa: E402
import mocap  # noqa: E402
import rig  # noqa: E402

TEAM = "yahalom_squad"


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = argv[0]
    shipped = argv[argv.index("--shipped") + 1] if "--shipped" in argv else None
    save = "--save" in argv
    arm = [o for o in bpy.data.objects if o.type == "ARMATURE"][0]
    kp.use_team(TEAM)

    for nm in ("fall", "wreck", "fallAlt", "wreckAlt"):
        a = bpy.data.actions.get(nm)
        if a:
            bpy.data.actions.remove(a)
    built = mocap.build_deaths(arm, TEAM, mocap._doc(mocap.CAPTURED[TEAM]["source"])["clips"])
    assert built == {"fall", "wreck"}, built
    print(f"deaths rebuilt on the forward fall: {sorted(built)}")

    sc = bpy.context.scene
    if "rl_hands" not in sc.keys():
        if not shipped:
            raise SystemExit("the scene carries no rl_hands: pass --shipped <the shipped yahalom_squad.glb>")
        d = open(shipped, "rb").read()
        jl = struct.unpack_from("<I", d, 12)[0]
        ex = json.loads(d[20:20 + jl])["scenes"][0]["extras"]
        for k in ("rl_hands", "rl_gear", "rl_skinned"):
            sc[k] = ex[k]
        print("stamped rl_hands, rl_gear and rl_skinned from the shipped file")

    rig.export_glb(arm, out, materials=True, jpeg_quality=85)
    print(f"exported {out}")
    if save:
        bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath)
        print(f"saved {bpy.data.filepath}")


main()
