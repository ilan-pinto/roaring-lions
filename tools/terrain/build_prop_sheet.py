"""GH-2648: the one 1024 px prop sheet, and the seven placed props re-packed onto it (the lead, 23 Dec: "Yes, put them in").

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/terrain/build_prop_sheet.py
    # once only, to make the two sources that had none (the shipped geometry, saved as .blend):
    #     ... -- --import-shipped
    # a second tree for a determinism check:
    #     ... -- --out <dir>

Reads `.blend` sources only, so a re-run never reads a GLB an earlier run wrote:
  - the five realistic props accepted on 7 Dec, `art/src/terrain/real/<kind>.blend` (Meshy bakes finished by
    `finish_meshy_real.py`; their 2048 base colour is shrunk into the sheet);
  - `laundry_line` and `rebar`, `art/src/terrain/props/<kind>.blend`: today's shipped geometry, with wear painted here
    over the role's own colour.

Writes `art/meshes/props/<kind>.glb` (zero materials, `extras.rl_role`, UVs moved into the kind's cell),
`art/meshes/props/prop_sheet.jpg` and its identical twin under `assets/meshes/props/` (run `pnpm encode:meshes` after
for the GLB twins). The sheet is 3 x 3 cells; the two spare cells are white, and every prop that is NOT on the sheet
points its UVs there at load (`prop-mesh.ts` SHEET_WHITE_UV), so it draws as before.

Noise is an integer hash: `mathutils.noise` is random per process in Blender 5.2.
"""
import json
import math
import os
import shutil
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(TOOLS)
sys.path.insert(0, TOOLS)
sys.path.insert(0, HERE)

import export_meshy_decor as _decor  # noqa: E402
from props import PROP_ROLES  # noqa: E402

_decor.DECOR_ROLES = frozenset(PROP_ROLES)
_decor.CREDIT = (
    "Ground props (jersey barrier, water tank, satellite dish, laundry line, tyre pile, rebar, wrecked car) -- "
    "AI-generated (Meshy), disclosed per CONTRIBUTING.md; finished in Blender for Roaring Lions"
)

ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = ARGV[ARGV.index('--out') + 1] if '--out' in ARGV else REPO

SHEET, GRID, GUTTER = 1024, 3, 8
CELL = SHEET // GRID  # 341
INNER = CELL - 2 * GUTTER  # 325
JPEG_QUALITY = 92

#: kind -> (column, row from the top). `prop-mesh.ts` pins the white patch to a spare cell.
CELLS = {
    'jersey_barrier': (0, 0), 'water_tank': (1, 0), 'satellite_dish': (2, 0),
    'laundry_line': (0, 1), 'tyre_pile': (1, 1), 'rebar': (2, 1),
    'wrecked_car': (0, 2),
}
ROLES = {
    'jersey_barrier': 'concrete', 'water_tank': 'metal', 'satellite_dish': 'metal', 'laundry_line': 'cloth',
    'tyre_pile': 'rubber', 'rebar': 'rust', 'wrecked_car': 'metal',
}
#: The five accepted props. `tris`: the reduced target. `scale`: metres per accepted metre on Blender X, Y, Z, set to real
#: sizes (the manager, 23 Dec: never more than 10% uneven; these props give no cover and block nothing):
#:   jersey barrier 0.60 m at the foot, 0.81 high; water tank as accepted (1.1 m across, 1.65 high); dish 0.7 m across;
#:   wrecked car 4.2 m long (`long`: scaled evenly after the reduction, which trims the ends), about 1.78 wide. The tyre pile is three of the accepted stacks (below), at their own size.
REAL = {
    'jersey_barrier': {'tris': 400, 'scale': (1.02, 1.02, 1.02)},
    'water_tank': {'tris': 700, 'scale': (1.0, 1.0, 1.0)},
    'satellite_dish': {'tris': 500, 'scale': (0.7, 0.7, 0.7)},
    'wrecked_car': {'tris': 1100, 'long': 4.2},
    'tyre_pile': {'tris': 760, 'scale': (1.0, 1.0, 1.0), 'stacks': True},
}
#: Today's tyre pile covers about twice the accepted stack's ground, so the accepted stack (three tyres) stands three
#: times, turned, with whole tyres taken off two of them: (x, y, yaw degrees, tyres left).
TYRE_STACKS = ((-0.32, -0.28, 0.0, 3), (0.32, -0.21, 127.0, 2), (0.01, 0.29, 251.0, 1))
#: The height of the gap above the first and the second tyre of the accepted stack, metres.
TYRE_GAPS = {1: 0.265, 2: 0.535}
NEW_SOURCES = ('laundry_line', 'rebar')
SHARP_DEGREES = 35.0
#: The lit tone each role draws today (`liftTone(rampForPropRole(role))`, prop-role.ts), sRGB.
ROLE_HEX = {'cloth': 'A9C4D1', 'rust': '806032'}
DUST = np.array([0.440, 0.386, 0.231])  # linear sand, finish_meshy_real.py's


def source_path(kind):
    sub = 'props' if kind in NEW_SOURCES else 'real'
    return os.path.join(REPO, 'art', 'src', 'terrain', sub, kind + '.blend')


def the_mesh(kind):
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    if len(meshes) != 1:
        raise SystemExit(f'[{kind}] expected one mesh object, found {[o.name for o in meshes]}')
    ob = meshes[0]
    ob.data.transform(ob.matrix_world)
    ob.matrix_world = Matrix.Identity(4)
    return ob


def import_shipped():
    """One-time: today's shipped laundry line and rebar, saved as their .blend sources. Refuses to overwrite one."""
    for kind in NEW_SOURCES:
        path = source_path(kind)
        if os.path.exists(path):
            raise SystemExit(f'{path} exists; --import-shipped makes it once')
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=os.path.join(REPO, 'art', 'meshes', 'props', kind + '.glb'))
        ob = the_mesh(kind)
        ob.name = kind
        os.makedirs(os.path.dirname(path), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
        print(f'[{kind}] saved {path}: {len(ob.data.polygons)} faces')


# ---------------------------------------------------------------- colour, noise, resampling
def srgb_to_lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin_to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def u01(x, y, z, seed):
    h = (x.astype(np.int64) * 73856093) ^ (y.astype(np.int64) * 19349663) ^ (z.astype(np.int64) * 83492791) ^ (seed * 2654435761)
    h &= 0xFFFFFFFF
    h = ((h ^ (h >> 16)) * 0x45D9F3B) & 0xFFFFFFFF
    h = ((h ^ (h >> 16)) * 0x45D9F3B) & 0xFFFFFFFF
    return (h ^ (h >> 16)) / 4294967296.0


def vnoise3(p, per_metre, seed):
    q = p * per_metre
    i = np.floor(q)
    f = q - i
    s = f * f * (3 - 2 * f)
    i = i.astype(np.int64)
    out = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = ((s[:, 0] if dx else 1 - s[:, 0]) * (s[:, 1] if dy else 1 - s[:, 1]) * (s[:, 2] if dz else 1 - s[:, 2]))
                out = out + w * u01(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return out


def area_weights(src, dst):
    """(dst, src) matrix: each output texel is the exact area average of the source texels it covers."""
    edges = np.linspace(0, src, dst + 1)
    lo, hi = edges[:-1][:, None], edges[1:][:, None]
    cells = np.arange(src)[None, :]
    overlap = np.clip(np.minimum(hi, cells + 1) - np.maximum(lo, cells), 0, None)
    return overlap / overlap.sum(axis=1, keepdims=True)


def shrink(rgb_srgb, size):
    """Area-average an sRGB image to size x size in linear light."""
    lin = srgb_to_lin(rgb_srgb)
    wy, wx = area_weights(lin.shape[0], size), area_weights(lin.shape[1], size)
    out = np.stack([wy @ lin[:, :, c] @ wx.T for c in range(3)], axis=2)
    return lin_to_srgb(out)


# ---------------------------------------------------------------- the cell images (row 0 = BOTTOM, as Blender's pixels)
def real_cell(kind, ob):
    mats = [m for m in ob.data.materials if m and m.use_nodes]
    images = [n.image for m in mats for n in m.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image]
    if len(images) != 1:
        raise SystemExit(f'[{kind}] expected one base-colour image, found {[i.name for i in images]}')
    img = images[0]
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    return shrink(px.reshape(h, w, 4)[:, :, :3].astype(np.float64), INNER)


def painted_cell(kind, ob):
    """Wear over the role's own colour, painted per texel from the surface point under it."""
    me = ob.data
    me.calc_loop_triangles()
    uv = me.uv_layers.active.data
    verts = np.array([tuple(v.co) for v in me.vertices])
    height = verts[:, 2].max()
    base = srgb_to_lin(np.array([int(ROLE_HEX[ROLES[kind]][i:i + 2], 16) / 255.0 for i in (0, 2, 4)]))
    out = np.zeros((INNER, INNER, 3))
    done = np.zeros((INNER, INNER), dtype=bool)
    ys, xs = np.mgrid[0:INNER, 0:INNER]
    centres = np.stack([(xs + 0.5) / INNER, (ys + 0.5) / INNER], axis=2)
    for tri in me.loop_triangles:
        a, b, c = (np.array(uv[i].uv) for i in tri.loops)
        area = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(area) < 1e-12:
            continue
        lo = np.clip((np.minimum(np.minimum(a, b), c) * INNER).astype(int) - 1, 0, INNER - 1)
        hi = np.clip((np.maximum(np.maximum(a, b), c) * INNER).astype(int) + 2, 1, INNER)
        p = centres[lo[1]:hi[1], lo[0]:hi[0]]
        l1 = ((b[1] - c[1]) * (p[:, :, 0] - c[0]) + (c[0] - b[0]) * (p[:, :, 1] - c[1])) / area
        l2 = ((c[1] - a[1]) * (p[:, :, 0] - c[0]) + (a[0] - c[0]) * (p[:, :, 1] - c[1])) / area
        inside = (l1 >= -0.02) & (l2 >= -0.02) & (1 - l1 - l2 >= -0.02)
        if not inside.any():
            continue
        va, vb, vc = (verts[i] for i in tri.vertices)
        world = l1[inside][:, None] * va + l2[inside][:, None] * vb + (1 - l1[inside] - l2[inside])[:, None] * vc
        grain = 1.0 + 0.16 * (vnoise3(world, 34.0, 11) - 0.5) + 0.10 * (vnoise3(world, 8.0, 23) - 0.5)
        col = base[None, :] * grain[:, None]
        foot = np.clip(1.0 - world[:, 2] / (0.2 * height), 0, 1)
        dust = (foot * (0.25 + 0.5 * vnoise3(world, 11.0, 37)))[:, None]
        col = col * (1 - dust) + DUST[None, :] * dust
        yy, xx = np.nonzero(inside)
        out[lo[1] + yy, lo[0] + xx] = lin_to_srgb(col)
        done[lo[1] + yy, lo[0] + xx] = True
    for _ in range(GUTTER):  # grow the islands so a mip does not pull in the background
        total, n = np.zeros_like(out), np.zeros(done.shape)
        for axis, step in ((0, 1), (0, -1), (1, 1), (1, -1)):
            m = np.roll(done, step, axis)
            total += np.roll(out, step, axis) * m[:, :, None]
            n += m
        grow = ~done & (n > 0)
        out[grow] = total[grow] / n[grow][:, None]
        done |= grow
    out[~done] = out[done].mean(axis=0)
    return out


# ---------------------------------------------------------------- geometry
def reduce_to(kind, ob, target):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6)  # UVs are per loop, so welding keeps them
    bmesh.ops.split_edges(bm, edges=[e for e in bm.edges if len(e.link_faces) > 2])
    bm.to_mesh(ob.data)
    bm.free()
    bpy.context.view_layer.objects.active = ob
    for _ in range(6):
        n = len(ob.data.polygons)
        if n <= target:
            break
        mod = ob.modifiers.new('decimate', 'DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = target / n
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    if len(ob.data.polygons) > target * 1.05:
        raise SystemExit(f'[{kind}] stuck at {len(ob.data.polygons)} triangles, target {target}')


def extent(ob):
    co = np.array([tuple(v.co) for v in ob.data.vertices])
    return co.min(axis=0), co.max(axis=0)


def settle(ob):
    """Centre the ground footprint on the origin and stand the lowest vertex on it."""
    lo, hi = extent(ob)
    ob.data.transform(Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])))


def keep_tyres(me, tyres):
    """Cut the stack at the gap above `tyres` tyres and close what the cut opens. A new face takes its vertex's UV."""
    if tyres not in TYRE_GAPS:
        return
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, TYRE_GAPS[tyres]),
                           plane_no=(0, 0, 1), clear_outer=True)
    rim = [e for e in bm.edges if e.is_boundary]
    if rim:
        made = set(bmesh.ops.holes_fill(bm, edges=rim, sides=0)['faces'])
        uv = bm.loops.layers.uv.active
        for face in made:
            for loop in face.loops:
                old = [other for other in loop.vert.link_loops if other.face not in made]
                if old:
                    loop[uv].uv = old[0][uv].uv
    bm.to_mesh(me)
    bm.free()


def stacks(ob):
    """The accepted tyre stack, stood `TYRE_STACKS` times and joined into one mesh. Every copy shares the UVs."""
    settle(ob)
    made = []
    for x, y, yaw, tyres in TYRE_STACKS:
        copy = ob.copy()
        copy.data = ob.data.copy()
        keep_tyres(copy.data, tyres)
        copy.data.transform(Matrix.Translation((x, y, 0)) @ Matrix.Rotation(math.radians(yaw), 4, 'Z'))
        bpy.context.scene.collection.objects.link(copy)
        made.append(copy)
    bpy.data.objects.remove(ob)
    bpy.ops.object.select_all(action='DESELECT')
    for c in made:
        c.select_set(True)
    bpy.context.view_layer.objects.active = made[0]
    bpy.ops.object.join()
    return made[0]


def fit(ob, spec):
    if 'long' in spec:
        lo, hi = extent(ob)
        k = spec['long'] / (hi[0] - lo[0])
        ob.data.transform(Matrix.Diagonal((k, k, k, 1.0)))
    else:
        ob.data.transform(Matrix.Diagonal((*spec['scale'], 1.0)))
    settle(ob)
    return ob


def into_cell(kind, ob):
    """Move the UVs into the kind's cell. Blender's v runs up; the cell's row is counted from the top."""
    col, row = CELLS[kind]
    x0 = col * CELL + GUTTER
    y0 = SHEET - (row * CELL + GUTTER) - INNER
    for d in ob.data.uv_layers.active.data:
        u, v = d.uv
        if not (-0.001 <= u <= 1.001 and -0.001 <= v <= 1.001):
            raise SystemExit(f'[{kind}] uv ({u:.3f}, {v:.3f}) is outside the unit square')
        d.uv = ((x0 + min(max(u, 0.0), 1.0) * INNER) / SHEET, (y0 + min(max(v, 0.0), 1.0) * INNER) / SHEET)


# ---------------------------------------------------------------- write
def strip_icc(data):
    """Drop every APP2 ICC_PROFILE segment from a JPEG (GH-3007: some Chromium builds refuse the decode)."""
    out, i = bytearray(data[:2]), 2
    while i + 4 <= len(data) and data[i] == 0xFF and data[i + 1] != 0xDA:
        n = int.from_bytes(data[i + 2:i + 4], 'big')
        if not (data[i + 1] == 0xE2 and data[i + 4:i + 16] == b'ICC_PROFILE\0'):
            out += data[i:i + 2 + n]
        i += 2 + n
    return bytes(out + data[i:])


def check_sheet(path, inners):
    """Read the written JPEG back: each kind's pixels are in its own cell, and the cell at SHEET_WHITE_UV is white."""
    img = bpy.data.images.load(path)
    px = np.empty(SHEET * SHEET * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(SHEET, SHEET, 4)[:, :, :3]
    white = px[SHEET - 1 - 852, 852]  # prop-mesh.ts SHEET_WHITE_UV, counted from the top
    if white.min() < 0.99:
        raise SystemExit(f'sheet: the white patch reads {white}')
    for kind, inner in inners.items():
        col, row = CELLS[kind]
        y0 = SHEET - (row * CELL + GUTTER) - INNER
        x0 = col * CELL + GUTTER
        got = px[y0:y0 + INNER, x0:x0 + INNER].mean(axis=(0, 1))
        want = inner.mean(axis=(0, 1))
        if np.abs(got - want).max() > 0.02:
            raise SystemExit(f'sheet: cell of {kind} reads {got}, painted {want}')


def write_sheet(sheet, inners):
    img = bpy.data.images.new('prop_sheet', SHEET, SHEET, alpha=False)
    rgba = np.ones((SHEET, SHEET, 4), dtype=np.float32)
    rgba[:, :, :3] = sheet
    img.pixels.foreach_set(rgba.ravel())
    path = os.path.join(OUT, 'art', 'meshes', 'props', 'prop_sheet.jpg')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.file_format = 'JPEG'
    img.save(filepath=path, quality=JPEG_QUALITY)
    with open(path, 'rb') as f:
        data = strip_icc(f.read())
    with open(path, 'wb') as f:
        f.write(data)
    twin = os.path.join(OUT, 'assets', 'meshes', 'props', 'prop_sheet.jpg')
    os.makedirs(os.path.dirname(twin), exist_ok=True)
    shutil.copyfile(path, twin)
    check_sheet(path, inners)
    print(f'sheet {path}: {len(data)} bytes')


def build():
    sheet = np.ones((SHEET, SHEET, 3))  # the spare cells stay white
    report, inners = {}, {}
    for kind in CELLS:
        path = source_path(kind)
        if not os.path.isfile(path):
            raise SystemExit(f'[{kind}] no source at {path}')
        bpy.ops.wm.open_mainfile(filepath=path)
        ob = the_mesh(kind)
        inner = painted_cell(kind, ob) if kind in NEW_SOURCES else real_cell(kind, ob)
        inners[kind] = inner
        col, row = CELLS[kind]
        cell = np.pad(inner, ((GUTTER, CELL - INNER - GUTTER), (GUTTER, CELL - INNER - GUTTER), (0, 0)), mode='edge')
        top = SHEET - row * CELL  # this cell's upper edge, counting rows of pixels from the bottom
        sheet[top - CELL:top, col * CELL:(col + 1) * CELL] = cell
        if kind in REAL:
            if REAL[kind].get('stacks'):
                ob = stacks(ob)
            reduce_to(kind, ob, REAL[kind]['tris'])
            ob = fit(ob, REAL[kind])
        ob.data.materials.clear()
        if kind in REAL:
            # `_strip` clears the source's custom normals, which alone leaves every edge smooth and smears a dark
            # gradient across the flat panels; the hard edges are marked again by angle. The two shipped shapes keep
            # the normals they ship with today.
            _decor._strip(ob)
            ob.data.set_sharp_from_angle(angle=math.radians(SHARP_DEGREES))
        into_cell(kind, ob)
        ob.data.calc_loop_triangles()
        lo, hi = extent(ob)
        report[kind] = {'tris': len(ob.data.loop_triangles), 'size_m': [round(float(v), 3) for v in hi - lo]}
        _decor._finalize_and_export({ROLES[kind]: ob}, os.path.join(OUT, 'art', 'meshes', 'props', kind + '.glb'), kind)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    write_sheet(sheet, inners)
    print('SHEET_JSON ' + json.dumps(report))


if __name__ == '__main__':
    if '--import-shipped' in ARGV:
        import_shipped()
    else:
        build()
