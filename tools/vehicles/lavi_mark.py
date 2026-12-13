#!/usr/bin/env python3
"""L3 (GH-943): the Lavi's TEAM MARK -- where it is, how much of the surface it covers, and how bright the
bake is under it.

    python3 tools/vehicles/lavi_mark.py --id mbt_lavi --glb art/meshes/vehicles/mbt_lavi.glb --kit art/parts/kit/mbt_lavi.glb [--size 1024]
    python3 tools/vehicles/lavi_mark.py --id officer_armour --glb art/meshes/vehicles/officer_armour.glb
    python3 tools/vehicles/lavi_mark.py --id ifv_namer --glb art/meshes/vehicles/ifv_namer.glb --kit art/parts/kit/ifv_namer.glb

Three vehicles share one hull and one bake and each has its OWN boxes (`MARKS`): the Lavi, the Ambush Tank
(`mbt_lavi_camo`, a draped net on the same hull) and the command Lavi (`officer_armour`, a raised cupola on the
same turret). The two variants have no kit, so they take no `--kit` and their exclusion pins are `NO_PIN`.

The three KDF carriers (`ifv_namer`, `apc_eitan`, `apc_kipod`, GH-943 batch 3) are a different build: a Meshy hull
(`hull_hull`) and tyres or tracks (`hull_rubber`) plus the remote weapon station (`turret_metal`, `turret_plate`),
with no turret body, so the mark rides on the hull alone (`PARTS_BY` / `MARK_ROLES_BY`). Each has the kit pins its own
kit source declares. They keep the Lavi's texel basis: their hull is UV-mapped, so the texels see all of its surface.

The mark is a clean rectangular roof recognition panel plus a band on each side of the turret. It is NOT a
texture: the shader (`packages/render/src/three/units/team-mask.ts`) tests the fragment's OBJECT-space position
and normal against the boxes in `MARK` below, so its edges are straight lines in the Lavi's own frame and cannot
follow a UV seam, and it costs no texture memory. The boxes ride in the GLB as `material.extras.rl_team_mark`
(`tools/src/meshes/mark-pass.ts` writes them from here). Because the test is on the mesh-local position, the mark
turns with the turret: the turret meshes hang off `turret_pivot` and the shader never sees a world matrix.

What this script measures (the shader needs only the numbers in `MARK`):
  - `team_fraction`: the share of the covered surface (texel areas, like the shader sees it) the mark's two BOXES cover,
    which the GLB declares; and `team_fraction_drawn`: the share the shader DRAWS since GH-2113 (the cloth panel, the inset
    roof box alone, `mask_np(..., drawn=True)`);
  - `luma`: the mean LINEAR luminance of the BASE COLOUR under the mark (texels for the Lavi; area-weighted over
    the triangles' own UV texels for a variant, whose added parts have no texel area), which the hook divides by so the
    panel keeps the bake's grime and averages to the team colour;
  - the kit source still pins its parts to the three UVs the shader excludes (the kit is merged INTO the host
    geometry at runtime, so a kit part inside a box would otherwise be painted).

`mask_np` is the numpy twin of the GLSL; `team-mask.test.ts` holds the two to the same boxes.
"""
import argparse
import io
import json
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from glb_read import Glb  # noqa: E402

SIZE = 1024

#: A kit-less vehicle's exclusion pin: a UV outside [0, 1], which no fragment ever has.
NO_PIN = [-1.0, -1.0]

#: The Lavi's mark, metres, in the SHIPPED mesh-local frame (X forward, Y up, Z lateral; the turret's meshes carry
#: the hull frame, so the mark turns with the turret). Only meshes whose `rl_role` is `hull` carry it: the barrel,
#: the antennas and the tracks are other roles.
MARK = dict(
    # An up-facing box on the turret roof. `z_half`: the box is symmetric about the centreline.
    roof=dict(x=[-1.70, -0.40], z_half=0.70, y=[2.28, 2.56], min_ny=0.60),
    # A band on each flank of the turret: side-facing surfaces (|nz|), either side.
    band=dict(x=[-1.70, -0.40], y=[2.12, 2.30], min_nz=0.60),
    # The kit is merged INTO the host geometry at runtime, and its parts have no UVs of their own: the kit pass
    # collapses every one onto one of three bake texels (`export_vehicle_kit.py`: paint, dark, metal). A fragment whose
    # UV is within `exclude_radius` of one of them is a kit part and is never marked.
    exclude_uv=[[0.28149, 0.21069], [0.26978, 0.26538], [0.86938, 0.82397]],
    exclude_radius=0.0002,
    # The edge is a hard line anti-aliased over this many screen pixels.
    edge_px=1.0,
)

#: The command Lavi's mark. Same hull and turret as the Lavi, but its raised commander's cupola (x -1.38..-0.63,
#: z -0.03..0.74, to y 2.96) stands in the middle of the Lavi's roof box and would hide about a third of that panel,
#: leaving an L. So the ROOF panel moves FORWARD of the cupola, onto the clean forward roof (up-facing, y 2.2-2.4),
#: wider in z to make up the area the lower roof gives (2.45 m2 against the Lavi's 2.27). The flank band is the
#: Lavi's: the cupola's walls stand above it (y > 2.4) and its x range is the turret's flank under the cupola.
#: The antenna stubs, whips and mast are `turret_metal`, a role the mark never touches.
MARK_OFFICER = dict(
    roof=dict(x=[-0.55, 0.60], z_half=0.80, y=[2.18, 2.50], min_ny=0.60),
    band=dict(x=[-1.70, -0.40], y=[2.12, 2.30], min_nz=0.60),
    exclude_uv=[NO_PIN, NO_PIN, NO_PIN],
    exclude_radius=0.0002,
    edge_px=1.0,
)

#: The Ambush Tank's mark. Its draped net (3,594 turret triangles against the Lavi's 943) is lumpy and carries 59
#: foliage tufts, thin blades standing up to y ~3.4. Painted with the Lavi's clean thresholds the panel came out as
#: blue spikes (first cut, looked at on the garage bay: every tuft in the box turned blue). So the roof panel stays
#: BELOW the tuft tips (`y` top 2.95; the net's own hump tops out near 2.8) and wants a steeper surface than the
#: Lavi's (`min_ny` 0.55, a blade is near vertical), and it is wider (x -1.55..-0.50, |z| <= 0.55) to take the area the
#: stricter normal test gives back. The band is the Lavi's flank band, narrowed to the same x range; the net hangs
#: over the flank there, so its faces are lumpier (`min_nz` 0.45). A few band faces fall on `hull_hull`: the net draped
#: beside the turret ring (about 14% of the marked area, which is why the test allows 80% on the turret, not 95%).
MARK_CAMO = dict(
    roof=dict(x=[-1.55, -0.50], z_half=0.55, y=[2.28, 2.95], min_ny=0.55),
    band=dict(x=[-1.55, -0.50], y=[2.12, 2.30], min_nz=0.45),
    exclude_uv=[NO_PIN, NO_PIN, NO_PIN],
    exclude_radius=0.0002,
    edge_px=1.0,
)

#: The three KDF carriers' marks (GH-943 batch 3). Each hull is a Meshy remesh whose roof is a few huge triangles, so the
#: boxes are sized on TEXEL area (`measure`), never by centroid. Roofs and flanks, in metres, X forward:
#:
#: - `ifv_namer`: the roof is flat at y 3.1. The two hatches stand at x -2.9..-1.8 and the remote weapon station's ring
#:   at x 0.3..1.5, so the panel takes the clear deck between them (x -1.7..0.0, |z| <= 0.75, which also stays inside
#:   the sensor mast kit part at z 0.78..1.12). The band is the hull's upper flank FORWARD of the baked vision-block
#:   windows (x -2.6..0.9; the first cut, x -1.6..-0.05, painted across them), x 1.0..1.95, above the tier-2 skirt
#:   plates (y 1.89..2.41) and clear of every kit vertex.
#: - `apc_eitan`: the roof is flat at y 2.6-2.7. The rear hatch panels and the sensor mast (x < -2.8) are clear, the
#:   station (x -1.1..0.6) is clear, so the panel sits between them (x -2.65..-1.4, |z| <= 0.65); the band is the plain
#:   flank above the first two arches.
#: - `apc_kipod`: the roof is flat at y 2.9-3.1 with the station on a raised ring at x -1.7..-0.6 and rear hatches at
#:   x < -2.4, so the panel goes FORWARD of the station (x 0.2..1.3, |z| <= 0.8, short of the periscope kit part at
#:   x 1.38); the band is the flank beneath it, clear of the protruding side box at x -0.7..0.1.
MARK_NAMER = dict(
    roof=dict(x=[-1.70, 0.00], z_half=0.75, y=[2.95, 3.30], min_ny=0.60),
    band=dict(x=[1.00, 1.95], y=[2.45, 2.85], min_nz=0.60),
    exclude_uv=[[0.07832, 0.05054], [0.44395, 0.71655], [0.59082, 0.57983]],
    exclude_radius=0.0002,
    edge_px=1.0,
)
MARK_EITAN = dict(
    roof=dict(x=[-2.65, -1.40], z_half=0.65, y=[2.50, 2.85], min_ny=0.60),
    band=dict(x=[-2.45, -1.55], y=[2.20, 2.50], min_nz=0.60),
    exclude_uv=[[0.41738, 0.94897], [0.44551, 0.30835], [0.67207, 0.73999]],
    exclude_radius=0.0002,
    edge_px=1.0,
)
MARK_KIPOD = dict(
    roof=dict(x=[0.20, 1.30], z_half=0.80, y=[2.80, 3.20], min_ny=0.60),
    band=dict(x=[0.15, 1.30], y=[2.35, 2.75], min_nz=0.60),
    exclude_uv=[[0.3627, 0.86499], [0.38145, 0.96069], [0.6002, 0.44312]],
    exclude_radius=0.0002,
    edge_px=1.0,
)

MARKS = {"mbt_lavi": MARK, "mbt_lavi_camo": MARK_CAMO, "officer_armour": MARK_OFFICER,
         "ifv_namer": MARK_NAMER, "apc_eitan": MARK_EITAN, "apc_kipod": MARK_KIPOD}
PARTS = ("hull_hull", "hull_rubber", "turret_hull", "turret_metal")
MARK_ROLES = ("hull_hull", "turret_hull")  # `rl_role` hull meshes; everything else is untouched

#: The carriers' meshes: no turret body, a station on a pivot (`turret_metal`, `turret_plate`). Only `hull_hull` has the
#: `hull` role, so only it carries the mark; the station and the tyres are other roles.
CARRIER_PARTS = ("hull_hull", "hull_rubber", "turret_metal", "turret_plate")
CARRIER_ROLES = ("hull_hull",)
CARRIERS = ("ifv_namer", "apc_eitan", "apc_kipod")


def parts_of(vehicle):
    """The mesh names measured for `vehicle`."""
    return CARRIER_PARTS if vehicle in CARRIERS else PARTS


def roles_of(vehicle):
    """The measured meshes that carry the mark (`rl_role` hull)."""
    return CARRIER_ROLES if vehicle in CARRIERS else MARK_ROLES


def load_parts(glb_path, names=PARTS):
    g = Glb(glb_path)
    parts = []
    for name in names:
        pos, nrm, uv, tri = g.primitive(name)
        t = g.node_translation(name)
        # Mesh-local -> hull frame. The turret's node chain nets to the identity
        # (pivot +T, mesh -T), so this is a no-op there; kept honest rather than assumed.
        parts.append(dict(name=name, pos=pos + t, nrm=nrm, uv=uv, tri=tri))
    return parts


def rasterise(parts, size):
    """Every texel whose centre lies inside a UV triangle, with its 3D position, normal
    and triangle id. Later triangles win an overlap (0.9% of texels, measured)."""
    owner = np.full((size, size), -1, dtype=np.int64)
    recs = []  # per triangle: (ys, xs, bary(3 x n), tri_global)
    tri_global = 0
    tris_meta = []  # (part_index, local tri index)
    for pi, p in enumerate(parts):
        uv = p["uv"] * size
        for ti, (a, b, c) in enumerate(p["tri"]):
            ua, ub, uc = uv[a], uv[b], uv[c]
            x0 = int(max(0, np.floor(min(ua[0], ub[0], uc[0]) - 0.5)))
            x1 = int(min(size - 1, np.ceil(max(ua[0], ub[0], uc[0]) - 0.5)))
            y0 = int(max(0, np.floor(min(ua[1], ub[1], uc[1]) - 0.5)))
            y1 = int(min(size - 1, np.ceil(max(ua[1], ub[1], uc[1]) - 0.5)))
            d = (ub[1] - uc[1]) * (ua[0] - uc[0]) + (uc[0] - ub[0]) * (ua[1] - uc[1])
            if abs(d) < 1e-12 or x1 < x0 or y1 < y0:
                tris_meta.append((pi, ti))
                tri_global += 1
                continue
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
            l1 = ((ub[1] - uc[1]) * (gx - uc[0]) + (uc[0] - ub[0]) * (gy - uc[1])) / d
            l2 = ((uc[1] - ua[1]) * (gx - uc[0]) + (ua[0] - uc[0]) * (gy - uc[1])) / d
            l3 = 1.0 - l1 - l2
            m = (l1 >= -1e-9) & (l2 >= -1e-9) & (l3 >= -1e-9)
            if m.any():
                ys, xs = np.nonzero(m)
                ys = ys + y0
                xs = xs + x0
                owner[ys, xs] = tri_global
                recs.append((ys, xs, np.stack([l1[m], l2[m], l3[m]]), tri_global))
            tris_meta.append((pi, ti))
            tri_global += 1
    ys_l, xs_l, bl, tl = [], [], [], []
    for ys, xs, bary, tg in recs:
        keep = owner[ys, xs] == tg
        if keep.any():
            ys_l.append(ys[keep])
            xs_l.append(xs[keep])
            bl.append(bary[:, keep])
            tl.append(np.full(int(keep.sum()), tg, dtype=np.int64))
    ys = np.concatenate(ys_l)
    xs = np.concatenate(xs_l)
    bary = np.concatenate(bl, axis=1)
    tg = np.concatenate(tl)
    return dict(ys=ys, xs=xs, bary=bary, tri=tg, owner=owner, meta=tris_meta)




#: GH-2113 Option B (the lead's ruling of 8 Dec): the cloth panel the shader DRAWS fills the roof box inset by this share of its
#: length at each x end, and to this share of its half-width, with no flank band. The twins: `team-mask.ts`'s
#: `CLOTH_INSET_END` / `CLOTH_HALF_SCALE`, and the literals of `mark-pass.test.ts`'s drawn-panel oracle (which pins these).
CLOTH_INSET_END = 0.02
CLOTH_HALF_SCALE = 0.96


def mask_np(P, N, mark=None, drawn=False):
    """True where the mark covers a point with object-space position `P` (n x 3) and normal `N`.

    `drawn=False` is the mark's two BOXES, which a GLB declares as `team_fraction` (the mark pass's contract, unchanged);
    `drawn=True` is what the shader draws since GH-2113: the inset roof box alone (the cloth panel), the numpy twin of
    `team-mask.ts`'s coverage (hard edges; the shader's one-pixel anti-alias is not area)."""
    m = MARK if mark is None else mark
    r, b = m["roof"], m["band"]
    if drawn:
        x0, x1 = r["x"]
        d = (x1 - x0) * CLOTH_INSET_END
        return (
            (P[:, 0] >= x0 + d) & (P[:, 0] <= x1 - d) & (np.abs(P[:, 2]) <= r["z_half"] * CLOTH_HALF_SCALE)
            & (P[:, 1] >= r["y"][0]) & (P[:, 1] <= r["y"][1]) & (N[:, 1] >= r["min_ny"])
        )
    roof = (
        (P[:, 0] >= r["x"][0]) & (P[:, 0] <= r["x"][1]) & (np.abs(P[:, 2]) <= r["z_half"])
        & (P[:, 1] >= r["y"][0]) & (P[:, 1] <= r["y"][1]) & (N[:, 1] >= r["min_ny"])
    )
    band = (
        (P[:, 0] >= b["x"][0]) & (P[:, 0] <= b["x"][1])
        & (P[:, 1] >= b["y"][0]) & (P[:, 1] <= b["y"][1]) & (np.abs(N[:, 2]) >= b["min_nz"])
    )
    return roof | band


def triangle_fraction(parts, mark_def, luma_img=None, roles=MARK_ROLES, drawn=False):
    """The mark's share of the TRIANGLE area of every live mesh, ADDED GEOMETRY INCLUDED.

    `measure` counts texels, and a part UV-pinned to one bake texel (the Ambush Tank's net, the command Lavi's
    cupola) has no UV area: its 9,626 / 92 triangles are invisible to the texel count, so on those two the
    texel share says nothing about the surface the shader paints. This is that share by the per-triangle
    centroid and mean vertex normal, the same oracle `mark-pass.test.ts` re-derives in TypeScript.
    """
    total = 0.0
    marked = 0.0
    luma_sum = 0.0
    for p in parts:
        t = p["pos"][p["tri"]]
        n = p["nrm"][p["tri"]].mean(axis=1)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        area = 0.5 * np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1)
        total += float(area.sum())
        if p["name"] in roles:
            hit = mask_np(t.mean(axis=1), n, mark_def, drawn)
            marked += float(area[hit].sum())
            if luma_img is not None and hit.any():
                # the bake under a (pinned) triangle is the texel at its UV centroid
                uv = p["uv"][p["tri"]].mean(axis=1)[hit]
                size = luma_img.shape[0]
                xs = np.clip((uv[:, 0] * size).astype(int), 0, size - 1)
                ys = np.clip((uv[:, 1] * size).astype(int), 0, size - 1)
                luma_sum += float((area[hit] * luma_img[ys, xs]).sum())
    return marked / total, marked, total, (luma_sum / marked if marked > 0 else 0.0)


#: Which count a vehicle DECLARES as `team_fraction`. The Lavi keeps the texel share it shipped with (PR 958); a
#: variant declares the triangle share, the only one that sees the geometry it adds.
BASIS = {"mbt_lavi": "texel", "mbt_lavi_camo": "triangle", "officer_armour": "triangle",
         "ifv_namer": "texel", "apc_eitan": "texel", "apc_kipod": "texel"}


def measure(glb_path, kit_path, size=SIZE, vehicle="mbt_lavi"):
    mark_def = MARKS[vehicle]
    names, roles = parts_of(vehicle), roles_of(vehicle)
    parts = load_parts(glb_path, names)
    g = Glb(glb_path)
    r = rasterise(parts, size)
    ys, xs, bary, tri, meta = r["ys"], r["xs"], r["bary"], r["tri"], r["meta"]
    n = len(ys)
    P = np.zeros((n, 3))
    N = np.zeros((n, 3))
    tri_part = np.array([m[0] for m in meta])
    part = tri_part[tri]
    for pi, p in enumerate(parts):
        sel = part == pi
        if not sel.any():
            continue
        local = np.array([meta[t][1] for t in tri[sel]])
        c = p["tri"][local]
        b = bary[:, sel]
        P[sel] = b[0][:, None] * p["pos"][c[:, 0]] + b[1][:, None] * p["pos"][c[:, 1]] + b[2][:, None] * p["pos"][c[:, 2]]
        N[sel] = b[0][:, None] * p["nrm"][c[:, 0]] + b[1][:, None] * p["nrm"][c[:, 1]] + b[2][:, None] * p["nrm"][c[:, 2]]
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
    carries = np.isin(part, [names.index(x) for x in roles])
    mask = mask_np(P, N, mark_def) & carries
    drawn_mask = mask_np(P, N, mark_def, drawn=True) & carries
    # texel surface area = |Pu x Pv| / size^2 per triangle
    area_tri = []
    for p in parts:
        t = p["pos"][p["tri"]]
        uv = p["uv"][p["tri"]]
        e1, e2 = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
        d1, d2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
        det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]
        det = np.where(np.abs(det) < 1e-14, 1.0, det)
        pu = (e1 * d2[:, 1:2] - e2 * d1[:, 1:2]) / det[:, None]
        pv = (e2 * d1[:, 0:1] - e1 * d2[:, 0:1]) / det[:, None]
        area_tri.append(np.linalg.norm(np.cross(pu, pv), axis=1))
    offs = np.cumsum([0] + [len(a) for a in area_tri])
    flat = np.concatenate(area_tri)
    gidx = np.array([offs[tri_part[t]] + meta[t][1] for t in tri])
    texel_area = flat[gidx] / float(size * size)
    total = float(texel_area.sum())
    marked = float(texel_area[mask].sum())
    drawn_marked = float(texel_area[drawn_mask].sum())

    # the bake under the mark
    js, bin_ = g.js, g.bin
    mat = js["materials"][0]
    tex = js["textures"][mat["pbrMetallicRoughness"]["baseColorTexture"]["index"]]
    im = js["images"][tex["source"]]
    bv = js["bufferViews"][im["bufferView"]]
    off = bv.get("byteOffset", 0)
    img = Image.open(io.BytesIO(bin_[off:off + bv["byteLength"]])).convert("RGB")
    if img.size != (size, size):
        img = img.resize((size, size), Image.LANCZOS)
    px = np.asarray(img).astype(float) / 255.0
    lin = np.where(px <= 0.04045, px / 12.92, ((px + 0.055) / 1.055) ** 2.4)
    luma_img = 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]
    luma = float(luma_img[ys[mask], xs[mask]].mean()) if mask.any() else 0.0

    # the kit source must still pin to exactly the UVs the shader excludes
    pinned = {(round(a, 5), round(b, 5)) for a, b in mark_def["exclude_uv"]}
    if kit_path is None:
        # a kit-less vehicle (the variants) excludes nothing: every pin is `NO_PIN`
        if pinned != {tuple(NO_PIN)}:
            raise SystemExit(f"{vehicle}: no kit source given, but its exclude_uv {sorted(pinned)} are not NO_PIN")
    else:
        kit_uvs = set()
        kit = Glb(kit_path)
        for nd in kit.js["nodes"]:
            if "mesh" in nd:
                pr = kit.js["meshes"][nd["mesh"]]["primitives"][0]
                for uv in kit.accessor(pr["attributes"]["TEXCOORD_0"]):
                    kit_uvs.add((round(float(uv[0]), 5), round(float(uv[1]), 5)))
        if kit_uvs != pinned:
            raise SystemExit(f"the kit source pins {sorted(kit_uvs)}, MARK excludes {sorted(pinned)} -- review exclude_uv")
    tri_fraction, tri_marked, tri_total, tri_luma = triangle_fraction(parts, mark_def, luma_img, roles)
    drawn_tri = triangle_fraction(parts, mark_def, None, roles, drawn=True)[0]
    drawn_texel = drawn_marked / total
    if BASIS[vehicle] == "triangle":
        luma = tri_luma
    texel_fraction = marked / total
    return dict(
        size=size,
        team_fraction=round(tri_fraction if BASIS[vehicle] == "triangle" else texel_fraction, 5),
        team_fraction_basis=BASIS[vehicle],
        team_fraction_texel=round(texel_fraction, 5),
        team_fraction_triangle=round(tri_fraction, 5),
        # GH-2113: the cloth panel the shader draws, on the vehicle's declared basis and on both (a report; the gate is TS)
        team_fraction_drawn=round(drawn_tri if BASIS[vehicle] == "triangle" else drawn_texel, 5),
        team_fraction_drawn_texel=round(drawn_texel, 5),
        team_fraction_drawn_triangle=round(drawn_tri, 5),
        team_area_tri_m2=round(tri_marked, 4),
        surface_area_tri_m2=round(tri_total, 4),
        team_area_m2=round(marked, 4),
        surface_area_m2=round(total, 4),
        luma=round(luma, 5),
        luma_texel=round(float(luma_img[ys[mask], xs[mask]].mean()) if mask.any() else 0.0, 5),
        mark=mark_def,
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--glb", required=True)
    ap.add_argument("--id", default="mbt_lavi", choices=sorted(MARKS))
    ap.add_argument("--kit", default=None, help="the kit source; omit for a kit-less vehicle")
    ap.add_argument("--size", type=int, default=SIZE)
    a = ap.parse_args()
    print(json.dumps(measure(a.glb, a.kit, a.size, a.id), sort_keys=True))


if __name__ == "__main__":
    main()
