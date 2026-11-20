"""mortar_team's props on the skinned Rifle Squad body (the Mortar + Spike uplift, the lead's approval of 20 Nov 2026,
plan section 5): the raised Meshy mortar and its two carried halves, two 60 mm rounds and the round bag, and the team's
one 2048 x 2048 atlas. Called by `import_meshy_skinned_team.py` (`_team_extras`, `_compose_atlas`); every part is
rigidly bound to one bone (`rig.rig_parts`) and none is posed here -- the motion pass places every one of them in every
clip (`tools/src/meshes/motion/mortar-crew.ts`).

  part           bone                          rest (the bind pose; the clips key the rest)
  mortar_set     prop (the team's, never moved) the deployed mortar, its socket at MORTAR_AT
  mortar_carry   mtr_crew0_tube (his spine's)   the tube and its folded bipod, on the gunner's right shoulder
  mortar_plate   mtr_crew1_plate (his spine's)  the baseplate on the assistant gunner's back, socket outward
  round bag      mtr_no3_bag (his spine's)      on the ammunition bearer's back
  60 mm round    mtr_crew1_round, mtr_no3_round each man's own, parented to his root

Real size (the plan's parts table, approved as working numbers, Q12): the round's body 60 mm across and 0.37 m long
overall with a 28 mm fin boom; the bag 0.40 high x 0.30 wide x 0.20 deep. No part is enlarged.

Colour: one 2048 x 2048 atlas (the plan's size). The body's finished 2048 bake keeps its full width over the top three
quarters (2048 x 1536: the plan's 1024 quadrant took the carbine's thin islands into their neighbours' colours, and the
glove gate read 13.1-13.7 dE76 to the gun against its floor of 15); the mortar's three meshes keep the Meshy part's own
bake (`art/parts/mortar_team/mortar.jpg`) at 512 in the strip under it; the rounds and the bag are texel blocks painted
in that strip from `data/palette.json` (TEXELS), each face's uvs pinned to its block's centre. Faces are told apart
through the join by an integer face attribute, `rl_atlas` (0 body, 1 mortar, 2 texel), removed before export.
No mathutils.noise.
"""
import json
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
PART_DIR = os.path.join(REPO, "art", "parts", "mortar_team")

#: The mortar's socket in the team frame (Blender: +X the bearing, +Y the team's left), metres: the kit tube's own anchor
#: (`kit.mortar` at 0.26), which the plan's layout keeps.
MORTAR_AT = (0.26, 0.0)
#: The round (plan section 5, ESTIMATE approved as working numbers): body diameter, overall length, fin boom diameter.
ROUND_D_M = 0.060
ROUND_LEN_M = 0.37
BOOM_D_M = 0.028
#: The lathe profile, (z from the tail, radius) as fractions of ROUND_LEN_M and of the body's radius: fin tips, boom,
#: the body's tail taper, the body, the ogive, the fuze.
ROUND_PROFILE = ((0.00, 0.00), (0.00, BOOM_D_M / ROUND_D_M), (0.30, BOOM_D_M / ROUND_D_M), (0.38, 0.62), (0.44, 0.96),
                 (0.47, 1.00), (0.64, 1.00), (0.70, 0.96), (0.80, 0.74), (0.86, 0.52), (0.88, 0.40), (0.97, 0.30),
                 (1.00, 0.0))
ROUND_SIDES = 16
FIN_SPAN_M = 0.022        # each of four fins stands this far out of the boom
FIN_LEN_M = 0.075
FIN_THICK_M = 0.003
#: The carried tube on the gunner's right shoulder: the plan's "muzzle up about 30 deg"; where its bore crosses the shoulder,
#: over and outboard of the joint (metres); and how much of it is behind that point.
CARRY_PITCH_DEG = 30.0
CARRY_OVER_SHOULDER_M = 0.13
CARRY_OUTBOARD_M = 0.07
CARRY_BEHIND_M = 0.40
#: The bag: height, width, depth, metres; and how far its back face stands off the bearer's back.
BAG_SIZE = (0.40, 0.30, 0.20)
BAG_GAP_M = 0.012
#: The baseplate's back face off the assistant gunner's back.
PLATE_GAP_M = 0.012
#: Texel blocks in the atlas's lower half, (column, row) of BLOCK_PX squares from its top-left, and the palette key.
BLOCK_PX = 16
TEXELS = {
    "round_body": ((0, 0), ("olive", 2)),
    "round_fuze": ((1, 0), ("gunmetal", 1)),
    "round_tail": ((2, 0), ("olive", 3)),
    "bag": ((3, 0), ("dust", 5)),
    "bag_strap": ((4, 0), ("olive", 3)),
}


def log(msg):
    print(f"[mortar_team_gear] {msg}", flush=True)


def palette_srgb(ramp, idx):
    with open(os.path.join(REPO, "data", "palette.json")) as fh:
        hexv = json.load(fh)["ramps"][ramp]["colors"][idx].lstrip("#")
    return [int(hexv[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]


#: The atlas's layout, fractions of its edge (module docstring): the body's bake over the full width and the top
#: BODY_V of the height; the strip under it holds the mortar's bake (a square of the strip's height, at its left) and
#: the texel blocks (to its right).
BODY_V = 0.75


def texel_uv(name, atlas_px):
    """The uv (Blender: v up) of a texel block's centre, in the bottom strip right of the mortar's bake."""
    (cx, cy), _key = TEXELS[name]
    strip = round(atlas_px * (1.0 - BODY_V))
    px = strip + (cx + 0.5) * BLOCK_PX
    py = atlas_px - strip + (cy + 0.5) * BLOCK_PX          # pixels from the TOP of the image
    return px / atlas_px, 1.0 - py / atlas_px


def _new_object(name, bm, mat, role, atlas_kind):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for p in me.polygons:
        p.use_smooth = False
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    me.materials.append(mat)
    ob["rl_role"] = role
    attr = me.attributes.new("rl_atlas", "INT", "FACE")
    attr.data.foreach_set("value", [atlas_kind] * len(me.polygons))
    return ob


def _pin_uvs(bm, face_texel, atlas_px):
    uvl = bm.loops.layers.uv.verify()
    for f in bm.faces:
        u, v = texel_uv(face_texel(f), atlas_px)
        for l in f.loops:
            l[uvl].uv = (u, v)


def build_round(name, mat, atlas_px):
    """A 60 mm round, tail at the origin, nose up +Z: a lathe of ROUND_PROFILE and four fins."""
    bm = bmesh.new()
    R = ROUND_D_M / 2
    rings = []
    for zf, rf in ROUND_PROFILE:
        z, r = zf * ROUND_LEN_M, rf * R
        if r <= 1e-6:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / ROUND_SIDES), r * math.sin(2 * math.pi * i / ROUND_SIDES), z))
                          for i in range(ROUND_SIDES)])
    for a, b in zip(rings[:-1], rings[1:]):
        if len(a) == 1 and len(b) == 1:
            continue
        if len(a) == 1:
            for i in range(ROUND_SIDES):
                bm.faces.new((a[0], b[(i + 1) % ROUND_SIDES], b[i]))
        elif len(b) == 1:
            for i in range(ROUND_SIDES):
                bm.faces.new((a[i], a[(i + 1) % ROUND_SIDES], b[0]))
        else:
            for i in range(ROUND_SIDES):
                bm.faces.new((a[i], a[(i + 1) % ROUND_SIDES], b[(i + 1) % ROUND_SIDES], b[i]))
    # four fins on the boom, a flat blade each
    rb = BOOM_D_M / 2
    for k in range(4):
        ang = k * math.pi / 2 + math.pi / 4
        d = Vector((math.cos(ang), math.sin(ang), 0.0)); n = Vector((-d.y, d.x, 0.0)) * (FIN_THICK_M / 2)
        z0, z1 = 0.005, 0.005 + FIN_LEN_M
        quad = [d * rb + Vector((0, 0, z0)), d * (rb + FIN_SPAN_M) + Vector((0, 0, z0 + 0.01)),
                d * (rb + FIN_SPAN_M) + Vector((0, 0, z1 - 0.02)), d * rb + Vector((0, 0, z1))]
        a = [bm.verts.new(p + n) for p in quad]; b = [bm.verts.new(p - n) for p in quad]
        bm.faces.new(a); bm.faces.new(list(reversed(b)))
        for i in range(4):
            bm.faces.new((a[i], b[i], b[(i + 1) % 4], a[(i + 1) % 4]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    zt = 0.47 * ROUND_LEN_M; zn = 0.86 * ROUND_LEN_M

    def which(f):
        z = f.calc_center_median().z
        return "round_tail" if z < zt - 0.002 else ("round_fuze" if z > zn else "round_body")
    _pin_uvs(bm, which, atlas_px)
    return _new_object(name, bm, mat, "weapon", 2)


def build_bag(name, mat, atlas_px):
    """The round bag: a box with bevelled edges and two shoulder straps, its BACK face (the one against the bearer) on
    x = 0, centred in y and z, the bag toward -X (behind him)."""
    h, w, d = BAG_SIZE
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(d, w, h), verts=bm.verts)
    bmesh.ops.translate(bm, vec=(-d / 2, 0.0, 0.0), verts=bm.verts)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.025, segments=2, affect="EDGES")
    n_bag = len(bm.faces)
    for sy in (-1, 1):
        y = sy * w * 0.28
        strap = bmesh.ops.create_cube(bm, size=1.0)["verts"]
        bmesh.ops.scale(bm, vec=(0.012, 0.045, h * 0.9), verts=strap)
        bmesh.ops.translate(bm, vec=(0.006, y, 0.0), verts=strap)
    bm.faces.ensure_lookup_table()
    strap_faces = set(bm.faces[n_bag:])
    _pin_uvs(bm, lambda f: "bag_strap" if f in strap_faces else "bag", atlas_px)
    # the uniform's role (canvas, on the bake's own material): a role of its own would be a draw call more than the B7 file
    return _new_object(name, bm, mat, "uniform", 2)


def _load_part():
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(PART_DIR, "mortar.glb"))
    new = [o for o in bpy.data.objects if o not in before]
    out = {}
    for o in new:
        if o.type != "MESH":
            continue
        o.data.transform(o.matrix_world); o.matrix_world = Matrix.Identity(4)
        o.parent = None
        out[o.name.split(".")[0]] = o
    for o in new:
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    if set(out) != {"mortar_set", "mortar_carry", "mortar_plate"}:
        raise SystemExit(f"mortar_team: {PART_DIR}/mortar.glb holds {sorted(out)}, not the three parts")
    with open(os.path.join(PART_DIR, "points.json")) as fh:
        pts = json.load(fh)["points"]
    return out, pts


def _gl_to_bl(p):
    return Vector((p[0], -p[2], p[1]))


_C = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))


def _gl_xf(M):
    """A Blender model transform (part frame -> team frame, both Blender) in glTF: {t, r: [x, y, z, w]}, so a point the
    part's points.json gives in its own glTF frame lands in the team's glTF frame at t + r * p."""
    R = _C @ M.to_3x3() @ _C.transposed()
    q = R.to_quaternion()
    t = _C @ M.to_translation()
    return {"t": [round(t.x, 6), round(t.y, 6), round(t.z, 6)], "r": [round(q.x, 8), round(q.y, 8), round(q.z, 8), round(q.w, 8)]}


def _back_x(co0, J, z, half_w=0.08):
    """The rear-most body surface at height `z` (the figure's local frame), as `_team_extras` reads the spool's seat."""
    body = co0 * np.array([J["sxy"], J["sxy"], J["sz"]])
    cy = float((J["leg"]["R"][1] + J["leg"]["L"][1]) / 2)
    band = (np.abs(body[:, 2] - z) < 0.05) & (np.abs(body[:, 1] - cy) < half_w)
    if band.sum() < 8:
        raise SystemExit(f"mortar_team: {int(band.sum())} vertices of the back at z {z:.3f}: not measured")
    return float(body[band, 0].min()), cy


def extras(figures, Js, co0, body_mat, atlas_px):
    """(parts, bones, forced bone per part, points) for the team. `points` is what the motion pass needs that only this
    script knows: each part's measured points in its own bone's REST frame, written to the scene's extras."""
    by = {s["prefix"]: s for s in figures}
    for p in ("mtr_crew0", "mtr_crew1", "mtr_no3"):
        if p not in by:
            raise SystemExit(f"mortar_team: no figure {p} in rig.TEAM_FIGURES")
    parts, bones, forced = [], [], {}
    rest = {}
    pieces, pts = _load_part()
    for o in pieces.values():
        o.data.materials.clear(); o.data.materials.append(body_mat)
        o["rl_role"] = "weapon"
        attr = o.data.attributes.new("rl_atlas", "INT", "FACE")
        attr.data.foreach_set("value", [1] * len(o.data.polygons))
    # -- the deployed mortar on the team's prop bone, its socket at MORTAR_AT
    st = pieces["mortar_set"]
    st.data.transform(Matrix.Translation((MORTAR_AT[0], MORTAR_AT[1], 0.0)))
    rest["set"] = _gl_xf(Matrix.Translation((MORTAR_AT[0], MORTAR_AT[1], 0.0)))
    bones.append(("prop", None, (MORTAR_AT[0], MORTAR_AT[1], 0.10), (MORTAR_AT[0], MORTAR_AT[1], 0.50)))
    forced[st] = "prop"
    set_pts = {k: (_gl_to_bl(v) + Vector((MORTAR_AT[0], MORTAR_AT[1], 0.0))) for k, v in pts["set"].items()}
    # -- the carried tube on the gunner's right shoulder (anatomical right: Blender -Y of his slot), pitched up 30 deg
    g = by["mtr_crew0"]; Jg = Js["mtr_crew0"]
    sh = Vector(Jg["shoulder"]["R"]) + Vector((g["x"], g["y"], 0.0))
    # the tube RESTS on the top of the shoulder: its bore passes CARRY_OVER_SHOULDER over the joint (the cap's top, plus the
    # tube's own radius) and a little outboard of it, and slopes up forward from there; the breech is CARRY_BEHIND_M behind
    # that point along the tube. (Pivoting the tube at its breech behind the shoulder ran it over his helmet.)
    d = Vector((math.cos(math.radians(CARRY_PITCH_DEG)), 0.0, math.sin(math.radians(CARRY_PITCH_DEG))))
    rest_on = sh + Vector((0.0, -CARRY_OUTBOARD_M, CARRY_OVER_SHOULDER_M))
    breech = rest_on - d * CARRY_BEHIND_M
    Mc = Matrix.Translation(breech) @ Matrix.Rotation(math.radians(-CARRY_PITCH_DEG), 4, "Y")
    pieces["mortar_carry"].data.transform(Mc)
    rest["carry"] = _gl_xf(Mc)
    bones.append(("mtr_crew0_tube", "mtr_crew0_spine", tuple(breech), tuple(breech + Vector((0.0, 0.0, 0.25)))))
    forced[pieces["mortar_carry"]] = "mtr_crew0_tube"
    # -- the baseplate on the assistant gunner's back, its top (socket side) outward
    a = by["mtr_crew1"]; Ja = Js["mtr_crew1"]
    zc = 0.66 * Ja["S"]
    rear, cy = _back_x(co0, Ja, zc, 0.10)
    Mp = (Matrix.Translation((a["x"] + rear - PLATE_GAP_M, a["y"] + cy, zc)) @ Matrix.Rotation(math.radians(-90.0), 4, "Y"))
    pieces["mortar_plate"].data.transform(Mp)
    rest["plate"] = _gl_xf(Mp)
    pc = Mp @ Vector((0, 0, 0))
    bones.append(("mtr_crew1_plate", "mtr_crew1_spine", tuple(pc), tuple(pc + Vector((0.0, 0.0, 0.25)))))
    forced[pieces["mortar_plate"]] = "mtr_crew1_plate"
    log(f"plate on mtr_crew1's back: centre ({pc.x:.3f}, {pc.y:.3f}, {pc.z:.3f}), his back at x {rear:+.3f} of his slot there")
    parts += [st, pieces["mortar_carry"], pieces["mortar_plate"]]
    # -- the bag on the bearer's back
    b = by["mtr_no3"]; Jb = Js["mtr_no3"]
    zb = 0.60 * Jb["S"]
    rear_b, cyb = _back_x(co0, Jb, zb, 0.10)
    bag = build_bag("mtr_no3_bag", body_mat, atlas_px)
    bag_at = Vector((b["x"] + rear_b - BAG_GAP_M, b["y"] + cyb, zb))
    bag.data.transform(Matrix.Translation(bag_at))
    rest["bag"] = _gl_xf(Matrix.Translation(bag_at))
    bones.append(("mtr_no3_bag", "mtr_no3_spine", tuple(bag_at), tuple(bag_at + Vector((0.0, 0.0, 0.25)))))
    forced[bag] = "mtr_no3_bag"
    parts.append(bag)
    log(f"bag on mtr_no3's back: back face at ({bag_at.x:.3f}, {bag_at.y:.3f}, {bag_at.z:.3f})")
    # -- a round for each of the two who handle them, at rest in front of his chest, nose up
    for p in ("mtr_crew1", "mtr_no3"):
        f = by[p]; J = Js[p]
        at = Vector((f["x"] + 0.32, f["y"] + float((J["leg"]["R"][1] + J["leg"]["L"][1]) / 2), 0.55 * J["S"]))
        r = build_round(f"{p}_round", body_mat, atlas_px)
        r.data.transform(Matrix.Translation(at))
        rest[f"{p}_round"] = _gl_xf(Matrix.Translation(at))
        bones.append((f"{p}_round", f"{p}_root", tuple(at), tuple(at + Vector((0.0, 0.0, ROUND_LEN_M)))))
        forced[r] = f"{p}_round"
        parts.append(r)
    points = {
        # the deployed mortar's points in the TEAM frame (the part's, moved to MORTAR_AT)
        "set": {k: [round(v.x, 4), round(v.z, 4), round(-v.y, 4)] for k, v in set_pts.items()},
        "carry": pts["carry"], "plate": pts["plate"],
        "round": {"tail": [0.0, 0.0, 0.0], "nose": [0.0, ROUND_LEN_M, 0.0], "length": ROUND_LEN_M,
                  "body_d": ROUND_D_M, "boom_d": BOOM_D_M,
                  "body_mid": [0.0, round(0.555 * ROUND_LEN_M, 4), 0.0], "boom_mid": [0.0, round(0.16 * ROUND_LEN_M, 4), 0.0]},
        "bag": {"size": list(BAG_SIZE), "back_face": [0.0, 0.0, 0.0]},
        # each part's bind-pose placement (its own frame -> the team frame, glTF), on the bone named in `bones`
        "rest": rest,
        "bones": {"set": "prop", "carry": "mtr_crew0_tube", "plate": "mtr_crew1_plate", "bag": "mtr_no3_bag",
                  "mtr_crew1_round": "mtr_crew1_round", "mtr_no3_round": "mtr_no3_round"},
        "measured": pts.get("measured", {}),
    }
    return parts, bones, forced, points


def compose_atlas(image, merged, atlas_px):
    """The team's one atlas (module docstring): the finished body bake over the full width and the top BODY_V of the
    height, the mortar's bake in a square at the left of the strip under it, the texel blocks right of that; every mesh's
    uvs remapped by `rl_atlas`. The body keeps its full width: scaled into a 1024 quadrant (the plan's first layout) the
    carbine's thin islands took their neighbours' colour, and the glove read 13.1-13.7 dE76 from the gun (the gate's
    floor is 15; the Rifle Squad's own 2048 bake reads 15.5)."""
    strip = round(atlas_px * (1.0 - BODY_V))
    body_h = atlas_px - strip
    W, H = image.size
    body = np.empty(W * H * 4, np.float32); image.pixels.foreach_get(body); body = body.reshape(H, W, 4)
    tmp = bpy.data.images.new("rl_body_atlas", W, H, alpha=True)
    tmp.pixels.foreach_set(body.ravel()); tmp.scale(atlas_px, body_h)
    bh = np.empty(atlas_px * body_h * 4, np.float32); tmp.pixels.foreach_get(bh); bh = bh.reshape(body_h, atlas_px, 4)
    bpy.data.images.remove(tmp)
    mimg = bpy.data.images.load(os.path.join(PART_DIR, "mortar.jpg"))
    if tuple(mimg.size) != (strip, strip):
        mimg.scale(strip, strip)
    mp = np.empty(strip * strip * 4, np.float32); mimg.pixels.foreach_get(mp); mp = mp.reshape(strip, strip, 4)
    bpy.data.images.remove(mimg)
    out = np.zeros((atlas_px, atlas_px, 4), np.float32); out[..., 3] = 1.0
    # Blender's pixel rows run from the BOTTOM: the body is rows [strip, atlas_px), the strip rows [0, strip)
    out[strip:, :] = bh
    fill = np.array(palette_srgb("olive", 2) + [1.0], np.float32)
    out[:strip, :] = fill
    out[:strip, :strip] = mp
    for name, ((cx, cy), key) in TEXELS.items():
        rgb = np.array(palette_srgb(*key) + [1.0], np.float32)
        top = body_h + cy * BLOCK_PX                 # pixels from the image's top
        r0 = atlas_px - (top + BLOCK_PX); r1 = atlas_px - top
        out[r0:r1, strip + cx * BLOCK_PX:strip + (cx + 1) * BLOCK_PX] = rgb
    image.scale(atlas_px, atlas_px)
    image.pixels.foreach_set(out.ravel())
    image.update()
    n = {0: 0, 1: 0, 2: 0}
    for role, ob in merged.items():
        me = ob.data
        if not me.uv_layers:
            continue
        # a role mesh no prop joined has no attribute: every face of it is the body's
        kind = np.zeros(len(me.polygons), np.int32)
        if "rl_atlas" in me.attributes:
            me.attributes["rl_atlas"].data.foreach_get("value", kind)
        uvd = np.empty(len(me.loops) * 2); me.uv_layers.active.data.foreach_get("uv", uvd); uvd = uvd.reshape(-1, 2)
        for poly in me.polygons:
            k = int(kind[poly.index]); n[k] += 1
            for li in poly.loop_indices:
                u, v = uvd[li]
                if k == 0:
                    uvd[li] = (u, (1.0 - BODY_V) + BODY_V * v)
                elif k == 1:
                    uvd[li] = ((1.0 - BODY_V) * u, (1.0 - BODY_V) * v)
        me.uv_layers.active.data.foreach_set("uv", uvd.ravel())
        if "rl_atlas" in me.attributes:
            me.attributes.remove(me.attributes["rl_atlas"])
    log(f"atlas {atlas_px} x {atlas_px}: body bake {W}x{H} -> {atlas_px}x{body_h} (top), mortar {strip}x{strip} (bottom left), "
        f"{len(TEXELS)} texel blocks (bottom strip); faces remapped: body {n[0]}, mortar {n[1]}, texel {n[2]} (pinned)")
    return n
