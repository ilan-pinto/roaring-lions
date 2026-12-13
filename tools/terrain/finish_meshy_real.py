"""GH-2049 round 1 (PR 2095 spec, section 5): finish the round-1 Meshy remeshes for the in-game A/B beside the shipped
decor and props. The script writes <name>_meshy.glb and <name>_meshy.blend into <out dir>; only the .blend is kept, as
art/src/terrain/real/<name>.blend (it packs its 2048 base colour, so a committed GLB would duplicate it). The build slice
re-exports each GLB from its .blend with this script's own export call (below), never art/meshes/ by hand. The spec named
assets/meshes/mock/real/; the landing PR moved them, because assets/meshes/ must mirror art/meshes/. The round-2 olive
and terebinth entries below are kept as the record of what the lead was shown; only olive_r3b and terebinth_r3 are kept.

The water tank (remesh 01a24a8e-ae42-7625-b8c0-5fdeaffece26, of image-to-3D 01a24134, meshy-6-lite) came first; its
constants sit at the top, its call keeps the three-argument form, and its output is unchanged by the round-1 additions:
  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/terrain/finish_meshy_real.py -- \
      <meshy model.glb> <shipped art/meshes/props/water_tank.glb> <out dir>

The other ten (slab, rock_limestone, boulder_basalt, rock_basalt, terebinth, olive, jersey_barrier, wrecked_car,
tyre_pile, satellite_dish) name themselves first and take their fit, colour targets, roughness and dust from ASSETS:
  ... finish_meshy_real.py -- <asset> <meshy model.glb> <shipped glb> <out dir>
They differ from the tank in three ways: the shipped ISOTROPIC fit convention (below) instead of a stretched footprint;
a per-mask retint whose highlights pass a soft knee (p99 at 1.35 x the mask median, then the top 1% clipped) where the
tank hard-clips at 1.35; and a 2048 base colour, box-filtered in linear light from the source bake after padding.

The tank's steps, in this order (round 1 follows it with its own retint; padding LAST so dust and rust are padded too):
  1. XY scaled to the shipped tank's BODY footprint (not the torn skirt), Z to the spec's 1.65 m (FIT_HEIGHT), centred on
     the body, origin at ground contact;
  2. de-light the bake: albedo * (median(L) / L)^0.85, L = coverage-normalised Gaussian of linear luma, sigma 6% of the edge;
     renormalise the median luma to the SOURCE's own median, cap luma at 1.35 x that median; then retint to galvanised
     grey (GALVANISED, luma 0.30) keeping the de-lit detail ratio, with a world-space zinc mottle;
  3. dust band at the foot (+ settled dust on up-facing faces), rust streaks down from the top rim / filler cap, the
     mid seam and the base bolts -- world-space, integer-hash noise only (no mathutils.noise, no Python hash());
  4. edge-pad every UV island 16 px at 2048, the rest filled with the island mean (mip stability);
  5. one dielectric material, one base-colour image, roughness 0.55 (worn painted metal), extras.rl_roughness 0.55,
     node extras.rl_textured = true, no clips.
"""
import json
import math
import os
import sys

import bpy
import bmesh
import numpy as np

ARGS = sys.argv[sys.argv.index('--') + 1:]
# Round 1 (the other ten): `-- <asset> <meshy model.glb> <shipped glb> <out dir>`; the water tank's own call keeps its
# three-argument form. Every asset below except the tank follows the SHIPPED export convention
# (export_meshy_decor.py / export_meshy_props.py): ONE isotropic scale per family on that family's calibration axis,
# XY centred on the bbox, ground contact at z = 0 -- never stretched into the shipped bbox.
ASSET = ARGS.pop(0) if ARGS and not ARGS[0].endswith('.glb') else 'water_tank'
SRC, SHIPPED, OUT = ARGS[0], ARGS[1], ARGS[2]
os.makedirs(OUT, exist_ok=True)
TANK = ASSET == 'water_tank'
TEX_OUT = 2048  # round 1's export size; the tank kept its source 2048


def srgb_hex(h):
    c = np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


# Colour targets. `luma` is a LINEAR median the finished mask is renormalised to; `hue` is the chroma reference
# (sRGB hex; only its chromaticity is used) and `pull` how far the source chroma moves toward it (0 keeps the source
# colour, 1 replaces it). From the spec (section 2, RL Mac's table): limestone 0.35-0.60 warm buff-grey, basalt median
# 0.13 (#5C5650), aged concrete 0.30-0.40, rubber 0.023-0.06, olive lit #9EA287 / shaded #7B8063, terebinth leaf
# #3F4A2B, rust (0.181, 0.057, 0.017). MINE (not in the spec), each labelled in the report: the limestone hex #B9AF9A
# and its 0.45 (mid-band), the concrete hex #A7A39B and 0.35 (mid-band), rubber 0.04 (mid-band), the olive foliage
# 0.28 (the midpoint of its lit and shaded lumas) on the midpoint hue, both barks (#6F685E, 0.14), the dish's
# chalked white 0.60, and the trunk/crown split heights read off each tree's own profile.
LIMESTONE = {'luma': 0.45, 'hue': 'B9AF9A', 'pull': 0.85}
BASALT = {'luma': 0.13, 'hue': '5C5650', 'pull': 0.85}
CONCRETE = {'luma': 0.35, 'hue': 'A7A39B', 'pull': 0.85}
RUBBER = {'luma': 0.04, 'hue': '333333', 'pull': 1.0}
BARK = {'luma': 0.14, 'hue': '6F685E', 'pull': 0.9}
OLIVE_LEAF = {'luma': 0.28, 'hue': '8D9175', 'pull': 0.85}
TEREBINTH_LEAF = {'luma': float(srgb_hex('3F4A2B') @ np.array([0.2126, 0.7152, 0.0722])), 'hue': '3F4A2B', 'pull': 0.85}
CHALK_WHITE = {'luma': 0.60, 'hue': 'F2F1EE', 'pull': 1.0}
# GH-2049 round 2 (the lead, 7 Dec: "a terebinth scaled to sit right beside the cedars"): the terebinth fits on 'width', its
# widest horizontal extent, at 4.4 m: 1.2 x the widest shipped cedar (3.7 m), RL Mac's number (MINE). Round 1 fitted it to
# the cedar's 5.4 m height, which left the crown 8.07 m across. Nothing else about it changes.
# fit: (axis, metres, align-to-+X; axis 'z' height, 'width' widest horizontal extent, 'longest' any); colour: one target, 'keep' (de-light only), or ('tree', crown_frac, trunk, crown[, limb luma threshold]).
ASSETS = {
    'slab': {'fit': ('longest', 1.50, False), 'colour': LIMESTONE, 'rough': 0.95, 'dust': 0.0},
    'rock_limestone': {'fit': ('longest', 0.75, False), 'colour': LIMESTONE, 'rough': 0.95, 'dust': 0.0},
    'boulder_basalt': {'fit': ('longest', 2.50, False), 'colour': BASALT, 'rough': 0.95, 'dust': 0.0},
    'rock_basalt': {'fit': ('longest', 0.75, False), 'colour': BASALT, 'rough': 0.95, 'dust': 0.0},
    'terebinth': {'fit': ('width', 4.40, False), 'colour': ('tree', 0.30, BARK, TEREBINTH_LEAF), 'rough': 0.6, 'dust': 0.0},
    'olive': {'fit': ('z', 3.40, False), 'colour': ('tree', 0.40, BARK, OLIVE_LEAF), 'rough': 0.8, 'dust': 0.0, 'attach': True},
    'jersey_barrier': {'fit': ('longest', 1.80, True), 'colour': CONCRETE, 'rough': 0.95, 'dust': 0.15},
    'wrecked_car': {'fit': ('longest', 3.60, True), 'colour': 'keep', 'rough': 0.55, 'dust': 0.20},
    'tyre_pile': {'fit': ('z', 0.80, False), 'colour': RUBBER, 'rough': 0.97, 'dust': 0.10},
    'satellite_dish': {'fit': ('z', 1.00, False), 'colour': CHALK_WHITE, 'rough': 0.6, 'dust': 0.0},
    # GH-2049 round 3 (the lead, 7 Dec: taller than the cedars, which are 5.4 / 4.4 / 3.3 m): a NEW image-to-3D, task
    # 01a25222-8573-7749-8ec3-cc4ddf93a0fb (meshy-6, 22,240 triangles, never remeshed), fitted to 6.0 m tall (RL Mac's
    # number). Its pale-baked bark goes to round 1's bark grey; its leaves to the spec's 3F4A2B. The raw triangles are cut
    # here by a collapse decimate to `decimate`, before the fit. RL Mac asked for 4,000-6,000; the lead picked 9,000
    # (8 Dec), the cut that keeps 19.4 m2 of the crown's upper-half surface against 16.2 at 6,000.
    'terebinth_r3': {'fit': ('z', 6.00, False), 'colour': ('tree', 0.30, BARK, TEREBINTH_LEAF, 0.13), 'rough': 0.6,
                     'dust': 0.0, 'decimate': 9000},
    # GH-2049 round 3, the Meshy fallback olive (RL Mac: the olive_r3 fill read as round blobs on twigs): image-to-3D
    # 01a25228-3644-7104-af85-f3eff06c8a79 (meshy-6, 19,259 triangles), a twisted double trunk under a full ragged crown of
    # 57 pieces. Fitted to 4.2 m tall on round 2's bark and leaf targets. `floaters`: a piece of at most that many faces
    # whose nearest OTHER piece is farther than that many metres (at the fitted size) is a loose flake at the crown's edge,
    # and is moved, rigidly, onto its nearest neighbour (round 2's attach rule, but to any piece, not only the trunk's).
    'olive_r3b': {'fit': ('z', 4.20, False), 'colour': ('tree', 0.35, BARK, OLIVE_LEAF), 'rough': 0.8, 'dust': 0.0,
                  'decimate': 6000, 'floaters': (60, 0.15)},
}
if not TANK and ASSET not in ASSETS:
    raise SystemExit(f'unknown asset {ASSET}; known: water_tank, {", ".join(ASSETS)}')
CFG = ASSETS.get(ASSET)

# Source-frame constants read off the profile (z bands of model.glb, Blender Z-up, before scaling):
BODY_BANDS = ((-0.64, -0.48), (0.47, 0.63))  # the tank's bottom and top rims: clean cylinder, no torn flaps
SRC_TOP_RIM, SRC_SEAM, SRC_BASE = 0.60, 0.0, -0.62  # rust sources (top rim + filler cap, mid seam, base bolts)
RUST = np.array([0.181, 0.057, 0.017], dtype=np.float64)  # linear, dielectric
DUST = np.array([0.440, 0.386, 0.231], dtype=np.float64)  # linear sand
ROUGHNESS = 0.55
# Look fix from the reference (factory manager, 6 Dec, after the Bethlehem roofscape comparison): light galvanised
# grey, not the try's dark olive; and the spec's 1.65 m height with the shipped footprint kept, so the tank is taller
# than wide (non-uniform: XY by the body-width fit, Z by the height fit).
GALVANISED = np.array([0.300, 0.299, 0.296])  # linear, luma 0.30 (weathered zinc read as a dielectric paint class)
FIT_HEIGHT = True
PAD_PX = 16
BARK_BLUR_PX = 8  # the round-3 limb split's blur, at the 4096 source bake


# ---------------------------------------------------------------- deterministic integer hash noise
def h32(*xs):
    """murmur3-style finaliser over int arrays -> uint32; identical across processes."""
    h = np.uint32(0x9E3779B9) * np.ones(np.broadcast(*[np.asarray(x) for x in xs]).shape, dtype=np.uint32)
    for x in xs:
        k = (np.asarray(x).astype(np.int64) & 0xFFFFFFFF).astype(np.uint32)
        k = (k * np.uint32(0xCC9E2D51)).astype(np.uint32)
        k = ((k << np.uint32(15)) | (k >> np.uint32(17))).astype(np.uint32)
        k = (k * np.uint32(0x1B873593)).astype(np.uint32)
        h = (h ^ k).astype(np.uint32)
        h = ((h << np.uint32(13)) | (h >> np.uint32(19))).astype(np.uint32)
        h = (h * np.uint32(5) + np.uint32(0xE6546B64)).astype(np.uint32)
    h ^= h >> np.uint32(16); h = (h * np.uint32(0x85EBCA6B)).astype(np.uint32)
    h ^= h >> np.uint32(13); h = (h * np.uint32(0xC2B2AE35)).astype(np.uint32)
    h ^= h >> np.uint32(16)
    return h


def u01(*xs):
    return h32(*xs).astype(np.float64) / 4294967296.0


def vnoise2(x, y, seed):
    xi, yi = np.floor(x), np.floor(y)
    fx, fy = x - xi, y - yi
    sx, sy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    xi, yi = xi.astype(np.int64), yi.astype(np.int64)
    a, b = u01(xi, yi, seed), u01(xi + 1, yi, seed)
    c, d = u01(xi, yi + 1, seed), u01(xi + 1, yi + 1, seed)
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy


def fbm2(x, y, seed, octaves=4):
    s, amp, tot = 0.0, 0.5, 0.0
    for o in range(octaves):
        s = s + amp * vnoise2(x * (2 ** o), y * (2 ** o), seed + o * 101)
        tot += amp; amp *= 0.5
    return s / tot


# ---------------------------------------------------------------- colour space
def srgb_to_lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin_to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def luma(rgb):
    return rgb[..., 0] * 0.2126 + rgb[..., 1] * 0.7152 + rgb[..., 2] * 0.0722


# ---------------------------------------------------------------- blur (no scipy in Blender): FFT Gaussian at 1/4 res
def gauss_fft(img, sigma):
    hgt, wid = img.shape
    ph, pw = hgt * 2, wid * 2  # zero padding: no wrap-around
    pad = np.zeros((ph, pw)); pad[:hgt, :wid] = img
    fy = np.fft.fftfreq(ph)[:, None]; fx = np.fft.rfftfreq(pw)[None, :]
    kern = np.exp(-2 * (math.pi ** 2) * (sigma ** 2) * (fx ** 2 + fy ** 2))
    return np.fft.irfft2(np.fft.rfft2(pad) * kern, s=(ph, pw))[:hgt, :wid]


def norm_blur(val, mask, sigma_full, factor=4):
    hgt, wid = val.shape
    v = (val * mask).reshape(hgt // factor, factor, wid // factor, factor).mean(axis=(1, 3))
    m = mask.astype(np.float64).reshape(hgt // factor, factor, wid // factor, factor).mean(axis=(1, 3))
    bv, bm = gauss_fft(v, sigma_full / factor), gauss_fft(m, sigma_full / factor)
    small = bv / np.maximum(bm, 1e-6)
    # bilinear upsample back to full res (texel centres)
    ys = (np.arange(hgt) + 0.5) / factor - 0.5; xs = (np.arange(wid) + 0.5) / factor - 0.5
    y0 = np.clip(np.floor(ys).astype(int), 0, hgt // factor - 1); x0 = np.clip(np.floor(xs).astype(int), 0, wid // factor - 1)
    y1 = np.clip(y0 + 1, 0, hgt // factor - 1); x1 = np.clip(x0 + 1, 0, wid // factor - 1)
    wy = np.clip(ys - y0, 0, 1)[:, None]; wx = np.clip(xs - x0, 0, 1)[None, :]
    top = small[y0][:, x0] * (1 - wx) + small[y0][:, x1] * wx
    bot = small[y1][:, x0] * (1 - wx) + small[y1][:, x1] * wx
    return top * (1 - wy) + bot * wy


# ---------------------------------------------------------------- read the shipped tank
def mesh_world_verts(obj):
    return np.array([tuple(obj.matrix_world @ v.co) for v in obj.data.vertices])


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SHIPPED)
ship = np.concatenate([mesh_world_verts(o) for o in bpy.data.objects if o.type == 'MESH'])
if TANK:
    ship_body = ship[(ship[:, 2] > 0.41) & (ship[:, 2] < 1.51)]
    ship_w = float(np.mean([np.quantile(ship_body[:, 0], .95) - np.quantile(ship_body[:, 0], .05),
                            np.quantile(ship_body[:, 1], .95) - np.quantile(ship_body[:, 1], .05)]))
ship_h = float(ship[:, 2].max() - ship[:, 2].min())

# ---------------------------------------------------------------- 1. import, triangulate, scale, place
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
obj = [o for o in bpy.data.objects if o.type == 'MESH'][0]
for o in list(bpy.data.objects):
    if o is not obj:
        bpy.data.objects.remove(o)
obj.data.transform(obj.matrix_world); obj.matrix_world.identity()
bm = bmesh.new(); bm.from_mesh(obj.data); bmesh.ops.triangulate(bm, faces=bm.faces[:]); bm.to_mesh(obj.data); bm.free()


def welded_islands(me):
    """Face counts of each island, welded by position (the glTF import splits vertices on UV seams), largest first."""
    key = {}
    for v in me.vertices:
        key.setdefault(tuple(round(c, 6) for c in v.co), []).append(v.index)
    par = list(range(len(me.vertices)))
    def rt(i):
        while par[i] != i:
            par[i] = par[par[i]]; i = par[i]
        return i
    for group in key.values():
        for j in group[1:]:
            par[rt(j)] = rt(group[0])
    for f in me.polygons:
        for j in f.vertices[1:]:
            par[rt(j)] = rt(f.vertices[0])
    n = {}
    for f in me.polygons:
        r = rt(f.vertices[0]); n[r] = n.get(r, 0) + 1
    return sorted(n.values(), reverse=True)


FLOATERS = None
if not TANK and CFG.get('floaters'):
    from mathutils.bvhtree import BVHTree
    max_faces, min_gap = CFG['floaters']
    me = obj.data
    key = {}
    for v in me.vertices:
        key.setdefault(tuple(round(c, 6) for c in v.co), []).append(v.index)
    par = list(range(len(me.vertices)))
    def frt(i):
        while par[i] != i:
            par[i] = par[par[i]]; i = par[i]
        return i
    for group in key.values():
        for j in group[1:]:
            par[frt(j)] = frt(group[0])
    for f in me.polygons:
        for j in f.vertices[1:]:
            par[frt(j)] = frt(f.vertices[0])
    pieces, pfaces = {}, {}
    for v in me.vertices:
        pieces.setdefault(frt(v.index), []).append(v.index)
    for f in me.polygons:
        r = frt(f.vertices[0]); pfaces[r] = pfaces.get(r, 0) + 1
    zz = [v.co.z for v in me.vertices]
    per_m = CFG['fit'][1] / (max(zz) - min(zz))  # the fit is on height for every asset that names `floaters`
    FLOATERS = []
    for r, g in sorted(pieces.items(), key=lambda kv: (-len(kv[1]), min(kv[1]))):
        if pfaces.get(r, 0) > max_faces:
            continue
        gs = set(g)
        co = [v.co.copy() for v in me.vertices]
        tree = BVHTree.FromPolygons(co, [list(f.vertices) for f in me.polygons if f.vertices[0] not in gs])
        best = None
        for i in g:
            hit, _, _, d = tree.find_nearest(co[i])
            if hit is not None and (best is None or d < best[0]):
                best = (d, i, hit)
        if best is None or best[0] * per_m <= min_gap:
            continue
        d, i, hit = best
        step = hit - co[i]
        step = step * ((step.length + 0.01 / per_m) / step.length)
        for j in g:
            me.vertices[j].co += step
        FLOATERS.append({'faces': pfaces.get(r, 0), 'gap_m': round(d * per_m, 3), 'moved_m': round(step.length * per_m, 3)})
    me.update()

DECIMATED = None
if not TANK and CFG.get('decimate'):
    # GH-2049 round 3: a collapse decimate (UVs interpolated, so the bake still lands) to the target triangle count. It
    # never merges two islands; an island it reduces to nothing would be a lost clump, so the island census is reported
    # before and after, and a loss stops the run.
    before = welded_islands(obj.data); tris0 = len(obj.data.polygons)
    # Weld the seam splits first (UVs live on loops, so welding keeps them): decimated unwelded, the seams opened into
    # 1,357 islands from 88.
    # Then split the edges three or more faces share (2,170 on the round-3 terebinth, where leaf cards meet a limb): the
    # collapse never touches a non-manifold edge, and with them it stalled at 11,856.
    bm = bmesh.new(); bm.from_mesh(obj.data); bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6)
    multi = [e for e in bm.edges if len(e.link_faces) > 2]
    bmesh.ops.split_edges(bm, edges=multi); bm.to_mesh(obj.data); bm.free()
    # One collapse pass lands short of the target (22,240 -> 11,856 for 5,000 asked: it keeps seam and boundary edges), so
    # the pass repeats on the remainder, at most four times, until the count is within 5% of the target.
    bpy.context.view_layer.objects.active = obj
    for _ in range(4):
        n = len(obj.data.polygons)
        if n <= CFG['decimate'] * 1.05:
            break
        mod = obj.modifiers.new('decimate', 'DECIMATE'); mod.decimate_type = 'COLLAPSE'
        mod.ratio = CFG['decimate'] / n; mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    after = welded_islands(obj.data)
    DECIMATED = {'split_multi_face_edges': len(multi), 'tris_before': tris0, 'tris_after': len(obj.data.polygons), 'islands_before': len(before),
                 'islands_after': len(after), 'smallest_island_faces_before': before[-1], 'smallest_island_faces_after': after[-1]}
    if len(after) < len(before):
        raise SystemExit(f'decimate lost {len(before) - len(after)} islands: {DECIMATED}')
src = mesh_world_verts(obj)
if not TANK and CFG.get('attach'):
    # GH-2049 round 2 (RL Mac: "if any really float, close the gap to the nearest branch ... don't remove any"): the olive's
    # remesh leaves its loose clumps as separate pieces, 3-56 cm (at 3.4 m) clear of the tree. Each piece is moved, rigidly
    # and on its own, straight onto the nearest point of the largest piece (trunk, limbs and most of the crown), so that its
    # nearest vertex sits 1 cm inside it. Nothing is added, removed, filled or rescaled, and the UVs are untouched. Pieces are
    # found on WELDED positions: the glTF import splits vertices along UV seams, which are not gaps.
    from mathutils.bvhtree import BVHTree
    key = {}
    for v in obj.data.vertices:
        key.setdefault(tuple(round(c, 6) for c in v.co), []).append(v.index)
    par = list(range(len(obj.data.vertices)))
    def root(i):
        while par[i] != i:
            par[i] = par[par[i]]; i = par[i]
        return i
    for group in key.values():
        for j in group[1:]:
            par[root(j)] = root(group[0])
    for f in obj.data.polygons:
        for j in f.vertices[1:]:
            par[root(j)] = root(f.vertices[0])
    pieces = {}
    for v in obj.data.vertices:
        pieces.setdefault(root(v.index), []).append(v.index)
    order = sorted(pieces.values(), key=lambda g: (-len(g), min(g)))
    main = set(order[0])
    co = [v.co.copy() for v in obj.data.vertices]
    tree = BVHTree.FromPolygons(co, [list(f.vertices) for f in obj.data.polygons if f.vertices[0] in main])
    hgt = float(src[:, 2].max() - src[:, 2].min())
    per_m = CFG['fit'][1] / hgt if CFG['fit'][0] == 'z' else 1.0
    moved = []
    for g in order[1:]:
        best = None
        for i in g:
            hit, _, _, d = tree.find_nearest(co[i])
            if best is None or d < best[0]:
                best = (d, i, hit)
        d, i, hit = best
        step = hit - co[i]
        if step.length > 0:
            step = step * ((step.length + 0.01 / per_m) / step.length)
        for j in g:
            obj.data.vertices[j].co += step
        moved.append({'verts': len(g), 'gap_m': round(d * per_m, 3), 'moved_m': round(step.length * per_m, 3)})
    obj.data.update()
    src = mesh_world_verts(obj)
    ATTACHED = moved
else:
    ATTACHED = None
if not TANK:
    axis, target, align = CFG['fit']
    if align:  # export_meshy_props.py's _align_horizontal: the footprint's principal axis onto +X (closed-form 2x2 PCA)
        mx, my = src[:, 0].mean(), src[:, 1].mean()
        cxx = ((src[:, 0] - mx) ** 2).mean(); cyy = ((src[:, 1] - my) ** 2).mean(); cxy = ((src[:, 0] - mx) * (src[:, 1] - my)).mean()
        ang = 0.5 * math.atan2(2.0 * cxy, cxx - cyy)
        ca, sa = math.cos(-ang), math.sin(-ang)
        for v in obj.data.vertices:
            v.co.x, v.co.y = ca * v.co.x - sa * v.co.y, sa * v.co.x + ca * v.co.y
        obj.data.update(); src = mesh_world_verts(obj)
    ext = src.max(0) - src.min(0)
    S = SZ = target / float(ext[2] if axis == 'z' else max(ext[0], ext[1]) if axis == 'width' else ext.max())
    cx, cy = (src[:, 0].min() + src[:, 0].max()) / 2, (src[:, 1].min() + src[:, 1].max()) / 2
    z0 = float(src[:, 2].min())
    for v in obj.data.vertices:
        v.co.x = (v.co.x - cx) * S; v.co.y = (v.co.y - cy) * S; v.co.z = (v.co.z - z0) * S
    obj.data.update()
    fin = mesh_world_verts(obj)
    facts = {'asset': ASSET, 'fit': [axis, target, align], 'aligned_deg': (-math.degrees(ang) if align else 0.0),
             'src_extent': ext.tolist(), 'scale': S, 'shipped_bbox': (ship.max(0) - ship.min(0)).tolist(),
             'final_bbox_min': fin.min(0).tolist(), 'final_bbox_max': fin.max(0).tolist(),
             'final_extent': (fin.max(0) - fin.min(0)).tolist(), 'tris': len(obj.data.polygons)}
    if ATTACHED is not None:
        facts['attached'] = ATTACHED
    if DECIMATED is not None:
        facts['decimated'] = DECIMATED
    if FLOATERS is not None:
        facts['floaters_moved'] = FLOATERS
sel = np.zeros(len(src), bool) if TANK else None
for a, b in (BODY_BANDS if TANK else ()):
    sel |= (src[:, 2] >= a) & (src[:, 2] < b)
body = src[sel] if TANK else None
if TANK:
    qx = (np.quantile(body[:, 0], .05), np.quantile(body[:, 0], .95)); qy = (np.quantile(body[:, 1], .05), np.quantile(body[:, 1], .95))
    src_w = float(np.mean([qx[1] - qx[0], qy[1] - qy[0]]))
    cx, cy = (qx[0] + qx[1]) / 2, (qy[0] + qy[1]) / 2
    S = ship_w / src_w
    z0 = float(src[:, 2].min())
    SZ = ship_h / float(src[:, 2].max() - z0) if FIT_HEIGHT else S
    for v in obj.data.vertices:
        v.co.x = (v.co.x - cx) * S; v.co.y = (v.co.y - cy) * S; v.co.z = (v.co.z - z0) * SZ
    obj.data.update()
    fin = mesh_world_verts(obj)
    toz = lambda zs: (zs - z0) * SZ  # source z -> final z
    facts = {'ship_body_width': ship_w, 'ship_height': ship_h, 'src_body_width': src_w, 'src_body_centre': [cx, cy],
             'src_lift': -z0, 'scale_xy': S, 'scale_z': SZ, 'body_h_over_d': float((BODY_BANDS[1][1] - BODY_BANDS[0][0]) * SZ / ship_w), 'final_bbox_min': fin.min(0).tolist(), 'final_bbox_max': fin.max(0).tolist(),
             'final_height': float(fin[:, 2].max()), 'tris': len(obj.data.polygons)}

# ---------------------------------------------------------------- the bake
mat0 = obj.data.materials[0]
base_img = None
for n in mat0.node_tree.nodes:
    if n.type == 'BSDF_PRINCIPLED':
        lk = n.inputs['Base Color'].links
        if lk:
            base_img = lk[0].from_node.image
W, H = base_img.size
px = np.empty(W * H * 4, dtype=np.float32); base_img.pixels.foreach_get(px)
px = px.reshape(H, W, 4).astype(np.float64)  # row 0 = bottom (v = 0)
alb = srgb_to_lin(px[..., :3])
facts['base_image'] = [base_img.name, W, H, base_img.colorspace_settings.name]

# ---------------------------------------------------------------- UV rasterisation: per-texel world position + normal + coverage
pos = np.zeros((H, W, 3)); nrm = np.zeros((H, W, 3)); cov = np.zeros((H, W), bool)
uvl = obj.data.uv_layers.active.data
me = obj.data
for poly in me.polygons:
    li = list(poly.loop_indices)
    uv = np.array([tuple(uvl[i].uv) for i in li]) * [W, H] - 0.5
    P = np.array([tuple(me.vertices[me.loops[i].vertex_index].co) for i in li])
    N = np.array(tuple(poly.normal))
    (x0, y0), (x1, y1), (x2, y2) = uv
    den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
    if abs(den) < 1e-9:
        continue
    xa, xb = int(max(0, math.floor(uv[:, 0].min() - 1))), int(min(W - 1, math.ceil(uv[:, 0].max() + 1)))
    ya, yb = int(max(0, math.floor(uv[:, 1].min() - 1))), int(min(H - 1, math.ceil(uv[:, 1].max() + 1)))
    gx, gy = np.meshgrid(np.arange(xa, xb + 1), np.arange(ya, yb + 1))
    l0 = ((y1 - y2) * (gx - x2) + (x2 - x1) * (gy - y2)) / den
    l1 = ((y2 - y0) * (gx - x2) + (x0 - x2) * (gy - y2)) / den
    l2 = 1 - l0 - l1
    # conservative: within ~0.75 px of the triangle (edge distance = barycentric x altitude)
    alt = [abs(den) / max(1e-9, math.hypot(x1 - x2, y1 - y2)), abs(den) / max(1e-9, math.hypot(x2 - x0, y2 - y0)),
           abs(den) / max(1e-9, math.hypot(x0 - x1, y0 - y1))]
    inside = (l0 * alt[0] >= -0.75) & (l1 * alt[1] >= -0.75) & (l2 * alt[2] >= -0.75)
    if not inside.any():
        continue
    yy, xx = gy[inside], gx[inside]
    b0, b1, b2 = np.clip(l0[inside], 0, 1), np.clip(l1[inside], 0, 1), np.clip(l2[inside], 0, 1)
    s = b0 + b1 + b2; b0, b1, b2 = b0 / s, b1 / s, b2 / s
    pos[yy, xx] = b0[:, None] * P[0] + b1[:, None] * P[1] + b2[:, None] * P[2]
    nrm[yy, xx] = N
    cov[yy, xx] = True
facts['coverage'] = float(cov.mean())

# ---------------------------------------------------------------- 2. de-light
lum = luma(alb)
src_median = float(np.median(lum[cov]))
# The spec's sigma is 6% of the texture edge. Taken in UV space it stepped brightness per island (islands that are
# neighbours in UV are not neighbours on the model: look2 shows the dark triangles), so the low-pass runs in WORLD
# space at the same reach: 0.06 * W texels converted to metres by this asset's own mean texel density.
area = float(sum(p.area for p in me.polygons))
px_per_m = math.sqrt(float(cov.sum()) / area)
sig_m = 0.06 * W / px_per_m
cell = sig_m / 4
lo = pos[cov].min(0) - 3 * sig_m
dims = np.ceil((pos[cov].max(0) + 3 * sig_m - lo) / cell).astype(int) + 1
ijk = np.clip(np.round((pos[cov] - lo) / cell).astype(int), 0, dims - 1)
flat = np.ravel_multi_index(ijk.T, dims)
gs = np.bincount(flat, weights=lum[cov], minlength=int(np.prod(dims))).reshape(dims)
gc = np.bincount(flat, minlength=int(np.prod(dims))).astype(np.float64).reshape(dims)
def gblur3(g, sigma):
    for ax in range(3):
        n = g.shape[ax]; k = np.arange(-int(3 * sigma) - 1, int(3 * sigma) + 2); w = np.exp(-0.5 * (k / sigma) ** 2); w /= w.sum()
        g = np.apply_along_axis(lambda r: np.convolve(r, w, mode='same'), ax, g)
    return g
gL = gblur3(gs, 4.0) / np.maximum(gblur3(gc, 4.0), 1e-9)
fpos = (pos - lo) / cell
i0 = np.clip(np.floor(fpos).astype(int), 0, dims - 2); f = np.clip(fpos - i0, 0, 1)
L = np.zeros((H, W))
for dx in (0, 1):
    for dy in (0, 1):
        for dz in (0, 1):
            wgt = (f[..., 0] if dx else 1 - f[..., 0]) * (f[..., 1] if dy else 1 - f[..., 1]) * (f[..., 2] if dz else 1 - f[..., 2])
            L += wgt * gL[i0[..., 0] + dx, i0[..., 1] + dy, i0[..., 2] + dz]
L[~cov] = 1.0
facts['delight_space'] = {'px_per_m': px_per_m, 'sigma_m': sig_m, 'cell_m': cell, 'grid': dims.tolist()}
if TANK:
    ref = float(np.median(L[cov]))
    alb = alb * ((ref / np.maximum(L, 1e-4)) ** 0.85)[..., None]
    med = float(np.median(luma(alb)[cov]))
    alb *= src_median / med
    cap = 1.35 * src_median
    l2 = luma(alb)
    over = l2 > cap
    alb[over] *= (cap / l2[over])[:, None]
    facts['delight'] = {'src_median_luma': src_median, 'src_p99_luma': float(np.quantile(lum[cov], .99)),
                        'lowpass_median': ref, 'cap': cap, 'capped_share': float(over[cov].mean()),
                        'out_median_luma': float(np.median(luma(alb)[cov])), 'out_p99_luma': float(np.quantile(luma(alb)[cov], .99))}

    # ---------------------------------------------------------------- 2b. retint to galvanised grey (keeps the de-lit detail)
    x, y, z = pos[..., 0], pos[..., 1], pos[..., 2]
    ratio = luma(alb) / src_median
    mottle = 0.92 + 0.16 * fbm2(np.arctan2(y, x) * 5 + x * 3, z * 4, 4242, 4)  # dull zinc patches, world space
    alb = GALVANISED[None, None, :] * (ratio * mottle)[..., None]
    facts['retint'] = {'target_median_luma': float(luma(GALVANISED)), 'out_median_luma': float(np.median(luma(alb)[cov]))}

    # ---------------------------------------------------------------- 3. dust and rust (world space)
    theta = np.arctan2(y, x)  # body centred on the origin
    vert = np.abs(nrm[..., 2]) < 0.6
    K = 56  # angular columns round the tank
    rust_amt = np.zeros((H, W))
    for si, (zs, frac_on, lmin, lmax) in enumerate(((toz(SRC_TOP_RIM), 0.55, 0.12, 0.50),
                                                    (toz(SRC_SEAM), 0.28, 0.06, 0.25),
                                                    (toz(SRC_BASE) + 0.04, 0.35, 0.03, 0.10))):
        col_f = (theta + math.pi) / (2 * math.pi) * K + u01(si, 7) * 1.0
        col = np.floor(col_f).astype(np.int64) % K
        fr = col_f - np.floor(col_f)
        on = u01(col, si, 1) < frac_on
        centre = 0.3 + 0.4 * u01(col, si, 2)
        half = 0.08 + 0.22 * u01(col, si, 3)
        length = lmin + (lmax - lmin) * u01(col, si, 4)
        strength = 0.5 + 0.45 * u01(col, si, 5)
        across = np.clip(1 - np.abs(fr - centre) / half, 0, 1) ** 1.5
        t = (zs - z) / length
        down = np.where((t >= 0) & (t <= 1), (1 - t) ** 1.6, 0.0)
        wobble = 0.6 + 0.4 * fbm2(theta * 40 + si * 13.0, z * 30, 900 + si, 3)
        rust_amt = np.maximum(rust_amt, on * across * down * strength * wobble)
    # small rust blooms right at the sources (seam line, bolts, rim)
    for si, zs in enumerate((toz(SRC_TOP_RIM), toz(SRC_SEAM), toz(SRC_BASE) + 0.04)):
        band = np.clip(1 - np.abs(z - zs) / 0.025, 0, 1) * (fbm2(theta * 25, z * 25, 300 + si, 3) > 0.55)
        rust_amt = np.maximum(rust_amt, band * 0.55)
    rust_amt *= vert  # rust runs down walls; never on the lid or the pallet top
    rust_tint = RUST * (0.85 + 0.3 * fbm2(theta * 18, z * 18, 77, 3))[..., None]
    alb = alb + (rust_tint - alb) * (rust_amt * 0.9)[..., None]
    foot = np.clip(1 - z / 0.18, 0, 1) ** 2 * (0.55 + 0.45 * fbm2(theta * 9, z * 14, 501, 4))
    settle = np.where(nrm[..., 2] > 0.5, 0.18 * (0.6 + 0.4 * fbm2(x * 6, y * 6, 611, 3)), 0.0)
    dust_amt = np.clip(np.maximum(foot * 0.5, settle), 0, 1)
    alb = alb + (DUST - alb) * dust_amt[..., None]
    facts['weathering'] = {'rust_share_gt_0.2': float((rust_amt[cov] > 0.2).mean()), 'dust_share_gt_0.2': float((dust_amt[cov] > 0.2).mean())}
else:
    ref = float(np.median(L[cov]))
    alb = alb * ((ref / np.maximum(L, 1e-4)) ** 0.85)[..., None]
    x, y, z = pos[..., 0], pos[..., 1], pos[..., 2]
    height = float(z[cov].max())
    colour = CFG['colour']
    if isinstance(colour, tuple) and colour[0] == 'tree':
        # trunk and crown split by GEOMETRY (as export_meshy_decor.py's TREE does), never by source hue: below the crown's
        # measured bottom, plus the near-axis core a little way into it.
        _, crown_frac, bark, leaf = colour[:4]
        rad = np.hypot(x, y)
        trunk = (z < crown_frac * height) | ((rad < 0.06 * height) & (z < (crown_frac + 0.15) * height))
        if len(colour) > 4:
            # GH-2049 round 3: the terebinth_r3's pale limbs climb through the crown, where a height split paints them leaf
            # green. Its bake separates them cleanly (bark median luma ~0.38, leaves ~0.04), so above the split a texel is
            # bark where the SOURCE luma, blurred over BARK_BLUR_PX (coverage-normalised, so no speckle), passes the
            # threshold: the geometric mean of the two medians, read off this tree, not guessed.
            thr = colour[4]
            blum = norm_blur(lum, cov, BARK_BLUR_PX)
            limb = cov & ~trunk & (blum > thr)
            facts['limb_split'] = {'threshold_luma': thr, 'blur_px': BARK_BLUR_PX, 'limb_share': float(limb.sum() / cov.sum())}
            trunk = trunk | limb
        masks = [('trunk', cov & trunk, bark), ('crown', cov & ~trunk, leaf)]
    else:
        masks = [('all', cov, colour)]
    facts['masks'] = {}
    for mname, m, tgt in masks:
        if not m.any():
            facts['masks'][mname] = {'texels': 0}
            continue
        lm = luma(alb)
        med_m = float(np.median(lm[m]))
        ratio = lm / max(med_m, 1e-6)
        # "Clamp the 99th percentile to 1.35 times the target" read as a soft knee: above the median, compress so the
        # mask's p99 lands on 1.35, then clip the top 1%. A hard clip at 1.35 flattened 36-40% of the olive's crown
        # (r1 test); the tank, committed first, keeps its hard clip.
        p99 = float(np.quantile(ratio[m], .99))
        knee = 0.35 / (p99 - 1.0) if p99 > 1.35 else 1.0
        ratio = np.where(ratio > 1.0, 1.0 + (ratio - 1.0) * knee, ratio)
        capped = m & (ratio > 1.35)
        ratio = np.minimum(ratio, 1.35)
        info = {'texels_share': float(m.sum() / cov.sum()), 'src_median_luma': float(np.median(lum[m])),
                'src_p99_luma': float(np.quantile(lum[m], .99)), 'p99_ratio': p99, 'knee_gain': knee,
                'clipped_share': float(capped.sum() / m.sum())}
        if tgt == 'keep':
            keep_med = info['src_median_luma']
            alb[m] = alb[m] * (keep_med * ratio[m] / np.maximum(lm[m], 1e-6))[:, None]
            info['target_luma'] = keep_med
        else:
            t = srgb_hex(tgt['hue']); ct = t / luma(t)
            cs = alb[m] / np.maximum(lm[m], 1e-6)[:, None]
            ch = cs + (ct[None, :] - cs) * tgt['pull']
            alb[m] = ch * (tgt['luma'] * ratio[m])[:, None]
            info.update({'target_luma': tgt['luma'], 'hue': tgt['hue'], 'pull': tgt['pull']})
        info['out_median_luma'] = float(np.median(luma(alb)[m]))
        facts['masks'][mname] = info
    if CFG['dust'] > 0:  # a dust band at the foot, the tank's recipe without the tank's streaks
        theta = np.arctan2(y, x)
        foot = np.clip(1 - z / CFG['dust'], 0, 1) ** 2 * (0.55 + 0.45 * fbm2(theta * 9, z * 14, 501, 4))
        dust_amt = np.clip(foot * 0.5, 0, 1)
        alb = alb + (DUST - alb) * dust_amt[..., None]
        facts['weathering'] = {'dust_m': CFG['dust'], 'dust_share_gt_0.2': float((dust_amt[cov] > 0.2).mean())}

# ---------------------------------------------------------------- 4. edge-pad 16 px, then fill with the island mean
filled = cov.copy()
for _ in range(PAD_PX * W // 2048):
    acc = np.zeros_like(alb); cnt = np.zeros((H, W))
    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
        sh_f = np.roll(np.roll(filled, dy, 0), dx, 1); sh_a = np.roll(np.roll(alb, dy, 0), dx, 1)
        acc += sh_a * sh_f[..., None]; cnt += sh_f
    grow = (~filled) & (cnt > 0)
    alb[grow] = acc[grow] / cnt[grow][:, None]
    filled |= grow
alb[~filled] = alb[cov].mean(axis=0)
facts['padded_share'] = float(filled.mean())

# ---------------------------------------------------------------- 5. material, image, export
if not TANK and W > TEX_OUT:  # round 1 ships at 2048 (RL Mac's ruling for the mock shoot): a box filter in LINEAR light,
    f = W // TEX_OUT            # after the padding, so the 16 px pad lands as 16 px at 2048
    alb = alb.reshape(H // f, f, W // f, f, 3).mean(axis=(1, 3)); H, W = H // f, W // f
    facts['texture_out'] = [W, H]
out_px = np.ones((H, W, 4)); out_px[..., :3] = lin_to_srgb(alb)
out_px = np.round(out_px * 255) / 255
NAME = ASSET
ROUGH = ROUGHNESS if TANK else CFG['rough']
img = bpy.data.images.new(f'{NAME}_base_color', W, H, alpha=False)
img.colorspace_settings.name = 'sRGB'
img.pixels.foreach_set(out_px.astype(np.float32).ravel())
img.filepath_raw = os.path.join(OUT, f'{NAME}_base_color.png'); img.file_format = 'PNG'; img.save(); img.pack()

mat = bpy.data.materials.new(f'{NAME}_meshy'); mat.use_nodes = True
nt = mat.node_tree
bsdf = [n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'][0]
tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = img
nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Metallic'].default_value = 0.0
bsdf.inputs['Roughness'].default_value = ROUGH
mat['rl_roughness'] = ROUGH
obj.data.materials.clear(); obj.data.materials.append(mat)
for m in list(bpy.data.materials):
    if m is not mat:
        bpy.data.materials.remove(m)
for im in list(bpy.data.images):
    if im is not img:
        bpy.data.images.remove(im)
obj.name = NAME; obj.data.name = NAME
obj['rl_textured'] = True
for k in [k for k in obj.keys() if k not in ('rl_textured',)]:
    del obj[k]

glb = os.path.join(OUT, f'{NAME}_meshy.glb')
bpy.ops.export_scene.gltf(filepath=glb, export_format='GLB', export_extras=True, export_animations=False,
                          export_yup=True, export_apply=True, export_materials='EXPORT', export_image_format='AUTO',
                          export_texcoords=True, export_normals=True, export_tangents=False, use_selection=False)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, f'{NAME}_meshy.blend'), compress=True)
facts['glb'] = glb
print('FACTS ' + json.dumps(facts))
