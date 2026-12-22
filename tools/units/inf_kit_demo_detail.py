"""The Combat Engineers' groin apron and plate bag, broken up (GH-2694, numbers sheet GH-2659 sections 4 and 5). Blender only.

The shared v7 parts are NOT edited: this module runs on the FITTED shells `inf_kit_v7` has already placed on each man
(`groin_fit`, `carrier_fit`), for the one team whose Team row sets `break_up`, and ADDS real geometry to the Piece. Every face is
pinned to one of the team's own texels (dust.5 `coyote`, dust.6 `coyote_shade`, olive.3 `olive_dark`): no texture, no material.
Nothing is stitched (a 2-3 mm stitch is under a texel at the garage's plate); the detail reads through ridges and recesses.

Real sizes (the sheet, sections 4 and 5; no part is enlarged):
  apron   0.24 wide at the belt, 0.13 at the tip, 0.20 tall; 15 mm edge binding 3 mm proud; a 0.20 x 0.035 hang flap with one fold
          groove; laser-cut slots, 2 rows x 3, 25 x 8 mm, 38 mm column pitch; two backup tie loops at the top corners
  bag     SAPI-M 0.241 x 0.318 in a bag 0.26 x 0.345; 15 mm binding 3 mm proud up the sides and along the hem (the sheet's closed ring is an open U here: the top run and
          the upper sides cost demo_a 4-8 pierce edges over the ceilings); a 0.11 m lower flap 15 mm proud
          with a 10 mm lip; three rows of 25 mm PALS webbing at 34 mm pitch (9 mm gaps: the bag has no room for real PALS gaps), 2 mm proud, a bar tack every 38 mm; a 0.10 x 0.05
          loop panel; on the back a 0.12 x 0.03 drag handle

Every surface point is read by a ray onto the shell (`Surf`), so the detail conforms to the part and stands its stated height proud
of it. No `mathutils.noise`.
"""
import math

import numpy as np
from mathutils import Vector

import inf_kit_geo as geo

DUST5, DUST6, OLIVE3 = "coyote", "coyote_shade", "olive_dark"

# ---- apron --------------------------------------------------------------------------------------------------------------
APRON_TOP_W, APRON_TIP_W = 0.24, 0.13
APRON_BIND_W, APRON_BIND_H = 0.015, 0.003
APRON_FLAP = dict(w=0.20, h=0.035, proud=0.003, groove=0.004)
APRON_SLOT = dict(w=0.025, h=0.008, pitch=0.038, rows=(0.0625, 0.0925), proud=0.001)   # row z under the apron's top, metres
APRON_LOOP = dict(w=0.014, h=0.024, proud=0.008, u=0.098, z=0.026)
# the shield: half width as a fraction of the top's, by fraction of the height down (0 top .. 1 tip); smooth, corners rounded
SHIELD = ((0.0, 1.0), (0.30, 1.0), (0.55, 0.93), (0.78, 0.78), (0.92, 0.62), (1.0, 0.54))

# ---- plate bag ----------------------------------------------------------------------------------------------------------
BAG_BIND_W, BAG_BIND_H = 0.015, 0.003
BAG_INSET = 0.004                # the binding's outer edge this far inside the carrier's own cut edge
BAG_TOP_DROP = 0.040             # the front's collar edge slopes down to the neck: the binding's top edge stands this far under the shell's highest vertex
BAG_HALF_W = 0.115
BAG_SIDE_RUN = 0.14              # the binding's sides end this far under the collar edge (the top run is dropped: see bag_detail)
BAG_FLAP = dict(h=0.11, w=0.24, proud=0.015, lip=0.010)
BAG_PALS = dict(rows=3, w=0.025, pitch=0.034, span=0.20, proud=0.002, tack=0.038, groove=0.004)
BAG_LOOP = dict(w=0.10, h=0.05, proud=0.001)
BAG_HANDLE = dict(w=0.12, h=0.03, proud=0.008, post=0.012)


def _unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


class Surf:
    """The outer surface of a shell read along `n0` (the way the part faces): `hit(u, z)` is the first surface point met coming
    down -n0 at lateral offset u (along `lat`) and height z, and the outward normal there."""

    def __init__(self, V, T, n0, centre):
        self.bvh = geo.bvh_from(V, T)
        self.n0 = _unit(n0)
        self.lat = _unit(np.cross([0.0, 0.0, 1.0], self.n0))
        self.c = np.asarray(centre, float)

    def hit(self, u, z):
        o = self.c + self.lat * u + np.array([0.0, 0.0, 1.0]) * (z - self.c[2]) + self.n0 * 0.35
        loc, nrm, _i, _d = self.bvh.ray_cast(Vector(o), Vector(-self.n0), 0.8)
        if loc is None:
            raise ValueError(f"no surface under (u {u:.3f}, z {z:.3f})")
        n = np.array(nrm)
        if float(np.dot(n, self.n0)) < 0:
            n = -n
        return np.array(loc), _unit(n)

    def pt(self, u, z, lift=0.0):
        p, n = self.hit(u, z)
        return p + n * lift

    def grid(self, us, zs, lift=0.0):
        return [[self.pt(u, z, lift) for u in us] for z in zs]


#: triangles written by `face`, read by the two entry points (a counter, not a face count: a quad is two)
_TRIS = [0]


def _newell(pts):
    n = np.zeros(3)
    for i in range(len(pts)):
        a, b = pts[i], pts[(i + 1) % len(pts)]
        n += np.array([(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])])
    return n


def face(pc, pts, tex, outward):
    """One face wound so its normal points along `outward`; returns its triangle count (a quad is two)."""
    pts = [np.asarray(p, float) for p in pts]
    if float(np.dot(_newell(pts), outward)) < 0:
        pts = pts[::-1]
    f = pc.face([tuple(p) for p in pts], tex, hint=2)
    k = 0 if f is None else len(pts) - 2
    _TRIS[0] += k
    return k


def sheet(pc, G, tex, outward):
    """A quad grid G[row][col] of 3D points as faces, all facing `outward`."""
    n = 0
    for r in range(len(G) - 1):
        for c in range(len(G[0]) - 1):
            n += face(pc, [G[r][c], G[r][c + 1], G[r + 1][c + 1], G[r + 1][c]], tex, outward)
    return n


def wall(pc, A, B, tex, outward):
    """A strip between two polylines A and B (equal length), as quads."""
    n = 0
    for i in range(len(A) - 1):
        n += face(pc, [A[i], A[i + 1], B[i + 1], B[i]], tex, outward)
    return n


def slab(pc, S, u0, u1, z0, z1, proud, tex, tex_side=None, cols=1, rows=1, lift=0.0, thin=False, breaks=None, col_tex=None):
    """A raised panel on surface S over u in [u0, u1], z in [z0, z1], standing `proud` over the surface (plus `lift`): its top
    face as a `rows` x `cols` grid (or at the u `breaks`, each cell textured by `col_tex`), and four walls down to the surface
    (`thin`: the two long walls are one quad each). Returns its triangle count."""
    tex_side = tex_side or tex
    us = np.array(breaks, float) if breaks is not None else np.linspace(u0, u1, cols + 1)
    cols = len(us) - 1
    zs = np.linspace(z1, z0, rows + 1)
    top = S.grid(us, zs, lift + proud)
    base = S.grid(us, zs, lift)
    n = 0
    for r in range(rows):
        for c in range(cols):
            n += face(pc, [top[r][c], top[r][c + 1], top[r + 1][c + 1], top[r + 1][c]], (col_tex[c] if col_tex else tex), S.n0)
    lat, up = S.lat, np.array([0.0, 0.0, 1.0])
    ci = [0, cols] if thin else range(cols + 1)
    n += wall(pc, [top[0][c] for c in ci], [base[0][c] for c in ci], tex_side, up)
    n += wall(pc, [base[-1][c] for c in ci], [top[-1][c] for c in ci], tex_side, -up)
    n += wall(pc, [base[r][0] for r in range(rows + 1)], [top[r][0] for r in range(rows + 1)], tex_side, -lat)
    n += wall(pc, [top[r][-1] for r in range(rows + 1)], [base[r][-1] for r in range(rows + 1)], tex_side, lat)
    return n


def ridge(pc, S, path, width, height, tex, closed, inward_hint):
    """A raised binding strip along the (u, z) polyline `path`, `width` wide measured inward (towards `inward_hint`, a (u, z)
    point inside the outline), `height` proud: top, outer wall, inner wall."""
    P = [np.array(p, float) for p in path]
    m = len(P)
    inw = []
    for i in range(m):
        a = P[i - 1] if (closed or i > 0) else P[i]
        b = P[(i + 1) % m] if (closed or i < m - 1) else P[i]
        t = _unit(b - a)
        nrm = np.array([-t[1], t[0]])
        if float(np.dot(nrm, np.asarray(inward_hint, float) - P[i])) < 0:
            nrm = -nrm
        inw.append(nrm)
    I = [P[i] + inw[i] * width for i in range(m)]
    top_o = [S.pt(*P[i], height) for i in range(m)]
    top_i = [S.pt(*I[i], height) for i in range(m)]
    srf_o = [S.pt(*P[i]) for i in range(m)]
    srf_i = [S.pt(*I[i]) for i in range(m)]
    n = 0
    rng = range(m) if closed else range(m - 1)
    for i in rng:
        j = (i + 1) % m
        n += face(pc, [top_o[i], top_o[j], top_i[j], top_i[i]], tex, S.n0)
        # outer wall faces away from the strip's interior, inner wall towards it
        mo = (srf_o[i] + srf_o[j]) / 2
        out3 = S.lat * (-(inw[i][0] + inw[j][0])) + np.array([0, 0, 1.0]) * (-(inw[i][1] + inw[j][1]))
        n += face(pc, [srf_o[i], srf_o[j], top_o[j], top_o[i]], DUST6 if tex == DUST6 else tex, out3)
        n += face(pc, [srf_i[j], srf_i[i], top_i[i], top_i[j]], tex, -out3)
    return n


# ============================================================================================================================
# the apron
# ============================================================================================================================

def apron_frame(V, T):
    """(outward normal, centre) of the apron: the area-weighted normal of the triangles that face forward."""
    a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    n = np.cross(b - a, c - a)
    fwd = n[:, 0] > 0
    N = n[fwd].sum(0)
    return _unit(N), V.mean(0)


def shield_warp(V, T, n0, centre):
    """The apron's outline re-cut to a shield (0.24 at the belt, 0.13 at the tip): each vertex's lateral coordinate scaled by SHIELD's
    table at its height, and the vertex put back ON the shell at that coordinate, so the part keeps its curvature round the leg."""
    lat = _unit(np.cross([0.0, 0.0, 1.0], n0))
    zt, zb = float(V[:, 2].max()), float(V[:, 2].min())
    t = (zt - V[:, 2]) / (zb - zt) * -1.0
    f = np.interp(t, [r[0] for r in SHIELD], [r[1] for r in SHIELD])
    u = (V - centre) @ lat
    # Narrow ALONG the shell, not across it: the new vertex is the shell's own surface at the narrower lateral coordinate, at the same
    # height. A plain lateral scale slides the wings sideways off the curve round the leg and into the thigh (GH-2694: demo_a's
    # kneelIn groin_thigh read 92 edges against the ceiling of 84 on a lateral scale, and 84 or under on this).
    S0 = Surf(V, T, n0, centre)
    out = V.copy()
    for i in range(len(V)):
        try:
            out[i] = S0.hit(float(u[i] * f[i]), float(V[i, 2]))[0]
        except ValueError:
            out[i] = V[i] + lat * (u[i] * f[i] - u[i])
    return out, (zt, zb)


def groin_detail(pc, V, T):
    """Add the apron to `pc`: the shield-cut shell, then its break-up. Returns the triangles added over the plain shell."""
    from inf_kit_v7 import add_mesh
    n0, c = apron_frame(V, T)
    Vw, (zt, zb) = shield_warp(V, T, n0, c)
    add_mesh(pc, Vw, T, DUST5)
    _TRIS[0] = 0
    S = Surf(Vw, T, n0, c)
    h = zt - zb
    # the outline: left side down, round the tip, right side up (open at the top, where the flap is)
    def half(z):
        """The shell's own outline at height z: scanned in from outboard until a ray meets it (the mesh's rows are few, so its
        outline is a polyline and a table of the shield's would miss it by a millimetre or two)."""
        for u in np.arange(0.16, 0.0, -0.001):
            try:
                S.hit(u, z)
                return float(u)
            except ValueError:
                continue
        raise ValueError(f"the apron has no surface at height {z:.3f}")
    zs = [zt - 0.040, zt - 0.075, zt - 0.115, zt - 0.150, zb + 0.004]
    inset = 0.003
    left = [(-(half(z) - inset), z) for z in zs]
    right = [((half(z) - inset), z) for z in zs[::-1]]
    # the tip: five points across its bottom edge, the corners radius 0.03 (the first and last on the sides)
    path = left + [(-(half(zb + 0.004) - 0.025), zb + inset)] + [(-0.015, zb + inset), (0.015, zb + inset)] + [((half(zb + 0.004) - 0.025), zb + inset)] + right
    ridge(pc, S, path, APRON_BIND_W, APRON_BIND_H, DUST6, False, (0.0, zt - 0.08))
    # the hang flap: 0.20 x 0.035, one fold groove across its middle (a darker strip laid on its face)
    fl = APRON_FLAP
    slab(pc, S, -fl["w"] / 2, fl["w"] / 2, zt - fl["h"], zt - 0.001, fl["proud"], DUST5, DUST6, cols=3, rows=1)
    zg = zt - fl["h"] / 2
    sheet(pc, S.grid(np.linspace(-fl["w"] / 2, fl["w"] / 2, 4), [zg + fl["groove"] / 2, zg - fl["groove"] / 2], fl["proud"] + 0.0005), DUST6, S.n0)
    # laser-cut slots
    sl = APRON_SLOT
    for r in sl["rows"]:
        for k in (-1, 0, 1):
            u = k * sl["pitch"]
            slab(pc, S, u - sl["w"] / 2, u + sl["w"] / 2, zt - r - sl["h"] / 2, zt - r + sl["h"] / 2, sl["proud"], DUST6, DUST6)
    # the backup tie loops at the top corners
    lp = APRON_LOOP
    for s in (-1, 1):
        u = s * lp["u"]
        slab(pc, S, u - lp["w"] / 2, u + lp["w"] / 2, zt - lp["z"] - lp["h"] / 2, zt - lp["z"] + lp["h"] / 2, lp["proud"], OLIVE3, OLIVE3, lift=fl["proud"])
    return _TRIS[0]


# ============================================================================================================================
# the plate bag
# ============================================================================================================================

def carrier_bag_box(V, T, centre_hint=None):
    """The plate bag's own box: the rear/front extent is the carrier's; its lateral centre line and its hem and collar heights."""
    return float(V[:, 2].min()), float(V[:, 2].max())


def bag_detail(pc, V, T, centre, z_hem, z_collar, handle=True):
    """Add the plate bag's break-up to `pc`: binding and flap, PALS and loop panel on the front, the drag handle on the back.
    `centre` is the figure's lateral centre line (a point), `z_hem`/`z_collar` the bag's own bottom and top. `handle` False leaves the
    back bare: the man who wears the firing-cable reel (demo_a) has it hanging over the spot, 8 mm proud of the back."""
    c = np.asarray(centre, float)
    Sf = Surf(V, T, np.array([1.0, 0.0, 0.0]), c)
    Sb = Surf(V, T, np.array([-1.0, 0.0, 0.0]), c)
    _TRIS[0] = 0
    hw = BAG_HALF_W
    z0, z1 = z_hem + BAG_INSET + 0.005, z_collar - BAG_TOP_DROP
    # each edge broken to follow the shell's curve
    def seg(a, b, k):
        return [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k) for i in range(k)]
    # An open U: the hem and the two sides up to BAG_SIDE_RUN under the collar. The closed ring of the sheet (chamfered corners and
    # a collar edge) put 4-8 forearm and upper-arm edges over the pierce ceilings of demo_a (fire, kneel, pinned: the arms cross the
    # chest at 1.31-1.38 m), so the top run and the upper sides are dropped (GH-2694, the manager's rule: a new part adds no pierce).
    pts = seg((-hw, z1 - BAG_SIDE_RUN), (-hw, z0), 5) + seg((-hw, z0), (hw, z0), 5) + seg((hw, z0), (hw, z1 - BAG_SIDE_RUN), 5) + [(hw, z1 - BAG_SIDE_RUN)]
    ridge(pc, Sf, pts, BAG_BIND_W, BAG_BIND_H, DUST6, False, (0.0, (z0 + z1) / 2))
    # the lower flap: 0.24 x 0.11 above the binding, standing 15 mm proud, its top lip 10 mm
    fl = BAG_FLAP
    f_z0 = z0 + BAG_BIND_W + 0.004
    f_z1 = f_z0 + fl["h"]
    slab(pc, Sf, -fl["w"] / 2, fl["w"] / 2, f_z0, f_z1 - fl["lip"], fl["proud"], DUST5, DUST6, cols=6, rows=1)
    slab(pc, Sf, -fl["w"] / 2, fl["w"] / 2, f_z1 - fl["lip"], f_z1, fl["proud"] + 0.004, DUST6, DUST6, cols=6, rows=1)
    # PALS: three rows of 25 mm webbing, 25 mm between them, above the flap; a bar tack (a groove) every 38 mm
    pl = BAG_PALS
    nt = int(pl["span"] // pl["tack"])
    step = pl["span"] / nt
    breaks, ctex = [-pl["span"] / 2], []
    for k in range(nt):
        a0 = -pl["span"] / 2 + k * step
        breaks += [a0 + step - pl["groove"], a0 + step]
        ctex += [DUST5, DUST6]
    breaks, ctex = breaks[:-1], ctex[:-1]       # the last groove is the strip's end
    for r in range(pl["rows"]):
        zc = f_z1 + 0.008 + pl["w"] / 2 + r * pl["pitch"]
        slab(pc, Sf, 0, 0, zc - pl["w"] / 2, zc + pl["w"] / 2, pl["proud"], DUST5, DUST6, breaks=breaks, col_tex=ctex, thin=True)
    # the loop panel, top centre: between the top PALS row and the binding (the bag is 0.345 tall: 0.11 flap + 0.093 PALS leaves 0.05)
    lp = BAG_LOOP
    p_top = f_z1 + 0.008 + (pl["rows"] - 1) * pl["pitch"] + pl["w"]
    zl0, zl1 = p_top + 0.002, z1 - BAG_BIND_W - 0.002
    slab(pc, Sf, -lp["w"] / 2, lp["w"] / 2, zl0, zl1, lp["proud"], DUST6, DUST6)
    # the back drag handle: a bar between two posts, 8 mm off the back at the collar
    if not handle:
        return _TRIS[0]
    hd = BAG_HANDLE
    zh = z1 - 0.045
    for s in (-1, 1):
        u = s * (hd["w"] / 2 - hd["post"] / 2)
        slab(pc, Sb, u - hd["post"] / 2, u + hd["post"] / 2, zh - hd["h"], zh, hd["proud"], OLIVE3, OLIVE3)
    slab(pc, Sb, -hd["w"] / 2 + hd["post"], hd["w"] / 2 - hd["post"], zh - hd["h"] / 2, zh, hd["proud"], OLIVE3, OLIVE3, lift=0.0)
    return _TRIS[0]
