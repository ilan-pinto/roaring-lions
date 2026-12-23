"""Shared parts of the story films (docs/cinematics/blender-films-plan.md).

Runs inside Blender only. Everything a film places comes from the game's own files: the shipped
GLBs under art/meshes/ and the map grid in data/maps/. Tile (x, y) stands at Blender (3x, -3y):
the GLBs are metres, a tile is 3 m (`MESH_UNITS_PER_TILE`), and the glTF importer turns the
game's Z into Blender's -Y.

No `random` and no `mathutils.noise`: `h01` below is the only source of variation.
"""
import json
import math
import os

import bpy
from mathutils import Matrix, Vector

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TILE = 3.0

# building-fit.ts, the `stretch` rule
MIN_BUILDING_HEIGHT = 1.2 * TILE
FIT_MAX_DISTORTION = 2.0


def h01(*k):
    """A hash of integers to 0..1. Hand-rolled: the same on every run and every Blender."""
    n = 2166136261
    for v in k:
        n = ((n ^ (int(v) & 0xFFFFFFFF)) * 16777619) & 0xFFFFFFFF
        n ^= n >> 13
        n = (n * 1274126177) & 0xFFFFFFFF
    n ^= n >> 16
    return n / 4294967295.0


def smooth(a, b, x):
    if a == b:
        return 1.0 if x >= b else 0.0
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t


def at(tx, ty, z=0.0):
    return Vector((TILE * tx, -TILE * ty, z))


def lin(hexv):
    out = []
    for i in (1, 3, 5):
        c = int(hexv[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def palette(key):
    """`limestone.1` -> linear RGB, read from data/palette.json."""
    band, step = key.split(".")
    with open(os.path.join(REPO, "data", "palette.json")) as f:
        return lin(json.load(f)["ramps"][band]["colors"][int(step)])


# --- scene ---------------------------------------------------------------
def fresh_scene(cfg):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    r = sc.render
    r.engine = cfg["engine"]
    r.resolution_x, r.resolution_y = cfg["size"]
    r.resolution_percentage = 100
    r.fps = cfg["fps"]
    r.use_motion_blur = False
    r.image_settings.file_format = "OPEN_EXR"
    r.image_settings.color_depth = "16"
    r.image_settings.exr_codec = "ZIP"
    sc.eevee.taa_render_samples = cfg["samples"]
    sc.eevee.use_shadows = True
    # The frames are linear; the game's tone curve is put on by join_film.py.
    sc.view_settings.view_transform = "Standard"
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.clip_start = 0.05
    cam.data.clip_end = 6000
    return sc, cam


def aim(cam, eye, target):
    cam.location = eye
    cam.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()


def add(name, data, matrix=None):
    ob = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(ob)
    if matrix is not None:
        ob.matrix_world = matrix
    return ob


def sun(name, toward, colour, strength, shadow=True, angle=1.5):
    li = bpy.data.lights.new(name, "SUN")
    li.color, li.energy, li.angle, li.use_shadow = colour, strength, math.radians(angle), shadow
    ob = add(name, li)
    ob.rotation_euler = Vector(toward).to_track_quat("Z", "Y").to_euler()
    return ob


def lamp(name, pos, colour, watts, radius=0.05, shadow=True):
    li = bpy.data.lights.new(name, "POINT")
    li.color, li.energy, li.shadow_soft_size, li.use_shadow = colour, watts, radius, shadow
    ob = add(name, li)
    ob.location = pos
    return ob


# --- materials -----------------------------------------------------------
class Fog:
    """Distance haze that lies low, in every grey material. One set of dials for the whole scene."""

    def __init__(self):
        g = bpy.data.node_groups.new("rl_fog", "ShaderNodeTree")
        g.interface.new_socket("Surface", in_out="INPUT", socket_type="NodeSocketShader")
        g.interface.new_socket("Surface", in_out="OUTPUT", socket_type="NodeSocketShader")
        n, l = g.nodes, g.links
        gi, go = n.new("NodeGroupInput"), n.new("NodeGroupOutput")
        cam, geo, sep = n.new("ShaderNodeCameraData"), n.new("ShaderNodeNewGeometry"), n.new("ShaderNodeSeparateXYZ")
        l.new(geo.outputs["Position"], sep.inputs[0])

        def m(op, a, b=None):
            k = n.new("ShaderNodeMath")
            k.operation = op
            for i, v in enumerate((a, b)):
                if v is None:
                    continue
                if isinstance(v, (int, float)):
                    k.inputs[i].default_value = v
                else:
                    l.new(v, k.inputs[i])
            return k
        self.density = n.new("ShaderNodeValue")
        self.height = n.new("ShaderNodeValue")
        self.density.outputs[0].default_value = 0.0
        self.height.outputs[0].default_value = 6.0
        d = m("MULTIPLY", cam.outputs["View Distance"], self.density.outputs[0])
        a = m("SUBTRACT", 1.0, m("EXPONENT", m("MULTIPLY", d.outputs[0], -1.0).outputs[0]).outputs[0])
        z = m("DIVIDE", m("MAXIMUM", sep.outputs["Z"], 0.0).outputs[0], self.height.outputs[0])
        low = m("EXPONENT", m("MULTIPLY", z.outputs[0], -1.0).outputs[0])
        fac = m("MULTIPLY", a.outputs[0], low.outputs[0])
        self.emit = n.new("ShaderNodeEmission")
        mx = n.new("ShaderNodeMixShader")
        l.new(fac.outputs[0], mx.inputs[0])
        l.new(gi.outputs[0], mx.inputs[1])
        l.new(self.emit.outputs[0], mx.inputs[2])
        l.new(mx.outputs[0], go.inputs[0])
        self.group = g

    def set(self, density, height=6.0, colour=(0.2, 0.2, 0.25)):
        self.density.outputs[0].default_value = density
        self.height.outputs[0].default_value = height
        self.emit.inputs["Color"].default_value = (*colour, 1)


def grey(name, value, fog=None, rough=0.9):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (value, value, value, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Specular IOR Level"].default_value = 0.2
    if fog is not None:
        g = nt.nodes.new("ShaderNodeGroup")
        g.node_tree = fog.group
        out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
        nt.links.new(b.outputs[0], g.inputs[0])
        nt.links.new(g.outputs[0], out.inputs["Surface"])
    return m


def glow(name, colour, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    e, o = nt.nodes.new("ShaderNodeEmission"), nt.nodes.new("ShaderNodeOutputMaterial")
    e.inputs["Color"].default_value = (*colour, 1)
    e.inputs["Strength"].default_value = strength
    nt.links.new(e.outputs[0], o.inputs["Surface"])
    m["rl_e"] = e.name
    return m


def set_glow(m, strength):
    m.node_tree.nodes[m["rl_e"]].inputs["Strength"].default_value = strength


def puff_material(name, colour):
    """A soft ball: clear at its edge. Its strength is the object's own alpha."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.surface_render_method = "BLENDED"
    m.use_transparent_shadow = True
    nt = m.node_tree
    nt.nodes.clear()
    n, l = nt.nodes, nt.links
    lw, info, p = n.new("ShaderNodeLayerWeight"), n.new("ShaderNodeObjectInfo"), n.new("ShaderNodeMath")
    lw.inputs["Blend"].default_value = 0.5
    inv = n.new("ShaderNodeMath")
    inv.operation, inv.inputs[0].default_value = "SUBTRACT", 1.0
    l.new(lw.outputs["Facing"], inv.inputs[1])
    pw = n.new("ShaderNodeMath")
    pw.operation, pw.inputs[1].default_value = "POWER", 2.2
    l.new(inv.outputs[0], pw.inputs[0])
    p.operation = "MULTIPLY"
    l.new(pw.outputs[0], p.inputs[0])
    l.new(info.outputs["Alpha"], p.inputs[1])
    tr, df, mx, o = (n.new("ShaderNodeBsdfTransparent"), n.new("ShaderNodeBsdfDiffuse"),
                     n.new("ShaderNodeMixShader"), n.new("ShaderNodeOutputMaterial"))
    df.inputs["Color"].default_value = (*colour, 1)
    l.new(p.outputs[0], mx.inputs[0])
    l.new(tr.outputs[0], mx.inputs[1])
    l.new(df.outputs[0], mx.inputs[2])
    l.new(mx.outputs[0], o.inputs["Surface"])
    return m


def sky(horizon, zenith, ground, strength, band=None, band_toward=(-1, 0), band_height=0.09):
    """A sky that is one colour at the horizon and another overhead, with an optional warm band."""
    w = bpy.data.worlds.new("sky")
    bpy.context.scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    n, l = nt.nodes, nt.links
    tc, sep = n.new("ShaderNodeTexCoord"), n.new("ShaderNodeSeparateXYZ")
    l.new(tc.outputs["Generated"], sep.inputs[0])
    ramp = n.new("ShaderNodeValToRGB")
    mr = n.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value, mr.inputs["From Max"].default_value = -1, 1
    l.new(sep.outputs["Z"], mr.inputs["Value"])
    l.new(mr.outputs["Result"], ramp.inputs[0])
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = 0.49, (*ground, 1)
    els[1].position, els[1].color = 0.5, (*horizon, 1)
    e = els.new(0.72)
    e.color = (*zenith, 1)
    bg, out = n.new("ShaderNodeBackground"), n.new("ShaderNodeOutputWorld")
    bg.inputs["Strength"].default_value = strength
    colour = ramp.outputs[0]
    bandnode = None
    if band is not None:
        d = Vector((*band_toward, 0)).normalized()
        dot = n.new("ShaderNodeVectorMath")
        dot.operation, dot.inputs[1].default_value = "DOT_PRODUCT", d
        l.new(tc.outputs["Generated"], dot.inputs[0])
        side = n.new("ShaderNodeMapRange")
        side.interpolation_type = "SMOOTHSTEP"
        side.inputs["From Min"].default_value, side.inputs["From Max"].default_value = 0.45, 1.0
        l.new(dot.outputs["Value"], side.inputs["Value"])
        up = n.new("ShaderNodeMapRange")
        up.interpolation_type = "SMOOTHSTEP"
        up.inputs["From Min"].default_value, up.inputs["From Max"].default_value = band_height, 0.0
        l.new(sep.outputs["Z"], up.inputs["Value"])
        k = n.new("ShaderNodeMath")
        k.operation = "MULTIPLY"
        l.new(side.outputs["Result"], k.inputs[0])
        l.new(up.outputs["Result"], k.inputs[1])
        bandnode = n.new("ShaderNodeMath")
        bandnode.operation, bandnode.inputs[1].default_value = "MULTIPLY", 1.0
        l.new(k.outputs[0], bandnode.inputs[0])
        mx = n.new("ShaderNodeMix")
        mx.data_type = "RGBA"
        l.new(bandnode.outputs[0], mx.inputs["Factor"])
        l.new(colour, mx.inputs[6])
        mx.inputs[7].default_value = (*band, 1)
        colour = mx.outputs[2]
    l.new(colour, bg.inputs["Color"])
    l.new(bg.outputs[0], out.inputs["Surface"])
    return bg, bandnode


# --- the game's models ---------------------------------------------------
class Kit:
    """The shipped GLBs, each imported once and then instanced. `mat` paints everything grey."""

    def __init__(self, mat, glass):
        self.mat, self.glass, self.cache = mat, glass, {}

    def _import(self, rel):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(REPO, "art", "meshes", rel + ".glb"))
        return [o for o in bpy.data.objects if o not in before]

    def load(self, rel, figure=None):
        """[(name, mesh, matrix)] for a GLB, standing in its `idle` pose. `figure` keeps one man of a team."""
        key = (rel, figure)
        if key in self.cache:
            return self.cache[key]
        new = self._import(rel)
        arm = next((o for o in new if o.type == "ARMATURE"), None)
        idle = [a for a in bpy.data.actions if a.name.split(".")[0] == "idle"]
        if idle:
            act = idle[-1]
            for o in new:
                if o.animation_data is None:
                    continue
                for tr in list(o.animation_data.nla_tracks):
                    o.animation_data.nla_tracks.remove(tr)
                o.animation_data.action = act
                slots = [s for s in act.slots if s.name_display == o.name] or list(act.slots)
                o.animation_data.action_slot = slots[0]
            bpy.context.scene.frame_set(int(act.frame_range[0]))
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        parts = []
        for o in new:
            if o.type != "MESH" or o.name.startswith(("kit_", "WRECK_", "Icosphere")) or "_kit_" in o.name:
                continue
            ev = o.evaluated_get(dg)
            me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=False, depsgraph=dg)
            if figure is not None:
                self._keep_figure(o, arm, me, figure)
            if len(me.polygons) == 0:
                bpy.data.meshes.remove(me)
                continue
            role = o.name.split(".")[0]
            me.materials.clear()
            me.materials.append(self.glass if role == "glass" else self.mat)
            parts.append((role, me, o.matrix_world.copy()))
        if not parts:
            raise SystemExit(f"{rel}: nothing to draw (figure {figure})")
        for o in new:
            bpy.data.objects.remove(o, do_unlink=True)
        for a in list(bpy.data.actions):  # every clip: the next file's `idle` must be the only one
            bpy.data.actions.remove(a)
        self.cache[key] = parts
        return parts

    @staticmethod
    def figures(arm):
        return sorted(b.name[:-5] for b in arm.data.bones
                      if b.parent is None and b.name.endswith("_root") and not b.name.endswith(("w_root", "_death_root"))
                      and b.name != "prop_root")

    def _keep_figure(self, ob, arm, me, prefix):
        import bmesh
        names = {g.index: g.name for g in ob.vertex_groups}

        def root(bone):
            while bone.parent is not None:
                bone = bone.parent
            return bone.name
        keep = set()
        for v in ob.data.vertices:
            if not v.groups:
                continue
            g = max(v.groups, key=lambda q: q.weight)
            b = arm.data.bones.get(names.get(g.group, ""))
            if b is not None:
                rest = root(b)
                if rest.startswith(prefix) and rest[len(prefix):].startswith(("_", "w_")):
                    keep.add(v.index)
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in keep], context="VERTS")
        bm.to_mesh(me)
        bm.free()

    def bounds(self, rel):
        lo, hi = Vector((9e9,) * 3), Vector((-9e9,) * 3)
        for _, me, mw in self.load(rel):
            for v in me.vertices:
                p = mw @ v.co
                for i in range(3):
                    lo[i], hi[i] = min(lo[i], p[i]), max(hi[i], p[i])
        return lo, hi

    def place(self, rel, pos, turn=0.0, scale=(1, 1, 1), figure=None):
        m = Matrix.Translation(pos) @ Matrix.Rotation(turn, 4, "Z") @ Matrix.Diagonal((*scale, 1))
        out = []
        for role, me, mw in self.load(rel, figure):
            ob = add(f"{rel}:{role}", me, m @ mw)
            ob["role"] = role
            out.append(ob)
        return out


def fit_scale(w, d, h, fw, fd):
    """`buildingFitScale(..., 'stretch')` of building-fit.ts, in metres. Returns (sx, sy_plan, height)."""
    ax, az = min(1, fw / w), min(1, fd / d)
    lo = min(ax, az)
    sh = max(lo, min(1, MIN_BUILDING_HEIGHT / h))
    cap = min(lo, sh) * FIT_MAX_DISTORTION
    return min(ax, cap), min(az, cap), sh


def load_json(*p):
    with open(os.path.join(REPO, "data", *p)) as f:
        return json.load(f)


def place_map(kit, map_id, mission_id, clear=None):
    """Every building, wall, fence and tree of a mission's ground, where the game puts them.
    `clear` = (x0, y0, x1, y1) in tiles keeps that ground free of bushes.
    Returns the houses as [(tile centre, objects)] so that a shot can light their windows."""
    grid = load_json("maps", map_id + ".json")
    mission = load_json("missions", mission_id + ".json")
    types = load_json("structures.json")["types"]
    by_symbol = {v["symbol"]: k for k, v in types.items() if "symbol" in v}
    rows = [list(r) for r in grid["rows"]]
    w, h = grid["width"], grid["height"]
    cells = {(x, y): by_symbol[rows[y][x]] for y in range(h) for x in range(w) if rows[y][x] in by_symbol}
    for s in mission.get("structures", []):
        for dx in range(s["size"][0]):
            for dy in range(s["size"][1]):
                cells[(s["at"][0] + dx, s["at"][1] + dy)] = s["type"]
    houses, seen = [], set()
    for (x, y), kind in sorted(cells.items(), key=lambda c: (c[0][1], c[0][0])):
        if (x, y) in seen:
            continue
        rel = f"buildings/{kind}"
        if types[kind].get("per_tile"):
            along_x = cells.get((x - 1, y)) == kind or cells.get((x + 1, y)) == kind
            kit.place(rel, at(x + 0.5, y + 0.5), 0.0 if along_x else math.pi / 2)
            seen.add((x, y))
            continue
        run, stack = [], [(x, y)]
        while stack:
            c = stack.pop()
            if c in seen or cells.get(c) != kind:
                continue
            seen.add(c)
            run.append(c)
            stack += [(c[0] + 1, c[1]), (c[0] - 1, c[1]), (c[0], c[1] + 1), (c[0], c[1] - 1)]
        x0, x1 = min(c[0] for c in run), max(c[0] for c in run) + 1
        y0, y1 = min(c[1] for c in run), max(c[1] for c in run) + 1
        lo, hi = kit.bounds(rel)
        size = hi - lo
        sx, sy, sz = fit_scale(size.x, size.y, size.z, (x1 - x0) * TILE, (y1 - y0) * TILE)
        obs = kit.place(rel, at((x0 + x1) / 2, (y0 + y1) / 2), 0.0, (sx, sy, sz))
        if kind == "house":
            houses.append((((x0 + x1) / 2, (y0 + y1) / 2), obs))
    for y in range(h):
        for x in range(w):
            c, r = rows[y][x], h01(x, y, 1)
            spot = at(x + 0.2 + 0.6 * h01(x, y, 2), y + 0.2 + 0.6 * h01(x, y, 3))
            turn = 6.283 * h01(x, y, 4)
            if c == "o":
                kit.place(f"decor/desert_tree_{int(r * 2.99)}", spot, turn)
            elif c == "n":
                kit.place(f"decor/rock_{int(r * 2.99)}", spot, turn)
            elif c == "." and r < 0.05 and not (clear and clear[0] <= x < clear[2] and clear[1] <= y < clear[3]):
                kit.place(f"decor/bush_{int(r * 59.9)}", spot, turn)
    return grid, mission, houses


def render_frames(sc, out_dir, first, count, fps, step, only=None):
    """Draws a shot's frames, skipping those already on disk: stop it at any time and run it again."""
    os.makedirs(out_dir, exist_ok=True)
    for i in range(count):
        n = first + i
        if only is not None and n not in only:
            continue
        path = os.path.join(out_dir, f"{n:04d}.exr")
        if os.path.exists(path):
            continue
        step(i / fps)
        # Written under another name first, so a stopped run never leaves half a frame behind.
        part = os.path.join(out_dir, f"part_{n:04d}.exr")
        sc.render.filepath = part
        bpy.ops.render.render(write_still=True)
        os.replace(part, path)
