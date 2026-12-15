"""Export the Meshy-generated tank as a hull+turret glTF, mesh contract v2.

    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --python tools/vehicles/export_meshy_tank.py

Writes `art/meshes/vehicles/mbt_lavi.glb` at the 6.32 m EXPORT frame; then
`pnpm rescale:meshes -- --id=mbt_lavi` (x1.18, 2026-10-15) before running-gear.

SOURCE: art/src/vehicles/mbt_lavi.blend (the supplied Meshy file, tracked since GH-943 L3)
-- AI-generated (Meshy), single mesh object `mesh_node`, 3,906 verts, one
material with three packed 2048^2 textures. Disclosed per CONTRIBUTING.md;
see this task's report (`.superpowers/f-meshy-tank-report.md`) for the full
licensing note.

Why this is its own script rather than a new `VehicleMeshSpec` entry in
`tools/export_mesh_vehicle.py`. That module's split is a name-PREFIX match
(`turret_prefixes`) against objects a kit author already tagged with
`rl_role` -- `tools/vehicles/kit.py` builds every part as a separate Blender
object with a role already set. This source has NEITHER: hull and turret
share one welded mesh (a connected-component pass found 3,814 of 3,906 verts
in a single component) and there is exactly one material, so no per-part
name or role exists to split on. The cut here is geometric -- face selection
by position, not name -- which is a different enough operation that forcing
it through the prefix-matching code path would have obscured both.

The cut. Bounding-volume, not topological -- there is no modeled seam
between hull and turret to cut along, because this is an AI mesh, not a
kit-built one. A face belongs to the turret if:

  - its centroid sits at or above Z_CUT (0.055 model units) -- the turret
    box, roof hatches, and (near the mantlet, where the barrel's top surface
    already pokes above the hull roof height) part of the barrel; or
  - its centroid falls inside BARREL_BAND -- a narrow box out along the gun
    axis, at barrel height, picking up the rest of the barrel the Z_CUT
    alone misses.

Both thresholds were measured, not guessed: a connected-component pass located
the one welded hull+turret+barrel component and the four small disconnected
greebles (two antenna stubs, already watertight, folded into the turret
automatically since they sit above Z_CUT; two hull-mounted details that stay
with the hull); a per-slice z-histogram of vertex x/y spread located the
"waist" where the hull roof's footprint suddenly narrows into the turret
base, at z=~0.055-0.065; and a direct query of near-y=0, far-x vertices
found the barrel spanning x=[-0.953,-0.44] at z=[0.0,0.065], y=[-0.09,0.09].

Whether this SHIPS the turret separated is a judgement call made after
rendering the result, not before -- see the report for the boundary-loop
trace that found the naive combined selection has FOUR disjoint face islands
whose boundaries interleave (Blender's own `holes_fill` returns zero faces
on that combined edge set), while the Z_CUT-only selection is a single
closed 86-edge loop. Filling each island's boundary loop SEPARATELY with
`triangle_fill`, rather than handing every loop to one `holes_fill` call,
is what turns a bottomless turret and a gaping hull hole into a capped
result -- rendered and checked at 8 yaw angles in the report, no case
showing background through the seam.

FORWARD REORIENTATION. This source's gun and antennas point -X, opposite
the mesh contract's +X-forward convention (verified with coloured axis
markers, not assumed -- see the report). Baked as a final 180-degree Z
rotation on the already-cut, already-scaled geometry, not before -- every
cut threshold above is measured in the SOURCE's own coordinate frame, and
flipping first would have required renegotiating every one of them for no
benefit, since a Z-axis rotation cannot change which vertices are "above"
Z_CUT or inside the barrel band.

ROLE SPLIT (added after the project lead flagged "the tank color is all
monolith color"; see `.superpowers/tank-role-split-report.md`). Both
`hull_hull` and `turret_hull` shipped as one role (`hull`) each -- correct
for the hull/turret CUT above, wrong for shading, since it means the tracks
and the barrel shade through the same ramp as painted armour. Connectivity
was checked FIRST, exactly like the hull/turret cut: a weld-invariant
flood-fill (identical at weld thresholds 1e-6..1e-2, so not an artifact of
the threshold) found the tracks welded into the SAME single component as
the hull body, and the barrel welded into the SAME single component as the
turret body -- so, same as above, there is no seam to cut along and the
cut is geometric (face position), not topological. One exception: the two
antenna stubs on the turret ARE already separate, watertight components
(this was true even before the hull/turret cut -- see the module docstring
above), so those need no cut or hole-fill at all, only picking out.

Both new cuts are measured in the FINAL frame (already scaled, rotated
+X-forward, ground-aligned) -- unlike Z_CUT/BARREL_* above, which are
source-frame -- because they were derived by inspecting the ALREADY
SHIPPED predecessor `mbt_lavi.glb` directly (see the report for the
z/y-histograms):

  - Tracks/wheels (`hull` -> `rubber`): a y-histogram of `hull_hull` at low
    z shows the mesh's own CENTRE (|y| < ~0.73) completely empty from
    z=0 up to z=0.38 -- the open belly between the two track runs -- while
    the flanks (|y| >= ~0.73) are dense. Above z=0.38 the centre starts
    filling in (hull floor plate), so 0.38 is where the geometry itself
    stops being "only the two track lobes." `Y_TRACK_MIN=0.70` sits with
    margin inside the empirical gap.
  - Barrel (`hull` -> `metal`, within `turret_hull`): an x-histogram of
    `turret_hull` shows the turret body's own width collapsing from
    |y|~0.75 down to a narrow ~0.11-wide cylinder from x=0.70 onward, with
    the sparse-ring vertex spacing characteristic of a low-poly cylinder,
    running to the muzzle at x=3.16.
  - Antennas (`hull` -> `metal`, within `turret_hull`): picked out by
    connectivity alone, not a box -- their real bounding boxes overlap the
    turret roof's own z-range enough that a position-only box would also
    catch roof-hatch geometry at the same x/z and opposite y.

No `plate`/`glass`/`recess` split was attempted on this asset: past tracks,
barrel and antennas, the remaining geometry (turret roof hatches, hull
greebles) is still one welded blob with no comparable large-scale
geometric signal (no open-gap, no cylinder-ring pattern, no disjoint
component) to cut along -- see the report for what was checked and why it
was not enough to act on.
"""
import os
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, TOOLS)
sys.path.insert(0, HERE)

from dimetric import metres_per_unit  # noqa: E402
import kit as vehicle_kit  # noqa: E402 -- ROLES, the closed vehicle role vocabulary

from export_mesh_vehicle import _bake_scale  # noqa: E402 -- shared bake-scale-into-verts helper
import textured as vehicle_textured  # noqa: E402 -- 2026-09-07: ship the source's own base_color bake

REPO = os.path.dirname(TOOLS)
#: Corrected 2026-09-07: this used to read "art/blend/tank/..." (no `KDF`
#: segment), a path that has never existed -- the real source has always
#: lived at "art/blend/KDF/tank/...". Harmless before now because nothing
#: reachable from a worktree ran this far enough to notice; see `_resolve`
#: below for why it still runs from a worktree at all.
#: 2 Nov 2026 (GH-943 L3): the supplied Meshy file is now TRACKED, copied byte for
#: byte from art/blend/KDF/tank/Meshy_AI_A_3D_low_poly_futuris_0829201559_texture.blend,
#: so this GLB has a source in git (CLAUDE.md: no mesh without its .blend).
SRC = os.path.join(REPO, "art", "src", "vehicles", "mbt_lavi.blend")
#: The .blend files are gitignored and live only in the MAIN checkout, not
#: in a worktree -- same fallback convention `export_meshy_paramotor.py`'s
#: `_resolve` and `export_meshy_rocket_battery.py`'s `SRC_FALLBACK` already
#: use.
SRC_FALLBACK_ROOTS = (REPO, "/Users/ilpinto/dev/roaring-lions")
OUT_DIR = os.path.join(REPO, "art", "meshes", "vehicles")
OUT_PATH = os.path.join(OUT_DIR, "mbt_lavi.glb")


def _resolve(path):
    if os.path.exists(path):
        return path
    tail = os.path.relpath(path, REPO)
    for root in SRC_FALLBACK_ROOTS:
        alt = os.path.join(root, tail)
        if os.path.exists(alt):
            return alt
    raise SystemExit(f"source not found: {path} (also tried {SRC_FALLBACK_ROOTS})")

#: mbt_lavi's EXPORT extent, metres: the 6.32 m this script used to read from
#: the TNK_HULL sprite manifest (`realMetres`, deleted with the sheets in
#: WP-A3.3 at 5a08b70f) -- the retired WW2 Tiger's hull, not a Lavi's. Kept as
#: the export frame because every downstream literal (kit_vehicles.py, the
#: command Lavi, the running-gear and damage recipes) was measured in it. The
#: SHIPPED size is this x1.18 (the lead's ruling, 2026-10-15, 7.46 m overall),
#: applied after export by `pnpm rescale:meshes -- --id=mbt_lavi`
#: (tools/src/meshes/rescale-contract.ts).
EXPORT_REAL_METRES = 6.32

#: The role every mesh in this export gets. A single-material source has no
#: basis to split `hull`/`plate`/`rubber`/`metal`/`glass`/`recess` from --
#: see the module docstring and the report's "roles" section.
ROLE = "hull"

#: Height (model units) above which a face is unconditionally turret --
#: measured from a per-slice z-histogram of the source mesh; see the module
#: docstring.
Z_CUT = 0.055

#: The barrel band: a box around the gun's own axis (y~=0) picking up the
#: part of the barrel Z_CUT alone would leave attached to the hull. Measured
#: by direct query of near-y=0, far-x vertices (module docstring).
BARREL_X_MAX = -0.44
BARREL_Y = 0.09
BARREL_Z_MIN = -0.02
BARREL_Z_MAX = 0.08

#: Above this many boundary-loop edges, a "cap" is not a small fix -- see
#: the report for why this asset stays below it (largest loop: 85 edges).
MAX_SANE_LOOP = 400

#: GH-2281: two faces that lie in ONE plane and overlap draw at one depth, and float rounding picks the face per pixel.
#: The instanced hull (matrix on the GPU) and its clone (matrix composed on the CPU) round differently, so they picked
#: differently: a dark spot in PR 2142's Metal reading. This script made most of them itself: it cuts ONE welded Meshy mesh
#: into parts and `_fill_holes` caps BOTH sides of every cut loop with the same triangles, so every seam carried two
#: coincident caps (the shipped Lavi: hull/rubber 209 pairs, 2.96 m^2; hull/turret 40, 0.67 m^2; hull/barrel 14,
#: 0.26 m^2; turret/barrel 17, 0.07 m^2), and Meshy's own stacked layers added 107 + 21 pairs inside hull_hull and
#: hull_rubber. Three repairs, all in the EXPORT frame:
#:   * a seam whose two parts never move apart (hull/rubber, turret/barrel) keeps ONE cap: `_drop_shared_caps`;
#:   * the seam that turns (hull/turret) keeps both lids. The TURRET's floor is pulled up into the turret and in toward
#:     the ring's centre by `TURRET_FLOOR_SINK_M` and `TURRET_FLOOR_INSET_M`, so it can never coincide with the hull's lid at any traverse. The hull's
#:     lid keeps its HEIGHT: it runs forward under the barrel, out of the turret's shadow, and the Ambush Tank's
#:     camouflage net is ray-cast onto it (`export_lavi_camo.py`); sinking it lowered that net along the gun line by up to
#:     11 cm, under the barrel's top, and flipped 29 net cells' turret label (PR 2309 review). Filled on the ring loop
#:     itself, 8 of its triangles repeat turret skin slivers whose three corners lie on that loop, back to back at rest,
#:     so the TURRET's side of the ring rises `TURRET_RING_LIFT_M` instead: its bottom edge, which the net's 5 cm label
#:     test cannot see. (Insetting the hull's lid, even flat, lowered the hull's top at the steep rear rim by up to 5 cm;
#:     dropping the 8 caps lowered it by 30 cm; rotating their diagonals never converged. Each flipped net cells.);
#:   * inside one mesh, a triangle wholly covered by its plane-mates is dropped: `_dedupe_coplanar`.
COPLANAR_DIST = 1e-4  # off-plane distance that still counts as one plane (0.1 mm; the shipped ties read 0 to 1e-7)
COPLANAR_COS = 0.9999  # |cos| between the two face normals
OVERLAP_MIN_AREA = 1e-6  # m^2 (1 mm^2, 2e-4 px^2 at zoom 1): below it is float32 rounding of a cut, not a fold
WELD_DIST = 1e-6  # metres: two vertices this close are one
TJ_DIST = 1e-5  # metres: a vertex this close to the inside of an edge is ON it
TURRET_FLOOR_SINK_M = 0.01  # metres: how far the turret's floor rises into the turret (the hull's lid stays)
TURRET_FLOOR_INSET_M = 0.02  # metres: how far it is inset toward the ring's centre (a 2 cm rise folded the ring's forward notch)
# metres (export frame; 1.18 mm shipped): the corners of the turret's skin slivers that lie wholly on the ring rise this far,
# so the slivers stand off the hull's lid: tens of steps of a 24-bit depth buffer under the orthographic camera's 1..300
# range, against a tie that was float32 rounding. Only those corners move: lifting the whole ring (even 1 mm) moved the
# turret's top at the rear rim, where one dev cell of the Ambush Tank's net sits 0.26 mm from its 5 cm turret-label test,
# and that net vertex changed mesh (1 cm flipped 4).
TURRET_RING_LIFT_M = 0.001
RING_EDGES = 85  # the turret ring, one closed loop on each side of the cut; any other count means the cut changed


#: Track/wheel role cut (`hull` -> `rubber`), in the FINAL (scaled,
#: +X-forward, ground-aligned) frame, metres -- see module docstring
#: "ROLE SPLIT" for the y-histogram evidence this was measured against.
Z_WHEEL_CUT = 0.38
Y_TRACK_MIN = 0.70

#: Barrel role cut (`hull` -> `metal`, within `turret_hull`), same final
#: frame -- narrower than BARREL_X_MAX/BARREL_Y above, which only had to
#: separate turret from hull; this one must exclude the mantlet/turret-front
#: body and keep only the free-standing barrel tube. See module docstring.
BARREL_ROLE_X_MIN = 0.70
BARREL_ROLE_Y_MAX = 0.35

#: A connected component below this face count, once the antenna/greeble
#: components are set aside, would mean the "one dominant welded body"
#: assumption `_antenna_face_indices` relies on does not hold for this
#: mesh -- fail loudly rather than silently mis-splitting.
ANTENNA_MAIN_MIN_FACES = 200


def _is_turret_face(f):
    c = f.calc_center_median()
    if c.z >= Z_CUT:
        return True
    if c.x <= BARREL_X_MAX and abs(c.y) <= BARREL_Y and BARREL_Z_MIN <= c.z <= BARREL_Z_MAX:
        return True
    return False


def _delete_faces(ob, keep_fn, invert=False):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.faces.ensure_lookup_table()
    to_delete = []
    for f in bm.faces:
        keep = keep_fn(f)
        if invert:
            keep = not keep
        if not keep:
            to_delete.append(f)
    bmesh.ops.delete(bm, geom=to_delete, context="FACES")
    bm.to_mesh(ob.data)
    bm.free()


def _trace_boundary_loops(bm):
    """Every closed boundary-edge loop in `bm`, as lists of edges. Refuses
    (returns the loop anyway but flags open=False) a loop that never returns
    to its own start vertex -- `_fill_holes` skips those rather than feeding
    a non-loop to `triangle_fill`, which is exactly the failure mode a
    combined multi-loop `holes_fill` call hit during development (see the
    module docstring and report)."""
    boundary = set(e for e in bm.edges if len(e.link_faces) == 1)
    vadj = defaultdict(list)
    for e in boundary:
        v0, v1 = e.verts
        vadj[v0].append((v1, e))
        vadj[v1].append((v0, e))
    unvisited = set(boundary)
    loops = []
    while unvisited:
        e0 = next(iter(unvisited))
        unvisited.discard(e0)
        v0, v1 = e0.verts
        cur = v1
        loop_edges = [e0]
        closed = False
        while True:
            nxts = [(v, e) for (v, e) in vadj[cur] if e in unvisited]
            if not nxts:
                break
            v, e = nxts[0]
            unvisited.discard(e)
            loop_edges.append(e)
            cur = v
            if cur == v0:
                closed = True
                break
        loops.append((loop_edges, closed))
    return loops


def _area2d(poly):
    s = 0.0
    for i, (x0, y0) in enumerate(poly):
        x1, y1 = poly[(i + 1) % len(poly)]
        s += x0 * y1 - x1 * y0
    return s / 2


def _ccw(poly):
    return poly if _area2d(poly) >= 0 else poly[::-1]


def _clip2d(subject, clipper):
    """Sutherland-Hodgman: convex `subject` clipped by convex `clipper`, both counter-clockwise."""
    out = list(subject)
    for i, a in enumerate(clipper):
        b = clipper[(i + 1) % len(clipper)]
        inp, out = out, []
        if not inp:
            break
        side = [(b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) for p in inp]
        for j, p in enumerate(inp):
            q, sp, sq = inp[(j + 1) % len(inp)], side[j], side[(j + 1) % len(inp)]
            if sp >= 0:
                out.append(p)
            if (sp >= 0) != (sq >= 0):
                t = sp / (sp - sq)
                out.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
    return out


def _plane_frame(f):
    n = f.normal.normalized()
    ax = (f.verts[1].co - f.verts[0].co).normalized()
    return f.verts[0].co.copy(), ax, n.cross(ax)


def _flat(cos, frame):
    o, ax, ay = frame
    return _ccw([((c - o).dot(ax), (c - o).dot(ay)) for c in cos])


def _is_cap(f, uv):
    """A triangle `triangle_fill` made: every corner at Blender's unassigned UV (0, 0)."""
    return all(l[uv].uv.length < 1e-9 for l in f.loops)


def _coplanar_partners(f, faces, tree, skip):
    """Every face of `faces` (not in `skip`, not `f`) in f's plane that overlaps it by more than `OVERLAP_MIN_AREA`,
    with the overlap area."""
    out = []
    c = f.calc_center_median()
    r = max((v.co - c).length for v in f.verts)
    frame = _plane_frame(f)
    a = _flat([v.co for v in f.verts], frame)
    for _loc, _nrm, i, _d in tree.find_nearest_range(c, r + COPLANAR_DIST):
        if i is None:
            continue
        g = faces[i]
        if g is f or g in skip or g.calc_area() <= 0.0 or abs(f.normal.dot(g.normal)) < COPLANAR_COS:
            continue
        if any(abs((v.co - f.verts[0].co).dot(f.normal)) > COPLANAR_DIST for v in g.verts):
            continue
        area = abs(_area2d(_clip2d(a, _flat([v.co for v in g.verts], frame))))
        if area > OVERLAP_MIN_AREA:
            out.append((g, area))
    return out


def _covered(poly, others):
    """Is convex `poly` covered by the union of the convex `others` (one 2D frame), to within `OVERLAP_MIN_AREA`?"""
    rest = [poly]
    for q in others:
        rest = [piece for r in rest for piece in _convex_difference(r, q)]
        if sum(abs(_area2d(r)) for r in rest) <= OVERLAP_MIN_AREA:
            return True
    return False


def _drop_covered_faces(bm, uv, label):
    """Delete every triangle already covered by the union of its plane-mates, caps first, then source faces from the
    last index down, each against the faces still standing. A whole duplicated layer goes in one step this way, where
    trimming it pair by pair would cut it into hundreds of pieces. Then weld the seams (no T-junctions)."""
    bm.normal_update()
    bm.verts.index_update()
    bm.faces.index_update()
    faces = list(bm.faces)
    tree = BVHTree.FromPolygons([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in faces], all_triangles=False)
    caps = [f for f in faces if uv is not None and _is_cap(f, uv)]
    order = caps + [f for f in reversed(faces) if f not in set(caps)]
    dropped = set()
    for f in order:
        if f.calc_area() <= 0.0:
            continue
        partners = _coplanar_partners(f, faces, tree, dropped)
        if not partners:
            continue
        frame = _plane_frame(f)
        if _covered(_flat([v.co for v in f.verts], frame), [_flat([v.co for v in g.verts], frame) for g, _a in partners]):
            dropped.add(f)
    local = {v for f in dropped for v in f.verts}
    old_edges = {e for f in dropped for e in f.edges}
    if dropped:
        bmesh.ops.delete(bm, geom=list(dropped), context="FACES_ONLY")
        loose = [e for e in old_edges if e.is_valid and not e.link_faces]
        if loose:
            bmesh.ops.delete(bm, geom=loose, context="EDGES")
        stray = [v for v in local if v.is_valid and not v.link_faces]
        if stray:
            bmesh.ops.delete(bm, geom=stray, context="VERTS")
        local = {v for v in local if v.is_valid}
        local |= {w for v in local for f in v.link_faces for w in f.verts}
        _repair_t_junctions(bm, local)
        near = {f for v in local if v.is_valid for f in v.link_faces if len(f.verts) > 3}
        if near:
            bmesh.ops.triangulate(bm, faces=list(near), quad_method="BEAUTY", ngon_method="BEAUTY")
    caps_dropped = sum(1 for f in caps if f in dropped)
    print(f"[{label}] GH-2281: {len(dropped)} triangle(s) wholly covered by their plane-mates dropped ({caps_dropped} cap(s))")
    return len(dropped)


def _clip_half(poly, a, b):
    """The part of convex `poly` on the left of the line a -> b (on the line included)."""
    out = []
    side = [(b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) for p in poly]
    for j, p in enumerate(poly):
        q, sp, sq = poly[(j + 1) % len(poly)], side[j], side[(j + 1) % len(poly)]
        if sp >= 0:
            out.append(p)
        if (sp >= 0) != (sq >= 0):
            t = sp / (sp - sq)
            out.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
    return out


def _convex_difference(p, q):
    """Convex `p` minus convex `q` (both counter-clockwise): at most len(q) convex pieces, none overlapping `q`."""
    pieces, rest = [], list(p)
    for i, a in enumerate(q):
        b = q[(i + 1) % len(q)]
        if len(rest) < 3:
            break
        piece = _clip_half(rest, b, a)
        if len(piece) >= 3 and abs(_area2d(piece)) > 1e-12:
            pieces.append(piece)
        rest = _clip_half(rest, a, b)
    return pieces


def _repair_t_junctions(bm, local_verts):
    """Split every edge near `local_verts` that has one of them strictly inside it, and weld the split point to that
    vertex, so the faces on both sides share it (a T-junction cracks under rasterisation). Returns the splits made."""
    splits = 0
    while True:
        verts = [v for v in local_verts if v.is_valid]
        edges = {e for v in verts for e in v.link_edges}
        found = None
        for e in edges:
            a, b = e.verts
            ab = b.co - a.co
            length = ab.length
            if length <= TJ_DIST:
                continue
            for v in verts:
                if v is a or v is b:
                    continue
                t = (v.co - a.co).dot(ab) / (length * length)
                if t * length <= TJ_DIST or (1.0 - t) * length <= TJ_DIST:
                    continue
                if (a.co + ab * t - v.co).length <= TJ_DIST:
                    found = (e, a, t, v)
                    break
            if found:
                break
        if found is None:
            return splits
        e, a, t, v = found
        _edge, nv = bmesh.utils.edge_split(e, a, t)
        nv.co = v.co.copy()
        local_verts.add(nv)
        bmesh.ops.remove_doubles(bm, verts=[nv, v], dist=WELD_DIST)
        splits += 1
        if splits > 10000:
            raise SystemExit("T-junction repair did not converge -- stop and look")


def _dedupe_coplanar(ob, label):
    """`_drop_covered_faces` on one object."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    dropped = _drop_covered_faces(bm, bm.loops.layers.uv.active, label)
    bm.to_mesh(ob.data)
    ob.data.update()
    bm.free()
    return dropped


def _drop_shared_caps(drop_from, keep, label):
    """Delete every cap triangle of `drop_from` that `keep`'s faces already cover (same plane, see `COPLANAR_DIST`). For a
    seam whose two parts never move apart, the two caps of one cut loop face each other inside the joined shape and only
    one is needed. A cap is made of loop vertices only (`triangle_fill`, no dissolve), so dropping it leaves no stray
    vertex. Returns the number dropped."""
    bm = bmesh.new()
    bm.from_mesh(drop_from.data)
    other = bmesh.new()
    other.from_mesh(keep.data)
    uv = bm.loops.layers.uv.active
    bm.normal_update()
    other.normal_update()
    other.verts.index_update()
    faces = list(other.faces)
    tree = BVHTree.FromPolygons([v.co.copy() for v in other.verts], [[v.index for v in f.verts] for f in faces], all_triangles=False)
    dropped = []
    for f in bm.faces:
        if uv is None or not _is_cap(f, uv) or f.calc_area() <= 0.0:
            continue
        partners = _coplanar_partners(f, faces, tree, set())
        if not partners:
            continue
        frame = _plane_frame(f)
        if _covered(_flat([v.co for v in f.verts], frame), [_flat([v.co for v in g.verts], frame) for g, _a in partners]):
            dropped.append(f)
    if dropped:
        edges = {e for f in dropped for e in f.edges}
        bmesh.ops.delete(bm, geom=dropped, context="FACES_ONLY")
        loose = [e for e in edges if e.is_valid and not e.link_faces]
        if loose:
            bmesh.ops.delete(bm, geom=loose, context="EDGES")
    bm.to_mesh(drop_from.data)
    drop_from.data.update()
    bm.free()
    other.free()
    print(f"[{label}] GH-2281: {len(dropped)} cap triangle(s) dropped where {keep.name} already covers the seam")
    return len(dropped)


def _fill_holes(ob, label, sink=0.0, inset=0.0, ring_record=None, ring_lift=0.0):
    """Cap every closed boundary loop, one `triangle_fill` call per loop --
    NOT one call across the whole boundary edge set, which silently returns
    zero faces on this mesh's multi-island boundary (see module docstring).
    """
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    loops = _trace_boundary_loops(bm)
    print(f"[{label}] {len(loops)} boundary loop(s), lengths={[len(e) for e, _ in loops]}")
    # GH-2281: the sink and inset move the turret RING only, the longest closed loop. Any other loop here is a hole in
    # the Meshy skin (a rear-roof flap on the turret, gaps in the hull) that no other part shares, and a moved lid on
    # one of those stands proud of the surface (the first cut moved a 4-edge flap's lid 12 mm out, into turret_metal).
    closed_loops = sorted((le for le, c in loops if c and len(le) >= 3), key=len, reverse=True)
    ring = closed_loops[0] if (sink or inset or ring_record is not None) and closed_loops else None
    if ring_record is not None:
        mw = ob.matrix_world
        ring_record[label] = {
            "edges": len(ring) if ring is not None else 0,
            "next": len(closed_loops[1]) if len(closed_loops) > 1 else 0,
            "verts": sorted({tuple(round(c, 5) for c in (mw @ v.co)) for e in (ring or []) for v in e.verts}),
        }
    for loop_edges, closed in loops:
        if not closed or len(loop_edges) < 3:
            print(f"[{label}]   skip loop len={len(loop_edges)} closed={closed}")
            continue
        if len(loop_edges) > MAX_SANE_LOOP:
            raise SystemExit(
                f"[{label}] boundary loop of {len(loop_edges)} edges exceeds MAX_SANE_LOOP "
                f"({MAX_SANE_LOOP}) -- this is not a small cap fix, stop and re-examine the cut"
            )
        if loop_edges is ring and ring_lift:
            # GH-2281: this part's skin slivers whose three corners all lie on the ring are exactly the triangles the
            # other part's lid repeats back to back (its fill spans the same loop). Lift their corners, and only those:
            # the rest of the ring stays where it was, so the camouflage net's turret test sees no other change.
            ring_verts = {v for e in loop_edges for v in e.verts}
            slivers = [f for f in bm.faces if all(v in ring_verts for v in f.verts)]
            lifted = {v for f in slivers for v in f.verts}
            for v in lifted:
                v.co.z += ring_lift
            print(f"[{label}] GH-2281: {len(slivers)} skin sliver(s) with every corner on the ring; {len(lifted)} ring vertices lifted")
        if loop_edges is ring and (sink or inset):
            # GH-2281: pull the lid into its own part, so the other side's lid can never coincide with it. The sink
            # (along z) parts the flat stretches; the inset (toward the loop's centre, in xy) parts the steep ones, which
            # a z move alone leaves in their own plane.
            ext = bmesh.ops.extrude_edge_only(bm, edges=loop_edges)
            moved = {g for g in ext["geom"] if isinstance(g, bmesh.types.BMVert)}
            cx = sum(v.co.x for v in moved) / len(moved)
            cy = sum(v.co.y for v in moved) / len(moved)
            for v in moved:
                v.co.z += sink
                r = ((v.co.x - cx) ** 2 + (v.co.y - cy) ** 2) ** 0.5
                if r > inset:
                    v.co.x -= (v.co.x - cx) * inset / r
                    v.co.y -= (v.co.y - cy) * inset / r
            loop_edges = [g for g in ext["geom"] if isinstance(g, bmesh.types.BMEdge) and all(v in moved for v in g.verts)]
        bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=False, edges=loop_edges)
    remaining = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    ob.data.update()
    bm.free()
    if remaining:
        print(f"[{label}] WARNING: {remaining} boundary edge(s) remain open after fill")
    return remaining


def _antenna_face_indices(ob, main_min_faces=ANTENNA_MAIN_MIN_FACES):
    """Face indices of every SMALL connected component of `ob`, i.e. every
    component except the largest -- the antenna stubs, which this module's
    docstring already established are separate and watertight (found by the
    same weld-then-flood-fill census this task's report ran, identical
    across weld thresholds 1e-6..1e-2). Returns a plain set of
    `ob.data.polygons` indices so the caller can build a position-free
    `keep_fn` for `_delete_faces` -- deliberately NOT a bounding-box test:
    the antenna stubs' real bounding boxes overlap the turret roof's own
    z-range closely enough that a box would also catch roof-hatch geometry
    at the same x/z and opposite y (see report).

    Weld first (`remove_doubles`, matching the census's own method) so a
    vertex-per-loop export convention cannot fragment one physical surface
    into spurious extra "components" -- though `ob` here is still native
    Blender geometry, not glTF-roundtripped, so this is a defensive no-op in
    the common case, not a correction for a known defect on this specific
    object.
    """
    n_faces_before = len(ob.data.polygons)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.faces.ensure_lookup_table()
    if len(bm.faces) != n_faces_before:
        raise SystemExit(
            f"{ob.name}: welding for component analysis changed face count "
            f"{n_faces_before} -> {len(bm.faces)} -- the 'faces are stable, only "
            f"verts merge' assumption this helper relies on does not hold here"
        )
    seen = set()
    comps = []
    for f0 in bm.faces:
        if f0.index in seen:
            continue
        stack = [f0]
        comp = []
        seen.add(f0.index)
        while stack:
            f = stack.pop()
            comp.append(f.index)
            for e in f.edges:
                for f2 in e.link_faces:
                    if f2.index not in seen:
                        seen.add(f2.index)
                        stack.append(f2)
        comps.append(comp)
    bm.free()
    comps.sort(key=len, reverse=True)
    if not comps:
        return set()
    main = comps[0]
    if len(main) < main_min_faces:
        raise SystemExit(
            f"{ob.name}: largest connected component is only {len(main)} faces "
            f"(< {main_min_faces}) -- the 'one dominant welded body plus small "
            f"greebles' assumption does not hold, stop and re-examine"
        )
    small = set()
    for c in comps[1:]:
        small.update(c)
    print(
        f"[{ob.name}] connected components: {len(comps)} "
        f"(main={len(main)} faces, {len(comps) - 1} small totalling {len(small)} faces)"
    )
    return small


def _extent_of(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    eo = ob.evaluated_get(dg)
    m = eo.to_mesh()
    xs, ys, zs = [], [], []
    for v in m.vertices:
        wc = eo.matrix_world @ v.co
        xs.append(wc.x)
        ys.append(wc.y)
        zs.append(wc.z)
    eo.to_mesh_clear()
    return max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))




def _turret_pivot(turret_obj):
    """Horizontal centre of the turret's own footprint, excluding the barrel
    (which would drag a bbox-centre far off-axis) and the two antenna
    stubs (which sit far to the rear-top and do the same, from the other
    direction). Both exclusions were necessary in practice -- an earlier
    pass that used the single lowest vertex layer picked the barrel
    underside (the mesh's actual lowest point after the cut), not the
    turret ring; see the report.
    """
    bm = bmesh.new()
    bm.from_mesh(turret_obj.data)
    pts = [v.co.copy() for v in bm.verts]
    bm.free()
    core = [
        p for p in pts
        if not (p.x <= BARREL_X_MAX and abs(p.y) <= BARREL_Y)  # not barrel
        and p.x <= 0.5  # not the rear antenna stubs
    ]
    if not core:
        raise SystemExit("turret pivot: no core (non-barrel, non-antenna) vertices found")
    xs = [p.x for p in core]
    ys = [p.y for p in core]
    zs = [p.z for p in core]
    cx = (min(xs) + max(xs)) / 2.0
    cy = (min(ys) + max(ys)) / 2.0
    cz = min(zs)
    return (cx, cy, cz)


def export():
    bpy.ops.wm.open_mainfile(filepath=_resolve(SRC))
    src_obj = bpy.data.objects["mesh_node"]
    if src_obj.modifiers:
        raise SystemExit(f"mesh_node carries {len(src_obj.modifiers)} modifier(s) -- apply before cutting")

    extent_model = _extent_of(src_obj)
    real_metres = EXPORT_REAL_METRES
    mpu = metres_per_unit(extent_model, real_metres)
    print(
        f"[mbt_lavi] extent {extent_model:.4f} model units -> {real_metres:.3f} m declared "
        f"({mpu:.5f} m/unit; then pnpm rescale:meshes -- --id=mbt_lavi)"
    )

    # Duplicate into two objects, then cut each down to its half.
    bpy.ops.object.select_all(action="DESELECT")
    src_obj.select_set(True)
    bpy.context.view_layer.objects.active = src_obj
    bpy.ops.object.duplicate()
    turret_obj = bpy.context.object
    turret_obj.name = "turret_cut"
    hull_obj = src_obj
    hull_obj.name = "hull_cut"

    _delete_faces(turret_obj, _is_turret_face, invert=False)
    _delete_faces(hull_obj, _is_turret_face, invert=True)
    print(f"[mbt_lavi] pre-fill hull faces={len(hull_obj.data.polygons)} turret faces={len(turret_obj.data.polygons)}")

    # GH-2281: the one seam that turns. The turret's floor rises TURRET_FLOOR_SINK_M into the turret and is inset
    # TURRET_FLOOR_INSET_M, and its ring-only skin slivers rise TURRET_RING_LIFT_M (model units here, before the bake), so
    # nothing on the turret's side coincides with the hull's lid. The hull's lid does not move: the camo net is ray-cast
    # onto it (see the GH-2281 block above).
    rings = {}
    _fill_holes(
        turret_obj, "turret", sink=TURRET_FLOOR_SINK_M / mpu, inset=TURRET_FLOOR_INSET_M / mpu, ring_record=rings, ring_lift=TURRET_RING_LIFT_M / mpu
    )
    _fill_holes(hull_obj, "hull", ring_record=rings)
    for side in ("turret", "hull"):
        r = rings[side]
        if r["edges"] != RING_EDGES or r["next"] >= r["edges"]:
            raise SystemExit(
                f"GH-2281: the {side}'s longest loop has {r['edges']} edges (next {r['next']}); the ring is "
                f"{RING_EDGES} and must be strictly the longest. Stop and re-examine the cut"
            )
    if rings["turret"]["verts"] != rings["hull"]["verts"]:
        raise SystemExit("GH-2281: the turret's ring and the hull's ring are not the same loop of vertices; stop and re-examine the cut")
    print(
        f"GH-2281: the turret ring is one {RING_EDGES}-edge loop, the longest on both sides (next: turret "
        f"{rings['turret']['next']}, hull {rings['hull']['next']}), on the same {len(rings['hull']['verts'])} vertices; "
        f"the turret's edge and floor rise, the hull's lid stays"
    )
    print(f"[mbt_lavi] post-fill hull faces={len(hull_obj.data.polygons)} turret faces={len(turret_obj.data.polygons)}")

    # Pivot, in the SOURCE (pre-rotation) coordinate frame -- rotated below
    # alongside the geometry itself.
    pivot_local = _turret_pivot(turret_obj)
    print(f"[mbt_lavi] turret pivot (source frame, model units): {tuple(round(c, 4) for c in pivot_local)}")

    # Contract naming: {part}_{role}. One role (hull) for both parts -- see
    # module docstring "roles" section.
    if ROLE not in vehicle_kit.ROLES:
        raise SystemExit(f"role {ROLE!r} outside tools/vehicles/kit.py's ROLES {vehicle_kit.ROLES}")

    for ob, part in ((hull_obj, "hull"), (turret_obj, "turret")):
        name = f"{part}_{ROLE}"
        ob.name = name
        ob.data.name = name
        # 2026-09-07: materials KEPT, not cleared -- see module docstring
        # "TEXTURE" and `tools/vehicles/textured.py`. `hull_obj`/`turret_obj`
        # are `bpy.ops.object.duplicate()`s of the one source `mesh_node`, so
        # both still reference the SAME material/base_color datablock; every
        # later duplicate below inherits it the same way.
        for k in list(ob.keys()):
            if k != "_RNA_UI":
                del ob[k]
        ob["rl_role"] = ROLE
        ob["rl_part"] = part

    # Bake model-units -> metres into vertex data (object scale stays 1).
    _bake_scale([hull_obj, turret_obj], mpu)
    pivot_world_src = tuple(c * mpu for c in pivot_local)

    # Reorient: source forward is -X (gun + antennas point -X, verified with
    # axis markers -- see report), contract wants +X. A 180-degree Z
    # rotation, applied and baked in AFTER the cut and the scale bake, on
    # both pieces and on the pivot location alike.
    bpy.ops.object.select_all(action="DESELECT")
    for ob in (hull_obj, turret_obj):
        ob.select_set(True)
        ob.rotation_mode = "XYZ"
        ob.rotation_euler = (0.0, 0.0, 3.141592653589793)
    bpy.context.view_layer.objects.active = hull_obj
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    pivot_world = (-pivot_world_src[0], -pivot_world_src[1], pivot_world_src[2])

    # Ground alignment. The source's own origin sits at the vehicle's
    # vertical MIDPOINT (z range was -0.472..0.476 in model units, roughly
    # symmetric) -- not at ground level the way every kit-built vehicle in
    # this pipeline is authored (author_eitan.py's GROUND=0.10, hull built
    # upward from there; confirmed on the shipped apc_eitan.glb, whose
    # lowest wheel vertex sits at z=0.028 m). Left alone, the runtime would
    # plant this unit's origin on the ground plane and half the hull would
    # sink below it. Shift both pieces (and the pivot) up by the combined
    # lowest vertex, in the SAME already-scaled, already-rotated frame, so
    # every measurement above stays valid in the source's own coordinates.
    zmins = []
    for ob in (hull_obj, turret_obj):
        zmins.append(min(v.co.z for v in ob.data.vertices))
    shift_z = -min(zmins)
    bpy.ops.object.select_all(action="DESELECT")
    for ob in (hull_obj, turret_obj):
        ob.location.z = shift_z
        ob.select_set(True)
    bpy.context.view_layer.objects.active = hull_obj
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    pivot_world = (pivot_world[0], pivot_world[1], pivot_world[2] + shift_z)
    print(f"[mbt_lavi] ground shift +{shift_z:.4f} m (lowest vertex -> z=0)")
    print(f"[mbt_lavi] turret pivot (export frame, +X forward, metres): {tuple(round(c, 4) for c in pivot_world)}")

    # ------------------------------------------------------------------
    # Role split. `hull_obj`/`turret_obj` are already scaled, rotated and
    # ground-aligned at this point, which is why the thresholds above are
    # metres in THIS frame rather than source model units -- see the module
    # docstring's "ROLE SPLIT" section for the evidence each was measured
    # against.

    # -- Turret antennas -> metal. Connectivity-based, not a box (see
    # `_antenna_face_indices` docstring): already separate, watertight, no
    # hole-fill needed.
    antenna_idx = _antenna_face_indices(turret_obj)

    def _is_antenna_face(f):
        return f.index in antenna_idx

    bpy.ops.object.select_all(action="DESELECT")
    turret_obj.select_set(True)
    bpy.context.view_layer.objects.active = turret_obj
    bpy.ops.object.duplicate()
    antenna_obj = bpy.context.object
    antenna_obj.name = "turret_metal_antenna"
    _delete_faces(antenna_obj, _is_antenna_face, invert=False)
    _delete_faces(turret_obj, _is_antenna_face, invert=True)
    print(
        f"[mbt_lavi] antenna piece: {len(antenna_obj.data.polygons)} faces; "
        f"turret body+barrel remaining: {len(turret_obj.data.polygons)} faces"
    )

    # -- Barrel -> metal. A real geometric cut through the welded
    # turret-body+barrel shell -- same per-loop triangle_fill approach as
    # the original hull/turret cut, because the same "combined multi-loop
    # holes_fill returns nothing" trap applies here too.
    def _is_barrel_face(f):
        c = f.calc_center_median()
        return c.x >= BARREL_ROLE_X_MIN and abs(c.y) <= BARREL_ROLE_Y_MAX

    bpy.ops.object.select_all(action="DESELECT")
    turret_obj.select_set(True)
    bpy.context.view_layer.objects.active = turret_obj
    bpy.ops.object.duplicate()
    barrel_obj = bpy.context.object
    barrel_obj.name = "turret_metal_barrel"
    _delete_faces(barrel_obj, _is_barrel_face, invert=False)
    _delete_faces(turret_obj, _is_barrel_face, invert=True)
    print(
        f"[mbt_lavi] pre-fill barrel faces={len(barrel_obj.data.polygons)} "
        f"turret-body-remaining faces={len(turret_obj.data.polygons)}"
    )
    _fill_holes(barrel_obj, "barrel")
    _fill_holes(turret_obj, "turret-post-barrel-cut")
    print(
        f"[mbt_lavi] post-fill barrel faces={len(barrel_obj.data.polygons)} "
        f"turret-body-remaining faces={len(turret_obj.data.polygons)}"
    )

    bpy.ops.object.select_all(action="DESELECT")
    antenna_obj.select_set(True)
    barrel_obj.select_set(True)
    bpy.context.view_layer.objects.active = barrel_obj
    bpy.ops.object.join()
    metal_turret_obj = bpy.context.view_layer.objects.active
    print(f"[mbt_lavi] turret_metal (antenna+barrel joined): {len(metal_turret_obj.data.polygons)} faces")

    # -- Tracks/wheels -> rubber. Also a real geometric cut through the
    # welded hull shell (see module docstring for the y-histogram evidence).
    def _is_wheel_face(f):
        c = f.calc_center_median()
        return c.z < Z_WHEEL_CUT and abs(c.y) >= Y_TRACK_MIN

    bpy.ops.object.select_all(action="DESELECT")
    hull_obj.select_set(True)
    bpy.context.view_layer.objects.active = hull_obj
    bpy.ops.object.duplicate()
    wheel_obj = bpy.context.object
    wheel_obj.name = "hull_rubber"
    _delete_faces(wheel_obj, _is_wheel_face, invert=False)
    _delete_faces(hull_obj, _is_wheel_face, invert=True)
    print(
        f"[mbt_lavi] pre-fill wheel faces={len(wheel_obj.data.polygons)} "
        f"hull-remaining faces={len(hull_obj.data.polygons)}"
    )
    _fill_holes(wheel_obj, "wheel")
    _fill_holes(hull_obj, "hull-post-wheel-cut")
    print(
        f"[mbt_lavi] post-fill wheel faces={len(wheel_obj.data.polygons)} "
        f"hull-remaining faces={len(hull_obj.data.polygons)}"
    )

    # Re-tag the two new pieces (hull_obj/turret_obj keep role "hull",
    # already set above and unchanged by these cuts). Both new roles must
    # be in the closed vehicle vocabulary -- checked, not assumed.
    for role in ("rubber", "metal"):
        if role not in vehicle_kit.ROLES:
            raise SystemExit(f"role {role!r} outside tools/vehicles/kit.py's ROLES {vehicle_kit.ROLES}")

    for ob, role, part, name in (
        (wheel_obj, "rubber", "hull", "hull_rubber"),
        (metal_turret_obj, "metal", "turret", "turret_metal"),
    ):
        ob.name = name
        ob.data.name = name
        # 2026-09-07: materials KEPT here too -- see the identical comment
        # above.
        for k in list(ob.keys()):
            if k != "_RNA_UI":
                del ob[k]
        ob["rl_role"] = role
        ob["rl_part"] = part
    # ------------------------------------------------------------------

    # GH-2281: the static seams keep one cap each (the body's), then each mesh drops what its own plane-mates cover.
    _drop_shared_caps(wheel_obj, hull_obj, "hull_rubber")
    _drop_shared_caps(hull_obj, wheel_obj, "hull_hull")
    _drop_shared_caps(metal_turret_obj, turret_obj, "turret_metal")
    _drop_shared_caps(turret_obj, metal_turret_obj, "turret_hull")
    for ob in (hull_obj, wheel_obj, turret_obj, metal_turret_obj):
        _dedupe_coplanar(ob, ob.name)

    pivot_obj = bpy.data.objects.new("turret_pivot", None)
    pivot_obj.empty_display_size = 0.15
    pivot_obj["rl_pivot"] = "turret"
    bpy.context.collection.objects.link(pivot_obj)
    pivot_obj.location = pivot_world
    inv = Matrix.Translation(Vector(pivot_world) * -1.0)
    for ob in (turret_obj, metal_turret_obj):
        ob.parent = pivot_obj
        ob.matrix_parent_inverse = inv

    # 2026-09-07: ships the source's own base_color bake -- see module
    # docstring "TEXTURE" and `tools/vehicles/textured.py`.
    kept, dropped = vehicle_textured.prepare_vehicle_textures()
    for name, before, after in kept:
        print(f"[mbt_lavi] shipping {name!r} at {after[0]}x{after[1]} (was {before[0]}x{before[1]}), JPEG q{vehicle_textured.JPEG_QUALITY}")
    for name, size in dropped:
        print(f"[mbt_lavi] dropped {name!r} ({size[0]}x{size[1]})")

    os.makedirs(OUT_DIR, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    bpy.ops.export_scene.gltf(
        **vehicle_textured.gltf_kwargs(
            OUT_PATH,
            "Tank hull+turret -- AI-generated (Meshy), disclosed per CONTRIBUTING.md; "
            "cut into hull_hull/hull_rubber/turret_hull/turret_metal for this repository; "
            "ships the source's own base_color bake (project lead direction, 2026-09-07)",
        )
    )
    size = os.path.getsize(OUT_PATH)
    print(
        f"[mbt_lavi] wrote {OUT_PATH} ({size} bytes) meshes: "
        f"hull_hull={len(hull_obj.data.polygons)} hull_rubber={len(wheel_obj.data.polygons)} "
        f"turret_hull={len(turret_obj.data.polygons)} turret_metal={len(metal_turret_obj.data.polygons)}"
    )
    return OUT_PATH


if __name__ == "__main__":
    export()
