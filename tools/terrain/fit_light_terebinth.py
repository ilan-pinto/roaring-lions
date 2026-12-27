"""The light terebinth for Tel Marum (GH-3187): December's tree (GH-2049, `terebinth_r3`) at the cedar's triangle count.

    blender -b --factory-startup -P tools/terrain/fit_light_terebinth.py -- [--out DIR] [--blend-dir DIR] [--dump FILE.npz]
    pnpm encode:meshes && pnpm identify:meshes      (a Blender export drops the Meshy identifier; the second pass puts it back)

OUTPUT: `art/meshes/decor/terebinth_0.glb` and `art/src/terrain/highland/terebinth_0.blend`.

SOURCE (AI-generated, Meshy, disclosed per CONTRIBUTING.md): `art/src/terrain/real/terebinth_r3.blend`, the finished
image-to-3D 01a25222-8573-7749-8ec3-cc4ddf93a0fb (GH-2049 round 3, never shipped): 8,660 triangles and one 2048 px bake.
No Meshy call here: 0 credits. The source is tracked, so a clone can run this.

December's tree is leaf cards. Cut to 1,523 triangles they go to shreds and the crown thins, so nothing of the crown is
decimated. In order:

1. BARK. A triangle is bark where the source bake is grey (`BARK_SAT`: bark reads 0.10 to 0.20 saturation, leaves 0.45).
   Those triangles, trunk and limbs, are kept where they stand and cut to `BARK_TRIS`.
2. CLUMPS. December's leaf area is grouped into `CLUMPS` clusters (k-means, weighted by area, farthest-point start). Each
   becomes one CLOSED lump: a 42-point ball stretched to the cluster's own spread, with leaf-sized bumps. They overlap, so
   no sky shows through the crown. A triangle that lies wholly inside another lump is never seen and is dropped.
3. FIT. The crown is set to December's box exactly (3.46 x 3.72 m, top at 6.0 m).
4. SPRAYS. Every triangle left under the cap is spent on small two-triangle leaf sprays, which stand on the clumps' outer faces and break the outline.

The GLB carries two meshes tagged `rl_role` trunk and foliage, no material, no image and no UVs: the theme gives the two
tones, as for every other plant. Everything random is hashed by hand (`mathutils.noise` differs from run to run), so two
runs write the same bytes.

`upper_area` is the fullness number the lead was shown in December (19.4 m2): the one-sided area of every triangle, bark
and leaf alike, whose centre is above half the tree's height. It is printed for the source and for the result.
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from wetland_kit import hash01  # noqa: E402

SRC = os.path.join(REPO, "art", "src", "terrain", "real", "terebinth_r3.blend")
NAME = "terebinth_0"
CAP = 1523  # the cedar's count, the approved ceiling (GH-3187)
HEIGHT = 6.0
BARK_SAT = 0.30
BARK_TRIS = 280
CLUMPS = 24
CORE = 0.8
LOW, DROP, FLOOR, PULL = 3, 0.5, 0.45, 0.35  # clumps dropped, by how many metres, and how much of the core's lower half is kept
SPRAY = 0.34  # metres, a spray's length
REACH = 2.3  # a clump's half-axes, in standard deviations of its cluster
LUMP = 0.13  # bump height, a share of the clump's mean half-axis
SEED = 3187


def read_source():
    """December's tree: vertices (metres, z up), triangles, and the bake's colour at seven points of each triangle."""
    bpy.ops.wm.open_mainfile(filepath=SRC)
    me = bpy.data.objects["terebinth_r3"].data
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    v = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", v)
    t = np.empty(n * 3, np.int32)
    me.loop_triangles.foreach_get("vertices", t)
    lp = np.empty(n * 3, np.int32)
    me.loop_triangles.foreach_get("loops", lp)
    uv = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get("uv", uv)
    img = me.materials[0].node_tree.nodes["Image Texture"].image
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    bc = np.array([[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6], [0.8, 0.1, 0.1], [0.1, 0.8, 0.1], [0.1, 0.1, 0.8]])
    at = np.einsum("kb,nbc->nkc", bc, uv.reshape(-1, 2)[lp.reshape(-1, 3)])
    xi = np.clip((at[..., 0] % 1 * w).astype(int), 0, w - 1)
    yi = np.clip((at[..., 1] % 1 * h).astype(int), 0, h - 1)
    c = px[yi, xi, :3].mean(1)
    sat = (c.max(1) - c.min(1)) / (c.max(1) + 1e-6)
    return v.reshape(-1, 3).astype(np.float64), t.reshape(-1, 3), sat


def areas(v, f):
    p = v[f]
    return np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1) / 2


def upper_area(v, f, height=HEIGHT):
    """December's fullness number: the one-sided area of every triangle whose centre is above half the height."""
    return float(areas(v, f)[v[f].mean(1)[:, 2] > height / 2].sum())


def cover(v, f, height=HEIGHT, cell=0.04):
    """How much the upper half hides, in m2: the outline its triangles (centre above half the height) fill, seen from the
    game's camera (30 degrees up) at eight turns, and from straight above. Overlapping surfaces count once, so this number,
    unlike `upper_area`, cannot be raised by stacking leaves behind leaves. Returns (least of the eight, their mean, above)."""
    tri = v[f][v[f].mean(1)[:, 2] > height / 2]

    def filled(right, up):
        p = np.stack([tri @ right, tri @ up], 2)
        lo = np.floor(p.min((0, 1)) / cell).astype(int)
        size = np.ceil(p.max((0, 1)) / cell).astype(int) - lo + 1
        grid = np.zeros(size, bool)
        for a, b, c in p / cell - lo:
            x0, y0 = np.floor(np.minimum(np.minimum(a, b), c)).astype(int)
            x1, y1 = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int)
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5, indexing="ij")
            d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
            if abs(d) < 1e-12:
                continue
            s = ((gx - a[0]) * (c[1] - a[1]) - (gy - a[1]) * (c[0] - a[0])) / d
            t = ((b[0] - a[0]) * (gy - a[1]) - (b[1] - a[1]) * (gx - a[0])) / d
            grid[x0 : x1 + 1, y0 : y1 + 1] |= (s >= 0) & (t >= 0) & (s + t <= 1)
        return float(grid.sum()) * cell * cell

    turns = []
    for k in range(8):
        a = k * math.pi / 4
        turns.append(filled(np.array([-math.sin(a), math.cos(a), 0.0]), np.array([-math.cos(a) * 0.5, -math.sin(a) * 0.5, math.cos(math.asin(0.5))])))
    return min(turns), sum(turns) / 8, filled(np.array([1.0, 0, 0]), np.array([0, 1.0, 0]))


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


def soup(ob):
    me = ob.data
    me.calc_loop_triangles()
    return np.array([q.co for q in me.vertices], float), np.array([q.vertices for q in me.loop_triangles])


def bark(v, f):
    """The trunk and limbs where December left them, welded and cut to `BARK_TRIS`."""
    ob = obj("bark", v, f)
    apply(ob, "WELD", merge_threshold=0.002)
    for _ in range(4):
        n = len(soup(ob)[1])
        if n <= BARK_TRIS:
            break
        apply(ob, "DECIMATE", ratio=BARK_TRIS / n * 0.998, use_collapse_triangulate=True)
    out = soup(ob)
    bpy.data.objects.remove(ob)
    keep = areas(*out) > 1e-9  # the exporter drops zero-area triangles; drop them here so the count is the file's
    return out[0], out[1][keep]


def clusters(pts, w, k):
    """Weighted k-means from a farthest-point start (the highest leaf first). The same input gives the same clusters."""
    mid = [pts[np.argmax(pts[:, 2])]]
    d = np.linalg.norm(pts - mid[0], axis=1)
    for _ in range(k - 1):
        mid.append(pts[np.argmax(d)])
        d = np.minimum(d, np.linalg.norm(pts - mid[-1], axis=1))
    mid = np.array(mid)
    for _ in range(40):
        lab = np.argmin(((pts[:, None, :] - mid[None]) ** 2).sum(2), axis=1)
        mid = np.array([np.average(pts[lab == j], axis=0, weights=w[lab == j]) for j in range(k)])
    return lab, mid


def ball(fine):
    """A closed ball of unit points: 80 triangles (`fine`, an icosphere) or 32 (an octahedron, each face cut in four)."""
    if fine:
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
        d = np.array([q.co for q in bm.verts], float)
        f = np.array([[q.index for q in p.verts] for p in bm.faces])
        bm.free()
    else:
        d = [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]
        f, mids = [], {}

        def mid(i, j):
            if (min(i, j), max(i, j)) not in mids:
                mids[(min(i, j), max(i, j))] = len(d)
                d.append(tuple((np.array(d[i], float) + d[j]) / 2))
            return mids[(min(i, j), max(i, j))]

        for i, j, k in [(a, b, c) for a in (0, 1) for b in (2, 3) for c in (4, 5)]:
            ij, jk, ki = mid(i, j), mid(j, k), mid(k, i)
            f += [(i, ij, ki), (j, jk, ij), (k, ki, jk), (ij, jk, ki)]
        d, f = np.array(d, float), np.array(f)
    d = d / np.linalg.norm(d, axis=1)[:, None]
    p = d[f]
    flip = np.einsum("ij,ij->i", p.mean(1), np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])) < 0
    f[flip] = f[flip][:, ::-1]
    return d, f


def noise3(p, seed):
    """Smooth value noise in -1..1 on whole-number cells, hashed by hand."""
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


def clumps(pts, w):
    """One closed lump a cluster: the 32-triangle ball on the cluster's own axes, `REACH` deviations out, with leaf-sized bumps."""
    lab, mid = clusters(pts, w, CLUMPS)
    d, f = ball(False)
    out = []
    for j in range(CLUMPS):
        q, wj = pts[lab == j] - mid[j], w[lab == j]
        val, vec = np.linalg.eigh((q * wj[:, None]).T @ q / wj.sum())
        r = REACH * np.sqrt(val)
        r = np.maximum(r, 0.62 * r.max())  # never a flat plate: a clump is at least 0.62 as deep as it is wide
        bump = 1 + LUMP * (noise3(d * 2.3 + j * 7.1, SEED) + 0.5 * noise3(d * 4.9 + j * 3.3, SEED + 1))
        low = j in np.argsort(mid[:, 2])[:LOW]  # the lowest clumps hang `DROP` below the rest, so limbs show between them
        at = mid[j] - low * np.array([*((mid[j] - mid.mean(0))[:2] * PULL), DROP])  # and `PULL` nearer the limbs, or they float
        out.append((((d * bump[:, None]) * r) @ vec.T + at, f))
    return out


def core(pts):
    """The heart of the crown, one closed 80-triangle mass behind the clumps: `CORE` of how far the leaves reach from the
    crown's middle in each of 42 directions. Where two clumps part, this is what shows, never the sky."""
    d, f = ball(True)
    mid = (pts.min(0) + pts.max(0)) / 2
    far = pts - mid
    r = np.linalg.norm(far, axis=1)
    near = np.argmax((far / r[:, None]) @ d.T, axis=1)
    reach = np.array([np.percentile(r[near == k], 80) if (near == k).sum() > 8 else np.nan for k in range(len(d))])
    reach = np.where(np.isnan(reach), np.nanmedian(reach), reach)
    out = d * (CORE * reach)[:, None]
    out[:, 2] = np.where(out[:, 2] < 0, out[:, 2] * FLOOR, out[:, 2])  # a flat underside: the heart stops above the low clumps
    return mid + out, f


def merged(parts):
    o = np.cumsum([0] + [len(q) for q, _ in parts])
    return np.concatenate([q for q, _ in parts]), np.concatenate([t + o[j] for j, (_, t) in enumerate(parts)])


def sprays(parts, used):
    """Leaf sprays: blunt kites on the clumps' outer faces, laid like shingles and lifted at the tip."""
    v, f = merged(parts)
    count = (CAP - used - len(f)) // 2
    if count < 1:
        raise SystemExit(f"{NAME}: {len(f)} clump triangles and {used} of bark leave no room under the cap of {CAP}")
    p = v[f]
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    a = np.linalg.norm(n, axis=1)
    n /= a[:, None]
    mid = p.mean(1)
    axis = np.array([*v.mean(0)[:2], v[:, 2].min() + 0.35 * np.ptp(v[:, 2])])
    out = mid - axis
    far = np.linalg.norm(out / (np.ptp(v, axis=0) / 2), axis=1)  # 1 at the crown's own box, less inside
    face_out = np.einsum("ij,ij->i", n, out / np.linalg.norm(out, axis=1)[:, None])
    weight = a * np.clip(far - 0.55, 0, 1) * np.clip(face_out, 0, 1)
    cum = np.cumsum(weight)
    vs, fs = [], []
    for k in range(count):
        u = [hash01(SEED, 21, k, j) for j in range(6)]
        i = min(int(np.searchsorted(cum, (k + u[0]) / count * cum[-1])), len(f) - 1)
        s, t = math.sqrt(u[1]), u[2]
        at = p[i, 0] * (1 - s) + p[i, 1] * s * (1 - t) + p[i, 2] * s * t
        side = np.cross(n[i], [u[3] - 0.5, u[4] - 0.5, 0.6])
        side /= np.linalg.norm(side)
        along = np.cross(side, n[i])
        size = SPRAY * (0.75 + 0.5 * u[5])
        o = len(vs)
        vs += [at - along * size * 0.45 - n[i] * size * 0.12, at + side * size * 0.38 + n[i] * size * 0.10, at + along * size * 0.55 + n[i] * size * 0.42, at - side * size * 0.38 + n[i] * size * 0.10]
        tri = [(o, o + 1, o + 2), (o, o + 2, o + 3)]
        q = np.array(vs[o:])
        if np.dot(np.cross(q[1] - q[0], q[2] - q[0]), n[i]) < 0:
            tri = [(o, o + 2, o + 1), (o, o + 3, o + 2)]
        fs += tri
    return np.array(vs), np.array(fs)


def join(name, parts):
    vs, fs, o = [], [], 0
    for v, f in parts:
        vs.append(v)
        fs.append(f + o)
        o += len(v)
    return obj(name, np.concatenate(vs), np.concatenate(fs))


def build(dump=None):
    v, f, sat = read_source()
    wood = sat < BARK_SAT
    print(f"SOURCE terebinth_r3: {len(f)} triangles, {int(wood.sum())} bark; height {v[:, 2].max():.2f}, box {np.ptp(v[:, 0]):.2f} x {np.ptp(v[:, 1]):.2f}; upper area {upper_area(v, f):.2f} m2; upper half hides (least turn, mean, above) {' / '.join(f'{x:.2f}' for x in cover(v, f))} m2")
    leaf = f[~wood]
    lv = v[np.unique(leaf)]
    box = np.array([lv.min(0), lv.max(0)])
    box[0, 2] -= DROP
    bpy.ops.wm.read_factory_settings(use_empty=True)
    trunk_v, trunk_f = bark(v, f[wood])
    trunk_v[:, 2] -= trunk_v[:, 2].min()
    parts = clumps(v[leaf].mean(1), areas(v, leaf)) + [core(v[leaf].mean(1))]
    for _ in range(4):  # the sprays stand a little outside the clumps, so the clumps are refitted until the whole crown has December's box
        sv, sf = sprays(parts, len(trunk_f))
        c = np.concatenate([merged(parts)[0], sv])
        k = (box[1] - box[0]) / np.ptp(c, axis=0)
        parts = [((q - c.min(0)) * k + box[0], t) for q, t in parts]
    sv, sf = sprays(parts, len(trunk_f))
    crown = join("foliage", [merged(parts), (sv, sf)])
    trunk = join("trunk", [(trunk_v, trunk_f)])
    cv, cf = soup(crown)
    tv, tf = soup(trunk)
    allv, allf = np.concatenate([tv, cv]), np.concatenate([tf, cf + len(tv)])
    print(f"TREE {NAME}: wood {len(tf)}, leaves {len(cf)}, total {len(allf)}; height {allv[:, 2].max():.2f}, crown {np.ptp(cv[:, 0]):.2f} x {np.ptp(cv[:, 1]):.2f}, leaves from {cv[:, 2].min():.2f}, foot {allv[:, 2].min():.3f}; upper area {upper_area(allv, allf):.2f} m2; upper half hides (least turn, mean, above) {' / '.join(f'{x:.2f}' for x in cover(allv, allf))} m2")
    if dump:
        np.savez(dump, src_v=v, src_f=f, src_wood=wood, v=allv, f=allf, wood=np.arange(len(allf)) < len(tf))
    return trunk, crown


def save(trunk, crown, out, blend_dir):
    from export_meshy_decor import _finalize_and_export

    total = len(soup(trunk)[1]) + len(soup(crown)[1])
    if total > CAP:
        raise SystemExit(f"{NAME}: {total} triangles, over its cap of {CAP}")
    _finalize_and_export({"trunk": trunk, "foliage": crown}, os.path.join(out, f"{NAME}.glb"), NAME)
    if blend_dir:
        os.makedirs(blend_dir, exist_ok=True)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(os.path.join(blend_dir, f"{NAME}.blend")), compress=True)


def main():
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(REPO, "art", "meshes", "decor"))
    ap.add_argument("--blend-dir", default=os.path.join(REPO, "art", "src", "terrain", "highland"))
    ap.add_argument("--dump", default=None)
    args = ap.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
    save(*build(args.dump), os.path.abspath(args.out), args.blend_dir)


if __name__ == "__main__":
    main()
