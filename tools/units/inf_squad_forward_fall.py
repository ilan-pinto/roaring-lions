"""inf_squad_forward_fall.py -- the Rifle Squad dies forward only (GH-2883, part of GH-1572, risk R6; 0 credits, no Meshy).

Blender-only, on the importer's own scene `art/src/units/inf_squad.blend` (the Meshy source is gone; the scene holds the skinned
body, the armature and the clips, as `yahalom_squad.blend` does for `yahalom_forward_fall.py`):

    RL_BLEND_SOURCE_ROOT=$PWD blender -b art/src/units/inf_squad.blend --python tools/units/inf_squad_forward_fall.py -- <out.glb> --shipped <art/meshes/inf_squad.glb> [--save]
    pnpm motion:meshes -- --id=inf_squad --in=<out.glb> --out=art/meshes/inf_squad.glb --base="working tree"   # the Nov-18 motion tooling (docs/agent-notes/mesh-units.md, GH-2800)
    pnpm gait:meshes -- --id=inf_squad
    pnpm kit:meshes -- --teams --id=inf_squad ; pnpm encode:meshes

`fall`/`wreck` are rebuilt on the Sarim capture's forward `fallAlt` (`mocap.CAPTURED["inf_squad"]["death_from"]`) and `fallAlt`/`wreckAlt`
are not built (`drop_alt`). Nothing else changes. `rl_hands` and `rl_skinned` are stamped on the scene from the shipped file, once.
inf_squad is NOT in `ELBOW_FIGURES` and its file already carries `rl_hands`, so no hands pass and no elbow pass. No mathutils.noise.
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

TEAM = "inf_squad"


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
            raise SystemExit("the scene carries no rl_hands: pass --shipped <the shipped inf_squad.glb>")
        d = open(shipped, "rb").read()
        jl = struct.unpack_from("<I", d, 12)[0]
        ex = json.loads(d[20:20 + jl])["scenes"][0]["extras"]
        for k in ("rl_hands", "rl_skinned"):
            sc[k] = ex[k]
        print("stamped rl_hands and rl_skinned from the shipped file")

    rig.export_glb(arm, out, materials=True, jpeg_quality=85)
    print(f"exported {out}")
    if save:
        bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath)
        print(f"saved {bpy.data.filepath}")


main()
