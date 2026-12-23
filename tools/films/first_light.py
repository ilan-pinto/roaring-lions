"""First Light, the pilot film: 52 seconds in eight shots (docs/cinematics/blender-films-plan.md, section 2).

    blender -b --factory-startup --python tools/films/first_light.py -- [--final] [--shots=1,2] [--at=0.6,2.4] [--out=DIR]

The game's own models, in their own colours. Fast preview light, not the finished look.
Frames are linear EXR; `join_film.py` puts on the game's tone curve, the words and the sound.
"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import film_lib as fl  # noqa: E402
from film_lib import at, h01, mix, palette, smooth  # noqa: E402

# 24 Dec: a bigger, smoother preview than the first, because the lead asked to see the people. Still Eevee,
# still minutes on a laptop. The final's numbers wait for the lead's yes.
PREVIEW = {"engine": "BLENDER_EEVEE", "size": (1280, 720), "fps": 24, "samples": 16}
FINAL = {"engine": "CYCLES", "size": (1920, 1080), "fps": 24, "samples": 128}  # --final; the film waits for the lead's yes

# The picture is cut on the bars of the game's own theme (92 beats a minute). first_light_sound.py reads this table.
BAR = 4 * 60 / 92
NAMES = ["the tunnel", "the warning", "the ground opens", "they come up", "the gate", "the families", "the wall", "the yard"]
BARS = [0, 2, 5, 7, 9, 11, 13, 16, 20]
SHOTS = {i + 1: (BARS[i] * BAR, (BARS[i + 1] - BARS[i]) * BAR) for i in range(8)}  # start second, length

# When the digging is heard in the room, in seconds of shot 2: (from, to, how strong).
DIGS = [(0.65, 1.96, 0.5), (3.91, 7.2, 1.0)]
SHELL = 2.61  # seconds into shot 5: the round that lands in the gate, on the bar

WARM = (1.0, 0.62, 0.28)
MAP, MISSION = "marj_perimeter", "beit_sahwan_breach"
IDIT, SHAI = ("idit", None), ("inf_squad", "f1")  # the team, and the figure kept from it


def dig_level(t):
    return max((g * smooth(a, a + 0.15, t) * (1 - smooth(b - 0.2, b + 0.25, t)) for a, b, g in DIGS), default=0)


def heading(dx, dy):
    """The turn that faces a figure along (dx, dy) in tiles."""
    return math.atan2(-dy, dx)


def cube(name, size, pos, mat, bevel=0.0):
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges, offset=bevel, segments=2, affect="EDGES", profile=0.5)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    return fl.add(name, me, Matrix.Translation(pos))


# --- 2: the warning ------------------------------------------------------
def map_image():
    """The map on the board, drawn from the mission's own grid: roads, walls, houses, each on its tile."""
    import numpy as np
    rows = fl.load_json("maps", MAP + ".json")["rows"]
    s, n = 16, len(rows)
    px = np.full((n * s, n * s), 0.50, dtype=np.float32)
    for y, row in enumerate(rows):
        for x, c in enumerate(row):
            v = {"r": 0.74, "o": 0.40, "n": 0.42, "=": 0.10, ".": None}.get(c, 0.16 if c in "#hmsw" else None)
            if v is None:
                continue
            a, b = (0, s) if c not in "on" else (4, s - 4)
            px[y * s + a:y * s + b, x * s + a:x * s + b] = v
    px[::s * 6, :] *= 0.8  # the grid lines
    px[:, ::s * 6] *= 0.8
    img = bpy.data.images.new("board_map", n * s, n * s, float_buffer=True)
    out = np.ones((n * s, n * s, 4), dtype=np.float32)
    out[..., :3] = px[::-1, :, None]
    img.pixels.foreach_set(out.ravel())
    img.pack()
    return img


def shot_room(sc, cam):
    fl.sky((0, 0, 0), (0, 0, 0), (0, 0, 0), 0.0)
    wall, dark, pale = fl.flat("block", palette("karst.1")), fl.flat("wood", palette("dust.6")), fl.flat("paper", palette("limestone.0"))
    tin = fl.flat("tin", palette("limestone.0"), rough=0.35)
    cube("floor", (6, 11, 0.1), (0, -2, -0.05), fl.flat("floor", palette("karst.3")))
    cube("ceiling", (6, 11, 0.1), (0, -2, 2.75), wall)
    joint = fl.flat("joint", palette("karst.3"))
    cube("back", (6, 0.1, 2.8), (0, 2.68, 1.35), joint)
    for side in (-1, 1):
        cube("side", (0.1, 11, 2.8), (side * 2.55, -2, 1.35), wall)
    # Bare block courses on the back wall, each block a hair out of line.
    for r in range(14):
        for c in range(-7, 8):
            x = c * 0.4 + (0.2 if r % 2 else 0)
            if abs(x) > 2.7:
                continue
            cube("block", (0.388, 0.06, 0.188), (x, 2.61 - 0.012 * h01(r, c, 9), 0.1 + r * 0.2), wall, 0.008)
    # The board: a wood frame, the map, and above it the empty line the number will be written on.
    cube("frame", (2.0, 0.05, 1.86), (0, 2.53, 1.50), dark, 0.01)
    board = fl.flat("slate", palette("shadow.0"))
    cube("slate", (1.9, 0.02, 1.76), (0, 2.50, 1.50), board)
    paper = fl.grey("map", 0.6)
    tex = paper.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = map_image()
    paper.node_tree.links.new(tex.outputs[0], paper.node_tree.nodes["Principled BSDF"].inputs["Base Color"])
    me = bpy.data.meshes.new("map")
    me.from_pydata([(-0.66, 0, -0.66), (0.66, 0, -0.66), (0.66, 0, 0.66), (-0.66, 0, 0.66)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new()
    for i, c in enumerate(((0, 0), (1, 0), (1, 1), (0, 1))):
        uv.data[i].uv = c
    me.materials.append(paper)
    fl.add("map", me, Matrix.Translation((0, 2.485, 1.33)))
    chalk = fl.flat("chalk", palette("limestone.0"))
    cube("line", (1.1, 0.004, 0.009), (0, 2.487, 2.08), chalk)  # the empty line
    for i in range(5):
        cube("note", (0.17, 0.003, 0.11 + 0.05 * h01(i, 5)), (0.80, 2.487, 1.82 - 0.21 * i), pale)
        cube("note", (0.15, 0.003, 0.10 + 0.05 * h01(i, 6)), (-0.80, 2.487, 1.80 - 0.22 * i), pale)
    # The table, the mug, a chair pushed back.
    cube("top", (1.7, 0.75, 0.04), (0.15, 0.25, 0.76), dark, 0.006)
    for x in (-0.62, 0.92):
        for y in (-0.05, 0.55):
            cube("leg", (0.05, 0.05, 0.74), (x, y, 0.37), dark)
    cube("sheet", (0.42, 0.30, 0.004), (-0.25, 0.28, 0.784), pale)
    bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=0.052, depth=0.10, end_fill_type="NOTHING",
                                        location=(0.42, 0.10, 0.83))
    mug = bpy.context.object
    mug.data.materials.append(tin)
    mod = mug.modifiers.new("t", "SOLIDIFY")
    mod.thickness = 0.004
    bpy.ops.mesh.primitive_torus_add(major_radius=0.026, minor_radius=0.005, location=(0.482, 0.10, 0.83),
                                     rotation=(math.pi / 2, 0, 0))
    bpy.context.object.data.materials.append(tin)
    rings, seg = 26, 48
    verts = [(0, 0, 0)] + [(0.05 * r / rings * math.cos(6.28319 * s / seg), 0.05 * r / rings * math.sin(6.28319 * s / seg), 0)
                           for r in range(1, rings + 1) for s in range(seg)]
    faces = [(0, 1 + s, 1 + (s + 1) % seg) for s in range(seg)]
    faces += [(1 + (r - 1) * seg + s, 1 + r * seg + s, 1 + r * seg + (s + 1) % seg, 1 + (r - 1) * seg + (s + 1) % seg)
              for r in range(1, rings) for s in range(seg)]
    water = bpy.data.meshes.new("water")
    water.from_pydata(verts, [], faces)
    water.shade_smooth()
    wet = fl.grey("wet", 0.05, rough=0.04)
    wet.node_tree.nodes["Principled BSDF"].inputs["Specular IOR Level"].default_value = 0.6
    water.materials.append(wet)
    fl.add("water", water, Matrix.Translation((0.42, 0.10, 0.868)))
    # One bulb on a wire.
    bulb_mat = fl.glow("bulb", WARM, 40)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.03, location=(0, 0, 0))
    bulb = bpy.context.object
    bulb.data.materials.append(bulb_mat)
    bulb.visible_shadow = False
    wire = cube("wire", (0.008, 0.008, 0.42), (0, 0, 0), dark)
    light = fl.lamp("bulb", (0, 0, 0), (1.0, 0.72, 0.42), 95, 0.04)
    fl.lamp("bounce", (0.2, -3.0, 1.7), (1.0, 0.76, 0.55), 38, 1.0, shadow=False)
    hang = Vector((0.15, 0.55, 2.70))
    seed = bpy.data.meshes.new("mote")  # a unit square, turned to the camera each frame
    seed.from_pydata([(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0)], [], [(0, 1, 2, 3)])
    seed.materials.append(fl.speck_material("mote", (1.0, 0.74, 0.46)))
    grains = [fl.add("grain", seed) for _ in range(260)]
    for g in grains:
        g.visible_shadow = False  # so near the bulb, a grain's shadow is a dark smudge on the wall
    kit = fl.Kit()
    idit, shai = fl.Actor(kit, *IDIT, seed=1, size=0.955), fl.Actor(kit, *SHAI, seed=2)
    first, second = DIGS[0], DIGS[1]
    # Her nose is a few large faces: the bare bulb makes it throw a hard line down itself. Her head takes the same
    # light from the same place, without the shadow it throws on itself; everything else keeps the bulb's shadows.
    idit.show(0, "idle", (0, 0, 0), 0, 3.2)
    soft = fl.lamp("bulb on her face", (0, 0, 0), (1.0, 0.72, 0.42), 95, 0.12, shadow=False)
    only, rest = bpy.data.collections.new("her head"), bpy.data.collections.new("all but her head")
    only.objects.link(idit.obs["head"])
    rest.objects.link(idit.obs["head"])
    soft.light_linking.receiver_collection = only
    light.light_linking.receiver_collection = rest
    rest.collection_objects[0].light_linking.link_state = "EXCLUDE"

    def step(t):
        k = dig_level(t)
        for v in water.vertices:
            r = math.hypot(v.co.x, v.co.y)
            v.co.z = k * 0.0016 * math.sin(r * 560 - t * 46) * (0.35 + r / 0.05 * 0.65)
        water.update()
        swing = 0.012 * math.sin(t * 2.6) + 0.06 * k * math.sin(t * 5.1)
        tip = hang + Vector((math.sin(swing), 0, -math.cos(swing))) * 0.42
        wire.matrix_world = Matrix.Translation((hang + tip) / 2) @ Matrix.Rotation(-swing, 4, "Y")
        bulb.location = light.location = soft.location = tip - Vector((0, 0, 0.03))
        dip = 1 - 0.35 * k * h01(int(t * 12), 4)
        light.data.energy = 95 * dip
        soft.data.energy = 80 * dip
        fl.set_glow(bulb_mat, 40 * dip)
        p = smooth(0, 7.83, t) * 0.5 + t / 7.83 * 0.5
        eye = Vector((mix(0.55, 0.05, p), mix(-3.3, -2.35, p), mix(1.50, 1.52, p)))
        for i, g in enumerate(grains):
            born = (first[0] if i < 80 else second[0]) + (1.2 if i < 80 else 2.8) * h01(i, 1)
            age = t - born
            z = 2.66 - 0.34 * (0.7 + 0.6 * h01(i, 4)) * max(0.0, age)  # fine dust sinks slowly, all at one speed
            g.location = (mix(-0.9, 1.2, h01(i, 2)) + 0.05 * math.sin(age * 1.3 + i), mix(-0.4, 1.5, h01(i, 3)) + 0.04 * math.sin(age * 1.1 + 2 * i), z)
            far = (g.location - bulb.location).length
            lit = 0.55 * math.exp(-(far / 0.62) ** 2) * smooth(0.0, 0.5, age) * dip
            g.hide_render = age < 0 or lit < 0.004
            g.color = (lit, lit, lit, 1)
            g.rotation_mode = "QUATERNION"
            g.rotation_quaternion = (eye - g.location).to_track_quat("Z", "Y")
            g.scale = (0.0035 + 0.0045 * h01(i, 7),) * 3
        # She is at the board; he is by the table. At the first dig he looks up at her; at the second she turns.
        idit.show(t, "idle", (1.02, 1.35, 0), mix(math.radians(118), math.radians(216), smooth(4.3, 5.3, t)), 3.2)
        shai.show(t, "idle", (-1.12, 0.62, 0), mix(math.radians(-62), math.radians(8), smooth(1.4, 2.4, t)), 3.6)
        eye += Vector((0.004 * k * math.sin(t * 71), 0, 0.004 * k * math.sin(t * 83)))
        fl.aim(cam, eye, (0.0, 1.6, mix(1.10, 1.24, p)))
        cam.data.lens = 30
    return step


# --- outside -------------------------------------------------------------
SHAFT = (12.6, 21.5)
MOON = ((0.5, 0.75, 0.75), (0.55, 0.70, 1.0))


class Outside:
    """The mission's ground, with the villages, the yard and the far hills."""

    def __init__(self, lit=(), hole=None, clear=None):
        self.fog = fl.Fog()
        self.kit = fl.Kit(self.fog)
        self.grid, self.mission, self.houses = fl.place_map(self.kit, MAP, MISSION, clear)
        self.soil = fl.earth("soil", "desert_sand_tile.jpg", "limestone.3", 12, self.fog)
        track = fl.earth("track", "knoll_scree_tile.jpg", "limestone.4", 6, self.fog)
        far, half = 2600, 6.0
        boxes = [(-far, far, -far, far)]
        if hole:
            cx, cy = at(*hole).x, at(*hole).y
            boxes = [(-far, far, cy + half, far), (-far, far, -far, cy - half),
                     (-far, cx - half, cy - half, cy + half), (cx + half, far, cy - half, cy + half)]
        for x0, x1, y0, y1 in boxes:
            me = bpy.data.meshes.new("ground")
            me.from_pydata([(x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0)], [], [(0, 1, 2, 3)])
            me.materials.append(self.soil)
            fl.add("ground", me)
        # Flat sheets that throw no shadow: beside the shell's low flash an edge is a dark line across the ground.
        road = bpy.data.meshes.new("road")
        road.from_pydata([(-1.5, -1.5, 0), (1.5, -1.5, 0), (1.5, 1.5, 0), (-1.5, 1.5, 0)], [], [(0, 1, 2, 3)])
        road.materials.append(track)
        tiles = [(x, y) for y, row in enumerate(self.grid["rows"]) for x, c in enumerate(row) if c == "r"]
        for x, y in tiles + [(-k, 23) for k in range(1, 40)]:  # the road runs on past the map
            fl.add("road", road, Matrix.Translation(at(x + 0.5, y + 0.5, 0.006))).visible_shadow = False
        for i, (centre, obs) in enumerate(self.houses):
            on = i in lit
            if on:
                m = fl.glow(f"window{i}", WARM, 0.0)
                for ob in obs:
                    if ob["role"] == "glass":
                        ob.material_slots[0].link = "OBJECT"
                        ob.material_slots[0].material = m
                pool = fl.lamp(f"pool{i}", at(centre[0] + 0.3, centre[1] + 1.35, 1.8), WARM, 0, 0.3)
                fl.set_glow(m, 5.0)  # the village windows stay lit all night: the lead's choice, 23 Dec
                pool.data.energy = 130

    def hills(self, key="limestone.7"):
        """A low broken line far out: coastal plain, not mountains."""
        mat = fl.flat("hills", palette(key), self.fog)
        c = at(24, 24)
        for ring, (r, top) in enumerate(((700, 13), (1250, 34), (2100, 62))):
            n = 220
            verts, faces = [], []
            for i in range(n):
                a = 6.28319 * i / n
                z = top * (0.45 + 0.28 * math.sin(a * 5 + ring * 2.1) + 0.18 * math.sin(a * 13 + ring) + 0.12 * h01(i, ring))
                verts += [(c.x + r * math.cos(a), c.y + r * math.sin(a), -2), (c.x + r * math.cos(a), c.y + r * math.sin(a), z)]
            for i in range(n):
                j = (i + 1) % n
                faces.append((2 * i, 2 * j, 2 * j + 1, 2 * i + 1))
            me = bpy.data.meshes.new("hills")
            me.from_pydata(verts, [], faces)
            me.materials.append(mat)
            fl.add("hills", me)


def night(moon=0.9):
    fl.sky((0.045, 0.065, 0.115), (0.010, 0.016, 0.036), (0.006, 0.008, 0.013), 1.0)
    return fl.sun("moon", *MOON, moon, angle=2)


def post_lamps(power=1.0):
    return [fl.lamp("post", at(20.0, 20.7, 3.2), WARM, 500 * power, 0.2), fl.lamp("post", at(27.4, 27.1, 3.4), WARM, 320 * power, 0.2)]


class Dust:
    """Soft balls of dust that roll out low from a place at a time, the way falling earth pushes air."""

    def __init__(self, count, colour=(0.33, 0.30, 0.26), seed=0):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=1)
        ball = bpy.context.object.data
        bpy.data.objects.remove(bpy.context.object)
        ball.shade_smooth()
        ball.materials.append(fl.puff_material("dust", colour))
        self.obs, self.seed = [fl.add("puff", ball) for _ in range(count)], seed

    def show(self, t, where, born, size=1.0, reach=1.0, rise=0.75, alpha=0.26, spread=0.85, fade=9.0):
        for i, p in enumerate(self.obs):
            r = lambda k: h01(i, k, self.seed)  # noqa: E731
            age = t - born - spread * r(1) ** 1.6
            p.hide_render = age <= 0
            if age <= 0:
                continue
            a = 6.28319 * r(2)
            go = size * 0.6 + reach * (1.2 + 3.0 * r(3)) * (1 - math.exp(-1.1 * age)) / 1.1
            up = (0.05 + rise * r(5) ** 2) * (1 - math.exp(-0.9 * age)) * size
            p.location = Vector(where) + Vector((math.cos(a) * go, math.sin(a) * go, 0.05 + up))
            s = size * (0.25 + (1 - math.exp(-0.9 * age)) * (0.6 + 0.7 * r(6)))
            p.scale = (s, s, s * 0.62)
            p.color = (1, 1, 1, alpha * smooth(0, 0.25, age) * (1 - smooth(fade * 0.4, fade, age)))


class Muzzle:
    """A rifle's flash: two frames of light, in bursts."""


    def __init__(self, seed, power=60, size=0.09):
        self.m = fl.glow("flash", (1.0, 0.72, 0.36), 45)
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=size)
        self.ob = bpy.context.object
        self.ob.data.shade_smooth()
        self.ob.data.materials.append(self.m)
        self.ob.visible_shadow = False
        self.li, self.seed, self.power = fl.lamp("flash", (0, 0, 0), (1.0, 0.72, 0.40), 0, 0.05), seed, power

    def fires(self, t):
        """Bursts of three or four rounds, about nine a second, then a pause."""
        slot = int(t / 0.65)
        return h01(slot, self.seed, 3) < 0.62 and (t % 0.65) < 0.44 and (t * 9 + h01(self.seed, 8)) % 1.0 < 0.40

    def show(self, t, pos, turn, on=True):
        lit = on and self.fires(t)
        self.ob.hide_render = not lit
        self.li.data.energy = self.power if lit else 0
        self.ob.location = self.li.location = pos
        self.ob.rotation_euler = (h01(int(t * 24), self.seed) * 6, 0, turn)
        self.ob.scale = (2.4, 0.8, 0.8)


def without_heaps(me):
    """Leave of the crew's wooden parts only what is thin: the handle, not the heaps."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    left, drop = set(bm.verts), []
    while left:
        part, todo = set(), [left.pop()]
        while todo:
            v = todo.pop()
            part.add(v)
            for e in v.link_edges:
                w = e.other_vert(v)
                if w in left:
                    left.discard(w)
                    todo.append(w)
        side = sorted(max(v.co[i] for v in part) - min(v.co[i] for v in part) for i in range(3))
        if side[1] > 0.20:
            drop += part
    bmesh.ops.delete(bm, geom=drop, context="VERTS")
    bm.to_mesh(me)
    bm.free()


def heap(wide, high, mat, seed):
    """Loose earth thrown down: a low cone with a ragged foot, lumps and clods."""
    rings, seg = 40, 96
    verts, faces = [(0, 0, high)], []
    for r in range(1, rings + 1):
        for s in range(seg):
            a, q = 6.28319 * s / seg, r / rings
            foot = wide * (1 + 0.45 * (fl.vnoise(math.cos(a) * 1.4 + 4, math.sin(a) * 1.4 + 4, 0, seed) - 0.5))
            x, y = foot * q * math.cos(a), foot * q * math.sin(a)
            z = high * (1 - q) ** 1.15 * (1.0 - 0.12 * math.exp(-q * 14))
            z += (0.10 * (fl.vnoise(x * 9, y * 9, 1, seed) - 0.5) + 0.05 * (fl.vnoise(x * 26, y * 26, 2, seed) - 0.5)) * min(1, 3 * (1 - q))
            verts.append((x, y, z + 0.03 - 0.05 * q))
    faces += [(0, 1 + s, 1 + (s + 1) % seg) for s in range(seg)]
    faces += [(1 + (r - 1) * seg + s, 1 + r * seg + s, 1 + r * seg + (s + 1) % seg, 1 + (r - 1) * seg + (s + 1) % seg)
              for r in range(1, rings) for s in range(seg)]
    me = bpy.data.meshes.new("heap")
    me.from_pydata(verts, [], faces)
    me.shade_smooth()
    me.materials.append(mat)
    return me


def shot_tunnel(sc, cam):
    """Under the ground, before any of it: a man digging by a lamp, and two more waiting behind him with rifles."""
    fl.sky((0, 0, 0), (0, 0, 0), (0, 0, 0), 0.0)
    wall = fl.earth("clay", "knoll_scree_tile.jpg", "dust.5", 2.2, bump=0.8)
    n, m = 110, 40
    verts, faces = [], []
    for i in range(n):
        x = -3.5 + 13.0 * i / (n - 1)
        for j in range(m):
            a = 6.28319 * j / m
            w = 1 + 0.30 * (fl.vnoise(x * 1.7, math.cos(a) * 1.6 + 5, math.sin(a) * 1.6 + 5, 1) - 0.5) + 0.16 * (fl.vnoise(x * 5, math.cos(a) * 5 + 9, math.sin(a) * 5 + 9, 2) - 0.5)
            y, z = 0.98 * w * math.cos(a), 1.02 + 1.10 * w * math.sin(a)
            verts.append((x, y, max(z, 0.02 * fl.vnoise(x * 4, y * 4, 0, 3))))
    faces = [(i * m + j, i * m + (j + 1) % m, (i + 1) * m + (j + 1) % m, (i + 1) * m + j) for i in range(n - 1) for j in range(m)]
    verts.append((9.5, 0, 1.0))
    faces += [((n - 1) * m + j, (n - 1) * m + (j + 1) % m, len(verts) - 1) for j in range(m)]
    me = bpy.data.meshes.new("tunnel")
    me.from_pydata(verts, [], faces)
    me.materials.append(wall)
    fl.add("tunnel", me)
    wood = fl.flat("prop", palette("dust.5"))
    for x in (0.4, 2.7, 5.0):
        for y in (-0.80, 0.80):
            cube("post", (0.10, 0.10, 1.95), (x, y, 0.95), wood, 0.01)
        cube("beam", (0.12, 1.75, 0.12), (x, 0, 1.92), wood, 0.01)
    kit = fl.Kit()
    lamp_mat = fl.glow("lantern", WARM, 30)
    cube("lantern", (0.09, 0.09, 0.15), (5.0, 0.55, 1.60), lamp_mat, 0.01).visible_shadow = False
    key = fl.lamp("lantern", (4.86, 0.50, 1.58), (1.0, 0.66, 0.34), 130, 0.05)
    fl.lamp("near", (0.6, 0.35, 1.75), (1.0, 0.74, 0.48), 26, 0.25)
    fl.lamp("fill", (-1.6, -0.3, 1.5), (0.60, 0.70, 0.95), 12, 0.5, shadow=False)
    digger = fl.Actor(kit, "digger_crew", seed=5)
    men = [fl.Actor(kit, "sarim_rifles", "sar0", 6), fl.Actor(kit, "sarim_rifles", "sar1", 7)]
    # The game's crew brings a heap of a few large faces with it. Here it is loose earth, in the same places.
    done = set()
    for pose in kit.load("digger_crew", None, "idle", 20):
        for role, me, _ in pose:
            if role == "wood" and me.as_pointer() not in done:
                done.add(me.as_pointer())
                without_heaps(me)
    for x, y, wide, high, k in ((6.18, 0.10, 0.52, 0.34, 3), (5.78, -0.22, 0.30, 0.17, 8), (6.45, 0.62, 0.40, 0.24, 5)):
        fl.add("heap", heap(wide, high, wall, k), Matrix.Translation((x, y, 0.0)))
    dust = Dust(14, (0.40, 0.32, 0.24), 4)

    def step(t):
        key.data.energy = 130 * (0.94 + 0.06 * math.sin(t * 9) * h01(int(t * 8), 2))
        digger.show(t, "idle", (6.6, 0.05, 0), math.radians(168), 1.33)
        men[0].show(t, "kneel", (3.55, 0.52, 0), math.radians(200), 3.0)
        men[1].show(t, "move", (mix(8.9, 8.9 - 5.2 * 1.2, t / 5.22), -0.40, 0), math.pi, 1.54)
        dust.show(t + 3, (6.3, 0, 0.3), 0, 0.5, 0.25, 0.6, 0.07, 3.0)
        fl.aim(cam, (mix(-0.9, 0.35, t / 5.22), -0.12, 1.28), (6.0, 0.05, 0.92))
        cam.data.lens = 30
    return step


NEAR_VILLAGE = [0, 1, 4, 5]  # the houses round tile (8, 8), in map order
# Where the shafts come up round the post (tiles), and when, in seconds of shot 3.
PITS = [((12.6, 21.5), 0.9), ((21.5, 33.0), 1.6), ((14.6, 27.5), 2.2), ((34.8, 20.5), 2.75), ((27.5, 33.6), 3.2)]


def shot_opens(sc, cam):
    out = Outside(lit=(0, 2, 3, 5, 6, 7, 8, 9, 10, 11))
    out.hills()
    night(0.55)
    out.fog.set(0.0014, 30, (0.014, 0.021, 0.040))
    post_lamps(1.6)
    black, turned = fl.glow("pit", (0, 0, 0), 0), fl.earth("turned", "knoll_scree_tile.jpg", "dust.6", 3, out.fog, 0.8)
    pits = []
    for k, (where, born) in enumerate(PITS):
        c = at(*where)
        ring = [1 + 0.16 * math.sin(3 * a + k) + 0.10 * math.sin(7 * a + 2 * k) for a in (6.28319 * i / 48 for i in range(48))]
        me = bpy.data.meshes.new("pit")
        me.from_pydata([(0, 0, 0)] + [(1.9 * r * math.cos(6.28319 * i / 48), 1.9 * r * math.sin(6.28319 * i / 48), 0) for i, r in enumerate(ring)],
                       [], [(0, 1 + i, 1 + (i + 1) % 48) for i in range(48)])
        me.materials.append(black)
        rim = bpy.data.meshes.new("rim")
        rv = [((1.9 + d) * r * math.cos(6.28319 * i / 48), (1.9 + d) * r * math.sin(6.28319 * i / 48), z * (0.6 + 0.8 * h01(i, k, 5)))
              for d, z in ((0, 0.05), (0.35, 0.34), (1.3, 0.0)) for i, r in enumerate(ring)]
        rim.from_pydata(rv, [], [(q * 48 + i, q * 48 + (i + 1) % 48, (q + 1) * 48 + (i + 1) % 48, (q + 1) * 48 + i) for q in (0, 1) for i in range(48)])
        rim.materials.append(turned)
        men = [fl.Actor(out.kit, "sarim_rifles", f"sar{i % 3}", 10 * k + i) for i in range(4)]
        glowing = fl.lamp("pit", c + Vector((0, 0, 0.8)), WARM, 0, 0.3)
        pits.append((c, born, fl.add("pit", me, Matrix.Translation(c + Vector((0, 0, 0.04)))), fl.add("rim", rim, Matrix.Translation(c)),
                     Dust(26, (0.34, 0.33, 0.33), 20 + k), men, glowing))
    yard = at(24, 23.5)

    def step(t):
        for c, born, pit, rim, dust, men, glowing in pits:
            g = smooth(born, born + 0.28, t)
            pit.hide_render = rim.hide_render = g <= 0
            pit.scale, rim.scale = (max(g, 0.01),) * 3, (max(g, 0.01),) * 3
            glowing.data.energy = 160 * smooth(born + 0.2, born + 0.8, t)
            dust.show(t, c, born, 1.0, 1.0, 1.4, 0.20, 0.6)
            to = (yard - c).normalized()
            for i, m in enumerate(men):
                age = t - born - 0.55 - 0.34 * i
                if age <= 0:
                    m.hide()
                    continue
                side = Vector((-to.y, to.x, 0)) * (i % 2 - 0.5) * 2.2
                m.show(t, "move", c + to * (1.5 + age * m.speed()) + side, math.atan2(to.y, to.x))
        p = t / 5.22
        fl.aim(cam, at(mix(40.0, 36.5, p), mix(46.5, 44.0, p), mix(40, 33, p)), at(mix(22.6, 21.2, p), mix(23.6, 24.0, p), 0))
        cam.data.lens = 38
    return step


def broken_ground(out, where, half=6.0, radius=1.55):
    """A patch of the mission's ground with a hole in it, its near side a ramp a man can run up."""
    c = at(*where)
    n = 130
    verts = []
    for j in range(n + 1):
        for i in range(n + 1):
            x, y = -half + 2 * half * i / n, -half + 2 * half * j / n
            r, a = math.hypot(x, y), math.atan2(y, x)
            edge = radius * (1 + 0.13 * math.sin(3 * a + 0.7) + 0.08 * math.sin(7 * a + 2) + 0.05 * math.sin(17 * a))
            rim = smooth(half - 0.2, half - 1.5, max(abs(x), abs(y)))
            z = rim * (0.20 * math.exp(-((r - edge - 0.35) / 0.45) ** 2) * (0.5 + fl.vnoise(x * 3, y * 3, 0, 8)) + (h01(i, j, 11) - 0.5) * 0.05 * math.exp(-(r / 3.4) ** 2))
            z -= 2.6 * (1 - smooth(edge - 0.18, edge + 0.05, r))
            verts.append((c.x + x, c.y + y, z))
    faces = [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i) for j in range(n) for i in range(n)]
    me = bpy.data.meshes.new("patch")
    me.from_pydata(verts, [], faces)
    me.materials.append(out.soil)
    fl.add("patch", me)
    return c


def shot_shaft(sc, cam):
    """At ground level: men with rifles come up out of the shaft and run for the post, past the lens."""
    out = Outside(lit=NEAR_VILLAGE, hole=SHAFT, clear=(2, 5, 19, 26))
    out.hills()
    night(1.3)
    out.fog.set(0.0030, 10, (0.020, 0.028, 0.050))
    c = broken_ground(out, SHAFT)
    fl.lamp("under", c + Vector((-0.5, 0.4, -0.9)), WARM, 420, 0.25)
    fl.lamp("behind", c + Vector((-4.5, 3.2, 2.6)), (1.0, 0.74, 0.46), 520, 0.3)
    fl.lamp("post", at(17.6, 24.6, 4.2), (1.0, 0.80, 0.58), 900, 0.2)
    dust = Dust(46, (0.36, 0.33, 0.30), 31)
    men = [(fl.Actor(out.kit, "sarim_rifles", f"sar{i % 3}", 40 + i), 0.05 + 0.72 * i, (-0.5, 0.5, 0.0, -0.8, 0.65, -0.2)[i]) for i in range(6)]
    ways = [heading(1, d) for d in (1.05, 0.12, 0.98, 0.02, 0.22, 1.12)]

    def step(t):
        dust.show(t + 2.2, c, 0, 0.9, 0.55, 1.6, 0.11, 2.6, 14)
        for (m, born, side), way in zip(men, ways):
            run = (t - born) * m.speed() * 0.92
            if run <= 0:
                m.hide()
                continue
            d = Vector((math.cos(way), math.sin(way), 0))
            z = mix(-2.0, 0.0, smooth(0.0, 1.0, run / 2.6))  # up the ramp
            m.show(t, "move", c + d * (run - 1.5) + Vector((-d.y, d.x, 0)) * side * 0.8 + Vector((0, 0, z)), way)
        eye = at(16.6, 23.95, 0.95) + Vector((0.012 * math.sin(t * 9.1), 0, 0.016 * math.sin(t * 11.7)))
        fl.aim(cam, eye, c + Vector((0.2, 0.2, 1.05)))
        cam.data.lens = 30
    return step


def helmet(mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=40, ring_count=20, radius=0.145)
    ob = bpy.context.object
    me = ob.data
    for v in me.vertices:
        if v.co.z < -0.02:
            v.co.z = -0.02 + (v.co.z + 0.02) * 0.10
            v.co.x *= 1.10
            v.co.y *= 1.07
        v.co.x *= 1.14
    me.materials.append(mat)
    me.shade_smooth()
    return ob


def shot_gate(sc, cam):
    """The west gate, from inside. The major stands in it. A round lands. The others are still firing; he is not there."""
    out = Outside(lit=NEAR_VILLAGE, clear=(8, 14, 24, 30))
    out.hills()
    night(1.5)
    out.fog.set(0.0035, 9, (0.022, 0.030, 0.052))
    fl.lamp("yard", at(21.2, 25.2, 4.5), (1.0, 0.80, 0.56), 1300, 0.25)
    for y in (20.62, 23.38):
        fl.sandbags(f"bags{y}", at(17.75, y), math.pi / 2, 2.4, 0.93, out.fog, int(y))
    west = heading(-1, 0)
    men = [(fl.Actor(out.kit, "inf_squad", "f0", 51), "kneel", at(18.05, 20.75), west + 0.10, 0.72),
           (fl.Actor(out.kit, "inf_squad", "f2", 52), "kneel", at(18.05, 23.05), west - 0.08, 0.72),
           (fl.Actor(out.kit, "at_team", "at_spot", 53), "kneel", at(18.75, 23.75), west - 0.16, 0.72)]
    major = fl.Actor(out.kit, "officer_infantry", "sig", 54)
    ours = [Muzzle(60 + i, 90) for i in range(3)]
    theirs = [Muzzle(70 + i, 260, 0.16) for i in range(5)]
    spots = [at(6.5, 19.0, 1.2), at(8.4, 22.6, 1.1), at(5.2, 24.8, 1.3), at(9.6, 20.6, 1.2), at(7.4, 27.0, 1.2)]
    runners = [fl.Actor(out.kit, "sarim_rifles", f"sar{i}", 80 + i) for i in range(3)]
    burst, burst_mat = fl.lamp("burst", at(16.3, 21.7, 1.0), (1.0, 0.78, 0.48), 0, 0.5), fl.glow("burst", (1.0, 0.70, 0.36), 0)
    dust = Dust(80, (0.40, 0.35, 0.30), 90)
    lid = helmet(fl.flat("helmet", palette("olive.2"), out.fog))
    lid_light = fl.lamp("lid", at(18.6, 22.6, 1.6), (0.70, 0.80, 1.0), 0, 0.2)

    def step(t):
        gone = t >= SHELL
        for i, (m, clip, pos, turn, high) in enumerate(men):
            m.show(t, clip, pos, turn, 2.33)
            f = Vector((math.cos(turn), math.sin(turn), 0))
            ours[i].show(t, pos + f * 0.95 + Vector((0, 0, high)), turn, on=t < SHELL or t > SHELL + 1.4)
        if gone:
            major.hide()
        else:
            # He runs up from the yard into the open gate, stops, and turns from one man to the other.
            a, b, by = at(19.3, 22.45), at(17.35, 21.75), 1.25
            left = max(0.0, by - t) * major.speed()
            way = (b - a).normalized()
            if left > 0:
                major.show(t, "move", b - way * left, math.atan2(way.y, way.x))
            else:
                major.show(t, "idle", b, mix(math.atan2(way.y, way.x), west + 0.75, smooth(by, by + 0.35, t)) - 1.0 * smooth(1.9, 2.3, t), 2.4)
        for i, (m, where) in enumerate(zip(theirs, spots)):
            m.show(t + 0.3 * i, where, 0, on=t < 4.3)
        for i, r in enumerate(runners):
            r.show(t, "move", at(5.0 + i * 1.7 + t * 0.85, 20.2 + i * 1.6), heading(1, 0.1))
        k = max(0.0, 1 - (t - SHELL) / 0.30) if gone else 0.0
        burst.data.energy = 11000 * k * k
        dust.show(t, at(16.6, 21.7), SHELL, 1.25, 1.35, 2.6, 0.30, 0.35, 12)
        fly = min(1.0, max(0.0, (t - SHELL) / 0.62))
        lid.hide_render = not gone
        roll = (1 - fly) * 7
        lid.matrix_world = (Matrix.Translation(at(mix(17.4, 18.92, fly), mix(21.8, 22.62, fly), 0.07 + 1.5 * fly * (1 - fly) * 1.7))
                            @ Matrix.Rotation(0.5 + roll, 4, "Z") @ Matrix.Rotation(-0.55 + roll * 1.3, 4, "X"))
        lid_light.data.energy = 26 * smooth(SHELL + 0.8, SHELL + 1.8, t)
        shake = 0.05 * math.exp(-3.2 * (t - SHELL)) if gone else 0.004
        q = smooth(SHELL + 0.7, 5.0, t)
        eye = at(mix(20.15, 19.85, q), mix(23.0, 22.95, q), mix(1.55, 0.72, q)) + Vector((0, shake * math.sin(t * 61), shake * math.sin(t * 47)))
        fl.aim(cam, eye, at(mix(16.9, 18.3, q), mix(21.75, 22.5, q), mix(1.02, 0.42, q)))
        cam.data.lens = 28
    return step


def shot_lane(sc, cam):
    """A mother and a child run down the lane towards the post, with men behind them."""
    out = Outside(lit=NEAR_VILLAGE, clear=(6, 7, 22, 22))
    out.hills()
    night(1.5)
    out.fog.set(0.0040, 9, (0.024, 0.030, 0.050))
    glow_home = fl.lamp("fire", at(8.2, 10.9, 2.6), (1.0, 0.50, 0.20), 2600, 0.8)
    way = Vector((0.52, 0.855, 0)).normalized()  # in tiles, from the houses down to the west gate
    turn = heading(way.x, way.y)
    side = Vector((-way.y, way.x, 0))
    mother, child = fl.Actor(out.kit, "civilians/civilian_woman", seed=3), fl.Actor(out.kit, "civilians/civilian_child", seed=9)
    more = [(fl.Actor(out.kit, "civilians/office_worker", seed=11), 1.75, -0.95), (fl.Actor(out.kit, "civilians/civilian_woman", seed=12), 2.75, 1.05)]
    chasers = [fl.Actor(out.kit, "sarim_rifles", f"sar{i}", 100 + i) for i in range(3)]
    shots = [Muzzle(110 + i, 160, 0.12) for i in range(2)]
    rim = fl.lamp("rim", (0, 0, 3), (1.0, 0.66, 0.36), 150, 0.5, shadow=False)
    front = fl.lamp("front", (0, 0, 3), (0.62, 0.74, 1.0), 34, 0.8, shadow=False)
    dust = Dust(24, (0.36, 0.32, 0.28), 33)

    def step(t):
        v = mother.speed() / 3 * 0.98  # tiles a second
        lead = Vector((10.0, 13.4, 0)) + way * v * t

        def spot(back, off, z=0.0):
            q = lead - way * back + side * off
            return at(q.x, q.y, z)
        mother.show(t, "move", spot(0, 0.10), turn)
        child.show(t, "move", spot(0.06, -0.16), turn)
        for m, back, off in more:
            m.show(t, "move", spot(back, off), turn, 0.633)
        for i, m in enumerate(chasers):
            m.show(t, "move", spot(5.0 + 0.9 * i - 0.06 * t, (2.7, 3.5, 4.3)[i]), turn)
        for i, m in enumerate(shots):
            m.show(t, spot(4.7 + 0.9 * i - 0.06 * t, (2.7, 3.5)[i], 1.35), turn)
        glow_home.data.energy = 2600 * (0.8 + 0.2 * fl.vnoise(t * 7, 0, 0))
        rim.location, front.location = spot(1.0, 0.9, 2.6), spot(-1.5, -0.8, 2.0)
        dust.show(t + 2, spot(3.6, 0), 0, 0.8, 0.5, 0.8, 0.06, 3, 20)
        bob = Vector((0.02 * math.sin(t * 9.9), 0, 0.022 * math.sin(t * 19.8)))
        fl.aim(cam, spot(-2.15, -0.85, 1.25) + bob, spot(0.9, 0.42, 1.02))
        cam.data.lens = 32
    return step


def shot_wall(sc, cam):
    """First light on two faces. Idit at the wall with the count; Shai, who has the yard now."""
    out = Outside(clear=(8, 14, 24, 30))
    out.hills()
    # The warm band that stands all round the horizon at first light, here behind the two of them.
    bg, _ = fl.sky((0.24, 0.25, 0.31), (0.06, 0.09, 0.16), (0.05, 0.045, 0.045), 0.9, band=(1.05, 0.44, 0.17), band_toward=(1, 0), band_height=0.115)
    glow_sun = fl.sun("dawn", (-0.95, -0.30, 0.16), (1.0, 0.62, 0.36), 1.0, angle=16)
    # The glow round the sun is wide: without it a wall that cannot see the band goes blue-green in the shade.
    glow_round = fl.sun("glow", (-0.90, -0.10, 0.45), (1.0, 0.70, 0.50), 0.4, shadow=False)
    out.fog.set(0.0045, 5, (0.22, 0.20, 0.21))
    fl.sandbags("bags", at(16.6, 22.0), math.pi / 2, 6.4, 1.09, out.fog, 5)
    cube("step", (1.3, 6.0, 0.30), at(17.15, 22.0, 0.15), out.soil)
    idit, shai = fl.Actor(out.kit, *IDIT, seed=1, size=0.955), fl.Actor(out.kit, *SHAI, seed=2)
    west = heading(-1, 0)
    guards = [(fl.Actor(out.kit, "inf_squad", "f0", 21), at(18.6, 19.6), west + 0.5), (fl.Actor(out.kit, "inf_squad", "f2", 22), at(19.6, 24.6), west - 0.4)]
    dust = Dust(20, (0.42, 0.38, 0.35), 41)

    def step(t):
        p = t / 7.83
        bg.inputs["Strength"].default_value = mix(0.75, 1.15, p)
        glow_sun.data.energy = mix(0.55, 1.35, p)
        glow_round.data.energy = mix(0.28, 0.62, p)
        idit.show(t, "idle", at(17.05, 22.28, 0.30), mix(west - 0.25, west + 0.55, smooth(4.6, 5.8, t)), 3.4)
        shai.show(t, "idle", at(17.05, 21.70, 0.30), mix(west + 0.12, west - 2.5, smooth(6.0, 7.3, t)), 3.8)
        for g, pos, turn in guards:
            g.show(t, "idle", pos, turn, 3.1)
        dust.show(t + 6, at(19.5, 21.5), 0, 1.6, 0.8, 1.2, 0.05, 5, 40)
        fl.aim(cam, at(mix(15.15, 15.42, p), mix(22.45, 22.25, p), 1.62), at(17.05, 21.98, mix(1.36, 1.44, p)))
        cam.data.lens = 36
    return step


def shot_yard(sc, cam):
    """Everyone still inside runs to the place the mission gives them. The last frame is the first frame of play."""
    out = Outside()
    # The game's own dawn (time-of-day.ts), with this mission's fill 0.9 and shadow 0.7.
    water, bounce, key = palette("water.0"), palette("dust.4"), palette("limestone.1")
    fl.sky(water, water, bounce, 0.75 * 0.9 / math.pi)
    x, z = -0.406, 0.406
    phi = math.radians(-35)
    rx, rz = x * math.cos(phi) + z * math.sin(phi), -x * math.sin(phi) + z * math.cos(phi)
    k = math.hypot(rx, rz)
    el = math.radians(22)
    toward = (rx / k * math.cos(el), -rz / k * math.cos(el), math.sin(el))
    fl.sun("sun", toward, key, 2.0 * 0.7)
    fl.sun("sun_in_shadow", toward, key, 2.0 * 0.3, shadow=False)
    # Where each comes from (tiles), and the second it arrives. Orders are the mission file's.
    start_from = [((18.6, 21.4), 3.4), ((22.0, 20.2), 3.9), ((20.4, 23.2), 4.2), ((23.6, 25.4), 4.4), ((20.0, 20.6), 3.2), ((24.4, 25.0), 3.6),
                  ((17.2, 23.2), 5.0), ((22.8, 20.4), 4.4), ((21.2, 20.0), 3.0)]
    troops = []
    for i, u in enumerate(out.mission["starting_force"]):
        end = Vector((u["at"][0] + 0.5, u["at"][1] + 0.5, 0))
        a, by = start_from[i % len(start_from)]
        a = Vector((*a, 0))
        if u["unit"] in GROUND:
            troops.append((u["unit"], fl.Actor(out.kit, u["unit"], seed=i), a, end, by))
        else:
            troops.append((u["unit"], out.kit.place("vehicles/" + u["unit"], (0, 0, 0)), a, end, by))
    rest = {id(o): o.matrix_world.copy() for name, who, *_ in troops if name not in GROUND for o in who}
    # The game's camera: flat, 30 degrees down, from the south-east corner. `camera.ts`.
    d = Vector((math.cos(math.radians(30)) / math.sqrt(2), -math.cos(math.radians(30)) / math.sqrt(2), 0.5))
    game_width = 1280 / (64 / math.sqrt(2)) * fl.TILE  # metres across a 1280 px window at zoom 1

    def step(t):
        for name, who, a, end, by in troops:
            way = end - a
            face = heading(way.x, way.y)
            if name in GROUND:
                left = max(0.0, by - t) * who.speed() / 3  # tiles still to run
                if left > 0:
                    pos = end - way.normalized() * min(left, way.length)
                    who.show(t, "move" if left < way.length else "idle", at(pos.x, pos.y), face)
                else:
                    who.show(t, "idle", at(end.x, end.y), face * (1 - smooth(by, by + 0.7, t)), 2.33)
            else:
                pos = a.lerp(end, smooth(0.4, by, t))
                m = Matrix.Translation(at(pos.x, pos.y)) @ Matrix.Rotation(face * (1 - smooth(by - 1.4, by, t)), 4, "Z")
                for o in who:
                    o.matrix_world = m @ rest[id(o)]
        p = smooth(1.2, 7.6, t)
        aim_at = at(20.6, 23.4, 1.0).lerp(at(*(v for v in out.mission["map"]["player_start"])), p)
        cam.data.type = "ORTHO"
        cam.data.ortho_scale = 17.0 * (game_width / 17.0) ** p
        fl.aim(cam, aim_at + d * 200, aim_at)
    return step


GROUND = {"inf_squad", "at_team", "inf_medic_squad"}
BUILD = {1: shot_tunnel, 2: shot_room, 3: shot_opens, 4: shot_shaft, 5: shot_gate, 6: shot_lane, 7: shot_wall, 8: shot_yard}


def frames_of(s, fps):
    first = round(SHOTS[s][0] * fps) + 1
    return first, round((SHOTS[s][0] + SHOTS[s][1]) * fps) + 1 - first


def main():
    args = dict(a.lstrip("-").split("=", 1) if "=" in a else (a.lstrip("-"), "") for a in sys.argv[sys.argv.index("--") + 1:]) if "--" in sys.argv else {}
    cfg = FINAL if "final" in args else PREVIEW
    out = args.get("out", os.path.join(fl.REPO, "art", "film-renders", "first_light", "final" if "final" in args else "preview2"))
    shots = [int(s) for s in args["shots"].split(",")] if "shots" in args else sorted(SHOTS)
    at_times = [float(v) for v in args["at"].split(",")] if "at" in args else None  # seconds into each shot: stills
    for s in shots:
        first, count = frames_of(s, cfg["fps"])
        only = {first + min(count - 1, round(v * cfg["fps"])) for v in at_times} if at_times else None
        want = [n for n in range(first, first + count) if only is None or n in only]
        if all(os.path.exists(os.path.join(out, f"{n:04d}.exr")) for n in want):
            continue
        sc, cam = fl.fresh_scene(cfg)
        step = BUILD[s](sc, cam)
        fl.render_frames(sc, out, first, count, cfg["fps"], step, only)
        print(f"FILM shot {s}, {NAMES[s - 1]}: frames {first} to {first + count - 1}")


if __name__ == "__main__":
    main()
