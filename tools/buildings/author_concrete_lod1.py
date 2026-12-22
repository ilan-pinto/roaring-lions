"""Author `concrete_lod1`: the lower-detail twin of the concrete post (GH-3043, on the GH-974 LOD path).

    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --python tools/buildings/author_concrete_lod1.py

Writes art/src/buildings/concrete_lod1.blend, art/src/buildings/concrete_lod1_base_color.jpg and
art/meshes/buildings/concrete_lod1.glb.

Geometry. Not a decimate. The numbers were measured off `concrete.glb` (depth maps of each side), Blender's frame:
  walls     x -3.40..3.40, y -3.66..4.04, parapet 0.42 thick to 4.76, deck at 4.36
  openings  one in each of the +x and -x walls, y -0.92..0.39, z 1.29..2.48, 0.35 deep
  chimney   x 0.90..2.18, y 0.85..2.13, to 8.10
  drum      r 0.80 at (-1.47, -1.89), z 5.57..6.90, on a plinth x -2.61..-0.35, y -2.94..-1.03 to 5.57
  pipes     a plinth x 0.13..2.32, y -2.49..-0.96 to 5.20 with three standpipes to 6.40
  stubs     the wall brackets and the drainpipe that set the full mesh's bounds
The door, cracks and fittings are flat: the bake carries them (`lod_twin_bake.py`).

Origin: derived from `concrete.glb`, which is Meshy output, disclosed per CONTRIBUTING.md.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lod_twin_bake as B  # noqa: E402

REPO = os.path.dirname(os.path.dirname(HERE))
SRC_FULL = os.path.join(REPO, "art", "meshes", "buildings", "concrete.glb")
OUT_GLB = os.path.join(REPO, "art", "meshes", "buildings", "concrete_lod1.glb")
OUT_BLEND = os.path.join(REPO, "art", "src", "buildings", "concrete_lod1.blend")
OUT_TEX = os.path.join(REPO, "art", "src", "buildings", "concrete_lod1_base_color.jpg")

TRI_CEILING = 650
CREDIT = ("Concrete post LOD1 (GH-3043) -- AI-generated: built in Blender from code "
          "(tools/buildings/author_concrete_lod1.py) with its base colour baked from "
          "art/meshes/buildings/concrete.glb, itself Meshy output, disclosed per CONTRIBUTING.md; "
          "no new generation")


def shape():
    s = B.Shell()
    x0, x1, y0, y1, top, deck, t = -3.40, 3.40, -3.66, 4.04, 4.76, 4.36, 0.42
    hole = (-0.92, 0.39, 1.29, 2.48)
    for plane, sign in ((x1, 1), (x0, -1)):
        s.wall("x", plane, sign, y0, y1, 0.0, top, hole)
        s.reveal("x", plane, sign, hole, 0.35)
        s.poly([(plane - sign * 0.35, hole[0], hole[2]), (plane - sign * 0.35, hole[1], hole[2]),
                (plane - sign * 0.35, hole[1], hole[3]), (plane - sign * 0.35, hole[0], hole[3])], (sign, 0, 0))
    s.wall("y", y0, -1, x0, x1, 0.0, top)
    s.wall("y", y1, 1, x0, x1, 0.0, top)
    ix0, ix1, iy0, iy1 = x0 + t, x1 - t, y0 + t, y1 - t
    s.wall("x", ix1, -1, iy0, iy1, deck, top)
    s.wall("x", ix0, 1, iy0, iy1, deck, top)
    s.wall("y", iy0, 1, ix0, ix1, deck, top)
    s.wall("y", iy1, -1, ix0, ix1, deck, top)
    outer = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    inner = [(ix0, iy0), (ix1, iy0), (ix1, iy1), (ix0, iy1)]
    for i in range(4):                                    # the parapet's flat top, four mitred strips
        j = (i + 1) % 4
        s.poly([(*outer[i], top), (*outer[j], top), (*inner[j], top), (*inner[i], top)], (0, 0, 1))
    s.poly([(x, y, deck) for x, y in inner], (0, 0, 1))
    # chimney, tank on its plinth, pipe plinth and standpipes
    s.box(0.90, 2.18, 0.85, 2.13, deck, 8.10)
    s.box(-2.61, -0.35, -2.94, -1.03, deck, 5.57)
    s.drum(-1.47, -1.89, 0.80, 5.57, 6.90, n=12)
    s.box(0.13, 2.32, -2.49, -0.96, deck, 5.20)
    for cx, cy, h in ((0.50, -2.15, 6.40), (1.25, -1.75, 5.90), (2.00, -1.30, 6.40)):
        s.drum(cx, cy, 0.20, 5.20, h, n=6)
    s.box(0.95, 1.05, -2.83, -2.49, 4.91, 5.05, skip=())
    s.box(1.45, 1.55, -0.96, -0.14, 7.90, 8.00, skip=())
    # the stubs that set the full mesh's bounds
    s.box(-3.61, x0, -2.00, -1.80, 3.55, 3.75, skip=("x+",))
    s.box(x1, 3.61, -2.00, -1.80, 3.55, 3.75, skip=("x-",))
    s.box(-1.00, 1.00, -4.25, y0, 0.0, 0.25, skip=("z-", "y+"))
    s.box(1.30, 1.45, y1, 4.25, 1.10, 3.75, skip=("y-",))
    return s


def main():
    B.author("concrete_lod1", shape(), TRI_CEILING, SRC_FULL, OUT_GLB, OUT_BLEND, OUT_TEX, CREDIT)


if __name__ == "__main__":
    main()
