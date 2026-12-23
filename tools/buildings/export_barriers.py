"""Export the GH-66 field-works barriers built in Blender from code: the precast
T-wall, the sandbag wall and the sandbag post, each a `per_tile` building pair
(mesh contract v2, BUILDINGS), palette-painted, zero materials.

    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --python tools/buildings/export_barriers.py -- all
    ... -- t_wall | sandbag_wall | sandbag_post

Writes `art/meshes/buildings/<id>.glb` and `<id>_wreck.glb`, and the standing
scene as `art/src/buildings/<id>.blend` (the mesh's `.blend` source).

GH-66 S2 (GH-73 B0) added four more, by `_out(<id>)`: concertina_wire.glb and
concertina_wire_wreck.glb, earth_berm.glb and earth_berm_wreck.glb,
rubble_barricade.glb and rubble_barricade_wreck.glb, jersey_barrier.glb and
jersey_barrier_wreck.glb, each with its `.blend`:

    ... -- concertina_wire | earth_berm | rubble_barricade | jersey_barrier

WHY CODE AND NOT MESHY (2026-10-15). Both Meshy routes failed their preview
and their one re-roll on the checklist (`docs/ASSET_PROVENANCE.md`, "GH-66
field works"): the T-wall came back as offset square blocks, then as a bench;
the post as a roofed arch, then as a closed ring. The coordinator's ruling,
under the lead's delegation: build both here at 0 credits, palette colour,
maximum detail, and lay the sandbag wall from the post's own bags.

THE PARTS.
  * T-wall: two precast sections per 3 m tile (1.47 m wide, a 30 mm joint),
    each the real inverted-T profile -- a 1.2 m foot 0.3 m thick with a
    chamfered edge, a haunch, a stem tapering 0.30 -> 0.22 m to a chamfered
    top at 3.0 m (the lead's height) -- two lifting loops in each top, rust
    bleeding down both faces under each loop, and form-tie dimples. Role
    `wall` takes the type's own `color` (`gunmetal.0`, pale concrete); loops
    and ties `metal`; streaks `rust`.
  * Sandbags: `kit.sandbag`, a pillow (superquadric, pinched sewn ends, a
    settled top, a flat belly) jittered per bag by a deterministic integer
    hash, role `wall`, so a bag takes its type's own `color` (`limestone.2`,
    which draws `limestone.3`, #C8B494). It was the shared `wood` role until
    15 Oct, which draws `dust.1` for every building's timber: saturation 0.58
    against the textured HESCO's 0.38 beside it, an orange the D2 seam audit
    flagged (finding 3). The wall and the post are laid from the SAME bag,
    course by course, stretcher and header, so a run of wall beside a post
    reads as one material.
  * Sandbag wall: 7 courses (1.09 m), two bags deep for the bottom four,
    one above -- a tapered parapet -- with half bags at the butt ends of the
    offset courses so a run joins flush at x = +-1.5.
  * Sandbag post: a horseshoe laid along a U path (0.85 m arc, short arms),
    turned -45 deg so the closed front faces the camera corner (Blender +X/-Y,
    glTF +X/+Z, `building_facing.py`) and the entrance the hidden corner. A
    firing aperture in the top two courses at the front, with a dark `glass`
    pane set back in it so the facing gate can JUDGE the front. Three loose
    bags at the entrance.

WRECKS (no `collapse()` here: a sandbag wall does not dice like masonry).
  * T-wall: one section standing, leaning; the other snapped at 1.6 m, its
    top slab lying face-down in front of its stub, rebar stubs and rubble.
  * Sandbag wall: down to two courses with a deterministic spill both sides.
  * Sandbag post: the front breached to one course, the rest at two, a spill
    of bags thrown forward.

DETERMINISM: no `random`, no `mathutils.noise`; every jitter is `kit._jit`.
"""
import math
import os
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, TOOLS)
sys.path.insert(0, HERE)

import kit  # noqa: E402

REPO = os.path.dirname(TOOLS)
OUT_DIR = os.path.join(REPO, "art", "meshes", "buildings")
SRC_DIR = os.path.join(REPO, "art", "src", "buildings")
# Spelled out per type so `tools/src/mesh_ownership.test.ts` can read, from the
# source alone, which files this script writes.
OUT_T_WALL = os.path.join(OUT_DIR, "t_wall.glb")
OUT_T_WALL_WRECK = os.path.join(OUT_DIR, "t_wall_wreck.glb")
OUT_SANDBAG_WALL = os.path.join(OUT_DIR, "sandbag_wall.glb")
OUT_SANDBAG_WALL_WRECK = os.path.join(OUT_DIR, "sandbag_wall_wreck.glb")
OUT_SANDBAG_POST = os.path.join(OUT_DIR, "sandbag_post.glb")
OUT_SANDBAG_POST_WRECK = os.path.join(OUT_DIR, "sandbag_post_wreck.glb")
SRC_T_WALL = os.path.join(SRC_DIR, "t_wall.blend")
SRC_SANDBAG_WALL = os.path.join(SRC_DIR, "sandbag_wall.blend")
SRC_SANDBAG_POST = os.path.join(SRC_DIR, "sandbag_post.blend")


def _out(bid):
    """(idle GLB, wreck GLB, .blend source) for a barrier id."""
    return (os.path.join(OUT_DIR, f"{bid}.glb"), os.path.join(OUT_DIR, f"{bid}_wreck.glb"),
            os.path.join(SRC_DIR, f"{bid}.blend"))

HALF = 1.5  # half a tile, metres
CREDIT = ("Field works (GH-66): {name} -- built in Blender from code "
          "(tools/buildings/export_barriers.py, tools/buildings/kit.py), project original")

#: Triangle caps, set from the first export and kept a little above it: every
#: one of these is instanced on every tile of an authored run.
TRI_CAP = {"t_wall": 2500, "sandbag_wall": 9000, "sandbag_post": 12000}
#: GH-66 S2 (GH-73 B0): the lead's approved numbers, (idle, wreck), barriers.md section 5. The
#: Jersey barrier's 120 is the prop cap it was approved against (the prop is 101).
TRI_CAP_S2 = {"concertina_wire": (1500, 600), "earth_berm": (400, 200),
              "rubble_barricade": (1200, 400), "jersey_barrier": (120, 200)}

# The bag every sandbag part is laid from (kit.sandbag's own default).
BAG = (0.58, 0.34, 0.17)
COURSE = BAG[2] * 0.92  # a laid bag settles into the one below


# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------

def mesh_from(name, verts, faces, role):
    return kit._mesh(name, verts, faces, role)


def transform(ob, m):
    ob.data.transform(m)
    ob.data.update()


def tris(objs):
    return sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)


def bounds(objs):
    pts = [o.matrix_world @ v.co for o in objs for v in o.data.vertices]
    return (Vector([min(p[i] for p in pts) for i in range(3)]),
            Vector([max(p[i] for p in pts) for i in range(3)]))


def extrude_profile(name, profile, x0, x1, role):
    """A prism: the YZ `profile` (a closed polygon, counter-clockwise seen
    from +X) swept from x0 to x1, capped at both ends."""
    n = len(profile)
    v = [(x0, y, z) for y, z in profile] + [(x1, y, z) for y, z in profile]
    f = []
    for i in range(n):
        j = (i + 1) % n
        f.append((i, j, n + j, n + i))
    f.append(tuple(range(n - 1, -1, -1)))
    f.append(tuple(range(n, 2 * n)))
    ob = mesh_from(name, v, f, role)
    # Normals out: a profile wound the other way would turn every face in.
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    return ob


def torus(name, centre, major, minor, axis="y", role="metal", seg=14, ring=6):
    """A lifting loop: a torus standing in the XZ plane (axis = its normal)."""
    cx, cy, cz = centre
    v, f = [], []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        for j in range(ring):
            b = 2 * math.pi * j / ring
            r = major + minor * math.cos(b)
            x, z, y = r * math.cos(a), r * math.sin(a), minor * math.sin(b)
            if axis == "x":
                x, y = y, x
            v.append((cx + x, cy + y, cz + z))
    for i in range(seg):
        for j in range(ring):
            a0 = i * ring + j
            a1 = i * ring + (j + 1) % ring
            b0 = ((i + 1) % seg) * ring + j
            b1 = ((i + 1) % seg) * ring + (j + 1) % ring
            f.append((a0, b0, b1, a1))
    return mesh_from(name, v, f, role)


def quad(name, pts, role):
    return mesh_from(name, pts, [(0, 1, 2, 3)], role)


def tilt_bag(ob, seed, max_deg):
    """Rotate a lying bag about its own centre by a jittered tilt."""
    lo, hi = bounds([ob])
    c = (lo + hi) / 2.0
    ax = Vector((kit._jit(seed, 11) - 0.5, kit._jit(seed, 12) - 0.5, 0.0))
    if ax.length < 1e-6:
        ax = Vector((1.0, 0.0, 0.0))
    ang = math.radians(max_deg * (0.4 + 0.6 * kit._jit(seed, 13)))
    m = Matrix.Translation(c) @ Matrix.Rotation(ang, 4, ax.normalized()) @ Matrix.Translation(-c)
    transform(ob, m)
    lo, _ = bounds([ob])
    if lo.z < 0.0:
        transform(ob, Matrix.Translation((0.0, 0.0, -lo.z)))


# --------------------------------------------------------------------------
# T-wall
# --------------------------------------------------------------------------

H_TW = 3.0          # the lead's ruling (3.6 asked first)
FOOT_D = 1.2
FOOT_T = 0.30
STEM_B = 0.15       # half thickness at the haunch
STEM_T = 0.11       # half thickness at the top
HAUNCH_Z = 0.52
SECTION_W = 1.47    # two per tile, a 30 mm joint
X_CENTRES = (-0.75, 0.75)


def tw_half_thickness(z):
    return STEM_B + (STEM_T - STEM_B) * (z - HAUNCH_Z) / (H_TW - 0.04 - HAUNCH_Z)


def tw_profile(top=H_TW):
    f = FOOT_D / 2.0
    p = [(-f, 0.0), (f, 0.0), (f, FOOT_T - 0.06), (f - 0.03, FOOT_T),
         (0.30, FOOT_T), (STEM_B, HAUNCH_Z)]
    if top >= H_TW - 1e-6:
        p += [(STEM_T, H_TW - 0.04), (STEM_T - 0.03, H_TW), (-(STEM_T - 0.03), H_TW), (-STEM_T, H_TW - 0.04)]
    else:
        t = tw_half_thickness(top)
        p += [(t, top), (-t, top)]
    p += [(-STEM_B, HAUNCH_Z), (-0.30, FOOT_T), (-(f - 0.03), FOOT_T), (-f, FOOT_T - 0.06)]
    return p


def tw_stem_slab(name, z0, z1, x0, x1):
    """The stem alone between z0 and z1 (the snapped top of a wreck)."""
    p = [(-tw_half_thickness(z0), z0), (tw_half_thickness(z0), z0),
         (tw_half_thickness(z1), z1), (-tw_half_thickness(z1), z1)]
    return extrude_profile(name, p, x0, x1, "wall")


def tw_dressing(k, cx, z_top=H_TW):
    """Loops, rust bleed and form-tie dimples for one section."""
    parts = []
    for j, ex in enumerate((-0.40, 0.40)):
        if z_top >= H_TW - 1e-6:
            parts.append(torus(f"tw_loop_{k}_{j}", (cx + ex, 0.0, H_TW - 0.005), 0.075, 0.014))
        # Rust bleed on both faces under each loop: a tapering streak 0.05 m
        # proud by 4 mm, following the stem's taper.
        for side in (-1.0, 1.0):
            za, zb = max(HAUNCH_Z + 0.2, z_top - 0.65 - 0.25 * kit._jit(k, j, side > 0)), min(z_top - 0.03, H_TW - 0.05)
            if zb <= za:
                continue
            w0, w1 = 0.022, 0.034
            ya = side * (tw_half_thickness(za) + 0.004)
            yb = side * (tw_half_thickness(zb) + 0.004)
            pts = [(cx + ex - w0, ya, za), (cx + ex + w0, ya, za), (cx + ex + w1, yb, zb), (cx + ex - w1, yb, zb)]
            if side < 0:
                pts = [pts[1], pts[0], pts[3], pts[2]]
            parts.append(quad(f"tw_rust_{k}_{j}_{int(side)}", pts, "rust"))
    # Form-tie dimples: a 3 x 2 grid of 40 mm squares on each face.
    for side in (-1.0, 1.0):
        for a, zt in enumerate((0.95, 1.85, 2.65)):
            if zt > z_top - 0.1:
                continue
            for b, xt in enumerate((-0.45, 0.45)):
                y = side * (tw_half_thickness(zt) + 0.003)
                s = 0.02
                pts = [(cx + xt - s, y, zt - s), (cx + xt + s, y, zt - s), (cx + xt + s, y, zt + s), (cx + xt - s, y, zt + s)]
                if side < 0:
                    pts = [pts[1], pts[0], pts[3], pts[2]]
                parts.append(quad(f"tw_tie_{k}_{a}_{b}_{int(side)}", pts, "metal"))
    return parts


def build_t_wall(state):
    parts = []
    for k, cx in enumerate(X_CENTRES):
        x0, x1 = cx - SECTION_W / 2.0, cx + SECTION_W / 2.0
        if state == "idle" or k == 0:
            sec = extrude_profile(f"tw_section_{k}", tw_profile(), x0, x1, "wall")
            dress = tw_dressing(k, cx)
            group = [sec] + dress
            if state == "wreck":
                # The survivor leans 4 deg back about its rear foot edge.
                piv = Vector((cx, FOOT_D / 2.0, 0.0))
                m = Matrix.Translation(piv) @ Matrix.Rotation(math.radians(-4.0), 4, "X") @ Matrix.Translation(-piv)
                for o in group:
                    transform(o, m)
            parts += group
            continue
        # The broken section: a stub to 1.6 m, tilted 7 deg forward, ...
        snap = 1.6
        stub = extrude_profile(f"tw_stub_{k}", tw_profile(top=snap), x0, x1, "wall")
        stub_parts = [stub] + tw_dressing(k, cx, z_top=snap)
        for r in range(5):
            rx = x0 + 0.15 + (SECTION_W - 0.3) * (r + 0.5) / 5
            stub_parts.append(kit.box(f"tw_rebar_{k}_{r}", (0.016, 0.016, 0.22 + 0.15 * kit._jit(r, 7)),
                                      (rx, 0.0, snap + 0.1), "rust"))
        piv = Vector((cx, -FOOT_D / 2.0, 0.0))
        m = Matrix.Translation(piv) @ Matrix.Rotation(math.radians(7.0), 4, "X") @ Matrix.Translation(-piv)
        for o in stub_parts:
            transform(o, m)
        parts += stub_parts
        # ... and its top 1.4 m lying face-down in front, on the foot's edge.
        slab = tw_stem_slab(f"tw_fallen_{k}", snap, H_TW, x0 + 0.05, x1 - 0.05)
        loops = [torus(f"tw_floop_{k}_{j}", (cx + ex, 0.0, H_TW - 0.005), 0.075, 0.014) for j, ex in enumerate((-0.4, 0.4))]
        # +86 deg about X lays the slab's top toward -Y, the camera's side,
        # resting on the foot's front edge and reaching to the tile's edge.
        lie = (Matrix.Translation((0.0, -0.10, 0.16)) @ Matrix.Rotation(math.radians(86.0), 4, "X")
               @ Matrix.Translation((0.0, 0.0, -snap)))
        yaw = Matrix.Translation((cx, 0.0, 0.0)) @ Matrix.Rotation(math.radians(-5.0), 4, "Z") @ Matrix.Translation((-cx, 0.0, 0.0))
        for o in [slab] + loops:
            transform(o, yaw @ lie)
        parts += [slab] + loops
        for r in range(9):
            sz = 0.08 + 0.10 * kit._jit(r, 21)
            parts.append(kit.box(f"tw_rubble_{r}", (sz, sz * 0.8, sz * 0.6),
                                 (x0 + SECTION_W * kit._jit(r, 22), -0.2 - 1.1 * kit._jit(r, 23), sz * 0.3), "wall"))
    return parts


# --------------------------------------------------------------------------
# sandbags
# --------------------------------------------------------------------------

def lay_run(label, x0, x1, y, z, offset, seed, full_len=BAG[0] + 0.02):
    """Stretchers along x from x0 to x1 at (y, z). `offset` courses start with
    a half bag so the bond breaks joints, and the ends stay inside [x0, x1]."""
    out = []
    length = x1 - x0
    n = max(1, int(round(length / full_len)))
    step = length / n
    starts = []
    if offset:
        starts.append((x0, x0 + step / 2.0))
        for i in range(n - 1):
            starts.append((x0 + step / 2.0 + i * step, x0 + step / 2.0 + (i + 1) * step))
        starts.append((x1 - step / 2.0, x1))
    else:
        starts = [(x0 + i * step, x0 + (i + 1) * step) for i in range(n)]
    for i, (a, b) in enumerate(starts):
        L = (b - a) - 0.02
        bag = kit.sandbag(f"{label}_{i}", ((a + b) / 2.0, y, z), 0.0, "wall",
                          (L, BAG[1], BAG[2]), seed=seed * 101 + i)
        out.append(bag)
    return out


def lay_headers(label, x0, x1, y, z, seed):
    out = []
    n = max(1, int(round((x1 - x0) / (BAG[1] + 0.01))))
    step = (x1 - x0) / n
    for i in range(n):
        out.append(kit.sandbag(f"{label}_{i}", (x0 + step * (i + 0.5), y, z), math.pi / 2, "wall",
                               (BAG[0], step - 0.01, BAG[2]), seed=seed * 101 + i))
    return out


#: The wall's courses, bottom up: (kind, rows' y offsets). Two bags deep for
#: the first four (headers on 1 and 3 tie the two rows), one above.
WALL_COURSES = [
    ("str", (-0.18, 0.18)), ("hdr", (0.0,)), ("str", (-0.18, 0.18)), ("hdr", (0.0,)),
    ("str", (0.0,)), ("str", (0.0,)), ("str", (0.0,)),
]


def build_sandbag_wall(state):
    parts = []
    if state != "wreck":
        for c, (kind, rows) in enumerate(WALL_COURSES):
            z = c * COURSE
            if kind == "hdr":
                parts += lay_headers(f"sw_{c}", -HALF, HALF, 0.0, z, seed=c + 1)
            else:
                for r, y in enumerate(rows):
                    parts += lay_run(f"sw_{c}_{r}", -HALF, HALF, y, z, offset=(c // 2 + r) % 2 == 1, seed=c * 7 + r + 1)
    else:
        for c, (kind, rows) in enumerate(WALL_COURSES[:2]):
            z = c * COURSE
            if kind == "hdr":
                parts += lay_headers(f"sw_{c}", -HALF, HALF, 0.0, z, seed=c + 31)
            else:
                for r, y in enumerate(rows):
                    parts += lay_run(f"sw_{c}_{r}", -HALF, HALF, y, z, offset=r % 2 == 1, seed=c * 7 + r + 31)
        parts += spill("sw_spill", 14, (-1.3, 1.3), (-1.2, 1.2), 0.3, seed=61)
    return parts


def spill(label, n, xr, yr, keep_out, seed):
    """Bags thrown down on the ground in the box xr x yr, clear of |y| <
    keep_out (the standing courses), tilted."""
    out = []
    for i in range(n):
        x = xr[0] + (xr[1] - xr[0]) * kit._jit(seed, i, 1)
        side = -1.0 if kit._jit(seed, i, 2) < 0.6 else 1.0  # more of it toward the camera
        y = side * (keep_out + (max(abs(yr[0]), abs(yr[1])) - keep_out) * kit._jit(seed, i, 3))
        b = kit.sandbag(f"{label}_{i}", (x, y, 0.0), math.pi * kit._jit(seed, i, 4), "wall", seed=seed * 131 + i)
        tilt_bag(b, seed * 17 + i, 25.0)
        out.append(b)
    return out


# The post's U path, before the -45 deg turn: an arc of radius R about
# (CX, 0) facing +X, and two arms running back to ARM_X.
R_POST = 0.85
CX_POST = 0.10
ARM_X = -0.55
POST_YAW = math.radians(-45.0)


def u_length():
    return 2 * (CX_POST - ARM_X) + math.pi * R_POST


def u_at(s, d=0.0):
    """Point and tangent angle on the U at arc length s (0 = the -y arm's
    open end), offset d outward from the centreline."""
    arm = CX_POST - ARM_X
    if s <= arm:
        return Vector((ARM_X + s, -(R_POST + d), 0.0)), 0.0
    s -= arm
    arc = math.pi * R_POST
    if s <= arc:
        a = -math.pi / 2 + s / R_POST
        p = Vector((CX_POST + (R_POST + d) * math.cos(a), (R_POST + d) * math.sin(a), 0.0))
        return p, a + math.pi / 2
    s -= arc
    return Vector((CX_POST - s, R_POST + d, 0.0)), math.pi


def front_angle(p):
    """Angle of a point about the arc centre, 0 = straight ahead (+X)."""
    return math.degrees(math.atan2(p.y, p.x - CX_POST))


#: The post's courses: (kind, outward row offsets).
POST_COURSES = [
    ("str", (-0.17, 0.17)), ("hdr", (0.0,)), ("str", (-0.17, 0.17)), ("hdr", (0.0,)),
    ("str", (0.0,)), ("str", (0.0,)), ("str", (0.0,)),
]
APERTURE_DEG = 13.0
APERTURE_COURSES = (5, 6)


def build_sandbag_post(state):
    parts = []
    L = u_length()
    wreck = state == "wreck"
    for c, (kind, rows) in enumerate(POST_COURSES):
        z = c * COURSE
        if wreck and c >= 2:
            break
        if kind == "hdr":
            n = int(round(L / (BAG[1] + 0.01)))
            for i in range(n):
                p, t = u_at(L * (i + 0.5) / n)
                if wreck and abs(front_angle(p)) < 40 and c >= 1:
                    continue
                parts.append(kit.sandbag(f"sp_{c}_{i}", (p.x, p.y, z), t + math.pi / 2, "wall",
                                         (BAG[0], L / n - 0.01, BAG[2]), seed=c * 1000 + i))
            continue
        for r, d in enumerate(rows):
            row_len = L + math.pi * d
            n = max(1, int(round(row_len / (BAG[0] + 0.02))))
            off = 0.5 if (c // 2 + r) % 2 else 0.0
            for i in range(n):
                s = L * min(max((i + 0.5 + off) / n, 0.0), 1.0)
                if off and i == n - 1:
                    continue  # the offset course runs one short; the U's ends are open
                p, t = u_at(s, d)
                fa = front_angle(p)
                if c in APERTURE_COURSES and abs(fa) < APERTURE_DEG and p.x > CX_POST:
                    continue
                if wreck and abs(fa) < 40 and c >= 1 and p.x > CX_POST:
                    continue
                parts.append(kit.sandbag(f"sp_{c}_{r}_{i}", (p.x, p.y, z), t, "wall",
                                         (row_len / n - 0.02, BAG[1], BAG[2]), seed=c * 1000 + r * 100 + i))
    if not wreck:
        # The aperture's pane: dark, set back at the inner face, facing out.
        r_in = R_POST - 0.05
        z0, z1 = APERTURE_COURSES[0] * COURSE, (APERTURE_COURSES[-1] + 1) * COURSE
        w = math.tan(math.radians(APERTURE_DEG * 0.8)) * r_in
        x = CX_POST + r_in
        # Wound so its normal is +X (outward): the facing gate counts a pane
        # by the side its FRONT face shows to, and wound the other way it
        # read 113 px on the hidden half and 0 on the camera half.
        parts.append(quad("sp_aperture", [(x, -w, z0), (x, w, z0), (x, w, z1), (x, -w, z1)], "glass"))
        # Three loose bags at the entrance.
        for i in range(3):
            b = kit.sandbag(f"sp_loose_{i}", (ARM_X - 0.15 - 0.1 * i, -0.35 + 0.35 * i, 0.0),
                            math.pi * (0.3 + 0.4 * kit._jit(i, 41)), "wall", seed=900 + i)
            tilt_bag(b, 900 + i, 12.0)
            parts.append(b)
    else:
        # The front thrown forward and out: a spill beyond the breach.
        for i in range(16):
            a = math.radians(-50 + 100 * kit._jit(i, 51))
            r = R_POST + 0.25 + 0.45 * kit._jit(i, 52)
            b = kit.sandbag(f"sp_spill_{i}", (CX_POST + r * math.cos(a), r * math.sin(a), 0.0),
                            math.pi * kit._jit(i, 53), "wall", seed=950 + i)
            tilt_bag(b, 950 + i, 30.0)
            parts.append(b)
    turn = Matrix.Rotation(POST_YAW, 4, "Z")
    for o in parts:
        transform(o, turn)
    return parts


# --------------------------------------------------------------------------
# driver
# --------------------------------------------------------------------------

# --------------------------------------------------------------------------
# GH-66 S2 / GH-73 B0: concertina wire, earth berm, rubble barricade, Jersey
# barrier. Numbers are the lead's approved table (barriers.md section 5).
# --------------------------------------------------------------------------

# Concertina: the triple coil, two on the ground and one nested on top. The lead's
# ruling on GH-2854 (22 Dec): 3 coils of 0.80 m, 1.42 m high by 1.60 m deep, 4 turns a
# coil on each 3 m tile, 10 segments a turn, drawn as a 90 x 45 mm four-sided ribbon.
# THE RIBBON IS AN EXAGGERATION, about 3.7 times real razor tape: real tape is
# sub-pixel at play zoom. (The ruled fallback, 70 x 35 mm, is not built.) Whole turns,
# so a coil leaves x = +1.5 at the phase it entered x = -1.5 and a run joins.
WIRE_D = 0.80                      # a coil's outer diameter
WIRE_H = 1.42                      # the top coil's top
WIRE_TURNS = 4                     # per 3 m tile
WIRE_SEG = 10                      # segments a turn
RIBBON_W, RIBBON_T = 0.090, 0.045  # tape width (mostly along the run) x thickness (radial)
#: (axis y, axis z) of the three coils, and each one's phase at the tile ends.
WIRE_COILS = ((-WIRE_D / 2, WIRE_D / 2), (WIRE_D / 2, WIRE_D / 2), (0.0, WIRE_H - WIRE_D / 2))
# The far coil (+Y) is at its outermost on its third ring from the -x end, which a cut tile's stub keeps, so a cut tile's
# wire reaches exactly as far as a live one's: Draco quantises each file from its own bounding box, and equal boxes keep
# the shipped seam corners equal.
WIRE_PHASE = (0.7, -2 * 2 * math.pi / WIRE_SEG, 1.4)
PICKET = (0.08, 0.06, 1.50)        # 80 x 60 mm, 1.50 m
#: One picket a row, the two rows staggered 1.5 m along the run.
PICKET_AT = ((-0.75, -WIRE_D / 2), (0.75, WIRE_D / 2))

# The cut tile: a bare gap. Cut under tension, each end springs back (GH-3002, the lead's table): its last turns close
# up against the nearest picket and lean into the gap, with one loose loop lying at the gap's edge. The middle is clear.
# NO PHOTO shows the sprung ends; this is an estimate from the manager's description.
GAP = 1.50
STUB_SEG = 8                       # a coil's last 0.8 of a turn before the bunch
LOOP_SEG = 8                       # the loose loop
LOOP_R = 0.34                      # its radius: its inner edge stays 0.45 m from the gap's middle
LOOP_TILT = 14.0                   # degrees off the ground it lies at
STUB_WHOLE = 3                     # rings a stub shares with the whole coil, from the tile end
STUB_SHRINK = 0.15                 # how much of the coil's radius a stub loses on its way into the bunch
STUB_BUNCH = 1.7                   # how hard its turns close up on the way (1 = evenly spaced)
STUB_LEAN = 0.10                   # how far the bunched turns tip into the gap, m along the run per m of height


def ribbon_rings(pts, radials):
    """The four corners of the ribbon's section at each point of a path:
    `radials[i]` is the direction the thickness is measured along, the width
    is across both it and the path."""
    rings = []
    n = len(pts)
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        r = radials[i] - t * radials[i].dot(t)
        r.normalize()
        w = t.cross(r)
        r, w = r * (RIBBON_T / 2.0), w * (RIBBON_W / 2.0)
        rings.append([p + r - w, p + r + w, p - r + w, p - r - w])
    return rings


#: How far the ring next to a tile end moves AGAINST that end's cut, as a share of the cut's own slide. It takes the
#: bend out of the end faces: at 0 a wide face folds 26 degrees across its diagonal, at -0.5 it folds 18.
END_EASE = -0.5


def cut_ends(past):
    """A whole coil's rings from `past` (the periodic coil with one ring past
    each end), cut off by the planes x = -HALF and x = +HALF. Every corner of
    an end ring is where that long edge of the ribbon, as drawn, crosses the
    plane, so the next tile's first section is this one, 3 m along, corner for
    corner; the ring inside it eases the other way (END_EASE)."""
    n = len(past) - 3

    def on(j, s):  # corner j at ring parameter s; ring 0 stands on the first plane
        i = min(max(int(math.floor(s)), -1), n)
        return past[i + 1][j].lerp(past[i + 2][j], s - i)

    rings = [list(r) for r in past[1:-1]]
    for end, x in ((0, -HALF), (n, HALF)):
        inward = 1 if end == 0 else -1
        for j in range(4):
            i = end - 1 if past[end + 1][j].x > x else end
            a, b = past[i + 1][j], past[i + 2][j]
            slide = i + (x - a.x) / (b.x - a.x) - end
            rings[end][j] = on(j, end + slide)
            rings[end + inward][j] = on(j, end + inward + END_EASE * slide)
    return rings


def fold(a, b, c, d):
    """The angle between the triangles (a, b, c) and (a, c, d)."""
    return (b - a).cross(c - a).angle((c - a).cross(d - a), 0.0)


def ribbon(name, rings, role="wall", split=True):
    """The four faces of a ribbon along `rings`, no end caps. `split` cuts each
    face into its two triangles along whichever diagonal bends it less."""
    v = [q for ring in rings for q in ring]
    f = []
    for i in range(len(rings) - 1):
        for s in range(4):
            s1 = (s + 1) % 4
            q = (i * 4 + s, i * 4 + s1, (i + 1) * 4 + s1, (i + 1) * 4 + s)
            if not split:
                f.append(q)
                continue
            if fold(*(v[x] for x in q)) > fold(*(v[x] for x in q[1:] + q[:1])):
                q = q[1:] + q[:1]
            f += [(q[0], q[1], q[2]), (q[0], q[2], q[3])]
    return mesh_from(name, v, f, role)


def coil_rings(k):
    """Coil `k` over the whole tile. The centreline's two radii are solved so
    the DRAWN coil is exactly WIRE_D deep and high: a 10-gon has no vertex at
    both a top and a side."""
    cy, cz = WIRE_COILS[k]
    n = WIRE_TURNS * WIRE_SEG
    ry = rz = WIRE_D / 2.0
    for _ in range(12):
        pts, radials = [], []
        for i in range(-2, n + 3):  # two points past each end: the rings next to the ends see both neighbours
            a = WIRE_PHASE[k] + 2 * math.pi * i / WIRE_SEG
            pts.append(Vector((-HALF + 2 * HALF * i / n, cy + ry * math.cos(a), cz + rz * math.sin(a))))
            radials.append(Vector((0.0, math.cos(a), math.sin(a))))
        rings = cut_ends(ribbon_rings(pts, radials)[1:-1])  # one ring past each end
        ys = [q.y for ring in rings for q in ring]
        zs = [q.z for ring in rings for q in ring]
        ry += (WIRE_D - (max(ys) - min(ys))) / 2.0
        rz += (WIRE_D - (max(zs) - min(zs))) / 2.0
    # Seat the box on its axis (the two halves differ by under a millimetre).
    off = Vector((0.0, cy - (max(ys) + min(ys)) / 2.0, cz - (max(zs) + min(zs)) / 2.0))
    return [[q + off for q in ring] for ring in rings]


def stub_rings(k, side, bunch):
    """What is left of coil `k` on the `side` (+-1) of the cut: from the tile
    end, at the phase the whole coil has there, its turns closing up and
    closing up against the picket and leaning into the gap."""
    cy, cz = WIRE_COILS[k]
    pts, radials = [], []
    for i in range(STUB_SEG + 1):
        u = max(0.0, (i - (STUB_WHOLE - 1)) / (STUB_SEG - STUB_WHOLE + 1))  # 0 while the coil is still whole
        pull = u * u * (3.0 - 2.0 * u)
        a = WIRE_PHASE[k] - side * 2 * math.pi * i / WIRE_SEG
        r = (WIRE_D - RIBBON_T) / 2.0 * (1.0 - STUB_SHRINK * pull)
        start = HALF - 2 * HALF * min(i, STUB_WHOLE - 1) / (WIRE_TURNS * WIRE_SEG)
        x = side * (start - (start - abs(bunch.x)) * (1.0 - (1.0 - u) ** STUB_BUNCH))
        y, z = cy + (bunch.y - cy) * pull, cz + (bunch.z - cz) * pull
        lift = r * math.sin(a)
        pts.append(Vector((x - side * STUB_LEAN * pull * lift, y + r * math.cos(a), max(RIBBON_T / 2.0, z + lift))))
        radials.append(Vector((0.0, math.cos(a), math.sin(a))))
    rings = ribbon_rings(pts, radials)
    # At the tile end the stub IS the whole coil, so a cut tile joins a live one.
    live = coil_rings(k)
    # Its first STUB_WHOLE rings ARE the whole coil's. A stub runs inward, and on
    # the +x side that is against the coil's own direction, so the width axis
    # flips and the corners swap across it.
    for i in range(STUB_WHOLE):
        rings[i] = [live[-1 - i][j] for j in (1, 0, 3, 2)] if side > 0 else live[i]
    # No corner under the ground: the export would lift the whole wreck to clear
    # it, and every tile end with it, off the live coil's.
    for ring in rings[STUB_WHOLE:]:
        for q in ring:
            q.z = max(q.z, 0.0)
    return rings


def loose_loop_rings(side):
    """One turn that came free: lying nearly flat at the gap's edge, on the side's own half of the depth."""
    tilt = math.radians(LOOP_TILT)
    pts, radials = [], []
    for i in range(LOOP_SEG + 1):
        a = 2 * math.pi * i / LOOP_SEG + (0.4 if side > 0 else 1.7)
        r = LOOP_R * (1.0 + 0.08 * kit._jit(61, i % LOOP_SEG, side > 0))
        d = Vector((math.cos(a) * math.cos(tilt), math.sin(a), math.cos(a) * math.sin(tilt) * side))
        pts.append(Vector((side * 0.82, side * 0.22, 0.0)) + d * r)
        radials.append(Vector((0.0, 0.0, 1.0)))
    rings = ribbon_rings(pts, radials)
    low = min(q.z for ring in rings for q in ring)
    return [[q + Vector((0.0, 0.0, -low)) for q in ring] for ring in rings]


def picket(name, x, y, lean=0.0):
    """A steel picket; `lean` degrees tips it about its foot toward the camera (-Y)."""
    ob = kit.box(name, PICKET, (x, y, PICKET[2] / 2.0), "metal")
    if lean:
        piv = Vector((x, y, 0.0))
        transform(ob, Matrix.Translation(piv) @ Matrix.Rotation(math.radians(lean), 4, "X") @ Matrix.Translation(-piv))
        lo, _ = bounds([ob])
        transform(ob, Matrix.Translation((0.0, 0.0, -lo.z)))
    return ob


def build_concertina_wire(state):
    if state == "idle":
        parts = [ribbon(f"wire_coil_{k}", coil_rings(k)) for k in range(len(WIRE_COILS))]
        parts += [picket(f"wire_picket_{i}", x, y) for i, (x, y) in enumerate(PICKET_AT)]
        return parts
    # Cut, not blown: a bare gap through all three coils, each end sprung back against
    # its picket with a loose loop at the gap's edge. Both pickets stand: a leaning
    # one read as a black stroke across the gap.
    parts = []
    for side in (-1, 1):
        bunch = Vector((side * 1.0, 0.0, 0.45))
        parts.append(ribbon(f"wire_loop_{side}", loose_loop_rings(side), split=False))
        for k in range(len(WIRE_COILS)):
            parts.append(ribbon(f"wire_stub_{k}_{side}", stub_rings(k, side, bunch)))
    edge = GAP / 2.0 + PICKET[0] / 2.0
    parts.append(picket("wire_picket_0", -edge, PICKET_AT[0][1]))
    parts.append(picket("wire_picket_1", edge, PICKET_AT[1][1]))
    return parts


# Earth berm: pushed soil, a run about 1.0 m high on a 2.9 m base, inside its one blocked tile.
# The lead's ruling on GH-2854 (20 Dec): GH-66's approved 1.6 m on this base gave 59 degree flanks and
# read as a tent, so the berm is lowered to about 1.0 m on the SAME footprint (the drawn berm still
# matches its blocked tile; the base is not widened). Flanks about 44 degrees mid-slope, 38 toe to crest.
# Lumpy along the run so it does not read as a poured prism, but the profile
# at x = +-1.5 is the same exact profile, so a run of berm joins flush.
BERM_H = 1.0
BERM_BASE = 1.45       # half base, inside the tile
BERM_TOP = 0.30        # half crest
BERM_SLICES = 12
#: The profile across the run (y, z) from the camera side over the crest:
#: a shallow toe, the slope, a rounded crest, and the same down the far side.
BERM_PROFILE = [(-1.45, 0.0), (-1.18, 0.14), (-0.82, 0.50), (-0.46, 0.90), (-0.16, 1.00),
                (0.14, 0.99), (0.44, 0.90), (0.82, 0.48), (1.20, 0.13), (1.45, 0.0)]


def soil_sheet(name, profile, slices, lump, seed, x0=-HALF, x1=HALF, role="wall", toe=0.0):
    """A ruled soil surface over `profile`, swept along x in `slices`, every
    interior vertex lifted by a deterministic lump that is zero at both tile
    ends and on the ground line; both end faces capped. `toe` > 0 also pushes
    each interior ground-line vertex in or out across the run by up to `toe`
    metres (still exact at both tile ends), so the foot of a spill is ragged
    instead of a ruled line; 0 (the berm) leaves every vertex as it was."""
    n = len(profile)
    v, f = [], []
    for i in range(slices + 1):
        x = x0 + (x1 - x0) * i / slices
        edge = 0.0 if i in (0, slices) else 1.0
        for j, (y, z) in enumerate(profile):
            on_ground = z <= 1e-6
            # A slow swell along the run (zero at both tile ends) plus a small per-vertex jitter: per-vertex
            # noise alone faceted the first cut into vertical stripes at zoom 2.5.
            swell = math.sin(math.pi * i / slices) * math.sin(2 * math.pi * (i / slices) + 1.3 * seed)
            d = 0.0 if on_ground else edge * lump * (0.8 * swell + 0.4 * (kit._jit(seed, i, j) - 0.5))
            dy = (edge * toe * (kit._jit(seed, i, j, 9) - 0.35) * (1.0 if y > 0 else -1.0) if on_ground
                  else edge * 0.3 * lump * (kit._jit(seed, i, j, 7) - 0.5))
            v.append((x, y + dy, max(0.0, z + d)))
    for i in range(slices):
        for j in range(n - 1):
            a, b = i * n + j, i * n + j + 1
            f.append((a, a + n, b + n, b))
    f.append(tuple(range(n - 1, -1, -1)))
    f.append(tuple(range(slices * n, slices * n + n)))
    ob = mesh_from(name, v, f, role)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    # Pushed soil has no edges: shade the slope faces smooth, keep the two end caps flat.
    for poly in ob.data.polygons:
        poly.use_smooth = len(poly.vertices) == 4
    ob.data.update()
    return ob


def clod(name, at, size, seed, role="wall"):
    """A rock or clod pushed up with the soil: a jittered box, tilted."""
    ob = kit.box(name, size, (at[0], at[1], at[2] + size[2] / 2.0), role)
    tilt_bag(ob, seed, 30.0)
    return ob


def build_earth_berm(state):
    parts = []
    if state == "idle":
        parts.append(soil_sheet("berm_body", BERM_PROFILE, BERM_SLICES, 0.10, seed=5))
        for i in range(6):
            x = -1.2 + 2.4 * kit._jit(9, i, 1)
            y = -1.25 + 0.55 * kit._jit(9, i, 2)          # stones the blade rolled to the camera-side toe
            s = 0.14 + 0.16 * kit._jit(9, i, 3)
            parts.append(clod(f"berm_stone_{i}", (x, y, 0.0), (s, s * 0.8, s * 0.6), seed=40 + i))  # `wall`: `roof` drew dust.5, sat 0.61
        return parts
    # A blade cut is a notch, not an explosion: the berm is pushed down to a
    # low hump each side of a gap, the spoil fanned out on the far side.
    low = [(y, z * 0.45) for y, z in BERM_PROFILE]   # a 0.45 m hump: at 1.0 m a third of it was lost in the grass
    parts.append(soil_sheet("berm_left", low, 4, 0.10, seed=11, x0=-HALF, x1=-0.35))
    parts.append(soil_sheet("berm_right", low, 4, 0.10, seed=12, x0=0.35, x1=HALF))
    fan = [(-0.9, 0.0), (-0.3, 0.14), (0.4, 0.18), (1.0, 0.08), (1.45, 0.0)]
    parts.append(soil_sheet("berm_spoil", fan, 2, 0.06, seed=13, x0=-0.7, x1=0.7))
    return parts


# Rubble barricade: what a street throws across itself -- broken concrete
# slabs, blocks, a couple of drums, tyres and bent sheet, about 1.2 m high
# on a 2 m depth. Every part sits inside the tile and the mass reaches both
# tile ends so a run of it reads as one barricade.
def slab_at(name, size, at, rx, ry, rz, role="wall"):
    ob = kit.box(name, size, (0.0, 0.0, 0.0), role)
    m = (Matrix.Translation(at) @ Matrix.Rotation(math.radians(rz), 4, "Z")
         @ Matrix.Rotation(math.radians(ry), 4, "Y") @ Matrix.Rotation(math.radians(rx), 4, "X"))
    transform(ob, m)
    lo, _ = bounds([ob])
    if lo.z < 0.0:
        transform(ob, Matrix.Translation((0.0, 0.0, -lo.z)))
    return ob


def tyre(name, at, lying=True):
    ob = torus(name, (0.0, 0.0, 0.0), 0.27, 0.10, role="metal", seg=12, ring=5)  # `metal`: as `glass` the facing gate read it as glazing
    m = Matrix.Translation(at)
    if lying:
        m = m @ Matrix.Rotation(math.radians(90.0), 4, "X")
    transform(ob, m)
    lo, _ = bounds([ob])
    transform(ob, Matrix.Translation((0.0, 0.0, -lo.z + (at[2] if not lying else 0.0) * 0)))
    return ob


#: (size, centre, rx, ry, rz): the big broken slabs, the barricade's spine. The two long ones
#: lie end to end across the whole tile, leaning opposite ways, so a run reads as one pile and
#: not as a row of separate heaps (the tech-artist and art-inspector reads of the first build).
RUBBLE_SLABS = [
    ((1.40, 0.22, 0.85), (-0.72, 0.08, 0.0), 26.0, -5.0, 3.0),
    ((1.40, 0.20, 0.75), (0.72, -0.12, 0.0), -30.0, 7.0, -4.0),
    ((0.95, 0.18, 0.60), (0.10, 0.40, 0.0), 48.0, 4.0, 14.0),
    ((0.62, 0.40, 0.24), (-0.95, -0.48, 0.0), 0.0, 12.0, 20.0),
    ((0.75, 0.42, 0.28), (0.98, 0.50, 0.0), 6.0, -10.0, -15.0),
]

#: Broken blocks straddling the tile ends (x near +-1.3), so the mass closes the join with the
#: next tile of the run instead of leaving a gap between heaps.
RUBBLE_END_FILL = [(-1.22, -0.30, 0.32), (-1.22, 0.35, 0.28), (1.22, 0.20, 0.32), (1.23, -0.42, 0.26),
                   (-1.20, -0.80, 0.22), (1.20, 0.78, 0.22)]


#: The bed of broken fill the slabs stand in (y, z, across the run): low, continuous and exact at
#: both tile ends (`soil_sheet`), so a run is one pile with slabs breaking out of it rather than a
#: row of separate heaps on bare ground. Flat-shaded: crushed concrete, not pushed soil. Its foot is
#: ragged (`toe`) and its top lumpy, because a ruled pale strip read as a kerb with the slabs as dark
#: teeth on it (the tech-artist's re-read of the first rebuild). It stays the karst wall tone: drawn
#: in gunmetal.2 instead, the whole pile measured about 0.26 luma, under the barrier class's 0.294 floor.
RUBBLE_BED = [(-1.02, 0.0), (-0.78, 0.12), (-0.42, 0.26), (0.0, 0.32), (0.40, 0.28), (0.78, 0.14), (1.05, 0.0)]


def bed_height(y):
    """The bed's height at `y` across the run, so a block sits ON the pile, half sunk, not inside it."""
    for (y0, z0), (y1, z1) in zip(RUBBLE_BED, RUBBLE_BED[1:]):
        if y0 <= y <= y1:
            return z0 + (z1 - z0) * (y - y0) / (y1 - y0)
    return 0.0


def rubble_bed(name, seed):
    ob = soil_sheet(name, RUBBLE_BED, 6, 0.18, seed=seed, toe=0.34)
    for poly in ob.data.polygons:
        poly.use_smooth = False
    ob.data.update()
    return ob


def build_rubble_barricade(state):
    parts = []
    if state == "idle":
        parts.append(rubble_bed("rb_bed", seed=21))
        for k, (size, at, rx, ry, rz) in enumerate(RUBBLE_SLABS):
            parts.append(slab_at(f"rb_slab_{k}", size, at, rx, ry, rz))
        for i in range(18):                        # broken blocks filling the gaps, more on the camera side
            x = -1.15 + 2.30 * kit._jit(3, i, 1)
            y = -0.85 + 1.6 * kit._jit(3, i, 2) ** 1.4
            s = 0.16 + 0.22 * kit._jit(3, i, 3)
            parts.append(clod(f"rb_block_{i}", (x, y, 0.6 * bed_height(y)), (s, s * 0.75, s * 0.55), seed=70 + i))
        for i, (x, y, s) in enumerate(RUBBLE_END_FILL):
            parts.append(clod(f"rb_end_{i}", (x, y, 0.6 * bed_height(y)), (s, s * 0.8, s * 0.6), seed=150 + i))
        # The tyre lies flat on the FAR side, half on the pile: standing on the camera side under a
        # tilted slab it read as a wheel, and the heap as a towed machine.
        parts.append(tyre("rb_tyre_0", (0.35, 0.78, 0.0)))
        # Bent galvanised sheet, low on the far side: `metal` (gunmetal), not `rust` -- the rust role
        # draws terracotta.1 and put the most saturated patch in the frame on every tile.
        parts.append(slab_at("rb_sheet", (1.1, 0.02, 0.7), (-0.35, 0.70, 0.0), 34.0, 0.0, -12.0, role="metal"))
        for r in range(6):                         # rebar out of the broken slab ends
            x = -1.15 + 2.3 * kit._jit(5, r, 1)
            parts.append(slab_at(f"rb_rebar_{r}", (0.02, 0.02, 0.45 + 0.3 * kit._jit(5, r, 2)),
                                 (x, -0.1 + 0.3 * kit._jit(5, r, 3), 0.55),
                                 -40.0 + 80.0 * kit._jit(5, r, 4), 30.0 * kit._jit(5, r, 5), 0.0, role="rust"))
        return parts
    # Scattered: the spine knocked flat and the blocks thrown wide.
    for k, (size, at, rx, ry, rz) in enumerate(RUBBLE_SLABS[:3]):
        parts.append(slab_at(f"rb_slab_{k}", size, (at[0], at[1] - 0.2, 0.0), 80.0 + 4 * k, ry, rz + 10.0))
    for i in range(12):
        x = -1.4 + 2.8 * kit._jit(13, i, 1)
        y = -1.35 + 2.7 * kit._jit(13, i, 2)
        s = 0.14 + 0.18 * kit._jit(13, i, 3)
        parts.append(clod(f"rb_block_{i}", (x, y, 0.0), (s, s * 0.75, s * 0.5), seed=90 + i))
    drum = kit.cylinder("rb_drum_0", 0.29, 0.88, (0.0, 0.0, 0.0), "metal", segments=10)
    transform(drum, Matrix.Translation((0.6, -0.95, 0.29)) @ Matrix.Rotation(math.radians(90.0), 4, "Y")
              @ Matrix.Rotation(math.radians(30.0), 4, "Z") @ Matrix.Translation((0.0, 0.0, -0.44)))
    parts.append(drum)
    return parts


# Jersey barrier: the New Jersey profile (sourced shape, est. figures:
# 0.81 m high, 0.61 m base, 0.15 m top, a 75 mm vertical reveal, a 55 deg
# lower face to 0.33 m, then a near-vertical face). Two 1.47 m precast
# sections a tile with a 30 mm joint, like the T-wall, so a run reads as
# blocks laid end to end. No lifting loops: a 12 mm bar is invisible at play zoom and
# would cost more triangles than the whole section.
JB_H = 0.81
JB_PROFILE = [(-0.305, 0.0), (-0.305, 0.075), (-0.155, 0.33), (-0.075, JB_H),
              (0.075, JB_H), (0.155, 0.33), (0.305, 0.075), (0.305, 0.0)]
JB_SECTION = 1.47


def jb_section(name, cx, top=None):
    prof = JB_PROFILE if top is None else [(y, min(z, top)) for y, z in JB_PROFILE]
    return extrude_profile(name, prof, cx - JB_SECTION / 2.0, cx + JB_SECTION / 2.0, "wall")


def build_jersey_barrier(state):
    parts = []
    if state == "idle":
        for k, cx in enumerate(X_CENTRES):
            parts.append(jb_section(f"jb_section_{k}", cx))
            # a forklift slot at the foot of each face, drawn as a dark recess
            for side in (-1.0, 1.0):
                parts.append(quad(f"jb_slot_{k}_{int(side)}",
                                  [(cx - 0.25, side * 0.3062, 0.0), (cx + 0.25, side * 0.3062, 0.0),
                                   (cx + 0.25, side * 0.3062, 0.07), (cx - 0.25, side * 0.3062, 0.07)][::int(-side)],
                                  "glass"))
        return parts
    # Hit: one section shoved askew and cracked, the other broken in two with
    # its upper half rolled off toward the camera.
    left = jb_section("jb_section_0", X_CENTRES[0])
    piv = Vector((X_CENTRES[0], 0.0, 0.0))
    transform(left, Matrix.Translation((0.05, -0.35, 0.0)) @ Matrix.Translation(piv)
              @ Matrix.Rotation(math.radians(14.0), 4, "Z") @ Matrix.Translation(-piv))
    parts.append(left)
    stub = jb_section("jb_stub_1", X_CENTRES[1], top=0.33)
    parts.append(stub)
    top = extrude_profile("jb_top_1", [(-0.155, 0.33), (-0.075, JB_H), (0.075, JB_H), (0.155, 0.33)],
                          X_CENTRES[1] - 0.6, X_CENTRES[1] + 0.6, "wall")
    lie = (Matrix.Translation((0.0, -0.55, 0.16)) @ Matrix.Rotation(math.radians(95.0), 4, "X")
           @ Matrix.Translation((0.0, 0.0, -0.33)))
    yaw = Matrix.Translation((X_CENTRES[1], 0.0, 0.0)) @ Matrix.Rotation(math.radians(-9.0), 4, "Z") @ Matrix.Translation((-X_CENTRES[1], 0.0, 0.0))
    transform(top, yaw @ lie)
    parts.append(top)
    for r in range(5):
        sz = 0.06 + 0.08 * kit._jit(r, 41)
        parts.append(kit.box(f"jb_chip_{r}", (sz, sz * 0.8, sz * 0.6),
                             (0.15 + 1.2 * kit._jit(r, 42), -0.25 - 0.8 * kit._jit(r, 43), sz * 0.3), "wall"))
    return parts


BUILDERS = {
    "t_wall": ("T-wall segment", build_t_wall, OUT_T_WALL, OUT_T_WALL_WRECK, SRC_T_WALL),
    "sandbag_wall": ("Sandbag wall segment", build_sandbag_wall, OUT_SANDBAG_WALL, OUT_SANDBAG_WALL_WRECK, SRC_SANDBAG_WALL),
    "sandbag_post": ("Sandbag post", build_sandbag_post, OUT_SANDBAG_POST, OUT_SANDBAG_POST_WRECK, SRC_SANDBAG_POST),
    "concertina_wire": ("Concertina wire segment", build_concertina_wire, *_out("concertina_wire")),
    "earth_berm": ("Earth berm segment", build_earth_berm, *_out("earth_berm")),
    "rubble_barricade": ("Rubble barricade segment", build_rubble_barricade, *_out("rubble_barricade")),
    "jersey_barrier": ("Jersey barrier segment", build_jersey_barrier, *_out("jersey_barrier")),
}


def join_by_role(objs):
    by = {}
    for o in objs:
        role = o.get("rl_role")
        if role not in kit.ROLES:
            raise SystemExit(f"{o.name}: missing or unknown rl_role {role!r}")
        by.setdefault(role, []).append(o)
    out = {}
    for role, group in by.items():
        bpy.ops.object.select_all(action="DESELECT")
        for o in group:
            o.select_set(True)
        bpy.context.view_layer.objects.active = group[0]
        if len(group) > 1:
            bpy.ops.object.join()
        m = bpy.context.view_layer.objects.active
        m.name = m.data.name = role
        m["rl_role"] = role
        out[role] = m
    return out


def export_state(bid, state):
    name, build, out_idle, out_wreck, src = BUILDERS[bid]
    kit.new_scene()
    parts = build(state)
    lo, hi = bounds(parts)
    if state == "wreck" and lo.z < 0.0:
        # A leaning or toppled piece swings a corner under the ground; seat
        # the whole wreck on it rather than bury that corner.
        for o in parts:
            transform(o, Matrix.Translation((0.0, 0.0, -lo.z)))
        lo, hi = bounds(parts)
    if lo.z < -1e-4:
        raise SystemExit(f"[{bid} {state}] geometry under the ground: z {lo.z:.4f}")
    if state == "idle" and (lo.x < -HALF - 1e-3 or hi.x > HALF + 1e-3 or lo.y < -HALF - 1e-3 or hi.y > HALF + 1e-3):
        raise SystemExit(f"[{bid}] standing mesh leaves its tile: x[{lo.x:.3f},{hi.x:.3f}] y[{lo.y:.3f},{hi.y:.3f}]")
    merged = join_by_role(parts)
    for o in merged.values():
        o.data.materials.clear()
    t = tris(merged.values())
    cap = TRI_CAP[bid] if bid in TRI_CAP else TRI_CAP_S2[bid][0 if state == "idle" else 1]
    if t > cap:
        raise SystemExit(f"[{bid} {state}] {t} triangles over the cap {cap}")
    if state == "idle":
        kit.save(src)
    path = out_idle if state == "idle" else out_wreck
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=False, export_apply=True,
        export_yup=True, export_skins=False, export_animations=False, export_extras=True,
        export_materials="NONE", export_copyright=CREDIT.format(name=name),
    )
    lo, hi = bounds(list(merged.values()))
    print(f"[{bid}{'' if state == 'idle' else '_wreck'}] wrote {os.path.relpath(path, REPO)}: {t} tris, "
          f"roles {sorted(merged)}, x[{lo.x:+.2f},{hi.x:+.2f}] y[{lo.y:+.2f},{hi.y:+.2f}] z[{lo.z:+.2f},{hi.z:+.2f}], "
          f"{os.path.getsize(path)} bytes")


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    want = list(BUILDERS) if not argv or argv == ["all"] else argv
    for bid in want:
        if bid not in BUILDERS:
            raise SystemExit(f"unknown barrier {bid!r}; known: {sorted(BUILDERS)}")
        export_state(bid, "idle")
        export_state(bid, "wreck")
