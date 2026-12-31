"""Slot grammar for a Wadi Halam map's backdrop ring (kit-spec section 2).

Pure python, no bpy. `layout_ns(w, h, rim=...)` returns the explicit `pieces` list a map's
`backdrop` block would carry (`id`, `at` in map tiles, `rot`, `mirror`, `ys`, and, with a
`rim` function, `y`), for a valley that runs north-south (`ns`): the far sides are WEST
(x < 0) and NORTH (z < 0), the near sides EAST and SOUTH.

Conventions (pinned by the mock, to be pinned by a unit test with the loader):
`at` is the midpoint of a piece's map-facing edge, in tiles; `rot` 0/90/180/270
puts the piece on the west/north/east/south side (the piece extends AWAY from the
map); the piece's along-edge axis `s` then points north / east / south / west.
`mirror` flips `s`. The outer-corner piece is the exception: its `at` is the point of its
inner edge where it meets the taper (local s = 0), and it extends from there.

`y` (second pass): the BASE HEIGHT of the piece at its two ends along the edge, `[y(s_lo),
y(s_hi)]` in metres, read from the rim under each end (`piece_ends`). One base per family
buried the north wall's foot (rim 3 m) and floated the south-west (rim 0 m); a base per end
follows the ground and, because two neighbours share the rim point at their seam, is
continuous across it. The mock tilts the piece linearly between the two (a z-shear in the
along-edge direction); the loader would do the same to the positions at load.

Sizes: any side that is a multiple of 16 tiles and at least 48 (GH-1402 S1: 48, 80, 96); a 48 map's output is the
one the lead approved, byte for byte.

The grammar: each side is cut into 16-tile slots. Far sides get a corner, then
walls with a seeded variant per slot (never the same variant twice in a row), then
a taper and an outer corner at each far/near corner. The north side is closed by the
head wall (32 tiles) with the dark slot in its middle. Near sides get slopes and the near
corner. Terraces run along the far-wall feet, scree goes at the gully anchors, and crests
are staggered half a module behind the walls, leaving the head wall's slot open.
"""
import math

from kitlib import tile_hash, CREST_M

TILE = 3.0

#: local s extent (metres) over which a piece's `y` pair is given, by piece id prefix
S_EXTENT = {
    "bd_wall_far": (-24.0, 24.0), "bd_taper": (-24.0, 24.0), "bd_crest": (-24.0, 24.0), "bd_slope_near": (-24.0, 24.0),
    "bd_head_wall": (-48.0, 48.0), "bd_terrace": (-12.0, 12.0), "bd_outer_corner": (0.0, 90.0),
}
#: how far above the rim under its inner edge a piece's local z = 0 sits
BASE_OFFSET = {"bd_crest": CREST_M - 0.4}
FOOT_BURY = 0.06     # the foot starts a hair under the floor, so no gap shows at the rim


def s_extent(pid):
    for k, v in S_EXTENT.items():
        if pid.startswith(k):
            return v
    return None


def along_dir(rot, mirror):
    """Unit (dx, dz) in map tiles-per-metre-of-s: where local +s points on the map."""
    d = {0: (0.0, -1.0), 90: (1.0, 0.0), 180: (0.0, 1.0), 270: (-1.0, 0.0)}[rot % 360]
    k = -1.0 if mirror else 1.0
    return d[0] * k / TILE, d[1] * k / TILE


def edge_point(pl, s_m):
    """Map position (tiles) of the point at local `s_m` metres along a piece's inner edge."""
    dx, dz = along_dir(pl["rot"], pl["mirror"])
    return pl["at"][0] + dx * s_m, pl["at"][1] + dz * s_m


def piece_ends(pl, rim):
    """`[y(s_lo), y(s_hi)]` for a placement, from the rim under its two ends (None if it has no extent)."""
    ext = s_extent(pl["id"])
    if ext is None:
        return None
    off = next((v for k, v in BASE_OFFSET.items() if pl["id"].startswith(k)), 0.0)
    return [float(rim(*edge_point(pl, s)) - FOOT_BURY + off) for s in ext]


def _variants(n, seed, names):
    out, prev = [], None
    for i in range(n):
        k = int(tile_hash(i + seed, 7 + seed) * len(names))
        v = names[k % len(names)]
        if v == prev:
            v = names[(k + 1) % len(names)]
        out.append(v)
        prev = v
    return out


#: where the terraces along an outer corner's inner edge stand: metres past the taper's free end, and the variant.
#: The corner's first ~20 m are the wall's own steep spur, so the run starts at 30 m. One per corner: the ground there is
#: 26-38 tiles from the map, inside the fade to the background (24-38), and a second terrace (the 60 m one) stood wholly
#: past the fade's end as a hard-edged black slab floating over darker ground (seen in the in-game corner views).
CORNER_TERRACES = ((30.0, "a"),)
CORNER_LIFT_PERCENTILE = 60.0
#: tiles a far-wall terrace stands back from the rim (its inner overlap is 1.5 m = 0.5 tile)
TERRACE_SETBACK = 0.52


def far_walls(n, seed, names, mirrors):
    """The far walls of one side, slot by slot, as (variant, mirror): `_variants` with wall b taken out. Wall b has a deep dark rock
    gully up its middle, and zoomed out that reads as a black slab standing on the ridge (GH-3272, the pictures of 31 Dec 2026: one slab
    for every wall b on every map). Its place goes to whichever of a and c does not stand beside it. The slot at the corner always takes
    a, turned over beside another a: c stands in the corner's other first slot on two maps, and the same wall on both sides of the corner
    mirrors the skyline. Only wall b's own slots change, so a map without one keeps its walls. `layout_ns`, the approved Wadi Halam IV
    grammar, does not use this."""
    v = _variants(n, seed, names)
    out = [[k, bool(m)] for k, m in zip(v, mirrors)]
    for i, k in enumerate(v):
        if k != "b":
            continue
        beside = [out[j] for j in (i - 1, i + 1) if 0 <= j < n]
        out[i][0] = "c" if i > 0 and any(b[0] == "a" for b in beside) and all(b[0] != "c" for b in beside) else "a"
        if out[i] in beside:
            out[i][1] = not out[i][1]
    return [tuple(o) for o in out]


def corner_terrace_lifts(percentile=CORNER_LIFT_PERCENTILE, ys=1.0):
    """`lift` (metres) for each of `CORNER_TERRACES`: the rigid terrace stands on a hillside that falls away
    along its own length, so its base is set where the terrace top meets the hill's surface at the given
    percentile of its footprint (60 => the terrace stands proud of the hill over about 60% of its footprint and
    is cut into the slope over the rest, which reads as a terrace cut into a hillside, never as a floating slab).
    Built from the masters (a few seconds); pure numpy, no bpy."""
    import numpy as np
    import pieces as PC
    import kitlib as KL
    pcs = {p.name: p for p in PC.all_pieces()}
    corner = pcs["bd_outer_corner"].build()
    out = []
    ss = np.arange(-12.0, 12.0 + 1e-9, 1.0)
    tt = np.arange(0.0, 24.0 + 1e-9, 1.0)
    SS, TT = np.meshgrid(ss, tt)
    for u0, kind in CORNER_TERRACES:
        terr = pcs["bd_terrace_" + kind].build()
        hill = KL.bilinear_pts(corner.f["H"], (TT - corner.M.t[0]) / corner.M.h, (24.0 + u0 + SS - corner.M.s[0]) / corner.M.h)
        top = KL.bilinear_pts(terr.f["H"], (TT - terr.M.t[0]) / terr.M.h, (SS - terr.M.s[0]) / terr.M.h)
        out.append(round(float(np.percentile(hill * ys - top, percentile)), 2))
    return out


#: the hills' heights behind the map, slot by slot (west then north, then the corner), cycled on a longer side
HILLS_FAR_YS = (1.1, 0.85, 1.2, 0.9, 1.25, 1.0, 1.1)
#: the front slopes' height: the most the coverage check passes on ground as steep at its edge as Umm Zeitoun IV's and Qarn Hadid's
HILLS_NEAR_YS = 0.93
#: a terrace on a far side stands this far back (tiles): its tread overlaps the map by half a tile and must stay buried
HILLS_TERRACE_BACK = 0.52
#: the furthest a front slope may stand back from the edge (tiles): past this the bare floor in between reads as a trench
FRONT_BACK_MAX = 3.0


def layout_hills(w=48, h=48, seed=7, front_back=None):
    """GH-3308: low limestone hills on all four sides (the lead's second mock, GH-3273). Behind the map (west and north) the
    slopes keep their height and vary by slot, with a row of terraces on them; in front (east and south) they lie lower,
    where the coverage check (`tools/src/backdrop_lozenge.test.ts`) keeps them under the camera's line. Seed 7 is the approved list; another
    seed turns the heights round and may swap the two slope shapes, so two maps do not share one skyline.

    `front_back` is the map's own: `{"east": [...], "south": [...]}`, tiles each front slope stands back from the edge, slot by
    slot (none: 0). A ridge that ends at the map's edge beside low ground lifts the slope there over the camera's line, and the
    way out is to move that slope back: the valley floor fills the gap, and the coverage check stays as it is."""
    if w % 16 or h % 16 or w < 48 or h < 48:
        raise ValueError("layout_hills: the slot grammar needs both sides a multiple of 16 tiles and at least 48 (got %dx%d)" % (w, h))
    P = []
    turn = seed - 7
    ys = lambda i: HILLS_FAR_YS[(i + turn) % len(HILLS_FAR_YS)]  # noqa: E731
    shape = lambda k: "ab"[(k + turn) % 2]  # noqa: E731

    def add(pid, at, rot, ys=1.0):
        P.append({"id": pid, "at": [float(at[0]), float(at[1])], "rot": rot, "mirror": False, "ys": ys})

    nz, nx = h // 16, w // 16
    back = {"east": [0.0] * nz, "south": [0.0] * nx}
    for side, tiles in (front_back or {}).items():
        if side not in back or len(tiles) != len(back[side]) or any(not 0 <= t <= FRONT_BACK_MAX for t in tiles):
            raise ValueError("layout_hills: front_back[%r] must be %s, one distance a slot, each 0 to %g tiles (got %r)"
                             % (side, " or ".join("%s x%d" % (k, len(v)) for k, v in back.items()), FRONT_BACK_MAX, tiles))
        back[side] = tiles
    for k in range(max(nz, nx)):
        c = 8 + 16 * k
        if k < nz:
            add("bd_slope_near_" + shape(k), (0, c), 0, ys(k))
        if k < nx:
            add("bd_slope_near_" + shape(k + 1), (c, 0), 90, ys(nz + k))
        if k < nz:
            add("bd_slope_near_" + shape(k + 1), (w + back["east"][k], c), 180, HILLS_NEAR_YS)
        if k < nx:
            add("bd_slope_near_" + shape(k), (c, h + back["south"][k]), 270, HILLS_NEAR_YS)
    add("bd_slope_corner", (0, 0), 0, ys(nz + nx))
    add("bd_slope_corner", (w, h), 180)
    add("bd_slope_corner", (0, h), 270)
    add("bd_slope_corner", (w, 0), 90)
    for k in range(max(h, w) // 8):
        c = 4 + 8 * k
        if c < h:
            add("bd_terrace_" + "ab"[k % 2], (-HILLS_TERRACE_BACK, c), 0)
        if c < w:
            add("bd_terrace_" + "ba"[k % 2], (c, -HILLS_TERRACE_BACK), 90)
    return P


def layout_ns(w=48, h=48, seed=7, rim=None, profile=None, corner_lifts=None):
    if w % 16 or h % 16 or w < 48 or h < 48:
        raise ValueError("layout_ns: the slot grammar needs both sides a multiple of 16 tiles and at least 48 (got %dx%d)" % (w, h))
    P = []

    def add(pid, at, rot, mirror=False, ys=1.0):
        P.append({"id": pid, "at": [float(at[0]), float(at[1])], "rot": rot, "mirror": mirror, "ys": ys})

    nslots = h // 16
    # far, west: the corner, then walls, then the taper at the near end
    add("bd_wall_corner", (0, 0), 0)
    for k, v in enumerate(_variants(nslots, seed, ["a", "b", "c"])):
        add("bd_wall_far_" + v, (0, 8 + 16 * k), 0)
    add("bd_taper", (0, h + 8), 0, mirror=True)
    # far, north: the head wall (tiles 0-32), then a wall per 16-tile slot (one on a 48 map), then the taper
    add("bd_head_wall", (16, 0), 90)
    for k, v in enumerate(_variants((w - 32) // 16, seed + 3, ["a", "c"])):
        add("bd_wall_far_" + v, (40 + 16 * k, 0), 90)
    add("bd_taper", (w + 8, 0), 90)
    # the two outer corners (SW and NE), where a far wall's taper meets a near side: one piece each,
    # starting at the taper's free end and continuing the spur round into the near foreground
    add("bd_outer_corner", (0, h + 16), 0, mirror=True)
    add("bd_outer_corner", (w + 16, 0), 90)
    # near: east and south slopes, the near corner
    for k, v in enumerate(_variants(nslots, seed + 5, ["a", "b"])):
        add("bd_slope_near_" + v, (w, 8 + 16 * k), 180)
    for k, v in enumerate(_variants(w // 16, seed + 9, ["a", "b"])):
        add("bd_slope_near_" + v, (8 + 16 * k, h), 270)
    add("bd_slope_corner", (w, h), 180)
    # terraces along the inner edge of each outer corner, like the far walls' feet: the same pieces, each with a
    # `lift` that sets it onto the hillside (see `corner_terrace_lifts`)
    if corner_lifts is not None:
        for (u0, kind), lift in zip(CORNER_TERRACES, corner_lifts):
            add("bd_terrace_" + kind, (0, h + 16 + u0 / 3.0), 0, mirror=True)
            P[-1]["lift"] = lift
            add("bd_terrace_" + kind, (w + 16 + u0 / 3.0, 0), 90)
            P[-1]["lift"] = lift
    # terraces at the foot of the far walls, set back TERRACE_SETBACK tiles from the rim: a terrace is not buried
    # at its inner end (its tread starts 0.3 m up), so its 1.5 m overlap would stand in the playable rectangle
    # (the lozenge check, tools/src/backdrop_lozenge.test.ts, found it: up to 0.3 tile on a tread, 1.8 on the
    # end piece's bank).
    sb = TERRACE_SETBACK
    for k in range(h // 8):
        add("bd_terrace_" + ("a", "b")[k % 2], (-sb, 4 + 8 * k), 0)
    # ...and on along the foot of each taper, into the outer corner: the same pieces at the same 8-tile pitch, so the
    # corner's terraces and houses begin where the far walls' end (the taper's own foot is the wall's, fading under
    # the near envelope; a rigid terrace stands proud of it where it has fallen, like a terrace cut into a hillside)
    for z in (h + 4, h + 12):
        add("bd_terrace_" + ("a", "b")[(z // 8) % 2], (-sb, z), 0)
    add("bd_terrace_a", (4, -sb), 90)
    add("bd_terrace_end", (12, -sb), 90)                  # closes against the slot (bank on +s)
    add("bd_terrace_end", (20, -sb), 90, mirror=True)     # and from the other side
    for k, x in enumerate(range(28, w, 8)):
        add("bd_terrace_" + ("b", "a")[k % 2], (x, -sb), 90)
    for x in (w + 4, w + 12):
        add("bd_terrace_" + ("a", "b")[(x // 8) % 2], (x, -sb), 90)
    # scree over the foot of the cliff band, at a 22-tile pitch (two west and one north on a 48 map)
    for k, z in enumerate(range(20, h, 22)):
        add("bd_scree_" + "ac"[k % 2], (-7, z), 0)
    for k, x in enumerate(range(30, w - 8, 22)):
        add("bd_scree_" + "ba"[k % 2], (x, -8), 90)
    # crests, staggered half a module behind the walls (no crest behind the slot: x 16 on the north side)
    for k, z in enumerate(range(0, h + 1, 16)):
        add("bd_crest_" + "ab"[k % 2], (-28, z), 0)
    add("bd_crest_b", (-28, -16), 0)
    for k, x in enumerate([0] + list(range(32, w + 1, 16))):
        add("bd_crest_" + "ab"[(k + 1) % 2], (x, -24), 90)
    # `lift`: metres above the floor under a vertex that a piece's local z = 0 stands at. A crest sits on top of
    # the walls; a scree fan lies on the wall's surface at its distance out (the profile there). Everything else
    # stands on the floor (the corner terraces' lifts were set above).
    for pl in P:
        pid = pl["id"]
        if pid.startswith("bd_crest"):
            pl["lift"] = round(CREST_M - 0.4, 3)
        elif pid.startswith("bd_scree") and profile is not None:
            d = abs(pl["at"][0]) * TILE if pl["rot"] in (0, 180) else abs(pl["at"][1]) * TILE
            pl["lift"] = round(float(profile(d)), 3)
    if rim is not None:
        for pl in P:
            pid = pl["id"]
            if pid.startswith("bd_scree"):
                # free-placed over a wall's foot: it stands on the wall surface at its distance out
                base = float(rim(*edge_point(pl, 0.0))) - FOOT_BURY
                pl["y"] = [base + pl.get("lift", 0.0)] * 2
            elif pid in ("bd_wall_corner",):
                pl["y"] = [float(rim(0.0, 0.0)) - FOOT_BURY] * 2
            elif pid == "bd_slope_corner":
                pl["y"] = [float(rim(w, h)) - FOOT_BURY] * 2
            else:
                pl["y"] = piece_ends(pl, rim)
                if pl.get("lift") and not pid.startswith("bd_crest"):
                    pl["y"] = [v + pl["lift"] for v in pl["y"]]
    return P


def layout_plan(w, h, plan, seed=7, profile=None, corner_lifts=None):
    """GH-3272: an `ns` ring from the same pieces as `layout_ns`, arranged by a map's own row of `plans.json`, so two missions in one
    valley do not share a skyline. Every wall, head wall, slope and taper ends in the one shared profile (`test_walls_share_profile_w_at_
    both_ends`), so any order and any mirror meets its neighbour; `ys` is ONE number for the whole far side for the same reason.

    `plan`: `gorge` {"west"|"north": centre tile} (the head wall, 32 tiles, slot in its middle; a side may have none), `ys` (far-side
    height), `crests` {side: [[tile, "a"|"b", ys, out], ...]}, `scree` {side: [[tile, "a"|"b"|"c"], ...]}. Refuses a plan the pieces cannot build.
    """
    if w % 16 or h % 16 or w < 48 or h < 48:
        raise ValueError("layout_plan: both sides must be a multiple of 16 tiles and at least 48 (got %dx%d)" % (w, h))
    P = []
    ys = float(plan["ys"])

    def add(pid, at, rot, mirror=False, ys=1.0, lift=None):
        P.append({"id": pid, "at": [float(at[0]), float(at[1])], "rot": rot, "mirror": bool(mirror), "ys": ys})
        if lift is not None:
            P[-1]["lift"] = round(lift, 3)

    # a side: its length, its turn, the map point `along` tiles down it and `out` tiles past it, and whether +s runs with `along`
    sides = {
        "west": (h, 0, lambda along, out: (-out, along), False),
        "north": (w, 90, lambda along, out: (along, -out), True),
    }
    add("bd_wall_corner", (0, 0), 0, ys=ys)
    for n, side in enumerate(("west", "north")):
        length, rot, pt, forward = sides[side]
        gorge = plan["gorge"].get(side)
        if gorge is not None and (gorge % 16 or not 16 <= gorge <= length - 16):
            raise ValueError("layout_plan: a %s gorge must centre on a multiple of 16 in 16..%d, got %r" % (side, length - 16, gorge))
        mirrors = [tile_hash(k + seed, 31 + n) < 0.5 for k in range(length // 16)]
        for k, (v, mirror) in enumerate(far_walls(length // 16, seed + 11 * n, ["a", "b", "c"], mirrors)):
            c = 8 + 16 * k
            if gorge is None or abs(c - gorge) > 8:
                add("bd_wall_far_" + v, pt(c, 0), rot, mirror, ys)
        if gorge is not None:
            add("bd_head_wall", pt(gorge, 0), rot, tile_hash(seed, 41 + n) < 0.5, ys)
        add("bd_taper", pt(length + 8, 0), rot, side == "west", ys)
        add("bd_outer_corner", pt(length + 16, 0), rot, side == "west", ys)
        if corner_lifts is not None:
            for (u0, kind), lift in zip(CORNER_TERRACES, corner_lifts):
                add("bd_terrace_" + kind, pt(length + 16 + u0 / TILE, 0), rot, side == "west", lift=lift)
        # the terraces: 8-tile steps down the wall and on along the taper, the gorge's mouth closed by an end piece either side. An
        # end's bank is on +s, so the one before the mouth (in +s) is plain and the one after it is mirrored.
        for k in range(length // 8 + 2):
            along = 4 + 8 * k
            if gorge is not None and abs(along - gorge) == 4:
                add("bd_terrace_end", pt(along, TERRACE_SETBACK), rot, (along < gorge) != forward)
            else:
                kind = "ab"[int(tile_hash(k + seed, 53 + n) * 2) % 2]
                add("bd_terrace_" + kind, pt(along, TERRACE_SETBACK), rot, tile_hash(k + seed, 59 + n) < 0.5)
        out_scree = 7.0 if side == "west" else 8.0
        for along, kind in plan["scree"].get(side, []):
            add("bd_scree_" + kind, pt(along, out_scree), rot, lift=(profile(out_scree * TILE) * ys) if profile else None)
        for along, kind, cys, out in plan["crests"].get(side, []):
            if gorge is not None and abs(along - gorge) < 16:
                raise ValueError("layout_plan: a %s crest at %r stands across the gorge at %r" % (side, along, gorge))
            add("bd_crest_" + kind, pt(along, out), rot, tile_hash(along + 64 + seed, 61) < 0.5, cys, CREST_M * ys - 0.4)
    for k, v in enumerate(_variants(h // 16, seed + 5, ["a", "b"])):
        add("bd_slope_near_" + v, (w, 8 + 16 * k), 180, tile_hash(k + seed, 67) < 0.5)
    for k, v in enumerate(_variants(w // 16, seed + 9, ["a", "b"])):
        add("bd_slope_near_" + v, (8 + 16 * k, h), 270, tile_hash(k + seed, 71) < 0.5)
    add("bd_slope_corner", (w, h), 180)
    return P
