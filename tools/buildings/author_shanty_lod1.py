"""Author `shanty_lod1`: the lower-detail twin of the breeze-block shed (GH-2017, rebuilt for GH-3043).

    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --python tools/buildings/author_shanty_lod1.py

Writes art/src/buildings/shanty_lod1.blend, art/src/buildings/shanty_lod1_base_color.jpg and
art/meshes/buildings/shanty_lod1.glb.

Why. GH-2017's twin was a collapse decimate of `shanty.glb` (2,878 triangles) on the shed's own UVs: a decimate below
0.30 shreds this mesh, so it could not go lower. GH-3043 (the lead's numbers: about 500) rebuilds it from measured
planes, with its own bake like the house's twin (`lod_twin_bake.py`).

Geometry, measured off `shanty.glb` (depth maps of each side), Blender's frame:
  walls      x -2.82..2.80, y -1.42..2.17, to the underside of the roof; gables on the x ends
  openings   one in each gable end, y -0.72..1.46, z 0.91..1.82, open through, as on the full shed
  roof       ridge along x at y 0.35, z 3.17; eaves y -1.65 and 2.35 at z 2.43; x -2.90..2.90; ridge cap to 3.20;
             RIBS half-waves of corrugation
  chimneys   r 0.33 at (-1.93, 0.25) to 4.00 and r 0.18 at (2.04, 0.42) to 3.70
  crate      x 1.30..2.52, y -2.35..-1.42, 0.56 high
The doors and the window are flat: the bake carries them.

Origin: derived from `shanty.glb`, which is Meshy output, disclosed per CONTRIBUTING.md.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lod_twin_bake as B  # noqa: E402

REPO = os.path.dirname(os.path.dirname(HERE))
SRC_FULL = os.path.join(REPO, "art", "meshes", "buildings", "shanty.glb")
OUT_GLB = os.path.join(REPO, "art", "meshes", "buildings", "shanty_lod1.glb")
OUT_BLEND = os.path.join(REPO, "art", "src", "buildings", "shanty_lod1.blend")
OUT_TEX = os.path.join(REPO, "art", "src", "buildings", "shanty_lod1_base_color.jpg")

TRI_CEILING = 550
RIBS = 32        # half-waves of corrugation along the roof
RIB_H = 0.07     # m, trough to crest
CREDIT = ("Breeze-block shed LOD1 (GH-2017, GH-3043) -- AI-generated: built in Blender from code "
          "(tools/buildings/author_shanty_lod1.py) with its base colour baked from art/meshes/buildings/shanty.glb, "
          "itself Meshy output, disclosed per CONTRIBUTING.md; no new generation")


def shape():
    s = B.Shell()
    x0, x1, y0, y1 = -2.82, 2.80, -1.42, 2.17
    yr, zr, ze, half, th = 0.35, 3.17, 2.43, 2.00, 0.07

    def under(y):
        return zr - th - abs(y - yr) / half * (zr - ze)

    s.wall("y", y0, -1, x0, x1, 0.0, under(y0))
    s.wall("y", y1, 1, x0, x1, 0.0, under(y1))
    hole = (-0.72, 1.46, 0.91, 1.82)
    low = min(under(y0), under(y1))
    for plane, sign in ((x1, 1), (x0, -1)):
        s.wall("x", plane, sign, y0, y1, 0.0, low, hole)
        s.poly([(plane, y0, low), (plane, y1, low), (plane, y1, under(y1)), (plane, yr, under(yr)),
                (plane, y0, under(y0))], (sign, 0, 0))
        s.reveal("x", plane, sign, hole, 0.20)
    xa, xb = -2.90, 2.90
    xs = [xa + (xb - xa) * k / RIBS for k in range(RIBS + 1)]
    for eave, sign in ((yr - half, -1), (yr + half, 1)):
        # the corrugated sheets, as real ribs running down the slope: a flat slab reads pale and smooth in the game
        for k in range(RIBS):
            h0, h1 = (RIB_H / 2 if j % 2 else -RIB_H / 2 for j in (k, k + 1))
            s.poly([(xs[k], eave, ze + h0), (xs[k], yr, zr + h0), (xs[k + 1], yr, zr + h1), (xs[k + 1], eave, ze + h1)],
                   (0, sign * 0.4, 1))
        s.poly([(xa, eave, ze - th), (xa, eave, ze), (xb, eave, ze), (xb, eave, ze - th)], (0, sign, 0))
        for x, d in ((xa, -1), (xb, 1)):
            s.poly([(x, eave, ze - th), (x, yr, zr - th), (x, yr, zr), (x, eave, ze)], (d, 0, 0))
    s.box(xa, xb, yr - 0.12, yr + 0.12, zr - 0.02, 3.20, skip=("z-",))
    s.drum(-1.93, 0.25, 0.33, 3.05, 3.86, n=8)
    s.drum(-1.93, 0.25, 0.14, 3.86, 4.00, n=6)
    s.drum(2.04, 0.42, 0.18, 3.05, 3.70, n=6)
    s.box(1.30, 2.52, -2.35, y0, 0.0, 0.56, skip=("z-", "y+"))
    return s


def main():
    B.author("shanty_lod1", shape(), TRI_CEILING, SRC_FULL, OUT_GLB, OUT_BLEND, OUT_TEX, CREDIT)


if __name__ == "__main__":
    main()
