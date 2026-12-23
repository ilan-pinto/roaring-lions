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
  openings   one in each gable end, y -0.72..1.46, z 0.91..1.82; open through on the full shed, a dark panel here
  roof       ridge along x at y 0.35, z 3.17; eaves y -1.65 and 2.35 at z 2.43; x -2.90..2.90; ridge cap to 3.20;
             RIBS half-waves of corrugation
  window     front (-y) wall, open: x 1.67..2.16, z 1.13..1.71; frame 1.53..2.32 x 1.02..1.85, sill at 0.93
  door       front wall; lintel x -0.81..0.91 at z 1.97..2.10; the leaf is flat, the bake carries it
  chimneys   r 0.33 at (-1.93, 0.25) to 4.00, with a lid, and r 0.18 at (2.04, 0.42) to 3.70
  crate      x 1.30..2.52, y -2.35..-1.42, 0.56 high, open, two boards a side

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

TRI_CEILING = 500
RIBS = 32        # half-waves of corrugation along the roof
RIB_H = 0.07     # m, trough to crest
CREDIT = ("Breeze-block shed LOD1 (GH-2017, GH-3043) -- AI-generated: built in Blender from code "
          "(tools/buildings/author_shanty_lod1.py) with its base colour baked from art/meshes/buildings/shanty.glb, "
          "itself Meshy output, disclosed per CONTRIBUTING.md; no new generation")


def crate(s, x0, x1, y0, y1):
    """An open slatted crate: four posts, two boards a side, a floor. The camera (+x, -y, above) sees the outside of
    the front and right boards and the inside of the other two."""
    w = 0.07
    for px, py in ((x0, y0), (x1 - w, y0), (x0, y1 - w), (x1 - w, y1 - w)):
        s.box(px, px + w, py, py + w, 0.0, 0.56)
    for z0, z1 in ((0.07, 0.25), (0.36, 0.54)):
        for y, shade in ((y0, None), (y1 - w / 2, 0.6)):
            s.poly([(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)], (0, -1, 0), shade)
            s.poly([(x0, y, z1), (x1, y, z1), (x1, y + w / 2, z1), (x0, y + w / 2, z1)], (0, 0, 1))
        for x, shade in ((x1, None), (x0 + w / 2, 0.6)):
            s.poly([(x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1)], (1, 0, 0), shade)
            s.poly([(x - w / 2, y0, z1), (x, y0, z1), (x, y1, z1), (x - w / 2, y1, z1)], (0, 0, 1))
    s.poly([(x0, y0, 0.06), (x1, y0, 0.06), (x1, y1, 0.06), (x0, y1, 0.06)], (0, 0, 1), 0.4)


def shape():
    s = B.Shell()
    x0, x1, y0, y1 = -2.82, 2.80, -1.42, 2.17
    yr, zr, ze, half, th = 0.35, 3.17, 2.43, 2.00, 0.07

    def under(y):
        return zr - th - abs(y - yr) / half * (zr - ze)

    win = (1.67, 2.16, 1.13, 1.71)                  # the front window is an open hole: a recess, its inside dark
    s.wall("y", y0, -1, x0, x1, 0.0, under(y0), win)
    s.reveal("y", y0, -1, win, 0.22, shade=0.45)
    a0, a1, b0, b1 = win
    s.poly([(a0, y0 + 0.22, b0), (a1, y0 + 0.22, b0), (a1, y0 + 0.22, b1), (a0, y0 + 0.22, b1)], (0, -1, 0),
           shade=0.22)
    # its cross bar and frame (flat quads standing off the wall) and the sill
    for u0, u1, v0, v1, d in ((1.895, 1.935, b0, b1, 0.02), (a0, a1, 1.40, 1.44, 0.02),
                              (1.53, a0, 1.02, 1.85, 0.08), (a1, 2.32, 1.02, 1.85, 0.08),
                              (a0, a1, b1, 1.85, 0.08), (a0, a1, 1.02, b0, 0.08)):
        s.poly([(u0, y0 - d, v0), (u1, y0 - d, v0), (u1, y0 - d, v1), (u0, y0 - d, v1)], (0, -1, 0))
    s.box(1.50, 2.35, y0 - 0.11, y0, 0.93, 1.02, skip=("y+", "z-"))
    # the door's lintel and jambs
    s.box(-0.81, 0.91, y0 - 0.08, y0, 1.97, 2.10, skip=("y+", "z-"))
    for u0, u1 in ((-0.72, -0.62), (0.65, 0.75)):
        s.box(u0, u1, y0 - 0.05, y0, 0.0, 1.97, skip=("y+", "z-"))
    s.wall("y", y1, 1, x0, x1, 0.0, under(y1))
    hole = (-0.72, 1.46, 0.91, 1.82)
    low = min(under(y0), under(y1))
    for plane, sign in ((x1, 1), (x0, -1)):
        below = len(s.polys)                            # `wall` adds the strip under the hole first
        s.wall("x", plane, sign, y0, y1, 0.0, low, hole)
        s.poly([(plane, y0, low), (plane, y1, low), (plane, y1, under(y1)), (plane, yr, under(yr)),
                (plane, y0, under(y0))], (sign, 0, 0))
        # the opening is a flat dark panel: a modelled ledge sat in shadow facing the sky and read as a bar
        h0, h1, v0, v1 = hole
        # painted from the wall below it (the bake ray goes through); 0.65 renders as the full opening's middle tone
        s.paint[len(s.polys)] = (below, 0.65)
        s.poly([(plane, h0, v0), (plane, h1, v0), (plane, h1, v1), (plane, h0, v1)], (sign, 0, 0))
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
    s.drum(-1.93, 0.25, 0.33, 3.05, 3.78, n=12)
    s.drum(-1.93, 0.25, 0.37, 3.78, 3.86, n=12)     # the lid
    s.drum(-1.93, 0.25, 0.14, 3.86, 4.00, n=8)
    s.drum(2.04, 0.42, 0.18, 3.05, 3.70, n=10)
    crate(s, 1.30, 2.52, -2.35, y0)
    return s


def main():
    B.author("shanty_lod1", shape(), TRI_CEILING, SRC_FULL, OUT_GLB, OUT_BLEND, OUT_TEX, CREDIT)


if __name__ == "__main__":
    main()
