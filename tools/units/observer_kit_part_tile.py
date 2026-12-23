"""The Observer Team's kit tile, 512 x 1024 (GH-2803 plan section 5.3), painted with numpy and written with Pillow.

    python3 tools/units/observer_kit_part_tile.py        # writes art/parts/observer_team/kit.jpg

`observer_kit_part.py` runs this first. Colours are `data/palette.json` steps, the plan's table. The fittings are on the
`metal` role, which the runtime draws at 0.3 of the albedo (metalness 0.7), so their keys are the light gunmetals.
Wear is hand-rolled value noise (`hmg_part_tile.py`'s): the same bytes every run with one Pillow version.
"""
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
from hmg_part_tile import _noise  # noqa: E402
from observer_kit_part_geo import REGIONS, TILE_H, TILE_W  # noqa: E402

OUT = os.path.join(REPO, "art", "parts", "observer_team", "kit.jpg")
#: material -> (ramp, step) of data/palette.json
KEYS = {"body": ("gunmetal", 3), "rim": ("gunmetal", 2), "case": ("olive", 2), "edge": ("olive", 1), "top": ("dust", 3),
        "strap": ("dust", 5), "whip": ("gunmetal", 3), "fit": ("gunmetal", 1), "fitcrest": ("gunmetal", 0),
        "fitrecess": ("gunmetal", 2)}
VALUE_NOISE = 0.06     # +- share of value, every material
JPEG_QUALITY = 92


def paint():
    """(TILE_H, TILE_W, 3) uint8, row 0 at the top."""
    with open(os.path.join(REPO, "data", "palette.json")) as fh:
        ramps = json.load(fh)["ramps"]
    tile = np.zeros((TILE_H, TILE_W, 3), dtype=np.float64)
    for seed, (mat, (x0, y0, x1, y1)) in enumerate(sorted(REGIONS.items())):
        ramp, step = KEYS[mat]
        colour = np.array([int(ramps[ramp]["colors"][step][k:k + 2], 16) for k in (1, 3, 5)], dtype=np.float64)
        h, w = y1 - y0, x1 - x0
        coarse, fine = _noise(h, w, 32, 32, 700 + seed), _noise(h, w, 6, 6, 800 + seed)
        tile[y0:y1, x0:x1] = colour * (1.0 + VALUE_NOISE * ((0.6 * coarse + 0.4 * fine) - 0.5) * 2)[..., None]
    return np.clip(np.round(tile), 0, 255).astype(np.uint8)


def main():
    from PIL import Image
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    Image.fromarray(paint(), "RGB").save(OUT, "JPEG", quality=JPEG_QUALITY, subsampling=0)
    with open(OUT, "rb") as fh:
        data = fh.read()
    if b"ICC_PROFILE" in data:
        raise SystemExit(f"{OUT} carries an ICC profile (GH-3007)")
    print(f"[observer_kit_part_tile] wrote {os.path.relpath(OUT, REPO)}: {len(data)} B")


if __name__ == "__main__":
    main()
