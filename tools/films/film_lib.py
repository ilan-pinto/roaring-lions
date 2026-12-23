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
import time

import bpy
from mathutils import Matrix, Vector

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TILE = 3.0
MAX_LOAD = float(os.environ.get("RL_FILM_MAX_LOAD", "60"))  # the 1-minute load above which no frame is started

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
    if cfg["engine"] == "CYCLES":
        c = sc.cycles
        c.samples, c.use_adaptive_sampling, c.adaptive_threshold = cfg["samples"], True, 0.02
        c.use_denoising, c.denoiser = True, "OPENIMAGEDENOISE"
        c.seed = 0
        c.max_bounces, c.diffuse_bounces, c.transparent_max_bounces = 6, 3, 48  # 48: the dust is many thin sheets
        c.sample_clamp_indirect = 4.0
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for kind in ("METAL",):  # the graphics chip where there is one, so the processor stays free for others
            try:
                prefs.compute_device_type = kind
                prefs.get_devices()
                for d in prefs.devices:
                    d.use = d.type == kind
                if any(d.use for d in prefs.devices):
                    c.device = "GPU"
            except TypeError:
                pass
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


def speck_material(name, colour):
    """A soft, out-of-focus mote on a small square: bright in the middle, nothing at its edge. How bright is the
    object's own colour (red channel), so that each can fade with its distance from a lamp."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.surface_render_method = "BLENDED"
    nt = m.node_tree
    nt.nodes.clear()
    n, l = nt.nodes, nt.links
    co, ln, mr, info, sep, mul = (n.new("ShaderNodeTexCoord"), n.new("ShaderNodeVectorMath"), n.new("ShaderNodeMapRange"), n.new("ShaderNodeObjectInfo"),
                                  n.new("ShaderNodeSeparateColor"), n.new("ShaderNodeMath"))
    ln.operation, mul.operation, mr.interpolation_type = "LENGTH", "MULTIPLY", "SMOOTHERSTEP"
    mr.inputs["From Min"].default_value, mr.inputs["From Max"].default_value = 1.0, 0.0
    l.new(co.outputs["Object"], ln.inputs[0])
    l.new(ln.outputs["Value"], mr.inputs["Value"])
    l.new(info.outputs["Color"], sep.inputs[0])
    l.new(sep.outputs[0], mul.inputs[0])
    l.new(mr.outputs["Result"], mul.inputs[1])
    e, tr, add_, out = n.new("ShaderNodeEmission"), n.new("ShaderNodeBsdfTransparent"), n.new("ShaderNodeAddShader"), n.new("ShaderNodeOutputMaterial")
    e.inputs["Color"].default_value = (*colour, 1)
    l.new(mul.outputs[0], e.inputs["Strength"])
    l.new(e.outputs[0], add_.inputs[0])
    l.new(tr.outputs[0], add_.inputs[1])
    l.new(add_.outputs[0], out.inputs["Surface"])
    return m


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
def fog_in(m, fog):
    """Put the scene's haze between a material and its output."""
    nt = m.node_tree
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    src = out.inputs["Surface"].links[0].from_socket
    g = nt.nodes.new("ShaderNodeGroup")
    g.node_tree = fog.group
    nt.links.new(src, g.inputs[0])
    nt.links.new(g.outputs[0], out.inputs["Surface"])


def flat(name, colour, fog=None, rough=0.85):
    m = grey(name, 0.5, fog, rough)
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*colour, 1)
    return m


# The lit step of each role's ramp, for the few models that ship no texture (decor-role.ts, prop-role.ts,
# mesh-role.ts; the sandbag wall's own key in structures.json).
ROLE_KEYS = {
    "foliage": "scrub.1", "trunk": "dust.4", "rock": "limestone.7", "sand": "limestone.4", "rust": "dust.6",
    "wall": "limestone.3", "glass": "shadow.1", "metal": "gunmetal.2", "weapon": "gunmetal.3", "wood": "dust.4",
    "webbing": "olive.2", "boot": "dust.6", "uniform": "olive.1", "face": "skin.0", "skin_shadow": "skin.1",
    "keffiyeh": "limestone.2",
}


class Kit:
    """The shipped GLBs, each imported once and then instanced, in the colours the game gives them."""

    def __init__(self, fog=None):
        self.fog, self.cache, self.flats, self.heads = fog, {}, {}, {}

    def _import(self, rel):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(REPO, "art", "meshes", rel + ".glb"))
        new = [o for o in bpy.data.objects if o not in before]
        for m in {s.material for o in new if o.type == "MESH" for s in o.material_slots if s.material}:
            if m.get("rl_done"):
                continue
            m["rl_done"] = 1
            b = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if b is None:
                continue
            for k, v in (("Roughness", 0.85), ("Metallic", 0.0)):
                for link in list(b.inputs[k].links):
                    m.node_tree.links.remove(link)
                b.inputs[k].default_value = v
            b.inputs["Specular IOR Level"].default_value = 0.25
            if self.fog is not None:
                fog_in(m, self.fog)
        return new

    def role_material(self, role):
        if role not in self.flats:
            self.flats[role] = flat("role_" + role, palette(ROLE_KEYS[role]), self.fog)
        return self.flats[role]

    def load(self, rel, figure=None, clip="idle", samples=1, head=None):
        """`samples` poses of a clip, each [(role, mesh, matrix)]. `figure` keeps one man of a team, stood on the origin.
        `head`: "only" keeps what hangs on the head bone, "off" drops it; None keeps both."""
        key = (rel, figure, clip, samples) + ((head,) if head else ())
        if key in self.cache:
            return self.cache[key]
        if rel in SWAPS:
            self.cache[key] = self._swap(*SWAPS[rel], clip, samples)
            return self.cache[key]
        new = self._import(rel)
        arm = next((o for o in new if o.type == "ARMATURE"), None)
        act = next((a for a in bpy.data.actions if a.name == clip), None)
        if act is None and clip != "idle":
            raise SystemExit(f"{rel}: no clip {clip}")
        if act is not None:
            for o in new:
                if o.animation_data is None:
                    continue
                for tr in list(o.animation_data.nla_tracks):
                    o.animation_data.nla_tracks.remove(tr)
                o.animation_data.action = act
                slots = [s for s in act.slots if s.name_display == o.name] or list(act.slots)
                o.animation_data.action_slot = slots[0]
        home = Vector((0, 0, 0))
        if figure is not None:
            home = arm.matrix_world @ arm.data.bones[figure + "_root"].head_local
            home.z = 0
        keep, poses, heads = {}, [], []
        for i in range(samples):
            if act is not None:
                f0, f1 = act.frame_range
                f = f0 + (f1 - f0) * i / samples
                bpy.context.scene.frame_set(int(f), subframe=f - int(f))
            bpy.context.view_layer.update()
            dg = bpy.context.evaluated_depsgraph_get()
            parts = []
            if head:
                heads.append(Matrix.Translation(-home) @ arm.matrix_world @ arm.pose.bones[figure + "_head"].matrix)
            for o in new:
                if o.type != "MESH" or o.name.startswith(("kit_", "WRECK_", "Icosphere")) or "_kit_" in o.name:
                    continue
                ev = o.evaluated_get(dg)
                me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
                if figure is not None:
                    if o.name not in keep:
                        keep[o.name] = self._figure_verts(o, arm, figure, head)
                    self._cut(me, keep[o.name])
                if len(me.polygons) == 0:
                    bpy.data.meshes.remove(me)
                    continue
                role = o.get("rl_role") or o.name.split(".")[0]
                if not any(me.materials):
                    me.materials.clear()
                    me.materials.append(self.role_material(role))
                parts.append((o.name.split(".")[0], me, Matrix.Translation(-home) @ ev.matrix_world))
            poses.append(parts)
        if not poses[0]:
            raise SystemExit(f"{rel}: nothing to draw (figure {figure})")
        if arm is not None:
            for me in {id(me): me for parts in poses for _, me, _ in parts}.values():
                self._soften(me)
        for o in new:
            bpy.data.objects.remove(o, do_unlink=True)
        for a in list(bpy.data.actions):  # every clip: the next file's must be the only ones of their name
            bpy.data.actions.remove(a)
        self.cache[key] = poses
        self.heads[key] = heads
        return poses

    @staticmethod
    def _soften(me):
        """The game's figures are flat-shaded, right at 60 pixels; here cloth and helmets curve, and hard edges stay hard."""
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0004)
        if "custom_normal" in bm.loops.layers.float_vector:
            bm.loops.layers.float_vector.remove(bm.loops.layers.float_vector["custom_normal"])
        bm.to_mesh(me)
        bm.free()
        if "custom_normal" in me.attributes:
            me.attributes.remove(me.attributes["custom_normal"])
        me.shade_smooth()
        me.set_sharp_from_angle(angle=math.radians(52))

    def _swap(self, body, body_figure, drop, clip, samples):
        """Idit: her own head on another figure's body, carried by that body's head bone."""
        out = [[p for p in parts if p[0] not in drop] for parts in self.load(body, body_figure, clip, samples, "off")]
        moves = self.heads[(body, body_figure, clip, samples, "off")]
        rest = moves[0].to_3x3().inverted()
        me = self._idit_head()
        for parts, now in zip(out, moves):
            parts.append(("head", me, Matrix.Translation(now.translation) @ (now.to_3x3() @ rest).to_4x4() @ HEAD_SEAT))
        return out

    def _idit_head(self):
        """The head, neck and hair of the full-size model her game figure was made from: 98 points of face there,
        smooth skin and four times the texture here. A strand of hair is painted on the bridge of the nose; it is
        painted out."""
        if "idit_head" in self.cache:
            return self.cache["idit_head"]
        import bmesh
        import numpy as np
        ob = next(o for o in self._import("../" + HEAD_FILE) if o.type == "MESH")
        me = bpy.data.meshes.new_from_object(ob)
        me.transform(ob.matrix_world)
        bpy.data.objects.remove(ob, do_unlink=True)
        mat = me.materials[0]
        bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        tex = bsdf.inputs["Base Color"].links[0].from_node
        while tex.type != "TEX_IMAGE":
            tex = next(q.links[0].from_node for q in tex.inputs if q.links)
        img = tex.image
        w, h = img.size
        px = np.empty(w * h * 4, np.float32)
        img.pixels.foreach_get(px)
        px = px.reshape(h, w, 4)
        me.calc_loop_triangles()
        uv, co = me.uv_layers.active.data, me.vertices
        # Every texel of the nose, by the place on her face it lands on.
        nose, skin = [], []
        for tri in me.loop_triangles:
            p = [co[v].co for v in tri.vertices]
            if min(q.y for q in p) > -0.02 or max(q.z for q in p) < 0.70 or min(q.z for q in p) > 0.83 or min(abs(q.x) for q in p) > 0.05:
                continue
            t = [(uv[k].uv.x * w, uv[k].uv.y * h) for k in tri.loops]
            d = (t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1])
            if abs(d) < 1e-9:
                continue
            x0, x1 = (int(f(q[0] for q in t)) + o for f, o in ((min, -2), (max, 3)))
            y0, y1 = (int(f(q[1] for q in t)) + o for f, o in ((min, -2), (max, 3)))
            gx, gy = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
            b = ((gx + 0.5 - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (gy + 0.5 - t[0][1])) / d
            c = ((t[1][0] - t[0][0]) * (gy + 0.5 - t[0][1]) - (gx + 0.5 - t[0][0]) * (t[1][1] - t[0][1])) / d
            e = 1.5 / max(1.0, abs(d) ** 0.5)
            ok = (b >= -e) & (c >= -e) & (b + c <= 1 + e)
            a = 1 - b - c
            pos = [a * p[0][k] + b * p[1][k] + c * p[2][k] for k in range(3)]
            on = ok & (np.abs(pos[0]) < 0.024) & (pos[2] > 0.728) & (pos[2] < 0.812) & (pos[1] < -0.02)
            nose += list(zip(gy[on] % h, gx[on] % w, pos[0][on], pos[2][on]))
        iy, ix = np.array([n[0] for n in nose]), np.array([n[1] for n in nose])
        at_x, at_z = np.array([n[2] for n in nose]), np.array([n[3] for n in nose])
        col = px[iy, ix, :3].copy()
        luma = col @ np.array([0.2126, 0.7152, 0.0722], np.float32)
        good = np.median(luma[luma > np.median(luma)])
        fine = luma > good * 0.80
        # Each texel becomes the mean of the clean skin at its own height, eased into what is there at the sides.
        clean = np.empty_like(col)
        for z in np.unique(np.round(at_z, 3)):
            row = np.abs(at_z - z) < 0.004
            src = row & fine if (row & fine).sum() > 20 else fine
            clean[np.round(at_z, 3) == z] = col[src].mean(0)
        k = np.clip((0.0185 - np.abs(at_x)) / 0.005, 0, 1) * np.clip((at_z - 0.742) / 0.006, 0, 1) * np.clip((0.812 - at_z) / 0.006, 0, 1)
        k = (k * np.clip((good * 0.93 - luma) / (good * 0.10), 0, 1))[:, None]
        px[iy, ix, :3] = col * (1 - k) + clean * k
        new = bpy.data.images.new("idit_face", w, h, alpha=False)
        new.colorspace_settings.name = img.colorspace_settings.name
        new.pixels.foreach_set(px.ravel())
        new.update()
        new.pack()
        tex.image = new
        # The strand is in the relief too, as a long groove. There each texel takes the mean of the relief round it.
        bump = bsdf.inputs["Normal"].links[0].from_node
        while bump.type != "TEX_IMAGE":
            bump = next(q.links[0].from_node for q in bump.inputs if q.name == "Color" and q.links)
        old = bump.image
        nw, nh = old.size
        if (nw, nh) != (w, h):
            raise SystemExit("the relief and the colour of Idit's head differ in size")
        rel = np.empty(w * h * 4, np.float32)
        old.pixels.foreach_get(rel)
        rel = rel.reshape(h, w, 4)
        on = np.zeros((h, w), np.float32)
        on[iy, ix] = 1
        def spread(a, reach):
            for axis in (0, 1):
                c = np.cumsum(np.concatenate([np.zeros_like(np.take(a, [0], axis)), a], axis), axis, dtype=np.float64)
                n = a.shape[axis]
                hi, lo = np.minimum(np.arange(n) + reach + 1, n), np.maximum(np.arange(n) - reach, 0)
                a = np.take(c, hi, axis) - np.take(c, lo, axis)
            return a
        soft = spread(rel[:, :, :3] * on[:, :, None], 12)[iy, ix] / spread(on, 12)[iy, ix][:, None]
        k = np.clip((0.024 - np.abs(at_x)) / 0.007, 0, 1) * np.clip((at_z - 0.728) / 0.010, 0, 1) * np.clip((0.812 - at_z) / 0.006, 0, 1)
        rel[iy, ix, :3] = rel[iy, ix, :3] * (1 - k[:, None]) + soft * k[:, None]
        new = bpy.data.images.new("idit_relief", w, h, alpha=False, is_data=True)
        new.colorspace_settings.name = old.colorspace_settings.name
        new.pixels.foreach_set(rel.ravel())
        new.update()
        new.pack()
        bump.image = new
        # Keep the head and the neck, and below the chin only what is hair.
        bm = bmesh.new()
        bm.from_mesh(me)
        lay = bm.loops.layers.uv.active
        drop = []
        for f in bm.faces:
            c = f.calc_center_median()
            u = sum((q[lay].uv for q in f.loops), Vector((0, 0))) / len(f.loops)
            r, g, b = px[int(u.y * h) % h, int(u.x * w) % w, :3]
            hair = r < 0.36 and r > g * 1.25
            if not (c.z > 0.675 or (c.z > 0.60 and abs(c.x) < 0.065 and r > 0.6) or (hair and c.z > 0.42 and abs(c.x) < 0.17)):
                drop.append(f)
        bmesh.ops.delete(bm, geom=drop, context="FACES")
        bm.to_mesh(me)
        bm.free()
        self.cache["idit_head"] = me
        return me

    @staticmethod
    def _figure_verts(ob, arm, prefix, head=None):
        names = {g.index: g.name for g in ob.vertex_groups}

        def mine(name):
            b = arm.data.bones.get(name)
            while b is not None and b.parent is not None:
                b = b.parent
            if head and (name in (prefix + "_head", prefix + "_neck") if head == "only" else name != prefix + "_head") is False:
                return False
            return b is not None and b.name.startswith(prefix) and b.name[len(prefix):].startswith(("_", "w_"))
        ok = {i for i, n in names.items() if mine(n)}
        return {v.index for v in ob.data.vertices
                if v.groups and max(v.groups, key=lambda q: q.weight).group in ok}

    @staticmethod
    def _cut(me, keep):
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in keep], context="VERTS")
        bm.to_mesh(me)
        bm.free()

    def bounds(self, rel):
        lo, hi = Vector((9e9,) * 3), Vector((-9e9,) * 3)
        for _, me, mw in self.load(rel)[0]:
            for v in me.vertices:
                p = mw @ v.co
                for i in range(3):
                    lo[i], hi[i] = min(lo[i], p[i]), max(hi[i], p[i])
        return lo, hi

    def place(self, rel, pos, turn=0.0, scale=(1, 1, 1), figure=None):
        m = Matrix.Translation(pos) @ Matrix.Rotation(turn, 4, "Z") @ Matrix.Diagonal((*scale, 1))
        out = []
        for role, me, mw in self.load(rel, figure)[0]:
            ob = add(f"{rel}:{role}", me, m @ mw)
            ob["role"] = role
            out.append(ob)
        return out


# A figure made of two: the body, its man, and the parts of the body left out. Idit's own game model is torn at the
# sleeves and hands, and its face is 42 triangles: right at play size, wrong as large as a film shows her.
SWAPS = {"idit": ("inf_squad", "f0", ())}
HEAD_FILE = "meshy/officer-infantry-20260930-01a0f342/model"
# From that model's own place (it faces -Y, 1.90 m tall about its middle) to the head bone of the body: size, turn, seat.
HEAD_SEAT = Matrix.Translation((0.035, 0, 0.09)) @ Matrix.Scale(0.93, 4) @ Matrix.Rotation(math.pi / 2, 4, "Z") @ Matrix.Translation((0, 0.03, -0.69))

# Length of a clip's cycle in seconds and the ground it covers in metres: each GLB's own `rl_gait`.
GAIT = {"inf_squad": (0.625, 1.871), "sarim_rifles": (0.625, 1.853), "at_team": (0.667, 1.541), "inf_medic_squad": (0.667, 1.918),
        "civilians/civilian_woman": (0.633, 1.730), "civilians/civilian_child": (0.633, 1.744),
        "civilians/farm_worker": (0.633, 1.730), "civilians/office_worker": (0.633, 1.706),
        "officer_infantry": (0.667, 3.81)}  # the last has no rl_gait: measured from its boots on the ground, a sprint


class Actor:
    """One figure, or one whole team, that can walk, stand, kneel and fire. Poses are baked once per clip and
    swapped each frame, so a crowd costs no rig evaluation."""

    def __init__(self, kit, rel, figure=None, seed=0, size=1.0):
        self.size = size
        self.kit, self.rel, self.figure, self.seed, self.obs = kit, rel, figure, seed, {}

    def speed(self):
        c, s = GAIT[self.rel]
        return s / c

    def show(self, t, clip, pos, turn, cycle=None):
        cycle = cycle or (GAIT[self.rel][0] if clip in ("move", "moveFire") else 2.33)
        n = 16 if clip in ("move", "moveFire") else 20
        poses = self.kit.load(self.rel, self.figure, clip, n)
        k = int(((t / cycle + h01(self.seed, 77)) % 1.0) * n) % n
        m = Matrix.Translation(pos) @ Matrix.Rotation(turn, 4, "Z") @ Matrix.Scale(self.size, 4)
        seen = set()
        for role, me, mw in poses[k]:
            if role not in self.obs:
                self.obs[role] = add(f"{self.rel}:{self.figure}:{role}", me)
            ob = self.obs[role]
            ob.data, ob.matrix_world, ob.hide_render = me, m @ mw, False
            seen.add(role)
        for role, ob in self.obs.items():
            if role not in seen:
                ob.hide_render = True

    def hide(self):
        for ob in self.obs.values():
            ob.hide_render = True


def vnoise(x, y, z, seed=0):
    """Hand-rolled value noise, 0..1."""
    xi, yi, zi = math.floor(x), math.floor(y), math.floor(z)
    fx, fy, fz = (smooth(0, 1, v) for v in (x - xi, y - yi, z - zi))
    out = 0.0
    for i in (0, 1):
        for j in (0, 1):
            for k in (0, 1):
                w = (fx if i else 1 - fx) * (fy if j else 1 - fy) * (fz if k else 1 - fz)
                out += w * h01(xi + i, yi + j, zi + k, seed)
    return out


def earth(name, texture, tone, metres, fog=None, bump=0.35):
    """The game's ground: a photographed tile as a ratio to its own mean, times a palette tone (`surface.ts`)."""
    import numpy as np
    img = bpy.data.images.load(os.path.join(REPO, "assets", "textures", texture), check_existing=True)
    px = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(px)
    c = px.reshape(-1, 4)[::7, :3]
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).mean(0)
    m = grey(name, 0.5, None, 0.95)
    nt = m.node_tree
    n, l, b = nt.nodes, nt.links, nt.nodes["Principled BSDF"]
    geo, mp, tex, mul = (n.new("ShaderNodeNewGeometry"), n.new("ShaderNodeVectorMath"), n.new("ShaderNodeTexImage"),
                         n.new("ShaderNodeVectorMath"))
    mp.operation = mul.operation = "MULTIPLY"
    mp.inputs[1].default_value = (1 / metres,) * 3
    tex.image = img
    tex.projection, tex.projection_blend = "BOX", 0.3
    l.new(geo.outputs["Position"], mp.inputs[0])
    l.new(mp.outputs[0], tex.inputs[0])
    l.new(tex.outputs["Color"], mul.inputs[0])
    mul.inputs[1].default_value = tuple(t / v for t, v in zip(palette(tone), c))
    l.new(mul.outputs[0], b.inputs["Base Color"])
    bp = n.new("ShaderNodeBump")
    bp.inputs["Strength"].default_value, bp.inputs["Distance"].default_value = bump, 0.05
    l.new(tex.outputs["Color"], bp.inputs["Height"])
    l.new(bp.outputs[0], b.inputs["Normal"])
    if fog is not None:
        fog_in(m, fog)
    return m


def sandbags(name, centre, along, length, height, fog=None, seed=0):
    """A laid wall of filled bags. No two alike: each sags over the ones below it, and its cloth creases."""
    tones = []
    for i, k in enumerate((0.80, 0.92, 1.0, 1.10)):
        m = flat(f"{name}{i}", tuple(c * k for c in palette("limestone.4")), None, 0.95)
        nt, b = m.node_tree, m.node_tree.nodes["Principled BSDF"]
        co, weave, dirt, add2, bump = (nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeTexWave"), nt.nodes.new("ShaderNodeTexWave"),
                                       nt.nodes.new("ShaderNodeMath"), nt.nodes.new("ShaderNodeBump"))
        weave.bands_direction, dirt.bands_direction = "X", "Z"
        weave.inputs["Scale"].default_value = dirt.inputs["Scale"].default_value = 55
        for w in (weave, dirt):
            nt.links.new(co.outputs["Object"], w.inputs["Vector"])
        nt.links.new(weave.outputs["Fac"], add2.inputs[0])
        nt.links.new(dirt.outputs["Fac"], add2.inputs[1])
        nt.links.new(add2.outputs[0], bump.inputs["Height"])
        bump.inputs["Strength"].default_value, bump.inputs["Distance"].default_value = 0.10, 0.002
        nt.links.new(bump.outputs[0], b.inputs["Normal"])
        if fog is not None:
            fog_in(m, fog)
        tones.append(m)
    course, long, deep, nu, nv = 0.128, 0.60, 0.33, 36, 20
    turn = Matrix.Translation(centre) @ Matrix.Rotation(along, 4, "Z")
    for row in range(max(1, round(height / course))):
        for lane in (-1, 1):
            x, j = -length / 2 - long * (0.5 * (row % 2) + 0.2 * (lane > 0)), 0
            while x < length / 2:
                k = (row, lane, j, seed)
                w = long * (0.88 + 0.26 * h01(*k, 1))
                hz = course * (1.16 + 0.22 * h01(*k, 2))
                dy = deep * (0.94 + 0.16 * h01(*k, 3))
                verts = []
                for v in range(nv + 1):
                    a = math.pi * v / nv - math.pi / 2
                    for u in range(nu):
                        q = 2 * math.pi * u / nu
                        ca, sa, cq, sq = math.cos(a), math.sin(a), math.cos(q), math.sin(q)

                        def sp(c, e):
                            return math.copysign(abs(c) ** e, c)
                        px, py, pz = sp(ca, 0.62) * sp(cq, 0.55), sp(ca, 0.62) * sp(sq, 0.72), sp(sa, 0.72)
                        end = abs(px) ** 3
                        crease = (vnoise(px * 4 + 9 * j, py * 3 + row * 5, pz * 3, seed + 3) - 0.5) * 0.030 + (vnoise(px * 13 + j, py * 9, pz * 9 + row, seed + 4) - 0.5) * 0.010
                        sag = -0.020 * px * px + 0.014 * (vnoise(px * 1.6 + 3 * j, row * 2.3, lane, seed + 5) - 0.5)
                        verts.append((px * (w / 2 + crease), py * (dy / 2 * (1 - 0.16 * end) + crease), pz * hz / 2 * (1 - 0.34 * end) + sag))
                faces = [(v * nu + u, v * nu + (u + 1) % nu, (v + 1) * nu + (u + 1) % nu, (v + 1) * nu + u) for v in range(nv) for u in range(nu)]
                me = bpy.data.meshes.new(name)
                me.from_pydata(verts, [], faces)
                me.materials.append(tones[int(h01(*k, 6) * 3.99)])
                me.shade_smooth()
                tilt = Matrix.Rotation((h01(*k, 7) - 0.5) * 0.13, 4, "Z") @ Matrix.Rotation((h01(*k, 8) - 0.5) * 0.09, 4, "Y") @ Matrix.Rotation((h01(*k, 9) - 0.5) * 0.10, 4, "X")
                add(name, me, turn @ Matrix.Translation((x + w / 2, lane * 0.155 + 0.03 * (h01(*k, 10) - 0.5), course * (row + 0.55))) @ tilt)
                x, j = x + w * 0.965, j + 1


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
        while os.getloadavg()[0] >= MAX_LOAD:  # a shared laptop: let the others finish first
            time.sleep(5)
        step(i / fps)
        # Written under another name first, so a stopped run never leaves half a frame behind.
        part = os.path.join(out_dir, f"part_{n:04d}.exr")
        sc.render.filepath = part
        bpy.ops.render.render(write_still=True)
        os.replace(part, path)
