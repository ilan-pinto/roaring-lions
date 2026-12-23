"""Author `pump_house_lod1`: the lower-detail twin of the pump house (GH-3043, on the GH-974 LOD path).

    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --python tools/buildings/author_pump_house_lod1.py

Writes art/src/buildings/pump_house_lod1.blend, art/src/buildings/pump_house_lod1_base_color.jpg and
art/meshes/buildings/pump_house_lod1.glb.

Geometry. Not a decimate. The numbers were measured off `pump_house.glb` (depth maps of each side), Blender's frame:
  body   x -1.70..1.36, y -1.54..2.80, side walls 2.86 high, gable ends to the ridge
  roof   ridge along y at x -0.13, z 3.80; eaves x -1.97 and 1.71 at z 2.79; y -1.66..2.80; 0.10 thick at its edges
  tank   a drum r 0.58 at (-0.12, -2.22), z 0.58..1.99, on four legs; its pipe climbs into the -y gable
  step   x 1.36..1.97, y -0.55..0.63, 0.22 high
Door, windows and the boarded hole are flat: the bake carries them (`lod_twin_bake.py`).

Origin: derived from `pump_house.glb`, which is Meshy output, disclosed per CONTRIBUTING.md.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lod_twin_bake as B  # noqa: E402

REPO = os.path.dirname(os.path.dirname(HERE))
SRC_FULL = os.path.join(REPO, "art", "meshes", "buildings", "pump_house.glb")
OUT_GLB = os.path.join(REPO, "art", "meshes", "buildings", "pump_house_lod1.glb")
OUT_BLEND = os.path.join(REPO, "art", "src", "buildings", "pump_house_lod1.blend")
OUT_TEX = os.path.join(REPO, "art", "src", "buildings", "pump_house_lod1_base_color.jpg")

TRI_CEILING = 550
CREDIT = ("Pump house LOD1 (GH-3043) -- AI-generated: built in Blender from code "
          "(tools/buildings/author_pump_house_lod1.py) with its base colour baked from "
          "art/meshes/buildings/pump_house.glb, itself Meshy output, disclosed per CONTRIBUTING.md; "
          "no new generation")


def shape():
    s = B.Shell()
    x0, x1, y0, y1 = -1.70, 1.36, -1.54, 2.80
    xr, zr, ze, half, th = -0.13, 3.80, 2.79, 1.84, 0.10

    def under(x):
        return zr - th - abs(x - xr) / half * (zr - ze)

    s.wall("x", x1, 1, y0, y1, 0.0, under(x1))
    s.wall("x", x0, -1, y0, y1, 0.0, under(x0))
    for plane, sign in ((y0, -1), (y1, 1)):
        s.poly([(x0, plane, 0.0), (x1, plane, 0.0), (x1, plane, under(x1)), (xr, plane, under(xr)),
                (x0, plane, under(x0))], (0, sign, 0))
    ya, yb = -1.66, 2.80
    for eave, sign in ((xr - half, -1), (xr + half, 1)):
        s.poly([(eave, ya, ze), (xr, ya, zr), (xr, yb, zr), (eave, yb, ze)], (sign * 0.5, 0, 1))
        s.poly([(eave, ya, ze - th), (eave, ya, ze), (eave, yb, ze), (eave, yb, ze - th)], (sign, 0, 0))
        for y, d in ((ya, -1), (yb, 1)):
            s.poly([(eave, y, ze - th), (xr, y, zr - th), (xr, y, zr), (eave, y, ze)], (0, d, 0))
    for px in (x0 - 0.10, x1):                             # the downpipes at the -y corners
        s.box(px, px + 0.10, y0 - 0.06, y0 + 0.04, 0.0, ze - th, skip=("z-",))
    # the water tank, its legs and its pipe
    cx, cy, r = -0.12, -2.22, 0.58
    s.drum(cx, cy, r, 0.58, 1.99, n=10)
    for dx in (-0.45, 0.45):
        for dy in (-0.41, 0.33):
            s.box(cx + dx - 0.07, cx + dx + 0.07, cy + dy - 0.07, cy + dy + 0.07, 0.0, 0.60, skip=("z-", "z+"))
    riser = len(s.polys)                                   # a box's faces in order: x-, x+, y-, y+, z+
    s.box(-0.19, -0.05, -2.16, -2.02, 1.99, 2.55)
    # the riser's +x face bakes black (its ray finds no pipe): it takes the colour of the face turned to the camera
    s.paint[riser + 1] = (riser + 2, 1.0)
    s.box(-0.19, -0.05, -2.02, y0, 2.41, 2.55)
    s.box(x1, 1.97, -0.55, 0.63, 0.0, 0.22, skip=("z-", "x-"))
    # the tank reaches the full mesh's -y bound: one plate. `cy - r` is -2.80, so a box here has no depth and its
    # other five faces are dropped by the build, which the face count refuses.
    s.box(cx - 0.07, cx + 0.07, -2.80, cy - r, 0.9, 1.1, skip=("x-", "x+", "y+", "z-", "z+"))
    return s


def main():
    B.author("pump_house_lod1", shape(), TRI_CEILING, SRC_FULL, OUT_GLB, OUT_BLEND, OUT_TEX, CREDIT)


if __name__ == "__main__":
    main()
