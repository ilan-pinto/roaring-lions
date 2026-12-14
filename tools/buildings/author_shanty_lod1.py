"""Author `shanty_lod1`: the lower-detail twin of the breeze-block shed (GH-2017, on the GH-974 LOD path).

    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --python tools/buildings/author_shanty_lod1.py

Writes art/src/buildings/shanty_lod1.blend, art/src/buildings/shanty_lod1_base_color.jpg and
art/meshes/buildings/shanty_lod1.glb.

Why. The Milh Flats (large) redo draws the shanty about 0.6 ms a frame at zoom 1 (GH-2017, the per-kind table). The
full shed is a Meshy remesh of 7,157 triangles in three role nodes (glass 26, roof 996, wall 6,135) under one material
with three 2048 maps (base colour, normal, metallic-roughness). Cutting triangles alone recovers at most half of that;
the rest is the three draws per instance batch and the three 2048 samples per fragment.

What the twin is. A DECIMATE of `shanty.glb`, not a rebuild and not a re-bake (the manager's rules for GH-2017: no
Meshy, no re-bake, layout unchanged):
  * geometry: the full mesh as imported, NOT welded (the importer leaves it split at its UV seams, so a collapse never
    pulls a vertex across a seam and the texture stays put; a welded collapse smears it), collapse-decimated to
    RATIO per role (wall and roof; the 26-triangle glass is kept whole), then joined into ONE object;
  * one role, `wall`, on one node: one instanced draw per batch instead of three. A one-role building has no `glass`,
    so the facing gate notes it as unchecked (as it does every building without glass); the full shed keeps its gate;
  * one material, base colour only: the shed's own `base_color` bake, box-filtered 4:1 IN LINEAR LIGHT to TEX_PX on the
    SAME UVs (the normal and metallic-roughness maps are dropped; in game a textured building with no
    metallic-roughness map is metal 0 at WORLD_ROUGHNESS). Metallic 0, double-sided like the full shed.

Origin: AI-generated. The geometry and the colour are both derived from `shanty.glb`, which is Meshy output (text-to-3D
preview, 2k refine, remesh), disclosed per CONTRIBUTING.md. Nothing new is generated here: no Meshy call, no bake, no
noise. Deterministic: two runs write the same bytes.
"""
import os
import sys

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import kit  # noqa: E402

REPO = os.path.dirname(os.path.dirname(HERE))
SRC_FULL = os.path.join(REPO, "art", "meshes", "buildings", "shanty.glb")
OUT_GLB = os.path.join(REPO, "art", "meshes", "buildings", "shanty_lod1.glb")
OUT_BLEND = os.path.join(REPO, "art", "src", "buildings", "shanty_lod1.blend")
OUT_TEX = os.path.join(REPO, "art", "src", "buildings", "shanty_lod1_base_color.jpg")

RATIO = 0.40          # cu40 in the GH-2017 probes: IoU 0.993 / 0.993 against the full shed; 0.30 and 0.20 shred
KEEP_WHOLE = ("glass",)
TEX_PX = 512          # 2048 / 4: a box filter over whole 4x4 blocks
TRI_CEILING = 3200
CREDIT = ("Breeze-block shed LOD1 (GH-2017) -- AI-generated: derived in Blender (tools/buildings/author_shanty_lod1.py) "
          "from art/meshes/buildings/shanty.glb, itself Meshy output (text-to-3D preview + 2k refine + remesh), "
          "disclosed per CONTRIBUTING.md; collapse-decimated, roles joined, base colour box-filtered to 512 px; "
          "no new generation and no re-bake")


def tris_of(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def decimate(ob):
    """Collapse to RATIO of the faces the role imported with, re-applied until within 5% (one pass undershoots on a
    mesh split at its seams, because seam vertices are locked)."""
    target = int(RATIO * len(ob.data.polygons))
    bpy.context.view_layer.objects.active = ob
    for _ in range(4):
        n = len(ob.data.polygons)
        if n <= target * 1.05:
            break
        m = ob.modifiers.new("d", "DECIMATE")
        m.decimate_type = "COLLAPSE"
        m.ratio = target / n
        m.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier="d")
    ob.data.validate(clean_customdata=False)


def srgb_to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1.0 / 2.4) - 0.055)


def downsample(src):
    """The shed's base colour, 4:1 box-filtered in linear light, saved as the twin's own JPEG."""
    w, h = src.size
    if w % TEX_PX or h % TEX_PX or w // TEX_PX != h // TEX_PX:
        raise SystemExit(f"shanty_lod1: base colour is {w}x{h}, not a whole multiple of {TEX_PX}")
    k = w // TEX_PX
    px = np.empty(w * h * 4, dtype=np.float32)
    src.pixels.foreach_get(px)                      # an 8-bit image reads back as its stored (sRGB) values
    rgb = srgb_to_linear(px.reshape(h, w, 4)[:, :, :3].astype(np.float64))
    small = rgb.reshape(TEX_PX, k, TEX_PX, k, 3).mean(axis=(1, 3))
    out = np.ones((TEX_PX, TEX_PX, 4), dtype=np.float32)
    out[:, :, :3] = linear_to_srgb(small)
    img = bpy.data.images.new("shanty_lod1_base_color", TEX_PX, TEX_PX, alpha=False)
    img.colorspace_settings.name = "sRGB"
    img.pixels.foreach_set(out.ravel())
    img.filepath_raw = OUT_TEX
    img.file_format = "JPEG"
    bpy.context.scene.render.image_settings.quality = 90
    img.save()
    # Reload from disk, so the GLB carries exactly the committed JPEG's bytes.
    bpy.data.images.remove(img)
    img = bpy.data.images.load(OUT_TEX)
    img.name = "shanty_lod1_base_color"
    img.pack()
    return img


def main():
    kit.new_scene()
    bpy.ops.import_scene.gltf(filepath=SRC_FULL)
    parts = sorted((o for o in bpy.data.objects if o.type == "MESH"), key=lambda o: o.name)
    names = [o.name for o in parts]
    if names != ["glass", "roof", "wall"]:
        raise SystemExit(f"shanty_lod1: expected the full shed's glass/roof/wall nodes, got {names}")
    before = {o.name: tris_of(o) for o in parts}
    full_pts = [o.matrix_world @ v.co for o in parts for v in o.data.vertices]
    mats = {m.name for o in parts for m in o.data.materials if m}
    if len(mats) != 1:
        raise SystemExit(f"shanty_lod1: expected one shared material on the full shed, got {sorted(mats)}")
    src_mat = parts[0].data.materials[0]
    base = next((n.image for n in src_mat.node_tree.nodes
                 if n.type == "TEX_IMAGE" and n.image and "base" in n.image.name.lower()), None)
    if base is None:
        raise SystemExit("shanty_lod1: the full shed's material has no base-colour image")

    flo = [min(p[i] for p in full_pts) for i in range(3)]
    fhi = [max(p[i] for p in full_pts) for i in range(3)]
    clamped = 0
    for o in parts:
        if o.name not in KEEP_WHOLE:
            decimate(o)
            # A collapse moves a merged vertex to the edge's optimum, which can sit outside the hull: measured, 9.6 cm
            # below the ground and 7 cm past the end walls. Hold the twin inside the full shed's own box.
            for v in o.data.vertices:
                c = [min(max(v.co[i], flo[i]), fhi[i]) for i in range(3)]
                if any(abs(c[i] - v.co[i]) > 1e-9 for i in range(3)):
                    clamped += 1
                    v.co = c
    after = {o.name: tris_of(o) for o in parts}
    print(f"[shanty_lod1] {clamped} vertices clamped into the full shed's bounds")
    img = downsample(base)

    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    wall = next(o for o in parts if o.name == "wall")
    bpy.context.view_layer.objects.active = wall
    bpy.ops.object.join()
    twin = bpy.context.view_layer.objects.active
    tris = tris_of(twin)
    if tris > TRI_CEILING:
        raise SystemExit(f"shanty_lod1: {tris} triangles over the ceiling {TRI_CEILING}")

    mat = bpy.data.materials.new("shanty_lod1")
    mat.use_nodes = True
    mat.use_backface_culling = False                # the full shed is double-sided; so is its twin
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
    for k in list(twin.keys()):
        del twin[k]
    twin["rl_role"] = "wall"
    for m in [m for m in bpy.data.materials if m is not mat]:
        bpy.data.materials.remove(m)
    for im in [im for im in bpy.data.images if im is not img]:
        bpy.data.images.remove(im)

    kit.save(OUT_BLEND)
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB, export_format="GLB", use_selection=False, export_apply=True,
        export_yup=True, export_skins=False, export_animations=False, export_extras=True,
        export_materials="EXPORT", export_image_format="AUTO", export_texcoords=True, export_normals=True,
        export_tangents=False, export_copyright=CREDIT,
    )
    pts = [twin.matrix_world @ v.co for v in twin.data.vertices]
    lo = [round(min(p[i] for p in pts), 3) for i in range(3)]
    hi = [round(max(p[i] for p in pts), 3) for i in range(3)]
    flo = [round(min(p[i] for p in full_pts), 3) for i in range(3)]
    fhi = [round(max(p[i] for p in full_pts), 3) for i in range(3)]
    print(f"[shanty_lod1] {tris} tris of {sum(before.values())} ({100 * tris / sum(before.values()):.1f}%); "
          f"per role {before} -> {after}; texture {TEX_PX}px")
    print(f"[shanty_lod1] bounds lo {lo} hi {hi}; full lo {flo} hi {fhi}; {os.path.getsize(OUT_GLB)} bytes")
    if lo != flo or hi != fhi:
        print("[shanty_lod1] NOTE: the twin's bounds differ from the full shed's")


if __name__ == "__main__":
    main()
