"""The limestone hills' kit (GH-3308): the Wadi Halam kit's low land pieces in Upper Galilee and south Lebanon colours.

The look is the lead's choice of 28 Dec 2026 (GH-3273, the second mock). No new land shape is made here: the slopes, their corner and
the terraces are `pieces.py`'s own, shaded by its own shaders, and this file moves the painted colours, texel by texel, from the
pasture's greens to stony terra rossa. What the painter left grey (limestone: low saturation) stays as painted. Everything else takes
the tone its own brightness points at on a ladder of palette keys, with a little scrub where the painting was green. Terrace treads
walk a redder ladder than open slopes. Pure numpy: no bpy, no hex.
"""
import numpy as np

import kitlib as K

#: The kit's land pieces, in atlas order. Five fit a 1024 atlas at the density the 2048 one gives all eighteen (0.90 of full).
LAND = ("bd_slope_near_a", "bd_slope_near_b", "bd_slope_corner", "bd_terrace_a", "bd_terrace_b")

#: brightness (0-1 of WHITE_AT) -> palette key
SLOPE = ((0.0, "mud.2"), (0.3, "terracotta.2"), (0.5, "dust.5"), (0.72, "limestone.6"), (1.0, "limestone.4"))
TREAD = ((0.0, "mud.2"), (0.3, "terracotta.2"), (0.62, "terracotta.1"), (0.8, "limestone.6"), (1.0, "limestone.4"))
SCRUB = ((0.0, "olive.3"), (0.35, "olive.2"), (1.0, "olive.0"))
#: the painting's own brightness (of 1) that reads as the ladder's top
WHITE_AT = 150.0 / 255.0
#: saturation below KEEP_GREY is limestone and stays; the change is whole KEEP_BAND above it
KEEP_GREY, KEEP_BAND = 0.2, 0.12
#: how much scrub a fully green texel keeps on a slope; a terrace tread keeps half of it
SCRUB_SHARE = 0.3

#: the tree: `olive_tree.json`'s 5 m olive drawn at three quarters (3.8 m), its crown and bark one swatch each
TREE_SCALE = 0.75
CROWN_KEY, BARK_KEY = "olive.0", "karst.2"
#: a tree this close to a house (metres) is not planted
HOUSE_CLEAR_M = 3.75
#: four houses in five have a flat roof: a slab this high (metres), in the lit wall's stone
FLAT_ROOF_M = 2.79

#: the 48 x 48 patch: 16 x 24 swatches, `(key, centre x, centre y)`
SWATCHES = {
    "crown": (CROWN_KEY, 8.0, 12.0), "bark": (BARK_KEY, 24.0, 12.0),
    "wall": ("limestone.2", 8.0, 36.0), "shade": ("limestone.4", 24.0, 36.0), "tile": ("terracotta.1", 40.0, 36.0),
}


def _ladder(stops, l):
    at = [s[0] for s in stops]
    rgb = np.array([K.key_rgb(s[1]) for s in stops])
    return np.stack([np.interp(l, at, rgb[:, c]) for c in range(3)], axis=-1)


def recolour(rgb, piece):
    """The painting `rgb` (any shape, last axis 3, 0-1 sRGB) of `piece`, moved to the limestone hills."""
    r, g = rgb[..., 0], rgb[..., 1]
    hi, lo = rgb.max(axis=-1), rgb.min(axis=-1)
    sat = (hi - lo) / np.maximum(hi, 1.0 / 255.0)
    w = np.clip((sat - KEEP_GREY) / KEEP_BAND, 0.0, 1.0)[..., None]
    l = np.minimum(1.0, (rgb @ np.array([0.3, 0.59, 0.11])) / WHITE_AT)
    tread = piece.startswith("bd_terrace")
    green = np.clip((g - r) / np.maximum(g, 1.0 / 255.0) / 0.3, 0.0, 1.0)
    share = (SCRUB_SHARE * (0.5 if tread else 1.0) * green)[..., None]
    to = _ladder(TREAD if tread else SLOPE, l) * (1.0 - share) + _ladder(SCRUB, l) * share
    return rgb * (1.0 - w) + to * w


def patch():
    """The flat swatches the trees and houses read (48 x 48)."""
    out = np.empty((48, 48, 3))
    out[:] = K.key_rgb("limestone.4")
    for key, cx, cy in SWATCHES.values():
        x, y = int(cx) - 8, int(cy) - 12
        out[y:y + 24, x:x + 16] = K.key_rgb(key)
    return out


def swatch_uv(chart, name, atlas_px):
    ox, oy, _w, _h = chart
    _key, cx, cy = SWATCHES[name]
    return ((ox + cx) / atlas_px, 1.0 - (oy + cy) / atlas_px)


def clear_of_houses(olives, anchors):
    """The olives `(x, y, z)` with no `anchor_house_*` (`{name, local}`) within HOUSE_CLEAR_M in plan."""
    houses = [a["local"] for a in anchors if a["name"].startswith("anchor_house")]
    return [o for o in olives if all((o[0] - h[0]) ** 2 + (o[1] - h[1]) ** 2 >= HOUSE_CLEAR_M ** 2 for h in houses)]
