"""Export the GH-1438 E2 compound gate, built in Blender from code: two types,
`compound_gate` (a gate across x, 2x1 tiles) and `compound_gate_ns` (a gate across z, 1x2 tiles),
each a standing and a wreck GLB, zero materials, 0 Meshy credits.

    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --python tools/buildings/export_gate.py -- all
    ... -- compound_gate | compound_gate_ns

Writes `art/meshes/buildings/<id>.glb` and `<id>_wreck.glb`, and the standing scene as
`art/src/buildings/<id>.blend` (the mesh's `.blend` source; the wreck is a pure function of the same
script, so it has no second source).

THE NUMBERS (the lead-approved sheet, GH-1438 comment 7073921969): 3,000 triangles standing, 2,500 wreck, no
LOD1, zero materials. The standing mesh is the gate SHUT, centred on the footprint, standing on z = 0. The
mesh stays inside the 6 m x 3 m footprint on purpose: `building-fit.ts` shrinks a mesh that overruns its
plot, and a gate drawn 12% small is a gate that no longer meets its posts. So the posts' OUTER faces are at
x = +-3.0, the hinge pins at x = +-2.6 and each leaf is 2.5 m long (the proxy's 2.7 m leaf hinged at
+-3.0 describes a gate 6.8 m wide with its posts; this one is 6.0 m wide with them).

ROLES. The vocabulary is the building one, closed in `kit.ROLES` and `building-mesh-role.ts`; the sheet's
`gate_paint` / `gate_steel` / `post` do not exist as roles, so they map onto the eight that do:
  * `wall`  -- the painted steel: leaf frames, plates, braces, ribs, chevrons. A `wall` mesh takes the TYPE's own
              `color` (`signal.1`), so the leaves are the new signal ramp, from `data/structures.json`.
  * `metal` -- hinges, pins, the drop bolt, the cross-bar, rivets, latch and socket (gunmetal.2 slice).
  * `rust`  -- weld scale and bleed under the hinges and the bottom rail (terracotta.0).
  * `dome`  -- the concrete posts, plinths and the sill (the limestone slice; the role has no dome here).
`trim`, `roof`, `wood` and `glass` are unused. No `glass` means `building_facing.py` has no front to judge,
and says so (the gate is symmetric front to back).

DIRECTION. glTF is Y-up with forward +X: Blender +Y becomes glTF -Z. The leaves OPEN toward Blender +Y
(glTF -z) in `compound_gate`, which is `gate-mesh.ts`'s `OUTWARD` for a gate across x. `compound_gate_ns` is
the same build turned -90 deg about Blender z, so it runs along Blender y and opens toward Blender +X
(glTF +x), `gate-mesh.ts`'s direction for a gate across z.

THE WRECK, per the sheet: the leaves twisted, one down, outline damage only (no holes), and a destroyed
gate stays OPEN. The left leaf has dropped off its upper hinge and lies leaning across the apron, bent and
twisted; the right leaf hangs open on its hinges, twisted along its length with its latch corner crumpled
down; the right post leans and has lost its cap's corner; the cross-bar lies on the ground.

DETERMINISM: no `random`, no `mathutils.noise`; every jitter is `kit._jit`.
"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, TOOLS)
sys.path.insert(0, HERE)

import kit  # noqa: E402

REPO = os.path.dirname(TOOLS)
OUT_DIR = os.path.join(REPO, "art", "meshes", "buildings")
SRC_DIR = os.path.join(REPO, "art", "src", "buildings")
# Spelled out so `tools/src/mesh_ownership.test.ts` and a reader can see which files this script writes.
OUT_GATE = os.path.join(OUT_DIR, "compound_gate.glb")
OUT_GATE_WRECK = os.path.join(OUT_DIR, "compound_gate_wreck.glb")
OUT_GATE_NS = os.path.join(OUT_DIR, "compound_gate_ns.glb")
OUT_GATE_NS_WRECK = os.path.join(OUT_DIR, "compound_gate_ns_wreck.glb")
SRC_GATE = os.path.join(SRC_DIR, "compound_gate.blend")
SRC_GATE_NS = os.path.join(SRC_DIR, "compound_gate_ns.blend")

CREDIT = ("Compound gate (GH-1438 E2): {name} -- built in Blender from code "
          "(tools/buildings/export_gate.py, tools/buildings/kit.py), project original")

#: The sheet's budgets (a hard cap each) and how close the build must come to them.
TRI_CAP = {"idle": 3000, "wreck": 2500}
TRI_FLOOR = {"idle": 2700, "wreck": 2200}

# --- the gate, metres, gate across x, opening toward +y ------------------------------------------
POST_OUT = 3.0           # the posts' outer faces (the footprint edge)
POST_W = 0.40            # along x
POST_D = 0.50            # along y
POST_H = 3.00            # shaft
HINGE_X = POST_OUT - POST_W   # 2.60: the hinge pin axis, on the post's inner face
LEAF_LEN = 2.50          # hinge pin to latch edge
LEAF_Z0, LEAF_Z1 = 0.12, 2.80   # leaf bottom (clear of the sill) and leaf top (the sheet's 2.8 m)
LEAF_T = 0.12            # frame depth (y)
PLATE_T = 0.05
STILE_W = 0.14
RAIL_W = 0.16            # top rail height
SKID_W = 0.22            # bottom rail height
OPEN_RAD = math.radians(95.0)


class Part:
    """A bag of triangles/quads for one role, in whatever frame the caller is building in."""

    def __init__(self):
        self.v = []
        self.f = []

    def add(self, verts, faces):
        o = len(self.v)
        self.v.extend(verts)
        self.f.extend(tuple(i + o for i in f) for f in faces)

    def ntris(self):
        return sum(len(f) - 2 for f in self.f)


class Acc:
    """role -> Part, with the shape emitters. Leaf-local frame: x along the leaf from the hinge pin,
    z up, y through the thickness."""

    def __init__(self):
        self.parts = {}

    def part(self, role):
        return self.parts.setdefault(role, Part())

    def bar(self, role, p0, p1, w, d, n, y=0.0):
        """A bar from (x0, z0) to (x1, z1) in the leaf plane: `w` wide in that plane, `d` deep in y (centred on
        `y`), cut into `n` segments along its length so a wreck can bend it. Capped at both ends."""
        (x0, z0), (x1, z1) = p0, p1
        L = math.hypot(x1 - x0, z1 - z0)
        ux, uz = (x1 - x0) / L, (z1 - z0) / L
        nx, nz = -uz, ux
        rings = []
        for i in range(n + 1):
            t = i / n
            cx, cz = x0 + (x1 - x0) * t, z0 + (z1 - z0) * t
            rings.append([
                (cx + nx * w / 2, y - d / 2, cz + nz * w / 2),
                (cx - nx * w / 2, y - d / 2, cz - nz * w / 2),
                (cx - nx * w / 2, y + d / 2, cz - nz * w / 2),
                (cx + nx * w / 2, y + d / 2, cz + nz * w / 2),
            ])
        verts, faces = [], []
        for r in rings:
            verts.extend(r)
        for i in range(n):
            a, b = 4 * i, 4 * (i + 1)
            for k in range(4):
                k2 = (k + 1) % 4
                faces.append((a + k, a + k2, b + k2, b + k))
        faces.append((3, 2, 1, 0))
        e = 4 * n
        faces.append((e, e + 1, e + 2, e + 3))
        self.part(role).add(verts, faces)

    def plate(self, role, x0, x1, z0, z1, t, nx, nz):
        """A subdivided slab (nx by nz quads a face), `t` thick centred on y = 0."""
        verts, faces = [], []
        for side, y in enumerate((-t / 2, t / 2)):
            for j in range(nz + 1):
                for i in range(nx + 1):
                    verts.append((x0 + (x1 - x0) * i / nx, y, z0 + (z1 - z0) * j / nz))
        W = nx + 1
        base = (nz + 1) * W
        for j in range(nz):
            for i in range(nx):
                a = j * W + i
                faces.append((a, a + 1, a + 1 + W, a + W))                       # y-: normal -y
                b = base + a
                faces.append((b, b + W, b + 1 + W, b + 1))                       # y+: normal +y
        for i in range(nx):                                                       # bottom, top edges
            faces.append((i, base + i, base + i + 1, i + 1))
            top = nz * W + i
            faces.append((top, top + 1, base + top + 1, base + top))
        for j in range(nz):                                                       # hinge, latch edges
            a = j * W
            faces.append((a, a + W, base + a + W, base + a))
            c = j * W + nx
            faces.append((c, base + c, base + c + W, c + W))
        self.part(role).add(verts, faces)

    def cyl(self, role, centre, r, h, seg=8, axis="z", cap_bottom=True):
        """An upright (axis z) or through-the-leaf (axis y) cylinder. `centre` is the centre of its base."""
        cx, cy, cz = centre
        ring = []
        for i in range(seg):
            a = 2 * math.pi * i / seg
            ring.append((math.cos(a) * r, math.sin(a) * r))
        verts = []
        for hh in (0.0, h):
            for (u, w) in ring:
                if axis == "z":
                    verts.append((cx + u, cy + w, cz + hh))
                else:
                    verts.append((cx + u, cy + hh, cz + w))
        faces = []
        flip = axis == "y"
        for i in range(seg):
            j = (i + 1) % seg
            q = (i, j, seg + j, seg + i)
            faces.append(q[::-1] if flip else q)
        top = tuple(range(seg, 2 * seg))
        faces.append(top[::-1] if flip else top)
        bot = tuple(range(seg - 1, -1, -1))
        faces.append(bot[::-1] if flip else bot)
        self.part(role).add(verts, faces)

    def prism(self, role, quad, y0, y1):
        """A parallelogram (four (x, z) points) extruded from y0 to y1, closed."""
        verts = [(x, y0, z) for x, z in quad] + [(x, y1, z) for x, z in quad]
        faces = [(3, 2, 1, 0), (4, 5, 6, 7)]
        for i in range(4):
            j = (i + 1) % 4
            faces.append((i, j, 4 + j, 4 + i))
        self.part(role).add(verts, faces)

    def flat_bar(self, role, p0, p1, w, z0, z1):
        """A bar lying in the ground plane from (x, y) p0 to p1, `w` wide, from z0 to z1."""
        (x0, y0), (x1, y1) = p0, p1
        L = math.hypot(x1 - x0, y1 - y0)
        nx, ny = -(y1 - y0) / L * w / 2, (x1 - x0) / L * w / 2
        v = [(x0 + nx, y0 + ny, z0), (x0 - nx, y0 - ny, z0), (x1 - nx, y1 - ny, z0), (x1 + nx, y1 + ny, z0),
             (x0 + nx, y0 + ny, z1), (x0 - nx, y0 - ny, z1), (x1 - nx, y1 - ny, z1), (x1 + nx, y1 + ny, z1)]
        f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        self.part(role).add(v, f)

    def box(self, role, lo, hi):
        (x0, y0, z0), (x1, y1, z1) = lo, hi
        v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
             (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
        f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        self.part(role).add(v, f)


# ---------------------------------------------------------------------------------------------
# the leaf, in its own frame (hinge pin at the origin, leaf along +x, z up)
# ---------------------------------------------------------------------------------------------

def build_leaf(acc, which, spec):
    """One leaf's parts. `which` is "bolt" for the leaf carrying the drop bolt and "catch" for the other.
    `spec` carries the tunable detail counts."""
    x0 = 0.06                      # past the hinge barrel
    x1 = LEAF_LEN
    nxp, nzp = spec["plate"]

    # painted steel (role wall): perimeter, plate, brace, stiffener ribs
    acc.bar("wall", (x0 + STILE_W / 2, LEAF_Z0), (x0 + STILE_W / 2, LEAF_Z1), STILE_W, LEAF_T, 8)          # hinge stile
    acc.bar("wall", (x1 - STILE_W / 2, LEAF_Z0), (x1 - STILE_W / 2, LEAF_Z1), STILE_W, LEAF_T, 8)          # latch stile
    acc.bar("wall", (x0, LEAF_Z1 - RAIL_W / 2), (x1, LEAF_Z1 - RAIL_W / 2), RAIL_W, LEAF_T, spec["rail_n"])  # top rail
    acc.bar("wall", (x0, LEAF_Z0 + SKID_W / 2), (x1, LEAF_Z0 + SKID_W / 2), SKID_W, LEAF_T + 0.02, spec["rail_n"])  # skid
    acc.plate("wall", x0 + STILE_W, x1 - STILE_W, LEAF_Z0 + SKID_W, LEAF_Z1 - RAIL_W, PLATE_T, nxp, nzp)
    # the diagonal brace, proud of the plate on both faces, hinge foot to latch head
    bx0, bz0 = x0 + STILE_W, LEAF_Z0 + SKID_W
    bx1, bz1 = x1 - STILE_W, LEAF_Z1 - RAIL_W
    acc.bar("wall", (bx0 + 0.05, bz0 + 0.05), (bx1 - 0.05, bz1 - 0.05), 0.15, LEAF_T + 0.02, spec["brace_n"])
    # two stiffener ribs behind the brace, one each side of it, on the +y (outer) face
    for z in spec["ribs"]:
        acc.bar("wall", (x0 + STILE_W, z), (x1 - STILE_W, z), 0.07, PLATE_T + 0.07, 8)

    # hazard chevrons on the skid's apron face: a signal-painted gate with a dark chevron band
    cz0, cz1 = LEAF_Z0 + 0.03, LEAF_Z0 + SKID_W - 0.03
    n_chev = spec["chevrons"]
    span = (x1 - STILE_W) - (x0 + STILE_W) - 0.2
    step = span / n_chev
    for i in range(n_chev):
        xa = x0 + STILE_W + 0.1 + i * step
        quad = [(xa, cz0), (xa + step * 0.5, cz0), (xa + step * 0.5 + 0.10, cz1), (xa + 0.10, cz1)]
        acc.prism("metal", quad, LEAF_T / 2 + 0.002, LEAF_T / 2 + 0.016)
        acc.prism("metal", quad, -LEAF_T / 2 - 0.016, -LEAF_T / 2 - 0.002)

    # steel: three hinge barrels with straps, pin caps
    for z in spec["hinges"]:
        acc.cyl("metal", (0.0, 0.0, z - 0.14), 0.062, 0.28, seg=8)
        acc.cyl("metal", (0.0, 0.0, z + 0.14), 0.040, 0.035, seg=6)
        acc.bar("metal", (0.0, z), (0.62, z), 0.13, LEAF_T + 0.06, 2)
    # rivet rows down both stiles and along the skid and the top rail, both faces
    for (rx, rz) in spec["rivets"]:
        acc.cyl("metal", (rx, LEAF_T / 2, rz), 0.022, 0.018, seg=spec["rivet_seg"], axis="y")
        acc.cyl("metal", (rx, -LEAF_T / 2 - 0.018, rz), 0.022, 0.018, seg=spec["rivet_seg"], axis="y")

    # weld scale / bleed: thin rust plates under each strap and along the skid
    for z in spec["hinges"][1:]:
        acc.box("rust", (0.10, LEAF_T / 2 + 0.002, z - 0.40), (0.18, LEAF_T / 2 + 0.014, z - 0.17))
    acc.box("rust", (0.35, LEAF_T / 2 + 0.002, LEAF_Z0 + 0.01), (0.95, LEAF_T / 2 + 0.012, LEAF_Z0 + 0.06))
    acc.box("rust", (1.55, LEAF_T / 2 + 0.002, LEAF_Z0 + 0.01), (2.05, LEAF_T / 2 + 0.012, LEAF_Z0 + 0.055))

    if which == "bolt":
        # the drop bolt: a rod through two guides on the latch stile, handle at the top, tip dropping to the sill socket
        gx = x1 - STILE_W / 2
        acc.cyl("metal", (gx, LEAF_T / 2 + 0.04, 0.04), 0.024, 1.15, seg=8)
        for gz in (0.34, 0.82):
            acc.box("metal", (gx - 0.05, LEAF_T / 2, gz), (gx + 0.05, LEAF_T / 2 + 0.085, gz + 0.06))
        acc.bar("metal", (gx, 1.19), (gx - 0.16, 1.19), 0.035, 0.04, 2, y=LEAF_T / 2 + 0.04)
    else:
        # the catch: a keeper plate and the cross-bar's stub, at the latch stile
        gx = x1 - STILE_W / 2
        acc.box("metal", (gx - 0.07, LEAF_T / 2, 1.26), (gx + 0.07, LEAF_T / 2 + 0.045, 1.52))
        acc.box("metal", (gx - 0.06, -LEAF_T / 2 - 0.045, 1.26), (gx + 0.06, -LEAF_T / 2, 1.52))


SPEC_IDLE = {
    "plate": (8, 8), "rail_n": 4, "brace_n": 8, "ribs": (0.95, 2.05), "chevrons": 4,
    "hinges": (0.46, 1.46, 2.46),
    "rivets": [(0.13, z) for z in (0.62, 1.30, 1.98)] +
              [(LEAF_LEN - 0.13, z) for z in (0.62, 1.30, 1.98)] +
              [(x, 2.73) for x in (0.60, 1.25, 1.90)],
    "rivet_seg": 4,
}
SPEC_WRECK = {
    "plate": (6, 7), "rail_n": 5, "brace_n": 8, "ribs": (0.95, 2.05), "chevrons": 3,
    "hinges": (0.46, 1.46, 2.46),
    "rivets": [(0.13, z) for z in (0.62, 1.98)] + [(LEAF_LEN - 0.13, z) for z in (0.62, 1.98)],
    "rivet_seg": 4,
}


# ---------------------------------------------------------------------------------------------
# deformations (leaf-local), for the wreck
# ---------------------------------------------------------------------------------------------

def deform_hanging(p, k):
    """The right leaf: hung open, twisted along its length, sagging at the latch end, the latch's top corner
    crumpled down. `k` is the wreck's sign for the twist."""
    x, y, z = p
    s = max(0.0, min(1.0, x / LEAF_LEN))
    # twist about the leaf's bottom edge axis, growing toward the latch end
    ang = k * math.radians(17.0) * s * s
    dz = z - LEAF_Z0
    y2 = y * math.cos(ang) - dz * math.sin(ang)
    z2 = LEAF_Z0 + y * math.sin(ang) + dz * math.cos(ang)
    # sag: the free end drops
    z2 -= 0.20 * s * s
    # the latch top corner crumples down and in
    hx = max(0.0, (x - (LEAF_LEN - 0.85)) / 0.85)
    hz = max(0.0, (z - (LEAF_Z1 - 0.95)) / 0.95)
    c = (hx * hz) ** 1.4
    z2 -= 0.55 * c
    y2 += 0.10 * c
    return (x, y2, max(z2, 0.0))


def deform_fallen(p):
    """The left leaf: dropped off its upper hinge, leaning on the ground along its bottom edge, bent through its
    middle and twisted. Rolls about the bottom edge by 66 deg so the top lies toward -y in leaf-local terms."""
    x, y, z = p
    s = x / LEAF_LEN
    dz = z - LEAF_Z0
    roll = math.radians(66.0) + math.radians(7.0) * math.sin(s * math.pi)      # the middle lies flatter
    y2 = y * math.cos(roll) - dz * math.sin(roll)
    z2 = LEAF_Z0 + y * math.sin(roll) + dz * math.cos(roll)
    # bent: the middle bows toward +y (away from where it leans), the end twists up
    y2 += 0.16 * math.sin(s * math.pi) * (dz / (LEAF_Z1 - LEAF_Z0))
    z2 += 0.12 * s * s
    # the latch top corner is folded
    hx = max(0.0, (x - (LEAF_LEN - 0.7)) / 0.7)
    hz = max(0.0, (z - (LEAF_Z1 - 0.8)) / 0.8)
    c = (hx * hz) ** 1.3
    y2 += 0.30 * c
    z2 = max(z2, 0.0) + 0.0
    return (x, y2, z2)


# ---------------------------------------------------------------------------------------------
# placing the leaves and the posts, in the gate frame (Blender: x along the gate, +y the opening side)
# ---------------------------------------------------------------------------------------------

def place_leaf(acc, side, open_rad, deform=None, extra_yaw=0.0):
    """Instance a leaf-local `acc` into world parts. side -1 = the left leaf (hinge at -HINGE_X, extends +x),
    +1 = the right (mirrored). The leaf opens toward +y: left rotates by +open, right by -open."""
    out = {}
    for role, part in acc.parts.items():
        verts = []
        for p in part.v:
            q = deform(p) if deform else p
            x, y, z = q
            # leaf-local -> hinged world: mirror for the right leaf, rotate about the pin
            mx = x * (-side)            # left (side -1): +x ; right (+1): -x
            ang = open_rad * (-side)    # left: +open, right: -open
            wx = mx * math.cos(ang) - y * math.sin(ang)
            wy = mx * math.sin(ang) + y * math.cos(ang)
            verts.append((wx + side * HINGE_X, wy, z))
        faces = part.f if side == -1 else [f[::-1] for f in part.f]    # the mirror flips winding
        out[role] = (verts, faces)
    return out


def build_posts(state, lean=False):
    """Posts, plinths, caps, hinge lugs, the sill, the socket and the cross-bar, gate frame. role -> Part."""
    a = Acc()
    for side in (-1, 1):
        lo_x, hi_x = (POST_OUT - POST_W, POST_OUT) if side == 1 else (-POST_OUT, -POST_OUT + POST_W)
        cx = (lo_x + hi_x) / 2

        def wide(e):
            """The post's x span widened by `e` on its INNER side only: nothing leaves the footprint."""
            return (lo_x - e, hi_x) if side == 1 else (lo_x, hi_x + e)

        sub = Acc()
        sub.box("dome", (wide(0.04)[0], -POST_D / 2 - 0.05, 0.0), (wide(0.04)[1], POST_D / 2 + 0.05, 0.26))      # plinth
        sub.box("dome", (lo_x, -POST_D / 2, 0.26), (hi_x, POST_D / 2, POST_H))                                    # shaft
        sub.box("dome", (wide(0.03)[0], -POST_D / 2 - 0.04, POST_H), (wide(0.03)[1], POST_D / 2 + 0.04, POST_H + 0.10))  # cap slab
        zb, zt = POST_H + 0.10, POST_H + 0.20
        b0, b1 = wide(0.0)[0] + 0.03, wide(0.0)[1] - 0.03
        pv = [(b0, -POST_D / 2, zb), (b1, -POST_D / 2, zb), (b1, POST_D / 2, zb), (b0, POST_D / 2, zb),
              (cx - 0.05, -0.05, zt), (cx + 0.05, -0.05, zt), (cx + 0.05, 0.05, zt), (cx - 0.05, 0.05, zt)]
        pf = [(3, 2, 1, 0), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)]
        sub.part("dome").add(pv, pf)
        sub.box("dome", (wide(0.02)[0], -POST_D / 2 - 0.02, 1.55), (wide(0.02)[1], POST_D / 2 + 0.02, 1.64))     # a stone band
        inner = lo_x if side == 1 else hi_x
        sgn = -1 if side == 1 else 1
        for z in SPEC_IDLE["hinges"]:                                                                              # hinge lugs
            ax, bx = sorted((inner, inner + sgn * 0.06))
            sub.box("metal", (ax, -0.09, z - 0.17), (bx, 0.09, z + 0.17))
        if lean and side == 1:
            sub = lean_post(sub, cx)
        for role, part in sub.parts.items():
            a.part(role).add(part.v, part.f)
    a.box("dome", (-HINGE_X, -0.26, 0.0), (HINGE_X, 0.26, 0.05))                                                   # the sill
    if state == "idle":
        a.box("metal", (-0.23, 0.04, 0.05), (-0.11, 0.16, 0.07))        # the drop-bolt socket, under the left latch edge
        a.flat_bar("metal", (-0.30, 0.0), (0.30, 0.0), 0.075, 1.355, 1.43)   # the cross-bar across the centre gap
    else:
        a.flat_bar("metal", (-0.9, 0.55), (-0.25, 1.05), 0.075, 0.05, 0.125)  # the cross-bar, fallen on the sill
    return a.parts


def lean_post(sub, cx):
    """The right post of the wreck: leans 9 deg outward (+y) about its base, cap chipped. In place, deterministic."""
    out = Acc()
    ang = math.radians(9.0)
    for role, part in sub.parts.items():
        verts = []
        for (x, y, z) in part.v:
            y2 = y + z * math.sin(ang)
            z2 = z * math.cos(ang)
            # the cap's outer corner is gone: pull the top inboard and down
            if z > POST_H + 0.05 and x > cx:
                z2 -= 0.18
                x -= 0.10
            verts.append((x, y2, z2))
        out.part(role).add(verts, part.f)
    return out


# ---------------------------------------------------------------------------------------------
# assembling, rotating, exporting
# ---------------------------------------------------------------------------------------------

def make_objects(role_geo, name, yaw):
    """Blender objects from {role: (verts, faces)}, one per (role, group) -- turned by `yaw` about z."""
    objs = []
    m = Matrix.Rotation(yaw, 4, "Z")
    for role, (verts, faces) in role_geo.items():
        if not faces:
            continue
        ob = kit._mesh(f"{name}_{role}", [tuple(m @ Vector(v)) for v in verts], faces, role)
        objs.append(ob)
    return objs


def merge(*geos):
    out = {}
    for g in geos:
        for role, (v, f) in g.items():
            ov, of = out.setdefault(role, ([], []))
            o = len(ov)
            ov.extend(v)
            of.extend(tuple(i + o for i in face) for face in f)
    return out


def parts_geo(parts):
    return {role: (list(p.v), list(p.f)) for role, p in parts.items()}


def build_state(state):
    """The whole gate for `state`, gate frame, as {role: (verts, faces)}."""
    spec = SPEC_IDLE if state == "idle" else SPEC_WRECK
    bolt, catch = Acc(), Acc()
    build_leaf(bolt, "bolt", spec)
    build_leaf(catch, "catch", spec)
    if state == "idle":
        left = place_leaf(bolt, -1, 0.0)
        right = place_leaf(catch, +1, 0.0)
    else:
        left = place_leaf(bolt, -1, OPEN_RAD, deform=deform_fallen)
        right = place_leaf(catch, +1, OPEN_RAD, deform=lambda p: deform_hanging(p, 1.0))
    posts = parts_geo(build_posts(state, lean=(state == "wreck")))
    return merge(left, right, posts)


def tri_count(objs):
    return sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)


def bounds(objs):
    pts = [o.matrix_world @ v.co for o in objs for v in o.data.vertices]
    return (Vector([min(p[i] for p in pts) for i in range(3)]),
            Vector([max(p[i] for p in pts) for i in range(3)]))


def join_by_role(objs):
    by = {}
    for o in objs:
        by.setdefault(o["rl_role"], []).append(o)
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
        m.data.materials.clear()
        out[role] = m
    return out


def recalc_normals(objs):
    import bmesh
    for o in objs:
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(o.data)
        bm.free()
        o.data.update()


BUILDERS = {
    "compound_gate": ("Compound Gate", 0.0, OUT_GATE, OUT_GATE_WRECK, SRC_GATE),
    "compound_gate_ns": ("Compound Gate (north-south)", -math.pi / 2, OUT_GATE_NS, OUT_GATE_NS_WRECK, SRC_GATE_NS),
}


def export_state(bid, state):
    name, yaw, out_idle, out_wreck, src = BUILDERS[bid]
    kit.new_scene()
    geo = build_state(state)
    objs = make_objects(geo, bid, yaw)
    # Closed meshes with consistent outward normals, whatever order a builder wound them in.
    recalc_normals(objs)
    lo, hi = bounds(objs)
    if lo.z < -1e-4:
        raise SystemExit(f"[{bid} {state}] geometry under the ground: z {lo.z:.4f}")
    merged = join_by_role(objs)
    t = tri_count(merged.values())
    if t > TRI_CAP[state]:
        raise SystemExit(f"[{bid} {state}] {t} triangles over the cap {TRI_CAP[state]}")
    if t < TRI_FLOOR[state]:
        raise SystemExit(f"[{bid} {state}] {t} triangles is under the floor {TRI_FLOOR[state]}: the budget is for detail")
    lo, hi = bounds(list(merged.values()))
    if state == "idle":
        # An idle gate stays inside its own footprint, or `building-fit.ts` shrinks it.
        ex, ey = (hi.x - lo.x, hi.y - lo.y)
        w, d = (6.0, 3.0) if yaw == 0.0 else (3.0, 6.0)
        if ex > w + 1e-3 or ey > d + 1e-3:
            raise SystemExit(f"[{bid}] standing mesh {ex:.3f} x {ey:.3f} overruns its {w} x {d} footprint")
        kit.save(src)
    path = out_idle if state == "idle" else out_wreck
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=False, export_apply=True,
        export_yup=True, export_skins=False, export_animations=False, export_extras=True,
        export_materials="NONE", export_copyright=CREDIT.format(name=name),
    )
    print(f"[{bid}{'' if state == 'idle' else '_wreck'}] wrote {os.path.relpath(path, REPO)}: {t} tris, "
          f"roles {sorted(merged)}, x[{lo.x:+.2f},{hi.x:+.2f}] y[{lo.y:+.2f},{hi.y:+.2f}] z[{lo.z:+.2f},{hi.z:+.2f}], "
          f"{os.path.getsize(path)} bytes")


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    want = list(BUILDERS) if not argv or argv == ["all"] else argv
    for bid in want:
        if bid not in BUILDERS:
            raise SystemExit(f"unknown gate {bid!r}; known: {sorted(BUILDERS)}")
        export_state(bid, "idle")
        export_state(bid, "wreck")
