"""The Observer Team's binoculars, neck strap, radio set and whip as triangle lists (GH-2803 plan section 5.1).

No `bpy` here: `observer_kit_part.py` turns these lists into Blender objects, and
`python3 tools/units/observer_kit_part_geo.py` prints the triangle counts and each material's area without Blender.

Real metres in BLENDER axes: +X forward, +Y the man's LEFT, +Z up (the glTF exporter turns (x, y, z) into
(x, z, -y), so glTF +Z is his anatomical right). The binoculars are in their own frame, the origin between the
eyepieces. The strap and everything on the radio man are in their man's frame, the origin on the ground under him,
fitted to the B3 figure's torso (his back runs from x -0.15 to -0.197 between 1.0 and 1.43 up; his chest reaches 0.14).

A piece is a list of triangles `(a, b, c, material, smooth)`, wound counter-clockwise from outside.

Sizes and their sources (plan section 5.1): [S] sourced, [E] estimate.
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
from hmg_part_geo import _add, _cross, _dot, _mul, _sub, _unit, area, box, tube  # noqa: E402

# ---------------------------------------------------------------- binoculars, 7x50 class
BINO_L, BINO_W, BINO_D = 0.180, 0.190, 0.070   # [E] photo 3, scaled against the hand
OBJECTIVE_R = BINO_D / 2                       # a hexagon with corners up and down: 61 mm across its flats
EYEPIECE_R = 0.024                             # [E] photo 3
BARREL_Y = BINO_W / 2 - OBJECTIVE_R * math.sqrt(3) / 2
BRIDGE_X, BRIDGE_Z = (0.070, 0.125), (0.000, 0.016)

# ---------------------------------------------------------------- the radio set, R-159 class [S], photo 8
SET_D, SET_W, SET_H = 0.180, 0.305, 0.410      # [S] 305 x 180 x 410 mm
SET_FRONT = -0.205                             # the plane against his back
SET_BASE = 1.060                               # [E] it rides high: top at the nape (photo 7)
KNOB_H = 0.015                                 # part of the 410
RIB = 0.006                                    # part of the 180; 3 mm of it on each side is part of the 305
CASE_TOP = SET_BASE + SET_H - KNOB_H
BEVEL = 0.020

# ---------------------------------------------------------------- the whip
WHIP_L = 1.200                                 # the brief
WHIP_BASE_D, WHIP_TIP_D = 0.016, 0.008         # [E] photos 8 and 9
FLEX_L, FLEX_D = 0.060, 0.028                  # [E] photo 9
WHIP_LEAN = math.radians(8.0)                  # back
SOCKET = (-0.340, -0.115, CASE_TOP + 0.020)    # the set's top right corner: the whip's foot


def frustum(p0, p1, r0, r1, n, mat, cap0=None, cap1=None, phase=0.0):
    """An `n`-sided cone section from p0 (radius r0) to p1 (r1): 2n triangles, plus n - 2 for each cap named."""
    axis = _unit(_sub(p1, p0))
    side = _unit(_cross(axis, (0.0, 0.0, 1.0) if abs(axis[2]) < 0.9 else (0.0, 1.0, 0.0)))
    up = _cross(axis, side)
    dirs = [_add(_mul(side, math.cos(a)), _mul(up, math.sin(a))) for a in (phase + 2.0 * math.pi * i / n for i in range(n))]
    a0 = [_add(p0, _mul(d, r0)) for d in dirs]
    a1 = [_add(p1, _mul(d, r1)) for d in dirs]
    out = []
    for i in range(n):
        j = (i + 1) % n
        out += [(a0[i], a0[j], a1[j], mat, True), (a0[i], a1[j], a1[i], mat, True)]
    for i in range(1, n - 1):
        if cap0:
            out.append((a0[0], a0[i + 1], a0[i], cap0, False))
        if cap1:
            out.append((a1[0], a1[i], a1[i + 1], cap1, False))
    return out


def quad(a, b, c, e, out, mat):
    """Two triangles of a flat quad, wound to face `out`."""
    if _dot(_cross(_sub(b, a), _sub(c, a)), out) < 0:
        a, b, c, e = e, c, b, a
    return [(a, b, c, mat, False), (a, c, e, mat, False)]


def ribbon(points, widths, half_w, thick, mat):
    """A flat band through `points`, `widths[i]` the direction across it there: an outer and an inner face a segment."""
    rows = []
    for i, p in enumerate(points):
        d = _unit(_sub(points[min(i + 1, len(points) - 1)], points[max(i - 1, 0)]))
        w = _unit(_sub(widths[i], _mul(d, _dot(widths[i], d))))
        n = _cross(d, w)
        rows.append((n, [_add(p, _add(_mul(w, a * half_w), _mul(n, s * thick / 2))) for s in (-1, 1) for a in (-1, 1)]))
    t = []
    for (n, lo), (_, hi) in zip(rows, rows[1:]):
        t += quad(lo[2], lo[3], hi[3], hi[2], n, mat)
        t += quad(lo[0], lo[1], hi[1], hi[0], _mul(n, -1.0), mat)
    return t


# ---------------------------------------------------------------- the binoculars and their strap

def barrel(side):
    """`side` +1 is his left (Blender +Y). The eyepiece at x 0, the objective at x BINO_L."""
    y = side * BARREL_Y
    return frustum((0.0, y, 0.0), (BINO_L, y, 0.0), EYEPIECE_R, OBJECTIVE_R, 6, "body", cap0="body", cap1="rim",
                   phase=math.pi / 2)


def bridge():
    """The four faces seen between the barrels; its ends are inside them."""
    (x0, x1), (z0, z1), y = BRIDGE_X, BRIDGE_Z, BARREL_Y
    t = quad((x0, -y, z1), (x1, -y, z1), (x1, y, z1), (x0, y, z1), (0, 0, 1), "body")
    t += quad((x0, -y, z0), (x1, -y, z0), (x1, y, z0), (x0, y, z0), (0, 0, -1), "body")
    t += quad((x0, -y, z0), (x0, y, z0), (x0, y, z1), (x0, -y, z1), (-1, 0, 0), "body")
    t += quad((x1, -y, z0), (x1, y, z0), (x1, y, z1), (x1, -y, z1), (1, 0, 0), "body")
    return t


#: a short loop at the collar (plan section 6.1): back of his neck, round its sides, down to the top of his chest.
#: (x, y from the neck's own middle, z), Blender; the neck sits 33 mm to his left of his root
NECK_Y = 0.033
STRAP_PATH = ((-0.085, 0.000, 1.478), (-0.062, 0.072, 1.476), (-0.012, 0.097, 1.468), (0.042, 0.087, 1.440),
              (0.090, 0.062, 1.390), (0.130, 0.030, 1.305))
#: how far toward his left (+y) and up (+z) each point of the path goes from there: the glasses hang on the LEFT of his
#: chest, where his rifle at the low ready does not run through them (`observer_team_build.BINOS_HUNG_AT`)
STRAP_HUNG_SHIFT = ((0.0, 0.0), (0.0, 0.0), (0.0, 0.0), (0.02, 0.0), (0.06, 0.03), (0.10, 0.08))


def strap():
    t = []
    for s in (-1, 1):
        points = [(x, NECK_Y + s * y + left, z + up) for (x, y, z), (left, up) in zip(STRAP_PATH, STRAP_HUNG_SHIFT)]
        t += ribbon(points, [(0.0, 1.0, 0.0)] * len(points), 0.010, 0.003, "strap")
    return t


# ---------------------------------------------------------------- the set, its harness and handset

def rib(x, y, z, crest):
    """A rib on the case: only the face looking `crest` is worn to the lighter paint."""
    out = []
    for a, b, c, _, smooth in box(x, y, z, "case"):
        n = _unit(_cross(_sub(b, a), _sub(c, a)))
        out.append((a, b, c, "edge" if _dot(n, crest) > 0.99 else "case", smooth))
    return out


def case():
    """The case: an upright eight-sided prism (bevelled edges), ribs on its back and sides, a top panel, two knobs."""
    x0, x1 = SET_FRONT - SET_D + RIB, SET_FRONT
    half = SET_W / 2 - RIB / 2
    ring = ((x0 + BEVEL, -half), (x1 - BEVEL, -half), (x1, -half + BEVEL), (x1, half - BEVEL),
            (x1 - BEVEL, half), (x0 + BEVEL, half), (x0, half - BEVEL), (x0, -half + BEVEL))
    low = [(x, y, SET_BASE) for x, y in ring]
    high = [(x, y, CASE_TOP) for x, y in ring]
    mid = ((x0 + x1) / 2, 0.0)
    t = []
    for i in range(8):
        j = (i + 1) % 8
        out = ((ring[i][0] + ring[j][0]) / 2 - mid[0], (ring[i][1] + ring[j][1]) / 2 - mid[1], 0.0)
        bevelled = ring[i][0] != ring[j][0] and ring[i][1] != ring[j][1]
        t += quad(low[i], low[j], high[j], high[i], out, "edge" if bevelled else "case")
    for i in range(1, 7):
        t.append((low[0], low[i + 1], low[i], "case", False))
        t.append((high[0], high[i], high[i + 1], "case", False))
    for z in (1.110, 1.190, 1.270, 1.350):                       # the back's ribs
        t += rib((x0 - RIB, x0), (-half + BEVEL, half - BEVEL), (z, z + 0.022), (-1, 0, 0))
    for s in (-1, 1):                                             # two a side
        for z in (1.150, 1.310):
            t += rib((x0 + 0.030, x1 - 0.030), tuple(sorted((s * half, s * (half + RIB / 2)))), (z, z + 0.022), (0, s, 0))
    t += box((x0 + 0.015, x1 - 0.015), (-half + 0.020, half - 0.020), (CASE_TOP, CASE_TOP + 0.004), "top")
    for y in (0.030, 0.095):                                      # two knobs, on his left
        t += tube((x0 + 0.075, y, CASE_TOP), (x0 + 0.075, y, CASE_TOP + KNOB_H), 0.018, 8, "case", caps="edge")
    return t


def fittings():
    """Bare metal: the antenna socket and four latches."""
    x, y, z = SOCKET
    t = frustum((x, y, CASE_TOP), (x, y, z), 0.022, 0.015, 6, "fit", cap1="fitrecess")
    half = SET_W / 2 - RIB / 2
    for s in (-1, 1):
        for lx in (SET_FRONT - 0.135, SET_FRONT - 0.070):
            xs, out = (lx, lx + 0.028), s * (half + RIB / 2)
            z0, z1 = CASE_TOP - 0.060, CASE_TOP - 0.020
            t += quad((xs[0], out, z0), (xs[1], out, z0), (xs[1], out, z1), (xs[0], out, z1), (0, s, 0), "fit")
            t += quad((xs[0], s * half, z1), (xs[1], s * half, z1), (xs[1], out, z1), (xs[0], out, z1), (0, 0, 1), "fitcrest")
            t += quad((xs[0], s * half, z0), (xs[1], s * half, z0), (xs[1], out, z0), (xs[0], out, z0), (0, 0, -1), "fitrecess")
    return t


#: a shoulder strap, from the set's front face over his shoulder, down his chest, round his side and back to the set.
#: (x, distance from his middle, z, the direction across the band there)
_ACROSS, _UP = (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)
HARNESS_PATH = (
    (-0.207, 0.095, 1.430, _ACROSS), (-0.125, 0.098, 1.450, _ACROSS), (-0.052, 0.100, 1.448, _ACROSS),
    (0.012, 0.100, 1.425, _ACROSS), (0.068, 0.100, 1.375, _ACROSS), (0.108, 0.100, 1.300, _ACROSS),
    (0.136, 0.102, 1.210, _ACROSS), (0.141, 0.108, 1.140, _ACROSS), (0.120, 0.140, 1.090, _UP),
    (-0.010, 0.190, 1.085, _UP), (-0.207, 0.135, 1.095, _UP),
)


def harness():
    t = []
    for s in (-1, 1):
        t += ribbon([(x, s * y, z) for x, y, z, _ in HARNESS_PATH], [w for _, _, _, w in HARNESS_PATH], 0.019, 0.005, "strap")
    return t


def handset():
    """Clipped to his left strap (Blender +Y), with a cord back to the set."""
    t = box((0.140, 0.172), (0.082, 0.128), (1.175, 1.300), "body")
    cord = [(0.152, 0.110, 1.175), (0.110, 0.160, 1.100), (-0.060, 0.205, 1.070), (-0.230, 0.150, 1.120)]
    t += ribbon(cord, [_UP] * len(cord), 0.005, 0.006, "whip")
    return t


# ---------------------------------------------------------------- the whip

def whip_dir():
    return (-math.sin(WHIP_LEAN), 0.0, math.cos(WHIP_LEAN))


def whip_at(s):
    return _add(SOCKET, _mul(whip_dir(), s))


def whip(thicken=1.0):
    """`thicken` is for the comparison picture only (the manager, 23 Dec): the team's own whip is the real one."""
    mid = 0.62
    r = lambda d: d / 2 * thicken                                  # noqa: E731
    half_d = WHIP_BASE_D - (WHIP_BASE_D - WHIP_TIP_D) * (mid - FLEX_L) / (WHIP_L - FLEX_L)
    t = tube(SOCKET, whip_at(FLEX_L), r(FLEX_D), 8, "body")
    t += frustum(whip_at(FLEX_L), whip_at(mid), r(WHIP_BASE_D), r(half_d), 8, "whip")
    t += frustum(whip_at(mid), whip_at(WHIP_L), r(half_d), r(WHIP_TIP_D), 8, "whip", cap1="whip")
    return t


def binocular_pieces():
    return {"binos__charge": barrel(1) + barrel(-1) + bridge(), "strap__charge": strap()}


def radio_pieces(whip_thicken=1.0):
    return {"set__charge": case(), "harness__charge": harness(), "handset__charge": handset(),
            "fittings__metal": fittings(), "whip__charge": whip(whip_thicken)}


# ---------------------------------------------------------------- the tile's layout

TILE_W, TILE_H = 512, 1024
_NAMES = ("body", "rim", "case", "edge", "top", "strap", "whip", "fit", "fitcrest", "fitrecess")
#: material -> (x0, y0, x1, y1) pixels, y down: two columns of five
REGIONS = {name: ((i % 2) * 256, (i // 2) * 204, (i % 2) * 256 + 256, (i // 2) * 204 + 204) for i, name in enumerate(_NAMES)}


def main():
    total = 0
    for label, pieces in (("binoculars", binocular_pieces()), ("radio", radio_pieces())):
        for name, tris in pieces.items():
            xs, ys, zs = ([v[k] for t in tris for v in t[:3]] for k in (0, 1, 2))
            total += len(tris)
            print(f"{label} {name:16} {len(tris):5} tris  x {min(xs):+.3f}..{max(xs):+.3f}  y {min(ys):+.3f}..{max(ys):+.3f}  z {min(zs):+.3f}..{max(zs):+.3f}")
    print(f"the kit: {total} triangles")
    for name in ("fittings__metal", "set__charge"):
        tris = radio_pieces()[name]
        by_mat = {}
        for t in tris:
            by_mat[t[3]] = by_mat.get(t[3], 0.0) + area(t)
        whole = sum(by_mat.values())
        print(f"{name} area shares: " + ", ".join(f"{m} {100 * a / whole:.1f}%" for m, a in sorted(by_mat.items())) + f" of {whole:.4f} m2")


if __name__ == "__main__":
    main()
