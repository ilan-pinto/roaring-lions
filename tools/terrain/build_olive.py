"""The old olive for Tel Marum (GH-3187): built by code, no Meshy, no source model.

    blender -b --factory-startup -P tools/terrain/build_olive.py -- [--out DIR] [--blend-dir DIR]
    pnpm encode:meshes

OUTPUT: `art/meshes/decor/olive_0.glb` and `art/src/terrain/highland/olive_0.blend`.

Approved (the lead, GH-3187): 5 m tall; a wide, flat, airy crown about 5 m across; a short twisted trunk; at most 1,523
triangles; 0 credits. Today's olive (`tree_*.glb`) is another file and is not touched.

What an old Levant olive is, and how each part is made here:

1. TRUNK. Short and massive, as an old olive's is: 1.2 m across at a flared, ribbed foot and 0.8 m below the fork, a
   sixteen-sided column with four deep flutes that turn half a circle as they climb, closed at both ends.
2. LIMBS. It parts low (`SPLIT` m) into three thick limbs, 0.4 m across where they leave the trunk, tapering into a leaf
   mass each. Two short branches carry the masses no limb ends in.
3. LEAF MASSES. `MASSES` is the table: three big rounded masses in a ring and a fourth inside it to one side, their
   tops near level. The ring is uneven, so sky and limbs show through its gaps. Each mass is a closed lump
   with smaller closed lumps grown out of its rim.
4. LEAF SPRAYS. `SPRAYS` small closed eight-sided shapes stand half out of each mass's top and sides, so its outline has
   small uneven steps and is not smooth. Their triangles come from the undersides: fewer lumps hang below than did.

NOTHING HANGS IN THE AIR, and that is built in, not hoped for: every piece is a closed surface, every limb and branch
begins inside another piece of wood, and every leaf mass has wood ending inside it. `tools/src/olive_art.test.ts` checks
all three from the GLB's own triangles. There are no loose leaf cards: a spray is a closed solid sunk into its mass.

The GLB carries two meshes tagged `rl_role` trunk and foliage, no material, no image and no UVs: the theme gives the
tones. Everything random is hashed by hand (`mathutils.noise` differs from run to run), so two runs write the same bytes.
"""
import math
import os
import sys

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from fit_light_terebinth import ball, join, noise3, soup  # noqa: E402
from wetland_kit import hash01  # noqa: E402

NAME = "olive_0"
CAP = 1523  # the cedar's count, the approved ceiling
HEIGHT = 5.0
WIDTH = 5.0
SPLIT = 1.12  # metres: where the trunk parts into limbs
SEED = 31870
LUMP = 0.26  # a leaf lump's bumps, a share of its radius

SPRAYS = 10  # a mass
# The three limbs: (the mass it ends in).
LIMBS = [0, 1, 2]
# The leaf masses: (limb, turn, distance from the axis, height of the centre, half length, half width, half height, small
# lumps). A mass is rounded: about 0.7 as high as it is wide. Three in an uneven ring with a gap between each two, and a
# fourth set inside the ring to one side, so the middle stays open.
MASSES = [
    (0, 0, 1.50, 3.55, 1.22, 1.00, 0.94, 4),
    (1, 125, 1.50, 3.72, 1.22, 1.00, 0.93, 4),
    (2, 240, 1.52, 3.48, 1.18, 0.98, 0.90, 4),
    (1, 68, 0.78, 4.22, 1.02, 0.88, 0.66, 3),
]


def tube(pts, radii, sides, section=None):
    """A closed limb along `pts`: a ring a point, and a cap at each end. `section(k, angle)` scales ring k's radius."""
    pts = np.asarray(pts, float)
    v, f = [], []
    for i, p in enumerate(pts):
        d = pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]
        d /= np.linalg.norm(d)
        a = np.cross(d, [0, 0, 1.0]) if abs(d[2]) < 0.95 else np.array([1.0, 0, 0])
        a /= np.linalg.norm(a)
        b = np.cross(d, a)
        for k in range(sides):
            t = 2 * math.pi * k / sides
            r = radii[i] * (section(i, t) if section else 1.0)
            v.append(p + r * (math.cos(t) * a + math.sin(t) * b))
        if i:
            for k in range(sides):
                n, q, o = (k + 1) % sides, (i - 1) * sides, i * sides
                f += [(q + k, q + n, o + n), (q + k, o + n, o + k)]
    last = (len(pts) - 1) * sides
    v += [pts[0], pts[-1]]
    for k in range(sides):
        n = (k + 1) % sides
        f += [(len(v) - 2, n, k), (len(v) - 1, last + k, last + n)]
    v, f = np.array(v), np.array(f)
    p = v[f]
    if np.einsum("ij,ij->i", p[:, 0] - v.mean(0), np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])).sum() < 0:
        f = f[:, ::-1]
    return v, f


def polar(turn, far, z):
    a = math.radians(turn)
    return np.array([far * math.cos(a), far * math.sin(a), z])


def trunk():
    """The bole: flared and ribbed at the foot, four flutes that turn half a circle on the way up, leaning a little."""
    zs = [0.0, 0.10, 0.34, 0.64, 0.92, SPLIT + 0.10]
    radii = [0.55, 0.47, 0.41, 0.38, 0.38, 0.32]
    lean = polar(200, 0.10, 0.0)
    pts = [lean * (z / SPLIT) ** 1.5 + [0, 0, z] for z in zs]

    def section(i, t):
        turn = 3.1 * zs[i] / SPLIT
        deep = 0.30 - 0.10 * zs[i] / SPLIT  # the ribs stand out most at the foot
        return 1 - deep * 0.5 + deep * math.cos(4 * (t - turn)) + 0.06 * math.cos(7 * t + 1.3 + 2 * turn)

    return tube(pts, radii, 16, section), np.array(pts[-1]) - [0, 0, 0.26]


def lump(centre, turn, half, fine, k):
    """One closed leaf lump: a ball stretched to `half` (length, width, height), turned, with leaf-sized bumps."""
    d, f = ball(fine)
    bump = 1 + LUMP * (noise3(d * 2.1 + k * 5.3, SEED) + 0.5 * noise3(d * 4.4 + k * 2.9, SEED + 1))
    flat = np.where(d[:, 2] < 0, 0.9, 1.0)  # a flatter underside, as a canopy has
    q = d * bump[:, None] * half * np.stack([np.ones(len(d)), np.ones(len(d)), flat], 1)
    a = math.radians(turn)
    c, s = math.cos(a), math.sin(a)
    return np.stack([q[:, 0] * c - q[:, 1] * s, q[:, 0] * s + q[:, 1] * c, q[:, 2]], 1) + centre, f


def spray(mid, along, half, k, j):
    """One leaf spray: a closed eight-sided solid sunk half into a mass's top or side, every corner pushed its own way."""
    u = [hash01(SEED, 7, k, j, i) for i in range(12)]
    az, el = 2 * math.pi * (j + 0.8 * u[0]) / SPRAYS + k, math.radians(-8 + 75 * u[1])
    out = np.array([math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)])
    a = math.radians(along)
    on = np.array([out[0] * half[0] * math.cos(a) - out[1] * half[1] * math.sin(a), out[0] * half[0] * math.sin(a) + out[1] * half[1] * math.cos(a), out[2] * half[2]])
    size = np.array([0.36, 0.27, 0.22]) * (0.85 + 0.5 * u[2])
    d = np.array([(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)], float)
    d *= (0.8 + 0.45 * np.array(u[3:9]))[:, None]
    t = 2 * math.pi * u[9]
    q = d * size
    q = np.stack([q[:, 0] * math.cos(t) - q[:, 1] * math.sin(t), q[:, 0] * math.sin(t) + q[:, 1] * math.cos(t), q[:, 2]], 1) + mid + 0.86 * on
    f = np.array([(0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5)])
    return q, f


def masses():
    """Every mass of `MASSES` as its closed lumps and sprays, and where its middle is."""
    lumps, mids = [], []
    for k, (_, turn, far, z, long, wide, high, small) in enumerate(MASSES):
        mid = polar(turn, far, z)
        across = turn + 90 + 30 * (hash01(SEED, 3, k) - 0.5)
        half = np.array([long, wide, high])
        lumps.append(lump(mid, across, half, True, k))
        for j in range(small):
            # Round the rim, outward side first, some hanging low and some standing up: the ragged edge.
            u = [hash01(SEED, 4, k, j, i) for i in range(4)]
            way = turn + (j - (small - 1) / 2) * (240 / small) + 50 * (u[0] - 0.5)
            at = mid + polar(way, wide * (0.60 + 0.14 * u[1]), high * (0.9 * u[2] - 1.0))
            lumps.append(lump(at, way + 90, half * (0.50 + 0.12 * u[3]), False, 100 + 10 * k + j))
        lumps += [spray(mid, across, half, k, j) for j in range(SPRAYS)]
        mids.append(mid)
    return lumps, mids


def wood(mids, fork):
    """The trunk, three limbs that end inside their own mass, and a branch from a limb into every other mass."""
    (tv, tf), _ = trunk()
    parts, lines = [(tv, tf)], []
    for i, end in enumerate(LIMBS):
        tip = mids[end] - [0, 0, 0.10]
        flat = (tip - fork) * [1, 1, 0]
        root = fork + flat / np.linalg.norm(flat) * 0.13  # the trunk divides: each limb leaves from its own side
        out = tip - root
        u = [hash01(SEED, 5, i, j) - 0.5 for j in range(4)]
        side = np.cross(out, [0, 0, 1.0])
        side /= np.linalg.norm(side)
        way = 1 if u[0] > 0 else -1
        k1 = root + out * 0.24 + side * 0.16 * way + [0, 0, 0.05]
        k2 = root + out * 0.50 - side * 0.18 * way + [0, 0, 0.1 * u[1]]
        k3 = root + out * 0.76 + side * 0.10 * way
        line = [root, k1, k2, k3, tip]
        lines.append(line)
        parts.append(tube(line, [0.21, 0.20, 0.16, 0.11, 0.05], 6))
    for k, (limb, *_rest) in enumerate(MASSES):
        if LIMBS[limb] == k:
            continue
        line = lines[limb]
        tip = mids[k] - [0, 0, 0.08]
        # From the limb's second knee or its first, whichever is nearer and below the mass.
        start = min((p for p in (line[1], line[2], line[3], (line[2] + line[3]) / 2) if p[2] < tip[2] - 0.2), key=lambda p: np.linalg.norm(p - tip))
        u = hash01(SEED, 6, k) - 0.5
        bend = (start + tip) / 2 + np.cross(tip - start, [0, 0, 1.0]) * 0.16 * (1 if u > 0 else -1) + [0, 0, -0.08]
        parts.append(tube([start, bend, tip], [0.11, 0.08, 0.04], 5))
    return parts


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    lumps, mids = masses()
    _, fork = trunk()
    parts = wood(mids, fork)
    # The whole tree set to its approved box: 5.0 m tall and 5.0 m across at its widest, about its own foot.
    leaf = np.concatenate([q for q, _ in lumps])
    k = np.array([WIDTH / max(np.ptp(leaf[:, 0]), np.ptp(leaf[:, 1]))] * 2 + [HEIGHT / leaf[:, 2].max()])
    lumps = [(q * k, f) for q, f in lumps]
    parts = [(q * k, f) for q, f in parts]
    crown = join("foliage", lumps)
    trunk_ob = join("trunk", parts)
    cv, cf = soup(crown)
    tv, tf = soup(trunk_ob)
    print(f"TREE {NAME}: scale {k[0]:.3f} {k[2]:.3f}; wood {len(tf)} in {len(parts)} pieces, leaves {len(cf)} in {len(lumps)} lumps of {len(MASSES)} masses, total {len(tf) + len(cf)}; height {cv[:, 2].max():.2f}, crown {np.ptp(cv[:, 0]):.2f} x {np.ptp(cv[:, 1]):.2f}, leaves from {cv[:, 2].min():.2f}, foot {tv[:, 2].min():.3f}")
    return trunk_ob, crown


def save(trunk_ob, crown, out, blend_dir):
    from export_meshy_decor import _finalize_and_export

    total = len(soup(trunk_ob)[1]) + len(soup(crown)[1])
    if total > CAP:
        raise SystemExit(f"{NAME}: {total} triangles, over its cap of {CAP}")
    _finalize_and_export({"trunk": trunk_ob, "foliage": crown}, os.path.join(out, f"{NAME}.glb"), NAME)
    if blend_dir:
        os.makedirs(blend_dir, exist_ok=True)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(os.path.join(blend_dir, f"{NAME}.blend")), compress=True)


def main():
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(REPO, "art", "meshes", "decor"))
    ap.add_argument("--blend-dir", default=os.path.join(REPO, "art", "src", "terrain", "highland"))
    args = ap.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
    save(*build(), os.path.abspath(args.out), args.blend_dir)


if __name__ == "__main__":
    main()
