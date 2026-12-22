"""demo_squad_reel.py -- the Combat Engineers' firing-cable reel and the forward fall (GH-2694, numbers sheet GH-2659).

Blender-only, and it runs on the importer's own scene, `art/src/units/demo_squad.blend` (the Meshy source is gone and
re-generating is ruled out; the scene holds the skinned body, the armature and the clips, and `rig.export_glb` on it
reproduces the shipped pre-motion bytes to 0.000 mm at the tooling that wrote them):

    blender -b art/src/units/demo_squad.blend --python tools/units/demo_squad_reel.py -- <out.glb> [--shipped <art/meshes/demo_squad.glb>] [--save]
    pnpm motion:meshes -- --id=demo_squad --in-place --base=<label>    # the file this wrote
    pnpm gait:meshes -- --id=demo_squad
    python3 tools/units/export_infantry_kit.py ...; pnpm kit:meshes -- --teams; pnpm encode:meshes

What it does, in order (the lead's ruling of 20 Dec 2026, Plan B, 0 credits, no Meshy):
  1. G1, the forward fall: `fall` and `wreck` are rebuilt on the Yahalom engineer capture's `fallAlt` (`mocap.CAPTURED`'s
     `death_from`), the same Meshy body, so no back gear is under the ground at rest (the sheet, section 6).
  2. The reel (only on the importer's scene; a scene this script saved already has it and is exported as it is): the `metal` mesh (the 0.52 m octagon on edge, 40 triangles, no material, role `metal`) becomes `webbing`
     (role `webbing`, rigid weight 1 on `demo_b_spine`, the body's own material, every face pinned to one of the team's
     existing texels): a real CTS 100/200 m firing-cable reel at 1.00x, worn FLAT (axis fore-aft), 284 triangles.
  3. `rl_hands` and `rl_skinned` are stamped on the scene from the shipped file (the importer's `_stamp_extras` output;
     nothing later touches them), so the blend is the whole source from now on.

Real sizes (CTS Firing Cable Reel datasheet, 100/200 m: A 300, B 130, C 125, T 175 mm [sheet, section 2]):
  flange 0.300 across, 3 mm thick, rolled 1.5 mm rim; drum 0.130, the wound cable stands to 0.270; 0.125 between the
  flanges; the U frame 0.175 deep, tube 20 mm, its top bar the handle, no stand feet; two 25 mm straps to the belt.
Triangles: 2 x 110 (cap 14, bevel 32, rim 32, inner annulus 32) + cable 32 + three square tubes 24 + straps 8 = 284.
(The sheet's "three 6-sided tubes: 24" does not add: 6-sided is 36. Square 20 mm tubes make its 24 and its 284.)
Mount (demo_a; the tech-artist's two reviews of the shipped kit, 20 Dec): centre 1.26 m up and 0.200 m across (67 mm to his left of
the spine line, whose joint is z 0.133), tilted 7.5 degrees top-back, which is the slope of his back from the belt (x 0.109 at 1.00 m) to
the shoulder blades (x 0.028 at 1.35 m). The disc spans y 1.11-1.41 and z 0.05-0.35, all on the carrier. The frame's front face stands
13 mm off the carrier's rear surface x at the centre; nearest points, bind pose and every clip: carrier 11.1 mm, radio pouch 11.0, arm 12.2
(`fall`), yoke 47.9. The handle's top is at 1.44 m, level with the yoke, so the two 25 mm straps run from the handle's front end forward over
the yoke to its top front (x 0.10, y 1.45), where they show from above. No mathutils.noise.
"""
import json
import math
import os
import struct
import subprocess
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))
import inf_kit_parts as kp  # noqa: E402
import inf_kit_geo as geo  # noqa: E402
import mocap  # noqa: E402
import rig  # noqa: E402

TEAM = "demo_squad"
MAN = "demo_a"

# ---- real sizes, metres -------------------------------------------------------------------------------------------
FLANGE_R = 0.150                # 0.300 flange (CTS A)
DRUM_R = 0.135                  # the wound cable stands to 0.270 (the sheet, section 3)
BETWEEN_HALF = 0.0625           # 0.125 between the flanges (CTS C)
FLANGE_T = 0.003                # 3 mm each
RIM_BEVEL = 0.0015              # the rolled rim: 1.5 mm of the flange's thickness, 4 mm of its radius
RIM_BEVEL_R = 0.004
FRAME_HALF = 0.0875             # 0.175 deep (CTS T)
TUBE = 0.020                    # 20 mm tube, square section here
STRAP_W = 0.025                 # 25 mm webbing
HANDLE_OVER = 0.030             # the handle stands 30 mm over the flange (the sheet, section 3)
SIDES = 16
CENTRE = (-0.0740, 1.260, 0.200)    # glTF metres: x fore-aft (front +), y up, z his left; the frame's front face at x 0.013 on the centre line
TILT_DEG = 7.5                  # top-back, about the reel's own left axis, through the drum's centre
STRAP_Z = 0.030                 # the two straps at the centre line +/- this
STRAP_GAP = 0.002               # a strap stands this far off the back (a ribbon: two faces)
YOKE_EDGE = (0.100, 1.452)      # (x, y) where the straps end: over the yoke, at its top front (the yoke runs y 1.385-1.448, x 0.046-0.101)

# texel names of this team's pinned set (`inf_kit_parts.TEAMS["demo_squad"].texels`)
T_FLANGE = "olive"              # olive.2
T_RIM = "olive_dark"            # olive.3
T_CABLE = "glass"               # shadow.0, the CTS black/brown cable: ONE dark tone (the lead, 21 Dec)
T_FRAME = "glass"               # shadow.0
T_STRAP = "olive_dark"          # olive.3


def log(msg):
    print(f"[demo_squad_reel] {msg}", flush=True)


def ring(x, r, phase=0.0):
    return [(x, r * math.cos(phase + 2 * math.pi * i / SIDES), r * math.sin(phase + 2 * math.pi * i / SIDES)) for i in range(SIDES)]


def newell(pts):
    n = np.zeros(3)
    for i in range(len(pts)):
        a, b = np.array(pts[i]), np.array(pts[(i + 1) % len(pts)])
        n += np.array([(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])])
    return n


def out_face(pc, pts, tex, outward):
    """A face wound so its normal points along `outward` (a vector in the reel's own frame)."""
    if float(np.dot(newell(pts), outward)) < 0:
        pts = pts[::-1]
    return pc.face(pts, tex, hint=2)


def build_reel_piece(M):
    """The reel in its own frame (x fore-aft, y up, z across; origin the centre of the drum), as a Piece placed by M."""
    pc = geo.Piece(frame=M)
    n_faces = {}
    for s in (-1, 1):                                  # s = -1 the rear flange (faces behind), +1 the front one
        x_in = s * BETWEEN_HALF                        # the inner face (towards the cable)
        x_out = s * (BETWEEN_HALF + FLANGE_T)          # the outer face
        x_bev = s * (BETWEEN_HALF + RIM_BEVEL)         # where the rolled rim meets the rim band
        r_cap = FLANGE_R - RIM_BEVEL_R
        # outer face cap: one 16-gon (14 triangles), olive.2
        out_face(pc, ring(x_out, r_cap), T_FLANGE, (s, 0, 0))
        # rolled-rim bevel: cap edge -> rim at the bevel plane, olive.3 (32)
        a, b = ring(x_out, r_cap), ring(x_bev, FLANGE_R)
        for i in range(SIDES):
            j = (i + 1) % SIDES
            out_face(pc, [a[i], a[j], b[j], b[i]], T_RIM, _radial(a[i], a[j], s))
        # rim band: cylinder R from the bevel plane to the inner face, olive.3 (32)
        c = ring(x_in, FLANGE_R)
        for i in range(SIDES):
            j = (i + 1) % SIDES
            out_face(pc, [b[i], b[j], c[j], c[i]], T_RIM, _radial(b[i], b[j], 0))
        # inner face: the annulus down to the cable, olive.2 (32), facing the cable (-s)
        d = ring(x_in, DRUM_R)
        for i in range(SIDES):
            j = (i + 1) % SIDES
            out_face(pc, [c[i], c[j], d[j], d[i]], T_FLANGE, (-s, 0, 0))
    # the cable stack: 16 facets, all shadow.0 (32 triangles)
    lo, hi = ring(-BETWEEN_HALF, DRUM_R), ring(BETWEEN_HALF, DRUM_R)
    for i in range(SIDES):
        j = (i + 1) % SIDES
        out_face(pc, [lo[i], lo[j], hi[j], hi[i]], T_CABLE, _radial(lo[i], lo[j], 0))
    # the U frame: two uprights outside the flanges, the handle bar over the top (three square tubes, 24)
    top = FLANGE_R + HANDLE_OVER                    # the handle's top face
    for s in (-1, 1):
        xc = s * (FRAME_HALF - TUBE / 2)
        _tube(pc, (xc, -TUBE / 2, 0.0), (xc, top - TUBE, 0.0), 1, T_FRAME)           # upright, along y
    _tube(pc, (-(FRAME_HALF - TUBE / 2), top - TUBE / 2, 0.0), (FRAME_HALF - TUBE / 2, top - TUBE / 2, 0.0), 0, T_FRAME)  # handle, along x
    # two 25 mm straps, the handle's front end forward over the yoke to its top front: each a flat ribbon (width along z) lying on the back,
    # two quads back to back (4 triangles). Their ends are computed in world space and brought into the reel's own frame.
    th = math.radians(TILT_DEG)
    def to_local(wx, wy):
        dx, dy = wx - CENTRE[0], wy - CENTRE[1]
        return (dx * math.cos(th) + dy * math.sin(th), -dx * math.sin(th) + dy * math.cos(th))     # Rot(-theta)
    x0 = FRAME_HALF - TUBE / 2
    a = (x0, top - 0.001)
    b = to_local(*YOKE_EDGE)
    d = np.array([b[0] - a[0], b[1] - a[1]]); d = d / np.linalg.norm(d)
    nrm = np.array([-d[1], d[0]])                                  # in the x-y plane, towards the back (-x side) when d points up-forward
    if nrm[0] > 0:
        nrm = -nrm
    for zc in (-STRAP_Z, STRAP_Z):
        for side in (-1, 1):
            o = nrm * STRAP_GAP * side
            q = [(a[0] + o[0], a[1] + o[1], zc - STRAP_W / 2), (a[0] + o[0], a[1] + o[1], zc + STRAP_W / 2),
                 (b[0] + o[0], b[1] + o[1], zc + STRAP_W / 2), (b[0] + o[0], b[1] + o[1], zc - STRAP_W / 2)]
            out_face(pc, q, T_STRAP, (nrm[0] * side, nrm[1] * side, 0))
    me, tris = pc.finish("webbing")
    return me, tris


def _radial(p, q, s):
    """The outward radial direction of a band's facet (and a +/-x lean for a bevel: `s` the flange's side)."""
    m = (np.array(p) + np.array(q)) / 2
    return (s * 0.5, m[1], m[2]) if s else (0.0, m[1], m[2])


def _tube(pc, a, b, axis, tex):
    """An open square tube of side TUBE from a to b (centres of its end faces), 4 quads = 8 triangles, no caps."""
    a, b = np.array(a), np.array(b)
    d = (b - a) / np.linalg.norm(b - a)
    u = np.array([0.0, 0.0, 1.0]) if axis == 1 else np.array([0.0, 0.0, 1.0])
    w = np.cross(d, u)
    h = TUBE / 2
    corners = [(+1, +1), (-1, +1), (-1, -1), (+1, -1)]
    pa = [tuple(a + h * (cu * u + cw * w)) for cu, cw in corners]
    pb = [tuple(b + h * (cu * u + cw * w)) for cu, cw in corners]
    for i in range(4):
        j = (i + 1) % 4
        mid = (np.array(pa[i]) + np.array(pa[j])) / 2 - a
        out_face(pc, [pa[i], pa[j], pb[j], pb[i]], tex, tuple(mid))


def to_blender(g):
    """glTF (x fore-aft, y up, z his left) -> Blender (x, -z, y)."""
    return Vector((g[0], -g[2], g[1]))


def frame_matrix(centre_g):
    c = to_blender(centre_g)
    # local x -> Blender x; local y (up) -> Blender z; local z (left) -> Blender -y; then the tilt about the local z axis, applied first
    base = Matrix(((1, 0, 0, c.x), (0, 0, -1, c.y), (0, 1, 0, c.z), (0, 0, 0, 1)))
    return base @ Matrix.Rotation(math.radians(TILT_DEG), 4, "Z")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = argv[0]
    shipped = argv[argv.index("--shipped") + 1] if "--shipped" in argv else None
    save = "--save" in argv
    arm = [o for o in bpy.data.objects if o.type == "ARMATURE"][0]
    kp.use_team(TEAM)

    rebuilt = "webbing" in bpy.data.objects
    if not rebuilt:
        # ---- 1. G1: the forward fall (a scene this script has built has it already) -------------------------------------
        for nm in ("fall", "wreck"):
            a = bpy.data.actions.get(nm)
            if a:
                bpy.data.actions.remove(a)
        built = mocap.build_deaths(arm, TEAM, mocap._doc(mocap.CAPTURED[TEAM]["source"])["clips"])
        assert built == {"fall", "wreck"}, built
        log(f"deaths rebuilt on the forward fall: {sorted(built)}")

    # ---- 2. the reel ---------------------------------------------------------------------------------------------
    centre = CENTRE
    spine = arm.data.bones[f"{MAN}_spine"].head_local
    log(f"reel centre {centre} tilt {TILT_DEG} deg; {spine.x - centre[0]:.3f} m behind the {MAN} spine joint, {spine.z - centre[1]:.3f} m below")
    me, tris = build_reel_piece(frame_matrix(centre))
    log(f"reel: {tris} triangles, {len(me.vertices)} vertices")
    old = bpy.data.objects["webbing" if rebuilt else "metal"]
    mat = bpy.data.objects["uniform"].data.materials[0]
    me.materials.append(mat)
    old_me = old.data
    old.data = me
    bpy.data.meshes.remove(old_me)
    old.name = "webbing"
    me.name = "webbing"
    old["rl_role"] = "webbing"
    old.vertex_groups.clear()
    vg = old.vertex_groups.new(name=f"{MAN}_spine")
    vg.add(list(range(len(me.vertices))), 1.0, "REPLACE")
    assert any(m.type == "ARMATURE" for m in old.modifiers)

    # ---- 3. the importer's stamps, from the shipped file, once ----------------------------------------------------
    sc = bpy.context.scene
    if "rl_hands" not in sc.keys():
        if not shipped:
            raise SystemExit("the scene carries no rl_hands: pass --shipped <the shipped demo_squad.glb>")
        d = open(shipped, "rb").read()
        jl = struct.unpack_from("<I", d, 12)[0]
        ex = json.loads(d[20:20 + jl])["scenes"][0]["extras"]
        for k in ("rl_hands", "rl_skinned"):
            sc[k] = ex[k]
        log("stamped rl_hands and rl_skinned from the shipped file")

    rig.export_glb(arm, out, materials=True, jpeg_quality=85)
    log(f"exported {out}")
    if save:
        bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath)
        log(f"saved {bpy.data.filepath}")


main()
