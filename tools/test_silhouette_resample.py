"""The silhouette mask is a plain Lanczos resize of the render, whatever Pillow is installed.

Run: python3 tools/test_silhouette_resample.py
Exits non-zero on failure.

`Image.thumbnail` takes a `reducing_gap`, 2.0 by default: a coarse box shrink before the Lanczos pass. Up to Pillow 12 it was
ignored for a picture with alpha, so the mesh gate's masks, and the IoU limits read from them, were plain Lanczos. Pillow 13
applies it to RGBA, and the same renders read up to 0.007 of IoU apart (PR 2644). `silhouette` passes `reducing_gap=None`;
this holds it to a mask made here with `resize`, which has no gap unless asked for one.
"""
import importlib.util
import io
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

spec = importlib.util.spec_from_file_location("va", os.path.join(os.path.dirname(__file__), "validate_assets.py"))
va = importlib.util.module_from_spec(spec)
spec.loader.exec_module(va)

SIDE = 640
SMALL = 64

# thin bars at many angles and a few blobs: edges on every sub-pixel phase, which is where a pre-shrink moves the mask
render = Image.new("RGBA", (SIDE, SIDE), (0, 0, 0, 0))
draw = ImageDraw.Draw(render)
for i in range(24):
    x = 20 + i * 25
    draw.line((x, 15 + i * 3, SIDE - x, SIDE - 20 - i * 7), fill=(120, 130, 90, 255), width=3 + i % 7)
for i in range(6):
    draw.ellipse((40 + i * 97, 300 - i * 31, 93 + i * 101, 347 - i * 29), fill=(90, 90, 80, 255))

png = io.BytesIO()
render.save(png, "PNG")
png.seek(0)
got = va.silhouette(png)
want = np.asarray(render.resize((SMALL, SMALL), Image.LANCZOS))[..., 3] > 96

if va.GAMEPLAY_ZOOM != SMALL:
    sys.exit(f"FAIL: the gate's mask is {va.GAMEPLAY_ZOOM} px, this test reads {SMALL}")
if not 0.1 < want.mean() < 0.9:
    sys.exit(f"FAIL: the test picture fills {want.mean():.2f} of the mask, so it proves nothing")
moved = int((got != want).sum())
if moved:
    sys.exit(f"FAIL: silhouette() is not a plain Lanczos resize: {moved} of {SMALL * SMALL} mask pixels differ")
print("silhouette resample OK")
