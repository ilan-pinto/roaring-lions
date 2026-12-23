"""Author `wall_lod1`: the lower-detail twin of the Compound Wall (GH-974).

    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --python tools/buildings/author_wall_lod1.py

Writes art/src/buildings/wall_lod1.blend (and its atlas, wall_lod1_base_color.jpg) and art/meshes/buildings/wall_lod1.glb.

Why. `wall.glb` is a Meshy remesh of 3,087 triangles (nodes `roof` 77 + `wall`
3,010). A per-tile run draws it once per tile, and walls were about 2.3 ms of the
Rujm redo's centre frame. GH-974 built a 310-triangle twin with recessed grooves;
GH-3043 (the lead's number: about 100) replaces the relief with flat quads. It is
a deliberate simplification to a measured budget, not a reduction of the standing
art: the full wall stays.

How. Nothing here is a decimate. The twin is built from numbers MEASURED off
`wall.glb` and made of planar quads:

  1. the outline: ray-cast the full wall's SURFACE (not its vertices: a flat top
     has no vertex under most of its length) along its run. It is a flat 1.40 m
     top, 3.00 m long, 0.60 m thick, and the tool refuses to run if that stops
     being true (then the twin needs a profile, not a box);
  2. a `roof` coping cap (COPING m) and a `wall` body, flush on both sides. The
     quads are still cut in courses, a left-over of the flat-tone build; the cuts
     carry no colour now.

Colour. The stone courses and their joints are the full wall's own, baked onto the
twin's small atlas (512 px, colour only, no light: `lod_twin_bake`), so the twin
ships ONE material like the other twins. This replaces GH-974's option (a), one
texel of the full wall's bake per face: flat faces read as smooth concrete panels
beside the full wall's rough stone. Nothing is painted on: no drawn joint line.

The unwrap is its own: instanced walls run both ways, so both long faces are seen
and neither gets `lod_twin_bake`'s reduced "hidden face" share.

ONE mesh, role `wall` (the roof coping and the body joined; GH-974), so a per-tile
run costs one draw per chunk-set. Real metres, forward +X (the run direction, as
`wall.glb`). No noise: two runs write the same bytes.
"""
import math
import os
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import kit  # noqa: E402
import lod_twin_bake as B  # noqa: E402

REPO = os.path.dirname(os.path.dirname(HERE))
SRC_FULL = os.path.join(REPO, "art", "meshes", "buildings", "wall.glb")
# Spelled out so tools/src/mesh_ownership.test.ts can read what this writes.
OUT_GLB = os.path.join(REPO, "art", "meshes", "buildings", "wall_lod1.glb")
OUT_BLEND = os.path.join(REPO, "art", "src", "buildings", "wall_lod1.blend")
OUT_TEX = os.path.join(REPO, "art", "src", "buildings", "wall_lod1_base_color.jpg")

HALF = 1.5            # half a tile along the run, m
SLAB = 1.0 / 32.0     # top-line sampling width, m
COPING = 0.12         # the `roof` cap, m (replaces nothing: the full wall's coping reads ~0.11-0.13)
COURSES = 3           # quad cuts up the body
JOINTS = ((-0.8, -0.2, 0.45, 0.95), (-1.1, -0.5, 0.15, 0.8), (-0.9, -0.35, 0.3, 1.05))   # quad cuts per course
TOP_STONES = 6        # quad cuts along the coping
END_CUT = 0.04        # the last quad cut before the tile's end, m
RAYS_Y = 7
TRI_CEILING = 110
CREDIT = ("Compound wall LOD1 (GH-974, GH-3043) -- built in Blender from code "
          "(tools/buildings/author_wall_lod1.py), derived from art/meshes/buildings/wall.glb, "
          "project original")


def measure_full(objs):
    """Top line and half thickness of the imported full wall."""
    deps = bpy.context.evaluated_depsgraph_get()
    deps.update()
    tris, verts = [], []
    for o in objs:
        base = len(verts)
        verts += [o.matrix_world @ v.co for v in o.data.vertices]
        for poly in o.data.polygons:
            vs = [base + i for i in poly.vertices]
            tris += [(vs[0], vs[i], vs[i + 1]) for i in range(1, len(vs) - 1)]
    tree = BVHTree.FromPolygons(verts, tris)
    # Ray-cast the SURFACE, not the vertices: a flat top face has no vertex
    # under most of its length, so a vertex census reads it as a notch.
    n = int(round(2 * HALF / SLAB))
    top = [0.0] * n
    ys = [-0.27 + 0.54 * k / (RAYS_Y - 1) for k in range(RAYS_Y)]
    for i in range(n):
        for sub in (0.2, 0.5, 0.8):
            x = -HALF + (i + sub) * SLAB
            for y in ys:
                hit = tree.ray_cast(Vector((x, y, 4.0)), Vector((0, 0, -1)))
                if hit[0] is not None:
                    top[i] = max(top[i], hit[0].z)
    half_t = max(max(p.y for p in verts), -min(p.y for p in verts))
    return top, half_t, verts


def build(top_h, t):
    """The twin's quads. `Shell.poly` winds each to face the wanted direction."""
    shell = B.Shell()
    hc = top_h - COPING                   # body top / coping bottom
    course = hc / COURSES
    end = HALF - END_CUT
    stones = [-HALF + (end + HALF) * k / TOP_STONES for k in range(TOP_STONES + 1)]
    for s in (-1.0, 1.0):
        def block(xa, xb, z0, z1):
            shell.poly([(xa, s * t, z0), (xb, s * t, z0), (xb, s * t, z1), (xa, s * t, z1)], (0.0, s, 0.0))

        for i in range(COURSES):
            cuts = (-HALF, *JOINTS[i], end)
            for k in range(len(cuts) - 1):
                block(cuts[k], cuts[k + 1], i * course, (i + 1) * course)
        block(end, HALF, 0.0, hc)
        for k in range(TOP_STONES // 2):
            block(stones[2 * k], stones[2 * k + 2], hc, top_h)
        block(end, HALF, hc, top_h)
    for xa, xb in zip(stones, [*stones[1:]]):
        shell.poly([(xa, -t, top_h), (xb, -t, top_h), (xb, t, top_h), (xa, t, top_h)], (0, 0, 1))
    shell.poly([(end, -t, top_h), (HALF, -t, top_h), (HALF, t, top_h), (end, t, top_h)], (0, 0, 1))
    for x, nx in ((-HALF, -1.0), (HALF, 1.0)):
        shell.poly([(x, -t, 0.0), (x, t, 0.0), (x, t, hc), (x, -t, hc)], (nx, 0, 0))
        shell.poly([(x, -t, hc), (x, t, hc), (x, t, top_h), (x, -t, top_h)], (nx, 0, 0))
    return shell


def unwrap(ob):
    """Every face at the same texel density: a wall tile is rotated to its run, so no side is hidden."""
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.002, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(rotate=True, margin=max(0.0015, 6.0 / B.TEX_PX), shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


def main():
    kit.new_scene()
    bpy.ops.import_scene.gltf(filepath=SRC_FULL)
    full_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    top, t, full_pts = measure_full(full_objs)
    if max(top) - min(top) > 0.03 or abs(max(top) - 1.40) > 0.02:
        raise SystemExit(f"wall_lod1: the full wall's top line is not flat any more "
                         f"({min(top):.3f}..{max(top):.3f}); this twin is a box with courses, give it a profile")
    top_h = sum(top) / len(top)
    if abs(t - 0.30) > 0.02:
        raise SystemExit(f"wall_lod1: thickness {t:.3f} is not 0.30 half")
    shell = build(top_h, 0.30)
    full_lo = [min(p[i] for p in full_pts) for i in range(3)]
    full_hi = [max(p[i] for p in full_pts) for i in range(3)]
    B.check("wall_lod1", shell, TRI_CEILING, full_lo, full_hi)
    lo, hi = shell.bounds()
    if lo[2] < -1e-4 or lo[0] < -HALF - 1e-4 or hi[0] > HALF + 1e-4:
        raise SystemExit(f"wall_lod1 leaves its tile or the ground: {lo} {hi}")

    twin = B._twin_object("wall_lod1", shell)
    if len(twin.data.polygons) != len(shell.polys):
        raise SystemExit(f"wall_lod1: {len(shell.polys)} polygons described, {len(twin.data.polygons)} built")
    unwrap(twin)
    img = B._bake("wall_lod1", twin, full_objs, OUT_TEX, {}, {})
    for o in full_objs:
        bpy.data.meshes.remove(o.data)    # frees the name `wall` for the twin
    B._finish(twin, img)

    kit.save(OUT_BLEND)
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB, export_format="GLB", use_selection=False, export_apply=True,
        export_yup=True, export_skins=False, export_animations=False, export_extras=True,
        export_materials="EXPORT", export_image_format="JPEG", export_jpeg_quality=90, export_copyright=CREDIT,
    )
    print(f"[wall_lod1] {shell.tri_count()} tris; x[{lo[0]:+.3f},{hi[0]:+.3f}] y[{lo[1]:+.3f},{hi[1]:+.3f}] "
          f"z[{lo[2]:+.3f},{hi[2]:+.3f}]; texture {B.TEX_PX}px; {os.path.getsize(OUT_GLB)} bytes")


if __name__ == "__main__":
    main()
