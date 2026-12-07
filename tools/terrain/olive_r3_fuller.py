"""GH-2049 round 3: the lone olive with a fuller crown, a Blender pass over the round-2 finish (0 Meshy credits).

    /Applications/Blender.app/Contents/MacOS/Blender --background --python tools/terrain/olive_r3_fuller.py -- \
        <round-2 olive.glb> <out dir>

Writes <out>/olive_r3.glb and <out>/olive_r3.blend. The lead's ruling, relayed by RL Mac: a lone olive needs a fuller
crown, with the grove clumping as it is, and sky holes kept between the clumps (fuller, not a ball).

  1. Islands are found on positions welded to 1e-6 (the glTF import splits vertices on UV seams). The largest is the
     trunk with its own crown; every other island is a leaf clump.
  2. Every clump is scaled CLUMP_SCALE about its own bounding-box centre.
  3. The trunk piece's crown grows the same way without tearing: each vertex scales about a SOFT clump centre, a
     Gaussian-weighted mean of K_CLUSTERS k-means centroids of the crown (farthest-point seeds, so no randomness),
     ramped in over the knee (smoothstep from KNEE_LO to KNEE_HI of the height), so the trunk below stays as it was.
  4. The FILL_COUNT largest crown holes are filled. Directions from the crown centre (a Fibonacci sphere, elevation
     ELEV_LO..ELEV_HI) are ray-cast against the mesh; a hole is the open direction farthest from any covered one.
     A rotated copy of a donor clump goes there, at the 75th-percentile hit radius of its neighbourhood (the outer shell), then is moved straight
     onto the nearest surface if it floats (round 2's attach rule). The directions it covers are marked and the next
     hole is chosen, so the fills spread out and the rest of the sky stays open.
  5. One isotropic scale to HEIGHT_M, XY centred on the bounding box, ground at z = 0.

The material, its base-colour PNG, extras.rl_roughness and the node's extras.rl_textured come through from the
round-2 file unchanged: copies keep their UVs, so a filled clump wears its donor's leaf texels. Deterministic: no
mathutils.noise, no random module; two runs give the same bytes.
"""
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ARGS = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = ARGS[0], ARGS[1]
os.makedirs(OUT, exist_ok=True)

CLUMP_SCALE = 1.35
HEIGHT_M = 4.20
K_CLUSTERS = 90           # about one per leaf blob on the trunk piece's twigs (~60 visible in the dimetric render)
SIGMA_M = 0.08            # soft-centre radius, in round-2 metres (3.4 m tall): a blob's own size
KNEE_LO, KNEE_HI = 0.40, 0.58
FILL_COUNT = 3
ELEV_LO, ELEV_HI = math.radians(-15.0), math.radians(65.0)
N_DIRS = 1200
DONOR_RANKS = (1, 2, 3)   # the 2nd-4th largest clumps (index 0 is the largest clump)
DONOR_YAW_DEG = (120.0, 240.0, 75.0)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
assert len(meshes) == 1, f'expected one mesh, got {len(meshes)}'
obj = meshes[0]
bpy.context.view_layer.update()
obj.data.transform(obj.matrix_world)
obj.parent = None
obj.matrix_world = Matrix.Identity(4)
for o in [o for o in bpy.data.objects if o is not obj]:
    bpy.data.objects.remove(o)
mat = obj.data.materials[0]
assert 'rl_roughness' in mat.keys(), 'round-2 material lost extras.rl_roughness'

me = obj.data
bm = bmesh.new()
bm.from_mesh(me)
bm.verts.ensure_lookup_table()
bm.faces.ensure_lookup_table()


def islands(bm):
    """Vertex-index lists of each island, welded by position, largest first (ties by lowest index)."""
    parent = list(range(len(bm.verts)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(a, b):
        ra, rb = root(a), root(b)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)

    first = {}
    for v in bm.verts:
        k = (round(v.co.x, 6), round(v.co.y, 6), round(v.co.z, 6))
        if k in first:
            union(first[k], v.index)
        else:
            first[k] = v.index
    for f in bm.faces:
        i0 = f.verts[0].index
        for v in f.verts[1:]:
            union(i0, v.index)
    groups = {}
    for v in bm.verts:
        groups.setdefault(root(v.index), []).append(v.index)
    return sorted(groups.values(), key=lambda g: (-len(g), min(g)))


def bbox(idx):
    cs = [bm.verts[i].co for i in idx]
    lo = Vector((min(c.x for c in cs), min(c.y for c in cs), min(c.z for c in cs)))
    hi = Vector((max(c.x for c in cs), max(c.y for c in cs), max(c.z for c in cs)))
    return lo, hi


def ray_census(bm, centre, dirs):
    verts = [v.co.copy() for v in bm.verts]
    tree = BVHTree.FromPolygons(verts, [[v.index for v in f.verts] for f in bm.faces])
    hits = []
    for d in dirs:
        loc, _, _, dist = tree.ray_cast(centre, d)
        hits.append(dist if loc is not None else None)
    return hits


facts = {'src': os.path.basename(SRC)}
groups = islands(bm)
main, clumps = groups[0], groups[1:]
z0 = min(v.co.z for v in bm.verts)
z1 = max(v.co.z for v in bm.verts)
H0 = z1 - z0
lo0, hi0 = bbox(range(len(bm.verts)))
facts['before'] = {'islands': len(groups), 'tris': len(bm.faces), 'extent_m': [round(hi0[i] - lo0[i], 3) for i in range(3)]}

# The crown centre and the sampling directions, fixed before anything moves.
crown = [v.co.copy() for v in bm.verts if (v.co.z - z0) / H0 > 0.45]
C = sum(crown, Vector()) / len(crown)
dirs = []
golden = math.pi * (3.0 - math.sqrt(5.0))
for i in range(N_DIRS * 4):
    zc = 1.0 - 2.0 * (i + 0.5) / (N_DIRS * 4)
    el = math.asin(zc)
    if not (ELEV_LO <= el <= ELEV_HI):
        continue
    r = math.sqrt(1.0 - zc * zc)
    dirs.append(Vector((math.cos(golden * i) * r, math.sin(golden * i) * r, zc)))
hits_before = ray_census(bm, C, dirs)
facts['covered_before'] = round(sum(h is not None for h in hits_before) / len(dirs), 3)

# 2. clumps, each about its own centre.
for g in clumps:
    lo, hi = bbox(g)
    c = (lo + hi) / 2
    for i in g:
        v = bm.verts[i]
        v.co = c + (v.co - c) * CLUMP_SCALE

# 3. the trunk piece's crown, about soft clump centres, ramped in over the knee.
pts = [bm.verts[i].co.copy() for i in main if (bm.verts[i].co.z - z0) / H0 > KNEE_LO]
top = max(range(len(pts)), key=lambda k: (pts[k].z, -k))
cent = [pts[top]]
dmin = [(p - cent[0]).length for p in pts]
while len(cent) < K_CLUSTERS:
    k = max(range(len(pts)), key=lambda j: (dmin[j], -j))
    cent.append(pts[k].copy())
    dmin = [min(dmin[j], (pts[j] - cent[-1]).length) for j in range(len(pts))]
for _ in range(12):
    acc = [Vector() for _ in cent]
    cnt = [0] * len(cent)
    for p in pts:
        k = min(range(len(cent)), key=lambda j: ((p - cent[j]).length, j))
        acc[k] += p
        cnt[k] += 1
    cent = [acc[k] / cnt[k] if cnt[k] else cent[k] for k in range(len(cent))]
sig = SIGMA_M * H0 / 3.40
orig = {i: bm.verts[i].co.copy() for i in main}
for i in main:
    p = orig[i]
    t = (p.z - z0) / H0
    w = min(1.0, max(0.0, (t - KNEE_LO) / (KNEE_HI - KNEE_LO)))
    w = w * w * (3.0 - 2.0 * w)
    if w <= 0.0:
        continue
    gs = [math.exp(-((p - c).length_squared) / (2.0 * sig * sig)) for c in cent]
    s = sum(gs)
    if s < 1e-12:
        continue
    cc = sum((c * g for c, g in zip(cent, gs)), Vector()) / s
    bm.verts[i].co = cc + (p - cc) * (1.0 + (CLUMP_SCALE - 1.0) * w)

# 4. fill the largest holes with rotated copies of donor clumps.
hits = ray_census(bm, C, dirs)
covered = [h is not None for h in hits]
facts['covered_after_scale'] = round(sum(covered) / len(dirs), 3)
fills = []
for n in range(FILL_COUNT):
    open_ = [j for j in range(len(dirs)) if not covered[j]]
    if not open_:
        break
    cov = [j for j in range(len(dirs)) if covered[j]]

    def gap(j):
        return min(dirs[j].angle(dirs[k]) for k in cov)
    j = max(open_, key=lambda q: (gap(q), -q))
    d = dirs[j]
    near = sorted(hits[k] for k in cov if hits[k] is not None and dirs[k].angle(d) < math.radians(40.0))
    allh = sorted(h for h in hits if h is not None)
    radius = near[(3 * len(near)) // 4] if near else allh[(3 * len(allh)) // 4]  # the outer shell, not the inner limbs
    donor = clumps[DONOR_RANKS[n % len(DONOR_RANKS)]]
    dlo, dhi = bbox(donor)
    dc = (dlo + dhi) / 2
    size = max(dhi - dlo)
    target = C + d * (radius * 0.92)
    rot = Matrix.Rotation(math.radians(DONOR_YAW_DEG[n % len(DONOR_YAW_DEG)]), 3, 'Z')
    dfaces = sorted({f.index for i in donor for f in bm.verts[i].link_faces})
    geom = [bm.faces[k] for k in dfaces]
    dup = bmesh.ops.duplicate(bm, geom=geom)
    nverts = [e for e in dup['geom'] if isinstance(e, bmesh.types.BMVert)]
    for v in nverts:
        v.co = target + rot @ (v.co - dc)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    newset = {v.index for v in nverts}
    rest = [f for f in bm.faces if f.verts[0].index not in newset]
    tree = BVHTree.FromPolygons([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in rest])
    best = None
    for v in nverts:
        loc, _, _, dist = tree.find_nearest(v.co)
        if loc is not None and (best is None or dist < best[0]):
            best = (dist, loc - v.co)
    moved = 0.0
    per_m = 3.40 / H0
    if best is not None and best[0] * per_m > 0.01:
        step = best[1]
        L = step.length
        delta = step * ((L - 0.01 / per_m) / L)
        for v in nverts:
            v.co += delta
        moved = delta.length * per_m
    ang = math.atan2(size * CLUMP_SCALE / 2.0, radius) if radius > 0 else 0.0
    for k in range(len(dirs)):
        if not covered[k] and dirs[k].angle(d) <= ang:
            covered[k] = True
    fills.append({'dir_el_deg': round(math.degrees(math.asin(max(-1.0, min(1.0, d.z)))), 1),
                  'dir_az_deg': round(math.degrees(math.atan2(d.y, d.x)), 1),
                  'hole_deg': round(math.degrees(gap(j)), 1), 'radius_m': round(radius * per_m, 2),
                  'donor_faces': len(dfaces), 'donor_size_m': round(size * per_m, 2), 'moved_onto_branch_m': round(moved, 3)})
facts['fills'] = fills
facts['covered_after_fill'] = round(sum(ray_census(bm, C, dirs)[k] is not None for k in range(len(dirs))) / len(dirs), 3)

# 5. fit: one isotropic scale to HEIGHT_M, XY centred, grounded.
bm.verts.ensure_lookup_table()
lo, hi = bbox(range(len(bm.verts)))
S = HEIGHT_M / (hi.z - lo.z)
c = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
for v in bm.verts:
    v.co = (v.co - c) * S
bm.normal_update()
bm.to_mesh(me)
me.update()
bm.free()

bm2 = bmesh.new()
bm2.from_mesh(me)
lo2 = Vector((min(v.co.x for v in bm2.verts), min(v.co.y for v in bm2.verts), min(v.co.z for v in bm2.verts)))
hi2 = Vector((max(v.co.x for v in bm2.verts), max(v.co.y for v in bm2.verts), max(v.co.z for v in bm2.verts)))
facts['after'] = {'islands': len(islands(bm2)), 'tris': len(bm2.faces), 'extent_m': [round(hi2[i] - lo2[i], 3) for i in range(3)]}
bm2.free()

obj.name = 'olive_r3'
me.name = 'olive_r3'
obj['rl_textured'] = True
for k in [k for k in obj.keys() if k != 'rl_textured']:
    del obj[k]
glb = os.path.join(OUT, 'olive_r3.glb')
bpy.ops.export_scene.gltf(filepath=glb, export_format='GLB', export_extras=True, export_animations=False,
                          export_yup=True, export_apply=True, export_materials='EXPORT', export_image_format='AUTO',
                          export_texcoords=True, export_normals=True, export_tangents=False, use_selection=False)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'olive_r3.blend'), compress=True)
facts['glb'] = glb
print('FACTS ' + json.dumps(facts))
