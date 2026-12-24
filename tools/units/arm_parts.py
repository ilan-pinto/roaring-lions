"""The surrender's arm parts (GH-2817): a sleeved upper arm, a sleeved forearm and a shoulder cap, as closed
shells in plain numpy. No bpy, no noise, nothing random. `export_open_arm_lib.py` writes them, with the open
hand of `hands.py`, to `art/parts/hands/open_arm_lib.glb`.

Everything is built at the reference stature (`hands.REF_STATURE`, 1.778 m); a figure of stature S takes every
part at the uniform scale S / 1.778 about its own origin.

FRAMES (anatomical RIGHT; the left is the mirror, winding flipped)
  upperarm  origin the shoulder pivot, +Y to the elbow (0, UPPER_M, 0), -Z the side the elbow folds toward
            (+Z the point of the elbow). Mirror in x.
  forearm   origin the elbow, +Y to the wrist (0, FOREARM_M, 0): the hand's own axes (+Z dorsal, -X thumb for a
            right hand), so `inf_open_*` sits at (0, FOREARM_M, 0) with no rotation. Mirror in x.
  cap       the figure's REST axes (+X forward, +Y up, +Z the figure's right), origin the shoulder pivot; it rides
            the torso (spine) bone, not the arm. Mirror in z. Its outline is measured per figure (`CAPS`).

UV is PATCH-LOCAL, 0..1: the integrator stretches it over the team's sleeve rectangle, as `sleevePatchUv` does.
u mirrors around the circumference (no seam), v runs from the proximal end to the distal (cap: inside to outside).
"""
import math

import numpy as np

UPPER_M = 0.3262             # 0.310 m on a 1.69 m figure
FOREARM_M = 0.268            # ANSUR radiale to stylion, at the reference; 0.255 m on a 1.69 m figure
ELBOW_R = (0.049, 0.047)     # the round elbow: upper arm, forearm (2 mm apart, so the two never z-fight)
OVERLAP = 1.0                # each sleeve runs past the elbow pivot by OVERLAP x its radius (1 = a hemisphere)
SIDES = 9
CAP_SIDES = 10
ARM_CAP = 700                # one arm: upper + forearm + hand + cap

#: The shoulder cap per figure, per ANATOMICAL side, metres on the figure itself (stature in `STATURE`):
#: half-widths toward the front and back, half-heights up and down, the outward depth, and the outline's centre
#: (x forward, y up) from the pivot. Fitted to the measured armhole (rays into the torso
#: with the old upper arm removed; the sizes trade
#: covered hole against a pad that reads as armour).
STATURE = {"sarim_rifles": 1.690}
CAPS = {
    "sarim_rifles": {
        "R": dict(front=0.078, back=0.085, up=0.098, down=0.110, depth=0.078, cx=0.0, cy=0.005),
        "L": dict(front=0.078, back=0.085, up=0.098, down=0.110, depth=0.078, cx=0.005, cy=-0.005),
    },
}
#: The liner of each cap: outline and its depth plane (negative = inward of the pivot).
LINERS = {
    "sarim_rifles": {
        "R": dict(front=0.095, back=0.095, up=0.125, down=0.140, cx=0.0, cy=0.0, z=-0.035),
        "L": dict(front=0.095, back=0.095, up=0.125, down=0.140, cx=0.0, cy=0.0, z=-0.035),
    },
}
CAP_Z0 = -0.012              # the outline's plane, inside the torso


def _normals(V, T):
    acc = np.zeros_like(V)
    for a, b, c in T:
        f = np.cross(V[b] - V[a], V[c] - V[a])
        acc[a] += f; acc[b] += f; acc[c] += f
    return acc / np.maximum(np.linalg.norm(acc, axis=1), 1e-12)[:, None]


def _shell(rings, uvs, first, first_uv, last, last_uv):
    """A closed shell: pole, rings of equal length, pole. Wound outward by its signed volume."""
    V = [first] + [p for r in rings for p in r] + [last]
    UV = [first_uv] + [q for r in uvs for q in r] + [last_uv]
    n = len(rings[0])
    ids = [[1 + k * n + i for i in range(n)] for k in range(len(rings))]
    end = len(V) - 1
    T = []
    for i in range(n):
        j = (i + 1) % n
        T.append((0, ids[0][j], ids[0][i]))
        for k in range(len(ids) - 1):
            T.append((ids[k][i], ids[k][j], ids[k + 1][j]))
            T.append((ids[k][i], ids[k + 1][j], ids[k + 1][i]))
        T.append((ids[-1][i], ids[-1][j], end))
    V, T = np.array(V, float), np.array(T, int)
    if sum(np.dot(V[a], np.cross(V[b], V[c])) for a, b, c in T) < 0:
        T = T[:, ::-1]
    return V, T, np.array(UV, float)


def _mirrored_u(theta):
    return abs(((theta + math.pi) % (2 * math.pi)) - math.pi) / math.pi


def _ring(y, a, b, fold=0.0, tilt=0.0, phase=0.0):
    """One sleeve ring. `fold` swells (+) or pinches (-) the cloth, most on the inner (-Z) side; `tilt` slants it."""
    pts, uv = [], []
    for i in range(SIDES):
        th = 2 * math.pi * i / SIDES + math.pi / 2          # i = 0 on +Z
        g = 1.0 + fold * (0.6 * max(0.0, -math.sin(th)) + 0.4 * math.cos(3 * th + phase))
        pts.append((a * g * math.cos(th), y + tilt * math.cos(th), b * g * math.sin(th)))
        uv.append(_mirrored_u(th - math.pi / 2))
    return pts, uv


def _sleeve(spec, y0, y1, first, last):
    rings, uvs = [], []
    for (y, a, b, *rest) in spec:
        p, u = _ring(y, a, b, *rest)
        rings.append(p)
        uvs.append([(q, min(1.0, max(0.0, (y - y0) / (y1 - y0)))) for q in u])
    return _shell(rings, uvs, (0.0, first, 0.0), (0.5, 0.0 if first < y0 + (y1 - y0) / 2 else 1.0), (0.0, last, 0.0), (0.5, 1.0))


def upper_arm(overlap=None):
    o = OVERLAP if overlap is None else overlap
    r, L, c = ELBOW_R[0], UPPER_M, math.cos(math.pi / 4)
    spec = [(-0.040, 0.041, 0.041),
            (0.0, 0.058, 0.058),
            (0.115, 0.056, 0.057, 0.06, 0.008, 0.0),
            (L - 0.075, 0.047, 0.049, -0.13, 0.011, 1.3),
            (L - 0.040, 0.052, 0.052, 0.19, -0.010, 2.6),
            (L, r, r),
            (L + r * o * c, r * c, r * c)]
    return _sleeve(spec, 0.0, L, -0.058, L + r * o)


def forearm(overlap=None):
    o = OVERLAP if overlap is None else overlap
    r, L, c = ELBOW_R[1], FOREARM_M, math.cos(math.pi / 4)
    spec = [(-r * o * c, r * c, r * c),
            (0.0, r, r),
            (0.038, 0.052, 0.052, 0.18, 0.010, 0.7),
            (0.078, 0.046, 0.045, -0.11, -0.009, 2.0),
            (0.165, 0.041, 0.037, 0.07, 0.006, 4.0),
            (L - 0.030, 0.035, 0.030),                       # the cloth gathers into the cuff
            (L - 0.024, 0.042, 0.035),                       # the cuff band
            (L + 0.008, 0.041, 0.033)]                        # over the wrist
    return _sleeve(spec, 0.0, L, -r * o, L - 0.012)          # the end is turned in: the pole sits inside the mouth


def cap(figure, side):
    """The shoulder cap of `figure`, anatomical `side`, at the reference stature."""
    d = CAPS[figure][side]
    k = 1.0 / (STATURE[figure] / 1.778)
    rings, uvs = [], []
    for (scale, depth, v) in ((1.0, 0.0, 0.0), (0.92, 0.55, 0.45), (0.60, 0.90, 0.85)):
        pts, uv = [], []
        for i in range(CAP_SIDES):
            th = 2 * math.pi * i / CAP_SIDES + math.pi / 2       # i = 0 on top
            cs, sn = math.cos(th), math.sin(th)
            x = d["cx"] + scale * (d["front"] if cs > 0 else d["back"]) * cs
            y = d["cy"] + scale * (d["up"] if sn > 0 else d["down"]) * sn
            zd = d["depth"] * (1.0 - 0.04 * max(0.0, -sn))          # a touch flatter under the arm
            pts.append((x * k, y * k, (CAP_Z0 + depth * (zd - CAP_Z0)) * k))
            uv.append((_mirrored_u(th - math.pi / 2), v))
        rings.append(pts)
        uvs.append(uv)
    V, T, UV = _shell(rings, uvs, (d["cx"] * k, d["cy"] * k, (CAP_Z0 - 0.010) * k), (0.5, 0.0),
                      (d["cx"] * 0.4 * k, d["cy"] * 0.4 * k, d["depth"] * k), (0.5, 1.0))
    # the liner: a shallow lens set INSIDE the torso wall, wider than the dome, that closes the see-through above
    # and below it without adding to the figure's outline
    li = LINERS[figure][side]
    pts, uv = [], []
    for i in range(CAP_SIDES):
        th = 2 * math.pi * i / CAP_SIDES + math.pi / 2
        cs, sn = math.cos(th), math.sin(th)
        pts.append(((li["cx"] + (li["front"] if cs > 0 else li["back"]) * cs) * k,
                    (li["cy"] + (li["up"] if sn > 0 else li["down"]) * sn) * k, li["z"] * k))
        uv.append((_mirrored_u(th - math.pi / 2), 0.5))
    V2, T2, UV2 = _shell([pts], [uv], (li["cx"] * k, li["cy"] * k, (li["z"] - 0.008) * k), (0.5, 0.0),
                         (li["cx"] * k, li["cy"] * k, (li["z"] + 0.008) * k), (0.5, 1.0))
    return np.concatenate((V, V2)), np.concatenate((T, T2 + len(V))), np.concatenate((UV, UV2))


def part(kind, side, figure="sarim_rifles", overlap=None):
    """A dict `hands_blender.to_object` takes: verts, tris, normals, uvs."""
    V, T, UV = upper_arm(overlap) if kind == "upperarm" else forearm(overlap) if kind == "forearm" else cap(figure, "R")
    if kind == "cap":
        V, T, UV = cap(figure, side)
    if side == "L":
        V = V * np.array((1.0, 1.0, -1.0) if kind == "cap" else (-1.0, 1.0, 1.0))
        T = T[:, ::-1]
    return dict(verts=V, tris=T, normals=_normals(V, T), uvs=UV, triangles=len(T))
