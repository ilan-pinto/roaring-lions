"""The light terebinth's sheet (GH-3187): beside the cedar and beside December's tree, under the game's day light.

    blender -b --factory-startup -P tools/terrain/terebinth_sheet.py -- --work DIR [--glb art/meshes/decor/terebinth_0.glb]
    python3 tools/terrain/terebinth_sheet.py --work DIR --png OUT.png        (numpy and pillow)

Two steps, because Blender's Python has no pillow. Under Blender it renders linear panels into DIR; under plain Python it
tone-maps them and lays out the sheet.

The rig is the art skill's look-dev scene (`rts-art-direction`, references/webgpu-and-blender.md 5.6):
  * sun: strength 2.6 (`SUN_INTENSITY`), colour `limestone.0`, along the game's `SUN_DIRECTION` (-0.406, 0.819, 0.406), which
    is (-0.406, -0.406, 0.819) with z up;
  * sky: a world of `water.0` above and `dust.4` below at 0.82 / pi (the day hemisphere with the environment on);
  * camera: orthographic, the game's own (45 degrees round, asin(1/2) = 30 degrees up, looking from +x and three's +z);
  * one diffuse bounce (Cycles lights nothing from the sky with none; the game's ground colour in its hemisphere light is the
    same bounce, faked); rendered with the Standard view to linear EXR, then three.js's ACES fit at exposure 1.0.
Colours are what the highland theme gives a plant today: leaves `scrub.1`, wood the trunk ramp's lit step `dust.4`
(`decor-role.ts`, `liftTone`), roughness 0.85. December's tree keeps its own bake. Play zoom is 15.1 px a metre (zoom 1).
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
CLOSE, PLAY, TURN = 110.0, 15.1, 48.0  # pixels a metre
GAP = 5.6  # metres between the trees, along the screen
EL = math.asin(0.5)


def palette(key):
    ramp, i = key.split(".")
    found = []

    def walk(d):
        for k, x in d.items():
            if k == ramp and isinstance(x, dict) and "colors" in x:
                found.append(x["colors"][int(i)])
            elif isinstance(x, dict):
                walk(x)

    walk(json.load(open(os.path.join(REPO, "data", "palette.json"))))
    return found[0]


def linear(hex_colour):
    h = hex_colour.lstrip("#")
    c = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def render(work, glb):
    import bpy
    import numpy as np
    from mathutils import Vector

    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 128
    sc.cycles.max_bounces = 1
    sc.cycles.diffuse_bounces = 1
    sc.cycles.use_denoising = False
    sc.cycles.seed = 1
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    sc.render.image_settings.file_format = "OPEN_EXR"
    sc.render.image_settings.color_depth = "32"

    def flat(name, hex_colour, rough=0.85):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = (*linear(hex_colour), 1)
        b.inputs["Roughness"].default_value = rough
        b.inputs["Metallic"].default_value = 0
        return m

    leaf, wood, ground = flat("leaf", palette("scrub.1")), flat("wood", palette("dust.4")), flat("ground", palette("karst.2"), 0.95)

    def decor(path, name):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        root = bpy.data.objects.new(name, None)
        sc.collection.objects.link(root)
        for o in set(bpy.data.objects) - before:
            if o.type == "MESH":
                o.data.materials.clear()
                o.data.materials.append(wood if o.get("rl_role") == "trunk" else leaf)
            if o.parent is None and o is not root:
                o.parent = root
        return root

    def december():
        with bpy.data.libraries.load(os.path.join(REPO, "art", "src", "terrain", "real", "terebinth_r3.blend")) as (src, dst):
            dst.objects = ["terebinth_r3"]
        root = bpy.data.objects.new("december", None)
        sc.collection.objects.link(root)
        sc.collection.objects.link(dst.objects[0])
        dst.objects[0].parent = root
        return root

    trees = {
        "cedar": decor(os.path.join(REPO, "art", "meshes", "decor", "cedar_0.glb"), "cedar"),
        "new": decor(glb, "new"),
        "december": december(),
    }
    bpy.ops.mesh.primitive_plane_add(size=400)
    bpy.context.object.data.materials.append(ground)

    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sc.collection.objects.link(sun)
    sun.data.energy = 2.6
    sun.data.color = linear(palette("limestone.0"))
    sun.data.angle = math.radians(0.53)
    sun.rotation_euler = Vector((-0.406, -0.406, 0.819)).to_track_quat("Z", "Y").to_euler()

    w = bpy.data.worlds.new("sky")
    w.use_nodes = True
    sc.world = w
    nt = w.node_tree
    geo, sep, ramp, mix, bg = (nt.nodes.new(k) for k in ("ShaderNodeTexCoord", "ShaderNodeSeparateXYZ", "ShaderNodeMath", "ShaderNodeMixRGB", "ShaderNodeBackground"))
    ramp.operation = "GREATER_THAN"
    ramp.inputs[1].default_value = 0.0
    mix.inputs[1].default_value = (*linear(palette("dust.4")), 1)
    mix.inputs[2].default_value = (*linear(palette("water.0")), 1)
    bg.inputs["Strength"].default_value = 0.82 / math.pi
    nt.links.new(geo.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs["Z"], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], mix.inputs[0])
    nt.links.new(mix.outputs[0], bg.inputs["Color"])
    nt.links.new(bg.outputs[0], nt.nodes["World Output"].inputs["Surface"])

    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = "ORTHO"
    cam.data.clip_end = 500
    back = Vector((math.cos(EL) * math.sqrt(0.5), -math.cos(EL) * math.sqrt(0.5), math.sin(EL)))
    right = Vector((math.sqrt(0.5), math.sqrt(0.5), 0.0))

    def shot(name, px, wide, high, aim_z=2.6):
        sc.render.resolution_x, sc.render.resolution_y = int(round(wide * px)), int(round(high * px))
        sc.render.resolution_percentage = 100
        cam.data.ortho_scale = max(wide, high)
        cam.location = Vector((0, 0, aim_z)) + back * 120
        cam.rotation_euler = back.to_track_quat("Z", "Y").to_euler()
        path = os.path.join(work, name + ".exr")
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path)
        a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
        img.pixels.foreach_get(a)
        np.save(os.path.join(work, name + ".npy"), a.reshape(img.size[1], img.size[0], 4)[::-1, :, :3])
        bpy.data.images.remove(img)

    def place(order, turn=0.0):
        for t in trees.values():
            t.location = (0, 0, -1000)
        for k, name in enumerate(order):
            trees[name].location = right * ((k - (len(order) - 1) / 2) * GAP)
            trees[name].rotation_euler = (0, 0, turn)

    place(["cedar", "new", "december"])
    shot("close", CLOSE, 3 * GAP, 8.6)
    shot("play", PLAY, 3 * GAP, 8.6)
    for q in range(4):
        place(["new", "december"], q * math.pi / 2)
        shot(f"turn{q}", TURN, 2 * GAP - 1.2, 8.2)
    sc.cycles.samples = 64
    for name in ("new", "december"):  # straight down, and level from the side: where a thin crown shows first
        place([name])
        cam.data.ortho_scale = 4.6
        sc.render.resolution_x = sc.render.resolution_y = int(4.6 * TURN)
        cam.location, cam.rotation_euler = (0, 0, 120), (0, 0, math.pi / 4)
        sc.render.filepath = os.path.join(work, f"top_{name}.exr")
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(sc.render.filepath)
        a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
        img.pixels.foreach_get(a)
        np.save(os.path.join(work, f"top_{name}.npy"), a.reshape(img.size[1], img.size[0], 4)[::-1, :, :3])


def aces(x):
    """three.js `ACESFilmicToneMapping` at exposure 1.0, then the sRGB curve."""
    import numpy as np

    x = x / 0.6
    x = x @ np.array([[0.59719, 0.35458, 0.04823], [0.07600, 0.90834, 0.01566], [0.02840, 0.13383, 0.83777]]).T
    x = (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081)
    x = np.clip(x @ np.array([[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]]).T, 0, 1)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - 0.055)


def compose(work, png, note):
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont

    def panel(name):
        return Image.fromarray((aces(np.load(os.path.join(work, name + ".npy")).astype(np.float64)) * 255 + 0.5).astype(np.uint8))

    try:
        font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 22)
        small = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 17)
    except OSError:
        font = small = ImageFont.load_default()
    close, play = panel("close"), panel("play")
    turns = [panel(f"turn{q}") for q in range(4)]
    tops = [panel("top_new"), panel("top_december")]
    big = play.resize((play.width * 4, play.height * 4), Image.NEAREST)
    pad, bar = 16, 34
    wide = max(close.width, play.width + big.width + pad, sum(t.width for t in turns) + 3 * pad) + 2 * pad
    high = bar * 5 + close.height + big.height + turns[0].height + tops[0].height + 6 * pad
    sheet = Image.new("RGB", (wide, high), (24, 24, 24))
    d = ImageDraw.Draw(sheet)
    y = pad
    d.text((pad, y), "GH-3187: the light terebinth. Game day light (sun 2.6 from the side, sky 0.82), ACES 1.0, Cycles, one bounce. " + note, font=small, fill=(230, 230, 230))
    y += bar
    d.text((pad, y), "Close (110 px a metre). Left to right: cedar_0 (5.4 m, 1,523 triangles)   |   NEW terebinth_0   |   December's terebinth_r3 (8,660 triangles, 2048 px bake)", font=font, fill=(255, 255, 255))
    y += bar
    sheet.paste(close, (pad, y))
    y += close.height + pad
    d.text((pad, y), "Play zoom (15.1 px a metre, zoom 1): as drawn, and the same pixels four times larger. Same order.", font=font, fill=(255, 255, 255))
    y += bar
    sheet.paste(play, (pad, y + (big.height - play.height) // 2))
    sheet.paste(big, (pad + play.width + pad, y))
    y += big.height + pad
    d.text((pad, y), "All round (48 px a metre): each pair is NEW then December, turned 0, 90, 180 and 270 degrees.", font=font, fill=(255, 255, 255))
    y += bar
    x = pad
    for t in turns:
        sheet.paste(t, (x, y))
        x += t.width + pad
    y += turns[0].height + pad
    d.text((pad, y), "From straight above: NEW, then December.", font=font, fill=(255, 255, 255))
    y += bar
    sheet.paste(tops[0], (pad, y))
    sheet.paste(tops[1], (pad + tops[0].width + pad, y))
    os.makedirs(os.path.dirname(os.path.abspath(png)), exist_ok=True)
    sheet.save(png)
    print("wrote", png, sheet.size)


def main():
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--work", required=True)
    ap.add_argument("--glb", default=os.path.join(REPO, "art", "meshes", "decor", "terebinth_0.glb"))
    ap.add_argument("--png", default=None)
    ap.add_argument("--note", default="")
    args = ap.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:])
    os.makedirs(args.work, exist_ok=True)
    if args.png:
        compose(args.work, args.png, args.note)
    else:
        render(args.work, os.path.abspath(args.glb))


if __name__ == "__main__":
    main()
