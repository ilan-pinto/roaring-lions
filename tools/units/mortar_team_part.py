"""mortar_team's 60 mm mortar: the B8 Meshy mortar (`01a0fae4`), raised to 70 degrees and cut to the 1.02 m tube of
`kit.mortar`, by `mortar_crew_part.py`'s own raise -- 0 credits (the lead's approval of the Mortar + Spike uplift plan,
20 Nov 2026: section 5, "raised and cut from Meshy 01a0fae4 by mortar_crew_part.py's method").

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
        --python tools/units/mortar_team_part.py [-- --out <dir>]

`mortar_crew_part.py` is imported, never edited: its raise, its classes and its team frame are run here with this
team's two numbers (`ELEVATION_DEG` 70, `TUBE_M` 1.02) set on the module for this process only, so the Sarim crew's
part cannot move (its own script still writes it, 60 deg / 1.22 m, weathered).

Writes, under `art/parts/mortar_team/` (or `--out`), three parts in ONE scene, each a mesh of its own:

  mortar_set     the deployed mortar, in the TEAM frame of `mortar_crew_part.py` (+X forward, Z up in Blender, the
                 baseplate socket on the origin, its lowest vertex on the ground): tube, collar, sight, handwheels,
                 bipod and baseplate. Drawn in idle, fire and pinned.
  mortar_carry   the CARRIED tube: the same tube, collar, sight and handwheels with the bipod's two legs folded up
                 along the tube's underside, in the TUBE frame -- the breech's centre on the origin, the bore along
                 +X, the sight's side (the source's own roll) kept. The gunner carries it on his right shoulder on the
                 walk (the motion pass places its bone).
  mortar_plate   the CARRIED baseplate and socket, in the PLATE frame -- the plate's centre on the origin, its top
                 face toward +Z, the socket's side toward +Z. The assistant gunner wears it on his back.

  mortar.glb / mortar.blend   the scene (the .blend is the source the GLB is exported from)
  mortar.jpg                  the parts' own base colour, the 8k bake scaled to its 1024 slot, NOT weathered (a KDF
                              weapon: the Sarim crew's fade and dust are that crew's)
  points.json                 the measured points, glTF metres (+X forward, +Y up, +Z anatomical right):
                              set: muzzle, socket, plate, collar (the support fist's station on the bipod collar),
                              crank (the elevating crank's knob), sight; carry: breech, muzzle, collar, leg (the
                              folded legs' grip, the firing fist's station); plate: centre, top, socket.

Every number printed on a run is a measurement of the bytes: the tube's length and outside diameter, the collar's,
the baseplate's diameter, the crank's place. Real size (the plan, section 5's parts table): tube 1.02 m; baseplate
about 0.40-0.45 m (ESTIMATE) -- the source's baseplate is what it is at the tube's scale and is PRINTED, not stretched:
"no part is enlarged". No mathutils.noise here or in the imported module.
"""
import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import mortar_crew_part as mcp  # noqa: E402

OUT = os.path.join(REPO, "art", "parts", "mortar_team")
ELEVATION_DEG = 70.0
TUBE_M = 1.02
TEXTURE_PX = 1024
#: The folded bipod (the carry): each leg turned rigidly about the collar until it lies along the tube's underside,
#: LEG_FOLD_BELOW_M under the bore and LEG_FOLD_BESIDE_M either side of it (source units, before the tube's scale),
#: its foot toward the breech -- a 60 mm mortar's bipod folds against its tube for the march.
LEG_FOLD_BELOW_M = 0.07
LEG_FOLD_BESIDE_M = 0.035
PLATE_D_M = 0.45
#: The bipod's feet under a 70-degree tube (team metres, from the collar's place in plan): a 60 mm bipod stands its feet
#: a little ahead of the collar and wide of the bore.
LEG_FOOT_AHEAD_M = 0.30
LEG_FOOT_OUT_M = 0.24
#: The elevating crank's handle (`_add_crank`): its grip sleeve 32 mm across and its reach. The plan's 25 mm (an ESTIMATE, section 4)
#: read 14 % of the firing fist's palm within 8 mm of it (G3's floor is 20): the fused fist is sculpted round a 30 x 50 mm
#: pistol grip, and a 32 mm sleeve is the bar it closes on.
CRANK_D_M = 0.032
CRANK_LEN_M = 0.075


def log(msg):
    print(f"[mortar_team_part] {msg}", flush=True)


def _args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {}
    for i in range(0, len(argv) - 1, 2):
        out[argv[i].lstrip("-")] = argv[i + 1]
    return out


def _load():
    """`mortar_crew_part.load_source` without its factory reset (this scene holds three parts): the source imported
    into the scene as it is, its transform applied."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(mcp.SRC, "model.glb"))
    ob = [o for o in bpy.data.objects if o not in before and o.type == "MESH"][0]
    for o in [o for o in bpy.data.objects if o not in before and o is not ob]:
        bpy.data.objects.remove(o, do_unlink=True)
    ob.data.transform(ob.matrix_world)
    ob.matrix_world = Matrix.Identity(4)
    return ob


def _co(ob):
    me = ob.data
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def _classify(bm, c, ax, tmin, tmax):
    """`mortar_crew_part.raise_tube`'s own face classes (its closure, re-stated on its own module constants)."""
    def klass(p):
        p = np.array(p)
        tt = float((p - c) @ ax)
        rad = float(np.linalg.norm((p - c) - tt * ax))
        if np.linalg.norm(p - np.array(mcp.SOCKET)) <= mcp.SOCKET_RADIUS + 0.02:
            return "socket"
        if p[2] < mcp.PLATE_TOP + 0.03 and p[0] > -0.05:
            return "plate"
        if rad <= mcp.TUBE_RADIUS and tmin - 0.05 <= tt <= tmax + 0.05 and p[2] > 0.0:
            return "tube"
        if p[0] < mcp.LEG_X + 0.05:
            return "leg"
        return "strut"
    return {f.index: klass(f.calc_center_median()) for f in bm.faces}


def _split(ob):
    """The welded remesh, split along its class boundaries (as the raise does); returns the bmesh and its classes."""
    co = _co(ob)
    c, ax, tmin, tmax = mcp.tube_axis(co)
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.faces.ensure_lookup_table()
    cls = _classify(bm, c, ax, tmin, tmax)
    seams = [e for e in bm.edges if len({cls[f.index] for f in e.link_faces}) > 1]
    bmesh.ops.split_edges(bm, edges=seams)
    bm.faces.ensure_lookup_table()
    return bm, cls, (c, ax, tmin, tmax)


def _keep(bm, cls, keep):
    doomed = [f for f in bm.faces if cls[f.index] not in keep]
    bmesh.ops.delete(bm, geom=doomed, context="FACES")
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")


def _finish(ob, bm, name):
    bm.to_mesh(ob.data); bm.free()
    me = ob.data
    if me.has_custom_normals:
        me.normals_split_custom_set([(0, 0, 0)] * len(me.loops))
    for poly in me.polygons:
        poly.use_smooth = False
    me.update()
    ob.name = me.name = name
    ob["rl_role"] = "weapon"


def _radius(co, c, ax, lo, hi):
    """Median outside radius of the vertices between `lo` and `hi` along an axis (a section's outside, metres)."""
    t = (co - c) @ ax
    m = (t > lo) & (t < hi)
    r = np.linalg.norm((co[m] - c) - np.outer(t[m], ax), axis=1)
    return float(np.percentile(r, 90)) if m.sum() else float("nan"), int(m.sum())


def _shrink_plate(bm, cls, scale):
    """The baseplate (not its socket) scaled about the socket in plan to PLATE_D_M across (see `build_set`)."""
    sock = np.array(mcp.SOCKET)
    pv = {v for f in bm.faces if cls[f.index] == "plate" for v in f.verts}
    P = np.array([v.co[:] for v in pv])
    d_src = 2 * float(np.percentile(np.linalg.norm(P[:, :2] - sock[:2], axis=1), 95)) * scale
    k = min(1.0, PLATE_D_M / d_src)
    for v in pv:
        v.co.x = sock[0] + (v.co.x - sock[0]) * k
        v.co.y = sock[1] + (v.co.y - sock[1]) * k
    log(f"baseplate {d_src:.3f} m across at the tube's scale (95th pct of its radius x 2) -> {d_src * k:.3f} m "
        f"(x{k:.3f} in plan, about the socket)")
    return k


def build_set():
    """`mortar_crew_part.raise_tube`'s raise, re-stated so that two edits of this team's own can see its classes:

      the raise   the tube (tube, collar, sight, handwheels) turns rigidly about its rear end to ELEVATION_DEG and its
                  breech is seated on the socket, exactly as `raise_tube` does; the struts are deleted, as there.
      the bipod   `raise_tube`'s blend (a leg vertex follows the collar by its height fraction), with the feet moved
                  too, to LEG_FOOT_AHEAD_M ahead of the collar and LEG_FOOT_OUT_M wide: `raise_tube` keeps the feet where
                  they stood under a 13-degree tube, a metre ahead; at 60 deg that read, at 70 the feet stood 0.75 m ahead
                  of the muzzle, a ladder, not a bipod.
      the plate   the baseplate (not its socket) scaled about the socket in plan to PLATE_D_M across, the top of the
                  plan's 0.40-0.45 m working band (section 5, approved as an ESTIMATE, Q12). At the tube's scale the
                  81 mm-pattern source's plate measures about 0.7 m: twice a 60 mm baseplate. It is never enlarged.
    """
    ob = _load()
    bm, cls, (c, ax, tmin, tmax) = _split(ob)
    elev0 = math.degrees(math.asin(ax[2]))
    if not (1.0 < tmax - tmin < 1.35 and 8.0 < elev0 < 20.0):
        raise SystemExit("the source is not the B8 mortar mortar_crew_part.py was measured on -- re-measure")
    rear = c + tmin * ax
    scale = TUBE_M / (tmax - tmin)
    rot = Matrix.Rotation(math.radians(ELEVATION_DEG - elev0), 4, "Y")       # +Y raises a vector pointing -X
    seat = mcp.SOCKET + Vector((0, 0, mcp.BREECH_ABOVE_SOCKET))
    tube_xf = Matrix.Translation(seat) @ rot @ Matrix.Translation(-Vector(rear.tolist()))
    collar = Vector((mcp.LEG_X - 0.10, 0.0, mcp.COLLAR_Z))
    dcollar = (tube_xf @ collar) - collar
    _shrink_plate(bm, cls, scale)
    moved = set()
    for f in bm.faces:
        if cls[f.index] == "tube":
            for v in f.verts:
                if v.index not in moved:
                    moved.add(v.index); v.co = tube_xf @ v.co
    # the bipod: raise_tube's own blend (a leg vertex follows the collar by its height fraction between the feet and the
    # collar), with the FEET moved too -- to LEG_FOOT_AHEAD_M ahead of the collar's new place and LEG_FOOT_OUT_M either
    # side of the bore, by the complementary fraction -- so the legs stand under a 70-degree tube
    apex1 = tube_xf @ collar
    feet = {}
    for f in bm.faces:
        if cls[f.index] == "leg":
            for v in f.verts:
                feet.setdefault(1 if v.co.y >= 0 else -1, []).append(v.co.copy())
    dfoot = {}
    for s_, vs in feet.items():
        low = min(vs, key=lambda q: q.z)
        want = Vector((apex1.x - LEG_FOOT_AHEAD_M / scale, s_ * LEG_FOOT_OUT_M / scale, low.z))
        dfoot[s_] = want - low
        log(f"set: leg {'+y' if s_ > 0 else '-y'}: foot moved {dfoot[s_].length * scale:.3f} m, to {LEG_FOOT_AHEAD_M:.2f} m ahead "
            f"of the collar and {LEG_FOOT_OUT_M:.2f} m out (raise_tube left it {(apex1.x - low.x) * scale:.3f} m ahead)")
    for f in bm.faces:
        if cls[f.index] != "leg":
            continue
        for v in f.verts:
            if v.index in moved:
                continue
            moved.add(v.index)
            w = min(1.0, max(0.0, (v.co.z - mcp.FOOT_Z) / (mcp.COLLAR_Z - mcp.FOOT_Z)))
            v.co = v.co + w * dcollar + (1.0 - w) * dfoot[1 if v.co.y >= 0 else -1]
    _keep(bm, cls, {"tube", "leg", "plate", "socket"})
    _finish(ob, bm, "mortar_set")
    muzzle = tube_xf @ Vector((c + tmax * ax).tolist())
    pts = {"muzzle": muzzle, "socket": mcp.SOCKET.copy(), "handwheel": tube_xf @ Vector((c + (tmin + 0.54 * (tmax - tmin)) * ax).tolist()),
           "scale": scale}
    team = mcp.to_team_frame(ob, pts)
    co = _co(ob)
    breech = np.array(team["socket"][:])
    mz = np.array(team["muzzle"][:])
    axt = (mz - breech) / np.linalg.norm(mz - breech)
    Lt = float(np.linalg.norm(mz - breech))
    r_tube, n_tube = _radius(co, breech, axt, 0.72 * Lt, 0.95 * Lt)
    elev = math.degrees(math.asin(axt[2]))
    log(f"set: socket-to-muzzle {Lt:.3f} m at {elev:.1f} deg, the tube's outside {2000 * r_tube:.0f} mm across its corners "
        f"(90th pct, 0.72-0.95 up, n {n_tube}), {len(ob.data.polygons)} faces")
    team.update(_add_crank(ob, co, breech, axt, Lt))
    return ob, team, dict(axis=axt, breech=breech, length=Lt, r_tube=r_tube)


def _add_crank(ob, co, breech, axis, L):
    """The elevating crank's handle, added in code on the collar block's LEFT face (team +Y in Blender, the gunner's side):
    the source sculpted a disc there and no handle, and a fist closed on a disc's edge holds nothing. A CRANK_D_M round bar
    CRANK_LEN_M long, standing out of the face along its normal, its own texel the nearest face's of the block (the
    mortar's bake), so the gunner's firing fist has the real-size knob the fist's sculpted channel closes on (32 mm; the plan's 25 is an ESTIMATE)."""
    t = ((co - breech) @ axis) / L
    off = co - breech - np.outer(t * L, axis)
    band = (t > 0.45) & (t < 0.72) & (np.linalg.norm(off, axis=1) < 0.2)
    pts = co[band]
    y_max = float(pts[:, 1].max())
    face = pts[pts[:, 1] > y_max - 0.015]
    c = face.mean(0)
    base = Vector((float(c[0]), y_max - 0.005, float(c[2])))
    me = ob.data
    bm = bmesh.new(); bm.from_mesh(me)
    uvl = bm.loops.layers.uv.active
    bm.faces.ensure_lookup_table()
    near = min(bm.faces, key=lambda f: (f.calc_center_median() - base).length)
    uv = near.loops[0][uvl].uv.copy()
    n_before = len(bm.faces)
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=CRANK_D_M / 2, radius2=CRANK_D_M / 2, depth=CRANK_LEN_M)
    # the cone is made along +Z about the origin: turn it onto +Y and stand it out of the face
    M = Matrix.Translation(base + Vector((0.0, CRANK_LEN_M / 2, 0.0))) @ Matrix.Rotation(-math.pi / 2, 4, "X")
    bmesh.ops.transform(bm, matrix=M, verts=res["verts"])
    bm.faces.ensure_lookup_table()
    for f in bm.faces[n_before:]:
        f.smooth = False
        f.material_index = near.material_index
        for l in f.loops:
            l[uvl].uv = uv
    bm.to_mesh(me); bm.free(); me.update()
    tip = base + Vector((0.0, CRANK_LEN_M, 0.0))
    log(f"set: crank handle {CRANK_D_M * 1000:.0f} mm x {CRANK_LEN_M * 1000:.0f} mm out of the collar block's left face at "
        f"({base.x:.3f}, {base.y:.3f}, {base.z:.3f}), {len(me.polygons) - n_before} faces")
    return {"crank_base": base, "crank_tip": tip}


def build_carry():
    """The tube with its legs folded along it, in the tube frame."""
    mcp.ELEVATION_DEG, mcp.TUBE_M = ELEVATION_DEG, TUBE_M
    ob = _load()
    bm, cls, (c, ax, tmin, tmax) = _split(ob)
    rear = c + tmin * ax
    collar = np.array([mcp.LEG_X - 0.10, 0.0, mcp.COLLAR_Z])
    # each leg (by the sign of its source y) turned rigidly about the collar: from its own collar-to-foot line onto a
    # line from the collar back toward the breech, under the tube and to its own side
    legs = {s: [] for s in (-1, 1)}
    for f in bm.faces:
        if cls[f.index] == "leg":
            side = 1 if f.calc_center_median().y >= 0 else -1
            legs[side].append(f)
    # the tube's "down" and "side" in the source frame (axis toward -X, the tube's roll as sculpted)
    down = np.array([0.0, 0.0, -1.0]); down = down - ax * (down @ ax); down /= np.linalg.norm(down)
    side_v = np.cross(ax, down)
    moved = set()
    for s, faces in legs.items():
        vs = {v for f in faces for v in f.verts}
        P = np.array([v.co[:] for v in vs])
        top = P[np.argmax(P[:, 2])]
        foot = P[np.argmin(P[:, 2])]
        d0 = (foot - top) / np.linalg.norm(foot - top)
        on_axis = c + ((collar - c) @ ax) * ax
        anchor = on_axis + down * LEG_FOLD_BELOW_M + side_v * s * LEG_FOLD_BESIDE_M
        d1 = -ax                                       # back toward the breech
        q = Vector(d0.tolist()).rotation_difference(Vector(d1.tolist()))
        M = Matrix.Translation(Vector(anchor.tolist())) @ q.to_matrix().to_4x4() @ Matrix.Translation(-Vector(top.tolist()))
        for v in vs:
            if v.index in moved:
                continue
            moved.add(v.index)
            v.co = M @ v.co
        log(f"carry: leg {'+y' if s > 0 else '-y'} folded: {len(vs)} vertices, {np.linalg.norm(foot - top):.3f} source units long, "
            f"turned {math.degrees(d0 @ d1 and math.acos(max(-1.0, min(1.0, float(d0 @ d1))))):.0f} deg about the collar")
    _keep(bm, cls, {"tube", "leg"})
    _finish(ob, bm, "mortar_carry")
    # the tube frame: breech on the origin, bore along +X (the source's -X axis turned 180 about Z, then levelled)
    s_ = TUBE_M / (tmax - tmin)
    # the source's bore points -X and up 13 deg: turned 180 about Z (mcp's own turn, which keeps the sight's side), then
    # levelled about the turned tube's own lateral axis -- never the shortest arc from -X to +X, which can roll it over
    turn = Matrix.Rotation(math.pi, 4, "Z")
    a1 = turn.to_3x3() @ Vector(ax.tolist())
    lev = a1.rotation_difference(Vector((1.0, 0.0, 0.0))).to_matrix().to_4x4() @ turn
    xf = Matrix.Scale(s_, 4) @ lev @ Matrix.Translation(-Vector(rear.tolist()))
    ob.data.transform(xf)
    co = _co(ob)
    log(f"carry: {len(ob.data.polygons)} faces, x {co[:, 0].min():+.3f}..{co[:, 0].max():+.3f} "
        f"y {co[:, 1].min():+.3f}..{co[:, 1].max():+.3f} z {co[:, 2].min():+.3f}..{co[:, 2].max():+.3f} (tube frame)")
    pts = {
        "breech": Vector((0.0, 0.0, 0.0)),
        "muzzle": Vector((TUBE_M, 0.0, 0.0)),
        "collar": xf @ Vector(collar.tolist()),
        "leg": xf @ Vector((c + ((collar - c) @ ax) * ax + down * LEG_FOLD_BELOW_M - ax * 0.30).tolist()),
    }
    return ob, pts


def build_plate():
    mcp.ELEVATION_DEG, mcp.TUBE_M = ELEVATION_DEG, TUBE_M
    ob = _load()
    bm, cls, (c, ax, tmin, tmax) = _split(ob)
    _shrink_plate(bm, cls, TUBE_M / (tmax - tmin))
    _keep(bm, cls, {"plate", "socket"})
    _finish(ob, bm, "mortar_plate")
    co = _co(ob)
    s_ = TUBE_M / (tmax - tmin)
    pc = co[:, :2].mean(0)
    xf = Matrix.Scale(s_, 4) @ Matrix.Translation(Vector((-pc[0], -pc[1], -float(co[:, 2].min()))))
    ob.data.transform(xf)
    co = _co(ob)
    d = 2 * float(np.percentile(np.linalg.norm(co[:, :2], axis=1), 98))
    log(f"plate: {len(ob.data.polygons)} faces, {d:.3f} m across, {co[:, 2].max():.3f} m high with its socket")
    return ob, {"centre": Vector((0.0, 0.0, 0.0)), "top": Vector((0.0, 0.0, float(co[:, 2].max()))),
                "socket": xf @ Vector(mcp.SOCKET)}


def _texture(out):
    img = bpy.data.images.load(os.path.join(mcp.SRC, "texture_0_base_color.png"))
    img.scale(TEXTURE_PX, TEXTURE_PX)
    path = os.path.join(out, "mortar.jpg")
    sc = bpy.context.scene
    sc.render.image_settings.file_format = "JPEG"
    sc.render.image_settings.quality = 90
    img.save_render(path, scene=sc)
    bpy.data.images.remove(img)
    return bpy.data.images.load(path)


def _gl(v):
    return [round(v.x, 4), round(v.z, 4), round(-v.y, 4)]


def main():
    a = _args()
    out = os.path.abspath(a.get("out", OUT))
    os.makedirs(out, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    carry, carry_pts = build_carry()
    plate, plate_pts = build_plate()
    set_ob, team, meas = build_set()
    sc = bpy.context.scene
    tex = _texture(out)
    for o in [ob for ob in sc.objects if ob.type == "MESH"]:
        for m in o.data.materials:
            if m and m.node_tree:
                for n in m.node_tree.nodes:
                    if n.type == "TEX_IMAGE":
                        n.image = tex
    pts = {"set": {k: _gl(v) for k, v in team.items()}, "carry": {k: _gl(v) for k, v in carry_pts.items()},
           "plate": {k: _gl(v) for k, v in plate_pts.items()}}
    pts["measured"] = {"tube_m": round(meas["length"], 4), "elevation_deg": ELEVATION_DEG,
                       "tube_outside_d_mm": round(2000 * meas["r_tube"], 1)}
    sc["rl_points"] = json.dumps(pts)
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, "mortar.blend"))
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(out, "mortar.glb"), export_format="GLB", use_selection=False,
        export_extras=True, export_yup=True, export_apply=True, export_image_format="JPEG",
    )
    with open(os.path.join(out, "points.json"), "w") as fh:
        json.dump({"frame": "glTF metres, +X forward, +Y up, +Z anatomical right; set: socket on the origin; "
                            "carry: breech on the origin, bore +X; plate: centre on the origin, top +Y",
                   "elevation_deg": ELEVATION_DEG, "tube_m": TUBE_M, "points": pts}, fh, indent=2)
        fh.write("\n")
    log(f"wrote {out}/mortar.glb, mortar.blend, mortar.jpg, points.json")


if __name__ == "__main__":
    main()
