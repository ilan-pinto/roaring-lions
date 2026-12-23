"""Is a frame drawn on another machine, or by another Blender, the same picture? (docs/cinematics/blender-films-plan.md)

    blender -b --factory-startup --python tools/films/compare_frame.py -- A.png B.png

Render noise may differ, so the verdict reads block means (24 pixels a side), where noise averages out and a changed
light, colour, material or place does not. Runs in Blender for its numpy. Exit code 1 when the frames do not match.
"""
import sys

import bpy
import numpy as np

BLOCK = 24
MEAN_MAX, WORST_MAX, BRIGHT_MAX = 0.6, 6.0, 0.5  # of 255: mean block, worst block, brightness


def load(path):
    img = bpy.data.images.load(path)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    a = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(h, w, 4)[::-1, :, :3] * 255


def blocks(a):
    h, w = a.shape[0] // BLOCK * BLOCK, a.shape[1] // BLOCK * BLOCK
    return a[:h, :w].reshape(h // BLOCK, BLOCK, w // BLOCK, BLOCK, 3).mean((1, 3))


def main():
    a, b = (load(p) for p in sys.argv[sys.argv.index("--") + 1:][:2])
    if a.shape != b.shape:
        print(f"COMPARE sizes differ: {a.shape[1]}x{a.shape[0]} and {b.shape[1]}x{b.shape[0]}")
        sys.exit(1)
    d = np.abs(blocks(a) - blocks(b))
    y, x = np.unravel_index(d.max(2).argmax(), d.shape[:2])
    bright = float(b.mean() - a.mean())
    print(f"COMPARE pixels: mean difference {np.abs(a - b).mean():.3f} of 255 (noise included, for information)")
    print(f"COMPARE brightness: {a.mean():.3f} and {b.mean():.3f}, difference {bright:+.3f} (limit {BRIGHT_MAX})")
    print(f"COMPARE blocks: mean {d.mean():.3f} (limit {MEAN_MAX}), worst {d.max():.2f} (limit {WORST_MAX}) at pixel {x * BLOCK}, {y * BLOCK}")
    ok = d.mean() <= MEAN_MAX and d.max() <= WORST_MAX and abs(bright) <= BRIGHT_MAX
    print("COMPARE " + ("SAME PICTURE" if ok else "NOT THE SAME PICTURE"))
    sys.exit(0 if ok else 1)


main()
