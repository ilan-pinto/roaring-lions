"""Fit the rain maps' trees from their Meshy masters (GH-3059): the oak, the willow and the lentisk shrub.

    blender -b --factory-startup -P tools/terrain/fit_meshy_wet_trees.py -- [--only oak_0,shrub_1] [--out DIR] [--blend-dir DIR]

A Meshy leaf model is over a million loose, crumpled triangles. Cut straight to 2,500 it goes to shreds (Meshy's own 600-triangle
remesh of the lentisk did). So a finished oak or shrub is NOT the master's leaves cut down. It is, in order:

1. the master's bole, cut to `bark` triangles, and plain limbs drawn from its top into the crown;
2. the master's leaf MASSES as one closed surface (`solid`: leaf area on a grid, blurred; `dome` for the bush, a hollow shell),
   stretched to the approved size, given clump-sized lumps, and cut;
3. `tufts` blunt leaf sprays laid over that surface like shingles, which break up the outline.

The WILLOW is ours: two Meshy tries (October's, weeping; December's, two bare poles) gave nothing to fit. Its crown is `flames`, upright
lobes round a tall oval, each starting from the lentisk's rough outline; stems, branches and hanging sprays are all drawn here.

Sizes and caps are the approved sheet's (PR 880, section 2): height, crown width and bare bole come out exact, and a tree over its
cap is refused. The GLB carries two meshes tagged `rl_role` trunk and foliage, no material and no UVs; the theme gives the colour.
The masters (`art/meshy/wet-*/model.glb`, 23 to 33 MB) are not in git: their task records are, and so are the finished `.blend` files.
Everything random is hashed by hand, so two runs write the same bytes.
"""
import math, os, sys
import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from wetland_kit import hash01  # noqa: E402


def load(path):
    """The one mesh of a Meshy master: vertices (z up, base at 0, height 1, on the axis of its foot) and triangles."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    ob = [o for o in bpy.data.objects if o.type == "MESH"][0]
    me = ob.data
    v = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", v)
    v = v.reshape(-1, 3).astype(np.float64) @ np.array(ob.matrix_world.to_3x3()).T
    f = np.empty(len(me.polygons) * 3, np.int32)
    me.polygons.foreach_get("vertices", f)
    v[:, 2] -= v[:, 2].min()
    v /= v[:, 2].max()
    foot = v[(v[:, 2] > 0.05) & (v[:, 2] < 0.2)]
    v[:, :2] -= np.median(foot, axis=0)[:2]
    return v, f.reshape(-1, 3)


def bark(v, f, cell=0.02):
    """Which triangles are bark: Meshy spends large, smooth triangles on wood and small, crumpled ones on leaves."""
    c = v[f]
    n = np.cross(c[:, 1] - c[:, 0], c[:, 2] - c[:, 0])
    a = np.linalg.norm(n, axis=1)
    k = np.floor((c.mean(1) - v.min(0)) / cell).astype(np.int64)
    _, inv = np.unique(k[:, 0] * 1000000 + k[:, 1] * 1000 + k[:, 2], return_inverse=True)
    area = np.bincount(inv, a)
    even = np.linalg.norm(np.stack([np.bincount(inv, n[:, i]) for i in range(3)], 1), axis=1) / area
    size = area / 2 / np.bincount(inv)
    return ((size > 3.2e-6) & (even > 0.6))[inv]


def smooth(x, lo, hi):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def obj(name, v, f):
    used, inv = np.unique(f, return_inverse=True)
    me = bpy.data.meshes.new(name)
    me.from_pydata(v[used].tolist(), [], inv.reshape(-1, 3).tolist())
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def apply(ob, kind, **kw):
    m = ob.modifiers.new("m", kind)
    for k, x in kw.items():
        setattr(m, k, x)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=m.name)


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def cut(ob, target):
    for _ in range(4):
        n = tris(ob)
        if n <= target:
            break
        apply(ob, "DECIMATE", ratio=target / n * 0.998, use_collapse_triangulate=True)
    return tris(ob)


def solid(v, f, cell, blur, level):
    """The leaves as one closed mass: their area on a grid, blurred by `blur` cells, and the surface where it passes `level` (a share of
    the densest 5%). Leaf cards cannot be cut to a few hundred triangles; a mass can."""
    import openvdb
    c = v[f]
    n = np.cross(c[:, 1] - c[:, 0], c[:, 2] - c[:, 0])
    a = np.linalg.norm(n, axis=1) / 2
    lo = v.min(0) - cell * (3 * blur + 2)
    dim = np.ceil((v.max(0) - lo) / cell + 3 * blur + 2).astype(int)
    k = np.floor((c.mean(1) - lo) / cell).astype(int)
    g = np.bincount(k[:, 0] * dim[1] * dim[2] + k[:, 1] * dim[2] + k[:, 2], a, minlength=int(dim.prod())).reshape(dim)
    r = int(3 * blur) + 1
    w = np.exp(-0.5 * (np.arange(-r, r + 1) / blur) ** 2)
    w /= w.sum()
    for ax in range(3):
        g = np.apply_along_axis(lambda line: np.convolve(line, w, "same"), ax, g)
    g /= np.percentile(g[g > g.max() * 0.02], 95)
    grid = openvdb.FloatGrid(0.0)
    grid.copyFromArray(g.astype(np.float32))
    pts, tri, quad = grid.convertToPolygons(isovalue=level, adaptivity=0.0)
    tri = np.concatenate([tri.reshape(-1, 3), quad[:, [0, 1, 2]], quad[:, [0, 2, 3]]]).astype(np.int64)
    pts = np.asarray(pts, np.float64) * cell + lo + cell / 2
    tri = largest(pts, tri, 0.02)
    p = pts[tri]
    if np.einsum("ij,ij->i", p[:, 0], np.cross(p[:, 1], p[:, 2])).sum() < 0:
        tri = tri[:, ::-1]
    return pts, tri


def largest(v, f, share):
    """Without the parts that hold less than `share` of the largest part's triangles, and without closed hollows inside."""
    par = np.arange(len(v))
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]]])
    while True:
        m = np.minimum(par[e[:, 0]], par[e[:, 1]])
        q = par.copy()
        np.minimum.at(q, e[:, 0], m)
        np.minimum.at(q, e[:, 1], m)
        q = q[q]
        if (q == par).all():
            break
        par = q
    lab, inv, n = np.unique(par[f[:, 0]], return_inverse=True, return_counts=True)
    p = v[f]
    vol = np.bincount(inv, np.einsum("ij,ij->i", p[:, 0] - p[0, 0], np.cross(p[:, 1] - p[0, 0], p[:, 2] - p[0, 0])))
    main = np.argmax(np.abs(vol))
    return f[((n >= share * n[main]) & (np.sign(vol) == np.sign(vol[main])))[inv]]


def warp(v, spec):
    """From the master's shape (height 1) to metres: the bole to its approved length, and the crown out to its approved width."""
    z, x, y = v[:, 2], v[:, 0], v[:, 1]
    b, H = spec["bole_of"], spec["h"]
    up = np.where(z < b, z / b * spec["bole"], spec["bole"] + (z - b) / (1 - b) * (H - spec["bole"]))
    t = smooth(z, b * 0.9, b * 1.35)
    s = spec["trunk"] * (1 - t) + spec["crown"] * t
    c, q = math.cos(spec.get("yaw", 0.0)), math.sin(spec.get("yaw", 0.0))
    return np.stack([(x * c - y * q) * s, (x * q + y * c) * s, up], 1)

MASTERS = os.path.join(HERE, "..", "..", "art", "meshy")
SRC = {
    "a": "wet-oak-a-20261028-01a183b9/model.glb",
    "b": "wet-oak-b-20261028-01a183bb/model.glb",
    "l": "wet-lentisk-20261028-01a183c0/model.glb",
}
OAK = dict(cap=2500, bark=230, limbs=5, tufts=380, tuft=0.42, rough=0.10, cell=0.012, blur=1.2, level=0.3)
SHRUB = dict(src="l", cap=600, bole=0.03, twigs=6, tufts=160, tuft=0.25, rough=0.07, lump=0.4, oval=0.84, skirt=1.2, lift=0.38)
WILLOW = dict(src="l", cap=2500, stems=3, tufts=640, tuft=0.55, slim=0.11, fan=0.5, hang=1.0, rough=0.16, lump=0.5, lift=0.34, tall=1.25, wide=0.68)
SPECS = {
    "willow_0": dict(WILLOW, h=4.6, w=2.4, bole=1.2, seed=7, lean=0.0, count=18),
    "willow_1": dict(WILLOW, h=3.8, w=2.0, bole=1.2, seed=8, lean=6.0, count=15, tuft=0.49),
    "willow_2": dict(WILLOW, h=3.0, w=1.7, bole=1.2, seed=9, lean=-8.5, count=12, tuft=0.42),
    "oak_0": dict(OAK, src="a", h=5.0, w=4.5, bole=2.2, bole_of=0.46, trunk=5.6, crown=7.6, seed=1),
    "oak_1": dict(OAK, src="b", h=4.2, w=3.9, bole=1.4, bole_of=0.40, trunk=5.0, crown=6.6, seed=2, tuft=0.38),
    "oak_2": dict(OAK, src="a", h=3.4, w=3.3, bole=1.6, bole_of=0.46, trunk=4.2, crown=6.2, yaw=2.2, seed=3, tuft=0.32),
    # A bush is a mound of lobes, each the whole master again: (x, y, width, height, turn), before the fit to `w` and `h`.
    "shrub_0": dict(SHRUB, h=1.0, w=1.6, seed=4, lobes=[(-0.28, 0.08, 0.95, 1.0, 0.0), (0.42, 0.16, 0.80, 0.66, 2.0), (0.10, -0.36, 0.72, 0.46, 4.0)]),
    "shrub_1": dict(SHRUB, h=0.9, w=1.4, seed=5, oval=0.8, tufts=200, lobes=[(0.26, 0.04, 0.82, 0.9, 1.1), (-0.36, -0.06, 0.80, 0.52, 3.1)]),
    "shrub_2": dict(SHRUB, h=0.8, w=1.2, seed=6, oval=0.9, tuft=0.22, lobes=[(0.0, 0.14, 0.62, 0.8, 2.6), (0.32, -0.14, 0.56, 0.36, 0.7), (-0.32, -0.16, 0.50, 0.30, 5.0)]),
}


def dome(v, fine):
    """The outer surface of a bush that is a hollow shell of leaves: how far its leaves reach in each of `fine`'s directions (2: 42, 3: 162), as one closed mesh."""
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=fine, radius=1.0)
    d = np.array([q.co for q in bm.verts])
    f = np.array([[q.index for q in p.verts] for p in bm.faces])
    bm.free()
    mid = np.array([*np.median(v, axis=0)[:2], 0.4])
    far = v - mid
    r = np.linalg.norm(far, axis=1)
    near = np.argmax((far / r[:, None]) @ d.T, axis=1)
    reach = np.array([np.percentile(r[near == k], 90) if (near == k).sum() > 20 else np.nan for k in range(len(d))])
    reach = np.where(np.isnan(reach), np.nanpercentile(reach, 10), reach)
    out = mid + d * reach[:, None]
    out[:, 2] = np.maximum(out[:, 2], 0.03)
    return out, f


def noise3(p, seed):
    """Smooth value noise in -1..1 on whole-number cells, hashed by hand (`mathutils.noise` differs from run to run)."""
    c = np.floor(p).astype(np.int64)
    t = p - c
    t = t * t * (3 - 2 * t)
    out = np.zeros(len(p))
    for k in range(8):
        o = np.array([k & 1, k >> 1 & 1, k >> 2 & 1])
        q = (c + o).astype(np.uint64)
        h = (q[:, 0] * np.uint64(73856093)) ^ (q[:, 1] * np.uint64(19349663)) ^ (q[:, 2] * np.uint64(83492791)) ^ np.uint64(seed * 2654435761)
        h = (h ^ (h >> np.uint64(15))) * np.uint64(0x9E3779B97F4A7C15)
        h ^= h >> np.uint64(29)
        out += np.where(o, t, 1 - t).prod(1) * ((h & np.uint64(0xFFFFFF)) / 0xFFFFFF)
    return out * 2 - 1


def roughen(v, f, spec):
    """Leaf-clump lumps pushed along the surface before the cut, so the cut keeps them in the outline."""
    n = np.zeros_like(v)
    p = v[f]
    fn = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    for k in range(3):
        np.add.at(n, f[:, k], fn)
    n /= np.linalg.norm(n, axis=1)[:, None] + 1e-12
    size = spec.get("lump", spec["tuft"])
    return v + n * (spec["rough"] * (noise3(v / size, spec["seed"]) + 0.5 * noise3(v / size * 2.1, spec["seed"] + 7)))[:, None]


def tube(pts, radii, sides=5):
    """A closed-sided limb along `pts`, open at both ends (they end inside the bole and the leaves)."""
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
            v.append(p + radii[i] * (math.cos(t) * a + math.sin(t) * b))
        if i:
            for k in range(sides):
                n, q, o = (k + 1) % sides, (i - 1) * sides, i * sides
                f += [(q + k, q + n, o + n), (q + k, o + n, o + k)]
    return np.array(v), np.array(f)


def limbs(crown, spec):
    """Heavy limbs from the top of the bole out into the leaves, evenly round the tree."""
    n, r = spec["limbs"], spec["bole_r"]
    out = []
    base = np.array([0, 0, spec["bole"] * 0.82])
    a = np.arctan2(crown[:, 1], crown[:, 0])
    rad = np.hypot(crown[:, 0], crown[:, 1])
    for k in range(n):
        t = 2 * math.pi * (k + 0.6 * hash01(spec["seed"], 11, k)) / n
        near = np.abs((a - t + math.pi) % (2 * math.pi) - math.pi) < 0.35
        far = near & (rad > np.percentile(rad[near], 55)) & (rad < np.percentile(rad[near], 85))
        end = crown[far].mean(0)
        end[2] = (end[2] + crown[near][:, 2].min()) / 2 + 0.1 * spec["h"]
        mid = base * 0.45 + end * 0.55
        mid[2] -= 0.05 * spec["h"]
        out.append(tube([base * [1, 1, 0.94], mid, end], [r * 0.62, r * 0.42, r * 0.2]))
    return out


def twigs(crown, spec):
    """Grey stems at the skirt of a bush, from one root out under the leaves."""
    out = []
    for k in range(spec["twigs"]):
        t = 2 * math.pi * (k + 0.5 * hash01(spec["seed"], 12, k)) / spec["twigs"]
        d = np.array([math.cos(t), math.sin(t), 0.0])
        reach = spec["w"] * (0.30 + 0.08 * hash01(spec["seed"], 13, k))
        out.append(tube([d * 0.05 + [0, 0, 0.03], d * reach + [0, 0, spec["h"] * 0.3]], [0.035, 0.018], sides=3))
    return out


def flames(one, tri, spec):
    """The willow's crown: upright lobes set round a tall oval, widest at its middle, with gaps between them."""
    n, high = spec["count"], spec["h"] - spec["bole"]
    out = []
    for k in range(n):
        u = [hash01(spec["seed"], 31, k, j) for j in range(3)]
        t = (k + 0.5) / n  # 0 at the foot of the crown, 1 at its top
        ring = math.sin(math.pi * min(0.18 + 0.86 * t, 1)) * 0.36 * spec["w"]
        a = k * 2.39996 + 0.5 * u[0]
        tall = spec["tall"] * (0.8 + 0.4 * u[1]) * high / 3.4
        wide = spec["wide"] * (0.85 + 0.3 * u[2]) * spec["w"] / 2.4
        z = t * (high - tall)
        x = ring * math.cos(a) + math.tan(math.radians(spec["lean"])) * z
        out.append(one * [wide, wide, tall] + [x, ring * math.sin(a), z])
    return np.concatenate(out), np.concatenate([tri + k * len(one) for k in range(n)])


def stems(crown, spec):
    """Three stems leaning apart from one base, and a branch from the nearest one up into each lobe."""
    lobes = crown.reshape(spec["count"], -1, 3)
    foot = np.stack([lobes[:, :, 0].mean(1), lobes[:, :, 1].mean(1), lobes[:, :, 2].min(1)], 1)
    ends = [spec["count"] - 2] + [spec["count"] // 2 + k for k in range(spec["stems"] - 1)]  # the tallest to the top, the others out into the middle
    top = [foot[k] + [0, 0, 0.35 * np.ptp(lobes[k][:, 2])] for k in ends]
    out, lines = [], []
    r = 0.019 * spec["h"]
    for k, end in enumerate(top):
        a = math.atan2(end[1], end[0])
        base = np.array([math.cos(a), math.sin(a), 0]) * r * 0.8
        line = [base * (1 - t) + end * t + [0, 0, 0.12 * spec["h"] * t * (1 - t)] for t in (0.0, 0.15, 0.5, 1.0)]
        lines.append(line)
        out.append(tube(line, [r * 1.45, r, r * 0.7, r * 0.25], sides=6))
    for k in [k for k in range(spec["count"]) if k not in ends]:
        end = foot[k] + [0, 0, 0.45 * np.ptp(lobes[k][:, 2])]
        at = [(ln[1] * (1 - t) + ln[2] * t) for ln in lines for t in (0.3, 0.6, 0.9)] + [ln[2] * (1 - t) + ln[3] * t for ln in lines for t in (0.2, 0.5)]
        low = [q for q in at if q[2] < end[2] - 0.25 * np.hypot(*(q - end)[:2])] or [at[0]]
        near = min(low, key=lambda q: np.linalg.norm(q - end))
        out.append(tube([near, end], [r * 0.38, r * 0.14], sides=3))
    return out


def tufts(v, f, spec):
    """Leaf sprays: blunt kites laid over the mass like shingles, each lifted at its outer end."""
    p = v[f]
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    a = np.linalg.norm(n, axis=1)
    n /= a[:, None]
    low = (p.mean(1)[:, 2] < 0.35 * spec["h"]) & (n[:, 2] > -0.6)  # a bush is ragged where it meets the ground
    weight = 0.45 + 0.55 * np.clip(n[:, 2] + 0.5, 0, 1)
    if "skirt" in spec:  # only then: the extra term is double precision, and would move the other trees by a hair
        weight = weight + spec["skirt"] * low
    cum = np.cumsum(a * weight)
    vs, fs = [], []
    for k in range(spec["tufts"]):
        u = [hash01(spec["seed"], 21, k, j) for j in range(7)]
        i = min(int(np.searchsorted(cum, (k + u[0]) / spec["tufts"] * cum[-1])), len(f) - 1)
        s, t = math.sqrt(u[1]), u[2]
        at = p[i, 0] * (1 - s) + p[i, 1] * s * (1 - t) + p[i, 2] * s * t
        a0 = np.cross(n[i], [(u[3] - 0.5) * spec.get("fan", 1.0), (u[4] - 0.5) * spec.get("fan", 1.0), 0.35])
        a0 /= np.linalg.norm(a0)
        along = np.cross(a0, n[i])
        along = along * math.cos((u[5] * 1.6 - 0.8) * spec.get("fan", 1.0)) + a0 * math.sin((u[5] * 1.6 - 0.8) * spec.get("fan", 1.0))
        # The outer sprays arch over. A plain float: numpy's own would lift the sums to double and re-cut the oaks.
        hang = float(spec.get("hang", 0.0) * smooth(math.hypot(*at[:2]), 0.25 * spec["w"], 0.42 * spec["w"]) * (u[6] > 0.35))
        side = np.cross(n[i], along)
        size = spec["tuft"] * (0.75 + 0.5 * u[6])
        lift = n[i] * size
        o = len(vs)
        vs += [at - along * size * 0.4 - lift * 0.05, at + side * size * spec.get("slim", 0.36) + lift * 0.10, at + along * size * 0.6 * (1 - 1.5 * hang) + lift * (spec.get("lift", 0.27) + 0.35 * hang) - [0, 0, 0.55 * hang * size], at - side * size * spec.get("slim", 0.36) + lift * 0.10]
        fs += [(o, o + 2, o + 1), (o, o + 3, o + 2)]
    vs, fs = np.array(vs), np.array(fs)
    q = vs[fs]
    up = np.einsum("ij,ij->i", np.cross(q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]), np.repeat([n[min(int(np.searchsorted(cum, (k + hash01(spec["seed"], 21, k, 0)) / spec["tufts"] * cum[-1])), len(f) - 1)] for k in range(spec["tufts"])], 2, axis=0))
    fs[up < 0] = fs[up < 0][:, ::-1]
    return vs, fs


def soup(ob):
    return np.array([q.co for q in ob.data.vertices]), np.array([q.vertices for q in ob.data.polygons])


def join(name, parts):
    vs, fs, o = [], [], 0
    for v, f in parts:
        vs.append(v)
        fs.append(f + o)
        o += len(v)
    return obj(name, np.concatenate(vs), np.concatenate(fs))


def build(name, **over):
    spec = dict(SPECS[name], **over)
    v, f = load(os.path.join(MASTERS, SRC[spec["src"]]))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if "twigs" in spec:
        one, tri = dome(v[::4], 2)
        one = one / [np.ptp(one[:, 0]), np.ptp(one[:, 1]), one[:, 2].max()]
        lobes = []
        for x, y, wide, tall, turn in spec["lobes"]:
            c, q = math.cos(turn), math.sin(turn)
            lobes.append(np.stack([(one[:, 0] * c - one[:, 1] * q) * wide + x, (one[:, 0] * q + one[:, 1] * c) * wide + y, one[:, 2] * tall], 1))
        mass = np.concatenate(lobes)
        faces = np.concatenate([tri + k * len(one) for k in range(len(lobes))])
        wood_of = lambda m: twigs(m, spec)
        left = spec["cap"] - 6 * spec["twigs"] - 2 * spec["tufts"]
    elif "stems" in spec:
        one, tri = dome(v[::4], 2)
        one = (one - [0, 0, one[:, 2].min()]) / np.ptp(one, axis=0)
        mass, faces = flames(one, tri, spec)
        wood_of = lambda m: stems(m, spec)
        left = spec["cap"] - 36 * spec["stems"] - 6 * (spec["count"] - spec["stems"]) - 2 * spec["tufts"]
    else:
        wood = bark(v, f)
        zc = v[f].mean(1)[:, 2]
        low = zc < spec["bole_of"] * 0.93
        pts, faces = solid(v, f[~(wood | low)], spec["cell"], spec["blur"], spec["level"])
        mass = warp(pts, spec)
        w = warp(v, spec)
        ring = w[np.unique(f[(zc > spec["bole_of"] * 0.5) & (zc < spec["bole_of"] * 0.7)])]
        spec["bole_r"] = float(np.percentile(np.hypot(ring[:, 0], ring[:, 1]), 80))
        ob = obj("bole", w, largest(w, f[low & (zc < spec["bole_of"] * 0.9)], 0.02))
        apply(ob, "WELD", merge_threshold=0.0005)
        cut(ob, spec["bark"])
        foot = soup(ob)
        foot[0][:, 2] -= foot[0][:, 2].min()
        bpy.data.objects.remove(ob)
        wood_of = lambda m: [foot] + limbs(m, spec)
        left = spec["cap"] - len(foot[1]) - 20 * spec["limbs"] - 2 * spec["tufts"]
    for _ in range(6):  # the sprays stand outside the mass, so the mass is fitted until the finished crown has its size
        core = obj("core", roughen(mass, faces, spec) if spec["rough"] else mass, faces)
        cut(core, left)
        parts = [soup(core)] + ([tufts(*soup(core), spec)] if spec["tufts"] else [])
        bpy.data.objects.remove(core)
        c = np.concatenate([q[0] for q in parts])
        size, mid = np.ptp(c, axis=0), (c.max(0) + c.min(0)) / 2
        mass = mass.copy()
        for k in (0, 1):
            mass[:, k] = (mass[:, k] - mid[k]) * [spec["w"], spec["w"] * spec.get("oval", 1.0)][k] / size[k] + mid[k] * 0.4 + [spec.get("lean", 0.0) and math.tan(math.radians(spec["lean"])) * 0.6 * spec["h"] * 0.6, 0][k]
        mass[:, 2] = spec["bole"] + (mass[:, 2] - c[:, 2].min()) * (spec["h"] - spec["bole"]) / np.ptp(c[:, 2])
    c = np.concatenate([q[0] for q in parts])  # and the last few centimetres exactly, wood and leaves alike
    k = np.array([spec["w"], spec["w"] * spec.get("oval", 1.0), spec["h"] - spec["bole"]]) / np.ptp(c, axis=0)
    parts = [((q - c.min(0)) * k + [*(c.min(0)[:2] * k[:2]), spec["bole"]], t) for q, t in parts]
    crown = join("foliage", parts)
    trunk = join("trunk", wood_of(mass))
    co = soup(crown)[0]
    print(f"TREE {name}: wood {tris(trunk)}, leaves {tris(crown)}, total {tris(trunk) + tris(crown)}; height {co[:, 2].max():.2f}, crown {np.ptp(co[:, 0]):.2f} x {np.ptp(co[:, 1]):.2f}, leaves from {co[:, 2].min():.2f}, foot {soup(trunk)[0][:, 2].min():.3f}")
    return trunk, crown


def save(name, trunk, crown, out, blend_dir):
    from export_meshy_decor import _finalize_and_export

    total, cap = tris(trunk) + tris(crown), SPECS[name]["cap"]
    if total > cap:
        raise SystemExit(f"{name}: {total} triangles, over its cap of {cap}")
    _finalize_and_export({"trunk": trunk, "foliage": crown}, os.path.join(out, f"{name}.glb"), name)
    if blend_dir:
        os.makedirs(blend_dir, exist_ok=True)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(os.path.join(blend_dir, f"{name}.blend")), compress=True)


def main():
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default=",".join(SPECS))
    ap.add_argument("--out", default=os.path.join(HERE, "..", "..", "art", "meshes", "decor"))
    ap.add_argument("--blend-dir", default=os.path.join(HERE, "..", "..", "art", "src", "terrain", "wetland"))
    args = ap.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
    for name in args.only.split(","):
        save(name, *build(name), os.path.abspath(args.out), args.blend_dir)


if __name__ == "__main__":
    main()
