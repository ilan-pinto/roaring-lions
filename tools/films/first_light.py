"""First Light, the pilot film: 24 seconds in five shots (docs/cinematics/blender-films-plan.md, section 2).

    blender -b --factory-startup --python tools/films/first_light.py -- [--shots=1,2] [--frames=1,40] [--out=DIR]

Grey-block preview: the game's own models in plain grey; only lamps, windows and the sky are tinted.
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

# The numbers the lead approved on 23 Dec 2026 for the preview. The final's wait for his yes.
PREVIEW = {"engine": "BLENDER_EEVEE", "size": (640, 360), "fps": 12, "samples": 16}
SHOTS = {1: (0, 6), 2: (6, 4), 3: (10, 4), 4: (14, 4), 5: (18, 6)}  # start second, length

# When the digging is heard, in seconds of shot 1. first_light_sound.py reads this table too.
SCRAPES = [(0.7, 1.9, 0.55), (3.7, 5.7, 1.0)]

WARM = (1.0, 0.62, 0.28)
MAP, MISSION = "marj_perimeter", "beit_sahwan_breach"


def scrape_level(t):
    return max((g * smooth(a, a + 0.15, t) * (1 - smooth(b - 0.2, b + 0.25, t)) for a, b, g in SCRAPES), default=0)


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


# --- shot 1: the room ----------------------------------------------------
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
    wall, dark, pale = fl.grey("block", 0.36), fl.grey("wood", 0.16), fl.grey("paper", 0.62)
    tin = fl.grey("tin", 0.42, rough=0.45)
    cube("floor", (6, 7, 0.1), (0, 0, -0.05), fl.grey("floor", 0.22))
    cube("ceiling", (6, 7, 0.1), (0, 0, 2.75), wall)
    joint = fl.grey("joint", 0.22)
    cube("back", (6, 0.1, 2.8), (0, 2.68, 1.35), joint)
    for side in (-1, 1):
        cube("side", (0.1, 7, 2.8), (side * 2.55, 0, 1.35), wall)
    # Bare block courses on the back wall, each block a hair out of line.
    for r in range(14):
        for c in range(-7, 8):
            x = c * 0.4 + (0.2 if r % 2 else 0)
            if abs(x) > 2.7:
                continue
            cube("block", (0.388, 0.06, 0.188), (x, 2.61 - 0.012 * h01(r, c, 9), 0.1 + r * 0.2), wall, 0.008)
    # The board: a wood frame, the map, and above it the empty line the number will be written on.
    cube("frame", (2.0, 0.05, 1.86), (0, 2.53, 1.50), dark, 0.01)
    board = fl.grey("slate", 0.045)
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
    chalk = fl.grey("chalk", 0.75)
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
    bulb_mat = fl.glow("bulb", WARM, 60)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.035, location=(0, 0, 0))
    bulb = bpy.context.object
    bulb.data.materials.append(bulb_mat)
    bulb.visible_shadow = False
    wire = cube("wire", (0.008, 0.008, 0.62), (0, 0, 0), dark)
    light = fl.lamp("bulb", (0, 0, 0), WARM, 46, 0.03)
    fl.lamp("bounce", (0, -1.4, 0.4), (1.0, 0.7, 0.45), 3.0, 0.8, shadow=False)
    hang = Vector((0.35, 1.05, 2.70))
    dust = fl.glow("dust", (0.9, 0.62, 0.36), 0.35)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.0045)
    seed = bpy.context.object.data
    bpy.data.objects.remove(bpy.context.object)
    seed.materials.append(dust)
    grains = [fl.add("grain", seed) for _ in range(150)]
    for g in grains:
        g.visible_shadow = False  # so near the bulb, a grain's shadow is a dark smudge on the wall

    def step(t):
        k = scrape_level(t)
        for i, v in enumerate(water.vertices):
            r = math.hypot(v.co.x, v.co.y)
            v.co.z = k * 0.0016 * math.sin(r * 560 - t * 46) * (0.35 + r / 0.05 * 0.65)
        water.update()
        swing = 0.010 * math.sin(t * 2.6) + 0.05 * k * math.sin(t * 5.1)
        tip = hang + Vector((math.sin(swing), 0, -math.cos(swing))) * 0.62
        wire.matrix_world = Matrix.Translation((hang + tip) / 2) @ Matrix.Rotation(-swing, 4, "Y")
        bulb.location = light.location = tip - Vector((0, 0, 0.03))
        dip = 1 - 0.30 * k * (0.5 + 0.5 * math.sin(t * 31)) * h01(int(t * 12), 4)
        light.data.energy = 46 * dip
        fl.set_glow(bulb_mat, 60 * dip)
        for i, g in enumerate(grains):
            a, b, _ = SCRAPES[0] if i < 40 else SCRAPES[1]
            born = mix(a + 0.1, b, h01(i, 1))
            age = t - born
            fall = 0.5 * 2.2 * age * age if age < 0.35 else 0.135 + 0.77 * (age - 0.35)
            z = 2.66 - fall
            g.hide_render = age < 0 or z < 0.0
            g.location = (mix(-1.3, 1.5, h01(i, 2)) + 0.02 * math.sin(age * 5 + i), mix(0.9, 2.42, h01(i, 3)), z)
            g.scale = (0.5 + h01(i, 7),) * 3
        p = smooth(0, 6, t) * 0.55 + t / 6 * 0.45
        eye = Vector((0.40, mix(-1.45, -0.95, p), mix(1.44, 1.47, p)))
        shake = 0.0025 * k
        eye += Vector((shake * math.sin(t * 71), 0, shake * math.sin(t * 83)))
        fl.aim(cam, eye, (mix(0.20, 0.06, p), 2.5, mix(0.62, 1.50, smooth(0.8, 4.2, t))))  # the mug first, clear of the caption, then up to the empty line
        cam.data.lens = 27
    return step


# --- shots 2 to 5: outside -----------------------------------------------
SHAFT = (12.6, 21.5)


class Outside:
    """The mission's ground, with the villages, the yard and the far hills."""

    def __init__(self, lit=(), hole=False, soil=0.24, stone=0.30, clear=None):
        self.fog = fl.Fog()
        soil_value = soil
        stone = fl.grey("stone", stone, self.fog)
        glass = fl.grey("glass", 0.05, self.fog, 0.3)
        self.kit = fl.Kit(stone, glass)
        self.grid, self.mission, self.houses = fl.place_map(self.kit, MAP, MISSION, clear)
        soil = self.soil = fl.grey("soil", soil, self.fog)
        cx, cy = at(*SHAFT).x, at(*SHAFT).y
        far, half = 2600, 6.0
        if hole:
            boxes = [(-far, far, cy + half, far), (-far, far, -far, cy - half),
                     (-far, cx - half, cy - half, cy + half), (cx + half, far, cy - half, cy + half)]
        else:
            boxes = [(-far, far, -far, far)]
        for x0, x1, y0, y1 in boxes:
            me = bpy.data.meshes.new("ground")
            me.from_pydata([(x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0)], [], [(0, 1, 2, 3)])
            me.materials.append(soil)
            fl.add("ground", me)
        track = fl.grey("track", soil_value * 1.3, self.fog)
        for y, row in enumerate(self.grid["rows"]):
            for x, c in enumerate(row):
                if c == "r":
                    cube("road", (3, 3, 0.03), at(x + 0.5, y + 0.5, 0.0), track)
        for k in range(1, 40):  # the road runs on past the map
            cube("road", (3, 3, 0.03), at(-k + 0.5, 23.5, 0.0), track)
        self.windows = []
        for i, (centre, obs) in enumerate(self.houses):
            on = i in lit
            m = fl.glow(f"window{i}", WARM, 0.0)
            pool = None
            for ob in obs:
                if ob["role"] == "glass":
                    ob.material_slots[0].link = "OBJECT"
                    ob.material_slots[0].material = m if on else glass
            if on:
                pool = fl.lamp(f"pool{i}", at(centre[0] + 0.3, centre[1] + 1.35, 1.8), WARM, 0, 0.3)
            self.windows.append((i, centre, m, pool, on))

    def light(self, i, level):
        _, _, m, pool, on = self.windows[i]
        if on:
            fl.set_glow(m, 5.0 * level)
            pool.data.energy = 130 * level

    def hills(self, value=0.10):
        """A low broken line far out: coastal plain, not mountains."""
        mat = fl.grey("hills", value, self.fog)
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


def night():
    fl.sky((0.030, 0.045, 0.080), (0.006, 0.010, 0.024), (0.004, 0.005, 0.009), 1.0)
    return fl.sun("moon", (0.5, 0.75, 0.75), (0.55, 0.70, 1.0), 0.42, angle=2)


NEAR_VILLAGE = [0, 1, 4, 5]  # the houses round tile (8, 8), in map order


def post_lamps():
    return [fl.lamp("post", at(20.0, 20.7, 3.2), WARM, 500, 0.2), fl.lamp("post", at(27.4, 27.1, 3.4), WARM, 320, 0.2)]


def shot_road(sc, cam):
    out = Outside(lit=(0, 2, 3, 5, 6, 7))
    out.hills()
    night()
    out.fog.set(0.0016, 30, (0.012, 0.018, 0.034))
    post_lamps()

    def step(t):
        for i in range(len(out.houses)):
            out.light(i, 1.0)
        p = t / 4
        eye = at(mix(42.0, 36.0, p), mix(47.5, 45.5, p), mix(47, 42, p))
        fl.aim(cam, eye, at(mix(21.4, 19.8, p), mix(20.2, 19.4, p), 0))
        cam.data.lens = 40
    return step


def shot_ground(sc, cam):
    out = Outside(lit=NEAR_VILLAGE, hole=True, clear=(2, 5, 17, 19))  # no bush here: against a lit wall it reads as a person
    out.hills()
    night()
    out.fog.set(0.0022, 12, (0.012, 0.018, 0.034))
    # The post's lamp, behind the camera, is what lights the earth.
    fl.lamp("post", at(16.4, 22.6, 5.0), (1.0, 0.80, 0.58), 1500, 0.15)
    c = at(*SHAFT)
    n, half = 120, 6.0
    verts = [(c.x - half + 2 * half * i / n, c.y - half + 2 * half * j / n, 0) for j in range(n + 1) for i in range(n + 1)]
    faces = [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i) for j in range(n) for i in range(n)]
    patch = bpy.data.meshes.new("patch")
    patch.from_pydata(verts, [], faces)
    patch.materials.append(out.soil)
    fl.add("patch", patch)
    info = []
    for i, (x, y, _) in enumerate(verts):
        dx, dy = x - c.x, y - c.y
        r, a = math.hypot(dx, dy), math.atan2(dy, dx)
        edge = 1.55 * (1 + 0.13 * math.sin(3 * a + 0.7) + 0.08 * math.sin(7 * a + 2) + 0.05 * math.sin(17 * a))
        info.append((r, edge, h01(i, 11), smooth(half - 0.2, half - 1.5, max(abs(dx), abs(dy)))))
    puff = fl.puff_material("dust", (0.30, 0.31, 0.33))  # earth, never fire: no warm tint
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=1)
    ball = bpy.context.object.data
    bpy.data.objects.remove(bpy.context.object)
    ball.shade_smooth()
    ball.materials.append(puff)
    puffs = [fl.add("puff", ball) for _ in range(150)]
    eye0, look = at(14.0, 23.75, 2.15), at(11.55, 18.0, 0.55)
    toward = (Vector(eye0) - c).normalized()

    def step(t):
        sag, drop = smooth(0.5, 1.6, t), smooth(1.5, 1.95, t)
        shiver = 0.012 * smooth(0.1, 0.5, t) * (1 - drop)
        co = []
        for (x, y, _), (r, edge, h, rim) in zip(verts, info):
            z = -0.42 * sag * math.exp(-(r / 1.9) ** 2) * rim
            z += rim * (h - 0.5) * (0.035 + shiver * 2 * math.sin(t * 60 + h * 40)) * math.exp(-(r / 3.0) ** 2)
            z -= 4.5 * drop * (1 - smooth(edge - 0.16, edge + 0.05, r)) * (0.9 + 0.1 * h)
            co += (x, y, z)
        patch.vertices.foreach_set("co", co)
        patch.update()
        for i, order in enumerate((2, 0, 3, 1)):  # one after another, not in a row
            off = 2.05 + 0.42 * i
            flick = 1.0 if t < off - 0.1 else (0.25 if t < off else 0.0)
            out.light(NEAR_VILLAGE[order], flick)
        for i, p in enumerate(puffs):
            born = 1.62 + 0.85 * h01(i, 1) ** 1.6
            age = t - born
            if age <= 0:
                p.hide_render = True
                continue
            p.hide_render = False
            a = 6.28319 * h01(i, 2)
            # It rolls out low along the ground, the way falling earth pushes air, and hardly climbs.
            speed = 1.2 + 3.0 * h01(i, 3)
            reach = 1.1 + speed * (1 - math.exp(-1.1 * age)) / 1.1
            d = Vector((math.cos(a), math.sin(a), 0)) * reach + toward * reach * 1.1 * h01(i, 4)
            up = (0.05 + 0.75 * h01(i, 5) ** 2) * (1 - math.exp(-0.9 * age))
            p.location = c + d + Vector((0, 0, 0.05 + up))
            s = 0.25 + 1.0 * (1 - math.exp(-0.9 * age)) * (0.6 + 0.7 * h01(i, 6))
            p.scale = (s, s, s * 0.62)
            p.color = (1, 1, 1, 0.26 * smooth(0, 0.25, age))
        k = smooth(1.4, 1.7, t) * (1 - smooth(2.0, 3.0, t))
        eye = Vector(eye0) + Vector((0.02 * k * math.sin(t * 53), 0, 0.03 * k * math.sin(t * 67)))
        fl.aim(cam, eye, look)
        cam.data.lens = 24
    return step


def shot_wall(sc, cam):
    out = Outside()
    out.hills(0.06)
    # Before the sun is up: no direct light at all, only the sky.
    bg, band = fl.sky((0.20, 0.23, 0.30), (0.05, 0.075, 0.135), (0.02, 0.02, 0.025), 0.62,
                      band=(0.95, 0.36, 0.10), band_toward=(-0.98, -0.17), band_height=0.085)
    dark = fl.grey("figure", 0.05, out.fog)
    people = fl.Kit(dark, dark)
    kit = out.kit
    # The west gate is the two open tiles, rows 21 and 22, in the yard's wall.
    kit.place("buildings/sandbag_wall", at(16.6, 21.5), math.pi / 2)
    kit.place("buildings/sandbag_wall", at(16.6, 22.5), math.pi / 2)
    cube("step", (1.3, 3.2, 0.40), at(17.15, 22.0, 0.2), out.soil)
    people.place("inf_squad", at(17.15, 21.80, 0.40), math.pi, figure=SHAI)
    people.place("officer_infantry", at(17.15, 22.25, 0.40), math.pi - 0.35, figure=IDIT)

    def step(t):
        p = t / 4
        bg.inputs["Strength"].default_value = mix(0.55, 0.78, p)
        band.inputs[1].default_value = mix(0.55, 1.0, p)
        out.fog.set(mix(0.0060, 0.0052, p), 3.2, tuple(mix(a, b, p) for a, b in zip((0.115, 0.13, 0.165), (0.20, 0.185, 0.19))))
        fl.aim(cam, at(20.6, 22.35, 1.75), at(10, 21.75, 3.3))
        cam.data.lens = 40
    return step


SHAI, IDIT = "f1", "maya"  # the figure kept from each team


def shot_yard(sc, cam):
    out = Outside(soil=0.44, stone=0.46)  # as pale as the game's sand and block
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
    folder = {"apc_eitan": "vehicles/", "jeep_shoded": "vehicles/"}
    men = fl.Kit(fl.grey("force", 0.17, out.fog), fl.grey("force_glass", 0.04, out.fog))
    for u in out.mission["starting_force"]:
        men.place(folder.get(u["unit"], "") + u["unit"], at(u["at"][0] + 0.5, u["at"][1] + 0.5))
    # The game's camera: flat, 30 degrees down, from the south-east corner. `camera.ts`.
    d = Vector((math.cos(math.radians(30)) / math.sqrt(2), -math.cos(math.radians(30)) / math.sqrt(2), 0.5))
    game_width = 1280 / (64 / math.sqrt(2)) * fl.TILE  # metres across a 1280 px window at zoom 1

    def step(t):
        p = smooth(0.4, 5.2, t)
        start = out.mission["map"]["player_start"]
        aim_at = at(22.4, 25.6, 1.0).lerp(at(start[0], start[1], 0), p)
        cam.data.type = "ORTHO"
        cam.data.ortho_scale = 21.0 * (game_width / 21.0) ** p
        fl.aim(cam, aim_at + d * 200, aim_at)
    return step


BUILD = {1: shot_room, 2: shot_road, 3: shot_ground, 4: shot_wall, 5: shot_yard}


def main():
    args = dict(a.lstrip("-").split("=", 1) for a in sys.argv[sys.argv.index("--") + 1:]) if "--" in sys.argv else {}
    cfg = PREVIEW
    out = args.get("out", os.path.join(fl.REPO, "art", "film-renders", "first_light", "preview"))
    shots = [int(s) for s in args["shots"].split(",")] if "shots" in args else sorted(SHOTS)
    only = {int(f) for f in args["frames"].split(",")} if "frames" in args else None
    for s in shots:
        start, length = SHOTS[s]
        first, count = start * cfg["fps"] + 1, length * cfg["fps"]
        want = [n for n in range(first, first + count) if only is None or n in only]
        if all(os.path.exists(os.path.join(out, f"{n:04d}.exr")) for n in want):
            continue
        sc, cam = fl.fresh_scene(cfg)
        step = BUILD[s](sc, cam)
        fl.render_frames(sc, out, first, count, cfg["fps"], step, only)
        print(f"FILM shot {s}: frames {first} to {first + count - 1} on disk")


if __name__ == "__main__":
    main()
