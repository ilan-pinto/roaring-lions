"""A hand part's base-colour image, made from Python in Blender, that survives into its GLB (GH-1905).

Run inside Blender (`bpy`). Used by `export_grenade_launcher.py` and `export_kdf_carbine_part.py`, the two part
exporters that fill a GENERATED image's pixels from Python instead of loading a file.

THE BUG IT FIXES (measured, Blender 5.2): both exporters set `img.colorspace_settings.name = "sRGB"` AFTER
`img.pixels = ...`. On a GENERATED image that assignment -- even to the value it already holds -- regenerates the
buffer: the Python pixels are thrown away (mean 0.502 -> 0.0 on an 8 x 8 probe) and `is_dirty` goes false, so the
`img.pack()` that follows packs nothing (`packed_file` stays None) and the glTF exporter writes the regenerated
black. The launcher shipped a 128 px PNG of mean 0.0, the carbine a 1024 px JPEG of mean 0.0, and
`import_meshy_crew_team._compose_atlas` pasted both into `inf_grenadier.glb`'s atlas: its weapons drew flat black.
Neither `pack()` nor the exporter loses anything; the order does.

So `swatch_image` sets the colourspace FIRST, writes the pixels, saves a real PNG and packs from it, then refuses
an image that is not packed or reads black; and `refuse_black_glb` re-reads the written GLB and refuses a
base-colour image whose mean is under `BLACK_MEAN_FLOOR`.
"""
import json
import os
import shutil
import struct
import tempfile

import bpy
import numpy as np

#: A base-colour image whose mean channel (0-1) is under this is a lost bake, not a dark part: 1/255.
#: The launcher's darkest swatch, bore black, is 0.03 sRGB (about 8/255); its image's mean is 0.22.
BLACK_MEAN_FLOOR = 1.0 / 255.0


def _mean_rgb(img):
    w, h = img.size
    px = np.empty(w * h * img.channels, dtype=np.float32)
    img.pixels.foreach_get(px)
    return float(px.reshape(-1, img.channels)[:, :3].mean())


def swatch_image(name, rgba, tag):
    """A packed sRGB image `name` holding `rgba` (an (h, w, 4) float array, rows bottom-up as Blender stores them).
    Raises SystemExit (Blender exits 1) when the pixels did not survive into the packed image."""
    h, w = rgba.shape[0], rgba.shape[1]
    img = bpy.data.images.new(name, w, h, alpha=False)
    # BEFORE the pixels: on a GENERATED image this assignment regenerates the buffer (see the module docstring).
    img.colorspace_settings.name = "sRGB"
    img.pixels.foreach_set(np.ascontiguousarray(rgba, dtype=np.float32).ravel())
    img.update()
    tmp = tempfile.mkdtemp(prefix=f"{name}-")
    try:
        png = os.path.join(tmp, f"{name}.png")
        img.filepath_raw = png
        img.file_format = "PNG"
        img.save()
        img.pack()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    img.filepath_raw = f"//{name}.png"     # packed; the path only names it
    want = float(np.asarray(rgba)[..., :3].mean())
    got = _mean_rgb(img)
    if img.packed_file is None or got < BLACK_MEAN_FLOOR or abs(got - want) > 2.0 / 255.0:
        raise SystemExit(f"[{tag}] {name}: packed {img.packed_file is not None}, mean {got:.4f} against the "
                         f"{want:.4f} written -- the pixels did not survive (GH-1905)")
    return img


def glb_base_colour_means(glb_path):
    """{image index: mean channel 0-1} of every image a material's baseColorTexture uses, decoded by Blender."""
    with open(glb_path, "rb") as fh:
        b = fh.read()
    n = struct.unpack("<I", b[12:16])[0]
    js = json.loads(b[20:20 + n])
    bin_ = b[20 + n + 8:]
    used = set()
    for m in js.get("materials", []):
        t = (m.get("pbrMetallicRoughness") or {}).get("baseColorTexture")
        if t is not None:
            used.add(js["textures"][t["index"]]["source"])
    out = {}
    tmp = tempfile.mkdtemp(prefix="partimg-")
    try:
        for i in sorted(used):
            im = js["images"][i]
            bv = js["bufferViews"][im["bufferView"]]
            raw = bin_[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]]
            ext = {"image/png": ".png", "image/jpeg": ".jpg"}.get(im.get("mimeType"), ".bin")
            p = os.path.join(tmp, f"img{i}{ext}")
            with open(p, "wb") as fh:
                fh.write(raw)
            img = bpy.data.images.load(p)
            out[i] = _mean_rgb(img)
            bpy.data.images.remove(img)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return out


def refuse_black_glb(glb_path, tag):
    """SystemExit (Blender exits 1) if the GLB has no base-colour image, or one whose mean is under the floor."""
    means = glb_base_colour_means(glb_path)
    if not means:
        raise SystemExit(f"[{tag}] {glb_path}: no base-colour image -- a hand part ships one (GH-1905)")
    for i, m in means.items():
        if m < BLACK_MEAN_FLOOR:
            raise SystemExit(f"[{tag}] {glb_path}: base-colour image {i} has mean {m * 255:.2f}/255, under "
                             f"{BLACK_MEAN_FLOOR * 255:.0f}/255 -- the bake was lost (GH-1905); nothing kept")
    print(f"[{tag}] base-colour image mean(s) " + ", ".join(f"{m * 255:.1f}/255" for m in means.values()))
    return means
