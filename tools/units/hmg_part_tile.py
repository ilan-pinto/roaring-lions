"""The Heavy MG Team part's 1024 x 1024 base-colour tile (GH-2802 plan section 4.3), painted with numpy and
written with Pillow, so no Blender JPEG writer (and no ICC profile, GH-3007) touches it.

    python3 tools/units/hmg_part_tile.py        # writes art/parts/hmg_team/dshk.jpg

`hmg_part.py` runs this first. Colours are read from `data/palette.json` by ramp and step. Two keys differ from the
plan's table: brass is `dust[1]`, not `signal[0]`, because the signal ramp is reserved for gate and hazard paint; the
grips' wood is `dust[6]`, not `mud[2]`, because the mud ramp is for wetland terrain only.

Wear is hand-rolled value noise from an integer hash (never `mathutils.noise`): the same bytes every run with one
Pillow version.
"""
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from hmg_part_geo import REGIONS, TILE_PX  # noqa: E402

OUT = os.path.join(REPO, "art", "parts", "hmg_team", "dshk.jpg")
#: material -> (ramp, step) of data/palette.json
KEYS = {"steel": ("gunmetal", 3), "crest": ("gunmetal", 1), "recess": ("gunmetal", 3), "brass": ("dust", 1),
        "olive": ("olive", 1), "dust": ("dust", 3), "wood": ("dust", 6), "spare": ("gunmetal", 1)}
VALUE_NOISE = 0.07     # +- share of value, every material
STEEL_FLECK = 0.95     # fine noise above this is bare worn metal (toward `crest`)
OLIVE_DUST = 0.68      # coarse noise above this is dust on the paint
JPEG_QUALITY = 92


def _hash(ix, iy, seed):
    low32 = np.uint64(0xFFFFFFFF)     # every constant typed: uint64 with a Python int would become float64
    h = (ix.astype(np.uint64) * np.uint64(374761393) + iy.astype(np.uint64) * np.uint64(668265263)
         + np.uint64(seed) * np.uint64(2246822519)) & low32
    h = ((h ^ (h >> np.uint64(13))) * np.uint64(1274126177)) & low32
    return (h ^ (h >> np.uint64(16))).astype(np.float64) / 4294967296.0


def _noise(h, w, cell_x, cell_y, seed):
    """Value noise in [0, 1), bilinear between lattice points `cell` pixels apart."""
    y, x = np.mgrid[0:h, 0:w]
    fx, fy = x / cell_x, y / cell_y
    ix, iy = fx.astype(np.int64), fy.astype(np.int64)
    tx, ty = fx - ix, fy - iy
    tx, ty = tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)
    top = _hash(ix, iy, seed) * (1 - tx) + _hash(ix + 1, iy, seed) * tx
    low = _hash(ix, iy + 1, seed) * (1 - tx) + _hash(ix + 1, iy + 1, seed) * tx
    return top * (1 - ty) + low * ty


def palette():
    with open(os.path.join(REPO, "data", "palette.json")) as fh:
        ramps = json.load(fh)["ramps"]
    return {m: np.array([int(ramps[r]["colors"][i][k:k + 2], 16) for k in (1, 3, 5)], dtype=np.float64)
            for m, (r, i) in KEYS.items()}


def paint():
    """(TILE_PX, TILE_PX, 3) uint8, row 0 at the top."""
    colours = palette()
    tile = np.zeros((TILE_PX, TILE_PX, 3), dtype=np.float64)
    for seed, (mat, (x0, y0, x1, y1)) in enumerate(sorted(REGIONS.items())):
        h, w = y1 - y0, x1 - x0
        px = np.tile(colours[mat], (h, w, 1))
        if mat in ("steel", "spare"):
            fleck = (_noise(h, w, 4, 4, 100 + seed) > STEEL_FLECK)[..., None]
            px = np.where(fleck, px * 0.4 + colours["crest"] * 0.6, px)
        if mat == "olive":
            dust = np.clip((_noise(h, w, 24, 24, 200 + seed) - OLIVE_DUST) / 0.2, 0.0, 1.0)[..., None] * 0.40
            px = px * (1 - dust) + colours["dust"] * dust
        if mat == "wood":
            px = px * (1.0 + 0.18 * (_noise(h, w, 3, 40, 300 + seed) - 0.5) * 2)[..., None]
        coarse = _noise(h, w, 32, 32, 400 + seed)
        fine = _noise(h, w, 6, 6, 500 + seed)
        px = px * (1.0 + VALUE_NOISE * ((0.6 * coarse + 0.4 * fine) - 0.5) * 2)[..., None]
        tile[y0:y1, x0:x1] = px
    return np.clip(np.round(tile), 0, 255).astype(np.uint8)


def main():
    from PIL import Image
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    Image.fromarray(paint(), "RGB").save(OUT, "JPEG", quality=JPEG_QUALITY, subsampling=0)
    with open(OUT, "rb") as fh:
        data = fh.read()
    if b"ICC_PROFILE" in data:
        raise SystemExit(f"{OUT} carries an ICC profile (GH-3007)")
    print(f"[hmg_part_tile] wrote {os.path.relpath(OUT, REPO)}: {len(data)} B")


if __name__ == "__main__":
    main()
