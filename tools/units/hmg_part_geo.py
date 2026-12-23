"""The Heavy MG Team's gun, tripod and ammunition box as triangle lists (GH-2802 plan sections 4 and 5).

No `bpy` here: `hmg_part.py` turns these lists into Blender objects, and `python3 tools/units/hmg_part_geo.py`
prints the triangle counts and the area of each material without a Blender run.

Real metres, in BLENDER axes: +X the muzzle, +Y the gun's LEFT, +Z up. The glTF exporter turns (x, y, z) into
(x, z, -y), so the plan's "+Z is the gun's right" is this file's -Y.

A piece is a list of triangles `(a, b, c, material, smooth)`, wound counter-clockwise from outside.

Sizes and their sources (plan section 4.1): [S] sourced, [E] estimate.
"""
import math

# ---------------------------------------------------------------- the gun, about its socket (the foot of the pin)
MUZZLE_X = 1.100          # [S] 1.625 m long, divided about the trunnion by estimate
REAR_X = -0.525           # [S]
BORE_Z = 0.195            # [E]
TRUNNION_Z = 0.135        # [E]
BRAKE_LEN, BRAKE_R = 0.14, 0.035     # [E] photo 6
GRIP_LEN, GRIP_R = 0.11, 0.017       # [E] photo 6
GRIP_X, GRIP_HALF_SPAN = -0.50, 0.10  # [E] 0.20 m apart
FIN_COUNT, FIN_R, FIN_T = 14, 0.034, 0.012   # [E] photos 4 and 6
FIN_X = (0.14, 0.74)
BARREL_R = 0.022                     # [E]
YOKE_W = 0.20                        # [E] photos 4 and 6
PIN_R, PIN_LEN = 0.020, 0.060        # [E] 40 mm across, 60 mm long
BOX_L, BOX_W, BOX_H = 0.36, 0.11, 0.25   # [E] photos 3 and 9
RING_R = 0.060                       # [E] 0.12 m across
FEED = (-0.05, 0.07, 0.215)          # [E] on the left (photo 9)
BARREL_HOLD = (0.55, 0.0, BORE_Z)    # where the gunner's right hand takes the barrel on the march

# ---------------------------------------------------------------- the tripod, about the ground under its socket
SOCKET_Z = 1.205          # bore 1.40 m [E] photo 1
HEAD_Z = 1.10             # [E] photo 1
FOOT_R = 0.70             # [E] photo 1
LEG_R = 0.0225            # [E] 45 mm tube
LEG_BEARINGS = (180.0, 60.0, -60.0)  # one to the rear (photo 1), glTF x/z

# ---------------------------------------------------------------- the spare box and the belt, about the same point
BOX_FROM_SOCKET = (-0.25, 0.55)       # where the box stands: behind the socket, on the gun's left (+Y)
#: the belt's line, a cubic from the feed (the gun sits SOCKET_Z up): out and forward, then hanging back into the box
BELT_FROM = (FEED[0], FEED[1], SOCKET_Z + FEED[2])
BELT_OUT = (0.14, 0.34, SOCKET_Z + FEED[2])
BELT_DOWN = (0.05, 0.62, 0.90)
BELT_TO = (BOX_FROM_SOCKET[0], BOX_FROM_SOCKET[1], BOX_H - 0.01)
BELT_STEPS = 12                        # links along it; no single rounds
BELT_W, BELT_T = 0.08, 0.012           # across (along the bore), and thin seen from the front
BELT_BRASS = 0.028                     # of the width, the rear edge: the cases showing past the dark steel links
BELT_HOLD_AT = 0.47                    # how far along the line the loader's hand takes it


# ---------------------------------------------------------------- primitives

def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _mul(a, s):
    return (a[0] * s, a[1] * s, a[2] * s)


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def _unit(a):
    n = math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])
    return (a[0] / n, a[1] / n, a[2] / n)


def box(x, y, z, mat, top=None):
    """An axis box from (lo, hi) pairs. `top` gives the +Z face its own material."""
    v = [(x[i], y[j], z[k]) for k in (0, 1) for j in (0, 1) for i in (0, 1)]
    faces = (((0, 2, 3, 1), mat), ((4, 5, 7, 6), top or mat), ((0, 1, 5, 4), mat),
             ((2, 6, 7, 3), mat), ((0, 4, 6, 2), mat), ((1, 3, 7, 5), mat))
    out = []
    for (a, b, c, d), m in faces:
        out += [(v[a], v[b], v[c], m, False), (v[a], v[c], v[d], m, False)]
    return out


def tube(p0, p1, r, n, mat, caps=None, phase=0.0):
    """A capped `n`-sided cylinder from p0 to p1: 4n - 4 triangles. `caps` gives the ends their own material."""
    axis = _unit(_sub(p1, p0))
    side = _unit(_cross(axis, (0.0, 0.0, 1.0) if abs(axis[2]) < 0.9 else (0.0, 1.0, 0.0)))
    up = _cross(axis, side)
    ring = []
    for i in range(n):
        a = phase + 2.0 * math.pi * i / n
        ring.append(_add(_mul(side, r * math.cos(a)), _mul(up, r * math.sin(a))))
    a0 = [_add(p0, o) for o in ring]
    a1 = [_add(p1, o) for o in ring]
    out = []
    for i in range(n):
        j = (i + 1) % n
        out += [(a0[i], a0[j], a1[j], mat, True), (a0[i], a1[j], a1[i], mat, True)]
    for i in range(1, n - 1):
        out.append((a0[0], a0[i + 1], a0[i], caps or mat, False))
        out.append((a1[0], a1[i], a1[i + 1], caps or mat, False))
    return out


def torus(centre, axis, big, small, n_big, n_small, mat):
    """2 * n_big * n_small triangles about `axis`."""
    axis = _unit(axis)
    side = _unit(_cross(axis, (0.0, 0.0, 1.0) if abs(axis[2]) < 0.9 else (0.0, 1.0, 0.0)))
    up = _cross(axis, side)

    def at(i, k):
        a = 2.0 * math.pi * i / n_big
        b = 2.0 * math.pi * k / n_small
        radial = _add(_mul(side, math.cos(a)), _mul(up, math.sin(a)))
        return _add(centre, _add(_mul(radial, big + small * math.cos(b)), _mul(axis, small * math.sin(b))))

    out = []
    for i in range(n_big):
        for k in range(n_small):
            p, q = at(i, k), at(i + 1, k)
            r, s = at(i + 1, k + 1), at(i, k + 1)
            out += [(p, q, r, mat, True), (p, r, s, mat, True)]
    return out


# ---------------------------------------------------------------- the gun

def cradle():
    half = YOKE_W / 2
    t = tube((0, 0, 0), (0, 0, PIN_LEN), PIN_R, 10, "steel")
    t += box((-0.04, 0.04), (-half, half), (0.060, 0.085), "steel")
    for s in (-1, 1):
        t += box((-0.025, 0.025), tuple(sorted((s * (half - 0.022), s * half))), (0.085, 0.160), "steel")
        t += tube((0, s * 0.046, TRUNNION_Z), (0, s * half, TRUNNION_Z), 0.012, 8, "crest")
    t += tube((-0.040, -0.068, 0.100), (-0.028, -0.068, 0.100), 0.030, 10, "steel", caps="crest")        # elevation wheel
    t += box((0.040, 0.060), (-0.020, 0.020), (0.060, 0.100), "steel")                                 # stop
    t += tube((0.040, 0.050, 0.0725), (0.055, 0.050, 0.0725), 0.008, 6, "crest")                        # clamp screw
    return t


def gun():
    """Receiver, feed cover, finned barrel, gas tube, muzzle brake, sights and the grip frame (not the grips)."""
    t = []
    t += box((-0.44, 0.08), (-0.0475, 0.0475), (0.140, 0.250), "steel")                 # receiver
    t += box((-0.18, 0.06), (-0.055, 0.055), (0.250, 0.285), "steel", top="crest")      # feed cover
    t += box((-0.08, -0.02), (0.055, 0.072), (0.204, 0.228), "recess")                  # feed tray, left
    t += box((-0.12, 0.00), (-0.049, -0.0475), (0.175, 0.210), "recess")                # ejection port, right
    t += box((-0.34, -0.26), (-0.062, -0.0475), (0.205, 0.220), "crest")                # charging handle
    for x in (-0.40, -0.20):                                                            # side rivets
        for y in ((-0.050, -0.0475), (0.0475, 0.050)):
            t += box((x, x + 0.018), y, (0.150, 0.166), "crest")
    # barrel nut, finned barrel, plain barrel
    t += tube((0.08, 0, BORE_Z), (FIN_X[0], 0, BORE_Z), 0.030, 10, "steel", caps="crest")
    t += tube((FIN_X[0], 0, BORE_Z), (FIN_X[1], 0, BORE_Z), BARREL_R, 10, "recess")     # seen between the fins
    gap = (FIN_X[1] - FIN_X[0] - FIN_COUNT * FIN_T) / (FIN_COUNT - 1)
    for i in range(FIN_COUNT):
        x = FIN_X[0] + i * (FIN_T + gap)
        t += tube((x, 0, BORE_Z), (x + FIN_T, 0, BORE_Z), FIN_R, 10, "crest", caps="steel")
    brake_x = MUZZLE_X - BRAKE_LEN
    t += tube((FIN_X[1], 0, BORE_Z), (brake_x, 0, BORE_Z), BARREL_R, 10, "steel")
    t += tube((brake_x, 0, BORE_Z), (brake_x + 0.040, 0, BORE_Z), BRAKE_R, 10, "steel")
    t += tube((brake_x + 0.040, 0, BORE_Z), (MUZZLE_X - 0.045, 0, BORE_Z), BARREL_R, 10, "recess")  # the slots
    t += tube((MUZZLE_X - 0.045, 0, BORE_Z), (MUZZLE_X, 0, BORE_Z), BRAKE_R, 10, "steel", caps="recess")
    # gas tube and block under the barrel
    t += tube((0.08, 0, BORE_Z - 0.050), (0.70, 0, BORE_Z - 0.050), 0.014, 8, "steel")
    t += box((0.70, 0.74), (-0.020, 0.020), (BORE_Z - 0.068, BORE_Z - 0.020), "steel")
    # front sight with its two ears, rear sight
    t += box((0.915, 0.928), (-0.004, 0.004), (BORE_Z + BARREL_R, 0.268), "steel")
    for y in ((-0.016, -0.011), (0.011, 0.016)):
        t += box((0.905, 0.938), y, (BORE_Z + 0.015, 0.272), "steel")
    t += box((-0.140, -0.115), (-0.022, 0.022), (0.285, 0.298), "steel")
    t += box((-0.132, -0.124), (-0.014, 0.014), (0.298, 0.320), "crest")
    # the grip frame: back plate, two cross bars, and a short bar above and below each grip
    t += box((REAR_X, REAR_X + 0.010), (-0.050, 0.050), (0.160, 0.230), "steel")
    t += box((REAR_X + 0.010, -0.44), (-0.012, 0.012), (0.183, 0.207), "steel")
    top, bot = BORE_Z + GRIP_LEN / 2, BORE_Z - GRIP_LEN / 2
    for z in ((top, top + 0.010), (bot - 0.010, bot)):
        t += box((-0.470, -0.450), (-GRIP_HALF_SPAN - 0.012, GRIP_HALF_SPAN + 0.012), z, "steel")
        for s in (-1, 1):
            t += box((GRIP_X - 0.012, -0.470), tuple(sorted((s * GRIP_HALF_SPAN - 0.012, s * GRIP_HALF_SPAN + 0.012))), z, "steel")
    return t


def grip(side):
    """`side` +1 is the gunner's left hand (Blender +Y), -1 the right."""
    y = side * GRIP_HALF_SPAN
    return tube((GRIP_X, y, BORE_Z - GRIP_LEN / 2), (GRIP_X, y, BORE_Z + GRIP_LEN / 2), GRIP_R, 8, "wood")


def ring():
    """The anti-aircraft ring, on an arm off the feed cover's left."""
    t = torus((-0.02, 0.085, 0.375), (1.0, 0.0, 0.0), RING_R - 0.004, 0.004, 12, 3, "steel")
    t += box((-0.026, -0.014), (0.050, 0.090), (0.270, 0.320), "steel")
    return t


def gun_pieces():
    return {"cradle__weapon": cradle(), "gun__weapon": gun(), "grip_l__wood": grip(1), "grip_r__wood": grip(-1),
            "ring__weapon": ring()}


# ---------------------------------------------------------------- the tripod

def _bearing(deg, r, z):
    """A point `r` out on a glTF x/z bearing (glTF +z is Blender -y)."""
    a = math.radians(deg)
    return (r * math.cos(a), -r * math.sin(a), z)


def _tripod(legs, head, post, column, collar, wheel):
    """One set of parts, placed either way. `legs` is ((top, foot), ...), the rest are tube end pairs."""
    t = tube(post[0], post[1], 0.030, 10, "olive", caps="steel")
    t += tube(head[0], head[1], 0.070, 12, "olive")
    t += tube(column[0], column[1], 0.015, 8, "olive")
    t += tube(collar[0], collar[1], 0.030, 8, "olive")
    t += tube(wheel[0], wheel[1], 0.055, 8, "olive", caps="dust")
    hub = _mul(_add(collar[0], collar[1]), 0.5)
    for top, foot in legs:
        axis = _unit(_sub(foot, top))
        mid = _add(top, _mul(_sub(foot, top), 0.5))
        t += tube(top, foot, LEG_R, 8, "olive")
        t += tube(_sub(mid, _mul(axis, 0.03)), _add(mid, _mul(axis, 0.03)), 0.030, 8, "olive")
        t += tube(hub, mid, 0.012, 6, "olive")
        lug = _add(top, _mul(axis, 0.04))
        t += box((lug[0] - 0.028, lug[0] + 0.028), (lug[1] - 0.028, lug[1] + 0.028), (lug[2] - 0.028, lug[2] + 0.028), "olive")
    return t


def _pads(centres, size_x, size_y, size_z):
    t = []
    for cx, cy, cz in centres:
        t += box((cx - size_x / 2, cx + size_x / 2), (cy - size_y / 2, cy + size_y / 2), (cz, cz + size_z), "dust")
        t += box((cx - size_x / 4, cx + size_x / 4), (cy - size_y / 4, cy + size_y / 4), (cz + size_z, cz + size_z + 0.02), "olive")
    return t


def tripod_spread():
    legs = [(_bearing(b, 0.06, HEAD_Z - 0.02), _bearing(b, FOOT_R, 0.035)) for b in LEG_BEARINGS]
    t = _tripod(legs,
                head=((0, 0, HEAD_Z - 0.04), (0, 0, HEAD_Z + 0.02)),
                post=((0, 0, HEAD_Z), (0, 0, SOCKET_Z)),
                column=((0, 0, 0.56), (0, 0, HEAD_Z - 0.04)),
                collar=((0, 0, 0.52), (0, 0, 0.58)),
                wheel=((0.0, 0.0, HEAD_Z - 0.075), (0.0, 0.0, HEAD_Z - 0.060)))
    return t + _pads([_bearing(b, FOOT_R, 0.0) for b in LEG_BEARINGS], 0.09, 0.09, 0.02)


#: The folded tripod's own frame: the head at the origin's -X end, the feet toward +X.
FOLD_LEG_LEN = 1.23
FOLD_OFFSETS = tuple((0.036 * math.cos(math.radians(a)), 0.036 * math.sin(math.radians(a))) for a in (90, 210, 330))


def tripod_folded():
    legs = [((0.05, y, z), (0.05 + FOLD_LEG_LEN, y, z)) for y, z in FOLD_OFFSETS]
    t = _tripod(legs,
                head=((-0.02, 0, 0), (0.04, 0, 0)),
                post=((-0.125, 0, 0), (-0.02, 0, 0)),
                column=((0.04, 0, 0), (0.60, 0, 0)),
                collar=((0.56, 0, 0), (0.62, 0, 0)),
                wheel=((0.075, 0.0, 0.0), (0.090, 0.0, 0.0)))
    return t + _pads([(0.05 + FOLD_LEG_LEN, y, z - 0.01) for y, z in FOLD_OFFSETS], 0.02, 0.05, 0.02)


def spare_box():
    """On the ground, its long side along X, its latches on the -Y face."""
    half_l, half_w = BOX_L / 2, BOX_W / 2
    t = box((-half_l, half_l), (-half_w, half_w), (0.0, BOX_H - 0.020), "olive")
    t += box((-half_l, half_l), (-half_w, half_w), (BOX_H - 0.020, BOX_H), "olive", top="dust")
    t += box((-0.04, 0.04), (-0.020, 0.020), (BOX_H, BOX_H + 0.015), "olive")
    for x in ((-0.11, -0.08), (0.08, 0.11)):
        t += box(x, (-half_w - 0.005, -half_w), (BOX_H - 0.055, BOX_H - 0.010), "steel")
    return t


def belt_at(t):
    u = 1.0 - t
    return tuple(u * u * u * BELT_FROM[k] + 3 * u * u * t * BELT_OUT[k] + 3 * u * t * t * BELT_DOWN[k]
                 + t * t * t * BELT_TO[k] for k in range(3))


def belt():
    """One strip from the feed to the box on the ground, hanging loose: dark steel links, a row of brass along its rear
    edge. The two ends are open, one inside the receiver and one inside the box."""
    rings = []
    for i in range(BELT_STEPS + 1):
        u = i / BELT_STEPS
        d = _unit(_sub(belt_at(min(1.0, u + 1e-3)), belt_at(max(0.0, u - 1e-3))))
        w = _unit(_sub((1.0, 0.0, 0.0), _mul(d, d[0])))
        n = _cross(d, w)
        p = belt_at(u)
        across = (-BELT_W / 2, -BELT_W / 2 + BELT_BRASS, BELT_W / 2)
        rings.append((w, n, [[_add(p, _add(_mul(w, a), _mul(n, s * BELT_T / 2))) for a in across] for s in (-1, 1)]))
    t = []

    def quad(a, b, c, e, out, mat):
        if _dot(_cross(_sub(b, a), _sub(c, a)), out) < 0:
            a, b, c, e = e, c, b, a
        t.extend([(a, b, c, mat, False), (a, c, e, mat, False)])

    for i in range(BELT_STEPS):
        (w, n, (lo, hi)), (_, _, (lo2, hi2)) = rings[i], rings[i + 1]
        brass = "brass" if i % 2 == 0 else "dust"
        for face, face2, out in ((lo, lo2, _mul(n, -1.0)), (hi, hi2, n)):
            quad(face[0], face[1], face2[1], face2[0], out, brass)
            quad(face[1], face[2], face2[2], face2[1], out, "steel")
        quad(lo[0], hi[0], hi2[0], lo2[0], _mul(w, -1.0), brass)
        quad(lo[2], hi[2], hi2[2], lo2[2], w, "steel")
    return t


def tripod_pieces():
    return {"spread__charge": tripod_spread(), "folded__charge": tripod_folded(), "box__charge": spare_box(),
            "belt__weapon": belt()}


# ---------------------------------------------------------------- the tile's layout

TILE_PX = 1024
#: material -> (x0, y0, x1, y1) pixels, y down. `hmg_part_tile.py` paints them; `hmg_part.py` maps faces into them.
REGIONS = {
    "steel": (0, 0, 256, 512), "crest": (256, 0, 512, 512), "recess": (512, 0, 768, 512), "brass": (768, 0, 1024, 512),
    "olive": (0, 512, 256, 1024), "dust": (256, 512, 512, 1024), "wood": (512, 512, 768, 1024),
    "spare": (768, 512, 1024, 1024),
}


def area(tri):
    a, b, c = tri[0], tri[1], tri[2]
    n = _cross(_sub(b, a), _sub(c, a))
    return 0.5 * math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2])


def main():
    for label, pieces in (("dshk", gun_pieces()), ("tripod", tripod_pieces())):
        for name, tris in pieces.items():
            xs, ys, zs = ([v[k] for t in tris for v in t[:3]] for k in (0, 1, 2))
            print(f"{label} {name:16} {len(tris):5} tris  x {min(xs):+.3f}..{max(xs):+.3f}  y {min(ys):+.3f}..{max(ys):+.3f}  z {min(zs):+.3f}..{max(zs):+.3f}")
    by_mat = {}
    for name, tris in gun_pieces().items():
        if name.endswith("__weapon"):
            for t in tris:
                by_mat[t[3]] = by_mat.get(t[3], 0.0) + area(t)
    total = sum(by_mat.values())
    print("weapon-role area shares: " + ", ".join(f"{m} {100 * a / total:.1f}%" for m, a in sorted(by_mat.items())) + f" of {total:.3f} m2")


if __name__ == "__main__":
    main()
