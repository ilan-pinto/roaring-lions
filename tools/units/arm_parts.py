"""The surrender's arm parts (GH-2817): a sleeved upper arm whose head is the shoulder, a sleeved forearm and an
inner liner, as closed shells in plain numpy, built AT THE FIGURE'S OWN SIZE with their UVs on the figure's own
atlas. No bpy, no noise, nothing random. `export_open_arm_lib.py` writes them, with the open hand of `hands.py`,
to `art/parts/hands/open_arm_lib.glb`. Nothing in that file is scaled or re-mapped by whoever uses it.

FRAMES (anatomical RIGHT; the left is the mirror, winding flipped), metres on the figure
  upperarm  origin the shoulder pivot, +Y to the elbow, -Z the side the elbow folds toward (up, when the hands
            are raised), +Z the point of the elbow and the underarm. Its head runs back past the pivot (-Y),
            rising toward -Z, to end under the vest strap. Built for an upper arm 10 to 45 degrees below level
            and 0 to 25 forward. Mirror in x.
  forearm   origin the elbow, +Y to the wrist: the hand's own axes (+Z dorsal, -X thumb for a right hand).
            The open hand is exported in THIS frame, already at the wrist. Mirror in x.
  liner     the figure's REST axes (+X forward, +Y up, +Z the figure's right), origin the shoulder pivot; it rides
            the torso (spine) bone. Mirror in z.

The sleeves are flat shaded, as the figure is. One of the figure's own sleeve-cloth
rectangles is laid continuously over each sleeve at about the figure's texel density, mirrored so no seam shows.
"""
import math

import numpy as np

REF = 1.778
UPPER_REF = 0.3262           # 0.310 m on the 1.69 m Sarim figure
FOREARM_REF = 0.268          # ANSUR radiale to stylion; 0.255 m on the Sarim figure
OVERLAP = 1.0                # each sleeve runs past the elbow pivot by OVERLAP x its radius (1 = a hemisphere)
SIDES = 9
ARM_CAP = 700                # one arm: upper + forearm + hand + liner
LINER_SIDES = 10
TEXELS_PER_M = 450.0         # the figure's sleeve islands run 375 to 540

#: Per figure: stature and elbow radius (m), and the two sleeves' rings. A ring is
#: (y mm, half-width x, half-depth z, z offset, crease at the inner elbow, crease under the arm, slant mm);
#: `y` of None is counted back from the elbow (see `_at`). Girths: a clothed man's (upper arm 335 mm, forearm 280 at the elbow to 200 at the cuff).
SHAPES = {
    "sarim_rifles": {
        "stature": 1.690,
        "elbow_r": 0.047,
        "upper": [
            (-95, 29, 28, -45, 0.0, 0.0, 0),        # buried under the strap
            (-55, 47, 45, -28, 0.0, 0.0, 0),
            (0, 58, 57, -8, 0.0, 0.0, 0),           # the shoulder
            (55, 56, 55, -3, 0.0, -0.14, 6),        # under the arm: a pinch,
            (88, 56, 57, 0, 0.0, 0.13, -5),         # and the fold that hangs below it
            (155, 54.5, 54.5, 0, 0.0, 0.0, 3),      # mid upper arm, 335 round
            ("e-52", 50, 50, 0, -0.11, 0.0, 9),     # the inner elbow's crease,
            ("e-28", 49, 49, 0, 0.09, 0.02, -8),    # the bunched cloth,
            ("e", 47, 47, 0, 0.0, 0.0, 0),          # round at the pivot
        ],
        "forearm": [
            ("e", 46, 46, 0, 0.0, 0.0, 0),
            (27, 46, 45.5, 0, 0.07, 0.0, 8),        # thickest, just below the elbow: 280 round
            (52, 44, 43, 0, -0.09, 0.0, -6),
            (135, 39, 36.5, 0, 0.0, 0.0, 3),        # mid forearm
            (215, 35, 31, 0, 0.0, 0.0, 0),          # the cuff's fade starts here
            (238, 34, 30, 0, 0.0, 0.0, 0),          # the wrist
            (261, 35, 29, 0, 0.0, 0.0, 0),          # the hem, over the glove, 200 round
        ],
    },
}

#: The other Sarim teams (the lead's approval of the Rifles' arms, GH-2817) share the Rifles' geometry exactly: their
#: figures stand 1.68 to 1.76 m against 1.70, and their sleeves measure the same. Only the cloth differs (`SKINS`).
SHARED_SHAPE_TEAMS = ("atgm_cell", "manpad_team", "militia_cell", "mortar_crew", "recoilless_team", "rpg_team")
for _team in SHARED_SHAPE_TEAMS:
    SHAPES[_team] = SHAPES["sarim_rifles"]
# ...but the RPG men stand 1.76 m, their necks higher over the shoulder: at the Rifles' length their hands reach ear
# height only with the elbows above the shoulder. Same rings, the bones 24 and 20 mm longer.
SHAPES["rpg_team"] = dict(SHAPES["sarim_rifles"], stature=1.832)

#: Rectangles (x, y, width, height) of each figure's own atlas. `glove` is one rectangle for both hands, or a dict
#: by ANATOMICAL side ("R", "L") for a man whose two hands differ.
SKINS = {
    "sarim_rifles": {
        "atlas": (2048, 1024),
        # the upper arm's and forearm's own islands: light mottled cloth, a painted crease, stains
        "upperarm": {"base": (790, 497, 37, 36), "stain": (810, 655, 24, 48), "stain_at": ((4, 1), (5, 1), (4, 2), (5, 6), (5, 7), (3, 3))},
        "forearm": {"base": (790, 497, 37, 36), "stain": (751, 584, 20, 39), "stain_at": ((3, 6), (4, 6), (4, 7), (4, 1), (4, 2))},
        "crease": (534, 468, 42, 30),
        "shadow": (568, 430, 26, 37),
        # the forearm's painted fade: cloth in the top row, glove dark in the bottom
        "cuff": (210, 572, 16, 28),
        "glove": (176, 204, 19, 28),
        "liner": (527, 925, 16, 16),                # the vest's dark green
    },
}

def _cloth(atlas, base, ustain, fstain, crease, shadow, cuff, glove, liner):
    """A `SKINS` row from one team's own bake: rectangles picked wholly inside that team's sleeve and trouser islands,
    each near its man's own sleeve median (the shadows and the cuff 6 to 18 % darker), the liner inside his vest."""
    stains = SKINS["sarim_rifles"]
    return {"atlas": atlas, "upperarm": {"base": base, "stain": ustain, "stain_at": stains["upperarm"]["stain_at"]},
            "forearm": {"base": base, "stain": fstain, "stain_at": stains["forearm"]["stain_at"]},
            "crease": crease, "shadow": shadow, "cuff": cuff, "glove": glove, "liner": liner}


# The militia and the MANPAD men are the Rifles' own body and atlas layout: only the vest differs.
SKINS["militia_cell"] = dict(SKINS["sarim_rifles"])                                    # its dust-brown vest, same place
SKINS["manpad_team"] = dict(SKINS["sarim_rifles"], liner=(219, 251, 16, 16))           # its tan vest
SKINS["recoilless_team"] = _cloth((2048, 1024), (311, 275, 37, 36), (356, 373, 24, 48), (481, 308, 20, 39), (358, 894, 42, 30),
                                  (201, 685, 26, 37), (528, 897, 16, 28), (424, 393, 19, 28), (860, 545, 16, 16))
SKINS["mortar_crew"] = _cloth((2048, 1024), (560, 340, 37, 36), (233, 584, 24, 48), (858, 92, 20, 39), (175, 242, 42, 30),
                              (124, 659, 26, 37), (758, 544, 16, 28), (581, 296, 16, 22), (353, 797, 16, 16))
# The ATGM Cell's own olive shirt and black gloves.
SKINS["atgm_cell"] = _cloth((2048, 1024), (204, 498, 37, 36), (690, 675, 24, 48), (885, 183, 20, 39), (459, 216, 42, 30),
                            (726, 375, 26, 37), (231, 75, 16, 28), (285, 807, 16, 22), (420, 555, 16, 16))
# One dark glove for both hands, as the Rifles have. The RPG men's own atlas paints only the right hand gloved; a bare
# left, even on the face's own patch, drew salmon pink with the hand raised in the sun.
SKINS["rpg_team"] = _cloth((3072, 1024), (226, 193, 37, 36), (306, 18, 24, 48), (405, 122, 20, 39), (799, 371, 42, 30),
                           (330, 18, 26, 37), (940, 420, 16, 28), (989, 31, 12, 14), (315, 534, 16, 16))

LINERS = {
    "sarim_rifles": {
        "R": dict(front=0.100, back=0.100, up=0.122, down=0.150, z=-0.040),
        "L": dict(front=0.100, back=0.100, up=0.122, down=0.150, z=-0.040),
    },
}


for _team in SHARED_SHAPE_TEAMS:
    LINERS[_team] = LINERS["sarim_rifles"]
# The mortar men's chest is shallower at the armhole: the Rifles' 100 mm front stood 6.7 mm proud of their shirts.
LINERS["mortar_crew"] = {s: dict(r, front=0.088) for s, r in LINERS["sarim_rifles"].items()}


def scale_of(figure):
    return SHAPES[figure]["stature"] / REF


def upper_m(figure):
    return UPPER_REF * scale_of(figure)


def forearm_m(figure):
    return FOREARM_REF * scale_of(figure)


def _at(y, length):
    if isinstance(y, str):
        return length + (float(y[1:]) / 1000.0 if len(y) > 1 else 0.0)
    return y / 1000.0


def _ring(spec, length):
    y, a, b, off, inner, under, slant = spec
    y = _at(y, length)
    pts = []
    for i in range(SIDES):
        th = 2 * math.pi * i / SIDES + math.pi / 2          # i = 0 on +Z
        s = math.sin(th)
        g = 1.0 + inner * max(0.0, -s) ** 1.5 + under * max(0.0, s) ** 1.5
        pts.append(np.array((a / 1000.0 * g * math.cos(th), y + slant / 1000.0 * math.cos(th), b / 1000.0 * g * s + off / 1000.0)))
    return pts


#: Where round the sleeve each column's vertex falls across a rectangle: up one side and back down the other, so
#: the cloth is continuous all round with no seam.
AROUND = (0.0, 0.25, 0.5, 0.75, 1.0, 0.8, 0.6, 0.4, 0.2)


def _along(rings, height_px):
    """Each ring's place down a rectangle `height_px` tall, at the figure's texel density, turning back at a ring
    whenever the next band would run off the end: continuous, and no face straddles the turn."""
    out, way = [0.15], 1.0
    for lo, hi in zip(rings, rings[1:]):
        step = float(np.linalg.norm(np.mean(hi, axis=0) - np.mean(lo, axis=0))) * TEXELS_PER_M / height_px
        if not 0.0 <= out[-1] + way * step <= 1.0:
            way = -way
        out.append(min(1.0, max(0.0, out[-1] + way * step)))
    return out


def _sleeve(figure, rings, creases, poles, part, cuff_from=None):
    """A closed flat-shaded shell, one vertex per face corner: pole, rings, pole.

    The cloth is ONE rectangle laid continuously over the whole sleeve. A band that meets a pinched ring takes the
    rectangle with the painted crease, its inner faces the darker one (the fold's own shadow), and one patch per
    sleeve takes a stain."""
    skin = SKINS[figure]
    aw, ah = skin["atlas"]
    V, UV = [], []
    n = SIDES
    base = skin[part]["base"]
    along = _along(rings, base[3] - 2)

    def at(rect, u, v):
        x, y, w, h = rect
        return x + 1 + u * (w - 2), y + 1 + v * (h - 2)

    def tri(pts, uvs):
        V.extend(pts)
        UV.extend([(u / aw, v / ah) for (u, v) in uvs])

    for k in range(len(rings) - 1):
        lo, hi = rings[k], rings[k + 1]
        for i in range(n):
            j = (i + 1) % n
            y_lo, y_hi = float(np.mean([p[1] for p in lo])), float(np.mean([p[1] for p in hi]))
            if cuff_from is not None and y_lo >= cuff_from[0] - 1e-6:
                rect = skin["cuff"]
                y0, y1 = cuff_from
                va, vb = (min(1.0, (t - y0) / (y1 - y0)) for t in (y_lo, y_hi))
            else:
                va, vb = along[k], along[k + 1]
                inner = i in (3, 4, 5)                 # the faces toward -Z
                rect = base
                if creases[k] < 0 or creases[k + 1] < 0:
                    rect = skin["shadow"] if inner else skin["crease"]
                elif (k, i) in skin[part]["stain_at"]:
                    rect = skin[part]["stain"]
            a, b, c, d = at(rect, AROUND[i], va), at(rect, AROUND[j], va), at(rect, AROUND[j], vb), at(rect, AROUND[i], vb)
            tri((lo[i], lo[j], hi[j]), (a, b, c))
            tri((lo[i], hi[j], hi[i]), (a, c, d))
    for ring, pole, first in ((rings[0], np.array(poles[0]), True), (rings[-1], np.array(poles[1]), False)):
        v = along[0] if first else along[-1]
        for i in range(n):
            j = (i + 1) % n
            if cuff_from is not None and not first:
                rect, v = skin["cuff"], 1.0
            else:
                rect = base
            a, b, mid = at(rect, AROUND[i], v), at(rect, AROUND[j], v), at(rect, 0.5, min(1.0, v + 0.1))
            if first:
                tri((pole, ring[j], ring[i]), (mid, b, a))
            else:
                tri((ring[i], ring[j], pole), (a, b, mid))
    return _closed(V, UV)


def _closed(V, UV):
    """Corner arrays -> (verts, tris, uvs), wound outward by the signed volume."""
    V, UV = np.array(V, float), np.array(UV, float)
    T = np.arange(len(V)).reshape(-1, 3)
    if sum(np.dot(V[a], np.cross(V[b], V[c])) for a, b, c in T) < 0:
        T = T[:, ::-1]
    return V, T, UV


def upper_arm(figure, overlap=None):
    o = OVERLAP if overlap is None else overlap
    d, L, c = SHAPES[figure], upper_m(figure), math.cos(math.pi / 4)
    r = d["elbow_r"]
    rings = [_ring(s, L) for s in d["upper"]]
    creases = [s[4] + s[5] for s in d["upper"]]
    cap = [np.array((r * c * math.cos(2 * math.pi * i / SIDES + math.pi / 2), L + r * o * c,
                     r * c * math.sin(2 * math.pi * i / SIDES + math.pi / 2))) for i in range(SIDES)]
    first = d["upper"][0]
    return _sleeve(figure, rings + [cap], creases + [0.0], ((0.0, _at(first[0], L) - 0.012, (first[3] - 7) / 1000.0), (0.0, L + r * o, 0.0)), "upperarm")


def forearm(figure, overlap=None):
    o = OVERLAP if overlap is None else overlap
    d, L, c = SHAPES[figure], forearm_m(figure), math.cos(math.pi / 4)
    r = d["elbow_r"] - 0.001                      # 1 mm inside the upper arm's, so the two never z-fight
    cap = [np.array((r * c * math.cos(2 * math.pi * i / SIDES + math.pi / 2), -r * o * c,
                     r * c * math.sin(2 * math.pi * i / SIDES + math.pi / 2))) for i in range(SIDES)]
    specs = [(0 if s[0] == "e" else s[0], *s[1:]) for s in d["forearm"]]
    rings = [_ring(s, L) for s in specs]
    creases = [s[4] + s[5] for s in specs]
    y0, y1 = 0.215, _at(specs[-1][0], L)          # the fade runs from here to the hem
    # the hem's end is turned in: the pole sits inside the mouth, behind the glove
    return _sleeve(figure, [cap] + rings, [0.0] + creases, ((0.0, -r * o, 0.0), (0.0, L - 0.008, 0.0)), "forearm", cuff_from=(y0, y1))


def liner(figure, side):
    """A shallow lens set INSIDE the torso wall, in the vest's dark green: what still shows through the armhole
    reads as shadow inside the vest."""
    li, skin = LINERS[figure][side], SKINS[figure]
    aw, ah = skin["atlas"]
    x, y, w, h = skin["liner"]
    ring = []
    for i in range(LINER_SIDES):
        th = 2 * math.pi * i / LINER_SIDES + math.pi / 2
        cs, sn = math.cos(th), math.sin(th)
        ring.append(np.array(((li["front"] if cs > 0 else li["back"]) * cs, (li["up"] if sn > 0 else li["down"]) * sn, li["z"])))
    uv = [((x + w / 2 + (w / 2 - 2) * math.cos(2 * math.pi * i / LINER_SIDES)) / aw,
           (y + h / 2 + (h / 2 - 2) * math.sin(2 * math.pi * i / LINER_SIDES)) / ah) for i in range(LINER_SIDES)]
    mid = ((x + w / 2) / aw, (y + h / 2) / ah)
    V, UV = [], []
    for i in range(LINER_SIDES):
        j = (i + 1) % LINER_SIDES
        V += [np.array((0.0, 0.0, li["z"] + 0.008)), ring[i], ring[j], np.array((0.0, 0.0, li["z"] - 0.008)), ring[j], ring[i]]
        UV += [mid, uv[i], uv[j], mid, uv[j], uv[i]]
    return _closed(V, UV)


def _normals(V, T):
    """Flat: every corner is its own vertex and takes its face's normal."""
    out = np.zeros_like(V)
    for t in T:
        a, b, c = V[t]
        f = np.cross(b - a, c - a)
        out[t] = f / max(np.linalg.norm(f), 1e-12)
    return out


def part(kind, side, figure="sarim_rifles", overlap=None):
    """A dict `hands_blender.to_object` takes: verts, tris, normals, uvs (on the figure's atlas, v down)."""
    V, T, UV = upper_arm(figure, overlap) if kind == "upperarm" else forearm(figure, overlap) if kind == "forearm" else liner(figure, side)
    if side == "L":
        V = V * np.array((1.0, 1.0, -1.0) if kind == "liner" else (-1.0, 1.0, 1.0))
        T = T[:, ::-1]
    return dict(verts=V, tris=T, normals=_normals(V, T), uvs=UV, triangles=len(T))
