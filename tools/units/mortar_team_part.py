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
#: The tube, REBUILT in code over the Meshy tube's own axis (`_rebuild_tube`; the round-1 review's F3 and B7, 20 Nov 2026):
#: the source's tube is an 8-sided prism, faceted in every close-up, and its 81 mm-pattern breech fins stand 133-194 mm
#: across; and the line the raise wrote (`tube_axis`'s SVD of every vertex above the plate: the sight and the handwheels
#: pull it) ran 43-53 mm off the tube's own sections, along its wall. Here the axis is the line through the tube's own
#: section centroids, the outside diameter is the tube's own (measured, printed), the sides are TUBE_SIDES, and the breech
#: is a slim finned body: FIN_N cooling fins FIN_D_M across over the lower BREECH_FRAC of the tube (a 60 mm tube's
#: finned breech, about 100 mm across: the review's bar). The bore is open at the mouth, BORE_D_M across, BORE_DEPTH_M deep.
#: Every new face takes the bake's colour at the nearest point of the faces it replaces (barycentric UV): no new texels.
TUBE_SIDES = 16
FIN_N = 4
SOCKET_BALL_D_M = 0.072
SOCKET_MOUNT_D_M = 0.11
PLATE_RIM_M = 0.022
PLATE_TOP_M = 0.045
PLATE_RIBS = 4
PLATE_SIDES = 16
#: The mortar's triangle budget (the plan's 3,000 for the three parts): the run refuses past it.
MORTAR_TRIS_MAX = 3000
PLATE_RIB_W_M = 0.018
PLATE_RIB_H_M = 0.016
FIN_D_M = 0.100
FIN_T_M = 0.014
BREECH_FRAC = 0.30
BREECH_BODY_D_M = 0.078
BORE_D_M = 0.062
BORE_DEPTH_M = 0.12
LIP_M = 0.004
LIP_LEN_M = 0.022
CLASS_CODE = {"socket": 4, "plate": 3, "tube": 1, "leg": 2, "strut": 5}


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
    lay = bm.faces.layers.int.new("rl_cls")
    for f in bm.faces:
        f[lay] = CLASS_CODE[cls[f.index]]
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


def _tube_axis_measured(tris, p0, a0, L, fracs=(0.75, 0.8, 0.85, 0.9, 0.95, 0.98)):
    """The tube's own axis: the centroids of its cross-sections (its triangles cut by a plane square to the first guess,
    the cuts' midpoints within 0.07 m of the re-centred centre, weighted by length -- the remesh has too few vertices for
    a slab of them), at `fracs` of the first guess's length above the tube's lowest point, fitted by a line. Returns
    (point, unit axis, the section centroids' worst distance off the first guess, the sections' median perimeter over
    pi -- the tube's outside diameter, its outer skin's mean radius doubled -- metres). The upper tube only: below the
    collar the handwheel, the sight's bracket and the 81 mm-pattern fins pull a section's centre."""
    cents, perims = [], []
    for f in fracs:
        o = p0 + a0 * f * L
        segs = []
        for tri in tris:
            d = [(q - o) @ a0 for q in tri]
            pts = []
            for k in range(3):
                qa, qb, da, db = tri[k], tri[(k + 1) % 3], d[k], d[(k + 1) % 3]
                if (da < 0) != (db < 0):
                    pts.append(qa + (qb - qa) * (da / (da - db)))
            if len(pts) == 2:
                segs.append(pts)
        c = o
        for _ in range(10):
            w, acc = 0.0, np.zeros(3)
            for qa, qb in segs:
                m = (qa + qb) / 2
                if np.linalg.norm(m - c) > 0.07:
                    continue
                l_ = float(np.linalg.norm(qb - qa)); w += l_; acc += m * l_
            if w == 0:
                raise SystemExit(f"no section of the tube at {f:.2f} of its length")
            c = acc / w
        cents.append(c)
        # the outside: the cuts' midpoints' distance from the centre, length-weighted, over the outer skin (a cut nearer the
        # centre than 0.75 of the farthest is an inner face: the mouth's bore)
        rs = [(float(np.linalg.norm((qa + qb) / 2 - c)), float(np.linalg.norm(qb - qa))) for qa, qb in segs if np.linalg.norm((qa + qb) / 2 - c) <= 0.07]
        rmax = max(r_ for r_, _ in rs)
        outer = [(r_, w_) for r_, w_ in rs if r_ >= 0.75 * rmax]
        perims.append(2 * math.pi * sum(r_ * w_ for r_, w_ in outer) / sum(w_ for _, w_ in outer))
    C = np.array(cents)
    cm = C.mean(0)
    _u, _s, vt = np.linalg.svd(C - cm)
    a = vt[0] if vt[0] @ a0 > 0 else -vt[0]
    off0 = max(float(np.linalg.norm((q - p0) - ((q - p0) @ a0) * a0)) for q in C)
    return cm, a / np.linalg.norm(a), off0, float(np.median(perims)) / math.pi


def _uv_sampler(ob, face_ids):
    """A function point -> (uv, material index) reading the faces `face_ids` of `ob` (before they are deleted): the nearest
    point on them, its UV interpolated barycentrically inside that triangle."""
    from mathutils.bvhtree import BVHTree
    from mathutils.geometry import barycentric_transform
    me = ob.data
    uvd = me.uv_layers.active.data
    tris, uvs, mats = [], [], []
    keep = set(face_ids)
    for poly in me.polygons:
        if poly.index not in keep:
            continue
        li = list(poly.loop_indices)
        for k in range(1, len(li) - 1):
            ids = (li[0], li[k], li[k + 1])
            tris.append([me.vertices[me.loops[x].vertex_index].co.copy() for x in ids])
            uvs.append([uvd[x].uv.copy() for x in ids])
            mats.append(poly.material_index)
    verts = [v for t in tris for v in t]
    bvh = BVHTree.FromPolygons(verts, [(3 * i, 3 * i + 1, 3 * i + 2) for i in range(len(tris))])

    def at(p):
        loc, _n, i, _d = bvh.find_nearest(Vector(p))
        a, b, c = tris[i]
        ua, ub, uc = (Vector((u.x, u.y, 0.0)) for u in uvs[i])
        w = barycentric_transform(loc, a, b, c, ua, ub, uc)
        return (w.x, w.y), mats[i]

    # the darkest texel the replaced faces carry (the inside of the bore, which the bake never saw lit)
    img = None
    for m in me.materials:
        if m and m.node_tree:
            for n in m.node_tree.nodes:
                if n.type == "TEX_IMAGE" and n.image is not None:
                    img = n.image
    dark = (uvs[0][0].x, uvs[0][0].y)
    if img is not None:
        W, H = img.size
        px = np.array(img.pixels[:], dtype=np.float32).reshape(H, W, img.channels)
        best = 9.0
        for tri_uv in uvs:
            u = sum(q.x for q in tri_uv) / 3; v = sum(q.y for q in tri_uv) / 3
            c = px[min(H - 1, max(0, int(v * H))), min(W - 1, max(0, int(u * W))), :3]
            lum = float(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
            if lum < best:
                best, dark = lum, (u, v)
    at.dark = dark
    return at


def _rebuild_tube(ob, p0, a0, label, ball=None):
    """Replace the Meshy tube (the `tube` class's faces on the tube itself, and every face of its breech) by a TUBE_SIDES
    tube on the tube's own axis (see TUBE_SIDES). `p0`/`a0`: a first guess at the breech and the bore (the raise's line).
    The collar, the sight and the handwheels stay (they stand off the tube). Returns the breech (the axis at the tube's
    lowest point), the mouth (the axis at its rim), the unit axis and the measured outside diameter, Blender frame."""
    me = ob.data
    co = _co(ob)
    cls_attr = me.attributes["rl_cls"]
    fcls = np.empty(len(me.polygons), dtype=np.int64); cls_attr.data.foreach_get("value", fcls)
    vt = np.zeros(len(me.vertices), dtype=bool)
    for poly in me.polygons:
        if fcls[poly.index] == CLASS_CODE["tube"]:
            for v in poly.vertices:
                vt[v] = True
    p0 = np.array(p0[:]); a0 = np.array(a0[:]); a0 = a0 / np.linalg.norm(a0)
    tt = (co[vt] - p0) @ a0
    lo0, L0 = float(tt.min()), float(tt.max() - tt.min())
    tris = []
    for poly in me.polygons:
        if fcls[poly.index] != CLASS_CODE["tube"]:
            continue
        vs = list(poly.vertices)
        for k in range(1, len(vs) - 1):
            tris.append((co[vs[0]], co[vs[k]], co[vs[k + 1]]))
    cm, a, off0, d_meas = _tube_axis_measured(tris, p0 + a0 * lo0, a0, L0)
    t = (co - cm) @ a
    r = np.linalg.norm(co - cm - np.outer(t, a), axis=1)
    t_lo, t_hi = float(t[vt].min()), float(t[vt].max())
    if ball is not None:
        # the tube's foot sits in the baseplate's socket: the breech's rounded foot on the ball, where the axis passes it
        b = np.array(ball[:])
        tb = float((b - cm) @ a)
        log(f"{label}: the axis passes {np.linalg.norm(b - cm - tb * a) * 1000:.0f} mm from the socket's ball centre; the "
            f"source tube's lowest point {(t_lo - tb) * 1000:+.0f} mm along it from the ball")
        t_lo = tb
    L = t_hi - t_lo
    r_out = d_meas / 2
    breech_top = t_lo + BREECH_FRAC * L
    doomed = []
    for poly in me.polygons:
        if fcls[poly.index] != CLASS_CODE["tube"]:
            continue
        vs = list(poly.vertices)
        tc = float(np.mean([t[v] for v in vs]))
        rc = float(np.mean([r[v] for v in vs]))
        if tc <= t_lo + 0.42 * L:
            doomed.append(poly.index)          # the 81 mm-pattern breech and its fins, whole, to the collar (nothing else is there)
        elif tc >= t_lo + 0.74 * (t_hi - t_lo) and rc < 0.12:
            doomed.append(poly.index)          # the tube above the collar, its old mouth and bore with it
        elif all(r[v] < 1.3 * r_out for v in vs):
            doomed.append(poly.index)          # the tube's own skin under the collar (the collar and the sight stand off it)
    log(f"{label}: classes {dict(zip(*np.unique(fcls, return_counts=True)))}; tube vertices {int(vt.sum())}; "
        f"r_out {r_out * 1000:.1f} mm; t {t_lo:.3f}..{t_hi:.3f}; doomed {len(doomed)}")
    if not doomed:
        raise SystemExit(f"{label}: no tube face to replace")
    uv_at = _uv_sampler(ob, doomed)
    n_src = len(doomed)
    bm = bmesh.new(); bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in doomed], context="FACES")
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    uvl = bm.loops.layers.uv.active
    lay = bm.faces.layers.int.get("rl_cls")
    # a frame about the axis
    up = np.array([0.0, 0.0, 1.0])
    e1 = np.cross(a, up if abs(a @ up) < 0.9 else np.array([1.0, 0.0, 0.0])); e1 /= np.linalg.norm(e1)
    e2 = np.cross(a, e1)
    base = cm + a * t_lo
    ang = [2 * math.pi * k / TUBE_SIDES for k in range(TUBE_SIDES)]

    def ring(tz, rad):
        return [bm.verts.new(Vector((base + a * tz + rad * (math.cos(q) * e1 + math.sin(q) * e2)).tolist())) for q in ang]

    def paint(f, tag="tube", uv_fixed=None):
        f.smooth = False
        if lay is not None:
            f[lay] = CLASS_CODE[tag]
        _uvc, mi = uv_at(f.calc_center_median())
        f.material_index = mi
        for l in f.loops:
            l[uvl].uv = uv_fixed if uv_fixed is not None else uv_at(l.vert.co)[0]
        return f

    def face(vs, tag="tube", uv_fixed=None):
        return paint(bm.faces.new(vs), tag, uv_fixed)

    def bridge(r0, r1, flip=False, uv_fixed=None):
        n = len(r0)
        for k in range(n):
            q = [r0[k], r0[(k + 1) % n], r1[(k + 1) % n], r1[k]]
            face(q[::-1] if flip else q, uv_fixed=uv_fixed)

    n_before = len(bm.faces)
    # the profile, from the breech's foot to the mouth: (t along the tube from its foot, radius)
    rb, rf, rt = BREECH_BODY_D_M / 2, FIN_D_M / 2, r_out
    prof = [(0.0, 0.55 * rb), (0.012, rb)]
    span0, span1 = 0.06 * L, breech_top - t_lo - 0.02
    step = (span1 - span0) / (FIN_N - 1)
    for k in range(FIN_N):
        z = span0 + k * step
        prof += [(z - FIN_T_M / 2, rb), (z - FIN_T_M / 4, rf), (z + FIN_T_M / 4, rf), (z + FIN_T_M / 2, rb)]
    prof += [(breech_top - t_lo, rb), (breech_top - t_lo + 0.03, rt), (L - LIP_LEN_M, rt), (L - LIP_LEN_M + 0.004, rt + LIP_M), (L, rt + LIP_M)]
    rings = [ring(z, rad) for z, rad in prof]
    cap = bm.verts.new(Vector(base.tolist()))
    for k in range(TUBE_SIDES):
        face([cap, rings[0][(k + 1) % TUBE_SIDES], rings[0][k]])
    for i in range(len(rings) - 1):
        bridge(rings[i], rings[i + 1])
    # the mouth: the rim, the bore's wall, its floor
    rim_in = ring(L, BORE_D_M / 2)
    bridge(rings[-1], rim_in)
    floor = ring(L - BORE_DEPTH_M, BORE_D_M / 2)
    bridge(rim_in, floor, uv_fixed=uv_at.dark)
    fc = bm.verts.new(Vector((base + a * (L - BORE_DEPTH_M)).tolist()))
    for k in range(TUBE_SIDES):
        face([fc, floor[k], floor[(k + 1) % TUBE_SIDES]], uv_fixed=uv_at.dark)
    # every ring runs counter-clockwise about the axis (e1 x e2 = a), so each face above is wound outward by construction:
    # walls away from the axis, the fins' faces and the rim up or down the bore, the bore's wall toward the axis
    bm.normal_update()
    n_new = len(bm.faces) - n_before
    bm.to_mesh(me); bm.free(); me.update()
    breech = cm + a * t_lo
    mouth = cm + a * t_hi
    log(f"{label}: tube rebuilt on its own axis -- the raise's line ran up to {off0 * 1000:.0f} mm off the tube's sections; "
        f"axis {math.degrees(math.acos(min(1.0, float(a @ a0)))):.1f} deg from it; {L:.3f} m foot to mouth; outside "
        f"{2000 * r_out:.0f} mm (its sections' outer skin, 0.75-0.98 up), {TUBE_SIDES} sides; breech {FIN_N} fins {FIN_D_M * 1000:.0f} mm "
        f"over its lower {BREECH_FRAC:.2f}; {n_src} source faces out, {n_new} in; {len(me.polygons)} faces, "
        f"{sum(len(p.vertices) - 2 for p in me.polygons)} triangles now")
    return Vector(breech.tolist()), Vector(mouth.tolist()), a, 2 * r_out


def _add_plate(ob, centre, z0, ball_z, label):
    """The baseplate and its socket, rebuilt in code (the round-1 review's F3, 20 Nov 2026: the source's plate is 81 mm-
    pattern and its socket a ring of ragged shards): a round plate PLATE_D_M across, PLATE_RIM_M thick at its rim and
    domed to PLATE_TOP_M at its boss, PLATE_RIBS radial ribs on top, a socket mount up from the boss and, where `ball_z` is
    given, the ball the tube's foot sits on (the deployed set). In `ob`'s own frame, z up, its bottom at `z0`, centred on
    `centre` (x, y). The source's plate and socket faces are deleted; every new face takes their bake (barycentric UV)."""
    me = ob.data
    fcls = np.empty(len(me.polygons), dtype=np.int64); me.attributes["rl_cls"].data.foreach_get("value", fcls)
    doomed = [p.index for p in me.polygons if fcls[p.index] in (CLASS_CODE["plate"], CLASS_CODE["socket"])]
    uv_at = _uv_sampler(ob, doomed)
    bm = bmesh.new(); bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in doomed], context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    uvl = bm.loops.layers.uv.active
    lay = bm.faces.layers.int.get("rl_cls")
    n0 = len(bm.faces)
    cx, cy = float(centre[0]), float(centre[1])
    R = PLATE_D_M / 2
    n = PLATE_SIDES
    ang = [2 * math.pi * k / n for k in range(n)]

    def ring(rad, z):
        return [bm.verts.new((cx + rad * math.cos(q), cy + rad * math.sin(q), z0 + z)) for q in ang]
    top_mount = (ball_z - z0 - 0.02) if ball_z is not None else PLATE_TOP_M + 0.05
    prof = [(0.06, 0.0), (R, 0.0), (R, PLATE_RIM_M), (0.75 * R, PLATE_RIM_M + 0.006), (0.30 * R, PLATE_TOP_M),
            (SOCKET_MOUNT_D_M / 2, PLATE_TOP_M), (0.42 * SOCKET_MOUNT_D_M, top_mount), (0.25 * SOCKET_MOUNT_D_M, top_mount + 0.008)]
    rings = [ring(r_, z_) for r_, z_ in prof]
    # every ring counter-clockwise about +z; the profile runs out along the bottom, up the rim and in over the top, so each
    # bridge faces out of the plate (down, out, up)
    for i in range(len(rings) - 1):
        for k in range(n):
            bm.faces.new([rings[i][k], rings[i][(k + 1) % n], rings[i + 1][(k + 1) % n], rings[i + 1][k]])
    cb = bm.verts.new((cx, cy, z0))
    ct = bm.verts.new((cx, cy, z0 + top_mount + 0.008))
    for k in range(n):
        bm.faces.new([cb, rings[0][(k + 1) % n], rings[0][k]])
        bm.faces.new([ct, rings[-1][k], rings[-1][(k + 1) % n]])
    for k in range(PLATE_RIBS):
        q = 2 * math.pi * (k + 0.5) / PLATE_RIBS
        r0, r1 = SOCKET_MOUNT_D_M / 2, 0.9 * R
        geo = bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, verts=geo["verts"], vec=(r1 - r0, PLATE_RIB_W_M, PLATE_RIB_H_M))
        bmesh.ops.rotate(bm, verts=geo["verts"], cent=(0, 0, 0), matrix=Matrix.Rotation(q, 3, "Z"))
        mid = (r0 + r1) / 2
        z_mid = PLATE_RIM_M + 0.5 * PLATE_RIB_H_M + 0.004
        bmesh.ops.translate(bm, verts=geo["verts"], vec=(cx + mid * math.cos(q), cy + mid * math.sin(q), z0 + z_mid))
    if ball_z is not None:
        geo = bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=6, radius=SOCKET_BALL_D_M / 2)
        bmesh.ops.translate(bm, verts=geo["verts"], vec=(cx, cy, ball_z))
    bm.faces.ensure_lookup_table()
    for f in bm.faces[n0:]:
        f.smooth = False
        if lay is not None:
            f[lay] = CLASS_CODE["plate"]
        f.material_index = uv_at(f.calc_center_median())[1]
        for l in f.loops:
            l[uvl].uv = uv_at(l.vert.co)[0]
    bm.normal_update()
    nf = len(bm.faces) - n0
    bm.to_mesh(me); bm.free(); me.update()
    log(f"{label}: baseplate rebuilt: {PLATE_D_M:.2f} m across, {PLATE_RIBS} ribs, a {SOCKET_MOUNT_D_M * 1000:.0f} mm mount"
        + (f" and a {SOCKET_BALL_D_M * 1000:.0f} mm ball at z {ball_z:.3f}" if ball_z is not None else "")
        + f"; {len(doomed)} source faces out, {nf} in")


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
    ball = team["socket"].copy()
    foot, mouth, axt, d_out = _rebuild_tube(ob, team["socket"], team["muzzle"] - team["socket"], "set", ball=team["socket"])
    # the bore line is the tube's own from here on (B7): `socket` is the axis at the tube's foot, seated on the baseplate's
    # socket, and `muzzle` the axis at its rim; every station on the tube and `rl_fire` are read off this line
    log(f"set: the foot on the axis is {(foot - ball).length * 1000:.0f} mm from the socket's ball centre the raise seated "
        f"it on; the mouth {(mouth - team['muzzle']).length * 1000:.0f} mm from the raise's muzzle")
    team["socket"], team["muzzle"] = foot, mouth
    _add_plate(ob, (foot.x, foot.y), 0.0, foot.z, "set")
    team["plate"] = Vector((foot.x, foot.y, 0.0))
    co = _co(ob)
    breech = np.array(foot[:])
    Lt = float((mouth - foot).length)
    r_tube = d_out / 2
    elev = math.degrees(math.asin(axt[2]))
    log(f"set: foot-to-mouth {Lt:.3f} m at {elev:.1f} deg, the tube's outside {2000 * r_tube:.0f} mm, {len(ob.data.polygons)} faces")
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
    # the tube rebuilt on its own axis (`_rebuild_tube`), and the frame re-seated on that axis: its foot on the origin, its
    # bore along +X exactly (the legs and the collar turn with it), so every station the gear and the motion pass read off
    # the tube frame is on the tube
    foot, mouth, axis, _d = _rebuild_tube(ob, Vector((0.0, 0.0, 0.0)), Vector((1.0, 0.0, 0.0)), "carry")
    seat = Vector(axis.tolist()).rotation_difference(Vector((1.0, 0.0, 0.0))).to_matrix().to_4x4() @ Matrix.Translation(-foot)
    ob.data.transform(seat)
    xf = seat @ xf
    log(f"carry: re-seated on the tube's own axis ({math.degrees(Vector(axis.tolist()).angle(Vector((1.0, 0.0, 0.0)))):.1f} deg, "
        f"its foot {foot.length * 1000:.0f} mm from the old breech); foot to mouth {(mouth - foot).length:.3f} m")
    co = _co(ob)
    log(f"carry: {len(ob.data.polygons)} faces, x {co[:, 0].min():+.3f}..{co[:, 0].max():+.3f} "
        f"y {co[:, 1].min():+.3f}..{co[:, 1].max():+.3f} z {co[:, 2].min():+.3f}..{co[:, 2].max():+.3f} (tube frame)")
    pts = {
        "breech": Vector((0.0, 0.0, 0.0)),
        "muzzle": Vector(((mouth - foot).length, 0.0, 0.0)),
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
    _add_plate(ob, (0.0, 0.0), 0.0, None, "plate")
    co = _co(ob)
    d = 2 * float(np.percentile(np.linalg.norm(co[:, :2], axis=1), 98))
    log(f"plate: {len(ob.data.polygons)} faces, {d:.3f} m across, {co[:, 2].max():.3f} m high with its socket")
    return ob, {"centre": Vector((0.0, 0.0, 0.0)), "top": Vector((0.0, 0.0, float(co[:, 2].max()))),
                "socket": Vector((0.0, 0.0, float(co[:, 2].max())))}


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
    for o in [ob for ob in sc.objects if ob.type == "MESH"]:
        if "rl_cls" in o.data.attributes:
            o.data.attributes.remove(o.data.attributes["rl_cls"])
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in sc.objects if o.type == "MESH")
    log(f"the mortar's three parts: {tris} triangles (the budget {MORTAR_TRIS_MAX})")
    if tris > MORTAR_TRIS_MAX:
        raise SystemExit(f"the mortar is {tris} triangles, over its budget of {MORTAR_TRIS_MAX}")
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
        json.dump({"frame": "glTF metres, +X forward, +Y up, +Z anatomical right; set: the raise's socket on the origin, `socket` and `muzzle` the tube's own axis at its foot and its rim (measured, `_rebuild_tube`); "
                            "carry: breech on the origin, bore +X; plate: centre on the origin, top +Y",
                   "elevation_deg": ELEVATION_DEG, "tube_m": TUBE_M, "points": pts}, fh, indent=2)
        fh.write("\n")
    log(f"wrote {out}/mortar.glb, mortar.blend, mortar.jpg, points.json")


if __name__ == "__main__":
    main()
