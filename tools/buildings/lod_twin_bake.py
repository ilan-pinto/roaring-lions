"""A LOD1 twin built from numbers and coloured by its own small bake (GH-3043): the shed, the pump house, the concrete
post. The house's twin (GH-974, `author_house_lod1.py`) is the pattern.

An author script describes its building as planar polygons (`Shell`, pure Python: no Blender needed to read a shape),
then `author()` builds ONE object (role `wall`: one instanced draw), unwraps it, bakes the full mesh's base colour onto
a 512 px atlas with Cycles selected-to-active (colour only, no light), and writes the .blend, the .glb and the atlas.
Metallic is zeroed on the source for the bake (glTF's default metallic 1 would read as black albedo). No Meshy call,
no noise: two runs write the same bytes.

Blender's frame throughout: x, y = -glTF z, z up, metres. The game camera sees +x, -y and the top.
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))

TEX_PX = 512
HIDDEN_UV_SCALE = 0.4      # faces the camera never sees get few texels
CAGE = 0.35                # m, how far outside a twin face the bake ray starts
BOUNDS_TOL = 0.06          # m, the twin against the full mesh, per axis


class Shell:
    """Planar polygons, each wound so its normal points where it is told to."""

    def __init__(self):
        self.polys = []
        self.shade = {}      # polygon index -> factor on its baked colour (an opening's inside: see `_shade`)
        self.paint = {}      # polygon index -> (donor polygon index, factor): for a face the bake cannot see

    def poly(self, pts, want, shade=None):
        p = [tuple(float(c) for c in q) for q in pts]
        nx = ny = nz = 0.0
        for i, a in enumerate(p):                       # Newell's normal, good for any planar polygon
            b = p[(i + 1) % len(p)]
            nx += (a[1] - b[1]) * (a[2] + b[2])
            ny += (a[2] - b[2]) * (a[0] + b[0])
            nz += (a[0] - b[0]) * (a[1] + b[1])
        if nx * want[0] + ny * want[1] + nz * want[2] < 0:
            p = p[::-1]
        if shade is not None:
            self.shade[len(self.polys)] = shade
        self.polys.append(p)

    def tri_count(self):
        return sum(len(p) - 2 for p in self.polys)

    def bounds(self):
        pts = [q for p in self.polys for q in p]
        return [min(q[i] for q in pts) for i in range(3)], [max(q[i] for q in pts) for i in range(3)]

    def box(self, x0, x1, y0, y1, z0, z1, skip=("z-",)):
        faces = {
            "x-": ([(x0, y0, z0), (x0, y1, z0), (x0, y1, z1), (x0, y0, z1)], (-1, 0, 0)),
            "x+": ([(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)], (1, 0, 0)),
            "y-": ([(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], (0, -1, 0)),
            "y+": ([(x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)], (0, 1, 0)),
            "z-": ([(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0)], (0, 0, -1)),
            "z+": ([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], (0, 0, 1)),
        }
        for name, (pts, want) in faces.items():
            if name not in skip:
                self.poly(pts, want)

    def wall(self, axis, plane, sign, u0, u1, z0, z1, hole=None):
        """A vertical wall on `axis` = `plane`, spanning u (the other horizontal axis) and z, with one rectangular
        hole (hu0, hu1, hz0, hz1) cut out of it as four strips round it."""
        want = (sign, 0, 0) if axis == "x" else (0, sign, 0)
        rects = [(u0, u1, z0, z1)]
        if hole:
            a0, a1, b0, b1 = hole
            rects = [(u0, u1, z0, b0), (u0, u1, b1, z1), (u0, a0, b0, b1), (a1, u1, b0, b1)]
        for (a, b, c, d) in rects:
            if b - a > 1e-6 and d - c > 1e-6:
                pt = (lambda u, z: (plane, u, z)) if axis == "x" else (lambda u, z: (u, plane, z))
                self.poly([pt(a, c), pt(b, c), pt(b, d), pt(a, d)], want)

    def reveal(self, axis, plane, sign, hole, depth, shade=None):
        """The four sides of an opening, going `depth` inward from the wall."""
        a0, a1, b0, b1 = hole
        inner = plane - sign * depth
        pt = (lambda p, u, z: (p, u, z)) if axis == "x" else (lambda p, u, z: (u, p, z))
        side = (lambda d: (0, d, 0)) if axis == "x" else (lambda d: (d, 0, 0))
        self.poly([pt(plane, a0, b0), pt(plane, a1, b0), pt(inner, a1, b0), pt(inner, a0, b0)], (0, 0, 1), shade)
        self.poly([pt(plane, a0, b1), pt(plane, a1, b1), pt(inner, a1, b1), pt(inner, a0, b1)], (0, 0, -1), shade)
        self.poly([pt(plane, a0, b0), pt(plane, a0, b1), pt(inner, a0, b1), pt(inner, a0, b0)], side(1), shade)
        self.poly([pt(plane, a1, b0), pt(plane, a1, b1), pt(inner, a1, b1), pt(inner, a1, b0)], side(-1), shade)

    def drum(self, cx, cy, r, z0, z1, n=10):
        ring = [(cx + r * math.cos(2 * math.pi * k / n), cy + r * math.sin(2 * math.pi * k / n)) for k in range(n)]
        for k in range(n):
            (xa, ya), (xb, yb) = ring[k], ring[(k + 1) % n]
            self.poly([(xa, ya, z0), (xb, yb, z0), (xb, yb, z1), (xa, ya, z1)],
                      ((xa + xb) / 2 - cx, (ya + yb) / 2 - cy, 0))
        self.poly([(x, y, z1) for x, y in ring], (0, 0, 1))


def check(name, shell, ceiling, full_lo, full_hi):
    """The twin's own refusals, before anything is written."""
    tris = shell.tri_count()
    if tris > ceiling:
        raise SystemExit(f"{name}: {tris} triangles over the ceiling {ceiling}")
    lo, hi = shell.bounds()
    for i, axis in enumerate("xyz"):
        if abs(lo[i] - full_lo[i]) > BOUNDS_TOL or abs(hi[i] - full_hi[i]) > BOUNDS_TOL:
            raise SystemExit(f"{name}: {axis} runs {lo[i]:.3f}..{hi[i]:.3f}, the full mesh "
                             f"{full_lo[i]:.3f}..{full_hi[i]:.3f} (tolerance {BOUNDS_TOL})")


# ---- everything below needs Blender ----

def _twin_object(name, shell):
    import bmesh
    import bpy
    verts, faces = [], []
    for p in shell.polys:
        base = len(verts)
        verts += p
        faces.append(tuple(range(base, base + len(p))))
    me = bpy.data.meshes.new("wall")
    me.from_pydata(verts, [], faces)
    me.validate()
    ob = bpy.data.objects.new("wall", me)
    bpy.context.collection.objects.link(ob)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(me)
    bm.free()
    mat = bpy.data.materials.new(name)
    me.materials.append(mat)
    return ob


def _unwrap(name, ob):
    import bmesh
    import bpy
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.002, scale_to_bounds=False)
    bm = bmesh.from_edit_mesh(ob.data)
    uv = bm.loops.layers.uv.active
    hidden = 0
    for f in bm.faces:
        n = f.normal
        if n.x < 0.1 and n.y > -0.1 and n.z < 0.5:
            hidden += 1
            for loop in f.loops:
                loop[uv].uv *= HIDDEN_UV_SCALE
    bmesh.update_edit_mesh(ob.data)
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, margin=max(0.0015, 6.0 / TEX_PX), shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    print(f"[{name}] unwrapped: {len(ob.data.polygons)} polygons, {hidden} hidden-facing (UV x{HIDDEN_UV_SCALE})")


def _inside(uvs, grow=2.0):
    """Texel mask (rows from v = 0) of one UV polygon in pixels, grown by `grow`: its own shape, not its box."""
    import numpy as np
    ys, xs = np.mgrid[0:TEX_PX, 0:TEX_PX] + 0.5
    inside = np.zeros((TEX_PX, TEX_PX), dtype=bool)
    near = np.zeros((TEX_PX, TEX_PX), dtype=bool)
    for i, (ax, ay) in enumerate(uvs):
        bx, by = uvs[(i + 1) % len(uvs)]
        if ay != by:
            cross = ((ay > ys) != (by > ys)) & (xs < (bx - ax) * (ys - ay) / (by - ay) + ax)
            inside ^= cross
        ex, ey = bx - ax, by - ay
        t = np.clip(((xs - ax) * ex + (ys - ay) * ey) / max(ex * ex + ey * ey, 1e-9), 0.0, 1.0)
        near |= (xs - ax - t * ex) ** 2 + (ys - ay - t * ey) ** 2 <= grow * grow
    return inside | near


def _shade(twin, img, shades, paints):
    """Darken the listed polygons' texels. The bake is colour only, so the inside of an opening comes out as pale as
    the wall round it; on the full mesh the shadow does that work."""
    import numpy as np
    px = np.empty(TEX_PX * TEX_PX * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(TEX_PX, TEX_PX, 4)
    uv = twin.data.uv_layers.active.data

    def mask(i):
        return _inside([(uv[k].uv[0] * TEX_PX, uv[k].uv[1] * TEX_PX) for k in twin.data.polygons[i].loop_indices])

    factor = np.ones((TEX_PX, TEX_PX), dtype=np.float32)
    for i, f in shades.items():
        m = mask(i)
        factor[m] = np.minimum(factor[m], f)
    px[:, :, :3] *= factor[:, :, None]
    for i, (donor, f) in paints.items():
        px[mask(i), :3] = np.median(px[mask(donor), :3], axis=0) * f
    img.pixels.foreach_set(px.ravel())


def _bake(name, twin, full_objs, out_tex, shades, paints, post=None):
    import bpy
    for o in full_objs:
        for m in o.data.materials:
            if m and m.use_nodes:
                for n in m.node_tree.nodes:
                    if n.type == "BSDF_PRINCIPLED":
                        for link in list(n.inputs["Metallic"].links):
                            m.node_tree.links.remove(link)
                        n.inputs["Metallic"].default_value = 0.0
    img = bpy.data.images.new(f"{name}_base_color", TEX_PX, TEX_PX, alpha=False)
    img.generated_color = (0.32, 0.29, 0.26, 1.0)
    for m in twin.data.materials:
        m.use_nodes = True
        nt = m.node_tree
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        nt.nodes.active = node
        node.select = True
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = 1
    sc.cycles.use_denoising = False
    bpy.ops.object.select_all(action="DESELECT")
    for o in full_objs:
        o.select_set(True)
    twin.select_set(True)
    bpy.context.view_layer.objects.active = twin
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, margin=6, margin_type="EXTEND",
                        use_selected_to_active=True, cage_extrusion=CAGE, max_ray_distance=0.0, use_clear=True)
    if shades or paints:
        _shade(twin, img, shades, paints)
    if post:
        post(twin, img, full_objs)
    img.filepath_raw = out_tex
    img.file_format = "JPEG"
    bpy.context.scene.render.image_settings.quality = 90
    img.save()
    # Reload from disk, so the GLB carries exactly the committed JPEG's bytes.
    bpy.data.images.remove(img)
    img = bpy.data.images.load(out_tex)
    img.name = f"{name}_base_color"
    img.pack()
    return img


def _finish(twin, img):
    import bpy
    mat = bpy.data.materials.new("material")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 1.0
    twin.data.materials.clear()
    twin.data.materials.append(mat)
    twin.name = "wall"
    twin.data.name = "wall"
    twin["rl_role"] = "wall"


def author(name, shell, ceiling, src_full, out_glb, out_blend, out_tex, credit):
    """Fresh scene: import the full mesh, build the twin, bake, save and export."""
    import bpy
    sys.path.insert(0, HERE)
    import kit
    kit.new_scene()
    bpy.ops.import_scene.gltf(filepath=src_full)
    full_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    full_pts = [o.matrix_world @ v.co for o in full_objs for v in o.data.vertices]
    full_tris = sum(len(p.vertices) - 2 for o in full_objs for p in o.data.polygons)
    full_lo = [min(p[i] for p in full_pts) for i in range(3)]
    full_hi = [max(p[i] for p in full_pts) for i in range(3)]
    check(name, shell, ceiling, full_lo, full_hi)
    twin = _twin_object(name, shell)
    if len(twin.data.polygons) != len(shell.polys):     # `shade` is by polygon index
        raise SystemExit(f"{name}: {len(shell.polys)} polygons described, {len(twin.data.polygons)} built")
    _unwrap(name, twin)
    img = _bake(name, twin, full_objs, out_tex, shell.shade, shell.paint)
    for o in full_objs:
        bpy.data.meshes.remove(o.data)    # frees the name `wall` for the twin
    _finish(twin, img)
    kit.save(out_blend)
    os.makedirs(os.path.dirname(out_glb), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_glb, export_format="GLB", use_selection=False, export_apply=True,
        export_yup=True, export_skins=False, export_animations=False, export_extras=True,
        export_materials="EXPORT", export_image_format="JPEG", export_jpeg_quality=90, export_copyright=credit,
    )
    print(f"[{name}] {shell.tri_count()} tris of {full_tris}; texture {TEX_PX}px; {os.path.getsize(out_glb)} bytes")
